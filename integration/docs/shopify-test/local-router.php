<?php

// Never serve the main application's unauthenticated integration routes or files.
$path = parse_url($_SERVER['REQUEST_URI'], PHP_URL_PATH);
if ($path === '/health' && $_SERVER['REQUEST_METHOD'] === 'GET') {
    $app = require __DIR__.'/local-bootstrap.php';
    Illuminate\Support\Facades\DB::connection()->getPdo();
    header('Content-Type: application/json');
    echo json_encode(['ok' => true, 'mode' => 'isolated-local',
        'webhooks_enabled' => (bool) config('services.shopify.webhooks_enabled'),
        'product_mappings' => App\Models\MsProduct::where('account', 99)->count()]);
    exit;
}
$topics = [
    '/api/webhooks/shopify/order/create' => 'orders/create',
    '/api/webhooks/shopify/order/paid' => 'orders/paid',
    '/api/webhooks/shopify/order/edit' => 'orders/edited',
];
if (!isset($topics[$path]) || $_SERVER['REQUEST_METHOD'] !== 'POST') {
    http_response_code(404);
    exit;
}
$app = require __DIR__.'/local-bootstrap.php';
$request = Illuminate\Http\Request::capture();
$topic = $topics[$path];
if (!config('services.shopify.webhooks_enabled')) {
    http_response_code(503);
    exit;
}
$raw = $request->getContent();
$secret = (string) config('services.shopify.webhook_secret');
if (!$secret || $request->header('X-Shopify-Shop-Domain') !== App\Services\Shopify\Readers\TestWheelOrderReader::SHOP
    || $request->header('X-Shopify-Topic') !== $topic
    || !(new App\Services\Shopify\Support\WebhookSignatureVerifier())->isValid($raw, $request->header('X-Shopify-Hmac-Sha256'), $secret)) {
    http_response_code(401);
    exit;
}
$data = json_decode($raw, true);
$orderId = $topic === 'orders/edited' ? ($data['order_edit']['order_id'] ?? null) : ($data['id'] ?? null);
$eventId = $request->header('X-Shopify-Event-Id') ?: $request->header('X-Shopify-Webhook-Id');
if (!is_numeric($orderId) || !ctype_digit((string) $orderId) || (int) $orderId < 1 || !is_string($eventId)
    || !Ramsey\Uuid\Uuid::isValid($eventId)) {
    http_response_code(400);
    exit;
}
if ($topic === 'orders/edited' || ($data['test'] ?? false) === true) {
    Illuminate\Support\Facades\Queue::push(new App\Jobs\Shopify\SyncTestWheelOrder((int) $orderId, $topic, $eventId));
}
http_response_code(200);
echo 'OK';
