import {
  BUILDING_BY_ID,
  BUILDINGS,
  CITY_PROFILES,
  IMPROVEMENTS,
  LATER_POLICY_COST,
  NATURAL_WONDER_BY_ID,
  POLICY_COSTS,
  PROJECT_BY_ID,
  RESOURCES,
  TECH_BY_ID,
  TERRAINS,
  UNIT_TYPES,
  WONDER_BY_ID,
  getBuildingDisplayName,
  getBuildingStats,
  getBuyTileCost,
  getUnitDisplayName,
  orderPrice,
  pacedCost,
  researchPrice,
  type BuildingId,
  type CityProfileId,
  type ResourceId,
  type TechId,
  type UnitTypeId,
  type WonderId,
} from '@veka/content';
import type { Coord, OrderKind } from '@veka/protocol';
import { hexDist, isCoastalCity, sortCoords, tileKey } from '../map/hex.js';
import { floorCents } from '../rng.js';
import type { CityState, MatchState, SeatState, TileState } from '../types.js';

function cityCount(state: MatchState, seatId: string): number {
  return Object.values(state.cities).filter(c => c.owner === seatId).length;
}

export function getNextPolicyCost(seat: SeatState, state?: MatchState): number {
  const base = POLICY_COSTS[seat.policiesBoughtCount] ?? LATER_POLICY_COST;
  if (!state || state.rulesVersion < 3) return base;
  return pacedCost(state, base * (1 + 0.1 * Math.max(0, cityCount(state, seat.id) - 4)));
}

export function getOldestCityIds(state: MatchState, seatId: string, count = 4): Set<string> {
  const cities = Object.values(state.cities)
    .filter((c) => c.owner === seatId)
    .sort((a, b) => a.foundedOrder - b.foundedOrder)
    .slice(0, count);
  return new Set(cities.map((c) => c.id));
}

export function getTileYield(state: MatchState, tile: TileState, seat: SeatState | undefined): { food: number; production: number; gold: number } {
  const base = TERRAINS[tile.terrain];
  let food = base.food;
  let production = base.production;
  let gold = base.gold;

  if (tile.rivers.length > 0 && base.passableLand) {
    gold += 1;
  }
  if (tile.improvement) {
    const imp = IMPROVEMENTS[tile.improvement];
    food += imp.bonus.food ?? 0;
    production += imp.bonus.production ?? 0;
    gold += imp.bonus.gold ?? 0;
  }
  if (tile.naturalWonder) {
    const nw = NATURAL_WONDER_BY_ID[tile.naturalWonder];
    if (nw) {
      food += nw.food;
      production += nw.production;
      gold += nw.gold;
    }
  }
  if (seat) {
    if (seat.nation === 'japan' && tile.terrain === 'coast') {
      production += 1;
    }
    if (seat.nation === 'mali' && tile.improvement === 'mine') {
      gold += 1;
    }
    if (seat.nation === 'russia' && (tile.resource === 'iron' || tile.resource === 'horses' || tile.resource === 'oil')) {
      production += 1;
    }
    if (seat.goldenAgeTurns > 0 && gold > 0) {
      gold += 1;
    }
  }
  return { food, production, gold };
}

export function getActiveTradeRoutesForSeat(state: MatchState, seatId: string): number {
  return Object.values(state.deals).filter(
    (d) =>
      d.kind === 'trade_route' &&
      d.state === 'active' &&
      (d.fromSeat === seatId || d.toSeat === seatId),
  ).length;
}

export function getMaxTradeRoutesForSeat(seat: SeatState): number {
  if (!seat.techs.includes('trade')) return 0;
  return 2 + (seat.policies.exchange >= 2 ? 1 : 0);
}

