import {
  Mail,
  Briefcase,
  Megaphone,
  FileText,
  Sparkles,
} from 'lucide-react';
import type { ContentType, ToneOfVoice, OutputLength, SavedTemplate } from './types';

export interface ContentTypeOption {
  value: ContentType;
  label: string;
  badge: string;
  description: string;
  placeholderTopic: string;
  placeholderAudience: string;
  icon: typeof Mail;
  iconStyle: string;
  promptPrefix: string;
}

export const CONTENT_TYPE_OPTIONS: ContentTypeOption[] = [
  {
    value: 'cold_email',
    label: 'Cold Email',
    badge: 'OUTREACH',
    description: 'High-converting B2B outreach email with subject line and clear CTA.',
    placeholderTopic: 'e.g. Pitching our AI lead enrichment platform to digital marketing agencies',
    placeholderAudience: 'e.g. Agency founders & VP of Sales (10-50 employees)',
    icon: Mail,
    iconStyle: 'bg-blue-50 text-blue-600',
    promptPrefix: 'Write a high-converting B2B cold outreach email including a compelling subject line, personalized opening, value proposition, and clear CTA.',
  },
  {
    value: 'linkedin_post',
    label: 'LinkedIn Post',
    badge: 'SOCIAL',
    description: 'Thought-leadership post with scroll-stopping hook and engagement prompt.',
    placeholderTopic: 'e.g. How AI sales agents are replacing manual prospecting workflows in 2026',
    placeholderAudience: 'e.g. B2B SaaS founders, revenue leaders, and growth marketers',
    icon: Briefcase,
    iconStyle: 'bg-indigo-50 text-indigo-600',
    promptPrefix: 'Create an engaging LinkedIn thought-leadership post with a strong hook, scannable formatting, practical insights, and a discussion-driving closing question.',
  },
  {
    value: 'ad_copy',
    label: 'Ad Copy',
    badge: 'PAID ADS',
    description: 'Punchy headline, primary text, and urgency CTA for paid campaigns.',
    placeholderTopic: 'e.g. 30% off annual plans for automated local lead generation',
    placeholderAudience: 'e.g. Local service business owners and performance marketers',
    icon: Megaphone,
    iconStyle: 'bg-amber-50 text-amber-600',
    promptPrefix: 'Write high-converting paid ad copy with an attention-grabbing headline, persuasive body copy, key benefits, and an action-oriented CTA.',
  },
  {
    value: 'blog_outline',
    label: 'Blog Outline',
    badge: 'SEO',
    description: 'Structured article outline with H2/H3 sections, key takeaways, and angle.',
    placeholderTopic: 'e.g. 5 proven strategies to qualify B2B leads using website intelligence',
    placeholderAudience: 'e.g. Demand generation teams and B2B growth operators',
    icon: FileText,
    iconStyle: 'bg-emerald-50 text-emerald-600',
    promptPrefix: 'Create a detailed, SEO-friendly blog post outline with a working title, meta angle, structured H2/H3 headings, bulleted talking points, and conclusion CTA.',
  },
  {
    value: 'social_caption',
    label: 'Social Caption',
    badge: 'BRAND',
    description: 'Crisp Instagram/X caption with brand voice and relevant hashtags.',
    placeholderTopic: 'e.g. Behind the scenes of launching our new lead scoring engine',
    placeholderAudience: 'e.g. Startup community, tech adopters, and small business owners',
    icon: Sparkles,
    iconStyle: 'bg-violet-50 text-violet-600',
    promptPrefix: 'Write a catchy social media caption with a strong opening line, concise storytelling, clear CTA, and 4-6 relevant hashtags.',
  },
];

export const TONE_OPTIONS: { value: ToneOfVoice; label: string }[] = [
  { value: 'professional', label: 'Professional' },
  { value: 'persuasive', label: 'Persuasive' },
  { value: 'friendly', label: 'Friendly' },
  { value: 'bold', label: 'Bold' },
  { value: 'executive', label: 'Executive' },
];

export const LANGUAGE_OPTIONS: string[] = [
  'English (US)',
  'English (UK)',
  'Spanish',
  'French',
  'German',
  'Portuguese',
  'Hindi',
];

export const LENGTH_OPTIONS: { value: OutputLength; label: string; hint: string }[] = [
  { value: 'short', label: 'Short', hint: '~80–120 words' },
  { value: 'medium', label: 'Medium', hint: '~180–260 words' },
  { value: 'long', label: 'Long', hint: '~350–500 words' },
];

export const DEFAULT_TEMPLATES: SavedTemplate[] = [
  {
    id: 'tpl-cold-agency',
    name: 'B2B Agency Cold Outreach',
    contentType: 'cold_email',
    topic: 'Offer automated local business lead discovery and AI website audits to help agencies book 3x more discovery calls.',
    targetAudience: 'Digital marketing & web design agency founders',
    keyPoints: 'Save 10+ hours/week on manual prospecting; instant AI website scorecards',
    tone: 'persuasive',
    language: 'English (US)',
    length: 'short',
    createdAt: 'Built-in Template',
  },
  {
    id: 'tpl-linkedin-ai',
    name: 'AI Prospecting Thought Leadership',
    contentType: 'linkedin_post',
    topic: 'Why personalized outreach powered by real-time website intelligence outperforms generic cold sequences.',
    targetAudience: 'B2B sales leaders, SDR managers, and SaaS founders',
    keyPoints: '3 actionable shifts in outbound strategy; focus on relevance over volume',
    tone: 'executive',
    language: 'English (US)',
    length: 'medium',
    createdAt: 'Built-in Template',
  },
  {
    id: 'tpl-ad-promo',
    name: 'Lead Finder Launch Offer',
    contentType: 'ad_copy',
    topic: 'Limited-time 30% discount on LeadFinder Pro for teams scaling outbound pipelines.',
    targetAudience: 'Growth marketers and B2B sales teams',
    keyPoints: 'Verified emails & phone numbers; 1-click AI enrichment; no long-term lock-in',
    tone: 'bold',
    language: 'English (US)',
    length: 'short',
    createdAt: 'Built-in Template',
  },
];
