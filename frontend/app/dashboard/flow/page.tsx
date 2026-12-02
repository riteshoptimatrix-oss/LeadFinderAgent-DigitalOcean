'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { motion, AnimatePresence } from 'framer-motion';
import { useQuery } from '@tanstack/react-query';
import api from '@/src/lib/axios';
import {
  GitBranch,
  Search,
  Wand2,
  ShieldCheck,
  Gavel,
  Database,
  Zap,
  FileText,
  Filter,
  BrainCircuit,
  SmilePlus,
  Award,
  Send,
  Sparkles,
  MessageSquareText,
  PenLine,
  History,
  CheckCircle2,
  Compass,
  CalendarClock,
  Lock,
  Tags,
  Activity,
  ExternalLink,
  RefreshCw,
  AlertTriangle,
  SlidersHorizontal,
  UserCheck,
  Clock,
} from 'lucide-react';
import { cn } from '@/src/lib/utils';

type ExecutionType = 'Automated' | 'External Provider' | 'Human Review';

interface FlowStep {
  id: number;
  title: string;
  description: string;
  executionType: ExecutionType;
  icon: React.ComponentType<{ className?: string }>;
  gradient: string;
  badgeBg: string;
  badgeText: string;
  iconBg: string;
  iconColor: string;
  nodeBorder: string;
}

interface FlowDefinition {
  id: string;
  tabLabel: string;
  heading: string;
  subheading: string;
  route: string;
  routeLabel: string;
  providerDependency: string;
  failureAndRetry: string;
  icon: React.ComponentType<{ className?: string }>;
  spineGradient: string;
  steps: FlowStep[];
}

const EXECUTION_BADGE_STYLES: Record<ExecutionType, string> = {
  Automated: 'bg-emerald-50 text-emerald-700 border-emerald-200/80',
  'External Provider': 'bg-amber-50 text-amber-700 border-amber-200/80',
  'Human Review': 'bg-blue-50 text-blue-700 border-blue-200/80',
};

