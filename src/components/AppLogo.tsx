import React from "react";

export function AppLogo({ className = "h-7 w-7" }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 64 64"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      aria-label="App Logo"
    >
      <defs>
        <linearGradient id="sonora-bg" x1="8" y1="4" x2="56" y2="60" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#261220" />
          <stop offset="100%" stopColor="#0D0D12" />
        </linearGradient>
        <radialGradient id="sonora-glow" cx="50%" cy="44%" r="52%">
          <stop offset="0%" stopColor="#FA2D48" stopOpacity="0.55" />
          <stop offset="60%" stopColor="#A855F7" stopOpacity="0.18" />
          <stop offset="100%" stopColor="#0D0D12" stopOpacity="0" />
        </radialGradient>
        <linearGradient id="bar-rose" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#FF8FA0" />
          <stop offset="100%" stopColor="#FA2D48" />
        </linearGradient>
      </defs>

      {/* Squircle */}
      <rect x="2" y="2" width="60" height="60" rx="14" fill="url(#sonora-bg)" />
      <rect x="2" y="2" width="60" height="60" rx="14" fill="url(#sonora-glow)" />
      <rect
        x="2.5"
        y="2.5"
        width="59"
        height="59"
        rx="13.5"
        stroke="white"
        strokeOpacity="0.14"
      />

      {/* 4-bar harmonic wave */}
      <rect x="16" y="26" width="5.5" height="14" rx="2.75" fill="url(#bar-rose)" />
      <rect x="24.5" y="19" width="5.5" height="28" rx="2.75" fill="white" fillOpacity="0.96" />
      <rect x="33" y="14" width="5.5" height="38" rx="2.75" fill="white" />
      <rect x="41.5" y="22" width="5.5" height="22" rx="2.75" fill="url(#bar-rose)" />
    </svg>
  );
}
