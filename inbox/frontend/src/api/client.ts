import type {
  AccountOut,
  ActionListItem,
  ActionStatus,
  AnalyticsResponse,
  AuthTokenResponse,
  AutomationRuleOut,
  BriefingResponse,
  CalendarEventOut,
  DraftOut,
  DraftReplyResponse,
  DraftTone,
  EmailAnalysisResult,
  EmailFolder,
  EmailIntent,
  EmailListItem,
  FollowUpOut,
  GreenMailResponse,
  GroupMemberOut,
  MailGroupDetailOut,
  MailGroupSummaryOut,
  MessageOut,
  PriorityLevel,
  PrivacyInfoResponse,
  ResourceCollectionOut,
  ResourceOut,
  ThreadDetailResponse,
  ThreadIntelligenceResult,
  UserOut,
  UserPreferenceOut,
} from '../types/api'

const DEFAULT_API_BASE = 'http://localhost:8000'

function resolveApiBase(): string {
  const configured = import.meta.env.VITE_API_BASE_URL
  if (configured !== undefined && configured !== '') {
    return configured.replace(/\/$/, '')
  }
  if (typeof window !== 'undefined') {
    const host = window.location.hostname
    if (host === 'localhost' || host === '127.0.0.1') {
      return `http://${host}:8000`
    }
    if (import.meta.env.DEV || host.endsWith('.ngrok-free.dev') || host.endsWith('.ngrok-free.app')) {
      return window.location.origin
    }
  }
  return DEFAULT_API_BASE
}

export const API_BASE_URL = resolveApiBase()

const TOKEN_STORAGE_KEY = 'inbox-lens-auth-token'

let unauthorizedHandler: (() => void) | null = null

export function setOnUnauthorized(handler: (() => void) | null): void {
  unauthorizedHandler = handler
}

export function getAuthToken(): string | null {
  return window.localStorage.getItem(TOKEN_STORAGE_KEY)
}

export function setAuthToken(token: string | null): void {
  if (token) {
    window.localStorage.setItem(TOKEN_STORAGE_KEY, token)
  } else {
    window.localStorage.removeItem(TOKEN_STORAGE_KEY)
  }
}

