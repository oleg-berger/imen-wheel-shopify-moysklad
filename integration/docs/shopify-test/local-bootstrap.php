<?php

// A separate local runtime: no production .env, database, cache or storage.
$root = dirname(__DIR__, 2);
$runtime = $root.'/tmp/shopify-local';
foreach (['', '/storage/logs', '/storage/framework/cache/data', '/storage/framework/sessions', '/storage/framework/views', '/cache'] as $dir) {
    if (!is_dir($runtime.$dir)) {
        mkdir($runtime.$dir, 0700, true);
    }
}
foreach (['APP_CONFIG_CACHE' => 'config.php', 'APP_ROUTES_CACHE' => 'routes.php', 'APP_EVENTS_CACHE' => 'events.php', 'APP_SERVICES_CACHE' => 'services.php', 'APP_PACKAGES_CACHE' => 'packages.php'] as $key => $file) {
    putenv($key.'='.'tmp/shopify-local/cache/'.$file);
    $_ENV[$key] = $_SERVER[$key] = 'tmp/shopify-local/cache/'.$file;
}
require_once $root.'/vendor/autoload.php';
$app = require $root.'/bootstrap/app.php';
$app->useEnvironmentPath($runtime);
$app->loadEnvironmentFrom('.env');
$app->useStoragePath($runtime.'/storage');
$app->afterBootstrapping(Illuminate\Foundation\Bootstrap\LoadConfiguration::class, function () use ($runtime) {
config([
    'app.env' => 'local', 'app.debug' => false,
    // The edit reader uses Laravel HTTP, not the embedded-app Shopify SDK.
    'app.providers' => array_values(array_filter(config('app.providers'), fn ($provider) => !in_array($provider, [App\Providers\ShopifyContextServiceProvider::class, App\Providers\ShopifyServiceProvider::class], true))),
    'database.default' => 'sqlite',
    'database.connections.sqlite.url' => null,
    'database.connections.sqlite.database' => $runtime.'/database.sqlite',
    'queue.default' => 'database', 'cache.default' => 'file',
    'session.driver' => 'file', 'mail.default' => 'log',
    'services.shopify.shop' => 'direct-beauty-ol3u8zii.myshopify.com',
    'services.shopify.allowed_shop' => 'direct-beauty-ol3u8zii.myshopify.com',
    'services.shopify.moysklad_account' => 'test',
    'services.shopify.telegram_notifications' => false,
    'services.moysklad.test.currency_id' => env('MOYSKLAD_TEST_CURRENCY_ID'),
    'services.moysklad.test.organization_id' => env('MOYSKLAD_TEST_ORGANIZATION_ID'),
    'services.moysklad.test.store_id' => env('MOYSKLAD_TEST_STORE_ID'),
    'services.moysklad.test.agent_id' => env('MOYSKLAD_TEST_AGENT_ID'),
]);
});
$app->make(Illuminate\Contracts\Console\Kernel::class)->bootstrap();
return $app;
