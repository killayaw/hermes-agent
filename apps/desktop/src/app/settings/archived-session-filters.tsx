import { useMemo, useState } from 'react'

import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { useI18n } from '@/i18n'
import { sessionTitle } from '@/lib/chat-runtime'
import { cleanPath, comparisonPath, isContainedPath } from '@/lib/path-compare'
import type { SessionInfo } from '@/types/hermes'

import { settingsPagesCopy } from './settings-pages-copy'

export const ALL_ARCHIVED_WORKSPACES = 'all'
export const NO_ARCHIVED_WORKSPACE = 'none'

export interface ArchivedWorkspace {
  key: string
  path: string
  connectionId: string
  label: string
}

// The same absolute path on two gateways need not refer to the same folder.
// Profiles sharing a gateway and directory do refer to the same workspace.
function workspaceConnection(session: SessionInfo): string {
  return session.connection_id?.trim() || 'local'
}

export function archivedWorkspaces(sessions: SessionInfo[]): ArchivedWorkspace[] {
  const byKey = new Map<string, ArchivedWorkspace>()

  for (const session of sessions) {
    if (!session.cwd?.trim()) {
      continue
    }

    const path = cleanPath(session.cwd)
    const connectionId = workspaceConnection(session)
    const key = JSON.stringify([connectionId, comparisonPath(path)])

    if (!byKey.has(key)) {
      byKey.set(key, { key, path, connectionId, label: path })
    }
  }

  const workspaces = [...byKey.values()]
  const pathCounts = new Map<string, number>()

  for (const { path } of workspaces) {
    const key = comparisonPath(path)
    pathCounts.set(key, (pathCounts.get(key) ?? 0) + 1)
  }

  for (const workspace of workspaces) {
    if ((pathCounts.get(comparisonPath(workspace.path)) ?? 0) > 1) {
      workspace.label = `${workspace.path} · ${workspace.connectionId}`
    }
  }

  return workspaces.sort((a, b) => a.label.localeCompare(b.label))
}

export function filterArchivedSessions(
  sessions: SessionInfo[],
  query: string,
  workspaceKey: string,
  workspaces: ArchivedWorkspace[]
): SessionInfo[] {
  const text = query.trim().toLocaleLowerCase()
  const workspace = workspaces.find(option => option.key === workspaceKey)

  return sessions.filter(session => {
    if (!session.archived) {
      return false
    }
    if (workspaceKey === NO_ARCHIVED_WORKSPACE && session.cwd?.trim()) {
      return false
    }
    if (
      workspace &&
      (workspaceConnection(session) !== workspace.connectionId ||
        !session.cwd?.trim() ||
        !isContainedPath(workspace.path, session.cwd))
    ) {
      return false
    }

    return (
      !text || [sessionTitle(session), session.preview ?? ''].some(value => value.toLocaleLowerCase().includes(text))
    )
  })
}

export function useArchiveFilters(sessions: SessionInfo[]) {
  const [query, setQuery] = useState('')
  const [workspaceKey, setWorkspaceKey] = useState(ALL_ARCHIVED_WORKSPACES)
  const workspaces = useMemo(() => archivedWorkspaces(sessions), [sessions])
  const hasNoWorkspace = sessions.some(session => !session.cwd?.trim())
  const validWorkspace =
    workspaceKey === ALL_ARCHIVED_WORKSPACES ||
    (workspaceKey === NO_ARCHIVED_WORKSPACE ? hasNoWorkspace : workspaces.some(option => option.key === workspaceKey))
  const selectedWorkspace = validWorkspace ? workspaceKey : ALL_ARCHIVED_WORKSPACES

  if (!validWorkspace) {
    setWorkspaceKey(ALL_ARCHIVED_WORKSPACES)
  }

  const visibleSessions = useMemo(
    () => filterArchivedSessions(sessions, query, selectedWorkspace, workspaces),
    [sessions, query, selectedWorkspace, workspaces]
  )

  return {
    query,
    setQuery,
    selectedWorkspace,
    setWorkspaceKey,
    workspaces,
    hasNoWorkspace,
    visibleSessions,
    reset: () => {
      setQuery('')
      setWorkspaceKey(ALL_ARCHIVED_WORKSPACES)
    }
  }
}

export function ArchiveFilterControls({
  filters,
  total
}: {
  filters: ReturnType<typeof useArchiveFilters>
  total: number
}) {
  const { t, locale } = useI18n()
  const copy = settingsPagesCopy(locale).archiveChats

  return (
    <>
      <div className="flex flex-wrap items-center gap-2">
        <Input
          aria-label={copy.searchTitlesPreviews}
          className="min-w-36 flex-1"
          onChange={event => filters.setQuery(event.target.value)}
          placeholder={copy.searchTitlesPreviews}
          type="search"
          value={filters.query}
        />
        <Select onValueChange={filters.setWorkspaceKey} value={filters.selectedWorkspace}>
          <SelectTrigger aria-label={t.settings.sections.workspace} className="min-w-0 max-w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent className="max-w-[min(80vw,32rem)]">
            <SelectItem value={ALL_ARCHIVED_WORKSPACES}>{copy.allWorkspaces}</SelectItem>
            {filters.hasNoWorkspace && <SelectItem value={NO_ARCHIVED_WORKSPACE}>{t.sidebar.noWorkspace}</SelectItem>}
            {filters.workspaces.map(workspace => (
              <SelectItem key={workspace.key} title={workspace.label} value={workspace.key}>
                <span className="truncate">{workspace.label}</span>
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <p aria-live="polite" className="text-muted-foreground text-xs" role="status">
        {copy.matchingCount(filters.visibleSessions.length, total)}
      </p>
    </>
  )
}
