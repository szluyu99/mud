// 纯输出判定：导入不会启动游戏或写实测记录。
export const stripVerificationOutput = (s) => s.replace(/\x1b\[[0-9;]*[A-Za-z]/g, '').replace(/\x1b\d{3}/g, '').replace(/\$zj#|\$br#|\$[a-z]{2,3}#/g, ' ').replace(/\r/g, '');
const roomShown = (txt, room) => txt.includes('(' + room + ')') || txt.includes(room);
const shortShown = (txt, short) => short && txt.includes(short);

export function judgeVerification(c, txt) {
  c.dead = false;
  const t = stripVerificationOutput(txt).replace(/^\s*|\s*$/g, '');
  // 窗口里除状态条外一个字都没有（没有报错、也没有描述）= 这条没跑起来（卡在飞行/忙乱里），不算通过也不算失败
  const real = t.replace(/^\$\d[\W\w]*$/gm, '').replace(/\$\d[\d,.\/:#$a-zA-Z]*/g, '').trim();
  if (real.length < 2) return ['skip', '这条没跑起来（窗口里只有状态条），可能还在飞行或忙乱中，跳过不计'];
  // combatd.c announce("dead") 发给死者的专属行；message_vision 把 $N 换成「你」。
  // 必须先于 NPC / 房间判定。尸体、NPC 死亡、杀敌和替身傀儡都不是这个信号。
  const death = t.match(/^[ \t]*你吐了几口鲜血，在地上抽动了几下就死了！[ \t]*$/m);
  if (death) {
    c.dead = true;
    return ['skip', '测试号死亡打断了本条观察，跳过不计：' + death[0].trim()];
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

