// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { $apiRequestScope } from '@/api/client'
import { setSessionArchived } from '@/hermes'
import { en } from '@/i18n/en'
import { rememberArchivedSession, resetArchiveUndoHistory, takeLastArchivedSession } from '@/store/archive-undo'
import { $messagingSessions, $sessions, setMessagingSessions, setSessions } from '@/store/session'
import type { SessionInfo } from '@/types/hermes'

import { SessionsSettings } from './sessions-settings'
import { settingsPagesCopy } from './settings-pages-copy'

vi.mock('@/i18n', () => ({
  isBundledLocale: (locale: string) => locale === 'en',
  useI18n: () => ({ locale: 'en', t: en })
}))

vi.mock('@/hermes', async importOriginal => ({
  ...(await importOriginal<Record<string, unknown>>()),
  getHermesConfigRecord: vi.fn().mockResolvedValue({ config: {} }),
  setSessionArchived: vi.fn().mockResolvedValue(undefined)
}))

// The settings page loads its archived list through the paginating store helper,
// which reads the sessions API module directly — mock that seam, not the barrel.
const listEveryArchivedSession = vi.hoisted(() => vi.fn())

vi.mock('@/store/sidebar-archive', async importOriginal => ({
  ...(await importOriginal<Record<string, unknown>>()),
  listEveryArchivedSession
}))

const selectDesktopPaths = vi.hoisted(() => vi.fn())

vi.mock('@/lib/desktop-fs', async importOriginal => ({
  ...(await importOriginal<Record<string, unknown>>()),
  selectDesktopPaths
}))

const archivedMatrixSession = {
  archived: true,
  ended_at: null,
  id: 'matrix-1',
  input_tokens: 0,
  is_active: false,
  last_active: 1,
  message_count: 2,
  model: null,
  output_tokens: 0,
  preview: null,
  source: 'matrix',
  started_at: 1,
  title: 'archived room',
  tool_call_count: 0
} as SessionInfo

beforeEach(() => {
  setSessions([])
  setMessagingSessions([])
  listEveryArchivedSession.mockReset().mockResolvedValue([archivedMatrixSession])
})

afterEach(() => {
  cleanup()
  resetArchiveUndoHistory()
  $apiRequestScope.set({ connectionId: null, profile: null })
})

