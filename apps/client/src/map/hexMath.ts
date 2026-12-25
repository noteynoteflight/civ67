import { MIN_CITY_DISTANCE, TERRAINS, type TerrainId } from '@veka/content';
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

// Only time advances locally. A changed combat position needs a new server forecast.
export function liveForecast(f: CombatForecast, elapsedMs: number): CombatForecast {
  if (f.blockedBy !== 'cooldown') return f;
  const cooldownLeftMs = Math.max(0, f.cooldownLeftMs - Math.max(0, elapsedMs));
  const { reason, blockedBy, ...stable } = f;
  if (!cooldownLeftMs) return { ...stable, canAttack: true, cooldownLeftMs: 0 };
  return { ...f, cooldownLeftMs, reason: 'Перезарядка ' + (Math.ceil(cooldownLeftMs / 100) / 10).toFixed(1).replace('.', ',') + ' с' };
}

export function previewCombatForecast(
  view: PlayerView, _tileMap: Map<string, TileView>, attacker: UnitView,
  targetKind: 'unit' | 'city', targetId: string, elapsedMs = 0,
): CombatForecast | null {
  const f = view.combatForecasts.find(item => item.attackerId === attacker.id &&
    item.targetKind === targetKind && item.targetId === targetId);
  return f ? liveForecast(f, elapsedMs) : null;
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
  const distMap = new Map<string, number>();
  const prevMap = new Map<string, Coord>();
  const open: { coord: Coord; cost: number }[] = [{ coord: [unit.q, unit.r], cost: 0 }];
  distMap.set(startKey, 0);

  let iters = 0;
  while (open.length > 0 && iters++ < 420) {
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
      if (unit.naval ? !td.passableNaval : !td.passableLand) continue;
      if (nt.city && nt.city.owner !== unit.owner) continue;
      if (nt.ownerSeat && nt.ownerSeat !== unit.owner) {
        const s = seatMap.get(nt.ownerSeat);
        if (!s || (s.relation !== 'war' && s.openBordersTurns <= 0)) continue;
      }
      if (nk !== goalKey && view.units.some((u) => u.q === nq && u.r === nr && u.owner !== unit.owner && !u.civilian)) continue;

      let stepCost = td.moveCost;
      if (ft?.road && nt.road) stepCost = 0.5;
      const nCost = cur.cost + stepCost;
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
  while (cur && tileKey(cur[0], cur[1]) !== startKey && raw.length < 18) {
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
    const td = nt?.terrain ? TERRAINS[nt.terrain as TerrainId] : undefined;
    const stepCost = ft?.road && nt?.road ? 0.5 : td?.moveCost ?? 1;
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
  const id = view.cities.find(c => c.q === city.q && c.r === city.r)?.id;
  const ids = new Set(view.combatForecasts.filter(f => f.attackerId === id && f.blockedBy !== 'peace').map(f => f.targetId));
  return view.units.filter(u => ids.has(u.id));
}

export function canShootNow(city: CityDetailView, view: PlayerView, elapsedMs: number): boolean {
  return city.lastShotTurn !== view.turn && city.cooldownLeftMs <= Math.max(0, elapsedMs);
}

export interface AttackTargetRef {
  kind: 'unit' | 'city';
  id: string;
  q: number;
  r: number;
  revision: number;
  owner: string;
}

export function getUnitAttackTargets(view: PlayerView, unit: UnitView, elapsedMs = 0): AttackTargetRef[] {
  return view.combatForecasts.filter(f => f.attackerId === unit.id && liveForecast(f, elapsedMs).canAttack)
    .map(f => ({ kind: f.targetKind, id: f.targetId, q: f.q, r: f.r, revision: f.targetRevision, owner: f.targetOwner }));
}

export function previewCityShotDamage(
  view: PlayerView, _tileMap: Map<string, TileView>, city: { id: string }, target: UnitView,
): number {
  return view.combatForecasts.find(f => f.attackerId === city.id && f.targetId === target.id)?.attackerDamage ?? 0;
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
  if (!td?.settleable) return { ok: false, reason: 'Нельзя основать здесь' };
  if (t.ownerSeat && t.ownerSeat !== view.mySeatId) return { ok: false, reason: 'Чужая территория' };
  for (const tile of view.tiles) {
    if (tile.city && hexDist([q, r], [tile.q, tile.r]) < MIN_CITY_DISTANCE) {
      return { ok: false, reason: `Ближе ${MIN_CITY_DISTANCE} к ${tile.city.name}` };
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
