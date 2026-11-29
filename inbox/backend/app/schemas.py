"""Pydantic v2 schemas for API contracts and structured LLM outputs."""

from datetime import datetime
from typing import Literal, Optional

from pydantic import BaseModel, EmailStr, Field, model_validator

PriorityLevel = Literal["CRITICAL", "HIGH", "MEDIUM", "LOW"]
IntentType = Literal[
    "approval_request",
    "incident_escalation",
    "client_request",
    "question",
    "meeting",
    "fyi_newsletter",
]
ConfidenceLevel = Literal["high", "medium", "low"]
ActionStatus = Literal[
    "to_do",
    "in_progress",
    "waiting_for_others",
    "completed",
    "overdue",
    "needs_clarification",
    "dismissed",
]
DraftTone = Literal[
    "Professional",
    "Formal",
    "Friendly",
    "Concise",
    "Diplomatic",
    "Persuasive",
    "Apologetic",
    "Urgent",
    "Appreciative",
]
AttachmentAnalysisStatus = Literal[
    "analyzed",
    "not_analyzed",
    "unsupported",
    "too_large",
]
FollowUpStatus = Literal["pending", "completed", "dismissed"]


def score_to_priority(total_score: int) -> PriorityLevel:
    """Map a 0-100 score to the canonical Inbox Lens priority tier."""
    if total_score >= 85:
        return "CRITICAL"
    if total_score >= 65:
        return "HIGH"
    if total_score >= 35:
        return "MEDIUM"
    return "LOW"


class AttachmentOut(BaseModel):
    """Metadata and analysis status for an email attachment."""

    filename: str
    content_type: str = "application/octet-stream"
    size_bytes: int = Field(default=0, ge=0)
    analysis_status: AttachmentAnalysisStatus = "not_analyzed"
    summary: Optional[str] = None


class ScoreBreakdown(BaseModel):
    """Six-factor 100-point priority scoring breakdown."""

    urgency: int = Field(..., ge=0, le=25)
    importance: int = Field(..., ge=0, le=20)
    sender_relevance: int = Field(..., ge=0, le=15)
    action_required: int = Field(..., ge=0, le=15)
    deadline_proximity: int = Field(..., ge=0, le=15)
    thread_context: int = Field(..., ge=0, le=10)

    def total(self) -> int:
        return (
            self.urgency
            + self.importance
            + self.sender_relevance
            + self.action_required
            + self.deadline_proximity
            + self.thread_context
        )


class ActionItemLLM(BaseModel):
    """Action item structure returned directly by the LLM."""

    task: str
    due_date_iso: Optional[str] = None
    deadline_text: Optional[str] = None
    is_assigned_to_user: bool = True
    confidence: ConfidenceLevel = "medium"


class ActionItem(ActionItemLLM):
    """Action item persisted with user workflow status."""

    status: ActionStatus = "to_do"


class EmailAnalysisLLMOutput(BaseModel):
    """Structured JSON schema enforced on the LLM email analysis call."""

    summary_bullets: list[str] = Field(..., min_length=1, max_length=5)
    intent: IntentType
    priority_level: PriorityLevel
    total_score: int = Field(..., ge=0, le=100)
    score_breakdown: ScoreBreakdown
    why_it_matters: list[str] = Field(..., min_length=1)
    evidence_quotes: list[str] = Field(default_factory=list)
    actions: list[ActionItemLLM] = Field(default_factory=list)
    requires_reply: bool = False
    uncertainty_flag: Optional[str] = None


class EmailAnalysisResult(BaseModel):
    """Validated and normalized email intelligence payload cached in DB."""

    summary_bullets: list[str] = Field(..., min_length=1, max_length=5)
    intent: IntentType
    priority_level: PriorityLevel
    total_score: int = Field(..., ge=0, le=100)
    score_breakdown: ScoreBreakdown
    why_it_matters: list[str] = Field(..., min_length=1)
    evidence_quotes: list[str] = Field(default_factory=list)
    actions: list[ActionItem] = Field(default_factory=list)
    requires_reply: bool = False
    uncertainty_flag: Optional[str] = None
    is_user_overridden: bool = False
    user_feedback: Optional[str] = None

    @model_validator(mode="after")
    def enforce_consistent_score_and_priority(self) -> "EmailAnalysisResult":
        """Recompute total_score from breakdown and enforce thresholds unless overridden."""
        if not self.is_user_overridden:
            computed_total = min(100, max(0, self.score_breakdown.total()))
            self.total_score = computed_total
            self.priority_level = score_to_priority(computed_total)
        return self

    @classmethod
    def from_llm_output(cls, raw: EmailAnalysisLLMOutput) -> "EmailAnalysisResult":
        """Convert raw LLM output into normalized DB-ready EmailAnalysisResult."""
        return cls(
            summary_bullets=raw.summary_bullets,
            intent=raw.intent,
            priority_level=raw.priority_level,
            total_score=raw.total_score,
            score_breakdown=raw.score_breakdown,
            why_it_matters=raw.why_it_matters,
            evidence_quotes=raw.evidence_quotes,
            actions=[ActionItem(**a.model_dump(), status="to_do") for a in raw.actions],
            requires_reply=raw.requires_reply,
            uncertainty_flag=raw.uncertainty_flag,
        )


