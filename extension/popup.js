const store = {
  get: key  => new Promise(res => chrome.storage.local.get(key, r => res(r[key]))),
  set: data => new Promise(res => chrome.storage.local.set(data, res)),
}

// ── State ──────────────────────────────────────────────────────────────────

let settings = {
  willhaben: { enabled: true,  email: '', password: '' },
  hokify:    { enabled: false, email: '', password: '' },
  filters:   { keywords: '', location: 'Linz', jobType: 'all' },
  schedule:  { enabled: false, hour: 9, minute: 0, autoApply: false },
}

// ── DOM refs ───────────────────────────────────────────────────────────────

const $ = id => document.getElementById(id)

const ui = {
  // search tab
  keywords:        $('keywords'),
  location:        $('location'),
  jobType:         $('jobType'),
  willhabenToggle: $('willhaben-enabled'),
  hokifyToggle:    $('hokify-enabled'),
  autoApply:       $('auto-apply'),
  progressWrap:    $('progress-wrap'),
  progressBar:     $('progress-bar'),
  progressLabel:   $('progress-label'),
  resultBanner:    $('result-banner'),
  btnSearch:       $('btn-search'),
  // jobs tab
  jobsFilter:      $('jobs-filter'),
  jobsList:        $('jobs-list'),
  btnClearJobs:    $('btn-clear-jobs'),
  // settings tab
  whEmail:         $('wh-email'),
  whPass:          $('wh-pass'),
  hkEmail:         $('hk-email'),
  hkPass:          $('hk-pass'),
  scheduleEnabled: $('schedule-enabled'),
  scheduleTimeRow: $('schedule-time-row'),
  scheduleHour:    $('schedule-hour'),
  scheduleMinute:  $('schedule-minute'),
  scheduleAuto:    $('schedule-auto-apply'),
  btnSave:         $('btn-save'),
  saveFeedback:    $('save-feedback'),
  // reports tab
  reportsList:     $('reports-list'),
  btnClearReports: $('btn-clear-reports'),
}

// ── Init ───────────────────────────────────────────────────────────────────

async function init() {
  await loadSettings()
  await renderJobs()
  await renderReports()
  bindEvents()
  listenProgress()
  checkRunningState()
}

async function loadSettings() {
  const saved = await store.get('settings')
  if (saved) settings = deepMerge(settings, saved)

  ui.keywords.value        = settings.filters?.keywords  || ''
  ui.location.value        = settings.filters?.location  || 'Linz'
  ui.jobType.value         = settings.filters?.jobType   || 'all'
  ui.willhabenToggle.checked = settings.willhaben?.enabled ?? true
  ui.hokifyToggle.checked    = settings.hokify?.enabled   ?? false
  ui.autoApply.checked       = false

  ui.whEmail.value  = settings.willhaben?.email    || ''
  ui.whPass.value   = settings.willhaben?.password || ''
  ui.hkEmail.value  = settings.hokify?.email       || ''
  ui.hkPass.value   = settings.hokify?.password    || ''

  ui.scheduleEnabled.checked = settings.schedule?.enabled  ?? false
  ui.scheduleHour.value      = settings.schedule?.hour     ?? 9
  ui.scheduleMinute.value    = settings.schedule?.minute   ?? 0
  ui.scheduleAuto.checked    = settings.schedule?.autoApply ?? false
  toggleScheduleTime()
}

function buildSettings() {
  return {
    willhaben: {
      enabled:  ui.willhabenToggle.checked,
      email:    ui.whEmail.value.trim(),
      password: ui.whPass.value,
    },
    hokify: {
      enabled:  ui.hokifyToggle.checked,
      email:    ui.hkEmail.value.trim(),
      password: ui.hkPass.value,
    },
    filters: {
      keywords: ui.keywords.value.trim(),
      location: ui.location.value.trim() || 'Linz',
      jobType:  ui.jobType.value,
    },
    schedule: {
      enabled:   ui.scheduleEnabled.checked,
      hour:      parseInt(ui.scheduleHour.value, 10)   || 9,
      minute:    parseInt(ui.scheduleMinute.value, 10) || 0,
      autoApply: ui.scheduleAuto.checked,
    },
  }
}

// ── Events ─────────────────────────────────────────────────────────────────

function bindEvents() {
  // tabs
  document.querySelectorAll('.tab').forEach(btn => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.tab').forEach(t => t.classList.remove('active'))
      document.querySelectorAll('.tab-content').forEach(c => c.classList.remove('active'))
      btn.classList.add('active')
      $(`tab-${btn.dataset.tab}`).classList.add('active')
      if (btn.dataset.tab === 'jobs')    renderJobs()
      if (btn.dataset.tab === 'reports') renderReports()
    })
  })

  // search
  ui.btnSearch.addEventListener('click', startSearch)

  // jobs
  ui.jobsFilter.addEventListener('input', renderJobs)
  ui.btnClearJobs.addEventListener('click', async () => {
    if (!confirm('Alle gespeicherten Jobs löschen?')) return
    await store.set({ jobs: [] })
    renderJobs()
  })

  // settings
  ui.scheduleEnabled.addEventListener('change', toggleScheduleTime)
  ui.btnSave.addEventListener('click', saveSettings)

  // reports
  ui.btnClearReports.addEventListener('click', async () => {
    if (!confirm('Verlauf löschen?')) return
    await store.set({ reports: [] })
    renderReports()
  })
}

function toggleScheduleTime() {
  ui.scheduleTimeRow.classList.toggle('hidden', !ui.scheduleEnabled.checked)
}

// ── Search ─────────────────────────────────────────────────────────────────