export function getSeatResources(state: MatchState, seatId: string): {
  luxuries: Record<string, number>;
  supply: Record<string, { total: number; used: number; available: number }>;
} {
  const seat = state.seats[seatId];
  const luxuries: Record<string, number> = {};
  const supplyTotals: Record<string, number> = { iron: 0, horses: 0, oil: 0 };

  if (seat) {
    for (const city of Object.values(state.cities)) {
      if (city.owner !== seatId) continue;
      for (const [q, r] of city.ownedTiles) {
        const tile = state.tiles[tileKey(q, r)];
        if (!tile?.resource || tile.ownerCity !== city.id) continue;
        const resDef = RESOURCES[tile.resource];
        if (resDef.revealedBy && !seat.techs.includes(resDef.revealedBy)) continue;
        const isCenter = city.q === tile.q && city.r === tile.r;
        if (!isCenter && !tile.improvement) continue;
        if (resDef.kind === 'luxury') {
          luxuries[tile.resource] = (luxuries[tile.resource] ?? 0) + resDef.supply;
        } else {
          supplyTotals[tile.resource] = (supplyTotals[tile.resource] ?? 0) + resDef.supply;
        }
      }
    }
  }

  // Apply active resource deals
  for (const deal of Object.values(state.deals)) {
    if (deal.kind !== 'exchange' || deal.state !== 'active') continue;
    if (deal.fromSeat === seatId) {
      if (deal.giveResource) applyResourceDelta(luxuries, supplyTotals, deal.giveResource as ResourceId, -1);
      if (deal.wantResource) applyResourceDelta(luxuries, supplyTotals, deal.wantResource as ResourceId, 1);
    } else if (deal.toSeat === seatId) {
      if (deal.wantResource) applyResourceDelta(luxuries, supplyTotals, deal.wantResource as ResourceId, -1);
      if (deal.giveResource) applyResourceDelta(luxuries, supplyTotals, deal.giveResource as ResourceId, 1);
    }
  }

  const used: Record<string, number> = { iron: 0, horses: 0, oil: 0 };
  for (const unit of Object.values(state.units)) {
    if (unit.owner !== seatId) continue;
    const req = UNIT_TYPES[unit.type].resource;
    if (req) used[req] = (used[req] ?? 0) + 1;
  }

  const supply: Record<string, { total: number; used: number; available: number }> = {};
  for (const r of ['iron', 'horses', 'oil']) {
    const total = Math.max(0, supplyTotals[r] ?? 0);
    const u = used[r] ?? 0;
    supply[r] = { total, used: u, available: total - u };
  }
  return { luxuries, supply };
}

function applyResourceDelta(lux: Record<string, number>, strat: Record<string, number>, res: ResourceId, delta: number): void {
  const def = RESOURCES[res];
  if (!def) return;
  if (def.kind === 'luxury') {
    lux[res] = (lux[res] ?? 0) + delta;
  } else {
    strat[res] = (strat[res] ?? 0) + delta;
  }
}

export function updateSupplyPenalties(state: MatchState): void {
  for (const seatId of state.seatOrder) {
    const { supply } = getSeatResources(state, seatId);
    for (const res of ['iron', 'horses', 'oil'] as const) {
      const total = supply[res]?.total ?? 0;
      const units = Object.values(state.units)
        .filter((u) => u.owner === seatId && UNIT_TYPES[u.type].resource === res)
        .sort((a, b) => a.createdOrder - b.createdOrder);
      units.forEach((u, idx) => {
        u.supplyPenalty = idx >= total;
      });
    }
  }
}

export function computeHappiness(state: MatchState, seatId: string): {
  total: number;
  base: number;
  luxuries: number;
  buildings: number;
  traits: number;
  populationPenalty: number;
  occupationPenalty: number;
} {
  const seat = state.seats[seatId];
  if (!seat) {
    return { total: 8, base: 8, luxuries: 0, buildings: 0, traits: 0, populationPenalty: 0, occupationPenalty: 0 };
  }
  const { luxuries } = getSeatResources(state, seatId);
  const uniqueLux = Object.values(luxuries).filter((v) => v > 0).length;
  const luxBonus = uniqueLux * 4;

  let buildings = 0;
  let totalPop = 0;
  let occupationPenalty = 0;
  for (const city of Object.values(state.cities)) {
    if (city.owner !== seatId) continue;
    totalPop += city.population;
    if (city.capturedCooldown > 0) occupationPenalty += 2;
    for (const bId of city.buildings) {
      buildings += getBuildingStats(bId, seat.nation).happiness ?? 0;
    }
  }

  let traits = 0;
  if (seat.nation === 'persia') traits += 2;
  if (seat.policies.citizenship >= 1) traits += 2;
  if (seat.discoveredNaturalWonders) {
    for (const wid of seat.discoveredNaturalWonders) {
      traits += NATURAL_WONDER_BY_ID[wid as keyof typeof NATURAL_WONDER_BY_ID]?.happiness ?? 0;
    }
  }

  const populationPenalty = Math.ceil(totalPop / 2);
  const total = 8 + luxBonus + buildings + traits - populationPenalty - occupationPenalty;
  return { total, base: 8, luxuries: luxBonus, buildings, traits, populationPenalty, occupationPenalty };
}

