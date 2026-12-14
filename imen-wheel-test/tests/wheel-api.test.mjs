import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHmac } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from 'node:net';
import { fileURLToPath } from 'node:url';

test('HTTP API authenticates, rejects non-test orders and preserves idempotent server results', { timeout: 15000 }, async () => {
  const folder = await mkdtemp(join(tmpdir(), 'wheel-api-'));
  const probe = createServer(); await new Promise(resolve => probe.listen(0, '127.0.0.1', resolve));
  const port = probe.address().port; await new Promise(resolve => probe.close(resolve));
  const child = spawn(process.execPath, ['--import', new URL('./fixtures/admin-api.mjs', import.meta.url).href, fileURLToPath(new URL('../server.mjs', import.meta.url))], {
    env: { ...process.env, BACKEND_PORT: String(port), SHOPIFY_API_KEY: 'demo-test-key', SHOPIFY_API_SECRET: 'demo-test-secret', WHEEL_DEMO_STORE: join(folder, 'state.json') }, stdio: 'pipe',
  });
  const base = `http://127.0.0.1:${port}`;
  const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
  const payload = Buffer.from(JSON.stringify({ aud: 'demo-test-key', dest: 'https://direct-beauty-ol3u8zii.myshopify.com', exp: Date.now()/1000 + 60 })).toString('base64url');
  const signed = header + '.' + payload;
  const token = signed + '.' + createHmac('sha256', 'demo-test-secret').update(signed).digest('base64url');
  const input = { orderId: 'gid://shopify/Order/1', checkoutToken: 'test-checkout' };
  const post = (path, body = input, authorization = `Bearer ${token}`) => fetch(base + path, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: authorization }, body: JSON.stringify(body) });
  try {
    let ready = false;
    for (let i=0; i<50; i++) { try { await fetch(base); ready=true; break; } catch { await new Promise(resolve=>setTimeout(resolve,50)); } }
    assert.ok(ready, 'server started');
    assert.equal((await post('/api/wheel-state', input, 'Bearer invalid')).status, 401);
    assert.deepEqual(await (await post('/api/wheel-state', { ...input, checkoutToken: 'wrong' })).json(), { attempts: 0 });
    assert.deepEqual(await (await post('/api/wheel-state', { ...input, orderId: 'gid://shopify/Order/2' })).json(), { attempts: 0 });
    assert.equal((await (await post('/api/wheel-state')).json()).remaining, 2);
    const body = { ...input, orderId: 'gid://shopify/OrderIdentity/1', requestId: 'duplicate-request' };
    const games = await Promise.all(Array.from({length:5}, async()=> (await post('/api/wheel-spin', body)).json()));
    assert.ok(games.every(game=>game.remaining===1 && game.history.length===1));
    const game = await (await post('/api/wheel-state')).json();
    assert.equal(game.prizes.length, 16);
    assert.equal(game.history[0].mode, 'demo');
    assert.equal(game.remaining, 1);
    const image = await fetch(base + '/wheel.svg?sector=15');
    assert.equal(image.headers.get('content-type'), 'image/svg+xml');
    assert.deepEqual([...(await image.text()).matchAll(/data-sector="(\d+)"/g)].map(match => Number(match[1])),
      Array.from({length: 16}, (_, id) => id));
  } finally {
    if (child.exitCode === null && child.signalCode === null) {
      const exited = new Promise(resolve=>child.once('exit',resolve)); child.kill(); await exited;
    }
    await rm(folder, { recursive: true, force: true });
  }
});
