'use client';

import React, { useState, useMemo } from 'react';
import {
  Copy,
  Check,
  RefreshCw,
  Bookmark,
  Download,
  Pencil,
  Eye,
  SlidersHorizontal,
  Sparkles,
  FileText,
  AlertCircle,
  Trash2,
  Plus,
  Clock,
} from 'lucide-react';
import { toast } from 'sonner';
import { Skeleton } from '@/src/components/common/Skeleton';
import type { ContentVariation } from './types';

interface ContentOutputPanelProps {
  variations: ContentVariation[];
  activeIndex: number;
  onSelectVariation: (index: number) => void;
  onUpdateContent: (index: number, nextContent: string) => void;
  onRegenerate: () => void;
  onAddVariation: () => void;
  onOpenModify: () => void;
  onSaveTemplate: () => void;
  onClear: () => void;
  isGenerating: boolean;
  isModifying: boolean;
  error: string | null;
}

function renderFormattedInline(text: string): React.ReactNode[] {
  const parts = text.split(/(\*\*[^*]+\*\*)/g);
  return parts.map((part, idx) => {
    if (part.startsWith('**') && part.endsWith('**') && part.length > 4) {
      return (
        <strong key={idx} className="font-bold text-slate-900">
          {part.slice(2, -2)}
        </strong>
      );
    }
    return <React.Fragment key={idx}>{part}</React.Fragment>;
  });
}

function RichContentPreview({ content }: { content: string }) {
  const lines = content.split('\n');
  return (
    <div className="space-y-2.5 text-[13.5px] leading-relaxed text-slate-800 font-sans selection:bg-blue-100">
      {lines.map((rawLine, idx) => {
        const line = rawLine.trim();
        if (!line) {
          return <div key={idx} className="h-1.5" />;
        }
        if (line.startsWith('### ')) {
          return (
            <h4 key={idx} className="text-sm font-bold text-slate-900 pt-1">
              {renderFormattedInline(line.slice(4))}
            </h4>
          );
        }
        if (line.startsWith('## ')) {
          return (
            <h3 key={idx} className="text-[15px] font-bold text-slate-900 pt-1.5">
              {renderFormattedInline(line.slice(3))}
            </h3>
          );
        }
        if (line.startsWith('# ')) {
          return (
            <h2 key={idx} className="text-base font-extrabold text-slate-900 pt-1">
              {renderFormattedInline(line.slice(2))}
            </h2>
          );
        }
        if (line.startsWith('- ') || line.startsWith('* ') || line.startsWith('• ')) {
          return (
            <div key={idx} className="flex items-start gap-2 pl-1">
              <span className="w-1.5 h-1.5 rounded-full bg-blue-600 mt-2 shrink-0" />
              <p className="flex-1">{renderFormattedInline(line.slice(2))}</p>
            </div>
          );
        }
        return <p key={idx}>{renderFormattedInline(rawLine)}</p>;
      })}
    </div>
  );
}

