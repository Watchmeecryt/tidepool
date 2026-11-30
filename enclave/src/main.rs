//! Tidepool Confidential Intents enclave (OutLayer WASI Preview 2, runs inside Intel TDX).
//!
//! Called only through `outlayer.testnet.request_execution` (NEAR yield/resume). Everything that
//! crosses the chain (input_data and the result) is public, so every input that names an account is
//! ECIES-sealed to this enclave's key, and every output that names one is sealed to Tidepool's
//! settlement key (compiled in below). Nothing in a request or a result links a deposit to a payout.
//!
//! stdin JSON -> stdout JSON. Actions:
//!   pubkey : the enclave's ECIES key (secp256k1), its ed25519 attestation key and the compiled-in
//!            settlement key. Tidepool seals routes to `pubkey`.
//!   seal   : open a sealed confidential route {depositAddress, recipient, ...}, validate it and
//!            re-seal it as an enclave-only ticket. Returns ticket + commitment + ed25519 attestation.
//!   release: open a ticket and a sealed deposit report; check the deposit address matches the route,
//!            the deposit covers minAmountIn and the payout never exceeds the quote. Returns the payout
//!            instruction sealed to Tidepool's settlement key + an ed25519 payout authorization.
//!
//! Keys are HKDF(PROTECTED_TP_CONF_MASTER). The master secret is generated inside the OutLayer keystore
//! TEE (`outlayer secrets set --generate PROTECTED_TP_CONF_MASTER:hex32`) and is never shown to anyone.

use ed25519_dalek::{Signer, SigningKey};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::io::{self, Read, Write};

const VERSION: &str = "tidepool-confidential/1";
/// Tidepool's settlement key (secp256k1, compressed). Payout instructions are sealed to it only.
const SERVER_PUBKEY: &str = env!("TP_SERVER_PUBKEY");

