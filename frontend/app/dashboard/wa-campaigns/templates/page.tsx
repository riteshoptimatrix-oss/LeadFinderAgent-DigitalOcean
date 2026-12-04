'use client';

import { useEffect } from 'react';
import { useRouter } from 'next/navigation';

/**
 * Templates are now managed in /dashboard/whatsapp-ai (Templates tab).
 * This page redirects for backwards compatibility.
 */
export default function WATemplatesRedirect() {
  const router = useRouter();
  useEffect(() => {
    router.replace('/dashboard/whatsapp-ai?tab=templates');
  }, [router]);
  return null;
}
