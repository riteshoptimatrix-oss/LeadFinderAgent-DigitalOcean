'use client';

import React, { useState, useCallback } from 'react';
import { History, Bookmark, Sparkles } from 'lucide-react';
import { toast } from 'sonner';
import api from '@/src/lib/axios';
import { PageHeader } from '@/src/components/common/PageHeader';
import ChatPanel from '@/src/components/ai-content/ChatPanel';
import ContentOutputPanel from '@/src/components/ai-content/ContentOutputPanel';
import ContentHistoryDrawer from '@/src/components/ai-content/ContentHistoryDrawer';
import ModifyModal from '@/src/components/ai-content/ModifyModal';
import { useCredits } from '@/src/hooks/useCredits';
import { useCreditPricing } from '@/src/hooks/useCreditPricing';
import CreditCostPreview from '@/src/components/credits/CreditCostPreview';
import { DEFAULT_TEMPLATES } from '@/src/components/ai-content/constants';
import type {
  ChatMessage,
  ContentVariation,
  ContentHistoryItem,
  SavedTemplate,
} from '@/src/components/ai-content/types';

const HISTORY_STORAGE_KEY = 'optimatrix_ai_content_history_v1';
const TEMPLATES_STORAGE_KEY = 'optimatrix_ai_content_templates_v1';

interface ContentJobResult {
  success: boolean;
  response?: string | null;
  error?: string | null;
}

async function runContentJob(
  endpoint: string,
  payload: Record<string, unknown>,
  maxWaitMs = 150000
): Promise<ContentJobResult> {
  const startRes = await api.post<{ job_id: string; status: string }>(endpoint, payload, {
    timeout: 30000,
  });
  const jobId = startRes.data?.job_id;
  if (!jobId) {
    throw new Error('Failed to start AI content job.');
  }

  const deadline = Date.now() + maxWaitMs;
  let consecutiveErrors = 0;
  let lastPollErr: unknown = null;

  while (Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 500));
    try {
      const statusRes = await api.get<{
        job_id: string;
        status: string;
        success?: boolean | null;
        response?: string | null;
        error?: string | null;
      }>(`/ai-content/jobs/${jobId}`, { timeout: 25000 });

      consecutiveErrors = 0;
      const job = statusRes.data;
      if (job.status === 'completed' || job.status === 'failed') {
        return {
          success: Boolean(job.success),
          response: job.response,
          error: job.error,
        };
      }
    } catch (pollErr: any) {
      const httpStatus = pollErr?.response?.status;
      // 404 means the job expired or does not exist; fail immediately
      if (httpStatus === 404) {
        throw pollErr;
      }
      consecutiveErrors += 1;
      lastPollErr = pollErr;
      if (consecutiveErrors >= 4) {
        throw lastPollErr;
      }
    }
  }

  return {
    success: false,
    response: null,
    error: 'OptiAI timed out while generating content. Please try again.',
  };
}

function extractApiError(err: unknown, fallback: string): string {
  const errorObj = err as {
    response?: { data?: { detail?: string; error?: string } };
    message?: string;
  };
  return (
    errorObj?.response?.data?.detail ||
    errorObj?.response?.data?.error ||
    errorObj?.message ||
    fallback
  );
}

