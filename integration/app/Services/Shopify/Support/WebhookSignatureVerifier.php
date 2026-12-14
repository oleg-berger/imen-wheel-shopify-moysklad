<?php

namespace App\Services\Shopify\Support;

class WebhookSignatureVerifier
{
    public function isValid(string $webhook_body_raw, ?string $webhook_header, string $webhook_secret): bool
    {
        if (!$webhook_header) {
            return false;
        }

        $calculated = $this->calculateSignature($webhook_body_raw, $webhook_secret);

        return hash_equals($calculated, $webhook_header);
    }

    private function calculateSignature(string $webhook_body_raw, string $webhook_secret): string
    {
        return base64_encode(hash_hmac('sha256', $webhook_body_raw, $webhook_secret, true));
    }
}
