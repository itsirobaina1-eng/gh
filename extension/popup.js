const SUPPORTED = {
  'www.willhaben.at': 'willhaben',
  'hokify.at':        'hokify',
}

let activeSite = null
let activeTabId = null

const $ = id => document.getElementById(id)

async function init() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true })
  if (!tab) return

  try {
    const host = new URL(tab.url).hostname
    activeSite  = SUPPORTED[host] || null
    activeTabId = tab.id
  } catch {}

  const badge  = $('site-badge')
  const btnGo  = $('btn-go')

  if (activeSite) {
    const label = activeSite === 'willhaben' ? 'Willhaben' : 'Hokify'
    badge.textContent = `✓ ${label} erkannt`
    badge.className   = 'badge-active'
    btnGo.disabled    = false
  } else {
    badge.textContent = 'Bitte Willhaben oder Hokify öffnen'
    badge.className   = 'badge-inactive'
  }

  btnGo.addEventListener('click', startApply)
  $('btn-reset').addEventListener('click', () => {
    show('view-steps')
  })

  chrome.runtime.onMessage.addListener(msg => {
    if (msg.type === 'progress') updateProgress(msg.pct, msg.label, msg.count)
  })
}

async function startApply() {
  show('view-progress')
  updateProgress(5, 'Jobs werden geladen...')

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
    } else {
      showResult(
        result.applied > 0 ? '🎉' : '🔍',
        `${result.found} Jobs gefunden\n${result.applied} Bewerbungen gesendet`
      )
    }
  } catch (e) {
    showResult('❌', e.message)
  }
}

function updateProgress(pct, label, count) {
  $('prog-fill').style.width  = `${pct}%`
  $('prog-label').textContent = label
  if (count != null) $('prog-count').textContent = count
}

function showResult(icon, text) {
  $('result-icon').textContent = icon
  $('result-text').textContent = text
  show('view-result')
}

function show(id) {
  ['view-steps', 'view-progress', 'view-result'].forEach(v => {
    $(v).classList.toggle('hidden', v !== id)
  })
}

document.addEventListener('DOMContentLoaded', init)