async function startSearch() {
  const cfg = buildSettings()
  if (!cfg.willhaben.enabled && !cfg.hokify.enabled) {
    showBanner('Bitte mindestens eine Seite aktivieren.', 'error')
    return
  }

  setSearching(true)
  showProgress(0, 'Starte Suche...')

  try {
    const result = await new Promise((resolve, reject) => {
      chrome.runtime.sendMessage(
        { action: 'startSearch', settings: cfg, autoApply: ui.autoApply.checked },
        res => {
          if (chrome.runtime.lastError) reject(new Error(chrome.runtime.lastError.message))
          else resolve(res)
        }
      )
    })

    if (result?.error) {
      showBanner(`Fehler: ${result.error}`, 'error')
    } else {
      showBanner(`${result.found} Jobs gefunden, ${result.applied} beworben.`, 'success')
    }
  } catch (e) {
    showBanner(`Fehler: ${e.message}`, 'error')
  } finally {
    setSearching(false)
  }
}

function setSearching(on) {
  ui.btnSearch.disabled = on
  ui.btnSearch.textContent = on ? 'Läuft...' : '🔍 Suche starten'
  if (!on) hideProgress()
}

function showProgress(pct, label) {
  ui.progressWrap.classList.remove('hidden')
  ui.progressBar.style.width = `${pct}%`
  ui.progressLabel.textContent = label
}

function hideProgress() {
  ui.progressWrap.classList.add('hidden')
}

function showBanner(msg, type) {
  ui.resultBanner.textContent = msg
  ui.resultBanner.className = `result-banner ${type}`
  ui.resultBanner.classList.remove('hidden')
  setTimeout(() => ui.resultBanner.classList.add('hidden'), 5000)
}

function listenProgress() {
  chrome.runtime.onMessage.addListener(msg => {
    if (msg.type === 'progress') showProgress(msg.pct, msg.label)
  })
}

async function checkRunningState() {
  const running = await store.get('isRunning')
  if (running) setSearching(true)
}

// ── Save settings ──────────────────────────────────────────────────────────

async function saveSettings() {
  const cfg = buildSettings()
  await store.set({ settings: cfg })
  settings = cfg

  chrome.runtime.sendMessage({ action: 'updateSchedule', schedule: cfg.schedule })

  ui.saveFeedback.classList.remove('hidden')
  setTimeout(() => ui.saveFeedback.classList.add('hidden'), 2000)
}

// ── Jobs list ──────────────────────────────────────────────────────────────

async function renderJobs() {
  let jobs = await store.get('jobs') || []
  const q = ui.jobsFilter.value.trim().toLowerCase()
  if (q) jobs = jobs.filter(j =>
    j.title.toLowerCase().includes(q) ||
    j.company.toLowerCase().includes(q) ||
    j.location.toLowerCase().includes(q)
  )

  if (!jobs.length) {
    ui.jobsList.innerHTML = '<div class="empty-state">Noch keine Jobs gefunden.</div>'
    return
  }

  jobs = jobs.slice().reverse()
  ui.jobsList.innerHTML = jobs.map(job => `
    <div class="job-card" data-id="${esc(job.id)}">
      <div class="job-card-title" title="${esc(job.title)}">${esc(job.title)}</div>
      <div class="job-card-meta">
        <span>${esc(job.company)}</span>
        <span>${esc(job.location)}</span>
        ${job.salary ? `<span>${esc(job.salary)}</span>` : ''}
        <span class="badge badge-${job.status}">${statusLabel(job.status)}</span>
      </div>
      <div class="job-card-actions">
        <a href="${esc(job.url)}" target="_blank" class="btn btn-sm btn-ghost">Öffnen</a>
        ${job.status !== 'applied' ? `<button class="btn btn-sm btn-primary btn-apply" data-id="${esc(job.id)}">Bewerben</button>` : ''}
      </div>
    </div>
  `).join('')

  ui.jobsList.querySelectorAll('.btn-apply').forEach(btn => {
    btn.addEventListener('click', async () => {
      const jobId = btn.dataset.id
      btn.disabled = true
      btn.textContent = '...'
      const cfg = buildSettings()
      chrome.runtime.sendMessage({ action: 'applyToJob', jobId, settings: cfg }, () => {
        renderJobs()
      })
    })
  })
}

function statusLabel(s) {
  return s === 'applied' ? 'Beworben' : s === 'error' ? 'Fehler' : 'Neu'
}

// ── Reports list ───────────────────────────────────────────────────────────

async function renderReports() {
  const reports = await store.get('reports') || []
  if (!reports.length) {
    ui.reportsList.innerHTML = '<div class="empty-state">Noch keine Berichte vorhanden.</div>'
    return
  }
  ui.reportsList.innerHTML = reports.map(r => {
    const date = new Date(r.date).toLocaleString('de-AT', { dateStyle: 'short', timeStyle: 'short' })
    const companies = r.companies?.map(c => c.name).filter(Boolean).join(', ') || '–'
    return `
      <div class="report-card">
        <div class="report-card-header">
          <span class="report-date">${esc(date)}</span>
          <span class="report-stats">${r.found} gefunden · ${r.applied} beworben</span>
        </div>
        <div class="report-companies" title="${esc(companies)}">${esc(companies)}</div>
      </div>
    `
  }).join('')
}

// ── Helpers ────────────────────────────────────────────────────────────────

function esc(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

function deepMerge(target, source) {
  const out = { ...target }
  for (const key of Object.keys(source)) {
    if (source[key] && typeof source[key] === 'object' && !Array.isArray(source[key])) {
      out[key] = deepMerge(target[key] || {}, source[key])
    } else {
      out[key] = source[key]
    }
  }
  return out
}

// ── Boot ───────────────────────────────────────────────────────────────────

document.addEventListener('DOMContentLoaded', init)
