import {
  ATTACK_COOLDOWN_MS,
  ERAS,
  MIN_CITY_DISTANCE,
  TERRAINS,
  UNIT_TYPES,
  unitBaseMoves,
  getUnitStats,
} from '@veka/content';
import type { CombatForecast, Coord } from '@veka/protocol';
import { hasRiverBetween, hexDist, hexNeighbors, tileKey } from '../map/hex.js';
import { relationKey, roundHalfUp } from '../rng.js';
import type { CityState, MatchState, UnitState } from '../types.js';
import { computeVisibleSet, getRelation } from '../visibility/visibility.js';

export function getUnitMaxMoves(state: MatchState, unit: UnitState): number {
  const seat = state.seats[unit.owner];
  const base = unitBaseMoves(state, UNIT_TYPES[unit.type]);
  if (UNIT_TYPES[unit.type].naval && seat) {
    let bonus = 0;
    if (seat.nation === 'england') bonus += 1;
    if (seat.wondersBuilt.includes('lighthouse')) bonus += 1;
    return base + bonus;
  }
  return base;
}

export function getCityStrength(state: MatchState, city: CityState): number {
  const owner = state.seats[city.owner];
  const era = owner ? owner.era : 0;
  return ERAS[era]?.cityStrength ?? 14;
}

export function findUnitsAt(state: MatchState, q: number, r: number): UnitState[] {
  return Object.values(state.units).filter((u) => u.q === q && u.r === r);
}

export function findCombatUnitAt(state: MatchState, q: number, r: number): UnitState | undefined {
  return Object.values(state.units).find((u) => u.q === q && u.r === r && !UNIT_TYPES[u.type].civilian);
}

export function findCivilianUnitAt(state: MatchState, q: number, r: number): UnitState | undefined {
  return Object.values(state.units).find((u) => u.q === q && u.r === r && UNIT_TYPES[u.type].civilian);
}

export function findCityAt(state: MatchState, q: number, r: number): CityState | undefined {
  return Object.values(state.cities).find((c) => c.q === q && c.r === r);
}

export function computeStepCost(
  state: MatchState,
  unit: UnitState,
  from: Coord,
  to: Coord,
): { cost: number; legal: boolean; embark: boolean; disembark: boolean; reason?: string } {
  const dist = hexDist(from, to);
  if (dist !== 1) return { cost: 99, legal: false, embark: false, disembark: false, reason: 'Не соседняя клетка' };
  const fromTile = state.tiles[tileKey(from[0], from[1])];
  const toTile = state.tiles[tileKey(to[0], to[1])];
  if (!fromTile || !toTile) return { cost: 99, legal: false, embark: false, disembark: false, reason: 'За границей карты' };

  const seat = state.seats[unit.owner];
  const def = UNIT_TYPES[unit.type];
  const toDef = TERRAINS[toTile.terrain];
  const isWaterTo = toTile.terrain === 'coast' || toTile.terrain === 'ocean';

  if (toTile.terrain === 'mountain') {
    return { cost: 99, legal: false, embark: false, disembark: false, reason: 'Горы непроходимы' };
  }

  // Border access check
  if (toTile.ownerCity) {
    const city = state.cities[toTile.ownerCity];
    if (city && city.owner !== unit.owner) {
      const rel = getRelation(state, unit.owner, city.owner);
      const openBorders = rel.openBordersUntilTurn >= state.turn;
      if (rel.status !== 'war' && !openBorders) {
        return { cost: 99, legal: false, embark: false, disembark: false, reason: 'Закрытые границы' };
      }
    }
  }

  // Enemy city blocks entry unless capturing via ATTACK
  const cityAt = findCityAt(state, to[0], to[1]);
  if (cityAt && cityAt.owner !== unit.owner) {
    return { cost: 99, legal: false, embark: false, disembark: false, reason: 'Вражеский город' };
  }

  // Occupancy check
  const occupants = findUnitsAt(state, to[0], to[1]);
  for (const occ of occupants) {
    if (occ.owner === unit.owner) {
      if (def.civilian && UNIT_TYPES[occ.type].civilian) {
        return { cost: 99, legal: false, embark: false, disembark: false, reason: 'Слот занят' };
      }
      if (!def.civilian && !UNIT_TYPES[occ.type].civilian) {
        return { cost: 99, legal: false, embark: false, disembark: false, reason: 'Клетка занята' };
      }
    } else {
      const rel = getRelation(state, unit.owner, occ.owner);
      if (!UNIT_TYPES[occ.type].civilian) {
        return { cost: 99, legal: false, embark: false, disembark: false, reason: 'Занято врагом' };
      }
      if (rel.status !== 'war' || def.civilian) {
        return { cost: 99, legal: false, embark: false, disembark: false, reason: 'Занято другим отрядом' };
      }
      const ownCiv = findCivilianUnitAt(state, to[0], to[1]);
      if (ownCiv && ownCiv.owner === unit.owner) {
        return { cost: 99, legal: false, embark: false, disembark: false, reason: 'Гражданский слот занят' };
      }
    }
  }

  if (def.naval) {
    if (!isWaterTo) return { cost: 99, legal: false, embark: false, disembark: false, reason: 'Корабль не выходит на сушу' };
    return { cost: 2, legal: true, embark: false, disembark: false };
  }

  // Land unit
  const hasNav = seat ? seat.techs.includes('navigation') : false;
  if (isWaterTo) {
    if (!hasNav) return { cost: 99, legal: false, embark: false, disembark: false, reason: 'Нужна Навигация' };
    if (!unit.embarked) {
      return { cost: Math.max(0.5, unit.moves), legal: true, embark: true, disembark: false };
    }
    return { cost: 2, legal: true, embark: false, disembark: false };
  }

  if (unit.embarked) {
    return { cost: Math.max(0.5, unit.moves), legal: true, embark: false, disembark: true };
  }

  // Road shortcut (0.5 even across river)
  if (fromTile.road && toTile.road) {
    return { cost: 0.5, legal: true, embark: false, disembark: false };
  }

  let cost = toDef.moveCost;
  if (hasRiverBetween(state, from, to)) cost += 1;
  return { cost, legal: true, embark: false, disembark: false };
}

