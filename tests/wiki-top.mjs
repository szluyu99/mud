import {textContrast} from './text-contrast.mjs';

export async function wikiTopChecks(browser, base, check) {
  for (const width of [390, 1280]) {
    const ctx = await browser.newContext({viewport: {width, height: 844}, serviceWorkers: 'block'});
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    try {
      await page.goto(base + 'wiki/?g=zjmud#/stats');
      await page.waitForSelector('#coverage-table', {timeout: 15000});
      await page.waitForTimeout(300);
      const hidden = await page.evaluate(() => {
        const b = document.getElementById('totop');
        return {on: b.classList.contains('on'), visibility: getComputedStyle(b).visibility, label: b.getAttribute('aria-label')};
      });
      check('wiki: the back-to-top button stays hidden at the top at ' + width, !hidden.on && hidden.visibility === 'hidden' && hidden.label === '回到顶部', hidden);

      await page.evaluate(() => scrollTo(0, 2600));
      await page.waitForFunction(() => document.getElementById('totop').classList.contains('on'), null, {timeout: 5000});
      await page.waitForTimeout(250);
      const shown = await page.evaluate(() => {
        const b = document.getElementById('totop'), s = getComputedStyle(b), r = b.getBoundingClientRect();
        return {
          visibility: s.visibility, opacity: s.opacity,
          fg: s.color, bg: s.backgroundColor,
          size: [Math.round(r.width), Math.round(r.height)],
          inView: r.left >= 0 && r.top >= 0 && r.right <= innerWidth && r.bottom <= innerHeight,
          y: scrollY,
        };
      });
      check('wiki: the back-to-top button appears after scrolling a screen at ' + width,
        shown.visibility === 'visible' && shown.opacity === '1' && shown.inView && shown.size.every((n) => n >= 36) && shown.y > 800, shown);
      check('wiki: the back-to-top arrow meets text contrast at ' + width, textContrast(shown.fg, shown.bg) >= 4.5, textContrast(shown.fg, shown.bg));

      await page.focus('#totop');
      await page.keyboard.press('Enter');
      await page.waitForFunction(() => scrollY < 4, null, {timeout: 5000});
      await page.waitForFunction(() => !document.getElementById('totop').classList.contains('on'), null, {timeout: 5000});
      const after = await page.evaluate(() => ({y: scrollY, visibility: getComputedStyle(document.getElementById('totop')).visibility}));
      check('wiki: the back-to-top button returns to the top and hides again at ' + width, after.y < 4 && after.visibility === 'hidden', after);
      check('wiki: the back-to-top button adds no overflow or page errors at ' + width,
        errors.length === 0 && await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth <= 1), errors);
    } finally { await ctx.close(); }
  }
}
