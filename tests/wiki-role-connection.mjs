// Real minimap message handlers, synthetic LPC replies, disposable browser storage only.
const role = {
  name: '回归角色', gender: '男性', b: {force: 20}, e: {force: 20}, map: {}, a: {},
  s: {qi: 100, eff_qi: 100, max_qi: 100, jing: 100, eff_jing: 100, max_jing: 100,
    neili: 50, jingli: 50, food: 100, water: 100, potential: 20, learned_points: 0},
  p: {combat_exp: 1000, shen: 0, max_neili: 50, max_jingli: 50}
};

async function gameFixture(ctx, base, game) {
  const url = base + game + '/index.html';
  await ctx.route(url, r => r.fulfill({contentType: 'text/html', body: '<!doctype html><html><head><meta charset="utf-8"></head><body>Disposable game responder<script>window.writeToST = window.writeToEX = () => {}; window.statCalls = []; window.MudWasm = {lpc: async (fn, args) => {window.statCalls.push({fn,args}); return JSON.stringify(' + JSON.stringify(role) + ');}};</script><script src="../minimap.js"></script></body></html>'}));
  // The minimap's delayed map fetch is unrelated to this test; no real map/save is needed.
  await ctx.route(base + 'wiki/' + game + '.json', r => r.fulfill({contentType:'application/json',body:'{"rooms":{},"npcs":{},"items":{},"fly":[]}'}));
  const page = await ctx.newPage();
  await page.goto(url);
  await page.waitForFunction(() => !!window.MudMiniMap);
  return page;
}

async function checkRoleLayout(target, width, check, state) {
  const layout = await target.locator('main').evaluate(m => {
    const body = m.querySelector(':scope > .colmain');
    const side = m.querySelector(':scope > .colside, :scope > .colsidetoc');
    return {wrapped: m.classList.contains('cols') && !!body && !!side,
      bodyWidth: body?.getBoundingClientRect().width || 0,
      linksWork: !!side && [...side.querySelectorAll('a[href^="#sec"]')].every(a => !!m.querySelector(a.getAttribute('href')))};
  });
  check('wiki: role ' + state + ' preserves body and TOC structure at ' + width, layout.wrapped && layout.linksWork, layout);
  check('wiki: role ' + state + ' keeps readable body width at ' + width, layout.bodyWidth >= (width >= 1100 ? 600 : 300), layout);
}

