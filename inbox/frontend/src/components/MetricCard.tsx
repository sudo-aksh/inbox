import { Icon } from './Icons'

export function MetricCard({
  eyebrow,
  value,
  note,
  tone = 'default',
  badge,
  actionLabel = 'View records',
  active = false,
  onClick,
}: {
  eyebrow: string
  value: string
  note: string
  tone?: 'default' | 'blush' | 'sage'
  badge?: string
  actionLabel?: string
  active?: boolean
  onClick?: () => void
}) {
  const toneClass =
    tone === 'blush'
      ? 'bg-[#fbf2ed] dark:bg-[#40332e] border-[#e5e0d8] dark:border-[#62483e]'
      : tone === 'sage'
        ? 'bg-[#eaf1eb] dark:bg-[#2e3d34] border-[#e5e0d8] dark:border-[#455c4d]'
        : 'bg-[#fcfbf9] dark:bg-[#303632] border-[#e5e0d8] dark:border-[#454c46]'

  const inner = (
    <>
      <div className="flex h-[18px] items-start justify-between">
        <span className="text-[8px] font-bold tracking-[0.9px] text-[#777972] dark:text-[#9ca59e]">
          {eyebrow}
        </span>
        {badge && (
          <span className="rounded-full bg-[#d96b43] px-[7px] py-[2px] text-[7px] font-bold text-white">
            {badge}
          </span>
        )}
      </div>
      <strong className="mt-1 block font-serif text-[32px] font-medium leading-none tracking-tight text-[#181c19] dark:text-[#edf1ee]">
        {value}
      </strong>
      <p className="mt-2 text-[9px] text-[#74756f] dark:text-[#9ca59e]">{note}</p>
      {onClick && (
        <span className="absolute right-3 bottom-2.5 flex items-center gap-1 text-[8px] font-bold text-[#52705f] opacity-0 transition-all group-hover:translate-x-0 group-hover:opacity-100 -translate-x-1 dark:text-[#8fbaa0]">
          {actionLabel} <Icon name="arrow" size={11} />
        </span>
      )}
    </>
  )

  if (onClick) {
    return (
      <button
        type="button"
        onClick={onClick}
        className={`group relative min-h-[112px] w-full rounded-[12px] border p-[17px_18px] text-left transition hover:shadow-[inset_0_0_0_1px_#9eb4a7] ${
          active ? 'ring-2 ring-[#2f5845]/35 dark:ring-[#8fbaa0]/40' : ''
        } ${toneClass}`}
      >
        {inner}
      </button>
    )
  }

  return (
    <article className={`min-h-[112px] rounded-[12px] border p-[17px_18px] ${toneClass}`}>
      {inner}
    </article>
  )
}
