'use client';

import React, { useState, useRef, useEffect, useCallback } from 'react';
import Link from 'next/link';
import { motion, AnimatePresence } from 'framer-motion';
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
  Play,
  Pause,
  Loader2,
  LayoutGrid,
} from 'lucide-react';
import { cn } from '@/src/lib/utils';

type ExecutionType = 'Automated' | 'External Provider' | 'Human Review';
type InspectorTab = 'output' | 'input' | 'status';

interface FlowStep {
  id: number;
  title: string;
  description: string;
  executionType: ExecutionType;
  icon: React.ComponentType<{ className?: string }>;
  badgeBg: string;
  badgeText: string;
  iconBg: string;
  iconColor: string;
  nodeBorder: string;
  sampleDurationMs: number;
  sampleOutput: Record<string, unknown>;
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
  strokeColor: string;
  pulseColor: string;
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
    strokeColor: '#60a5fa',
    pulseColor: '#2563eb',
    steps: [
      {
        id: 1,
        title: 'Discover Lead',
        description: 'Searches geographic areas using Google Maps and crawls business websites using Playwright.',
        executionType: 'External Provider',
        icon: Search,
        badgeBg: 'bg-blue-50',
        badgeText: 'text-blue-600',
        iconBg: 'bg-blue-50/70',
        iconColor: 'text-blue-600',
        nodeBorder: 'border-blue-200/80',
        sampleDurationMs: 420,
        sampleOutput: { query: 'Dental Clinics', city: 'Austin, TX', raw_discovered: 48, source: 'google_maps' },
      },
      {
        id: 2,
        title: 'Normalize Data',
        description: 'Standardizes URLs, formats phone numbers, and cleans up raw extracted data points.',
        executionType: 'Automated',
        icon: Wand2,
        badgeBg: 'bg-indigo-50',
        badgeText: 'text-indigo-600',
        iconBg: 'bg-indigo-50/70',
        iconColor: 'text-indigo-600',
        nodeBorder: 'border-indigo-200/80',
        sampleDurationMs: 65,
        sampleOutput: { normalized_records: 48, valid_e164_phones: 44, normalized_urls: 41 },
      },
      {
        id: 3,
        title: 'Validate Quality',
        description: 'Checks domain accessibility, verifies email MX records, and validates phone structures.',
        executionType: 'External Provider',
        icon: ShieldCheck,
        badgeBg: 'bg-purple-50',
        badgeText: 'text-purple-600',
        iconBg: 'bg-purple-50/70',
        iconColor: 'text-purple-600',
        nodeBorder: 'border-purple-200/80',
        sampleDurationMs: 310,
        sampleOutput: { reachable_domains: 39, mx_verified_emails: 31, bounced: 3 },
      },
      {
        id: 4,
        title: 'AI Decision & Review',
        description: 'Scores record completeness and flags candidates for user review or lifecycle override on the Leads page.',
        executionType: 'Human Review',
        icon: Gavel,
        badgeBg: 'bg-pink-50',
        badgeText: 'text-pink-600',
        iconBg: 'bg-pink-50/70',
        iconColor: 'text-pink-600',
        nodeBorder: 'border-pink-200/80',
        sampleDurationMs: 120,
        sampleOutput: { avg_completeness: 84, flagged_for_review: 5, auto_approved: 34 },
      },
      {
        id: 5,
        title: 'Secure Save',
        description: 'Persists leads into MongoDB with campaign metadata, source origin, and duplicate flags.',
        executionType: 'Automated',
        icon: Database,
        badgeBg: 'bg-rose-50',
        badgeText: 'text-rose-600',
        iconBg: 'bg-rose-50/70',
        iconColor: 'text-rose-600',
        nodeBorder: 'border-rose-200/80',
        sampleDurationMs: 48,
        sampleOutput: { inserted: 36, duplicates_skipped: 3, collection: 'leads' },
      },
      {
        id: 6,
        title: 'Realtime Push',
        description: 'Streams job progress and saved lead counts to your active dashboard via WebSocket events.',
        executionType: 'Automated',
        icon: Zap,
        badgeBg: 'bg-amber-50',
        badgeText: 'text-amber-600',
        iconBg: 'bg-amber-50/70',
        iconColor: 'text-amber-600',
        nodeBorder: 'border-amber-200/80',
        sampleDurationMs: 18,
        sampleOutput: { ws_event: 'job.completed', saved_leads: 36, status: 'streamed' },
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
    strokeColor: '#a78bfa',
    pulseColor: '#7c3aed',
    steps: [
      {
        id: 1,
        title: 'DOM Extraction',
        description: "Captures visible text, HTML structure, and metadata from the lead's website using a headless scraper.",
        executionType: 'External Provider',
        icon: FileText,
        badgeBg: 'bg-emerald-50',
        badgeText: 'text-emerald-600',
        iconBg: 'bg-emerald-50/70',
        iconColor: 'text-emerald-600',
        nodeBorder: 'border-emerald-200/80',
        sampleDurationMs: 390,
        sampleOutput: { url: 'https://smilecare-austin.com', html_kb: 142, status_code: 200 },
      },
      {
        id: 2,
        title: 'Contextual Parsing',
        description: 'Strips away boilerplate code and navigation menus to isolate the core business description.',
        executionType: 'Automated',
        icon: Filter,
        badgeBg: 'bg-cyan-50',
        badgeText: 'text-cyan-600',
        iconBg: 'bg-cyan-50/70',
        iconColor: 'text-cyan-600',
        nodeBorder: 'border-cyan-200/80',
        sampleDurationMs: 42,
        sampleOutput: { clean_tokens: 1240, sections: ['services', 'about', 'contact'] },
      },
      {
        id: 3,
        title: 'Deep Data Mining',
        description: 'Scans parsed text to extract contact email addresses, key details, and social media links.',
        executionType: 'External Provider',
        icon: BrainCircuit,
        badgeBg: 'bg-violet-50',
        badgeText: 'text-violet-600',
        iconBg: 'bg-violet-50/70',
        iconColor: 'text-violet-600',
        nodeBorder: 'border-violet-200/80',
        sampleDurationMs: 280,
        sampleOutput: { emails: ['hello@smilecare-austin.com'], socials: ['linkedin', 'instagram'] },
      },
      {
        id: 4,
        title: 'Sentiment & Tone',
        description: 'Evaluates website language to classify business focus (e.g., B2B, B2C, service relevance).',
        executionType: 'External Provider',
        icon: SmilePlus,
        badgeBg: 'bg-pink-50',
        badgeText: 'text-pink-600',
        iconBg: 'bg-pink-50/70',
        iconColor: 'text-pink-600',
        nodeBorder: 'border-pink-200/80',
        sampleDurationMs: 210,
        sampleOutput: { segment: 'B2C Healthcare', tone: 'Professional', relevance: 'High' },
      },
      {
        id: 5,
        title: 'Quality Profiling',
        description: 'Computes a Lead Score (0–100) from contact availability, website presence, and AI signals.',
        executionType: 'Automated',
        icon: Award,
        badgeBg: 'bg-amber-50',
        badgeText: 'text-amber-600',
        iconBg: 'bg-amber-50/70',
        iconColor: 'text-amber-600',
        nodeBorder: 'border-amber-200/80',
        sampleDurationMs: 35,
        sampleOutput: { lead_score: 88, tier: 'Hot', factors: { contact: 35, web: 23, ai: 30 } },
      },
      {
        id: 6,
        title: 'CRM Handoff & Override',
        description: 'Saves insights to the lead record so team members can verify, edit, or mark Qualified.',
        executionType: 'Human Review',
        icon: Send,
        badgeBg: 'bg-blue-50',
        badgeText: 'text-blue-600',
        iconBg: 'bg-blue-50/70',
        iconColor: 'text-blue-600',
        nodeBorder: 'border-blue-200/80',
        sampleDurationMs: 28,
        sampleOutput: { stage: 'Enriched', ready_for_outreach: true, audit_logged: true },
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
    strokeColor: '#34d399',
    pulseColor: '#059669',
    steps: [
      {
        id: 1,
        title: 'Prompt & Goal Input',
        description: 'User enters a topic, target audience, or marketing goal for emails, social posts, or captions.',
        executionType: 'Human Review',
        icon: MessageSquareText,
        badgeBg: 'bg-sky-50',
        badgeText: 'text-sky-600',
        iconBg: 'bg-sky-50/70',
        iconColor: 'text-sky-600',
        nodeBorder: 'border-sky-200/80',
        sampleDurationMs: 90,
        sampleOutput: { format: 'Cold Email', audience: 'Dental Clinics', goal: 'Book Demo' },
      },
      {
        id: 2,
        title: 'Context Structuring',
        description: 'Frontend packages the prompt and format rules and calls /ai-content/generate.',
        executionType: 'Automated',
        icon: Filter,
        badgeBg: 'bg-blue-50',
        badgeText: 'text-blue-600',
        iconBg: 'bg-blue-50/70',
        iconColor: 'text-blue-600',
        nodeBorder: 'border-blue-200/80',
        sampleDurationMs: 25,
        sampleOutput: { endpoint: '/ai-content/generate', tone: 'Concise', max_words: 140 },
      },
      {
        id: 3,
        title: 'AI Draft Synthesis',
        description: 'External AI model generates structured marketing copy tailored to your request.',
        executionType: 'External Provider',
        icon: Sparkles,
        badgeBg: 'bg-indigo-50',
        badgeText: 'text-indigo-600',
        iconBg: 'bg-indigo-50/70',
        iconColor: 'text-indigo-600',
        nodeBorder: 'border-indigo-200/80',
        sampleDurationMs: 460,
        sampleOutput: { subject: 'Quick idea for SmileCare Austin', variants: 2, status: 'generated' },
      },
      {
        id: 4,
        title: 'Interactive Modify',
        description: 'User reviews and refines tone, length, or angle via /ai-content/modify.',
        executionType: 'Human Review',
        icon: PenLine,
        badgeBg: 'bg-violet-50',
        badgeText: 'text-violet-600',
        iconBg: 'bg-violet-50/70',
        iconColor: 'text-violet-600',
        nodeBorder: 'border-violet-200/80',
        sampleDurationMs: 110,
        sampleOutput: { action: 'shorten_cta', endpoint: '/ai-content/modify', approved_draft: true },
      },
      {
        id: 5,
        title: 'Session History Sync',
        description: 'Keeps generated drafts and revisions in session history for easy comparison.',
        executionType: 'Automated',
        icon: History,
        badgeBg: 'bg-teal-50',
        badgeText: 'text-teal-600',
        iconBg: 'bg-teal-50/70',
        iconColor: 'text-teal-600',
        nodeBorder: 'border-teal-200/80',
        sampleDurationMs: 22,
        sampleOutput: { saved_to_history: true, revision: 2 },
      },
      {
        id: 6,
        title: 'Outreach Approval',
        description: 'User copies approved text into Email AI Agent or WhatsApp campaigns.',
        executionType: 'Human Review',
        icon: CheckCircle2,
        badgeBg: 'bg-emerald-50',
        badgeText: 'text-emerald-600',
        iconBg: 'bg-emerald-50/70',
        iconColor: 'text-emerald-600',
        nodeBorder: 'border-emerald-200/80',
        sampleDurationMs: 15,
        sampleOutput: { channel: 'Email AI Agent', ready_to_send: true },
      },
    ],
  },
];

// 3 independent horizontal workflow swimlanes (no connections between the 3 flows)
const CANVAS_WIDTH = 1380;
const CANVAS_HEIGHT = 684;
const LANE_WIDTH = 1320;
const LANE_HEIGHT = 204;
const LANE_X = 30;
const LANE_Y: Record<string, number> = {
  'search-leads': 22,
  'ai-analysis': 240,
  'ai-content': 458,
};

const NODE_WIDTH = 186;
const NODE_HEIGHT = 82;

function getDefaultNodePos(idx: number): { x: number; y: number } {
  return {
    x: 20 + idx * 218,
    y: 78 + (idx % 2 === 0 ? -12 : 12),
  };
}

export default function FlowOfLeadFinderPage() {
  const [activeFlowId, setActiveFlowId] = useState<string>(FLOWS[0].id);
  const [selectedStep, setSelectedStep] = useState<{ flowId: string; stepId: number } | null>(null);
  const [inspectorOpen, setInspectorOpen] = useState<boolean>(false);
  const [inspectorTab, setInspectorTab] = useState<InspectorTab>('output');
  const [isAnimating, setIsAnimating] = useState<boolean>(true);
  const [activePulseStep, setActivePulseStep] = useState<number>(1);

  // Per-pipeline interactive simulation state
  const [simState, setSimState] = useState<{
    flowId: string | null;
    runningStep: number | null;
    completedSteps: number[];
  }>({ flowId: null, runningStep: null, completedSteps: [] });

  // Draggable node offsets: key = `${flowId}:${stepId}`
  const [nodeOffsets, setNodeOffsets] = useState<Record<string, { dx: number; dy: number }>>({});
  const nodeDragRef = useRef<{
    key: string;
    flowId: string;
    stepId: number;
    startX: number;
    startY: number;
    origDx: number;
    origDy: number;
    moved: boolean;
  } | null>(null);

  // Canvas zoom & pan state
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const [zoom, setZoom] = useState<number>(0.85);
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

  // Subtle ambient step pulse across nodes 1 -> 6
  useEffect(() => {
    if (!isAnimating || simState.flowId !== null) return;
    const timer = setInterval(() => {
      setActivePulseStep((prev) => (prev >= 6 ? 1 : prev + 1));
    }, 1100);
    return () => clearInterval(timer);
  }, [isAnimating, simState.flowId]);

  const activeFlow = FLOWS.find((f) => f.id === activeFlowId) || FLOWS[0];
  const liveFlow = flowStatusData?.flows?.[activeFlow.id];
  const lastRunDisplay = liveFlow?.last_run
    ? new Date(liveFlow.last_run).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })
    : 'No runs recorded yet';

  const selectedStepObj = selectedStep
    ? FLOWS.find((f) => f.id === selectedStep.flowId)?.steps.find((s) => s.id === selectedStep.stepId) || null
    : null;

  const previousStepObj =
    selectedStep && selectedStep.stepId > 1
      ? FLOWS.find((f) => f.id === selectedStep.flowId)?.steps.find((s) => s.id === selectedStep.stepId - 1) || null
      : null;

  // Run sequential simulation for a pipeline
  const runFlowSimulation = useCallback((flowId: string) => {
    setActiveFlowId(flowId);
    setSimState({ flowId, runningStep: 1, completedSteps: [] });

    const stepDelay = 420;
    for (let step = 1; step <= 6; step++) {
      setTimeout(() => {
        setSimState((prev) => {
          if (prev.flowId !== flowId) return prev;
          const nextCompleted = Array.from({ length: step }, (_, i) => i + 1);
          return {
            flowId,
            runningStep: step < 6 ? step + 1 : null,
            completedSteps: nextCompleted,
          };
        });
      }, step * stepDelay);
    }
  }, []);

  // Fit all 3 independent workflows cleanly inside available viewport
  const fitToScreen = useCallback(() => {
    const el = viewportRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const pad = 24;
    const availW = Math.max(320, rect.width - pad * 2);
    const availH = Math.max(240, rect.height - pad * 2);
    const scale = Math.min(availW / CANVAS_WIDTH, availH / CANVAS_HEIGHT, 1.05);
    const clamped = Math.max(0.4, Math.min(1.25, scale));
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

  // Smoothly focus a specific independent workflow lane
  const focusStage = useCallback((flowId: string) => {
    setActiveFlowId(flowId);
    setSelectedStep(null);
    const el = viewportRef.current;
    const laneY = LANE_Y[flowId];
    if (!el || laneY === undefined) return;
    const rect = el.getBoundingClientRect();
    const targetZoom = Math.min(1.05, Math.max(0.7, (rect.width - 48) / LANE_WIDTH));
    const targetX = rect.width / 2 - (LANE_X + LANE_WIDTH / 2) * targetZoom;
    const targetY = rect.height / 2 - (laneY + LANE_HEIGHT / 2) * targetZoom;
    setZoom(targetZoom);
    setPan({ x: targetX, y: targetY });
  }, []);

  const handleStepZoom = useCallback(
    (delta: number) => {
      const el = viewportRef.current;
      if (!el) return;
      const rect = el.getBoundingClientRect();
      const cx = rect.width / 2;
      const cy = rect.height / 2;
      const nextZoom = Math.max(0.4, Math.min(1.6, Number((zoom + delta).toFixed(2))));
      const ratio = nextZoom / zoom;
      setPan((prev) => ({
        x: cx - (cx - prev.x) * ratio,
        y: cy - (cy - prev.y) * ratio,
      }));
      setZoom(nextZoom);
    },
    [zoom]
  );

  // Keyboard shortcuts: Esc, 0, +, -, ArrowLeft, ArrowRight
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;

      if (e.key === 'Escape') {
        setInspectorOpen(false);
        setSelectedStep(null);
      } else if (e.key === '0') {
        e.preventDefault();
        fitToScreen();
      } else if (e.key === '=' || e.key === '+') {
        e.preventDefault();
        handleStepZoom(0.12);
      } else if (e.key === '-') {
        e.preventDefault();
        handleStepZoom(-0.12);
      } else if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
        e.preventDefault();
        const dir = e.key === 'ArrowRight' ? 1 : -1;
        setInspectorOpen(true);
        setSelectedStep((prev) => {
          const fId = prev?.flowId || activeFlowId;
          const cur = prev?.stepId ?? (dir === 1 ? 0 : 7);
          const next = Math.max(1, Math.min(6, cur + dir));
          return { flowId: fId, stepId: next };
        });
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [activeFlowId, fitToScreen, handleStepZoom]);

  // Pointer panning handlers (background drag to pan)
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
    if (nodeDragRef.current) {
      const drag = nodeDragRef.current;
      const dxScreen = e.clientX - drag.startX;
      const dyScreen = e.clientY - drag.startY;
      if (Math.abs(dxScreen) > 4 || Math.abs(dyScreen) > 4) {
        drag.moved = true;
      }
      if (drag.moved) {
        const nextDx = Math.max(-40, Math.min(40, drag.origDx + dxScreen / zoom));
        const nextDy = Math.max(-22, Math.min(24, drag.origDy + dyScreen / zoom));
        setNodeOffsets((prev) => ({
          ...prev,
          [drag.key]: { dx: nextDx, dy: nextDy },
        }));
      }
      return;
    }

    if (!isPanning || !panStartRef.current) return;
    const dx = e.clientX - panStartRef.current.x;
    const dy = e.clientY - panStartRef.current.y;
    setPan({
      x: panStartRef.current.panX + dx,
      y: panStartRef.current.panY + dy,
    });
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (nodeDragRef.current) {
      const drag = nodeDragRef.current;
      nodeDragRef.current = null;
      if (!drag.moved) {
        setActiveFlowId(drag.flowId);
        setSelectedStep({ flowId: drag.flowId, stepId: drag.stepId });
        setInspectorOpen(true);
      }
      return;
    }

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

  const hasCustomLayout = Object.keys(nodeOffsets).length > 0;

  return (
    <div className="w-full h-[calc(100dvh-118px)] min-h-[540px] flex flex-col overflow-hidden">
      {/* Keyframes for n8n-style animated dashed connectors */}
      <style jsx>{`
        @keyframes flowDash {
          to {
            stroke-dashoffset: -20;
          }
        }
        .animate-flow-dash {
          animation: flowDash 1s linear infinite;
        }
      `}</style>

      {/* Compact Header */}
      <div className="shrink-0 [&>div]:mb-3">
        <PageHeader
          breadcrumbs={[
            { label: 'About & Flow', href: '#' },
            { label: 'Flow of LeadFinder' },
          ]}
          title="Flow of LeadFinder"
          description="Three independent n8n-style workflow pipelines with live simulation and payload inspection."
          action={
            <div className="flex items-center gap-2 flex-wrap">
              <button
                type="button"
                onClick={() => setIsAnimating((prev) => !prev)}
                className={cn(
                  'inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full border text-xs font-semibold transition-colors cursor-pointer',
                  isAnimating
                    ? 'bg-emerald-50 border-emerald-200 text-emerald-700'
                    : 'bg-white hover:bg-slate-50 border-slate-200 text-slate-700'
                )}
              >
                {isAnimating ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
                <span>{isAnimating ? 'Live Flow On' : 'Live Flow Paused'}</span>
              </button>

              <button
                type="button"
                onClick={() => refetchFlowStatus()}
                disabled={isStatusFetching}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full bg-white hover:bg-slate-50 border border-slate-200 text-slate-700 text-xs font-semibold transition-colors cursor-pointer disabled:opacity-50"
              >
                <RefreshCw className={cn('w-3.5 h-3.5 text-blue-600', isStatusFetching && 'animate-spin')} />
                <span>Refresh</span>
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
        {/* Top-Left Floating Flow Jump Toolbar */}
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
          {hasCustomLayout && (
            <>
              <div className="w-px h-4 bg-slate-200" />
              <button
                type="button"
                onClick={() => setNodeOffsets({})}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] font-semibold text-amber-700 bg-amber-50 hover:bg-amber-100 transition-colors cursor-pointer whitespace-nowrap"
                title="Reset dragged nodes"
              >
                <LayoutGrid className="w-3 h-3" />
                <span>Reset Nodes</span>
              </button>
            </>
          )}
        </div>

        {/* Bottom-Left Floating Execution Legend & Shortcuts Hint */}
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
            Drag nodes · Pan · Scroll zoom · ←/→ Step · 0 Fit
          </span>
        </div>

        {/* Bottom-Right Floating Mini-Map + n8n-style Zoom Controls */}
        <div
          data-canvas-interactive="true"
          className="absolute bottom-3 right-3 z-20 flex flex-col items-end gap-2"
        >
          {/* Mini-Map Overview */}
          <div className="hidden md:block w-40 rounded-xl bg-white/95 backdrop-blur-xs border border-slate-200/90 p-2 shadow-sm">
            <div className="text-[9px] font-bold uppercase tracking-wider text-slate-400 mb-1.5 flex items-center justify-between">
              <span>Workflow Map</span>
              <span className="text-blue-600">{FLOWS.findIndex((f) => f.id === activeFlowId) + 1}/3</span>
            </div>
            <div className="space-y-1">
              {FLOWS.map((f) => {
                const active = f.id === activeFlowId;
                return (
                  <button
                    key={f.id}
                    type="button"
                    onClick={() => focusStage(f.id)}
                    className={cn(
                      'w-full h-3.5 rounded-md border flex items-center gap-1 px-1.5 transition-all cursor-pointer',
                      active
                        ? 'bg-blue-50 border-blue-400'
                        : 'bg-slate-50 border-slate-200/80 hover:border-slate-300'
                    )}
                    title={`Focus ${f.tabLabel}`}
                  >
                    {f.steps.map((s) => (
                      <span
                        key={s.id}
                        className={cn(
                          'flex-1 h-1 rounded-full',
                          active ? 'bg-blue-500' : 'bg-slate-300'
                        )}
                      />
                    ))}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="inline-flex items-center gap-1 bg-white/95 backdrop-blur-xs border border-slate-200/90 rounded-xl p-1 shadow-sm">
            <button
              type="button"
              onClick={() => handleStepZoom(-0.12)}
              aria-label="Zoom out"
              title="Zoom out (-)"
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
              title="Zoom in (+)"
              className="p-1.5 rounded-lg text-slate-600 hover:text-slate-900 hover:bg-slate-100 cursor-pointer"
            >
              <ZoomIn className="w-3.5 h-3.5" />
            </button>
            <div className="w-px h-4 bg-slate-200 mx-0.5" />
            <button
              type="button"
              onClick={fitToScreen}
              aria-label="Fit workflow to screen"
              title="Fit to screen (0)"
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
        </div>

        {/* Transformed Infinite Canvas Layer */}
        <div
          className={cn(
            'origin-top-left will-change-transform',
            !isPanning && 'transition-transform duration-200 ease-out'
          )}
          style={{
            width: CANVAS_WIDTH,
            height: CANVAS_HEIGHT,
            transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`,
          }}
        >
          {/* 3 Independent Horizontal Workflow Swimlanes */}
          {FLOWS.map((flow) => {
            const laneY = LANE_Y[flow.id];
            const FlowIcon = flow.icon;
            const isStageActive = flow.id === activeFlowId;
            const stageLive = flowStatusData?.flows?.[flow.id];
            const isSimulatingThisFlow = simState.flowId === flow.id;

            // Compute absolute node positions inside this lane
            const nodePositions = flow.steps.map((step, idx) => {
              const def = getDefaultNodePos(idx);
              const off = nodeOffsets[`${flow.id}:${step.id}`] || { dx: 0, dy: 0 };
              return { x: def.x + off.dx, y: def.y + off.dy };
            });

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
                  left: LANE_X,
                  top: laneY,
                  width: LANE_WIDTH,
                  height: LANE_HEIGHT,
                }}
                className={cn(
                  'absolute rounded-2xl border bg-white/85 backdrop-blur-xs px-5 py-3.5 transition-all cursor-pointer',
                  isStageActive
                    ? 'border-blue-400 ring-2 ring-blue-500/15 shadow-md'
                    : 'border-slate-200/90 hover:border-blue-300 shadow-xs'
                )}
              >
                {/* Independent Workflow Header */}
                <div className="flex items-center justify-between gap-3 pb-2.5 border-b border-slate-100">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <div className="w-7 h-7 rounded-lg bg-blue-50 border border-blue-100 text-blue-600 flex items-center justify-center shrink-0">
                      <FlowIcon className="w-3.5 h-3.5" />
                    </div>
                    <h2 className="text-sm font-bold text-slate-900 truncate">{flow.tabLabel}</h2>
                    <span className="text-[11px] text-slate-400 font-medium hidden sm:inline">
                      · Independent Pipeline
                    </span>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        runFlowSimulation(flow.id);
                      }}
                      className={cn(
                        'inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-semibold border transition-colors cursor-pointer',
                        isSimulatingThisFlow && simState.runningStep !== null
                          ? 'bg-blue-50 text-blue-700 border-blue-200'
                          : 'bg-white hover:bg-blue-50 text-slate-700 hover:text-blue-700 border-slate-200'
                      )}
                      title="Simulate step-by-step execution"
                    >
                      {isSimulatingThisFlow && simState.runningStep !== null ? (
                        <Loader2 className="w-3 h-3 animate-spin text-blue-600" />
                      ) : (
                        <Play className="w-3 h-3 text-blue-600" />
                      )}
                      <span>
                        {isSimulatingThisFlow && simState.runningStep !== null
                          ? `Step ${simState.runningStep}/6`
                          : 'Simulate Run'}
                      </span>
                    </button>

                    {stageLive && (
                      <span
                        className={cn(
                          'inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-semibold border',
                          stageLive.provider_available
                            ? 'bg-emerald-50 text-emerald-700 border-emerald-200/80'
                            : 'bg-amber-50 text-amber-700 border-amber-200/80'
                        )}
                      >
                        <span
                          className={cn(
                            'w-1.5 h-1.5 rounded-full',
                            stageLive.provider_available ? 'bg-emerald-500 animate-pulse' : 'bg-amber-500'
                          )}
                        />
                        {stageLive.provider_available ? 'Ready' : 'Setup'}
                      </span>
                    )}

                    <Link
                      href={flow.route}
                      onClick={(e) => e.stopPropagation()}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-blue-50 text-[11px] font-semibold text-slate-700 hover:text-blue-700 transition-colors"
                    >
                      <span>Open</span>
                      <ExternalLink className="w-3 h-3" />
                    </Link>
                  </div>
                </div>

                {/* Real-time Rubber-Band SVG Layer for S-Curve Connectors */}
                <svg
                  width={LANE_WIDTH}
                  height={LANE_HEIGHT}
                  className="absolute inset-0 pointer-events-none"
                  aria-hidden="true"
                >
                  {flow.steps.map((step, idx) => {
                    if (idx === flow.steps.length - 1) return null;
                    const p1 = nodePositions[idx];
                    const p2 = nodePositions[idx + 1];
                    const x1 = p1.x + NODE_WIDTH;
                    const y1 = p1.y + NODE_HEIGHT / 2;
                    const x2 = p2.x;
                    const y2 = p2.y + NODE_HEIGHT / 2;
                    const midX = (x1 + x2) / 2;
                    const path = `M ${x1} ${y1} C ${midX} ${y1}, ${midX} ${y2}, ${x2} ${y2}`;

                    const isUpstreamHighlighted =
                      selectedStep?.flowId === flow.id && idx + 1 < selectedStep.stepId;
                    const isSimCompleted =
                      isSimulatingThisFlow && simState.completedSteps.includes(step.id);

                    return (
                      <g key={`edge-${flow.id}-${step.id}`}>
                        <path
                          d={path}
                          fill="none"
                          stroke={
                            isSimCompleted
                              ? '#10b981'
                              : isUpstreamHighlighted
                                ? flow.pulseColor
                                : flow.strokeColor
                          }
                          strokeWidth={isSimCompleted || isUpstreamHighlighted ? '2.5' : '2'}
                          strokeDasharray="5 4"
                          className={cn(isAnimating && 'animate-flow-dash')}
                        />
                        <circle
                          cx={x2}
                          cy={y2}
                          r="2.8"
                          fill={isSimCompleted ? '#10b981' : flow.pulseColor}
                        />
                        {isAnimating && (
                          <circle r="2.6" fill={isSimCompleted ? '#10b981' : flow.pulseColor}>
                            <animateMotion dur="1.4s" repeatCount="indefinite" path={path} />
                          </circle>
                        )}
                      </g>
                    );
                  })}
                </svg>

                {/* 6 Draggable n8n-Style Step Nodes */}
                {flow.steps.map((step, idx) => {
                  const StepIcon = step.icon;
                  const pos = nodePositions[idx];
                  const isNodeSelected =
                    selectedStep?.flowId === flow.id && selectedStep?.stepId === step.id;
                  const isUpstreamHighlighted =
                    selectedStep?.flowId === flow.id && step.id <= selectedStep.stepId;
                  const isPulseActive =
                    isAnimating && simState.flowId === null && activePulseStep === step.id;
                  const isSimRunning = isSimulatingThisFlow && simState.runningStep === step.id;
                  const isSimDone =
                    isSimulatingThisFlow && simState.completedSteps.includes(step.id);
                  const isLast = idx === flow.steps.length - 1;

                  // Provider Health Overlay for External Provider nodes
                  const hasFailure =
                    step.executionType === 'External Provider' && Boolean(stageLive?.failure_reason);
                  const needsSetup =
                    step.executionType === 'External Provider' &&
                    stageLive &&
                    !stageLive.provider_available;

                  return (
                    <div
                      key={step.id}
                      data-canvas-interactive="true"
                      onPointerDown={(e) => {
                        e.stopPropagation();
                        const key = `${flow.id}:${step.id}`;
                        const existing = nodeOffsets[key] || { dx: 0, dy: 0 };
                        nodeDragRef.current = {
                          key,
                          flowId: flow.id,
                          stepId: step.id,
                          startX: e.clientX,
                          startY: e.clientY,
                          origDx: existing.dx,
                          origDy: existing.dy,
                          moved: false,
                        };
                      }}
                      style={{
                        left: pos.x,
                        top: pos.y,
                        width: NODE_WIDTH,
                        height: NODE_HEIGHT,
                      }}
                      className={cn(
                        'absolute text-left rounded-xl bg-white border p-2.5 transition-shadow cursor-grab active:cursor-grabbing group',
                        isNodeSelected
                          ? 'border-blue-500 ring-2 ring-blue-500/25 shadow-md z-10'
                          : isSimRunning
                            ? 'border-blue-500 ring-2 ring-blue-500/30 shadow-md z-10'
                            : isSimDone
                              ? 'border-emerald-400 bg-emerald-50/20 shadow-xs'
                              : hasFailure
                                ? 'border-rose-400 ring-1 ring-rose-300'
                                : isUpstreamHighlighted
                                  ? 'border-blue-400 bg-blue-50/20 shadow-sm'
                                  : isPulseActive
                                    ? 'border-blue-400 shadow-sm ring-2 ring-blue-400/15'
                                    : cn(step.nodeBorder, 'hover:border-blue-300 hover:shadow-xs')
                      )}
                    >
                      {/* Input/Output Port Dots */}
                      {idx > 0 && (
                        <span
                          className={cn(
                            'absolute -left-1.5 top-1/2 -translate-y-1/2 w-2.5 h-2.5 rounded-full bg-white border-2 transition-colors',
                            isSimDone
                              ? 'border-emerald-500'
                              : isPulseActive || isUpstreamHighlighted
                                ? 'border-blue-500'
                                : 'border-slate-300 group-hover:border-blue-400'
                          )}
                        />
                      )}
                      {!isLast && (
                        <span
                          className={cn(
                            'absolute -right-1.5 top-1/2 -translate-y-1/2 w-2.5 h-2.5 rounded-full bg-white border-2 transition-colors',
                            isSimDone
                              ? 'border-emerald-500'
                              : isPulseActive || isUpstreamHighlighted
                                ? 'border-blue-500'
                                : 'border-slate-300 group-hover:border-blue-400'
                          )}
                        />
                      )}

                      <div className="flex items-center justify-between gap-1.5 mb-1">
                        <div className="flex items-center gap-1.5 min-w-0">
                          <div className={cn('w-6 h-6 rounded-lg flex items-center justify-center shrink-0', step.iconBg)}>
                            {isSimRunning ? (
                              <Loader2 className="w-3.5 h-3.5 text-blue-600 animate-spin" />
                            ) : isSimDone ? (
                              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
                            ) : (
                              <StepIcon className={cn('w-3.5 h-3.5', step.iconColor)} />
                            )}
                          </div>
                          <span className="text-[10px] font-bold text-slate-400 uppercase">
                            Step {step.id}
                          </span>
                        </div>

                        {isSimDone ? (
                          <span className="px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-700 border border-emerald-200/80 text-[9px] font-bold tabular-nums">
                            {step.sampleDurationMs}ms
                          </span>
                        ) : hasFailure ? (
                          <span
                            className="px-1.5 py-0.5 rounded bg-rose-50 text-rose-700 border border-rose-200 text-[9px] font-bold"
                            title={stageLive?.failure_reason || 'Provider failure'}
                          >
                            Error
                          </span>
                        ) : needsSetup ? (
                          <span className="px-1.5 py-0.5 rounded bg-amber-50 text-amber-700 border border-amber-200 text-[9px] font-bold">
                            Setup
                          </span>
                        ) : (
                          <span
                            className={cn(
                              'px-1.5 py-0.5 rounded text-[9px] font-semibold border',
                              idx === 0
                                ? 'bg-blue-50 text-blue-600 border-blue-200/80'
                                : isLast
                                  ? 'bg-emerald-50 text-emerald-700 border-emerald-200/80'
                                  : EXECUTION_BADGE_STYLES[step.executionType]
                            )}
                          >
                            {idx === 0
                              ? 'Trigger'
                              : isLast
                                ? 'Output'
                                : step.executionType === 'External Provider'
                                  ? 'External'
                                  : step.executionType === 'Human Review'
                                    ? 'Review'
                                    : 'Auto'}
                          </span>
                        )}
                      </div>

                      <div className="text-xs font-bold text-slate-800 truncate">
                        {step.title}
                      </div>
                      <div className="text-[10px] text-slate-400 truncate mt-0.5 flex items-center gap-1">
                        <span className={cn('w-1.5 h-1.5 rounded-full shrink-0', EXECUTION_DOT_STYLES[step.executionType])} />
                        <span>{step.executionType}</span>
                      </div>
                    </div>
                  );
                })}
              </div>
            );
          })}
        </div>

        {/* Floating Right Inspector Drawer with n8n-style Tabs (Output | Input | Status & Retry) */}
        <AnimatePresence>
          {inspectorOpen && (
            <motion.aside
              initial={{ opacity: 0, x: 24 }}
              animate={{ opacity: 1, x: 0 }}
              exit={{ opacity: 0, x: 24 }}
              transition={{ duration: 0.18 }}
              data-canvas-interactive="true"
              className="absolute top-3 right-3 bottom-14 z-30 w-84 max-w-[calc(100%-24px)] bg-white/95 backdrop-blur-md border border-slate-200 rounded-2xl shadow-xl flex flex-col overflow-hidden"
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

              {/* Inspector Tabs when a Step Node is selected */}
              {selectedStepObj && (
                <div className="px-4 pt-2.5 pb-2 border-b border-slate-100 flex items-center gap-1 shrink-0">
                  {(['output', 'input', 'status'] as const).map((tab) => (
                    <button
                      key={tab}
                      type="button"
                      onClick={() => setInspectorTab(tab)}
                      className={cn(
                        'px-2.5 py-1 rounded-lg text-[11px] font-semibold capitalize transition-colors cursor-pointer',
                        inspectorTab === tab
                          ? 'bg-blue-50 text-blue-700 ring-1 ring-blue-200/80'
                          : 'text-slate-500 hover:text-slate-800 hover:bg-slate-50'
                      )}
                    >
                      {tab === 'status' ? 'Status & Retry' : `${tab} JSON`}
                    </button>
                  ))}
                </div>
              )}

              <div className="flex-1 overflow-y-auto p-4 space-y-4 text-xs">
                {selectedStepObj ? (
                  <>
                    <div className="space-y-2">
                      <div className="flex items-center justify-between gap-2">
                        <span
                          className={cn(
                            'inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-semibold border',
                            EXECUTION_BADGE_STYLES[selectedStepObj.executionType]
                          )}
                        >
                          {selectedStepObj.executionType}
                        </span>
                        <span className="text-[11px] font-semibold text-slate-400 tabular-nums">
                          Est. {selectedStepObj.sampleDurationMs}ms
                        </span>
                      </div>
                      <p className="text-slate-600 leading-relaxed">{selectedStepObj.description}</p>
                    </div>

                    {inspectorTab === 'output' && (
                      <div className="space-y-1.5">
                        <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                          Sample Step Output
                        </div>
                        <pre className="rounded-xl bg-slate-900 text-slate-100 p-3 text-[11px] font-mono overflow-x-auto leading-relaxed">
                          {JSON.stringify(selectedStepObj.sampleOutput, null, 2)}
                        </pre>
                      </div>
                    )}

                    {inspectorTab === 'input' && (
                      <div className="space-y-1.5">
                        <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                          {previousStepObj ? `From Step ${previousStepObj.id}: ${previousStepObj.title}` : 'Trigger Payload'}
                        </div>
                        <pre className="rounded-xl bg-slate-900 text-slate-100 p-3 text-[11px] font-mono overflow-x-auto leading-relaxed">
                          {JSON.stringify(
                            previousStepObj
                              ? previousStepObj.sampleOutput
                              : { trigger: 'manual_or_scheduled', flow: activeFlow.id },
                            null,
                            2
                          )}
                        </pre>
                      </div>
                    )}
                  </>
                ) : (
                  <p className="text-slate-600 leading-relaxed">{activeFlow.subheading}</p>
                )}

                {(!selectedStepObj || inspectorTab === 'status') && (
                  <>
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
                  </>
                )}
              </div>

              <div className="p-3 border-t border-slate-100 bg-slate-50/70 flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => runFlowSimulation(activeFlow.id)}
                  className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl bg-white hover:bg-slate-100 border border-slate-200 text-slate-700 text-xs font-semibold transition-colors cursor-pointer"
                >
                  <Play className="w-3 h-3 text-blue-600" />
                  <span>Simulate</span>
                </button>
                <Link
                  href={liveFlow?.retry_path || activeFlow.route}
                  className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold transition-colors"
                >
                  <span>Retry / Run</span>
                  <ExternalLink className="w-3 h-3" />
                </Link>
              </div>
            </motion.aside>
          )}
        </AnimatePresence>
      </div>
    </div>
  );
}
