/**
 * Vite do spec do Boca a boca: a config do app sem mudança nenhuma, mais
 * uma pasta na lista de leitura do servidor (`server.fs.allow`) — a
 * `node_modules` onde o pacote realmente está. Num worktree do git ela fica
 * no checkout principal, fora da raiz do worktree, e sem isto o vite
 * recusa o `sqlite3.wasm` e as fontes ("outside of Vite serving allow
 * list"): o app abre com "O drift não abriu". No checkout principal a pasta
 * já está dentro da raiz e isto não muda nada.
 */
import { dirname, resolve } from 'node:path'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import { mergeConfig, searchForWorkspaceRoot, type ConfigEnv, type UserConfig } from 'vite'
import appConfig from '../vite.config'

const here = dirname(fileURLToPath(import.meta.url))
const root = resolve(here, '..')
const nodeModules = dirname(dirname(createRequire(import.meta.url).resolve('vite/package.json')))

export default async (env: ConfigEnv): Promise<UserConfig> => {
  const base = typeof appConfig === 'function' ? await appConfig(env) : await appConfig
  return mergeConfig(base, {
    root,
    server: { fs: { allow: [searchForWorkspaceRoot(root), nodeModules] } },
  })
}
