// 浏览器工具：给巡检和跑局脚本用的最小封装（playwright-core + 手机视口）。
// 本地（Mac）用系统 Chrome；开发机容器里用镜像内置的 Chromium。
import fs from 'node:fs';
import { chromium } from 'playwright-core';

export const CHROME = ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser']
  .find((p) => fs.existsSync(p));
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export async function launch(extra = {}) {
  const opts = { headless: true, args: ['--no-sandbox', '--disable-dev-shm-usage'] };
  const local = process.env.CHROME_PATH || CHROME;
  if (local) opts.executablePath = local;
  return chromium.launch(opts);
}

// 打开站点上的某个游戏（先走「注册账号」把新角色建出来——这是玩家真会走的那条路）。
// base 形如 http://127.0.0.1:8080/mud/，game 形如 zjrogue。
export async function newPlayer(browser, base, game, vw = 390, vh = 844, extra = {}, opts = {}) {
  const ctx = await browser.newContext({
    ...extra, viewport: { width: vw, height: vh }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, locale: 'zh-CN',
    timezoneId: 'Asia/Shanghai',
  });
  const page = await ctx.newPage();
  const errs = [];
  const fails = [];
  page.on('pageerror', (e) => errs.push(String(e).slice(0, 300)));
  page.on('console', (m) => { if (m.text().startsWith('MUDBENCH')) console.log('[page]', m.text().slice(0, 200)); });
  page.on('response', (r) => { if (r.status() >= 400) fails.push(`${r.status()} ${r.url()}`); });
  page.on('dialog', (d) => d.dismiss().catch(() => {}));
  await page.goto(base + game + '/', { waitUntil: 'load' });
  await page.waitForFunction(() => !!document.querySelector('input[value="注册账号"]'), null, { timeout: 240000 });
  await sleep(500);
  await page.evaluate(() => document.querySelector('input[value="注册账号"]').click());
  await sleep(600);
  const id = 'b' + Math.random().toString(36).slice(2, 9);
  await page.fill('input#id', id);
  await page.fill('input#pass', 'Test1234');
  await page.fill('input#repass', 'Test1234');
  await page.evaluate(() => document.querySelector('button#register').click());
  await until(page, () => !!document.querySelector('input#nicheng'), 60000);
  await page.fill('input#nicheng', '龙飞');
  await page.check('input#nan', { force: true });
  await page.evaluate(() => charcheck());
  await until(page, () => document.querySelectorAll('#exits td').length === 9, 240000);
  await sleep(1500);
  if (opts.wizard) {
    // 巫师标记存进存档后 MudWasm.setWizard 会自己重载页面；重载是从登录界面进世界，
    // 不会重走注册表单，所以等九宫格重新出来就行。
    const tb0 = Date.now();
    await page.evaluate(([i, lvl]) => MudWasm.setWizard(i, lvl), [id, opts.wizard]);
    await page.waitForFunction(() => document.querySelectorAll('#exits td').length === 9, null, { timeout: 300000 });
    await showStage(page, '巫师重载完成');
    console.log(' wizard boot', ((Date.now() - tb0) / 1000).toFixed(0) + 's');
    await sleep(2500);
  }
  await closeDialogs(page);
  return { ctx, page, errs, fails, id };
}

// 页面卡在哪一步：把加载阶段的文字打到控制台，超时的时候才看得见
const showStage = (page, tag) => page.evaluate((tag) => {
  const t = (document.body && document.body.innerText || '').replace(/\s+/g, ' ').slice(0, 160);
  console.log('MUDBENCH ' + tag + ' | ' + t);
}, tag).catch(() => {});

export const send = (page, c) => page.evaluate((c) => sock.emit('stream', c + '\n'), c);
export const room = (page) => page.evaluate(() => document.querySelector('#exits tr:nth-child(2) td:nth-child(2)')?.innerText || '');
export const text = (page) => page.evaluate(() => document.body.innerText);
export const barText = (page) => page.evaluate(() => document.getElementById('yzbar')?.textContent || '');
export async function waitRoom(page, name, ms = 30000) {
  const re = name;
  return until(page, new Function('return (document.querySelector("#exits tr:nth-child(2) td:nth-child(2)")?.innerText || "").includes(' + JSON.stringify(re) + ')'), ms);
}
export async function until(page, fn, ms) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) { if (await page.evaluate(fn).catch(() => false)) return true; await sleep(250); }
  return false;
}

// 关掉所有 jQuery UI 对话框（出生流程会一层层弹窗，关不干净就盖住房间、挡住点击）
export const closeDialogs = (page) => page.evaluate(() => {
  document.querySelectorAll('.ui-dialog-content').forEach((d) => { try { $(d).dialog('close'); } catch (e) {} });
  document.querySelectorAll('.ui-widget-overlay').forEach((o) => o.remove());
});

// 出生：从阎罗殿走到扬州（书剑系指间客户端必须先点几个按钮，直接发指令会被吞）
export async function beBorn(page) {
  for (const c of ['east', 'out', 'pianshu jhx', 'wash', 'born 扬州人氏']) { await send(page, c); await sleep(2000); }
}

// ---------- 界面巡检：量九宫格 / 快捷面板 / 顶栏的位置 ----------
export async function probeLayout(page) {
  return page.evaluate(() => {
    const r = (id) => { const e = document.getElementById(id); if (!e) return null; const b = e.getBoundingClientRect(); return { x: Math.round(b.x), y: Math.round(b.y), w: Math.round(b.width), h: Math.round(b.height), bottom: Math.round(b.bottom) }; };
    const cells = [...document.querySelectorAll('#exits td')].map((td) => {
      const b = td.getBoundingClientRect();
      const cx = b.x + b.width / 2, cy = b.y + b.height / 2;
      const hit = document.elementFromPoint(cx, cy);
      return {
        t: td.innerText.trim(), y: Math.round(b.y), bottom: Math.round(b.bottom),
        inView: b.top >= -1 && b.bottom <= innerHeight + 1 && b.left >= -1 && b.right <= innerWidth + 1,
        hit: !!(hit && (hit === td || td.contains(hit))),
      };
    });
    const cm = r('mycmds');
    const overlap = cm ? cells.filter((c) => c.y < cm.y + cm.h && c.bottom > cm.y).length : 0;
    return { vw: innerWidth, vh: innerHeight, cells, cmds: cm, exits: r('exits'), out: r('out'), yzbar: r('yzbar'), docH: document.documentElement.scrollHeight };
  });
}

// 把整页按「有没有越界 / 重叠」判成一组问题，方便直接写进报告
export function layoutIssues(p, tag) {
  const bad = [];
  if (p.cells.length !== 9) bad.push(`${tag} 方向格只有 ${p.cells.length} 格`);
  const out = p.cells.filter((c) => !c.inView);
  if (out.length) bad.push(`${tag} 方向格超出视口：${out.map((c) => c.t || '(空)').join('、')}`);
  const unclickable = p.cells.filter((c) => c.t && !c.hit);
  if (unclickable.length) bad.push(`${tag} 方向格点不到：${unclickable.map((c) => c.t).join('、')}`);
  if (p.cmds) {
    const ov = p.cells.filter((c) => c.y < p.cmds.y + p.cmds.h && c.bottom > p.cmds.y);
    if (ov.length) bad.push(`${tag} 快捷面板压住方向格 ${ov.length} 格`);
  }
  return bad;
}
