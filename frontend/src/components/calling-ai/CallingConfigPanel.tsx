'use client';

import React, { useMemo } from 'react';
import {
  PhoneCall,
  CalendarCheck,
  MessageSquareMore,
  ShieldAlert,
  Sparkles,
  Loader2,
  ArrowRight,
  ChevronDown,
  Check,
  Users,
  MessageSquareText,
  Globe,
  AlignLeft,
  Layers,
  ListChecks,
  RotateCcw,
  AlertCircle,
} from 'lucide-react';
import { TONE_OPTIONS, LANGUAGE_OPTIONS, LENGTH_OPTIONS } from '@/src/components/ai-content/constants';
import type { ToneOfVoice, OutputLength } from '@/src/components/ai-content/types';

export type CallingScriptType =
  | 'cold_call'
  | 'appointment_setter'
  | 'follow_up_call'
  | 'objection_handler';

export interface CallingConfig {
  scriptType: CallingScriptType;
  topic: string;
  targetAudience: string;
  keyPoints: string;
  tone: ToneOfVoice;
  language: string;
  length: OutputLength;
  variationCount: 1 | 2;
}

export const CALLING_SCRIPT_TYPES: {
  value: CallingScriptType;
  label: string;
  description: string;
  placeholderTopic: string;
  placeholderAudience: string;
  icon: typeof PhoneCall;
  iconStyle: string;
  promptPrefix: string;
}[] = [
  {
    value: 'cold_call',
    label: 'Cold Call Script',
    description: 'Permission-based opener, discovery hook, and qualifying questions.',
    placeholderTopic: 'e.g. Pitching automated B2B lead enrichment to save SDRs 15 hrs/week',
    placeholderAudience: 'e.g. VP of Sales or Digital Agency Founders',
    icon: PhoneCall,
    iconStyle: 'bg-blue-50 text-blue-600',
    promptPrefix:
      'Write a natural, human-sounding AI outbound cold call script with an opening hook, permission check, value proposition, discovery questions, and next-step CTA.',
  },
  {
    value: 'appointment_setter',
    label: 'Appointment Setter',
    description: 'Executive demo booking flow with time-slot lock-in and calendar CTA.',
    placeholderTopic: 'e.g. Following up on inbound demo request for enterprise lead platform',
    placeholderAudience: 'e.g. Operations Directors and B2B Decision Makers',
    icon: CalendarCheck,
    iconStyle: 'bg-indigo-50 text-indigo-600',
    promptPrefix:
      'Write a concise appointment-setting voice script focused on confirming interest, handling schedule friction, and locking in a 15-minute demo slot.',
  },
  {
    value: 'follow_up_call',
    label: 'Follow-Up Call',
    description: 'Warm check-in script referencing prior touchpoints and ROI metrics.',
    placeholderTopic: 'e.g. Checking in 3 days after sending a custom website audit report',
    placeholderAudience: 'e.g. Warm MQLs and trial signups',
    icon: MessageSquareMore,
    iconStyle: 'bg-emerald-50 text-emerald-600',
    promptPrefix:
      'Write a warm follow-up phone call script that references previous outreach, delivers a quick insight, and guides the prospect to a clear next step.',
  },
  {
    value: 'objection_handler',
    label: 'Objection Handler',
    description: 'Empathetic rebuttal tracks for budget, timing, and competitor pushback.',
    placeholderTopic: 'e.g. Handling "We already use another tool" or "Send me an email"',
    placeholderAudience: 'e.g. Mid-market sales leaders and procurement teams',
    icon: ShieldAlert,
    iconStyle: 'bg-amber-50 text-amber-600',
    promptPrefix:
      'Write a structured voice AI objection-handling playbook with empathetic acknowledgments, reframing bridges, and re-engagement questions.',
  },
];

interface CallingConfigPanelProps {
  config: CallingConfig;
  onChange: (next: CallingConfig) => void;
  onGenerate: () => void;
  onReset: () => void;
  isGenerating: boolean;
  validationError: string | null;
}

