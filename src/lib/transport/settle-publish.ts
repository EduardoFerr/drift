/**
 * Interpreta o resultado de UM `pool.publish([url], ev)`.
 *
 * `pool.publish` devolve `Promise<string>[]` (um por relay), não uma
 * promise única. No nostr-tools 2.23.x:
 * - relay disse `OK true` → resolve com a mensagem do relay;
 * - relay disse `OK false` ou não respondeu a tempo → rejeita;
 * - falha de conexão → RESOLVE com a string `"connection failure: …"`.
 * Por isso olhamos o prefixo além do status.
 */
export async function settleRelayPublish(
  attempt: Promise<string>[],
): Promise<{ ok: true } | { ok: false; error: string }> {
  const [r] = await Promise.allSettled(attempt)
  if (!r) return { ok: false, error: 'no relay attempted' }
  if (r.status === 'rejected') {
    const reason = r.reason instanceof Error ? r.reason.message : String(r.reason)
    return { ok: false, error: reason }
  }
  const value = String(r.value ?? '')
  if (value.startsWith('connection failure')) return { ok: false, error: value }
  return { ok: true }
}
