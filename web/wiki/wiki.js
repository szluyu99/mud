// Offline wiki page: one shared page, data per game in <game>.json (made by web/wiki/gen.mjs).
// Routes live in location.hash so the page works offline from the service-worker cache.
(function () {
  'use strict';
  const GAMES = window.WIKI_GAMES || [];
  const qs = new URLSearchParams(location.search);
  let game = qs.get('g') || 'zjmud';
  if (GAMES.length && !GAMES.some((g) => g.id === game)) game = GAMES[0].id;
  let D = null;
  const $ = (s) => document.querySelector(s);
  const main = $('main');
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  // 实测证据是终端抓屏：去掉颜色标记和「$5,5,28,45#」这类客户端菜单码，只留玩家能读的文字
  const evText = (s) => String(s == null ? '' : s)
    .replace(/\x1b\[[0-9;]*[A-Za-z]/g, '').replace(/\$[A-Z]{2,}\$/g, '').replace(/\$U\$/g, '')
    .replace(/\$sp#/g, ' ').replace(/\$zj#/g, '\n').replace(/\$\d[\d,]*#[\s\S]*$/, '')
    // 有些旧记录里状态栏前面没有 $5,5,28,45# 标记，直接从「名字:血/血:#颜色║气血」截到结尾
    .replace(/\n?\s*[^\s:]{1,12}:\d+\/\d+(?::#[0-9A-Fa-f]{6,8}|:║)[\s\S]*$/, '').replace(/#\d+\b/g, '')
    .replace(/\\n/g, ' ').replace(/[ \t]{2,}/g, ' ').trim();
  const enc = encodeURIComponent;
  const link = (kind, key, text) => '<a href="#/' + kind + '/' + enc(key) + '">' + esc(text) + '</a>';

  // ---------- names ----------
  const skName = (id) => (D.skills[id] ? D.skills[id].name : id);
  const npcName = (f) => (D.npcs[f] ? D.npcs[f].name : f.split('/').pop());
  const itemName = (f) => (D.items[f] ? D.items[f].name : f.split('/').pop());
  const roomName = (f) => (D.rooms[f] ? (D.rooms[f].s2 || D.rooms[f].s) : f.split('/').pop());
  const regionOf = (f) => f.split('/')[2] || '';
  const regionName = (k) => (D.regions[k] ? D.regions[k].name : k);
  // mapd.c 里没登记中文名的区域（lunjian、fuben 等）name 就是目录名，
  // 直接拼出来是「lunjian·华山之巅」这种给玩家看很怪的东西，这时只写房间名。
  const regionPrefix = (k) => (D.regions[k] && D.regions[k].name && D.regions[k].name !== k && D.regions[k].name[0] !== '/' ? D.regions[k].name + '·' : '');
  const roomLabel = (f) => regionPrefix(regionOf(f)) + roomName(f);

  // 师父／成员表里的位置：固定房间之外，随机刷新和源码里的出现方式也要写出来；
  // 不能因为没算到路线就写成「走不到」，也不能让随机刷新的人显示成没有位置。
  const npcPlace = (n) => {
    if (!n) return '';
    if ((n.at || []).length) return roomLink(n.at[0]);
    if ((n.randAt || []).length) return '<span class="muted">随机刷新：</span>' + roomLink(n.randAt[0]) + (n.randAt.length > 1 ? ' 等 ' + n.randAt.length + ' 间' : '');
    if ((n.orig || []).length) return '<span class="muted">出现方式：' + esc(origLabel(n.orig[0][0], n.orig[0][3])) + '</span>';
    return '';
  };
  // 出处里的 mk 是「引用者明确写了 new/clone_object」；随机刷新用房间的 objects 表，不在 mk 里，要看 randAt。
  const npcHasMk = (n) => (n.orig || []).some((o) => o[3]);
  const npcPlaceText = (n) => {
    if (!n) return '';
    if ((n.at || []).length) return roomLabel(n.at[0]);
    if ((n.randAt || []).length) return '随机刷新：' + roomLabel(n.randAt[0]) + (n.randAt.length > 1 ? ' 等 ' + n.randAt.length + ' 间' : '');
    if ((n.orig || []).length) return npcHasMk(n) ? '有生成调用：' + origLabel(n.orig[0][0], n.orig[0][3]) : '仅在源码中被提到';
    return '没有固定位置';
  };
  const npcWhereNote = (n, spawn, noEntry) => {
    if (!n || (n.at || []).length) return '';
    const hasR = (n.randAt || []).length, hasO = (n.orig || []).length;
    if (noEntry) return '<div class="note">没有固定站位；<b>本版没有识别到出现入口（源码核对）</b>：' + noEntry + '</div>';
    if (spawn) return '<div class="note">没有固定站位；<b>怎么出现（源码核对）</b>：' + spawn + '</div>';
    if (hasR) return '<div class="note">没有固定位置；下面这些房间每次加载会随机刷出其中之一。' + (hasO ? '源码里另有提到他的地方，列在下面。' : '') + '</div>';
    if (hasO) return npcHasMk(n)
      ? '<div class="note">没有固定位置；下面标「生成」的文件里明确调用了 <code>new</code>／<code>clone_object</code> 创建他，触发条件看对应文件。</div>'
      : '<div class="note">没有固定位置；下面文件只是提到他（问话、条件或剧情），没有识别到创建他的调用，不能据此确定出现方式。</div>';
    return '<div class="note">当前位置和生成线索尚未解析到，不能据此断定人物不会出现。还需核对动态创建、继承或其他入口。</div>';
  };
  const nearOrSpot = (n, e) => e ? nearText(e) : ((n && (n.at || []).length) ? '走不到' : '无固定位置');

  // 别处的「送人」动作：NPC 让你说句话、房间让你做个动作，就把你挪进去了
  const howOf = (e) => {
    const npc = (D.npcs || {})[e.f];
    const isRoom = !!(D.rooms || {})[e.f];
    const nm = npc ? npc.name : (isRoom ? roomLink(e.f) : '<code>' + esc(e.f.split('/').pop()) + '</code>');
    if (e.k === 'open') return '跟 ' + nm + ' 打过招呼，他会开出一条往' + (DIRS[e.a] || e.a) + '的路';
    if (npc) {
      if (e.k === 'ask') return '对 ' + nm + ' 说 ' + e.a;
      if (e.k === 'do') return '找 ' + nm + ' 用 <code>' + esc(e.a) + '</code>';
      return '找 ' + nm + ' 带进去';
    }
    if (!isRoom) return '用 <code>' + esc(e.a || '?') + '</code> 动 ' + nm;
    return '从 ' + nm + ' ' + (e.a ? '用 <code>' + esc(e.a) + '</code>' : '触发') + ' 进去';
  };
  const howIn = (f) => ((D.howIn || {})[f] || []).map(howOf);
  // 不是走过去的地方：比武场由 daemon 安排、阴曹地府是死后安置、副本靠动态生成
  const arrOf = (e) => {
    const nm = '<code>' + esc(e.f.split('/').pop()) + '</code>';
    if (e.k === 'daemon') return '由 ' + nm + ' 安排进场，不是走过去的';
    if (e.k === 'startroom') return '死后（或在阴曹地府重新登录）落在这里';
    return '副本：由 ' + nm + ' 按需生成';
  };
  const arrIn = (f) => ((D.arranged || {})[f] || []).map(arrOf);
  // 源码里写了这扇门，但资料里的出口表没它 —— 多半要靠门派、等级、钥匙之类才开
  const gateIn = (f) => ((D.gated || {})[f] || []).map((e) => {
    const bits = [];
    const cmd = (e.c || '').replace(/^do_/, '');
    if (cmd) bits.push('先 <code>' + esc(cmd) + '</code>');
    if (e.r && e.r.length) bits.push(e.r.join('、'));
    return '从 ' + roomLink(e.f) + ' 往' + (DIRS[e.d] || e.d) + (bits.length ? '：' + bits.join('，') : '（资料里没写清条件）');
  });
  // gated 是按「目标房间」存的，这里反过来建个「从哪间屋出去」的索引
  let GOUT = null;
  const goutOf = (f) => {
    if (!GOUT) {
      GOUT = new Map();
      for (const [to, list] of Object.entries(D.gated || {})) {
        for (const e of (list || [])) {
          if (!GOUT.has(e.f)) GOUT.set(e.f, []);
          GOUT.get(e.f).push({ to, d: e.d, c: e.c, r: e.r || [] });
        }
      }
    }
    return GOUT.get(f) || [];
  };
  let ARENA = null;
  const arenaIn = (f) => {
    if (!ARENA) ARENA = new Set((D || {}).arena || []);
    return ARENA.has(f) ? ['门派竞技场：在自己门派报名，每周固定时段到点自动进场'] : [];
  };
  // 「东西从哪来」小结：卖/身上/掉/开
  const WHERE_OF = (i, f) => {
    const w = [];
    if (i.sold.length) w.push('卖'); if (i.carried.length) w.push('身上');
    if (i.drop && i.drop.length) w.push('掉'); if (i.inner && i.inner.length) w.push('开');
    if ((i.randFound || []).length) w.push('随机刷出');
    if (i.randRoom) w.push('随机产出');
    if (i.randNpc) w.push('随机给');
    if (i.askGive) w.push('问话给');
    if (i.storyGive) w.push('剧情给');
    if (i.roomAct) w.push('房间机关');
    if (i.eventGift) w.push('活动发放');
    if (i.boxGive) w.push('宝箱开出');
    if (i.gemMake) w.push('宝石合成');
    else if (i.gemFrom) w.push('宝石产出');
    if ((i.fishAt || []).length) w.push('钓鱼');
    if (i.partOf) w.push('分割获得');
    if (i.pointsShop) w.push('积分兑换');
    if (i.questSpawn) w.push('任务生成');
    if (i.dailyGift) w.push('连续签到');
    if (i.planBuy) w.push('计划购买');
    if (i.marryGift) w.push('婚礼赠送');
    if (i.killGive) w.push('打倒交出');
    if (i.recipe) w.push('按药方配');
    if (i.quest) w.push(i.questRare ? '师门稀有奖励' : '师门奖励');
    if (i.made) w.push('源码生成');
    if (f && mallBuyable(f)) w.push('商城');
    return w.join(' ');
  };
  const atOf = (f) => (D.npcs[f] && D.npcs[f].at[0]) || '';
  const randAtOf = (f) => (D.npcs[f] && D.npcs[f].randAt) || [];
  // 人物位置：固定房间优先；没有固定房间但有随机刷新名单时，给出一个可能刷出的房间，
  // 不要显示成空白或「没有固定位置」，否则读者会以为资料里完全查不到。
  const randWhereText = (f, labeler) => {
    const rs = randAtOf(f);
    return rs.length ? '随机刷新：' + (labeler || roomName)(rs[0]) + (rs.length > 1 ? ' 等 ' + rs.length + ' 间' : '') : '';
  };
  const whereText = (f, labeler) => atOf(f) ? (labeler || roomName)(atOf(f)) : randWhereText(f, labeler);
  const randWhereHtml = (f) => {
    const rs = randAtOf(f);
    return rs.length ? '<span class="muted">随机刷新：</span>' + roomLink(rs[0]) + (rs.length > 1 ? ' 等 ' + rs.length + ' 间' : '') : '';
  };
  const whereHtml = (f) => atOf(f) ? roomLink(atOf(f)) : randWhereHtml(f);
  const planWhere = (nf, at) => at ? roomLink(at) : (randWhereHtml(nf) || '位置不固定');
  const skLink = (id) => (D.skills[id] ? link('skill', id, skName(id)) : esc(id));
  // 生成时随机取的名字，列表里也要标一下：不然抓到的那一次会被当成固定名。
  const npcLink = (f) => (!D.npcs[f] ? esc(npcName(f))
    : link('npc', f, npcName(f)) + (D.npcs[f].rand ? ' <span class="muted">（名字随机）</span>' : ''));
  const itemLink = (f, label) => (!D.items[f] ? esc(label || itemName(f))
    : link('item', f, label || itemName(f)) + (D.items[f].rand ? ' <span class="muted">（名字随机）</span>' : ''));
  // 尸体这类动态容器不一定在物品表里；给个能读的名字，别直接露文件路径。
  const partLink = (f) => (D.items[f] ? itemLink(f) : /\/corpse$/.test(f) ? '尸体' : esc(f));
  const roomLink = (f) => (D.rooms[f] ? link('room', f, roomLabel(f)) : esc(f));
  const money = (v) => {
    if (!v) return '—';
    const g = Math.floor(v / 10000), s = Math.floor((v % 10000) / 100), c = v % 100;
    return (g ? g + '两黄金' : '') + (s ? s + '两白银' : '') + (c && !g ? c + '文铜钱' : '') || '—';
  };
  // 源码里 random() 出来的属性：显示区间，别把抓取时的那个数当成固定值。
  const rangeText = (r) => r[0].toLocaleString() + '–' + r[1].toLocaleString();
  const expText = (n) => (n && n.expRange ? rangeText(n.expRange) : ((n && n.exp) || 0).toLocaleString());
  const varyR = (r) => !!r && r[0] !== r[1];
  const statText = (v, r) => (r ? rangeText(r) : (v == null ? '' : Number(v).toLocaleString()));
  const statNote = (v, r) => r ? rangeText(r) + ' <span class="muted">（每次生成随机）</span>' : statText(v, r);
  const TYPE = { martial: '武功', knowledge: '知识', art: '技艺' };
  // 「出处」：源码里谁提到了这个文件（extra.mjs 的反查表）。[类别, 引用者, 标题?]
  const ORIG_KIND = { quest: '任务相关', story: '奇遇', event: '活动/系统发放', box: '宝箱礼包', fuben: '副本', npc: 'NPC 给/身上', sysnpc: '系统 NPC',
    room: '房间里刷', item: '别的物品里出', spawn: '系统脚本', cmd: '指令里给', sys: '系统', base: '底层创建调用', other: '其它',
    'npc+mk': 'NPC 生成', 'room+mk': '房间生成', 'item+mk': '别的物品生成', 'sysnpc+mk': '系统 NPC 生成', 'spawn+mk': '系统脚本生成' };
  const origLabel = (k, mk) => (mk ? (ORIG_KIND[k + '+mk'] || (ORIG_KIND[k] || k) + '（生成）') : (ORIG_KIND[k] || k));
  // 任务文件里的物品不都是奖励：questd 是师门任务奖池，quest/ 下多是任务目标或货物。
  const QUEST_REF = {
    '/adm/daemons/questd': ['师门任务奖励池', '师门任务每连续完成 50 轮从奖池随机发一件；连续 1000 轮必得九转金丹。'],
    '/adm/daemons/quest/explore': ['探索任务的目标物', '任务是找到它，不是把它当奖励发给你。'],
    '/adm/daemons/quest/search': ['寻物任务的目标物', '任务是找到它，不是把它当奖励发给你。'],
    '/adm/daemons/quest/deliver': ['送货任务的货物', '任务是把它送到指定的人手上，不是发给你。'],
    '/adm/daemons/quest/supply': ['跑腿任务的货单', '任务是买齐它交差，不是发给你。'],
  };
  function origRef(r) {
    if (QUEST_REF[r]) return '<a href="#/quest" title="' + esc(r) + '">' + QUEST_REF[r][0] + '</a>';
    if (D.npcs[r]) return npcLink(r);
    if (D.items[r]) return itemLink(r);
    if (D.rooms[r]) return roomLink(r);
    return '<code>' + esc(r) + '</code>';
  }
  function origHtml(orig, what) {
    if (!orig) return '';
    if (!orig.length) return '<div class="note">当前静态反查<b>未识别到生成／获取出处</b>。动态路径、底层逻辑或运行时创建可能没有被提取，不能据此断定游戏里拿不到。判定范围见<a href="#/gap">缺口说明</a>。</div>';
    const g = {};
    for (const [k, r, t, mk] of orig) { const key = mk ? k + '+mk' : k; const h = origRef(r) + (t ? '<span class="muted">「' + esc(t) + '」</span>' : ''); const L = (g[key] = g[key] || []); if (!L.includes(h)) L.push(h); }
    return '<table class="orig">' + Object.entries(g).map(([k, list]) => '<tr><td class="n">' + esc(origLabel(k.replace(/\+mk$/, ''), k.endsWith('+mk'))) + '</td><td>' + list.join('、') + '</td></tr>').join('') +
      '</table><p class="muted">这些是源码里提到它的地方（全库反查），' + (what === '个人' ? '不代表一定按这个方式出现' : '不代表一定掉/一定给') + '，具体看对应文件的条件。</p>';
  }
  const origWord = (orig) => (!orig ? '' : !orig.length ? '未反查到出处' : origLabel(orig[0][0], orig[0][3]));
  // 任务守护进程真正会生成的任务物品；不同类型放在不同地方。
  const questSpawnText = (v) => v === 'search' ? '寻找物品任务' : v === 'deliver' ? '送货任务' : v === 'explore' ? '探索任务' : '任务';
  // 有明确生成入口的物品，优先写那一条（引用列表里第一条不一定是生成它的那条）
  const sourceWord = (i) => {
    const m = i.made ? (i.orig || []).find((e) => e[3]) : null;
    return m ? origLabel(m[0], m[3]) : origWord(i.orig);
  };
  // 列表里的一行来源：优先写具体获取方式（比 orig 的类别更准），没有直接来源再退回代码反查
  const sourceBrief = (i) => {
    if ((i.sold || []).length) return npcName(i.sold[0]) + ' 卖';
    if ((i.drop || []).length) return npcName(i.drop[0]) + ' 掉';
    if (i.killGive) return '打倒' + npcName(i.killGive.npc) + ' 交出';
    if (i.recipe) return '按药方配';
    if (i.quest) return i.questRare ? '师门任务稀有奖励' : '师门任务奖励';
    if ((i.carried || []).length) return npcName(i.carried[0]) + ' 身上';
    if ((i.found || []).length) return '地上能捡';
    if ((i.randFound || []).length) return '房间随机刷出';
    if ((i.fishAt || []).length) return roomName(i.fishAt[0]) + ' 能钓到';
    if (i.partOf) return '从' + itemName(i.partOf.f) + '上' + i.partOf.v;
    if (i.pointsShop) return '在' + (D.rooms[i.pointsShop.f] ? roomName(i.pointsShop.f) : npcName(i.pointsShop.f)) + ' 用' + i.pointsShop.v + '换';
    if (i.askGive) return '问话给';
    if (i.storyGive) return '剧情给';
    if (i.questSpawn) return questSpawnText(i.questSpawn) + '生成';
    if (i.dailyGift) return '连续签到奖励';
    if (i.planBuy) return '计划期间能买';
    if (i.marryGift) return '婚礼上赠送';
    if (i.roomAct) return '房间机关';
    if (i.randNpc) return 'NPC 随机给';
    if (i.randRoom) return '随机产出';
    if (i.eventGift) return '活动发放';
    return origWord(i.orig);
  };
  const DIRS = { north: '北', south: '南', east: '东', west: '西', northeast: '东北', northwest: '西北', southeast: '东南', southwest: '西南',
    up: '上', down: '下', enter: '进', out: '出', northup: '北上', southup: '南上', eastup: '东上', westup: '西上',
    northdown: '北下', southdown: '南下', eastdown: '东下', westdown: '西下' };

  // ---------- search ----------
  let IDX = null;
  function buildIndex() {
    IDX = [];
    for (const [k, s] of Object.entries(D.skills)) IDX.push(['skill', k, s.name, k, s.name + ' ' + k + ((s.learn || []).length ? ' 不拜师 请教' : '') + (s.questBonus ? ' 师门 传功' : '')]);
    // 首屏只有名字：at/fam/value 这些要等详情包到了才有，取不到就当空
    for (const [k, n] of Object.entries(D.npcs)) {
      // 立场也进搜索：直接搜「邪派」「正派」能列出对应的人。旧缓存里没有 shen 时不猜。
      const stance = typeof n.shen === 'number' ? (n.shen > 0 ? '正派' : n.shen < 0 ? '邪派' : '中立') : '';
      // 拜师/请教也进搜索：搜「收徒」「不收徒」「不拜师」能直接筛人。
      const teachWords = [(n.teach && n.fam ? '收徒 拜师 师父' : ''), (n.learnSk && n.learnSk.length ? '不收徒 不拜师 请教' : '')].filter(Boolean).join(' ');
      const place = n.at && n.at[0] ? roomLabel(n.at[0])
        : (n.randAt || []).length ? '随机刷新：' + roomLabel(n.randAt[0]) + (n.randAt.length > 1 ? ' 等 ' + n.randAt.length + ' 间' : '')
        : '';
      IDX.push(['npc', k, n.name, (n.fam ? n.fam.n + ' ' : '') + place + (n.rand ? ' · 名字随机' : ''),
        [n.name, n.id || '', n.nick || '', n.title || '', stance, teachWords].filter(Boolean).join(' ')]);
    }
    // 同名物品（藏宝图、卧龙令、cloth…）只写价格分不清是哪一件，重名时补一句原文描述。
    const itemNames = {};
    for (const i of Object.values(D.items)) itemNames[i.name] = (itemNames[i.name] || 0) + 1;
    const fubenItem = {};
    for (const m of ((D.fuben && D.fuben.maps) || [])) fubenItem[m.file] = m;
    for (const [k, i] of Object.entries(D.items)) {
      // 重名物品：先给原文描述；描述也一样时再把「谁卖／有掉落」补在后面，避免两行一模一样。
      const longHint = i.long ? String(i.long).split(/[。\n]/)[0].trim().slice(0, 20) : '';
      const srcHint = (i.sold || []).length ? npcName(i.sold[0]) + ' 卖' : (i.drop || []).length ? '有掉落' : '';
      // 只有随机来源的物品：搜索行里要说明来源，不能看起来什么都没有。
      const randHint = !(i.sold || []).length && !(i.drop || []).length && !(i.found || []).length
        ? ((i.randFound || []).length ? '随机刷出' : i.randRoom ? '随机产出' : i.randNpc ? '随机给' : (i.fishAt || []).length ? '能钓到' : '') : '';
      const hint = itemNames[i.name] > 1
        ? [longHint, longHint && srcHint ? srcHint : ''].filter(Boolean).join(' · ') || srcHint || '同名 ' + itemNames[i.name] + ' 件'
        : '';
      // 问话、剧情、房间机关和活动发放也是来源，但搜索行里以前只写了卖/掉落，读者会以为没来源。
      const softSrc = i.askGive ? '问话给' : i.storyGive ? '剧情给' : i.roomAct ? '房间机关' : i.eventGift ? '活动发放' : i.boxGive ? '宝箱开出' : i.made ? '源码生成' : i.gemMake ? '宝石合成' : i.gemFrom ? '宝石产出' : i.partOf ? '分割获得' : i.pointsShop ? '积分兑换' : i.questSpawn ? '任务生成' : i.dailyGift ? '连续签到' : i.planBuy ? '计划购买' : i.marryGift ? '婚礼赠送' : i.killGive ? '打倒交出' : i.recipe ? '药方 配药' : i.quest ? '师门奖励 任务奖励' : '';
      const mallSrc = mallBuyable(k) ? '商城' : '';
      const fm = fubenItem[k + '.c'];
      // 旧版和新版副本道具同名，搜索结果里先说清能不能开、地点是不是固定。
      const fstat = fm ? (fm.broken || fm.noEffect ? '开不了副本' : (fm.legacy ? '旧版，地点固定' : '能开副本')) : '';
      // 物品的英文别名（set_name 的 id）也进搜索：玩家常按游戏里敲的词查东西。
      const alias = i.ids && i.ids.length ? ' ' + i.ids.join(' ') : '';
      // 来源词也进搜索：直接搜「问话给」「随机刷出」「地上」能列出这一类东西。
      const srcWords = [(i.drop || []).length ? '掉落' : '', (i.carried || []).length ? '身上有' : '', (i.found || []).length ? '地上' : '',
        (i.randFound || []).length ? '随机刷出' : '', i.randRoom ? '随机产出' : '', i.randNpc ? '随机给' : '',
        (i.fishAt || []).length ? '钓鱼 钓点' : '', i.partOf ? '分割 砍下 剁下' : '', i.pointsShop ? '积分兑换 兑换' : '',
        i.askGive ? '问话给' : '', i.storyGive ? '剧情给' : '', i.roomAct ? '房间机关' : '', i.eventGift ? '活动发放' : '',
        i.boxGive ? '宝箱开出' : '', i.made ? '源码生成' : '', i.gemMake ? '宝石合成' : '', i.gemFrom ? '宝石产出' : '', i.questSpawn ? '任务生成 寻找任务 送货任务 探索任务' : '', i.dailyGift ? '连续签到 签到' : '', i.planBuy ? '计划购买 托人买' : '', i.marryGift ? '婚礼赠送 结婚戒指' : '', i.killGive ? '打倒交出 杀死给' : '', i.recipe ? '药方 配药 炼制' : '',
        fm ? '副本' : '', mallBuyable(k) ? '商城 元宝' : ''].filter(Boolean).join(' ');
      IDX.push(['item', k, i.name, [i.vRange ? i.vRange[0] + '–' + i.vRange[1] + '文' : i.value ? money(i.value) : '', fstat, i.quest ? (i.questRare ? '师门稀有' : '师门奖励') : '', hint, randHint, softSrc, mallSrc].filter(Boolean).join(' · '), i.name + ' ' + k.split('/').pop() + alias + ' ' + srcWords + (i.book ? ' 秘籍 武功书' : '') + (i.quest ? ' 师门任务 任务奖励' + (i.questRare ? ' 稀有' : '') : '') + (fstat ? ' ' + fstat : '')]);
    }
    for (const [k, r] of Object.entries(D.rooms)) {
      // 牌子上的「叫船 / 暗号 / 洗点」也进搜索：搜得到房间，再说清是牌子上的内容
      const board = (r.d || []).length ? ' 牌子' : '';
      IDX.push(['room', k, r.s, regionName(regionOf(k)) + board, r.s + ' ' + regionName(regionOf(k)) + board]);
    }
    for (const k of Object.keys(D.fams)) IDX.push(['fam', k, k, D.fams[k].length + ' 人', k]);
    // 游戏里的 help 原文也进搜索：标题可能重名，副标题写 help/键名区分
    for (const h of (D.help || [])) if (h && h.k && h.t) IDX.push(['help', h.k, h.t, 'help/' + h.k, h.t + ' ' + h.k]);
    // 同名 NPC 在搜索结果里可能只写门派和房间，看不出区别；先补头衔。
    // 「名字随机」「随机刷出」这类附注不算区分信息，去重时先忽略它们。
    const baseMeta = (t) => String(t || '').replace(/(?: · (?:随机刷出|随机产出|随机给|名字随机|宝箱开出|源码生成|宝石合成|宝石产出|钓鱼|能钓到|分割获得|积分兑换|任务生成|连续签到|问话给|剧情给|房间机关|活动发放|商城))+$/, '');
    const npcMeta = {};
    for (const e of IDX) if (e[0] === 'npc') (npcMeta[e[2] + '\u0000' + baseMeta(e[3])] = npcMeta[e[2] + '\u0000' + baseMeta(e[3])] || []).push(e);
    for (const list of Object.values(npcMeta)) {
      // 重名的要区分；没有门派和房间的行也不能只剩一个名字，能补头衔就补上。
      if (list.length < 2 && list[0][3]) continue;
      for (const e of list) {
        const t = D.npcs[e[1]] && D.npcs[e[1]].title;
        if (t && e[3].indexOf(t) < 0) e[3] = e[3] ? e[3] + ' · ' + t : t;
      }
    }
    // 补完头衔仍一样（同名同色宝石、无名守卫、同一带里的同名房间），
    // 再把文件路径尾段带上，至少能看出点进去的是哪一份。
    const sameMeta = {};
    for (const e of IDX) if (e[0] === 'item' || e[0] === 'npc' || e[0] === 'room') {
      const k = e[0] + '|' + e[2] + '\u0000' + baseMeta(e[3]);
      (sameMeta[k] = sameMeta[k] || []).push(e);
    }
    for (const list of Object.values(sameMeta)) if (list.length > 1) {
      for (const e of list) { const tail = e[1].split('/').filter(Boolean).slice(-2).join('/'); e[3] = e[3] ? e[3] + ' · ' + tail : tail; }
    }
  }
  // ---------- 条件式搜索：门派 X / 师父 X / 卖 X / 身上有 X / 掉 X / 教 X / 等级>=N ----------
  // 例：门派 少林；教 剑法；卖 药；身上有 银两；掉 刀谱；经验>=50000
  // 数值谓词：中文写法 → 取值（x = 人物/物品/武功本身）
  const PRED_FIELD = {
    经验: 'exp', 等级: 'lv', 气血: 'qi', 内力: 'neili', 年龄: 'age', 伤害: 'dmg', 防御: 'arm', 价钱: 'value', 价值: 'value', 重量: 'w', 存世: 'count',
  };
  const COND = [
    ['门派', 'fam'], ['师父', 'master'], ['卖', 'sell'], ['身上有', 'carry'], ['掉', 'drop'], ['有', 'carry'],
    ['教', 'teach'], ['学', 'learn'], ['会', 'know'], ['地方', 'region'], ['区域', 'region'], ['武器', 'wt'], ['兵器', 'wt'], ['有几处', 'crumb'], ['教到', 'teachlv'],
  ];
  function condParse(q) {
    const parts = q.split(/[\s,，;；]+/).filter(Boolean);
    const out = [];
    let rest = '';
    const KW = COND.map((c) => c[0]);
    for (let i = 0; i < parts.length; i++) {
      const part = parts[i];
      // 「门派 少林」和「门派少林」都认
      let word = KW.find((w) => part === w);
      let v = word ? parts[i + 1] || '' : '';
      if (word && v) { out.push([COND.find((c) => c[0] === word)[1], v]); i++; continue; }
      word = KW.find((w) => part.startsWith(w) && part.length > w.length);
      if (word) { out.push([COND.find((c) => c[0] === word)[1], part.slice(word.length)]); continue; }
      const m = part.match(/^(经验|等级|气血|内力|年龄|伤害|防御|价钱|价值|重量|存世)\s*(>=|>|<=|<|=)\s*(\d+)$/);
      if (m) {
        const f = PRED_FIELD[m[1]];
        const n = +m[3];
        const op = m[2];
        const test = (x) => (op === '>=' ? x >= n : op === '<=' ? x <= n : op === '>' ? x > n : op === '<' ? x < n : x === n);
        out.push([f, test, m[2] + n]);
        continue;
      }
      rest = (rest ? rest + ' ' : '') + part;
    }
    return { conds: out, rest: rest.trim() };
  }
  const hasW = (t, v) => String(t || '').toLowerCase().includes(v.toLowerCase());
  const matchList = (list, nameOf, v) => (list || []).some((it) => {
    const nm = typeof it === 'string' ? (D.items[it] && D.items[it].name) || (D.npcs[it] && D.npcs[it].name) || (D.skills[it] && D.skills[it].name) || it : nameOf(it);
    return hasW(nm, v) || hasW(it[0] || it, v);
  });
  // 武功在 npc 上用 mapping 存（基础功夫名 → 最高级 / 招式名 → 等级），按名字和 key 都认
  function matchSkillMap(m, v) {
    if (!m) return false;
    for (const [k, lv] of Object.entries(m)) {
      if (hasW(skName(k), v) || hasW(k, v)) return true;
      if (Array.isArray(lv) && lv.some((x) => hasW(skName(x), v))) return true;
      if (typeof lv === 'string' && (hasW(skName(lv), v) || hasW(lv, v))) return true;
    }
    return false;
  }
  // 数值谓词取值：人物有经验/气血/内力/年龄，物品有伤害/防御/价钱/重量，武功有等级行情
  function predVal(c, kind, k) {
    const n = D.npcs[k], i = D.items[k], sk = D.skills[k];
    if (c === 'exp') return (n && n.exp) || 0;
    if (c === 'age') return (n && n.age) || 0;
    if (c === 'qi') return (n && n.qi) || 0;
    if (c === 'neili') return (n && n.neili) || 0;
    if (c === 'value') return (i && i.value) || 0;
    if (c === 'w') return (i && i.w) || 0;
    if (c === 'arm') return (i && i.arm) || 0;
    if (c === 'dmg') return (i && i.dmg ? Math.max(i.dmg[0] || 0, i.dmg[1] || 0) : 0);
    if (c === 'count') return (sk && ((sk.teach || []).length + (sk.books || []).length)) || (n ? 1 : 0);
    if (c === 'lv') {
      if (n) return Math.max(0, ...Object.values(n.map || {}).filter((x) => typeof x === 'number'), ...Object.values(n.sk || {}).filter((x) => typeof x === 'number'));
      if (sk && (sk.teach || []).length) return Math.max(...sk.teach.map((x) => x[1]));
      return 0;
    }
    return 0;
  }
  const TEXT_COND = ['fam', 'master', 'sell', 'carry', 'drop', 'teach', 'learn', 'know', 'region', 'wt'];
  // 一件东西可能出现的房间：商人、身上、掉落的人所在处，地上和随机刷出的房间。
  const itemPlaces = (f, i) => {
    const out = [];
    const add = (n) => { const sn = D.npcs[n] || {}; out.push(...(sn.at || []), ...(sn.randAt || [])); };
    for (const n of i.sold || []) add(n);
    for (const n of i.drop || []) add(n);
    for (const n of i.carried || []) add(n);
    out.push(...(i.found || []), ...(i.randFound || []), ...(i.fishAt || []));
    for (const [rf, r] of Object.entries(D.rooms || {})) if ((r.rand || []).includes(f)) out.push(rf);
    return out;
  };
  function condMatch(kind, k, conds) {
    const n = D.npcs[k], i = D.items[k];
    for (const [c, v] of conds) {
      if (!TEXT_COND.includes(c)) {
        // 数值谓词：v 是一个判断函数，取哪一项由字段决定
        if (!v(predVal(c, kind, k))) return false;
        continue;
      }
      if (kind === 'npc') {
        if (!n) return false;
        if (c === 'fam' && !(n.fam && hasW(n.fam.n, v)) && !hasW(n.fam && n.fam.g, v)) return false;
        if (c === 'sell' && !matchList(n.sell, null, v)) return false;
        if (c === 'carry' && !matchList(n.inv, null, v)) return false;
        if (c === 'drop' && !matchList(n.drop, null, v)) return false;
        if (c === 'teach' && !(n.teachFn && (matchSkillMap(n.map, v) || matchSkillMap(n.sk, v)))) return false;
        if ((c === 'learn' || c === 'know' || c === 'master') && !(matchSkillMap(n.sk, v) || matchSkillMap(n.map, v))) return false;
        if (c === 'region' && !((n.at || []).some((r) => hasW(regionName(regionOf(r)), v)) || (n.randAt || []).some((r) => hasW(regionName(regionOf(r)), v)) || hasW(n.fam && n.fam.n, v))) return false;
        if (c === 'wt' && !Object.keys(n.map || {}).some((k) => hasW(skName(k), v))) return false;
      } else if (kind === 'item') {
        if (!i) return false;
        if (!['region', 'wt'].includes(c) && !hasW(i.name, v) && !hasW(k, v)) return false;
        if (c === 'sell' && !(i.sold || []).length) return false;
        if (c === 'drop' && !(i.drop || []).length) return false;
        if (c === 'wt' && !hasW(skName(i.skt || ''), v)) return false;
        if (c === 'region' && !itemPlaces(k, i).some((r) => r && hasW(regionName(regionOf(r)), v))) return false;
      }
    }
    return true;
  }
  function condSearch(q) {
    const { conds, rest } = condParse(q);
    if (!conds.length) return null;
    const word = rest.toLowerCase();
    const out = [];
    const matchText = (name) => !word || name.toLowerCase().includes(word);
    const ITEMC = ['sell', 'drop', 'region'];
    const forItem = conds.every(([c]) => ITEMC.includes(c)) || conds.some(([c]) => ['dmg', 'arm', 'value', 'w'].includes(c));
    const forSkill = conds.some(([c]) => c === 'lv' || c === 'count');
    const forNpc = true;
    if (forSkill) {
      for (const [k, sk] of Object.entries(D.skills)) {
        if (!matchText(sk.name) && !matchText(k)) continue;
        if (condMatch('skill', k, conds)) out.push(['skill', k, sk.name, (sk.teach || []).length ? (sk.teach || []).length + ' 位师父' : (sk.books || []).length ? '有秘籍' : '没人教']);
      }
    }
    if (forNpc) {
      for (const [k, n] of Object.entries(D.npcs)) {
        if (!matchText(n.name)) continue;
        if (condMatch('npc', k, conds)) out.push(['npc', k, n.name, (n.fam ? n.fam.n + ' ' : '') + whereText(k, roomLabel)]);
      }
    }
    if (forItem) {
      const regionVals = conds.filter(([c]) => c === 'region').map(([, v]) => v);
      for (const [k, i] of Object.entries(D.items)) {
        if (!matchText(i.name)) continue;
        if (condMatch('item', k, conds)) {
          // 条件筛出来的物品也要说清为什么算在这里：地上、身上、随机刷出都是有效来源。
          const srcW = (i.sold || []).length ? '有卖' : (i.drop || []).length ? '掉落' : (i.carried || []).length ? '身上' : (i.found || []).length ? '地上'
            : (i.randFound || []).length ? '随机刷出' : (i.fishAt || []).length ? '钓鱼' : i.randRoom ? '随机产出' : i.randNpc ? '随机给' : i.askGive ? '问话给' : i.storyGive ? '剧情给' : i.roomAct ? '房间机关' : i.eventGift ? '活动发放' : i.planBuy ? '计划购买' : i.marryGift ? '婚礼赠送' : i.killGive ? '打倒交出' : i.recipe ? '药方 配药' : i.quest ? '师门奖励 任务奖励' : '';
          const hitPlace = regionVals.length ? itemPlaces(k, i).find((r) => r && regionVals.some((v) => hasW(regionName(regionOf(r)), v))) : '';
          out.push(['item', k, i.name, (hitPlace ? roomLabel(hitPlace) + ' · ' : '') + srcW + (i.value ? ' ' + money(i.value) : '') + (i.dmg ? ' 伤害' + Math.max(i.dmg[0] || 0, i.dmg[1] || 0) : '') + (i.arm ? ' 防御' + i.arm : '')]);
        }
      }
    }
    return out;
  }
  const KIND = { skill: '武功', npc: '人物', item: '物品', room: '地点', fam: '门派', help: '帮助' };
  // 除了名字，还能按「用途/属性」搜：门派、师父、掉落、买卖、兵器类型…
  function hayOf(kind, k, e) {
    let extra = '';
    if (kind === 'npc') {
      const n = D.npcs[k];
      extra = [n.fam ? n.fam.n : '', Object.keys(n.map || {}).map(skName).join(' ') + ' ' + (n.teachFn ? '师父 ' : ''),
        (n.sell || []).map((it) => D.items[it] ? D.items[it].name : '').join(' '),
        (n.inv || []).map((it) => D.items[it] ? D.items[it].name : '').join(' ')].join(' ');
    } else if (kind === 'skill') {
      const s = D.skills[k];
      extra = (s.teach || []).map((t) => { const nn = D.npcs[t[0]]; return (nn && nn.name) || ''; }).join(' ') + ' ' + (s.books || []).map((b) => (D.items[b] && D.items[b].name) || '').join(' ');
    } else if (kind === 'item') {
      const i = D.items[k];
      extra = (i.drop || []).map((f) => D.npcs[f] ? D.npcs[f].name : '').join(' ');
    } else if (kind === 'room') {
      const r = D.rooms[k];
      extra = (r.d || []).map(([t, v]) => t + ' ' + v).join(' ') + ' ' + (r.al || []).join(' ');
    }
    return e + ' ' + extra;
  }
  // 条件式：门派 X / 师父 X / 卖 X / 身上有 X / 掉 X / 教 X
  function poolOf(kind) {
    if (kind === 'npc') return Object.entries(D.npcs).map(([k, n]) => ({ k, n }));
    if (kind === 'item') return Object.entries(D.items).map(([k, i]) => ({ k, i }));
    if (kind === 'skill') return Object.entries(D.skills).map(([k, s]) => ({ k, s }));
    return [];
  }
  // 繁体输入也能搜到：只做「常用繁体 → 简体」这一层映射，简体本来就是数据里的写法。
  const T2S = {
    '劍': '剑', '學': '学', '門': '门', '華': '华', '靈': '灵', '醫': '医', '藥': '药', '鐵': '铁',
    '銀': '银', '錢': '钱', '場': '场', '鏢': '镖', '殺': '杀', '傷': '伤', '療': '疗', '復': '复',
    '體': '体', '質': '质', '點': '点', '級': '级', '數': '数', '術': '术', '幾': '几', '對': '对',
    '從': '从', '來': '来', '後': '后', '個': '个', '們': '们', '這': '这', '麼': '么', '當': '当',
    '時': '时', '間': '间', '開': '开', '關': '关', '問': '问', '題': '题', '樣': '样', '見': '见',
    '聽': '听', '說': '说', '讀': '读', '書': '书', '寫': '写', '練': '练', '師': '师', '傳': '传',
    '寶': '宝', '賣': '卖', '買': '买', '價': '价', '貨': '货', '財': '财', '窮': '穷', '蟲': '虫',
    '獸': '兽', '鳥': '鸟', '魚': '鱼', '馬': '马', '車': '车', '驅': '驱', '遙': '遥', '遠': '远',
    '邊': '边', '頭': '头', '額': '额', '髮': '发', '齒': '齿', '龍': '龙', '鳳': '凤', '雲': '云',
    '陽': '阳', '陰': '阴', '風': '风', '電': '电', '經': '经', '脈': '脉', '氣': '气', '勁': '劲',
    '莊': '庄', '樓': '楼', '閣': '阁', '館': '馆', '陣': '阵', '俠': '侠', '內': '内', '輕': '轻',
    '戰': '战', '鬥': '斗', '勝': '胜', '敗': '败', '義': '义', '仇': '仇', '敵': '敌', '陣': '阵',
    '靈': '灵', '體': '体', '擊': '击', '彈': '弹', '暗': '暗', '劍': '剑', '刀': '刀', '槍': '枪',
    '棍': '棍', '拳': '拳', '掌': '掌', '指': '指', '腿': '腿', '輕': '轻', '功': '功', '法': '法',
    '陰': '阴', '陽': '阳', '毒': '毒', '蠱': '蛊', '蟲': '虫', '屍': '尸', '墳': '坟', '廟': '庙',
    '獄': '狱', '囚': '囚', '釋': '释', '遞': '递', '護': '护', '衛': '卫', '隊': '队', '幫': '帮',
    '會': '会', '盟': '盟', '員': '员', '團': '团', '隊': '队', '領': '领', '導': '导', '總': '总',
    '宮': '宫', '殿': '殿', '堂': '堂', '舍': '舍', '鋪': '铺', '號': '号', '鋪': '铺', '礦': '矿',
    '鑄': '铸', '煉': '炼', '鑲': '镶', '嵌': '嵌', '寶': '宝', '石': '石', '晶': '晶', '鑽': '钻',
    '絲': '丝', '線': '线', '繩': '绳', '鎖': '锁', '鑰': '钥', '匙': '匙', '盒': '盒', '箱': '箱',
    '餵': '喂', '養': '养', '騎': '骑', '驢': '驴', '騾': '骡', '駱': '骆', '駝': '驼', '鷹': '鹰',
    '鶴': '鹤', '鴦': '鸯', '鴨': '鸭', '雞': '鸡', '鵝': '鹅', '鯉': '鲤', '蝦': '虾', '蟹': '蟹',
  };
  function t2s(s) {
    return String(s == null ? '' : s).replace(/[\u4e00-\u9fff]/g, (c) => T2S[c] || c);
  }

  // 玩家习惯按游戏里的写法搜「help mapall」，前缀 help 不是要搜的词
  const stripHelpPrefix = (q) => {
    const words = q.split(/\s+/).filter(Boolean);
    return words.length > 1 && words[0].toLowerCase() === 'help' ? words.slice(1).join(' ') : q;
  };
  // 输入法常带出的句末标点不该让整条查询落空：「少林？」按「少林」搜
  const cleanQuery = (q) => q.replace(/[?？!！。．,，、;；:：…～~]+$/g, '').trim();

  function search(q) {
    q = stripHelpPrefix(cleanQuery(t2s(q).trim().toLowerCase()));
    if (!q) return [];
    const res = [];
    const qk = searchKey(q);
    // 空格分开的词按「都要出现」搜，例如「师门 稀有」；单字词仍是原来的子串匹配。
    // 查询词保持原样：hay 里已经带了名字和拼音，再给查询词追加拼音会拼成
    // 「少林 sl」这种连写，反而匹配不到「少林派 sl」。
    const words = q.split(/\s+/).filter(Boolean);
    const qwords = words;
    const single = words.length === 1;
    for (const e of IDX) {
      const name = searchKey(e[2]);
      const hay = name + ' ' + e[1] + ' ' + (e[4] || '') + ' ' + searchKey(hayOf(e[0], e[1], e[4]));
      let ok = qwords.every((w) => hay.indexOf(w) >= 0);
      let py = false;
      if (!ok && single && qk === q && q.length >= 2) {
        // 输入的是拼音首字母（dgjj、jyzj）：跟名字的拼音串比
        const p = PY_LIST.find(([k, v]) => v === q);
        if (p && name.indexOf(p[0]) >= 0) { ok = true; py = true; }
      }
      if (!ok) continue;
      const rank = e[2] === q ? 0 : name.startsWith(qwords[0]) ? 1 : (qwords.every((w) => name.indexOf(w) >= 0) || (single && qk !== q && hay.includes(qk))) ? 2 : 3;
      res.push([py ? 3 : rank, e]);
    }
    res.sort((a, b) => a[0] - b[0] || a[1][2].length - b[1][2].length);
    return res.map((r) => r[1]);
  }
  // 多词全都出现的结果为空时，退一步按「含任意一个词」列，并在页面上写明这是放宽后的结果。
  function searchLoose(q) {
    q = stripHelpPrefix(cleanQuery(t2s(q).trim().toLowerCase()));
    const words = q.split(/\s+/).filter(Boolean);
    if (words.length < 2) return [];
    const res = [];
    for (const e of IDX) {
      const name = searchKey(e[2]);
      const hay = name + ' ' + e[1] + ' ' + (e[4] || '') + ' ' + searchKey(hayOf(e[0], e[1], e[4]));
      const hit = words.filter((w) => hay.indexOf(w) >= 0).length;
      if (!hit) continue;
      res.push([-hit, name.startsWith(words[0]) ? 0 : 1, e[2].length, e]);
    }
    res.sort((a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2]);
    return res.map((r) => r[3]);
  }

  // 名字只差一个字／顺序颠倒时给建议：搜索没结果多半是打错字
  const nearSwap = (a, b) => {
    if (a.length !== b.length) return false;
    const d = [];
    for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) { d.push(i); if (d.length > 2) return false; }
    return d.length === 2 && d[0] + 1 === d[1] && a[d[0]] === b[d[1]] && a[d[1]] === b[d[0]];
  };
  const nearEdit1 = (a, b) => {
    if (a === b) return false;
    const la = a.length, lb = b.length;
    if (Math.abs(la - lb) > 1) return false;
    if (la === lb) {
      let d = 0;
      for (let i = 0; i < la; i++) if (a[i] !== b[i]) { d++; if (d > 1) return false; }
      return d === 1;
    }
    const s1 = la < lb ? a : b, l1 = la < lb ? b : a;
    let i = 0, j = 0, skip = false;
    while (i < s1.length && j < l1.length) {
      if (s1[i] === l1[j]) { i++; j++; continue; }
      if (skip) return false;
      skip = true; j++;
    }
    return true;
  };
  function nearNames(q, cap) {
    q = t2s(String(q || '')).trim();
    if (q.length < 2) return [];
    const out = [], seen = new Set();
    for (const e of IDX) {
      const nm = t2s(e[2] || '');
      if (!nm || nm.length < 2 || seen.has(nm)) continue;
      if (nearEdit1(q, nm) || nearSwap(q, nm)) { seen.add(nm); out.push(e); if (out.length >= (cap || 6)) break; }
    }
    return out;
  }

  // ---------- rendering helpers ----------
  const card = (h, t, n) => '<a href="' + h + '"><b>' + esc(t) + '</b><span>' + (n || '') + '</span></a>';
  const rows = (items, more) => items.join('') + (more ? '<a class="more" href="' + more + '">更多…</a>' : '');
  const row = (href, title, right, sub) => '<a class="row" href="' + href + '">' + (right ? '<span class="r">' + esc(right) + '</span>' : '') +
    '<b>' + esc(title) + '</b>' + (sub ? '<span class="s">' + esc(sub) + '</span>' : '') + '</a>';
  const section = (t, body, id) => (body ? '<h3' + (id ? ' id="' + id + '"' : '') + '>' + esc(t) + '</h3>' + body : '');
  const kv = (pairs) => '<div class="kv">' + pairs.filter((p) => p[1] !== '' && p[1] != null && p[1] !== 0).map((p) => '<div>' + esc(p[0]) + '</div><div>' + p[1] + '</div>').join('') + '</div>';
  const GOBOX = new Map();
  function goBox(f) {
    const r = D.rooms[f];
    if (!r || !r.go) return '<div class="go muted">从飞行点走不到这里（可能要特殊方式进入）。</div>';
    if (GOBOX.has(f)) return GOBOX.get(f);
    const html = goBoxHtml(f, r);
    GOBOX.set(f, html);
    return html;
  }
  function goBoxHtml(f, r) {
    const cmds = ['fly ' + r.go.fly].concat(r.go.steps);
    // 路上有「先 unlock 再 east」这种要做动作的门时，把要什么写在后头
    const at = r.go.at || [];
    const parts = r.go.steps.map((d, i) => {
      if (DIRS[d]) return esc(DIRS[d]);
      // 这一步是从 at[i] 这间屋出去的，看它的门要什么
      const g = goutOf(at[i] || '').find((e) => {
        const base = (e.c || '').replace(/^do_/, '');
        return base && (d === base || d.split(/\s+/)[0] === base);
      });
      const need = g && g.r && g.r.length ? '<span class="greq">（' + esc(g.r.join('、')) + '）</span>' : '';
      return '<b class="gcmd">' + esc(d) + '</b>' + need;
    });
    const wl = (r.go.warn || []).map((w) => {
      const need = w.r.flat().filter(Boolean);
      return '第 ' + w.s + ' 步在 ' + roomLink(w.at) + ' 会被拦下：' + esc(w.m.join('／')) + (need.length ? '（需要 ' + esc([...new Set(need)].join('、')) + '）' : '');
    });
    return '<div class="go">先 <code>fly ' + esc(r.go.fly) + '</code>（' + esc(roomLabel((D.fly.find((p) => p.key === r.go.fly) || {}).room || '')) + '）' +
      (r.go.steps.length ? '，再走 ' + r.go.steps.length + ' 步：<br><span class="steps">' + parts.join(' → ') + '</span>' : '，就在落脚点。') +
      (wl.length ? '<div class="gwarn">路上有 ' + wl.length + ' 处会拦人：<br>' + wl.join('<br>') + '</div>' : '') +
      (r.go.alt && r.go.alt.steps.length ? (() => {
        const acmds = ['fly ' + r.go.alt.fly].concat(r.go.alt.steps);
        const asteps = r.go.alt.steps.map((d) => (DIRS[d] ? esc(DIRS[d]) : '<b class="gcmd">' + esc(d) + '</b>')).join(' → ');
        const more = r.go.alt.steps.length - r.go.steps.length;
        return '<div class="galt">换个走法（' + (more > 0 ? '多 ' + more + ' 步，' : '') + '不碰禁地）：<br><span class="steps">' + asteps + '</span>' +
          '<br><button data-file="' + esc(f) + '" data-go="' + esc(acmds.join(';')) + '">走这条</button></div>';
      })() : '') +
      '<br><button data-file="' + esc(f) + '" data-go="' + esc(cmds.join(';')) + '">带我去</button> <button data-copy="' + esc(cmds.join(';')) + '">复制指令</button></div>';
  }
  // 地上能捡到：items.found 反查到房间（dump 里房间的 objects 只记一部分，靠这个兜住）
  let GROUND = null;
  const groundOf = (f) => {
    if (!GROUND) { GROUND = new Map(); for (const [k, i] of Object.entries(D.items)) for (const r of (i.found || [])) { if (!GROUND.has(r)) GROUND.set(r, []); GROUND.get(r).push(k); } }
    return GROUND.get(f) || [];
  };
  // 房间的 objects 里有东西没进物品库（马、尸首、生成器）：给一句说明，别装作没有
  const unknownIn = (r) => (Array.isArray(r.n) ? r.n : Object.keys(r.n || {})).filter((x) => !D.npcs[x] && !D.items[x]);
  function showWhere(fs, title) {
    if (!fs.length) return '';
    return section(title || '在哪', fs.slice(0, 6).map((f) => '<div class="wherebox">' + roomLink(f) + goBox(f) + '</div>').join('') +
      (fs.length > 6 ? '<div class="muted">另有 ' + (fs.length - 6) + ' 处</div>' : ''));
  }
  // 名字随机的依据分开写：generate_cn_name、名字表随机、按等级／场景改，
  // 不能一律说成「由 generate_cn_name 生成」。
  const nameRandText = (o) => o.randWhy === 'cn' ? '名字由 generate_cn_name 在生成时取，每次可能不同'
    : o.randWhy === 'level' ? '名字会按等级／场景换，不是固定值'
    : '名字从源码的名字表里随机取，每次生成可能不同';
  const skillTable = (sk, ranges) => {
    const ks = Object.keys(sk).sort((a, b) => sk[b] - sk[a]);
    if (!ks.length) return '';
    const any = ks.some((k) => ranges && ranges[k]);
    return '<table>' + ks.map((k) => '<tr><td>' + skLink(k) + '</td><td class="n">' + (ranges && ranges[k] ? rangeText(ranges[k]) : sk[k]) + ' 级</td></tr>').join('') + '</table>' +
      (any ? '<p class="muted">带区间的武功等级是每次生成时 random() 出来的。</p>' : '');
  };
  // ---------- pages ----------
  const PAGE = 60;
  function listPage(entries, base, page, mk) {
    const n = entries.length, end = Math.min(n, (page + 1) * PAGE);
    return '<div class="muted">' + n + ' 条</div>' + rows(entries.slice(0, end).map(mk), end < n ? base + (base.includes('?') ? '&' : '?') + 'p=' + (page + 1) : '');
  }
  const chips = (opts, cur, base, sort) => '<div class="chips">' + opts.map(([v, t]) => {
    const q = [];
    if (v) q.push('f=' + enc(v));
    if (sort) q.push('s=' + enc(sort));
    return '<a class="' + (v === cur ? 'on' : '') + '" href="' + base + (q.length ? (base.includes('?') ? '&' : '?') + q.join('&') : '') + '"' + (v === cur ? ' aria-current="true"' : '') + '>' + esc(t) + '</a>';
  }).join('') + '</div>';
  const byName = (a, b) => a[1].name.localeCompare(b[1].name, 'zh');
  // 翻页时保留当前的筛选和排序，不然点「更多」就回到默认顺序
  function listBase(base, f, sort) {
    const q = [];
    if (f) q.push('f=' + enc(f));
    if (sort) q.push('s=' + enc(sort));
    return base + (q.length ? '?' + q.join('&') : '');
  }

  function home() {
    const c = (h, t, n) => '<a href="' + h + '"><b>' + t + '</b><span>' + n + '</span></a>';
    const cnt = (n, key) => key && D.counts ? (D.counts[key] || 0).toLocaleString() : Object.keys(n || {}).length.toLocaleString();
    return '<div class="home phead"><h2>' + esc(D.title) + ' 百科</h2><p>数据直接从游戏文件里读出来，离线也能查。点人物、物品、地点之间的链接可以互相跳转；地点页给出从最近的飞行点走过去的路线，可以一键复制成指令。</p>' +
      '<div class="homebar">' +
      '<a href="#/rooms"><b>' + cnt(D.rooms, 'rooms') + '</b>间房</a><a href="#/npcs"><b>' + cnt(D.npcs, 'npcs') + '</b>个人</a>' +
      '<a href="#/items"><b>' + cnt(D.items, 'items') + '</b>件东西</a><a href="#/skills"><b>' + cnt(D.skills, 'skills') + '</b>门武功</a>' +
      '<a href="#/fams"><b>' + cnt(D.fams) + '</b>个门派</a><a href="#/help"><b>' + cnt(D.help) + '</b>篇 help</a>' +
      '<a href="#/stats">更多数字 →</a></div>' +
      '<h3>先看这三张图</h3><div class="cards">' +
      c('#/atlas', '江湖全景图', '每个房间一格，挨着的就能走过去') +
      c('#/find', '寻物', '我要用的东西，去哪儿弄') +
      c('#/fams', '门派', '谁收徒、谁教得最高') + '</div>' +
      '<h3>想完成一件事</h3><div class="cards">' + c('#/ask', '任务向导', '问谁、说什么、下一步带什么') + '</div>' +
      '<h3>还有这些</h3><div class="cards">' +
      c('#/start', '新手指引', '第一天该干哪几件事') +
      c('#/quest', '任务', '师门任务谁发、跑腿任务送给谁') +
      c('#/myth', '奇遇与传说', '到点会在世界里发生的事') +
      c('#/refresh', '刷新与产出', '多久重置、固定刷几个、哪里能钓') +
      c('#/life', '生活技能', '烹饪、采药、修理怎么入门') +
      c('#/economy', '商店与物价', '定价、补货和修理费怎么算') +
      c('#/check', '地图纠错', '哪些房间走不通、画不全') +
      c('#/gates', '进不去的地方', '哪里在拦人、要什么条件') + '</div>' +
      '<h3>查东西</h3><div class="cards">' +
      c('#/pfm', '绝招', (D.counts && D.counts.pfm != null ? D.counts.pfm : (D.skills ? Object.values(D.skills).reduce((n, s) => n + (s.pfm || []).filter((p) => p.name).length, 0) : 0)) + ' 个，谁能教') +
      c('#/gear', '装备', '伤害防御排行，谁卖谁掉') +
      c('#/shops', '补给', '每个城能买什么') +
      c('#/learn', '收徒', '想学什么，谁收，差什么') +
      c('#/events', '限时', '按钟点开的门和活动') +
      c('#/fuben', '副本', '有哪些副本、boss 是谁') +
      c('#/stats', '统计', '一共多少东西、哪些连不上') + '</div>' +
      '<h3>系统规则</h3><div class="cards">' +
      c('#/fight', '打斗', '怎么判定命中、伤害怎么算、死了掉什么') +
      c('#/train', '修炼', '请教、读书、打坐各花什么，武功最高到几级') +
      c('#/deep', '练功之外', '研究、演练、吐纳、少林静修、峨嵋静坐') +
      c('#/fame', '门派声望', '门派榜、门派仇人，以及声望到底有没有用') +
      c('#/news', '新闻', '读新闻、发新闻、未读怎么算，顺带看机器状态') +
      c('#/settings', '设置', (D.counts && D.counts.setTerms ? D.counts.setTerms + ' 个 ' : '') + 'set 开关、alias、nick，以及哪些设了没人读') +
      c('#/exp', '武功升级', '每级要多少熟练度、多少经验才让涨、死一次掉几级') +
      c('#/nature', '天时', '一天只有 4 分钟、十二套天气、正午为什么会生病') +
      c('#/gift', '节日礼包', '哪几天上线会白拿东西、春节在线抽 200 元宝') +
      c('#/steal', '偷窃', '只能偷 NPC、成功率 sp/(sp+dp)、失手会被当场抓住') +
      c('#/derive', '推演', '实战体会怎么换成武学修养、攒太多为什么会进小黑屋') +
      c('#/poison', '毒药与涂毒', '三种毒、涂毒会不会先毒到自己、命中怎么传毒、驱毒要多少内力') +
      c('#/beg', '乞讨', '丐帮专属：skill 立方对精神，能向玩家要，失手最多挨一句滚') +
      c('#/breakup', '任督二脉', '两段闭关烧潜能换永久属性：精神翻倍、内力 +30%') +
      c('#/combine', '组合拳术', 'prepare/bei 两门空手功夫怎么配、哪些只能单向、连击怎么触发') +
      c('#/heal', '恢复', '每轮回多少、断水断粮会怎样') +
      c('#/attr', '属性', '面板上的臂力悟性怎么被武功垫高') +
      c('#/school', '师徒', '怎么拜师、判师和被逐出门的代价') +
      c('#/level', '等级', '经验几档、升级不扣经验、技能点与天赋点') +
      c('#/meridian', '经脉', '八条脉 174 穴，每穴加多少') +
      c('#/gem', '宝石与强化', '圣化、浸入、镶嵌、强化到几级') +
      c('#/forge', '铸造', '找莫邪干将做一件自己的兵器') +
      c('#/suit', '套装', '四套套装、几件算整套') +
      c('#/mount', '车马', '车马行去哪、怎么骑') +
      c('#/daily', '每日', '两套签到、在线奖励、节日礼包') + '</div>' +
      '<h3>钱与往来</h3><div class="cards">' +
      c('#/trade', '买卖', '买卖差价、当铺、钱庄') +
      c('#/sale', '寄售', '黑市怎么挂、抽多少') +
      c('#/mall', '元宝商城', '元宝能买什么、几号打折') +
      c('#/org', '帮会', '怎么建帮、帮会能干什么') +
      c('#/swear', '结义', '结拜条件与称呼') +
      c('#/marry', '婚配', '证婚人、夫妻武功、出家限制') +
      c('#/penalty', '通缉悬赏', '杀手值怎么涨、怎么洗') +
      c('#/tops', '排行', '六个榜怎么算') +
      c('#/casino', '赌场', '两处赌局的赔率与庄家抽水') +
      c('#/escort', '护镖', '2–4 人押镖车、劫匪与真实奖励') +
      c('#/reborn', '转世重修', '五道门槛、重置到什么程度、永久加什么') +
      c('#/roadmap', '成长路线', '这个经验现在该干什么、哪一段会卡住') +
      c('#/title', '称号', '称号与绰号怎么改') +
      c('#/jj', '门派竞技', '周末什么时候开打') +
      c('#/auto', '挂机', '自动修炼与自动师门') +
      c('#/shimen', '师门任务', '派什么活、多长时间、连做加成') +
      c('#/pk', '屠人赛', '每天两场混战，积分换丹药') +
      c('#/cmd', '指令', '所有玩家命令的用法') +
      c('#/dead', '没接上的功能', '源码里有、世界里没入口的七处') +
      c('#/gap', '数据缺口', '哪些条目查不到来源、为什么') + '</div>' +
      (D.changes ? '' : '') +
      '<h3>按类别查</h3><div class="cards">' + c('#/skills', '武功', cnt(D.skills, 'skills') + ' 种') +
      c('#/npcs', '人物', cnt(D.npcs, 'npcs') + ' 个') + c('#/items', '物品', cnt(D.items, 'items') + ' 件') +
      c('#/rooms', '地点', cnt(D.rooms, 'rooms') + ' 处') + '</div><p class="muted">数据生成于 ' + esc(D.made) + '</p></div>';
  }

  // 列表页顶部的小结：现在筛出来多少、按什么排的
  function pline(txt) { return txt ? '<div class="pline">' + txt + '</div>' : ''; }
  // 排序按钮：当前排序标给读屏软件，链接保留筛选条件
  function sortLinks(base, f, opts, cur) {
    return '<div class="sorts">排序：' + opts.map(([v, t]) => '<a href="' + base + '?f=' + enc(f) + '&s=' + v + '"' + (v === cur ? ' aria-current="true"' : '') + '>' + t + '</a>').join(' · ') + '</div>';
  }
  const SORT_NAME = { count: '按师父数从多到少', pfm: '按绝招数从多到少', exp: '按经验从高到低', qi: '按气血从高到低', neili: '按内力从高到低', value: '按价值从高到低', weight: '按重量从轻到重', damage: '按最大伤害从高到低', armor: '按防御从高到低' };
  function skills(f, page, sort) {
    const types = [['', '全部'], ['martial', '武功'], ['knowledge', '知识'], ['basic', '基本功夫'], ['pfm', '有绝招'], ['npc', '只有 NPC 会'], ['noteach', '没人教没秘籍'], ['dead', '残留模板']];
    let es = Object.entries(D.skills);
    // 只有 NPC 使用、且持有门派在本版没有收徒入口的，单独标出来：这不是「待查」，是已核对的静态边界。
    const npcClosed = new Set(Object.entries(D.skills).filter(([, s2]) => !s2.dead && !s2.teach.length && !(s2.learn || []).length && !(s2.kt || []).length && !s2.books.length && npcOnlyFacts(s2)?.closed).map(([k2]) => k2));
    if (f === 'npc') es = es.filter(([k2]) => npcClosed.has(k2));
    else if (f === 'noteach') es = es.filter(([, s]) => !s.dead && !s.teach.length && !(s.learn || []).length && !(s.kt || []).length && !s.books.length);
    else if (f === 'dead') es = es.filter(([, s]) => s.dead);
    else if (f === 'basic') es = es.filter(([, s]) => !s.enable.length && s.type === 'martial');
    else if (f === 'pfm') es = es.filter(([, s]) => s.pfm.length);
    else if (f) es = es.filter(([, s]) => s.type === f);
    if (sort === 'count') es.sort((a, b) => b[1].teach.length - a[1].teach.length || byName(a, b));
    else if (sort === 'pfm') es.sort((a, b) => b[1].pfm.length - a[1].pfm.length || byName(a, b));
    else es.sort(byName);
    const pfmN = es.filter(([, s]) => s.pfm.length).length, teachN = es.filter(([, s]) => s.teach.length).length;
    const learnN = es.filter(([, s]) => !s.teach.length && (s.learn || []).length).length;
    // 同名武功（辟邪剑法、玉女剑法）在列表里长得一样；把 id 附在后面，点进去前就能分清。
    const nameN = {};
    for (const s2 of Object.values(D.skills)) nameN[s2.name] = (nameN[s2.name] || 0) + 1;
    const deadN = Object.values(D.skills).filter((s2) => s2.dead).length;
    const moveN = Object.values(D.skills).filter((s2) => s2.orig?.why === 'move').length;
    const skillNote = f === 'noteach' ? '<p class="muted">这里只列有文件、但还没解析到单独教学或秘籍的武功；其中 <b>' + moveN + '</b> 门是主武功的招式，主武功的招式表里已经包含，随主武功习得即可；<b>' + npcClosed.size + '</b> 门已核对为只有 NPC 会、持有门派在本版没有收徒入口（<a href="#/skills?f=npc">单独看</a>）。另有 <a href="#/skills?f=dead">' + deadN + ' 门全库零引用</a>（多半是残留模板），连 NPC 会或别的源码提到都没有，单独列出。</p>'
      : f === 'npc' ? '<p class="muted">这些武功只在 NPC 的 <code>set_skill</code> 里出现，且持有者所属门派在本版源码里没有能真正收徒的 NPC（没有 <code>attempt_apprentice</code>，或只写拒绝），也没有秘籍、任务后教学或 <code>recognize_apprentice</code> 放行记录。玩家无法拜入这些门派，也就没有同门请教的前提。这是静态核对，动态创建和未公开入口仍需实测。</p>'
      : f === 'dead' ? '<p class="muted">除文件自身外，源码里没有创建或引用这些技能文件（注释除外），也没有师父、秘籍或 NPC 会它；多半是残留模板或旧版本文件，也不排除动态拼接路径。零引用不等于绝对学不到，但没有静态入口可核。</p>' : '';
    return '<div class="phead"><h2>武功</h2><div class="muted">武功、知识、基本功夫都在这里；能当兵器技能用的会标出来。</div></div>' +
      chips(types, f, '#/skills', sort) + sortLinks('#/skills', f, [['count', '师父数'], ['pfm', '绝招数']], sort) + pline('筛出 <b>' + es.length + '</b> 门（有师父教 <b>' + teachN + '</b> · 不拜师可请教 <b>' + learnN + '</b> · 有绝招 <b>' + pfmN + '</b>），' + (SORT_NAME[sort] || '按名字排') + '。') + skillNote + listPage(es, listBase('#/skills', f, sort), page, ([k, s]) =>
      row('#/skill/' + enc(k), s.name, s.dead ? '残留模板' : s.teach.length ? s.teach.length + ' 位师父' : s.questBonus ? '师门极小概率传功' : npcClosed.has(k) ? '只有 NPC 会 · 无静态玩家入口' : (s.learn || []).length ? '不拜师可请教 ' + s.learn.length + ' 位' : SPECIAL_SKILL_ROW[k] ? SPECIAL_SKILL_ROW[k] : s.orig ? (SK_WHY[s.orig.why] || [''])[0] : '', (TYPE[s.type] || s.type) + (s.enable.length ? ' · 可当 ' + s.enable.map(skName).join('、') : '') + (sort === 'pfm' ? ' · 绝招 ' + (s.pfm || []).length : '') + (nameN[s.name] > 1 ? ' · ' + k : '')));
  }
  function skill(id) {
    const s = D.skills[id];
    if (!s) return notFound();
    const fams = {};
    for (const [f] of s.teach) { const n = D.npcs[f]; if (n && n.fam) fams[n.fam.n] = 1; }
    // 源码里有成对的同名武功（辟邪剑法、玉女剑法），教的人和秘籍各算各的，不能混成一门。
    const sameName = Object.entries(D.skills).filter(([k2, s2]) => k2 !== id && s2.name === s.name);
    // 同名武功按名字进规划会落到另一门；带 id 进去，规划页合并两门，完整页链接也回得来。
    const planKey = sameName.length ? id : s.name;
    return '<h2>' + esc(s.name) + '</h2><div class="muted">' + esc(id) + ' · ' + esc(TYPE[s.type] || s.type) + '</div>' +
      '<p class="muted"><a class="btn" href="#/plan/' + enc(planKey) + '">按步骤看怎么学 →</a></p>' +
      section('游戏里的说法', helpSkillArts(id, s)) +
      (sameName.length ? section('同名的另一门武功', '<p class="muted">源码里还有 ' + sameName.length + ' 门武功同样叫「' + esc(s.name) + '」，但 id、会教的人和秘籍是分开的，不是同一门：</p><div class="tags">' + sameName.map(([k2]) => skLink(k2).replace('<a ', '<a class="tag" ') + ' <code>' + esc(k2) + '</code>').join('') + '</div>') : '') +
      section('门派', Object.keys(fams).length ? '<div class="tags">' + Object.keys(fams).map((n) => link('fam', n, n).replace('<a ', '<a class="tag" ')).join('') + '</div>' : '') +
      section('可以激发为', s.enable.length ? '<div class="tags">' + s.enable.map((e) => skLink(e).replace('<a ', '<a class="tag" ')).join('') + '</div>' : '') +
      (cmpCands(s).length > 1 ? section('和同类武功比', '<div class="tags"><a class="tag" href="#/cmp/' + enc(id) + '">同类 ' + cmpCands(s).length + ' 门排一排</a></div>') : '') +
      section('学和练', skillGates(s)) +
      section('招式数值（静态 action 表）', skillMoves(s)) +
      section('绝招', s.pfm.length ? pfmTable(s) : '') +
      section('哪里学（会这门功夫的师父，按远近和等级）', s.teach.length ? (() => {
        const rows = s.teach.map(([f, lv]) => ({ f, lv, n: D.npcs[f], e: D.npcs[f] && D.npcs[f].at[0] ? near(D.npcs[f].at[0]) : null }))
          .sort((a, b) => (a.e ? a.e.n : 9999) - (b.e ? b.e.n : 9999) || b.lv - a.lv);
        const best = Math.max(...s.teach.map(([, lv]) => lv));
        const bs = Math.min(...s.teach.map(([, lv]) => lv));
        const top = rows.filter((r) => r.lv === best).slice(0, 3);
        const close = [...rows].sort((a, b) => ((a.e ? a.e.n : 9999) - (b.e ? b.e.n : 9999)) || b.lv - a.lv)[0];
        return '<div class="muted">教的等级从 ' + bs + ' 到 ' + best + ' 级。最高：' + top.map((r) => npcLink(r.f) + '（' + esc(nearOrSpot(r.n, r.e)) + '）').join('、') +
          (close && close.lv !== best ? '；离得最近：' + npcLink(close.f) + '（' + close.lv + ' 级，' + esc(nearOrSpot(close.n, close.e)) + '）' : '') + '</div>' +
          '<table>' + rows.slice(0, 40).map(({ f, lv, n, e }) => {
            const at = n && n.at[0];
            const reqs = ((n && n.rc && n.rc.req) || []).map((r) => r.t).filter(Boolean);
            const gate = reqs.length ? '<br><span class="muted">门槛：' + esc(reqs.slice(0, 3).join('、')) + (reqs.length > 3 ? ' 等' : '') + '</span>'
              : n && n.appNo ? '<br><span class="muted">' + (n.learnSk && n.learnSk.includes(id) ? '不收徒，这门能请教' : '不收徒') + '</span>' : '';
            return '<tr><td>' + npcLink(f) + (n && n.fam ? ' <span class="muted">' + esc(n.fam.n) + '</span>' : '') + (npcPlace(n) ? '<br><span class="muted">' + npcPlace(n) + '</span>' : '') + gate + '</td>' +
              '<td class="n">' + lv + ' 级<br><span class="muted">' + esc(nearOrSpot(n, e)) + '</span></td><td>' + (at ? goBtn(at, '去') : '') + '</td></tr>';
          }).join('') + '</table>' + (rows.length > 40 ? '<p class="muted">另有 ' + (rows.length - 40) + ' 位师父，用搜索找名字。</p>' : '');
      })() : '') +
      ((s.learn || []).length ? section('不拜师也能学（源码 recognize_apprentice 放行）', (() => {
        const rows = s.learn.map(([f, lv]) => ({ f, lv, n: D.npcs[f], e: D.npcs[f] && D.npcs[f].at[0] ? near(D.npcs[f].at[0]) : null }))
          .sort((a, b) => (a.e ? a.e.n : 9999) - (b.e ? b.e.n : 9999) || b.lv - a.lv);
        return '<div class="muted">这些人不收徒，但用 <code>learn</code> 请教时源码会对这门放行（有没有门派、性别、等级等条件因人而异，百科没有逐条解析）。</div>' +
          '<table>' + rows.slice(0, 30).map(({ f, lv, n, e }) => '<tr><td>' + npcLink(f) + (n && n.fam ? ' <span class="muted">' + esc(n.fam.n) + '</span>' : '') +
            (npcPlace(n) ? '<br><span class="muted">' + npcPlace(n) + '</span>' : '') +
            (n && n.learnGate ? '<br><span class="muted">只传' + esc(n.learnGate) + '</span>' : '') + '</td>' +
            '<td class="n">' + lv + ' 级<br><span class="muted">' + esc(nearOrSpot(n, e)) + '</span></td><td>' + (n && n.at[0] ? goBtn(n.at[0], '去') : '') + '</td></tr>').join('') +
          '</table>' + (rows.length > 30 ? '<p class="muted">另有 ' + (rows.length - 30) + ' 位，用搜索找名字。</p>' : '');
      })()) : '') +
      ((s.kt || []).length ? section('做完任务后才会教', (() => {
        const rows = s.kt.map(([f, lv]) => ({ f, lv, n: D.npcs[f], e: D.npcs[f] && D.npcs[f].at[0] ? near(D.npcs[f].at[0]) : null }))
          .sort((a, b) => (a.e ? a.e.n : 9999) - (b.e ? b.e.n : 9999) || b.lv - a.lv);
        return '<div class="muted">源码用 <code>can_learn</code> 标记放行：先完成这个人的任务／剧情，之后用 <code>learn</code> 请教才会教；没做过任务时会被拒绝。</div>' +
          '<table>' + rows.slice(0, 30).map(({ f, lv, n, e }) => '<tr><td>' + npcLink(f) + (n && n.fam ? ' <span class="muted">' + esc(n.fam.n) + '</span>' : '') +
            (npcPlace(n) ? '<br><span class="muted">' + npcPlace(n) + '</span>' : '') + '</td>' +
            '<td class="n">' + (lv || '—') + ' 级<br><span class="muted">' + esc(nearOrSpot(n, e)) + '</span></td><td>' + (n && n.at[0] ? goBtn(n.at[0], '去') : '') + '</td></tr>').join('') +
          '</table>';
      })()) : '') +
      section('学习顺序（秘籍一本一本往上读）', s.books.length > 1 ? (() => {
        const bs = s.books.map((b) => [b, D.items[b].book]).sort((a, b) => a[1].min - b[1].min);
        return '<table>' + bs.map(([b, bk], i) => '<tr><td class="n">' + (i + 1) + '</td><td>' + itemLink(b) + '</td><td class="n">' + bk.min + ' → ' + bk.max + ' 级' +
          (bk.exp ? '<br><span class="muted">要 ' + bk.exp.toLocaleString() + ' 经验</span>' : '') + '</td><td>' + (D.items[b].sold.length ? '<span class="muted">' + npcName(D.items[b].sold[0]) + ' 有卖</span>' : D.items[b].found.length ? '<span class="muted">地上有</span>' : '') + '</td></tr>').join('') +
          '</table><p class="muted">前一本读到头，才能读下一本；读完还有师父能练，见上面「哪里学」。</p>';
      })() : '') +
      section('秘籍', s.books.length ? '<table>' + s.books.map((b) => { const it = D.items[b]; const noSrc = it && !hasSource(it, b) && !(it.orig || []).length; const many = (it && it.book && it.book.many || []).length; const mi = many > 1 ? (it.book.many || []).indexOf(id) : -1; const title = mi >= 0 && it.book.titles && it.book.titles[mi] ? it.book.titles[mi] : ''; const bk = it && it.book; const reqs = []; if (bk && bk.exp) reqs.push('需经验 ' + bk.exp.toLocaleString() + (bk.expFn ? '（函数判定）' : '')); if (bk && bk.need) reqs.push('先会 ' + Object.entries(bk.need).map(([s2, v]) => skName(s2) + (v.v != null ? ' ≥ ' + v.v : '')).join('、')); if (bk && bk.jing) reqs.push('每行精神 ' + bk.jing); return '<tr><td>' + itemLink(b, title || undefined) + (reqs.length ? '<br><span class="muted">' + reqs.join(' · ') + '</span>' : '') + '</td><td class="n">' + (bk ? bk.min + '→' + bk.max + ' 级' : '') + (many > 1 ? '<br><span class="muted">可能是 ' + many + ' 门之一</span>' : '') + (noSrc ? '<br><span class="muted">资料里没查到这本书的出处，见<a href="#/gap">缺口说明</a></span>' : '') + '</td></tr>'; }).join('') + '</table>' : '') +
      (s.teach.length || (s.learn || []).length ? '<p class="muted"><a href="#/learnskill/' + enc(id) + '">我想学这门：谁教、差什么条件 →</a></p>' : '') +
      (s.teach.length || s.books.length ? '' : section('怎么学到', ((s.learn || []).length ? '<div class="note">这门没有常规拜师或秘籍记录，但有 ' + s.learn.length + ' 位不收徒的师父肯用 <code>learn</code> 请教（见上表）。</div>' : '') +
        ((s.kt || []).length ? '<div class="note">这门要完成特定任务后才会教：先做上表师父的任务／剧情，再用 <code>learn</code> 请教（源码用 <code>can_learn</code> 放行）。</div>' : '') +
        (s.questBonus ? '<div class="note">师门任务极小概率传功：按时完成师门任务时约有 0.01% 会把一门尚未学会的武功直接赋到 50 级，池子里共 ' + ((D.quests && D.quests.skillRewards || []).length) + ' 门；这不是稳定学习途径。</div>' : '') + skillOrigHtml(id, s) + specialSkillSource(id) + npcOnlyNote(s))) +
      '<p class="muted">会这门功夫的人物共 ' + s.know + ' 个。</p>';
  }

  function npcs(f, page, sort) {
    const opts = [['', '全部'], ['teach', '能拜师'], ['sell', '卖东西'], ['fam', '有门派'], ['good', '正派'], ['evil', '邪派'], ['noat', '没有固定位置'], ['dead', '残留模板']];
    let es = Object.entries(D.npcs);
    if (f === 'noat') es = es.filter(([, n]) => !n.at.length);
    if (f === 'dead') es = es.filter(([, n]) => !(n.at || []).length && !(n.orig || []).length && !(n.randAt || []).length && !n.refAny);
    if (f === 'teach') es = es.filter(([, n]) => n.teach && n.fam);
    else if (f === 'sell') es = es.filter(([, n]) => n.sell.length);
    else if (f === 'fam') es = es.filter(([, n]) => n.fam);
    else if (f === 'good') es = es.filter(([, n]) => n.shen > 0);
    else if (f === 'evil') es = es.filter(([, n]) => n.shen < 0);
    if (sort === 'qi') es.sort((a, b) => b[1].qi - a[1].qi || b[1].exp - a[1].exp);
    else if (sort === 'neili') es.sort((a, b) => b[1].neili - a[1].neili || b[1].exp - a[1].exp);
    else es.sort((a, b) => b[1].exp - a[1].exp);
    const teachN = es.filter(([, n]) => n.teach && n.fam).length, sellN = es.filter(([, n]) => n.sell.length).length;
    // 同名、同门派、同位置（或都没位置）的 NPC 在列表里会一模一样；只有这种撞车的才补文件路径。
    const subOf = (n, f) => (NPC_SPAWN_SHORT[f] || NPC_NO_ENTRY_SHORT[f]) && !(n.at || []).length && !(n.randAt || []).length ? (NPC_SPAWN_SHORT[f] || NPC_NO_ENTRY_SHORT[f]) : !(n.at || []).length && !(n.randAt || []).length && !(n.orig || []).length && !n.refAny ? '全库零引用' : n.at[0] ? roomLabel(n.at[0]) : (n.randAt || []).length ? '随机刷新：' + roomLabel(n.randAt[0]) + (n.randAt.length > 1 ? ' 等 ' + n.randAt.length + ' 间' : '') : n.orig ? (n.orig.length ? (npcHasMk(n) ? '由「' + origLabel(n.orig[0][0], n.orig[0][3]) + '」生成' : '只在「' + origLabel(n.orig[0][0], n.orig[0][3]) + '」里被提到') : '查不到怎么出现') : n.title;
    const rightOf = (n) => n.fam ? n.fam.n : '';
    const sigN = {};
    for (const [k, n] of Object.entries(D.npcs)) {
      const sig = n.name + '\u0000' + (n.nick || '') + '\u0000' + rightOf(n) + '\u0000' + subOf(n, k);
      sigN[sig] = (sigN[sig] || 0) + 1;
    }
    const noatRand = f === 'noat' ? es.filter(([, n]) => (n.randAt || []).length).length : 0;
    const noatOrig = f === 'noat' ? es.filter(([, n]) => !(n.randAt || []).length && (n.orig || []).length).length : 0;
    const noatMk = f === 'noat' ? es.filter(([, n]) => !(n.randAt || []).length && npcHasMk(n)).length : 0;
    const noatMention = f === 'noat' ? es.filter(([, n]) => !(n.randAt || []).length && (n.orig || []).length && !npcHasMk(n)).length : 0;
    const noatZero = f === 'noat' ? es.filter(([, n]) => !(n.orig || []).length && !(n.randAt || []).length && !n.refAny).length : 0;
    const noatKnown = f === 'noat' ? es.filter(([k]) => NPC_SPAWN_SHORT[k]).length : 0;
    const noatKnownExtra = Math.max(0, noatKnown - noatMk);
    const noatNoEntry = f === 'noat' ? es.filter(([k]) => NPC_NO_ENTRY_SHORT[k]).length : 0;
    const noatNote = f === 'noat' ? '<p class="muted">这 ' + es.length + ' 人里，<b>' + noatRand + '</b> 人只可能在某些房间随机刷新，<b>' + noatOrig + '</b> 人有源码出处（其中 <b>' + noatMk + '</b> 人明确写了创建调用，<b>' + noatMention + '</b> 人只是被提到、没识别到生成），<b>' + (es.length - noatRand - noatOrig - noatZero) + '</b> 人有别处引用，<b>' + noatZero + '</b> 人全库零引用（多半是残留模板，见<a href="#/npcs?f=dead">残留模板</a>）；有引用的会写在行末的出处里。' + (noatKnown ? '其中 <b>' + noatKnown + '</b> 人的出现场景已单独核对' + (noatKnownExtra ? '（<b>' + noatKnownExtra + '</b> 人由房间、剧情或系统脚本按需加载／生成，没有算进 <code>new</code>／<code>clone_object</code> 创建）' : '') + '，行末写了具体触发场景' + (noatNoEntry ? '；另有 <b>' + noatNoEntry + '</b> 人只有被注释或未启用的引用，未找到入口' : '') + '。' : '') + '</p>' : '';
    const deadNote = f === 'dead' ? '<p class="muted">除文件自身外，源码里没有创建或引用这些人物文件（注释除外），也没有固定位置、随机刷新或生成记录；多半是残留模板或旧版本文件，也不排除动态拼接路径。零引用不等于游戏里绝对见不到，但没有静态入口可核。</p>' : '';
    const anyStatRange = es.some(([, n]) => varyR(n.expRange) || varyR(n.qiRange) || varyR(n.neiliRange));
    const sortStat = (n) => sort === 'qi' ? '气血 ' + statText(n.qi, n.qiRange) : sort === 'neili' ? '内力 ' + statText(n.neili, n.neiliRange) : '经验 ' + expText(n);
    return '<div class="phead"><h2>人物</h2><div class="muted">资料里的大多数 NPC 能查到固定位置；只会随机刷新、在剧情里出现或由系统叫出来的，位置可能查不到，点「没有固定位置」看这些。「正派／邪派」按 NPC 的 <code>shen_type</code> 分，师门任务要求你和掌门立场相容。也可以直接搜「正派」「邪派」。</div></div>' +
      chips(opts, f, '#/npcs', sort) + sortLinks('#/npcs', f, [['exp', '经验'], ['qi', '气血'], ['neili', '内力']], sort) + pline('筛出 <b>' + es.length + '</b> 个（可拜师 <b>' + teachN + '</b> · 卖东西 <b>' + sellN + '</b>），' + (SORT_NAME[sort] || '按经验从高到低') + '。' + (anyStatRange ? '<span class="muted">有随机范围的人物按本次抓取值排序，行内数值是区间。</span>' : '')) + noatNote + deadNote + listPage(es, listBase('#/npcs', f, sort), page, ([k, n]) => {
        const sub = subOf(n, k), sig = n.name + '\u0000' + (n.nick || '') + '\u0000' + rightOf(n) + '\u0000' + sub;
        return row('#/npc/' + enc(k), n.name + (n.nick ? '「' + n.nick + '」' : ''), rightOf(n), sub + ' · ' + sortStat(n) + (n.rand ? ' · 名字随机' : '') + (sigN[sig] > 1 ? ' · ' + k.split('/').filter(Boolean).slice(-2).join('/') : ''));
      });
  }
  // 拜师条件逐条比对。c = [键, 运算, 值]，含义是「玩家的这项 运算 值 时师父拒绝」。
  function statOf(st, k) {
    if (k === 'gender' || k === 'class' || k === 'fam') return st[k] || '';
    const [g, x] = k.split(':');
    return ((st[g] || {})[x]) || 0;
  }
  function refused(st, c) {
    const v = statOf(st, c[0]), w = c[2];
    switch (c[1]) {
      case '<': return v < w; case '<=': return v <= w; case '>': return v > w; case '>=': return v >= w;
      case '==': return v === w; case '!=': return v !== w;
    }
    return false;
  }
  function reqOk(st, r) {
    if (r.any) return r.any.some((c) => c && !refused(st, c));
    if (r.c) return !refused(st, r.c);
    return null;
  }
  const CLASS_CN = { bonze: '和尚', taoist: '道士', beggar: '乞丐', dancer: '舞者', eunach: '太监', scholar: '书生', lama: '喇嘛', fighter: '武士',
    swordsman: '剑客', huanxi: '欢喜佛', officer: '官员', alchemist: '炼丹', yaoshi: '药师' };
  // ---------- 差的条件怎么补 ----------
  // 从你现在的房间走过去要多远（只走路；远的按 fly 落脚点再走算）
  let DIST = null, DISTFROM = null;
  function distFrom(from) {
    if (DISTFROM === from && DIST) return DIST;
    const d = {};
    if (from && D.rooms[from]) {
      d[from] = 0;
      const q = [from];
      for (let h = 0; h < q.length; h++) {
        const r = D.rooms[q[h]];
        const nx = Object.values(r.e || {}).concat((r.x || []).map((x) => x.t));
        for (const t of nx) if (D.rooms[t] && !(t in d)) { d[t] = d[q[h]] + 1; q.push(t); }
      }
    }
    DIST = d; DISTFROM = from;
    return d;
  }
  // [花费, 说明]：花费只用来排序，fly 一次按 12 步算
  function costTo(f, st) {
    const d = st && st.room ? distFrom(st.room) : {};
    const g = D.rooms[f] && D.rooms[f].go;
    const walk = f in d ? d[f] : Infinity, fly = g ? 12 + g.steps.length : Infinity;
    if (walk === 0) return [0, '就在这里'];
    if (walk <= fly) return walk === Infinity ? [Infinity, ''] : [walk, '走 ' + walk + ' 步'];
    return [fly, 'fly ' + g.fly + (g.steps.length ? ' 再走 ' + g.steps.length + ' 步' : '')];
  }
  function npcCost(nf, st) {
    let best = [Infinity, ''];
    for (const f of D.npcs[nf].at || []) { const c = costTo(f, st); if (c[0] < best[0]) best = c; }
    return best;
  }
  // 谁能教你这门技能到 need 级
  function teachersOf(s, need, st, target) {
    const fam = (st && st.fam) || (target && target.fam && target.fam.n) || '';
    const out = [];
    for (const [nf, m] of Object.entries(D.npcs)) {
      if (target && m === target) continue;
      const lv = (m.sk || {})[s] || 0;
      if (lv < need || !(m.at || []).length) continue;
      let how, rank;
      if (m.lt === 1) { how = '谁都教'; rank = 0; }
      else if (m.teach && m.fam && m.fam.n === fam) {
        if (st && st.fam) { how = '本门'; rank = 0; }
        else { const b = canJoin(m, st || {}); how = b === 0 ? '拜他为师后能学，条件都满足' : b > 0 ? '拜他为师后能学，他还有 ' + b + ' 条拜师条件你不满足' : '拜他为师后能学'; rank = b === 0 ? 1 : 2; }
      } else if (m.lt === 2) { how = '有条件才教（交学费或做过任务）'; rank = 3; }
      else continue;
      const near1 = near((m.at || [])[0]) || null;
      out.push({ nf, lv, how, rank, cost: st && st.room ? npcCost(nf, st) : [near1 ? near1.n : 9999, near1 ? near1.name + ' 走 ' + near1.n + ' 步' : '走不到'], near: near1 });
    }
    out.sort((a, b) => a.rank - b.rank || a.cost[0] - b.cost[0] || a.lv - b.lv);
    return out;
  }
  function booksOf(s, cur) {
    return (D.skills[s] ? D.skills[s].books : []).filter((f) => D.items[f] && D.items[f].book && D.items[f].book.max > cur)
      .map((f) => [f, D.items[f]]).sort((a, b) => a[1].book.min - b[1].book.min);
  }
  const listTeachers = (ts) => '<ul class="how">' + ts.slice(0, 5).map((t) => '<li>' + npcLink(t.nf) + ' <span class="muted">' +
    t.lv + ' 级 · ' + esc(t.how) + (t.cost[1] ? ' · ' + esc(t.cost[1]) : '') + '</span></li>').join('') +
    (ts.length > 5 ? '<li class="muted">另有 ' + (ts.length - 5) + ' 人</li>' : '') + '</ul>';
  const listBooks = (bs) => '<ul class="how">' + bs.slice(0, 3).map(([f, it]) => '<li>秘籍 ' + itemLink(f) + ' <span class="muted">' +
    it.book.min + '~' + it.book.max + ' 级能读' + ((it.sold || []).length ? ' · ' + esc(npcName(it.sold[0])) + '在卖' : '') + '</span></li>').join('') + '</ul>';
  // 一个比较式 c = [键, 运算, 值]（玩家「运算 值」时被拒）→ { short, html }
  const BASIC_ATTR = { int: ['literate', 10, '学「读书写字」，每 10 级悟性 +1'], con: ['force', 10, '练「基本内功」，每 10 级根骨 +1'],
    dex: ['dodge', 10, '练「基本轻功」，每 10 级身法 +1'] };
  function hintC(c, st, target) {
    const [k, op, w] = c, [g, x] = k.split(':'), cur = statOf(st, k);
    const no = (why) => ({ short: why, html: '<div class="how no">' + esc(why) + '</div>' });
    const box = (txt, extra) => ({ short: txt.split('。')[0], html: '<div class="how">' + esc(txt) + (extra || '') + '</div>' });
    if (g === 'b' || g === 'e') {
      const need = op === '<' ? w : op === '<=' ? w + 1 : 0;
      if (!need) return no('这门武功练得太高了，师父不收，没法降回去。');
      const base = (st.b || {})[x] || 0;
      const ts = teachersOf(x, need, st, target), bs = booksOf(x, base);
      const nm = D.skills[x] ? D.skills[x].name : x;
      let txt = '要把「' + nm + '」练到 ' + need + ' 级，现在 ' + (g === 'e' ? '有效 ' + cur : base) + ' 级。';
      if (g === 'e') txt += '有效等级 = 基本等级 + 激发到它上面的高级武功等级，学一门能激发成它的武功也算。';
      if (!ts.length && !bs.length) txt += target && target.fam && !(st && st.fam) ? '先拜入' + target.fam.n + '，跟本门师父学。' : '百科里没找到能教到这个等级的人。';
      const t0 = ts[0];
      const r = box(txt, (ts.length ? listTeachers(ts) : '') + (bs.length ? listBooks(bs) : ''));
      if (t0) r.short = '找' + npcName(t0.nf) + '学' + nm + (t0.cost[1] ? '（' + t0.cost[1] + '）' : '');
      else if (bs.length) r.short = '读' + bs[0][1].name;
      return r;
    }
    if (g === 'a') {
      const diff = op === '<' ? w - cur : op === '<=' ? w + 1 - cur : 0;
      if (diff <= 0) return no('这项太高了，补不了。');
      if (x === 'per') return box('容貌还差 ' + diff + ' 点。练武功补不了，只能用元宝商城的胭脂（<code>yan zhi</code>），每次 +1–3，最多到 30。');
      if (x === 'kar') return no('福缘是出生时定下的，没有道具能改。');
      if (x === 'str') return box('膂力还差 ' + diff + ' 点。拳脚类基本功（基本拳法、掌法、指法、手法、爪法、扑击格斗）每 30 级膂力 +1，几门加在一起算。');
      const [sk, per, how] = BASIC_ATTR[x];
      const lv = ((st.b || {})[sk] || 0) + diff * per;
      const ts = teachersOf(sk, lv, st, target);
      const r = box((ATTR.find((a) => a[0] === x) || [x, x])[1] + '还差 ' + diff + ' 点。' + how + '，要练到 ' + lv + ' 级。', ts.length ? listTeachers(ts) : '');
      r.short = how.split('，')[0] + '到 ' + lv + ' 级';
      return r;
    }
    if (g === 'p') {
      const need = op === '<' ? w - cur : op === '>' ? cur - w : 0;
      switch (x) {
        case 'combat_exp': return op === '>' ? no('经验太高了，这位师父只收新手，补不了。') : box('经验还差 ' + need + '。经验靠打架和做任务涨（师门任务、自动师门）。');
        case 'shen': return op === '<' ? box('正气还差 ' + need + '。正气靠杀坏人、邪派人物，做正派的任务涨。')
          : box('要邪气（神在 ' + w + ' 以下），还差 ' + need + '。邪气靠杀好人、正派人物涨。');
        case 'max_neili': return box('内力上限还差 ' + need + '。靠打坐（dazuo，可以用自动修炼）涨，基本内功越高，上限能练得越高。');
        case 'max_jingli': return box('精力上限还差 ' + need + '。靠吐纳（tuna）涨。');
        case 'age': return op === '<' ? box('年龄还差 ' + need + ' 岁，在线时间长了自然会长。') : no('年纪太大了，补不了。');
        case 'per': return box('容貌还差 ' + need + ' 点。练武功补不了，只能用元宝商城的胭脂（每次 +1–3，最多到 30）。');
        case 'kar': return no('福缘是出生时定下的，没有道具能改。');
        case 'int': case 'str': case 'con': case 'dex': return box((ATTR.find((a) => a[0] === x) || [x, x])[1] + '还差 ' + need + ' 点。先天值只能靠升级攒的天赋点随机加，或吃对应仙丹（神力丸、醍醐仙丹、洗髓丹、火红仙丹，每种最多成功 5 颗）。');
      }
      return box('「' + x + '」还差 ' + need + '。');
    }
    if (k === 'gender') return no('性别改不了，补不了。');
    if (k === 'class') {
      if (op === '==') return no('已经是这个身份的不收，补不了。');
      const gv = ((D.cls || {})[w] || []).filter((f) => D.npcs[f] && D.npcs[f] !== target && (D.npcs[f].at || []).length);
      const nm = CLASS_CN[w] || w;
      const ts = gv.map((nf) => ({ nf, lv: 0, how: D.npcs[nf].fam ? D.npcs[nf].fam.n : '', rank: 0, cost: npcCost(nf, st) })).sort((a, b) => a.cost[0] - b.cost[0]);
      const r = box('要先变成' + nm + '。下面这些人收你（拜师或剃度）时会改你的身份：', ts.length ? '<ul class="how">' + ts.slice(0, 5).map((t) => '<li>' + npcLink(t.nf) +
        ' <span class="muted">' + esc(t.how) + (t.cost[1] ? ' · ' + esc(t.cost[1]) : '') + '</span></li>').join('') + '</ul>' : '');
      if (ts[0]) r.short = '先找' + npcName(ts[0].nf) + '变成' + nm;
      return r;
    }
    if (k === 'fam') {
      if (op === '==') return no('不收' + w + '的人，补不了。');
      if (st.fam && st.fam !== w) return no('你已经是' + st.fam + '的人了，要改投' + w + '只能先叛师（会被记过）。');
      const ms = (D.fams[w] || []).filter((f) => D.npcs[f].teach && (D.npcs[f].at || []).length).map((nf) => ({ nf, bad: canJoin(D.npcs[nf], st), cost: npcCost(nf, st) }))
        .filter((m) => m.bad === 0 || m.bad === -1).sort((a, b) => (a.bad === 0 ? 0 : 1) - (b.bad === 0 ? 0 : 1) || D.npcs[a.nf].exp - D.npcs[b.nf].exp);
      const r = box('要先拜入' + w + '的低辈分师父。你现在就能拜的：', ms.length ? '<ul class="how">' + ms.slice(0, 5).map((m) => '<li>' + npcLink(m.nf) +
        ' <span class="muted">' + genLabel(D.npcs[m.nf]) + (m.bad === -1 ? ' · 没读出条件' : '') + (m.cost[1] ? ' · ' + esc(m.cost[1]) : '') + '</span></li>').join('') + '</ul>' : '<div class="muted">没找到条件都满足的。</div>');
      if (ms[0]) r.short = '先拜' + npcName(ms[0].nf);
      return r;
    }
    return { short: '', html: '' };
  }
  function howTo(r, st, target) {
    if (r.c) return hintC(r.c, st, target);
    if (r.any) {
      const hs = r.any.filter((c) => c && refused(st, c)).map((c) => hintC(c, st, target));
      return { short: hs[0] ? hs[0].short : '', html: '<div class="muted">满足其中一项就行：</div>' + hs.map((h) => h.html).join('') };
    }
    return { short: '', html: '' };
  }
  function failing(n, st) { return ((n.rc && n.rc.req) || []).filter((r) => reqOk(st, r) === false); }
  function mark(ok) { return ok === null ? '' : ok ? '<b class="ok">✓</b> ' : '<b class="no">✗</b> '; }
  function recruitBox(n, st, f) {
    const rc = n.rc || { req: [], said: [], daily: 0 };
    let bad = 0, known = 0;
    const li = rc.req.map((r) => {
      let t = esc(r.t);
      if (r.s && D.skills[r.s]) { const nm = esc(D.skills[r.s].name); t = t.replace(nm, skLink(r.s)); }
      const ok = st ? reqOk(st, r) : null;
      if (ok !== null) { known++; if (!ok) bad++; }
      return '<li>' + mark(ok) + t + (ok === false ? howTo(r, st, n).html : '') + '</li>';
    });
    if (rc.daily) li.push('<li>每天收徒有名额，满了要第二天再来</li>');
    let famOk = null;
    if (st) {
      famOk = !st.fam || st.fam === n.fam.n;
      known++; if (!famOk) bad++;
    }
    li.push('<li class="muted">' + mark(famOk) + '通用：没有拜过别的门派' + (st && st.fam ? '（你现在是' + esc(st.fam) + '）' : '') + '、没有叛过师</li>');
    const verdict = !st ? '<div class="muted" id="rcwho">打开游戏并登录后，这里会逐条对照你的角色。</div>'
      : '<div class="rcv ' + (bad ? 'no' : 'ok') + '">' + esc(st.name || '你') + '：' +
        (bad ? '还差 ' + bad + ' 条' : known ? '读得出的条件都满足了，可以去拜师' : '没有读出可比对的条件') + '</div>';
    if (st && st.fam && st.fam !== n.fam.n) li[li.length - 1] += '<div class="how no">已经入了别的门派，要拜这位师父只能先叛师。</div>';
    return verdict + baiBtn(f, n, st, bad) + '<ul class="rc">' + li.join('') + '</ul>' +
      (!rc.req.length ? '<div class="muted">' + (rc.none ? '源码里没有额外门槛，这个师父会直接收徒。' : '源码里没有读出具体的属性要求' + (rc.said.length ? '，下面是师父拒绝时说的话' : '') + '。') + '</div>' : '') +
      (rc.said.length ? '<div class="said">' + rc.said.map((s) => '<div>「' + esc(s) + '」</div>').join('') + '</div>' : '');
  }
  // 「去拜师」：走到师父那里发 apprentice <id>，结果在游戏里显示
  function baiBtn(f, n, st, bad) {
    if (!f || !n.id) return '';
    if (!(n.at || []).length) return '<div class="muted">不知道这位师父在哪个房间，没法带你去拜师。</div>';
    if (st && st.master && st.master === n.id && st.fam === n.fam.n) return '<div class="muted">已经是你的师父了。</div>';
    const r = D.rooms[n.at[0]];
    const cmds = r && r.go ? ['fly ' + r.go.fly].concat(r.go.steps) : [];
    return '<div class="go"><button data-file="' + esc(n.at[0]) + '" data-then="apprentice ' + esc(n.id) + '" data-who="' + esc(n.name) + '" data-go="' +
      esc(cmds.concat(['apprentice ' + n.id]).join(';')) + '">去拜师</button>' +
      (bad ? ' <span class="muted">还有 ' + bad + ' 条不满足，去了多半会被拒绝</span>' : ' <span class="muted">走到' + esc(n.name) + '那里发 <code>apprentice ' + esc(n.id) + '</code></span>') + '</div>';
  }

  // 问话：写死的直接给原文，写在函数里的把条件与几种回答都摊开

  // 从一句话里认出武功名，换成链接（「临济十二庄 100 级以上」→ 可点）
  let SKBYNAME = null;
  function skillByName(nm) {
    if (!SKBYNAME) { SKBYNAME = new Map(); for (const [k, v] of Object.entries(D.skills || {})) if (v.name) SKBYNAME.set(v.name, k); }
    return SKBYNAME.get(nm) || '';
  }
  let SKNAMES = null;
  function condHtml(x) {
    let h = esc(x);
    if (!SKNAMES) { console.log(''); }
    skillByName('x');
    if (!SKNAMES) SKNAMES = [...SKBYNAME.keys()].sort((a, b) => b.length - a.length);
    for (const nm of SKNAMES) {
      if (nm.length < 2 || h.indexOf(nm) < 0) continue;
      h = h.split(nm).join('<a href="#/skill/' + encodeURIComponent(SKBYNAME.get(nm)) + '">' + nm + '</a>');
    }
    if (/经验 |神 /.test(x)) h += ' <a class="mini" href="#/start">怎么攒</a>';
    return h;
  }
  // 「谁教这门」：从 npcs 的 map 反查
  let TASMAP = null;
  function teachersForSkill(sid) {
    if (!TASMAP) { TASMAP = new Map(); for (const [f, n] of Object.entries(D.npcs || {})) for (const v of Object.values(n.map || {})) { if (!TASMAP.has(v)) TASMAP.set(v, []); if (TASMAP.get(v).indexOf(f) < 0) TASMAP.get(v).push(f); } }
    return TASMAP.get(sid) || [];
  }

  function askTable(n) {
    const qa = (n.qa || []).filter((e) => e && e.k);
    // 资料里查不到问话的 NPC：说明白是「没有」还是「查不到」，别让人以为百科漏了
    if (!qa.length && !(n.ask || []).length) return noAskNote(n);
    const src = qa.length ? qa : (n.ask || []).map(([k, v]) => ({ k, a: v, ans: v ? [v] : [], cond: [], give: [] }));
    // 同一段问话函数常挂在好几个关键词下（「黑索 / hei suo / black whip」）；合并成一行，关键词并排列出。
    const groups = new Map();
    for (const e of src) {
      const key = [e.fn || '', (e.ans || []).join('\u0001'), (e.cond || []).join('\u0001'), (e.items || []).join('\u0001'), (e.give || []).join('\u0001')].join('\u0000');
      if (!groups.has(key)) groups.set(key, Object.assign({}, e, { ks: [e.k] }));
      else groups.get(key).ks.push(e.k);
    }
    const rows = [...groups.values()].map((e) => {
      const ans = e.ans && e.ans.length ? e.ans : (e.a ? [e.a] : []);
      let body = '';
      if (ans.length) {
        body += '<div class="sayline">「' + esc(ans[0]) + '」</div>';
        if (ans.length > 1) body += '<div class="alt">' + ans.slice(1).map((x) => '或「' + esc(x) + '」').join('<br>') + '</div>';
      }
      if ((e.cond || []).length) body += '<div class="need">前提：' + e.cond.map((x) => condHtml(x)).join('、') + '</div>';
      if ((e.give || []).length) body += '<div class="tags">' + e.give.map((x) => '<span class="tag">' + esc(x) + '</span>').join('') + '</div>';
      if ((e.items || []).length) body += '<div class="tags">问完会给／生成：' + e.items.map((x) => itemLink(x)).join('、') + '</div>';
      if ((e.cond || []).some((x) => /以上/.test(x))) {
        const sk = (e.cond.find((x) => /\d+ 级以上/.test(x)) || '').replace(/\s*\d+ 级以上$/, '');
        const sid = sk && skillByName(sk);
        const ts = sid ? teachersForSkill(sid) : [];
        if (ts.length) body += '<div class="from">这门功夫这 ' + ts.length + ' 位都教：' + ts.slice(0, 6).map((f) => npcLink(f)).join('、') + (ts.length > 6 ? ' 等' : '') + '</div>';
        if (!ts.length && sk) body += '<div class="from">「' + esc(sk) + '」资料里没有固定教它的师父，多半要靠秘籍或奇遇。</div>';
        if (/经验 /.test(e.cond.join(''))) body += '<div class="from">经验和神靠打怪、交任务攒：<a href="#/npcs">找个好打的对手</a> · <a href="#/quest">任务在哪里接</a></div>';
      }
      if (!ans.length && !(e.cond || []).length) body = '<span class="muted">这一问由源码里的 ' + (e.fn ? '<code>ask_' + esc(e.fn.replace(/^ask_/, '')) + '</code> ' : '函数') + '回答，答案要看他当时的情形（多半跟你的任务进度有关）。</span>';
      return '<tr><td class="kw">' + esc(e.ks[0]) + (e.ks.length > 1 ? '<div class="muted">' + e.ks.slice(1).map((x) => esc(x)).join(' / ') + '</div>' : '') + '</td><td>' + body + '</td></tr>';
    }).join('');
    const id = n.id || (n.id ? n.id : '');
    const first = qa[0] ? qa[0].k : (n.ask && n.ask[0] ? n.ask[0][0] : '…');
    return '<div class="ask-sim"><label>问话模拟 <input data-ask-filter type="search" placeholder="输入关键词筛问法" autocomplete="off"></label><span class="muted">输入关键词后只显示匹配的话题；下面是源码中可能的回答和前提。</span></div>' +
      '<table class="ask">' + rows + '</table><p class="muted">游戏里直接说「ask ' + esc(Array.isArray(id) ? id[0] : id || '…') + ' ' + esc(first) + '」。</p>';
  }

  // 一句话说清这个 NPC 为什么没有问话
  function noAskNote(n) {
    if ((n.story || []).length) return '';
    if (n.deadAsk) return '<div class="noask"><p class="muted">源码里这段问话的键写成了 <code>' + esc(n.deadAsk) + '</code>，而游戏里的 <code>ask</code> 只读 <code>inquiry</code>，所以问了不会有反应。这里不把它算成能回答的话头。</p></div>';
    if (n.dlg) return '<div class="noask"><p class="muted">这个人用 <code>accept_ask</code> 按当时情形动态回答，源码里没有固定的话题表；答什么取决于你的任务进度，所以这里列不出来。</p></div>';
    const sell = (n.sell || []).length, teach = !!n.teach, fam = n.fam && n.fam.n;
    const bits = [];
    if (fam) bits.push('门派「' + fam + '」');
    if (teach) bits.push('能收徒');
    if (sell) bits.push('卖 ' + sell + ' 样东西');
    else if (n.sellMissing) bits.push('源码里登记过卖货（物品文件缺失）');
    if (n.nick) bits.push('绰号「' + n.nick + '」');
    else if (n.title) bits.push('身份「' + n.title + '」');
    if (n.sk && Object.keys(n.sk).length) bits.push('会 ' + Object.keys(n.sk).length + ' 门功夫');
    const body = bits.length
      ? '<p class="muted">这个人' + esc(bits.join('、')) + '，但资料里没有登记他能回答的话头（<code>ask</code> 话题表里没有他）。可能是靠剧情动作对话，也可能真的只能看、不能问。<a href="#/ask/' + enc(n.name) + '">用任务向导找和他有关的下一步 →</a></p>'
      : '<p class="muted">资料里没有登记这个人的任何问话，也没有门派、武功、买卖：多半是场景里的路人。<a href="#/npcs?f=noat">看看还有哪些查不到位置的人</a></p>';
    return '<div class="noask">' + body + '</div>';
  }

  // ---------- 问话/任务决策：把所有 NPC 的话头、前提和奖励聚合成下一步 ----------
  function askDecisionPage(query) {
    const q = String(query || '').trim().toLowerCase();
    const iname = (x) => ((D.items[x] || {}).name || '');
    const terms = q ? q.split(/\s+/).filter(Boolean) : [];
    const cand = [];
    for (const [f, n] of Object.entries(D.npcs || {})) {
      const sect = (n.fam && n.fam.n) || '';
      const place = atOf(f) ? roomName(atOf(f)) : randWhereText(f);
      for (const e of (n.qa || []).filter((x) => x && x.k)) {
        const hay = [n.name, sect, place, e.k, e.a, ...(e.ans || []), ...(e.cond || []), ...(e.give || []), ...(e.items || []), ...(e.items || []).map(iname)].join(' ').toLowerCase();
        cand.push({ f, n, e, kind: 'ask', hay });
      }
      for (const st of (n.story || [])) {
        const hay = [n.name, sect, place, st.say, st.fn, st.ob, iname(st.ob), ...(st.cond || []), ...(st.gifts || []), ...(st.gifts || []).map(iname), ...(st.learn || [])].join(' ').toLowerCase();
        cand.push({ f, n, e: st, kind: 'story', hay });
      }
    }
    const base = q ? cand : cand.filter((x) => x.kind === 'ask');
    let hits = base.filter((x) => !q || terms.every((t) => x.hay.includes(t)));
    let loose = false;
    if (!hits.length && terms.length > 1) {
      hits = base.filter((x) => terms.some((t) => x.hay.includes(t)));
      loose = hits.length > 0;
    }
    if (hits.length && terms.length > 1) {
      const score = (x) => terms.filter((t) => x.hay.includes(t)).length;
      hits = hits.slice().sort((a, b) => score(b) - score(a));
    }
    const rows = hits.slice(0, 160).map(({ f, n, e, kind }) => {
      const topic = kind === 'ask' ? e.k : (e.ob ? '交 ' + (iname(e.ob) || String(e.ob).split('/').pop()) : '剧情动作');
      const ans = (e.ans && e.ans.length ? e.ans[0] : e.a || (e.say && e.say[0]) || '').replace(/\$[Nn]/g, '你');
      const cond = (e.cond || []).slice(0, 4).map((x) => condHtml(x)).join('、');
      const give = [...(e.give || e.gifts || []), ...(e.items || [])].slice(0, 4).map((x) => D.items[x] ? itemLink(x) : '<span class="tag">' + esc(String(x).split('/').pop()) + '</span>').join('、');
      const learn = (e.learn || []).slice(0, 3).map((x) => D.skills[x] ? skLink(x) : esc(x)).join('、');
      return '<tr><td>' + npcLink(f) + '<br><span class="muted">' + (whereHtml(f) || '不固定位置') + '</span></td><td><code>' + esc(topic) + '</code><br>' + (ans ? '「' + esc(ans) + '」' : '<span class="muted">源码函数回答，取决于当前进度</span>') + '</td><td>' +
        (cond ? '<div class="need">前提：' + cond + '</div>' : '<span class="muted">无静态前提</span>') + (give ? '<div>得到：' + give + '</div>' : '') + (learn ? '<div>学到：' + learn + '</div>' : '') +
        '</td><td><a class="mini" href="#/npc/' + enc(f) + '">看人物</a></td></tr>';
    }).join('');
    return '<h2>任务向导：问谁、说什么、下一步</h2><div class="muted">把 NPC 的问话和剧情动作集中查。输入物品、武功、任务关键词，会同时搜话题、回答、前提和奖励；点人物页看完整剧情线。</div>' +
      '<form id="ask-go-form" class="routeform"><label>目标关键词 <input id="ask-go-q" type="search" value="' + esc(query || '') + '" placeholder="例如：易经、拜师、九阴" autofocus></label><button class="btn">查下一步</button></form>' +
      (q ? '<p class="pline">找到 <b>' + hits.length + '</b> 条相关线索' + (hits.length > 160 ? '（只显示前 160 条）' : '') + '</p>' + (loose ? '<p class="muted">没有同时包含这些词的结果，下面按其中任一词列出。</p>' : '') : '<div class="note">先输入你想完成的目标或物品名。也可以直接从 NPC 页的「问话模拟」进入。</div>') +
      (rows ? '<div class="tw"><table class="decision"><thead><tr><th>谁</th><th>问什么/做什么</th><th>前提与结果</th><th></th></tr></thead><tbody>' + rows + '</tbody></table></div>' : '');
  }


  // ---------- 任务规划：一个目标，拆成能照着做的几步 ----------
  // 输入物品名或武功名，回答三件事：它从哪来、去那儿之前还差什么、每一步敲什么命令。
  // 依赖分层：先列「要先去拿的前置」，再列目标本身；每步都给出房间和一条能复制的命令。
  // 哪些房间会随机给出这件东西（房间 rand 名单）
  const randRoomsOf = (f) => Object.entries(D.rooms || {}).filter(([, r]) => (r.rand || []).includes(f)).map(([k]) => k);
  function planSourcesOfItem(f) {
    const i = D.items[f];
    if (!i) return [];
    const out = [];
    const push = (o) => { if (o.npc && o.k !== 'npcrand' && !(D.npcs[o.npc] || {}).at) return; out.push(o); };
    if (i.questSpawn) push({ k: 'questspawn', quest: i.questSpawn });
    if (i.dailyGift) push({ k: 'daily' });
    if (i.planBuy) push({ k: 'planbuy', key: i.planBuy });
    if (i.marryGift) push({ k: 'marry' });
    if (i.partOf) push({ k: 'partof', part: i.partOf });
    if (i.killGive) push({ k: 'killgive', kg: i.killGive });
    if (i.recipe) push({ k: 'recipe' });
    for (const r of i.fishAt || []) push({ k: 'fish', room: r });
    if (i.pointsShop) push({ k: 'points', shop: i.pointsShop });
    if (i.gemMake || i.gemFrom) push({ k: 'gem', make: !!i.gemMake });
    if (mallBuyable(f)) push({ k: 'mall', yuanbao: (mallOf(f) || {}).yuanbao });
    for (const n of i.sold || []) push({ k: 'buy', npc: n });
    for (const n of i.carried || []) push({ k: 'carry', npc: n });
    for (const n of i.drop || []) push({ k: 'kill', npc: n });
    for (const r of i.found || []) push({ k: 'room', room: r });
    for (const r of i.randFound || []) push({ k: 'rand', room: r });
    for (const r of randRoomsOf(f)) push({ k: 'rand', room: r });
    for (const [r, acts] of Object.entries(D.roomActs || {})) for (const a of acts || []) if ((a.give || []).includes(f)) push({ k: 'roomact', room: r, act: a.v });
    for (const [nf, n] of Object.entries(D.npcs || {})) if (Array.isArray(n.randGives) && n.randGives.includes(f)) push({ k: 'npcrand', npc: nf });
    for (const [f2, j] of Object.entries(D.items)) if (f2 !== f && (j.inner || []).includes(f)) push({ k: 'inner', container: f2 });
    for (const [k, r, t, mk] of i.orig || []) {
      // 计划购买已经单独成步；purchase.c 的指令反查不再重复成一条「系统线索」。
      if (k === 'cmd' && i.planBuy && r === '/cmds/std/purchase') continue;
      // 婚礼赠送已经说明是证婚人给的；证婚人 NPC 和系统发布表不再各占一步。
      if (i.marryGift && (k === 'sysnpc' || k === 'sys')) continue;
      // 打倒交出的 NPC 已经单独成步，不再重复一条「NPC 给」。
      if (k === 'npc' && i.killGive && r === i.killGive.npc) continue;
      // 容器的 inner 已经会生成「先弄到…打开它」时，不再重复一条宝箱/物品来源。
      if ((k === 'box' || k === 'item') && D.items[r] && (D.items[r].inner || []).includes(f)) continue;
      // 部位来源已经会生成「从尸体上割下」，不再重复一条「别的物品里出」。
      if (k === 'item' && i.partOf && r === i.partOf.f) continue;
      if (k === 'story' || k === 'box' || k === 'fuben' || k === 'npc' || k === 'event' || k === 'item') push({ k, ref: r, t, mk });
      else if (k === 'room' && D.rooms[r] && !(i.found || []).includes(r) && !(i.fishAt || []).includes(r)) push({ k: 'roomref', ref: r, t });
      // 师门奖池是真能拿到；其余 quest/ 文件里的多半是任务目标或货物，不能当成获取来源。
      else if (k === 'quest' && QUEST_REF[r]) {
        if (i.questSpawn && r === '/adm/daemons/quest/' + i.questSpawn) continue;
        push({ k: r === '/adm/daemons/questd' ? 'quest' : 'questobj', ref: r, t });
      }
      else if (k === 'sysnpc' && D.npcs[r]) push({ k: 'npc', ref: r, t });
      else if (['sysnpc', 'cmd', 'sys', 'base', 'other'].includes(k)) push({ k: 'sysref', ref: r, t, label: ORIG_KIND[k] || k });
    }
    return out;
  }
  // 某件物品的剧情来源：谁在哪个剧情里给
  function planGivers(f) {
    const out = [];
    for (const [nf, n] of Object.entries(D.npcs)) {
      for (const st of n.story || []) if ((st.gifts || []).includes(f)) out.push({ npc: nf, st, via: 'story' });
      for (const e of n.qa || []) if ((e.give || []).includes(f) || (e.items || []).includes(f)) out.push({ npc: nf, st: { cond: e.cond || [], say: e.ans || [], gifts: [f] }, via: 'ask', topic: e.k });
    }
    return out;
  }
  const PLAN_KIND = { buy: '买', carry: '身上有', kill: '打倒他掉', room: '地上捡', roomref: '房间线索', inner: '装在别的东西里', item: '别的物品里出', rand: '随机产出', npcrand: '随机给', roomact: '房间机关', story: '剧情给', quest: '任务奖励', questobj: '任务相关', questspawn: '任务生成', daily: '连续签到', planbuy: '计划购买', marry: '婚礼赠送', partof: '分割获得', killgive: '打倒交出', recipe: '药方', fish: '钓鱼', points: '积分兑换', gem: '宝石', mall: '商城', box: '宝箱里开', fuben: '副本掉落', npc: 'NPC 给', event: '活动发放', sysref: '系统线索' };
  function planStepHtml(step, idx) {
    return '<li class="pstep"><div class="ph"><b>' + idx + '. ' + esc(step.title) + '</b><span class="conf ' + (step.hard ? 'mid' : 'ok') + '">' + esc(step.kindLabel || '') + '</span></div>' +
      (step.where ? '<div class="pw">在哪：' + step.where + '</div>' : '') +
      (step.need && step.need.length ? '<div class="pn">前提：' + step.need.map((x) => condHtml(x)).join('、') + '</div>' : '') +
      (step.cmd ? '<div class="pc"><code>' + esc(step.cmd) + '</code>' + (step.cmdBtn || '') + '</div>' : '') +
      (step.note ? '<div class="muted">' + esc(step.note) + '</div>' : '') + '</li>';
  }
  function planPage(q) {
    const key = String(q || '').trim();
    const form = '<form id="plan-form" class="routeform"><label>我想要 <input id="plan-q" type="search" value="' + esc(key) + '" placeholder="物品或武功名，例如：绣花鞋、九阴真经、玄铁剑" autofocus></label><button class="btn">怎么拿</button></form>';
    const head = '<h2>任务规划</h2><div class="muted">输入一件东西或一门武功，把它拆成「先去哪儿、说什么、还差什么」的几步。依赖按「先拿这个，才能拿那个」分层；有游戏开着时，前提会按你的角色逐条打勾。</div>';
    if (!key) {
      const hot = ['绣花鞋', '九阴真经', '玄铁剑', '叫化鸡', '倚天剑'].filter((x) => Object.values(D.items).some((i) => i.name === x));
      return head + form + (hot.length ? '<div class="note">试试：' + hot.map((x) => '<a class="tag" href="#/plan/' + enc(x) + '">' + esc(x) + '</a>').join('') + '</div>' : '');
    }
    // 先认东西：物品名 / 物品名的一部分 / 武功名
    const lk = key.toLowerCase();
    const rank = (nm, id) => (nm === key ? 0 : nm.indexOf(key) === 0 ? 1 : nm.indexOf(key) > 0 ? 2 : id.toLowerCase().indexOf(lk) >= 0 ? 3 : 9);
    const items = Object.entries(D.items).filter(([f, i]) => rank(i.name, f) < 9).sort((a, b) => rank(a[1].name, a[0]) - rank(b[1].name, b[0]));
    const skills = Object.entries(D.skills).filter(([id, s]) => rank(s.name, id) < 9).sort((a, b) => rank(a[1].name, a[0]) - rank(b[1].name, b[0]));
    if (items.length && skills.length && rank(skills[0][1].name, skills[0][0]) < rank(items[0][1].name, items[0][0])) skills.length = 0;
    if (!items.length && !skills.length) {
      return head + form + '<div class="note">没有叫「' + esc(key) + '」的东西。换成游戏里显示的名字试试，或者去<a href="#/items">物品</a>、<a href="#/skills">武功</a>里找。</div>';
    }
    const target = items[0];
    if (target) {
      const f = target[0], i = target[1];
      // 同名物品写在几个文件里时，玩家按名字查到的可能是任意一件；把它们的来源合起来看，别让其中一份的空来源盖住另一份的线索。
      const sameFiles = Object.keys(D.items).filter((k) => D.items[k].name === i.name);
      const srcs = [], seenSrc = new Set();
      for (const k of sameFiles) for (const s of planSourcesOfItem(k)) {
        const key = JSON.stringify(s);
        if (seenSrc.has(key)) continue;
        seenSrc.add(key); srcs.push(s);
      }
      const givers = [], seenGiver = new Set();
      for (const k of sameFiles) for (const g of planGivers(k)) {
        const key = g.npc + '|' + (g.topic || '') + '|' + ((g.st.say || [])[0] || '');
        if (seenGiver.has(key)) continue;
        seenGiver.add(key); givers.push(g);
      }
      const steps = [];
      // 问话里已经能给的东西，不再单列一条泛泛的「NPC 给」；否则同一趟会写两遍。
      const askNpcs = new Set(givers.filter((g) => g.via === 'ask').map((g) => g.npc));
      const randNpcs = new Set(srcs.filter((s) => s.k === 'npcrand').map((s) => s.npc));
      const actRooms = new Set(srcs.filter((s) => s.k === 'roomact').map((s) => s.room));
      // 前置：剧情要你带别的东西来，那件东西先单独成一步
      const pre = [];
      for (const g of givers) for (const c of g.st.cond || []) {
        const m = String(c).match(/「([^」]+)」|需要\s*([^\s、，]+)/);
        if (!m) continue;
        const nm = (m[1] || m[2] || '').trim();
        const hit = Object.entries(D.items).find(([, v]) => v.name === nm);
        if (hit && hit[0] !== f) pre.push({ f: hit[0], who: g.npc, why: String(c) });
      }
      let idx = 1;
      for (const p2 of pre.slice(0, 4)) {
        const n = D.npcs[p2.who] || {};
        steps.push({ title: '先拿到' + D.items[p2.f].name, kindLabel: '前置', where: planWhere(p2.who, n.at && n.at[0]),
          cmd: n.at && n.at[0] ? 'goto ' + n.at[0] : '', cmdBtn: n.at && n.at[0] ? goBtn(n.at[0], '去') : '',
          note: '带着它去找' + (n.name || p2.who) + '：' + String(p2.why).slice(0, 40), need: [] });
        idx++;
      }
      for (const g of givers.slice(0, 3)) {
        const n = D.npcs[g.npc] || {};
        const at = n.at && n.at[0];
        steps.push({ title: g.via === 'ask' ? '问' + (n.name || g.npc) + '「' + g.topic + '」' : '找' + (n.name || g.npc) + '走这条剧情',
          kindLabel: g.via === 'ask' ? '问话' : PLAN_KIND.story, where: planWhere(g.npc, at),
          cmd: at ? 'goto ' + at + (g.via === 'ask' ? '\nask ' + (n.id || '') + ' about ' + g.topic : '') : '', cmdBtn: at ? goBtn(at, '去') : '',
          need: (g.st.cond || []).slice(0, 5), note: g.via === 'ask' ? '把该带的带上，问完他会给你' : '完整线索见人物页的「剧情线」', hard: 1 });
        idx++;
      }
      // 步骤名额有限：先给每种来源留一个位置，再看剩下的人/地点；否则同类「谁身上有」会把随机给挤掉。
      const orderedSrcs = [];
      const seenKind = new Set();
      for (const s of srcs) if (!seenKind.has(s.k)) { seenKind.add(s.k); orderedSrcs.push(s); }
      for (const s of srcs) if (orderedSrcs.indexOf(s) < 0) orderedSrcs.push(s);
      for (const s2 of orderedSrcs.slice(0, 6)) {
        if (s2.k === 'npc' && (askNpcs.has(s2.ref) || randNpcs.has(s2.ref))) continue;
        if (s2.k === 'roomref' && actRooms.has(s2.ref)) continue;
        if (s2.ref && D.npcs[s2.ref]) { const n2 = D.npcs[s2.ref], a2 = n2.at && n2.at[0];
          const kl = s2.k === 'npc' && s2.mk ? 'NPC 生成' : (PLAN_KIND[s2.k] || s2.k);
          steps.push({ title: (n2.name || s2.ref) + '：' + kl, kindLabel: kl, where: planWhere(s2.ref, a2),
            cmd: a2 ? 'goto ' + a2 : '', cmdBtn: a2 ? goBtn(a2, '去') : '', hard: 1 }); idx++; continue; }
        if (s2.ref && D.rooms[s2.ref]) { steps.push({ title: '去' + roomName(s2.ref) + '看看', kindLabel: PLAN_KIND[s2.k] || s2.k, where: roomLink(s2.ref),
            cmd: 'goto ' + s2.ref, cmdBtn: goBtn(s2.ref, '去'), note: s2.k === 'roomref' ? '源码里这间房提到这件东西；具体触发（搜索、开容器等）看房间页。' : '', hard: 1 }); idx++; continue; }
        const n = s2.npc ? D.npcs[s2.npc] : null;
        const at = n && n.at && n.at[0];
        if (s2.k === 'room') {
          steps.push({ title: '去' + roomName(s2.room) + '捡', kindLabel: PLAN_KIND.room, where: roomLink(s2.room), cmd: 'goto ' + s2.room, cmdBtn: goBtn(s2.room, '去'), note: '地上就摆着（get ' + (i.id || i.name) + '）' });
        } else if (s2.k === 'rand') {
          steps.push({ title: '去' + roomName(s2.room) + '碰运气', kindLabel: PLAN_KIND.rand, where: roomLink(s2.room), cmd: 'goto ' + s2.room, cmdBtn: goBtn(s2.room, '去'), note: '源码里这个房间按随机数给；前提、次数和概率看房间页', hard: 1 });
        } else if (s2.k === 'inner') {
          steps.push({ title: '先弄到' + D.items[s2.container].name + '，打开它', kindLabel: PLAN_KIND.inner, where: D.items[s2.container].found && D.items[s2.container].found[0] ? roomLink(D.items[s2.container].found[0]) : '', note: '容器里能开出这件东西', need: [] });
        } else if (s2.k === 'quest') {
          const rareNote = sameFiles.some((k) => D.items[k].questRare) ? (sameFiles.length > 1 ? '其中一件在稀有档：第 50 轮约 3% 会发到这一档；' : '这件在稀有档：第 50 轮约 3% 会发到这一档；') : '';
          steps.push({ title: '把师门任务连做 50 轮', kindLabel: '师门任务', where: '<a href="#/quest">各门派掌门和任务类型</a>',
            note: rareNote + '师门任务的奖励逻辑：每连续完成 50 轮从奖池随机发一件，连续 1000 轮必得九转金丹；具体哪件看运气。', hard: 1 });
        } else if (s2.k === 'daily') {
          steps.push({ title: '连续签到领', kindLabel: PLAN_KIND.daily, where: '<a href="#/daily">每日签到页</a>',
            note: '连续签到奖励池里有这件东西；连签天数、发放间隔和概率看每日签到页。', hard: 1 });
        } else if (s2.k === 'planbuy') {
          steps.push({ title: '进计划后托人买「' + (i.name || f) + '」', kindLabel: PLAN_KIND.planbuy, where: '<a href="#/cmd/purchase">指令手册 · purchase</a>',
            cmd: 'purchase ' + s2.key, note: '只有处于计划（scheme）状态时才能用；固定收 10000 文加物品底价，买完忙 20 回合。', hard: 1 });
        } else if (s2.k === 'marry') {
          steps.push({ title: '找证婚人结婚，领「' + (i.name || f) + '」', kindLabel: PLAN_KIND.marry, where: '<a href="#/marry">婚配说明</a>',
            note: '双方都到证婚人（红娘或西洋传教士）面前求婚并确认后，证婚人会按模板为两人各写一枚带名字的戒指；条件和冷却看婚配说明。', hard: 1 });
        } else if (s2.k === 'partof') {
          steps.push({ title: '从' + partLink(s2.part.f) + '上' + s2.part.v, kindLabel: PLAN_KIND.partof, where: partLink(s2.part.f),
            note: '先弄到这件东西，再对它 cut 下这个部位；最好用刀剑类利器，空手需要基本内功 90 以上。', hard: 1 });
        } else if (s2.k === 'killgive') {
          const kg = s2.kg, kn = D.npcs[kg.npc] || {}, kat = kn.at && kn.at[0];
          steps.push({ title: '打倒' + (kn.name || kg.npc) + '，他会交出「' + (i.name || f) + '」', kindLabel: PLAN_KIND.killgive,
            where: planWhere(kg.npc, kat), cmd: kat ? 'goto ' + kat : '', cmdBtn: kat ? goBtn(kat, '去') : '',
            need: kg.cond || [], note: '源码写在 accept_kill 里：满足条件时打倒他，他会把东西给你；不满足条件可能只挨一顿打。', hard: 1 });
        } else if (s2.k === 'recipe') {
          const r = recipeOf(f);
          steps.push({ title: '照药方配「' + (i.name || f) + '」', kindLabel: PLAN_KIND.recipe, where: itemLink(f) + ' 的「药方」一节',
            note: r ? '要 ' + r.herbs.length + ' 味药材，' + reqText(r) + '；配药入口和细节看物品页。' : '按物品页的药方配。', hard: 1 });
        } else if (s2.k === 'fish') {
          steps.push({ title: '去' + roomName(s2.room) + '钓鱼', kindLabel: PLAN_KIND.fish, where: roomLink(s2.room),
            cmd: 'goto ' + s2.room, cmdBtn: goBtn(s2.room, '去'), note: '要带钓竿和鱼饵（<code>diao gan</code>、<code>yu er</code>）；这个房间的鱼名单里有它。', hard: 1 });
        } else if (s2.k === 'points') {
          const at = D.rooms[s2.shop.f];
          steps.push({ title: '在' + (at ? roomName(s2.shop.f) : npcName(s2.shop.f)) + '用' + s2.shop.v + '兑换', kindLabel: PLAN_KIND.points,
            where: at ? roomLink(s2.shop.f) : npcLink(s2.shop.f), note: '攒够' + s2.shop.v + '后找这里的兑换入口；具体价格看对应页面。', hard: 1 });
        } else if (s2.k === 'gem') {
          steps.push({ title: s2.make ? '合成这颗宝石' : '从宝石产出里拿', kindLabel: PLAN_KIND.gem, where: '<a href="#/gem">宝石与神器</a>',
            note: s2.make ? '低级宝石按三合一往上合；圣化、浸入和镶嵌的前置看宝石页。' : '宝石怎么产出、在哪镶，看宝石与神器页。', hard: 1 });
        } else if (s2.k === 'mall') {
          steps.push({ title: '在元宝商城买', kindLabel: PLAN_KIND.mall, where: '<a href="#/mall">元宝商城</a>',
            note: s2.yuanbao ? '标价 ' + s2.yuanbao + ' 元宝；以游戏内商城为准。' : '以游戏内商城为准。', hard: 1 });
        } else if (s2.k === 'questspawn') {
          const qn = questSpawnText(s2.quest);
          steps.push({ title: '等一个' + qn + '把它生成出来', kindLabel: PLAN_KIND.questspawn, where: '<a href="#/quest">任务页</a>',
            note: qn + '的守护进程会创建这件任务物品并放到任务 NPC 或随机房间里；找到后按任务要求回答／交付，也可以自己留下。', hard: 1 });
        } else if (s2.k === 'questobj') {
          const qr = QUEST_REF[s2.ref] || ['任务相关'];
          steps.push({ title: '任务里会出现：' + qr[0], kindLabel: '任务相关', where: '<a href="#/quest">任务页</a>',
            note: qr[1] || '源码把它放在任务里出现，不一定是发给你的奖励。', hard: 1 });
        } else if (s2.k === 'event') {
          const g = ((D.gift && D.gift.gifts) || []).find((x) => (x.items || []).includes(f));
          const when = g ? '每年 ' + g.month + ' 月 ' + g.dayMin + (g.dayMax && g.dayMax !== g.dayMin ? '–' + g.dayMax : '') + ' 日 · <a href="#/events">活动页</a>' : '<a href="#/events">活动页</a>';
          steps.push({ title: g ? '等' + g.name + '登录领取' : '等活动／系统发放', kindLabel: PLAN_KIND.event, where: when,
            note: g ? '节日期间按日期发给在线玩家；以活动页和服务器公告为准。' : '源码在 ' + s2.ref + ' 里发放；具体条件看对应文件。', hard: 1 });
        } else if (s2.k === 'box') {
          const box = D.items[s2.ref];
          steps.push({ title: box ? '开「' + box.name + '」' : '从宝箱里开', kindLabel: PLAN_KIND.box,
            where: box ? itemLink(s2.ref) : esc(s2.ref),
            note: '源码里这件东西写在它的产出里；具体概率和条件看物品页。', hard: 1 });
        } else if (s2.k === 'roomref') {
          const rm = D.rooms[s2.ref];
          steps.push({ title: rm ? '去' + rm.s + '看看' : '去这间房看看', kindLabel: PLAN_KIND.roomref, where: roomLink(s2.ref),
            cmd: rm ? 'goto ' + s2.ref : '', cmdBtn: rm ? goBtn(s2.ref, '去') : '',
            note: '源码里这间房提到这件东西；具体触发（搜索、开容器等）看房间页。', hard: 1 });
        } else if (s2.k === 'story') {
          steps.push({ title: '等奇遇／剧情发放' + (s2.t ? '：' + s2.t : ''), kindLabel: PLAN_KIND.story, where: '<a href="#/story">情节页</a>',
            note: '源码在剧情文件里提到这件东西；触发条件、对象和入口看情节页或对应文件。', hard: 1 });
        } else if (s2.k === 'fuben') {
          steps.push({ title: '去副本里拿', kindLabel: PLAN_KIND.fuben, where: '<a href="#/fuben">副本页</a>',
            note: '源码在副本文件里提到这件东西；具体掉落和条件看副本页。', hard: 1 });
        } else if (s2.k === 'item') {
          const c = D.items[s2.ref];
          steps.push({ title: c ? '从「' + c.name + '」里得到' : '从别的物品里得到', kindLabel: PLAN_KIND.item,
            where: c ? itemLink(s2.ref) : esc(s2.ref),
            note: '源码里这件东西写在另一件物品的文件里；具体合成、打开或触发方式看那件物品页。', hard: 1 });
        } else if (s2.k === 'sysref') {
          steps.push({ title: (s2.label || '系统') + '：源码里发放／创建', kindLabel: s2.label || PLAN_KIND.sysref,
            where: origRef(s2.ref), note: '静态反查只能看到这里提到它；具体发放条件、对象和入口仍需核对。', hard: 1 });
        } else if (s2.k === 'roomact') {
          const rm = D.rooms[s2.room];
          steps.push({ title: rm ? '在' + rm.s + '敲「' + s2.act + '」' : '在房间敲「' + s2.act + '」', kindLabel: PLAN_KIND.roomact,
            where: roomLink(s2.room), cmd: rm ? 'goto ' + s2.room + '\n' + s2.act : '', cmdBtn: rm ? goBtn(s2.room, '去') : '',
            note: '源码里这间房执行这个动作会给出这件东西；前提和次数看房间页或对应文件', hard: 1 });
        } else if (s2.k === 'npcrand') {
          steps.push({ title: (n ? n.name : s2.npc) + '：随机给', kindLabel: PLAN_KIND.npcrand, where: planWhere(s2.npc, at),
            cmd: at ? 'goto ' + at : '', cmdBtn: at ? goBtn(at, '去') : '',
            note: '源码里这个人会从一批东西里随机给一件；触发条件、次数和概率看人物页', hard: 1 });
        } else if (s2.k === 'carry' || s2.k === 'drop' || s2.k === 'kill' || s2.k === 'buy') {
          const verb = s2.k === 'buy' ? '买' : s2.k === 'carry' ? '身上带着，打倒他拿' : '倒下会掉';
          const sp = s2.k === 'buy' && n && n.sellPrice && n.sellPrice[f] != null ? n.sellPrice[f] : null;
          steps.push({ title: (n ? n.name : s2.npc) + '：' + verb, kindLabel: PLAN_KIND[s2.k], where: planWhere(s2.npc, at),
            cmd: at ? 'goto ' + at : '', cmdBtn: at ? goBtn(at, '去') : '', hard: s2.k !== 'buy',
            note: sp != null ? '标价 ' + money(sp) + (i.value && sp !== i.value ? '，物品底价 ' + money(i.value) : '') : '' });
        } else {
          steps.push({ title: '从' + (s2.t || String(s2.ref).split('/').pop()) + '里拿', kindLabel: PLAN_KIND[s2.k] || s2.k, where: esc(s2.ref), note: '源码里这件东西出现在这里，具体条件看对应文件或人物页', hard: 1 });
        }
        idx++;
      }
      // 没人卖、没人掉，但有人会问起它：这通常就是任务的入口
      const names = [i.name, ...(i.id && i.id.length ? i.id : [])].filter(Boolean);
      const askers = [];
      for (const [nf, n] of Object.entries(D.npcs)) for (const e of n.qa || []) if (names.includes(e.k)) askers.push({ nf, n, e });
      for (const a2 of askers.slice(0, 4)) {
        const at = a2.n.at && a2.n.at[0];
        steps.push({ title: '问' + a2.n.name + '「' + a2.e.k + '」', kindLabel: '问话线索', where: planWhere(a2.nf, at),
          cmd: at ? 'goto ' + at + '\nask ' + (a2.n.id || '') + ' about ' + a2.e.k : '', cmdBtn: at ? goBtn(at, '去') : '',
          need: (a2.e.cond || []).slice(0, 4), note: (a2.e.a || (a2.e.ans || [])[0] || '').replace(/\$[Nn]/g, '你').slice(0, 60), hard: 1 });
      }
      const mall = sameFiles.map(mallOf).find((m) => m && !m.noShop) || mallOf(f);
      if (mall && !mall.noShop) steps.push({ title: '元宝商城买「' + i.name + '」', kindLabel: '商城', where: '随时输入 myshop 就能打开，不用走到店铺',
        cmd: 'myshop', note: mall.yuanbao + ' 元宝' + (D.mall && D.mall.discount ? '；每月 ' + D.mall.discount.days[0] + '–' + D.mall.discount.days[1] + ' 号 ' + D.mall.discount.fix + '% 价' : '') });
      if (!steps.length) steps.push({ title: '获取方式待查', kindLabel: '缺口', note: '当前提取结果没有给出生成／获取线索，不等于游戏里没有。请继续核对动态路径、生成逻辑或其他入口（见缺口说明）。' });
      // 同一个「问谁+问什么」可能同时从问话表和剧情里冒出来，只留一条
      const seenStep = new Set();
      const uniq = steps.filter((x) => { const k = (x.title || '') + '|' + (x.cmd || '') + '|' + (x.where || ''); if (seenStep.has(k)) return false; seenStep.add(k); return true; });
      // 一键复制：只拼能直接 goto 的那些
      const seq = uniq.map((x) => x.cmd).filter(Boolean);
      const from = [...new Set(srcs.filter((x) => !(x.k === 'npc' && (askNpcs.has(x.ref) || randNpcs.has(x.ref))) && !(x.k === 'roomref' && actRooms.has(x.ref))).map((x) => (x.k === 'npc' && x.mk ? 'NPC 生成' : (PLAN_KIND[x.k] || x.k))))];
      if (givers.length) from.push('问话／剧情给');
      if (mall && !mall.noShop) from.push('元宝商城');
      const sameNote = sameFiles.length > 1 ? '<p class="muted">资料里有 ' + sameFiles.length + ' 个同名文件，下面的来源合并展示；具体是哪一件、数值有没有差别，看物品页。</p>' : '';
      const randCand = sameFiles.some((k) => D.items[k].book && (D.items[k].book.many || []).length > 1);
      const randNote = sameFiles.some((k) => D.items[k].rand) ? '<p class="muted">这件东西的名字每次生成会随机取，页面按抓到的一次显示；' + (randCand ? '可能抽到的书名看物品页。' : '判定依据和说明看物品页。') + '</p>' : '';
      return head + form + '<h3>' + esc(i.name) + '</h3>' + kv([['类型', itemKindText(i)], ['价格', i.vRange ? i.vRange[0] + '–' + i.vRange[1] + '文（按重量算）' : (i.value ? money(i.value) : '')], ['从哪来', from.length ? from.join('、') : '资料里没写']]) + randNote + sameNote +
        '<ol class="plan">' + uniq.map((x, n2) => planStepHtml(x, n2 + 1)).join('') + '</ol>' +
        (seq.length > 1 ? '<p class="muted">能直接走的命令（复制到游戏里逐条发）：</p><div class="routecmd"><code>' + esc(seq.join('\n')) + '</code><button class="btn" data-copy>复制</button></div>' : '') +
        '<p class="muted"><a class="btn" href="#/item/' + enc(f) + '">看这件东西的完整页 →</a> <a class="btn" href="#/ask/' + enc(key) + '">看相关问话 →</a></p>';
    }
    const [sid, sk] = skills[0];
    // 同名武功（辟邪剑法、玉女剑法）在源码里是两门，教的人和秘籍分开；规划页把同名的一起列，
    // 否则「按步骤看怎么学」会随机落到其中一门。
    const sameSkills = Object.entries(D.skills).filter(([, s2]) => s2.name === sk.name);
    const teachMap = new Map();
    for (const [, s2] of sameSkills) for (const [nf, lv] of (s2.teach || [])) {
      const prev = teachMap.get(nf);
      if (!prev || prev.lv < lv) teachMap.set(nf, { nf, lv });
    }
    const teach = [...teachMap.values()].map((x) => ({ ...x, n: D.npcs[x.nf] })).filter((x) => x.n && x.n.at[0]).sort((a, b) => b.lv - a.lv);
    const steps = [];
    for (const t2 of teach.slice(0, 4)) {
      const req = ((t2.n.rc && t2.n.rc.req) || []).map((r) => r.t).filter(Boolean);
      steps.push({ title: '拜' + t2.n.name + '（教到 ' + t2.lv + ' 级）', kindLabel: '拜师', where: roomLink(t2.n.at[0]),
        cmd: 'goto ' + t2.n.at[0], cmdBtn: goBtn(t2.n.at[0], '去'), need: req, note: '到地方发 apprentice ' + (t2.n.id || '') });
    }
    const sameBooks = [...new Set(sameSkills.flatMap(([, s2]) => s2.books || []))];
    for (const b of sameBooks.slice(0, 3)) steps.push({ title: '读「' + D.items[b].name + '」', kindLabel: '秘籍', where: D.items[b].sold[0] ? npcName(D.items[b].sold[0]) + ' 有卖' : D.items[b].found[0] ? roomLink(D.items[b].found[0]) : '', note: D.items[b].book ? D.items[b].book.min + ' → ' + D.items[b].book.max + ' 级' : '' });
    const learnMap = new Map();
    for (const [, s2] of sameSkills) for (const [nf, lv] of (s2.learn || [])) {
      const prev = learnMap.get(nf);
      if (!prev || prev.lv < lv) learnMap.set(nf, { nf, lv });
    }
    for (const { nf, lv } of [...learnMap.values()].slice(0, 4)) {
      const ln = D.npcs[nf];
      if (!ln) continue;
      const lat = ln.at && ln.at[0];
      steps.push({ title: '找' + ln.name + '请教（不拜师，教到 ' + lv + ' 级）', kindLabel: '请教', where: planWhere(nf, lat),
        cmd: lat ? 'goto ' + lat : '', cmdBtn: lat ? goBtn(lat, '去') : '', note: ln.learnGate ? '只传' + ln.learnGate : '源码 recognize_apprentice 放行' });
    }
    const ktMap = new Map();
    for (const [, s2] of sameSkills) for (const [nf, lv] of (s2.kt || [])) {
      const prev = ktMap.get(nf);
      if (!prev || prev.lv < lv) ktMap.set(nf, { nf, lv });
    }
    for (const { nf, lv } of [...ktMap.values()].slice(0, 4)) {
      const kn = D.npcs[nf];
      if (!kn) continue;
      const kat = kn.at && kn.at[0];
      steps.push({ title: '先做' + kn.name + '的任务，再请教（教到 ' + lv + ' 级）', kindLabel: '任务后请教', where: planWhere(nf, kat),
        cmd: kat ? 'goto ' + kat : '', cmdBtn: kat ? goBtn(kat, '去') : '', note: '源码用 can_learn 标记放行；没做过对应任务时会被拒绝' });
    }
    if (!steps.length && sk.questBonus) steps.push({ title: '做师门任务碰万分之一传功', kindLabel: '师门任务', where: '<a href="#/quest">任务页</a>',
      note: '按时完成师门任务时约有 0.01% 会把一门尚未学会的武功直接赋到 50 级；奖池共 ' + ((D.quests && D.quests.skillRewards || []).length) + ' 门，不是稳定学习途径。', hard: 1 });
    if (!steps.length && sk.orig && sk.orig.main && D.skills[sk.orig.main]) {
      const ms = D.skills[sk.orig.main];
      steps.push({ title: '随主武功「' + ms.name + '」习得', kindLabel: '主武功', where: '<a href="#/skill/' + enc(sk.orig.main) + '">看主武功页</a>',
        note: '这是主武功的招式之一；主武功的招式表／动作里包含这一招，学会主武功后不必再单独学这一招。' });
    }
    if (!steps.length) steps.push({ title: '没人教、也没秘籍', kindLabel: '缺口', note: (sk.orig && SK_WHY[sk.orig.why] ? SK_WHY[sk.orig.why][0] + '：' + SK_WHY[sk.orig.why][1] : '资料里没写怎么学。') });
    const sameNote = sameSkills.length > 1
      ? '<p class="muted">源码里有 ' + sameSkills.length + ' 门武功都叫「' + esc(sk.name) + '」（' + sameSkills.map(([k2]) => '<code>' + esc(k2) + '</code>').join('、') + '），不是同一门；下面的拜师、秘籍和请教是合并列的。</p>' : '';
    return head + form + '<h3>' + esc(sk.name) + '</h3>' + sameNote + kv([['类型', TYPE[sk.type] || sk.type], ['能当', (sk.enable || []).map(skName).join('、')]]) +
      '<ol class="plan">' + steps.map((x, n2) => planStepHtml(x, n2 + 1)).join('') + '</ol>' +
      '<p class="muted"><a class="btn" href="#/skill/' + enc(sid) + '">看这门武功的完整页 →</a></p>';
  }

  // 没有固定站位、但源码里能核到生成方式的人物：逐条对照创建他的文件写清触发条件。
  // 只是被提到、找不到创建入口的不要写进来，继续走上面的通用说明。
  const NPC_SPAWN = {
    '/d/beijing/npc/liandan_dushe': '在炼丹林采药时，每次大约 1% 概率从草丛钻出一条毒蛇，落地就攻击采药人。',
    '/d/beijing/npc/liandan_langzhong': '同一段采药流程里的另一种随机事件：大约 1% 概率跳出提短刀的男子，落地攻击采药人。',
    '/d/changan/npc/baobiao': '在群玉楼对姑娘们动手时，她们会喊保镖；保镖从门外冲进来反击。同一房间只叫一个，姑娘 200 秒后可以再叫。',
    '/d/fuben/xixia/npc/wushi': '西夏副本的挑战场里，玩家选好挑战级别后生成，属性按级别初始化，并和玩家一起进入单独的房间。',
    '/d/fuzhou/hubiao/hbtarget': '在福州镖局向林震南接护镖任务时生成，随机放在目的地附近并随机移动 5 次，30 分钟后自动离开消失。',
    '/d/guanwai/npc/chuanfu': '在船厂往东过江、江面没有结冰时出现，载玩家过江；同一房间已有船夫就不再生成。',
    '/d/guanwai/npc/chuanfu1': '在大门坎往东过江、江面没有结冰时出现，作用和船厂的船夫一样。',
    '/d/shaolin/npc/lao-qiao': '在少林斋舍搬开石块时出现；他是受伤的乔三槐，说完线索就昏过去。',
    '/d/taohua/npc/shoumu': '在桃花岛墓室拿明珠时，如果这次进墓室还没触发过，就从暗门出来攻击；每次进入只触发一次。',
    '/d/tulong/yitian/npc/hebiweng': '倚天屠龙记剧情里，阿大死后赵敏叫出鹤笔翁和鹿杖客；两人在万安寺四楼大厅出现并攻击玩家。',
    '/d/tulong/yitian/npc/luzhangke': '倚天屠龙记剧情里，阿大死后赵敏叫出鹤笔翁和鹿杖客；两人在万安寺四楼大厅出现并攻击玩家。',
    '/kungfu/class/emei/ji': '进入峨眉睹光台舍身崖 2 秒后，如果玩家带着 marks/ji 标记、房里又没有纪晓芙，就生成一个。',
    '/kungfu/class/generate/capturenpc1': '「追杀」任务开始时随机生成三个追捕对象，分别放在西域的随机地点；杀第一个能拿到下一个的线索，任务结束或对象死亡后消失。',
    '/kungfu/class/generate/capturenpc2': '「追杀」任务开始时随机生成三个追捕对象，分别放在西域的随机地点；杀第一个能拿到下一个的线索，任务结束或对象死亡后消失。',
    '/kungfu/class/generate/capturenpc3': '「追杀」任务开始时随机生成三个追捕对象，分别放在西域的随机地点；杀第一个能拿到下一个的线索，任务结束或对象死亡后消失。',
    '/kungfu/class/generate/chinese': '任务、副本和比武系统按需生成的路人模板；调用方指定国籍和等级，名字随机，不是固定站位人物。',
    '/kungfu/class/generate/european': '任务、副本和比武系统按需生成的欧洲人模板；调用方指定国籍和等级，名字随机，不是固定站位人物。',
    '/kungfu/class/generate/indian': '任务、副本和比武系统按需生成的天竺人模板；调用方指定国籍和等级，名字随机，不是固定站位人物。',
    '/kungfu/class/generate/japanese': '任务、副本和比武系统按需生成的日本人模板；调用方指定国籍和等级，名字随机，不是固定站位人物。',
    '/kungfu/class/generate/helper': '侠客岛竹屋的弟子加载时会生成 15 个帮手，等级 1–15 各一个，供玩家花钱雇佣。',
    '/kungfu/class/generate/killed': '师门追杀任务生成的目标，随机放在指定地区并移动；名字和等级按任务设置，任务完成或超时后消失。',
    '/kungfu/class/generate/questnpc': '送物、寻物、裁决等随机任务生成的任务 NPC，成对出现在任务指定的随机地点，任务结束或超时后消失。',
    '/kungfu/class/generate/receiver': '师门送信任务（经验低于 3 万）生成的收信人，随机放在大理、关外、星宿海、天山、终南山或西域，并随机移动三次。',
    '/kungfu/class/generate/shennpc': '「飞贼／反贼」随机任务生成的目标，随机放在西域某地；名字随机，任务结束或超时后消失。',
    '/kungfu/class/ultra/dugu': '华山山洞房间加载时会调用 <code>come_here</code>，意图是把他放进洞里；mudlib 里找不到这个函数的定义，实际是否落位要在游戏里核对。',
    '/kungfu/class/ultra/huang': '大理泸水沿岸房间加载时会调用 <code>come_here</code>，意图是把他放到这里；mudlib 里找不到这个函数的定义，实际是否落位要在游戏里核对。',
    '/kungfu/class/ultra/kuihua': '北京山路房间加载时会调用 <code>come_here</code>，意图是把他放到这里；mudlib 里找不到这个函数的定义，实际是否落位要在游戏里核对。',
    '/kungfu/class/ultra/shenni': '侠客岛竹屋房间加载时会调用 <code>come_here</code>，意图是把她放到这里；mudlib 里找不到这个函数的定义，实际是否落位要在游戏里核对。',
    '/clone/beast/mangshe': '和白驼山舞蛇人切磋时，他会放出一条蟒蛇攻击你；他最多放 3 条。',
    '/clone/fuben/wanansi/npc/hero': '万安寺副本每上一层塔时生成一个被救人，和元兵一起出现在该层。',
    '/clone/fuben/wanansi/npc/sldizi': '万安寺副本每上一层塔时生成一个元兵，和被救人一起出现在该层。',
    '/clone/npc/feizei': '系统每小时第 50 分钟随机挑一处生成飞贼并全服公告，120 秒后自动离开。',
    '/clone/npc/killer': '探索任务在可战斗房间寻找任务物品时，约 10% 概率窜出杀手攻击玩家（需要 2000 江湖阅历）。',
    '/clone/npc/meng-zhu': '武林盟主存档 NPC；泰山的白衣武士和南天门会按需加载他来读取当前盟主，不是随机路人。',
  };
  const npcSpawnNote = (f) => NPC_SPAWN[f] || '';
  // 列表行末的短标签；让「没有固定位置」的人也能一眼看出是在什么场景出现的。
  const NPC_SPAWN_SHORT = {
    '/d/beijing/npc/liandan_dushe': '采药时随机出现',
    '/d/beijing/npc/liandan_langzhong': '采药时随机出现',
    '/d/changan/npc/baobiao': '群玉楼闹事时叫来',
    '/d/fuben/xixia/npc/wushi': '西夏副本挑战时生成',
    '/d/fuzhou/hubiao/hbtarget': '护镖任务目标',
    '/d/guanwai/npc/chuanfu': '过江时出现',
    '/d/guanwai/npc/chuanfu1': '过江时出现',
    '/d/shaolin/npc/lao-qiao': '少林搬石触发',
    '/d/taohua/npc/shoumu': '墓室拿明珠触发',
    '/d/tulong/yitian/npc/hebiweng': '倚天剧情生成',
    '/d/tulong/yitian/npc/luzhangke': '倚天剧情生成',
    '/kungfu/class/emei/ji': '舍身崖带标记生成',
    '/kungfu/class/generate/capturenpc1': '追杀任务目标',
    '/kungfu/class/generate/capturenpc2': '追杀任务目标',
    '/kungfu/class/generate/capturenpc3': '追杀任务目标',
    '/kungfu/class/generate/chinese': '系统按需生成',
    '/kungfu/class/generate/european': '系统按需生成',
    '/kungfu/class/generate/indian': '系统按需生成',
    '/kungfu/class/generate/japanese': '系统按需生成',
    '/kungfu/class/generate/helper': '侠客岛雇佣帮手',
    '/kungfu/class/generate/killed': '师门追杀目标',
    '/kungfu/class/generate/questnpc': '随机任务 NPC',
    '/kungfu/class/generate/receiver': '师门送信收信人',
    '/kungfu/class/generate/shennpc': '飞贼／反贼任务目标',
    '/kungfu/class/ultra/dugu': '房间脚本调用',
    '/kungfu/class/ultra/huang': '房间脚本调用',
    '/kungfu/class/ultra/kuihua': '房间脚本调用',
    '/kungfu/class/ultra/shenni': '房间脚本调用',
    '/clone/beast/mangshe': '舞蛇人放蛇',
    '/clone/fuben/wanansi/npc/hero': '万安寺副本生成',
    '/clone/fuben/wanansi/npc/sldizi': '万安寺副本生成',
    '/clone/npc/feizei': '每小时 :50 刷新',
    '/clone/npc/killer': '探索任务随机出现',
    '/clone/npc/meng-zhu': '武林盟主存档',
  };

  // 门派惩罚者：主动的 family_punish 会扫描背叛师门的人，按门派加载对应人物。
  const PUNISH_FAM = {
    '/kungfu/class/misc/chongxu': '武当派',
    '/kungfu/class/misc/fangsheng': '少林寺',
    '/kungfu/class/misc/murenqing': '华山派／华山剑宗',
    '/kungfu/class/misc/guoxiang': '峨嵋派',
    '/kungfu/class/misc/taogu': '桃花岛',
    '/kungfu/class/misc/zhong': '神龙教',
    '/kungfu/class/misc/wangjiantong': '丐帮',
    '/kungfu/class/misc/popo': '古墓派',
    '/kungfu/class/misc/laodao': '全真教',
    '/kungfu/class/misc/xiaoxian': '星宿派',
    '/kungfu/class/misc/liqiushui': '逍遥派',
    '/kungfu/class/misc/laoseng': '雪山寺',
    '/kungfu/class/misc/hongri': '血刀门',
    '/kungfu/class/misc/tonglao': '灵鹫宫',
    '/kungfu/class/misc/furen': '慕容世家',
    '/kungfu/class/misc/laonu': '欧阳世家',
    '/kungfu/class/misc/huyidao': '关外胡家',
    '/kungfu/class/misc/duansh': '段氏皇族',
  };
  for (const [f, fam] of Object.entries(PUNISH_FAM)) {
    NPC_SPAWN[f] = '是' + fam + '的惩罚者：系统约每 3–4 分钟扫描一次在线玩家，发现经验 10 万以上、有背叛本门派记录（<code>betrayer</code>）且不在免战房间的人，就加载他走到对方房间，喊话、跟随并动手；对方在免战房间时会把双方拉到广场再打。平时不会出现。';
    NPC_SPAWN_SHORT[f] = fam.split('／')[0] + '惩罚者';
  }
  // 神话传说剧情里的角色：storyd 约每小时挑一段故事，播到对应步骤时生成。
  const STORY_NPC = {
    '/kungfu/class/misc/beihai': '北海传说',
    '/kungfu/class/misc/donghai': '东海龙传说',
    '/kungfu/class/misc/nanhai': '南海传说',
    '/kungfu/class/misc/niutou': '火焰山传说',
    '/kungfu/class/misc/sun': '孙悟空下凡',
  };
  for (const [f, story] of Object.entries(STORY_NPC)) {
    NPC_SPAWN[f] = '是「' + story + '」神话剧情里的角色：剧情系统约每 60–70 分钟随机挑一段故事播放，播到这一段时用 <code>new</code> 生成他并放到随机地点，同时全服公告。生成后会在随机地点走动，过一段时间自行离开（各故事时长不同，多数约 30 分钟，孙悟空是 2 小时），被打倒也会消失。';
    NPC_SPAWN_SHORT[f] = '神话剧情生成';
  }
  // 木鼎抓到的虫豸：每只都用同一个模板，生成方式和固定站位无关。
  for (const f of ['/clone/insect/bingcan', '/clone/insect/chanchu', '/clone/insect/duzhu', '/clone/insect/heiguafu', '/clone/insect/huoxie', '/clone/insect/jinwugong', '/clone/insect/wugong', '/clone/insect/xiezi', '/clone/insect/zhizhu']) {
    NPC_SPAWN[f] = '点着木鼎（<code>light ding</code>）后 2–5 秒，在户外且不禁虫的房间按木鼎的权重抓出一只虫豸放进鼎里；冰蚕只在昆仑幽境、还要看运气才有机会。它不会固定站在某处。';
    NPC_SPAWN_SHORT[f] = '木鼎抓虫生成';
  }
  Object.assign(NPC_SPAWN, {
    '/d/fuben/qianchipu/npc/sldz': '千尺瀑副本选好挑战后，从几名试炼弟子里随机生成一个，放进副本房间和你对打；副本结束就消失。',
    '/d/guanwai/npc/wolf': '在关外伐木场砍柴或停留时，30–229 秒后山坳可能窜出野狼（1–4 只，八成）或熊（一只，两成）；只在有玩家时触发。',
    '/d/hangzhou/honghua/obj/horse': '红花会霍青桐创建时随身带着并骑乘；它不是独立站位的 NPC，跟着霍青桐出现。',
    '/adm/npc/ganjiang': '在「小屋」房间加载时调用 <code>come_here</code>，意图把它放到这里；mudlib 里找不到这个函数的定义，实际是否落位要在游戏里核对。',
    '/adm/npc/moye': '在「小屋」房间加载时调用 <code>come_here</code>，意图把它放到这里；mudlib 里找不到这个函数的定义，实际是否落位要在游戏里核对。',
    '/adm/npc/luban': '在「小院」房间加载时调用 <code>come_here</code>，意图放他到这里；mudlib 里找不到这个函数的定义，实际是否落位要在游戏里核对。系统更新守护进程也会引用他。',
    '/adm/npc/youxun': '玩家携带「谣言生成器」时，物品的 init 会调用 <code>/adm/npc/youxun</code> 的 append_receiver 把他加载出来接收谣言；不是站桩 NPC。',
    '/clone/npc/magic-beast': '魔幻兽模板：玩家在百兽使处定制时，把模板里的 <code>BEAST_NAME</code>／<code>BEAST_ID</code> 等占位替换成专属名字和编号，另存成该玩家的魔幻兽；模板本身不会出现。',
    '/kungfu/class/misc/zhang': '捕快：系统约每 3–4 分钟扫描一次在线玩家，发现杀手条件超过 4499 的人，就加载他去抓人（喊话后动手）；平时不会出现。',
    '/kungfu/class/generate/jjnpc': '门派竞技大赛的陪练 NPC：报名人数达到要求、比赛开始时，每个竞技场房间生成一个（属性按 5–6 级初始化），比赛结束后统一销毁。',
  });
  Object.assign(NPC_SPAWN_SHORT, {
    '/d/fuben/qianchipu/npc/sldz': '千尺瀑副本生成',
    '/d/guanwai/npc/wolf': '伐木场随机出现',
    '/d/hangzhou/honghua/obj/horse': '霍青桐随身坐骑',
    '/adm/npc/ganjiang': '房间脚本调用',
    '/adm/npc/moye': '房间脚本调用',
    '/adm/npc/luban': '房间脚本调用',
    '/adm/npc/youxun': '谣言生成器加载',
    '/clone/npc/magic-beast': '魔幻兽模板',
    '/kungfu/class/misc/zhang': '官府捕快',
    '/kungfu/class/generate/jjnpc': '门派竞技大赛生成',
  });
  // 有出处、但本版确实没有生成入口的人物：把「为什么找不到」写清楚，比继续挂着「仅被提到」有用。
  const NPC_NO_ENTRY = {
    '/kungfu/class/xiakedao/zhangsan': '赏善罚恶使者张三。本版 <code>adm/daemons/punishd.c</code> 里保留了惩罚名单，但扫描 PK 玩家、调用 <code>start_punish</code> 的整段代码被注释；没有其他文件加载他。',
    '/kungfu/class/xiakedao/lisi': '赏善罚恶使者李四。本版 <code>adm/daemons/punishd.c</code> 里保留了惩罚名单，但扫描 PK 玩家、调用 <code>start_punish</code> 的整段代码被注释；没有其他文件加载他。',
  };
  const NPC_NO_ENTRY_SHORT = {
    '/kungfu/class/xiakedao/zhangsan': '入口被注释',
    '/kungfu/class/xiakedao/lisi': '入口被注释',
  };
  const npcNoEntryNote = (f) => NPC_NO_ENTRY[f] || '';

  function npc(f) {
    const n = D.npcs[f];
    if (!n) return notFound();
    const stance = n.shen > 0 ? '正派' : n.shen < 0 ? '邪派' : '中立';
    // 生成路人的门派是每次随机分到的，不进门派名单；没有对应的门派页就不要给死链。
    const knownFam = n.fam && !n.rand && !n.randFam && D.fams[n.fam.n];
    const famVal = n.fam ? (knownFam ? link('fam', n.fam.n, n.fam.n) : esc(n.fam.n)) +
      ' ' + genLabel(n) + (n.fam.t ? ' ' + esc(n.fam.t) : '') +
      (n.randFam ? ' <span class="muted">（门派每次进游戏随机分，不计入门派）</span>'
        : n.rand ? ' <span class="muted">（生成人物，不计入门派）</span>'
        : !knownFam && D.fams[n.fam.n] === undefined ? ' <span class="muted">（不在门派名单里）</span>' : '') : '';
    return '<h2>' + esc(n.name) + (n.nick ? ' <span class="muted">「' + esc(n.nick) + '」</span>' : '') + '</h2>' +
      '<div class="muted">' + esc(n.title) + (n.id ? ' · ' + esc(n.id) : '') +
        (n.rand ? ' · ' + esc(nameRandText(n)) + '；当前值只是抓到的一次' : '') + '</div>' +
      (f === '/d/beijing/npc/liandan_yaochun' || f === '/d/beijing/npc/liandan_tongzi' ? '<p class="muted">采药、加工、炼丹、复命的整条流程和消耗见<a href="#/life">生活技能 · 炼丹线</a>。</p>' : '') +
      (() => {
        const sibs = Object.entries(D.npcs).filter(([f2, n2]) => f2 !== f && n2.name === n.name);
        if (!sibs.length) return '';
        return section('同名的另一个人', '<p class="muted">资料里有 ' + sibs.length + ' 个同名 NPC，身份和位置可能不同：</p><div class="tags">' +
          sibs.map(([f2, n2]) => npcLink(f2).replace('<a ', '<a class="tag" ') + ' <span class="muted">' +
            (n2.title ? esc(n2.title) + ' · ' : '') + (n2.at[0] ? esc(roomName(n2.at[0])) : esc(f2.split('/').filter(Boolean).slice(-2).join('/'))) + '</span>').join('') + '</div>');
      })() +
      kv([['门派', famVal],
        ['收徒', n.teach && n.fam ? '可以拜师（apprentice ' + esc(n.id) + '）' : n.appNo ? '不收徒（源码里只写了拒绝）' : ''],
        ['不拜师能学', !n.teach && n.learnSk && n.learnSk.length ? n.learnSk.map((s) => skLink(s)).join('、') + ' <span class="muted">（recognize_apprentice 放行' + (n.learnGate ? '，只传' + esc(n.learnGate === '同门' ? '同门' : n.learnGate) : '') + '）</span>' : ''], ['性别', esc(n.gender)], ['年龄', statNote(n.age, n.ageRange)],
        ['经验', expText(n) + (n.expRange ? ' <span class="muted">（每次生成随机）</span>' : '')], ['气血', statNote(n.qi, n.qiRange)], ['精', statNote(n.jing, n.jingRange)], ['内力', statNote(n.neili, n.neiliRange)], ['立场', stance]]) +
      (n.teach && n.fam ? section('拜师条件', '<div id="rcbox">' + recruitBox(n, STATS, f) + '</div>') : '') +
      (n.long ? '<h3>描述</h3><div class="long">' + esc(n.long) + '</div>' : '') +
      section('问他的话', askTable(n)) +
      section('能引出的事', (n.story || []).length ? '<table class="story">' + n.story.map((st) => '<tr><td>' +
        ((st.cond || []).length ? '要' + st.cond.map((x) => condHtml(x)).join('、') : '不限条件') + '</td><td>' +
        ((st.kind === 'give' && st.ob) ? '收' + (D.items[st.ob] ? itemLink(st.ob) : esc(String(st.ob).split('/').pop())) + '，' : '') +
        ((st.say || []).length ? '「' + esc(st.say[0].replace(/\$N|\$n/g, '你')) + '」' : '') +
        ((st.gifts || []).length ? (st.kind === 'give' && st.ob ? '给' : '　给') + st.gifts.map((g) => (D.items[g] ? itemLink(g) : esc(g))).join('、') : '') +
        ((st.learn || []).length ? '　' + st.learn.join('、') : '') + '</td></tr>').join('') + '</table>' : '') +
      section('他会念叨的话', (n.chat || []).length ? '<div class="chats">' + n.chat.map((c) => '<div>「' + esc(c) + '」</div>').join('') + '</div>' : '') +
      section('他常待的地方', npcWhereNote(n, npcSpawnNote(f), npcNoEntryNote(f)) + showWhere(n.at) + atlasHint(n.at[0]) +
        ((n.randAt || []).length ? '<h4>可能随机刷新的房间</h4><p class="muted">这些房间每次加载从一份名单里随机刷，不能当成固定位置。</p><table>' +
          n.randAt.map((r) => '<tr><td>' + roomLink(r) + '</td><td>' + goBtn(r, '去') + '</td></tr>').join('') + '</table>' : '') +
        ((n.orig || []).length ? ((n.randAt || []).length ? '<h4>源码里提到他的地方</h4>' : '') + origHtml(n.orig, '个人') : '')) +
      section('强弱', npcPower(n)) +
      section('武功', skillTable(n.sk, n.skRange)) +
      section('出售', (n.sell.length || n.sellMissing) ? ((n.sell.length ? '<table>' + n.sell.map((i) => '<tr><td>' + itemLink(i) + '</td><td class="n">' + money(n.sellPrice && n.sellPrice[i] != null ? n.sellPrice[i] : (D.items[i] ? D.items[i].value : 0)) + '</td></tr>').join('') + '</table>' : '') + (n.sellMissing ? '<p class="muted">源码里还登记了 ' + n.sellMissing + ' 样货，但物品文件已经找不到；游戏里的伙计也会跳过这些，实际买不到。</p>' : '')) : '') +
      section('身上带着', (n.inv.length || n.invMissing || (n.invNpc || []).length) ? ((n.inv.length ? '<div class="tags">' + [...new Set(n.inv)].map((i) => itemLink(i).replace('<a ', '<a class="tag" ')).join('') + '</div>' : '') + ((n.invNpc || []).length ? '<div class="tags"><span class="muted">随身还带着：</span>' + n.invNpc.map((i) => npcLink(i).replace('<a ', '<a class="tag" ')).join('') + '</div>' : '') + (n.invMissing ? '<p class="muted">另有 ' + n.invMissing + ' 件随身物品对不上资料。</p>' : '')) : '') +
      section('倒下会掉', n.drop.length ? '<table>' + n.drop.map((i) => '<tr><td>' + itemLink(i) + '</td><td class="muted">' + esc((n.dropCond || {})[i] || '打倒后必掉') + '</td></tr>').join('') + '</table>' : '') +
      section('他会随机给的东西', (n.randGives || []).length ? '<div class="tags">' + n.randGives.map((o) => itemLink(o).replace('<a ', '<a class="tag" ')).join('') + '</div><p class="muted">源码里这个人会从这批物品中随机取一件；触发条件、次数和概率看问话／剧情或对应文件。</p>' : '') +
      ((n.story || []).length ? section('他的剧情线', '<p><a class="btn" href="#/line/' + enc(f) + '">把问话、交物、给的东西串成一条线 →</a></p>') : '') +
      (mentionsOf(f).length ? section('谁的话里提到他（' + mentionsOf(f).length + '）', '<div class="tags">' + mentionsOf(f).slice(0, 20).map((x) =>
        '<a class="tag" href="#/npc/' + enc(x.from) + '">' + esc((D.npcs[x.from] || {}).name || x.from) + '</a>').join('') + '</div>' +
        (mentionsOf(f).length > 20 ? '<p class="muted">这里只列前 20 位，另有 ' + (mentionsOf(f).length - 20) + ' 位没列出。</p>' : '')) : '');
  }

  function itemKind(i) {
    // 圣火令这类既记着武功、本身又能砍人的，先按实际伤害归武器；秘籍内容在物品页照常显示
    if (i.dmg && (i.dmg[0] || i.dmg[1])) return '武器';
    if (i.book) return '秘籍';
    // 防具也常带 weapon_prop（多写一项闪避惩罚），不能只看 wp 就判成武器
    if (i.ap && i.arm != null) return '防具';
    if (i.wp) return '武器';
    if (i.ap) return '防具';
    if (i.food || i.water) return '食物';
    return '';
  }
  const itemKindText = (i) => { const k = itemKind(i) || '物品'; return k + (i.book && k !== '秘籍' ? ' · 秘籍' : ''); };
  const mallOf = (f) => ((D.mall && (D.mall.items || []).find((x) => x.id === f + '.c')) || null);
  const mallBuyable = (f) => { const m = mallOf(f); return !!(m && !m.noShop); };
  const hasSource = (i, f) => !!(mallBuyable(f) || (i.sold || []).length || (i.carried || []).length || (i.found || []).length || (i.randFound || []).length ||
    (i.drop || []).length || (i.inner || []).length || i.recipe || i.quest || i.askGive || i.storyGive || i.randRoom || i.randNpc || i.roomAct || i.eventGift || i.made || i.boxGive || i.gemMake || i.gemFrom || (i.fishAt || []).length || i.partOf || i.pointsShop || i.questSpawn || i.dailyGift || i.planBuy || i.marryGift || i.killGive);
  // 只剩代码引用的物品，按引用者类型分组：让「为什么还没算来源」一眼能看懂。
  const TRACE_KIND_TEXT = { admin: '管理员命令', cmd: '玩家命令', sys: '系统文件', quest: '任务货物', npc: 'NPC 条件给', other: '其他引用' };
  // 逐件核对过的「只有系统引用、玩家拿不到」的物品：写清引用它的命令／对象到底是什么。
  const ITEM_TRACED = {
    '/clone/gift/udiamond': '只在临时管理员命令 <code>cmds/arch/p2.c</code> 里创建，而且命令写明只允许 id 为 doing 的人使用；正常游戏流程不发放。',
    '/clone/shizhe/card_name': '管理员的批量档案整理命令 <code>cmds/adm/sname.c</code> 会给整理过的角色加一张更名卡；不是商店、任务或掉落来源。',
    '/clone/user/chatter': '网络互联聊天守护进程 <code>adm/daemons/network/messaged.c</code> 为远程聊天用户创建的代表对象；不是本地玩家能捡起或购买的物品。',
    '/clone/user/comb_ob': '管理员战斗测试命令 <code>cmds/adm/sp.c</code> 创建的战斗物件，用来把玩家放进独立战斗环境；普通玩家没有入口。',
    '/clone/weapon/feihuangshi': '跑腿／供应任务只把这条路径当作「要交给 NPC 的货物名」，不会把它发给玩家；任务里需要你自己买到或找到同名物品。',
    '/clone/weapon/tiejia': '跑腿／供应任务只把这条路径当作「要交给 NPC 的货物名」，不会把它发给玩家；任务里需要你自己买到或找到同名物品。',
    '/d/room/obj/card': '管理员导入玩家数据时，把旧的私人宅院「独乐居」换成这张建房卡（<code>adm/single/importer.c</code>）；普通游戏流程不发放。',
    '/d/room/obj/super': '管理员导入玩家数据时，把旧的私人宅院「彩虹居」换成这张建房卡（<code>adm/single/importer.c</code>）；普通游戏流程不发放。',
    '/d/room/obj/ultracard': '管理员导入玩家数据时，把旧的私人宅院「盘龙居」换成这张建房卡（<code>adm/single/importer.c</code>）；普通游戏流程不发放。',
  };
  const itemTracedNote = (f, i) => (!hasSource(i, f) && ITEM_TRACED[f]) ? '<div class="note"><b>为什么玩家拿不到（源码核对）</b>：' + ITEM_TRACED[f] + '</div>' : '';
  const traceKind = (i) => {
    const r = ((i.orig || [])[0] || [])[1] || '';
    return /^\/cmds\/(arch|adm)\//.test(r) ? 'admin' : /^\/cmds\//.test(r) ? 'cmd'
      : /^\/adm\/(single|npc)\//.test(r) ? 'sys' : /^\/adm\/daemons\/quest\//.test(r) ? 'quest'
      : /\/npc\//.test(r) ? 'npc' : 'other';
  };
  function items(f, page, sort) {
    const opts = [['', '全部'], ['秘籍', '秘籍'], ['武器', '武器'], ['防具', '防具'], ['食物', '食物'], ['材料', '药材'], ['quest', '师门奖励'], ['questspawn', '任务生成'], ['planbuy', '计划购买'], ['marry', '婚礼赠送'], ['killgive', '打倒交出'], ['recipe', '按药方配'], ['sold', '有卖'], ['nosrc', '无直接来源'], ['traced', '反查到出处'], ['orphan', '未反查到出处'], ['dead', '残留模板']];
    let es = Object.entries(D.items);
    if (f === 'questspawn') es = es.filter(([, i]) => i.questSpawn);
    else if (f === 'planbuy') es = es.filter(([, i]) => !!i.planBuy);
    else if (f === 'marry') es = es.filter(([, i]) => !!i.marryGift);
    else if (f === 'killgive') es = es.filter(([, i]) => !!i.killGive);
    else if (f === 'recipe') es = es.filter(([, i]) => !!i.recipe);
    else if (f === 'sold') es = es.filter(([, i]) => (i.sold || []).length);
    else if (f === '材料') es = es.filter(([, i]) => i.use && i.use.length);
    else if (f === 'quest') es = es.filter(([, i]) => !!i.quest);
    else if (f === 'nosrc') es = es.filter(([k, i]) => !hasSource(i, k));
    else if (f === 'traced') es = es.filter(([k, i]) => !hasSource(i, k) && (i.orig || []).length);
    else if (f === 'orphan') es = es.filter(([k, i]) => !hasSource(i, k) && !(i.orig || []).length && i.refAny);
    else if (f === 'dead') es = es.filter(([k, i]) => !hasSource(i, k) && !(i.orig || []).length && !i.refAny);
    else if (f === '秘籍') es = es.filter(([, i]) => !!i.book);
    else if (f) es = es.filter(([, i]) => itemKind(i) === f);
    if (sort === 'value') es.sort((a, b) => b[1].value - a[1].value || byName(a, b));
    else if (sort === 'weight') es.sort((a, b) => a[1].w - b[1].w || byName(a, b));
    else if (sort === 'damage') es.sort((a, b) => Math.max(...(b[1].dmg || [0, 0])) - Math.max(...(a[1].dmg || [0, 0])) || byName(a, b));
    else if (sort === 'armor') es.sort((a, b) => (b[1].arm || 0) - (a[1].arm || 0) || byName(a, b));
    else es.sort(byName);
    const oT = Object.entries(D.items).filter(([k, i]) => !hasSource(i, k) && (i.orig || []).length).length, oO = Object.entries(D.items).filter(([k, i]) => !hasSource(i, k) && !(i.orig || []).length).length;
    const oDead = Object.entries(D.items).filter(([k, i]) => !hasSource(i, k) && !(i.orig || []).length && !i.refAny).length;
    const traceCounts = {};
    for (const [, i] of es) { const k = traceKind(i); traceCounts[k] = (traceCounts[k] || 0) + 1; }
    const traceBrief = ['admin', 'cmd', 'sys', 'quest', 'npc', 'other'].filter((k) => traceCounts[k]).map((k) => TRACE_KIND_TEXT[k] + ' ' + traceCounts[k] + ' 件').join('、');
    const SRC_NOTE = {
      planbuy: '这些是计划（scheme）期间能用 purchase 托人买到的道具，固定收 1 万文加物品底价。',
      marry: '这些是婚礼上证婚人按模板写给两位新人的戒指，上面有双方名字。',
      killgive: '这些是满足条件打倒对应 NPC 后，他会交出来的东西；前提条件见物品页。',
      recipe: '这些是可以按药方配制的丹药；药材、技能门槛和耗内看物品页。',
    };
    const note = SRC_NOTE[f] ? '<p class="muted">' + SRC_NOTE[f] + '</p>'
      : f === 'nosrc'
      ? '<p class="muted">这 ' + es.length + ' 项没有解析到直接来源／产出记录。其中 <a href="#/items?f=traced">' + oT + ' 件有代码引用</a>可继续核对，<a href="#/items?f=orphan">' + (oO - oDead) + ' 件提到过但没有生成入口</a>，还有 <a href="#/items?f=dead">' + oDead + ' 件全库零引用</a>（多半是残留模板）；这些数字不代表游戏里一定拿不到。</p>'
      : f === 'traced' ? '<p class="muted">这些条目有静态代码引用，但没有解析到玩家可重复获取的入口：' + traceBrief + '。引用不等于一定会给玩家，还需核对调用对象、条件和入口。</p>'
      : f === 'orphan' ? '<p class="muted">' + (es.length ? '这些条目在别处被提到过（源码里出现过这个路径），但当前提取结果没有生成／获取线索；不代表源码里不存在或玩家一定拿不到。' : '当前没有「提到过但生成入口没识别出来」的条目。') + '全库零引用的 ' + oDead + ' 件残留模板另列在 <a href="#/items?f=dead">残留模板</a>。判定范围见<a href="#/gap">缺口说明</a>。</p>'
      : f === 'dead' ? '<p class="muted">除文件自身外，源码里没有创建或引用这些文件（注释除外），多半是残留模板或旧版本文件；也有可能是动态拼接路径尚未覆盖。零引用不等于绝对拿不到，但没有任何静态入口可核。</p>'
      : f === 'questspawn' ? '<p class="muted">这些是寻找物品、送货或探索任务生成的任务物品：守护进程创建后放在任务 NPC 身上或随机房间里，不是固定商店货。任务流程见<a href="#/quest">任务页</a>。</p>'
      : '';
    const dup = {};
    for (const [, i] of Object.entries(D.items)) dup[i.name] = (dup[i.name] || 0) + 1;
    const solN = es.filter(([, i]) => (i.sold || []).length).length;
    const sortStat = (i) => sort === 'damage' ? (i.dmg && (i.dmg[0] || i.dmg[1]) ? '伤害 ' + Math.max(i.dmg[0] || 0, i.dmg[1] || 0) : '')
      : sort === 'armor' ? (i.arm != null ? '防御 ' + i.arm : '') : sort === 'weight' ? '重 ' + (i.w || 0) : '';
    return '<div class="phead"><h2>物品</h2><div class="muted">从武器、秘籍到一块干粮都在这里；点进去能看到谁卖、谁身上带着、谁倒下会掉。</div></div>' +
      chips(opts, f, '#/items', sort) + sortLinks('#/items', f, [['value', '价值'], ['weight', '重量'], ['damage', '伤害'], ['armor', '防御']], sort) + pline('筛出 <b>' + es.length + '</b> 件（有人卖 <b>' + solN + '</b> 件），' + (SORT_NAME[sort] || '按名字排') + '。') + note + listPage(es, listBase('#/items', f, sort), page, ([k, i]) => {
        const meta = [
          i.vRange ? i.vRange[0] + '–' + i.vRange[1] + '文' : i.value ? money(i.value) : '',
          WHERE_OF(i, k) || (i.orig ? sourceWord(i) : !hasSource(i, k) ? '来源不明' : ''),
          sortStat(i),
        ].filter(Boolean).join(' · ');
        return row('#/item/' + enc(k), i.name + (dup[i.name] > 1 ? ' ×' + dup[i.name] : ''), itemKindText(i) + (i.quest ? ' · 师门' + (i.questRare ? '稀有' : '奖励') : '') + (i.use && i.use.length ? ' · 药材' : '') + (i.rand ? ' · 名字随机' : ''), meta);
      });
  }
  // 防具常在 weapon_prop 和 armor_prop 里写同一条闪避惩罚，合并成一行；数值不同则分开标来源
  const propTags = (i) => {
    const m = new Map();
    for (const [src, p] of [['w', i.wp], ['a', i.ap]]) for (const [k, v] of Object.entries(p || {})) {
      if (typeof v !== 'number' || !v) continue;
      if (!m.has(k)) m.set(k, []);
      m.get(k).push([src, v]);
    }
    return [...m].map(([k, list]) => {
      const label = D.skills[k] ? skName(k) : PROP[k] || k;
      const vals = [...new Set(list.map(([, v]) => v))];
      const text = vals.length === 1 ? label + ' ' + (vals[0] > 0 ? '+' : '') + vals[0]
        : label + ' ' + list.map(([s, v]) => (s === 'w' ? '兵器项 ' : '防具项 ') + (v > 0 ? '+' : '') + v).join(' / ');
      return '<span class="tag">' + esc(text) + '</span>';
    }).join('');
  };
  const PROP = { damage: '伤害', armor: '防御', dodge: '躲闪', parry: '招架', attack: '命中', per: '容貌', warm: '保暖', personality: '性格', int: '悟性', str: '膂力', con: '根骨', dex: '身法',
    kar: '福缘', max_qi: '气血上限', max_jing: '精上限', max_neili: '内力上限', unarmed_damage: '空手伤害', reduce_poison: '抗毒', pin: '针' };
  // 实测：这件东西在商人货架上真的被 list 到了（tools/wiki-verify.mjs 的「商店有货」跑出来的证据）
  const i0name = (k) => ((D.items[k] || {}).name || '');
  function itemProbe(f) {
    const V = D.verify;
    if (!V || !V.items) return '';
    const nm = i0name(f);
    const hits = V.items.filter((x) => x.kind === '商店有货' && x.status === 'pass' &&
      (x.itemFile === f || (x.itemFile == null && String(x.target).split(' @ ')[0] === nm)));
    if (!hits.length) return '';
    return section('实测：货架上真有', '<div class="muted">新号走到商人屋里敲 <code>list</code>，货架上确实摆着这一件：</div>' +
      '<table class="verify"><tbody>' + hits.slice(0, 3).map((x) => '<tr><td class="n">' + esc(String(x.target).split(' @ ')[1] || '') +
        '</td><td>' + esc(evText(String(x.evidence).replace(/^货架上有：/, '')).slice(0, 120)) + '</td></tr>').join('') +
      '</tbody></table><p class="muted"><a href="#/verify?k=' + enc('商店有货') + '">看这类实测全部记录</a></p>');
  }

  function item(f) {
    const i = D.items[f];
    if (!i) return notFound();
    const mallItem = D.mall && (D.mall.items || []).find((x) => x.id === f + '.c');
    const inner = i.inner || [];
    const fromBrief = WHERE_OF(i, f) || sourceWord(i) || '资料里没写';
    return '<h2>' + esc(i.name) + '</h2><div class="muted">' + esc(itemKindText(i)) + (i.skt ? ' · ' + esc(skName(i.skt)) : '') + (i.at ? ' · ' + esc(i.at) : '') +
      (i.ids && i.ids.length ? ' · 游戏里叫 ' + i.ids.map((x) => '<code>' + esc(x) + '</code>').join('、') : '') + (i.rand ? ' · ' + esc(nameRandText(i)) + '；当前值只是抓到的一次' : '') + '</div>' +
      kv([['从哪来', fromBrief], ['价格', i.vRange ? i.vRange[0] + '–' + i.vRange[1] + '（按重量算）' : (i.value ? money(i.value) : '')], ['重量', i.wRange ? i.wRange[0] + '–' + i.wRange[1] + '（随机）' : (i.w ? i.w + '' : '')],
        ['元宝商城', mallItem ? '<a href="#/mall">' + mallItem.yuanbao + ' 元宝</a>' + (mallItem.noShop ? '<span class="muted">（不摆出来）</span>' : '') : ''],
        ['食物', i.food ? '可吃 ' + i.food : ''], ['饮水', i.water ? '可以喝' : '']]) +
      (i.wRange ? '<p class="muted">重量每次生成在 ' + i.wRange[0] + '–' + i.wRange[1] + ' 之间随机，价值按重量 ÷ ' + i.valueDiv + ' 取整；页面其他地方显示的数值是本次抓到的这一次。</p>' : '') +
      '<p class="muted"><a class="btn" href="#/plan/' + enc(i.name) + '">按步骤看怎么拿 →</a></p>' +
      ((/^\/clone\/herb\//.test(f) && !/\/candle$/.test(f)) ? '<p class="muted">药材：拿去<a href="#/make">配药</a>；买药地点和特殊培育见<a href="#/life">生活技能</a>。</p>' : (f === '/clone/food/dish' ? '<p class="muted">菜肴：烹饪做法和材料见<a href="#/life">生活技能</a>。</p>' : (f === '/d/beijing/npc/dan/caoyao' ? '<p class="muted">这株草药只在京城城西后林采到，交给炼丹房的小童加工后用来炼丹；流程见<a href="#/life">生活技能 · 炼丹线</a>。</p>' : ''))) +
      (i.dailyGift ? section('连续签到', '<p>连续签到奖励池里会发这件东西；连签天数、发放间隔和概率见<a href="#/daily">每日签到页</a>。</p>') : '') +
      (i.planBuy ? section('计划期间能买', '<p class="muted">处于计划（scheme）状态时，敲 <code>purchase ' + esc(i.planBuy) + '</code> 就能托打杂的买一件；固定收 10000 文加物品底价，买完忙 20 回合。源码：<code>cmds/std/purchase.c</code>。</p>') : '') +
      (i.marryGift ? section('结婚时赠送', '<p class="muted">有证婚人主持的婚礼上，证婚人会按这个模板为两位新人各写一枚带名字的戒指，直接放进对方身上；它不是商店货，也不是打怪掉落。条件和流程见<a href="#/marry">婚配说明</a>。</p>') : '') +
      (i.killGive ? section('打倒他会交出来', '<p class="muted">源码的 <code>accept_kill</code> 里写着：' +
        ((i.killGive.cond || []).length ? '满足' + (i.killGive.cond || []).map((x) => condHtml(x)).join('、') + '时，' : '') +
        '打倒 ' + npcLink(i.killGive.npc) + '，他会把东西交给你。</p>') : '') +
      (i.questSpawn ? section('任务生成', '<p>' + esc(questSpawnText(i.questSpawn)) + '的守护进程会创建这件任务物品：' +
        (i.questSpawn === 'explore' ? '生成后放进随机房间的搜索对象里，到任务指定区域搜索。' : '生成后放在任务 NPC 身上，按任务提示去取。') +
        '它是任务物品，不是固定商店货；任务类型和流程见<a href="#/quest">任务页</a>。</p><p class="muted">源码：<code>adm/daemons/quest/' + esc(i.questSpawn) + '.c</code></p>') : '') +
      (i.book ? (() => {
        const bk = i.book;
        const needTxt = bk.need ? Object.entries(bk.need).map(([s, v]) => skLink(s) + (v.v != null ? ' ≥ ' + v.v + (v.fn ? '（函数判定）' : '') : '（函数判定，源码没写死数值）')).join('、') : '';
        return section('秘籍', kv([
          ['武功', (bk.many || []).length > 1 ? '以下 ' + bk.many.length + ' 门之一' : skLink(bk.s)],
          ['等级', bk.min + ' → ' + bk.max],
          ['需要经验', bk.exp ? bk.exp.toLocaleString() + (bk.expFn ? '（函数判定，取源码里最大的一个返回值）' : '') : ''],
          ['每行精神', bk.jing ? bk.jing + ' 点（再按悟性减免，最低 10 点）' : ''],
          ['难度', bk.diff != null ? bk.diff : ''],
          ['先会', needTxt],
        ]) +
          '<p class="muted">读书还要先会识字（<code>literate</code>），文盲读不了；识字越高，每行涨得越快。读到的等级受上面的上限和角色自身的技能上限共同限制，细节见<a href="#/train">修炼</a>页。</p>' +
          ((bk.many || []).length > 1 ? '<p class="muted">这本每次生成或按角色状态可能是以下 ' + bk.many.length + ' 门之一' + ((bk.titles || []).length ? '，书名也随之变化' : '') + '：' +
            bk.many.map((k, idx) => bk.titles && bk.titles[idx] ? bk.titles[idx] : (D.skills[k] ? skName(k) : k)).join('、') +
            '。资料里抓到的这一次是「' + esc(i.name) + '」。</p>' : ''));
      })() : '') +
      section('属性', (i.wp || i.ap) ? '<div class="tags">' + propTags(i) + '</div>' : '') +
      (() => {
        const isW = !!(i.skt && i.dmg && (i.dmg[0] || i.dmg[1]));
        const slotKey = isW ? 'w:' + i.skt : (i.at && i.arm != null ? (i.at === 'feet' ? 'boots' : i.at) : '');
        if (!slotKey) return '';
        const sc = (x) => (isW ? Math.max(x.dmg[0] || 0, x.dmg[1] || 0) : (x.arm || 0));
        // 鞋在源码里有 feet 和 boots 两种写法，按部位对比会把它们合成一类；这里跟着合并，排名和「看全部」才对得上
        const sameSlot = (x) => isW ? (x.skt === i.skt && x.dmg && (x.dmg[0] || x.dmg[1]))
          : (x.arm != null && (['feet', 'boots'].includes(i.at) ? ['feet', 'boots'].includes(x.at) : x.at === i.at));
        const list = Object.entries(D.items).filter(([, x]) => sameSlot(x));
        if (list.length < 3) return '';
        list.sort((a, b) => sc(b[1]) - sc(a[1]) || (a[1].w || 0) - (b[1].w || 0));
        const rank = list.findIndex(([k]) => k === f);
        if (rank < 0) return '';
        const pick = new Set([0, 1, 2, rank - 1, rank, rank + 1]);
        const rows = list.filter((_, n) => pick.has(n) && n >= 0).map(([k, x]) => '<tr' + (k === f ? ' class="top"' : '') + '><td>' + (k === f ? '<b>' + esc(x.name) + '</b>' : itemLink(k)) +
          '</td><td class="n">' + sc(x) + '</td><td class="n">' + (x.w || 0) + '</td></tr>').join('');
        const what = isW ? '同类兵器（' + esc(skName(i.skt)) + '）' : '同部位（' + esc(SLOT[i.at] || i.at) + '）';
        const score = sc(i);
        const better = list.filter(([, x]) => sc(x) > score).length;
        const same = list.filter(([, x]) => sc(x) === score).length;
        return section(what + '里的位置', '<div class="muted">按' + (isW ? '伤害' : '防御') + '从高到低：这一件在 ' + list.length + ' 件里排第 <b>' + (better + 1) + '</b>' +
          (same > 1 ? '（有 ' + same + ' 件同值，表里按重量排先后）' : '') + '。</div>' +
          '<table class="slot"><thead><tr><th>名字</th><th class="n">' + (isW ? '伤害' : '防御') + '</th><th class="n">重</th></tr></thead><tbody>' + rows + '</tbody></table>' +
          '<p class="muted"><a href="#/slot/' + enc(slotKey) + '">看全部 ' + list.length + ' 件</a></p>');
      })() +
      (i.long ? '<h3>描述</h3><div class="long">' + esc(i.long) + '</div>' : '') +
      (() => {
        const g = ((D.gem && D.gem.gems) || []).find((x) => x.id === f.split('/').pop());
        if (!g) return '';
        // 宝石常有三处同名文件；物品页只反查当前文件，合成链和谁给统一放在宝石页
        const how = !g.nextName ? '' : (g.needList && g.needList.length
          ? g.needList.map((x) => esc(x.name)).join(' + ') + ' 各一颗可合成「' + esc(g.nextName) + '」'
          : (g.need || 3) + ' 颗可合成「' + esc(g.nextName) + '」');
        const prev = ((D.gem && D.gem.gems) || []).find((x) => x.nextId === g.id);
        const from = !prev ? '' : ((prev.needList && prev.needList.length
          ? prev.needList.map((x) => esc(x.name)).join(' + ') + ' 各一颗'
          : (prev.need || 3) + ' 颗「' + esc(prev.name) + '」') + '可合成这一颗');
        return section('宝石获取与合成', '<p class="muted">宝石的掉落／礼品盒来源、三合一升级、圣化与镶嵌规则，统一见 <a href="#/gem">宝石与神器</a>。' +
          (from ? '这一颗由 ' + from + '。' : '') +
          (how ? '当前这一档 ' + how + '。' : '') +
          '本页下方的「从哪来」只反查这一个文件，没查到不代表宝石拿不到。</p>');
      })() +
      (() => {
        const fm = D.fuben && (D.fuben.maps || []).find((x) => x.file === f + '.c');
        if (!fm) return '';
        const F = D.fuben || {};
        const cmd = '<code>use ' + esc(fm.id) + '</code>';
        if (fm.broken) {
          const open = (F.list || []).map((x) => x.name).join('、');
          return section('怎么用：开不了副本', '<p>这张图的副本类型是 <code>' + esc(fm.key) + '</code>，但服务端副本表只登记了 ' + esc(open) + '。到图上标的地点 ' + cmd + '，只会看到「创建失败，无此副本！」，图也不会消失。</p>' +
            '<p class="muted"><a href="#/fuben">看现在能开的副本</a></p>');
        }
        // clone/shizhe 下的旧卧龙令没有 where/fuben_type，也没有 do_effect，use 不生效。
        if (fm.noEffect) {
          const cur = (F.maps || []).find((x) => x.key === fm.key && !x.legacy && !x.broken);
          const now = cur ? '现在能开副本的是另一枚' + esc(cur.name) + (cur.price ? '（商城 ' + cur.price + ' 元宝）' : '') + '。' : '';
          return section('怎么用：开不了副本', '<p>这是旧版' + esc(fm.name) + '：没有 <code>where</code>／<code>fuben_type</code>，也没有 <code>do_effect()</code>，<code>use</code> 只会提示「不能这样使用」，不会开副本。' + now + '</p>' +
            '<p class="muted"><a href="#/fuben">看现在能开的副本</a></p>');
        }
        const place = fm.randomRegion
          ? '地点是随机的：先 <code>look</code> 看图上写的「就在某处某间附近」，再到那间房 ' + cmd + '。'
          : '到 ' + roomLink(fm.where) + ' ' + cmd + '。';
        const howGet = fm.key === 'heifeng' && !fm.legacy
          ? '<p>拿法：东方使者 <code>ask shizhe about 藏宝图</code>（每周一次，会员、生日、负重都要达标），或者抓飞贼——他倒下时 ' + (F.feizeiDrop || 95) + '% 掉一张。</p>'
          : '';
        // clone/baotu 下两张旧图没有被任何 NPC、商店或任务引用，但手里有旧图的玩家仍能照常开。
        const legacy = fm.legacy
          ? '<p>这是旧版藏宝图：地点固定，和现在东方使者／商城发的那张不是同一件。现在发的是另一件；这一件在当前源码里找不到会发它的 NPC、商店或任务。</p>'
          : '';
        return section('怎么用：开副本', '<p>' + place + '位置不对只会「毫无收获」，道具不消耗；开出洞口后只有你能开，队友由你带队进。</p>' +
          howGet + legacy +
          '<p class="muted"><a href="#/fuben">副本入口、组队限制和关闭时间</a></p>');
      })() +
      section('谁在卖', i.sold.length ? (() => {
        const rows = i.sold.map((n) => ({ n, at: atOf(n), e: atOf(n) ? near(atOf(n)) : null })).sort(nearSort);
        return '<table>' + rows.map(({ n, at, e }) => { const sp = D.npcs[n] && D.npcs[n].sellPrice; return '<tr><td>' + npcLink(n) + (sp && sp[f] != null ? ' <span class="muted">' + money(sp[f]) + '</span>' : '') + '</td><td class="n">' + (at ? nearText(e) : '') + '</td><td>' + (at ? roomLink(at) + goBtn(at, '去') : whereHtml(n)) + '</td></tr>'; }).join('') + '</table>';
      })() : '') +
      section('谁身上有', i.carried.length ? (() => {
        // 同名人物在几个房间各有一份，只靠名字看不出区别；按「名字 + 位置」去重并标出位置。
        const seen = new Set();
        const list = i.carried.filter((n) => {
          const k = ((D.npcs[n] || {}).name || n) + '|' + atOf(n);
          if (seen.has(k)) return false;
          seen.add(k); return true;
        });
        return '<div class="tags">' + list.slice(0, 30).map((n) => npcLink(n).replace('<a ', '<a class="tag" ') +
          (whereText(n) ? ' <span class="muted">' + esc(whereText(n)) + '</span>' : '')).join('') + '</div>' +
          (list.length > 30 ? '<p class="muted">另有 ' + (list.length - 30) + ' 位身上也有</p>' : '');
      })() : '') +
      section('谁倒下会掉', i.drop.length ? (() => {
        const rows = i.drop.map((n) => ({ n, at: atOf(n), e: atOf(n) ? near(atOf(n)) : null })).sort(nearSort);
        return '<table>' + rows.map(({ n, at, e }) => '<tr><td>' + npcLink(n) + '</td><td class="muted">' + esc((i.dropCond || {})[n] || '打倒后必掉') + '</td><td class="n">' + (at ? nearText(e) : '') + '</td><td>' + (at ? roomLink(at) + goBtn(at, '去') : whereHtml(n)) + '</td></tr>').join('') + '</table>';
      })() : '') +
      section('同名的另一个文件', (() => {
        const sib = Object.entries(D.items).filter(([f2, j]) => f2 !== f && j.name === i.name);
        if (!sib.length) return '';
        return '<div class="muted">源码里同一件东西写在几个文件里，数值可能不同：</div><div class="tags">' +
          sib.map(([f2, j]) => '<a class="tag" href="#/item/' + enc(f2) + '" title="' + esc(f2) + '">' + esc(f2) + (j.value ? ' · ' + money(j.value) : '') + '</a>').join('') + '</div>';
      })()) +
      section('产出线索（源码）', inner.length ? '<div class="tags" data-item-outputs>' + inner.map((x) => itemLink(x).replace('<a ', '<a class="tag" ')).join('') + '</div><p class="muted">这些是该文件中的物品创建引用，不代表打开就能获取；还需核对触发动作和条件。</p>' : '') +
      (!hasSource(i, f) && !(i.orig || []).length ? section('来源说明', '<p class="muted">' +
        (i.refAny ? '源码别处提到过这个文件，但没识别出生成它的入口；可能是动态拼接路径、继承或未接上的代码。'
          : '除文件自身外，源码里没有创建或引用这个文件（注释除外），多半是残留模板或旧版本文件；不排除动态拼接路径能在运行时创建它。') + '</p>') : '') +
      section('谁问起这件东西', (() => {
        const ids = [i.name].concat(i.id || []).filter(Boolean);
        if (!ids.length) return '';
        const who = Object.entries(D.npcs).filter(([, n]) => (n.ask || []).some(([k]) => ids.indexOf(k) >= 0));
        return who.length ? '<table>' + who.slice(0, 12).map(([f2, n]) => '<tr><td>' + npcLink(f2) + '</td><td class="n">' + esc(whereText(f2)) +
          '</td></tr>').join('') + '</table><p class="muted">他们会问起这件东西，通常意味着任务或奇遇的线索。</p>' : '';
      })()) +
      section('问话／剧情会给', (() => {
        // 话题名和物品名不一定相同（比如问「令狐冲」给一封信），按问话/剧情实际创建的文件反查。
        const out = [];
        for (const [nf, n] of Object.entries(D.npcs)) {
          for (const e of n.qa || []) if ((e.items || []).indexOf(f) >= 0) out.push({ nf, n, topic: e.k });
          for (const st of n.story || []) if ((st.gifts || []).indexOf(f) >= 0) out.push({ nf, n, story: st });
        }
        // 同一个名字常对应好几个文件（任盈盈在几间房各有一份），按「谁 + 问什么 + 在哪」去重
        const seenWho = new Set();
        const uniqWho = out.filter((x) => {
          const key = (x.n.name || x.nf) + '|' + (x.topic ? 'ask:' + x.topic : 'story') + '|' + ((x.n.at && x.n.at[0]) || '');
          if (seenWho.has(key)) return false;
          seenWho.add(key); return true;
        });
        if (!uniqWho.length) return '';
        return '<table>' + uniqWho.slice(0, 12).map((x) => '<tr><td>' + npcLink(x.nf) + '</td><td>' +
          (x.topic ? '问「' + esc(x.topic) + '」' : '剧情给') + '</td><td class="n">' + esc(whereText(x.nf) || '位置不固定') +
          '</td></tr>').join('') + '</table><p class="muted">源码里这个问话或剧情会创建这件东西；触发条件、次数看人物页。</p>';
      })()) +
      section('活动发放', (() => {
        const gs = ((D.gift && D.gift.gifts) || []).filter((g) => (g.items || []).indexOf(f) >= 0);
        if (!gs.length) return '';
        return '<table>' + gs.map((g) => '<tr><td>' + esc(g.name) + '</td><td class="n">每年 ' + g.month + ' 月 ' + g.dayMin +
          (g.dayMax && g.dayMax !== g.dayMin ? '–' + g.dayMax : '') + ' 日</td><td><a href="#/events">活动页</a></td></tr>').join('') +
          '</table><p class="muted">节日期间按日期发给在线玩家；以活动页和服务器公告为准。</p>';
      })()) +
      section('谁会随机给', (() => {
        const who = Object.entries(D.npcs || {}).filter(([, n]) => Array.isArray(n.randGives) && n.randGives.indexOf(f) >= 0);
        if (!who.length) return '';
        return '<table>' + who.slice(0, 12).map(([nf, n]) => '<tr><td>' + npcLink(nf) + '</td><td class="n">' +
          esc(whereText(nf) || '位置不固定') + '</td></tr>').join('') +
          '</table><p class="muted">源码里这个人会从一批东西里随机给一件；条件、次数和概率看人物页。</p>';
      })()) +
      section('哪里会随机产出', (() => {
        const rs = Object.entries(D.rooms || {}).filter(([, r]) => (r.rand || []).indexOf(f) >= 0);
        if (!rs.length) return '';
        return '<table>' + rs.slice(0, 12).map(([rf, r]) => '<tr><td>' + roomLink(rf) + '</td><td class="n">' + esc(r.s || '') + '</td></tr>').join('') +
          '</table><p class="muted">源码里这间房按随机数产出这件东西；前提、次数和概率看房间页。</p>';
      })()) +
      section('在这些房间敲指令会给', (() => {
        const hits = [];
        for (const [rf, list] of Object.entries(D.roomActs || {})) {
          for (const a of list || []) {
            if ((a.give || []).some((g) => g === f || (!String(g).includes('/') && f.split('/').pop() === g))) hits.push({ rf, a });
          }
        }
        if (!hits.length) return '';
        return '<table>' + hits.slice(0, 12).map(({ rf, a }) => '<tr><td>' + roomLink(rf) + '</td><td class="n"><code>' + esc(a.v) + '</code></td><td>' + actParts(a) + '</td><td>' + goBtn(rf, '去') + '</td></tr>').join('') + '</table>' +
          '<p class="muted">源码里在房间里执行这个动作会给出这件东西；前提、次数看房间页。源码只写文件名时，按同名物品对上。</p>';
      })()) +
      section('药方', i.recipe ? recipeCard(recipeOf(f)) : '') +
      section('说明里提到它', itemInHelp(i, f)) +
      section('相关的说明', helpSysLinks(itemKind(i) === '秘籍' ? 'item' : 'item', itemKind(i) === '秘籍' ? '秘籍、丹药、兵器各有整篇说明' : '这类东西的整篇说明')) +
      section('能配什么药', i.use && i.use.length ? rows(i.use.map((mf) => {
        const m = D.items[mf], r = recipeOf(mf);
        return row('#/item/' + enc(mf), m ? m.name : mf, r ? r.herbs.length + ' 味药材' : '', r ? reqText(r) : '');
      })) : '') +
      showWhere(i.found, '地上能捡到') +
      ((i.randFound || []).length ? section('在这些房间随机刷出', '<table>' + i.randFound.map((r) => '<tr><td>' + roomLink(r) + '</td><td>' + goBtn(r, '去') + '</td></tr>').join('') + '</table><p class="muted">房间每次加载会从一份名单里随机刷出，不是固定摆在地上。</p>') : '') +
      ((i.fishAt || []).length ? section('在哪能钓到', '<table>' + i.fishAt.map((r) => '<tr><td>' + roomLink(r) + '</td><td>' + goBtn(r, '去') + '</td></tr>').join('') + '</table><p class="muted">这些房间的 <code>resource/fish</code> 名单里有它；要带钓竿和鱼饵（<code>diao gan</code>、<code>yu er</code>）才能钓。</p>') : '') +
      (i.partOf ? section('怎么分割到', '<p class="muted">先从 ' + partLink(i.partOf.f) + ' 上取：源码数据表里这一部位对应「' + esc(i.partOf.v) + '」，要有那具尸体／猎物，再对它 <code>cut</code> 下这个部位；最好用刀剑类利器，空手需要基本内功 90 以上。</p>') : '') +
      (i.pointsShop ? section('在哪兑换', '<p class="muted">在 ' + (D.rooms[i.pointsShop.f] ? roomLink(i.pointsShop.f) : npcLink(i.pointsShop.f)) + ' 用 ' + esc(i.pointsShop.v) + (D.rooms[i.pointsShop.f] ? ' 兑换；进游戏看这间房的兑换指令。' : ' 兑换，先问价再换。') + '</p>') : '') +
      ((i.orig && (i.orig.length || !mallItem)) ? section('从哪来（源码反查）', itemTracedNote(f, i) + origHtml(i.orig) + (i.quest ? '<p class="muted">' + (i.questRare ? '这件在师门任务奖池的稀有档：第 50 轮约 3% 会发到这一档。' : '这件在师门任务奖池的常见档：第 50 轮约 97% 会从这一档里抽。') + '</p>' : '')) : '') +
      itemProbe(f) +
      (merOfItem(f) ? section('用处：冲奇经八脉', merOfItem(f)) : '') +
      (!hasSource(i, f) && !i.orig ? '<p class="muted">' + (i.use && i.use.length
        ? '这是配药用的药材：能配 ' + i.use.length + ' 种药，详见下面的「能配什么药」。'
        : (itemKind(i) === '秘籍' ? '这本秘籍查不到固定出处：多半是某个 NPC 身上、任务奖励或者特殊场合才拿得到。'
          : (itemKind(i) === '武器' || itemKind(i) === '防具') ? '这件装备查不到固定出处：一般是随机掉落或任务奖励，偶尔是某个高手的随身之物。'
            : (!i.value ? '不值钱，也没有固定出处：多半是打造、任务或某个玩法里的边角料。'
              : '查不到固定出处：游戏里一般是随机掉落、任务奖励，或者比武、帮会、副本这类特定场合才有。'))) + '</p>' : '');
  }

  // ---------- 配药：药方 ⇄ 药材 ----------
  const recipeOf = (f) => (D.recipes || []).find((r) => r.f === f);
  const skNameOf = (id) => (D.skills[id] && D.skills[id].name) || id;
  const reqText = (r) => ((r.reqs || []).map(([id, lv]) => skNameOf(id) + ' ' + lv + ' 级').join(' · ') || '无技能门槛') + (r.min ? ' · 内功 ' + r.min : '');
  function recipeCard(r) {
    if (!r) return '';
    const it = D.items[r.f] || {};
    return '<div class="bookrow"><div class="bh"><b>' + itemLink(r.f) + '</b>' +
      '<span class="r">' + reqText(r) + '</span></div>' +
      '<div class="tags">' + r.herbs.map(([h, n]) => (D.items[h] ? itemLink(h) : esc(h)).replace('<a ', '<a class="tag" ') + ' <span class="muted">×' + n + '</span>').join('') + '</div>' +
      '<div class="muted">耗内力 ' + r.neili + ' · 精力 ' + r.jing + ' · 需要 ' + r.time + ' 分' + (it.value ? ' · 成品值 ' + it.value : '') + '</div></div>';
  }
  function makePage(page) {
    const sysNote = helpSysLinks('item', '配药的丹药说明');
    const rs = (D.recipes || []).slice().sort((a, b) => ((a.reqs[0] || [0, 0])[1] - (b.reqs[0] || [0, 0])[1]) || a.f.localeCompare(b.f));
    if (!rs.length) return '<h2>配药</h2><div class="muted">这版数据里没解析到药方。</div>';
    const herbCount = new Map();
    for (const r of rs) for (const [h] of r.herbs) herbCount.set(h, (herbCount.get(h) || 0) + 1);
    const hot = [...herbCount].sort((a, b) => b[1] - a[1]).slice(0, 12);
    const P = 12, end = Math.min(rs.length, (page + 1) * P);
    const poolRooms = Object.entries(D.rooms).filter(([, r]) => (r.rand || []).some((f) => D.items[f]));
    return '<h2>配药</h2><div class="muted">' + rs.length + ' 张药方，靠「炼丹术」按方下药（游戏里 make 药名）。药材多在野外采、药铺买；点药材看它谁卖、哪里能采。</div>' +
      sysNote +
      section('最常用的药材', '<div class="tags">' + hot.map(([h, n]) => (D.items[h] ? itemLink(h) : esc(h)).replace('<a ', '<a class="tag" ') + ' <span class="muted">' + n + ' 张方子</span>').join('') + '</div>') +
      section('不按药方、按随机数给药的房间', poolRooms.length ? '<table>' + poolRooms.map(([f, r]) =>
        '<tr><td>' + roomLink(f) + '</td><td>' + r.rand.filter((x) => D.items[x]).map((x) => itemLink(x)).join('、') + '</td></tr>').join('') + '</table><p class="muted">前提条件和次数看房间页；名单来自源码里的 random 取物。</p>' : '') +
      rs.slice(0, end).map(recipeCard).join('') +
      (rs.length > end ? '<a class="more" href="#/make?p=' + (page + 1) + '">再看 ' + (rs.length - end) + ' 张药方</a>' : '');
  }

  // ---------- 师承：按门派里的「第几代」排 ----------
  const CN = { 零: 0, 一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 };
  function cnNum(str) {
    if (!str) return 0;
    if (/^\d+$/.test(str)) return +str;
    let n = 0, cur = 0;
    for (const ch of str) {
      if (ch === '十') { cur = (cur || 1) * 10; n += cur; cur = 0; }
      else if (ch === '百') { cur = (cur || 1) * 100; n += cur; cur = 0; }
      else if (CN[ch] != null) cur = CN[ch];
    }
    return n + cur;
  }
  const genOf = (n) => {
    if (!n) return 0;
    if (n.fam && n.fam.g) return n.fam.g;
    const m = (n.title || '').match(/第([^代]{1,6})代/);
    return m ? cnNum(m[1]) : 0;
  };
  // 生成路人的 fam.g 恒为 0，不能写成「第 0 代」；固定 NPC 没有 fam.g 时再从名号里读。
  const genLabel = (n) => {
    const g = (n && n.fam && n.fam.g) || (n && !n.rand ? genOf(n) : 0);
    return g ? '第 ' + g + ' 代' : '没标辈分';
  };
  const roleOf = (n) => {
    let t = n.title || '';
    if (n.fam && n.fam.n) t = t.split(n.fam.n).join('');
    t = t.replace(/第[^代]{1,6}代/, '').trim();
    return t || '同门';
  };
  const LEAD_RE = /教主|帮主|掌门|方丈|门主|宫主|洞主|岛主|谷主|庄主|寨主|堡主|首座|盟主/;
  function treeIndex() {
    const rowsF = Object.entries(D.fams).map(([k, l]) => {
      const ns = l.map((f) => D.npcs[f]).filter(Boolean);
      const gens = ns.map(genOf).filter((g) => g > 0);
      const lead = famLead(k, ns);
      return { k, n: ns.length, lo: gens.length ? Math.min(...gens) : 0, hi: gens.length ? Math.max(...gens) : 0, lead, g: new Set(gens).size };
    }).sort((a, b) => b.n - a.n);
    return '<h2>师承</h2><div class="muted">按门派里标的「第几代」排。游戏本身不记录谁拜了谁，所以同一代并列，不画师徒连线。</div>' +
      section('按人数看', '<div class="famgrid">' + rowsF.map((r) => '<a class="famcard" href="#/tree/' + enc(r.k) + '"><b>' + esc(r.k) + '</b>' +
        '<div class="s">' + r.n + ' 人 · ' + (r.lo ? '第 ' + r.lo + '–' + r.hi + ' 代' : '没标代数') + '</div>' +
        '<div class="muted">' + (r.lead ? '掌门/核心：' + esc(r.lead.name) + (r.lead.rand ? '（名字随机）' : '') : '') + '</div></a>').join('') + '</div>');
  }
  function treePage(k) {
    const l = D.fams[k];
    if (!l) return notFound();
    const ns = l.map((f) => [f, D.npcs[f]]).filter((x) => x[1]);
    const by = new Map();
    for (const [f, n] of ns) { const g = genOf(n); if (!by.has(g)) by.set(g, []); by.get(g).push([f, n]); }
    const gens = [...by.keys()].sort((a, b) => (a === 0 ? 1e9 : a) - (b === 0 ? 1e9 : b));
    const rows = gens.map((g) => {
      const list = by.get(g).sort((a, b) => (b[1].teachFn ? 1 : 0) - (a[1].teachFn ? 1 : 0) || b[1].exp - a[1].exp);
      return '<div class="genrow"><div class="genhead"><b>' + (g ? '第 ' + g + ' 代' : '没标代数') + '</b><span>' + list.length + ' 人</span></div>' +
        '<div class="gwrap">' + list.map(([f, n]) => {
          const at = n.at[0];
          const skills = Object.keys(n.sk || {}).filter((x) => D.skills[x]).length;
          const loc = at
            ? roomName(at) + (near(at) ? ' · ' + near(at).n + ' 步'
              : ((D.rooms[at] && D.rooms[at].go) ? ' · 飞过去再走 ' + ((D.rooms[at].go.steps || []).length) + ' 步' : ' · 路走不到'))
            : npcPlaceText(n);
          return '<a class="gcard" href="#/npc/' + enc(f) + '"><b>' + esc(n.name) + '</b>' +
            '<div class="r">' + esc(roleOf(n)) + '</div>' +
            '<div class="m">' + esc(loc) + '</div>' +
            '<div class="m">' + (n.teachFn ? '教 ' + skills + ' 门' : '不教武功') + ((n.sell || []).length ? ' · 卖 ' + n.sell.length + ' 样' : '') + '</div></a>';
        }).join('') + '</div></div>';
    }).join('');
    return '<h2>' + esc(k) + ' · 代数</h2><div class="muted">共 ' + ns.length + ' 人，' + (gens.filter((g) => g).length) + ' 个世代。同一代并列；点名字看他的武功、在哪儿、要不要收徒。</div>' +
      '<p><a class="btn" href="#/tree">← 所有门派</a> <a class="btn" href="#/fam/' + enc(k) + '">' + esc(k) + '的门派页 →</a></p>' +
      '<div class="gens">' + rows + '</div>';
  }

  // ---------- 地图纠错：把走不通、没画全、费劲的地方列出来（数据体检） ----------
  function statsPage() {
    const R = D.rooms, N = D.npcs, I = D.items, S = D.skills;
    const rf = Object.keys(R), nf = Object.keys(N), itf = Object.keys(I), sf = Object.keys(S);
    const regs = Object.keys(D.regions || {}).map((k) => Object.assign({ k }, D.regions[k]))
      .sort((a, b) => (b.rooms || []).length - (a.rooms || []).length);
    const reach = rf.filter((f) => near(f)).length;
    const dark = rf.filter((f) => !near(f) && (Object.keys(R[f].e || {}).length || (R[f].x || []).length)).length;
    const withGo = rf.filter((f) => R[f].go).length;
    const mine = (f) => (N[f] || {});
    const nReach = nf.filter((f) => (mine(f).at || []).length).length;
    const itSrc = itf.filter((f) => hasSource(I[f], f)).length;
    const sTeach = sf.filter((f) => (S[f].teach || []).length).length;
    const sPfm = sf.filter((f) => (S[f].pfm || []).length).length;
    const fams = Object.keys(D.fams || {}).filter((k) => D.fams[k].length);
    const famN = fams.reduce((a, k) => a + D.fams[k].length, 0);
    const qiTop = nf.slice().sort((a, b) => (+mine(b).qi || 0) - (+mine(a).qi || 0)).slice(0, 10);
    const expTop = nf.slice().sort((a, b) => (+mine(b).exp || 0) - (+mine(a).exp || 0)).slice(0, 10);
    const valTop = itf.slice().sort((a, b) => (+I[b].value || 0) - (+I[a].value || 0)).slice(0, 10);
    const card = (h, t, n) => '<a href="' + h + '"><b>' + t + '</b><span>' + n + '</span></a>';
    const cell = (v, k, note) => '<a href="' + (v) + '"><b>' + k + '</b><span>' + note + '</span></a>';
    const tbl = (rows, head, cls) => '<table' + (cls ? ' class="' + cls + '"' : '') + '>' + (head ? '<tr>' + head.map((h) => '<th>' + esc(h) + '</th>').join('') + '</tr>' : '') + rows.join('') + '</table>';
    const num = (n) => (+n || 0).toLocaleString('zh-CN');
    const npcRow = (f) => '<tr><td>' + npcLink(f) + '</td><td class="n">' + esc((mine(f).at || []).map(roomName).join('、') || whereText(f) || npcPlaceText(mine(f))) + '</td><td class="r">' + statText(mine(f).qi, mine(f).qiRange) + '</td><td class="r">' + expText(mine(f)) + '</td></tr>';
    const topRange = [...qiTop, ...expTop].some((f) => varyR(N[f].qiRange) || varyR(N[f].expRange));
    // 完整度看板：每一类「该有的东西」有多少已经写清楚了；缺口可以点进去看是哪些
    const pct = (a, b) => (b ? Math.round(a * 1000 / b) / 10 : 0);
    // 只有代码引用、没解析到获取入口的，不算「来源已确认」；它们单列成待核对的线索。
    const itCovered = itf.filter((f) => hasSource(I[f], f)).length;
    // 全库零引用的残留模板不算「待查来源」的分母，和「提到过但没生成入口」分开。
    const itDeadN = ((D.gap && D.gap.items && D.gap.items.dead) || []).length;
    const itBase = itf.length - itDeadN;
    const itTracedItems = itf.filter((f) => !hasSource(I[f], f) && (I[f].orig || []).length);
    const itTraced = itTracedItems.length;
    const itTraceCounts = {};
    for (const f of itTracedItems) { const k = traceKind(I[f]); itTraceCounts[k] = (itTraceCounts[k] || 0) + 1; }
    const itTraceNote = ['admin', 'cmd', 'sys', 'quest', 'npc', 'other'].filter((k) => itTraceCounts[k]).map((k) => TRACE_KIND_TEXT[k] + ' ' + num(itTraceCounts[k]) + ' 件').join('、');
    const itUnresolved = itBase - itCovered - itTraced;
    const sCovered = sf.filter((f) => (S[f].teach || []).length || (S[f].learn || []).length || (S[f].kt || []).length || (S[f].books || []).length || ['story', 'item', 'gift', 'move'].includes(S[f].orig?.why)).length;
    const sDeadN = sf.filter((f) => S[f].dead).length;
    const sBase = sf.length - sDeadN;
    const sMissingTeaching = sf.filter((f) => !S[f].dead && !(S[f].teach || []).length && !(S[f].learn || []).length && !(S[f].kt || []).length && !(S[f].books || []).length).length;
    const sCondTeach = sf.filter((f) => (S[f].kt || []).length).length;
    const sNpcClosed = sf.filter((f) => !S[f].dead && npcOnlyFacts(S[f])?.closed).length;
    const nNo = nf.filter((f) => !(N[f].at || []).length);
    const nRand = nNo.filter((f) => (N[f].randAt || []).length).length;
    const nOrig = nNo.filter((f) => !(N[f].randAt || []).length && (N[f].orig || []).length).length;
    const nMk = nNo.filter((f) => !(N[f].randAt || []).length && npcHasMk(N[f])).length;
    // 全库零引用的无位置人物同样单列，不算进「待核对」的分母。
    const nZero = nNo.filter((f) => !(N[f].orig || []).length && !(N[f].randAt || []).length && !N[f].refAny).length;
    const nRefOnly = nNo.filter((f) => !(N[f].randAt || []).length && !(N[f].orig || []).length && N[f].refAny).length;
    const nKnown = nNo.filter((f) => NPC_SPAWN_SHORT[f]).length;
    const nNoEntry = nNo.filter((f) => NPC_NO_ENTRY_SHORT[f]).length;
    // 内功、轻功、招架本来就没有静态 action 表，不该算进「招式表缺失」的分母；
    // 分母只取能当攻击技能用的武功（enable 里有兵器／拳脚类），或已有招式表的。
    const ATK_ENABLE = new Set(['sword', 'blade', 'unarmed', 'finger', 'cuff', 'strike', 'claw', 'hand', 'whip', 'staff', 'club', 'pole', 'axe', 'hammer', 'throwing', 'dagger', 'brush', 'fork', 'mace', 'spear', 'bow']);
    const sAtk = sf.filter((f) => (S[f].enable || []).some((e) => ATK_ENABLE.has(e)));
    const sAtkMoves = sAtk.filter((f) => (S[f].st && (S[f].st.act || []).length)).length;
    const pAll = sf.reduce((a, f) => a + (S[f].pfm || []).length, 0), pReq = sf.reduce((a, f) => a + (S[f].pfm || []).filter((p) => (p.req || []).length || p.neili != null).length, 0);
    const nAsk = nf.filter((f) => (N[f].qa || []).length || (N[f].ask || []).length).length;
    // 分母只算「源码里真有问话入口」的人：路人型 NPC 没有对白，写错键的也问不出来，都不该算缺口。
    const nDlg = nf.filter((f) => N[f].dlg).length, nDeadAsk = nf.filter((f) => N[f].deadAsk).length;
    const nDynAsk = nf.filter((f) => N[f].dlg && !(N[f].qa || []).length && !(N[f].ask || []).length).length;
    const tNpc = nf.filter((f) => N[f].teach && N[f].fam), tRc = tNpc.filter((f) => N[f].rc).length;
    const ver = D.verify || null;
    const bar = (label, ok, total, gapHref, gapText, note) => {
      const v = pct(ok, total);
      const readout = label + '：' + num(ok) + ' / ' + num(total) + '，覆盖率 ' + v + '%';
      return '<tr><td>' + esc(label) + '</td><td class="bar" title="' + esc(readout) + '"><span aria-hidden="true" style="width:' + Math.min(100, v) + '%"></span></td><td class="r">' + v + '%</td>' +
        '<td class="r">' + num(ok) + ' / ' + num(total) + '</td><td>' + (gapHref && total - ok > 0 ? '<a class="mini" href="' + gapHref + '">' + esc(gapText || ('缺 ' + num(total - ok))) + '</a>' : '') +
        (note ? ' <span class="muted">' + note + '</span>' : '') + '</td></tr>';
    };
    const board = section('完整度', '<div class="muted">这里统计静态记录／线索覆盖率，不是获取或学习成功率。暂无记录的条目不算已覆盖；只有代码引用的条目也不算来源已确认，只作为继续核对的线索。</div>' +
      '<table id="coverage-table" class="board"><thead><tr><th scope="col">哪一类</th><th scope="col">示意</th><th scope="col" class="r">覆盖</th><th scope="col" class="r">条数</th><th scope="col">待核对</th></tr></thead><tbody>' +
      bar('物品：直接来源／产出', itCovered, itBase, itUnresolved ? '#/items?f=nosrc' : '#/items?f=traced', itUnresolved ? '看待核对' : '查看', num(itTraced) + ' 件只反查到代码引用，不计入覆盖率' + (itTraceNote ? '（' + itTraceNote + '）' : '') + (itUnresolved ? '；另有 ' + num(itUnresolved) + ' 件没有任何线索' : '') + '；分子含商店、商城、问话/剧情、随机产出、房间机关、配方、源码生成、任务生成、师门奖励、连续签到、计划购买、婚礼赠送、打倒交出、钓鱼、宝石' + (itDeadN ? '；另 ' + num(itDeadN) + ' 件全库零引用（残留模板）已单列' : '')) +
      bar('武功：教学／赋值线索', sCovered, sBase, '#/gap', '核对获取方式', '按教学、请教、秘籍、赋值字段统计' + (sNpcClosed ? '；其中 ' + num(sNpcClosed) + ' 门已核对为只有 NPC 会、持有门派无收徒入口（<a href="#/skills?f=npc">单独看</a>）' : '') + (sCondTeach ? '；' + num(sCondTeach) + ' 门要完成任务后才教' : '') + (sDeadN ? '；另 ' + num(sDeadN) + ' 门全库零引用（残留模板）<a href="#/skills?f=dead">单独列出</a>' : '')) +
      bar('人物：位置／引用记录', nReach + nOrig + nRand + nRefOnly, nf.length - nZero, '#/npcs?f=noat', '核对动态位置', nNo.length + ' 人没固定位置：' + num(nRand) + ' 人只在随机房间刷新，' + num(nKnown) + ' 人已核对出现场景（其中 ' + num(nMk) + ' 人有明确创建调用）' + (nNoEntry ? '，' + num(nNoEntry) + ' 人入口被注释' : '') + (nZero ? '；另 ' + num(nZero) + ' 人全库零引用（残留模板）<a href="#/npcs?f=dead">单独列出</a>' : '')) +
      bar('房间：有路线线索', reach, rf.length, '#/check', '核对入口', '走不到的成片房间多为副本／活动场景；单独一间多为暗门，详见地图纠错') +
      bar('武学：静态招式表', sAtkMoves, sAtk.length, '#/skills?f=martial', '', '只计可当攻击技能用的武功；内功／轻功本就没有招式表；剩余 ' + (sAtk.length - sAtkMoves) + ' 门是源码只写绝招、没写普通出招表的暗器功夫') +
      bar('绝招：门槛／内力记录', pReq, pAll, '#/pfm', '', '0 消耗也算有记录') +
      bar('师父：拜师解析记录', tRc, tNpc.length, '#/npcs?f=teach', '', '含无额外条件的解析结果') +
      bar('人物：有问话记录', nAsk, nDlg, '', '', '只计有 inquiry／accept_ask 入口的 NPC' + (nDynAsk ? '，其中 ' + num(nDynAsk) + ' 人动态回答' : '') + (nDeadAsk ? '；另有 ' + num(nDeadAsk) + ' 人把键写成 inqiry，问不出来' : '')) +
      (ver ? bar('实测：抽样通过率', ver.pass, ver.total, '#/verify', '看实测结果', '仅针对抽样，不代表全库') : '') +
      '</tbody></table>' + '<p class="muted">这些缺口为什么存在、每一类怎么判定的，都写在 <a href="#/gap">缺口说明</a> 里。</p>');
    return '<h2>统计</h2>' +
      '<div class="muted">这一份数据一共多少、连得起来的有多少。点数字进去看具体是哪些。</div>' + board +
      '<div class="stats">' +
      cell('#/rooms', num(rf.length), '房间 · 有路线线索 ' + num(reach)) +
      cell('#/npcs', num(nf.length), '人物 · 有位置记录 ' + num(nReach)) +
      cell('#/items', num(itf.length), '物品 · 有直接来源／产出记录 ' + num(itSrc)) +
      cell('#/skills', num(sf.length), '武功 · 有教学记录 ' + num(sTeach)) +
      cell('#/fams', num(fams.length), '门派 · 收录 ' + num(famN) + ' 人') +
      cell('#/atlas', num(regs.length), '区域 · 平均 ' + Math.round(rf.length / (regs.length || 1)) + ' 间') +
      '</div>' +
      section('连不上的地方', tbl([
        '<tr><td>图中未推导路线的房间</td><td class="r">' + num(dark) + '</td><td class="muted">可能需要特殊入口或尚未识别的路径</td><td>' + (dark ? '<a class="mini" href="#/check">看看</a>' : '') + '</td></tr>',
        '<tr><td>有 go 路线记录的房间</td><td class="r">' + num(withGo) + '</td><td class="muted">已经生成路线记录，仍需核对通行条件</td><td></td></tr>',
        '<tr><td>没有固定位置记录的人物</td><td class="r">' + num(nf.length - nReach) + '</td><td class="muted">其中 ' + num(nRand) + ' 人只在随机房间刷新，' + num(nKnown) + ' 人已核对出现场景（' + num(nMk) + ' 人明确创建）' + (nNoEntry ? '，' + num(nNoEntry) + ' 人入口被注释' : '') + (nZero ? '，' + num(nZero) + ' 人全库零引用' : '') + '</td><td><a class="mini" href="#/npcs?f=noat">看看</a></td></tr>',
        '<tr><td>没有直接来源／产出记录的物品</td><td class="r">' + num(itf.length - itSrc) + '</td><td class="muted">仍可能有代码引用或尚未识别的获取逻辑</td><td><a class="mini" href="#/items?f=nosrc">看看</a></td></tr>',
        '<tr><td>未解析到教学、请教和秘籍的武功</td><td class="r">' + num(sMissingTeaching) + '</td><td class="muted">其中 ' + num(sNpcClosed) + ' 门已核对为只有 NPC 会、门派无收徒入口；其余可继续核对赋值代码或其他入口</td><td><a class="mini" href="#/gap">看看线索</a></td></tr>',
        '<tr><td>有绝招的武功</td><td class="r">' + num(sPfm) + '</td><td class="muted">带 pfm 的技能</td><td><a class="mini" href="#/skills?f=pfm">看看</a></td></tr>',
        '<tr><td>药方</td><td class="r">' + num((D.recipes || []).length) + '</td><td class="muted">能配出成品的方子</td><td><a class="mini" href="#/make">看看</a></td></tr>',
      ])) +
      section('人物最多的地方', tbl(regs.slice(0, 12).map((g) => {
        const rooms = g.rooms || [];
        const ppl = rooms.reduce((a, f) => a + ((R[f] && R[f].n) || []).filter((p) => N[p] && !((N[p].randAt || []).includes(f))).length, 0);
        const rnd = Object.values(N).filter((n) => !(n.at || []).length && (n.randAt || []).some((r) => rooms.includes(r))).length;
        const shop = rooms.filter((f) => ((R[f] && R[f].n) || []).some((p) => N[p] && (N[p].sell || []).length)).length;
        return '<tr><td><a href="#/atlas/' + enc(g.k) + '">' + esc(g.name || g.k) + '</a></td><td class="r">' + num(rooms.length) + '</td><td class="r">' + num(ppl) + '</td><td class="r">' + num(rnd) + '</td><td class="r">' + num(shop) + '</td></tr>';
      }), ['区域', '房间', '人物', '随机刷新', '有商店']) +
        '<p class="muted">「人物」只算固定住户；只在当地房间随机刷新的人单列在「随机刷新」，不混进固定人数。</p>') +
      '<div class="twocol">' +
      '<div><h3>气最厚的十个</h3>' + tbl(qiTop.map(npcRow), ['人物', '在哪', '气', '经验'], 'npc-top') + '</div>' +
      '<div><h3>经验最高的十个</h3>' + tbl(expTop.map(npcRow), ['人物', '在哪', '气', '经验'], 'npc-top') + '</div>' +
      '</div>' + (topRange ? '<p class="muted">有随机范围的 NPC 按本次抓到的数值排名，表里列的是区间；实际生成时高低可能互换。</p>' : '') +
      section('最值钱的十件东西', tbl(valTop.map((f) => '<tr><td>' + itemLink(f) + '</td><td class="n">' + esc((I[f].sold || []).length ? '有卖' : (I[f].drop || []).length ? '有人掉' : (I[f].found || []).length ? '地上有' : hasSource(I[f], f) ? '其他线索' : '来源不明') + '</td><td class="r">' + num(I[f].value) + '</td></tr>'), ['物品', '怎么来', '价值']));
  }

  // 进不去的地方：按 valid_leave 的拦人点汇总，一眼看全江湖上的门槛
  function gatesPage() {
    const ws = Object.entries(D.rooms).filter(([f, r]) => r.go && r.go.warn && r.go.warn.length);
    if (!ws.length) return '<h2>进不去的地方</h2><p class="muted">资料里没有发现会拦人的地方。</p>';
    const by = new Map();
    let alt = 0;
    for (const [f, r] of ws) {
      if (r.go.alt) alt++;
      for (const w of (r.go.warn || [])) {
        let msg = (w.m && w.m[0]) || '';
        // 原话开头的名字已经在「谁在拦」里了，去掉免得重复
        if (w.w && msg.startsWith(w.w)) msg = msg.slice(w.w.length).replace(/^[，,：:\s]+/, '');
        const key = w.at + '|' + msg;
        if (!by.has(key)) by.set(key, { at: w.at, msg, need: new Set(), rooms: [], alt: 0, k: w.k || 'other', who: w.w || '' });
        const g = by.get(key);
        (w.r || []).flat().filter(Boolean).forEach((x) => g.need.add(x));
        g.rooms.push(f);
        if (r.go.alt) g.alt++;
      }
    }
    const list = [...by.values()].sort((a, b) => b.rooms.length - a.rooms.length);
    const needKind = (str) => (/弟子|门派/.test(str) ? '门派' : /经验|内力|等级|年龄/.test(str) ? '修为' : '别的条件');
    const KIND_CN = { guard: '有人守着', role: '身份规矩', hazard: '危险地带', time: '限时', other: '没写条件', req: '要条件' };
    const kindOf = (w) => {
      const needs = (w.r || []).flat().filter(Boolean);
      if (needs.length) return needKind(needs.join(' '));
      return KIND_CN[w.k] || '没写条件';
    };
    // 按房间算：一间房只归一类，几个卡片加起来正好是总数
    const stat = {};
    for (const [f, r] of ws) {
      const ws2 = r.go.warn || [];
      const lat = ws2.find((w) => ((w.r || []).flat().filter(Boolean)).length) || ws2[0];
      const k = lat ? kindOf(lat) : '没写条件';
      stat[k] = (stat[k] || 0) + 1;
    }
    const cards = '<div class="stats">' + Object.entries(stat).sort((a, b) => b[1] - a[1])
      .map(([k, v]) => '<a href="#/gates"><b>' + v + '</b><span>' + esc(k) + '</span><i>间房卡在这类条件上</i></a>').join('') + '</div>';
    const table = '<table class="gate-list"><tr><th>拦人的地方</th><th>谁在拦</th><th>说的什么</th><th>需要</th><th>卡住</th><th>波及</th></tr>' +
      list.slice(0, 40).map((g) => '<tr><td>' + roomLink(g.at) + '</td><td>' +
        (g.who ? esc(g.who) : '<span class="muted">—</span>') + '</td><td>' + esc(g.msg) + '</td><td>' +
        ([...g.need].join('、') || '<span class="muted">' + kindOf({ k: g.k, r: [] }) + '</span>') + '</td><td class="n">' + g.rooms.length + ' 间</td><td>' +
        g.rooms.slice(0, 3).map((f) => roomLink(f)).join(' ') + (g.rooms.length > 3 ? ' 等' : '') + '</td></tr>').join('') + '</table>' +
      (list.length > 40 ? '<p class="muted">另有 ' + (list.length - 40) + ' 处拦人的地方</p>' : '');
    return '<h2>进不去的地方</h2><p class="muted">按游戏里出门的限制整理的：一共 ' + by.size + ' 处在拦人，' +
      ws.length + ' 间房的默认路线上会撞见，其中 ' + alt + ' 间另有走法可以绕开。</p>' + cards +
      section('哪几处地方在拦人', table) +
      '<p class="muted">数据来自房间源码的 valid_leave；挡路的可能是守门的 NPC、时辰、门派身份或修为。单间房的细节看那个房间的「出口」一栏。</p>';
  }

  // ---------- 绝招索引 ----------
  let PFM = null;
  const pfmAll = () => {
    if (PFM) return PFM;
    PFM = [];
    for (const [k, s] of Object.entries(D.skills)) for (const p of s.pfm || []) if (p.name) PFM.push({ k, s, p });
    return PFM;
  };
  const pfmCmd = (s, p) => (p.k === 'exert' ? 'exert ' + p.id : 'perform ' + ((s.enable || []).find((e) => e !== 'parry') || 'unarmed') + '.' + p.id);
  const pfmNear = (s) => (s.teach || []).map(([n, lv]) => ({ n, lv, e: D.npcs[n] && D.npcs[n].at[0] ? near(D.npcs[n].at[0]) : null })).sort(nearSort)[0];
  function pfmPage(f, page) {
    const all = pfmAll();
    const kinds = [['', '全部'], ['perform', '招式'], ['exert', '运功']];
    const es = (f ? all.filter((e) => e.p.k === f) : all).slice().sort((a, b) => a.p.name.localeCompare(b.p.name, 'zh'));
    const taught = all.filter((e) => e.s.teach.length).length;
    return chips(kinds, f, '#/pfm') +
      '<div class="muted">共 ' + all.length + ' 个绝招，其中 ' + taught + ' 个有师父能教。招式要有对应兵器/功夫做底子，运功类的直接 exert。</div>' +
      listPage(es, '#/pfm' + (f ? '?f=' + f : ''), page, (e) => {
        const best = e.s.teach.length ? Math.max(...e.s.teach.map(([, lv]) => lv)) : 0;
        const nn = pfmNear(e.s);
        return row('#/skill/' + enc(e.k), e.p.name, e.p.k === 'exert' ? '运功' : (e.s.enable || []).filter((x) => x !== 'parry').map(skName).join('/'),
          skName(e.k) + ' · ' + (e.s.teach.length ? e.s.teach.length + ' 位师父，最高 ' + best + ' 级' : (e.s.books || []).length ? '未解析到师父，有秘籍记录' : '未解析到师父，获取方式待查') + (nn && nn.e ? ' · 最近 ' + nn.e.name + ' ' + nn.e.n + ' 步' : ''));
      });
  }


  // ---------- 武功：来源、门槛、招式数值、绝招 ----------
  const SK_WHY = {
    story: ['剧情赋值线索', '剧情文件中有技能赋值代码。仍需核对作用对象、事件条件和入口，不能仅凭引用保证玩家获得。'],
    item: ['物品／特殊 NPC 文件中的赋值线索', '相关文件中有技能赋值或提升调用；可能是书、丹药，也可能是特殊 NPC。已核对到具体入口的会写在下面。'],
    gift: ['其他文件中的赋值线索', '以下文件提到技能赋值，尚不能直接当成玩家领取途径；请核对条件、对象和入口。'],
    part: ['被其他武功引用', '其他武功代码提到这门技能，可能用于门槛、组合或其他逻辑；引用不等于子招，也不等于练另一门就能获得。'],
    move: ['主武功的招式', '这是另一门主武功里的招式，主武功的招式表/动作里包含它；学会主武功后不必再单独学这一招。'],
    base: ['创建命令中的类型引用', 'create/invent 代码引用了这个基本类型；这条记录不说明它唯一或完整的学习方式。'],
    know: ['知识类，获取方式待查', '类型被标为知识，但尚未解析到师父或秘籍，不能据此确定要怎样学习。'],
    npc: ['仅有 NPC 使用记录', '尚未解析到常规教学或秘籍记录。NPC 会这门功夫，不等于它必定是 NPC 专用或玩家学不到。'],
    none: ['获取方式待查', '当前没有提取到明确赋值或学习线索，不代表游戏里一定拿不到；动态代码或其他入口仍需核对。'],
    dead: ['全库零引用（残留模板）', '除文件自身外，源码里没有创建或引用这个技能文件（注释除外），也没有师父、秘籍或 NPC 会它；多半是残留模板或旧版本文件，也不排除动态拼接路径。零引用不等于绝对学不到，但没有静态入口可核。'],
  };
  const SPECIAL_SKILL_ROW = {
    'feed-power': '拱猪房可获得',
    'sword-cognize': 'derive 参悟',
    axe: '自创斧法基础',
    'shedao-neigong': '神龙心法配套',
    xinfa: '内功激发槽位',
    magic: '系统 NPC 技能',
  };
  // 只有 NPC 使用记录的武功：核对持有者所属门派在本版有没有收徒入口。
  // 玩家入门只能靠 NPC 的 attempt_apprentice 收徒；门派全员都没有，就谈不上拜入后同门请教。
  const npcOnlyFacts = (s) => {
    const npc = (s.orig && s.orig.npc) || [];
    if ((s.orig && s.orig.why) !== 'npc' || !npc.length || (s.teach || []).length || (s.learn || []).length || (s.kt || []).length || (s.books || []).length) return null;
    const fams = new Map();
    let noFam = 0, missing = 0;
    for (const f of npc) {
      const n = D.npcs[f];
      if (!n) { missing++; continue; }
      if (!n.fam || !n.fam.n) { noFam++; continue; }
      fams.set(n.fam.n, (fams.get(n.fam.n) || 0) + 1);
    }
    const rows = [...fams.entries()].map(([name, held]) => {
      const members = (D.fams && D.fams[name]) || [];
      const canJoin = members.filter((f) => D.npcs[f] && D.npcs[f].teach).length;
      const attempt = members.filter((f) => D.npcs[f] && D.npcs[f].teachFn).length;
      return { name, held, members: members.length, canJoin, attempt };
    }).sort((a, b) => b.held - a.held);
    return { npc: npc.length, noFam, missing, rows, questBonus: !!s.questBonus, closed: !missing && !s.questBonus && rows.every((r) => r.canJoin === 0) };
  };
  const npcOnlyNote = (s) => {
    const F = npcOnlyFacts(s);
    if (!F) return '';
    const famTxt = F.rows.map((r) => r.name + '（' + r.held + ' 人持有，门派 ' + r.members + ' 人' + (r.canJoin ? '，有 ' + r.canJoin + ' 人可收徒' : r.attempt ? '，有 ' + r.attempt + ' 人写了 attempt_apprentice 但都表示不收' : '，没有可收徒的 NPC') + '）').join('；');
    if (F.closed) return '<div class="note"><b>本版没有玩家入口</b>：这门只在 ' + F.npc + ' 个 NPC 的 <code>set_skill</code> 里出现。' +
      (famTxt ? '持有者所属门派：' + famTxt + '。' : '') +
      (F.noFam ? '另有 ' + F.noFam + ' 个持有者不属于任何门派。' : '') +
      (F.rows.length ? '这些门派在本版源码里没有能真正收徒的 NPC，玩家无法拜入，也就没有同门请教的前提；' : '这些持有者不属于任何门派，源码里也没有 <code>recognize_apprentice</code> 放行记录，玩家没有请教入口；') +
      '也没有秘籍或任务后教学记录。这是静态核对，动态创建和未公开入口仍需实测，不能据此写成「游戏里绝对不存在」。</div>';
    return '<div class="note">这门只在 NPC 身上出现' + (famTxt ? '：' + famTxt : '') + (F.noFam ? '；另有 ' + F.noFam + ' 个持有者无门派' : '') + '。未解析到教学、秘籍或请教放行' + (F.questBonus ? '；另有师门任务约 0.01% 的随机传功（见上），不是稳定入口' : '，是否有玩家入口还需实测') + '。</div>';
  };
  // 少数没有教学/秘籍、但源码里确实有玩家入口的技能：把研究命令、门槛和封顶写清楚。
  // 只写逐条核对过的文件，不把推测写成获取方式。
  const specialSkillSource = (id) => {
    if (id === 'yijin-duangu') return '<div class="note"><b>怎么学（源码核对）</b>：带着' + itemLink('/d/tulong/obj/zhenjing') + '（或它的另一个副本），用 <code>research yijin-duangu from 九阴真经</code> 研读。要求实战经验 50 万、基本内功 100 级、悟性 26、识字；无性角色 50 级封顶，心狠手辣 169、阴险狡诈 139、狡黠多变 199 封顶。</div>';
    if (id === 'shexing-lifan') return '<div class="note"><b>怎么学（源码核对）</b>：带着' + itemLink('/d/tulong/obj/zhenjing') + '（或它的另一个副本），用 <code>research huanyinbu from 九阴真经</code> 研读（技能 id 是 <code>shexing-lifan</code>，命令里写 <code>huanyinbu</code>）。要求实战经验 50 万；上限 199 级。</div>';
    if (id === 'craft-cognize') return '<div class="note"><b>怎么学（源码核对）</b>：读' + itemLink('/d/tulong/obj/yishu') + '（武穆遗书）可以提升兵法修养；要求识字 200 级，上限 199 级。每次研读消耗精和气。</div>';
    if (id === 'fly') return '<div class="note"><b>怎么学（源码核对）</b>：找' + npcLink('/clone/npc/learn_fly') + '，先交二十两白银（<code>give</code> 银子），他会记下可请教的次数；再用 <code>learn 云游仙人 fly</code> 学御剑术。他的 <code>recognize_apprentice</code> 只检查交钱标记，不限制技能。</div>';
    if (id === 'chinese-anthem') return '<div class="note"><b>触发条件（源码核对）</b>：系统从在线的非巫师玩家中随机选一个还没学会、且当前不忙的人，播放义勇军进行曲剧情后直接赋到 200 级。这是系统随机奇遇，不能主动领取。</div>';
    if (id === 'huanyin-zhi') return '<div class="note"><b>触发条件（源码核对）</b>：系统从在线玩家里随机选人，要求处于 <code>opinion/ultra</code> 状态、有门派、还没学过幻阴指、不是巫师、没触发过 <code>story/huanyin</code>；随后播放幻阴指法剧情并传功。系统随机选人，不能主动领取。</div>';
    if (id === 'ningxue-shenzhao') return '<div class="note"><b>触发条件（源码核对）</b>：系统从在线玩家里随机选人，要求处于 <code>opinion/ultra</code> 状态、有门派、身法大于 45、神（正派立场）大于 0、还没学过凝血神爪、没触发过 <code>story/shenzhao</code>；随后播放剧情并传功。</div>';
    if (id === 'sanfen-jianshu') return '<div class="note"><b>触发条件（源码核对）</b>：系统从在线玩家里随机选人，要求处于 <code>opinion/ultra</code> 状态、有门派、实战经验至少 250 万、基本剑法大于 100 级、还没学过三分剑术、没触发过 <code>story/sanfenjian</code>；随后播放霍青桐剧情并传功。</div>';
    if (id === 'zijinbagua-dao') return '<div class="note"><b>触发条件（源码核对）</b>：系统从在线玩家里随机选人，要求处于 <code>opinion/ultra</code> 状态、有门派且不是关外胡家、出生家族也不是关外胡家、神（邪派立场）小于 0、基本刀法大于 120 级、基本剑法大于 100 级、还没学过紫金八卦刀、没触发过 <code>story/baguadao</code>；随后播放剧情并传功。</div>';
    if (id === 'feed-power') return '<div class="note"><b>怎么学（源码核对）</b>：去赌场二楼的' + roomLink('/d/city/wproom') + '（东西南北四间都是拱猪房）打拱猪；一局里有人成猪时，同座没成猪的玩家会提升养猪大法（源码 <code>improve_skill("feed-power", 10000×猪数)</code>）。<code>feed</code> 指令是 500 级后把发呆玩家送进猪圈的玩法。</div>';
    if (id === 'sword-cognize') return '<div class="note"><b>怎么学（源码核对）</b>：装备剑后用 <code>derive &lt;点数&gt; 剑道修养</code> 参悟；也可以向' + npcLink('/kungfu/class/huashan/feng-buping') + '请教剑道（要华山剑宗同门、20 万经验、已有 10 级、未到 200 级，耗 100 潜能）。</div>';
    if (id === 'shedao-neigong') return '<div class="note"><b>来源说明（源码核对）</b>：蛇岛内功是神龙心法的配套内功，两个文件在 <code>valid_force()</code> 里互相接受；源码没有单独教学、秘籍或 NPC 持有记录，未发现独立学习入口，随神龙教内功体系使用。</div>';
    if (id === 'xinfa') return '<div class="note"><b>来源说明（源码核对）</b>：<code>xinfa</code> 是内功的激发槽位（<code>enable xinfa</code>），不是独立的可学武功；九阴神功、葵花魔功的 exert 会检查这个槽位。源码没有教学或秘籍。</div>';
    if (id === 'magic') return '<div class="note"><b>来源说明（源码核对）</b>：基本法术只有' + npcLink('/d/item/npc/zhang') + '持有；没有教学、秘籍或 <code>recognize_apprentice</code> 放行记录，属系统 NPC 技能，未发现玩家学习入口。</div>';
    if (id === 'axe') return '<div class="note"><b>来源说明（源码核对）</b>：基本斧法是自创武功时的基础类型（<code>create.c</code>／<code>invent.c</code> 把 <code>axe</code> 映射成「斧法」）；源码没有单独教学或秘籍。</div>';
    if (id === 'liangyi-jian') return '<div class="note"><b>来源说明（源码核对）</b>：持有者是武当派的' + npcLink('/d/emei/npc/xiaosong') + '（不收徒）和几位无门派的赵敏；武当在本版有收徒入口，但源码没有 NPC 教学、<code>recognize_apprentice</code> 放行或秘籍记录。同门能否直接向他请教，取决于 <code>cmds/skill/learn.c</code> 的同门判断，静态资料不能给出确定结论。</div>';
    return '';
  };
  function skillOrigHtml(id, s) {
    const o = s.orig;
    const src = (D.skillsSrc && D.skillsSrc[id]) || [];
    if (!o) return '<div class="note">尚未解析到师父或秘籍记录。' + (src.length ? '<br>以下文件中有相关技能引用，是否作用于玩家还需核对：' + src.map((x) => origRef(x)).join('、') : '其他获取方式仍待核对。') + '</div>';
    const [, txt] = SK_WHY[o.why] || ['', ''];
    let body = '<div class="note"><b>' + esc((SK_WHY[o.why] || [''])[0]) + '</b>：' + esc(txt) + '</div>';
    if (o.from && o.from.length) body += '<table class="orig">' + o.from.map((x) => '<tr><td>' + origRef(x.r) + (x.t ? ' <span class="muted">「' + esc(x.t) + '」</span>' : '') + '</td></tr>').join('') + '</table>';
    if (o.main && D.skills[o.main]) body += '<p>属于主武功「' + skLink(o.main) + '」的招式：主武功的招式表里包含这一招，学会主武功后不必再单独学（learn.c 会拦下单独请教）。</p>';
    if (o.par && o.par.length) body += '<p>相关武功引用：' + o.par.map((x) => skLink(x)).join('、') + '</p>';
    if (o.npc && o.npc.length) {
      // 同名 NPC 在两个地方各有一份时，只写名字会像重复条目；带上所在地区分开来
      const nameN = {};
      for (const x of o.npc) { const nm = (D.npcs[x] || {}).name || x; nameN[nm] = (nameN[nm] || 0) + 1; }
      const seenNpc = new Set();
      const list = o.npc.filter((x) => {
        const n = D.npcs[x] || {}, at = n.at && n.at[0];
        const key = (n.name || x) + '|' + (at || '');
        if (seenNpc.has(key)) return false;
        seenNpc.add(key); return true;
      }).map((x) => {
        const n = D.npcs[x] || {}, at = n.at && n.at[0];
        return npcLink(x) + (at && nameN[n.name || x] > 1 ? ' <span class="muted">' + esc(roomName(at)) + '</span>' : '');
      });
      body += '<p class="muted">会这门功夫的 NPC：' + list.join('、') + '</p>';
    }
    return body;
  }
  function skillGates(s) {
    const st = s.st;
    if (!st || !(st.learn || st.prac || st.cost)) return '';
    const C = { qi: '气血', jing: '精', neili: '内力', jingli: '精力' };
    return kv([['学的门槛', st.learn ? esc(st.learn.join('；')) : '<span class="muted">资料里没写</span>'],
      ['练的门槛', st.prac ? esc(st.prac.join('；')) : ''],
      ['练一次花', st.cost ? esc(Object.entries(st.cost).map(([k, v]) => (C[k] || k) + ' ' + v).join('、')) : ''],
      ['特效', st.hit ? '命中时有额外效果（源码 hit_ob）' : '']]) +
      '<p class="muted">门槛从源码 valid_learn / practice_skill 读出来；「（有效）」指激发后的有效等级，不带的指这门本身的等级。</p>';
  }
  function skillMoves(s) {
    const a = (s.st && s.st.act) || [];
    if (!a.length) return s.type === 'martial' ? '<p class="muted">源码里没有静态 action 招式表（不是解析失败）：这一门可能是内功／轻功这类被动技能，可能招式由 <code>query_action()</code> 动态决定，也可能是只写了绝招、普通出招没有单独文案的暗器功夫。百科不臆造招式名和数值。</p>' : '';
    const cols = ['damage', 'force', 'attack', 'dodge', 'parry'].filter((k) => a.some((x) => x[k] != null));
    const H = { damage: 'damage（%）', force: 'force（%）', attack: '命中（attack）', dodge: '躲闪（dodge）', parry: '招架（parry）' };
    const best = {};
    for (const k of cols) best[k] = Math.max(...a.map((x) => x[k]).filter((n) => typeof n === 'number'));
    const hasSay = a.some((x) => x.a);
    return '<div class="tw"><table class="moves"><thead><tr><th class="n">lvl 字段</th><th>招式</th>' + (hasSay ? '<th>出招时打出来的话</th>' : '') + cols.map((k) => '<th class="n">' + H[k] + '</th>').join('') + '<th>伤害类型</th></tr></thead><tbody>' +
      a.map((x) => '<tr><td class="n">' + (x.lvl == null ? '—' : x.lvl) + '</td><td>' + esc(x.n || '—') + '</td>' +
        (hasSay ? '<td class="mv">' + (x.a ? esc(String(x.a).replace(/\\n/g, ' ')) : '<span class="muted">没写</span>') + '</td>' : '') +
        cols.map((k) => '<td class="n' + (x[k] === best[k] && best[k] ? ' hi' : '') + '">' + (x[k] == null ? '—' : x[k] + (k === 'damage' || k === 'force' ? '%' : '')) + '</td>').join('') + '<td>' + esc(x.t || '') + '</td></tr>').join('') +
      '</tbody></table></div><p class="muted">lvl 是静态 action 表里的阈值字段；实际可选条件与择招概率由各自的 query_action() 决定，部分实现需要严格超过该值，不能统一当成实际解锁等级。普通命中中 damage／force 是比例加成，不是最终伤害点数；其他列保留各自的原始动作字段含义。战斗机制见<a href="#/fight">打斗规则</a>。' + (hasSay ? '「出招时打出来的话」是游戏里原样的文字，<code>$N</code>/<code>$n</code>/<code>$w</code>/<code>$l</code> 已经换成了「你 / 对手 / 兵器 / 要害」。' : '') + '</p>';
  }
  function pfmTable(s) {
    return '<table class="pfm">' + s.pfm.filter((p) => p.name).map((p) => {
      const bits = [];
      if (p.req && p.req.length) bits.push('要：' + esc(p.req.join('；')));
      const cost = [];
      if (p.neili) cost.push('耗内力 ' + p.neili);
      if (p.busy) cost.push('自己忙乱 ' + p.busy + ' 回合');
      if (p.tbusy) cost.push('对方忙乱 <code>' + esc(p.tbusy) + '</code>');
      if (cost.length) bits.push(cost.join(' · '));
      if (p.hit) bits.push('命中判定 <code>' + esc(p.hit) + '</code>');
      if (p.dmg) bits.push('伤害 <code>' + esc(p.dmg) + '</code>');
      if (p.once) bits.push('<span class="muted">' + esc(p.once) + '</span>');
      if (p.need) bits.push('<span class="muted">玩家要先学会这招（师父传授或奇遇）才能用</span>');
      return '<tr><td><b>' + esc(p.name) + '</b><br><code>' + esc(pfmCmd(s, p)) + '</code></td><td>' + (bits.join('<br>') || '<span class="muted">资料里没写</span>') + '</td></tr>';
    }).join('') + '</table><p class="muted">ap/dp 是双方相关武功的有效等级，公式原样照抄源码；更多解释见<a href="#/rules">规则</a>页。</p>';
  }

  // ---------- NPC 强弱：游戏里 look 给的评价 ----------
  function toughOf(exp) {
    const T = D.tough;
    if (!T) return '';
    if (exp < 500) return T.desc[0];
    for (let i = 0; i < T.desc.length - 1; i++) if (exp >= T.exp[i] && exp < T.exp[i + 1]) return T.desc[i + 1];
    return T.desc[T.desc.length - 1];
  }
  const toughIdx = (exp) => { const T = D.tough; if (!T) return 0; const d = toughOf(exp); return T.desc.indexOf(d); };
  function npcPower(n) {
    if (!D.tough || !n.exp) return '';
    const top = Object.entries(n.sk || {}).filter(([k]) => D.skills[k] && D.skills[k].type === 'martial').sort((a, b) => b[1] - a[1]).slice(0, 3);
    const rank = Object.values(D.npcs).filter((x) => x.exp > n.exp).length + 1;
    return kv([['游戏里看他', '<b>' + esc(toughOf(n.exp)) + '</b>（look 他时显示的评价，第 ' + (toughIdx(n.exp) + 1) + ' / ' + D.tough.desc.length + ' 档' + (n.expRange ? '，按本次抓到的那次数值' : '') + '）'],
      ['经验排名', '全部 ' + Object.keys(D.npcs).length + ' 个 NPC 里第 ' + rank + ' · <a href="#/power?b=' + toughIdx(n.exp) + '">同档的人</a>' + (n.expRange ? '（按本次抓到的经验排）' : '')],
      ['最拿手', top.map(([k, v]) => skLink(k) + ' ' + v).join('、') + (top.some(([k]) => n.skRange && n.skRange[k]) ? '（按本次抓到的等级排，实际等级见下面的区间）' : '')]]);
  }
  function powerPage(b) {
    const T = D.tough;
    if (!T) return '<h2>强弱</h2><p class="muted">这版数据里没读到评价表。</p>';
    const all = Object.entries(D.npcs).filter(([, n]) => n.exp > 0);
    const buckets = T.desc.map(() => []);
    for (const e of all) buckets[toughIdx(e[1].exp)].push(e);
    let bi = b === '' || b == null ? -1 : +b;
    // 手写或旧链接里的档号可能越界；越界就退回完整分档表，别显示一张「（0 人）」的空表
    if (!(bi >= 0 && bi < T.desc.length)) bi = -1;
    const head = '<h2>NPC 强弱</h2><div class="muted">按游戏里 look 一个人时给的评价分档（cmds/std/look.c 的表，只看经验），一共 ' + T.desc.length + ' 档。经验区间是游戏代码里写死的，看人前心里有个数。带「–」的经验是源码里用 random() 生成的，每次刷新不同；分档和排序按本次抓到的数值。</div>';
    if (bi < 0) {
      return head + '<table><thead><tr><th class="n">档</th><th>评价</th><th class="n">经验从</th><th class="n">人数</th><th>代表人物</th></tr></thead><tbody>' +
        T.desc.map((d, i) => {
          const list = buckets[i].sort((x, y) => y[1].exp - x[1].exp);
          return '<tr><td class="n">' + (i + 1) + '</td><td><a href="#/power?b=' + i + '">' + esc(d) + '</a></td><td class="n">' + (i ? (T.exp[i - 1] || 0).toLocaleString() : '0') + '</td><td class="n">' + list.length + '</td><td>' +
            list.slice(0, 4).map(([f]) => npcLink(f)).join('、') + '</td></tr>';
        }).join('') + '</tbody></table>' +
        (() => {
          // 源码表里有笔误（某一档经验比下一档还大），游戏照着这张表判，于是有些档永远没人；把这个说清楚
          const bad = [];
          for (let i = 0; i + 1 < T.exp.length; i++) if (T.exp[i] > T.exp[i + 1]) bad.push(i);
          return '<p class="muted">人数为 0 的档不是没收录：游戏代码里的经验表有笔误' + (bad.length ? '（' + bad.map((i) => '第 ' + (i + 1) + ' 项写成 ' + T.exp[i].toLocaleString()).join('、') + '）' : '') +
            '，按顺序判的时候前面的档把后面的范围吞掉了。游戏里 look 出来就是这个结果，百科照实写。</p>';
        })();
    }
    const list = (buckets[bi] || []).sort((x, y) => y[1].exp - x[1].exp);
    return head + '<h3>' + esc(T.desc[bi] || '') + '（' + list.length + ' 人）</h3><table><thead><tr><th>人物</th><th>门派</th><th class="n">经验</th><th class="n">气血</th><th class="n">内力</th><th>在哪</th></tr></thead><tbody>' +
      list.slice(0, 200).map(([f, n]) => '<tr><td>' + npcLink(f) + '</td><td>' + (n.fam ? esc(n.fam.n) : '') + '</td><td class="n">' + expText(n) + '</td><td class="n">' + statText(n.qi, n.qiRange) + '</td><td class="n">' + statText(n.neili, n.neiliRange) + '</td><td>' + (whereHtml(f) || '<span class="muted">不固定</span>') + '</td></tr>').join('') +
      '</tbody></table>' + (list.length > 200 ? '<p class="muted">这张表只列经验最高的 200 位，另有 ' + (list.length - 200) + ' 位没列出。</p>' : '') +
      '<p><a class="btn" href="#/power">← 全部分档</a></p>';
  }

  // ---------- 装备：同部位对比 ----------
  const SLOT = { head: '头', neck: '颈', cloth: '衣服', armor: '护甲', surcoat: '披风', waist: '腰', wrists: '腕', shield: '盾', finger: '戒指', hands: '手', boots: '鞋', feet: '鞋', pants: '裤', leg: '腿', bandage: '绷带' };
  // ---------- 武功对比：同一类激发位置（剑法/掌法/内功…）的武功排一排 ----------
  function cmpStat(s) {
    const acts = (s.st && s.st.act) || [];
    const maxField = (key) => { const values = acts.map((a) => a[key]).filter((n) => typeof n === 'number'); return values.length ? Math.max(...values) : null; };
    return { dmg: maxField('damage'), force: maxField('force'), acts: acts.length, pfm: (s.pfm || []).length, lv: maxField('lvl') };
  }
  // 几乎每门功夫都能激发成「基本招架」，拿它当同类会把剑法和掌法混在一起，所以只比其它激发位置
  const CMP_SKIP = new Set(['parry']);
  const cmpBasis = (s) => (s.enable || []).filter((e) => !CMP_SKIP.has(e));
  function cmpCands(s) {
    const en = new Set(cmpBasis(s));
    if (!en.size) return [];
    return Object.entries(D.skills).filter(([, x]) => x.type === 'martial' && (x.st && (x.st.act || []).length) && cmpBasis(x).some((e) => en.has(e)));
  }
  function skillComparePage(id, type = '', filter = '') {
    if (!id) {
      const groups = new Map();
      for (const [k, s] of Object.entries(D.skills)) {
        if (s.type !== 'martial' || !s.st || !(s.st.act || []).length) continue;
        for (const type of cmpBasis(s)) {
          if (!groups.has(type)) groups.set(type, []);
          groups.get(type).push([k, s]);
        }
      }
      const cards = [...groups].sort(([a], [b]) => skName(a).localeCompare(skName(b), 'zh')).map(([type, entries]) => {
        // Start with a representative that primarily uses this attack type.
        entries.sort((a, b) => cmpBasis(a[1]).length - cmpBasis(b[1]).length || (b[1].teach || []).length - (a[1].teach || []).length || a[0].localeCompare(b[0]));
        return '<a class="c2" href="#/cmp/' + enc(entries[0][0]) + '?type=' + enc(type) + '"><b>' + esc(skName(type)) + '</b><span>' + entries.length + ' 门带招式表的武功</span></a>';
      }).join('');
      return '<h2>武功对比</h2><p class="muted">先选一种激发类型，再比较同类武功的招式数值。这里不按共同的「招架」混排，也不把源码数值当成实战强弱排名。</p><div class="cards2">' + cards + '</div>';
    }
    const s = D.skills[id];
    if (!s) return notFound();
    const selectedType = cmpBasis(s).includes(type) ? type : '';
    const all = cmpCands(s).filter(([, x]) => !selectedType || cmpBasis(x).includes(selectedType));
    if (!all.length) return '<h2>武功对比</h2><p class="muted">「' + esc(s.name) + '」没有可比的同类（当前未解析到同类招式表）。</p>';
    const hasTeaching = (x) => !!(x.teach || []).length, hasBooks = (x) => !!(x.books || []).length;
    const matches = (x, f) => f === 'teach' ? hasTeaching(x) : f === 'books' ? hasBooks(x) : f === 'unrecorded' ? !hasTeaching(x) && !hasBooks(x) : true;
    const current = ['teach', 'books', 'unrecorded'].includes(filter) ? filter : '';
    const base = '#/cmp/' + enc(id) + (selectedType ? '?type=' + enc(selectedType) : '');
    const options = [['', '全部'], ['teach', '教学记录'], ['books', '秘籍记录'], ['unrecorded', '无常规学习记录']];
    const filters = '<div class="chips">' + options.map(([f, label]) => '<a href="' + base + (f ? (selectedType ? '&' : '?') + 'f=' + f : '') + '" class="' + (current === f ? 'on' : '') + '"' + (current === f ? ' aria-current="true"' : '') + '>' + esc(label) + ' ' + all.filter(([, x]) => matches(x, f)).length + '</a>').join('') + '</div>';
    const cands = all.filter(([, x]) => matches(x, current));
    cands.sort((a, b) => compareRecordedNumbers(cmpStat(a[1]).dmg, cmpStat(b[1]).dmg, 'desc') || compareRecordedNumbers(cmpStat(a[1]).force, cmpStat(b[1]).force, 'desc'));
    const nameN = {};
    for (const [, x] of Object.entries(D.skills)) nameN[x.name] = (nameN[x.name] || 0) + 1;
    const rows = cands.map(([k, x]) => {
      const t = cmpStat(x);
      const me = k === id;
      const source = hasTeaching(x) || hasBooks(x) ? '教学 ' + (x.teach || []).length + '／秘籍 ' + (x.books || []).length : (x.learn || []).length ? '不拜师能请教 ' + x.learn.length + ' 位' : (SK_WHY[x.orig?.why] || ['获取方式待查'])[0];
      return '<tr data-skill="' + esc(k) + '"' + (me ? ' class="top"' : '') + '><td>' + (me ? '<b>' + esc(x.name) + '</b> <span class="muted">本门</span>' : skLink(k) + (nameN[x.name] > 1 ? ' <code>' + esc(k) + '</code>' : '')) + '</td>' +
        '<td class="n">' + (t.dmg == null ? '—' : t.dmg + '%') + '</td><td class="n">' + (t.force == null ? '—' : t.force + '%') + '</td><td class="n">' + t.acts + '</td>' +
        '<td class="n">' + t.pfm + '</td><td class="n">' + (t.lv == null ? '—' : t.lv) + '</td><td class="n">' + (x.know || 0) + '</td><td><a href="#/skill/' + enc(k) + '">' + esc(source) + '</a></td></tr>';
    }).join('');
    const en = (selectedType ? [selectedType] : cmpBasis(s)).map((e) => D.skills[e] ? skName(e) : e).join('、');
    return '<h2>武功对比：' + esc(s.name) + '</h2>' +
      '<div class="muted">同类（可激发为 <b>' + esc(en || '—') + '</b>）共 ' + all.length + ' 门，当前筛出 ' + cands.length + ' 门。按静态 damage 字段上限排列，不是实战伤害或最强武功排名。</div>' + filters +
      '<p class="muted">普通命中路径中，<code>damage += action["damage"] × damage ÷ 100</code>，<code>force</code> 同样按百分比作用于力量附加项；所以表里的 100% 不是固定 100 点伤害。基数、随机值、内功、装备及后续结算都会影响结果，perform 还可能独立计算。</p>' +
      '<div class="tw" tabindex="0" role="region" aria-labelledby="skill-compare-caption"><table id="skill-compare" class="slot"><caption id="skill-compare-caption" class="visually-hidden">武功对比：' + esc(s.name) + '</caption><thead><tr><th scope="col">武功</th><th scope="col" class="n" data-field="damage">damage 上限</th><th scope="col" class="n" data-field="force">force 上限</th><th scope="col" class="n">静态招式</th><th scope="col" class="n">绝招记录</th><th scope="col" class="n">最高 lvl 字段</th><th scope="col" class="n">NPC 记录</th><th scope="col">学习记录／线索</th></tr></thead><tbody>' + rows + '</tbody></table></div>' +
      (!cands.length ? '<p class="muted">当前筛选未找到匹配记录，可切回全部继续核对。</p>' : '') +
      '<p class="muted">「—」表示没有解析到该静态字段，不能当成总伤害为 0；明确的 0% 和负值会保留。教学、秘籍和其他线索都还需核对门槛、对象与入口。比例说明依据 <code>adm/daemons/combatd.c</code> 的普通命中路径；<a href="#/skills">全部武功</a> · <a href="#/pfm">绝招</a>。</p>';
  }

  function compareRecordedNumbers(a, b, direction) {
    if (a == null) return b == null ? 0 : 1;
    if (b == null) return -1;
    return (direction === 'asc' ? 1 : -1) * (a - b);
  }
  function slotPage(slot, sort = 'main', direction = 'desc') {
    const isW = slot && slot.startsWith('w:');
    const key = isW ? slot.slice(2) : slot === 'feet' ? 'boots' : slot;
    const canonical = isW ? 'w:' + key : key;
    const all = Object.entries(D.items).filter(([, i]) => isW ? (i.skt === key && i.dmg && (i.dmg[0] || i.dmg[1])) : (i.arm != null && (i.at === key || (key === 'boots' && i.at === 'feet'))));
    const slots = {};
    for (const i of Object.values(D.items)) { if (i.at && i.arm != null) { const k = i.at === 'feet' ? 'boots' : i.at; slots[k] = (slots[k] || 0) + 1; } }
    const wts = {};
    for (const i of Object.values(D.items)) if (i.skt && i.dmg && (i.dmg[0] || i.dmg[1])) wts[i.skt] = (wts[i.skt] || 0) + 1;
    const nav = '<div class="chips">' + Object.entries(slots).sort((a, b) => b[1] - a[1]).map(([k, n]) => '<a class="' + (!isW && k === key ? 'on' : '') + '" href="#/slot/' + k + '"' + (!isW && k === key ? ' aria-current="true"' : '') + '>' + esc(SLOT[k] || k) + ' ' + n + '</a>').join('') + '</div>' +
      '<div class="chips">' + Object.entries(wts).sort((a, b) => b[1] - a[1]).map(([k, n]) => '<a class="' + (isW && k === key ? 'on' : '') + '" href="#/slot/w:' + k + '"' + (isW && k === key ? ' aria-current="true"' : '') + '>' + esc(D.skills[k] ? skName(k) : PROP[k] || k) + ' ' + n + '</a>').join('') + '</div>';
    const head = '<h2>装备对比</h2><div class="muted">同部位防具按 armor_prop、同类兵器按 weapon_prop 比较。点击表头排序；首行只是当前排序第一，不是实战推荐。value 是源码价值字段，不一定是成交价。</div>' + nav;
    if (!slot) return head + '<p class="muted">先选一个部位或兵器类别。</p>';
    if (!all.length) return head + '<p class="muted">这个部位没有解析到装备。源码里可能没有这个字段，或这一类的物品还没进物品库。</p>';
    const properties = (i) => (isW ? i.wp : i.ap) || {};
    const props = new Set();
    for (const [, i] of all) for (const [k, v] of Object.entries(properties(i))) if (typeof v === 'number' && v && k !== 'armor' && k !== 'damage') props.add(k);
    const pc = [...props];
    const fields = new Set(['main', 'weight', 'value', ...pc.map((k) => 'p:' + k)]);
    if (!fields.has(sort)) sort = 'main';
    direction = direction === 'asc' ? 'asc' : 'desc';
    const value = (i, field) => {
      if (field === 'main') return isW ? Math.max(i.dmg[0] || 0, i.dmg[1] || 0) : i.arm;
      if (field === 'weight') return i.w ?? 0;
      if (field === 'value') return i.value ?? 0;
      const v = properties(i)[field.slice(2)];
      return typeof v === 'number' ? v : null;
    };
    all.sort((a, b) => value(b[1], 'main') - value(a[1], 'main') || (a[1].w || 0) - (b[1].w || 0));
    all.sort((a, b) => compareRecordedNumbers(value(a[1], sort), value(b[1], sort), direction));
    const from = (i) => sourceBrief(i) || '来源待查';
    const header = (label, field) => '<th scope="col" class="n" data-type="number"' + (sort === field ? ' aria-sort="' + (direction === 'asc' ? 'ascending' : 'descending') + '"' : '') + '><button type="button" class="equipment-sort" data-equipment-sort="' + esc(field) + '" aria-description="可排序" commandfor="equipment-compare" command="--sort">' + esc(label) + '<span class="sort-arrow" aria-hidden="true"></span></button></th>';
    const cell = (v, signed = false) => '<td class="n"' + (v == null ? '' : ' data-value="' + v + '"') + '>' + (v == null ? '—' : (signed && v > 0 ? '+' : '') + v) + '</td>';
    const caption = '装备对比：' + (isW ? skName(key) : SLOT[key] || key);
    return head + '<p class="muted">全部已解析的额外数值均列出；「—」表示该项没有这个字段，排序时置后。0 与空缺分开显示，条件和动态效果需继续核对。</p><p class="visually-hidden" id="equipment-sort-status" role="status"></p>' +
      '<div class="tw" tabindex="0" role="region" aria-labelledby="equipment-caption"><table id="equipment-compare" class="slot" data-slot="' + esc(canonical) + '"><caption id="equipment-caption" class="visually-hidden">' + esc(caption) + '</caption><thead><tr><th scope="col">名字</th>' + header(isW ? '伤害' : '防御', 'main') + pc.map((k) => header(D.skills[k] ? skName(k) : PROP[k] || k, 'p:' + k)).join('') + header('重量', 'weight') + header('价值', 'value') + '<th scope="col">从哪来</th></tr></thead><tbody>' +
      all.map(([f, i], idx) => '<tr data-item="' + esc(f) + '"' + (idx === 0 ? ' class="top"' : '') + '><td>' + itemLink(f) + '</td>' + cell(value(i, 'main')) + pc.map((k) => cell(value(i, 'p:' + k), true)).join('') + cell(value(i, 'weight')) + cell(value(i, 'value')) + '<td>' + esc(from(i)) + '</td></tr>').join('') + '</tbody></table></div>';
  }
  function bindEquipmentSort() {
    const table = document.getElementById('equipment-compare');
    if (!table) return;
    const sortBy = (button) => {
      const th = button.closest('th'), field = button.dataset.equipmentSort;
      const direction = th.getAttribute('aria-sort') === 'ascending' ? 'desc' : 'asc';
      const index = th.cellIndex, body = table.tBodies[0];
      const rows = [...body.rows].map((row) => ({row, value: row.cells[index].hasAttribute('data-value') ? Number(row.cells[index].dataset.value) : null}));
      rows.sort((a, b) => compareRecordedNumbers(a.value, b.value, direction));
      for (const h of table.tHead.rows[0].cells) h.removeAttribute('aria-sort');
      th.setAttribute('aria-sort', direction === 'asc' ? 'ascending' : 'descending');
      for (const {row} of rows) { row.classList.remove('top'); if (typeof body.moveBefore === 'function') body.moveBefore(row, null); else body.appendChild(row); }
      if (rows.length) rows[0].row.classList.add('top');
      history.replaceState(history.state, '', '#/slot/' + enc(table.dataset.slot) + '?s=' + enc(field) + '&d=' + direction);
      document.getElementById('equipment-sort-status').textContent = button.textContent.trim() + (direction === 'asc' ? '升序' : '降序') + '，共 ' + rows.length + ' 项；空缺字段置后。';
    };
    table.addEventListener('command', (e) => { if (e.command === '--sort' && e.source && table.contains(e.source)) sortBy(e.source); });
    if (!('commandForElement' in HTMLButtonElement.prototype)) for (const button of table.tHead.querySelectorAll('button[data-equipment-sort]')) button.addEventListener('click', () => sortBy(button));
  }

  // ---------- 实测记录：把“静态推导”和“真的进游戏看过”分开 ----------
  // 实测各类别在核什么，写清楚读者才知道「25/25 房间」是什么意思
  const VERIFY_WHY = {
    '房间': 'goto 进去，看房间名、描述、出口和房间里该有的人对不对得上',
    '人物': 'goto 到人物所在的房间，看那个 NPC 是不是真的站在那里',
    '问话': 'ask <人物> about <话题>，看回答是不是源码里写的原文',
    '门派入门': '走到收徒师父屋里敲 apprentice，看师父有没有回话、点出的第一条门槛是什么',
    '飞行': '从室外起飞到指定落脚点，看飞行落地的提示与目标房间',
    '路线': '从最近的飞行点按百科给的每一步走过去，看最后到没到地方',
    '路线门槛': '按百科给的路线走，看第几步被谁拦下、拦人的话对不对得上',
    '拜师条件': '静态解析 recruit/seek_apprentice 的判定，再和页面上的门槛对着核',
    '物品来源': '按页面写的来源去找，看东西到底在不在这儿',
    '商店有货': '走到商人屋里敲 list，看货架上是不是真有这一件、标价多少'
  };

  const VERIFY_LABEL = { pass: '实测通过', partial: '部分核对', fail: '结果不符', skip: '没跑起来' };
  function verifyHistory(x) {
    if (!x.history || !x.history.length) return '';
    return '<details class="verify-history"><summary>' + x.history.length + ' 次旧记录（不计入当前结果）</summary><ol>' +
      x.history.map((h) => '<li>' + esc(h.made || '日期未记录') + ' · ' + esc(VERIFY_LABEL[h.status] || h.status) +
        '<br><code>' + esc(h.command || '') + '</code> · ' + esc(h.source || '') +
        (h.context ? '<p>' + esc(evText(h.context)) + '</p>' : '') + '<p>' + esc(evText(h.evidence || '')) + '</p></li>').join('') + '</ol></details>';
  }
  function verifyPage(filter, kindF) {
    const V = D.verify;
    if (!V) return '<h2>实测记录</h2><p class="muted">这版数据还没有实测记录。</p>';
    if (!Object.hasOwn(VERIFY_LABEL, filter)) filter = '';
    const scoped = V.items.filter((x) => !kindF || x.kind === kindF);
    const rows = scoped.filter((x) => !filter || x.status === filter);
    const skipped = (V.skipped || []).filter((x) => !kindF || x.kind === kindF);
    const shownSkipped = !filter || filter === 'skip' ? skipped : [];
    const groups = {};
    for (const x of V.items) (groups[x.kind] = groups[x.kind] || []).push(x);
    const order = ['房间', '人物', '问话', '商店有货', '门派入门', '飞行', '路线', '路线门槛', '拜师条件', '物品来源'];
    const kinds = order.filter((k) => groups[k]).concat(Object.keys(groups).filter((k) => order.indexOf(k) < 0));
    const link = (status) => '#/verify' + (status || kindF ? '?' : '') + (status ? 'f=' + status : '') + (kindF ? (status ? '&' : '') + 'k=' + enc(kindF) : '');
    return '<h2>实测记录</h2><div class="muted">' + esc(V.method) + '</div>' +
      '<div class="stats">' + ['pass', 'partial', 'fail', 'skip'].map((status) =>
        '<a href="' + link(status) + '"' + (filter === status ? ' aria-current="true"' : '') + '><b>' +
        (status === 'skip' ? skipped.length : scoped.filter((x) => x.status === status).length) + '</b><span>' + VERIFY_LABEL[status] + '</span></a>').join('') +
      '<a href="' + link('') + '"><b>' + scoped.length + '</b><span>计入结果的记录</span></a>' +
      '</div>' +
      '<div class="chips">' + kinds.map((k) => '<a class="tag' + (k === kindF ? ' on' : '') + '" href="#/verify?k=' + enc(k) + (filter ? '&f=' + enc(filter) : '') + '"' + (k === kindF ? ' aria-current="true"' : '') + '>' +
        esc(k) + ' ' + groups[k].filter((x) => x.status === 'pass').length + '/' + groups[k].length + '</a>').join(' ') +
        (kindF ? ' <a class="tag" href="#/verify' + (filter ? '?f=' + enc(filter) : '') + '">看全部</a>' : '') + '</div>' +
      section('这些类别在核什么', '<table class="verify"><thead><tr><th>类别</th><th>核的是什么</th><th>通过 / 总</th></tr></thead><tbody>' + kinds.map((k) => '<tr><td><b>' + esc(k) + '</b></td><td>' + esc(VERIFY_WHY[k] || '按页面写的去核对') + '</td><td class="n">' + groups[k].filter((x) => x.status === 'pass').length + ' / ' + groups[k].length + '</td></tr>').join('') + '</tbody></table>') +
      ((V.diffs || []).length ? section('与资料不一致（实测到的和百科写的不一样，值得改）', '<table class="verify"><thead><tr><th>类别</th><th>目标</th><th>资料里写的</th><th>实际看到</th></tr></thead><tbody>' +
        V.diffs.map((d) => '<tr><td>' + esc(d.kind) + '</td><td><b>' + esc(d.target) + '</b></td><td>' + esc(d.wiki) + '</td><td>' + esc(d.real) + '</td></tr>').join('') + '</tbody></table>') : '') +
      '<table class="verify" id="verify-records"><caption class="visually-hidden">当前实测记录与证据</caption><thead><tr><th>类别</th><th>目标</th><th>当前结果</th><th>命令/核对方式</th><th>证据</th></tr></thead><tbody>' +
      rows.map((x) => '<tr data-id="' + esc(x.id) + '" data-status="' + esc(x.status) + '"><td>' + esc(x.kind) + '</td><td><b>' + esc(x.target) + '</b></td><td><span class="conf ' + (x.status === 'pass' ? 'ok' : x.status === 'fail' ? 'low' : 'mid') + '">' + esc(VERIFY_LABEL[x.status] || x.status) + '</span></td><td><code>' + esc(x.command) + '</code><br><span class="muted">' + esc(x.source) + '</span>' +
        (x.made ? '<br><time datetime="' + esc(x.made) + '">' + esc(x.made) + '</time>' : '') + '</td><td class="ev">' + esc(evText(x.evidence)) +
        (x.context ? '<p>' + esc(evText(x.context)) + '</p>' : '') + verifyHistory(x) + '</td></tr>').join('') +
      '</tbody></table>' +
      (!rows.length && !shownSkipped.length ? '<p class="muted">当前筛选没有记录。</p>' : '') +
      (shownSkipped.length ? section('这次没跑起来（不计入通过率）', '<table class="verify" id="verify-skipped"><thead><tr><th>类别</th><th>目标</th><th>为什么</th></tr></thead><tbody>' +
        shownSkipped.map((x) => '<tr><td>' + esc(x.kind) + '</td><td>' + esc(x.target) + '</td><td class="ev">' + esc(evText(x.why)) + verifyHistory(x) + '</td></tr>').join('') + '</tbody></table>') : '') +
      '<p class="muted">当前结果按每条最新记录统计，旧记录仅供追溯，不重复计数。“实测通过”只表示该条所述观察通过，不保证所有拜师门槛或获取条件都已遍历；“部分核对”表示静态核对或仅观察到部分门槛；“结果不符”与“没跑起来”分开列出。复跑：<code>node tools/wiki-verify.mjs</code>。</p>';
  }


  // ---------- 规则（rules.json，源码读出来的公式） ----------
  function rulesPage() {
    const R = D.rules;
    if (!R || !R.sections) return '<h2>规则</h2><p class="muted">这版数据里还没有规则页。</p>';
    const CONF = { '源码直读': 'ok', '推导': 'mid', '不全': 'low' };
    return '<h2>规则与公式</h2><div class="muted">战斗、成长、属性、内力、死亡这些「游戏里看不到但一直在算」的规则，从源码里读出来的。每条后面写了出处（文件:行号）和可信度：<b>源码直读</b>＝照抄代码；<b>推导</b>＝从几处代码拼出来；<b>不全</b>＝只看到一部分。</div>' +
      R.sections.map((sec) => '<h3 id="r-' + esc(sec.id) + '">' + esc(sec.title) + '</h3>' + sec.items.map((it) =>
        '<div class="rule"><div class="rh"><b>' + esc(it.t) + '</b><span class="conf ' + (CONF[it.conf] || 'mid') + '">' + esc(it.conf || '推导') + '</span></div>' +
        '<div class="rt">' + esc(it.text).replace(/`([^`]+)`/g, '<code>$1</code>').replace(/\n/g, '<br>') + '</div>' +
        ((it.src || []).length ? '<div class="rs">出处：' + it.src.map((x) => '<code>' + esc(x) + '</code>').join(' ') + '</div>' : '') + '</div>').join('')).join('');
  }

  // ---------- 装备 ----------
  function gearPage(f, page) {
    const W = [], A = [];
    for (const [k, i] of Object.entries(D.items)) {
      if (i.skt && (i.dmg[0] || i.dmg[1])) W.push({ k, i, v: Math.max(i.dmg[0] || 0, i.dmg[1] || 0) });
      if (i.arm) A.push({ k, i, v: i.arm });
    }
    const kinds = [['', '全部'], ['dmg', '伤害最高'], ['arm', '防御最高'], ['light', '最轻'], ['cheap', '最便宜']];
    let es;
    if (f === 'arm') es = A.map((e) => Object.assign({ t: '防具' }, e));
    else if (f === 'dmg') es = W.map((e) => Object.assign({ t: '兵器' }, e));
    else if (f === 'light') es = W.concat(A).map((e) => Object.assign({ t: e.i.skt ? '兵器' : '防具' }, e));
    else if (f === 'cheap') es = W.concat(A).map((e) => Object.assign({ t: e.i.skt ? '兵器' : '防具' }, e));
    else es = W.map((e) => Object.assign({ t: '兵器' }, e)).concat(A.map((e) => Object.assign({ t: '防具' }, e)));
    if (f === 'light') es.sort((a, b) => (a.i.w ?? 99999) - (b.i.w ?? 99999) || b.v - a.v);
    else if (f === 'cheap') es.sort((a, b) => (a.i.value || 0) - (b.i.value || 0) || b.v - a.v);
    else es.sort((a, b) => b.v - a.v || (a.i.w || 0) - (b.i.w || 0));
    const bestW = W.slice().sort((a, b) => b.v - a.v)[0], bestA = A.slice().sort((a, b) => b.v - a.v)[0];
    const zeroArm = Object.values(D.items).filter((i) => i.arm != null && !i.arm && i.at).length;
    return chips(kinds, f, '#/gear') +
      '<div class="muted">' + W.length + ' 件兵器、' + A.length + ' 件有防御值的防具' + (zeroArm ? '（另有 ' + zeroArm + ' 件防御为 0 的装备，只在<a href="#/slot">按部位对比</a>里列出）' : '') + '。伤害最高的兵器：' + (bestW ? itemLink(bestW.k) + '（' + bestW.v + '）' : '—') +
      '；防御最高的防具：' + (bestA ? itemLink(bestA.k) + '（' + bestA.v + '）' : '—') + '。<a href="#/slot/cloth">按部位对比 →</a></div>' +
      listPage(es, '#/gear' + (f ? '?f=' + f : ''), page, (e) => {
        const i = e.i;
        const from = sourceBrief(i) || '没写来源';
        return row('#/item/' + enc(e.k), i.name, e.t + ' ' + e.v + (i.skt ? ' · ' + skName(i.skt) : ''),
          '重 ' + (i.w || 0) + ' · 值 ' + (i.value || 0) + ' · ' + from);
      });
  }

  // ---------- 补给地图 ----------
  function shopsPage(f, page) {
    const all = Object.entries(D.npcs).filter(([, n]) => n.sell && n.sell.length);
    const byReg = {}, nowhere = [];
    for (const [k, n] of all) {
      if (!n.at[0]) { nowhere.push([k, n]); continue; }
      const rg = regionOf(n.at[0]);
      (byReg[rg] = byReg[rg] || []).push([k, n]);
    }
    const keys = Object.keys(byReg).sort((a, b) => byReg[b].length - byReg[a].length);
    const rows0 = keys.map((rg) => [rg, byReg[rg]]);
    const cur = f ? byReg[f] || [] : [];
    const head = '<div class="muted">' + all.length + ' 个商人、' + keys.length + ' 个地方有卖东西' +
      (nowhere.length ? '；另有 ' + nowhere.length + ' 个没有固定位置' : '') + '。点城市看这条街上能买什么。</div>';
    if (!f) {
      const nowhereTable = nowhere.length ? section('没有固定位置的商人', '<div class="muted">这些商人在资料里没有固定房间，可能是系统或巡游商人；货单可查，但没法给出固定路线。</div>' +
        '<table><thead><tr><th>谁在卖</th><th>卖什么</th></tr></thead><tbody>' +
        nowhere.map(([k, n]) => '<tr><td>' + npcLink(k) + '</td><td>' + n.sell.slice(0, 10).map((g) => itemLink(g)).join('、') + (n.sell.length > 10 ? ' <span class="muted">等 ' + n.sell.length + ' 种</span>' : '') + '</td></tr>').join('') +
        '</tbody></table>') : '';
      return head + '<p><a class="btn" href="#/economy">商店与物价：定价、补货和耐久 →</a></p>' + '<div class="cards2">' + rows0.map(([rg, list]) => {
        const goods = new Set();
        for (const [, n] of list) for (const g of n.sell) goods.add(g);
        // 卡片本身是链接，预览只能放纯文字；再嵌 <a> 会把卡片拆成好几块
        const sample = [...goods].slice(0, 3).map((g) => esc(itemName(g))).join('、');
        return card('#/shops/' + enc(rg), (regionName(rg) || rg) + ' ' + list.length + ' 家', sample || '');
      }).join('') + '</div>' + nowhereTable;
    }
    const goods = new Set();
    for (const [, n] of cur) for (const g of n.sell) goods.add(g);
    return '<h2>' + esc(regionName(f) || f) + '的商店</h2>' +
      '<div class="muted">' + cur.length + ' 家，共卖 ' + goods.size + ' 种东西。' + (D.flyOf[f] ? '飞到 ' + esc(D.flyOf[f].fly) + ' 再走 ' + (D.flyOf[f].steps || []).length + ' 步到落脚点。' : '') + '</div>' +
      '<table class="shop-list"><thead><tr><th>谁在卖</th><th>在哪</th><th>卖什么</th><th></th></tr></thead><tbody>' +
      cur.slice().sort((a, b) => b[1].sell.length - a[1].sell.length).map(([k, n]) => '<tr><td>' + npcLink(k) + '</td>' +
        '<td>' + (n.at[0] ? roomLink(n.at[0]) : '') + '</td>' +
        '<td>' + n.sell.slice(0, 10).map((g) => itemLink(g)).join('、') + (n.sell.length > 10 ? ' <span class="muted">等 ' + n.sell.length + ' 种</span>' : '') + '</td>' +
        '<td>' + (n.at[0] ? goBtn(n.at[0], '去') : '') + '</td></tr>').join('') + '</tbody></table>';
  }

  // ---------- 收徒（反查：想学什么，谁收） ----------
  function learnPage(sk, page) {
    const teachNpcs = Object.entries(D.npcs).filter(([, n]) => n.teach && n.fam);
    if (sk) {
      const t = (D.skills[sk] && D.skills[sk].teach) || [];
      const list = t.map(([f, lv]) => ({ f, lv, n: D.npcs[f], e: D.npcs[f] && D.npcs[f].at[0] ? near(D.npcs[f].at[0]) : null })).sort(nearSort);
      const learnList = ((D.skills[sk] && D.skills[sk].learn) || []).map(([f, lv]) => ({ f, lv, n: D.npcs[f], e: D.npcs[f] && D.npcs[f].at[0] ? near(D.npcs[f].at[0]) : null })).sort(nearSort);
      const learnBox = learnList.length ? '<h3>不拜师也能请教</h3><div class="muted">这些人不收徒，但用 <code>learn</code> 请教时源码会对这门放行；门派、性别、等级等条件因人而异，百科没有逐条解析。</div>' +
        '<table><thead><tr><th>人物</th><th>门派</th><th class="n">教到</th><th>在哪</th><th></th></tr></thead><tbody>' +
        learnList.map(({ f, lv, n, e }) => '<tr><td>' + npcLink(f) + '</td><td>' + (n && n.fam ? esc(n.fam.n) : '') + '</td><td class="n">' + lv + ' 级</td>' +
          '<td>' + npcPlace(n) + (e ? ' <span class="muted">' + esc(nearText(e)) + '</span>' : '') +
            (n && n.learnGate ? '<br><span class="muted">只传' + esc(n.learnGate) + '</span>' : '') + '</td>' +
          '<td>' + (n && n.at[0] ? goBtn(n.at[0], '去') : '') + '</td></tr>').join('') + '</tbody></table>' : '';
      const recruitN = list.filter(({ n }) => n && !n.appNo).length;
      const learnHint = learnList.length ? '；另有 ' + learnList.length + ' 位不收徒，只肯用 <code>learn</code> 请教' : '';
      const who = list.length
        ? list.length + ' 位会这门功夫的师父，按远近排；其中 ' + recruitN + ' 位源码里会收徒' + (recruitN < list.length ? '，其余不收徒、不能拜师' : '')
        : '资料里没有会这门功夫的师父';
      return '<h2>' + esc(skName(sk)) + '：谁教这门</h2><div class="muted">' + who + learnHint + '。收徒条件是「拜师」的门槛，跟这门功夫本身的等级要求是两回事。</div>' +
        '<p><a class="btn" href="#/school">拜师、判师和被逐出门的规则 →</a> <a class="btn" href="#/shimen">学会之后跟师父做任务拿经验 →</a></p>' +
        (list.length ? '<table><thead><tr><th>师父</th><th>门派</th><th class="n">教到</th><th>在哪</th><th>收徒条件</th><th></th></tr></thead><tbody>' +
          list.map(({ f, lv, n, e }) => {
            const at = n && n.at[0];
            const req = ((n && n.rc && n.rc.req) || []).map((r) => r.t).filter(Boolean);
            return '<tr><td>' + npcLink(f) + '</td><td>' + (n && n.fam ? esc(n.fam.n) : '') + '</td><td class="n">' + lv + ' 级</td>' +
              '<td>' + (at ? roomLink(at) : npcPlace(n)) + (e ? ' <span class="muted">' + esc(nearText(e)) + '</span>' : '') + '</td>' +
              '<td>' + (req.length ? esc(req.join('；')) : n && n.appNo ? '<span class="muted">' + (n.learnSk && n.learnSk.includes(sk) ? '不收徒，这门能请教' : '不收徒') + '</span>' : '<span class="muted">资料里没解析到条件</span>') + '</td>' +
              '<td>' + (at ? goBtn(at, '去') : '') + '</td></tr>';
          }).join('') + '</tbody></table>'
          : '<p class="muted">' + (learnList.length ? '没有愿意收徒的师父；下面这几位不收徒，但源码里对这门放行，可以请教。' : '资料里没有收这门功夫的师父。') + '</p>') + learnBox;
    }
    const fams = {};
    for (const [k, n] of teachNpcs) { const f = n.fam ? n.fam.n : '无门派'; (fams[f] = fams[f] || []).push([k, n]); }
    const keys = Object.keys(fams).sort((a, b) => fams[b].length - fams[a].length);
    const noReq = teachNpcs.filter(([, n]) => !(n.rc && (n.rc.req || []).length)).length;
    return '<h2>收徒的人</h2><div class="muted">' + teachNpcs.length + ' 位师父愿意收徒（其中 ' + noReq + ' 位源码里没解析到明确门槛）。点门派看这一门谁收、差什么。</div>' +
      '<div class="cards2">' + keys.map((f) => {
        const list = fams[f];
        const low = list.map(([, n]) => n).sort((a, b) => a.exp - b.exp)[0];
        return card('#/learn/' + enc(f), f + ' ' + list.length + ' 位', '最好进门的：' + low.name + '（' + expText(low) + ' 经验' + (low.expRange ? '，按本次抓取' : '') + '）');
      }).join('') + '</div>' +
      '<h3>想学某门功夫？</h3><p class="muted">武功页每一门都有「我想学这门：谁教、差什么条件」的链接，也可以从 <a href="#/skills?f=pfm">绝招索引</a> 反着找。</p>';
  }
  function learnFam(famName, page) {
    const list = Object.entries(D.npcs).filter(([, n]) => n.teach && n.fam && n.fam.n === famName)
      .map(([k, n]) => ({ k, n, e: n.at[0] ? near(n.at[0]) : null })).sort((a, b) => (a.n.exp || 0) - (b.n.exp || 0));
    const anyExpRange = list.some(({ n }) => varyR(n.expRange));
    return '<h2>' + esc(famName) + '：谁收徒</h2><div class="muted">' + list.length + ' 位，按入门门槛（经验）从低到高排' + (anyExpRange ? '；随机生成的按本次抓取经验排，表里列区间' : '') + '。</div>' +
      '<table><thead><tr><th>师父</th><th>身份</th><th class="n">经验</th><th>在哪</th><th>收徒条件</th><th></th></tr></thead><tbody>' +
      list.map(({ k, n, e }) => {
        const req = ((n.rc && n.rc.req) || []).map((r) => r.t).filter(Boolean);
        return '<tr><td>' + npcLink(k) + '</td><td>' + esc(n.fam.t || '') + '（' + genLabel(n) + '）</td><td class="n">' + expText(n) + '</td>' +
          '<td>' + (n.at[0] ? roomLink(n.at[0]) : npcPlace(n)) + (e ? ' <span class="muted">' + esc(nearText(e)) + '</span>' : '') + '</td>' +
          '<td>' + (req.length ? esc(req.join('；')) : '<span class="muted">资料里没解析到条件</span>') + '</td>' +
          '<td>' + (n.at[0] ? goBtn(n.at[0], '去') : '') + '</td></tr>';
      }).join('') + '</tbody></table>';
  }

  // ---------- 新手指引 ----------
  function startPage() {
    const city = '/d/city/kedian';
    // 基本功夫在数据里是 martial（没有单独的 basic 类型），按名字和秘籍记录找
    const ORDER = { force: 0, dodge: 1, parry: 2, sword: 3, blade: 4, unarmed: 5 };
    const basics = Object.entries(D.skills).filter(([, s]) => /^基本/.test(s.name) && (s.books || []).length)
      .sort((a, b) => ((ORDER[a[0]] ?? 9) - (ORDER[b[0]] ?? 9)) || a[1].name.localeCompare(b[1].name, 'zh'));
    const teachCity = Object.entries(D.npcs).filter(([, n]) => n.teach && n.rc && n.at[0] && regionOf(n.at[0]) === 'city')
      .sort((a, b) => (a[1].exp || 0) - (b[1].exp || 0));
    const rcv = (D.quests && D.quests.supplies && D.quests.supplies.rcv) || [];
    const shops = Object.entries(D.npcs).filter(([, n]) => n.sell && n.sell.length && n.at[0] && regionOf(n.at[0]) === 'city');
    const step = (n, t, body) => section(n + '. ' + t, body);
    return '<h2>第一天怎么走</h2><p class="muted">这一页是把百科里的东西按「新手最先该干的几件事」排了一遍，都给出可直接点的路。</p>' +
      '<div class="chips"><a class="tag" href="#/today">今天能做什么（按时间）</a> <a class="tag" href="#/roadmap">成长路线（按经验）</a> <a class="tag" href="#/shimen">师门任务怎么接</a></div>' +
      step('一', '先认路', '<p>出生在' + roomLink(city) + '一带。看路可以点 <a href="#/atlas/city">扬州全景图</a>；点地图上的格子会给出从最近的飞行点过去的走法，复制成指令就能走。</p>' +
        goBox(city)) +
      step('二', '把基本功练起来', '<p>基本功夫可以拿书读，先把这几本读了：</p><table>' +
        basics.slice(0, 8).map(([k, s]) => '<tr><td>' + skLink(k) + '</td><td>' + s.books.slice(0, 3).map((b) => itemLink(b)).join('、') + '</td></tr>').join('') + '</table>') +
      step('三', '找个师父', '<p>扬州城里收徒的师父，按入门门槛从低到高：</p><table>' +
        teachCity.slice(0, 6).map(([k, n]) => {
          const req = ((n.rc && n.rc.req) || []).map((r) => r.t).filter(Boolean);
          return '<tr><td>' + npcLink(k) + '</td><td class="n">' + expText(n) + '</td><td>' + (req.length ? esc(req.join('；')) : '没有额外条件') + '</td><td>' + (n.at[0] ? goBtn(n.at[0], '去') : '') + '</td></tr>';
        }).join('') + '</table><p class="muted">完整的收徒情况见 <a href="#/learn">收徒</a>。</p>') +
      step('四', '赚点钱', '<p>扬州能卖东西的商人：</p><table>' +
        shops.slice(0, 6).map(([k, n]) => '<tr><td>' + npcLink(k) + '</td><td class="muted">' + esc(n.sell.slice(0, 3).map((g) => itemName(g)).join('、')) + '</td><td>' + (n.at[0] ? goBtn(n.at[0], '去') : '') + '</td></tr>').join('') + '</table>' +
        (rcv.length ? '<p>跑腿任务要送的东西和收货人见 <a href="#/quest">任务</a>（' + rcv.length + ' 个收货人）。</p>' : '')) +
      step('五', '想好练什么', '<p>先看 <a href="#/pfm">绝招索引</a> 挑一门想练的绝招，再看 <a href="#/skills">武功</a> 页里它的学习顺序；每门功夫页都写着谁教得最高、哪本书能读上去。') +
      step('六', '别白跑', '<p>出门前看一眼房间页标题下的「这一带」小条：<a href="#/gates">哪些地方在拦人</a>、<a href="#/check">哪些房间资料里走不通</a>。</p>');
  }

  // ---------- 限时活动 ----------
  function eventsPage() {
    const ev = D.events || [];
    return '<h2>按时间来的事</h2><div class="muted">下面是从游戏源码里找到的、按钟点或星期判断的地方（共 ' + ev.length + ' 处）。文字是源码里原本的提示语，时间是从判断条件推出来的。</div>' +
      (ev.length ? '<table class="event-list"><thead><tr><th>什么时候</th><th>在哪</th><th>说明</th></tr></thead><tbody>' + ev.map((e) => '<tr><td class="n">' + esc(e.w || '—') + '</td><td><code>' + esc(e.f) + '</code></td><td>' + esc(e.t || '（源码里没写提示语）') + ((e.give && e.give.length) ? '<br><span class="muted">给：' + e.give.map((g) => esc(itemName(g))).join('、') + '</span>' : '') + '</td></tr>').join('') + '</tbody></table>' : '<p class="muted">没有找到固定的时段判断。</p>') +
      ((D.myth && D.myth.events && D.myth.events.length) ? section('按钟点发生的奇遇', '<div class="muted">这些不是礼物或比赛，是到点后在世界某个房间自己发生的事：</div><div class="tags">' + D.myth.events.map((e) => '<a class="tag" href="#/myth">' + esc(e.name) + ' · ' + esc(e.when) + '</a>').join('') + '</div><p><a class="btn" href="#/myth">看奇遇与传说的完整说明 →</a></p>') : '') +
      '<p class="muted">这个表是照着源码推的，不是游戏里的官方时刻表；有疑问以游戏内为准。</p>';
  }

  // ---------- 世界奇遇与传说 ----------
  const MYTH_STAT = { potential: '潜能', combat_exp: '经验', weiwang: '威望', score: '江湖阅历', con: '根骨', int: '悟性', str: '膂力', dex: '身法' };
  function mythGain(g) {
    if (g.k === 'skill' || g.k === 'perform') return skLink(g.v) + (g.n ? ' ' + esc(g.n) : '');
    if (g.k === 'item') return itemLink(g.v) + (g.n ? ' ' + esc(g.n) : '');
    if (g.k === 'npc') return npcLink(g.v) + (g.n ? ' ' + esc(g.n) : '');
    if (g.k === 'text') return esc(g.v + (g.n ? ' ' + g.n : ''));
    if (g.k === 'stat') { const v = String(g.n); return esc((MYTH_STAT[g.v] || g.v) + ' ' + (/^-/.test(v) ? v : '+' + v)); }
    return esc(g.n || '');
  }
  function mythPage() {
    const M = D.myth;
    if (!M) return notFound();
    const evRows = (M.events || []).map((e) => '<tr><td><b>' + esc(e.name) + '</b><br><span class="muted"><code>' + esc(e.source) + '</code></span></td><td class="n">' + esc(e.when) + '<br>' + roomLink(e.room) + '</td><td>' +
      (e.tiers || []).map((t) => '<div><span class="muted">' + esc(t.odds) + '</span> <b>' + esc(t.title) + '</b>' + ((t.gain || []).length ? '：' + t.gain.map(mythGain).join('；') : '：没有收获') + '</div>').join('') + '</td></tr>').join('');
    const storyRows = (M.stories || []).map((s) => {
      const gifts = (s.gifts || []).map((g) => mythGain(g)).filter(Boolean);
      const first = (s.lines || []).slice(0, 2).join(' ');
      return '<tr><td><b>' + esc(s.name) + '</b><br><span class="muted"><code>' + esc(s.source) + '</code></span></td><td>' + esc(first) + ((s.lines || []).length > 2 ? '…' : '') +
        ((s.lines || []).length ? '<details><summary>看完整台词（' + s.lines.length + ' 句）</summary><div class="muted">' + s.lines.map((l) => esc(l)).join('<br>') + '</div></details>' : '') +
        '</td><td>' + (gifts.length ? gifts.join('；') : '<span class="muted">只播剧情，没有直接给东西</span>') + '</td></tr>';
    }).join('');
    const C = M.challenge || {}, T = M.thief || {}, CL = M.clear || {};
    return '<h2>奇遇与传说</h2><div class="muted">这些是世界里自己发生的事：不用接任务，到点站在对的地方，或者在线等系统抽到你就行。下面全部从源码的时间判断、<code>random()</code> 分支和 <code>give_gift</code> 调用里读出来。</div>' +
      section('定时奇遇（' + (M.events || []).length + ' 处）', '<div class="tw"><table><thead><tr><th>事件</th><th>什么时候 · 在哪</th><th>可能发生什么</th></tr></thead><tbody>' + evRows + '</tbody></table></div><p class="muted">概率按源码里的 <code>random(365)</code>／<code>random(100)</code> 分支换算；同一时刻只对当时在房间里活着的玩家结算。</p>') +
      section('神话传说（' + (M.stories || []).length + ' 段）', '<p class="muted">故事系统约每 60–70 分钟随机播一段（源码 <code>3600 + random(600)</code> 秒），同一段至少隔 30 分钟才会再被选中（金斗云是 24 小时）。台词发给在线玩家；带出的东西按源码里的 <code>give_gift</code>／<code>new()</code> 结算，通常也是随机抽在线玩家。</p>' +
        '<div class="tw"><table><thead><tr><th>故事</th><th>开场</th><th>会带出什么</th></tr></thead><tbody>' + storyRows + '</tbody></table></div>') +
      (C.when ? section('整点挑战者', '<table><tbody>' +
        '<tr><td>什么时候</td><td>' + esc(C.when) + '</td></tr>' +
        '<tr><td>在哪</td><td>' + (C.where || []).map(roomLink).join('、') + '</td></tr>' +
        '<tr><td>怎么应战</td><td>人到场后输入 <code>' + esc(C.cmd || 'accept') + '</code>；忙、战斗中、坐牢、鬼魂状态都不能接</td></tr>' +
        '<tr><td>对手强度</td><td>' + esc(C.level || '') + '</td></tr>' +
        '<tr><td>打赢给什么</td><td>' + esc(C.reward || '') + '</td></tr>' +
        '<tr><td>出处</td><td><code>' + esc(C.source || '') + '</code></td></tr></tbody></table>') : '') +
      (T.when ? section('飞贼', '<table><tbody>' +
        '<tr><td>什么时候</td><td>' + esc(T.when) + '</td></tr>' +
        '<tr><td>在哪</td><td>' + esc(T.where || '') + '</td></tr>' +
        '<tr><td>停留</td><td>' + esc(T.life || '') + '</td></tr>' +
        '<tr><td>掉什么</td><td>' + esc(T.drop || '') + '</td></tr>' +
        '<tr><td>出处</td><td><code>' + esc(T.source || '') + '</code></td></tr></tbody></table>') : '') +
      (CL.when ? section('顺带：' + esc(CL.when), '<p>' + esc(CL.text) + '。出处：<code>' + esc(CL.source || '') + '</code>。</p>') : '') +
      '<p class="muted">这些事件大多只对当时在线的玩家生效；具体触发还受游戏内时间、房间加载状态和在线人数影响。更多按钟点的事见<a href="#/events">限时</a>页。</p>';
  }

  // ---------- 副本 ----------
  function fubenPage(page) {
    const groups = {};
    for (const [f, r] of Object.entries(D.rooms)) {
      if (!/^\/d\/fuben\//.test(f)) continue;
      const key = f.split('/')[3];
      (groups[key] = groups[key] || []).push(f);
    }
    const keys = Object.keys(groups).sort((a, b) => groups[b].length - groups[a].length);
    // 固定入口：普通房间里有出口直接走进副本（千尺幢从华山、西夏从灵州）。
    const fixedIn = {};
    for (const [rf, r] of Object.entries(D.rooms)) {
      if (/^\/d\/fuben\//.test(rf)) continue;
      for (const [dir, t] of Object.entries((r && r.e) || {})) {
        const k = (/^\/d\/fuben\/([^/]+)\//.exec(String(t)) || [])[1];
        if (k) (fixedIn[k] = fixedIn[k] || []).push({ from: rf, dir });
      }
    }
    const F = D.fuben;
    const fb = (k) => (F && (F.list || []).find((x) => x.key === k)) || null;
    const fmap = (k) => (F && (F.maps || []).find((x) => x.key === k && !x.broken)) || null;
    const brokenMap = (k) => (F && (F.maps || []).find((x) => x.key === k && x.broken)) || null;
    const rows0 = keys.map((k) => {
      const rooms = groups[k];
      const npcs = [];
      for (const f of rooms) for (const n of (D.rooms[f].n || [])) if (D.npcs[n]) npcs.push(n);
      const boss = npcs.map((n) => [n, D.npcs[n]]).sort((a, b) => (b[1].exp || 0) - (a[1].exp || 0))[0];
      const nf = rooms.filter((f) => D.rooms[f].nf).length;
      return { k, rooms, boss, nf, old: !!brokenMap(k) };
    }).sort((a, b) => b.rooms.length - a.rooms.length);
    const entry = (k) => {
      const m = fmap(k), bm = brokenMap(k), f = fb(k), fixed = fixedIn[k] || [];
      const bits = [];
      if (m) {
        if (m.randomRegion) bits.push(m.name + '：看图上的地点，到那间房 <code>use ' + esc(m.id) + '</code>');
        else bits.push(m.name + '（' + m.price + ' 元宝）：到 ' + (D.rooms[m.where] ? roomLink(m.where) : '<code>' + esc(m.where) + '</code>') + ' <code>use ' + esc(m.id) + '</code>');
        if (f) bits.push('<span class="muted">副本 ' + Math.round(f.time / 60) + ' 分钟</span>');
      }
      // 高级藏宝图写着 canglong，但服务端副本表没登记这个类型，use 只会报无此副本。
      if (bm) bits.push(bm.name + '：开不了，<code>use ' + esc(bm.id) + '</code> 只提示「创建失败，无此副本！」');
      if (fixed.length) bits.push('<span class="muted">固定门：</span>' + fixed.slice(0, 3).map((x) => '从 ' + roomLink(x.from) + ' 往' + esc(DIRS[x.dir] || x.dir)).join('；'));
      return bits.join('<br>');
    };
    const hf = fb('heifeng'), wl = fb('wolong');
    const hm = fmap('heifeng'), wm = fmap('wolong');
    const guide = (F && F.list.length && hm) ? section('怎么进：藏宝图与卧龙令', '<p>黑风寨、卧龙堡没有固定的门：先拿道具，再到图上标的房间 <code>use</code>。</p>' +
      '<ul class="plainlist">' +
      '<li><b>' + esc(hm.name) + ' → ' + esc(hf ? hf.name : '黑风寨') + '</b>：两个来源。东方使者 <code>ask shizhe about 藏宝图</code>：会员剩余 ≥ ' + F.week.vipDays + ' 天、生日已满 ' + F.week.birthdayDays + ' 天、负重不超过 ' + F.week.encPct + '%，' + (F.weekly ? '每周只能领一次' : '有领取间隔') + '；或者抓飞贼，他倒下时 ' + F.feizeiDrop + '% 掉一张（在尸体里翻）。</li>' +
      (wm ? '<li><b>' + esc(wm.name) + ' → ' + esc(wl ? wl.name : '卧龙堡') + '</b>：商城 ' + wm.price + ' 元宝；到 ' + (D.rooms[wm.where] ? roomLink(wm.where) : '<code>' + esc(wm.where) + '</code>') + ' <code>use ' + esc(wm.id) + '</code>。</li>' : '') +
      '</ul>' +
      '<p>藏宝图的地点不是固定的：每个实例随机落在 ' + esc((F.regions || []).join('、')) + ' 的一间有出口、能动武的户外房间。拿到先 <code>look</code> 一下，描述里会写「看上去好像就在衡山的某间房附近」。位置不对时 <code>use</code> 只会「毫无收获」，道具不消耗；位置对了才开出洞口并存掉道具。</p>' +
      '<p>开图的人在洞口打 <code>fuben</code> 看本地副本列表，再 <code>fuben 副本编号</code> 进去——<b>只有开图的人能开</b>，队友由队长带进去。副本 ' + (hf ? Math.round(hf.time / 60) : 30) + ' 分钟后自动关闭，里面的人被请回入口房间。</p>' +
      '<p>组队限制（' + esc(hf ? hf.name : '黑风寨') + '最多 ' + (hf ? hf.team : 5) + ' 人，' + esc(wl ? wl.name : '卧龙堡') + '最多 ' + (wl ? wl.team : 1) + ' 人）：队友都得在洞口同一间房、身上没有杀人标记；同一 IP 的不能一起进；队伍最多 ' + F.teams.max + ' 人，只有队长能操作；经验差距太大也不行——最低经验不能低于最高的一半，两人的经验差不能超过 ' + Number(F.teams.maxGap || 0).toLocaleString('en-US') + '。</p>' +
      (F.files ? '<p class="muted">出处：<code>' + esc(F.files.fubend) + '</code>（副本表、定时关闭）、<code>' + esc(F.files.cmd) + '</code>（<code>fuben</code> 命令与组队限制）、<code>' + esc(F.files.shizhe) + '</code>、<code>' + esc(F.files.feizei) + '</code>（藏宝图来源）、<code>' + esc(F.files.heifeng) + '</code> / <code>' + esc(F.files.wolong) + '</code>（入口道具）、<code>' + esc(F.files.roombao) + '</code>（随机地点）。</p>' : '')) : '';
    const anyRandomBoss = rows0.some((r) => r.boss && r.boss[1].expRange);
    return '<h2>副本</h2><div class="muted">' + rows0.length + ' 个副本，' + rows0.reduce((n, r) => n + r.rooms.length, 0) + ' 间房。副本房间是运行时生成的，画不到全景图上；入口要么是上层地图里的固定门，要么靠藏宝图/令牌开。</div>' +
      guide +
      '<table><thead><tr><th>副本</th><th class="n">间数</th><th>头目</th><th>怎么进</th></tr></thead><tbody>' +
      rows0.map(({ k, rooms, boss, nf, old }) => {
        const title = (fb(k) || {}).name || (D.rooms[rooms[0]] && D.rooms[rooms[0]].s) || k;
        // 千尺瀑、西夏校场这类是 no_fight 的试炼/挑战场：房间里没有静态 NPC，
        // boss 要在里面做动作才会出来，所以不能按「资料没写」处理。
        const trial = !boss && rooms.some((f) => D.rooms[f].nf && (D.rooms[f].al || []).length);
        return '<tr><td><b>' + esc(title) + '</b>' + (old ? ' <span class="muted">旧副本</span>' : '') + '<br><span class="muted"><code>' + esc(k) + '</code> · <code>' + esc(rooms[0]) + '</code></span></td>' +
          '<td class="n">' + rooms.length + (nf ? '<br><span class="muted">' + nf + ' 间不能动武</span>' : '') + '</td>' +
          '<td>' + (boss ? npcLink(boss[0]) + '<br><span class="muted">' + expText(boss[1]) + ' 经验' + (boss[1].expRange ? '（每次生成随机）' : '') + '</span>' : '<span class="muted">没有固定 boss' + (trial ? '<br>试炼／挑战场' : '') + '</span>') + '</td>' +
          '<td>' + (entry(k) || '<span class="muted">没查到入口，可能是旧副本</span>') + '</td></tr>';
      }).join('') + '</tbody></table>' +
      (anyRandomBoss ? '<p class="muted">「头目」只列抓取时经验最高的一个；有的副本里几个头目的经验都是每次生成时随机，谁最高每回可能不同。</p>' : '');
  }

  function checkPage() {
    const R = D.rooms;
    const ns = (f) => near(f);
    const oneway = [], dead = [], dark = [], norm = [];
    for (const [f, r] of Object.entries(R)) {
      for (const [d, t] of Object.entries(r.e || {})) {
        const back = R[t] && (R[t].e || {});
        const opp = { north: 'south', south: 'north', east: 'west', west: 'east', northeast: 'southwest', southwest: 'northeast', northwest: 'southeast', southeast: 'northwest' }[d];
        if (back && !Object.values(back).includes(f)) oneway.push(f);
      }
      if (!Object.keys(r.e || {}).length && !(r.x || []).length) dead.push(f);
      if (!ns(f) && (Object.keys(r.e || {}).length || (r.x || []).length)) dark.push(f);
    }
    // 重复的出口目标：一个房间好几个方向通到同一间房
    for (const [f, r] of Object.entries(R)) {
      const seen = {};
      for (const [d, t] of Object.entries(r.e || {})) (seen[t] = seen[t] || []).push(d);
      if (Object.values(seen).some((v) => v.length > 1)) norm.push(f);
    }
    const uniq = (a) => [...new Set(a)];
    const ow = uniq(oneway), dp = uniq(dead), dk = uniq(dark), nd = uniq(norm);
    // 按区域归类：一整片区域都走不到，往往说明这地方要从 NPC/任务入口进（副本、海岛、擂台）
    const darkSet = new Set(dk);
    const byReg = new Map();
    for (const f of dk) { const k = regionOf(f) || '？'; if (!byReg.has(k)) byReg.set(k, []); byReg.get(k).push(f); }
    const regRows = [...byReg.entries()].map(([k, l]) => {
      const all = ((D.regions[k] || {}).rooms || []).filter((x) => R[x]).length || l.length;
      const hints = [];
      for (const f of l) for (const h of howIn(f)) if (!hints.includes(h) && hints.length < 3) hints.push(h);
      if (!hints.length) for (const f of l) for (const h of arrIn(f)) if (!hints.includes(h) && hints.length < 2) hints.push(h);
      if (!hints.length) for (const f of l) for (const h of gateIn(f)) if (!hints.includes(h) && hints.length < 2) hints.push(h);
      if (!hints.length) for (const f of l) for (const h of arenaIn(f)) if (!hints.includes(h) && hints.length < 2) hints.push(h);
      return { k, l, all, hints };
    }).sort((a, b) => b.l.length - a.l.length);
    // 孤岛：周围没有别的走不到的房间（其余多半整片连在一起）
    const nb = (f) => {
      const r = R[f] || {}, out = [];
      for (const t of Object.values(r.e || {})) out.push(t);
      for (const x of r.x || []) out.push(x.t);
      return out.filter((t) => darkSet.has(t)).length;
    };
    const singles = dk.filter((f) => nb(f) === 0);
    const tbl = (list, note) => '<table>' + list.slice(0, 60).map((f) => '<tr><td>' + roomLink(f) + '</td><td class="n">' + esc(roomLabel(f)) + '</td><td>' + (R[f].go ? goBtn(f, '去') : '') + '</td></tr>').join('') + '</table>' +
      (list.length > 60 ? '<p class="muted">另有 ' + (list.length - 60) + ' 处</p>' : '') + (note ? '<p class="muted">' + note + '</p>' : '');
    return '<h2>地图纠错</h2>' +
      '<div class="muted">数据里的通道不一定都能走：有的靠 knock、enter、swim 这类特殊动作，有的要走暗门。这里按「走不进去 / 画不全 / 费劲」三类列出来，方便判断哪些是真问题。</div>' +
      '<div class="stats">' +
      '<a href="#chk-oneway"><b>' + ow.length + '</b><span>单行道</span><i>走出去回不来，多半是跳崖、掉坑、单向门</i></a>' +
      '<a href="#chk-dead"><b>' + dp.length + '</b><span>没出口</span><i>房间一个出口都没读到，可能被困住，也可能靠暗门</i></a>' +
      '<a href="#chk-dark"><b>' + dk.length + '</b><span>走不到</span><i>有出口，但从城里任何一处都走不过去；分布在 ' + regRows.length + ' 片区域，其中 ' + singles.length + ' 间是孤岛</i></a>' +
      '<a href="#chk-norm"><b>' + nd.length + '</b><span>重复出口</span><i>好几个方向通到同一间房，地图上会叠在一起</i></a>' +
      '</div>' +
      section('单行道', tbl(ow, ''), 'chk-oneway') + section('没出口', tbl(dp, ''), 'chk-dead') +
      section('走不到：成片的地方', '<p class="muted">这些区域里的房间在资料里一条从飞行点走通的路都没有，多半是副本、海岛、擂台、地宫这类要从 NPC、任务或活动入口进的场景。最后一列是源码里能找到的入口线索，点区域名看全景图。</p>' +
        (regRows.length ? '<table class="tdark"><tr><th>区域</th><th>走不到</th><th>该区域房间</th><th>里头几间</th><th>资料里的入口</th></tr>' + regRows.slice(0, 40).map((g) => '<tr><td><a href="#/atlas/' + enc(g.k) + '">' + esc(regionName(g.k)) + '</a></td><td class="r">' + g.l.length + '</td><td class="r">' + g.all +
          '</td><td class="muted">' + esc(g.l.slice(0, 3).map((x) => roomName(x)).join('、')) + '</td><td class="muted">' + (g.hints.length ? g.hints.join('<br>') : (g.k === 'fuben' ? '副本：由副本入口或任务生成，资料里没有固定入口' : '资料里找不到入口（可能是早年的旧场景，或只在活动里临时开）')) + '</td></tr>').join('') + '</table>' : '<p class="muted">没有。</p>') +
        (regRows.length > 40 ? '<p class="muted">另有 ' + (regRows.length - 40) + ' 片</p>' : ''), 'chk-dark') +
      section('走不到：单独一间', '<p class="muted">周围没有别的走不到的房间，通常是从隔壁用机关、暗门、push 进去的库房或暗室。</p>' +
        (singles.length ? '<table>' + singles.slice(0, 60).map((f) => '<tr><td>' + roomLink(f) + '</td><td class="n">' + esc(roomLabel(f)) + '</td><td class="muted">' + esc((R[f].e ? Object.keys(R[f].e).map((d) => DIRS[d] || d).join('、') : '') || '—') + '</td></tr>').join('') + '</table>' : '<p class="muted">没有。</p>') +
        (singles.length > 60 ? '<p class="muted">另有 ' + (singles.length - 60) + ' 间</p>' : '')) +
      section('重复出口', tbl(nd, ''), 'chk-norm');
  }

  // ---------- 任务：师门任务谁发、跑腿任务把货送给谁 ----------
  const QKIND = [
    ['技能', '向师父讨教，练成新的招式或提高某门功夫的上限'],
    ['捉拿', '点名要某个人（或某个门派的人）的人头'],
    ['护送', '把东西或人送到指定地点'],
    ['寻宝', '去某个地方把藏起来的东西找回来'],
    ['跑腿', '照着货单买齐东西，送给收货的人'],
    ['杀神', '取人性命换取「神」的奖励（正邪值会变）'],
    ['打听', '在城里打听消息，问出线索'],
  ];
  function questPage() {
    const Q = D.quests || { families: [], supplies: { objs: [], rcv: [] } };
    let h = '<h2>任务</h2><div class="muted">游戏里能接的活分三类：门派里向掌门领的「师门任务」、满城跑的「跑腿任务」，以及由守护进程随机生成、要靠打听消息找到的「随机任务」。' +
      '师门任务的具体内容每次随机，下面写的是它可能考你什么。</div>';
    h += '<p><a class="btn" href="#/shimen">师门任务怎么算奖励、多长时间、连做有什么加成 →</a> <a class="btn" href="#/auto">不想手动跑，看挂机页 →</a></p>' +
      '<div class="cards2"><a class="c2" href="#qq-fam"><b>师门任务 ' + Q.families.length + ' 个门派</b><span>去掌门那儿领，做完给潜能和门派贡献</span></a>' +
      '<a class="c2" href="#qq-run"><b>跑腿任务 ' + Q.supplies.rcv.length + ' 个收货人</b><span>照着货单买齐 ' + Q.supplies.objs.length + ' 种货，送到指定的人手上</span></a>' +
      '<a class="c2" href="#/pk"><b>屠人赛</b><span>每天两场自由混战，剩一个人就拿积分换丹药</span></a></div>';
    const pools = { search: [], deliver: [], explore: [] };
    for (const [f2, it] of Object.entries(D.items)) if (it.questSpawn && pools[it.questSpawn]) pools[it.questSpawn].push(f2);
    // 这三类任务会临时创建任务物品；和「跑腿任务」的货单不是一回事，单独写清物品池和生成位置。
    const POOL_INFO = {
      search: ['寻找物品任务', '物品由 <code>quest/search</code> 守护进程生成在随机 NPC 身上；按传闻找到并取走，再交给丢东西的人。'],
      deliver: ['送货任务', '货物由 <code>quest/deliver</code> 生成在任务 NPC 处，取货后按货单送到收货人手上。'],
      explore: ['探索任务', '物品由 <code>quest/explore</code> 放进随机房间的搜索对象，到任务指定区域搜索。'],
    };
    const poolHtml = Object.entries(POOL_INFO).filter(([k]) => pools[k].length).map(([k, [title, desc]]) =>
      '<h3 id="qq-' + k + '">' + esc(title) + '（' + pools[k].length + ' 件）</h3><p class="muted">' + desc + '</p>' +
      '<div class="tags">' + pools[k].map((f2) => itemLink(f2).replace('<a ', '<a class="tag" ')).join('') + '</div>').join('');
    if (poolHtml) h += section('寻找／送货／探索任务', '<p class="muted">这几类任务每次会生成任务物品；物品不是固定商店货，拿到后按任务要求处理。也可以直接看 <a href="#/items?f=questspawn">全部任务生成物品</a>。</p>' + poolHtml);
    const RQ = D.rquest || { types: [] };
    if (RQ.types.length) {
      const rqMins = (s) => Math.round(s / 60);
      const rqSpawn = (s) => {
        if (!s || !s[0]) return '';
        const lo = Math.round(s[0] * 2 / 60), hi = Math.round((s[0] + s[1] - 1) * 2 / 60);
        return lo === hi ? '约 ' + lo + ' 分钟一个' : '约 ' + lo + '–' + hi + ' 分钟一个';
      };
      const rqGate = (id) => (RQ.types.find((t) => t.id === id) || {}).gate || '';
      const lives = RQ.types.map((t) => t.live).filter(Boolean);
      const liveTxt = lives.length ? (Math.min(...lives) / 60) + '–' + (Math.max(...lives) / 60) : '';
      h += section('随机任务：七类守护进程任务', '<p>这类任务不是固定 NPC 发的，而是由 <code>adm/daemons/quest/</code> 下的守护进程定时生成：生成任务 NPC、任务物品和随机地点，任务结束时一起销毁。共 <b>' + RQ.types.length + '</b> 类，时限 ' + liveTxt + ' 分钟，地点多在「西域」的随机房间。下表是从各任务文件和守护进程里读出的规则。</p>' +
        '<div class="tw"><table><thead><tr><th>任务</th><th>时限与刷新</th><th>怎么玩</th><th>奖励</th></tr></thead><tbody>' +
        RQ.types.map((t) =>
          '<tr><td><b>' + esc(t.name) + '</b><br><span class="muted">' + esc(t.file) + '</span></td>' +
          '<td>' + rqMins(t.live) + ' 分钟<br><span class="muted">' + (t.cap ? '同时最多 ' + t.cap + ' 个' : '每个收货点一个') +
            '；' + rqSpawn(t.spawn) + '；' + esc(t.where) + '</span></td>' +
          '<td>' + esc(t.how) + (t.gate ? '<br><span class="muted">门槛：' + esc(t.gate) + '</span>' : '') + '</td>' +
          '<td>' + esc(t.reward) + '</td></tr>').join('') +
        '</tbody></table></div>' +
        '<p class="muted">生成间隔按源码的心跳数换算（1 心跳约 2 秒）；同时上限是守护进程里写死的 <code>children()</code> 判断。任务文件：<code>clone/quest/*.c</code>；生成器：<code>adm/daemons/quest/*.c</code>。</p>') +
        section('从传闻到任务', '<ul class="plainlist">' +
          '<li>在客栈、酒馆找店小二 <code>ask 小二 about rumor</code>（也可以问「消息」）。寻找、送货、追杀、调解这四类，源码里每个任务有 ' + (RQ.rumorPct || 20) + '% 概率被这个 NPC 传开；探索、飞贼、供货没有「散布」判断，只能从任务 NPC 的介绍或知道任务名后直接问。他偶尔还会打岔，说没听清或没消息。</li>' +
          '<li>听到任务名后，<code>ask 小二 about 任务名</code> 能拿到任务介绍；再问人物名或物品名，他会给出位置线索。寻找、追杀这类任务，问一次才会给你下一个目标的击杀标记。</li>' +
          '<li>任务有 ' + liveTxt + ' 分钟存活时间；超时、目标死亡或任务完成，任务 NPC 和物品会一起消失，不会一直等你。</li>' +
          '<li>三个硬门槛：送货要' + rqGate('deliver') + '；探索要' + rqGate('explore') + '；调解纠纷要' + rqGate('judge') + '。不够时 NPC 只会敷衍，不会把任务交给你。</li>' +
          '<li>寻找任务里，有 <code>special_skill/trick</code> 特技可以尝试说服持有者（悟性对 <code>random(40)</code>），不用动手也能拿到物品；否则要打倒持有者。</li>' +
          '<li>探索任务在目标房间 <code>search</code> 时，有 10% 概率跳出一个杀手；房间原有的铜钱、银子会被暂时移出搜索表，避免和任务物品混在一起。</li>' +
          '</ul>' +
          '<p class="muted">出处：<code>' + esc(RQ.source || '') + '</code>。</p>');
    }
    h += section('师门任务可能考你什么', '<table>' + QKIND.map((k) => '<tr><td><b>' + esc(k[0]) + '</b></td><td>' + esc(k[1]) + '</td></tr>').join('') + '</table>');
    const qCommon = (Q.rewards || Object.keys(D.items).filter((f) => (D.items[f].orig || []).some(([k, r]) => k === 'quest' && r === '/adm/daemons/questd'))).filter((f) => D.items[f]);
    const qRare = (Q.rare || []).filter((f) => D.items[f]);
    if (qCommon.length || qRare.length) h += section('师门任务第 50 轮可能给什么',
      (qCommon.length ? '<div class="muted">常见档（约 97%）：</div><div class="tags">' + qCommon.map((f2) => itemLink(f2).replace('<a ', '<a class="tag" ')).join('') + '</div>' : '') +
      (qRare.length ? '<div class="muted">稀有档（约 3%）：</div><div class="tags">' + qRare.map((f2) => itemLink(f2).replace('<a ', '<a class="tag" ')).join('') + '</div>' : '') +
      '<p class="muted">每连续完成 50 轮随机发一件；连续 1000 轮必得九转金丹。具体哪件看运气。</p>');
    const qSkills = (Q.skillRewards || []).filter((id) => D.skills[id]);
    if (qSkills.length) h += section('师门任务极小概率传功', '<div class="tags">' +
      qSkills.map((id) => skLink(id).replace('<a ', '<a class="tag" ')).join('') + '</div>' +
      '<p class="muted">按时完成师门任务时约有 0.01% 直接传一门尚未学会的武功到 50 级，池子共 ' + qSkills.length + ' 门；不是稳定学习途径。</p>');
    if (Q.families.length) {
      h += '<h3 id="qq-fam">在哪儿接师门任务</h3><table>' + Q.families.map((f2) => {
        // 数据里掌门写的是 .c 文件路径，NPC 索引的键不带后缀；不剥掉就查不到人，整行只剩文件名。
        const nk = String(f2.file || '').replace(/\.c$/, '');
        const n = D.npcs[nk];
        const room = n && n.at[0];
        return '<tr><td>' + esc(f2.fam) + '</td><td>' + (n ? npcLink(nk) : '<span class="muted">' + esc(f2.file) + '</span>') +
          '</td><td>' + (room ? roomLink(room) + ' <span class="muted">' + esc(nearText(near(room))) + '</span>' : (n ? whereHtml(nk) : '')) + '</td><td>' + (room ? goBtn(room, '去') : '') + '</td></tr>';
      }).join('') + '</table>';
    }
    if (Q.supplies.objs.length) {
      h += '<h3 id="qq-run">跑腿任务：货单</h3><p class="muted">这些是任务可能点名的货，先看清是谁要，再照着买。</p>' +
        '<div class="tags">' + Q.supplies.objs.map((o) => (D.items[o] ? itemLink(o) : '<span class="tag">' + esc(o) + '</span>')).join('') + '</div>';
      h += '<h3>收货的人</h3><table>' + Q.supplies.rcv.map((r) => {
        const npc = Object.entries(D.npcs).find(([, n]) => n.id === r.id && n.at.includes(r.room));
        return '<tr><td>' + (npc ? npcLink(npc[0]) : '<span class="muted">' + esc(r.id) + '</span>') + '</td><td>' + roomLink(r.room) +
          '</td><td class="muted">' + esc(nearText(near(r.room))) + '</td><td>' + goBtn(r.room, '去') + '</td></tr>';
      }).join('') + '</table>';
    }
    return h;
  }

  function roomsPage() {
    const rs = Object.entries(D.regions).sort((a, b) => b[1].rooms.length - a[1].rooms.length);
    return '<div class="muted">按区域</div>' + rows(rs.map(([k, r]) => row('#/region/' + enc(k), r.name, r.rooms.length + ' 处', k))) +
      '<p><a class="btn" href="#/refresh">刷新与产出：多久重置、每间房刷几个 →</a></p>';
  }

  // ---------- 刷新与产出 ----------
  function refreshPage() {
    const sec = D.resetSec;
    const mins = sec ? Math.round(sec / 60) : null;
    const rooms = Object.entries(D.rooms);
    const fixed = rooms.filter(([, r]) => r.oc && Object.keys(r.oc).length).map(([f, r]) => {
      const list = Object.entries(r.oc);
      return { f, r, list, n: list.length };
    }).sort((a, b) => b.n - a.n);
    const fish = rooms.filter(([, r]) => (r.fish || []).length);
    const ground = new Map();
    for (const [k, it] of Object.entries(D.items || {})) {
      for (const f of [...(it.found || []), ...(it.randFound || [])]) {
        if (!ground.has(f)) ground.set(f, { items: [], rand: 0 });
        const g = ground.get(f);
        if ((it.randFound || []).includes(f)) g.rand++; else g.items.push(k);
      }
    }
    const groundRows = [...ground.entries()].map(([f, g]) => ({ f, ...g })).filter((x) => D.rooms[x.f])
      .sort((a, b) => (b.items.length + b.rand) - (a.items.length + a.rand));
    const objCell = (list) => list.slice(0, 6).map(([p, c]) => (D.npcs[p] ? npcLink(p) : D.items[p] ? itemLink(p) : esc(p.split('/').pop())) + ' <span class="muted">' + esc(c) + '</span>').join('<br>') +
      (list.length > 6 ? '<br><span class="muted">等 ' + list.length + ' 个</span>' : '');
    return '<h2>刷新与产出</h2>' +
      '<div class="muted">房间里的固定人物、地上的东西不是拿完就永久没了：驱动按固定周期重置房间，被拿走或打倒的对象会补回来；随机名单则是每次加载抽一部分。</div>' +
      section('多久重置一次', sec ? '<p>配置 <code>config.zj</code>：<code>time to reset: ' + sec + '</code> 秒，约 <b>' + mins + ' 分钟</b>。这是驱动重置房间的周期；如果某个房间自己重写了 <code>reset()</code>，以那个房间的源码为准。</p>' :
        '<p class="muted">这份配置里没有读到 <code>time to reset</code>，无法给出固定周期。</p>') +
      section('固定刷新点（按对象数排）', fixed.length ? '<div class="tw"><table><thead><tr><th>房间</th><th>固定会刷</th></tr></thead><tbody>' +
        fixed.slice(0, 80).map((x) => '<tr><td>' + roomLink(x.f) + '</td><td>' + objCell(x.list) + '</td></tr>').join('') +
        '</tbody></table></div>' + (fixed.length > 80 ? '<p class="muted">另有 ' + (fixed.length - 80) + ' 间，点具体房间看。</p>' : '') : '') +
      section('随机刷新名单', (() => {
        const rn = rooms.filter(([, r]) => (r.rn || []).some((p) => D.npcs[p] || D.items[p]));
        return rn.length ? '<div class="tw"><table><thead><tr><th>房间</th><th>随机名单</th></tr></thead><tbody>' +
          rn.slice(0, 60).map(([f, r]) => '<tr><td>' + roomLink(f) + '</td><td class="muted">' + (r.rn || []).filter((p) => D.npcs[p] || D.items[p]).slice(0, 8).map((p) => D.npcs[p] ? npcName(p) : itemName(p)).join('、') + ((r.rn || []).length > 8 ? ' 等 ' + r.rn.length + ' 个' : '') + '</td></tr>').join('') +
          '</tbody></table></div>' + (rn.length > 60 ? '<p class="muted">另有 ' + (rn.length - 60) + ' 间。</p>' : '') : '';
      })()) +
      section('钓鱼点', fish.length ? '<table><thead><tr><th>房间</th><th>能钓到</th></tr></thead><tbody>' + fish.map(([f, r]) => '<tr><td>' + roomLink(f) + '</td><td>' + r.fish.map((x) => itemLink(x)).join('、') + '</td></tr>').join('') + '</tbody></table><p class="muted">要带钓竿和鱼饵（<code>diao gan</code>、<code>yu er</code>）。浮标时机、经验区间和烤鱼规则见<a href="#/life">生活技能 · 钓鱼</a>。</p>' : '') +
      section('地上能捡到东西的房间', groundRows.length ? '<div class="tw"><table><thead><tr><th>房间</th><th>地上／随机</th></tr></thead><tbody>' +
        groundRows.slice(0, 80).map((x) => '<tr><td>' + roomLink(x.f) + '</td><td>' + (x.items.length ? '<span class="muted">固定：</span>' + x.items.slice(0, 8).map((k) => itemLink(k)).join('、') : '') + (x.rand ? (x.items.length ? '<br>' : '') + '<span class="muted">随机刷出 ' + x.rand + ' 种</span>' : '') + '</td></tr>').join('') +
        '</tbody></table></div>' + (groundRows.length > 80 ? '<p class="muted">另有 ' + (groundRows.length - 80) + ' 间。</p>' : '') : '') +
      '<p class="muted">以上都是源码里的静态名单，不是实时掉率；具体触发概率和条件看房间页、物品页或对应守护进程。</p>';
  }

  // ---------- 生活技能：烹饪、采药、修理 ----------
  const MAT_CN = { cloth: '布', paper: '纸', bone: '骨', bamboo: '竹', wood: '木', stone: '石', copper: '铜', silver: '银', iron: '铁', gold: '金', steel: '钢', '*': '其他材质' };
  function lifePage() {
    const L = D.life;
    if (!L) return notFound();
    const C = L.cooking || {}, R = L.repair || {}, J = C.job || {};
    const A = L.alchemy || {}, G = A.gather || {}, P = A.pill || {}, Q = A.quest || {};
    const gExpHi = (G.exp?.[0] ?? 20) + (G.exp?.[1] ?? 11) - 1;
    const snakePct = 99 - (G.dangerRoll ?? 98);
    const perTick = snakePct / 100 + (1 - snakePct / 100) * snakePct / 100;
    const dangerTotal = Math.round((1 - Math.pow(1 - perTick, G.ticks ?? 10)) * 100);
    const busyLo = P.busy?.[0] ?? 10, busyHi = busyLo + (P.busy?.[1] ?? 10) - 1;
    const cookLo = P.cost?.[0] ?? 50, cookHi = cookLo + (P.cost?.[1] ?? 30) - 1;
    const qExpLo = Q.exp?.[0] ?? 40, qExpHi = qExpLo + (Q.exp?.[1] ?? 20) - 1;
    const rareDenAll = Math.round((P.failDen || 3) / ((P.failDen || 3) - 1) * (P.rareDen || 100));
    const F = L.fishing || {};
    const fPrice = (path, def) => { const it = D.items[path]; return it && it.value ? it.value.toLocaleString('en-US') : def; };
    const fWeightLo = F.fish?.weight?.[0] ?? 500, fWeightHi = fWeightLo + (F.fish?.weight?.[1] ?? 1000) - 1;
    const fValueDiv = F.fish?.valueDiv || 50;
    const fValLo = Math.floor(fWeightLo / fValueDiv), fValHi = Math.floor(fWeightHi / fValueDiv);
    const fDieLo = F.fish?.die?.[0] ?? 60, fDieHi = fDieLo + (F.fish?.die?.[1] ?? 60) - 1;
    const fDecayLo = F.fish?.decay?.[0] ?? 30, fDecayHi = fDecayLo + (F.fish?.decay?.[1] ?? 30) - 1;
    const fVanishLo = F.fish?.vanish?.[0] ?? 20, fVanishHi = fVanishLo + (F.fish?.vanish?.[1] ?? 20) - 1;
    const fGainLo = F.expGain?.[0] ?? 5, fGainHi = fGainLo + (F.expGain?.[1] ?? 10) - 1;
    const fPotLo = Math.floor(fGainLo / (F.potDiv || 4)), fPotHi = Math.floor(fGainHi / (F.potDiv || 4));
    const fAuto = F.autoDen ? (F.autoDen - 1) + '/' + F.autoDen : '2/3';
    const fishSpots = Object.entries(D.rooms).filter(([, r]) => (r.fish || []).length);
    const fishKinds = Object.entries(D.items).filter(([, i]) => (i.fishAt || []).length);
    const mat = C.material && D.items[C.material.path];
    const vendorPaths = mat ? [...new Set(mat.sold || [])] : [];
    const vendorNames = [...new Set(vendorPaths.map(npcName))];
    const vendorTxt = vendorNames.slice(0, 4).map((nm) => npcLink(vendorPaths.find((p) => npcName(p) === nm))).join('、') + (vendorPaths.length > vendorNames.length ? ' 等 ' + vendorPaths.length + ' 处' : '');
    const dishes = C.dishes || [];
    const herbs = Object.entries(D.items).filter(([k]) => /^\/clone\/herb\//.test(k) && !/\/candle$/.test(k));
    const herbWhere = (k, i) => {
      const bits = [];
      const sold = [...new Set(i.sold || [])];
      if (sold.length) bits.push('药铺：' + sold.map(npcLink).join('、'));
      const found = [...new Set(i.found || [])];
      if (found.length) bits.push('地上：' + found.map(roomLink).join('、'));
      if (/haitang/.test(k)) bits.push('特殊：在襄阳用水桶浇 30 次培植（<code>d/xiangyang/obj/shuipiao.c</code>）；成品可做成' + (D.items['/clone/herb/candle'] ? itemLink('/clone/herb/candle') : '七心海棠蜡烛') + '（毒）');
      if (!bits.length) bits.push('<span class="muted">资料里没解析到固定来源</span>');
      return bits.join('<br>');
    };
    const smiths = Object.entries(D.npcs).filter(([k]) => /\/npc\/smith$/.test(k));
    const cookNpc = D.npcs['/d/city/npc/chuniang'] ? npcLink('/d/city/npc/chuniang') : '厨娘';
    const matSold = vendorTxt ? '，' + vendorTxt + ' 有卖' : '';
    return '<h2>生活技能</h2><div class="muted">这几件事不直接加战斗力，但能换钱、备药、把打坏的装备修回来。数字都按源码里的判断和消耗整理；材料、药品的价格会随商店和玩家行为变化，页面给的是源码标价。</div>' +
      section('烹饪：川菜技艺', '<p>烹饪不是通用技能，要先学会并激发 <b>' + (C.skill && D.skills[C.skill] ? skLink(C.skill) : esc(C.skill || '烹饪技能')) + '</b>（激发类型 <code>cooking</code>）。会做 ' + dishes.length + ' 道菜：</p>' +
        (dishes.length ? '<div class="tw"><table><thead><tr><th>菜名</th><th>游戏里认的别名</th></tr></thead><tbody>' +
          dishes.map((d) => '<tr><td>' + esc(d.n) + '</td><td class="muted">' + (d.ids || []).map((x) => '<code>' + esc(x) + '</code>').join('、') + '</td></tr>').join('') + '</tbody></table></div>' : '') +
        '<p>输入 <code>cook 菜名</code>：技能要 ≥' + (C.reqSkill || 50) + ' 级，身上带 1 份' + (mat ? itemLink(C.material.path) : esc(C.material?.name || '菜料')) +
          '（源码标价 ' + (C.material?.value ?? 50) + ' 文' + matSold + '）。做出来的' + esc(C.dish?.name || '菜肴') + '一份能吃 ' + (C.dish?.food ?? 4) + ' 口、每口回复 ' + (C.dish?.supply ?? 15) + ' 点食物。' +
          '用 <code>practice cooking</code> 练手艺则每次耗 ' + (C.practice?.qi ?? 40) + ' 气血、' + (C.practice?.jing ?? 40) + ' 精神，也要 1 份' + esc(C.material?.name || '菜料') + '。</p>' +
        '<h4>怎么学、怎么靠它赚钱</h4><ul class="plainlist">' +
          '<li>向' + cookNpc + '交 <b>' + (J.learnPrice || 2000) + ' 文</b>，会换成 ' + Math.round((J.learnPrice || 2000) / (J.markPer || 50)) + ' 点学艺标记；每请教一次消耗 1 点标记。她能教到 ' + ((D.npcs['/d/city/npc/chuniang'] && D.npcs['/d/city/npc/chuniang'].sk && D.npcs['/d/city/npc/chuniang'].sk[C.skill]) || 200) + ' 级；其他城市的厨娘也能教：' + ((D.skills[C.skill] && D.skills[C.skill].learn) || []).map(([f]) => npcLink(f)).join('、') + '。</li>' +
          '<li>对' + cookNpc + ' <code>ask ' + (D.npcs['/d/city/npc/chuniang'] ? D.npcs['/d/city/npc/chuniang'].ids?.[0] || 'chu niang' : 'chu niang') + ' about 工作</code> 可以打工：经验 ' + (J.expMin || 1000) + '–' + (J.expMax || 2500000) + '、精神 ≥' + (J.jingMin || 50) + '、烹饪 ≥' + (J.cookingMin || 30) + ' 级且激发了川菜技艺。</li>' +
          '<li>每轮打工给 ' + (J.money?.[0] ?? 2) + '–' + ((J.money?.[0] ?? 2) + (J.money?.[1] ?? 6) - 1) + ' 个铜板、烹饪熟练度 +' + (J.skillGain?.[0] ?? 10) + '–' + ((J.skillGain?.[0] ?? 10) + (J.skillGain?.[1] ?? 10) - 1) + '，还有随机学艺标记；经验 ≥' + (J.expThreshold || 50000) + ' 时额外给 ' + (J.expGain?.[0] ?? 15) + '–' + ((J.expGain?.[0] ?? 15) + (J.expGain?.[1] ?? 11) - 1) + ' 经验和按 ' + (J.potRate?.[0] || 4) + '/' + (J.potRate?.[1] || 3) + ' 折算的潜能。</li>' +
          '</ul>') +
      section('采药：药材从哪来', '<p>全库有 <b>' + herbs.length + '</b> 种药材（<code>/clone/herb/</code>）。大多数在药铺有卖；少数只能从固定房间或特殊培育拿到。药材是配药（<a href="#/make">配药</a>）的原料；商店不回收药材，想换成钱主要靠黑市寄售或玩家交易。</p>' +
        '<div class="tw"><table><thead><tr><th>药材</th><th>在哪拿</th></tr></thead><tbody>' +
        herbs.sort((a, b) => a[1].name.localeCompare(b[1].name, 'zh')).map(([k, i]) => '<tr><td>' + itemLink(k) + '</td><td>' + herbWhere(k, i) + '</td></tr>').join('') +
        '</tbody></table></div>' +
        '<p class="muted">在户外房间用 <code>search</code> 也能翻到随机物品（铜钱、伤药、兵器、精铁等），按江湖阅历分档，具体档位见<a href="#/forge">铸造／挖矿</a>页；房间还可以用 <code>search_objects</code> 加自己的东西。药材本身不在默认搜索表里。</p>') +
      section('炼丹线：采药、加工、炼丹、复命', '<p>京城有一条固定的炼丹链：' + npcLink(Q.yaoNpc || '/d/beijing/npc/liandan_yaochun') + ' 让你找 ' + npcLink(Q.tongNpc || '/d/beijing/npc/liandan_tongzi') +
          ' 要药材，童子把你送到' + roomLink(G.room || '/d/beijing/liandan_lin1') + '采药；草药交回童子加工，再到' + roomLink(Q.lab || '/d/beijing/liandan_fang') +
          ' 输入 <code>liandan</code>，炼成后回姚春处复命。经验不到 ' + ((P.expMin || 2000000) / 10000).toLocaleString('en-US') + ' 万连任务都接不了。</p>' +
        '<h4>采药：城西后林</h4><ul class="plainlist">' +
          '<li>门槛：经验 ≥' + (G.expMin || 1000000).toLocaleString('en-US') + '；气血、精神各 ≥' + (G.jingMin || 40) + '；不能忙、不能战斗。</li>' +
          '<li>输入 <code>' + esc(G.cmd || 'cai yao') + '</code> 后连采 ' + (G.ticks || 10) + ' 轮，每轮 ' + (G.tickSec || 1) + ' 秒，每轮扣 ' + (G.drain?.[0] ?? 5) + ' 气血和 ' + (G.drain?.[1] ?? 5) + ' 精神。</li>' +
          '<li>采完给 ' + (G.exp?.[0] ?? 20) + '–' + gExpHi + ' 经验，潜能同额再随机扣 0–' + ((G.potPenalty ?? 10) - 1) + '，并得到 1 株' + itemLink(G.herb || '/d/beijing/npc/dan/caoyao') + '。</li>' +
          '<li>危险：每轮有 ' + snakePct + '% 概率钻出毒蛇，没出蛇时再判同样概率出浪中；它们会打断采集并直接开打。' + (G.ticks || 10) + ' 轮里至少撞上一次约 ' + dangerTotal + '%。</li>' +
          '<li>林子 ' + (G.regrow || 30) + ' 秒后才重新长药；同一间屋子同一时间只能有一个人采。</li>' +
        '</ul><h4>加工与炼丹</h4><ul class="plainlist">' +
          '<li>把草药交给童子，他 ' + (Q.processSec || 5) + ' 秒后加工好，你就能去丹房炼丹了。身上已经带着草药时，直接给他就行。</li>' +
          '<li>炼丹要气血、精神各 ≥' + (P.jingMin || 80) + '：开始后忙 ' + busyLo + '–' + busyHi + ' 秒，丹炉 ' + (busyLo * (P.eventMul || 2)) + '–' + (busyHi * (P.eventMul || 2)) + ' 秒后才出结果；出结果时再扣 ' + cookLo + '–' + cookHi + ' 气血和 ' + cookLo + '–' + cookHi + ' 精神。</li>' +
          '<li>先判 1/' + (P.failDen || 3) + ' 失败：药材白费，要重新找童子采药。成功里再判 1/' + (P.rareDen || 100) + ' 出珍品；按整条链算，珍品率约 1/' + rareDenAll + '。</li>' +
          '<li>复命：<code>ask yao chun about 炼丹</code> 交任务，给 ' + qExpLo + '–' + qExpHi + ' 经验和同额潜能（再随机扣 0–' + ((Q.potPenalty ?? 20) - 1) + '），任务次数 +1。</li>' +
          '<li>累计 ' + (Q.need || 100) + ' 次且侠义 ≥0，再问姚春「医术」才肯教医术、针灸术；侠义为负会被拒绝。中途想放弃可以问「停止炼丹」，状态会清空。</li>' +
        '</ul><h4>炉子里可能出什么</h4>' +
        '<div class="tw"><table><thead><tr><th>档位</th><th>概率</th><th>可能出</th></tr></thead><tbody>' +
          '<tr><td>失败</td><td>1/' + (P.failDen || 3) + '</td><td class="muted">没有丹药，药材作废</td></tr>' +
          '<tr><td>珍品</td><td>成功的 1/' + (P.rareDen || 100) + '（约 1/' + rareDenAll + '）</td><td>' + (P.rare || []).map((p) => itemLink(p)).join('、') + '</td></tr>' +
          '<tr><td>普通</td><td>其余</td><td>' + (P.normal || []).map((p) => itemLink(p)).join('、') + '</td></tr>' +
        '</tbody></table></div>' +
        '<p class="muted">出处：<code>' + esc(A.gather?.source || '') + '</code>；<code>' + esc(A.pill?.source || '') + '</code>；<code>' + esc(A.quest?.source || '') + '</code>。</p>') +
      section('钓鱼：钓点、浮标和烤鱼', '<p>全库有 <b>' + fishSpots.length + '</b> 个钓点、<b>' + fishKinds.length + '</b> 种鱼。先在长安找 ' + npcLink(F.vendor || '/d/changan/npc/liu') + ' 买齐工具：' + itemLink(F.rod) + ' ' + fPrice(F.rod, '2,000') + ' 文、' + itemLink(F.bait) + ' ' + fPrice(F.bait, '7') + ' 文/份、' + itemLink(F.fire) + ' ' + fPrice(F.fire, '100') + ' 文（可点 ' + (F.fireUses || 10) + ' 次火）、' + itemLink(F.wood) + ' ' + fPrice(F.wood, '10') + ' 文/捆。</p>' +
        '<ul class="plainlist">' +
          '<li>带钓竿和至少 1 份鱼饵，走到有鱼的房间输入 <code>fish</code>：每次下竿消耗 1 份鱼饵，然后进入忙状态。</li>' +
          '<li>浮标分阶段：刚动就 <code>draw diao gan</code> 会白费鱼饵；浮标开始上下／左右晃（第 2–3 阶段）拉杆才能钓到；到了第 4 阶段还没拉，鱼就跑了。源码在第 2 阶段有 ' + fAuto + ' 概率自动帮你拉杆。</li>' +
          '<li>钓到的鱼按重量算价值：重量 ' + fWeightLo + '–' + fWeightHi + '，价值 = 重量 ÷ ' + fValueDiv + '，约 ' + fValLo + '–' + fValHi + ' 文。活鱼 ' + fDieLo + '–' + fDieHi + ' 秒后死掉，再 ' + fDecayLo + '–' + fDecayHi + ' 秒腐烂，' + fVanishLo + '–' + fVanishHi + ' 秒后消失。</li>' +
          '<li>经验只在实战经验 ' + (F.expMin || 30000).toLocaleString('en-US') + '–' + (F.expMax || 100000).toLocaleString('en-US') + ' 之间给：每条 ' + fGainLo + '–' + fGainHi + ' 经验和 ' + fPotLo + '–' + fPotHi + ' 潜能；不在这个区间仍然能钓到鱼，但不涨经验。钓完会自动再下竿。</li>' +
          '<li>烤鱼：用火折 <code>dian mu cai</code>（或大树枝）点起篝火，再 <code>kao 鱼</code>，得到 ' + (F.cooked?.food || 4) + ' 口、每口 ' + (F.cooked?.supply || 30) + ' 点食物的' + (D.items[F.cooked?.path] ? itemLink(F.cooked.path) : '烤鱼') + '。</li>' +
        '</ul>' +
        '<div class="tw"><table><thead><tr><th>钓点</th><th>能钓到</th></tr></thead><tbody>' +
          fishSpots.map(([f, r]) => '<tr><td>' + roomLink(f) + '</td><td>' + (r.fish || []).map((x) => itemLink(x)).join('、') + '</td></tr>').join('') +
        '</tbody></table></div>' +
        '<p class="muted">出处：<code>' + esc(F.source || '') + '</code>。</p>') +
      section('修理：耐久与修理费', '<p>装备有 <code>consistence</code>（耐久度），新装备是 100。武器每次命中、护甲每次挨打都会判一次：</p>' +
        '<p class="routecmd">random(stable) &gt; (100 − 当前耐久) ÷ ' + (R.wearDiv || 12) + ' 就这次不掉；否则耐久 −1</p>' +
        '<p>耐久到 0 时装备<b>彻底损坏并自动卸下</b>，不会自己恢复。不同材质的 <code>stable</code> 不同（越小越容易掉）；不是玩家打造的装备，stable 还会再减半（源码 <code>is_item_make()</code> 判断）。</p>' +
        '<table><thead><tr><th>材质</th><th class="n">stable</th><th>能不能修</th></tr></thead><tbody>' +
        (R.materials || []).map((m) => '<tr><td>' + esc(MAT_CN[m.m] || m.m) + ' <span class="muted">' + esc(m.m) + '</span></td><td class="n">' + m.stable + '</td><td>' +
          (m.stable === 0 ? '永远不会损坏（不需要修）' : m.noRepair ? '不能修：' + esc(m.noRepair.replace(/\\n/g, '')) : m.typo ? '<span class="muted">' + esc(m.typo) + '</span>' : '可以修') + '</td></tr>').join('') +
        '</tbody></table>' +
        '<h4>修理费怎么算</h4><p class="routecmd">费用 = max(' + (R.costMin || 80) + ', magic/power + point + 等级×30) × ' + (R.costMul || 1000) + ' × (100 − 当前耐久) ÷ 100（文）</p>' +
        '<p>所以耐久越低越贵；最便宜的装备从 0 修满也要 <b>' + ((R.costMin || 80) * (R.costMul || 1000)).toLocaleString('en-US') + ' 文</b>（' + ((R.costMin || 80) * (R.costMul || 1000) / 100).toLocaleString('en-US') + ' 两白银）。找铁匠 <code>repair 装备</code> 会先报价、再确认一次；修完会忙 ' + (R.smithBusy?.[0] ?? 1) + ' + random(100 − 耐久) ÷ ' + (R.smithBusy?.[1] ?? 10) + ' 秒。' +
          (R.vipGate ? '会员还能用 <code>repairv 装备</code> 随身修，免去跑路和二次确认，但同样按上面的价格扣钱，修完忙 ' + (R.vipBusy ?? 1) + ' 秒。' : '') + '</p>' +
        '<table><thead><tr><th>铁匠</th><th>在哪</th><th></th></tr></thead><tbody>' +
        smiths.map(([k, n]) => '<tr><td>' + npcLink(k) + '</td><td>' + (n.at && n.at[0] ? roomLink(n.at[0]) : npcPlace(n)) + '</td><td>' + (n.at && n.at[0] ? goBtn(n.at[0], '去') : '') + '</td></tr>').join('') +
        '</tbody></table>') +
      '<p class="muted">出处：<code>' + esc(C.source || '') + '</code>；<code>' + esc(R.source || '') + '</code>。钓鱼点见<a href="#/refresh">刷新与产出</a>。</p>';
  }

  // ---------- 商店与物价 ----------
  function economyPage() {
    const L = D.life;
    if (!L || !L.shop) return notFound();
    const S = L.shop, R = L.repair || {};
    const vend = Object.values(D.npcs).filter((n) => (n.sell || []).length);
    const goods = new Set();
    for (const n of vend) for (const g of n.sell || []) goods.add(g);
    const minRepair = (R.costMin || 80) * (R.costMul || 1000);
    return '<h2>商店与物价</h2><div class="muted">这一页讲商人怎么定价、货是不是无限的、买完多久能再买，以及装备耐久和修理费怎么连成一条经济账。当前数据里 ' + vend.length + ' 个商人共卖 ' + goods.size + ' 种东西。</div>' +
      section('标价：文件模板与现货', '<p>商店的货分两种来源：</p><ul class="plainlist">' +
        '<li><b>货单模板</b>（<code>vendor_goods</code> 里写的文件）：买的时候现克隆一件，<b>不限量</b>，按物品的 <code>value</code>／<code>base_value</code> 原价（源码系数 ' + (S.protoFactor || 10) + '/10）卖；货单也可以用映射写死单件价格。</li>' +
        '<li><b>现货</b>（商人背包里实际放着的物品）：价签是原价 ×' + ((S.stockFactor || 12) / 10).toFixed(1) + '（系数 ' + (S.stockFactor || 12) + '/10）；<code>list</code> 里也会把有现货的货标成 ×' + ((S.listMarkup || 12) / 10).toFixed(1) + '。</li>' +
        '</ul><p>源码里的价格就是 <code>value</code> 字段，不是成交记录；同一件东西在不同商人手里可能标价相同，但玩家之间寄售的价格由卖家定。</p>') +
      section('买的时候有哪些限制', '<ul class="plainlist">' +
        '<li>一次最多买 <b>' + (S.maxBuy || 100) + '</b> 件；不能堆叠的单件物品一次最多 <b>' + (S.maxNonStack || 10) + '</b> 件。</li>' +
        '<li>钱不够会被直接拒绝；铜钱、白银、黄金和银票会按面额自动换算找零。</li>' +
        '<li>用元宝标价的商品不扣银两，直接扣角色元宝，并记到 <code>zjvip/yuanbao_used</code>；元宝商城见<a href="#/mall">元宝商城</a>。</li>' +
        '<li>买完商人会忙 ' + (S.buyBusy?.[0] ?? 1) + '–' + ((S.buyBusy?.[0] ?? 1) + (S.buyBusy?.[1] ?? 3) - 1) + ' 秒，这期间再买会被赶。</li>' +
        '</ul>') +
      section('补货与清仓：没有定时补货', '<p>大多数货是文件模板，<b>买多少有多少</b>，所以不存在「卖完等补货」。商人房间重置时执行的是清仓而不是进货：背包里超过 ' + (S.resetCount || 100) + ' 件的部分、或单件重量 ≥' + Number(S.resetWeight || 1000000).toLocaleString('en-US') + ' 的东西会被销毁。' +
        (S.noPlayerSell ? '商店也<b>不收</b>玩家卖回去的东西（<code>do_sell</code> 直接拒绝），想出手只能走<a href="#/sale">黑市寄售</a>或玩家交易。' : '') + '</p>' +
        '<p class="muted">所以「商店缺货」通常不是补货慢，而是这件货本来就不在货单里、或者只在某个巡游商人身上；用<a href="#/shops">补给</a>页按城市查货单最准。</p>') +
      section('耐久与修理：装备的持有成本', '<p>装备不是买到就一劳永逸：命中／挨打会掉耐久，耐久到 0 直接损坏并卸下。修满的钱按 <code>max(' + (R.costMin || 80) + ', 基础值) × ' + (R.costMul || 1000) + ' × (100 − 耐久) ÷ 100</code> 算，最低一件也要 <b>' + minRepair.toLocaleString('en-US') + ' 文</b>。' +
        '便宜装备修起来相对更贵，贵重装备则随 <code>magic/power</code>、<code>point</code> 和等级上涨。材质、掉耐久概率和铁匠位置见<a href="#/life">生活技能 · 修理</a>。</p>') +
      '<p class="muted">出处：<code>' + esc(S.source || '') + '</code>。商店货单按城市见<a href="#/shops">补给</a>，玩家挂卖规则见<a href="#/sale">黑市寄售</a>。</p>';
  }
  function region(k, page) {
    const r = D.regions[k];
    if (!r) return notFound();
    const es = r.rooms.map((f) => [f, D.rooms[f]]).sort((a, b) => a[1].s.localeCompare(b[1].s, 'zh'));
    // 同一片里同名、同远近、同 NPC 的房间（街段、林子）在列表里会一模一样；只有这种撞车的才补文件路径。
    // 随机刷新的人物不算固定住户：否则抓到的样本会在区域列表里看起来常住。
    const fixedN = (f, rm) => (rm.n || []).filter((o) => D.npcs[o] && !(D.npcs[o].randAt || []).includes(f));
    const randN = (f, rm) => new Set((rm.rn || []).filter((o) => D.npcs[o] && !fixedN(f, rm).includes(o))).size;
    const sigOf = (f, rm) => rm.s + '\u0000' + (rm.go ? rm.go.steps.length : '') + '\u0000' + fixedN(f, rm).map(npcName).join('、');
    const sigN = {};
    for (const f of r.rooms) if (D.rooms[f]) { const sig = sigOf(f, D.rooms[f]); sigN[sig] = (sigN[sig] || 0) + 1; }
    return '<h2>' + esc(r.name) + '</h2>' + listPage(es, '#/region/' + enc(k), page, ([f, rm]) => {
      const sub = fixedN(f, rm).map(npcName).join('、');
      const rn = randN(f, rm);
      const dup = sigN[sigOf(f, rm)] > 1;
      return row('#/room/' + enc(f), rm.s, rm.go ? rm.go.steps.length + ' 步' : '',
        sub + (rn ? (sub ? ' · ' : '') + rn + ' 人随机刷新' : '') + (dup ? (sub || rn ? ' · ' : '') + f.split('/').filter(Boolean).slice(-2).join('/') : ''));
    });
  }
  // 某个房间要是有对应的全景图，就给一句跳过去的链接（AT 还没载入时不给）
  function atlasHint(f) {
    if (!f || !AT) return '';
    const rg = regionOf(f);
    if (!AT.regions[rg] || AT.regions[rg].m.indexOf(f + '|') < 0) return '';
    return '<p><a class="btn" href="#/atlas/' + enc(rg) + '?r=' + enc(f) + '">在地图上看看这个位置 →</a></p>';
  }

  // 这一带安不安全：本间 + 同区域几步内的情况，一眼能判断要不要进去
  let RSTAT = null;
  const regionStat = (rg) => {
    if (!RSTAT) {
      RSTAT = new Map();
      for (const [k, v] of Object.entries(D.regions || {})) {
        const rs = v.rooms || [];
        RSTAT.set(k, {
          n: rs.length,
          nf: rs.filter((f) => (D.rooms[f] || {}).nf).length,
          gate: rs.filter((f) => ((D.gated || {})[f] || []).length).length,
          block: rs.filter((f) => ((D.rooms[f] || {}).lv || []).length).length,
        });
      }
    }
    return RSTAT.get(rg) || null;
  };
  function safeRow(f) {
    const r = D.rooms[f] || {};
    const bits = [];
    if (r.nf) bits.push('<span class="sf nf">这里不能动武</span>');
    const lv = r.lv || [];
    if (lv.length) bits.push('<span class="sf warn">出门有 ' + lv.length + ' 处会被拦下</span>');
    const gi = ((D.gated || {})[f] || []).length;
    if (gi) bits.push('<span class="sf gate">进来要条件</span>');
    if (goutOf(f).length) bits.push('<span class="sf gate">出去要先开门</span>');
    const st = regionStat(regionOf(f));
    if (st && st.n > 1) {
      const near = [];
      if (st.nf) near.push(st.nf + ' 间不能动武');
      if (st.gate) near.push(st.gate + ' 间进门要条件');
      if (st.block) near.push(st.block + ' 间出门会被拦');
      if (near.length) bits.push('<span class="sf near">这一片 ' + st.n + ' 间里：' + near.join('、') + '</span>');
    }
    return bits.length ? '<div class="safe">' + bits.join('') + '</div>' : '';
  }

  function room(f) {
    const r = D.rooms[f];
    if (!r) return notFound();
    const ex = Object.entries(r.e);
    const who = r.n.filter((o) => D.npcs[o] && !(D.npcs[o].randAt || []).includes(f)), what = r.n.filter((o) => D.items[o] && !(D.items[o].randFound || []).includes(f));
    const rg = regionOf(f);
    const inAtlas = AT && AT.regions[rg] && AT.regions[rg].m.indexOf(f + '|') >= 0;
    const gt = (D.gated || {})[f] || [];
    const inX = [];
    for (const [g, gr] of Object.entries(D.rooms))
      for (const x of gr.x || [])
        // 同一个来源还有一条「有条件的门」时，用那条（带条件，更具体）
        if (x.t === f && !gt.some((e) => e.f === g)) inX.push({ from: g, cmd: x.c });
    // 同一个来源既在「特殊出入」里、又有送人记录时，只留更具体的那条
    const inSrc = new Set(inX.map((x) => x.from));
    const rest = ((D.howIn || {})[f] || [])
      .filter((e) => !inSrc.has(e.f) && !gt.some((g) => g.f === e.f))
      .map(howOf).concat(arrIn(f)).concat(gateIn(f)).concat(arenaIn(f));
    const gobx = goBox(f);
    const exitHtml = ex.length ? '<div class="exits">' + ex.map(([d, to]) => {
        const gs = (r.lv || []).filter((g) => g.d.indexOf(d) >= 0);
        const note = gs.length ? '<div class="lreq">过去会被拦下：' + gs.map((g) => esc(g.m) + (g.r && g.r.length ? '（需要 ' + esc(g.r.join('、')) + '）' : '')).join('<br>') + '</div>' : '';
        return '<div class="exline">' + esc(DIRS[d] || d) + ' ' + roomLink(to) + note + '</div>';
      }).join('') + '</div>' : '';
    // 左：这里的文字与可做的事；右：出口与带路（手机上自动叠成一栏）
    const left = ((r.lg ? '<div class="long roomlong">' + esc(r.lg) + '</div>' : '') +
      section('可以看的', (r.d || []).length ? (r.d || []).map(([k, v]) =>
        '<div class="look"><b>' + esc(k) + '</b><div>' + esc(v) + '</div></div>').join('') : '') +
      section('能做的事', (r.al || []).length ? '<div class="tags">' + r.al.map((a) => '<span class="tag">' + esc(a) + '</span>').join('') + '</div>' : '') +
      section('在这儿能做什么', ((D.roomActs || {})[f] || []).length ? actRows(((D.roomActs || {})[f] || []).map((a) => ({ f, a }))) : '') +
      (ex.length ? '' : section('出口', '')));
    const right = (gobx ? section('怎么去', gobx) : '') + section('出口', exitHtml);
    return '<div class="phead"><h2>' + esc(r.s) + '</h2><div class="muted">' + link('region', rg, regionName(rg)) + (r.nf ? ' · 禁止战斗' : '') +
      (near(f) ? '' : ' · <span title="资料里没有一条能走过来的路">走不到</span>') +
      (inAtlas ? ' · <a href="#/atlas/' + enc(rg) + '?r=' + enc(f) + '">在全景图上看看</a>' : '') + '</div>' + safeRow(f) + '</div>' +
      '<div class="roomtop"><div class="rtext">' + left + '</div><div class="rright">' + right + '</div></div>' +
      section('怎么进来的', (inX.length || rest.length) ? '<div class="exits">' +
        inX.map((x) => '从 ' + roomLink(x.from) + ' 用 <code>' + esc(x.cmd) + '</code>').join('<br>') +
        (inX.length && rest.length ? '<br>' : '') + rest.join('<br>') + '</div>' : '') +
      section('从这儿出去要先开门的', goutOf(f).length ? '<div class="exits">' + goutOf(f).map((e) => {
        const cmd = (e.c || '').replace(/^do_/, '');
        return '往' + esc(DIRS[e.d] || e.d) + ' → ' + roomLink(e.to) +
          (cmd ? '：先 <code>' + esc(cmd) + '</code>' : '') +
          (e.r && e.r.length ? '<div class="lreq">需要 ' + esc(e.r.join('、')) + '</div>' : '');
      }).join('<br>') + '</div>' : '') +
      section('特殊出入', (r.x || []).filter((x) => !goutOf(f).some((e) => e.to === x.t && e.d === x.d)).length ? '<div class="exits">' + r.x.filter((x) => !goutOf(f).some((e) => e.to === x.t && e.d === x.d)).map((x) => '<code>' + esc(x.c) + '</code>' + (x.d ? ' 后往' + esc(DIRS[x.d] || x.d) : '') + ' → ' + roomLink(x.t)).join('<br>') + '</div>' : '') +
      section('人物', who.length ? '<div class="tags">' + [...new Set(who)].map((o) => npcLink(o).replace('<a ', '<a class="tag" ')).join('') + '</div>' : '') +
      section('可能随机刷新的人物', (r.rn || []).some((o) => D.npcs[o]) ? '<div class="tags">' + (r.rn || []).filter((o) => D.npcs[o]).map((o) => npcLink(o).replace('<a ', '<a class="tag" ')).join('') + '</div><p class="muted">这间房每次加载会从这份名单里随机刷出部分人物，不是固定常驻。</p>' : '') +
      section('物品', what.length ? '<div class="tags">' + [...new Set(what)].map((o) => itemLink(o).replace('<a ', '<a class="tag" ')).join('') + '</div>' : '') +
      section('可能随机刷出的物品', (r.rn || []).some((o) => D.items[o]) ? '<div class="tags">' + (r.rn || []).filter((o) => D.items[o]).map((o) => itemLink(o).replace('<a ', '<a class="tag" ')).join('') + '</div><p class="muted">这间房每次加载会从这份名单里随机刷出部分物品，不是固定摆在地上。</p>' : '') +
      section('这里会随机得到', (r.rand || []).length ? '<div class="tags">' + r.rand.map((o) => itemLink(o).replace('<a ', '<a class="tag" ')).join('') + '</div><p class="muted">源码里按随机数从这批东西里取；触发条件和概率看上面的动作或对应文件。</p>' : '') +
      section('能钓到什么', (r.fish || []).length ? '<div class="tags">' + r.fish.map((o) => itemLink(o).replace('<a ', '<a class="tag" ')).join('') + '</div><p class="muted">这间房的 <code>resource/fish</code> 名单；带钓竿和鱼饵（<code>diao gan</code>、<code>yu er</code>）才能钓。</p>' : '') +
      (() => {
        const oc = r.oc || {};
        const fixedRows = Object.entries(oc).map(([p, c]) => '<tr><td>' + (D.npcs[p] ? npcLink(p) : itemLink(p)) + '</td><td class="n">' + esc(c) + '</td></tr>');
        const randNames = (r.rn || []).filter((p) => D.npcs[p] || D.items[p]);
        if (!fixedRows.length && !randNames.length) return '';
        const sec = D.resetSec ? Math.round(D.resetSec / 60) : null;
        return section('刷新节奏',
          (fixedRows.length ? '<table><thead><tr><th>固定会刷</th><th class="n">每次几个</th></tr></thead><tbody>' + fixedRows.join('') + '</tbody></table>' : '') +
          (randNames.length ? '<p class="muted">另有 ' + randNames.length + ' 个对象在随机名单里，每次加载只抽其中一部分。</p>' : '') +
          (sec ? '<p class="muted">驱动配置 <code>config.zj</code> 写的是 <code>time to reset: ' + D.resetSec + '</code> 秒，也就是约 <b>' + sec + ' 分钟</b>重置一次；被拿走或打倒的固定对象会按这个周期补回。若房间自己重写了 <code>reset()</code>，以房间源码为准。</p>' : ''));
      })() +
      (() => { const un = unknownIn(r); return un.length ? '<p class="muted">这里还有 ' + un.length + ' 样东西没进物品库（多是坐骑、尸首或按次数刷出来的），上面没列。</p>' : ''; })();
  }

  function famsPage() {
    const es = Object.entries(D.fams).sort((a, b) => b[1].length - a[1].length);
    return rows(es.map(([k, l]) => row('#/fam/' + enc(k), k, l.length + ' 人', l.filter((f) => D.npcs[f].teach).length + ' 位可拜师')));
  }
  // ---------- 名号：look 一个人，头顶那个【…】是怎么来的 ----------
  // rankd.c 的 query_rank 先看 fight_rank（天下第几），再按性别分两套阶梯：
  // 正气/邪气/偷窃分档 → 门派专属一串 → 按身份兜底。称呼（respect/rude/self）是另一套。
  const RANK_SRC = 'adm/daemons/rankd.c 的 query_rank';
  function rankPage(g, fam) {
    const R = D.rank;
    if (!R) return '<h2>名号</h2><p class="muted">这版数据里没解析到名号阶梯。</p>';
    const G = g === '女性' ? '女性' : '男性';
    const d = R.gender[G] || { tiers: [], fams: {}, classes: [] };
    const gLink = (x, t) => '<a class="tag" href="#/rank?g=' + enc(x) + (fam && fam !== d.__fam ? '&f=' + enc(fam || '') : '') + '">' + esc(t) + '</a>';
    // 门派下拉：只有源码里写了专属阶梯的门派才有
    const fams = Object.keys(d.fams).filter((k) => k !== '（其它门派）');
    const cur = fam && d.fams[fam] ? fam : '';
    const famSel = '<form id="rank-form" class="routeform"><label>性别 <select id="rank-g" name="g">' +
      ['男性', '女性'].map((x) => '<option value="' + x + '"' + (x === G ? ' selected' : '') + '>' + x + '</option>').join('') + '</select></label>' +
      '<label>门派 <select id="rank-f" name="f"><option value="">（不指定）</option>' +
      fams.map((x) => '<option value="' + esc(x) + '"' + (x === cur ? ' selected' : '') + '>' + esc(x) + '</option>').join('') + '</select></label>' +
      '<button class="btn">看这一套</button></form>';
    const tierTable = (rows, title) => rows.length ? '<h3>' + esc(title) + '</h3><table class="verify"><tbody>' +
      rows.map((t) => '<tr><td class="n">' + esc(t.need) + '</td><td>' + esc(t.text) + '</td></tr>').join('') + '</tbody></table>' : '';
    let h = '<h2>名号</h2><div class="muted">游戏里 <code>look</code> 一个人，头顶那个【…】就是这套规则算出来的（源码 <code>' + RANK_SRC + '</code>）。' +
      '先看是不是擂台前三，再看正气/邪气落在哪一档；门派有专属称号的，档位之内再按门派细分。这里全是源码原文，没有推测。</div>';
    h += '<div class="cards2">' + R.fight.map((f) => '<div class="c2"><b>' + esc(f.text) + '</b><span>fight_rank = ' + f.rank + '（擂台赛名次）</span></div>').join('') + '</div>';
    h += famSel;
    h += tierTable(d.tiers, G + '通用阶梯：按正气（shen）和 PK 数分档');
    if (cur) h += tierTable(d.fams[cur], cur + '专属：档位内按等级细分的称号');
    else if (fams.length) h += '<h3>有专属称号的门派</h3><div class="muted">这些门派在通用阶梯之内还有自己的一串称号：' + fams.map((k) => '<a class="tag" href="#/rank?g=' + enc(G) + '&f=' + enc(k) + '">' + esc(k) + '（' + d.fams[k].length + ' 档）</a>').join(' ') + '</div>';
    if (d.classes.length) h += tierTable(d.classes.map((c) => ({ need: c.cls + (c.need ? ' · ' + c.need : ''), text: c.text })), '门派没有专属称号时，按身份（class）兜底');
    // 称呼三套
    const call = (key, title, desc) => {
      const rows = R[key] || [];
      if (!rows.length) return '';
      return section(title, '<div class="muted">' + esc(desc) + '</div><table class="verify"><tbody>' +
        rows.map((r) => '<tr><td class="n">' + esc(r.who) + '</td><td>' + r.tiers.map((t) => '<span class="muted">' + esc(t.need) + '</span> → <b>' + esc(t.text) + '</b>').join('<br>') + '</td></tr>').join('') + '</tbody></table>');
    };
    h += call('respect', '别人怎么叫你（respect）', 'NPC 客气的时候对你的称呼，跟性别、年龄、身份有关。');
    h += call('rude', '骂人的时候怎么叫（rude）', '打起来或者得罪人时，NPC 嘴里蹦出来的称呼。');
    h += call('self', '你怎么自称（self）', 'NPC 自报家门时的自称。');
    h += '<p class="muted">称号来源：<code>' + RANK_SRC + '</code>、<code>query_respect</code>、<code>query_rude</code>、<code>query_self</code>。</p>';
    return h;
  }

  // 物品页：如果这件东西带 needle/level，说明它是冲脉用的丹药，直接给出能冲到第几穴
  function merOfItem(id) {
    const M = D.mer;
    if (!M || !M.pills) return '';
    const p2 = M.pills.find((x) => x.id === id);
    if (!p2) return '';
    return '<p>这是冲奇经八脉时用的辅助丹药，品级 <b>' + p2.lvl + '</b>，能一路冲到第 <b>' + p2.lvl + '</b> 个穴位。' +
      '已经通了的穴位数量不能超过它，所以一颗丹能撑一段路。</p>' +
      '<p><a class="tag" href="#/meridian">看经脉和冲脉规则</a>　用法：<code>beat 经脉名 with ' + esc(p2.name) + '</code></p>';
  }

  // ---------- 帮会 / 同盟 ----------
  function orgPage() {
    const o = D.org;
    if (!o) return '<h2>帮会</h2><p class="muted">这版数据里没解析到帮会。</p>';
    const rm = (id) => (D.rooms && D.rooms[id]) ? '<a href="#/room/' + enc(id) + '">' + esc(D.rooms[id].name || id) + '</a>' : '<code>' + esc(id) + '</code>';
    const it = (id) => (D.items && D.items[id]) ? '<a href="#/item/' + enc(id) + '">' + esc(D.items[id].name || id) + '</a>' : '<code>' + esc(id) + '</code>';
    let h = '<h2>帮会与同盟</h2><div class="muted">帮会是能玩的；<b>同盟（结义）在源码里根本没做完</b>——下面把两边都写清楚，包括哪些命令现在按不出来。</div>';

    h += section('建一个帮会', '<table class="verify"><tbody>' +
      '<tr><td class="n">去哪</td><td>' + rm(o.create.room) + '（扬州广场西北），玩家流程是 <code>banghui create</code></td></tr>' +
      '<tr><td class="n">花多少</td><td><b>' + o.create.yuanbao + ' 元宝</b>，从发起人身上扣</td></tr>' +
      '<tr><td class="n">几个人</td><td>至少 <b>' + o.create.team + ' 人</b>组队，而且队友必须都在同一个房间、都还没帮会，只有队长能按下确认</td></tr>' +
      '<tr><td class="n">名字</td><td>' + o.create.nameMax + ' 个字以内，还要过名字合法性检查</td></tr>' +
      '<tr><td class="n">结果</td><td>同行的人都挂上「元老」，发起人是「帮主」，频道播一句「歃血为盟」</td></tr>' +
      '</tbody></table>');

    h += section('职位和权限', '<table class="verify"><thead><tr><th>职位</th><th>能做什么</th></tr></thead><tbody>' +
      '<tr><td><b>帮主</b></td><td>审批入帮、踢人、任命、改公告、发起帮战、解散（成员只剩自己时才行）</td></tr>' +
      '<tr><td><b>副帮主</b></td><td>审批入帮、踢人、发起帮战</td></tr>' +
      '<tr><td><b>元老</b></td><td>建帮时一起组队的人自动拿到；也能审批入帮</td></tr>' +
      '<tr><td><b>长老</b></td><td>帮主任命出来的称谓；副帮主有人数上限，满了会退成长老</td></tr>' +
      '<tr><td><b>帮众</b></td><td>申请入帮、看信息、自己脱离（<code>banghui quit</code> 要按两次确认）</td></tr>' +
      '</tbody></table>');

    h += section('等级怎么算', '<p>' + esc(o.level.formula) + '。源码里是 <code>update_blv()</code> 按帮会经验自动算。</p>' +
      '<table><thead><tr><th class="n">等级</th><th class="n">要多少帮会经验</th><th>这一级的兑换清单</th></tr></thead><tbody>' +
      o.level.thresh.map((t) => '<tr><td class="n">' + t.level + '</td><td class="n">' + t.exp.toLocaleString() + '</td><td>' +
        (o.shop[t.level] ? o.shop[t.level].length + ' 件（见下表）' : '—') + '</td></tr>').join('') +
      '</tbody></table>');

    const lvs = Object.keys(o.shop).map(Number).sort((a, b) => a - b);
    if (lvs.length) {
      const flat = lvs.reduce((a, lv) => a.concat(o.shop[lv]), []);
      const gone = flat.filter((x) => !x.exists).length;
      h += section('贡献度能换什么（按帮会等级解锁）',
        '<p class="muted">清单从源码 <code>lista/listb/listc/listd</code> 四张表读出来，一共 ' + flat.length + ' 件。' +
        '<b>但兑换命令 <code>banghui dhlist</code> 现在被整段注释掉了</b>；而且这 ' + flat.length + ' 件里有 <b>' + gone + ' 件的物品文件在 mudlib 里已经不存在</b>' +
        '（<code>new()</code> 会直接失败），只剩 ' + (flat.length - gone) + ' 件还在。两重原因叠在一起，这条路现在是死的。</p>' +
        '<table class="verify"><thead><tr><th class="n">帮会等级</th><th>物品</th><th class="n">贡献度</th><th>现在能换吗</th></tr></thead><tbody>' +
        lvs.map((lv) => o.shop[lv].map((x, i) => '<tr>' + (i === 0 ? '<td class="n" rowspan="' + o.shop[lv].length + '">' + lv + ' 级</td>' : '') +
          '<td>' + (x.name ? (x.exists ? it(x.id) : esc(x.name)) : '<code>' + esc(x.id.split('/').pop()) + '</code>') +
          (x.name && x.exists ? '' : ' <span class="muted">' + esc(x.id) + '</span>') + '</td>' +
          '<td class="n">' + x.pt + '</td><td>' + (x.exists ? '<span class="muted">文件还在，但命令关着</span>' : '<span class="muted">文件已不存在</span>') + '</td></tr>').join('')).join('') + '</tbody></table>');
    }

    h += section('帮战', '<table class="verify"><tbody>' +
      '<tr><td class="n">谁能发起</td><td>帮主或副帮主，命令 <code>banghui attack &lt;对方帮会&gt;</code></td></tr>' +
      '<tr><td class="n">条件</td><td>对方<b>必须已经有驻地</b>，自家帮会储备要 ≥ <b>' + o.war.chubei.toLocaleString() + '</b></td></tr>' +
      '<tr><td class="n">结果</td><td>把自家帮会名记进对方的「被打」名单，等对方接</td></tr>' +
      '</tbody></table>');

    if (o.deadCmds && o.deadCmds.length) {
      const uniq = [...new Set(o.deadCmds)];
      h += section('这些命令源码里被注释掉了（按不出来）', '<p><code>banghui</code> 有整段命令被 <code>/* */</code> 关掉了，' +
        '按下去没有反应也不报错，很容易以为是自己打错：</p><p>' +
        uniq.map((c) => '<code>banghui ' + esc(c) + '</code>').join('　') + '</p>' +
        '<p class="muted">其中「捐献（gx）」原本是拿钱庄存款换贡献度和帮会经验，关了以后帮会经验没有正常来源，等级也就停在 1 级。</p>');
    }

    h += section('同盟（结义）为什么玩不了', '<table class="verify"><tbody>' +
      '<tr><td class="n">命令</td><td><code>team swear &lt;名字&gt;</code>，在队伍里发起，全队同意后结盟</td></tr>' +
      '<tr><td class="n">门槛</td><td>经验 ≥ ' + (o.league.exp || '10000') + '、名字 ≤ ' + (o.league.nameMax || '10') + ' 字、队长发起</td></tr>' +
      '<tr><td class="n">实际</td><td>命令第一行就是 <code>if (!wizardp(me)) return "稍后开放！！！"</code>——' +
        (o.league.wizardOnly ? '<b>普通玩家直接被挡</b>' : '') + '；它要求的房间 <code>' + esc(o.league.room) + '</code> ' +
        (o.league.roomExists ? '存在' : '<b>在源码里根本不存在</b>') + '</td></tr>' +
      '<tr><td class="n">做了一半的东西</td><td>声望上限 ' + (+(o.league.fameCap || 0)).toLocaleString() + '、仇人上限 ' + (o.league.hatredCap || '100') +
        ' 人、逐日声望快照、背叛一次扣 10% 声望——逻辑都写了，就是没有入口</td></tr>' +
      '</tbody></table><p class="muted">结论：想组固定队只能用 <code>team</code> 和好友，同盟这一层别指望。</p>');

    h += '<p class="muted">数据来源：<code>cmds/usr/banghui.c</code>、<code>adm/daemons/banghuid.c</code>、<code>adm/daemons/leagued.c</code>、<code>cmds/std/team/swear.c</code>。</p>';
    return h;
  }

  // ---------- 买卖与货币：钱怎么换、东西卖给谁 ----------
  // 当铺那条线在源码里是断的（每间当铺的 set("objects") 都被注释掉，F_DEALER 的五个函数又是空壳），
  // 所以这一页的重点是「别去当铺」：把三条真能换钱的路和它们各自的手续费写清楚。
  // ---------- 铸造：从一块原料到一件只写着你名字的兵器 ----------
  function forgePage() {
    const F = D.forge;
    if (!F || !F.types || !F.types.length) return '<h2>铸造</h2><p class="muted">这版数据里没解析到铸造流程。</p>';
    const n2 = (x) => Number(x).toLocaleString('en-US');
    const lvName = ['', '一级', '二级', '三级', '四级', '五级', '六级', '七级', '八级', '九级'];
    const ATT = { weapon: '兵器', armor: '防具' };
    const ATTR = { iron: '铁', steel: '钢', silk: '丝', 'magic stone': '灵石' };
    const PROPTXT = {
      parry: '拆招 armour_prop/parry = 防御/15+1',
      armor: '护体 armour_prop/armor = 防御',
      dodge: '轻功 armour_prop/dodge = 防御/10+1',
      hand: '手法 +10', strike: '掌法 +10', claw: '爪法 +10', finger: '指法 +10',
      unarmed_damage: '拳脚伤害 = 防御',
    };
    const propText = (t) => {
      const keys = t.prop.filter((k) => k !== 'armor_prop');
      if (!keys.length) return '—';
      const per6 = keys.filter((k) => !PROPTXT[k]);
      const named = keys.filter((k) => PROPTXT[k]);
      const parts = [];
      if (per6.length > 6) parts.push('所有兵器武功 + 防御/6+1（' + per6.length + ' 种）');
      else if (per6.length) parts.push(per6.map((k) => esc(k) + ' + 防御/6+1').join('、'));
      if (named.length) parts.push(named.map((k) => PROPTXT[k]).join('、'));
      return parts.join('、');
    };
    const pointOf = (mat, t) => Math.floor(mat.pp * t.pct / 100);
    const dmgOf = (p) => p / 2;
    const searchFiles = new Set((F.search || []).flatMap((b) => (b.items || []).map((i) => String(i.file || '').replace(/\.c$/, ''))));

    let h = '<h2>铸造</h2><div class="muted">在苏州城外的铸剑室，把一块原料交给莫邪，付钱、选个类型、起个名字，干将就给你打一件只写着你名字的兵器或防具。' +
      '新打出来的是「胚子」：初始一级、点数就是它的底子，之后要么自己打怪往上喂（<a href="#/gem">宝石与神器</a>里写了强化、圣化、浸入、镶嵌四步），要么就这样用。</div>';

    h += section('怎么走到铸剑室',
      '<table class="verify"><tbody>' +
      '<tr><td class="n">路线</td><td>苏州城 <code>青石官道</code> → <code>东</code> 小径 → <code>东</code> 铸剑室（<code>/d/item/xiaowu</code>）</td></tr>' +
      '<tr><td class="n">一步到位</td><td><code>goto /d/item/xiaowu</code></td></tr>' +
      '<tr><td class="n">屋里是谁</td><td>莫邪（报价、收钱、问你要打什么）、干将（动手打、让你命名）。两个都不在就没法做——莫邪会直接说「干将呢？他不在，没办法做了…你改天再来吧。」</td></tr>' +
      '<tr><td class="n">实测</td><td>房间描述「屋角有一个炉子，里面燃着熊熊火光」；进屋莫邪会说「你好，你是想打造道具吗？」，头顶菜单直接给出 <code>武器命名</code>／<code>设定描述</code>／<code>装上描述</code>／<code>放下描述</code>／<code>结束设定</code></td></tr>' +
      '</tbody></table>');

    h += section('第一步 弄一块原料：能挖到，也能买',
      '<p class="muted">只有带 <code>power_point</code>（点数）和 <code>material_attrib</code>（材质）的东西能打。同一个名字在不同文件里点数还不一样，下面按点数从高到低排。</p>' +
      '<table class="verify"><thead><tr><th>原料</th><th>点数</th><th>材质</th><th>莫邪报价</th><th>从哪来</th></tr></thead><tbody>' +
      F.mats.map((m) => {
        const key = m.file.replace(/\.c$/, ''), it = D.items[key];
        const noSrc = it && !hasSource(it, key) && !(it.orig || []).length;
        let from;
        if (mallBuyable(key)) from = '商城 ' + n2(m.yuanbao) + ' 元宝';
        else if (it && (it.sold || []).length) from = '商店有卖' + (searchFiles.has(key) ? '，也能挖（<code>search</code>）' : '');
        else if (searchFiles.has(key)) from = '挖（<code>search</code>）';
        else if (noSrc) from = '资料里没查到来源，见<a href="#/gap">缺口说明</a>';
        else if (it && (it.orig || []).length) from = '任务/活动里给（源码引用，点物品页看）';
        else from = '资料里没查到来源，见<a href="#/gap">缺口说明</a>';
        return '<tr><td><b>' + (it ? itemLink(key, m.name) : esc(m.name)) + '</b>' + (m.alias ? ' <span class="muted">' + esc(m.alias.split('/')[0]) + '</span>' : '') + '</td>' +
          '<td class="n">' + m.pp + '</td><td>' + esc(ATTR[m.attrib] || m.attrib) + '</td>' +
          '<td class="n">' + m.quote + ' 两黄金</td>' +
          '<td>' + from + '<div class="muted">' + esc(m.file) + '</div></td></tr>';
      }).join('') +
      '</tbody></table>' +
      '<h3>挖：<code>search</code></h3>' +
      '<p class="muted">只在户外能挖。每轮消耗气血和精神各 25 点，最多挖 6 轮就放弃；找到东西的机率按阅历算：<code>sum = 阅历 >> 7</code>（最大 30），判定 <code>if (random(sum + 100) &lt; 93) return 0;</code>，' +
        '所以阅历 0 时 7%、满 30 时约 28%，同一个房间挖过还会往下扣（<code>been/searched</code>）。找到时一次给 1–5 件。</p>' +
      '<table class="verify"><thead><tr><th>江湖阅历</th><th>能挖到什么（按权重排前几位）</th></tr></thead><tbody>' +
      F.search.map((b) => '<tr><td class="n">' + (b.lt ? b.lt + ' 以下' : b.lt === 0 ? '1 万以上' : '—') + '</td><td>' +
        b.items.slice(0, 8).map((i) => esc(i.name || i.file) + ' <span class="muted">' + (i.p * 100).toFixed(1) + '%</span>').join('、') +
        (b.items.length > 8 ? ' …' : '') + '</td></tr>').join('') +
      '</tbody></table>' +
      '<p class="muted">阅历越高，铜钱和伤药越少、兵器越多；<code>百炼精铁</code>（30 点）和 <code>缠魂丝</code>（35 点）在每一档都只有 1000 的权重，属于难挖的。房间还可以用 <code>search_objects</code> 加自己的掉落、用 <code>no_search</code> 把某些东西按阅历锁掉。</p>');

    h += section('第二步 报价，付钱',
      '<table class="verify"><tbody>' +
      '<tr><td class="n">先问价</td><td><code>show &lt;原料&gt;</code>：只报价，不交东西。莫邪会说「这种原料打造道具，只需要 N 两黄金」</td></tr>' +
      '<tr><td class="n">价钱</td><td>点数 × 2 + 10，单位<b>两黄金</b>（1 两黄金 = 1 万文）。所以百炼精铁 70 两黄金、寰宇天晶 610 两黄金</td></tr>' +
      '<tr><td class="n">怎么付</td><td>把原料和钱一起给莫邪（<code>give</code>）。钱不够她不收：「本店开张一千多年来，还没有打过折扣。」</td></tr>' +
      '<tr><td class="n">等太久</td><td>给了原料 30 秒不付钱，她就把原料还你（<code>time_out</code>）；打造过程中人走了，胚子直接销毁，「恕不退款」</td></tr>' +
      '</tbody></table>');

    h += section('第三步 选类型：18 种，点数按比例折算',
      '<p class="muted">付钱后莫邪列出可以打的类型（原料可以用 <code>can_make</code>／<code>not_make</code> 限制范围），你回答 <code>answer &lt;类型&gt;</code>。' +
      '点数是「原料点数 × 比例」，重量是「原料重量 × 分量」，剩下的肉搏/防御属性由类型自带的 <code>prop</code> 决定。</p>' +
      '<table class="verify"><thead><tr><th>类型</th><th>类别</th><th>继承</th><th>单位</th><th>分量</th><th>点数比例</th><th>额外属性</th></tr></thead><tbody>' +
      F.types.map((t) => '<tr><td><b>' + esc(t.key) + '</b></td><td>' + esc(ATT[t.type] || t.type) + '</td><td><code>' + esc(t.stype) + '</code></td>' +
        '<td>' + esc(t.unit) + '</td><td class="n">' + t.wscale + '%</td><td class="n">' + t.pct + '%</td><td>' + propText(t) + '</td></tr>').join('') +
      '</tbody></table>' +
      '<p class="muted">「铁掌」「指套」都是 <code>hands</code>，只是额外属性不同；「护甲」的点数只算 80%，但会按防御给你拆招和护体。</p>');

    h += section('第四步 帮忙添一把火：用最大内力换品质',
      '<table class="verify"><tbody>' +
      '<tr><td class="n">什么时候</td><td>干将在炉子前动手、你在旁边等着的时候，会给你一次机会（<code>help</code>／<code>帮助</code>）</td></tr>' +
      '<tr><td class="n">门槛</td><td>当前内力和最大内力都要 ≥ 200，否则「你感到内力枯竭」，这次白费</td></tr>' +
      '<tr><td class="n">换来什么</td><td>点数 ×1.2（<code>item/point * 6 / 5</code>），代价是<b>最大内力永久 −200</b></td></tr>' +
      '<tr><td class="n">能做几次</td><td>一次。用过就 <code>delete_temp("item/can_help")</code></td></tr>' +
      '</tbody></table>' +
      '<p class="muted">算不算划算：200 点最大内力换 20% 点数，点数 300 的寰宇天晶多出 60 点；点数 30 的百炼精铁只多 6 点，不值。</p>');

    h += section('第五步 起名字、写描述、收工',
      '<table class="verify"><tbody>' +
      '<tr><td class="n">必须做</td><td><code>name &lt;中文名&gt; &lt;英文id&gt;</code>：中文名最长 14 字（可以带颜色），英文 id 最长 8 位（不能带颜色）</td></tr>' +
      '<tr><td class="n">不行的名字</td><td>英文 id 不能和你自己的 id 一样，也不能和已经打过的重名；中文会过滤 <code>你/我/他/她/它/爸/妈/爷/屎/尿/粪</code> 这些词</td></tr>' +
      '<tr><td class="n">可选的</td><td><code>desc</code> 描述、<code>wieldmsg</code> 装上的话、<code>unwieldmsg</code> 收起的话；不写就套默认的（「$N一声清啸，抖出一柄$n」）</td></tr>' +
      '<tr><td class="n">收工</td><td><code>finish</code>／<code>完成</code>，再 <code>y</code> 确认，干将把东西交给你。名字会刻在柄上：<code>某某(玩家id)</code></td></tr>' +
      '<tr><td class="n">成品长什么样</td><td>一句话描述是「这是由&lt;原料名&gt;炼制而成的一&lt;单位&gt;&lt;类型&gt;。」，下面接你写的描述，末行刻名字</td></tr>' +
      '</tbody></table>');

    h += section('点数到底值多少：伤害和防御',
      '<table class="verify"><tbody>' +
      '<tr><td class="n">兵器伤害</td><td><code>apply_damage() = 等级 × (点数/2) / 25000 + 点数/2</code>，刚打出来 owner 里没人，等级为 0，所以就是<b>点数的一半</b></td></tr>' +
      '<tr><td class="n">防具防御</td><td><code>apply_armor() = 等级 × 点数 / 25000 + 点数</code>，同样刚做出来就是点数本身</td></tr>' +
      '<tr><td class="n">等级怎么涨</td><td>等级看 <code>owner</code> 里所有人贡献的经验总和（除以 100 再比 <code>levels[]</code>）：' + (F.tiers || []).slice(1).map((t) => lvName[t.lv] + ' ' + n2(t.sum)).join('、') + '</td></tr>' +
      '</tbody></table>' +
      '<table class="verify"><thead><tr><th>用这块原料打一把剑</th><th>点数</th><th>刚出炉伤害</th><th>喂到九级伤害</th></tr></thead><tbody>' +
      F.mats.filter((m, i, a) => a.findIndex((x) => x.name === m.name) === i).slice(0, 8).map((m) => {
        const p = pointOf(m, F.types.find((t) => t.key === '剑'));
        return '<tr><td>' + esc(m.name) + '</td><td class="n">' + p + '</td><td class="n">' + dmgOf(p) + '</td><td class="n">' +
          Math.floor(25000 * (p / 2) / 25000 + p / 2) + '</td></tr>';
      }).join('') + '</tbody></table>');

    h += section('开光：让这件东西能存下来、能召唤',
      '<p class="muted">干将交货时会提一句「只有开光后的装备才可以保存并召唤(summon)，隔壁的张天师提供开光服务」。</p>' +
      '<table class="verify"><tbody>' +
      '<tr><td class="n">谁做</td><td><code>d/item/npc/zhang.c</code>（张天师），收 ' + F.zhang.feeText + '</td></tr>' +
      '<tr><td class="n">条件</td><td>是打造出来的（<code>is_item_make()</code>）、主人是你、并且等级还是一级（<code>weapon_level() == 1</code>）；开过的不再开</td></tr>' +
      '<tr><td class="n">效果</td><td>把东西记进 <code>can_summon/&lt;id&gt;</code>，之后能保存、能 <code>summon</code> 召回</td></tr>' +
      '<tr><td class="n">现状</td><td><b>' + (F.zhang.placed ? '张天师在游戏里能遇到' : '整个 mudlib 没有任何房间放张天师') + '</b>' +
        (F.zhang.placed ? '' : '——文件在、服务写得完整，但没有一个房间 clone 他，所以现在打出来的兵器都是「未开光」，只能用和强化，想保存召唤得等有人把这个 NPC 摆出来') + '</td></tr>' +
      '</tbody></table>');

    h += section('做完之后',
      '<div class="muted">' +
      '<p>· 想往上堆：先自己打怪或喂金砂把等级喂上去，再按 <a href="#/gem">宝石与神器</a> 的圣化 → 浸入 → 镶嵌走，最后能镶一颗宝石；摘下来时宝石会碎。</p>' +
      '<p>· 不想要了：找干将 <code>discard</code> 销毁，文件也会一起清掉。</p>' +
      '<p>· 打坏了：生成档案失败会写「无法生成档案，请通知巫师处理。」，这时东西不会给你。</p>' +
      '</div>');

    h += section('源码里对不上的地方',
      '<table class="verify"><thead><tr><th>现象</th><th>说明</th></tr></thead><tbody>' +
      '<tr><td>同名原料点数差一倍</td><td><code>d/beijing/npc/obj/stone.c</code> 的补天石是 200 点，<code>d/item/obj/butian.c</code> 只有 100 点；<code>stone2.c</code> 的冰蚕丝 250 点，<code>tiancs.c</code> 只有 100 点。挖到哪种看你运气</td></tr>' +
      '<tr><td>缠魂丝也能买</td><td>35 点、丝质，元宝商城没有卖，但 NPC 商店里能买到（见上表）；挖的话五个档次里都只有 1000 权重</td></tr>' +
      '<tr><td>帮工只有一次</td><td><code>can_help</code> 用完就删，靠重进房间也刷不回来</td></tr>' +
      '<tr><td>张天师没人摆</td><td>开光代码完整，但没有任何房间放这个 NPC，等于开光入口丢了</td></tr>' +
      '</tbody></table>');

    h += '<p class="muted">出处：<code>adm/npc/moye.c</code>（报价、类型表、30 秒退料）、<code>adm/npc/ganjiang.c</code>（生成道具文件、命名规则、帮工、开光提示）、<code>cmds/std/search.c</code>（挖矿档位）、<code>feature/itemmake.c</code>（等级与伤害/防御公式）、<code>d/item/npc/zhang.c</code>（开光）。</p>';
    return h;
  }

  // ---------- 指令手册：188 条玩家命令，用法从源码 @HELP 里抄 ----------
  function stealPage() {
  const S = D.steal || {};
  const n2 = (x) => Number(x || 0).toLocaleString('en-US');
  const skillOf = (id) => (D.skills && D.skills[id] && D.skills[id].name) || id;
  return '<h2>偷窃：从 NPC 身上摸东西</h2>' +
    '<p class="lead">源码里这条路只对 NPC 开一条缝——<b>玩家之间根本不允许偷</b>，命令会直接回你「禁止向玩家偷窃物品」。真正能得手的是野外的 NPC：先看成功率，再看被发现之后打不打得过。</p>' +
    section('先说清楚三件事', '<ul class="tight">' +
      '<li>对象只能是 NPC：<code>if (userp(victim)) return notify_fail("禁止向玩家偷窃物品。");</code> 所以「偷玩家」在这是死路。</li>' +
      '<li>房间要允许：<code>no_fight</code> 或 <code>no_steal</code> 的房间一律「这里禁止行窃」。客栈、门派内堂大多禁偷。</li>' +
      '<li>不能是尸体、不能是正在比武的人（<code>query_competitor()</code>），也不能偷巫师。</li>' +
      '</ul>') +
    section('怎么下手', '<p>命令只有一种写法：<code>' + esc(S.cmd || 'steal <物> from <人>') + '</code>。只写 <code>steal <人></code> 而不指定东西时，会从对方身上的随机一件下手。</p>' +
      '<ul class="tight">' +
      '<li>下手前要求：精神 ≥ ' + n2(S.minJing) + '；身上背着的东西少于 ' + n2(S.maxCarry) + ' 件（满了会说「眼看你就要得手，可惜身上的东西太多」）。</li>' +
      '<li>按下命令后不是立刻出结果：<code>start_call_out(…, ' + n2(S.delay) + ')</code> —— 有 ' + n2(S.delay) + ' 秒「不动声色地慢慢靠近」的窗口，这期间对方走开、东西被拿走，都会白忙。</li>' +
      '<li>坐骑摸到了会老实放手；标了 <code>no_steal</code> 的东西摸到也不敢下手；太重背不动同样只能放弃。</li>' +
      '</ul>') +
    section('成功率怎么算', '<p>两个数相抵：<code>sp</code> 是你的手快，<code>dp</code> 是对方的警觉。</p>' +
      '<table class="verify"><thead><tr><th>两边</th><th>算法</th></tr></thead><tbody>' +
      '<tr><td>sp（你）</td><td>' + esc(skillOf('stealing')) + ' 等级 × ' + n2(S.spSkill) + ' − 偷窃次数 × ' + n2(S.spThief) + '；<b>丐帮</b>倍率换成 × ' + n2(S.spGai) + '</td></tr>' +
      '<tr><td>dp（对方）</td><td>目标精神 × ' + n2(S.dpJing) + ' ＋ 物品重量 ÷ ' + n2(S.dpWeight) + '</td></tr>' +
      '<tr><td>对方在打架</td><td>dp × ' + n2(S.dpFight) + '</td></tr>' +
      '<tr><td>东西穿在身上</td><td>dp × ' + n2(S.dpEquip) + '（这就是为什么偷和尚的袈裟比偷他包里的干粮难得多）</td></tr>' +
      '</tbody></table>' +
      '<p>判定是 <code>random(sp + dp) &gt; dp</code> 才算得手——也就是成功率约 <code>sp / (sp + dp)</code>。偷得越多，<code>thief</code> 计数越大，sp 每次被扣 ' + n2(S.spThief) + ' 点，所以老贼也会越来越不好使。</p>') +
    section('得手拿到什么', '<ul class="tight">' +
      '<li>' + esc(skillOf('stealing')) + ' 熟练度 + random(你的悟性)，潜能最多 +1，实战经验 +' + n2(S.getExp) + '。</li>' +
      '<li>精神 −' + n2(S.getJing) + '；偷窃次数 +1（这既是记录也是负担）。</li>' +
      '<li>有 <code>random(sp) &lt; dp / 2</code> 的概率被旁人看见：「你看到某人鬼鬼祟祟地从某人身上偷走了一…」。</li>' +
      '</ul>') +
    section('失手付什么代价', '<ul class="tight">' +
      '<li>如果 <code>random(sp) &gt; dp / 2</code>，只是对方一转头、你把手缩回去——<b>没被发现，也没有惩罚</b>。</li>' +
      '<li>否则会被当场抓住：NPC 直接 <code>kill_ob</code> 跟你动手，精神 −' + n2(S.failJing) + '~' + n2(S.failJing + S.failJingRand - 1) + '，忙 ' + n2(S.failBusy) + ' 秒，偷窃次数同样 +1。</li>' +
      '<li>所以低等级去摸高精神、穿装备的 NPC，大概率是「被发现 + 挨打」。</li>' +
      '</ul>') +
    section('偷窃这门功怎么学', '<p>只有丐帮能正式拜师：空空儿的 <code>recognize_apprentice</code> 只认 <b>' + esc(skillOf('stealing')) + '、begging、checking</b> 三门，其它武功「左右看看，好像没有听见」。他本人的 ' + esc(skillOf('stealing')) + ' 是 ' + n2(S.teacherSkill) + ' 级。</p>' +
      '<p>顺带一提，空空儿对非丐帮、没练过道学、悟性不超过 30 的玩家会随机「顺手牵羊」——这大概是最容易亲身体会到偷窃机制的地方。</p>') +
    section('thief 会自己消，但很慢', '<p>角色 <code>reset()</code> 时 <code>if (query("thief") > 0) add("thief", -1)</code>，一次只掉 1 点；而 <code>thief &gt; ' + n2(S.thiefRank) + '</code> 会把头顶称号写成「惯窃」——名号页那一栏就是看这个数。</p>') +
    section('出处', '<p class="muted">' + (S.files || []).map((f) => '<code>' + esc(f) + '</code>').join('、') + '</p>');
}

function changesPage() {
    const F = D.diff;
    if (!F || !F.counts) return '<h2>版本变化</h2><p class="muted">这版数据里没带差异报告（构建时没找到上一版数据或快照）。</p>';
    const KN = { skills: '武功', npcs: '人物', items: '物品', rooms: '地点' };
    const n2 = (x) => Number(x).toLocaleString('en-US');
    const when = (s) => {
      const t = Date.parse(s);
      if (isNaN(t)) return s || '—';
      const d = new Date(t);
      return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0') + ' ' + String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
    };
    const delta = (x) => (x > 0 ? '<b class="up">+' + n2(x) + '</b>' : x < 0 ? '<b class="down">−' + n2(-x) + '</b>' : '<span class="muted">没变</span>');

    let total = 0;
    for (const k of Object.keys(KN)) {
      const c = F.counts[k];
      if (!c) continue;
      total += c.added + c.removed + c.renamed;
    }

    const SRC = {
      local: '上一次本地构建留在 <code>site/wiki/zjmud.json</code> 的包',
      snapshot: '仓库里提交的快照 <code>web/wiki/snapshot.json</code>',
      live: '线上那一版（<code>zjmud.catalog.json</code> + <code>zjmud.index.json</code>）',
    };
    const srcNote = SRC[F.baseFrom] || '仓库里提交的快照';
    let h = '<h2>版本变化</h2><div class="muted">这一版的数据（' + esc(when(F.made)) + '）和上一版（' + esc(when(F.base) || '线上') + '）比，多了什么、少了什么、哪些改了名。基准是' + srcNote + '。</div>'
      + (F.renameSkipped ? '<p class="muted">这一版的基准是线上的名字目录，里面没有「名字是随机取的吗」这个标记，所以只比总量与新增/删除，<b>改名不参与对比</b>；地点明细线上也没有，只比总数。</p>' : '');

    h += section('四类条目的数量',
      '<table class="verify"><tbody>' +
      Object.keys(KN).filter((k) => F.counts[k]).map((k) => {
        const c = F.counts[k];
        return '<tr><td class="n">' + KN[k] + '</td><td>' + n2(c.before) + ' → ' + n2(c.after) + '（' + delta(c.after - c.before) + '）' +
          '<span class="muted">　新增 ' + n2(c.added) + '　删除 ' + n2(c.removed) + '　改名 ' + n2(c.renamed) + '</span></td></tr>';
      }).join('') +
      '</tbody></table>' +
      (F.randSkipped ? '<p class="muted">另外有 ' + n2(F.randSkipped.npcs || 0) + ' 个人物、' + n2(F.randSkipped.items || 0) + ' 件物品的名字是源码里用 <code>random()</code> 现取的（镖师、秘籍簿、碎宝石之类），每次构建都可能不同，改名对比里直接跳过它们。</p>' : ''));

    if (!total) {
      h += section('明细', '<p class="muted">这一版和上一版完全一样：没有新增、删除或改名的条目。</p>');
    } else {
      for (const k of Object.keys(KN)) {
        const c = F.counts[k];
        if (!c || !(c.added + c.removed + c.renamed)) continue;
        const rows = [];
        for (const id of (F.added[k] || [])) rows.push('<tr><td class="n up">新增</td><td>' + esc(id) + '</td><td></td></tr>');
        for (const id of (F.removed[k] || [])) rows.push('<tr><td class="n down">删除</td><td>' + esc(id) + '</td><td></td></tr>');
        for (const r of (F.renamed[k] || [])) rows.push('<tr><td class="n">改名</td><td>' + esc(r.id) + '</td><td>' + esc(r.from) + ' → ' + esc(r.to) + '</td></tr>');
        const more = (c.added + c.removed + c.renamed) - rows.length;
        h += section(KN[k] + '的明细', '<table class="verify"><tbody>' + rows.join('') + '</tbody></table>' +
          (more > 0 ? '<p class="muted">还有 ' + n2(more) + ' 条没列出来（每类最多列 300 条）。</p>' : ''));
      }
    }

    h += section('这些变化怎么看',
      '<p class="muted">数据是每次构建从 mudlib 源码里重新抽的：源码里改了数字、加了 NPC、删了房间，这里就会出现对应的一行。看「删除」这一列最有用——mudlib 里删除或改名一个文件，旧链接就会失效，这时该在 <code>#/verify</code> 里补一条实测，或者确认它确实下线了。</p>');

    return h;
  }

  function penaltyPage() {
    const P = D.penalty;
    if (!P || !P.pk) return '<h2>通缉与悬赏</h2><p class="muted">这版数据里没解析到通缉规则。</p>';
    const S = (t, m) => t * P.pk.tickSec;
    const mins = (t) => {
      const sec = S(t);
      const m = Math.floor(sec / 60);
      const s = sec % 60;
      if (m < 60) return m + ' 分' + (s ? ' ' + s + ' 秒' : '钟');
      return Math.floor(m / 60) + ' 小时 ' + (m % 60) + ' 分';
    };
    const gold = (n) => n + ' 两黄金';

    let h = '<h2>通缉与悬赏</h2><div class="muted">杀了别的玩家，官府就给你记一笔「红名值」（<code>killer</code> 状态），这段时间里你退不了游戏、进不了副本，赏金越高越容易被火手判官抓进大牢。这一页把红名怎么算、悬赏怎么花、什么时候被抓、牢里怎么打点都按源码写清楚。</div>';

    h += section('怎么变成红名',
      '<table class="verify"><tbody>' +
      '<tr><td class="n">杀一个玩家</td><td><code>apply_condition("killer", ' + P.pk.ticks + ')</code>——' + P.pk.ticks + ' × ' + P.pk.tickSec + ' 秒 = <b>' + mins(P.pk.ticks) + '</b>，同时全服播报「听说官府发下海捕文书，缉拿杀人凶手…」</td></tr>' +
      '<tr><td class="n">继续杀</td><td>' + (P.pk.again ? '在前面剩下的时间上再加一次：<code>900 + 现有值</code>，所以杀得越多红得越久' : '叠加计算') + '</td></tr>' +
      '<tr><td class="n">跟侍卫动手</td><td>' + P.guards.files.length + ' 个侍卫、官兵，只要你和他们 <code>fight</code> 一下就给你 ' + P.guards.ticks + ' 点（<b>' + mins(P.guards.ticks) + '</b>）：' + P.guards.files.map((g) => esc(g.name || g.file)).join('、') + '</td></tr>' +
      '<tr><td class="n">杀红名的人</td><td>不背红名——红名者被杀时只播报「杀人凶手X被Y在<地点>就地正法了」，杀人者干净</td></tr>' +
      '<tr><td class="n">时辰</td><td>一格 = ' + P.pk.tickSec + ' 秒，所以 <code>killer</code> 的数值除 30 就是分钟数（<code>finger</code> 里直接显示「红名值：N」）</td></tr>' +
      '</tbody></table>');

    h += section('红名期间的硬限制',
      '<table class="verify"><tbody>' +
      '<tr><td class="n">不能退出</td><td><code>quit</code> 直接被拒：「你现在正在被通缉，不能正常退出游戏！」</td></tr>' +
      '<tr><td class="n">安全区照样挨刀</td><td><code>no_fight</code> 的房间对红名不设防（<code>combatd</code> 里三处判定都是「除非动手的人或挨打的人是红名」）</td></tr>' +
      '<tr><td class="n">进不了副本</td><td><code>fuben</code> 组队时检查，队里有红名就进不去</td></tr>' +
      '<tr><td class="n">回不了家</td><td>家园开了「谢绝参观」还硬闯，提示「通缉状态还敢回家？」</td></tr>' +
      '<tr><td class="n">巡捕盯着</td><td><code>clone/npc/xunbu.c</code> 这类 NPC 会专门找红名</td></tr>' +
      '</tbody></table>');

    h += section('悬赏：花钱给别人加刑期',
      '<table class="verify"><tbody>' +
      '<tr><td class="n">在哪</td><td><code>' + esc(P.bounty.room) + '</code>（扬州衙门大门），动作「悬赏通缉」，指令 <code>' + P.bounty.cmd + '</code></td></tr>' +
      '<tr><td class="n">谁能被悬赏</td><td>只列<b>当前在线且在通缉中</b>的玩家，每条后面写着「通缉时间：N 分钟」</td></tr>' +
      '<tr><td class="n">花多少</td><td>' + P.bounty.min + '–' + P.bounty.max + ' 两黄金，从钱庄存款里扣（<code>balance − 金 × 10000</code> 文）；不够就「你钱庄里没有那么多的黄金去悬赏人！」</td></tr>' +
      '<tr><td class="n">加多少</td><td>每 1 两黄金 = ' + P.bounty.ticksPerGold + ' 格 = <b>' + (P.bounty.ticksPerGold * P.pk.tickSec) + ' 秒</b>；顶格 ' + P.bounty.max + ' 两 ≈ ' + mins(P.bounty.max * P.bounty.ticksPerGold) + '</td></tr>' +
      '<tr><td class="n">没有上限</td><td>源码只做累加、不检查上限，几人合力可以把一个人顶到远超 150 分钟</td></tr>' +
      '<tr><td class="n">钱去哪了</td><td><b>没有收款人</b>：全库只有这一处扣钱，没有任何把赏金付给「抓到他的人」的代码。狱卒那句「只要犯人被带来，我保证让他把牢底坐穿」是纯气氛</td></tr>' +
      '</tbody></table>');

    h += section('红到 ' + Math.round(P.catcher.above * P.pk.tickSec / 60) + ' 分钟：捕快上门',
      '<table class="verify"><tbody>' +
      '<tr><td class="n">扫描</td><td><code>punishd</code> 每 ' + P.catcher.scan + '+random(' + P.catcher.scanJitter + ') 秒扫一遍在线玩家，把 <code>killer > ' + P.catcher.above + '</code>（≈' + (P.catcher.above * P.pk.tickSec / 60).toFixed(1) + ' 分钟）的人交给捕快</td></tr>' +
      '<tr><td class="n">谁来</td><td>火手判官张召重（<code>' + esc(P.catcher.npc) + '</code>）直接挪到你身边，说一句「你为非作歹，官府已经下了海捕文书，你就乖乖的跟我回去吧！」</td></tr>' +
      '<tr><td class="n">然后</td><td><code>catch_ob</code> 把你拎走押入 <code>' + esc(P.catcher.prison) + '</code>，全服播报「因为妄杀无辜，现已被火手判官张召重缉拿归案，押入大牢」</td></tr>' +
      '<tr><td class="n">刑期</td><td>剩下的 <code>killer / 30</code> 分钟，押进去的同时红名被清空——所以「150 分钟」只是触发抓捕，不是固定刑期</td></tr>' +
      '<tr><td class="n">注意</td><td>抓捕是「派人来抓」，不是到点瞬移；扫描间隔最长约 ' + (P.catcher.scan + P.catcher.scanJitter) + ' 秒</td></tr>' +
      '</tbody></table>');

    h += section('大牢里怎么早点出去',
      '<table class="verify"><tbody>' +
      '<tr><td class="n">环境</td><td>黑乎乎的 <code>no_fight</code> 房间，动作「打点狱卒」「查看时间」；<code>' + P.prison.cmdTime + '</code> 报「你还有…才能出去」</td></tr>' +
      '<tr><td class="n">打点</td><td><code>' + P.prison.cmdBribe + ' 现金|存款 [金]</code>，最少 ' + P.prison.minGold + ' 两黄金，现金或钱庄存款都收</td></tr>' +
      '<tr><td class="n">全款</td><td>默认金额 = 剩余秒数 ÷ ' + P.prison.goldPerTenMin + ' 两黄金，付够就直接放人（也就是 10 两金 = 100 秒刑期）</td></tr>' +
      '<tr><td class="n">部分</td><td>少给就按 1 两 = 10 秒减刑（源码 <code>leave_prison(0, cost/' + P.prison.minPerGold + ')</code>，单位是分钟），提示「你的坐牢时间缩短了 N 分钟！」；给的钱少于 10 两会先被顶回「起码也得 10 个金币才拿得出手吧」</td></tr>' +
      '<tr><td class="n">出狱</td><td>两个狱卒架出来，落在 <code>' + esc(P.prison.out) + '</code>；如果已经是鬼魂则落在死门</td></tr>' +
      '</tbody></table>');

    h += section('出处',
      '<p class="muted">通缉计时：<code>' + esc(P.src.combatd) + '</code>；悬赏：<code>' + esc(P.src.yamen) + '</code>；抓捕：<code>' + esc(P.src.punishd) + '</code>、<code>' + esc(P.src.zhang) + '</code>；大牢：<code>' + esc(P.src.prison) + '</code>、<code>clone/user/user.c</code>。红名值单位换算依据 <code>d/city/yamen.c</code> 里「1 两黄金 20 秒」与 <code>killer/30</code> 两处写法互证。</p>');

    return h;
  }

  function mountPage() {
    const M = D.mount;
    if (!M || !M.places || !M.places.length) return '<h2>车马坐骑</h2><p class="muted">这版数据里没解析到交通与坐骑。</p>';
    const G = M.gates;
    const n2 = (x) => Number(x).toLocaleString('en-US');
    const money = (v) => {
      let s = '';
      let a = v;
      if (a >= 10000) { s += (a / 10000 | 0) + ' 两金'; a %= 10000; }
      if (a >= 100) { s += (s ? '，' : '') + (a / 100 | 0) + ' 两银'; a %= 100; }
      if (a) s += (s ? '又 ' : '') + a + ' 文';
      return s || '1 文';
    };
    const T = M.train;
    const R = M.rideRules;

    let h = '<h2>车马坐骑</h2><div class="muted">江湖很大，跑腿靠两样：城里的<b>马厩</b>能花钱坐车直达别的城，路边的野兽驯服了能当<b>坐骑</b>。这一页把两套都写清楚——车费多少、谁不用付、怎么讲价、哪种动物能骑、骑上以后哪些方向走不了。</div>';

    h += section('一句话版',
      '<table class="verify"><tbody>' +
      '<tr><td class="n">坐车</td><td>进任意<b>马厩</b>，看牌子（<code>paizi</code>）知道能去哪、多少钱，然后 <code>goto 地点id</code>，比如 <code>goto beijing</code></td></tr>' +
      '<tr><td class="n">骑兽</td><td><code>ride 马</code> / <code>qi 马</code> 骑上，<code>xia</code> 下来；只能骑带 <code>ridable</code> 的活物</td></tr>' +
      '<tr><td class="n">驯兽</td><td>驭兽术 ≥ 10 级时 <code>train 野兽</code>，成功后它认你当主人，名字里带「马驴骡驼牛象狮虎豹鹿鲨雕」之一的会变成可骑</td></tr>' +
      '<tr><td class="n">带人</td><td>你驯服的跟班（非玩家、由 <code>come</code> 跟着你）会和你一起上车，2 秒后一起到</td></tr>' +
      '<tr><td class="n">实测</td><td><code>goto /d/city/majiu</code> 进屋就看见白龙马、血色马、青云马和马夫，墙上挂着【牌子】；<code>ride ziliu ma</code> 能直接骑上（<code>ride ma</code> 会先撞上马夫，因为马夫的 id 就是 <code>ma</code>），<code>xia</code> 提示「你从青云马上飞身跳下。」；<code>goto beijing</code> 上车 2 秒后「你到了北京，下了车。」</td></tr>' +
      '</tbody></table>');

    const placeOf = {};
    for (const p of M.places) placeOf[p.key] = p;
    h += section('车马行：' + M.places.length + ' 个城，' + M.links.length + ' 条线路',
      '<table class="verify"><thead><tr><th>起点</th><th>终点</th><th class="n">车费</th></tr></thead><tbody>' +
      M.links.map((l) => '<tr><td>' + esc(l.an) + '<br><span class="muted">' + esc(placeOf[l.a] ? placeOf[l.a].room : '') + '</span></td>' +
        '<td>' + esc(l.bn) + '<br><span class="muted">' + esc(placeOf[l.b] ? placeOf[l.b].room : '') + '</span></td>' +
        '<td class="n">' + money(l.pay) + '<br><span class="muted">' + l.pay + ' 文</span></td></tr>').join('') +
      '</tbody></table>' +
      '<div class="muted">车费存在 <code>adm/daemons/mapd.c</code> 的 <code>connect_info</code> 里，只写一个方向，两个马厩之间自动互通；最便宜 ' + money(Math.min(...M.links.map((l) => l.pay))) + '，最贵 ' + money(Math.max(...M.links.map((l) => l.pay))) + '。</div>');

    h += section('谁不用付钱、谁可以讲价',
      '<table class="verify"><tbody>' +
      '<tr><td class="n">全免</td><td>巫师（马夫：「原来是巫师啊，你不会飞么？」）、<b>段氏皇族</b>、年龄 ≤ ' + G.freeAge + ' 岁（「小小年纪就出来了？算了，我就不收你的钱了。」）</td></tr>' +
      '<tr><td class="n">讲价</td><td>讨价还价（<code>higgling</code>）≥ ' + G.higgle + ' 级：车费先按 <code>pay × ' + G.higgleCut + ' / (higgling + ' + G.higgleCut + ')</code> 打折，再取整到 10 文，最低 ' + G.minPay + ' 文。' + G.higgle + ' 级时约打七五折，100 级时约对折</td></tr>' +
      '<tr><td class="n">没带钱</td><td><code>player_pay</code> 直接失败，车不会来；钱不够就别急着上车</td></tr>' +
      '</tbody></table>');

    h += section('上车以后发生什么',
      '<table class="verify"><tbody>' +
      '<tr><td class="n">带人</td><td>只带<b>非玩家</b>的随从：<code>query_leader()</code> 是你、不在和你互砍的，都会被塞进同一辆车</td></tr>' +
      '<tr><td class="n">带货</td><td>车厢里的东西到站会「稀里哗啦一阵响」扔在门口，地上归位</td></tr>' +
      '<tr><td class="n">耗时</td><td>' + G.delay + ' 秒后到站，到站提示「你到了<某地>，下了车。」</td></tr>' +
      '<tr><td class="n">忙的时候</td><td>你在忙（<code>is_busy</code>）就说「什么都等你忙完了再说吧」</td></tr>' +
      '<tr><td class="n">去了不存在的</td><td>牌子没写的地方：「看清楚牌子(paizi)，上面哪里有这个地方？」</td></tr>' +
      '</tbody></table>');

    h += section('坐骑：' + M.horses.length + ' 种现成的马',
      '<table class="verify"><thead><tr><th>坐骑</th><th class="n">气血</th><th class="n">经验</th><th class="n">攻击</th><th class="n">防御</th><th class="n">伤害</th></tr></thead><tbody>' +
      M.horses.map((x) => '<tr><td>' + esc(x.name) + ' <span class="muted"><code>' + esc(x.id) + '</code></span></td><td class="n">' + x.qi + '</td><td class="n">' + n2(x.exp) + '</td><td class="n">' + x.atk + '</td><td class="n">' + x.arm + '</td><td class="n">' + x.dmg + '</td></tr>').join('') +
      '</tbody></table>' +
      '<div class="muted">这 ' + M.horses.length + ' 匹都在各城马厩里（<code>clone/horse/</code>），和车马行是同一个房间：<code>/d/city/majiu</code>、<code>/d/beijing/majiu</code> 等等。它们没有主人、也不要钱——马厩里摆着就能骑走（每个马厩各有一套，北京那三匹和扬州那三匹是不同实例）。</div>');

    h += section('骑上、骑下、骑不了',
      '<table class="verify"><tbody>' +
      '<tr><td class="n">指令</td><td><code>ride 马</code> / <code>qi 马</code> 骑上；<code>xia</code> 下来（<code>nofollow.c</code> 里写的是 <code>xia(unride)</code>）</td></tr>' +
      '<tr><td class="n">能骑什么</td><td>必须是活物（<code>living</code>）且 <code>ridable</code> 为真；否则「这个东西你也要骑？当心你的屁股！」</td></tr>' +
      '<tr><td class="n">骑的时候不能</td><td>正在战斗（「你还在战斗中！没空骑上去。」）、身上有 busy、已经骑着一头（「你已经有座骑了！」）</td></tr>' +
      '<tr><td class="n">有人守着</td><td>动物身上挂了 <code>guarded</code> 且守卫还在场，会被拦：「<某人>正守在<动物>一旁，防止任何人骑走。」</td></tr>' +
      '<tr><td class="n">骑上去</td><td>它的重量被改成 ' + R.weight + '，进你的背包，提示「你飞身跃上<马>，身手很是矫捷。」</td></tr>' +
      '<tr><td class="n">太重了</td><td>你背的东西太多、它进不了背包：「你身上带的东西太重了，无法骑到<马>身上去。」</td></tr>' +
      '<tr><td class="n">只能走八个方向</td><td>骑着的时候 <code>' + G.rideDirs.join('/') + '</code> 之外的方向一律「这个方向没法骑在座骑上过去」——进门、上楼、钻洞这类出口都得先 <code>xia</code></td></tr>' +
      '</tbody></table>');

    h += section('驯兽：把野的变成你的',
      '<table class="verify"><tbody>' +
      '<tr><td class="n">门槛</td><td>驭兽术（<code>training</code>）< ' + T.skill + ' 级直接拒绝：「你的驭兽术还不纯熟，无法训练野兽！」</td></tr>' +
      '<tr><td class="n">只能驯野兽</td><td><code>race</code> 必须是「野兽」；玩家不行（「人家也是玩家，你搞什么搞啊？」）；已经被别人驯过的不行</td></tr>' +
      '<tr><td class="n">每次代价</td><td>精神 −<code>max_jing / (training / ' + T.costDiv + ') − ' + T.costSub + '</code>，所以你精神上限越高越费</td></tr>' +
      '<tr><td class="n">成败</td><td><code>random(training + int) < random(combat_exp / ' + T.dpDiv + ') / 2</code> 就失败：野兽直接扑你（「你驭兽术不精，那东西野性不泯，冲着你就窜了过来！」），并让你忙 1 秒</td></tr>' +
      '<tr><td class="n">成功</td><td>它安静下来（态度 peace、清空仇恨），记下 <code>owner</code>／<code>owner_name</code>／<code>owner_id</code>，你还能长一点驭兽术</td></tr>' +
      '<tr><td class="n">变成坐骑</td><td>名字里带 ' + T.words.map((w) => '「' + w + '」').join('') + ' 之一的，成功后自动 <code>set("ridable", 1)</code></td></tr>' +
      '<tr><td class="n">带它走</td><td><code>come 动物</code> 跟随、<code>stay</code> 停下、<code>attack 某人</code> 放它咬人、<code>stop 动物</code> 叫停</td></tr>' +
      '</tbody></table>');

    h += section('出处',
      '<p class="muted">车马：<code>' + esc(M.src.map) + '</code>、<code>' + esc(M.src.trans) + '</code>；骑乘：<code>' + esc(M.src.ride) + '</code>、<code>' + esc(M.src.go) + '</code>；驯兽：<code>' + esc(M.src.train) + '</code>。坐骑数据：<code>clone/horse/*.c</code>。</p>');

    return h;
  }

  // ---------- 缺口说明：哪些东西源码里就查不到，为什么 ----------
  const f2 = (n) => Number(n).toLocaleString('en-US');
  function fightPage() {
    const F = D.fight;
    if (! F) return notFound();
    const n = (x) => Number(x).toLocaleString('en-US');
    const C = F.cmds || {};
    const TX = C.touxi || {}, AS = C.ansuan || {};
    return '<h2>打斗规则</h2><div class="muted">这里讲的是源码里那套判定：一招先看躲闪、再看招架，都没挡住才算打中；伤害由兵器、招式、加力、臂力和对方护甲一层层加减。<b>技能等级是三次方</b>，所以「等级差一点」在伤害上会差很多。</div>' +
      section('怎么开打：切磋、真打、偷袭、暗算', '<p>同样是对着人输入命令，结果完全不同：有的只是点到为止，有的会真的受伤，有的甚至不用和对方照面。</p>' +
        '<div class="tw"><table><thead><tr><th>指令</th><th>性质</th><th>关键条件</th><th>结果</th></tr></thead><tbody>' +
        '<tr><td><code>fight 人物</code><br><span class="muted">别名 <code>qiecuo</code></span></td><td>切磋，点到为止</td><td>对方可以拒绝（<code>accept_fight</code>）</td><td>双方 <code>fight_ob</code>，只耗体力、不会真的受伤；不会说话的 NPC 会直接转成真打</td></tr>' +
        '<tr><td><code>hit 人物</code></td><td>直接进招</td><td>不能打自己或自己的宠物；气血 ≥' + Math.round(C.qiFrac?.[0] / C.qiFrac?.[1] * 100 || 30) + '% 上限</td><td>对方会说话时记下 <code>want_kill</code> 并开打，不会说话的直接 <code>kill_ob</code>；帮助里写打到一方受伤 50% 以上为止</td></tr>' +
        '<tr><td><code>kill 人物</code></td><td>真打，会受伤</td><td>单方面就能开战；对方是玩家时，双方都要 ≥' + (C.ageMin || 18) + ' 岁、经验 ≥' + n(C.expMin || 200000) + '</td><td><code>kill_ob</code>；玩家对玩家时，没先对对方用过 <code>kill</code> 就不会真的打伤</td></tr>' +
        '<tr><td><code>touxi 人物</code></td><td>同房间偷袭</td><td>同上年龄／经验门槛；目标不能正在比武；不能是宠物或管理员</td><td>先 <code>kill_ob</code>；经验低时臂力 ×' + (TX.strMul || 4) + ' 打一下，否则连打 ' + (TX.hits || 3) + ' 下；之后忙 ' + (TX.busy || 3) + ' 秒</td></tr>' +
        '<tr><td><code>ansuan 人物 at 方向</code></td><td>隔房间暗算</td><td>精神 ≥' + (AS.jingMin || 100) + '；目标活着、能说话、不在比武、附近没有帮手；两个房间都不能禁斗或属于玩家自建</td><td>扑到目标房间打一下，臂力额外加一份；对方没防备会忙 ' + (AS.surpriseBusy?.[0] ?? 2) + '–' + (AS.surpriseBusy?.[1] ?? 5) + ' 秒；被识破会遭追杀；耗 ' + (AS.jingCost || 50) + ' 精神、忙 ' + (AS.busy || 3) + ' 秒</td></tr>' +
        '</tbody></table></div>' +
        '<h4>偷袭的加成怎么判</h4><p><code>touxi</code> 会拿 <code>random(你的实战经验)</code> 和对方经验的一半比：小于就触发「经验低的人拼命」加成，臂力 ×' + (TX.strMul || 4) + ' 只打一下；否则就是连打 ' + (TX.hits || 3) + ' 下。所以你的经验越低，越容易吃到这个加成。</p>' +
        '<h4>暗算的两个判定</h4><ul class="plainlist">' +
        '<li><b>有没有打措手不及</b>：<code>random(你的经验) &gt; 对方经验 ÷ ' + (AS.hitDiv || 2) + '</code> 且对方不是守卫，目标会忙 ' + (AS.surpriseBusy?.[0] ?? 2) + '–' + (AS.surpriseBusy?.[1] ?? 5) + ' 秒；否则目标立刻反击一下。</li>' +
        '<li><b>有没有被认出来</b>：<code>random(你的经验) &lt; 对方经验 ÷ ' + (AS.seenDiv || 5) + '</code> 或对方是守卫，就会被发现，目标当场 <code>kill_ob</code>／<code>fight_ob</code>，你忙 ' + (AS.busy || 3) + ' 秒；否则你退回原房间，对方不知道是谁动的手。</li>' +
        '</ul><p class="muted">出处：<code>' + [C.files?.fight, C.files?.hit, C.files?.kill, C.files?.touxi, C.files?.ansuan].filter(Boolean).map(esc).join('</code>、<code>') + '</code>。</p>') +
      section('一招怎么判', '<ol class="plainlist">' +
        '<li><b>先看躲闪</b>：<code>random(ap + dp) < dp</code> 就算躲开（dp 是对方的轻功防御值）。</li>' +
        '<li><b>没躲开再看招架</b>：<code>random(ap + pp) < pp</code> 就算架住（pp 是对方的招架值）。</li>' +
        '<li><b>都没挡住</b>才真的挨打，然后走伤害计算。</li>' +
        '</ol><p class="muted">换成概率说：躲开的机率是 <code>dp ÷ (ap+dp)</code>，躲不开又架住的机率是 <code>ap ÷ (ap+dp) × pp ÷ (ap+pp)</code>，剩下才是被打中。所以「提高轻功」和「提高招架」是两条独立的保命路。</p>') +
      section('ap、dp、pp 是什么', '<p>攻击值（ap）、躲闪值（dp）、招架值（pp）都用同一个算法，只换技能和属性：</p>' +
        '<p class="routecmd">（技能等级³ ÷ 10000 + 经验折算）× 属性 ÷ 30</p>' +
        '<table class="verify"><thead><tr><th>值</th><th>用哪门技能</th><th>乘哪个属性</th></tr></thead><tbody>' +
        '<tr><td>ap 攻击</td><td>你出手用的那门功夫（兵器决定）</td><td>臂力</td></tr>' +
        '<tr><td>dp 躲闪</td><td>轻功</td><td>身法</td></tr>' +
        '<tr><td>pp 招架</td><td>招架（有外功时用它）</td><td>身法</td></tr>' +
        '</tbody></table>' +
        '<p class="muted">经验折算：实战经验不到 ' + n(F.powerExp) + ' 时按 <code>经验 ÷ 1000</code>；过了 ' + n(F.powerExp) + ' 以后折算得越来越慢（先 <code>2000 + 超出部分 ÷ 10000</code>，再 <code>2100 + 超出部分 ÷ 2000</code>）。<b>技能等级是三次方</b>：100 级和 120 级差 1.7 倍，200 级和 220 级差 1.3 倍，这就是等级压制的来源。</p>' +
        '<p class="muted">性格「阴险奸诈」的攻击值额外 +20%。</p>') +
      section('忙乱是最致命的', '<p>人一旦进入忙乱（刚出招、被打中、放绝招之后），<b>躲闪值和招架值都直接除以 ' + F.busyDiv + '</b>。所以真正的连招不是「伤害最高的那一下」，而是「让对方一直忙乱」的那一串。</p>') +
      section('气血、精神与创伤', '<p>角色有四个数：<code>qi</code>／<code>jing</code> 是当前气血和精神，<code>eff_qi</code>／<code>eff_jing</code> 是当前<b>有效上限</b>。普通伤害扣的是当前值，打穿时置为 −1 并触发昏死；<b>创伤</b>（<code>receive_wound</code>）扣的是有效上限，再把当前值压到新上限以下。所以内伤没治好之前，气血上限一直是低的，喝药也回不满。</p>' +
        '<p>疗伤分两层：普通回复只能回到 <code>eff</code>；要把 <code>eff</code> 本身补回来，得用能「治愈创伤」的药或技能。当前气血或精神掉到 <b>0 以下</b>就进入昏死／死亡结算，具体掉什么见下面「打不过会不会死」。疗伤手段见<a href="#/heal">恢复</a>页。</p>') +
      section('中毒：看毒性与内功', '<p>淬毒兵器打中、或者空手打在淬毒的护甲上，都可能让对方 <code>affect_by(poison_type, ap)</code>。中毒后的第一下，源码拿<b>毒性的 level 和内功等级</b>比：毒不如对方内功时只会提示「似乎并无大碍」，攻势还会更紧；毒压过内功时对方会「神情痛苦」，并忙 <b>1–2 秒</b>（<code>1 + random(2)</code>）。毒发后的持续掉血和解毒见<a href="#/poison">毒药</a>页。</p>') +
      section('暗器与连招的消耗', '<p><b>暗器</b>要先拿在手里（<code>handing</code>），放暗器绝招时源码会检查手里有没有、数量够不够，然后消耗掉；具体哪些绝招要暗器，见<a href="#/pfm">绝招</a>页的「要求」列。</p>' +
        '<p><b>连招</b>不是把所有绝招排队放：源码只认 <code>prepare</code> 映射，默认用映射里的第一门，触发连击时用 <code>action_flag</code> 切到第二门紧跟着打一下。准备顺序、哪些功夫能互相连，见<a href="#/combo">组合筛选</a>页。</p><p class="muted">装备耐久和修理费见<a href="#/life">生活技能</a>，商店定价见<a href="#/economy">商店与物价</a>。</p>') +
      section('伤害怎么一层层算出来', '<ol class="plainlist">' +
        '<li>基础：武器的 <code>apply/damage</code>（空手用 <code>apply/unarmed_damage</code>），先算 <code>(d + random(d)) ÷ 2</code>。</li>' +
        '<li>招式加成：招式自己的 <code>damage</code> 百分比加到上面。</li>' +
        '<li>加力（<code>jiali</code>）：内功的 <code>force_hit_ob</code> 会加额外伤害，同时耗内力。</li>' +
        '<li>怒气：<code>jianu</code> 高的时候可能触发，额外加成并消耗怒气。</li>' +
        '<li>臂力分段：&lt;20 加 <code>伤害×臂力/50</code>；20–39 加 <code>((臂力−20)/2+20)/50</code>；≥40 加 <code>((臂力−40)/4+30)/50</code>。</li>' +
        '<li>超过 500 点递减一半、超过 1500 点再递减一档（越高越钝）。</li>' +
        '<li>减防御：减去 <code>apply/armor ÷ 4</code> 与对方护甲加成，最低保底 1 点。</li>' +
        '<li>玩家打玩家：整体再乘 <b>' + F.pvpDamage + '%</b>（创伤乘 ' + F.pvpWound + '%），所以 PK 不会一击秒人。</li>' +
        '</ol>') +
      section('打不过怎么走', '<p>战斗中往任意方向走（<code>go &lt;方向&gt;</code>）就是逃跑；忙乱或闭关（<code>doing</code>）时根本不能移动。能动的时候，每个正在打你的人、以及专门拦路的守卫都会挨个判一次：</p>' +
        '<p class="routecmd">你的身法值 = 轻功等级 + 基础身法×' + F.fleeDexMul + '；拦你的人守备值 = 轻功等级 + 它的基础身法×' + F.fleeDexMul + '</p>' +
        '<p>判定是 <code>身法值÷2 + random(身法值) &lt; 守备值×' + F.fleeGuardDiv + '÷6</code>：成立就被拦下，逃跑失败并 <b>忙 ' + F.fleeBusy + ' 秒</b>。两边数值一样时大约 <b>2/3</b> 能走掉；你的身法值达到对方的 <b>5/3 倍</b>就必定成功，低到对方的 <b>5/9</b> 以下就必定被拦。这里的身法取存档里的基础值，不含轻功、装备和套装的加成；轻功等级则按基本＋激发＋加成算。</p>' +
        '<p>被玩家拦住时还有一条蛮力路：你的 <code>内功等级（基本＋激发） + 臂力×2</code> 超过对方 <b>2 倍</b> 就把它撞出 50–99 点创伤，<b>3 倍</b> 是 100–199 点，<b>4 倍</b> 直接撞晕，然后照样走出去。NPC 守卫不吃这套，只能老老实实过身法判定。</p>' +
        '<p><b>烟雾弹</b>（<code>yanwu dan</code>）和<b>麝香粉</b>（<code>shexiang fen</code>）用 <code>apply</code> 可以强制脱身；对方江湖阅历（<code>score</code>）比你高得越多越容易被识破——差距 20 万时烟雾弹约 3/4 被识破，麝香粉差距 50 万也只有一半机会被看穿。把 <code>set wimpy_apply yanwu</code>（或 <code>shexiang fen</code>）设好，气或精掉到 <code><a href="#/settings">wimpy</a></code> 比例时会自动扔一颗，比你手动 apply 稳。</p>') +
      section('打不过会不会死', '<p>玩家对玩家：对方<b>经验不到 ' + n(F.noDieExp) + '</b> 又被人有意打晕时，会随机走 ' + F.escapeKinds + ' 种「神秘人出手相救」剧情之一，<b>不会真死</b>。这是新手保护。</p>' +
        '<p>真死之后，人变成鬼魂被送到 <a href="#/room/' + encodeURIComponent(F.deathRoom) + '">鬼门关</a>，气血和精神都压到 1，尸体留在原地（身上的装备在尸体里，可以捡回来）。同时结算这些损失：</p>' +
        '<ul class="plainlist">' +
        '<li>实战经验 <b>−' + F.deathExpPct + '%</b>（向下取整）；正神、威望、江湖阅历（<code>score</code>）各 <b>−' + Math.round(100 / F.deathShenDiv) + '%</b>。</li>' +
        '<li>实战体会（<code>experience</code>）压回「已吸收」的值：还没推演掉的体会全部清空。</li>' +
        '<li>潜能压回「已花潜能」：实战经验超过 <b>' + n(F.deathPotentialExp) + '</b> 时，攒着没用的潜能全部清空；没到这个数则不动。</li>' +
        '<li>武功等级：实战经验 ≥ <b>' + n(F.deathPotentialExp) + '</b> 才掉——每门熟练度先扣 <code>((等级+1)² + 1) ÷ 5</code>，扣穿就掉 1 级（细节见 <a href="#/exp">武功升级</a> 页）。</li>' +
        '<li>身上穿着「自制」装备的，每件耐久 <code>consistence</code> −20，扣到 0 就彻底损坏、自动脱下。</li>' +
        '</ul>' +
        '<p>杀你的人：只有在他实战经验比你低时才 +1 实战经验，另有 1/20 机率掉一个初级宝箱。</p>' +
        '<p><b>替身傀儡</b>（<code>tishen kuilei</code>，元宝商城 ' + F.kuileiYuanbao + ' 元宝一个）是唯一的免单方式：真死那一下自动消耗 1 个，公告「使用了替身傀儡免去了死亡惩罚」，以上损失一条都不结算，也不进鬼门关、不留尸体、死亡次数不 +1；人被送回 <a href="#/room/' + encodeURIComponent(F.kuileiRoom) + '">扬州武庙</a>，气血和精神仍然是 1。傀儡不能丢、给、卖。</p>' +
        '<p class="muted">至于「死亡保护」：源码在死亡时写入 <b>' + F.dieProtect + ' 小时</b>的 <code>die_protect</code>，但攻击判定要求「上次死亡 + ' + F.dieProtect + ' 小时 &gt; 现在 + ' + (F.dieProtectGrace / 3600) + ' 小时」，算下来净保护期只有 <b>' + Math.max(0, F.dieProtect - F.dieProtectGrace / 3600) + ' 小时</b>——按现在的源码等于没有保护。而且玩家一旦对别人动手，还会顺手删掉自己的保护字段。PK 时别指望它。</p>') +
      section('熟练度什么时候涨', '<p>打比自己经验高的对手才可能涨：命中判定里 <code>random(悟性) &gt; 12</code>（挨打方）或 <code>&gt; 14</code>（躲闪方）才算「顿悟」，并且双方经验都要低于 <b>' + n(F.expLimit) + '</b>。潜能满了（<code>potential ≥ 潜能上限</code>）也不再涨。</p>') +
      section('出处', '<p class="muted"><code>' + esc(F.files.combat) + '</code>（躲闪/招架/伤害/经验奖励、PVP ' + F.pvpDamage + '%、死亡惩罚与击杀奖励）、<code>' + esc(F.files.damage) + '</code>（死亡、尸体、鬼魂、鬼门关、保护字段与替身傀儡）、<code>' + esc(F.files.user) + '</code>（死亡保护判定）、<code>' + esc(F.files.kuilei) + '</code>（替身傀儡）、<code>' + esc(F.files.go) + '</code>（逃跑判定与强闯）、<code>' + esc(F.files.yanwu) + '</code>、<code>' + esc(F.files.shexiang) + '</code>（强制脱身道具）、<code>' + esc(F.files.attribute) + '</code>（臂力/身法进到攻击与防御）。</p>');
  }

  function casinoPage() {
    const C = D.casino;
    if (! C) return notFound();
    const n = (x) => Number(x).toLocaleString('en-US');
    const pct = (x) => (x * 100).toFixed(2) + '%';
    const diceRows = C.dice.kinds.map((k) => {
      const back = k.odds * k.p;
      return '<tr><td>' + esc(k.name) + ' <code>' + k.key + '</code></td><td class="n">1 赔 ' + k.odds + '</td><td class="n">' + pct(k.p) + '</td><td class="n">' + (back * 100).toFixed(2) + '</td><td class="n">' + ((1 - back) * 100).toFixed(1) + '%</td></tr>';
    }).join('');
    const B = C.bigsmall;
    const bigP = B.winOutcomes / B.total;
    return '<h2>赌场</h2><div class="muted">游戏里有两处真能下注的赌局，还有两处挂着赌场招牌却打不开的。下面把赔率按源码算成实际概率和期望——<b>赌场没有一种玩法是玩家占优的</b>，只有亏多亏少的区别。</div>' +
      section('扬州 · 赌大小（最划算的一处）', '<p>在 <a href="#/room/' + encodeURIComponent(B.room) + '">赌大小的房间</a>里输入 <code>gamble big|small &lt;数目&gt; &lt;货币&gt;</code>：三粒色子一撒，点数和 <b>' + B.small[0] + '–' + B.small[1] + '</b> 算小、<b>' + B.big[0] + '–' + B.big[1] + '</b> 算大，<b>三粒一样则大小通杀</b>（都算庄家赢），押中一赔一。</p>' +
        '<table class="verify"><tbody>' +
        '<tr><td>赌注限额</td><td class="n">' + n(B.min) + ' – ' + n(B.max) + '</td></tr>' +
        '<tr><td>押中的机会</td><td class="n">' + B.winOutcomes + ' / ' + B.total + ' = ' + pct(bigP) + '</td></tr>' +
        '<tr><td>每押 100，长期拿回</td><td class="n">' + (bigP * 200).toFixed(2) + '</td></tr>' +
        '<tr><td>庄家抽水</td><td class="n">' + ((1 - bigP * 2) * 100).toFixed(2) + '%（就是豹子那 ' + B.tripleOutcomes + '/' + B.total + '）</td></tr>' +
        '<tr><td>连赌多久会被请走</td><td>连押 ' + B.restAfter + ' 局后强制歇 ' + B.restSeconds + ' 秒</td></tr>' +
        '</tbody></table><p>大和小的机会完全对称（各 ' + B.winOutcomes + ' 种），豹子只有 ' + B.tripleOutcomes + ' 种，所以这桌的抽水只有 ' + ((1 - bigP * 2) * 100).toFixed(2) + '%，是全场最低的。</p>') +
      section('长安 · 押骰子（赔得花哨，抽得更狠）', '<p>在 <a href="#/room/' + encodeURIComponent(C.dice.room) + '">长安赌场</a>里输入 <code>bet &lt;门&gt; &lt;数目&gt; &lt;货币&gt;</code>，两枚玉骰、四个门，一局分三段：' + C.dice.betSeconds + ' 秒内下注 → 封盘摇骰 → 开盅结算。</p>' +
        '<table class="verify"><thead><tr><th>押哪门</th><th>赔率</th><th>命中概率</th><th>每押 100 拿回</th><th>庄家抽水</th></tr></thead><tbody>' + diceRows + '</tbody></table>' +
        '<ul class="plainlist">' + C.dice.kinds.map((k) => '<li><b>' + esc(k.name) + '</b>：' + esc(k.note) + '</li>').join('') + '</ul>' +
        '<p>每注最多 ' + n(C.dice.maxCoins) + ' 枚钱、总价不超过 ' + n(C.dice.maxValue / 10000) + ' 两黄金，只收<b>现银</b>（钱庄里的不算），一局只能押一门；还没开盅就走出房间，押的钱直接不要了。</p>' +
        '<p>赔率最高的头彩其实是抽水最狠的门之一（' + ((1 - 25 / 36) * 100).toFixed(1) + '%），因为它是 1/36 的机会却只赔 25 倍。四个门里最好的是双对和七星（各抽 ' + ((1 - 10 * 3 / 36) * 100).toFixed(1) + '%），最差的是散星。</p>') +
      section('挂着招牌却打不开的两处', '<table class="verify"><thead><tr><th>地方</th><th>情况</th></tr></thead><tbody>' +
        C.dead.map((d) => '<tr><td><a href="#/room/' + encodeURIComponent(d.room) + '">' + esc(d.short) + '</a></td><td>' + (d.playable ? '能玩' : '房间源码里没有任何赌局动作，只有 NPC 站在里面；扬州二楼那块牌子自己写着「拱猪房正处于测试阶段」') + '</td></tr>').join('') +
        '</tbody></table>') +
      section('一句话总结', '<p>想赌就赌扬州的大小：抽水 ' + ((1 - bigP * 2) * 100).toFixed(2) + '%，比长安骰子的每一个门都低。但两处都是负期望——玩得越久，钱越少，这是源码里写死的赔率，不是运气问题。</p>') +
      section('出处', '<p class="muted"><code>' + esc(C.files.bigsmall) + '</code>（大小判定、豹子通吃、限额 50–500、连赌 50 局强制休息）、<code>' + esc(C.files.dice) + '</code>（四个门的赔率、头彩先摇、24 秒封盘、只收现银）。</p>');
  }

  function shimenPage() {
    const S = D.shimen;
    if (! S) return notFound();
    const n = (x) => Number(x).toLocaleString('en-US');
    const secs = (days) => {
      const t = Math.round(days * S.once.realPerMudDay);
      return Math.floor(t / 60) + ' 分 ' + (t % 60) + ' 秒';
    };
    const tierRows = S.tiers.map((t) => '<tr><td class="n">' + n(t.at) + ' 次以上</td><td class="n">+' + t.exp + '</td><td class="n">+' + t.pot + '</td><td class="n">+' + t.weiwang + '</td><td class="n">+' + t.score + '</td><td class="n">' + (t.mar ? '+' + t.mar : '—') + '</td></tr>').join('');
    const lvRows = S.levels.map((l) => '<tr><td class="n">第 ' + l.level + ' 档</td><td>' + esc(l.note) + '</td><td class="n">×' + l.exp + '</td></tr>').join('');
    const expScale = (S.limits.multiply * 100 / S.limits.expDiv).toFixed(2);
    return '<h2>师门任务</h2><div class="muted">拜了师以后，师父会给你派活：要么送一封信，要么去杀一个人。活儿有小有大，交差越快、连着做得越多，给的东西越多。这是前期除了打坐之外最主要的经验来源。</div>' +
      section('怎么领、怎么交', '<ul class="plainlist">' +
        '<li>走到自己师父面前，输入 <code>quest &lt;师父的 id&gt;</code> 领任务；交差也是同一个命令。</li>' +
        '<li>输入不带参数的 <code>quest</code>，可以看当前任务的目标（或收信人）、大致位置和截止时间。</li>' +
        '<li>送信：把信交给指定的收信人，拿到回执，再回来交给师父。</li>' +
        '<li>追杀：把指定那个人打倒，带着他的人头／尸体回到师父面前交差（源码里还留了个 <code>auto_kill_quest_npc</code> 开关，装着目标走进同一个房间会自动动手）。</li>' +
        '<li>不想要了可以 <code>quest cancel</code>，但师父必须站在你面前——跑远了取消不了。</li>' +
        '</ul>') +
      section('派什么活', '<table class="verify"><thead><tr><th>你的经验</th><th>师父给什么</th></tr></thead><tbody>' +
        '<tr><td class="n">不到 ' + n(S.gates.letterMax) + '</td><td>只让送信：收信人随机在 大理 / 关外 / 星宿海 / 天山 / 终南山 / 西域 一带，而且自己会乱走几步，得按名字去找。</td></tr>' +
        '<tr><td class="n">' + n(S.gates.letterMax) + ' – ' + n(S.gates.noQuestMax) + '</td><td><b>不给活</b>：师父会说送信委屈了你、闯江湖又不放心，让你先练到五万经验。</td></tr>' +
        '<tr><td class="n">' + n(S.gates.noQuestMax) + ' 以上</td><td>开始派追杀，但要先满足：已经出师（历练过）、江湖阅历 ≥' + n(S.gates.minScore) + '、威望 ≥' + n(S.gates.minWeiwang) + '，而且正邪立场跟师父对得上（好人不去坏人门下，反之亦然）。</td></tr>' +
        '</tbody></table><p>追杀的对手分 ' + (S.gates.maxLevel + 1) + ' 档难度，档位跟着你上一次的完成情况往上爬；另有约一成的机会目标听到风声跑掉，会告诉你一个新地方，得自己去找。</p>') +
      section('多长时间', '<p>师父给的是<b>游戏里的天数</b>：一般 ' + S.limits.mudDays + ' 天，目标在西域时 ' + S.limits.westMudDays + ' 天。这个世界的日子过得很快（1 个游戏日 ≈ ' + Math.round(S.once.realPerMudDay) + ' 秒），换算过来就是：</p>' +
        '<table class="verify"><tbody>' +
        '<tr><td>普通地点</td><td class="n">' + S.limits.mudDays + ' 个游戏日</td><td class="n">约 ' + secs(S.limits.mudDays) + '</td></tr>' +
        '<tr><td>西域</td><td class="n">' + S.limits.westMudDays + ' 个游戏日</td><td class="n">约 ' + secs(S.limits.westMudDays) + '</td></tr>' +
        '</tbody></table><p>超时不会白干，但打折很狠：经验 ÷' + S.over.exp + '、潜能 ÷' + S.over.pot + '、威望 ÷' + S.over.weiwang + '、阅历 ÷' + S.over.score + '。</p>') +
      section('奖励怎么算', '<p>基础是随等级涨的一小笔：经验 <code>10 + random(5) + 等级</code>、潜能 <code>5 + random(3) + 等级</code>、威望和阅历各 <code>2 + random(3) + 等级÷2</code>。然后按三件事加码。</p>' +
        '<h4>连着做没断，每档往上加</h4><table class="verify"><thead><tr><th>连做</th><th>经验</th><th>潜能</th><th>威望</th><th>阅历</th><th>实战体会</th></tr></thead><tbody>' + tierRows + '</tbody></table>' +
        '<h4>难度越高给得越多</h4><table class="verify"><thead><tr><th>档位</th><th>说明</th><th>倍数</th></tr></thead><tbody>' + lvRows + '</tbody></table>' +
        '<p>还有两个小加成：目标带了帮手、或者目标跑掉过一次，每样再多 ' + Math.round(S.escapeBoost * 100) + '% 的经验与潜能。最后师父结算时还会乘一道系数：<b>经验 ×' + expScale + '</b>，潜能、威望、阅历各 ×' + S.limits.multiply + '（源码里那句「在原来 2*percent 的基础上再提高 60%」）。</p>' +
        '<p>目标要是被同门帮手打死的，你交任务时经验、潜能、威望、阅历都会<b>减半</b>（源码里 <code>bonus = 2</code>）；帮手自己按参与击杀另拿一份。每 ' + S.special.every + ' 次连续完成还有一次额外奖励，连做 ' + n(S.special.at) + ' 次不失手直接给一颗<a href="#/item/' + encodeURIComponent(S.special.item) + '">九转金丹</a>，连续次数清零重算。</p>') +
      section('同门帮忙：assist', '<p>自己没任务、和对方同门派时，可以帮对方做师门任务：</p><ul class="plainlist">' +
        '<li>输入 <code>assist &lt;同门&gt;</code>；对方收到提示后输入 <code>right &lt;你的 id&gt;</code> 同意，或 <code>refuse &lt;你的 id&gt;</code> 拒绝。</li>' +
        '<li>帮手必须同门派、身上没有任务；对方必须是玩家且活着。同意后帮手加入对方队伍（最多 12 人）；对方不是队长时只会提示最好先组队。</li>' +
        '<li>帮手在帮助期间不能再领自己的师门任务；<code>assist cancel</code> 可以退出。</li>' +
        '<li>结算：目标死在帮手手里时，任务主人交任务的经验、潜能、威望、阅历<b>减半</b>；帮手按参与击杀另领一份。帮忙适合救急，不适合长期替人打。</li>' +
        '</ul>') +
      section('门派贡献：加一点，放弃要扣十点', '<p>每完成一个任务，角色身上会多 <b>1 点门派贡献</b>（<code>gongxian</code>），<code>score</code> 面板里能看到这一行。它只有两处用处：</p><ul class="plainlist"><li>找师父 <code>quest cancel</code> 放弃任务时，贡献超过 10 点会被<b>扣掉 10 点</b>（源码 <code>adm/daemons/questd.c:1134</code>，同时还要扣威望和实战体会）。</li><li>一件叫金手札的元宝道具能加 1000 点，除此之外没有别的加法。</li></ul><p class="muted">它不能换东西，也不当入门条件——别把它当成进度。</p>') +
      section('一周能做几次', '<p>师父那边一周最多派 <b>' + n(S.gates.weeklyCap) + '</b> 次；跨周之后计数才清零（按自然周判断，不是按 7 天滚动）。页面上的「连续完成多少次」是另一套计数，失败或间隔太久会断。</p>') +
      section('出处', '<p class="muted"><code>' + esc(S.files.daemon) + '</code>（派活条件、时限、奖励档位、超时折扣、九转金丹）、<code>' + esc(S.files.cmd) + '</code>（<code>quest</code> 与 <code>quest cancel</code> 的用法）。</p>');
  }

  function pkPage() {
    const P = D.pk;
    if (! P) return notFound();
    const n = (x) => Number(x).toLocaleString('en-US');
    const tierRows = P.tiers.map((t, i) => '<tr><td>' + esc(t.name) + '</td><td class="n">' + esc(t.from) + '–' + esc(t.to) + '</td><td class="n">' + n(t.expMin) + ' – ' + n(t.expMax) + '</td><td class="n">' + n(P.pointsPerTier * (i + 1)) + '</td></tr>').join('');
    const exRows = P.exchange.map((x) => '<tr><td><a href="#/item/' + encodeURIComponent(x.id) + '">' + esc(x.name) + '</a></td><td class="n">' + n(x.points) + '</td></tr>').join('');
    return '<h2>屠人赛</h2><div class="muted">长安城西一间小屋后面有个场子，比赛时间一到，报名的人先被关进准备室，门一开就是自由混战——<b>场里只剩一个人时比赛结束</b>，那个人是冠军。和门派竞技不同，这里不分门派，谁都能进。</div>' +
      section('什么时候开', '<table class="verify"><thead><tr><th>场次</th><th>时间</th><th>经验范围</th><th>每档积分</th></tr></thead><tbody>' + tierRows + '</tbody></table>' +
        '<p>每天每场各开一次；报名之后先转 <b>' + n(P.readySeconds) + ' 秒</b>准备，人数不到 2 人不开（源码里两口子一起来还会被乌老大调侃「就你们夫妻俩个参加？还是算了吧。」）。</p>') +
      section('怎么报名', '<ul class="plainlist">' +
        '<li>走到 <a href="#/room/' + encodeURIComponent(P.rooms.entry) + '">屠人场入口</a>（长安永泰大道一带），对乌老大输入 <code>sign</code>。</li>' +
        '<li>经验不够 <b>' + n(P.signExp) + '</b> 他不让报；每个场次还有自己的上下限（见上表），超了会说「您武功如此高强，这次还是别和小辈们争了」。</li>' +
        '<li>报名时身上不能有这些状态：' + P.blocks.map((b) => esc(b)).join('、') + '。</li>' +
        '<li>背包里不能装着活人（宠物、跟着你的 NPC 都算），会被踢一脚、掉 50 点气血。</li>' +
        '<li>房间动作里的「随便玩玩」实际只有巫师能用，普通玩家走 <code>sign</code>。</li>' +
        '</ul>') +
      section('场地', '<p>入口往北是准备室 <a href="#/room/' + encodeURIComponent(P.rooms.ready) + '">准备室</a>，开赛后被扔进 ' + P.rooms.turen.length + ' 间混战房（<code>turen1</code> 到 <code>turen' + P.rooms.turen.length + '</code>）。入口那道门平时被乌老大堵着，只有开场才放人。</p>') +
      section('怎么算赢、积分怎么给', '<ul class="plainlist">' +
        '<li>场里人数掉到 <b>5 人、3 人、2 人</b> 时各发一次积分：每人 <b>' + P.pointsPerTier + ' × 场次序号</b>（初级场 ' + P.pointsPerTier + ' 点、高级场 ' + (P.pointsPerTier * 2) + ' 点），每个档位只发一次。</li>' +
        '<li>只剩最后一个人 → 冠军再拿一份同样多的积分，外加一颗九转金丹，并且全服传闻。</li>' +
        '<li>跑出混战房，或者气血、精掉到 1 以下，都算出局。</li>' +
        '<li>进场时身上的仇人、异常状态、死亡状态会被备份，出局后原样还回来——比赛里被打死不算真死。</li>' +
        '</ul>') +
      section('积分换什么', '<p>积分存在角色身上，回入口找乌老大 <code>duihuan</code> 换东西：</p><table class="verify"><thead><tr><th>东西</th><th>要多少积分</th></tr></thead><tbody>' + exRows + '</tbody></table>' +
        '<p class="muted">按 20:00 那场算，进前 5 名就是 30 点，冠军 30 点再加一颗九转——想换天香玉露得攒好几场。</p>') +
      section('出处', '<p class="muted"><code>' + esc(P.files.daemon) + '</code>（两场时间表、准备时长、积分规则、冠军奖励）、<code>' + esc(P.files.npc) + '</code>（报名与兑换）、<code>' + esc(P.files.entry) + '</code>（入口与那扇被堵住的门）。</p>');
  }

  const numFmt = (x) => Number(x).toLocaleString('en-US');
  const p2 = (h, m) => h + ':' + (m < 10 ? '0' : '') + m;

  // 今天能做什么：按「每天 / 每周固定时刻 / 每月与节日」三档，把各系统页里的时间点汇总成一张表
  function todayPage() {
    const DL = D.daily || {};
    const PK = D.pk || {};
    const JJ = D.jj || {};
    const ROW = [];
    const pull = (when, what, where, gate, href, label) =>
      ROW.push('<tr><td><b>' + when + '</b></td><td>' + what + '</td><td>' + where + '</td><td>' + gate + '</td><td><a href="#/' + href + '">' + label + '</a></td></tr>');
    if (DL.temple) pull('每天一次', '武庙签到 <code>day_sign</code>', '<a href="#/room/' + enc(DL.temple.room) + '">扬州武庙</a>', '+' + numFmt(DL.temple.exp) + ' 经验、同额潜能、一颗冲脉丹（下品），再抽一次礼包', 'daily', '每日页');
    if (DL.streak) pull('每天一次', '连签 <code>daysign</code>', '任意地方', numFmt(DL.streak.base) + ' + random(' + numFmt(DL.streak.roll) + ') + 连续天数×' + numFmt(DL.streak.perDay) + ' 经验与潜能；礼包概率 (10 + 天数×10)%，第 6 天 70%', 'daily', '每日页');
    if (DL.online) pull('每 ' + Math.round(DL.online.gate / (DL.online.perSec || 1) / 60) + ' 分钟', '在线奖励 <code>getreward</code>', '任意地方', '每 ' + ((DL.online.beatMs || 2000) / 1000) + ' 秒心跳 +' + DL.online.per + ' 点（约每秒 ' + (DL.online.perSec || 1) + ' 点），攒 ' + numFmt(DL.online.gate) + ' 点（约 ' + Math.round(DL.online.gate / (DL.online.perSec || 1) / 60) + ' 分钟）能领一次，最多攒 ' + Math.round(DL.online.cap / (DL.online.perSec || 1) / 3600) + ' 小时；经验=点数、潜能=点数÷2、铜钱=点数', 'daily', '每日页');
    if (D.shimen) pull('每天不限', '师门任务 <code>quest <师父></code>', '门派师父身边', '每次有时限（约 15 分 47 秒），经验 3–5 万之间师父不派活', 'shimen', '师门任务');
    if (D.escort) pull('每天 ' + D.escort.dailyJobs + ' 次', '护镖', '<a href="#/room/' + enc(D.escort.room || '/d/fuzhou/biaojuzt') + '">福州福威镖局</a>', D.escort.team.min + '–' + D.escort.team.max + ' 人组队、每人 ≥' + numFmt(D.escort.perPlayer.expMin) + ' 经验、存款 ≥' + numFmt(D.escort.perPlayer.balanceMin) + ' 文', 'escort', '护镖页');
    (PK.tiers || []).forEach((t) => pull('每天 ' + t.from + '–' + t.to, '屠人赛 <code>sign</code>', '<a href="#/room/' + enc((PK.rooms && PK.rooms.entry) || '/d/pk/entry') + '">屠人赛报名处</a>', '经验 ' + numFmt(t.expMin) + '–' + numFmt(t.expMax), 'pk', '屠人赛'));
    for (const e of ((D.myth && D.myth.events) || [])) pull(e.when, esc(e.name), roomLink(e.room), '到点人在房间里才结算', 'myth', '奇遇');
    if (D.myth && D.myth.challenge) pull(D.myth.challenge.when, '整点挑战者 <code>accept</code>', (D.myth.challenge.where || []).map(roomLink).join('、'), '打赢按伤害分经验、威望和阅历', 'myth', '奇遇');
    if (D.myth && D.myth.thief) pull(D.myth.thief.when, '飞贼', '随机户外房间', '出现 120 秒；95% 掉藏宝图', 'myth', '奇遇');
    if (JJ.day !== undefined) {
      const WD = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];
      pull('每周' + WD[JJ.day].slice(1) + ' ' + JJ.hour + ':00', '门派竞技报名', '自己门派的竞技场（见下）', '18 岁以上、经验 ≥200,000、' + p2(JJ.hour, JJ.pre || 9) + ' 前报名，' + p2(JJ.hour, 10) + ' 自动开赛', 'jj', '门派竞技');
    }
    if (JJ.lunjian && JJ.lunjian.day !== undefined) {
      const WD = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];
      pull('每周' + WD[JJ.lunjian.day].slice(1) + ' ' + JJ.lunjian.hour + ':00', '华山论剑报名', '<a href="#/room/' + enc((JJ.lunjian.rooms || [])[0] || '/d/lunjian/enter') + '">论剑场</a>', '同一个 IP 只能一个人参赛；名次给论剑积分，积分能换道具', 'jj', '门派竞技');
    }
    if (D.mall && D.mall.discount) pull('每月 ' + D.mall.discount.days[0] + '–' + D.mall.discount.days[1] + ' 号', '元宝商城全场 ' + D.mall.discount.fix + '% 价', '<code>myshop</code> 随时能开', '限时特价那几件本来就绑定买家', 'mall', '元宝商城');
    (DL.holiday || []).slice().sort((a, b) => (a.month - b.month) || (a.daymin - b.daymin)).forEach((h) => {
      const span = h.daymin === h.daymax ? h.month + ' 月 ' + h.daymin + ' 日' : h.month + ' 月 ' + h.daymin + '–' + h.daymax + ' 日';
      ROW.push('<tr><td>' + span + '</td><td>' + esc(h.name) + '礼包</td><td>任意地方</td><td>上线后点礼包图标领</td><td><a href="#/daily">每日页</a></td></tr>');
    });
    const arena = (JJ.arenas || []).map((a) => a.fam).filter((v, i, arr) => arr.indexOf(v) === i).length;
    return '<h2>今天能做什么</h2>' +
      '<p class="muted">把散在各页里的「什么时候能做什么」拼成一张表：每天一次的老实领、每天固定时段的两场屠人赛、每周六的门派竞技和每周日的论剑，还有每月 1–3 号的元宝打折和几个节日礼包。</p>' +
      section('时间表', '<table class="verify"><thead><tr><th>什么时候</th><th>做什么</th><th>在哪</th><th>门槛 / 给什么</th><th>看哪页</th></tr></thead><tbody>' + ROW.join('') + '</tbody></table>') +
      section('一天最省事的顺序', '<ol class="plainlist">' +
        '<li>上线先 <code>day_sign</code>（武庙）和 <code>daysign</code>，两个都是每天一次，顺手。</li>' +
        '<li><code>getreward</code> 看一眼能领多少——它是按在线时间攒的（每 ' + ((DL.online && DL.online.beatMs || 2000) / 1000) + ' 秒心跳 +' + (DL.online ? DL.online.per : 2) + ' 点，约每秒 ' + ((DL.online && DL.online.perSec) || 1) + ' 点），攒满 ' + (DL.online ? Math.round(DL.online.cap / (DL.online.perSec || 1) / 3600) : 12) + ' 小时不领就停了。</li>' +
        '<li>去师父那里 <code>quest <师父></code> 接师门任务，有 15 分钟左右的时限，先做完再干别的。</li>' +
        '<li>想练功就 <code>autotrain</code>（挂机页），想赚钱就组队护镖——护镖一天只有 ' + (D.escort ? D.escort.dailyJobs : 5) + ' 次，别浪费。</li>' +
        '<li>20:00 或 21:00 有屠人赛，六、日的 21:00 是门派竞技和论剑，' + (JJ.hour ? JJ.hour + ':00' : '21:00') + ' 前记得报名。</li>' +
        '</ol>') +
      section('这张表覆盖了什么', '<ul class="plainlist">' +
        '<li>' + arena + ' 个门派的竞技场、两个论剑场，报名和开赛时间都来自 <code>include/huodong.h</code>。</li>' +
        '<li>屠人赛的两个时段来自 <code>/d/pk/entry.c</code> 的 <code>tiers</code>，经验上下限和积分档位可在屠人赛页看细节。</li>' +
        '<li>节日礼包按源码 <code>adm/daemons/giftd.c</code> 的月份和日期排，具体礼物每年可能换。</li>' +
        '</ul>') +
      section('出处', '<p class="muted">每日与在线奖励见 <a href="#/daily">每日页</a>，竞技与论剑时间见 <a href="#/jj">门派竞技</a>，屠人赛见 <a href="#/pk">屠人赛</a>，护镖见 <a href="#/escort">护镖页</a>，元宝折扣见 <a href="#/mall">元宝商城</a>。</p>');
  }

  // 源码里写了、但世界里接不上的功能。每条都在本机 grep 过，没有入口才写进来。
  const DEAD = [
    {
      t: '张天师的开光',
      f: 'd/item/npc/zhang.c',
      w: '铸造出来的装备想「保存并召唤」必须找他开光，但全库没有任何房间 clone 这个 NPC，也没人写他的坐标。',
      go: ['forge', '铸造页'],
    },
    {
      t: '玩家自己盖房子',
      f: 'cmds/usr/crroom.c、edroom.c、delroom.c、closeroom.c',
      w: '这四条指令只对带 <code>price_build</code> 或 <code>owner_build</code> 的房间生效，而全库没有任何一间房设过这两个键，所以建出来的 <code>data/home/…</code> 目录永远用不上。',
      go: null,
    },
    {
      t: '拍卖行',
      f: 'cmds/usr/paimai.c',
      w: '命令里第一句就查 <code>canpaimai</code> 这个标记，全库只有这一处读它：没有房间给动作，也没有任何地方授予它。',
      go: null,
    },
    {
      t: '长安的镖局',
      f: 'd/changan/biaoju-dayuan.c',
      w: '有镖局大院、有镖头、有闲聊，就是没有接镖动作。真正能接镖的是福州的福威镖局。',
      go: ['escort', '护镖页'],
    },
    {
      t: '两处打不开的赌场',
      f: 'd/beijing/duchang.c、d/city/duchang2.c',
      w: '北京宏升赌场只有 NPC；扬州二楼拱猪房墙上写着「测试阶段」，房间里没有赌局动作。能玩的只有扬州的赌大小和长安的押骰子。',
      go: ['casino', '赌场页'],
    },
    {
      t: '35 种带色宝石',
      f: 'clone/misc/baoshi.c',
      w: '文件里定义了一整套五级带色宝石、可镶 5 颗、三合一，但全库 0 处引用——真正用的宝石在 <code>clone/gift/</code>。',
      go: ['gem', '宝石页'],
    },
    {
      t: '好友系统',
      f: 'cmds/usr/friend.c',
      w: '好友列表、离线留言、好友申请一整套都写好了（上限 15 人、每人 50 条记录），但入口第一句就是 <code>if (!wizardp(me) &amp;&amp; me->query("id") != "luoyun")</code>，只有巫师和 id 为 <code>luoyun</code> 的账号能进，其他人一律回「此功能正在编写中」。',
      go: ['fame', '门派声望页'],
    },
    {
      t: '套装的一半属性键',
      f: 'feature/attribute.c、feature/suit.c',
      w: '套装效果能写 <code>strength</code>、<code>courage</code>、<code>intelligence</code>、<code>spirituality</code>、<code>composure</code>、<code>personality</code>、<code>constitution</code>、<code>karma</code>、<code>dex</code>、<code>con</code>、<code>str</code> 等一串键，但只有 <code>strength / intelligence / constitution / spirituality</code> 四个会被加成读，其余写了也不生效。',
      go: ['suit', '套装页'],
    },
  ];
  function deadPage() {
    const rows = DEAD.map((d) => '<tr><td><b>' + esc(d.t) + '</b></td><td><code>' + esc(d.f) + '</code></td><td>' + d.w + '</td><td>' + (d.go ? '<a href="#/' + d.go[0] + '">' + esc(d.go[1]) + '</a>' : '<span class="muted">没有对应页</span>') + '</td></tr>').join('');
    return '<h2>写了但没接上的功能</h2>' +
      '<p class="muted">这些不是 bug 报告，是源码里确实写着一整套东西、但世界里没有入口的地方。列出来是为了让你别再一个房间一个房间试——顺便也说明为什么有些攻略看起来「存在」却玩不到。</p>' +
      section(DEAD.length + ' 处', '<table class="verify"><thead><tr><th>功能</th><th>源码</th><th>为什么玩不到</th><th>相关页</th></tr></thead><tbody>' + rows + '</tbody></table>') +
      section('怎么判断一条是不是「没接上」', '<ul class="plainlist">' +
        '<li>看入口：房间里有没有 <code>add_action</code>，或者 NPC 有没有被哪间房 clone。两样都没有，就是没人能触发。</li>' +
        '<li>看标记：像 <code>canpaimai</code>、<code>price_build</code> 这种「先查标记再干活」的写法，如果全库只有查询、没有赋值，就永远进不去。</li>' +
        '<li>看引用数：<code>grep</code> 一个文件被谁 clone / include，0 处引用就是死文件。</li>' +
        '</ul>') +
      section('出处', '<p class="muted">每条都写在「源码」列里；判定方法就是上面三条，可以自己用仓库里的源码复核。</p>');
  }

  function roadmapPage() {
    const n = (x) => (+x || 0).toLocaleString('en-US');
    const S = D.shimen || {}, E = D.escort || {}, P = D.pk || {}, R = D.reborn;
    const jjGate = (D.jj && D.jj.arenas && D.jj.arenas[0]) || { age: 18, exp: 200000 };
    const cap = D.fight ? D.fight.expLimit : 20000000;
    const A = (k, t) => '<a href="#/' + k + '">' + t + '</a>';
    const stages = [
      ['0 – 1 万', '出生、拜师入门、把一门内功和一门兵器武功学到能激发（<code>enable</code>），认路', '潜能少、门派还没拜，问师父也只能拿最基础的活', A('start', '新手指引') + '、' + A('school', '师徒') + '、' + A('train', '修炼')],
      ['1 – 3 万', '师门任务从「送信」开始派；打坐涨内力上限；顺手挖矿攒材料', '这个档位的经验只够送信，杀不了人', A('shimen', '师门任务') + '、' + A('auto', '挂机')],
      ['3 – 5 万', '师父这一段<b>不派活</b>（源码写死），只能自己练：请教、读书、打坐、打怪', '这是全游戏最明显的空窗期，别死磕任务', A('train', '修炼') + '、' + A('heal', '恢复')],
      ['5 – 20 万', '师门任务换成「追杀」，奖励翻倍；开始能报名门派竞技场（' + jjGate.age + ' 岁、' + n(jjGate.exp) + ' 经验）', '追杀目标的实力跟你的经验挂钩，先补一门像样的武功', A('shimen', '师门任务') + '、' + A('jj', '门派竞技')],
      ['20 – 50 万', '竞技场、门派比武、屠人赛都能玩；装备和宝石开始有投入价值', '护镖要 ' + n(E.perPlayer ? E.perPlayer.expMin : 500000) + ' 经验 + 存款 ' + n(E.perPlayer ? E.perPlayer.balanceMin : 1000000) + ' 文，还差一口气', A('jj', '门派竞技') + '、' + A('pk', '屠人赛') + '、' + A('gem', '宝石')],
      ['50 – 2000 万', '护镖（2–4 人组队）和屠人赛是主要收入；经脉、套装、铸造都在这段投', '护镖要押金 ' + n(E.depositWen || 500000) + ' 文，还得凑齐队伍；屠人赛报名要 ' + n(P.signExp || 1000) + ' 经验', A('escort', '护镖') + '、' + A('meridian', '经脉') + '、' + A('suit', '套装')],
      [n(cap) + ' 以上', '技能<b>不再自然成长</b>（源码 ' + esc('EXP_LIMIT = ' + cap) + '），只能靠丹药、秘籍和请教继续往上', '想再涨得堆丹药或换路子', A('train', '修炼') + '、' + A('daily', '每日')],
      ['5000 万（以后）', R ? '转世重修：经验回 ' + n(R.cost.resetExp) + '、年龄回 ' + R.cost.resetAge + ' 岁，换一份永久加成' : '转世重修', R ? '四门宗师内功要有一门 ' + R.gates.masterSkill + ' 级，内力 ' + n(R.gates.maxNeili) + '、灵慧 ' + n(R.gates.magicPoints) : '', A('reborn', '转世')],
    ];
    const stageRows = stages.map((r) => '<tr><td><b>' + r[0] + '</b></td><td>' + r[1] + '</td><td class="muted">' + r[2] + '</td><td>' + r[3] + '</td></tr>').join('');
    return '<h2>成长路线</h2>' +
      '<p class="muted">「我这个经验现在该干什么」的答案：游戏把不同的活按经验分了档，有的档位是空的、有的档位会突然不给你派任务。下面按经验从低到高排，数字都出自源码。</p>' +
      '<div class="chips"><a class="tag" href="#/today">按时间看：今天能做什么</a> <a class="tag" href="#/shimen">师门任务的奖励公式</a></div>' +
      section('按经验分段', '<table class="verify"><thead><tr><th>经验</th><th>这一段能做的事</th><th>卡在哪</th><th>看哪页</th></tr></thead><tbody>' + stageRows + '</tbody></table>') +
      section('几个容易踩的坑', '<ul class="plainlist">' +
        '<li>经验到 <b>3 万到 5 万</b>之间，师门任务会停：师父会说「先去练功吧」，这不是 bug。</li>' +
        '<li>技能自然成长的上限是 <b>' + esc('EXP_LIMIT ' + n(cap)) + '</b>，过了这条线打怪不再涨功夫，只能靠丹药/秘籍/请教。</li>' +
        '<li>护镖不是随时能接：要 ' + n(E.perPlayer ? E.perPlayer.expMin : 500000) + ' 经验、存款 ' + n(E.perPlayer ? E.perPlayer.balanceMin : 1000000) + ' 文、队伍 2–4 人、每人一天 5 次。</li>' +
        '<li>转世重修不是「重开」：武功、门派、装备、存款都不动，只有经验回到 ' + n(R ? R.cost.resetExp : 2000000) + '、年龄回到 18 岁。</li>' +
        '</ul>') +
      section('出处', '<p class="muted"><code>adm/daemons/questd.c</code>（师门任务的经验分段）、<code>d/fuzhou/hubiao/hubiao.h</code>（护镖门槛）、<code>adm/daemons/combatd.c</code>（技能成长上限）、<code>d/huashan/shandian.c</code>（转世门槛与结算）。每一档的具体数字都能点进对应页看。</p>');
  }

  function rebornPage() {
    const R = D.reborn;
    if (!R) return '<h2>转世重修</h2><p class="muted">这一版数据里没有转世修的配置。</p>';
    const n = (x) => (+x || 0).toLocaleString('en-US');
    const G = R.gains;
    const sk = (id) => '<a href="#/skill/' + enc(id) + '">' + esc(D.skills[id] ? D.skills[id].name : id) + '</a>';
    const gateRows = [
      ['经验', '至少 ' + n(R.gates.combatExp)],
      ['宗师级内功', '四门里有一门到 ' + R.gates.masterSkill + ' 级：' + R.gates.masters.map(sk).join('、')],
      ['内力上限', '至少 ' + n(R.gates.maxNeili)],
      ['灵慧（magic_points）', '至少 ' + n(R.gates.magicPoints)],
      ['武学修为', R.gates.cognizeSkills.map(sk).join(' 或 ') + ' 到 ' + R.gates.cognize + ' 级'],
    ].map((r) => '<tr><td><b>' + r[0] + '</b></td><td>' + r[1] + '</td></tr>').join('');
    const gainRows = [
      ['经验', '直接变成 ' + n(R.cost.resetExp) + '（原来的 ' + n(R.gates.combatExp) + ' 门槛之上的部分全没了）'],
      ['年龄', '回到 ' + R.cost.resetAge + ' 岁（<code>mud_age</code> 写回 ' + n(R.cost.resetMudAge) + '）'],
      ['转世次数', '转世重修 +' + G['relife/zhuanshi'] + '（<code>score</code> 里「生死玄关」「转世重生」两行变亮）'],
      ['气血上限', '永久 +' + n(G['gain/max_qi'])],
      ['伤害 / 攻击 / 防御', '永久各 +' + n(G['gain/damage']) + ' / +' + n(G['gain/attack']) + ' / +' + n(G['gain/defense'])],
      ['内力上限 / 精力上限', '各 +' + n(G.max_neili) + ' / +' + n(G.max_jingli)],
      ['灵慧', '+' + n(G.magic_points)],
      ['四维', '臂力、悟性、身法、根骨各 +1'],
      ['附带', '把当时的武学修为存进 <code>relife/martial_lvl</code>，全服传闻，并记一条到 <code>log/zhuanshi</code>'],
    ].map((r) => '<tr><td><b>' + r[0] + '</b></td><td>' + r[1] + '</td></tr>').join('');
    return '<h2>转世重修</h2>' +
      '<p class="muted">这是这个游戏的天花板玩法：把一身经验和内力折成一次「重置」，换一份永久的身体加成。地点在 <a href="#/room/' + encodeURIComponent(R.room) + '">' + esc(R.roomShort) + '</a>（华山后山往上走），房间动作叫 <code>' + esc(R.action) + '</code>，还要再点一次 <code>' + esc(R.confirm) + '</code> 确认。</p>' +
      section('五道门槛都过了才能转', '<table class="verify"><thead><tr><th>条件</th><th>要求</th></tr></thead><tbody>' + gateRows + '</tbody></table>' +
        '<p class="muted">四门宗师内功是「任一」满足即可；武学修为两门里任一 300 级即可。源码里原本有一行「只有巫师能用」，现在是注释掉的，所有人都能转。</p>') +
      section('转完变成什么样', '<table class="verify"><thead><tr><th>项目</th><th>变化</th></tr></thead><tbody>' + gainRows + '</tbody></table>' +
        '<p><b>武功等级、门派、装备、存款都不动</b>——源码只改了经验和年龄。所以实际玩法是：拿满级的武功从 ' + n(R.cost.resetExp) + ' 经验重新往上刷，每一转都多一份永久加成。</p>') +
      section('转过之后有什么长期好处', '<ul class="plainlist">' +
        '<li>师门任务经验、潜能、威望、阅历按 <b>×(' + R.questBonus.base + ' + ' + R.questBonus.per + ' × 转世次数)% </b> 再乘一遍——一转就是 ×' + ((R.questBonus.base + R.questBonus.per) / 100).toFixed(1) + '，二转 ×' + ((R.questBonus.base + R.questBonus.per * 2) / 100).toFixed(1) + '。</li>' +
        '<li>四维和的天花板从 ' + R.statCapPer.base + ' 抬到 <b>' + R.statCapPer.base + ' + ' + R.statCapPer.per + ' × 转世次数</b>（登录时按这个查，超了会被扔到鬼门关附近的落点重生，防止改属性）。</li>' +
        '<li>九阴神功、南海玄功、不败神功、葵花魔功这些高门槛内功，学习时「经验不足 300 万 / 武学修为不够」的判断对转过世的人直接放行；蝙蝠步法这类按臂力/心性卡人的轻功也把转世次数算进臂力里。</li>' +
        '</ul>') +
      section('出处', '<p class="muted"><code>' + esc(R.files.room) + '</code>（门槛与结算）、<code>' + esc(R.files.quest) + '</code>（师门任务经验加成）、<code>' + esc(R.files.login) + '</code>（四维上限校验）。</p>');
  }

  function escortPage() {
    const E = D.escort;
    if (!E) return '<h2>护镖</h2><p class="muted">这一版数据里没有护镖的配置。</p>';
    const n = (x) => (+x || 0).toLocaleString('en-US');
    const DN = { '/d/xiangyang/biaoju': '襄阳镖局', '/d/beijing/haibin': '北京海滨' };
    const rm = (path0, text) => '<a href="#/room/' + encodeURIComponent(path0) + '">' + esc(text) + '</a>';
    const gateRows = [
      ['队伍人数', '2 到 4 人'],
      ['谁去接', '只有队伍首领能提，其他队员得站在林震南面前'],
      ['每人一天几次', E.dailyJobs + ' 次（按自然日重置）'],
      ['每人经验', '至少 ' + n(E.perPlayer.expMin) + '，而且得是「超脱」以上'],
      ['每人存款', '至少 ' + n(E.perPlayer.balanceMin) + ' 文（' + n(E.depositWen) + ' 文押金的一半门槛，防止赔不起）'],
      ['队伍总经验', '至少 ' + n(E.totalExpMin)],
      ['实力差距', '总经验低于 ' + n(E.spreadGate.totalBelow) + ' 时，队里最高和最低相差不能超过 ' + n(E.spreadGate.maxSpread)],
      ['身上不能有', '正在护的镖、别的 quest、job_busy、正在解密'],
      ['同时几支镖', '全场最多 ' + E.cartsAtOnce + ' 支，满了林震南会说「你来晚了」'],
    ].map((r) => '<tr><td><b>' + r[0] + '</b></td><td>' + r[1] + '</td></tr>').join('');
    const rewardRows = [
      ['经验', n(E.reward.expMin) + ' + random(' + n(E.reward.expRand) + ')，也就是 ' + n(E.reward.expMin) + '–' + n(E.reward.expMin + E.reward.expRand - 1)],
      ['潜能', '经验 ÷ ' + E.reward.potDiv + '，约 ' + n(Math.floor(E.reward.expMin / E.reward.potDiv)) + '–' + n(Math.floor((E.reward.expMin + E.reward.expRand - 1) / E.reward.potDiv))],
      ['押金', '退回 ' + n(E.reward.refundGold) + ' 两黄金，另外再给 ' + n(E.reward.bonusGold) + ' 两黄金'],
      ['丹药', E.reward.danChance + '% 概率再拿一颗冲脉丹[中品]（' + esc(E.reward.dan) + '）'],
      ['其它', '清掉 job_busy；有精英之书（db_exp）的话经验翻倍；全服传闻一支镖队平安到达'],
    ].map((r) => '<tr><td><b>' + r[0] + '</b></td><td>' + r[1] + '</td></tr>').join('');
    return '<h2>护镖</h2>' +
      '<p class="muted">福州福威镖局接的活：一队人押着镖车把镖银送到外地，路上会有人来抢。这是游戏里少数必须 <b>2–4 人组队</b>才能做的任务。</p>' +
      section('接镖门槛', '<p>走到 ' + rm(E.room, '福威镖局大厅') + '，对林震南说 <code>' + esc(E.ask) + '</code>（每条命令有 ' + E.askRefuse + '% 概率说「现在没镖」——源码是 <code>' + esc(E.askRefuseRule) + '</code>，多问两次）。满足下面全部条件才会真派活：</p><table class="verify"><thead><tr><th>条件</th><th>要求</th></tr></thead><tbody>' + gateRows + '</tbody></table>') +
      section('押金与失败代价', '<p>接镖时每人交 <b>' + E.depositGold + ' 两黄金</b>（' + n(E.depositWen) + ' 文，直接从存款里扣）。送到目的地，押金原样退回再补 5 两；失败的话这笔钱就赔给镖局，全服还会传一句「…及其镖队护镖失败！」。</p>' +
        '<p>什么算失败：镖车走一步之后 <b>' + E.idleFailSeconds + ' 秒</b>内既没人跟着护，也没有劫匪在打它，镖车就当丢了。</p>') +
      section('路上会发生什么', '<ul class="plainlist">' +
        '<li>镖车从内院驶出，跟着一名镖头——镖头的气血、内力、经验是<b>照着队里最强的那个队员复制的</b>，所以带个高手压阵很实在。</li>' +
        '<li>目的地只有两个：' + E.destinations.map((d) => rm(d, DN[d] || d)).join('、') + ' 随机一个（源码里就写死这两处）。</li>' +
        '<li>收货人是个随机生成的 NPC，接镖时先在地图上<b>随便走 5 步</b>，所以你到地方不一定一眼看见他——按名字找。</li>' +
        '<li>镖车每往一个房间走一步、且那个房间不是 <code>no_fight</code>，有 <b>' + E.robber.chance + '/' + E.robber.chanceBase + '（' + Math.round(100 * E.robber.chance / E.robber.chanceBase) + '%）</b>概率跳出劫匪。刚进一个房间的头 ' + E.robber.safeWindow[0] + '–' + E.robber.safeWindow[1] + ' 秒是安全窗口，这段时间不刷。</li>' +
        '<li>劫匪来自 ' + E.robber.titles + ' 个黑道帮派（天河帮、长鲸岛、神农帮…），实力跟着队里最强的人走，底子是 <b>' + n(E.robber.baseExp) + ' 经验、' + n(E.robber.qi) + ' 气血、各项武功 ' + E.robber.skills + ' 级</b>。</li>' +
        '<li>镖车本身装 <b>1,000–1,100 两镖银</b>——真被抢走也算护镖失败。</li>' +
        '</ul>') +
      section('交付与奖励', '<p>全队到齐、把镖车推到目的地、收货人也在场，队长用 <code>' + esc(E.deliver) + '</code> 交货。每人拿到：</p><table class="verify"><thead><tr><th>拿什么</th><th>多少</th></tr></thead><tbody>' + rewardRows + '</tbody></table>') +
      section('源码里那段算了半天的公式没人用', '<p class="muted">' + esc(E.unused) + '。所以<b>路程远近、打了几批劫匪、走错几步，对玩家实际到手的经验没有影响</b>——都是 ' + n(E.reward.expMin) + ' 到 ' + n(E.reward.expMin + E.reward.expRand - 1) + '。想多拿只能多做、带精英之书。</p>') +
      (E.deadRooms.length ? section('别找错镖局', '<ul class="plainlist">' + E.deadRooms.map((d) => '<li>' + rm(d.room, d.room.replace(/^\/d\//, '')) + '：' + esc(d.why) + '</li>').join('') + '</ul>') : '') +
      section('出处', '<p class="muted"><code>' + esc(E.files.header) + '</code>（接镖门槛、押金、目的地）、<code>' + esc(E.files.cart) + '</code>（镖车行进、劫匪概率、交付与奖励）、<code>' + esc(E.files.robber) + '</code>（劫匪实力与帮派名）、<code>' + esc(E.files.npc) + '</code>（林震南的问话与随机拒绝）。</p>');
  }

  function leaguePage() {
    const L = D.league;
    if (! L) return notFound();
    const n = (x) => Number(x).toLocaleString('en-US');
    const subRows = L.subs.map((k) => '<tr><td><code>league ' + (k === 'info' ? '' : k) + '</code></td><td>' +
      esc(({ info: '看自己同盟的人物、成员状态、声望', member: '看某个同盟的成员（要花 ' + L.memberJing + ' 精神、忙 ' + L.memberBusy + ' 秒）', dismiss: '强行解散一个同盟（巫师，权限 (arch) 以上）', top: '看同盟声望排名（前 ' + L.topN + ' 名，带本轮涨跌）', hatred: '看同盟的仇人榜（最多 ' + L.hatredMax + ' 人）', out: '退盟，敲两次生效，声望 −' + L.outPenalty + '%' })[k] || k) + '</td></tr>').join('');
    return '<h2>结义同盟</h2><div class="muted">这是<b>帮会</b>之外的第二层团体：几个玩家在队伍里一喊，就能结成一个「同盟」，有共同声望、共同仇人、自己的 <code>' + esc(L.interChannel) + '</code> 频道。它<b>不是</b>结拜（<code>swear</code> 那套义兄义弟），也<b>不是</b>门派/帮会——一个人可以既在帮会里、又在同盟里。</div>' +
      section('怎么建起来', '<p>队伍里有人敲 <code>team swear &lt;中文名字&gt;</code> 发起，队友一个个 <code>accept</code> 之后才算成。</p>' +
        '<div class="tw"><table class="verify"><thead><tr><th>条件</th><th>要求</th></tr></thead><tbody>' +
        '<tr><td>发起人经验</td><td class="n">≥ ' + n(L.expNeed) + '</td></tr>' +
        '<tr><td>名字长度</td><td>' + L.nameMin + '–' + L.nameMax + ' 字节的<b>中文</b></td></tr>' +
        '<tr><td>重名</td><td>不能和已有同盟或门派同名</td></tr>' +
        '<tr><td>队伍</td><td>所有人同一房间、都醒着、没人正在打架</td></tr>' +
        '<tr><td>已有组织</td><td>队里没人已经加入别的同盟</td></tr>' +
        '</tbody></table></div>' +
        '<p class="muted">初始声望 = ' + L.baseFlat + ' + 每个队员的经验 ÷ ' + n(L.expPerFame) + '（全部加起来）。所以带新人建帮初始声望高。</p>') +
      section('建起来之后', '<ul class="plainlist">' +
        '<li>所有成员自动获得 <code>' + esc(L.interChannel) + '</code> 频道，同盟内部说话用这条。</li>' +
        '<li>同盟有自己的<b>声望</b>，<code>top league</code> 能看排名（前 ' + L.topN + ' 名，并标出比上一轮涨了还是跌了）。</li>' +
        '<li>同盟会记住<b>仇人</b>：谁杀了同盟的人，就记谁一笔。</li>' +
        '</ul>') +
      section('声望怎么涨跌（PVP 才算）', '<ul class="plainlist">' +
        '<li>只有<b>玩家杀玩家</b>才计入，巫师之间的比划不算。</li>' +
        '<li>杀人方经验 <b>不到</b>死者 ' + L.fameExpRatio + ' 倍、且死者经验 ≥ ' + n(L.fameExpNeed) + ' 时：<br>' +
        '<code>delta = (死者经验 + 杀手阅历×' + L.scoreWeight + ' + 杀手威望×' + L.weiwangWeight + ') ÷ ' + n(L.fameDivisor) + '</code><br>' +
        '杀手同盟 <b>+delta</b>，死者同盟 <b>−delta</b>。</li>' +
        '<li>杀<b>同一同盟</b>的人：同盟声望直接 <b>−' + L.sameLeaguePenalty + '%</b>，杀手个人威望也 −' + L.sameLeaguePenalty + '%。</li>' +
        '<li>杀同盟的<b>仇人</b>：额外 <code>+仇恨值 ÷ ' + L.hatredBonusDiv + '</code>，还会全服传闻「为某某出了一口恶气」。</li>' +
        '<li>一方经验太少或差距太大，<code>delta = 0</code>，声望不变。</li>' +
        '</ul>' +
        '<p class="muted">举例：死者 30 万经验、杀手阅历 100、威望 10，delta = (300000 + 200 + 100) ÷ 1000 = 300。</p>') +
      section('仇人记录', '<p>每个同盟最多记 <b>' + L.hatredMax + '</b> 个仇人；满了就按仇恨值从低到高挤掉 <b>' + L.hatredRemoved + '</b> 个（一次多挤几个，免得频繁过滤）。同一个人反复被杀，仇恨值会累加。</p>') +
      section('子命令', '<div class="tw"><table class="verify"><thead><tr><th>输入</th><th>作用</th></tr></thead><tbody>' + subRows + '</tbody></table></div>' +
        '<p class="muted">巫师可以在命令后直接加同盟名或同盟成员的名字来查别人的同盟；<code>league dismiss</code> 需要 <code>(arch)</code> 以上权限。</p>') +
      section('退出与散伙', '<ul class="plainlist">' +
        '<li><code>league out</code> 会先问一次「真的要背弃当初的结义好友吗」，<b>再敲一次</b>才生效，同盟声望 <b>−' + L.outPenalty + '%</b>，并清掉你身上的同盟数据。</li>' +
        '<li>没有「盟主」这回事：玩家不能自己散伙，只有巫师能 <code>league dismiss</code> 强行解散（声望记录一起清掉）。</li>' +
        '</ul>') +
      section('出处', '<p class="muted"><code>' + esc(L.files.cmd) + '</code>（子命令与查询消耗）、<code>' + esc(L.files.daemon) +
        '</code>（<code>MAX_HATRED_PERSON ' + L.hatredMax + '</code>、<code>HATREDP_REMOVED ' + L.hatredRemoved + '</code>、声望公式）、<code>' +
        esc(L.files.swear) + '</code>（建盟条件与初始声望）、<code>' + esc(L.files.top) + '</code>（<code>top league</code> 榜）。</p>');
  }

  function famePage() {
    const F = D.fame;
    if (! F) return notFound();
    const n = (x) => Number(x).toLocaleString('en-US');
    const famList = F.fams.map((f) => esc(f.name)).join('、');
    const tiers = F.hatredTiers.map((t) => '&gt;' + n(t.over) + ' 的部分 <code>(x−' + n(t.over) + ')÷' + t.div + '+' + n(t.base) + '</code>').join('；否则 ');
    const fr = F.friends;
    const cmdRows = fr.cmds.map((c) => '<tr><td><code>friends ' + esc(c) + '</code></td><td>' +
      esc(({ '-list': '看好友列表（在线的亮色）', '-list_a': '看某个好友的资料页', '-add': '申请加好友，对方会收到提示', '-add -yes|-no|-qx': '同意／拒绝／取消申请', '-del': '删好友（要按两次确认）', '-del -yes': '确认删除', '-sms': '给好友发消息（离线也能留）', '-jilu': '看和某人的聊天记录', '-jilu -all': '看所有离线未读消息', '-jilu -wd': '只看某人的离线消息', '-jilu -clear': '清空和某人的记录', '-apply': '看收到的好友申请', '-yesno': '处理一条申请' })[c] || c) + '</td></tr>').join('');
    return '<h2>门派声望与门派仇人</h2><div class="muted">' +
      '门派和同盟各有一套<b>声望</b>，算法一模一样，但记的是不同集体：门派是你要拜进去的那个（少林、武当……），同盟是玩家自己 <code>team swear</code> 结出来的。这里写的是<b>门派</b>那一套，外加门派的<b>仇人榜</b>。' +
      '同盟那套见 <a href="#/league">结义同盟</a>。</div>' +
      section('两个榜', '<div class="tw"><table class="verify"><thead><tr><th>榜</th><th>怎么看</th><th>范围</th></tr></thead><tbody>' +
        '<tr><td>门派声望</td><td><code>top family</code></td><td>' + (F.topAll ? '把 ' + F.fams.length + ' 家门派<b>全部</b>列出来' : '列出门派') + '，每行带「今天比昨天涨跌多少」</td></tr>' +
        '<tr><td>门派仇人</td><td><code>hatred</code></td><td>你所在门派的仇人榜，显示前 <b>' + F.hatredShow + '</b> 人' + (F.hatredWizard ? '；巫师可以 <code>hatred &lt;门派名|玩家名&gt;</code> 查别派' : '') + '</td></tr>' +
        '</tbody></table></div>' +
        '<p class="muted">门派一共 ' + F.fams.length + ' 家：' + famList + '。</p>') +
      section('声望怎么涨跌', '<p>只有<b>玩家杀玩家</b>才算，而且同门相残、巫师互杀都<b>直接不算</b>。</p>' +
        '<p>条件：杀人方经验 &lt; 死者 ' + F.fameRatio + ' 倍，且死者经验 ≥ ' + n(F.fameExpNeed) + '。满足时：</p>' +
        '<p><code>delta = (死者经验 + 杀手阅历×' + F.scoreWeight + ' + 杀手威望×' + F.weiwangWeight + ') ÷ ' + n(F.fameDiv) + '</code><br>' +
        '杀手门派 <b>+delta</b>，死者门派 <b>−delta</b>。</p>' +
        '<ul class="plainlist">' +
        '<li>死者经验太少、或双方差距太大（杀人方经验 ≥ 死者 ' + F.fameRatio + ' 倍），<code>delta = 0</code>，声望不变。</li>' +
        '<li>声望有下限 <b>0</b>、上限 <b>' + n(F.fameCap) + '</b>（源码 <code>MAX_FAMILY_FAME</code>）。</li>' +
        '<li>举例：死者 30 万经验、杀手阅历 100、威望 10 → delta = (300000 + 200 + 100) ÷ 1000 = <b>300</b>。</li>' +
        '</ul>') +
      section('仇人怎么记', '<ul class="plainlist">' +
        '<li>杀人之后，死者门派会记下杀手：先 <code>经验÷' + n(F.hatredExpDiv) + ' + 1</code>，再分段压缩——' + tiers + '。</li>' +
        '<li>每个门派最多记 <b>' + F.hatredMax + '</b> 个仇人；满了按仇恨值从低到高一次挤掉 <b>' + F.hatredRemoved + '</b> 个（一次多挤几个，免得频繁过滤）。</li>' +
        '<li>同一个人反复被杀，仇恨值<b>累加</b>；<code>hatred</code> 榜只显示前 ' + F.hatredShow + ' 名。</li>' +
        '<li>仇恨有实际作用：杀本门仇人时，门派额外 <code>+仇恨值÷' + F.hatredBonusDiv + '</code> 声望，还会全服传闻「为某某讨回了公道」；同时这笔仇恨会<b>减掉</b>（减得比加得多）。</li>' +
        '</ul>') +
      section('声望到底有什么用（说实话）', '<div class="note">全库搜下来，门派声望只有两个读取点：<b><code>top family</code> 显示</b>，以及<b>建同盟时判重名</b>（<code>leagued.c</code> 里 <code>query_family_fame(fname)</code> 非空就不许用这个名字）。' +
        '它<b>不</b>影响收徒、商店、师门任务奖励或任何战斗数值——所以别为了「刷门派声望」去肝，先把等级和武功堆起来。</div>') +
      section('什么时候清零', '<ul class="plainlist">' +
        '<li>榜上的「涨跌」是拿<b>今天</b>的声望和<b>昨天</b>同一时刻的副本比（源码在心跳里跨天复制一份 <code>last_family_fame</code>），所以是「今天 vs 昨天」，不是「本轮」。</li>' +
        '<li>心跳 <b>' + F.heartbeat + ' 秒</b>（30 分钟）存一次盘。</li>' +
        (F.saturdayClear ? '<li>每周六清空<b>首席弟子</b>记录。</li>' : '') +
        (F.sundayClear ? '<li>每周日清空<b>五绝</b>记录。</li>' : '') +
        '</ul>') +
      section('顺带：好友系统还没开放', '<p><code>friends</code> 是整套好友＋离线留言＋好友申请，写得挺完整，但入口第一句就是：</p>' +
        '<p><code>if (!wizardp(me) &amp;&amp; me->query("id") != "' + esc(fr.onlyId || 'luoyun') + '")</code> → 「' + esc((fr.lockMsg || '').replace(/\\n$/, '')) + '」</p>' +
        '<p>也就是只有巫师和 id 为 <code>' + esc(fr.onlyId || 'luoyun') + '</code> 的账号能用。设计里的参数：好友上限 <b>' + fr.limit + '</b> 人、单条消息 ' + '1–' + fr.msgMin + ' 字节、每人最多留 <b>' + fr.smsCap + '</b> 条聊天记录。命令表：</p>' +
        '<div class="tw"><table class="verify"><thead><tr><th>输入</th><th>作用</th></tr></thead><tbody>' + cmdRows + '</tbody></table></div>' +
        '<p class="muted">这条也收在 <a href="#/dead">写了但没接上的功能</a> 里。</p>') +
      section('出处', '<p class="muted"><code>' + esc(F.files.daemon) + '</code>（<code>MAX_FAMILY_FAME ' + n(F.fameCap) + '</code>、<code>MAX_HATRED_PERSON ' + F.hatredMax + '</code>、<code>HATREDP_REMOVED ' + F.hatredRemoved + '</code>、声望与仇恨公式、心跳）、<code>' +
        esc(F.files.top) + '</code>（<code>top family</code>）、<code>' + esc(F.files.hatred) + '</code>（仇人榜）、<code>' + esc(F.files.friend) + '</code>（好友系统）。</p>');
  }

  // 设置项的中文说明：名字 -> 读它的地方在做什么
  const SET_MEAN = {
    wimpy: '气剩下百分之几时自动逃跑（再配合 <code>wimpy_apply</code>）',
    no_tell: '不接受这些人（或 all）千里传音',
    can_tell: '只接受这些人的千里传音',
    no_emote: '不接受这些人对你做表情动作（配偶除外）',
    can_emote: '单独放行这些人的表情动作',
    no_accept: '不接受这些人塞给你的东西',
    can_accept: '只接受这些人塞给你的东西',
    no_follow: '不允许这些人 follow 你',
    no_teach: '不教别人武功',
    no_story: '不接收剧情与 Boss 的提示',
    no_show: '别人 look 你时，不给他看你身上的东西',
    no_more: '关掉分页，一屏直接滚到底',
    brief: '走路时只显示房间名，不重复整段描述',
    look_window: '在室内也能看到「窗外景象」的一行',
    prompt: '自定义提示符（<b>源码里没人读</b>）',
    jam_talk: '多人同时找你说话时，<code>reply</code> 的应答方式',
    combatd: '战斗信息显示到什么程度（6 档）',
    combatd2: '看不看别人的战斗信息',
    careful: '<code>use</code> 从别人身上拿东西是有多确认一句',
    auto_ban: '进聊天室时自动 ban 名单里的人',
    auto_invite: '进聊天室时自动邀请名单里的人',
    auto_drinkout: '把喝空的水壶顺手扔到地上',
    auto_regenerate: '研究（research）之后自动 regenerate',
    auto_say: '进聊天室自动打招呼（<b>源码里没人读</b>）',
    can_snoop: '允许谁 snoop 你（<b>源码里没人读</b>）',
    keep_idle: '保持发呆状态（<b>源码里没人读</b>）',
    pure_say: '纯净说话模式（<b>源码里没人读</b>）',
    halt_age: '在聊天室里不长年龄',
    public: 'finger 里是否公开自己的资料',
    default_sign: '默认用第几个签名（<code>news post … with N</code> 也认这个）',
    sign1: '签名档一',
    sign2: '签名档二',
    sign3: '签名档三（由 <code>sprintf("env/sign%d")</code> 循环读）',
    sign4: '签名档四（同上）',
    sign5: '自动循环执行的命令组（最多 5 条，分号隔开）',
    no_autoultra: '成了大宗师也照旧在闲聊频道说话，不自动转宗师频道',
    wimpy_apply: 'wimpy 逃跑时顺手执行的命令，比如 <code>wimpy_apply exert recover</code>',
    invisible: '巫师隐身',
    immortal: '巫师不死',
    combat_test: '巫师战斗测试模式',
    msg_out: '巫师自定义出站消息颜色（字符串）',
    msg_in: '巫师自定义入站消息颜色（字符串）',
    no_prefix: '巫师关闭消息前缀',
  };

  function settingsPage() {
    const S = D.settings;
    if (!S) return notFound();
    const typeOf = (t) => {
      if (t.wiz) return '巫师';
      if (t.list) return '列表';
      if (t.num) return '数字';
      if (t.str) return '字符串';
      return '开关';
    };
    const sorted = S.terms.slice().sort((a, b) => (b.uses - a.uses) || a.name.localeCompare(b.name));
    const dead = S.terms.filter((t) => !t.uses);
    const dom = (k) => S.domains[k] || {};
    const domText = (k) => Object.keys(dom(k)).map((x) => '<code>' + esc(x) + '</code>=' + dom(k)[x]).join('、');

    let h = '<h2>设置、别名与几个开关</h2>' +
      '<p class="muted">游戏里有一整套 <code>set</code> 开关：聊天拦不拦、战斗信息显示多少、气低了跑不跑。这一页把 ' + S.terms.length + ' 个可设项、各自的类型和「源码里到底读不读」都列出来，顺带写清 <code>alias</code>、<code>nick</code>、<code>showitem</code>、<code>idle</code>。</p>';

    h += section('`set` 的语法与限制', '<table class="verify"><tbody>' +
      '<tr><td class="n">看全部</td><td><code>set</code> 列出你已经设的项；一项都没设会说「你目前没有设定任何环境变数」</td></tr>' +
      '<tr><td class="n">开关</td><td><code>set brief</code> 就是打开，值默认 <code>YES</code></td></tr>' +
      '<tr><td class="n">取值</td><td><code>set wimpy 40</code>、<code>set cannot …</code>；字符串／数字类<b>必须给值</b>，否则「你必须指明这个参数的内容」</td></tr>' +
      '<tr><td class="n">列表类</td><td>只能填字符串，逗号分隔；<code>set no_tell -a 某人</code> 追加、<code>-d</code> 删除，删空就自动取消这项</td></tr>' +
      '<tr><td class="n">上限</td><td>最多 <b>' + S.maxVars + '</b> 项；单项取值最长 <b>' + S.maxValLen + '</b> 字符；值不能为空</td></tr>' +
      '<tr><td class="n">白名单</td><td>只能设表里这些名字，其它一律「你只能设定规定的参数，请参见 help settings」；巫师专属项对普通玩家会回「只有巫师能用这个设定」</td></tr>' +
      '<tr><td class="n">取消</td><td><code>unset 名字</code></td></tr>' +
      '</tbody></table>');

    h += section('三个能选档位的开关', '<div class="tw"><table class="verify"><thead><tr><th>名字</th><th>可选值</th><th>作用</th></tr></thead><tbody>' +
      '<tr><td><code>combatd</code></td><td>' + domText('combatd') + '</td><td>自己看到的战斗信息详细程度：<code>normal</code> 全显示、<code>damage</code> 只在挨打时显示、<code>brief</code> 只显示双方受伤、<code>self</code> 只显示自己、<code>null</code> 全关、<code>new</code> 数字精简</td></tr>' +
      '<tr><td><code>combatd2</code></td><td>' + domText('combatd2') + '</td><td>别人的战斗信息：<code>all</code> 显示、<code>self</code> 屏蔽</td></tr>' +
      '<tr><td><code>jam_talk</code></td><td>' + domText('jam_talk') + '</td><td><code>none</code> 不阻塞、<code>half</code> 半阻塞、<code>abs</code> 阻塞（答完才显示下一条）</td></tr>' +
      '</tbody></table></div>' +
      '<p class="muted">这三项也可以直接打 <code>set combatd</code> 打开图形菜单选。</p>');

    h += section('全部可设项（按被读取的次数排）', '<div class="tw"><table class="verify"><thead><tr><th>名字</th><th>类型</th><th class="n">读它的文件</th><th>做什么</th></tr></thead><tbody>' +
      sorted.map((t) => '<tr><td><code>' + esc(t.name) + '</code></td><td>' + typeOf(t) + '</td><td class="n">' + (t.uses || '—') + '</td><td>' + (SET_MEAN[t.name] || '<span class="muted">没写说明</span>') + '</td></tr>').join('') +
      '</tbody></table></div>');

    h += section('设了也没人读的几项', '<p>下面这些在 <code>set</code> 的白名单里，但全库除了 <code>set.c</code> 自己<b>没有任何地方读它们</b>：</p>' +
      '<p>' + dead.map((t) => '<code>' + esc(t.name) + '</code>').join('、') + '</p>' +
      '<p class="muted">还有 <code>sign3</code>／<code>sign4</code> 看着是 0，其实是被 <code>sprintf("env/sign%d", i)</code> 这种循环动态读的，属于误判。</p>');

    h += section('`sign5`：每 2 秒自动跑的命令组', '<p>这一项最有用：<code>set sign5 命令1;命令2;命令3</code> 会用分号拆开，<b>最多执行前 5 条</b>，由 <code>inherit/char/char.c</code> 的心跳（2 秒一拍）调 <code>auto_cmd()</code> 逐条 <code>force_me</code> 跑一遍。</p>' +
      '<p><b>但前置条件是必须先设 <code>sign1</code></b>——源码第一句是 <code>if (!me->query("env/sign1") || !stringp(str = me->query("env/sign5"))) return 1;</code>，没设签名档一，命令组一条都不会执行。这也是为什么很多人「设了没反应」。</p>' +
      '<p class="muted">命令组里塞的应该是不会互相打架的短命令（<code>exert recover</code>、<code>eat</code> 之类）；心跳里连发 5 条，写重命令会被自身的 busy 挡掉一部分。</p>');

    h += section('`wimpy`：气低了自动跑', '<p><code>wimpy</code> 接受 <b>' + S.wimpyMin + '–' + S.wimpyMax + '</b> 的整数，表示「气剩下百分之几开始转进」，超范围直接打帮助。不带参数显示当前值。</p>' +
      '<p>配合 <code>wimpy_apply</code> 可以在逃跑的同时顺手做一件事，例如 <code>set wimpy_apply exert recover</code>。</p>');

    h += section('`alias`：给命令起短名', '<table class="verify"><tbody>' +
      '<tr><td class="n">查</td><td><code>alias</code> 列出全部；<code>alias</code> 后面只跟一个名字就是删除它</td></tr>' +
      '<tr><td class="n">设</td><td><code>alias sc score</code>，之后打 <code>sc</code> 就等于打 <code>score</code></td></tr>' +
      '<tr><td class="n">传参</td><td>' + (S.aliasMaxArgs ? '<code>$1</code>、<code>$2</code>… 是第几个参数' : '') + '，' + (S.aliasStar ? '<code>$*</code> 是全部参数' : '') + '，例如 <code>alias pb put $1 in $2</code> 之后 <code>pb bandage bag</code></td></tr>' +
      '<tr><td class="n">不能做的</td><td>' + (S.aliasNoBuiltin ? '不能覆盖已有的常用命令（「动词 X 是一个常用命令，你不能替代它」），也不能把 <code>alias</code> 自己改掉' : '不能覆盖已有命令') + '</td></tr>' +
      '</tbody></table>');

    h += section('绰号、展示与发呆', '<div class="tw"><table class="verify"><thead><tr><th>命令</th><th>规则</th></tr></thead><tbody>' +
      '<tr><td><code>nick 内容</code></td><td>给自己起绰号，最多 <b>' + S.nickMax + '</b> 字节；支持 <code>$RED$</code> 这类颜色宏（源码里至少 ' + S.nickColorMacros + ' 种）；<code>nick none</code> 取消</td></tr>' +
      '<tr><td><code>showitem</code></td><td>向全服展示一件东西，需要 <b>' + (S.showExp / 10000) + ' 万经验</b>，两次之间隔 ' + S.showCd + ' 秒</td></tr>' +
      '<tr><td><code>idle &lt;玩家&gt; [次数]</code></td><td>发呆神功：要学过 <code>idle-force</code> 且至少 <b>' + S.idleSkillMin + '</b> 级；不到 <b>' + S.idleFarMin + '</b> 级只能对同一间屋的人用；每次扣 <b>' + S.idleJing + '×次数</b> 精神与同等潜能，冷却 ' + S.idleCd + ' 秒。对方会先经过一轮判定（经验与 idle-force 等级），没通过就「没有任何效果」</td></tr>' +
      '</tbody></table></div>');

    h += section('出处', '<p class="muted"><code>' + esc(S.files.set) + '</code>（白名单、<code>MAX_ENV_VARS ' + S.maxVars + '</code>、三张枚举表）、<code>' +
      esc(S.files.wimpy) + '</code>、<code>' + esc(S.files.alias) + '</code>、<code>' + esc(S.files.nick) + '</code>、<code>' + esc(S.files.showitem) + '</code>、<code>' + esc(S.files.idle) + '</code>；「读它的文件」是构建时扫全库 <code>env/名字</code> 数出来的。</p>');
    return h;
  }

  function chatPage() {
    const C = D.chat;
    if (!C) return notFound();
    const how = (c) => {
      if (c.only === 'wiz') return '巫师（至少 ' + (c.id === 'wiz' ? C.wizLevel : C.wizLevel) + ' 级）';
      if (c.only === 'arch') return '只有 (arch)';
      if (c.only === 'party') return '已加入帮派';
      if (c.only === 'family') return '同门（拜同一个师父）';
      if (c.only === 'league') return '同盟成员';
      if (c.id === 'ic') return '成年（' + C.icAge + ' 岁以上）';
      if (c.id === 'ultra') return '大宗师（否则「等你成了大宗师再使用这个频道吧」）';
      if (c.id === 'jiaoyi') return '<b>玩家用不了</b>（源码直接拒绝，只有系统在用）';
      if (c.id === 'shout') return '内力 ≥ ' + C.shoutNeed + '，每次扣 ' + C.shoutCost[1] + '+random(' + C.shoutCost[0] + ')';
      if (c.id === 'rumor') return '精神 > ' + C.rumorJingNeed + '，每次扣 ' + C.rumorJing;
      return '所有玩家';
    };
    const note = (c) => {
      const a = [];
      if (c.intermud) a.push('跨站');
      if (c.anonymous) a.push('匿名');
      if (c.listenOnly) a.push('只能听');
      if (!c.emotable) a.push('不支持 <code>chat* 动作</code>');
      if (c.noLog) a.push('不写频道日志');
      return a.join('、') || '—';
    };
    const pub = C.chans.filter((c) => ['chat', 'rumor', 'sos', 'party', 'family', 'inter', 'bill', 'ultra', 'ic', 'rultra', 'shout', 'jiaoyi'].includes(c.id));

    let h = '<h2>聊天与频道</h2>' +
      '<p class="muted">说话分三层：<b>房间里</b>（say／whisper／emote）、<b>全服频道</b>（chat／rumor／sos…）、<b>隔空私聊</b>（tell／reply）。这一页把每一层的限制、代价和源码里的数字都列出来。</p>';

    h += section('全服频道一览', '<div class="tw"><table class="verify"><thead><tr><th>打什么</th><th>显示成</th><th>谁能用</th><th>备注</th></tr></thead><tbody>' +
      pub.map((c) => '<tr><td><code>' + esc(c.id) + ' 内容</code></td><td>' + esc(c.sample) + '</td><td>' + how(c) + '</td><td>' + note(c) + '</td></tr>').join('') +
      '</tbody></table></div>' +
      '<p class="muted">源码里其实还有 <code>sys</code>、<code>wiz</code>、<code>debug</code> 三条巫师专用线，玩家打不出去。</p>');

    h += section('频道是「说过才订」', '<ul class="plainlist">' +
      '<li>第一次在某个频道说话，会自动订上，并提示「<b>你打开了X频道</b>」。订了才收得到别人的消息。</li>' +
      '<li><code>tune</code> 不带参数列出你在听哪些频道；<code>tune chat</code> 把闲聊关掉。想重新打开，<b>在那个频道说一句话就行</b>——没有单独的「打开」命令。</li>' +
      (C.chans.some((c) => c.listenOnly) ? '<li><code>rultra</code>（塞外宗师）是<b>只能听</b>的：对它说话会回「这个频道只能用来听取别人的交谈」。</li>' : '') +
      '<li>大宗师在 <code>chat</code> 里说话会被自动转到 <code>ultra</code>（设了 <code>env/no_autoultra</code> 才保留在原频道）。</li>' +
      '</ul>');

    h += section('发不出去、或者要付代价的情况', '<table class="verify"><tbody>' +
      '<tr><td class="n">还没出生／没注册</td><td>「你还没出生呢。。。」「你必须在注册以后才能够使用各种频道」</td></tr>' +
      '<tr><td class="n">一句话太长</td><td>超过 <b>' + C.maxLen + '</b> 个字：「一句话说这么长不累么？」</td></tr>' +
      '<tr><td class="n">刷屏</td><td>' + C.cooldown + ' 秒内发<b>完全相同</b>的内容会被拒：「不要在短期内使用频道发布重复的信息」</td></tr>' +
      '<tr><td class="n">频道被关</td><td>身上有 <code>chblk_on</code> 标记时一律「你的频道被关闭了！」；被禁言（<code>ban_say</code>）则直接没反应</td></tr>' +
      '<tr><td class="n">造谣</td><td>扣 <b>' + C.rumorJing + '</b> 点精神（不足 ' + C.rumorJingNeed + ' 就不行）；身上带 <code>rumor generator</code> 可以免扣</td></tr>' +
      '<tr><td class="n">造谣的后果</td><td>源码里谣言带 <code>anonymous</code>：全服看到的署名是「某人」，但会同时给巫师频道发一条「谁谁正在向 rumor 频道发出信息」，并记进 NPC 的报告</td></tr>' +
      '<tr><td class="n">长啸</td><td>内力不到 <b>' + C.shoutNeed + '</b> 喊不出来；喊一次扣 <b>' + C.shoutCost[1] + ' + random(' + C.shoutCost[0] + ')</b> 点内力</td></tr>' +
      '<tr><td class="n">不许说话的屋子</td><td>房间设了 <code>no_say</code> 时，<code>say</code>／<code>whisper</code>／<code>emote</code> 都会被拦，提示房间里写好的那句话（比如「这个地方不能讲话」）</td></tr>' +
      '</tbody></table>');

    h += section('私聊：tell／reply／whisper', '<div class="tw"><table class="verify"><thead><tr><th>命令</th><th>范围</th><th>注意</th></tr></thead><tbody>' +
      '<tr><td><code>tell &lt;id&gt; 内容</code></td><td>全服，隔空</td><td>对方把 <code>tell</code> 频道关了（<code>tune tell</code>）就发不出去：「但某某已经把tell频道关掉了」；巫师不受此限。对方设了 <code>env/no_tell</code> 匹配你的 id 也会被拒</td></tr>' +
      '<tr><td><code>reply 内容</code></td><td>回上一条 tell 的人</td><td>没人和你说过话会提示「刚才没有人和你说过话」；<code>env/jam_talk</code> 设成 <code>2</code> 是阻塞式，答完才显示下一条</td></tr>' +
      '<tr><td><code>whisper &lt;id&gt; 内容</code></td><td><b>同一间屋</b>，人和 NPC 都行</td><td>旁人只看到「某某在某某耳边小声地说了些话」</td></tr>' +
      '<tr><td><code>say 内容</code>（输入 <code>&#39;</code> 或单引号也行）</td><td>同一间屋</td><td>不写内容就是「你自言自语不知道在说些什么」</td></tr>' +
      '</tbody></table></div>' +
      '<p class="muted">tell 还有两个软钉子：同一对象 <b>' + C.tellBurst + '</b> 条以上且间隔不到 <b>' + C.tellBurstWin + ' 秒</b>会给自己打上 <code>chblk_tell</code>；对方发呆超过 <b>' + C.tellIdleWarn + ' 秒</b>会提醒「恐怕不会马上回答你」。对方正在编辑器里则会提示「对方好像正在编辑档案」。</p>');

    h += section('表情动作：`chat* hi`', '<ul class="plainlist">' +
      '<li>频道里带动作：<code>chat* hi</code>；房间里：<code>emote hi</code> / <code>hi</code>。<code>semote</code> 列动作表。</li>' +
      '<li>对别人做动作时，对方设了 <code>env/no_emote</code>（`all` 或你的 id）就会被挡：「这个人不想接受你的动作」——<b>但配偶例外</b>（<code>couple/id</code> 相等时照做）。</li>' +
      '<li>对方可以用 <code>env/can_emote</code> 单独放行某些 id。</li>' +
      (C.helpDoc ? '<li>官方帮助：<code>help channels</code> 列了 10 个公开频道和 6 条私人频道，<code>help settings</code> 讲 <code>no_tell</code>／<code>can_tell</code>／<code>jam_talk</code> 这些设置。</li>' : '') +
      '</ul>');

    h += section('客户端里的频道菜单', '<p><code>liaotian pindao</code> 会弹一个 11 项的选单，选完直接在输入框里填内容：</p>' +
      '<p>' + C.menu.map((m) => '<code>liaotian ' + esc(m.id) + '</code>（' + esc(m.label) + '）').join('、') + '</p>' +
      '<p class="muted">只打 <code>liaotian</code> 默认是闲聊频道；<code>liaotian voice …</code> 发语音，客户端不支持时提示「你的客户端版本不支持语音消息」。</p>');

    h += section('出处', '<p class="muted"><code>' + esc(C.files.daemon) + '</code>（频道表、长度 ' + C.maxLen + '、冷却 ' + C.cooldown + ' 秒、谣言/长啸代价、<code>only</code> 过滤）、<code>' +
      esc(C.files.cmd) + '</code>（<code>liaotian</code>）、<code>' + esc(C.files.tune) + '</code>（<code>tune</code>）、<code>' + esc(C.files.tell) + '</code>、<code>' +
      esc(C.files.reply) + '</code>、<code>' + esc(C.files.whisper) + '</code>、<code>' + esc(C.files.say) + '</code>、<code>' + esc(C.files.emote) + '</code>、<code>' +
      esc(C.files.help) + '</code>。</p>');
    return h;
  }

  function giftPage() {
    const G = D.gift;
    if (!G) return notFound();
    const it = (id) => {
      const e = (D.items && D.items[id]) || null;
      return e && e.name ? '<a href="#/item/' + enc(id) + '">' + esc(e.name) + '</a>' : '<code>' + esc(id.split('/').pop()) + '</code>';
    };
    const span = (g) => (g.dayMin === g.dayMax ? g.month + ' 月 ' + g.dayMin + ' 日' : g.month + ' 月 ' + g.dayMin + '–' + g.dayMax + ' 日');
    const sorted = G.gifts.slice().sort((a, b) => a.month - b.month || a.dayMin - b.dayMin);
    let h = '<h2>节日礼包</h2>' +
      '<p class="muted">游戏按<b>现实日历</b>发节日礼物：到日子上线就自动塞进背包，每个节日每天一次。这一页把日期、礼物和「春节在线抽奖」的规则列清楚。</p>';

    h += section('哪些日子有礼包', '<div class="tw"><table class="verify"><thead><tr><th>节日</th><th class="n">现实日期</th><th>给什么</th></tr></thead><tbody>' +
      sorted.map((g) => '<tr><td>' + esc(g.name) + '</td><td class="n">' + esc(span(g)) + '</td><td>' + g.items.map(it).join('、') + '</td></tr>').join('') +
      '</tbody></table></div>' +
      '<p class="muted">一共 <b>' + sorted.length + '</b> 个节日。礼物是从该节日的清单里<b>随机取一件</b>，清单只有一件时就是它。</p>');

    h += section('怎么发', '<ul class="plainlist">' +
      '<li>心跳每 <b>' + G.heartbeat + ' 秒</b>检查一次，<b>不需要打命令</b>；节日当天上线就会被塞进背包，同时提示「你获得了一…」。</li>' +
      '<li>同一个节日、同一天只给一次（存档里记 <code>holiday/节日名/day日期</code>），同一个角色当天不会重复拿。</li>' +
      '<li>节日过完，这条标记会被清掉——<b>明年还能再领</b>。</li>' +
      '<li>日期用的是<b>现实时间</b>（<code>localtime</code>），不是游戏里的春夏秋冬（游戏里一天 4 分钟，见 <a href="#/nature">天时</a>）。</li>' +
      '</ul>' +
      '<p class="muted">源码里还有一条「春节2（2 月 1–3 日）」被 <code>/* */</code> 注释掉了，所以那几天没有礼包。</p>');

    h += section('春节在线抽奖（在线的才有）', '<table class="verify"><tbody>' +
      '<tr><td class="n">时间</td><td>' + G.online.month + ' 月 ' + G.online.dayMin + '–' + G.online.dayMax + ' 日，每天 <b>' + G.online.hourMin + ':00–' + G.online.hourMax + ':00</b></td></tr>' +
      '<tr><td class="n">谁有资格</td><td>在线、活着、非巫师，并且<b>' + G.online.need.join('／') + ' 三项都 ≥ ' + G.online.needLv + ' 级</b></td></tr>' +
      '<tr><td class="n">给什么</td><td>从合格玩家里随机挑 <b>1 个</b>，加 <b>' + G.online.yuanbao + ' 元宝</b>，全服公告</td></tr>' +
      '<tr><td class="n">多久一次</td><td><b>每天最多一次</b>：要在 ' + G.online.hourMin + ':00–' + G.online.hourMax + ':00 之间、且服务器时间正好落在整分（<code>localtime</code> 的秒数为 0）时抽；<code>chunjie_flag</code> 出了时段才复位，所以整个活动最多 ' + (G.online.dayMax - G.online.dayMin + 1) + ' 次</td></tr>' +
      '</tbody></table>' +
      '<p class="muted">这个抽奖只发元宝、不发文凭，且<b>只看抽奖那一刻在不在线</b>——挂机也有机会，但技能不到 ' + G.online.needLv + ' 级就进不了候选池。因为一天只抽一次，中奖概率大致等于「你在那个整分在线」的概率乘上「被随机挑中」。</p>');

    h += section('出处', '<p class="muted"><code>' + esc(G.files.daemon) + '</code>：<code>gift_data</code>（' + sorted.length + ' 个节日）、<code>chunjie_online</code>（春节在线奖励）、<code>check_gift()</code>（每天一次）、心跳 ' + G.heartbeat + ' 秒。</p>');
    return h;
  }

  function naturePage() {
    const N = D.nature;
    if (!N) return notFound();
    const n = (x) => Number(x).toLocaleString('en-US');
    const scale = N.dateScale;
    const secPerDay = N.dayBase / scale;
    const min = (x) => (x < 60 ? Math.round(x) + ' 秒' : (x / 60).toFixed(1) + ' 分钟');
    const hourSec = 3600 / scale;
    const phaseSec = 3 * hourSec;
    let h = '<h2>天时：昼夜、季节与天气</h2>' +
      '<p class="muted">野外房间的第一行天色、正午会不会生病、今天下不下雨，都由 <code>natured.c</code> 一个心跳在管。这一页把时间换算、八个时段、十二套天气和生病判定都摊开。</p>';

    h += section('时间过得多快', '<table class="verify"><tbody>' +
      '<tr><td class="n">1 现实秒</td><td>= 游戏 <b>' + scale + ' 秒</b>（源码 <code>localtime((t % ' + n(N.dayBase) + ') * ' + scale + ')</code>）</td></tr>' +
      '<tr><td class="n">游戏 1 天</td><td>≈ <b>' + min(secPerDay) + '</b> 现实时间（' + n(Math.round(secPerDay)) + ' 秒）</td></tr>' +
      '<tr><td class="n">游戏 1 小时</td><td>≈ <b>' + hourSec.toFixed(1) + ' 秒</b>；每个时段（3 游戏小时）≈ <b>' + phaseSec.toFixed(0) + ' 秒</b></td></tr>' +
      '<tr><td class="n">游戏 1 年</td><td>源码里 <code>LT_YEAR = t / ' + n(N.dayBase) + '</code>，也就是<b>现实一天涨一岁</b>；而月、日是在这压缩出来的一天里循环走完一整年</td></tr>' +
      '</tbody></table>' +
      '<p class="muted">所以「春、夏、秋、冬」是<b>按现实时间每天轮一遍</b>的，不是慢慢过。想知道现在几点，打 <code>time</code> 或看野外房间第一行。</p>');

    h += section('八个时段', '<div class="tw"><table class="verify"><thead><tr><th class="n">游戏时刻</th><th>开始时全服播的一句</th><th>look 看到的天空</th></tr></thead><tbody>' +
      N.phases.map((p2) => '<tr><td class="n">' + p2.hour + ':00</td><td>' + esc(p2.msg || '') + '</td><td class="muted">' + esc(p2.desc || '') + '</td></tr>').join('') +
      '</tbody></table></div>' +
      '<p class="muted">时段一换，所有<b>野外</b>房间的 <code>look</code> 第一行就跟着变（<code>outdoor_room_description()</code>），室内看不到。</p>');

    h += section('十二套天气：每天午夜抽一套', '<p>每天午夜（<code>event_midnight</code>）按当前季节随机三选一：雨、晴、风。抽中的那套表会替换当天的时段描述。</p>' +
      '<div class="tw"><table class="verify"><thead><tr><th class="n">季节</th><th>天气</th><th>中午看到的天空</th></tr></thead><tbody>' +
      N.weather.map((w, i) => {
        const nm = { rain: '下雨', sun: '晴', wind: '刮风' }[w.name] || w.name;
        const first = i === 0 || N.weather[i - 1].season !== w.season;
        const cnt = N.weather.filter((x) => x.season === w.season).length;
        return '<tr>' + (first ? '<td class="n" rowspan="' + cnt + '">' + esc(w.season) + '</td>' : '') +
          '<td>' + esc(nm) + ' <span class="muted">' + esc(w.file) + '</span></td><td class="muted">' + esc(w.noon || w.desc) + '</td></tr>';
      }).join('') +
      '</tbody></table></div>' +
      '<p class="muted">雨、风这两套的描述与晴天不同（例如雨天正午是「阳光下的一整片绿」，刮风另有说法），这就是为什么同一个房间今天和昨天看到的天色不一样。</p>');

    h += section('季节切换的四句广播', '<ul class="plainlist">' +
      N.seasonTitles.map((t) => '<li>' + esc(t) + '</li>').join('') +
      '<li class="muted">' + N.seasonTitles.length + ' 条分别对应 3/21、6/22、9/23、12/22 的午夜，频道里带【季节天时】前缀。</li>' +
      '</ul>');

    h += section('正午会生病（只在野外）', '<p>每天正午，对<b>所有活着的、站在户外的</b>玩家各判一次：</p>' +
      '<ol class="plainlist">' +
      '<li>先 <code>random(' + N.noon.chance + ')</code> —— <b>只有 1/' + N.noon.chance + ' 的人会被判</b>，其余直接跳过。</li>' +
      '<li>按月份选病：春（3–5）' + esc((N.noon.ill[0] || {}).msg || '') + '；夏（6–8）' + esc((N.noon.ill[1] || {}).msg || '') + '；秋（9–11）' + esc((N.noon.ill[2] || {}).msg || '') + '；冬（12–2）' + esc((N.noon.ill[3] || {}).msg || '') + '。</li>' +
      '<li>再有 1/' + N.noon.feverChance + ' 的概率改成「' + esc((N.noon.fever || {}).msg || '偶感风寒') + '」。</li>' +
      '<li>抵抗值 = <code>体质÷2 + random(体质)</code>' + (N.noon.warm ? ' ＋保暖（伤寒、冻伤要「保暖」，中暑反而<b>减</b>保暖）' : '') + '，再加病的基准值（伤寒/冻伤/咳嗽/中暑各有 <code>ic</code>）。</li>' +
      '<li>抵抗值 <b>&lt; ' + N.noon.need + '</b> 就中招，病重程度 = <code>' + N.noon.need + ' − 抵抗值</code>。</li>' +
      '</ol>' +
      '<table class="verify"><thead><tr><th>病</th><th class="n">月份</th><th class="n">ic</th></tr></thead><tbody>' +
      N.noon.ill.map((x) => '<tr><td>' + esc(x.id) + ' <span class="muted">' + esc(x.msg) + '</span></td><td class="n">' + x.months.join('/') + '</td><td class="n">' + x.ic + '</td></tr>').join('') +
      '</tbody></table>' +
      '<p class="muted">结论：<b>体质低、还在野外挂着</b>的人更容易在正午中招；穿保暖的衣服在冬天有用，夏天反而更容易中暑。病症怎么治见 <a href="#/heal">恢复</a>。</p>');

    h += section('出处', '<p class="muted"><code>' + esc(N.files.daemon) + '</code>（<code>GAME_TIME</code> 偏移 ' + n(N.epoch) + '、<code>DATE_SCALE ' + scale + '</code>、时段切换、<code>event_midnight</code> 抽天气、<code>event_noon</code> 生病）、<code>' +
      esc(N.files.table) + '</code>（八个时段）、<code>' + esc(N.files.weatherDir) + '*.{rain,sun,wind}</code>（十二套天气）。</p>');
    return h;
  }

  function expPage() {
    const E = D.exp;
    if (!E) return notFound();
    const n = (x) => Number(x).toLocaleString('en-US');
    const lv = [10, 25, 50, 75, 100, 125, 150, 200, 250, 300, 400, 500];
    const need = (l) => (l + 1) * (l + 1);
    const gate = (l) => Math.ceil(Math.pow(l, 3) / E.gateDiv);
    const per = (l, a) => 1 + Math.floor(a * E.gainDiv / (l + E.gainDiv));
    let h = '<h2>武功等级怎么涨</h2>' +
      '<p class="muted">「练了半天不涨」几乎都是这一页的三条规则在管：每级要多少熟练度、多少经验才允许涨、每次练功折多少熟练度。</p>';

    h += section('三条规则', '<table class="verify"><tbody>' +
      '<tr><td class="n">每级要多少</td><td>升到下一级需要 <code>(当前等级 + 1)²</code> 熟练度。1→2 级只要 4 点，100→101 级要 <b>10,201</b> 点，500→501 级要 <b>251,001</b> 点</td></tr>' +
      '<tr><td class="n">经验门槛</td><td>实战经验必须 <b>≥ 等级³ ÷ ' + E.gateDiv + '</b> 才允许涨。100 级要 100,000 经验，200 级要 800,000，300 级要 2,700,000——<b>这是「卡级」最常见的原因</b>，练功动作照样能做，但熟练度不会变成等级</td></tr>' +
      '<tr><td class="n">每次折多少</td><td>练功给的原始点数 <code>a</code> 会先折算：<code>1 + a × ' + E.gainDiv + ' ÷ (等级 + ' + E.gainDiv + ')</code>。等级越高折得越狠：10 级时 a=10 能折 <b>' + per(10, 10) + '</b> 点，200 级时只有 <b>' + per(200, 10) + '</b> 点</td></tr>' +
      '</tbody></table>' +
      '<p class="muted">三条叠起来的效果：前期几十点熟练度升一级，后期要几十万点，而且每点还要先打一次折。</p>');

    h += section('等级对照表', '<div class="tw"><table class="verify"><thead><tr><th class="n">等级</th><th class="n">升下一级要的熟练度</th><th class="n">实战经验门槛</th><th class="n">每次 +10 原始点折成</th><th class="n">折成后要练几次</th></tr></thead><tbody>' +
      lv.map((l) => '<tr><td class="n">' + l + '</td><td class="n">' + n(need(l)) + '</td><td class="n">' + n(gate(l)) + '</td><td class="n">' + per(l, 10) + '</td><td class="n">' + n(Math.ceil(need(l) / per(l, 10))) + '</td></tr>').join('') +
      '</tbody></table></div>' +
      '<p class="muted">最后一列按「每次练功原始 +10 点」算，实际练功一次给多少见 <a href="#/train">修炼</a>；同样一次练功，等级越低越划算。</p>');

    h += section('三类「认知类」技能会给额外加成', '<p>如果你学过这几门，练功时原始点数会先加成：<code>a += a × 认知等级 ÷ ' + E.cognizeDiv + '</code>。' +
      '也就是认知类每 5 级多给 1%。</p>' +
      '<table class="verify"><tbody>' + E.cognize.map(([k, t]) => '<tr><td class="n">' + esc(t) + '</td><td><code>' + esc(k) + '</code> 加成所有' + esc(t) + '类技能（它自己不加自己）</td></tr>').join('') + '</tbody></table>');

    h += section('死一次会掉级', '<p><b>经验不到 ' + n(E.deathMinExp) + ' 的保护期不掉</b>；超过之后每次死亡：</p>' +
      '<ul class="plainlist">' +
      '<li>每门武功的熟练度先扣 <code>((等级+1)² + 1) ÷ ' + E.deathLossDiv + '</code>。</li>' +
      '<li>扣成负数时<b>掉一级</b>，并把熟练度补回 <code>(等级+1)² + 1</code> 那一档。</li>' +
      '<li>掉到 1 级以下就直接从技能表里删掉。</li>' +
      '</ul>' +
      '<p class="muted">所以 ' + n(E.deathMinExp) + ' 经验以下随便死；以上每死一次都实打实掉等级，越高级的武功掉得越疼（平方关系）。</p>');

    h += section('忘掉武功（`abandon`）的另一套规则', '<p><code>abandon</code> 不走上面那套熟练度，而是<b>直接把等级砍到 ' + E.expellMinLv + ' 级</b>（原本就低于 ' + E.expellMinLv + ' 级的直接删掉）。另外对 <code>parry</code>／<code>dodge</code>／<code>throwing</code>／<code>force</code> 这几类基本技能是整门删除，不留 ' + E.expellMinLv + ' 级。</p>' +
      '<p class="muted">花 1,000,000 经验以上的人还忘不掉实战经验，见 <a href="#/vip">VIP</a>。</p>');

    h += section('出处', '<p class="muted"><code>' + esc(E.files.skill) + '</code>：<code>' + esc(E.files.improve) + '</code>（折算公式、熟练度比较、认知加成）、<code>' + esc(E.files.gate) + '</code>（等级³÷' + E.gateDiv + ' 经验门槛）、<code>' + esc(E.files.death) + '</code>（死亡掉级）、<code>skill_expell_penalty()</code>（忘掉武功）。</p>');
    return h;
  }

  function begPage() {
    const G = D.beg || {};
    const n2 = (x) => Number(x || 0).toLocaleString('en-US');
    const spDiv = G.spDiv || 10;
    const dpDiv = G.dpValueDiv || 5;
    const getDiv = G.getDiv || 5;
    const sp = (lv) => Math.max(G.spMin || 1, Math.floor(Math.pow(lv, 3) / spDiv));
    const rate = (lv, dp) => Math.round((100 * sp(lv)) / (sp(lv) + dp));
    const mv = (id) => ((G.money || []).find((m) => m.id === id) || { value: 0 }).value;
    const dps = [
      { name: '1 两银子', dp: 300 + Math.floor(mv('silver') / dpDiv) },
      { name: '1 两黄金', dp: 300 + Math.floor(mv('gold') / dpDiv) },
      { name: '5 两黄金', dp: 300 + Math.floor((5 * mv('gold')) / dpDiv) },
      { name: '10 两黄金', dp: 300 + Math.floor((10 * mv('gold')) / dpDiv) },
    ];
    const lvs = [20, 30, 50, 80, 100];
    const tbl = (head, rowsHtml) => '<table class="verify"><thead><tr>' + head.map((h) => '<th>' + esc(h) + '</th>').join('') + '</tr></thead><tbody>' + rowsHtml + '</tbody></table>';
    const parts = [];
    parts.push('<h2>乞讨：丐帮要饭的完整算法</h2>');
    parts.push('<p class="lead">丐帮专属的一条生财路：<code>beg &lt;人&gt;</code>，等 3 秒，成了对方丢给你一点钱。它和偷窃几乎是镜像关系——<b>偷窃只许偷 NPC，乞讨反而能向玩家伸手</b>；偷窃失手会被当场打死，乞讨失手最多挨一句「滚」。</p>');

    parts.push(section('门槛与对象：谁能要、能向谁要', '<ul class="tight">' +
      '<li><b>只有丐帮</b>：<code>if (me-&gt;query("family/family_name") != "丐帮") return notify_fail("只有乞丐才能乞讨！");</code></li>' +
      '<li>命令只认一个参数 <code>beg &lt;人&gt;</code>。帮助里写的 <code>beg &lt;某物&gt; from &lt;某人&gt;</code> 是旧文案，源码只把第一个词当对象名（<code>present(arg, environment(me))</code>），照帮助那样写反而不认识。</li>' +
      '<li>不能向丐帮同门要（<code>你不能向乞丐乞讨！</code>）、玩家不能向巫师要、不能要自己。</li>' +
      '<li>你自己不能忙、不能正在打架；对方也不能正在打架。</li>' +
      '<li>对方身上得有钱，按 <code>gold</code> → <code>silver</code> → <code>coin</code> 找第一样；带 <code>equipped</code> 或 <code>no_drop</code> 的不算（「这是那人的随身家伙」）。</li>' +
      '</ul>'));

    const moneyRows = (G.money || []).map((m) => '<tr><td>' + esc(m.id) + '</td><td>' + esc(String(m.unit || '')) + '</td><td>' + n2(m.value) + '</td><td>' + n2(Math.floor(m.value / dpDiv)) + '</td></tr>').join('');
    const rateRows = lvs.map((lv) => '<tr><td>' + lv + '</td><td>' + n2(sp(lv)) + '</td>' + dps.map((d) => '<td>' + rate(lv, d.dp) + '%</td>').join('') + '</tr>').join('');
    parts.push(section('怎么算成功：立方对精神', '<p>按下命令后有 ' + n2(G.delay || 3) + ' 秒窗口，期间对方走开或钱没了就白忙。判定如下：</p>' +
      '<ul class="tight">' +
      '<li>你的战斗力 <code>sp = 乞讨等级³ ÷ ' + spDiv + '</code>（最低 ' + (G.spMin || 1) + ' 点）——<b>立方</b>，所以等级越高涨得越快。</li>' +
      '<li>对方的抵抗力 <code>dp = 对方当前精神 + 身上钱的面值 ÷ ' + dpDiv + '</code>。</li>' +
      '<li><code>random(sp + dp) &gt; dp</code> 才算讨到，成功率约等于 <code>sp ÷ (sp + dp)</code>：目标越有钱越难要。</li>' +
      '</ul>' +
      '<p class="muted">dp 里加的是<b>面值</b>而不是枚数：一两黄金的面值是一枚铜板的 10,000 倍，所以对着有钱人伸手基本没好结果。</p>' +
      tbl(['钱', '单位', '单枚面值', '给 dp 加多少'], moneyRows) +
      tbl(['乞讨等级', 'sp = 等级³ ÷ ' + spDiv].concat(dps.map((d) => d.name + '（dp ' + n2(d.dp) + '）')), rateRows)));

    parts.push(section('讨到之后：只拿五分之一', '<ul class="tight">' +
      '<li>拿到的是对方那份钱的 <code>amount ÷ ' + getDiv + '</code> 枚，<b>至少 1 枚</b>——所以对方只剩几枚时，你反而能把它全要走。</li>' +
      '<li>成了：乞讨熟练度 <code>+random(你的悟性)</code>、潜能 +' + (G.potential || 1) + '（不超过上限）、实战经验 +' + (G.combatExp || 1) + '，然后忙 ' + (G.busyWin ? G.busyWin[0] : 3) + '~' + (G.busyWin ? G.busyWin[0] + G.busyWin[1] : 7) + ' 秒。</li>' +
      '<li>没成：有一半情况对方狠狠瞪你一眼喝「滚！」（<code>random(sp) &gt; dp ÷ ' + (G.angerDiv || 2) + '</code> 时连这句都没有），两种情况都只是忙 ' + (G.busyFail || 3) + ' 秒。<b>不掉东西、不挨打、不结仇</b>。</li>' +
      '</ul>'));

    const cmp = [
      ['谁能做', '丐帮加成，其他门派也能学', '只有丐帮'],
      ['向谁', '只能 NPC，玩家会被直接拒', 'NPC 和玩家都行，只排除巫师'],
      ['判定', '<code>偷窃×5 − thief×20</code> 对 精神×2 + 重量÷25', '<code>乞讨³ ÷ ' + spDiv + '</code> 对 精神 + 面值÷' + dpDiv],
      ['失手', '可能被 <code>kill_ob</code> 当场动手，掉精神', '最多挨一句「滚」，忙 3 秒'],
      ['拿走', '整个物品', '钱的 1/' + getDiv + '，至少 1 枚'],
      ['连带', '有 <code>thief</code> 值，攒多了顶「惯窃」', '无副作用'],
    ].map((r) => '<tr><td>' + esc(r[0]) + '</td><td>' + r[1] + '</td><td>' + r[2] + '</td></tr>').join('');
    parts.push(section('和偷窃的对比', tbl(['', '偷窃 steal', '乞讨 beg'], cmp)));

    parts.push(section('谁能教', '<p>空空儿（丐帮）同时教 <code>stealing</code> <code>begging</code> <code>checking</code>，乞讨到 ' + (G.teacherSkill || 150) + ' 级；洪七公与王剑通能给到 200 级。这条技能在源码里只有 <code>beg</code> 一个使用者，练它就是为了要饭。</p>' +
      '<p class="muted">源码：' + esc((G.files || []).join(' ')) + '</p>'));

    return parts.join('');
  }

  function poisonPage() {
    const P = D.poison || {};
    const G = P.selfCheck || {};
    const H = P.hit || {};
    const DP = P.dispel || {};
    const n2 = (x) => Number(x || 0).toLocaleString('en-US');
    const tbl = (head, rowsHtml) => '<table class="verify"><thead><tr>' + head.map((h) => '<th>' + esc(h) + '</th>').join('') + '</tr></thead><tbody>' + rowsHtml + '</tbody></table>';
    const dmg = (lv) => { if (lv >= 64) return 24 + Math.floor((lv - 64) / 8); if (lv >= 32) return 16 + Math.floor((lv - 32) / 4); return Math.floor(lv / 2); };
    const qi = (lv, remain) => Math.floor(lv / 2) + Math.floor(Math.sqrt(Math.max(0, remain)) / 2);
    const rates = { body: H.body || { mul: 9, div: 10, add: 1 }, weapon: H.weapon || { mul: 8, div: 10, add: 1 }, armor: H.armor || { mul: 7, div: 10, add: 1 } };
    const transmitted = (lv, kind = 'weapon') => Math.floor(lv * rates[kind].mul / rates[kind].div) + rates[kind].add;
    const snake = (P.items || []).find((i) => i.label === '蛇毒');
    const snakeLevel = transmitted(snake ? snake.level : 250);
    const parts = [];

    parts.push('<h2>毒药与涂毒：把毒抹在兵器上</h2>');
    parts.push('<p class="lead">毒药可服用、洒出或涂在武器、防具和身体上，但三种用法不一定每包毒都支持。这里说明涂毒自检、命中传毒和毒素消退。<b>普通毒并非必须主动驱散才会消失</b>：有效内功也会逐次消耗剩余毒素，不过消退前仍会造成气血和精神损伤。</p>');

    parts.push(section('命令与能涂什么', '<ul class="tight">' +
      '<li>三种写法：' + P.cmds.map((x) => '<code>' + esc(x) + '</code>').join('、') + '。<code>daub with <b>毒名</b></code> 默认涂到手上（空手战斗）。</li>' +
      '<li>能涂的只有三样：<b>武器</b>、<b>防具</b>（源码判定是「有 <code>weapon_prop</code> 或 <code>armor_prop</code> 映射的物品」）、以及<b>你自己</b>。往别的活人身上涂会被回一句「你往某某上面涂什么，找扁啊？」。</li>' +
      '<li>毒药本身要带 <code>poison_type</code> 和 <code>can_daub</code>。不带的会回「不是毒药啊」，带了 <code>can_daub 0</code> 的（例如三笑逍遥散）会回「这种毒药不能用来涂抹」。</li>' +
      '<li>你自己不能忙、不能正在打架，否则直接拒绝。</li>' +
      '<li>一次涂一颗：' + (P.perUse ? '源码里有 <code>add_amount(-1)</code>，成叠的毒药涂一次少一颗' : '按整叠算') + '。</li>' +
      '</ul>'));

    parts.push(section('涂的时候自己会不会中毒', '<p><code>check_poison()</code> 看的是<b>有效内功和人物属性</b>，不是基本内功加毒术技能：</p>' +
      '<ul class="tight">' +
      '<li><code>lvl = 有效内功 + poison 属性 ÷ ' + (G.poisonDiv || 2) + '</code>。源码原式是 <code>query_skill("force") + query("poison", 1) / 2</code>；第二项是人物属性，不是 <code>query_skill("poison", 1)</code>。</li>' +
      '<li>自检值必须同时达到 ' + (G.forceMin || 100) + ' 和毒等级。低于任一门槛就中毒：「忽然你觉得有点不对劲，不好，可能是中毒了。」</li>' +
      '<li><b>有效内功包括激发的特殊内功及加成</b>。因此基本内功不到 100 级，不等于一定会中毒；单独提高毒术技能也不能按这里的属性项换算。</li>' +
      '<li>往自己<b>身上穿着</b>的护甲涂（<code>equipped == "worn"</code> 且不是手套类）同样会判定一次——想给自己刷抗性反而先躺下。</li>' +
      '<li>涂到武器上不判定，涂到自己手上一定判定（等于抹在自己身上）。</li>' +
      '<li>唯一免判定：这包毒的 <code>id</code> 就是你自己（<code>p["id"] == me->query("id")</code>，自己炼的毒）。</li>' +
      '</ul>' +
      '<p class="muted">过得去的时候看得到一句「眉头微微一皱，随即舒展开来」；毒等级大于 120 还会多一句「毒性甚是猛烈，幸好内功高深，抵挡得住」。</p>'));

    const lvRows = [100, 150, 200, 250].map((lv) => '<tr><td class="n">' + lv + '</td><td class="n">' + Math.max(G.forceMin || 100, lv) + '</td><td class="n">' + Math.max(0, lv - 100) * (G.poisonDiv || 2) + '</td></tr>').join('');
    parts.push(section('自检门槛怎么换算', tbl(['毒等级', 'poison 属性为 0 时所需有效内功', '有效内功 100 时所需 poison 属性'], lvRows) +
      '<p class="muted">第三列只是人物属性的算式，不是毒术技能的学习建议。普通人物这个属性为 0 时，直接看第二列。</p>' +
      '<p>实测（干净的本地测试角色）：基本内功 80、激发太极神功 150，<code>query_skill("force") = 230</code>，<code>query("poison") = 0</code>。涂 200 级毒丸到手上，提示「幸好内功高深，抵挡得住」，检查中毒状态为空。没有因为基本内功不足 100 而中毒。</p>'));

    parts.push(section('命中之后毒怎么传过去', '<ul class="tight">' +
      '<li>只有<b>打中</b>才传毒（<code>combatd.c</code> 的 <code>hit_with_poison()</code>）。</li>' +
      '<li><b>折扣按传毒载体分，不按谁涂的分</b>：身体涂毒是 <code>原等级 × ' + rates.body.mul + '÷' + rates.body.div + ' + ' + rates.body.add + '</code>（<code>ob == me</code>）；武器等物品是 <code>原等级 × ' + rates.weapon.mul + '÷' + rates.weapon.div + ' + ' + rates.weapon.add + '</code>。自己涂的武器和捡来的同样带毒武器，折算规则相同。</li>' +
      '<li>护甲接触反毒另走 <code>hit_poison()</code>，等级为 <code>原等级 × ' + rates.armor.mul + '÷' + rates.armor.div + ' + ' + rates.armor.add + '</code>；攻击者戴有手套类防具时，这个反毒函数直接返回。</li>' +
      '<li>250 级蛇毒的例子：身体传毒 ' + transmitted(250, 'body') + ' 级，武器传毒 ' + transmitted(250) + ' 级，护甲反毒 ' + transmitted(250, 'armor') + ' 级。首次命中的 <code>duration = 1</code>，所以中毒者的初始存量等于折算后的毒等级；它不是武器上整包毒的存量。</li>' +
      '<li>每次命中从武器上扣掉「一个原等级的存量」：<code>p["remain"] -= p["level"]</code>，扣到不够一次就 <code>delete_temp("daub")</code>，武器上的毒彻底用完。存量初始是 <code>等级 × 持续</code>，所以蛇毒（250 级、持续 20）大约能命中 20 次。</li>' +
      '<li>如果中毒者的 <code>id</code> 恰好就是这包毒的炼制者，他会「默一运功」冷笑一声，把毒认出来——同一包毒对同一个人只会客气一次。</li>' +
      '<li>重复涂会合并：等级取两者高的、存量相加；两包毒名字不同时，成品一律显示「剧毒」（等级 ≥ ' + (P.mixNameMin || 100) + '）或「毒」。</li>' +
      '</ul>'));

    const tickRows = [100, 150, 200, 250, 300].map((lv) => {
      const level = transmitted(lv), d = Math.max(10, dmg(level));
      return '<tr><td class="n">' + lv + '</td><td class="n">' + level + '</td><td class="n">' + Math.floor(d / 2) + '~' + (Math.floor(d / 2) + d - 1) + '</td><td class="n">' + qi(level, level) + '</td><td class="n">' + Math.floor(qi(level, level) / 2) + '</td></tr>';
    }).join('');
    const interval = (P.tick || {}).interval || [9, 11];
    parts.push(section('每次状态更新掉多少，什么时候自然消退', '<p>毒在<b>状态更新</b>时发作，不是每个底层心跳都发作。角色代码安排下一次状态检查的间隔为 ' + interval[0] + '–' + interval[1] + ' 秒，实际还要等角色心跳执行到检查点。</p>' +
      '<p><b>普通毒会自然消退</b>：一次更新先造成伤害，再用抗毒属性和 <code>max(有效内功, 1)</code> 减少存量；剩余存量不超过这一内功值时清除状态。有效内功 100、抗毒为 0，首次中蛇毒武器毒的存量 ' + snakeLevel + '，若不再中毒且存活，三次状态更新就能自然清除。</p>' +
      '<ul class="tight">' +
      '<li>精神：<code>level</code> 先分档压缩成 d，再 <code>d÷2 + random(d)</code>，也就是平均约 d 点。</li>' +
      '<li>气血：<code>level÷2 + √remain÷2</code>——<b>刚中毒时最疼</b>，存量被削掉以后反而轻一些。</li>' +
      '<li>掉的血里<b>一半是伤</b>（<code>receive_wound</code>），治起来比单纯掉气慢得多。</li>' +
      '<li>持续毒伤可能让人物昏迷并死亡；毒状态检查到人物已不清醒且不足以承受下一次伤害时会调用 <code>die()</code>，死因写「毒发身亡了」或「某某发作身亡了」。</li>' +
      '<li><code>immune/poison == -1</code> 的人完全不掉（源码里直接跳过 <code>receive_damage</code>）。</li>' +
      '</ul>' + tbl(['原毒等级', '武器命中后的等级／初始存量', '每次精神伤害', '首次气血损失', '其中气血受伤'], tickRows) +
      '<p class="muted">表中采用第一次武器命中的折算等级，按源码整数运算；多次命中会累加存量，不能直接套用初次数据。</p>'));

    parts.push(section('怎么解：主动运功驱毒', '<p>主动驱毒用 <code>exert dispel</code>，它调用毒状态的 <code>dispel()</code>。<b>门槛能力和驱散能力不是同一个数</b>，内力费用也分命令预扣和真正驱毒两段。</p>' +
      '<ul class="tight">' +
      '<li>命令要求内力至少 ' + (DP.neiliGate || 300) + '；自驱先扣 ' + (DP.selfCost || 100) + '，帮别人先扣 ' + (DP.otherCost || 250) + '。进入毒状态处理时还要求剩余内力至少 ' + (DP.handlerNeili || 200) + '，所以帮别人至少应从 ' + Math.max(DP.neiliGate || 300, (DP.otherCost || 250) + (DP.handlerNeili || 200)) + ' 内力开始，才不会在预扣后立即被拒绝。</li>' +
      '<li>需要等级 <code>need_lvl = 毒等级 + ' + (DP.needAdd || 10) + '</code>；被驱毒者打通任督二脉时 <code>×' + (DP.breakupMul || 7) + '÷10</code>，再减其抗毒属性，最低 1。帮别人时需要等级再增加五分之一；毒由驱毒者自己炼制时最后改为 ' + (DP.selfMade || 50) + '。</li>' +
      '<li><code>my_lvl = 有效内功 + 有效毒术÷5 + 驱毒术基本等级 + 临时驱毒加成</code>。它负责和 <code>need_lvl</code> 比较，能力不够仍会损失命令预扣的内力。</li>' +
      '<li><code>power = my_lvl + 驱毒术基本等级 + 临时驱毒加成</code>，驱毒术确实被加了第二次。被驱毒者已打通任督二脉时，<code>power</code> 再增加 30%。费用用的是这个数，不是 <code>my_lvl</code>。</li>' +
      '<li>内力足够全清时，额外费用为自驱 <code>remain × ' + (DP.selfMultiplier || 2) + ' × (毒等级+1) ÷ power</code>，帮别人 <code>remain × ' + (DP.otherMultiplier || 4) + ' × (毒等级+1) ÷ power</code>，按整数运算。<b>帮助别人没有额外的 20% 内力加价</b>，20% 是所需等级的增幅。</li>' +
      '<li>剩余内力不够全清时会只驱散一部分，并用尽这一步的剩余内力；不能只看费用公式的取整值就保证一次清除。</li>' +
      '<li>自己炼的毒自驱时，状态处理另扣 100，加命令预扣共 200；帮助别人清除自己炼的毒另扣 150，加预扣共 400。仍须通过前面的内力和等级门槛。</li>' +
      '</ul>'));
    const dlv = [100, 200, 300, 400].map((force) => {
      const need = snakeLevel + (DP.needAdd || 10), dispel = 100;
      const my = force + dispel, power = my + dispel;
      const cost = Math.floor(snakeLevel * (DP.selfMultiplier || 2) * (snakeLevel + 1) / power);
      return '<tr><td class="n">' + force + '</td><td class="n">' + dispel + '</td><td class="n">' + my + '</td><td class="n">' + power + '</td><td class="n">' + need + '</td><td class="n">' + (my >= need ? n2(cost) : '能力不足') + '</td><td class="n">' + (my >= need ? n2(cost + (DP.selfCost || 100)) : '—') + '</td></tr>';
    }).join('');
    parts.push(section('蛇毒的账：先用命中后的等级再算', '<p>以下为<b>源码算例，不是实战收益结论</b>：第一次被蛇毒武器命中，实际毒等级和初始存量都是 ' + snakeLevel + '，不是 250；无重复中毒、自然消退、抗毒、任督二脉或临时加成，有效毒术为 0，驱毒术基本等级为 100。假定准备了足够内力可一次全清。</p>' +
      tbl(['有效内功', '驱毒术基本等级', '门槛能力 my_lvl', '驱散能力 power', '所需等级', '全清额外内力', '加命令预扣的总扣除'], dlv) +
      '<p>有效内功 200、驱毒术 100 的例子：<code>my_lvl = 300</code>，<code>power = 400</code>；从 500 内力开始，先扣 100，再扣 203，总扣除 303。由于整数取整，恰好只准备 303 内力不能保证一次清除。</p>' +
      '<p class="muted">毒等级和当前存量才是计算输入；已经自然消退或多次中毒时要重新算。被驱毒者打通任督二脉后，此例所需等级降到 ' + Math.floor((snakeLevel + (DP.needAdd || 10)) * (DP.breakupMul || 7) / 10) + '，驱散能力同时增加 30%。</p>'));

    const itemRows = (P.items || []).map((it) => '<tr><td><b>' + esc(it.label) + '</b></td><td class="n">' + it.level + '</td><td class="n">' + it.duration + '</td><td>' + esc(it.maker || '—') + '</td><td>' + (it.canDaub ? '可以涂' : '不能涂（只能服下或洒出）') + '</td><td><code>' + esc(it.file) + '</code></td></tr>').join('');
    parts.push(section('源码里能找到的三包毒', tbl(['毒药', '等级', '持续', '炼制者', '能不能涂', '文件'], itemRows) +
      '<p>三笑逍遥散 <code>can_daub 0</code>，它只能走「服下 / 洒出」两条路；蛇毒和毒丸三种用法都支持（<code>can_pour</code>、<code>can_daub</code>、<code>can_drug</code> 都是 1）。</p>' +
      '<p class="muted">穿戴带毒的非手套类防具会调用 <code>check_poison()</code>；<b>普通带毒衣物只是捡进背包，不会触发这项自检</b>。搬起重量超过 20000、被标为角色的对象时，<code>get</code> 才会检查其衣物或自身；不要把这条规则套在所有物品上。</p>'));

    parts.push(section('和别的系统怎么搭', '<ul class="tight">' +
      '<li>伤势恢复与主动驱毒是两件事：恢复玩法见 <a href="#/heal">恢复</a>，主动去毒用 <code>exert dispel</code>。</li>' +
      '<li>打通任督二脉以后驱毒需求 ×0.7、驱散能力 +30%，见 <a href="#/breakup">任督二脉</a>。</li>' +
      '<li>毒药从哪来：<a href="#/steal">偷窃</a> 与 <a href="#/shops">补给</a> 里的药店；星宿派的毒另有来路。</li>' +
      '</ul>'));
    parts.push('<p class="muted">源码：' + (P.files || []).map((f) => '<code>' + esc(f) + '</code>').join('、') + '</p>');
    return parts.join('');
  }

  // ---------- 组合拳术：prepare / bei ----------
  function combinePage() {
    const C = D.combine || {};
    const types = C.types || [];
    const TL = {};
    types.forEach(([k, v]) => { TL[k] = v; });
    const sk = (id) => D.skills[id] || null;
    const nm = (id) => (sk(id) ? sk(id).name : id);
    const link = (id) => (sk(id) ? '<a href="#/skill/' + enc(id) + '">' + esc(sk(id).name) + '</a>' : '<code>' + esc(id) + '</code>');
    const typeTxt = (id) => (((sk(id) || {}).enable) || []).filter((t) => TL[t]).map((t) => TL[t]).join('、') || '—';
    const edges = C.edges || {};
    const has = (id) => !!sk(id);
    const pairs = [];
    const seen = new Set();
    const dangling = [];
    for (const [a, bs] of Object.entries(edges)) for (const b of bs) {
      if (!has(b)) { dangling.push([a, b]); continue; }
      const key = [a, b].sort().join('|');
      if (seen.has(key)) continue;
      seen.add(key);
      pairs.push({ a, b, mutual: (edges[b] || []).includes(a) });
    }
    pairs.sort((x, y) => nm(x.a).localeCompare(nm(y.a), 'zh') || nm(x.b).localeCompare(nm(y.b), 'zh'));
    const oneWay = pairs.filter((p) => !p.mutual);
    const tbl = (head, rows) => '<table class="verify"><thead><tr>' + head.map((h) => '<th>' + h + '</th>').join('') + '</tr></thead><tbody>' + rows + '</tbody></table>';

    const parts = [];
    parts.push('<h2>组合拳术：prepare / bei</h2>');
    parts.push('<p class="lead">拳脚功夫可以两门同时「准备」着：打起来默认用一门，连击时另一门补第二下。命令是 <code>prepare</code>，别名 <code>bei</code>。能不能配成一对，写在各门功夫自己的 <code>valid_combine()</code> 里——全库一共 ' + Object.keys(edges).length + ' 门功夫带这个函数。</p>');

    parts.push(section('命令怎么写', tbl(['写法', '作用'], [
      ['<code>prepare</code> / <code>bei</code>', '列出你现在准备着的空手功夫'],
      ['<code>prepare ?</code>', '列出能准备哪几类功夫'],
      ['<code>prepare none</code>', '取消全部准备'],
      ['<code>prepare &lt;功夫一&gt; &lt;功夫二&gt;</code>', '准备两门；顺序有讲究，见下'],
      ['<code>prepare &lt;功夫&gt;</code>', '只准备一门；已经准备了一门时，它必须能和现有那门配对'],
    ].map((r) => '<tr><td>' + r[0] + '</td><td>' + r[1] + '</td></tr>').join('')) +
      '<p class="muted">参数既可以写武功 id，也可以写它激发到的基本类型（例如 <code>claw</code>）——源码里 <code>query_skill_mapped()</code> 会先把基本类型换成具体的特殊功夫。两门都必须在 <code>query_skill()</code> 里学得到，并且正激发在一类可准备的基本类型上。</p>'));

    parts.push(section('能准备的六类', tbl(['基本类型', '中文'], types.map(([k, v]) => '<tr><td><code>' + esc(k) + '</code></td><td>' + esc(v) + '</td></tr>').join('')) +
      '<p class="muted">只有这六类空手功夫能组合；剑法、刀法这些兵器功夫不在列。手里拿着武器时，战斗按武器的 <code>skill_type</code> 出招，准备好的拳脚不会生效。</p>'));

    const pairRows = pairs.map((p) => '<tr><td>' + link(p.a) + '</td><td>' + esc(typeTxt(p.a)) + '</td><td>' + link(p.b) + '</td><td>' + esc(typeTxt(p.b)) + '</td><td>' + (p.mutual ? '双向' : '只能 <code>' + esc(p.a) + '</code> → <code>' + esc(p.b) + '</code>') + '</td></tr>').join('');
    parts.push(section('能配成对的 ' + pairs.length + ' 组（双向 ' + (pairs.length - oneWay.length) + ' 组）', tbl(['功夫 A', '类型', '功夫 B', '类型', '方向'], pairRows) +
      '<p class="muted">「方向」是说 <code>valid_combine()</code> 只查第一个参数：双向的两门都写了对方，怎么 <code>bei</code> 都行；单向的只有前一门认后一门。</p>'));

    const owRows = oneWay.map((p) => '<tr><td>' + link(p.a) + '</td><td>' + link(p.b) + '</td><td><code>bei ' + esc(p.a) + ' ' + esc(p.b) + '</code> 成；反过来回「这两种拳术技能不能组合」</td></tr>').join('');
    parts.push(section('只能单向配的 ' + oneWay.length + ' 组', tbl(['写在前面的功夫', '要配的功夫', '实际结果'], owRows) +
      '<p>单向的原因分两种：<b>美女拳</b>自己没写 <code>valid_combine()</code>，所以它只能当第二个参数；<b>无相指法</b>只认一个不存在的 <code>xuni-zhang</code>，所以它也只能当第二个参数。<b>胡家拳法</b>同理，它只认天长掌法。</p>'));

    parts.push(section('源码里还留了一个配不上的目标', dangling.length
      ? '<p><code>' + esc(dangling[0][0]) + '</code> 的 <code>valid_combine()</code> 写的是 <code>' + esc(dangling[0][1]) + '</code>，但全库没有 <code>kungfu/skill/' + esc(dangling[0][1]) + '.c</code> 这个文件，也没有任何武功表里有它。真按这个组合去 <code>bei</code>，会先卡在「你至少不会这两种技能其中之一」。</p>'
      : '<p class="muted">这次构建没有发现配不上的目标。</p>'));

    parts.push(section('准备好了以后，战斗里发生什么', '<ul class="tight">' +
      '<li><b>空手、一门都没准备</b>：按基本拳脚 <code>unarmed</code> 对应的功夫出招。</li>' +
      '<li><b>准备一门</b>：按那一类出招。</li>' +
      '<li><b>准备两门</b>：默认用映射里的第一门（<code>keys(prepare)[0]</code>，映射的键序，不保证是你输入的顺序）；触发连击时，另一门作为紧跟着的第二下打出去（<code>combatd.c</code> 用 <code>action_flag</code> 切换，文案前面多一个「紧跟着」）。</li>' +
      '<li><b>连击怎么触发</b>：<code>random(身法) &gt;= ' + (C.doubleAttackDex || 8) + '</code>，并且空手、准备了两门，或者这门功夫本身带 <code>double_attack()</code>。身法越高越容易连。</li>' +
      '<li><b>绝招也会查它</b>：不少 <code>perform</code> 要求「这门功夫正被准备着」（例如 <code>query_skill_prepared("claw")</code> 对不上就拒绝），所以准备不只影响普通出招，也决定一些绝招能不能放。</li>' +
      '</ul>'));

    parts.push('<p class="muted">源码：' + (C.files || []).map((f) => '<code>' + esc(f) + '</code>').join('、') + '；组合关系来自 <code>kungfu/skill/*.c</code> 里的 <code>valid_combine()</code>。</p>');
    return parts.join('');
  }

  function derivePage() {
    const V = D.derive;
    if (!V) return notFound();
    const n = (x) => Number(x).toLocaleString('en-US');
    const f = V.formula, g = V.gates, L = V.limit;
    const cost = (lvl) => Math.floor(lvl / f.costDiv) + f.costBase;
    const avgImp = (lvl) => Math.round(cost(lvl) * (1 + (f.improveBase + Math.floor(lvl / f.improveDiv) - 1) / 2));
    const limAt = (score) => {
      for (const t of L.tiers) {
        if (t.last) return Math.floor((score - t.min) / t.div) + t.add;
        if (!t.below || score < t.below) {
          if (t.min !== undefined) return Math.floor((score - t.min) / t.div) + t.add;
          return Math.floor(score / t.div) + t.add;
        }
      }
      return 0;
    };
    let h = '<h2>推演：把实战体会换成武学修养</h2>' +
      '<p class="muted">打怪、做任务攒下来的是<b>实战体会</b>，它自己不会变成武功。要把体会变成<b>武学修养</b>（所有武学的基础加成），得手动推演。而且体会攒太多不下会出事——这一页把规则和小黑屋讲清楚。</p>';

    h += section('三个数，别搞混', '<table class="verify"><tbody>' +
      '<tr><td class="n">实战体会 <code>experience</code></td><td>打怪、任务、吃书攒到的总量。<code>score</code> 里的「实战体会」就是它</td></tr>' +
      '<tr><td class="n">已吸收 <code>learned_experience</code></td><td>已经被推演消耗掉的部分</td></tr>' +
      '<tr><td class="n">还能再攒多少</td><td><b>上限 = 已吸收 + ' + n(L.cap) + ' 以内的一档</b>。也就是说<b>吸收得越多，能再攒的上限越高</b>；一直不吸收，很快撞天花板</td></tr>' +
      '</tbody></table>' +
      '<p class="muted">撞到上限之后打怪不再涨体会（会直接浪费），所以「攒着不下」是纯亏。</p>');

    h += section('可再攒的上限按「江湖阅历」分档', '<p>源码里的分档变量 <code>score</code>（<code>query("score")</code>，江湖阅历），上限封在 <b>' + n(L.cap) + '</b>，宗师封在 <b>' + n(L.zongshi) + '</b>：</p>' +
      '<div class="tw"><table class="verify"><thead><tr><th class="n">阅历</th><th class="n">可以再攒多少体会</th><th>例子</th></tr></thead><tbody>' +
      (() => {
        const rows = [];
        const pts = [0, 99, 100, 299, 300, 1099, 1100, 5000, 12000];
        for (const p of pts) rows.push('<tr><td class="n">' + n(p) + '</td><td class="n">' + n(limAt(p)) + '</td><td class="muted">' + (p === 1100 ? '过了这一档就一路涨' : '') + '</td></tr>');
        return rows.join('');
      })() +
      '</tbody></table></div>' +
      '<p class="muted">分档公式：阅历 ' + (L.tiers[0] ? '&lt; ' + L.tiers[0].below + ' 时 ÷ ' + L.tiers[0].div : '') +
      (L.tiers[1] ? '；&lt; ' + L.tiers[1].below + ' 时 ÷ ' + L.tiers[1].div + ' + ' + L.tiers[1].add : '') +
      (L.tiers[2] ? '；&lt; ' + L.tiers[2].below + ' 时 (阅历 − ' + L.tiers[2].min + ') ÷ ' + L.tiers[2].div + ' + ' + L.tiers[2].add : '') +
      '；再往上每 ' + (L.tiers[3] ? L.tiers[3].div : 16) + ' 点阅历 +1。</p>');

    h += section('推演的门槛', '<div class="tw"><table class="verify"><thead><tr><th>条件</th><th>门槛</th></tr></thead><tbody>' +
      '<tr><td>实战经验</td><td>≥ ' + n(g.combatExp) + '</td></tr>' +
      '<tr><td>待吸收的体会</td><td>≥ ' + n(g.expMargin) + '（体会 − 已吸收）</td></tr>' +
      '<tr><td>气血</td><td>≥ 上限的 ' + g.qiPct + '%</td></tr>' +
      '<tr><td>精神</td><td>≥ 上限的 ' + g.jingPct + '%</td></tr>' +
      '<tr><td>不能</td><td>忙乱中、战斗中、正在拱猪时</td></tr>' +
      '<tr><td>指定点数时</td><td>点数 ≥ ' + g.pointMin + '，且不能超过你实际攒的体会</td></tr>' +
      '</tbody></table></div>' +
      '<p class="muted">用法：<code>' + esc(V.usage) + '</code>。不给点数就一直吸收到体会用光；不给技能就默认练 <code>' + V.skills.default + '</code>（武学修养）。</p>');

    h += section('每次吸收：花多少、换多少', '<p>每循环消耗 <code>cost = 等级 ÷ ' + f.costDiv + ' + ' + f.costBase + '</code> 点体会，换来 <code>cost × (1 + random(' + f.improveBase + ' + 等级 ÷ ' + f.improveDiv + '))</code> 点武学修养熟练度。</p>' +
      '<div class="tw"><table class="verify"><thead><tr><th class="n">当前武学修养</th><th class="n">每次消耗体会</th><th class="n">平均换到熟练度</th><th class="n">每点体会换到</th></tr></thead><tbody>' +
      [0, 50, 100, 200, 400].map((l) => '<tr><td class="n">' + l + '</td><td class="n">' + cost(l) + '</td><td class="n">' + n(avgImp(l)) + '</td><td class="n">' + (avgImp(l) / cost(l)).toFixed(2) + '</td></tr>').join('') +
      '</tbody></table></div>' +
      '<p class="muted">等级越高，同样一点体会换到的熟练度越多（但每次也要花更多体会）。另外每循环还会顺手送 <b>' + f.combatExp + '~' + (f.combatExp + f.combatExpRand - 1) + '</b> 点实战经验，以及 <b>1/' + f.potentialChance + '</b> 概率 +1 潜能（这 1 点<b>不受潜能上限</b>限制）。</p>');

    h += section('两个可练的技能', '<table class="verify"><tbody>' +
      '<tr><td class="n">武学修养 <code>' + V.skills.default + '</code></td><td>默认。练功时给所有武功加原始点数（见 <a href="#/exp">武功升级</a>），每 5 级多给 1%</td></tr>' +
      '<tr><td class="n">剑道修养 <code>' + V.skills.sword + '</code></td><td>手里<b>拿着剑</b>、并且明确指定练 <code>' + V.skills.sword + '</code> 时才会练它，否则一律算武学修养</td></tr>' +
      '</tbody></table></div>' +
      '<p class="muted">推到一半打 <code>halt</code> 会停下并清掉状态，已经吸收的部分不会退。</p>');

    h += section('体会攒太多会进小黑屋', '<p>这是最容易被忽略的一条：<b>身上待吸收的体会超过 ' + n(V.jail.beyond) + '，并且 VIP 贡献低于 ' + n(V.jail.vipBelow) + '</b>，下次登录会被直接扔进「小黑屋」（<code>' + esc(V.jail.room) + '</code>）。</p>' +
      '<ul class="plainlist">' +
      '<li>小黑屋里这些命令全被禁用：' + V.jail.blocked.slice(0, 12).map((x) => '<code>' + esc(x) + '</code>').join('、') + ' 等 ' + V.jail.blocked.length + ' 条，包括 <b><code>derive</code> 自己</b>。</li>' +
      '<li>只能向南走到申述室（<code>' + esc(V.jail.appeal) + '</code>）找东方明申诉。</li>' +
      '</ul>' +
      '<p class="muted">换句话说：<b>攒到 66 万体会不吸收就会被打入冷宫</b>，而这时候连推演都不让你用。规律很简单——攒到七八成就去推演一次。</p>');

    h += section('和别的页面怎么连起来', '<p>练功拿潜能 → <a href="#/exp">武功升级</a> 把潜能变等级 → 这一页把战斗攒的体会变武学修养（再反过来加快练功）→ <a href="#/breakup">任督二脉</a> 把潜能赌成永久属性。</p>' +
      '<p class="muted">出处：' + V.files.map((x) => '<code>' + esc(x) + '</code>').join('、') + '。</p>');
    return h;
  }

  function breakupPage() {
    const B = D.breakup;
    if (!B) return notFound();
    const n = (x) => Number(x).toLocaleString('en-US');
    const bu = B.breakup, ao = B.animaout, ef = B.effects;
    const chance = (roll) => (1 / roll * 100).toFixed(4);
    // 每 tick 只有 1/10 判定，判定里成功率 ~ con/40000；估一下「运气一般」需要烧掉多少潜能
    const odds = (con) => {
      const p = con / bu.roll;            // 单次判定成功率
      const rounds = Math.log(0.5) / Math.log(1 - p / 10); // 到 50% 把握的 tick 数
      return Math.round(rounds);
    };
    let h = '<h2>任督二脉与元婴出世</h2>' +
      '<p class="muted">这是全游戏两段「闭关」修行：先打通任督二脉，再修成元婴出世。两段都不是练功练出来的，而是<b>拿潜能换、在休息的地方慢慢等</b>，而且是概率事件——有人一次就成，有人烧掉几十万潜能也没成。</p>';

    h += section('怎么开始：两段闭关的门槛', '<div class="tw"><table class="verify"><thead><tr><th>条件</th><th class="n">任督二脉（<code>breakup</code>）</th><th class="n">元婴出世（<code>animaout</code>）</th></tr></thead><tbody>' +
      '<tr><td>先决</td><td>无</td><td>必须先打通任督二脉</td></tr>' +
      '<tr><td>所在房间</td><td>要能休息（<code>sleep_room</code>）且安全（<code>no_fight</code> 或 <code>owner_special</code>）</td><td>同上</td></tr>' +
      '<tr><td>剩余潜能</td><td class="n">≥ ' + n(bu.potential) + '</td><td class="n">≥ ' + n(ao.potential) + '</td></tr>' +
      '<tr><td>气血 / 精神</td><td class="n">各 ≥ ' + bu.qiPct + '% / ' + bu.jingPct + '%</td><td class="n">各 ≥ ' + ao.qiPct + '% / ' + ao.jingPct + '%</td></tr>' +
      '<tr><td>内力 / 精力</td><td class="n">内力上限 ≥ ' + n(bu.neili) + '，当前 ≥ ' + bu.neiliPct + '%</td><td class="n">精力上限 ≥ ' + n(ao.jingli) + '，当前 ≥ ' + ao.jingliPct + '%</td></tr>' +
      '<tr><td>基本内功</td><td class="n">≥ ' + bu.force + ' 级</td><td>无要求</td></tr>' +
      '<tr><td>不能</td><td colspan="2">忙乱中、战斗中、正在拱猪时都不能开始</td></tr>' +
      '</tbody></table></div>' +
      '<p class="muted">两个门槛差得很远：任督二脉要 ' + n(bu.neili) + ' 内力上限 + ' + bu.force + ' 级基本内功，属于中期目标；元婴出世看的是精力上限 ' + n(ao.jingli) + '，属于后期。</p>');

    h += section('开始之后：烧潜能，赌一次判定', '<p>按 <code>breakup</code>／<code>animaout</code> 之后人就盘膝坐下闭关，服务器每心跳做三件事：</p>' +
      '<ol class="plainlist">' +
      '<li><b>先烧一点潜能</b>：每次把你的「已花潜能」+1（这 1 点潜能就没了）。潜能见底自动结束，并发布「似乎没有太大的进展」。</li>' +
      '<li><b>只有 1/' + bu.tickDen + ' 的心跳才判定</b>，其余心跳只是给你看一句运功描述。</li>' +
      '<li><b>判定是 <code>random(' + n(bu.roll) + ') &lt; 体质</code></b>，也就是成功率 = 体质 ÷ ' + n(bu.roll) + '：体质 40 约 ' + (40 / bu.roll * 100).toFixed(3) + '%，体质 60 约 ' + (60 / bu.roll * 100).toFixed(3) + '%。</li>' +
      '</ol>' +
      '<table class="verify"><thead><tr><th class="n">体质</th><th class="n">判定成功率</th><th class="n">有 50% 把握约要烧掉的潜能</th></tr></thead><tbody>' +
      [20, 30, 40, 50, 60].map((c) => '<tr><td class="n">' + c + '</td><td class="n">' + (c / bu.roll * 100).toFixed(3) + '%</td><td class="n">' + n(odds(c)) + '</td></tr>').join('') +
      '</tbody></table>' +
      '<p class="muted">这张表就是「为什么有人闭关一晚上什么都没成」：判定概率本身很低，体质越高越容易成功，所以想打通任督二脉，先把自己体质弄高是值得的。</p>');

    h += section('成了之后到底多了什么', '<p>成功那一刻会给一条全服传闻，然后<b>立刻重算人物属性</b>。实际加成（都在源码里逐条对得上）：</p>' +
      '<table class="verify"><tbody>' +
      '<tr><td class="n">精神上限</td><td><b>直接翻倍</b>（<code>max_jing += max_jing</code>）；元婴出世再翻一次，两段都成就是 <b>4 倍</b></td></tr>' +
      '<tr><td class="n">内力上限</td><td>打通任督二脉后 <b>+ ' + ef.neiliPct + '%</b></td></tr>' +
      '<tr><td class="n">精力上限</td><td>元婴出世后 <b>+ ' + ef.jingliPct + '%</b></td></tr>' +
      '<tr><td class="n">疗伤 <code>exert heal</code></td><td>每次回的气 <b>× ' + ef.healMult + '</b></td></tr>' +
      '<tr><td class="n">回气 <code>exert recover</code></td><td>同样效果只需 <b>' + ef.recoverCost + '0%</b> 的内力</td></tr>' +
      '<tr><td class="n">回精 <code>exert regenerate</code></td><td>同样效果只需 <b>' + ef.regenCost + '0%</b> 的内力</td></tr>' +
      '<tr><td class="n">解毒</td><td>驱毒能力 <b>+ ' + ef.dispelPct + '%</b>；解毒所需技能等级降到 <b>70%</b></td></tr>' +
      '<tr><td class="n">疗神 <code>exert inspire</code></td><td><b>只有打通任督二脉才能用</b>（另需内功 ≥ ' + ef.inspireForce + ' 级）</td></tr>' +
      '<tr><td class="n">太玄经加力</td><td>攻击加成从 <code>skill/' + ef.txAttack + '</code> 提到 <code>skill/' + ef.txAttackUp + '</code>，翻一倍</td></tr>' +
      '<tr><td class="n">元婴出世</td><td>只有打通任督二脉的人才谈得上修元婴</td></tr>' +
      '</tbody></table>' +
      '<p class="muted">成功还会送 <b>' + n(bu.gain) + '</b> 点基本内功熟练度（元婴出世是 <b>' + n(ao.gain) + '</b> 点精力）。<code>score</code> 里「任督二脉」「元婴出世」两行会从 × 变成 ○。</p>');

    h += section('中途停下会怎样', '<p>闭关时打 <code>halt</code> 可以中止，但潜能是<b>先花后算</b>的：停下时按 <code>(已花潜能 − 剩余潜能) ÷ 2</code> 往潜能里补，</p>' +
      '<ul class="plainlist">' +
      '<li>如果已经烧掉的比剩下的多，会补回一半差额；</li>' +
      '<li>如果烧掉的还少（刚坐下就停），这个式子是负数，<b>等于再扣一次</b>。</li>' +
      '</ul>' +
      '<p class="muted">另外闭关期间人处于「关闭」状态：掉线会被系统帮你 <code>quit</code>，所以别在快断网的时候开始。两段闭关都是<b>一次性</b>的，成了就不能再做。</p>');

    h += section('和练功、升级的关系', '<p>闭关烧的是潜能，而潜能来自练功和任务；等级上限则受实战经验限制。三条线的关系：<a href="#/train">修炼</a> 攒潜能 → <a href="#/exp">武功升级</a> 把潜能变等级 → 这一页把潜能赌成永久属性。</p>' +
      '<p class="muted">出处：' + B.files.slice(0, 2).map((f) => '<code>' + esc(f) + '</code>').join('、') + '（两段闭关的门槛、烧潜能与判定）、<code>/clone/user/user.c</code>（内力/精力上限加成）、<code>/adm/daemons/race/human.c</code>（精神翻倍）、<code>/kungfu/skill/force/{heal,recover,regenerate,inspire}.c</code>、<code>/inherit/condition/poison.c</code>（解毒）。</p>');
    return h;
  }

  function newsPage() {
    const W = D.news;
    if (!W) return notFound();
    const n = (x) => Number(x).toLocaleString('en-US');
    let h = '<h2>新闻与公告</h2>' +
      '<p class="muted">游戏里的更新、活动、停机通知都走「新闻」，玩家自己也能读；发新闻是巫师的事。这一页把命令、容量、未读判定，以及顺带能看到的机器状态都写清楚。</p>';

    h += section('玩家能打的四条', '<div class="tw"><table class="verify"><thead><tr><th>输入</th><th>看到什么</th></tr></thead><tbody>' +
      '<tr><td><code>news</code></td><td>只列<b>还没读过</b>的新闻（编号、标题、作者、时间），底部给「共 N 条，M 条未读」</td></tr>' +
      '<tr><td><code>news all</code></td><td>列出<b>全部</b>新闻，已读的用普通颜色、未读的用高亮</td></tr>' +
      '<tr><td><code>news new</code>／<code>news next</code></td><td>直接打开最早那条还没读的</td></tr>' +
      '<tr><td><code>news &lt;编号&gt;</code></td><td>读第几条；读完自动把「最后读到的时间」推到这一条</td></tr>' +
      '</tbody></table></div>' +
      '<p class="muted">编号就是列表最前面的 <code>[n]</code>，从 1 开始；<code>news 999</code> 会回「没有这条新闻」。</p>');

    h += section('发新闻和删新闻：只有巫师', '<ul class="plainlist">' +
      '<li><code>news post &lt;标题&gt; [with &lt;签名编号&gt;]</code>：源码第一句就是 <code>if (!wizardp(me) || !interactive(me))</code> → 「<b>只有巫师才能发布新闻</b>」。标题会去掉颜色、空标题变「无标题」，正文交给编辑器；<code>with N</code> 指定用第 N 个签名（<code>env/sign1</code>…<code>sign' + W.signCount + '</code>，不指定就自动找第一个非空签名）。</li>' +
      '<li><code>news discard &lt;编号&gt;</code>：只能删<b>自己</b>发的——作者串是 <code>名字-id</code>，源码拿 <code>sscanf(author, "%*s-%s", aid)</code> 比对；对不上就回「<b>只有天神才能去掉他人发布的新闻</b>」，只有 <code>(admin)</code> 能删别人的。</li>' +
      '<li>新闻存在 <code>' + esc(W.saveFile) + '</code>，改动即时 <code>save()</code>。</li>' +
      '</ul>');

    h += section('容量与排序', '<table class="verify"><tbody>' +
      '<tr><td class="n">上限</td><td><b>' + n(W.cap) + ' 条</b>；超了不是从头删，而是 <code>notes[' + n(Math.floor(W.cap / W.keepFrom)) + '..' + n(W.cap) + ']</code>——<b>保留最新 ' + n(W.cap - Math.floor(W.cap / W.keepFrom)) + ' 条</b></td></tr>' +
      '<tr><td class="n">时间戳</td><td>新新闻的时间若 ≤ 最后一条，会被强行改成 <b>最后一条 + 1 秒</b>，保证编号顺序＝时间顺序（未读统计依赖这一点）</td></tr>' +
      '<tr><td class="n">未读怎么算</td><td>只存一个「最后读到的时间」<code>last_read_news</code>；比它新的就是未读。所以读第 5 条会把第 1–4 条一起算作已读</td></tr>' +
      '</tbody></table>');

    h += section('登录时的新闻精灵', '<p>第一次进游戏会先教你一句「今后请使用 <code>news</code> 命令查阅新闻」。之后：</p>' +
      '<ul class="plainlist">' +
      '<li>登录时数一遍未读条数，有就提示「你目前一共有 N 条新闻还没有阅读」。</li>' +
      '<li>登录后 <b>' + W.autoFirst[0] + '–' + W.autoFirst[1] + ' 秒</b>，新闻精灵登场（源码里 5 种出场词：烟雾、地缝、回头一喊、哈欠、啪啦摔一跤），把最老那条未读念给你听。</li>' +
      '<li>还没读完就每 <b>' + W.autoNext[0] + '–' + W.autoNext[1] + ' 秒</b>再催一次，直到读完为止。</li>' +
      '<li>把 <code>' + esc(W.blockMsg) + '</code> 这个标记打开（屏蔽所有消息）时，精灵不出现。</li>' +
      '</ul>' +
      '<p class="muted">精灵只负责念，不会替你标记已读之外的东西；念完同样会推进 <code>last_read_news</code>。</p>');

    h += section('顺带：`system` 能看到机器状态', '<p><code>system</code> 不带参数会打印两块东西：</p>' +
      '<table class="verify"><tbody>' +
      '<tr><td class="n">PK 人数限制</td><td>每天不超过 <b>' + W.pkPerDay + ' 人</b>、每人不超过 <b>' + W.pkPerPerm + ' 次</b>（配置键 <code>' + W.pkCfgKeys.join('</code>、<code>') + '</code>，缺省就是这两个数）</td></tr>' +
      '<tr><td class="n">CPU 情况</td><td>「系统提供 CPU 资源的满足度」和「游戏对 CPU 的占用率」，含最近 5 个采样点，≥90% 标红、≥70% 标黄</td></tr>' +
      '</tbody></table>' +
      '<p>打晕同一个人达到上限会先警告「手下留情吧」，再超就打上 <code>combat/need_punish</code> 标记——接下来就是通缉那套（见 <a href="#/penalty">通缉悬赏</a>）。</p>');

    h += section('门派更新优先级（`system -ui`）', '<p><code>system -ui</code> 列出各门派的「更新优先级」：每过一天所有门派 <b>+' + W.prioStep + '</b>（新门派初始 ' + W.prioInit + '），榜单按数值从高到低排。在正式服上改点数要 <code>(admin)</code>：</p>' +
      '<p><code>system -ui + &lt;门派&gt; &lt;点数&gt;</code>／<code>- &lt;门派&gt; &lt;点数&gt;</code>，改完立即存盘。</p>' +
      '<p class="muted">这个优先级只被 <code>system -ui</code> 读，没有别的系统消费它——属于「看得见但暂时不影响玩法」的一项。</p>');

    h += section('出处', '<p class="muted"><code>' + esc(W.files.daemon) + '</code>（<code>MAX_NEWS_CAPACITY ' + n(W.cap) + '</code>、心跳 ' + W.heartbeat + ' 秒、发/读/删、新闻精灵）、<code>' +
      esc(W.files.cmd) + '</code>（<code>news</code> 入口与帮助）、<code>' + esc(W.files.system) + '</code>（<code>system</code>、<code>system -ui</code>）、<code>' +
      esc(W.files.combat) + '</code>（<code>DEFAULT_MAX_PK_PERDAY ' + W.pkPerDay + '</code>、<code>DEFAULT_MAX_PK_PERMAN ' + W.pkPerPerm + '</code>）。</p>');
    return h;
  }

  function deepPage() {
    const P = D.deep;
    if (! P) return notFound();
    const n = (x) => Number(x).toLocaleString('en-US');
    const R = P.research, Y = P.yanlian, T = P.tuna, X = P.jingxiu, Z = P.jingzuo, G = P.rage;
    const sc = R.scales;
    const scaleRows = [['parry', '招架'], ['dodge', '躲闪'], ['force', '内功'], ['other', '其它技能']]
      .map(([k, label]) => '<tr><td>' + label + '</td><td class="n">' +
        (sc[k] || []).map((x) => n(x)).join('、') + '</td></tr>').join('');
    const over = R.overDiv;
    const ib = R.intBonus;
    const expCuts = Z.expCuts.map((c) => '经验 ≥ ' + n(c.at) + ' 时再 ÷' + c.div).join('、');
    return '<h2>练功之外的几条路</h2><div class="muted">' +
      '平时涨武功靠 <code>learn</code>（找师父学）、<code>study</code>（读书）、<code>practice</code>（练招）。' +
      '除此之外还有五条路，各有各的门槛和消耗：<b>研究</b>（自己琢磨）、<b>演练</b>（把几门子武功合成一门）、' +
      '<b>吐纳</b>（精→精力）、<b>少林静修</b>、<b>峨嵋静坐</b>。另外打起来用的<b>怒气</b>也在这套心法里。</div>' +
      section('一张表看清', '<div class="tw"><table class="verify"><thead><tr><th>路子</th><th>指令</th><th>门槛</th><th>花什么</th><th>涨什么</th></tr></thead><tbody>' +
        '<tr><td>研究</td><td><code>research|yanjiu &lt;技能&gt; &lt;次数&gt;</code></td><td>技能 ≥ ' + R.lvlMin + ' 级，非 knowledge 类</td><td>精神 <code>' + n(R.jingDiv) + '÷悟性</code>／次，潜能 1／次</td><td>该技能等级</td></tr>' +
        '<tr><td>演练</td><td><code>yanlian &lt;技能&gt;</code></td><td>该武功有子招、你还不会它</td><td>内力、气血、精神（按子招 force）</td><td>合成一门新武功</td></tr>' +
        '<tr><td>吐纳</td><td><code>respirate|tuna [消耗]</code></td><td>≥ ' + T.ageMin + ' 岁、内功 ≥ ' + T.forceMin + ' 级、气血 ≥ ' + T.qiPct + '%</td><td>精</td><td>精力，满了涨精力上限</td></tr>' +
        '<tr><td>少林静修</td><td><code>jingxiu</code></td><td>' + esc(X.fam) + '、佛学 ≥ ' + X.buddMin + '</td><td>精神 ' + X.costBase + '–' + (X.costBase + X.costRand - 1) + '</td><td>佛学</td></tr>' +
        '<tr><td>峨嵋静坐</td><td><code>jingzuo</code></td><td>' + esc(Z.fam) + '、' + esc(Z.skill) + ' ≥ ' + Z.skillMin + '、隔 ' + Z.cdSec + ' 秒</td><td>精神 ' + Z.jingCost + '、精神伤 ' + Z.jingWound + '（+5）</td><td>潜能 + 经验</td></tr>' +
        '<tr><td>怒气</td><td><code>pique|jianu &lt;点数&gt;</code>／<code>berserk|baofa</code></td><td>点数上限 <code>资质÷' + G.maxDiv + '</code>；发作要根骨/臂力 ≥ ' + G.conMin + '、内力 ≥ ' + n(G.neiliMin) + '</td><td>发作：气血 <code>点数×' + G.qiMul + '÷根骨</code>、内力 ' + G.neiliBase + '–' + (G.neiliBase + 199) + '</td><td>怒气值</td></tr>' +
        '</tbody></table></div>') +
      section('研究：自己琢磨疑难', '<p>师父那门武功的等级不如你时，就靠 <code>research &lt;技能&gt; &lt;次数&gt;</code> 自己往上顶。次数 ' + '1–' + n(R.timesMax) + '，技能要先到 <b>' + R.lvlMin + ' 级</b>，而且不能是 <code>knowledge</code> 类（那类只能跟人学）。</p>' +
        '<p>每次消耗精神 <code>' + n(R.jingDiv) + ' ÷ 悟性</code>（向上取整），潜能 1 点；涨多少按这条算：</p>' +
        '<p><code>improve = Σ(相关技能等级 × 权重) ÷ ' + R.improveDiv + ' ÷ (' + R.diffBase + ' + 技能难度) + 悟性÷' + R.intHalf + ' + 技能等级÷' + R.lvlDiv + '</code></p>' +
        '<ul class="plainlist">' +
        '<li>再乘 <code>(1 + 房间 research_improve ÷ ' + R.roomPct + ')</code>（有些房间加成）。</li>' +
        '<li>技能过了 <b>' + R.overLvl + ' 级</b>，要再除 <code>等级÷' + over[0] + ' − ' + over[1] + ' + ' + over[2] + '</code>——越往上越难。</li>' +
        (ib ? '<li>悟性 > ' + ib.at + ' 的，还要再乘 <code>(1 + (悟性−' + ib.over + ')×' + ib.mul + '÷' + ib.div + ')</code>。</li>' : '') +
        '<li>算出来低于 ' + R.floor + ' 就按 ' + R.floor + ' 算。</li>' +
        '<li>实际加到技能上的是 <code>(improve − ' + R.gainDiv + ') ÷ ' + R.gainDiv2 + '</code>，每次再 <b>潜能 +' + R.potPer + '</b>。</li>' +
        '</ul>' +
        '<p class="muted">「相关技能」= 你这门技能能 enable 的、或能 enable 这门技能的其它武功（取等级，若那招有 action 还要按 <code>(force+damage+attack+parry+dodge)×等级÷1000</code> 加权）。权重表：</p>' +
        '<div class="tw"><table class="verify"><thead><tr><th>被研究的技能</th><th>权重（从第 1 相关技能起）</th></tr></thead><tbody>' + scaleRows + '</tbody></table></div>' +
        '<p class="muted">精神不够时：如果你开了 <code>env/auto_regenerate</code>' + (R.autoRegen ? '（源码里认这个开关）' : '') + '，会自动 <code>exert regenerate</code> 回一点再继续；否则把精神清零、停下，并挂一个「托管」继续替你研究剩下的次数。</p>') +
      section('演练：把几门子武功合成一门', '<p><code>yanlian &lt;技能&gt;</code> 是把若干「子招」合成一门新武功（比如六脉剑法 → 六脉神剑 <code>six-finger</code>）。</p>' +
        '<ul class="plainlist">' +
        '<li>要求：房间不是 <code>no_fight</code>；这门武功得有 <code>query_sub_skills()</code>；<b>你还不会</b>这门合成后的武功；<code>get_ready</code> 通过。</li>' +
        '<li>一招一招地演：每演一招扣 内力 <code>force×' + Y.neiliMul + '÷子招数</code>、气血 <code>force÷' + Y.qiDiv + '</code>、精神 <code>force×' + Y.jingMul + '÷悟性÷子招数</code>。</li>' +
        '<li>某一子招等级不够，会「觉得有些迷茫，一时无法继续演练下去」而中断。</li>' +
        '<li>全部演完 <code>get_finish</code>：把各子招等级<b>平均</b>后设成新武功的等级，并删掉那些子招。</li>' +
        '</ul>' +
        '<p class="muted">演练是「一次性合成」，不是日常修炼；子招没学全就别去。</p>') +
      section('吐纳：把「精」炼成「精力」', '<p><code>respirate|tuna [消耗精的量]</code>。不带参数时默认消耗 <code>精力上限×' + T.defaultMul + '÷' + T.defaultDiv + '</code>（最少 ' + T.defaultMin + '）。</p>' +
        '<ul class="plainlist">' +
        '<li>门槛：年龄 ≥ ' + T.ageMin + ' 岁、内功 ≥ ' + T.forceMin + ' 级、气血 ≥ ' + T.qiPct + '%、精神 ≥ 消耗量、房间不是 <code>no_dazuo</code>、非 busy/非战斗。</li>' +
        '<li>每跳把精换成精力：<code>1 + (内功÷' + T.gainDiv + ')÷2 + random(内功÷' + T.gainDiv + ')</code>，但一次最多换到「消耗量」为止。</li>' +
        '<li>精力攒到 <b>上限×' + T.capMul + '</b> 之后：若还没到 <code>query_current_jingli_limit()</code>，<b>精力上限 +1</b> 并回满；到顶了就提示「精力修为似乎已经达到了瓶颈」。</li>' +
        (T.autoTuna ? '<li>精神不够时会自动 <code>exert regenerate</code> 回神再吐纳（托管）。</li>' : '') +
        '</ul>' +
        '<div class="note"><b>源码和帮助对不上：</b>帮助里写「年龄大于 ' + T.helpAge + ' 岁以后」，代码里是 <code>age &lt; ' + T.ageMin + '</code> 才拒绝——也就是 <b>' + T.ageMin + ' 岁就能吐纳</b>。以代码为准。</div>') +
      section('少林静修 · 峨嵋静坐', '<div class="tw"><table class="verify"><thead><tr><th></th><th>少林静修 <code>jingxiu</code></th><th>峨嵋静坐 <code>jingzuo</code></th></tr></thead><tbody>' +
        '<tr><td>门派</td><td>' + esc(X.fam) + '弟子</td><td>' + esc(Z.fam) + '弟子</td></tr>' +
        '<tr><td>其它门槛</td><td>精神 ≥ ' + X.jingMin + '、佛学 ≥ ' + X.buddMin + '</td><td>有效精神 ≥ ' + Z.effJingMin + '、' + esc(Z.skill) + ' ≥ ' + Z.skillMin + '、距上次 ≥ ' + Z.cdSec + ' 秒</td></tr>' +
        '<tr><td>消耗</td><td>精神 ' + X.costBase + '–' + (X.costBase + X.costRand - 1) + '，忙 ' + X.busyBase + '–' + (X.busyBase + X.busyRand - 1) + ' 秒</td><td>精神 ' + Z.jingCost + '、精神伤 ' + Z.jingWound + '（在 <code>no_fight</code> 房间再 +' + Z.noFightWound + '）</td></tr>' +
        '<tr><td>收益</td><td>佛学 <b>+' + X.gainBase + ' + random(悟性)</b></td><td>潜能 <code>random(等级修正)÷' + Z.potDiv + ' + 悟性÷' + Z.intDiv + '</code>；经验 <code>random(等级修正)÷' + Z.expAddDiv + ' + 经验项</code></td></tr>' +
        '<tr><td>耗时</td><td>立即</td><td>入定 1–' + Z.wakeBase + ' 秒后自己醒</td></tr>' +
        '</tbody></table></div>' +
        '<p>静坐的「等级修正」= 这门武功的等级（超过 ' + Z.lvlSoft + ' 的部分 <code>(等级−' + Z.lvlSoft + ')÷2+' + Z.lvlSoft + '</code>）；「经验项」= <code>经验÷' + n(Z.expDiv) + '</code>（超过 ' + Z.expTiers[0] + ' 的部分 <code>(x−' + Z.expTiers[0] + ')÷4+' + Z.expTiers[0] + '</code>，超过 ' + Z.expTiers[1] + ' 的部分 <code>(x−' + Z.expTiers[1] + ')÷2+' + Z.expTiers[1] + '</code>）。经验越高收益越薄：' + expCuts + '，每档把经验收益再砍一半。</p>' +
        '<p class="muted">静坐期间不能捡东西、不能被打断（<code>disable_player</code>），醒来会「感觉到好累」。</p>') +
      section('怒气：打起来的那股狠劲', '<ul class="plainlist">' +
        '<li><code>pique|jianu &lt;点数&gt;|none</code> 设定每次命中额外打出几点怒气；上限 = <code>query_max_craze() ÷ ' + G.maxDiv + '</code>，性格不合就是 0，敲 <code>none</code> 关掉。</li>' +
        '<li><code>berserk|baofa</code> 发作：根骨或臂力 ≥ ' + G.conMin + '、内力 ≥ ' + n(G.neiliMin) + '；怒气涨 <code>资质 × random(内功+' + G.gainBase + ') ÷ ' + G.gainDiv + '</code>，掉气血 <code>点数×' + G.qiMul + '÷根骨</code>、内力 −(' + G.neiliBase + '–' + (G.neiliBase + 199) + ')，忙 ' + G.busy + ' 秒。</li>' +
        '</ul>' +
        '<p class="muted">怒气高不只是数字：源码里打中时有几率触发「暴怒」必杀技。</p>') +
      section('出处', '<p class="muted"><code>' + esc(P.files.research) + '</code>（研究：权重表、公式、精神消耗）、<code>' +
        esc(P.files.yanlian) + '</code>（演练）、<code>' + esc(P.files.tuna) + '</code>（吐纳）、<code>' +
        esc(P.files.jingxiu) + '</code>（少林静修）、<code>' + esc(P.files.jingzuo) + '</code>（峨嵋静坐）、<code>' +
        esc(P.files.rage) + '</code>（怒气）。</p>');
  }

  function inventPage() {
    const I = D.invent;
    if (! I) return notFound();
    const n = (x) => Number(x).toLocaleString('en-US');
    const typeRows = I.types.map((t) => '<tr><td>' + esc(t.label) + '</td><td><code>' + esc(t.key) +
      '</code></td><td>' + esc(t.short || '—') + '</td><td>' +
      (I.weapons.includes(t.key) ? '必须拿着对应的武器' : (t.key === 'dodge' ? '轻功，空手' : '必须空手')) +
      '</td></tr>').join('');
    const lvRows = I.levels.map((x, i) => '<tr><td class="n">第 ' + (i + 1) + ' 招</td><td class="n">' + x + '</td></tr>').join('');
    const fRows = Object.keys(I.formula).map((k) => '<tr><td>' + esc(({ attack: '攻击', damage: '伤害', force: '附加伤害', dodge: '躲闪', parry: '招架' })[k] || k) +
      '</td><td><code>' + esc(I.formula[k].replace(/ob->query\("(\w+)"\)/g, '$1').replace(/sizeof\(ob->query_temp\("invent\/mut_skills"\)\)/g, 'N').replace(/ob->query_skill\("martial-cognize",\s*1\)/g, '修养')) + '</code></td></tr>').join('');
    return '<h2>自创武功</h2><div class="muted">游戏里练到宗师境之后可以自己攒一套武功出来：<code>invent</code>。它不是「设计数值」，而是<b>闭关</b>——盘膝坐下耗潜能，靠时间一点点悟，悟出来的那一招的强弱由你的等级、属性和<b>你会几种同类武功</b>算出来。</div>' +
      section('门槛（一条不满足就闭关不了）', '<div class="tw"><table class="verify"><thead><tr><th>条件</th><th>要多少</th></tr></thead><tbody>' +
        '<tr><td>境界</td><td>大宗师（<code>ultrap</code>）</td></tr>' +
        '<tr><td>潜能</td><td class="n">' + n(I.potNeed) + '</td></tr>' +
        '<tr><td>气血 / 精神</td><td>各自 ≥ ' + I.qiPct + '%（<code>qi*100/max_qi</code>）</td></tr>' +
        '<tr><td>内力上限</td><td class="n">' + n(I.maxNeili) + '</td></tr>' +
        '<tr><td>内力</td><td>≥ ' + I.qiPct + '%</td></tr>' +
        '<tr><td>基本武功等级</td><td class="n">' + I.need + ' 级（这一类的<b>基本功</b>）</td></tr>' +
        '<tr><td>地方</td><td>必须同时是 <code>no_fight</code>（安全）和 <code>sleep_room</code>（能休息），拱猪房不行</td></tr>' +
        '<tr><td>状态</td><td>不能正忙着（<code>is_busy</code>）</td></tr>' +
        '</tbody></table></div>' +
        '<p class="muted">武器规则：拳脚/指法/掌法要<b>空手</b>；剑法/刀法这类要<b>拿着对应武器</b>，拿错武器会回「你所使用的武器不对」。</p>') +
      section('能自创的 ' + I.types.length + ' 种', '<div class="tw"><table class="verify"><thead><tr><th>种类</th><th>英文键</th><th>中文名后缀</th><th>武器</th></tr></thead><tbody>' + typeRows + '</tbody></table></div>') +
      section('闭关里发生什么', '<ul class="plainlist">' +
        '<li>每跳一次（1 秒）扣 <b>' + I.learnPerTick[0] + '–' + I.learnPerTick[1] + ' 点潜能</b>（扣到 0 就「潜能耗尽，一无所获」收场）。</li>' +
        '<li>每次只有 <b>' + I.moveChance + '</b> 的概率真的悟出东西：把你会的同类武功（都得到 ' + I.need + ' 级以上）合成一招，或者悟出一整套新武功。</li>' +
        '<li>悟出整套时让你起名：格式 <code>&lt;英文名&gt; &lt;中文名&gt;</code>，英文名 <b>3–10 个小写字母</b>，中文名 ≤ 20 字节，最后自动接上种类后缀（剑/刀/拳…）。</li>' +
        '<li>名字重复、中文名里带 <code>' + esc(I.banned.join('')) + '</code> 这些字都会被拒。</li>' +
        '<li>一套武功最多 <b>' + I.maxMoves + ' 招</b>（第 10 招起「招式已经到了极限」）。</li>' +
        '</ul>') +
      section('一招的强弱怎么算（源码公式）', '<p>设 <code>N</code> = 你会的、达到 ' + I.need + ' 级的同类武功种数，<code>修养</code> = 武学修养等级：</p>' +
        '<div class="tw"><table class="verify"><thead><tr><th>项</th><th>公式</th></tr></thead><tbody>' + fRows + '</tbody></table></div>' +
        '<p class="muted">所以自创招式的强度<b>跟着你当时的属性走</b>，不是固定数值；多会几种同类武功（N 大）是直接的加成。</p>') +
      section('招式等级与伤害类型', '<div class="tw"><table class="verify"><thead><tr><th>第几招</th><th>这一招的 lvl</th></tr></thead><tbody>' + lvRows + '</tbody></table></div>' +
        '<p class="muted">伤害类型按种类定：' + Object.keys(I.dmg).map((k) => esc(k) + '→' + esc(I.dmg[k])).join('、') + '，其余默认 ' + esc(I.dmgDefault) + '。</p>') +
      section('指令', '<div class="tw"><table class="verify"><thead><tr><th>输入</th><th>作用</th></tr></thead><tbody>' +
        '<tr><td><code>invent</code></td><td>看自己已自创的武功</td></tr>' +
        '<tr><td><code>invent ?</code></td><td>看能自创哪 ' + I.types.length + ' 种</td></tr>' +
        '<tr><td><code>invent &lt;基本武功&gt;</code></td><td>开始自创一套</td></tr>' +
        '<tr><td><code>invent &lt;已创武功&gt;</code></td><td>给已有武功加新招式</td></tr>' +
        '<tr><td><code>invent &lt;名&gt; ?</code></td><td>看这套武功每招的数值</td></tr>' +
        '<tr><td><code>invent &lt;名&gt; d</code></td><td>删掉这套自创武功</td></tr>' +
        '</tbody></table></div>') +
      section('出处', '<p class="muted"><code>' + esc(I.files.cmd) + '</code>（<code>valid_types</code> ' + I.types.length + ' 种、<code>NEED_LVL ' + I.need + '</code>、<code>spe_skill_level</code> ' + I.levels.length + ' 档、公式与写文件）、<code>' +
        esc(I.files.globals) + '</code>（<code>SKILL_D</code> 指向 <code>' + esc(I.files.skillDir) + '</code>、三个模板 <code>' + esc(I.files.model.join(' ')) + '</code>）。</p>');
  }

  function vipPage() {
    const V = D.vip;
    if (! V) return notFound();
    const n = (x) => Number(x).toLocaleString('en-US');
    const lvRows = V.levels.map((x) => '<tr><td class="n">VIP' + x.level + '</td><td class="n">' +
      (x.need ? n(x.need) : '—') + '</td><td>' +
      (x.open === false ? '<span class="muted">这一档的成就奖励还没做</span>'
        : x.next ? '再攒 ' + n(x.next - x.need) + ' 到 VIP' + (x.level + 1)
          : '到顶了') + '</td></tr>').join('');
    const giftRows = V.gifts.map((g) => '<tr><td class="n">VIP' + g.level + '</td><td>' + esc(g.reward) +
      '</td><td class="n">' + (g.need ? n(g.need) : '—') + '</td><td>' +
      (g.need ? (g.once ? '一次' : '可重复') : '<span class="muted">未开放</span>') + '</td></tr>').join('');
    const cardRows = V.cards.map((c) => '<tr><td><a href="#/item/' + encodeURIComponent(c.id.replace(/\.c$/, '')) + '">' +
      esc(c.name) + '</a></td><td class="n">' + (c.seconds >= 86400
        ? (c.seconds / 86400) + ' 天'
        : (c.seconds / 3600) + ' 小时') + '</td></tr>').join('');
    const privRows = V.priv.map((x) => '<tr><td>' + esc(x.what) + '</td><td>' + esc(x.vip) +
      '</td><td>' + esc(x.no) + '</td><td><code>' + esc(x.file) + '</code></td></tr>').join('');
    return '<h2>VIP 与会员</h2><div class="muted">游戏里的 VIP 不是「充钱就变强」：等级只由<b>贡献</b>算出来，而贡献 = 累计充值 <code>all_pay</code> + 签到 <code>sign_exp</code>。等级本身不加属性、不加武功，它决定的是<b>能领哪几档成就奖励</b>；真正的特权（飞得快、随身修理等）看的是<b>会员时间</b> <code>zjvip/times</code> 有没有、还剩多少。</div>' +
      section('等级怎么算（源码里的档位）', '<p>贡献每涨一点就重新算一次等级：<code>' + esc(V.lvs.join('、')) + '</code> 十个数依次比，贡献小于第一个就是 VIP1，落在两档之间就是上一档。贡献到 ' + n(V.lvs[V.lvs.length - 2]) + ' 就是 VIP10。</p>' +
        '<div class="tw"><table class="verify"><thead><tr><th>等级</th><th>贡献门槛</th><th>说明</th></tr></thead><tbody>' + lvRows + '</tbody></table></div>' +
        '<p class="muted">注意：源码只在<b>会员时间还没到期</b>时重算等级（<code>update_age()</code> 里 <code>if (me->query("zjvip/times"))</code>），所以时间用完之后等级会留在原地，不会掉级。</p>') +
      section('会员时间从哪来', '<div class="tw"><table class="verify"><thead><tr><th>东西</th><th>加多少会员时间</th></tr></thead><tbody>' + cardRows + '</tbody></table></div>' +
        '<p class="muted">时间是<b>累加</b>的（<code>add("zjvip/times", …)</code>），不是覆盖；到期那一刻会提示「你的VIP会员时间已到期！」。</p>') +
      section('成就奖励：VIP2 起，每档一次', '<p>找巫师（<code>wizard</code>）说 <code>getvip &lt;档位&gt;</code> 领。等级不够会回「你还没有达成该成就，不能领取奖励！」，领过再领是「你已经领取过vipN成就奖励了！」。</p>' +
        '<div class="tw"><table class="verify"><thead><tr><th>档位</th><th>奖励</th><th>贡献</th><th>次数</th></tr></thead><tbody>' + giftRows + '</tbody></table></div>' +
        '<p class="muted">VIP7–VIP10 在源码里是<b>注释掉的</b>「未开放」，所以贡献再高也没有第 7 档往后的奖励可领。</p>') +
      section('会员特权（看会员时间，不看等级）', '<div class="tw"><table class="verify"><thead><tr><th>特权</th><th>有会员</th><th>没会员</th><th>出处</th></tr></thead><tbody>' + privRows + '</tbody></table></div>') +
      section('要留意的地方', '<ul class="plainlist">' +
        '<li><b>等级 ≠ 特权</b>：等级掉了不影响特权，会员时间归零才影响；反过来，刚开会员但贡献为 0 的人是 VIP1，特权已经全开了。</li>' +
        '<li>成就奖励<b>不随会员到期收回</b>，领到的东西和学会的技能都留着。</li>' +
        '<li>VIP3 的随机技能有 <b>1/30</b> 概率是九阳神功（还会给一本九阳秘录）；已经会的技能抽到算「只可惜你已经会了」，<b>不换</b>。</li>' +
        '<li>VIP4 的自选只能选公共技能表里的，选到已会的同样不换。</li>' +
        '<li>充值额 <code>all_pay</code> 只在充值时累加，花掉元宝不会退回贡献。</li>' +
        '</ul>') +
      section('出处', '<p class="muted"><code>' + esc(V.files.user) + '</code>（等级档位 <code>lvs</code>、贡献口径、到期提示）、<code>' +
        esc(V.files.wizard) + '</code>（<code>ask_viplv</code> 的奖励表、<code>do_getvip</code>／<code>do_getsk</code> 的发放）、<code>' +
        esc(V.files.payd) + '</code>（充值累加 <code>all_pay</code>），特权各行见上表最后一列。</p>');
  }

  function mallPage() {
    const M = D.mall;
    if (! M) return notFound();
    const n = (x) => Number(x).toLocaleString('en-US');
    const rows = M.items.map((x) => '<tr><td><a href="#/item/' + encodeURIComponent(x.id.replace(/\.c$/, '')) + '">' + esc(x.name) + '</a></td><td class="n">' + n(x.yuanbao) + '</td><td>' + esc(x.cat) + '</td><td>' + (x.noShop ? '<span class="muted">不摆出来</span>' : '能买') + '</td></tr>').join('');
    const cheap = M.items[0], dear = M.items[M.items.length - 1];
    return '<h2>元宝商城</h2><div class="chips"><a class="tag" href="#/vip">VIP 与会员：等级、成就、特权</a></div>' + '<div class="muted">游戏里花钱的地方分两套货币：<b>银子/黄金</b>（打怪、任务、买卖）和<b>元宝</b>（充值或活动）。这一页是元宝商城（<code>myshop</code>，也叫随身商城）里所有标了元宝价的东西。</div>' +
      section('怎么用', '<ul class="plainlist">' +
        '<li>随时输入 <code>myshop</code> 就能打开，不用走到哪个店铺；<code>myshop type &lt;类别&gt;</code> 按类筛。</li>' +
        '<li>一共 ' + M.cats.length + ' 个类别：' + M.cats.join('、') + '。</li>' +
        '<li>每月 <b>' + M.discount.days[0] + '–' + M.discount.days[1] + ' 号</b>全场打 <b>' + M.discount.fix + '%</b>（原价 ×' + M.discount.fix + ' ÷ 100，最低 1 元宝）。</li>' +
        '<li>标了 <code>no_shop</code> 的东西不摆出来，见下表最后一列。</li>' +
        '<li>限时特价类的道具是<b>绑定</b>的，不能交易给别人。</li>' +
        '</ul>') +
      section('价格一览（' + M.listed + ' 件能买，' + M.hidden + ' 件不摆）', '<p>最便宜 ' + esc(cheap.name) + ' ' + n(cheap.yuanbao) + ' 元宝，最贵 ' + esc(dear.name) + ' ' + n(dear.yuanbao) + ' 元宝。按下表从上到下就是价格顺序。</p>' +
        '<div class="tw"><table class="verify"><thead><tr><th>东西</th><th>元宝</th><th>分类</th><th>状态</th></tr></thead><tbody>' + rows + '</tbody></table></div>') +
      section('要留意的地方', '<ul class="plainlist">' +
        '<li>元宝价是<b>写死的</b>，不随行情浮动；打折也只按月份那三天。</li>' +
        '<li>有些元宝商品在 VIP 页（<code>clone/vip</code>）之外还有一份同名物品，价格不同——以商城这一份为准。</li>' +
        '<li>商城买的东西多数<b>不能卖回给 NPC</b>，买之前想清楚。</li>' +
        '</ul>') +
      section('出处', '<p class="muted"><code>' + esc(M.files.shop) + '</code>（商城指令、类别表、每月折扣）、<code>' + esc(M.files.dir) + '</code>（每件商品的 <code>yuanbao</code> 标价、<code>no_shop</code> 标记）。</p>');
  }

  function attrPage() {
    const A = D.attr;
    if (! A) return notFound();
    const SK = { unarmed: '基本拳脚', cuff: '基本手法', finger: '基本指法', strike: '基本掌法', hand: '基本爪法', claw: '基本爪法（claw）' };
    const skillList = A.str.skills.map((k) => SK[k] || k).join('、');
    const P = A.per;
    const perBands = P.decay.map((d, i) => {
      const next = P.decay[i + 1];
      const label = next ? (d.over + 1) + '–' + next.over + ' 岁' : (d.over + 1) + ' 岁以上';
      return '<tr><td>' + label + '</td><td>−' + d.cut + '</td></tr>';
    }).join('');
    return '<h2>属性与天赋</h2><div class="muted">面板上的臂力、悟性、根骨、身法，<b>不是出生时定死的那几个数</b>。练对应的基本功会往上加，装备和套装也会加，所以「先天 20 臂力」的人练满拳脚之后面板可能到 40。</div>' +
      section('面板值 = 先天值 + 加成', '<div class="tw"><table class="verify"><thead><tr><th>属性</th><th>除了先天值，还会加什么</th><th>上限</th></tr></thead><tbody>' +
        '<tr><td>臂力（str）</td><td>' + skillList + ' 各按「等级÷' + A.str.div + '」累加；龙象般若功再加「等级÷' + A.str.longxiangDiv + '」，最多 +' + A.str.longxiangMax + '</td><td>没有硬上限</td></tr>' +
        '<tr><td>悟性（int）</td><td>识字（<code>literate</code>）等级÷' + A.int.div + '</td><td>没有硬上限</td></tr>' +
        '<tr><td>根骨（con）</td><td>基本内功等级÷' + A.con.div + '</td><td>没有硬上限</td></tr>' +
        '<tr><td>身法（dex）</td><td>基本轻功等级÷' + A.dex.div + '</td><td>没有硬上限</td></tr>' +
        '</tbody></table></div>' +
        '<p class="muted">装备的 <code>apply/str</code> 这类临时加成、套装的 <code>suit_eff</code> 也都会叠上去。</p>') +
      section('每个属性管什么（都写进了公式）', '<ul class="plainlist">' +
        '<li><b>臂力</b>：攻击力（<code>skill_power</code> 攻击要 ×臂力÷30）、每一击的伤害加成（分段递增），以及食物与水的容量（<code>臂力×10+100</code>）。</li>' +
        '<li><b>悟性</b>：向人请教时每句涨多少（<code>5 + random((悟性+等级÷4)÷2)</code>）、请教的精神消耗（除以悟性）、读书时的顿悟判定（<code>random(悟性) &gt; 12</code> / <code>&gt; 14</code>）。</li>' +
        '<li><b>根骨</b>：每轮恢复的气血、精神、精力、内力全部以根骨为基数（见「恢复」页；恢复不是每秒结算，而是按轮安排）。</li>' +
        '<li><b>身法</b>：躲闪与招架的防御值（<code>skill_power</code> 防御要 ×身法÷30），也影响被命中的机率。</li>' +
        '</ul>') +
      section('先天值怎么涨：只有天赋点', '<ul class="plainlist">' +
        '<li>每升 <b>' + A.level.tianfuEvery + ' 级</b>给 1 点天赋点，每升 ' + A.level.skillEvery + ' 级给 1 点技能点。</li>' +
        '<li>用天赋点时掷 <code>random(' + A.level.tianfuRoll + ')</code>，<b>完全随机</b>落到一项：≤' + A.level.statCuts[0] + ' 臂力、' + (A.level.statCuts[0] + 1) + '–' + A.level.statCuts[1] + ' 悟性、' + (A.level.statCuts[1] + 1) + '–' + A.level.statCuts[2] + ' 根骨、&gt;' + A.level.statCuts[2] + ' 身法，各占四分之一。<b>不能自己选</b>，想堆某一项只能多攒点数。</li>' +
        '<li>升级另外固定给 <b>内力上限 +' + A.level.neili + '</b>、<b>精力上限 +' + A.level.jingli + '</b>。</li>' +
        '</ul>') +
      section('容貌与年龄', '<p><code>per</code>（容貌）也是隐藏属性：<b>出生时 ' + P.min + '–' + P.max + ' 随机</b>。它不直接显示给玩家，<code>look</code> 看到的长相形容会随显示值变化；管理员用 <code>score</code> 能看到隐藏属性行「容貌(显示值/存档值)」。</p>' +
        '<p>衰减只作用在显示值上，每跨一个十岁档多减 1 点：</p>' +
        '<div class="tw"><table class="verify"><thead><tr><th>年龄</th><th>显示值</th></tr></thead><tbody>' + perBands + '</tbody></table></div>' +
        '<p><b>源码里没有年轻加成</b>：30 岁以前显示值就等于存档值，过了 30 才开始掉。所以「年纪大了变丑」是真的，「年轻时更漂亮」只是错觉。装备的 <code>apply/per</code> 会加到显示值上。</p>' +
        '<p>学了 <code>special_skill/youth</code>（驻颜）就整段跳过年龄衰减，显示值永远等于存档值；<code>look</code> 看到的形容按显示值分档，所以驻颜的人年纪再大，形容也不会往下掉。</p>' +
        '<p>存档值本身只有两件元宝道具能动，都是 ' + P.zhi.price + ' 元宝：<b>胭脂</b>（<code>yan zhi</code>）每次 +1–' + P.zhi.gain + '，最多到 ' + P.zhi.cap + '（到了 ' + P.zhi.cap + ' 就不能再用）；<b>毁容丹</b>（<code>huirong dan</code>，<code>use huirong dan</code>）每次 −1–' + P.hui.loss + '，最低 ' + P.hui.floor + '。</p>' +
        '<p>判定看哪个值要分场合：<b>小龙女收徒要求存档容貌 ≥ ' + P.longnvPer + '</b>，年龄衰减和驻颜都影响不到它——想凑这条门槛，只有胭脂能帮上忙。反过来，<code>look</code> 的形容看的是打折后的显示值。</p>' +
        '<p class="muted">源码里还留了个 <code>art-cognize</code>（艺术修养）分支：≥' + P.art.gate + ' 级就不吃年龄衰减，还额外 +等级÷' + P.art.div + '。但这门技能的 <code>valid_learn</code> 直接拒绝，玩家正常学不到，等于只对 NPC 生效。</p>') +
      section('出处', '<p class="muted"><code>' + esc(A.files.attribute) + '</code>（<code>query_str/int/con/dex</code> 与武功加成、<code>query_per</code> 的年龄衰减）、<code>' + esc(A.files.level) + '</code>（升级给的属性、天赋点判定 <code>up_tianfu</code>）、<code>' + esc(A.files.register) + '</code>（出生随机容貌）、<code>' + esc(A.files.yanzhi) + '</code> / <code>' + esc(A.files.huirong) + '</code>（胭脂、毁容丹）、<code>' + esc(A.files.longnv) + '</code>（小龙女收徒门槛）。</p>');
  }

  function schoolPage() {
    const K = D.school;
    if (! K) return notFound();
    return '<h2>师徒</h2><div class="muted">拜师不是点一下就好：师门有辈分，换门派要「判师」，被开除会把武功砍掉一大截。这一页把三条路（拜师、脱离、被逐）各自的代价写清楚。</div>' +
      section('拜师：apprentice|bai <某人>', '<ul class="plainlist">' +
        '<li>对方必须有门派（<code>family</code>），而且<b>不能是玩家</b>——玩家之间只能通过 <code>recruit</code> 收徒。</li>' +
        '<li>同门之内不能拜辈分比自己低或相同的人；不同门派则要过「判师」那一关。</li>' +
        '<li>你先 <code>bai</code>，对方 <code>recruit</code> 答应（NPC 会自己判断收不收），才算正式拜师；在此之前 <code>bai cancel</code> 可以反悔。</li>' +
        '<li>已经是他弟子时再 <code>bai</code> 同一个人，等于向师父请安。</li>' +
        '<li>收不收的具体条件（年龄、性别、善恶、技能、悟性……）由每个师父自己的判定决定，门派页和收徒页列出了各家的门槛。</li>' +
        '</ul>') +
      section('判师：换个门派代价很大', '<ul class="plainlist">' +
        '<li>已经有门派时拜别派的师父，第一次只会警告「你是打算判师嘛？」，<b>再输一次才真的生效</b>。</li>' +
        '<li>真判师的那一刻：<b>威望清零</b>（<code>weiwang = 0</code>）、<b>判师次数 +1</b>（<code>betrayer/times</code>，还会记到具体门派名下）、<b>身上未交的任务清空</b>。</li>' +
        '<li>判师记录会一直拖累你：向人请教时，师父愿意教到的等级要按 <b>判师次数×' + K.learnPerBetrayer + '</b> 往下压。</li>' +
        '<li>原来的门派会记仇，同门 NPC 见你可能直接动手；被抓到的话，本门特殊武功会被废掉、基本武功减半（源码帮助里的说法）。</li>' +
        '</ul>') +
      section('脱离师门：detach <师父>', '<p>按规矩走的路：先 <code>detach</code>，系统警告一次，<b>再输一次</b>才向师父提出。师父同意（NPC 走 <code>attempt_detach</code>）之后你就不再是这门弟子，同样会失去门派的高级武功。比起判师，这条路不会给你加判师次数。</p>') +
      section('被逐出师门：expell|kaichu <玩家>', '<p>师父（玩家掌门）可以开除弟子，代价比死还重：</p><ul class="plainlist">' +
        '<li><b>内功、轻功、招架、暗器这四类武功直接删掉</b>（<code>delete_skill</code>），不是降级。</li>' +
        '<li>其余武功凡超过 <b>' + K.expell.keepLevel + ' 级</b>的，一律砍回 ' + K.expell.keepLevel + ' 级。</li>' +
        '<li>所有激发（<code>enable</code>）被清空，得重新配。</li>' +
        '<li><code>detach/times +1</code> 记在案，门派被删掉，称号变成「' + K.expell.title + '」，并且当场被打晕。</li>' +
        '</ul>') +
      section('三种记录分别是什么', '<div class="tw"><table class="verify"><thead><tr><th>记录</th><th>怎么来的</th><th>影响</th></tr></thead><tbody>' +
        '<tr><td><code>betrayer/times</code></td><td>判师（拜别派师父）</td><td>请教上限 −次数×' + K.learnPerBetrayer + ' 级；同门记仇</td></tr>' +
        '<tr><td><code>betrayer/&lt;门派&gt;</code></td><td>判师时记下原门派</td><td>该门派的态度</td></tr>' +
        '<tr><td><code>detach/times</code></td><td>被逐出师门</td><td>留在档案里，部分门派收徒会看</td></tr>' +
        '</tbody></table></div>') +
      section('出处', '<p class="muted"><code>' + esc(K.files.apprentice) + '</code>（拜师与判师）、<code>' + esc(K.files.expell) + '</code>（逐出师门）、<code>' + esc(K.files.detach) + '</code>（脱离师门）、<code>' + esc(K.files.skill) + '</code>（<code>skill_expell_penalty</code> 怎么砍武功）、<code>' + esc(K.files.recruit) + '</code>（收徒）。</p>');
  }

  function healPage() {
    const H = D.heal;
    if (! H) return notFound();
    const n = (x) => Number(x).toLocaleString('en-US');
    const P = D.consumables || [];
    const effText = (e) => {
      const lab = { heal: '回' + (e.t === 'qi' ? '气血' : '精神'), cure: '治' + (e.t === 'qi' ? '气血创伤' : '精神创伤'), neili: '内力', max_neili: '内力上限', jingli: '精力', max_jingli: '精力上限', combat_exp: '经验', potential: '潜能', shen: '侠义', score: '阅历', weiwang: '威望' }[e.k] || e.k;
      let v;
      if (e.n != null) v = e.rand ? n(e.n) + '–' + n(e.n + e.rand - 1) : n(e.n);
      else if (e.cap) v = '按上限';
      else return '';
      return esc(lab) + ' ' + (e.n != null && e.n > 0 ? '+' : '') + esc(v) + (e.n != null && e.n < 0 ? '（负面）' : '');
    };
    const catOf = (x) => {
      const pos = (ks) => x.eff.some((e) => ks.includes(e.k) && (e.n == null || e.n > 0));
      if (x.eff.some((e) => ['heal', 'cure'].includes(e.k) && e.t === 'qi' && (e.n == null || e.n > 0))) return 'qi';
      if (x.eff.some((e) => ['heal', 'cure'].includes(e.k) && e.t === 'jing' && (e.n == null || e.n > 0))) return 'jing';
      if (pos(['neili', 'max_neili', 'jingli', 'max_jingli'])) return 'power';
      if (pos(['combat_exp', 'potential'])) return 'gain';
      return 'other';
    };
    const cgroups = [['qi', '回气血／治气血创伤'], ['jing', '回精神／治精神创伤'], ['power', '回内力／精力'], ['gain', '涨经验／潜能'], ['other', '其他／负面']];
    const nameN = {};
    for (const x of P) nameN[x.name] = (nameN[x.name] || 0) + 1;
    const crow = (x) => {
      const i = D.items[x.f] || {};
      const cd = [x.cooldown ? x.cooldown + ' 秒冷却' : '', x.busy ? '忙 ' + x.busy + ' 秒' : ''].filter(Boolean).join('；') || '—';
      return '<tr><td>' + itemLink(x.f) + (x.dupes > 1 ? ' <span class="muted">×' + x.dupes + '</span>' : '') + (nameN[x.name] > 1 ? '<br><span class="muted">' + esc(x.f.split('/').filter(Boolean).slice(-2).join('/')) + '</span>' : '') + '</td><td>' + x.eff.map(effText).filter(Boolean).join('；') + '</td><td>' + cd + '</td><td class="muted">' + sourceBrief(i) + '</td></tr>';
    };
    const csec = cgroups.map(([k, label]) => {
      const rows = P.filter((x) => catOf(x) === k);
      if (!rows.length) return '';
      return '<h4>' + label + '（' + rows.length + '）</h4><div class="tw"><table><thead><tr><th>物品</th><th>效果</th><th>冷却</th><th>获取</th></tr></thead><tbody>' + rows.map(crow).join('') + '</tbody></table></div>';
    }).join('');
    return '<h2>恢复与吃喝</h2><div class="muted">为什么别人回血快、你回血慢？为什么挂一晚精神还是没满？答案在按轮安排的「恢复」里：气血、精神、内力、精力各有各的公式，而<b>水和食物空了会直接把恢复掐掉</b>。打坐涨内力上限是另一套规则，见 <a href="#/train">修炼</a>。</div>' +
      section('每轮回多少', '<div class="tw"><table class="verify"><thead><tr><th>项目</th><th>每轮回复</th><th>前提</th></tr></thead><tbody>' +
        '<tr><td>精神（jing）</td><td>根骨 + 精力上限÷' + H.jing + '</td><td>水不在 0</td></tr>' +
        '<tr><td>气血（qi）</td><td>根骨×' + H.qi + ' + 内力上限÷' + H.qiNeili + '</td><td>水不在 0，且不忙乱</td></tr>' +
        '<tr><td>精力（jingli）</td><td>根骨 + 内功等级（基本＋激发）÷' + H.jingli + '</td><td>食物不在 0</td></tr>' +
        '<tr><td>内力（neili）</td><td>根骨×2 + 内功等级（基本＋激发）÷' + H.neili + '</td><td>食物不在 0</td></tr>' +
        '</tbody></table></div>' +
        '<p class="muted">源码不是每秒结算：每次恢复后把下一轮安排在当前时间 + 9～11 秒（<code>9 + random(3)</code>），心跳到期才执行。表里的数值都是「每轮」，不能当成每秒。</p>' +
        '<p>所以<b>根骨</b>是回复的核心属性，其次是内功等级（基本内功＋激发内功之和）与内力上限。换算一下：每 +1 点根骨，回气相当于 +' + (H.qi * H.qiNeili) + ' 点内力上限，回精相当于 +' + H.jing + ' 点精力上限。根骨高的人，同样站着不动，回得更快。</p>') +
      section('上限也在慢慢补', '<p>受伤之后「气血」会先恢复，但<b>气血上限（eff_qi）</b>每轮只 +1 地往回爬，精神上限同理。所以重伤之后就算血看起来回满了，上限没回来之前还是很虚。</p>') +
      section('运功疗伤：heal / recover / regenerate', '<p class="muted">三条 <code>exert</code> 命令都要求先 <code>enable force</code> 激发一门内功，忙的时候也用不了。最容易被搞混的一点：<b>疗伤（heal）修的是气血上限，当前气血要等每轮自然恢复慢慢补上去。</b></p>' +
        '<ul class="plainlist">' +
        '<li><b><code>exert heal</code>（疗伤）</b>：每轮（约 ' + (H.exert.beatMs || 2000) / 1000 + ' 秒心跳）把气血上限补 <code>' + H.exert.cureBase + ' + 内功等级÷' + H.exert.cureDiv + '</code>（打通任督 ×' + H.exert.cureMul + '），同时扣 ' + H.exert.healCost + ' 点内力，补满或内力不足 ' + H.exert.healNeiliMin + ' 就停。粗略算还要几轮：<code>缺口 ÷（' + H.exert.cureBase + '＋内功等级÷' + H.exert.cureDiv + '）</code>，每轮 ' + H.exert.healCost + ' 点内力。开练要求：激发的内功 ≥ ' + H.exert.forceMin + ' 级、内力 ≥ ' + H.exert.healNeiliMin + '、气血上限不低于上限的 1/' + H.exert.dangerDiv + '（伤太重会被拒绝）。中途 <code>halt</code> 会再扣 ' + H.exert.haltCost + ' 点内力（不够就扣光）。</li>' +
        '<li><b><code>exert recover</code></b>：只能给自己用，把当前气血补到气血上限；缺口不到 ' + H.exert.recoverMinGap + ' 点会提示「气力充沛」。耗内力大约 <code>缺口×' + H.exert.recDiv + '÷内功等级</code>（内功等级到 ' + H.exert.recGateSkill + ' 级以后换成 <code>缺口÷' + H.exert.recHighDiv + ' − 缺口×内功等级÷' + H.exert.recHighForceDiv + '</code>），最低 ' + H.exert.recMinCost + ' 点；内力少于 ' + H.exert.recNeiliMin + ' 点直接失败，够这个数但不够消耗时按手头内力少回。打通任督后消耗 ×' + (H.exert.recBreakupPct / 100) + '。</li>' +
        '<li><b><code>exert regenerate</code></b>：只能给自己用，把当前精神补到精神上限；缺口不到 ' + H.exert.regenMinGap + ' 点会提示「精气旺盛」。耗内力 <code>缺口×' + H.exert.regenCostMul + '÷内功等级</code>，最低 ' + H.exert.regenMin + ' 点；内力少于 ' + H.exert.regenMin + ' 点直接失败，够这个数但不够消耗时同样按手头内力少回。打通任督后消耗 ×' + (H.exert.regenBreakupPct / 100) + '。</li>' +
        '<li>战斗中不能疗伤；<code>recover</code> 和 <code>regenerate</code> 可以在战斗中救急，但会忙 ' + H.exert.fightBusy + ' 秒（学了 <code>special_skill/self</code> 不忙）。这里的「内功等级」是 <code>query_skill("force")</code>：<b>基本内功＋已激发内功之和</b>（套装、经脉加成也算），不是只看激发的那门。</li>' +
        '</ul>') +
      section('吃喝：每轮 -' + H.decay + '，空了就出事', '<ul class="plainlist">' +
        '<li>在正常房间里，每轮掉 <b>' + H.decay + ' 点食物</b>和 <b>' + H.decay + ' 点水</b>。</li>' +
        '<li><b>聊天室（含拱猪房）会暂停整段恢复</b>：气血、精神、内力、精力都不回，食物和水也不掉，饥饿也不会继续扣血。想回血回气，先离开聊天室。</li>' +
        '<li>身上挂着 <code>doing</code>（闭关、打通任督等）时，恢复和吃喝消耗同样暂停；饥饿判定不受这个影响。</li>' +
        '<li>食物与水的上限都是 <code>臂力×' + H.capStr + ' + ' + H.capBase + '</code>，臂力越高越能装。</li>' +
        '<li><b>水见底</b>：整个恢复流程直接返回，气血精神都不再回（' + (H.waterGate ? '源码里 <code>if (water &lt; 1) return</code>' : '') + '）。</li>' +
        '<li><b>食物见底</b>：内力与精力不再回，并且开始进入「饥饿」状态。</li>' +
        '<li>饥饿按「条件更新次数」计数，和恢复同一节奏（每轮约 9～11 秒）：第 ' + H.hungerWarn[0] + ' 次开始提示、第 ' + H.hungerWarn[1] + ' 次提示「快死了」；第 ' + H.hungerHurt + ' 次（大约两分钟）会扣 ' + H.hurtPer + ' 点气血和 ' + H.hurtPer + ' 点气血上限，然后把饥饿状态清掉。要是仍然没吃没喝，会从第 1 次重新计数——所以是隔一阵掉一次，不是每秒连续掉血。</li>' +
        '<li>没满 ' + H.kidAge + ' 岁的角色饿到第 ' + H.hungerHurt + ' 次会天降烤鸭和米酒，直接吃饱；充过值的账号（<code>zjvip/times</code>）也会有人送面包和牛奶。</li>' +
        '<li>饥饿计数到第 2 次起，游戏会自动翻你的背包，找出能吃能喝的东西自己吃（<code>eat</code> / <code>drink</code>），所以身上常备干粮是有用的。</li>' +
        '</ul>' +
        '<p class="muted">自己动手：<code>eat &lt;食物&gt;</code> 加食物，<code>drink &lt;容器&gt;</code> 每次加 30 点水。</p>') +
      (P.length ? section('丹药与药：吃下去到底回多少', '<p>全库有 <b>' + P.length + '</b> 件消耗品能从 <code>do_effect</code> 里读出明确的数值效果。表里只收「数字」或「按上限」的效果；按变量、复杂公式计算的和纯毒药没有硬写成数字，去物品页看原文，毒药另见<a href="#/poison">毒药页</a>。</p>' + csec +
        '<p class="muted">冷却来自源码里的 <code>last_eat</code> 判断；同一件东西没写冷却就表示源码没在 <code>do_effect</code> 里拦。效果是「一次服用」的量，多个效果会同时结算。价值、重量、来源和完整描述见物品页。</p>') : '') +
      section('实战上的三个结论', '<ol class="plainlist">' +
        '<li>挂机/打坐之前先把水和食物补满，否则挂一晚等于白挂。</li>' +
        '<li>出门打大架之前在背包里放几份干粮，饥饿状态是真实的掉血 debuff。</li>' +
        '<li>想回血快，堆根骨比堆内力上限更划算（内力上限只按 ÷' + H.qiNeili + ' 折算）。</li>' +
        '</ol>') +
      section('出处', '<p class="muted"><code>' + esc(H.files.damage) + '</code>（每轮恢复与食物/水消耗、上限 <code>max_food_capacity</code>）、<code>' + esc(H.files.hunger) + '</code>（饥饿状态、天降烤鸭、扣血）、<code>' + esc(H.files.char) + '</code>（食物或水归零时上饥饿状态；<code>next_beat</code> 安排下一轮恢复）、<code>' + esc(H.files.eat) + '</code> 与 <code>' + esc(H.files.drink) + '</code>（吃喝命令）、<code>' + esc(H.files.heal) + '</code>、<code>' + esc(H.files.recover) + '</code>、<code>' + esc(H.files.regenerate) + '</code>（运功疗伤、回气、回精）。</p>') +
      section('打通任督二脉以后', '<p>如果你已经打通了任督二脉（见 <a href="#/breakup">任督二脉</a>），这一页的几个动作都会变便宜：<code>exert heal</code> 每次回的气 <b>×3</b>，<code>exert recover</code> 和 <code>exert regenerate</code> 所需内力分别只要 <b>80%</b> 和 <b>70%</b>；<code>exert inspire</code>（疗神）更是只有打通之后才能用。</p>');
  }

  function trainPage() {
    const T = D.train;
    if (! T) return notFound();
    const n = (x) => Number(x).toLocaleString('en-US');
    const expList = [100000, 500000, 1000000, 2000000, 3000000, 6000000, 10000000, 20000000, 50000000];
    const expNote = '<div class="combo"><b>想弄清「为什么练了不涨」</b>：看 <a class="tag" href="#/exp">武功升级</a> <span class="muted">（每级要多少熟练度、等级³÷10 的经验门槛、死一次掉几级）</span></div>';
    const lvOf = (exp) => Math.floor(Math.pow(exp * T.limit.cubeDiv, 1 / 3));
    const limitRows = expList.map((e) => '<tr><td>' + n(e) + '</td><td>' + lvOf(e) + ' 级</td></tr>').join('');
    return '<h2>修炼</h2><div class="muted">武功不是打出来的，是练出来的。游戏里有三条涨功的路，各自花的东西不一样：<b>请教</b>花潜能、<b>读书</b>花精神、<b>打坐练气</b>花气血。三条路都受同一条技能等级上限管着（见文末）。</div>' +
      section('三条路各花什么', '<div class="tw"><table class="verify"><thead><tr><th>路子</th><th>命令</th><th>花什么</th><th>每下涨多少</th></tr></thead><tbody>' +
        '<tr><td>向人请教</td><td><code>learn|xue &lt;某人&gt; [about] &lt;技能&gt; &lt;次数&gt;</code></td><td>1 点潜能 + 精神</td><td>' + T.learn.upBase + ' + random(⌊(悟性 + 等级÷' + T.learn.intQuarter + ')÷2⌋)</td></tr>' +
        '<tr><td>读书自学</td><td><code>study|du &lt;书&gt; [次数]</code></td><td>精神（还要识字）</td><td>识字等级÷' + T.study.perLiterate + ' + 1</td></tr>' +
        '<tr><td>打坐练气</td><td><code>exercise|dazuo</code></td><td>气血</td><td>激发内功等级÷' + T.neili.levelDiv + ' + random(' + T.neili.randSpan + ') + 消耗的气血</td></tr>' +
        '</tbody></table></div>') +
      section('请教：潜能换等级', '<ul class="plainlist">' +
        '<li>每请教一次扣 <b>1 点潜能</b>（准确说是「潜能 − 已学点数」，见 <code>learned_points</code>），所以潜能没攒下来之前学不动。</li>' +
        '<li>每次涨 <code>' + T.learn.upBase + ' + random(⌊(悟性 + 当前等级÷' + T.learn.intQuarter + ')÷2⌋)</code> —— 悟性越高、等级越高，涨得越多。</li>' +
        '<li>精神消耗 <code>(' + T.learn.jingA + ' + 等级×' + T.learn.jingB + ') ÷ 悟性</code>' + (T.learn.firstDouble ? '，第一次学这门（等级还是 0）时翻倍' : '') + '；精神不够会自动 <code>exert regenerate</code>，再不够就停下。</li>' +
        '<li>教的等级不会超过师父；叛师过的人，师父会按 <code>叛师次数×' + T.learn.betrayer + '</code> 打折。</li>' +
        '<li>一次最多连着请教 800 句（<code>' + T.learn.maxTimes + '</code>）。</li>' +
        '</ul>') +
      section('读书：识字等级决定速度', '<ul class="plainlist">' +
        '<li>先得会识字（<code>literate</code>），文盲读不了书。</li>' +
        '<li>每读一行涨 <code>识字等级÷' + T.study.perLiterate + ' + 1</code>，所以识字越高，读书越快。</li>' +
        '<li>每行精神消耗 <code>max(' + T.study.minCost + ', (书的 jing_cost×20 + 难度 − 悟性) ÷ 20)</code>，悟性越高越省。</li>' +
        '<li>一本书有 <code>skill/exp_required</code>（经验不够读不懂）、<code>skill/min_skill</code>、<code>skill/max_skill</code>（太浅了不再涨），还有 <code>skill/need</code> 要求先会别的功夫。</li>' +
        '<li>一次最多读 ' + T.study.maxRounds + ' 行，命令里的次数最多 ' + n(T.study.argMax) + '。</li>' +
        '</ul>') +
      section('打坐练气：气血换内力', '<ul class="plainlist">' +
        '<li>坐下之前先看三件事：基本内功（<code>force</code>）至少 ' + T.neili.forceMin + ' 级；已经 <code>enable force &lt;内功&gt;</code>，而且这门内功也至少 ' + T.neili.enableMin + ' 级；当前精不低于上限的 ' + T.neili.jingPct + '%（不够会提示「精不够，无法控制内息的流动」）。</li>' +
        '<li>坐下不是立刻结算：每次心跳报一处穴道（百会 → 印堂 → 檀中 → 百会），第 ' + (T.neili.steps + 1) + ' 次心跳才收功。按 ' + (T.neili.beatMs / 1000) + ' 秒心跳算，一轮大约 ' + Math.round((T.neili.steps + 1) * T.neili.beatMs / 1000) + ' 秒，气血也在这时才扣。</li>' +
        '<li><code>exercise</code> 一次消耗 <code>当前内力上限÷' + T.neili.costDiv + '</code> 的气血，换来 <code>激发的那门内功等级÷' + T.neili.levelDiv + ' + random(' + T.neili.randSpan + ') + 消耗掉的气血</code> 的内力（这里的等级是激发出来的内功，不是基本内功）。</li>' +
        '<li>不带参数时按「内力上限÷' + T.neili.costDiv + '」定消耗，先压到不超过当前气血的一半，再保证不少于 ' + T.neili.autoMin + ' 点。</li>' +
        '<li>想涨<b>内力上限</b>，一轮练完时当前内力必须达到上限的 <b>' + T.neili.gateMul + ' 倍</b>；没到就只涨当前内力，不会加上限——这是「打坐半天上限不涨」最常见的原因。</li>' +
        '<li>到了 ' + T.neili.gateMul + ' 倍才开始判断：上限已到 <code>query_neili_limit()</code> 就提示瓶颈、当前内力压回上限；否则上限 <b>+1</b>，当前内力也清零回上限，攒不下来，得重新练。</li>' +
        '<li>中途 <code>halt</code> 停手会把当前内力压到最多 ' + T.neili.gateMul + '×上限（多出来的丢掉），也不会触发上限 +1，得把最后一轮练完；而且这一轮的气血还没扣，等于白坐一轮。</li>' +
        '<li>上限本身由内功决定：取你学过的内功类武功里最高的 <code>(force 等级÷' + T.neili.limitBaseDiv + ' + 这门内功等级) × ' + T.neili.limitUnit + ' + 这门的内力加成</code>' +
          (T.neili.breakup ? '；打通任督二脉再 +30%' : '') +
          (T.neili.mysteryMul ? '；<code>special_skill/mystery</code> 再 +根骨×' + T.neili.mysteryMul : '') +
          (T.neili.bonzeBonus ? '；少林、峨嵋、雪山寺、血刀门的僧人再 +' + T.neili.bonzeBonus : '') + '。</li>' +
        ((T.neili.linji || []).length ? '<li>临济十二庄有 ' + T.neili.linji.length + ' 个特例：' + T.neili.linji.map(([sk, mx, add]) => '练到 ' + sk + ' 级、且内力上限<b>正好</b> ' + mx + ' → 上限 +' + add).join('；') + '。注意是「正好」，先被别的加成顶过去就错过了。</li>' : '') +
        '<li>打坐和练气都会让别人有机会偷袭，别在人多的地方闭眼。</li>' +
        '</ul>') +
      section('技能最高能到几级：由实战经验决定', '<p>武功和毒术都受同一条限制：<b>等级³ ÷ ' + T.limit.cubeDiv + ' 不能超过实战经验</b>（<code>feature/skill.c</code> 的 <code>can_improve_skill</code>）。反过来说，经验决定你能到几级：</p>' +
        '<div class="tw"><table class="verify"><thead><tr><th>实战经验</th><th>技能最高</th></tr></thead><tbody>' + limitRows + '</tbody></table></div>' +
        '<p class="muted">知识类（读书、道学）和技术类（打造、炼丹）不受这条限制。</p>') +
      expNote +
      section('激发：学了不等于会用', '<p>学到的武功要 <code>enable &lt;种类&gt; &lt;武功&gt;</code> 才算「用上」：一种用途同时只能激发一门（内功、轻功、招架、各类兵器各一门），<code>enable</code> 不带参数看当前激发，<code>enable none</code> 收起来。</p>') +
      section('出处', '<p class="muted"><code>' + esc(T.files.learn) + '</code>（请教公式）、<code>' + esc(T.files.study) + '</code>（读书）、<code>' + esc(T.files.exercise) + '</code>（打坐练气与内力上限的 2 倍门槛）、<code>' + esc(T.files.user) + '</code>（<code>query_neili_limit</code> 的算法）、<code>' + esc(T.files.enable) + '</code>（激发）、<code>' + esc(T.files.skill) + '</code>（等级上限与认知加成）。</p>');
  }

  function suitPage() {
    const S = D.suit;
    if (! S) return notFound();
    const ATTR_CN = { strength: '臂力', intelligence: '悟性', constitution: '根骨', spirituality: '身法' };
    const list = (arr, fmt) => arr.length ? arr.map(fmt).join('、') : '<span class="muted">没有</span>';
    const effStr = (a) => list(a, (x) => (ATTR_CN[x.k] || x.k) + ' +' + x.v);
    const sklStr = (a) => list(a, (x) => x.k + ' +' + x.v);
    const overview = S.suits.map((x) => '<tr><td>' + esc(x.name) + '</td><td>' + x.lvl + '</td><td>' + x.count + ' 件</td><td>' + x.parts.length + ' 个部件</td><td>' + effStr(x.effLive) + '</td><td>' + effStr(x.effDead) + '</td></tr>').join('');
    const detail = S.suits.map((x) => section('部件：' + x.name + '（' + x.count + ' 件算一套）',
      '<div class="tw"><table class="verify"><thead><tr><th>部件</th><th>位置</th><th>防御</th></tr></thead><tbody>' +
      x.parts.map((p) => '<tr><td><a href="#/item/' + encodeURIComponent(p.file.replace(/\.c$/, '')) + '">' + esc(p.short || p.file) + '</a></td><td>' + esc(p.slot) + '</td><td>' + (p.arm || '—') + '</td></tr>').join('') +
      '</tbody></table></div>' +
      '<p class="muted">源码里这一套写的件数是 ' + (x.counts || []).join('／') + '，部件文件 ' + x.parts.length + ' 个。' +
      (x.counts && x.counts.length > 1 ? '<b>件数自相矛盾</b>：不同部件写的件数不一样，穿几件都对不上「一套」。' : (x.parts.length > x.count ? '穿着其中任意 ' + x.count + ' 件就算整套，多出来的那一个部件是备选。' : (x.count > x.parts.length ? '<b>件数比实际部件还多</b>，永远凑不齐。' : ''))) +
      '</p>' +
      (x.effDead.length || x.skillDead.length ? '<p class="muted">还写了这些，但<b>游戏里没有任何代码读它们</b>：' + [x.effDead.length ? effStr(x.effDead) : '', x.skillDead.length ? sklStr(x.skillDead) : ''].filter(Boolean).join('；') + '。</p>' : '')
    )).join('');
    return '<h2>套装</h2><div class="muted">穿上同一套的若干部件会有额外加成，但源码里的算法和注释写的不是一回事：<b>件数</b>决定你拿到效果表里的前几项，而不是「每 N 件加一档」。</div>' +
      section('怎么算', '<ol class="plainlist">' +
        '<li>只看 <b>13 个装备位</b>：护甲、衣服、靴子、头盔、面罩、护腕、项链、手套、盾、腰带、裤子、戒指、兵器（含副手）。背包里的不算。</li>' +
        '<li>穿满<b>这套写的件数</b>（<code>suit_count</code>）→ 效果表<b>全部</b>生效。</li>' +
        '<li>没穿满时，按穿了几件取效果表<b>前面几项</b>：' + S.tiers.map((t, i) => t + ' 件 → 前 ' + (i + 1) + ' 项').join('、') + '。顺序就是源码里写的顺序。</li>' +
        '<li>写的件数 <b>≤ 2</b> 的套装，源码直接跳过，永远没有效果。</li>' +
        '</ol>') +
      section('四套一览', '<div class="tw"><table class="verify"><thead><tr><th>套装</th><th>等级</th><th>成套件数</th><th>部件</th><th>真会生效的</th><th>写了但没人读</th></tr></thead><tbody>' + overview + '</tbody></table></div>') +
      section('源码真正读的属性', '<p>套装效果不是随便什么键都认，只有这九个会被读到：</p><ul class="plainlist">' +
        '<li><code>suit_eff/strength</code>、<code>/intelligence</code>、<code>/constitution</code>、<code>/spirituality</code> → 分别加臂力、悟性、根骨、身法。</li>' +
        '<li><code>suit_skill/unarmed</code>、<code>/cuff</code>、<code>/finger</code>、<code>/strike</code>、<code>/hand</code> → 每 30 点折 1 点空手伤害加成。</li>' +
        '</ul><p class="muted">写成 <code>dex</code>、<code>str</code>、<code>taiji-jian</code>、<code>dodge</code> 这些名字的，进到 <code>set_temp("suit_eff")</code> 之后没有人查询，等于没写。</p>') +
      section('照着源码看，四套各有什么问题', '<ul class="plainlist">' +
        '<li><b>真武除邪</b>：件数写 6，部件文件 7 个 —— 穿任意 6 件就是「整套」，第 7 件是备选。但它写的四个属性键是 <code>dex/con/int/str</code>，都不是游戏读的名字，所以属性加成实际为零；技能那三项（太极剑、太极拳、道学心法）也不在读取名单里。</li>' +
        '<li><b>新丁套装</b>：部件分别写 4 件和 6 件（<code>new/</code> 与 <code>new1/</code> 两批各 5–6 件），穿几件都对不上「一套」，只能走阶梯拿前几项。</li>' +
        '<li><b>灵猿套装</b>：4 件写 4 件，效果表四个键正好是 <code>strength/intelligence/spirituality/constitution</code> —— 这是四套里<b>唯一</b>穿满能真拿到的加成（臂力 +1、悟性 +1、根骨 +2、身法 +3）。</li>' +
        '<li><b>凤舞套装</b>：只有一个盾、件数写 1，被「≤ 2 件跳过」挡掉，永远不会有效果；而且全库没有任何地方发放这个盾。</li>' +
        '</ul>') +
      detail +
      section('出处', '<p class="muted"><code>' + esc(S.files.feature) + '</code>（套装判定与阶梯：3/5/7/9/10/12/13 件取前 1–7 项、≤2 件跳过）、<code>/feature/equip.c</code>（把效果写进 <code>set_temp("suit_eff")</code> 与 <code>suit_skill</code>）、<code>/feature/attribute.c</code>（真正读的九个键）、<code>/clone/suit/**</code>（四套部件与件数）、<code>/d/city/npc/angelus.c</code>（神秘商人卖真武七件）。</p>');
  }

  function dailyPage() {
    const D0 = D.daily;
    if (! D0) return notFound();
    const T = D0.temple, S = D0.streak, O = D0.online;
    const rate = O.perSec || 1, beatS = (O.beatMs || 2000) / 1000;
    const mins = Math.round(O.gate / rate / 60), capH = Math.round(O.cap / rate / 3600);
    const giftRow = (D0.holiday || []).map((h) => '<tr><td>' + esc(h.name.replace(/\d+$/, '')) + '</td><td>' + h.month + ' 月 ' + (h.daymin === h.daymax ? h.daymin : h.daymin + '–' + h.daymax) + ' 日</td></tr>').join('');
    return '<h2>每日与在线奖励</h2><div class="muted">这里的三样东西都是「一天一次」或「攒着领」，不用抢：武庙签到、连续签到、在线时长换经验。前两样是两套不同的代码，可以分别拿。</div>' +
      '<div class="chips"><a class="tag" href="#/today">按时间看：今天能做什么</a> <a class="tag" href="#/roadmap">按经验看：成长路线</a></div>' +
      section('武庙签到（固定那一份）', '<p>去 ' + '<a href="#/room/' + encodeURIComponent(T.room) + '">武庙</a>' + goBtn(T.room) + ' 点「每日签到」或直接打 <code>day_sign</code>。一天只能签一次（按「时」判断，同一天再签会提示已签过）。</p>' +
        '<table class="verify"><thead><tr><th>拿到什么</th><th>数量</th></tr></thead><tbody>' +
        '<tr><td>实战经验</td><td>' + f2(T.exp) + '</td></tr>' +
        '<tr><td>潜能</td><td>' + f2(T.exp) + '</td></tr>' +
        '<tr><td>丹药</td><td><a href="#/item/' + encodeURIComponent(T.item) + '">冲脉丹</a> 一颗</td></tr>' +
        '<tr><td>附带</td><td>顺手检查一次节日礼包（见下）</td></tr>' +
        '</tbody></table>') +
      section('连续签到（攒天数的那一份）', '<p>打 <code>daysign</code>（或者 <code>getreward -daysign</code>）。它记的是「连着签了几天」：</p>' +
        '<table class="verify"><thead><tr><th>项目</th><th>规则</th></tr></thead><tbody>' +
        '<tr><td>奖励</td><td>经验与潜能各 <code>random(' + f2(S.roll) + ') + ' + f2(S.base) + ' + 连续天数 × ' + f2(S.perDay) + '</code></td></tr>' +
        '<tr><td>一轮多长</td><td>' + S.maxDays + ' 天封顶，一轮签满就重新算</td></tr>' +
        '<tr><td>断签</td><td>昨天没签，连续天数直接归零（「连续记录从今天开始」）</td></tr>' +
        '<tr><td>额外掉落</td><td>天书、葡萄各 <code>(' + S.giftBase + ' + 连续天数 × ' + S.giftBase + ')%</code>：第 1 天 ' + (S.giftBase * 2) + '%，签到第 ' + S.maxDays + ' 天 ' + (S.giftBase + S.maxDays * S.giftBase) + '%</td></tr>' +
        '</tbody></table>') +
      section('在线时长换经验', '<p>在线时间按心跳记：每 ' + beatS + ' 秒 +' + O.per + ' 点（约每秒 ' + rate + ' 点），不是每秒都加。攒到 ' + f2(O.gate) + ' 点就能打 <code>getreward -online</code> 领：</p>' +
        '<table class="verify"><thead><tr><th>项目</th><th>数值</th></tr></thead><tbody>' +
        '<tr><td>门槛</td><td>' + f2(O.gate) + ' 点，约 ' + mins + ' 分钟</td></tr>' +
        '<tr><td>上限</td><td>' + f2(O.cap) + ' 点，约 ' + capH + ' 小时（超了按上限算）</td></tr>' +
        '<tr><td>给多少</td><td>经验 = 点数，潜能 = 点数 ÷ 2，铜钱 = 点数（进钱庄存款）</td></tr>' +
        '<tr><td>领完</td><td>在线时间清零，重新攒</td></tr>' +
        '</tbody></table>' +
        '<p class="muted">举例：攒满上限 ' + f2(O.cap) + ' 点，一次能拿 ' + f2(O.cap) + ' 经验、' + f2(Math.round(O.cap / 2)) + ' 潜能、' + f2(O.cap) + ' 文钱。</p>') +
      section('节日礼包', '<p>节日当天（表里那几天）签到或上线时，<code>GIFT_D</code> 会随机给一件节日道具，同一节日每天限一次。</p>' +
        '<table class="verify"><thead><tr><th>节日</th><th>日期</th></tr></thead><tbody>' + giftRow + '</tbody></table>') +
      section('出处', '<p class="muted"><code>' + esc(D0.files.temple) + '</code>（武庙签到 ' + f2(T.exp) + ' 经验、冲脉丹）、<code>' + esc(D0.files.cmd) + '</code>（连续签到 ' + S.maxDays + ' 天、每天 +' + f2(S.perDay) + '）、<code>' + esc(D0.files.online) + '</code>（在线奖励门槛与上限）、<code>/inherit/char/char.c</code>（心跳里 <code>add("online_time",' + O.per + ')</code>）、<code>' + esc(D0.files.config) + '</code>（heartbeat interval ' + (O.beatMs || 2000) + ' ms）、<code>' + esc(D0.files.gift) + '</code>（节日礼包表）。</p>');
  }

  function levelPage() {
    const L = D.level;
    if (! L) return notFound();
    const f = (n) => Number(n).toLocaleString('en-US');
    const rows = L.bands.map((b) => {
      const range = b.to == null ? b.from + ' 级以后' : (b.from === b.to ? b.from + ' 级' : b.from + '–' + b.to + ' 级');
      const eq = '等级 × ' + f(b.mul) + ' + ' + f(b.add);
      const ex = b.to == null ? f(b.needFrom) + '（' + b.from + ' 级）' : (b.from === b.to ? f(b.needFrom) : f(b.needFrom) + '（' + b.from + ' 级）→ ' + f(b.needTo) + '（' + b.to + ' 级）');
      return '<tr><td>' + range + '</td><td><code>' + eq + '</code></td><td>' + ex + '</td></tr>';
    }).join('');
    return '<h2>等级与经验</h2><div class="muted">等级<b>不会自己涨</b>。实战经验攒够当前等级的门槛以后，要你自己打一次 <code>uplv -l</code>。<b>升级不扣实战经验</b>——源码里那个「清零」分支其实走不到：内层判断和外层用的是同一个条件（等级还没加），所以同一批经验可以连着升好几级。</div>' +
      section('每一级要多少实战经验', '<table class="verify"><thead><tr><th>等级</th><th>门槛公式</th><th>这一级要的经验</th></tr></thead><tbody>' + rows + '</tbody></table>' +
        '<p class="muted">规律很硬：前五级只要一千出头，第 5 级一下跳到两万；第 59 级跳到一百多万；第 109 级直接要五亿。等级越高，「同一段时间能升几级」掉得越快。</p>') +
      section('升一级给什么', '<table class="verify"><thead><tr><th>项目</th><th>数值</th></tr></thead><tbody>' +
        '<tr><td>内力上限</td><td>+' + L.perLevel.neili + '</td></tr>' +
        '<tr><td>精神上限</td><td>+' + L.perLevel.jingli + '</td></tr>' +
        '<tr><td>技能点</td><td>每 ' + L.skillPointEvery + ' 级 +1</td></tr>' +
        '<tr><td>天赋点</td><td>每 ' + L.tianfuPointEvery + ' 级 +1</td></tr>' +
        '<tr><td>实战经验</td><td><b>不扣</b>。源码里确实有一句 <code>set("combat_exp", 0)</code>，但它所在的 <code>else</code> 分支和外层判断条件完全相同，永远走不到；攒着的经验会留着，可以接着升下一级</td></tr>' +
        '</tbody></table>') +
      section('技能点怎么花', '<p><code>uplv -s</code>：随机挑一门你<b>已经激发（装备着）</b>的特殊武功，升它一级。限制是「等级³ ÷ 10 < 你现在攒的实战经验」——升级本身不扣经验，所以能不能洗点只看你手里有多少。</p>' +
        '<p class="muted">一门都没激发时会提示「技能点只能提升装备着的特殊武功」。想升哪门就先 <code>enable</code> 那门，再洗点——具体升到哪门是随机的。</p>') +
      section('天赋点怎么花', '<p><code>uplv -t</code>：一次花一点，随机加一点先天属性，四种各占四分之一（<code>random(' + f(L.tianfuRoll) + ')</code> 落在 0–100 臂力、101–200 悟性、201–300 根骨、301 以后身法）。</p>') +
      section('为什么源码里写了「清零」却没清', '<p><code>improve_level()</code> 的结构是：外层先判 <code>exp_num &gt;= level_max_exp(me)</code>，加完内力/精神上限后，内层又判一次一模一样的条件。两次判断之间等级还没加，<code>level_max_exp()</code> 读的还是同一个等级，所以内层永远为真，后面那个 <code>else { me->set("combat_exp", 0); me->add("level", 1); }</code> 是死代码。</p>' +
        '<p>实测（本地 wasm，测试号先 <code>wizlian exp 2000</code>）：0 级时 <code>2000/1000(up)</code>，打一次 <code>uplv -l</code> 到 1 级还是 <code>2000/1010(up)</code>，再打一次到 2 级仍是 <code>2000/1020(up)</code>。经验一直是 2000，连着升了两级。</p>' +
        '<p class="muted">所以「升一级重新攒」是旧说法；真实规则是「攒够门槛就能升，经验留着继续冲下一级」。</p>') +
      section('树屋与神秘商人', '<p><a href="#/room/' + encodeURIComponent('/d/city/level_up') + '">树屋</a> 就在扬州广场的大榕树上，里面是神秘商人——他回收多余的套装和书籍换「兑换点」，也卖武当真武套装与几种丹药。树上的 <code>level_up</code> 菜单点下去其实没有反应：源码里只注册了这个动作，函数本身没写，所以升级还是直接用 <code>uplv -l</code>。</p>') +
      section('出处', '<p class="muted"><code>' + esc(L.files.level) + '</code>（门槛公式、每级 +' + L.perLevel.neili + ' 内力 +' + L.perLevel.jingli + ' 精神、技能点/天赋点）、<code>' + esc(L.files.cmd) + '</code>（<code>uplv -l/-s/-t</code>）、<code>' + esc(L.files.room) + '</code> 与 <code>' + esc(L.files.npc) + '</code>（树屋与神秘商人）。</p>');
  }

  function titlePage() {
    const W = D.titleCfg;
    if (! W) return notFound();
    const gold = Math.round(W.fee / 10000);
    const colors = (W.colors || []).filter((c) => c.key !== 'NOR').map((c) => '<tr><td><code>$' + c.key + '$</code></td><td>' + esc(c.cn) + '</td></tr>').join('');
    return '<h2>称号与外号</h2><div class="muted">名字前后能出现的字一共三样：系统按你的正气和等级给的名号（见<a href="#/rank">名号</a>）、自己花钱设的<b>江湖称号</b>、以及几乎不用花钱的<b>绰号</b>。它们显示的地方不一样。</div>' +
      section('显示成什么样', '<p>别人 <code>look</code> 你时，你会被念成 <code>【剑客】「小李飞刀」李青云(lqc)</code>——最前面是称号，引号里是绰号，最后是名字和 id。</p>' +
        '<p><code>who</code> 列表里只显示<b>称号 + 名字 + id</b>，不显示绰号。两样都没设，就只剩名字和 id。</p>') +
      section('江湖称号：花钱自己设', '<table class="verify"><thead><tr><th>项目</th><th>数值</th></tr></thead><tbody>' +
        '<tr><td>手续费</td><td>' + gold + ' 两黄金（' + Number(W.fee).toLocaleString('en-US') + ' 文，直接从<b>钱庄存款</b>扣）</td></tr>' +
        '<tr><td>确认</td><td>第一次只提示要收钱，<b>再打一次同样的命令</b>才真的扣</td></tr>' +
        '<tr><td>能写多长</td><td>' + W.titleMax + ' 个可见字（颜色代码也算在 100 字节里）</td></tr>' +
        '<tr><td>改一次能管多久</td><td>交一次钱，之后 ' + W.freeMinutes + ' 分钟内随便改不再收费</td></tr>' +
        '<tr><td>命令</td><td><code>title &lt;称号&gt;</code>；不打参数就显示现在的称号</td></tr>' +
        '</tbody></table><p class="muted">称号可以用颜色代码（见下表）。存款不够时提示「你钱庄的存款不够」。</p>') +
      section('绰号：免费，但要短', '<table class="verify"><thead><tr><th>项目</th><th>数值</th></tr></thead><tbody>' +
        '<tr><td>能写多长</td><td>' + W.nickMax + ' 个可见字（颜色代码不算长度，但整串最多 80 字节）</td></tr>' +
        '<tr><td>费用</td><td>不要钱</td></tr>' +
        '<tr><td>命令</td><td><code>nick &lt;绰号&gt;</code>；<code>nick none</code> 取消</td></tr>' +
        '</tbody></table>') +
      section('能用的颜色代码', '<table class="verify cols2"><thead><tr><th>代码</th><th>颜色</th></tr></thead><tbody>' + colors + '</tbody></table>' +
        '<p class="muted">写在称号或绰号里就会被换成对应颜色；<code>$NOR$</code> 恢复默认。系统会在结尾自动补一个恢复色。</p>') +
      section('巫师那边', '<p class="muted">有权限的人还能用 <code>title -c 称号 [数量]</code> 新建、<code>-d</code> 删除、<code>-g</code> 授予、<code>-r</code> 替换、<code>-s</code> 直接设、<code>-l</code> 列出所有称号。普通玩家只能设自己的那一个。</p>') +
      section('出处', '<p class="muted"><code>' + esc(W.files.title) + '</code>（' + gold + ' 两黄金、' + W.freeMinutes + ' 分钟、' + W.titleMax + ' 字上限与巫师命令）、<code>' + esc(W.files.nick) + '</code>（绰号长度与颜色表）、<code>/inherit/char/char.c</code>（称号「绰号」名字的拼接顺序）、<code>/cmds/usr/who.c</code>（列表里只放称号）。</p>');
  }

  function marryPage() {
    const W = D.marry;
    if (! W) return notFound();
    const wit = (W.witnesses || []).map((x) => '<tr><td>' + esc(x.name) + '</td><td>' +
      (x.rooms.length ? x.rooms.map((r) => {
        const p = r.path.replace(/\.c$/, '');
        return '<a href="#/room/' + encodeURIComponent(p) + '">' + esc(r.short || p) + '</a>　' + goBtn(p);
      }).join('<br>') : '<span class="muted">源码里没有房间摆他</span>') + '</td></tr>').join('');
    return '<h2>婚配</h2><div class="muted">结婚是两个玩家之间的事，可以请证婚人主持，也可以两个人私下定。成亲以后有几门功夫只有结了婚才练得了，反过来，想出家当和尚就得先没有家室。</div>' +
      section('怎么结', '<ol class="plainlist">' +
        '<li>两个人站在同一间屋，一个人打 <code>engage &lt;对方的 id&gt;</code>。</li>' +
        '<li>屋里如果有<b>证婚人</b>，由证婚人主持；没有的话第一次只是确认「你想私定终身嘛？」，<b>再打一次同样的命令</b>才算正式求婚。</li>' +
        '<li>对方屏幕上出现「答应(right)还是不答应(refuse)」，打 <code>right</code> 就成亲，打 <code>refuse</code> 就作罢。</li>' +
        '<li>成亲后双方存档里记下 <code>couple/id</code> 与 <code>couple/name</code>，全服会看到一条传闻；<code>score</code> 里会写「你的伴侣是…」。</li>' +
        '</ol>') +
      section('要满足的条件', '<table class="verify"><thead><tr><th>条件</th><th>不满足时</th></tr></thead><tbody>' +
        '<tr><td>双方都满 ' + W.minAge + ' 岁</td><td>「我要快快长大，早早结婚！」</td></tr>' +
        '<tr><td>一男一女</td><td>「你想和…结婚生理上似乎不太合适吧？」</td></tr>' +
        '<tr><td>双方都没有配偶</td><td>「重婚者将被打入地狱！」／「你怎么也得等人家离婚了再说吧？」</td></tr>' +
        '<tr><td>离婚满 ' + W.remarryDays + ' 天</td><td>「也太喜新厌旧了吧！」</td></tr>' +
        '<tr><td>不是' + (W.bonzeFams || []).join('／') + '的出家弟子</td><td>「想结婚？还是先还俗吧！」</td></tr>' +
        '<tr><td>对方是活着的玩家、能说话</td><td>NPC 只会「面露难色，看来是作不了主」</td></tr>' +
        '<tr><td>两个人都不在忙乱或战斗中</td><td>命令直接被挡回</td></tr>' +
        '</tbody></table>' +
        (W.needWitness ? '<p class="muted">证婚人不是必须的，但请了证婚人就不用打第二遍确认，也不用发那条「私定终身」的传闻。</p>' : '')) +
      section('证婚人在哪', '<table class="verify"><thead><tr><th>证婚人</th><th>地点</th></tr></thead><tbody>' + wit + '</tbody></table>') +
      ((W.rings || []).length ? section('婚礼赠礼', '<p class="muted">有证婚人主持的婚礼上，证婚人会按模板为两人各写一枚带名字的戒指：' +
        W.rings.map((r) => D.items[r] ? itemLink(r) : esc(r)).join('、') + '。它只属于这对新人，不是通用商店货。</p>') : '') +
      section('结了婚才有的东西', '<ul class="plainlist">' +
        '<li><b>会心一击</b>（<code>spattack</code>）：伴侣在同一间屋、或者离得很远，都能借到对方的力量；伴侣不在世、是鬼魂、不在线就不能用。不能拿它打自己的伴侣。</li>' +
        '<li><b>黯然销魂掌</b>：只收男性，<b>必须已经成亲</b>，而且只能有一段婚姻（结过两次就「感情早已不纯」练不了）；要空手、最大内力 2000、臂力 45。</li>' +
        '<li><b>玉箫剑法</b>：桃花岛黄药师见你已经成家，会说「看你也是性情中人」，然后传你。</li>' +
        '<li><b>出家会卡住</b>：少林、雪山寺收出家弟子时，有家室的人会被一句「你尘缘未了，谈何出家？」挡回来。</li>' +
        '<li>丐帮洪七公见到还没成家的人，会问「如今有婆家了没有，可要我介绍？」</li>' +
        '</ul>') +
      section('怎么离', '<p>打 <code>divorce &lt;对方的 id&gt;</code>。身边有证婚人就由证婚人办；没有的话第一次只是问你确不确定，<b>再打一次同样的命令</b>才算数。离婚会发一条全服公告，并且记下时间——<b>' + W.remarryDays + ' 天内两个人都不能再婚</b>。</p>') +
      section('出处', '<p class="muted"><code>' + esc(W.files.engage) + '</code>（' + W.minAge + ' 岁、异性、重婚、' + W.remarryDays + ' 天、出家弟子与证婚人）、<code>' + esc(W.files.divorce) + '</code>（协议离婚与冷却）、<code>/cmds/skill/spattack.c</code>（会心一击）、<code>/kungfu/skill/sad-strike.c</code>（黯然销魂掌门槛）、<code>/kungfu/class/taohua/huang.c</code>、<code>/kungfu/class/shaolin/qing-fa.c</code>、<code>/kungfu/class/xueshan/lazhang.c</code>。</p>');
  }

  function swearPage() {
    const W = D.swear;
    if (!W) return notFound();
    return '<h2>结义</h2><div class="muted">结拜兄弟是玩家之间的私人约定，靠两个命令完成：一个人提议，另一个人答应。称呼、上限、散伙的代价都写在源码里。<br>这和帮会那套「<code>team swear</code>」不是一回事：那个是把队伍结成同盟，不产生兄弟关系。</div>' +
      section('怎么结', '<ol class="plainlist">' +
        '<li>两个人<b>站在同一个房间</b>，由一个人输入 <code>swear with &lt;对方的 id&gt;</code>。</li>' +
        '<li>对方屏幕上会出现「' + '答应(right)还是不答应(refuse)' + '」，打 <code>right</code> 就算结拜，打 <code>refuse</code> 就作罢。</li>' +
        '<li>成功时两个人一起磕头发誓，全服会看到一条传闻；之后用 <code>brothers</code> 就能看到自己所有结义兄弟。</li>' +
        '</ol><p class="muted">提议之后可以打 <code>swear cancel</code> 收回；对方还没答应之前不能再提第二次。</p>') +
      section('要满足的条件', '<table class="verify"><thead><tr><th>条件</th><th>不满足时</th></tr></thead><tbody>' +
        '<tr><td>双方都满 ' + W.minAge + ' 岁</td><td>「小毛孩子捣什么乱？一边玩去！」</td></tr>' +
        '<tr><td>对方是活着的玩家（NPC 不行）</td><td>NPC 只会「面露难色，看来是不感兴趣」</td></tr>' +
        '<tr><td>两个人的<b>出生家族不同</b></td><td>「你和人家是同族弟子，结拜个什么？」</td></tr>' +
        '<tr><td>最多 ' + W.maxBrothers + ' 个兄弟</td><td>「你结义的兄弟也太多了」</td></tr>' +
        '<tr><td>两个人都醒着、不在忙乱或战斗中</td><td>命令直接被挡回</td></tr>' +
        '</tbody></table>') +
      section('结拜之后怎么称呼', '<p>看对方时会按<b>性别和江湖年龄</b>叫：比你大的女性是义姐、比你大的男性是义兄，比你小的是义弟／义妹，自己看自己是「你的结义兄弟」。</p>') +
      section('实际影响（就这几条）', '<ul class="plainlist">' +
        '<li>对方善恶和你差得极远时，普通人会「突然转过头来瞪你一眼」，<b>结义兄弟不会</b>。</li>' +
        '<li>杀了自己的结拜兄弟，<b>威望直接掉一成</b>（<code>weiwang -10%</code>）。</li>' +
        '<li>结拜、散伙都会发一条全服传闻。</li>' +
        '<li>除此之外没有属性加成。源码里本来有一段「只有师徒/夫妻/结拜/同盟才能看别人技能」的限制，但那几行是<b>注释掉的</b>，所以别指望靠结义多学东西。</li>' +
        '</ul>') +
      section('怎么散', '<p>打 <code>brothers out &lt;对方的 id&gt;</code>，第一次只是问你确不确定，<b>再打一次同样的命令</b>才真的割袍断义。散了之后双方存档里的这条关系都会清掉，同样会发一条传闻。</p>') +
      section('出处', '<p class="muted"><code>' + esc(W.files.swear) + '</code>（提议、答应、' + W.minAge + ' 岁与同族限制、上限、称号与传闻）、<code>' + esc(W.files.brothers) + '</code>（查看、两次确认散伙）。</p>');
  }

  function salePage() {
    const S = D.sale;
    if (!S) return notFound();
    const gold = (n) => n.toLocaleString('en-US');
    const rows = S.cmds.map((c) => '<tr><td><b>' + esc(c.label) + '</b></td><td><code>' + esc(c.usage) + '</code></td><td>' + esc(c.note) + '</td></tr>').join('');
    const ex = 100;
    return '<h2>黑市寄售</h2><div class="muted">黑市在 ' + roomLink(S.room) + ' ' + goBtn(S.room, '去') + '，从广场往西北走进去。玩家之间转手东西主要靠这里，价格由卖家自己标。</div>' +
      '<div class="card"><div class="cardt">一句话说清</div><p>寄售先交 <b>1 两黄金</b>托管费；卖掉之后市场抽 <b>一成</b>；标价只能 ' + S.minValue + '–' + gold(S.maxValue) + '；一个人最多同时挂 <b>' + S.maxObs + ' 件</b>；挂满 ' + S.expireHours + ' 小时没人买，东西退回卖家背包。</p></div>' +
      section('五条命令', '<table class="verify"><thead><tr><th>做什么</th><th>命令</th><th>说明</th></tr></thead><tbody>' + rows + '</tbody></table>' +
        '<p class="muted">寄售时会让你选<b>金币</b>还是<b>元宝</b>标价，之后不能改；看货按「全部 / 武器 / 防具 / 杂货」分页，每页 ' + S.perPage + ' 件，也可以按名字搜（<code>jylist 名称 剑 1</code>）或只看自己挂的（<code>jylist mine 1</code>）。</p>') +
      section('钱怎么走', '<table class="verify"><thead><tr><th>标价方式</th><th>买家付</th><th>卖家得</th></tr></thead><tbody>' +
        '<tr><td>金币</td><td>' + ex + ' 两黄金（现金 + 银票，' + gold(ex * 10000) + ' 文）</td><td>' + gold(ex * 100 * (100 - S.tax)) + ' 文存款（' + (100 - S.tax) + ' 两黄金的量）</td></tr>' +
        '<tr><td>元宝</td><td>' + ex + ' 元宝</td><td>' + Math.floor(ex * (100 - S.tax) / 100) + ' 元宝</td></tr></tbody></table>' +
        '<p class="muted">上面拿标价 ' + ex + ' 举例：抽成就是那 ' + S.tax + '%，卖家收到的是<b>存款（balance）</b>，不是现金，取钱要去钱庄。元宝标价按整数除，零头会被抹掉。</p>') +
      section('挂上去之后会发生什么', '<ul class="plainlist">' +
        '<li>东西马上从你背包里消失，换成一条寄售记录；想拿回来用 <code>quhui &lt;编号&gt;</code>。</li>' +
        '<li>后台每 ' + S.heart + ' 秒扫一遍，超过 ' + S.expireHours + ' 小时没人买的，东西<b>退回卖家背包</b>——但只在卖家在线时退，卖家不在线就一直挂着。</li>' +
        '<li>超过 ' + S.expireHours + ' 小时的货在列表里已经<b>看不见</b>了，所以「列表里没有」不等于「东西没了」，先看看自己的寄售记录。</li>' +
        '<li>别人买走时，东西直接进买家背包，钱进卖家存款，中间没有确认环节。</li>' +
        '</ul>') +
      section('什么挂不上去', '<ul class="plainlist">' + S.blocked.map((b) => '<li>' + esc(b) + '</li>').join('') +
        '<li>托管费不够 1 两黄金、或者标价小于 ' + S.minValue + '、大于 ' + S.maxValue + ' 的时候也会被拒。</li></ul>') +
      section('出处', '<p class="muted"><code>adm/daemons/saled.c</code>（托管费、' + S.tax + '% 抽成、' + S.expireHours + ' 小时返还、' + S.maxObs + ' 件上限、金额与元宝两条结算分支）、<code>d/city/heishi.c</code>（黑市房间与五个 <code>add_action</code>）。页面只按源码写规则，不报价、不推荐买什么。</p>');
  }

  function topsPage() {
    const T = D.tops;
    if (!T) return notFound();
    const ADMIN = new Set(T.adminOnly || []);
    const LINK = { gold: ['trade', '买卖与货币'], shimen: ['auto', '挂机'], PKS: ['penalty', '通缉悬赏'] };
    const rows = T.boards.map((b) => {
      const extra = LINK[b.field] ? link(LINK[b.field][0], b.field, LINK[b.field][1]) : '';
      return '<tr><td><b>' + esc(b.label) + '</b></td><td>' + esc(b.fieldName || b.field) + '</td><td class="n">' + (b.min ? '要大于 ' + b.min.toLocaleString('en-US') : '') + '</td>' +
        '<td><code>tops ' + esc(b.type) + '</code>' + (ADMIN.has(b.type) ? ' <span class="muted">（只有巫师能看）</span>' : '') + '</td><td>' + extra + '</td></tr>';
    }).join('');
    return '<h2>排行榜（tops）</h2><div class="muted">榜由当前游戏的 TOP_D 按已采集的角色数据排序；百科不存真实名次，只写清楚每个榜按什么排、门槛多少、什么时候更新。浏览器单机版不是跨玩家的公共服务器榜。</div>' +
      '<div class="card"><div class="cardt">游戏里怎么看</div><p>输入 <code>tops</code> 会弹出榜单菜单（普通玩家五项，巫师多一个充值榜）；想看某一榜的第二页用 <code>tops 修为 2</code>。每页 10 名。</p></div>' +
      section('六个榜', '<table class="verify"><thead><tr><th>榜</th><th>按什么排</th><th>上榜门槛</th><th>命令</th><th>相关</th></tr></thead><tbody>' + rows + '</tbody></table>' +
        '<p class="muted">修为榜的门槛最高，经验不到 10 万根本不会进榜；其它五个榜只要求那个数字大于 10。财富榜数的是<b>随身带着的钱</b>（零钱、银子、金子都按文折算后加总），存在钱庄或银票里的不算。</p>') +
      section('数据从哪来、什么时候变', '<ul class="plainlist">' +
        '<li><code>tops</code> 读取 <code>TOP_D</code> 的<b>内存记录</b>并排序，不是每次从存盘文件读取；<b>更新榜单数据和写盘是两回事</b>。</li>' +
        '<li>登录时采集角色数值；角色活着时，心跳检测到距上次自动存盘<b>超过 60 秒</b>，也会再次采集到榜单内存。完成师门任务时，另有直接增加榜单师门计数的调用。</li>' +
        '<li>离线角色显示的是 <code>TOP_D</code> <b>最后收到的数值</b>，不是保证停在最后登录那一刻，也不表示离线期间仍在实时更新。</li>' +
        '<li>榜单守护对象启动时，清理' + (T.cleanDays ? '超过 ' + T.cleanDays + ' 天没有更新的' : '过期的') + '记录；再登录会重新采集。</li>' +
        '<li>' + (T.weekly ? '周一 00:00 的心跳会把所有人的榜单师门次数清零，所以师门榜按本周计数排序' : '师门计数按守护对象里的记录排序') + '。</li>' +
        '<li>自动写盘的条件取的是<b>分钟数</b>：<code>s / 10 == 0</code> 使用整数除法，所以是每小时 <b>00–09 分</b>的心跳调用 <code>save()</code>，并非每 10 秒定时写盘。守护对象移除或 <code>mud_shutdown()</code> 时也会写到 <code>' + esc(T.files.data) + '</code>。</li>' +
        '<li>以上说明的是游戏守护对象的采集与写盘调用，不等于浏览器存档已同步完成，也不能保证直接关标签页就一定保留最新榜单。</li>' +
        '</ul>') +
      section('两个要留意的地方', '<ul class="plainlist">' +
        '<li><b>充值榜只有巫师能看</b>，普通玩家输 <code>tops</code> 的菜单里没有这一项，翻页时给的是「你无权查看」。</li>' +
        (T.oddity ? '<li><b>师门榜有一个历史遗留</b>：源码里对 id 为 <code>player</code> 的那一条单独除以 7（<code>sort_shimen</code> 里的特例），其它角色按原数排。</li>' : '') +
        '</ul>') +
      section('出处', '<p class="muted"><code>' + esc(T.files.cmd) + '</code>（菜单、翻页、各榜排序与门槛）、<code>' + esc(T.files.daemon) + '</code>（内存字段、周一清零、启动清理与写盘条件）、<code>adm/daemons/logind.c</code>（登录采集）、<code>inherit/char/char.c</code>（角色自动存盘后的采集）、<code>adm/daemons/questd.c</code>（师门计数更新）。页面不展示线上真实榜单，也不做「谁最强」的判断。</p>');
  }

  function gapPage(filter = '') {
    const G = D.gap || {};
    const I = G.items || { total: 0, list: [] };
    const S = G.skills || { total: 0, list: [], learnOnly: 0 };
    const N = G.npcs || { total: 0, noAt: [], noAsk: 0 };
    const pc = (a, b) => (b ? (a * 100 / b).toFixed(1) + '%' : '—');
    const CAP = 80;
    const dirKey = (f) => { const p = String(f).split('/'); return p[1] === 'd' ? '/d/' + p[2] : '/' + p[1] + '/' + p[2]; };
    const dirBrief = (list, unit) => {
      const m = {};
      for (const x of list) { const k = dirKey(x.f || x); m[k] = (m[k] || 0) + 1; }
      const ent = Object.entries(m).sort((a, b) => b[1] - a[1]);
      return ent.slice(0, 6).map(([k, v]) => '<code>' + esc(k) + '</code> ' + v + ' ' + unit).join('、') + (ent.length > 6 ? ' 等 ' + ent.length + ' 个目录' : '');
    };
    const more = (n, href, label) => (n > CAP ? '<div class="muted">只列前 ' + CAP + ' 条，共 ' + n + ' 条。' + (href ? ' <a href="' + href + '">' + esc(label || '看全部') + '</a>' : '') + '</div>' : '');
    const itemRows = (I.list || []).slice(0, CAP).map((x) => '<tr><td><a href="#/item/' + enc(x.f) + '">' + esc(x.name) + '</a></td><td><code>' + esc(x.f) + '</code></td><td class="muted">别处提到过，但没识别出生成入口</td></tr>').join('');
    const deadRows = (I.dead || []).slice(0, CAP).map((x) => '<tr><td><a href="#/item/' + enc(x.f) + '">' + esc(x.name) + '</a></td><td><code>' + esc(x.f) + '</code></td><td class="muted">全库零引用</td></tr>').join('');
    const skillGroup = (x) => {
      // 已单独写过获取方式／边界说明的武功，不该再留在「未识别」里。
      if (SPECIAL_SKILL_ROW[x.id]) return 'explained';
      const why = (D.skills[x.id] || {}).orig?.why;
      return ['story', 'item', 'gift'].includes(why) ? 'source' : ['part', 'base'].includes(why) ? 'reference' : why === 'npc' ? 'npc' : 'unknown';
    };
    const labels = { source: '赋值／提升代码', reference: '仅有代码引用', npc: '仅有 NPC 使用记录', explained: '已有核对说明', unknown: '未识别明确线索' };
    const counts = Object.fromEntries(Object.keys(labels).map((k) => [k, (S.list || []).filter((x) => skillGroup(x) === k).length]));
    const questSkillN = (S.list || []).filter((x) => (D.skills[x.id] || {}).questBonus).length;
    const current = Object.hasOwn(labels, filter) ? filter : '';
    const visibleSkills = (S.list || []).filter((x) => !current || skillGroup(x) === current);
    const filters = '<div class="chips">' + [['', '全部 ' + (S.list || []).length], ...Object.entries(labels).map(([k, v]) => [k, v + ' ' + counts[k]])].map(([k, label]) =>
      '<a class="' + (current === k ? 'on' : '') + '"' + (current === k ? ' aria-current="true"' : '') + ' href="#/gap' + (k ? '?f=' + enc(k) : '') + '">' + esc(label) + '</a>').join('') + '</div>';
    const skillEvidence = (x) => {
      const o = (D.skills[x.id] || {}).orig || {}, group = skillGroup(x);
      if (SPECIAL_SKILL_ROW[x.id]) return '已核对：' + esc(SPECIAL_SKILL_ROW[x.id]) + '（<a href="#/skill/' + enc(x.id) + '">看武功页</a>）';
      if ((D.skills[x.id] || {}).questBonus) return '师门任务极小概率直接传功（约 0.01%，赋到 50 级）';
      if (group === 'source') {
        const title = { story: '剧情中的赋值代码', item: 'clone／obj 文件中的赋值／提升代码', gift: '其他文件中的赋值代码' }[o.why];
        return esc(title) + (o.from || []).map((r) => '<br><code>' + esc(r.r || '') + '</code>').join('');
      }
      if (group === 'reference') return (o.why === 'base' ? '创建命令中的类型引用' : '其他武功文件的静态引用') + ((o.par || []).length ? '<br>' + o.par.map(skLink).join('、') : '');
      if (group === 'npc') return '仅有 NPC 使用记录，未识别教学' + (o.npc || []).filter((f) => D.npcs[f]).slice(0, 2).map((f) => '<br>' + npcLink(f)).join('');
      return '当前未识别明确获取线索，不代表玩家一定学不到';
    };
    const skillRows = visibleSkills.slice(0, CAP).map((x) => '<tr><td><a href="#/skill/' + enc(x.id) + '">' + esc(x.name) + '</a></td><td><code>' + esc(x.id) + '</code></td><td class="muted">' + (x.type === 'martial' ? '武学' : x.type === 'knowledge' ? '知识' : esc(x.type || '')) + '</td><td>' + skillEvidence(x) + '</td></tr>').join('');
    const npcRows = (N.noAt || []).slice(0, CAP).map((x) => '<tr><td><a href="#/npc/' + enc(x.f) + '">' + esc(x.name) + '</a></td><td><code>' + esc(x.f) + '</code></td></tr>').join('');
    const deadNpcs = N.dead || [];
    const deadNpcRows = deadNpcs.slice(0, CAP).map((x) => '<tr><td><a href="#/npc/' + enc(x.f) + '">' + esc(x.name) + '</a></td><td><code>' + esc(x.f) + '</code></td><td class="muted">全库零引用</td></tr>').join('');
    const deadSkills = S.dead || [];
    const deadSkillRows = deadSkills.slice(0, CAP).map((x) => '<tr><td><a href="#/skill/' + enc(x.id) + '">' + esc(x.name) + '</a></td><td><code>' + esc(x.id) + '</code></td><td class="muted">全库零引用</td></tr>').join('');

    let h = '<h2>缺口说明：未解析到的资料与已有线索</h2>' +
      '<div class="muted">下面的数量反映当前静态提取结果，不代表游戏里一定没有。动态路径、继承、运行时生成和没有识别出的代码分支都可能留下缺口。每类附判定规则；没有依据就保持未确认，不把未知写成不存在。</div>' +
      '<table class="board"><thead><tr><th>这一类</th><th>数量</th><th>占全部</th></tr></thead><tbody>' +
      '<tr><td>物品：提到过但没生成入口</td><td>' + (I.list || []).length + ' / ' + ((I.total || 0) - (I.dead || []).length) + '</td><td>' + pc((I.list || []).length, (I.total || 0) - (I.dead || []).length) + '</td></tr>' +
      '<tr><td>物品：只反查到系统／管理员引用</td><td>' + Object.entries(D.items).filter(([f, it]) => !hasSource(it, f) && (it.orig || []).length).length + ' / ' + ((I.total || 0) - (I.dead || []).length) + '</td><td>' + pc(Object.entries(D.items).filter(([f, it]) => !hasSource(it, f) && (it.orig || []).length).length, (I.total || 0) - (I.dead || []).length) + '</td></tr>' +
      '<tr><td>物品：全库零引用（残留模板）</td><td>' + (I.dead || []).length + ' / ' + (I.total || 0) + '</td><td>' + pc((I.dead || []).length, I.total) + '</td></tr>' +
      '<tr><td>武功：未解析到教学、请教或秘籍</td><td>' + (S.list || []).length + ' / ' + ((S.total || 0) - deadSkills.length) + '</td><td>' + pc((S.list || []).length, (S.total || 0) - deadSkills.length) + '</td></tr>' +
      '<tr><td>武功：全库零引用（残留模板）</td><td>' + deadSkills.length + ' / ' + (S.total || 0) + '</td><td>' + pc(deadSkills.length, S.total) + '</td></tr>' +
      '<tr><td>人物：没有固定位置</td><td>' + (N.noAt || []).length + ' / ' + (N.total || 0) + '</td><td>' + pc((N.noAt || []).length, N.total) + '</td></tr>' +
      '<tr><td>人物：全库零引用（残留模板）</td><td>' + deadNpcs.length + ' / ' + (N.total || 0) + '</td><td>' + pc(deadNpcs.length, N.total) + '</td></tr>' +
      '<tr><td>人物：没有问话话题</td><td>' + (N.noAsk || 0) + ' / ' + (N.dlg || N.total || 0) + '</td><td>' + pc(N.noAsk || 0, N.dlg || N.total) + '</td></tr>' +
      '</tbody></table>';

    const tracedItems = Object.entries(D.items).filter(([f, it]) => !hasSource(it, f) && (it.orig || []).length);
    const tracedKinds = {};
    for (const [, it] of tracedItems) { const k = traceKind(it); tracedKinds[k] = (tracedKinds[k] || 0) + 1; }
    const tracedKindTxt = ['admin', 'cmd', 'sys', 'quest', 'npc', 'other'].filter((k) => tracedKinds[k]).map((k) => TRACE_KIND_TEXT[k] + ' ' + tracedKinds[k] + ' 件').join('、');
    h += section('物品：只反查到系统／管理员引用（' + tracedItems.length + '）',
      '<p><b>怎么判定的</b>：构建时没有识别到商店、掉落、地面、容器、配方、任务奖励等生成入口，只在源码里反查到引用；这些引用不在正常玩家可重复获取的路径上（多是管理员命令、系统对象或任务货物），正常玩家不会通过它们拿到物品。' +
      (tracedKindTxt ? '当前 ' + tracedItems.length + ' 件的引用类型：' + tracedKindTxt + '。' : '') +
      '因此它们不计入「来源已确认」，也不当作普通玩家可获取的物品。</p>' +
      '<table class="verify"><thead><tr><th>物品</th><th>文件</th><th>引用类型</th></tr></thead><tbody>' +
      tracedItems.map(([f, it]) => '<tr><td>' + itemLink(f) + '</td><td><code>' + esc(f) + '</code></td><td class="muted">' + esc(TRACE_KIND_TEXT[traceKind(it)] || '其他引用') + '</td></tr>').join('') +
      '</tbody></table><p class="muted">这 ' + tracedItems.length + ' 件是当前静态提取的全部剩余物品线索；继续追这些路径只会追到系统内部对象，不会变成玩家来源。完整视图见<a href="#/items?f=traced">物品列表的「反查到出处」</a>。</p>');
    h += section('物品：别处提到过，但没生成入口（' + (I.list || []).length + '）',
      '<p><b>怎么判定的</b>：构建时没有识别到生成／获取线索，但其他源码文件里出现过这个路径。可能是动态拼接、继承或运行时创建，也可能只是注释／旧代码残留；动态路径、对象条件和入口仍需逐条核对。</p>' +
      (() => {
        const kinds = {};
        for (const x of I.list || []) { const it = D.items[x.f]; if (it) { const k = traceKind(it); kinds[k] = (kinds[k] || 0) + 1; } }
        const txt = ['admin', 'cmd', 'sys', 'quest', 'npc', 'other'].filter((k) => kinds[k]).map((k) => TRACE_KIND_TEXT[k] + ' ' + kinds[k] + ' 件').join('、');
        return txt ? '<p>当前 ' + (I.list || []).length + ' 件的引用类型：' + txt + '。这些入口要么只给管理员／系统对象用，要么是任务货物，正常玩家没有获取途径；仍保留在表里是为了说明「为什么没算来源」。</p>' : '';
      })() +
      (itemRows ? '<table class="verify"><thead><tr><th>物品</th><th>文件</th><th>备注</th></tr></thead><tbody>' + itemRows + '</tbody></table>' + more((I.list || []).length, '#/items?f=orphan', '在物品列表里看全部') : '<p class="muted">当前构建没有这类条目：所有非模板物品都已有直接来源或代码引用。</p>'));
    h += section('物品：全库零引用（' + (I.dead || []).length + '）',
      '<p><b>怎么判定的</b>：除了文件自身的名字声明，源码里没有创建或引用这个路径（注释掉的代码不算）；也没有商店、商城、NPC 携带、地面摆放、掉落、容器产出或配方记录。</p>' +
      '<p><b>怎么理解</b>：这类文件多半是残留模板或旧版本文件，可能没有游戏内入口；但不能排除动态拼接路径恰好没被引用表覆盖。它们不再混在「待核对来源」里，避免把 ' + (I.dead || []).length + ' 个死文件看得像 ' + (I.dead || []).length + ' 个未解之谜。</p>' +
      ((I.dead || []).length ? '<p class="muted">按目录分：' + dirBrief(I.dead, '件') + '。</p>' : '') +
      '<table class="verify"><thead><tr><th>物品</th><th>文件</th><th>备注</th></tr></thead><tbody>' + deadRows + '</tbody></table>' + more((I.dead || []).length, '#/items?f=dead', '在物品列表里看全部'));

    h += section('武功：未解析到师父、请教或秘籍（' + (S.list || []).length + '）',
      '<p><b>怎么判定的</b>：提取结果中 <code>teach</code>、<code>learn</code>（recognize_apprentice 放行）、<code>kt</code>（做完任务后才会教）和 <code>books</code> 都为空。这只说明没有常规教学、请教、任务后教学或秘籍记录，不说明玩家一定学不到。</p>' +
      (S.learnOnly ? '<p>另有 ' + S.learnOnly + ' 门<b>不拜师也能请教</b>（源码 recognize_apprentice 放行），已有师父记录，不计入这里；在武功页和「收徒」里能查到。</p>' : '') +
      (S.condTeach ? '<p>另有 ' + S.condTeach + ' 门<b>做完特定任务后才会教</b>（源码用 <code>can_learn</code> 标记放行，全库共 ' + Object.values(D.skills).filter((s) => (s.kt || []).length).length + ' 门），已算作学习途径，不计入这里；在武功页的「做完任务后才会教」能看到是谁。</p>' : '') +
      ((S.moves || []).length ? '<p>另有 <b>' + S.moves.length + '</b> 门是主武功的招式（源码 <code>main_skill()</code> 指回主武功，主武功的招式表里也写着这一招），学会主武功后不必单独学，已算作随主武功习得，不计入下表。</p>' : '') +
      '<p>其中 ' + counts.source + ' 门已找到赋值／提升代码，' + counts.reference + ' 门仅有其他代码引用，' + counts.npc + ' 门仅有 NPC 使用记录，' + (counts.explained ? counts.explained + ' 门已有单独核对说明，' : '') + counts.unknown + ' 门暂未识别明确线索。下表可按证据类型筛选；数量始终来自当前构建数据。</p>' +
      (() => {
        const closed = (S.list || []).filter((x) => npcOnlyFacts(D.skills[x.id])?.closed);
        return closed.length ? '<p><b>' + closed.length + ' 门已核对为「只有 NPC 会、没有玩家入门」</b>：这些技能只在 NPC 的 <code>set_skill</code> 里出现；有门派的持有者所属门派在本版源码里没有能真正收徒的 NPC（没有 <code>attempt_apprentice</code>，或只写拒绝），无门派的持有者也没有 <code>recognize_apprentice</code> 放行或秘籍、任务后教学记录。玩家没有拜入或请教入口。<a href="#/skills?f=npc">单独看这 ' + closed.length + ' 门</a>。这是静态核对，动态创建和未公开入口仍需实测。</p>' +
          '<p class="muted">判定按「这个文件是不是 NPC」而不是只看路径：红花会、元兵等 NPC 不在 <code>npc/</code> 目录下，之前会被当成「其他文件里的赠功线索」；现在统一按 NPC 处理，不再算作玩家学习线索。</p>' : '';
      })() +
      (D.skills['liangyi-jian'] ? '<p>两仪剑法的持有者' + npcLink('/d/emei/npc/xiaosong') + '属武当派，武当在本版有收徒入口，所以没有算进上面 42 门；但源码没有 NPC 教学、<code>recognize_apprentice</code> 放行或秘籍记录。同门能不能直接向他请教，取决于 <code>cmds/skill/learn.c</code> 的同门判断，静态资料不能给出确定结论。</p>' : '') +
      (questSkillN ? '<p>其中 ' + questSkillN + ' 门有师门任务约 0.01% 的随机传功记录（直接赋到 50 级），这不是常规学习途径。</p>' : '') +
      '<p><b>如何读线索</b>：赋值代码仍需核对调用对象、触发条件和可达入口，不能直接当成玩家获取途径；其他武功文件提到它，也不等于它就是可学习的子招。NPC 会这门功夫，不等于玩家能向该 NPC 学，也不能反过来断言它必定是 NPC 专用。</p><p class="muted">完整列表：<a href="#/skills?f=noteach">没人教没秘籍（' + (S.list || []).length + ' 门）</a>。</p>' + filters +
      '<table id="gap-skills" class="verify"><thead><tr><th scope="col">武功</th><th scope="col">id</th><th scope="col">类型</th><th scope="col">当前线索</th></tr></thead><tbody>' + skillRows + '</tbody></table>' + more(visibleSkills.length, '#/skills?f=noteach', '在武功列表里看全部'));

    h += section('武功：全库零引用（' + deadSkills.length + '）',
      '<p><b>怎么判定的</b>：除了文件自身的名字声明，源码里没有创建或引用这个技能文件（注释掉的代码不算）；也没有师父会、秘籍能读、NPC 用过或别的文件提到它。</p>' +
      '<p><b>怎么理解</b>：这类文件多半是测试、残留模板或旧版本文件，可能没有游戏内学习入口；但不能排除动态拼接路径恰好没被引用表覆盖。零引用不等于绝对学不到，只是没有任何静态入口可核。它们不再混在「没人教没秘籍」里，避免把死文件看得像未解的武功。</p>' +
      (deadSkills.length ? '<p class="muted">按类型分：' + ['martial', 'knowledge', 'art', 'technic', 'basic'].map((t) => [t, deadSkills.filter((x) => (x.type || '') === t).length]).filter(([, n]) => n).map(([t, n]) => ({martial: '武学', knowledge: '知识', art: '技艺', technic: '技艺', basic: '基本功夫'}[t]) + ' ' + n + ' 门').join('、') + '。</p>' : '') +
      '<table class="verify"><thead><tr><th>武功</th><th>id</th><th>备注</th></tr></thead><tbody>' + deadSkillRows + '</tbody></table>' + more(deadSkills.length, '#/skills?f=dead', '在武功列表里看全部'));

    const noAtRand = (N.noAt || []).filter((x) => ((D.npcs[x.f] || {}).randAt || []).length).length;
    const noAtOrig = (N.noAt || []).filter((x) => { const n = D.npcs[x.f] || {}; return !((n.randAt || []).length) && ((n.orig || []).length); }).length;
    const noAtMk = (N.noAt || []).filter((x) => { const n = D.npcs[x.f] || {}; return !((n.randAt || []).length) && npcHasMk(n); }).length;
    const noAtKnown = (N.noAt || []).filter((x) => NPC_SPAWN_SHORT[x.f]).length;
    const noAtNoEntry = (N.noAt || []).filter((x) => NPC_NO_ENTRY_SHORT[x.f]).length;
    const noAtZero = (N.noAt || []).filter((x) => { const n = D.npcs[x.f] || {}; return !((n.orig || []).length) && !((n.randAt || []).length) && !n.refAny; }).length;
    h += section('人物：没有固定位置（' + (N.noAt || []).length + '）',
      '<p><b>怎么判定的</b>：当前房间聚合中没有它的固定出生位置（<code>at</code> 为空）。</p>' +
      '<p>这 ' + (N.noAt || []).length + ' 人里，<b>' + noAtRand + '</b> 人只可能在某些房间随机刷新，<b>' + noAtKnown + '</b> 人已核对出现场景（其中 <b>' + noAtMk + '</b> 人明确写了 <code>new</code>／<code>clone_object</code> 创建他），<b>' + noAtNoEntry + '</b> 人只有被注释或未启用的引用、未找到入口，<b>' + noAtZero + '</b> 人全库零引用（多半是残留模板，见<a href="#/npcs?f=dead">残留模板</a>）。</p>' +
      '<p><b>怎么继续查</b>：随机刷新看房间的 <code>set("objects")</code> 表；明确创建的看引用文件里的触发条件；只被提到的可能只是问话、条件或剧情引用，不能当成出现方式。详情页已经分别写明出现场景、无入口原因或残留模板，不再把「提到过」一律说成「生成引用」。</p>' +
      '<table class="verify"><thead><tr><th>人物</th><th>文件</th></tr></thead><tbody>' + npcRows + '</tbody></table>' + more((N.noAt || []).length, '#/npcs?f=noat', '在人物列表里看全部'));

    h += section('人物：全库零引用（' + deadNpcs.length + '）',
      '<p><b>怎么判定的</b>：除了文件自身的名字声明，源码里没有创建或引用这个人物文件（注释掉的代码不算）；也没有固定位置、随机刷新或生成记录。</p>' +
      '<p><b>怎么理解</b>：这类文件多半是残留模板或旧版本文件，可能不会在游戏里出现；但不能排除动态拼接路径恰好没被引用表覆盖。零引用不等于绝对见不到，只是没有任何静态入口可核。它们不再混在「没有固定位置」的待核对里。</p>' +
      (deadNpcs.length ? '<p class="muted">按目录分：' + dirBrief(deadNpcs, '人') + '。</p>' : '') +
      '<table class="verify"><thead><tr><th>人物</th><th>文件</th><th>备注</th></tr></thead><tbody>' + deadNpcRows + '</tbody></table>' + more(deadNpcs.length, '#/npcs?f=dead', '在人物列表里看全部'));

    h += section('人物：没有问话话题（' + (N.noAsk || 0) + '）',
      '<p>分母只算源码里真有问话入口的 ' + (N.dlg || 0) + ' 人（<code>inquiry</code> 或 <code>accept_ask</code>）；' + ((N.dlg || 0) - (N.noAsk || 0)) + ' 人有静态话题记录。剩下的多为 <code>accept_ask</code> 动态回答，答什么取决于任务进度，列不出来。' +
      (N.deadAsk ? '另有 ' + N.deadAsk + ' 人把键写成 <code>inqiry</code>，游戏里问不出话，未计入：' + Object.entries(D.npcs).filter(([, n]) => n.deadAsk).map(([f]) => npcLink(f)).join('、') + '。' : '') +
      '没写问话的路人型 NPC 本来就没有对白，不计入这个缺口。</p>' +
      (() => {
        const list = Object.entries(D.npcs).filter(([, n]) => n.dlg && !(n.ask || []).length && !(n.qa || []).length);
        return list.length ? '<div class="tags">' + list.map(([f]) => npcLink(f).replace('<a ', '<a class="tag" ')).join('') + '</div><p class="muted">这 ' + list.length + ' 位都写了 <code>accept_ask</code>，回答内容由函数按任务进度决定，没有静态话题表。</p>' : '';
      })());

    h += '<p class="muted">出处：本次构建的引用表、教学／秘籍聚合和 <code>skillOrigin()</code> 分类。源码或提取规则变化后数量会重新计算；不能把静态解析缺口当成游戏功能不存在的结论。</p>';
    return h;
  }

  // ---------- 挂机：自动修炼 / 自动师门 ----------
  function autoPage() {
    const A = D.auto || {};
    const T = A.train || {};
    const Q = A.quest || {};
    const C = A.cmds || [];
    const G = Q.gates || {};
    const nm = (x) => Number(x).toLocaleString('en-US');
    const cmdBox = (x) => '<div class="routecmd"><code>' + esc(x.usage || x.id) + '</code><button class="mini" data-copy="' + esc(x.id) + '">复制指令</button></div>';
    let h = '<h2>挂机：自动修炼与自动师门</h2><div class="muted">这两条指令在源码里都写在 <code>cmds/usr/</code> 下，注释原话是「单机版附加功能」：它替玩家按正常玩法练功、做师门，不跳过规则——该掉的气血内力照掉，该走的路线照走。</div>';
    if (!C.length) return h + '<p class="muted">这版数据里没解析到这两条指令。</p>';

    h += section('两条指令', '<table class="verify"><thead><tr><th>指令</th><th>用法</th><th>做什么</th></tr></thead><tbody>' +
      C.map((x) => '<tr><td><b>' + esc(x.id) + '</b></td><td><code>' + esc(x.usage) + '</code></td><td>' +
        esc((x.text || '').split('\n')[0].replace(/。$/, '')) + '</td></tr>').join('') +
      '</tbody></table>' + C.map((x) => '<div><b>' + esc(x.id) + '</b> ' + cmdBox(x) + '</div>').join(''));

    h += section('自动修炼：三种练法', '<div class="muted">直接输入 <code>autotrain</code> 会弹出菜单让你选一种，选完再选技能（也可以选「全部」，从上到下依次来）。</div>' +
      '<table class="verify"><thead><tr><th>方式</th><th>对应菜单项</th><th>消耗</th></tr></thead><tbody>' +
      (T.modes || []).map((m) => {
        const cost = m.key === 'learn' ? '潜能 + 精神' : m.key === 'lian' ? '气血 + 内力' : '精神 + 内力';
        const note = m.key === 'learn' ? '向身边的师父请教，不在师父身边会自己走回去' : m.key === 'lian' ? '练已经激发的特殊功夫，基本功夫不够就先打坐' : '打坐把内力上限顶到内功等级允许的上限';
        return '<tr><td><b>' + esc(m.label) + '</b></td><td><code>autotrain go ' + esc(m.key) + '</code></td><td>' + esc(cost) + '　<span class="muted">' + esc(note) + '</span></td></tr>';
      }).join('') + '</tbody></table>' +
      '<p class="muted">每一秒推进一次（<code>TICK ' + esc(String(T.tick || 1)) + '</code>）；向师父请教一次念 ' + esc(String(T.learnTimes || 20)) + ' 句，练习一次走 ' + esc(String(T.lianTimes || 20)) + ' 趟，然后换下一个技能，几个技能轮流涨。</p>');

    h += section('它会替你做的杂事', '<table class="verify"><thead><tr><th>情况</th><th>它怎么处理</th></tr></thead><tbody>' +
      '<tr><td>饿了、渴了</td><td>食物或饮水低于上限的 1/' + esc(String(T.foodDiv || 4)) + ' 时，直接补满（「系统送来牛奶和面包，你吃饱喝足」）</td></tr>' +
      '<tr><td>精神不足</td><td>内力还有余、精神没满时 <code>exert regenerate</code>，否则等它自己回</td></tr>' +
      '<tr><td>气血不足</td><td>内力还有余、气血没满时 <code>exert recover</code>，否则等它自己回</td></tr>' +
      '<tr><td>学不动 / 练不动</td><td>从目标里去掉这一门，换下一个（全都不行就停下并报告）</td></tr>' +
      '</tbody></table>');

    h += section('开始之前要满足的条件', '<table class="verify"><thead><tr><th>方式</th><th>前提</th></tr></thead><tbody>' +
      '<tr><td>向师父请教</td><td>开始时要站在师父身边选技能，之后它会自己找回去；潜能不能为 0</td></tr>' +
      '<tr><td>练习</td><td>要先 <code>enable</code> 激发特殊功夫，并且基本功夫等级比特殊功夫高</td></tr>' +
      '<tr><td>打坐</td><td>基本内功学到 10 级并激发一门内功（<code>enable force …</code>）</td></tr>' +
      '<tr><td>通用</td><td>练功的地方不能禁止练功；人物要活着、在线、不在战斗里</td></tr>' +
      '</tbody></table>');

    const stopRows = (list) => (list || []).map((x, i) => '<tr><td>' + (i + 1) + '</td><td>' + esc(x) + '</td></tr>').join('');
    h += section('自动修炼什么时候会停（' + (T.stops || []).length + ' 条）', '<table class="verify"><thead><tr><th>#</th><th>停下的原因 / 打出来的提示（源码原文）</th></tr></thead><tbody>' +
      stopRows(T.stops) + '</tbody></table>');

    h += section('自动师门：怎么跑一趟', '<div class="muted">直接输入 <code>autoquest</code> 开始，再输入一次停下；<code>autoquest status</code> 看本次送信、追杀各做了几次。</div>' +
      '<ol class="route">' +
      ['回师父那里领任务', '走路或飞过去（寻路上限 ' + esc(String(Q.bfs || 3000)) + ' 个房间，飞行 ' + esc(String(Q.flyBfs || 2500)) + ' 个房间）',
        '送信：把信交给收信人，再带回执给师父', '追杀：拿出弓箭射杀目标（有盘龙弓时），没箭就去 <a href="#/room/' + enc(Q.smith || '/d/city/datiepu') + '">' + esc(Q.smith || '/d/city/datiepu') + '</a> 买，买不到就用普通招式打',
        '回师父那里交差'].map((x) => '<li>' + x + '</li>').join('') + '</ol>');

    h += section('自动师门的经验门槛', '<table class="verify"><thead><tr><th>情况</th><th>它的处理</th></tr></thead><tbody>' +
      '<tr><td>还没拜师</td><td>直接停下（「你还没有拜入可以领师门任务的门派」）</td></tr>' +
      '<tr><td>经验 ' + esc(nm(G.noQuestFrom || 30000)) + ' – ' + esc(nm(G.noQuestTo || 50000)) + '</td><td>师父不派任务，停下让你先练功</td></tr>' +
      '<tr><td>经验 ≥ ' + esc(nm(G.outFamilyFrom || 50000)) + '</td><td>先 <code>ask 师父 about 历练</code> 请求出去历练，最多问 ' + esc(String(G.askTries || 3)) + ' 次</td></tr>' +
      '<tr><td>师父一直不给任务</td><td>最多试 ' + esc(String(G.takeTries || 5)) + ' 次就停（可能声望、阅历或本周次数不够）</td></tr>' +
      '</tbody></table>');

    h += section('自动师门什么时候会停（' + (Q.stops || []).length + ' 条）', '<table class="verify"><thead><tr><th>#</th><th>停下的原因 / 打出来的提示（源码原文）</th></tr></thead><tbody>' +
      stopRows(Q.stops) + '</tbody></table>');

    h += section('两个一起用会怎样', '<p>两个都开着是不行的：自动修炼启动时会先把自动师门停掉（「开始自动修炼，自动师门先停下」）。反过来也一样，同一时间只让它做一件事。</p>' +
      '<p class="muted">两个都会因为离线、死亡、被玩家攻击而停下；挂机时人物是真的在动，气血、内力、精神都在掉，出门挂之前先把伤养好。</p>');

    h += '<p class="muted">出处：<a href="#/help/autotrain">help autotrain</a>（<code>cmds/usr/autotrain.c</code>）、<code>cmds/usr/autoquest.c</code>；停下来的原因和门槛都从 <code>adm/daemons/autotraind.c</code>、<code>adm/daemons/autoquestd.c</code> 里的 <code>stop()</code> 调用和常量抄的。源码把这两条指令标成「单机版附加功能」，和原版 mud 的玩法不完全一样。</p>';
    return h;
  }

  function cmdPage(k) {
    const C = D.cmd || [];
    if (!C.length) return '<h2>指令手册</h2><p class="muted">这版数据里没解析到指令。</p>';
    const kw = (k || '').trim();
    const kk = kw.toLowerCase();
    // 平时挂在嘴边的说法，指到具体的指令上
    const SYN = {
      '买卖': ['buy', 'sell', 'list', 'value', 'pawn', 'jishou', 'jybuy', 'jylist', 'paimai', 'myshop', 'sellob'],
      '交易': ['buy', 'sell', 'paimai', 'jishou', 'jybuy', 'give', 'trade'],
      '组队': ['team', 'follow', 'come'],
      '飞行': ['fly', 'flyon'],
      '吃东西': ['eat', 'drink'],
      '打架': ['fight', 'kill', 'hit', 'ansuan', 'berserk', 'crattack'],
      '练功': ['exercise', 'practice', 'learn', 'study', 'dazuo'],
      '打坐': ['dazuo', 'exercise'],
      '疗伤': ['heal', 'bandage', 'exert'],
      '偷东西': ['steal', 'thief'],
      '骑马': ['qi', 'ride', 'xia', 'unride'],
      '白天黑夜': ['time', 'date'],
    };
    const synIds = SYN[kw] || [];
    const hit = (c) => !kk || synIds.indexOf(c.id) >= 0 || c.id.indexOf(kk) >= 0 || c.usage.toLowerCase().indexOf(kk) >= 0 || c.brief.indexOf(kw) >= 0 || c.brief.toLowerCase().indexOf(kk) >= 0;
    const list = C.filter(hit);
    const HELPSET = new Set((D.help || []).map((x) => x.k));
    const LAB = ['常用', '系统', '技艺', '组队'];
    let h = '<h2>指令手册</h2><div class="muted">玩家能按出来的命令一共 <b>' + C.length + '</b> 条，其中 <b>' + C.filter((c) => c.hasHelp).length +
      '</b> 条在源码里自带说明。下面的「用法」和「说明」都是从 <code>cmds/</code> 下每个文件末尾的 <code>@HELP</code> 原文抄的，没改写。' +
      (kw ? '　筛选「' + esc(kw) + '」：<b>' + list.length + '</b> 条。' : '') + '</div>' +
      '<form id="cmd-form" class="searchbar"><input id="cmd-q" type="search" placeholder="按名字或说明筛，例如 买卖、组队、飞行、疗伤" value="' + esc(kw) + '">' +
      '<button type="submit">筛选</button>' + (kw ? '<a class="tag" href="#/cmd">清空</a>' : '') + '</form>';
    if (!list.length) return h + '<p class="muted">没有匹配的指令。可以用这些说法：' + Object.keys(SYN).join('、') + '；或者去 <a href="#/help">帮助</a> 里看看。</p>';
    h += LAB.map((lab) => {
      const es = list.filter((c) => c.label === lab);
      if (!es.length) return '';
      return '<h3>' + lab + '（' + es.length + '）</h3><table class="verify"><thead><tr><th>指令</th><th>用法</th><th>说明</th></tr></thead><tbody>' +
        es.map((c) => '<tr><td><b>' + (HELPSET.has(c.id) ? '<a href="#/help/' + enc(c.id) + '">' + esc(c.id) + '</a>' : esc(c.id)) + '</b>' +
          (c.alias ? ' <span class="muted">别名</span>' : '') + (c.wiz ? ' <span class="muted">巫师</span>' : '') + '</td>' +
          '<td><code>' + esc(c.usage) + '</code></td>' +
          '<td>' + (c.brief ? esc(c.brief) : '<span class="muted">源码里没写说明</span>') + '</td></tr>').join('') +
        '</tbody></table>';
    }).join('');
    if (!kw) {
      h += '<h3>冷门指令：帮助里没说透的几条</h3>' +
        '<p class="muted">下面这几条，源码里的判断比 <code>@HELP</code> 写得更细——数字都按 <code>cmds/</code> 里的实际代码列。</p>' +
        '<table class="verify"><thead><tr><th>指令</th><th>真正的门槛与效果</th></tr></thead><tbody>' +
        '<tr><td><b>secularize</b>（别名 <code>huansu</code>）</td><td>只有出家人（<code>class == "bonze"</code>）能还俗，而且<b>身上不能挂着门派</b>——有门派会被一句「你没有禀告师长」挡回来。第一次输入只让你确认，<b>再输一次才生效</b>；生效后清掉出家身份，按 <code>purename</code> 恢复俗名，并在传闻频道公告一句。</td></tr>' +
        '<tr><td><b>vote</b></td><td><code>vote chblk|unchblk &lt;玩家&gt;</code>。要满 <b>18 岁</b>，被剥夺过投票权的 <b>24 小时</b>内不能再投。同一 IP 只能投一票；同一个人换个 IP 再投会记一次 <code>vote/abuse</code>，滥用累计超过 50 次直接剥夺投票权 24 小时。<b>关频道</b>要「在线合法选民的一半」，最少 3 票、最多 10 票；<b>开频道</b>同样最少 3 票、最多 15 票；被投的人 <code>mud_age &lt; 86400</code>（刚建号、不到一岁）时，关频道只要 3 票。投完 <b>10 秒</b>没人跟票就自动取消（帮助里写的「五分钟」是旧说法）。</td></tr>' +
        '<tr><td><b>tune</b></td><td>不带参数列出你正在听的频道；带频道名<b>只会关掉</b>它。想重新打开，直接在那个频道里说一句话就自动订阅了——<code>tune</code> 本身不开频道。</td></tr>' +
        '<tr><td><b>feed</b></td><td>养猪大法。要学过 <code>feed-power</code> 且 <b>≥50 级</b>（隔着房间送人要 <b>≥300 级</b>）；对方必须是在线玩家、<b>发呆 ≥120 秒</b>、待在聊天频道房间里（这一条只卡普通玩家）、且不在猪圈，巫师等级不能比你高。花 <b>10 点潜能 + 50 点精神</b>，掷 <code>random(等级²) + 等级² ≥ 对方实战经验</code> 才算成功；对方经验 <b>≥50,000</b> 就免疫。<code>feed all</code> 要把 <code>feed-power</code> 和 <code>idle-force</code> 都练到 <b>500 级</b>、潜能至少比已用的多 50，花 <b>50 点潜能 + 50 点精神</b>，把同一聊天房间里所有发呆 ≥120 秒的人一起送进猪圈。</td></tr>' +
        '<tr><td><b>assist</b></td><td>同门、自己身上没任务才能帮；对方 <code>right &lt;你的id&gt;</code> 同意后你加入他的队伍（最多 12 人）。目标由你打死时，对方交任务奖励减半。详见<a href="#/shimen">师门任务</a>页的「同门帮忙」。</td></tr>' +
        '</tbody></table>';
    }
    h += '<p class="muted">出处：<code>cmds/std</code>（' + C.filter((c) => c.label === '常用').length + ' 条）、<code>cmds/usr</code>（' + C.filter((c) => c.label === '系统').length +
      ' 条）、<code>cmds/skill</code>（' + C.filter((c) => c.label === '技艺').length + ' 条）。巫师、管理、聊天频道那一层没有列，玩家按不出来。</p>';
    return h;
  }

  // ---------- 宝石与神器：宝石只镶在自制兵器上，先圣化、再浸入、最后才镶 ----------
  function gemPage() {
    const G = D.gem;
    if (!G) return '<h2>宝石与神器</h2><p class="muted">这版数据里没解析到宝石的规则。</p>';
    const w = (v) => (+v || 0).toLocaleString();
    const TYPE_CN = { lighting: '光', fire: '火', cold: '寒', magic: '魔法', all: '全属性' };
    const byColor = (t) => G.gems.filter((g) => g.type === t && g.power > 0).sort((a, b) => a.power - b.power);
    // clone/gift 下同名宝石有物品页；从规则页点进去能看价格、重量和源码反查
    const gemLink = (g) => { const k = '/clone/gift/' + g.id; return D.items[k] ? itemLink(k, g.name) : esc(g.name); };
    // 「现在谁给」直接链到 NPC／礼盒，不用再自己搜
    const srcLink = (s) => {
      const k = String(s.file || '').replace(/\.c$/, '');
      return D.npcs[k] ? npcLink(k) : D.items[k] ? itemLink(k, s.who) : esc(s.who);
    };
    const TIER = { 30: '残片', 60: '普通', 100: '精美', 150: '神之', 200: '神品', 220: '永恒' };
    let h = '<h2>宝石与神器</h2><div class="muted">宝石没法镶在普通装备上：只有自己造的兵器（<code>is_item_make()</code>）能镶，' +
      '而且要先<b>圣化</b>、再<b>浸入</b>，最后一步才是镶。镶上去再从兵器上摘下来，宝石就碎了。' +
      '下面的数字都从 <code>clone/gift/*.c</code>、<code>adm/daemons/itemd.c</code>、<code>cmds/skill/combine.c</code> 里读。</div>';

    // ---- 四级宝石 + 上帝之眼 ----
    h += section('四色宝石，逐档看威力', '<table class="verify"><thead><tr><th>品级</th><th>宝石</th><th>属性</th><th class="n">威力</th><th>合成</th><th>现在谁给</th><th class="n">元宝</th></tr></thead><tbody>' +
      ['lighting', 'fire', 'magic', 'cold'].map((t) => byColor(t).map((g, i) => '<tr>' +
        '<td>' + (i === 0 ? '<b>' + TYPE_CN[t] + '</b>' : '') + '</td>' +
        '<td><b>' + gemLink(g) + '</b><br><span class="muted">' + esc(g.alias.split(' / ')[0] || '') + '</span></td>' +
        '<td>' + (i === 0 ? TYPE_CN[t] : '') + '</td>' +
        '<td class="n">' + g.power + '</td>' +
        '<td>' + (g.need && g.needList.length === 0 ? '×' + g.need + ' → ' + esc(g.nextName) : g.needList.length ? g.needList.map((x) => esc(x.name)).join('+') + ' 各一 → ' + esc(g.nextName) : '—') + '</td>' +
        '<td>' + (g.sources.length ? g.sources.map(srcLink).join('、') : (g.wizOnly ? '<span class="muted">只有巫师命令能造</span>' : '<span class="muted">没找到出处</span>')) + '</td>' +
        '<td class="n">' + (g.yuanbao ? String(g.yuanbao) : '—') + '</td></tr>').join('')).join('') +
      (() => {
        const ge = G.gems.find((g) => g.id === 'god_eyes');
        const ud = G.gems.find((g) => g.id === 'udiamond');
        let r = '';
        if (ge) r += '<tr><td><b>神品</b></td><td><b>' + gemLink(ge) + '</b></td><td>全属性</td><td class="n">' + ge.power + '</td><td>它自己 + 神之玛瑙/水晶/翡翠 各一 → 没有更上面了</td><td>' + (ge.sources.map(srcLink).join('、') || '—') + '</td><td class="n">—</td></tr>';
        if (ud) r += '<tr><td>永恒</td><td>' + gemLink(ud) + '</td><td>光</td><td class="n">' + ud.power + '</td><td>—（本身就是一件头饰，戴上 <code>armor_prop/per +12</code>）</td><td>—</td><td class="n">—</td></tr>';
        return r;
      })() + '</tbody></table>' +
      '<p class="muted">出处：<code>clone/gift/</code> 下 18 个文件；<code>clone/vip/baoshi/</code> 只卖最低一档（元宝 ' + (G.gems[0].yuanbao || 10) + '），' +
      '其余靠打 NPC 掉、开礼品盒。威力（<code>magic/power</code>）决定镶上去以后每一下多打多少，见下。</p>');

    // ---- 合成 ----
    h += section('合成：三颗换一颗，代价是你的精力上限', '<table class="verify"><tbody>' +
      '<tr><td class="n">命令</td><td><code>combine &lt;宝石id&gt;</code>（先确认，再输入数量）</td></tr>' +
      '<tr><td class="n">要几颗</td><td>同档 <b>' + (G.gems.find((g) => g.need) || { need: 3 }).need + ' 颗</b>换上一档一颗；上帝之眼要 ' + (G.gems.find((g) => g.id === 'mdiamond') || { needList: [] }).needList.map((x) => x.name).join(' + ') + ' 各一颗</td></tr>' +
      '<tr><td class="n">精力代价</td><td>合成 n 颗：<code>max_jingli ≥ ' + G.combine.perMaxJingli + '×n + ' + G.combine.minMaxJingli + '</code>，<code>jingli ≥ ' + G.combine.perJingli + '×n + ' + G.combine.minJingli + '</code>；合完 <code>jingli −' + G.combine.perJingli + '×n</code>、<code>max_jingli −' + G.combine.perMaxJingli + '×n</code></td></tr>' +
      '<tr><td class="n">合上帝之眼</td><td>要 <code>max_jingli ≥ ' + w(G.combine.godEyesMaxJingli) + '</code>，合完 <b><code>max_jingli −' + w(G.combine.godEyesCost) + '</code> 永久不还</b>，还会在 <code>' + G.combine.channel + '</code> 频道喊一句「创造了无上宝石」</td></tr>' +
      '</tbody></table><p class="muted">出处：<code>cmds/skill/combine.c</code>。精力上限是往下掉的——合得越多，能合的越少。</p>');

    // ---- 圣化 ----
    const san = G.san;
    h += section('第一步 圣化 san：先让兵器有灵性', '<table class="verify"><tbody>' +
      '<tr><td class="n">门槛</td><td>内功 <b>' + san.force + ' 级</b>；<code>max_neili ≥ ' + w(san.maxNeili) + '</code>、<code>max_jingli ≥ ' + w(san.maxJingli) + '</code>；' +
        '当下内力、精力都要在九成以上（<code>neili ≥ max_neili×' + san.neiliPct + '%</code>、<code>jingli ≥ max_jingli×' + san.jingliPct + '%</code>）</td></tr>' +
      '<tr><td class="n">每次消耗</td><td>按<b>已经浸入过几次</b>算：<code>neili −(次×10+100)</code>、<code>max_jingli −次×5</code>、<code>jingli −(次×5+50)</code>、<code>magic_points −(次×5+50)</code></td></tr>' +
      '<tr><td class="n">结果</td><td>随机指定一样材料要你「浸入」，列表里共 <b>' + san.imbueList + ' 种</b></td></tr>' +
      '<tr><td class="n">内力没满</td><td>有一半机率<code>force −10~14</code>，这件兵器这次白干</td></tr>' +
      '</tbody></table>');

    // ---- 浸入 ----
    const im = G.imbue;
    const curve = (() => {
      let p = 1;
      const rows = [];
      for (let n = 1; n <= 160; n++) {
        const q = n > im.okAt ? (n - im.okAt) / n : 0;
        p *= (1 - q);
        if ([85, 90, 95, 100, 110, 130].includes(n)) rows.push([n, ((1 - p) * 100).toFixed(1), (q * 100).toFixed(1)]);
      }
      return rows;
    })();
    h += section('第二步 浸入 imbue：拿珍稀材料喂它', '<table class="verify"><tbody>' +
      '<tr><td class="n">命令</td><td><code>imbue &lt;材料id&gt; in &lt;兵器id&gt;</code>（材料由圣化指定）</td></tr>' +
      '<tr><td class="n">门槛</td><td><code>max_neili ≥ ' + w(im.maxNeili) + '</code>、<code>neili ≥ ' + w(im.neili) + '</code>、<code>max_jingli ≥ ' + w(im.maxJingli) + '</code>、<code>jingli ≥ ' + w(im.jingli) + '</code></td></tr>' +
      '<tr><td class="n">每次消耗</td><td>材料吃掉一份，<b>内力清零</b>，<code>max_jingli −' + im.costMaxJingli + '</code>、<code>jingli −' + im.costJingli + '</code></td></tr>' +
      '<tr><td class="n">什么时候成</td><td>第 n 次浸入时按 <code>random(n) ≥ ' + im.okAt + '</code> 判定：<b>前 ' + im.okAt + ' 次一次都不可能成</b>，' +
        '之后每次机率是 <code>(n−' + im.okAt + ')/n</code></td></tr>' +
      '</tbody></table>' +
      '<table><thead><tr><th class="n">第几次浸入</th><th class="n">这一次成的机率</th><th class="n">到这里已经成了的机率</th></tr></thead><tbody>' +
      curve.map((r) => '<tr><td class="n">' + r[0] + '</td><td class="n">' + r[2] + '%</td><td class="n">' + r[1] + '%</td></tr>').join('') +
      '</tbody></table>' +
      '<p class="muted">按源码公式推算，平均要浸 <b>92 次</b>、中位数 91 次才成一次——一次一份材料，而且每次都要先圣化一遍。' +
      '材料列表：' + G.san.imbueNames.join('、') + '。</p>');

    // ---- 镶嵌 ----
    const en = G.enchase;
    h += section('第三步 镶嵌 enchase：这步才把宝石放上去', '<table class="verify"><tbody>' +
      '<tr><td class="n">命令</td><td><code>enchase &lt;兵器id&gt; with &lt;宝石id&gt;</code></td></tr>' +
      '<tr><td class="n">兵器得先</td><td>浸透过（<code>magic/imbue_ok</code>）、还没镶过（<code>magic/power</code> 为 0）、主人是你</td></tr>' +
      '<tr><td class="n">镶嵌技艺</td><td><code>certosina ≥ ' + en.minSkill + ' + 兵器等级×' + en.perLevel + '</code>（等级 9 的兵器要 ' + (en.minSkill + 9 * en.perLevel) + ' 级）</td></tr>' +
      '<tr><td class="n">精力</td><td><code>max_jingli ≥ ' + w(en.minMaxJingli) + '</code>；<code>magic_points &lt; ' + w(en.resetJingli) + '</code> 时还会顺手把你 <code>max_jingli</code> 重置成上限值</td></tr>' +
      '<tr><td class="n">钱</td><td>扣钱庄存款 <b>威力 × 1 万文</b>（残片 30 = 30 两金，上帝之眼 200 = 200 两金）</td></tr>' +
      '</tbody></table>' +
      '<table><thead><tr><th>宝石威力</th><th class="n">兵器至少要几级</th><th class="n">镶上的 magic/power</th></tr></thead><tbody>' +
      en.bands.map((b) => '<tr><td class="n">' + b.power + '</td><td class="n">' + (b.needLevel || '不限') + '</td><td class="n">' + b.from + ' ~ ' + (b.from + b.span - 1) + '</td></tr>').join('') +
      '</tbody></table>' +
      '<p class="muted">兵器等级是把 <code>owner</code> 里所有人贡献的经验加起来除以 100 得来的（<code>feature/itemmake.c</code>），到 ' +
      (G.tiers || []).slice(1).map((t) => (t.sum / 10000) + ' 万 ' + t.lv + ' 级').join('、') +
      '。所以「上帝之眼」得先把兵器喂到 9 级。</p>');

    // ---- 镶上之后 ----
    h += section('镶上之后：每一下都带魔法伤害', '<table class="verify"><tbody>' +
      '<tr><td class="n">触发</td><td>你的兵器打中对手时，<code>weapon_hit_ob</code> 直接调 <code>itemd.c</code> 的 <code>weapon10lv_hit_ob</code>，<b>打中就调</b>，不另掷骰子</td></tr>' +
      '<tr><td class="n">伤害</td><td><code>' + esc(G.magic.formula) + '</code>，直接扣对手气血；「真气加成」是 <code>jiajing</code></td></tr>' +
      '<tr><td class="n">四种属性</td><td>' + G.magic.types.filter((t) => t.k !== 'all').map((t) => t.cn).join('、') + '——各算各的抗性（<code>apply/resistance/光|寒|火|魔法</code>）</td></tr>' +
      '<tr><td class="n">上帝之眼</td><td>威力先除以 ' + G.magic.allDivide + '，然后光、寒、火、魔法<b>四种各打一次</b>；另有 1/3 机率追加 <code>' + esc(G.magic.allExtra) + '</code>（气血与伤口一起扣）</td></tr>' +
      '</tbody></table><p class="muted">出处：<code>adm/daemons/itemd.c:734 weapon10lv_hit_ob</code>。兵器等级到 9 级、没镶宝石的，走另一套 ' +
      '<code>weapon_hit_ob</code>（50% 触发、按 <code>apply/damage</code> 的四分之一打伤口）。</p>');

    // ---- 摘除 ----
    h += section('摘下来 zhaichu：宝石会碎', '<table class="verify"><tbody>' +
      '<tr><td class="n">命令</td><td><code>zhaichu &lt;兵器id&gt;</code>，再按一次 <code>zhaichu &lt;兵器id&gt; yes</code> 确认</td></tr>' +
      '<tr><td class="n">花费</td><td>钱庄存款 <code>magic/power × 1 万文</code>（跟你镶上去时一样多）</td></tr>' +
      '<tr><td class="n">结果</td><td><b>宝石化作粉末</b>，<code>magic/power|type|tessera</code> 全清空，兵器回到「浸透好了、还没镶」的状态，可以重镶一颗</td></tr>' +
      '</tbody></table><p class="muted">出处：<code>cmds/skill/zhaichu.c</code>。想换属性基本等于重新买一颗宝石。</p>');

    // ---- 强化 ----
    h += section('强化 enhance：拿金砂把等级堆上去', '<table class="verify"><tbody>' +
      '<tr><td class="n">材料</td><td>金砂（<code>' + G.enhance.jinsha.join('</code> / <code>') + '</code>，元宝 10 一颗，每颗 <code>item_exp ' + w(G.enhance.exp) + '</code>）</td></tr>' +
      '<tr><td class="n">命令</td><td><code>enhance &lt;金砂id&gt; with &lt;兵器id&gt;</code></td></tr>' +
      '<tr><td class="n">上限</td><td>兵器等级到 <b>' + G.enhance.cap + '</b> 就不让强化了；一件兵器最多记 ' + G.enhance.ownerCap + ' 个人的贡献，满了会踢掉贡献最低的那个</td></tr>' +
      '<tr><td class="n">只算金砂</td><td>' + (G.tiers || []).slice(1, 8).map((t) => t.lv + ' 级 ' + w(Math.ceil(t.sum / G.enhance.exp)) + ' 颗').join('　') + '</td></tr>' +
      '<tr><td class="n">8 级以后</td><td>强化到 8 级就不给用了，<b>9 级只能靠自己打怪</b>攒 <code>owner</code>（要 ' + (((G.tiers || [])[8] || {}).sum || 0).toLocaleString('en-US') + '，差不多 1000 颗金砂的量）</td></tr>' +
      '</tbody></table><p class="muted">出处：<code>adm/daemons/itemd.c:678 do_enhance</code>、<code>feature/itemmake.c</code>。' +
      '亲手打的怪也会给 <code>owner</code> 加分（<code>killer_reward</code>），所以上表的金砂数是「只靠买金砂」的最贵算法。</p>');

    // ---- 对不上的地方 ----
    h += section('源码里对不上的两处', '<table class="verify"><thead><tr><th>现象</th><th>说明</th></tr></thead><tbody>' +
      '<tr><td><code>clone/misc/baoshi.c</code> 那套彩色宝石</td><td>' + G.colored.count + ' 种（' + G.colored.colors.join('/') + ' × 细碎/粗糙/标准/精致/完美），规则写得很全（3 合 1、掉落概率、镶嵌上限 5 颗），' +
        '但<b>全库 ' + G.colored.refs + ' 处引用</b>——没有任何东西 new 它。掉不出来，也买不到，等于不存在</td></tr>' +
      '<tr><td><code>SAN_PER_IMBUE ' + G.san.sanPerImbue + '</code></td><td><code>itemd.c</code> 里定义了「每次浸入要圣化 ' + G.san.sanPerImbue + ' 次」，但整个文件里没有一处用它，实际是圣化一次就能浸一次</td></tr>' +
      '</tbody></table>');
    return h;
  }

  function tradePage() {
    const T = D.trade;
    if (!T) return '<h2>买卖与货币</h2><p class="muted">这版数据里没解析到买卖的规则。</p>';
    const RM = (id, label) => '<a href="#/room/' + enc(id) + '">' + esc(label || id) + '</a>';
    const NPC = (id, name) => '<a href="#/npc/' + enc(id) + '">' + esc(name || id.split('/').pop()) + '</a>';
    const w = (v) => (+v || 0).toLocaleString();
    let h = '<h2>买卖与货币</h2><div class="muted">这游戏里的「钱」有四层（文、两银、两金、银票），换钱的路子有三条（随身卖、黑市寄售、拍卖），' +
      '而<b>当铺是坏的</b>——六个当铺没有一个老板，命令也全是空壳。下面的数字都从源码里读，出处写在每一节末尾。</div>';

    // ---- 货币 ----
    const silver = T.money.find((m) => m.id === 'silver') || { value: 100 };
    h += section('四种钱，一直换到「文」', '<table class="verify"><thead><tr><th>名称</th><th class="n">单位</th><th class="n">合多少文</th><th>命令里怎么写</th><th>说明</th></tr></thead><tbody>' +
      T.money.map((m) => {
        const ratio = m.value / silver.value;
        const ratioTxt = ratio >= 100 ? w(ratio / 100) + ' 两金' : w(ratio) + ' 两银';
        const desc = m.id === 'coin' ? '最小单位，玩家身上最常见'
          : m.id === 'silver' ? '1 两银子 = 100 文；日常买卖基本按两算'
          : m.id === 'gold' ? '1 两黄金 = 100 两白银 = 10,000 文'
          : m.id === 'cash' ? '1 张 = 10 两黄金 = 100,000 文，带着比堆金子轻'
          : '1 张 = 1,000 两黄金；源码里 <code>money_id</code> 写成了 <code>' + esc(m.moneyId) + '</code>，和一千两银票重名，取钱的地方也不发这种票';
        return '<tr><td><b>' + esc(m.name) + '</b></td><td class="n">' + esc(m.unit) + '</td><td class="n">' + w(m.value) + '</td>' +
          '<td><code>' + esc(m.key) + '</code>' + (ratio > 1 ? '<br><span class="muted">= ' + ratioTxt + '</span>' : '') + '</td>' +
          '<td>' + desc + '</td></tr>';
      }).join('') + '</tbody></table>' +
      '<p class="muted">换算写在 <code>adm/daemons/moneyd.c</code> 的 <code>player_pay()</code> 里：' +
      '<code>v = 铜钱 + 银×' + w(T.conv[0]) + ' + 金×' + w(T.conv[1]) + ' + 银票×' + w(T.conv[2]) + '</code>。' +
      '付钱时系统自己从身上各币种凑，所以给 NPC 的价码不用指定用哪种钱；找零也按这个比例往下拆。</p>');

    // ---- 钱庄 ----
    h += section('钱庄：不收利息，也不收手续费', '<table class="verify"><tbody>' +
      '<tr><td class="n">能干什么</td><td>' + T.bank.cmds.filter((c) => c.ok).map((c) => '<code>' + esc(c.cmd) + '</code> ' + esc(c.what)).join('　') + '</td></tr>' +
      '<tr><td class="n">存款上限</td><td>' + w(T.bank.cap) + ' 文（约 ' + w(Math.round(T.bank.cap / 10000)) + ' 两黄金），到顶就存不进去了</td></tr>' +
      '<tr><td class="n">一次取多少</td><td>最多 <b>' + w(T.bank.withdrawMax) + ' 文</b>（' + w(Math.round(T.bank.withdrawMax / (silver.value || 100))) + ' 两银），多了柜台上没零钱，要分几次取</td></tr>' +
      '<tr><td class="n">换零钱</td><td><code>duihuan &lt;数量&gt; &lt;货币&gt; to &lt;货币&gt;</code>，一次最多 ' + w(T.bank.convertMax) + ' 文</td></tr>' +
      '<tr><td class="n">利息 / 手续费</td><td>' + (T.bank.noInterest ? '<b>都没有</b>（源码里 <code>d/city/npc/qian.c</code> 的招呼就是这么说的），存着纯粹是防被人抢' : '源码里没写') + '</td></tr>' +
      '</tbody></table>' +
      '<table><thead><tr><th>城市</th><th>掌柜</th><th>能用的命令</th></tr></thead><tbody>' +
      T.bank.npcs.map((n) => '<tr><td>' + esc(n.city) + '</td><td>' + NPC(n.id, n.name) + '</td><td>' +
        (n.cmds.length ? n.cmds.map((c) => '<code>' + esc(c) + '</code>').join(' ') : '<span class="muted">一个都没有——他只是继承了钱庄接口，没把命令挂上去，跟他说只能聊别的</span>') + '</td></tr>').join('') +
      '</tbody></table><p class="muted">出处：<code>feature/banker.c</code>、<code>d/*/npc/*.c</code>。</p>');

    // ---- 店里买 ----
    h += section('在店里买东西', '<table class="verify"><tbody>' +
      '<tr><td class="n">看货</td><td><code>list</code>，列出这间店卖什么、什么价</td></tr>' +
      '<tr><td class="n">买</td><td><code>buy &lt;物品id&gt;</code>，或者 <code>buy &lt;物品id&gt; &lt;数量&gt;</code></td></tr>' +
      '<tr><td class="n">价钱怎么来的</td><td>按物品的 <code>value</code> 乘系数：<b>店里现成的货 ×' + (T.shop.priceStock / 10) + '</b>，当场新造出来的 ×' + (T.shop.priceNew / 10) + (T.shop.priceNew === 10 ? '（原价）' : '') +
        '。所以同一件东西，从库存里买比让店家现做贵两成</td></tr>' +
      '<tr><td class="n">一次买多少</td><td>普通货一次最多 <b>' + T.shop.maxBuy + '</b> 件；不能叠加的物品一次最多 <b>' + T.shop.maxNonStack + '</b> 件</td></tr>' +
      (T.shop.yuanbao ? '<tr><td class="n">元宝商品</td><td>有一部分店收的是元宝（<code>me->query("yuanbao")</code>），不是钱</td></tr>' : '') +
      '</tbody></table><p class="muted">出处：<code>feature/dealer.c</code> 的 <code>do_list/do_buy</code>。</p>');

    // ---- 三条换钱的路 ----
    h += section('把东西换成钱：三条路', '<table class="verify"><thead><tr><th>方式</th><th class="n">到手</th><th>多久</th><th>适合</th><th>命令</th></tr></thead><tbody>' +
      '<tr><td><b>随身卖</b></td><td class="n">五成</td><td>立刻</td><td>便宜、没人要的东西</td><td><code>' + esc(T.sell.cmd) + ' &lt;物品id&gt;</code></td></tr>' +
      '<tr><td><b>黑市寄售</b></td><td class="n">九成</td><td>等买家，最多 ' + T.market.hours + ' 小时</td><td>值钱、有人抢的东西</td><td><code>jishou</code></td></tr>' +
      '<tr><td><b>拍卖</b></td><td class="n">九成</td><td>有人出价就成交</td><td>稀罕物、想卖高价</td><td><code>paimai</code></td></tr>' +
      '<tr><td><s>当铺</s></td><td class="n">—</td><td>—</td><td><b>走不通，见下节</b></td><td>—</td></tr>' +
      '</tbody></table>' +
      '<p class="muted">三种方式的价格都是拿物品的 <code>value</code> 当基准：随身卖直接给 <code>value×' + T.sell.percent + '%</code>；' +
      '黑市和拍卖是别人按你标价掏钱，系统从成交额里抽 ' + T.market.tax + '%（黑市）或 ' + T.auction.agency + '%（拍卖，由买家多付）。</p>');

    // ---- sellob ----
    h += section('随身卖 ' + T.sell.cmd + '：五成，图快', '<p><code>' + esc(T.sell.cmd) + ' &lt;物品id&gt;</code>，把东西按价值的 <b>' + T.sell.percent +
      '%</b> 直接换成钱，立刻到账。价值不到 ' + T.sell.minValue + ' 文的东西连这点都换不到，系统会劝你直接丢掉。</p>' +
      (T.sell.blocked.length ? '<p>这些东西卖不掉：</p><ul>' + T.sell.blocked.map((b) => '<li>' + esc(b.what) + '（<code>' + esc(b.key) + '</code>）</li>').join('') + '</ul>' : '') +
      '<p class="muted">出处：<code>cmds/usr/sellob.c</code>。有损耗的装备（<code>consistence</code>）还会按残值再打一次折。</p>');

    // ---- 当铺 ----
    const deadRooms = T.pawn.rooms;
    h += section('当铺：六个当铺里一个老板都没有', '<p><b>结论先说：别去当铺卖东西。</b>两处坏在同一件事上——</p>' +
      '<ol><li>每间当铺的 <code>set("objects")</code> 都被 <code>/* */</code> 注释掉了，房间里根本不生成掌柜。' +
      deadRooms.map((r) => RM(r.id, r.city + '·' + r.name) + (r.boss ? '' : '（无老板）')).join('、') + '，' + deadRooms.length + ' 间里活着的有 <b>' + T.pawn.alive + '</b> 间。</li>' +
      '<li>就算把掌柜请回来也没用：<code>feature/dealer.c</code> 里当铺那五个函数，函数体只有一句 <code>notify_fail</code>，' +
      '也就是说无论你拿什么过去，回的都是同一句固定话：</li></ol>' +
      '<table class="verify"><thead><tr><th>命令</th><th>本该做什么</th><th>实际回你</th></tr></thead><tbody>' +
      T.pawn.stubs.map((s) => '<tr><td><code>' + esc(s.cmd) + '</code></td><td>' + ({ pawn: '典当', redeem: '赎回', listp: '看自己当在这的东西', value: '估价', sell: '卖掉' }[s.cmd] || '') + '</td><td class="muted">' + esc(s.msg) + '</td></tr>').join('') +
      '</tbody></table>' +
      '<p>当铺里还剩 <code>' + T.pawn.still.join('</code>、<code>') + '</code> 能用（有货就能买），但那不是换钱的路。</p>' +
      '<p class="muted">实测（本地起 wasm 服，站到扬州当铺里）：<code>sell</code>、<code>pawn</code>、<code>value</code>、<code>list</code> 回的都是「什么？」，因为房间里没有 NPC 接这些命令。' +
      '对照钱庄的 <code>check</code> 有正常回答、药铺的 <code>list</code> 能列出 9 种药，说明机制本身没坏，是当铺这条线断了。</p>' +
      '<p class="muted">出处：<code>feature/dealer.c</code>、<code>d/city/dangpu.c</code> 等六间当铺的房间文件。</p>');

    // ---- 黑市 ----
    const M = T.market;
    const MLAB = { jishou: '寄售物品', jylist: '物品列表', jychakan: '看某一件的详情', jybuy: '买下', quhui: '撤回（还在自己名下时）' };
    const label = (cmd) => MLAB[cmd] || (M.labels.find((l) => l.cmd === cmd) || {}).label || cmd;
    h += section('黑市寄售：卖九成，但要等买家', '<p>地点：' + RM(M.room, '黑市') + '（扬州广场往西北）。把东西挂上去，别人用金币或元宝买走，系统抽 ' + M.tax + '%。</p>' +
      '<table class="verify"><thead><tr><th>命令</th><th>干什么</th></tr></thead><tbody>' +
      '<tr><td><code>jishou &lt;物品id&gt;</code></td><td>挂上去，会让你选「金币寄售」还是「元宝寄售」，再填价格</td></tr>' +
      '<tr><td><code>jylist &lt;类型&gt; &lt;页&gt;</code></td><td>看货：类型 ' + M.types.map((t) => esc(t)).join(' / ') + '，也可以用 ' + M.filters.map((f) => '<code>' + esc(f) + '</code>').join(' / ') + '（mine 是只看自己挂的）</td></tr>' +
      '<tr><td><code>jychakan &lt;物品id&gt;</code></td><td>看这一件的详细（谁在卖、什么价）</td></tr>' +
      '<tr><td><code>jybuy &lt;物品id&gt;</code></td><td>买下；元宝寄售扣元宝，金币寄售从身上的钱和银票里扣</td></tr>' +
      '<tr><td><code>quhui &lt;物品id&gt;</code></td><td>没人买之前撤回来</td></tr>' +
      '</tbody></table>' +
      '<table class="verify"><tbody>' +
      '<tr><td class="n">能挂几件</td><td>每人最多 <b>' + M.maxObs + '</b> 件</td></tr>' +
      '<tr><td class="n">标价范围</td><td>' + M.minPrice + ' ～ ' + w(M.maxPrice) + '。金币价按<b>两黄金</b>算（买家实际掏 <code>价×10000</code> 文），元宝价就是元宝个数</td></tr>' +
      '<tr><td class="n">挂上去要钱</td><td>托管费 <b>' + w(M.fee) + ' 文</b>（' + (M.fee / 10000) + ' 两黄金），挂的时候当场扣</td></tr>' +
      '<tr><td class="n">成交抽成</td><td>' + M.tax + '%，卖家拿剩下的 ' + (100 - M.tax) + '%；金币价进钱庄存款，元宝价进元宝余额</td></tr>' +
      '<tr><td class="n">没人买怎么办</td><td>挂满 ' + M.hours + ' 小时后自动还给你——但要<b>你在线</b>才处理：判的是 <code>find_player()</code>，人不在就跳过，等下次上线后的心跳</td></tr>' +
      '<tr><td class="n">什么不能挂</td><td>标了 <code>no_sell</code>/<code>no_give</code> 的、有主人的绑定物、<code>unique</code> 唯一物、活物，以及不是 <code>clone</code> 出来的实例（源码判文件路径里有没有 <code>#</code>）</td></tr>' +
      '<tr><td class="n">列表一页几件</td><td>' + M.page + ' 件，翻页用 <code>下一页</code></td></tr>' +
      '</tbody></table><p class="muted">出处：<code>adm/daemons/saled.c</code>、<code>d/city/heishi.c</code>。</p>');

    // ---- 拍卖 ----
    const A = T.auction;
    const hours2 = Math.round((A.maxChecks * A.idleCheck) / 60);
    h += section('拍卖行：稀罕物卖高价的地方', '<p>在交易频道里用 <code>paimai</code>：</p><table class="verify"><tbody>' +
      '<tr><td class="n">看场子</td><td><code>paimai -l</code> 看正在拍的、<code>paimai -i</code> 看规则</td></tr>' +
      '<tr><td class="n">上拍</td><td><code>paimai &lt;物品id&gt; for &lt;底价&gt; &lt;gold|silver&gt;</code></td></tr>' +
      '<tr><td class="n">加价</td><td><code>paimai &lt;物品id&gt; add &lt;加价&gt; gold</code></td></tr>' +
      '</tbody></table>' +
      '<table class="verify"><tbody>' +
      '<tr><td class="n">底价 / 加价门槛</td><td>都要 ≥ <b>' + w(A.base) + ' 文</b>（' + (A.base / 100) + ' 两白银）。源码里底价和加价是同一个门槛，help 里写的「1 两」是错的</td></tr>' +
      '<tr><td class="n">一次能拍几件</td><td>整个场子同时 ' + A.maxConcurrent + ' 件</td></tr>' +
      '<tr><td class="n">卖方保证金</td><td>底价的 <b>' + A.deposit + '%</b>，上拍时按 <code>(int)(底价/' + (A.deposit ? Math.round(100 / A.deposit) : 50) + ')</code> 扣</td></tr>' +
      '<tr><td class="n">买方付多少</td><td>成交价的 <b>110%</b>，多出来的 ' + A.agency + '% 是中介费；付不出就取消这次拍卖并记一笔违约</td></tr>' +
      '<tr><td class="n">卖方拿多少</td><td>成交价全额进钱庄存款（不上税）</td></tr>' +
      '<tr><td class="n">怎么结束</td><td>有人加价 → ' + A.idleCheck + ' 秒后再查一次；一直没人加价 → 每 ' + A.shoutEvery + ' 秒喊一次价，喊到第 ' + (A.shoutMax - 1) + ' 次还没人应就结束。全程最多 ' + A.maxChecks + ' 轮，约 ' + hours2 + ' 分钟</td></tr>' +
      '<tr><td class="n">上限</td><td>一次加价 ≤ <b>' + A.addMax + ' 两黄金</b>；底价 ≤ <b>' + A.askMax + ' 两黄金</b>；同一件东西不能重复上拍</td></tr>' +
      '<tr><td class="n">冷却</td><td>加价后 <b>' + A.cooldown + ' 秒</b>内不能再投同一件</td></tr>' +
      '<tr><td class="n">谁能拍</td><td>源码：年龄 ≥ ' + A.ageMin + '、经验 ≥ ' + A.expMin + '；还要求钱庄存款够付 <code>(出价+现价)×1.1</code></td></tr>' +
      '<tr><td class="n">违约</td><td>记 <code>discredit/&lt;物品&gt;</code>，禁拍 <b>' + A.banHours + ' 小时</b>（按违约次数累加）</td></tr>' +
      '<tr><td class="n">什么不能拍</td><td>钱、活物、尸体、骷髅、<code>no_drop</code>，价值不到 ' + A.minValue + ' 文的也不行</td></tr>' +
      '</tbody></table>' +
      (A.doc.age || A.doc.exp || A.doc.step ? '<p class="muted">和游戏里的说明对不上的地方（页面上按源码写）：说明文档说「' + A.doc.age + ' 岁以后、经验 ' + w(A.doc.exp) + ' 点有资格参与、以至少 ' + (A.doc.step / 100) + ' 两白银加价」，' +
        '源码实际是 ' + A.ageMin + ' 岁、经验 ' + A.expMin + '、门槛 ' + w(A.base) + ' 文。</p>' : '') +
      '<p class="muted">出处：<code>cmds/usr/paimai.c</code>。</p>');

    // ---- 元宝商城 ----
    h += section('元宝商城：随身买，不看时段', '<table class="verify"><tbody>' +
      '<tr><td class="n">怎么开</td><td><code>myshop</code>，或者直接 <code>myshop &lt;物品id&gt;</code></td></tr>' +
      '<tr><td class="n">卖什么</td><td>' + (T.mall.types.length ? T.mall.types.map((t) => esc(t.name)).join('、') : '—') + '（目录在 <code>' + esc(T.mall.dir) + '</code>）</td></tr>' +
      '<tr><td class="n">打折</td><td>每年 <b>' + T.mall.saleDay + ' 月 ' + T.mall.saleFrom + '–' + T.mall.saleTo + ' 日</b>全场 <b>' + T.mall.saleFix + '%</b> 价，其余时间 ' + (T.mall.saleFix === 80 ? 100 : 100) + '%</td></tr>' +
      '<tr><td class="n">一次买多少</td><td>最多 ' + T.mall.maxBuy + ' 件；不能叠加的物品一次 ' + T.mall.maxNonStack + ' 件</td></tr>' +
      (T.mall.limited ? '<tr><td class="n">限量</td><td>部分商品带 <code>max_buy</code>，卖完就下架</td></tr>' : '') +
      '</tbody></table><p class="muted">出处：<code>cmds/usr/myshop.c</code>。</p>');

    h += '<p class="muted">数据来源：<code>adm/daemons/moneyd.c</code>、<code>clone/money/*.c</code>、<code>feature/banker.c</code>、<code>feature/dealer.c</code>、' +
      '<code>cmds/usr/sellob.c</code>、<code>adm/daemons/saled.c</code>、<code>cmds/usr/paimai.c</code>、<code>cmds/usr/myshop.c</code>。</p>';
    return h;
  }

  // ---------- 奇经八脉：一条一条冲开，每穴加固定属性 ----------
  const MER_SRC = 'adm/daemons/meridiand.c + cmds/skill/beat.c';
  function meridianPage(which) {
    const M = D.mer;
    if (!M) return '<h2>经脉</h2><p class="muted">这版数据里没解析到经脉。</p>';
    const cur = M.mais.find((m) => m.name === which);
    if (cur) return meridianDetail(cur);
    const rows = M.mais.slice().sort((a, b) => b.count - a.count);
    let h = '<h2>奇经八脉</h2><div class="muted">' + M.mais.length + ' 条经脉、' + M.total + ' 个穴位。用 <code>beat 经脉 with 丹药</code> 一穴一穴往前冲，' +
      '冲开一个加固定属性，冲满再给一笔，八条全满另有奖励。下表数字全是从 <code>' + MER_SRC + '</code> 里读出来的。</div>';
    h += '<table class="verify"><thead><tr><th>经脉</th><th>加什么</th><th class="n">穴位</th><th class="n">冲满合计</th><th class="n">其中冲满奖励</th><th></th></tr></thead><tbody>' +
      rows.map((m) => '<tr><td><b>' + esc(m.name) + '</b></td><td>' + esc(m.gain) + (m.pick ? '<br><span class="muted">冲满要先选定 ' + esc(m.pick) + '</span>' : '') + '</td>' +
        '<td class="n">' + m.count + '</td><td class="n">+' + m.sum + '</td><td class="n">+' + m.full + '</td>' +
        '<td><a class="tag" href="#/meridian/' + enc(m.name) + '">穴位顺序</a></td></tr>').join('') + '</tbody></table>';
    // 门槛
    h += section('要满足什么才能冲', '<table class="verify"><tbody>' +
      '<tr><td class="n">内功</td><td>' + (M.req.force || 100) + ' 级起步，之后每通一穴再要 +10 级（' + (M.req.force || 100) + '+已通数×10）</td></tr>' +
      '<tr><td class="n">状态</td><td>气、精、内力都得在九成以上（低于 ' + (M.req.qi || 90) + '% 就冲不了）</td></tr>' +
      '<tr><td class="n">地方</td><td>只能在不能动武的房间（<code>no_fight</code>）里坐下冲，野外打不了坐</td></tr>' +
      '<tr><td class="n">丹药</td><td>必须带一颗「冲脉丹」，而且<b>品级要大于你已经通了的穴位数</b>——第 6 穴要用 10 级以上的丹</td></tr>' +
      '</tbody></table>' +
      '<p class="muted">内功不够也能硬冲：源码里是「内功低于 ' + (M.req.force || 100) + '+已通×10 <b>并且</b> 丹药品级低于 20」才拦，拿极品丹（25 级）可以绕过内功要求。</p>');
    // 成功率
    h += section('成功率怎么算', '<p>每次下坐，源码先掷 <code>random(60) &lt; 30</code>，一半的时候算「有感觉」，才真的去冲；' +
      '冲的时候基础成功率是 2 分之 198（约 1%），而且<b>同一条经脉每失败一次，下一次就好冲一点</b>（分母每次都小 3）。' +
      '前 20 次还要再折一半，所以刚开脉最磨人。</p>' +
      '<p class="muted">换句话说：失败不是白费，它会把下一次的成功率往上抬；换了经脉就重新数。</p>');
    // 丹药
    if (M.pills.length) {
      const seen = {};
      h += section('辅助丹药（needle/level 决定能冲到第几穴）', '<table><thead><tr><th>丹药</th><th class="n">品级</th><th class="n">最多冲到</th><th class="n">元宝</th><th>来源</th></tr></thead><tbody>' +
        M.pills.map((p2) => {
          const key = p2.name + p2.lvl;
          const dup = seen[key] ? ' <span class="muted">（另有同款）</span>' : '';
          seen[key] = 1;
          return '<tr><td>' + esc(p2.name) + dup + '</td><td class="n">' + p2.lvl + '</td><td class="n">第 ' + p2.lvl + ' 穴</td><td class="n">' + (p2.yuanbao || '—') + '</td><td>' + (p2.src === 'vip' ? 'VIP' : '师者商店') + '</td></tr>';
        }).join('') + '</tbody></table>' +
        '<p class="muted">品级 25 的极品丹能一路冲到第 25 穴，够通完除带脉以外的所有经脉；带脉 19 穴也用得上。</p>');
    }
    if (M.allFull) h += section('八条全通', '<p>八条经脉全部冲满，额外给 <b>内力上限 +' + M.allFull.neili + '</b>、<b>暴击 +' + M.allFull.ap + '</b>，全服广播一句长啸。</p>');
    h += '<p class="muted">数据来源：<code>' + MER_SRC + '</code>。数字是源码里的算式直接算的，不是估的。</p>';
    return h;
  }

  function meridianDetail(m) {
    const rows = m.points.map((p, i) => ({ i: i + 1, name: p, cum: m.cum[i] }));
    let h = '<h2>' + esc(m.name) + ' · ' + m.count + ' 个穴位</h2>';
    h += '<p class="muted"><a href="#/meridian">← 全部经脉</a>　加 <b>' + esc(m.gain) + '</b>' + (m.pick ? '（冲满前要先选 ' + esc(m.pick) + '）' : '') +
      '　冲满合计 <b>+' + m.sum + '</b>，其中逐穴累计 +' + m.total + '、冲满再给 +' + m.full + '。</p>';
    h += '<table><thead><tr><th class="n">第几穴</th><th>穴位</th><th class="n">这条经共加</th></tr></thead><tbody>' +
      rows.map((r) => '<tr><td class="n">' + r.i + '</td><td><b>' + esc(r.name) + '</b>穴</td><td class="n">+' + r.cum + '</td></tr>').join('') + '</tbody></table>';
    h += '<p class="muted">顺序就是源码里 <code>xuewei</code> 数组的顺序，只能按这个次序一穴一穴冲，不能跳。</p>';
    h += '<p class="muted">冲的时候：<code>beat ' + esc(m.name) + ' with 冲脉丹</code>；先 <code>beat ' + esc(m.name) + '</code> 能看到自己冲到第几穴。</p>';
    return h;
  }

  // ---------- 门派竞技场 / 华山论剑 ----------
  const WD = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];
  function jjPage() {
    const J = D.jj;
    if (!J) return '<h2>门派竞技</h2><p class="muted">这版数据里没解析到赛事。</p>';
    const rooms = J.arenas.reduce((n, x) => n + x.rooms.length, 0);
    // 源码里报名条件是「星期对、21 点、分钟 <= pre」，即 21:00 到 21:pre 最后那分，pre+1 分自动开赛
    const mm = (n) => String(n).padStart(2, '0');
    const window_ = (x) => mm(x.hour) + ':00–' + mm(x.hour) + ':' + mm(x.pre) + '（' + mm(x.hour) + ':' + mm(x.pre + 1) + ' 自动开赛）';
    const when = (x) => WD[x.day] + ' ' + window_(x);
    let h = '<h2>门派竞技</h2><div class="muted">' + J.arenas.length + ' 套门派竞技场、' + rooms + ' 间比武房。时间和门槛都写在 ' +
      '<code>include/huodong.h</code> 和 <code>include/jjenter.h</code> 里，下面照源码写。</div>';
    h += '<div class="cards2">' +
      '<div class="c2"><b>' + esc(WD[J.day] + ' ' + window_(J)) + '</b><span>报名窗口：源码判断「星期对、' + J.hour + ' 点、分钟 ≤ ' + mm(J.pre) + '」，开赛后自动进比武房</span></div>' +
      '<div class="c2"><b>' + (J.arenas[0] && J.arenas[0].age ? J.arenas[0].age + ' 岁' : '—') + ' / 经验 ' + (J.arenas[0] && J.arenas[0].exp ? (J.arenas[0].exp / 10000) + ' 万' : '—') + '</b><span>报名门槛：还必须是本门弟子</span></div>' +
      '<div class="c2"><b>离开就作废</b><span>进了竞技场再走出去，报名自动取消，得重新报</span></div>' +
      '</div>';
    h += section('每家门派一套，点名字进去看比武房', '<table><thead><tr><th>门派</th><th class="n">比武房</th><th>入口</th><th></th></tr></thead><tbody>' +
      J.arenas.map((a) => {
        const r = D.rooms && D.rooms[a.enter];
        const nm = a.group ? a.fam + '（另设一处在 /' + esc(a.dir.split('/').slice(-2).join('/')) + '）' : a.fam;
        return '<tr><td><b>' + esc(nm) + '</b></td><td class="n">' + a.rooms.length + '</td><td>' + (r ? roomLink(a.enter) : '<code>' + esc(a.enter) + '</code>') + '</td>' +
          '<td>' + (r && r.go ? goBtn(a.enter, '带我去').replace(/data-go="[^"]*"/, 'data-go="' + esc(['fly ' + r.go.fly].concat(r.go.steps, ['jjsign']).join(';')) + '"') : '<span class="muted">' + esc(a.cmd || '') + '</span>') + '</td></tr>';
      }).join('') + '</tbody></table>');
    if (J.lunjian) {
      const L = J.lunjian;
      h += section('华山论剑（全服，不分门派）', '<table class="verify"><tbody>' +
        '<tr><td class="n">报名</td><td>' + esc(WD[L.day] + ' ' + window_(L)) + '</td></tr>' +
        (L.gate ? '<tr><td class="n">限制</td><td>' + esc(L.gate) + '</td></tr>' : '') +
        (L.score ? '<tr><td class="n">奖励</td><td>' + esc(L.score) + '</td></tr>' : '') +
        '<tr><td class="n">在哪</td><td><code>' + esc(L.dir) + '</code></td></tr></tbody></table>' +
        '<p class="muted">' + (J.day === L.day ? '门派竞技和论剑都在' + WD[J.day] + '，同一晚连着打。' : '门派竞技在' + WD[J.day] + '，论剑在' + WD[L.day] + '，两晚错开。') + '两个限制：同 IP 只能一个人参赛；论剑不分门派，谁都能报。</p>');
    }
    h += '<p class="muted">这个表是照着源码推的，不是游戏里的官方时刻表；有疑问以游戏内为准。</p>';
    return h;
  }

  // ---------- help 篇章挂到门派页/武功页/物品页 ----------
  // 游戏 help 里本来就有「少林寺简介」这样的整篇介绍，之前只在帮助页按目录排着，
  // 点进少林派看不到。这里把它挂回来：门派页显示正文，武功页显示专题，物品/装备页链到系统说明。
  function helpIdxData() { return D.helpIdx || null; }
  function helpFamArts(k, isNpc) {
    const hx = helpIdxData();
    if (!hx || !hx.fam) return '';
    const es = hx.fam.filter((x) => (x.fam || []).includes(k) && !!x.isNpc === !!isNpc);
    if (!es.length) return '';
    return es.map((x) => '<div class="helpinline"><div class="muted">游戏里 <a href="#/help/' + enc(x.k) + '">help ' + esc(x.k) + '</a>　原文 ' + x.n + ' 字</div>' +
      x.para.map((pp) => '<p>' + esc(pp) + '</p>').join('') + helpItemLinks(x.para.join('')) + '</div>').join('');
  }
  function helpSkillArts(id, s) {
    const hx = helpIdxData();
    if (!hx || !hx.skill) return '';
    const es = hx.skill[id] || [];
    return es.map((x) => '<div class="helpinline"><div class="muted">游戏里的说明</div>' +
      (x.t ? '<p><b>' + esc(x.t) + '</b></p>' : '') + x.para.map((pp) => '<p>' + esc(pp) + '</p>').join('') + helpItemLinks(x.para.join('')) + '</div>').join('');
  }
  const HELP_SYS_CN = { skill: '武学体系', item: '物品与丹药秘籍', room: '房屋', life: '婚姻结义', misc: '任务与杂项' };
  // help 正文里点到的物品：正文按格子折行，先把换行去掉再找词干
  function helpItemLinks(txt, cap) {
    const map = D.itemStem;
    if (!map || !txt) return '';
    const flat = String(txt).replace(/\n/g, '');
    const hit = [];
    const seen = new Set();
    for (const [c, nm] of Object.entries(map)) if (flat.indexOf(c) >= 0 && !seen.has(nm)) { seen.add(nm); hit.push([c, nm]); }
    if (!hit.length) return '';
    return '<div class="muted">这篇里点到的东西：' + hit.slice(0, cap || 24).map(([, nm]) =>
      '<a class="tag" href="#/find/' + enc(nm) + '">' + esc(nm) + '</a>').join(' ') + (hit.length > (cap || 24) ? ' 等 ' + hit.length + ' 件' : '') + '</div>';
  }
  function helpSysLinks(sec, why) {
    const hx = helpIdxData();
    if (!hx || !hx.sys || !hx.sys[sec]) return '';
    return '<div class="muted">' + esc(why || '游戏里还有这些说明') + '：' + hx.sys[sec].map((x) => '<a class="tag" href="#/help/' + enc(x.k) + '">' + esc(x.t || x.k) + '</a>').join(' ') + '</div>';
  }

  // 门派页把「入门实测」直接摆出来：这一门到底有没有人走进去敲过 apprentice、师父回了什么
  function famProbe(famName) {
    const V = D.verify;
    if (!V || !V.items) return '';
    const rowsV = V.items.filter((x) => x.kind === '门派入门' && String(x.target).indexOf(famName + '：') === 0);
    if (!rowsV.length) return '';
    return section('入门实测（新号真的走进去敲过 apprentice）',
      '<table class="verify"><thead><tr><th>师父</th><th>结果</th><th>师父回的话 / 记下的门槛</th></tr></thead><tbody>' +
      rowsV.map((x) => '<tr><td><b>' + esc(String(x.target).split('：')[1] || '') + '</b></td><td><span class="conf ' + (x.status === 'pass' ? 'ok' : 'mid') + '">' +
        (x.status === 'pass' ? '回话了' : '部分核对') + '</span></td><td class="ev">' + esc(evText(String(x.evidence || '')).slice(0, 220)) + '</td></tr>').join('') +
      '</tbody></table>' +
      '<p class="muted">这是 <a href="#/verify?k=' + enc('门派入门') + '">实测记录</a> 里跑出来的原话，不是源码推的。</p>');
  }

  function fam(k) {
    const l = D.fams[k];
    if (!l) return notFound();
    const cmpLink = '<p><a class="btn" href="#/fams">在同名武功的对比表里看这个门派 →</a> <a class="btn" href="#/tree/' + enc(k) + '">这一门的代数图 →</a></p>';
    const ns = l.map((f) => [f, D.npcs[f]]).sort((a, b) => (genOf(a[1]) || 999) - (genOf(b[1]) || 999) || b[1].exp - a[1].exp);
    const nameN = {};
    for (const [, n] of ns) nameN[n.name] = (nameN[n.name] || 0) + 1;
    const teachList = ns.filter(([, n]) => n.teach && n.fam);
    const sks = {};
    for (const [, n] of ns) if (n.teachFn) for (const s of Object.keys(n.sk)) if (D.skills[s] && D.skills[s].enable.length) sks[s] = Math.max(sks[s] || 0, n.sk[s]);
    const npcArt = helpFamArts(k, true);
    const famArt = helpFamArts(k, false);
    const famTypo = /第$/.test(k) ? '<p class="muted">源码里 create_family 的门派名字末尾多写了一个「第」，这里照原文列出，没有自动改掉。</p>' : '';
    // 源码里还有「武当」这种和主门派「武当派」差一个字的写法，单列但给出交叉提示。
    const famNear = famTypo ? '' : Object.keys(D.fams).find((x) => x !== k && x.startsWith(k) && k.length >= 2 && (D.fams[x] || []).length > (D.fams[k] || []).length);
    const famNote = famTypo || (famNear ? '<p class="muted">源码里这家写成「' + esc(k) + '」，和「<a href="#/fam/' + enc(famNear) + '">' + esc(famNear) + '</a>」是不同的 create_family 名字，这里照原文单列。</p>' : '');
    const QF = ((D.quests && D.quests.families) || []).find((x) => x.fam === k);
    const qMaster = QF ? String(QF.file || '').replace(/\.c$/, '') : '';
    const qRoom = qMaster && D.npcs[qMaster] && (D.npcs[qMaster].at || [])[0];
    const teachTxt = teachList.length ? teachList.slice(0, 4).map(([f, n]) =>
      npcLink(f) + '（' + ((n.at || [])[0] ? roomLink(n.at[0]) : '没有固定位置') + '，教 ' + Object.keys(n.sk || {}).length + ' 门）').join('、') +
      (teachList.length > 4 ? ' 等 ' + teachList.length + ' 位' : '') : '';
    const skillIds = Object.keys(sks).sort((a, b) => sks[b] - sks[a]);
    const skillTxt = skillIds.length ? skillIds.slice(0, 10).map(skLink).join('、') + (skillIds.length > 10 ? ' 等 ' + skillIds.length + ' 门' : '') : '资料里没有本门师父的特殊武功记录';
    return '<h2>' + esc(k) + '</h2>' + famNote +
      section('游戏里的门派介绍', famArt || npcArt) +
      section('人物简介（游戏原文）', famArt && npcArt ? npcArt : '') +
      section('从入门到出师', '<ol class="plainlist">' +
        '<li><b>拜师</b>：' + (teachTxt ? teachTxt + '。点师父页看「拜师条件」和差什么。' : '本门没有能收徒的 NPC，玩家无法通过正常拜师入门。') + '</li>' +
        '<li><b>学艺</b>：' + skillTxt + '；请教花潜能，读书和打坐见<a href="#/train">修炼</a>。</li>' +
        '<li><b>师门任务</b>：' + (QF ? '在' + (qRoom ? roomLink(qRoom) + ' ' : '') + '找' + (D.npcs[qMaster] ? npcLink(qMaster) : esc(qMaster)) + '领；奖励、分段和连续加成见<a href="#/shimen">师门任务</a>。' : '本版没有这个门派的师门任务记录；已列出的门派见<a href="#/shimen">师门任务</a>。') + '</li>' +
        '<li><b>出师／离开</b>：按规矩向师父 <code>detach</code>（再输一次确认）会追回本门秘学；直接改拜别派师父算判师，<b>威望清零</b>，而且每判师一次，能请教到的武功上限再降 2 级。三种代价见<a href="#/school">师徒</a>。</li>' +
        '<li><b>同门互助</b>：同门可以 <code>assist</code> 帮对方做师门任务；对方 <code>right</code> 同意后加入队伍，最多 12 人。见<a href="#/shimen">师门任务 · assist</a>。</li>' +
        '</ol>') +
      section('门派武功（师父会的特殊武功）', Object.keys(sks).length ? '<div class="tags">' + Object.keys(sks).sort((a, b) => sks[b] - sks[a]).map((s) => skLink(s).replace('<a ', '<a class="tag" ')).join('') + '</div>' : '') +
      section('人物（按辈分）', rows(ns.map(([f, n]) => row('#/npc/' + enc(f), n.name, genLabel(n) + (nameN[n.name] > 1 && n.title ? ' · ' + esc(n.title) : '') + (n.rand ? ' · 名字随机' : '') + (n.teach ? ' · 收徒' : ''), whereText(f, roomLabel) || '没有固定位置')))) +
      famProbe(k) +
      cmpLink +
      section('入门', '<div class="muted">点师父那一行进去，能看到拜师条件、「差的条件怎么补」和「去拜师」。' +
        '下面这些门槛是不是真的拦人，看 <a href="#/verify?k=' + enc('门派入门') + '">实测记录里的「门派入门」</a>：让新号走到师父屋里敲 <code>apprentice</code>，师父回话就是活证据。</div>' +
        rows(teachList.map(([f, n]) => row('#/npc/' + enc(f), n.name, n.at[0] ? roomLabel(n.at[0]) : '', (n.sk ? '教 ' + Object.keys(n.sk).length + ' 门' : ''))))) +
      '<p><a class="backlink" href="#/fams">← 回门派一览（含各门派横向对比）</a></p>';
  }

  // ---------- 一个房间的「带我去」小按钮 ----------
  function goBtn(f, label) {
    const r = D.rooms[f];
    if (!r || !r.go) return '';
    const cmds = ['fly ' + r.go.fly].concat(r.go.steps);
    return '<button class="mini" data-file="' + esc(f) + '" data-go="' + esc(cmds.join(';')) + '">' + (label || '带我去') + '</button>';
  }
  const esc_a = (s) => String(s == null ? '' : s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

  // ---------- 寻物：反向索引（我要 X，去哪儿弄到） ----------
  // 和搜索的区别：搜索是「名字里有没有这个词」，寻物是「按用途找东西、找能教你的人、找卖货的人」。
  const VALUED = /要求|需要|需|至少|不足|需要经验|aren|经验/;
  // 一本书的硬门槛：读它要的经验（min/max 是能读到的等级区间，不是门槛）
  function bookReqs(it) {
    const b = it.book;
    if (!b) return [];
    const out = [];
    if (b.exp) out.push({ k: 'exp', v: b.exp, t: '要经验 ' + b.exp.toLocaleString() });
    return out;
  }
  // 同一类书按「同一门武功、同一区间」合并成一组，避免 152 本书铺成几百行
  function bookGroups(pool) {
    const g = new Map();
    for (const [k, it] of pool) {
      if (!it.book) continue;
      const key = it.book.s + '|' + it.book.min + '|' + it.book.max;
      if (!g.has(key)) g.set(key, { sk: it.book.s, min: it.book.min, max: it.book.max, books: [], reqs: bookReqs(it) });
      g.get(key).books.push(k);
    }
    return [...g.values()].sort((a, b) => skName(a.sk).localeCompare(skName(b.sk), 'zh') || a.min - b.min);
  }
  function teachersFor(sk, pool) {
    const s = D.skills[sk];
    if (!s) return [];
    const ns = [];
    for (const [f, lv] of s.teach) { const n = D.npcs[f]; if (!n || !n.at.length) continue; ns.push({ f, n, lv }); }
    // 本门、条件少的排前面；等级高的排前面
    ns.sort((a, b) => (a.n.lt === 1 ? 0 : 1) - (b.n.lt === 1 ? 0 : 1) || b.lv - a.lv);
    return ns;
  }
  function itemStat(i) {
    const bits = [];
    if (i.dmg && (i.dmg[0] || i.dmg[1])) bits.push('伤害 ' + (i.dmg[1] ? i.dmg[0] + '–' + i.dmg[1] : i.dmg[0]));
    if (i.arm) bits.push('防御 ' + i.arm);
    if (i.book) bits.push(i.book.min + '→' + i.book.max + ' 级');
    if (i.food) bits.push('管饱 ' + i.food);
    if (i.water) bits.push('解渴 ' + i.water);
    if (i.value) bits.push('值 ' + i.value);
    return bits.join(' · ');
  }
  function findWho(e) {
    return '<div class="who">' + npcLink(e.f) + ' <span class="muted">卖</span> ' + esc(e.n.sell && e.n.sell.length ? e.n.sell.length + ' 样' : '') +
      '<br><span class="muted">' + (e.n.at[0] ? roomLabel(e.n.at[0]) : '不知在哪') + '</span></div>';
  }
  // 找不到固定来源时，把随机来源也算上；只写「—」会让人以为游戏里拿不到。
  const itemRandomSource = (k, i) => {
    if ((i.randFound || []).length) return { label: '随机刷出', room: i.randFound[0], n: i.randFound.length };
    const rr = randRoomsOf(k);
    if (rr.length) return { label: '随机产出', room: rr[0], n: rr.length };
    if (i.randNpc) {
      const g = Object.entries(D.npcs).find(([, n]) => (n.randGives || []).includes(k));
      return { label: '随机给', npc: g ? g[0] : '', room: g ? (atOf(g[0]) || randAtOf(g[0])[0] || '') : '', n: 1 };
    }
    return null;
  };
  function supplier(f, kind, page) {
    let pool = Object.entries(D.items);
    let title = '', list = null, more = null;
    const top = '<div class="chips">' + [['', '按用途'], ['book', '秘籍'], ['weapon', '武器'], ['armor', '防具'], ['food', '吃喝'], ['loot', '掉落'], ['ground', '地上'], ['seller', '商人']]
      .map(([v, t]) => '<a class="' + (v === kind ? 'on' : '') + '" href="#/find' + (v ? '/' + v : '') + '">' + t + '</a>').join('') + '</div>';
    if (kind === 'book') {
      title = '秘籍：按武功排';
      pool = pool.filter(([, i]) => i.book);
      list = bookGroups(pool).map((g) => ({ href: kind && g.books.length ? null : null, g }));
    } else if (kind === 'weapon') {
      title = '武器：按伤害排';
      // 伤害区间：普通打法看最大值，蓄力看第二档；区间越宽越有意思，宽的排前面
      pool = pool.filter(([, i]) => i.dmg && (i.dmg[0] || i.dmg[1]));
      pool.sort((a, b) => Math.max(b[1].dmg[0], b[1].dmg[1]) - Math.max(a[1].dmg[0], a[1].dmg[1]) || b[1].value - a[1].value);
    } else if (kind === 'armor') {
      title = '防具：按防御排';
      pool = pool.filter(([, i]) => i.ap && i.arm);
      pool.sort((a, b) => b[1].arm - a[1].arm || b[1].value - a[1].value);
    } else if (kind === 'food') {
      title = '吃喝：按管饱排';
      pool = pool.filter(([, i]) => i.food || i.water);
      pool.sort((a, b) => (b[1].food + b[1].water * 40) - (a[1].food + a[1].water * 40));
    } else if (kind === 'loot') {
      title = '掉落：打谁能拿到什么';
      pool = pool.filter(([, i]) => i.drop && i.drop.length);
      pool.sort((a, b) => b[1].drop.length - a[1].drop.length || b[1].value - a[1].value);
    } else if (kind === 'ground') {
      const es = Object.entries(D.items).filter(([, i]) => i.found.length).sort((a, b) => b[1].found.length - a[1].found.length);
      const esR = Object.entries(D.items).filter(([, i]) => !i.found.length && (i.randFound || []).length)
        .sort((a, b) => b[1].randFound.length - a[1].randFound.length || a[1].name.localeCompare(b[1].name, 'zh'));
      const byReg = new Map();
      for (const e of es) {
        const rg = regionOf(e[1].found[0]);
        if (!byReg.has(rg)) byReg.set(rg, []);
        byReg.get(rg).push(e);
      }
      const groups = [...byReg].sort((a, b) => b[1].length - a[1].length);
      const randTable = esR.length ? '<h3>随机刷出 <span class="muted">' + esR.length + ' 样</span></h3>' +
        '<div class="muted">这些物品在特定房间每次加载时从名单里随机取，不保证每次都有；完整名单见物品页的「在这些房间随机刷出」。</div>' +
        '<table class="find">' + esR.map(([f, i]) => '<tr><td>' + itemLink(f) + '</td><td>' + roomLink(i.randFound[0]) +
          (i.randFound.length > 1 ? ' 等 ' + i.randFound.length + ' 间' : '') + '</td><td class="n">' + (i.value ? i.value : '—') + '</td><td>' +
          nearText(near(i.randFound[0])) + '</td><td>' + goBtn(i.randFound[0], '去') + '</td></tr>').join('') + '</table>' : '';
      return '<h2>寻物</h2>' + top + '<div class="muted">' + es.length + ' 样东西是固定丢在地上的，按所在地分' +
        (esR.length ? '；另有 ' + esR.length + ' 样只在某些房间随机刷出，见下表' : '') + '。</div>' +
        groups.map(([rg, arr]) => '<h3>' + esc(regionName(rg)) + ' <span class="muted">' + arr.length + ' 样</span></h3>' +
          '<table class="find">' + arr.map(([f, i]) => '<tr><td>' + itemLink(f) + '</td><td>' + roomLink(i.found[0]) + '</td>' +
            '<td class="n">' + (i.value ? i.value : '—') + '</td><td>' + nearText(near(i.found[0])) + '</td>' +
            '<td>' + goBtn(i.found[0], '去') + '</td></tr>').join('') + '</table>').join('') + randTable;
    } else if (kind === 'seller') {
      const es = Object.entries(D.npcs).filter(([, n]) => n.sell.length && n.at.length);
      es.sort((a, b) => b[1].sell.length - a[1].sell.length);
      const byReg = new Map();
      for (const e of es) {
        const rg = regionOf(e[1].at[0]);
        if (!byReg.has(rg)) byReg.set(rg, []);
        byReg.get(rg).push(e);
      }
      const groups = [...byReg].sort((a, b) => b[1].length - a[1].length);
      const noAt = Object.values(D.npcs).filter((n) => n.sell.length && !n.at.length).length;
      return '<h2>寻物</h2>' + top + '<div class="muted">' + es.length + ' 个卖货的人，按所在地方分组；点「去」直接带路。' +
        (noAt ? '另有 ' + noAt + ' 个商人没有固定位置，货单见 <a href="#/shops">商店页</a>。' : '') +
        '<span class="chips" style="margin-left:8px">' + groups.slice(0, 8).map(([rg, arr]) => '<a href="#reg-' + esc(rg) + '">' + esc(regionName(rg)) + ' ' + arr.length + '</a>').join('') + '</span></div>' +
        groups.map(([rg, arr]) => '<h3 id="reg-' + esc(rg) + '">' + esc(regionName(rg)) + ' <span class="muted">' + arr.length + ' 人</span></h3>' +
          '<table class="find">' + arr.map(([f, n]) => '<tr><td>' + npcLink(f) + '</td><td>' + roomLink(n.at[0]) + '</td>' +
            '<td class="n">' + n.sell.length + ' 样</td>' +
            '<td>' + (n.sell.slice(0, 3).map(itemName).join('、') || '') + (n.sell.length > 3 ? '…' : '') + '</td>' +
            '<td>' + goBtn(n.at[0], '去') + '</td></tr>').join('') + '</table>').join('');
    } else {
      // 默认：按用途找
      return supplyStart();
    }
    const P = 40, end = Math.min(pool.length, (page + 1) * P);
    let body = '';
    if (list && list.some((x) => x.g)) {
      const P2 = 24, end2 = Math.min(list.length, (page + 1) * P2);
      const more = list.length > end2 ? '<a class="more" href="#/find/book?p=' + (page + 1) + '">再看 ' + Math.min(P2, list.length - end2) + ' 类…</a>' : '';
      body = '<div class="booklist">' + list.slice(0, end2).map(({ g }) => {
        const sell = new Map();
        for (const b of g.books) for (const n of D.items[b].sold) sell.set(n, (sell.get(n) || 0) + 1);
        const found = new Set(); for (const b of g.books) for (const r of D.items[b].found) found.add(r);
        const randFound = new Set(); for (const b of g.books) for (const r of (D.items[b].randFound || [])) randFound.add(r);
        const randProd = new Set(); for (const b of g.books) for (const r of randRoomsOf(b)) randProd.add(r);
        const randGive = g.books.some((b) => D.items[b].randNpc);
        const carry = new Set(); for (const b of g.books) for (const n of D.items[b].carried) carry.add(n);
        const drop = new Set(); for (const b of g.books) for (const n of (D.items[b].drop || [])) drop.add(n);
        const tr = teachersFor(g.sk);
        const acts = [];
        for (const [n] of [...sell].slice(0, 2)) acts.push(['卖', n, atOf(n) || randAtOf(n)[0], !atOf(n) && randAtOf(n).length > 0]);
        for (const e of tr.slice(0, 2)) acts.push(['教', e.f, e.n.at[0], false]);
        return '<div class="bookrow"><div class="bh"><a href="#/skill/' + enc(g.sk) + '"><b>' + esc(skName(g.sk)) + '</b></a>' +
          '<span class="r">' + g.min + '→' + g.max + ' 级 · 共 ' + g.books.length + ' 本</span></div>' +
          (g.reqs.length ? '<div class="muted">要练到：' + g.reqs.map((r) => esc(r.t)).join(' · ') + '</div>' : '') +
          '<div class="muted">《' + g.books.map((b) => esc(itemName(b))).slice(0, 3).join('》《') + '》' + (g.books.length > 3 ? ' 等' : '') + '</div>' +
          '<div class="list">' +
          acts.map(([what, who, at, rand]) => '<div><span class="from">' + what + '</span><span class="n">' + npcLink(who) + ' <span class="from">' +
            (at ? (rand ? '随机刷新：' : '') + esc(roomLabel(at).split('·')[1] || roomLabel(at)) : '') + '</span></span><span class="acts">' + (at ? goBtn(at, '去') : '') + '</span></div>').join('') +
          (found.size ? '<div><span class="from">地上</span><span class="n">' + [...found].slice(0, 2).map((f) => roomLink(f)).join('、') + '</span><span class="acts"></span></div>' : '') +
          (randFound.size ? '<div><span class="from">随机</span><span class="n">' + [...randFound].slice(0, 2).map((f) => roomLink(f)).join('、') + (randFound.size > 2 ? ' 等 ' + randFound.size + ' 间' : '') + ' 随机刷出</span><span class="acts"></span></div>' : '') +
          (randProd.size ? '<div><span class="from">随机</span><span class="n">' + [...randProd].slice(0, 2).map((f) => roomLink(f)).join('、') + (randProd.size > 2 ? ' 等 ' + randProd.size + ' 间' : '') + ' 随机产出</span><span class="acts"></span></div>' : '') +
          (randGive ? '<div><span class="from">随机</span><span class="n muted">有人会随机给，看物品页</span><span class="acts"></span></div>' : '') +
          (carry.size ? '<div><span class="from">身上</span><span class="n muted">' + carry.size + ' 个人带着</span><span class="acts"></span></div>' : '') +
          (drop.size ? (() => { const d0 = [...drop][0], dat = atOf(d0) || randAtOf(d0)[0]; return '<div><span class="from">掉</span><span class="n">' + [...drop].slice(0, 2).map((n) => npcLink(n)).join('、') + (atOf(d0) || !randAtOf(d0).length ? '' : '<span class="muted">（随机刷新）</span>') + '</span><span class="acts">' +
            (dat ? goBtn(dat, '去') : '') + '</span></div>'; })() : '') +
          (!sell.size && !found.size && !carry.size && !tr.length && !randFound.size && !randProd.size && !randGive ? '<div><span class="from">—</span><span class="n muted">没找到固定途径</span><span class="acts"></span></div>' : '') +
          '</div></div>';
      }).join('') + '</div>' + more;
      return '<h2>寻物</h2>' + top + '<div class="muted">' + esc(title) + '（共 ' + list.length + ' 类）；点「去」直接带路。</div>' + body;
    }
    if (list && list[0] && list[0].npc) {
      body = '<table class="find">' + list.slice(0, end).map((e) => {
        const at = atOf(e.npc) || randAtOf(e.npc)[0], rand = !atOf(e.npc) && randAtOf(e.npc).length > 0;
        return '<tr><td>' + npcLink(e.npc) + '</td><td>' + (at ? (rand ? '<span class="muted">随机刷新：</span>' : '') + roomLink(at) : '') + '</td><td class="n">' + e.n.sell.slice(0, 3).map(itemName).join('、') + ' 等 ' + e.n.sell.length + ' 样</td><td>' + (at ? goBtn(at, '去') : '') + '</td></tr>';
      }).join('') + '</table>';
    } else {
      body = '<table class="find">' + pool.slice(0, end).map(([k, i]) => {
        const dropN = i.drop && i.drop.length ? i.drop[0] : '';
        const rnd = !i.sold.length && !dropN && !i.found.length ? itemRandomSource(k, i) : null;
        const pickAt = (x) => atOf(x) || randAtOf(x)[0];
        const at = i.sold.length ? pickAt(i.sold[0]) : dropN ? pickAt(dropN) : i.found[0] || (rnd ? (rnd.npc ? pickAt(rnd.npc) : rnd.room) : '');
        const src = i.sold.length ? npcLink(i.sold[0]) + ' 卖' + (atOf(i.sold[0]) || !randAtOf(i.sold[0]).length ? '' : '（随机刷新）')
          : dropN ? npcLink(dropN) + ' 会掉' + (atOf(dropN) || !randAtOf(dropN).length ? '' : '（随机刷新）')
          : i.found.length ? roomLink(i.found[0]) + ' 地上'
          : rnd && rnd.label === '随机给' && rnd.npc ? npcLink(rnd.npc) + ' 随机给'
          : rnd && rnd.room ? roomLink(rnd.room) + (rnd.n > 1 ? ' 等 ' + rnd.n + ' 间 ' : ' ') + rnd.label
          : rnd ? '<span class="muted">' + rnd.label + '</span>'
          : '<span class="muted">—</span>';
        return '<tr><td>' + itemLink(k) + '</td><td class="n">' + esc(itemStat(i)) + '</td>' +
          '<td>' + src + '</td>' +
          '<td>' + (at ? goBtn(at, '去') : '') + '</td></tr>';
      }).join('') + '</table>' + (end < pool.length ? '<a class="more" href="#/find/' + enc(kind) + '?p=' + (page + 1) + '">更多…</a>' : '');
    }
    return '<h2>寻物</h2>' + top + '<div class="muted">' + esc(title) + '（' + pool.length + ' 件）</div>' + body;
  }
  // 寻物首页：按用途给入口（这门武功去哪学/哪买书，这档兵器哪里弄）
  function supplyStart() {
    const books = bookGroups(Object.entries(D.items)).length;
    const sellers = Object.values(D.npcs).filter((n) => n.sell.length && n.at.length).length;
    return '<h2>寻物</h2>' +
      '<div class="cards2">' +
      '<a class="c2" href="#/find/book"><b>秘籍 ' + books + ' 类</b><span>按武功和等级排，标出处和能带的师父</span></a>' +
      '<a class="c2" href="#/find/weapon"><b>武器 ' + Object.values(D.items).filter((i) => i.dmg && (i.dmg[0] || i.dmg[1])).length + '</b><span>按伤害排，能打到哪一档一目了然</span></a>' +
      '<a class="c2" href="#/find/armor"><b>防具 ' + Object.values(D.items).filter((i) => i.arm).length + '</b><span>按防御排</span></a>' +
      '<a class="c2" href="#/find/food"><b>吃喝</b><span>哪里能买到管饱的</span></a>' +
      '<a class="c2" href="#/find/loot"><b>掉落 ' + Object.values(D.items).filter((i) => i.drop && i.drop.length).length + '</b><span>打谁会掉什么东西，猎手的目标表</span></a>' +
      '<a class="c2" href="#/find/seller"><b>商人 ' + sellers + '</b><span>谁卖什么，一点就带路</span></a>' +
      '</div>' +
      '<div class="muted">想按名字找东西，用上面的搜索框；想按「我要什么用」找，从这里进。同一个条目里都会给「带我去」。</div>' +
      '<h3>热门秘籍（按江湖上师父最多的排）</h3>' +
      bookGroups(Object.entries(D.items)).sort((a, b) => teachersFor(b.sk).length - teachersFor(a.sk).length).slice(0, 12).map((g) =>
        '<a class="row" href="#/find/book"><b>' + esc(skName(g.sk)) + '</b><span class="s">' + g.min + '→' + g.max + ' 级 · ' +
        teachersFor(g.sk).length + ' 位师父 · ' + g.books.length + ' 本</span></a>').join('');
  }

  // ---------- 路程：从各城落脚点走过去的步数（房间图 BFS，只用来排序/显示远近） ----------
  // 方向 → 画图/算距离用的偏移。上下楼、进出、斜上斜下都算一步，只是不挪格子；
  // 八卦（乾坎艮震巽离坤兑）和 leitai 这类特殊门也认一步，否则一整片房间会被判成「走不到」
  const ROADD = {
    north: [0, -1], northeast: [1, -1], east: [1, 0], southeast: [1, 1],
    south: [0, 1], southwest: [-1, 1], west: [-1, 0], northwest: [-1, -1],
    northup: [0, -1], southup: [0, 1], eastup: [1, 0], westup: [-1, 0],
    northdown: [0, -1], southdown: [0, 1], eastdown: [1, 0], westdown: [-1, 0],
    up: [0, 0], down: [0, 0], enter: [0, 0], out: [0, 0],
    乾: [-1, -1], 坎: [0, -1], 艮: [1, -1], 震: [1, 0], 巽: [1, 1], 离: [0, 1], 坤: [-1, 1], 兑: [-1, 0],
  };
  const dirv = (d) => ROADD[d] || [0, 0];
  let RD = null;
  const road = () => {
    if (RD) return RD;
    RD = [];
    for (const p of D.fly) {
      const dist = new Map([[p.room, 0]]);
      const q = [p.room];
      for (let i = 0; i < q.length; i++) {
        const c = q[i];
        const r = D.rooms[c];
        if (!r) continue;
        const out = [];
        for (const [d, t] of Object.entries(r.e || {})) out.push([t, dirv(d)]);
        for (const x of r.x || []) if (!(r.e || {})[x.t]) out.push([x.t, dirv(x.d)]);
        for (const [t, v] of out) if (D.rooms[t] && !dist.has(t) && dist.get(c) < 400) { dist.set(t, dist.get(c) + 1); q.push(t); }
      }
      // 飞行点的代号（xd、hj…）和区域目录名不一样，靠 flyOf 反查一座城来称呼
      const rk = Object.keys(D.flyOf || {}).find((k) => D.flyOf[k] && D.flyOf[k].fly === p.key);
      RD.push({ key: p.key, name: regionName(rk || p.key), dist });
    }
    return RD;
  };
  // 从最近的一个落脚点走过去要多少步、从哪座城出发
  const near = (f) => {
    // 多个落脚点都能走到时，取步数最少的那个（不然会显示成「扬州 30 步」，其实大雪山就在旁边）
    let best = null;
    for (const r of road()) {
      if (!r.dist.has(f)) continue;
      const n = r.dist.get(f);
      if (!best || n < best.n) best = { key: r.key, name: r.name, n };
    }
    return best;
  };
  const nearText = (e) => (e ? e.name + ' ' + e.n + ' 步' : '走不到');
  const nearSort = (a, b) => (a.e ? a.e.n : 9999) - (b.e ? b.e.n : 9999);
  // 无向连通块：用来把「走不到」的房间按块归类（同一块多半是同一个副本/场景）
  let GR = null;
  const graph = () => {
    if (GR) return GR;
    const R = D.rooms, ids = Object.keys(R);
    const adj = new Map(ids.map((f) => [f, new Set()]));
    const join = (a, b) => { if (R[a] && R[b] && a !== b) { adj.get(a).add(b); adj.get(b).add(a); } };
    for (const f of ids) {
      const r = R[f];
      for (const t of Object.values(r.e || {})) join(f, t);
      for (const x of r.x || []) join(f, x.t);
    }
    const comp = new Map(), comps = [];
    for (const from of ids) {
      if (comp.has(from)) continue;
      const c = comps.length, list = [from], q = [from];
      comp.set(from, c);
      for (let i = 0; i < q.length; i++) for (const t of adj.get(q[i])) if (!comp.has(t)) { comp.set(t, c); q.push(t); list.push(t); }
      comps.push(list);
    }
    GR = { adj, comp, comps, region: (f) => regionOf(f) };
    return GR;
  };

  // ---------- 门派：一览 + 怎么入门 + 比拼 ----------
  // 掌门/核心：头衔里带本派名字的「帮主/教主/掌门…」优先；否则按代数（排除生成 NPC）再看经验。
  // 耶律齐的「全真教第二代弟子 丐帮帮主」不能被当成全真掌门。
  const famLead = (k, ns) => {
    const kk = k.replace(/第$/, '');
    const titled = ns.find((n) => {
      const t = n.title || '';
      const m = LEAD_RE.exec(t);
      if (!m) return false;
      const head = t.slice(0, m.index);
      const other = Object.keys(D.fams).find((f) => f !== kk && f.length > 1 && head.includes(f));
      return head.includes(kk) && !other;
    });
    return titled ||
      ns.filter((n) => n.exp && n.fam && n.fam.g > 0).sort((a, b) => a.fam.g - b.fam.g || b.exp - a.exp)[0] ||
      // 只有生成路人的门派不硬指一个「掌门/核心」：名字每次进游戏都换，点不出人物。
      ns.filter((n) => !n.rand).sort((a, b) => (b.exp || 0) - (a.exp || 0))[0] ||
      null;
  };
  function famStats(k) {
    const l = D.fams[k] || [];
    const ns = l.map((f) => D.npcs[f]).filter(Boolean);
    const teach = l.filter((f) => D.npcs[f] && D.npcs[f].teach);
    // 门派武功按「会教本门的人」算：只拒绝收徒的长辈也能教同门，不等于门派没武功。
    const sks = new Map();
    for (const n of ns) if (n.teachFn) for (const [s, lv] of Object.entries(n.sk)) if (D.skills[s] && D.skills[s].enable.length) sks.set(s, Math.max(sks.get(s) || 0, lv));
    const top = famLead(k, ns);
    const gens = ns.map((n) => n.fam.g).filter((g) => g > 0).sort((a, b) => a - b);
    // 正邪：门人的 shen_type 立场；战力：经验最高的几位（掌门常常才几万经验，名下弟子才是真打手）
    let shen = 0;
    for (const n of ns) if (n.shen > 0) shen++; else if (n.shen < 0) shen--;
    const byExp = ns.filter((n) => n.exp).sort((a, b) => b.exp - a.exp).slice(0, 3);
    const power = byExp.reduce((a, n) => a + n.exp, 0);
    return { k, n: ns.length, teach: teach.length, skills: sks, top, gen: gens, shen, byExp, power,
      rooms: new Set(ns.flatMap((n) => n.at.map((f) => f.split('/').slice(0, 3).join('/')))) };
  }
  function famOverview() {
    const all = Object.keys(D.fams).map(famStats).sort((a, b) => b.teach - a.teach || b.n - a.n);
    const maxExp = Math.max(...all.map((f) => (f.top ? f.top.exp : 0)), 1);
    return '<h2>门派</h2><div class="muted">按人数（含能收徒的师父数）排；点进去看入门路线和武功。</div>' +
      '<div class="famgrid">' + all.map((f) => {
        const pct = Math.round(((f.top ? f.top.exp : 0) / maxExp) * 100);
        return '<a class="famcard" href="#/fam/' + enc(f.k) + '"><b>' + esc(f.k) + '</b>' +
          '<span class="s">' + f.n + ' 人 · ' + f.teach + ' 位收徒 · ' + f.skills.size + ' 门武功</span>' +
          '<span class="bar"><i style="width:' + Math.max(4, pct) + '%"></i></span>' +
          '<span class="s">掌门/核心 ' + (f.top ? esc(f.top.name) : '—') + (f.top ? ' · ' + expText(f.top) : '') + (f.top && f.top.rand ? '（名字随机）' : '') + '</span></a>';
      }).join('') + '</div>' +
      '<h3>门派势力</h3>' + famPower() +
      '<h3>门派对比（同名武功：哪个门派的师父教得最高）</h3>' + famCompare() +
      '<h3>武功重叠</h3>' + famOverlap();
  }
  // 势力：战力前三、正邪、人数；正邪用「正/邪」标记，看不出倾向的不标
  function famPower() {
    const all = Object.keys(D.fams).map(famStats);
    const maxP = Math.max(...all.map((f) => f.power), 1);
    const rows = all.slice().sort((a, b) => b.power - a.power).map((f) => {
      const tone = f.shen > f.n * 0.3 ? '<b class="ok">正</b>' : f.shen < -f.n * 0.3 ? '<b class="no">邪</b>' : '<span class="muted">中立</span>';
      return '<tr><td>' + link('fam', f.k, f.k) + '</td><td class="n">' + tone + '</td>' +
        '<td class="n">' + f.n + ' 人 · ' + f.teach + ' 收徒</td>' +
        '<td><span class="powerbar"><i style="width:' + Math.max(3, Math.round(f.power * 100 / maxP)) + '%"></i></span></td>' +
        '<td class="n">' + (f.byExp[0] ? esc(f.byExp[0].name) + ' ' + expText(f.byExp[0]) + (f.byExp[0].rand ? '（名字随机）' : '') : '—') + '</td></tr>';
    }).join('');
    return '<p class="muted">战力 = 门下经验最高的三位加起来（随机生成的按本次抓取值算）；正邪按门人的立场（<code>shen_type</code>）投票，看不出倾向的算中立。</p>' +
      '<p class="muted">头号人物按经验取。名字不固定的生成人物不计入门派名单，所以不会出现在这里。</p>' +
      '<table class="fam-power"><tr><td>门派</td><td class="n">立场</td><td class="n">规模</td><td></td><td class="n">头号人物</td></tr>' + rows + '</table>';
  }
  // 两个门派的武功重叠：能一起练的有多少
  function famOverlap() {
    const all = Object.keys(D.fams).map(famStats).filter((f) => f.skills.size);
    const top = all.slice().sort((a, b) => b.skills.size - a.skills.size).slice(0, 12);
    const cell = (a, b) => {
      if (a === b) return '<span class="muted">—</span>';
      let same = 0;
      for (const k of a.skills.keys()) if (b.skills.has(k)) same++;
      return same ? String(same) : '<span class="muted">0</span>';
    };
    return '<p class="muted">表的数字是两个门派「都能教」的武功数；想转派还留着功夫的话，挑重叠多的。</p>' +
      '<div class="cmpwrap"><table class="cmp"><tr><td></td>' + top.map((f) => '<th>' + link('fam', f.k, f.k) + '</th>').join('') + '</tr>' +
      top.map((a) => '<tr><th>' + link('fam', a.k, a.k) + '</th>' + top.map((b) => '<td class="c">' + cell(a, b) + '</td>').join('') + '</tr>').join('') +
      '</table></div>';
  }
  // 门派对比：同一门武功，哪个门派的师父教得最高（颜色深浅代替表格，手机上也能看）
  function famCompare() {
    const fs = Object.keys(D.fams).map(famStats).sort((a, b) => b.teach - a.teach || b.n - a.n);
    const bySkill = new Map();
    for (const f of fs) for (const [s, lv] of f.skills) {
      if (!bySkill.has(s)) bySkill.set(s, new Map());
      bySkill.get(s).set(f.k, lv);
    }
    // 每一格背后那个「教得最高的师父」，点格直接跳过去
    const bestWho = new Map();
    for (const [sk, skd] of Object.entries(D.skills)) {
      for (const [f, lv] of skd.teach) {
        const n = D.npcs[f];
        if (!n || !n.fam) continue;
        const k = n.fam.n + '|' + sk;
        const cur = bestWho.get(k);
        if (!cur || lv > cur.lv) bestWho.set(k, { f, lv });
      }
    }
    const cols = [...bySkill].filter(([, m]) => m.size >= 3).sort((a, b) => b[1].size - a[1].size).slice(0, 14);
    const top = Math.max(...cols.flatMap(([, m]) => [...m.values()]), 1);
    const ncol = cols.length + 1;
    return '<div class="cmp" style="grid-template-columns:repeat(' + ncol + ',minmax(38px,max-content))">' +
      '<div class="h"></div>' + cols.map(([s]) => '<div class="h" title="' + esc_a(skName(s)) + '">' + esc(skName(s).slice(0, 4)) + '</div>').join('') +
      fs.slice(0, 20).map((f) => '<div class="r"><a href="#/fam/' + enc(f.k) + '">' + esc(f.k) + '</a></div>' + cols.map(([s, m]) => {
        const lv = m.get(f.k);
        const st = lv ? (lv / top) : 0;
        const bg = lv ? ' style="background:rgba(106,170,255,' + (0.10 + 0.62 * st).toFixed(2) + ')"' : '';
        const who = bestWho.get(f.k + '|' + s);
        const tip = f.k + ' · ' + skName(s) + '：' + (lv ? lv + ' 级' + (who ? '（' + (D.npcs[who.f] || {}).name + '）' : '') : '不教');
        if (!lv) return '<div class="c na" title="' + esc_a(tip) + '">·</div>';
        return '<a class="c' + (lv ? '' : ' na') + '"' + bg + ' href="' + (who ? '#/npc/' + enc(who.f) : '#/skill/' + enc(s)) + '" title="' + esc_a(tip + ' · 点这里看这位师父') + '">' + lv + '</a>';
      }).join('')).join('') + '</div><div class="muted">颜色越亮表示该门派教这门武功教得越高；点格子直接跳到教得最高的那位师父。</div>';
  }

  // ---------- 江湖全景图 ----------
  // 布局由 web/wiki/atlas.mjs 离线算好（构建时写 <game>.atlas.json，几十 KB）：
  // 每个区域一块「岛」，岛上每块地是一个房间，相邻的格子就是游戏里能直接走过去的两个房间。
  let AT = null, AT_ERR = null;
  function loadAtlas(done) {
    if (AT) return done();
    fetch(enc(game) + '.atlas.json').then((r) => { if (!r.ok) throw new Error(r.status); return r.json(); }).then((d) => { AT = d; done(); })
      .catch((e) => { AT_ERR = e.message; done(); });
  }
  const TERN = { g: '草原', p: '平原', d: '沙漠', s: '雪地', v: '山谷', c: '城镇街区', i: '室内', o: '水域', x: '野外' };
  const TWHY = {
    c: '城里一间挨一间，绕着街排', i: '屋里的小间摆成方阵', g: '草原的路多是南北向，按一条条竖路排',
    p: '平原的路多是东西向，横着排', d: '沙漠按沙丘一块一块摆', s: '雪地顺着山脊排', v: '山谷沿着山谷排', o: '水域顺着水系排', x: '按能走路的关系摆',
  };
  function atlasPage(reg, focus) {
    focus = focus || '';
    if (!AT) {
      loadAtlas(() => { if (/^#\/atlas\b/.test(location.hash)) route(); });
      return AT_ERR ? '<p class="muted">全景图没载入（' + esc(AT_ERR) + '）。</p>' : '<p class="muted">正在载入全景图…</p>';
    }
    if (!reg) return atlasIndex();
    return atlasRegion(reg, focus);
  }
  function atlasIndex() {
    const g = new Map();
    for (const [k, a] of Object.entries(AT.regions)) {
      const t = a.t || 'x';
      if (!g.has(t)) g.set(t, []);
      g.get(t).push([k, a]);
    }
    const order = ['c', 'g', 'p', 'd', 's', 'v', 'o', 'i', 'x'];
    const ks = Object.keys(AT.regions);
    const cells = ks.reduce((n, k) => n + AT.regions[k].r, 0);
    const keep = ks.reduce((n, k) => n + AT.regions[k].k * AT.regions[k].r, 0) / cells;
    return '<div class="atlashead"><h2>江湖全景图</h2>' +
      '<p class="muted">' + ks.length + ' 块地方、' + cells + ' 个房间。每块地就是一个房间，挨着的两块地能直接走过去（' +
      Math.round(keep) + '% 的出口画成了相邻格，剩下的用虚线补上）。点一块地看详情，也能从这儿带路过</p></div>' +
      order.filter((t) => g.has(t)).map((t) => {
        const es = g.get(t).sort((a, b) => b[1].r - a[1].r);
        return '<h3>' + esc(TERN[t] || t) + ' <span class="muted">' + es.length + ' 处 · ' + esc(TWHY[t] || '') + '</span></h3>' +
          '<div class="islgrid">' + es.map(([k, a]) => {
            const mini = a.m.split(';').slice(0, 400).map((x) => { const [f, xy] = x.split('|'); const [x2, y2] = xy.split(',').map(Number); return [f, x2, y2]; });
            return '<a class="isl" href="#/atlas/' + enc(k) + '"><b>' + esc(a.n) + '</b><span>' + a.r + ' 处</span>' +
              '<svg class="islmini" viewBox="0 0 ' + a.w + ' ' + a.h + '" preserveAspectRatio="xMidYMid meet">' +
              mini.map(([, x2, y2]) => '<rect x="' + x2 + '" y="' + y2 + '" width="1" height="1" />').join('') + '</svg></a>';
          }).join('') + '</div>';
      }).join('');
  }
  function atlasRegion(k, focus) {
    const a = AT.regions[k];
    if (!a) return notFound();
    const fly = D.fly.find((p) => p.key === (a.f || '')) || {};
    const cells = a.m.split(';').map((x) => { const [f, xy] = x.split('|'); const [cx, cy] = xy.split(',').map(Number); return { f, x: cx, y: cy }; });
    const names = cells.map((c) => D.rooms[c.f] ? D.rooms[c.f].s : c.f.split('/').pop());
    // 每块地上有什么：人物 / 卖货 / 能拜师 —— 用来在图上一层一层标出来
    const marks = new Map();
    for (const c of cells) {
      const r = D.rooms[c.f] || {};
      const m = { npc: 0, shop: 0, teach: 0 };
      for (const o of r.n || []) {
        const n = D.npcs[o];
        if (!n || (n.randAt || []).includes(c.f)) continue;
        m.npc++;
        if (n.sell && n.sell.length) m.shop++;
        if (n.teach) m.teach++;
      }
      if (m.npc) marks.set(c.f, m);
    }
    window.__atlas = { key: k, cells, names, a, marks, focus };
    return '<div class="atlaswrap">' +
      '<aside class="atlaslist">' +
      '<div class="atlaslisthead"><select id="atlaskey">' + Object.keys(AT.regions).sort((x, y) => AT.regions[y].r - AT.regions[x].r)
        .map((x) => '<option value="' + esc(x) + '"' + (x === k ? ' selected' : '') + '>' + esc(AT.regions[x].n) + '（' + AT.regions[x].r + '）</option>').join('') + '</select></div>' +
      '<div class="atlasrooms">' + cells.map((c, i) => '<a href="#" data-atlasroom="' + esc(c.f) + '" class="aroom">' + esc(names[i]) + '</a>').join('') + '</div>' +
      '</aside>' +
      '<div class="atlasmain">' +
      '<div class="atlasbar"><b>' + esc(a.n) + '</b><span class="muted">' + a.r + ' 处 · ' + esc(TERN[a.t] || '') + ' · 路画全了 ' + a.k + '% · 随机刷新不计入「有人」</span>' +
      '<span class="layers">' +
      [['npc', '有人'], ['teach', '能拜师'], ['shop', '卖东西'], ['fam', '门派']].map(([k2, t]) =>
        '<button class="mini lb' + (ACL.layers[k2] ? ' on' : '') + '" data-layer="' + k2 + '" title="把这类地点标在图上">' + t + '</button>').join('') +
      '</span>' +
      '<span class="legend"><i class="lo"></i>户外<i class="ln"></i>安全区<i class="li"></i>屋里<i class="lx"></i>走不到 ' + cells.filter((c) => D.rooms[c.f] && !D.rooms[c.f].go).length + '</span>' +
      '<span class="legend"><i class="mn"></i>有人<i class="mt"></i>能拜师<i class="ms"></i>卖东西<i class="mf"></i>门派</span>' +
      (fly.room ? '<button class="mini" data-file="' + esc(fly.room) + '" data-go="fly ' + esc(a.f) + '">飞到' + esc(a.n) + '</button>' : '') +
      '<button class="mini lb" id="atlasfilter" title="只把有商店的地方点亮">只看有商店</button>' +
      '<input id="atlasq" placeholder="在这块地方里找…" autocomplete="off">' +
      '<span class="zbtns"><button class="mini" data-zoom="out">－</button><button class="mini" data-zoom="in">＋</button><button class="mini" data-zoom="fit">看全</button><button class="mini" data-full="1" title="铺满屏幕看">全屏</button></span></div>' +
      '<div class="atlascanvas" id="atlascanvas"><canvas></canvas><button class="atlasexit" id="atlasfull-exit">退出全屏</button><div class="atlashint">滚轮 / 双指缩放，按住拖动；点一块地看详情</div><div class="atlashover" id="atlashover"></div></div></div>' +
      '<aside class="atlaspanel" id="atlaspanel"><div class="muted">点左边或图上的房间。</div></aside>' +
      '</div>';
  }

  // ---------- 全景图的画布 ----------
  const ACV = { cv: null, ctx: null, view: { s: 1, x: 0, y: 0 }, drag: null, sel: null, pinch: null };
  // 图上要标哪几类地点（默认只标「有人」）
  const ACL = { layers: { npc: 1, teach: 0, shop: 0, fam: 0 }, onlyShop: 0 };
  // 这一带各门派占的格子：给每个门派一个稳定颜色
  let FAMP = null;
  function famPins() {
    if (FAMP) return FAMP;
    FAMP = new Map();
    const F = (AT && AT.fam) || (window.__atlas && window.__atlas.fam) || {};
    for (const [fk, rooms] of Object.entries(F)) {
      for (const [fam, list] of Object.entries(rooms)) {
        for (const r of list) {
          if (!FAMP.has(r)) FAMP.set(r, []);
          const arr = FAMP.get(r);
          if (!arr.some((x) => x[0] === fam)) arr.push([fam, famColor(fam)]);
        }
      }
    }
    return FAMP;
  }
  function famColor(nm) {
    let h = 0;
    for (const ch of String(nm)) h = (h * 31 + ch.codePointAt(0)) % 360;
    return 'hsl(' + h + ' 62% 58%)';
  }
  function atlasDraw() {
    const cv = document.querySelector('#atlascanvas canvas');
    const wrap = document.querySelector('#atlascanvas');
    if (!cv || !wrap || !window.__atlas) return;
    const A = window.__atlas, cells = A.cells, n = cells.length;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const W = wrap.clientWidth, H = wrap.clientHeight;
    if (!W || !H) return;
    cv.width = W * dpr; cv.height = H * dpr;
    cv.style.width = W + 'px'; cv.style.height = H + 'px';
    const c = cv.getContext('2d');
    c.setTransform(dpr, 0, 0, dpr, 0, 0);
    if (!ACV.cv) {   // 第一次：铺满
      const pad = 24;
      const s = Math.min((W - pad * 2) / Math.max(1, A.a.w), (H - pad * 2) / Math.max(1, A.a.h));
      ACV.view = { s, x: (W - A.a.w * s) / 2, y: (H - A.a.h * s) / 2 };
    }
    ACV.cv = cv; ACV.ctx = c; ACV.data = A;
    const v = ACV.view;
    // 底板
    c.clearRect(0, 0, W, H);
    const bg = c.createLinearGradient(0, 0, 0, H);
    bg.addColorStop(0, '#0d1117'); bg.addColorStop(1, '#0a0d12');
    c.fillStyle = bg; c.fillRect(0, 0, W, H);
    const at = new Map(cells.map((q) => [q.f, q]));
    const px = (x) => v.x + x * v.s, py = (y) => v.y + y * v.s;
    const lab = v.s > 16;
    // 路：相邻格画实线，跳格画虚线（地图上看着不空）
    for (const q of cells) {
      const r = D.rooms[q.f];
      if (!r) continue;
      for (const [d, t] of Object.entries(r.e || {})) {
        const o = at.get(t);
        if (!o || t < q.f) continue;   // 双向只画一次
        const [dx, dy] = ({ north: [0, -1], south: [0, 1], east: [1, 0], west: [-1, 0], northeast: [1, -1], northwest: [-1, -1], southeast: [1, 1], southwest: [-1, 1] })[d] || [0, 0];
        const adj = o.x === q.x + dx && o.y === q.y + dy;
        c.beginPath();
        c.moveTo(px(q.x + 0.5), py(q.y + 0.5));
        c.lineTo(px(o.x + 0.5), py(o.y + 0.5));
        c.strokeStyle = adj ? 'rgba(120,170,220,0.55)' : 'rgba(120,140,170,0.16)';
        c.lineWidth = adj ? Math.max(1, v.s * 0.08) : 1;
        if (!adj) c.setLineDash([3, 4]);
        c.stroke();
        if (!adj) c.setLineDash([]);
      }
    }
    // 房间（「只看有商店」时把没商店的地方压暗）
    const mkAll = A.marks || new Map();
    for (const q of cells) {
      const m0 = mkAll.get(q.f);
      const dimmed = ACL.onlyShop && !(m0 && m0.shop);
      const sel = ACV.sel === q.f;
      const isHere = STATS && STATS.room === q.f;
      const rr = D.rooms[q.f] || {};
      // 走不到的地方（没有从落脚点走过来的路线）：压暗 + 虚线边，一眼能分出孤岛
      const lost = !rr.go && !sel && !isHere;
      c.globalAlpha = dimmed ? 0.22 : lost ? 0.45 : 1;
      const sz = Math.max(3, v.s * 0.72);
      c.fillStyle = isHere ? '#ffd479' : sel ? '#79e0c0' : lost ? '#1a1f25' : rr.nf ? '#3b3324' : rr.o ? '#1b3a2c' : '#1d2836';
      c.strokeStyle = isHere ? '#ffe9b0' : sel ? '#a8ffe4' : lost ? 'rgba(120,135,150,0.55)' : rr.nf ? 'rgba(220,190,120,0.5)' : rr.o ? 'rgba(120,210,160,0.45)' : 'rgba(140,180,220,0.45)';
      c.lineWidth = 1;
      if (lost) c.setLineDash([2, 2]);
      roundRect(c, px(q.x + 0.5) - sz / 2, py(q.y + 0.5) - sz / 2, sz, sz, Math.min(4, sz * 0.25));
      c.fill(); c.stroke();
      c.setLineDash([]);
      c.globalAlpha = 1;
    }
    // 门派层：这一带谁在
    if (ACL.layers.fam) {
      const FP = famPins();
      c.lineWidth = Math.max(1, v.s * 0.1);
      for (const q of cells) {
        const arr = FP.get(q.f);
        if (!arr) continue;
        const cx = px(q.x + 0.5), cy = py(q.y + 0.5);
        const rr2 = Math.max(3, v.s * 0.36);
        arr.slice(0, 3).forEach(([, col], i) => {
          c.beginPath();
          c.arc(cx + (i - (Math.min(arr.length, 3) - 1) / 2) * (rr2 * 0.55), cy, rr2 * 0.9, 0, Math.PI * 2);
          c.strokeStyle = col;
          c.stroke();
        });
      }
      c.lineWidth = 1;
    }
    // 标记层：有人 / 能拜师 / 卖东西
    const mk = A.marks;
    if (mk && v.s >= 8) {
      for (const q of cells) {
        const m = mk.get(q.f);
        if (!m) continue;
        const cx = px(q.x + 0.5), cy = py(q.y + 0.5);
        const on = [];
        if (ACL.layers.teach && m.teach) on.push('#6ee7a8');
        if (ACL.layers.shop && m.shop) on.push('#ffc46b');
        if (ACL.layers.npc && m.npc && !(ACL.layers.teach && m.teach) && !(ACL.layers.shop && m.shop)) on.push('#8fd3ff');
        if (!on.length) continue;
        const r2 = Math.max(1.6, v.s * 0.13);
        on.forEach((col, i) => {
          c.beginPath();
          c.arc(cx + (on.length > 1 ? (i - (on.length - 1) / 2) * (r2 * 2.4) : 0), cy - v.s * 0.34, r2, 0, Math.PI * 2);
          c.fillStyle = col; c.fill();
        });
      }
    }
    if (lab) {
      c.font = '11px system-ui, -apple-system, "PingFang SC", sans-serif';
      c.textAlign = 'center'; c.textBaseline = 'middle';
      for (const q of cells) {
        const m1 = mkAll.get(q.f);
        if (ACL.onlyShop && !(m1 && m1.shop)) continue;
        const s = (D.rooms[q.f] || {}).s || '';
        c.fillStyle = 'rgba(210,225,240,0.85)';
        c.fillText(s.length > 5 ? s.slice(0, 5) : s, px(q.x + 0.5), py(q.y + 1.25) + 8);
      }
    }
    c.fillStyle = 'rgba(200,215,230,0.5)';
    c.font = '12px system-ui, sans-serif'; c.textAlign = 'left'; c.textBaseline = 'top';
    c.fillText(A.a.n + ' · ' + A.a.r + ' 处', 10, 8);
  }
  function roundRect(c, x, y, w, h, r) {
    c.beginPath();
    c.moveTo(x + r, y); c.arcTo(x + w, y, x + w, y + h, r); c.arcTo(x + w, y + h, x, y + h, r);
    c.arcTo(x, y + h, x, y, r); c.arcTo(x, y, x + w, y, r); c.closePath();
  }
  function atlasHit(mx, my) {
    const A = ACV.data; if (!A) return null;
    const v = ACV.view;
    const gx = (mx - v.x) / v.s - 0.5, gy = (my - v.y) / v.s - 0.5;
    let best = null, bd = 0.6;
    for (const q of A.cells) {
      const d = Math.max(Math.abs(q.x - gx), Math.abs(q.y - gy));
      if (d < bd) { bd = d; best = q; }
    }
    return best;
  }
  // 把某块地挪到画面正中（深链接 / 搜索结果 / 从房间页跳过来都用它）
  function atlasFocus(f) {
    const A = window.__atlas; if (!A) return;
    const q = A.cells.find((c) => c.f === f); if (!q) return;
    const box = document.querySelector('#atlascanvas');
    if (box) {
      const W = box.clientWidth, H = box.clientHeight;
      const s2 = Math.max(22, Math.min(40, ACV.view.s));
      ACV.view = { s: s2, x: W / 2 - (q.x + 0.5) * s2, y: H / 2 - (q.y + 0.5) * s2 };
    }
    atlasSelect(f);
  }
  function atlasSelect(f) {
    ACV.sel = f;
    atlasDraw();
    const p = document.querySelector('#atlaspanel');
    const r = D.rooms[f];
    if (!p || !r) return;
    const region = f.split('/')[2];
    // 随机刷新出来的样本不算这间房的常驻；问话和卖货也只看固定住户。
    const residents = (r.n || []).filter((o) => D.npcs[o] && !(D.npcs[o].randAt || []).includes(f));
    p.innerHTML = '<h3>' + esc(r.s) + '</h3><div class="muted">' + esc(regionName(region)) + ' · ' + esc(f) + '</div>' +
      (residents.length ? '<div class="apn">' + residents.slice(0, 8).map((o) => npcLink(o)).join('、') + '</div>' : '') +
      ((r.rn || []).some((o) => D.npcs[o]) ? '<div class="apn"><b>可能随机刷新</b> ' + r.rn.filter((o) => D.npcs[o]).slice(0, 8).map((o) => npcLink(o)).join('、') + '</div>' : '') +
      ((r.rn || []).some((o) => D.items[o]) ? '<div class="apn"><b>可能随机刷出</b> ' + r.rn.filter((o) => D.items[o]).slice(0, 8).map((o) => itemLink(o)).join('、') + '</div>' : '') +
      ((r.rand || []).length ? '<div class="apn"><b>随机产出</b> ' + r.rand.slice(0, 8).map((o) => itemLink(o)).join('、') + '</div>' : '') +
      (() => {
        const pins = (famPins().get(f) || []);
        if (!pins.length) return '';
        return '<div class="apfams"><b>门派</b> ' + pins.slice(0, 6).map(([nm]) => '<span class="famtag" style="border-color:' + famColor(nm) + '">' + esc(nm) + '</span>').join('') + '</div>';
      })() +
      (() => {
        const asks = new Set();
        for (const o of residents) {
          const nn = D.npcs[o];
          if (!nn) continue;
          for (const e of (nn.qa || [])) asks.add(e.k);
          for (const [k2] of (nn.ask || [])) asks.add(k2);
        }
        if (!asks.size) return '';
        return '<div class="apask"><b>能问什么</b> ' + [...asks].slice(0, 10).map((k2) => '<span class="tag">' + esc(k2) + '</span>').join('') + '</div>';
      })() +
      (() => {
        const goods = new Map();
        for (const o of residents) {
          const nn = D.npcs[o];
          if (!nn || !nn.sell || !nn.sell.length) continue;
          for (const it of nn.sell) if (!goods.has(it)) goods.set(it, D.items[it] ? D.items[it].name : it);
        }
        if (!goods.size) return '';
        return '<div class="apgoods"><b>这里有卖</b> ' + [...goods].slice(0, 14).map(([k2, nm]) => '<a class="hg" href="#/item/' + enc(k2) + '">' + esc(nm) + '</a>').join('、') +
          (goods.size > 14 ? ' 等 ' + goods.size + ' 样' : '') + '</div>';
      })() +
      goBox(f) +
      '<div class="apexit">' + Object.entries(r.e || {}).map(([d, t]) => '<a href="#" data-atlasroom="' + esc(t) + '">' + esc(DIRS[d] || d) + ' ' + esc(roomName(t)) + '</a>').join('') + '</div>' +
      '<p><a href="#/room/' + enc(f) + '">在百科里看这个房间 →</a></p>';
  }
  function atlasBind() {
    const cv = document.querySelector('#atlascanvas canvas');
    const sel = document.querySelector('#atlaskey');
    if (sel) sel.onchange = () => { location.hash = '#/atlas/' + enc(sel.value); };
    if (!cv) return;
    const box = document.querySelector('#atlascanvas');
    window.__atlasDraw = atlasDraw;   // 换配色时把地图重画一遍，不用离开页面
    const zoomAt = (f, mx, my) => {
      const v = ACV.view, ns = Math.max(2, Math.min(60, v.s * f));
      v.x = mx - (mx - v.x) * (ns / v.s); v.y = my - (my - v.y) * (ns / v.s); v.s = ns;
      atlasDraw();
    };
    box.addEventListener('wheel', (e) => { e.preventDefault(); const b = box.getBoundingClientRect(); zoomAt(e.deltaY < 0 ? 1.15 : 1 / 1.15, e.clientX - b.left, e.clientY - b.top); }, { passive: false });
    cv.addEventListener('pointerdown', (e) => { ACV.drag = { x: e.clientX, y: e.clientY, vx: ACV.view.x, vy: ACV.view.y, moved: false }; cv.setPointerCapture(e.pointerId); });
    // 鼠标悬停在某个格子上时给一张小卡片：谁在这儿、卖什么、几个出口
    const hov = document.querySelector('#atlashover');
    const showHover = (e) => {
      const b = box.getBoundingClientRect();
      const hit = atlasHit(e.clientX - b.left, e.clientY - b.top);
      clearTimeout(hideT);
      if (!hit || !hov) { if (hov) hov.style.display = 'none'; return; }
      const r = D.rooms[hit.f] || {};
      const who = (r.n || []).filter((o) => D.npcs[o] && !(D.npcs[o].randAt || []).includes(hit.f));
      const shops = who.filter((o) => D.npcs[o].sell.length);
      const teaches = who.filter((o) => D.npcs[o].teach && D.npcs[o].fam);
      let h = '<b>' + esc(r.s || hit.f) + '</b>';
      if (who.length) h += '<div>' + who.slice(0, 3).map((o) => esc(D.npcs[o].name)).join('、') + (who.length > 3 ? ' 等 ' + who.length + ' 人' : '') + '</div>';
      const rnNames = (r.rn || []).filter((o) => D.npcs[o]).map((o) => D.npcs[o].name);
      if (rnNames.length) h += '<div class="hof">可能随机刷新：' + rnNames.slice(0, 2).map(esc).join('、') + (rnNames.length > 2 ? ' 等 ' + rnNames.length + ' 人' : '') + '</div>';
      if (shops.length) {
        const goods = new Map();
        for (const o of shops) for (const it of D.npcs[o].sell) if (!goods.has(it)) goods.set(it, D.items[it] ? D.items[it].name : it);
        h += '<div class="hof">卖 ' + [...goods].slice(0, 6).map(([k2, nm]) => '<a class="hg" href="#/item/' + enc(k2) + '">' + esc(nm) + '</a>').join('、') +
          (goods.size > 6 ? ' 等 ' + goods.size + ' 样' : '') + '</div>';
      }
      if (teaches.length) h += '<div class="hof">能拜师：' + teaches.slice(0, 2).map((o) => esc(D.npcs[o].name)).join('、') + '</div>';
      h += '<div class="hof">' + Object.keys(r.e || {}).length + ' 个出口' + (r.nf ? ' · 禁止战斗' : '') + '</div>';
      hov.innerHTML = h;
      hov.style.display = 'block';
      const bx = box.getBoundingClientRect();
      const px = Math.min(e.clientX - bx.left + 14, bx.width - 210);
      const py = Math.min(e.clientY - bx.top + 14, bx.height - 90);
      hov.style.left = Math.max(4, px) + 'px';
      hov.style.top = Math.max(4, py) + 'px';
    };
    // 卡片本身可点（点货名跳物品页），所以离开画布不是立刻收起，留一点时间给鼠标挪过去
    let hideT = 0;
    const hideSoon = () => { clearTimeout(hideT); hideT = setTimeout(() => { if (hov) hov.style.display = 'none'; }, 420); };
    cv.addEventListener('pointerleave', hideSoon);
    if (hov) {
      hov.addEventListener('mouseenter', () => clearTimeout(hideT));
      hov.addEventListener('mouseleave', hideSoon);
    }
    cv.addEventListener('pointermove', (e) => {
      const d = ACV.drag;
      if (!d) { showHover(e); return; }
      const dx = e.clientX - d.x, dy = e.clientY - d.y;
      if (Math.abs(dx) + Math.abs(dy) > 4) d.moved = true;
      ACV.view.x = d.vx + dx; ACV.view.y = d.vy + dy;
      atlasDraw();
    });
    cv.addEventListener('pointerup', (e) => {
      const d = ACV.drag; ACV.drag = null;
      if (!d || d.moved) return;
      const b = box.getBoundingClientRect();
      const hit = atlasHit(e.clientX - b.left, e.clientY - b.top);
      if (hit) atlasSelect(hit.f);
    });
    const fit = () => { ACV.cv = null; ACV.view = { s: 1, x: 0, y: 0 }; atlasDraw(); };
    const fb = document.querySelector('#atlasfilter');
    if (fb) {
      fb.classList.toggle('on', !!ACL.onlyShop);
      fb.onclick = () => { ACL.onlyShop = ACL.onlyShop ? 0 : 1; fb.classList.toggle('on', !!ACL.onlyShop); atlasDraw(); };
    }
    for (const b of document.querySelectorAll('[data-zoom]')) b.onclick = () => {
      const z = b.dataset.zoom;
      if (z === 'fit') return fit();
      const r = box.getBoundingClientRect();
      zoomAt(z === 'in' ? 1.3 : 1 / 1.3, r.width / 2, r.height / 2);
    };
    const fullBtn = document.querySelector('[data-full]');
    const exitBtn = document.getElementById('atlasfull-exit');
    const setFull = () => {
      const on = box.classList.toggle('full');
      document.body.classList.toggle('nomore', on);
      if (fullBtn) fullBtn.textContent = on ? '退出全屏' : '全屏';
      if (exitBtn) exitBtn.hidden = !on;
      setTimeout(() => { ACV.cv = null; ACV.view = { s: 1, x: 0, y: 0 }; atlasDraw(); }, 30);
    };
    if (fullBtn) fullBtn.onclick = setFull;
    if (exitBtn) exitBtn.onclick = setFull;
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && box.classList.contains('full')) fullBtn && fullBtn.click();
    });
    for (const a of document.querySelectorAll('[data-atlasroom]')) a.onclick = (e) => {
      e.preventDefault();
      const f = a.dataset.atlasroom;
      const reg = f.split('/')[2];
      if (AT.regions[reg] && reg !== window.__atlas.key) { location.hash = '#/atlas/' + enc(reg) + '?r=' + enc(f); return; }
      atlasSelect(f);
    };
    for (const b of document.querySelectorAll('[data-layer]')) b.onclick = () => {
      const k2 = b.dataset.layer;
      ACL.layers[k2] = ACL.layers[k2] ? 0 : 1;
      b.classList.toggle('on', !!ACL.layers[k2]);
      atlasDraw();
    };
    const q = document.getElementById('atlasq');
    if (q) q.onkeydown = (e) => {
      if (e.key !== 'Enter') return;
      const w = q.value.trim();
      if (!w) return;
      const hit = window.__atlas.cells.find((c) => ((D.rooms[c.f] || {}).s || '').indexOf(w) >= 0);
      if (hit) return atlasFocus(hit.f);
      // 不在当前这块地方：去全图里找
      for (const [k2, a2] of Object.entries(AT.regions)) {
        const f2 = a2.m.split(';').map((x) => x.split('|')[0]).find((f) => ((D.rooms[f] || {}).s || '').indexOf(w) >= 0);
        if (f2) { location.hash = '#/atlas/' + enc(k2) + '?r=' + enc(f2); return; }
      }
      q.value = '';
      q.placeholder = '没找到「' + w + '」';
    };
    window.addEventListener('resize', atlasDraw, { once: true });
    atlasDraw();
    const focus = window.__atlas.focus;
    if (focus) atlasFocus(focus);
    else if (STATS && STATS.room && window.__atlas.cells.some((q2) => q2.f === STATS.room)) atlasSelect(STATS.room);
  }

  const SEARCH_EG = ['门派 少林', '地方 扬州', '教 独孤九剑', '卖 刀', '掉 秘籍', '身上有 药', '经验>=500000 教 内功', '伤害>=150 剑', '防御>=20 头', '价钱<1000 刀', '存世>=3 内功'];
  // 不引入大词库：常见中文名的拼音首字母，覆盖搜索框最常用的短名；全拼仍用原文/别名查。
  const PY = { '少林':'sl', '武当':'wd', '华山':'hs', '华山剑法':'hsjf', '峨眉':'em', '丐帮':'gb', '古墓':'gm', '明教':'mj', '日月神教':'ry',
    '桃花岛':'thd', '白驼山':'bts', '张三丰':'zsf', '独孤求败':'dgqb', '东方不败':'dfbb', '令狐冲':'lhc', '杨过':'yg', '小龙女':'xln', '郭靖':'gj', '黄蓉':'hr',
    '倚天剑':'ytj', '屠龙刀':'tld', '九阴真经':'jyzj', '九阳神功':'jysg', '独孤九剑':'dgjj', '降龙十八掌':'xlsbz', '凌波微步':'lbwb', '六脉神剑':'lmsj',
    '太玄神功':'txsg', '葵花宝典':'khbd', '辟邪剑法':'bx jf', '易筋经':'yjj', '少林寺':'sls', '武当派':'wdp', '古墓派':'gmp', '桃花岛派':'thd', '逍遥派':'xyp',
    '星宿派':'xxp', '星宿老仙':'xxlx', '大理':'dl', '扬州':'yz', '北京':'bj', '长安':'ca', '福州':'fz', '杭州':'hz', '成都':'cd', '苏州':'sz', '襄阳':'xy',
    '逍遥子':'xyz', '扫地僧':'sds', '玄慈':'xc', '左冷禅':'zlc', '岳不群':'ybq', '任我行':'rwx', '向问天':'xwt', '西门吹雪':'xmch', '叶孤城':'ygc',
    '内功':'ng', '轻功':'qg', '剑法':'jf', '刀法':'df', '拳法':'qf', '掌法':'zf', '指法':'zf', '鞭法':'bf', '杖法':'zf', '棍法':'gf', '锤法':'cf', '暗器':'aq', '招架':'zj', '躲闪':'ds' };
  const PY_LIST = Object.entries(PY);
  // 给一段文字补上它里面出现的常见名字的拼音首字母（"少林派" → 也带 sl），搜 sl 就能搜到
  const searchKey = (s) => {
    s = String(s || '').toLowerCase();
    let extra = '';
    for (const [k, v] of PY_LIST) if (s.includes(k)) extra += ' ' + v;
    return extra ? s + extra : s;
  };

  // ---------- 全文检索：在描述、台词、问答原文里找 ----------
  let TIDX = null;
  function textIndex() {
    if (TIDX) return TIDX;
    const out = [];
    for (const [f, r] of Object.entries(D.rooms || {})) {
      const t = [r.lg || '', ...((r.d || []).map(([k, v]) => k + ' ' + v))].join(' ').trim();
      if (t) out.push({ k: 'room', f: f, t: r.s || f, x: t });
    }
    for (const [f, n] of Object.entries(D.npcs || {})) {
      const b = [n.name, n.nick || '', n.long || '', ...(n.chat || []), ...((n.ask || []).map(([k, v]) => k + ' ' + (v || '')))].join(' ').trim();
      if (b) out.push({ k: 'npc', f: f, t: n.name, x: b });
    }
    for (const [f, i] of Object.entries(D.items || {})) {
      const b = [i.name, i.long || ''].join(' ').trim();
      if (b) out.push({ k: 'item', f: f, t: i.name, x: b });
    }
    for (const h of (D.help || [])) {
      const b = (h.x || '').trim();
      if (b) out.push({ k: 'help', f: h.k, t: h.t || h.k, x: b });
    }
    TIDX = out;
    return out;
  }
  const snapText = (txt, q) => {
    const at = txt.toLowerCase().indexOf(q.toLowerCase());
    if (at < 0) return '';
    const a = Math.max(0, at - 34), b = Math.min(txt.length, at + q.length + 46);
    const raw = (a > 0 ? '…' : '') + txt.slice(a, b) + (b < txt.length ? '…' : '');
    return esc(raw).replace(new RegExp(q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi'), (m) => '<mark>' + m + '</mark>');
  };
  function textHits(q, limit, kind) {
    q = t2s(q);
    if (!q || q.length < 2) return [];
    const low = q.toLowerCase();
    const res = [];
    for (const e of textIndex()) {
      if (kind && e.k !== kind) continue;
      if (e.x.toLowerCase().indexOf(low) < 0) continue;
      const sn = snapText(e.x, q);
      if (!sn) continue;
      res.push({ k: e.k, f: e.f, t: e.t, sn: sn });
      if (res.length >= limit) break;
    }
    return res;
  }

  // 系统页索引：搜索时先给出一排「这些页讲的就是这个」，避免在实体结果里翻半天。
  // 指令条数来自数据，所以整张表等资料载入后再生成。
  const pageIndex = () => [
    ['all', '全部页面', '全部页面 目录 索引 导航 所有页面 找页面 sitemap', '站内页面按用途分组列全，找不到东西时从这里翻'],
    ['skills', '武功', '武功 全部武功 门派武功 基本功夫 知识 任务后教学 做完任务 主武功 招式 残留模板 零引用', '三百多门武功：等级、招式、谁能教、哪本书能读'],
    ['pfm', '绝招', '绝招 perform 招式 特技', '哪些武功有绝招、要多少级才能用'],
    ['power', '武功强弱', '强弱 伤害 攻击 防御 damage force', '同类武功的数值大小'],
    ['cmp', '武功对比', '对比 比较 谁更强 同类武功', '同类武功按伤害、附加力量与招式排一排'],
    ['exp', '武功升级', '升级 练功 读书 请教 上限 潜能', '练功、请教、读书各涨多少、上限在哪'],
    ['gear', '装备', '装备 部位 穿 防具 兵器', '按身体部位看能穿什么'],
    ['slot', '装备对比', '装备对比 同部位 谁更强', '同一部位谁更强'],
    ['items', '物品', '物品 东西 道具 秘籍 残留模板 零引用 随机刷出 任务生成', '兵器、护甲、丹药、秘籍，标出处和同类里排第几'],
    ['npcs', '人物', '人物 NPC 师父 商人 在哪 随机刷新 没有固定位置', '一千多个人物，按门派、收徒、位置筛'],
    ['fams', '门派', '门派 帮派 门派列表', '各家的收徒师父、本门武功、专属称号'],
    ['rooms', '地点', '地点 房间 地图 出口', '三千多间房，出口、动武、进门条件'],
    ['refresh', '刷新与产出', '刷新 重置 重生 补货 刷新点 钓鱼 产出', '房间多久重置、固定刷几个、哪里能钓'],
    ['life', '生活技能', '生活 烹饪 做菜 采药 药材 修理 耐久 铁匠 川菜', '烹饪、采药和修理的入口、消耗与修理费'],
    ['economy', '商店与物价', '商店 物价 价格 补货 现货 买价 修理费 元宝', '商人怎么定价、有没有补货和装备耐久经济'],
    ['atlas', '全景图', '全景 地图 地区 小地图', '按大地图看地区'],
    ['place', '哪一带', '哪一带 属于哪片 区域', '这个房间属于哪一片'],
    ['route', '路线规划', '路线 怎么走 从A到B 导航', '从 A 到 B 怎么走、哪里会被拦'],
    ['find', '寻物', '寻物 按用途找 找东西 找师父 找卖货', '按用途找东西、教的人、卖货的人'],
    ['shops', '补给', '补给 商店 商人 买 货', '按城市看商人卖什么、怎么走过去'],
    ['make', '配药', '配药 丹药 配方 药材', '丹药配方、要什么药材'],
    ['learn', '收徒', '收徒 拜师 请教 教到几级', '谁收徒、教到几级、不拜师能不能请教'],
    ['tree', '师承', '师承 谁教谁 祖师 传承', '谁教谁，一路追到祖师'],
    ['story', '情节', '情节 剧情 触发 奇遇', '源码里改状态、给东西的触发点'],
    ['line', '剧情线', '剧情线 线索 串起来', '把触发点连成线'],
    ['net', '线索网', '线索网 牵连 关系网', '一件事牵到哪些人、哪些房间'],
    ['walk', '攻略链', '攻略 一条线 顺序', '一条线按顺序走完'],
    ['ask', '任务向导', '任务向导 问谁 说什么', '想做某件事该去问谁、说什么'],
    ['plan', '任务规划', '规划 怎么拿 任务规划', '把一件东西拆成先找谁、再说什么的几步'],
    ['mark', '记号', '记号 贴记号 mark', '一键把记号贴到游戏里'],
    ['labels', '记号链', '记号链 记号 先后', '哪个记号谁打上、谁要看，按先后串起来'],
    ['combo', '组合筛', '组合筛 门派 伤害 兵器 筛', '门派 + 伤害 + 兵器一起筛武功'],
    ['me', '我的角色', '我的角色 角色 数据 读取', '把游戏里的角色数据读过来'],
    ['start', '新手指引', '新手 入门 第一次 怎么玩', '第一次进游戏先做什么'],
    ['roadmap', '成长路线', '成长 路线 阶段 转世', '从出生到转世，每个阶段该干什么'],
    ['check', '地图纠错', '地图纠错 对不上 错误', '百科和游戏对不上的地方'],
    ['stats', '统计', '统计 数据量 完整度 覆盖', '整站数据量与完整度'],
    ['about', '关于', '关于 数据来源 怎么做', '这个百科是什么、数据怎么来的'],
    ['events', '限时', '限时 活动 节日 时间', '按钟点、星期、节日触发的事'],
    ['myth', '奇遇与传说', '奇遇 传说 世界事件 天池 无量 黄果树 钱塘 挑战者 飞贼', '定时奇遇、神话传说、挑战者和飞贼'],
    ['news', '新闻', '新闻 公告 未读', '登录时念的未读新闻与公告'],
    ['chat', '聊天', '聊天 频道 私聊 tell 表情', '频道、私聊、表情与刷屏限制'],
    ['settings', '设置', '设置 set alias nick 开关', 'set 开关、alias、nick 和哪些设置没人读'],
    ['nature', '天时', '天时 昼夜 季节 天气 时辰', '昼夜、季节、天气的时段与影响'],
    ['gift', '节日礼包', '节日礼包 礼包 节日', '什么时候发、里面有什么'],
    ['steal', '偷窃', '偷窃 偷 摸东西 steal', '从 NPC 身上摸东西的成功率与后果'],
    ['beg', '乞讨', '乞讨 beg 要钱 丐帮', '向谁讨、讨到什么、上限受什么影响'],
    ['breakup', '任督二脉', '任督二脉 breakup 闭关 元婴', '两段闭关的门槛、烧潜能与判定'],
    ['derive', '推演', '推演 derive 武学修养 体会', '实战体会换武学修养、上限与小黑屋'],
    ['poison', '毒药', '毒药 涂毒 解毒 poison', '毒药等级、涂毒、发作与解毒'],
    ['reborn', '转世', '转世 reborn 重生', '五道门槛、转世拿什么'],
    ['fight', '打斗规则', '打斗 命中 躲闪 招架 忙乱 伤害 加力 怒气 死亡 死一次 死亡惩罚 替身傀儡 逃跑 脱身 烟雾弹 麝香粉 鬼门关 武庙 死亡保护 pvp 新手保护', '一招先判躲闪、再判招架，伤害、逃跑和死亡代价都在这'],
    ['train', '修炼', '修炼 请教 学习 读书 打坐 练习 武功上限 潜能 内力上限 瓶颈 内力不涨 打坐不动 精不够', '请教、读书、打坐三条路，条款、前提与内力上限逐条写'],
    ['heal', '恢复与吃喝', '恢复 回血 回气 每轮 喝水 吃饭 饿 断水 断粮 疗伤 recover regenerate 回精 回气 运功', '每轮回多少、断水断粮几次开始掉血、运功疗伤回多少'],
    ['attr', '属性与天赋', '属性 臂力 悟性 根骨 身法 天赋 天赋点 容貌 胭脂 毁容丹 驻颜', '面板数值怎么被武功垫高、天赋点和容貌怎么变'],
    ['school', '师徒', '拜师 师父 收徒 判师 逐出师门 辈分', '拜师门槛、判师代价、被逐出门掉几级'],
    ['level', '等级与经验', '等级 升等级 经验 技能点 天赋点 等级上限', '十三段经验门槛、升级不扣经验、技能点怎么花'],
    ['meridian', '奇经八脉', '经脉 穴位 冲脉 带脉 阴跷 阳跷 阴维 阳维 手三阳 手三阴 打通', '八条经脉 174 穴，每穴加多少、要什么丹'],
    ['gem', '宝石与神器', '宝石 神器 镶嵌 强化 圣化 浸入 金砂 上帝之眼', '四色宝石、圣化浸入镶嵌强化、神器伤害'],
    ['forge', '铸造', '铸造 打造 武器 命名 干将 莫邪 开光 胚子', '从胚子到成品：原料、类型、起名、开光'],
    ['suit', '套装', '套装 部件 整套 属性加成', '四套套装、件数档位，以及没人读的属性键'],
    ['mount', '车马与坐骑', '坐骑 马 车 车马 赶路 驿站 骑马', '车马、坐骑、驿站与赶路时间'],
    ['daily', '每日与在线奖励', '每日 签到 在线 奖励 节日 礼包', '两套签到、在线时长换经验、节日礼包'],
    ['trade', '买卖与货币', '买卖 钱 银子 黄金 当铺 钱庄 存款 汇率', '买卖差价、当铺、钱庄与三种货币'],
    ['sale', '黑市寄售', '寄售 黑市 托管 拍卖 抽成', '黑市怎么挂、抽多少、超时怎么退'],
    ['mall', '元宝商城', '元宝 商城 充值 买 打折 限时特价', '元宝能买什么、哪几天打折、什么不摆出来'],
    ['vip', 'VIP 与会员', 'vip 会员 充值 贡献 成就 特权 会员时间 月卡 天卡', 'VIP 等级怎么算、成就奖励领什么、会员有哪些特权'],
    ['fame', '门派声望', 'top family 门派榜 仇人 hatred 声望 好友 friends', '门派声望怎么算、仇人怎么记、好友为什么用不了'],
    ['deep', '练功之外', '研究 演练 吐纳 静修 静坐 怒气 潜能 精力', 'learn/study/practice 之外的五条路'],
    ['invent', '自创武功', '自创 自创武功 invent 闭关 招式 宗师 潜能', '自创要什么门槛、闭关怎么悟、招式强弱怎么算'],
    ['combine', '组合拳术', '组合 prepare bei 拳脚 空手 配对 连击 互搏 valid_combine', '两门空手功夫怎么配、哪些只能单向、连击怎么触发'],
    ['league', '结义同盟', '同盟 league 结义 声望 仇人 team swear  inter', '同盟怎么建、声望怎么涨跌、仇人怎么记'],
    ['org', '帮会', '帮会 帮派 建帮 帮主 结盟 帮会贡献', '建帮、帮会技能、帮会贡献与结盟'],
    ['swear', '结义', '结义 结拜 兄弟 义兄 义弟 散伙', '结拜条件、称呼与那三条实际影响'],
    ['marry', '婚配', '结婚 婚配 离婚 证婚人 夫妻 嫁娶', '证婚人、夫妻专属武功、出家限制'],
    ['penalty', '通缉悬赏', '通缉 悬赏 杀手 杀手值 洗白 官府', '杀手值怎么涨、怎么洗、谁在抓你'],
    ['tops', '排行', '排行 排行榜 榜 第一 排名', '六个榜怎么算、多久清一次'],
    ['title', '称号与绰号', '称号 绰号 外号 名号 颜色 改名', '称号、绰号、颜色代码与显示位置'],
    ['jj', '门派竞技', '门派竞技 竞技场 华山论剑 周末 报名', '门派竞技与华山论剑的时间与场地'],
    ['pk', '屠人赛', '屠人赛 混战 乌老大 积分 九转金丹', '屠人赛两场、积分与兑换'],
    ['shimen', '师门任务', '师门任务 门派任务 送信 追杀 回执 任务时限', '师门任务怎么派、时限、奖励与连做加成'],
    ['casino', '赌场', '赌场 赌 押注 骰子 大小 赔率 抽水', '两处赌局的赔率、命中率与庄家抽水'],
    ['escort', '护镖', '护镖 镖局 镖车 押送 组队 劫匪 林震南', '2–4 人押镖车：门槛、押金、劫匪与真实奖励'],
    ['auto', '挂机与自动师门', '挂机 自动修炼 自动师门 autotrain autoquest', '自动修炼与自动师门怎么开、什么会停下'],
    ['cmd', '指令手册', '指令 命令 用法 简写', (D && D.cmd ? D.cmd.length : 0) + ' 条玩家命令的用法'],
    ['help', '游戏帮助原文', '帮助 help 游戏说明 原文 help主题', '游戏里 help 这套说明的原文，按主题重排'],
    ['quest', '任务', '任务 跑腿 师门 货单', '游戏里的任务分几种、各自怎么接'],
    ['fuben', '副本', '副本 闯关 关卡', '副本关卡与掉落'],
    ['rank', '名号阶梯', '名号 称号 正气 武林泰斗 侠客', '头顶那个称号按什么算'],
    ['verify', '实测记录', '实测 验证 抽查', '每条结论背后的实测记录'],
    ['today', '今天能做什么', '签到 每日 在线奖励 屠人赛 竞技场 论剑 打折 节日 时间表', '每天、每周、每月固定时刻能做的事'],
    ['dead', '写了但没接上的功能', '玩不到 没有入口 死代码 拍卖 建房 开光 赌场', '源码里有、世界里没有入口的七处'],
    ['gap', '数据缺口说明', '缺口 为什么没有 查不到 残留模板 零引用 死文件 任务后教学', '哪些条目查不到来源、为什么'],
    ['changes', '版本变化', '版本变化 更新 diff 新增 删除', '这一版和上一版差了什么'],
    ['rules', '游戏规则', '规则 设定 常识 禁止', '游戏的基本设定与禁忌'],
  ];
  function notFoundPage(kind, key) {
    const near = search(kind + ' ' + (key || '')).slice(0, 6);
    const list = near.length
      ? '<div class="cards2">' + near.map((e) => '<a class="c2" href="#/' + e[0] + '/' + enc(e[1]) + '"><b>' + esc(e[2]) + '</b><span>' + esc(KIND[e[0]]) + (e[4] ? ' · ' + esc(String(e[4]).slice(0, 30)) : '') + '</span></a>').join('') + '</div>'
      : '';
    return '<h2>没找到这一页</h2>' +
      '<p class="muted">地址里的 <code>#/' + esc(kind) + (key ? '/' + esc(key) : '') + '</code> 不是百科的页面，可能是旧链接或者手写错了。</p>' +
      (list ? section('是不是想找这些', list) : '') +
      section('几个常去的地方', '<div class="cards2">' +
        '<a class="c2" href="#/"><b>首页</b><span>按「想干什么」给的入口</span></a>' +
        '<a class="c2" href="#/find"><b>寻物</b><span>这门武功去哪学、这件东西去哪弄</span></a>' +
        '<a class="c2" href="#/cmd"><b>指令</b><span>所有玩家命令的用法</span></a>' +
        '<a class="c2" href="#/today"><b>今天能做什么</b><span>每天、每周的固定时刻</span></a>' +
        '</div>') +
      '<p class="muted">也可以直接在顶栏搜索框里找：名字、拼音首字母、繁体写法都行。</p>';
  }

  function pageHits(cq) {
    const k = t2s(String(cq || '')).trim().toLowerCase();
    if (k.length < 1) return [];
    return pageIndex().filter((r) => (r[1] + ' ' + r[2]).toLowerCase().includes(k)).slice(0, 8);
  }

  function searchPage(q, page) {
    // 标题仍显示用户原样输入；匹配用去掉句末标点/help 前缀后的词
    const cq = cleanQuery(q);
    const cond = condSearch(cq);
    let res = cond || search(cq);
    let looseNote = '';
    if (!res.length && !cond && t2s(cq).trim().split(/\s+/).filter(Boolean).length > 1) {
      const loose = searchLoose(cq);
      if (loose.length) { res = loose; looseNote = '<p class="muted">没有同时包含这些词的结果，下面按其中任一词列出。</p>'; }
    }
    const eg = '<div class="muted">还能按条件找：' + SEARCH_EG.map((e) => '<a class="tag" href="#/search/' + enc(e) + '">' + esc(e) + '</a>').join(' ') + ' <span class="muted">（繁体字会当成简体搜，例如「劍法」＝「剑法」）</span></div>';
    if (!t2s(cq).trim()) return '<h2 class="visually-hidden">搜索</h2><div class="muted">在顶栏搜索框里输入名字、武功、人物、物品或地点；也可以按下面的条件找。</div>' + eg;
    const KN = { room: '房间', npc: '人物', item: '物品', help: '帮助' };
    const allHits = textHits(cq, 100000).filter((h) => h.k !== 'help');
    const hits = allHits.slice(0, 60);
    const hitBox = allHits.length ? section('原文里提到「' + esc(q) + '」（' + allHits.length + ' 处' + (allHits.length > hits.length ? '，只列前 ' + hits.length + ' 处' : '') + '）',
      hits.map((h) => '<div class="hit"><h4><a href="#/' + h.k + '/' + enc(h.f) + '">' + esc(h.t) + '</a>' +
        ' <span class="muted">' + KN[h.k] + (h.k === 'room' ? ' · ' + nearText(near(h.f)) : '') + '</span></h4>' +
        '<p>' + h.sn + '</p></div>').join('')) : '';
    // 帮助原文单独列：房间、人物、物品的命中多起来时，help 里的解释容易被挤掉
    const helpHits = textHits(cq, 100000, 'help');
    const helpBox = helpHits.length ? section('帮助原文里提到「' + esc(q) + '」（' + helpHits.length + ' 篇' + (helpHits.length > 8 ? '，只列前 8 篇' : '') + '）',
      helpHits.slice(0, 8).map((h) => '<div class="hit"><h4><a href="#/help/' + enc(h.f) + '">' + esc(h.t) + '</a>' +
        ' <span class="muted">帮助 · help/' + esc(h.f) + '</span></h4><p>' + h.sn + '</p></div>').join('')) : '';
    const ph = pageHits(cq);
    const pageBox = ph.length ? section('讲这个的页面', '<div class="cards2">' + ph.map((r) => '<a class="c2" href="#/' + r[0] + '"><b>' + esc(r[1]) + '</b><span>' + esc(r[3] || '') + '</span></a>').join('') + '</div>') : '';
    const comp = '<div class="combo"><b>组合筛</b>：<a class="tag" href="#/combo">用下面的下拉框拼条件</a> <span class="muted">（也可以直接在搜索框里写，例如「门派 少林 伤害>=100 剑」）</span></div>';
    const nearHits = res.length || hits.length || helpHits.length || ph.length ? [] : nearNames(cq);
    const nearBox = nearHits.length ? section('你是不是想找',
      '<div class="cards2">' + nearHits.map((e) => '<a class="c2" href="#/' + e[0] + '/' + enc(e[1]) + '"><b>' + esc(e[2]) + '</b><span>' + esc(KIND[e[0]] || '') + ' · ' + esc(e[3] || '') + '</span></a>').join('') + '</div>' +
      '<p class="muted">差一个字或两个字打颠倒时，这里会猜你想找什么。</p>') : '';
    if (!res.length) {
      const none = (hits.length || helpHits.length || ph.length || nearHits.length) ? '' : '<p class="muted">没有找到「' + esc(q) + '」。换个说法试试：门派名、武功名、人物名，或者按条件搜——例如 <code>门派 少林</code>、<code>地方 扬州</code>、<code>卖 刀</code>、<code>掉 秘籍</code>、<code>经验&gt;=50000</code>；也可以搜 help 里的原文，或去 <a href="#/combo">组合筛</a> 拼条件。</p>';
      return '<h2 class="visually-hidden">搜索「' + esc(q) + '」</h2>' + pageBox + hitBox + helpBox + nearBox + none + comp + eg;
    }
    return '<h2 class="visually-hidden">搜索「' + esc(q) + '」</h2>' + pageBox + looseNote + listPage(res, '#/search/' + enc(q), page, (e) => row('#/' + e[0] + '/' + enc(e[1]), e[2], KIND[e[0]], e[3])) + hitBox + helpBox + comp + eg;
  }



  // ---------- 详情包：首屏只拿名字，点进某个条目/列表需要数值时再补 ----------
  let detailsLoading = null;
  function ensureDetails() {
    if (!D.__details && !detailsLoading) detailsLoading = Promise.all(['skills', 'npcs', 'items'].map(async (k) => {
      const r = await fetch(enc(game) + '.' + k + '.json');
      if (!r.ok) throw new Error(k + ' HTTP ' + r.status);
      const d = await r.json();
      if (!d || !d[k] || typeof d[k] !== 'object' || Array.isArray(d[k])) throw new Error(k + ' 数据格式不正确');
      return d;
    })).then((ds) => {
      // Only publish complete packs: a failed download is not a data gap.
      for (const d of ds) for (const [field, m] of Object.entries(d)) {
        const block = D[field];
        if (!block) continue;
        for (const [id, v] of Object.entries(m)) if (block[id]) block[id] = Object.assign(block[id], v);
      }
      D.__details = 1; IDX = null; RD = null; buildIndex();
    }).catch((e) => { detailsLoading = null; throw e; });
    return Promise.all([D.__details ? Promise.resolve() : detailsLoading, ensureHelp()]);
  }
  // help 篇章包（门派简介、公共武学专题、系统说明）也跟着详情一起要
  let helpLoading = null;
  function ensureHelp() {
    if (D.helpIdx) return Promise.resolve();
    if (!helpLoading) helpLoading = fetch(enc(game) + '.help.json').then((r) => { if (!r.ok) throw new Error(r.status); return r.json(); })
      .then((d) => { D.helpIdx = d || {}; }).catch((e) => { helpLoading = null; throw e; });
    return helpLoading;
  }
  let helpTextLoading = null;
  function ensureHelpText() {
    // Older full metadata already has the bodies, so no new file is required.
    if (!D.helpTextPending) return Promise.resolve();
    if (!helpTextLoading) helpTextLoading = fetch(enc(game) + '.help-text.json').then((r) => {
      if (!r.ok) throw new Error('help-text HTTP ' + r.status);
      return r.json();
    }).then((d) => {
      if (!d || !Array.isArray(d.help) || d.help.some((h) => !h || typeof h.k !== 'string' || typeof h.t !== 'string' || typeof h.x !== 'string')) throw new Error('帮助正文数据格式不正确');
      const keys = new Set(d.help.map((h) => h.k));
      if (!(D.help || []).every((h) => keys.has(h.k))) throw new Error('帮助正文不完整');
      D.help = d.help;
      D.helpTextPending = false;
      TIDX = null;
    }).catch((e) => { helpTextLoading = null; throw e; });
    return helpTextLoading;
  }
  // 哪些列表要显示名字以外的信息（数值、门派、在哪），就先补详情
  const DETAIL_KINDS = ['skill', 'learnskill', 'start', 'npc', 'item', 'room', 'npcs', 'items', 'skills', 'rooms', 'refresh', 'life', 'economy', 'fams', 'fam', 'power', 'learn', 'shops', 'find', 'gear', 'slot', 'pfm', 'search', 'plan', 'me', 'verify', 'quest', 'tree', 'route', 'story', 'line', 'net', 'walk', 'mark', 'place', 'check', 'gates', 'stats', 'ask', 'combo', 'labels', 'about', 'atlas', 'region', 'rank', 'jj', 'meridian', 'org', 'trade', 'gem', 'cmd', 'forge', 'mount', 'penalty', 'auto', 'gap', 'cmp', 'tops', 'sale', 'swear', 'marry', 'title', 'level', 'daily', 'suit', 'fight', 'train', 'heal', 'school', 'attr', 'mall', 'pk', 'shimen', 'casino', 'escort', 'reborn', 'roadmap', 'dead', 'today', 'vip', 'invent', 'league', 'deep', 'fame', 'news', 'chat', 'settings', 'exp', 'nature', 'gift', 'steal', 'breakup', 'derive', 'beg', 'poison', 'combine', 'fuben' ];

  // ---------- 组合筛：下拉框拼条件，结果直接跳到搜索 ----------
  function comboPage() {
    // 下拉框里的选项从数据里取：门派、地方（区域名）、兵器类型
    const fams = Object.keys(D.fams || {}).filter((k) => (D.fams[k] || []).length).sort((a, b) => (D.fams[b] || []).length - (D.fams[a] || []).length);
    const regs = (Object.values(D.regions || {}).map((r) => r && r.name).filter(Boolean));
    const wts = [...new Set(Object.values(D.items).filter((i) => i.skt && i.dmg).map((i) => skName(i.skt)))].sort();
    const sel = (id, label, opts) => '<label>' + esc(label) + '<select id="' + id + '"><option value="">不限</option>' +
      opts.map((o) => '<option value="' + esc(o) + '">' + esc(o) + '</option>').join('') + '</select></label>';
    const pred = (label, field, ph) => '<label>' + esc(label) + ' <span class="pred"><select id="c-op-' + field + '"><option value=">=">≥</option><option value="<=">≤</option><option value=">">＞</option><option value="<">＜</option><option value="=">=</option></select><input id="c-num-' + field + '" type="number" placeholder="' + ph + '"></span></label>';
    return '<h2>组合筛</h2><div class="muted">用下拉框拼一条查询，结果和搜索框里打出来的完全一样（会显示在地址里，可以收藏）。人物按门派/地方/教什么/卖什么/身上有/掉什么；物品按兵器类型、伤害、防御、价钱；武功按等级（教到几级）和有几处能学。</div>' +
      '<form id="combo-form" class="routeform">' +
      sel('c-fam', '门派', fams) + sel('c-region', '地方', regs) + sel('c-wt', '兵器', wts) +
      '<label>能教<input id="c-teach" type="search" placeholder="武功名，如 内功"></label>' +
      '<label>卖<input id="c-sell" type="search" placeholder="卖什么，如 刀"></label>' +
      '<label>身上有<input id="c-carry" type="search" placeholder="如 药"></label>' +
      '<label>掉<input id="c-drop" type="search" placeholder="如 秘籍"></label>' +
      pred('经验', '经验', '50000') + pred('气血', '气血', '3000') + pred('内力', '内力', '500') + pred('年龄', '年龄', '40') +
      pred('伤害', '伤害', '100') + pred('防御', '防御', '15') + pred('价钱', '价钱', '10000') + pred('重量', '重量', '5000') + pred('教到等级', '等级', '150') + pred('有几处能学', '存世', '2') +
      '<label>还要包含<input id="c-word" type="search" placeholder="名字里的字，可空"></label>' +
      '<button class="btn">查</button></form>' +
      '<div class="note">数值条件不分对象：填「伤害」只命中物品，「经验」只命中人物，「教到等级」和「有几处能学」只命中武功；填了兵器类型就只看这类兵器，其它条件照样叠加（例如「门派 明教 伤害≥100」会同时列出明教的人和伤害够的武器）。</div>';
  }
  function comboQuery(v) {
    const parts = [];
    const push = (k, x) => { if (x) parts.push(k + ' ' + x); };
    push('门派', v.fam); push('地方', v.region); push('武器', v.wt); push('教', v.teach); push('卖', v.sell); push('身上有', v.carry); push('掉', v.drop);
    for (const field of ['经验', '气血', '内力', '年龄', '伤害', '防御', '价钱', '重量', '等级', '存世']) {
      const n = v['num-' + field]; if (n !== '' && n != null && !Number.isNaN(+n)) parts.push(field + (v['op-' + field] || '>=') + (+n));
    }
    if (v.word) parts.push(v.word);
    return parts.join(' ');
  }

  // ---------- 一键贴记号：谁打上这个记号、谁等着看它 ----------
  // 记号（mark）是游戏里记进度的小旗子，写在源码里的是「query("mark/xxx")」，看不出来是怎么打上的。
  // 这里用源码里的「读到某处」和「写到某处」把两头接起来：读的人 = 要看到它才给下一步的人，写的人 = 给你打上的人。
  function markWho(f) {
    const n = D.npcs[f] || D.items[f];
    if (n) return (D.npcs[f] ? npcLink(f) : itemLink(f));
    return '<code>' + esc(f) + '</code>';
  }
  const MARK_ROLE = { 2: '打上（问话/交东西时）', 1: '检查（要看它）' };
  function labelsPage(f, page) {
    const step = D.markStep || {};
    const asked = {}, needed = {};
    for (const [k, arr] of Object.entries(step)) for (const [file, role] of arr) {
      if (role === 2) (asked[k] = asked[k] || []).push(file);
      else if (role === 1) (needed[k] = needed[k] || []).push(file);
    }
    const marks = [...new Set(Object.keys(asked).concat(Object.keys(needed)))];
    // 只留有人打上、也有人检查的，那才是一条能走的链（材料里可能不全，缺一头在这里「－」）
    marks.sort((a, b) => ((needed[b] || []).length + (asked[b] || []).length) - ((needed[a] || []).length + (asked[a] || []).length));
    const head = '<h2>记号链</h2><div class="muted">每个记号两头都列出来：<b>谁打上</b>（问话、交东西、做动作时把记号记到你身上）和<b>谁要看</b>（见到这个记号才给下一步）。有了这两头，就能知道「先去找谁、再去找谁」。源码里读不出完整的问话原文时，只列出人。</div>';
    if (!f) {
      const both = marks.filter((k) => (asked[k] || []).length && (needed[k] || []).length);
      return head + '<div class="note">两头都查到的记号 <b>' + both.length + '</b> 个，共收录 ' + marks.length + ' 个。点开看具体是谁。</div>' +
        '<div class="tw"><table class="verify"><thead><tr><th>记号</th><th>谁打上</th><th>谁要看</th><th></th></tr></thead><tbody>' +
        both.slice(0, 80).map((k) => '<tr><td><code>' + esc(k) + '</code></td><td>' + (asked[k] || []).filter((x) => D.npcs[x]).map((x) => npcLink(x)).join('、') || asked[k].map((x) => '<code>' + esc(x) + '</code>').join('、') +
          '</td><td>' + (needed[k] || []).filter((x) => D.npcs[x]).map((x) => npcLink(x)).join('、') || '<span class="muted">－</span>' + needed[k].slice(0, 2).map((x) => '<code>' + esc(x) + '</code>').join('、') +
          '</td><td><a class="mini" href="#/labels/' + enc(k) + '">看</a></td></tr>').join('') + '</tbody></table></div>' +
        (marks.length > both.length ? '<p class="muted">另有 ' + (marks.length - both.length) + ' 个记号只查到一头（要么不知道谁打上，要么没人检查），也在<a href="#/mark">记号页</a>里。</p>' : '');
    }
    const a2 = asked[f] || [], u2 = needed[f] || [];
    return head + '<h3>' + esc(f) + '</h3>' +
      '<table class="verify"><thead><tr><th>角色</th><th>是谁</th><th>在哪</th><th></th></tr></thead><tbody>' +
      a2.map((x) => { const n = D.npcs[x]; const at = n && n.at[0]; return '<tr><td>' + MARK_ROLE[2] + '</td><td>' + markWho(x) + '</td><td>' + (at ? roomLink(at) : '') + '</td><td>' + (at ? goBtn(at, '去') : '') + '</td></tr>'; }).join('') +
      u2.map((x) => { const n = D.npcs[x]; const at = n && n.at[0]; return '<tr><td>' + MARK_ROLE[1] + '</td><td>' + markWho(x) + '</td><td>' + (at ? roomLink(at) : '') + '</td><td>' + (at ? goBtn(at, '去') : '') + '</td></tr>'; }).join('') +
      ((a2.length + u2.length) ? '' : '<tr><td colspan="4" class="muted">源码里没查到谁打上、谁检查这个记号。</td></tr>') + '</tbody></table>' +
      '<p class="muted"><a href="#/labels">← 全部记号</a></p>';
  }

  // ---------- 关于 / 数据导出 / 更新公告 ----------
  function csvOf(rows) { return rows.map((r) => r.map((c) => '"' + String(c == null ? '' : c).replace(/"/g, '""') + '"').join(',')).join('\r\n') }
  function download(name, text, type) {
    const b = new Blob(['\ufeff' + text], { type: (type || 'text/csv') + ';charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(b); a.download = name; a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  }

  // ---------- 情节：写死在函数里的那些事 ----------
  function storyList() {
    const out = [];
    for (const [f, n] of Object.entries(D.npcs || {})) {
      for (const st of n.story || []) {
        const ask = (n.qa || []).filter((e) => e.ans && e.ans.length);
        out.push({ f, n, st, ask });
      }
    }
    return out;
  }
  // ---------- 记号：隐藏剧情里的暗线 ----------
  // ---------- 一个人的剧情线：把问话、交物、给东西、记号串成一页 ----------
  function lineSteps(n, f) {
    const stepOf = (k) => {
      const arr = (D.markStep || {})[k] || [];
      const hit = arr.find((x) => x[0] === f);
      return hit ? hit[1] : 0;
    };
    const steps = [];
    for (const q of n.qa || []) {
      const ans = (q.ans && q.ans.length ? q.ans : [q.a]).filter(Boolean);
      steps.push({ t: 'ask', k: q.k, cond: q.cond || [], ans, give: q.give || [], items: q.items || [], ord: 0 });
    }
    for (const st of n.story || []) {
      const marks = st.marks || [];
      steps.push({
        t: st.kind === 'give' ? 'give' : 'do', ob: st.ob || '', cond: st.cond || [],
        say: (st.lines && st.lines[0]) || (st.say || [])[0] || '', hint: st.hint || '',
        gifts: st.gifts || [], learn: st.learn || [], marks, fn: st.fn || '',
        ord: marks.length ? (stepOf(marks[0]) || 99) : 50,
      });
    }
    // 有记号顺序的（他给你打上的第 N 个）排前面，其次问话，再次交物，最后其它
    return steps.sort((a, b) => (a.ord - b.ord) || (a.t === 'ask' ? -1 : 1));
  }
  const oneLine = (x) => String(x || '').replace(/\\n/g, ' ').replace(/\s+/g, ' ').trim();
  function lineStepHtml(st, i) {
    const head = '<b>' + (i + 1) + '. </b>';
    const where = [];
    if (st.cond.length) where.push('前提：' + esc(st.cond.join('、')));
    if (st.t === 'ask') {
      return head + '问他「<code>' + esc(st.k) + '</code>」' + (where.length ? '<div class="lreq">' + where.join('；') + '</div>' : '') +
        (st.ans.length ? '<div class="long">「' + esc(oneLine(st.ans[0])) + '」' + (st.ans.length > 1 ? '<span class="muted">（也可能说：' + st.ans.slice(1, 3).map((x) => '「' + esc(oneLine(x)) + '」').join('、') + '）</span>' : '') + '</div>' : '') +
        (st.give.length ? '<div>教给你：' + st.give.map((x) => '<span class="tag">' + esc(x) + '</span>').join(' ') + '</div>' : '') +
        ((st.items || []).length ? '<div>给：' + st.items.map((x) => itemLink(x)).join('、') + '</div>' : '');
    }
    let objHtml = '';
    if (st.ob) objHtml = D.items[st.ob] ? itemLink(st.ob) : '<code>' + esc(st.ob.split('/').pop()) + '</code>';
    else {
      const hit = (st.cond || []).map((c) => (/([a-z_]+)_times/.exec(c) || [])[1]).find(Boolean);
      const it = hit ? itemByBase(hit) : '';
      objHtml = it ? itemLink(it) + '<span class="muted">（源码里按「交过几次」算）</span>' : '<span class="muted">东西（源码里没写清是什么）</span>';
    }
    const act = st.t === 'give' ? '给他 ' + objHtml
      : '照着做一步（源码里的 <code>' + esc(st.fn) + '</code>）';
    return head + act + (where.length ? '<div class="lreq">' + where.join('；') + '</div>' : '') +
      (st.say ? '<div class="long">「' + esc(oneLine(st.say)) + '」</div>' : '') +
      (st.hint ? '<div class="muted">最后补一句：「' + esc(oneLine(st.hint)) + '」</div>' : '') +
      ((st.gifts || []).length ? '<div>给你：' + st.gifts.map((g) => (D.items[g] ? itemLink(g) : '<code>' + esc(g) + '</code>')).join('、') + '</div>' : '') +
      ((st.learn || []).length ? '<div>教你：' + st.learn.map((x) => '<span class="tag">' + esc(x) + '</span>').join(' ') + '</div>' : '') +
      ((st.marks || []).length ? '<div>记下：' + st.marks.map((k) => '<a href="#/mark/' + enc(k) + '"><code>' + esc(k) + '</code></a>').join('、') + '</div>' : '');
  }
  // 关系网：一个人打上的记号，正好是另一个人要看的 —— 这就是一条线索的传递。
  let LINKS = null;
  function netLinks() {
    if (LINKS) return LINKS;
    LINKS = [];
    const MS = D.markSrc || {}, MU = D.markUse || {};
    // 买卖记账类的记号（goods/…）人人都有，接起来没有意义，先剔掉
    const NOISE = /^(goods|item|money|trade|shop|sell|buy|store|bank|apply)\//;
    const isNpc = (x) => !!(D.npcs || {})[x];
    for (const [k, from] of Object.entries(MS)) {
      const to = MU[k] || [];
      if (!to.length || NOISE.test(k)) continue;
      if (from.length > 40 || to.length > 40) continue;
      for (const a of from) for (const b of to) if (a !== b && isNpc(a) && isNpc(b)) LINKS.push({ k, a, b });
    }
    return LINKS;
  }
  // 「他说话时提到了谁」：把问话的回答、对白里的别人的名字找出来。
  let MENTION = null, MENTION_F = null;
  function mentionIndex() {
    if (MENTION) return MENTION;
    MENTION = new Map(); MENTION_F = new Map();
    const names = [];
    for (const [f, n] of Object.entries(D.npcs || {})) {
      const nm = String((n && n.name) || '').trim();
      if (nm.length >= 2 && nm.length <= 5) names.push([nm, f]);
    }
    // 长名字优先：「张三丰」不该被「张三」抢走
    names.sort((a, b) => b[0].length - a[0].length);
    const textsOf = (n) => {
      const out = [];
      for (const q of n.qa || []) {
        const ans = (q.ans && q.ans.length ? q.ans : [q.a]).filter(Boolean).map(String);
        out.push([q.k, String(q.k || '') + ' ' + ans.join(' ')]);
      }
      for (const st of n.story || []) for (const t of (st.lines || st.say || [])) if (t) out.push([st.fn || '剧情', String(t)]);
      return out;
    };
    for (const [f, n] of Object.entries(D.npcs || {})) {
      for (const [k, t] of textsOf(n)) {
        for (const [nm, tf] of names) {
          if (tf === f || t.indexOf(nm) < 0) continue;
          if (!MENTION.has(tf)) MENTION.set(tf, []);
          const arr = MENTION.get(tf);
          if (!arr.some((x) => x.from === f)) arr.push({ from: f, k });
          if (!MENTION_F.has(f)) MENTION_F.set(f, []);
          const brr = MENTION_F.get(f);
          if (!brr.some((x) => x.to === tf)) brr.push({ to: tf, k });
        }
      }
    }
    return MENTION;
  }
  function mentionsIn(f) {
    mentionIndex();
    return (MENTION_F && MENTION_F.get(f)) || [];
  }
  function mentionsOf(f) {
    mentionIndex();
    return MENTION.get(f) || [];
  }

  function netPage(key) {
    const links = netLinks();
    if (key) {
      const f = key, out = links.filter((x) => x.a === f), inc = links.filter((x) => x.b === f);
      const nm = (g) => (D.npcs[g] ? npcLink(g) : roomLink(g)) || esc(g);
      return '<h2>' + (D.npcs[f] ? esc(D.npcs[f].name) : esc(f)) + ' 的线索</h2>' +
        '<div class="muted">按记号接起来：他打上的记号，谁在看；他看的记号，又是谁打上的。</div>' +
        section('他把线索递给（' + new Set(out.map((x) => x.b)).size + '）', out.length ? '<table><tr><th>看这个记号的人</th><th>靠哪个记号</th></tr>' +
          [...new Map(out.map((x) => [x.b + '|' + x.k, x])).values()].map((x) => '<tr><td>' + nm(x.b) + '</td><td><a href="#/mark/' + enc(x.k) + '"><code>' + esc(x.k) + '</code></a></td></tr>').join('') + '</table>'
          : '<p class="muted">他打上的记号没有人要看。</p>') +
        section('线索从谁来（' + new Set(inc.map((x) => x.a)).size + '）', inc.length ? '<table><tr><th>打这个记号的人</th><th>靠哪个记号</th></tr>' +
          [...new Map(inc.map((x) => [x.a + '|' + x.k, x])).values()].map((x) => '<tr><td>' + nm(x.a) + '</td><td><a href="#/mark/' + enc(x.k) + '"><code>' + esc(x.k) + '</code></a></td></tr>').join('') + '</table>'
          : '<p class="muted">他看的记号没有人写。</p>') +
        '<p><a class="btn" href="#/net">看整张关系网 →</a></p>';
    }
    // 全图：按人名的「谁 → 谁」合并（同名的多个文件算一个人），最多 120 条
    const nmOf = (g) => ((D.npcs[g] || {}).name || g);
    const key2 = (x) => nmOf(x.a) + '>' + nmOf(x.b);
    const agg = new Map();
    for (const x of links) {
      if (nmOf(x.a) === nmOf(x.b)) continue;
      const k = key2(x);
      if (!agg.has(k)) agg.set(k, { a: x.a, b: x.b, marks: [] });
      const g = agg.get(k);
      if (g.marks.indexOf(x.k) < 0) g.marks.push(x.k);
    }
    const rows = [...agg.values()].sort((p1, p2) => p2.marks.length - p1.marks.length);
    const nm = (g) => (D.npcs[g] ? npcLink(g) : roomLink(g)) || esc(g);
    const seen = new Set(rows.flatMap((r) => [r.a, r.b]));
    return '<h2>线索关系网</h2><div class="muted">游戏里传线索的方式很土：有人在你身上打个记号，另一个看到这个记号才肯往下讲。下面就是「谁 → 谁」的连法，' +
      agg.size + ' 条边、' + seen.size + ' 个人。点一个人看他自己的上下游。</div>' +
      '<table class="net-list"><tr><th>从谁</th><th>到谁</th><th>靠哪些记号</th></tr>' + rows.slice(0, 120).map((r) => '<tr><td><a href="#/net/' + enc(r.a) + '">' + nm(r.a) + '</a></td><td><a href="#/net/' + enc(r.b) + '">' + nm(r.b) + '</a></td><td>' +
        r.marks.slice(0, 3).map((k) => '<a href="#/mark/' + enc(k) + '"><code>' + esc(k) + '</code></a>').join('、') + (r.marks.length > 3 ? ' 等 ' + r.marks.length + ' 个' : '') + '</td></tr>').join('') + '</table>' +
      (rows.length > 120 ? '<p class="muted">另有 ' + (rows.length - 120) + ' 条</p>' : '') +
      '<div class="note">只统计「一个人打上、另一个人要看」的记号；NPC 之间没有真正的任务表，这条边是从源码推出来的。</div>' +
      section('画成图', '<div class="netwrap"><canvas id="netcanvas" width="1040" height="620"></canvas></div>' +
        '<p class="muted">同一条线的结点挨在一起；点圆点看那个人的上下游。</p>') +
      section('断掉的地方', (() => {
        const broken = Object.entries(D.markSrc || {}).filter(([k, v]) => v.length && !((D.markUse || {})[k] || []).length && !/^(goods|item|money|trade|shop|apply)\//.test(k));
        const ghost = Object.entries(D.markUse || {}).filter(([k, v]) => v.length && !((D.markSrc || {})[k] || []).length && !/^(goods|item|money|trade|shop|apply)\//.test(k));
        return '<div class="muted">这些记号有人打上，但源码里没有人看（' + broken.length + ' 个）；反过来的「有人要看、没人写」有 ' + ghost.length + ' 个。它们多半是计数、仇恨、临时标记，不一定是断掉的剧情。</div>' +
          '<div class="cards2">' +
          '<div><h4>打上了却没人看</h4><table><tr><th>记号</th><th>谁打上</th></tr>' + broken.slice(0, 40).map(([k, v]) => '<tr><td><a href="#/mark/' + enc(k) + '"><code>' + esc(k) + '</code></a></td><td>' +
            v.slice(0, 3).map((f) => (D.npcs[f] ? npcLink(f) : esc(f))).join('、') + (v.length > 3 ? ' 等 ' + v.length + ' 处' : '') + '</td></tr>').join('') + '</table></div>' +
          '<div><h4>有人在等，却没人写</h4><table><tr><th>记号</th><th>谁在看</th></tr>' + ghost.slice(0, 40).map(([k, v]) => '<tr><td><a href="#/mark/' + enc(k) + '"><code>' + esc(k) + '</code></a></td><td>' +
            v.slice(0, 3).map((f) => (D.npcs[f] ? npcLink(f) : esc(f))).join('、') + (v.length > 3 ? ' 等 ' + v.length + ' 处' : '') + '</td></tr>').join('') + '</table></div>' +
          '</div>';
      })());
  }
  // 画关系图：按「连通块」分簇，每簇一个圆心，簇内按圆周排
  function bindNetGraph() {
    const cv = document.getElementById('netcanvas');
    if (!cv) return;
    const links = netLinks();
    const nmOf = (g) => ((D.npcs[g] || {}).name || g);
    const edges = [];
    const seenE = new Set();
    for (const x of links) {
      if (nmOf(x.a) === nmOf(x.b)) continue;
      const k = x.a + '>' + x.b;
      if (seenE.has(k)) continue;
      seenE.add(k); edges.push(x);
    }
    // 连通块
    const adj = new Map();
    const add = (u, v) => { if (!adj.has(u)) adj.set(u, new Set()); if (!adj.has(v)) adj.set(v, new Set()); adj.get(u).add(v); adj.get(v).add(u); };
    for (const e of edges) add(e.a, e.b);
    const nodes = [...adj.keys()];
    const comp = new Map();
    let ci = 0;
    for (const n of nodes) {
      if (comp.has(n)) continue;
      const q = [n]; comp.set(n, ci);
      while (q.length) { const u = q.pop(); for (const v of adj.get(u) || []) if (!comp.has(v)) { comp.set(v, ci); q.push(v); } }
      ci++;
    }
    const groups = [...new Set(comp.values())].map((c) => nodes.filter((n) => comp.get(n) === c))
      .sort((a, b) => b.length - a.length);
    const W = cv.width, H = cv.height;
    const pos = new Map();
    const cols = Math.min(4, groups.length) || 1;
    const cellW = W / cols, cellH = H / Math.ceil(groups.length / cols);
    groups.forEach((g, gi) => {
      const cx = cellW * (gi % cols) + cellW / 2, cy = cellH * Math.floor(gi / cols) + cellH / 2;
      const R = Math.max(18, Math.min(cellW, cellH) / 2 - 26);
      g.forEach((n, i) => pos.set(n, { x: cx + Math.cos(i / g.length * Math.PI * 2) * R, y: cy + Math.sin(i / g.length * Math.PI * 2) * R }));
    });
    const ctx = cv.getContext('2d');
    const light = document.documentElement.dataset.theme === 'light';
    ctx.clearRect(0, 0, W, H);
    ctx.strokeStyle = light ? 'rgba(60,110,160,0.35)' : 'rgba(140,190,235,0.30)';
    ctx.lineWidth = 1;
    for (const e of edges) {
      const a = pos.get(e.a), b = pos.get(e.b);
      if (!a || !b) continue;
      ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke();
    }
    cv.__nodes = [];
    for (const n of nodes) {
      const p = pos.get(n);
      if (!p) continue;
      const name = nmOf(n);
      ctx.beginPath(); ctx.arc(p.x, p.y, 4.5, 0, Math.PI * 2);
      ctx.fillStyle = light ? '#2b6cb0' : '#8cf'; ctx.fill();
      ctx.fillStyle = light ? '#333' : '#ddd';
      ctx.font = '11px system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(name.length > 5 ? name.slice(0, 5) : name, p.x, p.y - 7);
      cv.__nodes.push({ x: p.x, y: p.y, f: n });
    }
    cv.onclick = (ev) => {
      const r = cv.getBoundingClientRect();
      const mx = (ev.clientX - r.left) * (cv.width / r.width), my = (ev.clientY - r.top) * (cv.height / r.height);
      let best = null;
      for (const nd of cv.__nodes) { const d = (nd.x - mx) ** 2 + (nd.y - my) ** 2; if (!best || d < best.d) best = { d, f: nd.f }; }
      if (best && best.d < 400) location.hash = '#/net/' + enc(best.f);
    };
    cv.style.cursor = 'pointer';
  }
  // 剧情缺口：只有问话、没有动作的人
  function lineGapPage() {
    const rows = Object.entries(D.npcs || {}).filter(([, n]) => (n.qa || []).length && !(n.story || []).length)
      .map(([f, n]) => ({ f, n, q: n.qa.length, cond: n.qa.filter((x) => (x.cond || []).length).length }))
      .sort((a, b) => b.q - a.q);
    return '<h2>只有问话、没有动作的人</h2><div class="muted">' + rows.length + ' 个 NPC 能被问，但源码里没有交物/给东西的动作。他们的回答通常只是线索 —— 真正的下一步在别人身上。</div>' +
      '<table><tr><th>谁</th><th>在哪</th><th>能问</th><th>要条件的</th><th>提到他的人数</th></tr>' + rows.slice(0, 150).map((x) => '<tr><td><a href="#/line/' + enc(x.f) + '">' + esc(x.n.name) + '</a>' +
        (x.n.title ? ' <span class="muted">' + esc(x.n.title) + '</span>' : '') + '</td><td class="n">' + esc(((x.n.at || [])[0] || '').split('/')[2] || '') + '</td><td>' + x.q + '</td><td>' + x.cond +
        '</td><td>' + (mentionsOf(x.f).length || '') + '</td></tr>').join('') + '</table>' +
      (rows.length > 150 ? '<p class="muted">另有 ' + (rows.length - 150) + ' 个</p>' : '') +
      '<p><a class="btn" href="#/line">回到有动作的那些人 →</a></p>';
  }

  function linePage(f) {
    const n = D.npcs[f];
    if (!n) return notFound();
    const steps = lineSteps(n, f);
    const places = (n.at || []).filter(Boolean);
    const rplaces = (n.randAt || []).filter(Boolean);
    const given = Object.keys(D.markSrc || {}).filter((k) => (D.markSrc[k] || []).indexOf(f) >= 0);
    const read = Object.keys(D.markUse || {}).filter((k) => (D.markUse[k] || []).indexOf(f) >= 0);
    return '<h2>' + esc(n.name) + (n.nick ? ' <span class="muted">' + esc(n.nick) + '</span>' : '') + '</h2>' +
      '<div class="muted">' + (n.title ? esc(n.title) + ' · ' : '') + (n.fam ? esc(n.fam.n) + ' · ' : '') +
      esc(n.gender || '') + (n.lv ? ' · ' + n.lv + ' 级' : '') +
      (places.length ? ' · 在 ' + places.map((p) => esc(roomName(p))).join('、') : rplaces.length ? ' · 随机刷新：' + esc(roomName(rplaces[0])) + (rplaces.length > 1 ? ' 等 ' + rplaces.length + ' 间' : '') : '') + '</div>' +
      section('一条线走下来', steps.length ? '<ol class="chain">' + steps.map((st, i) => '<li>' + lineStepHtml(st, i) + '</li>').join('') + '</ol>' +
        '<div class="note">顺序是从源码里读出来的先后（他打记号的次序 + 问话/交物的分类），不是任务日志；同一条线里可能有几个分支，要按你身上有什么来。</div>'
        : '<p class="muted">这个人身上没有单独的剧情动作，可能只是普通 NPC 或只有买卖。</p>') +
      (places.length ? section('在哪找他', '<table>' + places.map((p) => '<tr><td>' + roomLink(p) + '</td><td class="n">' + (near(p) ? near(p).n + ' 步' : '走不到') +
        '</td><td>' + goBtn(p, '去') + '</td></tr>').join('') + '</table>') :
        rplaces.length ? section('可能随机刷新的房间', '<table>' + rplaces.map((p) => '<tr><td>' + roomLink(p) + '</td><td class="n">随机刷新</td><td>' + goBtn(p, '去') + '</td></tr>').join('') +
          '</table><p class="muted">这些房间每次加载会从名单里随机刷出，不是固定位置。</p>') : '') +
      (given.length ? section('他打上的记号（' + given.length + '）', '<div class="tags">' + given.map((k) => '<a class="tag" href="#/mark/' + enc(k) + '">' + esc(k) + '</a>').join('') + '</div>') : '') +
      (read.length ? section('他要看的记号（' + read.length + '）', '<div class="tags">' + read.map((k) => '<a class="tag" href="#/mark/' + enc(k) + '">' + esc(k) + '</a>').join('') + '</div>') : '') +
      section('他的线索递给谁', (() => {
        const outs = netLinks().filter((x) => x.a === f);
        if (!outs.length) return '<p class="muted">他打上的记号，没有别人要看。</p>';
        const uniq = [...new Map(outs.map((x) => [x.b + '|' + x.k, x])).values()];
        return '<table><tr><th>看这个记号的人</th><th>靠哪个记号</th></tr>' + uniq.map((x) => '<tr><td>' + (D.npcs[x.b] ? npcLink(x.b) : roomLink(x.b)) + '</td><td><a href="#/mark/' + enc(x.k) + '"><code>' + esc(x.k) + '</code></a></td></tr>').join('') + '</table>' +
          '<p><a class="btn" href="#/net/' + enc(f) + '">看这个人上下游的整条线 →</a></p>';
      })()) +
      (mentionsIn(f).length ? section('他说的话里提到（' + mentionsIn(f).length + '）', '<div class="tags">' + mentionsIn(f).map((x) =>
        '<a class="tag" href="#/line/' + enc(x.to) + '">' + esc((D.npcs[x.to] || {}).name || x.to) + '</a>').join('') + '</div>') : '') +
      section('他这个人', '<p><a class="btn" href="#/npc/' + enc(f) + '">看完整的人物卡（问话、买卖、身上有什么）→</a></p>');
  }
  function linesIndex(gap) {
    if (gap) return lineGapPage();
    const rows = Object.entries(D.npcs || {})
      .map(([f, n]) => ({ f, n, steps: (n.story || []).length + (n.qa || []).length }))
      .filter((x) => x.n.story && x.n.story.length)
      .sort((a, b) => b.steps - a.steps);
    return '<h2>人物剧情线</h2><div class="muted">' + rows.length + ' 个人身上有自己的小剧情：问什么、给什么、记什么记号。点进去看成一条线。</div>' +
      (section('按门派看', (() => {
        const byFam = {};
        for (const x of rows) {
          const fk = x.n.fam ? x.n.fam.n : '';
          if (!fk) continue;
          (byFam[fk] = byFam[fk] || []).push(x);
        }
        const ks = Object.keys(byFam).sort((a, b) => byFam[b].length - byFam[a].length);
        if (!ks.length) return '';
        return '<table><tr><th>门派</th><th>有剧情的人</th><th>是谁</th></tr>' + ks.slice(0, 30).map((fk) => '<tr><td><a href="#/fam/' + enc(fk) + '">' + esc(fk) + '</a></td><td>' + byFam[fk].length + '</td><td>' +
          byFam[fk].slice(0, 6).map((x) => '<a href="#/line/' + enc(x.f) + '">' + esc(x.n.name) + '</a>').join('、') + (byFam[fk].length > 6 ? '…' : '') + '</td></tr>').join('') + '</table>';
      })())) +
      (section('别的看法', '<p><a class="btn" href="#/net">整张线索关系网 →</a> <a class="btn" href="#/line?f=gap">只有问话、没有动作的人 →</a></p>')) +
      (rows.length ? '<table><tr><th>谁</th><th>在哪</th><th>情节</th><th>能问</th></tr>' + rows.map((x) => '<tr><td><a href="#/line/' + enc(x.f) + '">' + esc(x.n.name) + '</a>' +
        (x.n.title ? ' <span class="muted">' + esc(x.n.title) + '</span>' : '') + '</td><td class="n">' + esc(((x.n.at || [])[0] || '').split('/')[2] || '') + '</td><td>' + (x.n.story || []).length +
        '</td><td>' + (x.n.qa || []).length + '</td></tr>').join('') + '</table>' : '<p class="muted">没有。</p>');
  }

  function markPage(key) {
    const MS = D.markSrc || {}, MU = D.markUse || {};
    const keys = [...new Set([...Object.keys(MS), ...Object.keys(MU)])];
    const sceneOf = (f) => ((f || '').split('/')[2] || 'other');
    if (!key) {
      const rows = keys.map((k) => ({ k, set: (MS[k] || []), use: (MU[k] || []) }))
        .filter((x) => x.use.length || x.set.length)
        .sort((a, b) => (b.use.length + b.set.length) - (a.use.length + a.set.length));
      const both = rows.filter((x) => x.set.length && x.use.length);
      return '<h2>记号</h2><div class="muted">游戏里有些东西不写在身上，而是挂一个「记号」：某人给你打上，另一个人看到才肯往下走。一共 ' + rows.length +
        ' 个记号，其中 ' + both.length + ' 个既有人打上、也有人要看。</div>' +
        '<div class="note">这些记号只在当次登录里有效（重启就清），所以下面的「谁给」「谁要」是源码里读到的人和地方，不是一次通关的完整顺序。</div>' +
        '<table><tr><th>记号</th><th>谁打上</th><th>谁要看</th></tr>' + rows.slice(0, 120).map((x) => '<tr><td><a href="#/mark/' + enc(x.k) + '"><code>' + esc(x.k) + '</code></a></td><td>' +
          (x.set.length ? x.set.slice(0, 3).map((f) => atLink(f, sceneOf(f))).join('、') : '<span class="muted">没人写</span>') + '</td><td>' +
          (x.use.length ? x.use.slice(0, 3).map((f) => atLink(f, sceneOf(f))).join('、') : '<span class="muted">没人看</span>') + '</td></tr>').join('') + '</table>' +
        (rows.length > 120 ? '<p class="muted">另有 ' + (rows.length - 120) + ' 个</p>' : '');
    }
    const set = MS[key] || [], use = MU[key] || [];
    const stepOf = (f) => { const arr = (D.markStep && D.markStep[key]) || []; const hit = arr.find((x) => x[0] === f); return hit ? hit[1] : 0; };
    const nextOf = (f, i) => {
      if (!i) return null;
      let best = null;
      for (const [k2, arr] of Object.entries(D.markStep || {})) {
        if (k2 === key) continue;
        for (const [f2, i2] of arr) if (f2 === f && i2 > i && (!best || i2 < best.i)) best = { k: k2, i: i2 };
      }
      return best;
    };
    const npcOf = (f) => (D.npcs[f] ? npcLink(f) : roomLink(f) || '<span class="muted">' + esc(f) + '</span>');
    return '<h2><code>' + esc(key) + '</code></h2><div class="muted">一个隐藏剧情里的记号。</div>' +
      section('谁打上这个记号（' + set.length + '）', set.length ? '<table><tr><th>谁</th><th>在哪</th><th>这是他给的第几步</th><th>他之后还会给</th></tr>' + set.map((f) => {
        const i = stepOf(f), nx = nextOf(f, i);
        return '<tr><td>' + npcOf(f) + '</td><td class="n">' + esc(sceneOf(f)) + '</td><td>' + (i ? '第 ' + i + ' 步' : '—') +
          '</td><td>' + (nx ? '<a href="#/mark/' + enc(nx.k) + '"><code>' + esc(nx.k) + '</code></a>' : '—') + '</td></tr>';
      }).join('') + '</table>' : '<p class="muted">源码里没找到写它的地方。</p>') +
      section('谁会看这个记号（' + use.length + '）', use.length ? '<table>' + use.map((f) => '<tr><td>' + npcOf(f) + '</td><td class="n">' + esc(sceneOf(f)) + '</td></tr>').join('') + '</table>' : '<p class="muted">源码里没找到读它的地方。</p>') +
      section('往后走', (() => {
        const ch = markChain(key, 4);
        if (ch.length < 2) return '<p class="muted">看不出来下一步。看这个记号的人，没有再给别的记号。</p>';
        return '<ol class="chain">' + ch.map((k, i) => '<li>' + (i === 0 ? '<b>现在</b> ' : '接着 ') +
          '<a href="#/mark/' + enc(k) + '"><code>' + esc(k) + '</code></a>' +
          (i > 0 ? ' <span class="muted">（上一个的持有人也会给这个）</span>' : '') + '</li>').join('') + '</ol>' +
          '<div class="note">这条线是从源码推的：看了前一个记号的人，刚好也是给后一个记号的人。游戏里不一定非要按这个顺序。</div>';
      })()) +
      (set.length && use.length ? '<div class="note">顺着读：先找上面列的第一个，再去找「谁会看」里那个。</div>' : '');
  }
  // 记号链：有人「看了 A 才肯给你 B」，顺着这条线就能看出先后。
  function markChain(key, max) {
    const MS = D.markSrc || {}, MU = D.markUse || {};
    const out = [key], seen = new Set([key]);
    let cur = key;
    for (let i = 0; i < (max || 4); i++) {
      let nxt = null;
      for (const f of (MU[cur] || [])) {
        for (const [k2, arr] of Object.entries(MS)) {
          if (seen.has(k2)) continue;
          if (arr.indexOf(f) >= 0) { nxt = k2; break; }
        }
        if (nxt) break;
      }
      if (!nxt) break;
      out.push(nxt); seen.add(nxt); cur = nxt;
    }
    return out;
  }

  function atLink(f, scene) {
    return (D.npcs[f] ? npcLink(f) : roomLink(f)) || ('<span class="muted">' + esc(f) + '</span>');
  }

  function placesPage(key) {
    const S = D.scenes || {};
    if (!key) {
      const rows = Object.entries(S).filter(([, v]) => v.rooms).sort((a, b) => b[1].rooms - a[1].rooms);
      return '<h2>哪一带有什么</h2><div class="muted">按地图上的「片」分：这一带住着哪些门派的人、有多少间房、哪些人常在这条街转。共 ' + rows.length + ' 处。</div>' +
        '<div class="cards2">' + rows.map(([k, v]) => {
          const fams = Object.entries(v.fams).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([f, n]) => esc(f) + ' ' + n).join('、');
          const nm = (D.regions[k] || {}).name || k;
          return '<a class="isl" href="#/place/' + enc(k) + '"><b>' + esc(nm) + '</b><span>' + v.rooms + ' 间房 · ' + v.npcs + ' 人' + (fams ? ' · ' + fams : '') + '</span></a>';
        }).join('') + '</div>';
    }
    const v = S[key];
    if (!v) return notFound();
    const nm = (D.regions[key] || {}).name || key;
    const fams = Object.entries(v.fams).sort((a, b) => b[1] - a[1]);
    const inKey = (r) => (r || '').split('/')[2] === key;
    const ppl = Object.entries(D.npcs || {}).filter(([, n]) => inKey((n.at || [])[0]));
    // 只在某些房间随机刷新的人不会出现在固定住户里；这一带如果正好是他们的刷新点，要单列，不能当没有。
    const randPpl = Object.entries(D.npcs || {}).filter(([, n]) => !(n.at || []).length && (n.randAt || []).some(inKey));
    return '<h2>' + esc(nm) + '</h2><div class="muted">' + v.rooms + ' 间房 · ' + ppl.length + ' 个人' + (randPpl.length ? ' · 另有 ' + randPpl.length + ' 人随机刷新' : '') + '</div>' +
      (fams.length ? section('出没的门派', '<table>' + fams.map(([f, n]) => '<tr><td><a href="#/fams">' + esc(f) + '</a></td><td>' + n + ' 人</td></tr>').join('') + '</table>') : '') +
      section('这里有谁', ppl.length ? '<table>' + ppl.slice(0, 200).map(([f, n]) => '<tr><td>' + npcLink(f) + '</td><td class="n">' + esc(n.fam ? n.fam.n : '') + '</td><td>' + esc(n.title || '') + '</td><td>' + roomLink((n.at || [])[0] || '') + '</td></tr>').join('') + '</table>' + (ppl.length > 200 ? '<p class="muted">另有 ' + (ppl.length - 200) + ' 人</p>' : '') : '') +
      (randPpl.length ? section('可能随机刷新的人', '<table>' + randPpl.slice(0, 200).map(([f, n]) => {
        const rs = (n.randAt || []).filter(inKey);
        return '<tr><td>' + npcLink(f) + '</td><td class="n">' + esc(n.fam ? n.fam.n : '') + '</td><td>' + esc(n.title || '') + '</td><td>' +
          '<span class="muted">随机刷新：</span>' + rs.slice(0, 2).map((r) => roomLink(r)).join('、') + (rs.length > 2 ? ' 等 ' + rs.length + ' 间' : '') + '</td></tr>';
      }).join('') + '</table>' + (randPpl.length > 200 ? '<p class="muted">另有 ' + (randPpl.length - 200) + ' 人</p>' : '') +
        '<p class="muted">这些房间每次加载会从名单里随机刷出，不能当成固定住户；门派人数也没有把他们算进去。</p>') : '') +
      (section('图上看看', '<p><a class="btn" href="#/atlas/' + enc((D.fly || []).find((x) => (x.room || '').split('/')[2] === key) ? key : key) + '">在交互全景图上打开「' + esc(nm) + '」→</a></p>'));
  }

  // 房间机关：一条的说明。情节页和房间页共用同一份数据（D.roomActs）。
  // 源码里只写了文件名（chai），顺手对上物品页
  let ITEMBASE = null;
  function itemByBase(name) {
    if (!ITEMBASE) {
      ITEMBASE = new Map();
      for (const k of Object.keys(D.items)) {
        const b = k.split('/').pop();
        if (!ITEMBASE.has(b)) ITEMBASE.set(b, k);
      }
    }
    return ITEMBASE.get(name) || (D.items[name] ? name : '');
  }
  function actParts(a) {
    const parts = [];
    if ((a.cond || []).length) parts.push('要' + a.cond.join('、'));
    if ((a.say || []).length) parts.push('说「' + esc(a.say[0]) + '」' + (a.say.length > 1 ? '（另有 ' + (a.say.length - 1) + ' 句）' : ''));
    if ((a.give || []).length) parts.push('给' + a.give.map((g) => { const it = itemByBase(g); return it ? itemLink(it) : '<span class="muted">源码名 ' + esc(g) + '</span>'; }).join('、'));
    if ((a.mark || []).length) parts.push('记下「' + a.mark.map((x) => esc(x)).join('、') + '」');
    if ((a.to || []).length) parts.push('把人送到' + a.to.map((t) => (D.rooms[t] ? roomLink(t) : esc(t))).join('、'));
    return parts.length ? parts.join('；') : '<span class="muted">只是句台词</span>';
  }
  function actRows(list) {
    return '<table class="story"><tr><th>在哪</th><th>敲什么</th><th>会发生什么</th><th></th></tr>' + list.map(({ f, a }) =>
      '<tr><td>' + roomLink(f) + '</td><td class="n"><code>' + esc(a.v) + '</code></td><td>' + actParts(a) + '</td><td>' +
      goBtn(f, '去') + '</td></tr>').join('') + '</table>';
  }

  // 攻略链：记号把人和地方串起来 —— A 给你一个记号，B（或某个房间）要看这个记号，才肯往下走。
  // 数据全部来自源码扫描（D.markSrc / D.markUse / D.markStep / D.roomActs），不是官方攻略。
  let WCH = null;
  function walkChains() {
    if (WCH) return WCH;
    const MS = D.markSrc || {}, MU = D.markUse || {};
    // 买卖、骑乘、上下线这类记号人人都有，接起来没意义
    const NOISE = /^(goods|item|money|trade|shop|sell|buy|store|bank|apply|beast|time|last|web_log|ip|link_ob|body_ob|moved|logout|inputed|reply|temp_loaded|static|fight_team|owner)/;
    const ok = (x) => !!(D.npcs || {})[x] || !!(D.rooms || {})[x];
    const edges = [];
    for (const [k, from] of Object.entries(MS)) {
      if (NOISE.test(k)) continue;
      const fs = (from || []).filter(ok), to = (MU[k] || []).filter(ok);
      if (!fs.length || !to.length) continue;
      for (const a of fs) for (const b of to) if (a !== b) edges.push({ k, a, b });
    }
    const out = new Map(), inn = new Map();
    for (const e of edges) {
      if (!out.has(e.a)) out.set(e.a, []);
      out.get(e.a).push(e);
      if (!inn.has(e.b)) inn.set(e.b, []);
      inn.get(e.b).push(e);
    }
    const nodes = [...new Set(edges.flatMap((e) => [e.a, e.b]))];
    const build = (s) => {
      const seen = new Set([s]), used = new Set(), seq = [s], via = [];
      let cur = s;
      for (let i = 0; i < 7; i++) {
        // 优先换一个新记号往下接（同一个记号接下去多半是「同一件事的两个当事人」）
        const nx = (out.get(cur) || []).filter((e) => !seen.has(e.b))
          .sort((x, y) => (used.has(x.k) - used.has(y.k))
            || (((inn.get(x.b) || []).length) - ((inn.get(y.b) || []).length))
            || (x.k.length - y.k.length));
        if (!nx.length) break;
        const p = nx[0];
        seen.add(p.b); used.add(p.k); seq.push(p.b); via.push(p.k); cur = p.b;
      }
      return { start: s, seq, via, npcs: seq.filter((f) => D.npcs[f]).length };
    };
    const seenSig = new Set();
    WCH = nodes.filter((n) => !inn.has(n)).map(build)
      .filter((c) => c.seq.length > 1)
      .filter((c) => {
        // 同一个走向只留一条（不同起点接出一样的后半段时，留人多的那条）
        const sig = c.via.join('>') + '|' + walkName(c.seq[c.seq.length - 1]);
        if (seenSig.has(sig)) return false;
        seenSig.add(sig);
        return true;
      })
      .sort((a, b) => (b.npcs - a.npcs) || (b.seq.length - a.seq.length));
    return WCH;
  }
  function walkName(f) {
    if (D.npcs[f]) return npcName(f);
    if (D.rooms[f]) return (D.rooms[f].s2 || D.rooms[f].s || f);
    return f;
  }
  // 这一步要做什么：人给动作，房间给机关
  function walkWhat(f) {
    const out = [];
    const n = D.npcs[f];
    if (n) {
      const qs = (n.qa || []).filter((q) => q.k);
      if (qs.length) {
        out.push('问' + qs.slice(0, 3).map((q) => '<code>' + esc(q.k) + '</code>' + ((q.cond || []).length ? '<span class="muted">（' + esc(q.cond[0]) + '）</span>' : '')).join('、') +
          (qs.length > 3 ? '<span class="muted"> 等 ' + qs.length + ' 个话头</span>' : ''));
      }
      for (const st of (n.story || []).slice(0, 2)) {
        const p = [];
        if (st.kind === 'give' && st.ob) p.push('把' + (D.items[st.ob] ? itemLink(st.ob) : '<span class="muted">' + esc(String(st.ob).split('/').pop()) + '</span>') + '交给他');
        else p.push('照 <code>' + esc(st.fn) + '</code> 做一步');
        if ((st.gifts || []).length) p.push('得' + st.gifts.slice(0, 3).map((g) => (D.items[g] ? itemLink(g) : esc(g))).join('、'));
        if ((st.learn || []).length) p.push('学到 ' + st.learn.slice(0, 3).map((x) => esc(x)).join('、'));
        out.push(p.join('；'));
      }
    } else {
      for (const a of (D.roomActs[f] || []).slice(0, 3)) out.push('敲 <code>' + esc(a.v) + '</code>：' + actParts(a));
      if (!(D.roomActs[f] || []).length) out.push('<span class="muted">这儿没有需要「敲指令」的机关</span>');
    }
    return out;
  }
  function walkWhere(f) {
    const at = D.npcs[f] ? ((D.npcs[f].at || [])[0] || '') : f;
    if (!at) return randAtOf(f).length ? '<span class="muted">' + esc(randWhereText(f)) + '</span>' : '<span class="muted">资料里没有固定位置</span>';
    const e = near(at);
    return roomLink(at) + ' <span class="muted">' + esc(nearText(e)) + '</span> ' + goBtn(at, '去');
  }
  // ---------- 路线规划：在当前房间图上找最短可走路线 ----------
  function routePage(from, to) {
    const R = D.rooms || {};
    const names = Object.entries(R).map(([f, r]) => [f, r.s || f]).sort((a, b) => a[1].localeCompare(b[1], 'zh'));
    const chooser = (id, val, label) => '<label>' + label + ' <input id="route-' + id + '" list="route-rooms" value="' + esc(val || '') + '" placeholder="输入房间名或路径"></label>';
    const datalist = '<datalist id="route-rooms">' + names.slice(0, 1000).map(([f, n]) => '<option value="' + esc(f) + '">' + esc(n) + '</option>').join('') + '</datalist>';
    const resolve = (v) => { if (!v) return ''; if (R[v]) return v; const low = v.toLowerCase(); return names.find(([f, n]) => n.toLowerCase() === low || f.toLowerCase().includes(low))?.[0] || ''; };
    const a = resolve(from), b = resolve(to);
    let result = '';
    if (from && to) {
      if (!a || !b) result = '<div class="note">起点或终点没有匹配到房间。可以输入完整路径（例如 <code>/d/city/guangchang</code>），或者输入房间短名。</div>';
      else if (a === b) result = '<div class="note">起点和终点是同一个房间。</div>';
      else {
        const q = [a], prev = new Map([[a, null]]), via = new Map();
        for (let qi = 0; qi < q.length && !prev.has(b); qi++) {
          const cur = q[qi];
          for (const [dir, next] of Object.entries(R[cur]?.e || {})) if (R[next] && !prev.has(next)) { prev.set(next, cur); via.set(next, dir); q.push(next); }
          for (const x of R[cur]?.x || []) if (R[x.t] && !prev.has(x.t)) { prev.set(x.t, cur); via.set(x.t, x.d || '特殊动作'); q.push(x.t); }
          if (q.length > 12000) break;
        }
        if (!prev.has(b)) result = '<div class="note">这两个房间在当前地图数据里走不到。可能需要飞行、任务机关或特殊条件门；先分别打开两边的房间页看「怎么去」。</div>';
        else {
          const path = [], cmds = []; for (let x = b; x; x = prev.get(x)) path.push(x); path.reverse();
          for (let i = 1; i < path.length; i++) cmds.push(via.get(path[i]));
          result = '<h3>路线（' + (path.length - 1) + ' 步）</h3><div class="routecmd"><code>' + esc(cmds.join(' ')) + '</code><button class="mini" data-copy="' + esc(cmds.join(' ')) + '">复制指令</button></div>' +
            '<ol class="route">' + path.map((f, i) => '<li>' + roomLink(f) + (i ? ' <code>' + esc(cmds[i - 1]) + '</code>' : ' <span class="muted">起点</span>') + '</li>').join('') + '</ol>';
        }
      }
    }
    return '<h2>路线规划</h2><div class="muted">输入两个房间，百科会在已知出口和机关连接里找最短路线。不会假装穿过条件门；找不到时说明要先飞或做任务。</div>' +
      '<form id="route-form" class="routeform">' + chooser('from', from, '从') + chooser('to', to, '到') + '<button class="btn">规划</button></form>' + datalist + result;
  }

  function walkPage(key) {
    const chains = walkChains();
    if (!key) {
      const withPpl = chains.filter((c) => c.npcs > 0);
      const roomsOnly = chains.filter((c) => !c.npcs);
      const rows = withPpl.slice(0, 40);
      const marksOf = (c) => [...new Set(c.via)].slice(0, 2).map((k) => '<a href="#/mark/' + enc(k) + '"><code>' + esc(k) + '</code></a>').join('、');
      return '<h2>攻略链</h2><div class="muted">把「某人给你打上的记号」和「谁在等这个记号」接起来，就是一条能跟着走的线：先找谁、他给你什么、接着该去找谁。' +
        '从源码里一共接出 ' + withPpl.length + ' 条有人物的线，最长 ' + (withPpl.length ? Math.max.apply(null, withPpl.map((c) => c.seq.length)) : 0) + ' 步。</div>' +
        '<div class="note">这只是「记号接得上」的意思，不代表游戏里必须按这个顺序；有些记号只在一次登录里有效。看完整的一问一答，去<a href="#/mark">记号</a>页或<a href="#/line">剧情线</a>页。</div>' +
        '<table><tr><th>从哪开始</th><th>几步</th><th>经过</th><th>靠什么记号</th><th></th></tr>' + rows.map((c) => {
          return '<tr><td>' + (D.npcs[c.start] ? npcLink(c.start) : roomLink(c.start)) + '</td><td class="n">' + c.seq.length + ' 步<br><span class="muted">' + c.npcs + ' 个人</span></td>' +
            '<td class="n">' + c.seq.map((f) => esc(walkName(f))).join(' → ') + '</td><td class="n">' + marksOf(c) + '</td>' +
            '<td><a class="btn" href="#/walk/' + enc(c.start) + '">跟着走 →</a></td></tr>';
        }).join('') + '</table>' + (withPpl.length > 40 ? '<p class="muted">另有 ' + (withPpl.length - 40) + ' 条</p>' : '') +
        (roomsOnly.length ? section('只在房间之间接得上的（' + roomsOnly.length + ' 条）',
          '<div class="muted">两头都是房间：走一趟、做个动作，下一个房间才认。多半是休息、过夜、阵法这类。</div>' +
          '<table><tr><th>从哪开始</th><th>经过</th><th></th></tr>' + roomsOnly.slice(0, 30).map((c) =>
            '<tr><td>' + roomLink(c.start) + '</td><td class="n">' + c.seq.map((f) => esc(walkName(f))).join(' → ') + '</td>' +
            '<td><a class="btn" href="#/walk/' + enc(c.start) + '">看看 →</a></td></tr>').join('') + '</table>') : '');
    }
    const c = chains.find((x) => x.start === key);
    if (!c) return notFound();
    const steps = c.seq.map((f, i) => {
      const n = D.npcs[f];
      const mk = i ? c.via[i - 1] : '';
      const why = i === 0 ? '<span class="muted">这条线的起点：没人先给他打上记号，所以从这里开始。</span>'
        : (mk === c.via[i - 2] || (i > 1 && mk === c.via[i - 2])
          ? '还是同一个记号 <a href="#/mark/' + enc(mk) + '"><code>' + esc(mk) + '</code></a>：从「' + esc(walkName(c.seq[i - 1])) + '」那儿带过来的，这里也要看它。'
          : '因为在「' + esc(walkName(c.seq[i - 1])) + '」那里拿到了 <a href="#/mark/' + enc(mk) + '"><code>' + esc(mk) + '</code></a>，这里要看这个记号。');
      const myset = (n ? Object.keys(D.markSrc || {}).filter((k) => (D.markSrc[k] || []).indexOf(f) >= 0 && ((D.markUse || {})[k] || []).length) : [])
        .slice(0, 3);
      return '<li><div class="wname">' + (n ? npcLink(f) : roomLink(f)) +
        (n && n.fam ? ' <span class="muted">' + esc(n.fam.n) + (n.title ? ' · ' + esc(n.title) : '') + '</span>' : '') + '</div>' +
        '<div class="wrow">在哪：' + walkWhere(f) + '</div>' +
        walkWhat(f).map((x) => '<div class="wrow">' + x + '</div>').join('') +
        (myset.length ? '<div class="wrow">他打上的记号：' + myset.map((k) => '<a href="#/mark/' + enc(k) + '"><code>' + esc(k) + '</code></a>').join('、') + '</div>' : '') +
        '<div class="wrow wwhy">' + why + '</div></li>';
    }).join('');
    return '<h2>攻略链：' + esc(walkName(c.start)) + ' 开始</h2>' +
      '<div class="muted">一共 ' + c.seq.length + ' 步，经过 ' + c.npcs + ' 个人、' + (c.seq.length - c.npcs) + ' 个房间。</div>' +
      '<ol class="walk">' + steps + '</ol>' +
      '<div class="note">每一步的「在哪」都能直接带路；记号只在当次登录有效，中途下线可能就要重来。</div>' +
      '<p><a class="btn" href="#/walk">← 全部攻略链</a></p>';
  }

  function storyPage() {
    const all = storyList();
    const kindOf = (st) => (st.gifts && st.gifts.length ? '给东西' : (st.conds || st.cond || []).length ? '有条件' : '改状态');
    const groups = {};
    for (const e of all) {
      const rg = (D.regions[(e.n.at[0] || '').split('/')[2]] || {}).name || '其它';
      (groups[rg] = groups[rg] || []).push(e);
    }
    const secs = Object.entries(groups).sort((a, b) => b[1].length - a[1].length).map(([rg, es]) =>
      section(rg + '（' + es.length + ' 处）', '<table class="story">' + es.map(({ f, n, st }) => {
        const parts = [];
        if (st.kind === 'give' && st.ob) parts.push('把' + (D.items[st.ob] ? itemLink(st.ob) : esc(st.ob)) + '交给他');
        if ((st.cond || []).length) parts.push('要' + st.cond.map((x) => condHtml(x)).join('、'));
        if ((st.lines || []).length > 1) parts.push('他说「' + esc(st.lines[0]) + '」，最后提一句「' + esc(st.hint) + '」');
        else if ((st.say || []).length) parts.push('他说「' + esc(st.say[0].replace(/\$N|\$n/g, '你')) + '」');
        if ((st.gifts || []).length) parts.push('给你' + st.gifts.slice(0, 4).map((g) => (D.items[g] ? itemLink(g) : '<span class="muted">源码名 ' + esc(g) + '</span>')).join('、'));
        if ((st.learn || []).length) parts.push(st.learn.join('、'));
        if ((st.marks || []).length) parts.push(st.marks.join('、'));
        if ((st.from || []).length) parts.push('（这步前面的记号：' + st.from.map((x) => npcLink(x)).join('、') + ' 也给过）');
        return '<tr><td>' + npcLink(f) + '</td><td class="n">' + esc(n.fam ? n.fam.n : '') + '</td><td>' + parts.join('；') + '</td></tr>';
      }).join('') + '</table>'));
    // 房间里的机关：add_action 的处理函数做了什么
    const acts = [];
    for (const [f, list] of Object.entries(D.roomActs || {})) {
      for (const a of list) acts.push({ f, a });
    }
    const actSec = acts.length ? section('房间里的机关（' + acts.length + ' 处）',
      '<div class="muted">有些房间里，做某件事才会有反应：砍树、推开、翻找、上船……这些不在任何菜单里，只能自己试。下面是源码里 do_ 函数真正会改东西的那几条，点「去」能直接带路。</div>' +
      actRows(acts.slice(0, 90)) + (acts.length > 90 ? '<p class="muted">另有 ' + (acts.length - 90) + ' 处</p>' : '')) : '';
    // 问话要满足条件才肯说的
    const gateQ = [];
    for (const [f, n] of Object.entries(D.npcs || {})) {
      for (const e of n.qa || []) {
        if ((e.cond || []).length && (e.ans || []).length) gateQ.push({ f, n, e });
      }
    }
    const gateSec = gateQ.length ? section('要满足条件才肯说的（' + gateQ.length + ' 条）',
      '<div class="muted">同一句话，条件不同答得不一样。下面只列「有前提」的那些。</div><table class="story">' +
      gateQ.slice(0, 120).map(({ f, n, e }) => '<tr><td>' + npcLink(f) + '</td><td class="n">' + esc(e.k) + '</td><td>要' + e.cond.map((x) => condHtml(x)).join('、') +
        '　→「' + esc((e.ans[e.ans.length - 1] || e.ans[0] || '').slice(0, 60)) + '」</td></tr>').join('') + '</table>') : '';
    return '<h2>情节</h2><div class="muted">这些东西在游戏里没有菜单可点：要跟对的人说对的话，或者在某个时候做某件事。' +
      '下面都是从源码函数里读出来的——条件、台词、给的东西。共 ' + all.length + ' 处，分布在 ' + Object.keys(groups).length + ' 个地方。</div>' +
      '<div class="note">只收录「改变状态或给东西」的函数；纯台词的不算。写死成字符串的问话不在这里，去人物页看「问他的话」。</div>' +
      secs.join('') + actSec + gateSec;
  }

  // 全部页面：百科有一百来条路由，靠导航栏翻很容易漏；这一页按「你来干什么」分组列全。
  // 页面简介里有几处数字（商城几件能买、自创几类、多少条指令），等资料载入后再算，不能在模块初始化时读 D。
  const allPagesList = () => [
    ['查资料', [
      ['all', '全部页面', '就是这一页：所有路由按用途分组'],
      ['find', '寻物', '按用途找东西、找教你的人、找卖货的人'],
      ['npcs', '人物', '随机刷新 没有固定位置 一千多个人物，按门派、会不会收徒、在哪个房间筛'],
      ['learn', '收徒', '谁收徒、教到几级、不拜师能不能请教'],
      ['items', '物品', '残留模板 零引用 随机刷出 兵器、护甲、丹药、秘籍，标出处和同类里排第几'],
      ['shops', '补给', '按城市看商人卖什么、怎么走过去'],
      ['rooms', '地点', '随机刷新 三千多间房，出口、能不能动武、进门要不要条件'],
      ['refresh', '刷新与产出', '房间多久重置、固定刷几个、随机名单和钓鱼点'],
      ['life', '生活技能', '烹饪、采药和修理：要什么技能、材料在哪、修理费怎么算'],
      ['economy', '商店与物价', '商人定价、补货与清仓、耐久和修理费的经济账'],
      ['skills', '武功', '武功 任务后教学 做完任务 主武功 招式 残留模板 零引用 三百多门武功，等级、招式、谁能教、哪本书能读'],
      ['pfm', '绝招', '哪些武功有绝招、要多少级才能用'],
      ['cmp', '武功对比', '同类武功按伤害、附加力量与招式排一排'],
      ['fams', '门派', '各家的收徒师父、本门武功、专属称号'],
      ['rank', '名号', '头顶称号按正气和实战怎么算'],
      ['tree', '师承', '谁教谁，一路追到祖师'],
      ['help', '帮助', '游戏里 help 这一套，按主题重排'],
      ['story', '情节', '源码里改状态、给东西的那些触发点'],
      ['net', '线索网', '一件事牵到哪些人、哪些房间'],
      ['walk', '攻略链', '一条线按顺序走完'],
      ['route', '路线规划', '从 A 到 B 怎么走，哪里会被拦'],
      ['quest', '任务', '任务类型、奖励、门槛'],
      ['ask', '任务向导', '想做某件事该去问谁、说什么'],
      ['plan', '任务规划', '把一件东西拆成先找谁、再说什么的几步'],
      ['events', '限时', '按钟点、星期、节日触发的事'],
      ['myth', '奇遇与传说', '天池、无量、黄果树、钱塘等定时奇遇，23 段神话传说，整点挑战者和飞贼'],
      ['fuben', '副本', '关卡、掉落与进入条件'],
      ['combo', '组合筛', '门派 + 伤害 + 兵器一起筛武功'],
      ['atlas', '全景图', '按大地图看地区'],
      ['mark', '记号', '一键把记号贴到游戏里'],
      ['labels', '记号链', '哪个记号谁打上、谁要看，按先后串起来'],
      ['line', '剧情线', '把触发点连成线'],
      ['check', '地图纠错', '百科和游戏对不上的地方'],
      ['place', '哪一带', '这个房间属于哪一片']
    ]],
    ['系统与玩法', [
      ['rules', '规则', '游戏里那些不成文的规矩'],
      ['fight', '打斗', '躲闪、招架、忙乱、伤害怎么算'],
      ['train', '修炼', '请教、读书、打坐各花什么、能涨到几级'],
      ['deep', '练功之外', '研究、演练、吐纳等五条路'],
      ['heal', '恢复', '每轮回多少、断水断粮怎么掉血、exert 疗伤怎么回'],
      ['attr', '属性', '面板值怎么被武功垫高、天赋点和容貌怎么变'],
      ['school', '师徒', '拜师、判师、被逐出门各自的代价'],
      ['exp', '武功升级', '练功、请教、读书各涨多少、上限在哪'],
      ['level', '等级', '十三段经验门槛、升级不扣经验、技能点'],
      ['nature', '天时', '昼夜、季节、天气的时段与影响'],
      ['meridian', '经脉', '八条脉一百七十四穴，每穴加多少'],
      ['gem', '宝石', '四色宝石链、浸入概率、镶嵌门槛'],
      ['forge', '铸造', '干将莫邪、胚子、十八种类型、九级'],
      ['suit', '套装', '四套部件、阶梯规则、哪些属性真生效'],
      ['gear', '装备', '按身体部位看能穿什么'],
      ['slot', '装备对比', '同一部位谁更强'],
      ['make', '配药', '丹药配方、要什么药材'],
      ['mount', '车马坐骑', '车马行路线、坐骑从哪来'],
      ['trade', '买卖', '商店、当铺、货币与存款'],
      ['sale', '寄售', '黑市托管、抽成、超时返还'],
      ['mall', '元宝商城', (D.mall ? D.mall.listed + ' 件能买、' + D.mall.hidden + ' 件不摆、每月头三天八折' : '元宝能买什么、哪几天打折')],
      ['vip', 'VIP 与会员', '等级门槛、成就奖励、会员特权'],
      ['invent', '自创武功', '闭关门槛、招式公式、' + (D.invent && D.invent.types ? D.invent.types.length + ' 种' : '种类')],
      ['combine', '组合拳术', 'prepare/bei 配对、单向组合与连击'],
      ['steal', '偷窃', '从 NPC 身上摸东西的成功率与后果'],
      ['beg', '乞讨', '向谁讨、讨到什么、上限受什么影响'],
      ['poison', '毒药', '毒药等级、涂毒、发作与解毒'],
      ['breakup', '任督二脉', '两段闭关的门槛、烧潜能与判定'],
      ['derive', '推演', '实战体会换武学修养、上限与小黑屋'],
      ['league', '结义同盟', '建盟条件、声望公式、仇人'],
      ['fame', '门派声望', '声望怎么算、仇人与好友'],
      ['org', '帮会', '建帮、同盟、帮会任务'],
      ['swear', '结义', '结拜条件、称呼、散伙'],
      ['marry', '婚配', '证婚人、夫妻专属武功、出家限制'],
      ['title', '称号', '称号与外号、颜色代码'],
      ['shimen', '师门任务', '送信与追杀、奖励公式、一周上限'],
      ['jj', '门派竞技', '周六开打、报名门槛'],
      ['pk', '屠人赛', '两场混战、积分换东西'],
      ['penalty', '通缉悬赏', '怎么被通缉、赏金怎么算'],
      ['escort', '护镖', '组队押镖、劫匪、押金与奖励'],
      ['auto', '挂机', '自动修炼与自动师门'],
      ['casino', '赌场', '两处赌局的赔率与抽水'],
      ['reborn', '转世', '五道门槛、转世拿什么'],
      ['daily', '每日', '两套签到、在线奖励、节日礼包'],
      ['gift', '节日礼包', '什么时候发、里面有什么'],
      ['news', '新闻', '登录时念的未读新闻与公告'],
      ['chat', '聊天', '频道、私聊、表情与刷屏限制'],
      ['settings', '设置', 'set 开关、alias、nick 和哪些设置没人读'],
      ['today', '今天', '每天、每周、每月固定时刻能做的事'],
      ['tops', '排行', '六个榜、上榜门槛'],
      ['cmd', '指令', (Array.isArray(D.cmd) && D.cmd.length ? D.cmd.length + ' 条玩家命令' : '玩家命令速查')]
    ]],
    ['进度与维护', [
      ['start', '新手指引', '第一次进游戏先做什么'],
      ['roadmap', '成长路线', '从出生到转世，每个阶段该干什么'],
      ['me', '我的角色', '把游戏里的角色数据读过来'],
      ['verify', '实测', '让新号在游戏里跑一遍，跟百科对数'],
      ['gap', '缺口说明', '残留模板 零引用 任务后教学 哪些东西源码里查不到出处'],
      ['changes', '版本变化', '这一版比上一版多了什么'],
      ['dead', '没接上的功能', '源码写了、游戏里进不去的东西'],
      ['stats', '统计', '整站数据量与完整度'],
      ['power', '强弱', '武功的数值大小'],
      ['about', '关于', '这个百科是什么、数据怎么来的']
    ]]
  ];

  function allPages() {
    const ALLPAGES = allPagesList();
    const secs = ALLPAGES.map(([g, list]) => section(g,
      '<table class="verify"><thead><tr><th>页面</th><th>干什么的</th></tr></thead><tbody>' +
      list.map(([k, n, d]) => '<tr><td><a href="#/' + k + '">' + esc(n) + '</a></td><td class="muted">' + esc(d) + '</td></tr>').join('') +
      '</tbody></table>'));
    const n = ALLPAGES.reduce((a, [, l]) => a + l.length, 0);
    return '<h2>全部页面</h2><div class="muted">共 ' + n + ' 条路由，按「你来干什么」分了 ' + ALLPAGES.length +
      ' 组。导航栏放不下这么多，找不到东西的时候从这里翻。</div>' +
      secs.join('') +
      section('找不到想要的', '<p>也可以直接在顶上搜：名字、原文里的词、甚至繁体字都行（「劍法」＝「剑法」）。' +
        '想按用途找就去 <a href="#/find">寻物</a>，想按条件筛就去 <a href="#/combo">组合筛</a>。</p>');
  }

  function aboutPage() {
    const cc = (k, o) => (D.counts && D.counts[k]) || Object.keys(o || {}).length;
    const n = { r: cc('rooms', D.rooms), n: cc('npcs', D.npcs), i: cc('items', D.items), s: cc('skills', D.skills) };
    const fmt = (x) => Number(x).toLocaleString('en-US');
    return '<h2>这是什么</h2>' +
      '<div class="long roomlong">这是《书剑江湖》——一个二十多年前的中文 MUD，现在用 FluffOS 编译成 WebAssembly 跑在浏览器里。<br><br>' +
      '这个百科不是手写的词条，而是<b>从游戏源码里抽出来的</b>：' + fmt(n.r) + ' 个房间、' + fmt(n.n) + ' 个人物、' + fmt(n.i) + ' 件物品、' + n.s + ' 门武功，' +
      '连房间描述、NPC 的对话和念叨的话、师父的收徒条件、商店的价目都直接从代码里读出来。资料哪天变了，百科跟着变。</div>' +
      section('怎么用', '<ul class="tips">' +
        '<li>顶上那个框可以直接搜名字，也能按条件搜——试试「门派 少林」「教 独孤九剑」「经验>=500000 教 内功」。</li>' +
        '<li>每个地点、人物、物品页都能「带我去」，复制那串指令进游戏就能自动走过去。</li>' +
        '<li>「全景图」把每个区域铺成小地图，能缩放、能点格子看那间屋。</li>' +
        '<li>装在手机上有离线缓存，断网也能翻（第二次打开之后）。</li>' +
        '<li>想自己拿数据？下面有 json 和两张 csv。</li></ul>') +
      section('数据导出', '<div class="tags">' +
        '<button class="mini" id="dl-json">整份 json（' + Math.round(JSON.stringify(D).length / 1024) + ' KB）</button>' +
        '<button class="mini" id="dl-items">物品表 csv</button>' +
        '<button class="mini" id="dl-skills">武功表 csv</button>' +
        '<button class="mini" id="dl-rooms">地点表 csv</button></div>' +
        '<p class="muted">csv 带 BOM，Excel 直接打开不乱码；随机刷出、随机产出、随机给和名字随机也分列标出。</p>') +
      section('怎么做的', '<div class="muted">构建时用 FluffOS 跑一遍游戏源码，把房间、人物、物品 dump 成 json（' +
        'web/wiki/wikid.c + gen.mjs），再在浏览器里渲染。全部是静态文件，没有后端。</div>') +
      '<p class="muted">最近更新：' + esc(D.made || '') + '</p>';
  }
  function bindAbout() {
    const j = $('#dl-json');
    if (j) j.onclick = () => download('zjmud.json', JSON.stringify(D), 'application/json');
    const it = $('#dl-items');
    if (it) it.onclick = () => download('items.csv', csvOf([['名称', '文件', '价值', '重量', '伤害', '防御', '谁在卖', '地上有', '随机刷出', '随机产出', '随机给', '名字随机', '掉落于']].concat(
      Object.entries(D.items).map(([f, i]) => [i.name, f, i.value, i.w, (i.dmg || []).join('/'), i.arm || '', (i.sold || []).length, (i.found || []).length, (i.randFound || []).length, i.randRoom ? '是' : '', i.randNpc ? '是' : '', i.rand ? '是' : '', (i.drop || []).length]))));
    const sk = $('#dl-skills');
    if (sk) sk.onclick = () => download('skills.csv', csvOf([['名称', '编号', '种类', '能当', '绝招数', '师父数']].concat(
      Object.entries(D.skills).map(([k, v]) => [v.name, k, v.type || '', (v.enable || []).join('/'), (v.pfm || []).length, (v.teach || []).length]))));
    const rm = $('#dl-rooms');
    if (rm) rm.onclick = () => download('rooms.csv', csvOf([['名称', '文件', '区域', '出口数', '户外', '有商店', '随机产出物品数', '随机刷新人物数', '随机刷出物品数']].concat(
      Object.entries(D.rooms).map(([f, r]) => [r.s, f, (D.regions[f.split('/')[2]] || {}).name || '', Object.keys(r.e || {}).length, r.o ? '是' : '', (r.n || []).some((o) => D.npcs[o] ? !(D.npcs[o].randAt || []).includes(f) : D.items[o] ? !(D.items[o].randFound || []).includes(f) : false) ? '有' : '', (r.rand || []).length, (r.rn || []).filter((x) => D.npcs[x]).length, (r.rn || []).filter((x) => D.items[x]).length]))));
  }

  // ---------- 游戏自带的帮助文本 ----------
  const HSECT = [
    [/^map/, '地图', '游戏里绘制的城市和地区图，字符画原样保留'],
    [/^skills\//, '各派武功说明', '门派武功的练法和特点'],
    [/^menpai/, '门派介绍', '各门派的人物、武功与来历'],
    [/^cmd/, '指令说明', '动作、技能、系统、聊天四类命令'],
    [/^(newbie|welcome|faq|commands|help)$/, '入门', '第一次进游戏该知道的'],
    [/^(feature|force|channels|emote|freequest|update|anews|schedule)/, '玩法与公告', '特色系统、频道、表情、自由任务、更新公告'],
    [/^(pay|vip|gift-char|pig_|moshou|protect|sites|system|pixie-jian|xiakedao|jinshe|tiandihui|tit)/, '系统与规矩', '充值、会员、保护、站点这些'],
  ];
  function helpNotice(e) {
    const text = e.x || '';
    const dates = [...text.matchAll(/\b((?:19|20)\d{2})(?:[./-](?:0?[1-9]|1[0-2])[./-](?:0?[1-9]|[12]\d|3[01])\b|年(?:0?[1-9]|1[0-2])月(?:0?[1-9]|[12]\d|3[01])日)/g)];
    const years = [...new Set(dates.map((m) => m[1]))].sort();
    const dated = years.length ? ' <span data-help-years>原文日期中的年份：' + years.join('、') + '；不代表本次百科更新时间。</span>' : '';
    let notice = '<p class="muted" data-help-origin>上游原文，保留原有文字和格式。原服服务、活动与说明可能和此站单机版不同；当前机制请核对<a href="#/rules">源码规则</a>与<a href="#/verify">实测记录</a>。' + dated + '</p>';
    if (/充值|付款|支付|官方群|QQ群|群号/.test(text) || /^(pay|vip)(?:$|[-_/])/.test(e.k)) {
      notice += '<p class="note" data-help-online-context>原文包含原服充值或社群说明。此站的浏览器单机版在本地运行，存档保存在本浏览器，不与原服账号同步。请勿将这些付款、入群或账号说明当成本地游玩的要求。游戏内数值请看<a href="#/mall">元宝商城机制</a>或<a href="#/vip">VIP 源码规则</a>。</p>';
    }
    return notice;
  }
  function helpPage(k) {
    const H = D.help || [];
    if (!k) {
      const rest = H.slice();
      const secs = HSECT.map(([re, name, desc]) => {
        const es = rest.filter((x) => re.test(x.k));
        for (const x of es) { const i = rest.indexOf(x); if (i >= 0) rest.splice(i, 1); }
        return es.length ? '<h3>' + esc(name) + '</h3><div class="muted">' + esc(desc) + '</div>' +
          '<div class="cards2">' + es.map((e) => '<a class="isl" href="#/help/' + enc(e.k) + '"><b>' + esc(e.t) + '</b><span>' + esc(e.k) + '</span></a>').join('') + '</div>' : '';
      }).join('');
      const rel = [['#/start', '第一天怎么走'], ['#/quest', '任务'], ['#/pfm', '绝招'], ['#/learn', '收徒'], ['#/events', '按时间来的事'], ['#/shops', '补给'], ['#/fuben', '副本'], ['#/place', '哪一带有什么'], ['#/gates', '进不去的地方'], ['#/story', '情节'], ['#/line', '人物剧情线'], ['#/net', '线索关系网'], ['#/mark', '记号']];
      const relBox = '<div class="muted">看完说明还想查具体的东西：' + rel.map(([h, t]) => '<a class="tag" href="' + h + '">' + t + '</a>').join(' ') + '</div>';
      return relBox + '<h2>游戏里的帮助</h2><div class="muted">从游戏目录里保留的上游原文，共 ' + H.length + ' 篇，保持原来的换行和对齐。原服的充值、账号、社群和活动说明可能不适用于浏览器单机版；当前机制请核对百科的源码专题与实测。</div>' +
        secs + (rest.length ? '<h3>其它</h3><div class="cards2">' + rest.map((e) => '<a class="isl" href="#/help/' + enc(e.k) + '"><b>' + esc(e.t) + '</b><span>' + esc(e.k) + '</span></a>').join('') + '</div>' : '');
    }
    const e = H.find((x) => x.k === k);
    if (!e) return notFound();
    const cat = HSECT.findIndex(([re]) => re.test(e.k));
    const near = cat >= 0 ? H.filter((x) => HSECT[cat][0].test(x.k) && x.k !== e.k).slice(0, 14) : [];
    const mk = /^map_([a-z]+)$/.exec(e.k);
    let jump = '';
    if (mk) {
      const fl = (D.fly || []).find((x) => x.key === mk[1]);
      const rk = fl ? fl.room.split('/')[2] : '';
      if (rk && D.regions[rk]) jump = '<p><a class="btn" href="#/atlas/' + enc(rk) + '">在交互全景图上打开「' + esc(D.regions[rk].name) + '」→</a></p>';
    }
    const inText = helpSkills(e.x || '');
    return '<h2>' + esc(e.t) + '</h2><div class="muted">help/' + esc(e.k) + '　游戏里输入「help ' + esc(e.k) + '」也是这篇</div>' + helpNotice(e) + jump +
      (inText.length ? '<div class="muted">这篇里提到的武功：' + inText.slice(0, 40).map(([nm, id]) => '<a class="tag" href="#/skill/' + enc(id) + '">' + esc(nm) + '</a>').join(' ') + (inText.length > 40 ? ' 等 ' + inText.length + ' 门' : '') + '</div>' : '') +
      '<pre class="helptext">' + esc(e.x) + '</pre>' +
      (near.length ? '<div class="muted">同类：' + near.map((x) => '<a class="tag" href="#/help/' + enc(x.k) + '">' + esc(x.t) + '</a>').join(' ') + '</div>' : '');
  }

  // 物品在 help 正文里被提到的地方
  function itemInHelp(i, f) {
    const H = D.help || [];
    const nm = i.name || '';
    if (!nm || nm.length < 2) return '';
    const hits = H.filter((h) => (h.x || '').indexOf(nm) >= 0).slice(0, 6);
    return hits.length ? '<p class="muted">' + hits.map((h) => '<a class="tag" href="#/help/' + enc(h.k) + '">' + esc(h.t) + '</a>').join(' ') + '</p>' : '';
  }
  // help 正文里点到的武功名 → 链接
  let HELPNAMES = null;
  function helpSkills(txt) {
    if (!HELPNAMES) { HELPNAMES = Object.entries(D.skills || {}).filter(([, v]) => v.name && v.name.length >= 3).map(([k, v]) => [v.name, k]).sort((a, b) => b[0].length - a[0].length); }
    const out = [];
    for (const [nm, id] of HELPNAMES) if (txt.indexOf(nm) >= 0 && !out.some((x) => x[0] === nm)) out.push([nm, id]);
    return out;
  }
  const notFound = () => '<p class="muted">没有这个条目。</p>';

  // ---------- router ----------
  // 「我的角色」：打开游戏并登录后，从游戏里读出当前角色，和百科数据对照
  const ATTR = [['int', '悟性'], ['str', '膂力'], ['con', '根骨'], ['dex', '身法'], ['per', '容貌'], ['kar', '福缘']];
  function canJoin(n, st) {
    if (!n.teach || !n.fam) return null;
    if (st.fam && st.fam !== n.fam.n) return null;            // 已经有别的门派
    let bad = 0, known = 0;
    for (const r of (n.rc && n.rc.req) || []) { const ok = reqOk(st, r); if (ok !== null) known++; if (ok === false) bad++; }
    return known ? bad : -1;                                   // -1：源码里没读出可比对的条件
  }
  function mePage() {
    const st = STATS;
    if (!st) {
      const waited = statsAt ? Math.round((Date.now() - statsAt) / 1000) : 0;
      const wait = waited < 3
        ? '正在向游戏窗口要角色数据，已经问了 ' + waited + ' 秒…'
        : '问了 ' + waited + ' 秒，没有一个开着的游戏窗口回应。';
      const gameUrl = new URL('../' + enc(game) + '/', location.href).href;
      return '<h2>我的角色</h2><div class="muted" id="mewait">' + wait + '</div>' +
        section('这一页的数据从哪来', '<p>百科自己不登录。它把一句「把你的属性和武功给我」发给同源的另一个页面——也就是开着的游戏窗口，游戏那边用 <code>mudwasm_stats</code> 读出来再回话（<code>web/minimap.js</code> 的 <code>giveStats()</code>）。所以<b>没有开着的游戏，这一页就没有数据可显示</b>，这不是加载失败。</p>') +
        section('按这个顺序查', '<ol class="route">' +
          '<li><b>游戏页面开着，并且已经进了游戏</b>。停在登录页、或者还在加载不行——源码里要 <code>MudWasm.lpc</code> 就绪才会回话，登录页上的 <code>MudWasm</code> 还没有 <code>lpc</code>。</li>' +
          '<li><b>从游戏里的「百科」或「查百科」打开</b>，会带上 <code>?embed=1</code>，嵌入页通过同源 <code>postMessage</code> 向所在的游戏页面读取。手机后台标签页可能被浏览器暂停，优先用这个入口，不是必须在同一个标签页。</li>' +
          '<li><b>独立标签页也可以连接</b>：游戏与百科要在同一个浏览器、同一个存储分区内，地址同源（协议、主机和端口都相同），并且选择同一个游戏。<code>BroadcastChannel</code> 不要求两个页面同时打开；游戏留在后台标签页也可以，但必须能及时回应。换浏览器、普通窗口与无痕窗口混用、或后台页被暂停时不能指望连通。回到游戏确认已进入，再在这里点「重新读取」。</li>' +
          '<li><b>还是不行</b>：直接看 <a href="#/skills">武功</a>、<a href="#/npcs">人物</a>、<a href="#/items">物品</a>、<a href="#/atlas">全景图</a> 这些页——它们不依赖角色数据。</li>' +
          '</ol>' +
          '<p><a href="#/me" data-reload="1">重新读取</a> · 游戏地址 <code>' + esc(gameUrl) + '</code> <button class="mini" data-copy="' + esc(gameUrl) + '">复制</button></p>') +
        section('连上之后这一页会显示什么', '<ul>' +
          '<li>气血、精神、内力、精力、食物、饮水、存款，以及经验、潜能、正邪（神）。</li>' +
          '<li>会的每一门武功、等级和有效等级，以及它被激发成了哪门特殊功夫。</li>' +
          '<li>门派、师父、身份、年龄、所在地（可以直接点进那个地点）。</li>' +
          '<li>按你的条件筛出来的师父：条件都满足的排前面，差一条的会写清差什么、怎么补。</li>' +
          '</ul>') +
        '<p class="muted">角色快照只用于本浏览器页面内的展示与比对，读取过程不把角色数据上传服务器。关闭游戏不会清空百科已经收到的快照；重新加载百科页会丢弃这份内存快照，再尝试向游戏读取。</p>';
    }
    const s = st.s || {}, p = st.p || {};
    const master = st.master && Object.entries(D.npcs).find(([, n]) => n.id === st.master && n.fam && n.fam.n === st.fam);
    const pct = (a, b) => b ? Math.round(a * 100 / b) + '%' : '';
    let h = '<h2>' + esc(st.name || '') + (st.nick ? ' <span class="muted">「' + esc(st.nick) + '」</span>' : '') + '</h2>' +
      (st.title ? '<div class="muted">' + esc(st.title) + '</div>' : '') +
      kv([['门派', st.fam ? esc(st.fam) + (s['family/generation'] ? '第 ' + s['family/generation'] + ' 代' : '') : '无门无派'],
        ['师父', master ? npcLink(master[0]) : st.master ? esc(st.master) : ''],
        ['身份', st.class ? esc(CLASS_CN[st.class] || st.class) : ''], ['性别', esc(st.gender || '')], ['年龄', p.age ? p.age + ' 岁' : ''],
        ['所在', st.room && D.rooms[st.room] ? roomLink(st.room) : ''],
        ['经验', p.combat_exp], ['潜能', s.potential != null ? Math.max(0, s.potential - (s.learned_points || 0)) : ''],
        ['神', p.shen > 0 ? '正 ' + p.shen : p.shen < 0 ? '邪 ' + -p.shen : '0'],
        ['气血', s.qi + ' / ' + s.eff_qi + ' / ' + s.max_qi], ['精神', s.jing + ' / ' + s.eff_jing + ' / ' + s.max_jing],
        ['内力', (s.neili || 0) + ' / ' + (p.max_neili || 0)], ['精力', (s.jingli || 0) + ' / ' + (p.max_jingli || 0)],
        ['食物', s.food], ['饮水', s.water], ['存款', s.balance ? money(s.balance) : '']]);
    const age = statsGot ? Math.round((Date.now() - statsGot) / 60000) : 0;
    if (age >= 10) h = '<div class="muted" id="mestale">这份数据是 ' + age + ' 分钟前读的，可能已经过时（战斗中掉的血、刚练的级都不会自己变）。<a href="#/me" data-reload="1">重新读取</a></div>' + h;
    h += section('天赋', kv(ATTR.map(([k, t]) => [t, (st.a || {})[k]])));
    const ks = Object.keys(st.b || {}).sort((a, b) => st.b[b] - st.b[a]);
    const used = {};
    for (const [base, sk] of Object.entries(st.map || {})) (used[sk] ||= []).push(base);
    h += section('武功（' + ks.length + ' 种）', ks.length ? '<table>' + ks.map((k) => '<tr><td>' + (D.skills[k] ? skLink(k) : esc(k)) +
      (used[k] ? ' <span class="muted">激发为 ' + used[k].map((b) => D.skills[b] ? esc(D.skills[b].name) : esc(b)).join('、') + '</span>' : '') +
      '</td><td class="n">' + st.b[k] + ' 级' + (st.e && st.e[k] !== st.b[k] ? ' <span class="muted">（有效 ' + st.e[k] + '）</span>' : '') + '</td></tr>').join('') + '</table>' : '<div class="muted">还没有学会任何武功。</div>');
    // 能拜的师父：门派对得上，读得出的条件按满足的条数排
    const cands = [];
    for (const [f, n] of Object.entries(D.npcs)) {
      if (master && f === master[0]) continue;
      const bad = canJoin(n, st);
      if (bad === null) continue;
      cands.push([f, n, bad]);
    }
    // 经验低的师父排前面：新手先看得到够得着的
    cands.sort((a, b) => a[1].exp - b[1].exp);
    const ok = cands.filter((c) => c[2] === 0), near = cands.filter((c) => c[2] === 1), unk = cands.filter((c) => c[2] === -1);
    const line = ([f, n, bad]) => {
      let sub = n.at[0] ? roomLabel(n.at[0]) : '不知道在哪';
      if (bad === 1) { const r = failing(n, st)[0], h = r ? howTo(r, st, n) : null; sub = '差：' + (r ? r.t : '') + (h && h.short ? '。' + h.short : ''); }
      const a = row('#/npc/' + enc(f), n.name, n.fam.n + ' ' + genLabel(n), sub);
      return bad === 1 ? a : '<div class="rowb">' + a + baiBtn(f, n, st, 0).replace(/ <span class="muted">.*<\/span><\/div>$/, '</div>') + '</div>';
    };
    const more = (l, n) => (l.length > n ? '<div class="muted">按经验从低到高，只列前 ' + n + ' 位。</div>' : '');
    h += section((st.fam ? '本门' : '') + '条件都满足的师父（' + ok.length + '）',
      ok.length ? rows(ok.slice(0, 30).map(line)) + more(ok, 30) : '<div class="muted">没有。</div>') +
      (near.length ? section('只差一条的师父（' + near.length + '）', rows(near.slice(0, 20).map(line)) + more(near, 20)) : '') +
      (unk.length ? section('没读出条件的师父（' + unk.length + '）', rows(unk.slice(0, 20).map(line)) + more(unk, 20)) : '') +
      '<div class="muted">只按源码里读得出的条件判断。师父可能还有别的要求（比如先找低辈分的弟子拜师），点进去看原话。</div>';
    return h + '<p class="muted">这里是最近一次读取的角色快照，不会随游戏实时更新；关闭游戏也不会自动清空。<a href="#/me" data-reload="1">重新读取</a>需要游戏页面回应；重新加载百科页会丢弃这份内存快照，再尝试读取。角色数据不上传服务器。</p>';
  }

  // 哪些页面顶部挂「本页目录」（列表页和全景图不挂）
  const PAGENAV = { room: 1, npc: 1, item: 1, skill: 1, fam: 1, quest: 1, start: 1, about: 1, check: 1, stats: 1, gates: 1,
    story: 1, line: 1, mark: 1, walk: 1, route: 1, tree: 1, make: 1, events: 1, myth: 1, refresh: 1, life: 1, economy: 1, fuben: 1, shops: 1, learn: 1, me: 1, help: 1, rules: 1, power: 1, verify: 1, ask: 1, rank: 1, jj: 1, meridian: 1, org: 1, trade: 1, gem: 1, cmd: 1, forge: 1, mount: 1, penalty: 1, auto: 1, tops: 1, sale: 1, swear: 1, marry: 1, title: 1, level: 1, daily: 1, suit: 1, fight: 1, train: 1, heal: 1, school: 1, attr: 1, mall: 1, pk: 1, shimen: 1, casino: 1, escort: 1, vip: 1, invent: 1, league: 1, deep: 1, fame: 1, news: 1, chat: 1, settings: 1, exp: 1, nature: 1, gift: 1, steal: 1, breakup: 1, derive: 1, beg: 1, poison: 1, combine: 1, all: 1, reborn: 1, roadmap: 1, dead: 1, today: 1, gap: 1, cmp: 1, changes: 1 };
  const TABS = { '': '首页', me: '我的角色', start: '新手指引', atlas: '全景图', find: '寻物', skills: '武功', pfm: '绝招', gear: '装备', npcs: '人物', items: '物品', shops: '补给', rooms: '地点', refresh: '刷新', life: '生活', economy: '物价', learn: '收徒', tree: '师承', fams: '门派', make: '配药', quest: '任务', events: '限时', myth: '奇遇', fuben: '副本', check: '地图纠错', help: '帮助', about: '关于', story: '情节', place: '哪一带', mark: '记号', line: '剧情线', net: '线索网', walk: '攻略链', route: '路线规划', stats: '统计', slot: '装备对比', power: '强弱', rules: '规则', verify: '实测', ask: '任务向导', plan: '任务规划', combo: '组合筛', labels: '一键贴记号', rank: '名号', jj: '门派竞技', meridian: '经脉', org: '帮会', trade: '买卖', gem: '宝石', cmd: '指令', forge: '铸造', mount: '车马坐骑', penalty: '通缉悬赏', auto: '挂机', tops: '排行', sale: '寄售', swear: '结义', marry: '婚配', title: '称号', level: '等级', daily: '每日', suit: '套装', fight: '打斗', train: '修炼', heal: '恢复', school: '师徒', attr: '属性', mall: '元宝商城', all: '全部页面', pk: '屠人赛', shimen: '师门任务', casino: '赌场', escort: '护镖', vip: 'VIP', invent: '自创武功', league: '结义同盟', deep: '练功之外', fame: '门派声望', news: '新闻', chat: '聊天', settings: '设置', exp: '武功升级', nature: '天时', gift: '节日礼包', steal: '偷窃', breakup: '任督二脉', derive: '推演', poison: '毒药', combine: '组合拳术', reborn: '转世', roadmap: '成长路线', dead: '没接上的功能', today: '今天', gap: '缺口说明', cmp: '武功对比', changes: '版本变化' };
  // 顶栏采用「分类行」：不隐藏、不悬停、不需要再点一次，所有入口始终可见。
  const NAVBAR = [
    { label: '常用', items: [['', '首页'], ['find', '寻物'], ['chat', '聊天'], ['settings', '设置'], ['ask', '向导'], ['plan', '规划'], ['me', '角色']] },
    { label: '江湖', items: [['atlas', '全景图'], ['news', '新闻'], ['mount', '坐骑'], ['route', '路线'], ['place', '哪一带'], ['rooms', '地点'], ['refresh', '刷新'], ['check', '地图纠错'], ['gates', '进不去']] },
    { label: '人物', items: [['npcs', '人物'], ['power', '强弱'], ['fams', '门派'], ['rank', '名号'], ['org', '帮会'], ['tree', '师承'], ['school', '师徒'], ['attr', '属性'], ['mall', '元宝商城'], ['vip', 'VIP'], ['invent', '自创武功'], ['league', '结义同盟'], ['fame', '声望'], ['learn', '收徒'], ['line', '剧情线'], ['story', '情节'], ['mark', '记号'], ['net', '线索网'], ['walk', '攻略链']] },
    { label: '武功', items: [['skills', '武功'], ['pfm', '绝招'], ['cmp', '武功对比'], ['meridian', '经脉'], ['gear', '装备'], ['slot', '装备对比'], ['gem', '宝石'], ['make', '配药'], ['deep', '练功之外']] },
    { label: '物品', items: [['items', '物品'], ['shops', '补给'], ['sale', '黑市寄售'], ['trade', '买卖']] },
    { label: '任务', items: [['quest', '任务'], ['events', '限时'], ['myth', '奇遇'], ['jj', '门派竞技'], ['pk', '屠人赛'], ['shimen', '师门任务'], ['casino', '赌场'], ['escort', '护镖'], ['reborn', '转世'], ['roadmap', '成长路线'], ['today', '今天'], ['dead', '没接上'], ['auto', '挂机'], ['penalty', '通缉悬赏'], ['fuben', '副本'], ['stats', '统计']] },
    { label: '资料', items: [['all', '全部页面'], ['start', '新手指引'], ['rules', '规则'], ['verify', '实测'], ['changes', '版本变化'], ['help', '帮助'], ['cmd', '指令'], ['gap', '缺口说明'], ['about', '关于']] },
  ];
  let TABS_CUR = '';
  const TAB_OF = { skill: 'skills', fam: 'fams', npc: 'npcs', item: 'items', room: 'rooms', region: 'rooms' };
  let roomsLoading = null;
  function ensureRooms() {
    if (D.rooms && Object.keys(D.rooms).length) return Promise.resolve();
    if (!roomsLoading) roomsLoading = fetch(enc(game) + '.rooms.json').then((r) => { if (!r.ok) throw new Error(r.status); return r.json(); }).then((rooms) => { D.rooms = rooms; IDX = null; RD = null; GR = null; GROUND = null; GOUT = null; buildIndex(); })
      .catch((e) => { roomsLoading = null; throw e; });
    return roomsLoading;
  }
  // 首次路由和角色异步回复共用渲染，避免正文 / 目录 / 表格包裹结构在刷新时丢失。
  function renderContent(html, kind) {
    // 页面目录：把正文里的 <h3> 收成右上角的一条索引（PC 常驻、窄屏当卡片放在正文上方）
    let content = html, side = null;
    if (PAGENAV[kind] && kind !== 'atlas') {
      const tmp = document.createElement('div');
      tmp.innerHTML = html;
      const hs = [...tmp.querySelectorAll('h3')].filter((x) => (x.textContent || '').trim());
      if (hs.length >= 3) {
        const list = hs.map((x, i) => {
          const id = 'sec' + i;
          x.id = id;
          const label = (x.textContent || '').trim().replace(/（\d+）$/, '');
          const sub = (x.textContent || '').match(/（(\d+)）$/);
          return '<a href="#' + id + '"' + (sub ? ' class="s"' : '') + '>' +
            esc(label) + '</a>';
        });
        const inner = list.join('') + '<a class="backtop" href="#">回到顶部 ↑</a>';
        side = window.innerWidth >= 1100
          ? '<div class="colside"><b class="t">本页目录</b>' + inner + '</div>'
          : '<details class="colsidetoc"><summary>本页目录 · ' + hs.length + ' 节</summary>' + inner + '</details>';
        content = tmp.innerHTML;
      }
    }
    main.classList.toggle('cols', !!side);
    main.classList.toggle('colmain', false);
    main.innerHTML = side ? '<div class="colmain">' + content + '</div>' + side : content;
    // 宽表格在窄屏里自己横向滚，别把整个页面撑宽
    for (const t of main.querySelectorAll('table')) {
      const par = t.parentElement;
      let box = par;
      if (!par.classList.contains('tw')) {
        box = document.createElement('div');
        box.className = 'tw';
        par.insertBefore(box, t);
        box.appendChild(t);
      }
      // 表头都标成列头，读屏横向读表时才知道每个数字属于哪一列
      for (const th of t.querySelectorAll('tr:first-child th')) th.scope = 'col';
      if (t.classList.contains('slot') || t.id === 'verify-records') {
        box.tabIndex = 0;
        box.setAttribute('role', 'region');
        if (!box.hasAttribute('aria-labelledby')) box.setAttribute('aria-label', t.id === 'verify-records' ? '当前实测记录与证据' : (main.querySelector('h2')?.textContent || '数据') + '对比表');
        for (const th of t.querySelectorAll('thead th')) th.scope = 'col';
      }
    }
  }
  let routeRevision = 0;
  let searchComposing = false, searchInputVersion = 0;
  async function route() {
    if (!D) return;
    const revision = ++routeRevision, searchVersion = searchInputVersion;
    const loadFailed = (label, e) => {
      if (revision !== routeRevision) return;
      main.classList.remove('cols');
      main.innerHTML = '<p class="muted" role="alert">' + label + '载入失败（' + esc(e.message) + '）。数据尚未加载完整，不代表源码里没有。请检查网络后重试。</p><button type="button" class="mini" data-retry>重新载入</button>';
    };
    const h = location.hash.replace(/^#\/?/, '');
    const [p, query] = h.split('?');
    const prm = new URLSearchParams(query || '');
    const f = prm.get('f') || '', page = +prm.get('p') || 0;
    const slash = p.indexOf('/');
    const kind = slash < 0 ? p : p.slice(0, slash), key = slash < 0 ? '' : decodeURIComponent(p.slice(slash + 1));
    if (DETAIL_KINDS.includes(kind)) {
      try { await ensureDetails(); } catch (e) { loadFailed('详情数据', e); return; }
      if (revision !== routeRevision) return;
      // 人物、物品、武功、门派等详情页都会写「在哪儿」并给带路按钮；
      // 不先载入房间表，地点只能退回 /d/city/kedian 这种源码路径。
      try { await ensureRooms(); } catch (e) { loadFailed('地点数据', e); return; }
      if (revision !== routeRevision) return;
    }
    if (['rooms', 'refresh', 'life', 'economy', 'myth', 'room', 'region', 'atlas', 'place', 'check', 'gates', 'stats', 'find', 'walk', 'net', 'search', 'route', 'combo', 'labels', 'power', 'stats', 'jj', 'marry', 'level', 'daily', 'fuben', 'make'].includes(kind)) {
      try { await ensureRooms(); } catch (e) { loadFailed('地点数据', e); return; }
      if (revision !== routeRevision) return;
    }
    if (kind === 'make' || kind === 'help') {
      try { await ensureHelp(); } catch (e) { loadFailed('帮助数据', e); return; }
      if (revision !== routeRevision) return;
    }
    if (kind === 'item' || kind === 'search' || (kind === 'help' && key)) {
      try { await ensureHelpText(); } catch (e) { loadFailed('帮助正文', e); return; }
      if (revision !== routeRevision) return;
    }
    if (kind === 'search' && (searchComposing || searchVersion !== searchInputVersion)) return;
    let html;
    switch (kind) {
      case 'skills': html = skills(f, page, prm.get('s') || ''); break;
      case 'skill': html = skill(key); break;
      case 'npcs': html = npcs(f, page, prm.get('s') || ''); break;
      case 'npc': html = npc(key); { const n = D.npcs[key]; if (n && n.teach && n.fam) setTimeout(() => refreshRecruit(key), 0); } break;
      case 'items': html = items(f, page, prm.get('s') || ''); break;
      case 'item': html = item(key); break;
      case 'rooms': html = roomsPage(); break;
      case 'refresh': html = refreshPage(); break;
      case 'life': html = lifePage(); break;
      case 'economy': html = economyPage(); break;
      case 'check': html = checkPage(); break;
      case 'help': html = helpPage(key); break;
      case 'about': html = aboutPage(); break;
      case 'all': html = allPages(); break;
      case 'story': html = storyPage(); break;
      case 'place': html = placesPage(key); break;
      case 'mark': html = markPage(key); break;
      case 'line': html = key ? linePage(key) : linesIndex(prm.get('f') === 'gap'); break;
      case 'net': html = netPage(key); break;
      case 'walk': html = walkPage(key); break;
      case 'route': html = routePage(prm.get('from') || '', prm.get('to') || ''); break;
    case 'gates': html = gatesPage(); break;
      case 'stats': html = statsPage(); break;
      case 'pfm': html = pfmPage(f, page); break;
      case 'gear': html = gearPage(f, page); break;
      case 'slot': html = slotPage(key, prm.get('s') || 'main', prm.get('d') || 'desc'); break;
      case 'power': html = powerPage(prm.get('b')); break;
      case 'rules': html = rulesPage(); break;
      case 'verify': html = verifyPage(prm.get('f') || '', prm.get('k') || ''); break;
      case 'ask': html = askDecisionPage(key); break;
      case 'plan': html = planPage(key); break;
      case 'combo': html = comboPage(); break;
      case 'labels': html = labelsPage(key, page); break;
      case 'shops': html = key ? shopsPage(key, page) : shopsPage('', page); break;
      case 'learn': html = key ? learnFam(key) : learnPage(''); break;
      case 'learnskill': html = learnPage(key); break;
      case 'start': html = startPage(); break;
      case 'events': html = eventsPage(); break;
      case 'myth': html = mythPage(); break;
      case 'fuben': html = fubenPage(page); break;
      case 'make': html = makePage(page); break;
      case 'rank': html = rankPage(prm.get('g') || '', prm.get('f') || ''); break;
      case 'meridian': html = meridianPage(key); break;
      case 'org': html = orgPage(); break;
      case 'trade': html = tradePage(); break;
      case 'gem': html = gemPage(); break;
      case 'cmd': html = cmdPage(key); break;
      case 'forge': html = forgePage(); break;
      case 'mount': html = mountPage(); break;
      case 'penalty': html = penaltyPage(); break;
      case 'auto': html = autoPage(); break;
      case 'gap': html = gapPage(f); break;
      case 'tops': html = topsPage(); break;
      case 'sale': html = salePage(); break;
      case 'swear': html = swearPage(); break;
      case 'marry': html = marryPage(); break;
      case 'title': html = titlePage(); break;
      case 'level': html = levelPage(); break;
      case 'daily': html = dailyPage(); break;
      case 'suit': html = suitPage(); break;
      case 'fight': html = fightPage(); break;
      case 'train': html = trainPage(); break;
      case 'heal': html = healPage(); break;
      case 'school': html = schoolPage(); break;
      case 'attr': html = attrPage(); break;
      case 'mall': html = mallPage(); break;
      case 'vip': html = vipPage(); break;
      case 'invent': html = inventPage(); break;
    case 'deep': html = deepPage(); break;
    case 'fame': html = famePage(); break;
      case 'news': html = newsPage(); break;
      case 'exp': html = expPage(); break;
      case 'breakup': html = breakupPage(); break;
      case 'derive': html = derivePage(); break;
      case 'beg': html = begPage(); break;
      case 'poison': html = poisonPage(); break;
      case 'combine': html = combinePage(); break;
      case 'nature': html = naturePage(); break;
      case 'gift': html = giftPage(); break;
      case 'chat': html = chatPage(); break;
      case 'settings': html = settingsPage(); break;
      case 'league': html = leaguePage(); break;
      case 'steal': html = stealPage(); break;
      case 'pk': html = pkPage(); break;
      case 'shimen': html = shimenPage(); break;
      case 'casino': html = casinoPage(); break;
      case 'escort': html = escortPage(); break;
      case 'reborn': html = rebornPage(); break;
      case 'roadmap': html = roadmapPage(); break;
      case 'dead': html = deadPage(); break;
      case 'today': html = todayPage(); break;
      case 'cmp': html = skillComparePage(key, prm.get('type') || '', f); break;
      case 'changes': html = changesPage(); break;
      case 'jj': html = jjPage(); break;
      case 'tree': html = key ? treePage(key) : treeIndex(); break;
      case 'quest': html = questPage(); break;
      case 'region': html = region(key, page); break;
      case 'room': html = room(key); break;
      case 'fams': html = famOverview(); break;
      case 'find': html = supplier(t2s(f), t2s(key), page); break;
      case 'atlas': html = atlasPage(key, prm.get('r') || ''); break;
      case 'me':
        html = mePage();
        askStats(() => { if (revision === routeRevision && /^#\/me\b/.test(location.hash)) renderContent(mePage(), 'me'); }, true);
        setTimeout(() => {
          if (revision !== routeRevision || STATS) return;
          const w = document.getElementById('mewait');
          if (w) w.textContent = '问了 ' + Math.round((Date.now() - statsAt) / 1000) + ' 秒，没有一个开着的游戏窗口回应。';
        }, 2800);
        break;
      case 'fam': html = fam(key); break;
      case 'search': {
        // 名字正好对上唯一一条（游戏里点「查百科」时常见）：直接打开那一页
        const exact = search(key).filter((e) => e[2] === key.trim());
        if (exact.length === 1 && !page) { location.replace('#/' + exact[0][0] + '/' + enc(exact[0][1])); return; }
      }
        html = searchPage(key, page); if ($('#q').value !== key) $('#q').value = key; break;
      default: html = kind ? notFoundPage(kind, key) : home();
    }
    const tab = TABS[kind] !== undefined ? kind : TAB_OF[kind] || (kind === 'search' ? 'x' : '');
    TABS_CUR = tab;
    for (const a of document.querySelectorAll('nav a')) {
      const on = a.dataset.t === tab;
      a.classList.toggle('on', on);
      if (on) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
    }
    for (const d of document.querySelectorAll('nav .navrow')) {
      d.classList.toggle('on', !!d.querySelector('a[data-t="' + tab + '"]'));
    }
    renderContent(html, kind);
    if (kind === 'npc') {
      const af = main.querySelector('[data-ask-filter]');
      if (af) af.addEventListener('input', () => {
        const q2 = af.value.trim().toLowerCase();
        for (const tr of main.querySelectorAll('table.ask tr')) tr.hidden = !!q2 && !tr.textContent.toLowerCase().includes(q2);
      });
    }
    if (kind === 'atlas' && key) atlasBind();
    if (kind === 'net' && !key) bindNetGraph();
    if (kind === 'about') bindAbout();
    if (kind === 'slot') bindEquipmentSort();
    if (!page) window.scrollTo(0, 0);
    document.title = (D.title || '') + ' 百科';
  }

  // 「带我去」：把路线交给游戏去走。
  // 在游戏里打开的百科（嵌在游戏页面里）直接交给外层页面；单独打开的百科，通过同源的
  // BroadcastChannel 交给已经开着的游戏页面；游戏没开着就退回到复制指令。
  const EMBED = /[?&]embed=1\b/.test(location.search);
  // 向打开着的游戏要当前角色的属性和技能（嵌在游戏里用 postMessage，单独的百科页用 BroadcastChannel）
  let STATS = null, statsAt = 0, statsGot = 0;
  function askStats(done, force) {
    if (!force && Date.now() - statsAt < 3000) return;
    statsAt = Date.now();
    const id = Math.random().toString(36).slice(2);
    const take = (d) => { if (d && d.type === 'wiki-stats-reply' && d.id === id && d.stats) { STATS = d.stats; statsGot = Date.now(); done(); } };
    if (EMBED && window.parent !== window) {
      const h = (e) => { if (e.origin === location.origin) take(e.data); };
      window.addEventListener('message', h);
      setTimeout(() => window.removeEventListener('message', h), 3000);
      window.parent.postMessage({ type: 'wiki-stats', id }, location.origin);
      return;
    }
    let ch;
    try { ch = new BroadcastChannel('mudwasm-' + game); } catch (e) { return; }
    ch.onmessage = (e) => take(e.data);
    ch.postMessage({ type: 'wiki-stats', id });
    setTimeout(() => ch.close(), 3000);
  }
  function refreshRecruit(f) {
    askStats(() => {
      const box = document.getElementById('rcbox');
      const n = D.npcs[f];
      if (box && n && location.hash.includes(enc(f))) box.innerHTML = recruitBox(n, STATS, f);
    });
  }

  function sendGo(b) {
    const cmds = b.dataset.go.split(';'), file = b.dataset.file || '';
    const then = b.dataset.then || '', who = b.dataset.who || '', label = b.textContent;
    const say = (t) => { b.textContent = t; setTimeout(() => { b.textContent = label; }, 3000); };
    if (EMBED && window.parent !== window) { window.parent.postMessage({ type: 'wiki-go', cmds, file, then, who }, location.origin); return; }
    let ch = null;
    try { ch = new BroadcastChannel('mudwasm-' + game); } catch (e) { /* old browser */ }
    const fallback = () => {
      const txt = cmds.join(';');
      const done = () => say('游戏没打开，已复制指令');
      if (navigator.clipboard) navigator.clipboard.writeText(txt).then(done, () => prompt('游戏没打开，复制下面的指令到游戏里发送', txt));
      else prompt('游戏没打开，复制下面的指令到游戏里发送', txt);
    };
    if (!ch) { fallback(); return; }
    const id = Math.random().toString(36).slice(2);
    let acked = false;
    ch.onmessage = (e) => { if (e.data && e.data.type === 'wiki-go-ack' && e.data.id === id) { acked = true; say('已交给游戏，切到游戏页面看'); ch.close(); } };
    ch.postMessage({ type: 'wiki-go', cmds, file, then, who, id });
    setTimeout(() => { if (!acked) { ch.close(); fallback(); } }, 700);
  }

  function setup() {
    const nav = $('nav');
    nav.innerHTML = NAVBAR.map((g) =>
      '<div class="navrow"><b class="navlabel">' + esc(g.label) + '</b><div class="navlinks">' +
      g.items.map(([k, t]) => '<a data-t="' + k + '" href="#/' + k + '">' + esc(t) + '</a>').join('') +
      '</div></div>'
    ).join('');
    nav.setAttribute('aria-label', '百科导航');
    // 窄屏把整排导航收进「目录」抽屉；桌面宽屏不需要按钮
    const nt = $('#navtoggle');
    const setNav = (open) => {
      nav.classList.toggle('open', open);
      document.body.classList.toggle('nav-open', open);
      if (open) {
        const cur = nav.querySelector('.navrow.on');
        if (cur && cur.scrollIntoView) cur.scrollIntoView({ block: 'nearest' });
      }
      if (!nt) return;
      nt.setAttribute('aria-expanded', open ? 'true' : 'false');
      nt.setAttribute('aria-label', open ? '收起目录' : '打开目录');
      nt.textContent = open ? '收起' : '目录';
    };
    if (nt) nt.addEventListener('click', () => setNav(!nav.classList.contains('open')));
    nav.addEventListener('click', (e) => { if (e.target.closest('a')) setNav(false); });
    document.addEventListener('click', (e) => {
      if (!nav.classList.contains('open')) return;
      if (e.target.closest('nav') || e.target.closest('#navtoggle')) return;
      setNav(false);
    });
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape') setNav(false); });
    addEventListener('resize', () => { if (innerWidth > 860) setNav(false); });
    addEventListener('hashchange', () => setNav(false));
    const play = $('#play');
    if (play) play.href = '../' + enc(game) + '/';
    // 配色主题：墨色（默认暗）/ 宣纸（暖白）/ 青竹（竹青白）/ 夜行（高对比暗）
    const root = document.documentElement;
    const THEMES = {
      ink:    { mode: 'dark',  color: '#111111' },
      paper:  { mode: 'light', color: '#f6f4ef' },
      bamboo: { mode: 'light', color: '#f1f5ec' },
      night:  { mode: 'dark',  color: '#080a0d' },
    };
    const readTheme = () => {
      try {
        const v = localStorage.getItem('wiki-theme');
        return v === 'light' ? 'paper' : v === 'dark' ? 'ink' : v;
      } catch (e) { return null; }
    };
    const systemTheme = () => (matchMedia && matchMedia('(prefers-color-scheme: light)').matches ? 'paper' : 'ink');
    const tb = $('#theme');
    const themeMeta = document.getElementById('themecolor');
    // 没保存过，或明确选了「跟随系统」，下拉框就停在「跟随系统」；实际颜色按当前系统深浅解析。
    let themeId = readTheme();
    if (!themeId || themeId === 'auto' || !THEMES[themeId]) themeId = 'auto';
    const applyTheme = (id, persist, redraw) => {
      const auto = id === 'auto', th = auto ? systemTheme() : (THEMES[id] ? id : 'ink'), mode = THEMES[th].mode;
      themeId = auto ? 'auto' : th;
      root.dataset.themeChoice = th;
      if (mode === 'light') root.dataset.theme = 'light'; else delete root.dataset.theme;
      if (th === 'ink') delete root.dataset.palette; else root.dataset.palette = th;
      if (themeMeta) themeMeta.content = THEMES[th].color;
      const shown = auto ? 'auto' : th;
      if (tb && tb.value !== shown) tb.value = shown;
      if (persist) { try { if (auto) localStorage.removeItem('wiki-theme'); else localStorage.setItem('wiki-theme', th) } catch (e) {} }
      if (!redraw) return;
      // 地图和关系网的 canvas 是画上去的，换配色后要重画一遍
      if (window.__atlasDraw) { try { window.__atlasDraw() } catch (e) {} }
      if (/^#\/net(\/|$)/.test(location.hash)) { try { route().catch(() => {}) } catch (e) {} }
    };
    applyTheme(themeId, false);
    if (tb) tb.onchange = () => applyTheme(tb.value, true, true);
    // 停在「跟随系统」时随系统深浅切换；手动选过就尊重用户的选择
    try {
      matchMedia('(prefers-color-scheme: light)').addEventListener('change', () => {
        if (themeId !== 'auto') return;
        applyTheme('auto', false, true);
      });
    } catch (e) {}
    // 长页面滚过一屏后，右下角给一个回到顶部的按钮
    const totop = $('#totop');
    const syncTop = () => {
      if (!totop) return;
      const tall = root.scrollHeight > innerHeight * 1.6;
      totop.classList.toggle('on', tall && scrollY > innerHeight * 0.9);
    };
    addEventListener('scroll', syncTop, { passive: true });
    addEventListener('resize', syncTop);
    if (totop) totop.onclick = () => scrollTo({ top: 0, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
    syncTop();
    // 跳到正文：不写进 location.hash，免得和 #/路由 打架
    const skip = $('#skip');
    if (skip) skip.onclick = (e) => {
      e.preventDefault();
      const m = $('main');
      if (!m) return;
      m.focus({ preventScroll: true });
      // 让正文停在吸顶导航下面；已经在顶部时就不再往下滚
      const hd = document.querySelector('header');
      const y = m.getBoundingClientRect().top + scrollY - (hd ? hd.offsetHeight : 0) - 8;
      scrollTo({ top: Math.max(0, y), behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
    };
    // 本页目录：按吸顶导航的实际高度留位置，别让标题藏到导航下面
    document.addEventListener('click', (e) => {
      const a = e.target.closest && e.target.closest('.colside a[href^="#sec"], .colsidetoc a[href^="#sec"], a.backtop');
      if (!a) return;
      e.preventDefault();
      const id = a.classList.contains('backtop') ? '' : (a.getAttribute('href') || '').slice(1);
      const el = id ? document.getElementById(id) : null;
      if (id && !el) return;
      const hd = document.querySelector('header');
      const y = el ? el.getBoundingClientRect().top + scrollY - (hd ? hd.offsetHeight : 0) - 8 : 0;
      scrollTo({ top: Math.max(0, y), behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
    });
    let t = 0;
    document.addEventListener('keydown', (e) => {
      const tag = (e.target && e.target.tagName) || '';
      if (e.key === '/' && !['INPUT', 'TEXTAREA', 'SELECT'].includes(tag)) { e.preventDefault(); $('#q').focus(); }
    });
    const q = $('#q');
    const queueSearch = () => {
      clearTimeout(t);
      const v = q.value.trim();
      t = setTimeout(() => {
        if (searchComposing) return;
        const hash = v ? '#/search/' + enc(v) : '#/';
        if (location.hash === hash) route(); else location.hash = hash;
      }, 250);
    };
    q.addEventListener('compositionstart', () => { searchComposing = true; searchInputVersion++; clearTimeout(t); });
    q.addEventListener('compositionend', () => { searchComposing = false; searchInputVersion++; queueSearch(); });
    q.addEventListener('input', (e) => {
      searchInputVersion++;
      if (searchComposing || e.isComposing) { clearTimeout(t); return; }
      queueSearch();
    });
    if (EMBED) document.body.classList.add('embed');
    main.addEventListener('submit', (e) => {
      const ask = e.target.closest('#ask-go-form');
      if (ask) { e.preventDefault(); location.hash = '#/ask/' + enc(ask.querySelector('#ask-go-q')?.value || ''); return; }
      const combo = e.target.closest('#combo-form');
      if (combo) {
        e.preventDefault();
        const v = {}; for (const el of combo.querySelectorAll('input,select')) if (el.id && el.id.startsWith('c-')) v[el.id.slice(2)] = el.value;
        const q2 = comboQuery(v);
        location.hash = q2 ? '#/search/' + enc(q2) : '#/search';
        return;
      }
      const rk = e.target.closest('#rank-form');
      if (rk) {
        e.preventDefault();
        const g2 = rk.querySelector('#rank-g')?.value || '', f2 = rk.querySelector('#rank-f')?.value || '';
        location.hash = '#/rank?g=' + enc(g2) + (f2 ? '&f=' + enc(f2) : '');
        return;
      }
      const cmdF = e.target.closest('#cmd-form');
      if (cmdF) { e.preventDefault(); location.hash = '#/cmd/' + enc(cmdF.querySelector('#cmd-q')?.value || ''); return; }
      const plan = e.target.closest('#plan-form');
      if (plan) { e.preventDefault(); location.hash = '#/plan/' + enc(plan.querySelector('#plan-q')?.value || ''); return; }
      const form = e.target.closest('#route-form');
      if (!form) return;
      e.preventDefault(); const a = form.querySelector('#route-from')?.value || '', b = form.querySelector('#route-to')?.value || '';
      location.hash = '#/route?from=' + enc(a) + '&to=' + enc(b);
    });
    main.addEventListener('click', (e) => {
      const retry = e.target.closest('button[data-retry]');
      if (retry) { retry.disabled = true; retry.textContent = '正在重试…'; route(); return; }
      const g = e.target.closest('button[data-go]');
      if (g) { sendGo(g); return; }
      if (e.target.closest('a[data-reload]')) { e.preventDefault(); STATS = null; statsAt = 0; statsGot = 0; route(); return; }
      const b = e.target.closest('button[data-copy]');
      if (!b) return;
      const txt = b.dataset.copy;
      const done = () => { b.textContent = '已复制，到游戏里粘贴发送'; setTimeout(() => { b.textContent = '复制指令'; }, 2500); };
      if (navigator.clipboard) navigator.clipboard.writeText(txt).then(done, () => prompt('复制下面的指令', txt));
      else prompt('复制下面的指令', txt);
    });
    window.addEventListener('hashchange', route);
  }

  setup();
  if (!game) { main.innerHTML = '<p class="muted">没有可用的百科数据。</p>'; return; }
  main.innerHTML = '<p class="muted">正在载入…</p>';
  // 换了游戏或数据版本后，description 里的数量也跟着来，别停在静态模板的数字
  const syncMetaDescription = () => {
    const c = (D && D.counts) || {}, title = (D && D.title) || '书剑江湖';
    if (!c.rooms || !c.npcs || !c.items || !c.skills) return;
    const text = title + '（中文 MUD）的完整资料库：' + c.rooms + ' 个房间、' + c.npcs + ' 个 NPC、' + c.items + ' 件物品、' + c.skills + ' 门武功，含地图、寻物、师承、任务、配方与游戏源码里的原文。';
    for (const sel of ['meta[name="description"]', 'meta[property="og:description"]', 'meta[name="twitter:description"]']) {
      const m = document.querySelector(sel); if (m) m.setAttribute('content', text);
    }
  };
  fetch(enc(game) + '.index.json').then((r) => { if (!r.ok) throw new Error(r.status); return r.json(); }).then((idx) => {
    D = { title: idx.title, made: idx.made, counts: idx.counts, rooms: {} };
    syncMetaDescription();
    return Promise.all([fetch(enc(game) + '.catalog.json').then((r) => r.json()), fetch(enc(game) + '.meta.json').then((r) => r.json())]).then(([catalog, meta]) => { Object.assign(D, catalog, meta); buildIndex(); return route(); });
  }).catch((e) => { console.error('WIKI_LOAD', e.stack || e.message); main.innerHTML = '<p class="muted">载入失败（' + esc(e.message) + '）。离线时需要先在联网状态下打开过一次百科。</p>'; });
})();
