<?php

namespace App\Models;

use App\Enums\ShopifyMoyskladOrderStatus;
use Illuminate\Database\Eloquent\Factories\HasFactory;
use Illuminate\Database\Eloquent\Model;

/**
 * @property string|null $tracking_number
 * @property int $shopify_order_id
 */
class ShopifyMoyskladOrderLink extends Model
{
    use HasFactory;

    protected $fillable = [
        'shopify_order_id',
        'shopify_order_name',
        'tracking_number',
        'moysklad_customerorder_id',
        'moysklad_demand_id',
        'fulfilled_at',
        'status',
        'omniva_last_event_id',
        'omniva_last_event_code',
        'omniva_last_event_name',
        'omniva_last_event_at',
        'omniva_delivered_at',
        'omniva_delivery_status',
    ];

    protected $casts = [
        'status' => ShopifyMoyskladOrderStatus::class,
        'shopify_order_id' => 'int',
        'fulfilled_at' => 'datetime',
    ];
}
