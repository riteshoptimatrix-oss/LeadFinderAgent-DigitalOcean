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
  X,
  Loader2,
  AlertTriangle,
  Minus,
  RotateCcw,
} from 'lucide-react';
import { toast } from 'sonner';
import api from '@/src/lib/axios';
import { useAuthStore } from '@/src/features/auth/store';
import { isWorkspaceAdminRole } from '@/src/components/admin/userMeta';
import { useCreditPricing, CreditPricingRuleItem } from '@/src/hooks/useCreditPricing';
import { PageHeader } from '@/src/components/common/PageHeader';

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
  const [showHistoryModal, setShowHistoryModal] = useState(false);
  const [historyFeatureFilter, setHistoryFeatureFilter] = useState<string>('');

  // Inline quick-adjust cost drafts & saving state
  const [draftCosts, setDraftCosts] = useState<Record<string, number>>({});
  const [savingCostId, setSavingCostId] = useState<string | null>(null);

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
      <PageHeader
        breadcrumbs={[
          { label: 'Admin', href: '#' },
          { label: 'Credit Control Center' },
        ]}
        title="Credit Control Center"
        description="Dynamically configure feature credit pricing, availability, and audit history across the entire platform."
        action={
          <div className="flex items-center gap-2 flex-wrap">
            <button
              type="button"
              onClick={() => {
                setHistoryFeatureFilter('');
                setShowHistoryModal(true);
              }}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full text-xs font-semibold bg-white hover:bg-slate-50 border border-slate-200 text-slate-700 transition-colors cursor-pointer"
            >
              <History className="w-3.5 h-3.5 text-slate-500" />
              <span>View Change History</span>
            </button>

            <button
              type="button"
              onClick={() => refetchRules()}
              disabled={isRefetching}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full text-xs font-semibold bg-white hover:bg-slate-50 border border-slate-200 text-slate-700 transition-colors cursor-pointer disabled:opacity-50"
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
        }
      />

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

      {/* Minimal Full-Width Pricing Rules Workspace */}
      <div className="space-y-4">
        {/* Search, Status & Unit Filter Bar */}
        <div className="bg-white border border-slate-200/80 rounded-2xl p-4 shadow-[0_2px_16px_rgba(15,23,42,0.03)] space-y-3">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="relative flex-1">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search features..."
                className="w-full h-9 pl-9 pr-3 rounded-xl border border-slate-200 text-xs text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
              />
            </div>

            <div className="inline-flex items-center bg-slate-100 p-1 rounded-xl border border-slate-200 shrink-0 self-start sm:self-auto">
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

          {/* Rules Content: Loading / Empty / Compact Table */}
          {loadingRules ? (
            <div className="bg-white border border-slate-200/80 rounded-2xl p-4 shadow-2xs space-y-2.5 animate-pulse">
              {Array.from({ length: 5 }).map((_, idx) => (
                <div key={idx} className="h-11 rounded-xl bg-slate-100" />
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
          ) : (
            /* MINIMAL COMPACT TABLE VIEW */
            <div className="bg-white border border-slate-200/80 rounded-2xl shadow-2xs overflow-hidden">
              <div className="overflow-x-auto" tabIndex={0} role="region" aria-label="Credit pricing rules table">
                <table className="w-full text-left text-xs border-separate border-spacing-0">
                  <thead className="sticky top-0 z-10 bg-slate-50/95 text-[10px] font-bold text-slate-500 uppercase tracking-wider">
                    <tr>
                      <th scope="col" className="px-4 py-3 border-b border-slate-200">Feature</th>
                      <th scope="col" className="px-3 py-3 border-b border-slate-200">Credit Cost</th>
                      <th scope="col" className="px-3 py-3 border-b border-slate-200 text-center">Status</th>
                      <th scope="col" className="px-4 py-3 border-b border-slate-200 text-right">Actions</th>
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
                        <tr
                          key={rid}
                          className={`transition-colors hover:bg-slate-50/70 ${
                            isActive ? '' : 'bg-slate-50/40 opacity-75'
                          }`}
                        >
                          <td className="px-4 py-3 font-semibold text-slate-900">
                            {rule.feature_name}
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
                                aria-label={`Decrease credit cost for ${rule.feature_name}`}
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
                                aria-label={`Increase credit cost for ${rule.feature_name}`}
                                className="w-6 h-6 rounded border border-slate-200 bg-white hover:bg-slate-100 flex items-center justify-center disabled:opacity-40 cursor-pointer"
                              >
                                <Plus className="w-3 h-3" />
                              </button>
                              {hasPendingCost && (
                                <button
                                  type="button"
                                  disabled={isSavingThisCost}
                                  onClick={() => handleQuickSaveCost(rule)}
                                  className="ml-1 px-2 py-0.5 rounded bg-blue-600 hover:bg-blue-700 text-white text-[10px] font-bold cursor-pointer disabled:opacity-50"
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
                              aria-label={`Toggle ${rule.feature_name}`}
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
                                title={`Edit ${rule.feature_name}`}
                                aria-label={`Edit ${rule.feature_name}`}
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
                                title={`View history for ${rule.feature_name}`}
                                aria-label={`View history for ${rule.feature_name}`}
                                className="p-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-100 text-slate-600 cursor-pointer"
                              >
                                <History className="w-3.5 h-3.5" />
                              </button>
                              {!rule.is_system_feature && (
                                <button
                                  type="button"
                                  onClick={() => setDeleteTarget(rule)}
                                  title={`Delete ${rule.feature_name}`}
                                  aria-label={`Delete ${rule.feature_name}`}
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
