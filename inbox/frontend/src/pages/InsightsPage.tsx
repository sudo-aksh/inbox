import { useEffect, useState } from 'react'
import { api } from '../api/client'
import { Icon } from '../components/Icons'
import { PageHeader } from '../components/PageHeader'
import type { AccountOut, AnalyticsResponse } from '../types/api'
import { formatIntent } from '../utils/format'

export function InsightsPage({
  activeAccount,
  accountsCount,
  refreshKey = 0,
  onNotify,
}: {
  activeAccount: AccountOut | null
  accountsCount: number
  refreshKey?: number
  onNotify: (msg: string) => void
}) {
  const [range, setRange] = useState<'7d' | '30d' | '90d'>('7d')
  const [analytics, setAnalytics] = useState<AnalyticsResponse | null>(null)
  const [selectedIdx, setSelectedIdx] = useState(0)
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    let active = true
    if (!analytics) setLoading(true)
    api
      .getAnalytics(range, activeAccount?.id ?? undefined)
      .then((res) => {
        if (!active) return
        setAnalytics(res)
        const maxIndex = res.daily_volume.reduce(
          (best, cur, idx, arr) => (cur.count > (arr[best]?.count ?? -1) ? idx : best),
          0,
        )
        setSelectedIdx(maxIndex)
      })
      .catch((err) => {
        if (active) onNotify(err instanceof Error ? err.message : 'Failed to load analytics')
      })
      .finally(() => {
        if (active) setLoading(false)
      })
    return () => {
      active = false
    }
  }, [range, activeAccount?.id, refreshKey])

  const daily = analytics?.daily_volume ?? []
  const maxCount = Math.max(1, ...daily.map((d) => d.count))
  const selectedDay = daily[selectedIdx] ?? daily[0] ?? { day: '—', count: 0 }

  const composition = analytics
    ? [
        { label: 'Critical priority', value: Math.round(analytics.priority_percentages.critical), color: 'bg-[#d96b43]' },
        { label: 'High priority', value: Math.round(analytics.priority_percentages.high), color: 'bg-[#2f5845]' },
        { label: 'Medium priority', value: Math.round(analytics.priority_percentages.medium), color: 'bg-[#88a592]' },
        { label: 'Low priority', value: Math.round(analytics.priority_percentages.low), color: 'bg-[#aaa79f]' },
      ]
    : []

  const topIntentEntry = Object.entries(analytics?.intent_breakdown ?? {}).sort((a, b) => b[1] - a[1])[0]

  const exportAnalytics = () => {
    if (!analytics) return
    const blob = new Blob([JSON.stringify(analytics, null, 2)], { type: 'application/json' })
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.download = `inbox-lens-analytics-${range}.json`
    link.click()
    URL.revokeObjectURL(url)
    onNotify(`Exported ${range} analytics report`)
  }

  return (
    <>
      <PageHeader page="Insights" activeAccount={activeAccount} accountsCount={accountsCount} />

      <div className="mb-3.5 flex min-h-[51px] flex-wrap items-center justify-between gap-2 rounded-[11px] border border-[#e3ded6] bg-[#fcfbf9] px-3.5 py-2 dark:border-[#454c46] dark:bg-[#303632]">
        <div className="flex items-center gap-3">
          <span className="text-[8px] font-bold tracking-[0.9px] text-[#898881]">ANALYSIS PERIOD</span>
          <div className="flex gap-1">
            {([
              { id: '7d', label: '7 days' },
              { id: '30d', label: '30 days' },
              { id: '90d', label: '90 days' },
            ] as const).map((item) => (
              <button
                type="button"
                key={item.id}
                onClick={() => setRange(item.id)}
                className={`h-7 rounded-[7px] px-2.5 text-[10px] transition ${
                  range === item.id
                    ? 'bg-[#e5eee7] font-bold text-[#2f5845] dark:bg-[#2d4035] dark:text-[#b8d8c4]'
                    : 'text-[#747872] hover:bg-[#f2efe8] dark:text-[#aeb6b0]'
                }`}
              >
                {item.label}
              </button>
            ))}
          </div>
        </div>
        <button
          type="button"
          onClick={exportAnalytics}
          className="flex h-8 items-center gap-1.5 rounded-[7px] border border-[#ddd9d1] bg-[#f8f6f2] px-3 text-[9px] font-bold text-[#44564b] hover:bg-[#efece6] dark:border-[#4b534c] dark:bg-[#383e39] dark:text-[#d1d7d2]"
        >
          Export report <Icon name="arrow" size={12} />
        </button>
      </div>

      <section className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <article className="min-h-[110px] rounded-[11px] border border-[#e3ded6] bg-[#fcfbf9] p-4 dark:border-[#454c46] dark:bg-[#303632]">
          <span className="text-[8px] font-bold tracking-[0.85px] text-[#81837d]">AVG. RESPONSE TIME</span>
          <strong className="mt-2.5 mb-1.5 block font-serif text-[29px] font-medium leading-none">
            {analytics?.avg_response_time_label ?? '—'}
          </strong>
          <p className="text-[9px] text-[#83857f]">Across active threads</p>
        </article>
        <article className="min-h-[110px] rounded-[11px] border border-[#e3ded6] bg-[#fcfbf9] p-4 dark:border-[#454c46] dark:bg-[#303632]">
          <span className="text-[8px] font-bold tracking-[0.85px] text-[#81837d]">OPEN ACTIONS</span>
          <strong className="mt-2.5 mb-1.5 block font-serif text-[29px] font-medium leading-none">
            {analytics?.open_actions ?? 0}
          </strong>
          <p className="text-[9px] text-[#83857f]">Extracted deadlines &amp; tasks</p>
        </article>
        <article className="min-h-[110px] rounded-[11px] border border-[#e3ded6] bg-[#fcfbf9] p-4 dark:border-[#454c46] dark:bg-[#303632]">
          <span className="text-[8px] font-bold tracking-[0.85px] text-[#81837d]">UNREAD MESSAGES</span>
          <strong className="mt-2.5 mb-1.5 block font-serif text-[29px] font-medium leading-none">
            {analytics?.unread_count ?? 0}
          </strong>
          <p className="text-[9px] text-[#83857f]">{analytics?.drafts_ready ?? 0} drafts ready for review</p>
        </article>
        <article className="min-h-[110px] rounded-[11px] border border-[#e3ded6] bg-[#fcfbf9] p-4 dark:border-[#454c46] dark:bg-[#303632]">
          <span className="text-[8px] font-bold tracking-[0.85px] text-[#81837d]">MESSAGES ANALYZED</span>
          <strong className="mt-2.5 mb-1.5 block font-serif text-[29px] font-medium leading-none">
            {analytics?.total_messages ?? 0}
          </strong>
          <p className="text-[9px] text-[#83857f]">{analytics?.active_messages ?? 0} active · {analytics?.archived_count ?? 0} archived</p>
        </article>
      </section>

      <div className="mt-3.5 grid grid-cols-1 gap-3.5 lg:grid-cols-[minmax(0,1.65fr)_minmax(255px,0.65fr)]">
        <section className="min-w-0 rounded-[12px] border border-[#e3ded6] bg-[#fcfbf9] p-5 dark:border-[#454c46] dark:bg-[#303632]">
          <div className="flex items-start justify-between gap-4">
            <div>
              <span className="text-[8px] font-bold tracking-[0.85px] text-[#81837d]">COMMUNICATION VOLUME</span>
              <h2 className="mt-1 font-serif text-[23px] font-medium leading-none">Your rhythm at a glance</h2>
              <p className="mt-1 text-[9px] text-[#8b8a84]">Click any column to inspect that period.</p>
            </div>
            <div className="min-w-[105px] border-l border-[#e2ded6] pl-3 dark:border-[#454c46]">
              <span className="text-[7px] font-bold text-[#81837d]">SELECTED</span>
              <strong className="mt-1 block font-serif text-[17px] font-medium">{selectedDay.day}</strong>
              <p className="text-[9px] text-[#6e756f] dark:text-[#aeb6b0]">{selectedDay.count} messages</p>
            </div>
          </div>

          {loading ? (
            <div className="flex h-[225px] items-center justify-center text-[11px] text-[#81837d]">Loading chart...</div>
          ) : (
            <div className="bar-grid-bg mt-3 flex h-[225px] items-end gap-3 border-b border-[#dedad2] px-2.5 pt-7 pb-2 dark:border-[#4b534c]">
              {daily.map((point, index) => {
                const heightPct = Math.max(8, Math.round((point.count / maxCount) * 100))
                const isSelected = selectedIdx === index
                return (
                  <button
                    type="button"
                    key={`${point.day}-${index}`}
                    onClick={() => setSelectedIdx(index)}
                    className="group flex h-full min-w-[24px] flex-1 flex-col items-center justify-end"
                  >
                    <span
                      className={`mb-1 text-[9px] font-bold text-[#2f5845] transition-opacity dark:text-[#8fbaa0] ${
                        isSelected ? 'opacity-100' : 'opacity-0 group-hover:opacity-100'
                      }`}
                    >
                      {point.count}
                    </span>
                    <i
                      style={{ height: `${heightPct}%` }}
                      className={`block w-[min(34px,75%)] rounded-t-[5px] transition-all ${
                        isSelected
                          ? 'bg-[#2f5845] dark:bg-[#73a98a]'
                          : 'bg-[#9aaf9f] group-hover:scale-x-105 group-hover:bg-[#688873]'
                      }`}
                    />
                    <b className="mt-1.5 -mb-5 text-[8px] font-semibold text-[#878881]">{point.day}</b>
                  </button>
                )
              })}
            </div>
          )}
        </section>

        <aside className="flex flex-col items-start rounded-[12px] border border-[#eadfc9] bg-[#fdf3e1] p-5 dark:border-[#62583f] dark:bg-[#403a2e]">
          <div className="mb-4 grid h-9 w-9 place-items-center rounded-[10px] bg-[#f3dfba] text-[#9a6b25] dark:bg-[#5b4d31] dark:text-[#f0c778]">
            <Icon name="sparkle" size={18} />
          </div>
          <span className="text-[8px] font-bold tracking-[0.85px] text-[#9a702e] dark:text-[#f0c778]">AI OBSERVATION</span>
          <h2 className="mt-2 mb-2.5 font-serif text-[26px] font-medium leading-[0.98]">
            {topIntentEntry
              ? `${formatIntent(topIntentEntry[0])} leads your inbox.`
              : 'Balanced message cadence.'}
          </h2>
          <p className="text-[10px] leading-[1.55] text-[#756d5e] dark:text-[#d1c7b2]">
            {topIntentEntry
              ? `${topIntentEntry[1]} recent messages were classified as ${formatIntent(topIntentEntry[0]).toLowerCase()}.`
              : 'AI classification separates urgent escalations from routine newsletters automatically.'}
          </p>
          <div className="mt-auto pt-4">
            <span className="text-[7px] font-bold tracking-[0.8px] text-[#96733d] dark:text-[#e6c385]">FOCUS WINDOW</span>
            <strong className="mt-1 block font-serif text-[21px] font-medium">
              {analytics?.focus_window_label ?? '9:00 AM - 11:00 AM'}
            </strong>
            <p className="text-[9px] text-[#756d5e] dark:text-[#d1c7b2]">lowest interruption window</p>
          </div>
        </aside>
      </div>

      <div className="mt-3.5 grid grid-cols-1 gap-3.5 lg:grid-cols-[1.15fr_0.85fr]">
        <section className="rounded-[12px] border border-[#e3ded6] bg-[#fcfbf9] p-5 dark:border-[#454c46] dark:bg-[#303632]">
          <span className="text-[8px] font-bold tracking-[0.85px] text-[#81837d]">INBOX COMPOSITION</span>
          <h2 className="mt-1 font-serif text-[23px] font-medium leading-none">Priority distribution</h2>
          <div className="mt-4 space-y-3">
            {composition.map((item) => (
              <div key={item.label}>
                <div className="mb-1 flex justify-between text-[10px]">
                  <span className="text-[#5e645f] dark:text-[#c7cec9]">{item.label}</span>
                  <strong>{item.value}%</strong>
                </div>
                <div className="h-1.5 overflow-hidden rounded-full bg-[#eeeae4] dark:bg-[#353c36]">
                  <div className={`h-full rounded-full ${item.color}`} style={{ width: `${item.value}%` }} />
                </div>
              </div>
            ))}
          </div>
        </section>

        <section className="rounded-[12px] border border-[#d7e2da] bg-[#e9f0eb] p-5 dark:border-[#455c4d] dark:bg-[#2e3d34]">
          <span className="text-[8px] font-bold tracking-[0.85px] text-[#5e7a69] dark:text-[#a8cbb6]">
            ACCOUNT BREAKDOWN
          </span>
          <h2 className="mt-1.5 font-serif text-[23px] font-medium leading-tight">
            Best focus window: {analytics?.focus_window_label ?? '9–11 AM'}
          </h2>
          <div className="mt-4 space-y-2">
            {(analytics?.account_breakdown ?? []).map((acc) => (
              <div
                key={acc.account_id}
                className="flex items-center justify-between rounded-lg bg-white/70 px-3 py-2 text-[10px] dark:bg-black/15"
              >
                <div>
                  <strong className="block font-semibold">{acc.email_address}</strong>
                  <span className="text-[8px] uppercase text-[#68746d] dark:text-[#9eb7a8]">{acc.provider}</span>
                </div>
                <strong className="font-serif text-[18px]">{acc.message_count}</strong>
              </div>
            ))}
          </div>
        </section>
      </div>
    </>
  )
}
