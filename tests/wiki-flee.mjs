import fs from 'node:fs';

export async function wikiFleeChecks(browser, base, check) {
  const read = file => fs.readFileSync(new URL('../games/zjmud/mudlib/' + file, import.meta.url), 'utf8');
  const go = read('cmds/std/go.c');
  const yw = read('clone/misc/yanwu.c');
  const sx = read('clone/misc/shexiang.c');
  const ch = read('inherit/char/char.c');
  check('wiki: fleeing checks dodge + dex*15 against the guard and fails with one second busy',
    /fp  = \(int\)me->query_skill\("dodge"\);[\s\S]{0,60}fp \+= my\["dex"\] \* 15;/.test(go) &&
    /\(fp \/ 2 \+ random\(fp\)\) < \(gp\*5\/6\)/.test(go) && /me->start_busy\(1\);/.test(go));
  check('wiki: only current enemies and room guards block a flee', /f_obs = me->query_enemy\(\);/.test(go) && /query_temp\("guarded\/"/.test(go));
  check('wiki: a much stronger player can bowl a blocking player over',
    /force_power > target_power \* 4\)[\s\S]{0,260}g_ob->unconcious\(\);/.test(go) &&
    /force_power > target_power \* 3\)[\s\S]{0,200}receive_wound\("qi", 100 \+ random\(100\)\)/.test(go) &&
    /force_power > target_power \* 2\)[\s\S]{0,200}receive_wound\("qi", 50 \+ random\(50\)\)/.test(go));
  check('wiki: smoke bomb and musk powder force an escape and can be spent by wimpy',
    /success_flee/.test(yw) && /success_flee/.test(sx) && /can_apply_for_wimpy/.test(yw) && /can_apply_for_wimpy/.test(sx) &&
    /apply_for_wimpy\(this_object\(\)\)/.test(ch) && /query\("env\/wimpy_apply"\)/.test(ch));
  check('wiki: smoke bomb resistance rises with the score gap, capping at 300000',
    /sc > 300000\) sc = 300000;/.test(yw) && /sc \/ 4 \+ random\(sc\) > 100000/.test(yw));
  check('wiki: musk powder is harder to see through, capping at 500000',
    /sc > 500000\) sc = 500000;/.test(sx) && /random\(sc\) > 250000/.test(sx));
  for (const width of [390, 1280]) {
    const ctx = await browser.newContext({viewport: {width, height: 844}, serviceWorkers: 'block'});
    const page = await ctx.newPage(), errors = [];
    page.on('pageerror', e => errors.push(String(e)));
    try {
      await page.goto(base + 'wiki/?g=zjmud#/fight');
      await page.waitForSelector('main h2');
      const text = await page.locator('main').innerText();
      check('wiki: fight page gives the flee formula at ' + width,
        /身法值 = 轻功等级 \+ 基础身法×15/.test(text) && /身法值÷2 \+ random\(身法值\) < 守备值×5÷6/.test(text) && /忙 1 秒/.test(text));
      check('wiki: fight page gives the flee odds at ' + width,
        /2\/3/.test(text) && /5\/3 倍/.test(text) && /5\/9/.test(text));
      check('wiki: fight page explains bowling over a player guard at ' + width,
        /内功等级（基本＋激发） \+ 臂力×2/.test(text) && /50–99/.test(text) && /100–199/.test(text) && /撞晕/.test(text));
      check('wiki: fight page explains escape items and wimpy at ' + width,
        /烟雾弹/.test(text) && /麝香粉/.test(text) && /wimpy_apply yanwu/.test(text) && /自动扔一颗/.test(text));
      check('wiki: fight flee section stays within viewport at ' + width, await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1));
      check('wiki: fight flee section has no page errors at ' + width, !errors.length, errors);
    } finally { await ctx.close(); }
  }
}
