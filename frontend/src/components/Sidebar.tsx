import { useState } from 'react'
import inboxLensLogoDark from '../assets/inbox-lens-logo-dark.png'
import inboxLensLogo from '../assets/inbox-lens-logo-transparent.png'
import { api, setAuthToken } from '../api/client'
import type { AccountOut, PageId, UserOut } from '../types/api'
import { getInitials } from '../utils/format'
import { Icon, type IconName } from './Icons'

export function Sidebar({
  page,
  onNavigate,
  darkMode,
  accounts,
  selectedAccountId,
  onSelectAccount,
  counts,
  currentUser,
  onAuthChanged,
  onNotify,
}: {
  page: PageId
  onNavigate: (page: PageId) => void
  darkMode: boolean
  accounts: AccountOut[]
  selectedAccountId: string | null
  onSelectAccount: (accountId: string | null) => void
  counts: {
    inboxCount: number
    groupCount: number
    criticalCount: number
    actionCount: number
  }
  currentUser: UserOut | null
  onAuthChanged: (user: UserOut | null) => void
  onNotify: (msg: string) => void
}) {
  const [accountMenuOpen, setAccountMenuOpen] = useState(false)

  const selectedAccount = accounts.find((a) => a.id === selectedAccountId) ?? null
  const primaryAccount = accounts.find((a) => a.is_primary) ?? accounts[0] ?? null
  const displayName = currentUser?.full_name || primaryAccount?.display_name?.split('(')[0].trim() || 'Inbox Lens Workspace'
  const displayRole = currentUser?.role_title || (selectedAccount ? selectedAccount.email_address : `${accounts.length} connected accounts`)

  const handleLogout = async () => {
    try {
      await api.logoutUser()
    } catch {
      // Ignore network errors on logout
    }
    setAuthToken(null)
    onAuthChanged(null)
    setAccountMenuOpen(false)
    onNotify('Signed out')
  }

  const navItem = (icon: IconName, label: PageId, badge?: string, alert?: boolean) => {
    const active = page === label
    return (
      <button
        type="button"
        key={label}
        onClick={() => onNavigate(label)}
        className={`flex min-h-[37px] w-full items-center gap-[11px] rounded-[10px] px-2.5 text-[11px] transition ${
          active
            ? 'bg-[#fcfbf9] font-semibold text-[#2f5845] shadow-2xs dark:bg-[#39443d] dark:text-[#f0f4f1]'
            : 'text-[#555a56] hover:bg-white/50 hover:text-[#2f5845] dark:text-[#abb3ad] dark:hover:bg-[#39443d] dark:hover:text-[#f0f4f1]'
        }`}
      >
        <Icon name={icon} size={17} className="shrink-0" />
        <span className="flex-1 text-left">{label}</span>
        {badge !== undefined && badge !== '' && (
          <span
            className={`grid h-[19px] min-w-[23px] place-items-center rounded-[10px] px-[7px] text-[9px] leading-none ${
              alert
                ? 'bg-[#fbece6] text-[#c65532] dark:bg-[#513127] dark:text-[#f2ad95]'
                : 'bg-[#e4e0d9] text-[#666660] dark:bg-[#343b36] dark:text-[#c5ccc7]'
            }`}
          >
            {badge}
          </span>
        )}
      </button>
    )
  }

  return (
    <>
      <aside className="fixed inset-y-0 left-0 z-10 flex w-[240px] flex-col overflow-hidden border-r border-[#e2ddd3] bg-[#efece6] px-4 pt-6 pb-4 dark:border-[#444b45] dark:bg-[#2c322e]">
        {/* Centered logo only (no tagline) */}
        <div className="flex min-h-[60px] w-full items-center justify-center px-0.5 pb-[17px]">
          <img
            src={darkMode ? inboxLensLogoDark : inboxLensLogo}
            alt="InboxLens"
            className="mx-auto block h-auto w-[92px] shrink-0 object-contain"
          />
        </div>

        {/* Account Filter Switcher */}
        <button
          type="button"
          onClick={() => setAccountMenuOpen(!accountMenuOpen)}
          className="mb-[22px] flex min-h-[54px] w-full items-center gap-[9px] rounded-[11px] border border-[#dfdad0] bg-[#f8f6f2] px-[9px] py-2 text-left transition hover:border-[#c8c2b7] dark:border-[#454c46] dark:bg-[#2c322e] dark:text-[#edf1ee]"
        >
          <div className="grid h-[29px] w-[29px] shrink-0 place-items-center rounded-[8px] border border-[#e0dbd2] bg-white text-[12px] font-semibold text-[#5272b9] dark:border-[#4b534c] dark:bg-[#383e39] dark:text-[#98b4ee]">
            {selectedAccount
              ? selectedAccount.provider.startsWith('gmail')
                ? 'G'
                : selectedAccount.provider.startsWith('outlook')
                  ? 'M'
                  : '@'
              : 'All'}
          </div>
          <span className="flex min-w-0 flex-1 flex-col">
            <strong className="truncate text-[11px] font-semibold">
              {selectedAccount ? selectedAccount.display_name : 'All Connected Inboxes'}
            </strong>
            <small className="mt-0.5 truncate text-[9px] text-[#85847d] dark:text-[#9ca59e]">
              {selectedAccount ? selectedAccount.email_address : `${accounts.length} active accounts`}
            </small>
          </span>
          <Icon name="chevron" size={15} />
        </button>

        <nav className="thin-scroll flex min-h-0 flex-1 flex-col gap-[3px] overflow-y-auto py-0.5 pr-1">
          <span className="mx-[11px] mt-0 mb-[7px] text-[8px] font-bold tracking-[1.35px] text-[#918e87] dark:text-[#747e77]">
            YOUR SPACE
          </span>
          {navItem('overview', 'Overview')}
          {navItem('inbox', 'All inbox', String(counts.inboxCount))}
          {navItem('accounts', 'Group mail', String(counts.groupCount))}
          {navItem('flag', 'Priority queue', String(counts.criticalCount), counts.criticalCount > 0)}
          {navItem('check', 'Action center', String(counts.actionCount))}
          {navItem('sun', 'Daily briefing')}

          <span className="mx-[11px] mt-[17px] mb-[7px] text-[8px] font-bold tracking-[1.35px] text-[#918e87] dark:text-[#747e77]">
            INTELLIGENCE
          </span>
          {navItem('insights', 'Insights')}
          {navItem('leaf', 'GreenMail')}
          {navItem('paperclip', 'Resource hub')}

          <span className="mx-[11px] mt-[17px] mb-[7px] text-[8px] font-bold tracking-[1.35px] text-[#918e87] dark:text-[#747e77]">
            PREFERENCES
          </span>
          {navItem('accounts', 'Accounts')}
          {navItem('settings', 'Settings')}

          <div className="mt-[22px] mb-1.5 flex shrink-0 flex-col items-start rounded-[13px] border border-[#d1dfd5] bg-[#dfeae2] p-[17px_16px] dark:border-[#344b3d] dark:bg-[#25372e]">
            <Icon name="leaf" size={18} className="mb-3 text-[#325442] dark:text-[#8fbaa0]" />
            <strong className="max-w-[160px] font-serif text-[16px] font-semibold leading-[1.05] text-[#181c19] dark:text-[#dce9e0]">
              A calmer inbox starts here.
            </strong>
            <p className="mt-2 mb-3 text-[9px] leading-[1.55] text-[#5d6c63] dark:text-[#9ca59e]">
              Let INBOX LENS surface the signal, not the noise.
            </p>
            <button
              type="button"
              onClick={() => onNavigate('Daily briefing')}
              className="flex items-center gap-[5px] text-[9px] font-bold text-[#294b39] hover:underline dark:text-[#dce9e0]"
            >
              See your briefing <Icon name="arrow" size={13} />
            </button>
          </div>
        </nav>

        <div className="relative z-2 mt-3 shrink-0">
          {accountMenuOpen && (
            <div className="absolute right-[-4px] bottom-[48px] left-[-4px] z-20 rounded-[11px] border border-[#dcd7cf] bg-[#fcfbf9] p-2 shadow-[0_14px_38px_rgba(34,39,35,0.17)] dark:border-[#484f49] dark:bg-[#303632]">
              <div className="flex items-center justify-between px-1.5 pt-1 pb-2">
                <span className="text-[7px] font-bold tracking-[0.9px] text-[#8b8982]">
                  WORKSPACE FILTER
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setAccountMenuOpen(false)
                    onNavigate('Accounts')
                  }}
                  className="text-[8px] font-bold text-[#426650] dark:text-[#8fbaa0]"
                >
                  Manage
                </button>
              </div>

              <button
                type="button"
                onClick={() => {
                  onSelectAccount(null)
                  setAccountMenuOpen(false)
                }}
                className={`flex min-h-[38px] w-full items-center gap-2 rounded-[8px] px-1.5 py-1 text-left ${
                  selectedAccountId === null
                    ? 'bg-[#eaf1ec] dark:bg-[#2e3b33]'
                    : 'hover:bg-[#eaf1ec] dark:hover:bg-[#2e3b33]'
                }`}
              >
                <span className="grid h-[26px] w-[26px] shrink-0 place-items-center rounded-[7px] bg-[#dce8e0] text-[8px] font-bold text-[#385a47] dark:bg-[#35493d] dark:text-[#d8e7dd]">
                  ALL
                </span>
                <div className="min-w-0 flex-1">
                  <strong className="block text-[9px] font-semibold">All Connected Inboxes</strong>
                  <small className="block text-[7px] text-[#8a8983]">Unified view</small>
                </div>
                {selectedAccountId === null && <Icon name="check" size={14} className="text-[#467057]" />}
              </button>

              {accounts.map((acc) => (
                <button
                  type="button"
                  key={acc.id}
                  onClick={() => {
                    onSelectAccount(acc.id)
                    setAccountMenuOpen(false)
                  }}
                  className={`mt-0.5 flex min-h-[40px] w-full items-center gap-2 rounded-[8px] px-1.5 py-1 text-left ${
                    selectedAccountId === acc.id
                      ? 'bg-[#eaf1ec] dark:bg-[#2e3b33]'
                      : 'hover:bg-[#eaf1ec] dark:hover:bg-[#2e3b33]'
                  }`}
                >
                  <span className="grid h-[26px] w-[26px] shrink-0 place-items-center rounded-[7px] bg-[#dce8e0] text-[8px] font-bold text-[#385a47] dark:bg-[#35493d] dark:text-[#d8e7dd]">
                    {getInitials(acc.display_name)}
                  </span>
                  <div className="min-w-0 flex-1">
                    <strong className="block truncate text-[9px] font-semibold">{acc.display_name}</strong>
                    <small className="block truncate text-[7px] text-[#8a8983]">{acc.email_address}</small>
                  </div>
                  {selectedAccountId === acc.id && <Icon name="check" size={14} className="text-[#467057]" />}
                </button>
              ))}

              <div className="mt-1.5 border-t border-[#e7e3db] pt-1.5 dark:border-[#454c46]">
                <button
                  type="button"
                  onClick={handleLogout}
                  className="flex h-7 w-full items-center justify-center gap-1.5 rounded-md text-[8px] font-bold text-[#b44f30] hover:bg-[#fbece6] dark:hover:bg-[#43312b]"
                >
                  <Icon name="lock" size={12} /> {currentUser ? `Sign out (${currentUser.email})` : 'Sign out'}
                </button>
              </div>
            </div>
          )}

          <button
            type="button"
            onClick={() => setAccountMenuOpen(!accountMenuOpen)}
            aria-expanded={accountMenuOpen}
            className="flex w-full items-center gap-2 border-t border-[#dfdad0] px-1 pt-3 text-left dark:border-[#454c46]"
          >
            <div className="grid h-[29px] w-[29px] shrink-0 place-items-center rounded-full bg-[#2f5845] text-[9px] font-semibold text-white">
              {getInitials(displayName)}
            </div>
            <div className="flex min-w-0 flex-1 flex-col">
              <strong className="truncate text-[10px] font-semibold">{displayName}</strong>
              <span className="mt-0.5 truncate text-[8px] text-[#85847d] dark:text-[#9ca59e]">
                {displayRole}
              </span>
            </div>
            <span className={`grid h-6 w-6 place-items-center transition-transform ${accountMenuOpen ? 'rotate-180' : ''}`}>
              <Icon name="chevron" size={14} />
            </span>
          </button>
        </div>
      </aside>
    </>
  )
}
