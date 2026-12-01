// 江湖全景图的离线布局：把每个区域（regions 里的一块，比如「扬州」「大理」）铺成一张小地图，
// 让每个房间占一格、相邻的两个房间正好挨着，和游戏里走起来的感觉一致。
//
// 做法（纯 JS，几十毫秒算完 3000 个房间，不依赖任何绘图库）：
//   1. 建图：房间是点，出口是带方向的边（北边是上面一格，东北是右上那一格）。
//   2. 落格：从入口起，每放一间先问「已经摆好的邻居按方向说我该在哪」，取票最多的空位。
//      多数邻居都说在这，就摆这；说不拢的宁可断一条路，也不把别的路挤歪。
//      地形偏好：草原让南北向的票更重、平原沙漠让东西向的票更重（同草原会排成一条条竖路）。
//   3. 补边：已经断掉的路，如果挪一格就能接回去，就整块挪过去（束实在接不回来的路）；
//      每次只接受「净赚」的挪动，避免来回抖。
//   4. 压实：删掉整行整列都空着的行列，不改变任何相邻关系。
//
//   import { buildAtlas } from './wiki/atlas.mjs';
//   const atlas = buildAtlas(data);   // data = gen.mjs 的返回值
//
// 输出（每格 = 一个房间，坐标从 0 开始；m 是紧凑的「房间|x,y;…」串）：
//   { made, regions: { <key>: { n, t, f, r, w, h, cx, cy, k, m } } }
//     n 名字 t 地形 f 最近的飞行点 r 房间数 w/h 宽高 cx/cy 中心 k 路保留率(%) m 明细

const D8 = {
  north: [0, -1], northeast: [1, -1], east: [1, 0], southeast: [1, 1],
  south: [0, 1], southwest: [-1, 1], west: [-1, 0], northwest: [-1, -1],
};
// 上下楼、进出这种没有平面方向的：算「连着」，方向随便挑一个顺眼的
const SIDE = { northup: [0, -1], southup: [0, 1], eastup: [1, 0], westup: [-1, 0], northdown: [0, 1], southdown: [0, -1],
  eastdown: [-1, 0], westdown: [1, 0], up: [0, -1], down: [0, 1], enter: [1, 0], out: [-1, 0] };
const DIRV = { ...D8, ...SIDE };

const TER = {
  g: { n: '草原', axis: 'ns' }, p: { n: '平原', axis: 'ew' }, d: { n: '沙漠', axis: 'ew' },
  s: { n: '雪地', axis: 'ns' }, v: { n: '山谷' }, c: { n: '城镇街区' }, o: { n: '水域' }, i: { n: '室内' }, x: { n: '野外' },
};
const WATER = /水|湖|河|江|海|溪|潭|泉|池|瀑|滩|港|洲|岛|井/;
const INDOOR = /屋|房|室|厅|堂|殿|阁|楼|店|铺|栈|库|庵|祠|庙|寺|观|院|斋|帐|轩|榭|亭|厨|牢|洞|窖|廊|舍|居|庐|坊/;
function terrainOf(name) {
  if (/草原|牧|甸/.test(name)) return 'g';
  if (/雪|冰|寒/.test(name)) return 's';
  if (/沙|漠|戈壁/.test(name)) return 'd';
  if (/山|谷|峡|崖|涧|岭|峰|坡/.test(name)) return 'v';
  if (/镇|街|市|城|巷/.test(name)) return 'c';
  if (WATER.test(name)) return 'o';
  if (INDOOR.test(name)) return 'i';
  return null;
}
function regionTerrain(name, rooms, list) {
  const c = { g: 0, p: 0, d: 0, s: 0, v: 0, c: 0, o: 0, i: 0 };
  for (const f of list) {
    const t = rooms[f] ? terrainOf(rooms[f].s || '') : null;
    if (t) c[t]++; else c.p++;
  }
  const byName = terrainOf(name || '');
  if (byName && c[byName] >= c.p / 3 && byName !== 'i') return byName;
  const win = ['g', 'd', 's', 'v', 'c', 'o', 'p', 'i'].sort((a, b) => c[b] - c[a])[0];
  if (win === 'i' && c.c * 2 >= c.i) return 'c';
  return c[win] ? win : 'x';
}

