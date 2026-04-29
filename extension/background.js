const store = {
  get: key  => new Promise(res => chrome.storage.local.get(key, r => res(r[key]))),
  set: data => new Promise(res => chrome.storage.local.set(data, res)),
}

function drawIcon(size) {
  const c = new OffscreenCanvas(size, size)
  const ctx = c.getContext('2d')
  const r = size * 0.18
  ctx.beginPath(); ctx.roundRect(0, 0, size, size, r)
  const bg = ctx.createLinearGradient(0, 0, size, size)
  bg.addColorStop(0, '#3b82f6'); bg.addColorStop(1, '#6366f1')
  ctx.fillStyle = bg; ctx.fill()
  ctx.strokeStyle = 'rgba(255,255,255,0.95)'
  ctx.lineWidth = size * 0.1; ctx.lineCap = 'round'
  ctx.beginPath(); ctx.arc(size*0.42, size*0.42, size*0.22, 0, Math.PI*2); ctx.stroke()
  ctx.beginPath(); ctx.moveTo(size*0.59, size*0.59); ctx.lineTo(size*0.76, size*0.76); ctx.stroke()
  return c.transferToImageBitmap()
}

async function setIcon(bitmap) {
  const c = new OffscreenCanvas(48, 48)
  const ctx = c.getContext('2d')
  ctx.drawImage(bitmap, 0, 0, 48, 48)
  chrome.action.setIcon({ imageData: ctx.getImageData(0, 0, 48, 48) })
}

chrome.runtime.onInstalled.addListener(async () => {
  await setIcon(drawIcon(128))
  const cfg = await store.get('settings')
  if (cfg?.schedule?.enabled) applySchedule(cfg.schedule)
})

chrome.runtime.onStartup.addListener(async () => {
  const cfg = await store.get('settings')
  if (cfg?.schedule?.enabled) applySchedule(cfg.schedule)
})

function applySchedule(schedule) {
  chrome.alarms.clear('dailySearch', () => {
    if (!schedule.enabled) return
    chrome.alarms.create('dailySearch', {
      when: nextAlarmTime(schedule.hour, schedule.minute),
      periodInMinutes: 1440,
    })
  })
}

function nextAlarmTime(hour, minute) {
  const now = new Date(), next = new Date()
  next.setHours(hour, minute, 0, 0)
  if (next <= now) next.setDate(next.getDate() + 1)
  return next.getTime()
}

chrome.alarms.onAlarm.addListener(async alarm => {
  if (alarm.name !== 'dailySearch') return
  const cfg = await store.get('settings')
  if (!cfg) return
  await runSearch(cfg, cfg.schedule?.autoApply ?? false)
})

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (msg.action === 'quickApply') {
    quickApplyOnTab(msg.tabId, msg.site)
      .then(r => sendResponse(r))
      .catch(e => sendResponse({ error: e.message }))
    return true
  }
  if (msg.action === 'startSearch') {
    runSearch(msg.settings, msg.autoApply)
      .then(r => sendResponse(r))
      .catch(e => sendResponse({ error: e.message }))
    return true
  }
  if (msg.action === 'applyToJob') {
    applySingleJob(msg.jobId, msg.settings)
      .then(() => sendResponse({ ok: true }))
      .catch(() => sendResponse({ ok: false }))
    return true
  }
  if (msg.action === 'updateSchedule') {
    applySchedule(msg.schedule)
    sendResponse({ ok: true })
  }
})

function progress(pct, label, count) {
  chrome.runtime.sendMessage({ type: 'progress', pct, label, count }).catch(() => {})
}

async function quickApplyOnTab(tabId, site) {
  progress(10, 'Jobs werden geladen...')

  // inject content script if not already active
  try {
    await chrome.scripting.executeScript({
      target: { tabId },
      files: [`content/${site}.js`],
    })
  } catch {}

  await delay(800)

  const extracted = await sendToTab(tabId, { action: 'extractJobs', site, filters: {} })
  const jobs = extracted?.jobs || []

  if (jobs.length === 0) {
    // return debug info so popup can show a hint
    return { found: 0, applied: 0, debug: extracted?.debug }
  }

  progress(30, `${jobs.length} Jobs gefunden`, `0 / ${jobs.length}`)

  let applied = 0
  for (let i = 0; i < jobs.length; i++) {
    const job = jobs[i]
    progress(
      30 + Math.round((i / jobs.length) * 65),
      `Bewerbe: ${job.company || job.title}`,
      `${i} / ${jobs.length}`
    )
    try {
      await chrome.tabs.update(tabId, { url: job.url })
      await waitForTabLoad(tabId)
      await delay(1500)
      const result = await sendToTab(tabId, { action: 'applyToJob', job, site })
      if (result?.success) applied++
    } catch {}
    await delay(1000)
  }

  progress(100, 'Fertig!', `${applied} / ${jobs.length}`)

  // save to history
  const reports = await store.get('reports') || []
  reports.unshift({ id: crypto.randomUUID(), date: new Date().toISOString(), found: jobs.length, applied, companies: [] })
  await store.set({ reports: reports.slice(0, 50) })

  return { found: jobs.length, applied }
}