describe('SessionsSettings unarchive', () => {
  it('restores a messaging-source session into $messagingSessions, not $sessions', async () => {
    render(<SessionsSettings />)
    fireEvent.click(await screen.findByRole('button', { name: settingsPagesCopy('en').archiveChats.view }))
    const button = await screen.findByRole('button', { name: en.settings.sessions.unarchive })

    await act(async () => fireEvent.click(button))

    await waitFor(() => expect(setSessionArchived).toHaveBeenCalledWith('matrix-1', false, undefined))
    expect($messagingSessions.get().map(session => session.id)).toEqual(['matrix-1'])
    expect($messagingSessions.get()[0]?.archived).toBe(false)
    expect($sessions.get()).toEqual([])
  })

  it('routes archived restore for a remote-only profile to its owning connectionId, not local', async () => {
    listEveryArchivedSession.mockResolvedValue([
      {
        ...archivedMatrixSession,
        connection_id: 'remote-b',
        id: 'remote-archived-1',
        profile: 'agent-a',
        source: 'desktop',
        title: 'Remote archived chat'
      }
    ])

    render(<SessionsSettings />)
    fireEvent.click(await screen.findByRole('button', { name: settingsPagesCopy('en').archiveChats.view }))
    const button = await screen.findByRole('button', { name: en.settings.sessions.unarchive })

    await act(async () => fireEvent.click(button))

    await waitFor(() =>
      expect(setSessionArchived).toHaveBeenCalledWith('remote-archived-1', false, {
        connectionId: 'remote-b',
        profile: 'agent-a'
      })
    )
  })

  it('removes only the restored owner copy when two gateways share an archived session id', async () => {
    listEveryArchivedSession.mockResolvedValue([
      {
        ...archivedMatrixSession,
        connection_id: 'local',
        id: 'shared-arch-1',
        profile: 'default',
        source: 'desktop',
        title: 'Local archived copy'
      },
      {
        ...archivedMatrixSession,
        connection_id: 'remote-b',
        id: 'shared-arch-1',
        profile: 'agent-a',
        source: 'desktop',
        title: 'Remote archived copy'
      }
    ])

    for (const connectionId of ['local', 'remote-b']) {
      const profile = connectionId === 'local' ? 'default' : 'agent-a'
      const row = { ...archivedMatrixSession, connection_id: connectionId, id: 'shared-arch-1', profile }

      rememberArchivedSession({ row, sessionId: row.id })
    }

    render(<SessionsSettings />)
    fireEvent.click(await screen.findByRole('button', { name: settingsPagesCopy('en').archiveChats.view }))
    const buttons = await screen.findAllByRole('button', { name: en.settings.sessions.unarchive })
    expect(buttons).toHaveLength(2)

    await act(async () => fireEvent.click(buttons[1]!))

    await waitFor(() =>
      expect(setSessionArchived).toHaveBeenCalledWith('shared-arch-1', false, {
        connectionId: 'remote-b',
        profile: 'agent-a'
      })
    )
    expect(screen.queryByText('Remote archived copy')).toBeNull()
    expect(screen.getByText('Local archived copy')).toBeTruthy()
    expect(takeLastArchivedSession()?.row?.connection_id).toBe('local')
    expect(takeLastArchivedSession()).toBeUndefined()
  })
})

describe('SessionsSettings archive load', () => {
  it('reads the archive only when View archive opens it, and keeps the page up meanwhile', async () => {
    let resolveRows: (rows: SessionInfo[]) => void = () => undefined
    listEveryArchivedSession.mockReset().mockReturnValue(new Promise(resolve => (resolveRows = resolve)))
    const copy = settingsPagesCopy('en').archiveChats

    render(<SessionsSettings />)
    const view = await screen.findByRole('button', { name: copy.view })

    expect(listEveryArchivedSession).not.toHaveBeenCalled()

    fireEvent.click(view)

    expect(listEveryArchivedSession).toHaveBeenCalledTimes(1)
    expect(screen.getByRole('button', { name: copy.hide })).toBeTruthy()

    await act(async () => resolveRows([archivedMatrixSession]))

    expect(await screen.findByText('archived room')).toBeTruthy()
    expect(listEveryArchivedSession).toHaveBeenCalledTimes(1)
  })

  it('keeps a read that Hide interrupted, so the next View shows its rows without reading again', async () => {
    let resolveRows: (rows: SessionInfo[]) => void = () => undefined
    listEveryArchivedSession.mockReset().mockReturnValue(new Promise(resolve => (resolveRows = resolve)))
    const copy = settingsPagesCopy('en').archiveChats

    render(<SessionsSettings />)
    fireEvent.click(await screen.findByRole('button', { name: copy.view }))
    fireEvent.click(screen.getByRole('button', { name: copy.hide }))

    await act(async () => resolveRows([archivedMatrixSession]))
    fireEvent.click(screen.getByRole('button', { name: copy.view }))

    expect(await screen.findByText('archived room')).toBeTruthy()
    expect(listEveryArchivedSession).toHaveBeenCalledTimes(1)
  })
})

