/** Display-only route of an answer returned through Hermes' fallback chain.
 *  This never drives the session's model picker or next-turn route. */
export interface FallbackAnswer {
  requestedModel: string
  requestedProvider: string
  servedModel: string
  servedProvider: string
}

export function parseFallbackAnswer(raw: unknown): FallbackAnswer | undefined {
  if (!raw || typeof raw !== 'object') {
    return undefined
  }
  const { requested_model, requested_provider, served_model, served_provider } = raw as Record<string, unknown>
  if (
    typeof requested_model !== 'string' ||
    !requested_model ||
    typeof requested_provider !== 'string' ||
    !requested_provider ||
    typeof served_model !== 'string' ||
    !served_model ||
    typeof served_provider !== 'string' ||
    !served_provider ||
    (requested_model === served_model && requested_provider === served_provider)
  ) {
    return undefined
  }

  return {
    requestedModel: requested_model,
    requestedProvider: requested_provider,
    servedModel: served_model,
    servedProvider: served_provider
  }
}

export function fallbackAnswersEquivalent(a: FallbackAnswer | undefined, b: FallbackAnswer | undefined): boolean {
  return (
    a?.requestedModel === b?.requestedModel &&
    a?.requestedProvider === b?.requestedProvider &&
    a?.servedModel === b?.servedModel &&
    a?.servedProvider === b?.servedProvider
  )
}
