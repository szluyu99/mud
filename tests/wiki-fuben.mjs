import fs from 'node:fs';

export async function wikiFubenChecks(browser, base, check) {
  const read = file => fs.readFileSync(new URL('../games/zjmud/mudlib/' + file, import.meta.url), 'utf8');
  const {npcs: ALL_NPC} = await (await fetch(base + 'wiki/zjmud.npcs.json')).json();
  const {fams: ALL_FAM, scenes: ALL_SCENES} = await (await fetch(base + 'wiki/zjmud.json')).json();
  const {skills: ALL_SKILLS} = await (await fetch(base + 'wiki/zjmud.skills.json')).json();
  const evilN = Object.values(ALL_NPC).filter((n) => n.shen < 0).length;
  const goodN = Object.values(ALL_NPC).filter((n) => n.shen > 0).length;
  const fdb = read('adm/daemons/fubend.c');
  const cmd = read('cmds/usr/fuben.c');
  const shizhe = read('adm/npc/shizhe.c');
  const feizei = read('clone/npc/feizei.c');
  const map = read('d/fuben/obj/heifeng1.c');
  const roombao = read('d/fuben/obj/roombao.h');
  const ling = read('clone/vip/ling_wolong.c');
  const qianchi = read('d/huashan/qianchi.c');
  const beidajie = read('d/lingzhou/beidajie.c');
  const lunjian = read('d/lunjian/enter.c');
  const canglong1 = read('d/fuben/obj/canglong1.c');
  const oldHeifeng = read('clone/baotu/heifeng1.c');
  const oldWolong = read('clone/baotu/wolong.c');
  const oldLing = read('clone/shizhe/ling_wolong.c');

  check('wiki: the fuben table has heifeng at 30 minutes and 5 players, wolong at 1',
    /"heifeng"\s*:\s*\(\s*\[\s*"name"\s*:\s*"黑风寨"[\s\S]{0,100}?"time"\s*:\s*1800[\s\S]{0,60}?"team"\s*:\s*5/.test(fdb) &&
    /"wolong"\s*:\s*\(\s*\[\s*"name"\s*:\s*"卧龙堡"[\s\S]{0,100}?"time"\s*:\s*1800[\s\S]{0,60}?"team"\s*:\s*1/.test(fdb));
  check('wiki: a fuben closes itself after its configured time',
    /set_heart_beat\(30\)/.test(fdb) && /\(time\(\)-time\)>=fuben_list\[name\]\["time"\]/.test(fdb));
  check('wiki: only the map owner may open the fuben',
    /info\["owner"\]!=me->query\("id"\)/.test(cmd) && /fb\["owner"\] = me->query\("id"\)/.test(fdb));
  check('wiki: treasure map comes from the eastern envoy weekly with vip, birthday and weight gates',
    /"藏宝图"\s*:\s*\(:\s*ask_baotu\s*:\)/.test(shizhe) &&
    /query\("zjvip\/times"\) < 10\*24\*3600/.test(shizhe) &&
    /\(time\(\)-me->query\("birthday"\)\) < 7\*86400/.test(shizhe) &&
    /query_encumbrance\(\)\*100 \/ me->query_max_encumbrance\(\)\)>90/.test(shizhe) &&
    /localtime\(nowfix\)\[7\]==localtime\(lastfix\)\[7\]/.test(shizhe));
  check('wiki: a bandit drops a treasure map 95 percent of the time',
    /random\(100\) < 95/.test(feizei));
  check('wiki: using the map in the wrong room keeps the map and only opens the fuben in the right room',
    /base_name\(environment\(me\)\)!=query\("where"\)/.test(map) && /毫无收获/.test(map) &&
    /FUBEN_D->create_fuben\(me, query\("fuben_type"\)\)/.test(map) && /destruct\(this_object\(\)\);/.test(map));
  check('wiki: the map lands on an outdoor, fightable room with exits in one of five regions',
    /"衡山"\s*:\s*"\/d\/hengshan\/"/.test(roombao) && /"雪山"\s*:\s*"\/d\/xueshan\/"/.test(roombao) &&
    /!room->query\("outdoors"\)/.test(roombao) && /room->query\("no_fight"\)/.test(roombao) &&
    /!sizeof\(exit\)/.test(roombao) && /set\("where", base_name\(room\)\)/.test(roombao));
  check('wiki: the wolong token is sold and opens at beijing road1',
    /set\("where", "\/d\/beijing\/road1"\)/.test(ling) && /set\("yuanbao"\s*,\s*\d+\)/.test(ling));
  check('wiki: team entry checks size, leader, ip, presence, killer flag and exp gap',
    /sizeof\(team\)>info\["team"\]/.test(cmd) && /sizeof\(team\) > 5/.test(cmd) &&
    /team\[0\] != me/.test(cmd) && /check_ip\(team\)/.test(cmd) &&
    /present\(team\[i\], env\)/.test(cmd) && /query_condition\("killer"\)/.test(cmd) &&
    /min \/ \(max \/ 100\) < 50\|\|\(max-min\)>2000000/.test(cmd));

  const lingPrice = await (async () => {
    const m = /set\("yuanbao"\s*,\s*(\d+)\)/.exec(ling);
    return m ? Number(m[1]) : 0;
  })();
  check('wiki: the wolong token price in source is 100', lingPrice === 100);
  check('wiki: qianchipu and xixia have fixed room exits into them',
    /"north"\s*:\s*"\/d\/fuben\/qianchipu\/qianchipu"/.test(qianchi) &&
    /"west"\s*:\s*"\/d\/fuben\/xixia\/jiaochang"/.test(beidajie) &&
    /"south"\s*:\s*OUTROOM/.test(lunjian) && /#define OUTROOM "\/d\/fuben\/qianchipu\/qianchipu"/.test(lunjian));
  check('wiki: fuben bosses roll their experience in source',
    /set\("combat_exp",\s*1000000\s*\+\s*random\(3000000\)\)/.test(read('d/fuben/wolong/npc/zjiaotou.c')) &&
    /set\("combat_exp",\s*1000000\s*\+\s*random\(3000000\)\)/.test(read('d/fuben/npc/hanfeitou.c')));
  check('wiki: some npcs also roll their qi and neili in source',
    /set\("max_qi",\s*800\s*\+\s*random\(800\)\)/.test(read('d/shenlong/npc/old.c')) &&
    /set\("max_qi",\s*2500\s*\+\s*random\(1000\)\)/.test(read('d/tulong/tulong/npc/yuan.c')) &&
    /set\("max_neili",\s*1000\s*\+\s*random\(500\)\)/.test(read('d/tulong/tulong/npc/yuan.c')));
  check('wiki: npc jing comes from the game object and is sometimes rolled too',
    /set\("max_jing",\s*400\s*\+\s*random\(400\)\)/.test(read('d/shenlong/npc/old.c')) &&
    /set\("max_jing",\s*2500\+random\(1000\)\)/.test(read('d/tulong/tulong/npc/yuan.c')) &&
    /m\["jing"\] = ob->query\("max_jing"\)/.test(fs.readFileSync(new URL('../web/wiki/wikid.c', import.meta.url), 'utf8')));
  check('wiki: random age appears both before and after the base number',
    /set\("age", random\(10\) \+ 30\)/.test(read('d/city/npc/wujiang.c')) &&
    /set\("age", 20 \+ random\(20\)\)/.test(read('d/beijing/npc/lama.c')));
  check('wiki: some npcs roll their skill levels in source',
    /set_skill\("unarmed",\s*100\+random\(50\)\)/.test(read('d/tulong/tulong/npc/yuan.c')) &&
    /set_skill\("unarmed",\s*15\+random\(10\)\)/.test(read('d/wudang/npc/xiaocui.c')));
  check('wiki: the senior map points at a fuben type the server never registers',
    /set\("fuben_type",\s*"canglong"\)/.test(canglong1) && /void init\(\)[\s\S]{0,80}do_copy\(\)/.test(canglong1) &&
    !/"canglong"\s*:\s*\(\s*\[/.test(fdb) && /创建失败，无此副本/.test(fdb));
  check('wiki: legacy maps fix their room in the file and no current producer hands them out',
    /set\("where",\s*"\/d\/city\/jiaowai7"\)/.test(oldHeifeng) && /set\("where",\s*"\/d\/city\/jiaowai7"\)/.test(oldWolong) &&
    /d\/fuben\/obj\/heifeng1/.test(shizhe + feizei) && !/clone\/baotu/.test(shizhe + feizei));
  check('wiki: the old wolong token has no room or use effect, unlike the current one',
    !/fuben_type|set\("where"|do_effect/.test(oldLing) &&
    /set\("fuben_type",\s*"wolong"\)/.test(ling) && /int do_effect\(object me\)/.test(ling));
  check('wiki: item ids are dumped from the game object and kept for search',
    /void do_item\(string f\)[\s\S]{0,700}?m\["ids"\] = ob->parse_command_id_list\(\)/.test(fs.readFileSync(new URL('../web/wiki/wikid.c', import.meta.url), 'utf8')) &&
    /ids: Array\.isArray\(it\.ids\)/.test(fs.readFileSync(new URL('../web/wiki/gen.mjs', import.meta.url), 'utf8')));
  check('wiki: recognize_apprentice skill whitelist comes from the npc source',
    /export function learnSkills/.test(fs.readFileSync(new URL('../web/wiki/recruit.mjs', import.meta.url), 'utf8')) &&
    /learnSk: n\.lt \? learnSkills/.test(fs.readFileSync(new URL('../web/wiki/gen.mjs', import.meta.url), 'utf8')) &&
    /learnGate: n\.lt \? learnFamily/.test(fs.readFileSync(new URL('../web/wiki/gen.mjs', import.meta.url), 'utf8')) &&
    /export function learnFamily/.test(fs.readFileSync(new URL('../web/wiki/recruit.mjs', import.meta.url), 'utf8')));

  for (const width of [390, 1280]) {
    const ctx = await browser.newContext({viewport: {width, height: 844}, serviceWorkers: 'block'});
    const page = await ctx.newPage(), errors = [];
    page.on('pageerror', e => errors.push(String(e)));
    try {
      await page.goto(base + 'wiki/?g=zjmud#/fuben');
      await page.waitForSelector('main h2');
      const text = await page.locator('main').innerText();
      check('wiki: fuben page explains both entry items at ' + width,
        /藏宝图/.test(text) && /卧龙令/.test(text) && /东方使者/.test(text) &&
        /ask shizhe about 藏宝图/.test(text) && /每周只能领一次/.test(text) && /95%/.test(text) &&
        /100 元宝/.test(text) && /use cangbao tu/.test(text) && /use wolong ling/.test(text));
      check('wiki: fuben page explains where the map lands and the retry rule at ' + width,
        /衡山/.test(text) && /峨嵋/.test(text) && /黑木崖/.test(text) && /泰山/.test(text) && /雪山/.test(text) &&
        /看上去好像就在衡山的某间房附近/.test(text) && /毫无收获/.test(text) && /道具不消耗/.test(text) &&
        /只有开图的人能开/.test(text) && /30 分钟/.test(text));
      check('wiki: fuben page gives the team rules at ' + width,
        /最多 5 人/.test(text) && /最多 1 人/.test(text) && /队长/.test(text) && /同一 IP/.test(text) &&
        /杀人标记/.test(text) && /最低经验不能低于最高的一半/.test(text) && /2,000,000/.test(text));
      check('wiki: fuben page shows fixed room entrances for qianchipu and xixia at ' + width,
        /固定门/.test(text) && /千尺幢/.test(text) && /往北/.test(text) && /华山之巅/.test(text) && /往南/.test(text) &&
        /北大街/.test(text) && /往西/.test(text) && /qianchipu[\s\S]{0,160}固定门/.test(text));
      check('wiki: an unnamed region shows only the room name, not the raw directory key at ' + width,
        /华山之巅/.test(text) && !/lunjian·/.test(text));
      const bossExps = text.match(/\d{1,3}(?:,\d{3})+(?:–\d{1,3}(?:,\d{3})+)? 经验/g) || [];
      check('wiki: fuben page shows real boss experience instead of zero at ' + width,
        bossExps.length >= 2 && !/\b0 经验/.test(text));
      check('wiki: a boss whose experience is rolled on spawn shows the range, not one sample at ' + width,
        /1,000,000–3,999,999 经验/.test(text) && /每次生成随机/.test(text));
      const tableText = await page.locator('main table').first().innerText();
      check('wiki: fuben table names each instance in Chinese and keeps the raw key underneath at ' + width,
        /黑风寨/.test(tableText) && /卧龙堡/.test(tableText) && /千尺瀑/.test(tableText) && /西夏校场/.test(tableText) &&
        /heifeng/.test(tableText) && /qianchipu/.test(tableText) && /xixia/.test(tableText), tableText);
      check('wiki: a trial fuben without a static boss says so instead of claiming the data is missing at ' + width,
        /没有固定 boss/.test(tableText) && /试炼／挑战场/.test(tableText) && !/没写/.test(tableText), tableText);
      check('wiki: the fuben leader column says it is the highest sampled experience and may change at ' + width,
        /头目/.test(tableText) && /只列抓取时经验最高的一个/.test(text) && /谁最高每回可能不同/.test(text));
      check('wiki: the fuben table says the senior map cannot open its old instance at ' + width,
        /高级藏宝图：开不了/.test(tableText) && /无此副本/.test(tableText) && !/高级藏宝图：看图上的地点/.test(tableText), tableText);
      const canglongRow = await page.locator('main table tbody tr', {hasText: 'canglong'}).innerText();
      check('wiki: the single old fuben is marked as an old copy that cannot be entered at ' + width,
        /旧副本/.test(canglongRow) && /开不了/.test(canglongRow), canglongRow);
      check('wiki: fuben page no longer claims every entrance is upstairs at ' + width,
        !/入口在各自的上层地图里/.test(text));
      check('wiki: fuben page stays within viewport at ' + width, await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1));
      check('wiki: fuben page has no page errors at ' + width, !errors.length, errors);

      await page.goto(base + 'wiki/?g=zjmud#/item//d/fuben/obj/heifeng1');
      await page.waitForFunction(() => document.querySelector('main h2')?.textContent === '藏宝图', null, {timeout: 12000});
      const mapText = await page.locator('main').innerText();
      check('wiki: the treasure map item says how to use it at ' + width,
        /怎么用：开副本/.test(mapText) && /use cangbao tu/.test(mapText) && /地点是随机的/.test(mapText) &&
        /先 look/.test(mapText) && /道具不消耗/.test(mapText) && /只有你能开/.test(mapText) &&
        /副本入口、组队限制和关闭时间/.test(mapText));
      check('wiki: the treasure map item says where to get it at ' + width,
        /拿法/.test(mapText) && /东方使者/.test(mapText) && /每周一次/.test(mapText) &&
        /飞贼/.test(mapText) && /95%/.test(mapText));
      const dropSection = await page.locator('main h3', {hasText: '谁倒下会掉'}).first()
        .evaluate((el) => { let n = el.nextElementSibling, t = ''; while (n && n.tagName !== 'H3') { t += n.innerText || ''; n = n.nextElementSibling; } return t; })
        .catch(() => '');
      check('wiki: only a real death drop is listed for the map, not the envoy who gives it at ' + width,
        /飞贼/.test(dropSection) && !/东方使者/.test(dropSection), dropSection);
      check('wiki: the treasure map page resolves the envoy\'s room name at ' + width,
        /宝昌客栈/.test(mapText) && !/\/d\/city\/kedian/.test(mapText));
      check('wiki: the item header shows the name players type in game at ' + width,
        /游戏里叫[\s\S]{0,30}cangbao tu/.test(await page.locator('main h2 + div').innerText()));

      await page.goto(base + 'wiki/?g=zjmud#/search/' + encodeURIComponent('wolong ling'));
      await page.waitForSelector('main a.row');
      const aliasSearch = await page.locator('main').innerText();
      check('wiki: searching the in-game item name finds it and tells the two tokens apart at ' + width,
        /卧龙令/.test(aliasSearch) && /能开副本/.test(aliasSearch) && /开不了副本/.test(aliasSearch) &&
        await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth <= 1), aliasSearch.slice(0, 200));

      await page.goto(base + 'wiki/?g=zjmud#/npc//adm/npc/shizhe');
      await page.waitForSelector('main h2');
      const shizheText = await page.locator('main').innerText();
      check('wiki: a npc detail page shows the room name for where he stays at ' + width,
        /宝昌客栈/.test(shizheText) && !/\/d\/city\/kedian/.test(shizheText));

      await page.goto(base + 'wiki/?g=zjmud#/npc//d/fuben/wolong/npc/zjiaotou');
      await page.waitForSelector('main h2');
      const bossText = await page.locator('main').innerText();
      check('wiki: a random-experience boss page shows the source range and says it is per spawn at ' + width,
        /1,000,000–3,999,999/.test(bossText) && /每次生成随机/.test(bossText));

      await page.goto(base + 'wiki/?g=zjmud#/npc//d/tulong/tulong/npc/yuan');
      await page.waitForSelector('main h2');
      const yuanText = await page.locator('main').innerText();
      check('wiki: an npc with random qi and neili shows both ranges at ' + width,
        /2,500–3,499/.test(yuanText) && /1,000–1,499/.test(yuanText) &&
        (yuanText.match(/每次生成随机/g) || []).length >= 2, yuanText);
      check('wiki: an npc with random skill levels shows their ranges at ' + width,
        /100–149 级/.test(yuanText) && /带区间的武功等级/.test(yuanText) &&
        /按本次抓到的等级排/.test(yuanText), yuanText);

      await page.goto(base + 'wiki/?g=zjmud#/npc//d/shenlong/npc/old');
      await page.waitForSelector('main h2');
      const oldText = await page.locator('main').innerText();
      check('wiki: an npc detail page shows jing, with a range when it is rolled at ' + width,
        /400–799/.test(oldText) && /气血[\s\S]{0,30}800–1,599/.test(oldText), oldText);
      check('wiki: an evil npc shows its stance, not the raw shen_type as a 神 amount at ' + width,
        /立场[\s\S]{0,12}邪派/.test(oldText) && !/邪 1/.test(oldText), oldText);

      await page.goto(base + 'wiki/?g=zjmud#/npcs?f=evil');
      await page.waitForSelector('main a.row');
      const evilList = await page.locator('main').innerText();
      const evilOn = await page.locator('main .chips a.on').first().innerText();
      check('wiki: the npc list filters evil npcs by stance at ' + width,
        evilOn === '邪派' && /鹤笔翁/.test(evilList) && !/云游仙人/.test(evilList) &&
        await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth <= 1), evilList.slice(0, 200));
      await page.goto(base + 'wiki/?g=zjmud#/npcs?f=good');
      await page.waitForSelector('main a.row');
      const goodList = await page.locator('main').innerText();
      const goodOn = await page.locator('main .chips a.on').first().innerText();
      check('wiki: the npc list filters good npcs by stance at ' + width,
        goodOn === '正派' && /云游仙人/.test(goodList) && !/鹤笔翁/.test(goodList), goodList.slice(0, 200));
      check('wiki: the npc list intro admits some npcs have no fixed room at ' + width,
        /大多数 NPC 能查到固定位置/.test(evilList) && /「没有固定位置」看这些/.test(evilList) && !/都是站在固定房间里/.test(evilList), evilList.slice(0, 200));

      await page.goto(base + 'wiki/?g=zjmud#/npcs?f=teach');
      await page.waitForSelector('main a.row');
      const teachList = await page.locator('main').innerText();
      check('wiki: the 能拜师 list leaves out npcs whose source only refuses at ' + width,
        /筛出 162 个/.test(teachList) && /张三丰/.test(teachList) && !/向问天/.test(teachList), teachList.slice(0, 160));
      await page.goto(base + 'wiki/?g=zjmud#/learn');
      await page.waitForSelector('main h2');
      const learnOverview = await page.locator('main').innerText();
      const noCond = Object.values(ALL_NPC).filter((n) => n.teach && n.fam && !(n.rc && (n.rc.req || []).length)).length;
      check('wiki: the 收徒 overview includes families whose conditions were not parsed at ' + width,
        learnOverview.includes('162 位师父愿意收徒（其中 ' + noCond + ' 位源码里没解析到明确门槛）') && /关外胡家/.test(learnOverview), learnOverview.slice(0, 200));
      await page.goto(base + 'wiki/?g=zjmud#/npc//d/heimuya/npc/xiang');
      await page.waitForSelector('main h2');
      const xiangText = await page.locator('main').innerText();
      check('wiki: a npc who refuses apprentices says so instead of 可以拜师 at ' + width,
        /不收徒（源码里只写了拒绝）/.test(xiangText) && !/可以拜师/.test(xiangText), xiangText.slice(0, 200));
      await page.goto(base + 'wiki/?g=zjmud#/npc//kungfu/class/shaolin/cheng-guan');
      await page.waitForSelector('main h2');
      const chengText = await page.locator('main').innerText();
      check('wiki: a shaolin master gets his recruit conditions from the included header at ' + width,
        /须先拜入少林派/.test(chengText) && /身份必须是和尚/.test(chengText), chengText.slice(0, 300));
      await page.goto(base + 'wiki/?g=zjmud#/skill/yuenv-jian');
      await page.waitForSelector('main h2');
      const yuenvSkill = await page.locator('main').innerText();
      check('wiki: a skill only taught through recognize_apprentice lists that path at ' + width,
        /不拜师也能学/.test(yuenvSkill) && /越女/.test(yuenvSkill) && /270 级/.test(yuenvSkill) &&
        await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth <= 1), yuenvSkill.slice(0, 200));
      await page.goto(base + 'wiki/?g=zjmud#/npc//kungfu/class/shaolin/kong-jian');
      await page.waitForSelector('main h2');
      const kongjianText = await page.locator('main').innerText();
      check('wiki: an npc who refuses apprentices still shows which skill he will pass on at ' + width,
        /不收徒（源码里只写了拒绝）/.test(kongjianText) && /不拜师能学[\s\S]{0,20}金刚不坏体/.test(kongjianText), kongjianText.slice(0, 260));
      await page.goto(base + 'wiki/?g=zjmud#/skill/baisheng-daofa');
      await page.waitForFunction(() => document.querySelector('main h2')?.textContent === '百胜刀法', null, {timeout: 12000});
      const baisheng = await page.locator('main').innerText();
      check('wiki: a recognize-only teacher states his family gate at ' + width,
        /不拜师也能学/.test(baisheng) && /只传关外胡家/.test(baisheng) &&
        /没有常规拜师或秘籍记录/.test(baisheng) && /1 位不收徒的师父/.test(baisheng), baisheng.slice(0, 220));
      await page.goto(base + 'wiki/?g=zjmud#/learnskill/baisheng-daofa');
      await page.waitForFunction(() => /百胜刀法：谁教这门/.test(document.querySelector('main h2')?.textContent || ''), null, {timeout: 12000});
      const baishengTeach = await page.locator('main').innerText();
      check('wiki: the learn page separates recruiters from recognize-only teachers at ' + width,
        /资料里没有会这门功夫的师父/.test(baishengTeach) && /另有 1 位不收徒/.test(baishengTeach) &&
        /不拜师也能请教/.test(baishengTeach) && /胡逸之/.test(baishengTeach), baishengTeach.slice(0, 260));
      await page.goto(base + 'wiki/?g=zjmud#/skill/pixie-jian');
      await page.waitForFunction(() => /辟邪剑法/.test(document.querySelector('main h2')?.textContent || ''), null, {timeout: 12000});
      const pixieText = await page.locator('main').innerText();
      check('wiki: two skills that share a name point at each other instead of pretending to be one at ' + width,
        /同名的另一门武功/.test(pixieText) && /pixie-sword/.test(pixieText), pixieText.slice(0, 260));
      await page.goto(base + 'wiki/?g=zjmud#/skill/pixie-sword');
      await page.waitForFunction(() => /辟邪剑法/.test(document.querySelector('main h2')?.textContent || ''), null, {timeout: 12000});
      const pixieSwordPlan = await page.locator('main a.btn[href^="#/plan/"]').first().getAttribute('href');
      check('wiki: a skill with a same-name twin opens its own learning plan, not the twin at ' + width,
        !!pixieSwordPlan && pixieSwordPlan.includes('pixie-sword'), pixieSwordPlan);
      await page.goto(base + 'wiki/?g=zjmud#/plan/' + encodeURIComponent('辟邪剑法'));
      await page.waitForFunction(() => /任务规划/.test(document.querySelector('main')?.innerText || ''), null, {timeout: 12000});
      const pixiePlan = await page.locator('main').innerText();
      check('wiki: the learning plan for a shared skill name merges both implementations at ' + width,
        /2 门武功都叫「辟邪剑法」/.test(pixiePlan) && /岳不群/.test(pixiePlan) && /辟邪剑谱/.test(pixiePlan), pixiePlan.slice(0, 300));
      await page.goto(base + 'wiki/?g=zjmud#/skills');
      await page.waitForSelector('main a.row');
      const skillsText = await page.locator('main').innerText();
      check('wiki: the skills list marks recognize-only teaching instead of NPC use at ' + width,
        /不拜师可请教 1 位/.test(skillsText) && /不拜师可请教/.test(skillsText), skillsText.slice(0, 220));
      await page.goto(base + 'wiki/?g=zjmud#/skills?p=7');
      await page.waitForSelector('main a.row');
      const dupName = Object.entries(ALL_SKILLS).filter(([, s2]) => s2.name === '辟邪剑法').map(([k]) => k).sort();
      const dupRows = await page.evaluate(() => [...document.querySelectorAll('main a.row')].map((a) => a.innerText).filter((t) => t.includes('辟邪剑法')));
      check('wiki: same-name skills carry their id in the list so the rows can be told apart at ' + width,
        dupName.length > 1 && dupName.every((k) => dupRows.some((t) => t.includes(k))) && new Set(dupRows).size === dupRows.length, {dupName, dupRows});
      await page.goto(base + 'wiki/?g=zjmud#/npcs?p=8');
      await page.waitForSelector('main a.row');
      const renRows = await page.evaluate(() => [...document.querySelectorAll('main a.row')].map((a) => a.innerText).filter((t) => t.includes('任盈盈')));
      check('wiki: same-name npcs in one place carry their file path so the rows can be told apart at ' + width,
        renRows.length >= 2 && renRows.some((t) => /obj\/ren/.test(t)) && renRows.some((t) => /npc\/ren-yingying/.test(t)) && new Set(renRows).size === renRows.length, renRows);
      await page.goto(base + 'wiki/?g=zjmud#/region/beijing?p=3');
      await page.waitForSelector('main a.row');
      const linRows = await page.evaluate(() => [...document.querySelectorAll('main a.row')].map((a) => a.innerText).filter((t) => t.includes('城西后林')));
      check('wiki: same-name rooms in one region carry their file path so the rows can be told apart at ' + width,
        linRows.length >= 2 && new Set(linRows).size === linRows.length && linRows.filter((t) => /beijing\/liandan_lin\d/.test(t)).length >= 6, linRows);
      await page.goto(base + 'wiki/?g=zjmud#/npc/' + encodeURIComponent('/d/baituo/npc/smith'));
      await page.waitForFunction(() => /铁匠/.test(document.querySelector('main h2')?.textContent || ''), null, {timeout: 12000});
      const smithText = await page.locator('main').innerText();
      check('wiki: a dialogue table inherited from a template is shown on the npc page at ' + width,
        /工作/.test(smithText) && /修理/.test(smithText) && /你先把手头儿的事儿忙完再说吧/.test(smithText), smithText.slice(0, 260));
      await page.goto(base + 'wiki/?g=zjmud#/npc/' + encodeURIComponent('/d/mingjiao/npc/chengchaofeng'));
      await page.waitForFunction(() => /程嘲风/.test(document.querySelector('main h2')?.textContent || ''), null, {timeout: 12000});
      const typoText = await page.locator('main').innerText();
      check('wiki: an inquiry key typo is explained instead of pretending the npc answers at ' + width,
        /inqiry/.test(typoText) && /问了不会有反应/.test(typoText), typoText.slice(0, 300));
      await page.goto(base + 'wiki/?g=zjmud#/npc/' + encodeURIComponent('/d/city/npc/xiaoer'));
      await page.waitForFunction(() => /店小二/.test(document.querySelector('main h2')?.textContent || ''), null, {timeout: 12000});
      const dynText = await page.locator('main').innerText();
      check('wiki: an accept_ask npc says the answers are dynamic at ' + width,
        /accept_ask/.test(dynText) && /动态回答/.test(dynText), dynText.slice(0, 260));
      const qaN = Object.values(ALL_NPC).filter((n) => (n.qa || []).length).length;
      const dlgN = Object.values(ALL_NPC).filter((n) => n.dlg).length;
      await page.goto(base + 'wiki/?g=zjmud#/stats');
      await page.waitForFunction(() => /完整度/.test(document.querySelector('main')?.innerText || ''), null, {timeout: 12000});
      const statsText = await page.locator('main').innerText();
      check('wiki: dialogue coverage counts only npcs that actually have an ask entry at ' + width,
        statsText.includes(qaN.toLocaleString('zh-CN') + ' / ' + dlgN.toLocaleString('zh-CN')) && dlgN < Object.keys(ALL_NPC).length, {qaN, dlgN});
      await page.goto(base + 'wiki/?g=zjmud#/fam/' + encodeURIComponent('日月神教'));
      await page.waitForFunction(() => /日月神教/.test(document.querySelector('main h2')?.textContent || ''), null, {timeout: 12000});
      const sunText = await page.locator('main').innerText();
      check('wiki: a family whose elders refuse apprentices still shows its arts at ' + width,
        /门派武功/.test(sunText) && /蟾蜍步法/.test(sunText) && !/是不同的 create_family 名字/.test(sunText), sunText.slice(0, 220));
      const randFamHolder = Object.entries(ALL_NPC).find(([, n]) => n.rand && n.fam && ALL_FAM[n.fam.n]);
      if (randFamHolder) {
        const randNpc = randFamHolder[1];
        await page.goto(base + 'wiki/?g=zjmud#/fam/' + encodeURIComponent(randNpc.fam.n));
        await page.waitForFunction((nm) => new RegExp(nm).test(document.querySelector('main h2')?.textContent || ''), randNpc.fam.n, {timeout: 12000});
        const randFamText = await page.locator('main').innerText();
        check('wiki: a generated npc stays out of the family roster instead of showing up as generation zero at ' + width,
          !randFamText.includes(randNpc.name) && !/第 0 代/.test(randFamText), randFamText.slice(0, 300));
        await page.goto(base + 'wiki/?g=zjmud#/npc/' + encodeURIComponent(randFamHolder[0]));
        await page.waitForFunction((nm) => new RegExp(nm).test(document.querySelector('main h2')?.textContent || ''), randNpc.name, {timeout: 12000});
        const randNpcText = await page.locator('main').innerText();
        const randNpcFamLinks = await page.locator('main a[href^="#/fam/"]').count();
        check('wiki: a generated npc page does not link to a family roster it is not part of at ' + width,
          randNpcFamLinks === 0 && /（(?:生成人物|门派每次进游戏随机分)，不计入门派）/.test(randNpcText) && !/第 0 代/.test(randNpcText), randNpcText.slice(0, 300));
      }
      const randFamilyNpc = Object.entries(ALL_NPC).find(([, n]) => n.randFam && n.fam);
      if (randFamilyNpc) {
        await page.goto(base + 'wiki/?g=zjmud#/npc/' + encodeURIComponent(randFamilyNpc[0]));
        await page.waitForFunction((nm) => new RegExp(nm).test(document.querySelector('main h2')?.textContent || ''), randFamilyNpc[1].name, {timeout: 12000});
        const randFamNpcText = await page.locator('main').innerText();
        const randFamNpcLinks = await page.locator('main a[href^="#/fam/"]').count();
        check('wiki: a npc whose family is assigned at random says so instead of linking a roster at ' + width,
          randFamNpcLinks === 0 && /门派每次进游戏随机分，不计入门派/.test(randFamNpcText), randFamNpcText.slice(0, 260));
      }
      await page.goto(base + 'wiki/?g=zjmud#/fam/' + encodeURIComponent('华山前辈'));
      await page.waitForFunction(() => /华山前辈/.test(document.querySelector('main h2')?.textContent || ''), null, {timeout: 12000});
      const hsqFam = await page.locator('main').innerText();
      check('wiki: the family list reads the generation from the title when the npc has no explicit one at ' + width,
        /第 12 代[\s\S]{0,20}风清扬/.test(hsqFam), hsqFam.slice(0, 300));
      await page.goto(base + 'wiki/?g=zjmud#/npc/' + encodeURIComponent('/kungfu/class/huashan/feng'));
      await page.waitForFunction(() => /风清扬/.test(document.querySelector('main h2')?.textContent || ''), null, {timeout: 12000});
      const fengNpc = await page.locator('main').innerText();
      check('wiki: the npc page reads the generation from the title instead of writing generation zero at ' + width,
        /第 12 代/.test(fengNpc) && !/第 0 代/.test(fengNpc), fengNpc.slice(0, 260));
      await page.goto(base + 'wiki/?g=zjmud#/npc/' + encodeURIComponent('/d/heimuya/npc/ren'));
      await page.waitForFunction(() => /任盈盈/.test(document.querySelector('main h2')?.textContent || ''), null, {timeout: 12000});
      const renText = await page.locator('main').innerText();
      const renSibs = await page.locator('main a.tag[href^="#/npc/"]').count();
      check('wiki: a npc with several same-name files links the other copies at ' + width,
        /同名的另一个人/.test(renText) && /资料里有 3 个同名 NPC/.test(renText) && renSibs >= 3, renText.slice(0, 300));
      await page.goto(base + 'wiki/?g=zjmud#/fam/' + encodeURIComponent('武当派'));
      await page.waitForFunction(() => /武当派/.test(document.querySelector('main h2')?.textContent || ''), null, {timeout: 12000});
      const wudangFam = await page.locator('main').innerText();
      check('wiki: two members with the same name are told apart by their titles at ' + width,
        /第 2 代 · 武当五侠[\s\S]{0,20}张翠山/.test(wudangFam) && /第 2 代 · 武当派第二代弟子[\s\S]{0,20}张翠山/.test(wudangFam), wudangFam.slice(0, 300));
      await page.goto(base + 'wiki/?g=zjmud#/fam/' + encodeURIComponent('全真教'));
      await page.waitForFunction(() => /全真教/.test(document.querySelector('main h2')?.textContent || ''), null, {timeout: 12000});
      const quanzhenFam = await page.locator('main').innerText();
      check('wiki: a family member with no fixed room says so instead of showing a role as the place at ' + width,
        /第 1 代 · 全真教第一代弟子[\s\S]{0,20}周伯通[\s\S]{0,20}没有固定位置/.test(quanzhenFam), quanzhenFam.slice(0, 300));
      await page.goto(base + 'wiki/?g=zjmud#/fam/' + encodeURIComponent('日月神教第'));
      await page.waitForFunction(() => /日月神教第/.test(document.querySelector('main h2')?.textContent || ''), null, {timeout: 12000});
      const typoFam = await page.locator('main').innerText();
      check('wiki: a family name typo from the game source is kept as-is and explained at ' + width,
        /多写了一个「第」/.test(typoFam) && /任盈盈/.test(typoFam), typoFam.slice(0, 260));
      await page.goto(base + 'wiki/?g=zjmud#/fam/' + encodeURIComponent('武当'));
      await page.waitForFunction(() => /武当/.test(document.querySelector('main h2')?.textContent || ''), null, {timeout: 12000});
      const wudangVariant = await page.locator('main').innerText();
      check('wiki: a one-character variant of a big family lists its member and points at the main family at ' + width,
        /陆菲青/.test(wudangVariant) && /和「武当派」是不同的 create_family 名字/.test(wudangVariant), wudangVariant.slice(0, 260));
      await page.goto(base + 'wiki/?g=zjmud#/fams');
      await page.waitForSelector('main .famgrid');
      const sunCard = await page.locator('main .famcard[href="#/fam/' + encodeURIComponent('日月神教') + '"]').innerText();
      check('wiki: the family card separates zero recruiters from its art count at ' + width,
        /0 位收徒/.test(sunCard) && /[1-9]\d* 门武功/.test(sunCard), sunCard);
      const leader = async (fam) => (await page.locator('main .famcard[href="#/fam/' + encodeURIComponent(fam) + '"]').innerText()).replace(/\n/g, ' | ');
      const quanzhenCard = await leader('全真教'), mingCard = await leader('明教'), riyueCard = await leader('日月神教'), gaiCard = await leader('丐帮');
      const xiakeCard = await leader('侠客岛'), huCard = await leader('关外胡家');
      check('wiki: the family card names the founder or sect leader, not a randomly generated namesake at ' + width,
        /掌门\/核心 王重阳 ·/.test(quanzhenCard) && /掌门\/核心 张无忌 ·/.test(mingCard) &&
        /掌门\/核心 东方不败 ·/.test(riyueCard) && /掌门\/核心 洪七公 ·/.test(gaiCard) &&
        /掌门\/核心 龙岛主 ·/.test(xiakeCard) && /掌门\/核心 胡一刀 ·/.test(huCard),
        [quanzhenCard, mingCard, riyueCard, gaiCard, xiakeCard, huCard]);
      const randomLeaderCards = await page.$$eval('main .famcard', (els) => els.map((e) => e.innerText).filter((t) => /掌门\/核心 .+名字随机/.test(t)));
      check('wiki: no family card names a randomly generated person as its leader at ' + width,
        randomLeaderCards.length === 0, randomLeaderCards);
      const allFamMembers = Object.values(ALL_FAM).flat();
      check('wiki: generated npcs stay out of the family rosters so the counts do not drift per build',
        allFamMembers.length > 0 && allFamMembers.every((f) => ALL_NPC[f] && !ALL_NPC[f].rand && !ALL_NPC[f].randFam), allFamMembers.filter((f) => !ALL_NPC[f] || ALL_NPC[f].rand || ALL_NPC[f].randFam).slice(0, 5));
      check('wiki: a name picked from the generator through query("name") is still marked random',
        ALL_NPC['/d/room/roomnpc/shouwei']?.rand === 1 && ALL_NPC['/d/room/roomnpc/shouwei']?.randFam === 1, ALL_NPC['/d/room/roomnpc/shouwei']);
      check('wiki: the random-name flag stays a boolean after random gift pools moved to their own field',
        Object.values(ALL_NPC).every((n) => n.rand === 0 || n.rand === 1), Object.values(ALL_NPC).filter((n) => n.rand !== 0 && n.rand !== 1).slice(0, 3));
      const sceneFams = [...new Set(Object.values(ALL_SCENES || {}).flatMap((s) => Object.keys(s.fams || {})))];
      check('wiki: place pages only count fixed members when listing the families of an area',
        sceneFams.length > 0 && sceneFams.every((f) => (ALL_FAM[f] || []).length), sceneFams.filter((f) => !(ALL_FAM[f] || []).length));
      const famsAll = await page.locator('main').innerText();
      const powerTable = famsAll.slice(famsAll.indexOf('门派势力'));
      check('wiki: no randomly generated namesake is used as a top member of the power table at ' + width,
        /门派势力/.test(powerTable) && /头号人物/.test(powerTable) && /名字不固定的生成人物不计入门派名单/.test(powerTable) &&
        !/[\d,]+（名字随机）/.test(powerTable), powerTable.slice(0, 260));
      await page.goto(base + 'wiki/?g=zjmud#/tree/' + encodeURIComponent('华山前辈'));
      await page.waitForFunction(() => /华山前辈/.test(document.querySelector('main h2')?.textContent || ''), null, {timeout: 12000});
      const fengCard = await page.locator('main a.gcard[href="#/npc/' + encodeURIComponent('/kungfu/class/huashan/feng') + '"]').innerText();
      check('wiki: a master who refuses apprentices is still marked as teaching in the family tree at ' + width,
        /教 \d+ 门/.test(fengCard) && !/不教武功/.test(fengCard), fengCard);

      await page.goto(base + 'wiki/?g=zjmud#/search/' + encodeURIComponent('邪派'));
      await page.waitForSelector('main a.row');
      const evilSearch = await page.locator('main').innerText();
      check('wiki: searching a stance lists the npcs of that stance at ' + width,
        evilSearch.includes(evilN + ' 条') && /肥肥/.test(evilSearch) && !/村姑/.test(evilSearch) &&
        await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth <= 1), evilSearch.slice(0, 200));
      await page.goto(base + 'wiki/?g=zjmud#/search/' + encodeURIComponent('正派'));
      await page.waitForSelector('main a.row');
      const goodSearch = await page.locator('main').innerText();
      check('wiki: searching the good stance lists the good npcs too at ' + width,
        goodSearch.includes(goodN + ' 条') && /村姑/.test(goodSearch) && !/肥肥/.test(goodSearch), goodSearch.slice(0, 200));

      await page.goto(base + 'wiki/?g=zjmud#/search/' + encodeURIComponent('不收徒'));
      await page.waitForSelector('main a.row');
      const noApp = await page.locator('main').innerText();
      check('wiki: searching 不收徒 lists recognize-only teachers at ' + width,
        /姚春|越女/.test(noApp) && /\d+ 条/.test(noApp), noApp.slice(0, 200));
      await page.goto(base + 'wiki/?g=zjmud#/search/' + encodeURIComponent('不拜师'));
      await page.waitForSelector('main a.row');
      const noAppSkill = await page.locator('main').innerText();
      check('wiki: searching 不拜师 includes skills that recognize_apprentice allows at ' + width,
        /越女剑术|针灸术/.test(noAppSkill), noAppSkill.slice(0, 200));
      await page.goto(base + 'wiki/?g=zjmud#/search/' + encodeURIComponent('秘籍'));
      await page.waitForSelector('main a.row');
      const bookSearch = await page.locator('main').innerText();
      check('wiki: searching 秘籍 lists book items, not just names containing 秘籍 at ' + width,
        /帛卷|易筋经/.test(bookSearch) && /\d{3} 条/.test(bookSearch), bookSearch.slice(0, 200));
      await page.goto(base + 'wiki/?g=zjmud#/search/' + encodeURIComponent('副本'));
      await page.waitForSelector('main a.row');
      const fubenSearch = await page.locator('main').innerText();
      check('wiki: searching 副本 lists the map items and whether they open a fuben at ' + width,
        /卧龙令|藏宝图/.test(fubenSearch) && /能开副本|开不了副本/.test(fubenSearch), fubenSearch.slice(0, 200));

      await page.goto(base + 'wiki/?g=zjmud#/npc//d/city/npc/wujiang');
      await page.waitForSelector('main h2');
      const wujiangText = await page.locator('main').innerText();
      check('wiki: an npc with random age shows the age range at ' + width,
        /30–39/.test(wujiangText) && /每次生成随机/.test(wujiangText), wujiangText);

      await page.goto(base + 'wiki/?g=zjmud#/npc//kungfu/class/xiaoyao/xiaoyaozi');
      await page.waitForSelector('main h2');
      const xiaoyaoText = await page.locator('main').innerText();
      check('wiki: a fixed-stat npc is not marked random by another object\'s set at ' + width,
        /75/.test(xiaoyaoText) && /6,200/.test(xiaoyaoText) && /7,700/.test(xiaoyaoText) &&
        !/500–599/.test(xiaoyaoText) && !/每次生成随机/.test(xiaoyaoText) && !/按本次抓到的等级排/.test(xiaoyaoText), xiaoyaoText);
      check('wiki: a good npc shows a positive stance at ' + width,
        /立场[\s\S]{0,12}正派/.test(xiaoyaoText) && !/正 1/.test(xiaoyaoText), xiaoyaoText);

      await page.goto(base + 'wiki/?g=zjmud#/item//clone/vip/ling_wolong');
      await page.waitForSelector('main h2');
      const lingText = await page.locator('main').innerText();
      check('wiki: the wolong token item says where and how to use it at ' + width,
        /怎么用：开副本/.test(lingText) && /use wolong ling/.test(lingText) &&
        /北京·大驿道/.test(lingText) && !/\/d\/beijing\/road1/.test(lingText) && !errors.length, errors);

      await page.goto(base + 'wiki/?g=zjmud#/item//d/fuben/obj/canglong1');
      await page.waitForSelector('main h2');
      const seniorText = await page.locator('main').innerText();
      check('wiki: the senior map page says it cannot open the fuben and why at ' + width,
        /开不了副本/.test(seniorText) && /无此副本/.test(seniorText) && /黑风寨、卧龙堡/.test(seniorText) &&
        !/怎么用：开副本/.test(seniorText), seniorText);

      await page.goto(base + 'wiki/?g=zjmud#/item//clone/baotu/heifeng1');
      await page.waitForSelector('main h2');
      const oldMapText = await page.locator('main').innerText();
      check('wiki: a legacy treasure map page gives its fixed room and says it is the old version at ' + width,
        /旧版藏宝图/.test(oldMapText) && /扬州·草地/.test(oldMapText) && /use cang baotu/.test(oldMapText) &&
        !/\/d\/city\/jiaowai7/.test(oldMapText) && !/拿法/.test(oldMapText), oldMapText);

      await page.goto(base + 'wiki/?g=zjmud#/item//clone/shizhe/ling_wolong');
      await page.waitForSelector('main h2');
      const oldLingText = await page.locator('main').innerText();
      check('wiki: the old wolong token page says it has no use effect and points at the current one at ' + width,
        /开不了副本/.test(oldLingText) && /不能这样使用/.test(oldLingText) &&
        /另一枚卧龙令/.test(oldLingText) && /商城 100 元宝/.test(oldLingText) && !/怎么用：开副本/.test(oldLingText), oldLingText);
    } finally { await ctx.close(); }
  }
  // 详情包是懒加载的：直接打开 /learnskill（不是从武功页点进来）也要先补全，否则会显示 0 位师父
  {
    const ctx = await browser.newContext({viewport: {width: 390, height: 844}, serviceWorkers: 'block'});
    const page = await ctx.newPage();
    try {
      await page.goto(base + 'wiki/?g=zjmud#/learnskill/baisheng-daofa');
      const ok = await page.waitForFunction(() => /不拜师也能请教/.test(document.querySelector('main')?.innerText || ''), null, {timeout: 15000}).then(() => true, () => false);
      const text = await page.locator('main').innerText();
      check('wiki: a direct learnskill link loads the skill detail instead of showing zero teachers',
        ok && /另有 1 位不收徒/.test(text) && !/资料里没有收这门功夫的师父/.test(text), text.slice(0, 240));
    } finally { await ctx.close(); }
  }
}
