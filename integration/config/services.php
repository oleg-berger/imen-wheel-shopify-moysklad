<?php

return [
    'shopify' => [
        'shop' => env('SHOPIFY_SHOP'),
        'allowed_shop' => env('SHOPIFY_ALLOWED_SHOP'),
        'moysklad_account' => env('SHOPIFY_MOYSKLAD_ACCOUNT', 'test'),
        'webhooks_enabled' => env('SHOPIFY_WEBHOOKS_ENABLED', false),
        'key' => env('SHOPIFY_API_KEY'),
        'secret' => env('SHOPIFY_API_SECRET'),
        'webhook_secret' => env('SHOPIFY_WEBHOOK_SECRET'),
    ],
    'moysklad' => [
        'test' => [
            'token' => env('MOYSKLAD_TEST_TOKEN'),
            'shipping_service_id' => env('MOYSKLAD_TEST_SHIPPING_SERVICE_ID'),
        ],
    ],
];
