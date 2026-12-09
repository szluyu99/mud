// Evidence coverage is not proof that an item can be obtained or a skill learned.
import fs from 'node:fs';
import {textContrast} from './text-contrast.mjs';

export async function wikiSourceCoverageChecks(browser, base, check) {
  const json = async (file) => { const r = await fetch(base + 'wiki/' + file); if (!r.ok) throw new Error(file + ' HTTP ' + r.status); return r.json(); };
  const [{items}, {skills}, {npcs}, meta, rooms] = await Promise.all([json('zjmud.items.json'), json('zjmud.skills.json'), json('zjmud.npcs.json'), json('zjmud.meta.json'), json('zjmud.rooms.json')]);
  const mallBuy = new Set(((meta.mall && meta.mall.items) || []).filter((x) => !x.noShop).map((x) => x.id.replace(/\.c$/, '')));
  const related = (i, id) => ['sold', 'carried', 'found', 'randFound', 'drop', 'inner'].some((k) => (i[k] || []).length) || !!i.recipe || !!i.quest || !!i.askGive || !!i.storyGive || !!i.randRoom || !!i.randNpc || !!i.roomAct || !!i.eventGift || !!i.made || !!i.boxGive || !!i.gemMake || !!i.gemFrom || (i.fishAt || []).length || !!i.partOf || !!i.pointsShop || !!i.questSpawn || !!i.dailyGift || !!i.planBuy || !!i.marryGift || !!i.killGive || mallBuy.has(id);
  const knownItems = Object.entries(items).filter(([id, i]) => related(i, id)).length;
  const tracedItems = Object.entries(items).filter(([id, i]) => !related(i, id) && (i.orig || []).length);
  const unknownItems = Object.entries(items).filter(([id, i]) => !related(i, id) && !(i.orig || []).length);
  const noDirect = Object.entries(items).filter(([id, i]) => !related(i, id)).length;
  const bookN = Object.values(items).filter((i) => i.book).length;
  const weaponN = Object.values(items).filter((i) => i.dmg && (i.dmg[0] || i.dmg[1])).length;
  const questN = Object.values(items).filter((i) => i.quest).length;
  const knownSkills = Object.values(skills).filter((s) => (s.teach || []).length || (s.learn || []).length || (s.kt || []).length || (s.books || []).length || ['story', 'item', 'gift', 'move'].includes(s.orig?.why)).length;
  const noTeaching = Object.values(skills).filter((s) => !s.dead && !(s.teach || []).length && !(s.learn || []).length && !(s.kt || []).length && !(s.books || []).length).length;
  const ATK_ENABLE = new Set(['sword', 'blade', 'unarmed', 'finger', 'cuff', 'strike', 'claw', 'hand', 'whip', 'staff', 'club', 'pole', 'axe', 'hammer', 'throwing', 'dagger', 'brush', 'fork', 'mace', 'spear', 'bow']);
  const atkSkills = Object.values(skills).filter((s) => (s.enable || []).some((e) => ATK_ENABLE.has(e)));
  const badEnable = Object.entries(skills).filter(([, s]) => (s.enable || []).includes('move'));
  const dodgeSkill = skills['anying-fuxiang'];
  const moves = atkSkills.filter((s) => (s.st?.act || []).length).length;
  const martial = atkSkills.length;
  const pfms = Object.values(skills).flatMap((s) => s.pfm || []);
  const pfmRecords = pfms.filter((p) => (p.req || []).length || p.neili != null).length;
  const ctx = await browser.newContext({viewport: {width: 390, height: 844}, serviceWorkers: 'block'}), page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  try {
    const idx = await json('zjmud.index.json');
    check('wiki: the index carries the named-perform total for the home page', (idx.counts?.pfm || 0) > 0, idx.counts?.pfm);
    const staticHtml = await (await fetch(base + 'wiki/index.html')).text();
    const countList = [idx.counts.rooms, idx.counts.npcs, idx.counts.items, idx.counts.skills].map(String);
    check('wiki: the static description is built from the current counts',
      !/\{\{/.test(staticHtml) && countList.every((n) => staticHtml.includes(n)), {counts: countList, tokens: (staticHtml.match(/\{\{\w+\}\}/g) || []).slice(0, 4)});
    check('wiki: the code-only move enable slot is folded into 轻功',
      badEnable.length === 0 && (dodgeSkill?.enable || []).includes('dodge') && !(dodgeSkill?.enable || []).includes('move'),
      {bad: badEnable.map(([f]) => f).slice(0, 5), anying: dodgeSkill?.enable});
    const homePage = await ctx.newPage();
    try {
      await homePage.goto(base + 'wiki/?g=zjmud#/');
      await homePage.waitForFunction(() => /绝招/.test(document.querySelector('main')?.innerText || ''), null, {timeout: 15000});
      const homeText = await homePage.locator('main').innerText();
      check('wiki: the home page shows the perform total on first load instead of zero',
        new RegExp('绝招[\\s\\S]{0,30}' + idx.counts.pfm + ' 个').test(homeText) && !/绝招\s*0 个/.test(homeText),
        homeText.match(/绝招[^\n]*\n?[^\n]*/)?.[0]);
      check('wiki: the home settings card counts the set switches from data instead of hardcoding a number',
        (idx.counts?.setTerms || 0) > 0 && homeText.includes(idx.counts.setTerms + ' 个 set 开关'), {count: idx.counts?.setTerms});
      const homeBars = [['间房', idx.counts.rooms], ['个人', idx.counts.npcs], ['件东西', idx.counts.items], ['门武功', idx.counts.skills], ['个门派', idx.counts.fams], ['篇 help', idx.counts.help]];
      check('wiki: every home bar count matches the precomputed index count',
        homeBars.every(([label, n]) => Number.isFinite(n) && homeText.includes(n.toLocaleString() + label)), homeBars.filter(([label, n]) => !homeText.includes(Number(n).toLocaleString() + label)));
      const metaDesc = await homePage.evaluate(() => document.querySelector('meta[name="description"]')?.content || '');
      check('wiki: the page description follows the loaded counts',
        countList.every((n) => metaDesc.includes(n)), metaDesc);
    } finally { await homePage.close(); }
    await page.goto(base + 'wiki/?g=zjmud#/stats');
    await page.waitForSelector('#coverage-table tbody tr', {timeout: 15000});
    const iconHref = await page.evaluate(() => document.querySelector('link[rel="icon"]')?.href || '');
    const iconOk = iconHref ? await page.evaluate(async (h) => (await fetch(h)).ok, iconHref).catch(() => false) : false;
    check('wiki: page declares an existing favicon instead of requesting a 404 fallback', iconOk, iconHref);
    const rows = await page.evaluate(() => [...document.querySelectorAll('#coverage-table tbody tr')].map((r) => ({
      label: r.cells[0].textContent.trim(),
      percent: parseFloat(r.cells[2].textContent),
      pair: r.cells[3].textContent.replace(/,/g, '').trim().split(/\s*\/\s*/).map(Number),
      width: parseFloat(r.querySelector('td.bar span').style.width),
      title: r.querySelector('td.bar').title,
      decorative: r.querySelector('td.bar span').getAttribute('aria-hidden') === 'true'
    })));
    const find = (label) => rows.find((r) => r.label === label);
    const itemRow = find('物品：直接来源／产出'), skillRow = find('武功：教学／赋值线索');
    const gapDeadN = ((meta.gap && meta.gap.items && meta.gap.items.dead) || []).length;
    const deadSkills = Object.entries(skills).filter(([, s]) => s.dead);
    const deadSkillIds = new Set(deadSkills.map(([k]) => k));
    const moveSkills = Object.entries(skills).filter(([, s]) => s.orig?.why === 'move');
    const unknownLive = unknownItems.filter(([, it]) => it.refAny);
    check('wiki: item coverage counts only direct sources, not code references, and every remaining untraced item is a zero-reference template',
      itemRow?.pair[0] === knownItems && itemRow.pair[1] === Object.keys(items).length - gapDeadN && unknownItems.length === gapDeadN && unknownLive.length === 0 && itemRow.percent === (itemRow.pair[1] ? Math.round(itemRow.pair[0] * 1000 / itemRow.pair[1]) / 10 : 0), {row: itemRow, knownItems, gapDeadN, unknownLive: unknownLive.length});
    const itemNote = await page.evaluate(() => [...document.querySelectorAll('#coverage-table tbody tr')].find((r) => r.cells[0].textContent.trim() === '物品：直接来源／产出')?.innerText || '');
    const tracedLink = await page.evaluate(() => [...document.querySelectorAll('#coverage-table tbody tr')].find((r) => r.cells[0].textContent.trim() === '物品：直接来源／产出')?.querySelector('a.mini')?.getAttribute('href') || '');
    check('wiki: item coverage explains that code-only references are excluded from the percentage',
      itemNote.includes(tracedItems.length.toLocaleString('zh-CN') + ' 件只反查到代码引用') && /不计入覆盖率/.test(itemNote) && /源码生成/.test(itemNote) && (!tracedItems.length || tracedLink === '#/items?f=traced'), {itemNote, tracedLink});
    const TRACE_LABEL = { admin: '管理员命令', cmd: '玩家命令', sys: '系统文件', quest: '任务货物', npc: 'NPC 条件给', other: '其他引用' };
    const traceKind = (i) => {
      const r = ((i.orig || [])[0] || [])[1] || '';
      return /^\/cmds\/(arch|adm)\//.test(r) ? 'admin' : /^\/cmds\//.test(r) ? 'cmd'
        : /^\/adm\/(single|npc)\//.test(r) ? 'sys' : /^\/adm\/daemons\/quest\//.test(r) ? 'quest'
        : /\/npc\//.test(r) ? 'npc' : 'other';
    };
    const traceCounts = {};
    for (const [, it] of tracedItems) { const k = traceKind(it); traceCounts[k] = (traceCounts[k] || 0) + 1; }
    const traceExpected = ['admin', 'cmd', 'sys', 'quest', 'npc', 'other'].filter((k) => traceCounts[k]).map((k) => TRACE_LABEL[k] + ' ' + traceCounts[k] + ' 件').join('、');
    check('wiki: the item coverage note groups the remaining code references by what kind of file mentions them',
      !tracedItems.length || itemNote.includes(traceExpected), {traceExpected, itemNote});
    if (tracedItems.length) {
      await page.goto(base + 'wiki/?g=zjmud#/items?f=traced');
      await page.waitForFunction(() => document.querySelector('main .chips a.on')?.textContent === '反查到出处', null, {timeout: 12000});
      const tracedTxt = await page.locator('main').innerText();
      check('wiki: the traced-only item list explains which kinds of references remain instead of a generic note',
        /没有解析到玩家可重复获取的入口/.test(tracedTxt) && tracedTxt.includes(traceExpected), {traceExpected, tracedTxt: tracedTxt.slice(0, 220)});
      await page.goto(base + 'wiki/?g=zjmud#/stats');
      await page.waitForSelector('#coverage-table', {timeout: 15000});
    }
    check('wiki: skill coverage counts teaching, books or assignment clues, not inferred NPC-only status, and leaves zero-reference templates out of the denominator', skillRow?.pair[0] === knownSkills && skillRow.pair[1] === Object.keys(skills).length - deadSkills.length, skillRow);
    check('wiki: move and perform coverage require actual recorded fields', JSON.stringify(find('武学：静态招式表')?.pair) === JSON.stringify([moves, martial]) && JSON.stringify(find('绝招：门槛／内力记录')?.pair) === JSON.stringify([pfmRecords, pfms.length]));
    check('wiki: defensive zero thresholds are not shown as perform requirements', pfms.every((p) => !(p.req || []).some((r) => / ≥ 0$/.test(r))), pfms.flatMap((p) => p.req || []).filter((r) => / ≥ 0$/.test(r)).slice(0, 3));
    check('wiki: every meter matches its displayed numerator, denominator and percentage', rows.every((r) => r.pair.length === 2 && r.pair[0] >= 0 && r.pair[0] <= r.pair[1] && r.percent === (r.pair[1] ? Math.round(r.pair[0]*1000/r.pair[1])/10 : 0) && r.width === r.percent && r.decorative && r.title.includes(r.percent + '%')));
    const missing = await page.evaluate(() => [...document.querySelectorAll('main tr')].filter((r) => r.cells[0]?.textContent === '未解析到教学、请教和秘籍的武功').map((r) => Number(r.cells[1].textContent.replace(/,/g, '')))[0]);
    check('wiki: missing-teaching count uses teaching, learn and books records', missing === noTeaching, {expected: noTeaching, actual: missing});
    check('wiki: coverage explains static evidence instead of guaranteed acquisition', /不是获取或学习成功率/.test(await page.locator('main').innerText()));
    const sceneRandStat = Object.entries(meta.regions || {}).sort((a, b) => (b[1].rooms || []).length - (a[1].rooms || []).length).map(([k, r]) => {
      const roomSet = new Set(r.rooms || []);
      const n = Object.values(npcs).filter((x) => !(x.at || []).length && (x.randAt || []).some((rm) => roomSet.has(rm))).length;
      return [k, r.name, n];
    }).find(([, , n]) => n > 0);
    if (sceneRandStat) {
      const [rk, rname, rn] = sceneRandStat;
      const statsRow = await page.evaluate((name) => {
        const tr = [...document.querySelectorAll('main tr')].find((r) => (r.cells[0]?.innerText || '').trim() === name);
        return tr ? [...tr.cells].map((c) => c.innerText.trim()) : null;
      }, rname);
      check('wiki: the stats area table separates random-refresh people from fixed residents',
        !!statsRow && statsRow.length === 5 && Number(statsRow[3].replace(/,/g, '')) === rn && /随机刷新/.test(await page.locator('main').innerText()), {rk, rname, rn, statsRow});
    }
    const madeItem = Object.entries(items).find(([id, i]) => i.made && !(
      ['sold', 'carried', 'found', 'randFound', 'drop', 'inner'].some((k) => (i[k] || []).length) ||
      i.recipe || i.quest || i.askGive || i.storyGive || i.randRoom || i.randNpc || i.roomAct || i.eventGift || mallBuy.has(id)));
    if (madeItem) {
      await page.goto(base + 'wiki/?g=zjmud#/item/' + encodeURIComponent(madeItem[0]));
      await page.waitForFunction((n) => (document.querySelector('main h2')?.textContent || '').includes(n), madeItem[1].name, {timeout: 15000});
      const madeTxt = await page.locator('main').innerText();
      check('wiki: an item whose referrer explicitly creates it shows that generated source instead of "not recorded"',
        /从哪来/.test(madeTxt) && /生成/.test(madeTxt) && !/资料里没写/.test(madeTxt), {id: madeItem[0], madeTxt: madeTxt.slice(0, 220)});
    }
    check('wiki: new() and clone_object() with a relative path (missing leading slash) still count as source creation',
      items['/d/mingjiao/obj/tieyanling']?.made === 1, {tieyanling: items['/d/mingjiao/obj/tieyanling']?.made});
    await page.goto(base + 'wiki/?g=zjmud#/item/' + encodeURIComponent('/d/mingjiao/obj/tieyanling'));
    await page.waitForFunction(() => /铁焰令/.test(document.querySelector('main h2')?.textContent || ''), null, {timeout: 15000});
    const lingTxt = await page.locator('main').innerText();
    check('wiki: a relative-path-created item shows an NPC creation source instead of an unresolved code reference',
      /从哪来/.test(lingTxt) && /NPC 生成/.test(lingTxt) && !/未识别到生成／获取出处/.test(lingTxt), lingTxt.slice(0, 220));
    const boxItem = Object.entries(items).find(([id, i]) => i.boxGive && !(
      ['sold', 'carried', 'found', 'randFound', 'drop', 'inner'].some((k) => (i[k] || []).length) ||
      i.recipe || i.quest || i.askGive || i.storyGive || i.randRoom || i.randNpc || i.roomAct || i.eventGift || i.made || mallBuy.has(id)));
    if (boxItem) {
      await page.goto(base + 'wiki/?g=zjmud#/item/' + encodeURIComponent(boxItem[0]));
      await page.waitForFunction((n) => (document.querySelector('main h2')?.textContent || '').includes(n), boxItem[1].name, {timeout: 15000});
      const boxTxt = await page.locator('main').innerText();
      check('wiki: an item listed in a treasure-box prize pool says it can be opened from a box', /从哪来/.test(boxTxt) && /宝箱开出/.test(boxTxt), {id: boxItem[0], boxTxt: boxTxt.slice(0, 220)});
    }
    const bareOther = (i) => ['sold', 'carried', 'found', 'randFound', 'drop', 'inner'].some((k) => (i[k] || []).length) ||
      i.recipe || i.quest || i.askGive || i.storyGive || i.randRoom || i.randNpc || i.roomAct || i.eventGift || i.made || i.boxGive || mallBuy.has(i.__id || '');
    const gemMakeItem = Object.entries(items).find(([id, i]) => i.gemMake && !bareOther(i));
    if (gemMakeItem) {
      await page.goto(base + 'wiki/?g=zjmud#/item/' + encodeURIComponent(gemMakeItem[0]));
      await page.waitForFunction((n) => (document.querySelector('main h2')?.textContent || '').includes(n), gemMakeItem[1].name, {timeout: 15000});
      const gemTxt = await page.locator('main').innerText();
      check('wiki: a gem built from fragments names the lower gem that combines into it', /从哪来/.test(gemTxt) && /宝石合成/.test(gemTxt) && /可合成这一颗/.test(gemTxt), {id: gemMakeItem[0], gemTxt: gemTxt.slice(0, 260)});
    }
    const gemFromItem = Object.entries(items).find(([id, i]) => i.gemFrom && !bareOther({...i, gemMake: 0}));
    if (gemFromItem) {
      await page.goto(base + 'wiki/?g=zjmud#/item/' + encodeURIComponent(gemFromItem[0]));
      await page.waitForFunction((n) => (document.querySelector('main h2')?.textContent || '').includes(n), gemFromItem[1].name, {timeout: 15000});
      const gemSrcTxt = await page.locator('main').innerText();
      check('wiki: a gem fragment with a recorded giver says 宝石产出 instead of looking sourceless', /宝石产出/.test(gemSrcTxt), {id: gemFromItem[0], gemSrcTxt: gemSrcTxt.slice(0, 200)});
    }
    const fishRoom = Object.entries(rooms).find(([, r]) => (r.fish || []).length);
    if (fishRoom) {
      const [rf, r] = fishRoom;
      await page.goto(base + 'wiki/?g=zjmud#/room/' + encodeURIComponent(rf));
      await page.waitForFunction((n) => (document.querySelector('main')?.innerText || '').includes(n), r.s2 || r.s, {timeout: 15000});
      const fishRoomTxt = await page.locator('main').innerText();
      check('wiki: a fishing room lists what can be caught there',
        /能钓到什么/.test(fishRoomTxt) && r.fish.every((f) => fishRoomTxt.includes(items[f].name)), {rf, fish: r.fish.map((f) => items[f].name), fishRoomTxt: fishRoomTxt.slice(0, 240)});
      const fishItem = r.fish.find((f) => items[f] && (items[f].fishAt || []).length);
      if (fishItem) {
        await page.goto(base + 'wiki/?g=zjmud#/item/' + encodeURIComponent(fishItem));
        await page.waitForFunction((n) => (document.querySelector('main h2')?.textContent || '').includes(n), items[fishItem].name, {timeout: 15000});
        const fishTxt = await page.locator('main').innerText();
        check('wiki: a fish item says which rooms it can be caught in', /在哪能钓到/.test(fishTxt) && /钓鱼/.test(fishTxt), {fishItem, fishTxt: fishTxt.slice(0, 220)});
        check('wiki: a fish shows the random weight/value range from fish.h instead of one sampled number',
          Array.isArray(items[fishItem].wRange) && Array.isArray(items[fishItem].vRange) &&
          fishTxt.includes(items[fishItem].wRange[0] + '–' + items[fishItem].wRange[1]) && /按重量 ÷ 50/.test(fishTxt), {
            wRange: items[fishItem].wRange, vRange: items[fishItem].vRange, fishTxt: fishTxt.slice(0, 240)});
      }
    }
    const paramGive = items['/d/shaolin/obj/sengxie'];
    if (paramGive && paramGive.askGive) {
      await page.goto(base + 'wiki/?g=zjmud#/item/' + encodeURIComponent('/d/shaolin/obj/sengxie'));
      await page.waitForFunction(() => /僧鞋/.test(document.querySelector('main h2')?.textContent || ''), null, {timeout: 15000});
      const paramTxt = await page.locator('main').innerText();
      check('wiki: an ask that builds the item from a parameter names the giver and the question',
        /从哪来[\s\S]{0,20}问话给/.test(paramTxt) && /问话／剧情会给/.test(paramTxt) && /道相/.test(paramTxt), paramTxt.slice(0, 260));
    }
    const partItem = Object.entries(items).find(([, i]) => i.partOf);
    if (partItem) {
      await page.goto(base + 'wiki/?g=zjmud#/item/' + encodeURIComponent(partItem[0]));
      await page.waitForFunction((n) => (document.querySelector('main h2')?.textContent || '').includes(n), partItem[1].name, {timeout: 15000});
      const partTxt = await page.locator('main').innerText();
      const container = items[partItem[1].partOf.f];
      check('wiki: a body part says it is cut from a corpse or carcass and links that container',
        /从哪来[\s\S]{0,20}分割获得/.test(partTxt) && /怎么分割到/.test(partTxt) && (!container || partTxt.includes(container.name)), {id: partItem[0], partTxt: partTxt.slice(0, 240)});
    }
    const pointsItem = Object.entries(items).find(([, i]) => i.pointsShop);
    if (pointsItem) {
      await page.goto(base + 'wiki/?g=zjmud#/item/' + encodeURIComponent(pointsItem[0]));
      await page.waitForFunction((n) => (document.querySelector('main h2')?.textContent || '').includes(n), pointsItem[1].name, {timeout: 15000});
      const pointsTxt = await page.locator('main').innerText();
      check('wiki: an item bought with event points names the exchange place and currency',
        /从哪来[\s\S]{0,20}积分兑换/.test(pointsTxt) && /在哪兑换/.test(pointsTxt) && new RegExp(pointsItem[1].pointsShop.v).test(pointsTxt), {id: pointsItem[0], pointsTxt: pointsTxt.slice(0, 240)});
    }
    const questSpawnFixtures = [['/clone/questob/baijinhe', 'search'], ['/clone/questob/rice', 'deliver'], ['/clone/questob/bsdao', 'explore']];
    check('wiki: quest-spawned items from search, deliver and explore daemons are marked as a real source',
      questSpawnFixtures.every(([id, kind]) => items[id]?.questSpawn === kind) &&
      !questSpawnFixtures.some(([id]) => (meta.gap.items.list || []).some((x) => x.f === id) || (meta.gap.items.dead || []).some((x) => x.f === id)),
      {kinds: questSpawnFixtures.map(([id]) => items[id]?.questSpawn)});
    await page.goto(base + 'wiki/?g=zjmud#/item/' + encodeURIComponent('/clone/questob/baijinhe'));
    await page.waitForFunction(() => /白金鹤/.test(document.querySelector('main h2')?.textContent || ''), null, {timeout: 15000});
    const questItemTxt = await page.locator('main').innerText();
    check('wiki: a quest-spawned item names the quest type and source file instead of a vague quest reference',
      /从哪来[\s\S]{0,20}任务生成/.test(questItemTxt) && /寻找物品任务/.test(questItemTxt) && /quest\/search\.c/.test(questItemTxt), questItemTxt.slice(0, 260));
    await page.goto(base + 'wiki/?g=zjmud#/plan/' + encodeURIComponent('白金鹤'));
    await page.waitForFunction(() => /任务规划/.test(document.querySelector('main')?.innerText || ''), null, {timeout: 12000});
    const questPlanTxt = await page.locator('main').innerText();
    check('wiki: the plan for a quest-spawned item gives a quest-generation step, not only a task-reference hint',
      /任务生成/.test(questPlanTxt) && /守护进程/.test(questPlanTxt) && !/任务相关/.test(questPlanTxt), questPlanTxt.slice(0, 260));
    const spawnN = Object.values(items).filter((x) => x.questSpawn).length;
    const spawnCounts = ['search', 'deliver', 'explore'].map((k) => Object.values(items).filter((x) => x.questSpawn === k).length);
    await page.goto(base + 'wiki/?g=zjmud#/quest');
    await page.waitForFunction(() => /寻找／送货／探索任务/.test(document.querySelector('main')?.innerText || ''), null, {timeout: 15000});
    const questPageTxt = await page.locator('main').innerText();
    check('wiki: the quest page lists the search, deliver and explore item pools with their generation places',
      /寻找物品任务（\d+ 件）/.test(questPageTxt) && /送货任务（\d+ 件）/.test(questPageTxt) && /探索任务（\d+ 件）/.test(questPageTxt) &&
      spawnCounts.every((n) => questPageTxt.includes('（' + n + ' 件）')) && /quest\/search|quest\/deliver|quest\/explore/.test(questPageTxt), {spawnN, spawnCounts});
    await page.goto(base + 'wiki/?g=zjmud#/items?f=questspawn');
    await page.waitForFunction(() => document.querySelector('main .chips a.on')?.textContent === '任务生成', null, {timeout: 12000});
    const spawnListTxt = await page.locator('main').innerText();
    check('wiki: the quest-spawned item filter lists every task object and explains it is not shop stock',
      spawnListTxt.includes('筛出 ' + spawnN + ' 件') && /不是固定商店货/.test(spawnListTxt), {spawnN});
    check('wiki: a streak sign-in reward item is marked with its daily source instead of a command reference',
      items['/clone/shizhe/book_tianfu']?.dailyGift === 1, {dailyGift: items['/clone/shizhe/book_tianfu']?.dailyGift});
    await page.goto(base + 'wiki/?g=zjmud#/item/' + encodeURIComponent('/clone/shizhe/book_tianfu'));
    await page.waitForFunction(() => /天赋技能书/.test(document.querySelector('main h2')?.textContent || ''), null, {timeout: 15000});
    const dailyItemTxt = await page.locator('main').innerText();
    check('wiki: a sign-in reward item links the daily page and does not look like an admin-only item',
      /从哪来[\s\S]{0,20}连续签到/.test(dailyItemTxt) && /每日签到页/.test(dailyItemTxt) && !/未识别到生成／获取出处/.test(dailyItemTxt), dailyItemTxt.slice(0, 240));
    check('wiki: an item sold through the plan-mode purchase command counts as a known source',
      items['/clone/weapon/tielianzi']?.planBuy === 'throwing' && related(items['/clone/weapon/tielianzi'], '/clone/weapon/tielianzi'),
      {planBuy: items['/clone/weapon/tielianzi']?.planBuy});
    await page.goto(base + 'wiki/?g=zjmud#/item/' + encodeURIComponent('/clone/weapon/tielianzi'));
    await page.waitForFunction(() => /铁莲子/.test(document.querySelector('main h2')?.textContent || ''), null, {timeout: 15000});
    const planBuyTxt = await page.locator('main').innerText();
    check('wiki: a plan-mode purchase item explains the command and does not fall back to unknown',
      /从哪来[\s\S]{0,20}计划购买/.test(planBuyTxt) && /计划期间能买/.test(planBuyTxt) && /purchase throwing/.test(planBuyTxt) && !/来源不明/.test(planBuyTxt), planBuyTxt.slice(0, 260));
    check('wiki: the wedding ring written by the marriage witness counts as a known source',
      items['/clone/misc/wedding-ring']?.marryGift === 1 && (meta.marry?.rings || []).includes('/clone/misc/wedding-ring') &&
      related(items['/clone/misc/wedding-ring'], '/clone/misc/wedding-ring'), {rings: meta.marry?.rings});
    await page.goto(base + 'wiki/?g=zjmud#/item/' + encodeURIComponent('/clone/misc/wedding-ring'));
    await page.waitForFunction(() => /结婚戒指/.test(document.querySelector('main h2')?.textContent || ''), null, {timeout: 15000});
    const ringTxt = await page.locator('main').innerText();
    check('wiki: the wedding ring page explains the witness gift instead of looking unsourced',
      /从哪来[\s\S]{0,20}婚礼赠送/.test(ringTxt) && /结婚时赠送/.test(ringTxt) && /婚配说明/.test(ringTxt) && !/来源不明/.test(ringTxt), ringTxt.slice(0, 260));
    await page.goto(base + 'wiki/?g=zjmud#/marry');
    await page.waitForFunction(() => /婚配/.test(document.querySelector('main h2')?.textContent || ''), null, {timeout: 15000});
    const marryTxt = await page.locator('main').innerText();
    check('wiki: the marriage page lists the ring gift and links the item',
      /婚礼赠礼/.test(marryTxt) && /结婚戒指/.test(marryTxt) && /不是通用商店货/.test(marryTxt), marryTxt.slice(0, 260));
    await page.goto(base + 'wiki/?g=zjmud#/plan/' + encodeURIComponent('结婚戒指'));
    await page.waitForFunction(() => /任务规划/.test(document.querySelector('main')?.innerText || ''), null, {timeout: 15000});
    const ringPlan = await page.locator('main').innerText();
    check('wiki: the ring plan keeps only the wedding step instead of witness NPC duplicates',
      /找证婚人结婚/.test(ringPlan) && /婚礼赠送/.test(ringPlan) && !/红娘：NPC 给/.test(ringPlan) &&
      !/西洋传教士：NPC 给/.test(ringPlan) && !/系统线索/.test(ringPlan), ringPlan.slice(0, 300));
    const duNpc = npcs['/kungfu/class/shaolin/du-e'];
    const heisuoQa = (duNpc?.qa || []).find((e) => e.k === '黑索');
    check('wiki: an inquiry handler living in an included header still counts as a give',
      items['/d/shaolin/obj/heisuo']?.askGive === 1 && heisuoQa?.items?.length === 1 &&
      heisuoQa.items[0] === '/d/shaolin/obj/heisuo' && (heisuoQa.cond || []).some((c) => /400,000/.test(c)),
      {qa: heisuoQa && {items: heisuoQa.items, cond: heisuoQa.cond}});
    await page.goto(base + 'wiki/?g=zjmud#/item/' + encodeURIComponent('/d/shaolin/obj/heisuo'));
    await page.waitForFunction(() => /黑索/.test(document.querySelector('main h2')?.textContent || ''), null, {timeout: 15000});
    const heisuoTxt = await page.locator('main').innerText();
    check('wiki: the black rope page names the ask topic and the giver from the shared header',
      /从哪来[\s\S]{0,20}问话给/.test(heisuoTxt) && /问话／剧情会给/.test(heisuoTxt) && /渡厄/.test(heisuoTxt) && /问「黑索」/.test(heisuoTxt) && !/来源不明/.test(heisuoTxt), heisuoTxt.slice(0, 260));
    await page.goto(base + 'wiki/?g=zjmud#/plan/' + encodeURIComponent('黑索'));
    await page.waitForFunction(() => /任务规划/.test(document.querySelector('main')?.innerText || ''), null, {timeout: 15000});
    const heisuoPlan = await page.locator('main').innerText();
    check('wiki: the plan page turns the shared-header ask into a visit step',
      /问渡厄「黑索」/.test(heisuoPlan) && /经验 400,000 以上/.test(heisuoPlan), heisuoPlan.slice(0, 260));
    await page.goto(base + 'wiki/?g=zjmud#/npc/' + encodeURIComponent('/kungfu/class/shaolin/du-e'));
    await page.waitForFunction(() => /渡厄/.test(document.querySelector('main h2')?.textContent || ''), null, {timeout: 15000});
    const duRows = await page.evaluate(() => [...document.querySelectorAll('main table.ask tr')]
      .map((tr) => tr.textContent.replace(/\s+/g, ' ').trim()).filter((t) => /黑索/.test(t)));
    check('wiki: aliases of one ask handler collapse into a single row',
      duRows.length === 1 && /hei suo/.test(duRows[0]) && /black whip/.test(duRows[0]) && /问完会给／生成/.test(duRows[0]), duRows);
    check('wiki: a part listed in the corpse parts table counts as cut from the corpse',
      items['/clone/misc/hair']?.partOf?.f === '/clone/misc/corpse' && items['/clone/misc/hair'].partOf.v === '割下' &&
      related(items['/clone/misc/hair'], '/clone/misc/hair'), {partOf: items['/clone/misc/hair']?.partOf});
    await page.goto(base + 'wiki/?g=zjmud#/item/' + encodeURIComponent('/clone/misc/hair'));
    await page.waitForFunction(() => /头发/.test(document.querySelector('main h2')?.textContent || ''), null, {timeout: 15000});
    const hairTxt = await page.locator('main').innerText();
    check('wiki: the hair page explains cutting it from a corpse instead of a vague item reference',
      /从哪来[\s\S]{0,20}分割获得/.test(hairTxt) && /怎么分割到/.test(hairTxt) && /尸体/.test(hairTxt) && /cut/.test(hairTxt) && !/来源不明/.test(hairTxt), hairTxt.slice(0, 260));
    await page.goto(base + 'wiki/?g=zjmud#/plan/' + encodeURIComponent('头发'));
    await page.waitForFunction(() => /任务规划/.test(document.querySelector('main')?.innerText || ''), null, {timeout: 15000});
    const hairPlan = await page.locator('main').innerText();
    check('wiki: the hair plan says to cut it from a corpse',
      /从尸体上割下/.test(hairPlan) && /分割获得/.test(hairPlan) && !/从别的物品里得到/.test(hairPlan), hairPlan.slice(0, 260));
    const planOf = async (nm) => {
      await page.goto(base + 'wiki/?g=zjmud#/plan/' + encodeURIComponent(nm));
      await page.waitForFunction(() => /任务规划/.test(document.querySelector('main')?.innerText || ''), null, {timeout: 15000});
      await page.waitForTimeout(200);
      return page.locator('main').innerText();
    };
    const swItem = items['/clone/misc/swmuding'];
    check('wiki: an item handed over in accept_kill counts as a known source',
      swItem?.killGive?.npc === '/kungfu/class/xingxiu/azi' && (swItem.killGive.cond || []).includes('同门派') &&
      (swItem.killGive.cond || []).some((c) => /500,000/.test(c)) && related(swItem, '/clone/misc/swmuding'),
      {killGive: swItem?.killGive});
    await page.goto(base + 'wiki/?g=zjmud#/item/' + encodeURIComponent('/clone/misc/swmuding'));
    await page.waitForFunction(() => /神木王鼎/.test(document.querySelector('main h2')?.textContent || ''), null, {timeout: 15000});
    const swTxt = await page.locator('main').innerText();
    check('wiki: the divine wood cauldron page explains the kill handover and its limits',
      /从哪来[\s\S]{0,20}打倒交出/.test(swTxt) && /打倒他会交出来/.test(swTxt) && /阿紫/.test(swTxt) && /同门派/.test(swTxt) && !/来源不明/.test(swTxt), swTxt.slice(0, 300));
    const swPlan = await planOf('神木王鼎');
    check('wiki: the cauldron plan names the npc and the kill conditions',
      /打倒阿紫/.test(swPlan) && /同门派/.test(swPlan) && /500,000/.test(swPlan) && /打倒交出/.test(swPlan) && !/阿紫：NPC 给/.test(swPlan), swPlan.slice(0, 300));
    const recipeItem = items['/clone/medicine/dahuan'];
    check('wiki: a crafted medicine counts its recipe as a known source',
      !!recipeItem?.recipe && related(recipeItem, '/clone/medicine/dahuan'), {recipe: !!recipeItem?.recipe});
    await page.goto(base + 'wiki/?g=zjmud#/item/' + encodeURIComponent('/clone/medicine/dahuan'));
    await page.waitForFunction(() => /大还丹/.test(document.querySelector('main h2')?.textContent || ''), null, {timeout: 15000});
    const recipeTxt = await page.locator('main').innerText();
    check('wiki: a crafted medicine page says it is made by recipe instead of unsourced',
      /从哪来[\s\S]{0,20}按药方配/.test(recipeTxt) && /药方/.test(recipeTxt) && !/资料里没写/.test(recipeTxt), recipeTxt.slice(0, 260));
    const recipePlan = await planOf('大还丹');
    check('wiki: the crafted medicine plan lists the recipe requirements',
      /照药方配/.test(recipePlan) && /味药材/.test(recipePlan) && /基本医术 100 级/.test(recipePlan) && !/获取方式待查/.test(recipePlan), recipePlan.slice(0, 300));
    const questItem = items['/clone/vip/dan_con'];
    check('wiki: a sect-reward item names its quest source',
      !!questItem?.quest && related(questItem, '/clone/vip/dan_con'), {quest: questItem?.quest, rare: questItem?.questRare});
    await page.goto(base + 'wiki/?g=zjmud#/item/' + encodeURIComponent('/clone/vip/dan_con'));
    await page.waitForFunction(() => /洗髓丹/.test(document.querySelector('main h2')?.textContent || ''), null, {timeout: 15000});
    const sectItemTxt = await page.locator('main').innerText();
    check('wiki: a sect-reward item page says it comes from the quest pool',
      /从哪来[\s\S]{0,20}师门.*奖励/.test(sectItemTxt) && /师门任务奖池/.test(sectItemTxt) && !/资料里没写/.test(sectItemTxt), sectItemTxt.slice(0, 260));
    const sectItemPlan = await planOf('洗髓丹');
    check('wiki: the sect-reward plan says to chain sect quests',
      /师门任务/.test(sectItemPlan) && /50 轮/.test(sectItemPlan) && !/获取方式待查/.test(sectItemPlan), sectItemPlan.slice(0, 300));
    for (const [f, label, pred, why] of [
      ['planbuy', '计划购买', (i) => !!i.planBuy, /计划（scheme）/],
      ['marry', '婚礼赠送', (i) => !!i.marryGift, /证婚人/],
      ['killgive', '打倒交出', (i) => !!i.killGive, /打倒对应 NPC/],
      ['recipe', '按药方配', (i) => !!i.recipe, /药方配制/],
    ]) {
      const n = Object.values(items).filter(pred).length;
      await page.goto(base + 'wiki/?g=zjmud#/items?f=' + f);
      await page.waitForFunction((x) => document.querySelector('main .chips a.on')?.textContent === x, label, {timeout: 15000});
      const t = await page.locator('main').innerText();
      check('wiki: the item filter ' + f + ' lists exactly the items with that source', t.includes('筛出 ' + n + ' 件') && why.test(t), {f, n, t: t.slice(0, 200)});
    }
    await page.goto(base + 'wiki/?g=zjmud#/items?f=planbuy');
    await page.waitForFunction(() => document.querySelector('main .chips a.on')?.textContent === '计划购买', null, {timeout: 15000});
    const listMetas = await page.evaluate(() => [...document.querySelectorAll('main a.row .s')].map((x) => x.textContent.trim()));
    check('wiki: item rows do not start with a dangling separator', listMetas.length > 0 && listMetas.every((m) => !m.startsWith('·')), listMetas.slice(0, 4));
    const fishPlan = await planOf('草鱼');
    check('wiki: the plan page tells fishers where to fish and what to bring',
      /钓鱼/.test(fishPlan) && /钓竿和鱼饵/.test(fishPlan) && /鱼名单/.test(fishPlan), fishPlan.slice(0, 300));
    const pointsPlan = await planOf('武学通解');
    check('wiki: the plan page shows how to exchange points for an item',
      /积分兑换/.test(pointsPlan) && /论剑积分/.test(pointsPlan) && /兑换/.test(pointsPlan), pointsPlan.slice(0, 300));
    const gemPlan = await planOf('玛瑙');
    check('wiki: the plan page explains gem combining instead of leaving it unsourced',
      /宝石/.test(gemPlan) && /合成/.test(gemPlan), gemPlan.slice(0, 300));
    const mallPlan = await planOf('初级宝箱');
    check('wiki: the plan page points mall items at the yuanbao shop',
      /元宝商城/.test(mallPlan) && /元宝/.test(mallPlan), mallPlan.slice(0, 300));
    const selfItem = Object.entries(items).find(([, i]) => (i.found || []).includes('/d/beijing/aofu_mishi'));
    if (selfItem) {
      await page.goto(base + 'wiki/?g=zjmud#/item/' + encodeURIComponent(selfItem[0]));
      await page.waitForFunction((n) => (document.querySelector('main h2')?.textContent || '').includes(n), selfItem[1].name, {timeout: 15000});
      const selfTxt = await page.locator('main').innerText();
      check('wiki: an item that moves itself into a secret room is shown as pickable there', /地上能捡到/.test(selfTxt) && /鳌府密室|aofu_mishi/.test(selfTxt), {id: selfItem[0], selfTxt: selfTxt.slice(0, 220)});
    }
    const spawnRoom = '/d/shaolin/cjlou1';
    if (rooms[spawnRoom] && (rooms[spawnRoom].rn || []).includes('/clone/book/wuji4')) {
      await page.goto(base + 'wiki/?g=zjmud#/room/' + encodeURIComponent(spawnRoom));
      await page.waitForFunction((n) => (document.querySelector('main')?.innerText || '').includes(n), rooms[spawnRoom].s2 || rooms[spawnRoom].s, {timeout: 15000});
      const spawnTxt = await page.locator('main').innerText();
      check('wiki: a room that randomly moves a book into itself lists it as a random spawn', /可能随机刷出的物品/.test(spawnTxt) && spawnTxt.includes(items['/clone/book/wuji4'].name), {spawnTxt: spawnTxt.slice(0, 220)});
    }
    await page.goto(base + 'wiki/?g=zjmud#/skill/dodge');
    await page.waitForFunction(() => /基本轻功/.test(document.querySelector('main h2')?.textContent || ''), null, {timeout: 12000});
    check('wiki: a skill without a static action table says so instead of showing an empty section', /没有静态 action 招式表/.test(await page.locator('main').innerText()));
    await page.goto(base + 'wiki/?g=zjmud#/skill/shenxing-baibian');
    await page.waitForFunction(() => /神行百变/.test(document.querySelector('main h2')?.textContent || ''), null, {timeout: 12000});
    const ktTxt = await page.locator('main').innerText();
    check('wiki: a skill gated behind a quest names the can_learn teacher instead of claiming it is unlearnable',
      /做完任务后才会教/.test(ktTxt) && /独臂神尼/.test(ktTxt) && /can_learn/.test(ktTxt), ktTxt.slice(0, 200));
    await page.goto(base + 'wiki/?g=zjmud#/plan/' + encodeURIComponent('神行百变'));
    await page.waitForFunction(() => /任务规划/.test(document.querySelector('main')?.innerText || ''), null, {timeout: 12000});
    const ktPlan = await page.locator('main').innerText();
    check('wiki: the plan page turns conditional teaching into a quest-then-learn step', /任务后请教/.test(ktPlan) && /独臂神尼/.test(ktPlan) && /can_learn/.test(ktPlan), ktPlan.slice(0, 240));
    const noatAll = Object.values(npcs).filter((n) => !(n.at || []).length).length;
    const noatRand = Object.values(npcs).filter((n) => !(n.at || []).length && (n.randAt || []).length).length;
    const noatRef = Object.values(npcs).filter((n) => !(n.at || []).length && !(n.randAt || []).length && (n.orig || []).length).length;
    const noatMk = Object.values(npcs).filter((n) => !(n.at || []).length && !(n.randAt || []).length && (n.orig || []).some((o) => o[3])).length;
    const deadNpcIds = new Set(Object.entries(npcs).filter(([, n]) => !(n.at || []).length && !(n.orig || []).length && !(n.randAt || []).length && !n.refAny).map(([f]) => f));
    const noatZero = Object.values(npcs).filter((n) => !(n.at || []).length && !(n.orig || []).length && !(n.randAt || []).length && !n.refAny).length;
    await page.goto(base + 'wiki/?g=zjmud#/npcs?f=noat');
    await page.waitForFunction(() => document.querySelector('main .chips a.on')?.textContent === '没有固定位置', null, {timeout: 12000});
    const noatTxt = await page.locator('main').innerText();
    const noatM = noatTxt.match(/这 (\d+) 人里，(\d+) 人只可能在某些房间随机刷新，(\d+) 人有源码出处（其中 (\d+) 人明确写了创建调用，(\d+) 人只是被提到、没识别到生成），(\d+) 人有别处引用，(\d+) 人全库零引用/);
    check('wiki: the no-position NPC list separates randomly spawned, explicitly created, mentioned and unreferenced people honestly',
      !!noatM && Number(noatM[1]) === noatAll && Number(noatM[2]) === noatRand && Number(noatM[3]) === noatRef && Number(noatM[4]) === noatMk &&
      Number(noatM[5]) === noatRef - noatMk && Number(noatM[6]) === noatAll - noatRand - noatRef - noatZero && Number(noatM[7]) === noatZero,
      {shown: noatM && noatM.slice(1), noatAll, noatRef, noatRand, noatMk, noatZero});
    await page.goto(base + 'wiki/?g=zjmud#/npcs?f=dead');
    await page.waitForFunction(() => document.querySelector('main .chips a.on')?.textContent === '残留模板', null, {timeout: 12000});
    const deadNpcRows = await page.evaluate(() => [...document.querySelectorAll('main a.row[href^="#/npc/"]')].map((a) => decodeURIComponent(a.getAttribute('href').slice('#/npc/'.length))));
    const deadNpcTxt = await page.locator('main').innerText();
    check('wiki: the NPC template filter lists only zero-reference people and says zero references is not proof they never appear',
      deadNpcIds.size > 20 && deadNpcRows.length > 20 && deadNpcRows.every((f) => deadNpcIds.has(f)) && deadNpcTxt.includes('筛出 ' + deadNpcIds.size + ' 个') && /零引用不等于游戏里绝对见不到/.test(deadNpcTxt), {shown: deadNpcRows.length, expected: deadNpcIds.size});
    await page.goto(base + 'wiki/?g=zjmud#/npc/' + encodeURIComponent('/d/shenlong/npc/boy4'));
    await page.waitForFunction(() => /年轻弟子/.test(document.querySelector('main h2')?.textContent || ''), null, {timeout: 12000});
    const randNpc = await page.locator('main').innerText();
    check('wiki: an NPC picked at random by a room is described as a random spawn, not as a fixed location',
      /可能随机刷新的房间/.test(randNpc) && /大门/.test(randNpc) && /神龙教大厅/.test(randNpc) && /不能当成固定位置/.test(randNpc), randNpc.slice(0, 240));
    await page.goto(base + 'wiki/?g=zjmud#/room/' + encodeURIComponent('/d/shenlong/damen'));
    await page.waitForFunction(() => document.querySelector('main h2')?.textContent === '大门', null, {timeout: 12000});
    const randRoom = await page.locator('main').innerText();
    check('wiki: a random-spawn room lists its candidate NPCs instead of showing the sampled ones as residents',
      /可能随机刷新的人物/.test(randRoom) && /年轻弟子/.test(randRoom) && /不是固定常驻/.test(randRoom), randRoom.slice(0, 240));
    await page.goto(base + 'wiki/?g=zjmud#/item/' + encodeURIComponent('/d/baituo/obj/caomei'));
    await page.waitForFunction(() => /草莓/.test(document.querySelector('main h2')?.textContent || ''), null, {timeout: 12000});
    const randSpawn = await page.locator('main').innerText();
    const randSpawnHrefs = await page.evaluate(() => [...document.querySelectorAll('main a[href^="#/room/"]')].map((a) => a.getAttribute('href')));
    check('wiki: an item spawned randomly by a room lists the room instead of claiming it lies on the ground',
      /在这些房间随机刷出/.test(randSpawn) && randSpawnHrefs.some((h) => h.includes('caomeide')) && !/地上能捡到/.test(randSpawn), randSpawn.slice(0, 240));
    const sectionAt = (title) => page.evaluate((t) => {
      const h = [...document.querySelectorAll('main h3')].find((e) => e.textContent === t);
      if (!h) return null;
      const nodes = [];
      for (let e = h.nextElementSibling; e && e.tagName !== 'H3'; e = e.nextElementSibling) nodes.push(e);
      return {text: nodes.map((e) => e.innerText || '').join('\n'), hrefs: nodes.flatMap((e) => [...e.querySelectorAll('a[href^="#/room/"]')].map((a) => a.getAttribute('href')))};
    }, title);
    // 没有固定房间、只在某些房间随机刷新的人物，物品页不能把位置留空。
    const randCarrier = Object.entries(items).map(([k, i]) => [k, i, (i.carried || []).find((n) => npcs[n] && !(npcs[n].at || []).length && (npcs[n].randAt || []).length)]).find((x) => x[2]);
    if (randCarrier) {
      const [ik, it, nf] = randCarrier, room = npcs[nf].randAt[0];
      const roomName = ((rooms.rooms || rooms)[room] || {}).s || room.split('/').pop();
      await page.goto(base + 'wiki/?g=zjmud#/item/' + encodeURIComponent(ik));
      await page.waitForFunction((n) => (document.querySelector('main h2')?.textContent || '').includes(n), it.name, {timeout: 15000});
      const carried = await sectionAt('谁身上有');
      check('wiki: an item carried by a random-refresh NPC shows a possible room instead of a blank place',
        carried && carried.text.includes(npcs[nf].name) && carried.text.includes('随机刷新：') && carried.text.includes(roomName), {name: npcs[nf].name, room, roomName, carried});
    }
    const randDropper = Object.entries(items).map(([k, i]) => [k, i, (i.drop || []).find((n) => npcs[n] && !(npcs[n].at || []).length && (npcs[n].randAt || []).length)]).find((x) => x[2]);
    if (randDropper) {
      const [ik, it, nf] = randDropper, room = npcs[nf].randAt[0];
      await page.goto(base + 'wiki/?g=zjmud#/item/' + encodeURIComponent(ik));
      await page.waitForFunction((n) => (document.querySelector('main h2')?.textContent || '').includes(n), it.name, {timeout: 15000});
      const drop = await sectionAt('谁倒下会掉');
      check('wiki: an item dropped by a random-refresh NPC shows a possible room instead of a blank place',
        drop && drop.text.includes(npcs[nf].name) && /随机刷新：/.test(drop.text) && drop.hrefs.some((h) => h.includes(room.split('/').pop())), {name: npcs[nf].name, room, drop});
      await page.goto(base + 'wiki/?g=zjmud#/plan/' + encodeURIComponent(it.name));
      await page.waitForFunction(() => /任务规划/.test(document.querySelector('main')?.innerText || ''), null, {timeout: 15000});
      const planTxt = await page.locator('main').innerText();
      const step = planTxt.split('\n').find((line) => line.includes(npcs[nf].name)) || '';
      const planRoomName = ((rooms.rooms || rooms)[room] || {}).s || room.split('/').pop();
      check('wiki: the plan page for such an item names the random room instead of only saying the place is unknown',
        /随机刷新：/.test(planTxt) && new RegExp(npcs[nf].name).test(planTxt) && planTxt.includes(planRoomName), {step, planRoomName, planTxt: planTxt.slice(0, 300)});
    }
    // 门派成员表同样不能把随机刷新的人写成「没有固定位置」。
    const famRand = Object.entries(meta.fams || {}).map(([k, list]) => [k, (list || []).find((f) => npcs[f] && !(npcs[f].at || []).length && (npcs[f].randAt || []).length)]).find((x) => x[1]);
    if (famRand) {
      const [famName, nf] = famRand;
      await page.goto(base + 'wiki/?g=zjmud#/fam/' + encodeURIComponent(famName));
      await page.waitForFunction((n) => (document.querySelector('main')?.innerText || '').includes(n), npcs[nf].name, {timeout: 15000});
      const famMembers = await sectionAt('人物（按辈分）');
      check('wiki: a family member who only spawns randomly is listed with the random room, not as having no place',
        famMembers && famMembers.text.includes(npcs[nf].name) && /随机刷新：/.test(famMembers.text), {famName, name: npcs[nf].name, famMembers});
    }
    // 哪一带有什么：只在当地房间随机刷新的人也要单列，不能只算固定住户。
    const randScene = Object.entries(meta.scenes || {}).map(([k]) => [k, Object.entries(npcs).find(([, n]) => !(n.at || []).length && (n.randAt || []).some((r) => r.split('/')[2] === k))]).find((x) => x[1]);
    if (randScene) {
      const [sceneKey, entry] = randScene;
      await page.goto(base + 'wiki/?g=zjmud#/place/' + encodeURIComponent(sceneKey));
      await page.waitForFunction((n) => (document.querySelector('main')?.innerText || '').includes(n), entry[1].name, {timeout: 15000});
      const placeTxt = await page.locator('main').innerText();
      check('wiki: an area page lists people who only spawn randomly in its rooms, separate from fixed residents',
        /可能随机刷新的人/.test(placeTxt) && placeTxt.includes(entry[1].name) && /随机刷新：/.test(placeTxt) && /另有 \d+ 人随机刷新/.test(placeTxt), {sceneKey, name: entry[1].name, placeTxt: placeTxt.slice(0, 260)});
    }
    const randLineNpc = Object.entries(npcs).find(([, n]) => !(n.at || []).length && (n.randAt || []).length);
    if (randLineNpc) {
      await page.goto(base + 'wiki/?g=zjmud#/line/' + encodeURIComponent(randLineNpc[0]));
      await page.waitForFunction((n) => (document.querySelector('main h2')?.textContent || '').includes(n), randLineNpc[1].name, {timeout: 15000});
      const lineTxt = await page.locator('main').innerText();
      check('wiki: a story-line page for a random-refresh person shows the random rooms instead of a blank place',
        /随机刷新：/.test(lineTxt) && /可能随机刷新的房间/.test(lineTxt), {name: randLineNpc[1].name, lineTxt: lineTxt.slice(0, 220)});
    }
    // 师父表：没有固定房间的师父要写出现方式或随机刷新，不能写成「走不到」。
    const dynTeacher = Object.entries(skills).filter(([, s]) => (s.teach || []).length && (s.teach || []).length <= 40).map(([sid, s]) => [sid, (s.teach || []).map(([f]) => f).find((f) => npcs[f] && !(npcs[f].at || []).length && ((npcs[f].randAt || []).length || (npcs[f].orig || []).length))]).find((x) => x[1]);
    if (dynTeacher) {
      const [sid, nf] = dynTeacher;
      await page.goto(base + 'wiki/?g=zjmud#/skill/' + encodeURIComponent(sid));
      await page.waitForFunction((n) => [...document.querySelectorAll('main table tr')].some((r) => r.innerText.includes(n)), npcs[nf].name, {timeout: 15000});
      const row = await page.evaluate((n) => [...document.querySelectorAll('main table tr')].map((r) => r.innerText.replace(/\s+/g, ' ')).find((t) => t.includes(n)) || '', npcs[nf].name);
      check('wiki: a teacher without a fixed room shows how they appear instead of "walk there"', /(出现方式：|随机刷新：)/.test(row) && !/走不到/.test(row), {sid, name: npcs[nf].name, row});
    }
    const dynRecruiter = Object.entries(npcs).find(([, n]) => n.teach && n.fam && !(n.at || []).length && ((n.randAt || []).length || (n.orig || []).length));
    if (dynRecruiter) {
      const [, n] = dynRecruiter;
      await page.goto(base + 'wiki/?g=zjmud#/learn/' + encodeURIComponent(n.fam.n));
      await page.waitForFunction((nm) => (document.querySelector('main')?.innerText || '').includes(nm), n.name, {timeout: 15000});
      const row = await page.evaluate((nm) => [...document.querySelectorAll('main table tr')].map((r) => r.innerText.replace(/\s+/g, ' ')).find((t) => t.includes(nm)) || '', n.name);
      check('wiki: the who-recruits page shows a dynamic recruiter\'s origin instead of a blank place', /(出现方式：|随机刷新：)/.test(row), {name: n.name, fam: n.fam.n, row});
    }
    const treeRand = Object.entries(meta.fams || {}).map(([fam, list]) => [fam, (list || []).find((f) => npcs[f] && !(npcs[f].at || []).length && (npcs[f].randAt || []).length)]).find((x) => x[1]);
    if (treeRand) {
      const [famName, nf] = treeRand;
      await page.goto(base + 'wiki/?g=zjmud#/tree/' + encodeURIComponent(famName));
      await page.waitForFunction((nm) => [...document.querySelectorAll('main .gcard')].some((c) => c.innerText.includes(nm)), npcs[nf].name, {timeout: 15000});
      const card = await page.evaluate((nm) => [...document.querySelectorAll('main .gcard')].map((c) => c.innerText.replace(/\s+/g, ' ')).find((t) => t.includes(nm)) || '', npcs[nf].name);
      check('wiki: a family-tree card marks a random-refresh member with the random rooms, not "no fixed place"', /随机刷新：/.test(card) && !/没有固定地点/.test(card), {famName, name: npcs[nf].name, card});
    }
    await page.goto(base + 'wiki/?g=zjmud#/room/' + encodeURIComponent('/d/baituo/caomeide'));
    await page.waitForFunction(() => document.querySelector('main h2')?.textContent === '草莓地', null, {timeout: 12000});
    const roomItems = await page.evaluate(() => {
      const h = [...document.querySelectorAll('main h3')];
      const sec = (t) => { const x = h.find((e) => e.textContent === t); return x ? x.nextElementSibling?.innerText || '' : null; };
      return { fixed: sec('物品'), rand: sec('可能随机刷出的物品') };
    });
    check('wiki: a random-spawn room moves sampled items out of the fixed item list',
      (roomItems.fixed === null || !/草莓/.test(roomItems.fixed)) && /草莓/.test(roomItems.rand || ''), roomItems);
    {
      const fresh = await browser.newContext({viewport: {width: 390, height: 844}, serviceWorkers: 'block'}), fp = await fresh.newPage();
      try {
        await fp.goto(base + 'wiki/?g=zjmud#/room/' + encodeURIComponent('/d/baituo/caomeide'));
        await fp.waitForFunction(() => document.querySelector('main h2')?.textContent === '草莓地', null, {timeout: 15000});
        const freshItems = await fp.evaluate(() => {
          const h = [...document.querySelectorAll('main h3')];
          const sec = (t) => { const x = h.find((e) => e.textContent === t); return x ? x.nextElementSibling?.innerText || '' : null; };
          return { fixed: sec('物品'), rand: sec('可能随机刷出的物品') };
        });
        check('wiki: opening a room directly loads item details before deciding what is fixed on the ground',
          freshItems.fixed === null && /草莓/.test(freshItems.rand || ''), freshItems);
      } finally { await fresh.close(); }
    }
    // 区域页直接打开也要先载入人物详情，随机刷新的人物不能混进固定住户名单。
    {
      const fresh = await browser.newContext({viewport: {width: 390, height: 844}, serviceWorkers: 'block'}), fp = await fresh.newPage();
      try {
        await fp.goto(base + 'wiki/?g=zjmud#/region/shenlong');
        await fp.waitForFunction(() => [...document.querySelectorAll('main a.row')].some((a) => /大门/.test(a.innerText)), null, {timeout: 15000});
        const rows = await fp.evaluate(() => [...document.querySelectorAll('main a.row')].map((a) => a.innerText.replace(/\n/g, ' | ')));
        const damen = rows.find((t) => /大门/.test(t)) || '';
        const hall = rows.find((t) => /神龙教大厅/.test(t)) || '';
        check('wiki: opening a region directly keeps random-spawn people out of the fixed resident list',
          /\d+ 人随机刷新/.test(damen) && !/年轻弟子/.test(damen.split('随机刷新')[0]) &&
          /洪安通/.test(hall) && /随机刷新/.test(hall) && !/年轻弟子/.test(hall.split('随机刷新')[0]), {damen, hall});
      } finally { await fresh.close(); }
    }
    const randExpNpc = Object.entries(npcs).find(([, n]) => n.at && n.at.length && n.expRange && n.expRange[0] !== n.expRange[1]);
    await page.goto(base + 'wiki/?g=zjmud#/npcs?sort=exp');
    await page.waitForFunction(() => /筛出 \d+ 个/.test(document.querySelector('main')?.innerText || ''), null, {timeout: 12000});
    check('wiki: the NPC list says random-statted people are sorted by the sampled value and shown as ranges',
      /有随机范围的人物按本次抓取值排序，行内数值是区间/.test(await page.locator('main').innerText()));
    await page.goto(base + 'wiki/?g=zjmud#/npc/' + encodeURIComponent(randExpNpc[0]));
    await page.waitForFunction((name) => new RegExp(name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).test(document.querySelector('main h2')?.textContent || ''), randExpNpc[1].name, {timeout: 12000});
    const randNpcText = await page.locator('main').innerText();
    check('wiki: a random-exp NPC shows its experience as a range with a per-generation note',
      randNpcText.includes(randExpNpc[1].expRange[0].toLocaleString()) && randNpcText.includes(randExpNpc[1].expRange[1].toLocaleString()) && /每次生成随机/.test(randNpcText), randExpNpc[0]);
    const tough = (meta.tough || { exp: [] }).exp;
    // 页面按 look 表的区间判档（toughOf），不是按下界数组直接数；随机经验每次构建都不同，
    // 必须用同一个规则找档，否则档号和实际列表会差一位。
    const bucketOf = (exp) => {
      if (exp < 500) return 0;
      for (let i = 0; i < tough.length - 1; i++) if (exp >= tough[i] && exp < tough[i + 1]) return i + 1;
      return tough.length - 1;
    };
    const bi = bucketOf(randExpNpc[1].exp);
    await page.goto(base + 'wiki/?g=zjmud#/power?b=' + bi);
    await page.waitForFunction(() => /（\d+ 人）/.test(document.querySelector('main')?.innerText || ''), null, {timeout: 12000});
    const powerText = await page.locator('main').innerText();
    check('wiki: a power bucket with random NPCs notes the sampled bucketing and shows ranges',
      /分档和排序按本次抓到的数值/.test(powerText) && /带「–」的经验是源码里用 random\(\) 生成/.test(powerText) && powerText.includes(randExpNpc[1].expRange[0].toLocaleString()), powerText.slice(0, 200));
    const powerRand = Object.entries(npcs).find(([, n]) => !(n.at || []).length && (n.randAt || []).length);
    if (powerRand) {
      const [pf, pn] = powerRand, pbi = bucketOf(pn.exp), proom = pn.randAt[0];
      const pRoomName = ((rooms.rooms || rooms)[proom] || {}).s || proom.split('/').pop();
      await page.goto(base + 'wiki/?g=zjmud#/power?b=' + pbi);
      await page.waitForFunction(() => /（\d+ 人）/.test(document.querySelector('main')?.innerText || ''), null, {timeout: 12000});
      const pRow = await page.evaluate((name) => [...document.querySelectorAll('main tbody tr')].find((r) => (r.cells[0]?.innerText || '').includes(name))?.innerText || '', pn.name);
      check('wiki: the power table gives a random-refresh NPC a possible room instead of saying the place is unknown',
        /随机刷新：/.test(pRow) && pRow.includes(pRoomName), {name: pn.name, pRoomName, pRow});
    }
    await page.goto(base + 'wiki/?g=zjmud#/fams');
    await page.waitForFunction(() => /门派势力/.test(document.querySelector('main')?.innerText || ''), null, {timeout: 12000});
    check('wiki: the faction power table says random members are counted with the sampled experience',
      /随机生成的按本次抓取值算/.test(await page.locator('main').innerText()));
    await page.goto(base + 'wiki/?g=zjmud#/npc/' + encodeURIComponent('/d/beijing/npc/liandan_dushe'));
    await page.waitForFunction(() => /毒蛇/.test(document.querySelector('main h2')?.textContent || ''), null, {timeout: 12000});
    const npcGen = await page.locator('main').innerText();
    check('wiki: a dynamically spawned NPC says its room creates it, and uses NPC wording rather than item drop wording',
      /房间生成/.test(npcGen) && /liandan_lin/.test(npcGen) && /不代表一定按这个方式出现/.test(npcGen) && !/不代表一定掉\/一定给/.test(npcGen), npcGen.slice(0, 220));
    const orphanExpect = unknownItems.filter(([, it]) => it.refAny).map(([id]) => id);
    await page.goto(base + 'wiki/?g=zjmud#/items?f=orphan');
    await page.waitForFunction(() => document.querySelector('main .chips a.on')?.textContent === '未反查到出处', null, {timeout: 12000});
    const orphanItems = await page.evaluate(() => [...document.querySelectorAll('main a.row[href^="#/item/"]')].map((a) => decodeURIComponent(a.getAttribute('href').slice('#/item/'.length))));
    check('wiki: the orphan filter lists only items mentioned elsewhere but never spawned', orphanItems.length === orphanExpect.length && orphanItems.every((id) => orphanExpect.includes(id)) && !/残留·拿不到|全库没有任何文件会产生/.test(await page.locator('main').innerText()));
    const deadExpect = new Set(unknownItems.filter(([, it]) => !it.refAny).map(([id]) => id));
    await page.goto(base + 'wiki/?g=zjmud#/items?f=dead');
    await page.waitForFunction(() => document.querySelector('main .chips a.on')?.textContent === '残留模板', null, {timeout: 12000});
    const deadItems = await page.evaluate(() => [...document.querySelectorAll('main a.row[href^="#/item/"]')].map((a) => decodeURIComponent(a.getAttribute('href').slice('#/item/'.length))));
    const deadTxt = await page.locator('main').innerText();
    check('wiki: the template filter lists zero-reference items without claiming they are definitely unobtainable', deadItems.length > 20 && deadItems.every((id) => deadExpect.has(id)) && /零引用不等于绝对拿不到/.test(deadTxt));
    await page.goto(base + 'wiki/?g=zjmud#/gap');
    await page.waitForFunction(() => /缺口说明：未解析到的资料与已有线索/.test(document.querySelector('main')?.innerText || ''), null, {timeout: 12000});
    const gapTxt = await page.locator('main').innerText();
    const noRef = unknownItems.filter(([, it]) => !it.refAny).length;
    const mentioned = unknownItems.length - noRef;
    check('wiki: untraced items are split into never-referenced templates and mentioned-but-unspawned files',
      gapTxt.includes('物品：全库零引用（' + noRef + '）') && gapTxt.includes('物品：别处提到过，但没生成入口（' + mentioned + '）'), {noRef, mentioned});
    check('wiki: the gap page lists zero-reference NPC templates separately and says why they are not proof of absence',
      gapTxt.includes('人物：全库零引用（' + deadNpcIds.size + '）') && /零引用不等于绝对见不到/.test(gapTxt), {npcDead: deadNpcIds.size});
    check('wiki: the gap page lists zero-reference skill templates separately instead of counting them as unresolved teaching',
      gapTxt.includes('武功：全库零引用（' + deadSkillIds.size + '）') && /零引用不等于绝对学不到/.test(gapTxt), {skillDead: deadSkillIds.size});
    check('wiki: the gap page explains that main-skill moves are learned with their parent instead of listing them as gaps',
      moveSkills.length > 10 && gapTxt.includes('另有 ' + moveSkills.length + ' 门是主武功的招式') && /随主武功习得/.test(gapTxt), {moves: moveSkills.length});
    await page.goto(base + 'wiki/?g=zjmud#/item/' + encodeURIComponent('/clone/misc/mailbox'));
    await page.waitForFunction(() => /信箱/.test(document.querySelector('main h2')?.textContent || ''), null, {timeout: 12000});
    const mbTxt = await page.locator('main').innerText();
    check('wiki: an item created through a global #define macro is attributed to its creator',
      /NPC 生成/.test(mbTxt) && /杜宽/.test(mbTxt) && !/未识别到生成／获取出处/.test(mbTxt), mbTxt.slice(0, 220));
    await page.goto(base + 'wiki/?g=zjmud#/plan/' + encodeURIComponent('信箱'));
    await page.waitForFunction(() => /任务规划/.test(document.querySelector('main')?.innerText || ''), null, {timeout: 12000});
    const mbPlan = await page.locator('main').innerText();
    check('wiki: the item plan names macro creation as NPC generation instead of a vague NPC source',
      /杜宽：NPC 生成/.test(mbPlan) && !/杜宽：NPC 给/.test(mbPlan), mbPlan.slice(0, 240));
    await page.goto(base + 'wiki/?g=zjmud#/skills?f=noteach');
    await page.waitForFunction(() => document.querySelector('main .chips a.on')?.textContent === '没人教没秘籍', null, {timeout: 12000});
    const noteachShown = Number((await page.locator('main').innerText()).match(/筛出 (\d+) 门/)?.[1]);
    check('wiki: the no-teaching filter lists every skill without teaching, learn or books records', noteachShown === noTeaching, {shown: noteachShown, expected: noTeaching});
    await page.goto(base + 'wiki/?g=zjmud#/skills?f=dead');
    await page.waitForFunction(() => document.querySelector('main .chips a.on')?.textContent === '残留模板', null, {timeout: 12000});
    const deadSkillRows = await page.evaluate(() => [...document.querySelectorAll('main a.row[href^="#/skill/"]')].map((a) => decodeURIComponent(a.getAttribute('href').slice('#/skill/'.length))));
    const deadSkillTxt = await page.locator('main').innerText();
    check('wiki: the skill template filter lists only zero-reference skills and says zero references is not proof they are unlearnable',
      deadSkillIds.size > 10 && deadSkillRows.length === deadSkillIds.size && deadSkillRows.every((id) => deadSkillIds.has(id)) && deadSkillTxt.includes('筛出 ' + deadSkillIds.size + ' 门') && /零引用不等于绝对学不到/.test(deadSkillTxt), {shown: deadSkillRows.length, expected: deadSkillIds.size});
    const moveFixture = moveSkills.find(([, s]) => skills[s.orig.main] && skills[s.orig.main].name);
    if (moveFixture) {
      const [mid, ms] = moveFixture, par = skills[ms.orig.main];
      await page.goto(base + 'wiki/?g=zjmud#/skill/' + encodeURIComponent(mid));
      await page.waitForFunction((n) => document.querySelector('main h2')?.textContent.includes(n), ms.name, {timeout: 12000});
      const moveTxt = await page.locator('main').innerText();
      check('wiki: a main-skill move page names its parent and says it is learned with the main skill, not separately',
        moveTxt.includes(par.name) && /主武功/.test(moveTxt) && /不必再单独学/.test(moveTxt), moveTxt.slice(0, 260));
      await page.goto(base + 'wiki/?g=zjmud#/plan/' + encodeURIComponent(ms.name));
      await page.waitForFunction(() => /任务规划/.test(document.querySelector('main')?.innerText || ''), null, {timeout: 12000});
      const movePlan = await page.locator('main').innerText();
      check('wiki: the plan for a main-skill move says to learn the main skill instead of claiming there is no teacher',
        /随主武功/.test(movePlan) && movePlan.includes(par.name) && !/没人教、也没秘籍/.test(movePlan), movePlan.slice(0, 260));
    }
    let mallSeen = false;
    for (let p = 0; p < 40; p++) {
      await page.goto(base + 'wiki/?g=zjmud#/items?p=' + p);
      await page.waitForFunction((n) => location.hash.includes('p=' + n), p, {timeout: 8000});
      await page.waitForSelector('main a.row');
      if (/· 商城/.test(await page.locator('main').innerText())) { mallSeen = true; break; }
      if (!(await page.locator('main a.more').count())) break;
    }
    check('wiki: mall items are labelled 商城 in the item list', mallSeen);
    await page.goto(base + 'wiki/?g=zjmud#/plan/' + encodeURIComponent('通行令牌'));
    await page.waitForFunction(() => /任务规划/.test(document.querySelector('main')?.innerText || '') && /通行令牌/.test(document.querySelector('main')?.innerText || ''), null, {timeout: 12000});
    const planText = await page.locator('main').innerText();
    check('wiki: the item plan includes the yuanbao shop as a way to get a mall item',
      /元宝商城/.test(planText) && /myshop/.test(planText) && /1 元宝/.test(planText), planText.slice(0, 260));
    const wuji = items['/clone/book/wuji4'];
    check('wiki: a randomly chosen book is attributed to every candidate skill',
      (wuji?.book?.many || []).length === 5 && wuji.book.many.every((k) => skills[k] && (skills[k].books || []).includes('/clone/book/wuji4')),
      {many: wuji?.book?.many});
    await page.goto(base + 'wiki/?g=zjmud#/item/' + encodeURIComponent('/clone/book/wuji4'));
    await page.waitForFunction(() => /可能是以下 5 门之一/.test(document.querySelector('main')?.innerText || ''), null, {timeout: 12000});
    check('wiki: the random book item explains the name and skill vary', /修罗指法/.test(await page.locator('main').innerText()) && /名字从源码的名字表里随机取/.test(await page.locator('main').innerText()));
    // 名字随机不能只看 set_name( 的写法：固定名也可能走变量或只在头文件里 set_name。
    const fixedNames = ['/clone/misc/baibao', '/clone/misc/wedding-ring', '/d/changan/npc/obj/lhjiyu', '/d/changan/npc/obj/snxiangji']
      .filter((f) => !items[f] || items[f].rand);
    check('wiki: fixed item names that only look variable in set_name are not marked random', fixedNames.length === 0, fixedNames);
    const fixedNpcNames = ['/clone/npc/meng-zhu', '/kungfu/class/generate/girl'].filter((f) => !npcs[f] || npcs[f].rand);
    check('wiki: fixed NPC names are not marked random just because set_name takes a variable', fixedNpcNames.length === 0, fixedNpcNames);
    check('wiki: random NPC names keep the mechanism that actually generates them',
      npcs['/clone/npc/xunbu']?.rand === 1 && npcs['/clone/npc/xunbu'].randWhy === 'cn' &&
      npcs['/d/fuben/xixia/npc/wushi']?.randWhy === 'level', {xunbu: npcs['/clone/npc/xunbu']?.randWhy, wushi: npcs['/d/fuben/xixia/npc/wushi']?.randWhy});
    await page.goto(base + 'wiki/?g=zjmud#/npc/' + encodeURIComponent('/clone/npc/meng-zhu'));
    await page.waitForFunction(() => /魏无双/.test(document.querySelector('main h2')?.textContent || ''), null, {timeout: 12000});
    check('wiki: a unique NPC with a fixed name does not claim the name changes every game',
      !/名字由|名字从源码|名字会按/.test(await page.locator('main').innerText()));
    await page.goto(base + 'wiki/?g=zjmud#/npc/' + encodeURIComponent('/clone/npc/xunbu'));
    await page.waitForFunction(() => /generate_cn_name/.test(document.querySelector('main')?.innerText || ''), null, {timeout: 12000});
    check('wiki: a generate_cn_name NPC names the real mechanism instead of a generic note', /名字由 generate_cn_name 在生成时取/.test(await page.locator('main').innerText()));
    // 主列表本身也要标；翻页时按实际排序算页码，避免绑死某次样本。
    const randNamedNpc = Object.entries(npcs).find(([, n]) => n.rand && n.at && n.at.length);
    if (randNamedNpc) {
      const order = Object.entries(npcs).sort((a, b) => (b[1].exp || 0) - (a[1].exp || 0));
      const pg = Math.floor(order.findIndex(([k]) => k === randNamedNpc[0]) / 60);
      let ok = false;
      for (const q of [pg, pg + 1, pg - 1]) {
        if (q < 0) continue;
        await page.goto(base + 'wiki/?g=zjmud#/npcs?p=' + q);
        await page.waitForFunction(() => /筛出 \d+ 个/.test(document.querySelector('main')?.innerText || ''), null, {timeout: 12000});
        ok = await page.evaluate((name) => [...document.querySelectorAll('main a.row')].some((a) => a.innerText.includes(name) && /名字随机/.test(a.innerText)), randNamedNpc[1].name);
        if (ok) break;
      }
      check('wiki: the NPC list marks a sampled random name in the row', ok, randNamedNpc[0]);
    }
    const randNamedItem = Object.entries(items).find(([, i]) => i.rand);
    if (randNamedItem) {
      const order = Object.entries(items).sort((a, b) => a[1].name.localeCompare(b[1].name, 'zh'));
      const pg = Math.floor(order.findIndex(([k]) => k === randNamedItem[0]) / 60);
      let ok = false;
      for (const q of [pg, pg + 1, pg - 1]) {
        if (q < 0) continue;
        await page.goto(base + 'wiki/?g=zjmud#/items?p=' + q);
        await page.waitForFunction(() => /筛出 \d+ 件/.test(document.querySelector('main')?.innerText || ''), null, {timeout: 12000});
        ok = await page.evaluate((name) => [...document.querySelectorAll('main a.row')].some((a) => a.innerText.includes(name) && /名字随机/.test(a.innerText)), randNamedItem[1].name);
        if (ok) break;
      }
      check('wiki: the item list marks a sampled random name in the row', ok, randNamedItem[0]);
      await page.goto(base + 'wiki/?g=zjmud#/plan/' + encodeURIComponent(randNamedItem[1].name));
      await page.waitForFunction((n) => (document.querySelector('main')?.innerText || '').includes(n) && /任务规划/.test(document.querySelector('main')?.innerText || ''), randNamedItem[1].name, {timeout: 15000});
      check('wiki: the plan page says a sampled item name is not fixed', /名字每次生成会随机取/.test(await page.locator('main').innerText()));
    }
    const askOnlyItem = Object.entries(items).find(([, i]) => i.askGive && !(i.sold || []).length && !(i.drop || []).length && !(i.found || []).length && !(i.carried || []).length && !(i.randFound || []).length && !i.randRoom && !i.randNpc && !i.storyGive && !i.roomAct && !i.eventGift);
    if (askOnlyItem) {
      const order = Object.entries(items).sort((a, b) => a[1].name.localeCompare(b[1].name, 'zh'));
      const pg = Math.floor(order.findIndex(([k]) => k === askOnlyItem[0]) / 60);
      let ok = false;
      for (const q of [pg, pg + 1, pg - 1]) {
        if (q < 0) continue;
        await page.goto(base + 'wiki/?g=zjmud#/items?p=' + q);
        await page.waitForFunction(() => /筛出 \d+ 件/.test(document.querySelector('main')?.innerText || ''), null, {timeout: 12000});
        ok = await page.evaluate((key) => [...document.querySelectorAll('main a.row')].some((a) => (a.getAttribute('href') || '').includes(encodeURIComponent(key)) && /问话给/.test(a.innerText)), askOnlyItem[0]);
        if (ok) break;
      }
      check('wiki: the item list names an ask-only source instead of falling back to a vague code reference', ok, askOnlyItem[0]);
    }
    // 列表按哪一项排序，行里就要能看到哪一项的数值，否则顺序没有依据。
    await page.goto(base + 'wiki/?g=zjmud#/items?s=damage');
    await page.waitForFunction(() => /筛出 \d+ 件/.test(document.querySelector('main')?.innerText || ''), null, {timeout: 12000});
    check('wiki: sorting items by damage shows the damage value on each row',
      await page.evaluate(() => [...document.querySelectorAll('main a.row')].some((a) => /伤害 \d/.test(a.innerText))));
    await page.goto(base + 'wiki/?g=zjmud#/skills?s=pfm');
    await page.waitForFunction(() => /筛出 \d+ 门/.test(document.querySelector('main')?.innerText || ''), null, {timeout: 12000});
    check('wiki: sorting skills by performs shows the perform count on each row',
      await page.evaluate(() => [...document.querySelectorAll('main a.row')].some((a) => /绝招 \d/.test(a.innerText))));
    const qiRangeNpc = Object.entries(npcs).find(([, n]) => n.qiRange && n.qiRange[0] !== n.qiRange[1]);
    if (qiRangeNpc) {
      const order = Object.entries(npcs).sort((a, b) => (b[1].qi || 0) - (a[1].qi || 0) || (b[1].exp || 0) - (a[1].exp || 0));
      const pg = Math.floor(order.findIndex(([k]) => k === qiRangeNpc[0]) / 60);
      let ok = false;
      for (const q of [pg, pg + 1, pg - 1]) {
        if (q < 0) continue;
        await page.goto(base + 'wiki/?g=zjmud#/npcs?s=qi&p=' + q);
        await page.waitForFunction(() => /筛出 \d+ 个/.test(document.querySelector('main')?.innerText || ''), null, {timeout: 12000});
        ok = await page.evaluate((key) => [...document.querySelectorAll('main a.row')].some((a) => (a.getAttribute('href') || '').includes(encodeURIComponent(key)) && /气血 [\d,]+–[\d,]+/.test(a.innerText)), qiRangeNpc[0]);
        if (ok) break;
      }
      check('wiki: sorting NPCs by qi shows the sampled range on each row', ok, qiRangeNpc[0]);
    }
    // 物品页的「从哪来」总览要和下面的来源小节对得上：问话给的物品标题栏就要写问话给。
    if (askOnlyItem) {
      await page.goto(base + 'wiki/?g=zjmud#/item/' + encodeURIComponent(askOnlyItem[0]));
      await page.waitForFunction((n) => (document.querySelector('main h2')?.textContent || '').includes(n), askOnlyItem[1].name, {timeout: 15000});
      const askItemTxt = await page.locator('main').innerText();
      check('wiki: the item page summary names 问话给 and the detailed section agrees',
        /从哪来/.test(askItemTxt) && /问话给/.test(askItemTxt) && /问话／剧情会给/.test(askItemTxt), askItemTxt.slice(0, 240));
    }
    // 房间机关给出的物品，物品页要有对应小节，不能只有列表里的「房间机关」四个字。
    await page.goto(base + 'wiki/?g=zjmud#/item/' + encodeURIComponent('/d/baituo/obj/chai'));
    await page.waitForFunction(() => /柴/.test(document.querySelector('main h2')?.textContent || ''), null, {timeout: 15000});
    const actItemTxt = await page.locator('main').innerText();
    const actItemHrefs = await page.evaluate(() => [...document.querySelectorAll('main a[href^="#/room/"]')].map((a) => a.getAttribute('href')));
    check('wiki: an item given by a room action lists that room and command on the item page',
      /在这些房间敲指令会给/.test(actItemTxt) && /cut/.test(actItemTxt) && actItemHrefs.some((h) => h.includes('shulin')), actItemTxt.slice(0, 240));
    const randNoBook = Object.entries(items).find(([, i]) => i.rand && !(i.book && (i.book.many || []).length > 1));
    if (randNoBook) {
      await page.goto(base + 'wiki/?g=zjmud#/plan/' + encodeURIComponent(randNoBook[1].name));
      await page.waitForFunction(() => /任务规划/.test(document.querySelector('main')?.innerText || ''), null, {timeout: 15000});
      const nbPlan = await page.locator('main').innerText();
      check('wiki: the plan page does not promise a candidate list when the item page has none',
        /判定依据和说明看物品页/.test(nbPlan) && !/可能抽到的书名看物品页/.test(nbPlan), {name: randNoBook[1].name, plan: nbPlan.slice(0, 220)});
    }
    await page.goto(base + 'wiki/?g=zjmud#/room/' + encodeURIComponent('/d/changan/biaoju-damen'));
    await page.waitForFunction(() => /镖师/.test(document.querySelector('main')?.innerText || ''), null, {timeout: 15000});
    check('wiki: a random-name NPC is marked in the room people list', /镖师\s*（名字随机）/.test(await page.locator('main').innerText()));
    await page.goto(base + 'wiki/?g=zjmud#/room/' + encodeURIComponent('/d/shaolin/cjlou1'));
    await page.waitForFunction(() => /（名字随机）/.test(document.querySelector('main')?.innerText || ''), null, {timeout: 15000});
    // 随机书名可能是哪一本要看生成，不能绑死某个样本名；只看物品区确实有链接带标记。
    const roomItemMarked = await page.evaluate(() => {
      const tags = [...document.querySelectorAll('main a[href^="#/item/"]')];
      return tags.some((a) => /（名字随机）/.test(a.nextElementSibling?.textContent || ''));
    });
    check('wiki: a random-name item is marked wherever it is linked from a room',
      roomItemMarked && /物品[\s\S]{0,400}（名字随机）/.test(await page.locator('main').innerText()));
    // 全景图直接打开时也要先载入人物／物品详情，随机刷新才不会被当成常驻。
    await page.goto(base + 'wiki/?g=zjmud#/atlas/shenlong?r=' + encodeURIComponent('/d/shenlong/damen'));
    await page.waitForFunction(() => /可能随机刷新/.test(document.querySelector('#atlaspanel')?.innerText || ''), null, {timeout: 20000});
    const atlasNpc = await page.locator('#atlaspanel').innerText();
    check('wiki: the atlas panel lists random-spawn NPCs separately instead of as residents',
      /神龙岛 · \/d\/shenlong\/damen\n可能随机刷新/.test(atlasNpc) && /年轻弟子/.test(atlasNpc) && /随机刷新不计入「有人」/.test(await page.locator('.atlasbar').innerText()) &&
      !/能问什么|这里有卖/.test(atlasNpc));
    await page.goto(base + 'wiki/?g=zjmud#/atlas/baituo?r=' + encodeURIComponent('/d/baituo/caomeide'));
    await page.waitForFunction(() => /可能随机刷出/.test(document.querySelector('#atlaspanel')?.innerText || ''), null, {timeout: 20000});
    check('wiki: the atlas panel lists random-spawn items with the room', /可能随机刷出/.test(await page.locator('#atlaspanel').innerText()) && /草莓/.test(await page.locator('#atlaspanel').innerText()));
    // 寻物页不能把「只有随机来源」的物品写成「—」或「没找到固定途径」。
    check('wiki: find data keeps random-only items with their random source',
      Object.values(items).some((i) => !(i.sold || []).length && !(i.drop || []).length && !(i.found || []).length && (i.randFound || []).length) &&
      Object.values(items).some((i) => i.randNpc && !(i.sold || []).length && !(i.drop || []).length && !(i.found || []).length));
    await page.goto(base + 'wiki/?g=zjmud#/find/ground');
    await page.waitForFunction(() => /随机刷出/.test(document.querySelector('main')?.innerText || ''), null, {timeout: 15000});
    const groundText = await page.locator('main').innerText();
    const groundHrefs = await page.evaluate(() => [...document.querySelectorAll('main a[href^="#/room/"]')].map((a) => a.getAttribute('href')));
    check('wiki: the ground page separates random room spawns from fixed floor items and points at the room',
      /另有 \d+ 样只在某些房间随机刷出/.test(groundText) && /不保证每次都有/.test(groundText) && /「河图」/.test(groundText) && groundHrefs.some((h) => h.includes('taohua')), groundText.slice(0, 220));
    await page.goto(base + 'wiki/?g=zjmud#/find/armor');
    await page.waitForFunction(() => /随机给/.test(document.querySelector('main')?.innerText || ''), null, {timeout: 15000});
    const armorFindText = await page.locator('main').innerText();
    check('wiki: an item only handed out by a random NPC is linked to that NPC instead of a dash',
      /军服[^\n]*随机给/.test(armorFindText) && /万圭/.test(armorFindText), armorFindText.slice(0, 260));
    await page.goto(base + 'wiki/?g=zjmud#/find/book');
    await page.waitForFunction(() => /随机刷出/.test(document.querySelector('main')?.innerText || ''), null, {timeout: 15000});
    check('wiki: the book finder also shows random room sources', /随机刷出/.test(await page.locator('main').innerText()));
    // 没有固定位置的商人不能被塞进一张「别处」卡片里，点进去又回到商店首页。
    await page.goto(base + 'wiki/?g=zjmud#/shops');
    await page.waitForFunction(() => /\d+ 个商人/.test(document.querySelector('main')?.innerText || ''), null, {timeout: 15000});
    const shopsText = await page.locator('main').innerText();
    check('wiki: sellers without a fixed room are listed separately instead of an empty 别处 card',
      /没有固定位置的商人/.test(shopsText) && /杨永福|陈阿婆|游讯/.test(shopsText) && /没法给出固定路线/.test(shopsText) && !/别处/.test(shopsText), shopsText.slice(0, 200));
    const sellerLoc = Object.values(npcs).filter((n) => n.sell.length && n.at.length).length;
    await page.goto(base + 'wiki/?g=zjmud#/find/seller');
    await page.waitForFunction(() => /个卖货的人/.test(document.querySelector('main')?.innerText || ''), null, {timeout: 15000});
    const sellerText = await page.locator('main').innerText();
    check('wiki: the seller finder points at the no-location merchants instead of silently dropping them',
      /另有 \d+ 个商人没有固定位置/.test(sellerText) && /商店页/.test(sellerText));
    await page.goto(base + 'wiki/?g=zjmud#/find');
    await page.waitForFunction(() => /商人/.test(document.querySelector('main')?.innerText || ''), null, {timeout: 15000});
    check('wiki: the find page merchant count matches the sellers that have a fixed room',
      new RegExp('商人 ' + sellerLoc + '\\b').test(await page.locator('main').innerText()), {sellerLoc});
    await page.goto(base + 'wiki/?g=zjmud#/skill/xiuluo-zhi');
    await page.waitForFunction(() => document.querySelector('main h2')?.textContent === '修罗指', null, {timeout: 12000});
    const xiuluoText = await page.locator('main').innerText();
    check('wiki: the random book row uses this skill title and marks the random choice',
      /修罗指法/.test(xiuluoText) && /可能是 5 门之一/.test(xiuluoText), xiuluoText.slice(-160));
    const six = items['/clone/book/six_book'];
    check('wiki: a book that picks from query_sub_skills covers every sub-skill',
      (six?.book?.many || []).length === 6 && six.book.many.every((k) => skills[k] && (skills[k].books || []).includes('/clone/book/six_book')),
      {many: six?.book?.many});
    const yijin = items['/clone/book/yijinjing'];
    check('wiki: a book whose skill depends on character state lists both outcomes',
      (yijin?.book?.many || []).includes('freezing-force') && (yijin?.book?.many || []).includes('yijinjing'),
      {many: yijin?.book?.many});
    await page.goto(base + 'wiki/?g=zjmud#/skill/freezing-force');
    await page.waitForFunction(() => /可能是 2 门之一/.test(document.querySelector('main')?.innerText || ''), null, {timeout: 12000});
    check('wiki: the conditional book row is visible on the alternative skill page', /易筋经/.test(await page.locator('main').innerText()));
    await page.goto(base + 'wiki/?g=zjmud#/skill/beiming-shengong');
    await page.waitForFunction(() => document.querySelector('main h2')?.textContent === '北冥神功', null, {timeout: 12000});
    const beiText = await page.locator('main').innerText();
    check('wiki: a skill whose only book has no traced source points at the gap page',
      /资料里没查到这本书的出处/.test(beiText) && /缺口说明/.test(beiText), beiText.slice(0, 220));
    await page.goto(base + 'wiki/?g=zjmud#/skill/xuanyuan-arrow');
    await page.waitForFunction(() => /会这门功夫的 NPC/.test(document.querySelector('main')?.innerText || ''), null, {timeout: 15000});
    const xuanyuanText = await page.locator('main').innerText();
    const xuanyuanLinks = await page.evaluate(() => {
      const p = [...document.querySelectorAll('main p.muted')].find((x) => x.textContent.startsWith('会这门功夫的 NPC：'));
      return p ? p.querySelectorAll('a').length : 0;
    });
    check('wiki: same-named NPC copies are told apart by their location',
      /李四摧 庭院/.test(xuanyuanText) && /钱二败 汇英酒楼二楼/.test(xuanyuanText) && xuanyuanLinks === 16, {links: xuanyuanLinks});
    check('wiki: every NPC setting the skill is listed, not the first four', xuanyuanLinks === 16 && /仅有 NPC 使用记录/.test(xuanyuanText) && /本版没有玩家入口/.test(xuanyuanText), {links: xuanyuanLinks});
    for (const [id, name, re] of [
      ['yijin-duangu', '易筋锻骨', /research yijin-duangu from 九阴真经/],
      ['fly', '御剑术', /learn 云游仙人 fly/],
      ['huanyin-zhi', '幻阴指', /story\/huanyin/],
      ['feed-power', '养猪大法', /拱猪房/],
      ['sword-cognize', '剑道修养', /derive <点数> 剑道修养/],
      ['shedao-neigong', '蛇岛内功', /神龙心法的配套/],
      ['xinfa', '基本心法', /激发槽位/],
      ['magic', '基本法术', /系统 NPC 技能/],
      ['axe', '基本斧法', /自创武功时的基础类型/],
    ]) {
      await page.goto(base + 'wiki/?g=zjmud#/skill/' + id);
      await page.waitForFunction((n) => document.querySelector('main h2')?.textContent === n, name, {timeout: 12000});
      const t = await page.locator('main').innerText();
      check('wiki: a verified special learning path is written as concrete steps (' + id + ')', re.test(t), t.slice(0, 260));
    }
    // 武功列表分页，特殊条目可能在后面几页；逐页收集直到三条标签都出现。
    let skillListText = '';
    for (let p = 0; p <= 12; p++) {
      await page.goto(base + 'wiki/?g=zjmud#/skills' + (p ? '?p=' + p : ''));
      await page.waitForFunction(() => /筛出 \d+ 门/.test(document.querySelector('main')?.innerText || ''), null, {timeout: 12000});
      skillListText += await page.locator('main').innerText();
      if (/拱猪房可获得/.test(skillListText) && /derive 参悟/.test(skillListText) && /内功激发槽位/.test(skillListText)) break;
    }
    check('wiki: the skill list labels the remaining special paths instead of a generic clue',
      /拱猪房可获得/.test(skillListText) && /derive 参悟/.test(skillListText) && /内功激发槽位/.test(skillListText), skillListText.slice(0, 260));
    await page.goto(base + 'wiki/?g=zjmud#/forge');
    await page.waitForFunction(() => /铸造/.test(document.querySelector('main h2')?.textContent || ''), null, {timeout: 12000});
    const forgeText = await page.locator('main').innerText();
    check('wiki: forge materials show their real source, not a blanket dig-or-drop label',
      /商店有卖，也能挖/.test(forgeText) && /任务\/活动里给/.test(forgeText) && /资料里没查到来源/.test(forgeText) && /商城 [\d,]+ 元宝/.test(forgeText), forgeText.slice(0, 180));
    const sellRefs = Object.values(npcs).flatMap((n) => n.sell || []);
    check('wiki: every item a shop sells resolves to an extracted item page',
      sellRefs.length > 300 && sellRefs.every((f) => items[f]),
      {total: sellRefs.length, bad: sellRefs.filter((f) => !items[f]).slice(0, 5)});
    const dress = items['/d/city/npc/cloth/moon-dress'];
    check('wiki: garments kept outside an obj/ directory are extracted with their seller',
      dress && dress.name === '琼花皎月裳' && (dress.sold || []).includes('/d/city/npc/lanlan'), dress);
    check('wiki: stale vendor entries are counted separately from sellable goods',
      Object.values(npcs).some((n) => n.sellMissing > 0) && npcs['/d/city/npc/huoji2']?.sellMissing === 2 && npcs['/d/city/npc/huoji2'].sell.length === 0);
    check('wiki: a #define directory plus a short-name list traces the alchemy outputs',
      ['danC_4', 'danD_2', 'danD_3', 'danD_4'].every((n) => (items['/d/beijing/npc/dan/' + n]?.orig || []).some(([k, r]) => k === 'room' && r === '/d/beijing/liandan_fang')));
    const candle = items['/clone/herb/candle'];
    check('wiki: an item whose description function needs a player is still catalogued', candle?.name === '蜡烛' && candle.value === 200000 && (candle.orig || []).length > 0, candle);
    await page.goto(base + 'wiki/?g=zjmud#/slot/leg');
    await page.waitForFunction(() => /这个部位没有解析到装备/.test(document.querySelector('main')?.innerText || ''), null, {timeout: 15000});
    check('wiki: an empty equipment slot explains itself instead of showing a bare table',
      !(await page.evaluate(() => !!document.getElementById('equipment-compare'))));
    await page.goto(base + 'wiki/?g=zjmud#/item/' + encodeURIComponent('/clone/weapon/yinsuo'));
    await page.waitForFunction(() => document.querySelector('main h2')?.textContent === '银索金铃', null, {timeout: 15000});
    const aliasCodes = await page.evaluate(() => [...document.querySelectorAll('main code')].map((x) => x.textContent)
      .filter((t) => ['yinsuo jinling', 'suo', 'ling', 'yinsuo', 'jinling'].includes(t)));
    check('wiki: every game id alias is shown, not just the first three', new Set(aliasCodes).size === 5, aliasCodes);
    await page.goto(base + 'wiki/?g=zjmud#/item/' + encodeURIComponent('/clone/herb/candle'));
    await page.waitForFunction(() => document.querySelector('main h2')?.textContent === '蜡烛', null, {timeout: 15000});
    check('wiki: that item page renders its price and source clue without a page error', /20两黄金/.test(await page.locator('main').innerText()) && errors.length === 0);
    check('wiki: random output pools become a room-level list of real items',
      (rooms['/d/beijing/liandan_fang']?.rand || []).length === 13 && rooms['/d/beijing/liandan_fang'].rand.every((f) => items[f]) &&
      (rooms['/d/xiangyang/liwu']?.rand || []).length === 10,
      {liandan: rooms['/d/beijing/liandan_fang']?.rand, liwu: rooms['/d/xiangyang/liwu']?.rand});
    await page.goto(base + 'wiki/?g=zjmud#/room/' + encodeURIComponent('/d/beijing/liandan_fang'));
    await page.waitForFunction(() => /炼丹房/.test(document.querySelector('main h2')?.textContent || ''), null, {timeout: 15000});
    const alchemyText = await page.locator('main').innerText();
    check('wiki: the alchemy room page lists what it can randomly produce',
      /这里会随机得到/.test(alchemyText) && /碧泉丹/.test(alchemyText) && /冲脉丹\[极品\]/.test(alchemyText) && /触发条件和概率/.test(alchemyText), alchemyText.slice(-200));
    check('wiki: NPC random gift pools are extracted with __DIR__ entries too',
      (npcs['/d/city/wuguan/npc/dizi3']?.randGives || []).length === 3 && (npcs['/d/shaolin/npc/datie-seng']?.randGives || []).length === 2 &&
      npcs['/d/city/wuguan/npc/dizi3']?.rand === 0,
      {wan: npcs['/d/city/wuguan/npc/dizi3']?.randGives, seng: npcs['/d/shaolin/npc/datie-seng']?.randGives});
    await page.goto(base + 'wiki/?g=zjmud#/npc/' + encodeURIComponent('/d/city/wuguan/npc/dizi3'));
    await page.waitForFunction(() => /万圭/.test(document.querySelector('main h2')?.textContent || ''), null, {timeout: 15000});
    const wanText = await page.locator('main').innerText();
    check('wiki: an NPC page lists what he can hand out randomly', /他会随机给的东西/.test(wanText) && /军服/.test(wanText) && /随机取一件/.test(wanText) && !/名字每次进游戏随机/.test(wanText), wanText.slice(-180));
    const xiaozhao = npcs['/kungfu/class/mingjiao/xiaozhao'], xingzhe = npcs['/kungfu/class/shaolin/xingzhe'];
    check('wiki: NPC random chat keeps every line, not the first eight',
      (xiaozhao?.chat || []).length === 20 && /不识张郎是张郎/.test(xiaozhao.chat[xiaozhao.chat.length - 1] || '') && (xingzhe?.chat || []).length === 11,
      { xiaozhao: (xiaozhao?.chat || []).length, xingzhe: (xingzhe?.chat || []).length });
    check('wiki: story gifts keep item paths so they can be linked',
      (npcs['/d/baituo/npc/laocai']?.story || []).some((s) => (s.gifts || []).includes('/d/baituo/obj/chaidao')) &&
      (npcs['/d/baituo/npc/xiaoqing']?.story || []).some((s) => (s.gifts || []).includes('/d/baituo/obj/shedangao')));
    const danint = items['/clone/vip/dan_int'];
    check('wiki: a story header without a title does not swallow the next #include line',
      danint && (danint.orig || []).every((o) => !/^#include/.test(o[2] || '')), danint?.orig);
    const ren1 = npcs['/d/heimuya/npc/ren1'];
    check('wiki: an NPC title arrow is shown as → instead of the source -->', ren1 && /→圣姑/.test(ren1.title || '') && !/-->/.test(ren1.title || '') && !/-->/.test(ren1.fam?.t || ''), { title: ren1?.title, fam: ren1?.fam?.t });
    await page.goto(base + 'wiki/?g=zjmud#/power?b=999');
    await page.waitForFunction(() => /一共 \d+ 档/.test(document.querySelector('main')?.innerText || ''), null, {timeout: 15000});
    const badBucketText = await page.locator('main').innerText();
    const bandCount = Number((badBucketText.match(/一共 (\d+) 档/) || [])[1]);
    const bandRows = await page.evaluate(() => document.querySelectorAll('main tbody tr').length);
    check('wiki: an out-of-range power bucket falls back to the full table instead of an empty one',
      bandRows === bandCount && !/（0 人）/.test(badBucketText), {bands: bandCount, rows: bandRows});
    await page.goto(base + 'wiki/?g=zjmud#/power');
    await page.waitForFunction(() => /NPC 强弱/.test(document.querySelector('main h2')?.textContent || ''), null, {timeout: 15000});
    const bigBucket = await page.evaluate(() => [...document.querySelectorAll('main tbody tr')]
      .map((r, i) => ({i, n: Number(r.cells[3]?.textContent || 0)})).find((x) => x.n > 200));
    check('wiki: at least one power bucket has more people than the detail table can show', !!bigBucket, bigBucket);
    if (bigBucket) {
      await page.goto(base + 'wiki/?g=zjmud#/power?b=' + bigBucket.i);
      await page.waitForFunction((n) => (document.querySelector('main h3')?.textContent || '').includes('（' + n + ' 人）'), bigBucket.n, {timeout: 15000});
      const bucketRows = await page.evaluate(() => document.querySelectorAll('main table tbody tr').length);
      const bucketText = await page.locator('main h3, main p.muted').allInnerTexts();
      check('wiki: a power bucket with more than 200 people says how many rows were left out',
        bucketRows === 200 && bucketText.some((t) => /另有 \d+ 位没列出/.test(t) && t.includes(String(bigBucket.n - 200))), {rows: bucketRows, people: bigBucket.n});
    }
    await page.goto(base + 'wiki/?g=zjmud#/item/' + encodeURIComponent('/clone/misc/cloth'));
    await page.waitForFunction(() => /谁身上有/.test(document.querySelector('main')?.innerText || ''), null, {timeout: 15000});
    const clothText = await page.locator('main').innerText();
    check('wiki: a garment worn by hundreds of characters says how many more are not shown',
      /另有 \d+ 位身上也有/.test(clothText) && (items['/clone/misc/cloth']?.carried || []).length > 30, (items['/clone/misc/cloth']?.carried || []).length);
    const putao = items['/clone/vip/putao'];
    check('wiki: a gift with fourteen source references keeps all of them, not the first eight',
      (putao?.orig || []).length === 14 && (putao.orig || []).some(([, r]) => r === '/kungfu/class/generate/killed'),
      (putao?.orig || []).length);
    await page.goto(base + 'wiki/?g=zjmud#/item/' + encodeURIComponent('/clone/vip/putao'));
    await page.waitForFunction(() => /从哪来/.test(document.querySelector('main')?.innerText || ''), null, {timeout: 15000});
    const putaoText = await page.locator('main').innerText();
    check('wiki: the references beyond the old eight are visible on the item page',
      /日本鬼子/.test(putaoText) && /王总管/.test(putaoText) && /天竺人/.test(putaoText), putaoText.slice(-260));
    const jiuzhuan = items['/clone/vip/dan_jiuzhuan'];
    check('wiki: a developer note after the story title is not used as the title', (jiuzhuan?.orig || []).every((o) => !/改为/.test(o[2] || '')), jiuzhuan?.orig);
    const taohuaBook = items['/clone/book/taohua'];
    check('wiki: a book description with an ANSI code broken across a newline is cleaned', taohuaBook && !/[\x1b]/.test(taohuaBook.long || '') && /活筋舒血丸、跌打伤愈膏/.test(taohuaBook.long || ''), taohuaBook?.long);
    const roomGiftPaths = Object.values(meta.roomActs || {}).flatMap((list) => list.flatMap((a) => a.give || [])).filter((g) => items[g]);
    check('wiki: room action gifts resolve to item paths too', roomGiftPaths.length > 40, roomGiftPaths.length);
    await page.goto(base + 'wiki/?g=zjmud#/npc/' + encodeURIComponent('/d/shenlong/npc/dizi'));
    await page.waitForFunction(() => /谁的话里提到他/.test(document.querySelector('main')?.innerText || ''), null, {timeout: 15000});
    const diziMention = await page.locator('main').innerText();
    check('wiki: a much-mentioned character page says how many mentions are not shown',
      /谁的话里提到他（34）/.test(diziMention) && /另有 14 位没列出/.test(diziMention), diziMention.match(/谁的话里提到他[^\n]*/)?.[0]);
    const flowerAct = (meta.roomActs['/d/city/xiaohuayuan'] || []).find((a) => a.v === 'jiaoshui');
    check('wiki: a room action that can give seven different flowers keeps all seven',
      (flowerAct?.give || []).length === 7 && flowerAct.give.every((g) => items[g]), flowerAct?.give);
    const ferry = (meta.roomActs['/d/city/npc/jieyin-shi'] || []).find((a) => a.v === 'fly');
    check('wiki: a ferry action lists every destination once, without dropping extras',
      (ferry?.to || []).length === 11 && new Set(ferry.to).size === ferry.to.length, (ferry?.to || []).length);
    await page.goto(base + 'wiki/?g=zjmud#/room/' + encodeURIComponent('/d/changan/prison'));
    await page.waitForFunction(() => /在这儿能做什么/.test(document.querySelector('main')?.innerText || ''), null, {timeout: 15000});
    check('wiki: a room action with several possible lines says how many more there are',
      /另有 3 句/.test(await page.locator('main').innerText()));
    await page.goto(base + 'wiki/?g=zjmud#/room/' + encodeURIComponent('/d/city/xiaohuayuan'));
    await page.waitForFunction(() => /在这儿能做什么/.test(document.querySelector('main')?.innerText || ''), null, {timeout: 15000});
    const flowerLinks = await page.evaluate(() => [...document.querySelectorAll('main table.story a[href^="#/item/"]')].map((a) => decodeURIComponent(a.getAttribute('href').slice('#/item/'.length))));
    check('wiki: the room page links all seven flower outputs',
      flowerAct && flowerAct.give.every((g) => flowerLinks.includes(g)), flowerLinks.slice(0, 10));
    await page.goto(base + 'wiki/?g=zjmud#/npc/' + encodeURIComponent('/d/baituo/npc/laocai'));
    await page.waitForFunction(() => /老[材财]/.test(document.querySelector('main h2')?.textContent || ''), null, {timeout: 15000});
    const giftLink = await page.evaluate(() => [...document.querySelectorAll('main table.story a[href^="#/item/"]')].map((a) => decodeURIComponent(a.getAttribute('href').slice('#/item/'.length))).find((x) => x === '/d/baituo/obj/chaidao'));
    check('wiki: a story gift renders as a working item link', giftLink === '/d/baituo/obj/chaidao', giftLink);
    check('wiki: items created while answering an ask topic are recorded on that topic',
      (npcs['/d/baituo/npc/laocai']?.qa || []).some((e) => e.k === '柴刀' && (e.items || []).includes('/d/baituo/obj/chaidao')) &&
      (npcs['/d/city/wuguan/npc/dizi6']?.qa || []).some((e) => (e.items || []).length >= 6));
    await page.goto(base + 'wiki/?g=zjmud#/npc/' + encodeURIComponent('/d/city/wuguan/npc/dizi6'));
    await page.waitForFunction(() => /吴坎/.test(document.querySelector('main h2')?.textContent || ''), null, {timeout: 15000});
    const diziText = await page.locator('main').innerText();
    check('wiki: the ask table links the items a topic hands over', /问完会给／生成/.test(diziText) && /锄头/.test(diziText) && /柴刀/.test(diziText), diziText.slice(-200));
    await page.goto(base + 'wiki/?g=zjmud#/npc/' + encodeURIComponent('/d/beijing/npc/haigonggong'));
    await page.waitForFunction(() => /问话模拟/.test(document.querySelector('main')?.innerText || ''), null, {timeout: 15000});
    const zigongText = await page.locator('main').innerText();
    const zigong = (npcs['/d/beijing/npc/haigonggong']?.qa || []).find((e) => e.k === '自宫');
    check('wiki: every possible answer is kept, including the one that actually succeeds',
      (zigong?.ans || []).length === 5 && (zigongText.match(/或「/g) || []).length === 4 && /自宫？这位公子相貌堂堂/.test(zigongText),
      {answers: (zigong?.ans || []).length, alternatives: (zigongText.match(/或「/g) || []).length});
    check('wiki: a long list of ask answers does not widen the phone page',
      await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth <= 1));
    await page.goto(base + 'wiki/?g=zjmud#/npc/' + encodeURIComponent('/kungfu/class/hu/hufei'));
    await page.waitForFunction(() => /问话模拟/.test(document.querySelector('main')?.innerText || ''), null, {timeout: 15000});
    const daopuText = await page.locator('main').innerText();
    const daopu = (npcs['/kungfu/class/hu/hufei']?.qa || []).find((e) => e.k === '刀谱总诀');
    check('wiki: ask conditions beyond the first four are not dropped',
      (daopu?.cond || []).length === 5 && /胡家刀法 40 级以上/.test(daopuText), {conditions: (daopu?.cond || []).length});
    await page.goto(base + 'wiki/?g=zjmud#/plan/' + encodeURIComponent('/d/baituo/obj/chaidao'));
    await page.waitForFunction(() => /任务规划/.test(document.querySelector('main')?.innerText || '') && /老材/.test(document.querySelector('main')?.innerText || ''), null, {timeout: 15000});
    const planDup = await page.evaluate(() => (document.querySelector('main').innerText.match(/问老材「柴刀」/g) || []).length);
    check('wiki: the same ask step is not repeated in the plan', planDup === 1, planDup);
    const giveStories = Object.values(npcs).flatMap((n) => n.story || []).filter((st) => st.kind === 'give' && st.ob);
    check('wiki: a hand-over step names the item the NPC actually asks for',
      giveStories.length >= 6 && giveStories.every((st) => items[st.ob]) &&
      giveStories.some((st) => st.ob === '/d/baituo/obj/shoe'), giveStories.map((st) => st.ob));
    await page.goto(base + 'wiki/?g=zjmud#/line/' + encodeURIComponent('/d/baituo/npc/jinhua'));
    await page.waitForFunction(() => /一条线走下来/.test(document.querySelector('main')?.innerText || ''), null, {timeout: 15000});
    const lineText = await page.locator('main').innerText();
    check('wiki: the storyline separates what to hand over from what is given back',
      /给他 绣花鞋/.test(lineText) && /给你：黄金/.test(lineText) && !/给他 花瓣/.test(lineText), lineText.slice(0, 220));
    await page.goto(base + 'wiki/?g=zjmud#/npc/' + encodeURIComponent('/d/baituo/npc/jinhua'));
    await page.waitForFunction(() => /金花/.test(document.querySelector('main h2')?.textContent || ''), null, {timeout: 15000});
    const jinhuaText = await page.locator('main').innerText();
    check('wiki: the NPC story table also says what he collects', /收绣花鞋/.test(jinhuaText) && /给黄金/.test(jinhuaText), jinhuaText.slice(0, 200));
    await page.goto(base + 'wiki/?g=zjmud#/plan/' + encodeURIComponent('/clone/money/gold'));
    await page.waitForFunction(() => /任务规划/.test(document.querySelector('main')?.innerText || '') && /金花/.test(document.querySelector('main')?.innerText || ''), null, {timeout: 15000});
    const goldText = await page.locator('main').innerText();
    check('wiki: the plan source list repeats each kind only once', /身上有、装在别的东西里/.test(goldText) && !/身上有、身上有/.test(goldText), goldText.slice(0, 200));
    await page.goto(base + 'wiki/?g=zjmud#/line/' + encodeURIComponent('/d/baituo/npc/laocai'));
    await page.waitForFunction(() => /一条线走下来/.test(document.querySelector('main')?.innerText || ''), null, {timeout: 15000});
    check('wiki: the storyline shows an item the ask topic hands over', /给：柴刀/.test(await page.locator('main').innerText()));
    await page.goto(base + 'wiki/?g=zjmud#/ask/' + encodeURIComponent('锄头'));
    await page.waitForFunction(() => /任务向导/.test(document.querySelector('main')?.innerText || '') && /吴坎/.test(document.querySelector('main')?.innerText || ''), null, {timeout: 15000});
    const askText = await page.locator('main').innerText();
    check('wiki: search by an item name finds the ask topic that gives it', /工具/.test(askText) && /得到：锄头/.test(askText), askText.slice(0, 220));
    await page.goto(base + 'wiki/?g=zjmud#/ask/' + encodeURIComponent('绣花鞋'));
    await page.waitForFunction(() => /任务向导/.test(document.querySelector('main')?.innerText || '') && /金花/.test(document.querySelector('main')?.innerText || ''), null, {timeout: 15000});
    check('wiki: a hand-over story is labelled with the item name, not its file name', /交 绣花鞋/.test(await page.locator('main').innerText()));
    const roomRefs = new Set(Object.values(rooms).flatMap((r) => r.n || []));
    const unresolvedRoomRefs = [...roomRefs].filter((f) => !npcs[f] && !items[f]);
    check('wiki: characters outside npc/ directories (gang halls, horses, escorts) are extracted',
      npcs['/d/hangzhou/honghua/an']?.name === '安健刚' && npcs['/clone/horse/ziliuma']?.name === '青云马' &&
      npcs['/d/fuzhou/hubiao/linzhennan'] && unresolvedRoomRefs.length <= 3, unresolvedRoomRefs);
    await page.goto(base + 'wiki/?g=zjmud#/room/' + encodeURIComponent('/d/hangzhou/liuhe1'));
    await page.waitForFunction(() => /六和塔/.test(document.querySelector('main h2')?.textContent || ''), null, {timeout: 15000});
    check('wiki: a room can link the gang members standing in it', /安健刚/.test(await page.locator('main').innerText()) && errors.length === 0);
    check('wiki: a carried mount is linked as a character, not called a missing item',
      (npcs['/d/hangzhou/honghua/huo']?.invNpc || []).includes('/d/hangzhou/honghua/obj/horse') && npcs['/d/hangzhou/honghua/huo'].invMissing === 0);
    await page.goto(base + 'wiki/?g=zjmud#/npc/' + encodeURIComponent('/d/hangzhou/honghua/huo'));
    await page.waitForFunction(() => /霍青桐/.test(document.querySelector('main h2')?.textContent || ''), null, {timeout: 15000});
    check('wiki: the NPC page shows the mount he brings along', /随身还带着/.test(await page.locator('main').innerText()) && /青骢马/.test(await page.locator('main').innerText()));
    check('wiki: a weapon stored beside its NPC source (not under obj/) is extracted and carried',
      items['/kungfu/class/gaibang/yuzhu_zhang']?.name === '玉竹杖' &&
      (npcs['/kungfu/class/gaibang/hong']?.inv || []).includes('/kungfu/class/gaibang/yuzhu_zhang') &&
      Object.values(npcs).every((n) => !n.invMissing));
    const girl = '/kungfu/class/generate/girl';
    const girlCloths = Array.from({length: 8}, (_, k) => '/clone/cloth/female' + (k + 1) + '-cloth');
    check('wiki: a random carry branch (random(8)) lists every possible cloth instead of whichever instance one dump sampled',
      girlCloths.every((id) => items[id] && (items[id].carried || []).includes(girl)), {carried: girlCloths.map((id) => (items[id]?.carried || []).length)});
    check('wiki: a carry branch chosen by a variable and an inherited base class are both expanded statically',
      (items['/d/changan/npc/obj/changbian']?.carried || []).includes('/d/changan/npc/fujiang') &&
      (items['/d/xueshan/obj/yinlun']?.carried || []).includes('/kungfu/class/generate/chinese') &&
      (items['/clone/money/silver']?.carried || []).includes('/d/huanggon/npc/shiwei'), {
        changbian: items['/d/changan/npc/obj/changbian']?.carried, yinlun: items['/d/xueshan/obj/yinlun']?.carried});
    await page.goto(base + 'wiki/?g=zjmud#/item/' + encodeURIComponent('/clone/cloth/female5-cloth'));
    await page.waitForFunction(() => /粉红绫罗裙|长裙|夹袄|小袖|小袂|夹衫/.test(document.querySelector('main h2')?.textContent || ''), null, {timeout: 15000});
    const girlCarry = await sectionAt('谁身上有');
    check('wiki: the item page shows the random-branch carrier instead of dropping the source', girlCarry && girlCarry.text.includes(npcs[girl].name), girlCarry && girlCarry.text.slice(0, 160));
    await page.goto(base + 'wiki/?g=zjmud#/plan/' + encodeURIComponent('碧泉丹'));
    await page.waitForFunction(() => /炼丹房/.test(document.querySelector('main')?.innerText || ''), null, {timeout: 15000});
    const danPlan = await page.locator('main').innerText();
    check('wiki: the plan treats a random room pool as a source, not as unknown', /随机产出/.test(danPlan) && /碰运气/.test(danPlan) && !/获取方式待查/.test(danPlan), danPlan.slice(0, 240));
    await page.goto(base + 'wiki/?g=zjmud#/make');
    await page.waitForFunction(() => /不按药方/.test(document.querySelector('main')?.innerText || ''), null, {timeout: 15000});
    const makeText = await page.locator('main').innerText();
    check('wiki: the recipe page points to rooms that hand out medicine at random', /炼丹房/.test(makeText) && /里屋/.test(makeText) && /冲脉丹\[极品\]/.test(makeText), makeText.slice(0, 200));
    const qi = npcs['/d/city/npc/qi'];
    check('wiki: shops whose price table is a mapping are extracted with asking prices',
      qi && qi.sell.length === 4 && qi.sellPrice['/clone/medicine/baoming'] === 3000000 && (items['/clone/medicine/baoming']?.sold || []).includes('/d/city/npc/qi'),
      {sell: qi?.sell, price: qi?.sellPrice});
    check('wiki: a one-item mapping shop is not lost', (npcs['/d/city/npc/huanong']?.sell || []).includes('/d/city/npc/obj/zhongzhi'));
    await page.goto(base + 'wiki/?g=zjmud#/npc/' + encodeURIComponent('/d/city/npc/qi'));
    await page.waitForFunction(() => /戚长发/.test(document.querySelector('main h2')?.textContent || ''), null, {timeout: 15000});
    const qiText = await page.locator('main').innerText();
    check('wiki: the shop page shows the vendor asking price, not the item base value',
      /天王保命丹/.test(qiText) && /300两黄金/.test(qiText) && !/10两黄金/.test(qiText), qiText.slice(-160));
    await page.goto(base + 'wiki/?g=zjmud#/plan/' + encodeURIComponent('天王保命丹'));
    await page.waitForFunction(() => /任务规划/.test(document.querySelector('main')?.innerText || '') && /戚长发/.test(document.querySelector('main')?.innerText || ''), null, {timeout: 15000});
    const planPrice = await page.locator('main').innerText();
    check('wiki: the buy step in a plan states the vendor asking price', /标价 300两黄金/.test(planPrice) && /底价 10两黄金/.test(planPrice), planPrice.slice(0, 220));
    await page.goto(base + 'wiki/?g=zjmud#/npc/' + encodeURIComponent('/d/city/npc/lanlan'));
    await page.waitForFunction(() => /兰兰/.test(document.querySelector('main h2')?.textContent || ''), null, {timeout: 15000});
    const lanText = await page.locator('main').innerText();
    check('wiki: a cloth shop lists garment names and links, not file names',
      /琼花皎月裳/.test(lanText) && !/moon-dress/.test(lanText), lanText.slice(0, 120));
    await page.goto(base + 'wiki/?g=zjmud#/item/' + encodeURIComponent('/d/city/npc/cloth/moon-dress'));
    await page.waitForFunction(() => /琼花皎月裳/.test(document.querySelector('main h2')?.textContent || ''), null, {timeout: 15000});
    const dressText = await page.locator('main').innerText();
    check('wiki: an extracted garment page names the shop that sells it', /谁在卖/.test(dressText) && /兰兰/.test(dressText), dressText.slice(-140));
    await page.goto(base + 'wiki/?g=zjmud#/search/' + encodeURIComponent('琼花皎月裳'));
    await page.waitForSelector('main a.row', {timeout: 15000});
    const dupSearch = await page.locator('main').innerText();
    check('wiki: duplicate item names in search are told apart by their seller', /兰兰 卖/.test(dupSearch) && /同名 2 件/.test(dupSearch), dupSearch.slice(0, 200));
    await page.goto(base + 'wiki/?g=zjmud#/items?f=' + encodeURIComponent('防具'));
    await page.waitForFunction(() => /筛出 \d+ 件/.test(document.querySelector('main')?.innerText || ''), null, {timeout: 15000});
    check('wiki: armor that also carries weapon_prop is listed as armor, not as a weapon',
      /真武法袍/.test(await page.locator('main').innerText()));
    await page.goto(base + 'wiki/?g=zjmud#/item/' + encodeURIComponent('/clone/suit/wudang/zhenwu_arrmor'));
    await page.waitForFunction(() => /真武法袍/.test(document.querySelector('main h2')?.textContent || ''), null, {timeout: 15000});
    const armorText = await page.locator('main').innerText();
    check('wiki: the same dodge penalty in both prop fields is shown once',
      /^防具/.test(armorText.split('\n')[1] || '') && (armorText.match(/基本轻功 -1/g) || []).length === 1, armorText.slice(0, 160));
    await page.goto(base + 'wiki/?g=zjmud#/item/' + encodeURIComponent('/d/changan/npc/obj/sengpao'));
    await page.waitForFunction(() => /僧袍/.test(document.querySelector('main h2')?.textContent || ''), null, {timeout: 15000});
    check('wiki: different values in the two prop fields are labelled by source', /兵器项 -1 \/ 防具项 \+3/.test(await page.locator('main').innerText()));
    await page.goto(base + 'wiki/?g=zjmud#/item/' + encodeURIComponent('/clone/book/ling1'));
    await page.waitForFunction(() => /圣火令/.test(document.querySelector('main h2')?.textContent || ''), null, {timeout: 15000});
    const lingText = await page.locator('main').innerText();
    check('wiki: a weapon that also teaches a skill is typed as a weapon and keeps its book section',
      /^武器 · 秘籍/.test(lingText.split('\n')[1] || '') && /^秘籍$/m.test(lingText), lingText.slice(0, 160));
    await page.goto(base + 'wiki/?g=zjmud#/items?f=' + encodeURIComponent('秘籍'));
    await page.waitForFunction(() => /筛出 \d+ 件/.test(document.querySelector('main')?.innerText || ''), null, {timeout: 15000});
    check('wiki: the book filter still counts a skill book that is also a weapon',
      new RegExp('筛出 ' + bookN + ' 件').test(await page.locator('main').innerText()), {expected: bookN});
    await page.goto(base + 'wiki/?g=zjmud#/items?f=' + encodeURIComponent('武器'));
    await page.waitForFunction(() => /筛出 \d+ 件/.test(document.querySelector('main')?.innerText || ''), null, {timeout: 15000});
    check('wiki: a skill book with real damage is counted among weapons',
      new RegExp('筛出 ' + weaponN + ' 件').test(await page.locator('main').innerText()), {expected: weaponN});
    await page.goto(base + 'wiki/?g=zjmud#/items?f=quest');
    await page.waitForFunction(() => /筛出 \d+ 件/.test(document.querySelector('main')?.innerText || '') && /建设令牌/.test(document.querySelector('main')?.innerText || ''), null, {timeout: 15000});
    const questItemList = await page.locator('main').innerText();
    check('wiki: the item list has a working 师门奖励 filter with tier labels',
      new RegExp('筛出 ' + questN + ' 件').test(questItemList) && /建设令牌/.test(questItemList) && /九转金丹/.test(questItemList) && /师门稀有/.test(questItemList), questItemList.slice(0, 260));
    await page.goto(base + 'wiki/?g=zjmud#/npc/' + encodeURIComponent('/kungfu/class/hu/hufei'));
    await page.waitForFunction(() => /胡斐/.test(document.querySelector('main h2')?.textContent || ''), null, {timeout: 15000});
    const hufeiText = await page.locator('main').innerText();
    check('wiki: a rejection gate is written as the real requirement, not its opposite',
      /神 0 以上/.test(hufeiText) && !/神 高于 0/.test(hufeiText), hufeiText.slice(0, 220));
    await page.goto(base + 'wiki/?g=zjmud#/npc/' + encodeURIComponent('/kungfu/class/shenlong/hong'));
    await page.waitForFunction(() => /洪安通/.test(document.querySelector('main h2')?.textContent || ''), null, {timeout: 15000});
    const hongText = await page.locator('main').innerText();
    check('wiki: an evil-only gate keeps its direction instead of flipping to 高于',
      /神 不高于 -50,000（恶人方向）/.test(hongText) && !/神 高于 -50,000/.test(hongText), hongText.slice(0, 220));
    await page.goto(base + 'wiki/?g=zjmud#/plan/' + encodeURIComponent('胡家刀谱'));
    await page.waitForFunction(() => /任务规划/.test(document.querySelector('main')?.innerText || '') && /胡家刀谱/.test(document.querySelector('main')?.innerText || ''), null, {timeout: 15000});
    const hufeiPlan = await page.locator('main').innerText();
    check('wiki: an ask that hands over the item replaces the generic NPC source step',
      (hufeiPlan.match(/问胡斐「胡家刀谱」/g) || []).length === 1 && !/NPC 给/.test(hufeiPlan), hufeiPlan.slice(0, 260));
    await page.goto(base + 'wiki/?g=zjmud#/plan/' + encodeURIComponent('军服'));
    await page.waitForFunction(() => /任务规划/.test(document.querySelector('main')?.innerText || '') && /军服/.test(document.querySelector('main')?.innerText || ''), null, {timeout: 15000});
    const junfuPlan = await page.locator('main').innerText();
    check('wiki: a plan keeps a slot for a random NPC source among many carriers', /随机给/.test(junfuPlan) && /万圭：随机给/.test(junfuPlan) && !/万圭：NPC 给/.test(junfuPlan), junfuPlan.slice(0, 300));
    await page.goto(base + 'wiki/?g=zjmud#/item/' + encodeURIComponent('/d/city/wuguan/npc/obj/junfu'));
    await page.waitForFunction(() => /军服/.test(document.querySelector('main h2')?.textContent || ''), null, {timeout: 15000});
    const junfuItem = await page.locator('main').innerText();
    check('wiki: an item page names the NPC who can give it randomly', /谁会随机给/.test(junfuItem) && /万圭/.test(junfuItem), junfuItem.slice(-260));
    await page.goto(base + 'wiki/?g=zjmud#/item/' + encodeURIComponent('/d/beijing/npc/dan/danC_4'));
    await page.waitForFunction(() => /碧泉丹/.test(document.querySelector('main h2')?.textContent || ''), null, {timeout: 15000});
    const randItem = await page.locator('main').innerText();
    check('wiki: an item page names rooms that can produce it randomly', /哪里会随机产出/.test(randItem) && /炼丹房/.test(randItem), randItem.slice(-260));
    await page.goto(base + 'wiki/?g=zjmud#/plan/' + encodeURIComponent('玛瑙'));
    await page.waitForFunction(() => /任务规划/.test(document.querySelector('main')?.innerText || '') && /玛瑙/.test(document.querySelector('main')?.innerText || ''), null, {timeout: 15000});
    const agatePlan = await page.locator('main').innerText();
    check('wiki: a random giver without a fixed room stays in the plan', /孙悟空/.test(agatePlan) && /随机给/.test(agatePlan), agatePlan.slice(0, 320));
    await page.goto(base + 'wiki/?g=zjmud#/plan/' + encodeURIComponent('信纸'));
    await page.waitForFunction(() => /任务规划/.test(document.querySelector('main')?.innerText || '') && /信纸/.test(document.querySelector('main')?.innerText || ''), null, {timeout: 15000});
    const paperPlan = await page.locator('main').innerText();
    check('wiki: a room action is shown on the plan with its command', /房间机关/.test(paperPlan) && /goto \/d\/huashan\/buwei2/.test(paperPlan) && !/房间线索/.test(paperPlan), paperPlan.slice(0, 300));
    await page.goto(base + 'wiki/?g=zjmud#/item/' + encodeURIComponent('/d/heimuya/npc/obj/letter'));
    await page.waitForFunction(() => /^信$/.test(document.querySelector('main h2')?.textContent?.trim() || ''), null, {timeout: 15000});
    const letterText = await page.locator('main').innerText();
    check('wiki: an item page names the ask topic that creates it even when the wording differs',
      /问话／剧情会给/.test(letterText) && /问「令狐冲」/.test(letterText) && /任盈盈/.test(letterText), letterText.slice(0, 260));
    await page.goto(base + 'wiki/?g=zjmud#/skill/huashan-sword');
    await page.waitForFunction(() => /华山剑法/.test(document.querySelector('main h2')?.textContent || ''), null, {timeout: 15000});
    check('wiki: the skill page links to the step-by-step learning plan',
      await page.locator('main a[href^="#/plan/"]').count() > 0);
    await page.goto(base + 'wiki/?g=zjmud#/skill/baihua-quan');
    await page.waitForFunction(() => /百花错拳/.test(document.querySelector('main h2')?.textContent || ''), null, {timeout: 15000});
    const questSkillText = await page.locator('main').innerText();
    check('wiki: a skill only obtainable through the rare 师门 transfer says so',
      /0.01%/.test(questSkillText) && /50 级/.test(questSkillText) && /师门任务/.test(questSkillText), questSkillText.slice(0, 220));
    await page.goto(base + 'wiki/?g=zjmud#/plan/' + encodeURIComponent('百花错拳'));
    await page.waitForFunction(() => /任务规划/.test(document.querySelector('main')?.innerText || '') && /百花错拳/.test(document.querySelector('main')?.innerText || ''), null, {timeout: 15000});
    const questSkillPlan = await page.locator('main').innerText();
    check('wiki: the plan for a rare 师门-transferred skill does not dead-end at 没秘籍',
      /万分之一传功/.test(questSkillPlan) && !/没人教、也没秘籍/.test(questSkillPlan), questSkillPlan.slice(0, 220));
    await page.goto(base + 'wiki/?g=zjmud#/skills?f=noteach');
    await page.waitForFunction(() => /筛出 \d+ 门/.test(document.querySelector('main')?.innerText || ''), null, {timeout: 15000});
    const noteachList = await page.locator('main').innerText();
    check('wiki: the no-teaching skill list marks the rare 师门 transfer source',
      /百花错拳/.test(noteachList) && /师门极小概率传功/.test(noteachList), noteachList.slice(0, 220));
    await page.goto(base + 'wiki/?g=zjmud#/item/' + encodeURIComponent('/clone/vip/baoshi/cagate'));
    await page.waitForFunction(() => /玛瑙残片/.test(document.querySelector('main h2')?.textContent || ''), null, {timeout: 15000});
    const cagateText = await page.locator('main').innerText();
    check('wiki: a 师门 reward points at the 50-round pool, not at a bare daemon file',
      /师门任务奖励池/.test(cagateText), cagateText.slice(-220));
    check('wiki: the item page links to the step-by-step plan',
      await page.locator('main a[href^="#/plan/"]').count() > 0);
    await page.goto(base + 'wiki/?g=zjmud#/item/' + encodeURIComponent('/clone/vip/dan_jiuzhuan'));
    await page.waitForFunction(() => /九转金丹/.test(document.querySelector('main h2')?.textContent || ''), null, {timeout: 15000});
    const rareItemText = await page.locator('main').innerText();
    check('wiki: a rare 师门 reward says which tier it comes from on its item page',
      /稀有档/.test(rareItemText) && /3%/.test(rareItemText), rareItemText.slice(-220));
    await page.goto(base + 'wiki/?g=zjmud#/plan/' + encodeURIComponent('蛋黄月饼'));
    await page.waitForFunction(() => /任务规划/.test(document.querySelector('main')?.innerText || '') && /蛋黄月饼/.test(document.querySelector('main')?.innerText || ''), null, {timeout: 15000});
    const giftPlan = await page.locator('main').innerText();
    check('wiki: a holiday gift item gets its festival date in the plan',
      /中秋节/.test(giftPlan) && /10 月 4–8 日/.test(giftPlan) && /活动发放/.test(giftPlan), giftPlan.slice(0, 260));
    await page.goto(base + 'wiki/?g=zjmud#/item/' + encodeURIComponent('/clone/shizhe/yuebing1'));
    await page.waitForFunction(() => /蛋黄月饼/.test(document.querySelector('main h2')?.textContent || ''), null, {timeout: 15000});
    const moonText = await page.locator('main').innerText();
    check('wiki: a festival gift item page states the festival and dates', /活动发放/.test(moonText) && /中秋节/.test(moonText) && /10 月 4–8 日/.test(moonText), moonText.slice(0, 260));
    await page.goto(base + 'wiki/?g=zjmud#/plan/' + encodeURIComponent('论语'));
    await page.waitForFunction(() => /任务规划/.test(document.querySelector('main')?.innerText || '') && /高级宝箱/.test(document.querySelector('main')?.innerText || ''), null, {timeout: 15000});
    const boxPlan = await page.locator('main').innerText();
    check('wiki: a box-only item names and links the box instead of showing a raw path',
      /高级宝箱/.test(boxPlan) && /宝箱里开/.test(boxPlan) && !/box_gaoji/.test(boxPlan), boxPlan.slice(0, 260));
    await page.goto(base + 'wiki/?g=zjmud#/plan/' + encodeURIComponent('羊皮'));
    await page.waitForFunction(() => /任务规划/.test(document.querySelector('main')?.innerText || '') && /石室/.test(document.querySelector('main')?.innerText || ''), null, {timeout: 15000});
    await page.waitForSelector('main .pstep', {timeout: 15000});
    const roomPlan = await page.locator('main').innerText();
    check('wiki: a room-only item gets a goto step instead of a dead end',
      /石室/.test(roomPlan) && /房间线索/.test(roomPlan) && /goto \/d\/mingjiao\/mishi/.test(roomPlan), roomPlan.slice(0, 260));
    await page.goto(base + 'wiki/?g=zjmud#/plan/' + encodeURIComponent('「九阳真经」'));
    await page.waitForFunction(() => /任务规划/.test(document.querySelector('main')?.innerText || '') && /情节页/.test(document.querySelector('main')?.innerText || ''), null, {timeout: 15000});
    const storyPlan = await page.locator('main').innerText();
    check('wiki: a story-only item points at the story page instead of a dead end',
      /情节页/.test(storyPlan) && /奇遇/.test(storyPlan), storyPlan.slice(0, 260));
    await page.goto(base + 'wiki/?g=zjmud#/plan/' + encodeURIComponent('金砂'));
    await page.waitForFunction(() => /任务规划/.test(document.querySelector('main')?.innerText || '') && /副本页/.test(document.querySelector('main')?.innerText || ''), null, {timeout: 15000});
    const fubenPlan = await page.locator('main').innerText();
    check('wiki: a fuben-only item points at the fuben page instead of a raw path',
      /副本页/.test(fubenPlan) && /副本掉落/.test(fubenPlan), fubenPlan.slice(0, 260));
    await page.goto(base + 'wiki/?g=zjmud#/plan/' + encodeURIComponent('玛瑙'));
    await page.waitForFunction(() => /任务规划/.test(document.querySelector('main')?.innerText || '') && /玛瑙残片/.test(document.querySelector('main')?.innerText || ''), null, {timeout: 15000});
    const itemPlan = await page.locator('main').innerText();
    check('wiki: an item made from another item links the container instead of a dead end',
      /玛瑙残片/.test(itemPlan) && /别的物品里出/.test(itemPlan) && !/获取方式待查/.test(itemPlan), itemPlan.slice(0, 260));
    await page.goto(base + 'wiki/?g=zjmud#/plan/' + encodeURIComponent('幻兽之哨'));
    await page.waitForFunction(() => /任务规划/.test(document.querySelector('main')?.innerText || '') && /商人/.test(document.querySelector('main')?.innerText || ''), null, {timeout: 15000});
    const sysPlan = await page.locator('main').innerText();
    check('wiki: a system-NPC-only item names the NPC and location instead of a dead end',
      (/NPC 给/.test(sysPlan) || /问话／剧情给/.test(sysPlan)) && /商人/.test(sysPlan) && /市集/.test(sysPlan) && !/获取方式待查/.test(sysPlan), sysPlan.slice(0, 260));
    await page.goto(base + 'wiki/?g=zjmud#/plan/' + encodeURIComponent('建设令牌'));
    await page.waitForFunction(() => /任务规划/.test(document.querySelector('main')?.innerText || '') && /建设令牌/.test(document.querySelector('main')?.innerText || ''), null, {timeout: 15000});
    const questPlan = await page.locator('main').innerText();
    check('wiki: the plan for a 师门 reward tells you to run the task instead of taking it from questd',
      /师门任务/.test(questPlan) && /50 轮/.test(questPlan) && !/从questd里拿/.test(questPlan), questPlan.slice(0, 260));
    await page.goto(base + 'wiki/?g=zjmud#/plan/' + encodeURIComponent('玛瑙残片'));
    await page.waitForFunction(() => /任务规划/.test(document.querySelector('main')?.innerText || '') && /玛瑙残片/.test(document.querySelector('main')?.innerText || ''), null, {timeout: 15000});
    const dupPlan = await page.locator('main').innerText();
    check('wiki: duplicate item files contribute their sources to one plan',
      /3 个同名文件/.test(dupPlan) && /师门任务/.test(dupPlan) && /倒下会掉/.test(dupPlan) && !/获取方式待查|从undefined里拿/.test(dupPlan), dupPlan.slice(0, 300));
    await page.goto(base + 'wiki/?g=zjmud#/quest');
    await page.waitForFunction(() => /师门任务第 50 轮可能给什么/.test(document.querySelector('main')?.innerText || ''), null, {timeout: 15000});
    const questPageText = await page.locator('main').innerText();
    check('wiki: the quest page lists the actual 师门 reward pool and its odds',
      /常见档（约 97%）/.test(questPageText) && /稀有档（约 3%）/.test(questPageText) && /建设令牌/.test(questPageText) && /九转金丹/.test(questPageText), questPageText.slice(0, 300));
    check('wiki: the quest page lists the rare 师门 skill-transfer pool',
      /师门任务极小概率传功/.test(questPageText) && /百花错拳/.test(questPageText) && /0.01%/.test(questPageText), questPageText.slice(0, 300));
    const questLead = ((meta.quests && meta.quests.families) || []).map((f) => [f, npcs[String(f.file || '').replace(/\.c$/, '')]]).find(([, n]) => n && (n.at || [])[0]);
    if (questLead) {
      const [qf, qn] = questLead, qRoom = qn.at[0];
      const qHrefs = await page.evaluate(() => [...document.querySelectorAll('main a[href^="#/room/"]')].map((a) => a.getAttribute('href')));
      check('wiki: the quest page resolves each family leader to their NPC page and room instead of showing the .c filename',
        questPageText.includes(qn.name) && !questPageText.includes(qf.file) && qHrefs.some((h) => h.includes(qRoom.split('/').pop())), {fam: qf.fam, name: qn.name, room: qRoom});
    }
    await page.goto(base + 'wiki/?g=zjmud#/story');
    await page.waitForFunction(() => /房间里的机关/.test(document.querySelector('main')?.innerText || ''), null, {timeout: 15000});
    check('wiki: unresolved story/room-action item names are labelled as source names instead of looking like item links',
      /源码名 /.test(await page.locator('main').innerText()));
    await page.goto(base + 'wiki/?g=zjmud#/search/' + encodeURIComponent('传功'));
    await page.waitForSelector('main a.row', {timeout: 15000});
    const searchQuestSkill = await page.locator('main').innerText();
    check('wiki: searching 传功 finds the rare 师门 skill pool',
      /传功/.test(searchQuestSkill) && /百花错拳/.test(searchQuestSkill), searchQuestSkill.slice(0, 220));
    await page.goto(base + 'wiki/?g=zjmud#/search/' + encodeURIComponent('稀有'));
    await page.waitForSelector('main a.row', {timeout: 15000});
    const searchRare = await page.locator('main').innerText();
    check('wiki: searching 稀有 finds the rare 师门 reward items',
      /九转金丹/.test(searchRare) && /变性丹/.test(searchRare) && /师门稀有/.test(searchRare), searchRare.slice(0, 220));
    await page.goto(base + 'wiki/?g=zjmud#/search/' + encodeURIComponent('师门 稀有'));
    await page.waitForFunction(() => /条|没有找到/.test(document.querySelector('main')?.innerText || ''), null, {timeout: 15000});
    const searchMulti = await page.locator('main').innerText();
    check('wiki: a two-word search requires both words instead of the exact phrase',
      !/没有找到/.test(searchMulti) && /师门稀有/.test(searchMulti), searchMulti.slice(0, 220));
    await page.goto(base + 'wiki/?g=zjmud#/search/' + encodeURIComponent('打坐 屠龙刀'));
    await page.waitForSelector('main a.row', {timeout: 15000});
    const searchLoose = await page.locator('main').innerText();
    check('wiki: a two-word search falls back to any-word results with a clear note',
      /按其中任一词列出/.test(searchLoose) && /屠龙刀/.test(searchLoose), searchLoose.slice(0, 220));
    await page.goto(base + 'wiki/?g=zjmud#/search/' + encodeURIComponent('叫船'));
    await page.waitForSelector('main a.row', {timeout: 15000});
    const searchBoard = await page.locator('main').innerText();
    check('wiki: searching a board command finds the room and labels it as a board', /码头/.test(searchBoard) && /牌子/.test(searchBoard) && /房间/.test(searchBoard), searchBoard.slice(0, 240));
    await page.goto(base + 'wiki/?g=zjmud#/ask/' + encodeURIComponent('胡斐 刀谱'));
    await page.waitForFunction(() => /找到 \d+ 条相关线索/.test(document.querySelector('main')?.innerText || ''), null, {timeout: 15000});
    const askMulti = await page.locator('main').innerText();
    check('wiki: the ask guide matches two words at once', /胡家刀谱/.test(askMulti) && !/没有同时包含/.test(askMulti), askMulti.slice(0, 240));
    await page.goto(base + 'wiki/?g=zjmud#/ask/' + encodeURIComponent('少林 剑法'));
    await page.waitForSelector('main tbody tr', {timeout: 15000});
    const askRank = await page.locator('main tbody tr').first().innerText();
    const askAll = await page.locator('main').innerText();
    check('wiki: the ask guide matches a sect name together with the topic word', /少林/.test(askRank) && /找到 \d+ 条相关线索/.test(askAll), askRank.slice(0, 140));
    await page.goto(base + 'wiki/?g=zjmud#/plan/' + encodeURIComponent('宝石刀'));
    await page.waitForFunction(() => /任务规划/.test(document.querySelector('main')?.innerText || '') && /宝石刀/.test(document.querySelector('main')?.innerText || ''), null, {timeout: 15000});
    const targetPlan = await page.locator('main').innerText();
    check('wiki: a quest target is shown as generated in a random room, not as a quest reward',
      /任务生成/.test(targetPlan) && /探索任务/.test(targetPlan) && /守护进程/.test(targetPlan) && !/任务奖励|从explore里拿/.test(targetPlan), targetPlan.slice(0, 260));
    await page.goto(base + 'wiki/?g=zjmud#/npc/' + encodeURIComponent('/d/city/npc/huoji2'));
    await page.waitForFunction(() => /药铺伙计/.test(document.querySelector('main h2')?.textContent || ''), null, {timeout: 15000});
    const huojiText = await page.locator('main').innerText();
    check('wiki: a vendor whose goods files are gone explains it instead of listing dead items',
      /物品文件已经找不到/.test(huojiText) && !/jinchuang/.test(huojiText), huojiText.slice(-160));
    await page.goto(base + 'wiki/?g=zjmud#/items?f=nosrc');
    await page.waitForFunction(() => document.querySelector('main .chips a.on')?.textContent === '无直接来源', null, {timeout: 12000});
    const nosrcShown = Number((await page.locator('main').innerText()).match(/筛出 (\d+) 件/)?.[1]);
    check('wiki: items sold in the yuanbao shop are not counted as unknown source', nosrcShown === noDirect, {shown: nosrcShown, expected: noDirect});
    check('wiki: an item an ask actually creates counts as a known source', items['/d/city/wuguan/npc/obj/chutou']?.askGive === 1 && related(items['/d/city/wuguan/npc/obj/chutou'], '/d/city/wuguan/npc/obj/chutou'));
    check('wiki: random room and NPC pools count as known sources', items['/d/beijing/npc/dan/danC_4']?.randRoom === 1 && items['/d/city/wuguan/npc/obj/beixin']?.randNpc === 1);
    check('wiki: a status display is not turned into an ask prerequisite', (npcs['/adm/npc/wizard']?.qa || []).find((q) => q.k === 'VIP成就')?.cond.length === 0);
    check('wiki: NPC-side temp state is not listed as a player prerequisite', !((npcs['/kungfu/class/ultra/dugu']?.qa || []).find((q) => q.k === '评价')?.cond || []).some((c) => /opinion/.test(c)));
    check('wiki: ask conditions use Chinese labels for attribute keys',
      (npcs['/d/yanziwu/npc/azhu']?.qa || []).some((q) => (q.cond || []).indexOf('性别 是 女性') >= 0) && !JSON.stringify(npcs['/d/yanziwu/npc/azhu']?.qa || []).includes('gender 是'));
    check('wiki: plain ask answers drop the source newline escape', (npcs['/d/fuzhou/npc/chen']?.qa || []).every((q) => !/\\n/.test(q.a || '')));
    const dubi = (npcs['/d/beijing/npc/dubi']?.qa || []).find((q) => q.k === '阿珂');
    const dizi = (npcs['/d/city/wuguan/npc/dizi8']?.qa || []).find((q) => q.k === '经验');
    check('wiki: an NPC reply split across adjacent string literals is joined', /骗去了/.test(dubi?.a || '') && !/[，、]$/.test((dubi?.a || '').trim()), dubi?.a);
    check('wiki: an NPC reply split across plus-concatenated string literals is joined', /胜算也就越高/.test(dizi?.a || ''), (dizi?.a || '').slice(0, 80));
    const helpText = await json('zjmud.help-text.json');
    const chaski = helpText.help.find((h) => h.k === 'tit/chaski');
    check('wiki: help titles drop client layout markers such as $sp#', meta.help.every((h) => !/\$/.test(h.t || '')), meta.help.filter((h) => /\$/.test(h.t || '')).slice(0, 3).map((h) => h.t));
    check('wiki: help bodies drop client menu/line-break markers', chaski && !/\$sp#|\$zj#|\$ZJOBACTS2\$|^\$\d[\d,]*#/m.test(chaski.x || ''), (chaski?.x || '').slice(0, 120));
    const mapallHelp = helpText.help.find((h) => h.k === 'mapall');
    check('wiki: the map help drops client fly command markers but keeps the place names', mapallHelp && !/\x1b/.test(mapallHelp.x || '') && /北京城/.test(mapallHelp.x || '') && /关外长白山/.test(mapallHelp.x || ''), (mapallHelp?.x || '').slice(0, 160));
    const dupHelp = helpText.help.filter((h) => ((h.x || '').split('\n').map((x) => x.trim()).filter(Boolean)[0] || '') === h.t);
    check('wiki: a help body does not repeat the page title', dupHelp.length === 0, dupHelp.slice(0, 3).map((h) => h.k));
    const emptyHelp = helpText.help.filter((h) => !(h.x || '').trim());
    check('wiki: every help page has a body or an explicit only-title note', emptyHelp.length === 0, emptyHelp.map((h) => h.k));
    const leadBlankHelp = helpText.help.filter((h) => /^[ \t]*\n/.test(h.x || ''));
    check('wiki: a help body starts with its text instead of leftover blank lines', leadBlankHelp.length === 0, leadBlankHelp.slice(0, 3).map((h) => h.k));
    const longHelp = helpText.help.find((h) => h.k === 'newbie/gonglue1');
    check('wiki: a long help title is shortened in the heading but kept whole in the body', /…$/.test(longHelp?.t || '') && /第一步：选择性格和天赋/.test(longHelp?.x || ''), { title: longHelp?.t, body: (longHelp?.x || '').slice(0, 80) });
    const sepTitleHelp = helpText.help.filter((h) => /^(\S)\1{5,}$/.test((h.t || '').trim()) || /^[─━—\-=_·.*\s]+$/.test(h.t || ''));
    check('wiki: a decorative line is never used as a help title', sepTitleHelp.length === 0, sepTitleHelp.slice(0, 3).map((h) => h.t));
    const menpaiHelp = helpText.help.find((h) => h.k === 'menpai/huashan');
    check('wiki: a family help page is titled by its intro heading and starts with the description', /华山派简介/.test(menpaiHelp?.t || '') && /^五岳剑派/.test(menpaiHelp?.x || ''), { title: menpaiHelp?.t, body: (menpaiHelp?.x || '').slice(0, 40) });
    const proseHelp = helpText.help.find((h) => h.k === 'newbie/character');
    check('wiki: a help page that starts mid-sentence gets a short title but keeps the whole sentence', proseHelp?.t === '刚入泥潭时需要选择性格' && /^刚入泥潭时需要选择性格，性格对你拜哪个门派并没/.test(proseHelp?.x || ''), { title: proseHelp?.t, body: (proseHelp?.x || '').slice(0, 40) });
    const cmdTitles = ['cmdaction', 'cmdskill', 'cmdspecial', 'cmdsystem', 'cmdtalk'].map((k) => helpText.help.find((h) => h.k === k)?.t || '');
    check('wiki: command help sections that share one intro get distinct titles', new Set(cmdTitles).size === 5 && cmdTitles.every((t) => /泥潭常用指令详细解说：/.test(t)), cmdTitles);
    const faqHelp = helpText.help.find((h) => h.k === 'faq'), longHelpDoc = helpText.help.find((h) => h.k === 'help');
    check('wiki: long help documents are kept whole instead of being cut at 6000 characters',
      (faqHelp?.x || '').length > 8000 && /感谢 doing 提供此文档/.test(faqHelp?.x || '') && (longHelpDoc?.x || '').length > 11000 && /节约网络资源/.test(longHelpDoc?.x || ''),
      { faq: (faqHelp?.x || '').length, help: (longHelpDoc?.x || '').length });
    const welcome = helpText.help.find((h) => h.k === 'welcome');
    check('wiki: help bodies drop client URL macros so legacy addresses stay readable', welcome && !/\$U\$/.test(welcome.x || '') && /ultrahell\.yeah\.net/.test(welcome.x || ''), (welcome?.x || '').slice(0, 160));
    await page.goto(base + 'wiki/?g=zjmud#/help/faq');
    await page.waitForFunction(() => /常见问题解答/.test(document.querySelector('main h2')?.textContent || ''), null, {timeout: 12000});
    const faqFit = await page.evaluate(() => ({ doc: document.documentElement.scrollWidth - document.documentElement.clientWidth, title: document.querySelector('main h2')?.textContent || '' }));
    check('wiki: help topics use a readable title instead of a separator line and fit phones', faqFit.doc <= 1 && !/^[─━—\-=_·.*\s]+$/.test(faqFit.title) && /常见问题解答/.test(faqFit.title), faqFit);
    await page.goto(base + 'wiki/?g=zjmud#/skill/xuanxu-dao');
    await page.waitForFunction(() => /玄虚刀法/.test(document.querySelector('main')?.innerText || ''), null, {timeout: 15000});
    const moveText = await page.locator('main').innerText();
    check('wiki: perform messages show spacing instead of a literal newline escape', !/\\n/.test(moveText), moveText.slice(0, 160));
    await page.goto(base + 'wiki/?g=zjmud#/skill/huashan-quanfa');
    await page.waitForFunction(() => /华山拳法/.test(document.querySelector('main')?.innerText || ''), null, {timeout: 15000});
    const joinedMove = await page.locator('main').innerText();
    check('wiki: a move message split across C string literals is joined', /梅花弄影」击向对手要害/.test(joinedMove), joinedMove.slice(0, 200));
    check('wiki: a move name split across C string literals is joined', /梅花弄影/.test(joinedMove) && !/梅花"/.test(joinedMove), joinedMove.slice(0, 200));
    const allMoves = Object.values(skills || {}).flatMap((s) => s.st?.act || []);
    check('wiki: move messages leave no unexpanded placeholders', allMoves.every((a) => !/\$[0-9A-Za-z]/.test(a.a || '')), allMoves.filter((a) => /\$[0-9A-Za-z]/.test(a.a || '')).slice(0, 3).map((a) => a.a));
    check('wiki: the $1 body-part typo in taohua-zhangfa reads as a body part', allMoves.some((a) => /寸草不生/.test(a.a || '') && /袭向对手的要害/.test(a.a || '')), allMoves.filter((a) => /寸草不生/.test(a.a || '')).map((a) => a.a));
    check('wiki: a room action that creates an item counts as a known source', items['/d/huashan/obj/paper']?.roomAct === 1 && related(items['/d/huashan/obj/paper'], '/d/huashan/obj/paper'));
    const boardTxt = [
      ...(rooms['/d/city/qianzhuang']?.d || []),
      ...(rooms['/d/city/kedian']?.d || []),
      ...(rooms['/d/beijing/majiu']?.d || []),
      ...(rooms['/d/guiyun/matou']?.d || []),
      ...(rooms['/d/gaibang/inhole']?.d || []),
      ...(rooms['/d/register/yanluodian']?.d || [])
    ].map(([, v]) => v).join('\n');
    check('wiki: room board text drops client menu macros and keeps the commands readable', boardTxt && !/\$\d[\d,]*#/.test(boardTxt) && /存钱（cun）/.test(boardTxt) && /付钱住店（give 10 silver to xiao er）/.test(boardTxt) && /南阳\[nanyang\]一银又五十铜（goto nanyang）/.test(boardTxt), boardTxt.slice(0, 240));
    check('wiki: plain label:command boards are readable even without a client macro prefix', /叫船（yell boat）、一苇渡江（cross）/.test(boardTxt) && /暗号（say 天堂有路你不走呀）/.test(boardTxt) && /1\. 苏州人氏（born 苏州人氏）/.test(boardTxt) && /10\. 荆州人氏（born 荆州人氏）/.test(boardTxt) && !/^[^\n]{1,30}:[a-z][a-z0-9 _-]*$/m.test(boardTxt), boardTxt.slice(0, 400));
    await page.goto(base + 'wiki/?g=zjmud#/room/' + encodeURIComponent('/d/city/qianzhuang'));
    await page.waitForFunction(() => /钱庄/.test(document.querySelector('main')?.innerText || ''), null, {timeout: 15000});
    const boardPage = await page.evaluate(() => ({ txt: document.querySelector('main')?.innerText || '', over: document.documentElement.scrollWidth - document.documentElement.clientWidth }));
    check('wiki: a room page renders its menu as readable text without widening the page', /存钱（cun）、取钱（qu）、查账（check）/.test(boardPage.txt) && !/\$\d[\d,]*#/.test(boardPage.txt) && boardPage.over <= 1, boardPage);
    check('wiki: a stray newline escape at the end of a room description is dropped', !/\\n/.test(rooms['/d/heimuya/dating1']?.lg || '') && /联子\(vote\)/.test(rooms['/d/heimuya/dating1']?.lg || ''), rooms['/d/heimuya/dating1']?.lg);
    check('wiki: a source line-continuation backslash before Chinese is dropped from room text', !/\\\n[一-鿿]/.test(rooms['/d/mingjiao/miaorenbuluo']?.lg || '') && /中念念有词/.test(rooms['/d/mingjiao/miaorenbuluo']?.lg || ''), rooms['/d/mingjiao/miaorenbuluo']?.lg);
    check('wiki: story return messages do not keep a trailing newline escape', (npcs['/d/baituo/npc/laocai']?.story || []).every((st) => (st.rets || []).every((r) => !/\\n/.test(r))), npcs['/d/baituo/npc/laocai']?.story);
    await page.goto(base + 'wiki/?g=zjmud#/verify');
    await page.waitForSelector('#verify-records tbody tr', {timeout: 15000});
    const verifyPageTxt = await page.evaluate(() => document.querySelector('#verify-records')?.innerText || '');
    check('wiki: captured verification evidence hides the client HUD and click ids', verifyPageTxt && !/\$\d[\d,]*#/.test(verifyPageTxt) && !/李青云:100/.test(verifyPageTxt) && !/#\d+\b/.test(verifyPageTxt), verifyPageTxt.slice(0, 200));
    const verifySkipTxt = await page.evaluate(() => document.querySelector('#verify-skipped')?.innerText || '');
    check('wiki: a skipped verification explains why without the client HUD', verifySkipTxt && !/\$\d[\d,]*#/.test(verifySkipTxt) && !/李青云:100/.test(verifySkipTxt), verifySkipTxt.slice(0, 200));
    await page.goto(base + 'wiki/?g=zjmud#/verify?k=' + encodeURIComponent('商店有货'));
    await page.waitForFunction(() => document.querySelector('main .chips a[aria-current="true"]')?.textContent.includes('商店有货'), null, {timeout: 12000});
    check('wiki: the selected verification category is marked for screen readers', true);
    const roomSays = Object.values(meta.roomActs || {}).flatMap((list) => list.flatMap((a) => a.say || []));
    check('wiki: room action lines do not show client command macros', roomSays.length > 0 && roomSays.every((t) => !/ZJ[A-Z]|\$/.test(t)), roomSays.filter((t) => /ZJ[A-Z]|\$/.test(t)).slice(0, 3));
    check('wiki: room action lines drop newline escapes and do not end mid-sentence', roomSays.every((t) => !/\\n/.test(t) && !/[，、；：]$/.test(t.trim())), roomSays.filter((t) => /\\n/.test(t) || /[，、；：]$/.test(t.trim())).slice(0, 3));
    const paperSays = (meta.roomActs?.['/d/room/obj/paper'] || []).flatMap((a) => a.say || []);
    check('wiki: a room action message split across adjacent literals is joined', paperSays.some((t) => /无从落笔/.test(t)), paperSays.slice(0, 2));
    check('wiki: a festival gift item counts as a known source', items['/clone/shizhe/yuebing1']?.eventGift === 1 && related(items['/clone/shizhe/yuebing1'], '/clone/shizhe/yuebing1'));
    const tracedExpected = Object.entries(items).filter(([id, i]) => !related(i, id) && (i.orig || []).length).length;
    await page.goto(base + 'wiki/?g=zjmud#/items?f=traced');
    await page.waitForFunction(() => document.querySelector('main .chips a.on')?.textContent === '反查到出处', null, {timeout: 12000});
    const tracedShown = Number((await page.locator('main').innerText()).match(/筛出 (\d+) 件/)?.[1]);
    check('wiki: traced items are exactly those without a direct source but with code references', tracedShown === tracedExpected, {shown: tracedShown, expected: tracedExpected});
    const itemChipCurrent = await page.evaluate(() => [...document.querySelectorAll('main .chips a[aria-current="true"]')].map((a) => a.textContent));
    check('wiki: the selected item filter is marked for screen readers', itemChipCurrent.length === 1 && /反查到出处/.test(itemChipCurrent[0]), itemChipCurrent);
    await page.goto(base + 'wiki/?g=zjmud#/slot/finger');
    await page.waitForFunction(() => [...document.querySelectorAll('main .chips a[aria-current="true"]')].length === 1, null, {timeout: 12000});
    const slotChipCurrent = await page.evaluate(() => [...document.querySelectorAll('main .chips a[aria-current="true"]')].map((a) => a.textContent));
    check('wiki: the selected equipment slot is marked for screen readers', slotChipCurrent.length === 1 && /戒指|指/.test(slotChipCurrent[0]), slotChipCurrent);
    await page.goto(base + 'wiki/?g=zjmud#/skills?s=count');
    await page.waitForFunction(() => /按师父数从多到少/.test(document.querySelector('main .pline')?.innerText || ''), null, {timeout: 12000});
    const skillSort = await page.evaluate(() => ({ cur: document.querySelector('main .sorts a[aria-current="true"]')?.textContent || '', line: document.querySelector('main .pline')?.innerText || '', weight: getComputedStyle(document.querySelector('main .sorts a[aria-current="true"]')).fontWeight }));
    check('wiki: the skills summary names the sort actually in use', skillSort.cur === '师父数' && /按师父数从多到少/.test(skillSort.line) && skillSort.weight === '600', skillSort);
    await page.goto(base + 'wiki/?g=zjmud#/npcs?s=qi');
    await page.waitForFunction(() => /按气血从高到低/.test(document.querySelector('main .pline')?.innerText || ''), null, {timeout: 12000});
    const npcSort = await page.evaluate(() => ({ cur: document.querySelector('main .sorts a[aria-current="true"]')?.textContent || '', line: document.querySelector('main .pline')?.innerText || '' }));
    check('wiki: the NPC summary names the sort actually in use', npcSort.cur === '气血' && /按气血从高到低/.test(npcSort.line), npcSort);
    await page.goto(base + 'wiki/?g=zjmud#/items?f=&s=weight');
    await page.waitForFunction(() => /按重量从轻到重/.test(document.querySelector('main .pline')?.innerText || ''), null, {timeout: 12000});
    const itemSort = await page.evaluate(() => ({ cur: document.querySelector('main .sorts a[aria-current="true"]')?.textContent || '', line: document.querySelector('main .pline')?.innerText || '' }));
    check('wiki: the item summary names the sort actually in use', itemSort.cur === '重量' && /按重量从轻到重/.test(itemSort.line), itemSort);
    const moreHref = await page.evaluate(() => document.querySelector('main a.more')?.getAttribute('href') || '');
    check('wiki: the more link keeps the current sort and filter', /[?&]s=weight\b/.test(moreHref) && /[?&]p=1\b/.test(moreHref), moreHref);
    const chipHrefs = await page.evaluate(() => [...document.querySelectorAll('main .chips a')].map((a) => a.getAttribute('href')));
    check('wiki: switching a filter keeps the current sort', chipHrefs.some((h) => /[?&]s=weight\b/.test(h) && /f=/.test(h)), chipHrefs.slice(0, 6));
    const sample = unknownItems.find(([id]) => id === '/clone/baoshi/ccrystal') || unknownItems[0];
    await page.goto(base + 'wiki/?g=zjmud#/item/' + encodeURIComponent(sample[0]));
    await page.waitForFunction((name) => document.querySelector('main h2')?.textContent === name, sample[1].name, {timeout: 15000});
    const itemText = await page.locator('main').innerText();
    check('wiki: item details distinguish no extracted source from impossible acquisition', /未识别到生成／获取出处/.test(itemText) && /不能据此断定/.test(itemText) && !/正常游戏里拿不到|没有任何地方会产生/.test(itemText));
    await page.goto(base + 'wiki/?g=zjmud#/item/' + encodeURIComponent('/clone/book/yijinjing'));
    await page.waitForFunction(() => /易筋经/.test(document.querySelector('main h2')?.textContent || ''), null, {timeout: 15000});
    const itemHelpLinks = await page.evaluate(() => [...document.querySelectorAll('main a[href^="#/help/"]')].map((a) => decodeURIComponent(a.getAttribute('href'))));
    check('wiki: an item page links the help topics that mention it', itemHelpLinks.some((h) => h.includes('/help/menpai/huashan')) && !/帮助正文按需载入/.test(await page.locator('main').innerText()), itemHelpLinks.slice(0, 4));
    await page.goto(base + 'wiki/?g=zjmud#/item/' + encodeURIComponent('/clone/baoshi/agate'));
    await page.waitForFunction(() => /宝石获取与合成/.test(document.querySelector('main')?.innerText || ''), null, {timeout: 12000});
    const gemText = await page.locator('main').innerText();
    check('wiki: gem item pages link to the shared gem source and combine guide', /宝石与神器/.test(gemText) && /3 颗可合成「稀世玛瑙」/.test(gemText) && /没查到不代表宝石拿不到/.test(gemText), gemText.slice(0, 160));
    await page.goto(base + 'wiki/?g=zjmud#/gem');
    await page.waitForFunction(() => /宝石与神器/.test(document.querySelector('main')?.innerText || ''), null, {timeout: 12000});
    const gemHrefs = await page.evaluate(() => [...document.querySelectorAll('main a')].map((a) => a.getAttribute('href') || ''));
    check('wiki: gem guide links gem names back to their item pages', gemHrefs.some((h) => h.includes('item/%2Fclone%2Fgift%2Fcagate')) && gemHrefs.some((h) => h.includes('item/%2Fclone%2Fgift%2Fudiamond')), gemHrefs.filter((h) => h.includes('/clone/gift/')).slice(0, 4));
    check('wiki: gem guide links current givers to NPC or item pages', gemHrefs.some((h) => h.includes('npc/%2Fkungfu%2Fclass%2Fmisc%2Fsun')) && gemHrefs.some((h) => h.includes('item/%2Fclone%2Fshizhe%2Fbox_vip')), gemHrefs.filter((h) => /npc|box_vip/.test(h)).slice(0, 4));
    await page.goto(base + 'wiki/?g=zjmud#/item/' + encodeURIComponent('/clone/gift/mdiamond'));
    await page.waitForFunction(() => /宝石获取与合成/.test(document.querySelector('main')?.innerText || ''), null, {timeout: 12000});
    const godGemText = await page.locator('main').innerText();
    check('wiki: three-of-a-kind and mixed-gem upgrades are described correctly', /神之玛瑙 \+ 神之水晶 \+ 神之翡翠 各一颗可合成「上帝之眼」/.test(godGemText) && !/3 颗可合成「上帝之眼」/.test(godGemText), godGemText.split('\n').find((l) => /各一颗/.test(l)));
    await page.goto(base + 'wiki/?g=zjmud#/item/' + encodeURIComponent('/d/shaolin/obj/map'));
    await page.waitForFunction(() => /少林旅游图/.test(document.querySelector('main')?.innerText || ''), null, {timeout: 12000});
    const mapFit = await page.evaluate(() => ({ doc: document.documentElement.scrollWidth - document.documentElement.clientWidth, scroller: (() => { const d = document.querySelector('main .long'); return d ? d.scrollWidth > d.clientWidth : false; })() }));
    check('wiki: a wide ASCII-art item description scrolls inside its box instead of widening the page', mapFit.doc <= 1 && mapFit.scroller, mapFit);
    const tie = items['/d/city/wuguan/npc/obj/armor'];
    const tieList = Object.values(items).filter((x) => x.at === tie.at && x.arm != null);
    const tieBetter = tieList.filter((x) => (x.arm || 0) > (tie.arm || 0)).length;
    const tieSame = tieList.filter((x) => (x.arm || 0) === (tie.arm || 0)).length;
    await page.goto(base + 'wiki/?g=zjmud#/item/' + encodeURIComponent('/d/city/wuguan/npc/obj/armor'));
    await page.waitForFunction(() => /同部位/.test(document.querySelector('main')?.innerText || ''), null, {timeout: 12000});
    const tieText = await page.locator('main').innerText();
    check('wiki: same-slot rank counts only strictly better items and notes score ties', tieText.includes('排第 ' + (tieBetter + 1)) && tieSame > 1 && /件同值/.test(tieText), {tieBetter, tieSame});
    const feetN = Object.values(items).filter((x) => x.arm != null && ['feet', 'boots'].includes(x.at)).length;
    await page.goto(base + 'wiki/?g=zjmud#/item/' + encodeURIComponent('/d/city/npc/cloth/shoes'));
    await page.waitForFunction(() => /同部位（鞋）/.test(document.querySelector('main')?.innerText || ''), null, {timeout: 12000});
    const feetText = await page.locator('main').innerText();
    check('wiki: feet and boots are ranked as one slot, matching the comparison page', feetText.includes('在 ' + feetN + ' 件里') && feetText.includes('看全部 ' + feetN + ' 件'), {feetN});
    const armPos = Object.values(items).filter((i) => i.arm).length;
    const zeroArm = Object.values(items).filter((i) => i.arm != null && !i.arm && i.at).length;
    await page.goto(base + 'wiki/?g=zjmud#/gear');
    await page.waitForFunction(() => /件有防御值的防具/.test(document.querySelector('main')?.innerText || ''), null, {timeout: 12000});
    const gearText = await page.locator('main').innerText();
    check('wiki: gear summary separates zero-defence clothing from items with an armour value', gearText.includes(armPos + ' 件有防御值的防具') && (!zeroArm || gearText.includes('另有 ' + zeroArm + ' 件防御为 0 的装备')), {armPos, zeroArm});
    await page.goto(base + 'wiki/?g=zjmud#/gear?f=light');
    await page.waitForFunction(() => /重 0\b/.test(document.querySelector('main')?.innerText || ''), null, {timeout: 12000});
    const lightRows = await page.evaluate(() => [...document.querySelectorAll('main a.row')].slice(0, 3).map((a) => a.innerText));
    check('wiki: lightest-equipment list puts zero-weight items first', /重 0\b/.test(lightRows[0] || ''), lightRows);
    const randEquip = Object.values(items).find((i) => i.randNpc && i.at && !(i.sold || []).length && !(i.drop || []).length && !(i.carried || []).length && !(i.found || []).length);
    if (randEquip) {
      const eqSlot = randEquip.at === 'feet' ? 'boots' : randEquip.at;
      await page.goto(base + 'wiki/?g=zjmud#/slot/' + eqSlot);
      await page.waitForFunction((n) => (document.querySelector('main')?.innerText || '').includes(n), randEquip.name, {timeout: 12000});
      const eqRow = await page.evaluate((n) => [...document.querySelectorAll('main tbody tr')].some((r) => r.innerText.includes(n) && r.innerText.includes('NPC 随机给')), randEquip.name);
      check('wiki: equipment rows name a random NPC giver instead of a generic code-reference category', eqRow, randEquip.name);
    }
    for (const [kind, label] of [['npc', '仅有 NPC 使用记录'], ['dead', '全库零引用（残留模板）'], ['part', '被其他武功引用'], ['gift', '其他文件中的赋值线索'], ['item', '物品／特殊 NPC 文件中的赋值线索']]) {
      const fixture = Object.entries(skills).find(([,s]) => s.orig?.why === kind);
      if (!fixture) continue;
      await page.goto(base + 'wiki/?g=zjmud#/skill/' + encodeURIComponent(fixture[0]));
      await page.waitForFunction((name) => document.querySelector('main h2')?.textContent === name, fixture[1].name, {timeout: 12000});
      const text = await page.locator('main').innerText();
      check('wiki: ' + kind + ' skill evidence does not become a guaranteed learning claim', text.includes(label) && !/只有 NPC 身上有，源码里没有给玩家的地方|读\/吃下某样东西就会|练那门功夫就有/.test(text));
    }
    // 对比索引里的分组名也要是玩家能看懂的激发位，不出现源码里的 move。
    await page.goto(base + 'wiki/?g=zjmud#/cmp');
    await page.waitForSelector('main a.c2');
    const cmpGroups = await page.evaluate(() => [...document.querySelectorAll('main a.c2 b')].map((b) => b.textContent.trim()));
    check('wiki: the skill comparison index has no raw move group', cmpGroups.length > 5 && !cmpGroups.includes('move') && cmpGroups.includes('基本轻功'), cmpGroups);
    // 导出表也要带随机口径：只有随机来源的物品不能看起来没来源。
    await page.goto(base + 'wiki/?g=zjmud#/about');
    await page.waitForSelector('#dl-items', {timeout: 15000});
    const grab = async (sel) => {
      const [dl] = await Promise.all([page.waitForEvent('download'), page.click(sel)]);
      const p = await dl.path();
      return fs.readFileSync(p, 'utf8');
    };
    const parseCsv = (text) => text.replace(/^﻿/, '').split(/\r\n/).filter(Boolean).map((line) => line.slice(1, -1).split('","'));
    const itemsCsv = await grab('#dl-items');
    const itemRows = parseCsv(itemsCsv), itemHead = itemRows[0];
    const icol = (n) => itemHead.indexOf(n);
    const irow = (f) => itemRows.find((r) => r[1] === f) || [];
    check('wiki: the items csv has separate columns for random spawn, production, gift and name',
      ['随机刷出', '随机产出', '随机给', '名字随机'].every((n) => icol(n) > 0), itemHead);
    const rBagua = irow('/clone/book/bagua0'), rDieda = irow('/clone/medicine/dieda'), rAgate = irow('/clone/gift/agate'), rWuji = irow('/clone/book/wuji1');
    check('wiki: the items csv does not leave random-only items looking source-less',
      rBagua[icol('随机刷出')] === '1' && rDieda[icol('随机产出')] === '是' && rAgate[icol('随机给')] === '是' && rWuji[icol('名字随机')] === '是',
      {bagua: rBagua, dieda: rDieda, agate: rAgate, wuji: rWuji});
    const roomsCsv = await grab('#dl-rooms');
    const roomRows = parseCsv(roomsCsv), roomHead = roomRows[0];
    const rcol = (n) => roomHead.indexOf(n);
    const rLiandan = roomRows.find((r) => r[1] === '/d/beijing/liandan_fang') || [];
    check('wiki: the rooms csv counts random pools and random spawns instead of dropping them',
      rcol('随机产出物品数') > 0 && rcol('随机刷新人物数') > 0 && rcol('随机刷出物品数') > 0 && Number(rLiandan[rcol('随机产出物品数')]) > 0,
      {head: roomHead, liandan: rLiandan});
    await page.goto(base + 'wiki/?g=zjmud#/stats');
    await page.waitForSelector('#coverage-table');
    await page.selectOption('#theme', 'paper');
    await page.waitForFunction(() => document.documentElement.dataset.theme === 'light' && getComputedStyle(document.querySelector('main h2')).color === getComputedStyle(document.body).color, null, {timeout: 5000});
    const colors = await page.evaluate(() => ({background: getComputedStyle(document.body).backgroundColor, labels: [document.querySelector('main h2'), document.querySelector('#coverage-table tbody tr td'), document.querySelector('main .muted')].map((e) => getComputedStyle(e).color)}));
    const contrast = colors.labels.map((color) => textContrast(color, colors.background));
    check('wiki: light coverage heading, first row and notes meet text contrast', contrast.every((n) => n >= 4.5), {contrast: contrast.map((n) => Math.round(n * 100) / 100)});
    const mobileBoard = await page.evaluate(() => {
      const row = document.querySelector('#coverage-table tbody tr');
      const [label, bar, , , note] = row.cells;
      return {
        block: getComputedStyle(row).display,
        labelTop: label.getBoundingClientRect().top,
        barTop: bar.getBoundingClientRect().top,
        noteWidth: note.getBoundingClientRect().width,
        cardWidth: row.getBoundingClientRect().width,
        barWidth: bar.getBoundingClientRect().width,
        scrolls: row.closest('.tw').scrollWidth - row.closest('.tw').clientWidth,
      };
    });
    check('wiki: mobile coverage rows stack into readable cards',
      mobileBoard.block === 'block' && mobileBoard.barTop > mobileBoard.labelTop && mobileBoard.barWidth > mobileBoard.cardWidth * 0.8 &&
      mobileBoard.noteWidth > mobileBoard.cardWidth * 0.8 && mobileBoard.scrolls <= 1, mobileBoard);
    const topCard = await page.evaluate(() => {
      const row = document.querySelector('table.npc-top tbody tr:nth-child(2)');
      const [name, , , exp] = row.cells;
      const r = row.getBoundingClientRect(), e = exp.getBoundingClientRect();
      return {
        block: getComputedStyle(row).display,
        nameHeight: name.getBoundingClientRect().height,
        name: name.textContent.trim(),
        expInside: e.left >= r.left && e.right <= r.right + 0.5,
        exp: exp.textContent.trim(),
        scroll: row.closest('.tw').scrollWidth - row.closest('.tw').clientWidth,
      };
    });
    check('wiki: mobile top-N NPC tables stack instead of clipping names and experience',
      topCard.block === 'block' && topCard.nameHeight < 40 && topCard.expInside && topCard.scroll <= 1, topCard);
    // 只有 NPC 会、且持有者门派在本版没有收徒入口的武功：这是已核对的静态边界，不是「待查」。
    const famsOf = meta.fams || {};
    const npcOnlyClosed = Object.entries(skills).filter(([, s]) => {
      if (s.dead || s.orig?.why !== 'npc' || s.questBonus || (s.teach || []).length || (s.learn || []).length || (s.kt || []).length || (s.books || []).length) return false;
      const names = new Set((s.orig.npc || []).map((f) => npcs[f]?.fam?.n).filter(Boolean));
      return [...names].every((name) => (famsOf[name] || []).every((f) => !npcs[f]?.teach));
    });
    check('wiki: NPC-only skills with no recruitable family are counted as a closed static boundary', npcOnlyClosed.length > 0, npcOnlyClosed.map(([k]) => k).slice(0, 5));
    const hengshan = skills['hengshan-jian'];
    if (hengshan) {
      await page.goto(base + 'wiki/?g=zjmud#/skill/hengshan-jian');
      await page.waitForFunction(() => document.querySelector('main h2')?.textContent === '恒山剑法', null, {timeout: 12000});
      const htxt = await page.locator('main').innerText();
      check('wiki: an NPC-only skill page explains why the sect has no player entry instead of a generic clue',
        /本版没有玩家入口/.test(htxt) && /恒山派/.test(htxt) && /没有可收徒的 NPC/.test(htxt), htxt.slice(0, 320));
    }
    await page.goto(base + 'wiki/?g=zjmud#/skills?f=npc');
    await page.waitForFunction(() => document.querySelector('main .chips a.on')?.textContent === '只有 NPC 会', null, {timeout: 12000});
    const npcSkillTxt = await page.locator('main').innerText();
    check('wiki: the NPC-only skill filter separates the closed set from the wider no-teaching list',
      npcSkillTxt.includes('筛出 ' + npcOnlyClosed.length + ' 门') && /没有能真正收徒的 NPC/.test(npcSkillTxt) && /无静态玩家入口/.test(npcSkillTxt), npcSkillTxt.slice(0, 320));
    // 没有固定位置的 NPC：随机刷新、明确创建、只被提到要分开写。
    const npcCases = [
      ['/d/guiyun/npc/duantiande', '段天德', /随机刷出其中之一/, '随机刷新'],
      ['/d/beijing/npc/liandan_dushe', '毒蛇', /采药时，每次大约 1%/, '明确创建'],
      ['/kungfu/class/xiakedao/lisi', '李四', /没有识别到出现入口/, '无入口'],
    ];
    for (const [f, name, re, label] of npcCases) {
      if (!npcs[f]) continue;
      await page.goto(base + 'wiki/?g=zjmud#/npc/' + encodeURIComponent(f));
      await page.waitForFunction((n) => document.querySelector('main h2')?.textContent?.startsWith(n), name, {timeout: 12000});
      const t = await page.locator('main').innerText();
      check('wiki: no-position NPC note distinguishes ' + label + ' from other evidence', re.test(t), t.slice(0, 320));
    }
    await page.goto(base + 'wiki/?g=zjmud#/npcs?f=noat');
    await page.waitForFunction(() => document.querySelector('main .chips a.on')?.textContent === '没有固定位置', null, {timeout: 12000});
    const noatListTxt = await page.locator('main').innerText();
    check('wiki: the no-position list counts random spawns, explicit creations and mentions separately',
      /明确写了创建调用/.test(noatListTxt) && /只是被提到/.test(noatListTxt) && /随机刷新/.test(noatListTxt), noatListTxt.slice(0, 360));
    // 人物列表也分页，触发标签散在各页；逐页收集到三种场景都出现为止。
    let noatSpawnTxt = '';
    for (let p = 0; p <= 10; p++) {
      await page.goto(base + 'wiki/?g=zjmud#/npcs?f=noat' + (p ? '&p=' + p : ''));
      await page.waitForFunction(() => document.querySelector('main .chips a.on')?.textContent === '没有固定位置', null, {timeout: 12000});
      noatSpawnTxt += await page.locator('main').innerText();
      if (/采药时随机出现/.test(noatSpawnTxt) && /房间脚本调用/.test(noatSpawnTxt) && /每小时 :50 刷新/.test(noatSpawnTxt) && /神话剧情生成/.test(noatSpawnTxt) && /惩罚者/.test(noatSpawnTxt) && /木鼎抓虫生成/.test(noatSpawnTxt) && /门派竞技大赛生成/.test(noatSpawnTxt) && /入口被注释/.test(noatSpawnTxt)) break;
    }
    check('wiki: the no-position list names audited spawn triggers instead of a generic creation label',
      /出现场景已单独核对/.test(noatSpawnTxt) && /采药时随机出现/.test(noatSpawnTxt) && /房间脚本调用/.test(noatSpawnTxt) && /每小时 :50 刷新/.test(noatSpawnTxt) && /神话剧情生成/.test(noatSpawnTxt) && /惩罚者/.test(noatSpawnTxt) && /木鼎抓虫生成/.test(noatSpawnTxt) && /门派竞技大赛生成/.test(noatSpawnTxt) && /入口被注释/.test(noatSpawnTxt), noatSpawnTxt.slice(0, 400));
    await page.goto(base + 'wiki/?g=zjmud#/npc/' + encodeURIComponent('/kungfu/class/ultra/dugu'));
    await page.waitForFunction(() => document.querySelector('main h2')?.textContent?.startsWith('独孤求败'), null, {timeout: 12000});
    const duguTxt = await page.locator('main').innerText();
    check('wiki: a room-triggered master points at the room that loads him',
      /怎么出现（源码核对）/.test(duguTxt) && /山洞/.test(duguTxt) && /come_here/.test(duguTxt), duguTxt.slice(0, 320));
    // 其余没有固定站位、但能从剧情、惩罚、木鼎等入口核对到的人物。
    for (const [f, name, re] of [
      ['/kungfu/class/misc/sun', '孙悟空', /神话剧情/],
      ['/kungfu/class/misc/chongxu', '冲虚', /惩罚者/],
      ['/clone/insect/zhizhu', '蜘蛛', /light ding/],
      ['/d/fuben/qianchipu/npc/sldz', '试炼弟子', /千尺瀑/],
      ['/d/guanwai/npc/wolf', '野狼', /伐木场/],
      ['/d/hangzhou/honghua/obj/horse', '青骢马', /霍青桐/],
      ['/adm/npc/ganjiang', '干将', /come_here/],
      ['/adm/npc/youxun', '游讯', /谣言生成器/],
      ['/clone/npc/magic-beast', 'BEAST_NAME', /百兽使/],
      ['/kungfu/class/misc/zhang', '张召重', /捕快/],
    ]) {
      await page.goto(base + 'wiki/?g=zjmud#/npc/' + encodeURIComponent(f));
      await page.waitForFunction((n) => document.querySelector('main h2')?.textContent?.startsWith(n), name, {timeout: 12000});
      const t = await page.locator('main').innerText();
      check('wiki: a no-position character explains the verified trigger (' + f + ')', /怎么出现（源码核对）/.test(t) && re.test(t), t.slice(0, 300));
    }
    // 门派竞技陪练 NPC 的名字每局随机，不能按固定姓名等待。
    await page.goto(base + 'wiki/?g=zjmud#/npc/' + encodeURIComponent('/kungfu/class/generate/jjnpc'));
    await page.waitForFunction(() => !!document.querySelector('main h2')?.textContent, null, {timeout: 12000});
    const jjnpcTxt = await page.locator('main').innerText();
    check('wiki: arena sparring NPCs explain the tournament trigger', /怎么出现（源码核对）/.test(jjnpcTxt) && /竞技场/.test(jjnpcTxt), jjnpcTxt.slice(0, 260));
    await page.goto(base + 'wiki/?g=zjmud#/stats');
    await page.waitForSelector('#coverage-table', {timeout: 15000});
    const statPageTxt = await page.locator('main').innerText();
    check('wiki: stats names the closed NPC-only skill set and the no-position evidence split',
      /无收徒入口/.test(statPageTxt) && /明确创建调用/.test(statPageTxt) && /人已核对出现场景/.test(statPageTxt) && /入口被注释/.test(statPageTxt), statPageTxt.slice(0, 360));
    await page.goto(base + 'wiki/?g=zjmud#/gap');
    await page.waitForFunction(() => /缺口说明/.test(document.querySelector('main h2')?.textContent || ''), null, {timeout: 12000});
    const gapPageTxt = await page.locator('main').innerText();
    check('wiki: the gap page lists the traced items by reference kind and closes the NPC-only skill set',
      /只反查到系统／管理员引用/.test(gapPageTxt) && (!tracedItems.length || gapPageTxt.includes(traceExpected)) && /没有玩家入门/.test(gapPageTxt), gapPageTxt.slice(0, 400));
    check('wiki: the skill gap page moves verified special paths out of the unknown bucket',
      /已有核对说明/.test(gapPageTxt) && /已核对：拱猪房可获得/.test(gapPageTxt) && /0 门暂未识别明确线索/.test(gapPageTxt), gapPageTxt.slice(0, 500));
    check('wiki: the gap page breaks dead templates down by folder and type',
      /按目录分：/.test(gapPageTxt) && /按类型分：/.test(gapPageTxt), gapPageTxt.slice(0, 400));
    check('wiki: the no-ask gap lists the dynamic responders',
      /店小二/.test(gapPageTxt) && /风清扬/.test(gapPageTxt) && /accept_ask/.test(gapPageTxt), gapPageTxt.slice(0, 400));
    check('wiki: the one non-closed NPC-only skill gets a boundary note',
      /两仪剑法的持有者/.test(gapPageTxt) && /不能给出确定结论/.test(gapPageTxt), gapPageTxt.slice(0, 400));
    // 9 件只剩系统引用的物品：逐件写清为什么玩家拿不到。
    for (const [f, name, re] of [
      ['/clone/user/chatter', '聊天者', /远程聊天用户/],
      ['/clone/weapon/feihuangshi', '飞蝗石', /货物名/],
      ['/clone/gift/udiamond', '永恒之钻石', /临时管理员命令/],
      ['/d/room/obj/card', '免费卡', /独乐居/],
    ]) {
      await page.goto(base + 'wiki/?g=zjmud#/item/' + encodeURIComponent(f));
      await page.waitForFunction((n) => document.querySelector('main h2')?.textContent?.startsWith(n), name, {timeout: 12000});
      const t = await page.locator('main').innerText();
      check('wiki: a system-referenced item explains why players cannot get it (' + f + ')', /为什么玩家拿不到/.test(t) && re.test(t), t.slice(0, 300));
    }
    await page.goto(base + 'wiki/?g=zjmud#/skill/liangyi-jian');
    await page.waitForFunction(() => document.querySelector('main h2')?.textContent?.startsWith('两仪剑法'), null, {timeout: 12000});
    const liangyiTxt = await page.locator('main').innerText();
    check('wiki: the 两仪剑法 page says the same-family route is unverified',
      /同门能否直接向他请教/.test(liangyiTxt) && /不能给出确定结论/.test(liangyiTxt), liangyiTxt.slice(0, 320));
    check('wiki: source evidence pages fit phones and have no page errors', errors.length === 0 && await page.evaluate(() => document.documentElement.scrollWidth-document.documentElement.clientWidth <= 1), errors);
  } finally { await ctx.close(); }
}
