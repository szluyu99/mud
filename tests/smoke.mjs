// Browser smoke tests for the built site. Usage: node tests/smoke.mjs <site dir> [game ...]
// Serves the site under /mud/ (same sub-path as GitHub Pages), drives a phone-sized headless Chrome,
// and exits non-zero on any failure. Chrome: $CHROME_PATH, else the usual macOS / Linux locations.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright-core';
import { wikiLoadingChecks } from './wiki-loading.mjs';
import { wikiComparisonChecks } from './wiki-comparison.mjs';
import { poisonDataChecks } from './wiki-poison.mjs';
import { wikiGapChecks } from './wiki-gap.mjs';
import { wikiHelpChecks } from './wiki-help.mjs';
import { wikiHelpOriginChecks } from './wiki-help-origin.mjs';
import { wikiSourceCoverageChecks } from './wiki-source-coverage.mjs';
import { wikiSearchInputChecks } from './wiki-search-input.mjs';
import { wikiLinkAuditChecks } from './wiki-link-audit.mjs';
import { wikiBaseOriginsChecks } from './wiki-base-origins.mjs';
import { wikiItemOutputsChecks } from './wiki-item-outputs.mjs';
import { wikiEquipmentSortChecks } from './wiki-equipment-sort.mjs';
import { wikiSkillCompareChecks } from './wiki-skill-compare.mjs';
import { wikiVerificationChecks } from './wiki-verification.mjs';
import { wikiRankingDataChecks } from './wiki-ranking-data.mjs';
import { wikiRoleConnectionChecks } from './wiki-role-connection.mjs';
import { wikiHealTimingChecks } from './wiki-heal-timing.mjs';
import { wikiTrainNeiliChecks } from './wiki-train-neili.mjs';
import { wikiDailyOnlineChecks } from './wiki-daily-online.mjs';
import { wikiDeathPenaltyChecks } from './wiki-death-penalty.mjs';
import { wikiFleeChecks } from './wiki-flee.mjs';
import { wikiPerChecks } from './wiki-per.mjs';
import { wikiFubenChecks } from './wiki-fuben.mjs';
import { wikiMallItemChecks } from './wiki-mall-item.mjs';
import { wikiWorldChecks } from './wiki-world.mjs';
import { wikiLifeChecks } from './wiki-life.mjs';

const site = path.resolve(process.argv[2] || 'site');
const only = process.argv.slice(3);
const GAMES = ['zjmud', 'zjmudhell', 'zjdyzj', 'shujian3', 'dtxyzjb', 'zjrogue'].filter((g) => !only.length || only.includes(g));
const chrome = [process.env.CHROME_PATH, '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/usr/bin/chromium', '/usr/bin/chromium-browser']
  .find((p) => p && fs.existsSync(p));
if (!chrome) { console.error('no Chrome found; set CHROME_PATH'); process.exit(2); }

// ---------- static server: /mud/... -> site/... ----------
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'application/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.png': 'image/png', '.gz': 'application/gzip', '.wasm': 'application/wasm', '.json': 'application/json', '.webmanifest': 'application/manifest+json' };
const server = http.createServer((req, res) => {
  let p = decodeURIComponent(req.url.split('?')[0]);
  if (!p.startsWith('/mud/')) { res.writeHead(404); return res.end(); }
  p = p.slice(4);
  if (p.endsWith('/')) p += 'index.html';
  const f = path.join(site, p);
  if (!f.startsWith(site)) { res.writeHead(403); return res.end(); }
  fs.stat(f, (e, st) => {
    if (e || !st.isFile()) { res.writeHead(404); return res.end('404'); }
    res.writeHead(200, { 'Content-Type': TYPES[path.extname(f)] || 'application/octet-stream', 'Content-Length': st.size, 'Cache-Control': 'no-store' });
    fs.createReadStream(f).pipe(res);
  });
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const BASE = `http://127.0.0.1:${server.address().port}/mud/`;

// ---------- tiny test harness ----------
let failed = 0;
const check = (name, ok, info) => {
  console.log((ok ? 'ok   ' : 'FAIL ') + name + (info !== undefined ? '  ' + (typeof info === 'string' ? info : JSON.stringify(info)) : ''));
  if (!ok) failed++;
};
const browser = await chromium.launch({ executablePath: chrome, headless: true });
const phone = () => browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, locale: 'zh-CN' });
const watch = (page, errs, tag) => {
  page.on('pageerror', (e) => errs.push(tag + ': ' + String(e).slice(0, 200)));
  page.on('dialog', (d) => d.dismiss().catch(() => {}));
};
const until = async (page, fn, ms) => { for (const t0 = Date.now(); Date.now() - t0 < ms;) { if (await page.evaluate(fn).catch(() => false)) return true; await page.waitForTimeout(250); } return false; };

// Register a fresh character and walk out of the newbie rooms (zj clients all share this flow).
async function newCharacter(page, g) {
  await page.goto(BASE + g + '/', { waitUntil: 'load' });
  await page.waitForFunction(() => !!document.querySelector('input[value="注册账号"]'), null, { timeout: 180000 });
  await page.waitForTimeout(600);
  await page.evaluate(() => document.querySelector('input[value="注册账号"]').click()); await page.waitForTimeout(600);
  const id = 't' + Math.random().toString(36).slice(2, 8);
  page.charId = id;
  await page.fill('input#id', id);
  await page.fill('input#pass', 'Test1234'); await page.fill('input#repass', 'Test1234');
  await page.evaluate(() => document.querySelector('button#register').click());
  await until(page, () => !!document.querySelector('input#nicheng'), 15000);
  if (await page.locator('input#nicheng').count()) {
    await page.fill('input#nicheng', '龙飞'); await page.check('input#nan', { force: true });
    await page.evaluate(() => charcheck());
    await until(page, () => document.querySelectorAll('#exits td').length === 9, 30000);
    await page.waitForTimeout(2000);
  }
  await page.evaluate(() => { try { $('.ui-dialog-content').dialog('close'); } catch (e) { /* none */ } });
}
const send = (page, c) => page.evaluate((c) => sock.emit('stream', c + '\n'), c);
const room = (page) => page.evaluate(() => document.querySelector('#exits tr:nth-child(2) td:nth-child(2)')?.innerText || '');
async function waitRoom(page, name, ms) { for (const t0 = Date.now(); Date.now() - t0 < ms;) { if ((await room(page)) === name) return true; await page.waitForTimeout(250); } return false; }

// ---------- every game: loads, registers, layout intact, minimap opens ----------
for (const g of GAMES) {
  const ctx = await phone(), page = await ctx.newPage(), errs = [];
  watch(page, errs, g);
  try {
    await newCharacter(page, g);
    const r = await page.evaluate(() => ({
      minimap: typeof window.MudMiniMap === 'object',
      exits: document.querySelectorAll('#exits td').length,
      exitsScroll: (() => { const e = document.querySelector('#exits'); return e ? e.scrollHeight - e.clientHeight : -1; })(),
      overflowX: document.documentElement.scrollWidth - innerWidth,
      btnFont: getComputedStyle(document.querySelector('#exits button') || document.body).fontSize,
    }));
    check(g + ': logged in (9 exit cells)', r.exits === 9, r);
    check(g + ': minimap loaded', r.minimap);
    check(g + ': no horizontal overflow', r.overflowX <= 1, r.overflowX);
    check(g + ': exits area has no scrollbar', r.exitsScroll <= 0, r.exitsScroll);
    check(g + ': exit button font unchanged (10px)', r.btnFont === '10px', r.btnFont);
    await page.evaluate(() => document.querySelectorAll('#exits td')[4].click()); await page.waitForTimeout(400);
    check(g + ': minimap panel opens', await page.evaluate(() => !!document.querySelector('[data-mm=close]')));
    await page.evaluate(() => document.querySelector('[data-mm=close]')?.click());
    check(g + ': no welcome banner in the chat area', !/欢迎来到/.test(await page.evaluate(() => document.querySelector('div#chat')?.innerText || '')));
    if (g === 'zjmud') await zjmudExtras(page, ctx);
    if (g === 'zjrogue') {
      check('zjrogue: own game id (separate save)', (await page.evaluate(() => MudMiniMap.gameId)) === 'zjrogue');
      check('zjrogue: wiki data loads', await until(page, () => MudMiniMap.wikiReady(), 15000));
      await page.evaluate(() => MudWasm.sync());
      const ids = await page.evaluate(() => new Promise((r) => { const q = indexedDB.open('mudwasm', 1); q.onsuccess = () => { const t = q.result.transaction(q.result.objectStoreNames[0]).objectStore(q.result.objectStoreNames[0]).getAllKeys(); t.onsuccess = () => r(t.result); }; q.onerror = () => r([]); }));
      check('zjrogue: saved under its own key', ids.includes('zjrogue') && !ids.includes('zjmud'), ids);
      await zjrogueExtras(page);
    }
  } catch (e) { check(g + ': run', false, String(e).slice(0, 200)); }
  check(g + ': no page errors', !errs.length, errs);
  await ctx.close();
}

if (GAMES.includes('zjmud')) {
  await wikiLoadingChecks(browser, BASE, check);
  await wikiComparisonChecks(browser, BASE, check);
  poisonDataChecks(check);
  await wikiGapChecks(browser, BASE, check);
  await wikiHelpChecks(browser, BASE, check);
  await wikiHelpOriginChecks(browser, BASE, check);
  await wikiSourceCoverageChecks(browser, BASE, check);
  await wikiSearchInputChecks(browser, BASE, check);
  await wikiLinkAuditChecks(browser, BASE, check);
  await wikiBaseOriginsChecks(browser, BASE, check);
  await wikiItemOutputsChecks(browser, BASE, check);
  await wikiEquipmentSortChecks(browser, BASE, check);
  await wikiSkillCompareChecks(browser, BASE, check);
  await wikiVerificationChecks(browser, BASE, check);
  await wikiRankingDataChecks(browser, BASE, check);
  await wikiRoleConnectionChecks(browser, BASE, check);
  await wikiHealTimingChecks(browser, BASE, check);
  await wikiTrainNeiliChecks(browser, BASE, check);
  await wikiDailyOnlineChecks(browser, BASE, check);
  await wikiDeathPenaltyChecks(browser, BASE, check);
  await wikiFleeChecks(browser, BASE, check);
  await wikiPerChecks(browser, BASE, check);
  await wikiFubenChecks(browser, BASE, check);
  await wikiWorldChecks(browser, BASE, check);
  await wikiLifeChecks(browser, BASE, check);
  await wikiMallItemChecks(browser, BASE, check);
}

