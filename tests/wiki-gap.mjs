// Missing teacher/book entries must not be presented as proof of unavailability.
export async function wikiGapChecks(browser, base, check) {
  const response = await fetch(base + 'wiki/zjmud.skills.json');
  if (!response.ok) throw new Error('gap fixture HTTP ' + response.status);
  const {skills} = await response.json();
  const missing = Object.entries(skills).filter(([,s]) => !s.dead && s.orig?.why !== 'move' && !(s.teach || []).length && !(s.books || []).length && !(s.learn || []).length && !(s.kt || []).length);
  const learnOnly = Object.entries(skills).filter(([,s]) => !(s.teach || []).length && !(s.books || []).length && (s.learn || []).length);
  // 这几门已在武功页写过获取方式或边界说明，缺口页单独归到「已有核对说明」。
  const EXPLAINED = new Set(['feed-power', 'sword-cognize', 'axe', 'shedao-neigong', 'xinfa', 'magic']);
  const group = (id, s) => EXPLAINED.has(id) ? 'explained' : ['story', 'item', 'gift'].includes(s.orig?.why) ? 'source' : ['part', 'base'].includes(s.orig?.why) ? 'reference' : s.orig?.why === 'npc' ? 'npc' : 'unknown';
  const ctx = await browser.newContext({viewport: {width: 390, height: 844}, serviceWorkers: 'block'}), page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  try {
    await page.goto(base + 'wiki/?g=zjmud#/gap');
    const loaded = await page.waitForSelector('#gap-skills', {timeout: 12000}).then(() => true, () => false);
    const text = await page.locator('main').innerText();
    check('wiki: data gaps describe parser limits, not guaranteed unavailability', loaded && /不代表游戏里一定没有/.test(text) && !/没写的就真的是学不到|全库没有一行提到它/.test(text));
    const moreLinks = await page.evaluate(() => [...document.querySelectorAll('main a[href^="#/items?f=orphan"], main a[href^="#/skills?f=noteach"], main a[href^="#/npcs?f=noat"]')].map((a) => a.getAttribute('href')));
    check('wiki: truncated gap tables link to the full filtered lists', moreLinks.includes('#/skills?f=noteach') && moreLinks.includes('#/npcs?f=noat') && moreLinks.every((h) => /^#\/(items|skills|npcs)\?f=/.test(h)), {moreLinks});
    check('wiki: recognize_apprentice teachers are excluded from the skill gap', loaded && learnOnly.length > 0 &&
      text.includes('另有 ' + learnOnly.length + ' 门'), {learnOnly: learnOnly.length});
    const gapRow = await page.evaluate(() => [...document.querySelectorAll('#gap-skills tbody tr td:first-child a')].map((a) => decodeURIComponent(a.getAttribute('href').slice('#/skill/'.length))));
    check('wiki: learn-only skills never appear in the unmet-teacher gap list', learnOnly.every(([id]) => !gapRow.includes(id)));
    if (!loaded) return;
    for (const kind of ['source', 'reference', 'npc', 'explained', 'unknown']) {
      const expected = missing.filter(([id, s]) => group(id, s) === kind).map(([id]) => id);
      const link = page.locator('a[href="#/gap?f=' + kind + '"]');
      const count = Number((await link.innerText()).match(/\d+/)[0]);
      await link.click();
      await page.waitForFunction((kind) => document.querySelector('a[href="#/gap?f=' + kind + '"]')?.getAttribute('aria-current') === 'true', kind, {timeout: 12000});
      const actual = await page.evaluate(() => [...document.querySelectorAll('#gap-skills tbody tr td:first-child a')].map((a) => decodeURIComponent(a.getAttribute('href').slice('#/skill/'.length))));
      check('wiki: ' + kind + ' gap filter agrees with source metadata', count === expected.length && JSON.stringify(actual.sort()) === JSON.stringify(expected.slice(0, 80).sort()), {count, rows: actual.length});
      const description = await page.locator('#gap-skills').innerText();
      check('wiki: ' + kind + ' gap rows explain the evidence level', expected.length === 0 || (kind === 'source' ? /赋值|提升/.test(description) : kind === 'reference' ? /引用/.test(description) : kind === 'npc' ? /NPC/.test(description) : kind === 'explained' ? /已核对/.test(description) : /未识别/.test(description)));
    }
    check('wiki: gap filtering has no page errors or horizontal page overflow', errors.length === 0 && await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth <= 1), errors);
    check('wiki: gap table keeps type labels and headers on one line on phones', await page.evaluate(() => [...document.querySelectorAll('#gap-skills th, #gap-skills td:nth-child(3)')].every((c) => getComputedStyle(c).whiteSpace === 'nowrap')));
  } finally { await ctx.close(); }
}
