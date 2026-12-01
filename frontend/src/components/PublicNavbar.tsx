'use client';

import { useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { ArrowLeft, ArrowRight, Menu, X } from 'lucide-react';

const AUTH_ROUTES = ['/login', '/register', '/forgot-password', '/reset-password'];

const NAV_LINKS = [
  { label: 'Features', href: '/#features' },
  { label: 'How it works', href: '/#how-it-works' },
  { label: 'AI Analysis', href: '/#intelligence' },
  { label: 'Automation', href: '/#automation' },
  { label: 'CRM', href: '/#crm' },
  { label: 'FAQ', href: '/#faq' },
];

export default function PublicNavbar() {
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const pathname = usePathname();
  const isAuthPage = AUTH_ROUTES.includes(pathname ?? '');
  const isLogin = pathname === '/login';
  const isRegister = pathname === '/register';

  return (
    <header className="sticky top-0 z-50 bg-white/85 backdrop-blur-md border-b border-slate-200/70">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        <div className="flex items-center justify-between h-16">
          <Link
            href="/"
            className="flex items-center gap-2.5 rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#c1121f]"
          >
            <img
              src="/logo.png"
              alt="OptiMatrix"
              className="h-10 w-auto object-contain drop-shadow-sm"
            />
            <span className="hidden sm:inline-flex px-2 py-0.5 rounded-full bg-slate-100 text-[10px] font-semibold text-slate-500 tracking-wide uppercase">
              LeadFinderAgent
            </span>
          </Link>

          <nav aria-label="Primary navigation" className="hidden md:flex items-center gap-8 text-sm font-medium text-slate-600">
            {NAV_LINKS.map((item) => (
              <Link
                key={item.href}
                href={item.href}
                className="hover:text-slate-900 transition-colors rounded px-1 py-0.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#c1121f]"
              >
                {item.label}
              </Link>
            ))}
          </nav>

          <div className="flex items-center gap-2.5 sm:gap-3">
            {isAuthPage ? (
              <Link
                href="/"
                className="hidden sm:inline-flex items-center gap-1.5 px-3.5 py-2 text-sm font-semibold text-slate-600 hover:text-slate-900 hover:bg-slate-100/70 rounded-xl transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#c1121f]"
              >
                <ArrowLeft className="w-4 h-4" aria-hidden="true" />
                Back to Home
              </Link>
            ) : (
              <>
                <Link
                  href="/login"
                  aria-current={isLogin ? 'page' : undefined}
                  className={`hidden sm:inline-flex px-4 py-2 text-sm font-semibold rounded-xl transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#c1121f] ${
                    isLogin
                      ? 'text-[#c1121f] bg-[#c1121f]/10'
                      : 'text-slate-700 hover:text-slate-900 hover:bg-slate-100/70'
                  }`}
                >
                  Sign in
                </Link>
                <Link
                  href="/register"
                  aria-current={isRegister ? 'page' : undefined}
                  className="inline-flex items-center justify-center px-4 py-2 text-sm font-bold rounded-xl text-white bg-[#c1121f] hover:bg-[#a00d18] shadow-md shadow-[#c1121f]/20 transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:ring-[#c1121f]"
                >
                  Get Started
                  <ArrowRight className="ml-1.5 w-4 h-4" aria-hidden="true" />
                </Link>
              </>
            )}

            <button
              type="button"
              onClick={() => setMobileMenuOpen((prev) => !prev)}
              aria-expanded={mobileMenuOpen}
              aria-controls="public-mobile-menu"
              aria-label={mobileMenuOpen ? 'Close navigation menu' : 'Open navigation menu'}
              className="md:hidden inline-flex items-center justify-center p-2 rounded-xl text-slate-600 hover:text-slate-900 hover:bg-slate-100 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#c1121f]"
            >
              {mobileMenuOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
            </button>
          </div>
        </div>
      </div>

      {mobileMenuOpen && (
        <div
          id="public-mobile-menu"
          className="md:hidden border-t border-slate-200/80 bg-white/95 backdrop-blur-md px-4 py-4 space-y-2"
        >
          <nav aria-label="Mobile navigation" className="flex flex-col space-y-1">
            {NAV_LINKS.map((item) => (
              <Link
                key={item.href}
                href={item.href}
                onClick={() => setMobileMenuOpen(false)}
                className="px-3 py-2.5 rounded-xl text-sm font-medium text-slate-700 hover:text-slate-900 hover:bg-slate-50 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#c1121f]"
              >
                {item.label}
              </Link>
            ))}
          </nav>
          <div className="pt-2 border-t border-slate-100 flex flex-col gap-2">
            {isAuthPage ? (
              <Link
                href="/"
                onClick={() => setMobileMenuOpen(false)}
                className="w-full inline-flex items-center justify-center gap-1.5 px-4 py-2.5 text-sm font-semibold rounded-xl border border-slate-200 text-slate-700 hover:bg-slate-50 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#c1121f]"
              >
                <ArrowLeft className="w-4 h-4" aria-hidden="true" />
                Back to Home
              </Link>
            ) : (
              <Link
                href="/login"
                onClick={() => setMobileMenuOpen(false)}
                className={`w-full text-center px-4 py-2.5 text-sm font-semibold rounded-xl border transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#c1121f] ${
                  isLogin
                    ? 'border-[#c1121f]/30 text-[#c1121f] bg-[#c1121f]/5'
                    : 'border-slate-200 text-slate-700 hover:bg-slate-50'
                }`}
              >
                Sign in
              </Link>
            )}
          </div>
        </div>
      )}
    </header>
  );
}
