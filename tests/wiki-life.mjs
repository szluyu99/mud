// 生活技能、商店物价和战斗状态：全部按源码里的消耗、定价与耐久规则整理。
export async function wikiLifeChecks(browser, base, check) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block' });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const open = async (hash, heading) => {
    await page.goto(base + 'wiki/?g=zjmud' + hash, { waitUntil: 'domcontentloaded' });
    await page.waitForFunction((h) => (document.querySelector('main h2')?.textContent || '').includes(h), heading, { timeout: 20000 });
    await page.waitForTimeout(500);
    return page.locator('main').innerText();
  };
  const noOverflow = () => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth <= 1);
  try {
    const life = await open('#/life', '生活技能');
    check('wiki: life page lists the twelve dishes and cooking gates',
      /会做 12 道菜/.test(life) && /香酥花生/.test(life) && /宫宝鸡丁/.test(life) && /技能要 ≥50 级/.test(life) && /1 份菜料/.test(life), life.slice(0, 420));
    check('wiki: cooking job and teacher costs come from the source',
      /2000 文/.test(life) && /40 点学艺标记/.test(life) && /经验 1000–2500000/.test(life) && /2–7 个铜板/.test(life), life.slice(0, 900));
    check('wiki: herb section lists the vendor herbs and the special haitang',
      /全库有 50 种药材/.test(life) && /药铺：/.test(life) && /七心海棠/.test(life) && /浇 30 次培植/.test(life) && !/\n蜡烛\t/.test(life), life.slice(900, 2200));
    check('wiki: alchemy line explains gathering gates, cost and hazards',
      /1,000,000/.test(life) && /cai yao/.test(life) && /连采 10 轮/.test(life) && /20–30 经验/.test(life) && /毒蛇/.test(life) && /浪中/.test(life) && /30 秒后才重新长药/.test(life) && /约 18%/.test(life), life.slice(900, 3200));
    check('wiki: alchemy line explains failure, rare pills and the 100-run quest',
      /1\/3 失败/.test(life) && /1\/100 出珍品/.test(life) && /约 1\/150/.test(life) && /40–59 经验/.test(life) && /累计 100 次/.test(life) && /朱雀神农丹/.test(life) && /碧泉丹/.test(life) && /针灸术/.test(life), life.slice(2000, 4600));
    check('wiki: fishing section explains gear, float timing, exp range and cooking',
      /钓鱼：钓点、浮标和烤鱼/.test(life) && /7 个钓点/.test(life) && /4 种鱼/.test(life) && /2,000 文/.test(life) && /7 文\/份/.test(life) && /10 次火/.test(life) &&
      /2\/3 概率自动帮你拉杆/.test(life) && /30,000–100,000/.test(life) && /5–14 经验和 1–3 潜能/.test(life) && /4 口、每口 30 点食物/.test(life) && /60–119 秒后死掉/.test(life), life.slice(-2800));
    check('wiki: repair section explains durability and the price formula',
      /random\(stable\)/.test(life) && /耐久到 0 时装备/.test(life) && /80,000 文/.test(life) && /冯铁匠/.test(life) && /repairv/.test(life), life.slice(-1400));
    check('wiki: life page has no errors or phone overflow', errors.length === 0 && await noOverflow(), errors);

    const eco = await open('#/economy', '商店与物价');
    check('wiki: economy page explains template and stock pricing',
      /\d+ 个商人共卖 \d+ 种东西/.test(eco) && /×1\.2/.test(eco) && /不限量/.test(eco), eco.slice(0, 420));
    check('wiki: economy page says shops do not restock or buy back',
      /没有定时补货/.test(eco) && /清仓而不是进货/.test(eco) && /不收玩家卖回去/.test(eco.replace(/<[^>]+>/g, '')) && /黑市寄售/.test(eco), eco.slice(400, 1200));
    check('wiki: economy page links durability to the repair cost',
      /80,000 文/.test(eco) && /生活技能 · 修理/.test(eco), eco.slice(-700));
    check('wiki: economy page has no errors or phone overflow', errors.length === 0 && await noOverflow(), errors);

    const herbItem = await open('#/item/' + encodeURIComponent('/clone/herb/chaihu'), '柴胡');
    check('wiki: herb item pages point at the life and recipe pages', /药材：拿去/.test(herbItem) && /#\/make/.test(await page.content()) && /#\/life/.test(await page.content()), herbItem.slice(0, 220));
    const caoyao = await open('#/item/' + encodeURIComponent('/d/beijing/npc/dan/caoyao'), '不知名草药');
    check('wiki: the quest herb points at the alchemy line', /炼丹线/.test(caoyao) && /#\/life/.test(await page.content()), caoyao.slice(0, 260));
    const yaochun = await open('#/npc/' + encodeURIComponent('/d/beijing/npc/liandan_yaochun'), '姚春');
    check('wiki: Yao Chun page links the alchemy line', /炼丹线/.test(yaochun) && /#\/life/.test(await page.content()), yaochun.slice(0, 300));
    await page.goto(base + 'wiki/?g=zjmud#/shops', { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => (document.querySelector('main')?.innerText || '').includes('商店与物价：定价'), null, { timeout: 20000 });
    const shops = await page.locator('main').innerText();
    check('wiki: shops page links the pricing and restock rules', /商店与物价：定价/.test(shops) && /#\/economy/.test(await page.content()), shops.slice(0, 220));

    const fight = await open('#/fight', '打斗规则');
    check('wiki: fight page explains qi/jing, wounds, poison, ammo and combos',
      /气血、精神与创伤/.test(fight) && /eff_qi/.test(fight) && /创伤/.test(fight) && /毒性的 level 和内功等级/.test(fight) && /暗器/.test(fight) && /action_flag/.test(fight) && /#\/heal/.test(await page.content()), fight.slice(0, 1200));
    check('wiki: fight page explains fight/hit/kill, touxi and ansuan',
      /怎么开打：切磋、真打、偷袭、暗算/.test(fight) && /touxi/.test(fight) && /ansuan/.test(fight) && /qiecuo/.test(fight) &&
      /≥18 岁、经验 ≥200,000/.test(fight) && /臂力 ×4 打一下/.test(fight) && /连打 3 下/.test(fight) &&
      /精神 ≥100/.test(fight) && /耗 50 精神/.test(fight) && /忙 2–5 秒/.test(fight) && /对方经验 ÷ 2/.test(fight) && /对方经验 ÷ 5/.test(fight), fight.slice(0, 1800));
    check('wiki: fight page has no errors or phone overflow', errors.length === 0 && await noOverflow(), errors);

    const heal = await open('#/heal', '恢复与吃喝');
    check('wiki: heal page lists consumable effects with cooldowns',
      /丹药与药：吃下去到底回多少/.test(heal) && /回气血／治气血创伤/.test(heal) && /回精神／治精神创伤/.test(heal) && /回内力／精力/.test(heal) &&
      /碧泉丹/.test(heal) && /精力 \+1,000/.test(heal) && /大还丹/.test(heal) && /回气血 \+350/.test(heal) &&
      /金创药/.test(heal) && /治气血创伤 \+250/.test(heal) && /秒冷却/.test(heal), heal.slice(-2400));
    check('wiki: heal page has no errors or phone overflow', errors.length === 0 && await noOverflow(), errors);
  } finally { await ctx.close(); }
}
