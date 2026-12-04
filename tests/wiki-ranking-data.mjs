import fs from 'node:fs';

export async function wikiRankingDataChecks(browser, base, check) {
  const read = file => fs.readFileSync(new URL('../games/zjmud/mudlib/' + file, import.meta.url), 'utf8');
  const top = read('adm/daemons/topd.c');
  const cmd = read('cmds/usr/tops.c');
  const login = read('adm/daemons/logind.c');
  const character = read('inherit/char/char.c');
  const quest = read('adm/daemons/questd.c');
  check('wiki: ranking persistence uses the minute field, not seconds', /s\s*=\s*to_int\(times\[14\.\.15\]\)/.test(top));
  const division = /if\s*\(\s*s\s*\/\s*(\d+)\s*==\s*0\s*\)\s*save\(\)/.exec(top);
  check('wiki: ranking automatic save window is minutes 00 through 09', !!division && [0,9,10,59].map(m => Math.trunc(m / Number(division[1])) === 0).join(',') === 'true,true,false,false');
  check('wiki: ranking daemon also saves on removal and shutdown', /void remove\(\)\s*\{\s*save\(\)/.test(top) && /void mud_shutdown\(\)\s*\{\s*save\(\)/.test(top));
  check('wiki: ranking command queries in-memory users and fields', /TOP_D->all_users\(\)/.test(cmd) && /TOP_D->query_user\(/.test(cmd) && /return keys\(dbase\)/.test(top));
  check('wiki: login and living-character autosave both collect ranking snapshots', /TOP_D->map_user\(user\)/.test(login) && /if \(living\(me\)\)[\s\S]*?period > 60[\s\S]*?TOP_D->map_user\(me\)/.test(character));
  check('wiki: completed shimen tasks update the ranking counter directly', /TOP_D->add_shimen\(who\)/.test(quest) && /info\["shimen"\]\+=1/.test(top));
  check('wiki: ranking cleanup is on daemon creation and uses last collection time', /void create\(\)[\s\S]*?clean_old\(\)/.test(top) && /time\(\)-dbase\[ids\[i\]\]\["last"\] > 86400\*30/.test(top) && /info\["last"\] = time\(\)/.test(top));
  for (const width of [390,1280]) {
    const ctx = await browser.newContext({viewport:{width,height:844},serviceWorkers:'block'});
    const page = await ctx.newPage(), errors = [];
    page.on('pageerror', e => errors.push(String(e)));
    try {
      await page.goto(base + 'wiki/?g=zjmud#/tops');
      await page.waitForSelector('main h2');
      const text = await page.locator('main').innerText();
      check('wiki: rankings distinguish memory updates from persistence at ' + width, /内存记录/.test(text) && /更新榜单数据和写盘是两回事/.test(text) && /不是跨玩家的公共服务器榜/.test(text));
      check('wiki: rankings explain online snapshots rather than last-login freezing at ' + width, /超过 60 秒/.test(text) && /最后收到的数值/.test(text) && /师门计数/.test(text) && !/名次会停在最后登录/.test(text));
      check('wiki: rankings explain the actual minute window and shutdown calls at ' + width, /00–09 分/.test(text) && /整数除法/.test(text) && /mud_shutdown/.test(text) && !/存盘每 10 秒一次|按秒数取模/.test(text));
      check('wiki: rankings distinguish daemon writes from browser-save guarantees at ' + width, /不等于浏览器存档已同步完成/.test(text) && /榜单守护对象启动时/.test(text));
      check('wiki: rankings retain all six boards without page overflow at ' + width, await page.locator('main table.verify tbody tr').count() === 6 && await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth <= 1));
      check('wiki: rankings have no page errors at ' + width, !errors.length, errors);
    } finally {await ctx.close();}
  }
}
