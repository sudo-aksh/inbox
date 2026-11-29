import { useEffect, useMemo, useState } from 'react'
import { api } from '../api/client'
import type { ComposeInitialData } from '../components/ComposeModal'
import { Icon } from '../components/Icons'
import { PageHeader } from '../components/PageHeader'
import { PaginationBar } from '../components/PaginationBar'
import type { AccountOut, DraftOut, DraftTone, EmailFolder, EmailListItem } from '../types/api'
import { formatDateTime, formatRelativeTime, getInitials, priorityBadgeClasses } from '../utils/format'

type InboxTab =
  | 'Inbox'
  | 'Starred'
  | 'Snoozed'
  | 'Sent'
  | 'Drafts'
  | 'Purchases'
  | 'Spam'
  | 'Bin'
  | 'Archived'

const FOLDER_TABS: { label: InboxTab; folder: EmailFolder }[] = [
  { label: 'Inbox', folder: 'inbox' },
  { label: 'Starred', folder: 'starred' },
  { label: 'Snoozed', folder: 'snoozed' },
  { label: 'Sent', folder: 'sent' },
  { label: 'Drafts', folder: 'drafts' },
  { label: 'Purchases', folder: 'purchases' },
  { label: 'Spam', folder: 'spam' },
  { label: 'Bin', folder: 'bin' },
  { label: 'Archived', folder: 'archived' },
]

const FOLDER_BY_TAB: Record<InboxTab, EmailFolder> = Object.fromEntries(
  FOLDER_TABS.map((t) => [t.label, t.folder]),
) as Record<InboxTab, EmailFolder>

const PAGE_SIZE = 25

function computeSnoozeIso(preset: '4h' | 'tomorrow' | 'next_week'): string {
  const now = new Date()
  if (preset === '4h') {
    return new Date(now.getTime() + 4 * 60 * 60 * 1000).toISOString()
  }
  if (preset === 'tomorrow') {
    const next = new Date(now)
    next.setDate(next.getDate() + 1)
    next.setHours(9, 0, 0, 0)
    return next.toISOString()
  }
  const nextWeek = new Date(now)
  nextWeek.setDate(nextWeek.getDate() + 7)
  nextWeek.setHours(9, 0, 0, 0)
  return nextWeek.toISOString()
}

