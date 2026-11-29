// LPC 编译巡检：用 fluffos 自带的 lpcc 把 mudlib 里每个 .c 单独编译一遍，抓语法/继承/包含错误。
// 用法：node ops/lint.mjs --lib games/zjmud/mudlib --driver <fluffos-wasm 目录> [--compose zjmud,zjrogue] [--out lint.json] [--jobs 16]
// 说明：work 目录是 mudlib 的临时副本；副本里会把 /adm/daemons/payd.c 换成桩
//      （它用的 socket_create 在 lpcc 这个精简构建里没有，会让每个文件都报同一条错）。
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';

const arg = (k, d) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : d; };
const SRC = path.resolve(arg('--lib', 'games/zjmud/mudlib'));
const COMPOSE = arg('--compose', '');
const DRIVER = path.resolve(arg('--driver', process.env.DRIVER || '../mud-wasm/fluffos-wasm'));
const OUT = arg('--out', '');
const JOBS = +(arg('--jobs', process.env.JOBS || Math.min(24, os.cpus().length)));
const SKIP = /^\/(data|log|backup|tmp|bin)\//;
const STUB_PAYD = 'void create(){}\nvoid setup(){}\n';

// mudlib 临时副本（组合：后一个覆盖前一个，和 web/build.mjs 里 zjrogue = zjmud + overlay 一致）
const WORK = path.join(os.tmpdir(), 'lint-' + (COMPOSE || path.basename(SRC)));
fs.rmSync(WORK, { recursive: true, force: true });
fs.mkdirSync(WORK, { recursive: true });
for (const g of (COMPOSE ? COMPOSE.split(',') : [SRC])) {
  fs.cpSync(COMPOSE ? path.resolve('games', g, 'mudlib') : SRC, WORK, { recursive: true });
}
const PAYD = path.join(WORK, 'adm/daemons/payd.c');
if (fs.existsSync(PAYD)) fs.writeFileSync(PAYD, STUB_PAYD);
fs.mkdirSync(path.join(WORK, 'log'), { recursive: true });
fs.writeFileSync(path.join(WORK, 'config.lint'), `name : lint
mudlib directory : .
log directory : ./log
include directories : /include
master file : /adm/single/master
simulated efun file : /adm/single/simul_efun
global include file : <globals.h>
maximum evaluation cost : 990000000
maximum inherit chain size : 30
`);

function walk(dir, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) { if (!SKIP.test('/' + path.relative(WORK, p) + '/')) walk(p, out); }
    else if (e.name.endsWith('.c')) out.push(p);
  }
  return out;
}

const files = walk(WORK).sort();
const t0 = Date.now();
const bad = [];
let i = 0, done = 0;
const isErr = (l) => /\d+:\d+: error:|error: Undefined|Fail to load object/.test(l) && !/short_string|F_EFUN|dumping|trace_lpcc|Uncollected/.test(l);

function compileOne(f) {
  return new Promise((resolve) => {
    const rel = path.relative(WORK, f);
    const cp = spawn('node', [path.join(DRIVER, 'lpcc.js'), 'config.lint', rel], { cwd: WORK });
    let buf = '';
    cp.stdout.on('data', (d) => { buf += d; });
    cp.stderr.on('data', (d) => { buf += d; });
    const timer = setTimeout(() => cp.kill('SIGKILL'), 60000);
    cp.on('close', () => {
      clearTimeout(timer);
      const errs = [...new Set(buf.split('\n').filter(isErr).map((l) => l.trim()))];
      if (errs.length) bad.push({ file: rel, err: errs.slice(0, 3).join(' | ').slice(0, 400) });
      resolve();
    });
  });
}

async function worker() {
  while (i < files.length) {
    const f = files[i++];
    await compileOne(f);
    if (++done % 1000 === 0) process.stderr.write(`  ${done}/${files.length}\n`);
  }
}
await Promise.all(Array.from({ length: JOBS }, worker));

const res = { lib: COMPOSE || path.relative(process.cwd(), SRC), files: files.length, jobs: JOBS, ok: files.length - bad.length, bad, ms: Date.now() - t0 };
console.log(JSON.stringify(res));
if (OUT) fs.writeFileSync(OUT, JSON.stringify(res, null, 1));
process.exit(bad.length ? 1 : 0);
