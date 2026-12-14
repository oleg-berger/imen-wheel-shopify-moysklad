import { readFile, writeFile, rename, mkdir } from 'node:fs/promises';
import { dirname } from 'node:path';
import { randomInt } from 'node:crypto';
import { createCampaign, createSession, probabilities, draw, reminder } from '../assets/imen-wheel-engine.js';

// Single-process durable DEMO store. Production needs transactional shared storage.
export class DemoWheelStore {
  constructor(path) { this.path = path; this.queue = Promise.resolve(); }
  async transact(orderId, attempts, requestId) {
    const work = this.queue.then(async () => {
      let database;
      try { database = JSON.parse(await readFile(this.path, 'utf8')); }
      catch (error) { if (error.code !== 'ENOENT') throw error; database = { version: 2, campaign: createCampaign(), orders: {} }; }
      if (database.version !== 2) throw Error('Unsupported demo database');
      if (!Object.hasOwn(database.orders, orderId)) database.orders[orderId] = createSession(attempts);
      const session = database.orders[orderId];
      if (requestId) draw(database.campaign, session, requestId, randomInt(0, 1000000) / 1000000);
      await mkdir(dirname(this.path), { recursive: true });
      await writeFile(this.path + '.tmp', JSON.stringify(database), { mode: 0o600 });
      await rename(this.path + '.tmp', this.path);
      return { mode: 'demo', remaining: session.remaining, history: session.history, prizes: probabilities(database.campaign).map(p => ({ ...p, remaining: p.kind === 'gift' ? database.campaign.stock[p.id] : null })), reminder: reminder(session) };
    });
    this.queue = work.catch(() => {});
    return work;
  }
}
