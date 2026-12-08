import {textContrast} from './text-contrast.mjs';

export async function wikiSkipChecks(browser, base, check) {
  for (const width of [390, 1280]) {
    const ctx = await browser.newContext({viewport: {width, height: 844}, serviceWorkers: 'block'});
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    try {
      await page.goto(base + 'wiki/?g=zjmud#/stats');
      await page.waitForSelector('#coverage-table', {timeout: 15000});
      await page.waitForTimeout(300);
      const before = await page.evaluate(() => {
        const a = document.getElementById('skip'), s = getComputedStyle(a), r = a.getBoundingClientRect();
        return {hash: location.hash, hiddenTop: r.bottom <= 0, visibility: s.visibility, label: a.textContent.trim()};
      });
      check('wiki: the skip link is out of sight until focused at ' + width,
        before.hash === '#/stats' && before.hiddenTop && before.visibility !== 'hidden' && before.label === '跳到正文', before);

      await page.keyboard.press('Tab');
      await page.waitForTimeout(250);
      const focused = await page.evaluate(() => {
        const a = document.getElementById('skip'), s = getComputedStyle(a), r = a.getBoundingClientRect();
        return {id: document.activeElement.id, top: Math.round(r.top), visible: r.top >= 0 && r.left >= 0, fg: s.color, bg: s.backgroundColor};
      });
      check('wiki: first Tab reaches a visible skip link at ' + width,
        focused.id === 'skip' && focused.visible && textContrast(focused.fg, focused.bg) >= 4.5, focused);

      await page.keyboard.press('Enter');
      await page.waitForFunction(() => document.activeElement && document.activeElement.id === 'main', null, {timeout: 5000}).catch(() => {});
      await page.waitForTimeout(600);
      const after = await page.evaluate(() => {
        const m = document.getElementById('main').getBoundingClientRect();
        const hd = document.querySelector('header');
        const h2 = document.querySelector('main h2');
        return {active: document.activeElement.id, hash: location.hash, top: Math.round(m.top),
          head: hd ? Math.round(hd.offsetHeight) : 0, h2Top: h2 ? Math.round(h2.getBoundingClientRect().top) : -1, vh: innerHeight};
      });
      check('wiki: the skip link focuses the main content without changing the route at ' + width,
        after.active === 'main' && after.hash === '#/stats' && after.top >= after.head - 1 && after.top <= after.head + 24 &&
        after.h2Top > after.head - 1 && after.h2Top < after.vh, after);

      await page.keyboard.press('Tab');
      const next = await page.evaluate(() => !!document.activeElement.closest('main'));
      check('wiki: Tab continues inside the main content after skipping at ' + width, next);
      check('wiki: the skip link adds no overflow or page errors at ' + width,
        errors.length === 0 && await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth <= 1), errors);
    } finally { await ctx.close(); }
  }
}
