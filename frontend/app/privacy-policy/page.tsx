import PublicInfoLayout from '@/src/components/PublicInfoLayout';

export default function PrivacyPolicyPage() {
  return (
    <PublicInfoLayout
      badge="Legal"
      title="Privacy Policy"
      subtitle="How OptiMatrix LeadFinderAgent collects, uses, and protects your data."
      lastUpdated="December 2026"
    >
      <section className="space-y-2">
        <h2 className="text-base font-bold text-slate-900">1. Information We Collect</h2>
        <p>
          We collect account information you provide when registering or signing in (such as your
          name, email address, and role), as well as workspace activity and lead discovery queries
          processed within the LeadFinderAgent platform.
        </p>
      </section>

      <section className="space-y-2">
        <h2 className="text-base font-bold text-slate-900">2. How We Use Information</h2>
        <p>
          Your information is used to authenticate your account, deliver lead generation and
          enrichment workflows, maintain platform security, and provide customer support.
        </p>
      </section>

      <section className="space-y-2">
        <h2 className="text-base font-bold text-slate-900">3. Data Security &amp; Retention</h2>
        <p>
          We apply industry-standard encryption and access controls to protect account credentials
          and business data. Data is retained only as long as necessary to provide our services or
          comply with legal obligations.
        </p>
      </section>

      <section className="space-y-2">
        <h2 className="text-base font-bold text-slate-900">4. Contact Us</h2>
        <p>
          For privacy-related questions or data requests, contact our team at{' '}
          <a href="mailto:info@optiinfo.com" className="text-[#c1121f] font-semibold hover:underline">
            info@optiinfo.com
          </a>
          .
        </p>
      </section>
    </PublicInfoLayout>
  );
}
