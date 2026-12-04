import fs from 'node:fs';
import { retainVerificationHistory } from '../tools/wiki-verify-history.mjs';
import { wikiVerifyJudgeChecks } from './wiki-verify-judge.mjs';
import { wikiVerifyLibraryChecks } from './wiki-verify-library.mjs';

export async function wikiVerificationChecks(browser, base, check) {
  wikiVerifyJudgeChecks(check);
  wikiVerifyLibraryChecks(check);
  const source = JSON.parse(fs.readFileSync(new URL('../web/wiki/verify.json', import.meta.url), 'utf8'));
  check('wiki: verification totals reflect current records only', source.pass === source.items.filter(x => x.status === 'pass').length && source.total === source.items.length);
  const npc = source.items.find(x => x.id === 'auto-人物--d-shaolin-banruo8');
  const feng = source.items.find(x => x.id === 'auto-门派入门--d-xiaoyao-muwu3');
  const hu = source.items.find(x => x.id === 'auto-门派入门--d-guanwai-xiaowu');
  check('wiki: Cheng Yu recheck preserves the old test-player death evidence', npc.status === 'pass' && /澄欲:look/.test(npc.evidence) && npc.history.some(h => h.status === 'fail' && /被渡劫杀死/.test(h.evidence)));
  check('wiki: Feng Asan refusal remains partial rather than successful recruitment', feng.status === 'partial' && /猪脑/.test(feng.evidence) && /未验证/.test(feng.context));
  check('wiki: Hu Fei recheck records actual recruitment and its limited scope', hu.status === 'pass' && /第八代弟子/.test(hu.evidence) && /不代表/.test(hu.context));
  const previous = {made: '2026-12-04', items: [npc, feng, hu]};
  const before = JSON.stringify(previous);
  const changed = retainVerificationHistory(previous, {made: '2026-12-05', items: [{...npc, history: undefined, status: 'skip', evidence: '测试号死亡'}]})[0];
  check('wiki: rerun keeps old history without overriding a new skip', changed.status === 'skip' && changed.history.length === npc.history.length + 1 && changed.history.at(-1).status === 'pass');
  const same = retainVerificationHistory(previous, {made: '2026-12-05', items: [{...feng, history: undefined}]})[0];
  check('wiki: unchanged rechecks do not duplicate history or mutate the input', same.history.length === feng.history.length && before === JSON.stringify(previous));
  const next = retainVerificationHistory({made: '2026-12-05', skipped: [changed]}, {made: '2026-12-06', items: [{...npc, history: undefined}]})[0];
  check('wiki: recheck history survives a skipped run', next.status === 'pass' && next.history.at(-1).status === 'skip');
  const untracked = {id: 'new', status: 'pass', evidence: 'new evidence'};
  const subset = retainVerificationHistory(previous, {made: '2026-12-05', items: [untracked]});
  check('wiki: routine samples do not create unsolicited histories', subset[0] === untracked);
  check('wiki: a smaller sample does not erase explicitly retained rechecks', subset.length === 4 && subset.slice(1).every(x => x.history.length === 1 && x.made === '2026-12-04'));

  const response = await fetch(base + 'wiki/zjmud.meta.json');
  if (!response.ok) throw new Error('verification fixture HTTP ' + response.status);
  const meta = await response.json();
  for (const width of [390, 1280]) {
    const ctx = await browser.newContext({viewport: {width, height: 844}, serviceWorkers: 'block'}), page = await ctx.newPage();
    try {
      await page.goto(base + 'wiki/?g=zjmud#/verify?k=' + encodeURIComponent('门派入门'));
      await page.waitForSelector('#verify-records');
      check('wiki: status links retain the selected verification category at ' + width, await page.evaluate(() => [...document.querySelectorAll('main .stats a[href*="f="]')].every(a => new URLSearchParams(a.hash.split('?')[1]).get('k') === '门派入门')));
      await page.goto(base + 'wiki/?g=zjmud#/verify?f=partial');
      await page.waitForSelector('#verify-records tr[data-id="' + feng.id + '"]');
      const partial = source.items.filter(x => x.status === 'partial').length;
      check('wiki: partial count and filtered rows agree at ' + width, await page.locator('#verify-records tbody tr').count() === partial && Number(await page.locator('main .stats a[href="#/verify?f=partial"] b').innerText()) === partial);
      check('wiki: partial filter does not mix in skipped cases at ' + width, await page.locator('#verify-skipped').count() === 0);
      const summary = page.locator('#verify-records tr[data-id="' + feng.id + '"] summary');
      await summary.focus(); await summary.press('Enter');
      check('wiki: old evidence expands with the keyboard at ' + width, await page.locator('#verify-records tr[data-id="' + feng.id + '"] details').evaluate(d => d.open && /已经拜入过别家/.test(d.innerText)));
      await summary.press('Space');
      check('wiki: history can collapse without losing keyboard focus at ' + width, await summary.evaluate(s => !s.parentElement.open && document.activeElement === s));
      check('wiki: verification history stays within the viewport at ' + width, await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth <= 1));
      const wrapper = page.locator('#verify-records').locator('..');
      check('wiki: evidence table has a named keyboard-scroll region at ' + width, await wrapper.getAttribute('tabindex') === '0' && await wrapper.getAttribute('role') === 'region' && !!await wrapper.getAttribute('aria-label'));
      const geometry = await page.evaluate(() => {const t=document.querySelector('#verify-records'), w=t.parentElement; w.scrollLeft=w.scrollWidth; const target=t.tBodies[0].rows[0].cells[1], ev=t.tBodies[0].rows[0].cells[4], wr=w.getBoundingClientRect(), er=ev.getBoundingClientRect(); return {evidence:er.width,left:er.left-wr.left,right:wr.right-er.right,sticky:getComputedStyle(target).position,scrolled:w.scrollLeft>0};});
      check('wiki: long evidence is readable without a pinned column covering it at ' + width, geometry.evidence >= 300 && (width > 760 ? geometry.sticky === 'sticky' : geometry.scrolled && geometry.sticky === 'static' && geometry.left >= -1 && geometry.right >= -1), geometry);
      if(width === 390) {await wrapper.evaluate(w => {w.scrollLeft=0;}); await wrapper.focus(); await wrapper.press('ArrowRight'); await page.waitForFunction(() => document.querySelector('#verify-records').parentElement.scrollLeft > 0); check('wiki: evidence table scrolls with arrow keys', await wrapper.evaluate(w => w.scrollLeft>0 && document.activeElement===w));}
    } finally { await ctx.close(); }
  }
  {
    const ctx = await browser.newContext({viewport: {width: 390, height: 844}, serviceWorkers: 'block'}), page = await ctx.newPage();
    try {
      const fixture = structuredClone(meta);
      fixture.verify = {method: 'fixture', items: [
        {id: 'pass', kind: '人物', target: 'observed', status: 'pass', command: 'look', evidence: 'present', history: [{status: 'fail', evidence: 'old failure'}]},
        {id: 'fail', kind: '人物', target: 'missing', status: 'fail', command: 'look', evidence: '<img src=x onerror="window.testLeak=1">'},
        {id: 'partial', kind: '人物', target: 'partial', status: 'partial', command: 'look', evidence: 'partial'}
      ], skipped: [{kind: '人物', target: 'interrupted', why: 'dead'}], diffs: []};
      await page.route('**/zjmud.meta.json', r => r.fulfill({status: 200, contentType: 'application/json', body: JSON.stringify(fixture)}));
      await page.goto(base + 'wiki/?g=zjmud#/verify?f=fail');
      await page.waitForSelector('#verify-records tr[data-id="fail"]');
      check('wiki: a failed record is labeled as mismatch, not partial', /结果不符/.test(await page.locator('#verify-records tbody').innerText()) && await page.locator('#verify-records tbody tr').count() === 1);
      check('wiki: failure and partial counters do not include historic failures', await page.locator('main .stats a[href="#/verify?f=fail"] b').innerText() === '1' && await page.locator('main .stats a[href="#/verify?f=partial"] b').innerText() === '1');
      check('wiki: current evidence is escaped', await page.evaluate(() => !window.testLeak && !document.querySelector('#verify-records img')));
      await page.goto(base + 'wiki/?g=zjmud#/verify?f=skip');
      await page.waitForSelector('#verify-skipped');
      check('wiki: skipped filter excludes counted results', await page.locator('#verify-records tbody tr').count() === 0 && await page.locator('#verify-skipped tbody tr').count() === 1);
    } finally { await ctx.close(); }
  }
}
