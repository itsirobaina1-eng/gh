const sleep = ms => new Promise(r => setTimeout(r, ms))

async function humanType(el, text) {
  el.focus(); el.value = ''
  el.dispatchEvent(new Event('focus', { bubbles: true }))
  await sleep(200)
  for (const ch of text) {
    el.value += ch
    el.dispatchEvent(new Event('input',  { bubbles: true }))
    el.dispatchEvent(new Event('change', { bubbles: true }))
    await sleep(40 + Math.random() * 60)
  }
}

function find(...selectors) {
  for (const sel of selectors) {
    try { const el = document.querySelector(sel); if (el) return el } catch {}
  }
  return null
}

// ── Wait until at least N elements appear (handles SPA lazy rendering) ──
async function waitForContent(getItems, minCount = 1, timeout = 10000) {
  const start = Date.now()
  while (Date.now() - start < timeout) {
    const items = getItems()
    if (items.length >= minCount) return items
    await sleep(600)
  }
  return getItems()
}

// ── Universal job-card finder ──
function findJobCards() {
  // Strategy 1: data-testid with "result", "job", "entry"
  for (const pat of ['[data-testid="search-result-entry"]', '[data-testid*="result"]', '[data-testid*="job-item"]', '[data-testid*="listing"]']) {
    try { const r = [...document.querySelectorAll(pat)]; if (r.length > 1) return r } catch {}
  }
  // Strategy 2: known class fragments
  for (const frag of ['ResultListItem', 'result-list-item', 'job-card', 'JobCard', 'search-result']) {
    try {
      const r = [...document.querySelectorAll(`[class*="${frag}"]`)]
        .filter(el => el.querySelector('a') && el.querySelector('h1,h2,h3,[class*="title"],[class*="heading"]'))
      if (r.length > 1) return r
    } catch {}
  }
  // Strategy 3: article / li with job URL link
  const byUrl = [...document.querySelectorAll('article, li[class]')]
    .filter(el => {
      const a = el.querySelector('a')
      if (!a) return false
      const href = a.getAttribute('href') || ''
      return href.includes('/job') || href.includes('/stelle') || href.includes('/iad/') || href.includes('/d/')
    })
  if (byUrl.length > 1) return byUrl

  // Strategy 4: any element with heading + link inside a repeated container
  const candidates = [...document.querySelectorAll('[class]')]
    .filter(el => {
      if (el.children.length < 1) return false
      const cls = (el.className || '').toLowerCase()
      if (cls.includes('header') || cls.includes('footer') || cls.includes('nav')) return false
      return el.querySelector('a[href]') && el.querySelector('h1,h2,h3,h4')
    })
  // group by tag+class signature and take the largest group
  const sig = el => el.tagName + '|' + [...el.classList].slice(0,2).join(' ')
  const groups = {}
  for (const el of candidates) { const s = sig(el); (groups[s] = groups[s] || []).push(el) }
  const best = Object.values(groups).sort((a,b) => b.length - a.length)[0] || []
  if (best.length > 1) return best

  return []
}

// ── Diagnostic: report what the extension actually sees ──
function diagnose() {
  const cards = findJobCards()
  const allLinks = [...document.querySelectorAll('a[href]')]
    .filter(a => {
      const h = a.getAttribute('href') || ''
      return h.includes('/job') || h.includes('/stelle') || h.includes('/iad/')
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
      testid: cards[0].getAttribute('data-testid'),
    } : null,
    sampleJobLinks: allLinks,
    applyButtonFound: !!applyBtn,
    applyButtonText: applyBtn?.textContent?.trim()?.substring(0, 40),
    h1: document.querySelector('h1')?.textContent?.trim()?.substring(0, 60),
    reactRoot: !!document.getElementById('__NEXT_DATA__') || !!document.getElementById('app') || !!document.getElementById('root'),
  }
}

function findApplyButton() {
  const keywords = ['jetzt bewerben', 'bewerben', 'apply', 'bewerbung senden', 'schnellbewerbung', 'sofort bewerben']
  const all = [...document.querySelectorAll('button, a')]
  for (const kw of keywords) {
    const found = all.find(el => el.textContent.trim().toLowerCase().includes(kw))
    if (found) return found
  }
  return find('[data-testid*="apply"]', '[class*="apply"]', '[href*="apply"]', '[data-cy*="apply"]')
}

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  handle(msg).then(sendResponse).catch(err => sendResponse({ error: err.message }))
  return true
})

