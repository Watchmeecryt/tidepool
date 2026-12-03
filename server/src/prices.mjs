// USD prices from Alchemy's Prices API (primary), CoinGecko as backup, cached ~45s,
// with static fallbacks if both feeds are down.
// Ondo prices prefer mainnet 1Click (?ondoTokens=1) and fall back to catalog fallbacks
// (those feeds often lack them).
import { TOKENS } from './config.mjs';

const TTL_MS = 45_000;
const SYMBOL_ALIAS = { wNEAR: 'NEAR', wBTC: 'BTC', dUSDT: 'USDT' };
const alchemySymbol = (t) => SYMBOL_ALIAS[t.symbol] || t.symbol;

// Mainnet contracts used only when Alchemy has no by-symbol price for a token.
const MAINNET_ADDRESS = {
  USDC: { network: 'eth-mainnet', address: '0xA0b86991c6218b36c1d19d4a2e9eb0ce3606eb48' },
  USDT: { network: 'eth-mainnet', address: '0xdAC17F958D2ee523a2206206994597C13D831ec7' },
  BTC: { network: 'eth-mainnet', address: '0x2260FAC5E5542a773Aa44fBCfeDf7C193bc2C599' },
  ETH: { network: 'eth-mainnet', address: '0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2' },
  XAUT: { network: 'eth-mainnet', address: '0x68749665FF8D2d112Fa859AA293F07A622782F38' },
};

function fallbacks() {
  return Object.fromEntries(TOKENS.map((t) => [t.assetId, t.fallback]));
}

let cache = { at: 0, source: 'fallback', prices: fallbacks() };
let inflight = null;
let ondoCache = { at: 0, bySymbol: {} };

function redact(err) {
  const key = process.env.ALCHEMY_API_KEY || '';
  let msg = String(err?.message || err);
  if (key && msg.includes(key)) msg = msg.split(key).join('[redacted]');
  return msg;
}

function usdFromRow(prices) {
  const row = (prices || []).find((p) => String(p.currency).toLowerCase() === 'usd');
  const v = row ? Number(row.value) : NaN;
  return v > 0 ? v : null;
}

async function fetchAlchemyBySymbol(key, symbols) {
  const out = {};
  for (let i = 0; i < symbols.length; i += 25) {
    const chunk = symbols.slice(i, i + 25);
    const qs = chunk.map((s) => 'symbols=' + encodeURIComponent(s)).join('&');
    const r = await fetch(`https://api.g.alchemy.com/prices/v1/${key}/tokens/by-symbol?${qs}`, {
      signal: AbortSignal.timeout(8000),
      headers: { accept: 'application/json' },
    });
    if (!r.ok) throw new Error('alchemy ' + r.status);
    const j = await r.json();
    for (const row of j.data || []) {
      const v = usdFromRow(row.prices);
      if (row.symbol && v != null) out[row.symbol] = v;
    }
  }
  return out;
}

async function fetchAlchemyByAddress(key, missingSymbols) {
  const pairs = missingSymbols
    .map((s) => MAINNET_ADDRESS[s] && { symbol: s, ...MAINNET_ADDRESS[s] })
    .filter(Boolean);
  if (!pairs.length) return {};
  const out = {};
  for (let i = 0; i < pairs.length; i += 25) {
    const chunk = pairs.slice(i, i + 25);
    const r = await fetch(`https://api.g.alchemy.com/prices/v1/${key}/tokens/by-address`, {
      method: 'POST',
      headers: { accept: 'application/json', 'content-type': 'application/json' },
      body: JSON.stringify({ addresses: chunk.map(({ network, address }) => ({ network, address })) }),
      signal: AbortSignal.timeout(8000),
    });
    if (!r.ok) throw new Error('alchemy-address ' + r.status);
    const j = await r.json();
    const byAddr = new Map(
      (j.data || []).map((row) => [String(row.address || '').toLowerCase(), usdFromRow(row.prices)]),
    );
    for (const p of chunk) {
      const v = byAddr.get(p.address.toLowerCase());
      if (v != null) out[p.symbol] = v;
    }
  }
  return out;
}

async function fetchCoinGecko(ids) {
  const r = await fetch(`https://api.coingecko.com/api/v3/simple/price?ids=${ids.join(',')}&vs_currencies=usd`, {
    signal: AbortSignal.timeout(5000),
    headers: { accept: 'application/json' },
  });
  if (!r.ok) throw new Error('coingecko ' + r.status);
  return r.json();
}

