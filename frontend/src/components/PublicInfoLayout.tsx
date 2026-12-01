import Link from 'next/link';
import { ArrowLeft } from 'lucide-react';

interface PublicInfoLayoutProps {
  badge: string;
  title: string;
  subtitle: string;
  lastUpdated?: string;
  children: React.ReactNode;
}

export default function PublicInfoLayout({
  badge,
  title,
  subtitle,
  lastUpdated,
  children,
}: PublicInfoLayoutProps) {
  return (
    <div className="min-h-screen bg-slate-50 font-sans flex flex-col">
      <header className="bg-white border-b border-slate-200 sticky top-0 z-20">
        <div className="max-w-4xl mx-auto px-6 py-4 flex items-center justify-between">
          <Link href="/login" className="flex items-center gap-2.5 text-xl font-bold tracking-tight text-slate-900">
            <img src="/logo.png" alt="OptiMatrix" className="h-9 w-auto object-contain" />
          </Link>
          <Link
            href="/login"
            className="inline-flex items-center gap-1.5 text-sm font-semibold text-slate-600 hover:text-[#c1121f] transition-colors"
          >
            <ArrowLeft className="w-4 h-4" />
            Back to Login
          </Link>
        </div>
      </header>

      <main className="flex-1 max-w-4xl w-full mx-auto px-6 py-10">
        <div className="bg-white rounded-2xl border border-slate-200 shadow-sm p-8 sm:p-10">
          <div className="border-b border-slate-100 pb-6 mb-8">
            <span className="inline-flex items-center px-3 py-1 rounded-full bg-[#c1121f]/10 text-[#c1121f] text-xs font-semibold uppercase tracking-wide mb-3">
              {badge}
            </span>
            <h1 className="text-3xl font-extrabold text-slate-900 tracking-tight mb-2">{title}</h1>
            <p className="text-slate-500 text-sm">{subtitle}</p>
            {lastUpdated && (
              <p className="text-xs text-slate-400 mt-3">Last updated: {lastUpdated}</p>
            )}
          </div>

          <div className="space-y-6 text-slate-600 text-sm leading-relaxed">
            {children}
          </div>
        </div>
      </main>

      <footer className="bg-white border-t border-slate-200 py-6 px-6">
        <div className="max-w-4xl mx-auto flex flex-col sm:flex-row justify-between items-center gap-4 text-xs font-medium text-slate-500">
          <span>© {new Date().getFullYear()} OptiMatrix (optiinfo.com). All rights reserved.</span>
          <div className="flex flex-wrap justify-center gap-4">
            <Link href="/privacy-policy" className="hover:text-[#c1121f] transition-colors">
              Privacy Policy
            </Link>
            <Link href="/terms-conditions" className="hover:text-[#c1121f] transition-colors">
              Terms &amp; Conditions
            </Link>
            <Link href="/cookie-policy" className="hover:text-[#c1121f] transition-colors">
              Cookie Policy
            </Link>
            <Link href="/contact-support" className="hover:text-[#c1121f] transition-colors">
              Contact Support
            </Link>
          </div>
        </div>
      </footer>
    </div>
  );
}
