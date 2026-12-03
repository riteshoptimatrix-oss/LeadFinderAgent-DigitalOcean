'use client';
import { useEffect } from 'react';
import { usePathname } from 'next/navigation';
import { QueryClientProvider } from '@tanstack/react-query';
import { queryClient } from '@/src/lib/queryClient';

const ROUTE_TITLES: Array<[string, string]> = [
  ['/dashboard/auto-leadfinder', 'Auto LeadFinder'],
  ['/dashboard/search/history', 'Search History'],
  ['/dashboard/search', 'Search Leads'],
  ['/dashboard/leads/detail', 'Lead Details'],
  ['/dashboard/leads', 'Leads'],
  ['/dashboard/email-ai', 'Mail Sender'],
  ['/dashboard/whatsapp-ai', 'WhatsApp Automation'],
  ['/dashboard/wa-campaigns', 'WhatsApp Campaigns'],
  ['/dashboard/calling-ai', 'AI Calling Agent'],
  ['/dashboard/ai-content', 'AI Content Generator'],
  ['/dashboard/campaigns', 'Campaigns'],
  ['/dashboard/crm', 'CRM'],
  ['/dashboard/intelligence', 'Intelligence'],
  ['/dashboard/data', 'Data'],
  ['/dashboard/settings', 'Settings'],
  ['/dashboard/about', 'About LeadFinder'],
  ['/dashboard/flow', 'Flow of LeadFinder'],
  ['/dashboard/admin/user-activity', 'User Activity'],
  ['/dashboard/admin/users', 'User Management'],
  ['/dashboard/admin', 'Admin'],
  ['/dashboard/system', 'System'],
  ['/dashboard', 'Home'],
  ['/login', 'Login'],
  ['/register', 'Register'],
  ['/forgot-password', 'Forgot Password'],
  ['/reset-password', 'Reset Password'],
  ['/contact-support', 'Contact Support'],
  ['/privacy-policy', 'Privacy Policy'],
  ['/terms-conditions', 'Terms & Conditions'],
  ['/cookie-policy', 'Cookie Policy'],
];

function resolvePageTitle(pathname: string | null): string {
  const path = (pathname || '/').replace(/\/+$/, '') || '/';
  for (const [prefix, label] of ROUTE_TITLES) {
    if (path === prefix || path.startsWith(`${prefix}/`)) {
      return `LeadFinderAgent | ${label}`;
    }
  }
  if (path === '/') {
    return 'LeadFinderAgent | Home';
  }
  const lastSegment = path.split('/').filter(Boolean).pop() || 'Home';
  const formatted = lastSegment
    .split('-')
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(' ');
  return `LeadFinderAgent | ${formatted}`;
}

export default function Providers({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();

  useEffect(() => {
    document.title = resolvePageTitle(pathname);
  }, [pathname]);

  return (
    <QueryClientProvider client={queryClient}>
      {children}
    </QueryClientProvider>
  );
}
