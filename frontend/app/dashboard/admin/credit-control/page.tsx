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
  const [showHistoryModal, setShowHistoryModal] = useState(false);
  const [historyFeatureFilter, setHistoryFeatureFilter] = useState<string>('');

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
          limit: 100,
          ...(historyFeatureFilter ? { feature_key: historyFeatureFilter } : {}),
        },
      });
      return res.data as { logs: AuditLogItem[]; total: number };
    },
    enabled: isAdmin && showHistoryModal,
  });

  const allRules = rulesData?.rules ?? [];
  const summary = rulesData?.summary ?? {
    total_features: 0,
    active_rules: 0,
    disabled_rules: 0,
    last_updated: null,
  };

  const filteredRules = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return allRules.filter((r) => {
      if (statusFilter !== 'all' && r.status !== statusFilter) return false;
      if (!q) return true;
      return (
        r.feature_name.toLowerCase().includes(q) ||
        r.feature_description.toLowerCase().includes(q) ||
        r.feature_key.toLowerCase().includes(q) ||
        r.credit_unit.toLowerCase().includes(q)
      );
    });
  }, [allRules, searchQuery, statusFilter]);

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

      {/* Overview Statistics */}
      <section aria-label="Credit pricing overview" className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="bg-white border border-slate-200/80 rounded-2xl p-4 shadow-2xs">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
              Total Configured Features
            </span>
            <Coins className="w-4 h-4 text-blue-600" />
          </div>
          <p className="text-2xl font-bold text-slate-900 mt-1 tabular-nums">
            {loadingRules ? '—' : summary.total_features}
          </p>
        </div>

        <div className="bg-white border border-emerald-200/70 rounded-2xl p-4 shadow-2xs">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-bold uppercase tracking-wider text-emerald-700">
              Active Credit Rules
            </span>
            <CheckCircle2 className="w-4 h-4 text-emerald-600" />
          </div>
          <p className="text-2xl font-bold text-emerald-800 mt-1 tabular-nums">
            {loadingRules ? '—' : summary.active_rules}
          </p>
        </div>

        <div className="bg-white border border-rose-200/70 rounded-2xl p-4 shadow-2xs">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-bold uppercase tracking-wider text-rose-700">
              Disabled Credit Rules
            </span>
            <XCircle className="w-4 h-4 text-rose-600" />
          </div>
          <p className="text-2xl font-bold text-rose-800 mt-1 tabular-nums">
            {loadingRules ? '—' : summary.disabled_rules}
          </p>
        </div>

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

      {/* Filter Bar & Pricing Table */}
      <div className="bg-white border border-slate-200/80 rounded-2xl shadow-[0_2px_16px_rgba(15,23,42,0.03)] overflow-hidden">
        <div className="p-4 border-b border-slate-100 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="relative flex-1 max-w-md">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search features, keys, or units..."
              className="w-full pl-9 pr-3 py-2 rounded-xl border border-slate-200 text-xs text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
            />
          </div>

          <div className="flex items-center gap-1.5">
            {(['all', 'active', 'inactive'] as const).map((st) => (
              <button
                key={st}
                type="button"
                onClick={() => setStatusFilter(st)}
                className={`px-3 py-1.5 rounded-full text-xs font-semibold capitalize border transition-colors cursor-pointer ${
                  statusFilter === st
                    ? 'bg-blue-50 text-blue-700 border-blue-200'
                    : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
                }`}
              >
                {st}
              </button>
            ))}
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50/80 text-[10px] font-bold text-slate-500 uppercase tracking-wider border-b border-slate-200/70">
              <tr>
                <th className="px-4 py-3">Feature Name</th>
                <th className="px-4 py-3">Feature Description</th>
                <th className="px-4 py-3">Credit Unit</th>
                <th className="px-4 py-3 text-right">Credit Cost</th>
                <th className="px-4 py-3 text-center">Status</th>
                <th className="px-4 py-3">Last Updated</th>
                <th className="px-4 py-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {loadingRules ? (
                <tr>
                  <td colSpan={7} className="px-4 py-10 text-center text-slate-400">
                    <Loader2 className="w-5 h-5 animate-spin mx-auto mb-2 text-blue-600" />
                    Loading credit rules...
                  </td>
                </tr>
              ) : filteredRules.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-4 py-10 text-center text-slate-400">
                    No credit rules match your filter.
                  </td>
                </tr>
              ) : (
                filteredRules.map((rule) => {
                  const rid = rule.id || rule.feature_key;
                  const isActive = rule.status === 'active';
                  const isToggling = togglingId === rid;
                  return (
                    <tr key={rid} className="hover:bg-slate-50/60 transition-colors">
                      <td className="px-4 py-3.5">
                        <div className="font-bold text-slate-900">{rule.feature_name}</div>
                        <div className="text-[10px] font-mono text-slate-400 mt-0.5">
                          {rule.feature_key}
                          {rule.is_system_feature ? ' · Core' : ''}
                        </div>
                      </td>
                      <td className="px-4 py-3.5 text-slate-600 max-w-xs">
                        {rule.feature_description || '—'}
                      </td>
                      <td className="px-4 py-3.5">
                        <span className="inline-flex px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-slate-100 text-slate-700 border border-slate-200/70">
                          {rule.credit_unit}
                        </span>
                      </td>
                      <td className="px-4 py-3.5 text-right">
                        <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-blue-50 text-blue-800 border border-blue-200 font-bold tabular-nums">
                          <Coins className="w-3 h-3 text-blue-600" />
                          {rule.credit_cost}
                        </span>
                      </td>
                      <td className="px-4 py-3.5 text-center">
                        <span
                          className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-bold border ${
                            isActive
                              ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                              : 'bg-rose-50 text-rose-700 border-rose-200'
                          }`}
                        >
                          <span
                            className={`w-1.5 h-1.5 rounded-full ${
                              isActive ? 'bg-emerald-500' : 'bg-rose-500'
                            }`}
                          />
                          {isActive ? 'Active' : 'Inactive'}
                        </span>
                      </td>
                      <td className="px-4 py-3.5 text-slate-500 whitespace-nowrap">
                        <div>{formatDateTime(rule.updated_at)}</div>
                        {rule.updated_by_email && (
                          <div className="text-[10px] text-slate-400 truncate max-w-[140px]">
                            by {rule.updated_by_email}
                          </div>
                        )}
                      </td>
                      <td className="px-4 py-3.5">
                        <div className="flex items-center justify-end gap-1.5">
                          <button
                            type="button"
                            onClick={() => openEditModal(rule)}
                            title="Edit credit rule"
                            className="p-1.5 rounded-lg border border-slate-200 bg-white hover:bg-blue-50 hover:border-blue-200 text-slate-600 hover:text-blue-700 transition-colors cursor-pointer"
                          >
                            <Pencil className="w-3.5 h-3.5" />
                          </button>

                          <button
                            type="button"
                            onClick={() => handleToggleStatus(rule)}
                            disabled={isToggling}
                            title={isActive ? 'Deactivate rule' : 'Activate rule'}
                            className={`p-1.5 rounded-lg border transition-colors cursor-pointer disabled:opacity-50 ${
                              isActive
                                ? 'border-amber-200 bg-amber-50 hover:bg-amber-100 text-amber-700'
                                : 'border-emerald-200 bg-emerald-50 hover:bg-emerald-100 text-emerald-700'
                            }`}
                          >
                            {isToggling ? (
                              <Loader2 className="w-3.5 h-3.5 animate-spin" />
                            ) : (
                              <Power className="w-3.5 h-3.5" />
                            )}
                          </button>

                          <button
                            type="button"
                            onClick={() => {
                              setHistoryFeatureFilter(rule.feature_key);
                              setShowHistoryModal(true);
                            }}
                            title="View rule change history"
                            className="p-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-100 text-slate-600 transition-colors cursor-pointer"
                          >
                            <History className="w-3.5 h-3.5" />
                          </button>

                          {!rule.is_system_feature && (
                            <button
                              type="button"
                              onClick={() => setDeleteTarget(rule)}
                              title="Delete custom rule"
                              className="p-1.5 rounded-lg border border-rose-200 bg-rose-50 hover:bg-rose-100 text-rose-700 transition-colors cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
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
