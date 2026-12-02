'use client';

import React from 'react';
import {
  Users,
  Mail,
  Rocket,
  CheckCircle2,
  Clock,
  AlertCircle,
  ArrowRight,
  HelpCircle,
  RotateCcw,
} from 'lucide-react';
import { cn } from '@/src/lib/utils';

export type WorkflowTabId = 'leads' | 'templates' | 'campaigns';

type StepStatus = 'Completed' | 'In Progress' | 'Requires Attention' | 'Pending';

interface GuidedCampaignStepperProps {
  activeStep: WorkflowTabId | null;
  selectedLeadsCount: number;
  selectedTemplateId: string;
  hasActiveCampaign: boolean;
  hasActiveSender: boolean;
  onSelectStep: (step: WorkflowTabId) => void;
  onConfigureSender: () => void;
  onResetWorkflow?: () => void;
}

const STATUS_BADGE_STYLES: Record<StepStatus, string> = {
  Completed: 'bg-emerald-50 text-emerald-700 border-emerald-200/80',
  'In Progress': 'bg-blue-50 text-blue-700 border-blue-200/80',
  'Requires Attention': 'bg-amber-50 text-amber-700 border-amber-200/80',
  Pending: 'bg-slate-50 text-slate-500 border-slate-200/80',
};

