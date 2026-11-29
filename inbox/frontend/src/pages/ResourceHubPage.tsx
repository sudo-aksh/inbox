import { useEffect, useState } from 'react'
import { api } from '../api/client'
import { Icon } from '../components/Icons'
import { PageHeader } from '../components/PageHeader'
import { PaginationBar } from '../components/PaginationBar'
import type { AccountOut, EmailListItem, ResourceCollectionOut, ResourceOut } from '../types/api'

const PAGE_SIZE = 25

export function ResourceHubPage({
  activeAccount,
  accountsCount,
  emails,
  search,
  refreshKey = 0,
  onOpenThread,
  onNotify,
}: {
  activeAccount: AccountOut | null
  accountsCount: number
  emails: EmailListItem[]
  search: string
  refreshKey?: number
  onOpenThread: (threadId: string) => void
  onNotify: (msg: string) => void
}) {
  const [resources, setResources] = useState<ResourceOut[]>([])
  const [collections, setCollections] = useState<ResourceCollectionOut[]>([])
  const [selectedCollection, setSelectedCollection] = useState('All items')
  const [typeFilter, setTypeFilter] = useState<'All' | 'PDF' | 'Link' | 'Document'>('All')
  const [addOpen, setAddOpen] = useState(false)
  const [newTitle, setNewTitle] = useState('')
  const [newType, setNewType] = useState<'PDF' | 'Link' | 'Document'>('Link')
  const [newUrl, setNewUrl] = useState('')
  const [page, setPage] = useState(1)
  const [hasMore, setHasMore] = useState(false)
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    setPage(1)
  }, [selectedCollection, typeFilter, search])

  const loadResources = async (targetPage: number = page, silent = false) => {
    if (!silent) setLoading(true)
    try {
      const [resList, colList] = await Promise.all([
        api.listResources({
          resource_type: typeFilter === 'All' ? undefined : typeFilter,
          collection: selectedCollection === 'All items' ? undefined : selectedCollection,
          search: search.trim() || undefined,
          limit: PAGE_SIZE + 1,
          offset: (targetPage - 1) * PAGE_SIZE,
        }),
        api.listResourceCollections(),
      ])
      setHasMore(resList.length > PAGE_SIZE)
      setResources(resList.slice(0, PAGE_SIZE))
      setCollections(colList)
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to load resources')
    } finally {
      if (!silent) setLoading(false)
    }
  }

  useEffect(() => {
    void loadResources(page, resources.length > 0)
  }, [selectedCollection, typeFilter, search, page, refreshKey])

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!newTitle.trim()) {
      onNotify('Add a title before saving')
      return
    }
    try {
      await api.createResource({
        title: newTitle.trim(),
        resource_type: newType,
        collection: selectedCollection === 'All items' ? 'Research' : selectedCollection,
        source_name: activeAccount?.display_name || 'Workspace',
        meta_text: newType === 'Link' ? newUrl || 'Saved link' : newType,
        url: newUrl.trim() || null,
        is_important: false,
      })
      setNewTitle('')
      setNewUrl('')
      setAddOpen(false)
      onNotify('Resource saved to hub')
      await loadResources()
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not save resource')
    }
  }

  const toggleImportant = async (item: ResourceOut) => {
    try {
      await api.updateResource(item.id, { is_important: !item.is_important })
      await loadResources()
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to update flag')
    }
  }

  const handleDelete = async (id: string) => {
    try {
      await api.deleteResource(id)
      onNotify('Resource removed')
      await loadResources()
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not delete resource')
    }
  }

  const handleOpenResource = async (res: ResourceOut) => {
    if (res.url) {
      window.open(res.url, '_blank', 'noopener,noreferrer')
      return
    }
    const resolvedThreadId = res.thread_id ?? emails.find((e) => e.id === res.message_id)?.thread_id ?? null
    if (res.message_id) {
      try {
        await api.openResourceFile(res.id, res.title, false)
      } catch (err) {
        if (resolvedThreadId) {
          onOpenThread(resolvedThreadId)
        } else {
          onNotify(err instanceof Error ? err.message : 'Could not open resource')
        }
      }
      return
    }
    if (resolvedThreadId) {
      onOpenThread(resolvedThreadId)
    } else {
      onNotify('This resource has no URL or attached file')
    }
  }

  const totalItems = collections.find((c) => c.name === 'All items')?.count ?? resources.length

  return (
    <>
      <PageHeader page="Resource hub" activeAccount={activeAccount} accountsCount={accountsCount} />

      <section className="flex flex-col justify-between gap-6 rounded-[13px] bg-[#2f5845] px-8 py-7 text-white md:flex-row md:items-center dark:bg-[#294c3a]">
        <div className="max-w-[630px]">
          <span className="text-[8px] font-bold tracking-[1px] text-[#b3c9bb]">COLLECTED INTELLIGENCE</span>
          <h2 className="mt-2.5 mb-2 font-serif text-[clamp(33px,3.8vw,46px)] font-medium leading-[0.95] tracking-[-1.2px]">
            Keep what matters.
            <br />
            Find it when it does.
          </h2>
          <p className="max-w-[560px] text-[10px] leading-[1.55] text-[#c5d4cb]">
            Important links, PDFs, documents, and email attachments collected into one calm, searchable workspace.
          </p>
        </div>

        <div className="flex gap-6 rounded-[11px] border border-white/13 bg-white/6 px-5 py-4">
          <div>
            <strong className="block font-serif text-[25px] font-medium">{totalItems}</strong>
            <span className="text-[8px] text-[#b9cbc0]">saved items</span>
          </div>
          <div>
            <strong className="block font-serif text-[25px] font-medium">
              {resources.filter((r) => r.is_important).length}
            </strong>
            <span className="text-[8px] text-[#b9cbc0]">important</span>
          </div>
          <div>
            <strong className="block font-serif text-[25px] font-medium">
              {resources.filter((r) => r.resource_type === 'PDF').length}
            </strong>
            <span className="text-[8px] text-[#b9cbc0]">PDFs</span>
          </div>
        </div>
      </section>

      <div className="mt-3.5 grid grid-cols-1 items-start gap-3.5 lg:grid-cols-[220px_minmax(0,1fr)]">
        <aside className="rounded-[12px] border border-[#e3ded6] bg-[#fcfbf9] p-3 dark:border-[#454c46] dark:bg-[#303632]">
          <div className="mb-1.5 flex h-9 items-center justify-between border-b border-[#ebe7df] px-1.5 pb-2 dark:border-[#454c46]">
            <span className="text-[8px] font-bold tracking-[0.9px] text-[#8b8983]">COLLECTIONS</span>
            <button
              type="button"
              onClick={() => setAddOpen(true)}
              className="grid h-6 w-6 place-items-center rounded border border-[#ded9d1] bg-[#f7f5f1] text-[#436550] dark:border-[#4b534c] dark:bg-[#383e39] dark:text-[#8fbaa0]"
            >
              <Icon name="plus" size={13} />
            </button>
          </div>

          <div className="space-y-0.5">
            {collections.map((col) => (
              <button
                type="button"
                key={col.name}
                onClick={() => setSelectedCollection(col.name)}
                className={`flex h-9 w-full items-center gap-2 rounded-lg px-2 text-[10px] transition ${
                  selectedCollection === col.name
                    ? 'bg-[#e8f0ea] font-semibold text-[#2f5845] dark:bg-[#2d3a32] dark:text-[#e2ebe5]'
                    : 'text-[#626762] hover:bg-[#e8f0ea]/60 dark:text-[#aeb6b0]'
                }`}
              >
                <Icon
                  name={
                    col.name === 'All items'
                      ? 'overview'
                      : col.name === 'Board materials'
                        ? 'accounts'
                        : col.name === 'Research'
                          ? 'insights'
                          : col.name === 'Policies'
                            ? 'lock'
                            : 'flag'
                  }
                  size={14}
                />
                <span className="flex-1 text-left">{col.name}</span>
                <b className="grid h-[18px] min-w-[20px] place-items-center rounded-full bg-[#485b4f]/10 px-1 text-[8px]">
                  {col.count}
                </b>
              </button>
            ))}
          </div>

          <div className="mt-3.5 rounded-[9px] bg-[#f1eee8] p-3 text-[#587060] dark:bg-[#383e39] dark:text-[#9eb7a8]">
            <Icon name="sparkle" size={15} />
            <p className="mt-1.5 text-[9px] leading-relaxed text-[#7a7d77] dark:text-[#aeb6b0]">
              <strong className="mb-0.5 block text-[#4f5e55] dark:text-[#d5e2da]">Linked to email threads</strong>
              Saved attachments &amp; links can jump directly back to their source conversation.
            </p>
          </div>
        </aside>

        <section className="overflow-hidden rounded-[12px] border border-[#e3ded6] bg-[#fcfbf9] dark:border-[#454c46] dark:bg-[#303632]">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#e5e0d8] px-3 py-2 dark:border-[#454c46]">
            <div className="flex gap-1">
              {(['All', 'PDF', 'Link', 'Document'] as const).map((filter) => (
                <button
                  type="button"
                  key={filter}
                  onClick={() => setTypeFilter(filter)}
                  className={`h-8 rounded-[7px] px-2.5 text-[10px] ${
                    typeFilter === filter
                      ? 'bg-[#e6eee8] font-bold text-[#2f5845] dark:bg-[#2d4035] dark:text-[#b8d8c4]'
                      : 'text-[#747772] hover:bg-[#f2efe8] dark:text-[#aeb6b0]'
                  }`}
                >
                  {filter}
                </button>
              ))}
            </div>
            <button
              type="button"
              onClick={() => setAddOpen(!addOpen)}
              className="flex h-8 items-center gap-1.5 rounded-lg bg-[#2f5845] px-3 text-[10px] font-bold text-white dark:bg-[#3d6d54]"
            >
              <Icon name={addOpen ? 'close' : 'plus'} size={13} /> {addOpen ? 'Cancel' : 'Add resource'}
            </button>
          </div>

          {addOpen && (
            <form
              onSubmit={handleCreate}
              className="grid grid-cols-1 items-end gap-2.5 border-b border-[#dfdad2] bg-[#f2efe9] p-3.5 sm:grid-cols-5 dark:border-[#4b534c] dark:bg-[#383e39]"
            >
              <label className="text-[8px] font-bold text-[#777a74] sm:col-span-2">
                TITLE
                <input
                  required
                  value={newTitle}
                  onChange={(e) => setNewTitle(e.target.value)}
                  placeholder="Q4 Board Pack or Runbook"
                  className="mt-1 h-8 w-full rounded-md border border-[#dcd7cf] bg-[#fcfbf9] px-2 text-[10px] font-normal text-[#181c19] outline-none dark:border-[#505851] dark:bg-[#303632] dark:text-[#edf1ee]"
                />
              </label>
              <label className="text-[8px] font-bold text-[#777a74]">
                TYPE
                <select
                  value={newType}
                  onChange={(e) => setNewType(e.target.value as 'PDF' | 'Link' | 'Document')}
                  className="mt-1 h-8 w-full rounded-md border border-[#dcd7cf] bg-[#fcfbf9] px-2 text-[10px] font-normal text-[#181c19] outline-none dark:border-[#505851] dark:bg-[#303632] dark:text-[#edf1ee]"
                >
                  <option value="Link">Link</option>
                  <option value="PDF">PDF</option>
                  <option value="Document">Document</option>
                </select>
              </label>
              <label className="text-[8px] font-bold text-[#777a74]">
                URL / COLLECTION
                <input
                  value={newUrl}
                  onChange={(e) => setNewUrl(e.target.value)}
                  placeholder="https://... (optional)"
                  className="mt-1 h-8 w-full rounded-md border border-[#dcd7cf] bg-[#fcfbf9] px-2 text-[10px] font-normal text-[#181c19] outline-none dark:border-[#505851] dark:bg-[#303632] dark:text-[#edf1ee]"
                />
              </label>
              <button type="submit" className="h-8 rounded-md bg-[#2f5845] text-[10px] font-bold text-white">
                Save resource
              </button>
            </form>
          )}

          <div className="hidden grid-cols-[minmax(250px,1fr)_130px_100px] gap-3 bg-[#f6f3ee] px-14 py-2 text-[8px] font-bold tracking-[0.8px] text-[#96938c] sm:grid dark:bg-[#383e39]">
            <span>RESOURCE</span>
            <span>COLLECTION</span>
            <span className="text-right">ACTIONS</span>
          </div>

          {loading ? (
            <div className="p-10 text-center text-[11px] text-[#7b7d78]">Loading resources...</div>
          ) : resources.length === 0 ? (
            <div className="p-12 text-center text-[#7b7d78]">
              <Icon name="search" size={22} className="mx-auto mb-2" />
              <h3 className="font-serif text-[20px] font-medium">No resources found</h3>
              <p className="mt-1 text-[10px]">Try another collection, type, or search.</p>
            </div>
          ) : (
            <div className="divide-y divide-[#ebe7df] dark:divide-[#454c46]">
              {resources.map((res) => (
                <article
                  key={res.id}
                  className="grid grid-cols-1 items-center gap-3 px-4 py-3 sm:grid-cols-[34px_minmax(220px,1fr)_130px_100px]"
                >
                  <span
                    className={`grid h-[34px] w-[34px] place-items-center rounded-[9px] ${
                      res.resource_type === 'PDF'
                        ? 'bg-[#f7e8e2] text-[#bc5c3d]'
                        : res.resource_type === 'Link'
                          ? 'bg-[#e5ebf3] text-[#4d6f96]'
                          : 'bg-[#e8eee9] text-[#456650]'
                    } dark:bg-[#304039] dark:text-[#b9cec0]`}
                  >
                    <Icon
                      name={res.resource_type === 'PDF' ? 'paperclip' : res.resource_type === 'Link' ? 'arrow' : 'inbox'}
                      size={16}
                    />
                  </span>

                  <div className="min-w-0">
                    <button
                      type="button"
                      onClick={() => void handleOpenResource(res)}
                      className="block max-w-full truncate text-left font-serif text-[15px] font-semibold text-[#181c19] hover:text-[#2f5845] hover:underline dark:text-[#edf1ee] dark:hover:text-[#9ec5ad]"
                    >
                      {res.title}
                    </button>
                    <p className="mt-0.5 text-[9px] text-[#83847e]">
                      {res.resource_type} · {res.meta_text} · From {res.source_name}
                    </p>
                  </div>

                  <span className="text-[10px] text-[#70746f] dark:text-[#aeb6b0]">{res.collection}</span>

                  <div className="flex items-center justify-end gap-1">
                    <button
                      type="button"
                      onClick={() => toggleImportant(res)}
                      aria-label={res.is_important ? 'Remove important flag' : 'Mark important'}
                      className={`grid h-7 w-7 place-items-center rounded-md ${
                        res.is_important
                          ? 'bg-[#faece6] text-[#d26845]'
                          : 'text-[#747973] hover:bg-[#edf2ee] dark:text-[#aeb6b0]'
                      }`}
                    >
                      <Icon name="flag" size={14} />
                    </button>
                    {(res.url || res.message_id) && (
                      <button
                        type="button"
                        onClick={() => void handleOpenResource(res)}
                        title={res.url ? 'Open link' : 'Open / download file'}
                        className="grid h-7 w-7 place-items-center rounded-md text-[#2f5845] hover:bg-[#edf2ee] dark:text-[#8fbaa0]"
                      >
                        <Icon name="arrow" size={14} />
                      </button>
                    )}
                    {(() => {
                      const resolvedThreadId =
                        res.thread_id ?? emails.find((e) => e.id === res.message_id)?.thread_id ?? null
                      if (!resolvedThreadId) return null
                      return (
                        <button
                          type="button"
                          onClick={() => onOpenThread(resolvedThreadId)}
                          title="Open source email"
                          className="grid h-7 w-7 place-items-center rounded-md text-[#2f5845] hover:bg-[#edf2ee] dark:text-[#8fbaa0]"
                        >
                          <Icon name="inbox" size={14} />
                        </button>
                      )
                    })()}
                    <button
                      type="button"
                      onClick={() => handleDelete(res.id)}
                      aria-label="Delete resource"
                      className="grid h-7 w-7 place-items-center rounded-md text-[#8b7067] hover:bg-[#fbece6] hover:text-[#b44f30]"
                    >
                      <Icon name="trash" size={14} />
                    </button>
                  </div>
                </article>
              ))}
            </div>
          )}
          <PaginationBar
            page={page}
            pageSize={PAGE_SIZE}
            itemCount={resources.length}
            totalItems={typeFilter === 'All' && !search.trim() ? (collections.find((c) => c.name === selectedCollection)?.count ?? undefined) : undefined}
            hasMore={hasMore}
            loading={loading}
            onPageChange={(nextPage) => {
              setPage(nextPage)
              window.scrollTo({ top: 0, behavior: 'smooth' })
            }}
          />
        </section>
      </div>
    </>
  )
}
