<?php

namespace App\Jobs\Shopify;

use App\Services\Moysklad\UseCases\TestWheelOrderSync;
use Illuminate\Contracts\Queue\ShouldQueue;
use Illuminate\Support\Facades\Log;

final class SyncTestWheelOrder implements ShouldQueue
{
    public int $tries = 5;
    public array $backoff = [5, 15, 45, 120];

    public function __construct(public int $orderId, public string $topic, public string $eventId) {}

    public function handle(TestWheelOrderSync $sync): void
    {
        if (!config('services.shopify.webhooks_enabled')) {
            throw new \RuntimeException('Test sync disabled');
        }
        $receipt = $sync->run($this->orderId);
        Log::info('wheel.test.sync', ['order' => $this->orderId, 'topic' => $this->topic, 'event' => $this->eventId] + $receipt);
    }
}
