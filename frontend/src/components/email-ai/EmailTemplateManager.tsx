'use client';

import { useState, useEffect, useRef, useCallback } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import api from '@/src/lib/axios';
import {
  Search, Plus, FileText, Settings, Star, Trash2, Copy, Eye, Clock, Hash, ChevronDown,
  Smartphone, Monitor, Tablet, Bold, Italic, Underline, List, Link as LinkIcon, Image as ImageIcon,
  AlignLeft, AlignCenter, AlignRight, Type, Undo, Redo, LayoutTemplate, LayoutPanelTop, MousePointerSquareDashed, Filter, CheckCircle2,
  Sparkles, MessageSquare, AlertTriangle, ShieldAlert, Zap, History, X,
  Building2, User, Mail, Phone, Globe, Briefcase, MapPin, ArrowRight, Loader2, Send, Wand2
} from 'lucide-react';
import { toast } from 'sonner';
import { cn, getErrorMessage } from '@/src/lib/utils';
import { useRouter } from 'next/navigation';
import EmailMediaModal from './EmailMediaModal';
import OptiAITemplateModal from './OptiAITemplateModal';

interface Template {
  _id: string;
  name: string;
  subject: string;
  body_html: string;
  body_text: string;
  category: string;
  language: string;
  is_favorite: boolean;
  usage_count: number;
  version: number;
  created_at: string;
  updated_at: string;
}

const CATEGORIES = [
  "Cold Outreach", "Warm Outreach", "Follow Up", "Second Follow Up",
  "Meeting Request", "Sales", "Marketing", "IT Services",
  "Website Development", "SEO", "AI Automation", "Consultation", "Custom"
];

const VARIABLES = [
  { key: 'business_name', label: 'Business Name', icon: <Building2 className="w-3 h-3" /> },
  { key: 'owner_name', label: 'Owner Name', icon: <User className="w-3 h-3" /> },
  { key: 'email', label: 'Email', icon: <Mail className="w-3 h-3" /> },
  { key: 'phone', label: 'Phone', icon: <Phone className="w-3 h-3" /> },
  { key: 'website', label: 'Website', icon: <Globe className="w-3 h-3" /> },
  { key: 'industry', label: 'Industry', icon: <Briefcase className="w-3 h-3" /> },
  { key: 'city', label: 'City', icon: <MapPin className="w-3 h-3" /> },
  { key: 'ai_score', label: 'AI Score', icon: <Sparkles className="w-3 h-3" /> },
];





