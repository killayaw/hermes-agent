import { useAuiState } from '@assistant-ui/react'

import { useI18n } from '@/i18n'
import type { FallbackAnswer } from '@/lib/chat-messages/fallback-answer'

export function FallbackAnswerBadge() {
  const { t } = useI18n()
  const answer = useAuiState(state => state.message.metadata?.custom?.fallbackAnswer as FallbackAnswer | undefined)
  if (!answer) {return null}

  return (
    <div
      className="max-w-full break-all text-xs text-muted-foreground"
      data-slot="fallback-answer-badge"
      title={t.assistant.thread.fallbackAnswerRequested(answer.requestedModel, answer.requestedProvider)}
    >
      {t.assistant.thread.fallbackAnswerServed(answer.servedModel, answer.servedProvider)}
    </div>
  )
}
