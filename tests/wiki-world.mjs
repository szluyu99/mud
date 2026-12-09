// 世界奇遇、刷新节奏、秘籍门槛、掉落条件和师门流程：都来自源码，不依赖实机。
export async function wikiWorldChecks(browser, base, check) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block' });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const open = async (hash, heading) => {
    await page.goto(base + 'wiki/?g=zjmud' + hash, { waitUntil: 'domcontentloaded' });
    await page.waitForFunction((h) => (document.querySelector('main h2')?.textContent || '').includes(h), heading, { timeout: 15000 });
    return page.locator('main').innerText();
  };
  const noOverflow = () => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth <= 1);
  try {
    const myth = await open('#/myth', '奇遇与传说');
    check('wiki: myth page lists all five timed events', /定时奇遇（5 处）/.test(myth) && /峨嵋金顶/.test(myth) && /长白山天池/.test(myth) && /无量山玉壁/.test(myth) && /钱塘江潮信/.test(myth), myth.slice(0, 260));
    check('wiki: myth page lists the 23 stories and their gifts', /神话传说（23 段）/.test(myth) && /九阳真经/.test(myth) && /穹外飞星/.test(myth) && /玄铁令/.test(myth), myth.slice(0, 360));
    check('wiki: myth page explains the challenge and thief schedules', /整点挑战者/.test(myth) && /每天 8:00–23:59/.test(myth) && /飞贼/.test(myth) && /95%/.test(myth), myth.slice(-500));
    check('wiki: money gifts are text, not broken item paths', !/\/clone\/money\/?(\s|$)/.test(myth) && /铜板/.test(myth) && /银票/.test(myth), myth.slice(0, 360));
    check('wiki: myth page has no errors or phone overflow', errors.length === 0 && await noOverflow(), errors);

    const refresh = await open('#/refresh', '刷新与产出');
    check('wiki: refresh page shows the configured reset interval', /time to reset: 1800/.test(refresh) && /约 30 分钟/.test(refresh), refresh.slice(0, 240));
    check('wiki: refresh page lists fixed spawns, random lists and fishing spots', /固定刷新点/.test(refresh) && /随机刷新名单/.test(refresh) && /钓鱼点/.test(refresh) && /生活技能 · 钓鱼/.test(refresh), refresh.slice(0, 300));
    check('wiki: refresh page has no errors or phone overflow', errors.length === 0 && await noOverflow(), errors);

    const book = await open('#/item/' + encodeURIComponent('/clone/book/yijinjing'), '易筋经');
    check('wiki: book page shows study cost, difficulty and prerequisite skills', /每行精神/.test(book) && /难度/.test(book) && /先会/.test(book) && /梵文 ≥ 200/.test(book) && /函数判定/.test(book), book.slice(0, 500));

    const npc = await open('#/npc/' + encodeURIComponent('/d/huashan/npc/lin-pingzhi'), '林平之');
    check('wiki: drop conditions distinguish player-only and probability drops', /最后一击来自玩家才掉/.test(npc), npc.slice(-260));

    const skill = await open('#/skill/bluesea-force', '南海玄功');
    check('wiki: alternative action tables (actionf/actionw) are parsed', /招式数值（静态 action 表）/.test(skill) && /你跨出一步，一指缓缓戳向对手的要害/.test(skill), skill.slice(0, 300));

    const shimen = await open('#/shimen', '师门任务');
    check('wiki: quest walkthrough explains checking, handing in and the head/corpse', /输入不带参数的/.test(shimen) && /人头／尸体/.test(shimen), shimen.slice(0, 300));
    check('wiki: quest page explains helping a same-family player with assist',
      /同门帮忙：assist/.test(shimen) && /right <你的 id>/.test(shimen) && /最多 12 人/.test(shimen) && /assist cancel/.test(shimen) && /减半/.test(shimen) && !/只拿一半/.test(shimen), shimen.slice(-1400));

    const quest = await open('#/quest', '任务');
    check('wiki: quest page lists the seven random quest daemons',
      /随机任务：七类守护进程任务/.test(quest) && /寻找物品/.test(quest) && /送货/.test(quest) && /探索寻宝/.test(quest) && /追杀/.test(quest) && /调解纠纷/.test(quest) && /飞贼／反贼/.test(quest) && /供货/.test(quest), quest.slice(0, 700));
    check('wiki: random quest table shows lifetimes, limits, gates and rewards',
      /30 分钟/.test(quest) && /50 分钟/.test(quest) && /15 分钟/.test(quest) && /同时最多 10 个/.test(quest) && /同时最多 20 个/.test(quest) &&
      /江湖阅历 ≥1000/.test(quest) && /江湖阅历 ≥2000/.test(quest) && /江湖威望 ≥5000/.test(quest) && /200–599/.test(quest) && /侠义 \+100–199/.test(quest), quest.slice(0, 1800));
    check('wiki: random quests explain the rumor workflow and shortcuts',
      /about rumor/.test(quest) && /20%/.test(quest) && /15–50 分钟/.test(quest) && /special_skill\/trick/.test(quest) && /10% 概率跳出一个杀手/.test(quest), quest.slice(-1400));
    check('wiki: quest page has no errors or phone overflow', errors.length === 0 && await noOverflow(), errors);

    const stats = await open('#/stats', '统计');
    check('wiki: perform thresholds and recruit parsing now have no static gaps', /绝招：门槛／内力记录[\s\S]{0,80}100%/.test(stats) && /师父：拜师解析记录[\s\S]{0,80}100%/.test(stats), stats.slice(0, 900));
    check('wiki: world pages stay within the phone viewport', await noOverflow());
  } finally { await ctx.close(); }
}
