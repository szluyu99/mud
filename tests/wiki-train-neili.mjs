import fs from 'node:fs';

export async function wikiTrainNeiliChecks(browser, base, check) {
  const read = file => fs.readFileSync(new URL('../games/zjmud/mudlib/' + file, import.meta.url), 'utf8');
  const exer = read('cmds/skill/exercise.c');
  const user = read('clone/user/user.c');
  check('wiki: neili limit only rises once current neili reaches twice the cap', /\(int\)me->query\("neili"\) < \(int\)me->query\("max_neili"\) \* 2\)\s*\n\s*return 0;[\s\S]{0,400}max_neili"\) >= me->query_neili_limit\(\)/.test(exer));
  check('wiki: hitting the neili limit reports a bottleneck and resets current neili', /瓶颈[\s\S]{0,120}set\("neili", \(int\)me->query\("max_neili"\)\)/.test(exer));
  check('wiki: a limit increase resets current neili instead of banking it', /add\("max_neili", 1\);\s*\n\s*me->set\("neili", \(int\)me->query\("max_neili"\)\)/.test(exer));
  check('wiki: halting early clamps current neili at twice the cap', /if \(\(int\)me->query\("neili"\) > \(int\)me->query\("max_neili"\) \* 2\)\s*\n\s*me->set\("neili"/.test(exer));
  check('wiki: linji-zhuang has exact 100\/500 and 300\/1000 milestones', /linji-zhuang",1\) == 100 &&\(int\)me->query\("max_neili"\) == 500\)[\s\S]{0,140}add\("max_neili", 100\)/.test(exer) && /linji-zhuang",1\) == 300 &&\(int\)me->query\("max_neili"\) == 1000\)[\s\S]{0,140}add\("max_neili", 200\)/.test(exer));
  check('wiki: neili limit comes from force level and force-type skills', /base_lvl = \(\(int\) skills\["force"\]\) \/ 2/.test(user) && /tmp = \(base_lvl \+ lvl\) \* 10/.test(user));
  check('wiki: neili limit has breakup, mystery and bonze bonuses', /query\("breakup"\)[\s\S]{0,60}neili_limit \+= neili_limit \* 3 \/ 10/.test(user) && /special_skill\/mystery"\)\)[\s\S]{0,60}query\("con"\) \* 15/.test(user) && /fam == "血刀门"\)\)[\s\S]{0,60}neili_limit \+= 500/.test(user));
  for (const width of [390, 1280]) {
    const ctx = await browser.newContext({viewport:{width,height:844},serviceWorkers:'block'});
    const page = await ctx.newPage(), errors = [];
    page.on('pageerror', e => errors.push(String(e)));
    try {
      await page.goto(base + 'wiki/?g=zjmud#/train');
      await page.waitForSelector('main h2');
      const text = await page.locator('main').innerText();
      check('wiki: train page explains the two-times-cap gate at ' + width, /内力上限/.test(text) && /2 倍/.test(text) && /只涨当前内力，不会加上限/.test(text) && /打坐半天上限不涨/.test(text) && !/到顶了再怎么打坐也不涨/.test(text));
      check('wiki: train page explains the limit check and reset at ' + width, /query_neili_limit\(\)/.test(text) && /提示瓶颈/.test(text) && /上限 \+1/.test(text) && /清零回上限/.test(text) && /攒不下来/.test(text));
      check('wiki: train page explains halting before the last round at ' + width, /halt/.test(text) && /2×上限/.test(text) && /把最后一轮练完/.test(text));
      check('wiki: train page states the limit formula and bonuses at ' + width, /force 等级÷2/.test(text) && /× 10/.test(text) && /\+\+?30%/.test(text) && /根骨×15/.test(text) && /\+500/.test(text));
      check('wiki: train page keeps the linji-zhuang exact milestones at ' + width, /临济十二庄有 2 个特例/.test(text) && /练到 100 级/.test(text) && /正好/.test(text) && /上限 \+100/.test(text) && /练到 300 级/.test(text) && /上限 \+200/.test(text));
      check('wiki: train page keeps the default cost rule at ' + width, /内力上限÷3/.test(text) && /不超过当前气血的一半/.test(text) && /不少于 10 点/.test(text));
      check('wiki: train page stays within viewport at ' + width, await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1));
      check('wiki: train page has no page errors at ' + width, !errors.length, errors);
    } finally {await ctx.close();}
  }
}
