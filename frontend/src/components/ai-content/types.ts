export type ContentType =
  | 'cold_email'
  | 'linkedin_post'
  | 'ad_copy'
  | 'blog_outline'
  | 'social_caption';

export type ToneOfVoice =
  | 'professional'
  | 'persuasive'
  | 'friendly'
  | 'bold'
  | 'executive';

export type OutputLength = 'short' | 'medium' | 'long';

export interface ContentConfig {
  contentType: ContentType;
  topic: string;
  targetAudience: string;
  keyPoints: string;
  tone: ToneOfVoice;
  language: string;
  length: OutputLength;
  variationCount: 1 | 2;
}

export interface ContentVariation {
  id: string;
  label: string;
  content: string;
  isEdited?: boolean;
  createdAt: string;
}

export interface ContentHistoryItem {
  id: string;
  contentType: ContentType;
  topic: string;
  targetAudience: string;
  tone: ToneOfVoice;
  language: string;
  length: OutputLength;
  variations: ContentVariation[];
  createdAt: string;
}

export interface SavedTemplate {
  id: string;
  name: string;
  contentType: ContentType;
  topic: string;
  targetAudience: string;
  keyPoints: string;
  tone: ToneOfVoice;
  language: string;
  length: OutputLength;
  createdAt: string;
}

export interface ChatMessage {
  id: string;
  sender: 'user' | 'ai';
  text: string;
  timestamp: string;
  type?: 'generate' | 'modify';
  error?: boolean;
}

export interface SessionStatus {
  success: boolean;
  status: 'ready' | 'needs_login' | 'authenticating' | 'idle' | 'error';
  is_logged_in: boolean;
  browser_running: boolean;
  message?: string;
}