export function assignWorkersForCity(state: MatchState, city: CityState): void {
  const seat = state.seats[city.owner];
  if (!seat) return;
  const keyCenter = tileKey(city.q, city.r);

  // Clean up old worked tiles for this city
  for (const [q, r] of city.workedTiles) {
    const t = state.tiles[tileKey(q, r)];
    if (t && t.workedByCity === city.id) t.workedByCity = null;
  }

  // Keep locked tiles that are still owned & not center
  const validLocked: Coord[] = [];
  for (const [q, r] of city.lockedTiles) {
    const t = state.tiles[tileKey(q, r)];
    if (t && t.ownerCity === city.id && tileKey(q, r) !== keyCenter) {
      validLocked.push([q, r]);
    }
  }
  city.lockedTiles = validLocked.slice(0, city.population);

  const chosen: Coord[] = [];
  const chosenSet = new Set<string>();
  for (const [q, r] of city.lockedTiles) {
    chosen.push([q, r]);
    chosenSet.add(tileKey(q, r));
    const t = state.tiles[tileKey(q, r)];
    if (t) t.workedByCity = city.id;
  }

  const remaining = city.population - chosen.length;
  if (remaining > 0) {
    const available = city.ownedTiles
      .filter(([q, r]) => {
        const k = tileKey(q, r);
        if (k === keyCenter || chosenSet.has(k)) return false;
        const t = state.tiles[k];
        return Boolean(t && t.terrain !== 'mountain' && t.terrain !== 'ocean');
      })
      .map(([q, r]) => state.tiles[tileKey(q, r)]!)
      .filter((t) => t.workedByCity === null || t.workedByCity === city.id);

    const scoreTile = (t: TileState): number => {
      const y = getTileYield(state, t, seat);
      switch (city.profile) {
        case 'growth':
        case 'science':
          return y.food * 4 + y.production * 1.5 + y.gold;
        case 'production':
        case 'defense':
          return y.production * 4 + y.food * 1.5 + y.gold;
        case 'trade':
          return y.gold * 4 + y.food * 1.5 + y.production;
        case 'balance':
        default:
          return y.food * 2.2 + y.production * 2.2 + y.gold * 1.8;
      }
    };

    available.sort((a, b) => {
      const sa = scoreTile(a);
      const sb = scoreTile(b);
      if (Math.abs(sb - sa) > 1e-6) return sb - sa;
      if (a.q !== b.q) return a.q - b.q;
      return a.r - b.r;
    });

    // Keep manual assignments. When the preferred tiles would starve a city,
    // trade the least valuable workable field for food, only as much as needed.
    if (state.rulesVersion >= 3 && available.length > remaining) {
      const food = (t: TileState) => getTileYield(state, t, seat).food;
      const fixed = chosen.reduce((sum, xy) => sum + food(state.tiles[tileKey(...xy)]!), 3)
        + city.buildings.reduce((sum, id) => sum + (getBuildingStats(id, seat.nation).food ?? 0), 0)
        + (seat.wondersBuilt.includes('gardens') && getOldestCityIds(state, seat.id).has(city.id) ? 2 : 0);
      let missing = city.population * 2 - fixed - available.slice(0, remaining).reduce((sum, t) => sum + food(t), 0);
      while (missing > 0) {
        let best: { i: number; j: number; gain: number; cost: number } | null = null;
        for (let i = remaining - 1; i >= 0; i--) {
          for (let j = remaining; j < available.length; j++) {
            const gain = food(available[j]!) - food(available[i]!);
            if (gain <= 0) continue;
            const cost = (scoreTile(available[i]!) - scoreTile(available[j]!)) / Math.min(missing, gain);
            if (!best || cost < best.cost) best = { i, j, gain, cost };
          }
        }
        if (!best) break;
        const {i, j, gain} = best;
        [available[i], available[j]] = [available[j]!, available[i]!];
        missing -= gain;
      }
    }

    for (let i = 0; i < remaining && i < available.length; i++) {
      const t = available[i]!;
      t.workedByCity = city.id;
      chosen.push([t.q, t.r]);
    }
  }

  city.workedTiles = chosen;
}

