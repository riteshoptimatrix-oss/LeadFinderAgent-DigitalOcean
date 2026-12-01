import PublicInfoLayout from '@/src/components/PublicInfoLayout';

export default function TermsConditionsPage() {
  return (
    <PublicInfoLayout
      badge="Legal"
      title="Terms & Conditions"
      subtitle="Terms governing your access and use of the LeadFinderAgent platform."
      lastUpdated="December 2026"
    >
      <section className="space-y-2">
        <h2 className="text-base font-bold text-slate-900">1. Acceptance of Terms</h2>
        <p>
          By accessing or using LeadFinderAgent by OptiMatrix, you agree to comply with these Terms
          &amp; Conditions and all applicable laws and regulations.
        </p>
      </section>

      <section className="space-y-2">
        <h2 className="text-base font-bold text-slate-900">2. Account Responsibilities</h2>
        <p>
          You are responsible for maintaining the confidentiality of your login credentials and for
          all activities conducted under your account.
        </p>
      </section>

      <section className="space-y-2">
        <h2 className="text-base font-bold text-slate-900">3. Acceptable Use</h2>
        <p>
          You agree to use lead discovery, enrichment, and outreach features responsibly and not to
          engage in unauthorized scraping, spamming, or unlawful data distribution.
        </p>
      </section>

      <section className="space-y-2">
        <h2 className="text-base font-bold text-slate-900">4. Limitation of Liability</h2>
        <p>
          OptiMatrix provides the platform on an &ldquo;as is&rdquo; basis and is not liable for
          indirect, incidental, or consequential damages arising from platform usage.
        </p>
      </section>
    </PublicInfoLayout>
  );
}
