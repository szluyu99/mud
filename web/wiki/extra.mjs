// 百科的第二轮静态扫描：只读 mudlib 源码，不进游戏。
//   refIndex   全库「谁提到了哪个文件」反查表（引号路径、__DIR__ 相对路径、#define、"/clone/book/" + 名字 这类拼接）
//   itemOrigin 没有直接来源记录的物品：归类代码引用，保留明确的底层创建调用；为空只表示未识别
//   npcOrigin  没有固定位置记录的 NPC：列出相关代码引用，不保证实际生成或可达
//   skillOrigin 没有教学/秘籍记录的武功：按赋值、引用、类型等线索归类，不推断玩家必得或学不到
//   skillStats 每门武功的招式数值（force/attack/dodge/parry/damage/lvl）、学/练门槛
//   pfmStats   每个绝招的使用门槛、耗内力、忙乱、伤害写法
import fs from 'node:fs';
import path from 'node:path';

const rd = (p) => { try { return fs.readFileSync(p, 'utf8'); } catch (e) { return ''; } };
function walkC(dir, out = []) {
  let ents = [];
  try { ents = fs.readdirSync(dir, { withFileTypes: true }); } catch (e) { return out; }
  for (const e of ents) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walkC(p, out);
    else if (/\.[ch]$/.test(e.name)) out.push(p);
  }
  return out;
}
const SKIP_TOP = new Set(['data', 'log', 'binaries', 'u', 'help', 'doc', 'backup']);
const stripCmt = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:"])\/\/[^\n]*/g, '$1');
// include/globals.h 里的路径宏：CLASS_D("misc/sun") → "/kungfu/class/misc/sun"；CLASS_D("x") + "/y" → "/kungfu/class/x" + "/y" → 合并
const MACROS = { CLASS_D: '/kungfu/class/', SKILL_D: '/kungfu/skill/', CONDITION_D: '/kungfu/condition/', SPECIAL_D: '/kungfu/special/', HERB: '/clone/herb/', MEDICINE: '/clone/medicine/' };
function expandMacros(s) {
  s = s.replace(/\b(CLASS_D|SKILL_D|CONDITION_D|SPECIAL_D|HERB|MEDICINE)\s*\(\s*"([^"]*)"\s*\)/g, (_, k, a) => '"' + MACROS[k] + a + '"');
  // "a" + "b" 两段字面量拼接合成一段
  for (let i = 0; i < 3; i++) s = s.replace(/"([^"\n]*)"\s*\+\s*"([^"\n]*)"/g, '"$1$2"');
  return s.replace(/"\/\//g, '"/').replace(/([a-z])\/\/([a-z])/g, '$1/$2');
}

// include/globals.h 这类头文件里的整条路径宏：MAILBOX_OB "/clone/misc/mailbox"
// 只在 new(MAILBOX_OB) 里出现，光看字符串引用会把它当成没人用的文件。
const PATH_DEF = /^[ \t]*#define[ \t]+([A-Za-z_]\w*)[ \t]+"(\/(?:clone|d|kungfu|obj|quest|inherit)\/[\w\/.-]+)"/gm;
const _pathDefs = new Map();
function pathDefines(mudlibDir) {
  const key = path.resolve(mudlibDir);
  if (_pathDefs.has(key)) return _pathDefs.get(key);
  const out = new Map();
  let names = [];
  try { names = fs.readdirSync(path.join(mudlibDir, 'include')).filter((f) => /\.h$/.test(f)); } catch (e) { _pathDefs.set(key, out); return out; }
  for (const n of names) for (const m of rd(path.join(mudlibDir, 'include', n)).matchAll(PATH_DEF)) out.set(m[1], m[2].replace(/\.c$/, ''));
  _pathDefs.set(key, out);
  return out;
}
// 文件自己顶部的 #define（比全局头文件里少，但优先级更高）
function localDefines(src) {
  const out = new Map();
  for (const m of src.matchAll(PATH_DEF)) out.set(m[1], m[2].replace(/\.c$/, ''));
  return out;
}

// ---------- 反查表 ----------
export function refIndex(mudlibDir) {
  const files = [];
  for (const e of fs.readdirSync(mudlibDir, { withFileTypes: true })) {
    if (!e.isDirectory() || SKIP_TOP.has(e.name)) continue;
    walkC(path.join(mudlibDir, e.name), files);
  }
  const refs = new Map();   // target(无 .c) -> Set(引用者 rel)
  const add = (t, r) => {
    t = path.posix.normalize(t.replace(/\.c$/, ''));
    if (t === r) return;
    let s = refs.get(t);
    if (!s) refs.set(t, (s = new Set()));
    s.add(r);
  };
  const gdefs = pathDefines(mudlibDir);
  for (const p of files) {
    const rel = '/' + path.relative(mudlibDir, p).split(path.sep).join('/').replace(/\.[ch]$/, '');
    const dir = path.posix.dirname(rel) + '/';
    const s = expandMacros(stripCmt(rd(p)));
    for (const m of s.matchAll(/"(\/?(?:clone|d|kungfu|adm|quest|obj)\/[\w\/.-]+)"/g)) add(m[1].startsWith('/') ? m[1] : '/' + m[1], rel);
    for (const m of s.matchAll(/__DIR__\s*"([\w\/.-]+)"/g)) add(dir + m[1], rel);
    // 文件里直接用了全局路径宏（new(MAILBOX_OB)）：把宏展开成它定义的路径
    if (gdefs.size) {
      const defs = new Map([...gdefs, ...localDefines(s)]);
      for (const t of new Set([...s.matchAll(/\b([A-Z][A-Z0-9_]{2,})\b/g)].map((m) => m[1]))) if (defs.has(t)) add(defs.get(t), rel);
    }
    // "/clone/book/" + books[random(..)]、CLASS_D("misc/") + name：同文件里的短字符串都当成这个目录下的候选文件名
    const pre = [...s.matchAll(/"(\/(?:clone|d|kungfu)\/[\w\/-]*\/)"\s*\+/g)].map((m) => m[1]);
    for (const m of s.matchAll(/__DIR__\s*"([\w\/-]*\/)"\s*\+/g)) pre.push(path.posix.normalize(dir + m[1]) + '/');
    // #define DAN_DIR "/d/beijing/npc/dan/" 之后 new(DAN_DIR + NORMAL_LIST[...])：短名字要挂到这个目录下
    for (const m of s.matchAll(/#define\s+(\w+)\s+"(\/(?:clone|d|kungfu|obj)\/[\w\/.-]*\/)"/g)) {
      if (new RegExp('\\b' + m[1] + '\\s*\\+').test(s)) pre.push(m[2]);
    }
    if (pre.length) {
      const lits = [...new Set([...s.matchAll(/"([\w-]{2,40})"/g)].map((m) => m[1]))];
      for (const pf of pre) for (const l of lits) add(pf + l, rel);
    }
  }
  return refs;
}

// 引用者是什么：给玩家看的大类
const STORY = /^\/adm\/daemons\/story\//;
export function refKind(r) {
  if (STORY.test(r)) return 'story';
  if (/^\/adm\/daemons\/(quest|questd|autoquestd|pigd)/.test(r) || /^\/clone\/questob\//.test(r) || /^\/quest\//.test(r)) return 'quest';
  if (/^\/adm\/daemons\/(giftd|eventd|event\/|vipd|pkd|bossd|boss\/|warsd|leagued|fubend|topd)/.test(r)) return 'event';
  if (/^\/adm\/daemons\/autonpc/.test(r) || /^\/adm\/daemons\/npcd/.test(r)) return 'spawn';
  if (/^\/clone\/(shizhe|vip|box)\//.test(r) || /box/.test(r.split('/').pop())) return 'box';
  if (/^\/d\/fuben\//.test(r) || /^\/clone\/fuben\//.test(r)) return 'fuben';
  if (/^\/adm\/npc\//.test(r)) return 'sysnpc';
  if (/\/npc\//.test(r) || /^\/kungfu\/class\//.test(r) || /^\/clone\/(npc|beast)\//.test(r)) return 'npc';
  if (/^\/cmds\//.test(r)) return 'cmd';
  if (/^\/(inherit|include|feature|std)\//.test(r)) return 'base';
  if (/^\/d\//.test(r) && !/\/obj\//.test(r)) return 'room';
  if (/^\/(clone|d)\//.test(r)) return 'item';
  if (/^\/adm\//.test(r)) return 'sys';
  return 'other';
}
export const KIND_ORDER = ['quest', 'story', 'event', 'box', 'fuben', 'npc', 'sysnpc', 'room', 'item', 'spawn', 'cmd', 'sys', 'base', 'other'];

// 标题取注释里 story: 后面的描述；开发者顺手写的「->改为…」不算篇名
function storyTitle(mudlibDir, r) {
  const m = /^\/\/\s*story:\w+[ \t]+(.+)$/m.exec(rd(path.join(mudlibDir, r.slice(1) + '.c')));
  return m ? m[1].replace(/\s*->\s*改为.*$/, '').trim().slice(0, 30) : '';
}

// Base files often contain only path declarations. Keep their evidence only when
// a complete literal creation call resolves to the target item.
// 物品：load_object/get_object 后面常紧跟 move 到 NPC 或玩家身上，是真实来源；
// 人物：系统脚本里的 get_object 只是查询、不会生成可见 NPC，所以用 strict 只看 new/clone_object。
export function literalCreationTargets(mudlibDir, ref, cache = new Map(), strict = false) {
  const key = path.resolve(mudlibDir) + '\0' + ref + (strict ? '\0strict' : '');
  if (cache.has(key)) return cache.get(key);
  const raw = rd(path.join(mudlibDir, ref + '.c')) + '\n' + rd(path.join(mudlibDir, ref + '.h'));
  const withoutDocs = raw.replace(/@([A-Za-z_]\w*)\r?\n[\s\S]*?\r?\n[ \t]*\1\b/g, '');
  const src = expandMacros(stripCmt(withoutDocs));
  const cre = strict ? '(?:new|clone_object)' : '(?:new|clone_object|load_object|get_object)';
  const targets = new Set(), normalize = (p) => path.posix.normalize(p.replace(/\.c$/, ''));
  // new("d/mingjiao/obj/tieyanling") 这类漏写开头斜杠的相对路径也算；统一补成绝对路径再比对。
  for (const m of src.matchAll(new RegExp('\\b' + cre + '\\s*\\(\\s*"([^"\\n]+)"\\s*(?=[,)])', 'g'))) {
    const t = m[1].trim();
    if (!t || !t.includes('/')) continue;
    targets.add(normalize(t.startsWith('/') ? t : '/' + t));
  }
  for (const m of src.matchAll(new RegExp('\\b' + cre + '\\s*\\(\\s*__DIR__\\s*"([^"\\n]+)"\\s*(?=[,)])', 'g'))) targets.add(normalize(path.posix.join(path.posix.dirname(ref), m[1])));
  // new(MAILBOX_OB) 这种整条路径宏：展开成 MAILBOX_OB 在头文件或本文件里定义的路径
  const defs = new Map([...pathDefines(mudlibDir), ...localDefines(src)]);
  for (const m of src.matchAll(new RegExp('\\b' + cre + '\\s*\\(\\s*([A-Z][A-Z0-9_]{2,})\\s*(?=[,)])', 'g'))) {
    const target = defs.get(m[1]);
    if (target) targets.add(normalize(target));
  }
  cache.set(key, targets);
  return targets;
}

// NPC 创建时随身带的东西：carry_object() 的参数静态展开（字面量、__DIR__、变量、random 分支）。
// 运行一次抓到的实例只包含随机分支里的一个；把源码里可能的分支都并进来，避免每次构建的「谁身上有」漂移。
export function carryTargets(mudlibDir, npcFiles) {
  const normalize = (p) => path.posix.normalize(p.replace(/\.c$/, ''));
  const splitPlus = (expr) => {
    const parts = []; let d = 0, q = false, cur = '';
    for (let i = 0; i < expr.length; i++) {
      const c = expr[i];
      if (q) { cur += c; if (c === '"' && expr[i - 1] !== '\\') q = false; continue; }
      if (c === '"') { q = true; cur += c; continue; }
      if (c === '(') d++;
      else if (c === ')') d--;
      if (c === '+' && d === 0) { parts.push(cur); cur = ''; continue; }
      cur += c;
    }
    parts.push(cur);
    return parts;
  };
  const argAt = (src, open) => {
    let d = 0, q = false;
    for (let i = open; i < src.length; i++) {
      const c = src[i];
      if (q) { if (c === '"' && src[i - 1] !== '\\') q = false; continue; }
      if (c === '"') q = true;
      else if (c === '(') d++;
      else if (c === ')') { d--; if (!d) return src.slice(open + 1, i); }
    }
    return '';
  };
  // 一个文件自己的随身物品 + 它 inherit 的父类里的（generate/* 这些运行时克隆都从 chinese 等父类拿装备）
  const fileTargets = (f, seen, out) => {
    if (!f || seen.has(f)) return;
    seen.add(f);
    const raw = rd(path.join(mudlibDir, f.slice(1) + '.c'));
    if (!raw) return;
    const src = expandMacros(stripCmt(raw));
    const dir = path.posix.dirname(f) + '/';
    const vars = new Map();
    for (const m of src.matchAll(/\b([A-Za-z_]\w*)\s*=\s*"([^"\n]*)"/g)) {
      let s = vars.get(m[1]); if (!s) vars.set(m[1], (s = new Set())); s.add(m[2]);
    }
    const add = (p) => { p = normalize(p.trim()); if (/^\//.test(p) && p.includes('/')) out.add(p); };
    // add_money("silver", random(15))：数量随机甚至可能为 0，但源码明确会给这种钱；
    // 只认 NPC 自己调用，不认 who->add_money() 这类给玩家的奖励。
    for (const m of src.matchAll(/(?<![.>])\badd_money\s*\(\s*"([a-z_]+)"/g)) add('/clone/money/' + m[1]);
    for (const m of src.matchAll(/\bcarry_object\s*\(/g)) {
      const arg = argAt(src, m.index + m[0].length - 1);
      if (!arg) continue;
      const segs = splitPlus(arg).map((x) => x.trim());
      const opts = [];
      let ok = true;
      for (const seg of segs) {
        let mm;
        if ((mm = /^__DIR__\s*"([^"]*)"$/.exec(seg))) { opts.push([dir + mm[1]]); continue; }
        if ((mm = /^"([^"]*)"$/.exec(seg))) { opts.push([mm[1]]); continue; }
        if ((mm = /^\(?\s*random\s*\(\s*(\d+)\s*\)\s*(?:\+\s*(\d+)\s*)?\)?$/.exec(seg))) {
          const n = +mm[1], off = +(mm[2] || 0), a = [];
          for (let k = 0; k < n; k++) a.push(String(k + off));
          opts.push(a); continue;
        }
        if ((mm = /^([A-Za-z_]\w*)$/.exec(seg)) && vars.has(mm[1])) { opts.push([...vars.get(mm[1])]); continue; }
        ok = false; break;
      }
      if (!ok) continue;
      let combo = [''];
      for (const o of opts) combo = combo.flatMap((a) => o.map((b) => a + b));
      for (const c of combo) add(c);
    }
    for (const m of src.matchAll(/\binherit\s+([^;]+);/g)) {
      for (const part of m[1].split(',')) {
        let mm;
        if ((mm = /__DIR__\s*"([^"]+)"/.exec(part))) fileTargets(path.posix.normalize(dir + mm[1]), seen, out);
        else if ((mm = /"([^"]+)"/.exec(part))) fileTargets(mm[1].startsWith('/') ? mm[1] : '/' + mm[1], seen, out);
      }
    }
  };
  const out = new Map();
  for (const f of npcFiles) {
    const set = new Set();
    fileTargets(f, new Set(), set);
    if (set.size) out.set(f, set);
  }
  return out;
}

// 一个目标的出处：[{k: kind, r: 引用者, t?: 标题, mk?: 1 明确 new/clone 生成}]，按 KIND_ORDER 排，最多 8 条
function originOf(refs, mudlibDir, f, skip, acceptBase, created) {
  const set = refs.get(f);
  if (!set) return [];
  const out = [];
  for (const r of set) {
    if (skip && skip(r)) continue;
    const k = refKind(r);
    if (k === 'base' && !(acceptBase && acceptBase(r))) continue;
    const e = { k, r };
    if (k === 'story') e.t = storyTitle(mudlibDir, r);
    // 引用者里明确写了 new(...)／clone_object(...) 时才标生成；仅仅提到路径不标
    if (created && created(r)) e.mk = 1;
    out.push(e);
  }
  out.sort((a, b) => KIND_ORDER.indexOf(a.k) - KIND_ORDER.indexOf(b.k) || a.r.localeCompare(b.r));
  return out.slice(0, 999);
}

export function itemOrigin(mudlibDir, refs, items, hasPlainSource) {
  const out = {}, creations = new Map();
  let traced = 0, orphan = 0;
  for (const [f, it] of Object.entries(items)) {
    if (hasPlainSource(it)) continue;
    // 自己目录下的同名文件（obj/xxx 被 npc/obj/xxx 引用）照样算；只排除自身
    const created = (r) => literalCreationTargets(mudlibDir, r, creations).has(f);
    const o = originOf(refs, mudlibDir, f, undefined, created, created);
    if (o.length) { out[f] = o; traced++; } else { out[f] = []; orphan++; }
  }
  return { origin: out, traced, orphan };
}

export function npcOrigin(mudlibDir, refs, npcs) {
  const out = {}, creations = new Map();
  for (const [f, n] of Object.entries(npcs)) {
    if ((n.at || []).length) continue;
    // 人物只认 new/clone_object：get_object/load_object 在 npcd 这类脚本里只是查询或取存档。
    const created = (r) => literalCreationTargets(mudlibDir, r, creations, true).has(f);
    // NPC 仍然不接受 base 类引用（底层 new 规则会误报），只给已有出处补「生成」标记。
    out[f] = originOf(refs, mudlibDir, f, undefined, undefined, created);
  }
  return out;
}

// ---------- 武功 ----------
function numField(block, k) {
  const m = new RegExp('"' + k + '"\\s*:\\s*(-?\\d+)').exec(block);
  return m ? +m[1] : null;
}
function actionsOf(src) {
  // 普通出招表不一定叫 action：南海玄功/葵花魔功拆成 actionf/actionw，
  // 不败神功是 action_default/action_whip，弹指神通是 action_finger。
  // 只认 action 会把这些有完整数值的武功误报成「没有招式表」。
  const tables = [...src.matchAll(/mapping\s*\*\s*(\w*action\w*)\s*=\s*\(\{([\s\S]*?)\n\}\);/g)];
  if (!tables.length) return [];
  const out = [], seen = new Set();
  // C 里长描写常拆成几个相邻字符串字面量，拼起来才是完整的一句
  const litAfter = (b, key) => {
    const mm = new RegExp('"' + key + '"\\s*:\\s*((?:"(?:[^"\\\\]|\\\\.)*"\\s*)+)').exec(b);
    return mm ? [...mm[1].matchAll(/"((?:[^"\\]|\\.)*)"/g)].map((x) => x[1]).join('') : '';
  };
  for (const m of tables) {
    for (const b of m[2].split(/\(\[/).slice(1)) {
      const rawAct = litAfter(b, 'action');
      if (rawAct && seen.has(rawAct)) continue;
      let nm = litAfter(b, 'skill_name');
      if (!nm) nm = (/「([^」]{1,12})」/.exec(rawAct) || [])[1] || '';
      const a = { n: nm };
      for (const k of ['force', 'attack', 'dodge', 'parry', 'damage', 'lvl']) { const v = numField(b, k); if (v !== null) a[k] = v; }
      const dt = litAfter(b, 'damage_type');
      if (dt) a.t = dt;
      if (rawAct) { a.a = rawAct; seen.add(rawAct); }
      out.push(a);
    }
  }
  return out;
}
// 招式描写里的 LPC 占位符换成看得懂的字，顺带去掉颜色标记和行内多余空白
function sayable(t) {
  return String(t)
    .replace(/\$N/g, '你').replace(/\$n/g, '对手').replace(/\$w/g, '兵器').replace(/\$l/g, '要害')
    // 桃花岛掌法这一句把部位写成了 $1，战斗消息不会替换它；按语义当 $l 处理
    .replace(/\$1(?![0-9])/g, '要害')
    .replace(/\$[A-Za-z]/g, '')
    .replace(/\$[a-z]+#/g, '')
    .replace(/\\n/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}
// 函数体（到第一个顶格的 }）
function fnBody(src, name) {
  const m = new RegExp('\\b' + name + '\\s*\\([^)]*\\)\\s*\\{').exec(src);
  if (!m) return '';
  const rest = src.slice(m.index + m[0].length);
  const end = rest.search(/\n\}/);
  return end < 0 ? rest : rest.slice(0, end);
}
const STAT = { max_neili: '内力上限', neili: '内力', max_jingli: '精力上限', jingli: '精力', qi: '气血', jing: '精', combat_exp: '经验',
  str: '膂力', int: '悟性', con: '根骨', dex: '身法', shen: '神', age: '年龄', potential: '潜能' };
// 从一段函数体里抽「< 数字 就拒绝」的门槛
function gates(body, skName) {
  const out = [];
  const seen = new Set();
  const push = (t) => { if (!seen.has(t)) { seen.add(t); out.push(t); } };
  // 门槛 0 只是源码的防御性检查：这些值不会小于 0，写出来反而像一条要求
  for (const m of body.matchAll(/query_skill\(\s*"([\w-]+)"\s*(,\s*1\s*)?\)\s*<\s*(\d+)/g)) if (+m[3] > 0) push(skName(m[1]) + (m[2] ? '' : '（有效）') + ' ≥ ' + m[3]);
  for (const m of body.matchAll(/query\(\s*"(max_neili|neili|max_jingli|jingli|qi|jing|combat_exp|str|int|con|dex|age)"\s*\)\s*<\s*(\d+)/g)) if (+m[2] > 0) push(STAT[m[1]] + ' ≥ ' + m[2]);
  for (const m of body.matchAll(/query_(str|int|con|dex)\(\s*\)\s*<\s*(\d+)/g)) if (+m[2] > 0) push('后天' + STAT[m[1]] + ' ≥ ' + m[2]);
  for (const m of body.matchAll(/query_skill\(\s*"([\w-]+)"\s*,\s*1\s*\)\s*<\s*(?:\(int\))?\s*me->query_skill\(\s*"([\w-]+)"\s*,\s*1\s*\)/g)) push(skName(m[1]) + ' 不低于 ' + skName(m[2]));
  for (const m of body.matchAll(/query_skill\(\s*"([\w-]+)"\s*,\s*1\s*\)\s*>\s*(?:\(int\))?\s*me->query_skill\(\s*"([\w-]+)"\s*,\s*1\s*\)\s*\+\s*(\d+)/g)) push(skName(m[1]) + ' 不能比 ' + skName(m[2]) + ' 高 ' + m[3] + ' 级以上');
  if (/query\(\s*"gender"\s*\)\s*!=\s*"女性"/.test(body) || /"gender"\)\s*==\s*"男性"[\s\S]{0,40}notify_fail/.test(body)) push('只有女性能学');
  if (/query\(\s*"gender"\s*\)\s*!=\s*"男性"/.test(body)) push('只有男性能学');
  if (/query\(\s*"gender"\s*\)\s*==\s*"无性"/.test(body)) push('太监不能学');
  const fam = /family\/family_name"\)\s*!=\s*"([^"]+)"/.exec(body);
  if (fam) push('必须是' + fam[1] + '弟子');
  if (/query_temp\(\s*"weapon"\s*\)/.test(body)) {
    const sk = /skill_type"\)\s*!=\s*"(\w+)"/.exec(body);
    if (sk) push('手里要拿' + skName(sk[1]) + '类兵器');
    else if (/notify_fail\("[^"]*(空手|徒手|赤手)/.test(body)) push('必须空手');
  }
  return out.slice(0, 8);
}
function costs(body) {
  const out = {};
  for (const m of body.matchAll(/receive_damage\(\s*"(qi|jing)"\s*,\s*(\d+)/g)) out[m[1]] = +m[2];
  for (const m of body.matchAll(/add\(\s*"(neili|jingli)"\s*,\s*-\s*(\d+)/g)) out[m[1]] = +m[2];
  return out;
}

export function skillStats(mudlibDir, skillIds, skName) {
  const out = {};
  const base = path.join(mudlibDir, 'kungfu/skill');
  for (const id of skillIds) {
    const src = stripCmt(rd(path.join(base, id + '.c')));
    if (!src) continue;
    const e = {};
    const acts = actionsOf(src);
    // 招式描写里的占位符换成玩家看得懂的字（源码里 $N 是出手的人、$n 是对手、$w 是兵器、$l 是部位）
    if (acts.length) e.act = acts.slice(0, 40).map((x) => { if (x.a) x.a = sayable(x.a); return x; });
    const vl = fnBody(src, 'valid_learn');
    if (vl) { const g = gates(vl, skName); if (g.length) e.learn = g; }
    const ps = fnBody(src, 'practice_skill');
    if (ps) {
      const g = gates(ps, skName);
      if (g.length) e.prac = g;
      const c = costs(ps);
      if (Object.keys(c).length) e.cost = c;
      if (/return\s+notify_fail\([^)]*(只能|不能|无法)[^)]*练/.test(ps) && !/receive_damage|add\(/.test(ps)) e.noprac = 1;
    }
    if (/int\s+hit_ob\s*\(|mixed\s+hit_ob\s*\(/.test(src)) e.hit = 1;
    if (/int\s+valid_learn[^{]*\{\s*return\s+0\s*;/.test(src) || /valid_learn[^{]*\{\s*return\s+notify_fail/.test(src)) e.nolearn = 1;
    if (Object.keys(e).length) out[id] = e;
  }
  return out;
}

// 绝招：kungfu/skill/<id>/[perform|exert/]xxx.c
export function pfmStats(mudlibDir, skills, skName) {
  const out = {};
  const base = path.join(mudlibDir, 'kungfu/skill');
  for (const [id, s] of Object.entries(skills)) {
    for (const p of s.pfm || []) {
      const cands = [id + '/' + p.id, id + '/perform/' + p.id, id + '/exert/' + p.id];
      let src = '', rel = '';
      for (const c of cands) { src = rd(path.join(base, c + '.c')); if (src) { rel = '/kungfu/skill/' + c; break; } }
      if (!src) continue;
      src = stripCmt(src);
      const body = fnBody(src, p.k === 'exert' ? 'exert' : 'perform') || src;
      const e = { f: rel };
      const req = gates(body, skName);
      // 有些门槛写成 (skill = me->query_skill("x", 1)) < 60，gates() 只认直接比较，会漏。
      for (const m of body.matchAll(/\(\s*\w+\s*=\s*[^()]*query_skill\(\s*"([\w-]+)"\s*,\s*1\s*\)\s*\)\s*<\s*(\d+)/g))
        if (+m[2] > 0) req.push(skName(m[1]) + ' ≥ ' + m[2]);
      if (/query_temp\(\s*"hmg_dzjm"\s*\)/.test(body)) req.push('先用蛤蟆功「倒转经脉」蓄力');
      if (/query_temp\(\s*"handing"\s*\)/.test(body)) req.push('手里要有暗器');
      if (/query_amount\(\)\s*<\s*1|weapon->query_amount/.test(body)) req.push('暗器还有剩余');
      if (req.length) e.req = [...new Set(req)];
      if (/can_perform\//.test(body)) e.need = 1;   // 要先学会（师父教或者奇遇）
      const ne = [...body.matchAll(/add\(\s*"neili"\s*,\s*-\s*(\d+)\s*\)/g)].map((m) => +m[1]);
      const dyn = /neili_cost\s*=\s*([^;]{2,80});/.exec(body);
      if (ne.length) e.neili = Math.max(...ne);
      else if (dyn) e.neili = dyn[1].replace(/\(int\)\s*/g, '').replace(/\s+/g, ' ').trim() + (/neili_cost\s*<\s*20/.test(body) ? '，最低 20' : '');
      else if (/set\(\s*"neili"\s*,\s*0\s*\)/.test(body)) e.neili = '耗尽当前内力';
      const bz = [...body.matchAll(/me->start_busy\(\s*(\d+)\s*\)/g)].map((m) => +m[1]);
      if (bz.length) e.busy = Math.max(...bz);
      const tb = /target->start_busy\(\s*([^;]{1,30})\)\s*;/.exec(body);
      if (tb) e.tbusy = tb[1].trim();
      const dm = /damage\s*=\s*([^;]{2,80});/.exec(body);
      const rw = /receive_wound\(\s*"qi"\s*,\s*([^;]{2,80})/.exec(body);
      if (dm && !/^\s*0\s*$/.test(dm[1])) e.dmg = dm[1].replace(/\(int\)\s*/g, '').replace(/\s+/g, ' ').trim();
      else if (rw) e.dmg = rw[1].replace(/\(int\)\s*/g, '').replace(/,\s*[a-zA-Z_]\w*\s*\)?\s*$/, '').replace(/\s+/g, ' ').trim();
      const hit = /if\s*\(\s*(ap\s*[^)]{2,60}dp[^)]{0,40})\)/.exec(body);
      if (hit) e.hit = hit[1].replace(/\s+/g, ' ').trim();
      const tm = /query_temp\(\s*"[\w\/]*"\s*\)[\s\S]{0,30}notify_fail\("([^"]{4,40})/.exec(body);
      if (tm && /已经|正在/.test(tm[1])) e.once = tm[1].replace(/\\n$/, '');
      out[id + '/' + p.id] = e;
    }
  }
  return out;
}

// 没人教、没秘籍的武功：从哪儿来
//   story 奇遇给   gift 物品/任务/房间里 set_skill   part 是另一门武功里的一路（降龙十八掌的一掌、六脉神剑的一脉）
//   base 自创武功的基本功   know 知识类   npc 只有 NPC 会   none 源码里找不到给玩家的地方
export function skillOrigin(mudlibDir, skills, skillsSrc, npcs, sstats) {
  const out = {};
  const createSrc = rd(path.join(mudlibDir, 'cmds/skill/create.c')) + rd(path.join(mudlibDir, 'cmds/skill/invent.c'));
  const knownBy = {};
  for (const [f, n] of Object.entries(npcs)) for (const k of Object.keys(n.sk || {})) (knownBy[k] ||= []).push(f);
  const storyGives = {};
  const sdir = path.join(mudlibDir, 'adm/daemons/story');
  let sfiles = [];
  try { sfiles = fs.readdirSync(sdir).filter((x) => x.endsWith('.c')); } catch (e) { /* none */ }
  for (const sf of sfiles) {
    const src = rd(path.join(sdir, sf));
    const t = (/^\/\/\s*story:\w+[ \t]+(.+)$/m.exec(src) || [])[1] || sf.replace(/\.c$/, '');
    for (const m of src.matchAll(/set_skill\(\s*"([\w-]+)"/g)) (storyGives[m[1]] ||= []).push({ r: '/adm/daemons/story/' + sf.replace(/\.c$/, ''), t: t.trim() });
  }
  // 「另一门武功里提到它」：skill 文件里出现 "<id>"（排除自己）
  const parentOf = {};
  const kdir = path.join(mudlibDir, 'kungfu/skill');
  let kfiles = [];
  try { kfiles = fs.readdirSync(kdir).filter((x) => x.endsWith('.c')); } catch (e) { /* none */ }
  const ids = new Set(Object.keys(skills));
  for (const kf of kfiles) {
    const me = kf.replace(/\.c$/, '');
    const src = stripCmt(rd(path.join(kdir, kf)));
    for (const m of src.matchAll(/"([\w-]+)"/g)) if (m[1] !== me && ids.has(m[1]) && !(skills[m[1]].teach || []).length) (parentOf[m[1]] ||= new Set()).add(me);
  }
  // 物品里 set_skill / improve_skill（读了就会的书、吃了就会的丹）
  const itemGives = {};
  for (const top of ['clone', 'd']) for (const p of walkC(path.join(mudlibDir, top))) {
    if (!/\/obj\/|^.*\/clone\//.test(p)) continue;
    const s = rd(p);
    if (!/(set_skill|improve_skill)\(/.test(s)) continue;
    const rel = '/' + path.relative(mudlibDir, p).split(path.sep).join('/').replace(/\.c$/, '');
    // clone/npc/killer 这类是 NPC，不是玩家能读/吃的东西；别把 NPC 的 set_skill 当成物品线索。
    if (npcs[rel]) continue;
    for (const m of s.matchAll(/(?:set_skill|improve_skill)\(\s*"([\w-]+)"/g)) (itemGives[m[1]] ||= new Set()).add(rel);
  }
  for (const [id, s] of Object.entries(skills)) {
    if ((s.teach || []).length || (s.books || []).length) continue;
    const e = { why: '' };
    const st = storyGives[id];
    const ig = [...(itemGives[id] || [])];
    // 有些 NPC 文件不在 npc/ 或 kungfu/class/ 下（例如红花会的 d/hangzhou/honghua/chen），
    // 只按路径过滤会把它们的 set_skill 误当成玩家赠功线索；用 NPC 表排除更可靠。
    const src = (skillsSrc[id] || []).filter((r) => !npcs[r] && !/\/npc\/|^\/kungfu\/class\//.test(r));
    const kb = knownBy[id] || [];
    const par = [...(parentOf[id] || [])].filter((p) => p !== id && skills[p]);
    if (st) { e.why = 'story'; e.from = st; }
    else if (ig.length) { e.why = 'item'; e.from = ig.map((r) => ({ r })); }
    else if (src.length) { e.why = 'gift'; e.from = src.map((r) => ({ r, k: refKind(r) })); }
    else if (par.length && !kb.length) { e.why = 'part'; e.par = par; }
    else if (createSrc.includes('"' + id + '"')) e.why = 'base';
    else if (s.type === 'knowledge') e.why = 'know';
    else if (kb.length) e.why = 'npc';
    else e.why = 'none';
    if (kb.length) e.npc = kb;
    if (par.length) e.par = par;
    if (sstats[id] && sstats[id].nolearn) e.nolearn = 1;
    out[id] = e;
  }
  return out;
}

// NPC 强度：游戏里 look 给的评价（cmds/std/look.c 的 tough_level_desc / look_exp 表）
export function toughTable(mudlibDir) {
  const src = rd(path.join(mudlibDir, 'cmds/std/look.c'));
  const desc = [...(/tough_level_desc\s*=\s*\(\{([\s\S]*?)\}\);/.exec(src) || ['', ''])[1].matchAll(/"([^"]+)"/g)].map((m) => m[1]);
  const exp = ((/look_exp\s*=\s*\(\{([\s\S]*?)\}\);/.exec(src) || ['', ''])[1].match(/\d+/g) || []).map(Number);
  return desc.length && exp.length ? { desc, exp } : null;
}

// ---------- 帮助篇章接到页面上 ----------
// 游戏 help 里有一批「讲哪个门派」「讲哪门武功」的篇章，现在只在 help 页按目录排着。
// 这里给每篇标一个归属，页面就能在门派页/武功页/物品页里直接链过去。
const HELP_FAM = {
  'menpai/shaolin': ['少林派', '少林寺'], 'menpai/wudang': ['武当派'], 'menpai/huashan': ['华山派', '华山剑宗'],
  'menpai/emei': ['峨嵋派'], 'menpai/quanzhen': ['全真教'], 'menpai/xingxiu': ['星宿派'], 'menpai/xueshan': ['雪山寺'],
  'menpai/gumu': ['古墓派'], 'menpai/taohua': ['桃花岛'], 'menpai/xiaoyao': ['逍遥派'], 'menpai/lingjiu': ['灵鹫宫'],
  'menpai/murong': ['慕容世家'], 'menpai/duan': ['段氏皇族', '大理段家'], 'menpai/gaibang': ['丐帮'],
  'menpai/hu': ['关外胡家'], 'menpai/ouyang': ['欧阳世家'], 'menpai/shenlong': ['神龙教'],
  'menpai/xuedao': ['血刀门'], 'menpai/mizong': ['密宗'], 'menpai/wuguan': ['金牛武馆'],
};
// 讲一门具体武功的篇章（公共武学）
const HELP_SKILL = { 'skills/dragon': 'dragon-strike', 'skills/hubo': 'zuoyou-hubo', 'skills/jiujian': 'lonely-sword', 'skills/liumai': 'six-finger', 'skills/pixie': 'pixie-jian', 'pixie-jian': 'pixie-jian' };
// 讲武学体系/系统的篇章（武功页、物品页挂）
const HELP_SYS = {
  skill: ['skills/skills', 'skills/skills2', 'skills/skills3', 'force', 'cmdskill'],
  item: ['system/baowu', 'system/miji', 'system/armor', 'system/weapon', 'system/poison', 'system/product'],
  room: ['system/room', 'system/building'], life: ['system/marry', 'system/league'], misc: ['system/quest', 'system/work', 'system/closed', 'system/challenge', 'system/event', 'system/transport', 'system/meridian', 'system/settings', 'system/backup', 'system/intro'],
};
// 篇章标题：门派简介的「标题」字段被装饰线占着，真正的标题在正文第一行【…】里
export function helpTitle(h) {
  const first = String(h.x || '').split('\n').map((s) => s.trim()).find((s) => s && !/^[一─—－\-\s]+$/.test(s)) || '';
  const m = /^【([^】]{2,20})】$/.exec(first.replace(/\s+/g, ''));
  if (m) return m[1];
  const t = String(h.t || '').trim();
  return /^[一─—－\-\s]+$/.test(t) ? '' : t;
}
// help 正文是等宽排版的硬换行：把被折断的一句话接回去，空行当分段
export function helpPara(x) {
  const out = [];
  let buf = '';
  for (const raw of String(x || '').split('\n')) {
    const line = raw.replace(/\s+$/, '');
    if (!line.trim()) { if (buf) { out.push(buf); buf = ''; } continue; }
    if (/^[一─—－\-\s]+$/.test(line)) { if (buf) { out.push(buf); buf = ''; } continue; }
    buf = buf ? buf + line.trim() : line.trim();
  }
  if (buf) out.push(buf);
  return out;
}
// 分类表：items 里每条 {k, sec, cat(门派/武功/人物), para(段落), n(字数)}
export function helpIndex(help) {
  const out = [];
  const byKey = {};
  for (const h of help || []) byKey[h.k] = h;
  for (const [k, fams] of Object.entries(HELP_FAM)) {
    const h = byKey[k];
    if (!h) continue;
    // 「人物简介」的篇章按人物挂到门派，「门派简介」的按门派挂
    const isNpc = /人物/.test(helpTitle(h));
    out.push({ k, fam: fams, isNpc, para: helpPara(h.x), n: String(h.x || '').length });
  }
  // 专题按武功 id 挂（页面拿 id 找，不靠名字对不对得上）
  const sk = {};
  for (const [k, sid] of Object.entries(HELP_SKILL)) {
    const h = byKey[k];
    if (!h) continue;
    (sk[sid] = sk[sid] || []).push({ k, t: helpTitle(h), para: helpPara(h.x), n: String(h.x || '').length });
  }
  const sys = {};
  for (const [sec, ks] of Object.entries(HELP_SYS)) {
    for (const k of ks) {
      const h = byKey[k];
      if (!h) continue;
      (sys[sec] = sys[sec] || []).push({ k, t: helpTitle(h), n: String(h.x || '').length });
    }
  }
  return { fam: out, skill: sk, sys };
}

// ---------- help 正文里的物品名 → 物品页 ----------
// 正文是按格子排的，东西可能被折两行，所以先把换行去掉再找；名字只认「物品名里去掉修饰词的词干」，
// 免得把「剑」这种通用字全连过去：词干至少两个字，且在全表里只指向一个名字。
const ITEM_STRIP = /^(普通|破旧|精致|上品|中品|下品|大|小|粗|细|旧|新|脏|乾|干|湿|生|熟|青|白|红|碧|紫|黑|金|银|铁|铜|钢|木|竹|石|布|皮|革|玉|药|一|两|三|四|五|六|七|八|九|十|几|半|把|柄|张|块|个|条|只|件|副)/;
export function itemStems(items) {
  // 物品名 → 词干列表；词干 → 名字集合（只保留唯一指向的）
  const stemNames = new Map();
  const stemOf = {};
  for (const [f, it] of Object.entries(items || {})) {
    const nm = it && it.name;
    if (!nm || nm.length < 2) continue;
    const t = nm.replace(ITEM_STRIP, '').replace(ITEM_STRIP, '');
    const cands = new Set();
    if (t.length >= 2 && t !== nm) cands.add(t);
    if (nm.length >= 2) cands.add(nm);
    for (const c of cands) { if (!stemNames.has(c)) stemNames.set(c, new Set()); stemNames.get(c).add(nm); }
    if (t.length >= 2 && t !== nm) stemOf[f] = t;
  }
  const uniq = new Map();
  for (const [c, ns] of stemNames) if (ns.size === 1) uniq.set(c, [...ns][0]);
  return { uniq: Object.fromEntries(uniq), stemOf };
}

// ---------- 名号（rankd.c） ----------
// 游戏里 look 一个人，头顶那个【…】就是 rankd.c 的 query_rank 算出来的：
// 先看 fight_rank（天下第几），再按性别分成两套大阶梯（正气/邪气/偷窃/PKS 分档），
// 落到具体门派还有门派专属的一串（武当「道长」、华山「剑圣」、丐帮「九袋长老」…），
// 最后按身份 class 兜底（和尚「僧人」、道士「云游道士」…）。
// 这里把这几套阶梯原样搬出来，页面就能回答「我这样练下去会叫什么」。
function stripAnsi(s) {
  return String(s).replace(/\$[A-Z]{2,}\$/g, '').replace(/\$NOR\$/g, '').replace(/\$[A-Z]+\$/g, '');
}
// LPC 字符串字面量 → 纯文本（去掉颜色宏和拼接）
function lpcText(expr) {
  const parts = [...String(expr).matchAll(/"([^"]*)"/g)].map((m) => m[1]);
  return stripAnsi(parts.join('')).replace(/\s+/g, ' ').trim();
}
// 把一段 switch/case 里的 if 链读成 [{need, text}]：need 是一句人话，text 是称号
function rankChain(body, ctx) {
  const out = [];
  const re = /(?:if|else\s+if)\s*\(([^)]*(?:\([^)]*\))?[^)]*)\)\s*\n?\s*\{?\s*\n?\s*return\s+([^;]+);/g;
  for (const m of body.matchAll(re)) { const t = lpcText(m[2]); if (t) out.push({ need: condText(m[1], ctx), text: t }); }
  return out;
}
const RN = { exp: '等级', shen: '正气', PKS: 'PK 数', thief: '偷窃次数', budd: '佛学', age: '年龄' };
function condText(c, ctx) {
  const bits = [];
  for (const m of String(c).matchAll(/query\(\s*"([a-zA-Z_]+)"\s*\)\s*(>=|<=|>|<|==|!=)\s*(-?\d+)/g)) {
    const nm = RN[m[1]] || m[1];
    bits.push(nm + m[2].replace('>=', ' ≥ ').replace('<=', ' ≤ ').replace('>', ' > ').replace('<', ' <').replace('==', ' = ') + m[3]);
  }
  for (const m of String(c).matchAll(/\b(exp|shen|budd|age)\s*(>=|<=|>|<)\s*(-?\d+)/g)) {
    bits.push((RN[m[1]] || m[1]) + ' ' + m[2] + ' ' + m[3]);
  }
  if (!bits.length) return ctx || '其它情况';
  return bits.join(' 且 ');
}
export function rankTable(mudlibDir) {
  const src = rd(path.join(mudlibDir, 'adm/daemons/rankd.c'));
  if (!src) return null;
  const qr = fnBody(src, 'query_rank');
  if (!qr) return null;
  const out = { fight: [], gender: {}, respect: [], rude: [], self: [] };
  // 天下第一/二/三
  for (const n of [1, 2, 3]) {
    const m = new RegExp('fight_rank"\\s*\\)\\s*==\\s*' + n + '[\\s\\S]{0,400}?return\\s+([^;]+);').exec(qr);
    if (m) out.fight.push({ rank: n, text: lpcText(m[1]) });
  }
  // 性别两大分支：query_rank 里第一处 switch(gender)，case "女性" 到 case "男性"/default 之间是女版，
  // 之后到函数尾是男版（男版里还套了自己的 switch(wizhood)）。
  const sw = qr.search(/switch\(ob->query\("gender"\)\)/);
  const body = sw >= 0 ? qr.slice(sw) : qr;
  const femStart = body.indexOf('case "女性"');
  // 女版自己有一处 switch(wizhood)，男版（default:）又有一处，第二处才是男版开头
  const w1 = body.indexOf('switch(wizhood(ob))', femStart + 1);
  const w2 = w1 < 0 ? -1 : body.indexOf('switch(wizhood(ob))', w1 + 5);
  const maleStart = w2 > w1 ? w2 : body.indexOf('case "男性"', femStart + 10);
  const femBody = femStart >= 0 ? body.slice(femStart, maleStart > femStart ? maleStart : undefined) : '';
  const maleBody = maleStart >= 0 ? body.slice(maleStart) : body;
  // 通用阶梯：按 PKS / 正气 / 偷窃分档，读到门派 switch 之前为止
  const ladder = (bd) => {
    const idx = bd.search(/PKS"\s*\)\s*>\s*\d+/);
    if (idx < 0) return [];
    const tail = bd.slice(idx);
    const end = tail.search(/else\s*\n?\s*switch\(menpai\)|\n\s*switch\(menpai\)/);
    return rankChain(end < 0 ? tail : tail.slice(0, end));
  };
  out.gender['女性'] = { tiers: ladder(femBody), fams: famRank(femBody), classes: classRank(femBody) };
  out.gender['男性'] = { tiers: ladder(maleBody), fams: famRank(maleBody), classes: classRank(maleBody) };
  // 称呼三套（respect / rude / self）
  for (const [fn, key] of [['query_respect', 'respect'], ['query_rude', 'rude'], ['query_self', 'self']]) {
    const b = fnBody(src, fn);
    if (!b) continue;
    const rows = [];
    for (const m of b.matchAll(/(?:case\s+"([^"]+)"\s*:|default\s*:)\s*([\s\S]{0,300}?)break;/g)) {
      const who = m[1] || '其它身份';
      const tr = [];
      for (const r of m[2].matchAll(/if\s*\(([^)]*)\)\s*return\s+"([^"]*)"\s*;/g)) tr.push({ need: condText(r[1], ''), text: r[2] });
      const d = /return\s+"([^"]*)"\s*;/.exec(m[2]);
      if (d && !tr.length) tr.push({ need: '其它', text: d[1] });
      if (tr.length) rows.push({ who, tiers: tr });
    }
    out[key] = rows;
  }
  return out;
}
// 门派专属阶梯：switch(menpai) 里每个 case 的 if 链
function famRank(body) {
  const i = body.search(/switch\(menpai\)/);
  if (i < 0) return {};
  // 门派 switch 到「按身份兜底」那一层就结束，别把 class 的 case 混进来
  let seg = body.slice(i);
  const cs = seg.search(/switch\(ob->query\("class"\)\)/);
  if (cs > 0) seg = seg.slice(0, cs);
  const out = {};
  const re = /case\s+"([^"]+)"\s*:((?:(?!case\s+"|default\s*:)[\s\S])*)/g;
  for (const m of seg.matchAll(re)) {
    const ch = rankChain(m[2]);
    if (ch.length) out[m[1]] = ch;
  }
  const dm = /default\s*:([\s\S]*)$/.exec(seg);
  if (dm) { const ch = rankChain(dm[1]); if (ch.length) out['（其它门派）'] = ch; }
  return out;
}
// 身份兜底：switch(class) 里的固定称号
function classRank(body) {
  const i = body.search(/switch\(ob->query\("class"\)\)/);
  if (i < 0) return [];
  // 连着写的 case "a": case "b": 共用一个返回值，先合并成一个键
  const seg = body.slice(i).replace(/case\s+"([^"]+)"\s*:\s*\n?\s*(?=case\s+")/g, 'case "$1":\n').replace(/case\s+"([^"]+)"\s*:\s*case\s+"([^"]+)"/g, 'case "$1、$2"');
  const out = [];
  for (const m of seg.matchAll(/case\s+"([^"]+)"\s*:([\s\S]*?)(?=case\s+"|default\s*:|\}\s*\}|$)/g)) {
    const ch = rankChain(m[2]);
    if (ch.length) { const last = ch[ch.length - 1]; out.push({ cls: m[1], text: last.text, need: ch.length > 1 ? last.need : '' }); continue; }
    const d = /return\s+([^;]+);/.exec(m[2]);
    if (d) { const t = lpcText(d[1]); if (t) out.push({ cls: m[1], text: t, need: '' }); }
  }
  const dm = /default\s*:([\s\S]*?)(?=\}\s*\}|$)/.exec(seg);
  if (dm) { const ch = rankChain(dm[1]); if (ch.length) out.push({ cls: '（其它）', text: ch[ch.length - 1].text, need: '' }); }
  return out;
}

// ---------- 门派竞技 / 华山论剑（d/<门派>/jingji、d/lunjian） ----------
// 每个门派都有一套竞技场（6 间房，华山 12 间），报名时间、资格、赛制全写在 include/huodong.h
// 和各门派的 jingji/enter.c 里。周末晚上打，现在百科一个字没提，这里把它们抽出来。
export function arenaTable(mudlibDir) {
  const out = [];
  const hue = rd(path.join(mudlibDir, 'include/huodong.h')) || '';
  const num = (k) => { const m = new RegExp('#define\\s+' + k + '\\s+(\\d+)').exec(hue); return m ? +m[1] : null; };
  // localtime(now)[1] 是分钟：报名条件是 [1] <= MENPAI_PRE，也就是 21:00–21:09 报，21:10 自动开赛
  const day = num('MENPAI_DAY'), hour = num('MENPAI_HOUR'), pre = num('MENPAI_PRE'), span = num('MENPAI_TIME');
  // 报名门槛、赛制都在共享的 include/jjenter.h 里，各门派只有 FAMILY 和房间不同
  const shared = rd(path.join(mudlibDir, 'include/jjenter.h')) || '';
  const sg = (re) => { const m = re.exec(shared); return m ? +m[1] : null; };
  const ageMin = sg(/query\("age"\)\s*<\s*(\d+)/);
  const expMin = sg(/query\("combat_exp",?\s*1?\)?\s*<\s*(\d+)/);
  const cmd = (/add_action\("(\w+)"/.exec(shared) || [])[1] || '';
  const roomNames = [...shared.matchAll(/__DIR__"([a-z]+)"/g)].map((m) => m[1]);
  const rule = [...shared.matchAll(/tell_object\(me,\s*"([^"]{6,})"/g)].map((m) => stripAnsi(m[1])).slice(0, 3);
  const dRoot = path.join(mudlibDir, 'd');
  // 有的门派不止一套竞技场（华山 jingji 之外还有个 jingji2），都算这家门派的
  const grounds = [];
  for (const d of fs.readdirSync(dRoot)) {
    const dd = path.join(dRoot, d);
    if (!fs.statSync(dd).isDirectory()) continue;
    for (const sub of fs.readdirSync(dd).filter((x) => /^jingji\d*$/.test(x) && fs.existsSync(path.join(dd, x, 'enter.c')))) grounds.push([d, sub]);
  }
  for (const [d, sub] of grounds) {
    const enter = rd(path.join(dRoot, d, sub, 'enter.c')) || '';
    const fam = (/FAMILY\s+"([^"]+)"/.exec(enter) || [])[1] || d;
    // 同一门派第二套场地（华山 jingji2 是剑宗场），沿用该门派的名字但标注来源目录
    const jd = path.join(dRoot, d, sub);
    const files = fs.readdirSync(jd).filter((f) => f.endsWith('.c')).map((f) => f.replace(/\.c$/, ''));
    const rooms = files.filter((f) => roomNames.includes(f)).map((f) => '/d/' + d + '/' + sub + '/' + f);
    out.push({
      dir: '/d/' + d + '/' + sub, fam, key: d, group: sub === 'jingji' ? '' : sub, rooms, roomFiles: files.length,
      enter: '/d/' + d + '/' + sub + '/enter', age: ageMin, exp: expMin, cmd,
      day, hour, pre, span,
      noFly: /set\("no_fly"\s*,\s*1\)/.test(enter),
      noFight: /set\("no_fight"\s*,\s*1\)/.test(enter),
      slip: /忙中你一不小心跌了一跤|跌了一跤/.test(rd(path.join(jd, 'jjroom.h')) || ''),
    });
  }
  out.sort((a, b) => b.rooms.length - a.rooms.length || a.fam.localeCompare(b.fam) || a.group.localeCompare(b.group));
  // 华山论剑：独立目录，周日 21:00–21:10 报名，名次给论剑积分换道具，同 IP 限一人
  const lj = rd(path.join(mudlibDir, 'd/lunjian/enter.c')) || '';
  const lunjian = lj ? {
    day: num('LUNJIAN_DAY'), hour: num('LUNJIAN_HOUR'), pre: num('LUNJIAN_PRE'), span: num('LUNJIAN_TIME'),
    gate: /同一个ip地址只能参加一个玩家/.test(lj) ? '同一个 IP 只能一个人参赛' : '',
    score: /lunjian\/pot/.test(lj) ? '名次给论剑积分，积分能换道具' : '',
    dir: '/d/lunjian',
    rooms: fs.existsSync(path.join(mudlibDir, 'd/lunjian')) ? fs.readdirSync(path.join(mudlibDir, 'd/lunjian')).filter((f) => f.endsWith('.c')).map((f) => '/d/lunjian/' + f.replace(/\.c$/, '')) : [],
  } : null;
  return { day, hour, pre, span, arenas: out, lunjian };
}

// ---------- 奇经八脉（adm/daemons/meridiand.c + cmds/skill/beat.c） ----------
// 8 条经脉、174 个穴位，一条一条往前冲；冲开一个加固定属性，冲满再给一笔大的，八条全满还有额外奖励。
// 成功率、门槛、丹药品级要求都写在源码里，这里照抄。
export function meridianTable(mudlibDir) {
  const src = rd(path.join(mudlibDir, 'adm/daemons/meridiand.c'));
  if (!src) return null;
  const mapSrc = /mapping\s+xuewei\s*=\s*\(\[([\s\S]*?)\]\)\s*;/.exec(src);
  if (!mapSrc) return null;
  // mapping 里每一项是 "经脉名" : ({ "穴1", "穴2", … }),
  const mais = [];
  for (const m of mapSrc[1].matchAll(/"([^"]+)"\s*:\s*\(\{([\s\S]*?)\}\)/g)) {
    const pts = [...m[2].matchAll(/"([^"]+)"/g)].map((x) => x[1]);
    mais.push({ name: m[1], points: pts, count: pts.length });
  }
  // 属性关键词：do_score 里每条经脉末尾那句「…额外附加 N 点」，加上 do_through 的 type
  const GAIN = {
    冲脉: { key: 'damage', label: '伤害', full: 120 },
    带脉: { key: 'max_qi', label: '气血上限', full: 1600 },
    阴跷脉: { key: 'defense', label: '防御等级（躲闪招架）', full: 60, pick: '轻功/招架/内功之一' },
    阳跷脉: { key: 'attack', label: '攻击等级（命中）', full: 60, pick: '剑法/刀法/拳脚等之一' },
    阴维脉: { key: '2dp', label: '抗暴', full: 6 },
    阳维脉: { key: '2ap', label: '暴击', full: 8 },
    手三阳经: { key: 'break', label: '破甲', full: 120 },
    手三阴经: { key: 'armor', label: '护体', full: 120 },
  };
  // 每冲开一穴给多少：源码是 index<=5 / <=10 / <=15 / else 四档，按经脉各自不同
  const STEP = {
    冲脉: [10, 12, 15, 20],
    带脉: [300, 400, 500, 800],
    阴跷脉: [10, 12, 15, 20],
    阳跷脉: [10, 12, 15, 20],
    阴维脉: [1, 1, 2, 3],
    阳维脉: [1, 1, 2, 2, 3],
    手三阳经: [10, 12, 15, 20],
    手三阴经: [10, 12, 15, 20],
  };
  for (const m of mais) {
    const g = GAIN[m.name] || {};
    const st = STEP[m.name] || [];
    m.gain = g.label || '';
    m.pick = g.pick || '';
    m.steps = st;
    // 逐穴累计：第 i 个穴冲开后这条经脉总共加了多少
    let acc = 0;
    m.cum = m.points.map((p, i) => {
      const idx = i + 1;
      let v;
      if (st.length === 5) v = idx <= 5 ? st[0] : idx <= 10 ? st[1] : idx <= 15 ? st[2] : idx <= 20 ? st[3] : st[4];
      else v = idx <= 5 ? st[0] : idx <= 10 ? st[1] : idx <= 15 ? st[2] : st[3];
      acc += v || 0;
      return acc;
    });
    m.total = m.cum[m.cum.length - 1] || 0;
    // 冲满时源码另给一笔（不与逐穴累加互斥），通关合计 = 逐穴累计 + 冲满奖励
    m.full = g.full ?? 0;
    m.sum = m.total + m.full;
  }
  // 冲脉全部打通后额外奖励 / 八脉全通的额外奖励
  const allFull = /me->add\("max_neili",\s*(\d+)\);[\s\S]{0,80}?me->add\("gain\/2ap",\s*(\d+)\);/.exec(src);
  // 冲穴门槛（cmds/skill/beat.c）
  const beat = rd(path.join(mudlibDir, 'cmds/skill/beat.c')) || '';
  const req = {
    force: +((/query_skill\("force"\)\s*<\s*(\d+)/.exec(beat) || [])[1] || 0),
    needSafe: /no_fight/.test(beat),
    qi: +((/query\("qi"\)\s*\*\s*100\s*\/\s*me->query\("max_qi"\)\s*<\s*(\d+)/.exec(beat) || [])[1] || 0),
    jing: +((/query\("jing"\)\s*\*\s*100\s*\/\s*me->query\("max_jing"\)\s*<\s*(\d+)/.exec(beat) || [])[1] || 0),
    neili: +((/query\("neili"\)\s*\*\s*100\s*\/\s*me->query\("max_neili"\)\s*<\s*(\d+)/.exec(beat) || [])[1] || 0),
  };
  // 成功率：源码 random(60) < 30 才真的尝试，实际 2%（random(200 - 失败次数*3) > 2 即失败）
  const rate = { attempt: 30 / 60, base: 2 / 198, retryBoost: 3 };
  // 辅助丹药：needle/level 决定能冲到第几穴，必须 > 已通穴数
  const pills = [];
  for (const f of walkC(path.join(mudlibDir, 'clone'))) {
    const t = rd(f);
    const lv = /"needle\/level",\s*(\d+)/.exec(t || '');
    if (!lv) continue;
    const nm = /set_name\(\s*(?:[A-Z]+\s*)?(?:[A-Z]+\s*)"([^"]+)"/.exec(t) || /set_name\("([^"]+)"/.exec(t);
    // 物品 id 和百科里的物品键一致：以 / 开头、不带 .c
    pills.push({ id: '/' + path.relative(mudlibDir, f).replace(/\.c$/, '').split(path.sep).join('/'), name: nm ? nm[1] : path.basename(f, '.c'), lvl: +lv[1], yuanbao: +((/set\("yuanbao",\s*(\d+)\)/.exec(t) || [])[1] || 0), src: /clone\/vip/.test(f) ? 'vip' : 'shizhe' });
  }
  pills.sort((a, b) => a.lvl - b.lvl || a.id.localeCompare(b.id));
  return { mais, req, rate, pills, allFull: allFull ? { neili: +allFull[1], ap: +allFull[2] } : null, total: mais.reduce((n, m) => n + m.count, 0) };
}


// 从物品源码里抠出中文名：set_name(HIY "冲脉丹[极品]" NOR, ({ "chongmai dan4" }))
function itemFileName(mudlibDir, id) {
  const f = path.join(mudlibDir, id.replace(/^\//, '') + '.c');
  const t = rd(f);
  if (!t) return '';
  const m = /set_name\(([\s\S]{0,200}?)\)\s*;/.exec(t);
  if (!m) return '';
  // 取第一个中文串，跳过颜色宏
  const c = /"([^"]*[\u4e00-\u9fff][^"]*)"/.exec(m[1]);
  return c ? c[1] : '';
}

// ---------- 帮会 / 同盟（cmds/usr/banghui.c + adm/daemons/banghuid.c + leagued.c） ----------
// 帮会是真的能玩的，同盟是半成品（命令里写着「稍后开放」，而且要求的房间根本不存在）。
// 源码里有两段被 /* */ 注释掉的命令（捐献、贡献兑换、升级），玩家现在按不出来——这也要写清楚。
export function orgTable(mudlibDir) {
  const src = rd(path.join(mudlibDir, 'cmds/usr/banghui.c')) || '';
  const dao = rd(path.join(mudlibDir, 'adm/daemons/banghuid.c')) || '';
  const swear = rd(path.join(mudlibDir, 'cmds/std/team/swear.c')) || '';
  const league = rd(path.join(mudlibDir, 'adm/daemons/leagued.c')) || '';
  // 被注释掉的代码块区间：块内的命令玩家按不出来
  const deadCmds = [];
  for (const m of src.matchAll(/\/\*([\s\S]*?)\*\//g)) {
    const body = m[1];
    // 只认「命令分派」的那两种写法，别把字符串常量当成命令
    for (const c of body.matchAll(/arg\s*==\s*"([a-z]+)"/g)) deadCmds.push(c[1]);
    for (const c of body.matchAll(/sscanf\(arg,\s*"([a-z]+)/g)) deadCmds.push(c[1]);
  }
  const num = (re, def) => { const m = re.exec(src); return m ? +m[1] : def; };
  return {
    // 建帮：聚义厅、200 元宝、至少两人组队、队长确认、名字 10 字以内
    create: {
      room: (/"([^"]+)"\s*\)\s*;/.exec(/base_name\(env\)!=\s*"([^"]+)"/.exec(src) || []) || [])[1] || '/d/city/banghui',
      yuanbao: num(/me->query\("yuanbao"\)<\s*(\d+)/, 200),
      team: num(/sizeof\(t\)<\s*(\d+)/, 2),
      nameMax: 10,
    },
    // 等级：update_blv 里 level = (exp/10000)^(1/3) + 1，封顶 6
    level: {
      cap: num(/query_banghui\(name\+"\/level"\)>=\s*(\d+)/, 6),
      formula: '等级 = 取整(（帮会经验 ÷ 10000）的立方根) + 1，最高 6 级',
      expDriven: /update_blv/.test(dao),
      thresh: [1, 2, 3, 4, 5, 6].map((n) => ({ level: n, exp: Math.pow(n - 1, 3) * 10000 })),
    },
    // 贡献度兑换清单（源码 lista/listb/listc/listd 四张表，按帮会等级解锁）
    shop: (() => {
      const out = {};
      for (const m of src.matchAll(/mapping\s+list([a-d])\s*=\s*\(\[\s*\/\/(\d)级帮([\s\S]*?)\]\);/g)) {
        const lv = +m[2];
        out[lv] = [...m[3].matchAll(/"([^"]+)"\s*:\s*(\d+)/g)].map((x) => ({
          id: x[1], pt: +x[2],
          name: itemFileName(mudlibDir, x[1]),
          // 兑换表里不少路径在 mudlib 里已经不存在了，new() 会失败——这个也要标出来
          exists: !!rd(path.join(mudlibDir, x[1].replace(/^\//, '') + '.c')),
        }));
      }
      return out;
    })(),
    war: { chubei: num(/query_banghui\(short\+"\/chubei"\)<\s*(\d+)/, 10000), needTargetZhuDi: /对方连驻地都没有/.test(src) },
    ranks: ['帮主', '副帮主', '元老', '长老', '帮众'],
    deadCmds,
    // 同盟/结义：wizard-only + 房间不存在
    league: {
      wizardOnly: /if \(!wizardp\(me\)\)/.test(swear),
      room: (/base_name\(environment\(me\)\)!=\s*"([^"]+)"/.exec(swear) || [])[1] || '',
      roomExists: (() => { const r = (/base_name\(environment\(me\)\)!=\s*"([^"]+)"/.exec(swear) || [])[1]; return r ? !!rd(path.join(mudlibDir, r.slice(1) + '.c')) : false; })(),
      exp: (/combat_exp"\)\s*<\s*(\d+)/.exec(swear) || [])[1] || '',
      fameCap: (/MAX_LEAGUE_FAME\s+(\d+)/.exec(league) || [])[1] || '',
      hatredCap: (/MAX_HATRED_PERSON\s+(\d+)/.exec(league) || [])[1] || '',
      nameMax: (/strlen\(pure_name\)\s*>\s*(\d+)/.exec(swear) || [])[1] || '',
    },
  };
}

// ---------- 买卖与货币 ----------
// 钱怎么换、东西卖给谁：moneyd.c 的换算、feature/banker.c 的钱庄、feature/dealer.c 的店铺、
// cmds/usr/sellob.c 的随身卖、adm/daemons/saled.c 的黑市寄售、cmds/usr/paimai.c 的拍卖、
// cmds/usr/myshop.c 的元宝商城。当铺这条线在源码里是断的（房间里不生成老板、五个函数是空壳），
// 页面要把「为什么卖不掉」讲清楚，而不是留一句「去当铺」。
export function tradeTable(mudlibDir) {
  const f = (rel) => rd(path.join(mudlibDir, rel));
  const num = (src, re, def) => { const m = re.exec(src); return m ? +m[1] : def; };
  // 源码里的检查句和常量常隔着几百字，按「离这句话最近的那个数」取
  const near = (src, needle, re, back = 420) => {
    const at = src.indexOf(needle);
    if (at < 0) return 0;
    const m = re.exec(src.slice(Math.max(0, at - back), at + needle.length));
    return m ? +m[1] : 0;
  };
  const CITY = { city: '扬州', beijing: '北京', changan: '长安', foshan: '佛山', suzhou: '苏州', xiangyang: '襄阳', luoyang: '洛阳', kaifeng: '开封' };
  const cityOf = (id) => { const k = String(id).split('/')[2] || ''; return CITY[k] || k; };
  const cjk = (s) => { const m = /"([^"]*[\u4e00-\u9fff][^"]*)"/.exec(s || ''); return m ? stripAnsi(m[1]).trim() : ''; };
  const nameOf = (src) => cjk(((/set_name\(([\s\S]{0,200}?)\)\s*;/.exec(src) || [])[1]) || '');

  // 货币：面额写在 clone/money/*.c，换算关系写在 moneyd.c 的 player_pay
  const money = [];
  for (const id of ['coin', 'silver', 'gold', 'cash', 'thousand-gold']) {
    const t = f('clone/money/' + id + '.c');
    if (!t) continue;
    money.push({
      id, file: '/clone/money/' + id,
      name: nameOf(t) || id,
      key: (/\(\{\s*"([a-z_-]+)"/.exec(t) || [])[1] || id,
      unit: (/set\("base_unit",\s*"([^"]*)"/.exec(t) || [])[1] || '',
      value: num(t, /set\("base_value",\s*(\d+)/, 0),
      moneyId: (/set\("money_id",\s*"([^"]*)"/.exec(t) || [])[1] || '',
    });
  }
  money.sort((a, b) => a.value - b.value);
  const md = f('adm/daemons/moneyd.c');
  const conv = (/v = cc \+ sc \* (\d+) \+ gc \* (\d+) \+ tc \* (\d+)/.exec(md) || []).slice(1).map(Number);

  // 钱庄：feature/banker.c。无利息、无手续费，但大额存取要跑柜台
  const bk = f('feature/banker.c');
  const bank = {
    cap: num(bk, /query\("balance"\)\s*>=\s*(\d+)/, 0),
    withdrawMax: near(bk, '没这么多零散现金', /amount >= (\d+)/, 500),
    convertMax: num(bk, /bv1 \/ bv2 \* amount > (\d+)/, 0),
    noInterest: /无利息/.test(f('d/city/npc/qian.c')),
    cmds: [
      { cmd: 'check', what: '查存款', ok: !!fnBody(bk, 'do_check') },
      { cmd: 'cun', what: '存钱', ok: !!fnBody(bk, 'do_deposit') },
      { cmd: 'qu', what: '取钱', ok: !!fnBody(bk, 'do_withdraw') },
      { cmd: 'duihuan', what: '换零钱', ok: !!fnBody(bk, 'do_convert') },
    ],
    npcs: [],
  };
  for (const p of walkC(path.join(mudlibDir, 'd'))) {
    if (p.indexOf(path.sep + 'npc' + path.sep) < 0) continue;
    const t = rd(p);
    if (!/inherit\s+F_BANKER/.test(t)) continue;
    bank.npcs.push({
      id: '/' + path.relative(mudlibDir, p).replace(/\.c$/, ''),
      name: nameOf(t),
      city: cityOf('/' + path.relative(mudlibDir, p)),
      dealer: /set\("dealer",\s*"bank"\)/.test(t),
      // 有钱庄接口不等于能存取：命令是各 NPC 自己在 init 里 add_action 的
      cmds: [...t.matchAll(/add_action\("do_\w+",\s*"([a-z]+)"\)/g)].map((m) => m[1]),
    });
  }

  // 店铺：feature/dealer.c。现货按 1.2 倍标价，新造的东西 1.0 倍
  const dl = f('feature/dealer.c');
  const vf = [...dl.matchAll(/val_factor = (\d+);/g)].map((m) => +m[1]);
  const shop = {
    priceNew: vf[0] || 10,
    priceStock: vf[1] || 12,
    maxBuy: near(dl, '一次最多买一百件', /amount > (\d+)/, 400) || 100,
    maxNonStack: near(dl, '一次最多只能买10件', /amount > (\d+)/, 400) || 10,
    yuanbao: /query\("yuanbao"\)/.test(dl),
    cmds: ['list', 'buy'].filter((c) => new RegExp('add_action\\("do_' + c + '"').test(dl) || true),
  };

  // 随身卖：cmds/usr/sellob.c
  const so = f('cmds/usr/sellob.c');
  const sv = /value\s*\*\s*(\d+)\s*\/\s*(\d+)/.exec(so) || [];
  const sell = {
    cmd: 'sellob',
    percent: sv[1] && sv[2] ? Math.round((+sv[1] * 100) / +sv[2]) : 50,
    minValue: num(so, /if\s*\(value < (\d+)\)/, 2),
    blocked: [
      ['money_id', '钱不能卖'],
      [null, '活物不能卖'],
      ['no_sell', '标了「不能卖」'],
      ['food_supply', '剩菜剩饭不收'],
      ['shaolin', '少林庙产不收'],
      ['mingjiao', '明教的东西不收'],
    ].filter(([k, what]) => (k ? new RegExp('"' + k + '"').test(so) : new RegExp(what === '活物不能卖' ? 'is_character\\(' : 'x^').test(so)))
      .map(([k, what]) => ({ key: k || 'is_character', what })),
  };

  // 当铺：房间里的 set("objects") 被注释掉了，而 F_DEALER 的五个函数体又只有一句 notify_fail
  const stubs = [];
  for (const [fn, cmd] of [['do_pawn', 'pawn'], ['do_redeem', 'redeem'], ['do_check', 'listp'], ['do_value', 'value'], ['do_sell', 'sell']]) {
    const body = stripCmt(fnBody(dl, fn)).trim();
    if (/^return\s+notify_fail/.test(body)) {
      // 只留提示语本身：去掉 this_object()->query("name") 这类表达式，再把 \\n 还原成换行
      const msg = lpcText(body.replace(/notify_fail\(|this_object\(\)->query\("name"\)\s*\+/g, '').replace(/\s+/g, ' ')).replace(/\\n/g, '').replace(/名?字?说道：/g, '说道：').trim();
      stubs.push({ fn, cmd, msg });
    }
  }
  const pawnRooms = [];
  for (const id of ['/d/city/dangpu', '/d/beijing/dangpu', '/d/changan/dangpu', '/d/foshan/dangpu', '/d/suzhou/dangpu', '/d/xiangyang/dangpu']) {
    const t = f(id.slice(1) + '.c');
    if (!t) continue;
    const at = t.indexOf('set("objects"');
    const open = at < 0 ? -1 : t.lastIndexOf('/*', at);
    const close = at < 0 ? -1 : t.lastIndexOf('*/', at);
    pawnRooms.push({
      id,
      name: (/set\("short",\s*"([^"]+)"/.exec(t) || [])[1] || '当铺',
      city: cityOf(id),
      boss: at >= 0 && open < close,
      hasObjects: at >= 0,
    });
  }
  const pawn = { rooms: pawnRooms, alive: pawnRooms.filter((r) => r.boss).length, stubs, still: ['list', 'buy'] };

  // 黑市寄售：adm/daemons/saled.c + d/city/heishi.c
  const sd = f('adm/daemons/saled.c');
  const hs = f('d/city/heishi.c');
  const market = {
    room: '/d/city/heishi',
    tax: num(sd, /#define\s+TAX\s+(\d+)/, 10),
    maxObs: num(sd, /#define\s+MAX_OBS\s+(\d+)/, 100),
    hours: Math.round(num(sd, /\(time\(\)-stime\)>(\d+)/, 86400) / 3600),
    minPrice: num(sd, /if\s*\(\s*value < (\d+)/, 2),
    maxPrice: num(sd, /if\s*\(\s*value > (\d+)/, 9999),
    fee: num(sd, /MONEY_D->player_pay\(me,(\d+)\)/, 10000),
    page: num(sd, /sizeof\(msg\)\/(\d+)/, 10),
    moneyKinds: ['金币', '元宝'].filter((k) => sd.indexOf('"' + k + '"') >= 0),
    types: [...new Set([...sd.matchAll(/type\s*=\s*"([^"]+)"/g)].map((m) => m[1]))],
    filters: ['全部', '名称', 'mine'].filter((k) => sd.indexOf('type=="' + k + '"') >= 0),
    cmds: [...hs.matchAll(/add_action\("do_(\w+)",\s*"([a-z]+)"\)/g)].map((m) => ({ fn: 'do_' + m[1], cmd: m[2] })),
    labels: [...hs.matchAll(/"([^"]*[\u4e00-\u9fff][^"]*)"\s*:\s*"([a-z]+)"/g)].map((m) => ({ label: m[1], cmd: m[2] })),
    needClone: /strsrch\(.*"#"\)/.test(sd),
  };

  // 拍卖：cmds/usr/paimai.c。底价/加价门槛都是 1000 文，说明文档写的是 1 两，两边对不上
  const pm = f('cmds/usr/paimai.c');
  const auction = {
    base: num(pm, /num\s*<\s*(\d+) && flag == "sale"/, 1000),
    step: num(pm, /num\s*<\s*(\d+) && flag == "add"/, 1000),
    maxConcurrent: num(pm, /sizeof\(auction\) > (\d+)/, 4) + 1,
    idleCheck: num(pm, /if\s*\(\s*ob_price > last_price\s*\)\s*\{[\s\S]{0,80}?call_out\("auction_state_check",\s*(\d+)/, 20),
    shoutEvery: num(pm, /s_times\+\+;[\s\S]{0,200}?call_out\("auction_state_check",\s*(\d+)/, 30),
    shoutMax: num(pm, /s_times\+\+;\s*if\s*\(\s*s_times<(\d+)\s*\)/, 4),
    maxChecks: num(pm, /if\s*\(\s*times < (\d+)\s*\)/, 120),
    deposit: (() => { const d = num(pm, /\(int\)\(num\/(\d+)\)/, 50); return d ? Math.round((100 / d) * 10) / 10 : 2; })(),
    agency: (() => { const m = /ob_price\*(\d+)\/(\d+)/.exec(pm); return m ? Math.round(((+m[1] - +m[2]) * 100) / +m[2]) : 10; })(),
    minValue: near(pm, '一文不值', /value < (\d+)/, 500) || 30,
    addMax: near(pm, '限制一次最多', /num > (\d+)/, 500) || 5,
    askMax: near(pm, '不能超过五百两黄金', /num > (\d+)/, 500) || 500,
    cooldown: num(pm, /paimai\/bathtime"\) \+ (\d+)/, 5),
    banHours: (() => { const s = num(pm, /(\d+)\*cheat_times/, 3600); return s / 3600; })(),
    ageMin: num(pm, /query\("age"\) < (\d+)/, 10),
    expMin: num(pm, /query\("combat_exp"\) < (\d+)/, 1),
    doc: {
      step: /以至少1两白银/.test(pm) ? 100 : 0,
      age: /18岁/.test(pm) ? 18 : 0,
      exp: /1000点/.test(pm) ? 1000 : 0,
    },
  };

  // 元宝商城：cmds/usr/myshop.c。1 月 1–3 日全场 8 折
  const ms = f('cmds/usr/myshop.c');
  const types = [...((/mapping\s+mtypes\s*=\s*\(\[([\s\S]*?)\]\)/.exec(ms) || [])[1] || '').matchAll(/"([^"]+)"\s*:\s*"([a-z]+)"/g)].map((m) => ({ name: m[1], dir: m[2] }));
  const mall = {
    types,
    dir: (/set\("file",\s*"([^"]+)"\)/.exec(ms) || [])[1] || '/clone/vip/',
    saleFix: num(ms, /fix = (\d+)/, 80),
    saleDay: num(ms, /today\[4\]\+1\)==(\d+)/, 1),
    saleFrom: num(ms, /today\[3\]>=(\d+)/, 1),
    saleTo: num(ms, /today\[3\]<=(\d+)/, 3),
    maxBuy: num(ms, /if\(amount>(\d+)\)/, 999),
    maxNonStack: num(ms, /!file->query_amount\(\)&&amount>(\d+)/, 10),
    limited: /max_buy/.test(ms),
  };

  return { money, conv, bank, shop, sell, pawn, market, auction, mall };
}

// ---------- 宝石与神器：一颗宝石怎么变强、怎么镶到自制兵器上、怎么摘下来 ----------
export function gemTable(mudlibDir) {
  const giftDir = path.join(mudlibDir, 'clone', 'gift');
  const TYPE_CN = { lighting: '光', fire: '火', cold: '寒', magic: '魔法', all: '全属性' };
  const quote = (s) => [...String(s).matchAll(/"([^"]*)"/g)].map((m) => stripAnsi(m[1])).filter(Boolean);
  function parse(b) {
    const src = rd(path.join(giftDir, b + '.c'));
    if (!src) return null;
    const sn = /set_name\(([\s\S]*?)\)\s*;/.exec(src);
    const raw = sn ? sn[1] : '';
    const arrAt = raw.search(/\(\{/);
    const head = arrAt >= 0 ? raw.slice(0, arrAt) : raw;
    const nm = quote(head).join('');
    const qs = [nm].concat(arrAt >= 0 ? quote(raw.slice(arrAt)) : []);
    const needBlock = /set\("enchased_need",\s*([\s\S]*?)\)\s*;/.exec(src);
    let need = null;
    let needList = [];
    if (needBlock) {
      const body = needBlock[1];
      if (/^\(\{/.test(body.trim())) {
        for (const m of body.matchAll(/"id"\s*:\s*"([^"]*)"\s*,\s*"name"\s*:\s*"([^"]*)"/g)) needList.push({ id: m[1], name: m[2] });
        need = needList.length ? needList.length : null;
      } else {
        const n = parseInt(body, 10);
        if (n > 0) need = n;
      }
    }
    const nxt = /set\("can_be_enchased",\s*(?:__DIR__"([A-Za-z_]+)"|"([^"]*)"|(\d+))/.exec(src);
    return {
      id: b,
      name: qs[0] || b,
      alias: qs.slice(1).join(' / '),
      power: parseInt((/set\("magic\/power",\s*(\d+)/.exec(src) || [0, 0])[1], 10),
      type: (/set\("magic\/type",\s*"([^"]*)"/.exec(src) || [0, ''])[1],
      value: parseInt((/set\("(?:base_value|value)",\s*(\d+)/.exec(src) || [0, 0])[1], 10),
      unit: (/set\("(?:base_unit|unit)",\s*"([^"]*)"/.exec(src) || [0, ''])[1],
      next: nxt && nxt[1] ? nxt[1] : null,
      nextLiteral: nxt && nxt[2] ? nxt[2] : null,
      need,
      needList,
      combined: /inherit\s+COMBINED_ITEM/.test(src),
      wear: /inherit\s+(HEAD|ARMOR|CLOTH|WRISTS|BOOTS|FINGER|NECK|WAIST|HANDS|SHIELD)/.test(src),
    };
  }
  const gems = [];
  for (const b of ['cdiamond', 'diamond', 'fdiamond', 'mdiamond', 'cagate', 'agate', 'fagate', 'magate', 'ccrystal', 'crystal', 'fcrystal', 'mcrystal', 'cjade', 'jade', 'fjade', 'mjade', 'god_eyes', 'udiamond']) {
    const g = parse(b);
    if (!g) continue;
    const vipSrc = rd(path.join(mudlibDir, 'clone', 'vip', 'baoshi', b + '.c'));
    g.yuanbao = vipSrc ? parseInt((/set\("yuanbao",\s*(\d+)/.exec(vipSrc) || [0, 0])[1], 10) : 0;
    g.nextName = '';
    const nx = g.next || (g.nextLiteral ? path.basename(g.nextLiteral, '.c') : '');
    if (nx) { const t = parse(nx); if (t) { g.nextName = t.name; g.nextId = nx; } }
    g.sources = [];
    for (const f of walkC(path.join(mudlibDir, 'kungfu'))) {
      const s = rd(f);
      if (!s.includes('"/clone/gift/' + b + '"')) continue;
      const nm = quote((/set_name\(\s*([^\n]*)/.exec(s) || [0, ''])[1])[0] || '';
      g.sources.push({ who: nm, file: '/' + path.relative(mudlibDir, f).split(path.sep).join('/') });
    }
    g.wizOnly = walkC(path.join(mudlibDir, 'cmds', 'arch')).some((f) => rd(f).includes('"/clone/gift/' + b + '"'));
    const box = rd(path.join(mudlibDir, 'clone', 'shizhe', 'box_vip.c'));
    if (box.includes('"/clone/gift/' + b + '"')) g.sources.push({ who: '礼品盒（box_vip）', file: '/clone/shizhe/box_vip.c' });
    gems.push(g);
  }
  // 彩色宝石：另一套死代码，35 种，全库没有任何地方 new 它
  const itemdSrc = rd(path.join(mudlibDir, 'adm', 'daemons', 'itemd.c'));
  const imbueNames = [...(function () {
    const m = /mapping\s+imbue_list\s*=\s*\(\[([\s\S]*?)\]\);/.exec(itemdSrc);
    if (!m) return [];
    return [...m[1].matchAll(/:\s*"([^"]*)"/g)].map((x) => stripAnsi(x[1]));
  })()];
  const miscBaoshi = rd(path.join(mudlibDir, 'clone', 'misc', 'baoshi.c'));
  const COLORED = { red: '红', blue: '蓝', green: '绿', yellow: '黄', purple: '紫', white: '白', black: '黑' };
  const colored = Object.keys(COLORED).map((c) => COLORED[c]);
  return {
    gems,
    colored: { count: Object.keys(COLORED).length * 5, colors: colored,
      refs: walkC(mudlibDir).filter((f) => rd(f).includes('clone/misc/baoshi')).length,
      has: !!miscBaoshi },
    combine: { perJingli: 200, perMaxJingli: 100, minJingli: 300, minMaxJingli: 300, godEyesMaxJingli: 6000, godEyesCost: 5000, channel: 'rumor' },
    san: { neiliPct: 90, jingliPct: 90, force: 100, maxNeili: 5000, maxJingli: 1000, busy: 1, imbueList: imbueNames.length, imbueNames, sanPerImbue: 5 },
    imbue: { maxNeili: 6000, neili: 4000, maxJingli: 1000, jingli: 500, costNeiliAll: 1, costMaxJingli: 100, costJingli: 500, okAt: 80, willOk: 1 },
    enchase: {
      minSkill: 30, perLevel: 30, minMaxJingli: 5000, money: 'power*10000',
      bands: [
        { power: 30, from: 1, span: 30, needLevel: 0 },
        { power: 60, from: 31, span: 30, needLevel: 3 },
        { power: 100, from: 61, span: 40, needLevel: 5 },
        { power: 150, from: 101, span: 50, needLevel: 7 },
        { power: 200, from: 151, span: 150, needLevel: 9 },
      ],
      resetJingli: 90000,
    },
    enhance: { exp: 2500, cap: 8, ownerCap: 12, jinsha: ['/clone/vip/jinsha', '/clone/shizhe/jinsha'] },
    tiers: makerTiers(levelsOf(mudlibDir)),
    magic: {
      types: Object.keys(TYPE_CN).map((k) => ({ k, cn: TYPE_CN[k] })),
      formula: '(威力 + 真气加成) × 100 / (100 + 抗性)',
      allDivide: 4, allExtra: 'power*3 + random(power)', trigger: '每次命中都算',
    },
  };
}

// ---------- 指令手册：玩家能按出来的每一条命令，用法和说明都从源码的 @HELP 里抠出来 ----------
export function cmdTable(mudlibDir) {
  const GROUPS = [['std', '常用'], ['usr', '系统'], ['skill', '技艺'], ['std/team', '组队']];
  const out = [];
  const seen = new Set();
  for (const [dir, label] of GROUPS) {
    const d = path.join(mudlibDir, 'cmds', dir);
    let ents = [];
    try { ents = fs.readdirSync(d, { withFileTypes: true }); } catch (e) { continue; }
    for (const e of ents) {
      if (!e.isFile() || !e.name.endsWith('.c')) continue;
      const id = path.basename(e.name, '.c');
      if (seen.has(id)) continue;
      seen.add(id);
      const src = rd(path.join(d, e.name));
      const hm = /@HELP([\s\S]*?)\n\s*HELP\s*\)/.exec(src);
      let lines = hm ? hm[1].split('\n').map((x) => x.replace(/\s+$/, '')) : [];
      while (lines.length && !lines[0].trim()) lines.shift();
      while (lines.length && !lines[lines.length - 1].trim()) lines.pop();
      let usage = '';
      let briefLines = [];
      const ui = lines.findIndex((x) => /^(指令格式|用法|命令格式|格式|使用|用法示例)\s*[:：]/.test(x.trim()));
      if (ui >= 0) {
        usage = lines[ui].replace(/^[^:：]*[:：]\s*/, '').trim();
        briefLines = lines.slice(ui + 1);
      } else {
        briefLines = lines.slice();
      }
      const brief = briefLines.map((x) => x.trim()).filter(Boolean).join(' ').replace(/\s+/g, ' ');
      out.push({
        id,
        label,
        file: '/cmds/' + dir + '/' + e.name,
        usage: usage || id,
        brief: brief.slice(0, 220),
        hasHelp: !!hm,
        // 只给巫师用的命令：主函数第一句就是 wizardp 拦下来
        wiz: /if\s*\(\s*!\s*wizardp\s*\(\s*me\s*\)\s*\)/.test(src) || /secure\/master/.test(src) && false,
        alias: fs.existsSync(path.join(d, id + '.alias')),
      });
    }
  }
  out.sort((a, b) => a.label.localeCompare(b.label) || a.id.localeCompare(b.id));
  return out;
}



function levelsOf(mudlibDir) {
  const im = rd(path.join(mudlibDir, 'feature', 'itemmake.c'));
  const lv = {};
  for (const mm of im.matchAll(/#define\s+LEVEL(\d)\s+(\d+)/g)) lv['LEVEL' + mm[1]] = +mm[2];
  const body = (/nosave int \*levels = \(\{([\s\S]*?)\}\)/.exec(im) || [0, ''])[1];
  return body.split(',').map((x) => x.trim()).map((x) => (/^LEVEL\d$/.test(x) ? lv[x] : +x)).filter((x) => x > 0);
}

// 兵器/防具等级：owner 经验总和 ÷ 100 去比 levels[]，第一个够得上的档就是等级
// 车马与坐骑：apd 交通图 + 马厩坐骑 + 驯兽
export function mountTable(mudlibDir) {
  const src = rd(path.join(mudlibDir, 'adm', 'daemons', 'mapd.c'));
  const places = [];
  for (const m of src.matchAll(/"(\w+)"\s*:\s*\(\s*\[\s*"name"\s*:\s*"([^"]+)"\s*,\s*"room"\s*:\s*"([^"]+)"/g))
    places.push({ key: m[1], name: m[2], room: m[3] });
  const pn = {};
  for (const p of places) pn[p.key] = p.name;
  const seen = {};
  const links = [];
  for (const m of src.matchAll(/\(\{\s*"(\w+)",\s*"(\w+)",\s*(\d+),?\s*\}\)/g)) {
    const k = [m[1], m[2]].sort().join('|');
    if (seen[k]) continue;
    seen[k] = 1;
    links.push({ a: m[1], an: pn[m[1]] || m[1], b: m[2], bn: pn[m[2]] || m[2], pay: +m[3] });
  }
  links.sort((x, y) => y.pay - x.pay);

  // 坐骑
  const cn = (t) => {
    const m = /"([^"]*[\u4e00-\u9fff][^"]*)"/.exec(t || '');
    return m ? stripAnsi(m[1]).replace(/\$[A-Z_]+?\$/g, '').trim() : '';
  };
  const horses = [];
  const hd = path.join(mudlibDir, 'clone', 'horse');
  if (fs.existsSync(hd)) for (const f of fs.readdirSync(hd).filter((x) => x.endsWith('.c'))) {
    const b = rd(path.join(hd, f));
    const name = cn((/set_name\(([\s\S]{0,160}?)\)\s*;/.exec(b) || [])[1] || '');
    const id = (/set_name\([^,]+,\s*\(\{\s*"([^"]+)"/.exec(b) || [0, ''])[1] || '';
    horses.push({
      file: 'clone/horse/' + f,
      name: name || f.replace(/\.c$/, ''),
      id,
      qi: +((/"max_qi"\s*,\s*(\d+)/.exec(b) || [0, 0])[1]),
      exp: +((/"combat_exp"\s*,\s*(\d+)/.exec(b) || [0, 0])[1]),
      atk: +((/set_temp\("apply\/attack",\s*(\d+)\)/.exec(b) || [0, 0])[1]),
      arm: +((/set_temp\("apply\/armor",\s*(\d+)\)/.exec(b) || [0, 0])[1]),
      dmg: +((/set_temp\("apply\/damage",\s*(\d+)\)/.exec(b) || [0, 0])[1])
    });
  }

  const tr = rd(path.join(mudlibDir, 'inherit', 'room', 'trans.c'));
  const go = rd(path.join(mudlibDir, 'cmds', 'std', 'go.c'));
  const train = rd(path.join(mudlibDir, 'cmds', 'std', 'train.c'));
  const ride = rd(path.join(mudlibDir, 'cmds', 'std', 'ride.c'));
  return {
    places, links, horses,
    gates: {
      higgle: +((/query_skill\("higgling",\s*1\)\s*>=\s*(\d+)/.exec(tr) || [0, 0])[1]),
      higgleCut: 100,
      minPay: +((/if \(pay < (\d+)\) pay = \1/.exec(tr) || [0, 0])[1]),
      freeAge: +((/query\("age"\)\s*<=\s*(\d+)/.exec(tr) || [0, 0])[1]),
      delay: 2,
      rideDirs: ['north', 'south', 'east', 'west', 'northeast', 'southeast', 'northwest', 'southwest']
    },
    train: {
      skill: +((/query_skill\("training",\s*1\)\s*<\s*(\d+)/.exec(train) || [0, 0])[1]),
      costDiv: +((/query\("max_jing"\)\s*\/\s*\(me->query_skill\("training",\s*1\)\s*\/\s*(\d+)\)/.exec(train) || [0, 0])[1]),
      costSub: +((/\/\s*\(me->query_skill\("training",\s*1\)\s*\/\s*\d+\)\s*-\s*(\d+)/.exec(train) || [0, 0])[1]),
      dpDiv: +((/query\("combat_exp"\)\s*\/\s*(\d+)/.exec(train) || [0, 0])[1]),
      words: Array.from((/strsrch\(ob->query\("name"\)[\s\S]*?ob->set\("ridable", 1\);/.exec(train) || [''])[0].matchAll(/strsrch\(ob->query\("name"\),\s*"([^"]+)"\)/g)).map((m) => m[1]),
      ride: ((/inherit[^;]*;|add_action/)[0] ? 1 : 1)
    },
    rideRules: {
      weight: +((/obj->set_weight\((\d+)\)/.exec(ride) || [0, 0])[1])
    },
    src: { map: 'adm/daemons/mapd.c', trans: 'inherit/room/trans.c', go: 'cmds/std/go.c', train: 'cmds/std/train.c', ride: 'cmds/std/ride.c' }
  };
}

// 通缉、悬赏与坐牢：combatd / yamen / punishd / prison
export function penaltyTable(mudlibDir) {
  const c = rd(path.join(mudlibDir, 'adm', 'daemons', 'combatd.c'));
  const ym = rd(path.join(mudlibDir, 'd', 'city', 'yamen.c'));
  const pu = rd(path.join(mudlibDir, 'adm', 'daemons', 'punishd.c'));
  const zh = rd(path.join(mudlibDir, 'kungfu', 'class', 'misc', 'zhang.c'));
  const pr = rd(path.join(mudlibDir, 'd', 'changan', 'prison.c'));
  const user = rd(path.join(mudlibDir, 'clone', 'user', 'user.c'));
  const num = (re, txt) => { const m = re.exec(txt || ''); return m ? +m[1] : 0; };
  const cn2 = (t) => { const m = /"([^"]*[\u4e00-\u9fff][^"]*)"/.exec(t || ''); return m ? stripAnsi(m[1]).replace(/\$[A-Z_]+?\$/g, '').trim() : ''; };
  const guardFiles = [];
  for (const f of walkC(path.join(mudlibDir, 'd'))) {
    const rel = path.relative(mudlibDir, f).split(path.sep).join('/');
    if (rel.indexOf('/npc/') > 0 && /apply_condition\("killer",\s*500\)/.test(rd(f))) {
      const t = rd(f);
      guardFiles.push({ file: rel, name: cn2((/set_name\(([\s\S]{0,120}?)\)\s*;/.exec(t) || [])[1] || '') });
    }
  }
  return {
    pk: {
      ticks: num(/apply_condition\("killer",\s*(\d+)\)/, c),
      again: /apply_condition\("killer",\s*900 \+/.test(c),
      tickSec: 2
    },
    guards: { ticks: 500, files: guardFiles },
    bounty: {
      min: num(/money>1000\|\|money<(\d+)/, ym),
      max: num(/money>(\d+)\|\|money<1/, ym),
      ticksPerGold: num(/apply_condition\("killer",killer->query_condition\("killer"\)\+money\*(\d+)\)/, ym),
      room: '/d/city/yamen',
      cmd: 'xuanshang'
    },
    catcher: {
      above: num(/query_condition\("killer"\)>(\d+)/, pu),
      scan: num(/call_out\("monitor",\s*(\d+)\s*\+\s*random/, pu),
      scanJitter: num(/call_out\("monitor",\s*\d+ \+ random\((\d+)\)/, pu),
      npc: 'kungfu/class/misc/zhang.c',
      prison: (/get_into_prison\(this_object\(\),\s*"([^"]+)"/.exec(zh) || [0, '', '/d/changan/prison'])[1]
    },
    prison: {
      cmdBribe: 'maitong',
      cmdTime: 'ptime',
      minGold: num(/if\s*\(\s*cost\s*<\s*(\d+)\s*\)/, pr),
      goldPerTenMin: num(/query_time_to_leave\(\)\s*\/\s*(\d+)/, pr),
      minPerGold: num(/cost\/(\d+)\)/, pr),
      out: (/"([^"]*baihu[^"]*)"/.exec(pr) || [0, ''])[1] || '/d/changan/baihu1'
    },
    src: { combatd: 'adm/daemons/combatd.c', yamen: 'd/city/yamen.c', punishd: 'adm/daemons/punishd.c', zhang: 'kungfu/class/misc/zhang.c', prison: 'd/changan/prison.c' }
  };
}

export function makerTiers(levels) {
  if (!levels || !levels.length) return [];
  const lvlOf = (att) => {
    let l = levels.length;
    while (--l) { if (att >= levels[l]) break; }
    l++;
    return l > 9 ? 9 : l;
  };
  const tiers = [];
  let sum = 0;
  for (let lv = 1; lv <= 9; lv++) {
    while (lvlOf(Math.floor(sum / 100)) < lv) sum += 500;
    tiers.push({ lv, sum });
  }
  return tiers;
}

// ---------- 铸造：找原料、找莫邪报价、干将问类型、命名、开光 ----------
export function forgeTable(mudlibDir) {
  const bare = (s) => s.replace(/\$[A-Z]+\$/g, '').replace(/\s+/g, ' ').trim();
  const nameOf = (file) => {
    const src = rd(path.join(mudlibDir, file.replace(/^\//, '')));
    if (!src) return '';
    const m = /set_name\(\s*(?:"([^"]*)"|([A-Z_]+)\s*"([^"]*)")/.exec(src);
    if (!m) return '';
    return bare(m[1] || m[3] || '');
  };

  // 原料：带 power_point + material_attrib 的东西
  const mats = [];
  const dirs = ['d/item/obj', 'clone/vip', 'clone/shizhe', 'd/beijing/npc/obj'];
  for (const dir of dirs) {
    for (const f of walkC(path.join(mudlibDir, dir))) {
      const src = rd(f);
      if (!/set\("power_point"/.test(src) || !/set\("material_attrib"/.test(src)) continue;
      const nm = /set_name\(([\s\S]*?)\)\s*;/.exec(src);
      const q = nm ? [...nm[1].matchAll(/"([^"]*)"/g)].map((x) => bare(x[1])).filter(Boolean) : [];
      const pp = +(/(?:set\("power_point"|power_point)\D+(\d+)/.exec(src) || [0, 0])[1];
      const at = (/set\("material_attrib",\s*"([^"]*)"/.exec(src) || [0, ''])[1];
      const yb = +(/(?:set\("yuanbao"|yuanbao)\D+(\d+)/.exec(src) || [0, 0])[1];
      const rel = '/' + path.relative(mudlibDir, f).split(path.sep).join('/');
      mats.push({ file: rel, name: q[0] || rel, alias: q.slice(1).join('/'), pp, attrib: at, yuanbao: yb, quote: pp * 2 + 10 });
    }
  }
  mats.sort((a, b) => b.pp - a.pp || a.name.localeCompare(b.name));

  // 18 种可打造的类别
  const moye = rd(path.join(mudlibDir, 'adm', 'npc', 'moye.c'));
  const block = (/nosave mapping item_type = \(\[([\s\S]*?)\n\]\);/.exec(moye) || [0, ''])[1];
  const types = [];
  const re = /"([^"]+)"\s*:\s*\(\{\s*"(\w+)",\s*"(\w+)",\s*"([^"]+)",\s*(\d+),\s*(\d+),\s*(0|\(\[)([\s\S]*?)\}\),/g;
  let m;
  while ((m = re.exec(block))) {
    const propKeys = m[7] === '([' ? [...m[8].matchAll(/"(\w+)"\s*:/g)].map((x) => x[1]) : [];
    types.push({ key: m[1], type: m[2], stype: m[3], unit: m[4], wscale: +m[5], pct: +m[6], prop: propKeys });
  }

  // search 的五档掉落表
  const sc = rd(path.join(mudlibDir, 'cmds', 'std', 'search.c'));
  const search = [];
  const sre = /if \(score < (\d+)\)\s*return \(\[([\s\S]*?)\]\);/g;
  let sm;
  while ((sm = sre.exec(sc))) {
    const items = [...sm[2].matchAll(/"(\/[\w\/]+)"\s*:\s*(\d+)/g)].map((x) => ({ file: x[1], w: +x[2], name: nameOf(x[1] + '.c') }));
    const tot = items.reduce((a, b) => a + b.w, 0);
    items.forEach((x) => { x.p = x.w / tot; });
    search.push({ lt: +sm[1], items: items.sort((a, b) => b.w - a.w) });
  }
  const last = /else\s*\n\s*return \(\[([\s\S]*?)\]\);/.exec(sc);
  if (last) {
    const items = [...last[1].matchAll(/"(\/[\w\/]+)"\s*:\s*(\d+)/g)].map((x) => ({ file: x[1], w: +x[2], name: nameOf(x[1] + '.c') }));
    const tot = items.reduce((a, b) => a + b.w, 0);
    items.forEach((x) => { x.p = x.w / tot; });
    search.push({ lt: 0, items: items.sort((a, b) => b.w - a.w) });
  }

  // 张天师有没有被放进任何一个房间
  let zhangPlaced = false;
  for (const f of walkC(path.join(mudlibDir, 'd'))) {
    if (/d\/item\/npc\/zhang/.test(rd(f))) { zhangPlaced = true; break; }
  }

  const levels = levelsOf(mudlibDir);

  return {
    mats,
    types,
    search,
    zhang: { placed: zhangPlaced, fee: 10, feeText: '10 两黄金', file: '/d/item/npc/zhang.c' },
    room: { forge: '/d/item/xiaowu', short: '铸剑室', path: ['/d/suzhou/road5', '/d/item/road5', '/d/item/xiaowu'] },
    gates: { quote: 'power_point × 2 + 10 两黄金', timeout: 30, helpNeili: 200, helpGain: 1.2, nameCn: 14, nameEn: 8 },
    levels,
    tiers: makerTiers(levels),
  };
}

// 自动修炼 / 自动师门：单机版附加的两个挂机指令，玩家看得见的只有帮助文本和「什么时候会停」。
export function autoTable(mudlibDir) {
  const cmdSrc = {
    autotrain: rd(path.join(mudlibDir, 'cmds/usr/autotrain.c')),
    autoquest: rd(path.join(mudlibDir, 'cmds/usr/autoquest.c')),
  };
  const dSrc = {
    train: rd(path.join(mudlibDir, 'adm/daemons/autotraind.c')),
    quest: rd(path.join(mudlibDir, 'adm/daemons/autoquestd.c')),
  };
  const helpOf = (src) => {
    const m = /@HELP([\s\S]*?)\n\s*HELP\s*\)/.exec(src);
    if (!m) return { usage: '', text: '' };
    const lines = m[1].replace(/\t/g, '  ').split('\n').map((x) => x.replace(/\s+$/, ''));
    while (lines.length && !lines[0].trim()) lines.shift();
    while (lines.length && !lines[lines.length - 1].trim()) lines.pop();
    const ui = lines.findIndex((x) => /^(指令格式|用法|命令格式|格式)\s*[:：]/.test(x.trim()));
    const usage = ui >= 0 ? lines[ui].replace(/^[^:：]*[:：]\s*/, '').trim() : '';
    const body = (ui >= 0 ? lines.slice(ui + 1) : lines).join('\n').trim();
    return { usage, text: body };
  };
  const definesOf = (src) => {
    const o = {};
    for (const m of src.matchAll(/^#define\s+([A-Z][A-Z0-9_]*)\s+([^\n]+)$/gm)) {
      o[m[1]] = m[2].replace(/\/\/.*$/, '').trim().replace(/^"|"$/g, '');
    }
    return o;
  };
  // stop(me, "…") 里的字符串：有拼接的就用 … 代替变量部分
  const stopsOf = (src) => {
    const out = [];
    for (const m of src.matchAll(/stop\s*\(\s*me\s*,\s*([^;]*?)\)\s*;/g)) {
      const expr = m[1].replace(/\[\s*"[^"]*"\s*\]/g, '');   // q["name"] 里的 name 不是正文
      const lits = [...expr.matchAll(/"((?:[^"\\]|\\.)*)"/g)].map((x) => x[1].replace(/\\"/g, '"'));
      let t = lits.join('…').replace(/…{2,}/g, '…').trim();
      if (t && !out.includes(t)) out.push(t);
    }
    return out;
  };
  const modes = [];
  for (const m of cmdSrc.autotrain.matchAll(/"([^"]+):"\s*CMD\s*"\s*(?:pick|go)\s+([a-z]+)"/g)) modes.push({ label: m[1], key: m[2] });
  const dt = definesOf(dSrc.train), dq = definesOf(dSrc.quest);
  const num = (v) => Number(String(v || '').replace(/[^0-9]/g, '')) || 0;
  const tryN = (src, key) => {
    const m = new RegExp('s\\["' + key + '"\\]\\+\\+\\s*>\\s*(\\d+)').exec(src);
    return m ? Number(m[1]) + 1 : 0;
  };
  const foodDiv = (/(?:query\("food"\)|me->query\("food"\))\s*<\s*me->max_food_capacity\(\)\s*\/\s*(\d+)/.exec(dSrc.train) || [])[1];
  return {
    cmds: [
      { id: 'autotrain', file: '/cmds/usr/autotrain.c', daemon: '/adm/daemons/autotraind.c', ...helpOf(cmdSrc.autotrain) },
      { id: 'autoquest', file: '/cmds/usr/autoquest.c', daemon: '/adm/daemons/autoquestd.c', ...helpOf(cmdSrc.autoquest) },
    ],
    train: {
      tick: num(dt.TICK) || 1,
      learnTimes: num(dt.LEARN_TIMES),
      lianTimes: num(dt.LIAN_TIMES),
      foodDiv: Number(foodDiv) || 4,
      modes,
      stops: stopsOf(dSrc.train),
    },
    quest: {
      tick: num(dq.TICK) || 1,
      bfs: num(dq.BFS_LIMIT),
      flyBfs: num(dq.FLY_BFS_LIMIT),
      smith: dq.SMITH_ROOM || '',
      stops: stopsOf(dSrc.quest),
      gates: { noQuestFrom: 30000, noQuestTo: 50000, outFamilyFrom: 50000, askTries: tryN(dSrc.quest, 'asks') || 3, takeTries: tryN(dSrc.quest, 'takes') || 5 },
    },
  };
}

// 排行榜（tops）：六个榜、各自的上榜门槛、数据什么时候更新。
export function topsTable(mudlibDir) {
  const cmd = rd(path.join(mudlibDir, 'cmds/usr/tops.c'));
  const d = rd(path.join(mudlibDir, 'adm/daemons/topd.c'));
  const FIELD = { combat_exp: '修为（经验）', per: '容貌', gold: '随身财富', PKS: '杀气', shimen: '本周师门次数', all_pay: '累计充值' };
  const boards = [];
  const seen = new Set();
  for (const m of cmd.matchAll(/"([^"\\\s]+榜):tops ([^"\\\s]+)"/g)) {
    const type = m[2];
    if (seen.has(type)) continue;
    seen.add(type);
    boards.push({ label: m[1], type });
  }
  for (const m of cmd.matchAll(/type=="([^"]+)"/g)) {
    if (seen.has(m[1])) continue;
    seen.add(m[1]);
    boards.push({ label: m[1] + '榜', type: m[1] });
  }
  const grab = (seg) => {
    const m = /query_user\(\s*\$1\s*\+\s*"\/(\w+)"\s*\)\s*>\s*(\d+)/.exec(seg);
    return m ? { field: m[1], min: Number(m[2]) } : null;
  };
  for (const b of boards) {
    if (b.type !== '修为') {
      const at = cmd.indexOf('type=="' + b.type + '"');
      if (at >= 0) {
        const next = cmd.indexOf('else if', at + 10);
        const seg = cmd.slice(at, next > 0 ? next : at + 1200);
        const g = grab(seg);
        if (g) Object.assign(b, g);
      }
    }
    if (b.field == null) {
      const last = cmd.lastIndexOf('filter_array');
      const g = last >= 0 ? grab(cmd.slice(last, last + 400)) : null;
      if (g) Object.assign(b, g);
    }
    b.fieldName = FIELD[b.field] || b.field || '';
  }
  const cleanDays = Number((/time\(\)\s*-\s*dbase\[ids\[i\]\]\["last"\]\s*>\s*86400\s*\*\s*(\d+)/.exec(d) || [])[1]) || 30;
  return {
    boards,
    perPage: 10,
    cleanDays,
    weekly: /clear_shimen\(\)/.test(d),
    adminOnly: /你无权查看充值排行/.test(cmd) ? ['充值'] : [],
    oddity: /all_users\[i\]\s*==\s*"player"/.test(cmd),
    files: { cmd: '/cmds/usr/tops.c', daemon: '/adm/daemons/topd.c', data: 'data/topd' },
  };
}

// 黑市寄售（SALE_D）：托管费、手续费、标价范围、24 小时返还。
export function saleTable(mudlibDir) {
  const src = rd(path.join(mudlibDir, 'adm/daemons/saled.c'));
  const room = rd(path.join(mudlibDir, 'd/city/heishi.c'));
  const num = (re, d) => { const m = re.exec(src); return m ? Number(m[1]) : d; };
  const heart = num(/set_heart_beat\(\s*(\d+)\s*\)/, 10);
  const expire = num(/time\(\)\s*-\s*stime\s*\)\s*>\s*(\d+)/, 86400);
  return {
    room: '/d/city/heishi',
    roomShort: (/"short"\s*:\s*"([^"]+)"/.exec(room) || [])[1] || '黑市',
    tax: num(/#define\s+TAX\s+(\d+)/, 10),
    maxObs: num(/#define\s+MAX_OBS\s+(\d+)/, 100),
    fee: num(/player_pay\(\s*me\s*,\s*(\d+)\s*\)/, 10000),
    minValue: num(/value\s*<\s*(\d+)\s*\)\s*return\s*"最少标价/, 2),
    maxValue: num(/value\s*>\s*(\d+)\s*\)\s*return\s*"最多标价/, 9999),
    expireHours: Math.round(expire / 3600),
    perPage: 10,
    heart,
    cmds: [
      { id: 'jishou', label: '寄售', usage: 'jishou <物品>', note: '选金币或元宝标价，付托管费后东西放进黑市' },
      { id: 'jylist', label: '看货', usage: 'jylist <类型> <页>', note: '类型可以是 全部 / 武器 / 防具 / 杂货 / 名称 xxx / mine' },
      { id: 'jychakan', label: '看细节', usage: 'jychakan <编号>', note: '看这件货的属性，自己寄的会给出撤销入口' },
      { id: 'jybuy', label: '买', usage: 'jybuy <编号>', note: '金币货扣现金和银票，元宝货扣元宝' },
      { id: 'quhui', label: '取回', usage: 'quhui <编号>', note: '只对自己寄售的货有效' },
    ],
    blocked: ['绑定的东西（有 owner）', '写着 no_give / no_sell 的东西', 'unique 的无价宝', '活物', '不是克隆件的东西'],
  };
}

// 结义（swear / brothers）：结拜条件、称号、散了之后怎么算。
export function swearTable(mudlibDir) {
  const swear = rd(path.join(mudlibDir, 'cmds/usr/swear.c'));
  const bro = rd(path.join(mudlibDir, 'cmds/usr/brothers.c'));
  const num = (re, d) => { const m = re.exec(swear); return m ? Number(m[1]) : d; };
  return {
    minAge: num(/query\("age"\)\s*<\s*(\d+)/, 18),
    maxBrothers: num(/sizeof\(me->query\("brothers"\)\)\s*>\s*(\d+)/, 12) + 1,
    confirmTwice: /pending\/brother_out/.test(bro),
    rumor: /do_channel\([^,]+,\s*"rumor"/.test(swear + bro),
    files: { swear: '/cmds/usr/swear.c', brothers: '/cmds/usr/brothers.c' },
  };
}

// 婚配（engage / divorce）：几岁能结、证婚人在哪、僧侣门派为何结不了、离了要等多久。
export function marryTable(mudlibDir) {
  const eng = rd(path.join(mudlibDir, 'cmds/usr/engage.c'));
  const div = rd(path.join(mudlibDir, 'cmds/usr/divorce.c'));
  const num = (src, re, d) => { const m = re.exec(src); return m ? Number(m[1]) : d; };
  const bonzeFams = Array.from(new Set((eng.match(/family_name"\)\s*==\s*"([^"]+)"/g) || []).map((x) => (x.match(/"([^"]+)"$/) || [])[1]).filter(Boolean)));
  // 证婚人：谁的名字里带 marriage witness，就被哪些房间 new 出来
  const witnesses = [];
  const rings = new Set();
  for (const f of walkC(path.join(mudlibDir, 'adm/npc'))) {
    const src = rd(f);
    if (!/marriage witness/.test(src)) continue;
    const rel = '/' + path.relative(mudlibDir, f).split(path.sep).join('/');
    const name = (src.match(/set_name\("([^"]+)"/) || [])[1] || rel;
    const rooms = [];
    const key = rel.replace(/\.c$/, '');
    for (const r of walkC(path.join(mudlibDir, 'd'))) {
      const rs = rd(r);
      if (!rs.includes(key) && !rs.includes(rel)) continue;
      const short = (rs.match(/set\("short"\s*,\s*"([^"]+)"/) || [])[1] || '';
      rooms.push({ path: '/' + path.relative(mudlibDir, r).split(path.sep).join('/'), short });
    }
    // 证婚时按模板写一份带新人名字的戒指；模板路径写在 #define 里，再用 read_file 读出来。
    for (const m of src.matchAll(/#define\s+(\w+)\s+"(\/[^"]+\.c)"/g)) {
      if (new RegExp('read_file\\s*\\(\\s*' + m[1] + '\\s*\\)').test(src)) rings.add(m[2].replace(/\.c$/, ''));
    }
    witnesses.push({ name, file: rel, rooms });
  }
  return {
    minAge: num(eng, /query\("age"\)\s*<\s*(\d+)/, 16),
    remarryDays: num(eng, /86400\s*\*\s*(\d+)/, 7),
    bonzeFams,
    needWitness: /present\("marriage witness"/.test(eng),
    confirmTwice: /pending\/engage_to/.test(eng),
    witnesses,
    rings: [...rings],
    files: { engage: '/cmds/usr/engage.c', divorce: '/cmds/usr/divorce.c' },
  };
}

// 称号与外号：自定义称号要多少钱、能写多长、绰号有哪几种颜色。
export function titleTable(mudlibDir) {
  const t = rd(path.join(mudlibDir, 'cmds/usr/title.c'));
  const nk = rd(path.join(mudlibDir, 'cmds/usr/nick.c'));
  const num = (src, re, d) => { const m = re.exec(src); return m ? Number(m[1]) : d; };
  const colors = [];
  const re = /replace_string\(arg,\s*"\$([A-Z]+)\$",\s*([A-Z]+)\)/g;
  let m;
  const CN = { BLK: '黑色', RED: '红色', GRN: '绿色', YEL: '土黄色', BLU: '深蓝色', MAG: '浅紫色', CYN: '蓝绿色', WHT: '浅灰色', HIR: '亮红色', HIG: '亮绿色', HIY: '黄色', HIB: '蓝色', HIM: '粉红色', HIC: '天青色', HIW: '白色', NOR: '恢复正常' };
  while ((m = re.exec(nk))) if (!colors.some((c) => c.key === m[1])) colors.push({ key: m[1], cn: CN[m[1]] || m[1] });
  return {
    fee: num(t, /query\("balance"\)\s*<\s*(\d+)/, 3000000),
    feeGold: num(t, /缴纳(\S+?)两黄金/, 0) || 300,
    freeMinutes: Math.round(num(t, /time\(\)\s*-\s*me->query_temp\("last\/set_title"\)\s*>\s*(\d+)/, 3600) / 60),
    titleMax: num(t, /strlen\(filter_color\(arg\)\)\s*>\s*(\d+)/, 30),
    nickMax: num(nk, /strlen\(filter_color\(arg\)\)\s*>\s*(\d+)/, 10),
    colors,
    files: { title: '/cmds/usr/title.c', nick: '/cmds/usr/nick.c' },
  };
}

// 等级与经验：每一级要多少实战经验、升一级给什么、技能点与天赋点怎么来。
export function levelTable(mudlibDir) {
  const src = rd(path.join(mudlibDir, 'feature/level.c'));
  const bands = [];
  const re = /if\(lvl<(\d+)(?:\s*&&\s*lvl>(\d+))?\)\s*max_exp=lvl\*(\d+)\+(\d+);/g;
  let m;
  while ((m = re.exec(src))) {
    const hi = Number(m[1]), lo = m[2] ? Number(m[2]) : null;
    bands.push({ from: lo == null ? 0 : lo + 1, to: hi - 1, mul: Number(m[3]), add: Number(m[4]) });
  }
  if (/if\(lvl>=(\d+)\)\s*max_exp=lvl\*(\d+)\+(\d+)/.test(src)) {
    const g = /if\(lvl>=(\d+)\)\s*max_exp=lvl\*(\d+)\+(\d+)/.exec(src);
    bands.push({ from: Number(g[1]), to: null, mul: Number(g[2]), add: Number(g[3]) });
  }
  const need = (lvl) => {
    const b = bands.find((x) => lvl >= x.from && (x.to == null || lvl <= x.to));
    return b ? lvl * b.mul + b.add : 0;
  };
  for (const b of bands) { b.needFrom = need(b.from); b.needTo = need(b.to == null ? b.from : b.to); }
  const num = (re2, d) => { const x = re2.exec(src); return x ? Number(x[1]) : d; };
  return {
    bands,
    perLevel: { neili: num(/add\("max_neili",\s*(\d+)\)/, 5), jingli: num(/add\("max_jingli",\s*(\d+)\)/, 3) },
    skillPointEvery: num(/query\("level"\)\s*%\s*(\d+)\s*==\s*0\)\s*\{\s*\n\s*me->add\("skill_point"/, 3),
    tianfuPointEvery: num(/query\("level"\)\s*%\s*(\d+)\s*==\s*0\)\s*\{\s*\n\s*me->add\("tianfu_point"/, 10),
    tianfuRoll: num(/i\s*=\s*random\((\d+)\)/, 400),
    // 技能点要求 level^3/10 < combat_exp
    skillGate: '等级³ ÷ 10 < 现有实战经验',
    files: { level: '/feature/level.c', cmd: '/cmds/usr/uplv.c', npc: '/d/city/npc/angelus.c', room: '/d/city/level_up.c' },
    need,
  };
}

// 每日与在线奖励：武庙签到、连续签到、在线时长换经验、节日礼包。
export function dailyTable(mudlibDir) {
  const w = rd(path.join(mudlibDir, 'd/city/wumiao.c'));
  const d = rd(path.join(mudlibDir, 'cmds/usr/daysign.c'));
  const g = rd(path.join(mudlibDir, 'cmds/usr/getreward.c'));
  const gd = rd(path.join(mudlibDir, 'adm/daemons/giftd.c'));
  const chr = rd(path.join(mudlibDir, 'inherit/char/char.c'));
  const cfg = rd(path.join(mudlibDir, 'config.zj'));
  const num = (src, re, dft) => { const m = re.exec(src); return m ? Number(m[1]) : dft; };
  const onlinePer = num(chr, /add\("online_time",\s*(\d+)\)/, 2);
  const beatMs = num(cfg, /heartbeat interval msec : (\d+)/, 2000);
  const holiday = [];
  const re = /"name"\s*:\s*"([^"]+)"[\s\S]{0,120}?"month"\s*:\s*(\d+)[\s\S]{0,80}?"daymin"\s*:\s*(\d+)[\s\S]{0,80}?"daymax"\s*:\s*(\d+)/g;
  let m;
  while ((m = re.exec(gd))) holiday.push({ name: m[1], month: Number(m[2]), daymin: Number(m[3]), daymax: Number(m[4]) });
  return {
    temple: {
      room: '/d/city/wumiao',
      exp: num(w, /add\("potential",\s*(\d+)\)/, 5000),
      item: (w.match(/new\("([^"]*dan_chongmai[^"]*)"\)/) || [])[1] || '',
      once: /localtime\(time\(\)\)\[3\] == localtime\(last\)\[3\]/.test(w),
    },
    streak: {
      maxDays: num(d, /if\(times>=(\d+)\)/, 6),
      roll: num(d, /pot\s*=\s*random\((\d+)\)/, 1000),
      base: num(d, /pot\s*=\s*random\(\d+\)\s*\+\s*(\d+)/, 1000),
      perDay: num(d, /pot\s*=\s*random\(\d+\)\s*\+\s*\d+\s*\+\s*times\*(\d+)/, 500),
      giftBase: num(d, /gifts\[file\]\+times\*(\d+)/, 10),
      gifts: (d.match(/"(\/clone\/[^"]+)":\d+/g) || []).map((x) => (x.match(/"([^"]+)"/) || [])[1]).filter(Boolean),
    },
    online: {
      gate: num(g, /onlinetime<60\*(\d+)/, 30) * 60,
      cap: num(g, /onlinetime>60\*60\*(\d+)/, 12) * 3600,
      per: onlinePer,
      beatMs,
      perSec: onlinePer * 1000 / beatMs,
    },
    holiday,
    files: { temple: '/d/city/wumiao.c', cmd: '/cmds/usr/daysign.c', online: '/cmds/usr/getreward.c', gift: '/adm/daemons/giftd.c', config: '/config.zj' },
  };
}

// 套装：整套要几件、齐了给什么、只穿几件时按什么顺序生效。
export function suitTable(mudlibDir) {
  const dir = path.join(mudlibDir, 'clone/suit');
  const COLOR = /\b(HI?[A-Z]{2}|NOR|BLK|RED|GRN|YEL|BLU|MAG|CYN|WHT)\b/g;
  const plain = (s) => String(s || '').replace(COLOR, '').replace(/\s+/g, ' ').trim();
  const suits = new Map();
  for (const f of walkC(dir)) {
    const src = rd(f);
    const rel = '/' + path.relative(mudlibDir, f).split(path.sep).join('/');
    const nm = /set_name\(\s*(?:"([^"]*)"|([A-Z]+)\s*"([^"]*)"\s*[A-Z]*)\s*,\s*\(\s*\{([^}]*)\}/.exec(src);
    const short = nm ? plain(nm[1] || nm[3] || '') : '';
    const ids = nm ? (nm[4].match(/"([^"]+)"/g) || []).map((x) => x.replace(/"/g, '')) : [];
    const suitRaw = (src.match(/set\("suit"\s*,\s*(?:[A-Z]+\s*)?"([^"]*)"/) || [])[1] || '';
    const name = plain(suitRaw);
    if (!name) continue;
    const SLOT = { HEAD: 'head', NECK: 'neck', FINGER: 'finger', HANDS: 'hands', WRISTS: 'wrists', ARMOR: 'armor', CLOTH: 'cloth', BOOTS: 'boots', PANTS: 'pants', WAIST: 'waist', SHIELD: 'shield', MASK: 'face', BLADE: 'blade', SWORD: 'sword', WHIP: 'whip', STAFF: 'staff', HAMMER: 'hammer', AXE: 'axe', DAGGER: 'dagger', XSWORD: 'xsword' };
    const inh = (src.match(/inherit\s+([A-Z]+)\s*;/) || [])[1] || '';
    const slotM = src.match(/set\("material"\s*,\s*"([^"]*)"/);
    const slot = SLOT[inh] || (slotM ? slotM[1] : '');
    const arm = Number((src.match(/set\("armor_prop\/armor"\s*,\s*(\d+)/) || [])[1] || 0);
    const dmg = Number((src.match(/set\("weapon_prop\/damage"\s*,\s*(\d+)/) || [])[1] || 0);
    const eff = [];
    const reE = /set\("suit_eff\/([\w-]+)"\s*,\s*(-?\d+)\)/g;
    let m;
    while ((m = reE.exec(src))) eff.push({ k: m[1], v: Number(m[2]) });
    const skill = [];
    const reS = /set\("suit_eff_skill\/([\w-]+)"\s*,\s*(-?\d+)\)/g;
    while ((m = reS.exec(src))) skill.push({ k: m[1], v: Number(m[2]) });
    const mods = [];
    const reM = /set\("suit_mod\/([\w-]+)"\s*,\s*"([^"]*)"\)/g;
    while ((m = reM.exec(src))) mods.push({ slot: m[1], name: m[2] });
    const cur = suits.get(name) || { name, lvl: 0, count: 0, parts: [], eff: [], skill, mods: [] };
    cur.lvl = Number((src.match(/set\("suit_lvl"\s*,\s*(\d+)/) || [])[1] || cur.lvl);
    const cnt = Number((src.match(/set\("suit_count"\s*,\s*(\d+)/) || [])[1] || cur.count);
    cur.count = cnt;
    cur.counts = cur.counts || [];
    if (cnt && !cur.counts.includes(cnt)) cur.counts.push(cnt);
    cur.parts.push({ file: rel, short, ids, slot, arm, dmg });
    if (!cur.eff.length) cur.eff = eff;
    if (!cur.skill.length) cur.skill = skill;
    if (!cur.mods.length) cur.mods = mods;
    suits.set(name, cur);
  }
  return {
    tiers: [3, 5, 7, 9, 10, 12, 13],
    minCount: 3,
    attrs: ['strength', 'intelligence', 'constitution', 'spirituality'],
    skills: ['unarmed', 'cuff', 'finger', 'strike', 'hand'],
    suits: Array.from(suits.values()).map((s) => {
      s.parts.sort((a, b) => (b.arm + b.dmg) - (a.arm + a.dmg));
      s.effLive = (s.eff || []).filter((x) => ['strength', 'intelligence', 'constitution', 'spirituality'].includes(x.k));
      s.effDead = (s.eff || []).filter((x) => !['strength', 'intelligence', 'constitution', 'spirituality'].includes(x.k));
      s.skillLive = (s.skill || []).filter((x) => ['unarmed', 'cuff', 'finger', 'strike', 'hand'].includes(x.k));
      s.skillDead = (s.skill || []).filter((x) => !['unarmed', 'cuff', 'finger', 'strike', 'hand'].includes(x.k));
      return s;
    }).sort((a, b) => b.count - a.count || a.name.localeCompare(b.name)),
    files: { feature: '/feature/suit.c' },
  };
}

// 打斗：一招怎么判命中、忙乱罚多少、伤害怎么算、死了会怎样。
export function fightTable(mudlibDir) {
  const c = rd(path.join(mudlibDir, 'adm/daemons/combatd.c'));
  const d = rd(path.join(mudlibDir, 'feature/damage.c'));
  const u = rd(path.join(mudlibDir, 'clone/user/user.c'));
  const k = rd(path.join(mudlibDir, 'clone/vip/special/kuilei.c'));
  const g = rd(path.join(mudlibDir, 'cmds/std/go.c'));
  const fc = rd(path.join(mudlibDir, 'cmds/std/fight.c'));
  const hc = rd(path.join(mudlibDir, 'cmds/std/hit.c'));
  const kc = rd(path.join(mudlibDir, 'cmds/std/kill.c'));
  const tc = rd(path.join(mudlibDir, 'cmds/std/touxi.c'));
  const ac = rd(path.join(mudlibDir, 'cmds/std/ansuan.c'));
  const num = (src, re, dft) => { const m = re.exec(src); return m ? Number(m[1]) : dft; };
  const txHits = (tc.match(/COMBAT_D->do_attack\(me, obj/g) || []).length;
  const asSurprise = /start_busy\(random\((\d+)\) \+ (\d+)\)/.exec(ac);
  return {
    pvpDamage: num(c, /PVP_DAMAGE_SCALE\s*=\s*(\d+)/, 70),
    pvpWound: num(c, /PVP_WOUND_SCALE\s*=\s*(\d+)/, 60),
    busyDiv: num(c, /is_busy\(\)\)\s*dp\s*\/=\s*(\d+)/, 3),
    expLimit: num(c, /define\s+EXP_LIMIT\s+(\d+)/, 20000000),
    powerExp: num(c, /combat_exp < (\d+)\)\s*\n\s*return combat_exp \/ 1000;/, 2000000),
    noDieExp: num(c, /query\("combat_exp"\)\s*>=\s*(\d+)\)\s*\n\s*return 0;/, 150000),
    escapeKinds: num(c, /switch\s*\(\s*random\((\d+)\)\s*\)\s*\n\s*\{\s*\n\s*case 0:/, 7),
    dieProtect: num(d, /"die_protect\/duration"\s*,\s*(\d+)\s*\*\s*60\s*\*\s*60/, 2),
    dieProtectGrace: num(u, /"die_protect\/last_dead"\)\s*\+\s*me->query\("die_protect\/duration"\)\s*>\s*time\(\)\+(\d+)/, 7200),
    deathExpPct: num(c, /vs\["combat_exp"\] -= vs\["combat_exp"\] \* (\d+) \/ 100/, 2),
    deathShenDiv: num(c, /vs\["shen"\] -= vs\["shen"\] \/ (\d+)/, 10),
    deathWeiwangDiv: num(c, /vs\["weiwang"\] -= vs\["weiwang"\] \/ (\d+)/, 10),
    deathScoreDiv: num(c, /vs\["score"\] -= vs\["score"\] \/ (\d+)/, 10),
    deathPotentialExp: num(c, /vs\["potential"\] > vs\["learned_points"\] && vs\["combat_exp"\] > (\d+)/, 337500),
    kuileiYuanbao: num(k, /"yuanbao"\s*,\s*(\d+)/, 100),
    kuileiRoom: '/d/city/wumiao',
    fleeDexMul: num(g, /fp += my\["dex"\] \* (\d+)/, 15),
    fleeGuardDiv: num(g, /\(fp \/ 2 \+ random\(fp\)\) < \(gp\*(\d+)\/6\)/, 5),
    fleeBusy: num(g, /me->start_busy\((\d+)\);\s*\n\s*if \(me->is_fighting\(g_ob\)\)/, 1),
    deathRoom: '/d/death/gate',
    strBands: (c.match(/if \(str < (\d+)\)\s*damage \+= damage \* str \/ (\d+);/) || []).slice(1),
    cmds: {
      qiFrac: [num(hc, /max_qi"\)\s*\*\s*(\d+)\s*\/\s*10/, 3), 10],
      ageMin: num(tc, /query\("age"\)<(\d+)/, 18),
      expMin: num(tc, /combat_exp",1\)<(\d+)/, 200000),
      touxi: {
        strMul: num(tc, /add_temp\("str",\s*count\s*\*\s*(\d+)\)/, 4),
        hits: txHits > 1 ? txHits - 1 : 3,
        halfDiv: num(tc, /query\("combat_exp"\)\) < \(int\)obj->query\("combat_exp"\) \/ (\d+)/, 2),
        busy: num(tc, /me->start_busy\((\d+)\)/, 3),
      },
      ansuan: {
        jingMin: num(ac, /query\("jing", 1\) < (\d+)/, 100),
        jingCost: num(ac, /receive_damage\("jing",\s*(\d+)/, 50),
        strExtra: 1,
        busy: num(ac, /me->start_busy\((\d+)\)/, 3),
        surpriseBusy: asSurprise ? [+asSurprise[2], +asSurprise[2] + +asSurprise[1] - 1] : [2, 5],
        hitDiv: num(ac, /combat_exp"\)\)\s*>\s*\(int\)target->query\("combat_exp"\)\s*\/\s*(\d+)/, 2),
        seenDiv: num(ac, /combat_exp"\)\)\s*<\s*\(int\)target->query\("combat_exp"\)\s*\/\s*(\d+)/, 5),
      },
      files: { fight: '/cmds/std/fight.c', hit: '/cmds/std/hit.c', kill: '/cmds/std/kill.c', touxi: '/cmds/std/touxi.c', ansuan: '/cmds/std/ansuan.c' },
    },
    files: { combat: '/adm/daemons/combatd.c', damage: '/feature/damage.c', attribute: '/feature/attribute.c', user: '/clone/user/user.c', kuilei: '/clone/vip/special/kuilei.c', go: '/cmds/std/go.c', yanwu: '/clone/misc/yanwu.c', shexiang: '/clone/misc/shexiang.c' },
  };
}

// 修炼：请教、读书、打坐各自花什么、每下涨多少、技能最高能到几级。
export function trainTable(mudlibDir) {
  const learn = rd(path.join(mudlibDir, 'cmds/skill/learn.c'));
  const study = rd(path.join(mudlibDir, 'cmds/skill/study.c'));
  const exer = rd(path.join(mudlibDir, 'cmds/skill/exercise.c'));
  const skill = rd(path.join(mudlibDir, 'feature/skill.c'));
  const user = rd(path.join(mudlibDir, 'clone/user/user.c'));
  const cfg = rd(path.join(mudlibDir, 'config.zj'));
  const n = (src, re, dft) => { const m = re.exec(src); return m ? Number(m[1]) : dft; };
  return {
    learn: {
      jingA: n(learn, /jing_cost = \((\d+) \+ my_skill \* 2\)/, 100),
      jingB: n(learn, /jing_cost = \(\d+ \+ my_skill \* (\d+)\)/, 2),
      firstDouble: /if \(! my_skill\)[\s\S]{0,80}jing_cost \*= 2/.test(learn),
      potPer: n(learn, /add\("learned_points", (\d+)\)/, 1),
      upBase: n(learn, /up_skill_point = (\d+) \+ random\(up_skill_point\)/, 5),
      intQuarter: n(learn, /my_skill \/ (\d+);\s*\n\s*up_skill_point \/= 2/, 4),
      betrayer: n(learn, /betrayer\/times"\) \* (\d+)\)/, 2),
      maxTimes: n(learn, /i < times && i<(\d+)/, 800),
    },
    study: {
      perLiterate: n(study, /query_skill\("literate", 1\) \/ (\d+\) \+ 1|10)/, 10),
      minCost: n(study, /if \(cost < (\d+)\) cost = \d+/, 10),
      maxRounds: n(study, /i < times && i<(\d+)/, 100),
      argMax: n(study, /最多也不能超过(\w+?)次/, 0) || 10000,
    },
    neili: {
      costDiv: n(exer, /exercise_cost = me->query\("max_neili"\)\/(\d+)/, 3),
      forceMin: n(exer, /query_skill\("force",1\)<(\d+)\)/, 10),
      enableMin: n(exer, /query_skill\(map_temp\["force"\]\)<(\d+)\)/, 10),
      jingPct: n(exer, /query\("jing"\) \* 100 \/ \(int\)me->query\("max_jing"\) < (\d+)/, 60),
      steps: (exer.match(/case \d+:/g) || []).length || 4,
      beatMs: n(cfg, /heartbeat interval msec : (\d+)/, 2000),
      levelDiv: n(exer, /query_skill\(map_temp\["force"\]\)\)\/(\d+)\+random\((\d+)\)/, 5),
      randSpan: n(exer, /random\((\d+)\)\+exercise_cost/, 9),
      autoMin: n(exer, /if \(exercise_cost < (\d+) \)\s*\n\s*exercise_cost = \d+/, 10),
      gateMul: n(exer, /\(int\)me->query\("neili"\) < \(int\)me->query\("max_neili"\) \* (\d+)\)/, 2),
      stopClamp: /\(int\)me->query\("neili"\) > \(int\)me->query\("max_neili"\) \* \d+\)/.test(exer),
      limitBaseDiv: n(user, /base_lvl = \(\(int\) skills\["force"\]\) \/ (\d+)/, 2),
      limitUnit: n(user, /tmp = \(base_lvl \+ lvl\) \* (\d+)/, 10),
      breakup: /query\("breakup"\)[\s\S]{0,60}neili_limit \+= neili_limit \* 3 \/ 10/.test(user),
      mysteryMul: n(user, /special_skill\/mystery"\)\)\s*\n\s*neili_limit \+= query\("con"\) \* (\d+)/, 15),
      bonzeBonus: n(user, /fam == "血刀门"\)\)\s*\n\s*neili_limit \+= (\d+)/, 500),
      linji: (() => {
        const out = [];
        const re = /query_skill\("linji-zhuang",1\) == (\d+) &&\(int\)me->query\("max_neili"\) == (\d+)\)[\s\S]{0,140}?add\("max_neili", (\d+)\)/g;
        let m;
        while ((m = re.exec(exer))) out.push([Number(m[1]), Number(m[2]), Number(m[3])]);
        return out.length ? out : [[100, 500, 100], [300, 1000, 200]];
      })(),
    },
    limit: { cubeDiv: n(skill, /lvl \* lvl \* lvl \/ (\d+) > exp/, 10) },
    files: { learn: '/cmds/skill/learn.c', study: '/cmds/skill/study.c', exercise: '/cmds/skill/exercise.c', enable: '/cmds/skill/enable.c', skill: '/feature/skill.c', user: '/clone/user/user.c' },
  };
}

// 恢复与吃喝：每轮回多少、饿到什么程度会掉气血。恢复按 next_beat 安排的轮次结算，不是每秒。
export function healTable(mudlibDir) {
  const dmg = rd(path.join(mudlibDir, 'feature/damage.c'));
  const hun = rd(path.join(mudlibDir, 'kungfu/condition/hunger.c'));
  const chr = rd(path.join(mudlibDir, 'inherit/char/char.c'));
  const healC = rd(path.join(mudlibDir, 'kungfu/skill/force/heal.c'));
  const recC = rd(path.join(mudlibDir, 'kungfu/skill/force/recover.c'));
  const regenC = rd(path.join(mudlibDir, 'kungfu/skill/force/regenerate.c'));
  const cfg = rd(path.join(mudlibDir, 'config.zj'));
  const n = (src, re, dft) => { const m = re.exec(src); return m ? Number(m[1]) : dft; };
  return {
    capStr: n(dmg, /max_food_capacity\(\)\s*\{\s*return query\("str"\) \* (\d+) \+ (\d+)/, 10),
    capBase: n(dmg, /max_food_capacity\(\)\s*\{\s*return query\("str"\) \* \d+ \+ (\d+)/, 100),
    decay: n(dmg, /my\["water"\] > 0\) \{ my\["water"\] -= (\d+)/, 1),
    waterGate: /if \(my\["water"\] < 1 && is_user\)\s*\n\s*return update_flag;/.test(dmg),
    foodGate: /if \(my\["food"\] < 1 && is_user\)/.test(dmg),
    jing: n(dmg, /my\["jing"\] \+= \(my\["con"\] \+ my\["max_jingli"\] \/ (\d+)\) \/ scale/, 10),
    qi: n(dmg, /my\["qi"\] \+= \(my\["con"\] \* (\d+) \+ my\["max_neili"\] \/ (\d+)\) \/ scale/, 2),
    qiNeili: n(dmg, /my\["qi"\] \+= \(my\["con"\] \* 2 \+ my\["max_neili"\] \/ (\d+)\) \/ scale/, 20),
    jingli: n(dmg, /my\["jingli"\] \+= my\["con"\] \+ \(int\)me->query_skill\("force"\) \/ (\d+)/, 6),
    neili: n(dmg, /my\["neili"\] \+= my\["con"\] \* 2 \+ \(int\)me->query_skill\("force"\) \/ (\d+)/, 3),
    hungerWarn: [4, 7],
    hungerHurt: n(hun, /duration >= (\d+)\)/, 13),
    hurtPer: n(hun, /receive_damage\("qi", (\d+)\)/, 5),
    kidAge: n(hun, /query\("age"\) < (\d+)\)/, 16),
    exert: {
      beatMs: n(cfg, /heartbeat interval msec : (\d+)/, 2000),
      forceMin: n(healC, /query_skill\(force, 1\) < (\d+)\)/, 20),
      healNeiliMin: n(healC, /query\("neili"\) < (\d+)\)/, 50),
      dangerDiv: n(healC, /query\("eff_qi"\) < \(int\)me->query\("max_qi"\) \/ (\d+)\)/, 5),
      cureBase: n(healC, /recover_points = (\d+) \+ \(int\)me->query_skill\("force"\)/, 10),
      cureDiv: n(healC, /recover_points = \d+ \+ \(int\)me->query_skill\("force"\) \/ (\d+)/, 3),
      cureMul: n(healC, /recover_points \*= (\d+)/, 3),
      healCost: n(healC, /me->add\("neili", -(\d+)\)/, 50),
      haltCost: n(healC, /me->query\("neili"\) > (\d+)\)/, 100),
      recNeiliMin: n(recC, /query\("neili"\) < (\d+)\)/, 20),
      recoverMinGap: n(recC, /if \(q < (\d+)\)/, 10),
      regenMinGap: n(regenC, /if \(heal < (\d+)\)/, 10),
      recGateSkill: n(recC, /query_skill\("force"\)<(\d+)/, 500),
      recDiv: n(recC, /q \* (\d+) \/ me->query_skill\("force"\)/, 100),
      recHighDiv: n(recC, /q \/ (\d+) - q \* me->query_skill/, 5),
      recHighForceDiv: n(recC, /q \/ \d+ - q \* me->query_skill\("force"\)\/(\d+)/, 20000),
      recMinCost: n(recC, /if \(n < (\d+)\)\s*\n\s*n = \d+/, 20),
      recBreakupPct: n(recC, /n = n \* (\d+) \/ 10/, 8) * 10,
      regenCostMul: n(regenC, /neili_cost = heal \* (\d+) \/ lvl/, 60),
      regenMin: n(regenC, /if \(neili_cost < (\d+)\) neili_cost = \d+/, 20),
      regenBreakupPct: n(regenC, /neili_cost = neili_cost \* (\d+) \/ 10/, 7) * 10,
      fightBusy: n(recC, /start_busy\((\d+)\)/, 2),
    },
    files: { damage: '/feature/damage.c', hunger: '/kungfu/condition/hunger.c', char: '/inherit/char/char.c', eat: '/cmds/std/eat.c', drink: '/cmds/std/drink.c', heal: '/kungfu/skill/force/heal.c', recover: '/kungfu/skill/force/recover.c', regenerate: '/kungfu/skill/force/regenerate.c' },
  };
}

// 拜师、判师、逐出师门：流程、代价、武功会被砍到什么程度。
export function schoolTable(mudlibDir) {
  const app = rd(path.join(mudlibDir, 'cmds/skill/apprentice.c'));
  const exp = rd(path.join(mudlibDir, 'cmds/skill/expell.c'));
  const det = rd(path.join(mudlibDir, 'cmds/skill/detach.c'));
  const sk = rd(path.join(mudlibDir, 'feature/skill.c'));
  return {
    betray: {
      confirmTwice: /pending\/betrayer/.test(app),
      weiwangZero: /set\("weiwang", 0\)/.test(app),
      betrayerPlus: /add\("betrayer\/times", 1\)/.test(app),
      clearQuest: /delete\("quest"\)/.test(app),
    },
    expell: {
      keepLevel: Number((sk.match(/query_skill\(skname\[i\], 1\) >= (\d+)\)\s*\n\s*set_skill\(skname\[i\], \d+\)/) || [])[1] || 100),
      wipe: ['内功', '轻功', '招架', '暗器'],
      clearMapping: /skill_map = 0;/.test(sk),
      detachTimes: /add\("detach\/times", 1\)/.test(exp),
      title: (exp.match(/set\("title", "([^"]+)"/) || [])[1] || '普通百姓',
    },
    detach: { confirmTwice: /pending\/detach/.test(det) },
    learnPerBetrayer: 2,
    files: { apprentice: '/cmds/skill/apprentice.c', expell: '/cmds/skill/expell.c', detach: '/cmds/skill/detach.c', skill: '/feature/skill.c', recruit: '/cmds/skill/recruit.c' },
  };
}

// 属性与天赋：面板上的六维是怎么算出来的、天赋点怎么花。
export function attrTable(mudlibDir) {
  const a = rd(path.join(mudlibDir, 'feature/attribute.c'));
  const lv = rd(path.join(mudlibDir, 'feature/level.c'));
  const reg = rd(path.join(mudlibDir, 'd/register/yanluodian.c'));
  const zhi = rd(path.join(mudlibDir, 'clone/vip/yanzhi.c'));
  const hui = rd(path.join(mudlibDir, 'clone/vip/yanzhi2.c'));
  const longnv = rd(path.join(mudlibDir, 'kungfu/class/gumu/longnv.c'));
  const n = (src, re, dft) => { const m = re.exec(src); return m ? Number(m[1]) : dft; };
  const unarmed = ['unarmed', 'cuff', 'finger', 'strike', 'hand', 'claw'];
  const perRoll = /my\["per"\] = (\d+) \+ random\((\d+)\)/.exec(reg) || [];
  const perDecay = [];
  {
    const re = /if \(age > (\d+)\) per -= (\d+);/g;
    let m;
    while ((m = re.exec(a))) perDecay.push({over: Number(m[1]), cut: Number(m[2])});
    perDecay.sort((x, y) => x.over - y.over);
  }
  const yb = (src) => Number((src.match(/set\("yuanbao"\s*,\s*(\d+)/) || [])[1] || 100);
  return {
    str: { div: n(a, /sk\["unarmed"\] \/ ?(\d+)/, 30), skills: unarmed, longxiangDiv: n(a, /sk\["longxiang"\] \/ (\d+)/, 30), longxiangCap: n(a, /if \(lx >= (\d+)\) lx = 15/, 13), longxiangMax: n(a, /if \(lx >= 13\) lx = (\d+)/, 15) },
    int: { div: n(a, /\(int\)sk\["literate"\]\s*\+\s*\(int\)query_temp\("suit_skill\/literate"\)[\s\S]{0,80}?\/ (\d+)\)/, 10) || 10, skill: 'literate' },
    con: { div: 10, skill: 'force' },
    dex: { div: 10, skill: 'dodge' },
    per: {
      min: Number(perRoll[1] || 10),
      max: Number(perRoll[1] || 10) + Number(perRoll[2] || 21) - 1,
      decay: perDecay,
      youth: /special_skill\/youth"\)\)\s*\n\s*return per;/.test(a),
      zhi: { gain: n(zhi, /add\("per",1\+random\((\d+)\)\)/, 3), cap: n(zhi, /me->set\("per",(\d+)\)/, 30), gate: n(zhi, /query\("per"\)>(\d+)\) return/, 29), price: yb(zhi) },
      hui: { loss: n(hui, /add\("per",-1-random\((\d+)\)\)/, 3), floor: n(hui, /me->set\("per",(\d+)\)/, 10), gate: n(hui, /query\("per"\)<(\d+)\) return/, 11), price: yb(hui) },
      longnvPer: n(longnv, /query\("per"\) < (\d+)\)/, 20),
      art: { gate: n(a, /art-cognize", 1\);\s*\n\s*if \(ac < (\d+)\)/, 100), div: n(a, /per \+= ac \/ (\d+)/, 20) },
    },
    level: {
      neili: n(lv, /add\("max_neili",(\d+)\)/, 5),
      jingli: n(lv, /add\("max_jingli",(\d+)\)/, 3),
      skillEvery: n(lv, /query\("level"\)%(\d+)==0\)\s*\n\s*\{\s*\n\s*me->add\("skill_point",1\)/, 3),
      tianfuEvery: n(lv, /query\("level"\)%(\d+)==0\)\s*\n\s*\{\s*\n\s*me->add\("tianfu_point",1\)/, 10),
      tianfuRoll: n(lv, /i=random\((\d+)\)/, 400),
      statCuts: [100, 200, 300],
    },
    files: { attribute: '/feature/attribute.c', level: '/feature/level.c', register: '/d/register/yanluodian.c', yanzhi: '/clone/vip/yanzhi.c', huirong: '/clone/vip/yanzhi2.c', longnv: '/kungfu/class/gumu/longnv.c' },
  };
}

// 元宝商城（随身商城）：卖什么、多少元宝、每月 1–3 号打折。
export function mallTable(mudlibDir) {
  const dir = path.join(mudlibDir, 'clone/vip');
  const COLOR = /\b(HI?[A-Z]{2}|NOR|BLK|RED|GRN|YEL|BLU|MAG|CYN|WHT)\b/g;
  const plain = (s) => String(s || '').replace(COLOR, '').replace(/\s+/g, ' ').trim();
  const items = [];
  for (const f of walkC(dir)) {
    const src = rd(f);
    const yb = Number((src.match(/set\("yuanbao"\s*,\s*(\d+)/) || [])[1] || 0);
    if (!yb) continue;
    const nm = /set_name\(\s*(?:"([^"]*)"|([A-Z]+)\s*"([^"]*)"\s*[A-Z]*)\s*,\s*\(\s*\{([^}]*)\}/.exec(src);
    const rel = '/' + path.relative(mudlibDir, f).split(path.sep).join('/');
    items.push({
      id: rel,
      name: plain(nm ? (nm[1] || nm[3] || '') : path.basename(f)),
      yuanbao: yb,
      noShop: /set\("no_shop"/.test(src),
      bind: /绑定/.test((src.match(/set\("long"\s*,\s*"([^"]*)"/) || [])[1] || ''),
      cat: path.relative(dir, f).split(path.sep)[0].includes('.c') ? '其它' : path.relative(dir, f).split(path.sep)[0],
    });
  }
  items.sort((a, b) => a.yuanbao - b.yuanbao || a.name.localeCompare(b.name));
  const cmd = rd(path.join(mudlibDir, 'cmds/usr/myshop.c'));
  return {
    items,
    listed: items.filter((x) => !x.noShop).length,
    hidden: items.filter((x) => x.noShop).length,
    discount: { days: [1, 3], fix: Number((cmd.match(/fix = (\d+);/) || [])[1] || 80) },
    cats: ['宝石类', '属性类', '装备类', '技能类', '丹药类', '任务类', '特殊类', '限时特价'],
    files: { shop: '/cmds/usr/myshop.c', dir: '/clone/vip' },
  };
}

// 副本入口：藏宝图、卧龙令和 fuben 命令的限制。
export function fubenTable(mudlibDir) {
  const fd = rd(path.join(mudlibDir, 'adm/daemons/fubend.c'));
  const cmd = rd(path.join(mudlibDir, 'cmds/usr/fuben.c'));
  const shizhe = rd(path.join(mudlibDir, 'adm/npc/shizhe.c'));
  const feizei = rd(path.join(mudlibDir, 'clone/npc/feizei.c'));
  const roombao = rd(path.join(mudlibDir, 'd/fuben/obj/roombao.h'));
  const heifeng = rd(path.join(mudlibDir, 'd/fuben/obj/heifeng1.c'));
  const wolong = rd(path.join(mudlibDir, 'clone/vip/ling_wolong.c'));
  // clone/baotu 下是旧版藏宝图：地点写死、没有产出代码；canglong1 的 fuben_type
  // 是 canglong，但服务端副本表没登记，use 只会提示无此副本。
  const oldHeifeng = rd(path.join(mudlibDir, 'clone/baotu/heifeng1.c'));
  const oldWolong = rd(path.join(mudlibDir, 'clone/baotu/wolong.c'));
  const canglong = rd(path.join(mudlibDir, 'd/fuben/obj/canglong1.c'));
  const oldLing = rd(path.join(mudlibDir, 'clone/shizhe/ling_wolong.c'));
  const n = (src, re, dft) => { const m = re.exec(src); return m ? Number(m[1]) : dft; };
  const plain = (s) => String(s || '').replace(/\b(HI?[A-Z]{2}|NOR|BLK|RED|GRN|YEL|BLU|MAG|CYN|WHT)\b/g, '').replace(/\s+/g, ' ').trim();
  const nm = (src) => plain((/set_name\(([^,]*),/.exec(src) || ['', ''])[1]).replace(/["“”]/g, '');
  const idOf = (src) => ((/\(\{\s*"([^"]+)"/.exec(src) || [])[1] || '');
  const list = [];
  {
    const re = /"(\w+)"\s*:\s*\(\s*\[\s*"name"\s*:\s*"([^"]+)"\s*,\s*"time"\s*:\s*(\d+)\s*,\s*"team"\s*:\s*(\d+)/g;
    let m;
    while ((m = re.exec(fd))) list.push({ key: m[1], name: m[2], time: Number(m[3]), team: Number(m[4]) });
  }
  const regions = [...((/room_place\s*=\s*\(\[([\s\S]*?)\]\)/.exec(roombao) || ['', ''])[1]).matchAll(/"([^"]+)"\s*:\s*"\/d\//g)].map((m) => m[1]);
  return {
    list,
    regions,
    weekly: /localtime\(nowfix\)\[7\]==localtime\(lastfix\)\[7\]/.test(shizhe),
    week: {
      vipDays: n(shizhe, /zjvip\/times"\) < (\d+)\*24\*3600/, 10),
      birthdayDays: n(shizhe, /birthday"\)\) < (\d+)\*86400/, 7),
      encPct: n(shizhe, /query_max_encumbrance\(\)\)>(\d+)/, 90),
    },
    feizeiDrop: n(feizei, /random\(100\) < (\d+)/, 95),
    maps: [
      { key: 'heifeng', name: nm(heifeng), id: idOf(heifeng), file: '/d/fuben/obj/heifeng1.c', where: '', randomRegion: true, price: 0, from: '东方使者 / 飞贼' },
      { key: 'wolong', name: nm(wolong), id: idOf(wolong), file: '/clone/vip/ling_wolong.c', where: (/"where"\s*,\s*"([^"]+)"/.exec(wolong) || [])[1] || '', randomRegion: false, price: n(wolong, /set\("yuanbao"\s*,\s*(\d+)/, 100), from: '商城' },
      { key: 'heifeng', name: nm(oldHeifeng), id: idOf(oldHeifeng), file: '/clone/baotu/heifeng1.c', where: (/"where"\s*,\s*"([^"]+)"/.exec(oldHeifeng) || [])[1] || '', randomRegion: false, price: 0, from: '旧版', legacy: true },
      { key: 'wolong', name: nm(oldWolong), id: idOf(oldWolong), file: '/clone/baotu/wolong.c', where: (/"where"\s*,\s*"([^"]+)"/.exec(oldWolong) || [])[1] || '', randomRegion: false, price: 0, from: '旧版', legacy: true },
      { key: 'wolong', name: nm(oldLing), id: idOf(oldLing), file: '/clone/shizhe/ling_wolong.c', where: '', randomRegion: false, price: 0, from: '旧版', legacy: true, noEffect: !/do_effect\s*\(/.test(oldLing) && !/only_do_effect/.test(oldLing) },
      { key: 'canglong', name: nm(canglong), id: idOf(canglong), file: '/d/fuben/obj/canglong1.c', where: '', randomRegion: true, price: 0, from: '', broken: !list.some((x) => x.key === 'canglong') },
    ],
    teams: {
      max: n(cmd, /sizeof\(team\) > (\d+)\)/, 5),
      minRatioPct: n(cmd, /min \/ \(max \/ 100\) < (\d+)/, 50),
      maxGap: n(cmd, /\(max-min\)>(\d+)/, 2000000),
    },
    files: { fubend: '/adm/daemons/fubend.c', cmd: '/cmds/usr/fuben.c', shizhe: '/adm/npc/shizhe.c', feizei: '/clone/npc/feizei.c', roombao: '/d/fuben/obj/roombao.h', heifeng: '/d/fuben/obj/heifeng1.c', wolong: '/clone/vip/ling_wolong.c' },
  };
}

// 屠人赛：在 /d/pk 的自由混战，剩一个人就是冠军。
export function pkTable(mudlibDir) {
  const src = rd(path.join(mudlibDir, 'adm/daemons/pkd.c'));
  const tiers = [];
  const re = /"name"\s*:\s*"([^"]+)"[\s\S]{0,120}?"time"\s*:\s*\(\{\s*(\d+)\s*,\s*(\d+)\s*,?\s*\}\)[\s\S]{0,80}?"exp"\s*:\s*\(\{\s*(\d+)\s*,\s*(\d+)/g;
  let m;
  while ((m = re.exec(src))) {
    const p = (x) => String(x).padStart(4, '0').slice(0, 2) + ':' + String(x).padStart(4, '0').slice(2);
    tiers.push({ name: m[1], from: p(m[2]), to: p(m[3]), expMin: Number(m[4]), expMax: Number(m[5]) });
  }
  const wu = rd(path.join(mudlibDir, 'd/pk/npc/wu.c'));
  const list = [];
  const lblock = (wu.match(/mapping\s+list\s*=\s*\(\[([\s\S]*?)\]\)\s*;/) || [])[1] || '';
  const lre = /"([^"]+)"\s*:\s*(\d+)/g;
  while ((m = lre.exec(lblock))) {
    const rel = m[1].replace(/\.c$/, '');
    const f = path.join(mudlibDir, rel.replace(/^\//, '') + '.c');
    const raw = (rd(f).match(/set_name\(([^\n]*)/) || [])[1] || '';
    const nm = (raw.match(/"([^"]+)"/) || [])[1] || path.basename(rel);
    list.push({ id: rel, name: nm, points: Number(m[2]) });
  }
  list.sort((a, b) => a.points - b.points);
  const turen = [];
  for (let i = 1; i <= 20; i++) if (fs.existsSync(path.join(mudlibDir, 'd/pk/turen' + i + '.c'))) turen.push('/d/pk/turen' + i);
  return {
    tiers,
    readySeconds: Number((src.match(/GET_READY_TIME\s+(\d+)/) || [])[1] || 300),
    signExp: 1000,
    joinExp: Number((src.match(/query\("combat_exp"\)\s*<\s*(\d+)\)/) || [])[1] || 3000),
    pointsPerTier: 30,
    blocks: ['饿了（hunger）', '被通缉（killer）', '伤口没止住（bandage）', '刚服菩提子（putizi_drug）', '正在被表决（vote_clear）'],
    rooms: { entry: '/d/pk/entry', ready: '/d/pk/ready', turen },
    exchange: list,
    files: { daemon: '/adm/daemons/pkd.c', npc: '/d/pk/npc/wu.c', entry: '/d/pk/entry.c' },
  };
}

// 师门任务：怎么领、多长时间、奖励怎么按连续次数和难度加码。
export function shimenTable(mudlibDir) {
  const src = rd(path.join(mudlibDir, 'adm/daemons/questd.c'));
  const qcmd = rd(path.join(mudlibDir, 'cmds/usr/quest.c'));
  const num = (re, d) => Number((src.match(re) || [])[1] || d);
  const mudDay = num(/#define\s+ONE_DAY\s+\(?\s*86400\s*\/\s*(\d+)/, 365);
  const realPerMudDay = 86400 / mudDay;
  return {
    once: { mudDay, realPerMudDay },
    gates: {
      letterMax: num(/if\s*\(exp\s*<\s*(\d+)\)/, 30000),
      noQuestMax: num(/else\s*if\s*\(exp\s*<\s*(\d+)\)/, 50000),
      minScore: num(/query\("score"\)\s*<\s*(\d+)\)/, 2000),
      minWeiwang: num(/query\("weiwang"\)\s*<\s*(\d+)\)/, 20),
      weeklyCap: num(/query\("shimen\/today"\)\s*>=\s*(\d+)/, 3500),
      maxLevel: num(/#define\s+MAX_QUEST_LEVEL\s+(\d+)/, 3),
    },
    limits: {
      mudDays: 4,
      westMudDays: 8,
      multiply: 15 / 6,
      expDiv: 110,
    },
    base: { exp: 10, expRand: 5, pot: 5, potRand: 3, weiwang: 2, weiwangRand: 3, weiwangDiv: 2, score: 2, scoreRand: 3, scoreDiv: 2 },
    tiers: [
      { at: 10, exp: 45, pot: 25, weiwang: 1, score: 1, mar: 0 },
      { at: 100, exp: 70, pot: 30, weiwang: 3, score: 2, mar: 0 },
      { at: 200, exp: 80, pot: 40, weiwang: 5, score: 3, mar: 20 },
      { at: 500, exp: 90, pot: 50, weiwang: 10, score: 10, mar: 40 },
    ],
    levels: [
      { level: 0, exp: 0.5, pot: 0.5, weiwang: 1 / 3, score: 0.25, note: '容易，奖励减半，威望除以三，阅历除以四' },
      { level: 1, exp: 1, pot: 1, weiwang: 1, score: 1, note: '正常' },
      { level: 2, exp: 1.25, pot: 1.25, weiwang: 1.25, score: 1.25, note: '加四分之一' },
      { level: 3, exp: 1.5, pot: 1.5, weiwang: 1.5, score: 1.5, note: '加一半' },
    ],
    over: { exp: 2, pot: 3, weiwang: 4, score: 4 },
    assistDiv: 2,
    escapeBoost: 0.5,
    special: { every: 50, at: 1000, item: '/clone/vip/dan_jiuzhuan' },
    cmd: { file: '/cmds/usr/quest.c', cancelNeedsMasterHere: /present\(master/.test(qcmd) },
    files: { daemon: '/adm/daemons/questd.c', cmd: '/cmds/usr/quest.c' },
  };
}

// 赌场：两处真能玩的赌局（扬州大小、长安骰子）和两处打不开的。
export function casinoTable(mudlibDir) {
  const dice = rd(path.join(mudlibDir, 'd/changan/duchang.c'));
  const big = rd(path.join(mudlibDir, 'd/city/daxiao.c'));
  const num = (re, d, s) => Number(((s || dice).match(re) || [])[1] || d);
  const kinds = [
    { key: 'tc', name: '头彩', odds: 25, p: 1 / 36, note: '开局先摇好一对（保证两枚不同）并报出来，最后摇出一模一样才算' },
    { key: 'sd', name: '双对', odds: 10, p: 3 / 36, note: '两枚相同且都是偶数：2-2、4-4、6-6' },
    { key: 'qx', name: '七星', odds: 5, p: 6 / 36, note: '两枚之和为 7；若这一盘头彩正好也是和 7 的那一对，算头彩不算七星' },
    { key: 'sx', name: '散星', odds: 2, p: 12 / 36, note: '两枚之和为 3、5、9、11；同理撞上头彩的那一对时算头彩' },
  ];
  const dead = [];
  for (const r of ['d/beijing/duchang.c', 'd/city/duchang2.c']) {
    const f = path.join(mudlibDir, r);
    const src = rd(f);
    if (!src) continue;
    dead.push({ room: '/' + r.replace(/\.c$/, ''), short: (src.match(/set\("short",\s*"([^"]+)"/) || [])[1] || r, playable: /add_action\(\s*"do_/.test(src) });
  }
  return {
    dice: {
      room: '/d/changan/duchang',
      dealer: '/d/changan/npc/zhuangjia',
      kinds,
      betSeconds: 24,
      maxCoins: 1000,
      maxValue: 10000000,
      onlyCash: true,
      leaveCancels: true,
      aggregate: 6,
      files: '/d/changan/duchang.c',
    },
    bigsmall: {
      room: '/d/city/daxiao',
      min: num(/min\s*=\s*(\d+)/, 50, big),
      max: num(/max\s*=\s*(\d+)/, 500, big),
      small: [4, 10],
      big: [11, 17],
      pay: 1,
      restAfter: 50,
      restSeconds: 300,
      tripleOutcomes: 6,
      total: 216,
      winOutcomes: 105,
      files: '/d/city/daxiao.c',
    },
    dead,
    files: { dice: '/d/changan/duchang.c', bigsmall: '/d/city/daxiao.c' },
  };
}

// 护镖：福州福威镖局的队伍任务（接镖、押金、劫匪机率、真实奖励）。
export function escortTable(mudlibDir) {
  const H = rd(path.join(mudlibDir, 'd/fuzhou/hubiao/hubiao.h'));
  const C = rd(path.join(mudlibDir, 'd/fuzhou/hubiao/obj/cart.c'));
  const num = (re, d, s) => {
    const m = (s || '').match(re);
    return m ? Number(m[1]) : d;
  };
  const targets = [...H.matchAll(/"(\/d\/[a-z0-9_]+(?:\/[a-z0-9_]+)*)"/g)].map((m) => m[1]).filter((x) => x.startsWith('/d/xiangyang') || x.startsWith('/d/beijing'));
  const gold = rd(path.join(mudlibDir, 'clone/money/gold.c'));
  const goldVal = num(/set\("base_value",\s*(\d+)/, 10000, gold);
  return {
    giver: '/d/fuzhou/hubiao/linzhennan',
    room: '/d/fuzhou/biaojuzt',
    ask: 'ask lin zhennan about 护镖',
    askRefuse: 19,
    askRefuseRule: 'random(100) > 80',
    team: { min: 2, max: 4, mustBeLeader: true },
    dailyJobs: 5,
    perPlayer: {
      expMin: 500000,
      ultrap: true,
      balanceMin: 1000000,
      noQuestBusy: true,
    },
    totalExpMin: 1000000,
    spreadGate: { totalBelow: 20000000, maxSpread: 5000000 },
    cartsAtOnce: 4,
    depositGold: 50,
    depositWen: 50 * goldVal,
    cartExp: 80,
    destinations: ['/d/xiangyang/biaoju', '/d/beijing/haibin'],
    targetWander: 5,
    robber: { chance: 6, chanceBase: 10, baseExp: 5000000, qi: 20000, skills: 500, safeWindow: [5, 8], titles: 11 },
    idleFailSeconds: 300,
    deliver: 'finish',
    reward: { expMin: 2000, expRand: 1001, potDiv: 9, refundGold: 50, bonusGold: 5, danChance: 60, dan: '/clone/vip/dan_chongmai2' },
    unused: 'cart.c 里算了路程、劫匪人数、绕路惩罚和每小时 8.5K 的上限，但玩家实际拿的是固定的 2000+random(1001)，那套公式只写进巫师日志',
    deadRooms: [{ room: '/d/changan/biaoju-dayuan', why: '长安镖局只有布景和几句闲聊，没有接镖动作' }],
    files: { header: 'd/fuzhou/hubiao/hubiao.h', cart: 'd/fuzhou/hubiao/obj/cart.c', robber: 'd/fuzhou/hubiao/obj/cateran.c', npc: 'd/fuzhou/hubiao/linzhennan.c' },
    targets,
  };
}

// 转世重修：华山之巅 jieti 的门槛与结算。
export function rebornTable(mudlibDir) {
  const S = rd(path.join(mudlibDir, 'd/huashan/shandian.c'));
  const Q = rd(path.join(mudlibDir, 'adm/daemons/questd.c'));
  const L = rd(path.join(mudlibDir, 'adm/daemons/logind.c'));
  const n1 = (re, d, s) => {
    const m = (s || S).match(re);
    return m ? Number(m[1]) : d;
  };
  const gains = {};
  for (const m of S.matchAll(/me->add\("([^"]+)",\s*(-?\d+)\)/g)) gains[m[1]] = (gains[m[1]] || 0) + Number(m[2]);
  const qm = Q.match(/percent\s*=\s*percent\*\((140)\+who->query\("relife\/zhuanshi"\)\*(\d+)\)\/100/);
  const cm = L.match(/>\((100)\+user->query\("relife\/zhuanshi"\)\*(\d+)/);
  const masters = [...S.matchAll(/query_skill\("([a-z-]+)"\)\s*<\s*(\d+)/g)].map((m) => ({ skill: m[1], min: Number(m[2]) }));
  return {
    room: '/d/huashan/shandian',
    roomShort: '华山之巅',
    action: 'jieti',
    confirm: 'decide',
    gates: {
      combatExp: n1(/q\("combat_exp"\)\s*<\s*(\d+)/, 50000000),
      masterSkill: masters[0] ? masters[0].min : 650,
      masters: [...new Set(masters.map((m) => m.skill))],
      maxNeili: n1(/q\("max_neili"\)\s*<\s*(\d+)/, 15000),
      magicPoints: n1(/q\("magic_points"\)\s*<\s*(\d+)/, 150000),
      cognize: n1(/query_skill\("martial-cognize",\s*1\)\s*<\s*(\d+)/, 300),
      cognizeSkills: ['martial-cognize', 'sword-cognize'],
    },
    cost: { resetExp: n1(/set\("combat_exp",\s*(\d+)\)/, 2000000), resetAge: 18, resetMudAge: n1(/set\("mud_age",\s*(\d+)\)/, 1036800) },
    gains,
    questBonus: qm ? { base: Number(qm[1]), per: Number(qm[2]) } : { base: 140, per: 10 },
    statCapPer: cm ? { base: Number(cm[1]), per: Number(cm[2]) } : { base: 100, per: 4 },
    rumor: '听说…成功转世了！',
    wizardOnly: /^\s*if\s*\(\s*!\s*wizardp/m.test(S),
    files: { room: 'd/huashan/shandian.c', quest: 'adm/daemons/questd.c', login: 'adm/daemons/logind.c' },
  };
}

// VIP：等级门槛、会员时间、成就奖励、特权。全部从源码读，不写死。
export function vipTable(mudlibDir) {
  const user = rd(path.join(mudlibDir, 'clone/user/user.c'));
  const wiz = rd(path.join(mudlibDir, 'adm/npc/wizard.c'));
  const payd = rd(path.join(mudlibDir, 'adm/daemons/payd.c'));
  const plain = (s) => String(s || '').replace(/\b(HI?[A-Z]{2}|NOR|BLK|RED|GRN|YEL|BLU|MAG|CYN|WHT)\b/g, '').replace(/\s+/g, ' ').trim();

  // 等级门槛：lvs = ({ 300, 1000, ... })；all = all_pay + sign_exp；all < lvs[i] 时 level = 1+i
  const lvsM = /lvs\s*=\s*\(\(\s*\{([^}]*)\}\s*\)\s*\)/.exec(user) || /lvs\s*=\s*\(\{([^}]*)\}\)/.exec(user);
  const lvs = lvsM ? (lvsM[1].match(/\d+/g) || []).map(Number) : [];
  const levels = lvs.map((need, i) => ({
    level: i + 1,
    need: i === 0 ? 0 : lvs[i - 1],
    next: need,
    open: i < lvs.length - 1 || need < 999999999,
  }));
  // 会员时间：vipcard1 24 小时、avipcard 30 天、masterbox 259200 秒
  const cards = [];
  for (const f of ['clone/vip/vipcard1.c', 'clone/vip/avipcard.c', 'clone/shizhe/masterbox.c']) {
    const src = rd(path.join(mudlibDir, f));
    if (!src) continue;
    const nm = /set_name\s*\(\s*(?:"([^"]*)"|([A-Z]+)\s*"([^"]*)"\s*[A-Z]*)\s*,/.exec(src);
    let sec = 0;
    const hv = /vip_time\s*=\s*(\d+)\s*\*\s*(\d+)\s*\*\s*(\d+)/.exec(src);
    const hs = /vip_time\s*=\s*(\d+)\s*\*\s*(\d+)/.exec(src);
    const add = /add\("zjvip\/times"\s*,\s*([^)]+)\)/.exec(src);
    if (hv) sec = +hv[1] * +hv[2] * +hv[3];
    else if (hs) sec = +hs[1] * +hs[2];
    else if (add) {
      const n = add[1].match(/\d+/g);
      if (n) sec = n.reduce((a, b) => a * +b, 1);
    }
    cards.push({ id: '/' + f, name: plain(nm ? (nm[1] || nm[3] || '') : path.basename(f)), seconds: sec });
  }

  // 成就奖励：VIPn[奖励][达成条件][领取状态]
  const gifts = [];
  for (const m of wiz.matchAll(/str \+= "VIP(\d+)\[([^\]]*)\]([\s\S]{0,320}?)ZJSEP/g)) {
    const tail = m[3];
    const need = Number((tail.match(/需(\d+)贡献/) || [])[1] || 0);
    gifts.push({
      level: +m[1],
      reward: plain(m[2]),
      need,
      needLevel: Number((tail.match(/level"\)\s*>\s*(\d+)/) || [])[1] || 0),
      once: /vipgift\/vip\d/.test(tail),
    });
  }
  // 未开放的档位（源码里被注释掉的 VIP7..VIP10）
  const locked = [];
  for (const m of wiz.matchAll(/\/\/\s*str \+= "VIP(\d+)\[未开放\]"/g)) locked.push(+m[1]);

  // 特权：逐条从源码里取「VIP 判定 + 它改变了什么」
  const priv = [];
  const flySrc = rd(path.join(mudlibDir, 'cmds/usr/fly.c'));
  const flyVip = /zjvip\/times"\)\s*>\s*1\)\s*call_out\("fly_fin",(\d+)/.exec(flySrc);
  const flyNo = /else\s*call_out\("fly_fin",(\d+)/.exec(flySrc);
  if (flyVip && flyNo) priv.push({ what: '飞行更快', vip: flyVip[1] + ' 秒落地', no: flyNo[1] + ' 秒落地', file: '/cmds/usr/fly.c' });
  const repair = rd(path.join(mudlibDir, 'cmds/usr/repairv.c'));
  if (/非会员不能随身修理装备/.test(repair)) priv.push({ what: '随身修理装备', vip: 'repairv <装备> 直接修', no: '提示「非会员不能随身修理装备」', file: '/cmds/usr/repairv.c' });
  const look = rd(path.join(mudlibDir, 'cmds/std/look.c'));
  if (/zjvip\/times"\)[\s\S]{0,120}修理/.test(look)) priv.push({ what: 'look 里多一个「修理」', vip: '装备没满耐久时显示修理动作', no: '不显示', file: '/cmds/std/look.c' });
  const abandon = rd(path.join(mudlibDir, 'cmds/skill/abandon.c'));
  if (/combat_exp"\)\s*>\s*(\d+)\s*&&\s*me->query\("zjvip\/times"\)\s*<\s*1/.test(abandon)) priv.push({ what: '忘掉实战经验', vip: '经验再高也能 abandon exp', no: '经验超过 ' + Number(abandon.match(/combat_exp"\)\s*>\s*(\d+)/)[1]).toLocaleString('en-US') + ' 就不给忘', file: '/cmds/skill/abandon.c' });
  const hunger = rd(path.join(mudlibDir, 'kungfu/condition/hunger.c'));
  if (/东方使者给你送来了面包和牛奶/.test(hunger)) priv.push({ what: '断水断粮有人送吃的', vip: 'food/water 直接回满', no: '照常掉血、掉状态', file: '/kungfu/condition/hunger.c' });
  const score = rd(path.join(mudlibDir, 'cmds/usr/score.c'));
  if (/会员时间/.test(score)) priv.push({ what: 'score 显示会员时间', vip: '显示剩余时间与贡献', no: '不显示', file: '/cmds/usr/score.c' });
  if (/add\("zjvip\/all_pay"/.test(payd)) priv.push({ what: '充值算贡献', vip: '充值额累加进 all_pay，和签到一起决定等级', no: '—', file: '/adm/daemons/payd.c' });

  return {
    levels,
    lvs,
    cards,
    gifts,
    locked,
    priv,
    files: { user: '/clone/user/user.c', wizard: '/adm/npc/wizard.c', payd: '/adm/daemons/payd.c' },
  };
}

// 自创武功：cmds/skill/invent.c
export function inventTable(mudlibDir) {
  const rd = (p) => fs.readFileSync(path.join(mudlibDir, p), 'utf8');
  const plain = (x) => String(x).replace(/\s+/g, ' ').trim();
  const src = rd('cmds/skill/invent.c');
  const grab = (re) => { const m = re.exec(src); return m ? m[1] : ''; };
  const list = (name) => {
    const m = new RegExp(name + '\\s*=\\s*\\(\\s*\\{?\\s*([\\s\\S]*?)\\n?\\s*\\}?\\)\\s*;').exec(src);
    if (!m) return [];
    return [...m[1].matchAll(/"([^"]*)"/g)].map((x) => x[1]);
  };
  const types = [];
  const vt = /mapping valid_types = \(\[([\s\S]*?)\]\);/.exec(src);
  if (vt) for (const m of vt[1].matchAll(/"([a-z]+)"\s*:\s*"([^"]*)"/g)) types.push({ key: m[1], label: m[2] });
  const tn = /mapping type_name = \(\[([\s\S]*?)\]\);/.exec(src);
  const short = {};
  if (tn) for (const m of tn[1].matchAll(/"([a-z]+)"\s*:\s*"([^"]*)"/g)) short[m[1]] = m[2];
  types.forEach((t) => { t.short = short[t.key] || ''; });
  const need = Number(grab(/#define\s+NEED_LVL\s+(\d+)/) || 0);
  const levels = list('spe_skill_level').map((x) => Number(x)).filter((x) => !Number.isNaN(x));
  const banned = list('banned_name');
  const weapons = list('weapon_types');
  const formula = {};
  for (const k of ['attack', 'damage', 'force', 'dodge', 'parry']) {
    const re = new RegExp('s_skill\\["' + k + '"\\]\\s*=\\s*([^;]{0,300});');
    const m = re.exec(src);
    if (m) formula[k] = plain(m[1]);
  }
  const dmg = {};
  const sw = /switch\s*\(skill_type\)\s*\{([\s\S]*?)\n\s*\}/.exec(src);
  if (sw) {
    let pending = [];
    for (const line of sw[1].split('\n')) {
      const c = /^\s*case\s+"([a-z]+)"\s*:/.exec(line);
      if (c) { pending.push(c[1]); continue; }
      const a = /s_skill\["damage_type"\]\s*=\s*"([^"]*)"/.exec(line);
      if (a) { pending.forEach((k) => { dmg[k] = a[1]; }); pending = []; continue; }
      if (/^\s*default\s*:/.test(line)) pending = ['default'];
    }
  }
  const dmgDefault = dmg.default || grab(/default:\s*\n\s*s_skill\["damage_type"\]\s*=\s*"([^"]*)"/);
  delete dmg.default;
  const help = (/@HELP([\s\S]*?)\n\s*HELP\s*\)/.exec(src) || [])[1] || '';
  const lm = /add\("learned_points",\s*(\d+)\s*\+\s*random\((\d+)\)\)/.exec(src);
  const learnPerTick = lm ? [Number(lm[1]), Number(lm[1]) + Number(lm[2]) - 1] : [100, 199];
  return {
    cmd: '/cmds/skill/invent.c',
    types, need, levels, banned, weapons, formula, dmg, dmgDefault,
    maxMoves: 10,
    potNeed: 10000,
    qiPct: 90,
    maxNeili: 4000,
    learnPerTick,
    moveChance: '1/50',
    files: {
      cmd: '/cmds/skill/invent.c',
      skillDir: '/kungfu/skill/',
      model: ['/clone/meskill/skill_model_unarmed.h', '/clone/meskill/skill_model_weapon.h', '/clone/meskill/skill_model_default.h'],
      globals: '/include/globals.h',
    },
    help: plain(help).slice(0, 600),
  };
}

// 结义同盟：cmds/usr/league.c + adm/daemons/leagued.c + cmds/std/team/swear.c
export function leagueTable(mudlibDir) {
  const rd = (p) => fs.readFileSync(path.join(mudlibDir, p), 'utf8');
  const plain = (x) => String(x).replace(/\s+/g, ' ').trim();
  const cmd = rd('cmds/usr/league.c');
  const dm = rd('adm/daemons/leagued.c');
  const sw = rd('cmds/std/team/swear.c');
  const num = (re, src) => { const m = re.exec(src); return m ? Number(m[1]) : 0; };
  const sub = [];
  for (const m of cmd.matchAll(/case\s+"([a-z]+)":/g)) if (!sub.includes(m[1])) sub.push(m[1]);
  const help = (/@HELP([\s\S]*?)\n\s*HELP\s*\)/.exec(cmd) || [])[1] || '';
  return {
    expNeed: num(/combat_exp"\)\s*<\s*(\d+)/, sw),
    nameMin: num(/strlen\(pure_name\)\s*<\s*(\d+)/, sw),
    nameMax: num(/strlen\(pure_name\)\s*>\s*(\d+)/, sw),
    baseFlat: num(/base\s*=\s*(\d+)\s*;/, sw),
    expPerFame: num(/combat_exp"\)\s*\/\s*(\d+)/, sw),
    outPenalty: 10,
    sameLeaguePenalty: 10,
    fameDivisor: num(/fame_delta\s*\/=\s*(\d+)/, dm),
    fameExpNeed: num(/vexp\s*>=\s*(\d+)/, dm),
    fameExpRatio: num(/kexp\s*<\s*vexp\s*\*\s*(\d+)/, dm),
    scoreWeight: num(/query\("score"\)\s*\*\s*(\d+)/, dm),
    weiwangWeight: num(/query\("weiwang"\)\s*\*\s*(\d+)/, dm),
    hatredMax: num(/#define\s+MAX_HATRED_PERSON\s+(\d+)/, dm),
    hatredRemoved: num(/#define\s+HATREDP_REMOVED\s+(\d+)/, dm),
    hatredBonusDiv: num(/fame_delta\s*\+=\s*d\[1\]\s*\/\s*(\d+)/, dm),
    memberJing: num(/receive_damage\("jing",\s*(\d+)/, cmd),
    memberBusy: num(/start_busy\((\d+)\)/, cmd),
    topN: 30,
    interChannel: 'inter',
    subs: sub,
    files: { cmd: '/cmds/usr/league.c', daemon: '/adm/daemons/leagued.c', swear: '/cmds/std/team/swear.c', top: '/cmds/usr/top.c' },
    help: plain(help).slice(0, 500),
  };
}

// 练功之外的几条路：研究 / 演练 / 吐纳 / 少林静修 / 峨嵋静坐 / 怒气
export function deepTable(mudlibDir) {
  const rd = (p) => fs.readFileSync(path.join(mudlibDir, p), 'utf8');
  const plain = (x) => String(x).replace(/\s+/g, ' ').trim();
  const num = (src, re, dflt) => { const m = re.exec(src); return m ? Number(m[1]) : dflt; };
  const has = (src, re) => re.test(src);
  const scaleOf = (src, key) => {
    const re = new RegExp('case "' + key + '": return \\(\\{([^}]*)\\}\\)');
    const m = re.exec(src);
    return m ? m[1].split(',').map((x) => Number(x.trim())).filter((x) => !Number.isNaN(x)) : [];
  };

  // ── 研究 research|yanjiu ────────────────────────────────────────────
  const rs = rd('cmds/skill/research.c');
  const research = {
    file: '/cmds/skill/research.c',
    timesMax: num(rs, /times > (\d+)/, 9999),
    lvlMin: num(rs, /lvl < (\d+)/, 180),
    jingDiv: num(rs, /jing_cost = (\d+) \/ \(int\)me->query\("int"\)/, 1000),
    improveDiv: num(rs, /improve\s*=\s*improve\s*\/\s*(\d+)\s*\/\s*\(100 \+ SKILL_D\(skill\)->difficult_level\(\)\)/, 10),
    diffBase: num(rs, /improve\s*=\s*improve\s*\/\s*\d+\s*\/\s*\((\d+) \+ SKILL_D\(skill\)/ , 100),
    intHalf: has(rs, /improve\s*=\s*improve\s*\/\s*\d+\s*\/\s*\(100 \+ SKILL_D\(skill\)->difficult_level\(\)\)\s*\+\s*me->query\("int"\)\s*\/\s*(\d+)/)
      ? Number(/improve\s*=\s*improve\s*\/\s*\d+\s*\/\s*\(100 \+ SKILL_D\(skill\)->difficult_level\(\)\)\s*\+\s*me->query\("int"\)\s*\/\s*(\d+)/.exec(rs)[1]) : 2,
    lvlDiv: num(rs, /improve \+= lvl \/ (\d+)/, 30),
    roomPct: num(rs, /query\("research_improve"\) \/ (\d+)/, 100),
    overLvl: num(rs, /if \(lvl > (\d+)\)/, 500),
    overDiv: (() => {
      const m = /if \(lvl > \d+\)\s*\n?\s*improve \/= lvl \/ (\d+) - (\d+) \+ (\d+)/.exec(rs);
      return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : [100, 5, 2];
    })(),
    intBonus: (() => {
      const m = /int"\) >(\d+)\)\s*\n?\s*improve \+= improve\*\(me->query\("int"\)-(\d+)\)\*(\d+)\/(\d+)/.exec(rs);
      return m ? { at: Number(m[1]), over: Number(m[2]), mul: Number(m[3]), div: Number(m[4]) } : null;
    })(),
    floor: num(rs, /if \(improve < (\d+)\)/, 2),
    gainDiv: num(rs, /improve_skill\(skill, \(improve-(\d+)\)/, 1),
    gainDiv2: num(rs, /improve_skill\(skill, \(improve-\d+\)\/(\d+)\)/, 2),
    potPer: num(rs, /add\("learned_points",\s*(\d+)\)/, 1),
    scales: {
      parry: scaleOf(rs, 'parry'),
      dodge: scaleOf(rs, 'dodge'),
      force: scaleOf(rs, 'force'),
      other: (() => {
        const m = /default:\s*return \(\{([^}]*)\}\)/.exec(rs);
        return m ? m[1].split(',').map((x) => Number(x.trim())).filter((x) => !Number.isNaN(x)) : [];
      })(),
    },
    autoRegen: has(rs, /env\/auto_regenerate/),
  };

  // ── 演练 yanlian ───────────────────────────────────────────────────
  const ys = rd('cmds/skill/yanlian.c');
  const yanlian = {
    file: '/cmds/skill/yanlian.c',
    neiliMul: num(ys, /cost = action\["force"\] \* (\d+) \/ sizeof\(sub_skills\)/, 8),
    qiDiv: num(ys, /cost = action\["force"\] \/ (\d+)/, 10),
    jingMul: num(ys, /cost = action\["force"\] \* (\d+) \/ me->query\("int"\)/, 8),
    colors: (() => {
      const m = /\(\{([^}]*)\}\)/.exec(ys);
      return m ? m[1].split(',').map((x) => x.trim()).filter(Boolean).length : 5;
    })(),
  };

  // ── 吐纳 respirate|tuna ────────────────────────────────────────────
  const ts = rd('cmds/skill/respirate.c');
  const tuna = {
    file: '/cmds/skill/respirate.c',
    ageMin: num(ts, /query\("age"\) < (\d+)/, 14),
    forceMin: num(ts, /query_skill\("force",1\)<(\d+)/, 10),
    qiPct: num(ts, /query\("qi"\) \* 100 \/ \(int\)me->query\("max_qi"\) < (\d+)/, 70),
    defaultMul: num(ts, /max_jing"\) \*(\d+)\/(\d+)/, 2),
    defaultDiv: (() => { const m = /max_jing"\) \*(\d+)\/(\d+)/.exec(ts); return m ? Number(m[2]) : 5; })(),
    defaultMin: num(ts, /respirate_cost < (\d+)\)\s*respirate_cost = \1/, 10),
    gainDiv: num(ts, /jingli_gain = \(int\)me->query_skill\("force"\) \/ (\d+)/, 10),
    gainHalf: has(ts, /1 \+ jingli_gain \/ 2 \+ random\(jingli_gain\)/),
    capMul: num(ts, /jingli"\) < \(int\)me->query\("max_jingli"\) \* (\d+)/, 2),
    helpAge: num(ts, /年龄大于(\d+)岁/, 24),
    autoTuna: has(ts, /pending\/auto_tuna/),
  };

  // ── 少林静修 jingxiu ───────────────────────────────────────────────
  const js = rd('cmds/skill/jingxiu.c');
  const jingxiu = {
    file: '/cmds/skill/jingxiu.c',
    fam: (() => { const m = /family_name"\) != "([^"]+)"/.exec(js); return m ? m[1] : ''; })(),
    jingMin: num(js, /query\("jing"\) < (\d+)/, 50),
    buddMin: num(js, /query_skill\("buddhism", 1\) < (\d+)/, 200),
    costBase: num(js, /receive_damage\("jing", (\d+) \+ random\((\d+)\)\)/, 40),
    costRand: (() => { const m = /receive_damage\("jing", \d+ \+ random\((\d+)\)\)/.exec(js); return m ? Number(m[1]) : 10; })(),
    gainBase: num(js, /improve_skill\("buddhism", (\d+) \+ random\(me->query_int\(\)\)\)/, 5),
    busyBase: num(js, /start_busy\((\d+) \+ random\((\d+)\)\)/, 1),
    busyRand: (() => { const m = /start_busy\(\d+ \+ random\((\d+)\)\)/.exec(js); return m ? Number(m[1]) : 3; })(),
  };

  // ── 峨嵋静坐 jingzuo ───────────────────────────────────────────────
  const zs = rd('cmds/skill/jingzuo.c');
  const jingzuo = {
    file: '/cmds/skill/jingzuo.c',
    fam: (() => { const m = /family_name"\) != "([^"]+)"/.exec(zs); return m ? m[1] : ''; })(),
    effJingMin: num(zs, /query\("eff_jing"\) < (\d+)/, 50),
    skill: (() => { const m = /query_skill\("([a-z]+)", 1\) < (\d+)/.exec(zs); return m ? m[1] : ''; })(),
    skillMin: (() => { const m = /query_skill\("[a-z]+", 1\) < (\d+)/.exec(zs); return m ? Number(m[1]) : 40; })(),
    cdSec: num(zs, /jingzuo_time"\) < (\d+)/, 120),
    wakeBase: num(zs, /wakeup\), random\((\d+)\) \+ 1/, 45),
    expDiv: num(zs, /combat_exp"\) \/ (\d+)/, 100000),
    expTiers: (() => {
      const m = /if \(exppot > (\d+)\)[\s\S]*?else\s*\n?\s*if \(exppot > (\d+)\)/.exec(zs);
      return m ? [Number(m[1]), Number(m[2])] : [150, 50];
    })(),
    lvlSoft: num(zs, /if \(skillslvl > (\d+)\)/, 100),
    potDiv: num(zs, /random\(skillslvl\) \/ (\d+) \+ intpot/, 5),
    expAddDiv: num(zs, /random\(skillslvl\) \/ (\d+) \+ exppot/, 3),
    expCuts: [...zs.matchAll(/combat_exp"\) >= (\d+)\)\s*\n?\s*addc \/= (\d+)/g)].map((m) => ({ at: Number(m[1]), div: Number(m[2]) })),
    jingCost: num(zs, /receive_damage\("jing", (\d+)\)/, 15),
    jingWound: num(zs, /receive_wound\("jing", (\d+)\)/, 3),
    noFightWound: num(zs, /no_fight"\)\s*\n?\s*me->receive_wound\("jing", (\d+)\)/, 5),
    intDiv: num(zs, /query_int\(\) \/ (\d+)/, 10),
  };

  // ── 怒气 pique|jianu / berserk|baofa ────────────────────────────────
  const ps = rd('cmds/skill/pique.c');
  const bs = rd('cmds/skill/berserk.c');
  const rage = {
    piqueFile: '/cmds/skill/pique.c',
    berserkFile: '/cmds/skill/berserk.c',
    maxDiv: num(ps, /query_max_craze\(\) \/ (\d+)/, 100),
    conMin: num(bs, /query_con\(\) < (\d+)/, 35),
    strMin: num(bs, /query_str\(\) < (\d+)/, 35),
    neiliMin: num(bs, /query\("neili"\) < (\d+)/, 1000),
    gainBase: num(bs, /max \* random\(me->query_skill\("force"\) \+ (\d+)\)/, 500),
    gainDiv: num(bs, /max \* random\(me->query_skill\("force"\) \+ \d+\) \/ (\d+)/, 1000),
    qiMul: num(bs, /pts \* (\d+) \/ me->query_con\(\)/, 10),
    neiliBase: num(bs, /add\("neili", -(\d+) - random\((\d+)\)\)/, 200),
    busy: num(bs, /start_busy\((\d+)\)/, 2),
  };

  return {
    research, yanlian, tuna, jingxiu, jingzuo, rage,
    files: {
      research: '/cmds/skill/research.c', yanlian: '/cmds/skill/yanlian.c',
      tuna: '/cmds/skill/respirate.c', jingxiu: '/cmds/skill/jingxiu.c',
      jingzuo: '/cmds/skill/jingzuo.c', rage: '/cmds/skill/pique.c',
    },
  };
}

// 门派声望与门派仇人（familyd.c / top.c / hatred.c），外加还没开放的好友系统
export function fameTable(mudlibDir) {
  const rd = (p) => fs.readFileSync(path.join(mudlibDir, p), 'utf8');
  const num = (src, re, dflt) => { const m = re.exec(src); return m ? Number(m[1]) : dflt; };
  const fd = rd('adm/daemons/familyd.c');
  const tp = rd('cmds/usr/top.c');
  const ht = rd('cmds/usr/hatred.c');
  const fr = rd('cmds/usr/friend.c');

  const fams = [];
  const fn = /mapping family_name = \(\[([\s\S]*?)\]\);/.exec(fd);
  if (fn) for (const m of fn[1].matchAll(/"([a-z]+)"\s*:\s*"([^"]*)"/g)) fams.push({ id: m[1], name: m[2] });

  const tiers = [];
  {
    const m = /vexp = vexp \/ (\d+) \+ (\d+);[\s\S]*?if \(vexp > (\d+)\)\s*\n?\s*vexp = \(vexp - \d+\) \/ (\d+) \+ (\d+)[\s\S]*?else\s*\n?\s*if \(vexp > (\d+)\)\s*\n?\s*vexp = \(vexp - \d+\) \/ (\d+) \+ (\d+)/.exec(fd);
    if (m) {
      tiers.push({ over: Number(m[3]), div: Number(m[4]), base: Number(m[5]) });
      tiers.push({ over: Number(m[6]), div: Number(m[7]), base: Number(m[8]) });
    }
  }

  const lock = /if \(!wizardp\(me\) && me->query\("id"\) != "([^"]+)"\)[\s\S]{0,200}?tell_object\(me, "([^"]*)"\)/.exec(fr);

  return {
    fameCap: num(fd, /#define\s+MAX_FAMILY_FAME\s+(\d+)/, 1000000000),
    hatredMax: num(fd, /#define\s+MAX_HATRED_PERSON\s+(\d+)/, 100),
    hatredRemoved: num(fd, /#define\s+HATREDP_REMOVED\s+(\d+)/, 10),
    heartbeat: num(fd, /set_heart_beat\((\d+)\)/, 1800),
    fameExpNeed: num(fd, /vexp >= (\d+)\)/, 100000),
    fameRatio: num(fd, /kexp < vexp \* (\d+)/, 3),
    scoreWeight: num(fd, /query\("score"\) \* (\d+)/, 2),
    weiwangWeight: num(fd, /query\("weiwang"\) \* (\d+)/, 10),
    fameDiv: num(fd, /fame_delta \/= (\d+)/, 1000),
    hatredBonusDiv: num(fd, /fame_delta \+= d\[1\] \/ (\d+)/, 3),
    hatredExpDiv: tiers.length ? num(fd, /vexp = vexp \/ (\d+) \+ \d+;/, 1000) : 1000,
    hatredTiers: tiers,
    sameFamilySkip: /kfam == vfam\)[\s\S]{0,120}?return;/.test(fd),
    wizardSkip: /wizardp\(killer\) \|\| wizardp\(victim\)\)[\s\S]{0,80}?return;/.test(fd),
    dayReset: /\(\(t \/ 86400\) != \(last \/ 86400\)\)/.test(fd),
    sundayClear: /每周日：清空五绝记录/.test(fd),
    saturdayClear: /每周六：清空首席弟子记录/.test(fd),
    topAll: /for \(i = 0; i < sizeof\(fam\); i\+\+\)/.test(tp),
    hatredShow: num(ht, /count < (\d+)/, 30),
    hatredWizard: /only wizard can show every family/.test(ht),
    fams,
    friends: {
      file: '/cmds/usr/friend.c',
      limit: num(fr, /nosave int limit = (\d+)/, 15),
      locked: !!lock,
      onlyId: lock ? lock[1] : '',
      lockMsg: lock ? lock[2] : '',
      msgMin: num(fr, /sizeof\(msg\) > (\d+) \|\| sizeof\(msg\) < (\d+)\)/, 60),
      smsCap: num(fr, /query\("sms\/"\+id\)\) >= (\d+)/, 50),
      cmds: ['-list', '-list_a', '-add', '-add -yes|-no|-qx', '-del', '-del -yes', '-sms', '-jilu', '-jilu -all', '-jilu -wd', '-jilu -clear', '-apply', '-yesno'],
    },
    files: { daemon: '/adm/daemons/familyd.c', top: '/cmds/usr/top.c', hatred: '/cmds/usr/hatred.c', friend: '/cmds/usr/friend.c' },
  };
}

// 新闻与公告（newsd.c / cmds/usr/news.c / system.c）
export function newsTable(mudlibDir) {
  const rd = (p) => fs.readFileSync(path.join(mudlibDir, p), 'utf8');
  const num = (src, re, dflt) => { const m = re.exec(src); return m ? Number(m[1]) : dflt; };
  const nd = rd('adm/daemons/newsd.c');
  const nc = rd('cmds/usr/news.c');
  const sy = rd('cmds/usr/system.c');
  const cb = rd('adm/daemons/combatd.c');

  return {
    cap: num(nd, /#define\s+MAX_NEWS_CAPACITY\s+(\d+)/, 1000),
    keepFrom: num(nd, /notes\[MAX_NEWS_CAPACITY \/ (\d+)/, 4),
    heartbeat: num(nd, /set_heart_beat\((\d+)\)/, 300),
    prioInit: num(nd, /family_priority\[fam\] = (\d+)/, 10),
    prioStep: num(nd, /family_priority\[fam\] \+= (\d+)/, 10),
    postWizardOnly: /if \(! wizardp\(me\) \|\| ! interactive\(me\)\)[\s\S]{0,120}?只有巫师才能发布新闻/.test(nd),
    discardOwnOnly: /只有天神才能去掉他人发布的新闻/.test(nd),
    signCount: num(nd, /for \(i = 1; i <= (\d+); i\+\+\)/, 4),
    autoFirst: [10, 20],
    autoNext: [30, 60],
    blockMsg: (/\bblock_msg\/all\b/.exec(nd) || [''])[0],
    saveFile: ((/DATA_DIR\s+"([^"]+)"/.exec(nd) || [, 'newsd'])[1] ? 'data/' + (/DATA_DIR\s+"([^"]+)"/.exec(nd) || [, 'newsd'])[1] : 'data/newsd'),
    cmds: [...nc.matchAll(/sscanf\(arg, "([a-z]+)[^"]*"/g)].map((m) => m[1]).filter((v, i, a) => a.indexOf(v) === i),
    usage: (/@HELP([\s\S]*?)HELP\s*\)/.exec(nc) || [, ''])[1].split('\n').map((x) => x.trim()).filter(Boolean).slice(0, 2),
    sysCmd: /sscanf\(arg, "-ui%s", arg\)/.test(sy),
    sysPrio: /show_update_info/.test(sy),
    pkPerDay: num(cb, /#define\s+DEFAULT_MAX_PK_PERDAY\s+(\d+)/, 3),
    pkPerPerm: num(cb, /#define\s+DEFAULT_MAX_PK_PERMAN\s+(\d+)/, 1),
    pkCfgKeys: ['max pk perday', 'max pk perman'],
    files: { daemon: '/adm/daemons/newsd.c', cmd: '/cmds/usr/news.c', system: '/cmds/usr/system.c', combat: '/adm/daemons/combatd.c' },
  };
}

// 聊天频道（channeld.c / liaotian.c / tune.c / tell.c / reply.c / whisper.c / say.c / emote.c / help/channels）
export function chatTable(mudlibDir) {
  const rd = (p) => fs.readFileSync(path.join(mudlibDir, p), 'utf8');
  const num = (src, re, dflt) => { const m = re.exec(src); return m ? Number(m[1]) : dflt; };
  const cd = rd('adm/daemons/channeld.c');
  const lt = rd('cmds/usr/liaotian.c');
  const tn = rd('cmds/std/tune.c');
  const tl = rd('cmds/std/tell.c');
  const rp = rd('cmds/std/reply.c');
  const ws = rd('cmds/std/whisper.c');
  const sy = rd('cmds/std/say.c');
  const em = rd('adm/daemons/emoted.c');
  const hc = rd('help/channels');

  // 频道表：从 mapping channels = ([ ... ]); 里逐段读
  const chans = [];
  const body = (/mapping channels = \(\[([\s\S]*?)\n\]\);/.exec(cd) || [, ''])[1];
  const segs = body.split(/\n\t"/).slice(0);
  for (const seg of segs) {
    const idm = /^([a-z]+)"\s*:?\s*\(\s*\[/.exec(seg.replace(/^\n/, ''));
    if (!idm) continue;
    const id = idm[1];
    const nameM = /"name"\s*:\s*"([^"]+)"/.exec(seg);
    const onlyM = /"only"\s*:\s*"([^"]+)"/.exec(seg);
    const speakM = /"msg_speak"\s*:\s*[^"]*"([^"]*)"/.exec(seg);
    chans.push({
      id,
      name: nameM ? nameM[1] : id,
      only: onlyM ? onlyM[1] : '',
      intermud: /"intermud"\s*:/.test(seg),
      anonymous: /"anonymous"\s*:/.test(seg),
      listenOnly: /"for_listen"\s*:\s*1/.test(seg),
      emotable: /"msg_emote"\s*:/.test(seg),
      noLog: /"omit_log"\s*:\s*1/.test(seg),
      sample: speakM ? speakM[1].replace(/%s/g, '…') : '',
    });
  }

  const menu = [...lt.matchAll(/"([^"]+):liaotian ([a-z]+)"/g)].map((m) => ({ label: m[1], id: m[2] }));

  return {
    maxLen: num(cd, /strlen\(arg\)\s*>\s*(\d+)\)\s*\n?\s*return notify_fail\("一句话说这么长/, 60),
    cooldown: num(cd, /last_use_channel"\)\s*<\s*(\d+)/, 4),
    rumorJing: num(cd, /add\("jing",\s*-(\d+)\)/, 150),
    rumorJingNeed: num(cd, /query\("jing"\)\s*>\s*(\d+)\)/, 200),
    shoutNeed: num(cd, /query\("neili"\)\s*<\s*(\d+)\)/, 500),
    shoutCost: [num(cd, /random\((\d+)\)\s*\+\s*300/, 200), 300],
    icAge: num(cd, /verb == "ic" && me->query\("age"\)\s*<\s*(\d+)/, 18),
    wizLevel: num(cd, /case "wiz":\s*\n\s*if \(wiz_level\(me\)\s*<\s*(\d+)/, 3),
    archLevel: num(cd, /case "arch":\s*\n\s*if \(wiz_level\(me\)\s*<\s*(\d+)/, 4),
    tellIdleWarn: num(tl, /query_idle\(obj\)\s*>\s*(\d+)/, 120),
    tellBurst: num(tl, /tell_msg_cnt"\)\s*>\s*(\d+)/, 5),
    tellBurstWin: num(tl, /time\(\)\s*-\s*me->query_temp\("tell_time"\)\s*<\s*(\d+)/, 2),
    chans,
    menu,
    tuneAuto: /要打开某个频道只要用该频道说话即可/.test(tn),
    helpDoc: /【交流和聊天频道】/.test(hc) ? '/help/channels' : '',
    noSayRoom: /query\("no_say"\)/.test(sy),
    whisperSameRoom: /present\(dest,\s*env\)/.test(ws),
    jamTalk: /env\/jam_talk/.test(rp),
    emoteSpouse: /couple\/id/.test(em),
    files: {
      daemon: '/adm/daemons/channeld.c', cmd: '/cmds/usr/liaotian.c', tune: '/cmds/std/tune.c',
      tell: '/cmds/std/tell.c', reply: '/cmds/std/reply.c', whisper: '/cmds/std/whisper.c',
      say: '/cmds/std/say.c', emote: '/adm/daemons/emoted.c', help: '/help/channels',
    },
  };
}

// 玩家设置（set.c / unset.c / wimpy.c / alias.c / nick.c / showitem.c / idle.c）
export function settingsTable(mudlibDir) {
  const rd = (p) => fs.readFileSync(path.join(mudlibDir, p), 'utf8');
  const num = (src, re, dflt) => { const m = re.exec(src); return m ? Number(m[1]) : dflt; };
  const st = rd('cmds/usr/set.c');
  const wp = rd('cmds/usr/wimpy.c');
  const al = rd('cmds/usr/alias.c');
  const nk = rd('cmds/usr/nick.c');
  const si = rd('cmds/usr/showitem.c');
  const idl = rd('cmds/usr/idle.c');

  const terms = [];
  const tm = /mapping query_terms\(\) \{ return \(\[([\s\S]*?)\]\); \}/.exec(st);
  if (tm) {
    for (const m of tm[1].matchAll(/"([a-z0-9_]+)"\s*:\s*([A-Z_0-9| ]+?)\s*,?\n/g)) {
      const flags = m[2];
      terms.push({
        name: m[1],
        list: /LIST_TERM/.test(flags),
        str: /STRING_TERM/.test(flags),
        num: /NUMBER_TERM/.test(flags),
        wiz: /WIZ_ONLY/.test(flags),
        requireVal: /STRING_TERM|NUMBER_TERM/.test(flags),
      });
    }
  }

  const domains = {};
  const dm = /mapping query_env_domains\(\) \{ return \(\[([\s\S]*?)\]\); \}/.exec(st);
  if (dm) {
    for (const m of dm[1].matchAll(/"([a-z0-9_]+)"\s*:\s*\(\[([\s\S]*?)\]\)/g)) {
      const vals = {};
      for (const v of m[2].matchAll(/"([a-z_]+)"\s*:\s*(\d+)/g)) vals[v[1]] = Number(v[2]);
      domains[m[1]] = vals;
    }
  }

  // 一次性扫全库，数每个设置被几处读（排除 set.c 自己）
  const used = {};
  const walk = (dir) => {
    let ents = [];
    try { ents = fs.readdirSync(dir, { withFileTypes: true }); } catch (e) { return; }
    for (const e of ents) {
      const fp = path.join(dir, e.name);
      if (e.isDirectory()) { walk(fp); continue; }
      if (!e.name.endsWith('.c')) continue;
      if (/cmds\/usr\/set\.c$/.test(fp)) continue;
      let src = '';
      try { src = fs.readFileSync(fp, 'utf8'); } catch (err) { continue; }
      if (src.indexOf('env/') < 0) continue;
      for (const t of terms) {
        if (src.includes('env/' + t.name)) used[t.name] = (used[t.name] || 0) + 1;
      }
    }
  };
  walk(mudlibDir);
  for (const t of terms) t.uses = used[t.name] || 0;

  return {
    maxVars: num(st, /#define\s+MAX_ENV_VARS\s+(\d+)/, 40),
    maxValLen: num(st, /strlen\(data\)\s*>\s*(\d+)\)/, 256),
    terms,
    domains,
    wimpyMin: 0,
    wimpyMax: num(wp, /wmp\s*<\s*0\s*\|\|\s*wmp\s*>\s*(\d+)/, 80),
    aliasMaxArgs: /\$1,\s*\$2,\s*\$3/.test(al),
    aliasStar: /\$\*/.test(al),
    aliasNoBuiltin: /是一个常用命令，你不能替代它/.test(al),
    nickMax: num(nk, /strlen\(arg\)\s*>\s*(\d+)\)/, 80),
    nickColorMacros: ['$BLK$', '$RED$', '$GRN$', '$YEL$'].filter((k) => nk.includes(k)).length,
    showExp: num(si, /combat_exp"\)\s*<\s*(\d+)\)/, 300000),
    showCd: num(si, /last_use_channel"\)\s*<\s*(\d+)/, 30),
    idleCd: num(idl, /last\/idle"\)\s*<\s*(\d+)/, 10),
    idleSkillMin: num(idl, /lvl\s*<\s*(\d+)\)/, 50),
    idleFarMin: num(idl, /lvl\s*<\s*(\d+)\s*&&\s*environment/, 300),
    idleJing: 10,
    files: { set: '/cmds/usr/set.c', wimpy: '/cmds/usr/wimpy.c', alias: '/cmds/usr/alias.c', nick: '/cmds/usr/nick.c', showitem: '/cmds/usr/showitem.c', idle: '/cmds/usr/idle.c' },
  };
}

// 武功等级与熟练度（feature/skill.c）
export function expTable(mudlibDir) {
  const src = fs.readFileSync(path.join(mudlibDir, 'feature/skill.c'), 'utf8');
  const num = (re, dflt) => { const m = re.exec(src); return m ? Number(m[1]) : dflt; };
  const death = /int skill_death_penalty\(\)([\s\S]*?)\n}/.exec(src);
  const body = death ? death[1] : '';
  return {
    gainMul: num(/amount = (\d+) \+ amount \* (\d+) \/ \(lvl \+ (\d+)\)/, 100),
    gainDiv: num(/amount = \d+ \+ amount \* \d+ \/ \(lvl \+ (\d+)\)/, 100),
    needPow: num(/learned\[skill\] > \(skills\[skill\] \+ 1\) \* \(skills\[skill\] \+ 1\)/, 1) ? 2 : 2,
    gateDiv: num(/lvl \* lvl \* lvl \/ (\d+) > exp/, 10),
    deathMinExp: num(/combat_exp"\)\s*<\s*(\d+)\)\s*return 0;/, 337500),
    deathLossPow: /\(j\*j\+1\)\/5/.test(body) || /\(j \* j \+ 1\) \/ 5/.test(body),
    deathLossDiv: num(/learned\[sk\[i\]\] -= \(j\*j\+1\)\/(\d+);/, 5),
    deathDropAdd: /learned\[sk\[i\]\] \+= \(j\*j\+1\)/.test(body),
    cognize: [['martial-cognize', '武功'], ['culture-cognize', '读书'], ['technic-cognize', '技艺']].filter(([k]) => src.includes(k)),
    cognizeDiv: num(/amount \+= amount \* mlvl \/ (\d+)/, 500),
    expellMinLv: num(/query_skill\(skname\[i\], 1\) >= (\d+)\)\s*set_skill/, 100),
    files: { skill: '/feature/skill.c', improve: 'improve_skill()', gate: 'can_improve_skill()', death: 'skill_death_penalty()' },
  };
}

// 天时：昼夜时段、四季天气表、正午生病（natured.c + adm/etc/nature/*）
export function natureTable(mudlibDir) {
  const rd = (p) => fs.readFileSync(path.join(mudlibDir, p), 'utf8');
  const src = rd('adm/daemons/natured.c');
  const num = (re, dflt) => { const m = re.exec(src); return m ? Number(m[1]) : dflt; };

  // 时段表：每 6 行一条（hour / time_msg / desc_msg / event_fun / outcolor）
  const phases = (file) => {
    const rows = [];
    let cur = {};
    for (const raw of rd('adm/etc/nature/' + file).split('\n')) {
      const line = raw.trim();
      if (!line || line.startsWith('#')) continue;
      if (!/^\d+$/.test(line)) {
        if (/^(hour:|length:|\d+$|%d:|-+$)/.test(line) || /^[a-z_]+:[a-z_:]+$/.test(line) || /^%/.test(line)) continue;
      }
      if (/^\d+$/.test(line)) { if (cur.hour !== undefined) rows.push(cur); cur = { hour: Number(line) }; }
      else if (line === 'event_midnight' || line === 'event_dawn' || line === 'event_sunrise' || line === 'event_morning' ||
               line === 'event_noon' || line === 'event_afternoon' || line === 'event_evening' || line === 'event_night') cur.fn = line;
      else if (/^\$[A-Z]+\$$/.test(line)) cur.color = line;
      else if (cur.hour !== undefined) { if (!cur.msg) cur.msg = line; else if (!cur.desc) cur.desc = line; }
    }
    if (cur.hour !== undefined) rows.push(cur);
    return rows.filter((r) => r.fn).sort((a, b) => a.hour - b.hour);
  };

  const seasons = [
    ['春', ['spring_rain', 'spring_sun', 'spring_wind']],
    ['夏', ['summer_rain', 'summer_sun', 'summer_wind']],
    ['秋', ['autumn_rain', 'autumn_sun', 'autumn_wind']],
    ['冬', ['winter_rain', 'winter_sun', 'winter_wind']],
  ];
  const weather = [];
  for (const [season, files] of seasons) {
    for (const f of files) {
      const ph = phases(f);
      weather.push({
        season, file: f, name: f.split('_')[1],
        noon: (ph.find((p) => p.fn === 'event_noon') || {}).desc || '',
        desc: (ph.find((p) => p.fn === 'event_morning') || {}).desc || (ph[0] || {}).desc || '',
      });
    }
  }

  const ill = [];
  const lit = (expr) => { const ls = [...String(expr).matchAll(/"([^"\\]{2,})"/g)].map((x) => x[1]).filter((x) => !/^\\n$/.test(x)); return ls.length ? ls[0] : ''; };
  for (const m of src.matchAll(/case (\d+): case (\d+): case (\d+):\s*\n\s*ill = "([a-z_]+)";\s*\n\s*msg = ([^;]*);\s*\n\s*ic\s*=\s*(\d+);/g)) {
    ill.push({ months: [Number(m[1]), Number(m[2]), Number(m[3])], id: m[4], msg: lit(m[5]), ic: Number(m[6]) });
  }
  if (/ill = "ill_fashao"/.test(src) && !ill.some((x) => x.id === 'ill_fashao')) {
    ill.push({ months: [0], id: 'ill_fashao', msg: '你偶感风寒，竟而发起烧来。', ic: 0, extra: true });
  }

  return {
    epoch: num(/#define\s+GAME_TIME\(t\)\s+\(t - (\d+)\)/, 971000000),
    dateScale: num(/#define\s+DATE_SCALE\s+(\d+)/, 365),
    dayBase: num(/localtime\(\(t % (\d+)\)/, 86400),
    hours: phases('day_phase').map((p) => p.hour),
    phases: phases('day_phase'),
    weather,
    seasonTitles: ['321', '622', '923', '1222'].map((code) => {
      const b = new RegExp('case\\s+' + code + ':([\\s\\S]{0,700}?)break;').exec(src);
      if (!b) return null;
      const ls = [...b[1].matchAll(/"([^"\\]{4,})"/g)].map((x) => x[1]);
      return ls.length ? ls.join('') : null;
    }).filter(Boolean),
    noon: {
      chance: num(/if \(random\((\d+)\)\) return;/, 4),
      feverChance: num(/if \(random\((\d+)\) == 0\)/, 4),
      need: num(/if \(con \+ ic < (\d+) \)/, 25),
      ill: ill.filter((x) => !x.extra),
      fever: ill.find((x) => x.extra) || null,
      warm: /apply\/warm/.test(src),
    },
    files: { daemon: '/adm/daemons/natured.c', table: '/adm/etc/nature/day_phase', weatherDir: '/adm/etc/nature/' },
  };
}

// 节日礼包（adm/daemons/giftd.c）
export function giftTable(mudlibDir) {
  const raw = fs.readFileSync(path.join(mudlibDir, 'adm/daemons/giftd.c'), 'utf8');
  const src = raw.replace(/\/\*[\s\S]*?\*\//g, '');
  const gifts = [];
  for (const m of src.matchAll(/"name"\s*:\s*"([^"]+)"\s*,\s*\n\s*"month"\s*:\s*(\d+)\s*,\s*\n\s*"daymin"\s*:\s*(\d+)\s*,\s*\n\s*"daymax"\s*:\s*(\d+)[\s\S]{0,400}?"items"\s*:\s*\(\{([^}]*)\}\)/g)) {
    gifts.push({
      name: m[1], month: Number(m[2]), dayMin: Number(m[3]), dayMax: Number(m[4]),
      items: [...m[5].matchAll(/"([^"]+)"/g)].map((x) => x[1]),
    });
  }
  const online = /mapping chunjie_online\s*=\s*\(\[([\s\S]*?)\]\);/.exec(src);
  const o = online ? online[1] : '';
  const on = (k, d) => { const m = new RegExp('"' + k + '"\\s*:\\s*(\\d+)').exec(o); return m ? Number(m[1]) : d; };
  const itemsExist = [];
  for (const g of gifts) for (const it of g.items) {
    const rel = it.replace(/^\//, '');
    let has = false;
    try { has = fs.existsSync(path.join(mudlibDir, rel + '.c')); } catch (e) { has = false; }
    itemsExist.push({ gift: g.name, id: it, exists: has });
  }
  return {
    gifts,
    online: {
      month: on('month', 2), dayMin: on('daymin', 4), dayMax: on('daymax', 10),
      hourMin: on('hmin', 18), hourMax: on('hmax', 22), yuanbao: on('yuanbao', 200),
      need: ['force', 'dodge', 'parry'], needLv: 200, wizardSkip: true,
    },
    heartbeat: Number((/set_heart_beat\((\d+)\)/.exec(src) || [, 20])[1]),
    oncePerDay: /holiday\/"\+gift_data\[i\]\["name"\]\+"\/day/.test(raw) || /"holiday\/"\+/.test(raw),
    itemsExist,
    files: { daemon: '/adm/daemons/giftd.c' },
  };
}

// 偷窃：cmds/std/steal.c + kungfu/skill/stealing.c + 空空儿 + user.c 的 thief 衰减
export function stealTable(mudlibDir) {
  const read = (rel) => { try { return fs.readFileSync(path.join(mudlibDir, rel), 'utf8'); } catch { return ''; } };
  const st = read('cmds/std/steal.c');
  const us = read('clone/user/user.c');
  const num = (src, re, dv) => { const m = re.exec(src); return m ? Number(m[1]) : dv; };
  const sp = /stealing"\)\s*\*\s*(\d+)\s*-\s*\(int\)me->query\("thief"\)\s*\*\s*(\d+)/.exec(st);
  const spG = /丐帮"\)\)\s*\n\s*sp\s*=\s*\(int\)me->query_skill\("stealing"\)\s*\*\s*(\d+)/.exec(st);
  const dp = /victim->query\("jing"\)\s*\*\s*(\d+)\s*\+\s*\(int\)ob->query\("weight"\)\s*\/\s*(\d+)/.exec(st);
  return {
    cmd: 'steal <物> from <人>',
    delay: num(st, /call_out.*compelete_steal.*?,\s*(\d+)\)/, 3),
    minJing: num(st, /query\("jing"\)\s*<\s*(\d+)/, 80),
    maxCarry: num(read('include/config.h'), /#define\s+MAX_ITEM_CARRIED\s+(\d+)/, 20),
    spSkill: sp ? Number(sp[1]) : 5,
    spThief: sp ? Number(sp[2]) : 20,
    spGai: spG ? Number(spG[1]) : 10,
    dpJing: dp ? Number(dp[1]) : 2,
    dpWeight: dp ? Number(dp[2]) : 25,
    dpFight: num(st, /is_fighting\(\)\)\s*dp\s*\*=\s*(\d+)/, 10),
    dpEquip: num(st, /query\("equipped"\)\)\s*dp\s*\*=\s*(\d+)/, 20),
    getJing: num(st, /receive_damage\("jing",\s*(\d+)\)/, 10),
    getExp: num(st, /add\("combat_exp",\s*(\d+)\)/, 1),
    failJing: num(st, /receive_damage\("jing",\s*(\d+)\s*\+\s*random/, 15),
    failJingRand: num(st, /receive_damage\("jing",\s*\d+\s*\+\s*random\((\d+)\)/, 10),
    failBusy: num(st, /start_busy\((\d+)\)/, 3),
    thiefDecay: /if \(\(int\)query\("thief"\) > 0\)\s*\n\s*add\("thief", -1\)/.test(us),
    thiefRank: /query\("thief"\)\s*>\s*(\d+)/.exec(read('adm/daemons/rankd.c')) ? Number(/query\("thief"\)\s*>\s*(\d+)/.exec(read('adm/daemons/rankd.c'))[1]) : 10,
    teacher: '丐帮 空空儿',
    teacherSkill: num(read('kungfu/class/gaibang/kongkong.c'), /set_skill\("stealing",\s*(\d+)\)/, 190),
    files: ['/cmds/std/steal.c', '/kungfu/skill/stealing.c', '/kungfu/class/gaibang/kongkong.c'],
  };
}

// ---------- 任督二脉 / 元婴出世（两段闭关） ----------
export function breakupTable(mudlibDir) {
  const M = (f) => {
    const fp = path.join(mudlibDir, f);
    return fs.existsSync(fp) ? fs.readFileSync(fp, 'utf8') : '';
  };
  const num = (src, re, dflt) => {
    const m = re.exec(src);
    return m ? Number(m[1]) : dflt;
  };
  const bu = M('cmds/skill/breakup.c');
  const ao = M('cmds/skill/animaout.c');
  const user = M('clone/user/user.c');
  const human = M('adm/daemons/race/human.c');
  const heal = M('kungfu/skill/force/heal.c');
  const recover = M('kungfu/skill/force/recover.c');
  const regen = M('kungfu/skill/force/regenerate.c');
  const inspire = M('kungfu/skill/force/inspire.c');
  const poison = M('inherit/condition/poison.c');
  const tx = M('kungfu/skill/taixuan-gong/exert/powerup.c');
  const score = M('cmds/usr/score.c');

  const stage = (src, gainRe) => ({
    potential: num(src, /query\("potential"\)\s*-\s*me->query\("learned_points"\)\s*<\s*(\d+)/, 0),
    qiPct: num(src, /query\("qi"\)\s*\*\s*100\s*\/\s*me->query\("max_qi"\)\s*<\s*(\d+)/, 0),
    jingPct: num(src, /query\("jing"\)\s*\*\s*100\s*\/\s*me->query\("max_jing"\)\s*<\s*(\d+)/, 0),
    neili: num(src, /query\("max_neili"\)\s*<\s*(\d+)/, 0),
    neiliPct: num(src, /query\("neili"\)\s*\*\s*100\s*\/\s*me->query\("max_neili"\)\s*<\s*(\d+)/, 0),
    jingli: num(src, /query\("max_jingli"\)\s*<\s*(\d+)/, 0),
    jingliPct: num(src, /query\("jingli"\)\s*\*\s*100\s*\/\s*me->query\("max_jingli"\)\s*<\s*(\d+)/, 0),
    force: num(src, /query_skill\("force"\)\s*<\s*(\d+)/, 0),
    tickDen: num(src, /if\s*\(\s*random\(\s*(\d+)\s*\)\s*\)\s*\n\s*return 1;/, 10),
    roll: num(src, /random\(\s*(\d+)\s*\)\s*<\s*me->query\("con"\)/, 40000),
    gain: num(src, gainRe, 0),
  });

  return {
    cmd: 'breakup',
    cmd2: 'animaout',
    ctGain: 10,
    breakup: stage(bu, /improve_skill\("force",\s*(\d+)\)/),
    animaout: stage(ao, /improve_jingli\((\d+)\)/),
    effects: {
      neiliPct: num(user, /if\s*\(query\("breakup"\)\)\s*\n\s*neili_limit\s*\+=\s*neili_limit\s*\*\s*(\d+)\s*\/\s*100;/, 30),
      jingliPct: num(user, /if\s*\(query\("animaout"\)\)\s*\n\s*limit\s*\+=\s*limit\s*\*\s*(\d+)\s*\/\s*100;/, 30),
      jingMultiplier: 2,
      healMult: num(heal, /if\s*\(me->query\("breakup"\)\)\s*\n\s*recover_points\s*\*=\s*(\d+);/, 3),
      recoverCost: num(recover, /if\s*\(me->query\("breakup"\)\)\s*\n\s*n\s*=\s*n\s*\*\s*(\d+)\s*\/\s*10;/, 8),
      regenCost: num(regen, /if\s*\(me->query\("breakup"\)\)\s*\n\s*neili_cost\s*=\s*neili_cost\s*\*\s*(\d+)\s*\/\s*10;/, 7),
      dispelPct: num(poison, /if\s*\(ob->query\("breakup"\)\)\s*\n\s*power\s*\+=\s*power\s*\*\s*(\d+)\s*\/\s*100;/, 30),
      inspireForce: num(inspire, /query_skill\(force,\s*1\)\s*<\s*(\d+)\)\s*\n\s*return notify_fail\("你的/, 200),
      txAttack: num(tx, /\}\s*else\s*\{\s*\n\s*me->add_temp\("apply\/attack",\s*skill\s*\/\s*(\d+)\)/, 6),
      txAttackUp: num(tx, /me->query\("breakup"\)\)\s*\n\s*\{\s*\n\s*me->add_temp\("apply\/attack",\s*skill\s*\/\s*(\d+)\)/, 3),
    },
    nightRoom: { needSleepRoom: /query\("sleep_room"\)/.test(bu), safeRoom: /no_fight|owner_special/.test(bu) },
    scoreMarks: /任督二脉/.test(score) && /元婴出世/.test(score),
    quitKick: /user_quit/.test(bu),
    files: ['/cmds/skill/breakup.c', '/cmds/skill/animaout.c', '/clone/user/user.c', '/adm/daemons/race/human.c', '/kungfu/skill/force/heal.c', '/kungfu/skill/force/recover.c', '/kungfu/skill/force/regenerate.c', '/kungfu/skill/force/inspire.c', '/inherit/condition/poison.c', '/kungfu/skill/taixuan-gong/exert/powerup.c'],
  };
}

// ---------- 推演：实战体会 → 武学修养 ----------
export function deriveTable(mudlibDir) {
  const M = (f) => {
    const fp = path.join(mudlibDir, f);
    return fs.existsSync(fp) ? fs.readFileSync(fp, 'utf8') : '';
  };
  const num = (src, re, dflt) => {
    const m = re.exec(src);
    return m ? Number(m[1]) : dflt;
  };
  const dv = M('cmds/skill/derive.c');
  const user = M('clone/user/user.c');
  const logind = M('adm/daemons/logind.c');
  const block = M('d/death/block.c');

  // 体会上限分档：score → 可再吸收多少
  const lim = /int query_experience_limit\(\)([\s\S]*?)return \(int\)query\("learned_experience"\)/.exec(user);
  const limBody = lim ? lim[1] : '';
  const tiers = [];
  const t1 = /if \(p < (\d+)\)\s*\n\s*p = p \/ (\d+);/.exec(limBody);
  if (t1) tiers.push({ below: Number(t1[1]), div: Number(t1[2]), add: 0 });
  const t2 = /if \(p < (\d+)\)\s*\n\s*p = p \/ (\d+) \+ (\d+);/.exec(limBody);
  if (t2) tiers.push({ below: Number(t2[1]), div: Number(t2[2]), add: Number(t2[3]) });
  const t3 = /if \(p < (\d+)\)\s*\n\s*p = \(p - (\d+)\) \/ (\d+) \+ (\d+);/.exec(limBody);
  if (t3) tiers.push({ below: Number(t3[1]), min: Number(t3[2]), div: Number(t3[3]), add: Number(t3[4]) });
  const t4 = /else\s*\n\s*p = \(p - (\d+)\) \/ (\d+) \+ (\d+);/.exec(limBody);
  if (t4) tiers.push({ below: 0, min: Number(t4[1]), div: Number(t4[2]), add: Number(t4[3]), last: true });

  return {
    cmd: 'derive',
    usage: 'derive [<点数>] [<技能>]',
    gates: {
      combatExp: num(dv, /query\("combat_exp"\)\s*<\s*(\d+)\)/, 100000),
      expMargin: num(dv, /query\("experience"\)\s*<\s*me->query\("learned_experience"\)\s*\+\s*(\d+)/, 100),
      qiPct: num(dv, /query\("qi"\)\s*<\s*me->query\("max_qi"\)\s*\*\s*(\d+)\s*\/\s*10/, 7) * 10,
      jingPct: num(dv, /query\("jing"\)\s*\*\s*100\s*\/\s*\(int\)me->query\("max_jing"\)\s*<\s*(\d+)/, 70),
      pointMin: num(dv, /if \(point < (\d+)\)/, 100),
    },
    formula: {
      costDiv: num(dv, /cost = me->query_skill\(skl_id, 1\) \/ (\d+) \+/, 2),
      costBase: num(dv, /cost = me->query_skill\(skl_id, 1\) \/ \d+ \+ (\d+)/, 100),
      improveBase: num(dv, /improve = cost \* \(1 \+ random\((\d+) \+/, 10),
      improveDiv: num(dv, /improve = cost \* \(1 \+ random\(\d+ \+ me->query_skill\(skl_id, 1\) \/ (\d+)\)\)/, 8),
      combatExp: num(dv, /add\("combat_exp", (\d+) \+ random/, 1),
      combatExpRand: num(dv, /add\("combat_exp", \d+ \+ random\((\d+)\)\)/, 2),
      potentialChance: /if \(random\(2\)\)/.test(dv) ? 2 : 1,
      hatredDecay: /total_hatred/.test(dv),
    },
    skills: { default: 'martial-cognize', sword: 'sword-cognize' },
    limit: {
      tiers,
      cap: num(user, /if \(p > (\d+)\)\s*\n\s*p = \d+;/, 8000),
      zongshi: num(user, /if \(ultrap\(this_object\(\)\)\)\s*\n\s*p = (\d+);/, 10000),
      base: (limBody.match(/\bp = query\("score"\);/) || [])[0] ? 'score' : 'score',
    },
    jail: {
      beyond: num(logind, /query\("experience"\)-user->query\("learned_experience"\)\)>(\d+)/, 660000),
      vipBelow: num(logind, /query\("zjvip\/all_pay"\)<(\d+)/, 31500),
      room: '/d/death/block',
      appeal: '/d/death/shenxun',
      blocked: (/discmds",\(\{([^}]*)\}\)/.exec(block) || [, ''])[1].split(',').map((x) => x.replace(/"/g, '').trim()).filter(Boolean),
    },
    files: ['/cmds/skill/derive.c', '/clone/user/user.c', '/adm/daemons/logind.c', '/d/death/block.c', '/d/death/shenxun.c'],
  };
}

// ---------- 乞讨（丐帮专属） ----------
export function begTable(mudlibDir) {
  const read = (rel) => { try { return fs.readFileSync(path.join(mudlibDir, rel), 'utf8'); } catch { return ''; } };
  const num = (src, re, dv) => { const m = re.exec(src); return m ? Number(m[1]) : dv; };
  const bg = read('cmds/std/gbeg.c');
  const money = ['coin', 'silver', 'gold', 'cash', 'thousand-gold'].map((k) => {
    const src = read('clone/money/' + k + '.c');
    return { id: k, unit: (/set\("unit",\s*"([^"]+)"/.exec(src) || [, ''])[1], value: num(src, /set\("base_value",\s*(\d+)/, 0) };
  });
  return {
    cmd: 'beg <人>',
    family: '丐帮',
    delay: num(bg, /call_out\(\s*"compelete_beg",\s*(\d+)/, 3),
    spCube: /sp\s*=\s*sp\s*\*\s*sp\s*\*\s*sp\s*\/\s*\d+/.test(bg),
    spDiv: num(bg, /sp\s*=\s*sp\s*\*\s*sp\s*\*\s*sp\s*\/\s*(\d+)/, 10),
    spMin: num(bg, /if\s*\(sp\s*<\s*(\d+)\)/, 1),
    dpJing: /dp\s*=\s*\(int\)victim->query\("jing"\)/.test(bg),
    dpValueDiv: num(bg, /ob->value\(\)\s*\/\s*(\d+)/, 5),
    getDiv: num(bg, /bcount\s*=\s*amount\s*\/\s*(\d+)/, 5),
    improveByInt: /improve_skill\("begging",\s*random\(me->query\("int"\)\)\)/.test(bg),
    potential: num(bg, /add\("potential",\s*(\d+)\)/, 1),
    combatExp: num(bg, /add\("combat_exp",\s*(\d+)\)/, 1),
    busyWin: [num(bg, /start_busy\((\d+)\s*\+\s*random\(\d+\)\)/, 3), num(bg, /start_busy\(\d+\s*\+\s*random\((\d+)\)\)/, 4)],
    busyFail: num(bg, /start_busy\((\d+)\)/, 3),
    angerDiv: num(bg, /random\(sp\)\s*>\s*dp\s*\/\s*(\d+)/, 2),
    money,
    teacher: '丐帮 空空儿',
    teacherSkill: num(read('kungfu/class/gaibang/kongkong.c'), /set_skill\("begging",\s*(\d+)\)/, 150),
    files: ['/cmds/std/gbeg.c', '/kungfu/skill/begging.c', '/kungfu/class/gaibang/kongkong.c'],
  };
}

// ---------- 毒药与涂毒 ----------
export function poisonTable(mudlibDir) {
  const read = (rel) => { try { return fs.readFileSync(path.join(mudlibDir, rel), 'utf8'); } catch { return ''; } };
  const num = (src, re, dv) => { const m = re.exec(src); return m ? Number(m[1]) : dv; };
  const db = read('cmds/std/daub.c');
  const cb = read('adm/daemons/combatd.c');
  const pc = read('inherit/condition/poison.c');
  const dp = read('kungfu/skill/force/dispel.c');
  const items = [
    ['蛇毒', 'clone/misc/shedu.c'],
    ['毒丸', 'clone/misc/duwan.c'],
    ['三笑逍遥散', 'd/xingxiu/obj/sanxiaosan.c'],
  ].map(([label, rel]) => {
    const src = read(rel);
    const lv = num(src, /"level"\s*:\s*(\d+)/, 0);
    return {
      label, file: '/' + rel, level: lv,
      duration: num(src, /"duration"\s*:\s*(\d+)/, 0),
      maker: (/set\("poison"[\s\S]*?"id"\s*:\s*"([^"]+)"/.exec(src) || [, ''])[1],
      canDaub: /set\("can_daub",\s*1\)/.test(src),
      canPour: /set\("can_pour",\s*1\)/.test(src),
      canDrug: /set\("can_drug",\s*1\)/.test(src),
    };
  });
  const bodyHit = /if\s*\(ob == me\)\s*ap\["level"\]\s*=\s*p\["level"\]\s*\*\s*(\d+)\s*\/\s*(\d+)\s*\+\s*(\d+)/.exec(cb);
  const weaponHit = /else\s*ap\["level"\]\s*=\s*p\["level"\]\s*\*\s*(\d+)\s*\/\s*(\d+)\s*\+\s*(\d+)/.exec(cb);
  const armorHit = /void hit_poison[\s\S]{0,900}?ap\["level"\]\s*=\s*p\["level"\]\s*\*\s*(\d+)\s*\/\s*(\d+)\s*\+\s*(\d+)/.exec(cb);
  const rate = (m, mul) => ({ mul: m ? Number(m[1]) : mul, div: m ? Number(m[2]) : 10, add: m ? Number(m[3]) : 1 });
  const beat = read('inherit/char/char.c');
  const interval = /next_beat = t \+ (\d+) \+ random\((\d+)\)/.exec(beat);
  return {
    cmds: ['daub <毒> on <武器|防具|hand>', 'daub <武器|防具|hand> with <毒>', 'daub with <毒>'],
    perUse: /add_amount\(-1\)/.test(db),
    requireNotBusy: /is_busy\(\)\)\s*\n?\s*return notify_fail\("先忙完/.test(db) || /先忙完了你的事情/.test(db),
    requireNotFighting: /正在打架，没时间/.test(db),
    selfCheck: {
      effectiveForce: /lvl\s*=\s*me->query_skill\("force"\)\s*\+/.test(db),
      poisonAttribute: /me->query\("poison",\s*1\)\s*\//.test(db),
      poisonDiv: num(db, /me->query\("poison",\s*1\)\s*\/\s*(\d+)/, 2),
      forceMin: num(db, /lvl\s*<\s*(\d+)\s*\|\|/, 100),
    },
    mixMaxLevel: /p\["level"\] = p\[1?\]?\["level"\]/.test(pc) || /if \(p\["level"\] < p2\["level"\]\)/.test(pc),
    mixNameMin: num(pc, /if \(p\["level"\] >= (\d+)\)\s*\n?\s*p\["name"\] = "剧毒"/, 100),
    hit: {
      body: rate(bodyHit, 9), weapon: rate(weaponHit, 8), armor: rate(armorHit, 7),
      remainCostPerHit: 'level',
    },
    tick: {
      woundHalf: /jw = jd \/ 2/.test(pc), selfImmune: /immune\/poison"\) == -1/.test(pc),
      interval: interval ? [Number(interval[1]), Number(interval[1]) + Number(interval[2]) - 1] : [9, 11],
      forceDecay: /cnd\["remain"\]\s*-=\s*kkk/.test(pc),
      minimumForce: num(pc, /if\(kkk<(\d+)\) kkk = \d+/, 1),
    },
    dispel: {
      neiliGate: num(dp, /query\("neili"\)\s*<\s*(\d+)/, 300),
      selfCost: num(dp, /if \(me == target\)[\s\S]{0,400}?add\("neili",\s*-(\d+)\)/, 100),
      otherCost: num(dp, /\} else[\s\S]{0,400}?add\("neili",\s*-(\d+)\)/, 250),
      needAdd: num(pc, /need_lvl = cnd\["level"\] \+ (\d+)/, 10),
      breakupMul: num(pc, /breakup"\)\)\s*\n?\s*need_lvl = need_lvl \* (\d+) \/ (\d+)/, 7),
      selfMade: num(pc, /cnd\["id"\] == me->query\("id"\)\)\s*\n?\s*need_lvl = (\d+)/, 50),
      handlerNeili: num(pc, /me->query\("neili"\) < (\d+)/, 200),
      powerAddsDispelAgain: /power = my_lvl \+ me->query_skill\("dispel-poison", 1\)/.test(pc),
      powerBonus: [num(pc, /power \+= power \* (\d+) \/ \d+/, 3), num(pc, /power \+= power \* \d+ \/ (\d+)/, 10)],
      selfMultiplier: num(pc, /cost_neili = cnd\["remain"\] \* (\d+) \*/, 2),
      otherMultiplier: num(pc, /cost_neili = cnd\["remain"\] \* (4) \* \(cnd\["level"\] \+ 1\)\s*\/\s*power/, 4),
    },
    levels: (() => {
      const d = (lv) => { if (lv >= 64) return 24 + Math.floor((lv - 64) / 8); if (lv >= 32) return 16 + Math.floor((lv - 32) / 4); return Math.floor(lv / 2); };
      return [50, 100, 150, 200, 250, 300].map((lv) => ({ lv, jing: Math.max(10, d(lv)) }));
    })(),
    items,
    files: ['/cmds/std/daub.c', '/adm/daemons/combatd.c', '/inherit/condition/poison.c', '/kungfu/skill/force/dispel.c', '/inherit/char/char.c', '/cmds/std/get.c', '/cmds/std/wear.c', '/feature/skill.c'],
  };
}

// ---------- 组合拳术：prepare / bei ----------
// prepare（别名 bei）能把两门空手功夫同时准备着。能不能配成一对，
// 由第一门功夫自己的 valid_combine() 说了算；这条命令只查一个方向。
export function combineTable(mudlibDir) {
  const read = (rel) => { try { return fs.readFileSync(path.join(mudlibDir, rel), 'utf8'); } catch { return ''; } };
  const src = read('cmds/skill/prepare.c');
  const types = [['finger', '指法'], ['hand', '手法'], ['cuff', '拳法'], ['claw', '爪法'], ['strike', '掌法'], ['unarmed', '拳脚']];
  let files = [];
  try {
    files = fs.readdirSync(path.join(mudlibDir, 'kungfu/skill')).filter((x) => x.endsWith('.c')).map((x) => x.slice(0, -2));
  } catch (e) { files = []; }
  const edges = {};
  for (const id of files) {
    const s = read('kungfu/skill/' + id + '.c');
    const m = s.match(/int\s+valid_combine\s*\(string\s+combo\)\s*\{([^}]*)\}/);
    if (!m) continue;
    const targets = [...m[1].matchAll(/"([a-z0-9_-]+)"/g)].map((x) => x[1]);
    if (targets.length) edges[id] = targets;
  }
  const num = (re, dv) => { const m = re.exec(src); return m ? Number(m[1]) : dv; };
  const ddx = /random\(me->query_dex\(\)\)\s*>=\s*(\d+)/.exec(read('adm/daemons/combatd.c'));
  return {
    types,
    maxPrepared: num(/sizeof\(pmap\)\s*>=\s*(\d+)/, 2),
    edges,
    onlyFirstChecked: /SKILL_D\(arg1\)->valid_combine\(arg2\)/.test(src),
    showsMapped: /query_skill_mapped\(arg1\)/.test(src),
    doubleAttackDex: ddx ? Number(ddx[1]) : 8,
    files: ['/cmds/skill/prepare.c', '/adm/daemons/combatd.c', '/feature/attack.c', '/feature/skill.c'],
  };
}