async function request<T>(
  path: string,
  options: RequestInit & { params?: Record<string, string | number | boolean | undefined | null> } = {},
): Promise<T> {
  const { params, headers, ...rest } = options
  const origin = typeof window !== 'undefined' ? window.location.origin : DEFAULT_API_BASE
  const url = new URL(`${API_BASE_URL}${path}`, origin)
  if (params) {
    for (const [key, value] of Object.entries(params)) {
      if (value !== undefined && value !== null && value !== '') {
        url.searchParams.set(key, String(value))
      }
    }
  }

  const token = getAuthToken()
  const response = await fetch(url.toString(), {
    ...rest,
    headers: {
      ...(rest.body ? { 'Content-Type': 'application/json' } : {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...headers,
    },
  })

  if (!response.ok) {
    if (response.status === 401 && !path.startsWith('/api/auth/login') && !path.startsWith('/api/auth/register')) {
      setAuthToken(null)
      unauthorizedHandler?.()
    }
    let message = `Request failed (${response.status})`
    try {
      const errorData = await response.json()
      if (typeof errorData?.detail === 'string') {
        message = errorData.detail
      } else if (Array.isArray(errorData?.detail) && errorData.detail[0]?.msg) {
        message = errorData.detail[0].msg
      }
    } catch {
      // Ignore JSON parse failures on error responses
    }
    throw new Error(message)
  }

  if (response.status === 204) {
    return undefined as T
  }

  return response.json() as Promise<T>
}

async function openAuthenticatedFile(
  path: string,
  filename: string,
  download = false,
): Promise<void> {
  const origin = typeof window !== 'undefined' ? window.location.origin : DEFAULT_API_BASE
  const url = new URL(`${API_BASE_URL}${path}`, origin)
  if (download) {
    url.searchParams.set('download', '1')
  }
  const token = getAuthToken()
  const response = await fetch(url.toString(), {
    headers: token ? { Authorization: `Bearer ${token}` } : {},
  })
  if (!response.ok) {
    let message = `Could not open file (${response.status})`
    try {
      const data = await response.json()
      if (typeof data?.detail === 'string') {
        message = data.detail
      }
    } catch {
      // Ignore non-JSON error body
    }
    throw new Error(message)
  }

  const blob = await response.blob()
  const blobUrl = URL.createObjectURL(blob)
  const contentType = (response.headers.get('Content-Type') || blob.type || '').toLowerCase()
  const isPreviewable =
    !download &&
    (contentType.includes('pdf') ||
      contentType.startsWith('image/') ||
      contentType.startsWith('text/'))

  if (isPreviewable) {
    const win = window.open(blobUrl, '_blank', 'noopener,noreferrer')
    if (win) {
      window.setTimeout(() => URL.revokeObjectURL(blobUrl), 60_000)
      return
    }
  }

  const link = document.createElement('a')
  link.href = blobUrl
  link.download = filename || 'attachment'
  document.body.appendChild(link)
  link.click()
  link.remove()
  window.setTimeout(() => URL.revokeObjectURL(blobUrl), 10_000)
}

export const api = {
  // Health
  getHealth: () => request<{ status: string; service: string; database: string }>('/health'),

  // User Auth & Google SSO
  registerUser: (body: { email: string; full_name: string; role_title?: string; password: string }) =>
    request<AuthTokenResponse>('/api/auth/register', { method: 'POST', body: JSON.stringify(body) }),
  loginUser: (body: { email: string; password: string }) =>
    request<AuthTokenResponse>('/api/auth/login', { method: 'POST', body: JSON.stringify(body) }),
  getGoogleSsoLogin: (opts: { redirectToFrontend?: boolean; includeGmail?: boolean; readOnly?: boolean } = {}) =>
    request<{ provider: 'google' | 'gmail' | 'outlook'; auth_url: string; state: string; scopes: string[] }>(
      '/api/auth/google/login',
      {
        params: {
          redirect_to_frontend: opts.redirectToFrontend ?? true,
          include_gmail: opts.includeGmail ?? true,
          read_only: opts.readOnly ?? false,
        },
      },
    ),
  exchangeGoogleSsoCallback: (code: string, state: string) =>
    request<AuthTokenResponse>('/api/auth/google/callback', { params: { code, state } }),
  loginWithGoogleIdToken: (idToken: string, roleTitle = 'Workspace Member') =>
    request<AuthTokenResponse>('/api/auth/google', {
      method: 'POST',
      body: JSON.stringify({ id_token: idToken, role_title: roleTitle }),
    }),
  getMe: () => request<UserOut>('/api/auth/me'),
  logoutUser: () => request<{ status: string }>('/api/auth/logout', { method: 'POST' }),

  // Accounts & OAuth
  listAccounts: () => request<AccountOut[]>('/api/accounts'),
  getGmailOAuth: (readOnly = false) =>
    request<{ provider: 'gmail'; auth_url: string; state: string; scopes: string[] }>('/api/auth/gmail/login', {
      params: { read_only: readOnly, redirect_to_frontend: true },
    }),
  getOutlookOAuth: (readOnly = false) =>
    request<{ provider: 'outlook'; auth_url: string; state: string; scopes: string[] }>('/api/auth/outlook/login', {
      params: { read_only: readOnly, redirect_to_frontend: true },
    }),
  connectImap: (body: {
    email_address: string
    display_name: string
    imap_host: string
    imap_port: number
    smtp_host?: string | null
    smtp_port: number
  }) => request<AccountOut>('/api/accounts/imap', { method: 'POST', body: JSON.stringify(body) }),
  updateAccount: (
    accountId: string,
    body: { display_name?: string | null; is_primary?: boolean | null; intelligence_enabled?: boolean | null; is_paused?: boolean | null },
  ) => request<AccountOut>(`/api/accounts/${accountId}`, { method: 'PATCH', body: JSON.stringify(body) }),
  disconnectAccount: (accountId: string) =>
    request<void>(`/api/accounts/${accountId}`, { method: 'DELETE' }),
  syncAccount: (accountId: string, limit?: number) =>
    request<{
      status: string
      account_id: string
      provider: string
      is_demo: boolean
      synced_messages: number
      removed_messages?: number
      provider_inbox_count?: number | null
      provider_trash_count?: number | null
      local_active_inbox?: number | null
    }>(
      `/api/accounts/${accountId}/sync`,
      { method: 'POST', ...(limit !== undefined ? { params: { limit } } : {}) },
    ),

  // Inbox & Threads
  listEmails: (params?: {
    account_id?: string | null
    group_id?: string | null
    folder?: EmailFolder | null
    priority?: PriorityLevel | null
    intent?: EmailIntent | null
    search?: string | null
    include_archived?: boolean
    archived_only?: boolean
    is_spam?: boolean | null
    requires_reply?: boolean | null
    is_unread_only?: boolean
    has_attachments?: boolean | null
    sort_by?: 'priority' | 'recent'
    limit?: number
    offset?: number
  }) => request<EmailListItem[]>('/api/emails', { params }),
  getThreadDetail: (threadId: string, includeDeleted = false) =>
    request<ThreadDetailResponse>(`/api/threads/${threadId}`, {
      params: includeDeleted ? { include_deleted: true } : undefined,
    }),
  openMessageAttachment: (messageId: string, attachmentIndex: number, filename: string, download = false) =>
    openAuthenticatedFile(`/api/emails/${messageId}/attachments/${attachmentIndex}`, filename, download),
  updateEmailStatus: (
    messageId: string,
    body: {
      is_read?: boolean | null
      is_archived?: boolean | null
      is_deleted?: boolean | null
      is_spam?: boolean | null
      is_starred?: boolean | null
      snoozed_until?: string | null
      clear_snooze?: boolean
    },
  ) =>
    request<{
      status: string
      message_id: string
      is_read: boolean
      is_archived: boolean
      is_deleted: boolean
      is_spam: boolean
      is_starred: boolean
      snoozed_until: string | null
      provider_synced?: boolean
      provider_note?: string | null
    }>(
      `/api/emails/${messageId}/status`,
      { method: 'PATCH', body: JSON.stringify(body) },
    ),
  permanentlyDeleteEmail: (messageId: string) =>
    request<{ status: string; message_id: string; provider_synced?: boolean; provider_note?: string | null }>(
      `/api/emails/${messageId}/permanent`,
      { method: 'DELETE' },
    ),
  emptyBin: (accountId?: string | null) =>
    request<{ status: string; removed_count: number; provider_note?: string | null }>(
      '/api/emails/bin/empty',
      { method: 'POST', params: accountId ? { account_id: accountId } : undefined },
    ),
  overrideEmailPriority: (
    messageId: string,
    body: { priority_level: PriorityLevel; user_feedback?: string | null },
  ) => request<EmailAnalysisResult>(`/api/emails/${messageId}/priority`, { method: 'PATCH', body: JSON.stringify(body) }),
  sendEmail: (body: {
    account_id: string
    thread_id?: string | null
    group_id?: string | null
    draft_id?: string | null
    recipient_email: string
    subject: string
    body_text: string
  }) =>
    request<{
      status: string
      delivery_mode: string
      recipient_count?: number
      delivered_recipients?: string[]
      message: MessageOut
      thread_id: string
      thread_updated_at: string
    }>(
      '/api/emails/send',
      { method: 'POST', body: JSON.stringify(body) },
    ),
  forwardEmail: (body: { message_id: string; account_id?: string | null; recipient_email: string; note?: string }) =>
    request<{ status: string; message: MessageOut }>('/api/emails/forward', {
      method: 'POST',
      body: JSON.stringify(body),
    }),

  // Actions
  listActions: (params?: { account_id?: string | null; status?: ActionStatus | null; assigned_to_user?: boolean | null }) =>
    request<ActionListItem[]>('/api/actions', { params }),
  updateActionStatus: (messageId: string, actionIndex: number, status: ActionStatus) =>
    request<EmailAnalysisResult>(`/api/emails/${messageId}/actions/${actionIndex}`, {
      method: 'PATCH',
      body: JSON.stringify({ status }),
    }),

  // AI Engine
  analyzeEmail: (messageId: string, forceRefresh = false) =>
    request<EmailAnalysisResult>(`/api/ai/analyze/${messageId}`, {
      method: 'POST',
      params: { force_refresh: forceRefresh },
    }),
  analyzePending: (body: { account_id?: string | null; limit?: number } = { limit: 10 }) =>
    request<{ analyzed_count: number; message_ids: string[] }>('/api/ai/analyze-pending', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  analyzeThread: (threadId: string, forceRefresh = false) =>
    request<ThreadIntelligenceResult>(`/api/ai/analyze-thread/${threadId}`, {
      method: 'POST',
      params: { force_refresh: forceRefresh },
    }),
  draftReply: (body: { message_id: string; tone: DraftTone; user_instructions?: string; save_draft?: boolean }) =>
    request<DraftReplyResponse>('/api/ai/draft-reply', { method: 'POST', body: JSON.stringify(body) }),
  draftFollowUp: (threadId: string, body: { tone: DraftTone; user_instructions?: string; save_draft?: boolean }) =>
    request<DraftReplyResponse>(`/api/ai/follow-up-draft/${threadId}`, {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  composeDraft: (body: {
    account_id: string
    recipient_email: string
    subject: string
    instructions?: string
    tone: DraftTone
    save_draft?: boolean
  }) => request<DraftReplyResponse>('/api/ai/compose-draft', { method: 'POST', body: JSON.stringify(body) }),

  // Drafts
  listDrafts: (status?: string) => request<DraftOut[]>('/api/drafts', { params: { status } }),
  createDraft: (body: {
    account_id: string
    thread_id?: string | null
    recipient_email: string
    subject: string
    body_text: string
    tone?: string
  }) => request<DraftOut>('/api/drafts', { method: 'POST', body: JSON.stringify(body) }),
  updateDraft: (
    draftId: string,
    body: { recipient_email?: string | null; subject?: string | null; body_text?: string | null; tone?: string | null; status?: string | null },
  ) => request<DraftOut>(`/api/drafts/${draftId}`, { method: 'PATCH', body: JSON.stringify(body) }),
  deleteDraft: (draftId: string) => request<void>(`/api/drafts/${draftId}`, { method: 'DELETE' }),

  // Follow-ups
  listFollowUps: (status?: string) => request<FollowUpOut[]>('/api/follow-ups', { params: { status } }),
  createFollowUp: (body: { thread_id: string; message_id?: string | null; note: string; remind_at: string }) =>
    request<FollowUpOut>('/api/follow-ups', { method: 'POST', body: JSON.stringify(body) }),
  updateFollowUp: (reminderId: string, body: { note?: string | null; remind_at?: string | null; status?: string | null }) =>
    request<FollowUpOut>(`/api/follow-ups/${reminderId}`, { method: 'PATCH', body: JSON.stringify(body) }),
  deleteFollowUp: (reminderId: string) => request<void>(`/api/follow-ups/${reminderId}`, { method: 'DELETE' }),

  // Briefing, Analytics, GreenMail, Calendar, Automations
  getBriefing: (accountId?: string) =>
    request<BriefingResponse>('/api/briefing', {
      params: accountId ? { account_id: accountId } : undefined,
    }),
  getAnalytics: (range: '7d' | '30d' | '90d' = '7d', accountId?: string) =>
    request<AnalyticsResponse>('/api/analytics', {
      params: { range, ...(accountId ? { account_id: accountId } : {}) },
    }),
  getGreenMail: (accountId?: string) =>
    request<GreenMailResponse>('/api/greenmail', {
      params: accountId ? { account_id: accountId } : undefined,
    }),
  runGreenMailCleanup: (body: {
    account_id?: string | null
    archive_newsletters: boolean
    archive_low_priority: boolean
    archive_spam: boolean
  }) =>
    request<{ status: string; archived_count: number; message_ids: string[] }>('/api/greenmail/cleanup', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  getCalendarEvents: (accountId?: string) =>
    request<CalendarEventOut[]>('/api/calendar-events', {
      params: accountId ? { account_id: accountId } : undefined,
    }),
  listAutomations: () => request<AutomationRuleOut[]>('/api/automations'),
  createAutomation: (body: {
    name: string
    description: string
    trigger_type: string
    action_type: string
    is_enabled: boolean
    config?: Record<string, unknown>
  }) => request<AutomationRuleOut>('/api/automations', { method: 'POST', body: JSON.stringify(body) }),
  updateAutomation: (
    ruleId: string,
    body: { name?: string | null; description?: string | null; is_enabled?: boolean | null; config?: Record<string, unknown> | null },
  ) => request<AutomationRuleOut>(`/api/automations/${ruleId}`, { method: 'PATCH', body: JSON.stringify(body) }),
  deleteAutomation: (ruleId: string) => request<void>(`/api/automations/${ruleId}`, { method: 'DELETE' }),

  // Groups
  listGroups: () => request<MailGroupSummaryOut[]>('/api/groups'),
  createGroup: (body: {
    name: string
    email_address?: string | null
    is_private?: boolean
    allow_member_replies?: boolean
    member_approval_policy?: 'Group owners' | 'Group managers' | 'Anyone in the group'
  }) => request<MailGroupSummaryOut>('/api/groups', { method: 'POST', body: JSON.stringify(body) }),
  getGroupDetail: (groupId: string) => request<MailGroupDetailOut>(`/api/groups/${groupId}`),
  updateGroup: (
    groupId: string,
    body: { name?: string | null; email_address?: string | null; is_private?: boolean | null; allow_member_replies?: boolean | null; member_approval_policy?: string | null },
  ) => request<MailGroupSummaryOut>(`/api/groups/${groupId}`, { method: 'PATCH', body: JSON.stringify(body) }),
  deleteGroup: (groupId: string) => request<void>(`/api/groups/${groupId}`, { method: 'DELETE' }),
  addGroupMember: (groupId: string, body: { name: string; email: string; role: 'Owner' | 'Manager' | 'Member' }) =>
    request<GroupMemberOut>(`/api/groups/${groupId}/members`, { method: 'POST', body: JSON.stringify(body) }),
  updateGroupMember: (groupId: string, memberId: string, role: 'Owner' | 'Manager' | 'Member') =>
    request<GroupMemberOut>(`/api/groups/${groupId}/members/${memberId}`, {
      method: 'PATCH',
      body: JSON.stringify({ role }),
    }),
  removeGroupMember: (groupId: string, memberId: string) =>
    request<void>(`/api/groups/${groupId}/members/${memberId}`, { method: 'DELETE' }),

  // Resources
  listResources: (params?: {
    resource_type?: string | null
    collection?: string | null
    search?: string | null
    important_only?: boolean
    limit?: number
    offset?: number
  }) => request<ResourceOut[]>('/api/resources', { params }),
  listResourceCollections: () => request<ResourceCollectionOut[]>('/api/resources/collections'),
  createResource: (body: {
    title: string
    resource_type: 'PDF' | 'Link' | 'Document'
    collection: string
    source_name: string
    meta_text?: string
    url?: string | null
    is_important?: boolean
    message_id?: string | null
  }) => request<ResourceOut>('/api/resources', { method: 'POST', body: JSON.stringify(body) }),
  updateResource: (
    resourceId: string,
    body: { title?: string | null; collection?: string | null; is_important?: boolean | null; url?: string | null },
  ) => request<ResourceOut>(`/api/resources/${resourceId}`, { method: 'PATCH', body: JSON.stringify(body) }),
  deleteResource: (resourceId: string) => request<void>(`/api/resources/${resourceId}`, { method: 'DELETE' }),
  openResourceFile: (resourceId: string, filename: string, download = false) =>
    openAuthenticatedFile(`/api/resources/${resourceId}/file`, filename, download),

  // Preferences & Privacy
  getPreferences: () => request<UserPreferenceOut>('/api/preferences'),
  updatePreferences: (body: Record<string, unknown>) =>
    request<UserPreferenceOut>('/api/preferences', { method: 'PATCH', body: JSON.stringify(body) }),
  getPrivacyInfo: () => request<PrivacyInfoResponse>('/api/privacy'),
  exportUserData: () => request<Record<string, unknown>>('/api/privacy/export', { method: 'POST' }),
  clearLearningHistory: () =>
    request<{ status: string; cleared_overrides_count: number }>('/api/privacy/learning-history', {
      method: 'DELETE',
    }),
}
