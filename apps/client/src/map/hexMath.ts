import {
  ERAS,
  IMPROVEMENTS,
  MIN_CITY_DISTANCE,
  NATURAL_WONDER_BY_ID,
  TERRAINS,
  UNIT_TYPES,
  getUnitStats,
  type ImprovementId,
  type NationId,
  type NaturalWonderId,
  type TerrainId,
} from '@veka/content';
import type { CityDetailView, CombatForecast, Coord, PlayerView, TileView, UnitView } from '@veka/protocol';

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

  let flankingBonusPct = 0;
  if (!isRanged) {
    const allies = view.units.filter(
      (u) => u.id !== attacker.id && u.owner === attacker.owner && !u.civilian && hexDist([u.q, u.r], [tq, tr]) === 1,
    ).length;
    flankingBonusPct = allies * 10;
  }
  const attackerPromoPct = attacker.promotions.filter((p) => p === 'assault').length * 15;
  let fortifyBonusPct = 0;
  let defenderPromoPct = 0;
  if (targetKind === 'unit') {
    const def = view.units.find((u) => u.id === targetId);
    if (def) {
      if (def.fortified) fortifyBonusPct = def.fortifiedTurns >= 2 ? 40 : 20;
      defenderPromoPct = def.promotions.filter((p) => p === 'entrench').length * 15;
    }
  }

  let rawAtt = isRanged ? attStats.ranged : attStats.melee;
  if (!isRanged && attStats.attackBonus) rawAtt += attStats.attackBonus;
  if (attacker.supplyPenalty) rawAtt *= 0.75;
  if (isRanged && attStats.siege && targetKind === 'city') rawAtt *= 2;
  const attStr = rawAtt * (1 + (flankingBonusPct + attackerPromoPct) / 100);
  let defPct = terrainBonusPct;
  if (riverPenalty) defPct += 20;
  if (garrisonBonus) defPct += 20;
  defPct += fortifyBonusPct + defenderPromoPct;
  const defStr = defBaseStr * (1 + defPct / 100);

  const attackerDamage = Math.max(8, Math.min(65, roundHalfUp((30 * attStr) / Math.max(1, defStr))));
  const defenderDamage = isRanged ? 0 : Math.max(5, Math.min(50, roundHalfUp((20 * defStr) / Math.max(1, attStr))));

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
    attackerStrength: Math.round(attStr * 10) / 10,
    defenderStrength: Math.round(defStr * 10) / 10,
    terrainLabel,
    terrainBonusPct,
    riverPenalty,
    garrisonBonus,
    flankingBonusPct,
    fortifyBonusPct,
    attackerPromoPct,
    defenderPromoPct,
    ranged: isRanged,
    siegeBonus: isRanged && attStats.siege && targetKind === 'city',
    canAttack,
    cooldownLeftMs: attacker.cooldownLeftMs,
    ...(reason ? { reason } : {}),
  };
}

export interface PathStepPreview {
  coord: Coord;
  turnNum: number;
}

