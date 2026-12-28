import { ThreadPrimitive } from '@assistant-ui/react'
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'

import { chatMessagesEquivalent } from '@/app/session/hooks/use-session-actions/message-equivalence'
import { I18nProvider } from '@/i18n'
import { toChatMessages } from '@/lib/chat-messages/hydration'
import { reconcileLocalAssistantTimeline } from '@/lib/chat-messages/reconciliation'
import { toRuntimeMessage } from '@/lib/chat-runtime'

import { stubThreadEnvironment, stubThreadViewportSize, ThreadRuntime } from '../test-utils'

import { AssistantMessage } from './assistant-message'

stubThreadEnvironment()
stubThreadViewportSize()
afterEach(cleanup)

const fallback = {
  requested_model: 'primary',
  requested_provider: 'provider-a',
  served_model: 'backup/full-id',
  served_provider: 'provider-b'
}

function storedMessages() {
  return toChatMessages([
    { role: 'user', content: 'question', timestamp: 100, row_id: 1 },
    {
      role: 'assistant',
      content: 'fallback reply',
      timestamp: 101,
      row_id: 2,
      display_metadata: { fallback_answer: fallback }
    },
    { role: 'user', content: 'new question', timestamp: 102, row_id: 3 },
    { role: 'assistant', content: 'primary recovery reply', timestamp: 103, row_id: 4 },
    { role: 'user', content: 'old question', timestamp: 104, row_id: 5 },
    {
      role: 'assistant',
      content: 'legacy reply',
      timestamp: 105,
      row_id: 6,
      display_metadata: { fallback_answer: { served_model: 'unverified' } }
    }
  ] as never)
}

describe('durable fallback answer attribution', () => {
  it('renders only the actually attributed reply after hydration, not recovered or legacy replies', () => {
    const messages = storedMessages().map(toRuntimeMessage)
    render(
      <I18nProvider configClient={null} initialLocale="en">
        <ThreadRuntime messages={messages}>
          <ThreadPrimitive.Root>
            <ThreadPrimitive.Messages components={{ AssistantMessage, UserMessage: () => null }} />
          </ThreadPrimitive.Root>
        </ThreadRuntime>
      </I18nProvider>
    )
    expect(screen.getByText('Answered via fallback: backup/full-id (provider-b)').getAttribute('title')).toBe(
      'Requested: primary (provider-a)'
    )
    expect(screen.getAllByText(/Answered via fallback:/)).toHaveLength(1)
  })

  it('keeps the durable route when post-turn hydration reconciles streamed text', () => {
    const stored = storedMessages()
    const live = stored.map(message => ({ ...message, fallbackAnswer: undefined }))
    const refreshed = reconcileLocalAssistantTimeline(stored, live)
    expect(refreshed.filter(message => message.fallbackAnswer)).toHaveLength(1)
    const answer = refreshed.find(message => message.fallbackAnswer)!
    expect(answer.fallbackAnswer?.servedModel).toBe('backup/full-id')
    const unhydrated = { ...answer, fallbackAnswer: undefined }
    expect(chatMessagesEquivalent(unhydrated, answer)).toBe(false)
    expect(chatMessagesEquivalent(answer, { ...answer, fallbackAnswer: { ...answer.fallbackAnswer! } })).toBe(true)
  })

  it('folds the final assistant row’s attribution into its own tool bubble', () => {
    const messages = toChatMessages([
      { role: 'user', content: 'question', timestamp: 100, row_id: 1 },
      {
        role: 'assistant',
        timestamp: 101,
        row_id: 2,
        content: '',
        tool_calls: [{ id: 'call-123', type: 'function', function: { name: 'terminal', arguments: '{}' } }]
      },
      { role: 'tool', timestamp: 102, row_id: 3, tool_call_id: 'call-123', content: 'ok' },
      {
        role: 'assistant',
        content: 'backup reply',
        timestamp: 103,
        row_id: 4,
        display_metadata: { fallback_answer: fallback }
      }
    ] as never)
    const assistants = messages.filter(message => message.role === 'assistant')
    expect(assistants).toHaveLength(1)
    expect(assistants[0]?.fallbackAnswer).toMatchObject({ servedModel: 'backup/full-id', servedProvider: 'provider-b' })
    expect(toRuntimeMessage(assistants[0]!).metadata?.custom?.fallbackAnswer).toMatchObject({
      servedModel: 'backup/full-id'
    })
  })
})
