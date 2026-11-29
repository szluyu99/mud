// 难度热图：把「险 1–5 × 三个流派 × 四座城 × 路线」整张矩阵各跑一遍，
// 统计每个格子的通关率、平均用时、平均声望，画成一张颜色从红到绿的热图。
// 用法：
//   node ops/heatmap.mjs                          # 全矩阵（60 局，约 20 分钟）
//   node ops/heatmap.mjs --styles sword --tiers 1,2 --cities city --reps 2
//   node ops/heatmap.mjs --loop                   # 常驻：每天 04:30 跑一轮
// 环境变量：REPO=/srv/repo WWW=/srv/www-heat DATA=/srv/data PORT=8081 CONCURRENCY=16 SHARE=/share
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { spawn } from 'node:child_process';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const OPS = path.dirname(fileURLToPath(import.meta.url));
const arg = (k, d) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : d; };
const REPO = process.env.REPO || '/srv/repo';
const WWW = process.env.WWW || '/srv/www-heat';
const DATA = process.env.DATA || '/srv/data';
const PORT = +(process.env.PORT || 8081);
const CONC = +(process.env.CONCURRENCY || 16);
const SHARE = process.env.SHARE || '';
const LOOP = process.argv.includes('--loop');
const BASE = `http://127.0.0.1:${PORT}/`;

const styles = arg('--styles', 'sword,fist,blade').split(',').filter(Boolean);
const cities = arg('--cities', 'city,suzhou,hangzhou,quanzhou').split(',').filter(Boolean);
const tiers = arg('--tiers', '1,2,3,4,5').split(',').map(Number).filter((n) => n >= 1 && n <= 5);
const routes = arg('--routes', 'elite').split(',').filter(Boolean);
const reps = +(arg('--reps', 1));

const STYLE_CN = { sword: '剑客', fist: '拳师', blade: '刀客' };
const CITY_CN = { city: '扬州', suzhou: '苏州', hangzhou: '杭州', quanzhou: '泉州' };
const ROUTE_CN = { elite: '找硬茬子', rest: '歇脚', market: '逛集市', hold: '守一处', escort: '押镖' };

const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------- 构建 + 静态服务 ----------
function build() {
  if (process.env.SKIP_BUILD) { log('skip build'); return ''; }
  const t0 = Date.now();
  const rev = (spawnSync('git', ['-c', 'safe.directory=*', '-C', REPO, 'rev-parse', '--short', 'HEAD'], { encoding: 'utf8' }).stdout || '').trim();
  const b = spawnSync('node', [path.join(REPO, 'web/build.mjs'), '--out', WWW, ...(process.env.DRIVER ? ['--driver', process.env.DRIVER] : [])], { encoding: 'utf8' });
  if (b.status !== 0) throw new Error('build failed: ' + (b.stderr || b.stdout).slice(-800));
  log(`built ${rev} -> ${WWW} in ${((Date.now() - t0) / 1000).toFixed(0)}s`);
  return rev;
}

const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.png': 'image/png', '.gz': 'application/gzip', '.webmanifest': 'application/manifest+json', '.wasm': 'application/wasm' };
function serve() {
  const srv = http.createServer((req, res) => {
    let p = decodeURIComponent(req.url.split('?')[0]);
    if (p.endsWith('/')) p += 'index.html';
    const f = path.join(WWW, p);
    if (!f.startsWith(WWW) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404); res.end('not found'); return; }
    res.writeHead(200, { 'content-type': MIME[path.extname(f)] || 'application/octet-stream' });
    fs.createReadStream(f).pipe(res);
  });
  return new Promise((r) => srv.listen(PORT, '127.0.0.1', () => { log('serving', BASE); r(srv); }));
}

// ---------- 跑局 ----------
function jobs() {
  const list = [];
  let k = 0;
  for (const tier of tiers) for (const style of styles) for (const city of cities) {
    for (let r = 0; r < reps; r++) {
      const route = routes[(k++) % routes.length];
      list.push({ tier, style, city, route });
    }
  }
  return list;
}

