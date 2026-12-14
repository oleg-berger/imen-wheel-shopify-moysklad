<?php

namespace Tests\Feature\Shopify;

use App\Models\MsProduct;
use App\Models\ShopifyMoyskladOrderLink;
use App\Services\Moysklad\UseCases\TestWheelOrderSync;
use App\Services\Shopify\Readers\TestWheelOrderReader;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Http\Client\ConnectionException;
use Illuminate\Http\Client\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Facades\Schema;
use Ramsey\Uuid\Uuid;
use Tests\TestCase;

final class TestWheelOrderSyncTest extends TestCase
{
    public function test_retries_unknown_sku_currency_and_lost_remote_responses(): void
    {
        $oldBase = base_path();
        $root = sys_get_temp_dir().'/wheel-sync-'.Uuid::uuid4();
        $runtime = $root.'/tmp/shopify-local';
        mkdir($runtime, 0700, true);
        $dbFile = $runtime.'/database.sqlite';
        touch($dbFile);
        $this->app->setBasePath($root);
        config([
            'database.default' => 'sqlite', 'database.connections.sqlite.database' => $dbFile,
            'cache.default' => 'array', 'services.shopify.moysklad_account' => 'test',
            'services.shopify.shop' => TestWheelOrderReader::SHOP, 'services.moysklad.test.token' => 'fixture',
        ]);
        DB::purge('sqlite');
        try {
            Schema::create('ms_products', function (Blueprint $t) {
                $t->id(); $t->string('article'); $t->uuid('uuid'); $t->integer('account'); $t->timestamps();
            });
            Schema::create('shopify_moysklad_order_links', function (Blueprint $t) {
                $t->id(); $t->integer('shopify_order_id')->unique(); $t->uuid('moysklad_customerorder_id')->unique();
                $t->string('shopify_order_name'); $t->timestamps();
            });
            foreach (['organization','currency','agent','store'] as $key) {
                config(["services.moysklad.test.$key"."_id" => Uuid::uuid4()->toString()]);
            }
            foreach (['PAID-SKU','GIFT'] as $sku) {
                MsProduct::create(['article' => $sku, 'account' => 99, 'uuid' => Uuid::uuid4()->toString()]);
            }
            $this->runRecoveryScenario();
        } finally {
            DB::disconnect('sqlite');
            $this->app->setBasePath($oldBase);
            unlink($dbFile);
            rmdir($runtime);
            rmdir($root.'/tmp');
            rmdir($root);
        }
    }

    private function runRecoveryScenario(): void
    {
        $money = fn ($amount) => ['presentmentMoney' => ['amount' => $amount, 'currencyCode' => 'EUR']];
        $line = fn ($sku, $amount) => ['sku' => $sku, 'currentQuantity' => 1, 'quantity' => 1,
            'originalUnitPriceSet' => $money($amount), 'discountAllocations' => []];
        $original = $line('PAID-SKU', '60.00');
        $gift = $line('GIFT', '39.21');
        $gift['discountAllocations'][] = ['allocatedAmountSet' => $money('39.21')];
        $order = ['id' => 'gid://shopify/Order/77', 'name' => '#77', 'test' => true, 'cancelledAt' => null,
            'updatedAt' => '2026-12-14T00:00:00Z', 'displayFinancialStatus' => 'PAID', 'presentmentCurrencyCode' => 'EUR',
            'currentShippingPriceSet' => $money('0.00'), 'currentTotalPriceSet' => $money('60.00'),
            'lineItems' => ['nodes' => [$original], 'pageInfo' => ['hasNextPage' => false, 'endCursor' => null]]];
        $doc = null; $rows = []; $writes = []; $phase = 'after-create';
        $remoteId = Uuid::uuid4()->toString();
        $tokenRequests = 0;
        $expireOnce = true;
        Http::preventStrayRequests();
        Http::fake(function (Request $request) use (&$order, &$doc, &$rows, &$phase, &$writes, $remoteId, &$tokenRequests, &$expireOnce) {
            $path = parse_url($request->url(), PHP_URL_PATH);
            if ($path === '/admin/oauth/access_token') {
                $tokenRequests++;
                return Http::response(['access_token' => 'fixture-'.$tokenRequests, 'expires_in' => 86399]);
            }
            if (str_ends_with($path, '/graphql.json')) {
                if ($expireOnce) {
                    $expireOnce = false;
                    return Http::response([], 401);
                }
                return Http::response(['data' => ['shop' => ['myshopifyDomain' => TestWheelOrderReader::SHOP,
                    'plan' => ['partnerDevelopment' => true]], 'order' => $order]], 200, ['X-Shopify-API-Version' => '2026-10']);
            }
            if (str_contains($path, '/currency/')) {
                return Http::response(['isoCode' => 'EUR']);
            }
            if ($request->method() === 'GET' && str_ends_with($path, '/customerorder')) {
                return Http::response(['meta' => ['size' => (int) ($doc !== null)], 'rows' => $doc ? [$doc] : []]);
            }
            if (str_ends_with($path, '/positions') && $request->method() === 'GET') {
                return Http::response(['meta' => ['size' => count($rows)], 'rows' => $rows]);
            }
            $method = $request->method();
            $this->assertContains($method, ['POST','PUT']);
            $writes[] = $method;
            if ($phase === 'before-update') {
                throw new ConnectionException('fixture: before update');
            }
            if ($method === 'POST') {
                $this->assertNull($doc, 'Duplicate customerorder');
                $doc = $request->data() + ['id' => $remoteId, 'sum' => 6000];
            }
            $rows = $request['positions'];
            if (in_array($phase, ['after-create','after-update'], true)) {
                throw new ConnectionException('fixture: response lost');
            }
            return Http::response($doc);
        });

        $sync = new TestWheelOrderSync();
        $expectFailure = function (string $message) use ($sync) {
            try { $sync->run(77); }
            catch (\Throwable $e) { $this->assertStringContainsString($message, $e->getMessage()); return; }
            $this->fail('Expected '.$message);
        };
        $expectFailure('response lost');
        $this->assertSame(2, $tokenRequests);
        $this->assertSame(0, ShopifyMoyskladOrderLink::count());
        $phase = 'normal';
        $this->assertSame('unchanged', $sync->run(77)['result']);
        $this->assertSame(1, ShopifyMoyskladOrderLink::count());
        $order['lineItems']['nodes'][] = $line('UNKNOWN','1.00');
        $expectFailure('Missing or ambiguous test SKU');
        $order['lineItems']['nodes'] = [$original, $gift];
        $order['presentmentCurrencyCode'] = 'USD';
        $expectFailure('Expected EUR checkout');
        $this->assertSame(['POST'], $writes);
        $order['presentmentCurrencyCode'] = 'EUR';
        $phase = 'before-update';
        $expectFailure('before update');
        $this->assertCount(1, $rows);
        $phase = 'after-update';
        $expectFailure('response lost');
        $this->assertCount(2, $rows);
        $this->assertSame(0, $rows[1]['price']);
        $phase = 'normal';
        $this->assertSame('unchanged', $sync->run(77)['result']);
        $this->assertSame(['POST','PUT','PUT'], $writes);
        $this->assertSame($remoteId, ShopifyMoyskladOrderLink::first()->moysklad_customerorder_id);
        $order['test'] = false;
        $this->assertSame('ignored', $sync->run(77)['result']);
    }
}
