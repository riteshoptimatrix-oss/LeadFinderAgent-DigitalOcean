import Link from 'next/link';

export default function AuthFooter() {
  return (
    <footer className="w-full border-t border-slate-200/80 bg-white px-6 lg:px-12 py-4">
      <div className="flex flex-col sm:flex-row justify-between items-center gap-3 text-xs text-slate-500">
        <span>© {new Date().getFullYear()} OptiMatrix. All rights reserved.</span>
        <div className="flex flex-wrap justify-center gap-5 font-medium">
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
        <span className="text-slate-400">Powered by <a href="https://www.optiinfo.com">OptiInfo</a></span>
      </div>
    </footer>
  );
}
