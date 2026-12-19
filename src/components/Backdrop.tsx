'use client';
// The auction hall behind everything: slow floodlight beams and drifting dust, tinted by the team
// leading the bidding. Drawn on a low-resolution canvas (it is all soft light, so it scales up for
// free), capped at 30 fps, paused when the tab is hidden, and static under reduced motion.

import { useEffect, useRef } from 'react';

const SCALE = 0.5;

function hexToRgb(hex: string): [number, number, number] {
  const h = hex.replace('#', '');
  const n = parseInt(h.length === 3 ? h.split('').map(c => c + c).join('') : h, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

export function Backdrop({ tint, intensity = 0 }: { tint?: string | null; intensity?: number }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const target = useRef<{ rgb: [number, number, number]; intensity: number }>({ rgb: [255, 243, 212], intensity: 0 });

  useEffect(() => {
    target.current.rgb = tint ? hexToRgb(tint) : [255, 243, 212];
    target.current.intensity = intensity;
  }, [tint, intensity]);

  useEffect(() => {
    const canvas = ref.current!;
    const g = canvas.getContext('2d', { alpha: false })!;
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    let w = 0, h = 0, raf = 0, last = 0;
    const cur = { rgb: [255, 243, 212] as [number, number, number], intensity: 0 };
    const motes = Array.from({ length: 46 }, () => ({ x: Math.random(), y: Math.random(), r: 0.6 + Math.random() * 1.6, v: 0.004 + Math.random() * 0.012, p: Math.random() * 6.28 }));

    const resize = () => {
      w = Math.max(1, Math.round(window.innerWidth * SCALE));
      h = Math.max(1, Math.round(window.innerHeight * SCALE));
      canvas.width = w;
      canvas.height = h;
    };

    const draw = (t: number) => {
      // ease colour and intensity towards their targets
      for (let i = 0; i < 3; i++) cur.rgb[i]! += (target.current.rgb[i]! - cur.rgb[i]!) * 0.04;
      cur.intensity += (target.current.intensity - cur.intensity) * 0.05;
      const [r, gr, b] = cur.rgb.map(Math.round) as [number, number, number];

      const bg = g.createLinearGradient(0, 0, 0, h);
      bg.addColorStop(0, '#0b081c');
      bg.addColorStop(0.55, '#110d27');
      bg.addColorStop(1, '#181238');
      g.fillStyle = bg;
      g.fillRect(0, 0, w, h);

      g.globalCompositeOperation = 'lighter';
      const sec = t / 1000;
      const beams = [
        { x: -0.05, a: 0.62, s: 0.13, ph: 0 },
        { x: 0.28, a: 0.25, s: 0.09, ph: 1.7 },
        { x: 0.72, a: -0.25, s: 0.11, ph: 3.1 },
        { x: 1.05, a: -0.62, s: 0.1, ph: 4.4 },
      ];
      const strength = 0.1 + cur.intensity * 0.08;
      for (const bm of beams) {
        const ang = bm.a + Math.sin(sec * bm.s + bm.ph) * 0.12;
        const ox = bm.x * w, oy = -h * 0.08;
        const len = h * 1.5;
        const spread = 0.17;
        const grad = g.createRadialGradient(ox, oy, 0, ox, oy, len);
        grad.addColorStop(0, `rgba(${r},${gr},${b},${strength * 1.9})`);
        grad.addColorStop(0.45, `rgba(${r},${gr},${b},${strength * 0.7})`);
        grad.addColorStop(1, `rgba(${r},${gr},${b},0)`);
        g.fillStyle = grad;
        g.beginPath();
        g.moveTo(ox, oy);
        g.lineTo(ox + Math.sin(ang - spread) * len, oy + Math.cos(ang - spread) * len);
        g.lineTo(ox + Math.sin(ang + spread) * len, oy + Math.cos(ang + spread) * len);
        g.closePath();
        g.fill();
      }
      // stage pool of light, lower centre
      const pool = g.createRadialGradient(w * 0.5, h * 0.42, 0, w * 0.5, h * 0.42, Math.max(w, h) * 0.55);
      pool.addColorStop(0, `rgba(${r},${gr},${b},${0.05 + cur.intensity * 0.05})`);
      pool.addColorStop(1, 'rgba(0,0,0,0)');
      g.fillStyle = pool;
      g.fillRect(0, 0, w, h);

      for (const m of motes) {
        if (!reduce) { m.y -= m.v * 0.016; m.x += Math.sin(sec * 0.6 + m.p) * 0.0003; if (m.y < -0.02) { m.y = 1.02; m.x = Math.random(); } }
        const tw = 0.35 + 0.35 * Math.sin(sec * 1.3 + m.p);
        g.fillStyle = `rgba(${r},${gr},${b},${tw * 0.5})`;
        g.beginPath();
        g.arc(m.x * w, m.y * h, m.r * SCALE * 1.6, 0, 6.283);
        g.fill();
      }
      g.globalCompositeOperation = 'source-over';
      // vignette
      const vig = g.createRadialGradient(w / 2, h / 2, Math.min(w, h) * 0.3, w / 2, h / 2, Math.max(w, h) * 0.75);
      vig.addColorStop(0, 'rgba(0,0,0,0)');
      vig.addColorStop(1, 'rgba(4,2,12,0.6)');
      g.fillStyle = vig;
      g.fillRect(0, 0, w, h);
    };

    const loop = (t: number) => {
      raf = requestAnimationFrame(loop);
      if (t - last < 33) return; // ~30 fps is plenty for slow light
      last = t;
      draw(t);
    };

    resize();
    window.addEventListener('resize', resize);
    if (reduce) {
      draw(0);
      const id = setInterval(() => draw(performance.now()), 600); // still follow the tint, without motion
      return () => { clearInterval(id); window.removeEventListener('resize', resize); };
    }
    const vis = () => {
      cancelAnimationFrame(raf);
      if (!document.hidden) raf = requestAnimationFrame(loop);
    };
    document.addEventListener('visibilitychange', vis);
    raf = requestAnimationFrame(loop);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener('resize', resize);
      document.removeEventListener('visibilitychange', vis);
    };
  }, []);

  return <canvas ref={ref} aria-hidden="true" className="pointer-events-none fixed inset-0 -z-10 h-full w-full" />;
}
