import {
  ATTACK_COOLDOWN_MS,
  BORDER_CULTURE_STEP,
  PROMOTION_XP_THRESHOLDS,
  RESOURCES,
  UNIT_TYPES,
  getUnitStats,
} from '@veka/content';
import type {
  CityDetailView,
  FeedEntryView,
  PlayerView,
  SeatSummaryView,
  TileView,
  UnitView,
} from '@veka/protocol';
import { findCombatUnitAt, getCityStrength, getUnitMaxMoves } from '../combat/combat.js';
import {
  computeCityYields,
  computeSeatTotals,
  getActiveTradeRoutesForSeat,
  getFoodNeededForGrowth,
  getMaxTradeRoutesForSeat,
  getNextPolicyCost,
  getOrderCostAndName,
  getOrderEffectiveProduction,
  getSeatResources,
  pickAutoBuilding,
} from '../economy/economy.js';
import { tileKey } from '../map/hex.js';
import type { FeedRecord, MatchState } from '../types.js';
import { computeScoreBreakdown, countFinishedBranches } from '../victory/victory.js';
import { computeVisibleSet, getRelation } from './visibility.js';

export function filterFeedForSeat(
  items: FeedRecord[],
  seatId: string,
  visibleSet: Set<string>,
  observing: boolean,
): FeedEntryView[] {
  const out: FeedEntryView[] = [];
  for (const ev of items) {
    if (!observing) {
      if (ev.audience && !ev.audience.includes(seatId)) continue;
      if (ev.coord && !visibleSet.has(tileKey(ev.coord[0], ev.coord[1])) && !(ev.audience && ev.audience.includes(seatId))) {
        continue;
      }
    }
    const clean: FeedEntryView = {
      id: ev.id,
      turn: ev.turn,
      kind: ev.kind,
      text: ev.text,
    };
    if (ev.coord && (observing || visibleSet.has(tileKey(ev.coord[0], ev.coord[1])) || (ev.audience && ev.audience.includes(seatId)))) {
      clean.coord = [ev.coord[0], ev.coord[1]];
    }
    out.push(clean);
  }
  return out;
}

export function filterEventsForSeat(state: MatchState, seatId: string, events: FeedRecord[]): FeedEntryView[] {
  const seat = state.seats[seatId];
  if (!seat) return [];
  const observing = seat.observing || state.phase === 'ended';
  const visibleSet = computeVisibleSet(state, seatId);
  return filterFeedForSeat(events, seatId, visibleSet, observing);
}

