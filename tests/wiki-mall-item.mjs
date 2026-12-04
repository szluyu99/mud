import fs from 'node:fs';

export async function wikiMallItemChecks(browser, base, check) {
  const read = file => fs.readFileSync(new URL('../games/zjmud/mudlib/' + file, import.meta.url), 'utf8');
  const ling = read('clone/vip/ling_wolong.c');
  const wangchen = read('clone/vip/dan_wangchen.c');
  check('wiki: the wolong token is priced at 100 yuanbao in the mall source',
    /set\("yuanbao",100\)/.test(ling));
  check('wiki: the wangchen pill is priced at 10 yuanbao and marked no_shop',
    /set\("yuanbao", 10\)/.test(wangchen) && /set\("no_shop", 1\)/.test(wangchen));

  for (const width of [390, 1280]) {
    const ctx = await browser.newContext({viewport: {width, height: 844}, serviceWorkers: 'block'});
    const page = await ctx.newPage(), errors = [];
    page.on('pageerror', e => errors.push(String(e)));
    try {
      await page.goto(base + 'wiki/?g=zjmud#/item//clone/vip/ling_wolong');
      await page.waitForSelector('main h2');
      const text = await page.locator('main').innerText();
      check('wiki: the item page shows the yuanbao mall price at ' + width,
        /元宝商城/.test(text) && /100 元宝/.test(text) && await page.locator('main a[href="#/mall"]').count() > 0);
      check('wiki: the item page does not deny a known yuanbao source at ' + width,
        !/未识别到生成／获取出处/.test(text) && !/查不到固定出处/.test(text));

      await page.goto(base + 'wiki/?g=zjmud#/item//clone/vip/dan_wangchen');
      await page.waitForSelector('main h2');
      const text2 = await page.locator('main').innerText();
      check('wiki: the item page marks a no_shop yuanbao item at ' + width,
        /忘尘丹/.test(text2) && /10 元宝/.test(text2) && /不摆出来/.test(text2) &&
        !/未识别到生成／获取出处/.test(text2));
      check('wiki: the yuanbao item page stays within viewport at ' + width,
        await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1));
      check('wiki: the yuanbao item page has no page errors at ' + width, !errors.length, errors);
    } finally { await ctx.close(); }
  }
}