export async function wikiRoleConnectionChecks(browser, base, check) {
  for (const width of [390, 1280]) {
    const ctx = await browser.newContext({viewport:{width,height:844},serviceWorkers:'block'});
    const page = await ctx.newPage(), errors = [];
    ctx.on('page', p => p.on('pageerror', e => errors.push(String(e))));
    page.on('pageerror', e => errors.push(String(e)));
    try {
      await page.goto(base + 'wiki/?g=zjmud#/me');
      await page.waitForSelector('#mewait');
      const text = await page.locator('main').innerText();
      check('wiki: standalone role guidance permits same-origin tabs without simultaneous opening at ' + width, /独立标签页也可以连接/.test(text) && /存储分区/.test(text) && /协议、主机和端口/.test(text) && /不要求两个页面同时打开/.test(text) && !/同一次打开的页面/.test(text));
      check('wiki: mobile role guidance explains suspension rather than requiring one tab at ' + width, /不是必须在同一个标签页/.test(text) && /暂停/.test(text) && /postMessage/.test(text) && /BroadcastChannel/.test(text));
      check('wiki: role guidance explains retained snapshots and no server upload at ' + width, /关闭游戏不会清空/.test(text) && /内存快照/.test(text) && /不把角色数据上传服务器/.test(text) && !/关掉游戏窗口就什么都没有/.test(text));
      check('wiki: disconnected role guidance stays within viewport at ' + width, await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1));
      check('wiki: disconnected role game address uses current game at ' + width, await page.locator('main button[data-copy]').getAttribute('data-copy') === base + 'zjmud/');
      await page.waitForFunction(() => /没有一个开着的游戏窗口回应/.test(document.querySelector('#mewait')?.textContent || ''));
      await checkRoleLayout(page, width, check, 'timeout');
      await page.goto(base + 'wiki/index.html?g=zjrogue#/me');
      await page.waitForSelector('#mewait');
      check('wiki: role game address also follows selected game from index.html at ' + width, await page.locator('main button[data-copy]').getAttribute('data-copy') === base + 'zjrogue/');

      // Game and wiki are opened separately. The real game-side giveStats handles the request.
      const game = await gameFixture(ctx, base, 'zjmud');
      await page.goto(base + 'wiki/?g=zjmud#/me');
      await page.waitForFunction(() => document.querySelector('main h2')?.textContent === '回归角色');
      check('wiki: separate same-origin tab receives role through real minimap handler at ' + width, await game.evaluate(() => statCalls.some(x => x.fn === 'mudwasm_stats' && x.args.length === 0)));
      const connected = await page.locator('main').innerText();
      check('wiki: connected role identifies snapshot and game-closure limitations at ' + width, /最近一次读取的角色快照/.test(connected) && /不会随游戏实时更新/.test(connected) && /关闭游戏也不会自动清空/.test(connected) && /需要游戏页面回应/.test(connected));
      await checkRoleLayout(page, width, check, 'reply');
      check('wiki: role reply retains scroll wrappers around skill tables at ' + width, await page.locator('main table').evaluateAll(tables => tables.length > 0 && tables.every(t => t.parentElement.classList.contains('tw'))));
      await game.close();
      await page.goto(base + 'wiki/?g=zjmud#/skills');
      await page.waitForFunction(() => /武功/.test(document.querySelector('main h2')?.textContent || ''));
      await page.goto(base + 'wiki/?g=zjmud#/me');
      await page.waitForFunction(() => document.querySelector('main h2')?.textContent === '回归角色');
      check('wiki: navigating back after game closes retains last received role at ' + width, /关闭游戏也不会自动清空/.test(await page.locator('main').innerText()));
      await page.reload();
      await page.waitForSelector('#mewait');
      check('wiki: full wiki reload discards its in-memory role snapshot at ' + width, await page.locator('main h2').innerText() === '我的角色');

      // Existing embedded postMessage path must remain usable too.
      const embeddedGame = await gameFixture(ctx, base, 'zjmud');
      await embeddedGame.evaluate(() => MudMiniMap.wiki(''));
      const frame = embeddedGame.frameLocator('iframe');
      await frame.locator('main h2').waitFor();
      await embeddedGame.locator('iframe').evaluate(f => {f.contentWindow.location.hash = '#/me';});
      await frame.locator('main h2').filter({hasText:'回归角色'}).waitFor();
      check('wiki: embedded role still uses real game-side postMessage response at ' + width, await embeddedGame.evaluate(() => statCalls.some(x => x.fn === 'mudwasm_stats')));
      check('wiki: connected role stays within viewport at ' + width, await frame.locator('html').evaluate(el => el.scrollWidth <= el.clientWidth + 1));
      check('wiki: role connection checks have no page errors at ' + width, !errors.length, errors);
    } finally {await ctx.close();}
  }
  // A different selected game's channel must not supply this role page.
  const ctx = await browser.newContext({serviceWorkers:'block'});
  try {
    await gameFixture(ctx, base, 'zjrogue');
    const page = await ctx.newPage();
    await page.goto(base + 'wiki/?g=zjmud#/me');
    await page.waitForFunction(() => /没有一个开着的游戏窗口回应/.test(document.querySelector('#mewait')?.textContent || ''));
    check('wiki: a different game channel cannot populate the current role page', await page.locator('main h2').innerText() === '我的角色');
  } finally {await ctx.close();}
}
