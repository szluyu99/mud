import fs from 'node:fs';

export async function wikiPerChecks(browser, base, check) {
  const read = file => fs.readFileSync(new URL('../games/zjmud/mudlib/' + file, import.meta.url), 'utf8');
  const attr = read('feature/attribute.c');
  const reg = read('d/register/yanluodian.c');
  const zhi = read('clone/vip/yanzhi.c');
  const hui = read('clone/vip/yanzhi2.c');
  const lv = read('kungfu/class/gumu/longnv.c');
  check('wiki: appearance is rolled 10 + random(21) at creation',
    /my\["per"\] = 10 \+ random\(21\);/.test(reg) && /my\["kar"\] = 10 \+ random\(21\);/.test(reg));
  check('wiki: age decay only removes points, with no youth bonus',
    /if \(age > 70\) per -= 6; else[\s\S]{0,260}if \(age > 30\) per -= 2;/.test(attr) && !/per \+=/.test(attr.replace(/per \+= ac \/ \d+/, '')));
  check('wiki: youth special skill skips the decay and art-cognize only applies from level 100',
    /if \(query\("special_skill\/youth"\)\)\s*\n\s*return per;/.test(attr) &&
    /if \(ac < 100\)[\s\S]{0,400}per \+= ac \/ 20\s*;/.test(attr));
  check('wiki: rouge adds 1-3 capped at 30 and refuses above 29',
    /query\("per"\)>29\) return/.test(zhi) && /add\("per",1\+random\(3\)\)/.test(zhi) && /me->set\("per",30\);/.test(zhi));
  check('wiki: disfigure pill removes 1-3 floored at 10 and refuses below 11',
    /query\("per"\)<11\) return/.test(hui) && /add\("per",-1-random\(3\)\)/.test(hui) && /me->set\("per",10\);/.test(hui));
  check('wiki: xiaolongnv recruits only raw appearance 20 or more',
    /void attempt_apprentice\(object ob\)[\s\S]{0,200}query\("per"\) < 20\)/.test(lv) && /permit_recruit\(ob\)/.test(lv));
  for (const width of [390, 1280]) {
    const ctx = await browser.newContext({viewport: {width, height: 844}, serviceWorkers: 'block'});
    const page = await ctx.newPage(), errors = [];
    page.on('pageerror', e => errors.push(String(e)));
    try {
      await page.goto(base + 'wiki/?g=zjmud#/attr');
      await page.waitForSelector('main h2');
      const text = await page.locator('main').innerText();
      check('wiki: attr page gives the birth appearance range at ' + width,
        /出生时 10–30 随机/.test(text) && /管理员用 score 能看到隐藏属性行/.test(text) && /容貌\(显示值\/存档值\)/.test(text));
      check('wiki: attr page gives the full age decay table at ' + width,
        /31–40 岁\s*−2/.test(text) && /41–50 岁\s*−3/.test(text) && /51–60 岁\s*−4/.test(text) &&
        /61–70 岁\s*−5/.test(text) && /71 岁以上\s*−6/.test(text) && /30 岁以前显示值就等于存档值/.test(text));
      check('wiki: attr page drops the false youth bonus at ' + width,
        /没有年轻加成/.test(text) && !/年轻时有加成/.test(text));
      check('wiki: attr page documents rouge and disfigure pill at ' + width,
        /胭脂/.test(text) && /毁容丹/.test(text) && /\+1–3/.test(text) && /−1–3/.test(text) &&
        /100 元宝/.test(text) && /最多到 30/.test(text) && /最低 10/.test(text));
      check('wiki: attr page separates raw appearance from display value at ' + width,
        /小龙女收徒要求存档容貌 ≥ 20/.test(text) && /special_skill\/youth/.test(text) && /look/.test(text));
      check('wiki: attr appearance section stays within viewport at ' + width, await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1));
      check('wiki: attr appearance section has no page errors at ' + width, !errors.length, errors);
    } finally { await ctx.close(); }
  }
}
