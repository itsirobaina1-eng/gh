const sleep = ms => new Promise(r => setTimeout(r, ms))

async function humanType(el, text) {
  el.focus(); el.value = ''
  el.dispatchEvent(new Event('focus', { bubbles: true }))
  await sleep(200)
  for (const ch of text) {
    const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')?.set
    if (setter) { setter.call(el, el.value + ch); el.dispatchEvent(new Event('input', { bubbles: true })) }
    else { el.value += ch; el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })) }
    await sleep(40 + Math.random() * 60)
  }
}

function find(...selectors) {
  for (const sel of selectors) {
    try { const e = document.querySelector(sel); if (e) return e } catch {}
  }
  return null
}

async function waitForContent(getItems, minCount = 1, timeout = 10000) {
  const start = Date.now()
  while (Date.now() - start < timeout) {
    const items = getItems()
    if (items.length >= minCount) return items
    await sleep(600)
  }
  return getItems()
}

function findJobCards() {
  // Strategy 1: data-cy
  for (const sel of ['[data-cy="job-card"]', '[data-cy*="job"]', '[data-testid*="job"]']) {
    try { const r = [...document.querySelectorAll(sel)]; if (r.length > 1) return r } catch {}
  }
  // Strategy 2: class fragments
  for (const frag of ['JobCard','job-card','jobCard','JobListItem','job-list-item','job-item','JobItem']) {
    try {
      const r = [...document.querySelectorAll(`[class*="${frag}"]`)]
        .filter(el => el.querySelector('a') && el.querySelector('h1,h2,h3,[class*="title"],[class*="position"]'))
      if (r.length > 1) return r
    } catch {}
  }
  // Strategy 3: article / li containing hokify job links
  const byUrl = [...document.querySelectorAll('article, li[class], div[class]')]
    .filter(el => {
      const a = el.querySelector('a[href]')
      if (!a) return false
      const href = a.getAttribute('href') || ''
      return href.includes('/job/') || href.includes('/jobs/') || href.includes('/stelle')
    })
  if (byUrl.length > 1) return byUrl

  // Strategy 4: generic repeated pattern with heading + link
  const candidates = [...document.querySelectorAll('[class]')]
    .filter(el => {
      const cls = (el.className || '').toLowerCase()
      if (cls.includes('header') || cls.includes('footer') || cls.includes('nav') || cls.includes('menu')) return false
      return el.querySelector('a[href]') && el.querySelector('h1,h2,h3,h4')
    })
  const sig = el => el.tagName + '|' + [...el.classList].slice(0, 2).join(' ')
  const groups = {}
  for (const el of candidates) { const s = sig(el); (groups[s] = groups[s] || []).push(el) }
  const best = Object.values(groups).sort((a, b) => b.length - a.length)[0] || []
  if (best.length > 1) return best

  return []
}

function findApplyButton() {
  const keywords = ['jetzt bewerben', 'schnellbewerbung', 'bewerben', 'bewerbung absenden', 'apply now', 'apply', 'sofort bewerben']
  const all = [...document.querySelectorAll('button, a')]
  for (const kw of keywords) {
    const found = all.find(el => el.textContent.trim().toLowerCase().includes(kw))
    if (found) return found
  }
  return find('[data-cy="apply-button"]', '[class*="apply-btn"]', '[class*="ApplyBtn"]', '[class*="apply-button"]')
}

function diagnose() {
  const cards = findJobCards()
  const allLinks = [...document.querySelectorAll('a[href]')]
    .filter(a => {
      const h = a.getAttribute('href') || ''
      return h.includes('/job') || h.includes('/stelle')
    })
    .slice(0, 5)
    .map(a => a.getAttribute('href'))

  const applyBtn = findApplyButton()

  return {
    url: window.location.href,
    title: document.title,
    totalElements: document.querySelectorAll('*').length,
    cardCount: cards.length,
    cardSignature: cards[0] ? {
      tag: cards[0].tagName,
      classes: cards[0].className?.substring(0, 80),
      dataCy: cards[0].getAttribute('data-cy'),
    } : null,
    sampleJobLinks: allLinks,
    applyButtonFound: !!applyBtn,
    applyButtonText: applyBtn?.textContent?.trim()?.substring(0, 40),
    h1: document.querySelector('h1')?.textContent?.trim()?.substring(0, 60),
    isNuxt: !!document.getElementById('__nuxt') || !!window.__nuxt__,
    isNext: !!document.getElementById('__NEXT_DATA__'),
  }
}

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  handle(msg).then(sendResponse).catch(err => sendResponse({ error: err.message }))
  return true
})