export function AllInboxPage({
  activeAccount,
  accountsCount,
  drafts = [],
  search,
  refreshKey = 0,
  onOpenCompose,
  onOpenThread,
  onGlobalRefresh,
  onNotify,
}: {
  activeAccount: AccountOut | null
  accountsCount: number
  drafts?: DraftOut[]
  search: string
  refreshKey?: number
  onOpenCompose: (data?: ComposeInitialData) => void
  onOpenThread: (threadId: string, includeDeleted?: boolean) => void
  onGlobalRefresh: () => void
  onNotify: (msg: string) => void
}) {
  const [tab, setTab] = useState<InboxTab>('Inbox')
  const [unreadOnly, setUnreadOnly] = useState(false)
  const [requiresReplyOnly, setRequiresReplyOnly] = useState(false)
  const [hasAttachmentsOnly, setHasAttachmentsOnly] = useState(false)
  const [sortBy, setSortBy] = useState<'priority' | 'recent'>('recent')
  const [page, setPage] = useState(1)
  const [items, setItems] = useState<EmailListItem[]>([])
  const [hasMore, setHasMore] = useState(false)
  const [loading, setLoading] = useState(true)
  const [analyzing, setAnalyzing] = useState(false)
  const [emptyingBin, setEmptyingBin] = useState(false)
  const [snoozeMenuId, setSnoozeMenuId] = useState<string | null>(null)

  useEffect(() => {
    setPage(1)
    setSnoozeMenuId(null)
  }, [activeAccount?.id, tab, unreadOnly, requiresReplyOnly, hasAttachmentsOnly, sortBy, search])

  const loadInbox = async (targetPage: number = page, silent = false) => {
    if (!silent) setLoading(true)
    try {
      const folder = FOLDER_BY_TAB[tab]
      const data = await api.listEmails({
        account_id: activeAccount?.id ?? undefined,
        folder,
        search: search.trim() || undefined,
        is_unread_only: unreadOnly || undefined,
        requires_reply: requiresReplyOnly ? true : undefined,
        has_attachments: hasAttachmentsOnly ? true : undefined,
        sort_by: sortBy,
        limit: PAGE_SIZE + 1,
        offset: (targetPage - 1) * PAGE_SIZE,
      })
      setHasMore(data.length > PAGE_SIZE)
      setItems(data.slice(0, PAGE_SIZE))
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not fetch emails')
    } finally {
      if (!silent) setLoading(false)
    }
  }

  useEffect(() => {
    void loadInbox(page, items.length > 0)
  }, [activeAccount?.id, tab, unreadOnly, requiresReplyOnly, hasAttachmentsOnly, sortBy, search, page, refreshKey])

  const localDrafts = useMemo(() => {
    if (tab !== 'Drafts') return []
    const q = search.trim().toLowerCase()
    const accountId = activeAccount?.id
    return drafts.filter((d) => {
      if (d.status !== 'draft') return false
      if (accountId && d.account_id !== accountId) return false
      if (!q) return true
      return (
        d.subject.toLowerCase().includes(q) ||
        d.recipient_email.toLowerCase().includes(q) ||
        d.body_text.toLowerCase().includes(q)
      )
    })
  }, [tab, drafts, activeAccount, search])

  const applyStatusPatch = async (
    e: React.MouseEvent,
    item: EmailListItem,
    patch: Parameters<typeof api.updateEmailStatus>[1],
    successLabel: string,
  ) => {
    e.stopPropagation()
    setSnoozeMenuId(null)
    try {
      const res = await api.updateEmailStatus(item.id, patch)
      onNotify(res.provider_note ? `${successLabel} · ${res.provider_note}` : successLabel)
      await loadInbox(page, true)
      onGlobalRefresh()
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Status update failed')
    }
  }

  const handleDeleteForever = async (e: React.MouseEvent, item: EmailListItem) => {
    e.stopPropagation()
    if (!window.confirm(`Delete "${item.subject}" permanently? This cannot be undone.`)) return
    try {
      const res = await api.permanentlyDeleteEmail(item.id)
      onNotify(res.provider_note ? `Deleted forever · ${res.provider_note}` : 'Deleted forever')
      await loadInbox(page, true)
      onGlobalRefresh()
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Permanent delete failed')
    }
  }

  const handleEmptyBin = async () => {
    if (!window.confirm('Permanently delete all messages in Bin? This cannot be undone.')) return
    setEmptyingBin(true)
    try {
      const res = await api.emptyBin(activeAccount?.id ?? undefined)
      onNotify(
        res.provider_note
          ? `Emptied Bin (${res.removed_count}) · ${res.provider_note}`
          : `Cleared ${res.removed_count} message${res.removed_count === 1 ? '' : 's'} from Bin view`,
      )
      await loadInbox(1, true)
      onGlobalRefresh()
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not empty Bin')
    } finally {
      setEmptyingBin(false)
    }
  }

  const handleAnalyzePending = async () => {
    setAnalyzing(true)
    try {
      const res = await api.analyzePending({ account_id: activeAccount?.id ?? null, limit: 10 })
      onNotify(`Analyzed ${res.analyzed_count} pending email${res.analyzed_count === 1 ? '' : 's'}`)
      await loadInbox(page, true)
      onGlobalRefresh()
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Batch analysis failed')
    } finally {
      setAnalyzing(false)
    }
  }

  const isEmpty = items.length === 0 && localDrafts.length === 0

  return (
    <>
      <PageHeader
        page="All inbox"
        activeAccount={activeAccount}
        accountsCount={accountsCount}
        showNewMessage
        onCompose={() => onOpenCompose()}
      />

      <div className="flex flex-col gap-2 rounded-t-[11px] border border-[#e5e0d8] bg-[#fcfbf9] px-3 py-2.5 dark:border-[#454c46] dark:bg-[#303632]">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap gap-1">
            {FOLDER_TABS.map(({ label }) => (
              <button
                type="button"
                key={label}
                onClick={() => setTab(label)}
                className={`rounded-[7px] px-2.5 py-1.5 text-[10px] transition ${
                  tab === label
                    ? 'bg-[#e6ede8] font-bold text-[#264435] dark:bg-[#2d4035] dark:text-[#b8d8c4]'
                    : 'text-[#70736e] hover:bg-[#f2efe8] dark:text-[#aeb6b0] dark:hover:bg-[#383e39]'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {tab === 'Bin' && items.length > 0 && (
              <button
                type="button"
                disabled={emptyingBin}
                onClick={handleEmptyBin}
                className="flex h-8 items-center gap-1.5 rounded-[7px] border border-[#e7cfc8] bg-[#fbf3f1] px-3 text-[10px] font-semibold text-[#9a4b35] hover:bg-[#f6e5e0] disabled:opacity-60 dark:border-[#5a423c] dark:bg-[#3b2f2c] dark:text-[#e1a595]"
              >
                <Icon name="trash" size={12} /> {emptyingBin ? 'Emptying...' : 'Empty Bin'}
              </button>
            )}

            <select
              aria-label="Sort emails"
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as 'priority' | 'recent')}
              className="h-8 rounded-[7px] border border-[#dfdad1] bg-[#faf8f5] px-2.5 text-[10px] font-semibold outline-none dark:border-[#4b534c] dark:bg-[#383e39] dark:text-[#d1d7d2]"
            >
              <option value="priority">Sort: AI Priority</option>
              <option value="recent">Sort: Most Recent</option>
            </select>

            <button
              type="button"
              disabled={analyzing}
              onClick={handleAnalyzePending}
              className="flex h-8 items-center gap-1.5 rounded-[7px] border border-[#dfdad1] bg-[#faf8f5] px-3 text-[10px] font-semibold text-[#2f5845] hover:bg-[#eef4f0] disabled:opacity-60 dark:border-[#4b534c] dark:bg-[#383e39] dark:text-[#b8d8c4]"
            >
              <Icon name="sparkle" size={13} /> {analyzing ? 'Analyzing...' : 'Analyze pending'}
            </button>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5 border-t border-[#f0ece4] pt-2 dark:border-[#3e453f]">
          <span className="mr-1 text-[9px] font-bold tracking-[0.7px] text-[#8d8a84]">FILTERS:</span>
          {[
            { label: 'Unread', active: unreadOnly, toggle: () => setUnreadOnly((v) => !v) },
            { label: 'Needs reply', active: requiresReplyOnly, toggle: () => setRequiresReplyOnly((v) => !v) },
            { label: 'Has attachments', active: hasAttachmentsOnly, toggle: () => setHasAttachmentsOnly((v) => !v) },
          ].map((flt) => (
            <button
              type="button"
              key={flt.label}
              onClick={flt.toggle}
              className={`rounded-full border px-2.5 py-0.5 text-[9px] font-semibold transition ${
                flt.active
                  ? 'border-[#2f5845] bg-[#e6ede8] text-[#264435] dark:border-[#8fbaa0] dark:bg-[#2d4035] dark:text-[#b8d8c4]'
                  : 'border-[#e3ded6] text-[#70736e] hover:bg-[#f2efe8] dark:border-[#4b534c] dark:text-[#aeb6b0]'
              }`}
            >
              {flt.label}
            </button>
          ))}
        </div>
      </div>

      <section className="overflow-hidden rounded-b-[11px] border border-t-0 border-[#e5e0d8] bg-[#fcfbf9] dark:border-[#454c46] dark:bg-[#303632]">
        <div className="hidden grid-cols-[minmax(280px,1.15fr)_1fr_190px] gap-4 bg-[#f4f1ec] px-14 py-2.5 text-[8px] font-bold tracking-[0.9px] text-[#99968f] md:grid dark:bg-[#383e39] dark:text-[#a1aaa3]">
          <span>CONVERSATION</span>
          <span>INTELLIGENCE</span>
          <span className="text-right">TIME &amp; ACTIONS</span>
        </div>

        {loading ? (
          <div className="p-12 text-center text-[11px] text-[#7b7d78]">Loading {tab.toLowerCase()} from backend...</div>
        ) : isEmpty ? (
          <div className="p-14 text-center text-[#7b7d78]">
            <Icon name="search" size={24} className="mx-auto mb-2" />
            <h3 className="font-serif text-[20px] font-medium">No conversations in {tab}</h3>
            <p className="mt-1 text-[11px]">
              {tab === 'Bin'
                ? 'Trash is clean. Deleted messages from Gmail Sync appear only here.'
                : 'Try another folder, filter, or search term.'}
            </p>
          </div>
        ) : (
          <>
            <div className="divide-y divide-[#ebe7df] dark:divide-[#454c46]">
              {tab === 'Drafts' &&
                localDrafts.map((draft) => (
                  <div
                    key={`local_draft_${draft.id}`}
                    onClick={() =>
                      onOpenCompose({
                        draftId: draft.id,
                        accountId: draft.account_id,
                        threadId: draft.thread_id,
                        recipientEmail: draft.recipient_email,
                        subject: draft.subject,
                        bodyText: draft.body_text,
                        tone: (draft.tone as DraftTone) || 'Professional',
                        mode: 'compose',
                      })
                    }
                    role="button"
                    tabIndex={0}
                    onKeyDown={(e) =>
                      e.key === 'Enter' &&
                      onOpenCompose({
                        draftId: draft.id,
                        accountId: draft.account_id,
                        threadId: draft.thread_id,
                        recipientEmail: draft.recipient_email,
                        subject: draft.subject,
                        bodyText: draft.body_text,
                        tone: (draft.tone as DraftTone) || 'Professional',
                        mode: 'compose',
                      })
                    }
                    className="grid cursor-pointer grid-cols-1 items-center gap-3 px-4 py-3 transition hover:bg-[#f8f6f2] md:grid-cols-[31px_minmax(220px,1.1fr)_78px_minmax(200px,1fr)_190px] dark:hover:bg-[#39443d]"
                  >
                    <div className="grid h-[31px] w-[31px] place-items-center rounded-lg bg-[#f3e9e4] text-[9px] font-bold text-[#9a4b35] dark:bg-[#493731] dark:text-[#e1a595]">
                      DR
                    </div>
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <strong className="text-[11px] font-bold text-[#9a4b35] dark:text-[#e1a595]">Draft</strong>
                        <span className="truncate text-[9px] text-[#8d8a84]">
                          To: {draft.recipient_email || '(no recipient)'}
                        </span>
                      </div>
                      <p className="mt-0.5 truncate font-serif text-[14px] font-medium text-[#181c19] dark:text-[#edf1ee]">
                        {draft.subject || '(No subject)'}
                      </p>
                    </div>
                    <div>
                      <span className="inline-block rounded bg-[#f5e9e4] px-1.5 py-0.5 text-[8px] font-bold text-[#9a4b35] dark:bg-[#493731] dark:text-[#e1a595]">
                        WORKSPACE
                      </span>
                    </div>
                    <p className="line-clamp-2 text-[10px] leading-relaxed text-[#6c716c] dark:text-[#b2bbb4]">
                      {draft.body_text || 'Saved draft — click to continue composing'}
                    </p>
                    <div className="flex items-center justify-end gap-2">
                      <span className="rounded border border-[#e3ded6] px-2 py-0.5 text-[8px] font-semibold text-[#2f5845] dark:border-[#4b534c] dark:text-[#b8d8c4]">
                        Resume
                      </span>
                      <time className="min-w-[44px] text-right text-[9px] text-[#898983]">
                        {formatRelativeTime(draft.updated_at)}
                      </time>
                    </div>
                  </div>
                ))}

              {items.map((email) => (
                <div
                  key={email.id}
                  onClick={() => onOpenThread(email.thread_id, tab === 'Bin')}
                  role="button"
                  tabIndex={0}
                  onKeyDown={(e) => e.key === 'Enter' && onOpenThread(email.thread_id, tab === 'Bin')}
                  className="grid cursor-pointer grid-cols-1 items-center gap-3 px-4 py-3 transition hover:bg-[#f8f6f2] md:grid-cols-[31px_minmax(220px,1.1fr)_78px_minmax(200px,1fr)_190px] dark:hover:bg-[#39443d]"
                >
                  <div className="grid h-[31px] w-[31px] place-items-center rounded-lg bg-[#e9e5de] text-[9px] font-bold text-[#565a55] dark:bg-[#3b423c] dark:text-[#d5dcd7]">
                    {getInitials(email.is_sent ? email.recipient_email : email.sender_name)}
                  </div>

                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <strong className={`truncate text-[11px] ${email.is_read ? 'font-medium' : 'font-bold'}`}>
                        {email.is_sent ? `To: ${email.recipient_email}` : email.sender_name}
                      </strong>
                      {!email.is_read && <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-[#2f5845] dark:bg-[#8fbaa0]" />}
                      <span className="shrink-0 text-[9px] text-[#8d8a84]">· {email.provider}</span>
                      {email.snoozed_until && (
                        <span className="rounded bg-[#eef2eb] px-1.5 py-0.5 text-[8px] font-semibold text-[#2f5845] dark:bg-[#2d4035] dark:text-[#b8d8c4]">
                          Snoozed until {formatDateTime(email.snoozed_until)}
                        </span>
                      )}
                    </div>
                    <p className="mt-0.5 truncate font-serif text-[14px] font-medium text-[#181c19] dark:text-[#edf1ee]">
                      {email.subject}
                    </p>
                  </div>

                  <div>
                    {email.priority_level ? (
                      <span className={`inline-block rounded px-1.5 py-0.5 text-[8px] font-extrabold ${priorityBadgeClasses(email.priority_level)}`}>
                        {email.priority_level}
                      </span>
                    ) : (
                      <span className="inline-block rounded bg-[#eeeae3] px-1.5 py-0.5 text-[8px] font-semibold text-[#777a74] dark:bg-[#383e39] dark:text-[#aeb6b0]">
                        UNANALYZED
                      </span>
                    )}
                  </div>

                  <p className="line-clamp-2 text-[10px] leading-relaxed text-[#6c716c] dark:text-[#b2bbb4]">
                    {email.ai_summary_short || email.snippet}
                  </p>

                  <div className="relative flex items-center justify-end gap-1">
                    {tab !== 'Bin' && (
                      <button
                        type="button"
                        onClick={(e) =>
                          applyStatusPatch(
                            e,
                            email,
                            { is_starred: !email.is_starred },
                            email.is_starred ? 'Removed star' : 'Starred',
                          )
                        }
                        title={email.is_starred ? 'Remove star' : 'Star message'}
                        className="grid h-6 w-6 place-items-center rounded hover:bg-[#efe9da] dark:hover:bg-[#444a42]"
                      >
                        <Icon
                          name="star"
                          size={12}
                          className={
                            email.is_starred
                              ? 'text-[#d49724] [&_polygon]:fill-[#d49724]'
                              : 'text-[#898983]'
                          }
                        />
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={(e) =>
                        applyStatusPatch(
                          e,
                          email,
                          { is_read: !email.is_read },
                          email.is_read ? 'Marked unread' : 'Marked read',
                        )
                      }
                      title={email.is_read ? 'Mark unread' : 'Mark read'}
                      className="rounded border border-[#e3ded6] px-1.5 py-0.5 text-[8px] font-semibold text-[#555a56] hover:bg-[#efece6] dark:border-[#4b534c] dark:text-[#c7cec9]"
                    >
                      {email.is_read ? 'Unread' : 'Read'}
                    </button>

                    {tab === 'Bin' ? (
                      <>
                        <button
                          type="button"
                          onClick={(e) => applyStatusPatch(e, email, { is_deleted: false }, 'Restored to Inbox')}
                          title="Restore to Inbox"
                          className="rounded border border-[#d6ded8] bg-[#f4f7f5] px-1.5 py-0.5 text-[8px] font-semibold text-[#2f5845] hover:bg-[#e7efe9] dark:border-[#455c4d] dark:bg-[#2d4035] dark:text-[#b8d8c4]"
                        >
                          Restore
                        </button>
                        <button
                          type="button"
                          onClick={(e) => handleDeleteForever(e, email)}
                          title="Delete forever"
                          className="grid h-6 w-6 place-items-center rounded text-[#9a4b35] hover:bg-[#f4e4df] dark:text-[#e1a595]"
                        >
                          <Icon name="trash" size={12} />
                        </button>
                      </>
                    ) : (
                      <>
                        {email.snoozed_until ? (
                          <button
                            type="button"
                            onClick={(e) => applyStatusPatch(e, email, { clear_snooze: true }, 'Unsnoozed to Inbox')}
                            title="Unsnooze"
                            className="rounded border border-[#d6ded8] bg-[#f4f7f5] px-1.5 py-0.5 text-[8px] font-semibold text-[#2f5845] hover:bg-[#e7efe9] dark:border-[#455c4d] dark:bg-[#2d4035] dark:text-[#b8d8c4]"
                          >
                            Wake
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation()
                              setSnoozeMenuId((prev) => (prev === email.id ? null : email.id))
                            }}
                            title="Snooze"
                            className="grid h-6 w-6 place-items-center rounded text-[#6c716c] hover:bg-[#e8eee9] dark:text-[#aeb6b0]"
                          >
                            <Icon name="clock" size={12} />
                          </button>
                        )}

                        {tab === 'Spam' ? (
                          <button
                            type="button"
                            onClick={(e) => applyStatusPatch(e, email, { is_spam: false }, 'Moved out of Spam')}
                            title="Not spam"
                            className="rounded border border-[#e3ded6] px-1.5 py-0.5 text-[8px] font-semibold text-[#555a56] hover:bg-[#efece6] dark:border-[#4b534c] dark:text-[#c7cec9]"
                          >
                            Not spam
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={(e) =>
                              applyStatusPatch(
                                e,
                                email,
                                { is_archived: !email.is_archived },
                                email.is_archived ? 'Restored to Inbox' : 'Archived message',
                              )
                            }
                            title={email.is_archived ? 'Unarchive' : 'Archive'}
                            className="grid h-6 w-6 place-items-center rounded text-[#6c716c] hover:bg-[#e8eee9] dark:text-[#aeb6b0]"
                          >
                            <Icon name="archive" size={12} />
                          </button>
                        )}

                        <button
                          type="button"
                          onClick={(e) => applyStatusPatch(e, email, { is_deleted: true }, 'Moved to Bin')}
                          title="Move to Bin"
                          className="grid h-6 w-6 place-items-center rounded text-[#9a4b35] hover:bg-[#f4e4df] dark:text-[#e1a595]"
                        >
                          <Icon name="trash" size={12} />
                        </button>
                      </>
                    )}

                    <time className="min-w-[40px] text-right text-[9px] text-[#898983]">
                      {formatRelativeTime(email.received_at)}
                    </time>

                    {snoozeMenuId === email.id && (
                      <div
                        onClick={(e) => e.stopPropagation()}
                        className="absolute right-8 top-7 z-20 flex w-36 flex-col rounded-lg border border-[#dfd9ce] bg-[#fcfbf9] p-1 shadow-lg dark:border-[#4b534c] dark:bg-[#303632]"
                      >
                        <button
                          type="button"
                          onClick={(e) =>
                            applyStatusPatch(
                              e,
                              email,
                              { snoozed_until: computeSnoozeIso('4h') },
                              'Snoozed for 4 hours',
                            )
                          }
                          className="rounded px-2 py-1 text-left text-[10px] hover:bg-[#eef4f0] dark:hover:bg-[#39443d]"
                        >
                          Later today (4h)
                        </button>
                        <button
                          type="button"
                          onClick={(e) =>
                            applyStatusPatch(
                              e,
                              email,
                              { snoozed_until: computeSnoozeIso('tomorrow') },
                              'Snoozed until tomorrow 9 AM',
                            )
                          }
                          className="rounded px-2 py-1 text-left text-[10px] hover:bg-[#eef4f0] dark:hover:bg-[#39443d]"
                        >
                          Tomorrow (9 AM)
                        </button>
                        <button
                          type="button"
                          onClick={(e) =>
                            applyStatusPatch(
                              e,
                              email,
                              { snoozed_until: computeSnoozeIso('next_week') },
                              'Snoozed for 1 week',
                            )
                          }
                          className="rounded px-2 py-1 text-left text-[10px] hover:bg-[#eef4f0] dark:hover:bg-[#39443d]"
                        >
                          Next week
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              ))}
            </div>
            <PaginationBar
              page={page}
              pageSize={PAGE_SIZE}
              itemCount={items.length}
              hasMore={hasMore}
              loading={loading}
              onPageChange={(nextPage) => {
                setPage(nextPage)
                window.scrollTo({ top: 0, behavior: 'smooth' })
              }}
            />
          </>
        )}
      </section>
    </>
  )
}
