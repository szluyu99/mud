// 界面巡检：把「手机竖屏布局」逐尺寸、逐状态量一遍，并留下截图。
// 用法：node ops/inspect.mjs [--site http://127.0.0.1:8080/mud/] [--out /tmp/inspect] [--games zjmud,zjrogue] [--quick]
// 检查项：方向九宫格 9 格是否都在视口内、是否可点、快捷面板是否压住九宫格、
//        聊天区变高之后布局是否还站得住。截图按 尺寸_游戏_状态.png 存下来，出问题时有据可查。
import fs from 'node:fs';
import path from 'node:path';
import { launch, newPlayer, beBorn, waitRoom, closeDialogs, probeLayout, layoutIssues, sleep, send, text } from './browser.mjs';

const arg = (k, d) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : d; };
const SITE = (arg('--site', process.env.SITE || 'http://127.0.0.1:8080/mud/')).replace(/\/?$/, '/');
const OUT = arg('--out', process.env.OUT || '/tmp/mud-inspect');
const GAMES = arg('--games', 'zjmud,zjrogue').split(',').map((s) => s.trim()).filter(Boolean);
const QUICK = process.argv.includes('--quick');
const SIZES = (arg('--sizes', '') || (QUICK
  ? '390x844'
  : '320x568,360x640,390x700,390x844,414x896,430x932,768x1024'))
  .split(',').map((s) => s.split('x').map(Number));
const STATES = QUICK ? ['base'] : ['base', 'cmds', 'chat'];

fs.mkdirSync(OUT, { recursive: true });
const results = [];
const problems = [];

const browser = await launch();
try {
  for (const game of GAMES) {
    for (const [vw, vh] of SIZES) {
      let ctx, page, errs, fails;
      try {
        ({ ctx, page, errs, fails } = await newPlayer(browser, SITE, game, vw, vh));
        // 出生：新号先走阎罗殿 → 偏属 → 洗点 → 转生，落到宝昌客栈，再量布局
        await beBorn(page);
        if (!(await waitRoom(page, '宝昌客栈', 40000))) problems.push(`${game} ${vw}x${vh} 没能出生到客栈：${(await text(page)).slice(-120)}`);
        await closeDialogs(page); await sleep(800);
        for (const st of STATES) {
          if (st === 'cmds') {
            // 打开底部快捷面板（菜单里点「常用」那一档）
            const ok = await page.evaluate(() => {
              const b = [...document.querySelectorAll('#menu input')].find((x) => /常用|技能|系统/.test(x.value || ''));
              if (b) { b.click(); return true; } return false;
            });
            if (!ok) { problems.push(`${game} ${vw}x${vh} 没找到快捷面板入口`); continue; }
            await sleep(1500);
          }
          if (st === 'base') { await closeDialogs(page); await sleep(300); }
          if (st === 'chat') {
            // 聊天区变高：多刷几屏文字，逼 adjustLayout 重排
            await send(page, 'look');
            for (let i = 0; i < 6; i++) { await sleep(400); await send(page, 'hp'); }
            await sleep(2500);
            await closeDialogs(page); await sleep(1200);
          }
          const p = await probeLayout(page);
          const tag = `${game} ${vw}x${vh} ${st}`;
          const bad = layoutIssues(p, tag);
          problems.push(...bad);
          results.push({ game, vw, vh, st, ...p, bad });
          const shot = path.join(OUT, `${game}_${vw}x${vh}_${st}.png`);
          await page.screenshot({ path: shot }).catch(() => {});
          if (errs.length) problems.push(`${tag} 页面报错：${errs.slice(0, 2).join(' | ')}`);
          const badRes = (fails || []).filter((f) => /\.(js|css|wasm|gz|json|webmanifest)(\?|$)/.test(f) && !/favicon/.test(f));
          if (badRes.length) problems.push(`${tag} 资源 404：${[...new Set(badRes)].slice(0, 3).join(' | ')}`);
          console.log(`${bad.length ? 'BAD ' : 'ok  '} ${tag}  格底=${Math.max(...p.cells.map((c) => c.bottom))} 面板=${p.cmds ? p.cmds.y : '-'} 页高=${p.docH}/${p.vh}`);
        }
      } catch (e) {
        problems.push(`${game} ${vw}x${vh} 打开失败：${String(e).slice(0, 200)}`);
        console.log('FAIL', game, vw, vh, String(e).slice(0, 200));
      } finally {
        await ctx?.close().catch(() => {});
      }
    }
  }
} finally {
  await browser.close();
}

fs.writeFileSync(path.join(OUT, 'inspect.json'), JSON.stringify({ site: SITE, when: new Date().toISOString(), results, problems }, null, 1));
console.log(problems.length ? `\n${problems.length} 个问题：\n- ` + problems.join('\n- ') : '\n布局巡检通过');
process.exit(problems.length ? 1 : 0);