async function handle(msg) {
  switch (msg.action) {

    case 'diagnose': {
      await sleep(2000)  // let SPA render
      return diagnose()
    }

    case 'checkLogin': {
      const indicators = [
        '[data-testid="header-user-menu"]', '.header-user-menu',
        '[class*="UserMenu"]', '[class*="user-menu"]', '[class*="logged-in"]',
        'a[href*="/iad/user/my-profile"]', 'a[href*="/iad/user/logout"]',
        'a[href*="logout"]', 'a[href*="profil"]', '[class*="Avatar"]',
      ]
      return { value: indicators.some(sel => { try { return !!document.querySelector(sel) } catch { return false } }) }
    }

    case 'login': {
      const cookieBtn = find('[data-testid="consent-accept-all"]', 'button[class*="accept"]', '#onetrust-accept-btn-handler')
        || [...document.querySelectorAll('button')].find(b =>
            b.textContent.toLowerCase().includes('akzeptieren') ||
            b.textContent.toLowerCase().includes('alle akzeptieren'))
      if (cookieBtn) { cookieBtn.click(); await sleep(800) }

      const onLoginPage = ['/user/login', '/user/einloggen', '/login'].some(p => window.location.pathname.includes(p))
      if (!onLoginPage) {
        const loginLink = find('a[href*="/user/login"]', 'a[href*="/user/einloggen"]', 'a[href*="login"]')
          || [...document.querySelectorAll('a')].find(a =>
              ['einloggen','anmelden','login'].includes(a.textContent.trim().toLowerCase()))
        if (loginLink) { loginLink.click(); return { navigating: true } }
        window.location.href = 'https://www.willhaben.at/iad/user/einloggen'
        return { navigating: true }
      }
      await sleep(1000)
      const emailEl  = find('input[name="email"]', 'input[type="email"]', '#email')
      const passEl   = find('input[name="password"]', 'input[type="password"]', '#password')
      const submitEl = find('button[type="submit"]', '[data-testid*="login"]', 'button[class*="login"]')
        || [...document.querySelectorAll('button')].find(b => b.textContent.toLowerCase().includes('einloggen'))
      if (!emailEl || !passEl || !submitEl) return { success: false, error: 'Formular nicht gefunden' }
      await humanType(emailEl, msg.email); await sleep(400)
      await humanType(passEl,  msg.password); await sleep(400)
      submitEl.click()
      return { success: true }
    }

    case 'applyFilters': {
      const f = msg.filters || {}
      const params = new URLSearchParams()
      if (f.keywords) params.set('keyword', f.keywords)
      if (f.location)  params.set('location', f.location)
      if (f.jobType === 'Teilzeit') params.set('workingTimeModels', 'PART_TIME')
      if (f.jobType === 'Vollzeit') params.set('workingTimeModels', 'FULL_TIME')
      const query = params.toString()
      window.location.href = 'https://www.willhaben.at/jobs' + (query ? '?' + query : '')
      return { ok: true }
    }

    case 'extractJobs': {
      const cards = await waitForContent(findJobCards, 1, 10000)
      if (!cards.length) return { jobs: [], debug: diagnose() }
      const f = msg.filters || {}
      let jobs = cards.slice(0, 30).map(card => parseCard(card, 'willhaben'))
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
      await sleep(1200)
      let phone = null
      const phoneEl = find('[href^="tel:"]', '[class*="phone"]', '[class*="telefon"]')
      if (phoneEl) phone = (phoneEl.getAttribute('href') || '').replace('tel:', '') || phoneEl.textContent.trim()

      const applyBtn = findApplyButton()
      if (applyBtn) {
        applyBtn.click(); await sleep(2500)
        const confirmBtn = [...document.querySelectorAll('button')].find(el => {
          const t = el.textContent.toLowerCase()
          return t.includes('senden') || t.includes('absenden') || t.includes('bewerbung senden') || t.includes('abschicken')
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
  const title    = extractText(card, 'h1,h2,h3,h4,[class*="title"],[class*="heading"],[class*="position"]') || 'Unbekannte Stelle'
  const company  = extractText(card, '[class*="company"],[class*="employer"],[class*="advertiser"],[class*="brand"]') || 'Unbekannt'
  const location = extractText(card, '[class*="location"],[class*="address"],[class*="city"],[class*="ort"]') || ''
  const salary   = extractText(card, '[class*="salary"],[class*="gehalt"],[class*="lohn"]')
  const link     = card.querySelector('a[href]')
  const raw      = link ? link.getAttribute('href') : ''
  const url      = raw.startsWith('http') ? raw : raw ? 'https://www.willhaben.at' + raw : ''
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
