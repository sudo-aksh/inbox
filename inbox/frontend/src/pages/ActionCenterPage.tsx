import { useEffect, useState } from 'react'
import { api } from '../api/client'
import { Icon } from '../components/Icons'
import { MetricCard } from '../components/MetricCard'
import { PageHeader } from '../components/PageHeader'
import { PaginationBar } from '../components/PaginationBar'
import type { AccountOut, ActionListItem, ActionStatus, CalendarEventOut, FollowUpOut } from '../types/api'
import { formatDateTime, priorityBadgeClasses } from '../utils/format'

type ActionTab = 'All' | 'To do' | 'Overdue' | 'Waiting' | 'Completed'
const PAGE_SIZE = 20

export function ActionCenterPage({
  activeAccount,
  accountsCount,
  refreshKey = 0,
  onOpenCompose,
  onOpenThread,
  onGlobalRefresh,
  onNotify,
}: {
  activeAccount: AccountOut | null
  accountsCount: number
  refreshKey?: number
  onOpenCompose: () => void
  onOpenThread: (threadId: string) => void
  onGlobalRefresh: () => void
  onNotify: (msg: string) => void
}) {
  const [actions, setActions] = useState<ActionListItem[]>([])
  const [followUps, setFollowUps] = useState<FollowUpOut[]>([])
  const [calendarEvents, setCalendarEvents] = useState<CalendarEventOut[]>([])
  const [filter, setFilter] = useState<ActionTab>('All')
  const [page, setPage] = useState(1)
  const [loading, setLoading] = useState(true)

  const loadData = async (silent = false) => {
    if (!silent) setLoading(true)
    try {
      const [actList, remList, calList] = await Promise.all([
        api.listActions({ account_id: activeAccount?.id ?? undefined }),
        api.listFollowUps(),
        api.getCalendarEvents(activeAccount?.id ?? undefined),
      ])
      setActions(actList)
      setFollowUps(remList)
      setCalendarEvents(calList)
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to load action center')
    } finally {
      if (!silent) setLoading(false)
    }
  }

  useEffect(() => {
    void loadData(actions.length > 0)
  }, [activeAccount?.id, refreshKey])

  const updateAction = async (item: ActionListItem, nextStatus: ActionStatus) => {
    try {
      await api.updateActionStatus(item.message_id, item.action_index, nextStatus)
      onNotify(`Action marked ${nextStatus.replace(/_/g, ' ')}`)
      await loadData()
      onGlobalRefresh()
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not update action')
    }
  }

  const completeAllOpen = async () => {
    const targets = actions.filter((a) => a.status === 'to_do' || a.status === 'in_progress')
    if (targets.length === 0) return
    try {
      await Promise.all(targets.map((t) => api.updateActionStatus(t.message_id, t.action_index, 'completed')))
      onNotify(`Completed ${targets.length} open actions`)
      await loadData()
      onGlobalRefresh()
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Batch completion failed')
    }
  }

  const updateFollowUp = async (id: string, status: 'completed' | 'dismissed') => {
    try {
      await api.updateFollowUp(id, { status })
      onNotify(`Follow-up ${status}`)
      await loadData()
      onGlobalRefresh()
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not update follow-up')
    }
  }

  const removeFollowUp = async (id: string) => {
    try {
      await api.deleteFollowUp(id)
      onNotify('Follow-up deleted')
      await loadData()
      onGlobalRefresh()
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not delete follow-up')
    }
  }

  const overdueCount = actions.filter((a) => a.status === 'overdue').length
  const todoCount = actions.filter((a) => a.status === 'to_do' || a.status === 'in_progress').length
  const waitingCount = actions.filter((a) => a.status === 'waiting_for_others').length
  const completedCount = actions.filter((a) => a.status === 'completed').length

  const visibleActions = actions.filter((a) => {
    if (filter === 'All') return a.status !== 'completed' && a.status !== 'dismissed'
    if (filter === 'To do') return a.status === 'to_do' || a.status === 'in_progress'
    if (filter === 'Overdue') return a.status === 'overdue'
    if (filter === 'Waiting') return a.status === 'waiting_for_others'
    return a.status === 'completed'
  })

  return (
    <>
      <PageHeader
        page="Action center"
        activeAccount={activeAccount}
        accountsCount={accountsCount}
        showNewMessage
        onCompose={onOpenCompose}
      />

      <div className="mb-5 grid grid-cols-1 gap-3 sm:grid-cols-3">
        <MetricCard
          eyebrow="OVERDUE"
          value={String(overdueCount)}
          note="Past the extracted deadline"
          tone="blush"
          badge={overdueCount > 0 ? 'NOW' : undefined}
          actionLabel={filter === 'Overdue' ? 'Show all' : 'Filter overdue'}
          active={filter === 'Overdue'}
          onClick={() => {
            setFilter((prev) => (prev === 'Overdue' ? 'All' : 'Overdue'))
            setPage(1)
          }}
        />
        <MetricCard
          eyebrow="TO DO"
          value={String(todoCount)}
          note="Active extracted tasks"
          actionLabel={filter === 'To do' ? 'Show all' : 'Filter to do'}
          active={filter === 'To do'}
          onClick={() => {
            setFilter((prev) => (prev === 'To do' ? 'All' : 'To do'))
            setPage(1)
          }}
        />
        <MetricCard
          eyebrow="WAITING ON OTHERS"
          value={String(waitingCount)}
          note="Pending external response"
          tone="sage"
          actionLabel={filter === 'Waiting' ? 'Show all' : 'Filter waiting'}
          active={filter === 'Waiting'}
          onClick={() => {
            setFilter((prev) => (prev === 'Waiting' ? 'All' : 'Waiting'))
            setPage(1)
          }}
        />
      </div>

      <section className="overflow-hidden rounded-[12px] border border-[#e5e0d8] bg-[#fcfbf9] dark:border-[#454c46] dark:bg-[#303632]">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#e7e3db] px-3 py-2 dark:border-[#454c46]">
          <div className="flex flex-wrap gap-1">
            {([
              { label: 'All', count: actions.filter((a) => a.status !== 'completed' && a.status !== 'dismissed').length },
              { label: 'To do', count: todoCount },
              { label: 'Overdue', count: overdueCount },
              { label: 'Waiting', count: waitingCount },
              { label: 'Completed', count: completedCount },
            ] as const).map((tab) => (
              <button
                type="button"
                key={tab.label}
                onClick={() => {
                  setFilter(tab.label)
                  setPage(1)
                }}
                className={`flex h-8 items-center gap-1.5 rounded-[7px] px-2.5 text-[10px] transition ${
                  filter === tab.label
                    ? 'bg-[#e5eee7] font-bold text-[#2f5845] dark:bg-[#2d4035] dark:text-[#b8d8c4]'
                    : 'text-[#727570] hover:bg-[#f2f0eb] dark:text-[#aeb6b0] dark:hover:bg-[#383e39]'
                }`}
              >
                {tab.label}
                <span className="grid h-[17px] min-w-[17px] place-items-center rounded-full bg-[#5d6961]/10 px-1 text-[8px]">
                  {tab.count}
                </span>
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={completeAllOpen}
            className="h-8 rounded-[7px] border border-[#dfdad1] bg-[#faf8f5] px-3 text-[10px] font-semibold hover:bg-[#efece6] dark:border-[#4b534c] dark:bg-[#383e39] dark:text-[#d1d7d2]"
          >
            Complete open tasks
          </button>
        </div>

        <div className="hidden grid-cols-[minmax(280px,1fr)_84px_160px_90px] gap-3 bg-[#f4f1ec] px-14 py-2.5 text-[8px] font-bold tracking-[0.8px] text-[#96938c] md:grid dark:bg-[#383e39] dark:text-[#a1aaa3]">
          <span>DEADLINE EMAIL &amp; TASK</span>
          <span>PRIORITY</span>
          <span>EXTRACTED DEADLINE</span>
          <span className="text-right">ACTION</span>
        </div>

        {loading ? (
          <div className="p-12 text-center text-[11px] text-[#7b7d78]">Loading extracted actions...</div>
        ) : visibleActions.length === 0 ? (
          <div className="p-14 text-center text-[#7b7d78]">
            <Icon name="check" size={24} className="mx-auto mb-2" />
            <h3 className="font-serif text-[20px] font-medium">No tasks in this view</h3>
            <p className="mt-1 text-[11px]">Everything here is clear.</p>
          </div>
        ) : (() => {
          const totalPages = Math.max(1, Math.ceil(visibleActions.length / PAGE_SIZE))
          const safePage = Math.min(page, totalPages)
          const pagedActions = visibleActions.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE)
          return (
            <>
              <div className="divide-y divide-[#ebe7df] dark:divide-[#454c46]">
                {pagedActions.map((action) => {
                  const isDone = action.status === 'completed'
                  return (
                    <article
                      key={`${action.message_id}-${action.action_index}`}
                      className={`grid grid-cols-1 items-center gap-3 px-4 py-3 md:grid-cols-[31px_minmax(240px,1fr)_84px_160px_90px] ${
                        isDone ? 'opacity-55' : ''
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => updateAction(action, isDone ? 'to_do' : 'completed')}
                        aria-label={isDone ? 'Mark incomplete' : 'Mark complete'}
                        className={`grid h-7 w-7 place-items-center rounded-full border transition ${
                          isDone
                            ? 'border-[#52755f] bg-[#52755f] text-white'
                            : 'border-[#d8d5cd] text-transparent hover:border-[#52755f] hover:text-[#52755f]'
                        }`}
                      >
                        <Icon name="check" size={15} />
                      </button>

                      <div className="min-w-0">
                        <span className="text-[9px] text-[#8b8a84]">
                          {action.sender_name} · {action.sender_email}
                        </span>
                        <strong className={`mt-0.5 block truncate font-serif text-[15px] font-semibold ${isDone ? 'line-through' : ''}`}>
                          {action.subject}
                        </strong>
                        <p className="mt-0.5 flex items-center gap-1 text-[10px] text-[#657069] dark:text-[#b2bbb4]">
                          <Icon name="sparkle" size={11} className="shrink-0 text-[#5d7d69]" />
                          <span className="truncate">{action.task}</span>
                        </p>
                      </div>

                      <div>
                        {action.priority_level && (
                          <span className={`inline-block rounded px-1.5 py-0.5 text-[8px] font-extrabold ${priorityBadgeClasses(action.priority_level)}`}>
                            {action.priority_level}
                          </span>
                        )}
                      </div>

                      <div>
                        <span
                          className={`inline-block rounded-full px-2 py-0.5 text-[8px] font-bold ${
                            action.status === 'overdue'
                              ? 'bg-[#fbe7e1] text-[#bc5132]'
                              : action.status === 'waiting_for_others'
                                ? 'bg-[#fdf1dc] text-[#9e681b]'
                                : 'bg-[#e7efe9] text-[#4c6d59]'
                          }`}
                        >
                          {action.status.replace(/_/g, ' ')}
                        </span>
                        <strong className="mt-1 block text-[10px]">
                          {action.deadline_text || formatDateTime(action.due_date_iso)}
                        </strong>
                      </div>

                      <div className="flex justify-end">
                        <button
                          type="button"
                          onClick={() => onOpenThread(action.thread_id)}
                          className="flex items-center gap-1 text-[10px] font-bold text-[#375444] hover:underline dark:text-[#8fbaa0]"
                        >
                          Open mail <Icon name="arrow" size={12} />
                        </button>
                      </div>
                    </article>
                  )
                })}
              </div>
              <PaginationBar
                page={safePage}
                pageSize={PAGE_SIZE}
                itemCount={pagedActions.length}
                totalItems={visibleActions.length}
                onPageChange={(nextPage) => {
                  setPage(nextPage)
                  window.scrollTo({ top: 0, behavior: 'smooth' })
                }}
              />
            </>
          )
        })()}
      </section>

      <div className="mt-5 grid grid-cols-1 gap-4 lg:grid-cols-2">
        <section className="rounded-[12px] border border-[#e5e0d8] bg-[#fcfbf9] p-5 dark:border-[#454c46] dark:bg-[#303632]">
          <span className="text-[8px] font-bold tracking-[0.9px] text-[#8d8b84]">FOLLOW-UP REMINDERS</span>
          <h2 className="mt-1 font-serif text-[22px] font-medium">Scheduled follow-ups</h2>
          <div className="mt-3 divide-y divide-[#ebe7df] dark:divide-[#454c46]">
            {followUps.length === 0 ? (
              <p className="py-4 text-[10px] text-[#888780]">
                No follow-ups scheduled. Open any thread and click “Remind me”.
              </p>
            ) : (
              followUps.map((rem) => (
                <div key={rem.id} className="flex items-center justify-between gap-3 py-3">
                  <button
                    type="button"
                    onClick={() => onOpenThread(rem.thread_id)}
                    className="min-w-0 flex-1 text-left hover:opacity-80"
                  >
                    <strong className={`block truncate text-[11px] font-semibold ${rem.status === 'completed' ? 'line-through opacity-60' : ''}`}>
                      {rem.thread_subject}
                    </strong>
                    <p className="mt-0.5 truncate text-[10px] text-[#6d716c] dark:text-[#aeb6b0]">{rem.note}</p>
                    <span className="mt-0.5 block text-[8px] text-[#8b8a84]">
                      Remind: {formatDateTime(rem.remind_at)} · {rem.status}
                    </span>
                  </button>
                  <div className="flex items-center gap-1.5">
                    {rem.status === 'pending' && (
                      <button
                        type="button"
                        onClick={() => updateFollowUp(rem.id, 'completed')}
                        className="rounded bg-[#e8f0ea] px-2 py-1 text-[9px] font-bold text-[#2f5845] dark:bg-[#2d4035] dark:text-[#b8d8c4]"
                      >
                        Done
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => removeFollowUp(rem.id)}
                      aria-label="Delete reminder"
                      className="grid h-7 w-7 place-items-center text-[#8b7067] hover:text-[#b44f30]"
                    >
                      <Icon name="trash" size={14} />
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>
        </section>

        <section className="rounded-[12px] border border-[#e5e0d8] bg-[#fcfbf9] p-5 dark:border-[#454c46] dark:bg-[#303632]">
          <span className="text-[8px] font-bold tracking-[0.9px] text-[#8d8b84]">CALENDAR &amp; MEETINGS</span>
          <h2 className="mt-1 font-serif text-[22px] font-medium">Detected meetings &amp; dates</h2>
          <div className="mt-3 divide-y divide-[#ebe7df] dark:divide-[#454c46]">
            {calendarEvents.length === 0 ? (
              <p className="py-4 text-[10px] text-[#888780]">No calendar events or dated deadlines detected yet.</p>
            ) : (
              calendarEvents.map((ev) => (
                <button
                  type="button"
                  key={ev.id}
                  onClick={() => onOpenThread(ev.thread_id)}
                  className="flex w-full items-center justify-between gap-3 py-3 text-left hover:opacity-80"
                >
                  <div className="min-w-0 flex-1">
                    <span className="text-[8px] font-bold uppercase tracking-wider text-[#5d7968] dark:text-[#8fbaa0]">
                      {ev.source_type === 'meeting_email' ? 'Meeting' : 'Action deadline'}
                    </span>
                    <strong className="mt-0.5 block truncate text-[11px] font-semibold">{ev.title}</strong>
                    <p className="mt-0.5 truncate text-[10px] text-[#6d716c] dark:text-[#aeb6b0]">{ev.subtitle}</p>
                  </div>
                  <span className="shrink-0 rounded-md bg-[#f4f2ed] px-2 py-1 text-[9px] font-semibold text-[#395646] dark:bg-[#383e39] dark:text-[#b8d8c4]">
                    {ev.when_text}
                  </span>
                </button>
              ))
            )}
          </div>
        </section>
      </div>
    </>
  )
}
