'use client';
import { useEffect } from 'react';
import { Confetti } from '@phosphor-icons/react/dist/ssr';

const KEY = 'tp-hackathon-confetti-seen';
const COLORS = ['#ffad24', '#a65f0c', '#17633f', '#b4383c', '#ffd078', '#f7c948'];

// Tiny canvas confetti, no dependencies. Plays once per browser, skipped for reduced-motion users.
function fire(durationMs = 2600) {
  if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
  const c = document.createElement('canvas');
  c.setAttribute('aria-hidden', 'true');
  c.style.cssText = 'position:fixed;inset:0;width:100%;height:100%;pointer-events:none;z-index:9999';
  document.body.appendChild(c);
  const ctx = c.getContext('2d');
  if (!ctx) { c.remove(); return; }
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const w = (c.width = window.innerWidth * dpr), h = (c.height = window.innerHeight * dpr);
  const n = window.innerWidth < 600 ? 90 : 160;
  const bits = Array.from({ length: n }, (_, i) => {
    const left = i % 2 === 0;
    return { x: (left ? 0.15 : 0.85) * w, y: h * 0.62, vx: (Math.random() * 9 + 3) * (left ? 1 : -1) * dpr, vy: -(Math.random() * 14 + 8) * dpr, s: (Math.random() * 6 + 5) * dpr, r: Math.random() * Math.PI, vr: (Math.random() - 0.5) * 0.4, col: COLORS[i % COLORS.length], round: Math.random() < 0.25 };
  });
  const t0 = performance.now();
  const tick = (now: number) => {
    const t = now - t0; ctx.clearRect(0, 0, w, h);
    const fade = t > durationMs - 700 ? Math.max(0, (durationMs - t) / 700) : 1;
    for (const b of bits) {
      b.vy += 0.38 * dpr; b.vx *= 0.99; b.x += b.vx; b.y += b.vy; b.r += b.vr;
      ctx.save(); ctx.globalAlpha = fade; ctx.translate(b.x, b.y); ctx.rotate(b.r); ctx.fillStyle = b.col;
      if (b.round) { ctx.beginPath(); ctx.arc(0, 0, b.s / 2, 0, Math.PI * 2); ctx.fill(); } else ctx.fillRect(-b.s / 2, -b.s / 4, b.s, b.s / 2);
      ctx.restore();
    }
    if (t < durationMs) requestAnimationFrame(tick); else c.remove();
  };
  requestAnimationFrame(tick);
}

export function HackathonBadge({ count, href }: { count: number; href: string }) {
  useEffect(() => {
    let seen = true;
    try { seen = !!localStorage.getItem(KEY); } catch {}
    if (seen) return;
    const t = window.setTimeout(() => { try { localStorage.setItem(KEY, String(Date.now())); } catch {} fire(); }, 700);
    return () => window.clearTimeout(t);
  }, []);
  return (
    <div className="tp-hack-strip">
      <a href={href} className="tp-hack-badge" aria-label={`${count} NEAR hackathon apps built on Tidepool. Open the list.`}>
        <span className="ic"><Confetti size={14} weight="fill" /></span>
        <span className="tx"><b>{count}</b> NEAR hackathon apps built on Tidepool</span>
        <span className="dot" aria-hidden="true" />
      </a>
    </div>
  );
}
