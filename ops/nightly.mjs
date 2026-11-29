// 开发机常驻任务：拉最新代码 → 构建站点 → 起本地服务 → 界面巡检 + 远征跑局 → 出报告。
// 用法：
//   node ops/nightly.mjs --mode quick     只跑一遍快速检查（约 1 分钟）
//   node ops/nightly.mjs --mode full      全量（约 15 分钟）
//   node ops/nightly.mjs --loop           常驻：每天 03:30 跑 full，其余时间待着
// 环境变量：REPO=/repo  WWW=/www  DATA=/data  PORT=8080  CONCURRENCY=6  SHARE=（可选，报告另存一份）
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const arg = (k, d) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : d; };
let MODE = arg('--mode', 'quick');
const LOOP = process.argv.includes('--loop');
// 三个目录放在同一个挂载点下面（/srv 是宿主 /ssd1/mud-ops）；不要把 /srv/www 单独挂载，
// 构建脚本会先 rmdir 输出目录，挂载点删不掉会 EBUSY。
const REPO = process.env.REPO || '/srv/repo';
const WWW = process.env.WWW || '/srv/www';
const DATA = process.env.DATA || '/srv/data';
const PORT = +(process.env.PORT || 8080);
const CONC = +(process.env.CONCURRENCY || 6);
// 本地服务把 WWW 直接挂在根上（线上才是 /mud/ 前缀）
const BASE = `http://127.0.0.1:${PORT}/`;
const RUNS = path.join(DATA, 'runs');
// 子进程用本脚本所在目录（容器里是 /opt/runner/ops，这样 playwright-core 才解析得到）
const OPS = path.dirname(fileURLToPath(import.meta.url));

const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
const runDir = path.join(RUNS, stamp);
fs.mkdirSync(runDir, { recursive: true });
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------- 1. 拉代码 + 构建 ----------
function refresh() {
  if (process.env.SKIP_BUILD) { log('skip build'); return { built: false }; }
  const t0 = Date.now();
  const git = (args) => spawnSync('git', ['-c', 'safe.directory=*', '-C', REPO, ...args], { encoding: 'utf8' });
  const isRepo = fs.existsSync(path.join(REPO, '.git'));
  let rev = '';
  if (isRepo) {
    const pull = git(['pull', '--ff-only']);
    log('git pull:', ((pull.stdout || '').trim().split('\n')[0] || (pull.stderr || '').trim().slice(0, 120) || '已是最新'));
    rev = (git(['rev-parse', '--short', 'HEAD']).stdout || '').trim();
  } else log(`注意：${REPO} 不是 git 仓库，跳过拉取`);
  const b = spawnSync('node', [path.join(REPO, 'web/build.mjs'), '--out', WWW, ...(process.env.DRIVER ? ['--driver', process.env.DRIVER] : [])], { encoding: 'utf8' });
  if (b.status !== 0) throw new Error('build failed: ' + (b.stderr || b.stdout).slice(-800));
  log(`built ${rev} -> ${WWW} in ${((Date.now() - t0) / 1000).toFixed(0)}s`);
  return { built: true, rev };
}

// ---------- 2. 静态服务（测试都在本机跑，不占办公网端口） ----------
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.png': 'image/png', '.gz': 'application/gzip', '.webmanifest': 'application/manifest+json', '.wasm': 'application/wasm' };
function serve() {
  const srv = http.createServer((req, res) => {
    let p = decodeURIComponent(req.url.split('?')[0]);
    if (p.startsWith('/reports/')) { p = path.join(DATA, 'runs', p.slice('/reports/'.length)); }
    else p = path.join(WWW, p);
    if (p.endsWith('/')) p += 'index.html';
    const f = p;
    if (!(f.startsWith(WWW) || f.startsWith(path.join(DATA, 'runs'))) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404); res.end('not found'); return; }
    res.writeHead(200, { 'content-type': MIME[path.extname(f)] || 'application/octet-stream' });
    fs.createReadStream(f).pipe(res);
  });
  return new Promise((r) => srv.listen(PORT, '127.0.0.1', () => { log('serving', BASE); r(srv); }));
}