#[derive(Deserialize)]
struct Input { action: String, #[serde(default)] route_ct: Option<String>, #[serde(default)] ticket: Option<String>, #[serde(default)] deposit_ct: Option<String> }

#[derive(Deserialize, Serialize, Clone)]
#[serde(rename_all = "camelCase")]
struct Route {
    v: u32,
    correlation_id: String,
    deposit_address: String,
    origin_asset: String,
    destination_asset: String,
    recipient: String,
    recipient_type: String,
    refund_to: String,
    refund_type: String,
    min_amount_in: String,
    amount_out: String,
    confidentiality: String,
    deadline: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Deposit { deposit_address: String, deposited: String, amount_out: String, shield_tx: String }

fn main() {
    let mut s = String::new();
    let out = match io::stdin().read_to_string(&mut s) {
        Err(e) => err(format!("stdin: {e}")),
        Ok(_) => match serde_json::from_str::<Input>(&s) {
            Err(e) => err(format!("bad input: {e}")),
            Ok(i) => match run(i) { Ok(v) => json!({"success": true, "result": v}), Err(e) => err(e) },
        },
    };
    let _ = io::stdout().write_all(out.to_string().as_bytes());
    let _ = io::stdout().flush();
}
fn err(e: String) -> Value { json!({"success": false, "result": null, "error": e}) }

fn derive(info: &[u8]) -> Result<[u8; 32], String> {
    let m = std::env::var("PROTECTED_TP_CONF_MASTER").map_err(|_| "missing PROTECTED_TP_CONF_MASTER".to_string())?;
    let m = hex::decode(m.trim()).map_err(|e| format!("master hex: {e}"))?;
    let hk = hkdf::Hkdf::<Sha256>::new(Some(b"tidepool-confidential"), &m);
    let mut k = [0u8; 32];
    hk.expand(info, &mut k).map_err(|_| "hkdf".to_string())?;
    Ok(k)
}
fn ecies_sk() -> Result<[u8; 32], String> { let k = derive(b"tidepool-confidential:ecies:v1")?; libsecp256k1::SecretKey::parse(&k).map_err(|e| format!("sk: {e:?}"))?; Ok(k) }
fn ecies_pk() -> Result<Vec<u8>, String> {
    let sk = libsecp256k1::SecretKey::parse(&ecies_sk()?).map_err(|e| format!("sk: {e:?}"))?;
    Ok(libsecp256k1::PublicKey::from_secret_key(&sk).serialize_compressed().to_vec())
}
fn signer() -> Result<SigningKey, String> { Ok(SigningKey::from_bytes(&derive(b"tidepool-confidential:ed25519:v1")?)) }
fn attest(domain: &str, digest_hex: &str) -> Result<String, String> { Ok(hex::encode(signer()?.sign(format!("{VERSION}:{domain}:{digest_hex}").as_bytes()).to_bytes())) }

fn open(hexct: &str) -> Result<Vec<u8>, String> {
    let ct = hex::decode(hexct.trim_start_matches("0x")).map_err(|_| "ct hex".to_string())?;
    ecies::decrypt(&ecies_sk()?, &ct).map_err(|_| "decrypt failed".to_string())
}
fn seal_to(pk: &[u8], plain: &[u8]) -> Result<String, String> { ecies::encrypt(pk, plain).map(hex::encode).map_err(|e| format!("seal: {e:?}")) }
fn sha(hexct: &str) -> String { hex::encode(Sha256::digest(hexct.as_bytes())) }
fn amt(s: &str, what: &str) -> Result<u128, String> { s.parse::<u128>().map_err(|_| format!("{what}: not an integer")) }
/// Exact match, or case-insensitive compare for EIP-55 vs lowercase 0x EVM addresses.
fn addrs_match(a: &str, b: &str) -> bool {
    if a == b { return true; }
    let a = a.trim();
    let b = b.trim();
    a.len() == 42 && b.len() == 42 && a.starts_with("0x") && b.starts_with("0x") && a.eq_ignore_ascii_case(b)
}

fn check_route(r: &Route) -> Result<(), String> {
    if r.v != 1 { return Err("route version".into()); }
    if !["basic", "advanced"].contains(&r.confidentiality.as_str()) { return Err("confidentiality must be basic or advanced".into()); }
    if !["DESTINATION_CHAIN", "INTENTS"].contains(&r.recipient_type.as_str()) { return Err("recipientType".into()); }
    for (v, n) in [(&r.correlation_id, "correlationId"), (&r.deposit_address, "depositAddress"), (&r.recipient, "recipient"), (&r.refund_to, "refundTo"), (&r.origin_asset, "originAsset"), (&r.destination_asset, "destinationAsset")] {
        if v.is_empty() || v.len() > 128 { return Err(format!("{n} shape")); }
    }
    if r.origin_asset == r.destination_asset { return Err("same asset".into()); }
    if amt(&r.min_amount_in, "minAmountIn")? == 0 || amt(&r.amount_out, "amountOut")? == 0 { return Err("zero amount".into()); }
    Ok(())
}

fn run(input: Input) -> Result<Value, String> {
    match input.action.as_str() {
        "pubkey" => Ok(json!({
            "version": VERSION,
            "pubkey": hex::encode(ecies_pk()?),
            "scheme": "ecies-secp256k1-aes256gcm (eciesjs compatible)",
            "attestationKey": hex::encode(signer()?.verifying_key().to_bytes()),
            "attestationScheme": "ed25519 over \"tidepool-confidential/1:<domain>:<sha256 hex>\"",
            "settlementKey": SERVER_PUBKEY,
        })),
        "seal" => {
            let plain = open(input.route_ct.as_deref().ok_or("route_ct")?)?;
            let r: Route = serde_json::from_slice(&plain).map_err(|e| format!("route json: {e}"))?;
            check_route(&r)?;
            let ticket = seal_to(&ecies_pk()?, &serde_json::to_vec(&r).map_err(|e| e.to_string())?)?;
            let commitment = sha(&ticket);
            Ok(json!({ "ticket": ticket, "commitment": commitment, "attestation": attest("seal", &commitment)?, "confidentiality": r.confidentiality }))
        }
        "release" => {
            let ticket = input.ticket.as_deref().ok_or("ticket")?;
            let r: Route = serde_json::from_slice(&open(ticket)?).map_err(|e| format!("ticket json: {e}"))?;
            check_route(&r)?;
            let d: Deposit = serde_json::from_slice(&open(input.deposit_ct.as_deref().ok_or("deposit_ct")?)?).map_err(|e| format!("deposit json: {e}"))?;
            if !addrs_match(&d.deposit_address, &r.deposit_address) { return Err("deposit does not belong to this sealed route".into()); }
            if d.shield_tx.is_empty() { return Err("no shield tx".into()); }
            if amt(&d.deposited, "deposited")? < amt(&r.min_amount_in, "minAmountIn")? { return Err("deposit below minAmountIn".into()); }
            let out = amt(&d.amount_out, "amountOut")?;
            if out == 0 || out > amt(&r.amount_out, "amountOut")? { return Err("payout exceeds the sealed quote".into()); }
            let commitment = sha(ticket);
            let payout = json!({ "v": 1, "commitment": commitment, "correlationId": r.correlation_id, "recipient": r.recipient, "recipientType": r.recipient_type, "destinationAsset": r.destination_asset, "amountOut": out.to_string() });
            let spk = hex::decode(SERVER_PUBKEY).map_err(|_| "settlement key".to_string())?;
            let payout_ct = seal_to(&spk, payout.to_string().as_bytes())?;
            let digest = sha(&payout_ct);
            Ok(json!({ "commitment": commitment, "payout_ct": payout_ct, "authorization": attest("release", &digest)? }))
        }
        _ => Err("unknown action".into()),
    }
}