async function runSearch(settings, autoApply) {
  await store.set({ isRunning: true })
  let totalFound = 0, totalApplied = 0
  const allCompanies = []
  try {
    const sites = []
    if (settings.willhaben?.enabled) sites.push('willhaben')
    if (settings.hokify?.enabled)    sites.push('hokify')
    if (sites.length === 0) return { found: 0, applied: 0, error: 'Keine Seite aktiviert' }

    for (let i = 0; i < sites.length; i++) {
      const site  = sites[i]
      const creds = settings[site]
      const base  = i / sites.length * 100
      const half  = 100 / sites.length
      progress(base, `${site === 'willhaben' ? 'Willhaben' : 'Hokify'}: Anmeldung läuft...`)
      const result = await searchOnSite(site, creds, settings.filters, autoApply, (pct, label) => {
        progress(base + pct * half / 100, label)
      })
      totalFound   += result.found
      totalApplied += result.applied
      allCompanies.push(...result.companies)
    }

    const reports = await store.get('reports') || []
    reports.unshift({ id: crypto.randomUUID(), date: new Date().toISOString(), found: totalFound, applied: totalApplied, companies: allCompanies })
    await store.set({ reports: reports.slice(0, 50) })
    progress(100, `Fertig! ${totalFound} gefunden, ${totalApplied} beworben.`)
    chrome.notifications.create({
      type: 'basic', iconUrl: 'icons/icon48.png',
      title: 'JobFinder — Suche abgeschlossen',
      message: `${totalFound} Jobs gefunden, ${totalApplied} Bewerbungen gesendet.`,
    })
    return { found: totalFound, applied: totalApplied }
  } finally {
    await store.set({ isRunning: false })
  }
}

async function searchOnSite(site, creds, filters, autoApply, onProgress) {
  const url = site === 'willhaben'
    ? 'https://www.willhaben.at/jobs'
    : 'https://hokify.at/de/jobs/oesterreich'

  onProgress(5, `${site}: Tab öffnen...`)
  const tab = await openTab(url)
  try {
    await waitForTabLoad(tab.id)
    onProgress(15, `${site}: Seite geladen`)

    const loggedIn = await sendToTab(tab.id, { action: 'checkLogin' })
    if (!loggedIn?.value) {
      onProgress(20, `${site}: Anmelden...`)
      await sendToTab(tab.id, { action: 'login', email: creds.email, password: creds.password })
      await delay(3000)
    }

    onProgress(30, `${site}: Jobs suchen...`)
    await sendToTab(tab.id, { action: 'applyFilters', filters })
    await delay(2000)

    onProgress(50, `${site}: Jobs extrahieren...`)
    const extracted = await sendToTab(tab.id, { action: 'extractJobs', site, filters })
    const jobs = extracted?.jobs || []
    onProgress(60, `${site}: ${jobs.length} Jobs gefunden`)

    const stored = await store.get('jobs') || []
    const urls   = new Set(stored.map(j => j.url).filter(Boolean))
    const newJobs = jobs.filter(j => j.url && !urls.has(j.url))
    await store.set({ jobs: [...stored, ...newJobs] })

    let applied = 0
    const companies = []

    if (autoApply && newJobs.length > 0) {
      for (let i = 0; i < newJobs.length; i++) {
        const job = newJobs[i]
        onProgress(60 + (i / newJobs.length) * 35, `Bewerben: ${job.company || job.title}...`)
        const result = await applyViaTab(tab.id, job, site)
        if (result?.success) {
          applied++
          job.status = 'applied'; job.appliedAt = new Date().toISOString(); job.phone = result.phone || job.phone
          companies.push({ name: job.company || job.title, phone: result.phone, url: job.url })
        } else {
          job.status = 'error'
        }
        await delay(1500)
      }
      const all = await store.get('jobs') || []
      const updMap = Object.fromEntries(newJobs.map(j => [j.id, j]))
      await store.set({ jobs: all.map(j => updMap[j.id] ?? j) })
    }

    onProgress(100, `${site}: Fertig`)
    return { found: jobs.length, applied, companies }
  } finally {
    chrome.tabs.remove(tab.id).catch(() => {})
  }
}

async function applySingleJob(jobId, settings) {
  const jobs = await store.get('jobs') || []
  const job  = jobs.find(j => j.id === jobId)
  if (!job) return
  const creds = settings[job.site]
  if (!creds?.email || !creds?.password) return
  const tab = await openTab(job.url)
  try {
    await waitForTabLoad(tab.id)
    const result = await applyViaTab(tab.id, job, job.site)
    const updJobs = jobs.map(j => j.id !== jobId ? j : {
      ...j,
      status:    result?.success ? 'applied' : 'error',
      appliedAt: result?.success ? new Date().toISOString() : j.appliedAt,
      phone:     result?.phone   || j.phone,
    })
    await store.set({ jobs: updJobs })
  } finally {
    chrome.tabs.remove(tab.id).catch(() => {})
  }
}

async function applyViaTab(tabId, job, site) {
  await chrome.tabs.update(tabId, { url: job.url })
  await waitForTabLoad(tabId)
  await delay(1500)
  return sendToTab(tabId, { action: 'applyToJob', job, site })
}

function openTab(url) {
  return new Promise(res => chrome.tabs.create({ url, active: false }, tab => res(tab)))
}

function waitForTabLoad(tabId) {
  return new Promise(res => {
    function check(id, info) {
      if (id === tabId && info.status === 'complete') {
        chrome.tabs.onUpdated.removeListener(check); res()
      }
    }
    chrome.tabs.onUpdated.addListener(check)
    chrome.tabs.get(tabId, t => {
      if (t?.status === 'complete') { chrome.tabs.onUpdated.removeListener(check); res() }
    })
  })
}

function sendToTab(tabId, msg) {
  return new Promise(res =>
    chrome.tabs.sendMessage(tabId, msg, response => {
      if (chrome.runtime.lastError) res(null); else res(response)
    })
  )
}

function delay(ms) { return new Promise(res => setTimeout(res, ms)) }