export function previewUnitPath(
  view: PlayerView,
  tileMap: Map<string, TileView>,
  unit: UnitView,
  goal: Coord,
): PathStepPreview[] {
  const startKey = tileKey(unit.q, unit.r);
  const goalKey = tileKey(goal[0], goal[1]);
  if (startKey === goalKey) return [];
  const gt = tileMap.get(goalKey);
  if (!gt || gt.state === 'hidden' || !gt.terrain) return [];

  const seatMap = new Map(view.seats.map((s) => [s.id, s]));
  const hasNav = view.self.techs.includes('navigation');
  const isWater = (t: TileView) => t.terrain === 'coast' || t.terrain === 'ocean';
  const costOf = (from: Coord, ft: TileView | undefined, to: Coord, nt: TileView): number => {
    if (ft?.road && nt.road) return 0.5;
    if (!unit.naval && isWater(nt)) return 2;
    let cost: number = TERRAINS[nt.terrain as TerrainId]?.moveCost ?? 1;
    const d = dirIndex(from, to);
    if (!unit.naval && d >= 0 && (ft?.rivers?.includes(d) || nt.rivers?.includes((d + 3) % 6))) cost += 1;
    return cost;
  };
  const distMap = new Map<string, number>();
  const prevMap = new Map<string, Coord>();
  const open: { coord: Coord; cost: number }[] = [{ coord: [unit.q, unit.r], cost: 0 }];
  distMap.set(startKey, 0);

  let iters = 0;
  while (open.length > 0 && iters++ < 1500) {
    open.sort((a, b) => a.cost - b.cost);
    const cur = open.shift()!;
    const ck = tileKey(cur.coord[0], cur.coord[1]);
    if (ck === goalKey) break;
    if (cur.cost > (distMap.get(ck) ?? Infinity)) continue;
    const ft = tileMap.get(ck);

    for (const [dq, dr] of HEX_DIRS) {
      const nq = cur.coord[0] + dq;
      const nr = cur.coord[1] + dr;
      const nk = tileKey(nq, nr);
      const nt = tileMap.get(nk);
      if (!nt || nt.state === 'hidden' || !nt.terrain) continue;
      const td = TERRAINS[nt.terrain as TerrainId];
      if (!td) continue;
      if (unit.naval ? !td.passableNaval : !td.passableLand && !(hasNav && isWater(nt))) continue;
      if (nt.city && nt.city.owner !== unit.owner) continue;
      if (nt.ownerSeat && nt.ownerSeat !== unit.owner) {
        const s = seatMap.get(nt.ownerSeat);
        if (!s || (s.relation !== 'war' && s.openBordersTurns <= 0)) continue;
      }
      if (nk !== goalKey && view.units.some((u) => u.q === nq && u.r === nr && u.owner !== unit.owner && !u.civilian)) continue;

      const nCost = cur.cost + costOf(cur.coord, ft, [nq, nr], nt);
      if (nCost < (distMap.get(nk) ?? Infinity)) {
        distMap.set(nk, nCost);
        prevMap.set(nk, cur.coord);
        open.push({ coord: [nq, nr], cost: nCost });
      }
    }
  }

  if (!prevMap.has(goalKey)) return [];
  const raw: Coord[] = [];
  let cur: Coord | undefined = goal;
  while (cur && tileKey(cur[0], cur[1]) !== startKey && raw.length < 400) {
    raw.push(cur);
    cur = prevMap.get(tileKey(cur[0], cur[1]));
  }
  raw.reverse();

  let remaining = unit.moves;
  let turnNum = 1;
  return raw.map((coord, i) => {
    const prev: Coord = i === 0 ? [unit.q, unit.r] : raw[i - 1]!;
    const ft = tileMap.get(tileKey(prev[0], prev[1]));
    const nt = tileMap.get(tileKey(coord[0], coord[1]));
    const stepCost = nt ? costOf(prev, ft, coord, nt) : 1;
    if (remaining < stepCost && !(remaining >= unit.maxMoves - 0.01 && unit.maxMoves < stepCost && i === 0)) {
      turnNum += 1;
      remaining = Math.max(0, unit.maxMoves - stepCost);
    } else {
      remaining = Math.max(0, remaining - stepCost);
    }
    return { coord, turnNum };
  });
}