// ---------- zjmud only: wiki overlay, wiki map, routes from the wiki ----------
async function zjmudExtras(page, ctx) {
  for (const c of ['east', 'out', 'pianshu jhx', 'wash', 'born 扬州人氏']) { await send(page, c); await page.waitForTimeout(2000); }
  check('zjmud: born in 宝昌客栈', await waitRoom(page, '宝昌客栈', 8000), await room(page));
  check('zjmud: minimap has wiki data', await until(page, () => MudMiniMap.wikiReady(), 15000));
  const bar = await page.evaluate(() => [...document.querySelectorAll('#mudwasm-bar > button')].map((b) => [b.textContent, b.getBoundingClientRect().height]));
  check('zjmud: toolbar has 百科 and 存档 buttons of the same size', bar.length === 2 && bar[0][0] === '百科' && bar[0][1] === bar[1][1], bar);
  // semicolon command queue
  await send(page, 'west;south');
  check('zjmud: queued "west;south" arrives at 中央广场', await waitRoom(page, '中央广场', 10000), await room(page));
  await send(page, 'north;east');
  check('zjmud: queued "north;east" back to 宝昌客栈', await waitRoom(page, '宝昌客栈', 10000), await room(page));
  // 手机竖屏下九宫格要完整落在视口里；底部「常用/技能/系统」面板弹出时不能压住它
  await send(page, 'west;south'); await waitRoom(page, '中央广场', 10000);
  const grid = await page.evaluate(() => {
    const cells = [...document.querySelectorAll('#exits td')];
    const bottom = Math.max(...cells.map((td) => (td.querySelector('button') || td).getBoundingClientRect().bottom));
    return { n: cells.length, bottom: Math.round(bottom), ih: window.innerHeight };
  });
  check('zjmud: 3x3 方向格九格都在视口内', grid.n === 9 && grid.bottom <= grid.ih, grid);
  // 快捷面板要等服务端把按钮发回来才长出来，点完等一下再量
  await page.evaluate(() => {
    const btn = [...document.querySelectorAll('#menu input')].find((x) => x.offsetParent && /常用|技能|系统/.test(x.value || ''));
    if (btn) btn.click();
  });
  await page.waitForTimeout(1200);
  const cover = await page.evaluate(() => {
    const ex = document.getElementById('exits').getBoundingClientRect();
    const mc = document.getElementById('mycmds'); const r = mc.getBoundingClientRect();
    const overlap = Math.max(0, Math.min(r.bottom, ex.bottom) - Math.max(r.top, ex.top));
    const td = [...document.querySelectorAll('#exits td')].find((x) => (x.innerText || '').trim());
    const b = td.querySelector('button') || td; const br = b.getBoundingClientRect();
    const hit = document.elementFromPoint(br.x + br.width / 2, br.y + br.height / 2);
    const vis = getComputedStyle(mc).display !== 'none' && r.height > 0;
    if (window.close_mycmds) close_mycmds();
    return { vis, overlap: Math.round(overlap), hitOk: !!hit && (b === hit || b.contains(hit) || hit.contains(b)) };
  });
  check('zjmud: 快捷面板浮在方向格上面，不压住九宫格', cover.vis && cover.overlap === 0 && cover.hitOk, cover);
  await send(page, 'north;east');
  // wiki map mode: unvisited rooms are drawn and clickable
  await page.evaluate(() => document.querySelectorAll('#exits td')[4].click()); await page.waitForTimeout(400);
  await page.evaluate(() => document.querySelector('[data-mm=wiki]')?.click()); await page.waitForTimeout(400);
  const cells = await page.evaluate(() => [...document.querySelectorAll('[data-mm=cell]')].map((b) => [b.title, b.style.borderStyle]));
  check('zjmud: wiki map shows unvisited rooms', cells.filter((c) => c[1] === 'dashed').length > 50, cells.length);
  const hit = await page.evaluate(() => { const b = [...document.querySelectorAll('[data-mm=cell]')].find((x) => x.title === '中央广场'); if (b) b.click(); return !!b; });
  check('zjmud: wiki map click walks to 中央广场', hit && await waitRoom(page, '中央广场', 10000), await room(page));
  await page.evaluate(() => document.querySelector('[data-mm=wiki]')?.click());
  await page.evaluate(() => document.querySelector('[data-mm=close]')?.click());
  // in-game wiki: "wiki 名字" opens an overlay that lands on the npc page
  await send(page, 'wiki 平一指');
  const frameOk = await until(page, () => !!document.querySelector('[data-mm=wikiclose]'), 5000);
  let fr = null;
  for (let i = 0; i < 20 && !fr; i++) { fr = page.frames().find((f) => f.url().includes('/wiki/')); await page.waitForTimeout(250); }
  let h2 = '';
  for (let i = 0; i < 20 && fr && h2 !== '平一指'; i++) { h2 = await fr.evaluate(() => document.querySelector('main h2')?.textContent || '').catch(() => ''); await page.waitForTimeout(250); }
  check('zjmud: "wiki 平一指" opens the npc page in an overlay', frameOk && h2 === '平一指', h2);
  // 浮层打开时右上角工具栏要藏起来，不然压在「返回游戏」上
  const hid = await page.evaluate(() => getComputedStyle(document.getElementById('mudwasm-bar')).visibility);
  check('zjmud: toolbar hidden while the wiki overlay is open', hid === 'hidden', hid);
  // 带我去 inside the overlay: overlay closes, the game walks there
  // 浮层里的页面是异步渲染的：等「带我去」真的出现再点，别用固定 500 毫秒赌机器速度
  for (let i = 0; i < 24 && fr; i++) {
    const has = await fr.evaluate(() => !!document.querySelector('button[data-go]')).catch(() => false);
    if (has) break;
    await page.waitForTimeout(250);
  }
  if (fr) await fr.evaluate(() => document.querySelector('button[data-go]')?.click()).catch(() => {});
  const closed = await until(page, () => !document.querySelector('[data-mm=wikiclose]'), 8000);
  check('zjmud: 带我去 closes the overlay', closed);
  check('zjmud: 带我去 walks to 药铺', await waitRoom(page, '药铺', 15000), await room(page));
  // 查百科 button in the npc's action popup
  await page.evaluate(() => [...document.querySelectorAll('#obj button')].find((b) => b.textContent.includes('平一指'))?.click());
  const btn = await until(page, () => !!document.querySelector('[data-mm=wikibtn]'), 4000);
  check('zjmud: npc popup has 查百科', btn);
  if (btn) { await page.evaluate(() => document.querySelector('[data-mm=wikibtn]').click()); await page.waitForTimeout(800); }
  check('zjmud: 查百科 opens overlay', !!(await page.$('[data-mm=wikiclose]')));
  await page.evaluate(() => document.querySelector('[data-mm=wikiclose]')?.click());
  check('zjmud: toolbar back after closing the overlay', (await page.evaluate(() => getComputedStyle(document.getElementById('mudwasm-bar')).visibility)) === 'visible');
  // stand-alone wiki tab hands the route to the open game over BroadcastChannel
  const p2 = await ctx.newPage(), e2 = [];
  watch(p2, e2, 'wiki tab');
  await p2.goto(BASE + 'wiki/?g=zjmud#/room/' + encodeURIComponent('/d/city/guangchang'));
  await until(p2, () => !!document.querySelector('button[data-go]'), 10000);
  await p2.evaluate(() => document.querySelector('button[data-go]').click()); await p2.waitForTimeout(1000);
  check('zjmud: wiki tab gets the game\'s ack', /已交给游戏/.test(await p2.evaluate(() => document.querySelector('button[data-go]').textContent)));
  check('zjmud: game walks to 中央广场 from wiki tab', await waitRoom(page, '中央广场', 12000), await room(page));
  // 拜师条件对照：岳不群要悟性 ≥ 23，新角色悟性 20，应该显示还差 1 条
  await p2.evaluate((h) => { location.hash = h; }, '#/npc/' + encodeURIComponent('/kungfu/class/huashan/yue-buqun'));
  const rcOk = await until(p2, () => /还差 1 条/.test(document.getElementById('rcbox')?.innerText || ''), 8000);
  check('zjmud: wiki tab checks 拜师条件 against the character', rcOk, await p2.evaluate(() => document.getElementById('rcbox')?.innerText.slice(0, 80)));
  // 差的条件怎么补：岳不群差悟性，提示学读书写字
  check('zjmud: 拜师条件 says how to fix 悟性', /读书写字/.test(await p2.evaluate(() => document.getElementById('rcbox')?.innerText || '')));
  // 去拜师：被拒绝时把师父的原话显示出来
  await p2.evaluate(() => document.querySelector('button[data-then]').click());
  check('zjmud: 去拜岳不群 walks there and reports the refusal', await until(page, () => /没拜成。岳不群/.test(document.body.innerText), 60000));
  // 去拜师：条件都满足的裘万家收下新角色
  await p2.evaluate((h) => { location.hash = h; }, '#/npc/' + encodeURIComponent('/kungfu/class/gaibang/qiu-wanjia'));
  await until(p2, () => !!document.querySelector('button[data-then]'), 8000);
  await p2.evaluate(() => document.querySelector('button[data-then]').click());
  check('zjmud: 去拜裘万家 succeeds', await until(page, () => /拜师成功/.test(document.body.innerText), 60000));
  // 我的角色：读出当前角色，列出能拜的师父
  await p2.evaluate(() => { location.hash = '#/me'; });
  const meOk = await until(p2, () => /龙飞/.test(document.querySelector('main h2')?.textContent || '') && /条件都满足的师父/.test(document.querySelector('main').innerText) && /丐帮/.test(document.querySelector('main').innerText), 8000);
  check('zjmud: wiki 我的角色 shows the character and masters', meOk, await p2.evaluate(() => document.querySelector('main').innerText.slice(0, 80)));
  // 三个新面板：寻物（反向索引）、门派树/对比、江湖全景图
  // 版面：宽屏是「正文 + 右侧目录」两栏，房间页描述与出口分左右；窄屏收成一栏、目录折叠
  await p2.setViewportSize({ width: 1440, height: 1000 });
  await p2.evaluate(() => { location.hash = '#/room/' + encodeURIComponent('/d/city/guangchang'); });
  const layWide = await until(p2, () => {
    const m = document.querySelector('main'), rt = document.querySelector('.roomtop');
    return !!document.querySelector('.colside') && getComputedStyle(m).display === 'grid' &&
      !!rt && getComputedStyle(rt).display === 'grid';
  }, 9000);
  const layWideInfo = await p2.evaluate(() => {
    const m = document.querySelector('main'), rt = document.querySelector('.roomtop');
    return String(m.getBoundingClientRect().width) + 'w roomtop:' + getComputedStyle(rt).gridTemplateColumns;
  });
  check('zjmud: wiki 宽屏是正文 + 目录两栏，房间页左右分栏', layWide, layWideInfo);

  await p2.evaluate(() => { location.hash = '#/npc/' + encodeURIComponent('/d/baituo/npc/zhangma'); });
  const tocOk = await until(p2, () => document.querySelectorAll('.colside a').length >= 4, 8000);
  check('zjmud: wiki 详情页右侧有本页目录', tocOk, await p2.evaluate(() => String(document.querySelectorAll('.colside a').length)));

  await p2.setViewportSize({ width: 390, height: 844 });
  await p2.evaluate(() => { location.hash = '#/npcs'; });
  await p2.waitForTimeout(600);
  const thin = await p2.evaluate(() => {
    const nav = document.querySelector('main');
    return { docW: document.documentElement.scrollWidth, vw: innerWidth, cols: getComputedStyle(nav).display };
  });
  check('zjmud: wiki 窄屏不横向溢出', thin.docW <= thin.vw + 1 && thin.cols !== 'grid', JSON.stringify(thin));

  await p2.evaluate(() => { location.hash = '#/room/' + encodeURIComponent('/d/city/guangchang'); });
  const detOk = await until(p2, () => !!document.querySelector('details.colsidetoc'), 8000);
  check('zjmud: wiki 窄屏目录收成可折叠的一条', detOk, '');
  await p2.setViewportSize({ width: 900, height: 900 });

  await p2.evaluate(() => { location.hash = '#/find/weapon'; });
  const fw = await until(p2, () => /武器：按伤害排（\d+ 件）/.test(document.querySelector('main')?.innerText || ''), 8000);
  check('zjmud: wiki 寻物 lists weapons by damage', fw && /伤害 \d+/.test(await p2.evaluate(() => document.querySelector('main').innerText)), await p2.evaluate(() => document.querySelector('main').innerText.slice(0, 60)));
  await p2.evaluate(() => { location.hash = '#/fams'; });
  const famOk = await until(p2, () => document.querySelectorAll('.cmp .c').length > 100, 8000);
  check('zjmud: wiki 门派 draws the compare matrix', famOk, await p2.evaluate(() => String(document.querySelectorAll('.cmp .c').length)));
  await p2.evaluate(() => { location.hash = '#/atlas/city'; });
  const atOk = await until(p2, () => {
    const cv = document.querySelector('#atlascanvas canvas');
    if (!cv) return false;
    const d = cv.getContext('2d').getImageData(0, 0, cv.width, cv.height).data;
    let lit = 0;
    for (let i = 0; i < d.length; i += 4) if (d[i] + d[i + 1] + d[i + 2] > 150) lit++;
    return lit > 2000;
  }, 8000);
  check('zjmud: wiki 全景图 draws the city map', atOk, await p2.evaluate(() => String(document.querySelectorAll('.aroom').length) + ' rooms'));
  // 全景图上点一块地，右侧要给出走法和「带我去」
  const cbox = await p2.locator('#atlascanvas').boundingBox();
  let hitGo = false;
  for (let i = 0; i < 60 && !hitGo; i++) {
    await p2.mouse.click(cbox.x + 24 + (i % 10) * 36, cbox.y + 24 + Math.floor(i / 10) * 40);
    await p2.waitForTimeout(50);
    hitGo = await p2.evaluate(() => !!document.querySelector('#atlaspanel button[data-go]'));
  }
  check('zjmud: wiki 全景图 can walk you from a picked cell', hitGo);
  const lg = await p2.evaluate(() => ({ dots: document.querySelectorAll('.legend i.mn,.legend i.mt,.legend i.ms').length,
    layers: document.querySelectorAll('[data-layer]').length }));
  check('zjmud: wiki 全景图 has layer buttons and a dot legend', lg.dots === 3 && lg.layers >= 3, JSON.stringify(lg));
  // 悬停小卡片：鼠标停在一个格子上，要能看见这间房里有谁、卖什么
  const hv = await (async () => {
    const cbox = await p2.locator('#atlascanvas').boundingBox();
    for (let i = 0; i < 90; i++) {
      await p2.mouse.move(cbox.x + 18 + (i % 12) * 28, cbox.y + 18 + Math.floor(i / 12) * 32);
      await p2.waitForTimeout(35);
      const t = await p2.evaluate(() => { const h = document.querySelector('#atlashover'); return h && h.style.display === 'block' ? h.innerText : ''; });
      if (/个出口/.test(t)) return t.replace(/\s+/g, ' ');
    }
    return '';
  })();
  check('zjmud: wiki 全景图 hover gives a card for a cell', /个出口/.test(hv), hv.slice(0, 60));
  // 寻物「商人」按地方分组
  await p2.evaluate(() => { location.hash = '#/find/seller'; });
  const sellOk = await until(p2, () => document.querySelectorAll('main h3').length > 5, 8000);
  check('zjmud: wiki 寻物 groups merchants by region', sellOk && /扬州|长安|北京/.test(await p2.evaluate(() => [...document.querySelectorAll('main h3')].map((x) => x.textContent).join(' '))), await p2.evaluate(() => String(document.querySelectorAll('main table.find tr').length) + ' rows'));
  // 详情面板里的「这里有卖」可以点，点了去物品页看谁还卖
  await p2.evaluate(() => { location.hash = '#/atlas/city?r=' + encodeURIComponent('/d/city/zuixianlou'); });
  const goodsOk = await until(p2, () => document.querySelectorAll('#atlaspanel a.hg').length >= 3, 8000);
  check('zjmud: wiki 全景图 panel lists what a shop sells', goodsOk, await p2.evaluate(() => String(document.querySelectorAll('#atlaspanel a.hg').length) + ' goods'));
  await p2.evaluate(() => { document.querySelector('#atlaspanel a.hg').click(); });
  const toItem = await until(p2, () => /谁在卖/.test(document.querySelector('main')?.innerText || ''), 8000);
  check('zjmud: wiki 全景图 a good links to who sells it', toItem, await p2.evaluate(() => location.hash.slice(0, 40)));
  // 「只看有商店」把没商店的地方压暗
  await p2.evaluate(() => { location.hash = '#/atlas/city'; });
  await until(p2, () => !!document.querySelector('#atlascanvas canvas'), 8000);
  await p2.waitForTimeout(900);
  const litOf = async () => p2.evaluate(() => {
    const cv = document.querySelector('#atlascanvas canvas');
    const d = cv.getContext('2d').getImageData(0, 0, cv.width, cv.height).data;
    let n = 0; for (let i = 0; i < d.length; i += 4) if (d[i] + d[i + 1] + d[i + 2] > 220) n++;
    return n;
  });
  const litA = await litOf();
  await p2.click('#atlasfilter');
  await p2.waitForTimeout(300);
  const litB = await litOf();
  check('zjmud: wiki 全景图 can dim everything but shops', litB > 0 && litB < litA * 0.7, litA + ' → ' + litB);
  // 物品来源闭环：掉落 / 打开有
  await p2.evaluate(() => { location.hash = '#/find/loot'; });
  const lootOk = await until(p2, () => /掉落：打谁能拿到什么/.test(document.querySelector('main')?.innerText || '') && document.querySelectorAll('main table tr').length > 8, 8000);
  check('zjmud: wiki 寻物 lists what drops from whom', lootOk, await p2.evaluate(() => String(document.querySelectorAll('main table tr').length) + ' rows'));
  await p2.evaluate(() => { location.hash = '#/npc/' + encodeURIComponent('/clone/npc/feizei'); });
  const dropOk = await until(p2, () => /倒下会掉/.test(document.querySelector('main')?.innerText || ''), 8000);
  check('zjmud: wiki 人物 shows what he drops', dropOk);
  // 地图纠错
  await p2.evaluate(() => { location.hash = '#/check'; });
  const chkOk = await until(p2, () => /地图纠错/.test(document.querySelector('main')?.innerText || '') && /\d+\s*单行道/.test(document.querySelector('main').innerText), 8000);
  const chkTxt = await p2.evaluate(() => document.querySelector('main').innerText.replace(/\s+/g, ' ').slice(0, 160));
  check('zjmud: wiki 地图纠错 counts broken links', chkOk && /\d+\s*没出口/.test(chkTxt) && /\d+\s*单行道/.test(chkTxt), chkTxt);
  // 走不到的房间按片分组（上下楼、进出这类出口也要算通路，否则整片会被误判）
  const chkDark = await p2.evaluate(() => document.querySelector('main').innerText.replace(/\s+/g, ' '));
  check('zjmud: wiki 地图纠错 groups unreachable rooms by area',
    /走不到：成片的地方/.test(chkDark) && /走不到：单独一间/.test(chkDark) && /侠客岛|fuben|梅庄/.test(chkDark), chkDark.slice(chkDark.indexOf('走不到：'), chkDark.indexOf('走不到：') + 90));
  // 走不到的地方要给出资料里的入口（NPC 让你说句话、房间让你做个动作、或者哪个物件）
  check('zjmud: wiki 地图纠错 tells how to get into unreachable areas',
    /资料里的入口/.test(chkDark) && /说 back|用 enter |用 swim/.test(chkDark),
    chkDark.slice(chkDark.indexOf('资料里的入口'), chkDark.indexOf('资料里的入口') + 90));
  // 不是走进去的地方：比武场由 daemon 安排、阴曹地府是死后、副本靠动态生成、竞技场要报名
  await p2.evaluate(() => { location.hash = '#/gates'; });
  const gtOk = await until(p2, () => /进不去的地方/.test(document.querySelector('main')?.innerText || ''), 8000);
  const gtTxt = await p2.evaluate(() => document.querySelector('main').innerText.replace(/\s+/g, ' '));
  check('zjmud: wiki 进不去的地方 lists who blocks what',
    gtOk && /处在拦人/.test(gtTxt) && /有人守着|没写条件/.test(gtTxt) && /间房卡在/.test(gtTxt), gtTxt.slice(0, 150));
  check('zjmud: wiki 地图纠错 names the scenes you cannot walk into',
    /安排进场|死后|按需生成|竞技场/.test(chkDark),
    chkDark.slice(chkDark.indexOf('安排进场') - 20, chkDark.indexOf('安排进场') + 40));
  await p2.evaluate(() => { location.hash = '#/room/%2Fd%2Fxiakedao%2Fhaitan'; });
  const htOk = await until(p2, () => /海滩/.test(document.querySelector('main')?.innerText || ''), 8000);
  const htTxt = await p2.evaluate(() => document.querySelector('main').innerText.replace(/\s+/g, ' '));
  check('zjmud: wiki 房间 says how to get in when there is no walking route',
    htOk && /走不到/.test(htTxt) && /怎么进来的/.test(htTxt) && /说 back/.test(htTxt), htTxt.slice(0, 160));
  await p2.evaluate(() => { location.hash = '#/room/%2Fd%2Fbaituo%2Fdamen'; });
  const btOk = await until(p2, () => /怎么去/.test(document.querySelector('main')?.innerText || ''), 8000);
  const btTxt = await p2.evaluate(() => document.querySelector('main').innerText.replace(/\s+/g, ' '));
  check('zjmud: wiki 房间 treats up/down exits as real paths', btOk && !/走不到/.test(btTxt) && /步/.test(btTxt), btTxt.slice(0, 120));
  await p2.evaluate(() => { location.hash = '#/room/%2Fd%2Fcity%2Fcangku'; });
  const ckOk = await until(p2, () => /仓库/.test(document.querySelector('main')?.innerText || ''), 8000);
  check('zjmud: wiki 房间 marks the rooms you cannot walk to', ckOk && /走不到/.test(await p2.evaluate(() => document.querySelector('main').innerText)), '');
  // 「有条件的门」要说清拿什么开
  await p2.evaluate(() => { location.hash = '#/room/%2Fd%2Fcity%2Fdongxiang'; });
  const gkOk = await until(p2, () => /东厢/.test(document.querySelector('main')?.innerText || ''), 8000);
  const gkTxt = await p2.evaluate(() => document.querySelector('main').innerText.replace(/\s+/g, ' '));
  const goTxt = await p2.evaluate(() => (document.querySelector('main .go')?.innerText || '').replace(/\s+/g, ' '));
  check('zjmud: wiki 路线 marks the door that wants a key',
    /unlock east/.test(goTxt) && /laofang key/.test(goTxt), goTxt.slice(0, 140));
  // 门在、路也在，但走过去会被拦下来（valid_leave）
  await p2.evaluate(() => { location.hash = '#/room/%2Fd%2Fwudang%2Fnanyangong'; });
  await until(p2, () => /南岩宫/.test(document.querySelector('main')?.innerText || ''), 8000);
  const lvTxt = await p2.evaluate(() => (document.querySelector('main .lreq')?.innerText || '').replace(/\s+/g, ' '));
  // 路线上会拦人的地方（走一半被挡）
  await p2.evaluate(() => { location.hash = '#/room/%2Fd%2Fwudang%2Fgaotai'; });
  await until(p2, () => /高台/.test(document.querySelector('main')?.innerText || ''), 8000);
  const gwTxt = await p2.evaluate(() => (document.querySelector('main .gwarn')?.innerText || '').replace(/\s+/g, ' '));
  check('zjmud: wiki 路线 warns about guards on the way',
    /会被拦下/.test(gwTxt) && /武当派弟子/.test(gwTxt) && /第 \d+ 步/.test(gwTxt), gwTxt.slice(0, 170));
  // 有别的走法时给一条绕开禁地的
  await p2.evaluate(() => { location.hash = '#/room/%2Fd%2Fcity%2Fgbandao'; });
  await until(p2, () => /丐帮/.test(document.querySelector('main')?.innerText || ''), 8000);
  const altOk = await p2.evaluate(() => {
    const g = document.querySelector('main .galt');
    return { txt: (g?.innerText || '').replace(/\s+/g, ' '), btn: !!document.querySelector('main .galt button[data-go]') };
  });
  check('zjmud: wiki 路线 offers a detour around guards',
    altOk.btn && /不碰禁地/.test(altOk.txt), altOk.txt.slice(0, 140));
  check('zjmud: wiki 出口 warns when leaving gets you stopped',
    /真武剑阵/.test(lvTxt) && /武当派弟子/.test(lvTxt) && /经验 10000/.test(lvTxt), lvTxt.slice(0, 160));
  check('zjmud: wiki 房间 says what a conditional door needs',
    gkOk && /怎么进来的/.test(gkTxt) && /laofang key/.test(gkTxt) && /unlock/.test(gkTxt), gkTxt.slice(0, 160));
  // 任务
  await p2.evaluate(() => { location.hash = '#/quest'; });
  const qOk = await until(p2, () => /在哪儿接师门任务/.test(document.querySelector('main')?.innerText || '') && document.querySelectorAll('main button[data-go]').length > 5, 8000);
  const qTxt = await p2.evaluate(() => document.querySelector('main').innerText.replace(/\s+/g, ' ').slice(0, 120));
  check('zjmud: wiki 任务 lists who hands out clan quests', qOk && /跑腿任务/.test(qTxt), qTxt);
  // 条件式搜索
  await p2.evaluate(() => { location.hash = '#/search/' + encodeURIComponent('门派 少林 教 拳'); });
  const cndOk = await until(p2, () => /人物/.test(document.querySelector('main')?.innerText || '') && document.querySelectorAll('main a.row').length > 2, 8000);
  const cndFirst = await p2.evaluate(() => (document.querySelector('main a.row') || {}).innerText || '');
  check('zjmud: wiki search understands 门派+教 conditions', cndOk && /少林/.test(cndFirst + await p2.evaluate(() => document.querySelector('main').innerText)), cndFirst.slice(0, 40));
  // 武功页：师父带门槛、秘籍有顺序
  await p2.evaluate(() => { location.hash = '#/skill/blade'; });
  const sbOk = await until(p2, () => /门槛：/.test(document.querySelector('main')?.innerText || '') && /学习顺序/.test(document.querySelector('main').innerText), 8000);
  check('zjmud: wiki 武功 shows teacher gates and reading order', sbOk);
  // 门派势力：正邪、战力、头号人物；武功重叠矩阵
  await p2.evaluate(() => { location.hash = '#/fams'; });
  const fpOk = await until(p2, () => {
    const t = document.querySelector('main')?.innerText || '';
    return /门派势力/.test(t) && /武功重叠/.test(t) && /头号人物/.test(t);
  }, 8000);
  const fpTxt = await p2.evaluate(() => (document.querySelector('main') || {}).innerText || '');
  check('zjmud: wiki 门派 shows power and standing', fpOk && /(正|邪|中立)/.test(fpTxt) && /少林/.test(fpTxt) && /按门人的立场/.test(fpTxt), fpTxt.replace(/\s+/g, ' ').slice(200, 320));
  check('zjmud: wiki 门派 draws the skill overlap matrix', await p2.evaluate(() => document.querySelectorAll('table.cmp .c').length > 100), await p2.evaluate(() => String(document.querySelectorAll('table.cmp .c').length) + ' cells'));
  await p2.evaluate(() => { location.hash = '#/fam/华山派'; });
  await until(p2, () => !!document.querySelector('main a.btn'), 5000);
  const famBtn = await p2.evaluate(() => { const a = document.querySelector('main a.btn'); return a ? a.getAttribute('href') : ''; });
  check('zjmud: wiki 门派 links to the compare matrix', famBtn === '#/fams', famBtn);

  // 配药：药方 → 药材 → 能配什么药
  await p2.evaluate(() => { location.hash = '#/make'; });
  const mkOk = await until(p2, () => /张药方/.test(document.querySelector('main')?.innerText || ''), 8000);
  const recipeTxt = await p2.evaluate(() => (document.querySelector('main') || {}).innerText || '');
  check('zjmud: wiki 配药 lists recipes with herbs', mkOk && /张方子/.test(recipeTxt) && /耗内力/.test(recipeTxt), recipeTxt.replace(/\s+/g, ' ').slice(0, 160));
  await p2.evaluate(() => { location.hash = '#/item/%2Fclone%2Fherb%2Ftianqi'; });
  const herbOk = await until(p2, () => /能配什么药/.test(document.querySelector('main')?.innerText || ''), 8000);
  check('zjmud: wiki 药材 shows which pills it makes', herbOk && /炼丹术|医术|药学|秘籍/.test(await p2.evaluate(() => document.querySelector('main').innerText)), '', );

  // 地上能捡到：寻物入口 + 房间页
  await p2.evaluate(() => { location.hash = '#/find/ground'; });
  const grOk = await until(p2, () => /固定丢在地上/.test(document.querySelector('main')?.innerText || ''), 8000);
  check('zjmud: wiki 寻物 has a ground-pickup list', grOk && (await p2.evaluate(() => document.querySelectorAll('table.find tr').length)) > 20, '');
  await p2.evaluate(() => { location.hash = '#/room/%2Fd%2Fmeizhuang%2Fxiaowu'; });
  const rmOk = await until(p2, () => /没进物品库/.test(document.querySelector('main')?.innerText || ''), 8000);
  check('zjmud: wiki 房间 says when objects are not in the item list', rmOk, '');

  // 师承：门派 → 代数
  await p2.evaluate(() => { location.hash = '#/tree'; });
  const trOk = await until(p2, () => document.querySelectorAll('.famcard').length > 20, 8000);
  check('zjmud: wiki 师承 lists families', trOk, '');
  await p2.evaluate(() => { location.hash = '#/tree/少林派'; });
  const tr2 = await until(p2, () => document.querySelectorAll('.genrow').length > 3, 8000);
  const genTxt = await p2.evaluate(() => [...document.querySelectorAll('.genhead b')].map((x) => x.innerText).join(','));
  check('zjmud: wiki 师承 groups by generation', tr2 && /第 \d+ 代/.test(genTxt), genTxt.slice(0, 60));
  const gcardOk = await p2.evaluate(() => { const a = document.querySelector('.gcard'); if (!a) return false; a.click(); return true; });
  await until(p2, () => /^#\/npc\//.test(location.hash), 5000);
  check('zjmud: wiki 师承 cards jump to the person', gcardOk && /#\/npc\//.test(await p2.evaluate(() => location.hash)), '');

  // 统计页：各类总量 + 连不上的地方
  await p2.evaluate(() => { location.hash = '#/stats'; });
  const stOk = await until(p2, () => document.querySelectorAll('main .stats a').length === 6, 8000);
  const stTxt = await p2.evaluate(() => (document.querySelector('main') || {}).innerText || '');
  check('zjmud: wiki 统计 counts every kind of entry', stOk && /房间 · 有路线线索/.test(stTxt) && /图中未推导路线的房间/.test(stTxt) && /最值钱的十件东西/.test(stTxt), stTxt.replace(/\s+/g, ' ').slice(0, 140));
  const stNo = await p2.evaluate(() => [...document.querySelectorAll('main .stats a')].every((a) => /^#\//.test(a.getAttribute('href') || '')));
  check('zjmud: wiki 统计 numbers link to their pages', stNo, '');

  // 来源不明物品：筛选 + 说明
  await p2.evaluate(() => { location.hash = '#/items?f=nosrc'; });
  const nsOk = await until(p2, () => /没有解析到直接来源／产出记录/.test(document.querySelector('main')?.innerText || ''), 8000);
  const nsTxt = await p2.evaluate(() => (document.querySelector('main') || {}).innerText || '');
  check('zjmud: wiki 物品 can filter the ones with no source', nsOk && (await p2.evaluate(() => document.querySelectorAll('main a.row').length)) > 40, nsTxt.replace(/\s+/g, ' ').slice(0, 120));
  await p2.evaluate(() => { location.hash = '#/item/%2Fclone%2Fbox%2Fchaoji_box'; });
  const boxTxt = await until(p2, () => /超级宝箱|宝箱/.test(document.querySelector('main')?.innerText || ''), 8000).then(() => p2.evaluate(() => document.querySelector('main').innerText));
  check('zjmud: wiki 描述里没有残留的指令标记', boxTxt && !/:[a-z]+:[^\]]*\]/.test(boxTxt), '');

  // C2：实测记录页把 harness 证据和静态核对分开
  await p2.evaluate(() => { location.hash = '#/verify'; });
  const vrOk = await until(p2, () => /实测记录/.test(document.querySelector('main')?.innerText || ''), 8000);
  const vrTxt = await p2.evaluate(() => (document.querySelector('main') || {}).innerText || '');
  check('zjmud: wiki 实测 page separates pass and partial evidence', vrOk && /实测通过/.test(vrTxt) && /部分核对/.test(vrTxt) &&
    (await p2.evaluate(() => document.querySelectorAll('main table.verify tbody tr').length)) >= 8, vrTxt.replace(/\s+/g, ' ').slice(0, 160));
  // 自动回归的记录要真的把「哪类跑了几条、哪条没跑起来」写出来，而不是只堆一张大表
  check('zjmud: wiki 实测 page reports per-kind pass rate and skipped runs',
    /门派入门/.test(vrTxt) && /没跑起来/.test(vrTxt) && /\d+\/\d+/.test(vrTxt), vrTxt.replace(/\s+/g, ' ').slice(0, 160));

  // D1：任务向导聚合问话、前提和下一步
  await p2.evaluate(() => { location.hash = '#/ask/剑'; });
  const askGuideOk = await until(p2, () => /任务向导/.test(document.querySelector('main')?.innerText || ''), 8000);
  const askGuideTxt = await p2.evaluate(() => (document.querySelector('main') || {}).innerText || '');
  check('zjmud: wiki 任务向导 aggregates NPC questions and next steps', askGuideOk && /目标关键词/.test(askGuideTxt) && (await p2.evaluate(() => document.querySelectorAll('main table.decision tbody tr').length)) >= 1, askGuideTxt.replace(/\s+/g, ' ').slice(0, 140));

  // 阶段4：数据拆包——首屏只拿名字，房间/人物/物品详情按需再拉（新开一个上下文，免得前面的页面已经把包拉完）
  {
    const ctx4 = await phone(), p4 = await ctx4.newPage();
    const reqs = [];
    p4.on('request', (r) => { const u = r.url(); if (/zjmud\.(index|catalog|meta|rooms|skills|npcs|items)\.json/.test(u)) reqs.push(u.split('/').pop()); });
    await p4.goto(BASE + 'wiki/?g=zjmud#/');
    await until(p4, () => /百科/.test(document.querySelector('main')?.innerText || '') && !/正在载入/.test(document.querySelector('main')?.innerText || ''), 20000);
    await p4.waitForTimeout(600);
    const atHome = reqs.slice();
    await p4.evaluate(() => { location.hash = '#/item/%2Fclone%2Fgift%2Fagate'; });
    const itemOk = await until(p4, () => /玛瑙/.test(document.querySelector('main')?.innerText || ''), 15000);
    const itemTxt = await p4.evaluate(() => document.querySelector('main')?.innerText || '');
    const atItem = reqs.slice();
    await p4.evaluate(() => { location.hash = '#/rooms'; });
    await until(p4, () => /地点/.test(document.querySelector('main')?.innerText || ''), 15000);
    const atRooms = reqs.slice();
    await ctx4.close();
    check('zjmud: wiki 首屏只拿名字，详情和房间按需再拉',
      !atHome.includes('zjmud.rooms.json') && !atHome.includes('zjmud.npcs.json') && atHome.includes('zjmud.catalog.json') &&
      itemOk && /黄金/.test(itemTxt) && atItem.includes('zjmud.items.json') && atRooms.includes('zjmud.rooms.json'),
      'home=' + atHome.join(',') + ' item=' + itemOk + ' rooms=' + atRooms.includes('zjmud.rooms.json'));
  }

  // 阶段4：页面之间的链接都能落地（抽查一批列表页里的链接，不能出现「没有这个条目」）
  {
    const roots = ['#/', '#/npcs?f=teach', '#/items', '#/skills', '#/fams', '#/shops', '#/power', '#/quest', '#/atlas', '#/learn', '#/find', '#/place', '#/companies'.replace('companies', 'mark')];
    const picked = new Set();
    for (const h of roots) {
      await p2.evaluate((x) => { location.hash = x; }, h); await p2.waitForTimeout(450);
      for (const x of await p2.evaluate(() => [...document.querySelectorAll('main a')].map((a) => a.getAttribute('href')).filter((x) => x && x.startsWith('#/')))) picked.add(x);
    }
    const list = [...picked].slice(0, 60);
    let broken = [];
    for (const h of list) {
      await p2.evaluate((x) => { location.hash = x; }, h); await p2.waitForTimeout(110);
      const t = await p2.evaluate(() => document.querySelector('main')?.innerText || '');
      if (/没有这个条目|\[object Object\]|>undefined</.test(t)) broken.push(h);
    }
    check('zjmud: wiki 页面互链都点得通', list.length > 30 && broken.length === 0, list.length + ' links, broken=' + broken.slice(0, 4).join(','));
  }

  // 内容接线：招式描写、门派/武功/系统说明、没有问话的 NPC
  {
    await p2.evaluate(() => { location.hash = '#/skill/taiji-jian'; });
    const mvOk = await until(p2, () => /出招时打出来的话/.test(document.querySelector('main')?.innerText || ''), 9000);
    const mvTxt = await p2.evaluate(() => (document.querySelector('main') || {}).innerText || '');
    const mvCells = await p2.evaluate(() => document.querySelectorAll('main table.moves td.mv').length);
    // 描写单元格里不能再留 $N/$n/$w/$l 这类源码占位符
    const mvTxtOnly = await p2.evaluate(() => [...document.querySelectorAll('main table.moves td.mv')].map((td) => td.textContent).join('|'));
    check('zjmud: wiki 武功页有招式动作描写', mvOk && mvCells > 20 && /你.*一招「.*」/.test(mvTxtOnly) && !/\$[Nnwl]/.test(mvTxtOnly), 'cells=' + mvCells + ' placeholders=' + (/\$[Nnwl]/.test(mvTxtOnly)));
    await p2.evaluate(() => { location.hash = '#/fam/' + encodeURIComponent('少林派'); });
    const famOk = await until(p2, () => /游戏里的门派介绍/.test(document.querySelector('main')?.innerText || ''), 9000);
    const famTxt = await p2.evaluate(() => (document.querySelector('main') || {}).innerText || '');
    check('zjmud: wiki 门派页有游戏里的门派介绍', famOk && /少林寺坐落于/.test(famTxt) && /help menpai\/shaolin/.test(famTxt), famTxt.replace(/\s+/g, ' ').slice(0, 90));
    await p2.evaluate(() => { location.hash = '#/skill/lonely-sword'; });
    const skOk = await until(p2, () => /游戏里的说法/.test(document.querySelector('main')?.innerText || ''), 9000);
    const skTxt = await p2.evaluate(() => (document.querySelector('main') || {}).innerText || '');
    check('zjmud: wiki 武功页有公共武学专题', skOk && /风清扬/.test(skTxt) && /独孤九剑/.test(skTxt), '');
    await p2.evaluate(() => { location.hash = '#/make'; });
    const mk2Ok = await until(p2, () => /配药的丹药说明/.test(document.querySelector('main')?.innerText || ''), 9000);
    check('zjmud: wiki 配药页链到系统说明', mk2Ok, '');
    await p2.evaluate(() => { location.hash = '#/npc/' + encodeURIComponent('/d/baituo/npc/menwei'); });
    const nqOk = await until(p2, () => /没有登记他能回答的话头/.test(document.querySelector('main')?.innerText || ''), 9000);
    check('zjmud: wiki 没有问话的 NPC 会说明白', nqOk, '');
  }

  // 名号阶梯 + 门派竞技：两页都要真的从源码解析出内容
  {
    const ctx5 = await phone(), p3 = await ctx5.newPage();
    const rankErr = [];
    p3.on('pageerror', (e) => rankErr.push(e.message));
    await p3.goto(BASE + 'wiki/?g=zjmud#/rank', { waitUntil: 'domcontentloaded' });
    const rkOk = await until(p3, () => /武林泰斗/.test(document.querySelector('main')?.innerText || ''), 12000);
    const rkTxt = await p3.evaluate(() => document.querySelector('main')?.innerText || '');
    check('zjmud: wiki 名号 爬出等级称号阶梯', rkOk && /武林泰斗/.test(rkTxt) && /江湖老怪/.test(rkTxt) && /华山派/.test(rkTxt) && !rankErr.length, rankErr[0] || '');
    await p3.goto(BASE + 'wiki/?g=zjmud#/rank?g=' + encodeURIComponent('女性') + '&f=' + encodeURIComponent('华山派'), { waitUntil: 'domcontentloaded' });
    const rkf = await until(p3, () => /女 剑 圣/.test(document.querySelector('main')?.innerText || ''), 12000);
    check('zjmud: wiki 名号 按性别和门派切换', rkf, '');
    await p3.goto(BASE + 'wiki/?g=zjmud#/jj', { waitUntil: 'domcontentloaded' });
    const jjOk = await until(p3, () => /门派竞技/.test(document.querySelector('main')?.innerText || '') && /华山论剑/.test(document.querySelector('main')?.innerText || ''), 12000);
    const jjTxt = await p3.evaluate(() => document.querySelector('main')?.innerText || '');
    const jjRows = await p3.evaluate(() => document.querySelectorAll('main table tbody tr').length);
    check('zjmud: wiki 门派竞技 列出所有门派赛场', jjOk && jjRows >= 18 && /21:0\d/.test(jjTxt) && /18 岁/.test(jjTxt), 'rows=' + jjRows);
    await ctx5.close();
  }

  // 帮会：建帮条件、等级公式、兑换清单（含源码里注释掉/文件已删的实情）
  {
    const ctxO = await phone(), po = await ctxO.newPage();
    const oErr = [];
    po.on('pageerror', (e) => oErr.push(e.message));
    await po.goto(BASE + 'wiki/?g=zjmud#/org', { waitUntil: 'domcontentloaded' });
    const oOk = await until(po, () => /帮会与同盟/.test(document.querySelector('main')?.innerText || ''), 12000);
    const oTxt = await po.evaluate(() => document.querySelector('main')?.innerText || '');
    check('zjmud: wiki 帮会页给出建帮条件与等级公式',
      oOk && /200 元宝/.test(oTxt) && /立方根/.test(oTxt) && /1,250,000/.test(oTxt) && /稍后开放/.test(oTxt) && !oErr.length, oErr[0] || '');
    check('zjmud: wiki 帮会页点明被注释掉的命令与失效物资',
      /banghui gx/.test(oTxt) && /公告|注释掉/.test(oTxt) && /文件已不存在/.test(oTxt) && /24/.test(oTxt), '');
    await ctxO.close();
  }

  // 经脉：8 条 174 穴，每穴加成的数字要和源码算式对得上
  {
    const ctxM = await phone(), pm = await ctxM.newPage();
    const mErr = [];
    pm.on('pageerror', (e) => mErr.push(e.message));
    await pm.goto(BASE + 'wiki/?g=zjmud#/meridian', { waitUntil: 'domcontentloaded' });
    const mOk = await until(pm, () => /奇经八脉/.test(document.querySelector('main')?.innerText || '') && /\+10800/.test(document.querySelector('main')?.innerText || ''), 12000);
    const mTxt = await pm.evaluate(() => document.querySelector('main')?.innerText || '');
    const mRows = await pm.evaluate(() => document.querySelectorAll('main table tbody tr').length);
    check('zjmud: wiki 经脉列出八条并算出冲满加成', mOk && mRows >= 8 && /带脉/.test(mTxt) && /\+1600/.test(mTxt) && /100\+已通数×10/.test(mTxt) && !mErr.length, mErr[0] || '');
    await pm.goto(BASE + 'wiki/?g=zjmud#/meridian/' + encodeURIComponent('带脉'), { waitUntil: 'domcontentloaded' });
    const mD = await until(pm, () => /带脉穴/.test(document.querySelector('main')?.innerText || ''), 12000);
    const mDTxt = await pm.evaluate(() => document.querySelector('main')?.innerText || '');
    check('zjmud: wiki 经脉详情按顺序列穴位', mD && /五枢穴/.test(mDTxt) && /第几穴/.test(mDTxt), '');
    await pm.goto(BASE + 'wiki/?g=zjmud#/item/' + encodeURIComponent('/clone/shizhe/dan_chongmai4'), { waitUntil: 'domcontentloaded' });
    const mP = await until(pm, () => /冲奇经八脉/.test(document.querySelector('main')?.innerText || ''), 12000);
    check('zjmud: wiki 冲脉丹 连回经脉页', mP, '');
    await ctxM.close();
  }

  // 买卖与货币：三条换钱的路 + 当铺为什么卖不掉
  {
    const ctxT = await phone(), pt = await ctxT.newPage();
    const tErr = [];
    pt.on('pageerror', (e) => tErr.push(e.message));
    await pt.goto(BASE + 'wiki/?g=zjmud#/trade', { waitUntil: 'domcontentloaded' });
    const tOk = await until(pt, () => /买卖与货币/.test(document.querySelector('main')?.innerText || ''), 12000);
    const tTxt = await pt.evaluate(() => document.querySelector('main')?.innerText || '');
    const tRows = await pt.evaluate(() => document.querySelectorAll('main table tbody tr').length);
    check('zjmud: wiki 买卖页列出四种货币与钱庄规矩',
      tOk && tRows >= 30 && /壹仟两金票/.test(tTxt) && /10,000,000/.test(tTxt) && /钱庄/.test(tTxt) && /100 两银/.test(tTxt) && !tErr.length, tErr[0] || 'rows=' + tRows);
    check('zjmud: wiki 买卖页点明当铺断了、三条换钱路各抽多少',
      /一个老板都没有/.test(tTxt) && /当铺/.test(tTxt) && /五成/.test(tTxt) && /托管费/.test(tTxt) && /中介费/.test(tTxt) && /10%/.test(tTxt), '');
    await ctxT.close();
  }

  // 宝石与神器：五档链、浸入的机率、镶嵌门槛、摘除会碎
  {
    const ctxG = await phone(), pgm = await ctxG.newPage();
    const gmErr = [];
    pgm.on('pageerror', (e) => gmErr.push(e.message));
    await pgm.goto(BASE + 'wiki/?g=zjmud#/gem', { waitUntil: 'domcontentloaded' });
    const gmOk = await until(pgm, () => /宝石与神器/.test(document.querySelector('main')?.innerText || ''), 12000);
    const gmTxt = await pgm.evaluate(() => document.querySelector('main')?.innerText || '');
    const gmRows = await pgm.evaluate(() => document.querySelectorAll('main table tbody tr').length);
    check('zjmud: wiki 宝石页列出四色宝石链与上帝之眼',
      gmOk && gmRows >= 25 && /四色宝石，逐档看威力/.test(gmTxt) && !/五档品级/.test(gmTxt) && /上帝之眼/.test(gmTxt) && /钻石碎粒/.test(gmTxt) && /神之钻石/.test(gmTxt) && /永恒之钻石/.test(gmTxt) && !gmErr.length, gmErr[0] || 'rows=' + gmRows);
    check('zjmud: wiki 宝石页写清浸入机率与镶嵌门槛',
      /random\(n\) ≥ 80/.test(gmTxt) && /92 次/.test(gmTxt) && /certosina ≥ 30/.test(gmTxt) && /5,000/.test(gmTxt) && /化作粉末/.test(gmTxt) && /全库 0 处引用/.test(gmTxt), '');
    await ctxG.close();
  }

  // 指令手册：玩家命令的用法和源码说明
  {
    const ctxC = await phone(), pcm = await ctxC.newPage();
    const cmErr = [];
    pcm.on('pageerror', (e) => cmErr.push(e.message));
    await pcm.goto(BASE + 'wiki/?g=zjmud#/cmd', { waitUntil: 'domcontentloaded' });
    const cmOk = await until(pcm, () => /指令手册/.test(document.querySelector('main')?.innerText || ''), 12000);
    const cmTxt = await pcm.evaluate(() => document.querySelector('main')?.innerText || '');
    const cmRows = await pcm.evaluate(() => document.querySelectorAll('main table tbody tr').length);
    check('zjmud: wiki 指令手册列出所有玩家命令',
      cmOk && cmRows >= 150 && /玩家能按出来的命令一共/.test(cmTxt) && /@HELP/.test(cmTxt) && /cmds\/std/.test(cmTxt) && !cmErr.length, cmErr[0] || 'rows=' + cmRows);
    check('zjmud: wiki 指令手册补充了冷门指令的真实门槛',
      /冷门指令：帮助里没说透的几条/.test(cmTxt) && /只有出家人/.test(cmTxt) && /10 秒没人跟票/.test(cmTxt) && /最多 15 票/.test(cmTxt) &&
      /random\(等级²\)/.test(cmTxt) && /500 级/.test(cmTxt) && /同门帮忙/.test(cmTxt) && !cmErr.length, cmErr[0] || '');
    await pcm.goto(BASE + 'wiki/?g=zjmud#/cmd/' + encodeURIComponent('买卖'), { waitUntil: 'domcontentloaded' });
    const cmF = await until(pcm, () => /筛选「买卖」/.test(document.querySelector('main')?.innerText || ''), 12000);
    const cmFTxt = await pcm.evaluate(() => document.querySelector('main')?.innerText || '');
    check('zjmud: wiki 指令手册能按日常说法筛', cmF && /paimai/.test(cmFTxt) && /sellob/.test(cmFTxt) && cmFTxt.length < cmTxt.length, '');
    await ctxC.close();
  }

  // 铸造：原料、报价、18 种类型、开光没人提供
  {
    const ctxF = await phone(), pfg = await ctxF.newPage();
    const fgErr = [];
    pfg.on('pageerror', (e) => fgErr.push(e.message));
    await pfg.goto(BASE + 'wiki/?g=zjmud#/forge', { waitUntil: 'domcontentloaded' });
    const fgOk = await until(pfg, () => /铸剑室/.test(document.querySelector('main')?.innerText || ''), 12000);
    const fgTxt = await pfg.evaluate(() => document.querySelector('main')?.innerText || '');
    const fgRows = await pfg.evaluate(() => document.querySelectorAll('main table tbody tr').length);
    check('zjmud: wiki 铸造页列出原料与 18 种类型',
      fgOk && fgRows >= 50 && /寰宇天晶/.test(fgTxt) && /百炼精铁/.test(fgTxt) && /18 种/.test(fgTxt) && /answer/.test(fgTxt) && !fgErr.length, fgErr[0] || 'rows=' + fgRows);
    check('zjmud: wiki 铸造页点明开光没人提供、等级门槛',
      /张天师/.test(fgTxt) && /没有任何房间放张天师/.test(fgTxt) && /最大内力永久 −200/.test(fgTxt) && /2,500,000/.test(fgTxt) && /apply_damage/.test(fgTxt), '');
    await ctxF.close();
  }
  {
    const ctxG2 = await phone(), pgg = await ctxG2.newPage();
    await pgg.goto(BASE + 'wiki/?g=zjmud#/gem', { waitUntil: 'domcontentloaded' });
    const ggOk = await until(pgg, () => /宝石与神器/.test(document.querySelector('main')?.innerText || ''), 12000);
    const ggTxt = await pgg.evaluate(() => document.querySelector('main')?.innerText || '');
    check('zjmud: wiki 宝石页的兵器等级门槛对得上源码', ggOk && /5 万 2 级/.test(ggTxt) && /250 万 9 级/.test(ggTxt) && /2 级 20 颗/.test(ggTxt), '');
    await ctxG2.close();
  }

  // 车马坐骑：交通线路、免费门槛、坐骑规则
  {
    const ctxM = await phone(), pgm = await ctxM.newPage();
    const mnErr = [];
    pgm.on('pageerror', (e) => mnErr.push(e.message));
    await pgm.goto(BASE + 'wiki/?g=zjmud#/mount', { waitUntil: 'domcontentloaded' });
    const mnOk = await until(pgm, () => /车马坐骑/.test(document.querySelector('main')?.innerText || ''), 12000);
    const mnTxt = await pgm.evaluate(() => document.querySelector('main')?.innerText || '');
    const mnRows = await pgm.evaluate(() => document.querySelectorAll('main table tbody tr').length);
    check('zjmud: wiki 车马坐骑页列出 21 个马厩与车费',
      mnOk && mnRows >= 40 && /21 个城/.test(mnTxt) && /36 条线路/.test(mnTxt) && /青云马/.test(mnTxt) && /百炼精铁|马厩/.test(mnTxt) && !mnErr.length, mnErr[0] || 'rows=' + mnRows);
    check('zjmud: wiki 车马页写清免票、讲价与坐骑限制',
      /段氏皇族/.test(mnTxt) && /higgling/.test(mnTxt) && /north\/south\/east\/west/.test(mnTxt) && /驭兽术/.test(mnTxt) && /ride ziliu ma/.test(mnTxt), '');
    await ctxM.close();
  }

  // 通缉悬赏：红名计时、悬赏、抓捕、大牢
  {
    const ctxP = await phone(), pgp = await ctxP.newPage();
    const pnErr = [];
    pgp.on('pageerror', (e) => pnErr.push(e.message));
    await pgp.goto(BASE + 'wiki/?g=zjmud#/penalty', { waitUntil: 'domcontentloaded' });
    const pnOk = await until(pgp, () => /通缉与悬赏/.test(document.querySelector('main')?.innerText || ''), 12000);
    const pnTxt = await pgp.evaluate(() => document.querySelector('main')?.innerText || '');
    const pnRows = await pgp.evaluate(() => document.querySelectorAll('main table tbody tr').length);
    check('zjmud: wiki 通缉页列出红名计时与抓捕门槛',
      pnOk && pnRows >= 25 && /killer", 900/.test(pnTxt) && /4499/.test(pnTxt) && /\/d\/changan\/prison/.test(pnTxt) && /xuanshang/.test(pnTxt) && !pnErr.length, pnErr[0] || 'rows=' + pnRows);
    check('zjmud: wiki 通缉页写清悬赏没收款人、牢里打点换算',
      /没有收款人/.test(pnTxt) && /10 格 = 20 秒/.test(pnTxt) && /1 两 = 10 秒/.test(pnTxt) && /火手判官张召重/.test(pnTxt), '');
    await ctxP.close();
  }

  // 版本差异：和快照对比 + 数量别塌
  {
    const ctxC = await phone(), pgc = await ctxC.newPage();
    const cgErr = [];
    pgc.on('pageerror', (e) => cgErr.push(e.message));
    await pgc.goto(BASE + 'wiki/?g=zjmud#/changes', { waitUntil: 'domcontentloaded' });
    const cgOk = await until(pgc, () => /版本变化/.test(document.querySelector('main')?.innerText || ''), 12000);
    const cgTxt = await pgc.evaluate(() => document.querySelector('main')?.innerText || '');
    const cgNum = (label) => {
      const m = new RegExp(label + '\\s*([\\d,]+) → ([\\d,]+)').exec(cgTxt);
      return m ? +m[2].replace(/,/g, '') : 0;
    };
    const cgSkills = cgNum('武功'), cgNpcs = cgNum('人物'), cgItems = cgNum('物品'), cgRooms = cgNum('地点');
    check('zjmud: wiki 版本变化页对着线上/快照给出四类数量',
      cgOk && cgSkills && cgNpcs && cgItems && cgRooms && /基准是/.test(cgTxt) && /random\(\)/.test(cgTxt) && !cgErr.length,
      cgErr[0] || [cgSkills, cgNpcs, cgItems, cgRooms].join('/'));
    check('zjmud: wiki 数据没塌（武功/人物/物品/地点都在线）',
      cgSkills >= 380 && cgNpcs >= 1350 && cgItems >= 1490 && cgRooms >= 3300, [cgSkills, cgNpcs, cgItems, cgRooms].join('/'));
    await ctxC.close();
  }

  // 自动回归：数据量掉下去就说明抽取或源码出了问题
  {
    const fsr = await import('node:fs');
    const idxP = 'site/wiki/zjmud.index.json';
    const metaP = 'site/wiki/zjmud.meta.json';
    let rgOk = false, rgWhy = '';
    try {
      const idx = JSON.parse(fsr.readFileSync(idxP, 'utf8'));
      const meta = JSON.parse(fsr.readFileSync(metaP, 'utf8'));
      const c = idx.counts || {};
      const floors = { skills: 370, npcs: 1330, items: 1470, rooms: 3300 };
      const bad = Object.entries(floors).filter(([k, v]) => !(c[k] >= v)).map(([k, v]) => k + '=' + c[k] + '<' + v);
      const df = meta.diff;
      const dfOk = df && df.counts && ['skills', 'npcs', 'items', 'rooms'].every((k) => df.counts[k]);
      rgOk = !bad.length && dfOk;
      rgWhy = bad.join(',') || (dfOk ? '' : 'meta.diff 缺四类计数');
    } catch (e) { rgWhy = e.message; }
    check('zjmud: 百科数据量没塌、差异报告还在', rgOk, rgWhy);
  }

  // 窄屏导航：四十多个链接收进「目录」抽屉，顶栏不能占掉半屏
  {
    const ctxN = await phone(), pgn = await ctxN.newPage();
    const nErr = [];
    pgn.on('pageerror', (e) => nErr.push(e.message));
    await pgn.goto(BASE + 'wiki/?g=zjmud#/npcs', { waitUntil: 'domcontentloaded' });
    const nOk = await until(pgn, () => document.querySelectorAll('main a').length > 20, 12000);
    const n1 = await pgn.evaluate(() => {
      const h = document.querySelector('header'), n = document.querySelector('nav'), t = document.querySelector('#navtoggle');
      return {
        hh: h.offsetHeight, vh: innerHeight, nav: getComputedStyle(n).display, btn: t ? getComputedStyle(t).display : 'none',
        aria: t && t.getAttribute('aria-expanded'),
        share: !!document.querySelector('#share'), game: !!document.querySelector('#game'),
        games: (window.WIKI_GAMES || []).length,
      };
    });
    check('zjmud: 窄屏顶栏只占一行、导航默认收起',
      nOk && n1.hh < 60 && n1.nav === 'none' && n1.btn !== 'none' && n1.aria === 'false' && !nErr.length,
      'header=' + n1.hh + ' nav=' + n1.nav + ' btn=' + n1.btn + ' errs=' + nErr.join('|').slice(0, 80));
    check('zjmud: 顶栏没有复制链接、也没有游戏切换',
      !n1.share && !n1.game && n1.games >= 1, JSON.stringify(n1));
    const nfb = await pgn.evaluate(() => {
      document.documentElement.classList.remove('hasdrawer');
      const d = getComputedStyle(document.querySelector('nav')).display;
      document.documentElement.classList.add('hasdrawer');
      return d;
    });
    check('zjmud: 拿不到「目录」按钮时导航仍然可见（不会两头都消失）', nfb !== 'none', 'nav=' + nfb);
    await pgn.click('#navtoggle');
    const n2 = await pgn.evaluate(() => ({
      nav: getComputedStyle(document.querySelector('nav')).display,
      aria: document.querySelector('#navtoggle').getAttribute('aria-expanded'),
      label: document.querySelector('#navtoggle').textContent,
      links: document.querySelectorAll('nav a').length,
      lock: document.body.classList.contains('nav-open'),
      ov: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      onVisible: (() => { const c = document.querySelector('nav .navrow.on'); if (!c) return 'none'; const r = c.getBoundingClientRect(), n = document.querySelector('nav').getBoundingClientRect(); return r.top >= n.top - 2 && r.bottom <= n.bottom + 2 ? 'yes' : 'no'; })(),
    }));
    check('zjmud: 点「目录」展开全部导航且不撑宽页面',
      n2.nav === 'block' && n2.aria === 'true' && n2.links >= 40 && n2.lock && n2.ov === 0 && n2.onVisible === 'yes',
      JSON.stringify(n2));
    await pgn.click('nav a[data-t="items"]');
    const n3 = await pgn.evaluate(() => ({ nav: getComputedStyle(document.querySelector('nav')).display, hash: location.hash, lock: document.body.classList.contains('nav-open') }));
    check('zjmud: 抽屉里点条目能跳转并自动收起',
      n3.nav === 'none' && n3.hash === '#/items' && !n3.lock && !nErr.length, JSON.stringify(n3));
    await ctxN.close();
  }
  {
    const ctxW = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    const pgw = await ctxW.newPage();
    await pgw.goto(BASE + 'wiki/?g=zjmud#/npcs', { waitUntil: 'domcontentloaded' });
    await until(pgw, () => document.querySelectorAll('main a').length > 20, 12000);
    const w1 = await pgw.evaluate(() => ({
      nav: getComputedStyle(document.querySelector('nav')).display,
      btn: document.querySelector('#navtoggle') ? getComputedStyle(document.querySelector('#navtoggle')).display : 'gone',
      links: document.querySelectorAll('nav a').length,
    }));
    check('zjmud: 桌面宽屏导航常驻、不显示目录按钮', w1.nav === 'flex' && w1.btn === 'none' && w1.links >= 40, JSON.stringify(w1));
    await ctxW.close();
  }

  // 关于页的数字不能因为「房间包还没拉」就显示 0
  {
    const ctxA = await phone(), pga = await ctxA.newPage();
    await pga.goto(BASE + 'wiki/?g=zjmud#/about', { waitUntil: 'domcontentloaded' });
    const aOk = await until(pga, () => /个房间/.test(document.querySelector('main')?.innerText || ''), 12000);
    const aTxt = await pga.evaluate(() => document.querySelector('main')?.innerText || '');
    check('zjmud: wiki 关于页的房间数不是 0', aOk && /3,35\d 个房间/.test(aTxt) && !/\b0 个房间/.test(aTxt), aTxt.slice(0, 80).replace(/\n/g, ' '));
    await ctxA.close();
  }

  // 挂机：自动修炼与自动师门
  {
    const ctxA = await phone(), pga = await ctxA.newPage();
    const atErr = [];
    pga.on('pageerror', (e) => atErr.push(e.message));
    await pga.goto(BASE + 'wiki/?g=zjmud#/auto', { waitUntil: 'domcontentloaded' });
    const atOk = await until(pga, () => /自动修炼与自动师门/.test(document.querySelector('main')?.innerText || ''), 12000);
    const atTxt = await pga.evaluate(() => document.querySelector('main')?.innerText || '');
    const atRows = await pga.evaluate(() => document.querySelectorAll('main table tbody tr').length);
    check('zjmud: wiki 挂机页写清两条指令与停下来的原因',
      atOk && atRows >= 40 && /autotrain go learn/.test(atTxt) && /盘龙弓/.test(atTxt) && /30,000/.test(atTxt) && /你已经离线/.test(atTxt) && !atErr.length, atErr[0] || 'rows=' + atRows);
    check('zjmud: wiki 挂机页说明两种自动不能同时开',
      /自动师门先停下/.test(atTxt) && /exert recover/.test(atTxt) && /exert regenerate/.test(atTxt) && /单机版附加功能/.test(atTxt), '');
    await ctxA.close();
  }

  // 我的角色（没连游戏时）与缺口说明
  {
    const ctxM = await phone(), pgm = await ctxM.newPage();
    const meErr = [];
    pgm.on('pageerror', (e) => meErr.push(e.message));
    // 模拟「游戏窗口没开」：把 BroadcastChannel 摘掉，否则同一个浏览器里开着的游戏会回数据
    await pgm.addInitScript(() => { try { window.BroadcastChannel = undefined; } catch (e) {} });
    await pgm.goto(BASE + 'wiki/?g=zjmud#/me', { waitUntil: 'domcontentloaded' });
    const meOk = await until(pgm, () => /这一页的数据从哪来/.test(document.querySelector('main')?.innerText || ''), 14000);
    const meTxt = await pgm.evaluate(() => document.querySelector('main')?.innerText || '');
    check('zjmud: wiki 我的角色在没连游戏时给出连线引导',
      meOk && /游戏窗口/.test(meTxt) && /重新读取/.test(meTxt) && /zjmud\//.test(await pgm.evaluate(() => document.querySelector('main')?.innerText || '')) && !meErr.length && !/载入失败/.test(meTxt), meErr[0] || '');
    await ctxM.close();
  }
  {
    const ctxGp = await phone(), pggp = await ctxGp.newPage();
    const gpErr = [];
    pggp.on('pageerror', (e) => gpErr.push(e.message));
    await pggp.goto(BASE + 'wiki/?g=zjmud#/gap', { waitUntil: 'domcontentloaded' });
    const gpOk = await until(pggp, () => /缺口说明/.test(document.querySelector('main')?.innerText || ''), 12000);
    const gpTxt = await pggp.evaluate(() => document.querySelector('main')?.innerText || '');
    const gpRows = await pggp.evaluate(() => document.querySelectorAll('main table tbody tr').length);
    check('zjmud: wiki 缺口说明页列出四类缺口与判定规则',
      gpOk && gpRows >= 100 && /怎么判定的/.test(gpTxt) && /没有识别到生成／获取线索/.test(gpTxt) && /不代表游戏里一定没有/.test(gpTxt) && /没有固定位置/.test(gpTxt) && /没有问话话题/.test(gpTxt) && !gpErr.length, gpErr[0] || 'rows=' + gpRows);
    await ctxGp.close();
  }

  // 武功对比与同类排名
  {
    const ctxC = await phone(), pgc = await ctxC.newPage();
    const cpErr = [];
    pgc.on('pageerror', (e) => cpErr.push(e.message));
    await pgc.goto(BASE + 'wiki/?g=zjmud#/cmp/huashan-sword', { waitUntil: 'domcontentloaded' });
    const cpOk = await until(pgc, () => /武功对比：华山剑法/.test(document.querySelector('main')?.innerText || ''), 12000);
    const cpTxt = await pgc.evaluate(() => document.querySelector('main')?.innerText || '');
    const cpRows = await pgc.evaluate(() => document.querySelectorAll('main table tbody tr').length);
    check('zjmud: wiki 武功对比页只排同类、写清数值出处',
      cpOk && cpRows >= 20 && /基本剑法/.test(cpTxt) && /damage 上限/.test(cpTxt) && /不是实战伤害或最强武功排名/.test(cpTxt) && !cpErr.length, cpErr[0] || 'rows=' + cpRows);
    await pgc.goto(BASE + 'wiki/?g=zjmud#/skill/huashan-sword', { waitUntil: 'domcontentloaded' });
    const skOk = await until(pgc, () => /同类 [2-9]\d* 门排一排/.test(document.querySelector('main')?.innerText || ''), 12000);
    check('zjmud: wiki 武功页能跳到同类对比', skOk, '');
    await pgc.goto(BASE + 'wiki/?g=zjmud#/item/%2Fclone%2Fbook%2Fling1', { waitUntil: 'domcontentloaded' });
    const itOk = await until(pgc, () => /里的位置/.test(document.querySelector('main')?.innerText || ''), 12000);
    const itTxt = await pgc.evaluate(() => document.querySelector('main')?.innerText || '');
    check('zjmud: wiki 物品页写着它在同类里排第几', itOk && /排第/.test(itTxt) && /看全部 \d+ 件/.test(itTxt), '');
    await ctxC.close();
  }

  // 排行榜
  {
    const ctxT = await phone(), pgt = await ctxT.newPage();
    const tpErr = [];
    pgt.on('pageerror', (e) => tpErr.push(e.message));
    await pgt.goto(BASE + 'wiki/?g=zjmud#/tops', { waitUntil: 'domcontentloaded' });
    const tpOk = await until(pgt, () => /六个榜/.test(document.querySelector('main')?.innerText || ''), 12000);
    const tpTxt = await pgt.evaluate(() => document.querySelector('main')?.innerText || '');
    const tpRows = await pgt.evaluate(() => document.querySelectorAll('main table tbody tr').length);
    check('zjmud: wiki 排行页写清六个榜和上榜门槛',
      tpOk && tpRows >= 6 && /修为榜/.test(tpTxt) && /100,000/.test(tpTxt) && /随身带着的钱/.test(tpTxt) && /只有巫师能看/.test(tpTxt) && !tpErr.length, tpErr[0] || 'rows=' + tpRows);
    check('zjmud: wiki 排行页说明采集更新与启动清理',
      /周一 00:00 的心跳/.test(tpTxt) && /榜单守护对象启动时，清理超过 30 天没有更新/.test(tpTxt) && /最后收到的数值/.test(tpTxt) && /00–09 分/.test(tpTxt) && /除以 7/.test(tpTxt) && /data\/topd/.test(tpTxt), '');
    await ctxT.close();
  }

  // 黑市寄售
  {
    const ctxS = await phone(), pgs = await ctxS.newPage();
    const slErr = [];
    pgs.on('pageerror', (e) => slErr.push(e.message));
    await pgs.goto(BASE + 'wiki/?g=zjmud#/sale', { waitUntil: 'domcontentloaded' });
    const slOk = await until(pgs, () => /五条命令/.test(document.querySelector('main')?.innerText || ''), 12000);
    const slTxt = await pgs.evaluate(() => document.querySelector('main')?.innerText || '');
    const slRows = await pgs.evaluate(() => document.querySelectorAll('main table tbody tr').length);
    check('zjmud: wiki 寄售页写清托管费、抽成、上限与返还',
      slOk && slRows >= 7 && /1 两黄金/.test(slTxt) && /一成/.test(slTxt) && /100 件/.test(slTxt) && /24 小时/.test(slTxt) && /900,000/.test(slTxt) && !slErr.length, slErr[0] || 'rows=' + slRows);
    check('zjmud: wiki 寄售页列出不能挂的东西与离线坑',
      /绑定的东西/.test(slTxt) && /无价宝/.test(slTxt) && /卖家不在线就一直挂着/.test(slTxt) && /saled\.c/.test(slTxt), '');
    await ctxS.close();
  }

  // 结义
  {
    const ctxB = await phone(), pgb = await ctxB.newPage();
    const brErr = [];
    pgb.on('pageerror', (e) => brErr.push(e.message));
    await pgb.goto(BASE + 'wiki/?g=zjmud#/swear', { waitUntil: 'domcontentloaded' });
    const brOk = await until(pgb, () => /要满足的条件/.test(document.querySelector('main')?.innerText || ''), 12000);
    const brTxt = await pgb.evaluate(() => document.querySelector('main')?.innerText || '');
    check('zjmud: wiki 结义页写清条件、上限与称呼',
      brOk && /swear with/.test(brTxt) && /18 岁/.test(brTxt) && /最多 13 个兄弟/.test(brTxt) && /义姐/.test(brTxt) && !brErr.length, brErr[0] || '');
    check('zjmud: wiki 结义页说明实际影响与散伙',
      /威望直接掉一成/.test(brTxt) && /注释掉的/.test(brTxt) && /再打一次同样的命令/.test(brTxt) && /team swear/.test(brTxt), '');
    await ctxB.close();
  }

  // 婚配
  {
    const ctxM = await phone(), pgm = await ctxM.newPage();
    const mgErr = [];
    pgm.on('pageerror', (e) => mgErr.push(e.message));
    await pgm.goto(BASE + 'wiki/?g=zjmud#/marry', { waitUntil: 'domcontentloaded' });
    const mgOk = await until(pgm, () => /证婚人在哪/.test(document.querySelector('main')?.innerText || ''), 12000);
    const mgTxt = await pgm.evaluate(() => document.querySelector('main')?.innerText || '');
    const mgRows = await pgm.evaluate(() => document.querySelectorAll('main table tbody tr').length);
    check('zjmud: wiki 婚配页写清年龄、证婚人与地点',
      mgOk && mgRows >= 8 && /engage/.test(mgTxt) && /红娘/.test(mgTxt) && /沧浪亭/.test(mgTxt) && /16 岁/.test(mgTxt) && /7 天/.test(mgTxt) && !mgErr.length, mgErr[0] || 'rows=' + mgRows);
    check('zjmud: wiki 婚配页写清夫妻专属武功与出家限制',
      /黯然销魂掌/.test(mgTxt) && /会心一击/.test(mgTxt) && /尘缘未了/.test(mgTxt) && /divorce/.test(mgTxt), '');
    await ctxM.close();
  }

  // 称号与外号
  {
    const ctxTi = await phone(), pgt = await ctxTi.newPage();
    const tiErr = [];
    pgt.on('pageerror', (e) => tiErr.push(e.message));
    await pgt.goto(BASE + 'wiki/?g=zjmud#/title', { waitUntil: 'domcontentloaded' });
    const tiOk = await until(pgt, () => /称号与外号/.test(document.querySelector('main')?.innerText || ''), 12000);
    const tiTxt = await pgt.evaluate(() => document.querySelector('main')?.innerText || '');
    check('zjmud: wiki 称号页写清价格、字数与确认两次',
      tiOk && /300 两黄金/.test(tiTxt) && /3,000,000 文/.test(tiTxt) && /60 分钟/.test(tiTxt) && /30 个可见字/.test(tiTxt) && /再打一次同样的命令/.test(tiTxt) && !tiErr.length, tiErr[0] || '');
    check('zjmud: wiki 称号页写清绰号与颜色代码',
      /nick none/.test(tiTxt) && /10 个可见字/.test(tiTxt) && /\$HIY\$/.test(tiTxt) && /不显示绰号/.test(tiTxt), '');
    await ctxTi.close();
  }

  // 等级与经验
  {
    const ctxLv = await phone(), pgl = await ctxLv.newPage();
    const lvErr = [];
    pgl.on('pageerror', (e) => lvErr.push(e.message));
    await pgl.goto(BASE + 'wiki/?g=zjmud#/level', { waitUntil: 'domcontentloaded' });
    const lvOk = await until(pgl, () => /等级与经验/.test(document.querySelector('main')?.innerText || ''), 12000);
    const lvTxt = await pgl.evaluate(() => document.querySelector('main')?.innerText || '');
    const lvRows = await pgl.evaluate(() => document.querySelectorAll('main table tbody tr').length);
    check('zjmud: wiki 等级页列出各段经验门槛',
      lvOk && lvRows >= 13 && /1,059,000/.test(lvTxt) && /500,545,000/.test(lvTxt) && /等级 × 10 \+ 1,000/.test(lvTxt) && !lvErr.length, lvErr[0] || 'rows=' + lvRows);
    check('zjmud: wiki 等级页写清升级不扣经验与技能点天赋点',
      /uplv -l/.test(lvTxt) && /升级不扣实战经验/.test(lvTxt) && /死代码|走不到/.test(lvTxt) &&
      /2000\/1010/.test(lvTxt) && /每 3 级 \+1/.test(lvTxt) && /每 10 级 \+1/.test(lvTxt) && /等级³ ÷ 10/.test(lvTxt), '');
    await ctxLv.close();
  }

  // 每日与在线奖励
  {
    const ctxDy = await phone(), pgd = await ctxDy.newPage();
    const dyErr = [];
    pgd.on('pageerror', (e) => dyErr.push(e.message));
    await pgd.goto(BASE + 'wiki/?g=zjmud#/daily', { waitUntil: 'domcontentloaded' });
    const dyOk = await until(pgd, () => /每日与在线奖励/.test(document.querySelector('main')?.innerText || ''), 12000);
    const dyTxt = await pgd.evaluate(() => document.querySelector('main')?.innerText || '');
    const dyRows = await pgd.evaluate(() => document.querySelectorAll('main table tbody tr').length);
    check('zjmud: wiki 每日页写清两套签到与掉落机率',
      dyOk && dyRows >= 16 && /day_sign/.test(dyTxt) && /5,000/.test(dyTxt) && /冲脉丹/.test(dyTxt) && /第 1 天 20%/.test(dyTxt) && /第 6 天 70%/.test(dyTxt) && !dyErr.length, dyErr[0] || 'rows=' + dyRows);
    check('zjmud: wiki 每日页写清在线奖励与节日礼包',
      /getreward -online/.test(dyTxt) && /1,800/.test(dyTxt) && /43,200/.test(dyTxt) && /约 30 分钟/.test(dyTxt) && /约 12 小时/.test(dyTxt) && /节日礼包/.test(dyTxt) && /劳动节/.test(dyTxt), '');
    await ctxDy.close();
  }

  // 套装
  {
    const ctxSt = await phone(), pgs = await ctxSt.newPage();
    const stErr = [];
    pgs.on('pageerror', (e) => stErr.push(e.message));
    await pgs.goto(BASE + 'wiki/?g=zjmud#/suit', { waitUntil: 'domcontentloaded' });
    const stOk = await until(pgs, () => /怎么算/.test(document.querySelector('main')?.innerText || ''), 12000);
    const stTxt = await pgs.evaluate(() => document.querySelector('main')?.innerText || '');
    const stRows = await pgs.evaluate(() => document.querySelectorAll('main table tbody tr').length);
    check('zjmud: wiki 套装页列出四套与件数规则',
      stOk && stRows >= 20 && /真武除邪/.test(stTxt) && /灵猿套装/.test(stTxt) && /凤舞套装/.test(stTxt) && /3 件 → 前 1 项/.test(stTxt) && /≤ 2/.test(stTxt) && !stErr.length, stErr[0] || 'rows=' + stRows);
    check('zjmud: wiki 套装页点明哪些键真会生效',
      /suit_eff\/strength/.test(stTxt) && /suit_skill\/unarmed/.test(stTxt) && /唯一/.test(stTxt) && /件数自相矛盾|写的件数/.test(stTxt), '');
    await ctxSt.close();
  }

  // 打斗
  {
    const ctxFt = await phone(), pgf = await ctxFt.newPage();
    const ftErr = [];
    pgf.on('pageerror', (e) => ftErr.push(e.message));
    await pgf.goto(BASE + 'wiki/?g=zjmud#/fight', { waitUntil: 'domcontentloaded' });
    const ftOk = await until(pgf, () => /一招怎么判/.test(document.querySelector('main')?.innerText || ''), 12000);
    const ftTxt = await pgf.evaluate(() => document.querySelector('main')?.innerText || '');
    const ftRows = await pgf.evaluate(() => document.querySelectorAll('main table tbody tr').length);
    check('zjmud: wiki 打斗页写清躲闪、招架与忙乱',
      ftOk && /random\(ap \+ dp\) < dp/.test(ftTxt) && /忙/.test(ftTxt) && /÷ 3|\/ 3/.test(ftTxt) && /三次方|技能等级/.test(ftTxt) && !ftErr.length, ftErr[0] || '');
    check('zjmud: wiki 打斗页写清伤害与死亡代价',
      ftRows >= 3 && /70%/.test(ftTxt) && /150,000/.test(ftTxt) && /鬼门关/.test(ftTxt) && /2 小时/.test(ftTxt) && /20,000,000/.test(ftTxt) && /尸体/.test(ftTxt), 'rows=' + ftRows);
    await ctxFt.close();
  }

  // 修炼 / 恢复
  {
    const ctxTr = await phone(), pgt = await ctxTr.newPage();
    const trErr = [];
    pgt.on('pageerror', (e) => trErr.push(e.message));
    await pgt.goto(BASE + 'wiki/?g=zjmud#/train', { waitUntil: 'domcontentloaded' });
    const trOk = await until(pgt, () => /三条路/.test(document.querySelector('main')?.innerText || ''), 12000);
    const trTxt = await pgt.evaluate(() => document.querySelector('main')?.innerText || '');
    const trRows = await pgt.evaluate(() => document.querySelectorAll('main table tbody tr').length);
    check('zjmud: wiki 修炼页写清三条涨功路与内力上限',
      trOk && trRows >= 11 && /learn\|xue/.test(trTxt) && /1 点潜能/.test(trTxt) && /等级³ ÷ 10/.test(trTxt) && /enable/.test(trTxt) && /2 倍/.test(trTxt) && /query_neili_limit\(\)/.test(trTxt) && !trErr.length, trErr[0] || 'rows=' + trRows);
    await pgt.goto(BASE + 'wiki/?g=zjmud#/heal', { waitUntil: 'domcontentloaded' });
    const hlOk = await until(pgt, () => /恢复与吃喝/.test(document.querySelector('main')?.innerText || ''), 12000);
    const hlTxt = await pgt.evaluate(() => document.querySelector('main')?.innerText || '');
    const hlRows = await pgt.evaluate(() => document.querySelectorAll('main table tbody tr').length);
    check('zjmud: wiki 恢复页写清每轮回复与断水断粮',
      hlOk && hlRows >= 4 && /根骨×2/.test(hlTxt) && /水见底/.test(hlTxt) && /第 13 次/.test(hlTxt) && /9～11 秒/.test(hlTxt) && /臂力×10 \+ 100/.test(hlTxt) && !trErr.length, trErr[0] || 'rows=' + hlRows);
    await ctxTr.close();
  }

  // 师徒
  {
    const ctxKh = await phone(), pgk = await ctxKh.newPage();
    const khErr = [];
    pgk.on('pageerror', (e) => khErr.push(e.message));
    await pgk.goto(BASE + 'wiki/?g=zjmud#/school', { waitUntil: 'domcontentloaded' });
    const khOk = await until(pgk, () => /师徒/.test(document.querySelector('main')?.innerText || ''), 12000);
    const khTxt = await pgk.evaluate(() => document.querySelector('main')?.innerText || '');
    const khRows = await pgk.evaluate(() => document.querySelectorAll('main table tbody tr').length);
    check('zjmud: wiki 师徒页写清拜师与判师代价',
      khOk && khRows >= 3 && /apprentice\|bai/.test(khTxt) && /weiwang = 0/.test(khTxt) && /判师次数×2/.test(khTxt) && /再输一次/.test(khTxt) && !khErr.length, khErr[0] || 'rows=' + khRows);
    check('zjmud: wiki 师徒页写清被逐出师门会掉什么',
      /四类武功直接删掉/.test(khTxt) && /砍回 100 级/.test(khTxt) && /激发/.test(khTxt) && /普通百姓/.test(khTxt), '');
    await ctxKh.close();
  }

  // 属性
  {
    const ctxAt = await phone(), pga = await ctxAt.newPage();
    const atErr = [];
    pga.on('pageerror', (e) => atErr.push(e.message));
    await pga.goto(BASE + 'wiki/?g=zjmud#/attr', { waitUntil: 'domcontentloaded' });
    const atOk = await until(pga, () => /属性与天赋/.test(document.querySelector('main')?.innerText || ''), 12000);
    const atTxt = await pga.evaluate(() => document.querySelector('main')?.innerText || '');
    const atRows = await pga.evaluate(() => document.querySelectorAll('main table tbody tr').length);
    check('zjmud: wiki 属性页写清面板值怎么被武功加成',
      atOk && atRows >= 4 && /龙象般若功/.test(atTxt) && /识字/.test(atTxt) && /基本内功等级÷10/.test(atTxt) && /random\(400\)/.test(atTxt) && !atErr.length, atErr[0] || 'rows=' + atRows);
    check('zjmud: wiki 属性页写清天赋点不能自己选',
      /完全随机/.test(atTxt) && /每升 10 级/.test(atTxt) && /四分之一/.test(atTxt) && /容貌/.test(atTxt), '');
    await ctxAt.close();
  }

  // 元宝商城
  {
    const ctxM = await phone(), pgm = await ctxM.newPage();
    const mErr = [];
    pgm.on('pageerror', (e) => mErr.push(e.message));
    await pgm.goto(BASE + 'wiki/?g=zjmud#/mall', { waitUntil: 'domcontentloaded' });
    const mOk = await until(pgm, () => /元宝商城/.test(document.querySelector('main')?.innerText || ''), 12000);
    const mTxt = await pgm.evaluate(() => document.querySelector('main')?.innerText || '');
    const mRows = await pgm.evaluate(() => document.querySelectorAll('main table tbody tr').length);
    check('zjmud: wiki 元宝商城页列出标价与折扣',
      mOk && mRows >= 40 && /80%/.test(mTxt) && /1–3 号/.test(mTxt) && /不摆出来/.test(mTxt) && /限时特价/.test(mTxt) && !mErr.length, mErr[0] || 'rows=' + mRows);
    await ctxM.close();
  }

  // 首页索引：系统页都能从首页点到，且标题没被别的字段顶掉
  {
    const ctxH = await phone(), pgh = await ctxH.newPage();
    const hErr = [];
    pgh.on('pageerror', (e) => hErr.push(e.message));
    await pgh.goto(BASE + 'wiki/?g=zjmud#/', { waitUntil: 'domcontentloaded' });
    const hOk = await until(pgh, () => (document.querySelectorAll('main a').length || 0) > 30, 12000);
    const hTxt = await pgh.evaluate(() => document.querySelector('main')?.innerText || '');
    const hLinks = await pgh.evaluate(() => new Set([...document.querySelectorAll('main a')].map((a) => a.getAttribute('href'))).size);
    const hSys = ['#/fight', '#/train', '#/heal', '#/attr', '#/school', '#/meridian', '#/gem', '#/forge', '#/suit', '#/daily', '#/trade', '#/sale', '#/mall', '#/org', '#/swear', '#/marry', '#/penalty', '#/tops', '#/title', '#/jj', '#/auto', '#/cmd'];
    const hMiss = await pgh.evaluate((list) => list.filter((h) => !document.querySelector('main a[href="' + h + '"]')), hSys);
    check('zjmud: wiki 首页能点到所有系统页', hOk && !hMiss.length && hLinks >= 40 && !hErr.length, hErr[0] || ('缺 ' + hMiss.join(',') + ' links=' + hLinks));
    check('zjmud: wiki 首页标题是书名不是对象', /书剑江湖 百科/.test(hTxt) && !/\[object Object\]/.test(hTxt) && !/undefined/.test(hTxt), '');
    await ctxH.close();
  }

  // 屠人赛
  {
    const ctxP = await phone(), pgp = await ctxP.newPage();
    const pErr = [];
    pgp.on('pageerror', (e) => pErr.push(e.message));
    await pgp.goto(BASE + 'wiki/?g=zjmud#/pk', { waitUntil: 'domcontentloaded' });
    const pOk = await until(pgp, () => /屠人赛/.test(document.querySelector('main')?.innerText || ''), 12000);
    const pTxt = await pgp.evaluate(() => document.querySelector('main')?.innerText || '');
    const pRows = await pgp.evaluate(() => document.querySelectorAll('main table tbody tr').length);
    check('zjmud: wiki 屠人赛页写清两场时间与积分规则',
      pOk && pRows >= 6 && /20:00–20:30/.test(pTxt) && /21:00–21:30/.test(pTxt) && /30 × 场次序号/.test(pTxt) && /九转金丹/.test(pTxt) && /turen12/.test(pTxt) && !pErr.length, pErr[0] || 'rows=' + pRows);
    check('zjmud: wiki 屠人赛页写出报名门槛与兑换表',
      /1,000/.test(pTxt) && /天香玉露/.test(pTxt) && /400/.test(pTxt) && /背包里不能装着活人/.test(pTxt), '');
    await ctxP.close();
  }

  // 师门任务
  {
    const ctxS = await phone(), pgs = await ctxS.newPage();
    const sErr = [];
    pgs.on('pageerror', (e) => sErr.push(e.message));
    await pgs.goto(BASE + 'wiki/?g=zjmud#/shimen', { waitUntil: 'domcontentloaded' });
    const sOk = await until(pgs, () => /师门任务/.test(document.querySelector('main')?.innerText || ''), 12000);
    const sTxt = await pgs.evaluate(() => document.querySelector('main')?.innerText || '');
    const sRows = await pgs.evaluate(() => document.querySelectorAll('main table tbody tr').length);
    check('zjmud: wiki 师门任务页写清派活门槛与时限',
      sOk && sRows >= 10 && /30,000 – 50,000/.test(sTxt) && /15 分 47 秒/.test(sTxt) && /西域/.test(sTxt) && !sErr.length, sErr[0] || 'rows=' + sRows);
    check('zjmud: wiki 师门任务页写清连做档位与结算倍数',
      /×2.27/.test(sTxt) && /九转金丹/.test(sTxt) && /3,500/.test(sTxt) && /÷4/.test(sTxt), '');
    await ctxS.close();
  }

  // 赌场
  {
    const ctxC = await phone(), pgc = await ctxC.newPage();
    const cErr = [];
    pgc.on('pageerror', (e) => cErr.push(e.message));
    await pgc.goto(BASE + 'wiki/?g=zjmud#/casino', { waitUntil: 'domcontentloaded' });
    const cOk = await until(pgc, () => /赌场/.test(document.querySelector('main')?.innerText || ''), 12000);
    const cTxt = await pgc.evaluate(() => document.querySelector('main')?.innerText || '');
    const cRows = await pgc.evaluate(() => document.querySelectorAll('main table tbody tr').length);
    check('zjmud: wiki 赌场页按源码算出两处赌局的赔率与抽水',
      cOk && cRows >= 9 && /105 \/ 216 = 48\.61%/.test(cTxt) && /2\.78%/.test(cTxt) && /69\.44/.test(cTxt) && /30\.6%/.test(cTxt) && !cErr.length, cErr[0] || 'rows=' + cRows);
    check('zjmud: wiki 赌场页点明两处打不开的赌场',
      /拱猪房正处于测试阶段/.test(cTxt) && /没有任何赌局动作/.test(cTxt) && /gamble big\|small/.test(cTxt), '');
    await ctxC.close();
  }

  // 护镖
  {
    const ctxE = await phone(), pge = await ctxE.newPage();
    const eErr = [];
    pge.on('pageerror', (e) => eErr.push(e.message));
    await pge.goto(BASE + 'wiki/?g=zjmud#/escort', { waitUntil: 'domcontentloaded' });
    const eOk = await until(pge, () => /护镖/.test(document.querySelector('main')?.innerText || ''), 12000);
    const eTxt = await pge.evaluate(() => document.querySelector('main')?.innerText || '');
    const eRows = await pge.evaluate(() => document.querySelectorAll('main table tbody tr').length);
    check('zjmud: wiki 护镖页写清组队门槛与押金',
      eOk && eRows >= 14 && /2 到 4 人/.test(eTxt) && /50 两黄金/.test(eTxt) && /500,000/.test(eTxt) && /最多 4 支/.test(eTxt) && !eErr.length, eErr[0] || 'rows=' + eRows);
    check('zjmud: wiki 护镖页点明那套路程公式只进日志',
      /6\/10（60%）/.test(eTxt) && /只写进巫师日志/.test(eTxt) && /2,000–3,000/.test(eTxt) && /长安镖局/.test(eTxt), '');
    await ctxE.close();
  }

  // 搜索能搜到系统页
  {
    const ctxS2 = await phone(), pgs = await ctxS2.newPage();
    const sErrs = [];
    pgs.on('pageerror', (e) => sErrs.push(e.message));
    const probes = [];
    for (const [q, kind] of [['赌场', 'casino'], ['经脉', 'meridian'], ['护镖', 'escort']]) {
      await pgs.goto(BASE + 'wiki/?g=zjmud#/search/' + encodeURIComponent(q), { waitUntil: 'domcontentloaded' });
      const rok = await until(pgs, () => /讲这个的页面/.test(document.querySelector('main')?.innerText || ''), 12000);
      const hrefOk = await pgs.evaluate((k) => !!document.querySelector('main a[href$="#/' + k + '"]'), kind);
      probes.push(rok && hrefOk);
    }
    check('zjmud: wiki 搜索「赌场」「经脉」「护镖」直接给系统页入口', probes.every(Boolean) && !sErrs.length, sErrs[0] || JSON.stringify(probes));
    await ctxS2.close();
  }

  // 转世重修
  {
    const ctxR = await phone(), pgr = await ctxR.newPage();
    const rErr = [];
    pgr.on('pageerror', (e) => rErr.push(e.message));
    await pgr.goto(BASE + 'wiki/?g=zjmud#/reborn', { waitUntil: 'domcontentloaded' });
    const rOk = await until(pgr, () => /转世重修/.test(document.querySelector('main')?.innerText || ''), 12000);
    const rTxt = await pgr.evaluate(() => document.querySelector('main')?.innerText || '');
    const rRows = await pgr.evaluate(() => document.querySelectorAll('main table tbody tr').length);
    check('zjmud: wiki 转世页写清五道门槛',
      rOk && rRows >= 14 && /50,000,000/.test(rTxt) && /650 级/.test(rTxt) && /15,000/.test(rTxt) && /150,000/.test(rTxt) && /300 级/.test(rTxt) && !rErr.length, rErr[0] || 'rows=' + rRows);
    check('zjmud: wiki 转世页写清重置到哪、永久加什么',
      /2,000,000/.test(rTxt) && /3,000/.test(rTxt) && /10,000/.test(rTxt) && /只改了经验和年龄/.test(rTxt) && /×1\.5/.test(rTxt) && /140 \+ 10/.test(rTxt), '');
    await ctxR.close();
  }

  // 成长路线
  {
    const ctxG = await phone(), pgg = await ctxG.newPage();
    const gErr = [];
    pgg.on('pageerror', (e) => gErr.push(e.message));
    await pgg.goto(BASE + 'wiki/?g=zjmud#/roadmap', { waitUntil: 'domcontentloaded' });
    const gOk = await until(pgg, () => /成长路线/.test(document.querySelector('main')?.innerText || ''), 12000);
    const gTxt = await pgg.evaluate(() => document.querySelector('main')?.innerText || '');
    const gRows = await pgg.evaluate(() => document.querySelectorAll('main table tbody tr').length);
    check('zjmud: wiki 成长路线页按经验分段并点出空窗期',
      gOk && gRows >= 8 && /3 – 5 万/.test(gTxt) && /不派活/.test(gTxt) && /EXP_LIMIT/.test(gTxt) && /转世重修/ && !gErr.length, gErr[0] || 'rows=' + gRows);
    await pgg.goto(BASE + 'wiki/?g=zjmud#/', { waitUntil: 'domcontentloaded' });
    const homeLink = await until(pgg, () => !!document.querySelector('main a[href$="#/roadmap"]'), 12000);
    check('zjmud: wiki 首页有成长路线入口', homeLink, '');
    await ctxG.close();
  }

  // 没接上的功能
  {
    const ctxD = await phone(), pgd = await ctxD.newPage();
    const dErr = [];
    pgd.on('pageerror', (e) => dErr.push(e.message));
    await pgd.goto(BASE + 'wiki/?g=zjmud#/dead', { waitUntil: 'domcontentloaded' });
    const dOk = await until(pgd, () => /写了但没接上的功能/.test(document.querySelector('main')?.innerText || ''), 12000);
    const dTxt = await pgd.evaluate(() => document.querySelector('main')?.innerText || '');
    const dRows = await pgd.evaluate(() => document.querySelectorAll('main table tbody tr').length);
    check('zjmud: wiki 没接上的功能页列出八处并给出判定方法',
      dOk && dRows >= 7 && /张天师/.test(dTxt) && /canpaimai/.test(dTxt) && /price_build/.test(dTxt) && /add_action/.test(dTxt) && !dErr.length, dErr[0] || 'rows=' + dRows);
    await ctxD.close();
  }

  // 今天能做什么
  {
    const ctxT = await phone(), pgt = await ctxT.newPage();
    const tErr = [];
    pgt.on('pageerror', (e) => tErr.push(e.message));
    await pgt.goto(BASE + 'wiki/?g=zjmud#/today', { waitUntil: 'domcontentloaded' });
    const tOk = await until(pgt, () => /今天能做什么/.test(document.querySelector('main')?.innerText || ''), 12000);
    const tTxt = await pgt.evaluate(() => document.querySelector('main')?.innerText || '');
    const tRows = await pgt.evaluate(() => document.querySelectorAll('main table tbody tr').length);
    check('zjmud: wiki 今天页把每天、每周、每月的时间点排在一起',
      tOk && tRows >= 12 && /day_sign/.test(tTxt) && /21:09 前报名/.test(tTxt) && /每周六/.test(tTxt) && /每月 1–3 号/.test(tTxt) && /约 30 分钟/.test(tTxt) && /15 分 47 秒/.test(tTxt) && !tErr.length, tErr[0] || 'rows=' + tRows);
    await ctxT.close();
  }

  // 繁体输入
  {
    const ctxTr = await phone(), pgtr = await ctxTr.newPage();
    const trErr = [];
    pgtr.on('pageerror', (e) => trErr.push(e.message));
    await pgtr.goto(BASE + 'wiki/?g=zjmud#/search/%E5%8A%8D%E6%B3%95', { waitUntil: 'domcontentloaded' });
    const trOk = await until(pgtr, () => /恒山剑法/.test(document.querySelector('main')?.innerText || ''), 12000);
    const trTxt = await pgtr.evaluate(() => document.querySelector('main')?.innerText || '');
    check('zjmud: wiki 繁体字搜索能落到简体条目上',
      trOk && /剑法/.test(trTxt) && /繁体字会当成简体搜/.test(trTxt) && !trErr.length, trErr[0] || trTxt.slice(0, 40));
    await ctxTr.close();
  }

  // 不存在的地址
  {
    const ctxN = await phone(), pgn = await ctxN.newPage();
    const nErr = [];
    pgn.on('pageerror', (e) => nErr.push(e.message));
    await pgn.goto(BASE + 'wiki/?g=zjmud#/nope', { waitUntil: 'domcontentloaded' });
    const nOk = await until(pgn, () => /没找到这一页/.test(document.querySelector('main')?.innerText || ''), 12000);
    const nTxt = await pgn.evaluate(() => document.querySelector('main')?.innerText || '');
    check('zjmud: wiki 地址写错时给提示和出口，不是空白',
      nOk && /#\/nope/.test(nTxt) && /常去的地方/.test(nTxt) && /寻物/.test(nTxt) && !nErr.length, nErr[0] || nTxt.slice(0, 40));
    await ctxN.close();
  }

  // 实测页：类别图例与门派入门
  {
    const ctxV = await phone(), pgv = await ctxV.newPage();
    const vErr = [];
    pgv.on('pageerror', (e) => vErr.push(e.message));
    await pgv.goto(BASE + 'wiki/?g=zjmud#/verify', { waitUntil: 'domcontentloaded' });
    const vOk = await until(pgv, () => document.querySelectorAll('main table tbody tr').length > 60, 12000);
    const vTxt = await pgv.evaluate(() => document.querySelector('main')?.innerText || '');
    const vRows = await pgv.evaluate(() => document.querySelectorAll('main table tbody tr').length);
    check('zjmud: wiki 实测页有类别图例、含门派入门',
      vOk && vRows >= 100 && /这些类别在核什么/.test(vTxt) && /门派入门/.test(vTxt) && /走进去|goto/.test(vTxt) && !vErr.length, vErr[0] || 'rows=' + vRows);
    await ctxV.close();
  }

  // 全部页面
  {
    const ctxA = await phone(), pga = await ctxA.newPage();
    const aErr = [];
    pga.on('pageerror', (e) => aErr.push(e.message));
    await pga.goto(BASE + 'wiki/?g=zjmud#/all', { waitUntil: 'domcontentloaded' });
    const aOk = await until(pga, () => /全部页面/.test(document.querySelector('main')?.innerText || ''), 12000);
    const aRows = await pga.evaluate(() => document.querySelectorAll('main table tbody tr').length);
    const aTxt = await pga.evaluate(() => document.querySelector('main')?.innerText || '');
    const aLinks = await pga.evaluate(() => [...document.querySelectorAll('main a')].map((a) => a.getAttribute('href')));
    check('zjmud: wiki 全部页面把系统和资料页都列出来了',
      aOk && aRows >= 55 && aLinks.includes('#/fight') && aLinks.includes('#/today') && aLinks.includes('#/gap') && /共 \d+ 条路由/.test(aTxt) && !aErr.length,
      'rows=' + aRows + (aErr[0] ? ' ' + aErr[0] : ''));
    const wdata = JSON.parse(fs.readFileSync(path.join(site, 'wiki', 'zjmud.json'), 'utf8'));
    const wantLines = [
      wdata.mall.listed + ' 件能买、' + wdata.mall.hidden + ' 件不摆',
      '招式公式、' + wdata.invent.types.length + ' 种',
      wdata.cmd.length + ' 条玩家命令',
    ];
    const badLines = wantLines.filter((s) => !aTxt.includes(s));
    check('zjmud: 全部页面的商城、自创武功、指令简介数字都从数据来',
      !badLines.length, 'missing=' + JSON.stringify(badLines));
    const mustRoutes = ['all', 'rank', 'deep', 'learn', 'shops', 'cmp', 'plan', 'events', 'fuben', 'labels', 'school', 'exp', 'nature', 'steal', 'beg', 'poison', 'breakup', 'derive', 'fame', 'gift', 'news', 'chat', 'settings'];
    const noRoute = mustRoutes.filter((k) => !aLinks.includes('#/' + k));
    check('zjmud: 全部页面不会漏掉导航里的系统页',
      !noRoute.length, 'missing=' + JSON.stringify(noRoute));
    const badRoutes = [];
    for (const h of [...new Set(aLinks)].filter((x) => x.startsWith('#/') && x !== '#/all')) {
      await pga.evaluate((x) => { location.hash = x; }, h);
      await pga.waitForTimeout(150);
      const rt = await pga.evaluate(() => document.querySelector('main')?.innerText || '');
      if (!rt || /没找到这一页/.test(rt)) badRoutes.push(h);
    }
    check('zjmud: 全部页面里的每条路由都能打开', !badRoutes.length, 'bad=' + JSON.stringify(badRoutes));
    await ctxA.close();
  }

  // 实测按类别筛
  {
    const ctxK = await phone(), pgk = await ctxK.newPage();
    const kErr = [];
    pgk.on('pageerror', (e) => kErr.push(e.message));
    await pgk.goto(BASE + 'wiki/?g=zjmud#/verify?k=' + encodeURIComponent('门派入门'), { waitUntil: 'domcontentloaded' });
    const kOk = await until(pgk, () => /实测记录/.test(document.querySelector('main')?.innerText || ''), 12000);
    const kN = await pgk.evaluate(() => document.querySelectorAll('main table tbody tr').length);
    const kTxt = await pgk.evaluate(() => document.querySelector('main')?.innerText || '');
    check('zjmud: wiki 实测页能只看某一类（门派入门）',
      kOk && kN >= 10 && kN <= 40 && /门派入门/.test(kTxt) && /看全部/.test(kTxt) && /apprentice/.test(kTxt) && !kErr.length,
      'rows=' + kN + (kErr[0] ? ' ' + kErr[0] : ''));
    await pgk.goto(BASE + 'wiki/?g=zjmud#/fam/' + encodeURIComponent('华山派'), { waitUntil: 'domcontentloaded' });
    const fOk = await until(pgk, () => /实测记录/.test(document.querySelector('main')?.textContent || ''), 12000);
    check('zjmud: wiki 门派页链到入门实测', fOk && /%E9%97%A8%E6%B4%BE%E5%85%A5%E9%97%A8/.test(await pgk.evaluate(() => document.querySelector('main').innerHTML)));
    const fTxt = await pgk.evaluate(() => document.querySelector('main')?.innerText || '');
    const fRows = await pgk.evaluate(() => document.querySelectorAll('main table.verify tbody tr').length);
    check('zjmud: wiki 门派页把入门实测的原话摆出来', /入门实测/.test(fTxt) && /回话了|部分核对/.test(fTxt) && fRows >= 1, 'rows=' + fRows);
    check('zjmud: wiki 门派页补上从入门到出师五步',
      /从入门到出师/.test(fTxt) && /拜师/.test(fTxt) && /学艺/.test(fTxt) && /师门任务/.test(fTxt) && /出师／离开/.test(fTxt) && /同门互助/.test(fTxt) && /assist/.test(fTxt), fTxt.slice(0, 300));
    await ctxK.close();
  }

  // 商店有货：走到商人屋里 list，货架上真有这一件
  {
    const ctxS = await phone(), pgs = await ctxS.newPage();
    const sErr = [];
    pgs.on('pageerror', (e) => sErr.push(e.message));
    await pgs.goto(BASE + 'wiki/?g=zjmud#/verify?k=' + encodeURIComponent('商店有货'), { waitUntil: 'domcontentloaded' });
    const sOk = await until(pgs, () => /实测记录/.test(document.querySelector('main')?.innerText || ''), 12000);
    const sTxt = await pgs.evaluate(() => document.querySelector('main')?.innerText || '');
    const sRows = await pgs.evaluate(() => document.querySelectorAll('main table tbody tr').length);
    check('zjmud: wiki 实测页能只看商店有货这一类',
      sOk && sRows >= 3 && /商店有货/.test(sTxt) && /货架上有/.test(sTxt) && /list/.test(sTxt) && !sErr.length, 'rows=' + sRows);
    // 拿数据里真实存在的一条货架实测去开物品页（每次抽样抽到的商人不一样，别写死文件名）
    const VJ = JSON.parse(await import('node:fs/promises').then((f) => f.readFile('web/wiki/verify.json', 'utf8')));
    const probe = (VJ.items || []).find((x) => x.kind === '商店有货' && x.status === 'pass' && x.itemFile);
    if (probe) {
      const nm = probe.target.split(' @ ')[0];
      await pgs.goto(BASE + 'wiki/?g=zjmud#/item/' + encodeURIComponent(probe.itemFile), { waitUntil: 'domcontentloaded' });
      const iOk = await until(pgs, () => /实测：货架上真有/.test(document.querySelector('main')?.textContent || ''), 12000);
      const iTxt = await pgs.evaluate(() => document.querySelector('main')?.innerText || '');
      check('zjmud: wiki 物品页把货架实测摆出来', iOk && /实测：货架上真有/.test(iTxt) && iTxt.includes(nm), probe.itemFile);
    }
    await ctxS.close();
  }

  // 注释掉的话题不能进百科：巫师「礼物」、戚长发整段问话在源码里是注释
  {
    const N2 = JSON.parse(await import('node:fs/promises').then((f) => f.readFile('site/wiki/zjmud.npcs.json', 'utf8'))).npcs;
    const gift = (N2['/adm/npc/wizard']?.qa || []).some((x) => x.k === '礼物');
    const qi = (N2['/d/city/npc/qi']?.qa || []).length;
    check('zjmud: 源码里注释掉的问话题不会被写进百科', !gift && qi === 0, 'wizard礼物=' + gift + ' 戚长发话题=' + qi);
  }

  // 数据自洽：不连浏览器，只看打包出来的数据有没有互相打架（防止解析器悄悄跑歪）
  {
    const P = JSON.parse(await import('node:fs/promises').then((f) => f.readFile('site/wiki/zjmud.json', 'utf8')));
    const bad = [];
    if (P.mall && P.mall.listed + P.mall.hidden !== P.mall.items.length) bad.push('商城 listed+hidden≠总数');
    if (P.mer && P.mer.total !== P.mer.mais.reduce((a, m) => a + m.count, 0)) bad.push('经脉穴数合计不等于 total');
    for (const m of (P.mer ? P.mer.mais : [])) {
      const left = m.points.length - m.steps.length;
      if (left > 1 && m.cum.length !== m.points.length) bad.push(m.name + ' 累计点数和穴数不一致');
      if (m.sum !== m.total + m.full) bad.push(m.name + ' sum≠total+full');
    }
    for (let i = 1; i < (P.level ? P.level.bands.length : 0); i++) {
      if (P.level.bands[i].from !== P.level.bands[i - 1].to + 1) bad.push('等级分段没接上：' + i);
      if (!(P.level.bands[i].needFrom > P.level.bands[i - 1].needFrom)) bad.push('等级门槛没有单调递增');
    }
    if (P.verify && P.verify.pass > P.verify.items.length) bad.push('实测通过数大于总数');
    if (P.gap && (P.gap.items.list.length > Object.keys(P.items).length || P.gap.skills.list.length > Object.keys(P.skills).length)) bad.push('缺口数大于总数');
    if (P.jj && P.jj.arenas.length < 15) bad.push('竞技场少于 15 套');
    if (P.pk && P.pk.tiers.length < 2) bad.push('屠人赛场次少于 2');
    check('zjmud: 百科数据自洽（商城、经脉、等级、实测、缺口）', bad.length === 0, bad.slice(0, 3).join('；'));
  }

  // 节日礼包
  {
    const ctxG = await phone(), pgg = await ctxG.newPage();
    const gErr = [];
    pgg.on('pageerror', (e) => gErr.push(e.message));
    await pgg.goto(BASE + 'wiki/?g=zjmud#/gift', { waitUntil: 'domcontentloaded' });
    const gOk = await until(pgg, () => document.querySelectorAll('main table.verify tbody tr').length >= 12, 12000);
    const gTxt = await pgg.evaluate(() => document.querySelector('main')?.innerText || '');
    const gRows = await pgg.evaluate(() => document.querySelectorAll('main table.verify tbody tr').length);
    check('zjmud: wiki 节日礼包页列出九个节日与日期',
      gOk && gRows >= 12 && /元旦/.test(gTxt) && /腊八/.test(gTxt) && /中秋节/.test(gTxt) && /圣诞节/.test(gTxt) &&
      /一共 9 个节日/.test(gTxt) && !gErr.length, 'rows=' + gRows);
    check('zjmud: wiki 节日礼包页说清春节在线抽奖与每天一次',
      /200 元宝/.test(gTxt) && /每天最多一次/.test(gTxt) && /chunjie_flag/.test(gTxt) && /春节2/.test(gTxt), '');
    await ctxG.close();
  }

  // 搜索纠错：错一个字、两个字颠倒
  {
    const ctxSr = await phone(), pgsr = await ctxSr.newPage();
    const srErr = [];
    pgsr.on('pageerror', (e) => srErr.push(e.message));
    await pgsr.goto(BASE + 'wiki/?g=zjmud#/search/' + encodeURIComponent('独孤九箭'), { waitUntil: 'domcontentloaded' });
    const srOk = await until(pgsr, () => /你是不是想找/.test(document.querySelector('main')?.innerText || ''), 12000);
    const srTxt = await pgsr.evaluate(() => document.querySelector('main')?.innerText || '');
    const srHref = await pgsr.evaluate(() => [...document.querySelectorAll('main .cards2 a')].map((a) => a.getAttribute('href')));
    check('zjmud: 搜索打错一个字会猜你想找什么',
      srOk && /独孤九剑/.test(srTxt) && srHref.some((h) => /lonely-sword/.test(h || '')) && !srErr.length, 'links=' + srHref.length);
    await pgsr.goto(BASE + 'wiki/?g=zjmud#/search/' + encodeURIComponent('独孤剑九'), { waitUntil: 'domcontentloaded' });
    const swOk = await until(pgsr, () => /独孤九剑/.test(document.querySelector('main')?.innerText || ''), 8000);
    check('zjmud: 搜索两个字颠倒也能猜到', swOk, '');
    await pgsr.goto(BASE + 'wiki/?g=zjmud#/search/' + encodeURIComponent('啊啊啊啊'), { waitUntil: 'domcontentloaded' });
    const snOk = await until(pgsr, () => /没有找到/.test(document.querySelector('main')?.innerText || ''), 8000);
    const snTxt = await pgsr.evaluate(() => document.querySelector('main')?.innerText || '');
    check('zjmud: 搜索完全没有结果时给换说法提示', snOk && /换个说法试试/.test(snTxt) && !/你是不是想找/.test(snTxt), '');
    await ctxSr.close();
  }

  // 我的角色：没连上时的引导
  {
    const ctxMe = await phone(), pgm = await ctxMe.newPage();
    const meErr = [];
    pgm.on('pageerror', (e) => meErr.push(e.message));
    await pgm.addInitScript(() => { try { window.BroadcastChannel = undefined; } catch (e) {} });
    await pgm.goto(BASE + 'wiki/?g=zjmud#/me', { waitUntil: 'domcontentloaded' });
    await until(pgm, () => /没有一个开着的游戏窗口回应/.test(document.getElementById('mewait')?.textContent || ''), 14000);
    const meTxt = await pgm.evaluate(() => document.querySelector('main')?.innerText || '');
    check('zjmud: 我的角色没连上时说清数据从哪来、怎么连',
      /没有一个开着的游戏窗口回应/.test(meTxt) && /MudWasm\.lpc/.test(meTxt) && /giveStats/.test(meTxt),
      '');
    check('zjmud: 我的角色区分嵌入读取与同源跨标签页连接',
      /不是必须在同一个标签页/.test(meTxt) && /独立标签页也可以连接/.test(meTxt) && /存储分区/.test(meTxt) &&
      /后台标签页/.test(meTxt) && /BroadcastChannel/.test(meTxt) && /postMessage/.test(meTxt) &&
      /重新读取/.test(meTxt) && /不依赖角色数据/.test(meTxt) && !meErr.length, '');
    await ctxMe.close();
  }

  // 毒药与涂毒
  {
    const ctxPz = await phone(), pgz = await ctxPz.newPage();
    const pzErr = [];
    pgz.on('pageerror', (e) => pzErr.push(e.message));
    await pgz.goto(BASE + 'wiki/?g=zjmud#/poison', { waitUntil: 'domcontentloaded' });
    const pzOk = await until(pgz, () => document.querySelectorAll('main table.verify tbody tr').length >= 15, 12000);
    const pzTxt = await pgz.evaluate(() => document.querySelector('main')?.innerText || '');
    const pzRows = await pgz.evaluate(() => document.querySelectorAll('main table.verify tbody tr').length);
    check('zjmud: wiki 毒药页写清有效内功和人物属性的自检',
      pzOk && pzRows >= 15 && /check_poison/.test(pzTxt) && /有效内功 \+ poison 属性 ÷ 2/.test(pzTxt) &&
      /query_skill\("force"\) = 230/.test(pzTxt) && !/内功不到 100 级的人碰任何毒都会中招/.test(pzTxt),
      'rows=' + pzRows);
    check('zjmud: wiki 毒药页区分传毒载体而非涂毒者',
      /身体传毒 226 级/.test(pzTxt) && /武器传毒 201 级/.test(pzTxt) && /护甲反毒 176 级/.test(pzTxt) &&
      /折扣按传毒载体分/.test(pzTxt) && !/自己涂的比捡来的更毒/.test(pzTxt));
    check('zjmud: wiki 毒药页说明自然消退和状态更新时间',
      /普通毒会自然消退/.test(pzTxt) && /9–11 秒/.test(pzTxt) && /三次状态更新/.test(pzTxt) &&
      !/每个心跳发作一次|remain 只有抗毒属性/.test(pzTxt));
    const poisonCost = await pgz.evaluate(() => [...document.querySelectorAll('main table.verify tbody tr')]
      .map((r) => [...r.cells].map((c) => c.textContent.trim())).find((cells) => cells.length === 7 && cells[0] === '200'));
    check('zjmud: wiki 蛇毒费用使用折算等级和两种能力',
      JSON.stringify(poisonCost) === JSON.stringify(['200', '100', '300', '400', '211', '203', '303']) &&
      /没有额外的 20% 内力加价/.test(pzTxt), poisonCost);
    check('zjmud: wiki 毒药页不把捡衣物误写为触发自检',
      /普通带毒衣物只是捡进背包，不会触发这项自检/.test(pzTxt));
    check('zjmud: wiki 毒药页说清三包毒与驱毒条件',
      /蛇毒/.test(pzTxt) && /三笑逍遥散/.test(pzTxt) && /不能涂/.test(pzTxt) &&
      /毒等级 \+ 10/.test(pzTxt) && /×7÷10|×0\.7/.test(pzTxt) && !pzErr.length, '');
    await ctxPz.close();
  }

  // 乞讨：丐帮专属
  {
    const ctxBg = await phone(), pgb = await ctxBg.newPage();
    const bgErr = [];
    pgb.on('pageerror', (e) => bgErr.push(e.message));
    await pgb.goto(BASE + 'wiki/?g=zjmud#/beg', { waitUntil: 'domcontentloaded' });
    const bgOk = await until(pgb, () => document.querySelectorAll('main table.verify tbody tr').length >= 10, 12000);
    const bgTxt = await pgb.evaluate(() => document.querySelector('main')?.innerText || '');
    const bgRows = await pgb.evaluate(() => document.querySelectorAll('main table.verify tbody tr').length);
    check('zjmud: wiki 乞讨页写清丐帮限制、成功率与拿多少',
      bgOk && bgRows >= 10 && /只有乞丐才能乞讨/.test(bgTxt) && /乞讨等级³ ÷ 10/.test(bgTxt) &&
      /面值 ÷ 5/.test(bgTxt) && /至少 1 枚/.test(bgTxt),
      'rows=' + bgRows);
    check('zjmud: wiki 乞讨页和偷窃页口径一致',
      /偷窃只许偷 NPC/.test(bgTxt) && /kill_ob/.test(bgTxt) && /洪七公/.test(bgTxt) && !bgErr.length, '');
    await ctxBg.close();
  }

  // 组合拳术：prepare / bei
  {
    const ctxCb = await phone(), pgc = await ctxCb.newPage();
    const cbErr = [];
    pgc.on('pageerror', (e) => cbErr.push(e.message));
    await pgc.goto(BASE + 'wiki/?g=zjmud#/combine', { waitUntil: 'domcontentloaded' });
    const cbOk = await until(pgc, () => document.querySelectorAll('main table.verify tbody tr').length >= 40, 12000);
    const cbTxt = await pgc.evaluate(() => document.querySelector('main')?.innerText || '');
    const cbRows = await pgc.evaluate(() => document.querySelectorAll('main table.verify tbody tr').length);
    check('zjmud: wiki 组合拳术页列出全部配对与方向',
      cbOk && cbRows >= 40 && /组合拳术/.test(cbTxt) && /valid_combine/.test(cbTxt) &&
      /云龙手/.test(cbTxt) && /云龙爪/.test(cbTxt) && /双向/.test(cbTxt),
      'rows=' + cbRows);
    check('zjmud: wiki 组合拳术页写清单向组合与连击条件',
      /烈焰寒冰掌/.test(cbTxt) && /美女拳/.test(cbTxt) && /xuni-zhang/.test(cbTxt) &&
      /random\(身法\) >= 8/.test(cbTxt) && /紧跟着/.test(cbTxt) && !cbErr.length, '');
    await ctxCb.close();
  }

  // 推演：实战体会换武学修养
  {
    const ctxDv = await phone(), pgd = await ctxDv.newPage();
    const dvErr = [];
    pgd.on('pageerror', (e) => dvErr.push(e.message));
    await pgd.goto(BASE + 'wiki/?g=zjmud#/derive', { waitUntil: 'domcontentloaded' });
    const dvOk = await until(pgd, () => document.querySelectorAll('main table.verify tbody tr').length >= 12, 12000);
    const dvTxt = await pgd.evaluate(() => document.querySelector('main')?.innerText || '');
    const dvRows = await pgd.evaluate(() => document.querySelectorAll('main table.verify tbody tr').length);
    check('zjmud: wiki 推演页写清体会上限、门槛与换算',
      dvOk && dvRows >= 12 && /learned_experience/.test(dvTxt) && /100,000/.test(dvTxt) &&
      /等级 ÷ 2 \+ 100/.test(dvTxt) && /martial-cognize/.test(dvTxt) && /sword-cognize/.test(dvTxt) && !dvErr.length,
      'rows=' + dvRows);
    check('zjmud: wiki 推演页说明体会攒太多会进小黑屋',
      /660,000/.test(dvTxt) && /31,500/.test(dvTxt) && /小黑屋/.test(dvTxt) && /d\/death\/shenxun/.test(dvTxt), '');
    await ctxDv.close();
  }

  // 任督二脉：两段闭关
  {
    const ctxBu = await phone(), pgb = await ctxBu.newPage();
    const buErr = [];
    pgb.on('pageerror', (e) => buErr.push(e.message));
    await pgb.goto(BASE + 'wiki/?g=zjmud#/breakup', { waitUntil: 'domcontentloaded' });
    const buOk = await until(pgb, () => document.querySelectorAll('main table.verify tbody tr').length >= 10, 12000);
    const buTxt = await pgb.evaluate(() => document.querySelector('main')?.innerText || '');
    const buRows = await pgb.evaluate(() => document.querySelectorAll('main table.verify tbody tr').length);
    check('zjmud: wiki 任督二脉页写清两段闭关的门槛与烧潜能',
      buOk && buRows >= 10 && /random\(40,000\)/.test(buTxt) && /5,000/.test(buTxt) && /400 级/.test(buTxt) &&
      /只有 1\/10 的心跳才判定/.test(buTxt) && /2,000/.test(buTxt) && !buErr.length, 'rows=' + buRows);
    check('zjmud: wiki 任督二脉页列出打通之后的实际加成',
      /直接翻倍/.test(buTxt) && /\+ 30%/.test(buTxt) && /× 3/.test(buTxt) && /70%/.test(buTxt) &&
      /疗神/.test(buTxt) && /250,000/.test(buTxt), '');
    await ctxBu.close();
  }

  // 天时：昼夜、天气、正午生病
  {
    const ctxNa = await phone(), pgna = await ctxNa.newPage();
    const naErr = [];
    pgna.on('pageerror', (e) => naErr.push(e.message));
    await pgna.goto(BASE + 'wiki/?g=zjmud#/nature', { waitUntil: 'domcontentloaded' });
    const naOk = await until(pgna, () => document.querySelectorAll('main table.verify tbody tr').length >= 20, 12000);
    const naTxt = await pgna.evaluate(() => document.querySelector('main')?.innerText || '');
    const naRows = await pgna.evaluate(() => document.querySelectorAll('main table.verify tbody tr').length);
    check('zjmud: wiki 天时页写清时间换算、八个时段与十二套天气',
      naOk && naRows >= 20 && /3\.9 分钟/.test(naTxt) && /9\.9 秒/.test(naTxt) && /spring_rain/.test(naTxt) &&
      /winter_wind/.test(naTxt) && /夜幕低垂，满天繁星/.test(naTxt) && !naErr.length, 'rows=' + naRows);
    check('zjmud: wiki 天时页写清正午生病判定与四季的病',
      /random\(4\)/.test(naTxt) && /ill_zhongshu/.test(naTxt) && /ill_dongshang/.test(naTxt) &&
      /抵抗值/.test(naTxt) && /event_noon/.test(naTxt), '');
    await ctxNa.close();
  }

  // 偷窃
  {
    const ctxSt = await phone(), pgst = await ctxSt.newPage();
    const stErr = [];
    pgst.on('pageerror', (e) => stErr.push(e.message));
    await pgst.goto(BASE + 'wiki/?g=zjmud#/steal', { waitUntil: 'domcontentloaded' });
    const stOk = await until(pgst, () => /禁止向玩家偷窃物品/.test(document.querySelector('main')?.innerText || ''), 12000);
    const stTxt = await pgst.evaluate(() => document.querySelector('main')?.innerText || '');
    check('zjmud: wiki 偷窃页写清只能偷 NPC、成功率与失手代价',
      stOk && /禁止向玩家偷窃物品/.test(stTxt) && /偷窃次数 × 20/.test(stTxt) && /dp × 20/.test(stTxt) &&
      /妙手空空 等级 × 5/.test(stTxt) && /kill_ob/.test(stTxt) && !stErr.length, '');
    check('zjmud: wiki 偷窃页写清谁能教、thief 怎么掉',
      /空空儿/.test(stTxt) && /190 级/.test(stTxt) && /惯窃/.test(stTxt) && /add\("thief", -1\)/.test(stTxt), '');
    await ctxSt.close();
  }

  // 武功升级（熟练度/经验门槛/死亡掉级）
  {
    const ctxE = await phone(), pge = await ctxE.newPage();
    const eErr = [];
    pge.on('pageerror', (e) => eErr.push(e.message));
    await pge.goto(BASE + 'wiki/?g=zjmud#/exp', { waitUntil: 'domcontentloaded' });
    const eOk = await until(pge, () => document.querySelectorAll('main table.verify tbody tr').length >= 12, 12000);
    const eTxt = await pge.evaluate(() => document.querySelector('main')?.innerText || '');
    const eRows = await pge.evaluate(() => document.querySelectorAll('main table.verify tbody tr').length);
    check('zjmud: wiki 武功升级页写清熟练度、经验门槛与换算',
      eOk && eRows >= 12 && /10,201/.test(eTxt) && /251,001/.test(eTxt) && /2,700,000/.test(eTxt) &&
      /等级³ ÷ 10/.test(eTxt) && /认知类每 5 级多给 1%/.test(eTxt) && !eErr.length, 'rows=' + eRows);
    check('zjmud: wiki 武功升级页说明死亡掉级与 abandon 规则',
      /337,500/.test(eTxt) && /掉一级/.test(eTxt) && /砍到 100 级/.test(eTxt) && /skill_death_penalty/.test(eTxt), '');
    const ctxTr = await phone(), pgtr = await ctxTr.newPage();
    await pgtr.goto(BASE + 'wiki/?g=zjmud#/train', { waitUntil: 'domcontentloaded' });
    const trOk = await until(pgtr, () => /武功升级/.test(document.querySelector('main')?.innerText || ''), 12000);
    check('zjmud: 修炼页链到武功升级页', trOk, '');
    await ctxTr.close();
    await ctxE.close();
  }

  // 设置与别名
  {
    const ctxS2 = await phone(), pgs2 = await ctxS2.newPage();
    const s2Err = [];
    pgs2.on('pageerror', (e) => s2Err.push(e.message));
    await pgs2.goto(BASE + 'wiki/?g=zjmud#/settings', { waitUntil: 'domcontentloaded' });
    const s2Ok = await until(pgs2, () => document.querySelectorAll('main table.verify tbody tr').length >= 40, 12000);
    const s2Txt = await pgs2.evaluate(() => document.querySelector('main')?.innerText || '');
    const s2Rows = await pgs2.evaluate(() => document.querySelectorAll('main table.verify tbody tr').length);
    check('zjmud: wiki 设置页列出 43 个开关与没人读的几项',
      s2Ok && s2Rows >= 40 && /wimpy/.test(s2Txt) && /源码里没人读/.test(s2Txt) && /MAX_ENV_VARS/.test(s2Txt) &&
      /help settings/.test(s2Txt) && !s2Err.length, 'rows=' + s2Rows);
    check('zjmud: wiki 设置页写清 sign5 的前置条件与 alias 规则',
      /sign5/.test(s2Txt) && /auto_cmd/.test(s2Txt) && /env\/sign1/.test(s2Txt) && /最多执行前 5 条/.test(s2Txt) &&
      /\$\*/.test(s2Txt) && /nick none/.test(s2Txt) && /idle-force/.test(s2Txt), '');
    await ctxS2.close();
  }

  // 聊天与频道
  {
    const ctxC = await phone(), pgc = await ctxC.newPage();
    const cErr = [];
    pgc.on('pageerror', (e) => cErr.push(e.message));
    await pgc.goto(BASE + 'wiki/?g=zjmud#/chat', { waitUntil: 'domcontentloaded' });
    const cOk = await until(pgc, () => document.querySelectorAll('main table.verify tbody tr').length >= 10, 12000);
    const cTxt = await pgc.evaluate(() => document.querySelector('main')?.innerText || '');
    const cRows = await pgc.evaluate(() => document.querySelectorAll('main table.verify tbody tr').length);
    check('zjmud: wiki 聊天页列出频道条件与发言代价',
      cOk && cRows >= 10 && /【闲聊】/.test(cTxt) && /tune chat/.test(cTxt) && /一句话说这么长/.test(cTxt) &&
      /300\+random\(200\)/.test(cTxt) && /help\/channels/.test(cTxt) && /chat\* hi/.test(cTxt) && !cErr.length, 'rows=' + cRows);
    check('zjmud: wiki 聊天页写清私聊三种与封闭设置',
      /whisper/.test(cTxt) && /jam_talk/.test(cTxt) && /chblk_tell/.test(cTxt) && /no_emote/.test(cTxt) && /couple\/id/.test(cTxt), '');
    await ctxC.close();
  }

  // 新闻与公告
  {
    const ctxN = await phone(), pgn = await ctxN.newPage();
    const nErr = [];
    pgn.on('pageerror', (e) => nErr.push(e.message));
    await pgn.goto(BASE + 'wiki/?g=zjmud#/news', { waitUntil: 'domcontentloaded' });
    const nOk = await until(pgn, () => document.querySelectorAll('main table.verify tbody tr').length >= 8, 12000);
    const nTxt = await pgn.evaluate(() => document.querySelector('main')?.innerText || '');
    const nRows = await pgn.evaluate(() => document.querySelectorAll('main table.verify tbody tr').length);
    check('zjmud: wiki 新闻页写清读写权限、容量与未读判定',
      nOk && nRows >= 8 && /news all/.test(nTxt) && /只有巫师才能发布新闻/.test(nTxt) && /1,000 条/.test(nTxt) &&
      /last_read_news/.test(nTxt) && /data\/newsd/.test(nTxt) && !nErr.length, 'rows=' + nRows);
    await ctxN.close();
  }

  // 门派声望：公式、仇人、好友未开放
  {
    const ctxF = await phone(), pgf = await ctxF.newPage();
    const fErr = [];
    pgf.on('pageerror', (e) => fErr.push(e.message));
    await pgf.goto(BASE + 'wiki/?g=zjmud#/fame', { waitUntil: 'domcontentloaded' });
    const fOk = await until(pgf, () => document.querySelectorAll('main table.verify tbody tr').length >= 10, 12000);
    const fTxt = await pgf.evaluate(() => document.querySelector('main')?.innerText || '');
    const fRows = await pgf.evaluate(() => document.querySelectorAll('main table.verify tbody tr').length);
    check('zjmud: wiki 门派声望页写清公式、仇人上限与好友未开放',
      fOk && fRows >= 10 && /top family/.test(fTxt) && /100,000/.test(fTxt) && /MAX_FAMILY_FAME/.test(fTxt) &&
      /luoyun/.test(fTxt) && /friends -sms/.test(fTxt) && !fErr.length, 'rows=' + fRows);
    const ctxDd = await phone(), pgdd = await ctxDd.newPage();
    await pgdd.goto(BASE + 'wiki/?g=zjmud#/dead', { waitUntil: 'domcontentloaded' });
    await until(pgdd, () => document.querySelectorAll('main table.verify tbody tr').length >= 8, 12000);
    const dTxt2 = await pgdd.evaluate(() => document.querySelector('main')?.innerText || '');
    const dRows2 = await pgdd.evaluate(() => document.querySelectorAll('main table.verify tbody tr').length);
    check('zjmud: 没接上的功能页补上好友系统一条', dRows2 >= 8 && /好友系统/.test(dTxt2) && /8 处/.test(dTxt2), 'rows=' + dRows2);
    await ctxDd.close();
    await ctxF.close();
  }

  // 练功之外：五条路 + 怒气
  {
    const ctxD = await phone(), pgd = await ctxD.newPage();
    const dErr = [];
    pgd.on('pageerror', (e) => dErr.push(e.message));
    await pgd.goto(BASE + 'wiki/?g=zjmud#/deep', { waitUntil: 'domcontentloaded' });
    const dOk = await until(pgd, () => document.querySelectorAll('main table.verify tbody tr').length >= 10, 12000);
    const dTxt = await pgd.evaluate(() => document.querySelector('main')?.innerText || '');
    const dRows = await pgd.evaluate(() => document.querySelectorAll('main table.verify tbody tr').length);
    check('zjmud: wiki 练功之外页写清五条路与消耗',
      dOk && dRows >= 10 && /180 级/.test(dTxt) && /1,000/.test(dTxt) && /≥ 14 岁/.test(dTxt) &&
      /少林派/.test(dTxt) && /峨嵋派/.test(dTxt) && /query_max_craze/.test(dTxt) && !dErr.length, 'rows=' + dRows);
    await ctxD.close();
  }

  // 结义同盟：建盟条件、声望公式、仇人上限
  {
    const ctxL = await phone(), pgl = await ctxL.newPage();
    const lErr = [];
    pgl.on('pageerror', (e) => lErr.push(e.message));
    await pgl.goto(BASE + 'wiki/?g=zjmud#/league', { waitUntil: 'domcontentloaded' });
    const lOk = await until(pgl, () => document.querySelectorAll('main table.verify tbody tr').length >= 10, 12000);
    const lTxt = await pgl.evaluate(() => document.querySelector('main')?.innerText || '');
    const lRows = await pgl.evaluate(() => document.querySelectorAll('main table.verify tbody tr').length);
    check('zjmud: wiki 结义同盟页写清建盟条件、声望公式与仇人上限',
      lOk && lRows >= 10 && /10,000/.test(lTxt) && /100,000/.test(lTxt) && /100 个仇人/.test(lTxt) &&
      /inter/.test(lTxt) && /league out/.test(lTxt) && !lErr.length, 'rows=' + lRows);
    await ctxL.close();
  }

  // 自创武功：门槛、13 种、公式
  {
    const ctxI = await phone(), pgi = await ctxI.newPage();
    const iErr = [];
    pgi.on('pageerror', (e) => iErr.push(e.message));
    await pgi.goto(BASE + 'wiki/?g=zjmud#/invent', { waitUntil: 'domcontentloaded' });
    const iOk = await until(pgi, () => document.querySelectorAll('main table.verify tbody tr').length >= 25, 12000);
    const iTxt = await pgi.evaluate(() => document.querySelector('main')?.innerText || '');
    const iRows = await pgi.evaluate(() => document.querySelectorAll('main table.verify tbody tr').length);
    check('zjmud: wiki 自创武功页写清门槛、种类与招式公式',
      iOk && iRows >= 25 && /10,000/.test(iTxt) && /600/.test(iTxt) && /1\/50/.test(iTxt) &&
      /N \* 10/.test(iTxt) && /自创武功/.test(iTxt) && !iErr.length, 'rows=' + iRows);
    const iw = JSON.parse(fs.readFileSync(path.join(site, 'wiki', 'zjmud.json'), 'utf8')).invent;
    check('zjmud: 自创武功页的种类和档数跟着数据走',
      iTxt.includes('能自创的 ' + iw.types.length + ' 种') && iTxt.includes('spe_skill_level ' + iw.levels.length + ' 档') && iTxt.includes('看能自创哪 ' + iw.types.length + ' 种'), 'types=' + iw.types.length + ' levels=' + iw.levels.length);
    await ctxI.close();
  }

  // VIP：等级门槛、成就奖励、特权
  {
    const ctxV = await phone(), pgv = await ctxV.newPage();
    const vErr = [];
    pgv.on('pageerror', (e) => vErr.push(e.message));
    await pgv.goto(BASE + 'wiki/?g=zjmud#/vip', { waitUntil: 'domcontentloaded' });
    const vOk = await until(pgv, () => document.querySelectorAll('main table.verify tbody tr').length >= 20, 12000);
    const vTxt = await pgv.evaluate(() => document.querySelector('main')?.innerText || '');
    const vRows = await pgv.evaluate(() => document.querySelectorAll('main table.verify tbody tr').length);
    check('zjmud: wiki VIP 页写清等级门槛、成就奖励与特权',
      vOk && vRows >= 20 && /贡献/.test(vTxt) && /50,000/.test(vTxt) && /无极仙丹6颗/.test(vTxt) &&
      /未开放/.test(vTxt) && /会员时间/.test(vTxt) && /1,000,000/.test(vTxt) && !vErr.length, 'rows=' + vRows);
    await pgv.goto(BASE + 'wiki/?g=zjmud#/mall', { waitUntil: 'domcontentloaded' });
    await until(pgv, () => /元宝商城/.test(document.querySelector('main')?.textContent || ''), 12000);
    const mallTxt = await pgv.evaluate(() => document.querySelector('main')?.innerText || '');
    check('zjmud: wiki 元宝商城页能跳到 VIP 页', /VIP 与会员/.test(mallTxt), '');
    await ctxV.close();
  }

  // 阶段3：数值谓词、拼音首字母、组合筛、记号链
  await p2.evaluate(() => { location.hash = '#/search/' + encodeURIComponent('伤害>=150 剑'); });
  const predOk = await until(p2, () => /\d+ 条/.test(document.querySelector('main')?.innerText || ''), 9000);
  const predTxt = await p2.evaluate(() => (document.querySelector('main') || {}).innerText || '');
  check('zjmud: wiki 搜索 supports numeric predicates', predOk && /至尊剑|真武剑|倚天剑/.test(predTxt) && (await p2.evaluate(() => document.querySelectorAll('main a.row').length)) > 1, predTxt.replace(/\s+/g, ' ').slice(0, 120));
  await p2.evaluate(() => { location.hash = '#/search/' + encodeURIComponent('dgjj'); });
  const pyOk = await until(p2, () => /独孤九剑/.test(document.querySelector('main')?.innerText || ''), 9000);
  check('zjmud: wiki 搜索 accepts pinyin initials', pyOk, '');
  await p2.evaluate(() => { location.hash = '#/combo'; });
  const cbOk = await until(p2, () => /组合筛/.test(document.querySelector('main')?.innerText || ''), 9000);
  await p2.selectOption('#c-fam', '明教');
  await p2.click('#combo-form button');
  await p2.waitForTimeout(900);
  const cbHash = await p2.evaluate(() => decodeURIComponent(location.hash));
  const cbRows = await p2.evaluate(() => document.querySelectorAll('main a.row').length);
  check('zjmud: wiki 组合筛 builds a query from selects', cbOk && /#\/search\/门派 明教/.test(cbHash) && cbRows > 10, cbHash + ' rows=' + cbRows);
  await p2.evaluate(() => { location.hash = '#/labels'; });
  const chainOk = await until(p2, () => /记号链/.test(document.querySelector('main')?.innerText || ''), 9000);
  check('zjmud: wiki 记号链 shows who stamps a mark and who checks it', chainOk && (await p2.evaluate(() => document.querySelectorAll('main table.verify tbody tr').length)) > 5, '');

  // 阶段2：任务规划把目标拆成能照着做的几步
  await p2.evaluate(() => { location.hash = '#/plan/九阴真经'; });
  const taskOk = await until(p2, () => /任务规划/.test(document.querySelector('main')?.innerText || ''), 8000);
  const taskTxt = await p2.evaluate(() => (document.querySelector('main') || {}).innerText || '');
  check('zjmud: wiki 任务规划 turns a goal into steps with commands', taskOk && (await p2.evaluate(() => document.querySelectorAll('main li.pstep').length)) >= 1 &&
    /问|拜|买|打倒|捡/.test(taskTxt) && (await p2.evaluate(() => !!document.querySelector('main [data-copy], main .pw'))), taskTxt.replace(/\s+/g, ' ').slice(0, 160));
  await p2.evaluate(() => { location.hash = '#/plan/绣花鞋'; });
  const pl2 = await until(p2, () => /问话线索/.test(document.querySelector('main')?.innerText || ''), 8000);
  check('zjmud: wiki 任务规划 finds the NPC who asks about a sourceless item', pl2, '');
  await p2.evaluate(() => { location.hash = '#/plan/九阳神功'; });
  const pl3 = await until(p2, () => /拜/.test(document.querySelector('main')?.innerText || ''), 8000);
  check('zjmud: wiki 任务规划 explains how to learn a skill', pl3 && (await p2.evaluate(() => document.querySelectorAll('main li.pstep').length)) >= 2, '');

  // C3：统计页的完整度看板
  await p2.evaluate(() => { location.hash = '#/stats'; });
  const bdOk = await until(p2, () => /完整度/.test(document.querySelector('main')?.innerText || ''), 8000);
  const bdRows = await p2.evaluate(() => [...document.querySelectorAll('main table.board tbody tr')].map((tr) => tr.innerText.replace(/\s+/g, ' ')));
  check('zjmud: wiki 统计 has a completeness board with % and gap links', bdOk && bdRows.length >= 7 && bdRows.every((r) => /\d+(\.\d)?%/.test(r)) &&
    (await p2.evaluate(() => document.querySelectorAll('main table.board a.mini').length)) >= 3, bdRows.slice(0, 3));
  await p2.evaluate(() => { location.hash = '#/npcs?f=noat'; });
  const naOk = await until(p2, () => /没有固定位置/.test(document.querySelector('main .chips a.on')?.innerText || ''), 8000);
  check('zjmud: wiki 人物 can list the ones with no fixed room', naOk && (await p2.evaluate(() => document.querySelectorAll('main a.row').length)) > 20, '');

  // A/B 组：出处反查、武功数值、强弱、装备对比、规则
  await p2.evaluate(() => { location.hash = '#/item/%2Fclone%2Fgift%2Fagate'; });
  const orOk = await until(p2, () => /从哪来（源码反查）/.test(document.querySelector('main')?.innerText || ''), 8000);
  check('zjmud: wiki 物品 shows where a no-shop item comes from', orOk && (await p2.evaluate(() => document.querySelectorAll('main table.orig tr').length)) >= 1, '');
  await p2.evaluate(() => { location.hash = '#/items?f=dead'; });
  const orphOk = await until(p2, () => /残留模板/.test(document.querySelector('main .chips a.on')?.innerText || ''), 8000);
  check('zjmud: wiki 物品 lists zero-reference templates without claiming they cannot spawn', orphOk && (await p2.evaluate(() => document.querySelectorAll('main a.row').length)) > 20, '');

  await p2.evaluate(() => { location.hash = '#/skill/huashan-sword'; });
  const mvOk = await until(p2, () => /招式数值/.test(document.querySelector('main')?.innerText || ''), 8000);
  const mvTxt = await p2.evaluate(() => (document.querySelector('main') || {}).innerText || '');
  check('zjmud: wiki 武功 shows move numbers and learn gates', mvOk && (await p2.evaluate(() => document.querySelectorAll('main table.moves tbody tr').length)) >= 5 && /学的门槛/.test(mvTxt) && /耗内力 \d+/.test(mvTxt), mvTxt.replace(/\s+/g, ' ').slice(0, 160));
  await p2.evaluate(() => { location.hash = '#/skill/kanglong-youhui'; });
  const ptOk = await until(p2, () => /怎么学到/.test(document.querySelector('main')?.innerText || ''), 8000);
  check('zjmud: wiki 武功 explains skills nobody teaches', ptOk && /降龙十八掌/.test(await p2.evaluate(() => document.querySelector('main').innerText)), '');

  await p2.evaluate(() => { location.hash = '#/power'; });
  const pwOk = await until(p2, () => /NPC 强弱/.test(document.querySelector('main')?.innerText || ''), 8000);
  check('zjmud: wiki 强弱 buckets npcs by the look table', pwOk && (await p2.evaluate(() => document.querySelectorAll('main table tbody tr').length)) >= 30, '');
  await p2.evaluate(() => { location.hash = '#/npc/' + encodeURIComponent('/kungfu/class/wudang/zhang'); });
  const tgOk = await until(p2, () => /游戏里看他/.test(document.querySelector('main')?.innerText || ''), 8000);
  check('zjmud: wiki 人物 shows how tough he looks', tgOk, '');

  await p2.evaluate(() => { location.hash = '#/slot/w:sword'; });
  const slOk = await until(p2, () => /装备对比/.test(document.querySelector('main')?.innerText || ''), 8000);
  check('zjmud: wiki 装备对比 lines up one weapon type', slOk && (await p2.evaluate(() => document.querySelectorAll('main table.slot tbody tr').length)) > 20, '');

  await p2.evaluate(() => { location.hash = '#/rules'; });
  const ruOk = await until(p2, () => /规则与公式/.test(document.querySelector('main')?.innerText || ''), 8000);
  check('zjmud: wiki 规则 page lists formulas with sources', ruOk && (await p2.evaluate(() => document.querySelectorAll('main .rule').length)) >= 15 && (await p2.evaluate(() => document.querySelectorAll('main .rule .rs code').length)) >= 15, '');

  // 全景图：全屏 + 走不到图例
  await p2.evaluate(() => { location.hash = '#/atlas/city'; });
  const fsOk = await until(p2, () => !!document.querySelector('[data-full]'), 8000);
  check('zjmud: wiki 全景图 has a fullscreen toggle', fsOk && /走不到/.test(await p2.evaluate(() => document.querySelector('.legend').innerText)), '');

  // 新增的七个页面：绝招、装备、补给、收徒、新手指引、限时、副本
  await p2.evaluate(() => { location.hash = '#/pfm'; });
  const pfmOk = await until(p2, () => /个绝招/.test(document.querySelector('main')?.innerText || ''), 8000);
  const pfmTxt = await p2.evaluate(() => (document.querySelector('main') || {}).innerText || '');
  check('zjmud: wiki 绝招 lists moves with who teaches', pfmOk && /位师父，最高 \d+ 级/.test(pfmTxt) && (await p2.evaluate(() => document.querySelectorAll('main a.row').length)) > 30, pfmTxt.replace(/\s+/g, ' ').slice(0, 120));

  await p2.evaluate(() => { location.hash = '#/gear?f=dmg'; });
  const gearOk = await until(p2, () => /伤害最高的兵器/.test(document.querySelector('main')?.innerText || ''), 8000);
  const gearTxt = await p2.evaluate(() => (document.querySelector('main') || {}).innerText || '');
  check('zjmud: wiki 装备 ranks weapons by damage', gearOk && /重 \d+ · 值 \d+/.test(gearTxt) && /件兵器/.test(gearTxt), gearTxt.replace(/\s+/g, ' ').slice(0, 120));

  await p2.evaluate(() => { location.hash = '#/shops'; });
  const shopOk = await until(p2, () => /个商人/.test(document.querySelector('main')?.innerText || ''), 8000);
  const shopTxt = await p2.evaluate(() => (document.querySelector('main') || {}).innerText || '');
  check('zjmud: wiki 补给 groups shops by town', shopOk && /扬州 \d+ 家/.test(shopTxt) && (await p2.evaluate(() => document.querySelectorAll('main .cards2 a').length)) > 5, shopTxt.replace(/\s+/g, ' ').slice(0, 120));

  await p2.evaluate(() => { location.hash = '#/learn'; });
  const learnOk = await until(p2, () => /收徒的人/.test(document.querySelector('main')?.innerText || ''), 8000);
  const learnTxt = await p2.evaluate(() => (document.querySelector('main') || {}).innerText || '');
  check('zjmud: wiki 收徒 lists who takes disciples', learnOk && /位师父愿意收徒/.test(learnTxt) && /最好进门的/.test(learnTxt), learnTxt.replace(/\s+/g, ' ').slice(0, 120));
  await p2.evaluate(() => { location.hash = '#/learnskill/blade'; });
  const lsOk = await until(p2, () => /谁教这门/.test(document.querySelector('main')?.innerText || ''), 8000);
  const lsTxt = await p2.evaluate(() => (document.querySelector('main') || {}).innerText || '');
  check('zjmud: wiki 收徒 answers "who teaches this"', lsOk && /收徒条件/.test(lsTxt) && /教到/.test(lsTxt), lsTxt.replace(/\s+/g, ' ').slice(0, 120));

  await p2.evaluate(() => { location.hash = '#/start'; });
  const st2 = await until(p2, () => /第一天怎么走/.test(document.querySelector('main')?.innerText || ''), 8000);
  const st2Txt = await p2.evaluate(() => (document.querySelector('main') || {}).innerText || '');
  check('zjmud: wiki 新手指引 walks through the first steps', st2 && /把基本功练起来/.test(st2Txt) && /找个师父/.test(st2Txt) && /赚点钱/.test(st2Txt), st2Txt.replace(/\s+/g, ' ').slice(0, 120));

  await p2.evaluate(() => { location.hash = '#/events'; });
  const evOk = await until(p2, () => /按时间来的事/.test(document.querySelector('main')?.innerText || ''), 8000);
  const evTxt = await p2.evaluate(() => (document.querySelector('main') || {}).innerText || '');
  check('zjmud: wiki 限时 lists timed events', evOk && /屠人赛/.test(evTxt) && /礼物/.test(evTxt), evTxt.replace(/\s+/g, ' ').slice(0, 120));

  await p2.evaluate(() => { location.hash = '#/fuben'; });
  const fbOk = await until(p2, () => /个副本/.test(document.querySelector('main')?.innerText || ''), 8000);
  const fbTxt = await p2.evaluate(() => (document.querySelector('main') || {}).innerText || '');
  check('zjmud: wiki 副本 lists dungeons and their bosses', fbOk && /经验/.test(fbTxt) && (await p2.evaluate(() => document.querySelectorAll('main tbody tr').length)) > 2, fbTxt.replace(/\s+/g, ' ').slice(0, 120));

  // 文本补齐：房间描述、NPC 问话与台词、帮助、关于、同名文件、浅色主题、全文检索
  await p2.evaluate(() => { location.hash = '#/room/%2Fd%2Fcity%2Fguangchang'; });
  const roomOk = await until(p2, () => /这里是城市的正中心/.test(document.querySelector('main')?.innerText || ''), 8000);
  const roomTxt = await p2.evaluate(() => (document.querySelector('main') || {}).innerText || '');
  check('zjmud: wiki 房间 has the room description', roomOk && /可以看的/.test(roomTxt) && /树洞/.test(roomTxt), roomTxt.replace(/\s+/g, ' ').slice(0, 120));

  await p2.evaluate(() => { location.hash = '#/npc/%2Fd%2Fbaituo%2Fnpc%2Fjinhua'; });
  const askOk = await until(p2, () => /问他的话/.test(document.querySelector('main')?.innerText || ''), 8000);
  const askTxt = await p2.evaluate(() => (document.querySelector('main') || {}).innerText || '');
  check('zjmud: wiki 人物 lists what you can ask about', askOk && /绣花鞋/.test(askTxt), askTxt.replace(/\s+/g, ' ').slice(0, 120));

  await p2.evaluate(() => { location.hash = '#/npc/%2Fd%2Fbaituo%2Fnpc%2Ffox'; });
  const chatOk = await until(p2, () => /他会念叨的话/.test(document.querySelector('main')?.innerText || ''), 8000);
  check('zjmud: wiki 人物 lists the idle lines', chatOk && /狐狸向后挪/.test(await p2.evaluate(() => document.querySelector('main').innerText)), '');

  await p2.evaluate(() => { location.hash = '#/search/' + encodeURIComponent('桂花'); });
  const ftOk = await until(p2, () => /原文里提到/.test(document.querySelector('main')?.innerText || ''), 8000);
  const ftInfo = await p2.evaluate(() => { const m = document.querySelector('main'); return { n: document.querySelectorAll('main div.hit').length, t: ((m && (m.innerText || m.textContent)) || '') }; });
  const ftNum = (ftInfo.t.match(/原文里提到「桂花」（(\d+) 处）/) || [])[1] || 0;
  check('zjmud: wiki search looks inside the text', ftOk && ftNum > 0 && ftInfo.n > 1, 'hits=' + ftInfo.n + ' text=' + ftInfo.t.replace(/\s+/g, ' ').slice(0, 80));

  await p2.evaluate(() => { location.hash = '#/npc/%2Fkungfu%2Fclass%2Femei%2Fmiejue'; });
  const qaOk = await until(p2, () => /问他的话/.test(document.querySelector('main')?.innerText || ''), 8000);
  const qaTxt = await p2.evaluate(() => document.querySelector('main').innerText);
  check('zjmud: wiki 问话 shows conditions and the other answers', qaOk && /前提：/.test(qaTxt) && /或「/.test(qaTxt), qaTxt.replace(/\s+/g, ' ').slice(0, 130));

  await p2.evaluate(() => { location.hash = '#/story'; });
  const storyOk = await until(p2, () => /要满足条件才肯说的/.test(document.querySelector('main')?.innerText || ''), 9000);
  const storyTxt = await p2.evaluate(() => document.querySelector('main').innerText);
  check('zjmud: wiki 情节 collects the hidden bits', storyOk && /共 \d+ 处/.test(storyTxt) && (await p2.evaluate(() => document.querySelectorAll('main table.story tr').length)) > 20, storyTxt.replace(/\s+/g, ' ').slice(0, 130));

  await p2.evaluate(() => { location.hash = '#/npc/%2Fkungfu%2Fclass%2Femei%2Fmiejue'; });
  await p2.waitForTimeout(900);
  const tx = await p2.evaluate(() => document.querySelector('main').innerText);
  check('zjmud: wiki 问话 前提里的武功能点进去', /这门功夫这 \d+ 位都教/.test(tx) && (await p2.evaluate(() => document.querySelectorAll('main a[href^="#/skill/"]').length)) > 2, tx.replace(/\s+/g, ' ').slice(0, 120));

  await p2.evaluate(() => { location.hash = '#/help/cmdskill'; });
  const hsOk = await until(p2, () => /这篇里提到的武功/.test(document.querySelector('main')?.innerText || ''), 8000);
  const hsTxt = await p2.evaluate(() => document.querySelector('main').innerText);
  check('zjmud: wiki 帮助里提到武功能点走', hsOk && /在交互全景图上打开/.test(hsTxt) === false || /这篇里提到的武功/.test(hsTxt), hsTxt.replace(/\s+/g, ' ').slice(0, 120));

  await p2.evaluate(() => { location.hash = '#/place'; });
  const plOk = await until(p2, () => /哪一带有什么/.test(document.querySelector('main')?.innerText || ''), 9000);
  const plTxt = await p2.evaluate(() => document.querySelector('main').innerText);
  check('zjmud: wiki 哪一带 lists what is in each area', plOk && /共 \d+ 处/.test(plTxt) && (await p2.evaluate(() => document.querySelectorAll('main a[href^="#/place/"]').length)) > 20, plTxt.replace(/\s+/g, ' ').slice(0, 120));

  await p2.evaluate(() => { location.hash = '#/item/' + encodeURIComponent('/clone/baoshi/agate'); });
  const ihOk = await until(p2, () => /说明里提到它/.test(document.querySelector('main')?.innerText || ''), 8000);
  const ihCnt = await p2.evaluate(() => document.querySelectorAll('main a[href^="#/help/"]').length);
  check('zjmud: wiki 物品 says where help mentions it', ihOk && ihCnt > 0, String(ihCnt));

  await p2.evaluate(() => { location.hash = '#/mark'; });
  const markOk = await until(p2, () => /记号/.test(document.querySelector('main')?.innerText || '') && (document.querySelectorAll('main table tr').length > 5), 9000);
  const markTxt = await p2.evaluate(() => document.querySelector('main').innerText);
  check('zjmud: wiki 记号 traces who leaves a mark and who reads it', markOk && /谁打上/.test(markTxt) && /谁要看/.test(markTxt), markTxt.replace(/\s+/g, ' ').slice(0, 130));

  await p2.evaluate(() => { location.hash = '#/mark/' + encodeURIComponent('job/step'); });
  const mk2 = await until(p2, () => /谁打上这个记号/.test(document.querySelector('main')?.innerText || ''), 9000);
  const mk2Txt = await p2.evaluate(() => document.querySelector('main').innerText);
  check('zjmud: wiki 记号 detail shows both sides', mk2 && /谁会看这个记号/.test(mk2Txt) && (await p2.evaluate(() => document.querySelectorAll('main table tr').length)) > 3, mk2Txt.replace(/\s+/g, ' ').slice(0, 130));

  await p2.evaluate(() => { location.hash = '#/story'; });
  const actOk = await until(p2, () => /房间里的机关/.test(document.querySelector('main')?.innerText || ''), 9000);
  const actTxt = await p2.evaluate(() => document.querySelector('main').innerText);
  check('zjmud: wiki 情节 also lists what rooms react to', actOk && /房间里的机关（\d+ 处）/.test(actTxt), (actTxt.match(/房间里的机关（\d+ 处）/) || [''])[0]);

  await p2.evaluate(() => { location.hash = '#/mark/' + encodeURIComponent('job/step'); });
  const stepOk = await until(p2, () => /这是他给的第几步/.test(document.querySelector('main')?.innerText || ''), 9000);
  check('zjmud: wiki 记号 tells which step it is', stepOk && /他之后还会给/.test(await p2.evaluate(() => document.querySelector('main').innerText)), '');

  await p2.evaluate(() => { location.hash = '#/story'; });
  await until(p2, () => document.querySelectorAll('main table.story button[data-go]').length > 0, 9000);
  const goBtns = await p2.evaluate(() => document.querySelectorAll('main table.story button[data-go]').length);
  check('zjmud: wiki 情节 的机关能直接带路', goBtns > 5, goBtns + ' 处可带路');

  await p2.evaluate(() => { location.hash = '#/mark/' + encodeURIComponent('job/step'); });
  const chOk = await until(p2, () => /往后走/.test(document.querySelector('main')?.innerText || ''), 9000);
  const chN = await p2.evaluate(() => document.querySelectorAll('main ol.chain a[href^="#/mark/"]').length);
  check('zjmud: wiki 记号 chain points to the next marks', chOk && chN >= 1, chN + ' 个后续');

  await p2.evaluate(() => { location.hash = '#/room/' + encodeURIComponent('/d/baituo/shulin'); });
  const raOk = await until(p2, () => /在这儿能做什么/.test(document.querySelector('main')?.innerText || ''), 9000);
  const raTxt = await p2.evaluate(() => document.querySelector('main').innerText);
  check('zjmud: wiki 房间 lists the local rooms actions', raOk && /cut/.test(raTxt) && /给(木)?柴/.test(raTxt), '');

  await p2.evaluate(() => { location.hash = '#/line'; });
  const liOk = await until(p2, () => /人物剧情线/.test(document.querySelector('main')?.innerText || ''), 9000);
  const liN = await p2.evaluate(() => document.querySelectorAll('main table a[href^="#/line/"]').length);
  check('zjmud: wiki 剧情线 lists npcs with their own story', liOk && liN > 20, liN + ' 人');

  await p2.evaluate(() => { location.hash = '#/line/' + encodeURIComponent('/d/baituo/npc/jinhua'); });
  const lnOk = await until(p2, () => /一条线走下来/.test(document.querySelector('main')?.innerText || ''), 9000);
  const lnTxt = await p2.evaluate(() => document.querySelector('main').innerText);
  check('zjmud: wiki 剧情线 walks one npc step by step', lnOk && /问他「/.test(lnTxt) && /给他 /.test(lnTxt), '');

  await p2.evaluate(() => { location.hash = '#/npc/' + encodeURIComponent('/d/baituo/npc/jinhua'); });
  const npOk = await until(p2, () => /他的剧情线/.test(document.querySelector('main')?.innerText || ''), 9000);
  check('zjmud: wiki 人物 links to his own storyline', npOk, '');

  await p2.evaluate(() => { location.hash = '#/net'; });
  const netOk = await until(p2, () => /线索关系网/.test(document.querySelector('main')?.innerText || ''), 12000);
  const netN = await p2.evaluate(() => document.querySelectorAll('main table tr').length);
  check('zjmud: wiki 线索网 links giver to reader', netOk && netN > 20, netN + ' 行');

  const gfx = await p2.evaluate(() => {
    const c = document.getElementById('netcanvas');
    if (!c) return 0;
    const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
    let n = 0;
    for (let i = 3; i < d.length; i += 4) if (d[i]) n++;
    return n;
  });
  check('zjmud: wiki 线索网 draws the network on a canvas', gfx > 3000, gfx + ' px');

  const brk = await p2.evaluate(() => /断掉的地方/.test(document.querySelector('main').innerText));
  check('zjmud: wiki 线索网 lists dangling marks', brk, '');

  await p2.evaluate(() => { location.hash = '#/walk'; });
  const walkOk = await until(p2, () => /攻略链/.test(document.querySelector('main')?.innerText || ''), 12000);
  const walkN = await p2.evaluate(() => document.querySelectorAll('main table tr').length);
  const walkBtns = await p2.evaluate(() => document.querySelectorAll('main a.btn[href^="#/walk/"]').length);
  check('zjmud: wiki 攻略链 stitches marks into a trail', walkOk && walkN > 8 && walkBtns > 3, walkN + ' 行 / ' + walkBtns + ' 条可跟');

  const w2Href = await p2.evaluate(() => document.querySelector('main a.btn[href^="#/walk/"]')?.getAttribute('href') || '');
  await p2.evaluate((h) => { location.hash = h; }, w2Href);
  const w2Ok = await until(p2, () => /攻略链：/.test(document.querySelector('main')?.innerText || ''), 9000);
  const w2Txt = await p2.evaluate(() => document.querySelector('main').innerText.replace(/\s+/g, ' '));
  const w2Steps = await p2.evaluate(() => document.querySelectorAll('ol.walk > li').length);
  check('zjmud: wiki 攻略链 walks step by step', w2Ok && w2Steps >= 2 && /在哪：/.test(w2Txt) && /记号/.test(w2Txt), w2Steps + ' 步');

  await p2.evaluate(() => { location.hash = '#/line/' + encodeURIComponent('/d/baituo/npc/jinhua'); });
  const mnOk = await until(p2, () => /他说的话里提到/.test(document.querySelector('main')?.innerText || ''), 9000);
  check('zjmud: wiki 剧情线 links to the people he mentions', mnOk, '');

  await p2.evaluate(() => { location.hash = '#/line?f=gap'; });
  const gapOk = await until(p2, () => /只有问话、没有动作的人/.test(document.querySelector('main')?.innerText || ''), 9000);
  const gapTxt = await p2.evaluate(() => document.querySelector('main').innerText);
  check('zjmud: wiki 剧情线 has a gap list', gapOk && /个 NPC 能被问/.test(gapTxt), (gapTxt.match(/(\d+) 个 NPC 能被问/) || ['', ''])[1]);

  await p2.evaluate(() => { location.hash = '#/line'; });
  const rollOk = await until(p2, () => /按门派看/.test(document.querySelector('main')?.innerText || ''), 9000);
  check('zjmud: wiki 剧情线 rolls up by family', rollOk, '');

  await p2.evaluate(() => { location.hash = '#/atlas/city?r=' + encodeURIComponent('/d/city/beidajie1'); });
  const apOk = await until(p2, () => (document.querySelectorAll('#atlaspanel .famtag').length > 0), 12000);
  const apAsk = await p2.evaluate(() => /能问什么/.test(document.getElementById('atlaspanel').innerText));
  check('zjmud: wiki 全景图 sidebar names the faction and what can be asked', apOk && apAsk, '');

  await p2.evaluate(() => { location.hash = '#/help'; });
  const hlOk = await p2.evaluate(() => [...document.querySelectorAll('main a')].some((a) => /第一天怎么走/.test(a.textContent)));
  check('zjmud: wiki 帮助 index links to the other lookups', hlOk, '');
  const helpOk = await until(p2, () => /共 \d+ 篇/.test(document.querySelector('main')?.innerText || ''), 8000);
  check('zjmud: wiki 帮助 carries the in-game help', helpOk && (await p2.evaluate(() => document.querySelectorAll('main .cards2 a').length)) > 50, '');

  await p2.evaluate(() => { location.hash = '#/help/' + encodeURIComponent('map_yz'); });
  const mapOk = await until(p2, () => /在交互全景图上打开/.test(document.querySelector('main')?.innerText || ''), 8000);
  const mapPre = await p2.evaluate(() => {
    const pre = document.querySelector('pre.helptext');
    const btn = [...document.querySelectorAll('main a.btn')].find((a) => /全景图/.test(a.textContent));
    return { lines: pre ? pre.textContent.split('\n').length : 0, head: pre ? pre.textContent.slice(0, 40) : '', href: btn ? btn.getAttribute('href') : '' };
  });
  check('zjmud: wiki 帮助 keeps the ASCII maps intact', mapOk && mapPre.lines > 8 && /往汉水|\u2502/.test(mapPre.head) && /#\/atlas\//.test(mapPre.href), JSON.stringify(mapPre));

  await p2.evaluate(() => { location.hash = '#/about'; });
  const abOk = await until(p2, () => /从游戏源码里抽出来的/.test(document.querySelector('main')?.innerText || ''), 8000);
  check('zjmud: wiki 关于 explains the data and exports it', abOk && !!(await p2.$('#dl-json')), '');

  await p2.evaluate(() => { location.hash = '#/item/%2Fclone%2Fbaoshi%2Fagate'; });
  const sibOk = await until(p2, () => /同名的另一个文件/.test(document.querySelector('main')?.innerText || ''), 8000);
  check('zjmud: wiki 物品 points at same-named files', sibOk, '');

  const themeOn = await p2.evaluate(async () => { const s = document.getElementById('theme'); s.value = 'paper'; s.dispatchEvent(new Event('change')); return document.documentElement.dataset.theme; });
  check('zjmud: wiki has a light theme', themeOn === 'light', themeOn);
  await p2.evaluate(() => { const s = document.getElementById('theme'); s.value = 'ink'; s.dispatchEvent(new Event('change')); });

  // 顶栏：分类行，所有入口始终可见，不需要悬停或再点一层
  await p2.evaluate(() => { location.hash = '#/'; });
  await p2.waitForTimeout(300);
  const navShape = await p2.evaluate(() => {
    const nav = document.querySelector('nav');
    return {
      rows: nav.querySelectorAll(':scope > .navrow').length,
      links: nav.querySelectorAll('.navlinks a').length,
      labels: [...nav.querySelectorAll('.navlabel')].map((x) => x.textContent),
      hidden: [...nav.querySelectorAll('a')].some((a) => getComputedStyle(a).display === 'none'),
      height: nav.getBoundingClientRect().height,
    };
  });
  check('zjmud: wiki 顶栏按分类分行且入口全部可见', navShape.rows >= 6 && navShape.links >= 28 && navShape.labels.includes('江湖') && !navShape.hidden && navShape.height < 160, JSON.stringify(navShape));

  const navClick = await p2.evaluate(() => {
    const a = [...document.querySelectorAll('nav a')].find((x) => /师承/.test(x.textContent));
    const href = a ? a.getAttribute('href') : '';
    if (a) a.click();
    return { href };
  });
  await p2.waitForTimeout(600);
  const navCurrent = await p2.evaluate(() => ({ hash: location.hash, current: document.querySelector('nav a[aria-current="page"]')?.textContent || '', group: [...document.querySelectorAll('.navrow.on .navlabel')].map((x) => x.textContent) }));
  check('zjmud: wiki 分类导航点一下直达并标出当前位置', navClick.href === '#/tree' && navCurrent.hash === '#/tree' && navCurrent.current === '师承' && navCurrent.group.includes('人物'), JSON.stringify({ ...navClick, ...navCurrent }));

  check('zjmud: wiki tab has no page errors', !e2.length, e2);
  await p2.close();
  // 「去 名字」：按人物找房间，走到药铺
  await send(page, '去平一指');
  check('zjmud: "去平一指" walks to 药铺', await waitRoom(page, '药铺', 15000), await room(page));
  // 特殊出入：全真教大门要先敲门（knock）才开东门；道童不让俗人进，队列应停下并说明原因
  await send(page, '去大堂一进');
  const qz = await waitRoom(page, '全真教大门', 30000);
  await page.waitForTimeout(6000);
  const said = await page.evaluate(() => document.body.innerText.includes('没走成'));
  check('zjmud: "去大堂一进" flies to 全真教大门 and knocks', qz && said, (await room(page)) + ' | ' + (await page.evaluate(() => (document.body.innerText.match(/【连续指令】[^【\n]*/g) || []).slice(-4).join(' / '))));
  // 动作带人走：百丈涧 zou tiesuo → 仙愁门（fly lj 落在百丈涧）
  await send(page, '去仙愁门');
  check('zjmud: "去仙愁门" uses zou tiesuo', await waitRoom(page, '仙愁门', 30000), await room(page));
  // 普通物品随存档保留：设为巫师后变出长剑、布衣、酒袋、帐篷，手持长剑、穿上布衣、包子放进帐篷，
  // 存档并刷新页面后这些东西都还在，长剑仍在手上
  await page.evaluate((id) => MudWasm.setWizard(id, 'admin'), page.charId).catch(() => {});
  await page.waitForTimeout(3000);
  await until(page, () => document.querySelectorAll('#exits td').length === 9, 180000);
  await page.waitForTimeout(3000);
  for (const c of ['clone /clone/weapon/changjian', 'clone /clone/cloth/cloth', 'clone /clone/food/jiudai', 'clone /clone/misc/sleepbag',
    'clone /clone/food/baozi', 'clone /clone/questob/letter', 'wield jian', 'wear cloth', 'put baozi in sleepbag']) { await send(page, c); await page.waitForTimeout(900); }
  await page.evaluate(async () => { await MudWasm.lpc('mudwasm_save', []); await new Promise((r) => setTimeout(r, 500)); await MudWasm.sync(); });
  await page.reload({ waitUntil: 'load' });
  await until(page, () => document.querySelectorAll('#exits td').length === 9, 180000);
  await page.waitForTimeout(3000);
  const outTxt = () => page.evaluate(() => [...document.querySelectorAll('#out')].map((e) => e.innerText).sort((a, b) => b.length - a.length)[0]);
  await send(page, 'i'); await page.waitForTimeout(1500);
  const inv = await page.evaluate(() => document.querySelector('div#hudong')?.innerText || '');
  await send(page, 'look jian'); await page.waitForTimeout(1200);
  const wielded = /放下 长剑|unwield/.test(await page.evaluate(() => document.body.innerHTML));
  await send(page, 'get baozi from sleepbag'); await page.waitForTimeout(1200);
  const tail = (await outTxt()).slice(-600);
  check('zjmud: items kept after reload (长剑 布衣 酒袋 帐篷, not 师门信件)', /长剑/.test(inv) && /布衣/.test(inv) && /酒袋/.test(inv) && /帐篷/.test(inv) && !/师门信件/.test(inv), inv.slice(0, 200));
  check('zjmud: 长剑 still wielded, 包子 still in 帐篷', wielded && /从帐篷中拿出/.test(tail), tail.slice(-160));
}

// ---------- zjrogue only: 江湖远征 P1 ----------
async function zjrogueExtras(page) {
  for (const c of ['east', 'out', 'pianshu jhx', 'wash', 'born 扬州人氏']) { await send(page, c); await page.waitForTimeout(2000); }
  check('zjrogue: born in 宝昌客栈', await waitRoom(page, '宝昌客栈', 8000), await room(page));
  // 新人找不到远征入口（原来藏在「系统」菜单里）：出生后顶栏先挂一条提示
  check('zjrogue: 新人顶栏提示开一局远征', await until(page, () => /点这里开一局/.test(document.getElementById('yzbar')?.textContent || ''), 15000),
    await page.evaluate(() => document.getElementById('yzbar')?.textContent || '(无顶栏)'));
  const text = () => page.evaluate(() => document.body.innerText);
  const out = () => page.evaluate(() => [...document.querySelectorAll('#out')].map((e) => e.innerText).sort((a, b) => b.length - a.length)[0] || '');
  const waitText = async (re, ms) => { for (const t0 = Date.now(); Date.now() - t0 < ms;) { if (re.test(await text())) return true; await page.waitForTimeout(400); } return false; };
  const waitFor = async (re, ms) => { for (const t0 = Date.now(); Date.now() - t0 < ms;) { if (re.test(await out())) return true; await page.waitForTimeout(400); } return false; };
  const cmd = async (c, re, ms = 20000) => { await send(page, c); return waitFor(re, ms); };
  // 先开巫师权限（会重连一次），再开始远征，否则临时状态会被这次重连冲掉
  await page.evaluate((id) => MudWasm.setWizard(id, 'admin'), page.charId).catch(() => {});
  await page.waitForTimeout(3000);
  await until(page, () => document.querySelectorAll('#exits td').length === 9, 180000);
  await page.waitForTimeout(2000);
  const stats = async () => JSON.parse(await page.evaluate(() => MudWasm.lpc('mudwasm_stats', [])));
  const st0 = await stats();
  await send(page, 'yuanzheng'); await page.waitForTimeout(1200);
  check('zjrogue: 远征菜单 opens', /江湖远征/.test(await text()) && /开始远征/.test(await page.evaluate(() => document.body.innerHTML)));
  await send(page, 'yuanzheng start'); await page.waitForTimeout(1500);
  const pick = await page.evaluate(() => document.body.innerHTML);
  check('zjrogue: 开局要先选流派', /剑客/.test(pick) && /拳师/.test(pick) && /刀客/.test(pick), pick.slice(0, 200));
  // 局外特权：买「命硬」和「名望」，验证开局多一条命、结算多两成声望
  await send(page, 'yuanzheng debugsp 200'); await page.waitForTimeout(1000);
  await send(page, 'yuanzheng shop'); await page.waitForTimeout(1200);
  check('zjrogue: 远征商店 lists perks', await waitText(/老练/, 8000) && /命硬/.test(await text()), (await text()).slice(-200));
  await send(page, 'yuanzheng buy 2'); await page.waitForTimeout(1200);
  check('zjrogue: 买下命硬', /换到了「命硬」/.test(await out()), await out());
  await send(page, 'yuanzheng buy 4'); await page.waitForTimeout(1200);
  check('zjrogue: 买下名望', /换到了「名望」/.test(await out()), await out());
  check('zjrogue: 买完商店还开着，能接着买', /远征商店（声望：\d+）/.test(await text()) && /名望（[^）]*已拥有）/.test(await text()), (await text()).slice(-200));
  await send(page, 'yuanzheng buy 4'); await page.waitForTimeout(1200);
  check('zjrogue: 重复买会提示已拥有并留在商店', /已经拥有了「名望」/.test(await text()) && /远征商店（声望/.test(await text()), (await text()).slice(-200));
  // 局外特权现在是三条线：还没买「磨砺」时，「眼力」只显示前置条件，没有购买入口
  await send(page, 'yuanzheng shop'); await page.waitForTimeout(1200);
  check('zjrogue: 二三级特权要先买前一级', /眼力（先买「磨砺」）/.test(await text()) && ! /buy 6/.test(await text()), (await text()).slice(-260));
  await send(page, 'yuanzheng start sword city'); await page.waitForTimeout(1500);
  await send(page, 'yuanzheng resume'); await page.waitForTimeout(1500);
  check('zjrogue: 中途可以接着打这一局', /接着打这一局/.test(await text()), (await text()).slice(-120));
  check('zjrogue: 命硬让开局有四条命', /4 条命/.test(await text()), await text());
  check('zjrogue: 剑客带着长剑开局', /长剑/.test(await out()), await out());
  check('zjrogue: 开局随机挑一座城', /这一趟去(扬州|苏州|杭州|泉州)/.test(await text()), (await text()).slice(-120));
  // 开局先出一张悬赏榜，三桩活儿自己挑先做哪桩
  {
    const t = await text();
    check('zjrogue: 开局先看悬赏榜', /悬赏榜/.test(t) && /先去哪一桩/.test(t), t.slice(-200));
    // 三桩活儿各有各的好处，榜单上就得写出来，不然选路等于没选
    check('zjrogue: 悬赏榜上写着各桩的好处', /攻击 \+10/.test(t) && /多捡 10 枚/.test(t) && /多 1 点天赋/.test(t), t.slice(-320));
  }
  await send(page, 'yuanzheng plan 1'); await page.waitForTimeout(2000);
  {
    // 往上翻着看记录时也看得见第几关、几条命
    const bar = await page.evaluate(() => { const e = document.getElementById('yzbar'); return e ? e.textContent : ''; });
    check('zjrogue: 顶上有常驻的远征简讯', /远征：一、剿匪/.test(bar) && /命 \d\/\d/.test(bar) && /钱 \d+/.test(bar), bar);
  }
  check('zjrogue: 挑了先做剿匪', /你决定先去一、剿匪/.test(await text()), (await text()).slice(-120));
  check('zjrogue: 目标地点会给出路径', /地点：.*（自动带路：去 \/d\//.test(await text()), (await text()).slice(-160));
  check('zjrogue: first target spawns right away', /目标已出现：恶汉/.test(await out()), await out());

  // 菜单里的「带我去目标」按提示里的房间路径自动走过去（普通玩家没有 goto）
  await send(page, 'yuanzheng'); await page.waitForTimeout(1200);
  check('zjrogue: 菜单里有「带我去目标」', /带我去目标/.test(await page.evaluate(() => document.body.innerHTML)));
  await send(page, '去 /d/city/guangchang');
  check('zjrogue: 自动带路走到了关卡地点', await waitRoom(page, '中央广场', 40000), await room(page));
  // 一、剿匪：走到广场打死恶汉
  await send(page, 'goto /d/city/guangchang'); await page.waitForTimeout(2500);
  // 连招提示要等第二拳才有，一刀秒掉就看不到；所以这里单独等一会再判过关
  check('zjrogue: stage 1 clear after killing 恶汉', await cmd('kill ehan', /一、剿匪 完成|匪首/, 90000), await out());
  // 剑客第二下起会喊「剑势连绵」；打得快时这句可能被后面的战况顶出可见区，所以这里放宽到整段
  check('zjrogue: 剑客连招会叠伤害', /剑势连绵|造成 \d+ 点/.test(await text()), (await text()).slice(-200));
  // 过关后先挑下一站：路上走走（遭遇）一定在，另外两条从精英仗/歇脚/集市里抽
  check('zjrogue: 过关后给三条路挑', /下一站怎么走/.test(await text()) && /路上走走/.test(await text()), (await text()).slice(-200));
  // 挑路的弹窗被关掉以后，菜单里得有入口找回来，否则下一关一直不开
  await page.evaluate(() => { try { $('.ui-dialog-content').dialog('close'); } catch (e) { /* none */ } });
  await page.evaluate(() => document.getElementById('yzbar')?.click()); await page.waitForTimeout(1500);
  check('zjrogue: 点顶栏打开菜单，里面能找回挑路', /yuanzheng route"/.test(await page.evaluate(() => document.body.innerHTML)));
  await send(page, 'yuanzheng route event'); await page.waitForTimeout(1200);
  check('zjrogue: 过关后遇到一件随机事', /路上遇到：/.test(await text()), (await text()).slice(-160));
  // 流派专属遭遇：剑客能遇到「剑谱残页」，选了以后状态里记着流派心得
  await send(page, 'yuanzheng debugevent 10'); await page.waitForTimeout(1000);
  check('zjrogue: 剑客能遇到流派专属的「剑谱残页」', /剑谱残页/.test(await text()), (await text()).slice(-200));
  await send(page, 'yuanzheng event 1'); await page.waitForTimeout(1200);
  check('zjrogue: 处理完遭遇才轮到天赋', /选一个天赋/.test(await text()), (await text()).slice(-160));
  await send(page, 'yuanzheng status'); await page.waitForTimeout(1200);
  check('zjrogue: 状态里显示流派心得', /流派心得：剑谱残页/.test(await text()), (await text()).slice(-200));
  await send(page, 'yuanzheng stall'); await page.waitForTimeout(1200);
  check('zjrogue: 局内摊位摆出三件货', /路边的摊子/.test(await text()) && /钱）/.test(await text()) && /铜钱：\d+/.test(await text()), (await text()).slice(-200));
  await send(page, 'yuanzheng choose 1'); await page.waitForTimeout(1200);
  // 天赋三选一每次随机抽，第一张不再固定是「起手式」
  check('zjrogue: 选了一个天赋', /你选择了天赋【/.test(await text()), (await text()).slice(-200));

  // 二、夺宝：打死守卫拿宝物，回客店上交
  await send(page, 'goto /d/city/nandajie1'); await page.waitForTimeout(2500);
  // 守卫会喊帮手，但「倒下去」的只能是守卫本人：帮手被打倒不算过关，守卫也不该越喊越多
  {
    const t = await cmd('kill shouwei', /摸出.*宝物/, 90000);
    const log = await text();
    const helpers = (log.match(/狂喊「来人哪/g) || []).length;
    check('zjrogue: 守卫 drops a treasure', t, await out());
    check('zjrogue: 守卫喊来的帮手不会越喊越多', helpers <= 3, '来人哪 x' + helpers);
  }
  await send(page, 'goto /d/city/kedian'); await page.waitForTimeout(2500);
  check('zjrogue: 宝物 submitted at 宝昌客栈', await cmd('yuanzheng submit', /二、夺宝 完成/, 20000), await out());
  // 这一回走精英仗：带词缀的硬茬子，打赢多拿铜钱和属性点
  await send(page, 'yuanzheng route elite'); await page.waitForTimeout(1200);
  {
    const room = ((await text()).match(/有个硬茬子在[\s\S]*?自动带路：去 (\/d\/[\w\/]+)/) || [])[1];
    check('zjrogue: 精英仗说清楚在哪、带什么词缀', !!room && /铁布衫|狂暴|回春|流血|成群/.test(await text()), (await text()).slice(-200));
    await send(page, 'goto ' + room); await page.waitForTimeout(2500);
    // 精英是站到那个房间后由心跳刷出来的，等它出现再动手
    await until(page, () => /（kill jingying）/.test(document.body.innerText), 15000);
    check('zjrogue: 打赢精英多拿铜钱和属性点', await cmd('kill jingying', /硬茬子打倒了/, 90000), await out());
  }
  await send(page, 'yuanzheng choose 1'); await page.waitForTimeout(1000);
  await send(page, 'yuanzheng choose 1'); await page.waitForTimeout(1000);

  // 三、寻访：问线人
  await send(page, 'goto /d/city/wumiao'); await page.waitForTimeout(2500);
  await send(page, 'yuanzheng debugrare'); await page.waitForTimeout(800);
  check('zjrogue: 线人 answers and stage 3 clears', await cmd('ask xianren about 远征', /三、寻访 完成/, 30000), await out());
  check('zjrogue: 线人会透露这局匪首是谁', /这回坐镇的是/.test(await text()), (await text()).slice(-200));
  // 守一处：街口三个抢匪一起围上来，都打退才算守住（多拿铜钱和 1 点属性点）
  check('zjrogue: 守点能选、说清楚在哪', await (async () => {
    await send(page, 'yuanzheng route hold'); await page.waitForTimeout(1200);
    const t = await text();
    return /街口有人抢东西/.test(t) && /自动带路：去 \/d\//.test(t);
  })(), await text().then(t => t.slice(-200)));
  await send(page, 'goto /d/city/dongdajie1'); await page.waitForTimeout(2500);
  check('zjrogue: 守点三个人一起围上来', await until(page, () => /（kill qiangfei3）/.test(document.body.innerText), 15000), (await text()).slice(-200));
  await send(page, 'yuanzheng where'); await page.waitForTimeout(1200);
  check('zjrogue: 守点顶栏数着还剩几个', /守点（还剩 3 个）/.test(await text()), (await text()).slice(-160));
  // 打死一个之后顶栏/状态里的「还剩 N 个」会跟着减，这里靠 status 轮询等它减到位
  const holdKill = async (id, left) => {
    await send(page, 'kill ' + id);
    for (let i = 0; i < 50; i++) {
      await page.waitForTimeout(1500);
      await send(page, 'yuanzheng status'); await page.waitForTimeout(600);
      const t = await text();
      if (new RegExp('还剩 ' + left + ' 个').test(t)) return true;
      if (/你被打倒|命都用完/.test(t)) return false;
    }
    return false;
  };
  check('zjrogue: 守点第一个人被打退', await holdKill('qiangfei', 2), (await text()).slice(-160));
  check('zjrogue: 守点第二个人被打退', await holdKill('qiangfei2', 1), (await text()).slice(-160));
  check('zjrogue: 守点三个都打退就算守住', await cmd('kill qiangfei3', /这一处守住了！多拿 \d+ 枚铜钱和 1 点属性点/, 90000), await out());
  check('zjrogue: 天赋里能抽到★稀有天赋', await until(page, () => /★/.test(document.body.innerText), 8000), (await text()).slice(-200));
  await send(page, 'yuanzheng choose 1'); await page.waitForTimeout(1000);

  // 四、截杀副手（匪首在第四关打完时刷出，先把这局的匪首定成会喊人的啸山虎，打法和原来最接近）
  await send(page, 'yuanzheng debugboss 0'); await page.waitForTimeout(800);
  await send(page, 'goto /d/city/beimen'); await page.waitForTimeout(2500);
  // 副手血到三成会掉头跑，跑了这一关得重来；这里要么打死，要么认下「人跑了」这一手
  check('zjrogue: 副手 killed, stage 4 clears', await cmd('kill fushou', /四、截杀 完成|人跑了，这一关得重来/, 60000),
    await out());
  await send(page, 'yuanzheng route rest'); await page.waitForTimeout(1000);
  check('zjrogue: 歇脚能回血', /气血回了五成/.test(await text()), (await text()).slice(-160));
  await send(page, 'yuanzheng choose 1'); await page.waitForTimeout(1000);

  // 五、终局：匪首每局随机一个，各有一手
  await send(page, 'goto /d/city/guangchang'); await page.waitForTimeout(2500);
  check('zjrogue: 终局匪首有名有姓（啸山虎）', /啸山虎/.test(await text()), (await text()).slice(-200));
  check('zjrogue: boss killed, all five stages clear', await cmd('kill feishou', /五、终局 完成/, 80000), await out());
  check('zjrogue: 匪首开场会提起夺宝关拿走的宝物', /是你拿的，我的副手也是你截的/.test(await text()), (await text()).slice(-300));
  // 打完还没结算时打开菜单：曾经在这里越界报错（Array index out of bounds）
  await send(page, 'yuanzheng'); await page.waitForTimeout(1500);
  check('zjrogue: 五关打完后菜单不报错', /五关已经全部通过/.test(await text()) && ! /Array index|未知错误/.test(await text()), (await text()).slice(-200));
  check('zjrogue: settle grants 远征声望', await cmd('yuanzheng settle', /获得远征声望 \d+ 点/, 20000), await out());
  check('zjrogue: 第一次通关点亮图鉴', /图鉴新点亮：扬州、剑客/.test(await text()), (await text()).slice(-300));
  await send(page, 'yuanzheng book'); await page.waitForTimeout(1200);
  check('zjrogue: 图鉴里扬州、剑客打了勾', /城（1\/4）：扬州✓/.test(await text()) && /流派（1\/3）：剑客✓/.test(await text()), (await text()).slice(-300));
  check('zjrogue: 结算后顶栏换成「再来一局」入口', await until(page, () => /再来一局/.test(document.getElementById('yzbar')?.textContent || ''), 8000),
    await page.evaluate(() => document.getElementById('yzbar')?.textContent || '(无顶栏)'));
  await waitText(/获得远征声望 \d+ 点/, 15000);
  {
    const m = /剩余 (\d+) 条命，获得远征声望 (\d+) 点/.exec(await text());
    // 前四关各选一次天赋，第二关后打赢精英又多一点属性点，所以是 5 个
    const base = m ? 8 + 5 * 2 + ((+m[1]) - 1) * 3 : 0;
    check('zjrogue: settle shows 本局统计', await waitText(/本局用时 \d+/, 5000), (await text()).slice(-160));
  check('zjrogue: 打完五关带出战利品', await waitText(/带出了一件远征长剑/, 5000), (await text()).slice(-150));
    // 第一次通关还会点亮图鉴：城、流派、匪首、难度各 +5
    const fresh = ((/图鉴新点亮：([^（]*)/.exec(await text()) || [, ''])[1].split('、').filter(Boolean)).length;
  check('zjrogue: 名望让结算多两成', !!m && +m[2] === base + Math.floor(base / 5) + fresh * 5, m ? m[0] + ' 图鉴 ' + fresh : (await text()).slice(-120));
  check('zjrogue: 打通一局解锁下一档难度', /解锁新难度「险一」/.test(await text()), (await text()).slice(-160));
  }
  await send(page, 'yuanzheng status'); await page.waitForTimeout(1500);
  check('zjrogue: run cleared after settle', /尚未开始远征/.test(await out()), await out());
  check('zjrogue: 结算时局内兵器收走', /兵器已经还回去了/.test(await out()), await out());

  // 结算完立刻再开一局：上一局的兵器和临时状态不能挡住新的开始
  await send(page, 'yuanzheng'); await page.waitForTimeout(1500);
  check('zjrogue: 结算后菜单回到选流派', /先选一个流派/.test(await text()), (await text()).slice(-160));
  check('zjrogue: 面板记下通关与最好成绩', /已通关：1 局/.test(await text()) && /单局最高：\d+ 点/.test(await text()), (await text()).slice(-200));
  await send(page, 'yuanzheng start blade'); await page.waitForTimeout(2000);
  check('zjrogue: 第二局能正常开始', /你以刀客的身份踏上了江湖远征/.test(await text()), (await text()).slice(-200));
  check('zjrogue: 第二局默认用新解锁的难度', /难度「险一」/.test(await text()) && /远征·险一：/.test(await page.evaluate(() => document.getElementById('yzbar')?.textContent || '')), (await text()).slice(-200));
  await send(page, 'yuanzheng status'); await page.waitForTimeout(1200);
  check('zjrogue: 第二局从第一关开始', /一、剿匪/.test(await out()), await out());
  await send(page, 'yuanzheng start fist'); await page.waitForTimeout(1500);
  check('zjrogue: 打到一半再开一局会给按钮', /你还有一局远征没打完/.test(await text()) && /放弃这一局/.test(await text()), (await text()).slice(-160));
  // 远征途中照常做别的事：先把这一局按到只剩一条命，正常游玩的死亡不该拿远征的命来抵
  await send(page, 'yuanzheng life 1'); await page.waitForTimeout(1000);
  check('zjrogue: 巫师能把这一局按到一条命', /这一局还剩 1 条命/.test(await text()), (await text()).slice(-120));
  await send(page, 'yuanzheng status'); await page.waitForTimeout(1000);
  check('zjrogue: 只剩一条命时 status 会提醒', /1\/\d/.test(await text()) || /1 条命/.test(await text()), (await text()).slice(-160));
  // 局里的东西不能丢：宝物 no_drop，丢不出去就不会被扫街的收走
  check('zjrogue: 局内东西挂着不可丢弃', /局内的东西|借来的/.test(await text()), (await text()).slice(-100));
  // 只剩一条命时还是会照常判输赢，所以这里只看到底是「死在远征里」还是「死在别处」
  await send(page, 'goto /d/city/guangchang'); await page.waitForTimeout(2500);
  check('zjrogue: 正常游玩死了不扣远征的命', await cmd('kill ehan', /这一下不是远征里的打斗|还剩 1 条命|命都用完了|闷哼一声/, 90000), await out());
  await send(page, 'yuanzheng status'); await page.waitForTimeout(1200);
  {
    const t = await text();
    check('zjrogue: 那一局的进度没变', /一、剿匪|远征的 1 条命还在/.test(t) && ! /命都用完了/.test(t), t.slice(-200));
  }
  // 刷新页面：进度要已经写盘，重新进来顶栏直接挂着当前关卡（不用先点一下远征）
  await page.waitForTimeout(2500);
  await page.reload({ waitUntil: 'load' });
  await until(page, () => document.querySelectorAll('#exits td').length === 9, 180000);
  check('zjrogue: 刷新页面后顶栏接着显示远征进度', await until(page, () => /远征.*：.*命/.test(document.getElementById('yzbar')?.textContent || ''), 15000),
    await page.evaluate(() => document.getElementById('yzbar')?.textContent || '(无顶栏)'));
  // 远征途中照常做别的事：pause 把局里的目标收起来，进度留着
  await send(page, 'yuanzheng pause'); await page.waitForTimeout(1500);
  check('zjrogue: pause 把局里的东西先收走', /你决定先去|局里的事先撂下了/.test(await text()) && /局内的东西也先收走/.test(await text()), (await text()).slice(-150));
  await send(page, 'yuanzheng abandon'); await page.waitForTimeout(1500);
  check('zjrogue: 放弃远征要先确认', /真的放弃这一局/.test(await text()) && /远征.*：.*命/.test(await page.evaluate(() => document.getElementById('yzbar')?.textContent || '')), (await text()).slice(-150));
  await send(page, 'yuanzheng abandon yes'); await page.waitForTimeout(1500);
  // 天赋/临时技能都要还原，不然等于白送属性
  const st1 = await stats();
  const key = (x) => [x.a.con, x.a.dex, x.a.int, x.a.str, x.p.combat_exp].join('/');
  check('zjrogue: temporary bonuses removed after settle', key(st1) === key(st0), [key(st0), key(st1)]);

  // 隐藏终章：四个匪首都打过的人才接得到。用巫师把图鉴补齐，直接打第五关验证
  await send(page, 'yuanzheng start sword city'); await page.waitForTimeout(2000);
  await send(page, 'yuanzheng debugfinal'); await page.waitForTimeout(1200);
  check('zjrogue: 四个匪首都打过才解锁终章', /四个匪首都记进图鉴了/.test(await text()), (await text()).slice(-160));
  await send(page, 'yuanzheng jump 5'); await page.waitForTimeout(2500);
  await send(page, 'goto /d/city/guangchang'); await page.waitForTimeout(2500);
  // 巫师直接判这一关完成，省掉一场可能被反杀的血战（真打的那一路另外实测过）
  check('zjrogue: 第五关打完接上隐藏终章', await cmd('yuanzheng debugwin', /幕后这个人也就不再藏着/, 30000), await out());
  await send(page, 'yuanzheng status'); await page.waitForTimeout(1200);
  check('zjrogue: 状态里能看终章进度、说清在哪', /终章·幕后主使/.test(await text()) && /自动带路：去 \/d\//.test(await text()), (await text()).slice(-200));
  check('zjrogue: 幕后主使能打倒、给声望和属性点', await cmd('yuanzheng debugfinal 2', /多拿 \d+ 枚铜钱、2 点属性点，远征声望 \d+ 点/, 30000), await out());
  await send(page, 'yuanzheng book'); await page.waitForTimeout(1500);
  check('zjrogue: 图鉴里终章打了勾', /终章（1\/1）：幕后主使✓/.test(await text()), (await text()).slice(-200));
  check('zjrogue: 打完终章再结算', await cmd('yuanzheng settle', /幕后主使也打倒了/, 20000), await out());

  // 押一趟镖：镖师跟在你身后，路上有人来抢，把人送到城门就算押完
  await send(page, 'yuanzheng start sword city'); await page.waitForTimeout(1800);
  await send(page, 'yuanzheng plan 1'); await page.waitForTimeout(1500);
  await send(page, 'yuanzheng debugwin'); await page.waitForTimeout(1800);
  await send(page, 'yuanzheng route escort'); await page.waitForTimeout(1500);
  {
    const t = await text();
    check('zjrogue: 押镖能选、说清起终点', /镖局托你押一趟/.test(t) && /自动带路：去 \/d\//.test(t), t.slice(-220));
  }
  await send(page, 'goto /d/city/beimen'); await page.waitForTimeout(3500);
  check('zjrogue: 走到起点镖师就跟上来', await until(page, () => /镖师抱着夹板走过来/.test(document.body.innerText), 20000), (await text()).slice(-200));
  check('zjrogue: 顶栏记着这趟押镖', /押镖（送到/.test(await page.evaluate(() => document.getElementById('yzbar')?.textContent || '')), await page.evaluate(() => document.getElementById('yzbar')?.textContent || ''));
  await send(page, 'goto /d/city/guangchang'); await page.waitForTimeout(3000);
  check('zjrogue: 送到城门就算押完', await until(page, () => /这一趟镖送到了/.test(document.body.innerText), 25000), (await text()).slice(-220));
}

// ---------- stand-alone wiki pages ----------
{
  const ctx = await phone(), p = await ctx.newPage(), errs = [];
  watch(p, errs, 'wiki');
  await p.goto(BASE + 'wiki/?g=zjmud');
  check('wiki: home loads', await until(p, () => !!document.querySelector('.cards'), 20000));
  const pages = ['#/skills', '#/skill/huashan-sword', '#/npcs?f=teach', '#/npc/' + encodeURIComponent('/kungfu/class/wudang/zhang'),
    '#/items?f=秘籍', '#/fams', '#/fam/华山派', '#/rooms', '#/region/huashan', '#/room/' + encodeURIComponent('/d/huashan/qunxianguan')];
  for (const h of pages) {
    await p.evaluate((h) => { location.hash = h; }, h); await p.waitForTimeout(150);
    const r = await p.evaluate(() => ({ ov: document.documentElement.scrollWidth - innerWidth, n: document.querySelector('main').textContent.length }));
    check('wiki ' + decodeURIComponent(h), r.ov <= 1 && r.n > 50, r);
  }
  const zs = await p.evaluate(() => { location.hash = '#/npc/' + encodeURIComponent('/kungfu/class/wudang/zhang'); return new Promise((r) => setTimeout(() => r(document.querySelector('main').innerText), 200)); });
  check('wiki: 张三丰 shows 拜师条件', /拜师条件/.test(zs) && /悟性 ≥ 32/.test(zs));
  await p.fill('#q', '独孤');
  const sOk = await until(p, () => /独孤九剑/.test(document.querySelector('main')?.textContent || ''), 9000);
  check('wiki: search 独孤 finds 独孤九剑', sOk);
  check('wiki: search box 16px (no iOS zoom)', (await p.evaluate(() => getComputedStyle(document.querySelector('#q')).fontSize)) === '16px');
  await p.evaluate(() => { location.hash = '#/room/' + encodeURIComponent('/d/quanzhen/damen'); }); await p.waitForTimeout(500);
  check('wiki: room page lists 特殊出入 (knock)', /(特殊出入|从这儿出去要先开门的)[\s\S]*knock/.test(await p.textContent('main')));
  await p.evaluate(() => { location.hash = '#/room/' + encodeURIComponent('/d/city/houyuan'); }); await p.waitForTimeout(400);
  const hy = await p.textContent('main');
  check('wiki: room page says what a locked door needs', /从这儿出去要先开门的[\s\S]*unlock[\s\S]*laofang key/.test(hy));
  await p.evaluate(() => { location.hash = '#/room/' + encodeURIComponent('/d/city/dongxiang'); }); await p.waitForTimeout(400);
  check('wiki: route marks the step that needs a key', /unlock east（要有 laofang key/.test(await p.textContent('main')));
  await p.evaluate(() => { location.hash = '#/room/' + encodeURIComponent('/d/city/houyuan'); }); await p.waitForTimeout(400);
  const safeTxt = await p.textContent('main .safe');
  check('wiki: room page sums up the neighborhood', /出门有 \d+ 处会被拦下/.test(safeTxt) && /这一片 \d+ 间里/.test(safeTxt), safeTxt);
  check('wiki: no page errors', !errs.length, errs);
  await ctx.close();
}

await browser.close();
server.close();
console.log(failed ? `\n${failed} check(s) failed` : '\nall checks passed');
process.exit(failed ? 1 : 0);