// ---------- 3. 任务 runner：每个任务一个子进程，超时能杀 ----------
async function runJobs(jobs, tag) {
  const results = [];
  let i = 0;
  const worker = async () => {
    while (i < jobs.length) {
      const job = jobs[i++];
      const t0 = Date.now();
      const out = await new Promise((resolve) => {
        const cp = spawn(job.cmd[0], job.cmd.slice(1), { cwd: REPO, env: { ...process.env, ...(job.env || {}) } });
        let buf = '';
        const timer = setTimeout(() => { cp.kill('SIGKILL'); }, job.timeout || 600000);
        cp.stdout.on('data', (d) => { buf += d; });
        cp.stderr.on('data', (d) => { buf += d; });
        cp.on('close', (code) => { clearTimeout(timer); resolve({ code, buf }); });
      });
      const secs = Math.round((Date.now() - t0) / 1000);
      let parsed = null;
      const jsonLine = out.buf.trim().split('\n').filter((l) => l.startsWith('{')).pop();
      if (jsonLine) { try { parsed = JSON.parse(jsonLine); } catch (e) { /* 不是 JSON 就算了 */ } }
      const okCodes = job.okCodes || [0];
      results.push({ ...job.meta, code: out.code, ok: okCodes.includes(out.code), secs, parsed, tail: out.buf.slice(-700) });
      log(` ${tag} ${okCodes.includes(out.code) ? 'ok ' : 'FAIL'} ${JSON.stringify(job.meta)} ${secs}s`);
      if (job.onDone) job.onDone(out, parsed);
    }
  };
  await Promise.all(Array.from({ length: Math.min(CONC, jobs.length) }, worker));
  return results;
}

// ---------- 4. 巡检任务表 ----------
const SIZES = { quick: ['390x844'], full: ['320x568', '360x640', '390x700', '390x844', '414x896', '430x932', '768x1024'] }[MODE === 'full' ? 'full' : 'quick'];
const GAMES = (process.env.GAMES || 'zjmud,zjrogue').split(',');
function inspectJobs() {
  const jobs = [];
  for (const g of GAMES) for (const s of SIZES) {
    const out = path.join(runDir, `inspect_${g}_${s}`);
    jobs.push({
      cmd: ['node', path.join(OPS, 'inspect.mjs'), '--site', BASE, '--games', g, '--sizes', s, '--out', out, ...(MODE === 'full' ? [] : ['--quick'])],
      meta: { stage: 'inspect', game: g, size: s, out }, timeout: 900000,
    });
  }
  return jobs;
}

// ---------- 5. 跑局任务表（纯按钮通关） ----------
function playJobs() {
  const plan = MODE === 'full'
    ? [
      { style: 'sword', city: 'city', tier: 2, route: 'elite' },
      { style: 'blade', city: 'suzhou', tier: 3, route: 'hold' },
      { style: 'fist', city: 'hangzhou', tier: 3, route: 'escort' },
      { style: 'sword', city: 'quanzhou', tier: 2, route: 'market' },
      { style: 'blade', city: 'city', tier: 4, route: 'elite' },
      { style: 'fist', city: 'city', tier: 5, route: 'rest' },
    ]
    : [{ style: 'sword', city: 'city', tier: 2, route: 'elite' }];
  return plan.map((p) => ({
    cmd: ['node', path.join(OPS, 'play.mjs'), p.style, p.city],
    env: { BASE, TIER: String(p.tier), ROUTE: p.route },
    meta: { stage: 'play', ...p }, timeout: 1500000,
  }));
}