export function computeReachableTiles(
  view: PlayerView,
  tileMap: Map<string, TileView>,
  unit: UnitView,
): Set<string> {
  const result = new Set<string>();
  if (unit.moves <= 0) return result;
  const seatMap = new Map(view.seats.map((s) => [s.id, s]));
  const startKey = tileKey(unit.q, unit.r);
  const bestCost = new Map<string, number>([[startKey, 0]]);
  const open: { coord: Coord; cost: number }[] = [{ coord: [unit.q, unit.r], cost: 0 }];
  const hasNav = view.self.techs.includes('navigation');

  let guard = 0;
  while (open.length > 0 && guard++ < 180) {
    open.sort((a, b) => a.cost - b.cost);
    const cur = open.shift()!;
    const ck = tileKey(cur.coord[0], cur.coord[1]);
    if (cur.cost > (bestCost.get(ck) ?? Infinity)) continue;
    const ft = tileMap.get(ck);

    for (const [dq, dr] of HEX_DIRS) {
      const nq = cur.coord[0] + dq;
      const nr = cur.coord[1] + dr;
      const nk = tileKey(nq, nr);
      const nt = tileMap.get(nk);
      if (!nt || nt.state === 'hidden' || !nt.terrain) continue;
      if (nt.terrain === 'mountain') continue;
      const isWater = nt.terrain === 'coast' || nt.terrain === 'ocean';
      if (unit.naval && !isWater) continue;
      if (!unit.naval && isWater && !hasNav) continue;
      if (nt.city && nt.city.owner !== unit.owner) continue;
      if (nt.ownerSeat && nt.ownerSeat !== unit.owner) {
        const s = seatMap.get(nt.ownerSeat);
        if (s && s.relation !== 'war' && s.openBordersTurns <= 0) continue;
      }
      const blocker = view.units.find((u) => u.q === nq && u.r === nr);
      if (blocker) {
        if (blocker.owner === unit.owner && blocker.civilian === unit.civilian) continue;
        if (blocker.owner !== unit.owner && !blocker.civilian) continue;
      }

      const td = TERRAINS[nt.terrain as TerrainId];
      let stepCost = ft?.road && nt.road ? 0.5 : isWater ? 2 : td.moveCost;
      if (!unit.naval && !isWater && ft && !(ft.road && nt.road)) {
        const d = dirIndex(cur.coord, [nq, nr]);
        if (d >= 0 && (ft.rivers?.includes(d) || nt.rivers?.includes((d + 3) % 6))) stepCost += 1;
      }
      const isEmbarkSwap = !unit.naval && ((unit.embarked && !isWater) || (!unit.embarked && isWater));
      if (isEmbarkSwap && cur.cost > 0) continue;

      const totalCost = isEmbarkSwap ? unit.moves : cur.cost + stepCost;
      const canFirstHeavy = cur.cost === 0 && unit.moves >= unit.maxMoves - 0.01 && unit.maxMoves < stepCost;
      if (totalCost > unit.moves + 0.001 && !canFirstHeavy) continue;

      result.add(nk);
      if (!canFirstHeavy && !isEmbarkSwap && totalCost < (bestCost.get(nk) ?? Infinity)) {
        bestCost.set(nk, totalCost);
        open.push({ coord: [nq, nr], cost: totalCost });
      }
    }
  }
  return result;
}

export function getCityEnemiesInRange(view: PlayerView, city: Pick<CityDetailView, 'q' | 'r'>): UnitView[] {
  const seatMap = new Map(view.seats.map((s) => [s.id, s]));
  return view.units.filter((u) => {
    if (u.owner === view.mySeatId) return false;
    if (seatMap.get(u.owner)?.relation !== 'war') return false;
    return hexDist([city.q, city.r], [u.q, u.r]) <= 2;
  });
}

export function previewCityShotDamage(
  view: PlayerView,
  tileMap: Map<string, TileView>,
  city: { strength?: number },
  target: UnitView,
): number {
  const attStr = city.strength ?? ERAS[view.self.era]?.cityStrength ?? 14;
  const defStats = UNIT_TYPES[target.type as keyof typeof UNIT_TYPES];
  const tTile = tileMap.get(tileKey(target.q, target.r));
  const bonus = tTile?.terrain ? TERRAINS[tTile.terrain as TerrainId]?.defenseBonus ?? 0 : 0;
  const defStr = (defStats?.melee ?? 10) * (1 + bonus);
  return Math.max(8, Math.min(65, roundHalfUp((30 * attStr) / Math.max(1, defStr))));
}

