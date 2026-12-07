#!/usr/bin/env node
/**
 * QA-Infra — servidor estático mínimo para o build do Drift (`dist/`).
 *
 * Prova que o app roda SEM a Vercel: qualquer host que sirva arquivos com
 * os headers de `vercel.json` (COOP/COEP para crossOriginIsolated, CSP) e
 * faça fallback SPA para index.html é suficiente.
 *
 *   node e2e/qa-infra-static-server.mjs <dir> <porta>
 *
 * Sem dependências (só node:http/fs). Lê os headers do `vercel.json` do repo
 * para não divergir da produção. QA_INFRA_NO_CSP=1 omite a CSP (diagnóstico).
 */
import http from 'node:http'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
const root = path.resolve(process.argv[2] ?? 'dist')
const port = Number(process.argv[3] ?? 5184)

const vercel = JSON.parse(fs.readFileSync(path.join(here, '..', 'vercel.json'), 'utf8'))
const globalHeaders = Object.fromEntries(
  vercel.headers.find((h) => h.source === '/(.*)').headers.map((h) => [h.key, h.value]),
)
if (process.env.QA_INFRA_NO_CSP === '1') delete globalHeaders['Content-Security-Policy']

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.webmanifest': 'application/manifest+json',
  '.wasm': 'application/wasm',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
}

http
  .createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://x')
    let file = path.join(root, decodeURIComponent(url.pathname))
    if (!file.startsWith(root)) {
      res.writeHead(403).end()
      return
    }
    if (!fs.existsSync(file) || fs.statSync(file).isDirectory()) {
      const idx = path.join(file, 'index.html')
      file = fs.existsSync(idx) ? idx : path.join(root, 'index.html') // fallback SPA
    }
    const headers = { ...globalHeaders, 'Content-Type': MIME[path.extname(file)] ?? 'application/octet-stream' }
    // Regras por caminho do vercel.json (sw.js, manifest, /assets/ immutable).
    for (const rule of vercel.headers) {
      if (rule.source === '/(.*)') continue
      const re = new RegExp('^' + rule.source.replace(/\(\.\*\)/g, '.*') + '$')
      if (re.test(url.pathname)) for (const h of rule.headers) headers[h.key] = h.value
    }
    res.writeHead(200, headers)
    fs.createReadStream(file).pipe(res)
  })
  .listen(port, '127.0.0.1', () => console.log(`[qa-infra-static] ${root} em http://localhost:${port}`))
