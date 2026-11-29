import { useState } from 'react'
import type { DraftOut, EmailListItem } from '../types/api'
import { formatRelativeTime, priorityBadgeClasses } from '../utils/format'
import type { ComposeInitialData } from './ComposeModal'
import { Icon } from './Icons'
import { PaginationBar } from './PaginationBar'

const PAGE_SIZE = 25

export type RecordsDrawerConfig =
  | { kind: 'emails'; title: string; category: string; items: EmailListItem[] }
  | { kind: 'drafts'; title: string; category: string; items: DraftOut[] }

export function RecordsDrawer({
  config,
  onClose,
  onOpenThread,
  onOpenDraft,
}: {
  config: RecordsDrawerConfig
  onClose: () => void
  onOpenThread: (threadId: string) => void
  onOpenDraft: (data: ComposeInitialData) => void
}) {
  const [fullScreen, setFullScreen] = useState(false)
  const [page, setPage] = useState(1)
  const total = config.items.length
  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE))
  const safePage = Math.min(page, totalPages)
  const startOffset = (safePage - 1) * PAGE_SIZE
  const pagedEmails = config.kind === 'emails' ? config.items.slice(startOffset, startOffset + PAGE_SIZE) : []
  const pagedDrafts = config.kind === 'drafts' ? config.items.slice(startOffset, startOffset + PAGE_SIZE) : []

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-[#181c19]/28 p-3.5 backdrop-blur-[3px]"
      onMouseDown={(e) => e.target === e.currentTarget && onClose()}
    >
      <section
        role="dialog"
        aria-modal="true"
        aria-label={`${config.title} records`}
        className={`flex h-full flex-col overflow-hidden rounded-[15px] border border-[#dcd7cf] bg-[#fcfbf9] shadow-[0_24px_70px_rgba(28,35,30,0.2)] dark:border-[#515952] dark:bg-[#303632] ${
          fullScreen ? 'w-full' : 'w-[min(760px,calc(100vw-280px))]'
        }`}
      >
        <header className="flex min-h-[104px] items-start justify-between border-b border-[#dfdad1] bg-[#f3f0ea] px-6 py-5 dark:border-[#505851] dark:bg-[#3a403b]">
          <div>
            <span className="text-[8px] font-bold tracking-[1.1px] text-[#5d7968] dark:text-[#8fbaa0]">
              {config.category.toUpperCase()} RECORDS
            </span>
            <h2 className="mt-1.5 font-serif text-[28px] font-medium leading-none">{config.title}</h2>
            <p className="mt-1.5 text-[10px] text-[#73756f] dark:text-[#9ca59e]">
              Showing <strong>{total}</strong> live backend record{total === 1 ? '' : 's'}.
            </p>
          </div>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => setFullScreen(!fullScreen)}
              aria-label={fullScreen ? 'Exit full screen' : 'Open full screen'}
              className="grid h-8 w-8 place-items-center rounded-lg border border-[#ddd8d0] bg-[#fcfbf9] text-[#5c625d] hover:bg-[#e8eee9] dark:border-[#505851] dark:bg-[#303632] dark:text-[#d9dfda]"
            >
              <Icon name={fullScreen ? 'minimize' : 'maximize'} size={16} />
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close records"
              className="grid h-8 w-8 place-items-center rounded-lg border border-[#ddd8d0] bg-[#fcfbf9] text-[#5c625d] hover:bg-[#e8eee9] dark:border-[#505851] dark:bg-[#303632] dark:text-[#d9dfda]"
            >
              <Icon name="close" size={16} />
            </button>
          </div>
        </header>

        <div className="grid grid-cols-[minmax(220px,1fr)_170px_70px] gap-3 border-b border-[#e7e3db] bg-[#faf8f5] px-6 py-2.5 text-[8px] font-bold tracking-[0.9px] text-[#929089] dark:border-[#4a514b] dark:bg-[#383e39] dark:text-[#a1aaa3]">
          <span>{config.kind === 'drafts' ? 'DRAFT' : 'CONVERSATION'}</span>
          <span>{config.kind === 'drafts' ? 'RECIPIENT' : 'SENDER'}</span>
          <span>UPDATED</span>
        </div>

        <div className="thin-scroll flex-1 overflow-y-auto">
          {total === 0 ? (
            <div className="p-12 text-center text-[11px] text-[#777a74]">
              No matching records in this category.
            </div>
          ) : config.kind === 'emails' ? (
            pagedEmails.map((item, idx) => (
              <button
                type="button"
                key={item.id}
                onClick={() => {
                  onClose()
                  onOpenThread(item.thread_id)
                }}
                className="grid min-h-[64px] w-full grid-cols-[32px_minmax(190px,1fr)_170px_70px_16px] items-center gap-2.5 border-b border-[#ebe7df] px-4 py-2.5 text-left transition hover:bg-[#eef4f0] dark:border-[#454c46] dark:hover:bg-[#39443d]"
              >
                <span className="font-serif text-[13px] text-[#aaa79f]">{String(startOffset + idx + 1).padStart(2, '0')}</span>
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5">
                    <strong className="truncate font-serif text-[14px] font-semibold">{item.subject}</strong>
                    {item.priority_level && (
                      <span className={`shrink-0 rounded px-1.5 py-0.5 text-[7px] font-bold ${priorityBadgeClasses(item.priority_level)}`}>
                        {item.priority_level}
                      </span>
                    )}
                  </div>
                  <p className="mt-0.5 truncate text-[9px] text-[#737771] dark:text-[#9ca59e]">
                    {item.ai_summary_short || item.snippet}
                  </p>
                </div>
                <span className="truncate text-[9px] text-[#727670] dark:text-[#c7cec9]">{item.sender_email}</span>
                <time className="text-[9px] text-[#727670] dark:text-[#9ca59e]">{formatRelativeTime(item.received_at)}</time>
                <Icon name="arrow" size={13} className="text-[#63806f]" />
              </button>
            ))
          ) : (
            pagedDrafts.map((draft, idx) => (
              <button
                type="button"
                key={draft.id}
                onClick={() => {
                  onClose()
                  onOpenDraft({
                    accountId: draft.account_id,
                    threadId: draft.thread_id,
                    draftId: draft.id,
                    recipientEmail: draft.recipient_email,
                    subject: draft.subject,
                    bodyText: draft.body_text,
                    mode: draft.thread_id ? 'reply' : 'compose',
                  })
                }}
                className="grid min-h-[64px] w-full grid-cols-[32px_minmax(190px,1fr)_170px_70px_16px] items-center gap-2.5 border-b border-[#ebe7df] px-4 py-2.5 text-left transition hover:bg-[#eef4f0] dark:border-[#454c46] dark:hover:bg-[#39443d]"
              >
                <span className="font-serif text-[13px] text-[#aaa79f]">{String(startOffset + idx + 1).padStart(2, '0')}</span>
                <div className="min-w-0">
                  <strong className="block truncate font-serif text-[14px] font-semibold">{draft.subject}</strong>
                  <p className="mt-0.5 truncate text-[9px] text-[#737771] dark:text-[#9ca59e]">
                    {draft.tone} · {draft.body_text}
                  </p>
                </div>
                <span className="truncate text-[9px] text-[#727670] dark:text-[#c7cec9]">{draft.recipient_email}</span>
                <time className="text-[9px] text-[#727670] dark:text-[#9ca59e]">{formatRelativeTime(draft.updated_at)}</time>
                <Icon name="arrow" size={13} className="text-[#63806f]" />
              </button>
            ))
          )}
        </div>

        <PaginationBar
          page={safePage}
          pageSize={PAGE_SIZE}
          itemCount={config.kind === 'emails' ? pagedEmails.length : pagedDrafts.length}
          totalItems={total}
          onPageChange={setPage}
        />

        <footer className="flex min-h-[56px] items-center justify-between border-t border-[#ded9d1] bg-[#f6f3ee] px-5 dark:border-[#4a514b] dark:bg-[#383e39]">
          <span className="text-[10px] text-[#777a75] dark:text-[#9ca59e]">
            <strong className="text-[#2f5845] dark:text-[#8fbaa0]">{total}</strong> total items
          </span>
          <button
            type="button"
            onClick={onClose}
            className="h-8 rounded-lg bg-[#2f5845] px-4 text-[10px] font-bold text-white dark:bg-[#3d6d54]"
          >
            Done
          </button>
        </footer>
      </section>
    </div>
  )
}
