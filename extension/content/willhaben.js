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

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  handle(msg).then(sendResponse).catch(err => sendResponse({ error: err.message }))
  return true
})

async function handle(msg) {
  switch (msg.action) {

    case 'checkLogin': {
      const indicators = [
        '[data-testid="header-user-menu"]', '.header-user-menu',
        '[class*="UserMenu"]', '[class*="user-menu"]', '[class*="logged-in"]',
        'a[href*="/iad/user/my-profile"]', 'a[href*="/iad/user/logout"]',
      ]
      return { value: indicators.some(sel => { try { return !!document.querySelector(sel) } catch { return false } }) }
    }

    case 'login': {
      const cookieBtn = find('[data-testid="consent-accept-all"]', 'button[class*="accept"]', '#onetrust-accept-btn-handler')
      if (cookieBtn) { cookieBtn.click(); await sleep(800) }

      const onLoginPage = ['/user/login', '/user/einloggen', '/login'].some(p => window.location.pathname.includes(p))
      if (!onLoginPage) {
        // try clicking the "Einloggen" link in the header first
        const loginLink = find(
          'a[href*="/user/login"]', 'a[href*="/user/einloggen"]',
          'a[data-testid*="login"]', 'a[href*="login"]'
        ) || [...document.querySelectorAll('a')].find(a =>
          a.textContent.trim().toLowerCase() === 'einloggen' ||
          a.textContent.trim().toLowerCase() === 'anmelden'
        )
        if (loginLink) {
          loginLink.click()
          return { navigating: true }
        }
        // fallback: try known URL variants
        const tryUrls = [
          'https://www.willhaben.at/iad/user/einloggen',
          'https://www.willhaben.at/iad/user/login',
          'https://www.willhaben.at/login',
        ]
        window.location.href = tryUrls[0]
        return { navigating: true }
      }

      await sleep(1000)
      const emailEl  = find('input[name="email"]', 'input[type="email"]', '#email')
      const passEl   = find('input[name="password"]', 'input[type="password"]', '#password')
      const submitEl = find('button[type="submit"]', 'button[data-testid="login-button"]', 'button[class*="login"]')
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
      if (f.location) params.set('location', f.location)
      if (f.jobType === 'Teilzeit') { params.set('workingTimeModel', 'PART_TIME'); params.set('workingTimeModels', 'PART_TIME') }
      if (f.jobType === 'Vollzeit') { params.set('workingTimeModel', 'FULL_TIME'); params.set('workingTimeModels', 'FULL_TIME') }
      const query = params.toString()
      window.location.href = 'https://www.willhaben.at/jobs' + (query ? '?' + query : '')
      return { ok: true }
    }

    case 'extractJobs': {
      await sleep(1500)
      const f = msg.filters || {}
      let jobs = extractJobCards('willhaben')
      if (f.jobType && f.jobType !== 'all')
        jobs = jobs.filter(j => j.jobType === f.jobType || j.jobType === 'k.A.')
      if (f.keywords) {
        const kw = f.keywords.toLowerCase()
        jobs = jobs.filter(j => j.title.toLowerCase().includes(kw) || j.company.toLowerCase().includes(kw))
      }
      return { jobs }
    }

    case 'applyToJob': {
      await sleep(1000)
      let phone = null
      const phoneEl = find('[href^="tel:"]', '[class*="phone"]', '[class*="telefon"]', '[class*="tel"]')
      if (phoneEl) {
        const href = phoneEl.getAttribute('href')
        phone = href ? href.replace('tel:', '') : phoneEl.textContent.trim()
      }
      const allBtns = [...document.querySelectorAll('button, a')]
      const applyBtn = allBtns.find(el => {
        const t = el.textContent.toLowerCase()
        return t.includes('bewerben') || t.includes('jetzt bewerben') || t.includes('auf stellenanzeige')
      }) || find('button[data-testid*="apply"]', 'a[data-testid*="apply"]', 'button[class*="apply"]')
      if (applyBtn) {
        applyBtn.click(); await sleep(2000)
        const confirmBtn = [...document.querySelectorAll('button')].find(el =>
          el.textContent.toLowerCase().includes('senden') ||
          el.textContent.toLowerCase().includes('absenden') ||
          el.textContent.toLowerCase().includes('bewerbung senden')
        )
        if (confirmBtn) { confirmBtn.click(); await sleep(1000) }
        return { success: true, phone }
      }
      return { success: !!phone, phone }
    }

    default: return null
  }
}

function extractJobCards(site) {
  const selectors = [
    'article[data-testid="search-result-entry"]', '[data-testid="search-result-entry"]',
    '.search-result-entry', '[class*="ResultListItem"]',
    '[class*="result-list-item"]', '[class*="job-card"]', 'section[class*="job"]',
  ]
  let cards = []
  for (const sel of selectors) {
    try { const f = [...document.querySelectorAll(sel)]; if (f.length) { cards = f; break } } catch {}
  }
  return cards.slice(0, 30).map(card => {
    const title    = extractText(card, 'h2,h3,[class*="title"],[class*="heading"]') || 'Unbekannte Stelle'
    const company  = extractText(card, '[class*="company"],[class*="employer"],[class*="advertiser"]') || 'Unbekannt'
    const location = extractText(card, '[class*="location"],[class*="address"],[class*="city"]') || 'Linz'
    const salary   = extractText(card, '[class*="salary"],[class*="gehalt"],[class*="lohn"]')
    const link     = card.querySelector('a')
    const url      = link ? (link.href.startsWith('http') ? link.href : 'https://www.willhaben.at' + link.getAttribute('href')) : ''
    const text     = card.textContent.toLowerCase()
    const jobType  = text.includes('teilzeit') ? 'Teilzeit' : text.includes('vollzeit') ? 'Vollzeit' : 'k.A.'
    return { id: crypto.randomUUID(), title: title.trim(), company: company.trim(), location: location.trim(), salary: salary?.trim() || null, url, site, jobType, status: 'new', foundAt: new Date().toISOString() }
  }).filter(j => j.url)
}

function extractText(parent, selector) {
  for (const sel of selector.split(',')) {
    try { const el = parent.querySelector(sel.trim()); if (el) return el.textContent.trim() } catch {}
  }
  return null
}
