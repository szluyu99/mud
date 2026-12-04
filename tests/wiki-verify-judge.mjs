import fs from 'node:fs';
import { judgeVerification } from '../tools/wiki-verify-judge.mjs';

export function wikiVerifyJudgeChecks(check) {
  const death = '你吐了几口鲜血，在地上抽动了几下就死了！';
  const npcFile = '/kungfu/class/shaolin/cheng-yu';
  const npc = {kind: '人物', wantNpc: npcFile};
  const combat = fs.readFileSync(new URL('../games/zjmud/mudlib/adm/daemons/combatd.c', import.meta.url), 'utf8');
  check('wiki: player death signal agrees with combat daemon source', /case "dead":\s*message_vision\(NOR"\$N吐了几口" HIR "鲜血" NOR "，在地上抽动了几下就死了！\\n"/.test(combat));
  const interrupted = {...npc};
  const [status, evidence] = judgeVerification(interrupted, death + '\n听说李青云被渡劫杀死了。\n李青云的尸体');
  check('wiki: player death interrupts an NPC presence case rather than reporting absence', status === 'skip' && interrupted.dead && evidence.includes(death) && !evidence.includes('没有出现'));
  for (const kind of ['房间', '问话', '门派入门', '商店有货', '路线门槛']) {
    const c = {kind, wantNpc: npcFile, wantText: '期待的内容'};
    check('wiki: direct player death takes precedence for ' + kind, judgeVerification(c, death)[0] === 'skip' && c.dead);
  }
  const colored = '\x1b[0m你吐了几口\x1b[31m鲜血\x1b[0m，在地上抽动了几下就死了！\r\n';
  const colorCase = {...npc};
  check('wiki: ANSI-colored player death is recognized', judgeVerification(colorCase, colored)[0] === 'skip' && colorCase.dead);
  const menuCase = {...npc};
  check('wiki: game menu and color markers do not hide the direct death line', judgeVerification(menuCase, '$zj#\x1b001你吐了几口\x1b002鲜血\x1b001，在地上抽动了几下就死了！\n')[0] === 'skip' && menuCase.dead);
  const afterRevive = {...npc};
  check('wiki: revival in the same buffer does not turn an interrupted observation into a pass', judgeVerification(afterRevive, death + '\n慢慢地你终于又有了知觉....\n澄欲:look ' + npcFile + '#24')[0] === 'skip' && afterRevive.dead);
  const longCase = {...npc};
  check('wiki: interruption evidence retains the death signal even after long room output', judgeVerification(longCase, '房间描述'.repeat(80) + '\n' + death)[1].includes(death));
  for (const [name, text] of [
    ['NPC death', '渡劫吐了几口鲜血，在地上抽动了几下就死了！'],
    ['corpse', '李青云的尸体:look /clone/misc/corpse#5'],
    ['combat victory', '你杀死了劫匪。你杀了恶人。'],
    ['death rumor', '听说李青云被渡劫杀死了。'],
    ['puppet escape', '你使用替身傀儡化作一道白光消失了！'],
    ['unconsciousness', '你的眼前一黑，进入昏死状态....\n你脚下一个不稳，倒在地上昏了过去。'],
    ['quoted death text', '渡劫说道：' + death],
  ]) {
    const c = {...npc};
    check('wiki: ' + name + ' alone is not classified as player death', judgeVerification(c, text)[0] === 'fail' && !c.dead);
  }
  const corpseRoom = {kind: '房间', wantShort: '广场', room: '/d/city/guangchang'};
  check('wiki: a room containing a corpse remains a valid room observation', judgeVerification(corpseRoom, '广场 (/d/city/guangchang)\n劫匪的尸体')[0] === 'pass' && !corpseRoom.dead);
  const present = {...npc};
  check('wiki: a present NPC still passes despite another character death', judgeVerification(present, '渡劫吐了几口鲜血，在地上抽动了几下就死了！\n澄欲:look ' + npcFile + '#24')[0] === 'pass' && !present.dead);
  judgeVerification(interrupted, '澄欲:look ' + npcFile + '#24');
  check('wiki: reused cases clear stale death recovery flags', !interrupted.dead);
  const busy = {...npc, dead: true};
  check('wiki: status-only output still skips without claiming death', judgeVerification(busy, '$0100,100#\n')[0] === 'skip' && !busy.dead);
  check('wiki: a living but absent NPC remains a mismatch', judgeVerification({...npc}, '般若堂八部\n渡劫:look /kungfu/class/shaolin/du-jie#1')[0] === 'fail');
}
