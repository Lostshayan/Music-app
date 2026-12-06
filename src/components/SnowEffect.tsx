"use client";

import React, { useEffect, useRef } from "react";

interface Flake {
  x: number;
  y: number;
  r: number;
  vy: number;
  vx: number;
  opacity: number;
}

export function SnowOverlay({ enabled }: { enabled: boolean }) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    if (!enabled) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    let raf = 0;
    let width = (canvas.width = window.innerWidth);
    let height = (canvas.height = window.innerHeight);

    const onResize = () => {
      width = canvas.width = window.innerWidth;
      height = canvas.height = window.innerHeight;
    };
    window.addEventListener("resize", onResize);

    const count = Math.min(85, Math.max(40, Math.floor(width / 18)));
    const flakes: Flake[] = Array.from({ length: count }, () => ({
      x: Math.random() * width,
      y: Math.random() * height,
      r: 0.9 + Math.random() * 1.9,
      vy: 0.45 + Math.random() * 0.95,
      vx: (Math.random() - 0.5) * 0.4,
      opacity: 0.35 + Math.random() * 0.55,
    }));

    const tick = () => {
      ctx.clearRect(0, 0, width, height);
      for (const f of flakes) {
        f.y += f.vy;
        f.x += f.vx + Math.sin(f.y * 0.015) * 0.22;

        if (f.y > height - 64) {
          f.y = -6;
          f.x = Math.random() * width;
        }
        if (f.x < -5) f.x = width + 5;
        if (f.x > width + 5) f.x = -5;

        ctx.beginPath();
        ctx.arc(f.x, f.y, f.r, 0, Math.PI * 2);
        ctx.fillStyle = `rgba(235, 244, 255, ${f.opacity})`;
        ctx.fill();
      }
      raf = requestAnimationFrame(tick);
    };

    raf = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener("resize", onResize);
    };
  }, [enabled]);

  if (!enabled) return null;

  return (
    <canvas
      ref={canvasRef}
      className="pointer-events-none fixed inset-0 z-30"
      aria-hidden="true"
    />
  );
}

/** Accumulated snow ridge + icy frost corners sitting on the player bar */
export function PlayerBarSnow({ enabled }: { enabled: boolean }) {
  if (!enabled) return null;

  return (
    <>
      {/* Bumpy snowbank resting along the top edge of the player bar */}
      <div className="pointer-events-none absolute inset-x-0 -top-[9px] h-[10px] overflow-hidden">
        <svg
          viewBox="0 0 1200 20"
          preserveAspectRatio="none"
          className="h-full w-full drop-shadow-[0_-1px_3px_rgba(200,225,255,0.45)]"
        >
          <path
            d="M0,20 L0,12 Q22,4 48,11 Q75,16 105,8 Q138,2 172,10 Q205,16 238,9 Q270,3 305,11 Q340,17 375,8 Q410,1 445,10 Q480,15 515,7 Q552,2 588,11 Q622,16 655,8 Q690,2 725,10 Q760,16 795,9 Q830,3 865,11 Q900,17 935,8 Q970,1 1005,10 Q1040,16 1075,8 Q1112,2 1148,10 Q1174,15 1200,10 L1200,20 Z"
            fill="url(#snow-grad)"
          />
          <defs>
            <linearGradient id="snow-grad" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#f4f8ff" />
              <stop offset="100%" stopColor="#c8dcf5" stopOpacity="0.88" />
            </linearGradient>
          </defs>
        </svg>
      </div>

      {/* Frost / ice crystal corners inside the player bar */}
      <div
        className="pointer-events-none absolute inset-0 overflow-hidden"
        aria-hidden="true"
      >
        <div
          className="absolute -left-6 -bottom-4 h-24 w-44 opacity-50"
          style={{
            background:
              "radial-gradient(ellipse at bottom left, rgba(215, 232, 255, 0.42) 0%, rgba(180, 210, 255, 0.12) 45%, transparent 72%)",
          }}
        />
        <div
          className="absolute -right-6 -bottom-4 h-24 w-44 opacity-55"
          style={{
            background:
              "radial-gradient(ellipse at bottom right, rgba(215, 232, 255, 0.45) 0%, rgba(180, 210, 255, 0.14) 45%, transparent 72%)",
          }}
        />
      </div>
    </>
  );
}
