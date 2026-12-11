'use client';

import React, { useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  SlidersHorizontal,
  Plus,
  Search,
  Pencil,
  Trash2,
  History,
  CheckCircle2,
  XCircle,
  Clock,
  Coins,
  ShieldAlert,
  RefreshCw,
  Power,
  X,
  Loader2,
  AlertTriangle,
  Calculator,
  Minus,
  Check,
  RotateCcw,
  LayoutGrid,
  List,
  Sparkles,
  ArrowRight,
} from 'lucide-react';
import { toast } from 'sonner';
import api from '@/src/lib/axios';
import { useAuthStore } from '@/src/features/auth/store';
import { isWorkspaceAdminRole } from '@/src/components/admin/userMeta';
import { useCreditPricing, CreditPricingRuleItem } from '@/src/hooks/useCreditPricing';

interface AuditLogItem {
  id: string;
  rule_id: string;
  feature_key: string;
  feature_name: string;
  admin_user_id: string;
  admin_email: string;
  action: string;
  previous_credit_cost: number | null;
  new_credit_cost: number | null;
  previous_status: string | null;
  new_status: string | null;
  previous_unit?: string | null;
  new_unit?: string | null;
  timestamp: string | null;
}

const UNIT_OPTIONS = [
  'Per Lead',
  'Per Email',
  'Per Generation',
  'Per Execution',
  'Per Request',
  'Per Action',
];

