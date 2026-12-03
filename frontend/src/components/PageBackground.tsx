'use client';

import React, { memo } from 'react';

const PAGE_PARTICLES = [
  { left: '16%', top: '24%', size: 10, color: 'rgba(59, 130, 246, 0.42)', duration: '16s', delay: '0s' },
  { left: '48%', top: '68%', size: 12, color: 'rgba(99, 102, 241, 0.38)', duration: '20s', delay: '-5s' },
  { left: '78%', top: '30%', size: 10, color: 'rgba(14, 165, 233, 0.42)', duration: '18s', delay: '-9s' },
];

/**
 * Ultra-lightweight, lag-free ambient aurora background for all pages.
 * Combines multiple radial-gradient auroras into a single GPU-composited mesh layer
 * using pure translate3d (no texture scaling, no filter: blur, no backdrop-filter).
 */
function PageBackgroundInner() {
  return (
    <div
      aria-hidden="true"
      className="pointer-events-none select-none fixed inset-0 overflow-hidden z-0 bg-gradient-to-br from-[#f4f7ff] via-[#fafbff] to-[#f1f6ff]"
      style={{ contain: 'strict' }}
    >
      {/* Single consolidated multi-aurora mesh layer (pure translate3d, zero resampling) */}
      <div
        className="page-aurora-1 absolute -inset-[12%] rounded-none"
        style={{
          backgroundImage: [
            'radial-gradient(circle 42vw at 18% 20%, rgba(37, 99, 235, 0.11) 0%, rgba(56, 189, 248, 0.05) 45%, transparent 72%)',
            'radial-gradient(circle 40vw at 84% 32%, rgba(99, 102, 241, 0.10) 0%, rgba(168, 85, 247, 0.04) 48%, transparent 74%)',
            'radial-gradient(circle 42vw at 46% 84%, rgba(14, 165, 233, 0.10) 0%, rgba(45, 212, 191, 0.04) 46%, transparent 74%)',
          ].join(', '),
        }}
      />

      {/* Single gentle silk light-wave ribbon */}
      <div
        className="page-wave-1 absolute top-[24vh] -left-[15vw] w-[130vw] h-56"
        style={{
          background:
            'radial-gradient(ellipse 46% 45% at 50% 50%, rgba(59,130,246,0.08) 0%, rgba(139,92,246,0.05) 46%, transparent 74%)',
        }}
      />

      {/* Static subtle micro-dot grid (zero animation cost) */}
      <div
        className="absolute inset-0 opacity-20"
        style={{
          backgroundImage: 'radial-gradient(rgba(37, 99, 235, 0.14) 1px, transparent 1px)',
          backgroundSize: '26px 26px',
        }}
      />

      {/* 3 lightweight floating light particles */}
      {PAGE_PARTICLES.map((p, idx) => (
        <span
          key={idx}
          className="page-particle absolute rounded-full"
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
    </div>
  );
}

const PageBackground = memo(PageBackgroundInner);
export default PageBackground;
