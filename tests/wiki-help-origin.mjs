// Legacy help text stays intact, with context outside the verbatim preformatted body.
export async function wikiHelpOriginChecks(browser, base, check) {
  const response = await fetch(base + 'wiki/zjmud.help-text.json');
  if (!response.ok) throw new Error('help fixture HTTP ' + response.status);
  const {help} = await response.json();
  const money = (e) => /充值|付款|支付|官方群|QQ群|群号/.test(e.x) || /^(pay|vip)(?:$|[-_/])/.test(e.k);
  const dated = help.find((e) => money(e) && /\b2018[./-]\d+[./-]\d+/.test(e.x));
  const plain = help.find((e) => !money(e) && e.x.length > 100);
  const htmlText = (s) => s.replace(/\r\n?/g, '\n').replace(/^\n/, '');
  const ctx = await browser.newContext({viewport: {width: 390, height: 844}, serviceWorkers: 'block'}), page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  try {
    await page.goto(base + 'wiki/?g=zjmud#/help');
    await page.waitForFunction(() => /游戏里的帮助/.test(document.querySelector('main h2')?.textContent || ''), null, {timeout: 12000});
    check('wiki: help directory distinguishes upstream text from single-player rules', /上游原文/.test(await page.locator('main').innerText()) && /可能不适用于浏览器单机版/.test(await page.locator('main').innerText()));
    for (const fixture of [dated, plain]) {
      if (!fixture) { check('wiki: help provenance fixture exists', false); continue; }
      await page.goto(base + 'wiki/?g=zjmud#/help/' + encodeURIComponent(fixture.k));
      await page.waitForFunction((expected) => document.querySelector('pre.helptext')?.textContent === expected, htmlText(fixture.x), {timeout: 15000});
      const origin = await page.locator('[data-help-origin]').count();
      const warning = await page.locator('[data-help-online-context]').count();
      check('wiki: ' + fixture.k + ' retains its verbatim help body with a source label', origin === 1 && await page.locator('pre.helptext').textContent() === htmlText(fixture.x));
      check('wiki: ' + fixture.k + ' only shows the server-payment notice when relevant', warning === (money(fixture) ? 1 : 0));
      if (fixture === dated) {
        check('wiki: historical help dates are not presented as the wiki update date', /2018/.test(await page.locator('[data-help-years]').innerText()) && /不代表本次百科更新时间/.test(await page.locator('[data-help-years]').innerText()));
        const text = await page.locator('[data-help-online-context]').innerText();
        check('wiki: original-server account guidance does not imply local payment is required', /存档保存在本浏览器/.test(text) && /不与原服账号同步/.test(text) && /请勿/.test(text));
      }
      const staticNotices = await page.evaluate(() => [...document.querySelectorAll('[data-help-origin], [data-help-online-context]')].every((e) => !e.hasAttribute('aria-live') && e.getAttribute('role') !== 'alert'));
      check('wiki: help source notices are non-blocking static text', staticNotices && !await page.locator('dialog[open]').count());
    }
    check('wiki: help source notices fit phones without page errors', errors.length === 0 && await page.evaluate(() => document.documentElement.scrollWidth-document.documentElement.clientWidth <= 1), errors);
  } finally { await ctx.close(); }
}