describe('SessionsSettings archive filters', () => {
  beforeEach(() => {
    Element.prototype.scrollIntoView = vi.fn()
  })

  const copy = settingsPagesCopy('en').archiveChats
  const archiveRow = (id: string, title: string, cwd: string, preview = ''): SessionInfo => ({
    ...archivedMatrixSession,
    cwd,
    id,
    title,
    preview,
    source: 'desktop'
  })
  const rows = [
    archiveRow('alpha', 'Batch report', '/home/alpha/project', 'Daily inventory'),
    archiveRow('nested', 'Nested work', '/home/alpha/project/sub', 'Batch notes'),
    archiveRow('beta', 'Other work', '/home/beta/project', 'Other inventory'),
    archiveRow('neighbour', 'Neighbour work', '/home/alpha/project-copy'),
    archiveRow('unfiled', 'Unfiled work', ''),
    { ...archiveRow('live', 'Live work', '/home/live'), archived: false }
  ]

  async function openArchive() {
    render(<SessionsSettings />)
    fireEvent.click(await screen.findByRole('button', { name: copy.view }))
    await screen.findByRole('searchbox', { name: copy.searchTitlesPreviews })
  }

  async function pickWorkspace(name: string) {
    fireEvent.click(screen.getByRole('combobox', { name: en.settings.sections.workspace }))
    fireEvent.click(await screen.findByRole('option', { name }))
  }

  it('searches title and preview, combines with a full-path workspace, and reports no results', async () => {
    listEveryArchivedSession.mockResolvedValue(rows)
    await openArchive()

    expect(screen.getByText(copy.matchingCount(5, 5))).toBeTruthy()
    expect(screen.queryByText('Live work')).toBeNull()
    const search = screen.getByRole('searchbox', { name: copy.searchTitlesPreviews })
    fireEvent.change(search, { target: { value: '  BATCH  ' } })
    expect(screen.getByText('Batch report')).toBeTruthy()
    expect(screen.getByText('Nested work')).toBeTruthy()
    expect(screen.queryByText('Other work')).toBeNull()
    expect(screen.getByText(copy.matchingCount(2, 5))).toBeTruthy()

    await pickWorkspace('/home/beta/project')
    expect(screen.getByText(en.sidebar.noFilterMatches)).toBeTruthy()
    expect(screen.queryByText(en.settings.sessions.emptyArchivedTitle)).toBeNull()
    expect(screen.getByText(copy.matchingCount(0, 5))).toBeTruthy()

    fireEvent.change(search, { target: { value: '' } })
    expect(screen.getByText('Other work')).toBeTruthy()
    expect(screen.queryByText('Batch report')).toBeNull()

    await pickWorkspace('/home/alpha/project')
    expect(screen.getByText('Batch report')).toBeTruthy()
    expect(screen.getByText('Nested work')).toBeTruthy()
    expect(screen.queryByText('Neighbour work')).toBeNull()
    expect(screen.queryByText('Other work')).toBeNull()
    expect(screen.getByText(copy.matchingCount(2, 5))).toBeTruthy()

    await pickWorkspace(en.sidebar.noWorkspace)
    expect(screen.getByText('Unfiled work')).toBeTruthy()
    expect(screen.getByText(copy.matchingCount(1, 5))).toBeTruthy()
    await pickWorkspace(copy.allWorkspaces)
    expect(screen.getByText(copy.matchingCount(5, 5))).toBeTruthy()
    expect(listEveryArchivedSession).toHaveBeenCalledTimes(1)
  })

  it('distinguishes identical directories on different gateways', async () => {
    listEveryArchivedSession.mockResolvedValue([
      { ...rows[0], connection_id: 'gateway-a' },
      { ...rows[2], connection_id: 'gateway-b', cwd: rows[0].cwd }
    ])
    await openArchive()
    await pickWorkspace('/home/alpha/project · gateway-b')
    expect(screen.getByText('Other work')).toBeTruthy()
    expect(screen.queryByText('Batch report')).toBeNull()
  })

  it('restores only a filtered row and resets a now-unavailable workspace', async () => {
    listEveryArchivedSession.mockResolvedValue(rows)
    await openArchive()
    await pickWorkspace('/home/beta/project')
    expect(screen.getByText(copy.matchingCount(1, 5))).toBeTruthy()
    await act(async () => fireEvent.click(screen.getByRole('button', { name: en.settings.sessions.unarchive })))

    await waitFor(() => expect(setSessionArchived).toHaveBeenCalledWith('beta', false, undefined))
    expect(screen.queryByText('Other work')).toBeNull()
    expect(screen.getByText('Batch report')).toBeTruthy()
    expect(screen.getByText(copy.matchingCount(4, 4))).toBeTruthy()
  })

  it('clears the old archive rows and filters on a connection/profile scope change', async () => {
    listEveryArchivedSession.mockResolvedValueOnce(rows).mockResolvedValueOnce([rows[2]])
    await openArchive()
    fireEvent.change(screen.getByRole('searchbox', { name: copy.searchTitlesPreviews }), { target: { value: 'Batch' } })
    await act(async () => $apiRequestScope.set({ connectionId: 'other', profile: 'worker' }))

    expect(screen.queryByText('Batch report')).toBeNull()
    fireEvent.click(await screen.findByRole('button', { name: copy.view }))
    expect(await screen.findByText('Other work')).toBeTruthy()
    expect((screen.getByRole('searchbox', { name: copy.searchTitlesPreviews }) as HTMLInputElement).value).toBe('')
    expect(screen.getByText(copy.matchingCount(1, 1))).toBeTruthy()
    expect(listEveryArchivedSession).toHaveBeenCalledTimes(2)
  })

  it('keeps the true empty archive distinct from a filtered empty archive', async () => {
    listEveryArchivedSession.mockResolvedValue([])
    render(<SessionsSettings />)
    fireEvent.click(await screen.findByRole('button', { name: copy.view }))
    expect(await screen.findByText(en.settings.sessions.emptyArchivedTitle)).toBeTruthy()
    expect(screen.queryByText(en.sidebar.noFilterMatches)).toBeNull()
  })
})

