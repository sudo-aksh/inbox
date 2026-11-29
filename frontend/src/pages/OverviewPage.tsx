import type { ComposeInitialData } from '../components/ComposeModal'
import { EmailCard } from '../components/EmailCard'
import { Icon } from '../components/Icons'
import { MetricCard } from '../components/MetricCard'
import type { RecordsDrawerConfig } from '../components/RecordsDrawer'
import type {
  AccountOut,
  AnalyticsResponse,
  BriefingResponse,
  DraftOut,
  EmailListItem,
  GreenMailResponse,
  PageId,
  UserOut,
} from '../types/api'
import { firstName } from '../utils/format'

export function OverviewPage({
  currentUser,
  activeAccount,
  accounts,
  emails,
  drafts,
  briefing,
  analytics,
  greenmail,
  onNavigate,
  onOpenThread,
  onOpenCompose,
  onOpenRecords,
  onRefresh,
  onNotify,
}: {
  currentUser: UserOut | null
  activeAccount: AccountOut | null
  accounts: AccountOut[]
  emails: EmailListItem[]
  drafts: DraftOut[]
  briefing: BriefingResponse | null
  analytics: AnalyticsResponse | null
  greenmail: GreenMailResponse | null
  onNavigate: (page: PageId) => void
  onOpenThread: (threadId: string) => void
  onOpenCompose: (data: ComposeInitialData) => void
  onOpenRecords: (config: RecordsDrawerConfig) => void
  onRefresh: () => void
  onNotify: (msg: string) => void
}) {
  const primaryAccount = activeAccount || accounts.find((a) => a.is_primary) || accounts[0] || null
  const greetingName = firstName(currentUser?.full_name || primaryAccount?.display_name)
  const todayFormatted = new Date()
    .toLocaleDateString('en-US', {
      weekday: 'long',
      day: 'numeric',
      month: 'long',
      year: 'numeric',
    })
    .toUpperCase()

  const activeEmails = emails.filter((e) => !e.is_archived && !e.is_spam)
  const pendingReplies = activeEmails.filter((e) => e.requires_reply)
  const criticalEmails = activeEmails.filter((e) => e.priority_level === 'CRITICAL')
  const highEmails = activeEmails.filter((e) => e.priority_level === 'HIGH')

  const totalIncoming = activeAccount ? activeEmails.length : (analytics?.active_messages ?? activeEmails.length)
  const replyCount = activeAccount ? pendingReplies.length : (briefing?.counts.pending_replies ?? pendingReplies.length)
  const criticalCount = activeAccount ? criticalEmails.length : (briefing?.counts.critical ?? criticalEmails.length)
  const draftsCount = activeAccount
    ? drafts.filter((d) => d.account_id === activeAccount.id).length
    : (briefing?.counts.drafts_ready_for_review ?? drafts.length)
  const highCount = activeAccount ? highEmails.length : (briefing?.counts.high ?? highEmails.length)
  const deadlinesCount = briefing?.counts.upcoming_deadlines ?? activeEmails.filter((e) => e.has_action).length

  const radarEmails = activeEmails.slice(0, 4)
  const nextMoves = (briefing?.upcoming_deadlines ?? []).slice(0, 3)
  const cleanupPercent = greenmail?.cleanup_review_percent ?? 0

  return (
    <>
      <section className="mb-6 flex flex-wrap items-end justify-between gap-4">
        <div>
          <div className="flex items-center gap-2 text-[9px] font-bold tracking-[1px] text-[#777a75] dark:text-[#9ca59e]">
            <span>{todayFormatted}</span>
            <i className="h-[3px] w-[3px] rounded-full bg-[#c6c1b8]" />
            <b className="text-[#496753] dark:text-[#8fbaa0]">LIVE OVERVIEW</b>
          </div>
          <h1 className="mt-2 mb-0.5 font-serif text-[clamp(32px,3.2vw,44px)] font-medium leading-none tracking-[-1.4px] text-[#181c19] dark:text-[#edf1ed]">
            Good morning, {greetingName}{' '}
            <span className="align-[8px] text-[18px] text-[#d96b43]">✦</span>
          </h1>
          <p className="mt-1.5 font-serif text-[14px] text-[#686b66] dark:text-[#9ca59e]">
            {activeAccount
              ? `Showing live intelligence for ${activeAccount.display_name}.`
              : 'Live intelligence unified across your connected accounts.'}
          </p>
        </div>

        <div className="text-right">
          <span className="block text-[8px] font-bold tracking-[1px] text-[#939089]">
            YOUR EXECUTIVE WORKSPACE
          </span>
          <strong className="mt-1 inline-flex items-center gap-1.5 text-[10px] font-semibold text-[#181c19] dark:text-[#dce3de]">
            <i className="h-1.5 w-1.5 rounded-full bg-[#5c8a6d]" />
            {activeAccount ? activeAccount.email_address : `${accounts.length} Connected Inboxes`}
          </strong>
        </div>
      </section>

      <section className="mb-5 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <MetricCard
          eyebrow="ACTIVE INBOX"
          value={totalIncoming.toLocaleString()}
          note={activeAccount ? 'Filtered to selected account' : 'Across connected inboxes'}
          tone="blush"
          onClick={() =>
            onOpenRecords({
              kind: 'emails',
              title: 'Active inbox conversations',
              category: 'Inbox',
              items: activeEmails,
            })
          }
        />
        <MetricCard
          eyebrow="RESPONSES TO MANAGE"
          value={replyCount.toLocaleString()}
          note="Conversations requiring your reply"
          onClick={() =>
            onOpenRecords({
              kind: 'emails',
              title: 'Pending replies',
              category: 'Responses',
              items: pendingReplies,
            })
          }
        />
        <MetricCard
          eyebrow="NEEDS YOUR ATTENTION"
          value={String(criticalCount)}
          note="Critical conversations to review"
          badge={criticalCount > 0 ? 'NOW' : undefined}
          onClick={() =>
            onOpenRecords({
              kind: 'emails',
              title: 'Critical conversations',
              category: 'Critical',
              items: criticalEmails,
            })
          }
        />
        <MetricCard
          eyebrow="DRAFTS PREPARED"
          value={String(draftsCount)}
          note="Ready for your review · none sent"
          tone="sage"
          onClick={() =>
            onOpenRecords({
              kind: 'drafts',
              title: 'Drafts prepared',
              category: 'Drafts',
              items: activeAccount ? drafts.filter((d) => d.account_id === activeAccount.id) : drafts,
            })
          }
        />
      </section>

      <div className="grid grid-cols-1 items-start gap-5 xl:grid-cols-[minmax(0,2.05fr)_minmax(265px,1fr)]">
        <div className="min-w-0">
          <section className="briefing-watermark relative flex min-h-[275px] flex-col overflow-hidden rounded-[14px] bg-[#2f5845] px-7 pt-6 pb-5.5 text-white dark:bg-[#294c3a]">
            <div className="relative z-1 flex items-center gap-2 text-[8px]">
              <span className="font-bold tracking-[1px] text-[#a9c4b3]">A NOTE FROM INBOX LENS</span>
              <b className="font-medium text-[#d4dfd8]">Your live briefing</b>
              <i className="h-[3px] w-[3px] rounded-full bg-[#789183]" />
              <b className="font-medium text-[#d4dfd8]">2 min read</b>
            </div>
            <h2 className="relative z-1 mt-6 mb-3 font-serif text-[clamp(30px,3.1vw,43px)] font-medium leading-[0.98] tracking-[-1px]">
              “I’ve found the signal
              <br />
              in all that noise.”
            </h2>
            <p className="relative z-1 max-w-[560px] text-[11px] leading-[1.55] text-[#c4d0c9]">
              {criticalCount} critical matter{criticalCount === 1 ? '' : 's'} need direct attention. I’ve separated{' '}
              {highCount} high-priority conversation{highCount === 1 ? '' : 's'} and prepared {draftsCount} draft
              {draftsCount === 1 ? '' : 's'} for your review—nothing is ever sent automatically.
            </p>
            <div className="relative z-1 mt-auto flex flex-wrap items-end justify-between gap-3 border-t border-white/12 pt-4">
              <div className="flex flex-wrap gap-4 text-[10px] text-[#c8d7ce]">
                <button
                  type="button"
                  onClick={() =>
                    onOpenRecords({
                      kind: 'emails',
                      title: 'Critical conversations',
                      category: 'Critical',
                      items: criticalEmails,
                    })
                  }
                  className="hover:text-white hover:underline"
                >
                  <strong className="mr-1 text-[13px] text-white">{criticalCount}</strong> critical
                </button>
                <button
                  type="button"
                  onClick={() =>
                    onOpenRecords({
                      kind: 'emails',
                      title: 'High-priority conversations',
                      category: 'High priority',
                      items: highEmails,
                    })
                  }
                  className="hover:text-white hover:underline"
                >
                  <strong className="mr-1 text-[13px] text-white">{highCount}</strong> high-priority
                </button>
                <button
                  type="button"
                  onClick={() => onNavigate('Action center')}
                  className="hover:text-white hover:underline"
                >
                  <strong className="mr-1 text-[13px] text-white">{deadlinesCount}</strong> deadlines
                </button>
              </div>
              <button
                type="button"
                onClick={() => onNavigate('Daily briefing')}
                className="flex h-8 items-center gap-1.5 rounded-lg bg-[#faf8f5] px-3 text-[10px] font-bold text-[#2f5845] hover:bg-white"
              >
                Read full briefing <Icon name="arrow" size={14} />
              </button>
            </div>
          </section>

          <section className="mt-6">
            <div className="mb-3 flex items-end justify-between">
              <div>
                <span className="text-[8px] font-bold tracking-[1.1px] text-[#8d8b84]">
                  PRIORITY QUEUE · LIVE
                </span>
                <h2 className="mt-0.5 font-serif text-[24px] font-medium leading-none">
                  On your radar
                </h2>
              </div>
              <button
                type="button"
                onClick={() => onNavigate('Priority queue')}
                className="flex items-center gap-1 text-[10px] font-bold text-[#2f5845] hover:underline dark:text-[#8fbaa0]"
              >
                View priority queue <Icon name="arrow" size={14} />
              </button>
            </div>

            <div className="space-y-2.5">
              {radarEmails.length === 0 ? (
                <div className="rounded-[12px] border border-[#e5e0d8] bg-[#fcfbf9] p-8 text-center text-[11px] text-[#777a74] dark:border-[#454c46] dark:bg-[#303632]">
                  No active emails in this workspace view.
                </div>
              ) : (
                radarEmails.map((email, index) => (
                  <EmailCard
                    key={email.id}
                    email={email}
                    defaultExpanded={index === 0 && email.priority_level === 'CRITICAL'}
                    onOpenThread={onOpenThread}
                    onReply={(item) =>
                      onOpenCompose({
                        accountId: item.account_id,
                        threadId: item.thread_id,
                        replyToMessageId: item.id,
                        recipientEmail: item.sender_email,
                        subject: item.subject.startsWith('Re:') ? item.subject : `Re: ${item.subject}`,
                        mode: 'reply',
                      })
                    }
                    onUpdated={onRefresh}
                    onNotify={onNotify}
                  />
                ))
              )}
            </div>
          </section>
        </div>

        <aside className="flex flex-col gap-4">
          <section className="rounded-[13px] border border-[#e5e0d8] bg-[#fcfbf9] p-[18px] dark:border-[#454c46] dark:bg-[#303632]">
            <div className="flex items-center justify-between pb-3">
              <span className="text-[8px] font-bold tracking-[1.1px] text-[#8d8b84]">YOUR NEXT MOVES</span>
              <b className="text-[9px] font-medium text-[#5e645f] dark:text-[#9ca59e]">Executive attention</b>
            </div>
            <ol className="divide-y divide-[#ebe7df] border-t border-[#ebe7df] dark:divide-[#454c46] dark:border-[#454c46]">
              {nextMoves.length === 0 ? (
                <li className="py-5 text-center text-[10px] text-[#888780]">No pending deadlines right now.</li>
              ) : (
                nextMoves.map((move, index) => (
                  <li key={`${move.message_id}-${index}`}>
                    <button
                      type="button"
                      onClick={() => onOpenThread(move.thread_id)}
                      className="flex min-h-[60px] w-full items-center gap-2.5 py-2 text-left hover:opacity-80"
                    >
                      <span className="font-serif text-[16px] font-medium text-[#aca8a0]">
                        0{index + 1}
                      </span>
                      <div className="min-w-0 flex-1">
                        <strong className="block truncate text-[11px] font-semibold">{move.task}</strong>
                        <p className="mt-0.5 truncate text-[9px] text-[#888780]">{move.sender_name}</p>
                      </div>
                      <b
                        className={`shrink-0 text-[9px] font-semibold ${
                          move.priority_level === 'CRITICAL'
                            ? 'text-[#c65a37]'
                            : 'text-[#72746f] dark:text-[#aeb6b0]'
                        }`}
                      >
                        {move.deadline_text || 'Scheduled'}
                      </b>
                    </button>
                  </li>
                ))
              )}
            </ol>
            <button
              type="button"
              onClick={() => onNavigate('Action center')}
              className="mt-3 flex items-center gap-1.5 text-[10px] font-bold text-[#294b39] hover:underline dark:text-[#8fbaa0]"
            >
              Open action center <Icon name="arrow" size={13} />
            </button>
          </section>

          <section className="min-h-[245px] rounded-[13px] border border-[#d6e2d9] bg-[#e5eee7] p-[18px] dark:border-[#455c4d] dark:bg-[#2e3d34]">
            <div className="mb-4 grid h-[38px] w-[38px] place-items-center rounded-full bg-[#d1e1d5] text-[#345944] dark:bg-[#3a4f42] dark:text-[#a8cbb6]">
              <Icon name="leaf" size={20} />
            </div>
            <span className="text-[8px] font-bold tracking-[1.1px] text-[#64806e] dark:text-[#9eb7a8]">
              A LIGHTER DIGITAL FOOTPRINT
            </span>
            <h2 className="mt-1.5 mb-2.5 font-serif text-[28px] font-medium leading-[0.95] tracking-[-0.7px]">
              Less clutter.
              <br />
              More considered.
            </h2>
            <p className="max-w-[230px] text-[10px] leading-relaxed text-[#637168] dark:text-[#b2c7ba]">
              Small inbox habits add up. {greenmail?.archived_count ?? 0} of {greenmail?.total_messages ?? 0} messages archived so far.
            </p>
            <div className="mt-4 mb-1.5 flex justify-between text-[9px]">
              <span>Cleanup review progress</span>
              <strong>{cleanupPercent}%</strong>
            </div>
            <div className="h-[5px] overflow-hidden rounded-full bg-[#cbdacf] dark:bg-[#353c36]">
              <div
                className="h-full rounded-full bg-[#345944] transition-all dark:bg-[#7fb093]"
                style={{ width: `${Math.min(100, Math.max(4, cleanupPercent))}%` }}
              />
            </div>
            <button
              type="button"
              onClick={() => onNavigate('GreenMail')}
              className="mt-4 flex items-center gap-1.5 text-[10px] font-bold text-[#294b39] hover:underline dark:text-[#8fbaa0]"
            >
              Explore GreenMail <Icon name="arrow" size={13} />
            </button>
          </section>
        </aside>
      </div>
    </>
  )
}
