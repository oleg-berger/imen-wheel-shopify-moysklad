<?php

namespace App\Services\Shopify\Readers;

use Illuminate\Support\Facades\Http;
use RuntimeException;

final class TestWheelOrderReader
{
    public const SHOP = 'direct-beauty-ol3u8zii.myshopify.com';
    private const VERSION = '2026-10';
    private static ?string $token = null;
    private static int $expires = 0;

    public static function assertIsolated(): void
    {
        if (config('services.shopify.moysklad_account') !== 'test'
            || config('services.shopify.shop') !== self::SHOP
            || config('database.default') !== 'sqlite'
            || realpath(config('database.connections.sqlite.database')) !== realpath(base_path('tmp/shopify-local/database.sqlite'))
            || !is_file(base_path('tmp/shopify-local/database.sqlite'))) {
            throw new RuntimeException('Isolated test runtime required');
        }
    }

    private function token(): string
    {
        self::assertIsolated();
        if (self::$token && self::$expires > time()) {
            return self::$token;
        }
        $r = Http::asForm()->acceptJson()->withoutRedirecting()->timeout(10)
            ->post('https://'.self::SHOP.'/admin/oauth/access_token', [
                'grant_type' => 'client_credentials', 'client_id' => config('services.shopify.key'),
                'client_secret' => config('services.shopify.secret'),
            ]);
        if (!$r->successful() || !$r->json('access_token') || (int) $r->json('expires_in') <= 60) {
            throw new RuntimeException('Shopify authorization failed ('.$r->status().')');
        }
        self::$expires = time() + (int) $r->json('expires_in') - 60;
        return self::$token = $r->json('access_token');
    }

    public function graphql(string $query, array $variables = []): array
    {
        for ($i = 0; $i < 2; $i++) {
            $r = Http::withHeaders(['X-Shopify-Access-Token' => $this->token()])
                ->withoutRedirecting()->timeout(12)->post('https://'.self::SHOP.'/admin/api/'.self::VERSION.'/graphql.json', [
                    'query' => $query, 'variables' => (object) $variables,
                ]);
            if ($r->status() === 401 && $i === 0) {
                self::$token = null;
                continue;
            }
            if (!$r->successful() || $r->json('errors') || !is_array($r->json('data'))
                || $r->header('X-Shopify-API-Version') !== self::VERSION) {
                throw new RuntimeException('Shopify query failed ('.$r->status().')');
            }
            return $r->json('data');
        }
        throw new RuntimeException('Shopify authorization failed');
    }

    public function get(int $orderId): ?array
    {
        $query = <<<'GRAPHQL'
query TestWheelOrder($id: ID!, $after: String) {
  shop { myshopifyDomain plan { partnerDevelopment } }
  order(id: $id) {
    id name test updatedAt cancelledAt displayFinancialStatus presentmentCurrencyCode
    currentTotalPriceSet { presentmentMoney { amount currencyCode } }
    currentShippingPriceSet { presentmentMoney { amount currencyCode } }
    lineItems(first: 100, after: $after) {
      pageInfo { hasNextPage endCursor }
      nodes {
        id sku quantity currentQuantity
        originalUnitPriceSet { presentmentMoney { amount currencyCode } }
        discountAllocations {
          allocatedAmountSet { presentmentMoney { amount currencyCode } }
          discountApplication { ... on ManualDiscountApplication { title description } }
        }
      }
    }
  }
}
GRAPHQL;
        $id = 'gid://shopify/Order/'.$orderId;
        $after = null;
        $lines = [];
        $updated = null;
        do {
            $data = $this->graphql($query, ['id' => $id, 'after' => $after]);
            $order = $data['order'] ?? null;
            if (($data['shop']['myshopifyDomain'] ?? '') !== self::SHOP
                || ($data['shop']['plan']['partnerDevelopment'] ?? false) !== true
                || ($order['id'] ?? null) !== $id) {
                throw new RuntimeException('Unexpected shop or missing order');
            }
            if (!$order['test'] || $order['cancelledAt'] || $order['displayFinancialStatus'] !== 'PAID') {
                return null;
            }
            if ($updated !== null && $updated !== $order['updatedAt']) {
                throw new RuntimeException('Order changed during pagination');
            }
            $updated = $order['updatedAt'];
            $page = $order['lineItems'];
            array_push($lines, ...$page['nodes']);
            $next = $page['pageInfo']['endCursor'];
            if ($page['pageInfo']['hasNextPage'] && (!$next || $next === $after)) {
                throw new RuntimeException('Incomplete order pagination');
            }
            $after = $page['pageInfo']['hasNextPage'] ? $next : null;
        } while ($after !== null);
        $order['lineItems'] = $lines;
        return $order;
    }
}