function formatDateTime(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function getErrMsg(err: unknown, fallback: string): string {
  const e = err as { response?: { data?: { detail?: unknown } }; message?: string };
  const detail = e?.response?.data?.detail;
  if (typeof detail === 'string') return detail;
  if (detail && typeof detail === 'object' && 'message' in detail) {
    return String((detail as { message: unknown }).message);
  }
  return e?.message || fallback;
}

export default function CreditControlCenterPage() {
  const router = useRouter();
  const queryClient = useQueryClient();
  const { user, isAuthenticated } = useAuthStore();
  const { refreshPricing } = useCreditPricing();

  const { data: userProfile, isLoading: loadingProfile } = useQuery({
    queryKey: ['userProfile'],
    queryFn: async () => {
      try {
        const res = await api.get('/users/me');
        return res.data;
      } catch {
        return null;
      }
    },
    enabled: isAuthenticated,
  });

  const isAdmin = isWorkspaceAdminRole(
    userProfile?.role || user?.role,
    userProfile?.is_superuser,
    userProfile?.is_platform_admin
  );

  useEffect(() => {
    if (!loadingProfile && isAuthenticated && !isAdmin) {
      toast.error('Administrator access required.');
      router.replace('/dashboard');
    }
  }, [loadingProfile, isAuthenticated, isAdmin, router]);

  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'active' | 'inactive'>('all');
  const [unitFilter, setUnitFilter] = useState<string>('ALL');
  const [viewMode, setViewMode] = useState<'cards' | 'table'>('cards');
  const [showHistoryModal, setShowHistoryModal] = useState(false);
  const [historyFeatureFilter, setHistoryFeatureFilter] = useState<string>('');

  // Inline quick-adjust cost drafts & saving state
  const [draftCosts, setDraftCosts] = useState<Record<string, number>>({});
  const [savingCostId, setSavingCostId] = useState<string | null>(null);

  // Live Credit Simulator quantities (ruleId -> quantity)
  const [simQuantities, setSimQuantities] = useState<Record<string, number>>({});

  // Create/Edit modal state
  const [editingRule, setEditingRule] = useState<CreditPricingRuleItem | null>(null);
  const [isFormOpen, setIsFormOpen] = useState(false);
  const [formName, setFormName] = useState('');
  const [formDescription, setFormDescription] = useState('');
  const [formUnit, setFormUnit] = useState('Per Action');
  const [formCost, setFormCost] = useState('1');
  const [formStatus, setFormStatus] = useState<'active' | 'inactive'>('active');
  const [isSaving, setIsSaving] = useState(false);

  // Delete confirmation modal state
  const [deleteTarget, setDeleteTarget] = useState<CreditPricingRuleItem | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);
  const [togglingId, setTogglingId] = useState<string | null>(null);

  const {
    data: rulesData,
    isLoading: loadingRules,
    refetch: refetchRules,
    isRefetching,
  } = useQuery({
    queryKey: ['adminCreditRules'],
    queryFn: async () => {
      const res = await api.get('/admin/credit-control/rules');
      return res.data as {
        rules: CreditPricingRuleItem[];
        summary: {
          total_features: number;
          active_rules: number;
          disabled_rules: number;
          last_updated: string | null;
        };
      };
    },
    enabled: isAdmin,
    refetchOnWindowFocus: true,
  });

  const { data: auditData, isLoading: loadingAudit, refetch: refetchAudit } = useQuery({
    queryKey: ['adminCreditAuditLogs', historyFeatureFilter],
    queryFn: async () => {
      const res = await api.get('/admin/credit-control/audit-logs', {
        params: {
          limit: showHistoryModal ? 100 : 10,
          ...(historyFeatureFilter ? { feature_key: historyFeatureFilter } : {}),
        },
      });
      return res.data as { logs: AuditLogItem[]; total: number };
    },
    enabled: isAdmin,
  });

  const { data: recentTimelineData, isLoading: loadingTimeline } = useQuery({
    queryKey: ['adminCreditRecentTimeline'],
    queryFn: async () => {
      const res = await api.get('/admin/credit-control/audit-logs', {
        params: { limit: 6 },
      });
      return res.data as { logs: AuditLogItem[]; total: number };
    },
    enabled: isAdmin,
  });

  const allRules = rulesData?.rules ?? [];
  const summary = rulesData?.summary ?? {
    total_features: 0,
    active_rules: 0,
    disabled_rules: 0,
    last_updated: null,
  };

  const unitCounts = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const r of allRules) {
      const u = r.credit_unit || 'Per Action';
      counts[u] = (counts[u] || 0) + 1;
    }
    return counts;
  }, [allRules]);

  const availableUnits = useMemo(() => Object.keys(unitCounts), [unitCounts]);

  const filteredRules = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return allRules.filter((r) => {
      if (statusFilter !== 'all' && r.status !== statusFilter) return false;
      if (unitFilter !== 'ALL' && (r.credit_unit || 'Per Action') !== unitFilter) return false;
      if (!q) return true;
      return (
        r.feature_name.toLowerCase().includes(q) ||
        r.feature_description.toLowerCase().includes(q) ||
        r.feature_key.toLowerCase().includes(q) ||
        r.credit_unit.toLowerCase().includes(q)
      );
    });
  }, [allRules, searchQuery, statusFilter, unitFilter]);

  const activeSimRules = useMemo(
    () => allRules.filter((r) => r.status === 'active'),
    [allRules]
  );

  const simulatorSummary = useMemo(() => {
    let totalCredits = 0;
    let selectedFeatures = 0;
    for (const r of activeSimRules) {
      const rid = r.id || r.feature_key;
      const qty = simQuantities[rid] ?? 0;
      if (qty > 0) {
        const unitCost = draftCosts[rid] ?? r.credit_cost;
        totalCredits += qty * unitCost;
        selectedFeatures += 1;
      }
    }
    return { totalCredits, selectedFeatures };
  }, [activeSimRules, simQuantities, draftCosts]);

  const openCreateModal = () => {
    setEditingRule(null);
    setFormName('');
    setFormDescription('');
    setFormUnit('Per Action');
    setFormCost('1');
    setFormStatus('active');
    setIsFormOpen(true);
  };

  const openEditModal = (rule: CreditPricingRuleItem) => {
    setEditingRule(rule);
    setFormName(rule.feature_name);
    setFormDescription(rule.feature_description || '');
    setFormUnit(rule.credit_unit || 'Per Action');
    setFormCost(String(rule.credit_cost));
    setFormStatus(rule.status);
    setIsFormOpen(true);
  };

  const syncAfterMutation = async () => {
    await Promise.all([
      refetchRules(),
      refreshPricing(),
      queryClient.invalidateQueries({ queryKey: ['adminCreditAuditLogs'] }),
      queryClient.invalidateQueries({ queryKey: ['adminCreditRecentTimeline'] }),
    ]);
  };

  const handleQuickSaveCost = async (rule: CreditPricingRuleItem) => {
    const rid = rule.id || rule.feature_key;
    const nextCost = draftCosts[rid];
    if (!Number.isInteger(nextCost) || nextCost < 1) {
      toast.error('Credit Cost must be a positive whole number (>= 1).');
      return;
    }
    setSavingCostId(rid);
    try {
      await api.put(`/admin/credit-control/rules/${rid}`, {
        feature_name: rule.feature_name,
        feature_description: rule.feature_description || '',
        credit_unit: rule.credit_unit || 'Per Action',
        credit_cost: nextCost,
        status: rule.status,
        version: rule.version,
      });
      toast.success(`Updated "${rule.feature_name}" to ${nextCost} credits.`);
      setDraftCosts((prev) => {
        const copy = { ...prev };
        delete copy[rid];
        return copy;
      });
      await syncAfterMutation();
    } catch (err) {
      toast.error(getErrMsg(err, 'Failed to update credit cost.'));
    } finally {
      setSavingCostId(null);
    }
  };

  const handleSaveRule = async (e: React.FormEvent) => {
    e.preventDefault();
    const parsedCost = Number(formCost);
    if (!formName.trim()) {
      toast.error('Feature Name is required.');
      return;
    }
    if (!Number.isInteger(parsedCost) || parsedCost < 1) {
      toast.error('Credit Cost must be a positive whole number (>= 1).');
      return;
    }

    setIsSaving(true);
    try {
      if (editingRule) {
        const targetId = editingRule.id || editingRule.feature_key;
        await api.put(`/admin/credit-control/rules/${targetId}`, {
          feature_name: formName.trim(),
          feature_description: formDescription.trim(),
          credit_unit: formUnit.trim(),
          credit_cost: parsedCost,
          status: formStatus,
          version: editingRule.version,
        });
        toast.success(`Updated pricing for "${formName.trim()}" (${parsedCost} credits).`);
      } else {
        await api.post('/admin/credit-control/rules', {
          feature_name: formName.trim(),
          feature_description: formDescription.trim(),
          credit_unit: formUnit.trim(),
          credit_cost: parsedCost,
          status: formStatus,
        });
        toast.success(`Created credit rule "${formName.trim()}".`);
      }
      setIsFormOpen(false);
      await syncAfterMutation();
    } catch (err) {
      toast.error(getErrMsg(err, 'Failed to save credit rule.'));
    } finally {
      setIsSaving(false);
    }
  };

  const handleToggleStatus = async (rule: CreditPricingRuleItem) => {
    const targetId = rule.id || rule.feature_key;
    const nextStatus = rule.status === 'active' ? 'inactive' : 'active';
    setTogglingId(targetId);
    try {
      await api.patch(`/admin/credit-control/rules/${targetId}/status`, {
        status: nextStatus,
        version: rule.version,
      });
      toast.success(
        `${rule.feature_name} is now ${nextStatus === 'active' ? 'Active' : 'Inactive'}.`
      );
      await syncAfterMutation();
    } catch (err) {
      toast.error(getErrMsg(err, 'Failed to update rule status.'));
    } finally {
      setTogglingId(null);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    const targetId = deleteTarget.id || deleteTarget.feature_key;
    setIsDeleting(true);
    try {
      await api.delete(`/admin/credit-control/rules/${targetId}`);
      toast.success(`Deleted credit rule "${deleteTarget.feature_name}".`);
      setDeleteTarget(null);
      await syncAfterMutation();
    } catch (err) {
      toast.error(getErrMsg(err, 'Failed to delete credit rule.'));
    } finally {
      setIsDeleting(false);
    }
  };

  if (loadingProfile) {
    return (
      <div className="flex h-96 items-center justify-center">
        <Loader2 className="w-8 h-8 text-blue-600 animate-spin" />
      </div>
    );
  }

  if (!isAdmin) {
    return (
      <div className="bg-white border border-rose-200 rounded-2xl p-8 text-center space-y-2 max-w-lg mx-auto mt-10">
        <ShieldAlert className="w-10 h-10 text-rose-500 mx-auto" />
        <h2 className="text-base font-bold text-slate-900">Access Restricted</h2>
        <p className="text-xs text-slate-500">
          Credit Control Center is available to administrators only.
        </p>
      </div>
    );
  }

  return (
    <div className="w-full space-y-5 pb-12 animate-in fade-in">
      {/* Header */}
      <div className="bg-white border border-slate-200/70 rounded-2xl p-5 shadow-[0_2px_16px_rgba(15,23,42,0.03)] flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-center gap-3.5">
          <div className="w-10 h-10 rounded-full bg-amber-50 text-amber-600 border border-amber-200/70 flex items-center justify-center shrink-0">
            <SlidersHorizontal className="w-4 h-4" />
          </div>
          <div>
            <h1 className="text-lg lg:text-xl font-bold text-slate-900 tracking-tight">
              Credit Control Center
            </h1>
            <p className="text-xs text-slate-500">
              Dynamically configure feature credit pricing, availability, and audit history across the entire platform.
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          <button
            type="button"
            onClick={() => {
              setHistoryFeatureFilter('');
              setShowHistoryModal(true);
            }}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full text-xs font-semibold bg-slate-50 hover:bg-slate-100 border border-slate-200 text-slate-700 transition-colors cursor-pointer"
          >
            <History className="w-3.5 h-3.5 text-slate-500" />
            <span>View Change History</span>
          </button>

          <button
            type="button"
            onClick={() => refetchRules()}
            disabled={isRefetching}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full text-xs font-semibold bg-slate-50 hover:bg-slate-100 border border-slate-200 text-slate-700 transition-colors cursor-pointer disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isRefetching ? 'animate-spin' : ''}`} />
            <span>Refresh</span>
          </button>

          <button
            type="button"
            onClick={openCreateModal}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full text-xs font-bold bg-blue-600 hover:bg-blue-700 text-white shadow-xs transition-all cursor-pointer active:scale-95"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Add New Credit Rule</span>
          </button>
        </div>
      </div>

      {/* Overview Statistics (Clickable Quick Filters) */}
      <section aria-label="Credit pricing overview" className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <button
          type="button"
          onClick={() => setStatusFilter('all')}
          className={`text-left bg-white border rounded-2xl p-4 shadow-2xs transition-all cursor-pointer hover:shadow-xs ${
            statusFilter === 'all' ? 'border-blue-400 ring-2 ring-blue-500/20' : 'border-slate-200/80'
          }`}
        >
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
              Total Features
            </span>
            <Coins className="w-4 h-4 text-blue-600" />
          </div>
          <p className="text-2xl font-bold text-slate-900 mt-1 tabular-nums">
            {loadingRules ? '—' : summary.total_features}
          </p>
        </button>

        <button
          type="button"
          onClick={() => setStatusFilter('active')}
          className={`text-left bg-white border rounded-2xl p-4 shadow-2xs transition-all cursor-pointer hover:shadow-xs ${
            statusFilter === 'active'
              ? 'border-emerald-400 ring-2 ring-emerald-500/20'
              : 'border-emerald-200/70'
          }`}
        >
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-bold uppercase tracking-wider text-emerald-700">
              Active Rules
            </span>
            <CheckCircle2 className="w-4 h-4 text-emerald-600" />
          </div>
          <p className="text-2xl font-bold text-emerald-800 mt-1 tabular-nums">
            {loadingRules ? '—' : summary.active_rules}
          </p>
        </button>

        <button
          type="button"
          onClick={() => setStatusFilter('inactive')}
          className={`text-left bg-white border rounded-2xl p-4 shadow-2xs transition-all cursor-pointer hover:shadow-xs ${
            statusFilter === 'inactive'
              ? 'border-rose-400 ring-2 ring-rose-500/20'
              : 'border-rose-200/70'
          }`}
        >
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-bold uppercase tracking-wider text-rose-700">
              Disabled Rules
            </span>
            <XCircle className="w-4 h-4 text-rose-600" />
          </div>
          <p className="text-2xl font-bold text-rose-800 mt-1 tabular-nums">
            {loadingRules ? '—' : summary.disabled_rules}
          </p>
        </button>

        <div className="bg-white border border-slate-200/80 rounded-2xl p-4 shadow-2xs">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
              Last Updated
            </span>
            <Clock className="w-4 h-4 text-amber-600" />
          </div>
          <p className="text-sm font-bold text-slate-900 mt-2 truncate" title={summary.last_updated || ''}>
            {loadingRules ? '—' : formatDateTime(summary.last_updated)}
          </p>
        </div>
      </section>

      {/* SPLIT COMMAND CENTER */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
        {/* LEFT MAIN: Pricing Rules Workspace */}
        <div className="xl:col-span-8 space-y-4">
          {/* Unified Search, Status, View Toggle & Unit Filter Chips */}
          <div className="bg-white border border-slate-200/80 rounded-2xl p-4 shadow-[0_2px_16px_rgba(15,23,42,0.03)] space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="relative flex-1">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search features, keys, or units..."
                  className="w-full h-9 pl-9 pr-3 rounded-xl border border-slate-200 text-xs text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
                />
              </div>

              <div className="flex items-center gap-2 shrink-0 justify-between sm:justify-end">
                <div className="inline-flex items-center bg-slate-100 p-1 rounded-xl border border-slate-200">
                  {(['all', 'active', 'inactive'] as const).map((st) => (
                    <button
                      key={st}
                      type="button"
                      onClick={() => setStatusFilter(st)}
                      className={`px-2.5 py-1 rounded-lg text-xs font-semibold capitalize transition-all cursor-pointer ${
                        statusFilter === st
                          ? 'bg-white text-blue-700 shadow-2xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      {st}
                    </button>
                  ))}
                </div>

                <div className="inline-flex items-center bg-slate-100 p-1 rounded-xl border border-slate-200">
                  <button
                    type="button"
                    onClick={() => setViewMode('cards')}
                    title="Pricing Cards View"
                    aria-label="Pricing Cards View"
                    className={`p-1.5 rounded-lg transition-all cursor-pointer ${
                      viewMode === 'cards'
                        ? 'bg-white text-blue-600 shadow-2xs'
                        : 'text-slate-500 hover:text-slate-800'
                    }`}
                  >
                    <LayoutGrid className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setViewMode('table')}
                    title="Table View"
                    aria-label="Table View"
                    className={`p-1.5 rounded-lg transition-all cursor-pointer ${
                      viewMode === 'table'
                        ? 'bg-white text-blue-600 shadow-2xs'
                        : 'text-slate-500 hover:text-slate-800'
                    }`}
                  >
                    <List className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            </div>

            {/* Unit Filter Chips */}
            {availableUnits.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5 pt-2.5 border-t border-slate-100">
                <span className="text-[11px] font-bold text-slate-400 uppercase tracking-wider mr-1">
                  Unit
                </span>
                <button
                  type="button"
                  onClick={() => setUnitFilter('ALL')}
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-semibold border transition-all cursor-pointer ${
                    unitFilter === 'ALL'
                      ? 'bg-slate-900 text-white border-slate-900'
                      : 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100'
                  }`}
                >
                  <span>All</span>
                  <span
                    className={`px-1.5 rounded-full text-[10px] font-bold tabular-nums ${
                      unitFilter === 'ALL' ? 'bg-white/20 text-white' : 'bg-white text-slate-600'
                    }`}
                  >
                    {allRules.length}
                  </span>
                </button>
                {availableUnits.map((unit) => {
                  const isSelected = unitFilter === unit;
                  return (
                    <button
                      key={unit}
                      type="button"
                      onClick={() => setUnitFilter(unit)}
                      className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-semibold border transition-all cursor-pointer ${
                        isSelected
                          ? 'bg-slate-900 text-white border-slate-900'
                          : 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100'
                      }`}
                    >
                      <span>{unit}</span>
                      <span
                        className={`px-1.5 rounded-full text-[10px] font-bold tabular-nums ${
                          isSelected ? 'bg-white/20 text-white' : 'bg-white text-slate-600'
                        }`}
                      >
                        {unitCounts[unit]}
                      </span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {/* Rules Content: Loading / Empty / Cards / Table */}
          {loadingRules ? (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5 animate-pulse">
              {Array.from({ length: 6 }).map((_, idx) => (
                <div
                  key={idx}
                  className="h-48 rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs"
                />
              ))}
            </div>
          ) : filteredRules.length === 0 ? (
            <div className="bg-white border border-slate-200 rounded-2xl p-12 text-center shadow-2xs">
              <Coins className="w-10 h-10 text-slate-300 mx-auto mb-2.5" />
              <h3 className="text-sm font-bold text-slate-800">No credit rules match your filter</h3>
              <p className="text-xs text-slate-500 mt-1">
                Try clearing your search or unit filter to see all configured rules.
              </p>
              {(searchQuery || statusFilter !== 'all' || unitFilter !== 'ALL') && (
                <button
                  type="button"
                  onClick={() => {
                    setSearchQuery('');
                    setStatusFilter('all');
                    setUnitFilter('ALL');
                  }}
                  className="mt-3 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-semibold bg-rose-50 text-rose-700 border border-rose-200 hover:bg-rose-100 cursor-pointer"
                >
                  <RotateCcw className="w-3 h-3" />
                  <span>Reset Filters</span>
                </button>
              )}
            </div>
          ) : viewMode === 'cards' ? (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
              {filteredRules.map((rule) => {
                const rid = rule.id || rule.feature_key;
                const isActive = rule.status === 'active';
                const isToggling = togglingId === rid;
                const currentDraft = draftCosts[rid];
                const displayCost = currentDraft !== undefined ? currentDraft : rule.credit_cost;
                const hasPendingCost = currentDraft !== undefined && currentDraft !== rule.credit_cost;
                const isSavingThisCost = savingCostId === rid;

                return (
                  <div
                    key={rid}
                    className={`bg-white rounded-2xl border p-4 shadow-2xs transition-all flex flex-col justify-between gap-3.5 ${
                      isActive
                        ? 'border-slate-200/90 hover:border-blue-300 hover:shadow-sm'
                        : 'border-slate-200/70 bg-slate-50/40 opacity-85'
                    }`}
                  >
                    {/* Card Top: Unit + Core Tag + Switch */}
                    <div className="space-y-2.5">
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-slate-100 text-slate-700 border border-slate-200/80">
                            {rule.credit_unit}
                          </span>
                          {rule.is_system_feature ? (
                            <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-semibold bg-indigo-50 text-indigo-700 border border-indigo-200/70">
                              Core
                            </span>
                          ) : (
                            <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-semibold bg-amber-50 text-amber-800 border border-amber-200/70">
                              Custom
                            </span>
                          )}
                        </div>

                        <button
                          type="button"
                          role="switch"
                          aria-checked={isActive}
                          aria-label={`Toggle ${rule.feature_name}`}
                          disabled={isToggling}
                          onClick={() => handleToggleStatus(rule)}
                          className={`relative inline-flex h-5 w-9 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 disabled:opacity-50 ${
                            isActive ? 'bg-emerald-600' : 'bg-slate-300'
                          }`}
                          title={isActive ? 'Active (click to disable)' : 'Inactive (click to enable)'}
                        >
                          <span
                            className={`pointer-events-none inline-block h-4 w-4 transform rounded-full bg-white shadow-2xs transition duration-200 ${
                              isActive ? 'translate-x-4' : 'translate-x-0'
                            }`}
                          />
                        </button>
                      </div>

                      <div>
                        <h3 className="font-bold text-slate-900 text-sm leading-snug">
                          {rule.feature_name}
                        </h3>
                        <p className="text-[10px] font-mono text-slate-400 mt-0.5 truncate">
                          {rule.feature_key}
                        </p>
                        <p className="text-xs text-slate-600 mt-1.5 line-clamp-2 min-h-[2rem]">
                          {rule.feature_description || 'No description provided.'}
                        </p>
                      </div>
                    </div>

                    {/* Inline +/- Cost Stepper Box */}
                    <div className="space-y-2.5">
                      <div
                        className={`flex items-center justify-between gap-2 rounded-xl border px-3 py-2 transition-colors ${
                          hasPendingCost
                            ? 'bg-blue-50/70 border-blue-300'
                            : 'bg-slate-50/80 border-slate-200/70'
                        }`}
                      >
                        <div className="flex items-center gap-1.5">
                          <Coins className="w-3.5 h-3.5 text-blue-600 shrink-0" />
                          <span className="text-[11px] font-semibold text-slate-600">Cost</span>
                        </div>

                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            disabled={displayCost <= 1 || isSavingThisCost}
                            onClick={() =>
                              setDraftCosts((prev) => ({
                                ...prev,
                                [rid]: Math.max(1, displayCost - 1),
                              }))
                            }
                            aria-label="Decrease credit cost"
                            className="w-6 h-6 rounded-lg border border-slate-200 bg-white hover:bg-slate-100 text-slate-700 flex items-center justify-center disabled:opacity-40 cursor-pointer"
                          >
                            <Minus className="w-3 h-3" />
                          </button>

                          <input
                            type="number"
                            min={1}
                            step={1}
                            value={displayCost}
                            onChange={(e) => {
                              const val = parseInt(e.target.value, 10);
                              setDraftCosts((prev) => ({
                                ...prev,
                                [rid]: Number.isNaN(val) ? 1 : Math.max(1, val),
                              }));
                            }}
                            aria-label={`Credit cost for ${rule.feature_name}`}
                            className="w-12 text-center text-xs font-bold text-slate-900 bg-white border border-slate-200 rounded-lg py-1 tabular-nums focus:outline-none focus:ring-2 focus:ring-blue-500/20"
                          />

                          <button
                            type="button"
                            disabled={isSavingThisCost}
                            onClick={() =>
                              setDraftCosts((prev) => ({
                                ...prev,
                                [rid]: displayCost + 1,
                              }))
                            }
                            aria-label="Increase credit cost"
                            className="w-6 h-6 rounded-lg border border-slate-200 bg-white hover:bg-slate-100 text-slate-700 flex items-center justify-center disabled:opacity-40 cursor-pointer"
                          >
                            <Plus className="w-3 h-3" />
                          </button>

                          {hasPendingCost && (
                            <>
                              <button
                                type="button"
                                disabled={isSavingThisCost}
                                onClick={() => handleQuickSaveCost(rule)}
                                title="Save new cost"
                                className="px-2 py-1 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                              >
                                {isSavingThisCost ? (
                                  <Loader2 className="w-3 h-3 animate-spin" />
                                ) : (
                                  <Check className="w-3 h-3" />
                                )}
                                <span>Save</span>
                              </button>
                              <button
                                type="button"
                                disabled={isSavingThisCost}
                                onClick={() =>
                                  setDraftCosts((prev) => {
                                    const copy = { ...prev };
                                    delete copy[rid];
                                    return copy;
                                  })
                                }
                                title="Reset cost"
                                className="p-1 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-white cursor-pointer"
                              >
                                <X className="w-3.5 h-3.5" />
                              </button>
                            </>
                          )}
                        </div>
                      </div>

                      {/* Card Footer */}
                      <div className="flex items-center justify-between gap-2 pt-1 text-[11px] text-slate-400">
                        <span className="truncate" title={rule.updated_by_email || ''}>
                          {formatDateTime(rule.updated_at)}
                        </span>
                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            type="button"
                            onClick={() => openEditModal(rule)}
                            title="Full edit"
                            className="p-1.5 rounded-lg border border-slate-200 bg-white hover:bg-blue-50 hover:border-blue-200 text-slate-600 hover:text-blue-700 transition-colors cursor-pointer"
                          >
                            <Pencil className="w-3 h-3" />
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setHistoryFeatureFilter(rule.feature_key);
                              setShowHistoryModal(true);
                            }}
                            title="View rule history"
                            className="p-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-100 text-slate-600 transition-colors cursor-pointer"
                          >
                            <History className="w-3 h-3" />
                          </button>
                          {!rule.is_system_feature && (
                            <button
                              type="button"
                              onClick={() => setDeleteTarget(rule)}
                              title="Delete custom rule"
                              className="p-1.5 rounded-lg border border-rose-200 bg-rose-50 hover:bg-rose-100 text-rose-700 transition-colors cursor-pointer"
                            >
                              <Trash2 className="w-3 h-3" />
                            </button>
                          )}
                        </div>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          ) : (
            /* TABLE VIEW */
            <div className="bg-white border border-slate-200/80 rounded-2xl shadow-2xs overflow-hidden">
              <div className="overflow-x-auto" tabIndex={0} role="region" aria-label="Credit pricing rules table">
                <table className="w-full text-left text-xs border-separate border-spacing-0">
                  <thead className="bg-slate-50/90 text-[10px] font-bold text-slate-500 uppercase tracking-wider">
                    <tr>
                      <th className="px-4 py-3 border-b border-slate-200">Feature</th>
                      <th className="px-3 py-3 border-b border-slate-200">Unit</th>
                      <th className="px-3 py-3 border-b border-slate-200">Credit Cost</th>
                      <th className="px-3 py-3 border-b border-slate-200 text-center">Status</th>
                      <th className="px-4 py-3 border-b border-slate-200 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {filteredRules.map((rule) => {
                      const rid = rule.id || rule.feature_key;
                      const isActive = rule.status === 'active';
                      const isToggling = togglingId === rid;
                      const currentDraft = draftCosts[rid];
                      const displayCost = currentDraft !== undefined ? currentDraft : rule.credit_cost;
                      const hasPendingCost = currentDraft !== undefined && currentDraft !== rule.credit_cost;
                      const isSavingThisCost = savingCostId === rid;

                      return (
                        <tr key={rid} className="hover:bg-slate-50/70 transition-colors">
                          <td className="px-4 py-3">
                            <div className="font-bold text-slate-900">{rule.feature_name}</div>
                            <div className="text-[10px] font-mono text-slate-400">
                              {rule.feature_key}
                              {rule.is_system_feature ? ' · Core' : ''}
                            </div>
                          </td>
                          <td className="px-3 py-3 whitespace-nowrap">
                            <span className="inline-flex px-2 py-0.5 rounded-full text-[11px] font-semibold bg-slate-100 text-slate-700 border border-slate-200/70">
                              {rule.credit_unit}
                            </span>
                          </td>
                          <td className="px-3 py-3 whitespace-nowrap">
                            <div className="inline-flex items-center gap-1">
                              <button
                                type="button"
                                disabled={displayCost <= 1 || isSavingThisCost}
                                onClick={() =>
                                  setDraftCosts((prev) => ({
                                    ...prev,
                                    [rid]: Math.max(1, displayCost - 1),
                                  }))
                                }
                                className="w-6 h-6 rounded border border-slate-200 bg-white hover:bg-slate-100 flex items-center justify-center disabled:opacity-40 cursor-pointer"
                              >
                                <Minus className="w-3 h-3" />
                              </button>
                              <span className="w-8 text-center font-bold tabular-nums text-slate-900">
                                {displayCost}
                              </span>
                              <button
                                type="button"
                                disabled={isSavingThisCost}
                                onClick={() =>
                                  setDraftCosts((prev) => ({
                                    ...prev,
                                    [rid]: displayCost + 1,
                                  }))
                                }
                                className="w-6 h-6 rounded border border-slate-200 bg-white hover:bg-slate-100 flex items-center justify-center disabled:opacity-40 cursor-pointer"
                              >
                                <Plus className="w-3 h-3" />
                              </button>
                              {hasPendingCost && (
                                <button
                                  type="button"
                                  disabled={isSavingThisCost}
                                  onClick={() => handleQuickSaveCost(rule)}
                                  className="ml-1 px-2 py-0.5 rounded bg-blue-600 text-white text-[10px] font-bold cursor-pointer"
                                >
                                  {isSavingThisCost ? '...' : 'Save'}
                                </button>
                              )}
                            </div>
                          </td>
                          <td className="px-3 py-3 text-center">
                            <button
                              type="button"
                              role="switch"
                              aria-checked={isActive}
                              disabled={isToggling}
                              onClick={() => handleToggleStatus(rule)}
                              className={`relative inline-flex h-5 w-9 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 disabled:opacity-50 ${
                                isActive ? 'bg-emerald-600' : 'bg-slate-300'
                              }`}
                            >
                              <span
                                className={`pointer-events-none inline-block h-4 w-4 transform rounded-full bg-white shadow-2xs transition duration-200 ${
                                  isActive ? 'translate-x-4' : 'translate-x-0'
                                }`}
                              />
                            </button>
                          </td>
                          <td className="px-4 py-3 text-right whitespace-nowrap">
                            <div className="inline-flex items-center gap-1">
                              <button
                                type="button"
                                onClick={() => openEditModal(rule)}
                                className="p-1.5 rounded-lg border border-slate-200 bg-white hover:bg-blue-50 text-slate-600 hover:text-blue-700 cursor-pointer"
                              >
                                <Pencil className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  setHistoryFeatureFilter(rule.feature_key);
                                  setShowHistoryModal(true);
                                }}
                                className="p-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-100 text-slate-600 cursor-pointer"
                              >
                                <History className="w-3.5 h-3.5" />
                              </button>
                              {!rule.is_system_feature && (
                                <button
                                  type="button"
                                  onClick={() => setDeleteTarget(rule)}
                                  className="p-1.5 rounded-lg border border-rose-200 bg-rose-50 hover:bg-rose-100 text-rose-700 cursor-pointer"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>

        {/* RIGHT STICKY PANEL: Live Credit Simulator + Recent Change Timeline */}
        <aside className="xl:col-span-4 space-y-4 xl:sticky xl:top-4">
          {/* 1. Live Credit Economy Simulator */}
          <div className="bg-white border border-slate-200/80 rounded-2xl p-4 shadow-[0_2px_16px_rgba(15,23,42,0.03)] space-y-3.5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <div className="w-8 h-8 rounded-xl bg-blue-50 border border-blue-100 text-blue-600 flex items-center justify-center shrink-0">
                  <Calculator className="w-4 h-4" />
                </div>
                <div>
                  <h2 className="text-sm font-bold text-slate-900">Live Credit Simulator</h2>
                  <p className="text-[11px] text-slate-500">Preview total cost for user actions</p>
                </div>
              </div>
              {simulatorSummary.totalCredits > 0 && (
                <button
                  type="button"
                  onClick={() => setSimQuantities({})}
                  className="text-[11px] font-semibold text-slate-500 hover:text-rose-600 cursor-pointer"
                >
                  Reset
                </button>
              )}
            </div>

            <div className="rounded-xl bg-gradient-to-br from-blue-600 to-indigo-700 p-3.5 text-white shadow-xs">
              <div className="flex items-center justify-between text-[11px] font-medium text-blue-100">
                <span className="inline-flex items-center gap-1">
                  <Sparkles className="w-3 h-3" />
                  Estimated Consumption
                </span>
                <span>{simulatorSummary.selectedFeatures} active selected</span>
              </div>
              <div className="mt-1 flex items-baseline gap-1.5">
                <span className="text-2xl font-extrabold tabular-nums">
                  {simulatorSummary.totalCredits.toLocaleString()}
                </span>
                <span className="text-xs font-semibold text-blue-100">credits</span>
              </div>
            </div>

            <div className="space-y-2 max-h-64 overflow-y-auto pr-1">
              {activeSimRules.length === 0 ? (
                <p className="text-xs text-slate-400 text-center py-4">
                  No active rules available to simulate.
                </p>
              ) : (
                activeSimRules.map((rule) => {
                  const rid = rule.id || rule.feature_key;
                  const unitCost = draftCosts[rid] ?? rule.credit_cost;
                  const qty = simQuantities[rid] ?? 0;
                  return (
                    <div
                      key={rid}
                      className="flex items-center justify-between gap-2 rounded-xl border border-slate-100 bg-slate-50/70 px-2.5 py-2"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="text-xs font-semibold text-slate-800 truncate">
                          {rule.feature_name}
                        </div>
                        <div className="text-[10px] text-slate-500 tabular-nums">
                          {unitCost} cr · {rule.credit_unit}
                        </div>
                      </div>

                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          onClick={() =>
                            setSimQuantities((prev) => ({
                              ...prev,
                              [rid]: (prev[rid] ?? 0) + 10,
                            }))
                          }
                          className="px-1.5 py-0.5 rounded bg-white border border-slate-200 text-[10px] font-semibold text-slate-600 hover:bg-slate-100 cursor-pointer"
                        >
                          +10
                        </button>
                        <input
                          type="number"
                          min={0}
                          value={qty}
                          onChange={(e) => {
                            const val = parseInt(e.target.value, 10);
                            setSimQuantities((prev) => ({
                              ...prev,
                              [rid]: Number.isNaN(val) ? 0 : Math.max(0, val),
                            }));
                          }}
                          aria-label={`Simulate quantity for ${rule.feature_name}`}
                          className="w-12 text-center text-xs font-bold text-slate-900 bg-white border border-slate-200 rounded-lg py-1 tabular-nums focus:outline-none focus:ring-2 focus:ring-blue-500/20"
                        />
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </div>

          {/* 2. Inline Recent Change Timeline */}
          <div className="bg-white border border-slate-200/80 rounded-2xl p-4 shadow-[0_2px_16px_rgba(15,23,42,0.03)] space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <div className="w-8 h-8 rounded-xl bg-amber-50 border border-amber-100 text-amber-600 flex items-center justify-center shrink-0">
                  <History className="w-4 h-4" />
                </div>
                <div>
                  <h2 className="text-sm font-bold text-slate-900">Recent Changes</h2>
                  <p className="text-[11px] text-slate-500">Live audit feed</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  setHistoryFeatureFilter('');
                  setShowHistoryModal(true);
                }}
                className="inline-flex items-center gap-1 text-[11px] font-semibold text-blue-600 hover:text-blue-700 cursor-pointer"
              >
                <span>View all</span>
                <ArrowRight className="w-3 h-3" />
              </button>
            </div>

            {loadingTimeline ? (
              <div className="py-6 text-center text-xs text-slate-400">
                <Loader2 className="w-4 h-4 animate-spin mx-auto mb-1.5 text-blue-600" />
                Loading timeline...
              </div>
            ) : (recentTimelineData?.logs ?? []).length === 0 ? (
              <p className="text-xs text-slate-400 text-center py-4">
                No recent configuration changes.
              </p>
            ) : (
              <div className="relative border-l-2 border-slate-100 ml-2.5 pl-4 space-y-3.5">
                {(recentTimelineData?.logs ?? []).map((log) => (
                  <div key={log.id} className="relative text-xs">
                    <span className="absolute -left-[21px] top-1 w-2.5 h-2.5 rounded-full bg-blue-500 ring-4 ring-white" />
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-bold text-slate-800 truncate">{log.feature_name}</span>
                      <span className="text-[10px] font-semibold uppercase px-1.5 py-0.2 rounded bg-slate-100 text-slate-600 shrink-0">
                        {log.action}
                      </span>
                    </div>
                    <div className="text-[11px] text-slate-600 mt-0.5 tabular-nums">
                      {log.previous_credit_cost !== log.new_credit_cost &&
                        log.new_credit_cost !== null && (
                          <span>
                            Cost: {log.previous_credit_cost ?? '—'} →{' '}
                            <strong className="text-slate-900">{log.new_credit_cost} cr</strong>
                          </span>
                        )}
                      {log.previous_status !== log.new_status && log.new_status && (
                        <span className="ml-1.5 capitalize">
                          ({log.previous_status ?? '—'} → <strong>{log.new_status}</strong>)
                        </span>
                      )}
                    </div>
                    <div className="text-[10px] text-slate-400 mt-0.5 truncate">
                      {log.admin_email} · {formatDateTime(log.timestamp)}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </aside>
      </div>

      {/* Add / Edit Credit Rule Modal */}
      {isFormOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-xs p-4">
          <div className="bg-white rounded-3xl max-w-md w-full p-6 shadow-2xl border border-slate-200 space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-bold text-slate-900">
                {editingRule ? 'Edit Credit Rule' : 'Add New Credit Rule'}
              </h2>
              <button
                type="button"
                onClick={() => setIsFormOpen(false)}
                className="p-1.5 rounded-full hover:bg-slate-100 text-slate-500 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSaveRule} className="space-y-3.5">
              <div>
                <label className="text-xs font-semibold text-slate-700 block mb-1">
                  Feature Name *
                </label>
                <input
                  type="text"
                  required
                  value={formName}
                  onChange={(e) => setFormName(e.target.value)}
                  placeholder="e.g. Generate 1 Lead"
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
                />
              </div>

              <div>
                <label className="text-xs font-semibold text-slate-700 block mb-1">
                  Feature Description
                </label>
                <textarea
                  rows={2}
                  value={formDescription}
                  onChange={(e) => setFormDescription(e.target.value)}
                  placeholder="Describe what this feature does..."
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="text-xs font-semibold text-slate-700 block mb-1">
                    Credit Unit *
                  </label>
                  <select
                    value={UNIT_OPTIONS.includes(formUnit) ? formUnit : 'custom'}
                    onChange={(e) => {
                      if (e.target.value !== 'custom') setFormUnit(e.target.value);
                    }}
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-white text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
                  >
                    {UNIT_OPTIONS.map((u) => (
                      <option key={u} value={u}>
                        {u}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="text-xs font-semibold text-slate-700 block mb-1">
                    Credit Cost *
                  </label>
                  <input
                    type="number"
                    min={1}
                    step={1}
                    required
                    value={formCost}
                    onChange={(e) => setFormCost(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 text-xs font-bold text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
                  />
                </div>
              </div>

              <div>
                <label className="text-xs font-semibold text-slate-700 block mb-1">Status</label>
                <select
                  value={formStatus}
                  onChange={(e) => setFormStatus(e.target.value as 'active' | 'inactive')}
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-white text-xs font-semibold text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
                >
                  <option value="active">Active</option>
                  <option value="inactive">Inactive</option>
                </select>
              </div>

              <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-100">
                <button
                  type="button"
                  disabled={isSaving}
                  onClick={() => setIsFormOpen(false)}
                  className="px-4 py-2 text-xs font-semibold text-slate-600 hover:bg-slate-100 border border-slate-200 rounded-xl cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isSaving}
                  className="px-5 py-2 text-xs font-bold text-white bg-blue-600 hover:bg-blue-700 rounded-xl shadow-xs flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                >
                  {isSaving && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  <span>{editingRule ? 'Save Changes' : 'Create Rule'}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Delete Confirmation Modal */}
      {deleteTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-xs p-4">
          <div className="bg-white rounded-3xl max-w-md w-full p-6 shadow-2xl border border-slate-200 space-y-4">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-2xl bg-rose-50 border border-rose-100 flex items-center justify-center shrink-0">
                <AlertTriangle className="w-5 h-5 text-rose-600" />
              </div>
              <div>
                <h2 className="text-base font-bold text-slate-900">Delete Credit Rule?</h2>
                <p className="text-xs text-slate-500">{deleteTarget.feature_name}</p>
              </div>
            </div>
            <p className="text-xs text-slate-600">
              Are you sure you want to remove this credit rule? Audit logs of past changes will be preserved.
            </p>
            <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
              <button
                type="button"
                disabled={isDeleting}
                onClick={() => setDeleteTarget(null)}
                className="px-4 py-2 text-xs font-semibold text-slate-600 hover:bg-slate-100 border border-slate-200 rounded-xl cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={isDeleting}
                onClick={handleConfirmDelete}
                className="px-4 py-2 text-xs font-bold text-white bg-rose-600 hover:bg-rose-700 rounded-xl flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                {isDeleting && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                <span>Delete Rule</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Audit History Modal */}
      {showHistoryModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-xs p-4">
          <div className="bg-white rounded-3xl max-w-4xl w-full max-h-[85vh] flex flex-col shadow-2xl border border-slate-200 overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-100 flex items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <History className="w-4 h-4 text-blue-600" />
                <div>
                  <h2 className="text-sm font-bold text-slate-900">
                    Credit Configuration Change History
                  </h2>
                  <p className="text-[11px] text-slate-500">
                    Immutable audit log of all admin credit pricing modifications
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-2">
                {historyFeatureFilter && (
                  <button
                    type="button"
                    onClick={() => setHistoryFeatureFilter('')}
                    className="px-2.5 py-1 rounded-full text-[11px] font-semibold bg-blue-50 text-blue-700 border border-blue-200 cursor-pointer"
                  >
                    Show All Features
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => refetchAudit()}
                  className="p-1.5 rounded-full hover:bg-slate-100 text-slate-500 cursor-pointer"
                >
                  <RefreshCw className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={() => setShowHistoryModal(false)}
                  className="p-1.5 rounded-full hover:bg-slate-100 text-slate-500 cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            <div className="overflow-auto flex-1">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 text-[10px] font-bold text-slate-500 uppercase tracking-wider border-b border-slate-200 sticky top-0">
                  <tr>
                    <th className="px-4 py-2.5">Date &amp; Time</th>
                    <th className="px-4 py-2.5">Admin</th>
                    <th className="px-4 py-2.5">Feature</th>
                    <th className="px-4 py-2.5">Action</th>
                    <th className="px-4 py-2.5">Cost Change</th>
                    <th className="px-4 py-2.5">Status Change</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {loadingAudit ? (
                    <tr>
                      <td colSpan={6} className="px-4 py-10 text-center text-slate-400">
                        <Loader2 className="w-5 h-5 animate-spin mx-auto mb-2 text-blue-600" />
                        Loading audit logs...
                      </td>
                    </tr>
                  ) : (auditData?.logs ?? []).length === 0 ? (
                    <tr>
                      <td colSpan={6} className="px-4 py-10 text-center text-slate-400">
                        No configuration changes recorded yet.
                      </td>
                    </tr>
                  ) : (
                    (auditData?.logs ?? []).map((log) => (
                      <tr key={log.id} className="hover:bg-slate-50/70">
                        <td className="px-4 py-2.5 text-slate-600 whitespace-nowrap">
                          {formatDateTime(log.timestamp)}
                        </td>
                        <td className="px-4 py-2.5">
                          <div className="font-semibold text-slate-800">{log.admin_email}</div>
                          <div className="text-[10px] font-mono text-slate-400">
                            ID: {log.admin_user_id}
                          </div>
                        </td>
                        <td className="px-4 py-2.5 font-semibold text-slate-900">
                          {log.feature_name}
                        </td>
                        <td className="px-4 py-2.5">
                          <span className="inline-flex px-2 py-0.5 rounded-full text-[10px] font-bold uppercase bg-slate-100 text-slate-700 border border-slate-200">
                            {log.action}
                          </span>
                        </td>
                        <td className="px-4 py-2.5 tabular-nums">
                          {log.previous_credit_cost ?? '—'} →{' '}
                          <strong className="text-slate-900">{log.new_credit_cost ?? '—'}</strong>
                        </td>
                        <td className="px-4 py-2.5 capitalize">
                          {log.previous_status ?? '—'} →{' '}
                          <strong className="text-slate-900">{log.new_status ?? '—'}</strong>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
