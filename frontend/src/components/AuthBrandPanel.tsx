import { Sparkles, Target, Zap, Send, BarChart3, ShieldCheck, CheckCircle2, Building2 } from 'lucide-react';

interface AuthBrandPanelProps {
  mode: 'login' | 'register';
}

const FEATURES = [
  {
    icon: Target,
    title: 'AI Lead Discovery',
    desc: 'Find high-intent businesses across target markets.',
  },
  {
    icon: Zap,
    title: 'Smart Enrichment',
    desc: 'Verified decision-makers & contact intelligence.',
  },
  {
    icon: Send,
    title: 'Automated Outreach',
    desc: 'Multi-channel email & WhatsApp campaigns.',
  },
  {
    icon: BarChart3,
    title: 'Lead Analytics',
    desc: 'Track pipeline conversion and team performance.',
  },
];

const WORKFLOW_STEPS = ['Discover', 'Enrich', 'Connect', 'Convert'];

export default function AuthBrandPanel({ mode }: AuthBrandPanelProps) {
  const isRegister = mode === 'register';

  return (
    <div className="hidden lg:flex flex-1 relative overflow-hidden bg-slate-50 border-r border-slate-200/70 flex-col justify-between p-10 xl:p-12">
      {/* Subtle Grid & Ambient Glow */}
      <div
        className="absolute inset-0 pointer-events-none opacity-[0.4]"
        style={{
          backgroundImage: 'radial-gradient(#cbd5e1 1px, transparent 1px)',
          backgroundSize: '24px 24px',
        }}
      />
      <div className="absolute -top-36 -left-36 w-[32rem] h-[32rem] rounded-full bg-[#c1121f]/8 blur-3xl pointer-events-none animate-float-slow" />
      <div className="absolute -bottom-24 -right-24 w-[26rem] h-[26rem] rounded-full bg-slate-200/70 blur-3xl pointer-events-none" />

      {/* Top Logo */}
      <div className="relative z-10 flex items-center justify-between">
        <div className="flex items-center gap-3">
          <img
            src="/logo.png"
            alt="OptiMatrix"
            className="h-10 w-auto object-contain"
            onError={(e) => {
              e.currentTarget.style.display = 'none';
              e.currentTarget.nextElementSibling?.classList.remove('hidden');
            }}
          />
          <div className="hidden items-center text-xl font-bold tracking-tight text-slate-900">
            Opti<span className="text-[#c1121f]">Matrix</span>
          </div>
        </div>
        <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-white/90 border border-slate-200 text-xs font-semibold text-slate-600 shadow-xs">
          <Sparkles className="w-3.5 h-3.5 text-[#c1121f]" />
          {isRegister ? 'Free Workspace' : 'Enterprise Platform'}
        </span>
      </div>

      {/* Center Content */}
      <div className="relative z-10 w-full max-w-2xl mx-auto my-auto py-4 space-y-5">
        <div className="space-y-2.5">
          <h1 className="text-4xl xl:text-[2.65rem] font-extrabold leading-[1.12] text-slate-900 tracking-tight">
            {isRegister ? (
              <>
                Your Next Big Client
                <br />
                <span className="text-[#c1121f]">Is One Search Away.</span>
              </>
            ) : (
              <>
                Find Better Leads.
                <br />
                <span className="text-[#c1121f]">Build Better Business.</span>
              </>
            )}
          </h1>
          <p className="text-slate-600 text-sm xl:text-base leading-relaxed max-w-xl">
            {isRegister
              ? 'Create your account and start discovering potential customers with AI-powered lead intelligence and smart automation.'
              : 'Discover high-intent businesses, enrich decision-maker contacts, and automate your outreach from one intelligent workspace.'}
          </p>
        </div>

        {/* 2x2 Feature Cards */}
        <div className="grid grid-cols-2 gap-3.5">
          {FEATURES.map(({ icon: Icon, title, desc }) => (
            <div
              key={title}
              className="p-4 rounded-2xl bg-white/90 backdrop-blur-sm border border-slate-200/80 shadow-xs hover:border-[#c1121f]/30 transition-colors"
            >
              <div className="w-8 h-8 rounded-xl bg-[#c1121f]/10 text-[#c1121f] flex items-center justify-center mb-2">
                <Icon className="w-4 h-4" />
              </div>
              <h3 className="text-sm font-semibold text-slate-900 mb-0.5">{title}</h3>
              <p className="text-xs text-slate-500 leading-relaxed">{desc}</p>
            </div>
          ))}
        </div>

        {/* Mini Lead Preview Card */}
        <div className="p-4 rounded-2xl bg-white/95 backdrop-blur-sm border border-slate-200/80 shadow-xs space-y-3">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
              Live Lead Intelligence
            </span>
            <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-700 bg-emerald-50 border border-emerald-200/60 px-2 py-0.5 rounded-full">
              <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />
              Enriched &amp; Verified
            </span>
          </div>
          <div className="flex items-center justify-between gap-3 p-3 rounded-xl bg-slate-50 border border-slate-100">
            <div className="flex items-center gap-3 min-w-0">
              <div className="w-9 h-9 rounded-xl bg-[#c1121f]/10 text-[#c1121f] flex items-center justify-center shrink-0">
                <Building2 className="w-4 h-4" />
              </div>
              <div className="min-w-0">
                <p className="text-xs font-semibold text-slate-900 truncate">Opti Matrix Solutions</p>
                <p className="text-[11px] text-slate-500 truncate">Decision Maker • Outreach Ready</p>
              </div>
            </div>
            <div className="text-right shrink-0">
              <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full
  bg-gradient-to-r from-[#c1121f]/10 to-[#c1121f]/5
  border border-[#c1121f]/15
  text-[#c1121f] text-xs font-semibold tracking-wide
  shadow-sm shadow-[#c1121f]/5
  transition-all duration-200 ease-in-out
  hover:bg-[#c1121f]/15 hover:border-[#c1121f]/30 hover:shadow-md hover:shadow-[#c1121f]/10">
                <span className="w-1.5 h-1.5 rounded-full bg-[#c1121f] shadow-[0_0_6px_#c1121f80]" />
                Score - 94/100
              </span>
            </div>
          </div>
        </div>

      {/* Workflow & Trust Strip */}
      <div className="px-4 py-3 rounded-2xl bg-white/85 backdrop-blur-sm border border-slate-200/80 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2 text-xs font-semibold text-slate-700">
          {WORKFLOW_STEPS.map((step, i) => (
            <span key={step} className="inline-flex items-center gap-2">
              <span className="inline-flex items-center gap-1">
                <CheckCircle2 className="w-3.5 h-3.5 text-[#c1121f]" />
                {step}
              </span>
              {i < WORKFLOW_STEPS.length - 1 && <span className="text-slate-300">→</span>}
            </span>
          ))}
        </div>
        <div className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-700 bg-emerald-50 border border-emerald-200/60 px-2.5 py-1 rounded-full">
          <ShieldCheck className="w-3.5 h-3.5" />
          Enterprise Secured
        </div>
      </div>
      </div>
    </div>
  );
}
