// Help bodies are optional startup data, but must remain complete and usable offline.
export async function wikiHelpChecks(browser, base, check) {
  const get = async (file) => { const r = await fetch(base + 'wiki/' + file); if (!r.ok) throw new Error(file + ' HTTP ' + r.status); return r.json(); };
  const [meta, pack, full] = await Promise.all([get('zjmud.meta.json'), get('zjmud.help-text.json'), get('zjmud.json')]);
  const oldMeta = {...meta, help: pack.help}; delete oldMeta.helpTextPending;
  const before = Buffer.byteLength(JSON.stringify(oldMeta)), after = Buffer.byteLength(JSON.stringify(meta));
  check('wiki: startup metadata omits most help body bytes while retaining the directory', meta.helpTextPending && meta.help.length === pack.help.length && before-after > Buffer.byteLength(JSON.stringify(pack.help))*0.8, {before, after, saved: before-after});
  check('wiki: lazy help pack preserves every original help article', JSON.stringify(pack.help) === JSON.stringify(full.help));
  const sample = pack.help.find((h) => h.k === 'newbie') || pack.help.find((h) => h.x.length > 200);
  const other = pack.help.find((h) => h.k !== sample.k && h.x.length > 100);
  // HTML <pre> normalizes CRLF and ignores its first newline, as before this split.
  const htmlText = (text) => text.replace(/\r\n?/g, '\n').replace(/^\n/, '');
  const context = (workers = 'block') => browser.newContext({viewport: {width: 390, height: 844}, serviceWorkers: workers});
  const rendered = (page) => page.waitForSelector('main pre.helptext', {timeout: 15000}).then(() => true, () => false);
  {
    const ctx = await context(), page = await ctx.newPage(); let bodies = 0;
    page.on('request', (r) => { if (r.url().includes('zjmud.help-text.json')) bodies++; });
    try {
      await page.goto(base + 'wiki/?g=zjmud#/');
      await page.waitForSelector('main .homebar');
      check('wiki: homepage does not request help bodies', bodies === 0);
      await page.goto(base + 'wiki/?g=zjmud#/help');
      await page.waitForFunction(() => /游戏里的帮助/.test(document.querySelector('main h2')?.textContent || ''));
      check('wiki: help directory does not request article bodies', bodies === 0);
      await page.goto(base + 'wiki/?g=zjmud#/help/' + encodeURIComponent(sample.k));
      const ready = await rendered(page);
      const text = await page.locator('pre.helptext').textContent();
      check('wiki: opening an article loads its unmodified help text', ready && text === htmlText(sample.x) && bodies === 1, {bodies, expectedLength: htmlText(sample.x).length, actualLength: text?.length});
      await page.goto(base + 'wiki/?g=zjmud#/help/' + encodeURIComponent(other.k));
      await rendered(page);
      check('wiki: later articles reuse the already-loaded help pack', await page.locator('pre.helptext').textContent() === htmlText(other.x) && bodies === 1);
    } finally { await ctx.close(); }
  }
  for (const failure of ['503', 'incomplete']) {
    const ctx = await context(), page = await ctx.newPage(); let attempts = 0;
    try {
      await page.route('**/zjmud.help-text.json', (r) => ++attempts === 1 ? r.fulfill(failure === '503' ? {status: 503, body: 'temporary'} : {status: 200, contentType: 'application/json', body: '{"help":[]}'}) : r.continue());
      await page.goto(base + 'wiki/?g=zjmud#/help/' + encodeURIComponent(sample.k));
      const warned = await page.waitForSelector('button[data-retry]', {timeout: 12000}).then(() => true, () => false);
      check('wiki: ' + failure + ' help pack reports an error instead of displaying placeholders', warned && !await page.locator('pre.helptext').count());
      if (warned) await page.click('button[data-retry]');
      const ready = await rendered(page);
      check('wiki: ' + failure + ' help pack recovers through retry', ready && attempts === 2 && await page.locator('pre.helptext').textContent() === htmlText(sample.x));
    } finally { await ctx.close(); }
  }
  {
    const ctx = await context(), page = await ctx.newPage(); let requests = 0;
    try {
      await page.route('**/zjmud.meta.json', (r) => r.fulfill({status: 200, contentType: 'application/json', body: JSON.stringify(oldMeta)}));
      page.on('request', (r) => { if (r.url().includes('zjmud.help-text.json')) requests++; });
      await page.goto(base + 'wiki/?g=zjmud#/help/' + encodeURIComponent(sample.k));
      const ready = await rendered(page);
      check('wiki: older full metadata remains compatible without a new help request', ready && requests === 0 && await page.locator('pre.helptext').textContent() === htmlText(sample.x));
    } finally { await ctx.close(); }
  }
  {
    const ctx = await context(), page = await ctx.newPage(); let requests = 0;
    const expected = pack.help.filter((h) => h.x.includes('长剑')).slice(0, 6).map((h) => h.k);
    try {
      page.on('request', (r) => { if (r.url().includes('zjmud.help-text.json')) requests++; });
      await page.goto(base + 'wiki/?g=zjmud#/item/%2Fclone%2Fweapon%2Fchangjian');
      await page.waitForFunction(() => document.querySelector('main h2')?.textContent === '长剑', null, {timeout: 15000});
      const actual = await page.evaluate(() => { const h = [...document.querySelectorAll('main h3')].find((h) => h.textContent === '说明里提到它'); return h ? [...h.nextElementSibling.querySelectorAll('a')].map((a) => decodeURIComponent(a.getAttribute('href').slice('#/help/'.length))) : []; });
      check('wiki: item pages retain their references into help articles', requests === 1 && JSON.stringify(actual) === JSON.stringify(expected), {references: actual.length});
    } finally { await ctx.close(); }
  }
  {
    const ctx = await context('allow'), page = await ctx.newPage(), failures = [];
    page.on('requestfailed', (r) => failures.push({url: r.url(), error: r.failure()?.errorText}));
    try {
      await page.goto(base + 'wiki/?g=zjmud#/');
      await page.waitForSelector('main .homebar');
      await page.waitForFunction(() => !!navigator.serviceWorker.controller, null, {timeout: 15000});
      // waitForFunction treats an async predicate's Promise as truthy in this runtime.
      // Await each Cache API read explicitly instead of going offline before it finishes.
      let cachedKey = false;
      for (const end = Date.now() + 45000; Date.now() < end;) {
        cachedKey = await page.evaluate(async (article) => {
          const cache = await caches.open('mud-site');
          const key = (await cache.keys()).find((r) => new URL(r.url).pathname.endsWith('/wiki/zjmud.help-text.json'));
          if (!key) return false;
          const response = await cache.match(key);
          if (!response) return false;
          const data = await response.json();
          return data.help?.some((h) => h.k === article.k && h.x === article.x) ? key.url : false;
        }, sample).catch(() => false);
        if (cachedKey) break;
        await page.waitForTimeout(100);
      }
      if (!cachedKey) { check('wiki: background cache keeps help articles readable offline', false, 'background cache timed out'); return; }
      await ctx.setOffline(true);
      await page.evaluate((k) => { location.hash = '#/help/' + encodeURIComponent(k); }, sample.k);
      const ready = await rendered(page);
      check('wiki: background cache keeps help articles readable offline', ready && await page.locator('pre.helptext').textContent() === htmlText(sample.x), {failures, cached: !!cachedKey});
    } finally { await ctx.close(); }
  }
}