class ThreadIntelligenceResult(BaseModel):
    """Thread-level intelligence summary across chronological messages."""

    main_topic: str
    thread_summary: str
    thread_status: str
    decisions_made: list[str] = Field(default_factory=list)
    open_questions: list[str] = Field(default_factory=list)
    commitments: list[str] = Field(default_factory=list)
    waiting_on: Optional[str] = None
    next_responder: Optional[str] = None
    next_action: Optional[str] = None
    deadlines_mentioned: list[str] = Field(default_factory=list)
    uncertainty_flag: Optional[str] = None


class DraftGenerationLLMOutput(BaseModel):
    """Structured JSON returned by LLM for contextual reply/new email drafting."""

    subject: str
    draft_body: str
    placeholders_needed: list[str] = Field(default_factory=list)
    grounded_in_thread: bool = True


# ---------------------------------------------------------------------------
# HTTP API Request / Response Contracts
# ---------------------------------------------------------------------------


class EmailListItem(BaseModel):
    """Summary card item returned by GET /api/emails."""

    id: str
    thread_id: str
    account_id: str
    group_id: Optional[str] = None
    provider: str
    account_email: str
    is_demo: bool
    sender_name: str
    sender_email: str
    recipient_email: str
    recipient_role: str = "Direct To"
    subject: str
    snippet: str
    received_at: datetime
    is_read: bool
    is_archived: bool
    is_deleted: bool = False
    is_spam: bool = False
    is_starred: bool = False
    is_sent: bool = False
    is_draft: bool = False
    gmail_category: Optional[str] = None
    snoozed_until: Optional[datetime] = None
    has_attachments: bool = False
    attachment_count: int = 0
    ai_summary_short: Optional[str] = None
    priority_level: Optional[PriorityLevel] = None
    total_score: Optional[int] = None
    intent: Optional[IntentType] = None
    requires_reply: Optional[bool] = None
    has_action: bool = False
    deadline_text: Optional[str] = None
    uncertainty_flag: Optional[str] = None


class MessageOut(BaseModel):
    """Full email message payload inside a thread view or send response."""

    id: str
    account_id: str
    thread_id: str
    group_id: Optional[str] = None
    sender_name: str
    sender_email: str
    recipient_email: str
    recipient_role: str = "Direct To"
    body_text: str
    received_at: datetime
    is_read: bool
    is_archived: bool
    is_deleted: bool = False
    is_spam: bool = False
    is_starred: bool = False
    is_sent: bool = False
    is_draft: bool = False
    gmail_category: Optional[str] = None
    snoozed_until: Optional[datetime] = None
    attachments: list[AttachmentOut] = Field(default_factory=list)
    ai_analysis: Optional[EmailAnalysisResult] = None


class ThreadDetailResponse(BaseModel):
    """Full conversation thread returned by GET /api/threads/{thread_id}."""

    thread_id: str
    subject: str
    updated_at: datetime
    thread_intelligence: Optional[ThreadIntelligenceResult] = None
    messages: list[MessageOut]


class MessageStatusUpdateRequest(BaseModel):
    """Body for PATCH /api/emails/{message_id}/status."""

    is_read: Optional[bool] = None
    is_archived: Optional[bool] = None
    is_deleted: Optional[bool] = None
    is_spam: Optional[bool] = None
    is_starred: Optional[bool] = None
    snoozed_until: Optional[datetime] = None
    clear_snooze: Optional[bool] = None


