'use client';

import React, { memo } from 'react';

const PARTICLES = [
  { left: '18%', top: '26%', size: 10, color: 'rgba(59, 130, 246, 0.5)', duration: '14s', delay: '0s' },
  { left: '72%', top: '44%', size: 10, color: 'rgba(99, 102, 241, 0.45)', duration: '17s', delay: '-5s' },
  { left: '36%', top: '72%', size: 10, color: 'rgba(14, 165, 233, 0.48)', duration: '19s', delay: '-9s' },
];

/**
 * Ultra-lightweight, lag-free ambient aurora & light-wave background for the sidebar.
 * Consolidates aurora orbs into a single multi-gradient mesh layer for minimal GPU load.
 */
function SidebarBackgroundInner() {
  return (
    <div
      aria-hidden="true"
      className="pointer-events-none select-none absolute inset-0 overflow-hidden z-0 bg-gradient-to-b from-[#f3f7ff] via-[#fafbff] to-[#f2f6ff]"
      style={{ contain: 'strict' }}
    >
      {/* Consolidated multi-aurora mesh layer */}
      <div
        className="sidebar-aurora-1 absolute -inset-[18%]"
        style={{
          backgroundImage: [
            'radial-gradient(circle 190px at 24% 18%, rgba(37, 99, 235, 0.18) 0%, rgba(56, 189, 248, 0.08) 45%, transparent 75%)',
            'radial-gradient(circle 200px at 82% 48%, rgba(99, 102, 241, 0.16) 0%, rgba(168, 85, 247, 0.07) 48%, transparent 76%)',
            'radial-gradient(circle 190px at 26% 84%, rgba(14, 165, 233, 0.16) 0%, rgba(45, 212, 191, 0.07) 46%, transparent 76%)',
          ].join(', '),
        }}
      />

      {/* Single flowing silk light wave */}
      <div
        className="sidebar-wave-1 absolute top-[28%] -left-1/2 w-[200%] h-44"
        style={{
          background:
            'radial-gradient(ellipse 50% 45% at 50% 50%, rgba(59,130,246,0.11) 0%, rgba(139,92,246,0.07) 46%, transparent 74%)',
        }}
      />

      {/* Static subtle micro-dot grid */}
      <div
        className="absolute inset-0 opacity-25"
        style={{
          backgroundImage: 'radial-gradient(rgba(37, 99, 235, 0.15) 1px, transparent 1px)',
          backgroundSize: '20px 20px',
        }}
      />

      {/* 3 lightweight floating light particles */}
      {PARTICLES.map((p, idx) => (
        <span
          key={idx}
          className="sidebar-particle absolute rounded-full"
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

      {/* Luminous right edge */}
      <div
        className="sidebar-shimmer-edge absolute top-0 right-0 w-[1.5px] h-full"
        style={{
          background:
            'linear-gradient(180deg, rgba(59,130,246,0) 0%, rgba(59,130,246,0.34) 35%, rgba(99,102,241,0.32) 65%, rgba(14,165,233,0) 100%)',
        }}
      />
    </div>
  );
}

const SidebarBackground = memo(SidebarBackgroundInner);
export default SidebarBackground;