export default function ContentOutputPanel({
  variations,
  activeIndex,
  onSelectVariation,
  onUpdateContent,
  onRegenerate,
  onAddVariation,
  onOpenModify,
  onSaveTemplate,
  onClear,
  isGenerating,
  isModifying,
  error,
}: ContentOutputPanelProps) {
  const [copied, setCopied] = useState(false);
  const [editingVariationId, setEditingVariationId] = useState<string | null>(null);

  const activeVariation = variations[activeIndex] || null;
  const activeContent = activeVariation?.content || '';
  const isEditing = Boolean(activeVariation && editingVariationId === activeVariation.id);

  const stats = useMemo(() => {
    const trimmed = activeContent.trim();
    if (!trimmed) return { words: 0, chars: 0, readSeconds: 0 };
    const words = trimmed.split(/\s+/).filter(Boolean).length;
    const chars = trimmed.length;
    const readSeconds = Math.max(5, Math.round((words / 200) * 60));
    return { words, chars, readSeconds };
  }, [activeContent]);

  const handleCopy = async () => {
    if (!activeContent) return;
    try {
      await navigator.clipboard.writeText(activeContent);
      setCopied(true);
      toast.success('Copied to clipboard');
      setTimeout(() => setCopied(false), 2000);
    } catch {
      toast.error('Failed to copy to clipboard.');
    }
  };

  const handleExport = () => {
    if (!activeContent) return;
    const blob = new Blob([activeContent], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `ai-content-${activeVariation?.label.toLowerCase().replace(/\s+/g, '-') || 'draft'}.txt`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
    toast.success('Content exported as .txt');
  };

  const busy = isGenerating || isModifying;

  return (
    <div className="bg-white border border-slate-200/70 rounded-2xl shadow-[0_2px_16px_rgba(15,23,42,0.03)] overflow-hidden flex flex-col min-h-[640px] lg:h-[700px]">
      {/* Soft Blue Gradient Header matching Search Lead Summary Card */}
      <div className="px-6 py-4 bg-gradient-to-br from-blue-50/90 via-indigo-50/50 to-white border-b border-slate-100 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-2xl bg-white border border-blue-100 shadow-xs flex items-center justify-center text-blue-600 shrink-0">
            <FileText className="w-4.5 h-4.5" />
          </div>
          <div>
            <h2 className="text-[15px] font-bold text-slate-900 leading-tight">Generated Workspace</h2>
            <p className="text-xs text-slate-500 mt-0.5">
              {activeContent
                ? 'Review, edit inline, or refine variations with AI'
                : 'Your generated content variations will appear here'}
            </p>
          </div>
        </div>

        {/* Quick Action Icons matching Leads row-action icons */}
        {activeContent && !busy && (
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={handleCopy}
              title="Copy to clipboard"
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-xl bg-white text-slate-700 hover:text-slate-900 hover:bg-slate-50 border border-slate-200/80 shadow-2xs transition-colors cursor-pointer"
            >
              {copied ? (
                <>
                  <Check className="w-3.5 h-3.5 text-emerald-600" />
                  <span className="text-emerald-700">Copied</span>
                </>
              ) : (
                <>
                  <Copy className="w-3.5 h-3.5 text-slate-500" />
                  <span>Copy</span>
                </>
              )}
            </button>

            <button
              type="button"
              onClick={() =>
                setEditingVariationId(
                  isEditing ? null : activeVariation?.id || null
                )
              }
              title={isEditing ? 'Switch to formatted preview' : 'Edit content inline'}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-xl border transition-colors cursor-pointer ${
                isEditing
                  ? 'bg-blue-600 text-white border-blue-600 shadow-2xs'
                  : 'bg-white text-slate-700 hover:bg-slate-50 border-slate-200/80'
              }`}
            >
              {isEditing ? <Eye className="w-3.5 h-3.5" /> : <Pencil className="w-3.5 h-3.5 text-slate-500" />}
              <span>{isEditing ? 'Preview' : 'Edit'}</span>
            </button>

            <button
              type="button"
              onClick={onRegenerate}
              title="Regenerate active variation"
              className="p-2 rounded-xl bg-white text-slate-500 hover:text-blue-600 hover:bg-blue-50 border border-slate-200/80 transition-colors cursor-pointer"
            >
              <RefreshCw className="w-3.5 h-3.5" />
            </button>

            <button
              type="button"
              onClick={onSaveTemplate}
              title="Save configuration as template"
              className="p-2 rounded-xl bg-white text-slate-500 hover:text-amber-600 hover:bg-amber-50 border border-slate-200/80 transition-colors cursor-pointer"
            >
              <Bookmark className="w-3.5 h-3.5" />
            </button>

            <button
              type="button"
              onClick={handleExport}
              title="Export as .txt"
              className="p-2 rounded-xl bg-white text-slate-500 hover:text-emerald-600 hover:bg-emerald-50 border border-slate-200/80 transition-colors cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
            </button>

            <button
              type="button"
              onClick={onClear}
              title="Clear workspace"
              className="p-2 rounded-xl bg-white text-slate-400 hover:text-rose-600 hover:bg-rose-50 border border-slate-200/80 transition-colors cursor-pointer"
            >
              <Trash2 className="w-3.5 h-3.5" />
            </button>
          </div>
        )}
      </div>

      {/* Variations Tabs + Status Badges */}
      {variations.length > 0 && !busy && (
        <div className="px-6 py-3 border-b border-slate-100 bg-slate-50/50 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-1.5 flex-wrap">
            {variations.map((variation, idx) => {
              const active = idx === activeIndex;
              return (
                <button
                  key={variation.id}
                  type="button"
                  onClick={() => onSelectVariation(idx)}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-semibold border transition-all cursor-pointer ${
                    active
                      ? 'bg-blue-600 text-white border-blue-600 shadow-xs'
                      : 'bg-white text-slate-600 border-slate-200/80 hover:bg-slate-100 hover:text-slate-900'
                  }`}
                >
                  <span>{variation.label}</span>
                  {variation.isEdited && (
                    <span
                      className={`w-1.5 h-1.5 rounded-full ${
                        active ? 'bg-amber-300' : 'bg-amber-500'
                      }`}
                      title="Edited"
                    />
                  )}
                </button>
              );
            })}

            {variations.length < 3 && (
              <button
                type="button"
                onClick={onAddVariation}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-full text-xs font-semibold text-blue-600 bg-blue-50/80 hover:bg-blue-100/80 border border-blue-200/70 transition-colors cursor-pointer"
                title="Generate another variation"
              >
                <Plus className="w-3 h-3" />
                <span>Add Variation</span>
              </button>
            )}
          </div>

          {/* Word / Character / Read Time Badges (matching Leads status pills) */}
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-bold border bg-emerald-50 text-slate-800 border-emerald-200">
              <span className="w-1.5 h-1.5 rounded-full bg-emerald-600" />
              {stats.words} words
            </span>
            <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-bold border bg-slate-100 text-slate-700 border-slate-200">
              {stats.chars} chars
            </span>
            <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-bold border bg-blue-50 text-blue-700 border-blue-200">
              <Clock className="w-3 h-3" />
              {stats.readSeconds}s read
            </span>
          </div>
        </div>
      )}

      {/* Workspace Body */}
      <div className="flex-1 p-6 flex flex-col overflow-y-auto">
        {/* Loading State matching Leads & Search Lead */}
        {busy && (
          <div className="flex-1 flex flex-col items-center justify-center py-16 text-center animate-in fade-in duration-200">
            <div className="w-9 h-9 border-3 border-blue-500 border-t-transparent rounded-full animate-spin mb-4" />
            <h3 className="text-sm font-bold text-slate-900">
              {isModifying ? 'Refining your content...' : 'Generating AI content...'}
            </h3>
            <p className="text-xs text-slate-500 mt-1 max-w-sm">
              Crafting tailored copy based on your audience, tone, and format parameters.
            </p>
            <div className="w-full max-w-md mt-6 space-y-2.5">
              <Skeleton className="h-3.5 w-4/5 mx-auto bg-slate-100 rounded-full" />
              <Skeleton className="h-3.5 w-full mx-auto bg-slate-100 rounded-full" />
              <Skeleton className="h-3.5 w-11/12 mx-auto bg-slate-100 rounded-full" />
              <Skeleton className="h-3.5 w-2/3 mx-auto bg-slate-100 rounded-full" />
            </div>
          </div>
        )}

        {/* Error State */}
        {!busy && error && (
          <div className="flex-1 flex flex-col items-center justify-center py-14 px-6 bg-rose-50/50 border border-rose-200 rounded-2xl text-center">
            <AlertCircle className="w-10 h-10 text-rose-500 mb-3" />
            <h3 className="text-base font-bold text-slate-900">Unable to generate content</h3>
            <p className="text-xs text-rose-700 mt-1 max-w-md leading-relaxed">{error}</p>
            <button
              type="button"
              onClick={onRegenerate}
              className="mt-4 inline-flex items-center gap-1.5 px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-xl text-xs font-bold transition-colors cursor-pointer"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              <span>Try Again</span>
            </button>
          </div>
        )}

        {/* Empty State */}
        {!busy && !error && !activeContent && (
          <div className="flex-1 flex flex-col items-center justify-center py-16 px-6 text-center border border-dashed border-slate-200 rounded-2xl bg-slate-50/40">
            <div className="w-14 h-14 rounded-2xl bg-white border border-slate-200/80 shadow-2xs flex items-center justify-center text-blue-600 mb-4">
              <Sparkles className="w-7 h-7" />
            </div>
            <h3 className="text-base font-bold text-slate-800">Ready to Create</h3>
            <p className="text-xs text-slate-500 max-w-sm mt-1.5 leading-relaxed">
              Select a content type, describe your topic and audience on the left, and click{' '}
              <span className="font-semibold text-slate-700">Generate Content</span>.
            </p>
            <div className="mt-5 flex flex-wrap items-center justify-center gap-2 text-[11px] font-semibold text-slate-600">
              <span className="px-3 py-1 rounded-full bg-white border border-slate-200/80">Cold Emails</span>
              <span className="px-3 py-1 rounded-full bg-white border border-slate-200/80">LinkedIn Posts</span>
              <span className="px-3 py-1 rounded-full bg-white border border-slate-200/80">Ad Copy</span>
              <span className="px-3 py-1 rounded-full bg-white border border-slate-200/80">Blog Outlines</span>
            </div>
          </div>
        )}

        {/* Active Content Preview / Inline Editor */}
        {!busy && !error && activeContent && (
          <div className="flex-1 flex flex-col justify-between gap-4 animate-in fade-in duration-200">
            {isEditing ? (
              <div className="flex-1 flex flex-col space-y-2">
                <div className="flex items-center justify-between text-xs text-slate-500">
                  <span className="font-semibold text-blue-600">Inline Editor Active</span>
                  <span>Changes update word &amp; character counts live</span>
                </div>
                <textarea
                  value={activeContent}
                  onChange={(e) => onUpdateContent(activeIndex, e.target.value)}
                  className="w-full flex-1 min-h-[380px] p-5 bg-[#FCFCFA] border border-blue-400 rounded-xl text-[13.5px] leading-relaxed text-slate-900 font-sans focus:outline-none focus:ring-2 focus:ring-blue-600/20 resize-y"
                />
              </div>
            ) : (
              <div className="bg-[#FCFCFA] border border-[#E7E5E4] rounded-xl p-5 sm:p-6 shadow-2xs flex-1">
                <RichContentPreview content={activeContent} />
              </div>
            )}

            {/* Bottom Action Bar */}
            <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-100">
              <div className="flex items-center gap-2 text-xs text-slate-500">
                <span>
                  {activeVariation?.isEdited ? 'Edited draft' : 'AI generated'} • {activeVariation?.createdAt}
                </span>
              </div>

              <button
                type="button"
                onClick={onOpenModify}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-full bg-emerald-600 hover:bg-emerald-700 text-white shadow-sm shadow-emerald-600/20 transition-all active:scale-[0.98] cursor-pointer"
              >
                <SlidersHorizontal className="w-3.5 h-3.5" />
                <span>Refine with AI</span>
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
