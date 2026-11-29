import { useEffect, useState } from 'react'
import { api } from '../api/client'
import type { EmailAnalysisResult, EmailListItem, PriorityLevel } from '../types/api'
import { formatIntent, formatRelativeTime, getInitials, priorityBadgeClasses } from '../utils/format'
import { Icon } from './Icons'

export function EmailCard({
  email,
  onOpenThread,
  onReply,
  onUpdated,
  onNotify,
  defaultExpanded = false,
}: {
  email: EmailListItem
  onOpenThread: (threadId: string) => void
  onReply: (email: EmailListItem) => void
  onUpdated: () => void
  onNotify: (msg: string) => void
  defaultExpanded?: boolean
}) {
  const [open, setOpen] = useState(defaultExpanded)
  const [analysis, setAnalysis] = useState<EmailAnalysisResult | null>(null)
  const [loadingAnalysis, setLoadingAnalysis] = useState(false)
  const [analysisError, setAnalysisError] = useState<string | null>(null)
  const [overriding, setOverriding] = useState(false)
  const [pendingPriority, setPendingPriority] = useState<PriorityLevel | null>(null)
  const [feedbackDraft, setFeedbackDraft] = useState('')

  useEffect(() => {
    setAnalysis(null)
    setAnalysisError(null)
  }, [email.id, email.priority_level, email.total_score, email.ai_summary_short])

  useEffect(() => {
    if (!open || analysis || loadingAnalysis) return
    let active = true
    setLoadingAnalysis(true)
    setAnalysisError(null)
    api
      .analyzeEmail(email.id, false)
      .then((res) => {
        if (!active) return
        setAnalysis(res)
        if (!email.priority_level) {
          onUpdated()
        }
      })
      .catch((err) => {
        if (!active) return
        setAnalysisError(err instanceof Error ? err.message : 'Detailed breakdown unavailable')
      })
      .finally(() => {
        if (active) setLoadingAnalysis(false)
      })
    return () => {
      active = false
    }
  }, [open, email.id, email.priority_level, analysis, loadingAnalysis, onUpdated])

  const toggleWhy = () => {
    setOpen((prev) => !prev)
  }

  const handlePrioritySelect = (priority: PriorityLevel) => {
    setPendingPriority(priority)
    setFeedbackDraft(analysis?.user_feedback ?? '')
  }

  const handlePrioritySave = async (priority: PriorityLevel, customFeedback?: string) => {
    setOverriding(true)
    try {
      const updated = await api.overrideEmailPriority(email.id, {
        priority_level: priority,
        user_feedback: customFeedback?.trim() || `Adjusted to ${priority} from UI`,
      })
      setAnalysis(updated)
      setPendingPriority(null)
      onNotify(`Priority updated to ${priority}`)
      onUpdated()
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to update priority')
    } finally {
      setOverriding(false)
    }
  }

  const rawPriority = analysis?.priority_level ?? email.priority_level
  const displayScore = analysis?.total_score ?? email.total_score
  const priority = rawPriority ?? 'MEDIUM'

  return (
    <article className="rounded-[12px] border border-[#e5e0d8] bg-[#fcfbf9] p-[14px_15px_13px] transition hover:border-[#cfd6d0] dark:border-[#454c46] dark:bg-[#303632] dark:hover:border-[#5b665d]">
      <div className="flex flex-wrap items-center gap-2">
        <div className="grid h-7 w-7 shrink-0 place-items-center rounded-[8px] bg-[#e9e5de] text-[9px] font-bold text-[#565a55] dark:bg-[#3b423c] dark:text-[#d5dcd7]">
          {getInitials(email.sender_name)}
        </div>
        <div className="flex min-w-[110px] flex-col">
          <div className="flex items-center gap-1.5">
            <strong className="text-[11px] font-semibold text-[#181c19] dark:text-[#edf1ee]">
              {email.sender_name}
            </strong>
            {!email.is_read && (
              <span className="h-1.5 w-1.5 rounded-full bg-[#2f5845] dark:bg-[#8fbaa0]" title="Unread" />
            )}
          </div>
          <span className="text-[9px] text-[#8d8a84] dark:text-[#9ca59e]">
            {email.provider === 'gmail' ? 'Google Workspace' : email.provider === 'outlook' ? 'Microsoft 365' : email.provider} · {email.account_email}
          </span>
        </div>

        {rawPriority ? (
          <span className={`rounded-[5px] px-1.5 py-0.5 text-[8px] font-extrabold tracking-wide ${priorityBadgeClasses(rawPriority)}`}>
            {rawPriority}{displayScore !== null && displayScore !== undefined ? ` · ${displayScore}` : ''}
          </span>
        ) : (
          <span className="rounded-[5px] border border-[#e3ded6] bg-[#f4f2ed] px-1.5 py-0.5 text-[8px] font-bold tracking-wide text-[#777a74] dark:border-[#4b534c] dark:bg-[#383e39] dark:text-[#aeb6b0]">
            UNANALYZED
          </span>
        )}
        {analysis?.is_user_overridden && (
          <span className="rounded-[5px] border border-[#d6ded8] bg-[#eef4ef] px-1.5 py-0.5 text-[8px] font-bold text-[#2f5845] dark:border-[#455c4d] dark:bg-[#2d4035] dark:text-[#b8d8c4]">
            Overridden
          </span>
        )}

        <span className="rounded-[5px] border border-[#e3ded6] bg-[#f8f6f2] px-1.5 py-0.5 text-[9px] text-[#6e716d] dark:border-[#4b534c] dark:bg-[#383e39] dark:text-[#c7cec9]">
          {email.recipient_role}
        </span>

        {email.has_attachments && (
          <span className="inline-flex items-center gap-1 rounded-[5px] border border-[#e3ded6] bg-[#f8f6f2] px-1.5 py-0.5 text-[9px] text-[#6e716d] dark:border-[#4b534c] dark:bg-[#383e39] dark:text-[#c7cec9]">
            <Icon name="paperclip" size={10} /> {email.attachment_count}
          </span>
        )}

        <time className="ml-auto text-[9px] text-[#8b8a84] dark:text-[#9ca59e]">
          {formatRelativeTime(email.received_at)}
        </time>
      </div>

      <button
        type="button"
        onClick={() => onOpenThread(email.thread_id)}
        className="mt-2.5 block w-full text-left font-serif text-[16px] font-semibold leading-snug text-[#181c19] hover:text-[#2f5845] dark:text-[#edf1ee] dark:hover:text-[#9ec5ad]"
      >
        {email.subject}
      </button>

      <p className="mt-1 mb-2.5 flex items-start gap-1.5 text-[11px] leading-relaxed text-[#656a65] dark:text-[#b2bbb4]">
        <Icon name="sparkle" size={13} className="mt-0.5 shrink-0 text-[#63806f] dark:text-[#8fbaa0]" />
        <span>{email.ai_summary_short || email.snippet}</span>
      </p>

      <div className="flex flex-wrap items-center justify-between gap-2">
        <button
          type="button"
          onClick={toggleWhy}
          aria-expanded={open}
          className="inline-flex items-center gap-1 text-[10px] font-bold text-[#395646] hover:underline dark:text-[#8fbaa0]"
        >
          Why this email matters
          <span className={`transition-transform ${open ? 'rotate-180' : ''}`}>
            <Icon name="chevron" size={13} />
          </span>
        </button>

        <div className="flex items-center gap-2">
          <select
            aria-label="Override priority"
            disabled={overriding}
            value={pendingPriority ?? priority}
            onChange={(e) => handlePrioritySelect(e.target.value as PriorityLevel)}
            className="h-6 rounded-md border border-[#e3ded6] bg-[#f8f6f2] px-1.5 text-[9px] font-medium text-[#565c57] outline-none dark:border-[#4b534c] dark:bg-[#383e39] dark:text-[#d1d7d2]"
          >
            <option value="CRITICAL">CRITICAL</option>
            <option value="HIGH">HIGH</option>
            <option value="MEDIUM">MEDIUM</option>
            <option value="LOW">LOW</option>
          </select>
          <button
            type="button"
            onClick={() => onReply(email)}
            className="inline-flex items-center gap-1 rounded-md bg-[#e8f0ea] px-2 py-1 text-[9px] font-bold text-[#2f5845] hover:bg-[#dce8df] dark:bg-[#2d4035] dark:text-[#b8d8c4]"
          >
            <Icon name="sparkle" size={11} /> AI Reply
          </button>
          <button
            type="button"
            onClick={() => onOpenThread(email.thread_id)}
            className="inline-flex items-center gap-1 text-[10px] font-bold text-[#2f5845] hover:underline dark:text-[#8fbaa0]"
          >
            Open thread <Icon name="arrow" size={11} />
          </button>
        </div>
      </div>

      {pendingPriority && (
        <div className="mt-2.5 flex flex-wrap items-center gap-2 rounded-[8px] border border-[#d6ded8] bg-[#f4f7f5] p-2.5 dark:border-[#455c4d] dark:bg-[#2a3830]">
          <span className="text-[9px] font-bold text-[#2f5845] dark:text-[#b8d8c4]">
            Set to {pendingPriority}:
          </span>
          <input
            value={feedbackDraft}
            onChange={(e) => setFeedbackDraft(e.target.value)}
            placeholder="Why? (optional feedback for AI)"
            className="h-7 min-w-[180px] flex-1 rounded-md border border-[#cdd8d1] bg-white px-2 text-[10px] text-[#181c19] outline-none dark:border-[#455c4d] dark:bg-[#303632] dark:text-[#edf1ee]"
          />
          <button
            type="button"
            disabled={overriding}
            onClick={() => handlePrioritySave(pendingPriority, feedbackDraft)}
            className="h-7 rounded-md bg-[#2f5845] px-2.5 text-[9px] font-bold text-white disabled:opacity-60"
          >
            {overriding ? 'Saving...' : 'Save'}
          </button>
          <button
            type="button"
            onClick={() => setPendingPriority(null)}
            className="h-7 rounded-md border border-[#d6d0c7] bg-white px-2 text-[9px] font-semibold text-[#555a56] dark:border-[#4b534c] dark:bg-[#303632] dark:text-[#d1d7d2]"
          >
            Cancel
          </button>
        </div>
      )}

      {open && (
        <div className="mt-3 rounded-[8px] bg-[#f4f2ed] p-3 dark:bg-[#383e39]">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div className="sm:border-r sm:border-[#e0dcd4] sm:pr-3 dark:sm:border-[#4b534c]">
              <span className="block text-[8px] font-bold uppercase tracking-wider text-[#96938c]">
                Detected intent
              </span>
              <strong className="mt-1 block text-[11px] font-semibold text-[#181c19] dark:text-[#edf1ee]">
                {formatIntent(analysis?.intent ?? email.intent)}
              </strong>
            </div>
            <div className="sm:border-r sm:border-[#e0dcd4] sm:pr-3 dark:sm:border-[#4b534c]">
              <span className="block text-[8px] font-bold uppercase tracking-wider text-[#96938c]">
                Required action
              </span>
              <strong className="mt-1 block text-[11px] font-semibold text-[#181c19] dark:text-[#edf1ee]">
                {analysis?.actions?.[0]?.task || (email.requires_reply ? 'Reply requested' : email.has_action ? 'Action item extracted' : 'Review & acknowledge')}
              </strong>
            </div>
            <div>
              <span className="block text-[8px] font-bold uppercase tracking-wider text-[#96938c]">
                Extracted deadline
              </span>
              <strong className="mt-1 block text-[11px] font-semibold text-[#181c19] dark:text-[#edf1ee]">
                {analysis?.actions?.[0]?.deadline_text || email.deadline_text || 'No explicit deadline'}
              </strong>
            </div>
          </div>

          {loadingAnalysis && (
            <p className="mt-2.5 text-[10px] text-[#777a74] dark:text-[#9ca59e]">
              Loading deep AI signals...
            </p>
          )}

          {analysisError && !analysis && (
            <p className="mt-2 text-[10px] text-[#9a4b35] dark:text-[#e1a595]">
              {analysisError}
            </p>
          )}

          {analysis && (
            <div className="mt-2.5 flex flex-wrap gap-1.5 border-t border-[#e0dcd4] pt-2 text-[8px] text-[#555a56] dark:border-[#4b534c] dark:text-[#c7cec9]">
              <span className="rounded bg-white/75 px-1.5 py-0.5 dark:bg-black/20">
                Urgency {analysis.score_breakdown.urgency}/25
              </span>
              <span className="rounded bg-white/75 px-1.5 py-0.5 dark:bg-black/20">
                Importance {analysis.score_breakdown.importance}/20
              </span>
              <span className="rounded bg-white/75 px-1.5 py-0.5 dark:bg-black/20">
                Sender {analysis.score_breakdown.sender_relevance}/15
              </span>
              <span className="rounded bg-white/75 px-1.5 py-0.5 dark:bg-black/20">
                Action {analysis.score_breakdown.action_required}/15
              </span>
              <span className="rounded bg-white/75 px-1.5 py-0.5 dark:bg-black/20">
                Deadline {analysis.score_breakdown.deadline_proximity}/15
              </span>
              <span className="rounded bg-white/75 px-1.5 py-0.5 dark:bg-black/20">
                Thread {analysis.score_breakdown.thread_context}/10
              </span>
            </div>
          )}

          {analysis && analysis.why_it_matters.length > 0 && (
            <ul className="mt-2.5 space-y-1 border-t border-[#e0dcd4] pt-2.5 text-[10px] text-[#555a56] dark:border-[#4b534c] dark:text-[#c7cec9]">
              {analysis.why_it_matters.map((reason, idx) => (
                <li key={idx} className="flex items-start gap-1.5">
                  <span className="mt-1 h-1 w-1 shrink-0 rounded-full bg-[#395646] dark:bg-[#8fbaa0]" />
                  <span>{reason}</span>
                </li>
              ))}
            </ul>
          )}

          {analysis?.user_feedback && (
            <p className="mt-2 rounded bg-[#eef4ef] px-2 py-1 text-[9px] text-[#2f5845] dark:bg-[#2d4035] dark:text-[#b8d8c4]">
              <strong>Your feedback:</strong> {analysis.user_feedback}
            </p>
          )}
        </div>
      )}
    </article>
  )
}
