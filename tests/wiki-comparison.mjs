// Comparison pages must preserve table geometry and provide a working entry point.
export async function wikiComparisonChecks(browser, base, check) {
  {
    const ctx = await browser.newContext({viewport: {width: 390, height: 844}, serviceWorkers: 'block'});
    const page = await ctx.newPage();
    await page.goto(base + 'wiki/?g=zjmud#/cmp');
    const ready = await page.waitForFunction(() => document.querySelectorAll('main .cards2 a[href^="#/cmp/"]').length > 3, null, {timeout: 10000}).then(() => true, () => false);
    check('wiki: comparison navigation offers skill categories instead of a missing-entry message', ready && !/没有这个条目/.test(await page.locator('main').innerText()));
    if (ready) {
      await page.locator('main .cards2 a[href^="#/cmp/"]').first().click();
      const opened = await page.waitForFunction(() => document.querySelectorAll('main table.slot tbody tr').length > 0, null, {timeout: 10000}).then(() => true, () => false);
      check('wiki: a comparison category opens a populated skill table', opened);
      await page.goto(base + 'wiki/?g=zjmud#/cmp/yunu-sword');
      await page.waitForFunction(() => /武功对比/.test(document.querySelector('main h2')?.textContent || ''), null, {timeout: 10000});
      const dupText = await page.locator('main').innerText();
      check('wiki: a same-named skill in the comparison table is marked with its id', /yunv-jian/.test(dupText), dupText.slice(0, 240));
      await page.goto(base + 'wiki/?g=zjmud#/cmp');
      await page.waitForSelector('main .cards2 a[href*="type=force"]');
      const force = page.locator('main .cards2 a[href*="type=force"]');
      const expected = Number((await force.locator('span').innerText()).match(/\d+/)[0]);
      await force.click();
      await page.waitForFunction(() => /武功对比：/.test(document.querySelector('main h2')?.textContent || ''), null, {timeout: 10000});
      const count = await page.locator('main table.slot tbody tr').count();
      const description = await page.locator('main > .muted').first().innerText();
      check('wiki: a chosen attack type does not mix in other types from a multi-type skill', count === expected && /可激发为 基本内功）/.test(description), {expected, count, description});
    }
    await ctx.close();
  }
  for (const width of [390, 1280]) for (const route of ['cmp/huashan-sword', 'slot/w:sword', 'item/%2Fclone%2Fweapon%2Fchangjian']) {
    const ctx = await browser.newContext({viewport: {width, height: 844}, serviceWorkers: 'block'});
    const page = await ctx.newPage();
    await page.goto(base + 'wiki/?g=zjmud#/' + route);
    const loaded = await page.waitForFunction(() => !!document.querySelector('main table.slot tr.top'), null, {timeout: 12000}).then(() => true, () => false);
    const shape = await page.evaluate(() => {
      const tr = document.querySelector('main table.slot tr.top');
      const table = tr?.closest('table'), wrapper = table?.parentElement;
      if (!tr) return {};
      const cells = [...tr.cells].map((c) => c.getBoundingClientRect());
      const heads = [...table.querySelectorAll('thead th')].map((c) => c.getBoundingClientRect());
      return {
        rowDisplay: getComputedStyle(tr).display,
        headerDisplay: getComputedStyle(document.querySelector('header .top')).display,
        aligned: cells.every((c, i) => Math.abs(c.y-cells[0].y) < 1 && Math.abs(c.x-heads[i].x) < 1),
        overflow: document.documentElement.scrollWidth-document.documentElement.clientWidth,
        namedScroll: wrapper?.getAttribute('role') === 'region' && !!(wrapper.getAttribute('aria-label') || document.getElementById(wrapper.getAttribute('aria-labelledby'))?.textContent) && wrapper.tabIndex === 0,
        scopedHeaders: [...table.querySelectorAll('thead th')].every((h) => h.scope === 'col'),
        canScroll: wrapper.scrollWidth > wrapper.clientWidth
      };
    });
    check('wiki: ' + route + ' keeps its highlighted row aligned at ' + width, loaded && shape.rowDisplay === 'table-row' && shape.headerDisplay === 'flex' && shape.aligned && shape.overflow <= 1, shape);
    check('wiki: ' + route + ' exposes a named keyboard-scrollable comparison table at ' + width, shape.namedScroll && shape.scopedHeaders);
    if (width === 390 && loaded && shape.canScroll) {
      const scroll = page.locator('main table.slot').first().locator('..');
      await scroll.focus();
      await page.keyboard.press('ArrowRight');
      const moved = await page.waitForFunction(() => document.querySelector('main table.slot').parentElement.scrollLeft > 0, null, {timeout: 3000}).then(() => true, () => false);
      check('wiki: ' + route + ' scrolls horizontally with the keyboard', moved);
    }
    await ctx.close();
  }
}
