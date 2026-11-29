import { useEffect, useState, type CSSProperties } from 'react'
import { api } from '../api/client'
import { Icon } from '../components/Icons'
import { PageHeader } from '../components/PageHeader'
import type { RecordsDrawerConfig } from '../components/RecordsDrawer'
import { Toggle } from '../components/Toggle'
import type { AccountOut, EmailListItem, GreenMailResponse } from '../types/api'

export function GreenMailPage({
  activeAccount,
  accountsCount,
  greenmail,
  emails,
  refreshKey = 0,
  onOpenRecords,
  onRefresh,
  onNotify,
}: {
  activeAccount: AccountOut | null
  accountsCount: number
  greenmail: GreenMailResponse | null
  emails: EmailListItem[]
  refreshKey?: number
  onOpenRecords: (config: RecordsDrawerConfig) => void
  onRefresh: () => void
  onNotify: (msg: string) => void
}) {
  const [archiveNewsletters, setArchiveNewsletters] = useState(true)
  const [archiveLowPriority, setArchiveLowPriority] = useState(true)
  const [archiveSpam, setArchiveSpam] = useState(true)
  const [cleaning, setCleaning] = useState(false)
  const [spamEmails, setSpamEmails] = useState<EmailListItem[]>([])
  const [allWorkspaceEmails, setAllWorkspaceEmails] = useState<EmailListItem[]>([])

  useEffect(() => {
    let active = true
    Promise.all([
      api.listEmails({
        account_id: activeAccount?.id ?? undefined,
        folder: 'spam',
        sort_by: 'recent',
        limit: 200,
      }),
      api.listEmails({
        account_id: activeAccount?.id ?? undefined,
        folder: 'all',
        sort_by: 'recent',
        limit: 200,
      }),
    ])
      .then(([spamList, allList]) => {
        if (!active) return
        const spamIdSet = new Set(greenmail?.spam_message_ids ?? [])
        setSpamEmails(
          spamIdSet.size > 0
            ? spamList.filter((e) => spamIdSet.has(e.id) || !e.is_archived)
            : spamList.filter((e) => !e.is_archived),
        )
        setAllWorkspaceEmails(allList)
      })
      .catch(() => {
        if (!active) return
        setSpamEmails([])
        setAllWorkspaceEmails([])
      })
    return () => {
      active = false
    }
  }, [activeAccount?.id, greenmail?.spam_count, greenmail?.spam_message_ids, refreshKey])

  const score = greenmail?.green_habits_score ?? 0
  const duplicates = greenmail?.duplicate_notifications_count ?? 0
  const newsletters = greenmail?.newsletter_clutter_count ?? 0
  const attachments = greenmail?.large_attachments_count ?? 0
  const spam = greenmail?.spam_count ?? 0

  const inspectSource = allWorkspaceEmails.length > 0 ? allWorkspaceEmails : emails
  const largeAttachmentIds = new Set(greenmail?.large_attachment_message_ids ?? [])
  const attachmentEmails = inspectSource.filter((e) => largeAttachmentIds.has(e.id))
  const newsletterEmails = inspectSource.filter(
    (e) =>
      !e.is_archived &&
      !e.is_spam &&
      (e.intent === 'fyi_newsletter' || e.priority_level === 'LOW' || e.gmail_category === 'promotions'),
  )

  const runCleanup = async (opts: { archive_newsletters: boolean; archive_low_priority: boolean; archive_spam: boolean }) => {
    if (!opts.archive_newsletters && !opts.archive_low_priority && !opts.archive_spam) {
      onNotify('Enable at least one cleanup category toggle first')
      return
    }
    setCleaning(true)
    try {
      const res = await api.runGreenMailCleanup({
        ...opts,
        account_id: activeAccount?.id ?? undefined,
      })
      onNotify(`GreenMail archived ${res.archived_count} clutter item${res.archived_count === 1 ? '' : 's'}`)
      onRefresh()
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Cleanup failed')
    } finally {
      setCleaning(false)
    }
  }

  return (
    <>
      <PageHeader page="GreenMail" activeAccount={activeAccount} accountsCount={accountsCount} />

      <section className="relative flex min-h-[265px] flex-col items-center justify-between gap-8 overflow-hidden rounded-[14px] bg-[#2f5845] px-9 py-8 text-white md:flex-row dark:bg-[#294c3a]">
        <div className="relative z-1 max-w-[610px]">
          <span className="text-[8px] font-bold tracking-[1.1px] text-[#b5cabd]">
            GREENMAIL · A LIGHTER DIGITAL FOOTPRINT
          </span>
          <h2 className="mt-3 mb-3 font-serif text-[clamp(34px,4vw,50px)] font-medium leading-[0.96] tracking-[-1.4px]">
            Less clutter.
            <br />
            More intentional communication.
          </h2>
          <p className="max-w-[570px] text-[11px] leading-[1.6] text-[#c9d7cf]">
            GreenMail identifies repeated noise, separates likely spam, batches routine newsletters, and highlights heavy
            attachments. {greenmail?.disclaimer}
          </p>
          <button
            type="button"
            disabled={cleaning}
            onClick={() =>
              runCleanup({
                archive_newsletters: archiveNewsletters,
                archive_low_priority: archiveLowPriority,
                archive_spam: archiveSpam,
              })
            }
            className="mt-4 flex h-9 items-center gap-1.5 rounded-lg bg-[#fcfbf9] px-3.5 text-[10px] font-bold text-[#2f5845] hover:bg-white disabled:opacity-60"
          >
            {cleaning ? 'Cleaning...' : 'Run clutter cleanup'} <Icon name="arrow" size={14} />
          </button>
        </div>

        {/* Normal matte sage circular progress ring (no neon glow or neon gradient) */}
        <div className="relative z-1 flex w-[220px] shrink-0 flex-col items-center">
          <span className="text-[8px] font-bold tracking-[1px] text-[#bad0c2]">GREEN HABITS SCORE</span>
          <div
            className="relative my-2 h-[174px] w-[174px]"
            style={{ '--score-offset': 100 - score } as CSSProperties}
          >
            <svg viewBox="0 0 120 120" aria-label={`${score} out of 100`} className="block h-full w-full -rotate-90">
              <circle
                cx="60"
                cy="60"
                r="50"
                pathLength={100}
                fill="none"
                stroke="rgba(255,255,255,0.16)"
                strokeWidth="9"
              />
              <circle
                cx="60"
                cy="60"
                r="50"
                pathLength={100}
                fill="none"
                stroke="#b4cec0"
                strokeWidth="9"
                strokeLinecap="round"
                className="score-ring-animate"
              />
            </svg>
            <div className="absolute inset-0 flex items-center justify-center">
              <strong className="font-serif text-[52px] font-medium leading-none text-white">{score}</strong>
              <small className="ml-1 translate-y-3 font-serif text-[13px] font-medium text-[#d3dfd7]">/100</small>
            </div>
          </div>
          <p className="text-[9px] text-[#bacbc1]">
            {greenmail?.archived_count ?? 0} of {greenmail?.total_messages ?? 0} messages archived
          </p>
        </div>
      </section>

      <section className="mt-3.5 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <button
          type="button"
          onClick={() =>
            onOpenRecords({
              kind: 'emails',
              title: 'Routine & newsletter clutter',
              category: 'Newsletter',
              items: newsletterEmails,
            })
          }
          className="relative min-h-[112px] rounded-[11px] border border-[#e0ded6] bg-[#fcfbf9] p-4 text-left hover:border-[#9fb7a8] hover:bg-[#f4f8f5] dark:border-[#454c46] dark:bg-[#303632]"
        >
          <span className="text-[7px] font-bold tracking-[0.8px] text-[#7e817b]">NEWSLETTER &amp; DUPLICATE CLUTTER</span>
          <strong className="mt-2.5 mb-1.5 block font-serif text-[30px] font-medium leading-none">
            {duplicates + newsletters}
          </strong>
          <p className="text-[9px] text-[#82837e]">Routine or repeated items</p>
          <i className="mt-2 flex items-center gap-1 text-[8px] not-italic text-[#476853] dark:text-[#8fbaa0]">
            Review <Icon name="arrow" size={11} />
          </i>
        </button>

        <button
          type="button"
          onClick={() =>
            onOpenRecords({
              kind: 'emails',
              title: 'Heavy attachment messages',
              category: 'Attachments',
              items: attachmentEmails,
            })
          }
          className="relative min-h-[112px] rounded-[11px] border border-[#e0ded6] bg-[#fcfbf9] p-4 text-left hover:border-[#9fb7a8] hover:bg-[#f4f8f5] dark:border-[#454c46] dark:bg-[#303632]"
        >
          <span className="text-[7px] font-bold tracking-[0.8px] text-[#7e817b]">HEAVY ATTACHMENTS</span>
          <strong className="mt-2.5 mb-1.5 block font-serif text-[30px] font-medium leading-none">{attachments}</strong>
          <p className="text-[9px] text-[#82837e]">Messages with large files</p>
          <i className="mt-2 flex items-center gap-1 text-[8px] not-italic text-[#476853] dark:text-[#8fbaa0]">
            Inspect <Icon name="arrow" size={11} />
          </i>
        </button>

        <article className="min-h-[112px] rounded-[11px] border border-[#e0ded6] bg-[#fcfbf9] p-4 dark:border-[#454c46] dark:bg-[#303632]">
          <span className="text-[7px] font-bold tracking-[0.8px] text-[#7e817b]">CLEANUP PROGRESS</span>
          <strong className="mt-2.5 mb-1.5 block font-serif text-[30px] font-medium leading-none">
            {greenmail?.cleanup_review_percent ?? 0}%
          </strong>
          <p className="text-[9px] text-[#82837e]">Clutter review completion</p>
        </article>

        <article className="min-h-[112px] rounded-[11px] border border-[#d5e1d8] bg-[#e7efe9] p-4 dark:border-[#455c4d] dark:bg-[#2e3d34]">
          <span className="text-[7px] font-bold tracking-[0.8px] text-[#60806c] dark:text-[#a8cbb6]">
            GREEN HABITS SCORE
          </span>
          <strong className="mt-2.5 mb-1.5 block font-serif text-[30px] font-medium leading-none">
            {score}
            <small className="text-[12px] text-[#7d817c]">/100</small>
          </strong>
          <p className="text-[9px] text-[#6d7a72] dark:text-[#b2c7ba]">Clean and intentional habits</p>
        </article>
      </section>

      <div className="mt-7 mb-3 flex flex-wrap items-end justify-between gap-2">
        <div>
          <span className="text-[8px] font-bold tracking-[1.1px] text-[#60806c]">4 CORE ACTIONS</span>
          <h2 className="mt-1 font-serif text-[27px] font-medium leading-none">How GreenMail works</h2>
        </div>
        <p className="max-w-[355px] text-right text-[9px] leading-relaxed text-[#777b76]">
          You decide what gets archived. GreenMail never deletes or sends anything without your action.
        </p>
      </div>

      <section className="grid grid-cols-1 gap-3.5 md:grid-cols-2">
        <article className="flex min-h-[260px] flex-col items-start rounded-[12px] border border-[#e3ded6] bg-[#fcfbf9] p-5 dark:border-[#454c46] dark:bg-[#303632]">
          <div className="mb-5 flex w-full items-center justify-between">
            <span className="grid h-9 w-9 place-items-center rounded-[10px] bg-[#e2ece5] text-[#41634f] dark:bg-[#304039] dark:text-[#b9cec0]">
              <Icon name="search" size={17} />
            </span>
            <Toggle enabled={archiveLowPriority} onClick={() => setArchiveLowPriority(!archiveLowPriority)} />
          </div>
          <span className="text-[7px] font-bold tracking-[0.9px] text-[#6a8373]">DUPLICATE &amp; LOW PRIORITY</span>
          <h3 className="mt-1.5 mb-2 font-serif text-[21px] font-medium leading-none">Archive low-priority noise</h3>
          <p className="text-[10px] leading-[1.55] text-[#707570] dark:text-[#aeb6b0]">
            Detects repeated notifications and low-priority messages so they stay out of your primary view.
          </p>
          <div className="mt-auto flex items-baseline gap-1.5 pt-4">
            <strong className="font-serif text-[22px] font-medium text-[#345944] dark:text-[#8fbaa0]">{duplicates}</strong>
            <span className="text-[9px] text-[#858781]">duplicate items detected</span>
          </div>
          <button
            type="button"
            disabled={cleaning}
            onClick={() => runCleanup({ archive_newsletters: false, archive_low_priority: true, archive_spam: false })}
            className="mt-3 flex items-center gap-1 text-[10px] font-bold text-[#365c46] hover:underline dark:text-[#8fbaa0]"
          >
            Archive low priority <Icon name="arrow" size={12} />
          </button>
        </article>

        <article className="flex min-h-[260px] flex-col items-start rounded-[12px] border border-[#e3ded6] bg-[#fcfbf9] p-5 dark:border-[#454c46] dark:bg-[#303632]">
          <div className="mb-5 flex w-full items-center justify-between">
            <span className="grid h-9 w-9 place-items-center rounded-[10px] bg-[#e2ece5] text-[#41634f] dark:bg-[#304039] dark:text-[#b9cec0]">
              <Icon name="inbox" size={17} />
            </span>
            <Toggle enabled={archiveNewsletters} onClick={() => setArchiveNewsletters(!archiveNewsletters)} />
          </div>
          <span className="text-[7px] font-bold tracking-[0.9px] text-[#6a8373]">ROUTINE UPDATES</span>
          <h3 className="mt-1.5 mb-2 font-serif text-[21px] font-medium leading-none">Batch newsletters</h3>
          <p className="text-[10px] leading-[1.55] text-[#707570] dark:text-[#aeb6b0]">
            Review or archive FYI newsletters together instead of letting them interrupt deep work.
          </p>
          <div className="mt-auto flex items-baseline gap-1.5 pt-4">
            <strong className="font-serif text-[22px] font-medium text-[#345944] dark:text-[#8fbaa0]">{newsletters}</strong>
            <span className="text-[9px] text-[#858781]">newsletter clutter items</span>
          </div>
          <div className="mt-3 flex w-full items-center justify-between">
            <button
              type="button"
              onClick={() =>
                onOpenRecords({
                  kind: 'emails',
                  title: 'Newsletter clutter',
                  category: 'Newsletters',
                  items: newsletterEmails,
                })
              }
              className="text-[10px] font-semibold text-[#717771] hover:underline dark:text-[#aeb6b0]"
            >
              Preview items
            </button>
            <button
              type="button"
              disabled={cleaning}
              onClick={() => runCleanup({ archive_newsletters: true, archive_low_priority: false, archive_spam: false })}
              className="flex items-center gap-1 text-[10px] font-bold text-[#365c46] hover:underline dark:text-[#8fbaa0]"
            >
              Archive newsletters <Icon name="arrow" size={12} />
            </button>
          </div>
        </article>

        <article className="flex min-h-[260px] flex-col items-start rounded-[12px] border border-[#e3ded6] bg-[#fcfbf9] p-5 dark:border-[#454c46] dark:bg-[#303632]">
          <div className="mb-5 flex w-full items-center justify-between">
            <span className="grid h-9 w-9 place-items-center rounded-[10px] bg-[#e2ece5] text-[#41634f] dark:bg-[#304039] dark:text-[#b9cec0]">
              <Icon name="paperclip" size={17} />
            </span>
          </div>
          <span className="text-[7px] font-bold tracking-[0.9px] text-[#6a8373]">ATTACHMENT-AWARE</span>
          <h3 className="mt-1.5 mb-2 font-serif text-[21px] font-medium leading-none">Inspect heavy attachments</h3>
          <p className="text-[10px] leading-[1.55] text-[#707570] dark:text-[#aeb6b0]">
            Large attachments flagged across your workspace so you can replace bulky files with cloud links.
          </p>
          <div className="mt-auto flex items-baseline gap-1.5 pt-4">
            <strong className="font-serif text-[22px] font-medium text-[#345944] dark:text-[#8fbaa0]">{attachments}</strong>
            <span className="text-[9px] text-[#858781]">heavy files found</span>
          </div>
          <button
            type="button"
            onClick={() =>
              onOpenRecords({
                kind: 'emails',
                title: 'Heavy attachment messages',
                category: 'Attachments',
                items: attachmentEmails,
              })
            }
            className="mt-3 flex items-center gap-1 text-[10px] font-bold text-[#365c46] hover:underline dark:text-[#8fbaa0]"
          >
            Review attachments <Icon name="arrow" size={12} />
          </button>
        </article>

        <article className="flex min-h-[260px] flex-col items-start rounded-[12px] border border-[#e3ded6] bg-[#fcfbf9] p-5 dark:border-[#454c46] dark:bg-[#303632]">
          <div className="mb-5 flex w-full items-center justify-between">
            <span className="grid h-9 w-9 place-items-center rounded-[10px] bg-[#f7e5de] text-[#b95737] dark:bg-[#513127] dark:text-[#f2ad95]">
              <Icon name="flag" size={17} />
            </span>
            <Toggle enabled={archiveSpam} onClick={() => setArchiveSpam(!archiveSpam)} />
          </div>
          <span className="text-[7px] font-bold tracking-[0.9px] text-[#6a8373]">SMART SPAM SHIELD</span>
          <h3 className="mt-1.5 mb-2 font-serif text-[21px] font-medium leading-none">Quarantine suspicious mail</h3>
          <p className="text-[10px] leading-[1.55] text-[#707570] dark:text-[#aeb6b0]">
            AI separates suspected phishing and unsolicited campaigns for safe review instead of deleting silently.
          </p>
          <div className="mt-auto flex items-baseline gap-1.5 pt-4">
            <strong className="font-serif text-[22px] font-medium text-[#345944] dark:text-[#8fbaa0]">{spam}</strong>
            <span className="text-[9px] text-[#858781]">suspected spam items</span>
          </div>
          <div className="mt-3 flex w-full items-center justify-between">
            <button
              type="button"
              onClick={() =>
                onOpenRecords({
                  kind: 'emails',
                  title: 'Suspected spam queue',
                  category: 'Spam',
                  items: spamEmails,
                })
              }
              className="text-[10px] font-semibold text-[#717771] hover:underline dark:text-[#aeb6b0]"
            >
              Inspect spam
            </button>
            <button
              type="button"
              disabled={cleaning}
              onClick={() => runCleanup({ archive_newsletters: false, archive_low_priority: false, archive_spam: true })}
              className="flex items-center gap-1 text-[10px] font-bold text-[#365c46] hover:underline dark:text-[#8fbaa0]"
            >
              Archive spam <Icon name="arrow" size={12} />
            </button>
          </div>
        </article>
      </section>
    </>
  )
}
