export type PriorityLevel = 'CRITICAL' | 'HIGH' | 'MEDIUM' | 'LOW'
export type EmailIntent =
  | 'approval_request'
  | 'incident_escalation'
  | 'client_request'
  | 'question'
  | 'meeting'
  | 'fyi_newsletter'
export type ActionStatus =
  | 'to_do'
  | 'in_progress'
  | 'waiting_for_others'
  | 'completed'
  | 'overdue'
  | 'needs_clarification'
  | 'dismissed'
export type DraftTone =
  | 'Professional'
  | 'Formal'
  | 'Friendly'
  | 'Concise'
  | 'Diplomatic'
  | 'Persuasive'
  | 'Apologetic'
  | 'Urgent'
  | 'Appreciative'

export type PageId =
  | 'Overview'
  | 'All inbox'
  | 'Group mail'
  | 'Priority queue'
  | 'Action center'
  | 'Daily briefing'
  | 'Insights'
  | 'GreenMail'
  | 'Resource hub'
  | 'Accounts'
  | 'Settings'

export interface AccountOut {
  id: string
  provider: string
  email_address: string
  display_name: string
  is_demo: boolean
  is_primary: boolean
  intelligence_enabled: boolean
  is_paused: boolean
  last_synced_at: string | null
  connected_at: string
}

export type EmailFolder =
  | 'inbox'
  | 'primary'
  | 'starred'
  | 'snoozed'
  | 'sent'
  | 'drafts'
  | 'purchases'
  | 'promotions'
  | 'updates'
  | 'social'
  | 'archived'
  | 'spam'
  | 'bin'
  | 'all'

export interface EmailListItem {
  id: string
  thread_id: string
  account_id: string
  group_id: string | null
  provider: string
  account_email: string
  is_demo: boolean
  sender_name: string
  sender_email: string
  recipient_email: string
  recipient_role: string
  subject: string
  snippet: string
  received_at: string
  is_read: boolean
  is_archived: boolean
  is_deleted?: boolean
  is_spam: boolean
  is_starred?: boolean
  is_sent?: boolean
  is_draft?: boolean
  gmail_category?: string | null
  snoozed_until?: string | null
  has_attachments: boolean
  attachment_count: number
  ai_summary_short: string | null
  priority_level: PriorityLevel | null
  total_score: number | null
  intent: EmailIntent | null
  requires_reply: boolean | null
  has_action: boolean
  deadline_text: string | null
  uncertainty_flag: string | null
}

export interface ScoreBreakdown {
  urgency: number
  importance: number
  sender_relevance: number
  action_required: number
  deadline_proximity: number
  thread_context: number
}

export interface ActionItem {
  task: string
  due_date_iso: string | null
  deadline_text: string | null
  is_assigned_to_user: boolean
  confidence: 'high' | 'medium' | 'low'
  status: ActionStatus
}

export interface EmailAnalysisResult {
  summary_bullets: string[]
  intent: EmailIntent
  priority_level: PriorityLevel
  total_score: number
  score_breakdown: ScoreBreakdown
  why_it_matters: string[]
  evidence_quotes: string[]
  actions: ActionItem[]
  requires_reply: boolean
  uncertainty_flag: string | null
  is_user_overridden: boolean
  user_feedback: string | null
}

export interface AttachmentOut {
  filename: string
  content_type: string
  size_bytes: number
  analysis_status: 'analyzed' | 'not_analyzed' | 'unsupported' | 'too_large'
  summary: string | null
}

export interface MessageOut {
  id: string
  account_id: string
  thread_id: string
  group_id: string | null
  sender_name: string
  sender_email: string
  recipient_email: string
  recipient_role: string
  body_text: string
  received_at: string
  is_read: boolean
  is_archived: boolean
  is_deleted?: boolean
  is_spam: boolean
  is_starred?: boolean
  is_sent?: boolean
  is_draft?: boolean
  gmail_category?: string | null
  snoozed_until?: string | null
  attachments: AttachmentOut[]
  ai_analysis: EmailAnalysisResult | null
}

export interface ThreadIntelligenceResult {
  main_topic: string
  thread_summary: string
  thread_status: string
  decisions_made: string[]
  open_questions: string[]
  commitments: string[]
  waiting_on: string | null
  next_responder: string | null
  next_action: string | null
  deadlines_mentioned: string[]
  uncertainty_flag: string | null
}

export interface ThreadDetailResponse {
  thread_id: string
  subject: string
  updated_at: string
  thread_intelligence: ThreadIntelligenceResult | null
  messages: MessageOut[]
}

export interface ActionListItem {
  message_id: string
  thread_id: string
  action_index: number
  subject: string
  sender_name: string
  sender_email: string
  priority_level: PriorityLevel | null
  task: string
  due_date_iso: string | null
  deadline_text: string | null
  is_assigned_to_user: boolean
  confidence: 'high' | 'medium' | 'low'
  status: ActionStatus
}