export function getFoodNeededForGrowth(population: number, state?: MatchState): number {
  const base = 15 + 4 * population;
  return state ? pacedCost(state, base) : base;
}

export function computeCityYields(state: MatchState, city: CityState): {
  food: number;
  netFood: number;
  production: number;
  gold: number;
  science: number;
  culture: number;
} {
  const seat = state.seats[city.owner];
  if (!seat) {
    return { food: 3, netFood: 1, production: 2, gold: 2, science: 1, culture: 1 };
  }

  // City center base yields
  let food = 3;
  let production = 2;
  let gold = 2;
  let science = 1 + city.population;
  let culture = 1;

  // Worked tiles
  let workedCount = 0;
  for (const [q, r] of city.workedTiles) {
    const t = state.tiles[tileKey(q, r)];
    if (!t) continue;
    const y = getTileYield(state, t, seat);
    food += y.food;
    production += y.production;
    gold += y.gold;
    if (t.naturalWonder) {
      const nw = NATURAL_WONDER_BY_ID[t.naturalWonder];
      if (nw) {
        science += nw.science;
        culture += nw.culture;
      }
    }
    workedCount++;
  }
  // Unemployed citizens produce 1 production each
  if (city.population > workedCount) {
    production += city.population - workedCount;
  }

  // Buildings
  for (const bId of city.buildings) {
    const b = getBuildingStats(bId, seat.nation);
    food += b.food ?? 0;
    production += b.production ?? 0;
    gold += b.gold ?? 0;
    science += b.science ?? 0;
    culture += b.culture ?? 0;
    if (b.sciencePerPop) science += b.sciencePerPop * city.population;
    if (bId === 'library' && seat.policies.enlightenment >= 2) science += 1;
    if (seat.nation === 'korea' && (bId === 'library' || bId === 'university')) science += 1;
    if (bId === 'monument' && seat.policies.art >= 1) culture += 1;
    if (bId === 'museum' && seat.policies.art >= 3) culture += 2;
    if (bId === 'market' && seat.policies.exchange >= 1) gold += 1;
  }

  if (seat.nation === 'france') culture += 1;

  const oldest = getOldestCityIds(state, seat.id, 4);
  if (city.wonders.includes('opera')) culture += 8;
  if (seat.wondersBuilt.includes('gardens') && oldest.has(city.id)) food += 2;
  if (city.isCapital) {
    // Classic Palace base gold income so Turn 1 empires never stall at +0 gold/turn
    gold += 1;
    if (seat.controller === 'bot' && state.modifiers?.botDifficulty === 'hard') {
      science += 1;
    } else if (seat.controller === 'bot' && state.modifiers?.botDifficulty === 'deity') {
      science += 2;
      production += 1;
    }
    if (seat.wondersBuilt.includes('lighthouse')) gold += 3;
    if (seat.policies.enlightenment >= 1) science += 2;
    if (seat.nation === 'babylon') science += 2;
    const routes = getActiveTradeRoutesForSeat(state, seat.id);
    if (seat.nation === 'greece') culture += Math.min(3, routes);
    if (seat.nation === 'china') science = floorCents(science * 1.1);
  }

  // Active trade routes gold (+3 per route, Arabia +2 bonus)
  for (const deal of Object.values(state.deals)) {
    if (deal.kind === 'trade_route' && deal.state === 'active') {
      if (deal.fromCity === city.id || deal.toCity === city.id) {
        gold += 3 + (seat.policies.exchange >= 3 ? 2 : 0) + (seat.nation === 'arabia' ? 2 : 0);
      }
    }
  }

  // Food consumption & happiness
  let netFood = food - city.population * 2;
  const happy = computeHappiness(state, seat.id).total;
  if (netFood > 0) {
    let pct = 0;
    if (happy >= 5) pct += 10;
    if (seat.course === 'tradition' && oldest.has(city.id)) pct += 25;
    netFood = floorCents(netFood * (1 + pct / 100));
    if (happy < -5) netFood = floorCents(netFood * 0.5);
    else if (happy < 0) netFood = floorCents(netFood * 0.75);
  }

  if (seat.goldenAgeTurns > 0) {
    production = floorCents(production * 1.2);
    culture = floorCents(culture * 1.2);
  }

  return {
    food: floorCents(food),
    netFood: floorCents(netFood),
    production: floorCents(production),
    gold: floorCents(gold),
    science: floorCents(science),
    culture: floorCents(culture),
  };
}

