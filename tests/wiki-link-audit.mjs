// 页面里的内部链接必须指到实际存在的条目；数据键与 URL 编码不一致时，先在这里暴露。
export async function wikiLinkAuditChecks(browser, base, check) {
  const json = async (file) => { const r = await fetch(base + 'wiki/' + file); if (!r.ok) throw new Error(file + ' HTTP ' + r.status); return r.json(); };
  const [{items}, {skills}, {npcs}, rooms, meta, main] = await Promise.all([
    json('zjmud.items.json'), json('zjmud.skills.json'), json('zjmud.npcs.json'), json('zjmud.rooms.json'), json('zjmud.meta.json'), json('zjmud.json'),
  ]);
  const marks = new Set();
  for (const k of ['markSrc', 'markUse', 'markStep']) for (const x of Object.keys(main[k] || {})) marks.add(x);
  const sets = {
    item: new Set(Object.keys(items)), npc: new Set(Object.keys(npcs)), skill: new Set(Object.keys(skills)),
    room: new Set(Object.keys(rooms)), fam: new Set(Object.keys(meta.fams || {})), region: new Set(Object.keys(meta.regions || {})),
    place: new Set(Object.keys(meta.scenes || {})), atlas: new Set(Object.keys(meta.regions || {})),
    line: new Set(Object.keys(npcs)), net: new Set(Object.keys(npcs)), mark: marks,
  };
  const pick = (arr, n) => arr.filter((_, i) => i % Math.max(1, Math.floor(arr.length / n)) === 0).slice(0, n);
  const routes = ['/', '/stats', '/npcs', '/items', '/rooms', '/fams', '/shops', '/find', '/atlas', '/place', '/quest', '/story', '/ask', '/net', '/line', '/fuben', '/power', '/learn', '/mark'];
  for (const k of pick(Object.keys(items), 10)) routes.push('/item/' + encodeURIComponent(k));
  for (const k of pick(Object.keys(npcs), 10)) routes.push('/npc/' + encodeURIComponent(k));
  for (const k of pick(Object.keys(rooms), 10)) routes.push('/room/' + encodeURIComponent(k));
  for (const k of pick(Object.keys(skills), 6)) routes.push('/skill/' + encodeURIComponent(k));
  const ctx = await browser.newContext({viewport: {width: 390, height: 844}, serviceWorkers: 'block'}), page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const broken = new Map();
  try {
    for (const route of routes) {
      await page.goto(base + 'wiki/?g=zjmud#' + route);
      await page.waitForFunction(() => !!document.querySelector('main'), null, {timeout: 15000});
      await page.waitForTimeout(1200);
      const hrefs = await page.evaluate(() => [...document.querySelectorAll('main a[href^="#/"]')].map((a) => a.getAttribute('href')));
      for (const h of hrefs) {
        const m = /^#\/([a-z]+)\/([^?#]+)/.exec(h);
        if (!m || !sets[m[1]]) continue;
        let key;
        try { key = decodeURIComponent(m[2]); } catch { continue; }
        if (!sets[m[1]].has(key)) {
          const id = m[1] + ' ' + key;
          broken.set(id, (broken.get(id) || 0) + 1);
        }
      }
    }
    check('wiki: sampled internal links point at existing items, people, rooms, skills, families and marks',
      broken.size === 0, [...broken.entries()].slice(0, 6));
    // 商店总览卡片自己就是链接，里面的货单预览不能是链接，否则浏览器会把卡片拆成几块。
    await page.goto(base + 'wiki/?g=zjmud#/shops');
    await page.waitForSelector('main .cards2 a');
    const shopCards = await page.evaluate(() => {
      const box = document.querySelector('main .cards2');
      const kids = [...box.children];
      return {
        kids: kids.length,
        anchors: kids.filter((e) => e.tagName === 'A').length,
        nested: box.querySelectorAll('a a').length,
        separators: kids.filter((e) => e.tagName !== 'A').length,
        first: (kids[0]?.textContent || '').trim(),
      };
    });
    check('wiki: shop region cards keep their goods preview inside one link',
      shopCards.kids > 5 && shopCards.anchors === shopCards.kids && shopCards.nested === 0 && shopCards.separators === 0 && /家/.test(shopCards.first), shopCards);
    await page.goto(base + 'wiki/?g=zjmud#/shops/city');
    await page.waitForSelector('table.shop-list tbody tr:nth-child(2)', {state: 'attached', timeout: 15000});
    const shopRow = await page.evaluate(() => {
      const row = document.querySelector('table.shop-list tbody tr:nth-child(2)');
      const [name, , goods] = row.cells;
      const r = row.getBoundingClientRect();
      return {
        block: getComputedStyle(row).display,
        nameHeight: name.getBoundingClientRect().height,
        goodsRatio: goods.getBoundingClientRect().width / r.width,
        inside: [...row.cells].every((c) => c.getBoundingClientRect().right <= r.right + 0.5),
        scroll: row.closest('.tw').scrollWidth - row.closest('.tw').clientWidth,
      };
    });
    check('wiki: mobile city shop rows stack instead of squeezing merchant names',
      shopRow.block === 'block' && shopRow.nameHeight < 30 && shopRow.goodsRatio > 0.8 && shopRow.inside && shopRow.scroll <= 1, shopRow);
    // 门派卡片的经验条要真的是一条细线，不能把整张卡片涂满。
    await page.goto(base + 'wiki/?g=zjmud#/fams');
    await page.waitForSelector('.famcard .bar', {timeout: 15000});
    const famBars = await page.evaluate(() => [...document.querySelectorAll('.famcard .bar')].slice(0, 8).map((b) => {
      const r = b.getBoundingClientRect(), i = b.querySelector('i')?.getBoundingClientRect();
      return {h: Math.round(r.height), w: Math.round(r.width), ih: i ? Math.round(i.height) : null, iw: i ? Math.round(i.width) : null};
    }));
    check('wiki: family cards keep a thin experience bar',
      famBars.length > 5 && famBars.every((x) => x.h >= 5 && x.h <= 7 && x.ih <= 7 && x.iw <= x.w + 1), famBars);
    const famPower = await page.evaluate(() => {
      const bars = [...document.querySelectorAll('.powerbar')].slice(0, 8).map((b) => {
        const r = b.getBoundingClientRect(), i = b.querySelector('i').getBoundingClientRect();
        return {h: Math.round(r.height), w: Math.round(r.width), iw: Math.round(i.width)};
      });
      const row = document.querySelector('table.fam-power tbody tr:nth-child(2)');
      const [name, , , bar, top] = row.cells;
      const rr = row.getBoundingClientRect();
      return {
        bars,
        block: getComputedStyle(row).display,
        nameHeight: name.getBoundingClientRect().height,
        barRatio: bar.getBoundingClientRect().width / rr.width,
        topAlign: getComputedStyle(top).textAlign,
        topInside: top.getBoundingClientRect().right <= rr.right + 0.5,
        scroll: row.closest('.tw').scrollWidth - row.closest('.tw').clientWidth,
      };
    });
    check('wiki: family power bars render and stack into mobile cards',
      famPower.bars.length > 5 && famPower.bars.every((x) => x.h >= 5 && x.h <= 7 && x.iw > 0 && x.iw <= x.w + 1) &&
      famPower.block === 'block' && famPower.nameHeight < 30 && famPower.barRatio > 0.7 && famPower.topAlign === 'left' &&
      famPower.topInside && famPower.scroll <= 1, famPower);
    await page.goto(base + 'wiki/?g=zjmud#/net');
    await page.waitForSelector('table.net-list tbody tr:nth-child(2)', {state: 'attached', timeout: 15000});
    const netRow = await page.evaluate(() => {
      const row = document.querySelector('table.net-list tbody tr:nth-child(2)');
      const [from, to, marks] = row.cells;
      const rr = row.getBoundingClientRect();
      return {
        block: getComputedStyle(row).display,
        sameLine: Math.abs(from.getBoundingClientRect().top - to.getBoundingClientRect().top) < 4,
        markRatio: marks.getBoundingClientRect().width / rr.width,
        markInside: marks.getBoundingClientRect().right <= rr.right + 0.5,
        scroll: row.closest('.tw').scrollWidth - row.closest('.tw').clientWidth,
      };
    });
    check('wiki: mobile relation rows put both names on one line and marks below',
      netRow.block === 'block' && netRow.sameLine && netRow.markRatio > 0.8 && netRow.markInside && netRow.scroll <= 1, netRow);
    await page.goto(base + 'wiki/?g=zjmud#/gates');
    await page.waitForSelector('table.gate-list tbody tr:nth-child(2)', {state: 'attached', timeout: 15000});
    const gateRow = await page.evaluate(() => {
      const row = document.querySelector('table.gate-list tbody tr:nth-child(2)');
      const [room, , msg] = row.cells;
      const rr = row.getBoundingClientRect();
      return {
        block: getComputedStyle(row).display,
        roomHeight: room.getBoundingClientRect().height,
        msgRatio: msg.getBoundingClientRect().width / rr.width,
        inside: [...row.cells].every((c) => c.getBoundingClientRect().right <= rr.right + 0.5),
        scroll: row.closest('.tw').scrollWidth - row.closest('.tw').clientWidth,
      };
    });
    check('wiki: mobile gate rows stack into cards with the full message',
      gateRow.block === 'block' && gateRow.roomHeight < 30 && gateRow.msgRatio > 0.8 && gateRow.inside && gateRow.scroll <= 1, gateRow);
    await page.goto(base + 'wiki/?g=zjmud#/events');
    await page.waitForSelector('table.event-list tbody tr:nth-child(2)', {state: 'attached', timeout: 15000});
    const eventRow = await page.evaluate(() => {
      const row = document.querySelector('table.event-list tbody tr:nth-child(2)');
      const [when, where] = row.cells;
      const rr = row.getBoundingClientRect();
      return {
        block: getComputedStyle(row).display,
        whenHeight: when.getBoundingClientRect().height,
        whereRatio: where.getBoundingClientRect().width / rr.width,
        pathHeight: where.querySelector('code')?.getBoundingClientRect().height,
        inside: [...row.cells].every((c) => c.getBoundingClientRect().right <= rr.right + 0.5),
        scroll: row.closest('.tw').scrollWidth - row.closest('.tw').clientWidth,
      };
    });
    check('wiki: mobile event rows keep the source path on one line',
      eventRow.block === 'block' && eventRow.whenHeight < 30 && eventRow.whereRatio > 0.8 && eventRow.pathHeight < 30 &&
      eventRow.inside && eventRow.scroll <= 1, eventRow);
    const scopes = await page.evaluate(() => [...document.querySelectorAll('main table')].map((t) => ({
      cls: t.className || t.id, n: t.querySelectorAll('tr:first-child th').length,
      all: [...t.querySelectorAll('tr:first-child th')].every((th) => th.scope === 'col'),
    })).filter((x) => x.n));
    check('wiki: table header cells are marked as column headers',
      scopes.length > 0 && scopes.every((x) => x.all), scopes.slice(0, 5));
    check('wiki: the sampled link pages have no page errors', errors.length === 0, errors.slice(0, 2));
  } finally { await ctx.close(); }
}
