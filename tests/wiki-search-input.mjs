import {textContrast} from './text-contrast.mjs';

export async function wikiSearchInputChecks(browser, base, check) {
  const W = await (await fetch(base + 'wiki/zjmud.json')).json();
  const ID = await (await fetch(base + 'wiki/zjmud.items.json')).json();
  const context = (width = 390) => browser.newContext({viewport: {width, height: 844}, serviceWorkers: 'block'});
  {
    const ctx = await context(), page = await ctx.newPage();
    try {
      await page.goto(base + 'wiki/?g=zjmud#/search/' + encodeURIComponent('打坐'));
      await page.waitForFunction(() => /讲这个的页面/.test(document.querySelector('main')?.innerText || ''), null, {timeout: 12000});
      await page.waitForTimeout(200);
      const order = await page.evaluate(() => {
        const t = document.querySelector('main').innerText;
        return {pageAt: t.indexOf('讲这个的页面'), nearAt: t.indexOf('你是不是想找'), train: /修炼/.test(t), over: document.documentElement.scrollWidth - document.documentElement.clientWidth};
      });
      check('wiki: matching pages come before did-you-mean suggestions', order.pageAt >= 0 && (order.nearAt < 0 || order.pageAt < order.nearAt) && order.train && order.over <= 1, order);
      const helpHits = await page.evaluate(() => [...document.querySelectorAll('main .hit a')].map((a) => a.getAttribute('href')).filter((h) => h && h.includes('/help/')));
      check('wiki: help topics that mention the query are listed as text hits', helpHits.length > 0, helpHits.slice(0, 5));
      await page.goto(base + 'wiki/?g=zjmud#/search/' + encodeURIComponent('常见问题解答'));
      await page.waitForSelector('main a.row[href="#/help/faq"]', {timeout: 12000});
      const helpRow = await page.evaluate(() => { const a = document.querySelector('main a.row[href="#/help/faq"]'); return a ? {text: a.innerText, label: a.querySelector('.r')?.textContent || ''} : null; });
      check('wiki: a help topic can be found by its title in the main search', helpRow && /常见问题解答/.test(helpRow.text) && /帮助/.test(helpRow.label), helpRow);
      await page.goto(base + 'wiki/?g=zjmud#/search/' + encodeURIComponent('武功'));
      await page.waitForFunction(() => [...document.querySelectorAll('main h3')].some((h) => /原文里提到/.test(h.textContent)), null, {timeout: 12000});
      const hitCount = await page.evaluate(() => [...document.querySelectorAll('main h3')].map((h) => h.textContent).find((t) => /原文里提到/.test(t)) || '');
      const hm = /（(\d+) 处，只列前 (\d+) 处）/.exec(hitCount);
      check('wiki: a long text-hit list reports the real total and how many are shown', hm && Number(hm[1]) > Number(hm[2]) && Number(hm[2]) === 60, hitCount);
      await page.goto(base + 'wiki/?g=zjmud#/search/' + encodeURIComponent('葡萄牙'));
      await page.waitForFunction(() => /帮助原文里提到/.test(document.querySelector('main').innerText), null, {timeout: 12000});
      const helpOnly = await page.locator('main').innerText();
      check('wiki: a query that only matches help text is not reported as no results', !/没有找到/.test(helpOnly) && /帮助原文里提到/.test(helpOnly) && !/你是不是想找/.test(helpOnly), helpOnly.slice(0, 120));
      await page.goto(base + 'wiki/?g=zjmud#/search/' + encodeURIComponent('打坐'));
      await page.waitForFunction(() => document.querySelector('main h2')?.textContent === '搜索「打坐」', null, {timeout: 12000});
      check('wiki: a search result page has a heading naming the query', true);
      await page.goto(base + 'wiki/?g=zjmud#/search/' + encodeURIComponent('玛瑙残片'));
      await page.waitForSelector('main a.row', {timeout: 12000});
      const gemRows = await page.evaluate(() => [...document.querySelectorAll('main a.row')].map((a) => a.innerText).filter((t) => t.includes('玛瑙残片')));
      check('wiki: same-named items are told apart by seller, drop or quest info instead of looking identical',
        gemRows.length >= 3 && new Set(gemRows).size === gemRows.length && gemRows.some((t) => /卖|掉落/.test(t)), gemRows);
      const rowsFor = async (q) => {
        await page.goto(base + 'wiki/?g=zjmud#/search/' + encodeURIComponent(q));
        await page.waitForSelector('main a.row', {timeout: 12000});
        return page.evaluate(() => [...document.querySelectorAll('main a.row')].map((a) => a.innerText));
      };
      // 搜索行也要说明随机来源，不能用空白让人以为「没有来源」。
      const riverRows = await rowsFor('河图');
      check('wiki: a randomly spawned item says 随机刷出 in search results',
        riverRows.some((t) => t.includes('「河图」') && /随机刷出/.test(t)), riverRows.filter((t) => t.includes('河图')).slice(0, 3));
      const diedaRows = await rowsFor('跌打');
      check('wiki: an item produced randomly by a room says 随机产出 in search results',
        diedaRows.some((t) => t.includes('跌打伤愈膏') && /随机产出/.test(t)), diedaRows.slice(0, 3));
      const junfuRows = await rowsFor('军服');
      check('wiki: an item handed out randomly by an NPC says 随机给 in search results',
        junfuRows.some((t) => /随机给/.test(t)), junfuRows.slice(0, 4));
      const askItem = Object.entries(ID.items || {}).find(([, i]) => i.askGive && !(i.sold || []).length && !(i.drop || []).length && !(i.found || []).length && !(i.carried || []).length && !(i.randFound || []).length && !i.randRoom && !i.randNpc && !i.storyGive && !i.roomAct && !i.eventGift);
      if (askItem) {
        // 完整名字会直接跳到物品页，用去掉末字的部分名看搜索结果行。
        const part = askItem[1].name.length > 2 ? askItem[1].name.slice(0, -1) : askItem[1].name;
        const askRows = await rowsFor(part);
        check('wiki: an item that only comes from an ask says 问话给 in search results',
          askRows.some((t) => t.includes(askItem[1].name) && /问话给/.test(t)), askRows.slice(0, 3));
      }
      const askWordRows = await rowsFor('问话给');
      check('wiki: searching the source word 问话给 lists items obtained that way',
        askWordRows.some((t) => /问话给/.test(t)), askWordRows.slice(0, 3));
      const randWordRows = await rowsFor('随机刷出');
      check('wiki: searching the source word 随机刷出 lists randomly spawned items',
        randWordRows.some((t) => /随机刷出/.test(t)), randWordRows.slice(0, 3));
      const boxWordRows = await rowsFor('宝箱开出');
      check('wiki: searching the source word 宝箱开出 lists items from box prize pools',
        boxWordRows.some((t) => /宝箱开出/.test(t)), boxWordRows.slice(0, 3));
      const gemWordRows = await rowsFor('宝石合成');
      check('wiki: searching the source word 宝石合成 lists crafted gems',
        gemWordRows.some((t) => /宝石合成/.test(t)), gemWordRows.slice(0, 3));
      const fishWordRows = await rowsFor('钓鱼');
      check('wiki: searching 钓鱼 lists fish available from fishing spots',
        fishWordRows.some((t) => /钓鱼|能钓到/.test(t)), fishWordRows.slice(0, 3));
      const partWordRows = await rowsFor('分割');
      check('wiki: searching 分割 lists body parts cut from corpses', partWordRows.some((t) => /分割获得/.test(t)), partWordRows.slice(0, 3));
      const pointsWordRows = await rowsFor('积分兑换');
      check('wiki: searching 积分兑换 lists items exchanged for event points', pointsWordRows.some((t) => /积分兑换/.test(t)), pointsWordRows.slice(0, 3));
      const questWordRows = await rowsFor('任务生成');
      check('wiki: searching 任务生成 lists items spawned by search, deliver or explore quests',
        questWordRows.some((t) => /任务生成/.test(t)), questWordRows.slice(0, 3));
      const mallRows = await rowsFor('商城');
      check('wiki: searching 商城 lists items sold in the yuanbao mall',
        mallRows.some((t) => /商城/.test(t)), mallRows.slice(0, 3));
      const copyRows = await rowsFor('副本');
      check('wiki: searching 副本 lists items tied to dungeons',
        copyRows.some((t) => /副本/.test(t)), copyRows.slice(0, 3));
      const biaoRows = await rowsFor('镖');
      check('wiki: a sampled random name is marked 名字随机 in search results',
        biaoRows.some((t) => /镖师|镖头/.test(t) && /名字随机/.test(t)), biaoRows.filter((t) => /镖/.test(t)).slice(0, 4));
      const diziRows = await rowsFor('弟子');
      check('wiki: a randomly spawned NPC shows the random room instead of an empty place',
        diziRows.some((t) => /随机刷新：/.test(t)), diziRows.slice(0, 3));
      const regionRows = await rowsFor('地方 归云庄');
      check('wiki: a region search includes people who only spawn randomly in rooms there, and names that room',
        regionRows.some((t) => t.includes('完颜康') && /随机刷新：/.test(t)), regionRows.slice(0, 5));
      const itemDropRegion = await rowsFor('地方 白驼山 蛇肉');
      check('wiki: an item search by region includes things dropped by people who spawn there, not only shop stock',
        itemDropRegion.some((t) => t.includes('蛇肉')), itemDropRegion.slice(0, 3));
      const itemGroundRegion = await rowsFor('地方 白驼山 草莓');
      check('wiki: an item search by region names how it is obtained there instead of only showing a price',
        itemGroundRegion.some((t) => t.includes('草莓') && /白驼山/.test(t) && /(地上|身上|随机刷出|随机产出)/.test(t)), itemGroundRegion.slice(0, 3));
      await page.goto(base + 'wiki/?g=zjmud#/search/' + encodeURIComponent('玛瑙'));
      await page.waitForSelector('main a.row', {timeout: 12000});
      const agateRows = await page.evaluate(() => [...document.querySelectorAll('main a.row')].map((a) => a.innerText).filter((t) => /玛瑙/.test(t) && !/残片|稀世|神之/.test(t)));
      check('wiki: identical duplicate gems show which file they come from',
        agateRows.some((t) => /baoshi\/agate/.test(t)) && agateRows.some((t) => /gift\/agate/.test(t)), agateRows);
      await page.goto(base + 'wiki/?g=zjmud#/search/' + encodeURIComponent('老船夫'));
      await page.waitForSelector('main a.row', {timeout: 12000});
      const boatRows = await page.evaluate(() => [...document.querySelectorAll('main a.row')].map((a) => a.innerText).filter((t) => t.includes('老船夫')));
      check('wiki: duplicate boatmen with neither sect nor room are told apart by file, without a dangling separator',
        boatRows.some((t) => /npc\/chuanfu1/.test(t)) && boatRows.some((t) => /npc\/chuanfu2/.test(t)) && boatRows.every((t) => !/·\s*$/.test(t) && !/\|\s*·/.test(t)), boatRows);
      await page.goto(base + 'wiki/?g=zjmud#/search/' + encodeURIComponent('草丛'));
      await page.waitForSelector('main a.row', {timeout: 12000});
      const grassRows = await page.evaluate(() => [...document.querySelectorAll('main a.row')].map((a) => a.innerText).filter((t) => t.includes('草丛')));
      check('wiki: same-named rooms in one area are told apart by file',
        grassRows.some((t) => /baituo\/cao1/.test(t)) && grassRows.some((t) => /baituo\/cao2/.test(t)) && new Set(grassRows).size === grassRows.length, grassRows);
      await page.goto(base + 'wiki/?g=zjmud#/search/' + encodeURIComponent('全部页面'));
      await page.waitForSelector('main a.c2[href="#/all"]', {timeout: 12000});
      const allCard = await page.evaluate(() => document.querySelector('main a.c2[href="#/all"]')?.innerText || '');
      check('wiki: the all-pages card does not carry a stale route count', /按用途分组列全/.test(allCard) && !/七十多/.test(allCard), allCard);
      await page.goto(base + 'wiki/?g=zjmud#/search/' + encodeURIComponent('简写'));
      await page.waitForSelector('main a.c2[href="#/cmd"]', {timeout: 12000});
      const cmdCard = await page.evaluate(() => document.querySelector('main a.c2[href="#/cmd"]')?.innerText || '');
      check('wiki: the command manual card count comes from the data', cmdCard.includes(W.cmd.length + ' 条玩家命令的用法'), cmdCard);
      const pageCardMiss = [];
      for (const [q, key] of [['设置', 'settings'], ['聊天', 'chat'], ['新闻', 'news'], ['乞讨', 'beg'], ['推演', 'derive'], ['天时', 'nature'], ['偷窃', 'steal'], ['毒药', 'poison'], ['收徒', 'learn'], ['商店', 'shops'], ['残留模板', 'items'], ['任务后教学', 'skills'], ['零引用', 'gap'], ['随机刷新', 'npcs'], ['随机刷出', 'items']]) {
        await page.goto(base + 'wiki/?g=zjmud#/search/' + encodeURIComponent(q));
        await page.waitForTimeout(400);
        if (!(await page.locator('main a.c2[href="#/' + key + '"]').count())) pageCardMiss.push(q);
      }
      check('wiki: searching a system-page topic leads with that page card', !pageCardMiss.length, pageCardMiss);
      await page.goto(base + 'wiki/?g=zjmud#/all');
      await page.waitForFunction(() => /共 \d+ 条路由/.test(document.querySelector('main')?.innerText || ''), null, {timeout: 12000});
      const allText = await page.locator('main').innerText();
      const routeCount = Number((allText.match(/共 (\d+) 条路由/) || [])[1]);
      const groupRoutes = await page.evaluate(() => [...document.querySelectorAll('main table a')].filter((a) => (a.getAttribute('href') || '').startsWith('#/')).length);
      check('wiki: the all-pages heading count matches the routes it lists and has no stale faction count',
        routeCount === groupRoutes && !/三十七家/.test(allText), {count: routeCount, listed: groupRoutes});
      await page.goto(base + 'wiki/?g=zjmud#/search/' + encodeURIComponent('帮助'));
      await page.waitForFunction(() => document.querySelector('main a.c2[href="#/help"]'), null, {timeout: 12000});
      const helpIndex = await page.evaluate(() => ({ rows: document.querySelectorAll('main a.row').length, card: !!document.querySelector('main a.c2[href="#/help"]') }));
      check('wiki: searching for help leads with the help index instead of all 175 topics', helpIndex.card && helpIndex.rows < 10, helpIndex);
      await page.goto(base + 'wiki/?g=zjmud#/search/help');
      await page.waitForSelector('main a.c2[href="#/help"]', {timeout: 12000});
      check('wiki: searching the word help also leads to the help index', true);
      await page.goto(base + 'wiki/?g=zjmud#/search/' + encodeURIComponent('help mapall'));
      await page.waitForSelector('main a.row[href="#/help/mapall"]', {timeout: 12000});
      check('wiki: the game-style help prefix is not treated as a search word', true);
      await page.goto(base + 'wiki/?g=zjmud#/search/' + encodeURIComponent('少林？'));
      await page.waitForFunction(() => [...document.querySelectorAll('main a.row')].some((a) => (a.getAttribute('href') || '').includes('fam/')), null, {timeout: 12000});
      check('wiki: a trailing question mark does not empty the search', true);
      await page.goto(base + 'wiki/?g=zjmud#/search/' + encodeURIComponent('打坐？'));
      await page.waitForFunction(() => /原文里提到「打坐？」/.test(document.querySelector('main')?.innerText || '') && document.querySelectorAll('main .hit').length > 0, null, {timeout: 12000});
      check('wiki: trailing punctuation is ignored for text hits too', true);
      await page.goto(base + 'wiki/?g=zjmud#/search/dgjj');
      await page.waitForSelector('main a.row[href="#/skill/lonely-sword"]', {timeout: 12000});
      check('wiki: pinyin initials still find the skill', true);
      await page.goto(base + 'wiki/?g=zjmud#/search/' + encodeURIComponent('修炼？'));
      await page.waitForSelector('main a.c2[href="#/train"]', {timeout: 12000});
      check('wiki: trailing punctuation is ignored when finding topic pages', true);
      await page.goto(base + 'wiki/?g=zjmud#/search/' + encodeURIComponent('少林'));
      await page.waitForFunction(() => [...document.querySelectorAll('main a.row')].some((a) => (a.getAttribute('href') || '').includes('fam/')), null, {timeout: 12000});
      check('wiki: a name that has a pinyin alias is still searchable in Chinese', true);
      await page.goto(base + 'wiki/?g=zjmud#/search/' + encodeURIComponent('打坐…'));
      await page.waitForFunction(() => /原文里提到「打坐…」/.test(document.querySelector('main')?.innerText || '') && document.querySelectorAll('main .hit').length > 0, null, {timeout: 12000});
      check('wiki: a trailing ellipsis is ignored too', true);
      await page.goto(base + 'wiki/?g=zjmud#/search/%20');
      await page.waitForFunction(() => /在顶栏搜索框里输入/.test(document.querySelector('main')?.innerText || ''), null, {timeout: 12000});
      check('wiki: a blank search asks for a keyword instead of reporting an empty miss',
        !/没有找到「」/.test(await page.locator('main').innerText()));
      await page.goto(base + 'wiki/?g=zjmud#/search/zzzzzz');
      await page.waitForFunction(() => /没有找到/.test(document.querySelector('main')?.innerText || ''), null, {timeout: 12000});
      check('wiki: a no-result page points at searchable help text', /help 里的原文/.test(await page.locator('main').innerText()));
      await page.goto(base + 'wiki/?g=zjmud#/search/' + encodeURIComponent('感谢 doing'));
      await page.waitForFunction(() => [...document.querySelectorAll('main .hit a')].some((a) => (a.getAttribute('href') || '').includes('/help/faq')), null, {timeout: 12000});
      check('wiki: text near the end of a long help document is searchable', true);
    } finally { await ctx.close(); }
  }
  {
    const ctx = await context(320), page = await ctx.newPage();
    try {
      await page.goto(base + 'wiki/?g=zjmud#/search/' + encodeURIComponent('ultrahell'));
      await page.waitForFunction(() => /帮助原文里提到/.test(document.querySelector('main').innerText), null, {timeout: 12000});
      const fit = await page.evaluate(() => ({ over: document.documentElement.scrollWidth - document.documentElement.clientWidth, text: document.querySelector('main').innerText }));
      check('wiki: a help snippet with a long URL fits a 320px screen', fit.over <= 1 && /ultrahell\.yeah\.net/.test(fit.text), fit);
    } finally { await ctx.close(); }
  }
  {
    const ctx = await context(), page = await ctx.newPage();
    try {
      await page.goto(base + 'wiki/?g=zjmud#/'); await page.waitForSelector('main .homebar');
      await page.focus('#q');
      await page.evaluate(() => { const q = document.querySelector('#q'); q.dispatchEvent(new CompositionEvent('compositionstart', {bubbles: true})); q.value = 'dugu'; q.dispatchEvent(new InputEvent('input', {bubbles: true, isComposing: true, inputType: 'insertCompositionText'})); });
      await page.waitForTimeout(350); // Negative assertion: outlast the 250ms debounce.
      check('wiki: unfinished IME composition does not navigate to a search', await page.evaluate(() => location.hash === '#/' && document.querySelector('#q').value === 'dugu'));
      await page.evaluate(() => { const q = document.querySelector('#q'); q.value = '独孤'; q.dispatchEvent(new CompositionEvent('compositionend', {bubbles: true, data: '独孤'})); q.dispatchEvent(new InputEvent('input', {bubbles: true, isComposing: false})); });
      const committed = await page.waitForFunction(() => decodeURIComponent(location.hash) === '#/search/独孤' && document.querySelectorAll('main a.row').length > 0, null, {timeout: 12000}).then(() => true, () => false);
      check('wiki: committed IME text performs the final search', committed && await page.inputValue('#q') === '独孤');
    } finally { await ctx.close(); }
  }
  {
    const ctx = await context(), page = await ctx.newPage(); let release, started;
    const gate = new Promise((r) => { release = r; }), requested = new Promise((r) => { started = r; });
    try {
      await page.route('**/zjmud.skills.json', async (r) => { started(); await gate; await r.continue(); });
      await page.goto(base + 'wiki/?g=zjmud#/'); await page.waitForSelector('main .homebar');
      await page.fill('#q', '独孤'); await requested;
      await page.evaluate(() => {
        const q = document.querySelector('#q'), native = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value');
        // Observe writes, preserving the native setter rather than preventing an overwrite.
        q.__writes = [];
        Object.defineProperty(q, 'value', {configurable: true, get() { return native.get.call(this); }, set(v) { this.__writes.push(v); native.set.call(this, v); }});
        q.dispatchEvent(new CompositionEvent('compositionstart', {bubbles: true})); q.value = 'duguz';
        q.dispatchEvent(new InputEvent('input', {bubbles: true, isComposing: true, inputType: 'insertCompositionText'}));
      });
      release();
      await page.waitForFunction(() => ['skills', 'npcs', 'items', 'rooms'].every((k) => performance.getEntriesByType('resource').some((r) => r.name.endsWith('zjmud.' + k + '.json'))), null, {timeout: 15000});
      await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
      const writes = await page.evaluate(() => document.querySelector('#q').__writes);
      check('wiki: a delayed old search cannot overwrite composed input', writes.every((v) => v === 'duguz'), writes);
      await page.evaluate(() => { const q = document.querySelector('#q'); q.value = '独孤'; q.dispatchEvent(new CompositionEvent('compositionend', {bubbles: true, data: '独孤'})); q.dispatchEvent(new InputEvent('input', {bubbles: true, isComposing: false})); });
      const resumed = await page.waitForFunction(() => decodeURIComponent(location.hash) === '#/search/独孤' && document.querySelectorAll('main a.row').length > 0, null, {timeout: 12000}).then(() => true, () => false);
      check('wiki: returning to the same query after composition still renders results', resumed);
    } finally { release?.(); await ctx.close(); }
  }
  for (const width of [390, 1280]) {
    const ctx = await context(width), page = await ctx.newPage();
    try {
      await page.goto(base + 'wiki/?g=zjmud#/search/' + encodeURIComponent('藏宝图'));
      await page.waitForFunction(() => document.querySelectorAll('main a.row').length >= 3, null, {timeout: 12000});
      const subs = (await page.locator('main a.row .s').allInnerTexts()).join(' | ');
      check('wiki: duplicate item names show the description hint at ' + width,
        /黑风寨/.test(subs) && /黑风山/.test(subs) && /卧龙堡/.test(subs) &&
        await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth <= 1), subs);
      check('wiki: treasure maps say whether they can open a fuben at ' + width,
        /能开副本/.test(subs) && /旧版，地点固定/.test(subs) && /开不了副本/.test(subs), subs);

      await page.goto(base + 'wiki/?g=zjmud#/search/' + encodeURIComponent('卧龙令'));
      await page.waitForFunction(() => document.querySelectorAll('main a.row').length >= 2, null, {timeout: 12000});
      const lingSubs = (await page.locator('main a.row .s').allInnerTexts()).join(' | ');
      check('wiki: the old and current wolong tokens are distinguishable in search at ' + width,
        /开不了副本/.test(lingSubs) && /能开副本/.test(lingSubs) &&
        await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth <= 1), lingSubs);
    } finally { await ctx.close(); }
  }
  for (const width of [390, 1280]) {
    const ctx = await context(width), page = await ctx.newPage();
    try {
      await page.goto(base + 'wiki/?g=zjmud#/'); await page.waitForSelector('main .homebar');
      const dimensions = await page.locator('#q').boundingBox();
      await page.selectOption('#theme', 'paper');
      await page.waitForFunction(() => document.documentElement.dataset.theme === 'light', null, {timeout: 3000});
      await page.fill('#q', '独孤');
      await page.waitForFunction(() => decodeURIComponent(location.hash) === '#/search/独孤' && document.querySelectorAll('main a.row').length > 0, null, {timeout: 12000});
      const focused = await page.evaluate(() => { const s = getComputedStyle(document.querySelector('#q')); return {fg: s.color, bg: s.backgroundColor, font: s.fontSize, label: document.querySelector('#q').getAttribute('aria-label')}; });
      check('wiki: light search has readable focused text and a persistent name at ' + width, textContrast(focused.fg, focused.bg) >= 4.5 && focused.font === '16px' && !!focused.label && /帮助/.test(focused.label), focused);
      await page.keyboard.press('Tab');
      check('wiki: search keyboard order follows visible controls at ' + width, await page.evaluate((width) => document.activeElement.id === (width < 860 ? 'navtoggle' : 'play'), width));
      await page.waitForTimeout(180); // Let the focus background transition finish.
      const blurred = await page.evaluate(() => { const q = document.querySelector('#q'), s = getComputedStyle(q); return {fg: s.color, bg: s.backgroundColor, value: q.value}; });
      check('wiki: light search stays readable after blur at ' + width, textContrast(blurred.fg, blurred.bg) >= 4.5 && blurred.value === '独孤', blurred);
      const play = await page.evaluate(() => ({fg: getComputedStyle(document.querySelector('#play')).color, bg: getComputedStyle(document.querySelector('header .top')).backgroundColor}));
      check('wiki: light play link is readable at ' + width, textContrast(play.fg, play.bg) >= 4.5);
      const row = page.locator('main a.row').first();
      const normal = await row.evaluate((e) => ({fg: getComputedStyle(e.querySelector('b')).color, bg: getComputedStyle(document.body).backgroundColor}));
      check('wiki: light search result names are readable at ' + width, textContrast(normal.fg, normal.bg) >= 4.5);
      await row.hover(); await page.waitForTimeout(180); // Background transition is 120ms.
      const hovered = await row.evaluate((e) => ({fg: getComputedStyle(e.querySelector('b')).color, bg: getComputedStyle(e).backgroundColor, under: getComputedStyle(document.body).backgroundColor}));
      check('wiki: light hovered search results remain readable at ' + width, textContrast(hovered.fg, hovered.bg, hovered.under) >= 4.5);
      const tag = await page.locator('main a.tag').first().evaluate((e) => ({fg: getComputedStyle(e).color, bg: getComputedStyle(e).backgroundColor, under: getComputedStyle(document.body).backgroundColor}));
      check('wiki: light search filter tags are readable at ' + width, textContrast(tag.fg, tag.bg, tag.under) >= 4.5);
      if (width < 860) await page.click('#navtoggle');
      await page.click('nav a[data-t="skills"]');
      await page.waitForFunction(() => document.querySelector('nav a[data-t="skills"]')?.getAttribute('aria-current') === 'page', null, {timeout: 10000});
      if (width < 860) await page.click('#navtoggle');
      await page.waitForTimeout(180); // Sample the final active navigation colors.
      const nav = await page.evaluate(() => { const n = document.querySelector('nav'), a = n.querySelector('a[aria-current="page"]'), i = n.querySelector('a:not([aria-current])'); return {surface: getComputedStyle(n).backgroundColor, active: {fg: getComputedStyle(a).color, bg: getComputedStyle(a).backgroundColor}, inactive: {fg: getComputedStyle(i).color, bg: getComputedStyle(i).backgroundColor}}; });
      check('wiki: light navigation is readable in active and inactive states at ' + width, textContrast(nav.active.fg, nav.active.bg, nav.surface) >= 4.5 && textContrast(nav.inactive.fg, nav.inactive.bg, nav.surface) >= 4.5, nav);
      if (width < 860) await page.click('#navtoggle');
      const after = await page.locator('#q').boundingBox();
      check('wiki: search fixes preserve size and page width at ' + width, Math.abs(dimensions.height-after.height) < 1 && await page.evaluate(() => document.documentElement.scrollWidth-document.documentElement.clientWidth <= 1));
    } finally { await ctx.close(); }
  }
}