export default function AIContentGeneratorPage() {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [lastQuery, setLastQuery] = useState<string>('');
  const [variations, setVariations] = useState<ContentVariation[]>([]);
  const [activeVariationIdx, setActiveVariationIdx] = useState<number>(0);
  const [isGenerating, setIsGenerating] = useState<boolean>(false);
  const [isModifying, setIsModifying] = useState<boolean>(false);
  const { hasEnoughCredits, refreshCredits } = useCredits();
  const { getUnitCost, isFeatureActive } = useCreditPricing();
  const aiUnitCost = getUnitCost('ai_content_generation');
  const aiFeatureActive = isFeatureActive('ai_content_generation');
  const hasAiCredits = aiFeatureActive && hasEnoughCredits(aiUnitCost);
  const [error, setError] = useState<string | null>(null);

  const [isModifyModalOpen, setIsModifyModalOpen] = useState<boolean>(false);
  const [drawerOpen, setDrawerOpen] = useState<boolean>(false);
  const [drawerTab, setDrawerTab] = useState<'history' | 'templates'>('history');

  const [history, setHistory] = useState<ContentHistoryItem[]>(() => {
    if (typeof window === 'undefined') return [];
    try {
      const saved = localStorage.getItem(HISTORY_STORAGE_KEY);
      const parsed = saved ? JSON.parse(saved) : null;
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  });

  const [templates, setTemplates] = useState<SavedTemplate[]>(() => {
    if (typeof window === 'undefined') return DEFAULT_TEMPLATES;
    try {
      const saved = localStorage.getItem(TEMPLATES_STORAGE_KEY);
      const parsed = saved ? JSON.parse(saved) : null;
      return Array.isArray(parsed) && parsed.length > 0 ? parsed : DEFAULT_TEMPLATES;
    } catch {
      return DEFAULT_TEMPLATES;
    }
  });

  const [generationsUsed, setGenerationsUsed] = useState<number>(0);

  const persistHistory = useCallback((next: ContentHistoryItem[]) => {
    setHistory(next);
    try {
      localStorage.setItem(HISTORY_STORAGE_KEY, JSON.stringify(next.slice(0, 25)));
    } catch {
      // Ignore storage write errors
    }
  }, []);

  const persistTemplates = useCallback((next: SavedTemplate[]) => {
    setTemplates(next);
    try {
      localStorage.setItem(TEMPLATES_STORAGE_KEY, JSON.stringify(next));
    } catch {
      // Ignore storage write errors
    }
  }, []);

  const handleGenerate = async (query: string) => {
    if (!hasAiCredits) {
      toast.error('Insufficient credits. AI Content Generation requires 5 credits.');
      return;
    }
    setIsGenerating(true);
    setError(null);
    setLastQuery(query);

    const now = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    setMessages((prev) => [
      ...prev,
      {
        id: `user-${Date.now()}`,
        sender: 'user',
        text: query,
        timestamp: now,
        type: 'generate',
      },
    ]);

    try {
      const jobResult = await runContentJob('/ai-content/generate-async', { user_query: query });

      if (jobResult.success && jobResult.response) {
        const generatedText = String(jobResult.response);
        const aiTime = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

        setMessages((prev) => [
          ...prev,
          {
            id: `ai-${Date.now()}`,
            sender: 'ai',
            text: generatedText,
            timestamp: aiTime,
            type: 'generate',
          },
        ]);

        const nextVariation: ContentVariation = {
          id: `var-1-${Date.now()}`,
          label: 'Variation 1',
          content: generatedText,
          createdAt: aiTime,
        };

        setVariations([nextVariation]);
        setActiveVariationIdx(0);
        setGenerationsUsed((c) => c + 1);

        const historyEntry: ContentHistoryItem = {
          id: `hist-${Date.now()}`,
          contentType: 'cold_email',
          topic: query,
          targetAudience: '',
          tone: 'professional',
          language: 'English (US)',
          length: 'medium',
          variations: [nextVariation],
          createdAt: aiTime,
        };
        persistHistory([historyEntry, ...history].slice(0, 25));

        toast.success('Content generated successfully!');
      } else {
        const errMsg = jobResult.error || 'Content generation failed. Please try again.';
        setError(errMsg);
        setMessages((prev) => [
          ...prev,
          {
            id: `ai-err-${Date.now()}`,
            sender: 'ai',
            text: `Error: ${errMsg}`,
            timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
            error: true,
          },
        ]);
        toast.error(errMsg);
      }
    } catch (err: unknown) {
      const errMsg = extractApiError(err, 'Network error or OptiAI automation failure.');
      setError(errMsg);
      setMessages((prev) => [
        ...prev,
        {
          id: `ai-err-${Date.now()}`,
          sender: 'ai',
          text: `Error: ${errMsg}`,
          timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
          error: true,
        },
      ]);
      toast.error(errMsg);
    } finally {
      setIsGenerating(false);
      refreshCredits();
    }
  };

  const handleRegenerateActive = async () => {
    if (!lastQuery.trim()) {
      toast.error('Send a prompt in the Chat Panel first.');
      return;
    }
    setError(null);
    if (!hasAiCredits) {
      toast.error('Insufficient credits. AI Content Generation requires 5 credits.');
      return;
    }
    setIsGenerating(true);

    try {
      const jobResult = await runContentJob('/ai-content/generate-async', {
        user_query: `${lastQuery}\n\nProvide a fresh, alternative version.`,
      });
      if (jobResult.success && jobResult.response) {
        const regenerated = String(jobResult.response);
        const timestamp = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
        setVariations((prev) =>
          prev.map((item, idx) =>
            idx === activeVariationIdx
              ? { ...item, content: regenerated, isEdited: false, createdAt: timestamp }
              : item
          )
        );
        setGenerationsUsed((c) => c + 1);
        toast.success('Variation regenerated!');
      } else {
        const errMsg = jobResult.error || 'Failed to regenerate content.';
        setError(errMsg);
        toast.error(errMsg);
      }
    } catch (err: unknown) {
      const errMsg = extractApiError(err, 'Failed to regenerate content.');
      setError(errMsg);
      toast.error(errMsg);
    } finally {
      setIsGenerating(false);
      refreshCredits();
    }
  };

  const handleAddVariation = async () => {
    if (!lastQuery.trim() || variations.length >= 3) return;
    if (!hasAiCredits) {
      toast.error('Insufficient credits. AI Content Generation requires 5 credits.');
      return;
    }
    setIsGenerating(true);
    setError(null);

    try {
      const nextNum = variations.length + 1;
      const jobResult = await runContentJob('/ai-content/generate-async', {
        user_query: `${lastQuery}\n\nCreate Variation #${nextNum} with a distinct hook and angle.`,
      });
      if (jobResult.success && jobResult.response) {
        const text = String(jobResult.response);
        const timestamp = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
        const nextVariations: ContentVariation[] = [
          ...variations,
          {
            id: `var-${nextNum}-${Date.now()}`,
            label: `Variation ${nextNum}`,
            content: text,
            createdAt: timestamp,
          },
        ];
        setVariations(nextVariations);
        setActiveVariationIdx(nextVariations.length - 1);
        setGenerationsUsed((c) => c + 1);
        toast.success(`Added Variation ${nextNum}`);
      } else {
        toast.error(jobResult.error || 'Could not generate additional variation.');
      }
    } catch (err: unknown) {
      toast.error(extractApiError(err, 'Could not generate additional variation.'));
    } finally {
      setIsGenerating(false);
      refreshCredits();
    }
  };

  const handleModify = async (modificationQuery: string) => {
    const active = variations[activeVariationIdx];
    if (!active?.content) {
      toast.error('No existing content to modify. Please generate content first.');
      return;
    }

    setIsModifying(true);
    const now = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

    setMessages((prev) => [
      ...prev,
      {
        id: `user-mod-${Date.now()}`,
        sender: 'user',
        text: `Requested Change: ${modificationQuery}`,
        timestamp: now,
        type: 'modify',
      },
    ]);

    try {
      const jobResult = await runContentJob('/ai-content/modify-async', {
        response: active.content,
        user_query: modificationQuery,
      });

      if (jobResult.success && jobResult.response) {
        const updatedText = String(jobResult.response);
        const aiTime = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

        setVariations((prev) =>
          prev.map((item, idx) =>
            idx === activeVariationIdx
              ? { ...item, content: updatedText, isEdited: false, createdAt: aiTime }
              : item
          )
        );

        setMessages((prev) => [
          ...prev,
          {
            id: `ai-mod-${Date.now()}`,
            sender: 'ai',
            text: updatedText,
            timestamp: aiTime,
            type: 'modify',
          },
        ]);
        toast.success('Content modified successfully!');
      } else {
        const errMsg = jobResult.error || 'Modification failed. Retained previous output.';
        toast.error(errMsg);
        throw new Error(errMsg);
      }
    } catch (err: unknown) {
      const errMsg = extractApiError(err, 'Modification request failed.');
      toast.error(errMsg);
      throw new Error(errMsg);
    } finally {
      setIsModifying(false);
    }
  };

  const handleUpdateInlineContent = (index: number, nextContent: string) => {
    setVariations((prev) =>
      prev.map((item, idx) =>
        idx === index ? { ...item, content: nextContent, isEdited: true } : item
      )
    );
  };

  const handleSaveTemplate = (customName?: string) => {
    if (!lastQuery.trim()) {
      toast.error('Generate content before saving as a template.');
      return;
    }
    const name = customName || `Prompt — ${lastQuery.trim().slice(0, 36)}`;
    const newTpl: SavedTemplate = {
      id: `user-tpl-${Date.now()}`,
      name,
      contentType: 'cold_email',
      topic: lastQuery.trim(),
      targetAudience: '',
      keyPoints: '',
      tone: 'professional',
      language: 'English (US)',
      length: 'medium',
      createdAt: new Date().toLocaleDateString(),
    };
    persistTemplates([newTpl, ...templates]);
    toast.success('Saved to templates');
  };

  const activeContent = variations[activeVariationIdx]?.content || '';

  return (
    <div className="w-full space-y-6 pb-12">
      <PageHeader
        breadcrumbs={[
          { label: 'AI & Automation', href: '#' },
          { label: 'AI Content Generator' },
        ]}
        title="AI Content Generator"
        description="Emails, LinkedIn posts, social captions, blogs & promos powered by Opti Matrix AI."
        action={
          <div className="flex items-center gap-2.5 shrink-0 flex-nowrap">
            <button
              type="button"
              onClick={() => {
                setDrawerTab('templates');
                setDrawerOpen(true);
              }}
              className="inline-flex items-center gap-2 px-4 py-2 text-[13.5px] font-semibold rounded-xl text-slate-700 bg-white border border-slate-200/80 hover:bg-slate-50/90 hover:text-slate-900 shadow-xs transition-all duration-200 cursor-pointer whitespace-nowrap shrink-0"
            >
              <Bookmark className="w-4 h-4 text-amber-500 shrink-0" />
              <span>Saved Templates</span>
            </button>

            <button
              type="button"
              onClick={() => {
                setDrawerTab('history');
                setDrawerOpen(true);
              }}
              className="inline-flex items-center gap-2 px-4 py-2 text-[13.5px] font-semibold rounded-xl text-slate-700 bg-white border border-slate-200/80 hover:bg-slate-50/90 hover:text-slate-900 shadow-xs transition-all duration-200 cursor-pointer whitespace-nowrap shrink-0"
            >
              <History className="w-4 h-4 text-slate-500 shrink-0" />
              <span>Content History</span>
            </button>
          </div>
        }
      />

      {/* Two-Panel Layout with ChatPanel on Left & Workspace on Right */}
      <CreditCostPreview
        cost={aiUnitCost}
        isFeatureInactive={!aiFeatureActive}
        unitLabel={`AI Content Generation (${aiUnitCost} ${aiUnitCost === 1 ? 'Credit' : 'Credits'} per chat / generation)`}
      />
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* LEFT PANEL — Chat / User Input Card */}
        <div className="lg:col-span-5">
          <ChatPanel
            messages={messages}
            onGenerate={handleGenerate}
            onRefine={async (instruction) => {
              try {
                await handleModify(instruction);
              } catch {
                // Error already toasted inside handleModify
              }
            }}
            hasContent={Boolean(activeContent)}
            isLoading={isGenerating || isModifying}
            onClearChat={() => {
              setMessages([]);
              setError(null);
              toast.info('Chat history cleared.');
            }}
          />
        </div>

        {/* RIGHT PANEL — Generated Output & Management */}
        <div className="lg:col-span-7">
          <ContentOutputPanel
            variations={variations}
            activeIndex={activeVariationIdx}
            onSelectVariation={setActiveVariationIdx}
            onUpdateContent={handleUpdateInlineContent}
            onRegenerate={handleRegenerateActive}
            onAddVariation={handleAddVariation}
            onOpenModify={() => setIsModifyModalOpen(true)}
            onSaveTemplate={() => handleSaveTemplate()}
            onClear={() => {
              setVariations([]);
              setActiveVariationIdx(0);
              setError(null);
              toast.info('Output cleared.');
            }}
            isGenerating={isGenerating}
            isModifying={isModifying}
            error={error}
          />
        </div>
      </div>

      {/* Modify Modal */}
      <ModifyModal
        isOpen={isModifyModalOpen}
        onClose={() => setIsModifyModalOpen(false)}
        onSubmit={handleModify}
        existingContent={activeContent}
        isModifying={isModifying}
      />

      {/* Content History & Saved Templates Modal */}
      <ContentHistoryDrawer
        isOpen={drawerOpen}
        initialTab={drawerTab}
        onClose={() => setDrawerOpen(false)}
        history={history}
        templates={templates}
        onLoadHistory={(item) => {
          setLastQuery(item.topic);
          setVariations(item.variations);
          setActiveVariationIdx(0);
          setError(null);
          toast.success('Loaded from history');
        }}
        onDeleteHistory={(id) => persistHistory(history.filter((h) => h.id !== id))}
        onClearHistory={() => {
          persistHistory([]);
          toast.info('Content history cleared');
        }}
        onLoadTemplate={(tpl) => {
          handleGenerate(tpl.topic);
        }}
        onDeleteTemplate={(id) => persistTemplates(templates.filter((t) => t.id !== id))}
        onSaveCurrentAsTemplate={(name) => handleSaveTemplate(name)}
        canSaveCurrent={Boolean(lastQuery.trim())}
      />
    </div>
  );
}
