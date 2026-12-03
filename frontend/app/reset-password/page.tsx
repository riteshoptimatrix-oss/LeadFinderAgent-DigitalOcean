'use client';

import { useState, useEffect, Suspense } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import api from '@/src/lib/axios';
import { AxiosError } from 'axios';
import { Lock, ArrowRight, ArrowLeft, Eye, EyeOff, ShieldCheck } from 'lucide-react';
import AuthBrandPanel from '@/src/components/AuthBrandPanel';
import AuthRightPanel from '@/src/components/AuthRightPanel';
import AuthFooter from '@/src/components/AuthFooter';
import PublicNavbar from '@/src/components/PublicNavbar';

function ResetPasswordForm() {
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [loading, setLoading] = useState(false);
  
  const router = useRouter();
  const searchParams = useSearchParams();
  const token = searchParams.get('token');
  const [tokenValid, setTokenValid] = useState<boolean | null>(null);

  useEffect(() => {
    if (!token || !token.trim()) {
      router.replace('/forgot-password');
      return;
    }

    let cancelled = false;
    const validateToken = async () => {
      try {
        await api.get(`/auth/validate-reset-token?token=${encodeURIComponent(token)}`);
        if (!cancelled) {
          setTokenValid(true);
        }
      } catch {
        if (!cancelled) {
          setError('This password reset link is invalid or has expired.');
          setTokenValid(false);
        }
      }
    };

    validateToken();
    return () => {
      cancelled = true;
    };
  }, [token, router]);

  const validatePassword = (pass: string) => {
    return {
      length: pass.length >= 8,
      upper: /[A-Z]/.test(pass),
      lower: /[a-z]/.test(pass),
      number: /[0-9]/.test(pass),
      special: /[@$!%*?&#^]/.test(pass)
    };
  };

  const passValidation = validatePassword(password);
  const isPasswordValid = Object.values(passValidation).every(Boolean);
  const isPasswordsMatch = password === confirmPassword && password.length > 0;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setSuccess('');

    if (!token) {
      setError('Invalid password reset link. Token is missing.');
      return;
    }
    
    if (!isPasswordValid) {
      setError('Password is too weak. Please check requirements.');
      return;
    }

    if (!isPasswordsMatch) {
      setError('Passwords do not match.');
      return;
    }

    setLoading(true);

    try {
      const response = await api.post('/auth/reset-password', { token, new_password: password });
      setSuccess(response.data.message || 'Your password has been changed successfully.');
      setTimeout(() => {
        router.push('/login');
      }, 3000);
    } catch (err) {
      if (err instanceof AxiosError && err.response) {
        const data = err.response.data;
        let errMsg = 'Failed to reset password.';
        if (data.error && data.error.message) {
          errMsg = data.error.message;
        } else if (data.detail) {
          errMsg = typeof data.detail === 'string' ? data.detail : errMsg;
        }
        setError(errMsg);
      } else {
        setError('An unexpected server error occurred.');
      }
    } finally {
      setLoading(false);
    }
  };

  if (!token || !token.trim() || tokenValid === null) {
    return (
      <div className="py-8 flex flex-col items-center justify-center gap-3 text-center">
        <svg className="animate-spin h-6 w-6 text-[#c1121f]" xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24">
          <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
          <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z" />
        </svg>
        <p className="text-sm text-slate-500">
          {!token || !token.trim() ? 'Redirecting to forgot password...' : 'Verifying your reset link...'}
        </p>
      </div>
    );
  }

  if (tokenValid === false) {
    return (
      <div className="space-y-5">
        <div className="p-4 text-sm text-red-700 bg-red-50 rounded-xl border border-red-100 flex items-start gap-3 animate-fade-in">
          <div className="w-1.5 h-1.5 rounded-full bg-red-500 mt-1.5 shrink-0" />
          <p>{error || 'This password reset link is invalid or has expired.'}</p>
        </div>
        <Link
          href="/forgot-password"
          className="w-full py-3.5 px-4 flex justify-center items-center gap-2 text-sm font-bold rounded-xl text-white bg-[#c1121f] hover:bg-[#a00d18] focus:outline-none focus:ring-4 focus:ring-[#c1121f]/20 transition-all shadow-lg shadow-[#c1121f]/25"
        >
          Request New Reset Link <ArrowRight className="w-5 h-5" />
        </Link>
      </div>
    );
  }

  return (
    <form className="space-y-5" onSubmit={handleSubmit}>
      {error && (
        <div className="p-4 text-sm text-red-700 bg-red-50 rounded-xl border border-red-100 flex items-start gap-3 animate-fade-in">
          <div className="w-1.5 h-1.5 rounded-full bg-red-500 mt-1.5 shrink-0" />
          <p>{error}</p>
        </div>
      )}
      
      {success && (
        <div className="p-4 text-sm text-green-700 bg-green-50 rounded-xl border border-green-100 flex items-start gap-3 animate-fade-in">
          <div className="w-1.5 h-1.5 rounded-full bg-green-500 mt-1.5 shrink-0" />
          <p>{success}</p>
        </div>
      )}

      <div className="space-y-1.5">
        <label className="block text-sm font-semibold text-slate-700">New Password</label>
        <div className="relative group">
          <div className="absolute inset-y-0 left-0 pl-3.5 flex items-center pointer-events-none">
            <Lock className="h-5 w-5 text-slate-400 group-focus-within:text-[#c1121f] transition-colors" />
          </div>
          <input
            type={showPassword ? 'text' : 'password'}
            required
            className="block w-full pl-11 pr-11 py-3.5 bg-slate-50/50 border border-slate-200 rounded-xl text-slate-900 text-sm focus:ring-2 focus:ring-[#c1121f]/20 focus:border-[#c1121f] focus:bg-white transition-all shadow-sm placeholder:text-slate-400"
            placeholder="Create new password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
          <button
            type="button"
            onClick={() => setShowPassword(!showPassword)}
            className="absolute right-3.5 top-1/2 -translate-y-1/2 p-1.5 text-slate-400 hover:text-slate-700 rounded-md transition-colors focus:outline-none"
            tabIndex={-1}
          >
            {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
          </button>
        </div>
        {password.length > 0 && (
          <div className="flex gap-2 text-xs flex-wrap mt-2">
            <span className={passValidation.length ? 'text-green-600 font-medium' : 'text-slate-500'}>8+ chars</span>
            <span className={passValidation.upper ? 'text-green-600 font-medium' : 'text-slate-500'}>ABC</span>
            <span className={passValidation.lower ? 'text-green-600 font-medium' : 'text-slate-500'}>abc</span>
            <span className={passValidation.number ? 'text-green-600 font-medium' : 'text-slate-500'}>123</span>
            <span className={passValidation.special ? 'text-green-600 font-medium' : 'text-slate-500'}>@#$</span>
          </div>
        )}
      </div>

      <div className="space-y-1.5">
        <label className="block text-sm font-semibold text-slate-700">Confirm Password</label>
        <div className="relative group">
          <div className="absolute inset-y-0 left-0 pl-3.5 flex items-center pointer-events-none">
            <Lock className="h-5 w-5 text-slate-400 group-focus-within:text-[#c1121f] transition-colors" />
          </div>
          <input
            type={showPassword ? 'text' : 'password'}
            required
            className="block w-full pl-11 pr-11 py-3.5 bg-slate-50/50 border border-slate-200 rounded-xl text-slate-900 text-sm focus:ring-2 focus:ring-[#c1121f]/20 focus:border-[#c1121f] focus:bg-white transition-all shadow-sm placeholder:text-slate-400"
            placeholder="Re-enter password"
            value={confirmPassword}
            onChange={(e) => setConfirmPassword(e.target.value)}
          />
        </div>
        {confirmPassword.length > 0 && (
          <p className={`text-xs mt-1.5 font-medium ${isPasswordsMatch ? 'text-green-600' : 'text-red-500'}`}>
            {isPasswordsMatch ? 'Passwords match' : 'Passwords do not match'}
          </p>
        )}
      </div>

      <button
        type="submit"
        disabled={loading || success !== ''}
        className="w-full py-3.5 px-4 flex justify-center items-center gap-2 text-sm font-bold rounded-xl text-white bg-[#c1121f] hover:bg-[#a00d18] focus:outline-none focus:ring-4 focus:ring-[#c1121f]/20 disabled:opacity-70 disabled:cursor-not-allowed transition-all shadow-lg shadow-[#c1121f]/25 mt-4"
      >
        {loading ? (
          <>
            <svg className="animate-spin h-5 w-5 text-white" xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24">
              <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
              <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z" />
            </svg>
            Updating Password...
          </>
        ) : (
          <>Update Password <ArrowRight className="w-5 h-5" /></>
        )}
      </button>

      <div className="flex justify-center pt-3">
        <div className="inline-flex items-center justify-center gap-1.5 px-3 py-1.5 bg-slate-50 border border-slate-100 rounded-full text-xs font-medium text-slate-500">
          <ShieldCheck className="w-4 h-4 text-emerald-500" />
          Encrypted password reset
        </div>
      </div>
    </form>
  );
}

export default function ResetPasswordPage() {
  return (
    <div className="min-h-screen flex flex-col bg-transparent font-sans">
      <PublicNavbar />
      <div className="flex flex-1">
        <AuthBrandPanel mode="login" />

        <AuthRightPanel mode="login">
          <div className="mb-7">
            <h2 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 mb-1.5">
              Create new password
            </h2>
            <p className="text-sm text-slate-500">
              Please enter your new strong password below.
            </p>
          </div>

          <Suspense fallback={<div className="text-sm text-slate-500 animate-pulse text-center py-6">Loading secure form...</div>}>
            <ResetPasswordForm />
          </Suspense>

          <div className="text-center pt-5">
            <Link
              href="/login"
              className="inline-flex items-center gap-1.5 text-sm font-semibold text-[#c1121f] hover:text-[#a00d18] transition-colors"
            >
              <ArrowLeft className="w-4 h-4" />
              Back to Sign In
            </Link>
          </div>
        </AuthRightPanel>
      </div>
      <AuthFooter />
    </div>
  );
}
