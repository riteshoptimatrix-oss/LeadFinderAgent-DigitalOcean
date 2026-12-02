'use client';

import React, { useState, useEffect, useRef } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useRouter } from 'next/navigation';
import api from '@/src/lib/axios';
import { useAuthStore } from '@/src/features/auth/store';
import EmailProviderGuide, { DetectedProviderPayload } from '@/src/components/settings/EmailProviderGuide';
import { EmailProviderBadge } from '@/src/components/common/EmailProviderBadge';
import SenderReadinessAndSuppression from '@/components/settings/SenderReadinessAndSuppression';
import {
  Loader2,
  Save,
  Mail,
  PenTool,
  Hash,
  Settings2,
  FileText,
  Send,
  Shield,
  CheckCircle2,
  AlertTriangle,
  XCircle,
  Eye,
  EyeOff,
  User,
  Radio,
  Lock,
  Sparkles,
  Server,
  ChevronDown,
  X,
  ArrowUpRight
} from 'lucide-react';
import { toast } from 'sonner';

type ConnectionStatus = 'NOT_CONFIGURED' | 'TESTING' | 'CONNECTED' | 'AUTH_FAILED' | 'CONNECTION_FAILED';

const AUTH_METHOD_LABELS: Record<string, string> = {
  app_password: 'App Password (Recommended for 2FA)',
  oauth2: 'OAuth2 Modern Auth',
  smtp_auth: 'SMTP Username & Password',
  proton_bridge: 'Proton Mail Bridge (Localhost)',
  unsupported: 'SMTP / IMAP Not Supported',
};

const AUTH_SHORT_LABELS: Record<string, string> = {
  app_password: 'App Password',
  oauth2: 'OAuth2',
  smtp_auth: 'SMTP Auth',
  proton_bridge: 'Proton Bridge',
  unsupported: 'Unsupported',
};

function ToggleRow({
  label,
  description,
  checked,
  onChange,
  icon: Icon,
}: {
  label: string;
  description: string;
  checked: boolean;
  onChange: (val: boolean) => void;
  icon: React.ComponentType<{ className?: string }>;
}) {
  return (
    <div className="flex items-center justify-between p-4 hover:bg-slate-50/70 rounded-xl transition-colors">
      <div className="flex items-center gap-3.5">
        <div className="w-9 h-9 rounded-full bg-slate-50 border border-slate-200/80 flex items-center justify-center text-slate-500 shrink-0">
          <Icon className="w-4 h-4" />
        </div>
        <div>
          <p className="text-xs sm:text-sm font-bold text-slate-900">{label}</p>
          <p className="text-xs text-slate-500 mt-0.5">{description}</p>
        </div>
      </div>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        onClick={() => onChange(!checked)}
        className={`relative inline-flex h-6 w-11 flex-shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out focus:outline-none focus:ring-4 focus:ring-blue-500/15 ${checked ? 'bg-blue-600' : 'bg-slate-200'}`}
      >
        <span
          className={`pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white shadow ring-0 transition duration-200 ease-in-out ${checked ? 'translate-x-5' : 'translate-x-0'}`}
        />
      </button>
    </div>
  );
}

const inputClass =
  'w-full rounded-xl border border-slate-200/80 bg-slate-50/60 focus:bg-white py-2.5 text-xs sm:text-sm text-slate-900 outline-none transition-all focus:border-blue-400 focus:ring-2 focus:ring-blue-500/15 disabled:opacity-60';

const labelClass = 'block text-[11px] font-bold text-slate-500 uppercase tracking-wider mb-1.5';

