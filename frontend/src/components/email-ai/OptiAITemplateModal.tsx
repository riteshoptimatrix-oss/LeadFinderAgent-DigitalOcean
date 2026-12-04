'use client';

import React, { useState, useEffect } from 'react';
import { useQuery } from '@tanstack/react-query';
import api from '@/src/lib/axios';
import {
  Sparkles,
  X,
  Loader2,
  Building2,
  User,
  Wand2,
  ShieldCheck,
  CheckCircle2,
  Ban,
} from 'lucide-react';
import { toast } from 'sonner';
import { getErrorMessage } from '@/src/lib/utils';
import { useCredits } from '@/src/hooks/useCredits';
import { useCreditPricing } from '@/src/hooks/useCreditPricing';
import CreditCostPreview from '@/src/components/credits/CreditCostPreview';

const CATEGORIES = [
  'Cold Outreach',
  'Warm Outreach',
  'Follow Up',
  'Meeting Request',
  'Sales',
  'Marketing',
  'IT Services',
  'Consultation',
  'Custom',
];

const CREATE_IDEAS = [
  'Pitch our automated B2B lead generation and outreach solution to local business owners',
  'Follow up politely after sending a previous proposal and ask for a 10-minute call',
  'Offer a complimentary website performance and local SEO audit',
  'Introduce our team and request a brief discovery meeting next week',
];

const EDIT_SUGGESTIONS = [
  'Make it shorter and tighter (under 80 words)',
  'Use a warmer, friendlier conversational tone',
  'Make the subject line punchier and add a clearer CTA for a 15-minute call',
  'Make it sound more executive and ROI-focused',
];

export interface OptiAITemplateModalProps {
  isOpen: boolean;
  mode: 'create' | 'edit';
  onClose: () => void;
  existingTemplate?: {
    _id: string;
    name: string;
    subject: string;
    body_html: string;
  } | null;
  onSuccess: (savedTemplate: any) => void;
}

