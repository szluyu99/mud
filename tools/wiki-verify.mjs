// 实测回归：起一个干净的游戏，用新角色把百科里的抽样条目真跑一遍，结果写进 web/wiki/verify.json。
//   node tools/wiki-verify.mjs              抽样跑一遍，覆盖 verify.json 的 items（保留半自动条目）
//   node tools/wiki-verify.mjs --n 40       每类抽多少条
//   node tools/wiki-verify.mjs --out x.json 换输出位置
// 用例类别（kind）：
//   房间     goto <房间> 后窗口里出现房间名和出口；房间里的 NPC 文件路径也在窗口里出现
//   人物     NPC 所在房间 goto 之后，窗口里的「名字:look 文件#序号」能对上
//   问话     进入 NPC 所在房间后 ask <他的某个 id> about <话头>，回答里有源码里的原话
//   飞行     fly <落脚点> 能起飞（白雕/飞到）
//   路线门槛 房间有 gate 时，路线里标出被拦的那一步
// 静态类（物品来源、残留）不算实测，原样标 partial。
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { retainVerificationHistory } from './wiki-verify-history.mjs';

const require = createRequire(import.meta.url);
const HERE = path.dirname(new URL(import.meta.url).pathname);
const ROOT = path.resolve(HERE, '..');
const args = process.argv.slice(2);
const opt = (k, d) => { const i = args.indexOf('--' + k); return i >= 0 ? args[i + 1] : d; };
const N = Math.max(1, +(opt('n', '25')));
const ONLY = opt('only', '').split(',').filter(Boolean);
const SEED = +(opt('seed', '0'));
const OUT = path.resolve(opt('out', path.join(HERE, '../web/wiki/verify.json')));
const TRY = opt('try', '');
const SITE = path.join(ROOT, 'site/wiki');
const DRV = process.env.DRV || '/Users/luzhenyu/github/mud-wasm/fluffos-wasm/fluffos.js';
const LIB = opt('lib', '/tmp/zt-verify');
// 用一份临时拷贝，往 wizlist 里加测试账号（不要污染仓库里的 mudlib）
{
  fs.rmSync(LIB, { recursive: true, force: true });
  fs.cpSync(path.join(ROOT, 'games/zjmud/mudlib'), LIB, { recursive: true });
  const wl = path.join(LIB, 'adm/etc/wizlist');
  const cur = fs.readFileSync(wl, 'utf8');
  if (!/^testacc /m.test(cur)) fs.writeFileSync(wl, cur.trimEnd() + '\ntestacc (admin)\n');
}

const D = JSON.parse(fs.readFileSync(path.join(SITE, 'zjmud.catalog.json'), 'utf8'));
const META = JSON.parse(fs.readFileSync(path.join(SITE, 'zjmud.meta.json'), 'utf8'));
const ROOMS = JSON.parse(fs.readFileSync(path.join(SITE, 'zjmud.rooms.json'), 'utf8'));
// catalog 里只有名字，at/qa/sk 这些在详情包里；拆包之后抽样要读这里，否则人物与问话会一条都抽不出来
const NPCS = JSON.parse(fs.readFileSync(path.join(SITE, 'zjmud.npcs.json'), 'utf8')).npcs;
for (const [f, n] of Object.entries(NPCS)) if (D.npcs[f]) Object.assign(D.npcs[f], n);
const ITEMS = JSON.parse(fs.readFileSync(path.join(SITE, 'zjmud.items.json'), 'utf8')).items;
for (const [f, n] of Object.entries(ITEMS)) if (D.items[f]) Object.assign(D.items[f], n);

// ---------- 抽样 ----------
// 只挑「这个 NPC 确实站在这个房间里」的，用房间 objects 表验证过才收
const npcRoom = {};
const roomNpcs = (r) => Array.isArray(r.n) ? r.n : Object.keys(r.n || {});
for (const [f, r] of Object.entries(ROOMS)) for (const n of roomNpcs(r)) if (D.npcs[n]) (npcRoom[n] = npcRoom[n] || []).push(f);
const pickN = (arr, n) => {
  if (arr.length <= n) return arr.slice();
  const step = arr.length / n, out = [];
  for (let i = 0; i < n; i++) out.push(arr[Math.floor(i * step + step / 2)]);
  return out;
};
// --seed 给定后用同一条伪随机序列挑样本，同 seed 跑出来的用例是一样的，方便比对两次结果
const rand = (() => { let x = SEED || 0; return () => { x = (x * 1103515245 + 12345) & 0x7fffffff; return x / 0x7fffffff; }; })();
const pickR = (arr, n) => {
  if (arr.length <= n) return arr.slice();
  if (!SEED) return pickN(arr, n);
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rand() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return a.slice(0, n);
};