export default function CallingConfigPanel({
  config,
  onChange,
  onGenerate,
  onReset,
  isGenerating,
  validationError,
}: CallingConfigPanelProps) {
  const activeType = useMemo(
    () => CALLING_SCRIPT_TYPES.find((opt) => opt.value === config.scriptType) || CALLING_SCRIPT_TYPES[0],
    [config.scriptType]
  );

  const updateField = <K extends keyof CallingConfig>(key: K, value: CallingConfig[K]) => {
    onChange({ ...config, [key]: value });
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    onGenerate();
  };

  return (
    <form
      onSubmit={handleSubmit}
      className="bg-white border border-slate-200/70 rounded-2xl shadow-[0_2px_16px_rgba(15,23,42,0.03)] overflow-hidden"
    >
      {/* Card Header */}
      <div className="px-6 py-4 border-b border-slate-100 flex items-center justify-between gap-3">
        <div className="flex items-center gap-3.5 min-w-0">
          <div className="w-10 h-10 rounded-full bg-blue-50 text-blue-600 border border-blue-100/80 flex items-center justify-center shrink-0">
            <PhoneCall className="w-4 h-4" />
          </div>
          <div className="min-w-0">
            <h2 className="text-[15px] font-bold text-slate-900 leading-tight">Call Script Parameters</h2>
            <p className="text-xs text-slate-500 mt-0.5 truncate">
              Configure call type, target persona, and voice tone
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={onReset}
          disabled={isGenerating}
          title="Reset configuration"
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-semibold text-slate-500 hover:text-slate-800 hover:bg-slate-100 border border-slate-200/70 transition-colors disabled:opacity-50 cursor-pointer shrink-0"
        >
          <RotateCcw className="w-3 h-3" />
          <span>Reset</span>
        </button>
      </div>

      <div className="p-6 space-y-6">
        {/* Script Type / Template Selector (clean 2x2 grid) */}
        <fieldset className="space-y-3">
          <legend className="flex items-center gap-2 text-[13px] font-bold text-slate-900">
            <Layers className="w-4 h-4 text-blue-600 shrink-0" />
            <span>Call Script / Template</span>
          </legend>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {CALLING_SCRIPT_TYPES.map((option) => {
              const isSelected = config.scriptType === option.value;
              const Icon = option.icon;
              return (
                <label
                  key={option.value}
                  className={`group relative p-3.5 rounded-xl border cursor-pointer transition-all duration-200 flex items-start gap-3 focus-within:ring-2 focus-within:ring-blue-600/20 ${
                    isSelected
                      ? 'border-blue-500 bg-blue-50/35 ring-2 ring-blue-500/10 shadow-xs'
                      : 'border-slate-200/80 bg-white hover:border-slate-300 hover:bg-slate-50/50'
                  }`}
                >
                  <input
                    type="radio"
                    name="scriptType"
                    value={option.value}
                    checked={isSelected}
                    disabled={isGenerating}
                    onChange={() => updateField('scriptType', option.value)}
                    className="sr-only"
                  />

                  <div className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${option.iconStyle}`}>
                    <Icon className="w-4 h-4" />
                  </div>

                  <div className="flex-1 min-w-0">
                    <div className="flex items-center justify-between gap-1.5">
                      <span className="text-[13px] font-bold text-slate-900 truncate">
                        {option.label}
                      </span>
                      <span
                        aria-hidden="true"
                        className={`w-4 h-4 rounded-full flex items-center justify-center shrink-0 transition-colors ${
                          isSelected
                            ? 'bg-blue-600 text-white'
                            : 'border border-slate-300 bg-white group-hover:border-slate-400'
                        }`}
                      >
                        {isSelected && <Check className="w-2.5 h-2.5" strokeWidth={3} />}
                      </span>
                    </div>
                    <p className="text-[11px] text-slate-500 leading-snug mt-0.5">
                      {option.description}
                    </p>
                  </div>
                </label>
              );
            })}
          </div>
        </fieldset>

        {/* Prompt / Topic */}
        <div className="space-y-1.5">
          <div className="flex items-center justify-between">
            <label htmlFor="calling-topic" className="flex items-center gap-1.5 text-[13px] font-semibold text-slate-700">
              <MessageSquareText className="w-3.5 h-3.5 text-blue-600 shrink-0" />
              <span>Call Objective / Prompt</span>
              <span className="text-rose-500" aria-hidden="true">*</span>
            </label>
            <span className="text-[11px] font-medium text-slate-400">
              {config.topic.length} chars
            </span>
          </div>
          <textarea
            id="calling-topic"
            rows={4}
            value={config.topic}
            onChange={(e) => updateField('topic', e.target.value)}
            disabled={isGenerating}
            placeholder={activeType.placeholderTopic}
            aria-invalid={validationError ? 'true' : undefined}
            className={`w-full p-3.5 bg-white border rounded-xl text-[13.5px] text-slate-900 placeholder:text-slate-400 transition-all duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600/20 focus-visible:border-blue-500 disabled:opacity-50 disabled:bg-slate-50 resize-y min-h-[104px] ${
              validationError ? 'border-rose-400 focus-visible:ring-rose-500/20' : 'border-slate-200'
            }`}
          />
          {validationError && (
            <p role="alert" className="flex items-center gap-1.5 text-xs text-rose-600 font-medium">
              <AlertCircle className="w-3.5 h-3.5 shrink-0" />
              <span>{validationError}</span>
            </p>
          )}
        </div>

        {/* Target Audience & Key Context */}
        <div className="grid grid-cols-1 gap-4">
          <div className="space-y-1.5">
            <label htmlFor="calling-audience" className="flex items-center justify-between text-[13px] font-semibold text-slate-700">
              <span className="flex items-center gap-1.5">
                <Users className="w-3.5 h-3.5 text-blue-600 shrink-0" />
                <span>Target Audience / Lead Persona</span>
              </span>
              <span className="text-[11px] font-medium text-slate-400">Optional</span>
            </label>
            <input
              id="calling-audience"
              type="text"
              value={config.targetAudience}
              onChange={(e) => updateField('targetAudience', e.target.value)}
              disabled={isGenerating}
              placeholder={activeType.placeholderAudience}
              className="w-full h-10.5 px-3.5 bg-white border border-slate-200 rounded-xl text-[13.5px] text-slate-900 placeholder:text-slate-400 transition-all duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600/20 focus-visible:border-blue-500 disabled:opacity-50 disabled:bg-slate-50"
            />
          </div>

          <div className="space-y-1.5">
            <label htmlFor="calling-keypoints" className="flex items-center justify-between text-[13px] font-semibold text-slate-700">
              <span className="flex items-center gap-1.5">
                <ListChecks className="w-3.5 h-3.5 text-blue-600 shrink-0" />
                <span>Context / Key Talking Points</span>
              </span>
              <span className="text-[11px] font-medium text-slate-400">Optional</span>
            </label>
            <input
              id="calling-keypoints"
              type="text"
              value={config.keyPoints}
              onChange={(e) => updateField('keyPoints', e.target.value)}
              disabled={isGenerating}
              placeholder="e.g. Mention 15-min demo, CRM sync, or 62% lower acquisition cost"
              className="w-full h-10.5 px-3.5 bg-white border border-slate-200 rounded-xl text-[13.5px] text-slate-900 placeholder:text-slate-400 transition-all duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600/20 focus-visible:border-blue-500 disabled:opacity-50 disabled:bg-slate-50"
            />
          </div>
        </div>

        {/* Tone of Voice Pills */}
        <div className="space-y-2">
          <span className="block text-[13px] font-semibold text-slate-700">Tone of Voice</span>
          <div className="flex flex-wrap gap-2">
            {TONE_OPTIONS.map((t) => {
              const active = config.tone === t.value;
              return (
                <button
                  key={t.value}
                  type="button"
                  disabled={isGenerating}
                  onClick={() => updateField('tone', t.value as ToneOfVoice)}
                  className={`px-3 py-1.5 rounded-full text-xs font-semibold border transition-all cursor-pointer disabled:opacity-50 ${
                    active
                      ? 'bg-blue-600 text-white border-blue-600 shadow-xs'
                      : 'bg-slate-50/80 text-slate-600 border-slate-200/80 hover:bg-slate-100 hover:text-slate-900'
                  }`}
                >
                  {t.label}
                </button>
              );
            })}
          </div>
        </div>

        {/* Language & Output Length */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div className="space-y-1.5">
            <label htmlFor="calling-language" className="flex items-center gap-1.5 text-[13px] font-semibold text-slate-700">
              <Globe className="w-3.5 h-3.5 text-blue-600 shrink-0" />
              <span>Language</span>
            </label>
            <div className="relative">
              <select
                id="calling-language"
                value={config.language}
                onChange={(e) => updateField('language', e.target.value)}
                disabled={isGenerating}
                className="w-full h-10.5 px-3.5 pr-9 bg-white hover:bg-slate-50/60 border border-slate-200 rounded-xl text-[13.5px] text-slate-900 font-medium transition-all duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600/20 focus-visible:border-blue-500 disabled:opacity-50 appearance-none cursor-pointer"
              >
                {LANGUAGE_OPTIONS.map((lang) => (
                  <option key={lang} value={lang}>
                    {lang}
                  </option>
                ))}
              </select>
              <ChevronDown className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            </div>
          </div>

          <div className="space-y-1.5">
            <span className="flex items-center gap-1.5 text-[13px] font-semibold text-slate-700">
              <AlignLeft className="w-3.5 h-3.5 text-blue-600 shrink-0" />
              <span>Output Length</span>
            </span>
            <div className="grid grid-cols-3 gap-1.5 p-1 bg-slate-100/80 border border-slate-200/70 rounded-xl h-10.5">
              {LENGTH_OPTIONS.map((len) => {
                const active = config.length === len.value;
                return (
                  <button
                    key={len.value}
                    type="button"
                    disabled={isGenerating}
                    onClick={() => updateField('length', len.value as OutputLength)}
                    title={len.hint}
                    className={`rounded-lg text-xs font-semibold transition-all cursor-pointer disabled:opacity-50 ${
                      active
                        ? 'bg-white text-blue-600 shadow-xs border border-slate-200/60'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {len.label}
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        {/* Variations Count */}
        <div className="flex items-center justify-between px-3.5 py-2.5 rounded-xl bg-slate-50/90 border border-slate-200/80">
          <div>
            <p className="text-xs font-semibold text-slate-800">Generate Variations</p>
            <p className="text-[11px] text-slate-500">Create 1 primary script or 2 distinct angles</p>
          </div>
          <div className="inline-flex items-center gap-1 bg-white p-1 rounded-lg border border-slate-200/80">
            {([1, 2] as const).map((count) => (
              <button
                key={count}
                type="button"
                disabled={isGenerating}
                onClick={() => updateField('variationCount', count)}
                className={`px-2.5 py-1 rounded-md text-xs font-bold transition-colors cursor-pointer ${
                  config.variationCount === count
                    ? 'bg-blue-600 text-white'
                    : 'text-slate-500 hover:text-slate-800'
                }`}
              >
                {count}x
              </button>
            ))}
          </div>
        </div>

        {/* Primary CTA */}
        <div className="pt-1">
          <button
            type="submit"
            disabled={isGenerating || !config.topic.trim()}
            className="w-full inline-flex items-center justify-center gap-2 px-5 py-3 text-[13.5px] font-semibold rounded-full text-white bg-blue-600 hover:bg-blue-700 disabled:bg-slate-100 disabled:text-slate-400 disabled:cursor-not-allowed shadow-sm shadow-blue-600/20 transition-all duration-200 active:scale-[0.98] cursor-pointer"
          >
            {isGenerating ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                <span>Generating Content...</span>
              </>
            ) : (
              <>
                <Sparkles className="w-4 h-4" />
                <span>Generate Content</span>
                <ArrowRight className="w-4 h-4" />
              </>
            )}
          </button>
        </div>
      </div>
    </form>
  );
}