async function handle(msg) {
  switch (msg.action) {

    case 'diagnose': {
      await sleep(2000)
      return diagnose()
    }

    case 'checkLogin': {
      const indicators = [
        '[class*="UserAvatar"]', '[class*="user-avatar"]', '[class*="ProfileMenu"]',
        'a[href*="/logout"]', 'a[href*="/profil"]', '[data-cy="user-menu"]',
        '[class*="Avatar"]', 'a[href*="/mein-profil"]',
      ]
      return { value: indicators.some(sel => { try { return !!document.querySelector(sel) } catch { return false } }) }
    }

    case 'login': {
      const cookieBtn = [...document.querySelectorAll('button')].find(b =>
        b.textContent.toLowerCase().includes('alle akzeptieren') ||
        b.textContent.toLowerCase().includes('accept all') ||
        b.textContent.toLowerCase().includes('akzeptieren')
      ) || find('#onetrust-accept-btn-handler', '[class*="accept-all"]')
      if (cookieBtn) { cookieBtn.click(); await sleep(800) }

      const onLoginPage = window.location.pathname.includes('/login')
      if (!onLoginPage) {
        const loginLink = find('a[href*="/login"]', '[data-cy="login-link"]')
          || [...document.querySelectorAll('a,button')].find(el =>
              ['anmelden','einloggen','login'].includes(el.textContent.trim().toLowerCase()))
        if (loginLink) { loginLink.click(); return { navigating: true } }
        window.location.href = 'https://hokify.at/de/login'
        return { navigating: true }
      }
      await sleep(1200)
      const emailEl = find('input[type="email"]', 'input[name="email"]', 'input[placeholder*="E-Mail"]', '#email')
      const passEl  = find('input[type="password"]', 'input[name="password"]', '#password')
      if (!emailEl || !passEl) return { success: false, error: 'Login-Formular nicht gefunden' }
      await humanType(emailEl, msg.email); await sleep(500)
      await humanType(passEl,  msg.password); await sleep(400)
      const submitBtn = find('button[type="submit"]', '[data-cy="login-button"]')
        || [...document.querySelectorAll('button')].find(b =>
            b.textContent.toLowerCase().includes('einloggen') ||
            b.textContent.toLowerCase().includes('anmelden'))
      if (submitBtn) submitBtn.click()
      return { success: true }
    }

    case 'applyFilters': {
      const f = msg.filters || {}
      const loc = (f.location || 'linz').toLowerCase().replace(/\s+/g, '-')
      const params = new URLSearchParams()
      if (f.keywords) params.set('q', f.keywords)
      if (f.jobType === 'Teilzeit') params.set('employment_type', 'part_time')
      if (f.jobType === 'Vollzeit') params.set('employment_type', 'full_time')
      const query = params.toString()
      window.location.href = `https://hokify.at/de/jobs/oesterreich/${loc}` + (query ? '?' + query : '')
      return { ok: true }
    }

    case 'extractJobs': {
      const cards = await waitForContent(findJobCards, 1, 10000)
      if (!cards.length) return { jobs: [], debug: diagnose() }
      const f = msg.filters || {}
      let jobs = cards.slice(0, 30).map(card => parseCard(card, 'hokify'))
        .filter(j => j.url)
      if (f.jobType && f.jobType !== 'all')
        jobs = jobs.filter(j => j.jobType === f.jobType || j.jobType === 'k.A.')
      if (f.keywords) {
        const kw = f.keywords.toLowerCase()
        jobs = jobs.filter(j => j.title.toLowerCase().includes(kw) || j.company.toLowerCase().includes(kw))
      }
      return { jobs }
    }

    case 'applyToJob': {
      await sleep(1500)
      let phone = null
      const telEl = find('[href^="tel:"]', '[class*="phone"]', '[class*="telefon"]')
      if (telEl) phone = (telEl.getAttribute('href') || '').replace('tel:', '') || telEl.textContent.trim()

      const applyBtn = findApplyButton()
      if (applyBtn) {
        applyBtn.click(); await sleep(2500)
        const confirmBtn = [...document.querySelectorAll('button')].find(el => {
          const t = el.textContent.toLowerCase()
          return t.includes('schnellbewerbung') || t.includes('absenden') || t.includes('jetzt bewerben') || t.includes('bewerbung senden')
        })
        if (confirmBtn) { confirmBtn.click(); await sleep(1000) }
        return { success: true, phone }
      }
      return { success: false, phone }
    }

    default: return null
  }
}

function parseCard(card, site) {
  const title    = extractText(card, 'h1,h2,h3,h4,[class*="title"],[class*="heading"],[class*="position"],[class*="name"]') || 'Unbekannte Stelle'
  const company  = extractText(card, '[class*="company"],[class*="employer"],[class*="brand"],[class*="Company"],[class*="firm"]') || 'Unbekannt'
  const location = extractText(card, '[class*="location"],[class*="city"],[class*="address"],[class*="ort"]') || ''
  const salary   = extractText(card, '[class*="salary"],[class*="gehalt"],[class*="lohn"],[class*="wage"],[class*="Salary"]')
  const link     = card.querySelector('a[href]')
  const raw      = link ? link.getAttribute('href') : ''
  const url      = raw.startsWith('http') ? raw : raw ? 'https://hokify.at' + raw : ''
  const text     = card.textContent.toLowerCase()
  const jobType  = text.includes('teilzeit') ? 'Teilzeit' : text.includes('vollzeit') ? 'Vollzeit' : 'k.A.'
  return { id: crypto.randomUUID(), title: title.trim(), company: company.trim(), location: location.trim(), salary: salary?.trim() || null, url, site, jobType, status: 'new', foundAt: new Date().toISOString() }
}

function extractText(parent, selector) {
  for (const sel of selector.split(',')) {
    try { const el = parent.querySelector(sel.trim()); if (el?.textContent?.trim()) return el.textContent.trim() } catch {}
  }
  return null
}