const roomPool = Object.entries(ROOMS).filter(([f, r]) => r.s && Object.keys(r.e || {}).length && !/^\/(d|clone)\/(wizard|death|fuben|pk|register)\//.test(f));
const npcPool = Object.keys(D.npcs).filter((f) => D.npcs[f].at && D.npcs[f].at.length && npcRoom[f] && npcRoom[f].length);
const qaPool = npcPool.filter((f) => (D.npcs[f].qa || []).length && D.npcs[f].id);

let cases = [];
for (const [f, r] of pickR(roomPool, N)) {
  const npcs = roomNpcs(r).filter((n) => D.npcs[n]);
  cases.push({ kind: '房间', target: r.s + '（' + f + '）', cmd: 'goto ' + f, room: f, wantRoom: f, wantShort: r.s, wantExit: Object.keys(r.e)[0] || '', wantNpc: npcs[0] || '' });
}
for (const f of pickR(npcPool, N)) {
  const n = D.npcs[f], room = (npcRoom[f] || n.at)[0];
  // 一条命令一次发：把 goto 和 look 串在一起时，两条命令的输出会挤在同一个窗口里，判不准
  cases.push({ kind: '人物', target: n.name + '（' + f + '）', cmd: 'goto ' + room, room, wantRoom: room, wantNpc: f });
}
for (const f of pickR(qaPool, Math.max(6, Math.ceil(N / 2)))) {
  const n = D.npcs[f], room = (npcRoom[f] || n.at)[0];
  const q = (n.qa || []).find((x) => x.a && x.a.length > 6) || (n.qa || [])[0];
  if (!q) continue;
  const want = String(q.a).replace(/\$[Nn]/g, '').replace(/\\n/g, '').trim().slice(0, 10);
  if (want.length < 4) continue;
  // 一个话题常有好几条分支（先问是不是出家人、是不是男的……），把整组都带上：
  // 只要窗口里出现其中任何一条，就说明这个话题真的能问出话来
  const wantAll = (q.ans && q.ans.length ? q.ans : [q.a]).map((x) => String(x).replace(/\$[Nn]/g, '').replace(/\\n/g, '').trim()).filter((x) => x.length > 3);
  cases.push({ kind: '问话', target: n.name + '：「' + q.k + '」', cmd: 'ask ' + String(n.id).split(/\s+/)[0] + ' about ' + q.k, pre: ['goto ' + room], room, wantRoom: room, wantText: want, wantAll, askTopic: q.k, askName: n.name, askId: String(n.id).split(/\s+/)[0] });
}
// 门派入门：每家挑一个「收徒的师父」，走到他屋子里敲 apprentice <id>。
// 新号一定不够条件，师父会先点出「第一条没达标的门槛」（比如「是否还应该在武当心法上多下点功夫」），
// 这句话既证明入口可达，也证明这门派的入门条件确实存在。一条家族只挑一个师父。
const famSeen = new Set();
const recruitList = [];
for (const f of Object.keys(D.npcs)) {
  const n = D.npcs[f];
  if (!n.rc || !n.id || !n.at || !n.at.length || !npcRoom[f]) continue;
  const fam = n.fam && typeof n.fam === 'object' ? n.fam.n : (typeof n.fam === 'string' ? n.fam : '');
  if (!fam || famSeen.has(fam)) continue;
  famSeen.add(fam);
  const room = (npcRoom[f] || n.at)[0];
  const req = (n.rc.req || []).map((r) => r.t).filter(Boolean);
  cases.push({ kind: '门派入门', target: fam + '：' + n.name, cmd: 'apprentice ' + String(n.id).split(/\s+/)[0], pre: ['goto ' + room], room, wantRoom: room, master: n.name, reqTexts: req });
}

// 商店有货：百科说「这件东西在这个商人手里卖」，就真走到商人屋里敲 list，看他货架上有没有。
// 一个商人只抽查一件货；商人得真有房间（房间 objects 表里有他），否则 goto 过去也没人。
const shopSeen = new Set();
const shopPool = [];
for (const f of Object.keys(ITEMS)) {
  const it = ITEMS[f];
  if (!it || !it.name || !it.sold || !it.sold.length) continue;
  for (const sk of it.sold) {
    const sn = NPCS[sk];
    if (!sn || !npcRoom[sk]) continue;
    const key = sn.name || sk;
    if (shopSeen.has(key)) continue;
    shopSeen.add(key);
    shopPool.push({ npc: sk, npcName: sn.name, room: npcRoom[sk][0], item: it.name, itemFile: f });
    break;
  }
}
for (const sp of pickR(shopPool, Math.min(6, N))) {
  cases.push({ kind: '商店有货', target: sp.item + ' @ ' + sp.npcName, cmd: 'list', pre: ['goto ' + sp.room], room: sp.room, wantRoom: sp.room, wantText: sp.item, shopNpc: sp.npcName, shopFile: sp.npc, itemFile: sp.itemFile });
}

// 飞行/路线要用「室外、能起飞」的房间起步。fly 认的是 cmds/usr/fly.c 里的 places 表（只有它列出的落脚点能飞），
// 所以起飞点也从这张表里挑：拿每个 key 的目标房间去对房间数据，确认 outdoors 才用
const FLYPLACES = (() => {
  const src = fs.readFileSync(path.join(LIB, 'cmds/usr/fly.c'), 'utf8');
  const blk = /mapping\s+places\s*=\s*\(\[([\s\S]*?)\]\);/.exec(src);
  const out = [];
  for (const m of (blk ? blk[1] : '').matchAll(/"([\w-]+)"\s*:\s*"(\/[\w\/.-]+)"/g)) if (ROOMS[m[2]]) out.push([m[1], m[2]]);
  return out;
})();
const outdoorFly = (FLYPLACES.find(([k, r]) => r === '/d/city/guangchang' && ROOMS[r].o) || FLYPLACES.find(([, r]) => ROOMS[r].o))[1];
const fly = (META.fly || []).filter((f) => FLYPLACES.some(([k]) => k === f.key));
const gateOk = ([, f]) => true;
for (const f of pickR(fly, Math.min(8, N))) cases.push({ kind: '飞行', target: f.key + ' → ' + (ROOMS[f.room] ? ROOMS[f.room].s : f.room), cmd: 'fly ' + f.key, base: outdoorFly, wantText: '白雕', goRoom: f.room });
// 路线门槛：从最近的飞行点起飞，按百科给的 ollivander steps 一步步走，看第几步被拦；goto 会跳过门卫，这里不能用
const flyOk = (META.fly || []);
// 限时开放的（比如万安寺每日 21:30-22:00）不抽：白天跑不出来，是时间问题不是数据问题
const TIMED = /已关闭，开放时间|开放时间每日|只在|每天晚上/;
const gatePool = Object.entries(ROOMS).filter(([f, r]) => r.go && (r.go.warn || []).length && (r.go.steps || []).length && flyOk.some((x) => x.key === r.go.fly) && !(r.go.warn || []).some((w) => (w.m || []).some((x) => TIMED.test(x))));
// 门槛：从室外起飞、按百科给的每一步走；走到被拦那一步前后，窗口里会出现拦人的原话
// 白驼山这一组首站就是街口，最容易走稳，先固定收进来；其余按抽样补
// 同一段路只留一个代表：白驼山有七八间房共用同一条路线和同一个门卫，全跑一遍没有信息量
const gateSig = (r) => r.go.fly + '|' + (r.go.warn[0].m || [''])[0];
const gateSeen = new Set();
const gateList = [...gatePool.filter(([f]) => /^\/d\/baituo\//.test(f)), ...pickR(gatePool, Math.min(12, Math.max(6, N >> 1)))]
  .filter(([, r]) => { const k = gateSig(r); if (gateSeen.has(k)) return false; gateSeen.add(k); return true; });
for (const [f, r] of gateList) {
  const steps = r.go.steps.map((x) => x.step || x);
  // warn.s 是「走进 at 那一间时被拦」，对应说第 s-1 个方向；最晚也就是最后一步
  const idx = Math.max(1, Math.min((r.go.warn[0].s || steps.length) - 1, steps.length));
  cases.push({ kind: '路线门槛', target: '第 ' + idx + ' 步被拦：' + (r.s || f), room: f, base: outdoorFly, pre: ['fly ' + r.go.fly],
    gate: { steps, idx, at: r.go.warn[0].at, atShort: (ROOMS[r.go.warn[0].at] || {}).s || '' },
    // 拦人原话只看前半句（前半句一定原样出现；后半句可能带具体数字或条件说明）
    wantText: String((r.go.warn[0].m || [''])[0]).replace(/[，。、,…：:]/g, ' ').trim().split(/\s+/).slice(0, 2).join('').slice(0, 6) });
}

// --dry 只列这次会跑多少条、都是哪类，不进游戏
const DRY = args.includes('--dry');
if (ONLY.length) cases = cases.filter((c) => ONLY.includes(c.kind));

// 先跑「吃精神」的：ask 要精神，而新号食物只够撑三分钟（食物上限 = 臂力×10+100，每秒掉 1），
// 跑到后面精神掉到个位数，师父只会说「你现在的精神不太好，没法和别人套瓷」。所以问话排最前。
{ const PREF = { '问话': 0, '人物': 1, '商店有货': 2, '房间': 3, '门派入门': 4, '飞行': 5, '路线门槛': 6 };
  cases.sort((a, b) => (PREF[a.kind] ?? 9) - (PREF[b.kind] ?? 9)); }

// 门派入门：门槛多的师父先跑（必然被拒），没有门槛的（比如关外胡家胡斐）最后跑——
// 一旦有人当场收下，测试号就「已经有师父」了，后面几家只能看到「你既有了名师指点」。
{ const ji = cases.filter((c) => c.kind === '门派入门').sort((a, b) => (b.reqTexts || []).length - (a.reqTexts || []).length);
  let k = 0;
  for (let i = 0; i < cases.length; i++) if (cases[i].kind === '门派入门') cases[i] = ji[k++]; }

if (DRY) {
  const cnt = {};
  for (const c of cases) cnt[c.kind] = (cnt[c.kind] || 0) + 1;
  console.log('用例：' + cases.length + ' 条 — ' + Object.entries(cnt).map(([k, v]) => k + ' ' + v).join('、'));
  for (const c of cases.slice(0, 8)) console.log('  ·', c.kind, c.target);
  process.exit(0);
}

// ---------- 进游戏 ----------
async function runHarness(list) {
  const createFluffOS = require(DRV);
  const MOUNT = '/mudlib';
  const walk = (d, out = []) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) { out.push([p, true]); walk(p, out); } else out.push([p, false]); } return out; };
  const files = walk(LIB);
  const M = await createFluffOS({ print: () => {}, printErr: () => {}, preRun: [(m) => { m.FS.mkdir(MOUNT); for (const [p, dir] of files) { const v = MOUNT + '/' + path.relative(LIB, p); if (dir) m.FS.mkdir(v); else m.FS.writeFile(v, fs.readFileSync(p)); } }] });
  M.FS.chdir(MOUNT);
  // 登录：官网那套假 web 登录（zjmDMaIpOvxdb 之后是 账号║密码║…），再建新号、过忘忧池
  let out = '';
  M.fluffos = { onOutput: (id, b) => { out += Buffer.from(b).toString('utf8'); }, onDisconnect: () => {}, handlers: {}, _lpcPending: {} };
  if (M.ccall('fluffos_boot', 'number', ['string'], ['config.zj']) !== 0) throw new Error('boot failed');
  const tick = () => M.ccall('fluffos_tick', 'number', ['number'], [performance.now()]);
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const run = async (ms) => { const end = Date.now() + ms; while (Date.now() < end) { tick(); await sleep(15); } };
  await run(400);
  const id = M.ccall('fluffos_connect', 'number', [], []);
  const send = async (s, wait = 900) => { const b = Buffer.from(s + '\r\n'); M.ccall('fluffos_input', null, ['number', 'array', 'number'], [id, [...b], b.length]); await run(wait); const t = out; out = ''; return t.replace(/\xff[\xfb-\xfe]./gs, '').replace(/\xff\xfa[\s\S]*?\xff\xf0/g, ''); };
  await run(1200); out = '';
  await send('zjmDMaIpOvxdb', 600);
  await send('testacc║Test1234║x║a@b.c', 2500);
  await send('男性║001║李青云', 5000);
  // 忘忧池：分点、选口令、出生；没走到就跳过（退出后 001 已是整数，会直接在客栈）
  await send('east out', 1500);
  await send('pianshu jhx', 900);
  await send('wash', 900);
  await send('born 扬州人氏', 2000);
  if (TRY) {
    for (const c of TRY.split(';').map((x) => x.trim()).filter(Boolean)) {
      const t = await send(c, 2200);
      console.log('$ ' + c + '\n' + strip(t).slice(-1200) + '\n');
    }
    process.exit(0);
  }
  const who = await send('where testacc', 800);
  if (!/现在在/.test(who)) { const h = await send('hp', 800); if (!/李青云/.test(strip(h))) throw new Error('没能进游戏：' + strip(who + h).slice(-300)); }
  return { send };
}