async function runAll(list, runDir) {
  const results = new Array(list.length);
  let i = 0, done = 0;
  const t0 = Date.now();
  const worker = async () => {
    while (i < list.length) {
      const idx = i++;
      const j = list[idx];
      const tag = `${STYLE_CN[j.style] || j.style}/${CITY_CN[j.city] || j.city}/险${j.tier}/${j.route}`;
      const out = await new Promise((resolve) => {
        const cp = spawn('node', [path.join(OPS, 'play.mjs'), j.style, j.city], {
          cwd: REPO,
          env: { ...process.env, BASE, TIER: String(j.tier), ROUTE: j.route, TZ: process.env.TZ || 'Asia/Shanghai' },
        });
        let buf = '';
        const timer = setTimeout(() => cp.kill('SIGKILL'), +(process.env.JOB_TIMEOUT || 900000));
        cp.stdout.on('data', (d) => { buf += d; });
        cp.stderr.on('data', (d) => { buf += d; });
        cp.on('close', () => { clearTimeout(timer); resolve(buf); });
      });
      const line = out.trim().split('\n').filter((l) => l.startsWith('{')).pop();
      let parsed = null;
      try { parsed = line ? JSON.parse(line) : null; } catch (e) { parsed = null; }
      const rec = { ...j, ok: !!(parsed && parsed.ok), stuck: parsed && parsed.ok ? '' : ((parsed && parsed.stuck) || 'no-result'), seconds: (parsed && parsed.seconds) || 0, prestige: (parsed && parsed.prestige) || 0, tail: out.slice(-500) };
      results[idx] = rec;
      done++;
      const eta = ((Date.now() - t0) / done) * (list.length - done) / 1000;
      log(`${done}/${list.length} ${rec.ok ? '✓' : '✗'} ${tag} ${rec.seconds}s ${rec.ok ? rec.prestige + ' 声望' : rec.stuck} 剩余约 ${Math.round(eta / 60)} 分钟`);
    }
  };
  await Promise.all(Array.from({ length: Math.min(CONC, list.length) }, worker));
  return results;
}

// ---------- 汇总 ----------
function summarize(plays) {
  const cell = new Map();
  const add = (key, rec) => {
    const c = cell.get(key) || { n: 0, win: 0, secs: 0, prestige: 0, reasons: {} };
    c.n++; if (rec.ok) { c.win++; c.prestige += rec.prestige; } else c.reasons[rec.stuck] = (c.reasons[rec.stuck] || 0) + 1;
    c.secs += rec.seconds;
    cell.set(key, c);
  };
  for (const p of plays) { add(`${p.tier}|${p.style}`, p); add(`city|${p.tier}|${p.city}`, p); add(`route|${p.tier}|${p.route}`, p); }
  return cell;
}

function color(rate) {
  if (rate === null) return 'background:#2a2a2a;color:#777';
  const h = Math.round(rate * 122); // 0 红 → 122 绿
  return `background:hsl(${h} 62% 38%);color:#fff`;
}

function grid(rows, cols, cell, label, sub, keyOf) {
  let h = '<table class="grid"><tr><th></th>' + cols.map((c) => `<th>${label(c)}</th>`).join('') + '</tr>';
  for (const r of rows) {
    h += `<tr><th>${sub(r)}</th>`;
    for (const c of cols) {
      const v = cell.get(keyOf(r, c));
      if (!v) { h += '<td class="na">—</td>'; continue; }
      const rate = v.win / v.n;
      const avg = Math.round(v.secs / v.n);
      const tip = `${sub(r)} × ${label(c)}：${v.win}/${v.n} 通关，平均 ${Math.floor(avg / 60)}分${String(avg % 60).padStart(2, '0')}秒` +
        (v.win ? `，平均 ${Math.round(v.prestige / v.win)} 声望` : '') +
        (Object.keys(v.reasons).length ? `，失败：${Object.entries(v.reasons).map(([k, n]) => `${k}×${n}`).join('、')}` : '');
      h += `<td style="${color(rate)}" title="${tip}"><b>${Math.round(rate * 100)}%</b><small>${v.win}/${v.n}</small></td>`;
    }
    h += '</tr>';
  }
  return h + '</table>';
}