export function computeSeatTotals(state: MatchState, seatId: string): {
  goldPerTurn: number;
  sciencePerTurn: number;
  culturePerTurn: number;
  upkeep: number;
  happiness: ReturnType<typeof computeHappiness>;
} {
  const seat = state.seats[seatId];
  if (!seat) {
    return {
      goldPerTurn: 0,
      sciencePerTurn: 0,
      culturePerTurn: 0,
      upkeep: 0,
      happiness: computeHappiness(state, seatId),
    };
  }
  let gold = 0;
  let science = 0;
  let culture = 0;
  for (const city of Object.values(state.cities)) {
    if (city.owner !== seatId) continue;
    const y = computeCityYields(state, city);
    gold += y.gold;
    science += y.science;
    culture += y.culture;
  }

  // Science % modifiers (additive)
  let sciPct = 0;
  if (seat.policies.enlightenment >= 3) sciPct += 15;
  if (seat.wondersBuilt.includes('academy')) sciPct += 15;
  science = floorCents(science * (1 + sciPct / 100));

  // Unit upkeep
  const combatUnits = Object.values(state.units)
    .filter((u) => u.owner === seatId && !UNIT_TYPES[u.type].civilian)
    .sort((a, b) => a.createdOrder - b.createdOrder);
  const freeCount = seat.policies.warfare >= 2 ? 3 : 0;
  let upkeep = 0;
  combatUnits.forEach((u, idx) => {
    if (idx < freeCount) return;
    upkeep += UNIT_TYPES[u.type].upkeep;
  });

  return {
    goldPerTurn: floorCents(gold - upkeep),
    sciencePerTurn: floorCents(science),
    culturePerTurn: floorCents(culture),
    upkeep,
    happiness: computeHappiness(state, seatId),
  };
}

export function getTechEffectiveCost(state: MatchState, seatId: string, techId: TechId): number {
  const tech = TECH_BY_ID[techId];
  const base = researchPrice(state, tech.era, tech.cost, cityCount(state, seatId), techId);
  const others = state.seatOrder.filter((id) => id !== seatId && state.seats[id]?.alive);
  if (others.length === 0) return base;
  const needed = Math.ceil(others.length / 2);
  const holders = others.filter((id) => (state.techsAtTurnStart[id] ?? []).includes(techId)).length;
  if (holders >= needed) return Math.ceil(base * 0.75);
  return base;
}

export function getOrderCostAndName(seat: SeatState, kind: OrderKind, refId: string, state?: MatchState): { cost: number; name: string } | null {
  if (kind === 'building') {
    const def = BUILDING_BY_ID[refId as BuildingId];
    if (!def) return null;
    return { cost: state ? orderPrice(state, kind, def.cost, def.id) : def.cost, name: getBuildingDisplayName(def.id, seat.nation) };
  }
  if (kind === 'unit') {
    const def = UNIT_TYPES[refId as UnitTypeId];
    if (!def) return null;
    return { cost: state ? orderPrice(state, kind, def.cost, def.id) : def.cost, name: getUnitDisplayName(def.id, seat.nation) };
  }
  if (kind === 'wonder') {
    const def = WONDER_BY_ID[refId as WonderId];
    if (!def) return null;
    return { cost: state ? orderPrice(state, kind, def.cost, def.id) : def.cost, name: def.name };
  }
  if (kind === 'project') {
    const def = PROJECT_BY_ID[refId as keyof typeof PROJECT_BY_ID];
    if (!def) return null;
    return { cost: state ? orderPrice(state, kind, def.cost, def.id) : def.cost, name: def.name };
  }
  return null;
}