const FLOWS: FlowDefinition[] = [
  {
    id: 'search-leads',
    tabLabel: 'Search Leads Flow',
    heading: 'Search Engine Architecture',
    subheading:
      'Explains how LeadFinder discovers, normalizes, validates, and stores business records. Steps marked External Provider depend on third-party availability.',
    route: '/dashboard/search',
    routeLabel: 'Open Search Leads',
    providerDependency: 'Google Maps & Target Websites (Playwright)',
    failureAndRetry:
      'If Google Maps rate-limits, blocks with a CAPTCHA, or a target site times out, the session logs the error and can be retried from Search History or Search Leads.',
    icon: Search,
    spineGradient: 'from-blue-200 via-purple-200 to-amber-200',
    steps: [
      {
        id: 1,
        title: 'Discover Lead',
        description: 'Searches geographic areas using Google Maps and crawls business websites using Playwright.',
        executionType: 'External Provider',
        icon: Search,
        gradient: 'from-blue-500 to-cyan-400',
        badgeBg: 'bg-blue-50',
        badgeText: 'text-blue-600',
        iconBg: 'bg-blue-50/70',
        iconColor: 'text-blue-600',
        nodeBorder: 'border-blue-100',
      },
      {
        id: 2,
        title: 'Normalize Data',
        description: 'Standardizes URLs, formats phone numbers, and cleans up raw extracted data points.',
        executionType: 'Automated',
        icon: Wand2,
        gradient: 'from-indigo-500 to-purple-400',
        badgeBg: 'bg-indigo-50',
        badgeText: 'text-indigo-600',
        iconBg: 'bg-indigo-50/70',
        iconColor: 'text-indigo-600',
        nodeBorder: 'border-indigo-100',
      },
      {
        id: 3,
        title: 'Validate Quality',
        description: 'Checks domain accessibility, verifies email MX records, and validates phone structures.',
        executionType: 'External Provider',
        icon: ShieldCheck,
        gradient: 'from-purple-500 to-fuchsia-400',
        badgeBg: 'bg-purple-50',
        badgeText: 'text-purple-600',
        iconBg: 'bg-purple-50/70',
        iconColor: 'text-purple-600',
        nodeBorder: 'border-purple-100',
      },
      {
        id: 4,
        title: 'AI Decision & Review',
        description: 'Scores record completeness and flags candidates for user review or lifecycle override on the Leads page.',
        executionType: 'Human Review',
        icon: Gavel,
        gradient: 'from-pink-500 to-rose-400',
        badgeBg: 'bg-pink-50',
        badgeText: 'text-pink-600',
        iconBg: 'bg-pink-50/70',
        iconColor: 'text-pink-600',
        nodeBorder: 'border-pink-100',
      },
      {
        id: 5,
        title: 'Secure Save',
        description: 'Persists leads into MongoDB with campaign metadata, source origin, and duplicate flags.',
        executionType: 'Automated',
        icon: Database,
        gradient: 'from-rose-500 to-orange-400',
        badgeBg: 'bg-rose-50',
        badgeText: 'text-rose-600',
        iconBg: 'bg-rose-50/70',
        iconColor: 'text-rose-600',
        nodeBorder: 'border-rose-100',
      },
      {
        id: 6,
        title: 'Realtime Push',
        description: 'Streams job progress and saved lead counts to your active dashboard via WebSocket events.',
        executionType: 'Automated',
        icon: Zap,
        gradient: 'from-amber-500 to-yellow-400',
        badgeBg: 'bg-amber-50',
        badgeText: 'text-amber-600',
        iconBg: 'bg-amber-50/70',
        iconColor: 'text-amber-600',
        nodeBorder: 'border-amber-100',
      },
    ],
  },
  {
    id: 'ai-analysis',
    tabLabel: 'AI Analysis Flow',
    heading: 'AI Analysis Architecture',
    subheading:
      'Explains how website content is extracted and scored. AI scores are advisory signals that teams can inspect and override.',
    route: '/dashboard/leads',
    routeLabel: 'Open Leads & AI',
    providerDependency: 'Target Website Availability & AI Model API',
    failureAndRetry:
      'If a website is unreachable or the AI provider returns an error, the lead is marked failed/unscored and can be re-analyzed individually or in bulk.',
    icon: BrainCircuit,
    spineGradient: 'from-emerald-200 via-violet-200 to-blue-200',
    steps: [
      {
        id: 1,
        title: 'DOM Extraction',
        description: "Captures visible text, HTML structure, and metadata from the lead's website using a headless scraper.",
        executionType: 'External Provider',
        icon: FileText,
        gradient: 'from-emerald-500 to-teal-400',
        badgeBg: 'bg-emerald-50',
        badgeText: 'text-emerald-600',
        iconBg: 'bg-emerald-50/70',
        iconColor: 'text-emerald-600',
        nodeBorder: 'border-emerald-100',
      },
      {
        id: 2,
        title: 'Contextual Parsing',
        description: 'Strips away boilerplate code and navigation menus to isolate the core business description.',
        executionType: 'Automated',
        icon: Filter,
        gradient: 'from-cyan-500 to-blue-400',
        badgeBg: 'bg-cyan-50',
        badgeText: 'text-cyan-600',
        iconBg: 'bg-cyan-50/70',
        iconColor: 'text-cyan-600',
        nodeBorder: 'border-cyan-100',
      },
      {
        id: 3,
        title: 'Deep Data Mining',
        description: 'Scans parsed text to extract contact email addresses, key details, and social media links.',
        executionType: 'External Provider',
        icon: BrainCircuit,
        gradient: 'from-violet-500 to-purple-400',
        badgeBg: 'bg-violet-50',
        badgeText: 'text-violet-600',
        iconBg: 'bg-violet-50/70',
        iconColor: 'text-violet-600',
        nodeBorder: 'border-violet-100',
      },
      {
        id: 4,
        title: 'Sentiment & Tone',
        description: 'Evaluates website language to classify business focus (e.g., B2B, B2C, service relevance).',
        executionType: 'External Provider',
        icon: SmilePlus,
        gradient: 'from-pink-500 to-rose-400',
        badgeBg: 'bg-pink-50',
        badgeText: 'text-pink-600',
        iconBg: 'bg-pink-50/70',
        iconColor: 'text-pink-600',
        nodeBorder: 'border-pink-100',
      },
      {
        id: 5,
        title: 'Quality Profiling',
        description: 'Computes a Lead Score (0–100) from contact availability, website presence, and AI signals.',
        executionType: 'Automated',
        icon: Award,
        gradient: 'from-amber-500 to-orange-400',
        badgeBg: 'bg-amber-50',
        badgeText: 'text-amber-600',
        iconBg: 'bg-amber-50/70',
        iconColor: 'text-amber-600',
        nodeBorder: 'border-amber-100',
      },
      {
        id: 6,
        title: 'CRM Handoff & Override',
        description: 'Saves insights to the lead record so team members can verify, edit, or mark Qualified.',
        executionType: 'Human Review',
        icon: Send,
        gradient: 'from-blue-500 to-indigo-400',
        badgeBg: 'bg-blue-50',
        badgeText: 'text-blue-600',
        iconBg: 'bg-blue-50/70',
        iconColor: 'text-blue-600',
        nodeBorder: 'border-blue-100',
      },
    ],
  },
  {
    id: 'ai-content',
    tabLabel: 'AI Content Gen. Flow',
    heading: 'AI Content Generation Architecture',
    subheading:
      'Explains how campaign prompts are turned into editable outreach drafts. Human review is recommended before sending.',
    route: '/dashboard/ai-content',
    routeLabel: 'Open AI Content',
    providerDependency: 'Configured AI Generation Provider',
    failureAndRetry:
      'If the AI provider times out or returns a quota error, an error toast is shown and you can retry generation without losing your prompt.',
    icon: Sparkles,
    spineGradient: 'from-sky-200 via-indigo-200 to-emerald-200',
    steps: [
      {
        id: 1,
        title: 'Prompt & Goal Input',
        description: 'User enters a topic, target audience, or marketing goal for emails, social posts, or captions.',
        executionType: 'Human Review',
        icon: MessageSquareText,
        gradient: 'from-sky-500 to-blue-400',
        badgeBg: 'bg-sky-50',
        badgeText: 'text-sky-600',
        iconBg: 'bg-sky-50/70',
        iconColor: 'text-sky-600',
        nodeBorder: 'border-sky-100',
      },
      {
        id: 2,
        title: 'Context Structuring',
        description: 'Frontend packages the prompt and format rules and calls /ai-content/generate.',
        executionType: 'Automated',
        icon: Filter,
        gradient: 'from-blue-500 to-indigo-400',
        badgeBg: 'bg-blue-50',
        badgeText: 'text-blue-600',
        iconBg: 'bg-blue-50/70',
        iconColor: 'text-blue-600',
        nodeBorder: 'border-blue-100',
      },
      {
        id: 3,
        title: 'AI Draft Synthesis',
        description: 'External AI model generates structured marketing copy tailored to your request.',
        executionType: 'External Provider',
        icon: Sparkles,
        gradient: 'from-indigo-500 to-violet-400',
        badgeBg: 'bg-indigo-50',
        badgeText: 'text-indigo-600',
        iconBg: 'bg-indigo-50/70',
        iconColor: 'text-indigo-600',
        nodeBorder: 'border-indigo-100',
      },
      {
        id: 4,
        title: 'Interactive Modify',
        description: 'User reviews and refines tone, length, or angle via /ai-content/modify.',
        executionType: 'Human Review',
        icon: PenLine,
        gradient: 'from-violet-500 to-purple-400',
        badgeBg: 'bg-violet-50',
        badgeText: 'text-violet-600',
        iconBg: 'bg-violet-50/70',
        iconColor: 'text-violet-600',
        nodeBorder: 'border-violet-100',
      },
      {
        id: 5,
        title: 'Session History Sync',
        description: 'Keeps generated drafts and revisions in session history for easy comparison.',
        executionType: 'Automated',
        icon: History,
        gradient: 'from-teal-500 to-emerald-400',
        badgeBg: 'bg-teal-50',
        badgeText: 'text-teal-600',
        iconBg: 'bg-teal-50/70',
        iconColor: 'text-teal-600',
        nodeBorder: 'border-teal-100',
      },
      {
        id: 6,
        title: 'Outreach Approval',
        description: 'User copies approved text into Email AI Agent or WhatsApp campaigns.',
        executionType: 'Human Review',
        icon: CheckCircle2,
        gradient: 'from-emerald-500 to-green-400',
        badgeBg: 'bg-emerald-50',
        badgeText: 'text-emerald-600',
        iconBg: 'bg-emerald-50/70',
        iconColor: 'text-emerald-600',
        nodeBorder: 'border-emerald-100',
      },
    ],
  },
  {
    id: 'auto-leadfinder',
    tabLabel: 'Auto LeadFinder Flow',
    heading: 'Auto LeadFinder Architecture',
    subheading:
      'Explains scheduled background discovery. Requires user-configured keywords, location, schedule time, and admin permission.',
    route: '/dashboard/auto-leadfinder',
    routeLabel: 'Open Auto LeadFinder',
    providerDependency: 'User Schedule Config + Google Maps (Playwright)',
    failureAndRetry:
      'Failed scheduled runs record an error status in /auto-leadfinder/history and can be triggered again manually or on the next scheduled cycle.',
    icon: Compass,
    spineGradient: 'from-teal-200 via-blue-200 to-indigo-200',
    steps: [
      {
        id: 1,
        title: 'Schedule & Target Setup',
        description: 'User configures business keywords, target city/district, and daily schedule time.',
        executionType: 'Human Review',
        icon: Compass,
        gradient: 'from-teal-500 to-cyan-400',
        badgeBg: 'bg-teal-50',
        badgeText: 'text-teal-600',
        iconBg: 'bg-teal-50/70',
        iconColor: 'text-teal-600',
        nodeBorder: 'border-teal-100',
      },
      {
        id: 2,
        title: 'Access & Config Save',
        description: 'Verifies user automation permission and persists schedule settings via /auto-leadfinder/settings.',
        executionType: 'Automated',
        icon: Lock,
        gradient: 'from-cyan-500 to-sky-400',
        badgeBg: 'bg-cyan-50',
        badgeText: 'text-cyan-600',
        iconBg: 'bg-cyan-50/70',
        iconColor: 'text-cyan-600',
        nodeBorder: 'border-cyan-100',
      },
      {
        id: 3,
        title: 'Scheduled Trigger',
        description: 'APScheduler automatically wakes up at the configured time and queues the discovery job.',
        executionType: 'Automated',
        icon: CalendarClock,
        gradient: 'from-sky-500 to-blue-400',
        badgeBg: 'bg-sky-50',
        badgeText: 'text-sky-600',
        iconBg: 'bg-sky-50/70',
        iconColor: 'text-sky-600',
        nodeBorder: 'border-sky-100',
      },
      {
        id: 4,
        title: 'Background Scraping',
        description: 'Headless Playwright searches Google Maps, normalizes contact details, and filters duplicates.',
        executionType: 'External Provider',
        icon: Search,
        gradient: 'from-blue-500 to-indigo-400',
        badgeBg: 'bg-blue-50',
        badgeText: 'text-blue-600',
        iconBg: 'bg-blue-50/70',
        iconColor: 'text-blue-600',
        nodeBorder: 'border-blue-100',
      },
      {
        id: 5,
        title: 'Auto-Tag & Persist',
        description: 'Saves records into MongoDB tagged as Auto Leads for filtering on the Leads page.',
        executionType: 'Automated',
        icon: Tags,
        gradient: 'from-indigo-500 to-violet-400',
        badgeBg: 'bg-indigo-50',
        badgeText: 'text-indigo-600',
        iconBg: 'bg-indigo-50/70',
        iconColor: 'text-indigo-600',
        nodeBorder: 'border-indigo-100',
      },
      {
        id: 6,
        title: 'Live Task Monitor',
        description: 'Streams job status and run history to ScheduledTasksMonitor for user verification.',
        executionType: 'Automated',
        icon: Activity,
        gradient: 'from-violet-500 to-purple-400',
        badgeBg: 'bg-violet-50',
        badgeText: 'text-violet-600',
        iconBg: 'bg-violet-50/70',
        iconColor: 'text-violet-600',
        nodeBorder: 'border-violet-100',
      },
    ],
  },
];

