// 从师父的源码里抽出拜师条件（静态解析，只认常见写法，认不出的保留师父拒绝时说的话）。
import fs from 'node:fs';
import path from 'node:path';

// 找到 name(...) { ... } 的函数体
function funcBody(src, name) {
  const re = new RegExp('\\b(?:void|int|mixed|varargs\\s+\\w+)\\s+' + name + '\\s*\\(\\s*object\\s+(\\w+)[^)]*\\)\\s*\\{', 'g');
  const m = re.exec(src);
  if (!m) return null;
  let i = m.index + m[0].length, depth = 1;
  for (; i < src.length && depth; i++) {
    const c = src[i];
    if (c === '"') { for (i++; i < src.length && src[i] !== '"'; i++) if (src[i] === '\\') i++; }
    else if (c === '/' && src[i + 1] === '/') { while (i < src.length && src[i] !== '\n') i++; }
    else if (c === '/' && src[i + 1] === '*') { i = src.indexOf('*/', i + 2); if (i < 0) break; i++; }
    else if (c === '{') depth++;
    else if (c === '}') depth--;
  }
  return { ob: m[1], body: src.slice(m.index + m[0].length, i - 1) };
}

function stripComments(src) {
  return src.replace(/\/\/[^\n]*/g, '').replace(/\/\*[\s\S]*?\*\//g, '');
}

// 每个 if ( ... ) 的条件和它紧跟的语句／块（用于看 return 1 / 0 / -1）
function ifBlocks(body) {
  const out = [];
  const re = /\bif\s*\(/g;
  let m;
  while ((m = re.exec(body))) {
    let i = re.lastIndex, depth = 1;
    for (; i < body.length && depth; i++) {
      if (body[i] === '"') { for (i++; i < body.length && body[i] !== '"'; i++) if (body[i] === '\\') i++; }
      else if (body[i] === '(') depth++;
      else if (body[i] === ')') depth--;
    }
    const cond = body.slice(re.lastIndex, i - 1);
    let j = i;
    while (j < body.length && /\s/.test(body[j])) j++;
    let block = '';
    if (body[j] === '{') {
      let d = 1, k = j + 1;
      for (; k < body.length && d; k++) {
        const c = body[k];
        if (c === '"') { for (k++; k < body.length && body[k] !== '"'; k++) if (body[k] === '\\') k++; }
        else if (c === '{') d++;
        else if (c === '}') d--;
      }
      block = body.slice(j + 1, k - 1);
    } else {
      const semi = body.indexOf(';', j);
      block = semi < 0 ? body.slice(j) : body.slice(j, semi + 1);
    }
    out.push({ cond, block });
  }
  return out;
}

// 取 if ( ... ) 的条件和它后面紧跟的那句话
function ifs(body) {
  const out = [];
  const re = /\bif\s*\(/g;
  let m;
  while ((m = re.exec(body))) {
    let i = re.lastIndex, depth = 1;
    for (; i < body.length && depth; i++) {
      if (body[i] === '"') { for (i++; i < body.length && body[i] !== '"'; i++) if (body[i] === '\\') i++; }
      else if (body[i] === '(') depth++;
      else if (body[i] === ')') depth--;
    }
    const cond = body.slice(re.lastIndex, i - 1);
    const rest = body.slice(i, i + 600);
    const stmt = /^\s*\{?\s*([^;]*)/.exec(rest)[1];
    let msg = '';
    if (/command\s*\(|message_vision|tell_object|write\s*\(/.test(stmt))
      msg = (stmt.match(/"((?:[^"\\]|\\.)*)"/g) || []).map((x) => x.slice(1, -1)).join('…').replace(/^(?:say|tell \w+)\s*/, '');
    out.push({ cond, msg: msg.replace(/\\n/g, '').replace(/…?\s*\+[^…]*\+\s*…?/g, '…').replace(/\$N|\$n/g, '你').replace(/HIY|NOR|HIR|HIG|HIC|HIW|CYN|YEL|RED|GRN/g, '').trim() });
  }
  return out;
}

const ATTR = { query_int: '悟性', query_str: '膂力', query_con: '根骨', query_dex: '身法', query_per: '容貌', query_kar: '福缘' };
const PROP = {
  combat_exp: '经验', shen: '神', max_neili: '内力上限', max_jingli: '精力上限', age: '年龄', per: '容貌',
  int: '先天悟性', str: '先天膂力', con: '先天根骨', dex: '先天身法', kar: '福缘', score: '江湖阅历', weiwang: '江湖威望',
};
const CLASS = { bonze: '和尚', taoist: '道士', beggar: '乞丐', dancer: '舞者', eunach: '太监', scholar: '书生', lama: '喇嘛', fighter: '武士', swordsman: '剑客', huanxi: '欢喜佛', officer: '官员', alchemist: '炼丹', yaoshi: '药师' };
const NEG = { '<': '≥', '<=': '>', '>': '≤', '>=': '<', '==': '不是', '!=': '是' };

// 一个比较式 → 要求文字；认不出返回 null
function atom(a, ob, skName) {
  a = a.trim().replace(/^\((.*)\)$/s, '$1').replace(/\(\s*(?:int|string)\s*\)\s*/g, '').trim();
  let m;
  const O = ob.replace(/\W/g, '');
  const num = '(-?\\d+)';
  const op = '(<=|>=|<|>|==|!=)';
  if ((m = new RegExp('^' + O + '->query_skill\\(\\s*"([\\w-]+)"\\s*,\\s*1\\s*\\)\\s*' + op + '\\s*' + num + '$').exec(a)))
    return { k: 'skill', s: m[1], t: skName(m[1]) + '（基本等级）' + NEG[m[2]] + ' ' + m[3], c: ['b:' + m[1], m[2], +m[3]] };
  if ((m = new RegExp('^' + O + '->query_skill\\(\\s*"([\\w-]+)"\\s*\\)\\s*' + op + '\\s*' + num + '$').exec(a)))
    return { k: 'skill', s: m[1], t: skName(m[1]) + '（有效等级）' + NEG[m[2]] + ' ' + m[3], c: ['e:' + m[1], m[2], +m[3]] };
  if ((m = new RegExp('^' + O + '->(query_\\w+)\\(\\s*\\)\\s*' + op + '\\s*' + num + '$').exec(a)) && ATTR[m[1]])
    return { k: 'attr', t: ATTR[m[1]] + ' ' + NEG[m[2]] + ' ' + m[3], c: ['a:' + m[1].slice(6), m[2], +m[3]] };
  if ((m = new RegExp('^' + O + '->query\\(\\s*"(\\w+)"\\s*\\)\\s*' + op + '\\s*' + num + '$').exec(a)) && PROP[m[1]]) {
    const c = ['p:' + m[1], m[2], +m[3]];
    if (m[1] === 'shen') {
      const n = +m[3];
      if ((m[2] === '<' || m[2] === '<=') && n >= 0) return { k: 'shen', t: '正气 ≥ ' + n, c };
      if ((m[2] === '>' || m[2] === '>=') && n <= 0) return { k: 'shen', t: '邪气 ≥ ' + -n, c };
      if ((m[2] === '<' || m[2] === '<=')) return { k: 'shen', t: '邪气 ≤ ' + -n, c };
      return { k: 'shen', t: '正气 ≤ ' + n, c };
    }
    return { k: 'prop', t: PROP[m[1]] + ' ' + NEG[m[2]] + ' ' + m[3], c };
  }
  if ((m = new RegExp('^' + O + '->query\\(\\s*"gender"\\s*\\)\\s*(==|!=)\\s*"([^"]+)"$').exec(a)))
    return { k: 'gender', t: m[1] === '==' ? '性别不能是' + m[2] : '性别必须是' + m[2], c: ['gender', m[1], m[2]] };
  if ((m = new RegExp('^' + O + '->query\\(\\s*"class"\\s*\\)\\s*(==|!=)\\s*"([^"]+)"$').exec(a)))
    return { k: 'class', t: m[1] === '==' ? '身份不能是' + (CLASS[m[2]] || m[2]) : '身份必须是' + (CLASS[m[2]] || m[2]), c: ['class', m[1], m[2]] };
  if ((m = new RegExp('^' + O + '->query\\(\\s*"family/family_name"\\s*\\)\\s*!=\\s*"([^"]+)"$').exec(a)))
    return { k: 'fam', t: '须先拜入' + m[1] + '（找辈分低的师父）', c: ['fam', '!=', m[1]] };
  if ((m = /^\w+\["family_name"\]\s*!=\s*"([^"]+)"$/.exec(a)))
    return { k: 'fam', t: '须先拜入' + m[1] + '（找辈分低的师父）', c: ['fam', '!=', m[1]] };
  if ((m = new RegExp('^!\\s*' + O + '->query\\(\\s*"(\\w+)"\\s*\\)$').exec(a)) && PROP[m[1]])
    return null;
  return null;
}

// 拆顶层 && / ||
function split(cond, sep) {
  const parts = []; let depth = 0, last = 0;
  for (let i = 0; i < cond.length; i++) {
    const c = cond[i];
    if (c === '"') { for (i++; i < cond.length && cond[i] !== '"'; i++) if (cond[i] === '\\') i++; }
    else if (c === '(') depth++;
    else if (c === ')') depth--;
    else if (!depth && cond.startsWith(sep, i)) { parts.push(cond.slice(last, i)); last = i + 2; i++; }
  }
  parts.push(cond.slice(last));
  return parts;
}

// 判断里可以忽略的部分（只是取变量或门派相等的前提）
const IGN = (a) => /^!\s*\(?\s*\w+\s*=\s*\w+->query\("family"\)\s*\)?$/.test(a.trim()) || /family_name"\s*\]?\s*\)?\s*==/.test(a);
const SKIP = /permit_recruit|detach|betrayer|master_id|is_bad|is_good|query_temp|find_call_out|apprentice_avail|family\/|query\("id"\)|query\("name"\)|query\("couple|query\("marry/;

// 读 NPC 源码，并把 #include "x.h" 一并展开（门派公共的拜师逻辑常放在 .h 里）。
// 带前导 / 的 include 按 mudlib 根目录解析，同目录的按 NPC 所在目录解析。
function readSource(mudlibDir, npcFile) {
  const strip = (src) => Buffer.from(src, 'latin1').toString('utf8');
  const seen = new Set();
  const load = (file, depth) => {
    const abs = path.resolve(file);
    if (depth > 6 || seen.has(abs)) return '';
    seen.add(abs);
    let src;
    try { src = strip(fs.readFileSync(abs, 'latin1')); } catch { return ''; }
    return src.replace(/#include\s+"([^"]+)"/g, (m, h) => {
      const inc = h.startsWith('/') ? path.join(mudlibDir, h) : path.join(path.dirname(abs), h);
      return load(inc, depth + 1) || m;
    });
  };
  return load(path.join(mudlibDir, npcFile + '.c'), 0) || null;
}

// attempt_apprentice 里有没有真的收下徒弟（command("recruit ...")）。
// 1 = 会收徒，0 = 源码里只拒绝，null = 找不到函数、判断不了。
export function apprenticeAccepts(mudlibDir, npcFile) {
  const src = readSource(mudlibDir, npcFile);
  if (!src) return null;
  const top = funcBody(src, 'attempt_apprentice');
  if (!top) return null;
  const fns = [top];
  // 有的掌门把收徒放在 call_out 或 do_recruit/recruit_apprentice 这类辅助函数里。
  const seen = new Set(['attempt_apprentice']);
  for (let i = 0; i < fns.length && i < 4; i++) {
    for (const m of fns[i].body.matchAll(/(?:call_out\s*\(\s*"(\w+)"|\b(\w+)\s*\(\s*\w+\s*\)\s*[;)])/g)) {
      const n = m[1] || m[2];
      if (!n || seen.has(n) || /^(command|query|set|add|tell_object|write|message_vision|return|if|while|permit_recruit|destruct)$/.test(n)) continue;
      seen.add(n);
      const f = funcBody(src, n);
      if (f) fns.push(f);
    }
  }
  const clean = (s) => s.replace(/\/\/[^\n]*/g, '').replace(/\/\*[\s\S]*?\*\//g, '');
  if (fns.some((f) => /\brecruit\b/.test(clean(f.body)))) return 1;
  // 少数掌门要玩家先拍马（flatter），收徒写在另一个回调里：整份源码里能找到 recruit 就算收。
  return /\brecruit\b/.test(clean(src)) ? 1 : 0;
}

// recognize_apprentice 只肯教某几门功夫时，抽出那几个功夫 id。
// 只认两种常见写法：`if (skill != "x") return 0/-1`（只留 x）和 `if (skill == "x") ... return 1`。
// 判断不出就返回空数组，不猜。
export function learnSkills(mudlibDir, npcFile) {
  const src = readSource(mudlibDir, npcFile);
  if (!src) return [];
  const f = funcBody(src, 'recognize_apprentice');
  if (!f) return [];
  const body = stripComments(f.body);
  if (!/\bskill\b/.test(body)) return [];
  const allow = new Set(), deny = new Set();
  for (const { cond, block } of ifBlocks(body)) {
    const ops = [...cond.matchAll(/\bskill\s*(==|!=)\s*"([\w-]+)"/g)];
    if (!ops.length) continue;
    const ret = /return\s+(-?1|0)\s*;/.exec(block);
    const retv = ret ? ret[1] : '';
    for (const op of ops) {
      const id = op[2];
      if (op[1] === '!=' && (retv === '0' || retv === '-1')) allow.add(id);
      else if (op[1] === '==' && retv === '1') allow.add(id);
      else if (op[1] === '==' && (retv === '0' || retv === '-1')) deny.add(id);
    }
  }
  return [...allow].filter((x) => !deny.has(x));
}

// recognize_apprentice 有没有门派门槛：只传同门，或只传某个门派。
export function learnFamily(mudlibDir, npcFile) {
  const src = readSource(mudlibDir, npcFile);
  if (!src) return '';
  const f = funcBody(src, 'recognize_apprentice');
  if (!f) return '';
  const body = stripComments(f.body);
  if (/\w+\s*->\s*query\(\s*"family\/family_name"\s*\)\s*!=\s*query\(\s*"family\/family_name"\s*\)/.test(body)) return '同门';
  const lit = /query\(\s*"family\/family_name"\s*\)\s*(?:==|!=)\s*"([^"]+)"/.exec(body);
  return lit ? lit[1] : '';
}

export function recruitInfo(mudlibDir, npcFile, skName) {
  const src = readSource(mudlibDir, npcFile);
  if (!src) return null;
  const top = funcBody(src, 'attempt_apprentice');
  if (!top) return null;
  const fns = [top];
  // 门派公共的收徒判断常放在 include 进来的 permit_recruit() 里（readSource 已展开 include）。
  // 只解析 attempt_apprentice 会把这 20 多个人误报成「没有条件」。
  const permit = /\bpermit_recruit\s*\(/.test(top.body) ? funcBody(src, 'permit_recruit') : null;
  if (permit) fns.push(permit);
  // attempt_apprentice 里 call_out / 直接调用的同文件函数
  const seen = new Set(['attempt_apprentice', 'permit_recruit']);
  for (let i = 0; i < fns.length && i < 4; i++) {
    for (const m of fns[i].body.matchAll(/(?:call_out\s*\(\s*"(\w+)"|\b(\w+)\s*\(\s*\w+\s*\)\s*[;)])/g)) {
      const n = m[1] || m[2];
      if (!n || seen.has(n) || /^(command|query|set|add|tell_object|write|message_vision|return|if|while|recruit_apprentice|destruct)$/.test(n)) continue;
      seen.add(n);
      const f = funcBody(src, n);
      if (f) fns.push(f);
    }
  }
  const req = [], said = [];
  let daily = /apprentice_avail/.test(src);
  for (const f of fns) {
    for (const { cond, msg } of ifs(f.body)) {
      if (!new RegExp('\\b' + f.ob + '->|_fam\\[').test(cond)) continue;
      // permit_recruit 里最常见的写法：已有其他门派就拒绝。
      // 它写成「有门派 && 门派 != 本门」，拆开后会因为第一段不可解析而整条丢掉。
      const famOther = new RegExp('(\\w+)->query\\(\\s*"family/family_name"\\s*\\)\\s*&&\\s*\\1->query\\(\\s*"family/family_name"\\s*\\)\\s*!=\\s*"([^"]+)"').exec(cond);
      if (famOther) {
        const t = '不能已有其他门派（本门弟子可以）';
        if (!req.some((x) => x.t === t)) req.push({ t });
        continue;
      }
      if (SKIP.test(cond)) continue;
      let ors = split(cond, '||');
      if (ors.length > 1) ors = ors.filter((a) => !IGN(a));
      const ands = ors.length === 1 ? split(ors[0], '&&').filter((a) => !IGN(a)) : ors;
      if (!ors.length || !ands.length) continue;
      let got = [];
      if (ors.length > 1) got = ors.map((a) => atom(a, f.ob, skName));
      else if (ands.length > 1) { const r = ands.map((a) => atom(a, f.ob, skName)); got = r.every(Boolean) ? [{ k: 'any', t: '以下满足一项：' + r.map((x) => x.t).join('，'), any: r.map((x) => x.c) }] : [null]; }
      else got = [atom(ands[0], f.ob, skName)];
      if (got.every(Boolean)) { for (const g of got) if (!req.some((x) => x.t === g.t)) req.push({ t: g.t, ...(g.s ? { s: g.s } : {}), ...(g.c ? { c: g.c } : {}), ...(g.any ? { any: g.any } : {}) }); }
      else if (msg && msg.length > 3 && !/[A-Za-z_]{4,}/.test(msg) && !said.includes(msg)) said.push(msg);
    }
  }

  const direct = /command\s*\(\s*"recruit\b/.test(top.body) || fns.some((f) => /command\s*\(\s*"recruit\b/.test(f.body));
  return { req, said: said.slice(0, 6), daily: daily ? 1 : 0, none: !req.length && !said.length && direct ? 1 : 0 };
}