function html({ plays, cell, meta }) {
  const total = plays.length, win = plays.filter((p) => p.ok).length;
  const minutes = Math.round(plays.reduce((a, p) => a + p.seconds, 0) / 60);
  const fails = plays.filter((p) => !p.ok);
  const h = `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>远征难度热图 ${meta.stamp}</title>
<style>
:root{color-scheme:dark}
body{margin:0;padding:24px;background:#141414;color:#e8e8e8;font:14px/1.5 -apple-system,"PingFang SC","Microsoft YaHei",sans-serif}
h1{font-size:20px;margin:0 0 4px}h2{font-size:15px;margin:26px 0 8px;color:#cfcfcf}
.meta{color:#8a8a8a;font-size:12px;margin-bottom:16px}
.big{display:flex;gap:22px;flex-wrap:wrap;margin:12px 0 4px}
.big div{background:#1e1e1e;border:1px solid #2c2c2c;border-radius:8px;padding:10px 14px}
.big b{display:block;font-size:22px}
.grid{border-collapse:separate;border-spacing:3px}
.grid th{font-weight:500;color:#9a9a9a;font-size:12px;padding:2px 6px;white-space:nowrap}
.grid th:first-child{text-align:right;padding-right:10px}
.grid td{width:96px;height:52px;text-align:center;border-radius:6px;vertical-align:middle}
.grid td b{font-size:16px}
.grid td small{display:block;opacity:.75;font-size:11px}
td.na{background:#1b1b1b;color:#555}
table.list{border-collapse:collapse;font-size:12px;margin-top:6px}
table.list th,table.list td{border-bottom:1px solid #262626;padding:4px 10px;text-align:left;white-space:nowrap}
table.list th{color:#8a8a8a;font-weight:500}
code{background:#1e1e1e;padding:1px 5px;border-radius:4px}
.legend{margin-top:10px;color:#8a8a8a;font-size:12px}
</style></head><body>
<h1>远征难度热图</h1>
<p style="margin:0 0 6px"><a href="../mud-ops-latest.html" style="color:#7ab8ff">← 回夜间巡检报告</a></p>
<div class="meta">${meta.stamp} · 构建 <code>${meta.rev || '未拉取'}</code> · ${total} 局 · 机器占用约 ${minutes} 分钟</div>
<div class="big">
  <div><b>${Math.round((win / total) * 100)}%</b>总通关率（${win}/${total}）</div>
  <div><b>${(plays.reduce((a, p) => a + p.seconds, 0) / total / 60).toFixed(1)} 分</b>平均一局用时</div>
  <div><b>${fails.length}</b>没打通的局</div>
  <div><b>${[...new Set(plays.map((p) => p.stuck).filter((s) => s && s !== 'ok' && s !== ''))].join('、') || '无'}</b>失败原因</div>
</div>
<h2>险 1–5 × 流派（通关率 / 局数）</h2>
${grid([...new Set(plays.map((p) => p.tier))].sort(), [...new Set(plays.map((p) => p.style))], cell, (c) => STYLE_CN[c] || c, (t) => `险 ${t}`, (t, c) => `${t}|${c}`)}
<div class="legend">颜色 = 通关率（红 0% → 绿 100%），格子里的百分比是该难度的通关率，右下角是「赢/总」局数；鼠标悬停看平均用时与失败原因。</div>
<h2>险 1–5 × 城市</h2>
${grid([...new Set(plays.map((p) => p.tier))].sort(), [...new Set(plays.map((p) => p.city))], cell, (c) => CITY_CN[c] || c, (t) => `险 ${t}`, (t, c) => `city|${t}|${c}`)}
${[...new Set(plays.map((p) => p.route))].length > 1 ? `<h2>险 1–5 × 路线</h2>
${grid([...new Set(plays.map((p) => p.tier))].sort(), [...new Set(plays.map((p) => p.route))], cell, (c) => ROUTE_CN[c] || c, (t) => `险 ${t}`, (t, c) => `route|${t}|${c}`)}` : ''}
${fails.length ? `<h2>没打通的 ${fails.length} 局</h2>
<table class="list"><tr><th>流派</th><th>城市</th><th>难度</th><th>路线</th><th>用时</th><th>卡在</th></tr>
${fails.map((p) => `<tr><td>${STYLE_CN[p.style] || p.style}</td><td>${CITY_CN[p.city] || p.city}</td><td>险 ${p.tier}</td><td>${ROUTE_CN[p.route] || p.route}</td><td>${p.seconds}s</td><td>${p.stuck}</td></tr>`).join('')}
</table>` : '<h2>全部通关</h2><p>这一轮矩阵里没有失败的局。</p>'}
<h2>每一局的明细</h2>
<table class="list"><tr><th>流派</th><th>城市</th><th>难度</th><th>路线</th><th>结果</th><th>用时</th><th>声望</th></tr>
${plays.map((p) => `<tr><td>${STYLE_CN[p.style] || p.style}</td><td>${CITY_CN[p.city] || p.city}</td><td>险 ${p.tier}</td><td>${ROUTE_CN[p.route] || p.route}</td><td>${p.ok ? '✓' : '✗ ' + p.stuck}</td><td>${p.seconds}s</td><td>${p.prestige}</td></tr>`).join('')}
</table>
<div class="legend">由 ops/heatmap.mjs 生成。判定全部来自「只点玩家可见按钮」的自动跑局，不含巫师命令。</div>
</body></html>`;
  return h;
}

