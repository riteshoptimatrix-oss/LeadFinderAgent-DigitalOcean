'use client';

import React, { useState, useRef, useEffect, useCallback } from 'react';
import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import api from '@/src/lib/axios';
import { PageHeader } from '@/src/components/common/PageHeader';
import {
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
  ExternalLink,
  RefreshCw,
  AlertTriangle,
  SlidersHorizontal,
  UserCheck,
  Clock,
  ZoomIn,
  ZoomOut,
  Maximize2,
  RotateCcw,
  X,
  PanelRightOpen,
  Move,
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
  accentDot: string;
  steps: FlowStep[];
}

const EXECUTION_BADGE_STYLES: Record<ExecutionType, string> = {
  Automated: 'bg-emerald-50 text-emerald-700 border-emerald-200/80',
  'External Provider': 'bg-amber-50 text-amber-700 border-amber-200/80',
  'Human Review': 'bg-blue-50 text-blue-700 border-blue-200/80',
};

const EXECUTION_DOT_STYLES: Record<ExecutionType, string> = {
  Automated: 'bg-emerald-500',
  'External Provider': 'bg-amber-500',
  'Human Review': 'bg-blue-500',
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
    accentDot: 'bg-blue-500',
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
        nodeBorder: 'border-blue-200/80',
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
        nodeBorder: 'border-indigo-200/80',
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
        nodeBorder: 'border-purple-200/80',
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
        nodeBorder: 'border-pink-200/80',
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
        nodeBorder: 'border-rose-200/80',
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
        nodeBorder: 'border-amber-200/80',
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
    accentDot: 'bg-violet-500',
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
        nodeBorder: 'border-emerald-200/80',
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
        nodeBorder: 'border-cyan-200/80',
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
        nodeBorder: 'border-violet-200/80',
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
        nodeBorder: 'border-pink-200/80',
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
        nodeBorder: 'border-amber-200/80',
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
        nodeBorder: 'border-blue-200/80',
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
    accentDot: 'bg-emerald-500',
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
        nodeBorder: 'border-sky-200/80',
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
        nodeBorder: 'border-blue-200/80',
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
        nodeBorder: 'border-indigo-200/80',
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
        nodeBorder: 'border-violet-200/80',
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
        nodeBorder: 'border-teal-200/80',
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
        nodeBorder: 'border-emerald-200/80',
      },
    ],
  },
];

// Virtual canvas dimensions for the 3-stage n8n-style workflow layout:
// Top-Left: Search Leads Flow (x: 40, y: 40, w: 620, h: 250)
// Top-Right: AI Analysis Flow (x: 740, y: 40, w: 620, h: 250)
// Bottom-Right: AI Content Gen. Flow (x: 740, y: 360, w: 620, h: 250)
const CANVAS_WIDTH = 1400;
const CANVAS_HEIGHT = 650;

const STAGE_POSITIONS: Record<string, { x: number; y: number; w: number; h: number }> = {
  'search-leads': { x: 40, y: 40, w: 620, h: 250 },
  'ai-analysis': { x: 740, y: 40, w: 620, h: 250 },
  'ai-content': { x: 740, y: 360, w: 620, h: 250 },
};

