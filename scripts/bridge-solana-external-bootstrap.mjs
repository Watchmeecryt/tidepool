// Adds SPL tokens whose mint Tidepool does NOT own to the Solana devnet bridge. Idempotent. Devnet/testnet only.
// First user: Velocity's devnet quote asset dUSDT, minted by the Drift/Velocity token-faucet program (permissionless mint_to_user),
// so apps on Velocity devnet (e.g. Kedge) can receive margin collateral through a Tidepool swap.
//  1. Solana: back the treasury's ATA with inventory through the faucet program.
//  2. NEAR: nep141:sol-<keccak20(mint)>.tp-omft.testnet (owned by the Tidepool root), verifier storage, maker inventory in the verifier.
//  3. Records it under `sol.external` in server/src/bridge-deployments.json, setting live=true last.
// Usage: node scripts/bridge-solana-external-bootstrap.mjs   (needs the Solana bridge itself: scripts/bridge-solana-bootstrap.mjs)
// Secret keys are read from ../.secrets and never printed.
import fs from 'node:fs';
import { KeyPair } from 'near-api-js';
import { loadKeys, account, rpc, mustCall, view, viewAccount, parseNear, TGAS, keyStore, NETWORK } from '../server/src/near.mjs';
import { ROOT, VERIFIER, MAKER, OMFT, toUnits, solOmftSub } from '../server/src/config.mjs';
import * as sol from '../server/src/solana.mjs';

const EXTERNAL = {
  dUSDT: { mint: 'GqmEqYsy8EyvofDpmtFxK8zhYrgWgNokAtYoduQdL7v6', faucetProgram: 'V4v1mQiAdLz4qwckEb45WqHYceYizoib39cDBHSWfaB', decimals: 6,
    coingeckoId: 'tether', name: 'Velocity Devnet dUSDT', inventory: '200000', treasury: '50000' },
};

const SECRETS = new URL('../.secrets/', import.meta.url).pathname;
const DEP = new URL('../server/src/bridge-deployments.json', import.meta.url);
await loadKeys({ dir: SECRETS });
const deployments = JSON.parse(fs.readFileSync(DEP, 'utf8'));
const d = deployments.sol;
if (!d?.live) throw new Error('the Solana devnet bridge is not live: run scripts/bridge-solana-bootstrap.mjs first');
d.external ||= {};
const saveDep = () => fs.writeFileSync(DEP, JSON.stringify(deployments, null, 2) + '\n');
const log = (label, hash) => { d.txs.push({ label, hash }); saveDep(); console.log('  ', label, hash); };
const relayer = sol.relayer();
// The token contract: the local build if present, otherwise the exact code already deployed for the bridge's own USDT token.
const WASM_FILE = new URL('../contracts/token/target/near/tidepool_token.wasm', import.meta.url);
async function tokenWasm() {
  if (fs.existsSync(WASM_FILE)) return fs.readFileSync(WASM_FILE);
  const code = await rpc('query', { request_type: 'view_code', finality: 'final', account_id: `${solOmftSub(d.tokens.USDT)}.${OMFT}` });
  return Buffer.from(code.code_base64, 'base64');
}

for (const [symbol, e] of Object.entries(EXTERNAL)) {
  const rec = d.external[symbol] ||= { ...e, live: false };
  saveDep();
  const t = { native: false, mint: e.mint, decimals: e.decimals, faucetProgram: e.faucetProgram };
  console.log(`== ${symbol} on Solana devnet (${e.mint})`);
  if ((await sol.treasuryBalance(t)) === 0n) {
    const ata = sol.ataOf(relayer.address, e.mint);
    log(`back treasury with ${symbol}`, await sol.sendAndConfirm([sol.ix.createAtaIdempotent(relayer.publicKey, relayer.address, e.mint), sol.ix.faucetMintToUser(e.faucetProgram, e.mint, ata, toUnits(e.treasury, e.decimals))]));
  }
  const id = `${solOmftSub(e.mint)}.${OMFT}`, assetId = `nep141:${id}`;
  if (!(await viewAccount(id))) {
    console.log('== create', id);
    const kp = KeyPair.fromRandom('ed25519'), need = parseNear(1.95);
    const parent = await viewAccount(OMFT);
    if (BigInt(parent.amount) < need + parseNear(0.2)) log(`fund ${OMFT}`, (await (await account(ROOT)).sendMoney(OMFT, need)).transaction.hash);
    fs.writeFileSync(SECRETS + id + '.json', JSON.stringify({ account_id: id, public_key: kp.getPublicKey().toString(), private_key: kp.toString() }), { mode: 0o600 });
    const r = await (await account(OMFT)).createAccount(id, kp.getPublicKey(), need - parseNear(0.05));
    await keyStore.setKey(NETWORK, id, kp);
    log(`create ${id}`, r.transaction.hash);
  }
  if ((await viewAccount(id)).code_hash === '11111111111111111111111111111111') {
    log(`deploy ${id}`, (await (await account(id)).deployContract(await tokenWasm())).transaction.hash);
    log(`init ${id}`, (await mustCall(id, id, 'new', { owner_id: ROOT, name: `Tidepool Testnet ${symbol} on Solana Devnet (bridged, no value)`, symbol, decimals: e.decimals })).txHash);
  }
  for (const acct of [VERIFIER, ROOT]) if (!(await view(id, 'storage_balance_of', { account_id: acct }))) log(`storage ${acct} on ${symbol}`, (await mustCall(ROOT, id, 'storage_deposit', { account_id: acct, registration_only: true }, { deposit: parseNear(0.00125) })).txHash);
  if (BigInt(await view(VERIFIER, 'mt_balance_of', { account_id: MAKER, token_id: assetId })) === 0n) {
    const amt = toUnits(e.inventory, e.decimals).toString();
    log(`mint maker inventory ${symbol}`, (await mustCall(ROOT, id, 'mint', { account_id: ROOT, amount: amt })).txHash);
    log(`deposit maker inventory ${symbol}`, (await mustCall(ROOT, id, 'ft_transfer_call', { receiver_id: VERIFIER, amount: amt, msg: MAKER }, { deposit: 1n, gas: 150n * TGAS })).txHash);
  }
  rec.live = true; saveDep();
  console.log('done', symbol, assetId);
}
