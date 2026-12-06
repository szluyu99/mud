import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {literalCreationTargets} from '../web/wiki/extra.mjs';

export async function wikiItemOutputsChecks(browser, base, check) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wiki-item-outputs-'));
  try {
    const roots = ['a', 'b'].map((n) => path.join(dir, n));
    for (const root of roots) fs.mkdirSync(path.join(root, 'clone/test'), {recursive: true});
    fs.writeFileSync(path.join(roots[0], 'clone/test/box.c'), 'object f() { return new("/clone/result/a"); }\n// new("/clone/result/commented");\n');
    fs.writeFileSync(path.join(roots[1], 'clone/test/box.c'), 'object f() { return clone_object("/clone/result/b"); }\n');
    const cache = new Map(), a = literalCreationTargets(roots[0], '/clone/test/box', cache), b = literalCreationTargets(roots[1], '/clone/test/box', cache);
    check('wiki: item output cache is isolated by library directory', a.has('/clone/result/a') && !a.has('/clone/result/b') && b.has('/clone/result/b') && !b.has('/clone/result/a'));
    check('wiki: item output scanner ignores commented constructors', !a.has('/clone/result/commented'));
  } finally { fs.rmSync(dir, {recursive: true, force: true}); }
  const response = await fetch(base + 'wiki/zjmud.items.json');
  if (!response.ok) throw new Error('output fixture HTTP ' + response.status);
  const {items} = await response.json();
  const empty = Object.entries(items).find(([f, i]) => f === '/clone/misc/bandage' && !(i.inner || []).length) || Object.entries(items).find(([,i]) => !(i.inner || []).length);
  const produced = Object.entries(items).find(([,i]) => (i.inner || []).length > 0);
  const ctx = await browser.newContext({viewport: {width: 390, height: 844}, serviceWorkers: 'block'}), page = await ctx.newPage();
  try {
    await page.goto(base + 'wiki/?g=zjmud#/item/' + encodeURIComponent(empty[0]));
    await page.waitForFunction((name) => document.querySelector('main h2')?.textContent === name, empty[1].name, {timeout: 12000});
    check('wiki: an item without output evidence has no empty output heading', await page.evaluate(() => !document.querySelector('[data-item-outputs]') && ![...document.querySelectorAll('main h3')].some((h) => /打开有|产出线索/.test(h.textContent))));
    await page.goto(base + 'wiki/?g=zjmud#/item/' + encodeURIComponent(produced[0]));
    await page.waitForSelector('[data-item-outputs]', {timeout: 12000});
    const actual = await page.evaluate(() => [...document.querySelectorAll('[data-item-outputs] a')].map((a) => decodeURIComponent(a.getAttribute('href').slice('#/item/'.length))));
    check('wiki: actual item output records remain visible and link to known items', JSON.stringify(actual) === JSON.stringify(produced[1].inner) && actual.every((f) => items[f]), {item: produced[0], outputs: actual.length});
    const master = items['/clone/shizhe/masterbox'];
    check('wiki: an item whose source creates seven different rewards lists every one', (master?.inner || []).length === 7 && (master?.inner || []).includes('/clone/gift/jiuzhuan'), master?.inner);
    if (master) {
      await page.goto(base + 'wiki/?g=zjmud#/item/' + encodeURIComponent('/clone/shizhe/masterbox'));
      await page.waitForSelector('[data-item-outputs]', {timeout: 12000});
      const shown = await page.evaluate(() => [...document.querySelectorAll('[data-item-outputs] a')].length);
      check('wiki: the master box page shows all seven outputs, not the first six', shown === 7, shown);
    }
    check('wiki: output records are not presented as guaranteed opening loot', /不代表打开就能获取/.test(await page.locator('main').innerText()) && await page.evaluate(() => ![...document.querySelectorAll('main h3')].some((h) => h.textContent === '打开有')));
    check('wiki: output evidence does not widen the phone page', await page.evaluate(() => document.documentElement.scrollWidth-document.documentElement.clientWidth <= 1));
  } finally { await ctx.close(); }
}
