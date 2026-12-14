<?php

namespace App\Enums;

enum ShopifyMoyskladOrderStatus: string
{
    case Pending   = 'pending';    // пришёл webhook
    case Created   = 'created';    // CustomerOrder создан в МС
    case Fulfilled = 'fulfilled';  // фулфилмент отправлен в Shopify
    case Failed    = 'failed';     // ошибка синка
}
