#!/usr/bin/env node
// Daily TAZ refill for the Tidepool Zcash testnet treasury (transparent tm…).
// Claims public faucets, then forwards shielded funds to the treasury.
//
//   node scripts/zec-faucet-refill.mjs
//
// Env (optional): ZINGO_CLI (path to zingo-cli; nym-proxy must sit beside it),
// ZEC_FAUCET_DIR (wallet data dir; default <repo>/.secrets/zec-faucet-wallet).
// Secrets stay under .secrets/ and are never printed (seed/recovery included).
// Testnet only. TAZ has no value.

import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SECRETS = path.join(ROOT, '.secrets');
const TREASURY = 'tmQHJUqvNXfXD4DqVm2ohTtfCKCZa83EPt5';
const DATA = process.env.ZEC_FAUCET_DIR || path.join(SECRETS, 'zec-faucet-wallet');
const SEED_FILE = path.join(SECRETS, 'zec-faucet-seed.txt');
const RECOVERY_FILE = path.join(SECRETS, 'zec-faucet-recovery.txt');
const UA_FILE = path.join(SECRETS, 'zec-faucet-ua.txt');
const LOG = path.join(DATA, 'refill.log');
const CLI = process.env.ZINGO_CLI || path.join(os.homedir(), 'zcash-tools/zingolib/target/release/zingo-cli');
const UA_RE = /\b(utest1[0-9a-z]{20,}|ztestsapling1[0-9a-z]{20,}|tm[1-9A-HJ-NP-Za-km-z]{32,36})\b/g;
const FEE_RESERVE_ZAT = 50_000n; // leave a little behind for a later fee

function ensureDirs() {
  fs.mkdirSync(SECRETS, { recursive: true, mode: 0o700 });
  fs.mkdirSync(DATA, { recursive: true, mode: 0o700 });
}

function publicOnly(text) {
  const found = [...(String(text).match(UA_RE) || [])];
  return [...new Set(found)];
}

function zingo(args, { online = false, input = null, timeout = 300_000 } = {}) {
  if (!fs.existsSync(CLI)) throw new Error(`zingo-cli not found at ${CLI}; set ZINGO_CLI or build zingolib 8.0.0`);
  const flags = ['--chain', 'testnet', '--data-dir', DATA];
  // --server is required on testnet (zingo-cli 0.5 has no default indexer) and implies online consent.
  if (online) flags.push('--server', process.env.ZINGO_SERVER || process.env.ZEC_LWD || 'https://testnet.zec.rocks:443');
  else flags.push('--offline');
  const r = spawnSync(CLI, [...flags, ...args], {
    encoding: 'utf8',
    timeout,
    input: input ?? undefined,
    env: { ...process.env, ZINGO_SEED: undefined }, // never inherit a seed into the process list
  });
  const out = `${r.stdout || ''}\n${r.stderr || ''}`;
  fs.appendFileSync(LOG, `\n--- zingo ${args.join(' ')} (online=${online}, status=${r.status}) ---\n${out}\n`, { mode: 0o600 });
  if (r.status !== 0) {
    const pub = publicOnly(out).join(', ') || '(no public addresses in output)';
    throw new Error(`zingo-cli ${args[0] || ''} failed (exit ${r.status}). Public addresses seen: ${pub}. Full log: ${LOG}`);
  }
  return out;
}

function saveRecovery() {
  // recovery_info prints the seed; write it only to a 0600 file and never to stdout.
  const r = spawnSync(CLI, ['--chain', 'testnet', '--data-dir', DATA, '--offline', 'recovery_info'], { encoding: 'utf8', timeout: 60_000 });
  fs.writeFileSync(RECOVERY_FILE, r.stdout || '', { mode: 0o600 });
  // If the CLI prints a seed-like line, also keep a copy at the conventional seed path (same 0600 file).
  if ((r.stdout || '').trim()) fs.copyFileSync(RECOVERY_FILE, SEED_FILE);
  fs.chmodSync(SEED_FILE, 0o600);
  if (r.status !== 0) throw new Error('failed to write wallet recovery file (not printed)');
}

function publishAddresses() {
  const unified = publicOnly(zingo(['addresses'])).filter(a => a.startsWith('utest1') || a.startsWith('ztestsapling1'));
  const transparent = publicOnly(zingo(['t_addresses'])).filter(a => a.startsWith('tm'));
  const ua = unified[0] || '';
  if (ua) fs.writeFileSync(UA_FILE, ua + '\n', { mode: 0o644 });
  return { ua, transparent: transparent[0] || '', all: [...unified, ...transparent] };
}

