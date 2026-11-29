import { useCallback, useEffect, useRef, useState } from 'react'
import { api, getAuthToken, setAuthToken, setOnUnauthorized } from './api/client'
import { ComposeModal, type ComposeInitialData } from './components/ComposeModal'
import { Icon } from './components/Icons'
import { RecordsDrawer, type RecordsDrawerConfig } from './components/RecordsDrawer'
import { Sidebar } from './components/Sidebar'
import { ThreadDrawer } from './components/ThreadDrawer'
import { Topbar } from './components/Topbar'
import { AccountsPage } from './pages/AccountsPage'
import { ActionCenterPage } from './pages/ActionCenterPage'
import { AllInboxPage } from './pages/AllInboxPage'
import { DailyBriefingPage } from './pages/DailyBriefingPage'
import { GreenMailPage } from './pages/GreenMailPage'
import { GroupMailPage } from './pages/GroupMailPage'
import { InsightsPage } from './pages/InsightsPage'
import { LoginPage } from './pages/LoginPage'
import { OverviewPage } from './pages/OverviewPage'
import { PriorityQueuePage } from './pages/PriorityQueuePage'
import { ResourceHubPage } from './pages/ResourceHubPage'
import { SettingsPage } from './pages/SettingsPage'
import type {
  AccountOut,
  AnalyticsResponse,
  BriefingResponse,
  DraftOut,
  EmailListItem,
  GreenMailResponse,
  PageId,
  UserOut,
} from './types/api'