async function fetchOndoPrices() {
  if (Date.now() - ondoCache.at < 60_000 && Object.keys(ondoCache.bySymbol).length) return ondoCache.bySymbol;
  try {
    const r = await fetch('https://1click.chaindefuser.com/v0/tokens?ondoTokens=1', { signal: AbortSignal.timeout(8000), headers: { accept: 'application/json' } });
    if (!r.ok) throw new Error('1click ' + r.status);
    const all = await r.json();
    const bySymbol = {};
    for (const t of all) if (typeof t.symbol === 'string' && t.symbol.endsWith('on') && t.price > 0) bySymbol[t.symbol] = t.price;
    ondoCache = { at: Date.now(), bySymbol };
    return bySymbol;
  } catch {
    return ondoCache.bySymbol;
  }
}

async function refresh() {
  const symbols = [...new Set(TOKENS.map(alchemySymbol))];
  let bySymbol = {};
  let alchemyErr;

  const key = process.env.ALCHEMY_API_KEY;
  if (key) {
    try {
      bySymbol = await fetchAlchemyBySymbol(key, symbols);
      const missing = symbols.filter((s) => !(bySymbol[s] > 0));
      if (missing.length) {
        try {
          Object.assign(bySymbol, await fetchAlchemyByAddress(key, missing));
        } catch (e) {
          alchemyErr = redact(e);
        }
      }
    } catch (e) {
      alchemyErr = redact(e);
    }
  } else {
    alchemyErr = 'alchemy key missing';
  }

  const prices = {};
  const needCg = [];
  for (const t of TOKENS) {
    const v = bySymbol[alchemySymbol(t)];
    if (v > 0) prices[t.assetId] = v;
    else needCg.push(t);
  }

  let cgErr;
  if (needCg.length) {
    try {
      const ids = [...new Set(needCg.map((t) => t.coingeckoId))];
      const j = await fetchCoinGecko(ids);
      for (const t of needCg) {
        const v = j[t.coingeckoId]?.usd;
        if (v > 0) prices[t.assetId] = v;
      }
    } catch (e) {
      cgErr = String(e.message);
    }
  }

  if (TOKENS.every((t) => prices[t.assetId] > 0)) {
    const alchemyCount = TOKENS.length - needCg.length;
    return {
      at: Date.now(),
      source: alchemyCount ? 'alchemy' : 'coingecko',
      prices,
    };
  }

  const prevLive = cache.source === 'alchemy' || cache.source === 'alchemy-stale' ? 'alchemy'
    : cache.source === 'coingecko' || cache.source === 'coingecko-stale' ? 'coingecko'
    : null;
  if (prevLive && cache.prices && TOKENS.every((t) => cache.prices[t.assetId] > 0)) {
    return { ...cache, at: Date.now(), source: prevLive + '-stale', error: alchemyErr || cgErr || 'incomplete prices' };
  }

  return {
    at: Date.now(),
    source: 'fallback',
    prices: { ...fallbacks(), ...prices },
    error: alchemyErr || cgErr || 'incomplete prices',
  };
}

/** @param {Array<{assetId:string,coingeckoId?:string,fallback:number,symbol:string,ondo?:boolean}>} extra */
export async function prices(extra = []) {
  if (Date.now() - cache.at < TTL_MS && !extra.length) return cache;
  inflight ||= (async () => {
    try {
      cache = await refresh();
    } catch (e) {
      const prevLive = cache.source === 'alchemy' || cache.source === 'alchemy-stale' ? 'alchemy'
        : cache.source === 'coingecko' || cache.source === 'coingecko-stale' ? 'coingecko'
        : null;
      cache = {
        ...cache,
        at: Date.now(),
        source: prevLive ? prevLive + '-stale' : 'fallback',
        error: redact(e),
      };
    } finally {
      inflight = null;
    }
    return cache;
  })();
  const base = await inflight;
  if (!extra.length) return base;
  const ondoPx = await fetchOndoPrices();
  const next = { ...base.prices };
  for (const t of extra) {
    next[t.assetId] = ondoPx[t.symbol] ?? t.fallback;
  }
  return { ...base, prices: next };
}
