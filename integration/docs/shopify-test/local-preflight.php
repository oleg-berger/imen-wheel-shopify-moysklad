<?php

// Read-only readiness check. Never print credentials or remote response bodies.
$app = require __DIR__.'/local-bootstrap.php';
$failures = 0;
$check = function (string $label, bool $ok) use (&$failures): void {
    echo ($ok ? 'OK   ' : 'FAIL ').$label.PHP_EOL;
    if (!$ok) { $failures++; }
};
$check('Isolated test account', config('services.shopify.moysklad_account') === 'test');
$check('Expected Shopify shop', config('services.shopify.shop') === 'direct-beauty-ol3u8zii.myshopify.com');
$check('Webhook signing secret configured', (string) config('services.shopify.webhook_secret') !== '');
$reader = new App\Services\Shopify\Readers\TestWheelOrderReader();
$topics = [];
try {
    $status = $reader->graphql('query {shop {myshopifyDomain currencyCode plan {partnerDevelopment}}
        webhookSubscriptions(first:100) {nodes {topic uri} pageInfo {hasNextPage}}}');
    $shop = $status['shop'];
    $check('Renewable Shopify access for expected development store (shop currency '.$shop['currencyCode'].')',
        $shop['myshopifyDomain'] === $reader::SHOP && $shop['plan']['partnerDevelopment']);
    foreach ($status['webhookSubscriptions']['nodes'] as $sub) {
        $topics[$sub['topic']][] = $sub['uri'];
    }
    $paid = $topics['ORDERS_PAID'] ?? [];
    $edited = $topics['ORDERS_EDITED'] ?? [];
    $suffix = '/api/webhooks/shopify/order/paid';
    $base = count($paid) === 1 && str_ends_with($paid[0], $suffix) ? substr($paid[0], 0, -strlen($suffix)) : '';
    $paired = !$status['webhookSubscriptions']['pageInfo']['hasNextPage']
        && preg_match('~^https://[a-z0-9-]+\.trycloudflare\.com$~D', $base)
        && $edited === [$base.'/api/webhooks/shopify/order/edit'];
    $check('Paid and edited subscriptions on the same test tunnel', (bool) $paired);
    $health = $paired ? Illuminate\Support\Facades\Http::withoutRedirecting()->timeout(8)->get($base.'/health')->json() : [];
    $check('Public HTTPS reaches enabled isolated receiver', ($health['mode'] ?? '') === 'isolated-local'
        && ($health['ok'] ?? false) && ($health['webhooks_enabled'] ?? false) && ($health['product_mappings'] ?? 0) === count(json_decode(file_get_contents(__DIR__.'/product-mappings.json'), true, flags: JSON_THROW_ON_ERROR)));
} catch (Throwable $e) {
    $check('Shopify authorization, subscriptions and reachable public receiver', false);
}
$token = (string) config('services.moysklad.test.token');
$check('Test Moysklad token configured', $token !== '');

$mappings = json_decode(file_get_contents(__DIR__.'/product-mappings.json'), true, flags: JSON_THROW_ON_ERROR);
$matched = 0;
foreach ($mappings as $mapping) {
    if (App\Models\MsProduct::where('account', 99)->where('uuid', $mapping['uuid'])
        ->where('article', $mapping['article'])->exists()) { $matched++; }
}
$check('Local test mappings '.$matched.'/'.count($mappings), $matched === count($mappings));

if ($token !== '') {
    $verified = 0;
    foreach ($mappings as $mapping) {
        try {
            $response = Illuminate\Support\Facades\Http::withToken($token)
                ->withHeaders(['Accept-Encoding' => 'gzip'])->connectTimeout(5)->timeout(15)
                ->get('https://api.moysklad.ru/api/remap/1.2/entity/product/'.$mapping['uuid']);
            if (!$response->successful() || $response->json('article') !== $mapping['article']) { break; }
            $verified++;
        } catch (Throwable $e) { break; }
    }
    $check('Token can read exact test products '.$verified.'/'.count($mappings), $verified === count($mappings));
}

// Check recorded deliveries and read both live systems. Never create an order from preflight.
$link = App\Models\ShopifyMoyskladOrderLink::query();
if (isset($argv[1])) {
    $link->where('shopify_order_id', ctype_digit($argv[1]) ? $argv[1] : 0);
}
$orderId = (int) $link->latest('id')->value('shopify_order_id');
$created = false;
$editedEvents = [];
$replayedEvents = [];
$logPath = storage_path('logs/laravel.log');
if ($orderId && is_file($logPath)) {
    $log = new SplFileObject($logPath);
    foreach ($log as $line) {
        if (!is_string($line) || !str_contains($line, 'wheel.test.sync ')) { continue; }
        $receipt = json_decode(trim(explode('wheel.test.sync ', $line, 2)[1]), true);
        if (($receipt['order'] ?? null) !== $orderId) { continue; }
        if ($receipt['topic'] === 'orders/paid' && $receipt['result'] === 'created') { $created = true; }
        if ($receipt['topic'] === 'orders/edited') {
            if ($receipt['result'] === 'updated') { $editedEvents[$receipt['event']] = true; }
            if ($receipt['result'] === 'unchanged') { $replayedEvents[$receipt['event']] = true; }
        }
    }
}
$check('Paid delivery created linked order '.$orderId, $created);
$check('Edited delivery updated same order and replay was a no-op', (bool) array_intersect_key($editedEvents, $replayedEvents));
try {
    $sync = new App\Services\Moysklad\UseCases\TestWheelOrderSync();
    $check('Live EUR order, zero-priced prize, totals and positions match', $orderId > 0 && $sync->verifyGiftOrder($orderId));
} catch (Throwable $e) {
    $check('Live EUR order, zero-priced prize, totals and positions match', false);
}
$check('Isolated worker queue has no outstanding or failed jobs',
    Illuminate\Support\Facades\DB::table('jobs')->count() === 0 && Illuminate\Support\Facades\DB::table('failed_jobs')->count() === 0);
echo 'Webhooks enabled: '.(config('services.shopify.webhooks_enabled') ? 'yes' : 'no').PHP_EOL;
echo 'Read-only check; no external changes or activation performed.'.PHP_EOL;
exit($failures === 0 ? 0 : 1);
