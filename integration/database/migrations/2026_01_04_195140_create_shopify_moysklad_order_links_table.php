<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::create('shopify_moysklad_order_links', function (Blueprint $table) {
            $table->id();

            $table->unsignedBigInteger('shopify_order_id');
            $table->string('shopify_order_name')->nullable();
            $table->string('tracking_number')->nullable();

            $table->uuid('moysklad_customerorder_id');

            $table->timestamp('fulfilled_at')->nullable();
            $table->string('status')->nullable();

            $table->timestamps();

            $table->unique(['shopify_order_id'], 'shopify_ms_link_shopify_unique');
            $table->unique(['moysklad_customerorder_id'], 'shopify_ms_link_ms_unique');

            $table->index(['moysklad_customerorder_id'], 'shopify_ms_link_ms_id_idx');
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('shopify_moysklad_order_links');
    }
};