export default function GuidedCampaignStepper({
  activeStep,
  selectedLeadsCount,
  selectedTemplateId,
  hasActiveCampaign,
  hasActiveSender,
  onSelectStep,
  onConfigureSender,
  onResetWorkflow,
}: GuidedCampaignStepperProps) {
  const isStep1Done = selectedLeadsCount > 0;
  const isStep2Done = isStep1Done && Boolean(selectedTemplateId);
  const isStep3Done = isStep2Done && hasActiveCampaign;
  const hasAnyProgress = isStep1Done || Boolean(selectedTemplateId) || hasActiveCampaign;

  const currentStepNumber =
    activeStep === 'leads' ? 1 :
    activeStep === 'templates' ? 2 :
    activeStep === 'campaigns' ? 3 :
    !isStep1Done ? 1 :
    !isStep2Done ? 2 : 3;

  const steps: Array<{
    id: WorkflowTabId;
    num: number;
    title: string;
    description: string;
    why: string;
    status: StepStatus;
    icon: React.ComponentType<{ className?: string }>;
    locked: boolean;
    lockHint?: string;
    ctaLabel: string;
    ctaTarget: WorkflowTabId;
  }> = [
    {
      id: 'leads',
      num: 1,
      title: 'Choose Recipients',
      description: isStep1Done
        ? `${selectedLeadsCount.toLocaleString()} business contact${selectedLeadsCount === 1 ? '' : 's'} selected for this campaign.`
        : 'Select the business contacts you want to email.',
      why: 'Selecting verified contacts ensures your message reaches relevant businesses and skips unsubscribed addresses.',
      status: activeStep === 'leads' ? 'In Progress' : isStep1Done ? 'Completed' : 'Pending',
      icon: Users,
      locked: false,
      ctaLabel:
        activeStep === 'leads' && isStep1Done
          ? 'Continue to Step 2'
          : isStep1Done
          ? 'Edit Recipients'
          : 'Get Started',
      ctaTarget: activeStep === 'leads' && isStep1Done ? 'templates' : 'leads',
    },
    {
      id: 'templates',
      num: 2,
      title: 'Prepare Your Message',
      description: isStep2Done
        ? 'Your email template is selected and ready for personalization.'
        : 'Pick an email template or write your outreach message.',
      why: 'Clear, personalized emails with an opt-out link improve replies and protect your sender reputation.',
      status:
        activeStep === 'templates'
          ? 'In Progress'
          : isStep2Done
          ? 'Completed'
          : !isStep1Done
          ? 'Pending'
          : 'Requires Attention',
      icon: Mail,
      locked: !isStep1Done,
      lockHint: 'Select at least 1 recipient in Step 1 to unlock this step.',
      ctaLabel:
        activeStep === 'templates' && isStep2Done
          ? 'Next Step: Review & Launch'
          : isStep2Done
          ? 'Change Message'
          : 'Choose Template',
      ctaTarget: activeStep === 'templates' && isStep2Done ? 'campaigns' : 'templates',
    },
    {
      id: 'campaigns',
      num: 3,
      title: 'Review & Launch',
      description: !hasActiveSender
        ? 'Connect an email sender before launching your campaign.'
        : isStep3Done
        ? 'Campaign configured and ready to send safely.'
        : 'Confirm your sender, sending limits, and start your campaign.',
      why: 'Safe daily limits and verified sender settings help keep your emails out of spam folders.',
      status:
        activeStep === 'campaigns'
          ? 'In Progress'
          : isStep3Done
          ? 'Completed'
          : !hasActiveSender && isStep2Done
          ? 'Requires Attention'
          : 'Pending',
      icon: Rocket,
      locked: !isStep2Done,
      lockHint: !isStep1Done
        ? 'Complete Steps 1 and 2 first.'
        : 'Choose an email template in Step 2 to unlock launch.',
      ctaLabel: isStep3Done ? 'Review Settings' : 'Review & Launch',
      ctaTarget: 'campaigns',
    },
  ];

  return (
    <section
      aria-label="Campaign setup steps"
      className="bg-white border border-slate-200/70 rounded-2xl p-5 shadow-[0_2px_16px_rgba(15,23,42,0.03)] space-y-4"
    >
      {/* Top Progress Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-3 border-b border-slate-100">
        <div>
          <div className="flex items-center gap-2">
            <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-blue-50 text-blue-700 border border-blue-200/80">
              Step {currentStepNumber} of 3
            </span>
            <h2 className="text-sm font-bold text-slate-900">Guided Campaign Setup</h2>
          </div>
          <p className="text-xs text-slate-500 mt-1">
            Follow these three simple steps to prepare and safely launch your email campaign.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 self-start sm:self-auto">
          {!hasActiveSender && (
            <button
              type="button"
              onClick={onConfigureSender}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-semibold bg-amber-50 hover:bg-amber-100 text-amber-800 border border-amber-200/80 transition-colors cursor-pointer"
            >
              <AlertCircle className="w-3.5 h-3.5 text-amber-600" />
              <span>Sender Setup Required</span>
            </button>
          )}
          {onResetWorkflow && hasAnyProgress && (
            <button
              type="button"
              onClick={onResetWorkflow}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-semibold bg-slate-50/80 hover:bg-slate-100 text-slate-700 hover:text-slate-900 border border-slate-200/80 transition-colors cursor-pointer"
              title="Clear selected recipients & template and restart from Step 1"
            >
              <RotateCcw className="w-3.5 h-3.5 text-slate-500" />
              <span>Reset Setup</span>
            </button>
          )}
        </div>
      </div>

      {/* 3-Step Cards */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-3.5">
        {steps.map((step) => {
          const Icon = step.icon;
          const isActive = activeStep === step.id;
          const isCompleted = step.status === 'Completed';

          return (
            <div
              key={step.id}
              className={cn(
                'rounded-2xl border p-4 flex flex-col justify-between gap-3 transition-all',
                isActive
                  ? 'border-blue-300 bg-blue-50/30 ring-2 ring-blue-500/10'
                  : isCompleted
                  ? 'border-emerald-200/80 bg-emerald-50/20'
                  : step.locked
                  ? 'border-slate-200/60 bg-slate-50/50 opacity-85'
                  : 'border-slate-200/80 bg-white'
              )}
            >
              <div className="space-y-2.5">
                {/* Step Number + Status Badge */}
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <div
                      className={cn(
                        'w-7 h-7 rounded-full flex items-center justify-center text-xs font-bold shrink-0',
                        isActive
                          ? 'bg-blue-600 text-white'
                          : isCompleted
                          ? 'bg-emerald-600 text-white'
                          : 'bg-slate-100 text-slate-700'
                      )}
                    >
                      {isCompleted && !isActive ? (
                        <CheckCircle2 className="w-4 h-4" />
                      ) : (
                        step.num
                      )}
                    </div>
                    <span className="text-[11px] font-bold text-slate-400 uppercase tracking-wider">
                      Step {step.num}
                    </span>
                  </div>

                  <span
                    className={cn(
                      'inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold border',
                      STATUS_BADGE_STYLES[step.status]
                    )}
                  >
                    {step.status === 'Completed' && <CheckCircle2 className="w-2.5 h-2.5" />}
                    {step.status === 'In Progress' && <Clock className="w-2.5 h-2.5" />}
                    {step.status === 'Requires Attention' && <AlertCircle className="w-2.5 h-2.5" />}
                    <span>{step.status}</span>
                  </span>
                </div>

                {/* Title + Description */}
                <div>
                  <div className="flex items-center gap-1.5">
                    <Icon className={cn('w-4 h-4 shrink-0', isActive ? 'text-blue-600' : 'text-slate-500')} />
                    <h3 className="text-sm font-bold text-slate-900">{step.title}</h3>
                  </div>
                  <p className="text-xs text-slate-600 mt-1 leading-relaxed">{step.description}</p>
                </div>

                {/* Contextual "Why this matters" Guidance */}
                <div className="flex items-start gap-1.5 text-[11px] text-slate-500 bg-slate-50/80 border border-slate-200/60 rounded-xl p-2.5">
                  <HelpCircle className="w-3.5 h-3.5 text-slate-400 shrink-0 mt-0.5" />
                  <span>{step.why}</span>
                </div>
              </div>

              {/* Action Button / Lock Hint */}
              <div className="pt-1">
                {step.locked ? (
                  <p className="text-[11px] font-medium text-slate-500 py-1.5">
                    {step.lockHint}
                  </p>
                ) : (
                  <button
                    type="button"
                    onClick={() => onSelectStep(step.ctaTarget)}
                    className={cn(
                      'w-full inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-full text-xs font-semibold transition-all cursor-pointer active:scale-[0.98]',
                      isActive && ((step.id === 'leads' && isStep1Done) || (step.id === 'templates' && isStep2Done))
                        ? 'bg-blue-600 hover:bg-blue-700 text-white shadow-xs'
                        : isActive
                        ? 'bg-blue-50 text-blue-700 border border-blue-200/80 hover:bg-blue-100/80'
                        : isCompleted
                        ? 'bg-white hover:bg-slate-50 text-slate-700 border border-slate-200/80'
                        : 'bg-blue-600 hover:bg-blue-700 text-white shadow-xs'
                    )}
                  >
                    <span>{step.ctaLabel}</span>
                    <ArrowRight className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
}
