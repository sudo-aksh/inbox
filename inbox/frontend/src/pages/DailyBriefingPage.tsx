import { useState } from 'react'
import { api } from '../api/client'
import type { ComposeInitialData } from '../components/ComposeModal'
import { Icon } from '../components/Icons'
import { PageHeader } from '../components/PageHeader'
import type { RecordsDrawerConfig } from '../components/RecordsDrawer'
import type { AccountOut, BriefingResponse, EmailListItem, PageId } from '../types/api'
import { formatRelativeTime } from '../utils/format'

export function DailyBriefingPage({
  activeAccount,
  accountsCount,
  briefing,
  emails,
  onNavigate,
  onOpenThread,
  onOpenCompose,
  onOpenRecords,
  onRefresh,
  onNotify,
}: {
  activeAccount: AccountOut | null
  accountsCount: number
  briefing: BriefingResponse | null
  emails: EmailListItem[]
  onNavigate: (page: PageId) => void
  onOpenThread: (threadId: string) => void
  onOpenCompose: (data: ComposeInitialData) => void
  onOpenRecords: (config: RecordsDrawerConfig) => void
  onRefresh: () => void
  onNotify: (msg: string) => void
}) {
  const [reasonOpen, setReasonOpen] = useState(true)
  const [analyzing, setAnalyzing] = useState(false)

  const unanalyzedCount = emails.filter((e) => !e.is_archived && !e.is_spam && !e.priority_level).length

  const handleAnalyzePending = async () => {
    setAnalyzing(true)
    try {
      const res = await api.analyzePending({ account_id: activeAccount?.id ?? null, limit: 25 })
      onNotify(`Analyzed ${res.analyzed_count} email${res.analyzed_count === 1 ? '' : 's'} for your briefing`)
      onRefresh()
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'AI analysis failed')
    } finally {
      setAnalyzing(false)
    }
  }

  const counts = briefing?.counts ?? {
    critical: 0,
    high: 0,
    pending_replies: 0,
    upcoming_deadlines: 0,
    waiting_for_others: 0,
    overdue_items: 0,
    drafts_ready_for_review: 0,
    active_follow_ups: 0,
  }

  const topItems = briefing?.top_priority_items ?? []
  const drafts = briefing?.drafts_ready_for_review ?? []
  const waiting = briefing?.waiting_for_others ?? []
  const followUps = briefing?.follow_ups_due ?? []

  return (
    <>
      <PageHeader page="Daily briefing" activeAccount={activeAccount} accountsCount={accountsCount} />

      <section className="flex min-h-[260px] flex-col justify-between gap-6 rounded-[14px] bg-[#2f5845] p-8 text-white lg:flex-row lg:items-center dark:bg-[#294c3a]">
        <div className="max-w-[680px]">
          <span className="text-[8px] font-bold tracking-[1.05px] text-[#acc5b6]">
            YOUR LIVE BRIEFING · 2 MIN READ
          </span>
          <h2 className="mt-3 mb-3.5 font-serif text-[clamp(34px,4vw,52px)] font-medium leading-[0.95] tracking-[-1.5px]">
            Here’s what deserves
            <br />
            your attention today.
          </h2>
          <p className="max-w-[630px] text-[11px] leading-[1.65] text-[#c9d7cf]">
            I found <strong className="text-white">{counts.upcoming_deadlines} upcoming deadlines</strong> and{' '}
            <strong className="text-white">{counts.critical + counts.high} priority conversations</strong>. Based on urgency,
            impact, and timing, here is a suggested sequence—never an automatic action.
          </p>
          <div className="mt-4 flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => onNavigate('Action center')}
              className="flex h-8.5 items-center gap-1.5 rounded-lg bg-[#fcfbf9] px-3 text-[10px] font-bold text-[#2f5845]"
            >
              Review deadlines <Icon name="arrow" size={13} />
            </button>
            <button
              type="button"
              onClick={() => onNavigate('Priority queue')}
              className="flex h-8.5 items-center gap-1.5 rounded-lg border border-white/20 px-3 text-[10px] font-bold text-white hover:bg-white/10"
            >
              Open priority queue
            </button>
            {unanalyzedCount > 0 && (
              <button
                type="button"
                disabled={analyzing}
                onClick={handleAnalyzePending}
                className="flex h-8.5 items-center gap-1.5 rounded-lg border border-white/25 bg-white/12 px-3 text-[10px] font-bold text-white hover:bg-white/20 disabled:opacity-60"
              >
                <Icon name="sparkle" size={13} />
                {analyzing ? 'Analyzing emails...' : `Analyze ${Math.min(unanalyzedCount, 25)} unanalyzed`}
              </button>
            )}
          </div>
        </div>

        <aside className="w-full shrink-0 rounded-[12px] border border-white/14 bg-white/7 p-4.5 lg:w-[220px]">
          <span className="mb-4 block text-[7px] font-bold tracking-[0.9px] text-[#bad0c2]">SUGGESTION ONLY</span>
          <Icon name="sparkle" size={22} className="text-[#d6e5db]" />
          <p className="mt-2.5 text-[10px] leading-[1.55] text-[#c2d2c8]">
            INBOX LENS will never send, complete, reprioritize, or archive a message without your approval.
          </p>
        </aside>
      </section>

      <section className="mt-3.5 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <button
          type="button"
          onClick={() => onNavigate('Action center')}
          className="relative min-h-[108px] rounded-[11px] border border-[#e3ded6] bg-[#fcfbf9] p-4 text-left transition hover:border-[#a4b8ab] hover:bg-[#f5f8f6] dark:border-[#454c46] dark:bg-[#303632]"
        >
          <span className="text-[7px] font-bold tracking-[0.8px] text-[#7f817c]">UPCOMING DEADLINES</span>
          <strong className="mt-2.5 mb-1 block font-serif text-[30px] font-medium leading-none">
            {counts.upcoming_deadlines}
          </strong>
          <p className="text-[9px] text-[#858680]">Extracted action deadlines</p>
          <i className="mt-2 flex items-center gap-1 text-[8px] font-bold not-italic text-[#496b56] dark:text-[#8fbaa0]">
            View actions <Icon name="arrow" size={11} />
          </i>
        </button>

        <button
          type="button"
          onClick={() =>
            onOpenRecords({
              kind: 'emails',
              title: 'Critical conversations',
              category: 'Critical',
              items: emails.filter((e) => e.priority_level === 'CRITICAL'),
            })
          }
          className="relative min-h-[108px] rounded-[11px] border border-[#e3ded6] bg-[#fcfbf9] p-4 text-left transition hover:border-[#a4b8ab] hover:bg-[#f5f8f6] dark:border-[#454c46] dark:bg-[#303632]"
        >
          <span className="text-[7px] font-bold tracking-[0.8px] text-[#7f817c]">CRITICAL</span>
          <strong className="mt-2.5 mb-1 block font-serif text-[30px] font-medium leading-none">{counts.critical}</strong>
          <p className="text-[9px] text-[#858680]">Highest business impact</p>
          <i className="mt-2 flex items-center gap-1 text-[8px] font-bold not-italic text-[#496b56] dark:text-[#8fbaa0]">
            Review critical <Icon name="arrow" size={11} />
          </i>
        </button>

        <button
          type="button"
          onClick={() =>
            onOpenRecords({
              kind: 'emails',
              title: 'Pending replies',
              category: 'Pending Replies',
              items: briefing?.pending_replies ?? [],
            })
          }
          className="relative min-h-[108px] rounded-[11px] border border-[#e3ded6] bg-[#fcfbf9] p-4 text-left transition hover:border-[#a4b8ab] hover:bg-[#f5f8f6] dark:border-[#454c46] dark:bg-[#303632]"
        >
          <span className="text-[7px] font-bold tracking-[0.8px] text-[#7f817c]">PENDING REPLIES</span>
          <strong className="mt-2.5 mb-1 block font-serif text-[30px] font-medium leading-none">
            {counts.pending_replies}
          </strong>
          <p className="text-[9px] text-[#858680]">Waiting for your response</p>
          <i className="mt-2 flex items-center gap-1 text-[8px] font-bold not-italic text-[#496b56] dark:text-[#8fbaa0]">
            Review replies <Icon name="arrow" size={11} />
          </i>
        </button>

        <button
          type="button"
          onClick={() =>
            onOpenRecords({
              kind: 'drafts',
              title: 'Drafts ready for review',
              category: 'Drafts',
              items: drafts,
            })
          }
          className="relative min-h-[108px] rounded-[11px] border border-[#e3ded6] bg-[#fcfbf9] p-4 text-left transition hover:border-[#a4b8ab] hover:bg-[#f5f8f6] dark:border-[#454c46] dark:bg-[#303632]"
        >
          <span className="text-[7px] font-bold tracking-[0.8px] text-[#7f817c]">DRAFTS READY</span>
          <strong className="mt-2.5 mb-1 block font-serif text-[30px] font-medium leading-none">
            {counts.drafts_ready_for_review}
          </strong>
          <p className="text-[9px] text-[#858680]">Prepared · none sent</p>
          <i className="mt-2 flex items-center gap-1 text-[8px] font-bold not-italic text-[#496b56] dark:text-[#8fbaa0]">
            Review drafts <Icon name="arrow" size={11} />
          </i>
        </button>
      </section>

      <div className="mt-6 grid grid-cols-1 items-start gap-4 lg:grid-cols-[minmax(0,1.6fr)_280px]">
        <section className="rounded-[12px] border border-[#e3ded6] bg-[#fcfbf9] p-5 dark:border-[#454c46] dark:bg-[#303632]">
          <div className="flex items-end justify-between pb-3.5">
            <div>
              <span className="text-[8px] font-bold tracking-[1px] text-[#718078]">SUGGESTED SEQUENCE</span>
              <h2 className="mt-1 font-serif text-[25px] font-medium leading-none">What to do first—and why</h2>
            </div>
            <button
              type="button"
              onClick={() => setReasonOpen(!reasonOpen)}
              className="flex items-center gap-1 text-[9px] font-bold text-[#617068] dark:text-[#aeb6b0]"
            >
              {reasonOpen ? 'Hide reasoning' : 'Show reasoning'} <Icon name="chevron" size={13} />
            </button>
          </div>

          <div className="divide-y divide-[#e9e5dd] border-t border-[#e9e5dd] dark:divide-[#454c46] dark:border-[#454c46]">
            {topItems.map((item, idx) => (
              <article key={item.id} className="flex min-h-[88px] items-center gap-3.5 py-3">
                <span
                  className={`grid h-9 w-9 shrink-0 place-items-center rounded-[10px] font-serif text-[14px] font-medium ${
                    item.priority_level === 'CRITICAL'
                      ? 'bg-[#f8e7e1] text-[#b85535]'
                      : item.priority_level === 'HIGH'
                        ? 'bg-[#faefd9] text-[#a56b18]'
                        : 'bg-[#e5eee7] text-[#4e725c]'
                  }`}
                >
                  0{idx + 1}
                </span>
                <div className="min-w-0 flex-1">
                  <span className="text-[7px] font-bold tracking-[0.7px] text-[#86877f]">
                    {idx === 0 ? 'DO FIRST' : idx === 1 ? 'DO NEXT' : 'FOLLOW THROUGH'} · {item.priority_level ?? 'NEEDS AI REVIEW'}
                  </span>
                  <h3 className="mt-0.5 truncate font-serif text-[16px] font-semibold">{item.subject}</h3>
                  <p className="text-[9px] text-[#8a8983]">
                    {item.sender_name} · {formatRelativeTime(item.received_at)}
                  </p>
                  {reasonOpen && (
                    <div className="mt-1.5 flex items-center gap-1 text-[9px] text-[#5a6e62] dark:text-[#9eb7a8]">
                      <Icon name="sparkle" size={11} />
                      <span className="truncate">
                        {item.ai_summary_short || item.snippet}
                        {item.deadline_text ? ` · ${item.deadline_text}` : ''}
                      </span>
                    </div>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => onOpenThread(item.thread_id)}
                  className="flex shrink-0 items-center gap-1 text-[10px] font-bold text-[#3d604b] hover:underline dark:text-[#8fbaa0]"
                >
                  Review <Icon name="arrow" size={12} />
                </button>
              </article>
            ))}

            {drafts.map((draft, idx) => (
              <article key={draft.id} className="flex min-h-[88px] items-center gap-3.5 py-3">
                <span className="grid h-9 w-9 shrink-0 place-items-center rounded-[10px] bg-[#e5eee7] font-serif text-[14px] font-medium text-[#4e725c]">
                  0{topItems.length + idx + 1}
                </span>
                <div className="min-w-0 flex-1">
                  <span className="text-[7px] font-bold tracking-[0.7px] text-[#86877f]">REVIEW PREPARED DRAFT</span>
                  <h3 className="mt-0.5 truncate font-serif text-[16px] font-semibold">{draft.subject}</h3>
                  <p className="text-[9px] text-[#8a8983]">To: {draft.recipient_email} · {draft.tone}</p>
                </div>
                <button
                  type="button"
                  onClick={() =>
                    onOpenCompose({
                      accountId: draft.account_id,
                      threadId: draft.thread_id,
                      draftId: draft.id,
                      recipientEmail: draft.recipient_email,
                      subject: draft.subject,
                      bodyText: draft.body_text,
                      mode: draft.thread_id ? 'reply' : 'compose',
                    })
                  }
                  className="flex shrink-0 items-center gap-1 text-[10px] font-bold text-[#3d604b] hover:underline dark:text-[#8fbaa0]"
                >
                  Open draft <Icon name="arrow" size={12} />
                </button>
              </article>
            ))}
            {topItems.length === 0 && drafts.length === 0 && (
              <div className="py-10 text-center text-[11px] text-[#7b7d78]">
                No active inbox emails to brief yet. Sync an account to populate your daily briefing.
              </div>
            )}
          </div>
        </section>

        <aside className="space-y-4">
          <div className="rounded-[12px] border border-[#e1dcd3] bg-[#f1eee8] p-5 dark:border-[#4a514b] dark:bg-[#383e39]">
            <span className="text-[8px] font-bold tracking-[1px] text-[#7a827d]">HOW THIS ORDER WAS SUGGESTED</span>
            <h3 className="mt-2.5 mb-2 font-serif text-[23px] font-medium leading-none">Urgency before volume.</h3>
            <p className="text-[10px] leading-relaxed text-[#777a74] dark:text-[#aeb6b0]">
              The sequence weighs four backend signals:
            </p>
            <ol className="my-4 divide-y divide-[#dcd7ce] border-y border-[#dcd7ce] text-[10px] dark:divide-[#4a514b] dark:border-[#4a514b]">
              {[
                ['01', 'Extracted deadline'],
                ['02', 'Business impact'],
                ['03', 'Direct-to-you status'],
                ['04', 'Required action'],
              ].map(([num, text]) => (
                <li key={num} className="flex min-h-[36px] items-center gap-2.5">
                  <b className="font-serif text-[13px] font-medium text-[#98958e]">{num}</b>
                  <span>{text}</span>
                </li>
              ))}
            </ol>
            <button
              type="button"
              onClick={() => onNotify('Briefing snapshot saved')}
              className="h-8.5 w-full rounded-lg bg-[#2f5845] text-[10px] font-bold text-white dark:bg-[#3d6d54]"
            >
              Save this briefing
            </button>
          </div>

          {(waiting.length > 0 || followUps.length > 0) && (
            <div className="rounded-[12px] border border-[#e3ded6] bg-[#fcfbf9] p-4 dark:border-[#454c46] dark:bg-[#303632]">
              <span className="text-[8px] font-bold tracking-[1px] text-[#8d8b84]">WAITING &amp; FOLLOW-UPS</span>
              <div className="mt-2.5 space-y-2.5">
                {waiting.map((w) => (
                  <button
                    type="button"
                    key={w.thread_id}
                    onClick={() => onOpenThread(w.thread_id)}
                    className="block w-full rounded-lg bg-[#f6f3ee] p-2.5 text-left hover:bg-[#ece8e0] dark:bg-[#383e39]"
                  >
                    <strong className="block truncate text-[10px] font-semibold">{w.subject}</strong>
                    <span className="mt-0.5 block text-[9px] text-[#777a74]">
                      Waiting on: {w.waiting_on || w.thread_status}
                    </span>
                  </button>
                ))}
                {followUps.map((f) => (
                  <button
                    type="button"
                    key={f.id}
                    onClick={() => onOpenThread(f.thread_id)}
                    className="block w-full rounded-lg bg-[#e9f0eb] p-2.5 text-left hover:bg-[#dce8df] dark:bg-[#2e3d34]"
                  >
                    <strong className="block truncate text-[10px] font-semibold">{f.thread_subject}</strong>
                    <span className="mt-0.5 block text-[9px] text-[#496653] dark:text-[#a8cbb6]">{f.note}</span>
                  </button>
                ))}
              </div>
            </div>
          )}
        </aside>
      </div>
    </>
  )
}