export default function OptiAITemplateModal({
  isOpen,
  mode,
  onClose,
  existingTemplate,
  onSuccess,
}: OptiAITemplateModalProps) {
  const [emailTopic, setEmailTopic] = useState('');
  const [templateName, setTemplateName] = useState('');
  const [category, setCategory] = useState('Cold Outreach');
  const [editInstruction, setEditInstruction] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const { hasEnoughCredits, refreshCredits } = useCredits();
  const { getUnitCost, isFeatureActive } = useCreditPricing();
  const tplUnitCost = getUnitCost('email_ai_template');
  const tplFeatureActive = isFeatureActive('email_ai_template');
  const hasTemplateCredits = tplFeatureActive && hasEnoughCredits(tplUnitCost);

  const { data: userProfile } = useQuery({
    queryKey: ['userProfile'],
    queryFn: async () => {
      try {
        const res = await api.get('/users/me');
        return res.data;
      } catch {
        return null;
      }
    },
    enabled: isOpen,
    refetchOnWindowFocus: false,
  });

  useEffect(() => {
    if (isOpen) {
      setEmailTopic('');
      setTemplateName('');
      setEditInstruction('');
      // Silently pre-warm headless background browser while user types so generation starts immediately
      api.post('/ai-content/session/start', { headless: true }).catch(() => { });
    }
  }, [isOpen, mode]);

  if (!isOpen) return null;

  const dbFullName =
    userProfile?.full_name ||
    userProfile?.email_settings?.smtp_sender_name ||
    (userProfile?.email ? String(userProfile.email).split('@')[0] : 'Your Name');
  const dbCompany = userProfile?.company_name || 'Not set in Profile';

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSubmitting) return;

    if (mode === 'create') {
      if (!emailTopic.trim() || emailTopic.trim().length < 3) {
        toast.error('Please describe your email Goal / Topic first.');
        return;
      }
    } else {
      if (!editInstruction.trim() || editInstruction.trim().length < 2) {
        toast.error('Please enter what you would like OptiAI to change.');
        return;
      }
      if (!existingTemplate?._id) {
        toast.error('No template selected to edit.');
        return;
      }
    }

    setIsSubmitting(true);
    try {
      if (mode === 'create') {
        const res = await api.post('/email-ai/templates/optiai-generate', {
          email_topic: emailTopic.trim(),
          template_name: templateName.trim() || undefined,
          category,
          open_browser: false,
        });
        toast.success('Email template generated via OptiAI and saved to your Library!');
        onSuccess(res.data);
        onClose();
      } else {
        const res = await api.post(`/email-ai/templates/${existingTemplate!._id}/optiai-edit`, {
          instruction: editInstruction.trim(),
          subject: existingTemplate!.subject,
          body_html: existingTemplate!.body_html,
          open_browser: false,
        });
        toast.success('Template updated via OptiAI and saved!');
        onSuccess(res.data);
        onClose();
      }
    } catch (err) {
      toast.error(getErrorMessage(err, 'OptiAI request failed. Please try again.'));
    } finally {
      setIsSubmitting(false);
      refreshCredits();
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4 animate-in fade-in">
      <div className="bg-white rounded-3xl max-w-xl w-full p-6 shadow-2xl border border-slate-200/80 space-y-5 animate-in zoom-in-95 duration-200 max-h-[90vh] overflow-y-auto">
        {/* Modal Header */}
        <div className="flex items-center justify-between border-b border-slate-100 pb-4">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-full bg-blue-50 text-blue-600 border border-blue-100/80 flex items-center justify-center shrink-0">
              {mode === 'create' ? <Sparkles className="w-4 h-4" /> : <Wand2 className="w-4 h-4" />}
            </div>
            <div>
              <h3 className="text-base font-bold text-slate-900">
                {mode === 'create' ? 'Create Template via OptiAI' : 'Edit Template with Opti AI'}
              </h3>
              <p className="text-xs text-slate-500">
                {mode === 'create'
                  ? 'Generates a concise, minimalist business email using your profile details.'
                  : 'Revises your current email template and saves the updated version automatically.'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={isSubmitting}
            className="p-1.5 rounded-full hover:bg-slate-100 text-slate-400 hover:text-slate-600 transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          {mode === 'create' ? (
            <>
              {/* Database Sender Context Preview */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="p-3 rounded-xl bg-slate-50/60 border border-slate-200/70">
                  <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider flex items-center gap-1">
                    <User className="w-3 h-3" /> Sender Name
                  </span>
                  <p className="text-xs font-bold text-slate-800 mt-1 truncate">{dbFullName}</p>
                </div>
                <div className="p-3 rounded-xl bg-slate-50/60 border border-slate-200/70">
                  <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider flex items-center gap-1">
                    <Building2 className="w-3 h-3" /> Company
                  </span>
                  <p className="text-xs font-bold text-slate-800 mt-1 truncate">{dbCompany}</p>
                </div>
              </div>

              {/* Template Name & Category */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-bold text-slate-500 uppercase tracking-wider mb-1.5">
                    Template Name (Optional)
                  </label>
                  <input
                    type="text"
                    value={templateName}
                    onChange={(e) => setTemplateName(e.target.value)}
                    placeholder="Auto-named from subject if blank"
                    className="w-full rounded-xl border border-slate-200/80 bg-slate-50/60 focus:bg-white py-2.5 px-3 text-xs sm:text-sm text-slate-900 outline-none focus:border-blue-400 focus:ring-2 focus:ring-blue-500/15"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-slate-500 uppercase tracking-wider mb-1.5">
                    Category
                  </label>
                  <select
                    value={category}
                    onChange={(e) => setCategory(e.target.value)}
                    className="w-full rounded-xl border border-slate-200/80 bg-slate-50/60 focus:bg-white py-2.5 px-3 text-xs sm:text-sm text-slate-900 outline-none focus:border-blue-400 focus:ring-2 focus:ring-blue-500/15"
                  >
                    {CATEGORIES.map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {/* Goal / Topic Input */}
              <div>
                <label className="block text-[11px] font-bold text-slate-500 uppercase tracking-wider mb-1.5">
                  Email Goal / Topic <span className="text-rose-500">*</span>
                </label>
                <textarea
                  rows={4}
                  value={emailTopic}
                  onChange={(e) => setEmailTopic(e.target.value)}
                  placeholder="Describe your idea or goal, e.g. Pitch our B2B lead generation service to dental clinics in Texas and offer a quick 10-minute demo."
                  className="w-full rounded-xl border border-slate-200/80 bg-slate-50/60 focus:bg-white p-3.5 text-xs sm:text-sm text-slate-900 outline-none focus:border-blue-400 focus:ring-2 focus:ring-blue-500/15"
                />
                <div className="flex flex-wrap gap-1.5 mt-2">
                  {CREATE_IDEAS.map((idea, idx) => (
                    <button
                      key={idx}
                      type="button"
                      onClick={() => setEmailTopic(idea)}
                      className="px-2.5 py-1 rounded-full bg-slate-100 hover:bg-blue-50 text-slate-600 hover:text-blue-700 text-[11px] font-medium transition-colors cursor-pointer text-left"
                    >
                      + {idea.slice(0, 48)}...
                    </button>
                  ))}
                </div>
              </div>
            </>
          ) : (
            <>
              {/* Current Template Summary */}
              <div className="p-3.5 rounded-xl bg-slate-50/70 border border-slate-200/70 space-y-1">
                <div className="text-[10px] font-bold text-slate-400 uppercase tracking-wider">
                  Editing Template
                </div>
                <div className="text-xs font-bold text-slate-900">{existingTemplate?.name}</div>
                <div className="text-xs text-slate-500 truncate">
                  Subject: {existingTemplate?.subject || '(No subject)'}
                </div>
              </div>

              {/* Requested Edits */}
              <div>
                <label className="block text-[11px] font-bold text-slate-500 uppercase tracking-wider mb-1.5">
                  What would you like to change? <span className="text-rose-500">*</span>
                </label>
                <textarea
                  rows={4}
                  value={editInstruction}
                  onChange={(e) => setEditInstruction(e.target.value)}
                  placeholder="e.g. Make it shorter, add a stronger call-to-action for a 15-minute call, or adjust tone to be warmer."
                  className="w-full rounded-xl border border-slate-200/80 bg-slate-50/60 focus:bg-white p-3.5 text-xs sm:text-sm text-slate-900 outline-none focus:border-blue-400 focus:ring-2 focus:ring-blue-500/15"
                />
                <div className="flex flex-wrap gap-1.5 mt-2">
                  {EDIT_SUGGESTIONS.map((sug, idx) => (
                    <button
                      key={idx}
                      type="button"
                      onClick={() => setEditInstruction(sug)}
                      className="px-2.5 py-1 rounded-full bg-slate-100 hover:bg-blue-50 text-slate-600 hover:text-blue-700 text-[11px] font-medium transition-colors cursor-pointer"
                    >
                      + {sug}
                    </button>
                  ))}
                </div>
              </div>
            </>
          )}

          {/* Professional Strict OptiAI Guide */}
          <div className="rounded-2xl border border-slate-200/80 bg-slate-50/70 p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <ShieldCheck className="w-4 h-4 text-blue-600 shrink-0" />
                <span className="text-xs font-bold text-slate-900">
                  {mode === 'create' ? 'Strict Email Writing Guide' : 'Strict Template Editing Guide'}
                </span>
              </div>
              <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-blue-50 text-blue-700 border border-blue-200/80">
                50–120 Words · Corporate Standard
              </span>
            </div>

            {mode === 'create' ? (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-[11px]">
                <div className="space-y-1.5">
                  <div className="font-bold text-emerald-700 flex items-center gap-1">
                    <CheckCircle2 className="w-3.5 h-3.5 shrink-0" /> Required Input Rules
                  </div>
                  <ul className="space-y-1 text-slate-600 leading-relaxed">
                    <li>• State <strong>Target Audience</strong> + <strong>Offer</strong> + <strong>1 clear CTA</strong>.</li>
                    <li>• Sender Name &amp; Company are pulled from your DB profile.</li>
                    <li>• Output follows Subject + Greeting + 1–2 short paragraphs.</li>
                  </ul>
                </div>
                <div className="space-y-1.5">
                  <div className="font-bold text-rose-700 flex items-center gap-1">
                    <Ban className="w-3.5 h-3.5 shrink-0" /> Strictly Avoid
                  </div>
                  <ul className="space-y-1 text-slate-600 leading-relaxed">
                    <li>• No misleading subjects (e.g. &ldquo;Re:&rdquo;, &ldquo;Urgent&rdquo;) or ALL CAPS.</li>
                    <li>• No unverified stats, guarantees, or spammy links.</li>
                    <li>• Review placeholders &amp; include opt-out before sending.</li>
                  </ul>
                </div>
              </div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-[11px]">
                <div className="space-y-1.5">
                  <div className="font-bold text-emerald-700 flex items-center gap-1">
                    <CheckCircle2 className="w-3.5 h-3.5 shrink-0" /> Editing Rules
                  </div>
                  <ul className="space-y-1 text-slate-600 leading-relaxed">
                    <li>• Specify exact change: <strong>Tone</strong>, <strong>Length</strong>, <strong>Subject</strong>, or <strong>CTA</strong>.</li>
                    <li>• Merge tags (e.g. <code>{'{{business_name}}'}</code>) remain preserved.</li>
                    <li>• Automatically increments and saves template version.</li>
                  </ul>
                </div>
                <div className="space-y-1.5">
                  <div className="font-bold text-rose-700 flex items-center gap-1">
                    <Ban className="w-3.5 h-3.5 shrink-0" /> Strictly Avoid
                  </div>
                  <ul className="space-y-1 text-slate-600 leading-relaxed">
                    <li>• Avoid vague prompts like &ldquo;fix it&rdquo; without direction.</li>
                    <li>• Do not request fake urgency, clickbait, or false claims.</li>
                    <li>• Always preview variables before launching campaigns.</li>
                  </ul>
                </div>
              </div>
            )}
          </div>

          <CreditCostPreview
            cost={tplUnitCost}
            isFeatureInactive={!tplFeatureActive}
            unitLabel={`Email AI Template Generation (${tplUnitCost} ${tplUnitCost === 1 ? 'Credit' : 'Credits'} / generation)`}
          />

          {/* Footer Buttons */}
          <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-100">
            <button
              type="button"
              onClick={onClose}
              disabled={isSubmitting}
              className="px-4 py-2 rounded-full text-xs font-semibold bg-slate-50/80 text-slate-700 hover:text-slate-900 border border-slate-200/80 hover:bg-slate-100 transition-all cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={isSubmitting || !hasTemplateCredits}
              className="inline-flex items-center gap-1.5 px-5 py-2 rounded-full bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold shadow-sm transition-all cursor-pointer active:scale-[0.98] disabled:opacity-50 disabled:cursor-not-allowed"
            >
              {isSubmitting ? (
                <>
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  <span>{mode === 'create' ? 'Generating Template...' : 'Updating Template...'}</span>

                </>
              ) : (
                <>
                  {mode === 'create' ? <Sparkles className="w-3.5 h-3.5" /> : <Wand2 className="w-3.5 h-3.5" />}
                  <span>{mode === 'create' ? 'Generate & Save Template' : 'Apply Changes via OptiAI'}</span>
                </>
              )}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
