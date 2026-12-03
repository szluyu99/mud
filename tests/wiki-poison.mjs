import { fileURLToPath } from 'node:url';
import { poisonTable } from '../web/wiki/extra.mjs';

export function poisonDataChecks(check) {
  const data = poisonTable(fileURLToPath(new URL('../games/zjmud/mudlib/', import.meta.url)));
  check('wiki: poison self-check extracts effective force and the character attribute', data.selfCheck.effectiveForce && data.selfCheck.poisonAttribute && data.selfCheck.poisonDiv === 2 && data.selfCheck.forceMin === 100, data.selfCheck);
  const hit = data.hit;
  check('wiki: poison transmission distinguishes body, weapon and armor', hit.body.mul === 9 && hit.weapon.mul === 8 && hit.armor.mul === 7 && [hit.body, hit.weapon, hit.armor].every((r) => r.div === 10 && r.add === 1), hit);
  check('wiki: poison extraction captures natural force decay and throttled updates', data.tick.forceDecay && data.tick.minimumForce === 1 && data.tick.interval[0] === 9 && data.tick.interval[1] === 11, data.tick);
  check('wiki: poison extraction separates dispel power from threshold ability', data.dispel.powerAddsDispelAgain && data.dispel.handlerNeili === 200 && data.dispel.selfMultiplier === 2 && data.dispel.otherMultiplier === 4 && data.dispel.powerBonus.join('/') === '3/10', data.dispel);
}
