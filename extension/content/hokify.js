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

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  handle(msg).then(sendResponse).catch(err => sendResponse({ error: err.message }))
  return true
})

async function handle(msg) {
  switch (msg.action) {

    case 'checkLogin': {
      const indicators = [
        '[class*="UserAvatar"]', '[class*="user-avatar"]', '[class*="ProfileMenu"]',
        'a[href*="/logout"]', 'a[href*="/profil"]', '[data-cy="user-menu"]',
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
        // try clicking "Anmelden" in the header first
        const loginLink = find(
          'a[href*="/login"]', 'a[data-cy="login-link"]', '[class*="login-link"]'
        ) || [...document.querySelectorAll('a, button')].find(el =>
          el.textContent.trim().toLowerCase() === 'anmelden' ||
          el.textContent.trim().toLowerCase() === 'einloggen'
        )
        if (loginLink) { loginLink.click(); return { navigating: true } }
        // fallback URL variants
        const tryUrl = window.location.hostname.includes('hokify.at')
          ? 'https://hokify.at/de/login'
          : 'https://hokify.at/login'
        window.location.href = tryUrl
        return { navigating: true }
      }
      await sleep(1200)
      const emailEl = find('input[type="email"]', 'input[name="email"]', 'input[placeholder*="E-Mail"]', '#email')
      const passEl  = find('input[type="password"]', 'input[name="password"]', '#password')
      if (!emailEl || !passEl) return { success: false, error: 'Login-Formular nicht gefunden' }
      await humanType(emailEl, msg.email); await sleep(500)
      await humanType(passEl,  msg.password); await sleep(400)
      const submitBtn = find('button[type="submit"]', 'button[data-cy="login-button"]') ||
        [...document.querySelectorAll('button')].find(b =>
          b.textContent.toLowerCase().includes('einloggen') ||
          b.textContent.toLowerCase().includes('login') ||
          b.textContent.toLowerCase().includes('anmelden')
        )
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
      await sleep(2000)
      const f = msg.filters || {}
      if (f.jobType && f.jobType !== 'all') {
        const filterBtn = [...document.querySelectorAll('label, button[class*="filter"], [class*="filter"] button')]
          .find(el => el.textContent.trim() === f.jobType)
        if (filterBtn) { filterBtn.click(); await sleep(1500) }
      }
      let jobs = extractJobCards('hokify')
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
      const telEl = find('[href^="tel:"]', '[class*="phone"]', '[class*="telefon"]')
      if (telEl) { const href = telEl.getAttribute('href'); phone = href ? href.replace('tel:', '') : telEl.textContent.trim() }
      const applyBtn = [...document.querySelectorAll('button, a')].find(el => {
        const t = el.textContent.toLowerCase()
        return t.includes('jetzt bewerben') || t.includes('bewerben') || t === 'apply'
      }) || find('[data-cy="apply-button"]', '[class*="apply-btn"]')
      if (applyBtn) {
        applyBtn.click(); await sleep(2500)
        const quickApply = [...document.querySelectorAll('button')].find(el =>
          el.textContent.toLowerCase().includes('schnellbewerbung') ||
          el.textContent.toLowerCase().includes('bewerbung absenden') ||
          el.textContent.toLowerCase().includes('jetzt bewerben')
        )
        if (quickApply) { quickApply.click(); await sleep(1000) }
        return { success: true, phone }
      }
      return { success: !!phone, phone }
    }

    default: return null
  }
}

function extractJobCards(site) {
  const selectors = [
    '[class*="job-card"]', '[class*="jobCard"]', '[class*="JobCard"]',
    '[data-cy="job-card"]', 'article[class*="job"]',
    '[class*="job-list-item"]', '[class*="JobListItem"]', '.job-listing-item',
  ]
  let cards = []
  for (const sel of selectors) {
    try { const f = [...document.querySelectorAll(sel)]; if (f.length) { cards = f; break } } catch {}
  }
  return cards.slice(0, 30).map(card => {
    const title    = extractText(card, 'h2,h3,[class*="title"],[class*="heading"],[class*="position"]') || 'Unbekannte Stelle'
    const company  = extractText(card, '[class*="company"],[class*="employer"],[class*="brand"],[class*="Company"]') || 'Unbekannt'
    const location = extractText(card, '[class*="location"],[class*="city"],[class*="address"]') || 'Linz'
    const salary   = extractText(card, '[class*="salary"],[class*="gehalt"],[class*="lohn"],[class*="wage"]')
    const link     = card.querySelector('a')
    const url      = link ? (link.href.startsWith('http') ? link.href : 'https://hokify.at' + link.getAttribute('href')) : ''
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