export default function EmailSettings({ setHasUnsavedChanges }: { setHasUnsavedChanges: (val: boolean) => void }) {
  const router = useRouter();
  const queryClient = useQueryClient();
  const authUser = useAuthStore((state) => state.user);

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
    refetchOnWindowFocus: false,
  });

  const rawEmail = userProfile?.email || authUser?.email || '';
  const accountEmail = (typeof rawEmail === 'string' ? rawEmail : '').trim().toLowerCase();

  const [showPassword, setShowPassword] = useState(false);
  const [testError, setTestError] = useState<string | null>(null);
  const [imapTestResult, setImapTestResult] = useState<{ success: boolean; message: string } | null>(null);
  const [popTestResult, setPopTestResult] = useState<{ success: boolean; message: string } | null>(null);
  const [testImap, setTestImap] = useState(true);
  const [testPop, setTestPop] = useState(false);
  const [showImapConfig, setShowImapConfig] = useState(false);
  const [showAdvancedServer, setShowAdvancedServer] = useState(false);
  const [status, setStatus] = useState<ConnectionStatus>('NOT_CONFIGURED');
  const [showSampleModal, setShowSampleModal] = useState(false);
  const [sampleRecipient, setSampleRecipient] = useState('');
  const [detectedProvider, setDetectedProvider] = useState<DetectedProviderPayload | null>(null);
  const [isDetecting, setIsDetecting] = useState(false);
  const hasInitializedRef = useRef(false);

  const [settings, setSettings] = useState({
    smtp_host: 'smtp.gmail.com',
    smtp_port: 587 as number | string,
    smtp_user: '',
    smtp_pass: '',
    smtp_encryption: 'TLS',
    smtp_from_email: '',
    smtp_sender_name: '',
    imap_host: 'imap.gmail.com',
    imap_port: 993 as number | string,
    imap_encryption: 'SSL',
    pop_host: 'pop.gmail.com',
    pop_port: 995 as number | string,
    pop_encryption: 'SSL',
    auth_method: 'app_password',
    detected_provider_id: 'gmail',
    daily_limit: 500 as number | string,
    signature: 'Best regards,\nThe Growth Team\nwww.example.com',
    track_opens: true,
    has_password: false,
    smtp_status: 'NOT_CONFIGURED'
  });
  const [originalSettings, setOriginalSettings] = useState<any>(null);

  const { data: smtpData, isLoading } = useQuery({
    queryKey: ['smtpSettings'],
    queryFn: async () => {
      try {
        const res = await api.get('/settings/smtp');
        return res.data;
      } catch {
        const res = await api.get('/users/me');
        return res.data?.email_settings || null;
      }
    }
  });

  useEffect(() => {
    if (smtpData) {
      const effEmail = (smtpData.smtp_user || accountEmail || '').trim().toLowerCase();
      const detProvider = smtpData.detected_provider?.provider;
      const isUnconfiguredKnown =
        !smtpData.has_password &&
        smtpData.smtp_status === 'NOT_CONFIGURED' &&
        smtpData.detected_provider?.is_known_provider &&
        detProvider?.smtp?.supported &&
        detProvider?.smtp?.host;

      const loaded = {
        smtp_host: isUnconfiguredKnown ? detProvider.smtp.host : (smtpData.smtp_host || 'smtp.gmail.com'),
        smtp_port: isUnconfiguredKnown ? (detProvider.smtp.port || 587) : (smtpData.smtp_port || 587),
        smtp_user: effEmail,
        smtp_pass: '',
        smtp_encryption: isUnconfiguredKnown ? (detProvider.smtp.encryption || 'TLS') : (smtpData.smtp_encryption || 'TLS'),
        smtp_from_email: smtpData.smtp_from_email || smtpData.from_email || effEmail,
        smtp_sender_name: smtpData.smtp_sender_name || '',
        imap_host: smtpData.imap_host || '',
        imap_port: smtpData.imap_port || 993,
        imap_encryption: smtpData.imap_encryption || 'SSL',
        pop_host: smtpData.pop_host || '',
        pop_port: smtpData.pop_port || 995,
        pop_encryption: smtpData.pop_encryption || 'SSL',
        auth_method: smtpData.auth_method || 'app_password',
        detected_provider_id: smtpData.detected_provider?.provider_id || 'custom_domain',
        daily_limit: smtpData.daily_limit || 500,
        signature: smtpData.signature || 'Best regards,\nThe Growth Team\nwww.example.com',
        track_opens: smtpData.track_opens !== undefined ? smtpData.track_opens : true,
        has_password: !!smtpData.has_password,
        smtp_status: smtpData.smtp_status || 'NOT_CONFIGURED'
      };
      setSettings(loaded);
      setOriginalSettings(loaded);
      setStatus(loaded.smtp_status as ConnectionStatus);
      if (smtpData.detected_provider) {
        setDetectedProvider(smtpData.detected_provider);
      }
      if (effEmail) {
        setSampleRecipient(effEmail);
      }
      hasInitializedRef.current = true;
    } else if (accountEmail && !hasInitializedRef.current) {
      setSettings((prev) => ({
        ...prev,
        smtp_user: accountEmail,
        smtp_from_email: prev.smtp_from_email || accountEmail
      }));
      setSampleRecipient(accountEmail);
    }
  }, [smtpData, accountEmail]);

  // Dynamic provider detection whenever email changes
  useEffect(() => {
    const emailVal = settings.smtp_user.trim().toLowerCase();
    if (!emailVal || !emailVal.includes('@')) return;

    const timer = setTimeout(async () => {
      try {
        setIsDetecting(true);
        const res = await api.get('/settings/email-provider/detect', { params: { email: emailVal } });
        const payload: DetectedProviderPayload = res.data;
        setDetectedProvider(payload);

        const pInfo = payload?.provider;
        if (pInfo) {
          setSettings((prev) => {
            const providerChanged = prev.detected_provider_id !== payload.provider_id;
            const shouldAutoPopulate =
              providerChanged ||
              !prev.smtp_host ||
              (!prev.has_password && payload.is_known_provider && pInfo.smtp?.supported && pInfo.smtp?.host && prev.smtp_host !== pInfo.smtp.host);

            if (!shouldAutoPopulate) {
              return prev;
            }
            return {
              ...prev,
              detected_provider_id: payload.provider_id || 'custom_domain',
              smtp_host: pInfo.smtp?.supported && pInfo.smtp?.host ? pInfo.smtp.host : prev.smtp_host,
              smtp_port: pInfo.smtp?.supported && pInfo.smtp?.port ? pInfo.smtp.port : prev.smtp_port,
              smtp_encryption: pInfo.smtp?.supported && pInfo.smtp?.encryption ? pInfo.smtp.encryption : prev.smtp_encryption,
              imap_host: pInfo.imap?.supported ? pInfo.imap.host : '',
              imap_port: pInfo.imap?.port || 993,
              imap_encryption: pInfo.imap?.encryption || 'SSL',
              pop_host: pInfo.pop?.supported ? pInfo.pop.host : '',
              pop_port: pInfo.pop?.port || 995,
              pop_encryption: pInfo.pop?.encryption || 'SSL',
              auth_method: pInfo.recommended_auth || prev.auth_method,
            };
          });
        }
      } catch {
        // Silent fallback if detection fails temporarily
      } finally {
        setIsDetecting(false);
      }
    }, 350);

    return () => clearTimeout(timer);
  }, [settings.smtp_user]);

  const handleChange = (key: string, value: any) => {
    setSettings((prev) => {
      const updated = { ...prev, [key]: value };
      if (key === 'smtp_port') {
        const p = parseInt(String(value), 10);
        if (p === 465 && !['SSL', 'SMTPS'].includes(prev.smtp_encryption)) {
          updated.smtp_encryption = 'SSL';
        } else if (p === 587 && !['TLS', 'STARTTLS'].includes(prev.smtp_encryption)) {
          updated.smtp_encryption = 'TLS';
        }
      }
      if (key === 'smtp_encryption') {
        const curPort = Number(prev.smtp_port);
        if ((value === 'SSL' || value === 'SMTPS') && curPort === 587) {
          updated.smtp_port = 465;
        } else if ((value === 'TLS' || value === 'STARTTLS') && curPort === 465) {
          updated.smtp_port = 587;
        }
      }
      if (key === 'smtp_user' && (!prev.smtp_from_email || prev.smtp_from_email === prev.smtp_user)) {
        updated.smtp_from_email = value;
      }
      return updated;
    });
  };

  useEffect(() => {
    if (originalSettings) {
      const isDirty =
        settings.smtp_pass.trim() !== '' ||
        settings.smtp_user !== originalSettings.smtp_user ||
        settings.smtp_host !== originalSettings.smtp_host ||
        Number(settings.smtp_port || 587) !== Number(originalSettings.smtp_port) ||
        settings.smtp_encryption !== originalSettings.smtp_encryption ||
        settings.smtp_from_email !== originalSettings.smtp_from_email ||
        settings.smtp_sender_name !== originalSettings.smtp_sender_name ||
        settings.imap_host !== originalSettings.imap_host ||
        Number(settings.imap_port || 993) !== Number(originalSettings.imap_port) ||
        settings.imap_encryption !== originalSettings.imap_encryption ||
        settings.pop_host !== originalSettings.pop_host ||
        Number(settings.pop_port || 995) !== Number(originalSettings.pop_port) ||
        settings.pop_encryption !== originalSettings.pop_encryption ||
        settings.auth_method !== originalSettings.auth_method ||
        Number(settings.daily_limit || 500) !== Number(originalSettings.daily_limit) ||
        settings.signature !== originalSettings.signature ||
        settings.track_opens !== originalSettings.track_opens;

      setHasUnsavedChanges(isDirty);
    }
  }, [settings, originalSettings, setHasUnsavedChanges]);

  // Test Connection Mutation
  const testMutation = useMutation({
    mutationFn: async ({ sendTest = false, recipient = '' }: { sendTest?: boolean; recipient?: string }) => {
      setTestError(null);
      setImapTestResult(null);
      setPopTestResult(null);
      setStatus('TESTING');

      const effUser = settings.smtp_user.trim().toLowerCase() || accountEmail;
      const payload = {
        smtp_host: settings.smtp_host,
        smtp_port: Number(settings.smtp_port) || 587,
        smtp_user: effUser,
        smtp_pass: settings.smtp_pass.trim() || undefined,
        smtp_encryption: settings.smtp_encryption,
        smtp_from_email: settings.smtp_from_email || effUser,
        smtp_sender_name: settings.smtp_sender_name,
        imap_host: settings.imap_host || undefined,
        imap_port: Number(settings.imap_port) || 993,
        imap_encryption: settings.imap_encryption || 'SSL',
        test_imap: testImap && !!settings.imap_host,
        pop_host: settings.pop_host || undefined,
        pop_port: Number(settings.pop_port) || 995,
        pop_encryption: settings.pop_encryption || 'SSL',
        test_pop: testPop && !!settings.pop_host,
        send_test: sendTest,
        recipient: sendTest ? (recipient || effUser) : undefined
      };

      const res = await api.post('/settings/smtp/test', payload);
      return res.data;
    },
    onSuccess: (data) => {
      if (data?.imap_tested) {
        setImapTestResult({
          success: !!data.imap_success,
          message: data.imap_message || (data.imap_success ? 'IMAP Verified' : 'IMAP Failed')
        });
      }
      if (data?.pop_tested) {
        setPopTestResult({
          success: !!data.pop_success,
          message: data.pop_message || (data.pop_success ? 'POP3 Verified' : 'POP3 Failed')
        });
      }
      if (data?.success) {
        setStatus('CONNECTED');
        setTestError(null);
        setShowSampleModal(false);
        toast.success(data?.message || 'SMTP Connection & Authentication Verified!', {
          icon: <CheckCircle2 className="w-5 h-5 text-emerald-600" />
        });
        queryClient.invalidateQueries({ queryKey: ['smtpSettings'] });
        queryClient.invalidateQueries({ queryKey: ['email-ai-smtp'] });
        window.dispatchEvent(new CustomEvent('email-ai-live-event'));
        try {
          const bc = new BroadcastChannel('leadfinder_smtp_sync');
          bc.postMessage({ type: 'SMTP_UPDATED' });
          bc.close();
        } catch { }
      } else {
        const nextStatus = data?.status === 'AUTH_FAILED' ? 'AUTH_FAILED' : 'CONNECTION_FAILED';
        setStatus(nextStatus);
        const err = data?.error || data?.message || 'SMTP Connection Test Failed';
        setTestError(err);
        toast.error(err);
      }
    },
    onError: (error: any) => {
      const detail = error?.response?.data?.detail || error?.message || 'Connection test failed.';
      const isAuth = detail.toLowerCase().includes('auth') || detail.includes('535') || detail.toLowerCase().includes('password');
      const nextStatus = isAuth ? 'AUTH_FAILED' : 'CONNECTION_FAILED';
      setStatus(nextStatus);
      setTestError(detail);
      toast.error(detail);
    }
  });

  // Save Configuration Mutation
  const saveMutation = useMutation({
    mutationFn: async (payload: any) => {
      const res = await api.put('/settings/smtp', payload);
      return res.data;
    },
    onSuccess: (data) => {
      toast.success('Email Configuration & Credentials saved successfully!');
      const effEmail = data?.smtp_user || settings.smtp_user || accountEmail;
      const nextStatus = (data?.smtp_status || settings.smtp_status || 'NOT_CONFIGURED') as ConnectionStatus;
      const updated = {
        ...settings,
        smtp_port: Number(settings.smtp_port) || 587,
        imap_port: Number(settings.imap_port) || 993,
        pop_port: Number(settings.pop_port) || 995,
        daily_limit: Number(settings.daily_limit) || 500,
        smtp_user: effEmail,
        smtp_pass: '',
        has_password: !!data?.has_password,
        smtp_status: nextStatus
      };
      setSettings(updated);
      setOriginalSettings(updated);
      setStatus(nextStatus);
      if (data?.detected_provider) {
        setDetectedProvider(data.detected_provider);
      }
      setHasUnsavedChanges(false);
      queryClient.invalidateQueries({ queryKey: ['smtpSettings'] });
      queryClient.invalidateQueries({ queryKey: ['userProfile'] });
      queryClient.invalidateQueries({ queryKey: ['email-ai-smtp'] });
      window.dispatchEvent(new CustomEvent('email-ai-live-event'));
      try {
        const bc = new BroadcastChannel('leadfinder_smtp_sync');
        bc.postMessage({ type: 'SMTP_UPDATED' });
        bc.close();
      } catch { }
    },
    onError: (error: any) => {
      const msg = error?.response?.data?.detail || 'Failed to save email configuration.';
      toast.error(msg);
    }
  });

  const providerInfo = detectedProvider?.provider;
  const isUnsupportedProvider = detectedProvider?.provider_id === 'tuta' || providerInfo?.smtp?.supported === false;
  const supportedAuthMethods =
    providerInfo?.auth_methods && providerInfo.auth_methods.length > 0
      ? providerInfo.auth_methods
      : ['smtp_auth', 'app_password', 'oauth2'];
  const authMethodOptions = supportedAuthMethods.map((method) => ({
    value: method,
    label: AUTH_METHOD_LABELS[method] || method,
  }));
  const effectiveAuthMethod = supportedAuthMethods.includes(settings.auth_method)
    ? settings.auth_method
    : supportedAuthMethods[0];

  const executeSave = () => {
    const effUser = settings.smtp_user.trim().toLowerCase() || accountEmail;
    if (isUnsupportedProvider) {
      toast.error(`${detectedProvider?.provider_name || 'This provider'} does not support direct SMTP/IMAP. Please configure a supported email provider.`);
      return;
    }
    if (!settings.smtp_host.trim()) {
      toast.error('SMTP Host is required (e.g. smtp.gmail.com)');
      return;
    }
    if (!effUser) {
      toast.error('Email Address (Username) is required.');
      return;
    }
    if (!settings.smtp_pass.trim() && !settings.has_password) {
      toast.error('Please enter your Password / App Password.');
      return;
    }

    const payload = {
      smtp_host: settings.smtp_host.trim(),
      smtp_port: Number(settings.smtp_port) || 587,
      smtp_user: effUser,
      smtp_pass: settings.smtp_pass.trim() || undefined,
      smtp_encryption: settings.smtp_encryption,
      smtp_from_email: settings.smtp_from_email.trim() || effUser,
      smtp_sender_name: settings.smtp_sender_name.trim(),
      imap_host: settings.imap_host.trim(),
      imap_port: Number(settings.imap_port) || 993,
      imap_encryption: settings.imap_encryption || 'SSL',
      pop_host: settings.pop_host.trim(),
      pop_port: Number(settings.pop_port) || 995,
      pop_encryption: settings.pop_encryption || 'SSL',
      auth_method: effectiveAuthMethod,
      detected_provider_id: detectedProvider?.provider_id || settings.detected_provider_id,
      daily_limit: Number(settings.daily_limit) || 500,
      signature: settings.signature,
      track_opens: settings.track_opens
    };

    saveMutation.mutate(payload);
  };

  const executeSaveRef = useRef(executeSave);
  executeSaveRef.current = executeSave;

  const originalSettingsRef = useRef(originalSettings);
  originalSettingsRef.current = originalSettings;

  useEffect(() => {
    const handleGlobalSave = (e: any) => {
      if (e.detail?.tab === 'email') {
        executeSaveRef.current();
      }
    };
    const handleGlobalReset = (e: any) => {
      if (e.detail?.tab === 'email' && originalSettingsRef.current) {
        setSettings(originalSettingsRef.current);
        setTestError(null);
        setImapTestResult(null);
        setPopTestResult(null);
        setStatus((originalSettingsRef.current.smtp_status || 'NOT_CONFIGURED') as ConnectionStatus);
        setHasUnsavedChanges(false);
      }
    };
    window.addEventListener('save-active-settings-tab', handleGlobalSave);
    window.addEventListener('reset-active-settings-tab', handleGlobalReset);
    return () => {
      window.removeEventListener('save-active-settings-tab', handleGlobalSave);
      window.removeEventListener('reset-active-settings-tab', handleGlobalReset);
    };
  }, [setHasUnsavedChanges]);

  const handleTestClick = (e: React.MouseEvent) => {
    e.preventDefault();
    const effUser = settings.smtp_user.trim().toLowerCase() || accountEmail;
    if (isUnsupportedProvider) {
      toast.error(`${detectedProvider?.provider_name || 'This provider'} does not support direct SMTP/IMAP.`);
      return;
    }
    if (!settings.smtp_host.trim()) {
      toast.error('Please enter an SMTP Host');
      return;
    }
    if (!effUser) {
      toast.error('Please enter your Email Address (Username)');
      return;
    }
    if (!settings.smtp_pass.trim() && !settings.has_password) {
      toast.error('Please enter your Password / App Password');
      return;
    }
    testMutation.mutate({ sendTest: false });
  };

  const handleSendSampleEmail = () => {
    const trimmed = sampleRecipient.trim();
    if (!trimmed || !trimmed.includes('@')) {
      toast.error('Please enter a valid recipient email address.');
      return;
    }
    testMutation.mutate({ sendTest: true, recipient: trimmed });
  };

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    executeSave();
  };

  const getStatusMeta = () => {
    switch (status) {
      case 'CONNECTED':
        return {
          label: 'Connected',
          dot: 'bg-emerald-500',
          badge: 'text-emerald-700 bg-emerald-50 border-emerald-200/80',
          icon: null,
        };
      case 'TESTING':
        return {
          label: 'Verifying...',
          dot: 'bg-blue-500 animate-pulse',
          badge: 'text-blue-700 bg-blue-50 border-blue-200/80',
          icon: <Loader2 className="h-3 w-3 animate-spin text-blue-600" />,
        };
      case 'AUTH_FAILED':
        return {
          label: 'Auth Failed',
          dot: 'bg-rose-500',
          badge: 'text-rose-700 bg-rose-50 border-rose-200/80',
          icon: <XCircle className="h-3.5 w-3.5 text-rose-500" />,
        };
      case 'CONNECTION_FAILED':
        return {
          label: 'Connection Failed',
          dot: 'bg-amber-500',
          badge: 'text-amber-700 bg-amber-50 border-amber-200/80',
          icon: <AlertTriangle className="h-3.5 w-3.5 text-amber-500" />,
        };
      default:
        return {
          label: 'Not Configured',
          dot: 'bg-slate-400',
          badge: 'text-slate-600 bg-slate-50 border-slate-200/80',
          icon: null,
        };
    }
  };

  const statusMeta = getStatusMeta();

  const renderStatusBadge = () => (
    <span className={`inline-flex items-center gap-1.5 text-xs font-semibold px-3 py-1 rounded-full border ${statusMeta.badge}`}>
      {statusMeta.icon || <span className={`w-1.5 h-1.5 rounded-full ${statusMeta.dot}`} />}
      <span>{statusMeta.label}</span>
    </span>
  );

  if (isLoading) {
    return (
      <div className="flex flex-col items-center justify-center py-20 gap-3">
        <div className="w-8 h-8 border-2 border-blue-600 border-t-transparent rounded-full animate-spin" />
        <p className="text-xs font-medium text-slate-500">Loading Mail Sender configuration...</p>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {/* Two-Column Layout: Left = Helpful Setup Guide, Right = Simple Email Connection */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* RIGHT (PRIMARY) SECTION — CONNECT YOUR EMAIL */}
        <div className="lg:col-span-7 lg:order-1 space-y-4">
          <form onSubmit={handleSave}>
            <section className="bg-white rounded-2xl border border-slate-200/70 shadow-[0_2px_16px_rgba(15,23,42,0.03)] overflow-hidden">
              <div className="border-b border-slate-100 px-5 sm:px-6 py-4 bg-slate-50/50 flex flex-wrap justify-between items-center gap-3">
                <div>
                  <h2 className="text-sm font-bold text-slate-900">Connect Your Email</h2>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Enter your email and password — server settings are detected automatically.
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  {detectedProvider && (
                    <div className="bg-white border border-slate-200/80 rounded-full px-2.5 py-1">
                      <EmailProviderBadge
                        providerName={detectedProvider.provider_name}
                        logoKey={detectedProvider.logo_key}
                        detectionStatus={detectedProvider.detection_status}
                        detectionMethod={detectedProvider.detection_method}
                        showStatus={false}
                        compact={true}
                      />
                    </div>
                  )}
                  {renderStatusBadge()}
                </div>
              </div>

              <div className="p-5 sm:p-6 space-y-5">
                {/* Primary Everyday Fields (2x2 Grid) */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-5">
                  {/* Email Address */}
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between">
                      <label htmlFor="email-smtp-user" className="block text-xs font-semibold text-slate-800">
                        Email Address
                      </label>
                      {isDetecting && (
                        <span className="inline-flex items-center gap-1 text-[11px] font-medium text-blue-600">
                          <Loader2 className="w-3 h-3 animate-spin" /> Detecting...
                        </span>
                      )}
                    </div>
                    <div className="relative">
                      <Mail className="absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400 pointer-events-none" />
                      <input
                        id="email-smtp-user"
                        type="email"
                        autoComplete="email"
                        value={settings.smtp_user}
                        onChange={(e) => handleChange('smtp_user', e.target.value)}
                        className={`${inputClass} pl-10 pr-4`}
                        placeholder="you@gmail.com"
                      />
                    </div>
                    <p className="text-[11px] text-slate-400">
                      Your Gmail, Outlook, Zoho, or custom domain email.
                    </p>
                  </div>

                  {/* Password / App Password */}
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between">
                      <label htmlFor="email-smtp-pass" className="block text-xs font-semibold text-slate-800">
                        {effectiveAuthMethod === 'app_password' ? 'App Password' : 'Password'}
                      </label>
                      {settings.has_password ? (
                        <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-emerald-700 bg-emerald-50 border border-emerald-200/80 px-2 py-0.5 rounded-full">
                          <CheckCircle2 className="w-3 h-3 text-emerald-600" /> Saved
                        </span>
                      ) : (
                        <span className="inline-flex items-center text-[10px] font-semibold text-amber-700 bg-amber-50 border border-amber-200/80 px-2 py-0.5 rounded-full">
                          Not Set
                        </span>
                      )}
                    </div>
                    <div className="relative">
                      <Lock className="absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400 pointer-events-none" />
                      <input
                        id="email-smtp-pass"
                        type={showPassword ? 'text' : 'password'}
                        value={settings.smtp_pass}
                        onChange={(e) => handleChange('smtp_pass', e.target.value)}
                        disabled={isUnsupportedProvider}
                        className={`${inputClass} pl-10 pr-10 font-mono`}
                        placeholder={
                          settings.has_password
                            ? '•••••••••••• (Leave blank to keep)'
                            : effectiveAuthMethod === 'app_password'
                              ? '16-character App Password'
                              : 'Enter password'
                        }
                      />
                      <button
                        type="button"
                        onClick={() => setShowPassword(!showPassword)}
                        className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 p-1 rounded-full hover:bg-slate-100 transition-colors cursor-pointer"
                        title={showPassword ? 'Hide password' : 'Show password'}
                      >
                        {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                      </button>
                    </div>
                    <p className="text-[11px] text-slate-400">
                      {effectiveAuthMethod === 'app_password'
                        ? 'Use an App Password from your provider security settings.'
                        : 'Encrypted securely before saving.'}
                    </p>
                  </div>

                  {/* Sender Display Name */}
                  <div className="space-y-1.5">
                    <label htmlFor="email-sender-name" className="block text-xs font-semibold text-slate-800">
                      Sender Name
                    </label>
                    <div className="relative">
                      <User className="absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400 pointer-events-none" />
                      <input
                        id="email-sender-name"
                        type="text"
                        value={settings.smtp_sender_name}
                        onChange={(e) => handleChange('smtp_sender_name', e.target.value)}
                        placeholder="e.g. Ritesh | OptiMatrix"
                        className={`${inputClass} pl-10 pr-4`}
                      />
                    </div>
                    <p className="text-[11px] text-slate-400">
                      The name recipients see in their inbox.
                    </p>
                  </div>

                  {/* Sender Email (From) */}
                  <div className="space-y-1.5">
                    <label htmlFor="email-from-addr" className="block text-xs font-semibold text-slate-800">
                      Reply-To / From Email
                    </label>
                    <div className="relative">
                      <Send className="absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400 pointer-events-none" />
                      <input
                        id="email-from-addr"
                        type="email"
                        value={settings.smtp_from_email}
                        onChange={(e) => handleChange('smtp_from_email', e.target.value)}
                        placeholder={settings.smtp_user || 'Same as login email'}
                        className={`${inputClass} pl-10 pr-4`}
                      />
                    </div>
                    <p className="text-[11px] text-slate-400">
                      Optional — defaults to your Email Address.
                    </p>
                  </div>
                </div>

                {/* Collapsible Advanced Server Settings (SMTP, Auth, IMAP, POP3) */}
                <div className="pt-2 border-t border-slate-100">
                  <button
                    type="button"
                    onClick={() => setShowAdvancedServer((v) => !v)}
                    className="inline-flex items-center gap-2 text-xs font-semibold text-slate-600 hover:text-blue-600 transition-colors cursor-pointer py-1"
                  >
                    <Settings2 className="w-3.5 h-3.5 text-blue-600" />
                    <span>
                      {showAdvancedServer ? 'Hide advanced server settings' : 'Advanced server settings'}
                    </span>
                    {!showAdvancedServer && settings.smtp_host && (
                      <span className="text-[11px] font-normal text-slate-400 font-mono">
                        ({settings.smtp_host}:{settings.smtp_port || 587})
                      </span>
                    )}
                    <ChevronDown className={`w-3.5 h-3.5 text-slate-400 transition-transform ${showAdvancedServer ? 'rotate-180' : ''}`} />
                  </button>

                  {showAdvancedServer && (
                    <div className="mt-3 p-4 rounded-xl bg-slate-50/70 border border-slate-200/70 space-y-4">
                      {/* Auth Method + SMTP Host/Port/Encryption */}
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                        <div>
                          <label className={labelClass}>Authentication Method</label>
                          <div className="relative">
                            <Shield className="absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400 pointer-events-none" />
                            <select
                              value={effectiveAuthMethod}
                              onChange={(e) => handleChange('auth_method', e.target.value)}
                              disabled={isUnsupportedProvider}
                              className={`${inputClass} pl-10 pr-4 bg-white`}
                            >
                              {authMethodOptions.map((opt) => (
                                <option key={opt.value} value={opt.value}>
                                  {opt.label}
                                </option>
                              ))}
                            </select>
                          </div>
                          {effectiveAuthMethod === 'oauth2' && (
                            <p className="mt-1 text-[11px] text-amber-700">
                              OAuth2 requires server credentials; use App Password if not configured.
                            </p>
                          )}
                        </div>

                        <div>
                          <label className={labelClass}>SMTP Encryption</label>
                          <select
                            value={settings.smtp_encryption}
                            onChange={(e) => handleChange('smtp_encryption', e.target.value)}
                            className={`${inputClass} px-3 bg-white`}
                          >
                            <option value="TLS">TLS (Port 587)</option>
                            <option value="STARTTLS">STARTTLS (Port 587)</option>
                            <option value="SSL">SSL / TLS (Port 465)</option>
                            <option value="SMTPS">SMTPS (Port 465)</option>
                            <option value="AUTO">Auto-Negotiate</option>
                            <option value="NONE">None / Plaintext</option>
                          </select>
                        </div>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
                        <div className="sm:col-span-2">
                          <label className={labelClass}>SMTP Host</label>
                          <div className="relative">
                            <Server className="absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400 pointer-events-none" />
                            <input
                              type="text"
                              value={settings.smtp_host}
                              onChange={(e) => handleChange('smtp_host', e.target.value)}
                              placeholder="smtp.gmail.com"
                              className={`${inputClass} pl-10 pr-4 font-mono bg-white`}
                            />
                          </div>
                        </div>

                        <div>
                          <label className={labelClass}>SMTP Port</label>
                          <div className="relative">
                            <Hash className="absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400 pointer-events-none" />
                            <input
                              type="number"
                              value={settings.smtp_port}
                              onChange={(e) => handleChange('smtp_port', e.target.value === '' ? '' : parseInt(e.target.value, 10))}
                              onBlur={() => {
                                if (!settings.smtp_port) handleChange('smtp_port', 587);
                              }}
                              placeholder="587"
                              className={`${inputClass} pl-10 pr-3 bg-white`}
                            />
                          </div>
                        </div>
                      </div>

                      {/* Optional IMAP & POP3 */}
                      <div className="pt-2 border-t border-slate-200/70">
                        <button
                          type="button"
                          onClick={() => setShowImapConfig((v) => !v)}
                          className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-600 hover:text-slate-900 cursor-pointer"
                        >
                          <span>{showImapConfig ? 'Hide IMAP & POP3 settings' : 'Configure IMAP & POP3 (optional)'}</span>
                          <ChevronDown className={`w-3.5 h-3.5 text-slate-400 transition-transform ${showImapConfig ? 'rotate-180' : ''}`} />
                        </button>

                        {showImapConfig && (
                          <div className="mt-3 space-y-3">
                            <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
                              <div className="sm:col-span-2">
                                <label className={labelClass}>IMAP Host</label>
                                <input
                                  type="text"
                                  value={settings.imap_host}
                                  onChange={(e) => handleChange('imap_host', e.target.value)}
                                  placeholder="imap.gmail.com"
                                  className="w-full rounded-xl border border-slate-200/80 bg-white py-2 px-3 text-xs font-mono text-slate-900 outline-none focus:border-blue-400 focus:ring-2 focus:ring-blue-500/15"
                                />
                              </div>
                              <div>
                                <label className={labelClass}>IMAP Port</label>
                                <input
                                  type="number"
                                  value={settings.imap_port}
                                  onChange={(e) => handleChange('imap_port', e.target.value === '' ? '' : parseInt(e.target.value, 10))}
                                  onBlur={() => {
                                    if (!settings.imap_port) handleChange('imap_port', 993);
                                  }}
                                  className="w-full rounded-xl border border-slate-200/80 bg-white py-2 px-3 text-xs text-slate-900 outline-none focus:border-blue-400 focus:ring-2 focus:ring-blue-500/15"
                                />
                              </div>
                              <div>
                                <label className={labelClass}>IMAP Encryption</label>
                                <select
                                  value={settings.imap_encryption}
                                  onChange={(e) => handleChange('imap_encryption', e.target.value)}
                                  className="w-full rounded-xl border border-slate-200/80 bg-white py-2 px-2.5 text-xs text-slate-900 outline-none focus:border-blue-400 focus:ring-2 focus:ring-blue-500/15"
                                >
                                  <option value="SSL">SSL / TLS (Port 993)</option>
                                  <option value="IMAPS">IMAPS (Port 993)</option>
                                  <option value="STARTTLS">STARTTLS (Port 143)</option>
                                  <option value="TLS">TLS (Port 143)</option>
                                  <option value="AUTO">Auto-Negotiate</option>
                                  <option value="NONE">None / Plaintext</option>
                                </select>
                              </div>
                            </div>

                            <div className="pt-2 border-t border-slate-200/60 grid grid-cols-1 sm:grid-cols-4 gap-3">
                              <div className="sm:col-span-2">
                                <label className={labelClass}>POP3 Host</label>
                                <input
                                  type="text"
                                  value={settings.pop_host}
                                  onChange={(e) => handleChange('pop_host', e.target.value)}
                                  placeholder="pop.gmail.com"
                                  className="w-full rounded-xl border border-slate-200/80 bg-white py-2 px-3 text-xs font-mono text-slate-900 outline-none focus:border-blue-400 focus:ring-2 focus:ring-blue-500/15"
                                />
                              </div>
                              <div>
                                <label className={labelClass}>POP3 Port</label>
                                <input
                                  type="number"
                                  value={settings.pop_port}
                                  onChange={(e) => handleChange('pop_port', e.target.value === '' ? '' : parseInt(e.target.value, 10))}
                                  onBlur={() => {
                                    if (!settings.pop_port) handleChange('pop_port', 995);
                                  }}
                                  className="w-full rounded-xl border border-slate-200/80 bg-white py-2 px-3 text-xs text-slate-900 outline-none focus:border-blue-400 focus:ring-2 focus:ring-blue-500/15"
                                />
                              </div>
                              <div>
                                <label className={labelClass}>POP3 Encryption</label>
                                <select
                                  value={settings.pop_encryption}
                                  onChange={(e) => handleChange('pop_encryption', e.target.value)}
                                  className="w-full rounded-xl border border-slate-200/80 bg-white py-2 px-2.5 text-xs text-slate-900 outline-none focus:border-blue-400 focus:ring-2 focus:ring-blue-500/15"
                                >
                                  <option value="SSL">SSL / TLS (Port 995)</option>
                                  <option value="POP3S">POP3S (Port 995)</option>
                                  <option value="STARTTLS">STARTTLS (Port 110)</option>
                                  <option value="TLS">TLS (Port 110)</option>
                                  <option value="AUTO">Auto-Negotiate</option>
                                  <option value="NONE">None / Plaintext</option>
                                </select>
                              </div>
                            </div>
                          </div>
                        )}
                      </div>
                    </div>
                  )}
                </div>

                {/* Test Error / Diagnostic Banners */}
                {testError && (
                  <div className="p-3.5 rounded-xl bg-rose-50 border border-rose-200/80 text-rose-800 text-xs flex items-start gap-2.5">
                    <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                    <div className="space-y-0.5 flex-1">
                      <div className="font-bold">Connection failed</div>
                      <div className="text-rose-700 leading-relaxed">{testError}</div>
                    </div>
                  </div>
                )}

                {imapTestResult && (
                  <div
                    className={`p-3 rounded-xl border text-xs flex items-center gap-2 ${imapTestResult.success
                      ? 'bg-emerald-50 border-emerald-200/80 text-emerald-800'
                      : 'bg-amber-50 border-amber-200/80 text-amber-800'
                      }`}
                  >
                    {imapTestResult.success ? (
                      <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                    ) : (
                      <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
                    )}
                    <span>{imapTestResult.message}</span>
                  </div>
                )}

                {popTestResult && (
                  <div
                    className={`p-3 rounded-xl border text-xs flex items-center gap-2 ${popTestResult.success
                      ? 'bg-emerald-50 border-emerald-200/80 text-emerald-800'
                      : 'bg-amber-50 border-amber-200/80 text-amber-800'
                      }`}
                  >
                    {popTestResult.success ? (
                      <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                    ) : (
                      <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
                    )}
                    <span>{popTestResult.message}</span>
                  </div>
                )}
              </div>

              {/* Card Footer Actions */}
              <div className="border-t border-slate-100 bg-slate-50/50 px-5 sm:px-6 py-3.5 flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={handleTestClick}
                    disabled={testMutation.isPending || isUnsupportedProvider}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 transition-all cursor-pointer disabled:opacity-50"
                  >
                    {testMutation.isPending && !showSampleModal ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin text-blue-600" />
                    ) : (
                      <Radio className="w-3.5 h-3.5 text-blue-600" />
                    )}
                    <span>Test connection</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setShowSampleModal(true)}
                    disabled={testMutation.isPending || isUnsupportedProvider || (!settings.has_password && !settings.smtp_pass)}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-blue-200/80 bg-blue-50/80 hover:bg-blue-100/80 text-xs font-semibold text-blue-700 transition-all cursor-pointer disabled:opacity-50"
                  >
                    <Send className="w-3.5 h-3.5 text-blue-600" />
                    <span>Send test email</span>
                  </button>

                  {showAdvancedServer && settings.imap_host && (
                    <label className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600 cursor-pointer ml-1">
                      <input
                        type="checkbox"
                        checked={testImap}
                        onChange={(e) => setTestImap(e.target.checked)}
                        className="rounded border-slate-300 text-blue-600 focus:ring-blue-500"
                      />
                      <span>Test IMAP</span>
                    </label>
                  )}

                  {showAdvancedServer && settings.pop_host && (
                    <label className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600 cursor-pointer ml-1">
                      <input
                        type="checkbox"
                        checked={testPop}
                        onChange={(e) => setTestPop(e.target.checked)}
                        className="rounded border-slate-300 text-blue-600 focus:ring-blue-500"
                      />
                      <span>Test POP3</span>
                    </label>
                  )}
                </div>
              </div>
            </section>
          </form>
        </div>

        {/* LEFT/SIDE HELPFUL SETUP GUIDE */}
        <div className="lg:col-span-5 lg:order-2">
          <EmailProviderGuide detected={detectedProvider} email={settings.smtp_user} />
        </div>
      </div>

      {/* Sender Readiness (SPF / DKIM / DMARC) & Suppression List */}
      <SenderReadinessAndSuppression
        senderEmail={settings.smtp_from_email || settings.smtp_user}
        senderName={settings.smtp_sender_name}
        providerName={detectedProvider?.provider_name}
        smtpStatus={status}
      />

      {/* Sample Email Test Modal (Matches Leads Page modal aesthetic) */}
      {showSampleModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4 animate-in fade-in">
          <div className="bg-white rounded-3xl max-w-md w-full p-6 shadow-2xl border border-slate-200/80 space-y-5 animate-in zoom-in-95 duration-200">
            <div className="flex items-center justify-between border-b border-slate-100 pb-4">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-full bg-blue-50 text-blue-600 border border-blue-100/80 flex items-center justify-center shrink-0">
                  <Send className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="text-base font-bold text-slate-900">Dispatch Sample Test Email</h3>
                  <p className="text-xs text-slate-500">
                    Confirm real inbox reception through your configured relay.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowSampleModal(false)}
                disabled={testMutation.isPending}
                className="p-1.5 rounded-full hover:bg-slate-100 text-slate-400 hover:text-slate-600 transition-colors cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-4">
              <div>
                <label className={labelClass}>
                  Recipient Email
                </label>
                <div className="relative">
                  <Mail className="absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400 pointer-events-none" />
                  <input
                    type="email"
                    value={sampleRecipient}
                    onChange={(e) => setSampleRecipient(e.target.value)}
                    placeholder="your-personal@email.com"
                    className={`${inputClass} pl-10 pr-4`}
                  />
                </div>
              </div>

              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowSampleModal(false)}
                  disabled={testMutation.isPending}
                  className="px-4 py-2 rounded-full text-xs font-semibold bg-slate-50/80 text-slate-700 hover:text-slate-900 border border-slate-200/80 hover:bg-slate-100 transition-all cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={testMutation.isPending || !sampleRecipient.trim()}
                  onClick={handleSendSampleEmail}
                  className="px-4 py-2 rounded-full bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold flex items-center gap-1.5 shadow-sm transition-all cursor-pointer active:scale-[0.98] disabled:opacity-50"
                >
                  {testMutation.isPending ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Send className="w-3.5 h-3.5" />}
                  <span>Send Test Email</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
