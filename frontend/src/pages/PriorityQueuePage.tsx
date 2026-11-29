import { useState } from 'react'
import type { ComposeInitialData } from '../components/ComposeModal'
import { EmailCard } from '../components/EmailCard'
import { Icon } from '../components/Icons'
import { MetricCard } from '../components/MetricCard'
import { PageHeader } from '../components/PageHeader'
import type { AccountOut, BriefingResponse, EmailListItem, PriorityLevel } from '../types/api'
import { priorityBadgeClasses } from '../utils/format'

export function PriorityQueuePage({
  activeAccount,
  accountsCount,
  emails,
  briefing,
  onOpenCompose,
  onOpenThread,
  onRefresh,
  onNotify,
}: {
  activeAccount: AccountOut | null
  accountsCount: number
  emails: EmailListItem[]
  briefing: BriefingResponse | null
  onOpenCompose: (data: ComposeInitialData) => void
  onOpenThread: (threadId: string) => void
  onRefresh: () => void
  onNotify: (msg: string) => void
}) {
  const [filterPriority, setFilterPriority] = useState<'ALL' | PriorityLevel>('ALL')
  const [focusIndex, setFocusIndex] = useState<number | null>(null)

  const activeEmails = emails.filter((e) => !e.is_archived && !e.is_spam)
  const criticalCount = activeEmails.filter((e) => e.priority_level === 'CRITICAL').length
  const highCount = activeEmails.filter((e) => e.priority_level === 'HIGH').length
  const deadlinesCount = briefing?.counts.upcoming_deadlines ?? activeEmails.filter((e) => e.has_action).length

  const visibleEmails =
    filterPriority === 'ALL'
      ? activeEmails
      : activeEmails.filter((e) => e.priority_level === filterPriority)

  const focusEmail = focusIndex !== null ? visibleEmails[focusIndex] ?? null : null

  return (
    <>
      <PageHeader
        page="Priority queue"
        activeAccount={activeAccount}
        accountsCount={accountsCount}
        showNewMessage
        onCompose={() => onOpenCompose({ mode: 'compose' })}
      />

      <div className="mb-5 grid grid-cols-1 gap-3 sm:grid-cols-3">
        <MetricCard eyebrow="CRITICAL" value={String(criticalCount)} note="Requires immediate attention" tone="blush" />
        <MetricCard eyebrow="HIGH PRIORITY" value={String(highCount)} note="Important, time-sensitive" />
        <MetricCard eyebrow="DEADLINES" value={String(deadlinesCount)} note="Extracted action deadlines" tone="sage" />
      </div>

      {focusEmail && (
        <section className="mb-5 rounded-[13px] border border-[#bfd0c5] bg-[#e9f0eb] p-5 dark:border-[#455c4d] dark:bg-[#2e3d34]">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-[8px] font-bold tracking-[1px] text-[#355a45] dark:text-[#a8cbb6]">
              FOCUS MODE · ITEM {(focusIndex ?? 0) + 1} OF {visibleEmails.length}
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={(focusIndex ?? 0) === 0}
                onClick={() => setFocusIndex(Math.max(0, (focusIndex ?? 0) - 1))}
                className="rounded border border-[#bfd0c5] bg-white/80 px-2.5 py-1 text-[9px] font-bold disabled:opacity-40 dark:border-[#455c4d] dark:bg-[#25372e]"
              >
                Previous
              </button>
              <button
                type="button"
                disabled={(focusIndex ?? 0) >= visibleEmails.length - 1}
                onClick={() => setFocusIndex(Math.min(visibleEmails.length - 1, (focusIndex ?? 0) + 1))}
                className="rounded border border-[#bfd0c5] bg-white/80 px-2.5 py-1 text-[9px] font-bold disabled:opacity-40 dark:border-[#455c4d] dark:bg-[#25372e]"
              >
                Next
              </button>
              <button
                type="button"
                onClick={() => setFocusIndex(null)}
                className="rounded bg-[#2f5845] px-2.5 py-1 text-[9px] font-bold text-white"
              >
                Exit focus
              </button>
            </div>
          </div>

          <div className="mt-3 flex flex-wrap items-center gap-2">
            {focusEmail.priority_level && (
              <span className={`rounded px-1.5 py-0.5 text-[8px] font-extrabold ${priorityBadgeClasses(focusEmail.priority_level)}`}>
                {focusEmail.priority_level}
              </span>
            )}
            <strong className="text-[11px]">{focusEmail.sender_name}</strong>
            <span className="text-[10px] text-[#5c6f63] dark:text-[#a8cbb6]">
              {focusEmail.deadline_text ? `· Deadline: ${focusEmail.deadline_text}` : ''}
            </span>
          </div>
          <h3 className="mt-1.5 font-serif text-[22px] font-medium">{focusEmail.subject}</h3>
          <p className="mt-1 text-[11px] leading-relaxed text-[#384a40] dark:text-[#d5e2da]">
            {focusEmail.ai_summary_short || focusEmail.snippet}
          </p>
          <div className="mt-3 flex gap-2">
            <button
              type="button"
              onClick={() => onOpenThread(focusEmail.thread_id)}
              className="rounded-lg bg-[#2f5845] px-3 py-1.5 text-[10px] font-bold text-white"
            >
              Open full thread
            </button>
            <button
              type="button"
              onClick={() =>
                onOpenCompose({
                  accountId: focusEmail.account_id,
                  threadId: focusEmail.thread_id,
                  replyToMessageId: focusEmail.id,
                  recipientEmail: focusEmail.sender_email,
                  subject: `Re: ${focusEmail.subject}`,
                  mode: 'reply',
                })
              }
              className="rounded-lg border border-[#b5cabd] bg-white px-3 py-1.5 text-[10px] font-bold text-[#2f5845] dark:border-[#455c4d] dark:bg-[#25372e] dark:text-[#b8d8c4]"
            >
              Draft AI Reply
            </button>
          </div>
        </section>
      )}

      <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-[minmax(0,1fr)_255px]">
        <section>
          <div className="mb-3 flex flex-wrap items-end justify-between gap-2">
            <div>
              <span className="text-[8px] font-bold tracking-[1.1px] text-[#8d8b84]">AI-RANKED</span>
              <h2 className="mt-0.5 font-serif text-[24px] font-medium leading-none">Highest impact first</h2>
            </div>
            <div className="flex gap-1">
              {(['ALL', 'CRITICAL', 'HIGH', 'MEDIUM', 'LOW'] as const).map((level) => (
                <button
                  type="button"
                  key={level}
                  onClick={() => {
                    setFilterPriority(level)
                    setFocusIndex(null)
                  }}
                  className={`rounded-md px-2.5 py-1 text-[9px] font-bold transition ${
                    filterPriority === level
                      ? 'bg-[#2f5845] text-white dark:bg-[#3d6d54]'
                      : 'bg-[#efece6] text-[#5d625e] hover:bg-[#e5e0d8] dark:bg-[#383e39] dark:text-[#aeb6b0]'
                  }`}
                >
                  {level}
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-2.5">
            {visibleEmails.length === 0 ? (
              <div className="rounded-[12px] border border-[#e5e0d8] bg-[#fcfbf9] p-10 text-center text-[11px] text-[#777a74] dark:border-[#454c46] dark:bg-[#303632]">
                No emails match this priority filter.
              </div>
            ) : (
              visibleEmails.map((email) => (
                <EmailCard
                  key={email.id}
                  email={email}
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

        <aside className="rounded-[12px] border border-[#efdcd4] bg-[#fbece6] p-5 dark:border-[#62483e] dark:bg-[#40332e]">
          <span className="text-[8px] font-bold tracking-[1px] text-[#a85f44] dark:text-[#f2ad95]">FOCUS MODE</span>
          <h3 className="mt-2.5 mb-2 font-serif text-[24px] font-medium leading-[1.05]">
            Review one decision at a time.
          </h3>
          <p className="text-[10px] leading-relaxed text-[#796d68] dark:text-[#d5beb6]">
            Step through the highest-impact conversations without distraction.
          </p>
          <button
            type="button"
            disabled={visibleEmails.length === 0}
            onClick={() => setFocusIndex(0)}
            className="mt-3 flex items-center gap-1.5 text-[10px] font-bold text-[#344f40] hover:underline disabled:opacity-40 dark:text-[#f2ad95]"
          >
            {focusIndex !== null ? 'Restart focus mode' : 'Start focus mode'} <Icon name="arrow" size={13} />
          </button>
        </aside>
      </div>
    </>
  )
}
