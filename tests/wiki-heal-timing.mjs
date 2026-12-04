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
      check('wiki: heal page keeps the minor and auto-eat rules at ' + width, /没满 16 岁/.test(text) && /第 2 次起/.test(text) && /天降烤鸭/.test(text));
      check('wiki: heal page stays within viewport at ' + width, await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1));
      check('wiki: heal page has no page errors at ' + width, !errors.length, errors);
    } finally {await ctx.close();}
  }
}
