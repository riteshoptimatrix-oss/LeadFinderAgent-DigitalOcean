'use client';

import { useState } from 'react';
import Link from 'next/link';
import api from '@/src/lib/axios';
import { AxiosError } from 'axios';
import { Mail, ArrowRight, ArrowLeft } from 'lucide-react';
import AuthBrandPanel from '@/src/components/AuthBrandPanel';
import AuthRightPanel from '@/src/components/AuthRightPanel';
import AuthFooter from '@/src/components/AuthFooter';
import PublicNavbar from '@/src/components/PublicNavbar';

export default function ForgotPasswordPage() {
  const [email, setEmail] = useState('');
  const [error, setError] = useState('');
  const [userNotFound, setUserNotFound] = useState(false);
  const [success, setSuccess] = useState('');
  const [loading, setLoading] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setUserNotFound(false);
    setSuccess('');

    const trimmedEmail = email.trim();
    if (!trimmedEmail) {
      setError('Please enter your email address.');
      return;
    }

    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmedEmail)) {
      setError('Please enter a valid email address.');
      return;
    }

    setLoading(true);

    try {
      const response = await api.post('/auth/forgot-password', { email: trimmedEmail });
      setSuccess(response.data.message || 'A password reset link has been sent to your email address.');
      setEmail('');
    } catch (err) {
      if (err instanceof AxiosError && err.response) {
        if (err.response.status === 429) {
          setError('Too many requests. Please wait a few minutes before trying again.');
          return;
        }
        const data = err.response.data;
        let errMsg = 'Failed to send reset link.';
        if (data.error && typeof data.error === 'object' && data.error.message) {
          errMsg = data.error.message;
        } else if (typeof data.error === 'string') {
          errMsg = data.error;
        } else if (data.detail) {
          errMsg = typeof data.detail === 'string' ? data.detail : errMsg;
        }
        if (err.response.status === 404) {
          setUserNotFound(true);
        }
        setError(errMsg);
      } else {
        setError('An unexpected server error occurred.');
      }
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen flex flex-col bg-transparent font-sans">
      <PublicNavbar />
      <div className="flex flex-1">
        <AuthBrandPanel mode="login" />

        <AuthRightPanel mode="login">
          <div className="mb-7">
            <h2 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 mb-1.5">
              Forgot password?
            </h2>
            <p className="text-sm text-slate-500">
              Enter your registered email address and we&apos;ll send you a secure reset link.
            </p>
          </div>

          <form className="space-y-5" onSubmit={handleSubmit} noValidate>
            {error && (
              <div
                role="alert"
                aria-live="polite"
                className="p-4 text-sm text-red-700 bg-red-50 rounded-xl border border-red-100 flex items-start gap-3 animate-fade-in"
              >
                <span className="w-1.5 h-1.5 mt-1.5 rounded-full bg-red-500 shrink-0" aria-hidden="true" />
                <div className="space-y-1.5">
                  <p>{error}</p>
                  {userNotFound && (
                    <Link
                      href="/register"
                      className="inline-flex items-center gap-1 font-bold text-[#c1121f] hover:text-[#a00d18] underline underline-offset-4 rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#c1121f]"
                    >
                      Create a new account <ArrowRight className="w-3.5 h-3.5" />
                    </Link>
                  )}
                </div>
              </div>
            )}

            {success && (
              <div
                role="status"
                aria-live="polite"
                className="p-4 text-sm text-emerald-700 bg-emerald-50 rounded-xl border border-emerald-100 flex items-start gap-3 animate-fade-in"
              >
                <span className="w-1.5 h-1.5 mt-1.5 rounded-full bg-emerald-500 shrink-0" aria-hidden="true" />
                <p>{success}</p>
              </div>
            )}

            <div className="space-y-1.5">
              <label htmlFor="forgot-email" className="block text-sm font-semibold text-slate-700">
                Email Address
              </label>
              <div className="relative">
                <Mail className="absolute left-3.5 top-1/2 -translate-y-1/2 w-5 h-5 text-slate-400" aria-hidden="true" />
                <input
                  id="forgot-email"
                  type="email"
                  required
                  aria-invalid={Boolean(error)}
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  className="w-full pl-11 pr-4 py-3.5 bg-white border border-slate-200 rounded-xl focus:ring-4 focus:ring-[#c1121f]/10 focus:border-[#c1121f] text-slate-900 transition-all outline-none placeholder:text-slate-400 text-sm shadow-sm"
                  placeholder="Enter your registered email"
                  autoComplete="email"
                />
              </div>
            </div>

            <button
              type="submit"
              disabled={loading}
              className="w-full py-3.5 px-4 flex justify-center items-center gap-2 text-sm font-bold rounded-xl text-white bg-[#c1121f] hover:bg-[#a00d18] focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-[#c1121f]/30 disabled:opacity-70 disabled:cursor-wait transition-all shadow-lg shadow-[#c1121f]/25 mt-2"
            >
              {loading ? (
                <>
                  <svg className="animate-spin h-5 w-5 text-white" xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24">
                    <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                    <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z" />
                  </svg>
                  Sending Reset Link...
                </>
              ) : (
                <>Send Reset Link <ArrowRight className="w-5 h-5" /></>
              )}
            </button>

            <div className="text-center pt-2">
              <Link
                href="/login"
                className="inline-flex items-center gap-1.5 text-sm font-semibold text-[#c1121f] hover:text-[#a00d18] transition-colors"
              >
                <ArrowLeft className="w-4 h-4" />
                Back to Sign In
              </Link>
            </div>
          </form>
        </AuthRightPanel>
      </div>
      <AuthFooter />
    </div>
  );
}
