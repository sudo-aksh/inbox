import type { EmailIntent, PriorityLevel } from '../types/api'

export function getInitials(name: string): string {
  const parts = name
    .trim()
    .split(/\s+/)
    .filter(Boolean)
  if (!parts.length) return 'IL'
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase()
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase()
}

export function formatRelativeTime(isoDate: string | null | undefined): string {
  if (!isoDate) return '—'
  const date = new Date(isoDate)
  if (Number.isNaN(date.getTime())) return isoDate

  const now = new Date()
  const diffMs = now.getTime() - date.getTime()
  const diffMins = Math.floor(diffMs / 60000)
  const diffHours = Math.floor(diffMs / 3600000)

  if (diffMins >= 0 && diffMins < 1) return 'Just now'
  if (diffMins >= 1 && diffMins < 60) return `${diffMins}m ago`
  if (diffHours >= 1 && diffHours < 24 && date.getDate() === now.getDate()) {
    return date.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
  }

  const yesterday = new Date(now)
  yesterday.setDate(now.getDate() - 1)
  if (
    date.getDate() === yesterday.getDate() &&
    date.getMonth() === yesterday.getMonth() &&
    date.getFullYear() === yesterday.getFullYear()
  ) {
    return 'Yesterday'
  }

  return date.toLocaleDateString([], { day: 'numeric', month: 'short' })
}

export function formatDateTime(isoDate: string | null | undefined): string {
  if (!isoDate) return '—'
  const date = new Date(isoDate)
  if (Number.isNaN(date.getTime())) return isoDate
  return date.toLocaleString([], {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  })
}

export function formatIntent(intent: EmailIntent | string | null | undefined): string {
  if (!intent) return 'General'
  const map: Record<string, string> = {
    approval_request: 'Approval request',
    incident_escalation: 'Incident escalation',
    client_request: 'Client request',
    question: 'Question',
    meeting: 'Meeting',
    fyi_newsletter: 'Newsletter / FYI',
  }
  return map[intent] || intent.replace(/_/g, ' ')
}

export function priorityBadgeClasses(priority: PriorityLevel | string | null | undefined): string {
  switch (priority) {
    case 'CRITICAL':
      return 'bg-[#fbece6] text-[#c45532] dark:bg-[#513127] dark:text-[#f2ad95]'
    case 'HIGH':
      return 'bg-[#fdf3e1] text-[#a76b13] dark:bg-[#493b21] dark:text-[#f0c778]'
    case 'MEDIUM':
      return 'bg-[#e8f0ea] text-[#355a45] dark:bg-[#2d4035] dark:text-[#a8cbb6]'
    case 'LOW':
    default:
      return 'bg-[#eeeae3] text-[#6d716c] dark:bg-[#383e39] dark:text-[#aab3ac]'
  }
}

export function firstName(fullName: string | undefined | null): string {
  if (!fullName) return 'Workspace'
  return fullName.trim().split(/\s+/)[0] || fullName
}