function edgesOf(f, rooms) {
  const r = rooms[f];
  const out = [];
  if (!r) return out;
  for (const [d, t] of Object.entries(r.e || {})) out.push([d, t, 1]);
  for (const x of r.x || []) out.push([x.c, x.t, 0.8]);   // 特殊进出（敲门、钻洞）：算连着，方向弱一点
  return out;
}

const K = (x, y) => x + ',' + y;

function nearbyFree(x0, y0, used) {
  for (let r = 1; r < 60; r++) {
    for (let dx = -r; dx <= r; dx++) for (let dy = -r; dy <= r; dy++) {
      if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
      if (!used.has(K(x0 + dx, y0 + dy))) return [x0 + dx, y0 + dy];
    }
  }
  return [x0 + 61, y0];
}

// 2：一格一格落位
function place(region, rooms) {
  const inside = new Set(region);
  const byNode = new Map();
  for (const f of region) {
    const m = new Map();
    for (const [d, t, w] of edgesOf(f, rooms)) if (inside.has(t) && t !== f && !m.has(t)) m.set(t, [d, w]);
    byNode.set(f, m);
  }
  const pos = new Map(), used = new Set();
  const start = region[0];
  pos.set(start, [0, 0]); used.add(K(0, 0));
  const pending = new Set(region); pending.delete(start);
  while (pending.size) {
    let pick = null, bestN = -1;
    for (const f of pending) {
      let n = 0;
      for (const [t] of byNode.get(f)) if (pos.has(t)) n++;
      if (n > bestN) { bestN = n; pick = f; }
    }
    if (!pick) pick = [...pending][0];
    pending.delete(pick);
    const votes = new Map();
    for (const [t, [d, w]] of byNode.get(pick)) {
      const p = pos.get(t);
      if (!p) continue;
      const [dx, dy] = DIRV[d] || [1, 0];
      // 出口是「往 d 走能到 t」，所以 pick 应该在 t 的反方向那一格
      const k = K(p[0] - dx, p[1] - dy);
      votes.set(k, (votes.get(k) || 0) + w);
    }
    let spot = null;
    const ranked = [...votes].sort((a, b) => b[1] - a[1]);
    for (const [k] of ranked) if (!used.has(k)) { const [x, y] = k.split(',').map(Number); spot = [x, y]; break; }
    if (!spot) spot = ranked.length ? nearbyFree(...ranked[0][0].split(',').map(Number), used) : nearbyFree(0, (pos.size || 1), used);
    pos.set(pick, spot); used.add(K(spot[0], spot[1]));
  }
  return pos;
}

// 打分：路保住了几成
function measure(region, rooms, cells) {
  const inside = new Set(region);
  let tot = 0, kept = 0;
  for (const f of region) {
    const p = cells.get(f);
    if (!p) continue;
    for (const [d, t] of edgesOf(f, rooms)) {
      if (!inside.has(t) || t === f) continue;
      const q = cells.get(t);
      if (!q) continue;
      tot++;
      const [dx, dy] = DIRV[d] || [1, 0];
      if (q[0] === p[0] + dx && q[1] === p[1] + dy) kept++;
    }
  }
  const xs = [...cells.values()].map((p) => p[0]), ys = [...cells.values()].map((p) => p[1]);
  const w = Math.max(...xs) + 1, h = Math.max(...ys) + 1;
  return { tot, kept, w, h, rate: tot ? kept / tot : 1 };
}

