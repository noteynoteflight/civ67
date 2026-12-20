import { ERAS, TERRAINS, getUnitStats, type NationId, type TerrainId } from '@veka/content';
import type { CombatForecast, Coord, PlayerView, TileView, UnitView } from '@veka/protocol';

export const HEX_SIZE = 38;
export const SQRT3 = Math.sqrt(3);

export const HEX_DIRS: readonly Coord[] = [
  [1, 0],
  [1, -1],
  [0, -1],
  [-1, 0],
  [-1, 1],
  [0, 1],
];

// Pointy-top axial <-> world pixel
export function axialToPixel(q: number, r: number, size = HEX_SIZE): { x: number; y: number } {
  return {
    x: size * (SQRT3 * q + (SQRT3 / 2) * r),
    y: size * (1.5 * r),
  };
}

export function pixelToAxial(x: number, y: number, size = HEX_SIZE): Coord {
  const fq = ((SQRT3 / 3) * x - (1 / 3) * y) / size;
  const fr = ((2 / 3) * y) / size;
  return cubeRound(fq, fr, -fq - fr);
}

function cubeRound(fq: number, fr: number, fs: number): Coord {
  let q = Math.round(fq);
  let r = Math.round(fr);
  const s = Math.round(fs);
  const qDiff = Math.abs(q - fq);
  const rDiff = Math.abs(r - fr);
  const sDiff = Math.abs(s - fs);
  if (qDiff > rDiff && qDiff > sDiff) {
    q = -r - s;
  } else if (rDiff > sDiff) {
    r = -q - s;
  }
  return [q, r];
}

export function hexCorners(cx: number, cy: number, size = HEX_SIZE): { x: number; y: number }[] {
  const pts: { x: number; y: number }[] = [];
  for (let i = 0; i < 6; i++) {
    const angle = (Math.PI / 180) * (60 * i - 30);
    pts.push({
      x: cx + size * Math.cos(angle),
      y: cy + size * Math.sin(angle),
    });
  }
  return pts;
}

export function hexDist(a: Coord, b: Coord): number {
  const dq = a[0] - b[0];
  const dr = a[1] - b[1];
  return Math.max(Math.abs(dq), Math.abs(dr), Math.abs(dq + dr));
}

export function tileKey(q: number, r: number): string {
  return `${q},${r}`;
}

export function dirIndex(from: Coord, to: Coord): number {
  const dq = to[0] - from[0];
  const dr = to[1] - from[1];
  return HEX_DIRS.findIndex(([x, y]) => x === dq && y === dr);
}

function roundHalfUp(v: number): number {
  return Math.floor(v + 0.5);
}

