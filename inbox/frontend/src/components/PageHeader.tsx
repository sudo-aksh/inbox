import type { AccountOut, PageId } from '../types/api'
import { Icon } from './Icons'

const pageDescriptions: Record<PageId, string> = {
  Overview: 'A clear view of what deserves your attention.',
  'All inbox': 'Every connected account, organized in one calm stream.',
  'Group mail': 'Shared conversations, members, and messages for every team.',
  'Priority queue': 'Time-sensitive conversations ranked by business impact.',
  'Action center': 'Extracted tasks, deadlines, and follow-up reminders.',
  'Daily briefing': 'The signal from your inbox, distilled into two minutes.',
  Insights: 'Communication patterns that help your team work with intention.',
  GreenMail: 'Reduce digital clutter and build lighter inbox habits.',
  'Resource hub': 'Important links, PDFs, documents, and email intelligence in one place.',
  Accounts: 'Manage the inboxes connected to your executive workspace.',
  Settings: 'Shape INBOX LENS around the way you work.',
}

export function PageHeader({
  page,
  activeAccount,
  accountsCount,
  showNewMessage = false,
  onCompose,
}: {
  page: PageId
  activeAccount: AccountOut | null
  accountsCount: number
  showNewMessage?: boolean
  onCompose?: () => void
}) {
  return (
    <div className="mb-6 flex min-h-[78px] flex-wrap items-end justify-between gap-4">
      <div>
        <span className="text-[8px] font-bold tracking-[1.1px] text-[#8b8982]">
          WORKSPACE / {page.toUpperCase()}
        </span>
        <h1 className="mt-1 font-serif text-[clamp(32px,3.8vw,44px)] font-medium leading-none tracking-[-1.2px] text-[#181c19] dark:text-[#edf1ed]">
          {page}
        </h1>
        <p className="mt-1.5 font-serif text-[14px] text-[#6c6f6a] dark:text-[#9ca59e]">
          {pageDescriptions[page]}
        </p>
        <span className="mt-2 flex items-center gap-1.5 text-[9px] font-semibold text-[#557161] dark:text-[#8fbaa0]">
          <i className="h-1.5 w-1.5 rounded-full bg-[#5f8b70]" />
          {activeAccount
            ? `${activeAccount.display_name} · ${activeAccount.email_address}`
            : `All Connected Accounts (${accountsCount})`}
        </span>
      </div>

      {showNewMessage && onCompose && (
        <button
          type="button"
          onClick={onCompose}
          className="flex h-9 items-center gap-1.5 rounded-lg bg-[#2f5845] px-3.5 text-[10px] font-bold text-white hover:bg-[#234334] dark:bg-[#3d6d54]"
        >
          <Icon name="plus" size={15} /> New message
        </button>
      )}
    </div>
  )
}