// 3：补边——整块挪一格能接回一条断掉的路，就挪（只在净赚时接受）
function mend(region, rooms, cells) {
  const inside = new Set(region);
  const pts = region.map((f) => ({ f, x: cells.get(f)[0], y: cells.get(f)[1] }));
  const N = pts.length;
  const adj = pts.map(() => []);
  for (let i = 0; i < N; i++) for (const [d, t] of edgesOf(pts[i].f, rooms)) {
    if (!inside.has(t) || t === pts[i].f) continue;
    const j = region.indexOf(t);
    if (j >= 0) adj[i].push([j, DIRV[d] || [1, 0]]);
  }
  let cur = measure(region, rooms, cells).kept;
  const seen = new Set();
  for (let pass = 0; pass < 3; pass++) {
    for (let i = 0; i < N; i++) {
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]]) {
        // 找出「本身在正方向上、但差一格」的邻居，把这间挪过去
        let gain = 0, lose = 0;
        const nx = pts[i].x + dx, ny = pts[i].y + dy;
        for (const [j, [ex, ey]] of adj[i]) {
          const now = pts[j].x === pts[i].x + ex && pts[j].y === pts[i].y + ey;
          const after = pts[j].x === nx + ex && pts[j].y === ny + ey;
          if (!now && after) gain++;
          if (now && !after) lose++;
        }
        if (gain < 2 || gain - lose < 1) continue;
        // 目标格不能有人
        if (pts.some((p, j) => j !== i && p.x === nx && p.y === ny)) continue;
        const sig = i + ':' + nx + ',' + ny;
        if (seen.has(sig)) continue;
        seen.add(sig);
        const test = new Map(cells);
        test.set(pts[i].f, [nx, ny]);
        const m = measure(region, rooms, test);
        if (m.kept > cur + gain - lose) {
          cur = m.kept;
          pts[i].x = nx; pts[i].y = ny;
          cells.set(pts[i].f, [nx, ny]);
        }
      }
    }
  }
  return cells;
}

// 4：删掉空着的行列
function compact(cells) {
  const xs = [...new Set([...cells.values()].map((p) => p[0]))].sort((a, b) => a - b);
  const ys = [...new Set([...cells.values()].map((p) => p[1]))].sort((a, b) => a - b);
  const X = new Map(xs.map((v, i) => [v, i])), Y = new Map(ys.map((v, i) => [v, i]));
  const out = new Map();
  for (const [f, [x, y]] of cells) out.set(f, [X.get(x), Y.get(y)]);
  return out;
}

function layoutRegion(region, rooms) {
  let cells = place(region, rooms);
  cells = mend(region, rooms, cells);
  cells = compact(cells);
  const m = measure(region, rooms, cells);
  const cx = [...cells.values()].reduce((a, p) => a + p[0], 0) / region.length;
  const cy = [...cells.values()].reduce((a, p) => a + p[1], 0) / region.length;
  return { cells, w: m.w, h: m.h, cx, cy, rate: Math.round(m.rate * 100) };
}

export function buildAtlas(D) {
  const rooms = D.rooms || {}, regionsIn = D.regions || {}, flyOf = D.flyOf || {};
  const out = {};
  for (const [key, rg] of Object.entries(regionsIn)) {
    const list = rg.rooms.filter((f) => rooms[f]);
    if (list.length < 3) continue;
    // 只画连成一片的最大那块（散落的单间并进来只会占地方）
    const inside = new Set(list), seen = new Set();
    let best = [];
    for (const f of list) {
      if (seen.has(f)) continue;
      const comp = [f]; seen.add(f);
      for (let i = 0; i < comp.length; i++) for (const [, t] of edgesOf(comp[i], rooms)) if (inside.has(t) && !seen.has(t)) { seen.add(t); comp.push(t); }
      if (comp.length > best.length) best = comp;
    }
    if (best.length < 3) continue;
    const t = regionTerrain(rg.name || key, rooms, best);
    const L = layoutRegion(best, rooms);
    const fly = flyOf[key];
    out[key] = {
      n: rg.name || key, t, f: fly ? fly.fly : '', r: best.length,
      w: L.w, h: L.h, cx: +L.cx.toFixed(1), cy: +L.cy.toFixed(1), k: L.rate,
      m: best.map((f) => f + '|' + L.cells.get(f).join(',')).join(';'),
    };
  }
  return { made: new Date().toISOString().slice(0, 10), regions: out };
}

// 这一带主要住着哪些门派：每个 NPC 归到他所在房间的格子，
// 每个区域记「门派 → 占了哪些格子」。抽屉里顺手带上每个门派的固定颜色（按名字哈希，稳定）。
export function buildFamPins(data) {
  const fams = data.fams || {}, npcs = data.npcs || {};
  const out = {};
  for (const [fk, list] of Object.entries(fams)) {
    for (const f of list || []) {
      const n = npcs[f];
      const room = n && n.at && n.at[0];
      if (!room) continue;
      const m = /^\/d\/([^\/]+)\//.exec(room);
      const rk = m ? m[1] : 'other';
      if (!data.regions || !data.regions[rk]) continue;
      out[rk] = out[rk] || {};
      (out[rk][fk] = out[rk][fk] || []).push(room);
    }
  }
  return out;
}