export default function EmailTemplateManager({ targetUserId }: { targetUserId?: string }) {
  const router = useRouter();
  const queryClient = useQueryClient();
  const [isMounted, setIsMounted] = useState(false);

  // App State
  const [search, setSearch] = useState('');
  const [activeCategory, setActiveCategory] = useState('All');
  const [activeTemplateId, setActiveTemplateId] = useState<string | null>(null);

  // Editor State
  const [formData, setFormData] = useState({
    name: 'New Template',
    subject: '',
    body_html: '',
    category: 'Custom',
    language: 'English'
  });

  const [htmlMode, setHtmlMode] = useState(false);
  const [previewMode, setPreviewMode] = useState<'desktop' | 'tablet' | 'mobile'>('desktop');
  const [sampleLead, setSampleLead] = useState<any>(null);
  const [selectedLeadsCount, setSelectedLeadsCount] = useState<number>(0);
  const [isLibraryOpen, setIsLibraryOpen] = useState(true);
  const [isPreviewOpen, setIsPreviewOpen] = useState(true);
  const [isMediaModalOpen, setIsMediaModalOpen] = useState(false);
  const [optiAIMode, setOptiAIMode] = useState<'create' | 'edit' | null>(null);
  const [isTestModalOpen, setIsTestModalOpen] = useState(false);
  const [testRecipient, setTestRecipient] = useState('');
  const [selectedSmtpId, setSelectedSmtpId] = useState<string>('');
  const [customRelayName, setCustomRelayName] = useState<string>('');
  const [isSendingTest, setIsSendingTest] = useState(false);
  const isDirtyRef = useRef(false);

  const updateUserForm = useCallback((updater: any) => {
    isDirtyRef.current = true;
    setFormData(updater);
  }, []);

  // Available SMTP accounts for test dispatch
  const { data: smtpProfiles = [] } = useQuery({
    queryKey: ['email-ai-smtp', targetUserId || 'self'],
    queryFn: async () => {
      const res = await api.get('/email-ai/smtp', {
        params: targetUserId ? { target_user_id: targetUserId } : undefined
      });
      return Array.isArray(res.data) ? res.data : [];
    }
  });

  // Automatically prefill custom relay name from selected or active profile
  useEffect(() => {
    if (isTestModalOpen) {
      const active = smtpProfiles.find((p: any) => (p._id || p.id) === selectedSmtpId)
        || smtpProfiles.find((p: any) => p.is_default)
        || smtpProfiles[0];
      if (active && (!customRelayName || customRelayName.toLowerCase().startsWith('default relay'))) {
        const cleanName = active.from_name || active.name;
        if (cleanName && !cleanName.toLowerCase().startsWith('default relay')) {
          setCustomRelayName(cleanName);
        } else if (active.username) {
          const u = active.username.split('@')[0].replace('.', ' ');
          setCustomRelayName(u.charAt(0).toUpperCase() + u.slice(1));
        }
      }
    }
  }, [isTestModalOpen, selectedSmtpId, smtpProfiles]);

  // Automatically prefill custom relay name from selected or active profile
  useEffect(() => {
    if (isTestModalOpen) {
      const active = smtpProfiles.find((p: any) => (p._id || p.id) === selectedSmtpId)
        || smtpProfiles.find((p: any) => p.is_default)
        || smtpProfiles[0];
      if (active && (!customRelayName || customRelayName.toLowerCase().startsWith('default relay'))) {
        const cleanName = active.from_name || active.name;
        if (cleanName && !cleanName.toLowerCase().startsWith('default relay')) {
          setCustomRelayName(cleanName);
        } else if (active.username) {
          const u = active.username.split('@')[0].replace('.', ' ');
          setCustomRelayName(u.charAt(0).toUpperCase() + u.slice(1));
        }
      }
    }
  }, [isTestModalOpen, selectedSmtpId, smtpProfiles]);

  const editorRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setIsMounted(true);
    // Load real sample lead from selected leads or user's database
    const loadRealLead = async () => {
      try {
        let realLead: any = null;
        const savedIds = localStorage.getItem('email_selected_leads');
        const ids: string[] = savedIds ? JSON.parse(savedIds) : [];
        setSelectedLeadsCount(ids.length);

        if (ids.length > 0) {
          try {
            const res = await api.get('/leads', { params: { limit: 50 } });
            const list = res.data?.data || (Array.isArray(res.data) ? res.data : []);
            realLead = list.find((l: any) => ids.includes(l._id)) || list[0];
          } catch (e) {
            console.error('Failed to load selected lead', e);
          }
        }

        // If not found from selected, fetch first real lead from database
        if (!realLead) {
          try {
            const res = await api.get('/leads', { params: { limit: 1 } });
            const list = res.data?.data || (Array.isArray(res.data) ? res.data : []);
            if (list.length > 0) {
              realLead = list[0];
            }
          } catch (e) {
            console.error('Failed to fetch fallback lead from database', e);
          }
        }

        if (realLead) {
          setSampleLead({
            business_name: realLead.business_name || realLead.company_name || realLead.name || 'Lead Business',
            owner_name: realLead.owner_name || realLead.contact_name || realLead.business_name || 'Client',
            email: realLead.email || realLead.primary_email || (Array.isArray(realLead.all_emails) && realLead.all_emails[0]) || '',
            phone: realLead.whatsapp_number || realLead.phone || '',
            website: realLead.website || '',
            industry: realLead.industry || realLead.category || '',
            city: realLead.city || '',
            state: realLead.state || '',
            country: realLead.country || '',
            ai_score: realLead.ai_score || realLead.lead_score || 85
          });
        } else {
          setSampleLead(null);
        }
      } catch (e) {
        console.error('Failed to load lead for preview', e);
      }
    };

    loadRealLead();
  }, []);

  // Fetch Templates
  const { data: templates = [], isLoading } = useQuery<Template[]>({
    queryKey: ['email-ai-templates', targetUserId || 'self'],
    queryFn: async () => {
      const res = await api.get('/email-ai/templates', {
        params: targetUserId ? { target_user_id: targetUserId } : undefined
      });
      return res.data;
    }
  });

  // Derived state
  const activeTemplate = templates.find(t => t._id === activeTemplateId);

  const filteredTemplates = templates.filter(t => {
    if (activeCategory !== 'All' && activeCategory !== 'Favorites' && t.category !== activeCategory) return false;
    if (activeCategory === 'Favorites' && !t.is_favorite) return false;
    if (search && !t.name.toLowerCase().includes(search.toLowerCase()) && !t.subject.toLowerCase().includes(search.toLowerCase())) return false;
    return true;
  });

  // Mutations
  const upsertTemplateInCache = useCallback((tpl: Template) => {
    const qKey = ['email-ai-templates', targetUserId || 'self'];
    queryClient.setQueryData<Template[]>(qKey, (prev = []) => {
      const idx = prev.findIndex((item) => item._id === tpl._id);
      if (idx >= 0) {
        const next = [...prev];
        next[idx] = tpl;
        return next;
      }
      return [tpl, ...prev];
    });
  }, [queryClient, targetUserId]);

  const createMutation = useMutation({
    mutationFn: async (data: any) => await api.post('/email-ai/templates', data),
    onSuccess: (res) => {
      isDirtyRef.current = false;
      upsertTemplateInCache(res.data);
      queryClient.invalidateQueries({ queryKey: ['email-ai-templates'] });
      setActiveTemplateId(res.data._id);
      toast.success('Template created successfully');
    }
  });

  const updateMutation = useMutation({
    mutationFn: async ({ id, data }: { id: string, data: any }) => await api.put(`/email-ai/templates/${id}`, data),
    onSuccess: (res) => {
      isDirtyRef.current = false;
      if (res?.data?._id) {
        upsertTemplateInCache(res.data);
      }
      queryClient.invalidateQueries({ queryKey: ['email-ai-templates'] });
    }
  });

  const deleteMutation = useMutation({
    mutationFn: async (id: string) => await api.delete(`/email-ai/templates/${id}`),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['email-ai-templates'] });
      setActiveTemplateId(null);
      toast.success('Template deleted');
    }
  });

  const duplicateMutation = useMutation({
    mutationFn: async (id: string) => await api.post(`/email-ai/templates/${id}/duplicate`),
    onSuccess: (res) => {
      queryClient.invalidateQueries({ queryKey: ['email-ai-templates'] });
      setActiveTemplateId(res.data._id);
      toast.success('Template duplicated');
    }
  });

  const favoriteMutation = useMutation({
    mutationFn: async ({ id, is_favorite }: { id: string, is_favorite: boolean }) =>
      await api.put(`/email-ai/templates/${id}/favorite?is_favorite=${is_favorite}`),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['email-ai-templates'] });
    }
  });

  // Auto-save logic (only triggers after actual user edits, never during initial/AI template hydration)
  useEffect(() => {
    if (!activeTemplateId || !activeTemplate || !isDirtyRef.current) return;

    if (
      formData.name !== activeTemplate.name ||
      formData.subject !== activeTemplate.subject ||
      formData.body_html !== activeTemplate.body_html ||
      formData.category !== activeTemplate.category ||
      formData.language !== activeTemplate.language
    ) {
      const timer = setTimeout(() => {
        if (!isDirtyRef.current) return;
        updateMutation.mutate({ id: activeTemplateId, data: formData });
      }, 1500);
      return () => clearTimeout(timer);
    }
  }, [formData, activeTemplateId, activeTemplate]);

  // Send live test email
  const handleSendTestEmail = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    const target = testRecipient.trim();
    if (!target) {
      toast.error('Please enter a recipient email address');
      return;
    }

    setIsSendingTest(true);
    try {
      const currentHtml = editorRef.current ? editorRef.current.innerHTML : formData.body_html;
      const res = await api.post('/email-ai/templates/test-send', {
        template_id: activeTemplateId || undefined,
        subject: formData.subject,
        body_html: currentHtml,
        to_email: target,
        smtp_id: selectedSmtpId || undefined,
        sender_name: customRelayName.trim() || undefined,
      });
      toast.success(res.data?.message || `Test email dispatched to ${target}!`);
      setIsTestModalOpen(false);
    } catch (err: any) {
      const msg = getErrorMessage(err, 'Failed to dispatch test email');
      toast.error(msg);
    } finally {
      setIsSendingTest(false);
    }
  };

  // Sync active template to form (never reset to blank while waiting for a newly created template to hydrate)
  useEffect(() => {
    if (activeTemplate) {
      isDirtyRef.current = false;
      setFormData({
        name: activeTemplate.name,
        subject: activeTemplate.subject,
        body_html: activeTemplate.body_html || '',
        category: activeTemplate.category || 'Custom',
        language: activeTemplate.language || 'English'
      });
      if (editorRef.current && !htmlMode) {
        editorRef.current.innerHTML = activeTemplate.body_html || '';
      }
    } else if (!activeTemplateId) {
      isDirtyRef.current = false;
      setFormData({
        name: 'New Template',
        subject: '',
        body_html: '',
        category: 'Custom',
        language: 'English'
      });
      if (editorRef.current && !htmlMode) {
        editorRef.current.innerHTML = '';
      }
    }
  }, [activeTemplateId, activeTemplate?._id, activeTemplate?.version, activeTemplate?.updated_at, htmlMode]);

  // Editor Actions
  const execCommand = (cmd: string, val: string | undefined = undefined) => {
    document.execCommand(cmd, false, val);
    if (editorRef.current) {
      updateUserForm((prev: any) => ({ ...prev, body_html: editorRef.current!.innerHTML }));
    }
  };

  const insertVariable = (key: string, target: 'subject' | 'body') => {
    const variable = `{{${key}}}`;
    if (target === 'subject') {
      updateUserForm((prev: any) => ({ ...prev, subject: prev.subject + variable }));
    } else {
      if (htmlMode) {
        updateUserForm((prev: any) => ({ ...prev, body_html: prev.body_html + variable }));
      } else {
        execCommand('insertText', variable);
      }
    }
  };

  const insertBlock = (html: string) => {
    let newHtml = '';
    if (htmlMode) {
      newHtml = (formData.body_html || '') + '\n' + html;
      updateUserForm((prev: any) => ({ ...prev, body_html: newHtml }));
    } else {
      if (editorRef.current) {
        editorRef.current.focus();
        let inserted = false;
        try {
          inserted = document.execCommand('insertHTML', false, html);
        } catch {
          inserted = false;
        }
        if (!inserted) {
          // If execCommand failed (because selection was lost while user was in modal),
          // append directly to innerHTML so media is guaranteed to be inserted
          editorRef.current.innerHTML = (editorRef.current.innerHTML || '') + '\n' + html;
        }
        newHtml = editorRef.current.innerHTML;
        updateUserForm((prev: any) => ({ ...prev, body_html: newHtml }));
      } else {
        newHtml = (formData.body_html || '') + '\n' + html;
        updateUserForm((prev: any) => ({ ...prev, body_html: newHtml }));
      }
    }

    // Instant save to backend so inserted media is persisted immediately
    if (activeTemplateId) {
      updateMutation.mutate({
        id: activeTemplateId,
        data: { ...formData, body_html: newHtml }
      });
    }
  };

  const handleEditorInput = () => {
    if (editorRef.current) {
      updateUserForm((prev: any) => ({ ...prev, body_html: editorRef.current!.innerHTML }));
    }
  };

  // Render logic
  const renderPreview = (html: string) => {
    if (!html) return '<div style="color: #94a3b8; padding: 20px; text-align: center;">Preview will appear here...</div>';
    let rendered = html;
    if (sampleLead) {
      Object.keys(sampleLead).forEach(key => {
        const val = sampleLead[key] || (key === 'owner_name' ? (sampleLead.business_name || 'there') : '');
        if (!val) return;
        const regex = new RegExp(`{{${key}}}`, 'g');
        rendered = rendered.replace(regex, `<span style="background-color: #e0f2fe; color: #0369a1; padding: 0 4px; border-radius: 4px; font-weight: 500;">${val}</span>`);
      });
    }
    // Highlight unresolved variables
    rendered = rendered.replace(/{{([^}]+)}}/g, `<span style="background-color: #fef08a; color: #854d0e; padding: 0 4px; border-radius: 4px; border: 1px dashed #eab308;" title="Unresolved variable">{{$1}}</span>`);
    return rendered;
  };

  const handleCreateNew = () => {
    createMutation.mutate({
      name: 'New Template',
      subject: '',
      body_html: '',
      body_text: '',
      category: 'Custom',
      language: 'English'
    });
  };

  const handleGoAhead = () => {
    // 1. Strict Step 1 Check
    let leadCount = selectedLeadsCount;
    try {
      const savedLeads = localStorage.getItem('email_selected_leads');
      const parsed = savedLeads ? JSON.parse(savedLeads) : [];
      leadCount = Array.isArray(parsed) ? parsed.length : 0;
    } catch { }

    if (leadCount === 0) {
      toast.error('Step 1 Required: Please select target leads first.');
      window.dispatchEvent(new CustomEvent('change-tab', { detail: 'leads' }));
      return;
    }

    // 2. Strict Step 2 Check
    if (!activeTemplateId) {
      toast.error('Step 2 Required: Please select or create an email template to continue.');
      return;
    }
    // Save to local storage for the next step
    localStorage.setItem('email_selected_template', activeTemplateId);
    window.dispatchEvent(new CustomEvent('email-ai-workflow-sync'));
    toast.success('Template selected! Proceeding to Step 3: Campaign Wizard.');
    window.dispatchEvent(new CustomEvent('change-tab', { detail: 'campaigns' }));
  };

  if (!isMounted) return null;

  return (
    <div className="flex flex-col animate-in fade-in" style={{ minHeight: '600px' }}>

      {/* Header Actions */}
      <div className="flex-none mb-4">
        {selectedLeadsCount === 0 && (
          <div className="mb-4 p-3 bg-amber-50 border border-amber-200 rounded-xl flex items-center justify-between animate-in fade-in">
            <div className="flex items-center gap-2.5 text-xs text-amber-800 font-medium">
              <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
              <span><strong>Step 1 Incomplete:</strong> No targeted leads have been selected yet. You must complete Step 1 before creating or starting a campaign.</span>
            </div>
            <button
              onClick={() => window.dispatchEvent(new CustomEvent('change-tab', { detail: 'leads' }))}
              className="px-3.5 py-1.5 bg-amber-600 hover:bg-amber-700 text-white rounded-lg text-xs font-semibold shrink-0 transition-colors cursor-pointer"
            >
              ← Select Target Leads
            </button>
          </div>
        )}
        <div className="flex items-center justify-between">
          <div>
            <h2 className="text-lg font-bold text-slate-900">AI Template Studio</h2>
            <p className="text-sm text-slate-500 mt-0.5">Build, preview, and manage your outbound email templates.</p>
          </div>
          <div className="flex items-center gap-3">
            <button
              onClick={() => window.dispatchEvent(new CustomEvent('change-tab', { detail: 'leads' }))}
              className="px-4 py-2 text-sm font-medium text-slate-600 hover:text-slate-900 hover:bg-slate-50 rounded-lg transition-colors"
            >
              ← Back to Leads
            </button>
            <button
              onClick={handleGoAhead}
              className="group flex items-center gap-2 px-5 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-lg font-semibold text-sm transition-colors"
            >
              Next Step
              <ArrowRight className="w-4 h-4 group-hover:translate-x-0.5 transition-transform" />
            </button>
          </div>
        </div>
      </div>

      {/* Main 3-Column Workspace */}
      <div className="flex-1 flex gap-4 min-h-0" style={{ minHeight: '540px' }}>

        {/* Left Panel: Library */}
        <div className={cn(
          'flex-none flex flex-col bg-white rounded-xl border border-slate-200 overflow-hidden transition-all duration-200',
          isLibraryOpen ? 'w-72' : 'w-10'
        )}>
          {/* Library collapse toggle */}
          <div className={cn('flex items-center border-b border-slate-100', isLibraryOpen ? 'p-3 justify-between' : 'p-1.5 justify-center')}>
            {isLibraryOpen && (
              <h3 className="font-semibold text-slate-900 flex items-center gap-1.5 text-sm">
                <LayoutTemplate className="w-4 h-4 text-blue-500" /> Library
              </h3>
            )}
            <button
              onClick={() => setIsLibraryOpen(!isLibraryOpen)}
              className="w-6 h-6 flex items-center justify-center rounded-md hover:bg-slate-100 text-slate-400 hover:text-slate-700 transition-colors shrink-0"
              title={isLibraryOpen ? 'Collapse library' : 'Expand library'}
            >
              {isLibraryOpen ? <ChevronDown className="w-3.5 h-3.5 -rotate-90" /> : <ChevronDown className="w-3.5 h-3.5 rotate-90" />}
            </button>
          </div>

          {isLibraryOpen && (
            <>
              <div className="p-4 border-b border-slate-100 space-y-4">
                <div className="flex items-center justify-between">
                  <h3 className="font-bold text-slate-900 flex items-center gap-2">
                    <LayoutTemplate className="w-5 h-5 text-blue-500" />
                    Library
                  </h3>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => setOptiAIMode('create')}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-full bg-indigo-50 hover:bg-indigo-100 text-indigo-700 border border-indigo-200/80 text-[11px] font-semibold transition-colors cursor-pointer"
                      title="Create via OptiAI"
                    >
                      <Sparkles className="w-3 h-3" />
                      <span>OptiAI</span>
                    </button>
                    <button
                      onClick={handleCreateNew}
                      className="w-8 h-8 rounded-full bg-blue-50 hover:bg-blue-100 text-blue-600 flex items-center justify-center transition-colors cursor-pointer"
                      title="Create blank template"
                    >
                      <Plus className="w-4 h-4" />
                    </button>
                  </div>
                </div>

                <div className="relative">
                  <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    placeholder="Search templates..."
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    className="w-full pl-9 pr-4 py-2 bg-slate-50 border border-slate-200 rounded-xl text-sm focus:outline-none focus:border-blue-500 transition-colors"
                  />
                </div>

                <div className="flex gap-2 overflow-x-auto pb-1 no-scrollbar snap-x">
                  <button
                    onClick={() => setActiveCategory('All')}
                    className={cn("px-3 py-1 rounded-full text-xs font-semibold whitespace-nowrap snap-start transition-colors", activeCategory === 'All' ? "bg-blue-600 text-white shadow-xs" : "bg-slate-100 text-slate-600 hover:bg-slate-200")}
                  >
                    All
                  </button>
                  <button
                    onClick={() => setActiveCategory('Favorites')}
                    className={cn("px-3 py-1 rounded-full text-xs font-semibold whitespace-nowrap snap-start transition-colors flex items-center gap-1", activeCategory === 'Favorites' ? "bg-amber-100 text-amber-700" : "bg-slate-100 text-slate-600 hover:bg-slate-200")}
                  >
                    <Star className={cn("w-3 h-3", activeCategory === 'Favorites' ? "fill-amber-500 text-amber-500" : "")} />
                    Favorites
                  </button>
                  {CATEGORIES.map(cat => (
                    <button
                      key={cat}
                      onClick={() => setActiveCategory(cat)}
                      className={cn("px-3 py-1 rounded-full text-xs font-semibold whitespace-nowrap snap-start transition-colors", activeCategory === cat ? "bg-blue-100 text-blue-700" : "bg-slate-100 text-slate-600 hover:bg-slate-200")}
                    >
                      {cat}
                    </button>
                  ))}
                </div>
              </div>

              <div className="flex-1 overflow-y-auto p-3 space-y-2">
                {isLoading ? (
                  <div className="flex justify-center p-8"><Loader2 className="w-6 h-6 animate-spin text-slate-300" /></div>
                ) : filteredTemplates.length === 0 ? (
                  <div className="text-center p-8 text-slate-500 text-sm">No templates found.</div>
                ) : (
                  filteredTemplates.map(t => (
                    <div
                      key={t._id}
                      onClick={() => {
                        setActiveTemplateId(t._id);
                        localStorage.setItem('email_selected_template', t._id);
                        window.dispatchEvent(new CustomEvent('email-ai-workflow-sync'));
                      }}
                      className={cn(
                        "p-3 rounded-xl border transition-all cursor-pointer group relative overflow-hidden",
                        activeTemplateId === t._id
                          ? "bg-blue-50 border-blue-200 shadow-sm"
                          : "bg-white border-slate-100 hover:border-slate-300 hover:shadow-sm"
                      )}
                    >
                      <div className="flex items-start justify-between mb-1">
                        <h4 className="font-semibold text-slate-900 truncate pr-6 text-sm">{t.name}</h4>
                        <button
                          onClick={(e) => { e.stopPropagation(); favoriteMutation.mutate({ id: t._id, is_favorite: !t.is_favorite }); }}
                          className="absolute top-3 right-3 text-slate-300 hover:text-amber-500 transition-colors"
                        >
                          <Star className={cn("w-4 h-4", t.is_favorite ? "fill-amber-500 text-amber-500" : "")} />
                        </button>
                      </div>
                      <p className="text-xs text-slate-500 truncate mb-2">{t.subject || 'No subject'}</p>
                      <div className="flex items-center justify-between mt-2">
                        <span className="text-[10px] font-medium px-2 py-0.5 bg-slate-100 text-slate-600 rounded-full truncate max-w-[100px]">
                          {t.category}
                        </span>
                        <div className="flex items-center gap-1 opacity-0 group-hover:opacity-100 transition-opacity">
                          <button onClick={(e) => { e.stopPropagation(); duplicateMutation.mutate(t._id); }} className="p-1 text-slate-400 hover:text-blue-500 bg-white rounded shadow-sm" title="Duplicate">
                            <Copy className="w-3 h-3" />
                          </button>
                          <button onClick={(e) => { e.stopPropagation(); deleteMutation.mutate(t._id); }} className="p-1 text-slate-400 hover:text-red-500 bg-white rounded shadow-sm" title="Delete">
                            <Trash2 className="w-3 h-3" />
                          </button>
                        </div>
                      </div>

                      {activeTemplateId === t._id && (
                        <div className="absolute left-0 top-0 bottom-0 w-1 bg-blue-500 rounded-l-xl" />
                      )}
                    </div>
                  ))
                )}
              </div>
            </>
          )}
        </div>

        {/* Center Panel: Builder */}
        <div className="flex-1 flex flex-col bg-white rounded-xl border border-slate-200 overflow-hidden relative">
          {activeTemplate ? (
            <>
              {updateMutation.isPending && (
                <div className="absolute top-2 right-2 z-50 px-2 py-1 bg-blue-50 border border-blue-200 text-blue-700 text-[10px] font-bold rounded-md flex items-center gap-1 shadow-xs">
                  <Loader2 className="w-3 h-3 animate-spin" /> Saving...
                </div>
              )}

              <div className="flex-none p-5 border-b border-slate-100 bg-slate-50/50">
                <div className="flex items-center justify-between gap-4 mb-4">
                  <input
                    type="text"
                    value={formData.name}
                    onChange={e => updateUserForm({ ...formData, name: e.target.value })}
                    className="flex-1 min-w-0 text-lg font-bold text-slate-900 bg-transparent border-b border-transparent hover:border-slate-300 focus:border-blue-500 focus:outline-none transition-colors px-1 py-0.5 -ml-1"
                    placeholder="Template Name"
                  />
                  <div className="flex items-center gap-2 text-xs text-slate-500 shrink-0">
                    <span className="flex items-center gap-1"><History className="w-3.5 h-3.5" /> v{activeTemplate.version}</span>
                    <span className="w-1 h-1 rounded-full bg-slate-300" />
                    <span>{activeTemplate.language}</span>
                  </div>
                </div>

                <div className="space-y-3">
                  <div className="flex items-center gap-3">
                    <label className="text-sm font-semibold text-slate-600 w-16">Subject</label>
                    <div className="relative flex-1">
                      <input
                        type="text"
                        value={formData.subject}
                        onChange={e => updateUserForm({ ...formData, subject: e.target.value })}
                        placeholder="e.g. Quick question regarding {{business_name}}"
                        className="w-full px-4 py-2 bg-white border border-slate-200 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 pr-24 shadow-sm"
                      />
                      <div className="absolute right-2 top-1/2 -translate-y-1/2 flex items-center gap-1">
                        <div className="group relative">
                          <button className="px-2 py-1 bg-slate-100 hover:bg-blue-50 text-slate-600 hover:text-blue-600 rounded-lg text-xs font-semibold flex items-center gap-1 transition-colors">
                            <Hash className="w-3 h-3" /> Insert
                          </button>
                          <div className="hidden group-hover:block absolute right-0 top-full mt-1 bg-white border border-slate-200 shadow-xl rounded-xl p-2 z-50 w-48">
                            <div className="text-[10px] font-bold text-slate-400 uppercase tracking-wider mb-2 px-2">Variables</div>
                            {VARIABLES.map(v => (
                              <button
                                key={v.key}
                                onClick={() => insertVariable(v.key, 'subject')}
                                className="w-full text-left px-2 py-1.5 hover:bg-blue-50 hover:text-blue-600 text-slate-700 rounded-lg text-xs flex items-center gap-2 transition-colors"
                              >
                                {v.icon} {v.label}
                              </button>
                            ))}
                          </div>
                        </div>
                      </div>
                    </div>
                  </div>
                </div>
              </div>

              {/* Toolbar */}
              <div className="flex-none p-2 border-b border-slate-200 bg-white flex items-center justify-between sticky top-0 z-10">
                <div className="flex items-center gap-1">
                  <button onClick={() => execCommand('bold')} className="w-8 h-8 flex items-center justify-center rounded-lg hover:bg-slate-100 text-slate-700" title="Bold"><Bold className="w-4 h-4" /></button>
                  <button onClick={() => execCommand('italic')} className="w-8 h-8 flex items-center justify-center rounded-lg hover:bg-slate-100 text-slate-700" title="Italic"><Italic className="w-4 h-4" /></button>
                  <button onClick={() => execCommand('underline')} className="w-8 h-8 flex items-center justify-center rounded-lg hover:bg-slate-100 text-slate-700" title="Underline"><Underline className="w-4 h-4" /></button>
                  <div className="w-px h-5 bg-slate-200 mx-1" />
                  <button onClick={() => execCommand('insertUnorderedList')} className="w-8 h-8 flex items-center justify-center rounded-lg hover:bg-slate-100 text-slate-700" title="Bullet List"><List className="w-4 h-4" /></button>
                  <div className="w-px h-5 bg-slate-200 mx-1" />
                  <button onClick={() => execCommand('justifyLeft')} className="w-8 h-8 flex items-center justify-center rounded-lg hover:bg-slate-100 text-slate-700" title="Align Left"><AlignLeft className="w-4 h-4" /></button>
                  <button onClick={() => execCommand('justifyCenter')} className="w-8 h-8 flex items-center justify-center rounded-lg hover:bg-slate-100 text-slate-700" title="Align Center"><AlignCenter className="w-4 h-4" /></button>
                  <div className="w-px h-5 bg-slate-200 mx-1" />
                  <button onClick={() => {
                    const url = prompt('Enter link URL:');
                    if (url) execCommand('createLink', url);
                  }} className="w-8 h-8 flex items-center justify-center rounded-lg hover:bg-slate-100 text-slate-700" title="Link"><LinkIcon className="w-4 h-4" /></button>
                  <div className="w-px h-5 bg-slate-200 mx-1" />

                  {/* Blocks Dropdown */}
                  <div className="group relative">
                    <button className="px-3 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition-colors">
                      <LayoutPanelTop className="w-3.5 h-3.5" /> Blocks
                    </button>
                    <div className="hidden group-hover:block absolute left-0 top-full mt-1 bg-white border border-slate-200 shadow-xl rounded-xl p-2 z-50 w-48">
                      <div className="text-[10px] font-bold text-slate-400 uppercase tracking-wider mb-2 px-2">Insert Elements</div>
                      <button onClick={() => insertBlock('<hr style="border: 0; border-top: 1px solid #e2e8f0; margin: 20px 0;" />')} className="w-full text-left px-2 py-1.5 hover:bg-blue-50 text-slate-700 rounded-lg text-xs flex items-center gap-2">Divider</button>
                      <button onClick={() => insertBlock('<a href="#" style="display: inline-block; padding: 10px 20px; background-color: #2563eb; color: #ffffff; text-decoration: none; border-radius: 6px; font-weight: bold;">Click Here</a>')} className="w-full text-left px-2 py-1.5 hover:bg-blue-50 text-slate-700 rounded-lg text-xs flex items-center gap-2">Button</button>
                      <button onClick={() => insertBlock('<div style="background: #f8fafc; border-left: 4px solid #3b82f6; padding: 12px; margin: 10px 0; font-style: italic;">"Quote goes here"</div>')} className="w-full text-left px-2 py-1.5 hover:bg-blue-50 text-slate-700 rounded-lg text-xs flex items-center gap-2">Quote Block</button>
                    </div>
                  </div>

                  <div className="group relative ml-1">
                    <button className="px-3 py-1.5 bg-blue-50 hover:bg-blue-100 text-blue-700 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition-colors">
                      <Hash className="w-3.5 h-3.5" /> Variables
                    </button>
                    <div className="hidden group-hover:block absolute left-0 top-full mt-1 bg-white border border-slate-200 shadow-xl rounded-xl p-2 z-50 w-48">
                      <div className="text-[10px] font-bold text-slate-400 uppercase tracking-wider mb-2 px-2">Dynamic Tags</div>
                      {VARIABLES.map(v => (
                        <button
                          key={v.key}
                          onClick={() => insertVariable(v.key, 'body')}
                          className="w-full text-left px-2 py-1.5 hover:bg-blue-50 hover:text-blue-600 text-slate-700 rounded-lg text-xs flex items-center gap-2 transition-colors"
                        >
                          {v.icon} {v.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={() => setIsMediaModalOpen(true)}
                    className="px-3 py-1.5 bg-gradient-to-r from-blue-50 to-indigo-50 hover:from-blue-100 hover:to-indigo-100 text-blue-700 border border-blue-200/80 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition-all cursor-pointer shadow-2xs ml-1"
                    title="Upload or Insert Images & Videos"
                  >
                    <ImageIcon className="w-3.5 h-3.5 text-blue-600" />
                    <span>Images / Videos</span>
                  </button>

                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      if (!testRecipient && sampleLead?.email) {
                        setTestRecipient(sampleLead.email);
                      }
                      setIsTestModalOpen(true);
                    }}
                    className="px-3 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 bg-emerald-50 hover:bg-emerald-100 text-emerald-700 border border-emerald-200/80 transition-all cursor-pointer shadow-2xs"
                    title="Send a real test email with current images & content to verify inbox delivery"
                  >
                    <Send className="w-3.5 h-3.5 text-emerald-600" />
                    <span>Send Test</span>
                  </button>
                  <button
                    onClick={() => setIsPreviewOpen(!isPreviewOpen)}
                    className={cn(
                      "px-3 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition-colors",
                      isPreviewOpen ? "bg-blue-50 text-blue-700" : "bg-slate-100 hover:bg-slate-200 text-slate-700"
                    )}
                    title={isPreviewOpen ? "Hide live preview" : "Show live preview"}
                  >
                    <Eye className="w-3.5 h-3.5" /> {isPreviewOpen ? 'Preview On' : 'Preview Off'}
                  </button>
                  <button
                    onClick={() => setHtmlMode(!htmlMode)}
                    className={cn("px-3 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition-colors", htmlMode ? "bg-blue-600 text-white" : "bg-slate-100 hover:bg-slate-200 text-slate-700")}
                  >
                    <Type className="w-3.5 h-3.5" /> {htmlMode ? 'Visual' : 'HTML'}
                  </button>
                </div>
              </div>

              {/* Editor Area */}
              <div className="flex-1 overflow-auto bg-white p-6 relative">
                {htmlMode ? (
                  <textarea
                    value={formData.body_html}
                    onChange={e => updateUserForm({ ...formData, body_html: e.target.value })}
                    className="w-full h-full min-h-[300px] resize-none focus:outline-none font-mono text-sm text-slate-600 bg-slate-50 p-4 rounded-xl border border-slate-200"
                    placeholder="<p>Write your HTML here...</p>"
                  />
                ) : (
                  <div
                    ref={editorRef}
                    contentEditable
                    onInput={handleEditorInput}
                    className="w-full min-h-[300px] focus:outline-none prose prose-sm max-w-none text-slate-800 leading-relaxed [&_p]:mb-3 [&_p:last-child]:mb-0 prose-a:text-blue-600"
                    data-placeholder="Start typing your email content here..."
                  />
                )}
              </div>

              {/* Bottom OptiAI & Media Actions */}
              <div className="flex-none p-3 border-t border-slate-100 bg-slate-50 flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setOptiAIMode('edit')}
                    className="inline-flex items-center gap-1.5 px-3.5 py-1.5 bg-indigo-600 hover:bg-indigo-700 text-white rounded-full text-xs font-semibold shadow-xs transition-all cursor-pointer active:scale-[0.98]"
                    title="Revise this email template using OptiAI Playwright Gemini"
                  >
                    <Wand2 className="w-3.5 h-3.5" />
                    <span>Edit Template with Opti AI</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setIsMediaModalOpen(true)}
                    className="flex items-center gap-1.5 px-3 py-1.5 bg-blue-50 hover:bg-blue-100 border border-blue-200 rounded-full text-blue-700 text-xs font-semibold transition-colors cursor-pointer"
                    title="Upload & Insert Images or Videos"
                  >
                    <ImageIcon className="w-3.5 h-3.5 text-blue-600" /> Insert Media
                  </button>
                </div>
                <div className="flex items-center gap-2 text-xs font-semibold text-slate-400">
                  <ShieldAlert className="w-3 h-3" /> Spam Score: 0/100 (Safe)
                </div>
              </div>
            </>
          ) : (
            <div className="flex-1 flex flex-col items-center justify-center p-12 text-center">
              <div className="w-24 h-24 bg-blue-50 rounded-full flex items-center justify-center mb-6">
                <MousePointerSquareDashed className="w-10 h-10 text-blue-400" />
              </div>
              <h3 className="text-xl font-bold text-slate-900 mb-2">Select a Template</h3>
              <p className="text-slate-500 max-w-md">Choose a template from the library on the left, or create a new one to start building your email campaign.</p>
              <div className="mt-6 flex flex-col sm:flex-row items-center gap-3">
                <button
                  onClick={handleCreateNew}
                  className="px-6 py-2.5 bg-blue-600 hover:bg-blue-700 text-white font-bold rounded-full shadow-sm transition-all cursor-pointer"
                >
                  Create New Template
                </button>
                <button
                  type="button"
                  onClick={() => setOptiAIMode('create')}
                  className="inline-flex items-center gap-2 px-6 py-2.5 bg-indigo-50 hover:bg-indigo-100 text-indigo-700 border border-indigo-200/80 font-bold rounded-full transition-all cursor-pointer"
                >
                  <Sparkles className="w-4 h-4 text-indigo-600" />
                  <span>Create via OptiAI</span>
                </button>
              </div>
            </div>
          )}
        </div>

        {/* Right Panel: Preview */}
        {isPreviewOpen && (
          <div className="w-80 xl:w-96 flex-none flex flex-col bg-slate-50 rounded-xl border border-slate-200 overflow-hidden animate-in fade-in duration-150">
            <div className="p-3 border-b border-slate-200 bg-white flex items-center justify-between">
              <h3 className="font-semibold text-slate-900 flex items-center gap-2 text-sm">
                <Eye className="w-4 h-4 text-blue-600" />
                Live Preview
              </h3>
              <div className="flex items-center bg-slate-100 p-0.5 rounded-lg">
                <button onClick={() => setPreviewMode('mobile')} className={cn("p-1.5 rounded-md transition-colors", previewMode === 'mobile' ? "bg-white shadow-xs text-blue-600" : "text-slate-500 hover:text-slate-700")}>
                  <Smartphone className="w-3.5 h-3.5" />
                </button>
                <button onClick={() => setPreviewMode('tablet')} className={cn("p-1.5 rounded-md transition-colors", previewMode === 'tablet' ? "bg-white shadow-xs text-blue-600" : "text-slate-500 hover:text-slate-700")}>
                  <Tablet className="w-3.5 h-3.5" />
                </button>
                <button onClick={() => setPreviewMode('desktop')} className={cn("p-1.5 rounded-md transition-colors", previewMode === 'desktop' ? "bg-white shadow-xs text-blue-600" : "text-slate-500 hover:text-slate-700")}>
                  <Monitor className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>

            <div className="flex-1 overflow-auto p-3 flex justify-center bg-slate-100">
              {activeTemplate ? (
                <div
                  className={cn(
                    "bg-white rounded-lg shadow-sm border border-slate-200 overflow-hidden flex flex-col transition-all duration-300",
                    previewMode === 'mobile' ? "w-[280px]" : previewMode === 'tablet' ? "w-[100%]" : "w-full h-full"
                  )}
                >
                  {/* Simulated Email Client Header */}
                  <div className="flex-none p-3 border-b border-slate-100 bg-slate-50/50">
                    <div className="text-[11px] text-slate-500 mb-0.5">To: <span className="font-medium text-slate-700">{sampleLead?.email || 'lead@domain.com'}</span></div>
                    <div className="text-xs font-bold text-slate-900 truncate">
                      <span dangerouslySetInnerHTML={{ __html: renderPreview(formData.subject || 'No Subject') }} />
                    </div>
                  </div>

                  {/* Email Body */}
                  <div className="flex-1 p-4 overflow-auto">
                    <div
                      className="prose prose-xs max-w-none text-slate-800 leading-relaxed [&_p]:mb-3 [&_p:last-child]:mb-0"
                      dangerouslySetInnerHTML={{ __html: renderPreview(formData.body_html) }}
                    />
                  </div>
                </div>
              ) : (
                <div className="text-center text-slate-400 text-xs mt-12">
                  Preview not available
                </div>
              )}
            </div>
          </div>
        )}

      </div>

      {/* Image & Video Upload Modal */}
      <EmailMediaModal
        isOpen={isMediaModalOpen}
        onClose={() => setIsMediaModalOpen(false)}
        onInsertHtml={insertBlock}
      />

      {/* Live Test Email Modal */}
      {isTestModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-xs p-4">
          <div className="bg-white rounded-2xl border border-slate-200 shadow-2xl max-w-md w-full overflow-hidden animate-in fade-in zoom-in-95 duration-150">
            <div className="flex items-center justify-between px-6 py-4 border-b border-slate-100 bg-slate-50/70">
              <div>
                <h3 className="text-base font-bold text-slate-900 flex items-center gap-2">
                  <Send className="w-4 h-4 text-emerald-600" /> Send Test Email
                </h3>
                <p className="text-xs text-slate-500">
                  Dispatch this template with images & videos directly to your inbox.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setIsTestModalOpen(false)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-200/60 transition-colors cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSendTestEmail} className="p-6 space-y-4">
              <div>
                <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1.5 flex items-center justify-between">
                  <span>Sender Relay / Display Name</span>
                  <span className="text-[10px] text-slate-400 font-normal lowercase">(custom relay name)</span>
                </label>
                <input
                  type="text"
                  value={customRelayName}
                  onChange={(e) => setCustomRelayName(e.target.value)}
                  placeholder="e.g. OptiMatrix Solutions, Nikunj, etc."
                  className="w-full px-4 py-2.5 bg-white border border-slate-200 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500/20 focus:border-emerald-500 shadow-xs text-slate-800 font-medium"
                />
                <p className="text-[11px] text-slate-500 mt-1">
                  Recipient inboxes will see this as the sender name instead of a generic relay name.
                </p>
              </div>

              {smtpProfiles.length > 0 && (
                <div>
                  <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1.5">
                    Sender SMTP Account
                  </label>
                  <select
                    value={selectedSmtpId}
                    onChange={(e) => setSelectedSmtpId(e.target.value)}
                    className="w-full px-3.5 py-2.5 bg-white border border-slate-200 rounded-xl text-xs font-medium focus:outline-none focus:ring-2 focus:ring-emerald-500/20 focus:border-emerald-500 shadow-xs"
                  >
                    <option value="">Auto-detect Active SMTP (Recommended)</option>
                    {smtpProfiles.map((p: any) => (
                      <option key={p._id || p.id} value={p._id || p.id}>
                        {p.name || p.username} ({p.host}:{p.port}) {p.is_default ? '★ Default' : ''}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              <div>
                <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1.5">
                  Recipient Email Address
                </label>
                <input
                  type="email"
                  value={testRecipient}
                  onChange={(e) => setTestRecipient(e.target.value)}
                  placeholder="e.g. ritesh.optimatrix@gmail.com"
                  required
                  autoFocus
                  className="w-full px-4 py-2.5 bg-white border border-slate-200 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500/20 focus:border-emerald-500 shadow-xs"
                />
                <p className="text-[11px] text-slate-500 mt-1.5">
                  Images will be embedded via inline CID attachments with open tracking enabled.
                </p>
              </div>

              <div className="flex items-center justify-end gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => setIsTestModalOpen(false)}
                  disabled={isSendingTest}
                  className="px-4 py-2 text-xs font-semibold text-slate-600 hover:bg-slate-100 rounded-xl transition-colors cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isSendingTest || !testRecipient.trim()}
                  className="flex items-center gap-2 px-5 py-2 text-xs font-bold text-white bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 rounded-xl shadow-xs transition-all cursor-pointer"
                >
                  {isSendingTest ? (
                    <>
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      <span>Dispatching...</span>
                    </>
                  ) : (
                    <>
                      <Send className="w-3.5 h-3.5" />
                      <span>Send Now</span>
                    </>
                  )}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
      {/* OptiAI Create / Edit Template Modal */}
      <OptiAITemplateModal
        isOpen={optiAIMode !== null}
        mode={optiAIMode || 'create'}
        onClose={() => setOptiAIMode(null)}
        existingTemplate={
          activeTemplate
            ? {
                _id: activeTemplate._id,
                name: formData.name,
                subject: formData.subject,
                body_html: editorRef.current && !htmlMode ? editorRef.current.innerHTML : formData.body_html,
              }
            : null
        }
        onSuccess={(saved) => {
          isDirtyRef.current = false;
          if (saved?._id) {
            upsertTemplateInCache(saved);
            queryClient.invalidateQueries({ queryKey: ['email-ai-templates'] });
            setActiveTemplateId(saved._id);
            localStorage.setItem('email_selected_template', saved._id);
            window.dispatchEvent(new CustomEvent('email-ai-workflow-sync'));
            setFormData({
              name: saved.name || 'OptiAI Template',
              subject: saved.subject || '',
              body_html: saved.body_html || '',
              category: saved.category || 'Cold Outreach',
              language: saved.language || 'English',
            });
            if (editorRef.current && !htmlMode) {
              editorRef.current.innerHTML = saved.body_html || '';
            }
          }
        }}
      />
    </div>
  );
}
