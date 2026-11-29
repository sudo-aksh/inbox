import { useEffect, useState } from 'react'
import { api } from '../api/client'
import type { AccountOut, DraftTone } from '../types/api'
import { Icon } from './Icons'

export interface ComposeInitialData {
  accountId?: string
  threadId?: string | null
  groupId?: string | null
  replyToMessageId?: string | null
  draftId?: string | null
  recipientEmail?: string
  subject?: string
  bodyText?: string
  tone?: DraftTone
  mode?: 'compose' | 'reply' | 'followup'
}

const TONES: DraftTone[] = ['Professional', 'Concise', 'Friendly', 'Diplomatic', 'Formal', 'Urgent']

export function ComposeModal({
  accounts,
  initial,
  onClose,
  onSentOrSaved,
  onNotify,
}: {
  accounts: AccountOut[]
  initial: ComposeInitialData
  onClose: () => void
  onSentOrSaved: () => void
  onNotify: (msg: string) => void
}) {
  const defaultAccount =
    accounts.find((a) => a.id === initial.accountId) ||
    accounts.find((a) => a.is_primary) ||
    accounts[0]

  const [accountId, setAccountId] = useState(defaultAccount?.id ?? '')
  const [recipientEmail, setRecipientEmail] = useState(initial.recipientEmail ?? '')
  const [subject, setSubject] = useState(initial.subject ?? '')
  const [bodyText, setBodyText] = useState(initial.bodyText ?? '')
  const [instructions, setInstructions] = useState('')
  const [tone, setTone] = useState<DraftTone>(initial.tone ?? 'Professional')
  const [draftId, setDraftId] = useState<string | null>(initial.draftId ?? null)
  const [fullScreen, setFullScreen] = useState(false)
  const [aiLoading, setAiLoading] = useState(false)
  const [saving, setSaving] = useState(false)
  const [sending, setSending] = useState(false)
  const [placeholders, setPlaceholders] = useState<string[]>([])

  useEffect(() => {
    if (!accountId && defaultAccount?.id) {
      setAccountId(defaultAccount.id)
    }
  }, [accountId, defaultAccount])

  const handleAiAssist = async () => {
    if (!accountId) {
      onNotify('Connect an email account before generating an AI draft')
      return
    }
    setAiLoading(true)
    try {
      let res
      if (initial.mode === 'followup' && initial.threadId) {
        res = await api.draftFollowUp(initial.threadId, {
          tone,
          user_instructions: instructions || bodyText,
          save_draft: true,
        })
      } else if (initial.replyToMessageId) {
        res = await api.draftReply({
          message_id: initial.replyToMessageId,
          tone,
          user_instructions: instructions || bodyText,
          save_draft: true,
        })
      } else {
        if (!recipientEmail.trim() || !subject.trim()) {
          onNotify('Enter recipient email and subject for AI compose')
          setAiLoading(false)
          return
        }
        res = await api.composeDraft({
          account_id: accountId,
          recipient_email: recipientEmail.trim(),
          subject: subject.trim(),
          instructions: instructions || bodyText || `Draft a ${tone.toLowerCase()} email.`,
          tone,
          save_draft: true,
        })
      }
      if (res.subject && !subject.trim()) setSubject(res.subject)
      setBodyText(res.draft_body)
      if (res.draft_id) setDraftId(res.draft_id)
      setPlaceholders(res.placeholders_needed ?? [])
      onNotify('AI draft generated and saved for your review')
      onSentOrSaved()
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'AI draft failed')
    } finally {
      setAiLoading(false)
    }
  }

  const handleSaveDraft = async () => {
    if (!accountId) {
      onNotify('Select a sender account first')
      return
    }
    setSaving(true)
    try {
      if (draftId) {
        await api.updateDraft(draftId, {
          recipient_email: recipientEmail.trim(),
          subject: subject.trim(),
          body_text: bodyText,
          tone,
        })
      } else {
        const created = await api.createDraft({
          account_id: accountId,
          thread_id: initial.threadId ?? null,
          recipient_email: recipientEmail.trim(),
          subject: subject.trim() || '(No subject)',
          body_text: bodyText,
          tone,
        })
        setDraftId(created.id)
      }
      onNotify('Draft saved to your workspace')
      onSentOrSaved()
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not save draft')
    } finally {
      setSaving(false)
    }
  }

  const handleDiscard = async () => {
    if (draftId) {
      try {
        await api.deleteDraft(draftId)
        onSentOrSaved()
      } catch {
        // Ignore error if already removed
      }
    }
    onClose()
  }

  const handleSend = async () => {
    if (!accountId || !recipientEmail.trim() || !subject.trim() || !bodyText.trim()) {
      onNotify('Please complete account, recipient, subject, and message body')
      return
    }
    setSending(true)
    try {
      const res = await api.sendEmail({
        account_id: accountId,
        thread_id: initial.threadId ?? null,
        group_id: initial.groupId ?? null,
        draft_id: draftId,
        recipient_email: recipientEmail.trim(),
        subject: subject.trim(),
        body_text: bodyText,
      })
      const count = res.recipient_count ?? 1
      onNotify(
        res.delivery_mode === 'db_recorded'
          ? count > 1
            ? `Recorded for ${count} group members (connect OAuth to deliver externally)`
            : 'Message recorded in workspace (connect OAuth to deliver externally)'
          : count > 1
            ? `Sent individual emails to ${count} group members`
            : 'Message sent securely via connected account',
      )
      onSentOrSaved()
      onClose()
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Send failed')
    } finally {
      setSending(false)
    }
  }

  return (
    <section
      aria-label="New message composer"
      className={`fixed z-40 flex flex-col overflow-hidden border border-[#dcd7cf] bg-[#fcfbf9] shadow-[0_22px_70px_rgba(31,36,31,0.19),0_5px_18px_rgba(31,36,31,0.1)] dark:border-[#515952] dark:bg-[#303632] ${
        fullScreen
          ? 'inset-3.5 rounded-[13px]'
          : 'right-6 bottom-5 w-[min(640px,calc(100vw-280px))] rounded-[15px]'
      }`}
    >
      <header className="flex min-h-[51px] items-center justify-between border-b border-[#dfdad2] bg-[#f1eee8] px-4 dark:border-[#505851] dark:bg-[#3a403b]">
        <div className="flex items-center gap-3">
          <span className="font-serif text-[17px] font-semibold">
            {initial.mode === 'reply' ? 'Reply' : initial.mode === 'followup' ? 'Follow-up' : 'New Message'}
          </span>
          <small className="flex items-center gap-1 border-l border-[#d5d0c7] pl-3 text-[8px] font-extrabold tracking-[0.8px] text-[#4c6958] dark:border-[#505851] dark:text-[#8fbaa0]">
            <Icon name="sparkle" size={12} /> INBOX LENS AI ASSISTANT
          </small>
        </div>
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => setFullScreen(!fullScreen)}
            aria-label={fullScreen ? 'Exit full screen' : 'Open full screen'}
            className="grid h-7 w-7 place-items-center rounded-md text-[#696b66] hover:bg-[#e5e1d9] hover:text-[#2f5845] dark:text-[#c7cec9] dark:hover:bg-[#49514a]"
          >
            <Icon name={fullScreen ? 'minimize' : 'maximize'} size={16} />
          </button>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close composer"
            className="grid h-7 w-7 place-items-center rounded-md text-[#696b66] hover:bg-[#e5e1d9] hover:text-[#2f5845] dark:text-[#c7cec9] dark:hover:bg-[#49514a]"
          >
            <Icon name="close" size={16} />
          </button>
        </div>
      </header>

      <div className="px-4 text-[11px]">
        <div className="flex min-h-[40px] items-center gap-2 border-b border-[#e7e3db] dark:border-[#4a514b]">
          <label className="w-12 shrink-0 text-[9px] font-semibold text-[#777972]">From</label>
          <select
            value={accountId}
            onChange={(e) => setAccountId(e.target.value)}
            className="flex-1 bg-transparent py-1 text-[11px] font-semibold outline-none dark:text-[#edf1ee]"
          >
            {accounts.map((acc) => (
              <option key={acc.id} value={acc.id} className="dark:bg-[#303632]">
                {acc.email_address} ({acc.display_name})
              </option>
            ))}
          </select>
        </div>

        <div className="flex min-h-[40px] items-center gap-2 border-b border-[#e7e3db] dark:border-[#4a514b]">
          <label className="w-12 shrink-0 text-[9px] font-semibold text-[#777972]">To</label>
          <input
            type="email"
            value={recipientEmail}
            onChange={(e) => setRecipientEmail(e.target.value)}
            placeholder="recipient@company.com"
            className="flex-1 bg-transparent py-1 text-[11px] outline-none"
          />
        </div>

        <div className="flex min-h-[40px] items-center gap-2 border-b border-[#e7e3db] dark:border-[#4a514b]">
          <label className="w-12 shrink-0 text-[9px] font-semibold text-[#777972]">Subject</label>
          <input
            value={subject}
            onChange={(e) => setSubject(e.target.value)}
            placeholder="Subject line..."
            className="flex-1 bg-transparent py-1 text-[11px] font-semibold outline-none"
          />
        </div>

        <div className="flex min-h-[38px] items-center gap-2 border-b border-[#e7e3db] dark:border-[#4a514b]">
          <label className="w-12 shrink-0 text-[9px] font-semibold text-[#4c6958] dark:text-[#8fbaa0]">AI Prompt</label>
          <input
            value={instructions}
            onChange={(e) => setInstructions(e.target.value)}
            placeholder="Optional instructions for AI Assist (e.g. confirm approval before 5 PM)..."
            className="flex-1 bg-transparent py-1 text-[10px] text-[#555b56] outline-none placeholder:text-[#96938c] dark:text-[#c7cec9]"
          />
        </div>
      </div>

      <textarea
        value={bodyText}
        onChange={(e) => setBodyText(e.target.value)}
        placeholder="Write your message or click AI Assist / Draft..."
        rows={fullScreen ? 16 : 8}
        className="w-full flex-1 resize-none bg-transparent px-4 py-3 font-serif text-[13px] leading-relaxed text-[#383d39] outline-none dark:text-[#dce3de]"
      />

      {placeholders.length > 0 && (
        <div className="mx-4 mb-2 flex flex-wrap items-center gap-1.5 rounded-lg bg-[#fdf3e1] px-3 py-1.5 text-[9px] text-[#8a5d19] dark:bg-[#493b21] dark:text-[#f0c778]">
          <strong>Fill placeholders before sending:</strong>
          {placeholders.map((ph) => (
            <span key={ph} className="rounded bg-white/70 px-1.5 py-0.5 font-mono text-[8px] dark:bg-black/20">
              {ph}
            </span>
          ))}
        </div>
      )}

      <div className="mx-4 flex min-h-[43px] flex-wrap items-center gap-1.5 border-t border-[#e7e3db] py-1.5 dark:border-[#4a514b]">
        <span className="mr-1 text-[8px] font-bold uppercase tracking-wider text-[#85847e]">Tone</span>
        {TONES.map((item) => (
          <button
            type="button"
            key={item}
            onClick={() => setTone(item)}
            className={`rounded-full border px-2.5 py-1 text-[9px] transition ${
              tone === item
                ? 'border-[#2f5845] bg-[#2f5845] font-semibold text-white dark:border-[#3d6d54] dark:bg-[#3d6d54]'
                : 'border-[#e2ded6] bg-[#faf8f5] text-[#555a56] hover:border-[#b7c5bc] dark:border-[#4b534c] dark:bg-[#383e39] dark:text-[#d1d7d2]'
            }`}
          >
            {item}
          </button>
        ))}
      </div>

      <footer className="flex min-h-[58px] flex-wrap items-center justify-between gap-2 border-t border-[#e4dfd7] bg-[#f7f5f1] px-3.5 py-2 dark:border-[#4a514b] dark:bg-[#383e39]">
        <div className="flex items-center gap-2">
          <button
            type="button"
            disabled={aiLoading}
            onClick={handleAiAssist}
            className="flex h-8 items-center gap-1.5 rounded-lg border border-[#d5ded7] bg-[#e8f0ea] px-3 text-[10px] font-bold text-[#31513f] hover:bg-[#dce8df] disabled:opacity-60 dark:border-[#40554a] dark:bg-[#2d4035] dark:text-[#b8d8c4]"
          >
            <Icon name="sparkle" size={14} /> {aiLoading ? 'Drafting...' : 'AI Assist / Draft'}
          </button>
          <button
            type="button"
            disabled={saving}
            onClick={handleSaveDraft}
            className="h-8 rounded-lg border border-[#dcd7cf] bg-[#fcfbf9] px-2.5 text-[10px] font-semibold text-[#4d544f] hover:bg-[#efece6] disabled:opacity-60 dark:border-[#505851] dark:bg-[#303632] dark:text-[#d1d7d2]"
          >
            {saving ? 'Saving...' : draftId ? 'Update draft' : 'Save draft'}
          </button>
          <button
            type="button"
            onClick={handleDiscard}
            aria-label="Discard draft"
            className="grid h-8 w-8 place-items-center rounded-lg text-[#696b66] hover:bg-[#fbece6] hover:text-[#b44f30] dark:text-[#aeb6b0]"
          >
            <Icon name="trash" size={15} />
          </button>
        </div>

        <div className="flex items-center gap-2.5">
          <small className="hidden items-center gap-1 text-[9px] text-[#6d766f] sm:flex dark:text-[#9ca59e]">
            <Icon name="check" size={12} className="text-[#49755b]" /> Approval required to send
          </small>
          <button
            type="button"
            disabled={sending}
            onClick={handleSend}
            className="flex h-[34px] items-center gap-1.5 rounded-lg bg-[#2f5845] px-3.5 text-[10px] font-bold text-white hover:bg-[#234334] disabled:opacity-60 dark:bg-[#3d6d54]"
          >
            {sending ? 'Sending...' : 'Send via Account'} <Icon name="arrow" size={14} />
          </button>
        </div>
      </footer>
    </section>
  )
}
