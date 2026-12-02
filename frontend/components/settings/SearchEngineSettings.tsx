'use client';

import React from 'react';
import { Search, Wand2, ShieldCheck, Gavel, Database, Zap } from 'lucide-react';

const flowSteps = [
  {
    id: 1,
    title: 'Discover Lead',
    description: 'Searches geographic areas via Google Maps API and crawls business websites.',
    icon: Search,
  },
  {
    id: 2,
    title: 'Normalize Data',
    description: 'Standardizes URLs, formats phone numbers, and cleans extracted fields.',
    icon: Wand2,
  },
  {
    id: 3,
    title: 'Validate Quality',
    description: 'Checks domain reachability, email MX records, and phone structures.',
    icon: ShieldCheck,
  },
  {
    id: 4,
    title: 'AI Decision',
    description: 'Scores and accepts or filters leads based on overall quality signals.',
    icon: Gavel,
  },
  {
    id: 5,
    title: 'Secure Save',
    description: 'Persists verified leads into the database with complete source metadata.',
    icon: Database,
  },
  {
    id: 6,
    title: 'Realtime Push',
    description: 'Streams final lead states directly to your dashboard via WebSockets.',
    icon: Zap,
  },
];

export default function SearchEngineSettings() {
  return (
    <div className="space-y-4">
      <section className="bg-white border border-slate-200/70 rounded-2xl p-5 sm:p-6 shadow-[0_2px_16px_rgba(15,23,42,0.03)] space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-bold text-slate-900">Search engine pipeline</h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Autonomous 6-stage state machine that discovers, validates, and delivers leads.
            </p>
          </div>
          <span className="inline-flex items-center gap-1.5 self-start sm:self-auto px-3 py-1 rounded-full bg-emerald-50 border border-emerald-200/80 text-[11px] font-semibold text-emerald-700 shrink-0">
            <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />
            System Optimal
          </span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {flowSteps.map((step) => {
            const Icon = step.icon;
            return (
              <div
                key={step.id}
                className="rounded-xl border border-slate-200/70 bg-slate-50/40 p-4 space-y-2.5"
              >
                <div className="flex items-center justify-between">
                  <div className="w-8 h-8 rounded-full bg-blue-50 text-blue-600 border border-blue-100/80 flex items-center justify-center">
                    <Icon className="w-4 h-4" />
                  </div>
                  <span className="text-[11px] font-semibold text-slate-400">
                    Step 0{step.id}
                  </span>
                </div>
                <div>
                  <h3 className="text-sm font-bold text-slate-900">{step.title}</h3>
                  <p className="text-xs text-slate-500 mt-1 leading-relaxed">{step.description}</p>
                </div>
              </div>
            );
          })}
        </div>
      </section>
    </div>
  );
}
