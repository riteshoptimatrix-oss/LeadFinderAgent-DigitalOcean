'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { motion, AnimatePresence } from 'framer-motion';
import {
  Search,
  Users,
  Compass,
  Mail,
  MessageSquare,
  Sparkles,
  RotateCcw,
  Phone,
  Settings,
  ArrowRight,
  ChevronRight,
  ChevronDown,
  CheckCircle2,
  ExternalLink,
  SlidersHorizontal,
  Monitor,
  Server,
  Layers,
  Atom,
  FileCode2,
  Palette,
  RefreshCw,
  Box,
  BarChart3,
  Zap,
  Database,
  Globe,
  BrainCircuit,
  Clock,
  Radio,
} from 'lucide-react';
import { cn } from '@/src/lib/utils';

interface GuideFeature {
  id: string;
  name: string;
  tagline: string;
  route: string;
  whereToFind: string;
  badge?: string;
  icon: React.ComponentType<{ className?: string }>;
  steps: string[];
  outcome: string;
  benefit: string;
  behindTheScenes: string;
}

const FEATURES: GuideFeature[] = [
  {
    id: 'search',
    name: 'Search Leads',
    tagline: 'Find businesses by category and city in seconds.',
    route: '/dashboard/search',
    whereToFind: 'Sidebar → Search Leads',
    icon: Search,
    steps: [
      'Type the kind of business you want (e.g. "Real Estate" or "Dentist").',
      'Pick your target state, city, or area.',
      'Click Search and watch new leads appear live.',
      'Open the Leads page to review everything saved.',
    ],
    outcome: 'A clean list of businesses with names, phone numbers, websites, and ratings.',
    benefit: 'Saves hours of manual copying from Google Maps.',
    behindTheScenes:
      'Runs a background Playwright scraper via FastAPI, removes duplicates, saves records to MongoDB, and streams live progress over WebSockets.',
  },
  {
    id: 'leads',
    name: 'Leads & AI Scoring',
    tagline: 'Organize, filter, score websites with AI, and export.',
    route: '/dashboard/leads',
    whereToFind: 'Sidebar → Leads',
    icon: Users,
    steps: [
      'Filter your list by city, category, date, or lead stage.',
      'Click any business to view full details, phone, email, and website.',
      'Click AI Analyze to check their website quality and find hidden emails.',
      'Mark top prospects as Qualified or export to Excel / CSV.',
    ],
    outcome: 'Verified, duplicate-free leads ranked by quality and ready for outreach.',
    benefit: 'Helps you focus on the best prospects instead of messy spreadsheets.',
    behindTheScenes:
      'Paginated FastAPI + MongoDB queries with React Query caching, duplicate detection, and background AI website analysis workers.',
  },
  {
    id: 'auto',
    name: 'Auto LeadFinder',
    tagline: 'Let LeadFinder collect fresh leads automatically.',
    route: '/dashboard/auto-leadfinder',
    whereToFind: 'Sidebar → Auto LeadFinder',
    badge: 'Permission-based',
    icon: Compass,
    steps: [
      'Open Auto LeadFinder from the sidebar.',
      'Choose your target business keywords and locations.',
      'Turn on the schedule so it runs automatically in the background.',
      'Check the Leads page anytime to see newly added prospects.',
    ],
    outcome: 'A steady stream of fresh leads added without manual searching.',
    benefit: 'Keeps your sales pipeline full while you focus on closing deals.',
    behindTheScenes:
      'Uses APScheduler and background FastAPI tasks to run recurring discovery jobs and tag saved records automatically.',
  },
  {
    id: 'email',
    name: 'Email AI Agent',
    tagline: 'Connect your email and send outreach campaigns.',
    route: '/dashboard/email-ai',
    whereToFind: 'Sidebar → Email AI Agent',
    badge: 'Permission-based',
    icon: Mail,
    steps: [
      'Go to Settings → Email AI Agent and enter your email + App Password.',
      'Click Test Connection to make sure everything works.',
      'Open Email AI Agent, pick your leads, and write your message.',
      'Launch the campaign and track sent emails in real time.',
    ],
    outcome: 'Personalized emails sent from your own inbox with live delivery tracking.',
    benefit: 'No need to export contacts to another email tool.',
    behindTheScenes:
      'Auto-detects SMTP/IMAP settings, encrypts credentials, applies safe sending delays, and logs delivery events in MongoDB.',
  },
  {
    id: 'whatsapp',
    name: 'WhatsApp Automation',
    tagline: 'Message qualified leads on WhatsApp using Meta Cloud API.',
    route: '/dashboard/whatsapp-ai',
    whereToFind: 'Sidebar → WhatsApp Automation',
    badge: 'Permission-based',
    icon: MessageSquare,
    steps: [
      'Add your Meta WhatsApp Cloud API token and Phone ID in Settings.',
      'Test the connection to verify your business number.',
      'Open WhatsApp Automation and pick an approved message template.',
      'Select your leads and send your campaign.',
    ],
    outcome: 'Official WhatsApp messages delivered with live status updates.',
    benefit: 'Reaches business owners faster on a channel they check every day.',
    behindTheScenes:
      'Connects to the Meta WhatsApp Business Cloud API (WABA), syncs templates, and handles webhook status callbacks.',
  },
  {
    id: 'ai-content',
    name: 'AI Content Generator',
    tagline: 'Write outreach emails and messages with AI.',
    route: '/dashboard/ai-content',
    whereToFind: 'Sidebar → AI Content Generator',
    icon: Sparkles,
    steps: [
      'Open AI Content Generator from the sidebar.',
      'Describe your offer and who you are reaching out to.',
      'Pick your preferred tone and generate ready-to-use copy.',
      'Copy the message straight into your Email or WhatsApp campaign.',
    ],
    outcome: 'Clear, personalized outreach copy written in seconds.',
    benefit: 'Removes writer’s block so you can launch campaigns faster.',
    behindTheScenes:
      'Sends structured prompt context to the FastAPI AI content service and returns formatted outreach copy.',
  },
];