export function canFoundCityAt(state: MatchState, seatId: string, q: number, r: number): { ok: boolean; reason?: string } {
  const tile = state.tiles[tileKey(q, r)];
  if (!tile) return { ok: false, reason: 'Вне карты' };
  if (!TERRAINS[tile.terrain].settleable) return { ok: false, reason: 'Непригодный рельеф' };
  if (tile.ownerCity) {
    const ownerCity = state.cities[tile.ownerCity];
    if (ownerCity && ownerCity.owner !== seatId) return { ok: false, reason: 'Чужая земля' };
  }
  const enemyHere = findUnitsAt(state, q, r).some((u) => u.owner !== seatId);
  if (enemyHere) return { ok: false, reason: 'Рядом враг' };
  for (const city of Object.values(state.cities)) {
    if (hexDist([q, r], [city.q, city.r]) < MIN_CITY_DISTANCE) {
      return { ok: false, reason: `Между центрами городов нужно минимум ${MIN_CITY_DISTANCE} клетки` };
    }
  }
  return { ok: true };
}

export function computeDamage(attStr: number, defStr: number): number {
  const raw = (30 * attStr) / Math.max(1, defStr);
  return Math.max(8, Math.min(65, roundHalfUp(raw)));
}

export function computeCounterDamage(attStr: number, defStr: number): number {
  const raw = (20 * defStr) / Math.max(1, attStr);
  return Math.max(5, Math.min(50, roundHalfUp(raw)));
}

export function isOnOwnTerritory(state: MatchState, seatId: string, q: number, r: number): boolean {
  const tile = state.tiles[tileKey(q, r)];
  if (!tile || !tile.ownerCity) return false;
  const city = state.cities[tile.ownerCity];
  return Boolean(city && city.owner === seatId);
}

