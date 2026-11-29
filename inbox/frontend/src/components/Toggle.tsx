export function Toggle({
  enabled,
  onClick,
  disabled = false,
  label,
}: {
  enabled: boolean
  onClick: () => void
  disabled?: boolean
  label?: string
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-pressed={enabled}
      aria-label={label}
      className={`h-[19px] w-[34px] shrink-0 rounded-full border-0 p-[2px] transition-colors ${
        enabled ? 'bg-[#527965]' : 'bg-[#d6d3cc] dark:bg-[#49504a]'
      } ${disabled ? 'opacity-50' : ''}`}
    >
      <span
        className={`block h-[15px] w-[15px] rounded-full bg-white shadow-xs transition-transform ${
          enabled ? 'translate-x-[15px]' : 'translate-x-0'
        }`}
      />
    </button>
  )
}
