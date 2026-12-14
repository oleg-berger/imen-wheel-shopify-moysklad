<?php

$root = dirname(__DIR__, 2);
$runtime = $root.'/tmp/shopify-local';
if (!is_dir($runtime)) {
    mkdir($runtime, 0700, true);
}
if (!file_exists($runtime.'/.env')) {
    $env = file_get_contents(__DIR__.'/integration.env.example');
    $env .= "\nAPP_KEY=base64:".base64_encode(random_bytes(32))."\nLOG_CHANNEL=single\nLOG_LEVEL=info\n";
    file_put_contents($runtime.'/.env', $env);
    chmod($runtime.'/.env', 0600);
}
if (!file_exists($runtime.'/database.sqlite')) {
    touch($runtime.'/database.sqlite');
}
$app = require __DIR__.'/local-bootstrap.php';
$kernel = $app->make(Illuminate\Contracts\Console\Kernel::class);
if (($argv[1] ?? '') === 'init') {
    $status = $kernel->call('migrate', ['--force' => true]);
    echo $kernel->output();
    if ($status !== 0) {
        exit($status);
    }
    $rows = json_decode(file_get_contents(__DIR__.'/product-mappings.json'), true, flags: JSON_THROW_ON_ERROR);
    Illuminate\Support\Facades\DB::transaction(function () use ($rows) {
        foreach ($rows as $row) {
            App\Models\MsProduct::updateOrCreate(['uuid' => $row['uuid']], $row);
        }
    });
    echo 'Test mappings: '.App\Models\MsProduct::where('account', 99)->count().PHP_EOL;
    exit(0);
}
// Do not expose arbitrary artisan commands against this isolated runtime.
if (($argv[1] ?? '') === 'worker') {
    exit($kernel->call('queue:work', ['--sleep' => 2, '--tries' => 1, '--timeout' => 60]));
}
fwrite(STDERR, "Usage: php docs/shopify-test/local-console.php init|worker\n");
exit(1);