// ---------- 5.5 LPC 编译巡检（全量模式才跑，逐文件 lpcc，抓语法/继承错误） ----------
const LINT_ALLOW = [/^adm\/daemons\/network\//, /^adm\/daemons\/versiond\.c$/, /^shadow\/telnet\.c$/, /^adm\/daemons\/payd\.c$/];
function lintJobs() {
  if (MODE !== 'full') return [];
  // 默认只编译 zjmud；zjrogue 的 overlay 里 forward 声明比较多，lpcc 会成片误报
  return (process.env.LINT_GAMES || 'zjmud').split(',').map((g) => ({
    cmd: ['node', path.join(OPS, 'lint.mjs'), '--lib', path.join(REPO, 'games', g, 'mudlib'), '--compose', g === 'zjmud' ? '' : 'zjmud,' + g,
      '--driver', process.env.DRIVER || path.join(REPO, 'web/driver'), '--jobs', String(Math.min(24, CONC * 4)),
      '--out', path.join(runDir, `lint_${g}.json`)].filter((x, idx, a) => !(x === '--compose' && a[idx + 1] === '')),
    meta: { stage: 'lint', game: g }, okCodes: [0, 1], timeout: 1800000,
  }));
}

// ---------- 6. 线上探活（GitHub Pages 那份） ----------
async function prodCanary() {
  // 线上那份（GitHub Pages）探活：用 curl，代理走 PROD_PROXY（容器里直连不出去）
  const urls = ['https://szluyu99.github.io/mud/', 'https://szluyu99.github.io/mud/zjmud/', 'https://szluyu99.github.io/mud/zjrogue/mudlib.bin.gz'];
  const proxy = process.env.PROD_PROXY || '';
  const out = [];
  for (const u of urls) {
    const t0 = Date.now();
    const args = ['-sS', '-o', '/dev/null', '-I', '-L', '--max-time', '25', '-w', '%{http_code} %{size_download}', ...(proxy ? ['-x', proxy] : []), u];
    const r = spawnSync('curl', args, { encoding: 'utf8' });
    const [code, len] = (r.stdout || '').trim().split(' ');
    out.push({ url: u, status: +code || 0, ms: Date.now() - t0, len: len || '', ...(r.status !== 0 ? { error: (r.stderr || '').trim().slice(0, 120) } : {}) });
  }
  log('prod canary', out.map((o) => o.status || 'ERR').join(','));
  return out;
}

function readBaseline(game) {
  try { return JSON.parse(fs.readFileSync(path.join(DATA, 'lint-baseline', game + '.json'), 'utf8')); } catch (e) { return []; }
}
function saveBaseline(game, bad) {
  const dir = path.join(DATA, 'lint-baseline');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, game + '.json'), JSON.stringify([...new Set(bad)].sort(), null, 1));
}

