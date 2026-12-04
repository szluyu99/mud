import fs from 'node:fs';

export async function wikiSkillCompareChecks(browser, base, check) {
  const combat = fs.readFileSync(new URL('../games/zjmud/mudlib/adm/daemons/combatd.c', import.meta.url), 'utf8');
  check('wiki: comparison percentage explanation matches normal combat formulas', /damage\s*\+=\s*action\["damage"\]\s*\*\s*damage\s*\/\s*100/.test(combat) && /damage_bonus\s*\+=\s*action\["force"\]\s*\*\s*damage_bonus\s*\/\s*100/.test(combat));
  const thresholdSource = fs.readFileSync(new URL('../games/zjmud/mudlib/kungfu/skill/huashan-sword.c', import.meta.url), 'utf8');
  check('wiki: level-threshold warning is backed by a strict query_action comparison', /if\s*\(level\s*>\s*action\[i-1\]\["lvl"\]\)/.test(thresholdSource));
  const response = await fetch(base + 'wiki/zjmud.skills.json');
  if (!response.ok) throw new Error('skill fixture HTTP ' + response.status);
  const pack = await response.json(), skills = pack.skills;
  const candidates = Object.entries(skills).filter(([,s]) => s.type === 'martial' && (s.st?.act || []).length && (s.enable || []).includes('sword'));
  const match = (s, f) => f === 'teach' ? (s.teach || []).length : f === 'books' ? (s.books || []).length : f === 'unrecorded' ? !(s.teach || []).length && !(s.books || []).length : true;
  const context = () => browser.newContext({viewport: {width: 390, height: 844}, serviceWorkers: 'block'});
  {
    const ctx = await context(), page = await ctx.newPage();
    try {
      await page.goto(base + 'wiki/?g=zjmud#/cmp/huashan-sword?type=sword');
      await page.waitForSelector('#skill-compare', {timeout: 15000});
      const text = await page.locator('main').innerText();
      check('wiki: skill comparison explains ratios instead of fixed damage points', /100% 不是固定 100 点伤害/.test(text) && /力量附加项/.test(text) && /不是实战伤害或最强武功排名/.test(text));
      for (const filter of ['', 'teach', 'books', 'unrecorded']) {
        await page.goto(base + 'wiki/?g=zjmud#/cmp/huashan-sword?type=sword' + (filter ? '&f=' + filter : ''));
        await page.waitForFunction((filter) => [...document.querySelectorAll('main .chips a[aria-current="true"]')].some((a) => (a.getAttribute('href').includes('&f=' + filter) || (!filter && !a.getAttribute('href').includes('&f=')))), filter, {timeout: 12000});
        const actual = await page.evaluate(() => [...document.querySelectorAll('#skill-compare tbody tr[data-skill]')].map((r) => r.dataset.skill).sort());
        const expected = candidates.filter(([,s]) => match(s, filter)).map(([id]) => id).sort();
        check('wiki: ' + (filter || 'all') + ' comparison filter agrees with teaching/book records', JSON.stringify(actual) === JSON.stringify(expected), {expected: expected.length, actual: actual.length});
        check('wiki: skill-source filter retains its selected attack type', await page.evaluate(() => location.hash.includes('type=sword')));
      }
      check('wiki: comparison source claims remain conditional', /门槛、对象与入口/.test(await page.locator('main').innerText()) && !/玩家学不到。/.test(await page.locator('main').innerText()));
      const pinned = await page.evaluate(() => { const t = document.querySelector('#skill-compare'), w = t.parentElement; w.scrollLeft = w.scrollWidth; const c = t.tBodies[0].rows[0].cells[0]; return {scrolled: w.scrollLeft > 0, sticky: getComputedStyle(c).position === 'sticky', offset: c.getBoundingClientRect().left-w.getBoundingClientRect().left}; });
      check('wiki: skill names remain visible beside far-right learning-source fields', pinned.scrolled && pinned.sticky && Math.abs(pinned.offset) < 2, pinned);
      await page.goto(base + 'wiki/?g=zjmud#/skill/huashan-sword');
      await page.waitForSelector('main table.moves', {timeout: 12000});
      const headers = await page.locator('main table.moves thead').innerText();
      check('wiki: skill detail action fields use the same ratio units as comparison', /damage（%）/.test(headers) && /force（%）/.test(headers) && /lvl 字段/.test(headers));
      const details = await page.locator('main').innerText();
      check('wiki: static action thresholds are not promised as exact unlock levels', /严格超过/.test(details) && /比例加成/.test(details) && !/等级到了就会解锁/.test(details));
    } finally { await ctx.close(); }
  }
  {
    const ctx = await context(), page = await ctx.newPage();
    try {
      const changed = structuredClone(pack);
      changed.skills['huashan-sword'].st.act = [{damage: -10, force: 0, lvl: 0}, {damage: -5, force: -4, lvl: 1}];
      const missing = candidates.find(([id]) => id !== 'huashan-sword')[0];
      changed.skills[missing].st.act = [{n: 'dynamic-only'}];
      await page.route('**/zjmud.skills.json', (r) => r.fulfill({status: 200, contentType: 'application/json', body: JSON.stringify(changed)}));
      await page.goto(base + 'wiki/?g=zjmud#/cmp/huashan-sword?type=sword');
      await page.waitForSelector('#skill-compare', {timeout: 15000});
      const row = await page.evaluate(() => [...document.querySelectorAll('#skill-compare tbody tr')].find((r) => r.dataset.skill === 'huashan-sword')?.innerText);
      check('wiki: negative maxima and explicit zero percent are preserved', /-5%/.test(row) && /0%/.test(row), row);
      const cells = await page.evaluate((id) => [...document.querySelectorAll('#skill-compare tbody tr')].filter((r) => r.dataset.skill === id).map((r) => [...r.cells].map((c) => c.textContent.trim()))[0], missing);
      check('wiki: absent static fields are shown as unknown rather than zero output', cells?.[1] === '—' && cells?.[2] === '—' && cells?.[5] === '—');
      const ordered = await page.evaluate(() => [...document.querySelectorAll('#skill-compare tbody tr')].map((r) => r.cells[1].textContent));
      const firstMissing = ordered.indexOf('—');
      check('wiki: missing damage fields follow all recorded numeric values', firstMissing >= 0 && ordered.slice(firstMissing).every((v) => v === '—'));
      check('wiki: source-filtered skill table remains inside the phone viewport', await page.evaluate(() => document.documentElement.scrollWidth-document.documentElement.clientWidth <= 1));
    } finally { await ctx.close(); }
  }
}