class MessageStatusUpdateResponse(BaseModel):
    """Response for PATCH /api/emails/{message_id}/status."""

    status: str = "updated"
    message_id: str
    is_read: bool
    is_archived: bool
    is_deleted: bool
    is_spam: bool = False
    is_starred: bool = False
    snoozed_until: Optional[datetime] = None
    provider_synced: bool = False
    provider_note: Optional[str] = None


class PriorityOverrideRequest(BaseModel):
    """Body for PATCH /api/emails/{message_id}/priority."""

    priority_level: PriorityLevel
    user_feedback: Optional[str] = None


class ActionStatusUpdateRequest(BaseModel):
    """Body for PATCH /api/emails/{message_id}/actions/{action_index}."""

    status: ActionStatus


class ActionListItem(BaseModel):
    """Action item enriched with parent email & thread metadata for GET /api/actions."""

    message_id: str
    thread_id: str
    action_index: int
    subject: str
    sender_name: str
    sender_email: str
    priority_level: Optional[PriorityLevel] = None
    task: str
    due_date_iso: Optional[str] = None
    deadline_text: Optional[str] = None
    is_assigned_to_user: bool
    confidence: ConfidenceLevel
    status: ActionStatus


class SendEmailRequest(BaseModel):
    """Body for POST /api/emails/send (reply or new thread)."""

    account_id: str
    thread_id: Optional[str] = None
    group_id: Optional[str] = None
    draft_id: Optional[str] = None
    recipient_email: str = Field(..., min_length=3)
    subject: str = Field(..., min_length=1)
    body_text: str = Field(..., min_length=1)


class ForwardEmailRequest(BaseModel):
    """Body for POST /api/emails/forward."""

    message_id: str
    account_id: Optional[str] = None
    recipient_email: str = Field(..., min_length=3)
    note: str = ""


class SendEmailResponse(BaseModel):
    """Response (201 Created) for POST /api/emails/send and /api/emails/forward."""

    status: str = "sent"
    delivery_mode: Literal["live_oauth", "db_recorded"] = "live_oauth"
    recipient_count: int = 1
    delivered_recipients: list[str] = Field(default_factory=list)
    message: MessageOut
    thread_id: str
    thread_updated_at: datetime


class DraftReplyRequest(BaseModel):
    """Body for POST /api/ai/draft-reply."""

    message_id: str
    tone: DraftTone = "Professional"
    user_instructions: str = ""
    save_draft: bool = True


class FollowUpDraftRequest(BaseModel):
    """Body for POST /api/ai/follow-up-draft/{thread_id}."""

    tone: DraftTone = "Diplomatic"
    user_instructions: str = ""
    save_draft: bool = True


class ComposeDraftRequest(BaseModel):
    """Body for POST /api/ai/compose-draft (new email composition)."""

    account_id: str
    recipient_email: str
    subject: str = ""
    instructions: str
    tone: DraftTone = "Professional"
    save_draft: bool = True


class DraftReplyResponse(BaseModel):
    """Response for AI draft endpoints."""

    draft_id: Optional[str] = None
    subject: str
    draft_body: str
    placeholders_needed: list[str] = Field(default_factory=list)
    grounded_in_thread: bool = True


class BatchAnalyzeRequest(BaseModel):
    """Body for POST /api/ai/analyze-pending."""

    account_id: Optional[str] = None
    limit: int = Field(default=10, ge=1, le=50)


class BatchAnalyzeResponse(BaseModel):
    """Summary returned by POST /api/ai/analyze-pending."""

    analyzed_count: int
    message_ids: list[str]
    results: dict[str, EmailAnalysisResult]


class DraftCreateRequest(BaseModel):
    """Body for POST /api/drafts."""

    account_id: str
    thread_id: Optional[str] = None
    recipient_email: str
    subject: str
    body_text: str
    tone: str = "Professional"


class DraftUpdateRequest(BaseModel):
    """Body for PATCH /api/drafts/{draft_id}."""

    recipient_email: Optional[str] = None
    subject: Optional[str] = None
    body_text: Optional[str] = None
    tone: Optional[str] = None
    status: Optional[Literal["draft", "sent", "discarded"]] = None


class DraftOut(BaseModel):
    """Persisted draft representation."""

    id: str
    account_id: str
    thread_id: Optional[str] = None
    recipient_email: str
    subject: str
    body_text: str
    tone: str
    status: str
    created_at: datetime
    updated_at: datetime