// Local forecast preview matching rules formula (server still validates authoritatively)
export function previewCombatForecast(
  view: PlayerView,
  tileMap: Map<string, TileView>,
  attacker: UnitView,
  targetKind: 'unit' | 'city',
  targetId: string,
): CombatForecast | null {
  const attSeat = view.seats.find((s) => s.id === attacker.owner);
  if (!attSeat) return null;
  const attStats = getUnitStats(attacker.type as Parameters<typeof getUnitStats>[0], attSeat.nation as NationId);

  let tq = 0;
  let tr = 0;
  let targetName = '';
  let targetOwner = '';
  let defBaseStr = 0;
  let targetHp = 0;
  let terrainBonusPct = 0;
  let riverPenalty = false;
  let garrisonBonus = false;

  if (targetKind === 'unit') {
    const def = view.units.find((u) => u.id === targetId);
    if (!def) return null;
    const defSeat = view.seats.find((s) => s.id === def.owner);
    if (!defSeat) return null;
    const defStats = getUnitStats(def.type as Parameters<typeof getUnitStats>[0], defSeat.nation as NationId);
    tq = def.q;
    tr = def.r;
    targetName = defStats.displayName;
    targetOwner = def.owner;
    defBaseStr = defStats.melee * (def.supplyPenalty ? 0.75 : 1);
    targetHp = def.hp;
    const t = tileMap.get(tileKey(tq, tr));
    if (t?.terrain) terrainBonusPct = Math.round((TERRAINS[t.terrain as TerrainId]?.defenseBonus ?? 0) * 100);
  } else {
    const t = view.tiles.find((x) => x.city?.id === targetId);
    if (!t?.city) return null;
    tq = t.q;
    tr = t.r;
    targetName = t.city.name;
    targetOwner = t.city.owner;
    defBaseStr = t.city.strength ?? ERAS[0]!.cityStrength;
    targetHp = t.city.hp;
    if (view.units.some((u) => u.q === tq && u.r === tr && u.owner === targetOwner && !u.civilian)) {
      garrisonBonus = true;
    }
  }

  const dist = hexDist([attacker.q, attacker.r], [tq, tr]);
  const isRanged = attStats.ranged > 0 && dist >= 1 && dist <= attStats.range;
  const isMelee = !isRanged && dist === 1;
  if (isMelee) {
    const d = dirIndex([attacker.q, attacker.r], [tq, tr]);
    const ft = tileMap.get(tileKey(attacker.q, attacker.r));
    const tt = tileMap.get(tileKey(tq, tr));
    if (d >= 0 && ((ft?.rivers?.includes(d)) || (tt?.rivers?.includes((d + 3) % 6)))) {
      riverPenalty = true;
    }
  }

  let rawAtt = isRanged ? attStats.ranged : attStats.melee;
  if (!isRanged && attStats.attackBonus) rawAtt += attStats.attackBonus;
  if (attacker.supplyPenalty) rawAtt *= 0.75;
  if (isRanged && attStats.siege && targetKind === 'city') rawAtt *= 2;
  let defPct = terrainBonusPct;
  if (riverPenalty) defPct += 20;
  if (garrisonBonus) defPct += 20;
  const defStr = defBaseStr * (1 + defPct / 100);

  const attackerDamage = Math.max(8, Math.min(65, roundHalfUp((30 * rawAtt) / Math.max(1, defStr))));
  const defenderDamage = isRanged ? 0 : Math.max(5, Math.min(50, roundHalfUp((20 * defStr) / Math.max(1, rawAtt))));

  const tSeat = view.seats.find((s) => s.id === targetOwner);
  let canAttack = true;
  let reason: string | undefined;
  if (attacker.civilian) {
    canAttack = false;
    reason = 'Гражданский отряд';
  } else if (tSeat?.relation !== 'war') {
    canAttack = false;
    reason = 'Нужна война';
  } else if (dist < 1 || dist > Math.max(1, attStats.range)) {
    canAttack = false;
    reason = 'Вне дальности';
  } else if (attacker.moves < 0.5) {
    canAttack = false;
    reason = 'Нет движения';
  } else if (attacker.lastAttackTurn === view.turn) {
    canAttack = false;
    reason = 'Уже атаковал';
  } else if (attacker.cooldownLeftMs > 0) {
    canAttack = false;
    reason = `Пауза ${(attacker.cooldownLeftMs / 1000).toFixed(1)} с`;
  }

  const tt = tileMap.get(tileKey(tq, tr));
  const terrainLabel = targetKind === 'city' ? 'Город' : tt?.terrain ? TERRAINS[tt.terrain as TerrainId]?.name ?? 'Земля' : 'Земля';
  return {
    attackerId: attacker.id,
    attackerName: attStats.displayName,
    targetKind,
    targetId,
    targetName,
    attackerDamage,
    defenderDamage,
    attackerHpAfter: Math.max(0, attacker.hp - defenderDamage),
    defenderHpAfter: targetKind === 'city' && isRanged ? Math.max(1, targetHp - attackerDamage) : Math.max(0, targetHp - attackerDamage),
    attackerStrength: Math.round(rawAtt * 10) / 10,
    defenderStrength: Math.round(defStr * 10) / 10,
    terrainLabel,
    terrainBonusPct,
    riverPenalty,
    garrisonBonus,
    ranged: isRanged,
    siegeBonus: isRanged && attStats.siege && targetKind === 'city',
    canAttack,
    cooldownLeftMs: attacker.cooldownLeftMs,
    ...(reason ? { reason } : {}),
  };
}

export function hexToNumber(hex: string): number {
  return parseInt(hex.replace('#', ''), 16);
}
