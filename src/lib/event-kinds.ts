/**
 * Kinds Nostr não-proprietários que o sync/threads assinam. Moram fora
 * de `events.ts` para que quem só precisa do número (filtros de REQ no
 * sync e nos comentários) não puxe o pipeline inteiro para o chunk de
 * entrada (perf: entry ≤ 250 KB). `events.ts` re-exporta tudo daqui.
 */

/**
 * Kind 1111 — NIP-22 comments. Não vive em DRIFT_KIND porque não é
 * proprietário; Drift reusa pra threads (Track C, manifesto §29).
 */
export const NIP22_COMMENT_KIND = 1111

/**
 * NIP-03 — prova OpenTimestamps de um evento (content = arquivo .ots em
 * base64, tag `e` = evento carimbado, tag `k` = kind dele). É a âncora de
 * antiguidade das identidades (`ranking.ts`): Bitcoin prova que o evento
 * existia no bloco H, então a chave existia desde então.
 */
export const OTS_ATTESTATION_KIND = 1040

/** Kinds cujas provas OTS interessam ao Drift (filtro `#k` do sync). */
export const OTS_TARGET_KINDS: string[] = ['9078', '9079', '9080', '9081', '1111']