class FollowUpCreateRequest(BaseModel):
    """Body for POST /api/follow-ups."""

    thread_id: str
    message_id: Optional[str] = None
    note: str = Field(..., min_length=1, max_length=500)
    remind_at: datetime


class FollowUpUpdateRequest(BaseModel):
    """Body for PATCH /api/follow-ups/{reminder_id}."""

    note: Optional[str] = None
    remind_at: Optional[datetime] = None
    status: Optional[FollowUpStatus] = None


class FollowUpOut(BaseModel):
    """Persisted follow-up reminder with thread context."""

    id: str
    thread_id: str
    thread_subject: str
    message_id: Optional[str] = None
    note: str
    remind_at: datetime
    status: FollowUpStatus
    created_at: datetime


class UserPreferenceOut(BaseModel):
    """User-controlled priority, UI, and AI privacy preferences."""

    id: str
    important_senders: list[str]
    important_topics: list[str]
    followup_stale_days: int
    learn_from_feedback: bool
    ai_processing_enabled: bool
    daily_briefing_enabled: bool = True
    group_low_priority: bool = True
    theme: Literal["light", "dark"] = "light"
    workspace_settings: dict = Field(default_factory=dict)
    updated_at: datetime


class UserPreferenceUpdateRequest(BaseModel):
    """Body for PATCH /api/preferences."""

    important_senders: Optional[list[str]] = None
    important_topics: Optional[list[str]] = None
    followup_stale_days: Optional[int] = Field(default=None, ge=1, le=30)
    learn_from_feedback: Optional[bool] = None
    ai_processing_enabled: Optional[bool] = None
    daily_briefing_enabled: Optional[bool] = None
    group_low_priority: Optional[bool] = None
    theme: Optional[Literal["light", "dark"]] = None
    workspace_settings: Optional[dict] = None


class BriefingCounts(BaseModel):
    """Aggregate counters for the daily briefing dashboard."""

    active_inbox: int = 0
    critical: int
    high: int
    pending_replies: int
    upcoming_deadlines: int
    waiting_for_others: int
    overdue_items: int
    drafts_ready_for_review: int
    active_follow_ups: int = 0


class BriefingDeadlineItem(BaseModel):
    """Extracted deadline surfaced in the daily briefing."""

    message_id: str
    thread_id: str
    subject: str
    sender_name: str
    task: str
    due_date_iso: Optional[str] = None
    deadline_text: Optional[str] = None
    status: ActionStatus = "to_do"
    priority_level: PriorityLevel


class BriefingWaitingItem(BaseModel):
    """Thread where user already replied and is waiting on another participant."""

    thread_id: str
    subject: str
    waiting_on: Optional[str] = None
    thread_status: str
    updated_at: datetime


class BriefingResponse(BaseModel):
    """Daily AI briefing response returned by GET /api/briefing."""

    generated_at: datetime
    counts: BriefingCounts
    top_priority_items: list[EmailListItem]
    upcoming_deadlines: list[BriefingDeadlineItem]
    pending_replies: list[EmailListItem]
    waiting_for_others: list[BriefingWaitingItem]
    drafts_ready_for_review: list[DraftOut]
    follow_ups_due: list[FollowUpOut] = Field(default_factory=list)


class AccountOut(BaseModel):
    """Connected email account summary (tokens never exposed)."""

    id: str
    provider: str
    email_address: str
    display_name: str
    is_demo: bool
    is_primary: bool = False
    intelligence_enabled: bool = True
    is_paused: bool = False
    last_synced_at: Optional[datetime] = None
    connected_at: datetime


class AccountUpdateRequest(BaseModel):
    """Body for PATCH /api/accounts/{account_id}."""

    display_name: Optional[str] = None
    is_primary: Optional[bool] = None
    intelligence_enabled: Optional[bool] = None
    is_paused: Optional[bool] = None


class ImapAccountCreateRequest(BaseModel):
    """Body for POST /api/accounts/imap."""

    email_address: str = Field(..., min_length=3)
    display_name: str = Field(..., min_length=1)
    imap_host: str = Field(..., min_length=3)
    imap_port: int = Field(default=993, ge=1, le=65535)
    smtp_host: Optional[str] = None
    smtp_port: int = Field(default=587, ge=1, le=65535)


class OAuthLoginResponse(BaseModel):
    """Authorization URL and state returned for starting Gmail/Outlook/Google OAuth."""

    provider: Literal["gmail", "outlook", "google"]
    auth_url: str
    state: str
    scopes: list[str]


