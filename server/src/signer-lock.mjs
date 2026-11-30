// One promise chain per NEAR signer so two transactions from the same account never race for a nonce.
const locks = {};
export function withSigner(id, fn) { const p = (locks[id] || Promise.resolve()).then(fn, fn); locks[id] = p.catch(() => {}); return p; }