export function computeCombatForecast(
  state: MatchState,
  attacker: UnitState | CityState,
  targetKind: 'unit' | 'city',
  targetId: string,
  nowMs: number,
  visible = computeVisibleSet(state, attacker.owner),
): CombatForecast | null {
  const attSeat = state.seats[attacker.owner];
  if (!attSeat) return null;
  const shooter = 'type' in attacker ? attacker : null;
  const battery = 'lastShotTurn' in attacker ? attacker : null;
  if (battery && targetKind !== 'unit') return null;
  const attDef = shooter ? getUnitStats(shooter.type, attSeat.nation) : null;
  const lastAt = shooter?.lastAttackAt ?? battery!.lastShotAt;
  const lastTurn = shooter?.lastAttackTurn ?? battery!.lastShotTurn;
  const cooldownLeftMs = lastAt > 0 ? Math.max(0, lastAt + ATTACK_COOLDOWN_MS - nowMs) : 0;
  const target = targetKind === 'unit' ? state.units[targetId] : state.cities[targetId];
  if (!target || target.owner === attacker.owner || !visible.has(tileKey(target.q, target.r))) return null;
  // A settlement always shields its garrison. Settlers are captured by entering the tile.
  if ('type' in target && (UNIT_TYPES[target.type].civilian || findCityAt(state, target.q, target.r))) return null;

  let tq = 0;
  let tr = 0;
  let targetName = '';
  let targetOwner = '';
  let defBaseStr = 0;
  let targetHp = 0;
  let terrainBonusPct = 0;
  let riverPenalty = false;
  let garrisonBonus = false;
  let targetOnOwn = false;

  if (targetKind === 'unit') {
    const def = state.units[targetId];
    if (!def) return null;
    const defSeat = state.seats[def.owner];
    if (!defSeat) return null;
    const defStats = getUnitStats(def.type, defSeat.nation);
    tq = def.q;
    tr = def.r;
    targetName = defStats.displayName;
    targetOwner = def.owner;
    defBaseStr = defStats.melee * (def.supplyPenalty ? 0.75 : 1);
    targetHp = def.hp;
    const tTile = state.tiles[tileKey(tq, tr)];
    if (tTile) {
      terrainBonusPct = Math.round(TERRAINS[tTile.terrain].defenseBonus * 100);
    }
    targetOnOwn = isOnOwnTerritory(state, def.owner, tq, tr) && defSeat.policies.warfare >= 3;
  } else {
    const city = state.cities[targetId];
    if (!city) return null;
    tq = city.q;
    tr = city.r;
    targetName = city.name;
    targetOwner = city.owner;
    defBaseStr = getCityStrength(state, city);
    targetHp = city.hp;
    if (findCombatUnitAt(state, tq, tr)?.owner === city.owner) {
      garrisonBonus = true;
    }
  }

  const dist = hexDist([attacker.q, attacker.r], [tq, tr]);
  const range = attDef ? Math.max(1, attDef.range) : 2;
  const isRanged = !attDef || attDef.ranged > 0;
  const isMelee = !isRanged && dist === 1;
  if (isMelee && hasRiverBetween(state, [attacker.q, attacker.r], [tq, tr])) {
    riverPenalty = true;
  }

  const attOnOwn = !!shooter && isOnOwnTerritory(state, attacker.owner, attacker.q, attacker.r) && attSeat.policies.warfare >= 3;
  let attPct = 0;
  if (attOnOwn) attPct += 10;
  // Flanking bonus (+10% per adjacent friendly combat unit next to target, excluding attacker)
  let flankingBonusPct = 0;
  if (!isRanged) {
    const flankAllies = Object.values(state.units).filter(
      (u) =>
        u.id !== attacker.id &&
        u.owner === attacker.owner &&
        !UNIT_TYPES[u.type].civilian &&
        hexDist([u.q, u.r], [tq, tr]) === 1,
    ).length;
    flankingBonusPct = flankAllies * 10;
    attPct += flankingBonusPct;
  }
  const attackerPromoPct = (shooter?.promotions.filter((p) => p === 'assault').length ?? 0) * 15;
  attPct += attackerPromoPct;

  const siegeBonus = !!attDef?.siege && isRanged && targetKind === 'city';
  let rawAtt = attDef ? (isRanged ? attDef.ranged : attDef.melee + (attDef.attackBonus ?? 0))
    : getCityStrength(state, battery!);
  if (shooter?.supplyPenalty) rawAtt *= 0.75;
  if (siegeBonus) rawAtt *= 2;
  const attStr = rawAtt * (1 + attPct / 100);

  let fortifyBonusPct = 0;
  let defenderPromoPct = 0;
  if (targetKind === 'unit') {
    const defUnit = state.units[targetId]!;
    if (defUnit.fortified) {
      fortifyBonusPct = defUnit.fortifiedTurns >= 2 ? 40 : 20;
    }
    defenderPromoPct = defUnit.promotions.filter((p) => p === 'entrench').length * 15;
  }

  let defPct = terrainBonusPct;
  if (riverPenalty) defPct += 20;
  if (garrisonBonus) defPct += 20;
  if (targetOnOwn) defPct += 10;
  defPct += fortifyBonusPct + defenderPromoPct;
  const defStr = defBaseStr * (1 + defPct / 100);

  const defenderDamage = isRanged ? 0 : Math.min(attacker.hp, computeCounterDamage(attStr, defStr));
  const attackerHpAfter = attacker.hp - defenderDamage;
  const floor = targetKind === 'city' && (isRanged || !attackerHpAfter) ? 1 : 0;
  const attackerDamage = Math.min(Math.max(0, targetHp - floor), computeDamage(attStr, defStr));
  const rel = getRelation(state, attacker.owner, targetOwner);
  let block: [NonNullable<CombatForecast['blockedBy']>, string] | undefined;
  if (attDef?.civilian) block = ['civilian', 'Гражданский отряд'];
  else if (shooter?.embarked) block = ['embarked', 'Сначала высадитесь на сушу'];
  else if (rel.status !== 'war') block = ['peace', 'Для атаки нужно объявить войну'];
  else if (dist < 1 || dist > range) block = ['range', 'Вне дальности'];
  else if (lastTurn === state.turn) block = ['turn', 'Уже атаковал в этом ходу'];
  else if (shooter && shooter.moves < 0.5) block = ['moves', 'Нет очков движения'];
  else if (floor && targetHp <= 1) block = ['siege', 'Для захвата нужен выживший боец ближнего боя'];
  else if (cooldownLeftMs > 0) block = ['cooldown', 'Перезарядка'];

  // Include only encounter data visible to the actor. Neither localSeq nor the
  // countdown belongs here: an unrelated order must not cancel a pinned attack.
  const targetRevision = 'revision' in target ? target.revision :
    ((state.seatOrder.indexOf(targetOwner) * 100 + defBaseStr) * 1000 + targetHp) * 2 + Number(garrisonBonus);
  const forecastKey = [
    state.turn, attacker.id, shooter?.revision ?? lastTurn, attacker.q, attacker.r, attacker.hp,
    targetKind, targetId, targetOwner, targetRevision, tq, tr, targetHp, rel.status,
    findCivilianUnitAt(state, tq, tr)?.id, targetKind === 'city' ? findCombatUnitAt(state, tq, tr)?.id : '',
    attStr.toFixed(3), defStr.toFixed(3), flankingBonusPct, fortifyBonusPct,
    terrainBonusPct, Number(riverPenalty), Number(garrisonBonus), attackerDamage, defenderDamage,
  ].join('/');
  const tTile = state.tiles[tileKey(tq, tr)];
  const terrainLabel = targetKind === 'city' ? 'Город' : tTile ? TERRAINS[tTile.terrain].name : 'Земля';

  const result: CombatForecast = {
    attackerId: attacker.id,
    attackerKind: shooter ? 'unit' : 'city',
    attackerName: attDef?.displayName ?? battery!.name,
    forecastKey, targetRevision, targetOwner, q: tq, r: tr,
    attackerTerritory: attOnOwn,
    defenderTerritory: targetOnOwn,
    attackerUnsupplied: !!shooter?.supplyPenalty,
    defenderUnsupplied: 'type' in target && target.supplyPenalty,
    targetKind,
    targetId,
    targetName,
    attackerDamage,
    defenderDamage,
    attackerHpAfter,
    defenderHpAfter: targetHp - attackerDamage,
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
    siegeBonus,
    canAttack: !block,
    cooldownLeftMs,
    ...(block ? { blockedBy: block[0], reason: block[1] } : {}),
  };
  return result;
}