export default function FlowOfLeadFinderPage() {
  const [activeFlowId, setActiveFlowId] = useState<string>(FLOWS[0].id);
  const [selectedStep, setSelectedStep] = useState<{ flowId: string; stepId: number } | null>(null);
  const [inspectorOpen, setInspectorOpen] = useState<boolean>(false);

  // Canvas zoom & pan state
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const [zoom, setZoom] = useState<number>(0.82);
  const [pan, setPan] = useState<{ x: number; y: number }>({ x: 24, y: 20 });
  const [isPanning, setIsPanning] = useState<boolean>(false);
  const panStartRef = useRef<{ x: number; y: number; panX: number; panY: number } | null>(null);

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

  const selectedStepObj = selectedStep
    ? FLOWS.find((f) => f.id === selectedStep.flowId)?.steps.find((s) => s.id === selectedStep.stepId) || null
    : null;

  // Fit entire 3-stage workflow cleanly inside available viewport
  const fitToScreen = useCallback(() => {
    const el = viewportRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const pad = 28;
    const availW = Math.max(320, rect.width - pad * 2);
    const availH = Math.max(240, rect.height - pad * 2);
    const scale = Math.min(availW / CANVAS_WIDTH, availH / CANVAS_HEIGHT, 1.08);
    const clamped = Math.max(0.42, Math.min(1.25, scale));
    const offsetX = (rect.width - CANVAS_WIDTH * clamped) / 2;
    const offsetY = (rect.height - CANVAS_HEIGHT * clamped) / 2;
    setZoom(clamped);
    setPan({ x: Math.max(12, offsetX), y: Math.max(12, offsetY) });
  }, []);

  useEffect(() => {
    fitToScreen();
    window.addEventListener('resize', fitToScreen);
    return () => window.removeEventListener('resize', fitToScreen);
  }, [fitToScreen]);

  // Smoothly focus a specific workflow stage
  const focusStage = (flowId: string) => {
    setActiveFlowId(flowId);
    setSelectedStep(null);
    const el = viewportRef.current;
    const pos = STAGE_POSITIONS[flowId];
    if (!el || !pos) return;
    const rect = el.getBoundingClientRect();
    const targetZoom = Math.min(1.05, Math.max(0.75, (rect.width - 80) / (pos.w + 80)));
    const targetX = rect.width / 2 - (pos.x + pos.w / 2) * targetZoom;
    const targetY = rect.height / 2 - (pos.y + pos.h / 2) * targetZoom;
    setZoom(targetZoom);
    setPan({ x: targetX, y: targetY });
  };

  // Pointer panning handlers (drag-free node click, background drag to pan)
  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement).closest('[data-canvas-interactive="true"]')) {
      return;
    }
    setIsPanning(true);
    panStartRef.current = {
      x: e.clientX,
      y: e.clientY,
      panX: pan.x,
      panY: pan.y,
    };
    e.currentTarget.setPointerCapture(e.pointerId);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!isPanning || !panStartRef.current) return;
    const dx = e.clientX - panStartRef.current.x;
    const dy = e.clientY - panStartRef.current.y;
    setPan({
      x: panStartRef.current.panX + dx,
      y: panStartRef.current.panY + dy,
    });
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!isPanning) return;
    setIsPanning(false);
    panStartRef.current = null;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
  };

  // Wheel zoom centered at pointer
  const handleWheel = (e: React.WheelEvent<HTMLDivElement>) => {
    e.preventDefault();
    const el = viewportRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const mouseX = e.clientX - rect.left;
    const mouseY = e.clientY - rect.top;

    const delta = e.deltaY < 0 ? 0.08 : -0.08;
    const nextZoom = Math.max(0.4, Math.min(1.6, Number((zoom + delta).toFixed(2))));
    if (nextZoom === zoom) return;

    const ratio = nextZoom / zoom;
    setPan({
      x: mouseX - (mouseX - pan.x) * ratio,
      y: mouseY - (mouseY - pan.y) * ratio,
    });
    setZoom(nextZoom);
  };

  const handleStepZoom = (delta: number) => {
    const el = viewportRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const cx = rect.width / 2;
    const cy = rect.height / 2;
    const nextZoom = Math.max(0.4, Math.min(1.6, Number((zoom + delta).toFixed(2))));
    const ratio = nextZoom / zoom;
    setPan({
      x: cx - (cx - pan.x) * ratio,
      y: cy - (cy - pan.y) * ratio,
    });
    setZoom(nextZoom);
  };

  return (
    <div className="w-full h-[calc(100dvh-118px)] min-h-[540px] flex flex-col overflow-hidden">
      {/* Compact Header */}
      <div className="shrink-0 [&>div]:mb-3">
        <PageHeader
          breadcrumbs={[
            { label: 'About & Flow', href: '#' },
            { label: 'Flow of LeadFinder' },
          ]}
          title="Flow of LeadFinder"
          description="Interactive workflow architecture canvas with live operational status."
          action={
            <div className="flex items-center gap-2 flex-wrap">
              <button
                type="button"
                onClick={() => refetchFlowStatus()}
                disabled={isStatusFetching}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full bg-white hover:bg-slate-50 border border-slate-200 text-slate-700 text-xs font-semibold transition-colors cursor-pointer disabled:opacity-50"
              >
                <RefreshCw className={cn('w-3.5 h-3.5 text-blue-600', isStatusFetching && 'animate-spin')} />
                <span>Refresh Status</span>
              </button>

              <button
                type="button"
                onClick={() => setInspectorOpen((prev) => !prev)}
                className={cn(
                  'inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full border text-xs font-semibold transition-colors cursor-pointer',
                  inspectorOpen
                    ? 'bg-blue-50 border-blue-200 text-blue-700'
                    : 'bg-white hover:bg-slate-50 border-slate-200 text-slate-700'
                )}
              >
                <PanelRightOpen className="w-3.5 h-3.5" />
                <span>Details</span>
              </button>

              <Link
                href={activeFlow.route}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold shadow-sm transition-all shrink-0"
              >
                <span>{activeFlow.routeLabel}</span>
                <ExternalLink className="w-3.5 h-3.5" />
              </Link>
            </div>
          }
        />
      </div>

      {/* n8n-Inspired Workflow Canvas Viewport (No-Scroll) */}
      <div
        ref={viewportRef}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
        onWheel={handleWheel}
        className={cn(
          'relative flex-1 min-h-0 rounded-2xl border border-slate-200/80 bg-slate-50/70 shadow-[0_2px_16px_rgba(15,23,42,0.03)] overflow-hidden select-none touch-none',
          isPanning ? 'cursor-grabbing' : 'cursor-grab'
        )}
        style={{
          backgroundImage: 'radial-gradient(#cbd5e1 1px, transparent 1px)',
          backgroundSize: `${Math.max(12, 20 * zoom)}px ${Math.max(12, 20 * zoom)}px`,
          backgroundPosition: `${pan.x}px ${pan.y}px`,
        }}
        role="region"
        aria-label="LeadFinder Workflow Canvas"
      >
        {/* Top-Left Floating Stage Jump Toolbar */}
        <div
          data-canvas-interactive="true"
          className="absolute top-3 left-3 z-20 flex items-center gap-1 bg-white/95 backdrop-blur-xs border border-slate-200/90 rounded-xl p-1 shadow-sm max-w-[calc(100%-24px)] overflow-x-auto"
        >
          <button
            type="button"
            onClick={fitToScreen}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-[11px] font-semibold text-slate-600 hover:text-slate-900 hover:bg-slate-100 transition-colors cursor-pointer whitespace-nowrap"
          >
            <Maximize2 className="w-3 h-3 text-blue-600" />
            <span>All Flows</span>
          </button>
          <div className="w-px h-4 bg-slate-200" />
          {FLOWS.map((flow, idx) => {
            const Icon = flow.icon;
            const isActive = flow.id === activeFlowId;
            return (
              <button
                key={flow.id}
                type="button"
                onClick={() => focusStage(flow.id)}
                className={cn(
                  'inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-[11px] transition-colors cursor-pointer whitespace-nowrap',
                  isActive
                    ? 'bg-blue-50 text-blue-700 font-semibold ring-1 ring-blue-200/80'
                    : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100 font-medium'
                )}
              >
                <Icon className={cn('w-3 h-3', isActive ? 'text-blue-600' : 'text-slate-400')} />
                <span>
                  {idx + 1}. {flow.tabLabel}
                </span>
              </button>
            );
          })}
        </div>

        {/* Bottom-Left Floating Execution Legend & Pan Hint */}
        <div
          data-canvas-interactive="true"
          className="absolute bottom-3 left-3 z-20 hidden sm:flex items-center gap-3 bg-white/95 backdrop-blur-xs border border-slate-200/90 rounded-xl px-3 py-1.5 shadow-sm text-[11px] text-slate-600"
        >
          <span className="inline-flex items-center gap-1.5 font-medium">
            <span className="w-2 h-2 rounded-full bg-emerald-500" />
            Automated
          </span>
          <span className="inline-flex items-center gap-1.5 font-medium">
            <span className="w-2 h-2 rounded-full bg-amber-500" />
            External Provider
          </span>
          <span className="inline-flex items-center gap-1.5 font-medium">
            <span className="w-2 h-2 rounded-full bg-blue-500" />
            Human Review
          </span>
          <span className="w-px h-3.5 bg-slate-200" />
          <span className="inline-flex items-center gap-1 text-slate-400">
            <Move className="w-3 h-3" />
            Drag to pan · Scroll to zoom
          </span>
        </div>

        {/* Bottom-Right Floating n8n-style Zoom Controls */}
        <div
          data-canvas-interactive="true"
          className="absolute bottom-3 right-3 z-20 inline-flex items-center gap-1 bg-white/95 backdrop-blur-xs border border-slate-200/90 rounded-xl p-1 shadow-sm"
        >
          <button
            type="button"
            onClick={() => handleStepZoom(-0.12)}
            aria-label="Zoom out"
            title="Zoom out"
            className="p-1.5 rounded-lg text-slate-600 hover:text-slate-900 hover:bg-slate-100 cursor-pointer"
          >
            <ZoomOut className="w-3.5 h-3.5" />
          </button>
          <span className="w-11 text-center text-[11px] font-bold tabular-nums text-slate-700">
            {Math.round(zoom * 100)}%
          </span>
          <button
            type="button"
            onClick={() => handleStepZoom(0.12)}
            aria-label="Zoom in"
            title="Zoom in"
            className="p-1.5 rounded-lg text-slate-600 hover:text-slate-900 hover:bg-slate-100 cursor-pointer"
          >
            <ZoomIn className="w-3.5 h-3.5" />
          </button>
          <div className="w-px h-4 bg-slate-200 mx-0.5" />
          <button
            type="button"
            onClick={fitToScreen}
            aria-label="Fit workflow to screen"
            title="Fit to screen"
            className="p-1.5 rounded-lg text-slate-600 hover:text-blue-600 hover:bg-blue-50 cursor-pointer"
          >
            <Maximize2 className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => {
              setZoom(1);
              setPan({ x: 24, y: 56 });
            }}
            aria-label="Reset zoom to 100%"
            title="Reset 100%"
            className="p-1.5 rounded-lg text-slate-600 hover:text-slate-900 hover:bg-slate-100 cursor-pointer"
          >
            <RotateCcw className="w-3.5 h-3.5" />
          </button>
        </div>

        {/* Transformed Infinite Canvas Layer */}
        <div
          className="origin-top-left will-change-transform"
          style={{
            width: CANVAS_WIDTH,
            height: CANVAS_HEIGHT,
            transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`,
          }}
        >
          {/* SVG Connectors between the 3 Workflow Stages */}
          <svg
            width={CANVAS_WIDTH}
            height={CANVAS_HEIGHT}
            className="absolute inset-0 pointer-events-none"
            aria-hidden="true"
          >
            <defs>
              <marker
                id="flow-arrow"
                viewBox="0 0 10 10"
                refX="8"
                refY="5"
                markerWidth="6"
                markerHeight="6"
                orient="auto-start-reverse"
              >
                <path d="M 0 1 L 10 5 L 0 9 z" fill="#3b82f6" />
              </marker>
            </defs>

            {/* Horizontal Connector: Search Leads Flow (right edge) -> AI Analysis Flow (left edge) */}
            <path
              d="M 660 165 C 700 165, 700 165, 736 165"
              fill="none"
              stroke="#93c5fd"
              strokeWidth="2.5"
              strokeDasharray="6 4"
              markerEnd="url(#flow-arrow)"
            />

            {/* Vertical Connector: AI Analysis Flow (bottom edge) -> AI Content Gen. Flow (top edge) */}
            <path
              d="M 1050 290 C 1050 325, 1050 325, 1050 356"
              fill="none"
              stroke="#93c5fd"
              strokeWidth="2.5"
              strokeDasharray="6 4"
              markerEnd="url(#flow-arrow)"
            />
          </svg>

          {/* Render the 3 Connected Workflow Stages */}
          {FLOWS.map((flow) => {
            const pos = STAGE_POSITIONS[flow.id];
            const FlowIcon = flow.icon;
            const isStageActive = flow.id === activeFlowId;
            const stageLive = flowStatusData?.flows?.[flow.id];

            return (
              <div
                key={flow.id}
                data-canvas-interactive="true"
                onClick={() => {
                  setActiveFlowId(flow.id);
                  setSelectedStep(null);
                  setInspectorOpen(true);
                }}
                style={{
                  left: pos.x,
                  top: pos.y,
                  width: pos.w,
                  height: pos.h,
                }}
                className={cn(
                  'absolute rounded-2xl border bg-white/85 backdrop-blur-xs p-4 transition-all cursor-pointer flex flex-col justify-between',
                  isStageActive
                    ? 'border-blue-400 ring-2 ring-blue-500/15 shadow-md'
                    : 'border-slate-200/90 hover:border-blue-300 shadow-xs'
                )}
              >
                {/* Port indicators on Stage Container */}
                {flow.id === 'search-leads' && (
                  <span className="absolute -right-1.5 top-1/2 -translate-y-1/2 w-3 h-3 rounded-full bg-white border-2 border-blue-500" />
                )}
                {flow.id === 'ai-analysis' && (
                  <>
                    <span className="absolute -left-1.5 top-1/2 -translate-y-1/2 w-3 h-3 rounded-full bg-white border-2 border-blue-500" />
                    <span className="absolute left-1/2 -bottom-1.5 -translate-x-1/2 w-3 h-3 rounded-full bg-white border-2 border-blue-500" />
                  </>
                )}
                {flow.id === 'ai-content' && (
                  <span className="absolute left-1/2 -top-1.5 -translate-x-1/2 w-3 h-3 rounded-full bg-white border-2 border-blue-500" />
                )}

                {/* Stage Header Bar */}
                <div className="flex items-center justify-between gap-2 pb-2.5 border-b border-slate-100">
                  <div className="flex items-center gap-2 min-w-0">
                    <div className="w-7 h-7 rounded-lg bg-blue-50 border border-blue-100 text-blue-600 flex items-center justify-center shrink-0">
                      <FlowIcon className="w-3.5 h-3.5" />
                    </div>
                    <div className="min-w-0">
                      <h2 className="text-sm font-bold text-slate-900 truncate">{flow.tabLabel}</h2>
                    </div>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    {stageLive && (
                      <span
                        className={cn(
                          'inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold border',
                          stageLive.provider_available
                            ? 'bg-emerald-50 text-emerald-700 border-emerald-200/80'
                            : 'bg-amber-50 text-amber-700 border-amber-200/80'
                        )}
                      >
                        <span
                          className={cn(
                            'w-1.5 h-1.5 rounded-full',
                            stageLive.provider_available ? 'bg-emerald-500' : 'bg-amber-500'
                          )}
                        />
                        {stageLive.provider_available ? 'Ready' : 'Setup'}
                      </span>
                    )}
                    <Link
                      href={flow.route}
                      onClick={(e) => e.stopPropagation()}
                      className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-slate-100 hover:bg-blue-50 text-[10px] font-semibold text-slate-700 hover:text-blue-700 transition-colors"
                    >
                      <span>Open</span>
                      <ExternalLink className="w-2.5 h-2.5" />
                    </Link>
                  </div>
                </div>

                {/* 6 Connected n8n-Style Step Nodes (3x2 Grid with Flow Connectors) */}
                <div className="grid grid-cols-3 gap-x-4 gap-y-3 pt-2.5 relative">
                  {flow.steps.map((step, idx) => {
                    const StepIcon = step.icon;
                    const isNodeSelected =
                      selectedStep?.flowId === flow.id && selectedStep?.stepId === step.id;
                    const hasRightConnector = idx % 3 !== 2;

                    return (
                      <div key={step.id} className="relative">
                        {hasRightConnector && (
                          <div
                            aria-hidden="true"
                            className="absolute -right-4 top-1/2 -translate-y-1/2 w-4 h-0.5 bg-slate-200"
                          />
                        )}
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setActiveFlowId(flow.id);
                            setSelectedStep({ flowId: flow.id, stepId: step.id });
                            setInspectorOpen(true);
                          }}
                          className={cn(
                            'w-full text-left rounded-xl bg-white border p-2.5 transition-all cursor-pointer relative group',
                            isNodeSelected
                              ? 'border-blue-500 ring-2 ring-blue-500/20 shadow-sm'
                              : cn(step.nodeBorder, 'hover:border-blue-300 hover:shadow-xs')
                          )}
                        >
                          {/* Mini Input/Output Port Dots */}
                          <span className="absolute -left-1 top-1/2 -translate-y-1/2 w-2 h-2 rounded-full bg-white border border-slate-300 group-hover:border-blue-400" />
                          <span className="absolute -right-1 top-1/2 -translate-y-1/2 w-2 h-2 rounded-full bg-white border border-slate-300 group-hover:border-blue-400" />

                          <div className="flex items-center justify-between gap-1.5 mb-1">
                            <div className="flex items-center gap-1.5 min-w-0">
                              <div className={cn('w-6 h-6 rounded-lg flex items-center justify-center shrink-0', step.iconBg)}>
                                <StepIcon className={cn('w-3.5 h-3.5', step.iconColor)} />
                              </div>
                              <span className="text-[10px] font-bold text-slate-400 uppercase">
                                #{step.id}
                              </span>
                            </div>
                            <span
                              className={cn('w-2 h-2 rounded-full shrink-0', EXECUTION_DOT_STYLES[step.executionType])}
                              title={step.executionType}
                            />
                          </div>

                          <div className="text-xs font-bold text-slate-800 truncate">
                            {step.title}
                          </div>
                        </button>
                      </div>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </div>

        {/* Floating Right Inspector Drawer (for Selected Node or Stage Details) */}
        {inspectorOpen && (
          <aside
            data-canvas-interactive="true"
            className="absolute top-3 right-3 bottom-14 z-30 w-80 max-w-[calc(100%-24px)] bg-white/95 backdrop-blur-md border border-slate-200 rounded-2xl shadow-xl flex flex-col overflow-hidden"
          >
            <div className="px-4 py-3 border-b border-slate-100 flex items-center justify-between gap-2 shrink-0">
              <div className="min-w-0">
                <span className="text-[10px] font-bold uppercase tracking-wider text-blue-600">
                  {selectedStepObj ? `${activeFlow.tabLabel} · Step ${selectedStepObj.id}` : activeFlow.tabLabel}
                </span>
                <h3 className="text-sm font-bold text-slate-900 truncate">
                  {selectedStepObj ? selectedStepObj.title : activeFlow.heading}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setInspectorOpen(false)}
                aria-label="Close details panel"
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-4 space-y-4 text-xs">
              {selectedStepObj ? (
                <div className="space-y-3">
                  <span
                    className={cn(
                      'inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-semibold border',
                      EXECUTION_BADGE_STYLES[selectedStepObj.executionType]
                    )}
                  >
                    {selectedStepObj.executionType}
                  </span>
                  <p className="text-slate-600 leading-relaxed">{selectedStepObj.description}</p>
                  <button
                    type="button"
                    onClick={() => setSelectedStep(null)}
                    className="text-[11px] font-semibold text-blue-600 hover:underline cursor-pointer"
                  >
                    ← Back to {activeFlow.tabLabel} overview
                  </button>
                </div>
              ) : (
                <p className="text-slate-600 leading-relaxed">{activeFlow.subheading}</p>
              )}

              {/* Live Operational Status */}
              <div className="rounded-xl border border-slate-200/80 bg-slate-50/70 p-3 space-y-2">
                <div className="text-[11px] font-bold text-slate-800 uppercase tracking-wider">
                  Live Status
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-slate-500 inline-flex items-center gap-1">
                    <Clock className="w-3 h-3" /> Last run
                  </span>
                  <strong className="text-slate-800">{lastRunDisplay}</strong>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-slate-500">Version</span>
                  <strong className="text-slate-800">
                    {flowStatusData?.version ? `v${flowStatusData.version}` : 'Unavailable'}
                  </strong>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-slate-500">Provider</span>
                  {liveFlow ? (
                    <span
                      className={cn(
                        'px-2 py-0.5 rounded-full text-[10px] font-semibold border truncate',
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
                  <div className="flex items-start gap-1.5 text-rose-700 bg-rose-50 border border-rose-200/80 p-2 rounded-lg text-[11px]">
                    <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                    <span>Last failure: {liveFlow.failure_reason}</span>
                  </div>
                )}
              </div>

              {/* Dependencies & Retry */}
              <div className="rounded-xl border border-slate-200/80 bg-slate-50/50 p-3 space-y-1.5">
                <div className="flex items-center gap-1.5 font-bold text-slate-900">
                  <AlertTriangle className="w-3.5 h-3.5 text-amber-600" />
                  <span>External Dependencies &amp; Retry</span>
                </div>
                <p className="text-[11px] text-slate-500 font-medium">
                  Depends on: <span className="text-slate-700">{activeFlow.providerDependency}</span>
                </p>
                <p className="text-slate-600 leading-relaxed">{activeFlow.failureAndRetry}</p>
              </div>

              {/* Advisory Scoring */}
              <div className="rounded-xl border border-slate-200/80 bg-slate-50/50 p-3 space-y-1.5">
                <div className="flex items-center gap-1.5 font-bold text-slate-900">
                  <SlidersHorizontal className="w-3.5 h-3.5 text-blue-600" />
                  <span>Scoring Factors (Advisory)</span>
                </div>
                <p className="text-slate-600 leading-relaxed">
                  Scores combine Contact Availability (35%), Website &amp; Domain Reachability (25%), AI Business Relevance (25%), and Profile Completeness (15%).
                </p>
              </div>

              {/* Override & Audit Trail */}
              <div className="rounded-xl border border-slate-200/80 bg-slate-50/50 p-3 space-y-1.5">
                <div className="flex items-center gap-1.5 font-bold text-slate-900">
                  <UserCheck className="w-3.5 h-3.5 text-emerald-600" />
                  <span>Override &amp; Audit Trail</span>
                </div>
                <p className="text-slate-600 leading-relaxed">
                  Data Enrichment (<strong>Discovered, Enriched</strong>) is separate from Sales (<strong>Qualified, Contacted, Excluded</strong>). Users can override stages on the{' '}
                  <Link href="/dashboard/leads" className="text-blue-600 hover:underline font-medium">
                    Leads page
                  </Link>
                  .
                </p>
              </div>
            </div>

            <div className="p-3 border-t border-slate-100 bg-slate-50/70 flex items-center gap-2 shrink-0">
              <Link
                href={liveFlow?.retry_path || activeFlow.route}
                className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold transition-colors"
              >
                <span>Retry / Run</span>
                <ExternalLink className="w-3 h-3" />
              </Link>
            </div>
          </aside>
        )}
      </div>
    </div>
  );
}