// ---------- 一轮 ----------
async function once() {
  const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  const runDir = path.join(DATA, 'heat', stamp);
  fs.mkdirSync(runDir, { recursive: true });
  const rev = build();
  const srv = await serve();
  const list = jobs();
  log(`矩阵：${list.length} 局（${styles.length} 流派 × ${cities.length} 城 × ${tiers.length} 难度${reps > 1 ? ` × ${reps} 次` : ''}），并发 ${CONC}`);
  const plays = await runAll(list, runDir);
  srv.close();
  const cell = summarize(plays);
  const meta = { stamp, rev, base: BASE, styles, cities, tiers, routes };
  const page = html({ plays, cell, meta });
  fs.writeFileSync(path.join(runDir, 'heatmap.html'), page);
  fs.writeFileSync(path.join(runDir, 'heatmap.json'), JSON.stringify({ meta, plays }, null, 2));
  const latest = path.join(DATA, 'heat-latest');
  try { fs.unlinkSync(latest); } catch (e) {}
  fs.symlinkSync(runDir, latest);
  const win = plays.filter((p) => p.ok).length;
  log(`完成：${win}/${plays.length} 通关，报告 ${path.join(runDir, 'heatmap.html')}`);
  if (SHARE) {
    try {
      fs.mkdirSync(SHARE, { recursive: true });
      fs.cpSync(runDir, path.join(SHARE, 'mud-heat-' + stamp), { recursive: true });
      fs.writeFileSync(path.join(SHARE, 'mud-heat-latest.html'),
        `<!doctype html><meta charset="utf-8"><meta http-equiv="refresh" content="0;url=mud-heat-${stamp}/heatmap.html">` +
        `<p><a href="mud-heat-${stamp}/heatmap.html">打开最新热图</a>`);
      const keep = fs.readdirSync(SHARE).filter((n) => /^mud-heat-\d/.test(n)).sort().slice(0, -7);
      for (const n of keep) fs.rmSync(path.join(SHARE, n), { recursive: true, force: true });
    } catch (e) { log('share 失败', String(e).slice(0, 120)); }
  }
  return { runDir, plays };
}

if (LOOP) {
  const at = (process.env.HEAT_AT || '04:30').split(':').map(Number);
  const nextRun = () => { const d = new Date(); d.setHours(at[0], at[1], 0, 0); if (d <= new Date()) d.setDate(d.getDate() + 1); return d; };
  let next = nextRun();
  log(`常驻：下一次 ${next.toLocaleString('zh-CN')}`);
  for (;;) {
    await sleep(Math.max(1000, next - Date.now()));
    try { await once(); } catch (e) { log('这一轮失败：', String(e).slice(0, 300)); }
    next = nextRun();
    log(`下一次 ${next.toLocaleString('zh-CN')}`);
  }
} else {
  const { plays } = await once();
  process.exit(plays.filter((p) => p.ok).length ? 0 : 1);
}
