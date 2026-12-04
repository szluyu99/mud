import fs from 'node:fs';

export async function wikiDailyOnlineChecks(browser, base, check) {
  const read = file => fs.readFileSync(new URL('../games/zjmud/mudlib/' + file, import.meta.url), 'utf8');
  const character = read('inherit/char/char.c');
  const reward = read('cmds/usr/getreward.c');
  const config = read('config.zj');
  const per = (character.match(/add\("online_time",\s*(\d+)\)/) || [])[1];
  const beat = (config.match(/heartbeat interval msec : (\d+)/) || [])[1];
  check('wiki: online time is added every heartbeat before the heal gate', /if\(playerp\(me\)\)[\s\S]{0,60}add\("online_time",\s*\d+\)/.test(character));
  check('wiki: online reward gate is 30 minutes', /onlinetime<60\*30/.test(reward));
  check('wiki: online reward cap is 12 hours', /onlinetime>60\*60\*12/.test(reward));
  check('wiki: heartbeat config is 2000 ms', beat === '2000');
  check('wiki: online points per second come out to one', Number(per) * 1000 / Number(beat) === 1, 'per=' + per + ' beat=' + beat);
  for (const width of [390, 1280]) {
    const ctx = await browser.newContext({viewport:{width,height:844},serviceWorkers:'block'});
    const page = await ctx.newPage(), errors = [];
    page.on('pageerror', e => errors.push(String(e)));
    try {
      await page.goto(base + 'wiki/?g=zjmud#/daily');
      await page.waitForSelector('main h2');
      const text = await page.locator('main').innerText();
      check('wiki: daily page converts online points to real time at ' + width, /1,800 点，约 30 分钟/.test(text) && /43,200 点，约 12 小时/.test(text));
      check('wiki: daily page says online time is per heartbeat at ' + width, /每 2 秒 \+2 点/.test(text) && /约每秒 1 点/.test(text) && /不是每秒都加/.test(text) && !/每秒 2 点/.test(text));
      check('wiki: daily page cites the heartbeat config at ' + width, /config\.zj/.test(text) && /heartbeat interval 2000 ms/.test(text));
      await page.goto(base + 'wiki/?g=zjmud#/today');
      await page.waitForSelector('main h2');
      const today = await page.locator('main').innerText();
      check('wiki: today page states the real online reward cadence at ' + width, /每 30 分钟/.test(today) && /最多攒 12 小时/.test(today) && /每 2 秒心跳 \+2 点/.test(today) && /约每秒 1 点/.test(today) && !/最多攒 6 小时/.test(today) && !/每秒记 2 点/.test(today));
      check('wiki: daily and today pages stay within viewport at ' + width, await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1));
      check('wiki: daily and today pages have no page errors at ' + width, !errors.length, errors);
    } finally {await ctx.close();}
  }
}