export function getOrderEffectiveProduction(state: MatchState, city: CityState, kind: OrderKind, refId: string, baseProd: number): number {
  const seat = state.seats[city.owner];
  if (!seat) return baseProd;
  const oldest = getOldestCityIds(state, seat.id, 4);
  let pct = 0;

  if (kind === 'building') {
    if (seat.course === 'tradition' && oldest.has(city.id)) pct += 25;
    if (seat.policies.citizenship >= 3) pct += 15;
    return floorCents(baseProd * (1 + pct / 100));
  }
  if (kind === 'wonder') {
    if (seat.nation === 'egypt') pct += 20;
    if (seat.policies.art >= 2) pct += 15;
    return floorCents(baseProd * (1 + pct / 100));
  }
  if (kind === 'unit') {
    if (refId === 'settler') {
      if (seat.course === 'expansion') pct += 35;
      const happy = computeHappiness(state, seat.id).total;
      let prod = floorCents(baseProd * (1 + pct / 100));
      if (happy < -5) prod = floorCents(prod * 0.5);
      else if (happy < 0) prod = floorCents(prod * 0.75);
      return prod;
    }
    const uDef = UNIT_TYPES[refId as UnitTypeId];
    if (uDef && !uDef.civilian && seat.nation === 'germany') {
      return floorCents(baseProd * 1.15);
    }
  }
  return baseProd;
}

export function pickAutoBuilding(state: MatchState, city: CityState): BuildingId | null {
  const seat = state.seats[city.owner];
  if (!seat) return null;
  const coastal = isCoastalCity(state, city.q, city.r);
  const canBuild = (bId: BuildingId): boolean => {
    const def = BUILDING_BY_ID[bId];
    if (city.buildings.includes(bId)) return false;
    if (def.tech && !seat.techs.includes(def.tech)) return false;
    if (def.requiresBuilding && !city.buildings.includes(def.requiresBuilding)) return false;
    if (def.coastalOnly && !coastal) return false;
    return true;
  };

  const profDef = CITY_PROFILES.find((p) => p.id === (city.profile as CityProfileId));
  if (profDef && canBuild(profDef.preferredBuilding)) return profDef.preferredBuilding;
  if (city.profile === 'balance' && canBuild('monument')) return 'monument';

  const candidates = BUILDINGS.filter((b) => canBuild(b.id)).sort((a, b) => a.cost - b.cost);
  return candidates[0]?.id ?? null;
}

export function claimTileForCity(state: MatchState, city: CityState, q: number, r: number): void {
  const t = state.tiles[tileKey(q, r)];
  if (!t || t.ownerCity) return;
  t.ownerCity = city.id;
  if (!city.ownedTiles.some(([oq, or]) => oq === q && or === r)) {
    city.ownedTiles.push([q, r]);
  }
}

export function pickNextBorderTile(state: MatchState, city: CityState): Coord | null {
  const seat = state.seats[city.owner];
  if (!seat) return null;
  const candidates: TileState[] = [];
  for (const tile of Object.values(state.tiles)) {
    if (tile.ownerCity) continue;
    const d = hexDist([city.q, city.r], [tile.q, tile.r]);
    if (d !== 2) continue;
    if (tile.terrain === 'ocean') continue;
    const adjOwned = city.ownedTiles.some(([oq, or]) => hexDist([oq, or], [tile.q, tile.r]) === 1);
    if (!adjOwned) continue;
    candidates.push(tile);
  }
  if (candidates.length === 0) return null;
  candidates.sort((a, b) => {
    const ya = getTileYield(state, a, seat);
    const yb = getTileYield(state, b, seat);
    const sa = (a.resource ? 10 : 0) + ya.food + ya.production + ya.gold;
    const sb = (b.resource ? 10 : 0) + yb.food + yb.production + yb.gold;
    if (sb !== sa) return sb - sa;
    return a.q !== b.q ? a.q - b.q : a.r - b.r;
  });
  return [candidates[0]!.q, candidates[0]!.r];
}

export function buyTileCost(nation?: string): number {
  return getBuyTileCost(nation ?? 'rome');
}

export function getSortedOwnCoords(coords: Coord[]): Coord[] {
  return sortCoords(coords);
}
