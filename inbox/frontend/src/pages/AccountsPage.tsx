import { useEffect, useState } from 'react'
import { api } from '../api/client'
import { Icon } from '../components/Icons'
import { PageHeader } from '../components/PageHeader'
import { Toggle } from '../components/Toggle'
import type { AccountOut, PrivacyInfoResponse } from '../types/api'
import { formatRelativeTime } from '../utils/format'

export function AccountsPage({
  activeAccount,
  accounts,
  onRefresh,
  onNotify,
}: {
  activeAccount: AccountOut | null
  accounts: AccountOut[]
  onRefresh: () => void
  onNotify: (msg: string) => void
}) {
  const [dialogMode, setDialogMode] = useState<'connect' | string | null>(null)
  const [connectProvider, setConnectProvider] = useState<'gmail' | 'outlook' | 'imap' | null>(null)
  const [imapEmail, setImapEmail] = useState('')
  const [imapName, setImapName] = useState('')
  const [imapHost, setImapHost] = useState('imap.company.com')
  const [imapPort, setImapPort] = useState(993)
  const [smtpHost, setSmtpHost] = useState('smtp.company.com')
  const [smtpPort, setSmtpPort] = useState(587)
  const [privacy, setPrivacy] = useState<PrivacyInfoResponse | null>(null)
  const [busyId, setBusyId] = useState<string | null>(null)

  useEffect(() => {
    api
      .getPrivacyInfo()
      .then(setPrivacy)
      .catch(() => {})
  }, [])

  const managedAccount = accounts.find((a) => a.id === dialogMode) ?? null

  const handleSync = async (acc: AccountOut) => {
    setBusyId(acc.id)
    try {
      const res = await api.syncAccount(acc.id)
      if (res.status === 'no_oauth_credentials') {
        onNotify(`${acc.display_name}: OAuth credentials missing — reconnect Gmail to sync.`)
      } else {
        const removed = res.removed_messages ?? 0
        const details =
          res.provider_inbox_count !== undefined && res.provider_inbox_count !== null
            ? ` · Gmail Inbox: ${res.provider_inbox_count}, Bin: ${res.provider_trash_count ?? 0}`
            : ''
        onNotify(`Synced ${acc.display_name}: +${res.synced_messages} new, -${removed} removed${details}`)
      }
      onRefresh()
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Sync failed')
    } finally {
      setBusyId(null)
    }
  }

  const handleUpdate = async (
    acc: AccountOut,
    patch: { is_primary?: boolean; intelligence_enabled?: boolean; is_paused?: boolean },
    msg: string,
  ) => {
    try {
      await api.updateAccount(acc.id, patch)
      onNotify(msg)
      onRefresh()
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Update failed')
    }
  }

  const handleDisconnect = async (acc: AccountOut) => {
    try {
      await api.disconnectAccount(acc.id)
      setDialogMode(null)
      onNotify(`Disconnected ${acc.email_address}`)
      onRefresh()
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Disconnect failed')
    }
  }

  const startOAuth = async (provider: 'gmail' | 'outlook') => {
    try {
      const res = provider === 'gmail' ? await api.getGmailOAuth(false) : await api.getOutlookOAuth(false)
      window.location.assign(res.auth_url)
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not initiate OAuth')
    }
  }

  const handleConnectImap = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!imapEmail.includes('@') || !imapName.trim()) {
      onNotify('Enter display name and valid email')
      return
    }
    try {
      await api.connectImap({
        email_address: imapEmail.trim(),
        display_name: imapName.trim(),
        imap_host: imapHost.trim(),
        imap_port: imapPort,
        smtp_host: smtpHost.trim() || null,
        smtp_port: smtpPort,
      })
      setDialogMode(null)
      setConnectProvider(null)
      setImapEmail('')
      setImapName('')
      onNotify('IMAP account connected')
      onRefresh()
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'IMAP connection failed')
    }
  }

  return (
    <>
      <PageHeader page="Accounts" activeAccount={activeAccount} accountsCount={accounts.length} />

      <section className="flex flex-col justify-between gap-6 rounded-[13px] bg-[#2f5845] p-8 text-white md:flex-row md:items-center dark:bg-[#294c3a]">
        <div className="max-w-[650px]">
          <span className="text-[8px] font-bold tracking-[1px] text-[#b1c8b9]">CONNECTED WORKSPACES</span>
          <h2 className="mt-2.5 mb-2 font-serif text-[clamp(34px,4vw,48px)] font-medium leading-[0.95] tracking-[-1.3px]">
            Every account.
            <br />
            One considered view.
          </h2>
          <p className="text-[11px] leading-[1.55] text-[#c6d5cc]">
            Connect, authenticate, and manage the inboxes available to INBOX LENS. Each account remains separate and under
            your control.
          </p>
          <div className="mt-3 flex items-center gap-1.5 text-[9px] text-[#b7cabe]">
            <Icon name="lock" size={13} /> OAuth-secured · Sending requires explicit user action
          </div>
        </div>
        <button
          type="button"
          onClick={() => {
            setConnectProvider(null)
            setDialogMode('connect')
          }}
          className="flex h-9 shrink-0 items-center gap-1.5 rounded-lg bg-[#fcfbf9] px-4 text-[10px] font-bold text-[#2f5845] hover:bg-white"
        >
          <Icon name="plus" size={15} /> Connect an account
        </button>
      </section>

      <div className="mt-5 mb-3 flex flex-wrap items-end justify-between gap-2">
        <div>
          <span className="text-[8px] font-bold tracking-[1px] text-[#687d70]">YOUR ACCOUNTS</span>
          <h2 className="mt-1 font-serif text-[26px] font-medium leading-none">Connected inboxes</h2>
        </div>
        <p className="text-[10px] text-[#81827d]">Manage sync, AI intelligence, and primary workspace independently.</p>
      </div>

      <section className="grid grid-cols-1 gap-3.5 md:grid-cols-2 lg:grid-cols-3">
        {accounts.map((acc) => {
          const isGmail = acc.provider.includes('gmail')
          const isOutlook = acc.provider.includes('outlook')
          return (
            <article
              key={acc.id}
              className="flex min-h-[240px] flex-col rounded-[12px] border border-[#e3ded6] bg-[#fcfbf9] p-5 dark:border-[#454c46] dark:bg-[#303632]"
            >
              <div className="mb-4 flex items-start justify-between">
                <span
                  className={`grid h-[38px] w-[38px] place-items-center rounded-[10px] text-[13px] font-bold ${
                    isGmail
                      ? 'bg-[#eef1ed] text-[#4670b3]'
                      : isOutlook
                        ? 'bg-[#e8eff5] text-[#2875b4]'
                        : 'bg-[#f1ebe4] text-[#88684e]'
                  }`}
                >
                  {isGmail ? 'G' : isOutlook ? 'M' : '@'}
                </span>
                <div className="flex flex-col items-end gap-1">
                  {acc.is_primary && (
                    <span className="rounded-lg bg-[#e4eee7] px-2 py-0.5 text-[7px] font-bold text-[#476b55] dark:bg-[#2d4035] dark:text-[#b8d8c4]">
                      PRIMARY
                    </span>
                  )}
                  <b
                    className={`flex items-center gap-1 text-[8px] font-semibold ${
                      acc.is_paused ? 'text-[#9a6b3a]' : 'text-[#5e7566] dark:text-[#8fbaa0]'
                    }`}
                  >
                    <i className={`h-1.5 w-1.5 rounded-full ${acc.is_paused ? 'bg-[#c98a2c]' : 'bg-[#5d8a6c]'}`} />
                    {acc.is_paused ? 'Sync paused' : 'Connected'}
                  </b>
                </div>
              </div>

              <span className="text-[8px] font-bold tracking-[0.8px] text-[#85847e]">{acc.provider.toUpperCase()}</span>
              <h3 className="mt-1 font-serif text-[21px] font-medium leading-tight">{acc.display_name}</h3>
              <p className="mt-0.5 text-[10px] text-[#787b76]">{acc.email_address}</p>

              <div className="mt-4 space-y-1.5 border-t border-[#ebe7df] pt-3 text-[9px] text-[#6b716c] dark:border-[#454c46] dark:text-[#aeb6b0]">
                <span className="flex items-center gap-1.5">
                  <Icon name={acc.is_paused ? 'lock' : 'check'} size={12} className="text-[#537761]" />
                  {acc.is_paused ? 'Paused' : `Synced ${formatRelativeTime(acc.last_synced_at)}`}
                </span>
                <span className="flex items-center gap-1.5">
                  <Icon name="sparkle" size={12} className="text-[#537761]" />
                  Intelligence {acc.intelligence_enabled ? 'on' : 'off'}
                </span>
              </div>

              <div className="mt-auto flex items-center justify-between pt-4">
                <button
                  type="button"
                  disabled={busyId === acc.id}
                  onClick={() => handleSync(acc)}
                  className="h-7 rounded-md border border-[#dfdad2] bg-[#f8f6f2] px-2.5 text-[9px] font-bold text-[#59625c] hover:bg-[#efece6] dark:border-[#4b534c] dark:bg-[#383e39] dark:text-[#d1d7d2]"
                >
                  {busyId === acc.id ? 'Syncing...' : 'Sync now'}
                </button>
                <button
                  type="button"
                  onClick={() => setDialogMode(acc.id)}
                  className="flex items-center gap-1 text-[10px] font-bold text-[#365c47] hover:underline dark:text-[#8fbaa0]"
                >
                  Manage <Icon name="arrow" size={12} />
                </button>
              </div>
            </article>
          )
        })}

        <button
          type="button"
          onClick={() => {
            setConnectProvider(null)
            setDialogMode('connect')
          }}
          className="flex min-h-[240px] flex-col items-center justify-center rounded-[12px] border border-dashed border-[#d6d1c8] bg-[#fcfbf9] p-5 text-center text-[#67706a] hover:border-[#9fb7a8] hover:bg-[#f4f8f5] dark:border-[#4b534c] dark:bg-[#303632] dark:text-[#aeb6b0]"
        >
          <span className="mb-3 grid h-10 w-10 place-items-center rounded-full bg-[#e7eee9] text-[#436650] dark:bg-[#2d4035] dark:text-[#b8d8c4]">
            <Icon name="plus" size={18} />
          </span>
          <strong className="font-serif text-[19px] font-medium">Connect another inbox</strong>
          <p className="mt-1 text-[10px] text-[#8a8983]">Google Workspace, Microsoft 365, or IMAP</p>
        </button>
      </section>

      <section className="mt-4 rounded-[10px] bg-[#ebe9e3] p-4 text-[#4d5c53] dark:bg-[#383e39] dark:text-[#c7cec9]">
        <div className="flex items-start gap-3">
          <Icon name="lock" size={18} className="mt-0.5 shrink-0" />
          <div className="flex-1">
            <strong className="text-[11px] font-semibold">
              Security &amp; AI Privacy ({privacy?.llm_provider || 'Gemini'} · {privacy?.llm_model || 'Configured'})
            </strong>
            <ul className="mt-1.5 grid grid-cols-1 gap-1 text-[9px] text-[#787c77] sm:grid-cols-2 dark:text-[#aeb6b0]">
              {(privacy?.data_handling_summary ?? [
                'OAuth tokens are encrypted at rest and never exposed to clients.',
                'Sending always requires explicit user confirmation.',
              ]).map((line, i) => (
                <li key={i}>• {line}</li>
              ))}
            </ul>
          </div>
        </div>
      </section>

      {dialogMode && (
        <div
          className="fixed inset-0 z-55 grid place-items-center bg-[#181c19]/30 p-4 backdrop-blur-[3px]"
          onMouseDown={(e) => e.target === e.currentTarget && setDialogMode(null)}
        >
          <section
            role="dialog"
            aria-modal="true"
            className="max-h-[90vh] w-full max-w-[560px] overflow-y-auto rounded-[14px] border border-[#dcd7cf] bg-[#fcfbf9] shadow-2xl dark:border-[#515952] dark:bg-[#303632]"
          >
            <header className="flex items-center justify-between border-b border-[#dfdad2] bg-[#f2efe9] px-5 py-4 dark:border-[#505851] dark:bg-[#3a403b]">
              <div>
                <span className="text-[8px] font-bold tracking-[0.9px] text-[#718078]">
                  {dialogMode === 'connect' ? 'CONNECT INBOX' : 'MANAGE ACCOUNT'}
                </span>
                <h2 className="mt-1 font-serif text-[23px] font-medium">
                  {dialogMode === 'connect' ? 'Add an email account' : managedAccount?.display_name}
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setDialogMode(null)}
                className="grid h-8 w-8 place-items-center rounded-md border border-[#dcd7cf] bg-[#fcfbf9] dark:border-[#505851] dark:bg-[#303632]"
              >
                <Icon name="close" size={15} />
              </button>
            </header>

            {dialogMode === 'connect' ? (
              <div className="space-y-3 p-5">
                {!connectProvider ? (
                  <>
                    <p className="text-[11px] text-[#717570] dark:text-[#aeb6b0]">
                      Choose your email provider to authenticate via OAuth or custom IMAP.
                    </p>
                    <button
                      type="button"
                      onClick={() => startOAuth('gmail')}
                      className="flex min-h-[60px] w-full items-center gap-3 rounded-lg border border-[#e0dcd4] bg-[#faf8f5] px-3.5 text-left hover:border-[#a6b9ad] hover:bg-[#f2f6f3] dark:border-[#4c544d] dark:bg-[#363c37]"
                    >
                      <span className="grid h-9 w-9 place-items-center rounded-lg bg-[#eef1ed] font-bold text-[#4670b3]">G</span>
                      <div className="flex-1">
                        <strong className="block text-[11px]">Google Workspace / Gmail</strong>
                        <small className="text-[9px] text-[#858680]">Secure OAuth 2.0 sign-in</small>
                      </div>
                      <Icon name="arrow" size={15} />
                    </button>
                    <button
                      type="button"
                      onClick={() => startOAuth('outlook')}
                      className="flex min-h-[60px] w-full items-center gap-3 rounded-lg border border-[#e0dcd4] bg-[#faf8f5] px-3.5 text-left hover:border-[#a6b9ad] hover:bg-[#f2f6f3] dark:border-[#4c544d] dark:bg-[#363c37]"
                    >
                      <span className="grid h-9 w-9 place-items-center rounded-lg bg-[#e8eff5] font-bold text-[#2875b4]">M</span>
                      <div className="flex-1">
                        <strong className="block text-[11px]">Microsoft 365 / Outlook</strong>
                        <small className="text-[9px] text-[#858680]">Work, school, and Outlook OAuth</small>
                      </div>
                      <Icon name="arrow" size={15} />
                    </button>
                    <button
                      type="button"
                      onClick={() => setConnectProvider('imap')}
                      className="flex min-h-[60px] w-full items-center gap-3 rounded-lg border border-[#e0dcd4] bg-[#faf8f5] px-3.5 text-left hover:border-[#a6b9ad] hover:bg-[#f2f6f3] dark:border-[#4c544d] dark:bg-[#363c37]"
                    >
                      <span className="grid h-9 w-9 place-items-center rounded-lg bg-[#f1ebe4] font-bold text-[#88684e]">@</span>
                      <div className="flex-1">
                        <strong className="block text-[11px]">Custom IMAP / SMTP</strong>
                        <small className="text-[9px] text-[#858680]">Connect any custom mail server</small>
                      </div>
                      <Icon name="arrow" size={15} />
                    </button>
                  </>
                ) : (
                  <form onSubmit={handleConnectImap} className="space-y-3">
                    <button
                      type="button"
                      onClick={() => setConnectProvider(null)}
                      className="text-[10px] font-semibold text-[#5d7165] hover:underline"
                    >
                      ← Back to providers
                    </button>
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                      <label className="text-[9px] font-bold text-[#696d68]">
                        Display Name
                        <input
                          required
                          value={imapName}
                          onChange={(e) => setImapName(e.target.value)}
                          placeholder="Executive Mail"
                          className="mt-1 h-9 w-full rounded-lg border border-[#ddd8d0] bg-[#faf8f5] px-2.5 text-[11px] font-normal outline-none dark:border-[#505851] dark:bg-[#383e39]"
                        />
                      </label>
                      <label className="text-[9px] font-bold text-[#696d68]">
                        Email Address
                        <input
                          type="email"
                          required
                          value={imapEmail}
                          onChange={(e) => setImapEmail(e.target.value)}
                          placeholder="name@company.com"
                          className="mt-1 h-9 w-full rounded-lg border border-[#ddd8d0] bg-[#faf8f5] px-2.5 text-[11px] font-normal outline-none dark:border-[#505851] dark:bg-[#383e39]"
                        />
                      </label>
                      <label className="text-[9px] font-bold text-[#696d68]">
                        IMAP Host
                        <input
                          required
                          value={imapHost}
                          onChange={(e) => setImapHost(e.target.value)}
                          className="mt-1 h-9 w-full rounded-lg border border-[#ddd8d0] bg-[#faf8f5] px-2.5 text-[11px] font-normal outline-none dark:border-[#505851] dark:bg-[#383e39]"
                        />
                      </label>
                      <label className="text-[9px] font-bold text-[#696d68]">
                        IMAP Port
                        <input
                          type="number"
                          value={imapPort}
                          onChange={(e) => setImapPort(Number(e.target.value))}
                          className="mt-1 h-9 w-full rounded-lg border border-[#ddd8d0] bg-[#faf8f5] px-2.5 text-[11px] font-normal outline-none dark:border-[#505851] dark:bg-[#383e39]"
                        />
                      </label>
                      <label className="text-[9px] font-bold text-[#696d68]">
                        SMTP Host
                        <input
                          value={smtpHost}
                          onChange={(e) => setSmtpHost(e.target.value)}
                          className="mt-1 h-9 w-full rounded-lg border border-[#ddd8d0] bg-[#faf8f5] px-2.5 text-[11px] font-normal outline-none dark:border-[#505851] dark:bg-[#383e39]"
                        />
                      </label>
                      <label className="text-[9px] font-bold text-[#696d68]">
                        SMTP Port
                        <input
                          type="number"
                          value={smtpPort}
                          onChange={(e) => setSmtpPort(Number(e.target.value))}
                          className="mt-1 h-9 w-full rounded-lg border border-[#ddd8d0] bg-[#faf8f5] px-2.5 text-[11px] font-normal outline-none dark:border-[#505851] dark:bg-[#383e39]"
                        />
                      </label>
                    </div>
                    <button
                      type="submit"
                      className="h-9 rounded-lg bg-[#2f5845] px-4 text-[10px] font-bold text-white"
                    >
                      Connect IMAP account
                    </button>
                  </form>
                )}
              </div>
            ) : (
              managedAccount && (
                <div className="space-y-1 p-5">
                  <div className="mb-3 flex items-center justify-between rounded-[10px] bg-[#f2efe9] p-3.5 dark:bg-[#383e39]">
                    <div>
                      <strong className="block text-[11px]">{managedAccount.email_address}</strong>
                      <p className="text-[9px] text-[#7b7e78]">
                        {managedAccount.provider} · {managedAccount.is_paused ? 'Paused' : 'Active'}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleSync(managedAccount)}
                      className="h-8 rounded-md border border-[#dcd7cf] bg-[#fcfbf9] px-3 text-[10px] font-bold text-[#436650] dark:border-[#505851] dark:bg-[#303632] dark:text-[#8fbaa0]"
                    >
                      Sync now
                    </button>
                  </div>

                  <div className="flex min-h-[60px] items-center justify-between border-b border-[#e8e4dc] dark:border-[#454c46]">
                    <div>
                      <strong className="text-[11px]">Inbox intelligence</strong>
                      <p className="text-[9px] text-[#83847e]">Analyze priority, deadlines, and communication patterns.</p>
                    </div>
                    <Toggle
                      enabled={managedAccount.intelligence_enabled}
                      onClick={() =>
                        handleUpdate(
                          managedAccount,
                          { intelligence_enabled: !managedAccount.intelligence_enabled },
                          'Intelligence setting updated',
                        )
                      }
                    />
                  </div>

                  <div className="flex min-h-[60px] items-center justify-between border-b border-[#e8e4dc] dark:border-[#454c46]">
                    <div>
                      <strong className="text-[11px]">Primary workspace</strong>
                      <p className="text-[9px] text-[#83847e]">Use this account as the default compose sender.</p>
                    </div>
                    <button
                      type="button"
                      disabled={managedAccount.is_primary}
                      onClick={() => handleUpdate(managedAccount, { is_primary: true }, 'Primary account updated')}
                      className={`h-8 rounded-md border px-3 text-[10px] font-bold ${
                        managedAccount.is_primary
                          ? 'border-[#cddbd1] bg-[#e4eee7] text-[#42634f]'
                          : 'border-[#dcd8d0] bg-[#f8f6f2] text-[#42634f] dark:border-[#4b534c] dark:bg-[#383e39] dark:text-[#d1d7d2]'
                      }`}
                    >
                      {managedAccount.is_primary ? 'Primary' : 'Make primary'}
                    </button>
                  </div>

                  <div className="flex min-h-[60px] items-center justify-between border-b border-[#e8e4dc] dark:border-[#454c46]">
                    <div>
                      <strong className="text-[11px]">Sync status</strong>
                      <p className="text-[9px] text-[#83847e]">Pause background sync without removing your account.</p>
                    </div>
                    <button
                      type="button"
                      onClick={() =>
                        handleUpdate(
                          managedAccount,
                          { is_paused: !managedAccount.is_paused },
                          managedAccount.is_paused ? 'Sync resumed' : 'Sync paused',
                        )
                      }
                      className="h-8 rounded-md border border-[#dcd8d0] bg-[#f8f6f2] px-3 text-[10px] font-bold text-[#42634f] dark:border-[#4b534c] dark:bg-[#383e39] dark:text-[#d1d7d2]"
                    >
                      {managedAccount.is_paused ? 'Resume sync' : 'Pause sync'}
                    </button>
                  </div>

                  <div className="mt-4 flex items-center justify-between gap-4 rounded-[9px] border border-[#efd7cf] bg-[#fbefeb] p-3.5 dark:border-[#68483d] dark:bg-[#43312b]">
                    <div>
                      <strong className="block text-[10px] text-[#9d482e] dark:text-[#f2ad95]">Disconnect account</strong>
                      <p className="text-[9px] text-[#8a7168] dark:text-[#d1b4aa]">
                        Removes this inbox from INBOX LENS. Original emails remain intact.
                      </p>
                    </div>
                    <button
                      type="button"
                      disabled={managedAccount.is_primary}
                      onClick={() => handleDisconnect(managedAccount)}
                      className="h-8 shrink-0 rounded-md border border-[#dfbfb4] bg-[#fcf6f3] px-3 text-[10px] font-bold text-[#b44f30] disabled:opacity-50 dark:border-[#68483d] dark:bg-[#302420]"
                    >
                      {managedAccount.is_primary ? 'Change primary first' : 'Disconnect'}
                    </button>
                  </div>
                </div>
              )
            )}
          </section>
        </div>
      )}
    </>
  )
}