async function httpJson(url, { method = 'GET', body } = {}) {
  const res = await fetch(url, {
    method,
    headers: { accept: 'application/json', 'content-type': 'application/json', 'user-agent': 'tidepool-zec-refill/1' },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* leave raw */ }
  return { ok: res.ok, status: res.status, json, text: text.slice(0, 800) };
}

async function claimValar(address) {
  const r = await httpJson('https://faucet.testnet.valargroup.dev/api/claim', { method: 'POST', body: { address } });
  const id = r.json?.id;
  console.log(`Valar claim for ${address.slice(0, 12)}… HTTP ${r.status} status=${r.json?.status || r.json?.message || r.text}`);
  if (!id) return r;
  for (let i = 0; i < 24; i++) {
    await new Promise(ok => setTimeout(ok, 5000));
    const s = await httpJson(`https://faucet.testnet.valargroup.dev/api/claim/${id}`);
    const st = s.json?.status || '';
    console.log(`Valar poll ${id}: ${st}${s.json?.txid ? ' tx=' + s.json.txid : ''}${s.json?.message ? ' ' + s.json.message : ''}`);
    if (['sent', 'failed', 'error'].includes(st) || s.status === 404) return s;
  }
  return r;
}

async function claimFauzec(address) {
  const r = await httpJson('https://fauzec.com/api/v1/claim', { method: 'POST', body: { network: 'testnet', address } });
  console.log(`Fauzec claim HTTP ${r.status} state=${r.json?.state || r.json?.error_code || r.text}`);
  const id = r.json?.request_id;
  if (!id) return r;
  for (let i = 0; i < 36; i++) {
    await new Promise(ok => setTimeout(ok, 5000));
    const s = await httpJson(`https://fauzec.com/api/v1/status/testnet/${id}`);
    const st = s.json?.state || '';
    const tx = s.json?.txid || s.json?.transaction_id || '';
    console.log(`Fauzec poll ${id}: ${st}${tx ? ' tx=' + tx : ''}${s.json?.error_code ? ' ' + s.json.error_code : ''}`);
    if (['sent', 'complete', 'completed', 'failed', 'refused'].includes(st) || s.status === 404) return s;
  }
  return r;
}

function forwardToTreasury() {
  // One session: sync, measure what we can send, propose, confirm.
  const session = [
    'sync run',
    'balance',
    `max_send_value ${TREASURY}`,
    `send_all ${TREASURY}`,
    'confirm',
    'quit',
  ].join('\n') + '\n';
  const out = zingo([], { online: true, input: session, timeout: 900_000 });
  const txs = [...(out.match(/\b[0-9a-f]{64}\b/g) || [])];
  const addrs = publicOnly(out);
  console.log(`forward session finished. txids=${txs.join(',') || '(none parsed)'} addresses=${addrs.join(',') || '(none)'}`);
  return { txs, addrs };
}

ensureDirs();
if (!fs.existsSync(CLI)) {
  console.error(`zingo-cli is not at ${CLI}. Build zingolib 8.0.0 (makers run-cli --build-only) and/or set ZINGO_CLI.`);
  process.exit(1);
}

const fresh = !fs.existsSync(path.join(DATA, 'zingolib')) && !fs.readdirSync(DATA).some(n => /wallet|zingo/i.test(n) && n !== 'refill.log');
zingo(['addresses']); // creates the wallet on first run (offline)
if (fresh || !fs.existsSync(RECOVERY_FILE)) saveRecovery();
const { ua } = publishAddresses();
if (!ua) {
  console.error('No unified testnet address in the faucet wallet. Check the refill log (not printed).');
  process.exit(1);
}
console.log(`Faucet unified address: ${ua}`);
console.log(`Treasury (forward target): ${TREASURY}`);

await claimValar(TREASURY); // may fail if Valar cannot pay transparent addresses
await claimValar(ua);
await claimFauzec(ua);
console.log('Syncing faucet wallet and forwarding shielded TAZ to the treasury…');
forwardToTreasury();
console.log('Done. Re-run this script once a day. Seed/recovery stay in .secrets and are not printed.');
