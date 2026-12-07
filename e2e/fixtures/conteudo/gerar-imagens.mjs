// Gera as imagens ilustrativas do conteúdo realista (e2e/fixtures/conteudo-realista.ts).
// São composições em CSS renderizadas pelo Chromium do Playwright: sem fotos de
// terceiros, sem direitos a ceder. Rodar: node e2e/fixtures/conteudo/gerar-imagens.mjs
import { chromium } from 'playwright'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'

const OUT = join(dirname(fileURLToPath(import.meta.url)), 'img')
const P = { w: 900, h: 1200 }
const L = { w: 1200, h: 800 }

const scenes = {
  'cascata.jpg': [P, `background:linear-gradient(#8fb3c9,#d9e4ea 40%,#5d7a52 41%,#2f4a2c)`,
    `<div style="position:absolute;left:41%;top:38%;width:18%;height:62%;background:linear-gradient(90deg,#cfe3ef,#fff 50%,#cfe3ef);filter:blur(2px);opacity:.9"></div>
     <div style="position:absolute;left:0;right:0;bottom:0;height:18%;background:radial-gradient(ellipse at 50% 0,#e8f2f7,#6f8f9c 60%,#3c5560)"></div>
     <div style="position:absolute;left:8%;top:30%;width:30%;height:40%;background:#3d5a36;border-radius:40% 60% 0 0"></div>
     <div style="position:absolute;right:6%;top:26%;width:34%;height:46%;background:#344f30;border-radius:60% 40% 0 0"></div>`],
  'mapa.jpg': [L, `background:#e9dcc0`,
    `<div style="position:absolute;inset:6%;border:6px double #6b5434"></div>
     <div style="position:absolute;left:0;top:0;width:45%;height:100%;background:linear-gradient(100deg,#9fb7b9,#b9cbc6);clip-path:polygon(0 0,70% 0,95% 30%,80% 55%,100% 100%,0 100%)"></div>
     ${Array.from({ length: 9 }, (_, i) => `<div style="position:absolute;left:${48 + i * 5}%;top:10%;width:1px;height:80%;background:#8a734f"></div><div style="position:absolute;left:46%;top:${14 + i * 8}%;width:48%;height:1px;background:#8a734f"></div>`).join('')}
     <div style="position:absolute;right:9%;bottom:10%;font:italic 600 44px Georgia,serif;color:#5a4528">Porto Alegre · 1928</div>`],
  'enchente.jpg': [L, `background:linear-gradient(#b7c1c6,#dfe3e2 45%,#7c6f58 46%,#5f5543)`,
    `${Array.from({ length: 7 }, (_, i) => `<div style="position:absolute;left:${6 + i * 13}%;bottom:30%;width:10%;height:${22 + (i % 3) * 9}%;background:#d9d2c4;border-top:8px solid #9b5c45"></div>`).join('')}
     <div style="position:absolute;left:0;right:0;bottom:0;height:38%;background:linear-gradient(#8a7a5c,#6b5e46);opacity:.92"></div>`],
  'feira.jpg': [P, `background:#3b2a3f`,
    `${Array.from({ length: 12 }, (_, i) => `<div style="position:absolute;left:${(i % 3) * 33 + 2}%;top:${Math.floor(i / 3) * 24 + 4}%;width:30%;height:21%;border-radius:20px;background:radial-gradient(circle at 30% 30%,${['#5b2a63', '#3f1f4a', '#7a3d6e', '#2b1830'][i % 4]},#1c1020)"></div>`).join('')}
     <div style="position:absolute;left:10%;right:10%;bottom:6%;height:8%;background:#d9a441;border-radius:12px"></div>`],
  'pastel.jpg': [P, `background:linear-gradient(#f3e6cf,#e7d3ad)`,
    `<div style="position:absolute;left:14%;top:34%;width:72%;height:34%;background:radial-gradient(ellipse at 40% 30%,#f2c46b,#c98a2e);border-radius:50% 50% 46% 46%;transform:rotate(-8deg);box-shadow:0 30px 60px rgba(90,50,10,.35)"></div>
     <div style="position:absolute;left:0;right:0;bottom:0;height:22%;background:#cdb48a"></div>`],
  'por-do-sol.jpg': [P, `background:linear-gradient(#22264a,#7a3f6b 35%,#f08a4b 62%,#f6c56b 70%,#2a2a2a 71%)`,
    `<div style="position:absolute;left:38%;top:56%;width:24%;aspect-ratio:1;border-radius:50%;background:#ffd98a;filter:blur(1px)"></div>
     <div style="position:absolute;left:0;right:0;top:70%;bottom:0;background:#1d1d22"></div>
     <div style="position:absolute;left:20%;top:52%;width:6%;height:18%;background:#1d1d22"></div><div style="position:absolute;left:74%;top:50%;width:6%;height:20%;background:#1d1d22"></div>`],
  'desenho.jpg': [P, `background:#efe9dc`,
    `<div style="position:absolute;left:30%;top:12%;width:40%;height:76%;border-radius:45% 45% 30% 30%;border:6px solid #3a3530;filter:blur(.6px);opacity:.85"></div>
     <div style="position:absolute;left:40%;top:6%;width:20%;height:14%;border-radius:50%;border:6px solid #3a3530;opacity:.85"></div>`],
  'rio.jpg': [L, `background:linear-gradient(#cfe0e6,#eef3f1 40%,#d8c49a 41%,#c9b17f 58%,#6f9fa6 59%,#3f6f77)`,
    `<div style="position:absolute;left:0;right:0;top:41%;height:5%;background:#4c6b3c"></div>`],
}

const b = await chromium.launch()
for (const [name, [size, bg, inner]] of Object.entries(scenes)) {
  const p = await b.newPage({ viewport: { width: size.w, height: size.h } })
  await p.setContent(`<body style="margin:0"><div style="position:relative;width:${size.w}px;height:${size.h}px;overflow:hidden;${bg}">${inner}</div></body>`)
  await p.screenshot({ path: join(OUT, name), type: 'jpeg', quality: 78 })
  await p.close()
}
await b.close()
console.log('ok', Object.keys(scenes).length)
