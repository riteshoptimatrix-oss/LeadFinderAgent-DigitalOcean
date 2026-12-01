import PublicInfoLayout from '@/src/components/PublicInfoLayout';

export default function CookiePolicyPage() {
  return (
    <PublicInfoLayout
      badge="Legal"
      title="Cookie Policy"
      subtitle="Information about how LeadFinderAgent uses browser storage and cookies."
      lastUpdated="December 2026"
    >
      <section className="space-y-2">
        <h2 className="text-base font-bold text-slate-900">1. What We Use</h2>
        <p>
          LeadFinderAgent uses essential browser storage (cookies, localStorage, and sessionStorage)
          to keep you signed in, remember your &ldquo;Remember for 30 days&rdquo; preference, and
          preserve your session state securely.
        </p>
      </section>

      <section className="space-y-2">
        <h2 className="text-base font-bold text-slate-900">2. Types of Storage</h2>
        <ul className="list-disc pl-5 space-y-1">
          <li>
            <strong>Essential Authentication Storage:</strong> Required for login tokens and role
            verification.
          </li>
          <li>
            <strong>Preference Storage:</strong> Remembers UI settings and session persistence
            options.
          </li>
        </ul>
      </section>

      <section className="space-y-2">
        <h2 className="text-base font-bold text-slate-900">3. Managing Cookies</h2>
        <p>
          You can clear or block cookies and site storage through your browser settings at any time.
          Note that disabling essential storage may prevent you from signing in.
        </p>
      </section>
    </PublicInfoLayout>
  );
}
