'use client';

import React, { useState, useEffect } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import api from '@/src/lib/axios';
import {
  Loader2,
  ShieldCheck,
  CheckCircle2,
  AlertCircle,
  Copy,
  Check,
  Eye,
  EyeOff,
} from 'lucide-react';
import { toast } from 'sonner';

export default function WhatsAppSettings({ setHasUnsavedChanges }: { setHasUnsavedChanges: (val: boolean) => void }) {
  const queryClient = useQueryClient();
  const [showToken, setShowToken] = useState(false);
  const [copiedWebhook, setCopiedWebhook] = useState(false);

  const [formData, setFormData] = useState({
    access_token: '',
    phone_number_id: '',
    waba_id: '',
    verify_token: 'leadfinder_verify_token'
  });
  const [originalFormData, setOriginalFormData] = useState<any>(null);

  const [verifyStatus, setVerifyStatus] = useState<{
    tested: boolean;
    valid: boolean;
    details?: any;
    error?: string;
  }>({ tested: false, valid: false });

  const { data: config, isLoading } = useQuery({
    queryKey: ['wa-ai-config'],
    queryFn: async () => {
      const res = await api.get('/whatsapp-ai/config');
      return res.data;
    }
  });

  useEffect(() => {
    if (config) {
      const loaded = {
        access_token: '',
        phone_number_id: config.phone_number_id || '',
        waba_id: config.waba_id || '',
        verify_token: config.verify_token || 'leadfinder_verify_token'
      };
      setFormData(loaded);
      setOriginalFormData(loaded);

      if (config.is_configured && config.verified_phone) {
        setVerifyStatus({
          tested: true,
          valid: true,
          details: {
            display_phone_number: config.verified_phone,
            verified_name: config.display_name,
            quality_rating: config.quality_rating
          }
        });
      } else if (!config.is_configured) {
        setVerifyStatus({ tested: false, valid: false });
      }
    }
  }, [config]);

  useEffect(() => {
    if (!originalFormData) return;
    const isDirty =
      formData.access_token.trim() !== '' ||
      formData.phone_number_id !== originalFormData.phone_number_id ||
      formData.waba_id !== originalFormData.waba_id ||
      formData.verify_token !== originalFormData.verify_token;
    setHasUnsavedChanges(isDirty);
  }, [formData, originalFormData, setHasUnsavedChanges]);

  const handleChange = (key: string, value: string) => {
    setFormData((prev) => ({ ...prev, [key]: value }));
  };

  const testMutation = useMutation({
    mutationFn: async () => {
      const payload: any = {};
      if (formData.access_token.trim()) payload.access_token = formData.access_token.trim();
      if (formData.phone_number_id.trim()) payload.phone_number_id = formData.phone_number_id.trim();
      const res = await api.post('/whatsapp-ai/config/test', payload);
      return res.data;
    },
    onSuccess: (data) => {
      if (data.valid) {
        setVerifyStatus({ tested: true, valid: true, details: data });
        toast.success(`Verified: ${data.verified_name || data.display_phone_number}`);
      } else {
        setVerifyStatus({ tested: true, valid: false, error: data.error });
        toast.error(data.error || 'Verification failed');
      }
    },
    onError: (err: any) => {
      const msg = err.response?.data?.detail || 'Failed to test connection';
      setVerifyStatus({ tested: true, valid: false, error: msg });
      toast.error(msg);
    }
  });

  const saveMutation = useMutation({
    mutationFn: async (payload: any) => {
      const res = await api.put('/whatsapp-ai/config', payload);
      return res.data;
    },
    onSuccess: (data) => {
      toast.success('WhatsApp configuration saved.');
      setHasUnsavedChanges(false);
      queryClient.invalidateQueries({ queryKey: ['wa-ai-config'] });

      setFormData((prev) => ({ ...prev, access_token: '' }));
      setOriginalFormData({
        access_token: '',
        phone_number_id: data.phone_number_id || formData.phone_number_id,
        waba_id: data.waba_id || formData.waba_id,
        verify_token: data.verify_token || formData.verify_token
      });

      if (data.verified_phone) {
        setVerifyStatus({
          tested: true,
          valid: true,
          details: {
            display_phone_number: data.verified_phone,
            verified_name: data.display_name,
            quality_rating: data.quality_rating
          }
        });
      }
    },
    onError: (err: any) => {
      toast.error(err.response?.data?.detail || 'Failed to save WhatsApp configuration.');
    }
  });

  const handleSave = (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    const payload: any = {
      phone_number_id: formData.phone_number_id.trim(),
      waba_id: formData.waba_id.trim(),
      verify_token: formData.verify_token.trim()
    };
    if (formData.access_token.trim()) {
      payload.access_token = formData.access_token.trim();
    }
    if (!payload.phone_number_id) {
      toast.error('Phone Number ID is required');
      return;
    }
    if (!config?.is_configured && !payload.access_token) {
      toast.error('Meta Access Token is required for initial setup');
      return;
    }
    saveMutation.mutate(payload);
  };

  useEffect(() => {
    const handleGlobalSave = (e: Event) => {
      const customEvent = e as CustomEvent<{ tab?: string }>;
      if (customEvent.detail?.tab === 'whatsapp') {
        handleSave();
      }
    };
    const handleGlobalReset = (e: Event) => {
      const customEvent = e as CustomEvent<{ tab?: string }>;
      if (customEvent.detail?.tab === 'whatsapp' && originalFormData) {
        setFormData(originalFormData);
      }
    };
    window.addEventListener('save-active-settings-tab', handleGlobalSave);
    window.addEventListener('reset-active-settings-tab', handleGlobalReset);
    return () => {
      window.removeEventListener('save-active-settings-tab', handleGlobalSave);
      window.removeEventListener('reset-active-settings-tab', handleGlobalReset);
    };
  }, [formData, originalFormData]);

  const handleCopyWebhook = () => {
    const origin = typeof window !== 'undefined' ? window.location.origin : '';
    const fullUrl = `${origin}/api/v1/whatsapp-ai/webhook`;
    navigator.clipboard.writeText(fullUrl);
    setCopiedWebhook(true);
    toast.success('Webhook URL copied to clipboard');
    setTimeout(() => setCopiedWebhook(false), 2000);
  };

  if (isLoading) {
    return (
      <div className="bg-white border border-slate-200/70 rounded-2xl p-12 shadow-[0_2px_16px_rgba(15,23,42,0.03)] flex justify-center">
        <Loader2 className="w-6 h-6 animate-spin text-slate-400" />
      </div>
    );
  }

  const webhookFullUrl = typeof window !== 'undefined'
    ? `${window.location.origin}/api/v1/whatsapp-ai/webhook`
    : '/api/v1/whatsapp-ai/webhook';

  const isConnected = verifyStatus.valid || (config?.is_configured && !verifyStatus.tested);

  return (
    <form onSubmit={handleSave} className="space-y-4">
      {/* Meta Cloud API Credentials */}
      <section className="bg-white border border-slate-200/70 rounded-2xl p-5 sm:p-6 shadow-[0_2px_16px_rgba(15,23,42,0.03)] space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-bold text-slate-900">Meta Cloud API</h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Connect your official WhatsApp Business Cloud API credentials.
            </p>
          </div>
          {isConnected ? (
            <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-emerald-700 bg-emerald-50 px-3 py-1 rounded-full border border-emerald-200/80">
              <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
              Connected: {verifyStatus.details?.display_phone_number || config?.verified_phone || 'Active'}
            </span>
          ) : (
            <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-amber-700 bg-amber-50 px-3 py-1 rounded-full border border-amber-200/80">
              <span className="h-1.5 w-1.5 rounded-full bg-amber-500" />
              Not Configured
            </span>
          )}
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
          {/* Access Token */}
          <div className="space-y-1.5 md:col-span-2 lg:col-span-3">
            <div className="flex items-center justify-between">
              <label htmlFor="wa-token" className="block text-xs font-semibold text-slate-800">
                Permanent access token
              </label>
              {config?.masked_token && !formData.access_token && (
                <span className="text-[11px] font-mono text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded-full border border-emerald-200/80">
                  Saved: {config.masked_token}
                </span>
              )}
            </div>
            <div className="relative">
              <input
                id="wa-token"
                type={showToken ? 'text' : 'password'}
                value={formData.access_token}
                onChange={(e) => handleChange('access_token', e.target.value)}
                className="w-full rounded-xl border border-slate-200 bg-white py-2.5 pl-3.5 pr-10 text-sm font-mono text-slate-900 outline-none transition-all focus:border-blue-400 focus:ring-2 focus:ring-blue-500/15"
                placeholder={config?.masked_token ? 'Leave blank to keep saved token' : 'EAAL...'}
              />
              <button
                type="button"
                onClick={() => setShowToken(!showToken)}
                aria-label={showToken ? 'Hide token' : 'Show token'}
                className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 cursor-pointer"
              >
                {showToken ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
            <p className="text-[11px] text-slate-400">
              Requires <code className="text-slate-600 font-semibold">whatsapp_business_messaging</code> permission in Meta Business Suite.
            </p>
          </div>

          {/* Phone Number ID */}
          <div className="space-y-1.5">
            <label htmlFor="wa-phone-id" className="block text-xs font-semibold text-slate-800">
              Phone number ID
            </label>
            <input
              id="wa-phone-id"
              type="text"
              required
              value={formData.phone_number_id}
              onChange={(e) => handleChange('phone_number_id', e.target.value)}
              className="w-full rounded-xl border border-slate-200 bg-white py-2.5 px-3.5 text-sm font-mono text-slate-900 outline-none transition-all focus:border-blue-400 focus:ring-2 focus:ring-blue-500/15"
              placeholder="104829104812345"
            />
            <p className="text-[11px] text-slate-400">From Meta Developer Console &gt; API Setup.</p>
          </div>

          {/* WABA ID */}
          <div className="space-y-1.5">
            <label htmlFor="wa-waba-id" className="block text-xs font-semibold text-slate-800">
              WABA ID
            </label>
            <input
              id="wa-waba-id"
              type="text"
              value={formData.waba_id}
              onChange={(e) => handleChange('waba_id', e.target.value)}
              className="w-full rounded-xl border border-slate-200 bg-white py-2.5 px-3.5 text-sm font-mono text-slate-900 outline-none transition-all focus:border-blue-400 focus:ring-2 focus:ring-blue-500/15"
              placeholder="109283019283456"
            />
            <p className="text-[11px] text-slate-400">Used to sync approved Meta message templates.</p>
          </div>

          {/* Verify Token */}
          <div className="space-y-1.5">
            <label htmlFor="wa-verify-token" className="block text-xs font-semibold text-slate-800">
              Verify token
            </label>
            <input
              id="wa-verify-token"
              type="text"
              value={formData.verify_token}
              onChange={(e) => handleChange('verify_token', e.target.value)}
              className="w-full rounded-xl border border-slate-200 bg-white py-2.5 px-3.5 text-sm font-mono text-slate-900 outline-none transition-all focus:border-blue-400 focus:ring-2 focus:ring-blue-500/15"
              placeholder="leadfinder_verify_token"
            />
            <p className="text-[11px] text-slate-400">Must match your Meta App webhook verify token.</p>
          </div>
        </div>

        {/* Test connection row */}
        <div className="pt-2 flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={() => testMutation.mutate()}
            disabled={testMutation.isPending || (!formData.phone_number_id.trim() && !config?.phone_number_id)}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold transition-colors disabled:opacity-50 cursor-pointer"
          >
            {testMutation.isPending ? (
              <>
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                <span>Testing...</span>
              </>
            ) : (
              <>
                <ShieldCheck className="w-3.5 h-3.5 text-blue-600" />
                <span>Test connection</span>
              </>
            )}
          </button>

          {verifyStatus.tested && verifyStatus.valid && (
            <span className="text-xs font-medium text-emerald-700 flex items-center gap-1.5">
              <CheckCircle2 className="w-4 h-4 text-emerald-600" />
              Verified: {verifyStatus.details?.verified_name || verifyStatus.details?.display_phone_number}
            </span>
          )}

          {verifyStatus.tested && !verifyStatus.valid && (
            <span className="text-xs font-medium text-rose-600 flex items-center gap-1.5">
              <AlertCircle className="w-4 h-4 text-rose-500" />
              {verifyStatus.error || 'Connection test failed'}
            </span>
          )}
        </div>
      </section>

      {/* Webhook Callback Card */}
      <section className="bg-white border border-slate-200/70 rounded-2xl p-5 sm:p-6 shadow-[0_2px_16px_rgba(15,23,42,0.03)] space-y-3">
        <div>
          <h3 className="text-base font-bold text-slate-900">Webhook endpoint</h3>
          <p className="text-xs text-slate-500 mt-0.5">
            Paste this callback URL in Meta App Dashboard under WhatsApp &gt; Configuration.
          </p>
        </div>
        <div className="flex gap-2 max-w-2xl">
          <input
            type="text"
            readOnly
            value={webhookFullUrl}
            className="w-full rounded-xl border border-slate-200/80 bg-slate-100/80 py-2.5 px-3.5 text-xs font-mono text-slate-600 outline-none"
          />
          <button
            type="button"
            onClick={handleCopyWebhook}
            className="px-3.5 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-600 transition-colors flex items-center gap-1.5 text-xs font-semibold shrink-0 cursor-pointer"
          >
            {copiedWebhook ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
            <span>{copiedWebhook ? 'Copied' : 'Copy'}</span>
          </button>
        </div>
      </section>
    </form>
  );
}
