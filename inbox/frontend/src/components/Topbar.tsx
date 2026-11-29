import { useState } from 'react'
import type { BriefingResponse, PageId } from '../types/api'
import { formatRelativeTime } from '../utils/format'
import { Icon } from './Icons'

export function Topbar({
  page,
  search,
  onSearchChange,
  onSearchFocusNavigate,
  darkMode,
  onToggleDarkMode,
  onNavigate,
  onOpenCompose,
  briefing,
  onOpenThread,
}: {
  page: PageId
  search: string
  onSearchChange: (val: string) => void
  onSearchFocusNavigate: () => void
  darkMode: boolean
  onToggleDarkMode: () => void
  onNavigate: (page: PageId) => void
  onOpenCompose: () => void
  briefing: BriefingResponse | null
  onOpenThread: (threadId: string) => void
}) {
  const [notificationsOpen, setNotificationsOpen] = useState(false)
  const alertItems = briefing?.top_priority_items.slice(0, 3) ?? []
  const followUps = briefing?.follow_ups_due.slice(0, 2) ?? []
  const hasUnreadAlerts = alertItems.length > 0 || followUps.length > 0

  return (
    <header className="sticky top-0 z-10 flex h-[66px] items-center justify-between border-b border-[#e5e0d8] bg-[#fcfbf9]/90 px-7 backdrop-blur-md dark:border-[#454c46] dark:bg-[#2c322e]/95">
      <div className="flex items-center gap-2 text-[11px] text-[#8b8982]">
        <span>Workspace</span>
        <b className="text-[#cbc7bf]">/</b>
        <strong className="font-semibold text-[#414540] dark:text-[#edf1ed]">{page}</strong>
      </div>

      <div className="flex items-center gap-2">
        <label className="flex h-9 w-[240px] items-center gap-2 rounded-[9px] border border-[#e3ded5] bg-[#f8f6f2] px-2.5 text-[#8e8e87] focus-within:border-[#789482] dark:border-[#454c46] dark:bg-[#383e39]">
          <Icon name="search" size={16} />
          <input
            value={search}
            onChange={(e) => onSearchChange(e.target.value)}
            onFocus={onSearchFocusNavigate}
            placeholder="Search emails, senders, resources..."
            className="min-w-0 flex-1 bg-transparent text-[11px] text-[#181c19] outline-none placeholder:text-[#8e8e87] dark:text-[#e8ede9]"
          />
          {search ? (
            <button
              type="button"
              onClick={() => onSearchChange('')}
              aria-label="Clear search"
              className="grid place-items-center text-[#8e8e87] hover:text-[#181c19] dark:hover:text-white"
            >
              <Icon name="close" size={13} />
            </button>
          ) : (
            <Icon name="filter" size={15} />
          )}
        </label>

        <button
          type="button"
          onClick={onToggleDarkMode}
          aria-label={darkMode ? 'Switch to light mode' : 'Switch to dark mode'}
          title={darkMode ? 'Light mode' : 'Dark mode'}
          className={`grid h-9 w-9 place-items-center rounded-[9px] border border-[#e3ded5] bg-[#fbfaf7] text-[#575d58] transition hover:bg-[#f2efe8] dark:border-[#454c46] dark:bg-[#3b423c] ${
            darkMode ? 'text-[#f0cf7e]' : ''
          }`}
        >
          <Icon name={darkMode ? 'sun' : 'moon'} size={17} />
        </button>

        <button
          type="button"
          onClick={() => onNavigate('Settings')}
          aria-label="Settings"
          className="grid h-9 w-9 place-items-center rounded-[9px] border border-[#e3ded5] bg-[#fbfaf7] text-[#575d58] transition hover:bg-[#f2efe8] dark:border-[#454c46] dark:bg-[#2c322e] dark:text-[#edf1ee]"
        >
          <Icon name="settings" size={17} />
        </button>

        <div className="relative">
          <button
            type="button"
            onClick={() => setNotificationsOpen(!notificationsOpen)}
            aria-label="Notifications"
            className="relative grid h-9 w-9 place-items-center rounded-[9px] border border-[#e3ded5] bg-[#fbfaf7] text-[#575d58] transition hover:bg-[#f2efe8] dark:border-[#454c46] dark:bg-[#2c322e] dark:text-[#edf1ee]"
          >
            <Icon name="bell" size={17} />
            {hasUnreadAlerts && (
              <span className="absolute top-1.5 right-1.5 h-1.5 w-1.5 rounded-full bg-[#d96b43] ring-2 ring-[#fbfaf7] dark:ring-[#2c322e]" />
            )}
          </button>

          {notificationsOpen && (
            <div className="absolute top-11 right-0 z-30 w-[330px] rounded-[12px] border border-[#ddd8cf] bg-[#fcfbf9] p-3.5 shadow-[0_15px_40px_rgba(32,37,32,0.14)] dark:border-[#484f49] dark:bg-[#303632]">
              <div className="flex items-center justify-between pb-2.5">
                <strong className="font-serif text-[17px] font-semibold">Priority alerts</strong>
                <button
                  type="button"
                  onClick={() => setNotificationsOpen(false)}
                  className="text-[#6d706b] hover:text-[#181c19] dark:hover:text-white"
                >
                  <Icon name="close" size={15} />
                </button>
              </div>

              {alertItems.length === 0 && followUps.length === 0 ? (
                <p className="border-t border-[#ebe7df] py-4 text-center text-[10px] text-[#878780] dark:border-[#393f39]">
                  No urgent notifications right now.
                </p>
              ) : (
                <div className="divide-y divide-[#ebe7df] border-t border-[#ebe7df] dark:divide-[#393f39] dark:border-[#393f39]">
                  {alertItems.map((item) => (
                    <button
                      type="button"
                      key={item.id}
                      onClick={() => {
                        setNotificationsOpen(false)
                        onOpenThread(item.thread_id)
                      }}
                      className="flex w-full items-start gap-2.5 py-2.5 text-left hover:bg-[#f6f4ef]/70 dark:hover:bg-[#39443d]/50"
                    >
                      <span
                        className={`mt-1 h-2 w-2 shrink-0 rounded-full ${
                          item.priority_level === 'CRITICAL' ? 'bg-[#d96b43]' : 'bg-[#c98a2c]'
                        }`}
                      />
                      <div className="min-w-0 flex-1">
                        <strong className="block truncate text-[10px] font-semibold">{item.subject}</strong>
                        <span className="mt-0.5 block text-[9px] text-[#878780]">
                          {item.sender_name} · {item.deadline_text || item.priority_level}
                        </span>
                      </div>
                      <time className="shrink-0 text-[9px] text-[#878780]">
                        {formatRelativeTime(item.received_at)}
                      </time>
                    </button>
                  ))}
                  {followUps.map((rem) => (
                    <button
                      type="button"
                      key={rem.id}
                      onClick={() => {
                        setNotificationsOpen(false)
                        onOpenThread(rem.thread_id)
                      }}
                      className="flex w-full items-start gap-2.5 py-2.5 text-left hover:bg-[#f6f4ef]/70 dark:hover:bg-[#39443d]/50"
                    >
                      <span className="mt-1 h-2 w-2 shrink-0 rounded-full bg-[#527965]" />
                      <div className="min-w-0 flex-1">
                        <strong className="block truncate text-[10px] font-semibold">Follow-up: {rem.thread_subject}</strong>
                        <span className="mt-0.5 block text-[9px] text-[#878780]">{rem.note}</span>
                      </div>
                    </button>
                  ))}
                </div>
              )}

              <button
                type="button"
                onClick={() => {
                  setNotificationsOpen(false)
                  onNavigate('Action center')
                }}
                className="mt-2 flex items-center gap-1.5 text-[10px] font-bold text-[#31513f] hover:underline dark:text-[#8fbaa0]"
              >
                Open action center <Icon name="arrow" size={12} />
              </button>
            </div>
          )}
        </div>

        <button
          type="button"
          onClick={onOpenCompose}
          className="flex h-[37px] items-center gap-1.5 rounded-[9px] bg-[#2f5845] px-4 text-[11px] font-semibold text-white transition hover:bg-[#234334] dark:bg-[#3d6d54] dark:hover:bg-[#325b45]"
        >
          <Icon name="plus" size={16} /> Compose
        </button>
      </div>
    </header>
  )
}
