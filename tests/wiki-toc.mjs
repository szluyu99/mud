export async function wikiTocChecks(browser, base, check) {
  const load = async (page) => {
    await page.goto(base + 'wiki/?g=zjmud#/stats');
    await page.waitForSelector('#coverage-table', {timeout: 15000});
    await page.waitForTimeout(300);
    await page.evaluate(() => { const d = document.querySelector('details.colsidetoc'); if (d) d.open = true; });
  };
  const jump = (page) => page.evaluate(() => {
    const links = [...document.querySelectorAll('.colside a[href^="#sec"], .colsidetoc a[href^="#sec"]')];
    const a = links[Math.min(2, links.length - 1)];
    if (!a) return null;
    const href = a.getAttribute('href');
    a.click();
    return href;
  });
  const target = (page, href) => page.evaluate((href) => {
    const el = document.querySelector(href), hd = document.querySelector('header');
    const r = el ? el.getBoundingClientRect() : null;
    return {hash: location.hash, top: r ? Math.round(r.top) : null, head: hd ? Math.round(hd.offsetHeight) : 0, y: Math.round(scrollY)};
  }, href);

  for (const width of [390, 1280]) {
    const ctx = await browser.newContext({viewport: {width, height: 844}, serviceWorkers: 'block'});
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    try {
      await load(page);
      const href = await jump(page);
      check('wiki: the page TOC has section links at ' + width, !!href && /^#sec\d+$/.test(href), href);
      await page.waitForTimeout(900);
      const hit = await target(page, href);
      check('wiki: TOC jumps land below the sticky header at ' + width,
        hit.hash === '#/stats' && hit.y > 200 && hit.top >= hit.head - 1 && hit.top <= hit.head + 30, hit);
      await page.evaluate(() => document.querySelector('a.backtop').click());
      await page.waitForFunction(() => scrollY < 4, null, {timeout: 5000});
      check('wiki: the TOC back-to-top link returns to the top at ' + width,
        await page.evaluate(() => location.hash === '#/stats'), await page.evaluate(() => ({y: scrollY, hash: location.hash})));
      check('wiki: the page TOC adds no page errors at ' + width, errors.length === 0, errors);
    } finally { await ctx.close(); }
  }

  {
    const ctx = await browser.newContext({viewport: {width: 1280, height: 844}, reducedMotion: 'reduce', serviceWorkers: 'block'});
    const page = await ctx.newPage();
    try {
      await load(page);
      const href = await jump(page);
      await page.waitForTimeout(80);
      const hit = await target(page, href);
      check('wiki: reduced motion jumps straight to the TOC section',
        hit.hash === '#/stats' && hit.top >= hit.head - 1 && hit.top <= hit.head + 30, hit);
    } finally { await ctx.close(); }
  }
}