export interface DraftOut {
  id: string
  account_id: string
  thread_id: string | null
  recipient_email: string
  subject: string
  body_text: string
  tone: string
  status: string
  created_at: string
  updated_at: string
}

export interface DraftReplyResponse {
  draft_id: string | null
  subject: string
  draft_body: string
  placeholders_needed: string[]
  grounded_in_thread: boolean
}

export interface FollowUpOut {
  id: string
  thread_id: string
  thread_subject: string
  message_id: string | null
  note: string
  remind_at: string
  status: 'pending' | 'completed' | 'dismissed'
  created_at: string
}

export interface BriefingCounts {
  active_inbox?: number
  critical: number
  high: number
  pending_replies: number
  upcoming_deadlines: number
  waiting_for_others: number
  overdue_items: number
  drafts_ready_for_review: number
  active_follow_ups: number
}

export interface BriefingDeadlineItem {
  message_id: string
  thread_id: string
  subject: string
  sender_name: string
  task: string
  due_date_iso: string | null
  deadline_text: string | null
  status: ActionStatus
  priority_level: PriorityLevel
}

export interface BriefingWaitingItem {
  thread_id: string
  subject: string
  waiting_on: string | null
  thread_status: string
  updated_at: string
}

export interface BriefingResponse {
  generated_at: string
  counts: BriefingCounts
  top_priority_items: EmailListItem[]
  upcoming_deadlines: BriefingDeadlineItem[]
  pending_replies: EmailListItem[]
  waiting_for_others: BriefingWaitingItem[]
  drafts_ready_for_review: DraftOut[]
  follow_ups_due: FollowUpOut[]
}

export interface DailyVolumePoint {
  day: string
  count: number
}

export interface AccountVolumeItem {
  account_id: string
  email_address: string
  provider: string
  message_count: number
}

export interface AnalyticsResponse {
  generated_at: string
  range: '7d' | '30d' | '90d'
  total_messages: number
  active_messages: number
  unread_count: number
  archived_count: number
  drafts_ready: number
  open_actions: number
  avg_response_time_label: string
  focus_window_label: string
  priority_counts: Record<string, number>
  priority_percentages: {
    critical: number
    high: number
    medium: number
    low: number
  }
  daily_volume: DailyVolumePoint[]
  intent_breakdown: Record<string, number>
  account_breakdown: AccountVolumeItem[]
}

export interface GreenMailResponse {
  generated_at: string
  total_messages: number
  archived_count: number
  cleanup_review_percent: number
  duplicate_notifications_count: number
  newsletter_clutter_count: number
  large_attachments_count: number
  large_attachment_message_ids: string[]
  spam_count: number
  spam_message_ids: string[]
  green_habits_score: number
  disclaimer: string
}

export interface MailGroupSummaryOut {
  id: string
  name: string
  initials: string
  email_address: string
  member_count: number
  unread_count: number
  is_private: boolean
  allow_member_replies: boolean
  member_approval_policy: string
  created_at: string
}

export interface GroupMemberOut {
  id: string
  group_id: string
  name: string
  email: string
  role: 'Owner' | 'Manager' | 'Member' | string
  joined_at: string
}

export interface MailGroupDetailOut extends MailGroupSummaryOut {
  members: GroupMemberOut[]
  conversations: EmailListItem[]
}

export interface ResourceOut {
  id: string
  title: string
  resource_type: 'PDF' | 'Link' | 'Document' | string
  collection: string
  source_name: string
  meta_text: string
  url: string | null
  is_important: boolean
  message_id: string | null
  thread_id?: string | null
  created_at: string
}

export interface ResourceCollectionOut {
  name: string
  count: number
}

export interface AutomationRuleOut {
  id: string
  name: string
  description: string
  trigger_type: string
  action_type: string
  is_enabled: boolean
  config: Record<string, unknown>
  created_at: string
  updated_at: string
}

export interface UserPreferenceOut {
  id: string
  important_senders: string[]
  important_topics: string[]
  followup_stale_days: number
  learn_from_feedback: boolean
  ai_processing_enabled: boolean
  daily_briefing_enabled: boolean
  group_low_priority: boolean
  theme: 'light' | 'dark'
  workspace_settings: Record<string, unknown>
  updated_at: string
}

export interface PrivacyInfoResponse {
  ai_processing_enabled: boolean
  learn_from_feedback: boolean
  llm_provider: string
  llm_model: string
  token_encryption_configured: boolean
  oauth_scopes: Record<string, string[]>
  data_handling_summary: string[]
}

export interface CalendarEventOut {
  id: string
  source_type: 'meeting_email' | 'action_deadline'
  title: string
  subtitle: string
  when_text: string
  due_date_iso: string | null
  thread_id: string
  priority_level: PriorityLevel | null
}

export interface UserOut {
  id: string
  email: string
  full_name: string
  role_title: string
  is_demo: boolean
  created_at: string
}

export interface AuthTokenResponse {
  access_token: string
  token_type: string
  user: UserOut
}
