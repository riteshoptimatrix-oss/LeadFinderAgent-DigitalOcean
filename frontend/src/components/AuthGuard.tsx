'use client';
import { useEffect, useState, useCallback } from 'react';
import { useRouter } from 'next/navigation';
import { useAuthStore } from '@/src/features/auth/store';
import api from '@/src/lib/axios';
import AccountLockedScreen, { LockedUserInfo } from '@/src/components/trial/AccountLockedScreen';

export default function AuthGuard({ children }: { children: React.ReactNode }) {
  const { isAuthenticated, hasHydrated, logout } = useAuthStore();
  const router = useRouter();
  const [isChecking, setIsChecking] = useState(true);
  const [lockedUser, setLockedUser] = useState<LockedUserInfo | null>(null);

  const validateSession = useCallback(() => {
    return api
      .get('/auth/me', { timeout: 8000 })
      .then((res) => {
        const data = res.data || {};
        const realUser = {
          id: data.id || data._id,
          email: data.email,
          role: data.role,
        };
        const current = useAuthStore.getState().user;
        if (
          !current ||
          current.id !== realUser.id ||
          current.email !== realUser.email ||
          current.role !== realUser.role
        ) {
          useAuthStore.setState({ user: realUser });
        }

        const isLocked =
          Boolean(data.is_account_locked) ||
          data.trial_status === 'trial_expired' ||
          data.trial_status === 'locked';

        if (isLocked) {
          setLockedUser({
            email: data.email,
            full_name: data.full_name,
            trial_status: data.trial_status,
            trial_start_at: data.trial_start_at,
            trial_end_at: data.trial_end_at,
            lock_reason: data.lock_reason,
            support_whatsapp_number: data.support_whatsapp_number,
            available_credits: data.available_credits,
            total_allocated_credits: data.total_allocated_credits,
            total_credits_consumed: data.total_credits_consumed,
          });
        } else {
          setLockedUser(null);
        }
      })
      .catch(() => {
        // Axios interceptor handles 401 and refresh; if refresh fails it logs out.
      });
  }, []);

  useEffect(() => {
    if (hasHydrated) return;
    const timer = window.setTimeout(() => {
      useAuthStore.getState().setHasHydrated(true);
    }, 300);
    return () => window.clearTimeout(timer);
  }, [hasHydrated]);

  useEffect(() => {
    if (!hasHydrated) return;

    const token =
      typeof window !== 'undefined'
        ? localStorage.getItem('access_token') || sessionStorage.getItem('access_token')
        : null;

    if (!isAuthenticated || !token) {
      useAuthStore.getState().logout();
      router.replace('/login');
      setIsChecking(false);
      return;
    }

    // Render immediately if we already have a hydrated user & token,
    // while still validating the session in the background.
    if (useAuthStore.getState().user) {
      setIsChecking(false);
      validateSession();
      return;
    }

    validateSession().finally(() => {
      setIsChecking(false);
    });
  }, [isAuthenticated, hasHydrated, router, validateSession]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const handleAccountLocked = () => {
      validateSession();
    };
    window.addEventListener('account-locked', handleAccountLocked);
    return () => window.removeEventListener('account-locked', handleAccountLocked);
  }, [validateSession]);

  if (isChecking) {
    return (
      <div className="min-h-screen w-full flex items-center justify-center bg-slate-50/60">
        <div className="flex flex-col items-center gap-3 text-slate-500">
          <div className="w-7 h-7 rounded-full border-2 border-blue-600 border-t-transparent animate-spin" />
          <span className="text-xs font-medium">Loading workspace...</span>
        </div>
      </div>
    );
  }

  if (lockedUser) {
    return <AccountLockedScreen user={lockedUser} onLogout={logout} />;
  }

  return <>{children}</>;
}
