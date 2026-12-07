import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {refIndex, itemOrigin, npcOrigin} from '../web/wiki/extra.mjs';

export async function wikiBaseOriginsChecks(browser, base, check) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wiki-base-origins-'));
  try {
    fs.mkdirSync(path.join(dir, 'inherit'));
    fs.mkdirSync(path.join(dir, 'include'));
    fs.writeFileSync(path.join(dir, 'inherit/builders.c'), `
object direct() { return new("/clone/test/direct"); }
object cloned() { return clone_object("/clone/test/cloned", 1); }
object joined() { return new("/clone/test/" + "joined"); }
object relative() { return new(__DIR__"../clone/test/relative.c"); }
object candidate(string name) { return new("/clone/test/" + name); }
string *names = ({"candidate"});
/* object excluded() { return new("/clone/test/commented"); } */
void help() { write(@HELP
new("/clone/test/documented");
HELP
); }
`);
    fs.writeFileSync(path.join(dir, 'include/paths.h'), '#define ONLY_PATH "/clone/test/macro-only"\n');
    const names = ['direct', 'cloned', 'joined', 'relative', 'candidate', 'commented', 'documented', 'macro-only'];
    const items = Object.fromEntries(names.map((name) => ['/clone/test/' + name, {}]));
    const refs = refIndex(dir), result = itemOrigin(dir, refs, items, () => false).origin;
    check('wiki: direct, cloned and resolved literal base creations remain in item origins', ['direct', 'cloned', 'joined', 'relative'].every((name) => result['/clone/test/' + name].some((e) => e.k === 'base' && e.r === '/inherit/builders')));
    check('wiki: path macros, prefix candidates and documentation are not base creations', ['candidate', 'commented', 'documented', 'macro-only'].every((name) => result['/clone/test/' + name].length === 0));
    const npc = npcOrigin(dir, refs, {'/clone/test/direct': {at: []}});
    check('wiki: item base recovery does not silently broaden NPC origin rules', npc['/clone/test/direct'].length === 0);
  } finally { fs.rmSync(dir, {recursive: true, force: true}); }
  const response = await fetch(base + 'wiki/zjmud.items.json');
  if (!response.ok) throw new Error('item fixture HTTP ' + response.status);
  const {items} = await response.json();
  const hasPlain = (i) => ['sold', 'carried', 'found', 'randFound', 'drop', 'inner'].some((k) => (i[k] || []).length) || !!i.recipe;
  const fixtures = [['/clone/gift/menshen', '/inherit/room/chatroom'], ['/clone/misc/bandage', '/inherit/armor/cloth'], ['/clone/misc/trans_cart', '/inherit/room/trans']];
  for (const [f, ref] of fixtures) check('wiki: ' + f + ' has its actual generation evidence', hasPlain(items[f]) || (items[f].orig || []).some(([kind, r]) => kind === 'base' && r === ref));
  check('wiki: mailbox path declaration alone is not shown as a base creation', !(items['/clone/misc/mailbox'].orig || []).some(([kind]) => kind === 'base'));
  const ctx = await browser.newContext({viewport: {width: 390, height: 844}, serviceWorkers: 'block'}), page = await ctx.newPage();
  try {
    for (const [f] of fixtures) {
      await page.goto(base + 'wiki/?g=zjmud#/item/' + encodeURIComponent(f));
      await page.waitForFunction((name) => document.querySelector('main h2')?.textContent === name, items[f].name, {timeout: 12000});
      const text = await page.locator('main').innerText();
      check('wiki: ' + f + ' displays recovered evidence without promising acquisition', hasPlain(items[f]) || (/底层创建调用/.test(text) && /不代表一定掉\/一定给/.test(text) && !/未识别到生成／获取出处/.test(text)));
    }
  } finally { await ctx.close(); }
}
