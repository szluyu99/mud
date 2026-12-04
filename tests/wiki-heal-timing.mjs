import fs from 'node:fs';

export async function wikiHealTimingChecks(browser, base, check) {
  const read = file => fs.readFileSync(new URL('../games/zjmud/mudlib/' + file, import.meta.url), 'utf8');
  const character = read('inherit/char/char.c');
  const damage = read('feature/damage.c');
  const hunger = read('kungfu/condition/hunger.c');
  check('wiki: heal rounds are scheduled 9-11 seconds apart, not every second', /if \(\(t = time\(\)\) < next_beat\) return;[\s\S]{0,80}next_beat = t \+ 9 \+ random\(3\)/.test(character));
  check('wiki: healing runs only after the scheduled round gate', /next_beat = t \+ 9 \+ random\(3\)[\s\S]{0,900}heal_up\(\)/.test(character));
  check('wiki: food and water are consumed once per round', /my\["water"\] > 0\) \{ my\["water"\] -= 1/.test(damage) && /my\["food"\] > 0 \) \{ my\["food"\] -= 1/.test(damage));
  check('wiki: hunger counts condition updates and is reapplied at one', /apply_condition\("hunger", duration \+ 1\)/.test(hunger) && /apply_condition\("hunger", 1\)/.test(character));
  check('wiki: hunger damage fires once at the threshold then clears the condition', /duration >= (\d+)\)[\s\S]{0,700}receive_damage\("qi", (\d+)\)[\s\S]{0,120}receive_wound\("qi", \2\)[\s\S]{0,40}return 0;/.test(hunger));
  check('wiki: minor characters receive food instead of hunger damage', /query\("age"\) < 16\)[\s\S]{0,300}set\("food", me->max_food_capacity\(\)\)/.test(hunger));
  check('wiki: chat rooms and doing pause decay, regen and hunger damage', /! is_user \|\| environment\(\) && ! environment\(\)->is_chat_room\(\) && \(! stringp\(my\["doing"\]\) && interactive\(me\) \)/.test(damage) && /is_chat_room\(\)\)\s*\n\s*return CND_CONTINUE/.test(hunger));
  const healCmd = read('kungfu/skill/force/heal.c');
  const recCmd = read('kungfu/skill/force/recover.c');
  const regenCmd = read('kungfu/skill/force/regenerate.c');
  check('wiki: exert heal cures eff_qi in rounds for 50 neili each and needs 20 skill, 50 neili', /receive_curing\("qi", recover_points\)/.test(healCmd) && /recover_points = 10 \+ \(int\)me->query_skill\("force"\) \/ 3/.test(healCmd) && /recover_points \*= 3/.test(healCmd) && /me->add\("neili", -50\)/.test(healCmd) && /query_skill\(force, 1\) < 20/.test(healCmd) && /query\("neili"\) < 50/.test(healCmd) && /query\("eff_qi"\) < \(int\)me->query\("max_qi"\) \/ 5/.test(healCmd));
  check('wiki: halting heal costs another 100 neili', /int halt_healing[\s\S]{0,400}query\("neili"\) > 100[\s\S]{0,80}add\("neili", -100\)/.test(healCmd));
  check('wiki: exert recover costs gap*100/force with a 20 minimum and 0.8 breakup factor', /q \* 100 \/ me->query_skill\("force"\)/.test(recCmd) && /q \/ 5 - q \* me->query_skill\("force"\)\/20000/.test(recCmd) && /if \(n < 20\)\s*\n\s*n = 20/.test(recCmd) && /n = n \* 8 \/ 10/.test(recCmd) && /receive_heal\("qi", q\)/.test(recCmd));
  check('wiki: exert regenerate costs gap*60/force with a 20 minimum and 0.7 breakup factor', /neili_cost = heal \* 60 \/ lvl/.test(regenCmd) && /if \(neili_cost < 20\) neili_cost = 20/.test(regenCmd) && /neili_cost = neili_cost \* 7 \/ 10/.test(regenCmd) && /receive_heal\("jing", heal\)/.test(regenCmd));
  check('wiki: jingli and neili regen use query_skill force while qi regen uses max_neili', /my\["jingli"\] \+= my\["con"\] \+ \(int\)me->query_skill\("force"\) \/ 6/.test(damage) && /my\["neili"\] \+= my\["con"\] \* 2 \+ \(int\)me->query_skill\("force"\) \/ 3/.test(damage) && /my\["qi"\] \+= \(my\["con"\] \* 2 \+ my\["max_neili"\] \/ 20\) \/ scale/.test(damage));
  check('wiki: recover and regenerate require a 10-point gap and 20 neili', /if \(q < 10\)/.test(recCmd) && /if \(heal < 10\)/.test(regenCmd) && /query\("neili"\) < 20/.test(recCmd));
  check('wiki: curing raises eff_qi while healing raises current qi', /int receive_curing[\s\S]{0,500}set\(\s*"eff_" \+ type, val \+ heal\)/.test(damage) && /int receive_heal[\s\S]{0,400}set\(type, val\)/.test(damage));
  for (const width of [390, 1280]) {
    const ctx = await browser.newContext({viewport:{width,height:844},serviceWorkers:'block'});
    const page = await ctx.newPage(), errors = [];
    page.on('pageerror', e => errors.push(String(e)));
    try {
      await page.goto(base + 'wiki/?g=zjmud#/heal');
      await page.waitForSelector('main h2');
      const text = await page.locator('main').innerText();
      check('wiki: heal page uses recovery rounds rather than seconds at ' + width, /每轮回多少/.test(text) && /每轮回复/.test(text) && /9～11 秒/.test(text) && /每轮只 \+1/.test(text) && /每轮掉/.test(text) && /不是每秒结算/.test(text) && !/每秒回|每秒掉|每秒只|每秒扣|每秒一次/.test(text));
      check('wiki: heal page explains hunger counts and one-off damage at ' + width, /条件更新次数/.test(text) && /第 4 次开始提示/.test(text) && /第 7 次提示/.test(text) && /第 13 次/.test(text) && /大约两分钟/.test(text) && /重新计数/.test(text) && /隔一阵掉一次/.test(text) && !/13 秒/.test(text));
      check('wiki: heal page retains water and food gates with capacities at ' + width, /水见底/.test(text) && /食物见底/.test(text) && /臂力×10 \+ 100/.test(text) && /根骨×2/.test(text));
      check('wiki: heal page says chat rooms pause recovery at ' + width, /聊天室（含拱猪房）会暂停整段恢复/.test(text) && /食物和水也不掉/.test(text) && /饥饿也不会继续扣血/.test(text) && /doing/.test(text) && /饥饿判定不受这个影响/.test(text));
      check('wiki: heal page keeps the minor and auto-eat rules at ' + width, /没满 16 岁/.test(text) && /第 2 次起/.test(text) && /天降烤鸭/.test(text));
      check('wiki: heal page names combined force and gives root equivalence at ' + width, /内功等级（基本＋激发）÷6/.test(text) && /内功等级（基本＋激发）÷3/.test(text) && /回气相当于 \+40 点内力上限/.test(text) && /回精相当于 \+10 点精力上限/.test(text));
      check('wiki: heal page sends neili-limit questions to the train page at ' + width, /打坐涨内力上限是另一套规则/.test(text) && /见 修炼/.test(text) && await page.evaluate(() => !!document.querySelector('main a[href="#/train"]')));
      check('wiki: heal page explains exert heal rounds and requirements at ' + width, /运功疗伤/.test(text) && /修的是气血上限/.test(text) && /10 \+ 内功等级÷3/.test(text) && /扣 50 点内力/.test(text) && /不低于上限的 1\/5/.test(text) && /再扣 100 点内力/.test(text));
      check('wiki: heal page states recover and regenerate formulas at ' + width, /缺口×100÷内功等级/.test(text) && /缺口÷5 − 缺口×内功等级÷20000/.test(text) && /最低 20/.test(text) && /×0\.8/.test(text) && /缺口×60÷内功等级/.test(text) && /×0\.7/.test(text));
      check('wiki: heal page says recover works in combat but heal does not at ' + width, /战斗中不能疗伤/.test(text) && /忙 2 秒/.test(text) && /基本内功＋已激发内功之和/.test(text) && /不是只看激发的那门/.test(text));
      check('wiki: heal page states round count, gap and low-neili limits at ' + width, /缺口 ÷（10＋内功等级÷3）/.test(text) && /每轮 50 点内力/.test(text) && /不够就扣光/.test(text) && /只能给自己用/.test(text) && /缺口不到 10 点/.test(text) && /气力充沛/.test(text) && /精气旺盛/.test(text) && /内力少于 20 点直接失败/.test(text));
      check('wiki: heal page stays within viewport at ' + width, await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1));
      check('wiki: heal page has no page errors at ' + width, !errors.length, errors);
    } finally {await ctx.close();}
  }
}
