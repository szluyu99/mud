// Offline wiki data generator.
// Boots the game's mudlib inside the wasm driver (no network, no player), loads every
// skill / npc / room / item file through web/wiki/wikid.c and turns what the game itself
// reports into one compact JSON object for the wiki page.
//
//   import { genWiki } from './wiki/gen.mjs';
//   const data = await genWiki({ driverDir, mudlibDir, config: 'config.zj' });
import fs from 'node:fs';
import { recruitInfo, apprenticeAccepts, learnSkills, learnFamily } from './recruit.mjs';
import { refIndex, itemOrigin, literalCreationTargets, npcOrigin, carryTargets, skillStats, pfmStats, skillOrigin, toughTable, helpIndex, itemStems, rankTable, arenaTable, meridianTable, orgTable, tradeTable, gemTable, cmdTable, forgeTable, mountTable, penaltyTable, autoTable, topsTable, saleTable, swearTable, marryTable, titleTable, levelTable, dailyTable, suitTable, fightTable, trainTable, healTable, schoolTable, attrTable, mallTable, fubenTable, pkTable, shimenTable, casinoTable, escortTable, rebornTable, vipTable, inventTable, leagueTable, deepTable, fameTable, newsTable, chatTable, settingsTable, expTable, natureTable, giftTable, stealTable, breakupTable, deriveTable, begTable, poisonTable, combineTable } from './extra.mjs';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const HERE = path.dirname(new URL(import.meta.url).pathname);
const MOUNT = '/mudlib';

function walk(d, out = []) {
  for (const e of fs.readdirSync(d, { withFileTypes: true })) {
    const p = path.join(d, e.name);
    if (e.isDirectory()) { out.push([p, true]); walk(p, out); } else out.push([p, false]);
  }
  return out;
}

async function dump({ driverDir, mudlibDir, config }) {
  const createFluffOS = require(path.resolve(driverDir, 'fluffos.js'));
  const wikid = fs.readFileSync(path.join(HERE, 'wikid.c'));
  const M = await createFluffOS({
    print: () => {}, printErr: () => {},
    locateFile: (f) => path.resolve(driverDir, f),
    preRun: [(m) => {
      m.FS.mkdir(MOUNT);
      for (const [p, dir] of walk(mudlibDir)) {
        const v = MOUNT + '/' + path.relative(mudlibDir, p);
        if (dir) m.FS.mkdir(v); else m.FS.writeFile(v, fs.readFileSync(p));
      }
      m.FS.writeFile(MOUNT + '/adm/daemons/wikid.c', wikid);
      const pre = MOUNT + '/adm/etc/preload';
      m.FS.writeFile(pre, m.FS.readFile(pre, { encoding: 'utf8' }).trimEnd() + '\n/adm/daemons/wikid\n');
    }],
  });
  M.FS.chdir(MOUNT);
  M.fluffos = { onOutput: () => {}, onDisconnect: () => {}, handlers: {}, _lpcPending: {} };
  if (M.ccall('fluffos_boot', 'number', ['string'], [config]) !== 0) throw new Error('wiki: driver boot failed');
  const tick = () => M.ccall('fluffos_tick', 'number', ['number'], [performance.now()]);
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  for (let i = 0; i < 50; i++) { tick(); await sleep(5); }
  async function lpc(name, args) {
    let text = null;
    const id = M.ccall('fluffos_lpc_call', 'number', ['string', 'string'], [name, JSON.stringify(args)]);
    if (id < 0) throw new Error('wiki: lpc call ' + name + ' failed (is wikid preloaded?)');
    M.fluffos._lpcPending[id] = { resolve: (t) => { text = t; }, reject: (e) => { text = { err: e }; } };
    for (let i = 0; i < 5000 && text === null; i++) { tick(); if (i % 20 === 19) await sleep(1); }
    if (text === null || text.err) throw new Error('wiki: ' + name + ' gave no result');
    return text;
  }
  const out = {};
  for (const kind of ['skill', 'item', 'npc', 'room']) {
    await lpc('wiki_start', [kind]);
    const rows = [];
    for (let guard = 0; guard < 100000; guard++) {
      const o = JSON.parse(await lpc('wiki_fetch', [400]));
      rows.push(...o.lines);
      if (o.done) break;
    }
    out[kind] = rows;
  }
  return out;
}

