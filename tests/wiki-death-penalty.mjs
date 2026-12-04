import fs from 'node:fs';

export async function wikiDeathPenaltyChecks(browser, base, check) {
  const read = file => fs.readFileSync(new URL('../games/zjmud/mudlib/' + file, import.meta.url), 'utf8');
  const c = read('adm/daemons/combatd.c');
  const d = read('feature/damage.c');
  const u = read('clone/user/user.c');
  const make = read('feature/itemmake.c');
  const k = read('clone/vip/special/kuilei.c');
  check('wiki: a player death loses 2% combat exp and a tenth of shen, prestige and score',
    /vs\["shen"\] -= vs\["shen"\] \/ 10;[\s\S]{0,120}vs\["combat_exp"\] -= vs\["combat_exp"\] \* 2 \/ 100;[\s\S]{0,120}vs\["weiwang"\] -= vs\["weiwang"\] \/ 10;[\s\S]{0,80}vs\["score"\] -= vs\["score"\] \/ 10;/.test(c));
  check('wiki: death strips unlearned potential above 337500 exp and all unabsorbed experience',
    /vs\["potential"\] > vs\["learned_points"\] && vs\["combat_exp"\] > 337500\)\s*\n\s*vs\["potential"\] \+= \(vs\["learned_points"\] - vs\["potential"\]\) \/ 1;/.test(c) &&
    /vs\["experience"\] > vs\["learned_experience"\]\)\s*\n\s*vs\["experience"\] \+= \(vs\["learned_experience"\] - vs\["experience"\]\) \/ 1;/.test(c));
  check('wiki: skill levels only drop above 337500 exp, (level+1)^2+1 over 5 per skill',
    /query\("combat_exp"\)<337500\) return 0;/.test(read('feature/skill.c')) &&
    /learned\[sk\[i\]\] -= \(j\*j\+1\)\/5;/.test(read('feature/skill.c')));
  check('wiki: the stand-in puppet branch skips the whole death penalty',
    /if \(playerp\(victim\)&&victim->query_temp\("kuilei_used"\)\)/.test(c) &&
    /使用了替身傀儡免去了死亡惩罚/.test(c) &&
    c.indexOf('使用了替身傀儡免去了死亡惩罚') < c.indexOf('else if (playerp(victim))') &&
    c.indexOf('else if (playerp(victim))') < c.indexOf('skill_death_penalty()'));
  check('wiki: the puppet is consumed on death and sends the player to the temple without a corpse',
    /present\("tishen kuilei",me\)\)[\s\S]{0,160}add_amount\(-1\)[\s\S]{0,80}kuilei_used",1/.test(d) &&
    /kuilei_used"\)[\s\S]{0,80}me->move\("\/d\/city\/wumiao"\)/.test(d) &&
    /if \(!me->query_temp\("kuilei_used"\)&&objectp\(corpse/.test(d));
  check('wiki: die protection window subtracts the same grace it adds, netting zero',
    /"die_protect\/last_dead"\) \+ me->query\("die_protect\/duration"\) > time\(\)\+7200/.test(u) &&
    /"die_protect\/duration"\s*,\s*2 \* 60 \* 60/.test(d));
  check('wiki: self-made equipped gear loses 20 consistence on death', /add\("consistence", -20\)/.test(make));
  check('wiki: the puppet costs 100 yuanbao and cannot be traded', /"yuanbao", 100/.test(k) && /"no_drop",1/.test(k) && /"no_give",1/.test(k));
  for (const width of [390, 1280]) {
    const ctx = await browser.newContext({viewport: {width, height: 844}, serviceWorkers: 'block'});
    const page = await ctx.newPage(), errors = [];
    page.on('pageerror', e => errors.push(String(e)));
    try {
      await page.goto(base + 'wiki/?g=zjmud#/fight');
      await page.waitForSelector('main h2');
      const text = await page.locator('main').innerText();
      check('wiki: fight page lists the death penalties at ' + width,
        /实战经验 −2%/.test(text) && /各 −10%/.test(text) && /实战体会/.test(text) && /清空/.test(text) && /337,500/.test(text) && /consistence/.test(text) && /−20/.test(text));
      check('wiki: fight page explains the puppet exemption at ' + width,
        /替身傀儡/.test(text) && /100 元宝/.test(text) && /扬州武庙/.test(text) && /死亡次数不 \+1/.test(text) && /不能丢、给、卖/.test(text));
      check('wiki: fight page corrects the death protection claim at ' + width,
        /净保护期只有 0 小时/.test(text) && /等于没有保护/.test(text) && !/2 小时死亡保护/.test(text));
      check('wiki: fight page keeps the newbie escape note at ' + width,
        /150,000/.test(text) && /不用真死|不会真死/.test(text) && /1\/20/.test(text));
      check('wiki: fight death section stays within viewport at ' + width, await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1));
      check('wiki: fight death section has no page errors at ' + width, !errors.length, errors);
    } finally { await ctx.close(); }
  }
}
