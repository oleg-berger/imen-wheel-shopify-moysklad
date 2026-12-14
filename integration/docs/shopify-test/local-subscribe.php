<?php

// Run from the service root after starting the isolated server, worker and HTTPS tunnel.
require __DIR__.'/local-bootstrap.php';
use App\Services\Shopify\Readers\TestWheelOrderReader;

$url = rtrim($argv[1] ?? '', '/');
if (!preg_match('~^https://[a-z0-9-]+\.trycloudflare\.com$~D', $url)) {
    exit("Usage: php docs/shopify-test/local-subscribe.php https://<assigned>.trycloudflare.com\n");
}
$client = new TestWheelOrderReader();
$topics = ['ORDERS_PAID' => 'paid', 'ORDERS_EDITED' => 'edit'];
$list = $client->graphql('query { webhookSubscriptions(first:100) { nodes { id topic uri } pageInfo {hasNextPage} } }')['webhookSubscriptions'];
if ($list['pageInfo']['hasNextPage']) {
    throw new RuntimeException('Subscription list requires inspection');
}
foreach ($topics as $topic => $route) {
    $uri = "$url/api/webhooks/shopify/order/$route";
    $matches = array_values(array_filter($list['nodes'], fn ($s) => $s['topic'] === $topic));
    if (count($matches) > 1) {
        throw new RuntimeException("Multiple subscriptions for $topic");
    }
    $input = ['uri' => $uri, 'format' => 'JSON', 'includeFields' => $route === 'edit' ? ['order_edit'] : ['id','test']];
    if (!$matches) {
        $query = 'mutation Register($topic:WebhookSubscriptionTopic!, $input:WebhookSubscriptionInput!) {
            webhookSubscriptionCreate(topic:$topic, webhookSubscription:$input) { webhookSubscription {id uri} userErrors {message} } }';
        $result = $client->graphql($query, compact('topic','input'))['webhookSubscriptionCreate'];
    } elseif ($matches[0]['uri'] === $uri) {
        echo "$topic already registered\n";
        continue;
    } else {
        if (!preg_match('~^https://[a-z0-9-]+\.trycloudflare\.com/api/webhooks/shopify/order/'.preg_quote($route,'~').'$~D', $matches[0]['uri'])) {
            throw new RuntimeException("Unrecognized existing destination for $topic");
        }
        $query = 'mutation MoveTestTunnel($id:ID!, $input:WebhookSubscriptionInput!) {
            webhookSubscriptionUpdate(id:$id, webhookSubscription:$input) { webhookSubscription {id uri} userErrors {message} } }';
        $result = $client->graphql($query, ['id' => $matches[0]['id'], 'input' => $input])['webhookSubscriptionUpdate'];
    }
    if ($result['userErrors'] || $result['webhookSubscription']['uri'] !== $uri) {
        throw new RuntimeException("$topic registration failed: ".json_encode($result['userErrors']));
    }
    echo "$topic registered\n";
}
