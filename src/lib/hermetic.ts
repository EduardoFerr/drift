/**
 * Modo hermético (DEV/E2E, `?dev-seed`): o app não toca relay nenhum.
 *
 * Módulo próprio, sem dependências, para que quem fala com relay por HTTP
 * (`relay-probe`, `relay-directory`) consulte a mesma chave que o
 * `publishToRelays` de `nostr.ts` sem criar ciclo de import.
 *
 * Achado 2026-12-12: com o modo ligado, abrir Ajustes ainda pedia o NIP-11
 * (GET `application/nostr+json`) a relay.damus.io, nos.lol e
 * relay.primal.net.
 */
let hermetic = false

export function setHermeticPublish(on: boolean): void {
  hermetic = on
}

/**
 * `true` em dev-seed. Quem respeita: publicação, pool de relays (leitura,
 * `get`, rebroadcast), NIP-11, teste de saúde e upload de foto. Fora disso,
 * o STUN do WebRTC (só com peers) e o compartilhar imagem do PostViewer
 * ainda podem sair.
 */
export function isHermeticPublish(): boolean {
  return hermetic
}
