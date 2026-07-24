// MODIFIED: frontend/components/PremiumBackground.jsx
// This was your biggest source of lag. Fixes:
//  1. Canvas is now viewport-sized and position:fixed — before, it stretched
//     to the FULL page height and animated every pixel of it.
//  2. Frame rate capped at 30fps (visually identical for an ambient bg,
//     halves the work and frees the main thread for clicks/navigation).
//  3. Animation fully pauses when the tab is hidden.
//  4. devicePixelRatio handled (capped at 1.5) — crisp without 4x pixel cost.
//  5. Particle count reduced (58 -> 34) and dot wave math simplified.
//  6. Respects prefers-reduced-motion: renders one static frame, no loop.

"use client";

import { useEffect, useRef } from "react";

const DOT_SPACING = 30;
const DOT_R = 1.1;
const P_COUNT = 34;
const LINK_DIST = 110;
const FRAME_MS = 1000 / 30;

const DOT_PALETTE = [
  [99, 102, 241],
  [168, 85, 247],
  [236, 72, 153],
  [129, 140, 248],
];

const P_COLORS = [
  "rgba(99,102,241,",
  "rgba(168,85,247,",
  "rgba(236,72,153,",
];

export default function PremiumBackground() {
  const canvasRef = useRef(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");

    const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const rand = (a, b) => a + Math.random() * (b - a);
    const lerp = (a, b, t) => a + (b - a) * t;

    let W, H, pts, dotField;
    let time = 0;
    let raf = 0;
    let last = 0;
    let running = true;

    function resize() {
      const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
      W = window.innerWidth;
      H = window.innerHeight;
      canvas.width = W * dpr;
      canvas.height = H * dpr;
      canvas.style.width = `${W}px`;
      canvas.style.height = `${H}px`;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      buildDotField();
    }

    function buildDotField() {
      dotField = [];
      const cols = Math.ceil(W / DOT_SPACING) + 1;
      const rows = Math.ceil(H / DOT_SPACING) + 1;
      const cx = W * 0.5;
      const cy = H * 0.5;
      const maxDist = Math.hypot(cx, cy);

      for (let r = 0; r < rows; r++) {
        for (let c = 0; c < cols; c++) {
          const x = c * DOT_SPACING + (r % 2 === 0 ? 0 : DOT_SPACING * 0.5);
          const y = r * DOT_SPACING;
          dotField.push({
            cx: x,
            cy: y,
            pal: DOT_PALETTE[(r + c) % DOT_PALETTE.length],
            phase: rand(0, Math.PI * 2),
            speed: rand(0.006, 0.014),
            radialFade: 1 - (Math.hypot(x - cx, y - cy) / maxDist) * 0.55,
          });
        }
      }
    }

    function initParticles() {
      pts = Array.from({ length: P_COUNT }, () => ({
        x: rand(0, W),
        y: rand(0, H),
        r: rand(1.4, 2.8),
        vx: rand(-0.2, 0.2),
        vy: rand(-0.16, 0.16),
        col: P_COLORS[Math.floor(Math.random() * P_COLORS.length)],
        alpha: rand(0.22, 0.5),
        pulse: rand(0, Math.PI * 2),
        pspeed: rand(0.008, 0.02),
      }));
    }

    function drawFrame() {
      ctx.clearRect(0, 0, W, H);
      time += 0.024;

      for (const d of dotField) {
        d.phase += d.speed;
        const wave = 0.5 + 0.5 * Math.sin(d.phase + (d.cx / W) * 3.5 + (d.cy / H) * 2.5 + time * 0.6);
        const [r, g, b] = d.pal;
        ctx.beginPath();
        ctx.arc(d.cx, d.cy, DOT_R + wave * 0.5, 0, Math.PI * 2);
        ctx.fillStyle = `rgba(${r},${g},${b},${lerp(0.06, 0.2, wave) * d.radialFade})`;
        ctx.fill();
      }

      for (let i = 0; i < pts.length; i++) {
        const a = pts[i];
        a.x += a.vx;
        a.y += a.vy;
        a.pulse += a.pspeed;

        if (a.x < -10) a.x = W + 10;
        if (a.x > W + 10) a.x = -10;
        if (a.y < -10) a.y = H + 10;
        if (a.y > H + 10) a.y = -10;

        ctx.beginPath();
        ctx.arc(a.x, a.y, a.r + Math.sin(a.pulse) * 0.6, 0, Math.PI * 2);
        ctx.fillStyle = a.col + a.alpha * (0.72 + 0.28 * Math.sin(a.pulse)) + ")";
        ctx.fill();

        for (let j = i + 1; j < pts.length; j++) {
          const b = pts[j];
          const dx = b.x - a.x;
          const dy = b.y - a.y;
          const distSq = dx * dx + dy * dy;
          if (distSq < LINK_DIST * LINK_DIST) {
            const dist = Math.sqrt(distSq);
            ctx.beginPath();
            ctx.moveTo(a.x, a.y);
            ctx.lineTo(b.x, b.y);
            ctx.strokeStyle = `rgba(99,102,241,${0.1 * (1 - dist / LINK_DIST)})`;
            ctx.lineWidth = 0.6;
            ctx.stroke();
          }
        }
      }
    }

    function animate(ts) {
      if (!running) return;
      raf = requestAnimationFrame(animate);
      if (ts - last < FRAME_MS) return;
      last = ts;
      drawFrame();
    }

    function onVisibility() {
      if (document.hidden) {
        running = false;
        cancelAnimationFrame(raf);
      } else if (!reduceMotion) {
        running = true;
        last = 0;
        raf = requestAnimationFrame(animate);
      }
    }

    resize();
    initParticles();

    if (reduceMotion) {
      drawFrame(); // one static frame, no animation loop
    } else {
      raf = requestAnimationFrame(animate);
      document.addEventListener("visibilitychange", onVisibility);
    }

    let resizeTimer;
    const onResize = () => {
      clearTimeout(resizeTimer);
      resizeTimer = setTimeout(() => {
        resize();
        initParticles();
      }, 150);
    };
    window.addEventListener("resize", onResize);

    return () => {
      running = false;
      cancelAnimationFrame(raf);
      clearTimeout(resizeTimer);
      window.removeEventListener("resize", onResize);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, []);

  return (
    <div className="fixed inset-0 overflow-hidden pointer-events-none" aria-hidden="true">
      <canvas ref={canvasRef} className="absolute inset-0 z-[1]" />
      <div className="absolute inset-0 z-0">
        <div className="float-orb orb-1" />
        <div className="float-orb orb-2" />
        <div className="float-orb orb-3" />
      </div>

      <style jsx>{`
        .float-orb {
          position: absolute;
          border-radius: 9999px;
          will-change: transform;
        }
        .orb-1 {
          top: -120px;
          left: -80px;
          width: clamp(260px, 40vw, 420px);
          height: clamp(260px, 40vw, 420px);
          background: radial-gradient(circle at 38% 38%, rgba(167, 139, 250, 0.28), rgba(129, 140, 248, 0.12) 55%, transparent 75%);
          animation: floatOrb1 20s ease-in-out infinite;
        }
        .orb-2 {
          top: -60px;
          right: -60px;
          width: clamp(200px, 34vw, 340px);
          height: clamp(200px, 34vw, 340px);
          background: radial-gradient(circle at 60% 40%, rgba(240, 171, 252, 0.22), rgba(196, 181, 253, 0.1) 55%, transparent 75%);
          animation: floatOrb2 24s ease-in-out infinite;
        }
        .orb-3 {
          bottom: -80px;
          left: 12%;
          width: clamp(180px, 28vw, 280px);
          height: clamp(180px, 28vw, 280px);
          background: radial-gradient(circle at 50% 50%, rgba(196, 181, 253, 0.2), rgba(251, 207, 232, 0.1) 55%, transparent 75%);
          animation: floatOrb3 28s ease-in-out infinite;
        }
        @keyframes floatOrb1 {
          0%, 100% { transform: translate(0, 0) scale(1); }
          50% { transform: translate(24px, 18px) scale(1.05); }
        }
        @keyframes floatOrb2 {
          0%, 100% { transform: translate(0, 0) scale(1); }
          50% { transform: translate(-20px, 16px) scale(0.96); }
        }
        @keyframes floatOrb3 {
          0%, 100% { transform: translate(0, 0) scale(1); }
          50% { transform: translate(18px, -14px) scale(1.04); }
        }
        @media (prefers-reduced-motion: reduce) {
          .float-orb { animation: none; }
        }
      `}</style>
    </div>
  );
}
