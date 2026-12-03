'use client';

import React, { memo } from 'react';

const NAVBAR_PARTICLES = [
  { left: '14%', top: '52%', size: 10, color: 'rgba(59, 130, 246, 0.48)', duration: '13s', delay: '0s' },
  { left: '48%', top: '34%', size: 10, color: 'rgba(99, 102, 241, 0.45)', duration: '16s', delay: '-5s' },
  { left: '82%', top: '56%', size: 10, color: 'rgba(14, 165, 233, 0.46)', duration: '15s', delay: '-8s' },
];

/**
 * Ultra-lightweight, lag-free ambient aurora & light-wave background for the navbar.
 * Consolidates aurora orbs into a single multi-gradient mesh layer for minimal GPU load.
 */
function NavbarBackgroundInner() {
  return (
    <div
      aria-hidden="true"
      className="pointer-events-none select-none absolute inset-0 overflow-hidden z-0 bg-gradient-to-r from-[#f3f7ff] via-[#fafbff] to-[#f2f6ff]"
      style={{ contain: 'strict' }}
    >
      {/* Consolidated horizontal multi-aurora mesh layer */}
      <div
        className="navbar-aurora-1 absolute -inset-x-[14%] -inset-y-[35%]"
        style={{
          backgroundImage: [
            'radial-gradient(ellipse 240px 100px at 16% 50%, rgba(37, 99, 235, 0.16) 0%, rgba(56, 189, 248, 0.08) 45%, transparent 75%)',
            'radial-gradient(ellipse 260px 100px at 52% 45%, rgba(99, 102, 241, 0.14) 0%, rgba(168, 85, 247, 0.07) 48%, transparent 76%)',
            'radial-gradient(ellipse 240px 100px at 86% 55%, rgba(14, 165, 233, 0.16) 0%, rgba(45, 212, 191, 0.07) 46%, transparent 76%)',
          ].join(', '),
        }}
      />

      {/* Single flowing silk light wave */}
      <div
        className="navbar-wave-1 absolute -top-4 left-0 w-[125%] h-20"
        style={{
          background:
            'radial-gradient(ellipse 45% 50% at 50% 50%, rgba(59,130,246,0.10) 0%, rgba(139,92,246,0.06) 48%, transparent 76%)',
        }}
      />

      {/* Static subtle micro-dot grid */}
      <div
        className="absolute inset-0 opacity-22"
        style={{
          backgroundImage: 'radial-gradient(rgba(37, 99, 235, 0.15) 1px, transparent 1px)',
          backgroundSize: '20px 20px',
        }}
      />

      {/* 3 lightweight floating light particles */}
      {NAVBAR_PARTICLES.map((p, idx) => (
        <span
          key={idx}
          className="navbar-particle absolute rounded-full"
          style={
            {
              left: p.left,
              top: p.top,
              width: `${p.size}px`,
              height: `${p.size}px`,
              background: `radial-gradient(circle, ${p.color} 0%, transparent 70%)`,
              '--particle-duration': p.duration,
              '--particle-delay': p.delay,
            } as React.CSSProperties
          }
        />
      ))}

      {/* Luminous bottom edge */}
      <div
        className="navbar-shimmer-edge absolute bottom-0 left-0 w-full h-[1.5px]"
        style={{
          background:
            'linear-gradient(90deg, rgba(59,130,246,0) 0%, rgba(59,130,246,0.34) 35%, rgba(99,102,241,0.32) 65%, rgba(14,165,233,0) 100%)',
        }}
      />
    </div>
  );
}

const NavbarBackground = memo(NavbarBackgroundInner);
export default NavbarBackground;
