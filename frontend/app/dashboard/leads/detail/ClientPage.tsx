"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import { useSearchParams, useRouter } from "next/navigation";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import api from "@/lib/axios";
import Link from "next/link";
import { toast } from "sonner";
import {
  Activity,
  AlertCircle,
  AlertTriangle,
  ArrowLeft,
  BarChart3,
  Building2,
  CheckCircle,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Code,
  Copy,
  ExternalLink,
  Eye,
  FileText,
  Filter,
  Flame,
  Gauge,
  Globe,
  HelpCircle,
  Layers,
  Lightbulb,
  Loader2,
  Mail,
  MapPin,
  MessageCircle,
  Music2,
  Navigation,
  Palette,
  Phone,
  Play,
  RefreshCw,
  Send,
  Server,
  Share2,
  Shield,
  ShieldAlert,
  ShieldCheck,
  Smartphone,
  Sparkles,
  Star,
  Tag,
  ThumbsUp,
  Timer,
  Trash2,
  TrendingUp,
  User,
  Wifi,
  Zap,
} from "lucide-react";
import { AnimatePresence, motion } from "framer-motion";
import LeadAnalysisDrawer from "@/src/components/leads/LeadAnalysisDrawer";
import { WebsiteTechnologyStack } from "@/src/components/ai-analysis/ui/WebsiteTechnologyStack";
import { WebsitePerformanceAudit } from "@/src/components/ai-analysis/ui/WebsitePerformanceAudit";
import { WebsiteSecurityAudit } from "@/src/components/ai-analysis/ui/WebsiteSecurityAudit";
import { SEOIntelligenceAudit } from "@/src/components/ai-analysis/ui/SEOIntelligenceAudit";
import { WebsiteUIUXIntelligence } from "@/src/components/ai-analysis/ui/WebsiteUIUXIntelligence";

const API_BASE_URL = process.env.NEXT_PUBLIC_API_URL || "http://127.0.0.1:8000/api/v1";

const PIPELINE_STAGES = [
  "New Lead",
  "Website Analyzed",
  "Needs Review",
  "Contact Ready",
  "Email Sent",
  "WhatsApp Sent",
  "Follow-up Scheduled",
  "Meeting Scheduled",
  "Proposal Sent",
  "Negotiation",
  "Won",
  "Lost",
  "On Hold",
  "Archived",
];

const PRIMARY_PIPELINE_STEPS = [
  "New Lead",
  "Website Analyzed",
  "Contact Ready",
  "Meeting Scheduled",
  "Proposal Sent",
  "Won",
];

type AnyRecord = Record<string, unknown>;

const isPresent = (value: unknown) => value !== undefined && value !== null && value !== "";
const asArray = (value: unknown) => (Array.isArray(value) ? value.filter(Boolean) : value ? [value] : []);
const unique = (items: unknown[]) => Array.from(new Set(items.filter(Boolean).map(String)));

const normalizePhone = (phone: unknown) => {
  if (!phone) return undefined;
  const s = String(phone).trim();
  if (["null", "undefined", "n/a", "-", "unknown", "none"].includes(s.toLowerCase())) return undefined;
  const stripped = s.replace(/[^\d]/g, "");
  if (stripped.length >= 10) {
    return stripped.slice(-10) || undefined;
  }
  return stripped || undefined;
};

const normalizeEmail = (email: unknown) => {
  if (!email) return undefined;
  const s = String(email).trim().toLowerCase();
  if (["null", "undefined", "n/a", "-", "unknown", "none"].includes(s) || !s) return undefined;
  return s;
};

const uniquePhones = (items: unknown[]) => {
  const seen = new Set<string>();
  const uniqueItems: string[] = [];
  for (const item of items) {
    if (!item) continue;
    const norm = normalizePhone(item);
    if (norm && !seen.has(norm)) {
      seen.add(norm);
      uniqueItems.push(String(item).trim());
    }
  }
  return uniqueItems;
};

const uniqueEmails = (items: unknown[]) => {
  const seen = new Set<string>();
  const uniqueItems: string[] = [];
  for (const item of items) {
    if (!item) continue;
    const norm = normalizeEmail(item);
    if (norm && !seen.has(norm)) {
      seen.add(norm);
      uniqueItems.push(norm);
    }
  }
  return uniqueItems;
};

const display = (value: unknown, fallback = "Not Available") => (isPresent(value) ? String(value) : fallback);
const asOptionalString = (value: unknown) => (isPresent(value) ? String(value) : undefined);
const numericScore = (value: unknown) => {
  if (!isPresent(value)) return undefined;
  const numberValue = Number(value);
  return Number.isFinite(numberValue) ? Math.max(0, Math.min(100, Math.round(numberValue))) : undefined;
};

const getScoreGrade = (score?: number) => {
  if (score === undefined || score === null) return { grade: "—", label: "Pending", color: "text-slate-400", bg: "bg-slate-50", border: "border-slate-200" };
  if (score >= 90) return { grade: "A+", label: "Exceptional", color: "text-emerald-700", bg: "bg-emerald-50", border: "border-emerald-200" };
  if (score >= 80) return { grade: "A", label: "Good", color: "text-emerald-600", bg: "bg-emerald-50", border: "border-emerald-200" };
  if (score >= 70) return { grade: "B", label: "Average", color: "text-blue-600", bg: "bg-blue-50", border: "border-blue-200" };
  if (score >= 50) return { grade: "C", label: "Needs Work", color: "text-amber-600", bg: "bg-amber-50", border: "border-amber-200" };
  return { grade: "D", label: "High Pitch Potential", color: "text-red-600", bg: "bg-red-50", border: "border-red-200" };
};

type Recommendation = {
  category?: string;
  priority?: string;
  title?: string;
  recommendation?: string;
  impact?: string;
  difficulty?: string;
  estimated_benefit?: string;
  status?: string;
  reference_url?: string;
};

const toRecommendation = (item: unknown): Recommendation | null => {
  if (!item) return null;
  if (typeof item === "string") return { recommendation: item };
  if (typeof item === "object") {
    const r = item as AnyRecord;
    const recommendation = asOptionalString(r.recommendation ?? r.description ?? r.action ?? r.issue);
    const title = asOptionalString(r.title ?? r.name ?? r.service_name);
    const category = asOptionalString(r.category);
    if (!recommendation && !title && !category) {
      const fallback = asOptionalString(r.summary ?? r.text ?? r.suggestion);
      return fallback ? { recommendation: fallback } : null;
    }
    return {
      category,
      priority: asOptionalString(r.priority),
      title,
      recommendation,
      impact: asOptionalString(r.impact),
      difficulty: asOptionalString(r.difficulty ?? r.effort),
      estimated_benefit: asOptionalString(r.estimated_benefit),
      status: asOptionalString(r.status),
      reference_url: asOptionalString(r.reference_url),
    };
  }
  return { recommendation: String(item) };
};

const priorityBadgeClass = (priority?: string) => {
  const p = String(priority || "").toLowerCase();
  if (p === "critical" || p === "high") return "border-red-200 bg-red-50 text-red-700";
  if (p === "medium" || p === "normal") return "border-amber-200 bg-amber-50 text-amber-700";
  if (p === "low") return "border-emerald-200 bg-emerald-50 text-emerald-700";
  return "border-slate-200 bg-slate-50 text-slate-600";
};

const METRIC_DEFINITIONS: { group: string; items: { name: string; fullName: string; description: string }[] }[] = [
  {
    group: "PageSpeed Metrics",
    items: [
      { name: "LCP", fullName: "Largest Contentful Paint", description: "Measures how long it takes for the largest visible content element on the page to load." },
      { name: "FCP", fullName: "First Contentful Paint", description: "Measures the time it takes for the first piece of content (text, image) to appear on screen." },
      { name: "INP", fullName: "Interaction to Next Paint", description: "Measures how quickly the website responds to user clicks, taps, or key presses." },
      { name: "CLS", fullName: "Cumulative Layout Shift", description: "Measures visual stability by tracking unexpected shifts during page rendering." },
      { name: "TTFB", fullName: "Time to First Byte", description: "Measures server responsiveness before the browser receives the first byte of HTML." },
      { name: "TBT", fullName: "Total Blocking Time", description: "Measures amount of time CPU main thread is blocked before user interaction is possible." },
      { name: "Speed Index", fullName: "Speed Index", description: "Measures how quickly visible elements of a page are visually populated." },
      { name: "TTI", fullName: "Time to Interactive", description: "Measures when the page becomes fully interactive and reliably responds to user input." },
    ],
  },
  {
    group: "Website Speed Metrics",
    items: [
      { name: "Load Time", fullName: "Load Time", description: "The total elapsed duration required for the web page to complete initial loading." },
      { name: "DOM Ready", fullName: "DOM Ready", description: "The time taken for HTML structure to be parsed and fully available in memory." },
      { name: "Fully Loaded", fullName: "Fully Loaded", description: "The timestamp when all assets, images, external scripts, and stylesheets have finished." },
      { name: "Network Idle", fullName: "Network Idle", description: "The point when network traffic stabilizes with no active requests pending." },
    ],
  },
];

