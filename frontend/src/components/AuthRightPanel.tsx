import Link from 'next/link';
import { Lock, ShieldCheck, Headphones } from 'lucide-react';

interface AuthRightPanelProps {
  mode: 'login' | 'register';
  children: React.ReactNode;
}

export default function AuthRightPanel({ mode, children }: AuthRightPanelProps) {
  const isLogin = mode === 'login';

  return (
    <div className="flex flex-1 flex-col items-center justify-center p-6 sm:p-10 lg:p-12 relative overflow-hidden bg-slate-50/70">
      {/* Subtle Grid & Ambient Glow */}
      <div
        className="absolute inset-0 pointer-events-none opacity-[0.35]"
        style={{
          backgroundImage: 'radial-gradient(#cbd5e1 1px, transparent 1px)',
          backgroundSize: '24px 24px',
        }}
      />
      <div className="absolute -top-24 -right-24 w-80 h-80 bg-[#c1121f]/6 blur-3xl rounded-full pointer-events-none" />
      <div className="absolute -bottom-24 -left-24 w-80 h-80 bg-slate-200/60 blur-3xl rounded-full pointer-events-none" />

      <div className="w-full max-w-lg animate-fade-up relative z-10 space-y-5">
        {/* Mobile Logo */}
        <div className="h-12 flex items-center justify-center lg:hidden">
          <img
            src="/logo.png"
            alt="OptiMatrix"
            className="h-12 w-auto object-contain"
            onError={(e) => {
              e.currentTarget.style.display = 'none';
              e.currentTarget.nextElementSibling?.classList.remove('hidden');
            }}
          />
          <div className="hidden items-center text-xl font-bold tracking-tight text-slate-900">
            Opti<span className="text-[#c1121f]">Matrix</span>
          </div>
        </div>

        {/* Main Form Card */}
        <div className="bg-white rounded-2xl border border-slate-200/80 shadow-xl shadow-slate-200/60 p-7 sm:p-9">
          {/* Sign In / Create Account Tab Switcher */}
          <div className="grid grid-cols-2 p-1 rounded-xl bg-slate-100/90 border border-slate-200/60 mb-7">
            <Link
              href="/login"
              className={`text-center py-2.5 text-xs font-semibold rounded-lg transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#c1121f] ${
                isLogin
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-500 hover:text-slate-800'
              }`}
            >
              Sign In
            </Link>
            <Link
              href="/register"
              className={`text-center py-2.5 text-xs font-semibold rounded-lg transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#c1121f] ${
                !isLogin
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-500 hover:text-slate-800'
              }`}
            >
              Create Account
            </Link>
          </div>

          {children}
        </div>

        {/* Compact Trust & Support Strip */}
        <div className="flex flex-wrap items-center justify-center gap-x-5 gap-y-2 text-xs text-slate-500 px-2">
          <span className="inline-flex items-center gap-1.5">
            <Lock className="w-3.5 h-3.5 text-emerald-600" />
            Encrypted Connection
          </span>
          <span className="text-slate-300" aria-hidden="true">•</span>
          <span className="inline-flex items-center gap-1.5">
            <ShieldCheck className="w-3.5 h-3.5 text-[#c1121f]" />
            Account Access Controls
          </span>
          <span className="text-slate-300" aria-hidden="true">•</span>
          <Link
            href="/contact-support"
            className="inline-flex items-center gap-1.5 hover:text-[#c1121f] transition-colors font-medium rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#c1121f]"
          >
            <Headphones className="w-3.5 h-3.5" />
            Contact Support
          </Link>
        </div>
      </div>
    </div>
  );
}
