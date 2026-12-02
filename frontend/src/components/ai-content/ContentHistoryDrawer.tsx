'use client';

import React, { useState } from 'react';
import {
  X,
  History,
  Bookmark,
  Trash2,
  ArrowUpRight,
  Copy,
  Check,
  Sparkles,
  Plus,
} from 'lucide-react';
import { toast } from 'sonner';
import { CONTENT_TYPE_OPTIONS } from './constants';
import type { ContentHistoryItem, SavedTemplate } from './types';

interface ContentHistoryDrawerProps {
  isOpen: boolean;
  initialTab: 'history' | 'templates';
  onClose: () => void;
  history: ContentHistoryItem[];
  templates: SavedTemplate[];
  onLoadHistory: (item: ContentHistoryItem) => void;
  onDeleteHistory: (id: string) => void;
  onClearHistory: () => void;
  onLoadTemplate: (tpl: SavedTemplate) => void;
  onDeleteTemplate: (id: string) => void;
  onSaveCurrentAsTemplate: (name: string) => void;
  canSaveCurrent: boolean;
}

export default function ContentHistoryDrawer({
  isOpen,
  initialTab,
  onClose,
  history,
  templates,
  onLoadHistory,
  onDeleteHistory,
  onClearHistory,
  onLoadTemplate,
  onDeleteTemplate,
  onSaveCurrentAsTemplate,
  canSaveCurrent,
}: ContentHistoryDrawerProps) {
  const [tabOverride, setTabOverride] = useState<'history' | 'templates' | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [templateName, setTemplateName] = useState('');

  const activeTab = tabOverride ?? initialTab;
  const setActiveTab = (next: 'history' | 'templates') => setTabOverride(next);

  const handleClose = () => {
    setTabOverride(null);
    onClose();
  };

  if (!isOpen) return null;

  const getTypeLabel = (type: string) =>
    CONTENT_TYPE_OPTIONS.find((o) => o.value === type)?.label || type;

  const handleCopyText = async (id: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      toast.success('Copied to clipboard');
      setTimeout(() => setCopiedId(null), 1800);
    } catch {
      toast.error('Failed to copy');
    }
  };

  const handleSaveTemplateSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!templateName.trim()) {
      toast.error('Enter a template name');
      return;
    }
    onSaveCurrentAsTemplate(templateName.trim());
    setTemplateName('');
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/40 backdrop-blur-xs animate-in fade-in duration-200"
      onClick={handleClose}
    >
      <div
        className="bg-white rounded-2xl border border-slate-200 shadow-2xl w-full max-w-2xl max-h-[85vh] overflow-hidden flex flex-col animate-in zoom-in-95 duration-200"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-6 py-4 border-b border-slate-100 bg-slate-50/60 flex items-center justify-between gap-4">
          <div className="flex items-center gap-2 p-1 bg-slate-100 rounded-xl border border-slate-200/70">
            <button
              type="button"
              onClick={() => setActiveTab('history')}
              className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                activeTab === 'history'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-500 hover:text-slate-800'
              }`}
            >
              <History className="w-3.5 h-3.5 text-blue-600" />
              <span>Content History ({history.length})</span>
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('templates')}
              className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                activeTab === 'templates'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-500 hover:text-slate-800'
              }`}
            >
              <Bookmark className="w-3.5 h-3.5 text-amber-500" />
              <span>Saved Templates ({templates.length})</span>
            </button>
          </div>

          <button
            type="button"
            onClick={handleClose}
            className="p-2 text-slate-400 hover:text-slate-700 hover:bg-slate-100 rounded-xl transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="p-6 overflow-y-auto flex-1 space-y-4">
          {activeTab === 'history' ? (
            history.length === 0 ? (
              <div className="py-12 text-center border border-dashed border-slate-200 rounded-2xl bg-slate-50/40">
                <History className="w-10 h-10 text-slate-300 mx-auto mb-3" />
                <p className="text-sm font-bold text-slate-800">No generation history yet</p>
                <p className="text-xs text-slate-500 mt-1">
                  Generated content will be saved here automatically for quick reuse.
                </p>
              </div>
            ) : (
              <>
                <div className="flex items-center justify-between">
                  <p className="text-xs text-slate-500">
                    Click any item to restore its parameters and variations.
                  </p>
                  <button
                    type="button"
                    onClick={onClearHistory}
                    className="text-xs font-semibold text-rose-600 hover:text-rose-700 cursor-pointer"
                  >
                    Clear All
                  </button>
                </div>

                <div className="space-y-3">
                  {history.map((item) => {
                    const previewText = item.variations[0]?.content || '';
                    return (
                      <div
                        key={item.id}
                        className="p-4 rounded-xl border border-slate-200/80 bg-white hover:border-blue-300 hover:shadow-xs transition-all space-y-2.5"
                      >
                        <div className="flex items-start justify-between gap-3">
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-blue-50 text-blue-700 border border-blue-200/70">
                                {getTypeLabel(item.contentType)}
                              </span>
                              <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-slate-100 text-slate-600 capitalize">
                                {item.tone}
                              </span>
                              <span className="text-[11px] text-slate-400">{item.createdAt}</span>
                            </div>
                            <h4 className="text-xs font-bold text-slate-900 mt-1.5 line-clamp-1">
                              {item.topic}
                            </h4>
                          </div>

                          <div className="flex items-center gap-1 shrink-0">
                            <button
                              type="button"
                              onClick={() => handleCopyText(item.id, previewText)}
                              className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition-colors cursor-pointer"
                              title="Copy output"
                            >
                              {copiedId === item.id ? (
                                <Check className="w-3.5 h-3.5 text-emerald-600" />
                              ) : (
                                <Copy className="w-3.5 h-3.5" />
                              )}
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                onLoadHistory(item);
                                onClose();
                              }}
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-blue-50 hover:bg-blue-100 text-blue-700 text-xs font-semibold transition-colors cursor-pointer"
                            >
                              <span>Load</span>
                              <ArrowUpRight className="w-3 h-3" />
                            </button>
                            <button
                              type="button"
                              onClick={() => onDeleteHistory(item.id)}
                              className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 transition-colors cursor-pointer"
                              title="Delete"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>

                        {previewText && (
                          <p className="text-xs text-slate-600 line-clamp-2 bg-slate-50/80 p-2.5 rounded-lg border border-slate-100">
                            {previewText}
                          </p>
                        )}
                      </div>
                    );
                  })}
                </div>
              </>
            )
          ) : (
            <div className="space-y-4">
              {canSaveCurrent && (
                <form
                  onSubmit={handleSaveTemplateSubmit}
                  className="p-3.5 rounded-xl bg-blue-50/50 border border-blue-200/70 flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5"
                >
                  <input
                    type="text"
                    value={templateName}
                    onChange={(e) => setTemplateName(e.target.value)}
                    placeholder="Save current configuration as template..."
                    className="flex-1 h-9 px-3 bg-white border border-slate-200 rounded-lg text-xs text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-500"
                  />
                  <button
                    type="submit"
                    className="inline-flex items-center justify-center gap-1.5 px-3.5 h-9 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold transition-colors cursor-pointer shrink-0"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>Save Template</span>
                  </button>
                </form>
              )}

              <div className="space-y-2.5">
                {templates.map((tpl) => (
                  <div
                    key={tpl.id}
                    className="p-4 rounded-xl border border-slate-200/80 bg-white hover:border-blue-300 hover:shadow-xs transition-all flex items-start justify-between gap-3"
                  >
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="inline-flex items-center gap-1 text-xs font-bold text-slate-900">
                          <Sparkles className="w-3.5 h-3.5 text-blue-600 shrink-0" />
                          {tpl.name}
                        </span>
                        <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-blue-50 text-blue-700 border border-blue-200/70">
                          {getTypeLabel(tpl.contentType)}
                        </span>
                        <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-slate-100 text-slate-600 capitalize">
                          {tpl.tone}
                        </span>
                      </div>
                      <p className="text-xs text-slate-600 line-clamp-2">{tpl.topic}</p>
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => {
                          onLoadTemplate(tpl);
                          onClose();
                        }}
                        className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold transition-colors cursor-pointer"
                      >
                        <span>Use</span>
                        <ArrowUpRight className="w-3 h-3" />
                      </button>
                      {!tpl.id.startsWith('tpl-') && (
                        <button
                          type="button"
                          onClick={() => onDeleteTemplate(tpl.id)}
                          className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 transition-colors cursor-pointer"
                          title="Delete template"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