export default function LeadDetailsPage() {
  const searchParams = useSearchParams();
  const router = useRouter();
  const queryClient = useQueryClient();
  const leadId = searchParams.get("id") as string;
  const returnUrl = searchParams.get("returnUrl") || "/dashboard/leads";

  // Active Main Tab
  const [activeTab, setActiveTab] = useState<"overview" | "audits" | "tech" | "crm" | "contacts">("overview");
  // Active Audit Subtab
  const [auditSubTab, setAuditSubTab] = useState<"performance" | "security" | "seo" | "uiux">("performance");
  const [glossaryOpen, setGlossaryOpen] = useState(false);
  // Recommendation priority filter
  const [recFilter, setRecFilter] = useState<string>("all");

  const [noteContent, setNoteContent] = useState("");
  const [copiedField, setCopiedField] = useState<string | null>(null);
  const [activeQueueId, setActiveQueueId] = useState<string | null>(null);
  const [headerMenuOpen, setHeaderMenuOpen] = useState(false);
  const [deleteConfirmOpen, setDeleteConfirmOpen] = useState(false);
  const [duplicateDismissed, setDuplicateDismissed] = useState(false);
  const [showStickyBar, setShowStickyBar] = useState(false);

  useEffect(() => {
    const onScroll = () => setShowStickyBar(window.scrollY > 220);
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  // Live WebSocket progress tracking
  const [liveProgress, setLiveProgress] = useState<{
    stage: string;
    progress: number;
    elapsed: number;
    status: string;
    warnings: string[];
    errors: string[];
  } | null>(null);

  const refreshLeadQueries = useCallback(async (id: string) => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ["lead", id], exact: true, refetchType: "active" }),
      queryClient.invalidateQueries({ queryKey: ["leadAnalysisSummary", id], exact: true, refetchType: "active" }),
      queryClient.invalidateQueries({ queryKey: ["leadAi", id], exact: true, refetchType: "active" }),
      queryClient.invalidateQueries({ queryKey: ["leadActivities", id], exact: true, refetchType: "active" }),
      queryClient.invalidateQueries({ queryKey: ["leadAnalysisHistory", id], exact: true, refetchType: "active" }),
      queryClient.invalidateQueries({ queryKey: ["leadAnalysisComparison", id], exact: true, refetchType: "active" }),
    ]);
  }, [queryClient]);

  // Main Lead Query
  const { data: lead, isLoading: leadLoading } = useQuery({
    queryKey: ["lead", leadId],
    enabled: Boolean(leadId),
    staleTime: 0,
    refetchOnMount: "always",
    refetchOnWindowFocus: true,
    queryFn: async () => {
      const res = await api.get(`/leads/${leadId}`);
      return res.data;
    },
  });

  // AI Analysis Summary Query
  const { data: analysisSummary, isLoading: analysisLoading } = useQuery({
    queryKey: ["leadAnalysisSummary", leadId],
    enabled: Boolean(leadId),
    staleTime: 0,
    refetchOnMount: "always",
    refetchOnWindowFocus: true,
    queryFn: async () => {
      try {
        const res = await api.get(`/ai-analysis/lead/${leadId}/analysis-summary`);
        return res.data;
      } catch {
        return null;
      }
    },
    retry: false,
  });

  // Legacy AI Query
  const { data: legacyAi } = useQuery({
    queryKey: ["leadAi", leadId],
    enabled: Boolean(leadId),
    staleTime: 0,
    refetchOnMount: "always",
    refetchOnWindowFocus: true,
    queryFn: async () => {
      try {
        const res = await api.get(`/ai-analysis/lead/${leadId}`);
        return res.data;
      } catch {
        return null;
      }
    },
    retry: false,
  });

  // CRM Activities Query
  const { data: activities = [] } = useQuery({
    queryKey: ["leadActivities", leadId],
    enabled: Boolean(leadId),
    queryFn: async () => {
      try {
        const res = await api.get(`/crm/activities/lead/${leadId}`);
        return res.data?.activities ?? res.data?.data ?? [];
      } catch {
        return [];
      }
    },
  });

  // Real-time WebSocket Listeners
  useEffect(() => {
    if (!leadId) return;

    const token = typeof window !== "undefined" ? localStorage.getItem("access_token") || "" : "";
    const wsUrl = `${API_BASE_URL.replace(/^http/, "ws").replace(/\/api\/v1$/, "")}/api/v1/ws/analysis-updates?token=${token}`;
    let ws: WebSocket | null = null;
    try {
      ws = new WebSocket(wsUrl);
    } catch (e) {
      console.error("[LeadDetailWS] Connection error:", e);
      return;
    }

    ws.onmessage = async (event) => {
      try {
        const payload = JSON.parse(event.data);
        const incomingLeadId = payload.lead_id || payload.leadId;
        if (!incomingLeadId || String(incomingLeadId) !== String(leadId)) return;

        const shouldRefresh =
          ["LEAD_ANALYSIS_UPDATED", "LEAD_COMPLETED", "AI_ANALYSIS_COMPLETED", "LEAD_FAILED", "analysis_completed", "STAGE_PROGRESS"].includes(payload.type) ||
          /analysis/i.test(String(payload.type || ""));
        if (!shouldRefresh) return;

        if (payload.type === "STAGE_PROGRESS") {
          setLiveProgress({
            stage: String(payload.stage || ""),
            progress: Number(payload.progress || 0),
            elapsed: Number(payload.elapsed_seconds || 0),
            status: String(payload.stage_status || "running"),
            warnings: Array.isArray(payload.warnings) ? payload.warnings : [],
            errors: Array.isArray(payload.errors) ? payload.errors : [],
          });
        }
        if (["LEAD_COMPLETED", "AI_ANALYSIS_COMPLETED", "analysis_completed", "LEAD_FAILED"].includes(payload.type)) {
          setLiveProgress(null);
        }

        await refreshLeadQueries(leadId);

        const wsStatus = String(payload.status || "").toLowerCase();
        if (payload.type === "LEAD_COMPLETED" || payload.type === "AI_ANALYSIS_COMPLETED" || payload.type === "analysis_completed") {
          if (wsStatus === "partial_success" || wsStatus === "partial success") {
            toast.warning("AI Analysis Partially Completed", {
              description: "Analysis finished with minor warnings. Detailed data updated.",
              duration: 5000,
            });
          } else if (wsStatus === "failed") {
            toast.error("AI Analysis Failed", {
              description: "Analysis could not be completed. You can retry anytime.",
              duration: 5000,
            });
          } else {
            toast.success("AI Website Analysis Complete", {
              description: "Fresh intelligence, tech stack, and scores saved successfully.",
              duration: 5000,
            });
          }
        }
      } catch {
        // Ignore malformed websocket frames
      }
    };

    return () => {
      if (ws) {
        if (ws.readyState === 0) {
          ws.onopen = () => ws.close();
        } else {
          ws.close();
        }
      }
    };
  }, [leadId, refreshLeadQueries]);

  // Mutations
  const stageMutation = useMutation({
    mutationFn: async (newStage: string) => api.patch(`/crm/leads/${leadId}/stage`, { stage: newStage }),
    onSuccess: (_, newStage) => {
      toast.success(`Pipeline stage updated to "${newStage}"`);
      queryClient.invalidateQueries({ queryKey: ["lead", leadId] });
      queryClient.invalidateQueries({ queryKey: ["leadActivities", leadId] });
    },
    onError: () => toast.error("Failed to update pipeline stage"),
  });

  const lifecycleMutation = useMutation({
    mutationFn: async (payload: { lifecycle_status?: string; verify_now?: boolean }) =>
      api.patch(`/leads/${leadId}/lifecycle`, payload),
    onSuccess: () => {
      toast.success("Lead status & verification updated");
      queryClient.invalidateQueries({ queryKey: ["lead", leadId] });
    },
    onError: (err: any) => toast.error(err?.response?.data?.detail || "Failed to update lead status"),
  });

  const noteMutation = useMutation({
    mutationFn: async (content: string) =>
      api.post(`/crm/activities`, { lead_id: leadId, activity_type: "Note Added", description: content }),
    onSuccess: () => {
      setNoteContent("");
      toast.success("Note logged successfully");
      queryClient.invalidateQueries({ queryKey: ["leadActivities", leadId] });
    },
    onError: () => toast.error("Failed to add note"),
  });

  const deleteMutation = useMutation({
    mutationFn: async () => {
      await api.delete(`/leads/${leadId}`);
    },
    onSuccess: () => {
      toast.success("Lead deleted successfully");
      router.push("/dashboard/leads");
    },
    onError: () => toast.error("Failed to delete lead"),
  });

  const singleAnalysisMutation = useMutation({
    mutationFn: async () => {
      const res = await api.post(`/leads/${leadId}/start-analysis`);
      return res.data;
    },
    onSuccess: (data) => {
      if (data && (data.queue_id || data.queueId)) {
        setActiveQueueId(data.queue_id || data.queueId);
        toast.success("Website analysis initiated", {
          description: "Analyzing live pages, SSL certificates, tech stack & speed...",
        });
      } else if (data?.worker_id === "skipped") {
        toast.info("Analysis skipped: Lead has no valid business website URL.");
      } else {
        toast.info("Analysis job queued in background.");
        refreshLeadQueries(leadId);
      }
    },
    onError: (err: any) => {
      const msg = err?.response?.data?.detail || "Failed to start AI analysis.";
      toast.error(msg);
    },
  });

  const profile = useMemo(() => {
    if (!lead) return null;
    return {
      ...lead,
      ai_analysis: analysisSummary?.ai_analysis ?? lead.ai_analysis,
      website_information: analysisSummary?.website_information ?? lead.website_information,
      website_structure: analysisSummary?.website_structure ?? lead.website_structure,
      contact_discovery: analysisSummary?.contact_discovery ?? lead.contact_discovery,
      social_media: analysisSummary?.social_media ?? lead.social_media,
      technology_detection: analysisSummary?.technology_detection ?? lead.technology_detection,
      seo: analysisSummary?.seo ?? lead.seo,
      performance: analysisSummary?.performance ?? lead.performance,
      performanceAudit: analysisSummary?.performanceAudit ?? lead.performanceAudit,
      securityAudit: analysisSummary?.securityAudit ?? lead.securityAudit,
      seoAudit: analysisSummary?.seoAudit ?? lead.seoAudit,
      uiuxAudit: analysisSummary?.uiuxAudit ?? lead.uiuxAudit,
      design: analysisSummary?.design ?? lead.design,
      business: analysisSummary?.business ?? lead.business,
      tiktok: analysisSummary?.tiktok ?? lead.tiktok,
    };
  }, [lead, analysisSummary]);

  const handleCopy = (text: string, field: string, label = "Copied to clipboard") => {
    if (!text) return;
    navigator.clipboard.writeText(text);
    setCopiedField(field);
    toast.success(label);
    setTimeout(() => setCopiedField(null), 1800);
  };

  const handleCopyPitchSummary = () => {
    if (!profile) return;
    const scores = [
      `Overall AI Score: ${numericScore(aiMeta.overall_score ?? aiMeta.overall_ai_score) ?? "N/A"}/100`,
      `Performance Audit: ${numericScore(perfAudit.overallScore) ?? "N/A"}/100`,
      `Security Score: ${numericScore(secAudit.overallScore) ?? "N/A"}/100`,
      `SEO Intelligence: ${numericScore(seoAudit.overallScore) ?? "N/A"}/100`,
    ].join("\n");

    const issues = structuredRecs.slice(0, 5).map((r, i) => `${i + 1}. [${r.priority || "Warning"}] ${r.title || r.recommendation}`).join("\n");

    const text = `
🎯 EXECUTIVE AI AUDIT REPORT: ${profile.name || "Business"}
🌐 Website: ${websiteUrl || "N/A"}
📍 Location: ${[profile.city, profile.state, profile.country].filter(Boolean).join(", ")}
📞 Phone: ${primaryPhone || "N/A"}
✉️ Email: ${primaryEmail || "N/A"}

📊 AUDIT BENCHMARKS:
${scores}

🛠️ TECH STACK:
- CMS: ${display(aiMeta.cms || tech.cms)}
- Frontend: ${display(aiMeta.frontend || tech.frontend_framework || tech.javascript_framework)}
- Hosting: ${display(aiMeta.hosting || tech.hosting)}

💡 TOP AI RECOMMENDATIONS:
${issues || "No critical issues detected."}
    `.trim();

    navigator.clipboard.writeText(text);
    toast.success("Executive pitch summary copied to clipboard!");
  };

  if (leadLoading || analysisLoading) {
    return (
      <div className="w-full space-y-6 animate-pulse">
        <div className="h-44 bg-white rounded-3xl border border-slate-200" />
        <div className="h-28 bg-white rounded-2xl border border-slate-200" />
        <div className="grid grid-cols-12 gap-6">
          <div className="col-span-8 h-96 bg-white rounded-3xl border border-slate-200" />
          <div className="col-span-4 h-96 bg-white rounded-3xl border border-slate-200" />
        </div>
      </div>
    );
  }

  if (!profile) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center p-6">
        <div className="bg-white p-8 rounded-3xl border border-slate-200 shadow-sm max-w-md text-center space-y-4">
          <div className="w-14 h-14 bg-red-50 text-red-600 rounded-2xl flex items-center justify-center mx-auto">
            <AlertCircle className="w-7 h-7" />
          </div>
          <h2 className="text-xl font-bold text-slate-900">Lead Record Not Found</h2>
          <p className="text-sm text-slate-500">The lead you are trying to view does not exist or has been deleted.</p>
          <Link
            href={returnUrl}
            className="inline-flex items-center gap-2 px-5 py-2.5 bg-blue-600 text-white rounded-xl text-sm font-bold hover:bg-blue-700 transition-all shadow-sm"
          >
            <ArrowLeft className="w-4 h-4" /> Return to Leads Directory
          </Link>
        </div>
      </div>
    );
  }

  // Extracted Data Records
  const cd: AnyRecord = profile.contact_discovery || {};
  const wi: AnyRecord = profile.website_information || {};
  const tech: AnyRecord = profile.technology_detection || {};
  const perfAudit: AnyRecord = profile.performanceAudit || {};
  const secAudit: AnyRecord = profile.securityAudit || {};
  const seoAudit: AnyRecord = profile.seoAudit || {};
  const uiuxAudit: AnyRecord = profile.uiuxAudit || {};
  const social: AnyRecord = profile.social_media || {};
  const tiktok: AnyRecord = profile.tiktok || {};
  const aiMeta: AnyRecord = profile.ai_analysis || {};
  const aiSocialLinks = (aiMeta.social_links || {}) as AnyRecord;
  const aiContacts = Array.isArray(aiMeta.contacts) ? (aiMeta.contacts as AnyRecord[]) : [];
  const aiEmails = uniqueEmails(asArray(aiMeta.emails));
  const aiPhones = uniquePhones(asArray(aiMeta.phones));
  const aiAddresses = unique(asArray(aiMeta.addresses));

  const isIndianPhone = (val: string): boolean => {
    const compact = val.trim().replace(/[\s\-().]/g, "");
    if (compact.startsWith("+")) return compact.startsWith("+91");
    if (compact.startsWith("00")) return compact.startsWith("0091");
    const digits = compact.replace(/\D/g, "");
    if (digits.length === 12 && digits.startsWith("91") && /[6-9]/.test(digits[2])) return true;
    if (digits.length === 11 && digits.startsWith("0") && /[6-9]/.test(digits[1])) return true;
    if (digits.length === 10 && /[6-9]/.test(digits[0])) return true;
    return false;
  };

  const primaryEmail = asOptionalString(aiEmails[0] || cd.primary_email || profile.email);
  const allEmails = uniqueEmails([primaryEmail, ...aiEmails, ...asArray(cd.all_emails), ...asArray(cd.secondary_emails)]);
  const allPhonesRaw = uniquePhones([
    asOptionalString(profile.primary_phone),
    asOptionalString(profile.phone),
    asOptionalString(cd.primary_phone),
    ...aiPhones,
    ...asArray(cd.secondary_phones),
  ]);
  const allPhones = [
    ...allPhonesRaw.filter(isIndianPhone),
    ...allPhonesRaw.filter((p) => !isIndianPhone(p)),
  ];
  const primaryPhone = asOptionalString(allPhones[0]);
  const whatsappRaw = uniquePhones([
    primaryPhone,
    asOptionalString(profile.whatsapp_number),
    ...asArray(cd.whatsapp_numbers),
    ...aiPhones,
  ]);
  const whatsapp = [
    ...whatsappRaw.filter(isIndianPhone),
    ...whatsappRaw.filter((p) => !isIndianPhone(p)),
  ];
  const address = asOptionalString(aiAddresses[0] || cd.office_address || profile.address);
  const mapsUrl = asOptionalString(aiMeta.google_maps || cd.google_maps || profile.google_maps_url || profile.source_url);

  const structuredRecs = (
    unique([
      ...asArray(aiMeta.recommendations),
      ...asArray(legacyAi?.recommendations),
      ...asArray(legacyAi?.analysis_data?.recommendations),
    ])
      .map(toRecommendation)
      .filter(Boolean) as Recommendation[]
  );

  const filteredRecs = structuredRecs.filter((r) => {
    if (recFilter === "all") return true;
    return (r.priority || "").toLowerCase() === recFilter.toLowerCase();
  });

  const googleMapsHref = mapsUrl || (address ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(address)}` : undefined);
  const websiteUrl = asOptionalString(profile.website || wi.website_url || wi.final_url || aiMeta.website_url || aiMeta.domain);
  const isProfessional = Boolean(websiteUrl) && (profile.website_type === "PROFESSIONAL_WEBSITE" || !profile.website_type);

  const rawStatus = String(aiMeta.analysis_status || "Pending Analysis").toLowerCase();
  const isAnalyzed = ["completed", "success", "partial_success", "partial success"].includes(rawStatus);

  const overallScoreVal = numericScore(aiMeta.overall_score ?? aiMeta.overall_ai_score);
  const overallGrade = getScoreGrade(overallScoreVal);

  return (
    <div className="w-full space-y-5 pb-20 md:pb-12 text-slate-800">
      {/* ── Sticky Mini Header on Scroll (Option 13-A) ── */}
      {showStickyBar && (
        <div className="sticky top-0 z-30 bg-white/95 backdrop-blur-md border-b border-slate-200/80 px-4 py-2.5 -mx-4 sm:-mx-6 shadow-2xs flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <Link
              href={returnUrl}
              className="p-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-600 shrink-0"
              title="Back to Leads"
            >
              <ArrowLeft className="w-4 h-4" />
            </Link>
            <span className="font-bold text-sm text-slate-900 truncate">{profile.name || "Untitled Lead"}</span>
            <select
              aria-label="Quick update lead status"
              value={String((lead as AnyRecord)?.lifecycle_status || "discovered")}
              onChange={(e) => lifecycleMutation.mutate({ lifecycle_status: e.target.value })}
              className="hidden sm:block px-2.5 py-1 rounded-lg border border-slate-200 bg-slate-50 text-xs font-semibold text-slate-700 capitalize cursor-pointer"
            >
              <option value="discovered">Discovered</option>
              <option value="enriched">Enriched</option>
              <option value="qualified">Qualified</option>
              <option value="contacted">Contacted</option>
              <option value="excluded">Excluded</option>
            </select>
          </div>
          {isProfessional && (
            <button
              onClick={() => singleAnalysisMutation.mutate()}
              disabled={singleAnalysisMutation.isPending}
              className="px-3.5 py-1.5 bg-blue-600 hover:bg-blue-700 text-white rounded-lg text-xs font-semibold flex items-center gap-1.5 shrink-0 cursor-pointer disabled:opacity-60"
            >
              {singleAnalysisMutation.isPending ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Sparkles className="w-3.5 h-3.5" />}
              <span>{isAnalyzed ? "Re-run AI Analysis" : "Run AI Analysis"}</span>
            </button>
          )}
        </div>
      )}

      {/* ── Active Live Analysis Drawer ── */}
      {activeQueueId && (
        <LeadAnalysisDrawer
          isOpen={Boolean(activeQueueId)}
          leadId={leadId}
          initialLead={lead}
          autoStartAnalysis={false}
          onClose={() => setActiveQueueId(null)}
          onAnalysisComplete={async () => {
            await refreshLeadQueries(leadId);
            setActiveQueueId(null);
            toast.success("AI Analysis Completed & Applied!");
          }}
        />
      )}

      <div className="w-full space-y-6">
        {/* ── Breadcrumb & Back Row ── */}
        <div className="flex items-center justify-between text-xs font-semibold text-slate-500">
          <div className="flex items-center gap-2">
            <Link
              href={returnUrl}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200/80 bg-white px-3.5 py-2 text-[13px] font-semibold text-slate-700 shadow-2xs transition hover:bg-slate-50 hover:text-blue-600"
            >
              <ArrowLeft className="w-3.5 h-3.5" /> Back to Leads
            </Link>
            <ChevronRight className="w-3.5 h-3.5 text-slate-300" />
            <span className="text-slate-400">Lead Detail</span>
            <ChevronRight className="w-3.5 h-3.5 text-slate-300" />
            <span className="font-semibold text-slate-800 truncate max-w-[220px]">{profile.name}</span>
          </div>

          <div className="flex items-center gap-2.5">
            <span className="hidden sm:inline-block text-[11px] font-mono text-slate-400">ID: {leadId.slice(-8)}</span>
            <button
              onClick={() => refreshLeadQueries(leadId)}
              className="p-2 bg-white border border-slate-200/80 hover:bg-slate-50 rounded-xl text-slate-500 transition shadow-2xs cursor-pointer"
              title="Refresh lead data"
            >
              <RefreshCw className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        {/* ── Actionable Duplicate Warning Banner (Option 11-A) ── */}
        {Boolean((lead as AnyRecord)?.is_duplicate) && !duplicateDismissed && (
          <div className="bg-amber-50/90 border border-amber-200 rounded-2xl px-4 py-3 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2.5 text-xs text-amber-900">
              <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
              <span>
                <strong>Possible duplicate record</strong> (matched by {String((lead as AnyRecord)?.duplicate_reason || "contact details")}). Review before outreach.
              </span>
            </div>
            <div className="flex items-center gap-2">
              {Boolean((lead as AnyRecord)?.duplicate_of) && (
                <Link
                  href={`/dashboard/leads/detail?id=${String((lead as AnyRecord)?.duplicate_of)}`}
                  className="px-3 py-1 rounded-lg bg-white border border-amber-300 text-xs font-semibold text-amber-800 hover:bg-amber-100/60 transition"
                >
                  View Original
                </Link>
              )}
              <button
                type="button"
                onClick={() => setDuplicateDismissed(true)}
                className="px-3 py-1 rounded-lg text-xs font-semibold text-amber-800 hover:bg-amber-100 transition cursor-pointer"
              >
                Keep Anyway
              </button>
            </div>
          </div>
        )}

        {/* ── 1. MINIMALISTIC HERO HEADER ── */}
        <div className="bg-white rounded-2xl border border-slate-200/70 p-6 shadow-[0_2px_16px_rgba(15,23,42,0.03)] space-y-5">
          <div className="flex flex-col lg:flex-row items-start lg:items-center justify-between gap-5">
            {/* Identity & Badges */}
            <div className="flex items-start gap-4 min-w-0">
              <div className="w-14 h-14 rounded-full bg-blue-50 text-blue-600 border border-blue-100/80 font-bold text-xl flex items-center justify-center shrink-0">
                {(profile.name || "L").charAt(0).toUpperCase()}
              </div>

              <div className="min-w-0 space-y-1.5">
                <div className="flex flex-wrap items-center gap-2.5">
                  <h1 className="text-xl sm:text-2xl font-bold text-slate-900 tracking-tight break-words">
                    {profile.name || "Untitled Lead"}
                  </h1>

                  {/* Status Badge */}
                  {(() => {
                    let border = "border-slate-200 bg-slate-50 text-slate-700";
                    let icon = <Activity className="w-3.5 h-3.5" />;
                    if (rawStatus === "completed" || rawStatus === "success") {
                      border = "border-emerald-200 bg-emerald-50 text-emerald-700";
                      icon = <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />;
                    } else if (rawStatus.includes("partial")) {
                      border = "border-amber-200 bg-amber-50 text-amber-700";
                      icon = <AlertTriangle className="w-3.5 h-3.5 text-amber-600" />;
                    } else if (rawStatus === "failed") {
                      border = "border-red-200 bg-red-50 text-red-700";
                      icon = <ShieldAlert className="w-3.5 h-3.5 text-red-600" />;
                    } else if (["started", "running", "collecting", "analyzing"].includes(rawStatus)) {
                      border = "border-blue-200 bg-blue-50 text-blue-700";
                      icon = <Loader2 className="w-3.5 h-3.5 animate-spin text-blue-600" />;
                    }
                    return (
                      <span className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-bold uppercase tracking-wider border ${border}`}>
                        {icon} {rawStatus.replace("_", " ")}
                      </span>
                    );
                  })()}

                  {/* Google Rating */}
                  {(profile.google_rating || profile.rating) && (
                    <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-amber-50 text-amber-800 border border-amber-200 text-xs font-bold">
                      <Star className="w-3.5 h-3.5 fill-amber-400 text-amber-400" />
                      {profile.google_rating || profile.rating}
                      {(profile.reviews_count || profile.review_count) && (
                        <span className="text-amber-600/80 font-medium">({profile.reviews_count || profile.review_count})</span>
                      )}
                    </span>
                  )}
                </div>

                {/* Subtitle Chips */}
                <div className="flex flex-wrap items-center gap-y-2 gap-x-4 text-xs font-medium text-slate-500">
                  {(profile.category || (lead as AnyRecord)?.search_keyword || (lead as AnyRecord)?.keyword) && (
                    <span className="inline-flex items-center gap-1.5 bg-slate-100 text-slate-700 px-2.5 py-1 rounded-lg">
                      <Building2 className="w-3.5 h-3.5 text-slate-500" /> {profile.category || String((lead as AnyRecord)?.search_keyword || (lead as AnyRecord)?.keyword)}
                    </span>
                  )}

                  <span className="inline-flex items-center gap-1.5 text-slate-600">
                    <MapPin className="w-3.5 h-3.5 text-blue-500 shrink-0" />
                    {[profile.city, profile.state, profile.country].filter(Boolean).join(", ") || "Location Unspecified"}
                  </span>

                  {websiteUrl && (
                    <div className="inline-flex items-center gap-1.5 bg-blue-50/80 text-blue-700 border border-blue-100 px-2.5 py-1 rounded-lg">
                      <Globe className="w-3.5 h-3.5 text-blue-600 shrink-0" />
                      <a href={websiteUrl} target="_blank" rel="noreferrer" className="hover:underline font-semibold max-w-[240px] truncate">
                        {websiteUrl.replace(/^https?:\/\/(www\.)?/, "").replace(/\/$/, "")}
                      </a>
                      <button
                        onClick={() => handleCopy(websiteUrl, "website", "Website URL copied")}
                        className="hover:text-blue-900 transition"
                        title="Copy website URL"
                      >
                        <Copy className="w-3 h-3" />
                      </button>
                    </div>
                  )}
                </div>
              </div>
            </div>

            {/* Minimal Header Actions Toolbar (Option 2-A) */}
            <div className="flex items-center gap-2.5 w-full lg:w-auto justify-end border-t lg:border-t-0 pt-4 lg:pt-0 relative">
              {isProfessional ? (
                <button
                  onClick={() => singleAnalysisMutation.mutate()}
                  disabled={singleAnalysisMutation.isPending}
                  className="px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-xl text-[13.5px] font-semibold shadow-xs transition-all flex items-center gap-2 disabled:opacity-60 cursor-pointer"
                >
                  {singleAnalysisMutation.isPending ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <Sparkles className="w-4 h-4" />
                  )}
                  {isAnalyzed ? "Re-run AI Analysis" : "Run AI Analysis"}
                </button>
              ) : (
                <span className="px-3 py-2 bg-slate-100 text-slate-500 rounded-xl text-xs font-semibold">
                  No Professional Website
                </span>
              )}

              <div className="relative">
                <button
                  type="button"
                  aria-expanded={headerMenuOpen}
                  onClick={() => setHeaderMenuOpen((v) => !v)}
                  className="px-3.5 py-2 bg-white border border-slate-200/80 hover:bg-slate-50 rounded-xl text-[13px] font-semibold text-slate-700 transition shadow-2xs flex items-center gap-1.5 cursor-pointer"
                >
                  <span>Contact &amp; More</span>
                  <ChevronDown className="w-3.5 h-3.5 text-slate-400" />
                </button>
                {headerMenuOpen && (
                  <div className="absolute right-0 top-full mt-1.5 w-52 bg-white border border-slate-200 rounded-xl shadow-lg p-1.5 z-30 space-y-0.5 text-xs">
                    {primaryPhone && (
                      <a
                        href={`tel:${primaryPhone}`}
                        onClick={() => setHeaderMenuOpen(false)}
                        className="flex items-center gap-2 px-3 py-2 rounded-lg text-slate-700 hover:bg-slate-50 font-medium"
                      >
                        <Phone className="w-3.5 h-3.5 text-emerald-600" /> Call {primaryPhone}
                      </a>
                    )}
                    {whatsapp[0] && (
                      <a
                        href={`https://wa.me/${whatsapp[0].replace(/[^0-9]/g, "")}`}
                        target="_blank"
                        rel="noreferrer"
                        onClick={() => setHeaderMenuOpen(false)}
                        className="flex items-center gap-2 px-3 py-2 rounded-lg text-slate-700 hover:bg-slate-50 font-medium"
                      >
                        <MessageCircle className="w-3.5 h-3.5 text-emerald-600" /> Chat on WhatsApp
                      </a>
                    )}
                    {primaryEmail && (
                      <a
                        href={`mailto:${primaryEmail}`}
                        onClick={() => setHeaderMenuOpen(false)}
                        className="flex items-center gap-2 px-3 py-2 rounded-lg text-slate-700 hover:bg-slate-50 font-medium"
                      >
                        <Mail className="w-3.5 h-3.5 text-blue-600" /> Send Email
                      </a>
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        setHeaderMenuOpen(false);
                        handleCopyPitchSummary();
                      }}
                      className="w-full flex items-center gap-2 px-3 py-2 rounded-lg text-slate-700 hover:bg-slate-50 font-medium cursor-pointer text-left"
                    >
                      <Share2 className="w-3.5 h-3.5 text-slate-500" /> Copy Sales Pitch
                    </button>
                    <div className="border-t border-slate-100 my-1" />
                    <button
                      type="button"
                      onClick={() => {
                        setHeaderMenuOpen(false);
                        setDeleteConfirmOpen(true);
                      }}
                      className="w-full flex items-center gap-2 px-3 py-2 rounded-lg text-rose-600 hover:bg-rose-50 font-semibold cursor-pointer text-left"
                    >
                      <Trash2 className="w-3.5 h-3.5" /> Delete Lead
                    </button>
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* Compact 1-Line Summary Strip (Option 4-A) */}
          <div className="pt-4 border-t border-slate-100 flex flex-wrap items-center justify-between gap-3 text-xs">
            <div className="flex flex-wrap items-center gap-3">
              <div className="flex items-center gap-2">
                <span className="text-slate-400 font-medium">Stage:</span>
                <select
                  aria-label="Lead lifecycle status"
                  value={String((lead as AnyRecord)?.lifecycle_status || "discovered")}
                  onChange={(e) => lifecycleMutation.mutate({ lifecycle_status: e.target.value })}
                  className="px-2.5 py-1 rounded-lg border border-slate-200 bg-slate-50 text-xs font-semibold text-slate-800 capitalize cursor-pointer"
                >
                  <option value="discovered">Discovered</option>
                  <option value="enriched">Enriched</option>
                  <option value="qualified">Qualified</option>
                  <option value="contacted">Contacted</option>
                  <option value="excluded">Excluded</option>
                </select>
              </div>
              <span className="text-slate-200 hidden sm:inline">|</span>
              <div className="text-slate-600">
                <span className="text-slate-400">Source:</span>{" "}
                <strong className="font-semibold text-slate-800">
                  {String((lead as AnyRecord)?.source === "google_maps" ? "Google Maps" : ((lead as AnyRecord)?.is_auto_lead ? "Auto LeadFinder" : ((lead as AnyRecord)?.source || "Search")))}
                </strong>
              </div>
              <span className="text-slate-200 hidden sm:inline">|</span>
              <div className="flex items-center gap-1.5 text-slate-600">
                <span className="text-slate-400">Verified:</span>
                <span className={(lead as AnyRecord)?.last_verified_at ? "text-emerald-700 font-semibold" : "text-slate-500"}>
                  {(lead as AnyRecord)?.last_verified_at ? new Date(String((lead as AnyRecord)?.last_verified_at)).toLocaleDateString() : "Not yet"}
                </span>
                <button
                  type="button"
                  onClick={() => lifecycleMutation.mutate({ verify_now: true })}
                  disabled={lifecycleMutation.isPending}
                  className="text-[11px] font-semibold text-blue-600 hover:underline cursor-pointer ml-1"
                >
                  Mark Verified
                </button>
              </div>
            </div>

            <div className="flex items-center gap-3">
              <span className="px-2.5 py-1 rounded-lg bg-slate-50 border border-slate-200/80 font-semibold text-slate-700">
                {Number((lead as AnyRecord)?.completeness_score || 0)}% Complete
              </span>
              <span className="px-2.5 py-1 rounded-lg bg-blue-50/70 border border-blue-100 font-semibold text-blue-700">
                Next: {String((lead as AnyRecord)?.next_action || "Review & qualify lead")}
              </span>
            </div>
          </div>

          {/* ── Visual Pipeline Stepper (Commented out per user request) ──
          <div className="pt-4 border-t border-slate-100 space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold uppercase tracking-wider text-slate-500 flex items-center gap-1.5">
                <TrendingUp className="w-3.5 h-3.5 text-indigo-600" /> CRM Pipeline Stage
              </span>
              <div className="flex items-center gap-2">
                <span className="text-xs font-semibold text-slate-500">Current Stage:</span>
                <select
                  value={profile.pipeline_stage || "New Lead"}
                  onChange={(e) => stageMutation.mutate(e.target.value)}
                  className="text-xs font-bold text-indigo-700 bg-indigo-50 border border-indigo-200 rounded-lg px-2.5 py-1 outline-none transition hover:bg-indigo-100 cursor-pointer"
                >
                  {PIPELINE_STAGES.map((s) => (
                    <option key={s} value={s}>
                      {s}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-6 gap-2">
              {PRIMARY_PIPELINE_STEPS.map((step, idx) => {
                const isCurrent = (profile.pipeline_stage || "New Lead") === step;
                const isPast =
                  PIPELINE_STAGES.indexOf(profile.pipeline_stage || "New Lead") >= PIPELINE_STAGES.indexOf(step);

                return (
                  <button
                    key={step}
                    onClick={() => stageMutation.mutate(step)}
                    className={`p-2.5 rounded-xl border text-left transition-all relative overflow-hidden group cursor-pointer ${
                      isCurrent
                        ? "bg-indigo-600 border-indigo-600 text-white shadow-sm ring-2 ring-indigo-200"
                        : isPast
                        ? "bg-indigo-50/70 border-indigo-200 text-indigo-800 hover:bg-indigo-100"
                        : "bg-slate-50/80 border-slate-200 text-slate-500 hover:bg-slate-100 hover:text-slate-800"
                    }`}
                  >
                    <div className="flex items-center justify-between mb-1">
                      <span className="text-[10px] font-bold font-mono opacity-80">0{idx + 1}</span>
                      {isCurrent ? (
                        <CheckCircle2 className="w-3.5 h-3.5 text-white" />
                      ) : isPast ? (
                        <CheckCircle2 className="w-3.5 h-3.5 text-indigo-600" />
                      ) : (
                        <div className="w-2 h-2 rounded-full bg-slate-300" />
                      )}
                    </div>
                    <div className="text-xs font-bold truncate">{step}</div>
                  </button>
                );
              })}
            </div>
          </div>
          ── */}
        </div>

        {/* ── 2. LIVE ANALYSIS PROGRESS (Phase 7) ── */}
        {liveProgress && (
          <div className="bg-blue-50/70 border border-blue-200/80 rounded-2xl p-5 shadow-2xs space-y-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-3">
                <div className="p-2 bg-blue-600 text-white rounded-xl animate-pulse">
                  <Activity className="w-4 h-4" />
                </div>
                <div>
                  <h4 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                    <span>Live AI Stage: {liveProgress.stage || "Analyzing Website"}</span>
                    <span className="text-blue-600 font-mono">({Math.round(liveProgress.progress)}%)</span>
                  </h4>
                  <p className="text-xs text-slate-500">
                    Elapsed: {liveProgress.elapsed}s · Worker status: {liveProgress.status}
                  </p>
                </div>
              </div>
              <span className="px-3 py-1 bg-white border border-blue-200 rounded-full text-xs font-bold text-blue-700 animate-pulse">
                Analyzing Live
              </span>
            </div>

            <div className="w-full bg-blue-100/70 rounded-full h-2 overflow-hidden">
              <div
                className="bg-blue-600 h-full rounded-full transition-all duration-500"
                style={{ width: `${Math.max(4, Math.min(100, liveProgress.progress))}%` }}
              />
            </div>
          </div>
        )}

        {/* ── 3. EXECUTIVE SCORECARD BANNER ── */}
        {isAnalyzed ? (
          <div className="grid grid-cols-2 lg:grid-cols-5 gap-3.5 sm:gap-4">
            {/* Overall Score */}
            <div className="col-span-2 sm:col-span-1 bg-white rounded-2xl border border-slate-200/70 p-5 shadow-[0_2px_16px_rgba(15,23,42,0.03)] flex flex-col justify-between">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold uppercase tracking-wider text-slate-500">Overall AI Score</span>
                <span className={`px-2 py-0.5 rounded-lg text-xs font-extrabold ${overallGrade.bg} ${overallGrade.color} ${overallGrade.border} border`}>
                  {overallGrade.grade}
                </span>
              </div>
              <div className="my-3 flex items-baseline gap-2">
                <span className="text-3xl sm:text-4xl font-black text-slate-900 font-mono tracking-tight">
                  {overallScoreVal ?? "—"}
                </span>
                <span className="text-xs text-slate-400 font-bold">/ 100</span>
              </div>
              <div className="text-[11px] font-semibold text-slate-600 flex items-center gap-1.5">
                <Sparkles className="w-3.5 h-3.5 text-indigo-600 shrink-0" />
                <span>{overallGrade.label}</span>
              </div>
            </div>

            {/* Performance */}
            <div className="bg-white rounded-2xl border border-slate-200/70 p-5 shadow-[0_2px_16px_rgba(15,23,42,0.03)] flex flex-col justify-between">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold uppercase tracking-wider text-slate-500">Performance</span>
                <Gauge className="w-4 h-4 text-emerald-500" />
              </div>
              <div className="my-3 flex items-baseline gap-2">
                <span className="text-3xl sm:text-4xl font-black text-slate-900 font-mono tracking-tight">
                  {numericScore(perfAudit.overallScore) ?? "—"}
                </span>
                <span className="text-xs text-slate-400 font-bold">/ 100</span>
              </div>
              <div className="text-[11px] font-semibold text-emerald-700 flex items-center gap-1.5">
                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                <span>PageSpeed & Vitals</span>
              </div>
            </div>

            {/* Security */}
            <div className="bg-white rounded-2xl border border-slate-200/70 p-5 shadow-[0_2px_16px_rgba(15,23,42,0.03)] flex flex-col justify-between">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold uppercase tracking-wider text-slate-500">Security</span>
                <ShieldCheck className="w-4 h-4 text-sky-500" />
              </div>
              <div className="my-3 flex items-baseline gap-2">
                <span className="text-3xl font-bold text-slate-900 font-mono tracking-tight">
                  {numericScore(secAudit.overallScore) ?? "—"}
                </span>
                <span className="text-xs text-slate-400 font-bold">/ 100</span>
              </div>
              <div className="text-[11px] font-semibold text-sky-700 flex items-center gap-1.5">
                <Shield className="w-3.5 h-3.5 text-sky-600 shrink-0" />
                <span>{(numericScore(secAudit.overallScore) ?? 0) >= 80 ? "Strong" : "Needs Attention"} · SSL &amp; Safety</span>
              </div>
            </div>

            {/* SEO Intelligence */}
            <div className="bg-white rounded-2xl border border-slate-200/70 p-5 shadow-[0_2px_16px_rgba(15,23,42,0.03)] flex flex-col justify-between">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold uppercase tracking-wider text-slate-500">Search Visibility</span>
                <Globe className="w-4 h-4 text-amber-500" />
              </div>
              <div className="my-3 flex items-baseline gap-2">
                <span className="text-3xl font-bold text-slate-900 font-mono tracking-tight">
                  {numericScore(seoAudit.overallScore) ?? "—"}
                </span>
                <span className="text-xs text-slate-400 font-bold">/ 100</span>
              </div>
              <div className="text-[11px] font-semibold text-amber-700 flex items-center gap-1.5">
                <BarChart3 className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                <span>{(numericScore(seoAudit.overallScore) ?? 0) >= 80 ? "Strong" : "Good"} · Google Ranking</span>
              </div>
            </div>

            {/* UI/UX & Mobile */}
            <div className="bg-white rounded-2xl border border-slate-200/70 p-5 shadow-[0_2px_16px_rgba(15,23,42,0.03)] flex flex-col justify-between">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold uppercase tracking-wider text-slate-500">Mobile &amp; Layout</span>
                <Palette className="w-4 h-4 text-blue-500" />
              </div>
              <div className="my-3 flex items-baseline gap-2">
                <span className="text-3xl font-bold text-slate-900 font-mono tracking-tight">
                  {numericScore(uiuxAudit.overallScore ?? aiMeta.ui_score) ?? "—"}
                </span>
                <span className="text-xs text-slate-400 font-bold">/ 100</span>
              </div>
              <div className="text-[11px] font-semibold text-blue-700 flex items-center gap-1.5">
                <Smartphone className="w-3.5 h-3.5 text-blue-600 shrink-0" />
                <span>{(numericScore(uiuxAudit.overallScore ?? aiMeta.ui_score) ?? 0) >= 80 ? "Strong" : "Needs Attention"} · Experience</span>
              </div>
            </div>
          </div>
        ) : (
          <div className="bg-white border border-slate-200/70 rounded-2xl p-6 flex flex-col sm:flex-row items-center justify-between gap-5 shadow-[0_2px_16px_rgba(15,23,42,0.03)]">
            <div className="flex items-center gap-4 text-left">
              <div className="w-12 h-12 rounded-full bg-blue-50 text-blue-600 border border-blue-100 flex items-center justify-center shrink-0">
                <Sparkles className="w-6 h-6" />
              </div>
              <div>
                <h3 className="text-base font-bold text-slate-900">Website Analysis Not Run Yet</h3>
                <p className="text-xs sm:text-sm text-slate-500 mt-0.5 max-w-xl">
                  Click <strong>Run AI Analysis</strong> to check page speed, mobile friendliness, search visibility, and get ready-to-use sales talking points.
                </p>
              </div>
            </div>
            {isProfessional ? (
              <button
                onClick={() => singleAnalysisMutation.mutate()}
                disabled={singleAnalysisMutation.isPending}
                className="px-5 py-2.5 bg-blue-600 hover:bg-blue-700 text-white rounded-xl text-xs sm:text-sm font-semibold shadow-xs transition-all flex items-center gap-2 shrink-0 cursor-pointer"
              >
                {singleAnalysisMutation.isPending ? <Loader2 className="w-4 h-4 animate-spin" /> : <Play className="w-4 h-4" />}
                Run AI Analysis
              </button>
            ) : null}
          </div>
        )}

        {/* ── 4. CLEAN UNDERLINE TABS (Option 5-A) ── */}
        <div className="flex border-b border-slate-200 gap-6 overflow-x-auto">
          {[
            { id: "overview", label: "Overview & Insights", icon: <BarChart3 className="w-4 h-4" /> },
            {
              id: "audits",
              label: "Website Audit",
              icon: <ShieldCheck className="w-4 h-4" />,
              badge: isAnalyzed ? "4" : undefined,
            },
            {
              id: "contacts",
              label: "Contacts & Social",
              icon: <User className="w-4 h-4" />,
              badge: String(allEmails.length + allPhones.length),
            },
            {
              id: "crm",
              label: "Notes & Activity",
              icon: <Activity className="w-4 h-4" />,
              badge: activities.length ? String(activities.length) : undefined,
            },
            {
              id: "tech",
              label: "Tech Stack",
              icon: <Code className="w-4 h-4" />,
              badge: tech && Object.keys(tech).length > 0 ? "Active" : undefined,
            },
          ].map((tab) => {
            const isActive = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                onClick={() => setActiveTab(tab.id as any)}
                className={`flex items-center gap-2 py-3 border-b-2 text-xs sm:text-sm font-semibold transition-all whitespace-nowrap cursor-pointer ${isActive
                  ? "border-blue-600 text-blue-700"
                  : "border-transparent text-slate-500 hover:text-slate-800 hover:border-slate-300"
                  }`}
              >
                {tab.icon}
                <span>{tab.label}</span>
                {tab.badge && (
                  <span
                    className={`px-1.5 py-0.2 rounded-full text-[10px] font-bold ${isActive ? "bg-blue-50 text-blue-700" : "bg-slate-100 text-slate-600"
                      }`}
                  >
                    {tab.badge}
                  </span>
                )}
              </button>
            );
          })}
        </div>

        {/* ── 5. 2-COLUMN WORKSPACE (Sticky Left Quick-Reach Sidebar + Right Main Content) ── */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Sticky Left Sidebar (Options 1-A, 9-A, 10-A) */}
          <aside className="lg:col-span-4 lg:sticky lg:top-16 space-y-5">
            {/* One-Click Contact Action Card */}
            <div className="bg-white border border-slate-200/70 rounded-2xl shadow-[0_2px_16px_rgba(15,23,42,0.03)] overflow-hidden">
              <div className="px-5 py-3.5 border-b border-slate-100 flex items-center justify-between">
                <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500">Quick Contact</h3>
                <span className="text-[11px] font-semibold text-slate-500">
                  {Number((lead as AnyRecord)?.completeness_score || 0)}% Complete
                </span>
              </div>
              <div className="p-4 space-y-2.5 text-xs">
                {/* Phone */}
                <div className="flex items-center justify-between gap-2 p-2.5 rounded-xl bg-slate-50/80 border border-slate-200/60">
                  <div className="flex items-center gap-2 min-w-0">
                    <Phone className={`w-3.5 h-3.5 shrink-0 ${primaryPhone ? "text-emerald-600" : "text-slate-300"}`} />
                    <span className="font-medium text-slate-800 truncate">
                      {primaryPhone || <span className="text-slate-400">Phone missing (normal)</span>}
                    </span>
                  </div>
                  {primaryPhone && (
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={() => handleCopy(primaryPhone, "sidebar-phone", "Phone copied")}
                        className="p-1.5 rounded-lg hover:bg-white text-slate-500 cursor-pointer"
                        title="Copy phone"
                      >
                        <Copy className="w-3.5 h-3.5" />
                      </button>
                      <a
                        href={`tel:${primaryPhone}`}
                        className="px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-semibold"
                      >
                        Call
                      </a>
                    </div>
                  )}
                </div>

                {/* Email */}
                <div className="flex items-center justify-between gap-2 p-2.5 rounded-xl bg-slate-50/80 border border-slate-200/60">
                  <div className="flex items-center gap-2 min-w-0">
                    <Mail className={`w-3.5 h-3.5 shrink-0 ${primaryEmail ? "text-blue-600" : "text-slate-300"}`} />
                    <span className="font-medium text-slate-800 truncate" title={primaryEmail || undefined}>
                      {primaryEmail || <span className="text-slate-400">Email missing (enrichable)</span>}
                    </span>
                  </div>
                  {primaryEmail && (
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={() => handleCopy(primaryEmail, "sidebar-email", "Email copied")}
                        className="p-1.5 rounded-lg hover:bg-white text-slate-500 cursor-pointer"
                        title="Copy email"
                      >
                        <Copy className="w-3.5 h-3.5" />
                      </button>
                      <a
                        href={`mailto:${primaryEmail}`}
                        className="px-2.5 py-1 rounded-lg bg-blue-600 hover:bg-blue-700 text-white font-semibold"
                      >
                        Email
                      </a>
                    </div>
                  )}
                </div>

                {/* Website */}
                <div className="flex items-center justify-between gap-2 p-2.5 rounded-xl bg-slate-50/80 border border-slate-200/60">
                  <div className="flex items-center gap-2 min-w-0">
                    <Globe className={`w-3.5 h-3.5 shrink-0 ${websiteUrl ? "text-blue-600" : "text-slate-300"}`} />
                    <span className="font-medium text-slate-800 truncate">
                      {websiteUrl ? websiteUrl.replace(/^https?:\/\/(www\.)?/, "").split("?")[0] : <span className="text-slate-400">Website missing</span>}
                    </span>
                  </div>
                  {websiteUrl && (
                    <a
                      href={websiteUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="px-2.5 py-1 rounded-lg bg-white border border-slate-200 hover:bg-slate-100 text-slate-700 font-semibold shrink-0"
                    >
                      Visit
                    </a>
                  )}
                </div>
              </div>
            </div>

            {/* Always-Accessible Quick Follow-Up Note Box (Option 10-A) */}
            <div className="bg-white border border-slate-200/70 rounded-2xl shadow-[0_2px_16px_rgba(15,23,42,0.03)] overflow-hidden">
              <div className="px-5 py-3.5 border-b border-slate-100 flex items-center justify-between">
                <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500">Quick Follow-Up Note</h3>
                <button
                  type="button"
                  onClick={() => setActiveTab("crm")}
                  className="text-[11px] font-semibold text-blue-600 hover:underline cursor-pointer"
                >
                  History ({activities.length})
                </button>
              </div>
              <div className="p-4 space-y-2.5">
                <textarea
                  value={noteContent}
                  onChange={(e) => setNoteContent(e.target.value)}
                  placeholder="Add a follow-up note, call outcome, or next step..."
                  className="w-full h-24 p-3 bg-slate-50/80 border border-slate-200 rounded-xl text-xs text-slate-800 placeholder:text-slate-400 outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-500 focus:bg-white transition-all resize-none"
                />
                <button
                  type="button"
                  onClick={() => noteContent.trim() && noteMutation.mutate(noteContent)}
                  disabled={!noteContent.trim() || noteMutation.isPending}
                  className="w-full py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-xl text-xs font-semibold transition flex items-center justify-center gap-1.5 disabled:opacity-50 cursor-pointer"
                >
                  {noteMutation.isPending ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Send className="w-3.5 h-3.5" />}
                  Save Follow-Up Note
                </button>
              </div>
            </div>

            {/* Metrics Glossary Card (Moved below Quick Follow-Up Note) */}
            <div className="bg-white border border-slate-200/70 rounded-2xl shadow-[0_2px_16px_rgba(15,23,42,0.03)] overflow-hidden">
              <button
                type="button"
                aria-expanded={glossaryOpen}
                onClick={() => setGlossaryOpen((v) => !v)}
                className="w-full px-5 py-3.5 flex items-center justify-between text-left hover:bg-slate-50/70 transition cursor-pointer"
              >
                <div className="flex items-center gap-2">
                  <HelpCircle className="w-4 h-4 text-blue-600 shrink-0" />
                  <span className="text-xs font-bold uppercase tracking-wider text-slate-600">Metrics Glossary</span>
                </div>
                <ChevronDown className={`w-4 h-4 text-slate-400 transition-transform ${glossaryOpen ? "rotate-180" : ""}`} />
              </button>
              {glossaryOpen && (
                <div className="px-4 pb-4 pt-1 border-t border-slate-100 space-y-2.5 max-h-[420px] overflow-y-auto">
                  <p className="text-[11px] text-slate-500">
                    Definitions of industry standard Google Core Web Vitals and PageSpeed metrics.
                  </p>
                  {METRIC_DEFINITIONS.flatMap((g) => g.items).map((m) => (
                    <div key={m.name} className="p-3 rounded-xl bg-slate-50/80 border border-slate-200/60 space-y-0.5">
                      <div className="text-xs font-bold text-slate-900">
                        {m.name} <span className="text-[11px] font-medium text-slate-400">({m.fullName})</span>
                      </div>
                      <p className="text-[11px] text-slate-600 leading-relaxed">{m.description}</p>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </aside>

          {/* Right Main Workspace */}
          <div className="lg:col-span-8 min-w-0 space-y-6">

        {/* TAB 1: OVERVIEW & INSIGHTS */}
        {activeTab === "overview" && (
          <div className="grid grid-cols-12 gap-6 items-start">
            {/* Left 8-col */}
            <div className="col-span-12 lg:col-span-8 space-y-6">
              {/* Executive Summary Card */}
              <div className="bg-white rounded-3xl border border-slate-200 p-6 sm:p-7 shadow-sm space-y-5">
                <div className="flex items-center justify-between border-b border-slate-100 pb-4">
                  <div className="flex items-center gap-3">
                    <div className="p-2.5 bg-indigo-50 text-indigo-600 rounded-xl">
                      <Sparkles className="w-5 h-5" />
                    </div>
                    <div>
                      <h3 className="text-base font-bold text-slate-900">AI Executive Summary</h3>
                      <p className="text-xs text-slate-500">Autonomous evaluation of sales opportunity & digital maturity</p>
                    </div>
                  </div>
                  {overallGrade.label && (
                    <span className={`px-3 py-1 rounded-xl text-xs font-extrabold border ${overallGrade.bg} ${overallGrade.color} ${overallGrade.border}`}>
                      {overallGrade.label}
                    </span>
                  )}
                </div>

                <p className="text-sm leading-relaxed text-slate-700 font-normal">
                  {(typeof aiMeta.summary === "string" && aiMeta.summary) ||
                    (typeof aiMeta.executive_summary === "string" && aiMeta.executive_summary) ||
                    (isAnalyzed
                      ? `Analysis complete for ${profile.name}. The website demonstrates a digital performance benchmark score of ${overallScoreVal ?? "N/A"}/100 with key opportunities identified below.`
                      : "Run an AI Website Analysis to automatically generate an executive opportunity report, customer pain points, and technical audit.")}
                </p>

                {/* Key Strengths vs Weaknesses Preview */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-2">
                  <div className="bg-emerald-50/60 border border-emerald-100 rounded-2xl p-4 space-y-2">
                    <div className="text-xs font-bold text-emerald-800 uppercase tracking-wider flex items-center gap-1.5">
                      <ThumbsUp className="w-3.5 h-3.5 text-emerald-600" /> Key Strengths
                    </div>
                    <ul className="text-xs text-emerald-900/90 space-y-1.5 list-disc pl-4">
                      {isProfessional ? (
                        <>
                          <li>Official domain verified and accessible</li>
                          <li>Mobile responsive viewport present</li>
                          {tech.cms && <li>Built on {String(tech.cms)} CMS architecture</li>}
                        </>
                      ) : (
                        <li>Business listings indexed on search networks</li>
                      )}
                    </ul>
                  </div>

                  <div className="bg-amber-50/60 border border-amber-100 rounded-2xl p-4 space-y-2">
                    <div className="text-xs font-bold text-amber-800 uppercase tracking-wider flex items-center gap-1.5">
                      <Flame className="w-3.5 h-3.5 text-amber-600" /> Sales Pitch Opportunities
                    </div>
                    <ul className="text-xs text-amber-900/90 space-y-1.5 list-disc pl-4">
                      {structuredRecs.length > 0 ? (
                        structuredRecs.slice(0, 3).map((r, i) => (
                          <li key={i} className="truncate">
                            {r.title || r.recommendation}
                          </li>
                        ))
                      ) : (
                        <>
                          <li>Modern Core Web Vitals optimization</li>
                          <li>Lead capture conversion triggers & WhatsApp widget</li>
                        </>
                      )}
                    </ul>
                  </div>
                </div>
              </div>

              {/* Actionable Recommendations Card */}
              <div className="bg-white rounded-3xl border border-slate-200 p-6 sm:p-7 shadow-sm space-y-5">
                <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 border-b border-slate-100 pb-4">
                  <div className="flex items-center gap-3">
                    <div className="p-2.5 bg-amber-50 text-amber-600 rounded-xl">
                      <Lightbulb className="w-5 h-5" />
                    </div>
                    <div>
                      <h3 className="text-base font-bold text-slate-900">Prioritized Action Plan</h3>
                      <p className="text-xs text-slate-500">
                        {filteredRecs.length} actionable improvements identified by AI engine
                      </p>
                    </div>
                  </div>

                  {/* Filter Pills */}
                  <div className="flex flex-wrap gap-1.5 bg-slate-100 p-1 rounded-xl">
                    {["all", "critical", "high", "medium"].map((lvl) => (
                      <button
                        key={lvl}
                        onClick={() => setRecFilter(lvl)}
                        className={`px-2.5 py-1 rounded-lg text-xs font-bold capitalize transition cursor-pointer ${recFilter === lvl ? "bg-white text-indigo-700 shadow-sm" : "text-slate-500 hover:text-slate-800"
                          }`}
                      >
                        {lvl}
                      </button>
                    ))}
                  </div>
                </div>

                {filteredRecs.length > 0 ? (
                  <div className="space-y-3">
                    {filteredRecs.slice(0, 8).map((rec, index) => (
                      <div
                        key={index}
                        className="p-4 rounded-2xl border border-slate-200 bg-slate-50/50 hover:bg-white hover:border-indigo-200 transition-all space-y-2 group"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex items-center gap-2">
                            {rec.priority && (
                              <span className={`px-2.5 py-0.5 rounded-full text-[10px] font-extrabold uppercase border ${priorityBadgeClass(rec.priority)}`}>
                                {rec.priority}
                              </span>
                            )}
                            {rec.category && (
                              <span className="px-2 py-0.5 rounded-md bg-indigo-50 text-indigo-700 border border-indigo-100 text-[10px] font-bold uppercase">
                                {rec.category}
                              </span>
                            )}
                          </div>
                          {rec.estimated_benefit && (
                            <span className="text-xs font-semibold text-emerald-700 flex items-center gap-1">
                              <TrendingUp className="w-3.5 h-3.5" /> {rec.estimated_benefit}
                            </span>
                          )}
                        </div>

                        {rec.title && <h4 className="text-sm font-bold text-slate-900">{rec.title}</h4>}
                        {rec.recommendation && (
                          <p className="text-xs text-slate-600 leading-relaxed">{rec.recommendation}</p>
                        )}
                      </div>
                    ))}
                  </div>
                ) : (
                  <div className="text-center py-8 text-slate-400 text-xs italic">
                    No recommendations matching filter "{recFilter}".
                  </div>
                )}
              </div>

              {/* Tech Stack Snapshot */}
              <div className="bg-white rounded-3xl border border-slate-200 p-6 sm:p-7 shadow-sm space-y-4">
                <div className="flex items-center justify-between border-b border-slate-100 pb-3">
                  <div className="flex items-center gap-2.5">
                    <Code className="w-4 h-4 text-indigo-600" />
                    <h3 className="text-sm font-bold text-slate-900 uppercase tracking-wider">Technology Snapshot</h3>
                  </div>
                  <button
                    onClick={() => setActiveTab("tech")}
                    className="text-xs font-bold text-indigo-600 hover:text-indigo-800 flex items-center gap-1"
                  >
                    View All Tech <ChevronRight className="w-3.5 h-3.5" />
                  </button>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                  <div className="p-3 bg-slate-50 rounded-xl border border-slate-100">
                    <span className="text-[10px] uppercase font-bold text-slate-400 block mb-1">CMS Platform</span>
                    <span className="text-xs font-bold text-slate-800 truncate block">{display(aiMeta.cms || tech.cms)}</span>
                  </div>
                  <div className="p-3 bg-slate-50 rounded-xl border border-slate-100">
                    <span className="text-[10px] uppercase font-bold text-slate-400 block mb-1">Frontend</span>
                    <span className="text-xs font-bold text-slate-800 truncate block">
                      {display(aiMeta.frontend || tech.frontend_framework || tech.javascript_framework)}
                    </span>
                  </div>
                  <div className="p-3 bg-slate-50 rounded-xl border border-slate-100">
                    <span className="text-[10px] uppercase font-bold text-slate-400 block mb-1">Web Server</span>
                    <span className="text-xs font-bold text-slate-800 truncate block">
                      {display(aiMeta.backend || tech.server_stack || tech.web_server)}
                    </span>
                  </div>
                  <div className="p-3 bg-slate-50 rounded-xl border border-slate-100">
                    <span className="text-[10px] uppercase font-bold text-slate-400 block mb-1">Hosting / Cloud</span>
                    <span className="text-xs font-bold text-slate-800 truncate block">{display(aiMeta.hosting || tech.hosting)}</span>
                  </div>
                </div>
              </div>
            </div>

            {/* Right 4-col Sidebar */}
            <div className="col-span-12 lg:col-span-4 space-y-6">
              {/* Quick Contacts Card */}
              <div className="bg-white rounded-3xl border border-slate-200 p-6 shadow-sm space-y-4">
                <div className="flex items-center justify-between border-b border-slate-100 pb-3">
                  <div className="flex items-center gap-2.5">
                    <Phone className="w-4 h-4 text-emerald-600" />
                    <h3 className="text-sm font-bold text-slate-900 uppercase tracking-wider">Contact Information</h3>
                  </div>
                  <span className="text-xs font-semibold text-slate-400 font-mono">
                    {allPhones.length + allEmails.length} found
                  </span>
                </div>

                <div className="space-y-3">
                  {/* Primary Phone */}
                  <div className="p-3 rounded-2xl bg-slate-50 border border-slate-200/80 flex items-center justify-between">
                    <div className="min-w-0">
                      <span className="text-[10px] uppercase font-bold text-slate-400 block">Primary Phone</span>
                      <span className="text-xs font-bold text-slate-900 truncate block">
                        {primaryPhone || "Not Available"}
                      </span>
                    </div>
                    {primaryPhone && (
                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          onClick={() => handleCopy(primaryPhone, "phone", "Phone copied")}
                          className="p-1.5 hover:bg-white rounded-lg text-slate-500 hover:text-slate-800 transition"
                          title="Copy phone"
                        >
                          <Copy className="w-3.5 h-3.5" />
                        </button>
                        <a
                          href={`tel:${primaryPhone}`}
                          className="p-1.5 bg-emerald-600 text-white rounded-lg hover:bg-emerald-700 transition"
                          title="Call phone"
                        >
                          <Phone className="w-3.5 h-3.5" />
                        </a>
                      </div>
                    )}
                  </div>

                  {/* Primary Email */}
                  <div className="p-3 rounded-2xl bg-slate-50 border border-slate-200/80 flex items-center justify-between">
                    <div className="min-w-0">
                      <span className="text-[10px] uppercase font-bold text-slate-400 block">Primary Email</span>
                      <span className="text-xs font-bold text-slate-900 truncate block">
                        {primaryEmail || "Not Available"}
                      </span>
                    </div>
                    {primaryEmail && (
                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          onClick={() => handleCopy(primaryEmail, "email", "Email copied")}
                          className="p-1.5 hover:bg-white rounded-lg text-slate-500 hover:text-slate-800 transition"
                          title="Copy email"
                        >
                          <Copy className="w-3.5 h-3.5" />
                        </button>
                        <a
                          href={`mailto:${primaryEmail}`}
                          className="p-1.5 bg-blue-600 text-white rounded-lg hover:bg-blue-700 transition"
                          title="Send email"
                        >
                          <Mail className="w-3.5 h-3.5" />
                        </a>
                      </div>
                    )}
                  </div>

                  {/* WhatsApp */}
                  {whatsapp[0] && (
                    <div className="p-3 rounded-2xl bg-emerald-50/50 border border-emerald-200/80 flex items-center justify-between">
                      <div className="min-w-0">
                        <span className="text-[10px] uppercase font-bold text-emerald-700 block">WhatsApp Ready</span>
                        <span className="text-xs font-bold text-emerald-900 truncate block">{whatsapp[0]}</span>
                      </div>
                      <a
                        href={`https://wa.me/${whatsapp[0].replace(/[^0-9]/g, "")}`}
                        target="_blank"
                        rel="noreferrer"
                        className="px-2.5 py-1.5 bg-emerald-600 text-white rounded-lg text-xs font-bold hover:bg-emerald-700 transition flex items-center gap-1"
                      >
                        <MessageCircle className="w-3.5 h-3.5" /> Chat
                      </a>
                    </div>
                  )}

                  {/* Address */}
                  {address && (
                    <div className="p-3 rounded-2xl bg-slate-50 border border-slate-200/80 space-y-1">
                      <span className="text-[10px] uppercase font-bold text-slate-400 block">Physical Location</span>
                      <p className="text-xs text-slate-700 leading-relaxed">{address}</p>
                      {googleMapsHref && (
                        <a
                          href={googleMapsHref}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1 text-[11px] font-bold text-blue-600 hover:underline pt-1"
                        >
                          Open in Google Maps <ExternalLink className="w-3 h-3" />
                        </a>
                      )}
                    </div>
                  )}
                </div>
              </div>

              {/* Connected Social Channels */}
              <div className="bg-white rounded-3xl border border-slate-200 p-6 shadow-sm space-y-4">
                <div className="flex items-center justify-between border-b border-slate-100 pb-3">
                  <div className="flex items-center gap-2.5">
                    <Globe className="w-4 h-4 text-indigo-600" />
                    <h3 className="text-sm font-bold text-slate-900 uppercase tracking-wider">Social Channels</h3>
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-2">
                  {[
                    { name: "Instagram", url: asOptionalString(aiSocialLinks.instagram || social.instagram) },
                    { name: "Facebook", url: asOptionalString(aiSocialLinks.facebook || social.facebook) },
                    { name: "LinkedIn", url: asOptionalString(aiSocialLinks.linkedin || social.linkedin) },
                    { name: "YouTube", url: asOptionalString(aiSocialLinks.youtube || social.youtube) },
                    { name: "Twitter / X", url: asOptionalString(aiSocialLinks.twitter || social.twitter) },
                    { name: "TikTok", url: asOptionalString(aiSocialLinks.tiktok || tiktok.url) },
                  ].map((s) => (
                    <div
                      key={s.name}
                      className={`p-2.5 rounded-xl border flex items-center justify-between text-xs font-semibold ${s.url
                        ? "bg-white border-slate-200 text-slate-800 hover:border-indigo-300"
                        : "bg-slate-50/60 border-slate-100 text-slate-400"
                        }`}
                    >
                      <span className="truncate">{s.name}</span>
                      {s.url ? (
                        <a href={s.url} target="_blank" rel="noreferrer" className="text-indigo-600 hover:text-indigo-800">
                          <ExternalLink className="w-3 h-3" />
                        </a>
                      ) : (
                        <span className="text-[10px] text-slate-300">—</span>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </div>
        )}

        {/* TAB 2: DIAGNOSTIC AUDITS */}
        {activeTab === "audits" && (
          <div className="space-y-6">
            {/* Audit Subtab Pills */}
            <div className="flex flex-wrap gap-2 bg-white p-2 rounded-2xl border border-slate-200/70 shadow-2xs">
              {[
                { id: "performance", label: "Performance Audit", icon: <Gauge className="w-4 h-4" /> },
                { id: "security", label: "Security & SSL Audit", icon: <ShieldCheck className="w-4 h-4" /> },
                { id: "seo", label: "SEO Intelligence", icon: <Globe className="w-4 h-4" /> },
                { id: "uiux", label: "UI / UX Intelligence", icon: <Palette className="w-4 h-4" /> },
              ].map((sub) => (
                <button
                  key={sub.id}
                  onClick={() => setAuditSubTab(sub.id as any)}
                  className={`flex items-center gap-2 px-4 py-2 rounded-xl text-xs sm:text-sm font-semibold transition cursor-pointer ${auditSubTab === sub.id
                    ? "bg-blue-600 text-white shadow-2xs"
                    : "text-slate-600 hover:bg-slate-100"
                    }`}
                >
                  {sub.icon}
                  <span>{sub.label}</span>
                </button>
              ))}
            </div>

            {/* Subtab Contents */}
            <div className="bg-white rounded-3xl border border-slate-200 p-6 sm:p-8 shadow-sm">
              {auditSubTab === "performance" && (
                <div>
                  {perfAudit && Object.keys(perfAudit).length > 0 ? (
                    <WebsitePerformanceAudit data={perfAudit} />
                  ) : (
                    <div className="text-center py-12 text-slate-400 italic">
                      Performance data has not been audited yet. Click "Run AI Analysis" above.
                    </div>
                  )}
                </div>
              )}

              {auditSubTab === "security" && (
                <div>
                  {secAudit && Object.keys(secAudit).length > 0 ? (
                    <WebsiteSecurityAudit data={secAudit} />
                  ) : (
                    <div className="text-center py-12 text-slate-400 italic">
                      Security audit has not been generated yet.
                    </div>
                  )}
                </div>
              )}

              {auditSubTab === "seo" && (
                <div>
                  {seoAudit && Object.keys(seoAudit).length > 0 ? (
                    <SEOIntelligenceAudit data={seoAudit} />
                  ) : (
                    <div className="text-center py-12 text-slate-400 italic">
                      SEO audit not available yet.
                    </div>
                  )}
                </div>
              )}

              {auditSubTab === "uiux" && (
                <div>
                  {uiuxAudit && Object.keys(uiuxAudit).length > 0 ? (
                    <WebsiteUIUXIntelligence data={uiuxAudit} />
                  ) : (
                    <div className="text-center py-12 text-slate-400 italic">
                      UI/UX evaluation not available yet.
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>
        )}

        {/* TAB 3: TECH STACK & INFRASTRUCTURE */}
        {activeTab === "tech" && (
          <div className="bg-white rounded-3xl border border-slate-200 p-6 sm:p-8 shadow-sm space-y-6">
            <div className="flex items-center justify-between border-b border-slate-100 pb-4">
              <div>
                <h3 className="text-lg font-bold text-slate-900">Detected Web Technologies & Infrastructure</h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Frameworks, servers, CMS, libraries, analytics, and advertising scripts detected on {websiteUrl || "website"}.
                </p>
              </div>
            </div>

            {tech && Object.keys(tech).length > 0 ? (
              <WebsiteTechnologyStack data={tech} />
            ) : (
              <div className="text-center py-12 text-slate-400 italic">
                No technology stack detected yet. Run AI Analysis to inspect the web architecture.
              </div>
            )}
          </div>
        )}

        {/* TAB 4: CRM ACTIVITIES & NOTES */}
        {activeTab === "crm" && (
          <div className="grid grid-cols-12 gap-6 items-start">
            {/* Note Composer */}
            <div className="col-span-12 lg:col-span-5 bg-white rounded-3xl border border-slate-200 p-6 shadow-sm space-y-4">
              <div className="flex items-center gap-2 border-b border-slate-100 pb-3">
                <FileText className="w-4 h-4 text-indigo-600" />
                <h3 className="text-sm font-bold text-slate-900 uppercase tracking-wider">Log CRM Note or Interaction</h3>
              </div>

              <div className="space-y-3">
                <textarea
                  value={noteContent}
                  onChange={(e) => setNoteContent(e.target.value)}
                  placeholder="Record call summary, meeting notes, customer objections, or next steps..."
                  className="w-full h-36 p-4 bg-slate-50 border border-slate-200 rounded-2xl text-sm text-slate-800 placeholder:text-slate-400 outline-none focus:ring-2 focus:ring-indigo-500 focus:bg-white transition-all resize-none"
                />

                <div className="flex items-center justify-between">
                  <span className="text-[11px] text-slate-400 font-medium">Auto-synced to lead activity timeline</span>
                  <button
                    onClick={() => noteContent.trim() && noteMutation.mutate(noteContent)}
                    disabled={!noteContent.trim() || noteMutation.isPending}
                    className="px-5 py-2.5 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl text-xs sm:text-sm font-bold shadow-sm transition flex items-center gap-2 disabled:opacity-50 cursor-pointer"
                  >
                    {noteMutation.isPending ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
                    Save Note
                  </button>
                </div>
              </div>
            </div>

            {/* Timeline */}
            <div className="col-span-12 lg:col-span-7 bg-white rounded-3xl border border-slate-200 p-6 shadow-sm space-y-4">
              <div className="flex items-center justify-between border-b border-slate-100 pb-3">
                <div className="flex items-center gap-2">
                  <Activity className="w-4 h-4 text-indigo-600" />
                  <h3 className="text-sm font-bold text-slate-900 uppercase tracking-wider">Activity History</h3>
                </div>
                <span className="text-xs font-mono text-slate-400">{activities.length} records</span>
              </div>

              {activities.length > 0 ? (
                <div className="space-y-3 max-h-[500px] overflow-y-auto pr-2">
                  {activities.map((act: AnyRecord, idx: number) => {
                    const dateStr = asOptionalString(act.created_at);
                    return (
                      <div key={idx} className="p-4 rounded-2xl bg-slate-50 border border-slate-200/80 space-y-1.5">
                        <div className="flex items-center justify-between">
                          <span className="text-xs font-bold text-indigo-700 bg-indigo-50 px-2.5 py-0.5 rounded-lg border border-indigo-100">
                            {display(act.activity_type, "Activity")}
                          </span>
                          <span className="text-[11px] text-slate-400 font-mono">
                            {dateStr ? new Date(dateStr).toLocaleString() : ""}
                          </span>
                        </div>
                        <p className="text-xs sm:text-sm text-slate-700 whitespace-pre-wrap leading-relaxed">
                          {display(act.description || act.note, "")}
                        </p>
                      </div>
                    );
                  })}
                </div>
              ) : (
                <div className="text-center py-12 text-slate-400 text-xs italic">
                  No interactions logged for this lead yet. Use the note logger to record communications.
                </div>
              )}
            </div>
          </div>
        )}

        {/* TAB 5: CONTACTS & SOCIAL DIRECTORY */}
        {activeTab === "contacts" && (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6 items-start">
            {/* Phone & Email Directory */}
            <div className="bg-white rounded-3xl border border-slate-200 p-6 sm:p-7 shadow-sm space-y-5">
              <div className="flex items-center gap-2.5 border-b border-slate-100 pb-3">
                <Mail className="w-4 h-4 text-indigo-600" />
                <h3 className="text-sm font-bold text-slate-900 uppercase tracking-wider">Direct Contacts Directory</h3>
              </div>

              <div className="space-y-4">
                <div>
                  <h4 className="text-xs font-bold text-slate-500 uppercase tracking-wider mb-2">Verified Phone Numbers</h4>
                  {allPhones.length > 0 ? (
                    <div className="space-y-2">
                      {allPhones.map((ph, idx) => (
                        <div key={idx} className="flex items-center justify-between p-3 bg-slate-50 rounded-xl border border-slate-200/80">
                          <span className="text-xs font-bold font-mono text-slate-800">{ph}</span>
                          <div className="flex items-center gap-1.5">
                            <button
                              onClick={() => handleCopy(ph, `ph-${idx}`)}
                              className="p-1.5 hover:bg-white rounded-lg text-slate-500 transition"
                              title="Copy"
                            >
                              <Copy className="w-3.5 h-3.5" />
                            </button>
                            <a
                              href={`tel:${ph}`}
                              className="p-1.5 bg-emerald-600 text-white rounded-lg hover:bg-emerald-700 transition"
                            >
                              <Phone className="w-3.5 h-3.5" />
                            </a>
                          </div>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <p className="text-xs text-slate-400 italic">No phone numbers discovered.</p>
                  )}
                </div>

                <div>
                  <h4 className="text-xs font-bold text-slate-500 uppercase tracking-wider mb-2">Verified Email Addresses</h4>
                  {allEmails.length > 0 ? (
                    <div className="space-y-2">
                      {allEmails.map((em, idx) => (
                        <div key={idx} className="flex items-center justify-between p-3 bg-slate-50 rounded-xl border border-slate-200/80">
                          <span className="text-xs font-bold text-slate-800 truncate">{em}</span>
                          <div className="flex items-center gap-1.5 shrink-0">
                            <button
                              onClick={() => handleCopy(em, `em-${idx}`)}
                              className="p-1.5 hover:bg-white rounded-lg text-slate-500 transition"
                              title="Copy"
                            >
                              <Copy className="w-3.5 h-3.5" />
                            </button>
                            <a
                              href={`mailto:${em}`}
                              className="p-1.5 bg-blue-600 text-white rounded-lg hover:bg-blue-700 transition"
                            >
                              <Mail className="w-3.5 h-3.5" />
                            </a>
                          </div>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <p className="text-xs text-slate-400 italic">No email addresses discovered.</p>
                  )}
                </div>

                {/* Discovered Decision Makers */}
                {aiContacts.length > 0 && (
                  <div>
                    <h4 className="text-xs font-bold text-slate-500 uppercase tracking-wider mb-2">Discovered Team & Roles</h4>
                    <div className="space-y-2">
                      {aiContacts.map((c, idx) => (
                        <div key={idx} className="p-3 bg-indigo-50/50 rounded-xl border border-indigo-100 flex items-center justify-between">
                          <span className="text-xs font-bold text-slate-800">{display(c.value)}</span>
                          <span className="text-[10px] font-bold text-indigo-700 uppercase bg-indigo-100/60 px-2 py-0.5 rounded-md">
                            {display(c.type, "Member")}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            </div>

            {/* Social Presence & Location */}
            <div className="bg-white rounded-3xl border border-slate-200 p-6 sm:p-7 shadow-sm space-y-5">
              <div className="flex items-center gap-2.5 border-b border-slate-100 pb-3">
                <Globe className="w-4 h-4 text-indigo-600" />
                <h3 className="text-sm font-bold text-slate-900 uppercase tracking-wider">Social Channels & Presence</h3>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {[
                  { name: "Instagram", url: asOptionalString(aiSocialLinks.instagram || social.instagram) },
                  { name: "Facebook", url: asOptionalString(aiSocialLinks.facebook || social.facebook) },
                  { name: "LinkedIn", url: asOptionalString(aiSocialLinks.linkedin || social.linkedin) },
                  { name: "Twitter / X", url: asOptionalString(aiSocialLinks.twitter || social.twitter) },
                  { name: "YouTube", url: asOptionalString(aiSocialLinks.youtube || social.youtube) },
                  { name: "TikTok", url: asOptionalString(aiSocialLinks.tiktok || tiktok.url) },
                  { name: "Threads", url: asOptionalString(aiSocialLinks.threads) },
                  { name: "Telegram", url: asOptionalString(aiSocialLinks.telegram) },
                  { name: "GitHub", url: asOptionalString(aiSocialLinks.github) },
                ].map((item) => (
                  <div
                    key={item.name}
                    className={`p-3.5 rounded-2xl border flex items-center justify-between ${item.url ? "bg-white border-slate-200 shadow-sm" : "bg-slate-50 border-slate-100 opacity-60"
                      }`}
                  >
                    <div>
                      <span className="text-xs font-bold text-slate-800 block">{item.name}</span>
                      <span className="text-[10px] text-slate-400 block truncate max-w-[140px]">
                        {item.url ? item.url.replace(/^https?:\/\/(www\.)?/, "") : "Not linked"}
                      </span>
                    </div>
                    {item.url && (
                      <a
                        href={item.url}
                        target="_blank"
                        rel="noreferrer"
                        className="p-1.5 bg-indigo-50 text-indigo-600 rounded-lg hover:bg-indigo-100 transition"
                      >
                        <ExternalLink className="w-3.5 h-3.5" />
                      </a>
                    )}
                  </div>
                ))}
              </div>

              {/* Physical Location Box */}
              {address && (
                <div className="p-4 bg-slate-50 rounded-2xl border border-slate-200/80 space-y-2">
                  <div className="flex items-center gap-2">
                    <MapPin className="w-4 h-4 text-blue-600" />
                    <span className="text-xs font-bold uppercase tracking-wider text-slate-700">Physical Address</span>
                  </div>
                  <p className="text-xs text-slate-700 leading-relaxed">{address}</p>
                  {googleMapsHref && (
                    <a
                      href={googleMapsHref}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1.5 text-xs font-bold text-blue-600 hover:text-blue-800 pt-1"
                    >
                      Open Google Maps Location <ExternalLink className="w-3 h-3" />
                    </a>
                  )}
                </div>
              )}
            </div>
          </div>
        )}
          </div>
        </div>
      </div>

      {/* ── In-App Delete Confirmation Modal (Option 14-A) ── */}
      {deleteConfirmOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="delete-lead-title"
          className="fixed inset-0 z-50 bg-slate-900/40 backdrop-blur-xs flex items-center justify-center p-4"
        >
          <div className="bg-white rounded-2xl border border-slate-200 shadow-2xl max-w-md w-full p-6 space-y-4">
            <h3 id="delete-lead-title" className="text-base font-bold text-slate-900">
              Delete this lead?
            </h3>
            <p className="text-xs text-slate-500">
              This will permanently remove <strong>{profile.name || "this business"}</strong> from your workspace. This action cannot be undone.
            </p>
            <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
              <button
                type="button"
                onClick={() => setDeleteConfirmOpen(false)}
                className="px-4 py-2 rounded-xl text-xs font-semibold text-slate-600 hover:bg-slate-100 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={deleteMutation.isPending}
                onClick={() => deleteMutation.mutate()}
                className="px-4 py-2 rounded-xl text-xs font-bold bg-rose-600 hover:bg-rose-700 text-white cursor-pointer disabled:opacity-50"
              >
                {deleteMutation.isPending ? "Deleting..." : "Confirm Delete"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── Floating Mobile Bottom Action Bar (Option 15-A) ── */}
      <div className="md:hidden fixed bottom-0 inset-x-0 z-30 bg-white/95 backdrop-blur-md border-t border-slate-200 px-3 py-2.5 flex items-center justify-around gap-2 shadow-lg">
        {primaryPhone ? (
          <a
            href={`tel:${primaryPhone}`}
            className="flex-1 py-2 rounded-xl bg-emerald-600 text-white text-xs font-semibold flex items-center justify-center gap-1.5"
          >
            <Phone className="w-3.5 h-3.5" /> Call
          </a>
        ) : (
          <span className="flex-1 py-2 rounded-xl bg-slate-100 text-slate-400 text-xs font-semibold text-center">No Phone</span>
        )}
        {primaryEmail ? (
          <a
            href={`mailto:${primaryEmail}`}
            className="flex-1 py-2 rounded-xl bg-blue-50 text-blue-700 border border-blue-200 text-xs font-semibold flex items-center justify-center gap-1.5"
          >
            <Mail className="w-3.5 h-3.5" /> Email
          </a>
        ) : (
          <span className="flex-1 py-2 rounded-xl bg-slate-100 text-slate-400 text-xs font-semibold text-center">No Email</span>
        )}
        {isProfessional && (
          <button
            type="button"
            onClick={() => singleAnalysisMutation.mutate()}
            disabled={singleAnalysisMutation.isPending}
            className="flex-1 py-2 rounded-xl bg-blue-600 text-white text-xs font-semibold flex items-center justify-center gap-1.5"
          >
            <Sparkles className="w-3.5 h-3.5" /> Analyze
          </button>
        )}
      </div>
    </div>
  );
}
