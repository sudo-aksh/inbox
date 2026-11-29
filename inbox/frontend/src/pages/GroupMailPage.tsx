import { useEffect, useState } from 'react'
import { api } from '../api/client'
import type { ComposeInitialData } from '../components/ComposeModal'
import { Icon } from '../components/Icons'
import { PageHeader } from '../components/PageHeader'
import { Toggle } from '../components/Toggle'
import type { AccountOut, MailGroupDetailOut, MailGroupSummaryOut } from '../types/api'
import { formatRelativeTime, getInitials } from '../utils/format'

export function GroupMailPage({
  activeAccount,
  accountsCount,
  refreshKey = 0,
  onOpenCompose,
  onOpenThread,
  onGlobalRefresh,
  onNotify,
}: {
  activeAccount: AccountOut | null
  accountsCount: number
  refreshKey?: number
  onOpenCompose: (data: ComposeInitialData) => void
  onOpenThread: (threadId: string) => void
  onGlobalRefresh: () => void
  onNotify: (msg: string) => void
}) {
  const [groups, setGroups] = useState<MailGroupSummaryOut[]>([])
  const [selectedGroupId, setSelectedGroupId] = useState<string | null>(null)
  const [groupDetail, setGroupDetail] = useState<MailGroupDetailOut | null>(null)
  const [section, setSection] = useState<'Conversations' | 'Members' | 'Group settings'>('Conversations')
  const [memberSearch, setMemberSearch] = useState('')
  const [creatingGroup, setCreatingGroup] = useState(false)
  const [newGroupName, setNewGroupName] = useState('')
  const [newGroupEmail, setNewGroupEmail] = useState('')
  const [addingMember, setAddingMember] = useState(false)
  const [newMemberName, setNewMemberName] = useState('')
  const [newMemberEmail, setNewMemberEmail] = useState('')
  const [newMemberRole, setNewMemberRole] = useState<'Owner' | 'Manager' | 'Member'>('Member')
  const [quickMessage, setQuickMessage] = useState('')
  const [sendingQuick, setSendingQuick] = useState(false)
  const [defaultAccountId, setDefaultAccountId] = useState<string | null>(null)

  // Settings form state
  const [editName, setEditName] = useState('')
  const [editEmail, setEditEmail] = useState('')
  const [editPrivate, setEditPrivate] = useState(true)
  const [editAllowReplies, setEditAllowReplies] = useState(true)
  const [editPolicy, setEditPolicy] = useState('Group owners')

  const loadGroups = async (preferredId?: string | null) => {
    try {
      const [list, accountList] = await Promise.all([api.listGroups(), api.listAccounts()])
      setGroups(list)
      const primary = accountList.find((a) => a.is_primary) || accountList[0]
      setDefaultAccountId(primary?.id ?? null)
      const nextId = preferredId && list.some((g) => g.id === preferredId) ? preferredId : list[0]?.id ?? null
      setSelectedGroupId(nextId)
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to load groups')
    }
  }

  const loadGroupDetail = async (groupId: string) => {
    try {
      const detail = await api.getGroupDetail(groupId)
      setGroupDetail(detail)
      setEditName(detail.name)
      setEditEmail(detail.email_address)
      setEditPrivate(detail.is_private)
      setEditAllowReplies(detail.allow_member_replies)
      setEditPolicy(detail.member_approval_policy)
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to load group details')
    }
  }

  useEffect(() => {
    void loadGroups(selectedGroupId)
  }, [refreshKey])

  useEffect(() => {
    if (selectedGroupId) {
      void loadGroupDetail(selectedGroupId)
    }
  }, [selectedGroupId, refreshKey])

  const handleCreateGroup = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!newGroupName.trim()) {
      onNotify('Enter a group name')
      return
    }
    if (newGroupEmail.trim() && !newGroupEmail.includes('@')) {
      onNotify('Enter a valid group email or leave blank to auto-generate')
      return
    }
    try {
      const created = await api.createGroup({
        name: newGroupName.trim(),
        email_address: newGroupEmail.trim() || undefined,
        is_private: true,
        allow_member_replies: true,
        member_approval_policy: 'Group owners',
      })
      setCreatingGroup(false)
      setNewGroupName('')
      setNewGroupEmail('')
      onNotify(`Created group ${created.name} — add frequent people in Members`)
      await loadGroups(created.id)
      onGlobalRefresh()
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not create group')
    }
  }

  const handleAddMember = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!selectedGroupId || !newMemberName.trim() || !newMemberEmail.includes('@')) {
      onNotify('Enter member name and valid email')
      return
    }
    try {
      await api.addGroupMember(selectedGroupId, {
        name: newMemberName.trim(),
        email: newMemberEmail.trim(),
        role: newMemberRole,
      })
      setAddingMember(false)
      setNewMemberName('')
      setNewMemberEmail('')
      onNotify('Member added to group')
      await loadGroupDetail(selectedGroupId)
      await loadGroups(selectedGroupId)
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not add member')
    }
  }

  const handleRoleChange = async (memberId: string, role: 'Owner' | 'Manager' | 'Member') => {
    if (!selectedGroupId) return
    try {
      await api.updateGroupMember(selectedGroupId, memberId, role)
      onNotify(`Member role updated to ${role}`)
      await loadGroupDetail(selectedGroupId)
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Role update failed')
    }
  }

  const handleRemoveMember = async (memberId: string) => {
    if (!selectedGroupId) return
    try {
      await api.removeGroupMember(selectedGroupId, memberId)
      onNotify('Member removed from group')
      await loadGroupDetail(selectedGroupId)
      await loadGroups(selectedGroupId)
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not remove member')
    }
  }

  const handleSaveSettings = async () => {
    if (!selectedGroupId) return
    try {
      await api.updateGroup(selectedGroupId, {
        name: editName.trim(),
        email_address: editEmail.trim(),
        is_private: editPrivate,
        allow_member_replies: editAllowReplies,
        member_approval_policy: editPolicy,
      })
      onNotify('Group settings saved')
      await loadGroupDetail(selectedGroupId)
      await loadGroups(selectedGroupId)
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not save group settings')
    }
  }

  const handleDeleteGroup = async () => {
    if (!selectedGroupId) return
    try {
      await api.deleteGroup(selectedGroupId)
      onNotify('Group deleted')
      setGroupDetail(null)
      await loadGroups()
      onGlobalRefresh()
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not delete group')
    }
  }

  const handleQuickSend = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!groupDetail || !quickMessage.trim()) return
    const senderAccountId = activeAccount?.id ?? defaultAccountId
    if (!senderAccountId) {
      onNotify('Connect an email account first in Accounts')
      return
    }
    const latestConv = groupDetail.conversations[0]
    setSendingQuick(true)
    try {
      const res = await api.sendEmail({
        account_id: senderAccountId,
        thread_id: latestConv?.thread_id ?? null,
        group_id: groupDetail.id,
        recipient_email: groupDetail.email_address,
        subject: latestConv
          ? /^re:/i.test(latestConv.subject)
            ? latestConv.subject
            : `Re: ${latestConv.subject}`
          : `[${groupDetail.name}] Team update`,
        body_text: quickMessage.trim(),
      })
      setQuickMessage('')
      const count = res.recipient_count ?? 1
      onNotify(
        res.delivery_mode === 'db_recorded'
          ? `Recorded in ${groupDetail.name} for ${count} member${count === 1 ? '' : 's'} (connect OAuth to send externally)`
          : count > 1
            ? `Sent individual emails to ${count} members of ${groupDetail.name}`
            : `Sent to ${res.delivered_recipients?.[0] || groupDetail.email_address}`,
      )
      await loadGroupDetail(groupDetail.id)
      await loadGroups(groupDetail.id)
      onGlobalRefresh()
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not send group message')
    } finally {
      setSendingQuick(false)
    }
  }

  const visibleMembers = (groupDetail?.members ?? []).filter((m) =>
    `${m.name} ${m.email}`.toLowerCase().includes(memberSearch.toLowerCase()),
  )

  return (
    <>
      <PageHeader page="Group mail" activeAccount={activeAccount} accountsCount={accountsCount} />

      <div className="grid grid-cols-1 items-start gap-3.5 lg:grid-cols-[245px_minmax(0,1fr)]">
        <aside className="rounded-[12px] border border-[#e5e0d8] bg-[#fcfbf9] p-2.5 dark:border-[#454c46] dark:bg-[#303632]">
          <div className="mb-1.5 flex items-center justify-between border-b border-[#ebe7df] px-1.5 pt-1.5 pb-3 dark:border-[#454c46]">
            <div>
              <span className="block text-[7px] font-bold tracking-[0.9px] text-[#8e8b84]">MY GROUPS</span>
              <strong className="font-serif text-[16px] font-medium">{groups.length} groups</strong>
            </div>
            <button
              type="button"
              onClick={() => setCreatingGroup(!creatingGroup)}
              className="grid h-7 w-7 place-items-center rounded-[7px] border border-[#ded9d1] bg-[#f7f5f1] text-[#3e614d] dark:border-[#4b534c] dark:bg-[#383e39] dark:text-[#8fbaa0]"
            >
              <Icon name={creatingGroup ? 'close' : 'plus'} size={14} />
            </button>
          </div>

          {creatingGroup && (
            <form onSubmit={handleCreateGroup} className="mb-2 space-y-2 rounded-lg bg-[#f4f2ed] p-2.5 dark:bg-[#383e39]">
              <input
                value={newGroupName}
                onChange={(e) => setNewGroupName(e.target.value)}
                placeholder="Group name"
                className="h-7 w-full rounded border border-[#dcd7cf] bg-white px-2 text-[10px] outline-none dark:border-[#505851] dark:bg-[#303632]"
              />
              <input
                type="email"
                value={newGroupEmail}
                onChange={(e) => setNewGroupEmail(e.target.value)}
                placeholder="Optional group email (blank = auto)"
                className="h-7 w-full rounded border border-[#dcd7cf] bg-white px-2 text-[10px] outline-none dark:border-[#505851] dark:bg-[#303632]"
              />
              <button
                type="submit"
                className="h-7 w-full rounded bg-[#2f5845] text-[10px] font-bold text-white"
              >
                Create group
              </button>
            </form>
          )}

          <div className="space-y-0.5">
            {groups.map((group) => (
              <button
                type="button"
                key={group.id}
                onClick={() => {
                  setSelectedGroupId(group.id)
                  setSection('Conversations')
                  setMemberSearch('')
                }}
                className={`flex min-h-[51px] w-full items-center gap-2.5 rounded-[8px] px-2 py-1.5 text-left transition ${
                  selectedGroupId === group.id
                    ? 'bg-[#e9f0eb] dark:bg-[#2d3a32]'
                    : 'hover:bg-[#e9f0eb]/60 dark:hover:bg-[#2d3a32]/60'
                }`}
              >
                <span className="grid h-[30px] w-[30px] shrink-0 place-items-center rounded-[8px] bg-[#e2e9e4] text-[9px] font-bold text-[#3d604c] dark:bg-[#35493d] dark:text-[#d8e7dd]">
                  {group.initials}
                </span>
                <div className="min-w-0 flex-1">
                  <strong className="block truncate text-[10px] font-semibold">{group.name}</strong>
                  <small className="block text-[8px] text-[#898983]">{group.member_count} members</small>
                </div>
                {group.unread_count > 0 && (
                  <b className="grid h-[18px] min-w-[18px] place-items-center rounded-full bg-[#d96b43] px-1 text-[8px] text-white">
                    {group.unread_count}
                  </b>
                )}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={() => setCreatingGroup(true)}
            className="mt-2 flex h-9 w-full items-center justify-center gap-1.5 rounded-[8px] border border-dashed border-[#cfd7d1] bg-[#f8faf8] text-[9px] font-bold text-[#426650] dark:border-[#4b534c] dark:bg-[#383e39] dark:text-[#8fbaa0]"
          >
            <Icon name="plus" size={13} /> Create a group
          </button>
        </aside>

        <section className="overflow-hidden rounded-[12px] border border-[#e5e0d8] bg-[#fcfbf9] dark:border-[#454c46] dark:bg-[#303632]">
          {!groupDetail ? (
            <div className="p-12 text-center text-[11px] text-[#777a74]">Select or create a group to view conversations.</div>
          ) : (
            <>
              <header className="flex min-h-[92px] flex-wrap items-center gap-3 border-b border-[#e7e3db] px-5 py-4 dark:border-[#454c46]">
                <div className="grid h-[45px] w-[45px] shrink-0 place-items-center rounded-[12px] bg-[#dce9df] font-serif text-[14px] font-semibold text-[#355a45] dark:bg-[#35493d] dark:text-[#d8e7dd]">
                  {groupDetail.initials}
                </div>
                <div className="min-w-0 flex-1">
                  <span className="text-[7px] font-bold tracking-[0.9px] text-[#6d8577]">GROUP MAIL</span>
                  <h2 className="mt-1 font-serif text-[23px] font-medium leading-none">{groupDetail.name}</h2>
                  <p className="mt-1 text-[9px] text-[#81827c]">
                    {groupDetail.email_address} · {groupDetail.members.length} members
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() =>
                    onOpenCompose({
                      accountId: activeAccount?.id ?? defaultAccountId ?? undefined,
                      groupId: groupDetail.id,
                      recipientEmail: groupDetail.email_address,
                      subject: `[${groupDetail.name}] `,
                      mode: 'compose',
                    })
                  }
                  className="flex h-9 items-center gap-1.5 rounded-lg bg-[#2f5845] px-3.5 text-[10px] font-bold text-white hover:bg-[#234334] dark:bg-[#3d6d54]"
                >
                  <Icon name="plus" size={14} /> New group message
                </button>
              </header>

              <div className="flex h-[43px] items-end gap-5 border-b border-[#e7e3db] px-5 dark:border-[#454c46]">
                {(['Conversations', 'Members', 'Group settings'] as const).map((tabName) => (
                  <button
                    type="button"
                    key={tabName}
                    onClick={() => setSection(tabName)}
                    className={`h-[37px] border-b-2 text-[10px] transition ${
                      section === tabName
                        ? 'border-[#2f5845] font-bold text-[#2f5845] dark:border-[#8fbaa0] dark:text-[#8fbaa0]'
                        : 'border-transparent text-[#757873] dark:text-[#aeb6b0]'
                    }`}
                  >
                    {tabName}
                  </button>
                ))}
              </div>

              {section === 'Conversations' && (
                <div>
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#ebe7df] bg-[#f4f7f5] px-4 py-2 text-[10px] text-[#4c5b52] dark:border-[#454c46] dark:bg-[#2b3831] dark:text-[#b8d8c4]">
                    <span>
                      Sending to <strong>{groupDetail.name}</strong> delivers an{' '}
                      <strong>individual email to each member</strong> (
                      {Math.max(0, groupDetail.members.length - 1)} recipient
                      {groupDetail.members.length - 1 === 1 ? '' : 's'}).
                    </span>
                    {groupDetail.members.length <= 1 && (
                      <button
                        type="button"
                        onClick={() => {
                          setSection('Members')
                          setAddingMember(true)
                        }}
                        className="font-bold text-[#2f5845] underline dark:text-[#8fbaa0]"
                      >
                        + Add members
                      </button>
                    )}
                  </div>
                  <form
                    onSubmit={handleQuickSend}
                    className="flex items-center gap-2 border-b border-[#ebe7df] bg-[#f8f6f2] px-4 py-2.5 dark:border-[#454c46] dark:bg-[#363c37]"
                  >
                    <input
                      value={quickMessage}
                      onChange={(e) => setQuickMessage(e.target.value)}
                      placeholder={`Message ${groupDetail.name} (${groupDetail.email_address})...`}
                      className="h-8 flex-1 rounded-lg border border-[#dfd9ce] bg-white px-3 text-[11px] outline-none focus:border-[#2f5845] dark:border-[#4b534c] dark:bg-[#303632] dark:text-[#edf1ee]"
                    />
                    <button
                      type="submit"
                      disabled={sendingQuick || !quickMessage.trim()}
                      className="h-8 rounded-lg bg-[#2f5845] px-3.5 text-[10px] font-bold text-white hover:bg-[#234334] disabled:opacity-50 dark:bg-[#3d6d54]"
                    >
                      {sendingQuick ? 'Sending...' : 'Send'}
                    </button>
                  </form>

                  <div className="divide-y divide-[#ebe7df] dark:divide-[#454c46]">
                  {groupDetail.conversations.length === 0 ? (
                    <div className="p-10 text-center text-[11px] text-[#777a74]">No conversations in this group yet.</div>
                  ) : (
                    groupDetail.conversations.map((email) => (
                      <button
                        type="button"
                        key={email.id}
                        onClick={() => onOpenThread(email.thread_id)}
                        className="relative flex min-h-[76px] w-full items-start gap-3 px-4 py-3 text-left transition hover:bg-[#f5f8f6] dark:hover:bg-[#39443d]"
                      >
                        <span className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-[#eeeae3] text-[9px] font-bold text-[#666a65] dark:bg-[#3b423c] dark:text-[#d5dcd7]">
                          {getInitials(email.sender_name)}
                        </span>
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center justify-between gap-2">
                            <strong className="text-[10px] font-semibold text-[#4c514d] dark:text-[#edf1ee]">
                              {email.sender_name}
                            </strong>
                            <time className="text-[9px] text-[#94928c]">{formatRelativeTime(email.received_at)}</time>
                          </div>
                          <h3 className="mt-1 font-serif text-[15px] font-semibold">{email.subject}</h3>
                          <p className="mt-0.5 truncate text-[10px] text-[#737872] dark:text-[#b2bbb4]">
                            {email.ai_summary_short || email.snippet}
                          </p>
                        </div>
                        {!email.is_read && <i className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-[#d96b43]" />}
                      </button>
                    ))
                  )}
                  </div>
                </div>
              )}

              {section === 'Members' && (
                <div className="p-4">
                  <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                    <label className="flex h-8 w-[230px] items-center gap-2 rounded-lg border border-[#e0dbd3] bg-[#f8f6f2] px-2.5 text-[#8a8b85] dark:border-[#4b534c] dark:bg-[#383e39]">
                      <Icon name="search" size={13} />
                      <input
                        value={memberSearch}
                        onChange={(e) => setMemberSearch(e.target.value)}
                        placeholder="Search members..."
                        className="w-full bg-transparent text-[10px] outline-none"
                      />
                    </label>
                    <button
                      type="button"
                      onClick={() => setAddingMember(!addingMember)}
                      className="flex h-8 items-center gap-1 rounded-md bg-[#2f5845] px-3 text-[10px] font-bold text-white dark:bg-[#3d6d54]"
                    >
                      <Icon name={addingMember ? 'close' : 'plus'} size={13} /> {addingMember ? 'Cancel' : 'Add member'}
                    </button>
                  </div>

                  {addingMember && (
                    <form onSubmit={handleAddMember} className="mb-3 grid grid-cols-1 gap-2 rounded-lg bg-[#f3f0ea] p-3 sm:grid-cols-4 dark:bg-[#383e39]">
                      <input
                        value={newMemberName}
                        onChange={(e) => setNewMemberName(e.target.value)}
                        placeholder="Full name"
                        className="h-8 rounded border border-[#dcd7cf] bg-white px-2 text-[10px] outline-none dark:border-[#505851] dark:bg-[#303632]"
                      />
                      <input
                        type="email"
                        value={newMemberEmail}
                        onChange={(e) => setNewMemberEmail(e.target.value)}
                        placeholder="email@company.com"
                        className="h-8 rounded border border-[#dcd7cf] bg-white px-2 text-[10px] outline-none dark:border-[#505851] dark:bg-[#303632]"
                      />
                      <select
                        value={newMemberRole}
                        onChange={(e) => setNewMemberRole(e.target.value as 'Owner' | 'Manager' | 'Member')}
                        className="h-8 rounded border border-[#dcd7cf] bg-white px-2 text-[10px] outline-none dark:border-[#505851] dark:bg-[#303632]"
                      >
                        <option value="Member">Member</option>
                        <option value="Manager">Manager</option>
                        <option value="Owner">Owner</option>
                      </select>
                      <button type="submit" className="h-8 rounded bg-[#2f5845] text-[10px] font-bold text-white">
                        Save member
                      </button>
                    </form>
                  )}

                  <div className="grid grid-cols-[1fr_110px_40px] bg-[#f3f0eb] px-10 py-2 text-[8px] font-bold tracking-[0.8px] text-[#96938c] dark:bg-[#383e39]">
                    <span>MEMBER</span>
                    <span>ROLE</span>
                    <span>ACTION</span>
                  </div>

                  <div className="divide-y divide-[#ebe7df] dark:divide-[#454c46]">
                    {visibleMembers.map((member) => (
                      <div key={member.id} className="grid grid-cols-[31px_1fr_110px_40px] items-center gap-2.5 px-2 py-2.5">
                        <span className="grid h-8 w-8 place-items-center rounded-full bg-[#eeeae3] text-[9px] font-bold text-[#666a65] dark:bg-[#3b423c] dark:text-[#d5dcd7]">
                          {getInitials(member.name)}
                        </span>
                        <div className="min-w-0">
                          <strong className="block truncate text-[10px] font-semibold">{member.name}</strong>
                          <small className="block truncate text-[8px] text-[#888983]">{member.email}</small>
                        </div>
                        <select
                          value={member.role}
                          onChange={(e) => handleRoleChange(member.id, e.target.value as 'Owner' | 'Manager' | 'Member')}
                          className="h-7 rounded border border-[#e1dcd4] bg-[#f8f6f2] px-1.5 text-[9px] outline-none dark:border-[#4b534c] dark:bg-[#383e39]"
                        >
                          <option value="Owner">Owner</option>
                          <option value="Manager">Manager</option>
                          <option value="Member">Member</option>
                        </select>
                        <button
                          type="button"
                          disabled={member.role === 'Owner'}
                          onClick={() => handleRemoveMember(member.id)}
                          aria-label={`Remove ${member.name}`}
                          className="grid h-7 w-7 place-items-center text-[#8b7067] hover:text-[#b44f30] disabled:opacity-25"
                        >
                          <Icon name="trash" size={14} />
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {section === 'Group settings' && (
                <div className="space-y-5 p-5">
                  <div className="space-y-3 border-b border-[#e8e4dc] pb-4 dark:border-[#454c46]">
                    <span className="block text-[8px] font-bold tracking-[0.9px] text-[#8d8a84]">GROUP DETAILS</span>
                    <label className="grid grid-cols-[150px_1fr] items-center gap-4 text-[10px] font-semibold">
                      Group name
                      <input
                        value={editName}
                        onChange={(e) => setEditName(e.target.value)}
                        className="h-8 rounded-md border border-[#dfdad2] bg-[#faf8f5] px-2.5 text-[10px] outline-none dark:border-[#505851] dark:bg-[#383e39]"
                      />
                    </label>
                    <label className="grid grid-cols-[150px_1fr] items-center gap-4 text-[10px] font-semibold">
                      Group email
                      <input
                        value={editEmail}
                        onChange={(e) => setEditEmail(e.target.value)}
                        className="h-8 rounded-md border border-[#dfdad2] bg-[#faf8f5] px-2.5 text-[10px] outline-none dark:border-[#505851] dark:bg-[#383e39]"
                      />
                    </label>
                  </div>

                  <div className="space-y-3 border-b border-[#e8e4dc] pb-4 dark:border-[#454c46]">
                    <span className="block text-[8px] font-bold tracking-[0.9px] text-[#8d8a84]">MEMBERSHIP &amp; DELIVERY</span>
                    <div className="flex items-center justify-between py-1">
                      <div>
                        <strong className="text-[10px] font-semibold">Private group</strong>
                        <p className="text-[9px] text-[#868781]">Only approved members can view conversations.</p>
                      </div>
                      <Toggle enabled={editPrivate} onClick={() => setEditPrivate(!editPrivate)} />
                    </div>
                    <div className="flex items-center justify-between py-1">
                      <div>
                        <strong className="text-[10px] font-semibold">Allow member replies</strong>
                        <p className="text-[9px] text-[#868781]">Members can reply to the entire group.</p>
                      </div>
                      <Toggle enabled={editAllowReplies} onClick={() => setEditAllowReplies(!editAllowReplies)} />
                    </div>
                    <label className="grid grid-cols-[150px_1fr] items-center gap-4 text-[10px] font-semibold">
                      New member approval
                      <select
                        value={editPolicy}
                        onChange={(e) => setEditPolicy(e.target.value)}
                        className="h-8 rounded-md border border-[#dfdad2] bg-[#faf8f5] px-2.5 text-[10px] outline-none dark:border-[#505851] dark:bg-[#383e39]"
                      >
                        <option>Group owners</option>
                        <option>Group managers</option>
                        <option>Anyone in the group</option>
                      </select>
                    </label>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <button
                      type="button"
                      onClick={handleDeleteGroup}
                      className="h-8 rounded-md border border-[#dfbfb4] bg-[#fcf6f3] px-3 text-[10px] font-bold text-[#b44f30] dark:border-[#68483d] dark:bg-[#43312b]"
                    >
                      Delete group
                    </button>
                    <div className="flex gap-2">
                      <button
                        type="button"
                        onClick={() => setSection('Conversations')}
                        className="h-8 rounded-md border border-[#dfdad1] bg-[#faf8f5] px-3 text-[10px] font-semibold dark:border-[#4b534c] dark:bg-[#383e39]"
                      >
                        Cancel
                      </button>
                      <button
                        type="button"
                        onClick={handleSaveSettings}
                        className="h-8 rounded-md bg-[#2f5845] px-4 text-[10px] font-bold text-white dark:bg-[#3d6d54]"
                      >
                        Save group settings
                      </button>
                    </div>
                  </div>
                </div>
              )}
            </>
          )}
        </section>
      </div>
    </>
  )
}