// ---------- cleaning ----------
// 描述里残留的 :cmds:xxx]:15] 提示标记（游戏里是「点一下」的按钮），可能套两层
const stripMark = (s) => {
  let prev;
  do { prev = s; s = s.replace(/(:[a-z][\w-]*:[^\]\n]*\]|:\d+\])/gi, ''); } while (s !== prev);
  return s;
};
const plain = (s) => (typeof s === 'string'
  ? stripMark(s.replace(/\x1b\[[0-9;\r\n]*[A-Za-z]/g, '').replace(/\x1b\d{3}/g, '').replace(/\$(br|zj|z2)#/g, ''))
      .replace(/ {2,}/g, ' ').replace(/^[\s,，]+/, '').trim()
  : '');
// 人物头衔里源码把箭头写成 -->，显示成 → 更像原意，也不影响头衔本身
const titleText = (s) => plain(s).replace(/-->/g, '→');
// 去掉 .c，补上开头的 /（有的房间写成 "d/gaibang/..."，游戏里一样能走）
const norm = (f) => (typeof f === 'string' ? f.replace(/\.c$/, '').replace(/^(?=[^/])/, '/') : '');
const num = (v) => (typeof v === 'number' ? v : 0);
// 牌子上的客户端菜单写成 $3,3,8,30#存钱:cun取钱:qu，也有不带 $ 前缀的「叫船:yell boat」；
// 照原样显示玩家看不懂，把「标签:命令」转成「标签（命令）」，后面没有冒号时整段都算命令参数
const MENU_CMD = /^[A-Za-z][A-Za-z0-9]*(?:[ ][A-Za-z0-9]+)*/;
function menuLine(t) {
  // 转生地点这类一行编号列表：先按「2. 3.」拆开，每项的命令参数里可以带中文
  if (/:[a-z]/.test(t) && (t.match(/\d+\.\s/g) || []).length > 1) {
    return t.trim().split(/\s*(?<!\d)(?=\d+\.\s)/).map(menuLine).filter(Boolean).join('、');
  }
  const out = [];
  let i = 0;
  while (i < t.length) {
    const c = t.indexOf(':', i);
    if (c < 0) {
      const rest = t.slice(i).trim();
      if (rest) { if (out.length) out[out.length - 1] += ' ' + rest; else out.push(rest); }
      break;
    }
    const label = t.slice(i, c).trim(), after = t.slice(c + 1), m = MENU_CMD.exec(after);
    if (!m) return null;
    let cmd = m[0].trim(), next = c + 1 + m[0].length;
    // 命令后面如果再也没有冒号，剩下的中文就是这条命令的参数（例：暗号:say 天堂有路你不走呀）
    if (after.indexOf(':', m[0].length) < 0) { cmd += after.slice(m[0].length); next = t.length; }
    out.push(label ? label + '（' + cmd + '）' : cmd);
    i = next;
  }
  return out.length ? out.join('、') : null;
}
// 牌子等房间文字里的客户端标记：$sp# 是空格、$zj# 是换行，$数字,数字# 后面跟着可点的菜单
function boardText(s) {
  return String(s)
    .replace(/\$[A-Z]{2,}\$/g, '').replace(/\$U\$/g, '').replace(/\$sp#/g, ' ').replace(/\$zj#/g, '\n')
    .split('\n').map((line) => {
      const segs = line.split(/\$\d[\d,]*#/);
      if (segs.length > 1) return segs.map((x, i) => (i ? (menuLine(x) || x) : x)).join('').trim();
      return menuLine(line) || line;
    }).join('\n').replace(/[ \t]{2,}/g, ' ').replace(/\\(?=\n[一-鿿])/g, '').replace(/\\n"?\s*$/, '').trim();
}

// 不是师父也肯教的人（recognize_apprentice）：1 = 谁都教；2 = 有条件（交学费、做过任务等）
function learnOpen(mudlibDir, f) {
  let src = '';
  try { src = fs.readFileSync(path.join(mudlibDir, f + '.c'), 'utf8'); } catch (e) { return 2; }
  const m = src.match(/int\s+recognize_apprentice\s*\([^)]*\)\s*\{([\s\S]*?)\n\}/);
  return m && /^\s*return\s+1\s*;\s*$/.test(m[1].replace(/\/\/[^\n]*/g, '')) ? 1 : 2;
}
// 谁会掉东西：NPC 源码里 new("/clone/...")（die()、被打、开箱子都会走到这里）
// die() 的函数体。NPC 在 create()/ask() 里 new 出来的东西不一定死亡掉落，
// 只把写在 die() 里的 new 当成「倒下会掉」；别的来源仍由「谁身上有」「别处提到」覆盖。
function dieBodies(src) {
  const re = /(?:void|int|mixed|object|string)\s+die\s*\([^)]*\)\s*\{/g;
  let out = '', m;
  while ((m = re.exec(src))) {
    const start = src.indexOf('{', m.index);
    if (start < 0) continue;
    let depth = 0, quote = null, esc = false, line = false, block = false;
    for (let j = start; j < src.length; j++) {
      const c = src[j], n = src[j + 1];
      if (line) { if (c === '\n') line = false; continue; }
      if (block) { if (c === '*' && n === '/') { block = false; j++; } continue; }
      if (quote) {
        if (esc) esc = false;
        else if (c === '\\') esc = true;
        else if (c === quote) quote = null;
        continue;
      }
      if (c === '/' && n === '/') { line = true; j++; continue; }
      if (c === '/' && n === '*') { block = true; j++; continue; }
      if (c === '"' || c === "'") { quote = c; continue; }
      if (c === '{') depth++;
      else if (c === '}' && --depth === 0) { out += src.slice(start, j + 1); re.lastIndex = j + 1; break; }
    }
  }
  return out;
}
function dropItems(mudlibDir, npcFiles, itemSet) {
  const out = {};
  for (const f of npcFiles) {
    let src = '';
    try { src = fs.readFileSync(path.join(mudlibDir, f + '.c'), 'utf8'); } catch (e) { continue; }
    const die = dieBodies(src);
    const got = [], cond = {};
    for (const m of die.matchAll(/new\s*\(\s*"([^"]+)"\s*\)/g)) {
      const it = norm(m[1]);
      if (!itemSet.has(it) || got.includes(it)) continue;
      got.push(it);
      // 只取 new 前面这一小段：同一段 die() 里可能先有别的 random/if，不能一律算到这件东西头上。
      const before = die.slice(Math.max(0, m.index - 320), m.index);
      const after = die.slice(m.index, m.index + 260);
      let c = '打倒后必掉';
      const rnd = /random\s*\(\s*(\d+)\s*\)\s*<\s*(\d+)[\s\S]{0,40}$/.exec(before);
      if (rnd) c = Math.round(+rnd[2] / +rnd[1] * 100) + '% 概率';
      else if (/userp\s*\(\s*killer\s*\)/.test(before)) c = '最后一击来自玩家才掉';
      else if (/query_last_damage_from\s*\(\s*\)/.test(before)) c = '最后一击的人才有';
      if (/->move\s*\(\s*killer\s*\)/.test(after)) c += '，直接给最后一击的玩家';
      else if (/->move\s*\(\s*environment/.test(after)) c += '，掉在地上';
      else if (/->move\s*\(\s*this_object/.test(after)) c += '，留在尸体里';
      cond[it] = c;
    }
    if (got.length) out[f] = { items: got.slice(0, 8), cond };
  }
  return out;
}
// 一个物品里能掏出什么（宝箱、药囊、鱼篓…）：物品源码自己 new 别的物品
const innerCache = new Map();
function innerItems(mudlibDir, f, itemSet) {
  // Cache raw creation targets by library + file; filter for this game's catalog.
  // 源码里 new 出来的去向本身就是上限，不再另设截断，免得漏掉箱子里的东西
  return [...literalCreationTargets(mudlibDir, f, innerCache)].filter((it) => it !== f && itemSet.has(it));
}
// 配药：clone/medicine/*.c 里写着 mixture（要哪些药材、几份，耗多少内力气/精力/时间、还差什么技能）
function mixtures(mudlibDir, itemSet) {
  const dir = path.join(mudlibDir, 'clone/medicine');
  let names = [];
  try { names = fs.readdirSync(dir).filter((n) => n.endsWith('.c')); } catch (e) { return []; }
  const out = [];
  const STD = ['herb', 'neili', 'jing', 'jingli', 'min_level', 'time'];
  for (const n of names) {
    let src = '';
    try { src = fs.readFileSync(path.join(dir, n), 'utf8'); } catch (e) { continue; }
    const mix = src.match(/"mixture"\s*,\s*\(\[([\s\S]*?)\]\)\s*\)/);
    if (!mix) continue;
    const body = mix[1];
    const herb = body.match(/"herb"\s*:\s*\(\[([\s\S]*?)\]\)/);
    if (!herb) continue;
    const herbs = [];
    for (const h of herb[1].matchAll(/"([\w-]+)"\s*:\s*(\d+)/g)) herbs.push([h[1], +h[2]]);
    if (!herbs.length) continue;
    const f = '/clone/medicine/' + n.replace(/\.c$/, '');
    if (!itemSet.has(f)) continue;
    const flat = body.replace(herb[0], '');
    const num = (k) => { const m = flat.match(new RegExp('"' + k + '"\\s*:\\s*(\\d+)')); return m ? +m[1] : 0; };
    const reqs = [];
    for (const m of flat.matchAll(/"([\w-]+)"\s*:\s*(\d+)/g)) if (!STD.includes(m[1])) reqs.push([m[1], +m[2]]);
    out.push({ f, herbs, neili: num('neili'), jing: num('jing'), time: num('time'), min: num('min_level'), reqs });
  }
  return out;
}

// 谁会改你的身份：源码里 ->set("class", "bonze") 之类（拜师时改、剃度时改）
function classGivers(mudlibDir, npcFiles) {
  const out = {};
  for (const f of npcFiles) {
    let src = '';
    try { src = fs.readFileSync(path.join(mudlibDir, f + '.c'), 'utf8'); } catch (e) { continue; }
    for (const m of src.matchAll(/(?:me|ob|who)->set\(\s*"class"\s*,\s*"(\w+)"\s*\)/g)) (out[m[1]] ||= []).includes(f) || out[m[1]].push(f);
  }
  return out;
}

// 房间里 add_action 出来的进出方式。只认两种写法：
//   函数里 set("exits/<方向>", 目标)  → 先发这条指令，再往那个方向走
//   函数里 ->move(目标)               → 这条指令直接把人挪过去
// 同一条指令能去好几个地方的（迷阵、随机传送）不算；会伤人或退出的也不算。
const XDENY = /^(sheshen|kickout|wudou|bed|sleep|suicide|quit|jump\s+ya)/;
const XBAD = /^\/d\/(wizard|death|fuben|pk|register)\//;   // 巫师房、阴间、副本、PK 场、注册房
function actionEdges(mudlibDir, rooms) {
  const resolveTo = (f, expr) => {
    let m;
    if ((m = /^__DIR__\s*"([^"]+)"$/.exec(expr))) return path.posix.normalize(path.posix.dirname(f) + '/' + m[1]).replace(/\.c$/, '');
    if ((m = /^"(\/[^"]+)"$/.exec(expr))) return m[1].replace(/\.c$/, '');
    return null;
  };
  const body = (src, name) => {
    const i = src.search(new RegExp('\\b' + name + '\\s*\\([^)]*\\)\\s*\\{'));
    if (i < 0) return '';
    const j = src.indexOf('{', i);
    for (let k = j, d = 0; k < src.length; k++) { if (src[k] === '{') d++; else if (src[k] === '}' && !--d) return src.slice(j, k + 1); }
    return '';
  };
  const out = {};
  const cond = { n: 0 };
  for (const f of Object.keys(rooms)) {
    if (XBAD.test(f)) continue;
    let src;
    try { src = fs.readFileSync(path.join(mudlibDir, f + '.c'), 'utf8'); } catch { continue; }
    const got = [];
    for (const a of src.matchAll(/add_action\s*\(\s*"(\w+)"\s*,\s*"([^"]+)"/g)) {
      const b = body(src, a[1]);
      if (!b) continue;
      const ts = [];
      // 指令参数取离「开出口 / 挪人」最近的那个 arg 判断（同一个函数里可能按参数分好几支）
      const cmdAt = (at) => {
        let arg = null, ai = 0;
        for (const m of b.slice(0, at).matchAll(/arg\s*(?:!=|==)\s*"([^"]+)"/g)) { arg = m[1]; ai = m.index; }
        // 这一支还要看之前做过什么（比如梅庄敲门要按顺序敲四次）：不收
        if (/query_temp\s*\(/.test(b.slice(ai, at))) return null;
        // 要看你是哪个门派、练到多少级的（丐帮弟子才钻得进狗洞之类）：不收，路线里不能当成谁都能走
        if (/family_name|query_skill\s*\(|query\s*\(\s*"(?:combat_exp|shen|class|gender|age|max_neili|neili)"/.test(b.slice(0, at))) { cond.n++; return null; }
        const c = a[2] + (arg ? ' ' + arg : '');
        return XDENY.test(c) ? null : c;
      };
      for (const m of b.matchAll(/set\s*\(\s*"exits\/(\w+)"\s*,\s*(__DIR__\s*"[^"]+"|"\/[^"]+")\s*\)/g)) {
        const t = resolveTo(f, m[2]), c = cmdAt(m.index);
        if (c && t && rooms[t] && t !== f && !XBAD.test(t)) ts.push({ c, d: m[1], t });
      }
      // room = find_object(X) / load_object(X)，之后 me->move(room)
      const vars = {};
      for (const m of b.matchAll(/(\w+)\s*=\s*(?:find_object|load_object)\s*\(\s*(__DIR__\s*"[^"]+"|"\/[^"]+")\s*\)/g)) vars[m[1]] = m[2];
      for (const m of b.matchAll(/->move\s*\(\s*(__DIR__\s*"[^"]+"|"\/[^"]+"|\w+)\s*\)/g)) {
        const e = /^\w+$/.test(m[1]) ? vars[m[1]] : m[1];
        const t = e && resolveTo(f, e), c = cmdAt(m.index);
        if (c && t && rooms[t] && t !== f && !XBAD.test(t)) ts.push({ c, t });
      }
      if (new Set(ts.map((x) => x.t)).size === 1 && !got.some((x) => x.c === ts[0].c)) got.push(ts[0]);
    }
    if (got.length) out[f] = got;
  }
  out.__skipped = cond.n;
  return out;
}

// 别处的「送人」动作：NPC 或别的房间把玩家 move() 进来
// 结果 { 目标房间: [ { f: 从哪(文件), a: 怎么说/怎么做 } ] }
function transferEdges(mudlibDir, rooms) {
  const SKIP = /^\/(adm\/etc|adm\/log|data|log|include|bin|backup)\//;
  const RE = /(\w+)\s*->\s*move\s*\(\s*(__DIR__\s*"[^"]+"|"\/[^"]+")\s*\)/g;
  const out = {};
  for (const [abs, isDir] of walk(mudlibDir)) {
    if (isDir || !abs.endsWith('.c')) continue;
    const rel = path.relative(mudlibDir, abs);
    if (SKIP.test('/' + rel)) continue;
    let src;
    try { src = fs.readFileSync(abs, 'utf8'); } catch { continue; }
    if (!src.includes('->move')) continue;
    const lines = src.split('\n');
    const offs = [0];
    for (let i = 0; i < lines.length; i++) offs.push(offs[i] + lines[i].length + 1);
    const lineOf = (idx) => {
      let lo = 0, hi = offs.length - 1;
      while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (offs[mid] <= idx) lo = mid; else hi = mid - 1; }
      return lo;
    };
    const from = '/' + rel.replace(/\.c$/, '');
    for (const m of src.matchAll(/(\w+)\s*->\s*set\s*\(\s*"exits\/(\w+)"\s*,\s*"(\/d\/[^"]+)"\s*\)/g)) {
      const t = norm(m[3]);
      if (!rooms[t]) continue;
      if (!out[t]) out[t] = [];
      if (!out[t].some((x) => x.f === from && x.k === 'open')) out[t].push({ f: from, a: m[2], k: 'open' });
    }
    for (const m of src.matchAll(RE)) {
      const raw = m[2];
      let t = null;
      if (/^__DIR__/.test(raw)) {
        const p2 = /__DIR__\s*"([^"]+)"/.exec(raw);
        if (p2) t = path.posix.normalize(path.posix.dirname(from) + '/' + p2[1]).replace(/\.c$/, '');
      } else t = /"(\/[^"]+)"/.exec(raw)[1].replace(/\.c$/, '');
      if (!t || !rooms[t] || t === from) continue;
      // 往上找最近的函数头（最多 120 行）
      const at = lineOf(m.index);
      let name = '';
      const win = [];
      for (let i = at; i >= 0 && at - i < 120; i--) {
        win.unshift(lines[i]);
        const s2 = lines[i].trim();
        if (!s2 || /[;{}]/.test(s2)) continue;
        const mm = /^[\w\*][\w\s\*]*?\b(\w+)\s*\([^()]*\)\s*$/.exec(s2);
        if (mm && !/^(if|while|for|switch|return)$/.test(mm[1])) { name = mm[1]; break; }
      }
      const body = win.join('\n');
      if (!/(this_player\s*\(|->move\s*\(\s*me\b)/.test(body + m[1])) continue;
      const am = [...body.matchAll(/arg\s*==\s*"(\w+)"/g)].pop();
      const arg = am ? am[1] : '';
      let act = arg, kind = '';
      if (/^do_(\w+)/.test(name)) { act = name.slice(3) + (arg ? ' ' + arg : ''); kind = 'do'; }
      else if (/^ask_(\w+)/.test(name)) { act = arg || name.slice(4); kind = 'ask'; }
      if (!out[t]) out[t] = [];
      if (!out[t].some((x) => x.f === from && x.a === act)) out[t].push({ f: from, a: act, k: kind });
    }
  }
  for (const k of Object.keys(out)) if (!out[k].length) delete out[k];
  return out;
}

// 有条件的出口：源码里 set("exits/x", …) 写了，但 dump 出来没有（要靠门派/等级/钥匙才开）
// 结果 { 房间: [ { f: 从哪间房, d: 方向 } ] }
function gatedEdges(mudlibDir, rooms) {
  const out = {};
  const arena = [];
  for (const f of Object.keys(rooms)) {
    if (XBAD.test(f)) continue;
    let src;
    try { src = fs.readFileSync(path.join(mudlibDir, f + '.c'), 'utf8'); } catch { continue; }
    if (/\/jingji\//.test(f) || src.includes('jjenter.h') || src.includes('jjroom.h') || /int\s+is_jjroom\s*\(/.test(src)) arena.push(f);
    if (!src.includes('exits/')) continue;
    const have = rooms[f].e || {};
    for (const m of src.matchAll(/set\s*\(\s*"exits\/(\w+)"\s*,\s*(__DIR__\s*"[^"]+"|"\/[^"]+")\s*\)/g)) {
      const raw = m[2];
      let t = null;
      if (/^__DIR__/.test(raw)) {
        const p2 = /__DIR__\s*"([^"]+)"/.exec(raw);
        if (p2) t = path.posix.normalize(path.posix.dirname(f) + '/' + p2[1]).replace(/\.c$/, '');
      } else t = /"(\/[^"]+)"/.exec(raw)[1].replace(/\.c$/, '');
      if (!t || !rooms[t] || t === f) continue;
      if (have[m[1]] === t) continue; // 本来就画得出来，不算「有条件」
      // 交代一下这扇门靠什么开：函数名、钥匙、内力、经验、武功等级、门派
      const lines = src.split('\n');
      const at = src.slice(0, m.index).split('\n').length - 1;
      let fn = '';
      for (let i = at; i >= 0 && at - i < 120; i--) {
        const q = lines[i].trim();
        if (!q || /[;{}]/.test(q)) continue;
        const mm = /^[\w\*][\w\s\*]*?\b(\w+)\s*\([^()]*\)\s*$/.exec(q);
        if (mm && !/^(if|while|for|switch|return)$/.test(mm[1])) { fn = mm[1]; break; }
      }
      const win = lines.slice(Math.max(0, at - 30), at + 1).join('\n');
      const req = [];
      const key = /present\s*\(\s*"([^"]+)"\s*(?:,\s*this_player\(\))?\s*\)/.exec(win);
      if (key) req.push('要有 ' + key[1]);
      if (/delete\s*\(\s*"exits\//.test(win)) req.push('有人守着时会关上');
      const qt = /query_temp\s*\(\s*"([^"]+)"\s*\)/.exec(win);
      if (qt) req.push('身上要有 ' + qt[1] + ' 的标记');
      const nl = /set\s*\(\s*"neili"\s*,\s*\w+\s*-\s*(\d+)/.exec(win);
      if (nl) req.push('内力 ' + nl[1] + ' 以上');
      const ex = /combat_exp[^\d]{0,24}(\d{4,})/.exec(win);
      if (ex) req.push('经验 ' + ex[1] + ' 以上');
      const sk = /query_skill\s*\(\s*"([\w-]+)"\s*\)\s*>=\s*(\d+)/.exec(win);
      if (sk) req.push(sk[1] + ' ' + sk[2] + ' 级');
      if (/family_name|query\s*\(\s*"family\//.test(win)) req.push('本门弟子');
      const ag = /query\s*\(\s*"age"\s*\)\s*[<>=]+\s*(\d+)/.exec(win);
      if (ag) req.push('年龄 ' + ag[1] + ' 以上');
      if (!out[t]) out[t] = [];
      if (!out[t].some((x) => x.f === f && x.d === m[1])) out[t].push({ f, d: m[1], c: fn, r: req.slice(0, 3) });
    }
  }
  return { gated: out, arena };
}

// 不是走过去的场景：daemon 安排、死后安置、动态生成
// 结果 { 房间: [ { f: 出处文件, k: 'daemon'|'startroom'|'dynamic' } ] }
function arrangedEdges(mudlibDir, rooms) {
  const out = {};
  const add = (room, f, k) => {
    if (!rooms[room]) return;
    if (!out[room]) out[room] = [];
    if (!out[room].some((x) => x.f === f && x.k === k)) out[room].push({ f, k });
  };
  const dirs = ['adm/daemons', 'adm/npc', 'cmds', 'clone'];
  for (const d of dirs) {
    const root = path.join(mudlibDir, d);
    if (!fs.existsSync(root)) continue;
    for (const [abs, isDir] of walk(root)) {
      if (isDir || !abs.endsWith('.c')) continue;
      let src;
      try { src = fs.readFileSync(abs, 'utf8'); } catch { continue; }
      const f = '/' + path.relative(mudlibDir, abs).replace(/\.c$/, '');
      for (const m of src.matchAll(/#define\s+\w*_?ROOM\s+"(\/d\/[^"]+)"/g)) {
        const p2 = norm(m[1]).replace(/\/+$/, '');
        for (const r of Object.keys(rooms)) if (r === p2 || r.startsWith(p2)) add(r, f, 'daemon');
      }
      for (const m of src.matchAll(/set\s*\(\s*"startroom"\s*,\s*"(\/d\/[^"]+)"/g)) add(norm(m[1]), f, 'startroom');
      for (const m of src.matchAll(/get_dir\s*\(\s*"(\/d\/[^"]+?)\/?"/g)) {
        const pre = m[1].replace(/\/$/, '');
        for (const r of Object.keys(rooms)) if (r === pre || r.startsWith(pre + '/')) add(r, f, 'dynamic');
      }
    }
  }
  return out;
}

// fly 指令的落脚点：从 cmds/usr/fly.c 里读出「简称 → 房间」
function flyPoints(mudlibDir) {
  const f = path.join(mudlibDir, 'cmds/usr/fly.c');
  if (!fs.existsSync(f)) return [];
  const src = fs.readFileSync(f, 'utf8');
  const seen = new Map();
  for (const m of src.matchAll(/"([a-z0-9]+)"\s*:\s*"(\/d\/[^"]+)"/g)) {
    const room = norm(m[2]);
    if (!seen.has(room) || m[1].length < seen.get(room).length) seen.set(room, m[1]);
  }
  return [...seen].map(([room, key]) => ({ key, room }));
}

function regionNames(mudlibDir) {
  const f = path.join(mudlibDir, 'adm/daemons/mapd.c');
  const names = {};
  if (fs.existsSync(f)) for (const m of fs.readFileSync(f, 'utf8').matchAll(/"([a-z0-9_]+)"\s*:\s*"([^"]+)"/g)) names[m[1]] ??= m[2];
  return names;
}

// 房间源码里 set("objects", ([ __DIR__"npc/x" : 1, "/path/y" : 2 ])) 写死的对象；
// 以及 npcs[random(sizeof(npcs))]、"obj/x" : random(2) 这种每次加载可能不出现的对象（不能当成固定位置）。
function staticRoomObjects(mudlibDir, rooms) {
  const fixed = {}, rand = {}, counts = {};
  const splitTop = (s, sep) => {
    const out = [];
    let d = 0, cur = '';
    for (const ch of s) {
      if (ch === '(' || ch === '[' || ch === '{') d++;
      else if (ch === ')' || ch === ']' || ch === '}') d--;
      if (ch === sep && d === 0) { out.push(cur); cur = ''; } else cur += ch;
    }
    out.push(cur);
    return out;
  };
  for (const f of Object.keys(rooms)) {
    let src;
    try { src = fs.readFileSync(path.join(mudlibDir, f + '.c'), 'utf8'); } catch { continue; }
    src = src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:"])\/\/[^\n]*/g, '$1');
    const dir = path.posix.dirname(f) + '/';
    const normPath = (p) => path.posix.normalize(p.replace(/\.c$/, ''));
    const listPaths = (body) => [...body.matchAll(/__DIR__\s*"([^"]+)"|"(\/(?:d|clone|obj|quest|kungfu)\/[^"]+)"/g)]
      .map((k) => normPath(k[1] ? dir + k[1] : k[2]));
    // 同文件里的对象名单：string* npcs = ({ "little_bee", __DIR__"npc/a", ... });
    const arrays = {};
    for (const m of src.matchAll(/(\w+)\s*=\s*\(\{([\s\S]{0,4000}?)\}\)/g)) {
      const names = [];
      for (const x of m[2].matchAll(/__DIR__\s*"([^"]+)"|"((?:[^"\\]|\\.)*)"/g)) names.push(x[1] ? normPath(dir + x[1]) : x[2]);
      if (names.length) arrays[m[1]] = names;
    }
    // 同文件里返回对象路径的小函数：string flower() { ... return __DIR__"obj/hua"; ... }
    const funcs = {};
    for (const m of src.matchAll(/\b(\w+)\s*\([^)]*\)\s*\{([\s\S]{0,4000}?)\n\}/g)) {
      if (!/^(if|for|while|switch|foreach|do|else|catch)$/.test(m[1])) funcs[m[1]] = m[2];
    }
    const fixedList = [], randList = [];
    for (const m of src.matchAll(/set\s*\(\s*"objects"\s*,\s*\(\[([\s\S]{0,4000}?)\]\)\s*\)/g)) {
      for (const entry of splitTop(m[1], ',')) {
        const kv = splitTop(entry, ':');
        if (kv.length < 2) continue;
        const key = kv[0].trim(), val = kv.slice(1).join(':').trim();
        const fnRand = [...key.matchAll(/\b(\w+)\s*\(\s*\)/g)].some((x) => funcs[x[1]] && /\brandom\s*\(/.test(funcs[x[1]]));
        const keyRand = fnRand || /\brandom\s*\(|\w+\s*\[/.test(key);
        const paths = listPaths(key);
        if (keyRand) {
          // flower() 这种函数返回随机对象：把函数体里的候选路径都算上
          for (const id of key.matchAll(/\b(\w+)\s*\(\s*\)/g)) if (funcs[id[1]]) randList.push(...listPaths(funcs[id[1]]));
          // npcs[random(sizeof(npcs))]、__DIR__"npc/"+npcs[i]：把同文件的名单展开成候选
          const prefix = paths.find((p) => p.endsWith('/'));
          for (const id of key.matchAll(/\b(\w+)\s*\[/g)) {
            for (const nm of arrays[id[1]] || []) {
              if (nm.startsWith('/')) randList.push(normPath(nm));
              else if (prefix) randList.push(normPath(prefix + nm));
            }
          }
          // "/clone/book/yijing" + random(4)、__DIR__"obj/fojing1"+random(2)：展开成 0..N-1
          const bases = new Set();
          for (const mm of key.matchAll(/(?:"([^"]+)"|__DIR__\s*"([^"]+)")\s*\+\s*random\s*\(\s*(\d+)\s*\)/g)) {
            const raw = mm[1] ? mm[1] : dir + mm[2];
            const base = normPath(raw.startsWith('/') ? raw : '/' + raw);
            bases.add(base);
            for (let i = 0; i < +mm[3]; i++) randList.push(base + i);
          }
          randList.push(...paths.filter((p) => !p.endsWith('/') && !bases.has(p)));
          continue;
        }
        if (!paths.length) continue;
        // 数量里带 random 且最小可能为 0 的，本次加载可能不出现；5 + random(3) 至少 5 个，算固定
        const minCount = (/^\s*(\d+)\s*\+/.exec(val) || [])[1];
        const canVanish = minCount === undefined && /^\s*random\s*\(/.test(val);
        (canVanish ? randList : fixedList).push(...paths);
        const cm = /^\s*(\d+)\s*(?:\+\s*random\s*\(\s*(\d+)\s*\))?\s*$/.exec(val);
        const cnt = cm ? (+cm[2] ? cm[1] + '–' + (+cm[1] + +cm[2] - 1) + ' 个' : cm[1] + ' 个') : '';
        if (cnt) for (const p of paths) (counts[f] ||= {})[p] = cnt;
      }
    }
    if (fixedList.length) fixed[f] = [...new Set(fixedList)];
    if (randList.length) rand[f] = [...new Set(randList)];
  }
  return { fixed, rand, counts };
}

// 世界自己发生的事：区域定时奇遇、神话传说、挑战者、飞贼。
// 事件表按源码里的 at_after 参数和 random() 分支整理；故事直接从 story/*.c 的数组和 give_gift 调用里读。
function mythTable(mudlibDir, npcSet) {
  const events = [
    {
      key: 'emei', name: '峨嵋金顶日出／佛光', when: '每天 05:00', room: '/d/emei/jinding',
      tiers: [
        { odds: '1/365', title: '佛光', gain: [{ k: 'pot', n: '潜能 +1000' }, { k: 'skill', v: 'buddhism', n: '佛门弟子佛法 ≥50 时 +1 级' }, { k: 'skill', v: 'mahayana', n: '佛门弟子大乘佛法 ≥50 时 +1 级' }, { k: 'skill', v: 'lamaism', n: '佛门弟子喇嘛教 ≥50 时 +1 级' }] },
        { odds: '250/365', title: '日出', gain: [{ k: 'pot', n: '潜能 +10–19' }] },
        { odds: '114/365', title: '云雾遮日', gain: [] },
      ],
      source: '/adm/daemons/event/emei.c',
    },
    {
      key: 'huanggs', name: '黄果树瀑布', when: '每天 05:00', room: '/d/dali/huanggs',
      tiers: [
        { odds: '1/365', title: '激流', gain: [{ k: 'exp', n: '经验 +1000' }, { k: 'pot', n: '潜能 +500' }] },
        { odds: '250/365', title: '瀑流', gain: [{ k: 'pot', n: '潜能 +5–11' }, { k: 'exp', n: '经验 +20–29' }] },
        { odds: '114/365', title: '水势平缓', gain: [] },
      ],
      source: '/adm/daemons/event/huanggs.c',
    },
    {
      key: 'tianchi', name: '长白山天池夜陨', when: '每天 01:00', room: '/d/guanwai/tianchi1',
      tiers: [
        { odds: '1/365', title: '流星雨', gain: [{ k: 'pot', n: '潜能 +300' }, { k: 'exp', n: '经验 +500' }, { k: 'skill', v: 'dodge', n: '基本身法 ≥80 时 +160000 熟练度' }, { k: 'skill', v: 'throwing', n: '基本暗器 ≥80 时 +160000 熟练度' }, { k: 'perform', v: 'mantian-xing', n: '关外胡家、满天星 ≥80 且未学时，领悟「穹外飞星」' }] },
        { odds: '40/365', title: '远处流星', gain: [{ k: 'skill', v: 'throwing', n: '基本暗器 +300 熟练度' }] },
        { odds: '324/365', title: '云层太厚', gain: [] },
      ],
      source: '/adm/daemons/event/tianchi.c',
    },
    {
      key: 'wuliang', name: '无量山玉壁剑舞', when: '每月 15 日 23:00', room: '/d/wanjiegu/wlhoushan',
      tiers: [
        { odds: '1/100', title: '玉壁剑舞', gain: [{ k: 'pot', n: '潜能 +1000' }, { k: 'exp', n: '经验 +5000' }, { k: 'skill', v: 'sword', n: '经验低于 200 万、基本剑法 ≥80 时 +90000 熟练度' }, { k: 'skill', v: 'dodge', n: '经验低于 200 万、基本身法 ≥80 时 +90000 熟练度' }, { k: 'skill', v: 'martial-cognize', n: '经验低于 200 万、武学修养 ≥80 时 +40000 熟练度' }] },
        { odds: '59/100', title: '仙影一闪', gain: [{ k: 'exp2', n: '实战体会 +500–999' }] },
        { odds: '40/100', title: '云遮月', gain: [] },
      ],
      source: '/adm/daemons/event/wuliang.c',
    },
    {
      key: 'qiantang', name: '钱塘江潮信', when: '源码写的是「明年 8 月 17 日 12:00 预告，18 日 18:00 涨潮」，之后按年循环', room: '/d/hangzhou/qiantang',
      tiers: [
        { odds: '涨潮时在场', title: '观潮', gain: [{ k: 'exp', n: '经验 ≥10000 时 +1000–1499' }, { k: 'pot', n: '潜能 +100–199' }, { k: 'skill', v: 'force', n: '基本内功 +1000–1999 熟练度' }] },
      ],
      source: '/adm/daemons/event/qiantang.c',
    },
  ];

  const titles = {
    anthem: '义勇军进行曲', baguadao: '紫金八卦刀', beihai: '北海龙传说', bizhen: '玄铁令与碧针清掌',
    caishen: '财神送钱', donghai: '东海龙传说', guanzhang: '神力丸', huanyin: '幻阴指',
    hyshan: '火焰山牛魔王', jindouyun: '孙悟空与筋斗云', jiuyang: '九阳真经', jiuzhuan: '九转金丹',
    laojun: '太上老君的仙丹', liandan: '炼丹', lighting: '雷公电母', master: '宗师聚会与玄黄',
    mengzi: '孟子', nanhai: '南海龙传说', nanji: '南极仙翁', pangtong: '鬼谷',
    sanfenjian: '三分剑术', shenzhao: '凝血神爪', xiyou: '西游与黄金',
  };
  const stories = [];
  const sdir = path.join(mudlibDir, 'adm/daemons/story');
  let files = [];
  try { files = fs.readdirSync(sdir).filter((x) => x.endsWith('.c')).sort(); } catch (e) { /* none */ }
  for (const file of files) {
    const key = file.replace(/\.c$/, '');
    let src = '';
    try { src = fs.readFileSync(path.join(sdir, file), 'utf8'); } catch (e) { continue; }
    const arr = /mixed\s*\*\s*story\s*=\s*\(\{([\s\S]*?)\}\)\s*;/.exec(src);
    const lines = arr ? [...arr[1].matchAll(/"((?:[^"\\]|\\.)*)"/g)].map((m) => m[1].replace(/\\n/g, ' ').replace(/\$[Nn]/g, '你').trim()).filter((x) => x.length > 1 && !/^[A-Za-z_]\w*$/.test(x)) : [];
    const gifts = [], seen = new Set();
    const add = (k, v, n) => { const id = k + '|' + v; if (seen.has(id)) return; seen.add(id); gifts.push({ k, v, n: n || '' }); };
    for (const m of src.matchAll(/STORY_D->give_gift\(\s*"([^"]+)"\s*(?:,\s*([^,)]+))?/g)) if (!/\/$/.test(m[1])) add('item', norm(m[1]), m[2] ? (m[2].trim() + ' 份') : '');
    // 财神这类直接把钱当参数传给 give_gift，没有拼成物品路径。
    for (const m of src.matchAll(/give_gift\s*,\s*"(coin|silver|gold|cash)"\s*,\s*([^,]+),\s*"([^"]+)"/g)) {
      const amt = m[2].includes('10 + random(5)') ? '10–14' : m[2].includes('1 + random(2)') ? '1–2' : '1';
      add('text', m[3], amt + ' 份');
    }
    for (const m of src.matchAll(/\bnew\(\s*"([^"]+)"\s*\)/g)) add('item', norm(m[1]), '');
    for (const m of src.matchAll(/set_skill\(\s*"([\w-]+)"\s*,\s*(\d+)/g)) add('skill', m[1], m[2] + ' 级');
    for (const m of src.matchAll(/set\(\s*"can_perform\/([\w-]+)\/(\w+)"/g)) add('perform', m[1], '学会「' + m[2] + '」');
    for (const m of src.matchAll(/give_gift\s*,\s*"(\w+)"/g)) { const p = '/kungfu/class/misc/' + m[1]; if (!npcSet || npcSet.has(p)) add('npc', p, ''); }
    for (const m of src.matchAll(/add\(\s*"(potential|combat_exp|weiwang|score|con|int|str|dex)"\s*,\s*(-?\d+)/g)) add('stat', m[1], m[2]);
    const iv = /int\s+interval\s*\(\s*\)\s*\{\s*return\s+([^;]+);/.exec(src);
    stories.push({ key, name: titles[key] || (src.match(/^\/\/\s*story:\w+\s+(.+)$/m) || [])[1]?.trim() || key, lines: lines.slice(0, 12), gifts, interval: iv ? iv[1].trim() : '', source: '/adm/daemons/story/' + key });
  }

  return {
    events,
    stories,
    challenge: {
      when: '每天 8:00–23:59 的整点（分钟为 0）',
      where: ['/d/city/guangchang', '/d/xiangyang/guangchang'],
      cmd: 'accept',
      level: '挑战者所有武功固定 120 级，经验约 117 万、气血 24 万；源码里虽然先按全服最高经验算了一遍，随后又直接写死 120。',
      reward: '最后一击：经验 random(挑战者经验÷100)+10（自身经验超过 1000 万时减半）、潜能 50–249、威望和江湖阅历各 random(经验÷1000)+10；其他造成伤害的人按累计伤害分威望和经验。临阵离开会被扣 10% 威望。',
      source: '/adm/daemons/bossd.c、/adm/daemons/boss/challenge.c、/inherit/char/challenger.c',
    },
    thief: {
      when: '每小时第 50 分钟',
      where: '从白驼山、北京、长安、扬州等登记区域里随机挑一间有出口、户外、可动武的房间',
      life: '出现 120 秒后自己离开',
      drop: '倒下时 95% 掉一张黑风寨藏宝图（在尸体里）',
      source: '/adm/daemons/autonpc.c、/clone/npc/feizei.c',
    },
    clear: { when: '每天 18:00', text: '清掉玩家身上的特殊物品（源码 clear_special）', source: '/adm/daemons/autonpc.c' },
  };
}

// 生活技能：烹饪、采药、修理，以及商店的买价与补货规则。
// 数值尽量从对应文件里读；某个版本改了源码，页面跟着变，读不到时按缺项处理。
function lifeTable(mudlibDir) {
  const read = (rel) => { try { return fs.readFileSync(path.join(mudlibDir, rel), 'utf8'); } catch (e) { return ''; } };
  const at = (src, re, def) => { const m = re.exec(src); return m ? +m[1] : def; };
  const str = (src, re, def) => { const m = re.exec(src); return m ? m[1] : def; };

  // 能激发成 cooking 的技能，query_menu() 里列出会做的菜。
  const dishes = [];
  let cookSkill = '';
  try {
    for (const f of fs.readdirSync(path.join(mudlibDir, 'kungfu/skill')).filter((x) => x.endsWith('.c'))) {
      const src = read('kungfu/skill/' + f);
      if (!/valid_enable[\s\S]{0,80}?"cooking"/.test(src)) continue;
      const menu = /mapping\s+query_menu\s*\([^)]*\)\s*\{([\s\S]*?)\n\}/.exec(src);
      if (!menu) continue;
      cookSkill = f.replace(/\.c$/, '');
      for (const m of menu[1].matchAll(/"([^"]+)"\s*:\s*\(\{([^}]*)\}\)/g))
        dishes.push({ n: m[1], ids: [...m[2].matchAll(/"([^"]+)"/g)].map((x) => x[1]) });
    }
  } catch (e) { /* 没有 cooking 技能就空着 */ }

  const cookSrc = read('cmds/std/cook.c');
  const dishSrc = read('clone/food/dish.c');
  const matSrc = read('clone/misc/cailiao.c');
  const jobSrc = read('d/city/npc/chuniang.c');
  const itemd = read('adm/daemons/itemd.c');
  const repairv = read('cmds/usr/repairv.c');
  const smith = read('inherit/char/smith.c');
  const dealer = read('feature/dealer.c');

  const cooking = {
    skill: cookSkill,
    dishes,
    reqSkill: at(cookSrc, /query_skill\(skill,\s*1\)\s*<\s*(\d+)/, 50),
    material: {
      path: '/clone/misc/cailiao',
      name: str(matSrc, /set_name\("([^"]+)"/, '菜料'),
      value: at(matSrc, /set\("base_value",\s*(\d+)/, 50),
    },
    dish: {
      path: '/clone/food/dish',
      name: str(dishSrc, /set_name\("([^"]+)"/, '菜肴'),
      food: at(dishSrc, /"food_remaining",\s*(\d+)/, 4),
      supply: at(dishSrc, /"food_supply",\s*(\d+)/, 15),
    },
    practice: {
      qi: at(srcPractice(cookSkill), /receive_damage\("qi",\s*(\d+)/, 40),
      jing: at(srcPractice(cookSkill), /receive_jing\("jing",\s*(\d+)/, 40),
    },
    job: {
      expMin: at(jobSrc, /combat_exp"\)\s*<\s*(\d+)/, 1000),
      expMax: at(jobSrc, /combat_exp"\)\s*>\s*(\d+)/, 2500000),
      jingMin: at(jobSrc, /"jing"\)\s*<\s*(\d+)/, 50),
      cookingMin: at(jobSrc, /query_skill\("cooking"\)\s*<\s*(\d+)/, 30),
      money: [at(jobSrc, /gain_money\s*=\s*(\d+)\s*\+\s*random/, 2), at(jobSrc, /gain_money\s*=\s*\d+\s*\+\s*random\((\d+)\)/, 6)],
      skillGain: [at(jobSrc, /improve_skill\("cooking",\s*(\d+)\s*\+\s*random/, 10), at(jobSrc, /improve_skill\("cooking",\s*\d+\s*\+\s*random\((\d+)\)/, 10)],
      expGain: [at(jobSrc, /gain_exp\s*=\s*(\d+)\s*\+\s*random/, 15), at(jobSrc, /gain_exp\s*=\s*\d+\s*\+\s*random\((\d+)\)/, 11)],
      expThreshold: at(jobSrc, /combat_exp"\)\s*>=\s*(\d+)/, 50000),
      potRate: [at(jobSrc, /gain_pot\s*=\s*\(gain_exp\s*\*\s*(\d+)\)/, 4), at(jobSrc, /gain_pot\s*=\s*\(gain_exp\s*\*\s*\d+\)\s*\/\s*(\d+)/, 3)],
      learnPrice: at(jobSrc, /ob->value\(\)\s*>=\s*(\d+)/, 2000),
      markPer: at(jobSrc, /ob->value\(\)\s*\/\s*(\d+)/, 50),
    },
    source: '/kungfu/skill/' + (cookSkill || '<cooking>') + '.c、/cmds/std/cook.c、/clone/misc/cailiao.c、/clone/food/dish.c、/d/city/npc/chuniang.c',
  };
  function srcPractice(sk) { return sk ? read('kungfu/skill/' + sk + '.c') : ''; }

  // 修理：不同材质的 stable（越小越容易掉耐久）和源码里明确不能修的东西。
  const materials = [];
  const sw = /switch\s*\(item->query\("material"\)\)\s*\{([\s\S]*?)\n\s*\}/.exec(itemd);
  if (sw) {
    for (const m of sw[1].matchAll(/case\s*"(\w+)"\s*:([\s\S]*?)(?=case\s*"|default\s*:)/g)) {
      const st = /stable\s*=\s*(\d+)/.exec(m[2]);
      if (!st) continue;
      materials.push({
        m: m[1], stable: +st[1],
        noRepair: str(m[2], /set\("no_repair",\s*"([^"]+)"/, ''),
        typo: /no_repear/.test(m[2]) ? '源码把 no_repair 拼成了 no_repear，修理检查查不到' : '',
      });
    }
    const dflt = /default\s*:\s*\n?\s*stable\s*=\s*(\d+)/.exec(sw[1]);
    if (dflt) materials.push({ m: '*', stable: +dflt[1], noRepair: '', typo: '' });
    // bamboo 和 wood 共用一段 case，body 落在 wood 上，补一条 bamboo。
    const wi = materials.findIndex((x) => x.m === 'wood');
    if (/case\s*"bamboo"\s*:\s*case\s*"wood"/.test(sw[1]) && wi >= 0 && !materials.some((x) => x.m === 'bamboo'))
      materials.splice(wi, 0, { m: 'bamboo', stable: materials[wi].stable, noRepair: materials[wi].noRepair, typo: '' });
  }
  const repair = {
    materials,
    wearDiv: at(itemd, /random\(st\)\s*>\s*\(100\s*-\s*con\)\s*\/\s*(\d+)/, 12),
    costMin: at(smith, /if\(cost\s*<\s*(\d+)\)\s*cost\s*=\s*\1/, 80),
    costMul: at(smith, /cost\s*\*=\s*(\d+)/, 1000),
    smithBusy: [at(smith, /start_busy\((\d+)\s*\+\s*random\(100\s*-\s*consistence\)/, 1), at(smith, /random\(100\s*-\s*consistence\)\s*\/\s*(\d+)\)/, 10)],
    vipBusy: at(repairv, /start_busy\((\d+)\)/, 1),
    vipGate: /zjvip\/times/.test(repairv),
    nonMakeHalf: /is_item_make\(\)\)\s*stable\s*\/=\s*2/.test(itemd),
    source: '/adm/daemons/itemd.c（耐久与材质）、/inherit/char/smith.c（铁匠修理）、/cmds/usr/repairv.c（会员随身修理）、/feature/equip.c（命中时掉耐久）',
  };

  // 商店：文件模板与现货的定价、单次购买上限、reset 清理和买完后的忙乱。
  const shop = {
    protoFactor: at(dealer, /val_factor\s*=\s*(\d+);[\s\S]{0,120}?call_out\("destruct_it"/, 10),
    stockFactor: at(dealer, /else\s*\{\s*val_factor\s*=\s*(\d+)/, 12),
    listMarkup: at(dealer, /count\[dk\[i\]\]\s*>\s*0\)\s*p\s*=\s*p\s*\*\s*(\d+)\s*\/\s*10/, 12),
    maxBuy: at(dealer, /amount\s*>\s*(\d+)\)/, 100),
    maxNonStack: at(dealer, /amount\s*>\s*(\d+)\s*&&\s*!\s*ob->query_amount\(\)/, 10),
    resetCount: at(dealer, /i\s*>=\s*(\d+)\s*\|\|/, 100),
    resetWeight: at(dealer, /query_weight\(\)\s*>=\s*(\d+)/, 1000000),
    buyBusy: [at(dealer, /enough_rest",\s*(\d+)\s*\+\s*random/, 1), at(dealer, /enough_rest",\s*\d+\s*\+\s*random\((\d+)\)/, 3)],
    noPlayerSell: /int do_sell\(string arg\)\s*\{\s*return notify_fail/.test(dealer),
    source: '/feature/dealer.c（list/buy/定价/reset）、/cmds/usr/repairv.c（修理价）、/adm/daemons/itemd.c（耐久）',
  };

  // 采药与炼丹：京城城西后林采药、小童加工、炼丹房炼丹、姚春复命。
  const lin = read('d/beijing/liandan_lin.c');
  const fang = read('d/beijing/liandan_fang.c');
  const tong = read('d/beijing/npc/liandan_tongzi.c');
  const yao = read('d/beijing/npc/liandan_yaochun.c');
  const listOf = (src, name) => {
    const m = new RegExp('(?:^|\\n)[ \\t]*string\\s*\\*\\s*' + name + '\\s*=\\s*\\(\\{([\\s\\S]*?)\\}\\)').exec(src);
    return m ? [...m[1].matchAll(/"([^"]+)"/g)].map((x) => x[1]) : [];
  };
  const normalPaths = listOf(fang, 'NORMAL_LIST')
    .map((x) => (x.startsWith('/') ? x : '/d/beijing/npc/dan/' + x));
  const alchemy = {
    gather: {
      room: '/d/beijing/liandan_lin1',
      cmd: 'cai yao',
      expMin: at(lin, /combat_exp"\)\s*<\s*(\d+)/, 1000000),
      jingMin: at(lin, /query\("jing"\)\s*<\s*(\d+)/, 40),
      qiMin: at(lin, /query\("qi"\)\s*<\s*(\d+)/, 40),
      ticks: at(lin, /set_temp\("cai_yao",\s*(\d+)\)/, 10),
      tickSec: at(lin, /call_out\("cai",\s*(\d+),/, 1),
      drain: [at(lin, /receive_damage\("jing",\s*(\d+)/, 5), at(lin, /receive_damage\("qi",\s*(\d+)/, 5)],
      exp: [at(lin, /exp\s*=\s*(\d+)\s*\+\s*random/, 20), at(lin, /exp\s*=\s*\d+\s*\+\s*random\((\d+)\)/, 11)],
      potPenalty: at(lin, /improve_potential\(exp\s*-\s*random\((\d+)\)/, 10),
      regrow: at(lin, /last_cai"\)\)\s*<\s*(\d+)/, 30),
      dangerRoll: at(lin, /random\(100\)\s*>\s*(\d+)/, 98),
      herb: '/d/beijing/npc/dan/caoyao',
      source: '/d/beijing/liandan_lin.c（采药判定与产出）、/d/beijing/npc/liandan_tongzi.c（加工）',
    },
    pill: {
      expMin: at(yao, /combat_exp"\)\s*<\s*(\d+)/, 2000000),
      jingMin: at(fang, /query\("jing"\)\s*<\s*(\d+)/, 80),
      qiMin: at(fang, /query\("qi"\)\s*<\s*(\d+)/, 80),
      busy: [at(fang, /time\s*=\s*(\d+)\s*\+\s*random/, 10), at(fang, /time\s*=\s*\d+\s*\+\s*random\((\d+)\)/, 10)],
      eventMul: at(fang, /time\s*\*\s*(\d+)\)/, 2),
      cost: [at(fang, /receive_damage\("jing",\s*(\d+)\s*\+\s*random/, 50), at(fang, /receive_damage\("jing",\s*\d+\s*\+\s*random\((\d+)\)/, 30)],
      failDen: at(fang, /random\((\d+)\)\s*==\s*1/, 3),
      rareDen: at(fang, /random\(\d+\)\s*==\s*1[\s\S]{0,700}?random\((\d+)\)\s*==\s*1/, 100),
      rare: listOf(fang, 'SM_LIST'),
      normal: normalPaths,
      source: '/d/beijing/liandan_fang.c（炼丹判定与出丹表）、/d/beijing/npc/liandan_yaochun.c（任务与复命）',
    },
    quest: {
      exp: [at(yao, /exp\s*=\s*(\d+)\s*\+\s*random/, 40), at(yao, /exp\s*=\s*\d+\s*\+\s*random\((\d+)\)/, 20)],
      potPenalty: at(yao, /pot\s*=\s*exp\s*-\s*random\((\d+)\)/, 20),
      need: at(yao, /liandan_quest"\)\s*<\s*(\d+)/, 100),
      shenRefuse: at(yao, /query\("shen"\)\s*<\s*(-\d+)/, -10000),
      shenNeed: at(yao, /query\("shen"\)\s*<\s*(-?\d+)\)\s*return\s+"你侠义/, 0),
      processSec: at(tong, /call_out\("do_lian3",\s*(\d+)/, 5),
      yaoNpc: '/d/beijing/npc/liandan_yaochun',
      tongNpc: '/d/beijing/npc/liandan_tongzi',
      lab: '/d/beijing/liandan_fang',
      source: '/d/beijing/npc/liandan_yaochun.c（复命奖励与医术门槛）、/d/beijing/npc/liandan_tongzi.c（加工）',
    },
  };

  // 钓鱼：钓竿/鱼饵、浮标阶段、鱼的保鲜与烤鱼。
  const diaogan = read('clone/misc/diaogan.c');
  const fishH = read('clone/fish/fish.h');
  const cookedFish = read('clone/food/fish.c');
  const fireSrc = read('d/xingxiu/obj/fire.c');
  const fishing = {
    rod: '/clone/misc/diaogan',
    bait: '/clone/misc/yuer',
    fire: '/d/xingxiu/obj/fire',
    wood: '/clone/misc/wood',
    vendor: '/d/changan/npc/liu',
    expMin: at(diaogan, /combat_exp"\)\s*<\s*(\d+)/, 30000),
    expMax: at(diaogan, /combat_exp"\)\s*>\s*(\d+)/, 100000),
    expGain: [at(diaogan, /exp\s*=\s*(\d+)\s*\+\s*random/, 5), at(diaogan, /exp\s*=\s*\d+\s*\+\s*random\((\d+)\)/, 10)],
    potDiv: at(diaogan, /pot\s*=\s*exp\s*\/\s*(\d+)/, 4),
    autoDen: at(diaogan, /pending\/auto_diao"\)\s*&&\s*stage\s*==\s*2\s*&&\s*random\((\d+)\)/, 3),
    fish: {
      weight: [at(fishH, /set_weight\((\d+)\s*\+\s*random/, 500), at(fishH, /set_weight\(\d+\s*\+\s*random\((\d+)\)/, 1000)],
      valueDiv: at(fishH, /query_weight\(\)\s*\/\s*(\d+)/, 50),
      die: [at(fishH, /call_out\("die",\s*(\d+)\s*\+\s*random/, 60), at(fishH, /call_out\("die",\s*\d+\s*\+\s*random\((\d+)\)/, 60)],
      decay: [at(fishH, /call_out\("decay",\s*(\d+)\s*\+\s*random/, 30), at(fishH, /call_out\("decay",\s*\d+\s*\+\s*random\((\d+)\)/, 30)],
      vanish: [at(fishH, /call_out\("vanish",\s*(\d+)\s*\+\s*random/, 20), at(fishH, /call_out\("vanish",\s*\d+\s*\+\s*random\((\d+)\)/, 20)],
    },
    cooked: {
      path: '/clone/food/fish',
      food: at(cookedFish, /"food_remaining",\s*(\d+)/, 4),
      supply: at(cookedFish, /"food_supply",\s*(\d+)/, 30),
    },
    fireUses: at(fireSrc, /set_temp\("count",\s*(\d+)\)/, 10),
    source: '/clone/misc/diaogan.c（浮标阶段与经验）、clone/fish/fish.h（保鲜与价值）、clone/food/fish.c（烤鱼）、d/xingxiu/obj/fire.c（火折）',
  };

  return { cooking, repair, shop, alchemy, fishing };
}


function rquestTable(mudlibDir) {
  const read = (rel) => { try { return fs.readFileSync(path.join(mudlibDir, rel), 'utf8'); } catch (e) { return ''; } };
  const at = (src, re, def) => { const m = re.exec(src); return m ? +m[1] : def; };
  const clone = (id) => read('clone/quest/' + id + '.c');
  const daemon = (id) => read('adm/daemons/quest/' + id + '.c');
  const qpair = (src, key) => {
    const m = new RegExp('"' + key + '"\\s*:\\s*(\\d+)\\s*\\+\\s*random\\((\\d+)\\)').exec(src);
    return m ? [+m[1], +m[2]] : [0, 0];
  };
  const eqpair = (src, key) => {
    const m = new RegExp(key + '\\s*=\\s*(\\d+)\\s*\\+\\s*random\\((\\d+)\\)').exec(src);
    return m ? [+m[1], +m[2]] : [0, 0];
  };
  const rng = (p) => (p[0] || p[1]) ? p[0] + '–' + (p[0] + p[1] - 1) : '';
  const spec = [
    ['search', '寻找物品', '西域',
      '店小二传出风声后，去西域找「丢东西的人」和「持有物品的人」。从持有者手里拿到物品（可以杀，也可以在有 trick 特技时尝试说服），再交给丢东西的人。'],
    ['deliver', '送货', '西域两个随机地点',
      '持有货物的人要你帮他把 5–10 件货运给另一个随机人物；负重够才接得动。'],
    ['explore', '探索寻宝', '任务 NPC 所在区域',
      '接任务的 NPC 悬赏找一件东西；物品被藏在他所在区域的一间随机房间里，要在房间里 search 到。'],
    ['capture', '追杀', '西域三个地点',
      '三个目标依次躲在西域；每打听一次才拿到下一个人的位置和击杀标记，按顺序杀；提前杀没有奖励。'],
    ['judge', '调解纠纷', '西域',
      '两个 NPC 在西域争执；请泰山的「铁面判官」单正跟着你走（最多 240 秒）到现场调解。'],
    ['shen', '飞贼／反贼', '西域',
      '西域随机刷出一个飞贼或反贼；找到并杀掉。杀飞贼加侠义，杀反贼扣侠义，两者都给阅历和威望。'],
    ['supply', '供货', '固定收货点',
      '指定地点的 NPC 急需 3–8 件某种货物；凑齐同样的东西交给他，按你的经验折算奖励。'],
  ];
  const supplyDaemon = daemon('supply');
  const rcv = /mapping\s+rcv_npcs\s*=\s*\(\[([\s\S]*?)\]\)/.exec(supplyDaemon);
  const supplyPlaces = rcv ? (rcv[1].match(/"[^"]+"\s*:/g) || []).length : 0;
  const types = spec.map(([id, name, where, how]) => {
    const c = clone(id), d = daemon(id);
    const live = at(c, /set\("live_time",\s*(\d+)\)/, 0);
    const cap = at(d, /sizeof\(children\("[^"]+"\)\)\s*>\s*(\d+)/, 0);
    const spawn = [at(d, /set_heart_beat\((\d+)\s*\+\s*random/, 0), at(d, /set_heart_beat\(\d+\s*\+\s*random\((\d+)\)/, 0)];
    let reward = '', gate = '';
    if (id === 'search') {
      const gold = at(c, /money\/gold"\)[\s\S]{0,80}?set_amount\((\d+)\)/, 2);
      reward = gold + ' 两黄金；经验 ' + rng(qpair(c, 'exp')) + '、潜能 ' + rng(qpair(c, 'pot')) + '、阅历 ' + rng(qpair(c, 'score')) + '；另有按积分折算的额外奖励';
    } else if (id === 'deliver') {
      const amt = eqpair(d, 'amount');
      const halve = [...c.matchAll(/combat_exp"\)\s*>\s*(\d+)/g)].map((m) => +m[1]);
      reward = '每交 1 件：经验 ' + rng(eqpair(c, 'exp')) + '、潜能 ' + rng(eqpair(c, 'pot')) + '、阅历 ' + rng(eqpair(c, 'score')) + '（按件数乘算）；银子按件数再随机 +0–2 两。' +
        (halve.length ? '经验 >' + (halve[0] / 10000) + ' 万 / >' + (halve[1] / 10000) + ' 万时各减半一次。' : '') +
        '一批 ' + amt[0] + '–' + (amt[0] + amt[1] - 1) + ' 件。';
      gate = '江湖阅历 ≥' + at(c, /query\("score"\)\s*<\s*(\d+)/, 1000);
    } else if (id === 'explore') {
      const gold = at(c, /money\/gold"\)[\s\S]{0,80}?set_amount\((\d+)\)/, 1);
      reward = '交回悬赏物：' + gold + ' 两黄金 + 经验 ' + rng(eqpair(c, 'exp')) + '、潜能 ' + rng(eqpair(c, 'pot')) + '、阅历 ' + rng(eqpair(c, 'score')) + '、威望 ' + rng(eqpair(c, 'weiwang')) +
        '；先打听再去找到时，找到的那一刻另给经验 100–119、潜能 30–49、阅历 5–8。';
      gate = '江湖阅历 ≥' + at(c, /query\("score"\)\s*<\s*(\d+)/, 2000);
    } else if (id === 'capture') {
      const targets = [1, 2, 3].map((n) => {
        const s = read('kungfu/class/generate/capturenpc' + n + '.c');
        const rev = (key) => { const m = new RegExp(key + '\\s*=\\s*random\\((\\d+)\\)\\s*\\+\\s*(\\d+)').exec(s); return m ? [+m[2], +m[1]] : [0, 0]; };
        return { exp: rev('exp'), pot: rev('pot'), score: rev('sc'), weiwang: rev('ww') };
      });
      reward = '三个目标分别给：经验 ' + targets.map((t) => rng(t.exp)).join(' / ') + '；潜能 ' + targets.map((t) => rng(t.pot)).join(' / ') +
        '；阅历 ' + targets.map((t) => rng(t.score)).join(' / ') + '；威望 ' + targets.map((t) => rng(t.weiwang)).join(' / ');
    } else if (id === 'judge') {
      const s = read('kungfu/class/misc/shanzheng.c');
      reward = '经验 ' + rng(qpair(s, 'exp')) + '、潜能 ' + rng(qpair(s, 'pot')) + '、阅历 ' + rng(qpair(s, 'score')) + '、威望 ' + rng(qpair(s, 'weiwang')) + '；另有按威望折算的额外奖励';
      gate = '江湖威望 ≥' + at(s, /query\("weiwang"\)\s*<\s*(\d+)/, 5000);
    } else if (id === 'shen') {
      const s = read('kungfu/class/generate/shennpc.c');
      const rpair = (key) => {
        const m = new RegExp('"' + key + '"\\s*:\\s*random\\((\\d+)\\)\\s*\\+\\s*(\\d+)').exec(s);
        return m ? [+m[2], +m[1]] : [0, 0];
      };
      const sr = /-\s*random\((\d+)\)\s*-\s*(\d+)/.exec(s);
      const shenR = sr ? [+sr[2], +sr[1]] : [100, 100];
      reward = '杀飞贼：侠义 +' + rng(shenR) + '；杀反贼：侠义 −' + rng(shenR) +
        '；两者都给阅历 ' + rng(rpair('score')) + '、威望 ' + rng(rpair('weiwang'));
    } else if (id === 'supply') {
      const halve = [...c.matchAll(/combat_exp"\)\s*>\s*(\d+)/g)].map((m) => +m[1]);
      reward = '每交 1 件：经验 ' + rng(eqpair(c, 'exp')) + '、潜能 ' + rng(eqpair(c, 'pot')) + '、阅历 ' + rng(eqpair(c, 'score')) + '，另按物品价值付钱' +
        (halve.length ? '（经验 >' + (halve[0] / 10000) + ' 万 / >' + (halve[1] / 10000) + ' 万时各减半一次）' : '') + '。';
      if (!cap) where = '各城固定收货人（' + supplyPlaces + ' 处）';
    }
    return { id, name, where, how, live, cap, spawn, reward, gate, file: 'clone/quest/' + id + '.c', daemon: 'adm/daemons/quest/' + id + '.c' };
  });
  return {
    types,
    rumorPct: 20,
    supplyPlaces,
    source: 'adm/daemons/quest/*.c（生成间隔与同时上限）、clone/quest/*.c（时限、流程与奖励）、kungfu/class/generate/capturenpc1–3.c、kungfu/class/misc/shanzheng.c、kungfu/class/generate/shennpc.c',
  };
}

// 丹药/药/食物：从 do_effect 里读出明确的回复、治疗、内力、经验、潜能效果。
function consumableTable(mudlibDir, items) {
  const read = (rel) => { try { return fs.readFileSync(path.join(mudlibDir, rel + '.c'), 'utf8'); } catch (e) { return ''; } };
  const val = (expr) => {
    const s = String(expr).trim();
    if (/^-?\d+$/.test(s)) return { n: +s };
    let m = /^(\d+)\s*\+\s*random\((\d+)\)$/.exec(s);
    if (m) return { n: +m[1], rand: +m[2] };
    m = /^random\((\d+)\)\s*\+\s*(\d+)$/.exec(s);
    if (m) return { n: +m[2], rand: +m[1] };
    if (/max_(qi|jing|neili|jingli)/.test(s)) return { cap: true };
    if (/num\d|var/.test(s)) return { v: true };
    return { raw: s.replace(/\s+/g, ' ').slice(0, 48) };
  };
  const out = [];
  for (const [f, it] of Object.entries(items)) {
    const src = read(f);
    if (!/int\s+do_effect\s*\(/.test(src)) continue;
    const eff = [];
    const push = (k, t, expr) => {
      const v = val(expr);
      eff.push({ k, t, ...v });
    };
    for (const m of src.matchAll(/receive_heal\(\s*"(qi|jing)"\s*,\s*([^;]+)\)\s*;/g)) push('heal', m[1], m[2]);
    for (const m of src.matchAll(/receive_curing\(\s*"(qi|jing)"\s*,\s*([^;]+)\)\s*;/g)) push('cure', m[1], m[2]);
    for (const m of src.matchAll(/add\(\s*"(neili|max_neili|jingli|max_jingli|combat_exp|potential|shen|score|weiwang)"\s*,\s*([^;]+)\)\s*;/g)) push(m[1], '', m[2]);
    if (!eff.length) continue;
    // 只保留能读出数字或「按上限」的效果；纯变量/公式的不进表，避免把未解析写成已确认。
    const shown = eff.filter((e) => e.n != null || e.cap);
    if (!shown.length) continue;
    const cd = /last_eat[^;]*?<\s*(\d+)/.exec(src);
    const busy = /start_busy\((\d+)\)/.exec(src);
    const cdv = cd ? +cd[1] : 0, bv = busy ? +busy[1] : 0;
    const key = it.name + '|' + JSON.stringify(shown) + '|' + cdv + '|' + bv;
    const hit = out.find((x) => x.key === key);
    if (hit) { hit.dupes++; continue; }
    out.push({ f, name: it.name, eff: shown, cooldown: cdv, busy: bv, dupes: 1, key });
  }
  return out.sort((a, b) => a.name.localeCompare(b.name, 'zh')).map(({ key, ...x }) => x);
}

export async function genWiki({ driverDir, mudlibDir, config = 'config.zj', title = '' }) {
  const raw = await dump({ driverDir, mudlibDir, config });
  const resetSec = (() => {
    try { const m = /time to reset\s*:\s*(\d+)/.exec(fs.readFileSync(path.join(mudlibDir, config), 'utf8')); return m ? +m[1] : null; } catch (e) { return null; }
  })();
  const regionName = regionNames(mudlibDir);

  // rooms
  const rooms = {};
  for (const r of raw.room) {
    const f = norm(r.f);
    const ex = {};
    for (const [d, to] of Object.entries(r.e || {})) ex[d] = norm(to);
    const desc = r.d && typeof r.d === 'object'
      ? Object.entries(r.d).map(([k, v]) => [plain(k), typeof v === 'string'
        ? boardText(plain(v)).replace(/^[^\n：:]{1,12}:[a-z][a-z0-9 _-]*$/gm, '').trim() : ''])
        .filter(([k, v]) => k && v).slice(0, 12)
      : [];
    const acts = Array.isArray(r.al) ? r.al.filter((x) => typeof x === 'string').map(plain).filter(Boolean).slice(0, 12) : [];
    rooms[f] = { s: plain(r.s), e: ex, n: Object.keys(r.n || {}).map(norm), nf: r.nf ? 1 : 0, o: r.o ? 1 : 0,
      lg: boardText(plain(r.long || '')), d: desc, al: acts };
  }
  // 出门被挡：valid_leave 里按方向 notify_fail 的规矩（门在、路也在，但走过去会被拦）
  function leaveGuards(mudlibDir, rooms) {
    const out = {};
    for (const f of Object.keys(rooms)) {
      let src;
      try { src = fs.readFileSync(path.join(mudlibDir, f + '.c'), 'utf8'); } catch { continue; }
      const i = src.indexOf('valid_leave');
      if (i < 0) continue;
      const body = src.slice(i, i + 2400);
      const re = /return\s+notify_fail\s*\(\s*"((?:[^"\\]|\\.){2,90})"/g;
      const list = [];
      let m;
      while ((m = re.exec(body))) {
        // 往前找最近的带 dir 的判断，条件就在那一行附近
        const pre = body.slice(Math.max(0, m.index - 260), m.index);
        // 只看这一条判断，别把上一句的条件算进来
        const k = pre.lastIndexOf('if');
        const seg = k >= 0 ? pre.slice(k) : pre;
        const ds = [...seg.matchAll(/dir\s*(==|!=)\s*"(\w+)"/g)];
        if (!ds.length) continue;
        const msg = m[1].replace(/\\n/g, ' ').replace(/\\"/g, '"').trim();
        const d = [...new Set(ds.map((x) => (x[1] === '==' ? x[2] : '!' + x[2])))];
        const r = [];
        const ex = /combat_exp[^;]{0,24}?<\s*(\d+)/.exec(seg);
        if (ex) r.push('经验 ' + ex[1] + ' 以上');
        const fam = /family_name"?\]?\s*!=\s*"([^"]+)"/.exec(seg);
        if (fam) r.push(fam[1] + '弟子');
        const sk = /query_skill\s*\(\s*"([\w-]+)"\s*\)\s*<\s*(\d+)/.exec(seg);
        if (sk) r.push(sk[1] + ' ' + sk[2] + ' 级以上');
        const ag = /query\s*\(\s*"age"\s*\)\s*<\s*(\d+)/.exec(seg);
        if (ag) r.push('年龄 ' + ag[1] + ' 以上');
        // 没写数字条件时，按原话归一类，玩家至少知道是被谁挡的、还是根本不该走
        const gkind = r.length ? 'req'
          : /时间|开放|营业|打烊|时辰|关闭|点开/.test(msg) ? 'time'
          : /毒|水|自杀|危险|摔|掉下去|深坑/.test(msg) ? 'hazard'
          : /弟子|客人|本店|本馆|本派|本门|公爷|女孩子|大老爷们|官|歹人/.test(msg) ? 'role'
          : /拦住|一拦|挡住|止步|别乱走|别乱逛|喝道|大吼|放肆|请回|不能进|想偷/.test(msg) ? 'guard'
          : 'other';
        const wm = /^([\u4e00-\u9fa5]{2,4})(伸手)?(一把)?(拦住|挡住|喝道|大吼)/.exec(msg);
        if (!list.some((x) => x.m === msg)) list.push({ d, m: msg, r: r.slice(0, 2), k: gkind, w: wm ? wm[1] : '' });
      }
      if (list.length) out[f] = list.slice(0, 6);
    }
    return out;
  }

  // where each npc / item stands
  const npcAt = {}, itemAt = {};
  for (const [f, r] of Object.entries(rooms)) for (const o of r.n) (npcAt[o] ||= []).push(f), (itemAt[o] ||= []).push(f);
  // 运行时 dump 里，少数房间的对象列表会漏（例如克隆失败或随机初始化），导致同一个静态 NPC 时有时无。
  // 房间源码 set("objects", ...) 里写死的对象是房间加载时必刷的，补进来避免出处抖动。
  const sobj = staticRoomObjects(mudlibDir, rooms);
  for (const [f, cnt] of Object.entries(sobj.counts)) rooms[f].oc = cnt;
  for (const [f, list] of Object.entries(sobj.fixed)) {
    for (const o of list) {
      if (!(npcAt[o] ||= []).includes(f)) npcAt[o].push(f);
      if (!(itemAt[o] ||= []).includes(f)) itemAt[o].push(f);
    }
  }
  // 随机出现的对象：dump 抓到的只是这次抽中的样本，从固定位置里拿掉，改记「可能在这里随机刷新」。
  for (const [f, list] of Object.entries(sobj.rand)) {
    for (const o of rooms[f].n) if (list.includes(o)) {
      if (npcAt[o]) npcAt[o] = npcAt[o].filter((x) => x !== f);
      if (itemAt[o]) itemAt[o] = itemAt[o].filter((x) => x !== f);
    }
    rooms[f].rn = list;
  }
  const npcRandAt = {}, itemRandAt = {};
  for (const [f, list] of Object.entries(sobj.rand)) for (const o of list) (npcRandAt[o] ||= []).push(f), (itemRandAt[o] ||= []).push(f);

  // 特殊进出：房间源码里 add_action 的指令会开出口（knock gate → 开 east）或直接把人挪走（enter dong）
  const xe = actionEdges(mudlibDir, rooms);
  const howIn = transferEdges(mudlibDir, rooms);
  const arranged = arrangedEdges(mudlibDir, rooms);
  const scan = gatedEdges(mudlibDir, rooms);
  const gated = scan.gated, arena = scan.arena;
  const lv = leaveGuards(mudlibDir, rooms);
  for (const f in lv) rooms[f].lv = lv[f];
  const xSkipped = xe.__skipped; delete xe.__skipped;
  for (const f in xe) rooms[f].x = xe[f];

  // shortest walk from a fly point to every room
  const fly = flyPoints(mudlibDir).filter((p) => rooms[p.room]);
  const route = {};
  {
    const q = [];
    for (const p of fly) if (!route[p.room]) { route[p.room] = { from: p.key, prev: null, d: null, len: 0 }; q.push(p.room); }
    for (let i = 0; i < q.length; i++) {
      const cur = q[i];
      const edges = Object.entries(rooms[cur].e).map(([d, to]) => [[d], to]);
      for (const x of rooms[cur].x || []) edges.push([x.d ? [x.c, x.d] : [x.c], x.t]);
      for (const [d, to] of edges) {
        if (!rooms[to] || route[to]) continue;
        route[to] = { from: route[cur].from, prev: cur, d, len: route[cur].len + 1 };
        q.push(to);
      }
    }
  }
  const pathTo = (f) => {
    const r = route[f];
    if (!r) return null;
    const steps = [];
    for (let c = f; route[c] && route[c].prev; c = route[c].prev) steps.unshift(...route[c].d);
    return { fly: r.from, steps };
  };
  // 绕开「会被拦下的门」的走法：同样的图，只是不走那些方向
  const route2 = {};
  {
    const q = [];
    for (const p of fly) if (!route2[p.room]) { route2[p.room] = { from: p.key, prev: null, d: null, len: 0 }; q.push(p.room); }
    for (let i = 0; i < q.length; i++) {
      const cur = q[i];
      const edges = Object.entries(rooms[cur].e).map(([d, to]) => [[d], to]);
      for (const x of rooms[cur].x || []) edges.push([x.d ? [x.c, x.d] : [x.c], x.t]);
      for (const [d, to] of edges) {
        if (!rooms[to] || route2[to]) continue;
        const dir = d[d.length - 1];
        if ((rooms[cur].lv || []).some((g) => g.d.indexOf(dir) >= 0)) continue; // 这条会被拦，绕开
        route2[to] = { from: route2[cur].from, prev: cur, d, len: route2[cur].len + 1 };
        q.push(to);
      }
    }
  }
  const pathAlt = (f) => {
    const r = route2[f];
    if (!r) return null;
    const steps = [];
    for (let c = f; route2[c] && route2[c].prev; c = route2[c].prev) steps.unshift(...route2[c].d);
    return { fly: r.from, steps };
  };

  // 路线上会把人拦下来的地方（房间的 valid_leave 管着这一方向）
  const pathWarn = (f) => {
    if (!route[f]) return null;
    const chain = [];
    for (let c = f; route[c] && route[c].prev; c = route[c].prev) chain.unshift(c);
    const warn = [];
    let idx = 0;
    for (let i = 1; i < chain.length; i++) {
      const from = chain[i - 1], to = chain[i];
      const d = route[to].d;
      const dir = d[d.length - 1];
      const g = (rooms[from].lv || []).filter((x) => x.d.indexOf(dir) >= 0);
      if (g.length) {
        warn.push({
          s: idx + 1,
          at: from,
          m: g.map((x) => x.m),
          r: g.map((x) => x.r || []),
          k: g[0].k || '',
          w: g[0].w || '',
        });
      }
      idx += d.length;
    }
    return warn.length ? warn.slice(0, 4) : null;
  };

  // 有些 NPC／物品在生成时随机取名（巡捕、镖师、随机秘籍一类），百科里读到的是
  // 生成时的那个名字，标一下免得让人以为是数据错了。但不能只看 set_name( 的写法：
  // set_name(变量) 可能赋的是固定值，从不写 set_name 的文件也不一定随机。
  // 这里读实际赋值、宏和同一文件里 include 的头文件，分开「每次随机」「按等级换」。
  const nameCache = new Map();
  const stripComments = (s) => s.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/\/\/[^\n]*/g, ' ');
  const setNameCalls = (src) => {
    const out = [];
    const re = /(?:^|[^\w>.])set_name\s*\(/g;
    let m;
    while ((m = re.exec(src))) {
      const start = m.index + m[0].length;
      let d = 1, i = start;
      while (i < src.length && d) { const c = src[i]; if (c === '(') d++; else if (c === ')') d--; i++; }
      if (d) break;
      const body = src.slice(start, i - 1), parts = [];
      let dep = 0, cur = '';
      for (const c of body) {
        if ('([{'.includes(c)) dep++;
        else if (')]}'.includes(c)) dep--;
        if (c === ',' && !dep) { parts.push(cur); cur = ''; } else cur += c;
      }
      parts.push(cur);
      const fm = [...src.slice(0, m.index).matchAll(/([A-Za-z_]\w*)\s*\([^;{}]*\)\s*\{/g)].pop();
      out.push({ arg: parts[0].trim().replace(/\s+/g, ' '), fn: fm ? fm[1] : '' });
    }
    return out;
  };
  const nameInfo = (f) => {
    if (nameCache.has(f)) return nameCache.get(f);
    let info = { rand: 0 };
    try {
      const file = path.join(mudlibDir, f + '.c');
      let src = stripComments(fs.readFileSync(file, 'utf8'));
      // 名字也可能写在同一个文件 include 进来的头文件里（结婚戒指就是），一起看。
      for (const inc of [...src.matchAll(/#include\s+"([^"]+)"/g)].map((m) => m[1])) {
        try {
          const p = inc.startsWith('/') ? path.join(mudlibDir, inc) : path.join(path.dirname(file), inc);
          src += '\n' + stripComments(fs.readFileSync(p, 'utf8'));
        } catch (e) {}
      }
      const defs = {};
      for (const m of src.matchAll(/^[ \t]*#define[ \t]+([A-Za-z_]\w*)[ \t]+([^\n]+)$/gm)) defs[m[1]] = m[2].trim();
      const assigns = (id) => [...src.matchAll(new RegExp('(?:^|[;{}\\s])' + id + '\\s*(?:\\+=|=)\\s*([^;]+);', 'g'))].map((m) => m[1]);
      const randomLike = (expr, seen = new Set()) => {
        let e = expr.trim().replace(/^\((.*)\)$/, '$1');
        for (let g = 0; defs[e] && g < 4; g++) e = defs[e].trim();
        if (/random\s*\(|(?:generate|get)_cn_name\s*\(/.test(e)) return true;
        if (/^[A-Za-z_]\w*$/.test(e)) {
          if (seen.has(e)) return false;
          seen.add(e);
          return assigns(e).some((x) => randomLike(x, new Set(seen)));
        }
        const idx = /^([A-Za-z_]\w*)\s*\[([\s\S]+)\]$/.exec(e);
        if (idx) {
          if (seen.has(idx[1])) return false;
          seen.add(idx[1]);
          if (randomLike(idx[2], new Set(seen))) return true;
          return randomLike(idx[1], new Set(seen));
        }
        const parts = e.split('+');
        return parts.length > 1 && parts.some((x) => randomLike(x, new Set(seen)));
      };
      const calls = setNameCalls(src);
      const byRandom = calls.find((c) => randomLike(c.arg));
      const hasLiteral = calls.some((c) => /^[@"]/.test(c.arg));
      const onlyQuery = calls.length && calls.every((c) => /^query\s*\(\s*["'](?:name|id)["']\s*\)$/.test(c.arg));
      if (byRandom) info = { rand: 1, why: /(?:generate|get)_cn_name/.test(byRandom.arg) ? 'cn' : 'random' };
      else if (!hasLiteral && /(?:generate|get)_cn_name\s*\(/.test(src)) info = { rand: 1, why: 'cn' };
      else if (!hasLiteral && (onlyQuery || !calls.length) && /generate\/chinese|CLASS_D\(\s*["']generate["']\s*\)\s*\+\s*["']\/chinese/.test(src)) info = { rand: 1, why: 'cn' };
      // 有的文件 create() 里名字固定，到 init_data(level) 才按等级段换成 names[level-1]。
      else if (calls.some((c) => c.fn && c.fn !== 'create' && /^[A-Za-z_]\w*\s*\[/.test(c.arg))) info = { rand: 1, why: 'level' };
    } catch (e) { info = { rand: 0 }; }
    nameCache.set(f, info);
    return info;
  };

  // 有些 NPC 的门派也是 create() 里 random 分的（generate/chinese 的 setup_family）：
  // 名字固定也照样每次构建换门派，不能算进门派名单。
  const randFamCache = new Map();
  const randFam = (f) => {
    if (randFamCache.has(f)) return randFamCache.get(f);
    let v = 0;
    try {
      const src = fs.readFileSync(path.join(mudlibDir, f + '.c'), 'utf8');
      v = /setup_family\s*\(/.test(src) ||
          /generate\/chinese/.test(src) ||
          /CLASS_D\(\s*["']generate["']\s*\)\s*\+\s*["']\/chinese/.test(src) ? 1 : 0;
    } catch (e) { v = 0; }
    randFamCache.set(f, v);
    return v;
  };

  // 有些 NPC 的属性是 create() 里 random() 出来的（卧龙堡的教头、总管，屠龙岛的
  // 元广波等），dump 只拿到生成那一次的数，不能当成固定值。能看懂简单写法就给个区间。
  // 只认 NPC 自己 create() 里的 set()，不认 ob->set() 这类改别人的写法。
  const rangeCache = new Map();
  const parseRange = (expr) => {
    const e = String(expr || '').replace(/\s+/g, '');
    let a, b, r;
    if ((r = /^(\d+)\+random\((\d+)\)$/.exec(e))) { a = +r[1]; b = a + +r[2] - 1; }
    else if ((r = /^random\((\d+)\)\+(\d+)$/.exec(e))) { a = +r[2]; b = a + +r[1] - 1; }
    else if ((r = /^random\((\d+)\)$/.exec(e))) { a = 0; b = +r[1] - 1; }
    return b >= a ? [a, b] : null;
  };
  const rangeOf = (f, key) => {
    const ck = 'set:' + key + '|' + f;
    if (rangeCache.has(ck)) return rangeCache.get(ck);
    let out = null;
    try {
      const src = fs.readFileSync(path.join(mudlibDir, f + '.c'), 'utf8');
      const m = new RegExp('(?<!->)\\bset\\s*\\(\\s*"' + key + '"\\s*,\\s*([^;]+?)\\)\\s*;').exec(src);
      if (m) out = parseRange(m[1]);
    } catch (e) { /* 读不到就不标 */ }
    rangeCache.set(ck, out);
    return out;
  };
  const skillRangeOf = (f, skill) => {
    const ck = 'set_skill:' + skill + '|' + f;
    if (rangeCache.has(ck)) return rangeCache.get(ck);
    let out = null;
    try {
      const src = fs.readFileSync(path.join(mudlibDir, f + '.c'), 'utf8');
      const m = new RegExp('(?<!->)\\bset_skill\\s*\\(\\s*"' + skill.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '"\\s*,\\s*([^;]+?)\\)\\s*;').exec(src);
      if (m) out = parseRange(m[1]);
    } catch (e) { /* 读不到就不标 */ }
    rangeCache.set(ck, out);
    return out;
  };
  const expRangeOf = (f) => rangeOf(f, 'combat_exp');

  // 少数秘籍在 create() 里随机挑一门功夫（wuji1–4、石板、六脉神剑谱）或按角色状态换功夫
  // （易筋经），运行时只能看到挑中的那门。从源码里找出候选，资料才能把这本秘籍算到每一门名下。
  const bookChoiceCache = new Map();
  const srcFuncBody = (src, name) => {
    const m = new RegExp('\\b(?:void|int|string|mixed|object|varargs\\s+\\w+)\\s+' + name + '\\s*\\([^)]*\\)\\s*\\{').exec(src);
    if (!m) return '';
    let i = m.index + m[0].length, depth = 1;
    for (; i < src.length && depth; i++) {
      const c = src[i];
      if (c === '"') { for (i++; i < src.length && src[i] !== '"'; i++) if (src[i] === '\\') i++; }
      else if (c === '{') depth++;
      else if (c === '}') depth--;
    }
    return src.slice(m.index + m[0].length, i - 1);
  };
  const bookChoices = (f) => {
    if (bookChoiceCache.has(f)) return bookChoiceCache.get(f);
    let out = null;
    try {
      const src = fs.readFileSync(path.join(mudlibDir, f + '.c'), 'utf8');
      const blkM = /set\s*\(\s*"skill"\s*,\s*\(\[([\s\S]*?)\]\)\s*\)/.exec(src);
      if (blkM) {
        const blk = blkM[1];
        const numIn = (k) => { const m = new RegExp('"' + k + '"\\s*:\\s*(\\d+)').exec(blk); return m ? +m[1] : null; };
        let list = [], titles = [];
        const nm = /"name"\s*:\s*(?:"([^"]+)"|([A-Za-z_]\w*)\s*\[|\(\s*:\s*(\w+)\s*:\s*\))/.exec(blk);
        if (nm && nm[2]) {
          const arr = new RegExp('string\\s*\\*\\s*' + nm[2] + '\\s*=\\s*\\(\\{([\\s\\S]*?)\\}\\)').exec(src);
          if (arr) {
            list = [...arr[1].matchAll(/"([\w-]+)"/g)].map((x) => x[1]);
            const ta = /string\s*\*\s*titles\s*=\s*\(\{([\s\S]*?)\}\)/.exec(src);
            titles = ta ? [...ta[1].matchAll(/"([^"]+)"/g)].map((x) => x[1]) : [];
            if (titles.length !== list.length) titles = [];
          }
        } else if (nm && nm[3]) {
          const body = srcFuncBody(src, nm[3]);
          list = [...body.matchAll(/return\s+"([\w-]+)"\s*;/g)].map((x) => x[1]);
          const sub = /SKILL_D\(\s*"([^"]+)"\s*\)\s*->\s*query_sub_skills\(\)/.exec(body);
          if (sub) {
            try {
              const skSrc = fs.readFileSync(path.join(mudlibDir, 'kungfu/skill', sub[1] + '.c'), 'utf8');
              const sm = /mapping\s+sub_skills\s*=\s*\(\[([\s\S]*?)\]\)/.exec(skSrc);
              if (sm) list.push(...[...sm[1].matchAll(/"([\w-]+)"\s*:/g)].map((x) => x[1]));
            } catch (e) { /* 读不到就不补 */ }
          }
        }
        list = [...new Set(list)];
        if (list.length > 1) out = { skills: list, titles, min: numIn('min_skill'), max: numIn('max_skill'), exp: numIn('exp_required') };
      }
    } catch (e) { /* 读不到就不标 */ }
    bookChoiceCache.set(f, out);
    return out;
  };

  // 秘籍的研读门槛：经验、每行精神、难度、先会哪门功夫。
  // 有些字段写成 (: 函数 :)，函数里按角色状态返回不同数；这里记下函数名和函数里出现过的最大门槛，
  // 页面会说明「函数判定」，不把某一次的返回值当成固定要求。
  const bookMetaCache = new Map();
  const bookSourceMeta = (f) => {
    if (bookMetaCache.has(f)) return bookMetaCache.get(f);
    let out = null;
    try {
      const src = fs.readFileSync(path.join(mudlibDir, f + '.c'), 'utf8');
      const blkM = /set\s*\(\s*"skill"\s*,\s*\(\[([\s\S]*?)\]\)\s*\)/.exec(src);
      if (blkM) {
        const blk = blkM[1];
        const rawVal = (k) => {
          const m = new RegExp('"' + k + '"\\s*:\\s*([^,\\n]+)').exec(blk);
          return m ? m[1].trim() : '';
        };
        const parseVal = (raw) => {
          if (!raw) return null;
          let m = /^(\d+)$/.exec(raw);
          if (m) return { v: +m[1] };
          m = /^\(\s*:\s*([\w-]+)\s*:\s*\)$/.exec(raw);
          if (m) {
            const body = srcFuncBody(src, m[1]);
            const ns = [...body.matchAll(/return\s+(\d+)\s*;/g)].map((x) => +x[1]);
            return { fn: m[1], v: ns.length ? Math.max(...ns) : null };
          }
          return null;
        };
        out = { exp: parseVal(rawVal('exp_required')), jing: parseVal(rawVal('jing_cost')), diff: parseVal(rawVal('difficulty')), need: {} };
        const needM = /"need"\s*:\s*\(\[([\s\S]*?)\]\)/.exec(blk);
        if (needM) {
          for (const m of needM[1].matchAll(/"([\w-]+)"\s*:\s*([^,\n]+)/g)) {
            const p = parseVal(m[2].trim());
            if (p) out.need[m[1]] = p;
          }
        }
      }
    } catch (e) { /* 读不到就不标 */ }
    bookMetaCache.set(f, out);
    return out;
  };

  // npcs
  const npcs = {};
  for (const n of raw.npc) {
    const f = norm(n.f);
    const sk = {};
    for (const [k, v] of Object.entries(n.sk || {})) if (typeof v === 'number') sk[k] = v;
    const skRange = {};
    for (const k of Object.keys(sk)) { const r = skillRangeOf(f, k); if (r) skRange[k] = r; }
    // 有 attempt_apprentice 不等于会收徒：很多人的这个函数只写了一句「我不收弟子」。
    // teach = 真的会收（源码里有 recruit）；appNo = 有这个函数但只拒绝。
    const appt = n.teach ? apprenticeAccepts(mudlibDir, f) : 0;
    const ni = nameInfo(f);
    npcs[f] = {
      name: plain(n.name), id: (n.ids || [])[0] || '', nick: plain(n.nick), title: titleText(n.title), rand: ni.rand, randWhy: ni.rand ? ni.why : undefined, randFam: randFam(f),
      gender: typeof n.gender === 'string' ? n.gender : '', age: num(n.age), ageRange: rangeOf(f, 'age'), exp: num(n.exp), expRange: expRangeOf(f), qi: num(n.qi), qiRange: rangeOf(f, 'max_qi'), jing: num(n.jing), jingRange: rangeOf(f, 'max_jing'), neili: num(n.neili), neiliRange: rangeOf(f, 'max_neili'),
      shen: num(n.shen), long: plain(n.long),
      fam: n.fam && typeof n.fam.n === 'string' ? { n: plain(n.fam.n), g: num(n.fam.g), t: titleText(n.fam.t) } : null,
      sk, skRange, map: n.map && typeof n.map === 'object' ? n.map : {},
      teachFn: n.teach ? 1 : 0, teach: n.teach && appt !== 0 ? 1 : 0, appNo: n.teach && appt === 0 ? 1 : 0,
      learnSk: n.lt ? learnSkills(mudlibDir, f) : [], learnGate: n.lt ? learnFamily(mudlibDir, f) : '',
      lt: n.lt ? learnOpen(mudlibDir, f) : 0,
      sell: (n.sell || []).filter((x) => typeof x === 'string').map(norm),
      sellPrice: Object.fromEntries(Object.entries(n.sell_price && typeof n.sell_price === 'object' ? n.sell_price : {})
        .filter(([, v]) => typeof v === 'number' && v > 0).map(([k, v]) => [norm(k), v])),
      inv: (n.inv || []).map(norm),
      chat: (n.chat || []).filter((x) => typeof x === 'string').map((x) => plain(x).replace(/\$[Nn]/g, '')).filter(Boolean).slice(0, 40),
      ask: Object.entries(n.ask || {}).filter(([k]) => typeof k === 'string' && k.length < 20)
        .map(([k, v]) => [plain(k), typeof v === 'string' ? plain(v) : '']).slice(0, 40),
      at: npcAt[f] || [], randAt: npcRandAt[f] || [],
    };
  }
  // items
  const items = {};
  for (const it of raw.item) {
    const f = norm(it.f);
    const ni = nameInfo(f);
    const bookRaw = it.skill && typeof it.skill === 'object' ? it.skill : null;
    const choice = bookRaw ? bookChoices(f) : null;
    const bookMeta = bookRaw ? bookSourceMeta(f) : null;
    const bookName = bookRaw && typeof bookRaw.name === 'string' ? bookRaw.name : (choice ? choice.skills[0] : '');
    items[f] = {
      name: plain(it.name), ids: Array.isArray(it.ids) ? it.ids.map(plain).filter(Boolean) : [],
      rand: ni.rand, randWhy: ni.rand ? ni.why : undefined, unit: plain(it.unit), value: num(it.value), w: num(it.w), long: plain(it.long),
      book: bookName ? { s: bookName, min: num(bookRaw && bookRaw.min_skill != null ? bookRaw.min_skill : choice && choice.min),
        max: num(bookRaw && bookRaw.max_skill != null ? bookRaw.max_skill : choice && choice.max),
        exp: num(bookMeta && bookMeta.exp ? bookMeta.exp.v : (bookRaw && bookRaw.exp_required != null ? bookRaw.exp_required : choice && choice.exp)),
        ...(bookMeta && bookMeta.exp && bookMeta.exp.fn ? { expFn: bookMeta.exp.fn } : {}),
        ...(bookMeta && bookMeta.jing && bookMeta.jing.v != null ? { jing: bookMeta.jing.v } : {}),
        ...(bookMeta && bookMeta.diff && bookMeta.diff.v != null ? { diff: bookMeta.diff.v } : {}),
        ...(bookMeta && Object.keys(bookMeta.need).length ? { need: bookMeta.need } : {}),
        ...(choice ? { many: choice.skills, titles: choice.titles } : {}) } : null,
      wp: it.wp && typeof it.wp === 'object' ? it.wp : null, ap: it.ap && typeof it.ap === 'object' ? it.ap : null,
      // dmg/arm = 武器伤害区间、防具防御区间（面板排名用）
      dmg: it.wp && typeof it.wp === 'object' ? [num(it.wp.damage), num(it.wp.damage2)] : null,
      arm: it.ap && typeof it.ap === 'object' ? num(it.ap.armor) : null,
      skt: typeof it.skt === 'string' ? it.skt : '', at: typeof it.at === 'string' ? it.at : '',
      food: num(it.food), water: it.water && typeof it.water === 'object' ? 1 : 0,
      sold: [], carried: [], found: itemAt[f] || [], randFound: itemRandAt[f] || [], drop: [],
    };
  }
  // 房间／人物里的随机产出池：new(DAN_DIR + NORMAL_LIST[random(...)]) / new(SM_LIST[random(...)])
  // 只收物品文件，NPC 刷新池不算；概率和前提仍要看源码。
  const randomItemPool = (src, file) => {
    if (src.indexOf('random') < 0 || src.indexOf('new(') < 0) return [];
    const dir = path.posix.dirname(file);
    const defs = {};
    for (const m of src.matchAll(/#define\s+(\w+)\s+"([^"]*\/)"/g)) defs[m[1]] = m[2];
    const hit = new Set();
    const capOf = (name) => [...src.matchAll(new RegExp('\\b' + name + '\\s*=\\s*\\(\\{([\\s\\S]*?)\\}\\)', 'g'))]
      .sort((a, b) => b[1].length - a[1].length)[0];
    const pool = (prefix, arrName) => {
      // 注释掉的旧名单也符合写法，取最长的那一份（真的名单总比注释长）
      const cap = capOf(arrName);
      if (!prefix || !cap) return;
      for (const lit of cap[1].matchAll(/"([\w\/.-]+)"/g)) hit.add(path.posix.normalize(prefix + lit[1]).replace(/\.c$/, ''));
    };
    for (const m of src.matchAll(/\bnew\s*\(\s*(?:(\w+)|"([^"]*\/)")\s*\+\s*(\w+)\s*\[\s*random/g)) pool(m[1] ? defs[m[1]] : m[2], m[3]);
    for (const m of src.matchAll(/\bnew\s*\(\s*(\w+)\s*\[\s*random/g)) {
      const cap = capOf(m[1]);
      if (!cap) continue;
      for (const lit of cap[1].matchAll(/(?:__DIR__\s*"([^"]+)"|"(\/[^"]+)")/g)) {
        hit.add(path.posix.normalize(lit[1] ? path.posix.join(dir, lit[1]) : lit[2]).replace(/\.c$/, ''));
      }
    }
    return [...hit].filter((x) => items[x]);
  };
  for (const f of Object.keys(rooms)) {
    let src;
    try { src = fs.readFileSync(path.join(mudlibDir, f + '.c'), 'utf8'); } catch (e) { continue; }
    const list = randomItemPool(src, f);
    if (list.length) { rooms[f].rand = list; for (const p of list) if (items[p]) items[p].randRoom = 1; }
  }
  // 会把自己摆进房间的物品（create 末尾 move("/d/...")）：克隆出来就落在那间房。
  // 密室里的玄铁匕首、真丝宝甲就是靠 visit 触发克隆后才出现在地上。
  for (const [f, it] of Object.entries(items)) {
    let src;
    try { src = fs.readFileSync(path.join(mudlibDir, f + '.c'), 'utf8'); } catch (e) { continue; }
    for (const m of src.matchAll(/\bmove\s*\(\s*(?:"(\/d\/[^"]+)"|__DIR__\s*"([^"]+)")\s*\)/g)) {
      const room = m[1] ? path.posix.normalize(m[1].replace(/\.c$/, '')) : path.posix.normalize(path.posix.join(path.posix.dirname(f), m[2].replace(/\.c$/, '')));
      if (!rooms[room]) continue;
      if (!it.found.includes(room)) it.found.push(room);
    }
  }
  // 房间在加载时按随机数把物品挪进自己（if (random(5)==0) "path"->move(this_object())）。
  for (const f of Object.keys(rooms)) {
    let src;
    try { src = fs.readFileSync(path.join(mudlibDir, f + '.c'), 'utf8'); } catch (e) { continue; }
    for (const m of src.matchAll(/"(\/[^"]+)"\s*->\s*move\(\s*this_object\(\)\s*\)/g)) {
      const before = src.slice(Math.max(0, m.index - 220), m.index);
      if (!/random\s*\(/.test(before)) continue;
      const p = path.posix.normalize(m[1].replace(/\.c$/, ''));
      if (!items[p]) continue;
      if (!(rooms[f].rn || []).includes(p)) (rooms[f].rn ||= []).push(p);
      if (!(items[p].randFound || []).includes(f)) items[p].randFound.push(f);
    }
  }
  for (const f of Object.keys(rooms)) {
    let src;
    try { src = fs.readFileSync(path.join(mudlibDir, f + '.c'), 'utf8'); } catch (e) { continue; }
    if (src.indexOf('resource/fish') < 0) continue;
    const fm = /set\s*\(\s*"resource\/fish"\s*,\s*\(\{([\s\S]{0,2000}?)\}\)\s*\)/.exec(src);
    if (!fm) continue;
    const dir = path.posix.dirname(f) + '/';
    const list = [...fm[1].matchAll(/__DIR__\s*"([^"]+)"|"(\/(?:clone|d|obj)\/[^"]+)"/g)]
      .map((k) => path.posix.normalize(k[1] ? dir + k[1] : k[2]).replace(/\.c$/, '')).filter((p) => items[p]);
    if (!list.length) continue;
    rooms[f].fish = [...new Set(list)];
    for (const p of rooms[f].fish) {
      const at = (items[p].fishAt ||= []);
      if (!at.includes(f)) at.push(f);
    }
  }
  for (const f of Object.keys(npcs)) {
    let src;
    try { src = fs.readFileSync(path.join(mudlibDir, f + '.c'), 'utf8'); } catch (e) { continue; }
    const list = randomItemPool(src, f);
    if (list.length) { npcs[f].randGives = list; for (const p of list) if (items[p]) items[p].randNpc = 1; }
  }
  // 商人源码里的货名有些已经过时（多写了一层 obj/，或物品文件被挪走）。
  // 游戏自己碰到找不到的货会跳过，百科也只把能对上物品文件的算作「出售」。
  const resolveRef = (p) => {
    if (items[p]) return p;
    const fixed = p.replace(/\/obj\/obj\//g, '/obj/');
    return items[fixed] ? fixed : '';
  };
  const staticCarry = carryTargets(mudlibDir, Object.keys(npcs));
  for (const [nf, n] of Object.entries(npcs)) {
    const sell = [], sellMissing = [], price = {};
    for (const s of n.sell) {
      const r = resolveRef(s);
      if (!r) { sellMissing.push(s); continue; }
      if (!sell.includes(r)) { sell.push(r); if (n.sellPrice[s] != null) price[r] = n.sellPrice[s]; }
    }
    n.sell = sell;
    n.sellPrice = price;
    n.sellMissing = sellMissing.length;
    // 随身带着的也可能是人物（马、宠物）：能找到人物页就别算成「对不上物品」
    const inv = [], invNpc = [];
    let invMissing = 0;
    for (const s of n.inv) {
      const r = resolveRef(s);
      if (r) inv.push(r);
      else {
        const fixed = s.replace(/\/obj\/obj\//g, '/obj/');
        if (npcs[s]) invNpc.push(s);
        else if (npcs[fixed]) invNpc.push(fixed);
        else invMissing++;
      }
    }
    // generate/* 是运行时克隆的模板，一次抓取只会采样到其中几个实例（capturenpc1/2、killed、receiver…），
    // 它们随机的随身武器不该成为某个具体克隆的固定记录；这里改用源码静态展开（含父类），结果稳定。
    const isGen = /^\/kungfu\/class\/generate\//.test(nf);
    n.inv = isGen ? [] : [...new Set(inv)];
    for (const s of staticCarry.get(nf) || []) {
      const r = resolveRef(s);
      if (r && !n.inv.includes(r)) n.inv.push(r);
    }
    if (invNpc.length && !isGen) n.invNpc = [...new Set(invNpc)];
    n.invMissing = isGen ? 0 : invMissing;
  }
  for (const [nf, n] of Object.entries(npcs)) {
    for (const s of n.sell) if (items[s]) items[s].sold.push(nf);
    for (const s of n.inv) if (items[s] && !items[s].carried.includes(nf)) items[s].carried.push(nf);
    if (!Array.isArray(n.drop)) n.drop = [];
  }
  // 谁倒下 / 打开会掉什么：扫源码里 new("/clone/...") 的物品
  for (const [nf, info] of Object.entries(dropItems(mudlibDir, Object.keys(npcs), new Set(Object.keys(items))))) {
    if (!npcs[nf]) continue;
    npcs[nf].drop = info.items;
    npcs[nf].dropCond = info.cond;
    for (const it of info.items) if (items[it]) { items[it].drop.push(nf); (items[it].dropCond ||= {})[nf] = info.cond[it] || ''; }
  }
  // 配药：药材 ⇄ 药方 互相反查
  const recipes = mixtures(mudlibDir, new Set(Object.keys(items)));
  for (const r of recipes) {
    if (items[r.f]) items[r.f].recipe = 1;
    for (const [h] of r.herbs) {
      const hk = Object.keys(items).find((k) => k.split('/').pop() === h);
      r.herbs2 = r.herbs2 || [];
      if (hk) { items[hk].use = items[hk].use || []; if (!items[hk].use.includes(r.f)) items[hk].use.push(r.f); r.herbs2.push([hk, r.herbs.find((x) => x[0] === h)[1]]); }
    }
  }
  for (const r of recipes) if (r.herbs2) r.herbs = r.herbs2;

  // 打开/砍开某个容器也会掉：物品文件自己也 new 东西（宝箱、尸块、鱼篓…）
  for (const [f, it] of Object.entries(items)) {
    const inner = innerItems(mudlibDir, f, new Set(Object.keys(items)));
    if (inner.length) it.inner = inner;
  }
  // skills
  const skills = {};
  for (const s of raw.skill) {
    // 源码里不少轻功的 valid_enable 同时接受 dodge 和 move；玩家指令只有「轻功」一种，
    // move 没有对应的 enable 种类，展示时并回 dodge，别把代码里的槽位名漏给玩家。
    const enable = [...new Set((s.enable || []).map((e) => (e === 'move' ? 'dodge' : e)))];
    skills[s.id] = {
      name: plain(s.name) || s.id, type: s.type, enable,
      pfm: (s.pfm || []).map((p) => { const w = p.split(/[\t ]/); return { id: w[0], name: plain(w.slice(1, -1).join('')) || ({ regenerate: '回精' })[w[0]] || w[0], k: w[w.length - 1] }; }),
      teach: [], learn: [], kt: [], know: 0, books: [],
    };
  }
  for (const [nf, n] of Object.entries(npcs)) for (const k of Object.keys(n.sk)) {
    if (!skills[k]) continue;
    skills[k].know++;
    if (n.teachFn && n.fam) skills[k].teach.push([nf, n.sk[k]]);
    // 不收徒、也不在门派里的师父（越女、姚春、厨娘…）：靠 recognize_apprentice 指定放行某几门。
    if (n.learnSk.includes(k) && !(n.teachFn && n.fam)) skills[k].learn.push([nf, n.sk[k]]);
  }
  // 做完任务才教的技能：recognize_apprentice 靠 can_learn 标记放行，签名不一定带 skill 参数，
  // 只按 skill 参数解析会漏（例如独臂神尼的神行百变）。
  for (const [nf, n] of Object.entries(npcs)) {
    let src = '';
    try { src = fs.readFileSync(path.join(mudlibDir, nf + '.c'), 'utf8'); } catch (e) { continue; }
    if (!src.includes('can_learn')) continue;
    for (const m of src.matchAll(/can_learn(?:_|\/)([\w-]+)(?:\/([\w-]+))?/g)) {
      const id = [m[1], m[2]].find((x) => x && skills[x]);
      if (!id) continue;
      const s = skills[id];
      if (s.teach.some(([f]) => f === nf) || s.learn.some(([f]) => f === nf)) continue;
      if (!s.kt.some(([f]) => f === nf)) s.kt.push([nf, n.sk[id] || 0]);
    }
  }
  // 云游仙人的 recognize_apprentice 只检查交钱标记、不写 skill 参数，解析器读不出具体技能；
  // 他 set_skill("fly", 600)，inquiry「御剑术」也写明可教，手动补这一条学习路径。
  if (skills['fly'] && npcs['/clone/npc/learn_fly'] && !skills['fly'].learn.some(([f]) => f === '/clone/npc/learn_fly'))
    skills['fly'].learn.push(['/clone/npc/learn_fly', npcs['/clone/npc/learn_fly'].sk['fly']]);
  for (const s of Object.values(skills)) { s.teach.sort((a, b) => b[1] - a[1]); s.learn.sort((a, b) => b[1] - a[1]); s.kt.sort((a, b) => b[1] - a[1]); }
  for (const [f, it] of Object.entries(items)) {
    if (!it.book) continue;
    for (const k of new Set([it.book.s, ...(it.book.many || [])])) if (skills[k] && !skills[k].books.includes(f)) skills[k].books.push(f);
  }

  // 拜师条件（静态解析源码）
  const skName = (k) => (skills[k] && skills[k].name) || k;
  for (const [nf, n] of Object.entries(npcs)) if (n.teach) {
    const rc = recruitInfo(mudlibDir, nf, skName);
    if (rc && (rc.req.length || rc.said.length || rc.daily || rc.none)) n.rc = rc;
  }

  // 任务：师门任务由谁发（questd 的 mlist）、跑腿任务的收货人和货物（quest/supply.c）
  const quests = { families: [], supplies: { objs: [], rcv: [] }, rewards: [], rare: [], skillRewards: [] };
  try {
    const qd = fs.readFileSync(path.join(mudlibDir, 'adm/daemons/questd.c'), 'utf8');
    const m = qd.match(/mapping\s+mlist\s*=\s*\(\[([\s\S]*?)\]\)/);
    if (m) {
      for (const line of m[1].split('\n')) {
        const q = line.match(/"([^"]+)"\s*:\s*CLASS_D\("([^"]+)"\)\s*\+\s*"([^"]+)"/);
        if (q) quests.families.push({ fam: q[1], file: '/kungfu/class/' + q[2] + q[3] });
      }
    }
    // 第 50 轮师门奖励：97% 从 ob_list 出，3% 从 ob_list1 出；第 1000 轮另有固定九转金丹。
    for (const [name, dst, rare] of [['ob_list', 'rewards', 0], ['ob_list1', 'rare', 1]]) {
      const a = qd.match(new RegExp('string\\s+\\*' + name + '\\s*=\\s*\\(\\{([\\s\\S]*?)\\}\\)'));
      if (!a) continue;
      const seen = new Set();
      for (const line of a[1].split('\n')) {
        const q = line.match(/^\s*"([^"]+)"/);
        if (!q) continue;
        const f = q[1].replace(/\.c$/, '');
        if (!f.startsWith('/') || seen.has(f)) continue;
        seen.add(f);
        quests[dst].push(f);
        if (items[f]) { items[f].quest = 1; if (rare) items[f].questRare = 1; }
      }
    }
    // 师门任务还有约万分之一的机会直接传一门武功到 50 级（skill_bonus）。
    const sm = qd.match(/string\s+\*sk_list\s*=\s*\(\{([\s\S]*?)\}\)/);
    if (sm) {
      const seen = new Set();
      for (const line of sm[1].split('\n')) {
        const q = line.match(/^\s*"([a-z0-9_-]+)"/);
        if (!q || seen.has(q[1])) continue;
        seen.add(q[1]);
        if (!skills[q[1]]) continue;
        skills[q[1]].questBonus = 1;
        quests.skillRewards.push(q[1]);
      }
    }
  } catch (e) { /* 没有就算了 */ }
  try {
    const sq = fs.readFileSync(path.join(mudlibDir, 'adm/daemons/quest/supply.c'), 'utf8');
    const o = sq.match(/string\s+\*supply_objs\s*=\s*\(\{([\s\S]*?)\}\)/);
    if (o) for (const line of o[1].split('\n')) {
      const q = line.match(/^\s*"([^"]+)"/);
      if (q) quests.supplies.objs.push(q[1].replace(/\.c$/, ''));
    }
    const r = sq.match(/mapping\s+rcv_npcs\s*=\s*\(\[([\s\S]*?)\]\)/);
    if (r) for (const line of r[1].split('\n')) {
      const q = line.match(/"([^"]+)"\s*:\s*"([^"]+)"/);
      if (q) quests.supplies.rcv.push({ room: q[1], id: q[2] });
    }
  } catch (e) { /* 没有就算了 */ }

  // families：生成出来的路人（rand 名字）不算门派成员，否则每次构建的分组和人数都会跟着变，
  // 还会凭空冒出一个单人「少林寺」式的假门派。
  const fams = {};
  for (const [nf, n] of Object.entries(npcs)) if (n.fam && !n.rand && !n.randFam) (fams[n.fam.n] ||= []).push(nf);

  // regions
  const regions = {};
  for (const f of Object.keys(rooms)) {
    const k = f.split('/')[2];
    (regions[k] ||= { name: regionName[k] || k, rooms: [] }).rooms.push(f);
  }
  const srcCache = new Map();
  const srcShort = (f) => {
    if (srcCache.has(f)) return srcCache.get(f);
    let out = '';
    try {
      const t = fs.readFileSync(path.join(mudlibDir, f + '.c'), 'utf8');
      const at = t.search(/"short"\s*,/);
      const q = at >= 0 && t.slice(at).match(/^"short"\s*,\s*"([^"]+)"/);
      if (q) out = plain(q[1].replace(/\$(HI|HIR|HIY|HIG|HIB|HIM|HIW|HIC|BLK|RED|GRN|YEL|BLU|MAG|CYN|WHT|NOR|BLINK|HIRE|HIBR|BOLD|U)\$/g, ''));
    } catch (e) { out = ''; }
    srcCache.set(f, out);
    return out;
  };
  // 极少数房间的 short 在原始文件里就是 GBK 字节被当成别的编码读进来的乱码（±øÆ÷¿â 这种），认得出就还原：
  // 先按 UTF-8 试，再按 GBK 试，哪个能解出中文就用哪个
  const decUtf8 = new TextDecoder('utf-8', { fatal: true });
  let decGbk = null;
  try { decGbk = new TextDecoder('gb18030', { fatal: true }); } catch (e) { decGbk = null; }
  const looksFubar = (v) => {
    const t = String(v || '');
    return /[\u00c0-\u00ff]/.test(t) && !/[\u4e00-\u9fff]/.test(t);
  };
  const readable = (v) => /[\u4e00-\u9fff]/.test(v) && !/[\ufffd\u00c0-\u00ff]/.test(v);
  const demojibake = (v) => {
    const t = String(v || '');
    if (!looksFubar(t)) return '';
    const bytes = Uint8Array.from([...t].map((c) => c.charCodeAt(0) & 0xff));
    for (const dec of [decUtf8, decGbk]) {
      if (!dec) continue;
      try {
        const out = dec.decode(bytes);
        if (readable(out)) return out;
      } catch (e) { /* 解不开就换下一种 */ }
    }
    return '';
  };
  const roomOut = {};
  for (const [f, r] of Object.entries(rooms)) {
    const o = { ...r, go: pathTo(f) };
    const warn = pathWarn(f);
    if (o.go) {
      // 记下路线经过的房间，页面才好知道「这一步是从哪间屋出去的」
      const chain = [];
      for (let c = f; c && route[c];) {
        chain.unshift(c);
        if (!route[c].prev) break;
        c = route[c].prev;
      }
      // 一步一条记录（一段路可能是「西、西」两小步）
      const at = [];
      for (let j = 0; j + 1 < chain.length; j++) {
        const n = (route[chain[j + 1]].d || []).length;
        for (let k = 0; k < n; k++) at.push(chain[j]);
      }
      o.go.at = at;
    }
    if (o.go && warn) {
      o.go.warn = warn;
      // 给一条不碰禁地的走法（多绕太多就不提了）
      const alt = pathAlt(f);
      if (alt && alt.steps.length && alt.steps.length <= o.go.steps.length + 40) o.go.alt = alt;
    }
    // 房间源码里 set("short", …) 写的是什么就是什么
    const clean = srcShort(f);
    if (clean && clean !== String(o.s || '')) o.s2 = clean;
    const fixed = demojibake(o.s) || (looksFubar(o.s2) ? demojibake(o.s2) : '');
    if (fixed) { o.s = fixed; delete o.s2; }
    roomOut[f] = o;
  }

  // 谁会给你改身份（出家、入道、当乞丐…），拜师条件里「身份必须是 X」时用
  const cls = classGivers(mudlibDir, Object.keys(npcs));

  // 每个 /d/<区域>/ 最近能飞的落脚点（全景图用它把各区域按「怎么过去」摆位）
  // 武功来自哪儿：谁 set_skill 过它（不是师父的那批，通常是秘籍、任务、礼物）
  const skillsSrc = {};
  {
    const want = new Set(Object.keys(skills));
    for (const [full] of walk(mudlibDir)) {
      if (!full.endsWith('.c')) continue;
      const rel = '/' + path.relative(mudlibDir, full).replace(/\.c$/, '');
      if (rel.startsWith('/kungfu/class/') || rel.startsWith('/clone/user/') || rel.startsWith('/adm/single/')) continue;
      let src;
      try { src = fs.readFileSync(full, 'utf8'); } catch (e) { continue; }
      if (!src.includes('set_skill(')) continue;
      const re = /set_skill\s*\(\s*"([\w-]+)"/g;
      let m;
      while ((m = re.exec(src))) {
        if (!want.has(m[1])) continue;
        (skillsSrc[m[1]] = skillsSrc[m[1]] || []).push(rel);
      }
    }
    for (const k of Object.keys(skillsSrc)) skillsSrc[k] = [...new Set(skillsSrc[k])].slice(0, 6);
  }

  // 按时间来的事：节日礼物、比武、竞技日（都从源码里读，能对上的才收）
  const events = (() => {
    const out = [];
    const read = (rel) => {
      try { return fs.readFileSync(path.join(mudlibDir, rel + '.c'), 'utf8'); } catch (e) { return ''; }
    };
    // 节日礼物：giftd 的 gift_data 表
    const gd = read('adm/daemons/giftd');
    for (const blk of gd.split(/\n\s*\(\[/).slice(1)) {
      const name = (blk.match(/"name"\s*:\s*"([^"]+)"/) || [])[1];
      const mon = +(blk.match(/"month"\s*:\s*(\d+)/) || [])[1];
      const d1 = +(blk.match(/"daymin"\s*:\s*(\d+)/) || [])[1];
      const d2 = +(blk.match(/"daymax"\s*:\s*(\d+)/) || [])[1];
      if (!name || !mon) continue;
      const items = [...blk.matchAll(/"(\/clone\/[^"]+)"/g)].map((m) => m[1]);
      out.push({ w: mon + ' 月 ' + d1 + (d2 && d2 !== d1 ? '–' + d2 : '') + ' 日', t: name.replace(/\d+$/, '') + '礼物', f: '/adm/daemons/giftd', give: items.map((x) => x.replace(/\.c$/, '')).slice(0, 4), k: 'gift' });
    }
    // 比武：pkd 的 tlist 表（HHMM 起止）
    const pk = read('adm/daemons/pkd');
    for (const blk of pk.split(/\n\s*\(\[/).slice(1)) {
      const name = (blk.match(/"name"\s*:\s*"([^"]+)"/) || [])[1];
      const t = (blk.match(/"time"\s*:\s*\(\{\s*(\d{4})\s*,\s*(\d{4})/) || []);
      const exp = (blk.match(/"exp"\s*:\s*\(\{\s*(\d+)\s*,\s*(\d+)/) || []);
      if (!name || !t[1]) continue;
      const hm = (v) => (+v.slice(0, 2)) + ':' + v.slice(2);
      out.push({ w: '每天 ' + hm(t[1]) + '–' + hm(t[2]), t: name + (exp[1] ? '（经验 ' + (+exp[1]).toLocaleString() + '–' + (+exp[2]).toLocaleString() + '）' : ''), f: '/adm/daemons/pkd', k: 'match' });
    }
    // 竞技日与论剑：familyd 里的星期判断
    const fd = read('adm/daemons/familyd');
    const WD = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];
    const re = /localtime\s*\(\s*time\s*\(\s*\)\s*\)\s*\[\s*6\s*\]\s*==\s*(\d)\s*&&\s*localtime\s*\(\s*time\s*\(\s*\)\s*\)\s*\[\s*2\s*\]\s*<\s*(\d+)/g;
    let m;
    while ((m = re.exec(fd))) {
      const after = fd.slice(m.index, m.index + 400);
      const said = (after.match(/return\s+"([^"]{4,80})"/) || [])[1] || '';
      if (!said) continue;
      out.push({ w: WD[+m[1]] + ' ' + m[2] + ':00 前', t: said.replace(/\\n|\n/g, ''), f: '/adm/daemons/familyd', k: 'weekly' });
    }
    const order = { weekly: 0, match: 1, gift: 2 };
    return out.filter((e, i, a) => a.findIndex((x) => x.w === e.w && x.t === e.t) === i)
      .sort((a, b) => (order[a.k] - order[b.k]) || a.w.localeCompare(b.w, 'zh')).slice(0, 40);
  })();

  const flyOf = {};
  for (const [f, r] of Object.entries(roomOut)) {
    const k = f.split('/')[2];
    if (!k || flyOf[k]) continue;
    if (r.go) flyOf[k] = r.go;
  }
  for (const [k, rg] of Object.entries(regions)) if (!flyOf[k]) flyOf[k] = null;

  // 写死在函数里、只能问出来的情节：set("inquiry", ([ 关键词 : (: 函数 :) ]))
  // 从函数体里读出「什么条件」「问到什么」「答什么」，够写成人能看懂的一段话
  const QUESTSKIP = /^(setup|create|init|heart_beat|reset|destruct|die|greet|special_attack|reward|check_ok|give_reward|do_\w+|ask_\w+|announce|hello|idle_chat)$/;
  function fnText(src, fn) {
    const def = new RegExp('\\b(?:mixed|int|void|string|object|mapping|varargs\\s+\\w+)\\s+' + fn + '\\s*\\([^)]*\\)\\s*\\{');
    const dm = def.exec(src);
    const at = dm ? dm.index : src.indexOf(fn + '(');
    if (at < 0) return '';
    let i = src.indexOf('{', at), depth = 0, j = i;
    for (; j < src.length; j++) {
      if (src[j] === '{') depth++;
      else if (src[j] === '}') { depth--; if (!depth) break; }
    }
    return src.slice(i, j + 1);
  }

// 去掉 C 注释：源码里大量 set("inquiry") 是注释掉的（巫师「礼物」、戚长发整段问话），
// 不剥注释就会把这些「其实问不出来」的话题写进百科。字符串里的 // 或 /* 不能当注释。
function stripC(src) {
  let out = '', i = 0, q = '';
  while (i < src.length) {
    const c = src[i], d = src[i + 1];
    if (q) {
      out += c;
      if (c === '\\') { out += d || ''; i += 2; continue; }
      if (c === q) q = '';
      i++;
      continue;
    }
    if (c === '"' || c === "'") { q = c; out += c; i++; continue; }
    if (c === '/' && d === '/') { while (i < src.length && src[i] !== '\n') i++; continue; }
    if (c === '/' && d === '*') { i += 2; while (i < src.length && !(src[i] === '*' && src[i + 1] === '/')) i++; i += 2; continue; }
    out += c; i++;
  }
  return out;
}

  function askLogic(mudlibDir, npcFiles, itemSet) {
    const skillCn = (k) => (skills[k] && skills[k].name) || k;
    const out = {};      // npcFile → [{k, a, path:[…]}]
    const stories = {};  // npcFile → [{fn, path:[…]}]
    const dlg = {};      // 有可用问话入口的 NPC（inquiry 或 accept_ask）
    const deadAsk = {};  // 问话键写错（inqiry），游戏里问不出东西
    const seen = new Set();
    // 物品英文 id → 文件：问话里常写 present("hei suo") 再把手里那件 move 给玩家。
    const byId = new Map();
    for (const [k, it] of Object.entries(itemSet)) {
      for (const id of [it.id, ...(it.ids || [])]) {
        if (!id) continue;
        const q = String(id).toLowerCase();
        if (!byId.has(q)) byId.set(q, []);
        byId.get(q).push(k);
      }
    }
    const CLASSMAP = { bonze: '出家人', eunach: '太监', fighter: '武人', scholar: '书生', beggar: '乞丐', taoist: '道士' };
    const HUMAN = /[\u4e00-\u9fa5]/;
    const ATTR = { per: '福缘', int: '悟性', con: '根骨', str: '膂力', dex: '身法' };
    const KCN = { gender: '性别', qi: '气血', jing: '精', max_neili: '内力上限', born_family: '出身', 'party/party_name': '帮派' };
    const klabel = (k) => KCN[k] || k;
    const condOf = (body) => {
      const c = [];
      const push = (v) => { if (v && c.indexOf(v) < 0) c.push(v); };
      const N = (v) => (Object.is(Number(v), -0) ? '0' : Number(v).toLocaleString());
      // 把「if (X <op> v) 拒绝」改写成真正的要求：比如 shen > -1000 拒绝，等于要求 shen 不高于 -1000，
      // 不能照抄成「神 高于 -1000」（方向相反）。
      const phrase = (k, op, raw, neg, isStr) => {
        const v = isStr ? raw : Number(raw);
        if (isStr) {
          if (!HUMAN.test(raw) && !CLASSMAP[raw]) return '';
          const val = CLASSMAP[raw] || raw.replace(/派$/, '派');
          if (k === 'family_name') return neg ? '是本门弟子' : '不是本门弟子';
          if (k === 'class') return neg ? '身份是' + val : '身份不是' + val;
          if (op === '==') return klabel(k) + ' 是 ' + val;
          return klabel(k) + (neg ? ' 是 ' : ' 不是 ') + val;
        }
        // 先还原真正的要求：拒绝分支里的条件要取反
        let rq;
        if (op === '<') rq = neg ? 'gte' : 'lt';
        else if (op === '<=') rq = neg ? 'gt' : 'lte';
        else if (op === '>') rq = neg ? 'lte' : 'gt';
        else if (op === '>=') rq = neg ? 'lt' : 'gte';
        else rq = neg ? 'ne' : 'eq';
        const low = rq === 'gte' ? ' ' + v + ' 以上' : rq === 'gt' ? ' 高于 ' + v : rq === 'lte' ? ' 不高于 ' + v : ' 低于 ' + v;
        if (/combat_exp/.test(k)) return '经验' + (rq === 'gte' ? ' ' + N(v) + ' 以上' : (rq === 'gt' ? ' 高于 ' : rq === 'lte' ? ' 不高于 ' : ' 低于 ') + N(v));
        if (/^shen/.test(k)) {
          if (rq === 'gte') return v >= 10000 ? '神 ' + N(v) + ' 以上（行侠仗义）' : '神 ' + N(v) + ' 以上';
          return '神' + (rq === 'gt' ? ' 高于 ' : rq === 'lte' ? ' 不高于 ' : ' 低于 ') + N(v) + (v <= 0 ? '（恶人方向）' : '');
        }
        if (/^(per|int|con|str|dex)$/.test(k)) return ATTR[k] + low;
        if (/age/.test(k)) return '年龄' + low;
        if (/^class/.test(k)) return '身份是' + (CLASSMAP[v] || v);
        return klabel(k) + ' 达标（' + (rq === 'gte' ? v + ' 以上' : rq === 'gt' ? '高于 ' + v : rq === 'lte' ? '不高于 ' + v : '低于 ' + v) + '）';
      };
      const cmpPhrase = (k, op, v, neg) => phrase(k, op, v, neg, false);
      const handled = [];
      for (const m of body.matchAll(/(^|[^\w])if\s*\(/g)) {
        let i = m.index + m[0].length, depth = 1;
        for (; i < body.length && depth; i++) { if (body[i] === '(') depth++; else if (body[i] === ')') depth--; }
        if (depth) continue;
        const raw = body.slice(m.index + m[0].length, i - 1);
        if (/&&|\|\||!/.test(raw.replace(/!=/g, ''))) { handled.push([m.index, i, null]); continue; }
        let j = i; while (/\s/.test(body[j] || '')) j++;
        let blk;
        if (body[j] === '{') {
          let d = 0, k = j;
          for (; k < body.length; k++) { if (body[k] === '{') d++; else if (body[k] === '}') { d--; if (!d) break; } }
          blk = body.slice(j, k + 1);
        } else {
          const k = body.indexOf(';', j);
          blk = body.slice(j, k < 0 ? body.length : k + 1);
        }
        // 只改了对话、没 return 也没给东西的分支，是同一段问话里的答话变化，不当成硬门槛
        const hasReturn = /\breturn\b/.test(blk);
        const gives = /\bnew\s*\(|->move\s*\(|->(?:set|add)(?:_temp)?\s*\(|->delete(?:_temp)?\s*\(|->(?:improve|set|add)_skill\b/.test(blk);
        handled.push([m.index, i, gives ? false : hasReturn ? true : null]);
        if (!hasReturn && !gives) continue;
        // 拒绝分支：只要 return（含 return 1;）且没有真的给东西/改玩家状态
        const reject = hasReturn && !gives;
        const hit = /query\("([\w\/]+)"\)\s*(?:(<=|>=|==|!=|<|>)\s*(-?\d+)|(!=)\s*"([^"]+)")/.exec(raw);
        if (!hit) continue;
        const k = hit[1].replace(/^family\/family_name$/, 'family_name');
        if (/^(id|name|object|ob|nick|title|long|short)$/.test(k)) continue;
        if (hit[5] !== undefined) push(phrase(k, '!=', hit[5], reject, true));
        else if (hit[2] === '!=') continue;
        else if (hit[2] === '==') push(phrase(k, '==', hit[3], reject, false));
        else push(cmpPhrase(k, hit[2], hit[3], reject));
      }
      // 非 if 里的比较多半是状态展示／三目表达式（比如 VIP 成就的「已达成」），方向无法判断，
      // 不能当成前提写出来；只认 if 门槛。
      for (const m of body.matchAll(/query_skill\("([\w-]+)",\s*1?\)\s*(<=|>=|<|>)\s*(\d+)/g)) {
        const ctx = [...handled].reverse().find(([a, b]) => m.index >= a && m.index <= b);
        if (!ctx || ctx[2] === null) continue;
        const neg = !!ctx[2];
        let rq;
        if (m[2] === '<') rq = neg ? 'gte' : 'lt';
        else if (m[2] === '<=') rq = neg ? 'gt' : 'lte';
        else if (m[2] === '>') rq = neg ? 'lte' : 'gt';
        else rq = neg ? 'lt' : 'gte';
        push(skillCn(m[1]) + (rq === 'gte' ? ' ' + m[3] + ' 级以上' : rq === 'gt' ? ' 高于 ' + m[3] + ' 级' : rq === 'lte' ? ' 不高于 ' + m[3] + ' 级' : ' 低于 ' + m[3] + ' 级'));
      }
      // 只认玩家侧、且位于「满足才给」分支里的标记/携带判定；NPC 自己的 query_temp、
      // 冷却计时和 display 字符串里的检查都不算前提。
      for (const m of body.matchAll(/present\("([^"]+)"\s*,\s*(?:me|this_player\(\))\)/g)) {
        const ctx = [...handled].reverse().find(([a, b]) => m.index >= a && m.index <= b);
        if (!ctx || ctx[2] !== false) continue;
        const it = itemSet['/clone/' + m[1]]; if (it) push('身上带着' + it.name);
      }
      for (const m of body.matchAll(/(?:me|this_player\(\))->query_temp\("([\w\/]+)"\)/g)) {
        const ctx = [...handled].reverse().find(([a, b]) => m.index >= a && m.index <= b);
        if (!ctx || ctx[2] !== false) continue;
        if (/^\s*(?:==|!=|<|>|\+|-|\*|\/)/.test(body.slice(m.index + m[0].length, m.index + m[0].length + 10))) continue;
        push('身上留有「' + m[1] + '」的标记');
      }
      return c;
    };
    const srcCache = new Map();
    const readSrc = (rel) => {
      if (srcCache.has(rel)) return srcCache.get(rel);
      let s = '';
      for (const cand of [rel, rel + '.c']) {
        try { s = stripC(fs.readFileSync(path.join(mudlibDir, cand), 'utf8')).replace(/:\s*\(\s*[^:]\s*:/g, ''); break; } catch (e) {}
      }
      srcCache.set(rel, s);
      return s;
    };
    // 问话常写在 inherit 的模板或同目录 #include 的头文件里（例如铁匠继承 smith.c、
    // 少林三渡的 du.h）；只读本文件会漏掉整段 inquiry 和 ask 函数。两样都读进来，自己的定义优先。
    const inheritChain = (rel, src) => {
      const out = [], seen = new Set([rel]);
      const walk = (r0, s0) => {
        const add = (p2) => {
          if (!p2.startsWith('/')) p2 = path.posix.join(path.posix.dirname(r0), p2);
          p2 = path.posix.normalize(p2);
          if (seen.has(p2)) return;
          const s2 = readSrc(p2);
          if (!s2) return;
          seen.add(p2);
          walk(p2, s2);
          out.push({ rel: p2, src: s2 });
        };
        for (const im of s0.matchAll(/^\s*inherit\s+(?:__DIR__\s*)?["']([^"']+)["']\s*;/gm)) add(im[1].replace(/\.c$/, ''));
        for (const im of s0.matchAll(/^\s*#include\s+["']([^"']+)["']/gm)) add(im[1]);
      };
      walk(rel, src);
      return out;
    };
    for (const f of npcFiles) {
      const src = readSrc(f);
      if (!src) continue;
      const chain = [{ rel: f, src }].concat(inheritChain(f, src));
      const list = [], st = [];
      const retLines = (b2) => [...b2.matchAll(/return\s+((?:"(?:[^"\\]|\\.)*"(?:\s*(?:\+\s*)?"(?:[^"\\]|\\.)*")*))/g)]
        .map((x) => [...x[1].matchAll(/"((?:[^"\\]|\\.)*)"/g)].map((y) => y[1]).join(''));
      const seenK = new Set();
      const addInquiry = (entriesText, c) => {
        // 同一个 mapping 里重复写键时，LPC 取后写的那个；以前保留先写的，会把真正给书的问话漏掉。
        const found = new Map();
        for (const e of entriesText.matchAll(/"([^"]+)"\s*:\s*((?:"(?:[^"\\]|\\.)*"(?:\s*(?:\+\s*)?"(?:[^"\\]|\\.)*")*)|\(\s*:\s*(\w+)\s*(?:\(\s*\))?\s*(?:,\s*"[^"]*"\s*)?:\s*\)\s*(?:\n\s*|\s*)?\(\s*:\s*(\w+)?\s*:\)?|\(\s*:\s*(\w+)\s*(?:\(\s*\))?\s*(?:,\s*"[^"]*"\s*)?:\s*\))/g)) {
          const k = e[1];
          if (seenK.has(k)) continue;
          if (e[2] && e[2].startsWith('"')) {
            const txt = [...e[2].matchAll(/"((?:[^"\\]|\\.)*)"/g)].map((x) => x[1]).join('').replace(/\\n/g, ' ').trim();
            if (txt) found.set(k, { k, a: txt });
            continue;
          }
          const fn = e[3] || (e[4] ? e[4] : e[5]);
          if (!fn) continue;
          let body = '', defRel = '';
          for (const c2 of chain) { const b = fnText(c2.src, fn); if (b) { body = b; defRel = c2.rel; break; } }
          if (!body) continue;
          const dir = path.posix.dirname(defRel || c.rel);
          const say = retLines(body).filter(Boolean);
          const mv = [...body.matchAll(/command\("say\s+([^"]+)"\)/g)].map((x) => x[1]);
          const gives = [...body.matchAll(/set\("can_perform\/([\w-]+)\/(\w+)"/g)].map((x) => '学会「' + skillCn(x[1]) + '」里的「' + x[2] + '」');
          // 问话里 new/load_object 出来的物品（给了什么／生成了什么），只留能对上物品文件的。
          // 路径可能是字面量、#define 宏，或 "/d/shaolin/obj/" + name 这种参数拼接；
          // 后者的 name 来自 inquiry 里 (: ask_me_1, "zhitao" :) 的第二个参数。
          const defs = new Map();
          for (const c2 of chain) for (const m of c2.src.matchAll(/#define\s+(\w+)\s+"(\/[^"]+)"/g)) if (!defs.has(m[1])) defs.set(m[1], m[2]);
          const sig = chain.map((c2) => new RegExp('\\b(?:mixed|string|object|int|void|varargs\\s+\\w+)\\s+' + fn + '\\s*\\(([^)]*)\\)').exec(c2.src)).find(Boolean);
          const param = sig && sig[1].trim() ? sig[1].split(',')[0].trim().split(/\s+/).pop() : '';
          const argM = new RegExp('\\(\\s*:\\s*' + fn + '\\s*(?:\\(\\s*\\))?\\s*,\\s*"([^"]*)"\\s*:').exec(e[0]);
          const arg = argM ? argM[1] : '';
          const given = new Set();
          const addGiven = (p) => { if (!p.startsWith('/')) p = '/' + p; const k = path.posix.normalize(p).replace(/\.c$/, ''); if (itemSet[k]) given.add(k); };
          for (const m of body.matchAll(/\bnew\s*\((__DIR__\s*"[^"]+"|"\/?[^"]+")\)/g)) {
            addGiven(/^__DIR__/.test(m[1])
              ? path.posix.join(dir, m[1].replace(/__DIR__\s*"/, '').replace(/"/g, ''))
              : m[1].replace(/"/g, ''));
          }
          for (const m of body.matchAll(/\b(?:new|load_object|find_object|get_object)\s*\(\s*([A-Z][A-Z0-9_]{2,})\s*\)/g)) if (defs.has(m[1])) addGiven(defs.get(m[1]));
          for (const m of body.matchAll(/\b([A-Z][A-Z0-9_]{2,})\s*->\s*move\(\s*(?:me|this_player\(\))/g)) if (defs.has(m[1])) addGiven(defs.get(m[1]));
          for (const m of body.matchAll(/\bnew\s*\(\s*(?:"([^"]*\/)"|__DIR__\s*"([^"]*\/)")\s*\+\s*(\w+)\s*\)/g)) {
            if (!arg || !param || m[3] !== param) continue;
            addGiven(m[1] ? m[1] + arg : path.posix.join(dir, m[2] + arg));
          }
          // present("hei suo", this_object()) 之后又 move 给玩家：这是把手里那件交出去。
          // 同一个变量后面可能被重新赋值（例如再拿一根鞭子来 wield），只看两次赋值之间的片段。
          const presence = [...body.matchAll(/(\w+)\s*=\s*present\(\s*"([^"]+)"\s*,\s*this_object\(\)\s*\)/g)];
          for (let pi = 0; pi < presence.length; pi++) {
            const m = presence[pi], v = m[1];
            let end = body.length;
            for (let q = pi + 1; q < presence.length; q++) if (presence[q][1] === v) { end = presence[q].index; break; }
            if (!new RegExp('\\b' + v + '\\s*->\\s*move\\(').test(body.slice(m.index, end))) continue;
            for (const k of byId.get(m[2].toLowerCase()) || []) addGiven(k);
          }
          const cond = condOf(body);
          const ans = [...new Set(say.concat(mv.map((x) => x.replace(/\$N|\$n/g, '你'))))]
            .map((x) => x.replace(/\\n/g, ' ').trim()).filter(Boolean);
          found.set(k, { k, a: ans[0] || '', fn, cond, ans, gives, items: [...given] });
        }
        for (const ent of found.values()) { if (seenK.has(ent.k)) continue; list.push(ent); seenK.add(ent.k); }
      };
      for (const c of chain) {
        for (const m of c.src.matchAll(/set\("inquiry"\s*,\s*\(\[([\s\S]*?)\]\)\s*\)/g)) addInquiry(m[1], c);
        for (const m of c.src.matchAll(/set\("inquiry\/([^"]+)"\s*,\s*((?:"(?:[^"\\]|\\.)*"(?:\s*(?:\+\s*)?"(?:[^"\\]|\\.)*")*)|\(\s*:\s*(\w+)\s*(?:\(\s*\))?\s*(?:,\s*"[^"]*"\s*)?:\s*\))/g))
          addInquiry('"' + m[1] + '" : ' + (m[2] || '') + ',', c);
      }
      if (list.length) out[f] = list;
      if (chain.some((c) => /set\("inquiry/.test(c.src)) || chain.some((c) => /\baccept_ask\s*\(/.test(c.src))) dlg[f] = 1;
      else if (chain.some((c) => /set\("inqiry/.test(c.src))) deadAsk[f] = 'inqiry';
      // 剧情：函数里既改玩家状态又给东西/称号的
      if (/set\("inquiry"/.test(src)) for (const fm of src.matchAll(/\n(?:mixed|int|void|string|object|varargs\s+\w+)\s+(\w+)\s*\([^)]*\)\s*\{/g)) {
        const fn = fm[1];
        if (QUESTSKIP.test(fn)) continue;
        const body = fnText(src, fn);
        if (!body || body.length > 6000) continue;
        const sets = [...body.matchAll(/(?:\w+|me)->set\("([\w\/]+)"\s*,\s*\(?\s*(-?\d+|"[^"]*")/g)].map((x) => x[1]);
        const news = [...body.matchAll(/\bnew\s*\((__DIR__\s*"[^"]+"|"\/[^"]+")\)/g)].map((x) => x[1]);
        if (!sets.length && !news.length) continue;
        if (sets.every((k) => /^(temp|pending)\//.test(k)) && !news.length) continue;
        const say = [...body.matchAll(/command\("say\s+([^"]+)"\)/g)].map((x) => x[1]);
        const rets = retLines(body).map((x) => x.replace(/\\n/g, ' ').trim()).filter((x) => x.length >= 4);
        const gifts = news.map((x) => {
          // __DIR__ 要相对这个 NPC 文件解析；以前存成名字，页面就再也链接不回物品页
          const p = /^__DIR__/.test(x)
            ? path.posix.join(path.posix.dirname(f), x.replace(/__DIR__\s*"/, '').replace(/"/g, ''))
            : x.replace(/"/g, '');
          const key = path.posix.normalize(p).replace(/\.c$/, '');
          return itemSet[key] ? key : key.split('/').pop();
        });
        const mv = [...body.matchAll(/command\("say\s+([^"]+)"\)/g)].map((x) => x[1]);
        const learn = [...body.matchAll(/set\("can_learn\/([\w-]+)\/([\w-]+)"/g)].map((x) => '学会「' + skillCn(x[2]) + '」');
        const marks = sets.filter((k) => /can_perform|marks|title|quest/.test(k)).slice(0, 3)
          .map((k) => (/can_perform/.test(k) ? '得到一门绝招' : /marks/.test(k) ? '留下一个「' + k.split('/').pop() + '」的印记' : /title/.test(k) ? '换个称号' : '推进「' + k + '」'));
        const obid = (/ob->query\("id"\)\s*(?:==|!=)\s*"([^"]+)"/.exec(body) || [])[1] || '';
        const obItem = obid ? (Object.keys(itemSet).find((k) => (itemSet[k].ids || []).indexOf(obid) >= 0)
          || Object.keys(itemSet).find((k) => k.replace(/^.*\//, '').indexOf(obid.split(' ')[0]) === 0)) : '';
        const cond = condOf(body);
        if (!cond.length && !say.length && !gifts.length && !marks.length && !learn.length) continue;
        // 对白拆成条目：第一句多是招呼，后面几句才说清「要什么、去哪儿」
        const lines = [...new Set(say.concat(mv).map((x) => x.replace(/\$N|\$n/g, '你').replace(/\\n/g, ' ').trim()))].filter(Boolean).slice(0, 4);
        const hint = lines.length > 1 ? lines[lines.length - 1] : '';
        st.push({ fn, kind: /^accept_/.test(fn) ? 'give' : 'do', ob: obItem || obid, cond, say: say.slice(0, 2), lines, hint, gifts, learn, marks, rets: rets.slice(0, 2) });
      }
      if (st.length) stories[f] = st;
    }
    return { ask: out, stories, dlg, deadAsk };
  }
  // 游戏里的 help 文本（mudlib/help 下按主题分文件，含 $HIG$ 这类颜色标记）
  // 标记的来龙去脉：谁 set 了 "job/step" 这类 query_temp 标记（隐藏剧情的暗线）
  const MARKSET = new Map();   // "job/step" → [{f, r: 场景}]  谁给的
  const MARKUSE = new Map();   // 同上  谁要
  const walk2 = (root) => { const o = []; if (!fs.existsSync(root)) return o; for (const [p2, dir] of walk(root)) { if (!dir && p2.endsWith('.c')) o.push(p2); } return o; };
  for (const p2 of walk2(mudlibDir)) {
    let src = '';
    try { src = fs.readFileSync(p2, 'utf8'); } catch (e) { continue; }
    const rel = p2.slice(mudlibDir.length).replace(/\.c$/, '');
    const dm = /^(\/d\/([^\/]+))?/.exec(rel) && rel.startsWith('/d/') ? rel.split('/')[2] : '';
    let seq = 0;
    for (const m of src.matchAll(/(?:\w+)->(?:set_temp|add_temp)\(\s*"([\w\/]+)"/g)) {
      const key = m[1];
      seq += 1;
      if (!MARKSET.has(key)) MARKSET.set(key, []);
      const list = MARKSET.get(key);
      if (list.length < 6 && !list.some((x) => x.f === rel)) list.push({ f: rel, r: dm || '', i: seq, next: '' });
      else { const hit = list.find((x) => x.f === rel); if (hit && !hit.i) hit.i = seq; }
    }
    // 谁需要这个记号（query_temp 的读取方，按函数记录）
    for (const m of src.matchAll(/query_temp\(\s*"([\w\/]+)"/g)) {
      const key = m[1];
      if (!MARKUSE.has(key)) MARKUSE.set(key, []);
      const list = MARKUSE.get(key);
      if (list.length < 8 && !list.some((x) => x.f === rel)) list.push({ f: rel, r: dm || '' });
    }
  }
  // 场景记事：谁跟谁有旧账、门徒谁常在这一带走动（给「哪一带」页用）
  const scenes = {};
  const roomScene = (f) => { const m = /^\/d\/([^\/]+)/.exec(f || ''); return m ? m[1] : 'other'; };
  // 房间里的小机关：add_action("do_x", "命令") 的处理函数做了什么
  const walk3 = (root) => { const o = []; if (!fs.existsSync(root)) return o; for (const [p2, dir] of walk(root)) { if (!dir && p2.endsWith('.c')) o.push(p2); } return o; };
  const roomActs = {};
  for (const p2 of walk3(mudlibDir)) {
    const rel = p2.slice(mudlibDir.length).replace(/\.c$/, '');
    if (!rel.startsWith('/d/')) continue;
    let src = '';
    try { src = fs.readFileSync(p2, 'utf8'); } catch (e) { continue; }
    if (src.indexOf('add_action') < 0) continue;
    const pairs = new Map();
    for (const m of src.matchAll(/add_action\s*\(\s*"([\w]+)"\s*,\s*"([^"]+)"/g)) pairs.set(m[1], m[2]);
    if (!pairs.size) continue;
    const list = [];
    for (const [fn, verb] of pairs) {
      const def = new RegExp('\\b(?:mixed|int|void|string|object|mapping|varargs\\s+\\w+)\\s+' + fn + '\\s*\\([^)]*\\)\\s*\\{');
      const dm2 = def.exec(src);
      if (!dm2) continue;
      let i2 = src.indexOf('{', dm2.index), depth2 = 0, j2 = i2;
      for (; j2 < src.length; j2++) { if (src[j2] === '{') depth2++; else if (src[j2] === '}') { depth2--; if (!depth2) break; } }
      const body = src.slice(i2, j2 + 1);
      if (body.length > 4000) continue;
      const joinLits = (seq) => [...seq.matchAll(/"((?:[^"\\]|\\.)*)"/g)].map((x) => x[1]).join('');
      const say = [
        // say 的消息可能由相邻字符串拼成（"前半句，" "后半句"），必须一起读，不能只取第一段
        ...[...body.matchAll(/command\(\s*"say\s+((?:[^"\\]|\\.)*)"((?:\s*"(?:[^"\\]|\\.)*")*)/g)].map((x) => {
          let txt = x[1] + [...x[2].matchAll(/"((?:[^"\\]|\\.)*)"/g)].map((y) => y[1]).join('');
          if (/^\s*\+/.test(body.slice(x.index + x[0].length)) && !/[。！？…”」]$/.test(txt.trim())) txt += '……';
          return txt;
        }).filter((t) => t.trim().length >= 2),
        // tell_object 直接跟字符串才算台词；ZJFORCECMD(...) 这类客户端命令宏不是给人看的文字
        ...[...body.matchAll(/tell_object\([^,]+,\s*((?:"(?:[^"\\]|\\.)*"\s*)+)/g)].map((x) => {
          const txt = joinLits(x[1]);
          // 后面还接着 + 变量／函数时，本页只截到前半句；用省略号标明，别让半句话冒充完整台词
          return /^\s*\+/.test(body.slice(x.index + x[0].length)) && !/[。！？…”」]$/.test(txt.trim()) ? txt + '……' : txt;
        })
      ].filter((x) => !/[\$]/.test(x) && !/^ZJ[A-Z]/.test(x.trim()));
      const giftPaths = [...body.matchAll(/\bnew\s*\((__DIR__\s*"[^"]+"|"\/?[^"]+")\)/g)].map((x) => x[1])
        .map((x) => (/^__DIR__/.test(x)
          ? path.posix.join(path.posix.dirname(rel), x.replace(/__DIR__\s*"/, '').replace(/"/g, ''))
          : x.replace(/"/g, '')));
      // new(__DIR__"obj/" + arg)：arg 的候选值来自同一函数里的 arg == "xxx" / arg != "xxx"。
      const argLits = new Map();
      for (const m of body.matchAll(/\b(\w+)\s*(?:==|!=)\s*"([^"]+)"/g)) {
        if (!argLits.has(m[1])) argLits.set(m[1], new Set());
        argLits.get(m[1]).add(m[2]);
      }
      for (const m of body.matchAll(/\bnew\s*\(\s*(?:"([^"]*\/)"|__DIR__\s*"([^"]*\/)")\s*\+\s*(\w+)\s*\)/g)) {
        for (const lit of argLits.get(m[3]) || []) giftPaths.push(m[1] ? m[1] + lit : path.posix.join(path.posix.dirname(rel), m[2] + lit));
      }
      const gifts = giftPaths.map((x) => { if (!x.startsWith('/')) x = '/' + x; const k = path.posix.normalize(x).replace(/\.c$/, ''); return items[k] ? k : k.split('/').pop(); });
      for (const g of gifts) if (items[g]) items[g].roomAct = 1;
      const marks = [...body.matchAll(/(?:set_temp|add_temp)\(\s*"([\w\/]+)"/g)].map((x) => x[1]);
      const to = [...body.matchAll(/(?:this_player\(\)|me|who)->move\(\s*"([^"]+)"/g)].map((x) => x[1]);
      const cond = [];
      for (const m2 of body.matchAll(/query\("([\w\/]+)"\)\s*(?:<|<=|>|>=)\s*(-?\d+)/g)) {
        if (/combat_exp/.test(m2[1])) cond.push('经验 ' + Number(m2[2]).toLocaleString() + ' 以上');
        else if (/^(per|int|con|str|dex)$/.test(m2[1])) cond.push(m2[1] + ' ' + m2[2]);
      }
      for (const m2 of body.matchAll(/query_skill\("([\w-]+)",\s*1?\)\s*(?:<|<=)\s*(\d+)/g)) cond.push(m2[1] + ' ' + m2[2] + ' 级以上');
      if (!say.length && !gifts.length && !marks.length && !to.length) continue;
      // 同一句台词、同一个去向在多个分支里重复出现，先去重再存；条数由源码决定，不再截断
      list.push({ v: verb, fn, cond: [...new Set(cond)], say: [...new Set(say.map((x) => x.replace(/\\n/g, ' ').trim()))], give: [...new Set(gifts)], mark: [...new Set(marks)], to: [...new Set(to)] });
    }
    if (list.length) roomActs[rel] = list;
  }

  const markSrc = {};
  const markStep = {};   // 记号 → [[文件, 这是他第几次给]]，方便看出先后
  for (const [k, v] of MARKSET) {
    markSrc[k] = v.map((x) => x.f);
    markStep[k] = v.map((x) => [x.f, x.i || 0]);
  }
  const markUse = {};
  for (const [k, v] of MARKUSE) markUse[k] = v.map((x) => x.f);

  const qlogic = askLogic(mudlibDir, Object.keys(npcs), items);
  for (const [f, list] of Object.entries(qlogic.ask)) if (npcs[f]) npcs[f].qa = list.map((e) => ({ k: e.k, a: e.a || '', fn: e.fn || '', ans: e.ans || [], cond: e.cond || [], give: e.gives || [], items: e.items || [] }));
  for (const [f, list] of Object.entries(qlogic.stories)) if (npcs[f]) npcs[f].story = list;
  for (const f of Object.keys(qlogic.dlg || {})) if (npcs[f]) npcs[f].dlg = 1;
  for (const [f, k] of Object.entries(qlogic.deadAsk || {})) if (npcs[f]) npcs[f].deadAsk = k;
  // 问话/剧情里确实 new 出来的东西，也算已识别的来源；否则会出现「页面上写着谁给，列表里却说是来源不明」。
  for (const list of Object.values(qlogic.ask)) for (const e of list) for (const f of e.items || []) if (items[f]) items[f].askGive = 1;
  for (const list of Object.values(qlogic.stories)) for (const st of list) for (const f of st.gifts || []) if (items[f]) items[f].storyGive = 1;
  // 每条情节里提到的标记 → 谁给的
  for (const [f, list] of Object.entries(qlogic.stories)) {
    for (const st of list) {
      const from = [];
      for (const c of st.cond || []) {
        const mk = /「([\w\/]+)」的标记/.exec(c);
        if (mk && MARKSET.has(mk[1])) for (const x of MARKSET.get(mk[1])) from.push(x.f);
      }
      if (from.length) st.from = [...new Set(from)].slice(0, 4);
    }
  }

  // ---------- 第二轮扫描（extra.mjs）：补来源、补数值 ----------
  let tough = null, rules = null, verify = null, npcRefs = null;
  {
    const refs = refIndex(mudlibDir);
    npcRefs = refs;
    const plainSrc = (it) => !!((it.sold || []).length || (it.carried || []).length || (it.found || []).length || (it.randFound || []).length || (it.drop || []).length || (it.inner || []).length || it.recipe);
    const pick = Object.fromEntries(Object.entries(items).filter(([, it]) => !plainSrc(it)));
    // [类别, 引用者文件, 标题?, 是否明确生成?]，前端按类别成句；空数组 = 全库没人引用（残留文件）
    const pack = (o) => o.map((e) => (e.mk ? [e.k, e.r, e.t || '', 1] : e.t ? [e.k, e.r, e.t] : [e.k, e.r]));
    // 引用者里明确 new()/clone_object() 了这个物品，就算一条「生成来源」；
    // 大巫师／管理员指令和临时战斗物件不算玩家能拿到的途径。
    const madeOk = (o) => o.some((e) => e.mk && !/^\/cmds\/(arch|adm)\//.test(e.r) && !/^\/clone\/user\//.test(e.r));
    // 宝箱／礼包的奖品池里列了它：每次打开随机抽，和房间随机刷出一样是可能的产出。
    const boxOk = (o) => o.some((e) => e.k === 'box');
    for (const [f, o] of Object.entries(itemOrigin(mudlibDir, refs, pick, () => false).origin)) {
      items[f].orig = pack(o);
      if (madeOk(o)) items[f].made = 1;
      else if (boxOk(o)) items[f].boxGive = 1;
    }
    // 被杀时才会交出来的东西：accept_kill 里把某件东西 move 到 NPC 身上再 give 给玩家。
    // 只在函数体确实出现 give／move 时才认，避免把战斗里的普通引用当来源。
    for (const nf of Object.keys(npcs)) {
      let src = '';
      try { src = stripC(fs.readFileSync(path.join(mudlibDir, nf.slice(1) + '.c'), 'utf8')); } catch (e) { continue; }
      const body = fnText(src, 'accept_kill');
      if (!body || !/(?:command\("give|->move\(\s*(?:this_object\(\)|who|me|this_player\(\)))/i.test(body)) continue;
      const defs = new Map();
      for (const m of src.matchAll(/#define\s+(\w+)\s+"(\/[^"]+)"/g)) defs.set(m[1], m[2].replace(/\.c$/, ''));
      const cand = new Set();
      for (const m of body.matchAll(/\b([A-Z][A-Z0-9_]{2,})\s*->\s*move\(\s*(?:this_object\(\)|who|me|this_player\(\))/g)) if (defs.has(m[1])) cand.add(defs.get(m[1]));
      for (const m of body.matchAll(/"(\/[^"]+)"\s*->\s*move\(\s*(?:this_object\(\)|who|me|this_player\(\))/g)) cand.add(m[1].replace(/\.c$/, ''));
      if (!cand.size) continue;
      const cond = [];
      for (const m of body.matchAll(/\b(?:who|me|this_player\(\))->query\("(combat_exp|shen)"\)\s*(>=|>|<=|<)\s*(-?\d+)/g)) {
        const v = Number(m[3]).toLocaleString('en-US');
        const k = m[1] === 'combat_exp' ? '经验' : '神';
        const word = m[2] === '>=' ? ' ' + v + ' 以上' : m[2] === '>' ? ' 高于 ' + v : m[2] === '<=' ? ' 不高于 ' + v : ' 低于 ' + v;
        const text = k + word + (m[1] === 'shen' && Number(m[3]) < 0 ? '（恶人方向）' : '');
        if (!cond.includes(text)) cond.push(text);
      }
      if (/query\("(?:family\/)?family_name"\)\s*!=\s*query\("(?:family\/)?family_name"/.test(body)) cond.push('同门派');
      for (const p of cand) if (items[p] && !items[p].killGive) items[p].killGive = { npc: nf, cond };
    }
    // 寻找／送货／探索任务会真正生成任务物品：放在任务 NPC 身上或随机房间里，玩家能拿到。
    // 只认这三个守护进程的物品池，其他 quest 引用仍只算「任务相关」线索。
    const QUEST_SPAWN = new Set(['/adm/daemons/quest/search', '/adm/daemons/quest/deliver', '/adm/daemons/quest/explore']);
    for (const it of Object.values(items)) {
      const q = (it.orig || []).find((e) => e[0] === 'quest' && QUEST_SPAWN.has(e[1]));
      if (q) it.questSpawn = q[1].split('/').pop();
    }
    // 来源没解析出来的物品再分两类：全库没人提到（多半是残留模板）vs 提到过但没识别出生成入口。
    for (const f of Object.keys(items)) if (!(items[f].orig || []).length && refs.has(f)) items[f].refAny = 1;
    for (const [f, o] of Object.entries(npcOrigin(mudlibDir, refs, npcs))) npcs[f].orig = pack(o);
    // 没有固定位置、也没有生成引用的，再分「有人提到」和「全库零引用」两类。
    for (const f of Object.keys(npcs)) if (!(npcs[f].orig || []).length && refs.has(f)) npcs[f].refAny = 1;
    const skName2 = (k) => (skills[k] && skills[k].name) || k;
    const ss = skillStats(mudlibDir, Object.keys(skills), skName2);
    for (const [id, e] of Object.entries(ss)) skills[id].st = e;
    for (const [id, e] of Object.entries(skillOrigin(mudlibDir, skills, skillsSrc, npcs, ss))) skills[id].orig = e;
    // 连 NPC 会、别的源码提到都没有，且全库零引用的技能文件：和物品／人物的残留模板一样单列。
    for (const [id, s] of Object.entries(skills)) if (s.orig && s.orig.why === 'none' && !refs.has('/kungfu/skill/' + id)) { s.orig.why = 'dead'; s.dead = 1; }
    // main_skill() 指向的主武功若已有学习途径，且主武功招式表里确实写着这一招，就算「随主武功习得」。
    const skillSrcOf = (id) => { try { return fs.readFileSync(path.join(mudlibDir, 'kungfu/skill', id + '.c'), 'utf8'); } catch (e) { return ''; } };
    for (const [id, s] of Object.entries(skills)) {
      if (s.dead || !s.orig || (s.teach || []).length || (s.books || []).length || (s.learn || []).length || (s.kt || []).length) continue;
      const m = /main_skill\s*\(\s*\)\s*\{\s*return\s*"([\w-]+)"/.exec(skillSrcOf(id));
      if (!m || m[1] === id) continue;
      const par = skills[m[1]];
      if (!par || par.dead) continue;
      const covered = (par.teach || []).length || (par.books || []).length || (par.learn || []).length || (par.kt || []).length || ['story', 'item', 'gift', 'move'].includes(par.orig?.why);
      if (!covered || !skillSrcOf(m[1]).includes(s.name)) continue;
      s.orig.why = 'move';
      s.orig.main = m[1];
    }
    const ps = pfmStats(mudlibDir, skills, skName2);
    for (const [id, s] of Object.entries(skills)) for (const p of s.pfm) { const e = ps[id + '/' + p.id]; if (e) Object.assign(p, e); }
    tough = toughTable(mudlibDir);
    try { rules = JSON.parse(fs.readFileSync(path.join(HERE, 'rules.json'), 'utf8')); } catch (e) { rules = null; }
    try { verify = JSON.parse(fs.readFileSync(path.join(HERE, 'verify.json'), 'utf8')); } catch (e) { verify = null; }
  }

  // 每个场景：有哪些门派出没、谁给谁开过追杀单、这里有多少间房
  for (const f of Object.keys(npcs)) {
    const sn = roomScene((npcs[f].at || [])[0] || '');
    (scenes[sn] = scenes[sn] || { rooms: 0, fams: {}, npcs: 0, feuds: [] });
    scenes[sn].npcs++;
    if (npcs[f].fam && !npcs[f].rand && !npcs[f].randFam) scenes[sn].fams[npcs[f].fam.n] = (scenes[sn].fams[npcs[f].fam.n] || 0) + 1;
  }
  for (const f of Object.keys(roomOut)) { const sn = roomScene(f); (scenes[sn] = scenes[sn] || { rooms: 0, fams: {}, npcs: 0, feuds: [] }); scenes[sn].rooms++; }
  const helpEnd = 0;
  const help = [];
  const helpRoot = path.join(mudlibDir, 'help');
  if (fs.existsSync(helpRoot)) for (const [p2, dir] of walk(helpRoot)) {
    if (dir) continue;
    const rel = path.relative(helpRoot, p2).split(path.sep).join('/');
    let raw = '';
    try { raw = fs.readFileSync(p2, 'utf8'); } catch (e) { continue; }
    // 行首对齐有意义（ASCII 地图），所以只把制表符换空格、清颜色码和命令标记，不做整体压缩
    const body = raw.replace(/\$[A-Z]{2,}\$/g, '').replace(/\$U\$/g, '').replace(/\$sp#/g, ' ').replace(/\$zj#/g, '\n')
      .replace(/^\$ZJOBACTS2\$\s*$/gm, '').replace(/^\$\d[\d,]*#\s*$/gm, '')
      .replace(/\t/g, '    ')
      .replace(/\[[a-zA-Z]:[a-zA-Z]+:([^\]]*)\]/g, '$1')
      .replace(/\x1b(?:fly|goto)\s+[a-z0-9]+/gi, '').trimEnd();
    if (!body.trim()) continue;
    // 标题只取第一行正文；跳过 ───、一一一 这类装饰分隔线，客户端的 $sp# / $zj# 也不是标题
    const sepLine = (x) => /^[─━—\-=_·.*\s]+$/.test(x) || /^(\S)\1{5,}$/.test(x);
    const firstText = body.split('\n').map((x) => x.trim()).find((x) => x && !sepLine(x));
    // 有些帮助根本没有标题：正文第一句被折行，前半句当标题会读到一半断掉。
    // 这类散文式开头（「刚入泥潭时需要…并没」）改用第一个短句作标题，正文保留整句。
    const titleText = (() => {
      if (!firstText) return rel;
      const prose = firstText.length > 12 && !/[。！？!?：:；;】）》…]$/.test(firstText) && !/\s/.test(firstText) &&
        (/[，,]$/.test(firstText) || !/[：:]/.test(firstText));
      if (!prose) return firstText;
      const clause = firstText.split(/[，,]/)[0].trim();
      return clause.length >= 8 ? clause : firstText.slice(0, 20) + '…';
    })();
    const fullTitle = titleText.replace(/\$[a-zA-Z0-9]+#?/g, ' ').replace(/\s+/g, ' ').trim();
    // 太长的标题在页头用省略号收住，正文里保留整句，别把后半段一起删掉
    const title = fullTitle.length > 40 ? fullTitle.slice(0, 40) + '…' : fullTitle;
    // 标题已经显示在页头，正文里重复的第一行去掉，免得每篇开头都写两遍
    const lines = body.split('\n');
    const dup = firstText && firstText === fullTitle && fullTitle.length <= 40 ? lines.findIndex((x) => x.trim() === firstText) : -1;
    if (dup >= 0) {
      // 标题上下各有一行分隔线时，留一行就够了
      if (dup > 0 && dup + 1 < lines.length && sepLine(lines[dup - 1].trim()) && sepLine(lines[dup + 1].trim())) lines.splice(dup - 1, 2);
      else lines.splice(dup, 1);
    }
    // 正文开头的空行和分隔线只是原始排版留下的，页头已经隔开了
    while (lines.length && (!lines[0].trim() || sepLine(lines[0].trim()))) lines.shift();
    const stem = lines.join('\n').replace(/\n{3,}/g, '\n\n').trimEnd();
    const fullText = stem.trim() ? stem : '（上游原文只有标题，没有正文。）';
    // 两篇长帮助有 9k/11k 字；截断时明说，别让读者以为原文到这里就结束了
    const x = fullText.length > 20000
      ? fullText.slice(0, 20000).replace(/\s+$/, '') + '\n\n（原文共 ' + fullText.length + ' 字，这里只显示前 20000 字；完整原文见游戏里的 help 文件。）'
      : fullText;
    help.push({ k: rel, t: title, x });
  }
  // 几篇 help 共用同一句开场白（「泥潭常用指令详细解说如下：」），
  // 用正文里的小标题区分，免得帮助列表和搜索里五张卡一模一样。
  const titleGroups = {};
  for (const h of help) (titleGroups[h.t] = titleGroups[h.t] || []).push(h);
  for (const [t, list] of Object.entries(titleGroups)) {
    if (list.length < 2) continue;
    const taken = [];
    for (const h of list) {
      const heads = [...String(h.x || '').matchAll(/^【([^】]{1,20})】$/gm)].map((m) => m[1]).slice(0, 2);
      if (!heads.length) { taken.push(null); continue; }
      taken.push(t.replace(/如下：$/, '：').replace(/：$/, '') + '：' + heads.join('、'));
    }
    if (taken.every(Boolean) && new Set(taken).size === taken.length) list.forEach((h, i) => { h.t = taken[i]; });
  }
  help.sort((a, b) => a.k.localeCompare(b.k));
  // 给门派页/武功页/物品页用的归属表（哪篇讲哪个门派、哪门武功）
  const helpIdx = helpIndex(help);
  const stems = itemStems(items);
  // 名号阶梯（rankd.c）
  const rank = rankTable(mudlibDir);
  // 门派竞技场 / 华山论剑（时间、门槛、房间都在源码里）
  const jj = arenaTable(mudlibDir);
  // 奇经八脉：8 条 174 个穴位、每穴加成、冲穴门槛、辅助丹药
  const mer = meridianTable(mudlibDir);
  // 帮会 / 同盟：建帮条件、职位权限、等级门槛、贡献兑换清单、帮战
  const org = orgTable(mudlibDir);
  const trade = tradeTable(mudlibDir);
  // 宝石与神器：四级宝石链、合成、圣化/浸入/镶嵌、摘除、强化
  const gem = gemTable(mudlibDir);
  // 指令手册：玩家能按出来的命令、用法、源码里的说明
  const cmd = cmdTable(mudlibDir);
  // 铸造：原料、报价、18 种类型、挖矿档位
  const forge = forgeTable(mudlibDir);
  const mount = mountTable(mudlibDir);
  const penalty = penaltyTable(mudlibDir);
  const auto = autoTable(mudlibDir);
  const tops = topsTable(mudlibDir);
  const sale = saleTable(mudlibDir);
  const swear = swearTable(mudlibDir);
  const marry = marryTable(mudlibDir);
  // 证婚人会在婚礼上按模板送一对戒指：这也是玩家能拿到它的明确入口。
  for (const f of marry.rings || []) if (items[f]) items[f].marryGift = 1;
  const titleCfg = titleTable(mudlibDir);
  const level = levelTable(mudlibDir);
  delete level.need;
  const daily = dailyTable(mudlibDir);
  // 连续签到奖励里的物品也标出来：这是玩家每天能拿到的固定入口，不该只剩命令引用。
  for (const f of (daily.streak && daily.streak.gifts) || []) if (items[f]) items[f].dailyGift = 1;
  const suit = suitTable(mudlibDir);
  const fight = fightTable(mudlibDir);
  const train = trainTable(mudlibDir);
  const heal = healTable(mudlibDir);
  const school = schoolTable(mudlibDir);
  const attr = attrTable(mudlibDir);
  const mall = mallTable(mudlibDir);
  const fuben = fubenTable(mudlibDir);
  const pk = pkTable(mudlibDir);
  const shimen = shimenTable(mudlibDir);
  const casino = casinoTable(mudlibDir);
  const escort = escortTable(mudlibDir);
  const reborn = rebornTable(mudlibDir);


  // 宝石页已经算清三合一链和谁给；同步到物品的来源字段，列表、搜索和看板口径一致。
  const gemById = new Map((gem.gems || []).map((g) => [g.id, g]));
  const gemUp = new Set((gem.gems || []).map((g) => g.nextId).filter(Boolean));
  for (const [f, it] of Object.entries(items)) {
    const g = gemById.get(f.split('/').pop());
    if (!g) continue;
    if (gemUp.has(g.id)) it.gemMake = 1;
    else if ((g.sources || []).length) it.gemFrom = 1;
  }

  // 尸体／猎物身上的部位：物品源码的数据表里写着「砍下／剁下 → 物品路径」。
  // 这类产出不是 new()，但同样是明确的获取方式（先有那具尸体，再 cut）。
  for (const [f, it] of Object.entries(items)) {
    for (const o of it.orig || []) {
      if (o[0] !== 'item') continue;
      let src = '';
      try { src = fs.readFileSync(path.join(mudlibDir, o[1].slice(1) + '.c'), 'utf8'); } catch (e) { continue; }
      const tail = f.split('/').pop();
      const idx = Math.max(src.indexOf('"' + f + '"'), src.indexOf('__DIR__"' + tail + '"'));
      if (idx < 0) continue;
      const ctx = src.slice(Math.max(0, idx - 240), idx + 240);
      const verb = /(砍下|剁下|割下|切下)/.exec(ctx);
      if (verb) { it.partOf = { f: o[1], v: verb[1] }; break; }
      // 部位表（set("parts", ...)）里每一格写着这一部位 clone 出哪件东西；
      // 头发这类部位自己的动词是 0，cut 时会用默认的「割下」。
      const pm = /set\("parts"\s*,\s*\(\[([\s\S]*?)\]\)\s*\)/.exec(src);
      if (!pm) continue;
      for (const e of pm[1].matchAll(/"([^"]+)"\s*:\s*\(\{\s*([^}]*?)\}\s*\)/g)) {
        const cells = e[2].split(',').map((x) => x.trim());
        const clone = cells.map((x) => (/^"(\/[^"]+)"$/.exec(x) || [])[1]).find(Boolean);
        if (clone !== f) continue;
        const v = (cells[6] || '').replace(/^"|"$/g, '');
        it.partOf = { f: o[1], v: /砍下|剁下|割下|切下/.test(v) ? v : '割下' };
        break;
      }
    }
  }

  // 积分／兑换点商店：货单 mapping 里写「物品路径: 价格」，代码按 pot 扣分再 move 给玩家。
  for (const [f, it] of Object.entries(items)) {
    for (const o of it.orig || []) {
      if (!['room', 'npc', 'sysnpc'].includes(o[0])) continue;
      let src = '';
      try { src = fs.readFileSync(path.join(mudlibDir, o[1].slice(1) + '.c'), 'utf8'); } catch (e) { continue; }
      if (!/query\("[^"]*pot"\)/.test(src) || !/->move\(\s*(?:me|this_player\(\))/.test(src)) continue;
      const re = new RegExp('"' + f.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '"\\s*:\\s*\\d+');
      if (!re.test(src)) continue;
      it.pointsShop = { f: o[1], v: /^\/d\/lunjian\//.test(o[1]) ? '论剑积分' : /^\/d\/pk\//.test(o[1]) ? 'PK 兑换点' : '积分兑换' };
      break;
    }
  }

  // 鱼类的重量/价值来自 clone/fish/fish.h（或 xia.h）：set_weight(基数 + random(跨度))，
  // value = query_weight() / 除数。运行 dump 只取到一次随机值，这里把源码里的区间补出来。
  const fishHead = (() => {
    for (const h of ['fish.h', 'xia.h']) {
      const src = (() => { try { return fs.readFileSync(path.join(mudlibDir, 'clone/fish', h), 'utf8'); } catch (e) { return ''; } })();
      const m1 = /set_weight\(\s*(\d+)\s*\+\s*random\(\s*(\d+)\s*\)\s*\)/.exec(src);
      const m2 = /query_weight\(\)\s*\/\s*(\d+)/.exec(src);
      if (m1 && m2) return { base: +m1[1], span: +m1[2], div: +m2[1] };
    }
    return null;
  })();
  if (fishHead) for (const [f, it] of Object.entries(items)) {
    if (!/^\/clone\/fish\//.test(f)) continue;
    const src = (() => { try { return fs.readFileSync(path.join(mudlibDir, f.slice(1) + '.c'), 'utf8'); } catch (e) { return ''; } })();
    if (!/#include\s+"(?:fish|xia)\.h"/.test(src)) continue;
    const hi = fishHead.base + fishHead.span - 1;
    it.wRange = [fishHead.base, hi];
    it.valueDiv = fishHead.div;
    it.vRange = [Math.floor(fishHead.base / fishHead.div), Math.floor(hi / fishHead.div)];
  }

  // 计划期间能托打杂的买道具：cmds/std/purchase.c 的 mapping 写死了「关键字 → 物品路径」。
  // 这类东西不摆商店、也没人掉，但确实是玩家在计划里花钱能拿到的一条路。
  {
    let src = '';
    try { src = fs.readFileSync(path.join(mudlibDir, 'cmds/std/purchase.c'), 'utf8'); } catch (e) {}
    const block = /mapping\s+items\s*=\s*\(\[([\s\S]*?)\]\)/.exec(src);
    if (block) for (const m of block[1].matchAll(/"([a-z]+)"\s*:\s*"(\/clone\/[^"]+)"/g)) {
      const it = items[m[2]];
      if (it && !it.planBuy) it.planBuy = m[1];
    }
  }

  // ---- 数据缺口：只写「静态反查能看到的事实」，不猜价值 ----
  const gapPlain = (it) => !!((it.sold || []).length || (it.carried || []).length || (it.found || []).length || (it.randFound || []).length || (it.drop || []).length || (it.inner || []).length || it.recipe || it.quest || it.askGive || it.storyGive || it.randRoom || it.randNpc || it.roomAct || it.eventGift || it.made || it.boxGive || it.gemMake || it.gemFrom || (it.fishAt || []).length || it.partOf || it.pointsShop || it.questSpawn || it.dailyGift || it.planBuy || it.marryGift || it.killGive);
  // 元宝商城摆出来卖的也算来源；标了 no_shop（不摆出来）的不算
  const mallBuyable = new Set((mall.items || []).filter((x) => !x.noShop).map((x) => x.id.replace(/\.c$/, '')));
  const gapItems = [];
  const gapItemsDead = [];
  for (const [f, x] of Object.entries(items)) if (!(x.orig && x.orig.length) && !gapPlain(x) && !mallBuyable.has(f)) (x.refAny ? gapItems : gapItemsDead).push({ f, name: x.name });
  const gapSkills = [];
  const gapSkillsDead = [];
  const gapSkillsMove = [];
  let gapLearnOnly = 0, gapCondTeach = 0;
  for (const [id, s] of Object.entries(skills)) {
    if ((s.teach && s.teach.length) || (s.books && s.books.length)) continue;
    if (s.dead) { gapSkillsDead.push({ id, name: s.name, type: s.type }); continue; }
    if (s.orig && s.orig.why === 'move') { gapSkillsMove.push({ id, name: s.name, type: s.type, main: s.orig.main }); continue; }
    // recognize_apprentice 已解析到师父（不收徒但能请教）的，不算「没师父也没秘籍」
    if (s.learn && s.learn.length) { gapLearnOnly++; continue; }
    // 做完任务才教的（can_learn 标记）也是明确的学习途径
    if (s.kt && s.kt.length) { gapCondTeach++; continue; }
    gapSkills.push({ id, name: s.name, type: s.type });
  }
  const gapNpcAt = [];
  for (const [f, n] of Object.entries(npcs)) if (!(n.at && n.at.length)) gapNpcAt.push({ f, name: n.name });
  // 全库没有任何文件引用的无位置人物：多半是残留模板，和物品的 dead 同样单列。
  const gapNpcDead = [];
  for (const [f, n] of Object.entries(npcs)) {
    if ((n.at && n.at.length) || (n.orig || []).length || (n.randAt || []).length) continue;
    if (npcRefs && npcRefs.has(f)) continue;
    gapNpcDead.push({ f, name: n.name });
  }
  let gapNpcAsk = 0;
  const dlgNpcs = Object.values(npcs).filter((n) => n.dlg);
  for (const n of dlgNpcs) if (!(n.ask && n.ask.length) && !(n.qa && n.qa.length)) gapNpcAsk++;
  const gapDeadAsk = Object.values(npcs).filter((n) => n.deadAsk).length;
  const gap = {
    items: { total: Object.keys(items).length, list: gapItems, dead: gapItemsDead },
    skills: { total: Object.keys(skills).length, list: gapSkills, dead: gapSkillsDead, moves: gapSkillsMove, learnOnly: gapLearnOnly, condTeach: gapCondTeach },
    npcs: { total: Object.keys(npcs).length, dlg: dlgNpcs.length, noAt: gapNpcAt, noAsk: gapNpcAsk, deadAsk: gapDeadAsk, dead: gapNpcDead },
  };
  const gift = giftTable(mudlibDir);
  for (const g of gift.gifts || []) for (const f of g.items || []) if (items[f]) items[f].eventGift = 1;
  return { title, made: new Date().toISOString().slice(0, 10), resetSec, myth: mythTable(mudlibDir, new Set(Object.keys(npcs))), life: lifeTable(mudlibDir), rquest: rquestTable(mudlibDir), fly, skills, npcs, items, consumables: consumableTable(mudlibDir, items), rooms: roomOut, fams, regions, cls, flyOf, markSrc, markUse, markStep, roomActs, scenes, quests, recipes, howIn, arranged, gated, arena, skillsSrc, events, help, helpIdx, itemStem: stems.uniq, itemStemOf: stems.stemOf, rank, jj, mer, org, trade, gem, cmd, forge, mount, penalty, auto, gap, tops, sale, swear, marry, titleCfg, level, daily, suit, fight, train, heal, school, attr, mall, fuben, pk, shimen, casino, vip: vipTable(mudlibDir), invent: inventTable(mudlibDir), league: leagueTable(mudlibDir), deep: deepTable(mudlibDir), fame: fameTable(mudlibDir), news: newsTable(mudlibDir), chat: chatTable(mudlibDir), settings: settingsTable(mudlibDir), exp: expTable(mudlibDir), nature: natureTable(mudlibDir), gift, steal: stealTable(mudlibDir), breakup: breakupTable(mudlibDir), derive: deriveTable(mudlibDir), beg: begTable(mudlibDir), poison: poisonTable(mudlibDir), combine: combineTable(mudlibDir),
    escort,
    reborn, tough, rules, verify };
}
