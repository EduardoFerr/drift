// Boot sem flash de tema (de-para v3.1 F116). Roda antes do bundle; o CSP
// proíbe script inline, por isso é um arquivo. Espelho de lib/theme.ts.
;(function () {
  try {
    var LEGACY = { cinder: 'escuro', rosenholz: 'escuro', velatura: 'claro' }
    var BG = { claro: '#f5f4f0', escuro: '#131312' }
    var pref = localStorage.getItem('drift.theme') || 'sistema'
    pref = LEGACY[pref] || pref
    if (pref !== 'claro' && pref !== 'escuro') pref = 'sistema'
    var dark = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches
    var resolved = pref === 'sistema' ? (dark ? 'escuro' : 'claro') : pref
    var root = document.documentElement
    root.setAttribute('data-theme', resolved)
    root.setAttribute('data-theme-pref', pref)
    var meta = document.querySelector('meta[name="theme-color"]')
    if (meta) meta.setAttribute('content', BG[resolved])
  } catch (e) {
    /* sem storage: fica o padrão do CSS */
  }
})()