describe('SessionsSettings archive deep link', () => {
  it('opens the archive once for a link to a chat it does not list, then lets Hide close it', async () => {
    render(
      <MemoryRouter initialEntries={['/settings?tab=sessions&session=not-archived']}>
        <SessionsSettings />
      </MemoryRouter>
    )
    const copy = settingsPagesCopy('en').archiveChats

    fireEvent.click(await screen.findByRole('button', { name: copy.hide }))

    expect(await screen.findByRole('button', { name: copy.view })).toBeTruthy()
    expect(screen.queryByRole('button', { name: en.settings.sessions.unarchive })).toBeNull()
  })
})

describe('SessionsSettings default directory in a browser tab', () => {
  afterEach(() => {
    delete document.documentElement.dataset.hermesDesktopHost
    Reflect.deleteProperty(window, 'hermesDesktop')
  })

  it('picks through the server folder browser instead of the native dialog', async () => {
    document.documentElement.dataset.hermesDesktopHost = 'browser'

    const settings = {
      getDefaultProjectDir: vi.fn().mockResolvedValue({ defaultLabel: 'Server workspace', dir: null, resolvedCwd: '' }),
      pickDefaultProjectDir: vi.fn().mockResolvedValue({ canceled: true, dir: null }),
      setDefaultProjectDir: vi.fn(async (dir: null | string) => ({ dir }))
    }

    Object.assign(window, { hermesDesktop: { settings } })
    selectDesktopPaths.mockReset().mockResolvedValue(['/srv/work'])

    render(<SessionsSettings subpage="default-directory" />)
    const button = await screen.findByRole('button', { name: en.common.choose })

    await act(async () => fireEvent.click(button))

    await waitFor(() => expect(settings.setDefaultProjectDir).toHaveBeenCalledWith('/srv/work'))
    expect(selectDesktopPaths).toHaveBeenCalledWith(expect.objectContaining({ directories: true }))
    expect(settings.pickDefaultProjectDir).not.toHaveBeenCalled()
  })
})
