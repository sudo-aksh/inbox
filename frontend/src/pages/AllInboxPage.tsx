import { useEffect, useState } from 'react'
import { api } from '../api/client'
import { Icon } from '../components/Icons'
import { PageHeader } from '../components/PageHeader'
import type { AccountOut, EmailListItem } from '../types/api'
import { formatRelativeTime, getInitials, priorityBadgeClasses } from '../utils/format'

type InboxTab = 'All' | 'Unread' | 'Requires reply' | 'Has attachments' | 'Archived' | 'Spam'

export function AllInboxPage({
  activeAccount,
  accountsCount,
  search,
  onOpenCompose,
  onOpenThread,
  onGlobalRefresh,
  onNotify,
}: {
  activeAccount: AccountOut | null
  accountsCount: number
  search: string
  onOpenCompose: () => void
  onOpenThread: (threadId: string) => void
  onGlobalRefresh: () => void
  onNotify: (msg: string) => void
}) {
  const [tab, setTab] = useState<InboxTab>('All')
  const [sortBy, setSortBy] = useState<'priority' | 'recent'>('priority')
  const [items, setItems] = useState<EmailListItem[]>([])
  const [loading, setLoading] = useState(true)
  const [analyzing, setAnalyzing] = useState(false)

  const loadInbox = async () => {
    setLoading(true)
    try {
      const data = await api.listEmails({
        account_id: activeAccount?.id ?? undefined,
        search: search.trim() || undefined,
        include_archived: tab === 'Archived',
        is_spam: tab === 'Spam' ? true : false,
        is_unread_only: tab === 'Unread',
        requires_reply: tab === 'Requires reply' ? true : undefined,
        has_attachments: tab === 'Has attachments' ? true : undefined,
        sort_by: sortBy,
      })
      const filtered = tab === 'Archived' ? data.filter((e) => e.is_archived) : data
      setItems(filtered)
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not fetch emails')
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    void loadInbox()
  }, [activeAccount?.id, tab, sortBy, search])

  const handleAnalyzePending = async () => {
    setAnalyzing(true)
    try {
      const res = await api.analyzePending({ account_id: activeAccount?.id ?? null, limit: 10 })
      onNotify(`Analyzed ${res.analyzed_count} pending email${res.analyzed_count === 1 ? '' : 's'}`)
      await loadInbox()
      onGlobalRefresh()
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Batch analysis failed')
    } finally {
      setAnalyzing(false)
    }
  }

  const toggleRead = async (e: React.MouseEvent, item: EmailListItem) => {
    e.stopPropagation()
    try {
      await api.updateEmailStatus(item.id, { is_read: !item.is_read })
      onNotify(item.is_read ? 'Marked unread' : 'Marked read')
      await loadInbox()
      onGlobalRefresh()
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Status update failed')
    }
  }

  const toggleArchive = async (e: React.MouseEvent, item: EmailListItem) => {
    e.stopPropagation()
    try {
      await api.updateEmailStatus(item.id, { is_archived: !item.is_archived })
      onNotify(item.is_archived ? 'Restored to inbox' : 'Archived message')
      await loadInbox()
      onGlobalRefresh()
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Archive failed')
    }
  }

  return (
    <>
      <PageHeader
        page="All inbox"
        activeAccount={activeAccount}
        accountsCount={accountsCount}
        showNewMessage
        onCompose={onOpenCompose}
      />

      <div className="flex flex-wrap items-center justify-between gap-2 rounded-t-[11px] border border-[#e5e0d8] bg-[#fcfbf9] px-3 py-2 dark:border-[#454c46] dark:bg-[#303632]">
        <div className="flex flex-wrap gap-1">
          {(['All', 'Unread', 'Requires reply', 'Has attachments', 'Archived', 'Spam'] as InboxTab[]).map((item) => (
            <button
              type="button"
              key={item}
              onClick={() => setTab(item)}
              className={`rounded-[7px] px-3 py-1.5 text-[10px] transition ${
                tab === item
                  ? 'bg-[#e6ede8] font-bold text-[#264435] dark:bg-[#2d4035] dark:text-[#b8d8c4]'
                  : 'text-[#70736e] hover:bg-[#f2efe8] dark:text-[#aeb6b0] dark:hover:bg-[#383e39]'
              }`}
            >
              {item}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-2">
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

      <section className="overflow-hidden rounded-b-[11px] border border-t-0 border-[#e5e0d8] bg-[#fcfbf9] dark:border-[#454c46] dark:bg-[#303632]">
        <div className="hidden grid-cols-[minmax(280px,1.15fr)_1fr_115px] gap-4 bg-[#f4f1ec] px-14 py-2.5 text-[8px] font-bold tracking-[0.9px] text-[#99968f] md:grid dark:bg-[#383e39] dark:text-[#a1aaa3]">
          <span>CONVERSATION</span>
          <span>INTELLIGENCE</span>
          <span className="text-right">TIME &amp; ACTIONS</span>
        </div>

        {loading ? (
          <div className="p-12 text-center text-[11px] text-[#7b7d78]">Loading inbox from backend...</div>
        ) : items.length === 0 ? (
          <div className="p-14 text-center text-[#7b7d78]">
            <Icon name="search" size={24} className="mx-auto mb-2" />
            <h3 className="font-serif text-[20px] font-medium">No conversations found</h3>
            <p className="mt-1 text-[11px]">Try another filter or search term.</p>
          </div>
        ) : (
          <div className="divide-y divide-[#ebe7df] dark:divide-[#454c46]">
            {items.map((email) => (
              <div
                key={email.id}
                onClick={() => onOpenThread(email.thread_id)}
                role="button"
                tabIndex={0}
                onKeyDown={(e) => e.key === 'Enter' && onOpenThread(email.thread_id)}
                className="grid cursor-pointer grid-cols-1 items-center gap-3 px-4 py-3 transition hover:bg-[#f8f6f2] md:grid-cols-[31px_minmax(220px,1.1fr)_78px_minmax(200px,1fr)_115px] dark:hover:bg-[#39443d]"
              >
                <div className="grid h-[31px] w-[31px] place-items-center rounded-lg bg-[#e9e5de] text-[9px] font-bold text-[#565a55] dark:bg-[#3b423c] dark:text-[#d5dcd7]">
                  {getInitials(email.sender_name)}
                </div>

                <div className="min-w-0">
                  <div className="flex items-center gap-1.5">
                    <strong className={`text-[11px] ${email.is_read ? 'font-medium' : 'font-bold'}`}>
                      {email.sender_name}
                    </strong>
                    {!email.is_read && <span className="h-1.5 w-1.5 rounded-full bg-[#2f5845] dark:bg-[#8fbaa0]" />}
                    <span className="text-[9px] text-[#8d8a84]">· {email.provider}</span>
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

                <div className="flex items-center justify-end gap-1.5">
                  <button
                    type="button"
                    onClick={(e) => toggleRead(e, email)}
                    title={email.is_read ? 'Mark unread' : 'Mark read'}
                    className="rounded border border-[#e3ded6] px-1.5 py-0.5 text-[8px] font-semibold text-[#555a56] hover:bg-[#efece6] dark:border-[#4b534c] dark:text-[#c7cec9]"
                  >
                    {email.is_read ? 'Unread' : 'Read'}
                  </button>
                  <button
                    type="button"
                    onClick={(e) => toggleArchive(e, email)}
                    title={email.is_archived ? 'Unarchive' : 'Archive'}
                    className="grid h-6 w-6 place-items-center rounded text-[#6c716c] hover:bg-[#e8eee9] dark:text-[#aeb6b0]"
                  >
                    <Icon name="archive" size={12} />
                  </button>
                  <time className="min-w-[44px] text-right text-[9px] text-[#898983]">
                    {formatRelativeTime(email.received_at)}
                  </time>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>
    </>
  )
}