export function projectView(state: MatchState, seatId: string, nowMs = state.deadlineMs - 60000): PlayerView {
  const seat = state.seats[seatId];
  if (!seat) {
    throw new Error(`Unknown seatId: ${seatId}`);
  }

  const visibleSet = computeVisibleSet(state, seatId);
  const exploredSet = new Set(seat.explored);
  const observing = seat.observing || state.phase === 'ended';

  const citiesByCoord = new Map<string, MatchState['cities'][string]>();
  for (const c of Object.values(state.cities)) {
    citiesByCoord.set(tileKey(c.q, c.r), c);
  }

  const tiles: TileView[] = [];
  for (const tile of Object.values(state.tiles)) {
    const key = tileKey(tile.q, tile.r);
    const isVis = observing || visibleSet.has(key);
    const isExp = isVis || exploredSet.has(key);

    if (!isExp) {
      tiles.push({ q: tile.q, r: tile.r, state: 'hidden' });
      continue;
    }

    const ownerCity = tile.ownerCity ? state.cities[tile.ownerCity] : undefined;
    const ownerSeat = ownerCity ? ownerCity.owner : null;
    const resDef = tile.resource ? RESOURCES[tile.resource] : undefined;
    const showResource =
      tile.resource && (!resDef?.revealedBy || seat.techs.includes(resDef.revealedBy));

    let citySnap: TileView['city'] = null;
    const liveCity = citiesByCoord.get(key);
    if (isVis && liveCity) {
      let turnsToGrow: number | undefined;
      let buildingName: string | null = null;
      let buildingTurnsLeft: number | null = null;
      if (liveCity.owner === seatId) {
        const cy = computeCityYields(state, liveCity);
        const need = getFoodNeededForGrowth(liveCity.population);
        if (cy.netFood > 0) turnsToGrow = Math.max(1, Math.ceil((need - liveCity.foodStored) / cy.netFood));
        const activeOrder = liveCity.queue[0];
        if (activeOrder) {
          const meta = getOrderCostAndName(seat, activeOrder.kind, activeOrder.refId);
          if (meta) {
            const inv = liveCity.productionByOrder[`${activeOrder.kind}:${activeOrder.refId}`] ?? 0;
            const eff = Math.max(0.5, getOrderEffectiveProduction(state, liveCity, activeOrder.kind, activeOrder.refId, cy.production));
            buildingName = meta.name;
            buildingTurnsLeft = Math.max(1, Math.ceil((meta.cost - inv) / eff));
          }
        } else {
          const autoB = pickAutoBuilding(state, liveCity);
          if (autoB) {
            const meta = getOrderCostAndName(seat, 'building', autoB);
            if (meta) {
              const eff = Math.max(0.5, getOrderEffectiveProduction(state, liveCity, 'building', autoB, cy.production));
              buildingName = meta.name;
              buildingTurnsLeft = Math.max(1, Math.ceil(meta.cost / eff));
            }
          }
        }
      }
      citySnap = {
        id: liveCity.id,
        name: liveCity.name,
        owner: liveCity.owner,
        population: liveCity.population,
        hp: liveCity.hp,
        maxHp: liveCity.maxHp,
        isCapital: liveCity.isCapital,
        originalCapitalOf: liveCity.originalCapitalOf,
        hasWalls: liveCity.buildings.includes('walls'),
        hasSpaceport: liveCity.projectsCompleted.includes('spaceport'),
        hasWorldFair: liveCity.projectsCompleted.includes('world_fair'),
        wonders: liveCity.wonders.slice(),
        seenTurn: state.turn,
        canShoot:
          liveCity.owner === seatId &&
          liveCity.lastShotTurn !== state.turn &&
          (liveCity.lastShotAt === 0 || nowMs >= liveCity.lastShotAt + ATTACK_COOLDOWN_MS),
        strength: getCityStrength(state, liveCity),
        ...(turnsToGrow !== undefined ? { turnsToGrow } : {}),
        ...(buildingName !== null ? { buildingName, buildingTurnsLeft } : {}),
      };
    } else if (!isVis && seat.rememberedCities[key]) {
      const rem = seat.rememberedCities[key]!;
      citySnap = { ...rem, wonders: rem.wonders.slice() };
    }

    tiles.push({
      q: tile.q,
      r: tile.r,
      state: isVis ? 'visible' : 'explored',
      terrain: tile.terrain,
      rivers: tile.rivers.slice(),
      resource: showResource ? tile.resource : null,
      improvement: tile.improvement,
      road: tile.road,
      ...(isVis && tile.ruins ? { ruins: true } : {}),
      ...(tile.naturalWonder ? { naturalWonder: tile.naturalWonder } : {}),
      ownerSeat,
      ownerCity: ownerCity && (isVis || ownerCity.owner === seatId || seat.rememberedCities[tileKey(ownerCity.q, ownerCity.r)]) ? ownerCity.id : null,
      workedByCity: ownerSeat === seatId ? tile.workedByCity : null,
      lockedByCity: ownerSeat === seatId ? tile.lockedByCity : null,
      city: citySnap,
    });
  }

  // Units: own + visible enemies only! Never leak enemy mobile units in fog.
  const units: UnitView[] = [];
  for (const u of Object.values(state.units)) {
    const key = tileKey(u.q, u.r);
    if (u.owner !== seatId && !observing && !visibleSet.has(key)) continue;
    const ownerSeat = state.seats[u.owner];
    if (!ownerSeat) continue;
    const stats = getUnitStats(u.type, ownerSeat.nation);
    const cooldownLeftMs =
      u.lastAttackAt > 0 ? Math.max(0, u.lastAttackAt + ATTACK_COOLDOWN_MS - nowMs) : 0;
    const promoLevel = u.promotions.length + u.promotionsReady;
    const nextPromoXp = PROMOTION_XP_THRESHOLDS[promoLevel] ?? PROMOTION_XP_THRESHOLDS[PROMOTION_XP_THRESHOLDS.length - 1]!;
    units.push({
      id: u.id,
      owner: u.owner,
      type: u.type,
      displayName: stats.displayName,
      q: u.q,
      r: u.r,
      hp: u.hp,
      moves: u.moves,
      maxMoves: getUnitMaxMoves(state, u),
      revision: u.revision,
      civilian: stats.civilian,
      naval: stats.naval,
      siege: stats.siege,
      range: stats.range,
      melee: stats.melee,
      ranged: stats.ranged,
      skipped: u.skipped,
      fortified: u.fortified,
      fortifiedTurns: u.fortifiedTurns,
      autoExplore: u.autoExplore,
      xp: u.xp,
      nextPromoXp,
      promotionsReady: u.owner === seatId ? u.promotionsReady : 0,
      promotions: u.promotions.slice(),
      embarked: u.embarked,
      lastAttackAt: u.lastAttackAt,
      lastAttackTurn: u.lastAttackTurn,
      cooldownLeftMs,
      supplyPenalty: u.supplyPenalty,
    });
  }

  // Detailed cities: own only
  const cities: CityDetailView[] = [];
  for (const c of Object.values(state.cities)) {
    if (c.owner !== seatId) continue;
    const y = computeCityYields(state, c);
    const queue = c.queue.map((item) => {
      const meta = getOrderCostAndName(seat, item.kind, item.refId) ?? { cost: 10, name: item.refId };
      const invested = c.productionByOrder[`${item.kind}:${item.refId}`] ?? 0;
      const eff = Math.max(0.5, getOrderEffectiveProduction(state, c, item.kind, item.refId, y.production));
      const turnsLeft = Math.max(1, Math.ceil((meta.cost - invested) / eff));
      return {
        kind: item.kind,
        refId: item.refId,
        name: meta.name,
        cost: meta.cost,
        invested,
        turnsLeft,
      };
    });

    const autoB = c.queue.length === 0 ? pickAutoBuilding(state, c) : null;
    const autoMeta = autoB ? getOrderCostAndName(seat, 'building', autoB) : null;
    const autoBuilding = autoB && autoMeta
      ? {
          kind: 'building' as const,
          refId: autoB,
          name: autoMeta.name,
          cost: autoMeta.cost,
          turnsLeft: Math.max(
            1,
            Math.ceil(autoMeta.cost / Math.max(0.5, getOrderEffectiveProduction(state, c, 'building', autoB, y.production))),
          ),
        }
      : null;

    cities.push({
      id: c.id,
      name: c.name,
      owner: c.owner,
      q: c.q,
      r: c.r,
      foundedTurn: c.foundedTurn,
      isCapital: c.isCapital,
      originalCapitalOf: c.originalCapitalOf,
      population: c.population,
      hp: c.hp,
      maxHp: c.maxHp,
      foodStored: c.foodStored,
      foodNeeded: getFoodNeededForGrowth(c.population),
      cultureStored: c.cultureStored,
      cultureNeeded: BORDER_CULTURE_STEP,
      netFood: y.netFood,
      netProduction: y.production,
      netGold: y.gold,
      netScience: y.science,
      netCulture: y.culture,
      profile: c.profile,
      buildings: c.buildings.slice(),
      wonders: c.wonders.slice(),
      projectsCompleted: c.projectsCompleted.slice(),
      queue,
      autoBuilding,
      invested: Object.fromEntries(Object.entries(c.productionByOrder).filter(([key, value]) => value > 0 && !key.startsWith('bonus:'))),
      workedTiles: c.workedTiles.slice(),
      lockedTiles: c.lockedTiles.slice(),
      ownedTiles: c.ownedTiles.slice(),
      canShoot: c.lastShotTurn !== state.turn && (c.lastShotAt === 0 || nowMs >= c.lastShotAt + ATTACK_COOLDOWN_MS),
      strength: getCityStrength(state, c),
      hasGarrison: findCombatUnitAt(state, c.q, c.r)?.owner === seatId,
      capturedCooldown: c.capturedCooldown,
    });
  }

  const totals = computeSeatTotals(state, seatId);
  const { luxuries, supply } = getSeatResources(state, seatId);
  const seats: SeatSummaryView[] = state.seatOrder.map((oid) => {
    const other = state.seats[oid]!;
    const met = oid === seatId || observing || seat.metSeats.includes(oid);
    const rel = getRelation(state, seatId, oid);
    const sb = computeScoreBreakdown(state, oid);
    const otherCities = Object.values(state.cities).filter((c) => c.owner === oid);
    return {
      id: oid,
      displayName: other.displayName,
      nation: other.nation,
      controller: other.controller,
      originallyBot: other.originallyBot,
      connected: other.connected,
      ready: other.ready,
      alive: other.alive,
      met,
      relation: oid === seatId ? 'self' : rel.status,
      truceTurns: Math.max(0, rel.truceUntilTurn - state.turn + 1),
      openBordersTurns: Math.max(0, rel.openBordersUntilTurn - state.turn + 1),
      nonAggressionTurns: Math.max(0, rel.nonAggressionUntilTurn - state.turn + 1),
      warTurns: rel.status === 'war' ? state.turn - (rel.warSinceTurn ?? 0) : 0,
      cityCount: otherCities.length,
      capitalsHeld: otherCities.filter((c) => c.originalCapitalOf !== null).length,
      score: sb.total,
      techCount: other.techs.length,
      wonderCount: other.wondersBuilt.length,
      branchesDone: countFinishedBranches(state, oid),
      spaceportBuilt: Boolean(other.spaceportCityId),
      modulesDone: other.modulesDone.length,
      worldFairBuilt: Boolean(other.worldFairCityId),
    };
  });

  // Deals: only own deals
  const deals = Object.values(state.deals).filter(
    (d) => d.fromSeat === seatId || d.toSeat === seatId || observing,
  );

  // Chat: global + own private
  const chat = state.chat.filter(
    (m) => m.channel === 'global' || m.fromSeat === seatId || m.toSeat === seatId,
  );

  const canTakeBot =
    !seat.alive &&
    !seat.observing &&
    !seat.takenBotOnce &&
    state.seatOrder.some((oid) => {
      const s = state.seats[oid]!;
      return s.alive && s.originallyBot && s.controller === 'bot';
    });

  const timeRemainingMs =
    state.phase === 'paused'
      ? state.pausedRemainingMs ?? 0
      : Math.max(0, state.deadlineMs - nowMs);

  const view: PlayerView = {
    matchId: state.id,
    rulesVersion: state.rulesVersion,
    seq: seat.localSeq,
    serverTimeMs: nowMs,
    turn: state.turn,
    maxTurns: state.maxTurns,
    phase: state.phase,
    deadlineMs: state.deadlineMs,
    timeRemainingMs,
    paused: state.phase === 'paused',
    extendsUsed: state.extendsUsed,
    firstHalfSec: state.firstHalfSec,
    secondHalfSec: state.secondHalfSec,
    hostSeatId: state.hostSeatId,
    mySeatId: seatId,
    observing: seat.observing,
    canTakeBot,
    mapWidth: state.width,
    mapHeight: state.height,
    seed: state.seed,
    self: {
      nation: seat.nation,
      gold: seat.gold,
      goldPerTurn: totals.goldPerTurn,
      scienceStored: seat.scienceStored,
      sciencePerTurn: totals.sciencePerTurn,
      cultureStored: seat.cultureStored,
      culturePerTurn: totals.culturePerTurn,
      happiness: totals.happiness.total,
      happinessBreakdown: {
        base: totals.happiness.base,
        luxuries: totals.happiness.luxuries,
        buildings: totals.happiness.buildings,
        traits: totals.happiness.traits,
        populationPenalty: totals.happiness.populationPenalty,
        occupationPenalty: totals.happiness.occupationPenalty,
      },
      currentTech: seat.currentTech,
      techProgress: { ...seat.techProgress },
      techs: seat.techs.slice(),
      era: seat.era,
      course: seat.course,
      policies: { ...seat.policies },
      nextPolicyCost: getNextPolicyCost(seat),
      supply,
      luxuries,
      tradeRoutesUsed: getActiveTradeRoutesForSeat(state, seatId),
      tradeRoutesMax: getMaxTradeRoutesForSeat(seat),
      wondersBuilt: seat.wondersBuilt.slice(),
      spaceportCityId: seat.spaceportCityId,
      modulesDone: seat.modulesDone.slice(),
      worldFairCityId: seat.worldFairCityId,
      greatPeople: seat.greatPeople.slice(),
      kills: seat.kills,
      ready: seat.ready,
      alive: seat.alive,
      takenBotOnce: seat.takenBotOnce,
      freeUnitsCount: units.filter((u) => u.owner === seatId && !u.skipped && !u.fortified && !u.autoExplore && u.moves > 0).length,
      promotionsReadyCount: units.filter((u) => u.owner === seatId && u.promotionsReady > 0).length,
      goldenAgeTurns: seat.goldenAgeTurns,
      goldenAgePoints: seat.goldenAgePoints,
      goldenAgeNeeded: seat.goldenAgeNeeded,
      discoveredWonders: (seat.discoveredNaturalWonders ?? []).slice(),
    },
    seats,
    tiles,
    units,
    cities,
    deals,
    victoryClaims: state.victoryClaims.slice(),
    wondersTaken: { ...state.wondersTaken },
    greatPeopleTaken: { ...state.greatPeopleTaken },
    feed: filterFeedForSeat(state.feed, seatId, visibleSet, observing).slice(-60),
    chat: chat.slice(-50),
  };

  if (state.result) {
    view.result = state.result;
  }

  return view;
}