// ---------- 7. 汇总报告 ----------
function report(ctx) {
  const bad = [];
  for (const r of ctx.inspects) {
    const j = r.parsed;
    if (r.code !== 0) bad.push(`${r.game} ${r.size} 巡检失败（退出码 ${r.code}）`);
    for (const p of (j?.problems || [])) bad.push(p);
  }
  for (const r of ctx.plays) {
    const j = r.parsed;
    if (!j?.ok) bad.push(`${r.style} ${r.city} 险${r.tier} ${r.route} 没打通：${j?.stuck || '异常'}（${j?.seconds}s）`);
  }
  for (const r of ctx.lints) {
    const j = r.parsed || {};
    if (!r.parsed) { bad.push(`${r.game} 编译巡检没跑起来（退出码 ${r.code}）：${(r.tail || '').slice(-120)}`); continue; }
    const fresh = (j.bad || []).filter((b) => !LINT_ALLOW.some((re) => re.test(b.file)));
    const base = readBaseline(r.game);
    for (const b of fresh) if (!base.includes(b.file)) bad.push(`${r.game} 编译不过：${b.file} ${b.err.slice(0, 120)}`);
  }
  for (const c of ctx.prod) if (c.status !== 200) bad.push(`线上 ${c.url} 返回 ${c.status || c.error}`);

  const shot = (r) => {
    const dir = r.out;
    try {
      const f = fs.readdirSync(dir).filter((n) => n.endsWith('.png')).map((n) => path.join(dir, n));
      return f[0] ? path.basename(dir) + '/' + path.basename(f[0]) : '';
    } catch (e) { return ''; }
  };
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const html = `<!DOCTYPE html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>MUD 夜间巡检 ${ctx.when}</title><style>
body{margin:0;background:#111;color:#ddd;font:14px/1.6 system-ui,sans-serif}main{max-width:980px;margin:0 auto;padding:24px 16px}
h1{font-size:19px;margin:0 0 4px}h2{font-size:15px;margin:26px 0 8px;color:#9cf}
.mut{color:#888;font-size:12px}.ok{color:#6d6}.bad{color:#f77}
table{width:100%;border-collapse:collapse;font-size:13px}td,th{padding:5px 6px;border-bottom:1px solid #262626;text-align:left}
.shots{display:grid;grid-template-columns:repeat(auto-fill,minmax(150px,1fr));gap:8px}
.shots figure{margin:0}.shots img{width:100%;border:1px solid #333;border-radius:4px}
code{background:#1b1b1b;padding:1px 4px;border-radius:3px;font-size:12px}
</style></head><body><main>
<h1>MUD 夜间巡检 <span class="mut">${esc(ctx.when)} · ${esc(ctx.rev || '')} · 模式 ${esc(MODE)}</span></h1>
<p class="mut" style="margin:0 0 8px"><a href="../mud-heat-latest.html" style="color:#7ab8ff">难度热图（险 1–5 × 流派 × 城）</a></p>
<div class="${bad.length ? 'bad' : 'ok'}">${bad.length ? bad.length + ' 个问题' : '全部通过'}</div>
${bad.length ? '<ul>' + bad.map((b) => `<li>${esc(b)}</li>`).join('') + '</ul>' : ''}
<h2>界面巡检（方向九宫格 / 快捷面板）</h2>
<table><tr><th>游戏</th><th>尺寸</th><th>状态</th><th>格底</th><th>面板顶</th><th>页高</th><th>结论</th><th>截图</th></tr>
${ctx.inspects.map((r) => { const j = r.parsed || {}; const res = j.results?.[0] || {}; const cells = res.cells || []; return `<tr><td>${esc(r.game)}</td><td>${esc(r.size)}</td><td>${esc(res.st || '')}</td><td>${cells.length ? Math.max(...cells.map((c) => c.bottom)) : '-'}</td><td>${res.cmds ? res.cmds.y : '-'}</td><td>${res.docH || '-'}</td><td class="${r.code === 0 ? 'ok' : 'bad'}">${r.code === 0 ? '通过' : '有问题'}</td><td>${shot(r) ? `<a href="${shot(r)}">图</a>` : ''}</td></tr>`; }).join('')}
</table>
<h2>LPC 编译巡检</h2>
<table><tr><th>mudlib</th><th>文件</th><th>通过</th><th>不过</th><th>新增</th><th>耗时</th></tr>
${(ctx.lints || []).map((r) => { const j = r.parsed || {}; const fresh = (j.bad || []).filter((b) => !LINT_ALLOW.some((re) => re.test(b.file))); const base = readBaseline(r.game); const added = fresh.filter((b) => !base.includes(b.file)); return `<tr><td>${esc(r.game)}</td><td>${j.files || '-'}</td><td>${j.ok || '-'}</td><td class="${fresh.length ? 'bad' : 'ok'}">${j.ok ? fresh.length : '-'}</td><td>${added.length}</td><td>${Math.round((j.ms || 0) / 1000)}s</td></tr>`; }).join('') || '<tr><td colspan="6" class="mut">快速模式不跑</td></tr>'}
</table>
${(ctx.lints || []).flatMap((r) => { const j = r.parsed || {}; const base = readBaseline(r.game); return (j.bad || []).filter((b) => !LINT_ALLOW.some((re) => re.test(b.file)) && !base.includes(b.file)).map((b) => `<div class="bad"><code>${esc(b.file)}</code> ${esc(b.err)}</div>`); }).join('')}
<h2>远征跑局（只点按钮）</h2>
<table><tr><th>流派</th><th>城市</th><th>难度</th><th>路线</th><th>结果</th><th>用时</th><th>声望</th></tr>
${ctx.plays.map((r) => { const j = r.parsed || {}; return `<tr><td>${esc(r.style)}</td><td>${esc(r.city)}</td><td>险${esc(r.tier)}</td><td>${esc(r.route)}</td><td class="${j.ok ? 'ok' : 'bad'}">${j.ok ? '通关' : esc(j.stuck || '失败')}</td><td>${j.seconds || '-'}s</td><td>${j.prestige || 0}</td></tr>`; }).join('')}
</table>
<h2>线上探活</h2>
<table><tr><th>URL</th><th>状态</th><th>耗时</th></tr>
${ctx.prod.map((c) => `<tr><td><code>${esc(c.url)}</code></td><td class="${c.status === 200 ? 'ok' : 'bad'}">${c.status || esc(c.error)}</td><td>${c.ms || '-'}ms</td></tr>`).join('')}
</table>
<h2>截图</h2><div class="shots">
${ctx.inspects.map((r) => { const s = shot(r); return s ? `<figure><img src="${s}" loading="lazy"><figcaption class="mut">${esc(r.game)} ${esc(r.size)}</figcaption></figure>` : ''; }).join('')}
</div>
<p class="mut">数据：<code>${esc(DATA)}/runs/${esc(stamp)}</code></p>
</main></body></html>`;
  const sum = { when: ctx.when, mode: MODE, rev: ctx.rev, problems: bad, lints: (ctx.lints || []).map(({ tail, ...r }) => r), inspects: ctx.inspects.map(({ tail, buf, ...r }) => r), plays: ctx.plays, prod: ctx.prod };
  fs.writeFileSync(path.join(runDir, 'report.html'), html);
  fs.writeFileSync(path.join(runDir, 'summary.json'), JSON.stringify(sum, null, 1));
  // 最新的软链；旧的运行目录只留最近 14 次
  const latest = path.join(DATA, 'latest');
  try { fs.unlinkSync(latest); } catch (e) {}
  fs.symlinkSync(runDir, latest);
  if (process.env.SHARE) {
    try {
      fs.mkdirSync(path.join(process.env.SHARE), { recursive: true });
      fs.cpSync(runDir, path.join(process.env.SHARE, 'mud-ops-' + stamp), { recursive: true });
      // latest 只做跳转，指向带截图的那一份（直接平铺复制 html 会让截图相对路径失效）
      fs.writeFileSync(path.join(process.env.SHARE, 'mud-ops-latest.html'),
        `<!doctype html><meta charset="utf-8"><meta http-equiv="refresh" content="0;url=mud-ops-${stamp}/report.html">` +
        `<p><a href="mud-ops-${stamp}/report.html">打开最新一轮巡检报告</a>`);
      // 分享目录也只留最近 7 次
      const keep = fs.readdirSync(process.env.SHARE).filter((n) => /^mud-ops-\d/.test(n)).sort().slice(0, -7);
      for (const n of keep) fs.rmSync(path.join(process.env.SHARE, n), { recursive: true, force: true });
    } catch (e) { log('share 失败', String(e).slice(0, 120)); }
  }
  try {
    const old = fs.readdirSync(RUNS).filter((n) => n !== stamp).sort().slice(0, -14);
    for (const n of old) fs.rmSync(path.join(RUNS, n), { recursive: true, force: true });
  } catch (e) { log('清理旧运行失败', String(e).slice(0, 100)); }
  log(`report: ${path.join(runDir, 'report.html')}`);
  return bad;
}