const JOURNEY_STEPS = [
  {
    num: '1',
    title: 'Search',
    desc: 'Pick a business type and city to find prospects.',
    icon: Search,
  },
  {
    num: '2',
    title: 'Verify',
    desc: 'AI checks websites, finds emails, and removes duplicates.',
    icon: CheckCircle2,
  },
  {
    num: '3',
    title: 'Organize',
    desc: 'Filter your leads and mark top prospects as Qualified.',
    icon: SlidersHorizontal,
  },
  {
    num: '4',
    title: 'Reach Out',
    desc: 'Send personalized Email or WhatsApp campaigns.',
    icon: Mail,
  },
];

export default function AboutLeadFinderPage() {
  const [activeId, setActiveId] = useState<string>(FEATURES[0].id);
  const [showTechDetails, setShowTechDetails] = useState(false);
  const [showStack, setShowStack] = useState(false);

  const activeFeature = FEATURES.find((f) => f.id === activeId) || FEATURES[0];

  return (
    <div className="w-full space-y-6 pb-14">
      {/* 1. CLEAN MINIMAL HERO */}
      <section className="bg-white border border-slate-200/70 rounded-2xl p-6 sm:p-8 shadow-[0_2px_16px_rgba(15,23,42,0.03)]">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-6">
          <div className="space-y-3 max-w-2xl">
            <span className="inline-flex items-center px-3 py-1 rounded-full bg-blue-50 text-blue-700 border border-blue-100/80 text-[11px] font-semibold">
              About LeadFinder · Built by Team Opti Matrix
            </span>
            <h1 className="text-2xl sm:text-3xl font-bold text-slate-900 tracking-tight leading-snug">
              Find businesses, verify contacts, and reach out — all in one place.
            </h1>
            <p className="text-sm text-slate-500 leading-relaxed">
              LeadFinder replaces manual Google Maps copying and messy spreadsheets. Discover local businesses,
              check their websites with AI, organize your pipeline, and send Email or WhatsApp campaigns from a single dashboard.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            <Link
              href="/dashboard/search"
              className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold shadow-sm transition-colors"
            >
              <Search className="w-3.5 h-3.5" />
              <span>Start Finding Leads</span>
            </Link>
            <Link
              href="/dashboard/leads"
              className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-white hover:bg-slate-50 text-slate-700 border border-slate-200/80 text-xs font-semibold transition-colors"
            >
              <span>View Leads</span>
              <ArrowRight className="w-3.5 h-3.5 text-slate-400" />
            </Link>
          </div>
        </div>
      </section>

      {/* 2. HOW IT WORKS IN 4 SIMPLE STEPS */}
      <section className="bg-white border border-slate-200/70 rounded-2xl p-6 shadow-[0_2px_16px_rgba(15,23,42,0.03)] space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-1">
          <h2 className="text-base font-bold text-slate-900">How LeadFinder works</h2>
          <p className="text-xs text-slate-500">Four simple steps from search to outreach</p>
        </div>

        <div className="relative">
          <div className="hidden md:block absolute top-5 left-12 right-12 h-px bg-slate-200 z-0" />
          <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-4 relative z-10">
            {JOURNEY_STEPS.map((step) => {
              const Icon = step.icon;
              return (
                <div key={step.num} className="flex flex-col items-start md:items-center md:text-center gap-3">
                  <div className="flex items-center gap-2.5 md:flex-col md:gap-1.5">
                    <div className="w-10 h-10 rounded-full bg-blue-50 text-blue-600 border border-blue-100 flex items-center justify-center shadow-2xs">
                      <Icon className="w-4 h-4" />
                    </div>
                  </div>
                  <div className="rounded-xl border border-slate-200/70 bg-slate-50/40 p-4 w-full flex-1">
                    <div className="text-[11px] font-bold text-blue-600 mb-0.5">Step {step.num}</div>
                    <h3 className="text-sm font-bold text-slate-900">{step.title}</h3>
                    <p className="text-xs text-slate-500 mt-1 leading-relaxed">{step.desc}</p>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </section>

      {/* 3. INTERACTIVE FEATURE GUIDE (PLAIN ENGLISH + STEP-BY-STEP) */}
      <section className="bg-white border border-slate-200/70 rounded-2xl p-6 shadow-[0_2px_16px_rgba(15,23,42,0.03)] space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-1 border-b border-slate-100 pb-4">
          <div>
            <h2 className="text-base font-bold text-slate-900">What you can do in LeadFinder</h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Click any tool on the left to see how it works in simple steps.
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
          {/* Left Clean Tool List */}
          <div className="lg:col-span-4 space-y-1.5">
            {FEATURES.map((item) => {
              const Icon = item.icon;
              const isSelected = item.id === activeFeature.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    setActiveId(item.id);
                    setShowTechDetails(false);
                  }}
                  className={cn(
                    'w-full text-left px-3.5 py-3 rounded-xl border transition-all flex items-center justify-between gap-3 cursor-pointer',
                    isSelected
                      ? 'bg-blue-50/80 border-blue-200 text-blue-950'
                      : 'bg-white border-slate-200/70 text-slate-700 hover:bg-slate-50'
                  )}
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <div
                      className={cn(
                        'w-8 h-8 rounded-lg flex items-center justify-center shrink-0 border',
                        isSelected
                          ? 'bg-blue-600 text-white border-blue-600'
                          : 'bg-slate-50 text-slate-500 border-slate-200/70'
                      )}
                    >
                      <Icon className="w-4 h-4" />
                    </div>
                    <div className="min-w-0">
                      <div className="text-xs font-bold truncate">{item.name}</div>
                      <div className="text-[11px] text-slate-400 truncate">{item.tagline}</div>
                    </div>
                  </div>
                  <ChevronRight
                    className={cn(
                      'w-4 h-4 shrink-0 transition-transform',
                      isSelected ? 'text-blue-600 translate-x-0.5' : 'text-slate-300'
                    )}
                  />
                </button>
              );
            })}

            {/* Other Helpful Pages */}
            <div className="pt-3 mt-3 border-t border-slate-100 space-y-1.5">
              <div className="px-1 text-[11px] font-semibold text-slate-400 uppercase tracking-wider">
                Also included
              </div>
              <Link
                href="/dashboard/search/history"
                className="flex items-center justify-between px-3 py-2 rounded-xl text-xs font-medium text-slate-600 hover:text-slate-900 hover:bg-slate-50 transition-colors"
              >
                <span className="inline-flex items-center gap-2">
                  <RotateCcw className="w-3.5 h-3.5 text-slate-400" />
                  Search History
                </span>
                <span className="text-[10px] text-slate-400">Past searches</span>
              </Link>
              <Link
                href="/dashboard/calling-ai"
                className="flex items-center justify-between px-3 py-2 rounded-xl text-xs font-medium text-slate-600 hover:text-slate-900 hover:bg-slate-50 transition-colors"
              >
                <span className="inline-flex items-center gap-2">
                  <Phone className="w-3.5 h-3.5 text-slate-400" />
                  Calling AI Agent
                </span>
                <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-amber-50 text-amber-700 border border-amber-200/80">
                  In Progress
                </span>
              </Link>
              <Link
                href="/dashboard/settings"
                className="flex items-center justify-between px-3 py-2 rounded-xl text-xs font-medium text-slate-600 hover:text-slate-900 hover:bg-slate-50 transition-colors"
              >
                <span className="inline-flex items-center gap-2">
                  <Settings className="w-3.5 h-3.5 text-slate-400" />
                  Settings &amp; Profile
                </span>
                <span className="text-[10px] text-slate-400">Account &amp; keys</span>
              </Link>
            </div>
          </div>

          {/* Right Clean Detail Panel */}
          <div className="lg:col-span-8">
            <AnimatePresence mode="wait">
              <motion.div
                key={activeFeature.id}
                initial={{ opacity: 0, y: 4 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -4 }}
                transition={{ duration: 0.16 }}
                className="rounded-2xl border border-slate-200/80 bg-slate-50/40 p-5 sm:p-6 space-y-5"
              >
                {/* Header */}
                <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3 border-b border-slate-200/70 pb-4">
                  <div className="space-y-1">
                    <div className="flex items-center gap-2 flex-wrap">
                      <h3 className="text-base font-bold text-slate-900">{activeFeature.name}</h3>
                      <span className="px-2.5 py-0.5 rounded-full text-[11px] font-medium bg-white text-slate-500 border border-slate-200/80">
                        {activeFeature.whereToFind}
                      </span>
                      {activeFeature.badge && (
                        <span className="px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-blue-50 text-blue-700 border border-blue-100">
                          {activeFeature.badge}
                        </span>
                      )}
                    </div>
                    <p className="text-xs text-slate-600 leading-relaxed">{activeFeature.tagline}</p>
                  </div>

                  <Link
                    href={activeFeature.route}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold transition-colors shrink-0 self-start"
                  >
                    <span>Open {activeFeature.name}</span>
                    <ExternalLink className="w-3.5 h-3.5" />
                  </Link>
                </div>

                {/* Simple Numbered Steps */}
                <div className="space-y-2.5">
                  <div className="text-xs font-bold text-slate-800">How to use it</div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    {activeFeature.steps.map((step, i) => (
                      <div
                        key={i}
                        className="bg-white rounded-xl border border-slate-200/80 p-3.5 flex items-start gap-3"
                      >
                        <span className="w-6 h-6 rounded-full bg-blue-600 text-white text-[11px] font-bold flex items-center justify-center shrink-0 mt-0.5">
                          {i + 1}
                        </span>
                        <p className="text-xs text-slate-700 leading-relaxed">{step}</p>
                      </div>
                    ))}
                  </div>
                </div>

                {/* Result & Benefit */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                  <div className="bg-white rounded-xl border border-slate-200/80 p-4 space-y-1">
                    <div className="text-[11px] font-bold text-emerald-700 uppercase tracking-wider">
                      What you get
                    </div>
                    <p className="text-xs text-slate-600 leading-relaxed">{activeFeature.outcome}</p>
                  </div>
                  <div className="bg-white rounded-xl border border-slate-200/80 p-4 space-y-1">
                    <div className="text-[11px] font-bold text-blue-700 uppercase tracking-wider">
                      Why it helps
                    </div>
                    <p className="text-xs text-slate-600 leading-relaxed">{activeFeature.benefit}</p>
                  </div>
                </div>

                {/* Collapsible Behind-the-Scenes for Technical Readers */}
                <div className="pt-1">
                  <button
                    type="button"
                    onClick={() => setShowTechDetails((v) => !v)}
                    className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-slate-500 hover:text-slate-800 transition-colors cursor-pointer"
                  >
                    <span>{showTechDetails ? 'Hide technical details' : 'How it works behind the scenes'}</span>
                    <ChevronDown
                      className={cn('w-3.5 h-3.5 transition-transform', showTechDetails && 'rotate-180')}
                    />
                  </button>
                  {showTechDetails && (
                    <p className="mt-2 p-3.5 rounded-xl bg-white border border-slate-200/80 text-xs text-slate-600 leading-relaxed">
                      {activeFeature.behindTheScenes}
                    </p>
                  )}
                </div>
              </motion.div>
            </AnimatePresence>
          </div>
        </div>
      </section>

      {/* 4. DEVELOPED BY OPTI MATRIX (CLEAN MINIMAL FOOTER CARD) */}
      <section className="bg-white border border-slate-200/70 rounded-2xl p-6 shadow-[0_2px_16px_rgba(15,23,42,0.03)] space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-center gap-3.5">
            <div className="w-11 h-11 rounded-xl bg-slate-50 border border-slate-200/80 flex items-center justify-center overflow-hidden shrink-0">
              <img src="/logo_mark.png" alt="Opti Matrix" className="w-7 h-7 object-contain" />
            </div>
            <div>
              <div className="flex items-center gap-2 flex-wrap">
                <h2 className="text-sm font-bold text-slate-900">Built by Team Opti Matrix</h2>
                <span className="text-[11px] text-slate-400">· Turn Ideas into Reality</span>
              </div>
              <p className="text-xs text-slate-500 mt-0.5">
                This platform is designed and built by <strong className="font-semibold text-slate-700">Team Opti Matrix</strong> to automate B2B lead discovery, enrichment, and outreach.
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => setShowStack((v) => !v)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-slate-200/80 bg-slate-50/80 hover:bg-slate-100 text-xs font-semibold text-slate-700 transition-colors cursor-pointer self-start sm:self-auto shrink-0"
          >
            <span>{showStack ? 'Hide technology stack' : 'View technology stack'}</span>
            <ChevronDown className={cn('w-3.5 h-3.5 transition-transform', showStack && 'rotate-180')} />
          </button>
        </div>

        {showStack && (
          <div className="pt-4 border-t border-slate-100 grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="space-y-2">
              <div className="flex items-center gap-1.5 text-[11px] font-bold text-slate-500 uppercase tracking-wider">
                <Monitor className="w-3.5 h-3.5 text-blue-600" />
                <span>Frontend</span>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {[
                  { name: 'Next.js 16', icon: Layers },
                  { name: 'React 19', icon: Atom },
                  { name: 'TypeScript', icon: FileCode2 },
                  { name: 'Tailwind CSS v4', icon: Palette },
                  { name: 'React Query', icon: RefreshCw },
                  { name: 'Zustand', icon: Box },
                  { name: 'Recharts', icon: BarChart3 },
                ].map(({ name, icon: TechIcon }) => (
                  <span
                    key={name}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-medium bg-blue-50 text-blue-700 border border-blue-100/80"
                  >
                    <TechIcon className="w-3 h-3 text-blue-600 shrink-0" />
                    <span>{name}</span>
                  </span>
                ))}
              </div>
            </div>

            <div className="space-y-2">
              <div className="flex items-center gap-1.5 text-[11px] font-bold text-slate-500 uppercase tracking-wider">
                <Server className="w-3.5 h-3.5 text-slate-600" />
                <span>Backend &amp; AI</span>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {[
                  { name: 'Python FastAPI', icon: Zap },
                  { name: 'MongoDB (Motor)', icon: Database },
                  { name: 'Playwright', icon: Globe },
                  { name: 'Sentence Transformers', icon: BrainCircuit },
                  { name: 'APScheduler', icon: Clock },
                  { name: 'WebSockets', icon: Radio },
                ].map(({ name, icon: TechIcon }) => (
                  <span
                    key={name}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-medium bg-slate-100 text-slate-700 border border-slate-200/80"
                  >
                    <TechIcon className="w-3 h-3 text-slate-600 shrink-0" />
                    <span>{name}</span>
                  </span>
                ))}
              </div>
            </div>
          </div>
        )}
      </section>
    </div>
  );
}
