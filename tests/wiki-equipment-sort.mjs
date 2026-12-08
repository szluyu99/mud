import {textContrast} from './text-contrast.mjs';

export async function wikiEquipmentSortChecks(browser, base, check) {
  const response = await fetch(base + 'wiki/zjmud.items.json');
  if (!response.ok) throw new Error('equipment fixture HTTP ' + response.status);
  const {items} = await response.json();
  const rings = Object.values(items).filter((i) => i.at === 'finger' && i.arm != null);
  const expectedProps = [...new Set(rings.flatMap((i) => Object.entries(i.ap || {}).filter(([k,v]) => typeof v === 'number' && v && k !== 'armor' && k !== 'damage').map(([k]) => k)))].sort();
  const context = () => browser.newContext({viewport: {width: 390, height: 844}, serviceWorkers: 'block'});
  const ready = (page) => page.waitForSelector('#equipment-compare tbody tr', {timeout: 15000});
  const values = (page, field) => page.evaluate((field) => { const th = [...document.querySelectorAll('#equipment-compare th')].find((h) => h.querySelector('button')?.dataset.equipmentSort === field); return [...document.querySelectorAll('#equipment-compare tbody tr')].map((r) => r.cells[th.cellIndex].hasAttribute('data-value') ? Number(r.cells[th.cellIndex].dataset.value) : null); }, field);
  const ordered = (data, ascending) => { const numbers = data.filter((n) => n != null); return numbers.every((n,i) => !i || (ascending ? numbers[i-1] <= n : numbers[i-1] >= n)) && data.slice(numbers.length).every((n) => n == null); };
  for (const fallback of [false, true]) {
    const ctx = await context(), page = await ctx.newPage();
    try {
      if (fallback) await page.addInitScript(() => {
        // Emulate engines without invokers and moveBefore; suppress Chromium's native command default.
        delete HTMLButtonElement.prototype.commandForElement;
        delete Element.prototype.moveBefore;
        document.addEventListener('click', (e) => { if (e.target.closest('button[data-equipment-sort]')) e.preventDefault(); }, true);
      });
      await page.goto(base + 'wiki/?g=zjmud#/slot/finger'); await ready(page);
      const props = await page.evaluate(() => [...document.querySelectorAll('#equipment-compare button[data-equipment-sort^="p:"]')].map((b) => b.dataset.equipmentSort.slice(2)).sort());
      check('wiki: equipment shows all numeric ring properties' + (fallback ? ' with fallback' : ''), JSON.stringify(props) === JSON.stringify(expectedProps) && props.length > 6, props);
      await page.evaluate(() => { window.__sortRows = [...document.querySelectorAll('#equipment-compare tbody tr')]; window.__sortHeader = document.querySelector('button[data-equipment-sort="weight"]'); });
      await page.click('button[data-equipment-sort="weight"]');
      const ascending = await page.waitForFunction(() => document.querySelector('button[data-equipment-sort="weight"]').closest('th').getAttribute('aria-sort') === 'ascending', null, {timeout: 5000}).then(() => true, () => false);
      check('wiki: equipment weight sorts numerically once' + (fallback ? ' with fallback' : ''), ascending && ordered(await values(page, 'weight'), true));
      check('wiki: equipment sorting preserves row identity and header focus', await page.evaluate(() => window.__sortRows.every((r) => [...document.querySelectorAll('#equipment-compare tbody tr')].includes(r)) && window.__sortHeader === document.activeElement && document.querySelectorAll('#equipment-compare th[aria-sort]').length === 1));
      check('wiki: equipment sorting announces one status and stores the URL state', /重量升序/.test(await page.locator('#equipment-sort-status').textContent()) && await page.evaluate(() => location.hash.includes('s=weight') && location.hash.includes('d=asc') && !document.querySelector('#equipment-compare').hasAttribute('aria-live')));
      await page.keyboard.press('Enter');
      const descending = await page.waitForFunction(() => document.querySelector('button[data-equipment-sort="weight"]').closest('th').getAttribute('aria-sort') === 'descending', null, {timeout: 5000}).then(() => true, () => false);
      check('wiki: equipment sort toggles by keyboard', descending && ordered(await values(page, 'weight'), false));
      await page.reload(); await ready(page);
      check('wiki: equipment sort direction survives reload', await page.locator('button[data-equipment-sort="weight"]').evaluate((b) => b.closest('th').getAttribute('aria-sort') === 'descending') && ordered(await values(page, 'weight'), false));
      await page.click('button[data-equipment-sort="p:warm"]');
      await page.waitForFunction(() => document.querySelector('button[data-equipment-sort="p:warm"]').closest('th').getAttribute('aria-sort') === 'ascending');
      const property = await values(page, 'p:warm');
      check('wiki: missing equipment properties sort last rather than acting as zero', property.some((n) => n == null) && ordered(property, true));
      await page.click('button[data-equipment-sort="p:warm"]');
      await page.waitForFunction(() => document.querySelector('button[data-equipment-sort="p:warm"]').closest('th').getAttribute('aria-sort') === 'descending');
      check('wiki: missing properties stay last in descending order', ordered(await values(page, 'p:warm'), false));
      check('wiki: wide equipment table scrolls without widening the page', await page.evaluate(() => document.documentElement.scrollWidth-document.documentElement.clientWidth <= 1 && document.querySelector('#equipment-compare').parentElement.tabIndex === 0));
      const pinned = await page.evaluate(() => { const t = document.querySelector('#equipment-compare'), w = t.parentElement; w.scrollLeft = w.scrollWidth; const c = t.tBodies[0].rows[0].cells[0]; return {position: getComputedStyle(c).position, offset: c.getBoundingClientRect().left-w.getBoundingClientRect().left, scrolled: w.scrollLeft > 0}; });
      check('wiki: equipment names remain visible when scrolling to far-right properties', pinned.scrolled && pinned.position === 'sticky' && Math.abs(pinned.offset) < 2, pinned);
    } finally { await ctx.close(); }
  }
  {
    const ctx = await context(), page = await ctx.newPage();
    try {
      const shoes = Object.entries(items).filter(([,i]) => i.arm != null && ['boots','feet'].includes(i.at)).map(([f]) => f).sort();
      const seen = [];
      for (const alias of ['boots','feet']) { await page.goto(base + 'wiki/?g=zjmud#/slot/' + alias); await ready(page); seen.push(await page.evaluate(() => [...document.querySelectorAll('#equipment-compare tbody tr')].map((r) => r.dataset.item).sort())); }
      check('wiki: both shoe aliases compare the same complete group', seen.every((a) => JSON.stringify(a) === JSON.stringify(shoes)), {expected: shoes.length, rows: seen.map((a) => a.length)});
      await page.goto(base + 'wiki/?g=zjmud#/slot/cloth'); await ready(page);
      const cloth = await page.evaluate(() => [...document.querySelectorAll('#equipment-compare tbody tr')].map((r) => r.dataset.item));
      const expected = Object.entries(items).filter(([,i]) => i.at === 'cloth' && i.arm != null).map(([f]) => f);
      check('wiki: cloth comparison excludes non-armor objects and matches its category count', cloth.length === expected.length && cloth.every((f) => expected.includes(f)) && !cloth.includes('/clone/misc/brush') && !cloth.includes('/d/heimuya/npc/obj/yancao'));
      const robe = '/d/changan/npc/obj/sengpao';
      const dodge = await page.evaluate((robe) => { const row = [...document.querySelectorAll('#equipment-compare tbody tr')].find((r) => r.dataset.item === robe); const th = document.querySelector('button[data-equipment-sort="p:dodge"]').closest('th'); return row?.cells[th.cellIndex].textContent.trim(); }, robe);
      check('wiki: armor properties are not overwritten by a conflicting weapon map', dodge === '+' + items[robe].ap.dodge, dodge);
      await page.selectOption('#theme', 'paper');
      await page.waitForFunction(() => document.documentElement.dataset.theme === 'light', null, {timeout: 5000});
      const colors = await page.evaluate(() => [...document.querySelectorAll('#equipment-compare tbody td.n')].map((e) => ({fg: getComputedStyle(e).color, bg: getComputedStyle(e).backgroundColor, under: getComputedStyle(document.body).backgroundColor})));
      check('wiki: light equipment numbers remain readable beyond the first row', colors.every((c) => textContrast(c.fg, c.bg, c.under) >= 4.5));
      check('wiki: equipment header buttons retain compact accessible hit targets', await page.evaluate(() => [...document.querySelectorAll('#equipment-compare button')].every((b) => b.getBoundingClientRect().height >= 24)));
    } finally { await ctx.close(); }
  }
}
