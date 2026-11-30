// Confidential Intents (Tidepool testnet approximation of 1Click `confidentiality: "basic" | "advanced"`).
//
// The deposit -> payout route of a confidential quote is sealed inside an OutLayer TEE enclave
// (Intel TDX, project ENCLAVE_PROJECT on outlayer.testnet). Every enclave call is an on-chain
// `outlayer.testnet.request_execution` (NEAR yield/resume) paid in free testnet NEAR, with the wasm hash
// verifiable on chain. Inputs that name an account are ECIES-sealed to the enclave; the payout
// instruction comes back sealed to Tidepool's settlement key with an ed25519 authorization, so neither
// the OutLayer transactions nor Tidepool's public API link a deposit to its payout.
import fs from 'node:fs';
import crypto from 'node:crypto';
import { encrypt, decrypt } from 'eciesjs';
import { call, TGAS, txUrl } from './near.mjs';
import { ROOT } from './config.mjs';
import { withSigner } from './signer-lock.mjs';

export const CONFIDENTIALITY = ['public', 'basic', 'advanced'];
export const OUTLAYER = process.env.OUTLAYER_CONTRACT || 'outlayer.testnet';
export const ENCLAVE_PROJECT = process.env.CONFIDENTIAL_OUTLAYER_PROJECT || 'tidepool-sandbox.testnet/tidepool-confidential';
export const ENCLAVE_WASM_SHA256 = process.env.CONFIDENTIAL_ENCLAVE_SHA256 || 'e0270ced366d7f54d9e9f81cab7394e376b274edfbd686f44eef1df5ec460bed';
export const ENCLAVE_WASM_URL = process.env.CONFIDENTIAL_ENCLAVE_WASM_URL || `https://test.fastfs.io/${ENCLAVE_PROJECT.split('/')[0]}/outlayer.testnet/${ENCLAVE_WASM_SHA256}.wasm`;
// From the enclave's `pubkey` action (derived inside the TEE from PROTECTED_TP_CONF_MASTER).
export const ENCLAVE_PUBKEY = process.env.CONFIDENTIAL_ENCLAVE_PUBKEY || '03acf45700291eeb50ce82c1a72596807c984654fdca6f684beb57ca9e04a1b0d7';
export const ENCLAVE_ATTESTATION_KEY = process.env.CONFIDENTIAL_ENCLAVE_ATTESTATION_KEY || 'bb77b42dde8822a931b809b204d166917e0e713ffbe8899ce00cefda9baa396f';
const CALLER = process.env.CONFIDENTIAL_CALLER || ROOT;
const SECRETS_OWNER = ENCLAVE_PROJECT.split('/')[0];
const DEPOSIT = BigInt(process.env.TEE_DEPOSIT || '20000000000000000000000'); // 0.02 testnet NEAR, unused part refunded
const VERSION = 'tidepool-confidential/1';

let _sk;
function serverKey() {
  if (_sk !== undefined) return _sk;
  let k = process.env.CONFIDENTIAL_SERVER_KEY;
  if (!k) { try { k = fs.readFileSync(new URL('../../.secrets/confidential-server.key', import.meta.url), 'utf8'); } catch {} }
  _sk = k ? k.trim() : null;
  return _sk;
}
export const configured = () => Boolean(serverKey() && ENCLAVE_PUBKEY && ENCLAVE_ATTESTATION_KEY);
export const outlayerTxUrl = txUrl;
export function info() {
  return {
    enabled: configured(), modes: ['basic', 'advanced'], outlayerContract: OUTLAYER, enclaveProject: ENCLAVE_PROJECT,
    enclaveWasmSha256: ENCLAVE_WASM_SHA256, enclaveWasmUrl: ENCLAVE_WASM_URL, enclavePubkey: ENCLAVE_PUBKEY, attestationKey: ENCLAVE_ATTESTATION_KEY,
    tee: 'Intel TDX via OutLayer (testnet)', call: `${OUTLAYER}.request_execution (NEAR yield/resume, testnet NEAR only)`,
    note: 'basic and advanced currently run the same OutLayer TEE flow: official 1Click docs do not yet say how they differ. Testnet approximation, not the mainnet NEAR Intents private shard.',
  };
}

const ED_SPKI = Buffer.from('302a300506032b6570032100', 'hex');
function verifyAttestation(domain, digestHex, sigHex) {
  const key = crypto.createPublicKey({ key: Buffer.concat([ED_SPKI, Buffer.from(ENCLAVE_ATTESTATION_KEY, 'hex')]), format: 'der', type: 'spki' });
  return crypto.verify(null, Buffer.from(`${VERSION}:${domain}:${digestHex}`), key, Buffer.from(sigHex, 'hex'));
}
const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');
const sealToEnclave = (obj) => encrypt(ENCLAVE_PUBKEY, Buffer.from(JSON.stringify(obj))).toString('hex');

// One OutLayer TEE execution. Returns the enclave result plus the NEAR tx hash.
export async function enclave(input) {
  const r = await withSigner(CALLER, () => call(CALLER, OUTLAYER, 'request_execution', {
    source: { Project: { project_id: ENCLAVE_PROJECT, version_key: null } },
    resource_limits: { max_instructions: 20_000_000_000, max_memory_mb: 128, max_execution_seconds: 60 },
    input_data: JSON.stringify(input),
    secrets_ref: { profile: 'default', account_id: SECRETS_OWNER },
    response_format: 'Json',
    payer_account_id: null,
  }, { gas: 300n * TGAS, deposit: DEPOSIT }));
  const v = r.value;
  if (!r.ok || !v || v.success !== true) throw Object.assign(new Error(`OutLayer enclave error: ${v?.error || r.failures?.join('; ') || 'no result'}`.slice(0, 300)), { txHash: r.txHash });
  return { ...v.result, txHash: r.txHash };
}

// Quote time: seal the route inside the TEE. Only ciphertext + a commitment go on chain.
export async function sealRoute(route) {
  const r = await enclave({ action: 'seal', route_ct: sealToEnclave({ v: 1, ...route }) });
  if (sha(r.ticket) !== r.commitment || !verifyAttestation('seal', r.commitment, r.attestation)) throw new Error('enclave seal attestation did not verify');
  return { ticket: r.ticket, commitment: r.commitment, attestation: r.attestation, txHash: r.txHash };
}

// After the shield transfer: the TEE checks the deposit against the sealed route and authorizes the
// treasury payout. The payout instruction is sealed to our settlement key; we verify the authorization.
// depositAddress must be the exact string sealed into the ticket (for EVM: the EIP-55
// checksummed quote.depositAddress, not the lowercased db/tick key).
export async function releasePayout({ ticket, depositAddress, deposited, amountOut, shieldTx }) {
  const r = await enclave({ action: 'release', ticket, deposit_ct: sealToEnclave({ depositAddress, deposited: String(deposited), amountOut: String(amountOut), shieldTx }) });
  if (!verifyAttestation('release', sha(r.payout_ct), r.authorization)) throw new Error('enclave payout authorization did not verify');
  const payout = JSON.parse(decrypt(serverKey(), Buffer.from(r.payout_ct, 'hex')).toString());
  return { payout, authorization: r.authorization, commitment: r.commitment, txHash: r.txHash };
}

export const newViewKey = () => crypto.randomBytes(24).toString('hex');
export const viewKeyHash = (k) => sha(`tidepool-view:${k}`);
