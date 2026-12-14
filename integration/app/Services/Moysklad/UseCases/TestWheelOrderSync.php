<?php

namespace App\Services\Moysklad\UseCases;

use App\Models\MsProduct;
use App\Models\ShopifyMoyskladOrderLink;
use App\Services\Shopify\Readers\TestWheelOrderReader;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\Http;
use Ramsey\Uuid\Uuid;
use RuntimeException;

final class TestWheelOrderSync
{
    private const BASE = 'https://api.moysklad.ru/api/remap/1.2/entity/';

    private function ms(string $method, string $path, array $payload = []): array
    {
        $token = config('services.moysklad.test.token');
        if (!$token) {
            throw new RuntimeException('Missing test MoySklad credential');
        }
        $options = $payload ? [($method === 'GET' ? 'query' : 'json') => $payload] : [];
        $r = Http::withToken($token)->withHeaders(['Accept-Encoding' => 'gzip', 'Accept' => 'application/json;charset=utf-8'])
            ->withoutRedirecting()->timeout(12)->send($method, self::BASE.$path, $options);
        if (!$r->successful() || !is_array($r->json())) {
            throw new RuntimeException("Test MoySklad $method failed (".$r->status().', code '.$r->json('errors.0.code').')');
        }
        return $r->json();
    }

    private function meta(string $type, string $id): array
    {
        if (!Uuid::isValid($id)) {
            throw new RuntimeException("Missing test $type ID");
        }
        return ['meta' => ['href' => self::BASE.$type.'/'.$id, 'type' => $type, 'mediaType' => 'application/json']];
    }

    private function cents(array $money): int
    {
        if (($money['currencyCode'] ?? null) !== 'EUR'
            || !preg_match('/^(\d{1,11})(?:\.(\d{1,2})0*)?$/D', $money['amount'] ?? '', $parts)) {
            throw new RuntimeException('Expected exact EUR amount in customer currency');
        }
        return (int) $parts[1] * 100 + (int) str_pad($parts[2] ?? '', 2, '0');
    }

    public function positions(array $order): array
    {
        if ($order['presentmentCurrencyCode'] !== 'EUR') {
            throw new RuntimeException('Expected EUR checkout');
        }
        $rows = [];
        $sum = 0;
        foreach ($order['lineItems'] as $line) {
            $qty = $line['currentQuantity'];
            if ($qty === 0) {
                continue;
            }
            $productIds = MsProduct::query()->where('account', 99)->where('article', $line['sku'])->pluck('uuid');
            if (!is_int($qty) || $qty < 1 || !$line['sku'] || $productIds->count() !== 1) {
                throw new RuntimeException('Missing or ambiguous test SKU: '.($line['sku'] ?? ''));
            }
            $price = $this->cents($line['originalUnitPriceSet']['presentmentMoney']);
            $discount = 0;
            foreach ($line['discountAllocations'] as $allocation) {
                $discount += $this->cents($allocation['allocatedAmountSet']['presentmentMoney']);
            }
            if ($discount > $price * $qty || ($discount && $qty !== $line['quantity'])) {
                throw new RuntimeException('Discount on adjusted quantity cannot be reconciled');
            }
            $net = $price * $qty - $discount;
            // Split an uneven cent allocation across two rows to preserve the exact line total.
            $unit = intdiv($net, $qty);
            $extra = $net % $qty;
            $base = ['assortment' => $this->meta('product', $productIds->first()), 'vat' => 0, 'vatEnabled' => false];
            $rows[] = $base + ['price' => $unit, 'quantity' => $qty - $extra];
            if ($extra) {
                $rows[] = $base + ['price' => $unit + 1, 'quantity' => $extra];
            }
            $sum += $net;
        }
        $shipping = $this->cents($order['currentShippingPriceSet']['presentmentMoney']);
        if ($shipping) {
            $rows[] = ['assortment' => $this->meta('service', (string) config('services.moysklad.test.shipping_service_id')),
                'price' => $shipping, 'quantity' => 1, 'vat' => 0, 'vatEnabled' => false];
        }
        if (!$rows || count($rows) > 1000 || $sum + $shipping !== $this->cents($order['currentTotalPriceSet']['presentmentMoney'])) {
            throw new RuntimeException('Incomplete positions or checkout total mismatch');
        }
        return $rows;
    }

    private function signature(array $rows): array
    {
        $result = [];
        foreach ($rows as $row) {
            $result[] = implode('|', [$row['assortment']['meta']['href'], $row['quantity'], $row['price'], $row['discount'] ?? 0]);
        }
        sort($result, SORT_STRING);
        return $result;
    }

    private function readPositions(string $id): array
    {
        $list = $this->ms('GET', "customerorder/$id/positions", ['limit' => 1000]);
        if (count($list['rows']) !== $list['meta']['size']) {
            throw new RuntimeException('Incomplete test customerorder positions');
        }
        return $list['rows'];
    }

