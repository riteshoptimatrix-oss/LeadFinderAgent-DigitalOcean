'use client';

import React, { useState, useEffect } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import {
  Loader2,
  ArrowUp,
  ArrowDown,
  Trash2,
  Plus,
  SlidersHorizontal,
  Lock,
  AlertTriangle,
} from 'lucide-react';
import { toast } from 'sonner';
import api from '@/src/lib/axios';

interface ScoringFactor {
  key: string;
  label: string;
  weight: number;
}

export default function CRMSettings({ setHasUnsavedChanges }: { setHasUnsavedChanges: (val: boolean) => void }) {
  const queryClient = useQueryClient();

  const { data: workspaceConfig, isLoading } = useQuery({
    queryKey: ['crmWorkspaceSettings'],
    queryFn: async () => {
      const res = await api.get('/crm/workspace-settings');
      return res.data;
    },
    refetchOnWindowFocus: false,
  });

  const [salesStages, setSalesStages] = useState<string[]>(['Qualified', 'Contacted', 'Meeting Scheduled', 'Won', 'Lost']);
  const [threshold, setThreshold] = useState<number>(70);
  const [autoAssignment, setAutoAssignment] = useState<boolean>(true);
  const [wonDefinition, setWonDefinition] = useState<string>('');
  const [stageChangeRoles, setStageChangeRoles] = useState<string[]>(['ADMIN', 'MANAGER', 'USER']);
  const [stageMigrations, setStageMigrations] = useState<Record<string, string>>({});
  const [newStageName, setNewStageName] = useState<string>('');
  const [originalSnapshot, setOriginalSnapshot] = useState<string>('');

  useEffect(() => {
    if (!workspaceConfig) return;
    const stages = workspaceConfig.sales_stages || ['Qualified', 'Contacted', 'Meeting Scheduled', 'Won', 'Lost'];
    const thresh = Number(workspaceConfig.lead_score_threshold ?? 70);
    const autoAssign = Boolean(workspaceConfig.auto_assignment ?? true);
    const wonDef = workspaceConfig.won_definition || '';
    const roles = workspaceConfig.stage_change_roles || ['ADMIN', 'MANAGER', 'USER'];

    setSalesStages(stages);
    setThreshold(thresh);
    setAutoAssignment(autoAssign);
    setWonDefinition(wonDef);
    setStageChangeRoles(roles);
    setStageMigrations({});
    setOriginalSnapshot(JSON.stringify({ stages, thresh, autoAssign, wonDef, roles }));
    setHasUnsavedChanges(false);
  }, [workspaceConfig, setHasUnsavedChanges]);

  useEffect(() => {
    if (!originalSnapshot) return;
    const currentSnapshot = JSON.stringify({
      stages: salesStages,
      thresh: threshold,
      autoAssign: autoAssignment,
      wonDef: wonDefinition,
      roles: stageChangeRoles,
    });
    setHasUnsavedChanges(currentSnapshot !== originalSnapshot);
  }, [salesStages, threshold, autoAssignment, wonDefinition, stageChangeRoles, originalSnapshot, setHasUnsavedChanges]);

  const enrichmentStages: string[] = workspaceConfig?.enrichment_stages || ['Discovered', 'Enriched'];
  const scoringFactors: ScoringFactor[] = workspaceConfig?.scoring_factors || [];
  const stageCounts: Record<string, number> = workspaceConfig?.stage_counts || {};
  const originalStages: string[] = workspaceConfig?.sales_stages || [];

  const removedStagesWithLeads = originalStages.filter(
    (s) => !salesStages.includes(s) && (stageCounts[s] || 0) > 0
  );

  const saveMutation = useMutation({
    mutationFn: async () => {
      const res = await api.put('/crm/workspace-settings', {
        sales_stages: salesStages,
        lead_score_threshold: threshold,
        auto_assignment: autoAssignment,
        won_definition: wonDefinition,
        stage_change_roles: stageChangeRoles,
        stage_migrations: stageMigrations,
      });
      return res.data;
    },
    onSuccess: () => {
      toast.success('Workspace CRM & scoring settings saved.');
      queryClient.invalidateQueries({ queryKey: ['crmWorkspaceSettings'] });
      setHasUnsavedChanges(false);
    },
    onError: (err: any) => {
      toast.error(err.response?.data?.detail || 'Failed to save CRM settings');
    },
  });

  useEffect(() => {
    const handleGlobalSave = (e: Event) => {
      const customEvent = e as CustomEvent<{ tab?: string }>;
      if (customEvent.detail?.tab === 'crm') {
        saveMutation.mutate();
      }
    };
    const handleGlobalReset = (e: Event) => {
      const customEvent = e as CustomEvent<{ tab?: string }>;
      if (customEvent.detail?.tab === 'crm' && originalSnapshot) {
        const parsed = JSON.parse(originalSnapshot);
        setSalesStages(parsed.stages);
        setThreshold(parsed.thresh);
        setAutoAssignment(parsed.autoAssign);
        setWonDefinition(parsed.wonDef);
        setStageChangeRoles(parsed.roles);
        setStageMigrations({});
      }
    };
    window.addEventListener('save-active-settings-tab', handleGlobalSave);
    window.addEventListener('reset-active-settings-tab', handleGlobalReset);
    return () => {
      window.removeEventListener('save-active-settings-tab', handleGlobalSave);
      window.removeEventListener('reset-active-settings-tab', handleGlobalReset);
    };
  }, [originalSnapshot, salesStages, threshold, autoAssignment, wonDefinition, stageChangeRoles, stageMigrations]);

  const moveStage = (index: number, direction: -1 | 1) => {
    const target = index + direction;
    if (target < 0 || target >= salesStages.length) return;
    const updated = [...salesStages];
    [updated[index], updated[target]] = [updated[target], updated[index]];
    setSalesStages(updated);
  };

  const handleAddStage = () => {
    const name = newStageName.trim();
    if (!name) return;
    if (enrichmentStages.some((s) => s.toLowerCase() === name.toLowerCase())) {
      toast.error(`"${name}" is a data-enrichment stage and cannot be mixed into the sales pipeline.`);
      return;
    }
    if (salesStages.some((s) => s.toLowerCase() === name.toLowerCase())) {
      toast.error(`Stage "${name}" already exists.`);
      return;
    }
    setSalesStages([...salesStages, name]);
    setNewStageName('');
  };

  const handleDeleteStage = (stage: string) => {
    if (salesStages.length <= 1) {
      toast.error('At least one sales stage is required.');
      return;
    }
    const remaining = salesStages.filter((s) => s !== stage);
    setSalesStages(remaining);
    if ((stageCounts[stage] || 0) > 0 && !stageMigrations[stage]) {
      setStageMigrations((prev) => ({ ...prev, [stage]: remaining[0] }));
    }
  };

  const toggleRole = (role: string) => {
    setStageChangeRoles((prev) =>
      prev.includes(role) ? prev.filter((r) => r !== role) : [...prev, role]
    );
  };

  if (isLoading) {
    return (
      <div className="bg-white border border-slate-200/70 rounded-2xl p-12 shadow-[0_2px_16px_rgba(15,23,42,0.03)] flex justify-center">
        <Loader2 className="w-6 h-6 animate-spin text-slate-400" />
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {/* 1. SEPARATED WORKFLOWS: DATA ENRICHMENT vs COMMERCIAL SALES */}
      <section className="bg-white border border-slate-200/70 rounded-2xl p-5 sm:p-6 shadow-[0_2px_16px_rgba(15,23,42,0.03)] space-y-5">
        <div>
          <h2 className="text-base font-bold text-slate-900">Data Enrichment vs. Sales Pipeline</h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Data-processing stages are system-managed and kept separate from your commercial sales stages.
          </p>
        </div>

        {/* Read-Only Enrichment Stages */}
        <div className="rounded-xl border border-slate-200/80 bg-slate-50/60 p-4 space-y-2.5">
          <div className="flex items-center gap-2">
            <Lock className="w-3.5 h-3.5 text-slate-400" />
            <span className="text-xs font-bold text-slate-800">Data Enrichment Workflow (System-Managed)</span>
          </div>
          <div className="flex flex-wrap gap-2">
            {enrichmentStages.map((stage) => (
              <span
                key={stage}
                className="px-3 py-1 rounded-full text-xs font-semibold bg-white text-slate-600 border border-slate-200/80"
              >
                {stage}
              </span>
            ))}
          </div>
          <p className="text-[11px] text-slate-400">
            Tracks raw discovery and AI/contact enrichment before commercial qualification.
          </p>
        </div>

        {/* Configurable Sales Stages */}
        <div className="space-y-3">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold text-slate-800">Commercial Sales Pipeline</span>
            <span className="text-[11px] text-slate-400">{salesStages.length} stages</span>
          </div>

          <div className="space-y-2">
            {salesStages.map((stage, idx) => {
              const count = stageCounts[stage] || 0;
              return (
                <div
                  key={stage}
                  className="flex items-center justify-between gap-3 px-3.5 py-2.5 rounded-xl border border-slate-200/80 bg-white"
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <span className="text-[11px] font-bold text-slate-400 w-5">{idx + 1}.</span>
                    <span className="text-xs font-semibold text-slate-900 truncate">{stage}</span>
                    {count > 0 && (
                      <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-blue-50 text-blue-700 border border-blue-100">
                        {count} lead{count === 1 ? '' : 's'}
                      </span>
                    )}
                  </div>

                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      onClick={() => moveStage(idx, -1)}
                      disabled={idx === 0}
                      aria-label={`Move ${stage} up`}
                      className="p-1.5 rounded-lg hover:bg-slate-100 text-slate-500 disabled:opacity-30 cursor-pointer"
                    >
                      <ArrowUp className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => moveStage(idx, 1)}
                      disabled={idx === salesStages.length - 1}
                      aria-label={`Move ${stage} down`}
                      className="p-1.5 rounded-lg hover:bg-slate-100 text-slate-500 disabled:opacity-30 cursor-pointer"
                    >
                      <ArrowDown className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDeleteStage(stage)}
                      aria-label={`Delete ${stage}`}
                      className="p-1.5 rounded-lg hover:bg-rose-50 text-slate-400 hover:text-rose-600 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>

          {/* Add New Stage */}
          <div className="flex gap-2 pt-1">
            <input
              type="text"
              value={newStageName}
              onChange={(e) => setNewStageName(e.target.value)}
              placeholder="Add sales stage (e.g. Proposal Sent)"
              className="flex-1 rounded-xl border border-slate-200 bg-white py-2 px-3.5 text-xs text-slate-900 outline-none focus:border-blue-400 focus:ring-2 focus:ring-blue-500/15"
            />
            <button
              type="button"
              onClick={handleAddStage}
              className="inline-flex items-center gap-1 px-3.5 py-2 rounded-xl border border-slate-200 bg-slate-50 hover:bg-slate-100 text-xs font-semibold text-slate-700 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Add stage</span>
            </button>
          </div>

          {/* Existing-Record Migration Prompt when deleting a stage with leads */}
          {removedStagesWithLeads.length > 0 && (
            <div className="rounded-xl border border-amber-200/80 bg-amber-50/70 p-4 space-y-2.5">
              <div className="flex items-center gap-2 text-xs font-bold text-amber-800">
                <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
                <span>Existing-Record Migration Required</span>
              </div>
              {removedStagesWithLeads.map((removed) => (
                <div key={removed} className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
                  <span className="text-amber-900">
                    Move <strong>{stageCounts[removed]}</strong> lead(s) from <strong>{removed}</strong> to:
                  </span>
                  <select
                    value={stageMigrations[removed] || ''}
                    onChange={(e) =>
                      setStageMigrations((prev) => ({ ...prev, [removed]: e.target.value }))
                    }
                    className="rounded-lg border border-amber-300 bg-white py-1.5 px-2.5 text-xs font-semibold text-slate-800"
                  >
                    {salesStages.map((target) => (
                      <option key={target} value={target}>
                        {target}
                      </option>
                    ))}
                  </select>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Won Definition & Who Can Change Deal Stages */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-5 pt-2 border-t border-slate-100">
          <div className="space-y-1.5">
            <label htmlFor="crm-won-def" className="block text-xs font-semibold text-slate-800">
              Definition of &quot;Won&quot;
            </label>
            <textarea
              id="crm-won-def"
              rows={2}
              value={wonDefinition}
              onChange={(e) => setWonDefinition(e.target.value)}
              className="w-full rounded-xl border border-slate-200 bg-white p-3 text-xs text-slate-900 outline-none focus:border-blue-400 focus:ring-2 focus:ring-blue-500/15"
            />
          </div>

          <div className="space-y-2">
            <span className="block text-xs font-semibold text-slate-800">
              Roles allowed to change deal stages
            </span>
            <div className="flex flex-wrap gap-2">
              {['ADMIN', 'MANAGER', 'USER'].map((role) => {
                const checked = stageChangeRoles.includes(role);
                return (
                  <button
                    key={role}
                    type="button"
                    onClick={() => toggleRole(role)}
                    className={`px-3 py-1.5 rounded-full text-xs font-semibold border transition-colors cursor-pointer ${
                      checked
                        ? 'bg-blue-50 text-blue-700 border-blue-200'
                        : 'bg-white text-slate-500 border-slate-200 hover:bg-slate-50'
                    }`}
                  >
                    {role}
                  </button>
                );
              })}
            </div>
            <p className="text-[11px] text-slate-400">
              All stage changes are logged to the workspace audit trail.
            </p>
          </div>
        </div>
      </section>

      {/* 2. EXPLAINABLE & WORKSPACE-CONFIGURABLE SCORE THRESHOLD */}
      <section className="bg-white border border-slate-200/70 rounded-2xl p-5 sm:p-6 shadow-[0_2px_16px_rgba(15,23,42,0.03)] space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div>
            <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
              <SlidersHorizontal className="w-4 h-4 text-blue-600" />
              <span>Workspace Lead Score Threshold</span>
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Configure the minimum advisory score used to highlight high-readiness leads.
            </p>
          </div>
          <span className="px-3 py-1 rounded-full bg-blue-50 text-blue-700 border border-blue-100 text-xs font-bold self-start sm:self-auto">
            Threshold: {threshold} / 100
          </span>
        </div>

        <input
          type="range"
          min={0}
          max={100}
          value={threshold}
          onChange={(e) => setThreshold(Number(e.target.value))}
          aria-label="Workspace lead score threshold"
          className="w-full accent-blue-600 cursor-pointer"
        />

        {/* Explainable Scoring Factors */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          {scoringFactors.map((factor) => (
            <div
              key={factor.key}
              className="rounded-xl border border-slate-200/70 bg-slate-50/40 p-3.5 space-y-1"
            >
              <div className="text-xs font-bold text-blue-700">{factor.weight}% weight</div>
              <div className="text-xs font-semibold text-slate-800">{factor.label}</div>
            </div>
          ))}
        </div>

        <div className="flex items-center justify-between pt-3 border-t border-slate-100">
          <div>
            <div className="text-xs font-semibold text-slate-800">Auto-assign qualified leads</div>
            <p className="text-[11px] text-slate-400">
              Automatically route leads meeting the threshold to active workspace members.
            </p>
          </div>
          <label className="relative inline-flex items-center cursor-pointer shrink-0">
            <input
              type="checkbox"
              checked={autoAssignment}
              onChange={(e) => setAutoAssignment(e.target.checked)}
              className="sr-only peer"
            />
            <div className="w-10 h-5.5 bg-slate-200 rounded-full peer peer-checked:after:translate-x-4.5 peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-slate-300 after:border after:rounded-full after:h-4.5 after:w-4.5 after:transition-all peer-checked:bg-blue-600" />
          </label>
        </div>
      </section>
    </div>
  );
}
