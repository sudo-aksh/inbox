export function PaginationBar({
  page,
  pageSize,
  itemCount,
  totalItems,
  hasMore,
  loading = false,
  onPageChange,
}: {
  page: number
  pageSize: number
  itemCount: number
  totalItems?: number
  hasMore?: boolean
  loading?: boolean
  onPageChange: (nextPage: number) => void
}) {
  const totalPages = totalItems !== undefined ? Math.max(1, Math.ceil(totalItems / pageSize)) : undefined
  const canGoNext = totalPages !== undefined ? page < totalPages : Boolean(hasMore)

  if (page === 1 && !canGoNext) {
    return null
  }

  const start = itemCount === 0 ? 0 : (page - 1) * pageSize + 1
  const end = (page - 1) * pageSize + itemCount

  return (
    <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#e5e0d8] bg-[#faf8f5] px-4 py-2.5 text-[10px] text-[#6d716c] dark:border-[#454c46] dark:bg-[#343a35] dark:text-[#aeb6b0]">
      <span>
        Showing <strong className="text-[#181c19] dark:text-[#edf1ee]">{start}–{end}</strong>
        {totalItems !== undefined ? (
          <>
            {' '}
            of <strong className="text-[#181c19] dark:text-[#edf1ee]">{totalItems}</strong>
          </>
        ) : null}
      </span>

      <div className="flex items-center gap-1.5">
        <button
          type="button"
          disabled={page <= 1 || loading}
          onClick={() => onPageChange(Math.max(1, page - 1))}
          className="h-7 rounded-md border border-[#dcd7cf] bg-[#fcfbf9] px-2.5 text-[10px] font-semibold text-[#2f5845] hover:bg-[#eef4f0] disabled:opacity-45 dark:border-[#4b534c] dark:bg-[#303632] dark:text-[#b8d8c4]"
        >
          Previous
        </button>
        <span className="px-1.5 font-semibold text-[#555a56] dark:text-[#c7cec9]">
          Page {page}
          {totalPages !== undefined ? ` of ${totalPages}` : ''}
        </span>
        <button
          type="button"
          disabled={!canGoNext || loading}
          onClick={() => onPageChange(page + 1)}
          className="h-7 rounded-md border border-[#dcd7cf] bg-[#fcfbf9] px-2.5 text-[10px] font-semibold text-[#2f5845] hover:bg-[#eef4f0] disabled:opacity-45 dark:border-[#4b534c] dark:bg-[#303632] dark:text-[#b8d8c4]"
        >
          Next
        </button>
      </div>
    </div>
  )
}