export function isZoCMove(state: MatchState, unit: UnitState, from: Coord, to: Coord): boolean {
  if (UNIT_TYPES[unit.type].civilian) return false;
  const adjacentEnemiesFrom = Object.values(state.units).filter((u) => {
    if (u.owner === unit.owner || UNIT_TYPES[u.type].civilian) return false;
    if (getRelation(state, unit.owner, u.owner).status !== 'war') return false;
    return hexDist(from, [u.q, u.r]) === 1;
  });
  return adjacentEnemiesFrom.some((e) => hexDist(to, [e.q, e.r]) === 1);
}

export function findUnitPath(state: MatchState, unit: UnitState, goal: Coord, maxSteps = 24): Coord[] {
  const startKey = tileKey(unit.q, unit.r);
  const goalKey = tileKey(goal[0], goal[1]);
  if (startKey === goalKey) return [];

  const distMap = new Map<string, number>();
  const prevMap = new Map<string, Coord>();
  const open: { coord: Coord; cost: number }[] = [{ coord: [unit.q, unit.r], cost: 0 }];
  distMap.set(startKey, 0);

  let iters = 0;
  while (open.length > 0 && iters++ < 600) {
    open.sort((a, b) => a.cost - b.cost);
    const current = open.shift()!;
    const ck = tileKey(current.coord[0], current.coord[1]);
    if (ck === goalKey) break;
    if (current.cost > (distMap.get(ck) ?? Infinity)) continue;

    for (const next of hexNeighbors(current.coord[0], current.coord[1])) {
      const step = computeStepCost(state, unit, current.coord, next);
      if (!step.legal) continue;
      const nk = tileKey(next[0], next[1]);
      const nCost = current.cost + Math.min(4, Math.max(0.5, step.cost));
      if (nCost < (distMap.get(nk) ?? Infinity)) {
        distMap.set(nk, nCost);
        prevMap.set(nk, current.coord);
        open.push({ coord: next, cost: nCost });
      }
    }
  }

  if (!prevMap.has(goalKey)) return [];
  const path: Coord[] = [];
  let cur: Coord | undefined = goal;
  while (cur && tileKey(cur[0], cur[1]) !== startKey && path.length < maxSteps) {
    path.push(cur);
    cur = prevMap.get(tileKey(cur[0], cur[1]));
  }
  return path.reverse();
}

