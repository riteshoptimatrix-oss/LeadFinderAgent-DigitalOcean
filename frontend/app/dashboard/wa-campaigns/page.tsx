'use client';

import { useEffect } from 'react';
import { useRouter } from 'next/navigation';

/**
 * WA Campaigns is now consolidated into /dashboard/whatsapp-ai.
 * This page redirects for backwards compatibility.
 */
export default function WACampaignsRedirect() {
  const router = useRouter();
  useEffect(() => {
    router.replace('/dashboard/whatsapp-ai');
  }, [router]);
  return null;
}