    /** Read-only verification for a completed wheel test. */
    public function verifyGiftOrder(int $id): bool
    {
        TestWheelOrderReader::assertIsolated();
        $order = (new TestWheelOrderReader())->get($id);
        $remoteId = ShopifyMoyskladOrderLink::where('shopify_order_id', $id)->value('moysklad_customerorder_id');
        if (!$order || !$remoteId || !Uuid::isValid($remoteId)) {
            return false;
        }
        $rows = $this->positions($order);
        $gift = false;
        foreach ($order['lineItems'] as $line) {
            if ($line['currentQuantity'] !== 1) { continue; }
            $price = $this->cents($line['originalUnitPriceSet']['presentmentMoney']);
            foreach ($line['discountAllocations'] as $allocation) {
                $discount = $allocation['discountApplication'] ?? [];
                if ($price > 0 && $this->cents($allocation['allocatedAmountSet']['presentmentMoney']) === $price
                    && (str_starts_with($discount['description'] ?? '', 'IMEN ') || str_starts_with($discount['title'] ?? '', 'IMEN '))) {
                    $gift = true;
                }
            }
        }
        $code = 'direct-beauty-wheel-test-'.$id;
        $result = $this->ms('GET', 'customerorder', ['filter' => 'externalCode='.$code, 'limit' => 2]);
        $doc = $result['rows'][0] ?? [];
        $currencyId = config('services.moysklad.test.currency_id');
        return $gift && $result['meta']['size'] === 1 && ($doc['id'] ?? '') === $remoteId
            && $doc['rate']['currency']['meta']['href'] === $this->meta('currency', (string) $currencyId)['meta']['href']
            && $this->ms('GET', 'currency/'.$currencyId)['isoCode'] === 'EUR'
            && (float) $doc['sum'] === (float) $this->cents($order['currentTotalPriceSet']['presentmentMoney'])
            && $this->signature($rows) === $this->signature($this->readPositions($remoteId));
    }

    public function run(int $id): array
    {
        TestWheelOrderReader::assertIsolated();
        return Cache::lock('wheel-ms-test-'.$id, 240)->block(5, function () use ($id) {
            $order = (new TestWheelOrderReader())->get($id);
            if (!$order) {
                return ['result' => 'ignored'];
            }
            $desired = $this->positions($order);
            $currency = $this->meta('currency', (string) config('services.moysklad.test.currency_id'));
            $currencyRecord = $this->ms('GET', 'currency/'.config('services.moysklad.test.currency_id'));
            if (($currencyRecord['isoCode'] ?? '') !== 'EUR' || ($currencyRecord['archived'] ?? false)) {
                throw new RuntimeException('MoySklad document currency must be EUR');
            }
            $code = 'direct-beauty-wheel-test-'.$id;
            $syncId = Uuid::uuid5(Uuid::NAMESPACE_URL, TestWheelOrderReader::SHOP.'/'.$code)->toString();
            $found = $this->ms('GET', 'customerorder', ['filter' => 'externalCode='.$code, 'limit' => 2]);
            $link = ShopifyMoyskladOrderLink::where('shopify_order_id', $id)->first();
            if ($found['meta']['size'] > 1 || ($link && ($found['rows'][0]['id'] ?? null) !== $link->moysklad_customerorder_id)) {
                throw new RuntimeException('Ambiguous or missing test order link');
            }
            $doc = $found['rows'][0] ?? null;
            $result = 'unchanged';
            if (!$doc) {
                $doc = $this->ms('POST', 'customerorder', [
                    'name' => 'Wheel Test '.$order['name'], 'syncId' => $syncId, 'externalCode' => $code,
                    'organization' => $this->meta('organization', (string) config('services.moysklad.test.organization_id')),
                    'store' => $this->meta('store', (string) config('services.moysklad.test.store_id')),
                    'agent' => $this->meta('counterparty', (string) config('services.moysklad.test.agent_id')),
                    'rate' => ['currency' => $currency], 'positions' => $desired,
                ]);
                $result = 'created';
            }
            if (!Uuid::isValid($doc['id']) || ($doc['externalCode'] ?? '') !== $code
                || ($doc['syncId'] ?? '') !== $syncId || ($doc['rate']['currency']['meta']['href'] ?? '') !== $currency['meta']['href']) {
                throw new RuntimeException('Unexpected remote order identity or currency');
            }
            $actual = $this->readPositions($doc['id']);
            // Send one document update, never delete positions in a separate HTTP request.
            if ($this->signature($actual) !== $this->signature($desired)) {
                $doc = $this->ms('PUT', 'customerorder/'.$doc['id'], ['positions' => $desired]);
                $actual = $this->readPositions($doc['id']);
                $result = 'updated';
            }
            if ($this->signature($actual) !== $this->signature($desired)
                || (float) $doc['sum'] !== (float) $this->cents($order['currentTotalPriceSet']['presentmentMoney'])) {
                throw new RuntimeException('Remote positions or document total did not reconcile');
            }
            ShopifyMoyskladOrderLink::updateOrCreate(['shopify_order_id' => $id], [
                'moysklad_customerorder_id' => $doc['id'], 'shopify_order_name' => $order['name'],
            ]);
            return ['result' => $result, 'customerorder' => $doc['id'], 'lines' => count($actual), 'eur_cents' => $doc['sum']];
        });
    }
}