class OAuthCallbackResponse(BaseModel):
    """Connected account info returned after OAuth callback completes."""

    status: str = "connected"
    account: AccountOut
    synced_messages: int = 0


class AccountSyncResponse(BaseModel):
    """Sync result for POST /api/accounts/{account_id}/sync."""

    status: str
    account_id: str
    provider: str
    is_demo: bool
    synced_messages: int
    removed_messages: int = 0
    provider_inbox_count: Optional[int] = None
    provider_trash_count: Optional[int] = None
    local_active_inbox: Optional[int] = None


class PrivacyInfoResponse(BaseModel):
    """Transparent privacy, permissions, and data-handling disclosure."""

    ai_processing_enabled: bool
    learn_from_feedback: bool
    llm_provider: str
    llm_model: str
    token_encryption_configured: bool
    oauth_scopes: dict[str, list[str]]
    data_handling_summary: list[str]


# ---------------------------------------------------------------------------
# User Auth, Analytics, GreenMail, Automations & Calendar Contracts
# ---------------------------------------------------------------------------


class UserRegisterRequest(BaseModel):
    """Body for POST /api/auth/register."""

    email: EmailStr = Field(..., max_length=255)
    full_name: str = Field(..., min_length=1, max_length=255)
    role_title: str = Field(default="Workspace Member", max_length=120)
    password: str = Field(..., min_length=6, max_length=128)


class UserLoginRequest(BaseModel):
    """Body for POST /api/auth/login."""

    email: EmailStr
    password: str = Field(..., min_length=1)


class GoogleIdTokenLoginRequest(BaseModel):
    """Body for POST /api/auth/google using a frontend Google Identity ID token."""

    id_token: str = Field(..., min_length=10)
    role_title: str = Field(default="Workspace Member", max_length=120)


class UserOut(BaseModel):
    """Public user profile returned by auth endpoints."""

    id: str
    email: str
    full_name: str
    role_title: str
    email_verified: bool = False
    auth_provider: str = "local"
    is_demo: bool
    created_at: datetime


class AuthTokenResponse(BaseModel):
    """Signed JWT bearer token and user profile."""

    access_token: str
    token_type: str = "bearer"
    user: UserOut


class DailyVolumePoint(BaseModel):
    """Single day volume bar for the Insights chart."""

    day: str
    count: int


class AccountVolumeItem(BaseModel):
    """Message count per connected account."""

    account_id: str
    email_address: str
    provider: str
    message_count: int


class PriorityDistribution(BaseModel):
    """Priority counts or percentages across inbox messages."""

    critical: float
    high: float
    medium: float
    low: float


class AnalyticsResponse(BaseModel):
    """Real PostgreSQL metrics for the Insights / Analytics view."""

    generated_at: datetime
    range: Literal["7d", "30d", "90d"] = "7d"
    total_messages: int
    active_messages: int
    unread_count: int
    archived_count: int
    drafts_ready: int
    open_actions: int
    avg_response_time_label: str = "N/A"
    focus_window_label: str = "N/A"
    priority_counts: dict[str, int]
    priority_percentages: PriorityDistribution
    daily_volume: list[DailyVolumePoint]
    intent_breakdown: dict[str, int]
    account_breakdown: list[AccountVolumeItem]


class GreenMailResponse(BaseModel):
    """Real inbox clutter & cleanup metrics for the GreenMail view."""

    generated_at: datetime
    total_messages: int
    archived_count: int
    cleanup_review_percent: int
    duplicate_notifications_count: int
    newsletter_clutter_count: int
    large_attachments_count: int
    large_attachment_message_ids: list[str]
    spam_count: int = 0
    spam_message_ids: list[str] = Field(default_factory=list)
    green_habits_score: int
    disclaimer: str


class GreenMailCleanupRequest(BaseModel):
    """Body for POST /api/greenmail/cleanup."""

    account_id: Optional[str] = None
    archive_newsletters: bool = True
    archive_low_priority: bool = False
    archive_spam: bool = False


class GreenMailCleanupResponse(BaseModel):
    """Result of user-approved clutter cleanup."""

    status: str = "cleaned"
    archived_count: int
    message_ids: list[str]


class AutomationRuleCreateRequest(BaseModel):
    """Body for POST /api/automations."""

    name: str = Field(..., min_length=1, max_length=200)
    description: str = Field(..., min_length=1, max_length=500)
    trigger_type: str = "custom"
    action_type: str = "flag_and_draft"
    is_enabled: bool = True
    config: dict = Field(default_factory=dict)


