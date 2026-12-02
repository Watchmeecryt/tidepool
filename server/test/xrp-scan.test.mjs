import test from 'node:test';
import assert from 'node:assert/strict';
import { XRP_CHAIN } from '../src/config.mjs';
import { db } from '../src/store.mjs';
import * as xrp from '../src/xrp.mjs';

// Fake rippled: server_info (validated tip + retained window) and account_tx (one payment at ledger 120).
function fakeNode({ tip, earliest }) {
  const calls = [];
  globalThis.fetch = async (_url, init) => {
    const { method, params } = JSON.parse(init.body); calls.push({ method, ...params[0] });
    const result = method === 'server_info'
      ? { status: 'success', info: { validated_ledger: { seq: tip }, complete_ledgers: `${earliest}-${tip}` } }
      : { status: 'success', transactions: [{ validated: true, meta: { TransactionResult: 'tesSUCCESS', delivered_amount: '5168392' }, tx: { TransactionType: 'Payment', Destination: XRP_CHAIN.treasury, Account: 'rSender', DestinationTag: 42, hash: 'ABC' } }] };
    return { ok: true, status: 200, json: async () => ({ result }) };
  };
  return calls;
}
const run = async () => { const seen = []; await xrp.ingest((tag, dep) => seen.push([tag, dep.hash])); return seen; };
const settle = () => new Promise(r => setTimeout(r, 2600));

test('scan rewinds a cursor that is ahead of the chain (testnet reset) instead of silently returning', async () => {
  db.xrp = { cursor: 9_000_000 };
  fakeNode({ tip: 200, earliest: 100 });
  const seen = await run();
  assert.deepEqual(seen, [['42', 'ABC']]);
  assert.equal(db.xrp.cursor, 200);
  assert.equal(db.xrp.resets.at(-1).cursor, 9_000_000);
});

test('scan reports a gap when the node already pruned ledgers it never scanned', async () => {
  await settle();
  db.xrp = { cursor: 50 };
  fakeNode({ tip: 200, earliest: 100 });
  await run();
  assert.deepEqual({ from: db.xrp.gap.from, to: db.xrp.gap.to }, { from: 50, to: 99 });
  assert.equal(db.xrp.cursor, 200);
});
