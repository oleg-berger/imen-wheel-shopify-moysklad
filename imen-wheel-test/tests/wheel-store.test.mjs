import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DemoWheelStore } from '../wheel-store.mjs';

test('concurrent requests with the same id spend one attempt and survive server restart', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'wheel-demo-'));
  try {
    const file = join(directory, 'state.json'), store = new DemoWheelStore(file);
    const results = await Promise.all(Array.from({ length: 12 }, () => store.transact('gid://shopify/Order/1', 2, 'same-request')));
    assert.ok(results.every(result => result.remaining === 1 && result.history.length === 1));
    const restored = await new DemoWheelStore(file).transact('gid://shopify/Order/1', 2);
    assert.equal(restored.remaining, 1);
    assert.equal(restored.history.length, 1);
    await store.transact('gid://shopify/Order/1', 2, 'second-request');
    await assert.rejects(store.transact('gid://shopify/Order/1', 2, 'third-request'), /No attempts/);
    assert.equal((await store.transact('gid://shopify/Order/1', 2)).remaining, 0);
  } finally { await rm(directory, { recursive: true, force: true }); }
});