export function App() {
  const [sessionActive, setSessionActive] = useState(() => Boolean(getAuthToken()))
  const [authCallbackError, setAuthCallbackError] = useState<string | null>(null)
  const [page, setPage] = useState<PageId>('Overview')
  const [search, setSearch] = useState('')
  const [notice, setNotice] = useState('')
  const [darkMode, setDarkMode] = useState(
    () => window.localStorage.getItem('inbox-lens-theme') === 'dark',
  )

  const [accounts, setAccounts] = useState<AccountOut[]>([])
  const [selectedAccountId, setSelectedAccountId] = useState<string | null>(null)
  const [emails, setEmails] = useState<EmailListItem[]>([])
  const [drafts, setDrafts] = useState<DraftOut[]>([])
  const [briefing, setBriefing] = useState<BriefingResponse | null>(null)
  const [analytics, setAnalytics] = useState<AnalyticsResponse | null>(null)
  const [greenmail, setGreenmail] = useState<GreenMailResponse | null>(null)
  const [groupCount, setGroupCount] = useState(0)
  const [currentUser, setCurrentUser] = useState<UserOut | null>(null)
  const [loadingInitial, setLoadingInitial] = useState(true)
  const [apiError, setApiError] = useState<string | null>(null)
  const [refreshNonce, setRefreshNonce] = useState(0)

  const [composeInitial, setComposeInitial] = useState<ComposeInitialData | null>(null)
  const [activeThreadId, setActiveThreadId] = useState<string | null>(null)
  const [activeThreadIncludeDeleted, setActiveThreadIncludeDeleted] = useState(false)
  const [recordsConfig, setRecordsConfig] = useState<RecordsDrawerConfig | null>(null)

  const openThread = useCallback((threadId: string, includeDeleted = false) => {
    setActiveThreadId(threadId)
    setActiveThreadIncludeDeleted(includeDeleted)
  }, [])

  const notify = useCallback((message: string) => {
    setNotice(message)
    window.setTimeout(() => {
      setNotice((prev) => (prev === message ? '' : prev))
    }, 3000)
  }, [])

  const loadWorkspaceData = useCallback(async (accountFilterId: string | null = selectedAccountId) => {
    try {
      setApiError(null)
      const [accList, emailList, draftList, briefingRes, analyticsRes, greenRes, groupsRes, prefsRes] =
        await Promise.all([
          api.listAccounts(),
          api.listEmails({
            account_id: accountFilterId ?? undefined,
            sort_by: 'priority',
            limit: 200,
          }),
          api.listDrafts(),
          api.getBriefing(accountFilterId ?? undefined),
          api.getAnalytics('7d', accountFilterId ?? undefined),
          api.getGreenMail(accountFilterId ?? undefined),
          api.listGroups(),
          api.getPreferences().catch(() => null),
        ])

      setAccounts(accList)
      setEmails(emailList)
      setDrafts(draftList)
      setBriefing(briefingRes)
      setAnalytics(analyticsRes)
      setGreenmail(greenRes)
      setGroupCount(groupsRes.length)
      setRefreshNonce((n) => n + 1)

      if (prefsRes?.theme && !window.localStorage.getItem('inbox-lens-theme')) {
        setDarkMode(prefsRes.theme === 'dark')
      }

      if (getAuthToken()) {
        try {
          const me = await api.getMe()
          setCurrentUser(me)
        } catch {
          setAuthToken(null)
          setCurrentUser(null)
          setSessionActive(false)
        }
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to reach Inbox Lens backend'
      setApiError(msg)
    } finally {
      setLoadingInitial(false)
    }
  }, [selectedAccountId])

  useEffect(() => {
    const searchParams = new URLSearchParams(window.location.search)
    const hashParams = new URLSearchParams(window.location.hash.replace(/^#/, ''))

    const callbackError =
      searchParams.get('error_description') ||
      searchParams.get('error') ||
      hashParams.get('error_description') ||
      hashParams.get('error')

    if (callbackError) {
      setAuthCallbackError(callbackError)
      window.history.replaceState({}, '', window.location.pathname)
      return
    }

    const tokenFromUrl =
      searchParams.get('access_token') ||
      searchParams.get('token') ||
      hashParams.get('access_token') ||
      hashParams.get('token')

    if (tokenFromUrl) {
      setAuthToken(tokenFromUrl)
      window.history.replaceState({}, '', window.location.pathname)
      setLoadingInitial(true)
      setSessionActive(true)
      return
    }

    const oauthStatus = searchParams.get('oauth')
    if (oauthStatus === 'connected') {
      const provider = (searchParams.get('provider') || 'email').toUpperCase()
      const synced = searchParams.get('synced') || '0'
      window.history.replaceState({}, '', window.location.pathname)
      setPage('Accounts')
      notify(`Connected ${provider} (${synced} messages synced)`)
      return
    }

    const code = searchParams.get('code')
    const state = searchParams.get('state')
    if (code && state) {
      setLoadingInitial(true)
      api
        .exchangeGoogleSsoCallback(code, state)
        .then((res) => {
          setAuthToken(res.access_token)
          setCurrentUser(res.user)
          window.history.replaceState({}, '', window.location.pathname)
          setSessionActive(true)
          notify(`Signed in as ${res.user.full_name}`)
        })
        .catch((err) => {
          setAuthCallbackError(err instanceof Error ? err.message : 'Google Sign-In callback failed')
          window.history.replaceState({}, '', window.location.pathname)
          setLoadingInitial(false)
        })
    }
  }, [notify])

  useEffect(() => {
    setOnUnauthorized(() => {
      setCurrentUser(null)
      setSessionActive(false)
      setLoadingInitial(false)
      notify('Session expired — please sign in again')
    })
    return () => setOnUnauthorized(null)
  }, [notify])

  useEffect(() => {
    if (!sessionActive) {
      setLoadingInitial(false)
      return
    }
    void loadWorkspaceData(selectedAccountId)
  }, [sessionActive, selectedAccountId, loadWorkspaceData])

  const accountsRef = useRef<AccountOut[]>([])
  useEffect(() => {
    accountsRef.current = accounts
  }, [accounts])

  const initialSyncedRef = useRef(false)
  useEffect(() => {
    if (!sessionActive) {
      initialSyncedRef.current = false
      return
    }
    const liveAccounts = accounts.filter((a) => !a.is_demo && !a.is_paused)
    if (!initialSyncedRef.current && liveAccounts.length > 0) {
      initialSyncedRef.current = true
      void Promise.allSettled(liveAccounts.map((a) => api.syncAccount(a.id, 25))).then((results) => {
        const failed = results.find((r): r is PromiseRejectedResult => r.status === 'rejected')
        if (failed) {
          const msg = failed.reason instanceof Error ? failed.reason.message : 'Initial sync failed'
          notify(msg)
        }
        void loadWorkspaceData(selectedAccountId)
      })
    }
  }, [sessionActive, accounts, selectedAccountId, loadWorkspaceData, notify])

  useEffect(() => {
    if (!sessionActive) return
    const timer = window.setInterval(() => {
      const liveAccounts = accountsRef.current.filter((a) => !a.is_demo && !a.is_paused)
      if (liveAccounts.length === 0) return
      void Promise.allSettled(liveAccounts.map((a) => api.syncAccount(a.id, 25))).then((results) => {
        const failed = results.find((r): r is PromiseRejectedResult => r.status === 'rejected')
        if (failed) {
          const msg = failed.reason instanceof Error ? failed.reason.message : 'Background sync failed'
          notify(msg)
        }
        void loadWorkspaceData(selectedAccountId)
      })
    }, 60_000)
    return () => window.clearInterval(timer)
  }, [sessionActive, selectedAccountId, loadWorkspaceData, notify])

  const navigate = (next: PageId) => {
    setPage(next)
    window.scrollTo({ top: 0, behavior: 'smooth' })
  }

  const applyDarkMode = (nextDark: boolean) => {
    setDarkMode(nextDark)
    window.localStorage.setItem('inbox-lens-theme', nextDark ? 'dark' : 'light')
    void api.updatePreferences({ theme: nextDark ? 'dark' : 'light' }).catch(() => {})
    notify(`${nextDark ? 'Dark' : 'Light'} mode enabled`)
  }

  const activeAccount = accounts.find((a) => a.id === selectedAccountId) ?? null
  const activeEmails = emails.filter((e) => !e.is_archived && !e.is_spam)
  const inboxCount = briefing?.counts.active_inbox ?? activeEmails.length
  const criticalCount =
    briefing?.counts.critical ?? activeEmails.filter((e) => e.priority_level === 'CRITICAL').length
  const actionCount = analytics?.open_actions ?? briefing?.counts.upcoming_deadlines ?? 0

  if (!sessionActive) {
    return (
      <LoginPage
        initialError={authCallbackError}
        onAuthenticated={(user) => {
          setAuthCallbackError(null)
          setCurrentUser(user)
          setLoadingInitial(true)
          setSessionActive(true)
          notify(`Welcome back, ${user.full_name}`)
        }}
      />
    )
  }

  return (
    <div
      className={`paper-grain relative isolate flex min-h-screen bg-[#f6f4ef] text-[#181c19] ${
        darkMode ? 'dark bg-[#252a27] text-[#f0f3f0]' : ''
      }`}
    >
      <Sidebar
        page={page}
        onNavigate={navigate}
        darkMode={darkMode}
        accounts={accounts}
        selectedAccountId={selectedAccountId}
        onSelectAccount={setSelectedAccountId}
        counts={{
          inboxCount,
          groupCount,
          criticalCount,
          actionCount,
        }}
        currentUser={currentUser}
        onAuthChanged={(user) => {
          setCurrentUser(user)
          if (!user) {
            setSessionActive(false)
          } else {
            void loadWorkspaceData(selectedAccountId)
          }
        }}
        onNotify={notify}
      />

      <main className="main-canvas main-orbit relative z-1 ml-[240px] w-[calc(100%-240px)] min-w-0">
        <Topbar
          page={page}
          search={search}
          onSearchChange={setSearch}
          onSearchFocusNavigate={() => {
            if (page === 'Overview') navigate('All inbox')
          }}
          darkMode={darkMode}
          onToggleDarkMode={() => applyDarkMode(!darkMode)}
          onNavigate={navigate}
          onOpenCompose={() => setComposeInitial({ accountId: activeAccount?.id, mode: 'compose' })}
          briefing={briefing}
          onOpenThread={(tid) => setActiveThreadId(tid)}
        />

        <div className="relative z-1 mx-auto max-w-[1500px] px-7 pt-7 pb-20">
          {apiError && (
            <div className="mb-5 flex flex-wrap items-center justify-between gap-3 rounded-[11px] border border-[#e5c2b6] bg-[#fbece6] px-4 py-3 text-[11px] text-[#9d482e] dark:border-[#68483d] dark:bg-[#43312b] dark:text-[#f2ad95]">
              <span>
                <strong>Backend connection issue:</strong> {apiError}
              </span>
              <button
                type="button"
                onClick={() => void loadWorkspaceData(selectedAccountId)}
                className="rounded-md bg-[#2f5845] px-3 py-1 text-[10px] font-bold text-white"
              >
                Retry
              </button>
            </div>
          )}

          {loadingInitial ? (
            <div className="flex min-h-[320px] items-center justify-center text-[12px] text-[#6d716c]">
              Connecting to Inbox Lens backend...
            </div>
          ) : page === 'Overview' ? (
            <OverviewPage
              currentUser={currentUser}
              activeAccount={activeAccount}
              accounts={accounts}
              emails={emails}
              drafts={drafts}
              briefing={briefing}
              analytics={analytics}
              greenmail={greenmail}
              onNavigate={navigate}
              onOpenThread={(tid) => setActiveThreadId(tid)}
              onOpenCompose={(data) => setComposeInitial(data)}
              onOpenRecords={(cfg) => setRecordsConfig(cfg)}
              onRefresh={() => void loadWorkspaceData(selectedAccountId)}
              onNotify={notify}
            />
          ) : page === 'All inbox' ? (
            <AllInboxPage
              activeAccount={activeAccount}
              accountsCount={accounts.length}
              drafts={drafts}
              search={search}
              refreshKey={refreshNonce}
              onOpenCompose={(data) =>
                setComposeInitial(data ?? { accountId: activeAccount?.id, mode: 'compose' })
              }
              onOpenThread={(tid, includeDeleted) => openThread(tid, Boolean(includeDeleted))}
              onGlobalRefresh={() => void loadWorkspaceData(selectedAccountId)}
              onNotify={notify}
            />
          ) : page === 'Group mail' ? (
            <GroupMailPage
              activeAccount={activeAccount}
              accountsCount={accounts.length}
              refreshKey={refreshNonce}
              onOpenCompose={(data) => setComposeInitial(data)}
              onOpenThread={(tid) => setActiveThreadId(tid)}
              onGlobalRefresh={() => void loadWorkspaceData(selectedAccountId)}
              onNotify={notify}
            />
          ) : page === 'Priority queue' ? (
            <PriorityQueuePage
              activeAccount={activeAccount}
              accountsCount={accounts.length}
              emails={emails}
              briefing={briefing}
              onNavigate={navigate}
              onOpenCompose={(data) => setComposeInitial(data)}
              onOpenThread={(tid) => setActiveThreadId(tid)}
              onRefresh={() => void loadWorkspaceData(selectedAccountId)}
              onNotify={notify}
            />
          ) : page === 'Action center' ? (
            <ActionCenterPage
              activeAccount={activeAccount}
              accountsCount={accounts.length}
              refreshKey={refreshNonce}
              onOpenCompose={() => setComposeInitial({ accountId: activeAccount?.id, mode: 'compose' })}
              onOpenThread={(tid) => setActiveThreadId(tid)}
              onGlobalRefresh={() => void loadWorkspaceData(selectedAccountId)}
              onNotify={notify}
            />
          ) : page === 'Daily briefing' ? (
            <DailyBriefingPage
              activeAccount={activeAccount}
              accountsCount={accounts.length}
              briefing={briefing}
              emails={emails}
              onNavigate={navigate}
              onOpenThread={(tid) => setActiveThreadId(tid)}
              onOpenCompose={(data) => setComposeInitial(data)}
              onOpenRecords={(cfg) => setRecordsConfig(cfg)}
              onRefresh={() => void loadWorkspaceData(selectedAccountId)}
              onNotify={notify}
            />
          ) : page === 'Insights' ? (
            <InsightsPage
              activeAccount={activeAccount}
              accountsCount={accounts.length}
              refreshKey={refreshNonce}
              onNotify={notify}
            />
          ) : page === 'GreenMail' ? (
            <GreenMailPage
              activeAccount={activeAccount}
              accountsCount={accounts.length}
              greenmail={greenmail}
              emails={emails}
              refreshKey={refreshNonce}
              onOpenRecords={(cfg) => setRecordsConfig(cfg)}
              onRefresh={() => void loadWorkspaceData(selectedAccountId)}
              onNotify={notify}
            />
          ) : page === 'Resource hub' ? (
            <ResourceHubPage
              activeAccount={activeAccount}
              accountsCount={accounts.length}
              emails={emails}
              search={search}
              refreshKey={refreshNonce}
              onOpenThread={(tid) => setActiveThreadId(tid)}
              onNotify={notify}
            />
          ) : page === 'Accounts' ? (
            <AccountsPage
              activeAccount={activeAccount}
              accounts={accounts}
              onRefresh={() => void loadWorkspaceData(selectedAccountId)}
              onNotify={notify}
            />
          ) : (
            <SettingsPage
              activeAccount={activeAccount}
              accountsCount={accounts.length}
              darkMode={darkMode}
              onSetDarkMode={applyDarkMode}
              onNavigate={navigate}
              onNotify={notify}
            />
          )}
        </div>
      </main>

      {composeInitial && (
        <ComposeModal
          accounts={accounts}
          initial={composeInitial}
          onClose={() => setComposeInitial(null)}
          onSentOrSaved={() => void loadWorkspaceData(selectedAccountId)}
          onNotify={notify}
        />
      )}

      {activeThreadId && (
        <ThreadDrawer
          threadId={activeThreadId}
          includeDeleted={activeThreadIncludeDeleted}
          onClose={() => {
            setActiveThreadId(null)
            setActiveThreadIncludeDeleted(false)
          }}
          onOpenCompose={(data) => {
            setActiveThreadId(null)
            setActiveThreadIncludeDeleted(false)
            setComposeInitial(data)
          }}
          onUpdated={() => void loadWorkspaceData(selectedAccountId)}
          onNotify={notify}
        />
      )}

      {recordsConfig && (
        <RecordsDrawer
          config={recordsConfig}
          onClose={() => setRecordsConfig(null)}
          onOpenThread={(tid) => setActiveThreadId(tid)}
          onOpenDraft={(data) => setComposeInitial(data)}
        />
      )}

      {notice && (
        <div className="fixed bottom-7 left-1/2 z-60 flex -translate-x-1/2 items-center gap-2 rounded-[9px] bg-[#2f5845] px-4 py-2.5 text-[10px] font-medium text-white shadow-[0_12px_35px_rgba(30,51,41,0.22)] dark:bg-[#3d6d54]">
          <Icon name="check" size={15} />
          <span>{notice}</span>
        </div>
      )}
    </div>
  )
}

export default App
