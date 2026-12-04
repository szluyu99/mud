// Isolated contexts: partial downloads must not masquerade as absent game data.
export async function wikiLoadingChecks(browser, base, check) {
  const context = () => browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block' });
  const ready = (page, predicate) => page.waitForFunction(predicate, null, { timeout: 12000 }).then(() => true, () => false);
  {
    const ctx = await context(), page = await ctx.newPage();
    const requests = [];
    page.on('request', (r) => requests.push(new URL(r.url()).pathname));
    await page.goto(base + 'wiki/?g=zjmud#/poison');
    const loaded = await ready(page, () => /毒药与涂毒/.test(document.querySelector('main')?.innerText || ''));
    check('wiki: direct poison link loads full item, NPC and skill data', loaded && ['skills', 'npcs', 'items'].every((k) => requests.some((p) => p.endsWith('zjmud.' + k + '.json'))));
    await ctx.close();
  }
  {
    const ctx = await context(), page = await ctx.newPage();
    await page.goto(base + 'wiki/?g=zjmud#/learnskill/baisheng-daofa');
    const loaded = await ready(page, () => /不拜师也能请教/.test(document.querySelector('main')?.innerText || ''));
    const text = await page.locator('main').innerText();
    check('wiki: direct learnskill link loads skill details instead of zero teachers',
      loaded && /另有 1 位不收徒/.test(text) && !/资料里没有收这门功夫的师父/.test(text), text.slice(0, 160));
    await ctx.close();
  }
  {
    const ctx = await context(), page = await ctx.newPage();
    await page.goto(base + 'wiki/?g=zjmud#/start');
    const loaded = await ready(page, () => /第一天怎么走/.test(document.querySelector('main')?.innerText || ''));
    const text = await page.locator('main').innerText();
    check('wiki: direct start link loads npc, item and room details',
      loaded && /宝昌客栈/.test(text) && !/\/d\/city\/kedian/.test(text) && /收徒的师父/.test(text) &&
      /基本内功/.test(text) && /剑法入门/.test(text), text.slice(0, 200));
    await ctx.close();
  }
  {
    const ctx = await context(), page = await ctx.newPage();
    const {items} = await (await fetch(base + 'wiki/zjmud.items.json')).json();
    const {mall} = await (await fetch(base + 'wiki/zjmud.meta.json')).json();
    check('wiki: every yuanbao mall entry has a real item name',
      mall.items.every((x) => !/\.c$/.test(x.name) && items[x.id.replace(/\.c$/, '')] && items[x.id.replace(/\.c$/, '')].name === x.name),
      {bad: mall.items.filter((x) => /\.c$/.test(x.name)).slice(0, 3)});
    await page.goto(base + 'wiki/?g=zjmud#/mall');
    await page.waitForFunction(() => /元宝商城/.test(document.querySelector('main h2')?.textContent || ''), null, {timeout: 15000});
    const hrefs = await page.evaluate(() => [...document.querySelectorAll('main a[href^="#/item/"]')].map((a) => decodeURIComponent(a.getAttribute('href').slice('#/item/'.length))));
    check('wiki: every yuanbao mall link points at an existing item',
      hrefs.length >= 60 && hrefs.every((h) => items[h]), {n: hrefs.length, bad: hrefs.filter((h) => !items[h]).slice(0, 3)});
    await page.click('main a[href^="#/item/"]');
    const opened = await ready(page, () => document.querySelector('main h2')?.textContent === '初级宝箱');
    check('wiki: clicking a yuanbao mall item opens its item page',
      opened && !/没有这个条目/.test(await page.locator('main').innerText()));
    await page.goto(base + 'wiki/?g=zjmud#/vip');
    await page.waitForFunction(() => /VIP 与会员/.test(document.querySelector('main h2')?.textContent || ''), null, {timeout: 15000});
    const vipIds = await page.evaluate(() => [...document.querySelectorAll('main a[href^="#/item/"]')].map((a) => decodeURIComponent(a.getAttribute('href').slice('#/item/'.length))));
    check('wiki: vip card links point at existing items',
      vipIds.length >= 3 && vipIds.every((h) => items[h]), {ids: vipIds, bad: vipIds.filter((h) => !items[h])});
    await page.goto(base + 'wiki/?g=zjmud#/suit');
    await page.waitForFunction(() => /套装/.test(document.querySelector('main h2')?.textContent || ''), null, {timeout: 15000});
    const suitIds = await page.evaluate(() => [...document.querySelectorAll('main a[href^="#/item/"]')].map((a) => decodeURIComponent(a.getAttribute('href').slice('#/item/'.length))));
    check('wiki: suit part links point at existing items',
      suitIds.length >= 20 && suitIds.every((h) => items[h]), {n: suitIds.length, bad: suitIds.filter((h) => !items[h]).slice(0, 3)});
    await ctx.close();
  }
  for (const fixture of ['skills', 'npcs', 'items', 'items-invalid']) {
    const pack = fixture.replace('-invalid', '');
    const ctx = await context(), page = await ctx.newPage();
    let attempts = 0;
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.route('**/zjmud.' + pack + '.json', (route) => ++attempts === 1
      ? route.fulfill(fixture.endsWith('-invalid') ? { status: 200, contentType: 'application/json', body: '{"items":[]}' } : { status: 503, body: 'temporarily unavailable' })
      : route.continue());
    await page.goto(base + 'wiki/?g=zjmud#/cmp/huashan-sword');
    const warned = await ready(page, () => !!document.querySelector('button[data-retry]'));
    const before = await page.locator('main').innerText();
    check('wiki: failed ' + fixture + ' download reports an error, not missing data', warned && /详情数据载入失败/.test(before) && !/没有可比的同类/.test(before), { attempts, text: before.slice(0, 80) });
    if (warned) await page.click('button[data-retry]');
    const recovered = await ready(page, () => document.querySelectorAll('main table.slot tbody tr').length > 5);
    check('wiki: failed ' + fixture + ' download can recover without refreshing the page', recovered && attempts === 2 && errors.length === 0, { attempts, errors });
    await ctx.close();
  }
  {
    const ctx = await context(), page = await ctx.newPage();
    let attempts = 0;
    await page.route('**/zjmud.rooms.json', (route) => ++attempts === 1 ? route.fulfill({ status: 503, body: 'temporarily unavailable' }) : route.continue());
    await page.goto(base + 'wiki/?g=zjmud#/room/%2Fd%2Fcity%2Fguangchang');
    const warned = await ready(page, () => !!document.querySelector('button[data-retry]'));
    check('wiki: failed room download exposes a retry control', warned && /地点数据载入失败/.test(await page.locator('main').innerText()));
    if (warned) await page.click('button[data-retry]');
    const recovered = await ready(page, () => /中央广场/.test(document.querySelector('main h2')?.textContent || ''));
    check('wiki: failed room download recovers on retry', recovered && attempts === 2, { attempts });
    await ctx.close();
  }
  {
    const ctx = await context(), page = await ctx.newPage();
    let attempts = 0;
    // Also exercise help-only loading when the main metadata lacks embedded help.
    await page.route('**/zjmud.meta.json', async (route) => {
      const response = await route.fetch();
      const meta = await response.json();
      delete meta.helpIdx;
      await route.fulfill({ response, json: meta });
    });
    await page.route('**/zjmud.help.json', (route) => ++attempts === 1 ? route.fulfill({ status: 503, body: 'temporarily unavailable' }) : route.continue());
    await page.goto(base + 'wiki/?g=zjmud#/help');
    const warned = await ready(page, () => !!document.querySelector('button[data-retry]'));
    check('wiki: failed help download exposes a retry control', warned && /帮助数据载入失败/.test(await page.locator('main').innerText()));
    if (warned) await page.click('button[data-retry]');
    const recovered = await ready(page, () => !document.querySelector('button[data-retry]') && !!document.querySelector('main h2'));
    check('wiki: failed help download recovers on retry', recovered && attempts === 2, { attempts });
    await ctx.close();
  }
  {
    const ctx = await context(), page = await ctx.newPage();
    let release, started;
    const gate = new Promise((r) => { release = r; });
    const requested = new Promise((r) => { started = r; });
    await page.route('**/zjmud.skills.json', async (route) => { started(); await gate; await route.continue(); });
    await page.goto(base + 'wiki/?g=zjmud#/cmp/huashan-sword');
    await requested;
    await page.evaluate(() => { location.hash = '#/all'; });
    const newest = await ready(page, () => /全部页面/.test(document.querySelector('main h2')?.textContent || ''));
    release();
    // The comparison cannot finish until the delayed skills response is delivered.
    await ready(page, () => performance.getEntriesByType('resource').some((r) => r.name.endsWith('zjmud.skills.json')));
    await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
    check('wiki: a delayed old route cannot replace the latest page', newest && /全部页面/.test(await page.locator('main h2').innerText()) && await page.evaluate(() => location.hash === '#/all'));
    await ctx.close();
  }
}
