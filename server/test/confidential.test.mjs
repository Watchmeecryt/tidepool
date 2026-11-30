// Confidential swaps: status and explorer never expose the deposit <-> payout link without the viewKey.
import test from 'node:test';
import assert from 'node:assert/strict';
import { db } from '../src/store.mjs';
import { TOKENS } from '../src/config.mjs';
import { statusOf, quote, keyOf } from '../src/engine.mjs';
import { explorerSwaps } from '../src/explorer.js';
import { viewKeyHash } from '../src/confidential.mjs';

const usdc = TOKENS.find(t => t.symbol === 'USDC'), usdt = TOKENS.find(t => t.symbol === 'USDT');
const conf = () => ({
  quoteResponse: { correlationId: 'c1', timestamp: new Date().toISOString(), quoteRequest: { swapType: 'EXACT_INPUT', originAsset: usdc.assetId, destinationAsset: usdt.assetId, amount: '1000000', recipient: 'bob.testnet', refundTo: 'alice.testnet', recipientType: 'INTENTS', confidentiality: 'basic' }, quote: { amountIn: '1000000', amountInFormatted: '1', amountInUsd: '1.00', minAmountIn: '1000000', amountOut: '990000', amountOutFormatted: '0.99', amountOutUsd: '0.99', minAmountOut: '980000', deadline: new Date(Date.now() + 600e3).toISOString() } },
  status: 'SUCCESS', updatedAt: new Date().toISOString(), amountIn: '1000000', amountOut: '990000', deposited: '1000000',
  txs: [{ label: 'confidential shield', hash: 'SHIELD', public: true }, { label: 'OutLayer TEE payout authorization', hash: 'REL', public: true }, { label: 'confidential payout', hash: 'PAYOUT' }],
  intentHashes: ['IH'], originTxs: ['0xORIGIN'], destTxs: ['PAYOUT'], intentsAccount: 'dep.testnet',
  conf: { confidentiality: 'basic', stage: 'paid', commitment: 'cm', sealTx: 'SEAL', releaseTx: 'REL', viewKeyHash: viewKeyHash('vk') },
});

test('confidential status is redacted without the viewKey and full with it', () => {
  const saved = db.swaps; db.swaps = { depaddr: conf() };
  try {
    const r = statusOf('depaddr');
    const txt = JSON.stringify(r);
    assert.ok(!txt.includes('bob.testnet') && !txt.includes('alice.testnet') && !txt.includes('PAYOUT') && !txt.includes('dep.testnet') && !txt.includes('0xORIGIN') && !txt.includes('SHIELD'));
    assert.ok(!txt.includes('1000000') && !txt.includes('990000') && !txt.includes('0.99') && !txt.includes('1.00'));
    assert.deepEqual(r.swapDetails.nearTxHashes, ['SEAL', 'REL']);
    assert.deepEqual(r.swapDetails.originChainTxHashes, []);
    assert.equal(r.swapDetails.amountIn, null);
    assert.equal(r.swapDetails.amountInFormatted, null);
    assert.equal(r.swapDetails.depositedAmount, null);
    assert.equal(r.swapDetails.amountOut, null);
    assert.equal(r.quoteResponse.quoteRequest.amount, null);
    assert.equal(r.quoteResponse.quote.amountIn, null);
    assert.equal(r.quoteResponse.quote.amountOut, null);
    assert.equal(r.quoteResponse.quote.minAmountIn, null);
    assert.ok((r.tidepool.explorer || []).every((e) => /TEE|OutLayer/i.test(e.label) && !/shield/i.test(e.label)));
    assert.equal(r.confidential.confidential, true); assert.equal(r.confidential.linked, false);
    const full = statusOf('depaddr', undefined, 'vk');
    const ftxt = JSON.stringify(full);
    assert.ok(ftxt.includes('PAYOUT') && ftxt.includes('0xORIGIN') && ftxt.includes('1000000'));
    assert.equal(full.quoteResponse.quote.amountIn, '1000000');
    assert.equal(full.swapDetails.amountIn, '1000000');
    assert.ok(full.swapDetails.originChainTxHashes.some((x) => x.hash === '0xORIGIN'));
    assert.equal(statusOf('depaddr', undefined, 'wrong').quoteResponse.quoteRequest.recipient, 'sealed');
    assert.equal(statusOf('depaddr', undefined, 'wrong').quoteResponse.quote.amountIn, null);
  } finally { db.swaps = saved; }
});

test('explorer shows confidential swaps without deposit address, parties, amounts or swap txs', () => {
  const saved = db.swaps; db.swaps = { depaddr: conf() };
  try {
    const r = explorerSwaps(new URLSearchParams('limit=10'));
    assert.equal(r.total, 1);
    const s = r.data[0], txt = JSON.stringify(r);
    assert.equal(s.confidential, true); assert.equal(s.depositAddress, null); assert.equal(s.to.amount, null);
    assert.ok(!txt.includes('depaddr') && !txt.includes('bob.testnet') && !txt.includes('SHIELD') && !txt.includes('PAYOUT'));
    assert.equal(explorerSwaps(new URLSearchParams('search=bob')).total, 0);
  } finally { db.swaps = saved; }
});

test('confidentiality is validated', async () => {
  const base = { dry: true, swapType: 'EXACT_INPUT', slippageTolerance: 100, originAsset: usdc.assetId, depositType: 'INTENTS', destinationAsset: usdt.assetId, amount: '1000000', refundTo: 'alice.testnet', refundType: 'INTENTS', recipient: 'bob.testnet', recipientType: 'INTENTS', deadline: '2030-01-01T00:00:00Z' };
  await assert.rejects(quote({ ...base, confidentiality: 'secret' }), /confidentiality must be one of/);
  await assert.rejects(quote({ ...base, swapType: 'ANY_INPUT', confidentiality: 'basic' }), /not ANY_INPUT/);
  await assert.rejects(quote({ ...base, depositMode: 'MEMO', confidentiality: 'advanced' }), /depositMode SIMPLE/);
});

test('EVM swap keys are lowercased, so confidential release must use the checksummed quote address', () => {
  const checksummed = '0x63645B8157Ca6779B184d32Edfe79f7DaCe084Ac';
  assert.equal(keyOf(checksummed), checksummed.toLowerCase());
  assert.notEqual(keyOf(checksummed), checksummed);
});