class AutomationRuleUpdateRequest(BaseModel):
    """Body for PATCH /api/automations/{rule_id}."""

    name: Optional[str] = None
    description: Optional[str] = None
    is_enabled: Optional[bool] = None
    config: Optional[dict] = None


class AutomationRuleOut(BaseModel):
    """Persisted automation rule."""

    id: str
    name: str
    description: str
    trigger_type: str
    action_type: str
    is_enabled: bool
    config: dict
    created_at: datetime
    updated_at: datetime


class CalendarEventOut(BaseModel):
    """Meeting or deadline item derived from inbox emails and actions."""

    id: str
    source_type: Literal["meeting_email", "action_deadline"]
    title: str
    subtitle: str
    when_text: str
    due_date_iso: Optional[str] = None
    thread_id: str
    priority_level: Optional[PriorityLevel] = None


# ---------------------------------------------------------------------------
# Group Mail, Resource Hub & Privacy Control Contracts
# ---------------------------------------------------------------------------

GroupMemberRole = Literal["Owner", "Manager", "Member"]
ResourceType = Literal["PDF", "Link", "Document"]


class GroupMemberCreateRequest(BaseModel):
    """Body for POST /api/groups/{group_id}/members."""

    name: str = Field(..., min_length=1, max_length=255)
    email: str = Field(..., min_length=3, max_length=255)
    role: GroupMemberRole = "Member"


class GroupMemberUpdateRequest(BaseModel):
    """Body for PATCH /api/groups/{group_id}/members/{member_id}."""

    role: GroupMemberRole


class GroupMemberOut(BaseModel):
    """Group member representation."""

    id: str
    group_id: str
    name: str
    email: str
    role: str
    joined_at: datetime


class MailGroupCreateRequest(BaseModel):
    """Body for POST /api/groups."""

    name: str = Field(..., min_length=1, max_length=200)
    email_address: Optional[str] = Field(default=None, max_length=255)
    is_private: bool = True
    allow_member_replies: bool = True
    member_approval_policy: Literal[
        "Group owners", "Group managers", "Anyone in the group"
    ] = "Group owners"


class MailGroupUpdateRequest(BaseModel):
    """Body for PATCH /api/groups/{group_id}."""

    name: Optional[str] = None
    email_address: Optional[str] = None
    is_private: Optional[bool] = None
    allow_member_replies: Optional[bool] = None
    member_approval_policy: Optional[
        Literal["Group owners", "Group managers", "Anyone in the group"]
    ] = None


class MailGroupSummaryOut(BaseModel):
    """Group card summary returned by GET /api/groups."""

    id: str
    name: str
    initials: str
    email_address: str
    member_count: int
    unread_count: int
    is_private: bool
    allow_member_replies: bool
    member_approval_policy: str
    created_at: datetime


class MailGroupDetailOut(MailGroupSummaryOut):
    """Full Group Mail workspace payload."""

    members: list[GroupMemberOut]
    conversations: list[EmailListItem]


class ResourceCreateRequest(BaseModel):
    """Body for POST /api/resources."""

    title: str = Field(..., min_length=1, max_length=300)
    resource_type: ResourceType = "Link"
    collection: str = Field(default="Research", min_length=1, max_length=100)
    source_name: str = Field(default="Workspace", max_length=200)
    meta_text: str = Field(default="", max_length=200)
    url: Optional[str] = None
    is_important: bool = False
    message_id: Optional[str] = None


class ResourceUpdateRequest(BaseModel):
    """Body for PATCH /api/resources/{resource_id}."""

    title: Optional[str] = None
    collection: Optional[str] = None
    is_important: Optional[bool] = None
    url: Optional[str] = None


class ResourceOut(BaseModel):
    """Saved Resource Hub item."""

    id: str
    title: str
    resource_type: str
    collection: str
    source_name: str
    meta_text: str
    url: Optional[str] = None
    is_important: bool
    message_id: Optional[str] = None
    thread_id: Optional[str] = None
    created_at: datetime


class ResourceCollectionOut(BaseModel):
    """Collection count summary."""

    name: str
    count: int


class PrivacyLearningClearResponse(BaseModel):
    """Response for DELETE /api/privacy/learning-history."""

    status: str = "cleared"
    cleared_overrides_count: int
