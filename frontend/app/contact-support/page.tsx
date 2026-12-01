import PublicInfoLayout from '@/src/components/PublicInfoLayout';
import { Mail, Globe, Clock, ShieldCheck } from 'lucide-react';

export default function ContactSupportPage() {
  return (
    <PublicInfoLayout
      badge="Support"
      title="Contact Support"
      subtitle="Need help with your account, login, or LeadFinderAgent workspace? Reach out to our team."
    >
      <div className="grid sm:grid-cols-2 gap-4">
        <div className="p-5 rounded-xl border border-slate-200 bg-slate-50/70 space-y-2">
          <div className="w-9 h-9 rounded-lg bg-[#c1121f]/10 text-[#c1121f] flex items-center justify-center">
            <Mail className="w-4 h-4" />
          </div>
          <h2 className="text-sm font-bold text-slate-900">Email Support</h2>
          <p className="text-xs text-slate-500">For account, billing, or technical assistance:</p>
          <a
            href="mailto:info@optiinfo.com"
            className="inline-block text-sm font-semibold text-[#c1121f] hover:underline"
          >
            info@optiinfo.com
          </a>
        </div>

        <div className="p-5 rounded-xl border border-slate-200 bg-slate-50/70 space-y-2">
          <div className="w-9 h-9 rounded-lg bg-[#c1121f]/10 text-[#c1121f] flex items-center justify-center">
            <Globe className="w-4 h-4" />
          </div>
          <h2 className="text-sm font-bold text-slate-900">Company Website</h2>
          <p className="text-xs text-slate-500">Learn more about OptiMatrix solutions:</p>
          <a
            href="https://optiinfo.com"
            target="_blank"
            rel="noopener noreferrer"
            className="inline-block text-sm font-semibold text-[#c1121f] hover:underline"
          >
            optiinfo.com
          </a>
        </div>

        <div className="p-5 rounded-xl border border-slate-200 bg-slate-50/70 space-y-2">
          <div className="w-9 h-9 rounded-lg bg-[#c1121f]/10 text-[#c1121f] flex items-center justify-center">
            <Clock className="w-4 h-4" />
          </div>
          <h2 className="text-sm font-bold text-slate-900">Support Hours</h2>
          <p className="text-xs text-slate-500">Monday – Friday, 9:30 AM – 6:30 PM IST</p>
        </div>

        <div className="p-5 rounded-xl border border-slate-200 bg-slate-50/70 space-y-2">
          <div className="w-9 h-9 rounded-lg bg-[#c1121f]/10 text-[#c1121f] flex items-center justify-center">
            <ShieldCheck className="w-4 h-4" />
          </div>
          <h2 className="text-sm font-bold text-slate-900">Account Access Issues</h2>
          <p className="text-xs text-slate-500">
            Forgot your password? Use the password reset flow from the login screen or email our
            team for admin assistance.
          </p>
        </div>
      </div>
    </PublicInfoLayout>
  );
}
