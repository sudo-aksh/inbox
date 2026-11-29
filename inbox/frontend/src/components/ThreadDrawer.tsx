import { useEffect, useState } from 'react'
import { api } from '../api/client'
import type { ActionStatus, MessageOut, PriorityLevel, ThreadDetailResponse } from '../types/api'
import { formatDateTime, formatIntent, getInitials, priorityBadgeClasses } from '../utils/format'
import type { ComposeInitialData } from './ComposeModal'
import { Icon } from './Icons'

export function ThreadDrawer({
  threadId,
  includeDeleted = false,
  onClose,
  onOpenCompose,
  onUpdated,
  onNotify,
}: {
  threadId: string
  includeDeleted?: boolean
  onClose: () => void
  onOpenCompose: (data: ComposeInitialData) => void
  onUpdated: () => void
  onNotify: (msg: string) => void
}) {
  const [thread, setThread] = useState<ThreadDetailResponse | null>(null)
  const [loading, setLoading] = useState(true)
  const [fullScreen, setFullScreen] = useState(false)
  const [analyzing, setAnalyzing] = useState(false)
  const [forwardMessageId, setForwardMessageId] = useState<string | null>(null)
  const [forwardTo, setForwardTo] = useState('')
  const [forwardNote, setForwardNote] = useState('')
  const [followUpOpen, setFollowUpOpen] = useState(false)
  const [followUpNote, setFollowUpNote] = useState('')
  const [followUpHours, setFollowUpHours] = useState(24)
  const [editingPriorityMsgId, setEditingPriorityMsgId] = useState<string | null>(null)
  const [priorityChoice, setPriorityChoice] = useState<PriorityLevel>('MEDIUM')
  const [feedbackText, setFeedbackText] = useState('')
  const [savingPriority, setSavingPriority] = useState(false)
  const [reanalyzingMsgId, setReanalyzingMsgId] = useState<string | null>(null)

  const loadThread = async () => {
    setLoading(true)
    try {
      const data = await api.getThreadDetail(threadId, includeDeleted)
      setThread(data)
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not load thread')
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    void loadThread()
  }, [threadId, includeDeleted])

  const handleAnalyzeThread = async () => {
    setAnalyzing(true)
    try {
      const intel = await api.analyzeThread(threadId, true)
      setThread((prev) => (prev ? { ...prev, thread_intelligence: intel } : prev))
      onNotify('Thread intelligence refreshed')
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Thread analysis failed')
    } finally {
      setAnalyzing(false)
    }
  }

  const handleStatusUpdate = async (
    msg: MessageOut,
    patch: {
      is_read?: boolean
      is_archived?: boolean
      is_spam?: boolean
      is_deleted?: boolean
      is_starred?: boolean
      snoozed_until?: string
      clear_snooze?: boolean
    },
    label: string,
  ) => {
    try {
      const res = await api.updateEmailStatus(msg.id, patch)
      onNotify(res.provider_note ? `${label} · ${res.provider_note}` : label)
      onUpdated()
      if (patch.is_deleted !== undefined || patch.is_archived || patch.snoozed_until) {
        onClose()
      } else {
        await loadThread()
      }
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to update status')
    }
  }

  const handlePermanentDelete = async (msg: MessageOut) => {
    if (!window.confirm('Delete this message permanently? This cannot be undone.')) return
    try {
      const res = await api.permanentlyDeleteEmail(msg.id)
      onNotify(res.provider_note ? `Deleted forever · ${res.provider_note}` : 'Deleted forever')
      onUpdated()
      onClose()
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to delete permanently')
    }
  }

  const handleActionStatus = async (msgId: string, actionIndex: number, status: ActionStatus) => {
    try {
      await api.updateActionStatus(msgId, actionIndex, status)
      onNotify(`Action marked ${status.replace(/_/g, ' ')}`)
      onUpdated()
      await loadThread()
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to update action')
    }
  }

  const handleForward = async (msg: MessageOut) => {
    if (!forwardTo.includes('@')) {
      onNotify('Enter a valid recipient email')
      return
    }
    try {
      await api.forwardEmail({
        message_id: msg.id,
        account_id: msg.account_id,
        recipient_email: forwardTo.trim(),
        note: forwardNote,
      })
      setForwardMessageId(null)
      setForwardTo('')
      setForwardNote('')
      onNotify(`Forwarded to ${forwardTo.trim()}`)
      onUpdated()
      await loadThread()
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Forward failed')
    }
  }

  const openPriorityEditor = (msg: MessageOut) => {
    if (editingPriorityMsgId === msg.id) {
      setEditingPriorityMsgId(null)
      return
    }
    setEditingPriorityMsgId(msg.id)
    setPriorityChoice(msg.ai_analysis?.priority_level ?? 'MEDIUM')
    setFeedbackText(msg.ai_analysis?.user_feedback ?? '')
  }

  const handleSavePriorityFeedback = async (msg: MessageOut) => {
    setSavingPriority(true)
    try {
      const updated = await api.overrideEmailPriority(msg.id, {
        priority_level: priorityChoice,
        user_feedback: feedbackText.trim() || null,
      })
      setThread((prev) =>
        prev
          ? {
              ...prev,
              messages: prev.messages.map((m) => (m.id === msg.id ? { ...m, ai_analysis: updated } : m)),
            }
          : prev,
      )
      setEditingPriorityMsgId(null)
      onNotify(`Priority updated to ${priorityChoice}`)
      onUpdated()
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not update priority')
    } finally {
      setSavingPriority(false)
    }
  }

  const handleAnalyzeMessage = async (msg: MessageOut) => {
    setReanalyzingMsgId(msg.id)
    try {
      const updated = await api.analyzeEmail(msg.id, true)
      setThread((prev) =>
        prev
          ? {
              ...prev,
              messages: prev.messages.map((m) => (m.id === msg.id ? { ...m, ai_analysis: updated } : m)),
            }
          : prev,
      )
      onNotify(`AI score updated: ${updated.priority_level} (${updated.total_score}/100)`)
      onUpdated()
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'AI analysis failed')
    } finally {
      setReanalyzingMsgId(null)
    }
  }

  const handleCreateFollowUp = async () => {
    if (!thread || !followUpNote.trim()) {
      onNotify('Add a follow-up note')
      return
    }
    const remindAt = new Date(Date.now() + followUpHours * 3600 * 1000).toISOString()
    try {
      await api.createFollowUp({
        thread_id: thread.thread_id,
        message_id: thread.messages[thread.messages.length - 1]?.id ?? null,
        note: followUpNote.trim(),
        remind_at: remindAt,
      })
      setFollowUpOpen(false)
      setFollowUpNote('')
      onNotify('Follow-up reminder scheduled')
      onUpdated()
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not schedule follow-up')
    }
  }

  const lastMessage = thread?.messages[thread.messages.length - 1]
  const intel = thread?.thread_intelligence

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-[#181c19]/30 p-3.5 backdrop-blur-[3px]"
      onMouseDown={(e) => e.target === e.currentTarget && onClose()}
    >
      <section
        role="dialog"
        aria-modal="true"
        aria-label="Conversation thread detail"
        className={`flex h-full flex-col overflow-hidden rounded-[15px] border border-[#dcd7cf] bg-[#fcfbf9] shadow-[0_24px_70px_rgba(28,35,30,0.2)] dark:border-[#515952] dark:bg-[#303632] ${
          fullScreen ? 'w-full' : 'w-[min(820px,calc(100vw-260px))]'
        }`}
      >
        <header className="flex items-start justify-between gap-4 border-b border-[#dfdad1] bg-[#f3f0ea] px-6 py-4 dark:border-[#505851] dark:bg-[#3a403b]">
          <div className="min-w-0 flex-1">
            <span className="text-[8px] font-bold tracking-[1.1px] text-[#5d7968] dark:text-[#8fbaa0]">
              THREAD INTELLIGENCE &amp; MESSAGES
            </span>
            <h2 className="mt-1.5 font-serif text-[25px] font-medium leading-tight text-[#181c19] dark:text-[#edf1ee]">
              {thread?.subject || 'Loading conversation...'}
            </h2>
            {thread && (
              <p className="mt-1 text-[10px] text-[#73756f] dark:text-[#9ca59e]">
                {thread.messages.length} message{thread.messages.length === 1 ? '' : 's'} · Updated {formatDateTime(thread.updated_at)}
              </p>
            )}
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <button
              type="button"
              onClick={() => setFullScreen(!fullScreen)}
              aria-label={fullScreen ? 'Exit full screen' : 'Full screen'}
              className="grid h-8 w-8 place-items-center rounded-lg border border-[#ddd8d0] bg-[#fcfbf9] text-[#5c625d] hover:bg-[#e8eee9] dark:border-[#505851] dark:bg-[#303632] dark:text-[#d9dfda]"
            >
              <Icon name={fullScreen ? 'minimize' : 'maximize'} size={16} />
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close thread"
              className="grid h-8 w-8 place-items-center rounded-lg border border-[#ddd8d0] bg-[#fcfbf9] text-[#5c625d] hover:bg-[#e8eee9] dark:border-[#505851] dark:bg-[#303632] dark:text-[#d9dfda]"
            >
              <Icon name="close" size={16} />
            </button>
          </div>
        </header>

        <div className="thin-scroll flex-1 space-y-4 overflow-y-auto p-6">
          {loading ? (
            <div className="py-12 text-center text-[12px] text-[#777a74]">Loading thread &amp; AI summary...</div>
          ) : !thread ? (
            <div className="py-12 text-center text-[12px] text-[#777a74]">Thread not found.</div>
          ) : (
            <>
              {/* Thread Intelligence Card */}
              <div className="rounded-[12px] border border-[#d6e2d9] bg-[#e9f0eb] p-4 dark:border-[#455c4d] dark:bg-[#2e3d34]">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Icon name="sparkle" size={15} className="text-[#2f5845] dark:text-[#8fbaa0]" />
                    <span className="text-[9px] font-bold tracking-[0.9px] text-[#355a45] dark:text-[#a8cbb6]">
                      AI THREAD SUMMARY · {intel?.thread_status?.toUpperCase() || 'ACTIVE'}
                    </span>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      disabled={analyzing}
                      onClick={handleAnalyzeThread}
                      className="inline-flex items-center gap-1 rounded-md border border-[#c3d5c9] bg-white/80 px-2.5 py-1 text-[9px] font-bold text-[#2f5845] hover:bg-white dark:border-[#455c4d] dark:bg-[#25372e] dark:text-[#b8d8c4]"
                    >
                      <Icon name="refresh" size={11} /> {analyzing ? 'Analyzing...' : 'Refresh AI'}
                    </button>
                    <button
                      type="button"
                      onClick={() => setFollowUpOpen(!followUpOpen)}
                      className="inline-flex items-center gap-1 rounded-md border border-[#c3d5c9] bg-white/80 px-2.5 py-1 text-[9px] font-bold text-[#2f5845] hover:bg-white dark:border-[#455c4d] dark:bg-[#25372e] dark:text-[#b8d8c4]"
                    >
                      <Icon name="calendar" size={11} /> Remind me
                    </button>
                  </div>
                </div>

                {intel ? (
                  <>
                    <p className="mt-2 text-[12px] leading-relaxed text-[#24342b] dark:text-[#e2ebe5]">
                      {intel.thread_summary}
                    </p>
                    <div className="mt-3 grid grid-cols-1 gap-2.5 sm:grid-cols-3">
                      {intel.waiting_on && (
                        <div className="rounded-lg bg-white/65 p-2.5 dark:bg-black/15">
                          <span className="block text-[8px] font-bold uppercase text-[#5c7265] dark:text-[#9eb7a8]">
                            Waiting on
                          </span>
                          <strong className="mt-0.5 block text-[11px]">{intel.waiting_on}</strong>
                        </div>
                      )}
                      {intel.next_action && (
                        <div className="rounded-lg bg-white/65 p-2.5 sm:col-span-2 dark:bg-black/15">
                          <span className="block text-[8px] font-bold uppercase text-[#5c7265] dark:text-[#9eb7a8]">
                            Recommended next action
                          </span>
                          <strong className="mt-0.5 block text-[11px]">{intel.next_action}</strong>
                        </div>
                      )}
                    </div>
                    {(intel.open_questions.length > 0 || intel.decisions_made.length > 0) && (
                      <div className="mt-3 grid grid-cols-1 gap-3 border-t border-[#cfe0d5] pt-2.5 text-[10px] sm:grid-cols-2 dark:border-[#455c4d]">
                        {intel.open_questions.length > 0 && (
                          <div>
                            <strong className="text-[#2f5845] dark:text-[#a8cbb6]">Open questions</strong>
                            <ul className="mt-1 list-disc space-y-0.5 pl-4 text-[#3b4c42] dark:text-[#d1ded6]">
                              {intel.open_questions.map((q, i) => (
                                <li key={i}>{q}</li>
                              ))}
                            </ul>
                          </div>
                        )}
                        {intel.decisions_made.length > 0 && (
                          <div>
                            <strong className="text-[#2f5845] dark:text-[#a8cbb6]">Decisions made</strong>
                            <ul className="mt-1 list-disc space-y-0.5 pl-4 text-[#3b4c42] dark:text-[#d1ded6]">
                              {intel.decisions_made.map((d, i) => (
                                <li key={i}>{d}</li>
                              ))}
                            </ul>
                          </div>
                        )}
                      </div>
                    )}
                  </>
                ) : (
                  <p className="mt-2 text-[11px] text-[#556a5d] dark:text-[#b2c7ba]">
                    No cached thread intelligence yet. Click “Refresh AI” to synthesize this conversation.
                  </p>
                )}

                {followUpOpen && (
                  <div className="mt-3 flex flex-wrap items-end gap-2 rounded-lg border border-[#c3d5c9] bg-white/85 p-3 dark:border-[#455c4d] dark:bg-[#25372e]">
                    <label className="min-w-[200px] flex-1 text-[9px] font-bold text-[#496653] dark:text-[#a8cbb6]">
                      Follow-up note
                      <input
                        value={followUpNote}
                        onChange={(e) => setFollowUpNote(e.target.value)}
                        placeholder="Check back on vendor pricing..."
                        className="mt-1 h-8 w-full rounded-md border border-[#d6ded8] bg-white px-2.5 text-[11px] font-normal text-[#181c19] outline-none dark:border-[#455c4d] dark:bg-[#303632] dark:text-[#edf1ee]"
                      />
                    </label>
                    <label className="text-[9px] font-bold text-[#496653] dark:text-[#a8cbb6]">
                      Remind in
                      <select
                        value={followUpHours}
                        onChange={(e) => setFollowUpHours(Number(e.target.value))}
                        className="mt-1 block h-8 rounded-md border border-[#d6ded8] bg-white px-2 text-[11px] font-normal text-[#181c19] outline-none dark:border-[#455c4d] dark:bg-[#303632] dark:text-[#edf1ee]"
                      >
                        <option value={4}>4 hours</option>
                        <option value={24}>Tomorrow (24h)</option>
                        <option value={48}>2 days (48h)</option>
                        <option value={72}>3 days (72h)</option>
                      </select>
                    </label>
                    <button
                      type="button"
                      onClick={handleCreateFollowUp}
                      className="h-8 rounded-md bg-[#2f5845] px-3 text-[10px] font-bold text-white"
                    >
                      Save reminder
                    </button>
                  </div>
                )}
              </div>

              {/* Chronological Messages */}
              <div className="space-y-3">
                {thread.messages.map((msg) => (
                  <article
                    key={msg.id}
                    className="rounded-[12px] border border-[#e5e0d8] bg-white p-4 dark:border-[#454c46] dark:bg-[#2c322e]"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#ebe7df] pb-3 dark:border-[#454c46]">
                      <div className="flex items-center gap-2.5">
                        <div className="grid h-8 w-8 place-items-center rounded-lg bg-[#e9e5de] text-[10px] font-bold text-[#565a55] dark:bg-[#3b423c] dark:text-[#d5dcd7]">
                          {getInitials(msg.sender_name)}
                        </div>
                        <div>
                          <div className="flex items-center gap-2">
                            <strong className="text-[12px] font-semibold">{msg.sender_name}</strong>
                            <span className="text-[10px] text-[#85847d]">&lt;{msg.sender_email}&gt;</span>
                            {msg.ai_analysis && (
                              <span
                                className={`rounded px-1.5 py-0.5 text-[8px] font-extrabold ${priorityBadgeClasses(
                                  msg.ai_analysis.priority_level,
                                )}`}
                              >
                                {msg.ai_analysis.priority_level} · {msg.ai_analysis.total_score}
                              </span>
                            )}
                            {msg.ai_analysis?.is_user_overridden && (
                              <span className="rounded border border-[#d6ded8] bg-[#eef4ef] px-1.5 py-0.5 text-[8px] font-bold text-[#2f5845] dark:border-[#455c4d] dark:bg-[#2d4035] dark:text-[#b8d8c4]">
                                Overridden
                              </span>
                            )}
                          </div>
                          <span className="text-[9px] text-[#8b8982]">
                            To: {msg.recipient_email} ({msg.recipient_role}) · {formatDateTime(msg.received_at)}
                          </span>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-1.5">
                        <button
                          type="button"
                          disabled={reanalyzingMsgId === msg.id}
                          onClick={() => handleAnalyzeMessage(msg)}
                          className="inline-flex items-center gap-1 rounded-md border border-[#d6ded8] bg-[#f4f7f5] px-2 py-1 text-[9px] font-semibold text-[#2f5845] hover:bg-[#e7efe9] disabled:opacity-60 dark:border-[#455c4d] dark:bg-[#2d4035] dark:text-[#b8d8c4]"
                        >
                          <Icon name="sparkle" size={10} />
                          {reanalyzingMsgId === msg.id ? 'Scoring...' : msg.ai_analysis ? 'Re-score AI' : 'Score AI'}
                        </button>
                        <button
                          type="button"
                          onClick={() => openPriorityEditor(msg)}
                          className="rounded-md border border-[#d6ded8] bg-[#f4f7f5] px-2 py-1 text-[9px] font-semibold text-[#2f5845] hover:bg-[#e7efe9] dark:border-[#455c4d] dark:bg-[#2d4035] dark:text-[#b8d8c4]"
                        >
                          {msg.ai_analysis ? 'Adjust priority' : 'Set priority'}
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            handleStatusUpdate(
                              msg,
                              { is_read: !msg.is_read },
                              msg.is_read ? 'Marked unread' : 'Marked read',
                            )
                          }
                          className="rounded-md border border-[#e2ded6] bg-[#faf8f5] px-2 py-1 text-[9px] font-semibold text-[#555a56] hover:bg-[#efece6] dark:border-[#4b534c] dark:bg-[#383e39] dark:text-[#d1d7d2]"
                        >
                          {msg.is_read ? 'Mark unread' : 'Mark read'}
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            handleStatusUpdate(
                              msg,
                              { is_starred: !msg.is_starred },
                              msg.is_starred ? 'Removed star' : 'Starred message',
                            )
                          }
                          className="inline-flex items-center gap-1 rounded-md border border-[#e2ded6] bg-[#faf8f5] px-2 py-1 text-[9px] font-semibold text-[#555a56] hover:bg-[#efece6] dark:border-[#4b534c] dark:bg-[#383e39] dark:text-[#d1d7d2]"
                        >
                          <Icon
                            name="star"
                            size={11}
                            className={msg.is_starred ? 'text-[#d49724] [&_polygon]:fill-[#d49724]' : ''}
                          />
                          {msg.is_starred ? 'Starred' : 'Star'}
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            msg.snoozed_until
                              ? handleStatusUpdate(msg, { clear_snooze: true }, 'Unsnoozed to Inbox')
                              : handleStatusUpdate(
                                  msg,
                                  {
                                    snoozed_until: new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString(),
                                  },
                                  'Snoozed for 24 hours',
                                )
                          }
                          className="inline-flex items-center gap-1 rounded-md border border-[#e2ded6] bg-[#faf8f5] px-2 py-1 text-[9px] font-semibold text-[#555a56] hover:bg-[#efece6] dark:border-[#4b534c] dark:bg-[#383e39] dark:text-[#d1d7d2]"
                        >
                          <Icon name="clock" size={11} /> {msg.snoozed_until ? 'Unsnooze' : 'Snooze 24h'}
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            handleStatusUpdate(
                              msg,
                              { is_archived: !msg.is_archived },
                              msg.is_archived ? 'Restored from archive' : 'Archived message',
                            )
                          }
                          className="inline-flex items-center gap-1 rounded-md border border-[#e2ded6] bg-[#faf8f5] px-2 py-1 text-[9px] font-semibold text-[#555a56] hover:bg-[#efece6] dark:border-[#4b534c] dark:bg-[#383e39] dark:text-[#d1d7d2]"
                        >
                          <Icon name="archive" size={11} /> {msg.is_archived ? 'Unarchive' : 'Archive'}
                        </button>
                        {msg.is_deleted ? (
                          <>
                            <button
                              type="button"
                              onClick={() =>
                                handleStatusUpdate(msg, { is_deleted: false }, 'Restored from Bin')
                              }
                              className="inline-flex items-center gap-1 rounded-md border border-[#d6ded8] bg-[#f4f7f5] px-2 py-1 text-[9px] font-semibold text-[#2f5845] hover:bg-[#e7efe9] dark:border-[#455c4d] dark:bg-[#2d4035] dark:text-[#b8d8c4]"
                            >
                              Restore
                            </button>
                            <button
                              type="button"
                              onClick={() => handlePermanentDelete(msg)}
                              className="inline-flex items-center gap-1 rounded-md border border-[#ecd9d3] bg-[#faf5f3] px-2 py-1 text-[9px] font-semibold text-[#9a4b35] hover:bg-[#f4e4df] dark:border-[#5a423c] dark:bg-[#3b2f2c] dark:text-[#e1a595]"
                            >
                              <Icon name="trash" size={11} /> Delete forever
                            </button>
                          </>
                        ) : (
                          <button
                            type="button"
                            onClick={() =>
                              handleStatusUpdate(
                                msg,
                                { is_deleted: true },
                                'Moved to Bin',
                              )
                            }
                            className="inline-flex items-center gap-1 rounded-md border border-[#ecd9d3] bg-[#faf5f3] px-2 py-1 text-[9px] font-semibold text-[#9a4b35] hover:bg-[#f4e4df] dark:border-[#5a423c] dark:bg-[#3b2f2c] dark:text-[#e1a595]"
                          >
                            <Icon name="trash" size={11} /> Delete
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => setForwardMessageId(forwardMessageId === msg.id ? null : msg.id)}
                          className="inline-flex items-center gap-1 rounded-md border border-[#e2ded6] bg-[#faf8f5] px-2 py-1 text-[9px] font-semibold text-[#555a56] hover:bg-[#efece6] dark:border-[#4b534c] dark:bg-[#383e39] dark:text-[#d1d7d2]"
                        >
                          <Icon name="forward" size={11} /> Forward
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            onOpenCompose({
                              accountId: msg.account_id,
                              threadId: msg.thread_id,
                              replyToMessageId: msg.id,
                              recipientEmail: msg.sender_email,
                              subject: thread.subject.startsWith('Re:') ? thread.subject : `Re: ${thread.subject}`,
                              mode: 'reply',
                            })
                          }
                          className="inline-flex items-center gap-1 rounded-md bg-[#e8f0ea] px-2.5 py-1 text-[9px] font-bold text-[#2f5845] hover:bg-[#dce8df] dark:bg-[#2d4035] dark:text-[#b8d8c4]"
                        >
                          <Icon name="sparkle" size={11} /> Reply with AI
                        </button>
                      </div>
                    </div>

                    {editingPriorityMsgId === msg.id && (
                      <div className="mt-3 flex flex-wrap items-end gap-2 rounded-lg border border-[#d6ded8] bg-[#f4f7f5] p-3 dark:border-[#455c4d] dark:bg-[#2a3830]">
                        <label className="text-[9px] font-bold text-[#355a45] dark:text-[#b8d8c4]">
                          Priority level
                          <select
                            value={priorityChoice}
                            onChange={(e) => setPriorityChoice(e.target.value as PriorityLevel)}
                            className="mt-1 block h-8 rounded-md border border-[#cdd8d1] bg-white px-2 text-[10px] font-semibold text-[#181c19] outline-none dark:border-[#455c4d] dark:bg-[#303632] dark:text-[#edf1ee]"
                          >
                            <option value="CRITICAL">CRITICAL</option>
                            <option value="HIGH">HIGH</option>
                            <option value="MEDIUM">MEDIUM</option>
                            <option value="LOW">LOW</option>
                          </select>
                        </label>
                        <label className="min-w-[200px] flex-1 text-[9px] font-bold text-[#355a45] dark:text-[#b8d8c4]">
                          Feedback for AI (optional)
                          <input
                            value={feedbackText}
                            onChange={(e) => setFeedbackText(e.target.value)}
                            placeholder="e.g. Urgent client blocker or routine newsletter"
                            className="mt-1 h-8 w-full rounded-md border border-[#cdd8d1] bg-white px-2.5 text-[10px] font-normal text-[#181c19] outline-none dark:border-[#455c4d] dark:bg-[#303632] dark:text-[#edf1ee]"
                          />
                        </label>
                        <button
                          type="button"
                          disabled={savingPriority}
                          onClick={() => handleSavePriorityFeedback(msg)}
                          className="h-8 rounded-md bg-[#2f5845] px-3 text-[10px] font-bold text-white disabled:opacity-60"
                        >
                          {savingPriority ? 'Saving...' : 'Save'}
                        </button>
                        <button
                          type="button"
                          onClick={() => setEditingPriorityMsgId(null)}
                          className="h-8 rounded-md border border-[#d6d0c7] bg-white px-2.5 text-[10px] font-semibold text-[#555a56] dark:border-[#4b534c] dark:bg-[#303632] dark:text-[#d1d7d2]"
                        >
                          Cancel
                        </button>
                      </div>
                    )}

                    {forwardMessageId === msg.id && (
                      <div className="mt-3 flex flex-wrap items-end gap-2 rounded-lg border border-[#e2ded6] bg-[#f8f6f2] p-3 dark:border-[#4b534c] dark:bg-[#383e39]">
                        <label className="min-w-[180px] flex-1 text-[9px] font-bold text-[#555b56] dark:text-[#c7cec9]">
                          Forward to
                          <input
                            type="email"
                            value={forwardTo}
                            onChange={(e) => setForwardTo(e.target.value)}
                            placeholder="colleague@company.com"
                            className="mt-1 h-8 w-full rounded border border-[#dcd7cf] bg-white px-2.5 text-[11px] font-normal outline-none dark:border-[#505851] dark:bg-[#303632]"
                          />
                        </label>
                        <label className="min-w-[180px] flex-1 text-[9px] font-bold text-[#555b56] dark:text-[#c7cec9]">
                          Note (optional)
                          <input
                            value={forwardNote}
                            onChange={(e) => setForwardNote(e.target.value)}
                            placeholder="FYI — please review..."
                            className="mt-1 h-8 w-full rounded border border-[#dcd7cf] bg-white px-2.5 text-[11px] font-normal outline-none dark:border-[#505851] dark:bg-[#303632]"
                          />
                        </label>
                        <button
                          type="button"
                          onClick={() => handleForward(msg)}
                          className="h-8 rounded-md bg-[#2f5845] px-3 text-[10px] font-bold text-white"
                        >
                          Send forward
                        </button>
                      </div>
                    )}

                    <pre className="mt-3 whitespace-pre-wrap font-sans text-[12px] leading-relaxed text-[#2b302c] dark:text-[#dce3de]">
                      {msg.body_text}
                    </pre>

                    {msg.attachments.length > 0 && (
                      <div className="mt-3 flex flex-wrap gap-2 border-t border-[#ebe7df] pt-2.5 dark:border-[#454c46]">
                        {msg.attachments.map((att, attIdx) => (
                          <button
                            type="button"
                            key={`${att.filename}-${attIdx}`}
                            onClick={() =>
                              void api
                                .openMessageAttachment(msg.id, attIdx, att.filename, false)
                                .catch((err) =>
                                  onNotify(err instanceof Error ? err.message : 'Could not open attachment'),
                                )
                            }
                            title="Open / download attachment"
                            className="flex items-center gap-2 rounded-lg border border-[#e3ded6] bg-[#f8f6f2] px-2.5 py-1.5 text-left text-[10px] transition hover:border-[#9eb4a7] hover:bg-[#eef4f0] dark:border-[#4b534c] dark:bg-[#383e39] dark:hover:bg-[#304039]"
                          >
                            <Icon name="paperclip" size={12} className="text-[#4c6958]" />
                            <div>
                              <strong className="block text-[10px]">{att.filename}</strong>
                              <span className="text-[8px] text-[#777a74]">
                                {Math.round(att.size_bytes / 1024)} KB · Open
                              </span>
                            </div>
                          </button>
                        ))}
                      </div>
                    )}

                    {msg.ai_analysis && (
                      <div className="mt-3 rounded-lg bg-[#f4f2ed] p-3 text-[10px] dark:bg-[#383e39]">
                        <div className="flex flex-wrap items-center justify-between gap-2 text-[9px] text-[#6d716c] dark:text-[#aeb6b0]">
                          <span>
                            Intent: <strong className="text-[#181c19] dark:text-white">{formatIntent(msg.ai_analysis.intent)}</strong>
                          </span>
                          <span className="font-semibold text-[#2f5845] dark:text-[#8fbaa0]">
                            Score: {msg.ai_analysis.total_score}/100
                          </span>
                        </div>
                        <div className="mt-2 flex flex-wrap gap-1.5 text-[8px] text-[#555a56] dark:text-[#c7cec9]">
                          <span className="rounded bg-white/75 px-1.5 py-0.5 dark:bg-black/20">
                            Urgency {msg.ai_analysis.score_breakdown.urgency}/25
                          </span>
                          <span className="rounded bg-white/75 px-1.5 py-0.5 dark:bg-black/20">
                            Importance {msg.ai_analysis.score_breakdown.importance}/20
                          </span>
                          <span className="rounded bg-white/75 px-1.5 py-0.5 dark:bg-black/20">
                            Sender {msg.ai_analysis.score_breakdown.sender_relevance}/15
                          </span>
                          <span className="rounded bg-white/75 px-1.5 py-0.5 dark:bg-black/20">
                            Action {msg.ai_analysis.score_breakdown.action_required}/15
                          </span>
                          <span className="rounded bg-white/75 px-1.5 py-0.5 dark:bg-black/20">
                            Deadline {msg.ai_analysis.score_breakdown.deadline_proximity}/15
                          </span>
                          <span className="rounded bg-white/75 px-1.5 py-0.5 dark:bg-black/20">
                            Thread {msg.ai_analysis.score_breakdown.thread_context}/10
                          </span>
                        </div>
                        {msg.ai_analysis.why_it_matters.length > 0 && (
                          <ul className="mt-2 space-y-1 border-t border-[#e0dcd4] pt-2 text-[10px] text-[#555a56] dark:border-[#4b534c] dark:text-[#c7cec9]">
                            {msg.ai_analysis.why_it_matters.map((reason, idx) => (
                              <li key={idx} className="flex items-start gap-1.5">
                                <span className="mt-1 h-1 w-1 shrink-0 rounded-full bg-[#395646] dark:bg-[#8fbaa0]" />
                                <span>{reason}</span>
                              </li>
                            ))}
                          </ul>
                        )}
                        {msg.ai_analysis.user_feedback && (
                          <div className="mt-2 rounded-md border border-[#d6ded8] bg-[#eef4ef] px-2.5 py-1.5 text-[9px] text-[#2f5845] dark:border-[#455c4d] dark:bg-[#2d4035] dark:text-[#b8d8c4]">
                            <strong>Your feedback:</strong> {msg.ai_analysis.user_feedback}
                          </div>
                        )}
                        {msg.ai_analysis.uncertainty_flag && (
                          <div className="mt-2 rounded-md border border-[#ebd7b8] bg-[#fdf6ea] px-2.5 py-1.5 text-[9px] text-[#8b5d19] dark:border-[#5e4d32] dark:bg-[#3c3425] dark:text-[#ecd09c]">
                            <strong>Needs review:</strong> {msg.ai_analysis.uncertainty_flag}
                          </div>
                        )}
                        {msg.ai_analysis.actions.length > 0 && (
                          <div className="mt-2 space-y-1.5 border-t border-[#e0dcd4] pt-2 dark:border-[#4b534c]">
                            {msg.ai_analysis.actions.map((act, idx) => (
                              <div key={idx} className="flex items-center justify-between gap-2">
                                <div className="flex items-center gap-2">
                                  <button
                                    type="button"
                                    onClick={() =>
                                      handleActionStatus(
                                        msg.id,
                                        idx,
                                        act.status === 'completed' ? 'to_do' : 'completed',
                                      )
                                    }
                                    className={`grid h-5 w-5 place-items-center rounded-full border ${
                                      act.status === 'completed'
                                        ? 'border-[#52755f] bg-[#52755f] text-white'
                                        : 'border-[#c8c3ba] text-transparent hover:border-[#52755f]'
                                    }`}
                                  >
                                    <Icon name="check" size={12} />
                                  </button>
                                  <span className={act.status === 'completed' ? 'line-through opacity-60' : ''}>
                                    {act.task}
                                  </span>
                                </div>
                                {act.deadline_text && (
                                  <span className="shrink-0 rounded bg-[#e8f0ea] px-1.5 py-0.5 text-[8px] font-semibold text-[#2f5845] dark:bg-[#2d4035] dark:text-[#b8d8c4]">
                                    {act.deadline_text}
                                  </span>
                                )}
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    )}
                  </article>
                ))}
              </div>
            </>
          )}
        </div>

        <footer className="flex items-center justify-between border-t border-[#ded9d1] bg-[#f6f3ee] px-5 py-3 dark:border-[#4a514b] dark:bg-[#383e39]">
          <div className="flex items-center gap-2">
            {lastMessage && (
              <>
                <button
                  type="button"
                  onClick={() =>
                    onOpenCompose({
                      accountId: lastMessage.account_id,
                      threadId: lastMessage.thread_id,
                      replyToMessageId: lastMessage.id,
                      recipientEmail: lastMessage.sender_email,
                      subject: thread?.subject.startsWith('Re:') ? thread.subject : `Re: ${thread?.subject ?? ''}`,
                      mode: 'reply',
                    })
                  }
                  className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-[#2f5845] px-3 text-[10px] font-bold text-white hover:bg-[#234334] dark:bg-[#3d6d54]"
                >
                  <Icon name="sparkle" size={13} /> Draft AI Reply
                </button>
                <button
                  type="button"
                  onClick={() =>
                    onOpenCompose({
                      accountId: lastMessage.account_id,
                      threadId: lastMessage.thread_id,
                      recipientEmail: lastMessage.sender_email,
                      subject: `Follow-up: ${thread?.subject ?? ''}`,
                      mode: 'followup',
                    })
                  }
                  className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[#d6d0c7] bg-[#fcfbf9] px-3 text-[10px] font-bold text-[#2f5845] hover:bg-[#efece6] dark:border-[#505851] dark:bg-[#303632] dark:text-[#b8d8c4]"
                >
                  Draft Follow-up
                </button>
              </>
            )}
          </div>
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
