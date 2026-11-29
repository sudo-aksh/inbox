import { useEffect, useState } from 'react'
import { api } from '../api/client'
import { Icon } from '../components/Icons'
import { PageHeader } from '../components/PageHeader'
import { Toggle } from '../components/Toggle'
import type { AccountOut, AutomationRuleOut, PageId, UserPreferenceOut } from '../types/api'

type SettingsSection = 'Workspace' | 'Notifications' | 'AI preferences' | 'Automations' | 'Privacy & security'

export function SettingsPage({
  activeAccount,
  accountsCount,
  darkMode,
  onSetDarkMode,
  onNavigate,
  onNotify,
}: {
  activeAccount: AccountOut | null
  accountsCount: number
  darkMode: boolean
  onSetDarkMode: (dark: boolean) => void
  onNavigate: (page: PageId) => void
  onNotify: (msg: string) => void
}) {
  const [section, setSection] = useState<SettingsSection>('Workspace')
  const [prefs, setPrefs] = useState<UserPreferenceOut | null>(null)
  const [automations, setAutomations] = useState<AutomationRuleOut[]>([])
  const [saving, setSaving] = useState(false)
  const [newRuleOpen, setNewRuleOpen] = useState(false)
  const [newRuleName, setNewRuleName] = useState('')
  const [newRuleDesc, setNewRuleDesc] = useState('')
  const [senderInput, setSenderInput] = useState('')
  const [topicInput, setTopicInput] = useState('')

  const loadAll = async () => {
    try {
      const [p, rules] = await Promise.all([api.getPreferences(), api.listAutomations()])
      setPrefs(p)
      setAutomations(rules)
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to load settings')
    }
  }

  useEffect(() => {
    void loadAll()
  }, [])

  const ws = (prefs?.workspace_settings ?? {}) as Record<string, unknown>

  const updateWsField = (key: string, value: unknown) => {
    if (!prefs) return
    setPrefs({
      ...prefs,
      workspace_settings: { ...prefs.workspace_settings, [key]: value },
    })
  }

  const savePreferences = async () => {
    if (!prefs) return
    setSaving(true)
    try {
      const updated = await api.updatePreferences({
        important_senders: prefs.important_senders,
        important_topics: prefs.important_topics,
        daily_briefing_enabled: prefs.daily_briefing_enabled,
        group_low_priority: prefs.group_low_priority,
        ai_processing_enabled: prefs.ai_processing_enabled,
        learn_from_feedback: prefs.learn_from_feedback,
        followup_stale_days: prefs.followup_stale_days,
        theme: darkMode ? 'dark' : 'light',
        workspace_settings: prefs.workspace_settings,
      })
      setPrefs(updated)
      onNotify(`${section} preferences saved`)
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to save preferences')
    } finally {
      setSaving(false)
    }
  }

  const toggleRule = async (rule: AutomationRuleOut) => {
    try {
      const updated = await api.updateAutomation(rule.id, { is_enabled: !rule.is_enabled })
      setAutomations(automations.map((r) => (r.id === rule.id ? updated : r)))
      onNotify(`${rule.name} ${updated.is_enabled ? 'enabled' : 'disabled'}`)
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to update rule')
    }
  }

  const createRule = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!newRuleName.trim()) return
    try {
      const created = await api.createAutomation({
        name: newRuleName.trim(),
        description: newRuleDesc.trim() || 'Custom inbox intelligence rule',
        trigger_type: 'custom_rule',
        action_type: 'flag_and_notify',
        is_enabled: true,
        config: {},
      })
      setAutomations([...automations, created])
      setNewRuleName('')
      setNewRuleDesc('')
      setNewRuleOpen(false)
      onNotify('Automation rule created')
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not create rule')
    }
  }

  const deleteRule = async (id: string) => {
    try {
      await api.deleteAutomation(id)
      setAutomations(automations.filter((r) => r.id !== id))
      onNotify('Automation rule removed')
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not delete rule')
    }
  }

  const handleExport = async () => {
    try {
      const data = await api.exportUserData()
      const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' })
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = 'inbox-lens-export.json'
      a.click()
      URL.revokeObjectURL(url)
      onNotify('Workspace data exported')
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Export failed')
    }
  }

  const handleClearLearning = async () => {
    try {
      const res = await api.clearLearningHistory()
      onNotify(`Cleared ${res.cleared_overrides_count} learned priority overrides`)
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to clear history')
    }
  }

  const sectionMeta: Record<SettingsSection, { eyebrow: string; title: string }> = {
    Workspace: { eyebrow: 'WORKSPACE SETTINGS', title: 'Shape your daily workspace' },
    Notifications: { eyebrow: 'NOTIFICATION SETTINGS', title: 'Decide what can interrupt you' },
    'AI preferences': { eyebrow: 'AI PREFERENCES', title: 'Make suggestions feel like yours' },
    Automations: { eyebrow: 'WORKFLOW AUTOMATIONS', title: 'Calm rules that assist silently' },
    'Privacy & security': { eyebrow: 'PRIVACY & SECURITY', title: 'Stay in control of your data' },
  }

  return (
    <>
      <PageHeader page="Settings" activeAccount={activeAccount} accountsCount={accountsCount} />

      <div className="grid grid-cols-1 items-start gap-3.5 lg:grid-cols-[230px_minmax(0,1fr)]">
        <aside className="rounded-[12px] border border-[#e3ded6] bg-[#fcfbf9] p-3 dark:border-[#454c46] dark:bg-[#303632]">
          <span className="block px-2 pt-1 pb-2.5 text-[8px] font-bold tracking-[0.9px] text-[#8e8b85]">SETTINGS</span>
          {(
            [
              { id: 'Workspace', icon: 'overview', sub: 'Briefing and defaults' },
              { id: 'Notifications', icon: 'bell', sub: 'Alerts and quiet hours' },
              { id: 'AI preferences', icon: 'sparkle', sub: 'Drafts and suggestions' },
              { id: 'Automations', icon: 'automation', sub: 'Smart inbox rules' },
              { id: 'Privacy & security', icon: 'lock', sub: 'Data and permissions' },
            ] as const
          ).map((item) => (
            <button
              type="button"
              key={item.id}
              onClick={() => setSection(item.id)}
              className={`flex min-h-[50px] w-full items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-left transition ${
                section === item.id
                  ? 'bg-[#e8f0ea] text-[#2f5845] dark:bg-[#2d3a32] dark:text-[#e2ebe5]'
                  : 'text-[#666b66] hover:bg-[#e8f0ea]/60 dark:text-[#aeb6b0]'
              }`}
            >
              <Icon name={item.icon} size={15} />
              <div className="min-w-0 flex-1">
                <strong className="block text-[10px] font-semibold">{item.id}</strong>
                <small className="block text-[8px] text-[#8e8d87]">{item.sub}</small>
              </div>
              <Icon name="arrow" size={12} className={section === item.id ? 'opacity-100' : 'opacity-0'} />
            </button>
          ))}

          <div className="mt-4 rounded-[9px] bg-[#f1eee8] p-3 text-[#5f7166] dark:bg-[#383e39] dark:text-[#9eb7a8]">
            <Icon name="lock" size={16} />
            <strong className="mt-2 block text-[10px]">Your settings are persisted.</strong>
            <p className="mt-1 text-[8px] leading-relaxed text-[#80817b] dark:text-[#aeb6b0]">
              Synced directly with your INBOX LENS backend profile.
            </p>
          </div>
        </aside>

        <section className="overflow-hidden rounded-[12px] border border-[#e3ded6] bg-[#fcfbf9] dark:border-[#454c46] dark:bg-[#303632]">
          <header className="flex flex-wrap items-center justify-between gap-4 border-b border-[#e5e0d8] px-6 py-4 dark:border-[#454c46]">
            <div>
              <span className="text-[8px] font-bold tracking-[0.9px] text-[#6c7e72]">
                {sectionMeta[section].eyebrow}
              </span>
              <h2 className="mt-1 font-serif text-[25px] font-medium leading-none">{sectionMeta[section].title}</h2>
            </div>
            {section !== 'Automations' && (
              <button
                type="button"
                disabled={saving || !prefs}
                onClick={savePreferences}
                className="h-9 rounded-lg bg-[#2f5845] px-4 text-[10px] font-bold text-white hover:bg-[#234334] disabled:opacity-60 dark:bg-[#3d6d54]"
              >
                {saving ? 'Saving...' : 'Save changes'}
              </button>
            )}
          </header>

          {!prefs ? (
            <div className="p-10 text-center text-[11px] text-[#81837d]">Loading preferences...</div>
          ) : section === 'Workspace' ? (
            <div className="space-y-5 p-6">
              <div className="space-y-3 border-b border-[#e8e4dc] pb-4 dark:border-[#454c46]">
                <span className="block text-[8px] font-bold tracking-[0.9px] text-[#8b8983]">DAILY WORKSPACE</span>
                <div className="flex items-center justify-between py-1">
                  <div>
                    <strong className="text-[11px]">Daily briefing</strong>
                    <p className="text-[9px] text-[#858680]">Prepare a concise summary of deadlines and priorities.</p>
                  </div>
                  <Toggle
                    enabled={prefs.daily_briefing_enabled}
                    onClick={() => setPrefs({ ...prefs, daily_briefing_enabled: !prefs.daily_briefing_enabled })}
                  />
                </div>
                <div className="flex items-center justify-between py-1">
                  <div>
                    <strong className="text-[11px]">Batch low-priority updates</strong>
                    <p className="text-[9px] text-[#858680]">Group newsletters and routine alerts away from primary inbox.</p>
                  </div>
                  <Toggle
                    enabled={prefs.group_low_priority}
                    onClick={() => setPrefs({ ...prefs, group_low_priority: !prefs.group_low_priority })}
                  />
                </div>
                <div className="flex items-center justify-between py-1">
                  <div>
                    <strong className="text-[11px]">Dark appearance</strong>
                    <p className="text-[9px] text-[#858680]">Use calm dark workspace surfaces.</p>
                  </div>
                  <Toggle enabled={darkMode} onClick={() => onSetDarkMode(!darkMode)} />
                </div>
              </div>

              <div className="space-y-3">
                <span className="block text-[8px] font-bold tracking-[0.9px] text-[#8b8983]">DEFAULTS</span>
                <div className="flex items-center justify-between gap-4">
                  <div>
                    <strong className="text-[11px]">Briefing delivery time</strong>
                    <p className="text-[9px] text-[#858680]">When your morning analysis becomes available.</p>
                  </div>
                  <select
                    value={String(ws.briefing_time || '08:00 AM')}
                    onChange={(e) => updateWsField('briefing_time', e.target.value)}
                    className="h-8 min-w-[155px] rounded-md border border-[#ddd8d0] bg-[#f8f6f2] px-2.5 text-[10px] outline-none dark:border-[#505851] dark:bg-[#383e39]"
                  >
                    <option value="07:30 AM">7:30 AM</option>
                    <option value="08:00 AM">8:00 AM</option>
                    <option value="09:00 AM">9:00 AM</option>
                    <option value="10:00 AM">10:00 AM</option>
                  </select>
                </div>
                <div className="flex items-center justify-between gap-4">
                  <div>
                    <strong className="text-[11px]">Follow-up stale threshold</strong>
                    <p className="text-[9px] text-[#858680]">Days before an unanswered thread triggers a gentle reminder.</p>
                  </div>
                  <select
                    value={prefs.followup_stale_days}
                    onChange={(e) => setPrefs({ ...prefs, followup_stale_days: Number(e.target.value) })}
                    className="h-8 min-w-[155px] rounded-md border border-[#ddd8d0] bg-[#f8f6f2] px-2.5 text-[10px] outline-none dark:border-[#505851] dark:bg-[#383e39]"
                  >
                    <option value={1}>1 day</option>
                    <option value={2}>2 days</option>
                    <option value={3}>3 days</option>
                    <option value={5}>5 days</option>
                    <option value={7}>7 days</option>
                  </select>
                </div>
              </div>
            </div>
          ) : section === 'Notifications' ? (
            <div className="space-y-4 p-6">
              <div className="flex items-center justify-between py-1">
                <div>
                  <strong className="text-[11px]">Browser notifications</strong>
                  <p className="text-[9px] text-[#858680]">Show critical alerts while INBOX LENS is open.</p>
                </div>
                <Toggle
                  enabled={Boolean(ws.browser_notifications ?? true)}
                  onClick={() => updateWsField('browser_notifications', !(ws.browser_notifications ?? true))}
                />
              </div>
              <div className="flex items-center justify-between py-1">
                <div>
                  <strong className="text-[11px]">Email summary</strong>
                  <p className="text-[9px] text-[#858680]">Send one daily digest summary to your primary account.</p>
                </div>
                <Toggle
                  enabled={Boolean(ws.email_summary_notifications ?? false)}
                  onClick={() =>
                    updateWsField('email_summary_notifications', !(ws.email_summary_notifications ?? false))
                  }
                />
              </div>
              <div className="flex items-center justify-between py-1">
                <div>
                  <strong className="text-[11px]">Deadline reminders</strong>
                  <p className="text-[9px] text-[#858680]">Alert when an extracted deadline is approaching.</p>
                </div>
                <Toggle
                  enabled={Boolean(ws.deadline_reminders ?? true)}
                  onClick={() => updateWsField('deadline_reminders', !(ws.deadline_reminders ?? true))}
                />
              </div>
            </div>
          ) : section === 'AI preferences' ? (
            <div className="space-y-4 p-6">
              <div className="flex items-center justify-between py-1">
                <div>
                  <strong className="text-[11px]">AI inbox analysis</strong>
                  <p className="text-[9px] text-[#858680]">Automatically score urgency, extract deadlines, and summarize threads.</p>
                </div>
                <Toggle
                  enabled={prefs.ai_processing_enabled}
                  onClick={() => setPrefs({ ...prefs, ai_processing_enabled: !prefs.ai_processing_enabled })}
                />
              </div>
              <div className="flex items-center justify-between py-1">
                <div>
                  <strong className="text-[11px]">Learn from priority feedback</strong>
                  <p className="text-[9px] text-[#858680]">Use your priority overrides to improve future rankings.</p>
                </div>
                <Toggle
                  enabled={prefs.learn_from_feedback}
                  onClick={() => setPrefs({ ...prefs, learn_from_feedback: !prefs.learn_from_feedback })}
                />
              </div>
              <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[#e8e4dc] pt-4 dark:border-[#454c46]">
                <div>
                  <strong className="text-[11px]">Default draft tone</strong>
                  <p className="text-[9px] text-[#858680]">Starting tone for AI-generated replies.</p>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {['Professional', 'Concise', 'Friendly', 'Diplomatic'].map((t) => (
                    <button
                      type="button"
                      key={t}
                      onClick={() => updateWsField('default_tone', t)}
                      className={`h-7 rounded-full border px-3 text-[9px] ${
                        (ws.default_tone || 'Professional') === t
                          ? 'border-[#2f5845] bg-[#2f5845] font-bold text-white'
                          : 'border-[#dfdad2] bg-[#faf8f5] text-[#696d68] dark:border-[#4b534c] dark:bg-[#383e39] dark:text-[#d1d7d2]'
                      }`}
                    >
                      {t}
                    </button>
                  ))}
                </div>
              </div>

              <div className="space-y-2 border-t border-[#e8e4dc] pt-4 dark:border-[#454c46]">
                <div>
                  <strong className="text-[11px]">Priority senders (Sender relevance · 15 pts)</strong>
                  <p className="text-[9px] text-[#858680]">
                    Add email addresses or domains that should score higher in AI prioritization.
                  </p>
                </div>
                <div className="flex gap-2">
                  <input
                    value={senderInput}
                    onChange={(e) => setSenderInput(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault()
                        const val = senderInput.trim()
                        if (val && !prefs.important_senders.includes(val)) {
                          setPrefs({ ...prefs, important_senders: [...prefs.important_senders, val] })
                        }
                        setSenderInput('')
                      }
                    }}
                    placeholder="e.g. ceo@company.com or @vipclient.com"
                    className="h-8 flex-1 rounded-md border border-[#dcd7cf] bg-[#faf8f5] px-2.5 text-[10px] outline-none dark:border-[#505851] dark:bg-[#383e39]"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      const val = senderInput.trim()
                      if (val && !prefs.important_senders.includes(val)) {
                        setPrefs({ ...prefs, important_senders: [...prefs.important_senders, val] })
                      }
                      setSenderInput('')
                    }}
                    className="h-8 rounded-md border border-[#d6ded8] bg-[#e8f0ea] px-3 text-[10px] font-bold text-[#2f5845] dark:border-[#455c4d] dark:bg-[#2d4035] dark:text-[#b8d8c4]"
                  >
                    Add
                  </button>
                </div>
                {prefs.important_senders.length > 0 && (
                  <div className="flex flex-wrap gap-1.5 pt-1">
                    {prefs.important_senders.map((sender) => (
                      <span
                        key={sender}
                        className="inline-flex items-center gap-1.5 rounded-full bg-[#e8f0ea] px-2.5 py-0.5 text-[9px] font-semibold text-[#2f5845] dark:bg-[#2d4035] dark:text-[#b8d8c4]"
                      >
                        {sender}
                        <button
                          type="button"
                          onClick={() =>
                            setPrefs({
                              ...prefs,
                              important_senders: prefs.important_senders.filter((s) => s !== sender),
                            })
                          }
                          aria-label={`Remove ${sender}`}
                          className="opacity-70 hover:opacity-100"
                        >
                          ×
                        </button>
                      </span>
                    ))}
                  </div>
                )}
              </div>

              <div className="space-y-2 border-t border-[#e8e4dc] pt-4 dark:border-[#454c46]">
                <div>
                  <strong className="text-[11px]">Priority topics (Importance · 20 pts)</strong>
                  <p className="text-[9px] text-[#858680]">
                    Add keywords or topics that represent high business impact for your inbox.
                  </p>
                </div>
                <div className="flex gap-2">
                  <input
                    value={topicInput}
                    onChange={(e) => setTopicInput(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault()
                        const val = topicInput.trim()
                        if (val && !prefs.important_topics.includes(val)) {
                          setPrefs({ ...prefs, important_topics: [...prefs.important_topics, val] })
                        }
                        setTopicInput('')
                      }
                    }}
                    placeholder="e.g. incident, board pack, renewal"
                    className="h-8 flex-1 rounded-md border border-[#dcd7cf] bg-[#faf8f5] px-2.5 text-[10px] outline-none dark:border-[#505851] dark:bg-[#383e39]"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      const val = topicInput.trim()
                      if (val && !prefs.important_topics.includes(val)) {
                        setPrefs({ ...prefs, important_topics: [...prefs.important_topics, val] })
                      }
                      setTopicInput('')
                    }}
                    className="h-8 rounded-md border border-[#d6ded8] bg-[#e8f0ea] px-3 text-[10px] font-bold text-[#2f5845] dark:border-[#455c4d] dark:bg-[#2d4035] dark:text-[#b8d8c4]"
                  >
                    Add
                  </button>
                </div>
                {prefs.important_topics.length > 0 && (
                  <div className="flex flex-wrap gap-1.5 pt-1">
                    {prefs.important_topics.map((topic) => (
                      <span
                        key={topic}
                        className="inline-flex items-center gap-1.5 rounded-full bg-[#e8f0ea] px-2.5 py-0.5 text-[9px] font-semibold text-[#2f5845] dark:bg-[#2d4035] dark:text-[#b8d8c4]"
                      >
                        {topic}
                        <button
                          type="button"
                          onClick={() =>
                            setPrefs({
                              ...prefs,
                              important_topics: prefs.important_topics.filter((t) => t !== topic),
                            })
                          }
                          aria-label={`Remove ${topic}`}
                          className="opacity-70 hover:opacity-100"
                        >
                          ×
                        </button>
                      </span>
                    ))}
                  </div>
                )}
              </div>
            </div>
          ) : section === 'Automations' ? (
            <div className="p-6">
              <div className="mb-4 flex items-center justify-between rounded-[11px] border border-[#d9e3dc] bg-[#e8efe9] p-4 dark:border-[#455c4d] dark:bg-[#2e3d34]">
                <div>
                  <span className="text-[8px] font-bold tracking-[1px] text-[#577260] dark:text-[#a8cbb6]">
                    CALM AUTOMATION
                  </span>
                  <h3 className="mt-1 font-serif text-[21px] font-medium">Active inbox rules</h3>
                  <p className="text-[10px] text-[#6d766f] dark:text-[#b2c7ba]">
                    Rules assist with flagging, drafting, and digesting without sending automatically.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setNewRuleOpen(!newRuleOpen)}
                  className="h-8 rounded-lg bg-[#2f5845] px-3 text-[10px] font-bold text-white dark:bg-[#3d6d54]"
                >
                  {newRuleOpen ? 'Cancel' : '+ Add rule'}
                </button>
              </div>

              {newRuleOpen && (
                <form onSubmit={createRule} className="mb-4 grid grid-cols-1 gap-2 rounded-lg bg-[#f3f0ea] p-3 sm:grid-cols-3 dark:bg-[#383e39]">
                  <input
                    required
                    value={newRuleName}
                    onChange={(e) => setNewRuleName(e.target.value)}
                    placeholder="Rule name"
                    className="h-8 rounded border border-[#dcd7cf] bg-white px-2.5 text-[10px] outline-none dark:border-[#505851] dark:bg-[#303632]"
                  />
                  <input
                    value={newRuleDesc}
                    onChange={(e) => setNewRuleDesc(e.target.value)}
                    placeholder="Description..."
                    className="h-8 rounded border border-[#dcd7cf] bg-white px-2.5 text-[10px] outline-none dark:border-[#505851] dark:bg-[#303632]"
                  />
                  <button type="submit" className="h-8 rounded bg-[#2f5845] text-[10px] font-bold text-white">
                    Create rule
                  </button>
                </form>
              )}

              <div className="divide-y divide-[#e9e5dd] dark:divide-[#454c46]">
                {automations.map((rule) => (
                  <div key={rule.id} className="flex items-center justify-between gap-3 py-3.5">
                    <div className="min-w-0 flex-1">
                      <strong className="block text-[11px] font-semibold">{rule.name}</strong>
                      <p className="mt-0.5 text-[10px] text-[#6e726e] dark:text-[#aeb6b0]">{rule.description}</p>
                      <span className="text-[8px] uppercase text-[#99968f]">
                        {rule.trigger_type} → {rule.action_type}
                      </span>
                    </div>
                    <div className="flex items-center gap-2.5">
                      <Toggle enabled={rule.is_enabled} onClick={() => toggleRule(rule)} />
                      <button
                        type="button"
                        onClick={() => deleteRule(rule.id)}
                        aria-label={`Delete ${rule.name}`}
                        className="grid h-7 w-7 place-items-center text-[#8b7067] hover:text-[#b44f30]"
                      >
                        <Icon name="trash" size={14} />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          ) : (
            <div className="space-y-4 p-6">
              <div className="flex items-center justify-between border-b border-[#e9e5dd] pb-3.5 dark:border-[#454c46]">
                <div>
                  <strong className="text-[11px]">Export my data</strong>
                  <p className="text-[9px] text-[#858680]">Download preferences, resources, and AI metadata as JSON.</p>
                </div>
                <button
                  type="button"
                  onClick={handleExport}
                  className="h-8 rounded-md border border-[#dcd8d0] bg-[#f8f6f2] px-3 text-[10px] font-bold text-[#42634f] dark:border-[#4b534c] dark:bg-[#383e39] dark:text-[#d1d7d2]"
                >
                  Request export
                </button>
              </div>

              <div className="flex items-center justify-between border-b border-[#e9e5dd] pb-3.5 dark:border-[#454c46]">
                <div>
                  <strong className="text-[11px] text-[#aa4d31] dark:text-[#f2ad95]">Clear AI learning history</strong>
                  <p className="text-[9px] text-[#858680]">Reset learned priority overrides without deleting emails.</p>
                </div>
                <button
                  type="button"
                  onClick={handleClearLearning}
                  className="h-8 rounded-md border border-[#e2c4ba] bg-[#fbefeb] px-3 text-[10px] font-bold text-[#ae4e31] dark:border-[#68483d] dark:bg-[#43312b]"
                >
                  Clear history
                </button>
              </div>

              <div className="flex items-center justify-between rounded-[9px] bg-[#e8f0ea] px-4 py-3 text-[#496653] dark:bg-[#2e3d34] dark:text-[#b8d8c4]">
                <div className="flex items-center gap-2.5">
                  <Icon name="lock" size={16} />
                  <div>
                    <strong className="block text-[10px]">Account security is healthy</strong>
                    <p className="text-[9px] opacity-80">Encrypted OAuth tokens · No stored mailbox passwords</p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => onNavigate('Accounts')}
                  className="text-[10px] font-bold hover:underline"
                >
                  Manage accounts
                </button>
              </div>
            </div>
          )}
        </section>
      </div>
    </>
  )
}