export function retreatGarrison(state: MatchState, unit: UnitState, fromCity: CityState): boolean {
  const neighbors = hexNeighbors(fromCity.q, fromCity.r).sort((a, b) => (a[0] !== b[0] ? a[0] - b[0] : a[1] - b[1]));
  for (const [nq, nr] of neighbors) {
    const t = state.tiles[tileKey(nq, nr)];
    if (!t) continue;
    const isWater = t.terrain === 'coast' || t.terrain === 'ocean';
    if (UNIT_TYPES[unit.type].naval ? !isWater : !TERRAINS[t.terrain].passableLand) continue;
    if (!t.ownerCity || state.cities[t.ownerCity]?.owner !== unit.owner) continue;
    if (findCombatUnitAt(state, nq, nr)) continue;
    unit.q = nq;
    unit.r = nr;
    unit.revision += 1;
    return true;
  }
  return false;
}

export function expelGuests(state: MatchState, actorA: string, actorB: string): void {
  const pushSide = (guestId: string, hostId: string) => {
    const guestUnits = Object.values(state.units).filter((u) => u.owner === guestId);
    for (const u of guestUnits) {
      const tile = state.tiles[tileKey(u.q, u.r)];
      if (!tile || !tile.ownerCity) continue;
      const city = state.cities[tile.ownerCity];
      if (!city || city.owner !== hostId) continue;

      // BFS to nearest legal tile not owned by hostId
      const queue: Coord[] = [[u.q, u.r]];
      const seen = new Set<string>([tileKey(u.q, u.r)]);
      let placed = false;
      while (queue.length > 0 && !placed) {
        const [cq, cr] = queue.shift()!;
        const neigh = hexNeighbors(cq, cr).sort((a, b) => (a[0] !== b[0] ? a[0] - b[0] : a[1] - b[1]));
        for (const [nq, nr] of neigh) {
          const nk = tileKey(nq, nr);
          if (seen.has(nk)) continue;
          seen.add(nk);
          const nt = state.tiles[nk];
          if (!nt) continue;
          const isWater = nt.terrain === 'coast' || nt.terrain === 'ocean';
          const okTerrain = UNIT_TYPES[u.type].naval ? isWater : TERRAINS[nt.terrain].passableLand;
          const ownerId = nt.ownerCity ? state.cities[nt.ownerCity]?.owner : null;
          if (okTerrain && ownerId !== hostId) {
            const occupied = UNIT_TYPES[u.type].civilian ? findCivilianUnitAt(state, nq, nr) : findCombatUnitAt(state, nq, nr);
            if (!occupied) {
              u.q = nq;
              u.r = nr;
              u.revision += 1;
              placed = true;
              break;
            }
          }
          queue.push([nq, nr]);
        }
      }
    }
  };
  pushSide(actorA, actorB);
  pushSide(actorB, actorA);
}

export function clearRelationsOnWar(state: MatchState, a: string, b: string): void {
  const rk = relationKey(a, b);
  state.relations[rk] = {
    status: 'war',
    truceUntilTurn: 0,
    openBordersUntilTurn: 0,
    nonAggressionUntilTurn: 0,
  };
  for (const deal of Object.values(state.deals)) {
    if (
      (deal.fromSeat === a && deal.toSeat === b) ||
      (deal.fromSeat === b && deal.toSeat === a)
    ) {
      if (deal.state === 'pending' || deal.state === 'active') {
        deal.state = 'cancelled';
      }
    }
  }
  expelGuests(state, a, b);
}