export function previewSettleInfo(
  view: PlayerView,
  tileMap: Map<string, TileView>,
  q: number,
  r: number,
): { ok: boolean; reason?: string } {
  const t = tileMap.get(tileKey(q, r));
  if (!t || !t.terrain) return { ok: false, reason: 'Неизвестная клетка' };
  const td = TERRAINS[t.terrain as TerrainId];
  if (!td?.settleable) return { ok: false, reason: 'На такой местности город не построить' };
  if (t.ownerSeat && t.ownerSeat !== view.mySeatId) return { ok: false, reason: 'Чужая территория' };
  for (const tile of view.tiles) {
    if (tile.city && hexDist([q, r], [tile.q, tile.r]) < MIN_CITY_DISTANCE) {
      return { ok: false, reason: `Слишком близко: до города ${tile.city.name} нужно ${MIN_CITY_DISTANCE} клетки` };
    }
  }
  if (view.units.some((u) => u.q === q && u.r === r && u.owner !== view.mySeatId)) {
    return { ok: false, reason: 'На клетке враг' };
  }
  return { ok: true };
}

export function hexToNumber(hex: string): number {
  return parseInt(hex.replace('#', ''), 16);
}

/** Доход клетки по публичным правилам: рельеф, река, улучшение, чудо природы и черта державы. */
export function computeTileYields(tile: TileView, nation: string, goldenAge = false): { food: number; production: number; gold: number } {
  const base = tile.terrain ? TERRAINS[tile.terrain as TerrainId] : undefined;
  if (!base) return { food: 0, production: 0, gold: 0 };
  let { food, production, gold } = base;
  if (tile.rivers?.length && base.passableLand) gold += 1;
  if (tile.improvement) {
    const bonus = IMPROVEMENTS[tile.improvement as ImprovementId]?.bonus;
    food += bonus?.food ?? 0;
    production += bonus?.production ?? 0;
    gold += bonus?.gold ?? 0;
  }
  if (tile.naturalWonder) {
    const nw = NATURAL_WONDER_BY_ID[tile.naturalWonder as NaturalWonderId];
    food += nw?.food ?? 0;
    production += nw?.production ?? 0;
    gold += nw?.gold ?? 0;
  }
  if (nation === 'japan' && tile.terrain === 'coast') production += 1;
  if (nation === 'mali' && tile.improvement === 'mine') gold += 1;
  if (nation === 'russia' && ['iron', 'horses', 'oil'].includes(tile.resource ?? '')) production += 1;
  if (goldenAge && gold > 0) gold += 1;
  return { food, production, gold };
}

/** До трёх хороших мест под новый город среди разведанных клеток, по доходу и ресурсам вокруг. */
export function suggestCitySites(view: PlayerView, tileMap: Map<string, TileView>, settler: UnitView): Coord[] {
  const from: Coord = [settler.q, settler.r];
  const connected = new Set(view.tiles.filter((t) => t.ownerSeat === view.mySeatId && t.resource).map((t) => t.resource));
  const scored: { coord: Coord; score: number }[] = [];
  for (const t of view.tiles) {
    const dist = hexDist(from, [t.q, t.r]);
    if (t.state === 'hidden' || dist > 9 || !previewSettleInfo(view, tileMap, t.q, t.r).ok) continue;
    let score = -dist * 0.8;
    for (const n of view.tiles) {
      const d = hexDist([t.q, t.r], [n.q, n.r]);
      if (d > 2 || n.state === 'hidden' || (n.ownerSeat && n.ownerSeat !== view.mySeatId)) continue;
      const y = computeTileYields(n, view.self.nation);
      const weight = d <= 1 ? 1 : 0.5;
      score += (y.food * 1.1 + y.production + y.gold * 0.7) * weight;
      if (n.resource) score += (connected.has(n.resource) ? 2 : 5) * weight;
    }
    scored.push({ coord: [t.q, t.r], score });
  }
  const sites: Coord[] = [];
  for (const { coord } of scored.sort((a, b) => b.score - a.score)) {
    if (sites.length === 3) break;
    if (sites.some((s) => hexDist(s, coord) < 3)) continue;
    if (hexDist(from, coord) > 0 && !previewUnitPath(view, tileMap, settler, coord).length) continue;
    sites.push(coord);
  }
  return sites;
}
