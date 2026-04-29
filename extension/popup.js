const SUPPORTED = {
  'www.willhaben.at': 'willhaben',
  'hokify.at':        'hokify',
}

let activeSite  = null
let activeTabId = null

const $ = id => document.getElementById(id)

function showView(id) {
  ['view-steps', 'view-progress', 'view-result', 'view-diag'].forEach(v => {
    const el = $(v)
    if (el) el.style.display = v === id ? '' : 'none'
  })
}

async function init() {
  showView('view-steps')

  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true })
  if (tab) {
    try {
      const host  = new URL(tab.url).hostname
      activeSite  = SUPPORTED[host] || null
      activeTabId = tab.id
    } catch {}
  }

  const badge  = $('site-badge')
  const btnGo  = $('btn-go')
  const btnDiag = $('btn-diag')

  if (activeSite) {
    const label = activeSite === 'willhaben' ? '✓ Willhaben erkannt' : '✓ Hokify erkannt'
    badge.textContent = label
    badge.className   = 'badge-active'
    btnGo.disabled    = false
    btnDiag.disabled  = false
  } else {
    badge.textContent = 'Bitte Willhaben oder Hokify öffnen'
    badge.className   = 'badge-inactive'
  }

  btnGo.addEventListener('click', startApply)
  btnDiag.addEventListener('click', runDiagnose)
  $('btn-reset').addEventListener('click', () => showView('view-steps'))
  $('btn-diag-back').addEventListener('click', () => showView('view-steps'))

  chrome.runtime.onMessage.addListener(msg => {
    if (msg.type === 'progress') updateProgress(msg.pct, msg.label, msg.count)
  })
}

// ── Apply ──────────────────────────────────────────────────────────────────

async function startApply() {
  showView('view-progress')
  updateProgress(5, 'Jobs werden gesucht...')

  try {
    const result = await new Promise((resolve, reject) => {
      chrome.runtime.sendMessage(
        { action: 'quickApply', tabId: activeTabId, site: activeSite },
        res => chrome.runtime.lastError
          ? reject(new Error(chrome.runtime.lastError.message))
          : resolve(res)
      )
    })

    if (result?.error) {
      showResult('❌', result.error)
    } else if (result?.found === 0) {
      showResult('🔍', 'Keine Jobs gefunden.\n\nTipp: Klicke zuerst auf "Diagnose" um zu sehen, was die Erweiterung auf der Seite erkennt.')
    } else {
      showResult(
        result.applied > 0 ? '🎉' : '📋',
        `${result.found} Jobs gefunden\n${result.applied} Bewerbungen gesendet`
      )
    }
  } catch (e) {
    showResult('❌', e.message)
  }
}

function updateProgress(pct, label, count) {
  $('prog-fill').style.width  = `${Math.round(pct)}%`
  $('prog-label').textContent = label
  if (count != null) $('prog-count').textContent = count
}

function showResult(icon, text) {
  $('result-icon').textContent = icon
  $('result-text').textContent = text
  showView('view-result')
}

// ── Diagnose ───────────────────────────────────────────────────────────────

async function runDiagnose() {
  showView('view-diag')
  $('diag-output').textContent = 'Analysiere Seite...'

  try {
    const report = await new Promise((resolve, reject) => {
      chrome.tabs.sendMessage(activeTabId, { action: 'diagnose' }, res => {
        chrome.runtime.lastError ? reject(new Error(chrome.runtime.lastError.message)) : resolve(res)
      })
    })

    if (!report) {
      $('diag-output').textContent = 'Keine Antwort vom Content Script.\nLade die Seite neu und versuche es erneut.'
      return
    }

    $('diag-output').textContent = JSON.stringify(report, null, 2)
  } catch (e) {
    $('diag-output').textContent = 'Fehler: ' + e.message
  }
}

document.addEventListener('DOMContentLoaded', init)