// ---------- 8. 一轮 ----------
async function once() {
  const t0 = Date.now();
  const { built, rev } = refresh();
  const srv = await serve();
  let inspects = [], lints = [], plays = [], prod = [];
  try {
    inspects = await runJobs(inspectJobs(), 'inspect');
    lints = await runJobs(lintJobs(), 'lint');
    for (const r of lints) if (r.parsed?.bad) saveBaseline(r.game, r.parsed.bad.map((b) => b.file));
    plays = await runJobs(playJobs(), 'play');
    prod = await prodCanary();
  } finally { srv.close(); }
  const bad = report({ when: new Date().toISOString(), rev, inspects, lints, plays, prod });
  log(`本轮结束：${bad.length} 个问题，${((Date.now() - t0) / 1000 / 60).toFixed(1)} 分钟，产物 ${runDir}`);
  return bad.length;
}

if (LOOP) {
  // 起来先跑一轮快速检查（确认环境是好的），之后每天 03:30 跑全量
  MODE = process.env.LOOP_FIRST_FULL ? 'full' : 'quick';
  for (let round = 0; ; round++) {
    const bad = await once().catch((e) => { log('本轮异常', e.message); return 1; });
    MODE = 'full';
    const now = new Date();
    const next = new Date(now);
    next.setHours(3, 30, 0, 0);
    if (next <= now) next.setDate(next.getDate() + 1);
    const ms = next - now;
    log(`下一轮 ${next.toLocaleString('zh-CN')}（${(ms / 3600000).toFixed(1)} 小时后）；上一轮问题数 ${bad}`);
    await sleep(ms);
  }
} else {
  const bad = await once();
  process.exit(bad ? 1 : 0);
}