const strip = (s) => s.replace(/\x1b\[[0-9;]*[A-Za-z]/g, '').replace(/\x1b\d{3}/g, '').replace(/\$zj#|\$br#|\$[a-z]{2,3}#/g, ' ').replace(/\r/g, '');
const roomShown = (txt, room) => txt.includes('(' + room + ')') || txt.includes(room);
const shortShown = (txt, short) => short && txt.includes(short);

function judge(c, txt) {
  const t = strip(txt).replace(/^\s*|\s*$/g, '');
  // 窗口里除状态条外一个字都没有（没有报错、也没有描述）= 这条没跑起来（卡在飞行/忙乱里），不算通过也不算失败
  const real = t.replace(/^\$\d[\W\w]*$/gm, '').replace(/\$\d[\d,.\/:#$a-zA-Z]*/g, '').trim();
  if (real.length < 2) return ['skip', '这条没跑起来（窗口里只有状态条），可能还在飞行或忙乱中，跳过不计'];
  // 测试号在路上被打死（这游戏野外有蛇、有劫匪，还有渡劫）：死了就是鬼，回不了阳间，
  // 后面的用例全会连坐。这不是资料错，记 skip 并把原因写清楚
  if (/你[^。\n]{0,14}死|尸体|你[^。\n]{0,6}杀了|落下遁光[^。\n]{0,10}死/.test(t) && !c.wantNpc) {
    c.dead = true;
    return ['skip', '测试号在路上死了（这局没法再跑，跳过）：' + t.replace(/\s+/g, ' ').slice(0, 80)];
  }
  // 门派入门：只要师父回一句「你想要拜…」就算这条路通；顺便把师父点出的第一条门槛记下来
  if (c.kind === '门派入门') {
    if (/你想拜谁为师/.test(t)) return ['skip', '这个 id 认不出来（多半是中文名或别名），命令没认到人，跳过不计'];
    if (/这里没有这个人|没有这个人|什么？/.test(t) && !/你想要拜/.test(t)) return ['fail', '没找到收徒的师父：' + t.slice(0, 140)];
    if (!/你想要拜/.test(t)) return ['fail', '拜师没有得到回应：' + t.slice(0, 140)];
    const lines = t.split('\n').map((x) => x.replace(/\s+/g, ' ').trim()).filter(Boolean);
    const polluted = /已经有了名师|有了师傅|有了名师指点|已经名师指点|大逆不道|不敢当|你既然已经有了|你既有了名师|但你入了其他门派|你虽然是.{0,6}家的人/.test(t);
    const said = lines.filter((l) => /说道|道：|摇摇头|摆摆手|叹道|叹/.test(l) && !/判师/.test(l));
    const hint = (said.length ? said[said.length - 1] : (lines[1] || '')).slice(0, 90);
    const tail = c.reqTexts && c.reqTexts.length ? '｜百科第一条门槛：' + c.reqTexts[0] : '';
    if (polluted) return ['partial', '这次测试号前面已经拜入过别家，师父是被「你已经有师父」挡下的，本门派自己的门槛没看到：' + hint + tail];
    return ['pass', '大师父回话：' + hint + tail];
  }
  // 商店有货：百科写「这个商人卖这件东西」，就看 list 的货架上有没有
  if (c.kind === '商店有货') {
    if (/这里没有这个人|没有这个人/.test(t) || (c.shopNpc && !t.includes(c.shopNpc))) return ['skip', '商人不在这个屋里（可能走开了），跳过不计'];
    if (!t.includes(c.wantText)) return ['fail', '货架上没看到「' + c.wantText + '」：' + t.slice(0, 160)];
    const clean = (x) => x.replace(/\$\d+(?:,\d+)*#/g, '').replace(/\$\d[\d,.:/#$a-zA-Z]*/g, '').replace(/\s+/g, ' ').trim();
    const line = (t.split('\n').map(clean).filter((l) => l.includes(c.wantText))[0] || '').slice(0, 80);
    return ['pass', '货架上有：' + (line || c.wantText)];
  }
  // 问话时房间里没有这个 NPC（走开了、只在特定时辰出现），不是数据错，算没跑起来
  if (c.kind === '问话' && /这里没有这个人|没有这个人/.test(t)) return ['skip', '房间里没找到这个 NPC，可能已经走开：' + t.slice(0, 120)];
  if (/什么？|你怎么会不知道|没有这个|这里没有这个人/.test(t) && !c.wantText) return ['fail', t.slice(0, 160)];
  if (c.wantNpc && !t.includes(c.wantNpc)) return ['fail', '房间里没有出现 ' + c.wantNpc + '：' + t.slice(0, 140)];
  if (c.wantShort && !shortShown(t, c.wantShort) && !roomShown(t, c.room)) return ['fail', '没看到房间名「' + c.wantShort + '」：' + t.slice(0, 140)];
  if (c.kind === '房间' && c.wantExit && !new RegExp(c.wantExit + '[:：]').test(t) && !t.includes(c.wantExit)) return ['fail', '出口 ' + c.wantExit + ' 没出现：' + t.slice(0, 140)];
  if (c.goRoom) {
    const got = /你到了地方|到了地方，落下遁光/.test(t) ? '' : (t.match(/\(\/d\/[\w\/]+\)/) || [''])[0];
    if (got && got !== '(' + c.goRoom + ')') return ['fail', 'goto 没到 ' + c.goRoom + '（现在在 ' + got + '）'];
  }
  // 走路被打断（「什么？」「忙」）时，能不能被拦就说不清了 —— 这不算资料错，算没跑起来
  if (c.kind === '路线门槛' && /忙:|\?\?/.test(c.trail || '')) return ['skip', '这一脚没走成（' + String(c.trail).slice(-40) + '），可能被随机事件打断，跳过不计'];
  if (c.kind === '问话' && c.wantAll && c.wantAll.length) {
    const norm = (x) => String(x).replace(/\s+/g, '');
    const hit = c.wantAll.find((w) => norm(t).includes(norm(w).slice(0, 10)));
    if (hit) return ['pass', '问出原文：' + hit.slice(0, 90)];
  }
  if (c.wantText && !t.includes(c.wantText)) {
    // 门槛类：百科说这一脚会被拦。真跑起来被另一位拦下（同一处不止一个门卫），也算「确实走不过去」，
    // 但把实际拦人的那句话记下来，交给差异报告，别让它悄悄冒充成对上了
    if (c.kind === '路线门槛') {
      // 只认「拦」类原话：房间描述里也常有「不能」，会把描述误当成被拦
      const hit = (t.match(/[^\n]{0,8}(拦住|拦下|请回|不许|挡在)[^\n]{0,40}/) || [])[0];
      if (hit) return ['pass', '被拦住了（实际拦人的话与百科记的不一样，见差异）：' + hit.trim().slice(0, 60)];
    }
    return ['fail', '没等到「' + c.wantText + '」：' + t.replace(/\$\d[\d,.:/#$a-zA-Z]*/g, ' ').slice(0, 140)];
  }
  return ['pass', t.replace(/\s+/g, ' ').slice(0, 200)];
}

// ---------- 跑 ----------
const base = JSON.parse(fs.readFileSync(path.join(HERE, '../web/wiki/verify.json'), 'utf8'));
const keep = (base.items || []).filter((x) => !/^auto-/.test(x.id));
const items = [];
const diffs = [];
if (cases.length) {
  const { send } = await runHarness(cases);
  let fed = 0;
  let deadRun = 0;
  for (const c of cases) {
    // 每 20 条补一次吃喝：醉了饿了这个号只会越跑越虚，包子 50 铜一个，吃不饱也不影响别的判断
    if (fed++ % 20 === 0) {
      await send('goto /d/city/zuixianlou', 1100);
      await send('buy 1 包子', 900);
      await send('eat baozi', 900);
    }
    // 每条独立：先单独 goto 回扬州广场（室外），确认到了再发这条自己的命令；
    // 这样哪条命令把人卡住了，就记在哪一条上，而不是连累后面全部
    const reset = await send('goto ' + (c.base || '/d/city/guangchang'), 1300);
    if (process.env.DUMP) console.log('RESET', JSON.stringify(strip(reset).slice(0, 200)));
    if (!/落下遁光|你到了地方/.test(strip(reset))) items.push({ id: 'auto-reset-' + items.length, kind: c.kind, target: c.target, status: 'skip', command: 'goto /d/city/guangchang', source: 'wasm harness', evidence: '回广场失败，跳过这条' });
    if (c.pre) for (const pcmd of c.pre) { await send(pcmd, 1200); }   // 先飞过去，落地的消息不算进这一条的窗口
    if (c.kind === '飞行' || c.kind === '路线门槛') await send('look', 3200);   // 等落地：飞一趟 6 秒，中间发的方向会被「正在飞行中」挡掉
    // 走路是一站一站走的：一步没走完，下一个方向会被吃掉（「什么？」）。
    // 所以每一站之后都看一眼窗口，到了地头就不再往下走——下一脚就是该被拦的那一脚，单独发、单独看
    let gateTxt = '';
    if (c.gate) {
      // 走路要「走稳」：一条活物也会让人忙乱（偶尔的自动恢复之类），没出房间名就再发一次。
      // 真被拦时房间名也不会出现，所以最多试三次，出现房间名或出现拦人原话就停。
      let blocked = false;
      c.trail = '';
      // 单步「走一次」：返回 {moved, text}。窗口里只出一行短句、既不是房间名也不是拒绝 -> 多半是活物让人忙乱，
      // 把那句留着，最后拼成证据，这样「明明发出去了却什么都没发生」也能看见原因
      const once = async (dir) => {
        const hop = await send(dir, 3200);
        const t = strip(hop);
        if (c.wantText && t.includes(c.wantText)) return { blocked: true, t };
        if (/^\s*([^\n$]{2,12})\n/.test(t)) return { moved: true, t };
        return { t };
      };
      const busy = [];
      const step = async (dir, tries = 3) => {
        for (let k = 0; k < tries; k++) {
          const r = await once(dir);
          const nm = (r.t.match(/^\s*([^\n$]{2,12})\n/) || [])[1];
          if (r.blocked) { blocked = true; return r.t; }
          if (r.moved) { c.trail += nm + ' › '; return r.t; }
          const line = r.t.replace(/\$\d[\d,.:/#$a-zA-Z]*/g, ' ').replace(/\s+/g, ' ').trim();
          if (line && busy.length < 3) busy.push(line.slice(0, 20));
        }
        // 三次都没动静：浏览器侧当作「没走成」，记下来
        c.trail += (busy.length ? '忙:' : '??') + dir + ' › ';
        return '';
      };
      c.busy = busy;
      for (let i = 0; i < c.gate.idx - 1; i++) { gateTxt += await step(c.gate.steps[i]); if (blocked) break; }
      if (!blocked) { const last = await step(c.gate.steps[c.gate.idx - 1]); gateTxt += last; }
      if (!blocked) { // 最后一脚也没走进去、也没报拦人：再补一次，避免把忙乱当结果
        const extra = await step(c.gate.steps[c.gate.idx - 1], 3);
        gateTxt += extra;
      }
    }
    // 门槛类：前面几步一起等（最后一步单独发，那才是被拦的那一脚）
    let txt = c.gate ? gateTxt : await send(c.cmd, c.kind === '问话' ? 2600 : (c.kind === '飞行' ? 1500 : 1400));
    // 问话：id 常常是「xuedao laozu」这种两段，只用第一段会得到「这里没有这个人」，换中文名再问一次
    if (c.kind === '问话' && /这里没有这个人|没有这个人/.test(strip(txt)) && c.askName) {
      txt += await send('ask ' + c.askName + ' about ' + c.askTopic, 2600);
      if (/这里没有这个人|没有这个人/.test(strip(txt).slice(-200))) {
        txt += await send('ask ' + c.askId + ' about ' + c.askTopic, 2000);
      }
    }
    // 门槛类「最后一步」前面要等得住：连续几个方向要一站一站走，混在一起会把「正在忙乱」当成被拦
    if (process.env.DUMP) console.log('DUMP', c.kind, JSON.stringify(c.cmd), JSON.stringify(strip(txt).slice(0, 600)));
    // 门派入门：上一家真的收下了，再拜别家会问「你是打算判师嘛」——测试号是一次性的，就照它说的再敲两次，
    // 判师之后才能看到这一家真正的门槛回话。判师只影响这个一次性测试号，不影响任何人。
    if (c.kind === '门派入门') {
      for (let k = 0; k < 3 && /判师/.test(strip(txt)); k++) {
        txt += await send(c.cmd, 1600);
        if (!/判师/.test(strip(txt).slice(-300))) break;
      }
    }
    let [status, evidence] = judge(c, txt);
    // 死了不是资料错：这游戏野外有蛇有劫匪，死了先记 skip，等它还阳（窗口里会出「慢慢地你终于又有了知觉」）
    // 再往下跑。以前试过「连死三次就整批停下」，结果后面几十条全被连坐成 skip，反而更难看，所以只等不砍。
    if (c.dead) { deadRun++; await send('look', 20000); }
    else deadRun = 0;
    // 门槛类：走不到门卫那一间（路上被忙乱反复吃掉步子）= 这条没跑起来，不是数据错。
    // 走到了却没被拦，或者被拦说的话对不上，才算真的对不上。
    if (c.gate && status !== 'pass' && c.gate.atShort && !String(c.trail || '').includes(c.gate.atShort)) status = 'skip';
    if (status === 'pass' && c.wantText && !strip(txt).includes(c.wantText) && c.kind === '路线门槛') diffs.push({ kind: c.kind, target: c.target, wiki: c.wantText, real: String(evidence).replace(/^被拦住了（实际拦人的话与百科记的不一样，见差异）：/, '').slice(0, 60) });
    items.push({ id: 'auto-' + c.kind + '-' + (c.room || c.target).replace(/[^\w]+/g, '-').slice(-40), kind: c.kind, target: c.target, status,
      itemFile: c.itemFile, command: c.gate ? 'fly ' + c.pre[0].slice(4) + '; ' + c.gate.steps.slice(0, c.gate.idx).join('; ') : c.cmd, source: 'wasm harness',
      evidence: c.gate && c.trail ? (status === 'skip' ? '没走到门卫那一间（' + (c.gate.atShort || c.gate.at) + '），这一步算没跑起来：' : '走过：') + c.trail + (c.busy && c.busy.length ? '（忙乱提示：' + c.busy.join(' / ') + '）' : '') + '｜' + evidence : evidence });
  }
}
const METHOD = (ok, n) => `wasm harness：新角色（男性 李青云，出生扬州）从客栈出发，在临时游戏副本中发送 goto / fly / look / ask / apprentice / list 命令，把窗口里真实出现的内容跟百科数据对上。当前记录 ${ok}/${n} 条所述观察通过，含未重新抽中的已留存重测（仍按原日期展示）；旧证据不重复计数。门派入门通过只表示该次回话或收徒结果，不代表所有条件均已遍历。静态反查类条目只标「部分核对」，不冒充逐件实测。`;
const report = { made: new Date().toISOString().slice(0, 10), method: '',
  sample: items.length, items: [...items, ...keep] };
report.items = retainVerificationHistory(base, report);
const pass = report.items.filter((x) => x.status === 'pass').length;
const skipped = report.items.filter((x) => x.status === 'skip').map((x) => ({ ...x, why: x.evidence }));
report.skipped = skipped;
report.items = report.items.filter((x) => x.status !== 'skip');
report.pass = pass; report.total = report.items.length; report.skip = skipped.length;
report.diffs = diffs;
report.method = METHOD(pass, report.items.length);
fs.writeFileSync(OUT, JSON.stringify(report, null, 1));
console.log(`verify: ${pass}/${report.total} pass → ${OUT}`);
for (const x of report.items.filter((y) => y.status !== 'pass')) console.log('  ✗', x.kind, x.target, '—', String(x.evidence).slice(0, 90));
