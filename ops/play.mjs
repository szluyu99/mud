// 「只点玩家看得见的按钮」把《书剑江湖·远征》打通一局，返回判定结果。
// 用法：node ops/play.mjs sword [city]  —— 也可以被 nightly.mjs 直接 import（export playOne）。
// 判定：五关过完 + 结算拿到声望 = 通关；超时/卡住/页面报错 = 失败，附带最后几行屏幕文字便于定位。
import { newPlayer, beBorn, closeDialogs, sleep, send, room, text, barText, launch } from './browser.mjs';

const STYLE = { sword: '剑客', fist: '拳师', blade: '刀客' };
const END = /完成！|摸出一件宝物|人跑了|你被打倒|远征中倒下了|命都用完|倒了下去|守住了|这一趟镖送到了|镖师倒下了/;

export async function playOne(browser, o = {}) {
  const base = (o.base || process.env.BASE || 'http://127.0.0.1:8080/mud/').replace(/\/?$/, '/');
  const style = o.style || 'sword';
  const t0 = Date.now();
  const lines = [];
  const log = (...a) => { const s = `[${((Date.now() - t0) / 1000).toFixed(0)}s] ` + a.join(' '); lines.push(s); if (o.verbose) console.log(s); };
  const out = { style, city: o.city || null, tier: o.tier || null, route: o.route || null, ok: false, seconds: 0, prestige: 0, stuck: '', errs: [] };

  const { ctx, page, errs, id } = await newPlayer(browser, base, 'zjrogue', 390, 844, {}, { wizard: o.wizard === false ? null : 'admin' });
  const vis = () => page.evaluate(() => [...document.querySelectorAll('button')].filter((b) => b.offsetParent).map((b) => ({ t: b.innerText.trim(), id: b.id })));
  const tapId = async (id, w = 1500) => page.evaluate((id) => { const e = [...document.querySelectorAll('button')].find((x) => x.offsetParent && x.id === id); e && e.click(); }, id).then(() => sleep(w));
  const bar = async () => { await page.evaluate(() => { const e = document.getElementById('yzbar'); e && e.click(); }); await sleep(1500); };
  const close = () => page.evaluate(() => { try { $('.ui-dialog-content').dialog('close'); } catch (e) {} });
  const since = (m) => page.evaluate(() => [...document.querySelectorAll('#out *')].filter((e) => !e.dataset.seen && !e.children.length).map((e) => e.innerText).join('\n'));
  const mark = () => page.evaluate(() => { [...document.querySelectorAll('#out *')].forEach((e) => { e.dataset.seen = 1; }); });

  try {
    await beBorn(page);
    await closeDialogs(page);
    if (o.tier) { await send(page, 'yuanzheng debugtier ' + o.tier); await sleep(1200); }
    await send(page, 'yuanzheng'); await sleep(1500);
    if (o.city) { await send(page, `yuanzheng start ${style} ${o.city}`); await sleep(2000); }
    else await tapId('yuanzheng start ' + style, 2000);
    if (o.boss) { await send(page, 'yuanzheng debugboss ' + o.boss); await sleep(800); }

    let steps = 0, stuck = 0, last = '';
    while (steps++ < (o.maxSteps || 800)) {
      const bt = await barText(page);
      const bs = await vis();
      const sig = bt + '|' + (await room(page));
      stuck = sig === last ? stuck + 1 : 0; last = sig;
      if (stuck > 25) { out.stuck = sig; log('STUCK', sig); break; }
      const tt = await text(page);
      if (/命都用完了/.test(tt)) { log('LOST（命用完）'); out.stuck = 'lost'; break; }

      const plan = bs.find((b) => /^yuanzheng plan /.test(b.id)); if (plan) { await tapId(plan.id); continue; }
      const rt = (bs.find((b) => b.id === 'yuanzheng route ' + (o.route || 'elite')) || bs.find((b) => /^yuanzheng route /.test(b.id)));
      if (rt) { log('route', rt.t); await tapId(rt.id); continue; }
      const ev = bs.find((b) => /^yuanzheng event /.test(b.id)); if (ev) { log('event', ev.t); await tapId(ev.id); continue; }
      const ch = bs.find((b) => /^yuanzheng choose /.test(b.id)); if (ch) { await tapId(ch.id); continue; }

      const settle = bs.find((b) => b.id === 'yuanzheng settle');
      if (settle) {
        await tapId(settle.id, 3000);
        const t = await text(page);
        out.prestige = +(t.match(/获得远征声望\s*(\d+)/)?.slice(-1)[0] || 0);
        log('SETTLE', (t.match(/[^\n]*获得远征声望[^\n]*/g) || ['(没看到结算行)']).slice(-1)[0]);
        out.ok = out.prestige > 0;
        break;
      }

      const foe = bs.find((b) => /\/kungfu\/class\/yuanzheng\/(enemy|informant)/.test(b.id));
      if (foe) {
        await tapId(foe.id, 1200);
        const vv = await vis();
        const act = vv.find((b) => /^ask /.test(b.id)) || vv.find((b) => /^kill /.test(b.id));
        if (!act) { log('no action button for', foe.t); await close(); continue; }
        const m0 = await mark();
        const t1 = await text(page);
        const c0 = (t1.match(END) || []).length;
        await tapId(act.id, 1000); await close();
        let ended = false, lastFoe = '', sameFoe = 0;
        for (let i = 0; i < (o.fightTimeout || 150); i++) {
          await sleep(1000);
          const seg = await since(m0);
          if (/五关都过了/.test(await barText(page))) { ended = true; break; }
          if (/这里没有这个人/.test(seg)) { ended = true; break; }
          const t2 = await text(page);
          if ((t2.match(END) || []).length > c0 || END.test(seg)) { ended = true; break; }
          // 每 10 秒核对一次：房间里还有没有敌人、它的血有没有动
          if (i % 10 === 9) {
            const here = await vis();
            const still = here.some((b) => /\/kungfu\/class\/yuanzheng\/(enemy|informant)/.test(b.id));
            await send(page, 'yuanzheng where'); await sleep(700);
            const wt = await text(page);
            const hp = (wt.match(/foe=(\d+)\/(\d+)/) || [])[1] || '';
            if (!still && !hp) { ended = true; log('战斗结束（房间里没有敌人了）'); break; }
            if (!still) { ended = true; log('战斗结束（敌人按钮没了）'); break; }
            if (hp && hp === lastFoe) { sameFoe++; } else { sameFoe = 0; lastFoe = hp; }
            if (sameFoe >= (o.stallChecks || 8)) {
              log('敌人血量 80 秒没动', hp); out.stuck = 'fight-stall'; out.foeHp = hp; break;
            }
          }
        }
        if (!ended) { if (!out.stuck) { log('FIGHT TIMEOUT'); out.stuck = 'fight-timeout'; } break; }
        await sleep(2000);
        continue;
      }

      await bar();
      const m2 = await vis();
      const s2 = m2.find((b) => b.id === 'yuanzheng submit'); if (s2) { await tapId(s2.id, 2000); continue; }
      if (m2.find((b) => b.id === 'yuanzheng settle')) continue;
      const evb = m2.find((b) => b.id === 'yuanzheng event'); if (evb) { await tapId(evb.id); continue; }
      const rtb = m2.find((b) => b.id === 'yuanzheng route'); if (rtb) { await tapId(rtb.id); continue; }
      const tl = m2.find((b) => b.id === 'yuanzheng talents'); if (tl) { await tapId(tl.id); continue; }
      const go = m2.find((b) => /^去 \//.test(b.id));
      if (go) {
        await tapId(go.id, 500);
        for (let i = 0; i < 60; i++) { await sleep(1000); if (i > 4 && !(await page.evaluate(() => !!(window.MudMiniMap && MudMiniMap.busy && MudMiniMap.busy())))) break; }
        await sleep(1500);
        continue;
      }
      const br = m2.find((b) => b.id === 'yuanzheng brief'); if (br) { await tapId(br.id); continue; }
      log('menu 里没有可点的了:', m2.filter((b) => /yuanzheng|去 /.test(b.id)).map((b) => b.t).join(' / '));
      await close(); await send(page, 'look'); await sleep(2500);
    }
  } catch (e) {
    out.stuck = out.stuck || 'exception';
    log('EXCEPTION', String(e).slice(0, 300));
  } finally {
    out.seconds = Math.round((Date.now() - t0) / 1000);
    out.errs = errs.slice(0, 5);
    out.tail = (await text(page).catch(() => '')).slice(-1200);
    out.log = lines.slice(-40);
    await ctx.close().catch(() => {});
  }
  return out;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const browser = await launch();
  const r = await playOne(browser, { style: process.argv[2] || 'sword', city: process.argv[3], tier: process.env.TIER, route: process.env.ROUTE, verbose: true });
  await browser.close();
  console.log(JSON.stringify({ ok: r.ok, seconds: r.seconds, prestige: r.prestige, stuck: r.stuck, errs: r.errs }));
  process.exit(r.ok ? 0 : 1);
}