export default function FlowOfLeadFinderPage() {
  const [activeFlowId, setActiveFlowId] = useState<string>(FLOWS[0].id);

  const { data: flowStatusData, isFetching: isStatusFetching, refetch: refetchFlowStatus } = useQuery({
    queryKey: ['systemFlowStatus'],
    queryFn: async () => {
      try {
        const res = await api.get('/system/flow-status');
        return res.data;
      } catch {
        return null;
      }
    },
    refetchOnWindowFocus: false,
  });

  const activeFlow = FLOWS.find((f) => f.id === activeFlowId) || FLOWS[0];
  const liveFlow = flowStatusData?.flows?.[activeFlow.id];
  const lastRunDisplay = liveFlow?.last_run
    ? new Date(liveFlow.last_run).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })
    : 'No runs recorded yet';

  return (
    <div className="w-full space-y-5 pb-14">
      {/* TOP HEADER CARD */}
      <section className="bg-white border border-slate-200/70 rounded-2xl p-5 sm:p-6 shadow-[0_2px_16px_rgba(15,23,42,0.03)] flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
        <div className="flex items-center gap-3.5">
          <div className="w-10 h-10 rounded-full bg-blue-50 text-blue-600 border border-blue-100/80 flex items-center justify-center shrink-0">
            <GitBranch className="w-4 h-4" />
          </div>
          <div>
            <h1 className="text-lg lg:text-xl font-bold text-slate-900 tracking-tight">
              Flow of LeadFinder
            </h1>
            <p className="text-xs text-slate-500 mt-0.5">
              Architecture guide showing automated steps, external provider dependencies, and human review checkpoints.
            </p>
          </div>
        </div>

        <Link
          href={activeFlow.route}
          className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold shadow-sm transition-all shrink-0"
        >
          <span>{activeFlow.routeLabel}</span>
          <ExternalLink className="w-3.5 h-3.5" />
        </Link>
      </section>

      {/* DIVIDER-SEPARATED FLOW SWITCHER */}
      <div className="bg-white border border-slate-200/70 rounded-2xl px-3 sm:px-4 py-2 shadow-[0_2px_16px_rgba(15,23,42,0.03)]">
        <div
          role="tablist"
          aria-label="LeadFinder flows"
          className="flex items-center overflow-x-auto divide-x divide-slate-200/80"
        >
          {FLOWS.map((flow) => {
            const TabIcon = flow.icon;
            const isActive = flow.id === activeFlow.id;
            return (
              <div key={flow.id} className="px-1.5 first:pl-0 last:pr-0 shrink-0">
                <button
                  type="button"
                  role="tab"
                  aria-selected={isActive}
                  onClick={() => setActiveFlowId(flow.id)}
                  className={cn(
                    'relative inline-flex items-center gap-2 px-3.5 py-2 rounded-xl text-xs sm:text-[13px] whitespace-nowrap transition-all duration-150 cursor-pointer',
                    isActive
                      ? 'bg-blue-50 text-blue-700 font-semibold shadow-2xs ring-1 ring-blue-200/80'
                      : 'text-slate-600 hover:text-slate-900 hover:bg-slate-50 font-medium'
                  )}
                >
                  <TabIcon className={cn('w-3.5 h-3.5', isActive ? 'text-blue-600' : 'text-slate-400')} />
                  <span>{flow.tabLabel}</span>
                </button>
              </div>
            );
          })}
        </div>
      </div>

      {/* MAIN FLOW ARCHITECTURE TIMELINE CARD */}
      <AnimatePresence mode="wait">
        <motion.section
          key={activeFlow.id}
          initial={{ opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: -6 }}
          transition={{ duration: 0.2 }}
          className="bg-white border border-slate-200/70 rounded-2xl p-5 sm:p-8 shadow-[0_2px_16px_rgba(15,23,42,0.03)] space-y-8"
        >
          {/* Architecture Title, Subtitle & Execution Legend */}
          <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4 border-b border-slate-100 pb-5">
            <div className="max-w-2xl">
              <h2 className="text-xl font-bold text-slate-900 tracking-tight">
                {activeFlow.heading}
              </h2>
              <p className="text-sm text-slate-500 mt-1 leading-relaxed">
                {activeFlow.subheading}
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2 text-[11px] shrink-0">
              <span className={cn('px-2.5 py-1 rounded-full border font-semibold', EXECUTION_BADGE_STYLES['Automated'])}>
                Automated
              </span>
              <span className={cn('px-2.5 py-1 rounded-full border font-semibold', EXECUTION_BADGE_STYLES['External Provider'])}>
                External Provider
              </span>
              <span className={cn('px-2.5 py-1 rounded-full border font-semibold', EXECUTION_BADGE_STYLES['Human Review'])}>
                Human Review
              </span>
            </div>
          </div>

          {/* Alternating Left-Right Vertical Timeline */}
          <div className="relative max-w-5xl mx-auto py-2">
            {/* Continuous Center Spine */}
            <div
              className={cn(
                'absolute left-[27px] lg:left-1/2 top-4 bottom-4 w-0.5 bg-gradient-to-b lg:-translate-x-1/2 rounded-full',
                activeFlow.spineGradient
              )}
            />

            <div className="space-y-8 lg:space-y-12">
              {activeFlow.steps.map((step, index) => {
                const Icon = step.icon;
                const isEven = index % 2 === 0;

                return (
                  <motion.div
                    key={step.id}
                    initial={{ opacity: 0, y: 12 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{ duration: 0.25, delay: index * 0.05 }}
                    className="relative flex flex-col lg:flex-row items-start lg:items-center justify-between group"
                  >
                    {/* Card Container */}
                    <div
                      className={cn(
                        'w-full lg:w-[44%] pl-16 sm:pl-20 lg:pl-0 relative',
                        isEven ? 'lg:pr-6 lg:text-right' : 'lg:order-2 lg:pl-6 lg:text-left'
                      )}
                    >
                      {/* Horizontal Connector Line (Desktop) */}
                      <div
                        className={cn(
                          'hidden lg:block absolute top-1/2 -translate-y-1/2 h-px w-8 bg-slate-200 group-hover:bg-blue-300 transition-colors',
                          isEven ? '-right-8' : '-left-8'
                        )}
                      />

                      <div className="bg-white rounded-2xl p-5 sm:p-6 border border-slate-200/70 shadow-[0_2px_16px_rgba(15,23,42,0.03)] hover:border-blue-200/80 hover:shadow-[0_8px_24px_rgba(15,23,42,0.06)] hover:-translate-y-0.5 transition-all duration-200 relative overflow-hidden">
                        {/* Colored Vertical Accent Edge */}
                        <div
                          className={cn(
                            'absolute top-0 w-1 h-full bg-gradient-to-b',
                            step.gradient,
                            isEven ? 'left-0 lg:left-auto lg:right-0' : 'left-0'
                          )}
                        />

                        <div
                          className={cn(
                            'flex items-center gap-2 mb-2 flex-wrap',
                            isEven ? 'lg:justify-end' : 'lg:justify-start'
                          )}
                        >
                          {!isEven && (
                            <span
                              className={cn(
                                'text-[10px] font-bold px-2.5 py-0.5 rounded-md uppercase tracking-wider hidden lg:inline-block',
                                step.badgeBg,
                                step.badgeText
                              )}
                            >
                              Step {step.id}
                            </span>
                          )}
                          <h3 className="text-base font-bold text-slate-900">{step.title}</h3>
                          {isEven && (
                            <span
                              className={cn(
                                'text-[10px] font-bold px-2.5 py-0.5 rounded-md uppercase tracking-wider hidden lg:inline-block',
                                step.badgeBg,
                                step.badgeText
                              )}
                            >
                              Step {step.id}
                            </span>
                          )}
                          {/* Mobile Step Badge */}
                          <span
                            className={cn(
                              'text-[10px] font-bold px-2.5 py-0.5 rounded-md uppercase tracking-wider lg:hidden',
                              step.badgeBg,
                              step.badgeText
                            )}
                          >
                            Step {step.id}
                          </span>
                        </div>

                        <p className="text-xs sm:text-sm text-slate-500 leading-relaxed">
                          {step.description}
                        </p>

                        <div
                          className={cn(
                            'mt-3 flex items-center',
                            isEven ? 'lg:justify-end' : 'lg:justify-start'
                          )}
                        >
                          <span
                            className={cn(
                              'inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-semibold border',
                              EXECUTION_BADGE_STYLES[step.executionType]
                            )}
                          >
                            {step.executionType}
                          </span>
                        </div>
                      </div>
                    </div>

                    {/* Center Node (Icon) */}
                    <div className="absolute left-0 lg:left-1/2 top-4 lg:top-1/2 lg:-translate-x-1/2 lg:-translate-y-1/2 flex items-center justify-center z-10 w-14 h-14">
                      <div
                        className={cn(
                          'w-12 h-12 rounded-2xl bg-white border-2 shadow-sm flex items-center justify-center relative group-hover:scale-110 transition-transform duration-200',
                          step.nodeBorder
                        )}
                      >
                        <div className={cn('w-9 h-9 rounded-xl flex items-center justify-center', step.iconBg)}>
                          <Icon className={cn('w-5 h-5', step.iconColor)} />
                        </div>
                      </div>
                    </div>

                    {/* Spacer Column on Desktop */}
                    <div className={cn('hidden lg:block w-[44%]', isEven ? 'lg:order-2' : '')} />
                  </motion.div>
                );
              })}
            </div>
          </div>

          {/* TRANSPARENCY, LIVE OPERATIONAL STATUS, SCORING & OVERRIDE */}
          <div className="pt-6 border-t border-slate-100 space-y-4">
            {/* Per-Flow Operational Status Strip (Connected to /api/v1/system/flow-status) */}
            <div className="rounded-xl border border-slate-200/70 bg-slate-50/60 p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-xs">
                <div className="inline-flex items-center gap-1.5">
                  <Clock className="w-3.5 h-3.5 text-slate-400" />
                  <span className="text-slate-500">Last run:</span>
                  <strong className="text-slate-800 font-semibold">{lastRunDisplay}</strong>
                </div>
                <div className="inline-flex items-center gap-1.5">
                  <span className="text-slate-500">Version:</span>
                  <strong className="text-slate-800 font-semibold">
                    {flowStatusData?.version ? `v${flowStatusData.version}` : 'Unavailable'}
                  </strong>
                </div>
                <div className="inline-flex items-center gap-1.5">
                  <span className="text-slate-500">Provider:</span>
                  {liveFlow ? (
                    <span
                      className={cn(
                        'px-2 py-0.5 rounded-full text-[11px] font-semibold border',
                        liveFlow.provider_available
                          ? 'bg-emerald-50 text-emerald-700 border-emerald-200/80'
                          : 'bg-amber-50 text-amber-700 border-amber-200/80'
                      )}
                    >
                      {liveFlow.provider_label} · {liveFlow.provider_available ? 'Available' : 'Not Configured'}
                    </span>
                  ) : (
                    <span className="text-slate-400">Not verified</span>
                  )}
                </div>
                {liveFlow?.failure_reason && (
                  <div className="inline-flex items-center gap-1.5 text-rose-700 bg-rose-50 border border-rose-200/80 px-2.5 py-0.5 rounded-full text-[11px] font-medium">
                    <AlertTriangle className="w-3 h-3 shrink-0" />
                    <span>Last failure: {liveFlow.failure_reason}</span>
                  </div>
                )}
              </div>

              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => refetchFlowStatus()}
                  disabled={isStatusFetching}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-[11px] font-semibold text-slate-700 transition-colors cursor-pointer disabled:opacity-50"
                >
                  <RefreshCw className={cn('w-3 h-3 text-blue-600', isStatusFetching && 'animate-spin')} />
                  <span>Refresh</span>
                </button>
                <Link
                  href={liveFlow?.retry_path || activeFlow.route}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-blue-50 hover:bg-blue-100 text-blue-700 border border-blue-200/80 text-[11px] font-semibold transition-colors"
                >
                  <span>Retry / Run</span>
                  <ExternalLink className="w-3 h-3" />
                </Link>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <div className="rounded-xl border border-slate-200/70 bg-slate-50/50 p-4 space-y-1.5">
                <div className="flex items-center gap-1.5 text-xs font-bold text-slate-900">
                  <AlertTriangle className="w-3.5 h-3.5 text-amber-600" />
                  <span>External Dependencies &amp; Retry</span>
                </div>
                <p className="text-[11px] text-slate-500 font-medium">
                  Depends on: <span className="text-slate-700">{activeFlow.providerDependency}</span>
                </p>
                <p className="text-xs text-slate-600 leading-relaxed">{activeFlow.failureAndRetry}</p>
              </div>

              <div className="rounded-xl border border-slate-200/70 bg-slate-50/50 p-4 space-y-1.5">
                <div className="flex items-center gap-1.5 text-xs font-bold text-slate-900">
                  <SlidersHorizontal className="w-3.5 h-3.5 text-blue-600" />
                  <span>Scoring Factors (Advisory)</span>
                </div>
                <p className="text-xs text-slate-600 leading-relaxed">
                  Scores combine Contact Availability (35%), Website &amp; Domain Reachability (25%), AI Business Relevance (25%), and Profile Completeness (15%). Thresholds are configurable per workspace.
                </p>
              </div>

              <div className="rounded-xl border border-slate-200/70 bg-slate-50/50 p-4 space-y-1.5">
                <div className="flex items-center gap-1.5 text-xs font-bold text-slate-900">
                  <UserCheck className="w-3.5 h-3.5 text-emerald-600" />
                  <span>Override &amp; Audit Trail</span>
                </div>
                <p className="text-xs text-slate-600 leading-relaxed">
                  Data Enrichment (<strong className="text-slate-800">Discovered, Enriched</strong>) is separate from Sales (<strong className="text-slate-800">Qualified, Contacted, Excluded</strong>). Users can override stages on the{' '}
                  <Link href="/dashboard/leads" className="text-blue-600 hover:underline font-medium">
                    Leads page
                  </Link>
                  , with changes logged for audit.
                </p>
              </div>
            </div>
          </div>
        </motion.section>
      </AnimatePresence>
    </div>
  );
}
