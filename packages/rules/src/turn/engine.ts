import {
  BORDER_CULTURE_STEP,
  BUILDING_BY_ID,
  DEFAULT_TURN_DURATIONS,
  DISCOUNTED_IMPROVEMENT_COST,
  ERAS,
  GOLDEN_AGE_BASE_COST,
  GOLDEN_AGE_DURATION,
  GOLDEN_AGE_STEP_COST,
  GOLD_BUY_MULTIPLIER,
  IMPROVEMENT_COST,
  MAX_QUEUE_LENGTH,
  MAX_TURNS,
  NATION_BY_ID,
  POLICY_BRANCH_BY_ID,
  PROJECT_BY_ID,
  PROMOTIONS,
  PROMOTION_XP_THRESHOLDS,
  ROAD_COST,
  ROME_ROAD_COST,
  RULES_VERSION,
  STARTING_GOLD,
  TECHS,
  TECH_BY_ID,
  TERRAINS,
  UNIT_TYPES,
  WONDER_BY_ID,
  getBuyTileCost,
  orderPrice,
  pacedCost,
  getUnitDisplayName,
  type BuildingId,
  type EraId,
  type GreatPersonId,
  type PolicyBranchId,
  type ProjectId,
  type ResourceId,
  type TechId,
  type UnitTypeId,
  type WonderId,
} from '@veka/content';
import { DEFAULT_GAME_MODIFIERS, type Command, type CombatForecast, type ErrorCode, type FeedEntryView, type GameModifiers, type Receipt } from '@veka/protocol';
import {
  canFoundCityAt,
  clearRelationsOnWar,
  computeCombatForecast,
  computeStepCost,
  expelGuests,
  findCityAt,
  findCivilianUnitAt,
  findCombatUnitAt,
  findUnitPath,
  findUnitsAt,
  getUnitMaxMoves,
  isZoCMove,
  retreatGarrison,
} from '../combat/combat.js';
import {
  assignWorkersForCity,
  claimTileForCity,
  computeCityYields,
  computeSeatTotals,
  getActiveTradeRoutesForSeat,
  getFoodNeededForGrowth,
  getMaxTradeRoutesForSeat,
  getNextPolicyCost,
  getOrderCostAndName,
  getOrderEffectiveProduction,
  getSeatResources,
  getTechEffectiveCost,
  pickAutoBuilding,
  pickNextBorderTile,
  updateSupplyPenalties,
} from '../economy/economy.js';
import { generateMap } from '../map/generate.js';
import { hexDist, hexNeighbors, isCoastalCity, tileKey } from '../map/hex.js';
import { createRng, floorCents, hashString, relationKey } from '../rng.js';
import type { ApplyResult, CityState, FeedRecord, MatchConfig, MatchState, SeatState, UnitState } from '../types.js';
import { computeScoreBreakdown, countFinishedBranches, resolveVictoriesAtTurnClose } from '../victory/victory.js';
import { getRelation, refreshVisibilityAndContacts, type VisibilityEvent } from '../visibility/visibility.js';

function pushFeed(
  state: MatchState,
  kind: FeedEntryView['kind'],
  text: string,
  coord?: [number, number],
  audience?: string[],
): FeedRecord {
  state.eventSeq += 1;
  const entry: FeedRecord = {
    id: `ev-${state.eventSeq}`,
    turn: state.turn,
    kind,
    text,
  };
  if (coord) entry.coord = coord;
  if (audience) entry.audience = audience;
  state.feed.push(entry);
  if (state.feed.length > 200) state.feed.shift();
  return entry;
}

function pushVisibilityEvents(state: MatchState, events: FeedRecord[], visEvents: VisibilityEvent[]): void {
  for (const ve of visEvents) {
    events.push(pushFeed(state, ve.kind, ve.text, ve.coord, ve.audience));
  }
}

function onUnitKilled(state: MatchState, killer: SeatState | undefined, events: FeedRecord[], coord?: [number, number]): void {
  if (!killer) return;
  killer.kills += 1;
  if (killer.nation === 'aztec') {
    killer.cultureStored += 8;
    events.push(pushFeed(state, 'system', 'Цветочные войны: +8 культуры за победу в бою.', coord, [killer.id]));
  }
}

function getTurnDurationMs(state: MatchState, turn: number): number {
  const sec = turn <= Math.ceil(state.maxTurns / 2) ? state.firstHalfSec : state.secondHalfSec;
  return sec * 1000;
}

function canonicalCommandHash(cmd: Command): string {
  const entries = Object.entries(cmd).sort(([a], [b]) => a.localeCompare(b));
  return JSON.stringify(entries);
}

function makeReceipt(
  state: MatchState,
  seat: SeatState,
  cmd: Command,
  ok: boolean,
  error?: ErrorCode,
  message?: string,
  extra?: Partial<Receipt>,
): Receipt {
  seat.localSeq += 1;
  const receipt: Receipt = {
    id: cmd.id,
    ok,
    seq: seat.localSeq,
    ...extra,
  };
  if (error) receipt.error = error;
  if (message) receipt.message = message;
  state.commandLog[`${seat.id}:${cmd.id}`] = {
    hash: canonicalCommandHash(cmd),
    receipt,
  };
  return receipt;
}

function fail(
  state: MatchState,
  seat: SeatState,
  cmd: Command,
  error: ErrorCode,
  message?: string,
): ApplyResult {
  const receipt = makeReceipt(state, seat, cmd, false, error, message);
  return { state, receipt, events: [] };
}

function nextId(state: MatchState, prefix: string): string {
  state.nextEntityId += 1;
  return `${prefix}${state.nextEntityId}`;
}

function createCity(
  state: MatchState,
  ownerId: string,
  q: number,
  r: number,
  isCapital: boolean,
  name: string,
  startingProd: number,
): CityState {
  const id = nextId(state, 'c');
  const city: CityState = {
    id,
    name,
    owner: ownerId,
    q,
    r,
    foundedTurn: state.turn,
    foundedOrder: state.nextCityOrder++,
    isCapital,
    originalCapitalOf: isCapital ? ownerId : null,
    population: isCapital ? 2 : 1,
    hp: 100,
    maxHp: 100,
    foodStored: 0,
    cultureStored: 0,
    productionByOrder: {},
    queue: [],
    profile: 'balance',
    buildings: [],
    wonders: [],
    projectsCompleted: [],
    ownedTiles: [[q, r]],
    lockedTiles: [],
    workedTiles: [],
    lastShotTurn: 0,
    lastShotAt: 0,
    tookDamageThisTurn: false,
    capturedCooldown: 0,
  };
  const center = state.tiles[tileKey(q, r)];
  if (center) {
    center.ownerCity = id;
    if (startingProd > 0) {
      city.productionByOrder['bonus:start'] = startingProd;
    }
  }
  for (const [nq, nr] of hexNeighbors(q, r)) {
    const nt = state.tiles[tileKey(nq, nr)];
    if (nt && !nt.ownerCity && nt.terrain !== 'ocean') {
      claimTileForCity(state, city, nq, nr);
    }
  }
  state.cities[id] = city;
  assignWorkersForCity(state, city);
  return city;
}

function createUnit(state: MatchState, ownerId: string, type: UnitTypeId, q: number, r: number): UnitState {
  const id = nextId(state, 'u');
  const unit: UnitState = {
    id,
    owner: ownerId,
    type,
    q,
    r,
    hp: 100,
    moves: UNIT_TYPES[type].moves,
    revision: 0,
    lastAttackAt: 0,
    lastAttackTurn: 0,
    skipped: false,
    fortified: false,
    fortifiedTurns: 0,
    autoExplore: false,
    xp: 0,
    promotionsReady: 0,
    promotions: [],
    movedThisTurn: false,
    attackedThisTurn: false,
    embarked: false,
    createdOrder: state.nextUnitOrder++,
    supplyPenalty: false,
  };
  unit.moves = getUnitMaxMoves(state, unit);
  state.units[id] = unit;
  return unit;
}

function nextCityName(state: MatchState, seat: SeatState): string {
  const def = NATION_BY_ID[seat.nation];
  const existing = new Set(Object.values(state.cities).map((c) => c.name));
  for (const n of def.capitalNames) {
    if (!existing.has(n)) return n;
  }
  return `${def.name} ${Object.values(state.cities).filter((c) => c.owner === seat.id).length + 1}`;
}

export function createMatch(config: MatchConfig, seed: string): MatchState {
  const nowMs = config.startTimeMs ?? 0;
  const firstHalfSec = config.firstHalfSec ?? DEFAULT_TURN_DURATIONS[0]!;
  const secondHalfSec = config.secondHalfSec ?? DEFAULT_TURN_DURATIONS[DEFAULT_TURN_DURATIONS.length - 1]!;
  const maxTurns = config.maxTurns ?? MAX_TURNS;
  const modifiers: GameModifiers = { ...DEFAULT_GAME_MODIFIERS, ...(config.modifiers ?? {}) };
  const generated = generateMap(config.seats.length, seed, config.mapWidth, config.mapHeight, {
    mapType: modifiers.mapType,
    mapSize: modifiers.mapSize,
    waterLevel: modifiers.waterLevel,
    resourceDensity: modifiers.resourceDensity,
    naturalWonders: modifiers.naturalWonders,
    ruinsEnabled: modifiers.ruinsEnabled,
  });

  const seats: Record<string, SeatState> = {};
  const seatOrder: string[] = [];
  for (const sc of config.seats) {
    seatOrder.push(sc.id);
    const botGoldDelta =
      sc.controller === 'bot'
        ? modifiers.botDifficulty === 'easy'
          ? -Math.floor(modifiers.startingGold * 0.25)
          : modifiers.botDifficulty === 'hard'
            ? 60
            : modifiers.botDifficulty === 'deity'
              ? 120
              : 0
        : 0;
    seats[sc.id] = {
      id: sc.id,
      displayName: sc.displayName,
      nation: sc.nation,
      controller: sc.controller,
      originallyBot: sc.controller === 'bot',
      connected: sc.controller === 'human',
      ready: false,
      alive: true,
      observing: false,
      takenBotOnce: false,
      gold: Math.max(0, modifiers.startingGold + botGoldDelta),
      scienceStored: 0,
      cultureStored: 0,
      goldenAgePoints: 0,
      goldenAgeNeeded: pacedCost({ maxTurns, rulesVersion: RULES_VERSION }, GOLDEN_AGE_BASE_COST),
      goldenAgeTurns: 0,
      goldenAgesTriggered: 0,
      currentTech: 'writing',
      techProgress: {},
      techs: [],
      era: 0,
      course: null,
      policies: {
        enlightenment: 0,
        art: 0,
        citizenship: 0,
        warfare: 0,
        exchange: 0,
      },
      policiesBoughtCount: 0,
      metSeats: [],
      wondersBuilt: [],
      spaceportCityId: null,
      modulesDone: [],
      worldFairCityId: null,
      greatPeople: [],
      kills: 0,
      explored: [],
      rememberedCities: {},
      localSeq: 0,
      history: [],
    };
  }

  const state: MatchState = {
    id: config.id,
    rulesVersion: RULES_VERSION,
    seed,
    subSeed: generated.subSeed,
    turn: 1,
    modifiers,
    maxTurns,
    phase: 'active',
    deadlineMs: nowMs + firstHalfSec * 1000,
    pausedRemainingMs: null,
    extendsUsed: 0,
    firstHalfSec,
    secondHalfSec,
    hostSeatId: config.hostSeatId ?? seatOrder[0]!,
    eventSeq: 0,
    nextCityOrder: 1,
    nextUnitOrder: 1,
    nextEntityId: 1,
    width: generated.width,
    height: generated.height,
    tiles: generated.tiles,
    seats,
    seatOrder,
    cities: {},
    units: {},
    relations: {},
    deals: {},
    victoryClaims: [],
    wondersTaken: {},
    greatPeopleTaken: {},
    techsAtTurnStart: Object.fromEntries(seatOrder.map((id) => [id, []])),
    feed: [],
    chat: [],
    commandLog: {},
  };

  // Place capitals, warrior, scout (plus optional extra scout modifier)
  for (let i = 0; i < seatOrder.length; i++) {
    const seatId = seatOrder[i]!;
    const seat = state.seats[seatId]!;
    const [sq, sr] = generated.starts[i]!;
    const capName = nextCityName(state, seat);
    createCity(state, seatId, sq, sr, true, capName, 0);
    createUnit(state, seatId, 'warrior', sq, sr);

    const openRing = hexNeighbors(sq, sr)
      .map(([nq, nr]) => state.tiles[tileKey(nq, nr)])
      .filter((t): t is MatchState['tiles'][string] => Boolean(t && TERRAINS[t.terrain].passableLand && !findCombatUnitAt(state, t.q, t.r)));
    if (openRing[0]) {
      createUnit(state, seatId, 'scout', openRing[0].q, openRing[0].r);
    }
    if (modifiers.extraScout && openRing[1]) {
      createUnit(state, seatId, 'scout', openRing[1].q, openRing[1].r);
    }
  }

  // Record initial history
  for (const sid of seatOrder) {
    const s = state.seats[sid]!;
    const sb = computeScoreBreakdown(state, sid);
    s.history.push({ turn: 1, cities: 1, science: 0, score: sb.total });
  }

  refreshVisibilityAndContacts(state);
  updateSupplyPenalties(state);
  pushFeed(state, 'system', 'Партия началась. Выберите первый курс («Традиция» или «Экспансия»).');
  return state;
}

export function createMatchFromContestFixture(fixture: {
  turn: number;
  nowMs: number;
  deadlineMs: number;
  terrain: 'plains';
  tiles: [number, number][];
  units: { id: string; owner: string; q: number; r: number; moves: number; revision: number; type: UnitTypeId }[];
}): MatchState {
  const tiles: Record<string, MatchState['tiles'][string]> = {};
  for (const [q, r] of fixture.tiles) {
    tiles[tileKey(q, r)] = {
      q,
      r,
      terrain: fixture.terrain,
      rivers: [],
      resource: null,
      improvement: null,
      road: false,
      ownerCity: null,
      workedByCity: null,
      lockedByCity: null,
    };
  }
  const seats: Record<string, SeatState> = {};
  const seatOrder: string[] = [];
  for (const u of fixture.units) {
    if (!seats[u.owner]) {
      seatOrder.push(u.owner);
      seats[u.owner] = {
        id: u.owner,
        displayName: u.owner,
        nation: u.owner === 'A' ? 'rome' : 'greece',
        controller: 'human',
        originallyBot: false,
        connected: true,
        ready: false,
        alive: true,
        observing: false,
        takenBotOnce: false,
        gold: 30,
        scienceStored: 0,
        cultureStored: 0,
        goldenAgePoints: 0,
        goldenAgeNeeded: GOLDEN_AGE_BASE_COST,
        goldenAgeTurns: 0,
        goldenAgesTriggered: 0,
        currentTech: null,
        techProgress: {},
        techs: [],
        era: 0,
        course: null,
        policies: { enlightenment: 0, art: 0, citizenship: 0, warfare: 0, exchange: 0 },
        policiesBoughtCount: 0,
        metSeats: [],
        wondersBuilt: [],
        spaceportCityId: null,
        modulesDone: [],
        worldFairCityId: null,
        greatPeople: [],
        kills: 0,
        explored: fixture.tiles.map(([q, r]) => tileKey(q, r)),
        rememberedCities: {},
        localSeq: 0,
        history: [],
      };
    }
  }
  const units: Record<string, UnitState> = {};
  fixture.units.forEach((u, idx) => {
    units[u.id] = {
      id: u.id,
      owner: u.owner,
      type: u.type,
      q: u.q,
      r: u.r,
      hp: 100,
      moves: u.moves,
      revision: u.revision,
      lastAttackAt: 0,
      lastAttackTurn: 0,
      skipped: false,
      fortified: false,
      fortifiedTurns: 0,
      autoExplore: false,
      xp: 0,
      promotionsReady: 0,
      promotions: [],
      movedThisTurn: false,
      attackedThisTurn: false,
      embarked: false,
      createdOrder: idx + 1,
      supplyPenalty: false,
    };
  });

  const state: MatchState = {
    id: 'contest-fixture',
    rulesVersion: RULES_VERSION,
    seed: 'contest',
    subSeed: 0,
    turn: fixture.turn,
    maxTurns: MAX_TURNS,
    phase: 'active',
    deadlineMs: fixture.deadlineMs,
    pausedRemainingMs: null,
    extendsUsed: 0,
    firstHalfSec: 60,
    secondHalfSec: 120,
    hostSeatId: seatOrder[0]!,
    eventSeq: 0,
    nextCityOrder: 1,
    nextUnitOrder: fixture.units.length + 1,
    nextEntityId: 100,
    width: 10,
    height: 10,
    tiles,
    seats,
    seatOrder,
    cities: {},
    units,
    relations: {},
    deals: {},
    victoryClaims: [],
    wondersTaken: {},
    greatPeopleTaken: {},
    techsAtTurnStart: Object.fromEntries(seatOrder.map((id) => [id, []])),
    feed: [],
    chat: [],
    commandLog: {},
  };
  refreshVisibilityAndContacts(state);
  return state;
}

function handleSeatElimination(state: MatchState, victimId: string, events: FeedEntryView[]): void {
  const victim = state.seats[victimId];
  if (!victim || !victim.alive) return;
  const citiesLeft = Object.values(state.cities).filter((c) => c.owner === victimId);
  if (citiesLeft.length > 0) {
    // Transfer administrative capital if capital lost
    if (!citiesLeft.some((c) => c.isCapital)) {
      citiesLeft.sort((a, b) => a.foundedOrder - b.foundedOrder);
      citiesLeft[0]!.isCapital = true;
    }
    return;
  }
  victim.alive = false;
  for (const [uid, u] of Object.entries(state.units)) {
    if (u.owner === victimId) delete state.units[uid];
  }
  for (const deal of Object.values(state.deals)) {
    if (deal.fromSeat === victimId || deal.toSeat === victimId) {
      if (deal.state === 'pending' || deal.state === 'active') deal.state = 'cancelled';
    }
  }
  events.push(pushFeed(state, 'combat', `Держава ${NATION_BY_ID[victim.nation].name} выбыла из игры!`));
}

function captureCity(state: MatchState, city: CityState, attackerSeatId: string, events: FeedRecord[]): void {
  const oldOwnerId = city.owner;
  const oldOwner = state.seats[oldOwnerId];
  const newOwner = state.seats[attackerSeatId];
  if (!newOwner) return;

  // Garrison retreat or destroy
  const garrison = findCombatUnitAt(state, city.q, city.r);
  if (garrison && garrison.owner === oldOwnerId) {
    const survived = retreatGarrison(state, garrison, city);
    if (!survived) {
      delete state.units[garrison.id];
      events.push(pushFeed(state, 'combat', `Гарнизон города ${city.name} уничтожен.`, [city.q, city.r], [attackerSeatId, oldOwnerId]));
    }
  }

  // Cancel trade routes touching city
  for (const deal of Object.values(state.deals)) {
    if (deal.kind === 'trade_route' && deal.state === 'active' && (deal.fromCity === city.id || deal.toCity === city.id)) {
      deal.state = 'cancelled';
    }
  }

  // Spaceport / world fair disruption (global announcement without leaking hidden map coords)
  if (city.projectsCompleted.includes('spaceport')) {
    city.projectsCompleted = city.projectsCompleted.filter((p) => p !== 'spaceport');
    if (oldOwner) {
      oldOwner.spaceportCityId = null;
      if (oldOwner.modulesDone.length > 0) oldOwner.modulesDone.pop();
    }
    events.push(pushFeed(state, 'victory', `Космодром в ${city.name} уничтожен при захвате!`));
  }
  if (city.projectsCompleted.includes('world_fair')) {
    city.projectsCompleted = city.projectsCompleted.filter((p) => p !== 'world_fair');
    if (oldOwner) oldOwner.worldFairCityId = null;
    events.push(pushFeed(state, 'victory', `Всемирная выставка в ${city.name} закрыта!`));
  }

  // Transfer wonders ownership tracking
  for (const w of city.wonders) {
    if (oldOwner) oldOwner.wondersBuilt = oldOwner.wondersBuilt.filter((x) => x !== w);
    if (!newOwner.wondersBuilt.includes(w)) newOwner.wondersBuilt.push(w);
    state.wondersTaken[w] = { owner: attackerSeatId, cityName: city.name };
  }

  // Clear worked/locked tiles for old owner
  for (const [q, r] of city.ownedTiles) {
    const t = state.tiles[tileKey(q, r)];
    if (t) {
      t.workedByCity = null;
      t.lockedByCity = null;
    }
  }
  city.owner = attackerSeatId;
  city.isCapital = false;
  city.hp = Math.min(city.maxHp, 40);
  city.population = Math.max(1, city.population - 1);
  city.queue = [];
  city.lockedTiles = [];
  city.workedTiles = [];
  city.capturedCooldown = 3;
  assignWorkersForCity(state, city);

  events.push(
    pushFeed(
      state,
      'combat',
      `${NATION_BY_ID[newOwner.nation].name} захватил город ${city.name}!`,
      [city.q, city.r],
      [attackerSeatId, oldOwnerId],
    ),
  );
  handleSeatElimination(state, oldOwnerId, events);
}

function checkGreatPeople(state: MatchState, events: FeedEntryView[]): void {
  const awards: {
    id: GreatPersonId;
    qualify: (seat: SeatState) => boolean;
    apply: (seat: SeatState) => string;
  }[] = [
    {
      id: 'architect',
      qualify: (s) => Object.values(state.cities).filter((c) => c.owner === s.id).length >= 3,
      apply: (s) => {
        const cap = Object.values(state.cities).find((c) => c.owner === s.id && c.isCapital) ??
          Object.values(state.cities).find((c) => c.owner === s.id);
        if (cap) {
          cap.productionByOrder['bonus:great_architect'] =
            (cap.productionByOrder['bonus:great_architect'] ?? 0) + 36;
        }
        return 'Архитектор (+36 пр. столице)';
      },
    },
    {
      id: 'scientist',
      qualify: (s) => s.techs.length >= 4,
      apply: (s) => {
        s.scienceStored += 75;
        return 'Учёный (+75 науки)';
      },
    },
    {
      id: 'poet',
      qualify: (s) => s.wondersBuilt.length >= 2,
      apply: (s) => {
        s.cultureStored += 90;
        return 'Поэт (+90 культуры)';
      },
    },
    {
      id: 'general',
      qualify: (s) => s.kills >= 3,
      apply: (s) => {
        for (const u of Object.values(state.units)) {
          if (u.owner === s.id) {
            u.hp = Math.min(100, u.hp + 25);
            u.revision += 1;
          }
        }
        return 'Полководец (+25 HP войскам)';
      },
    },
  ];

  for (const gp of awards) {
    if (state.greatPeopleTaken[gp.id]) continue;
    const contenders = state.seatOrder
      .map((id) => state.seats[id]!)
      .filter((s) => s.alive && gp.qualify(s));
    if (contenders.length === 0) continue;
    let winner = contenders[0]!;
    if (contenders.length > 1) {
      contenders.sort((a, b) => {
        const ra = hashString(`${state.seed}:${state.turn}:${gp.id}:${a.id}`);
        const rb = hashString(`${state.seed}:${state.turn}:${gp.id}:${b.id}`);
        return ra - rb;
      });
      winner = contenders[0]!;
    }
    winner.greatPeople.push(gp.id);
    state.greatPeopleTaken[gp.id] = { owner: winner.id, nation: winner.nation };
    const msg = gp.apply(winner);
    events.push(pushFeed(state, 'great_person', `${NATION_BY_ID[winner.nation].name} получает: ${msg}!`));
  }
}

function triggerRuins(
  state: MatchState,
  seat: SeatState,
  unit: UnitState,
  tile: MatchState['tiles'][string],
  events: FeedRecord[],
): void {
  if (!tile.ruins) return;
  tile.ruins = false;
  const roll = hashString(`${state.seed}:ruins:${tile.q}:${tile.r}:${seat.id}`) % 5;
  const nationName = NATION_BY_ID[seat.nation].name;
  const onlyMe = [seat.id];
  if (roll === 0 || (roll === 4 && UNIT_TYPES[unit.type].civilian)) {
    seat.gold = floorCents(seat.gold + 50);
    events.push(pushFeed(state, 'wonder', `${nationName}: в древних руинах найден клад (+50 золота).`, [tile.q, tile.r], onlyMe));
  } else if (roll === 1) {
    seat.cultureStored = floorCents(seat.cultureStored + 25);
    events.push(pushFeed(state, 'wonder', `${nationName}: в руинах открыты древние предания (+25 культуры).`, [tile.q, tile.r], onlyMe));
  } else if (roll === 2) {
    seat.scienceStored = floorCents(seat.scienceStored + 25);
    events.push(pushFeed(state, 'wonder', `${nationName}: в руинах изучены древние свитки (+25 науки).`, [tile.q, tile.r], onlyMe));
  } else if (roll === 3) {
    const cap = Object.values(state.cities).find((c) => c.owner === seat.id && c.isCapital) ??
      Object.values(state.cities).find((c) => c.owner === seat.id);
    if (cap) {
      cap.population += 1;
      assignWorkersForCity(state, cap);
      events.push(pushFeed(state, 'wonder', `Выжившие из руин присоединились к городу ${cap.name} (+1 житель).`, [tile.q, tile.r], onlyMe));
    } else {
      seat.gold = floorCents(seat.gold + 40);
      events.push(pushFeed(state, 'wonder', `${nationName}: в руинах найдено 40 золота.`, [tile.q, tile.r], onlyMe));
    }
  } else {
    grantExperience(unit, 10);
    unit.hp = Math.min(100, unit.hp + 30);
    events.push(pushFeed(state, 'wonder', `Отряд ${nationName} получил опыт в руинах (+10 XP, +30 HP).`, [tile.q, tile.r], onlyMe));
  }
}

// XP is cumulative. An instant heal leaves no permanent buff, but still
// spends a milestone. Count only thresholds crossed by this award.
function grantExperience(unit: UnitState, amount: number): void {
  const previous = unit.xp;
  unit.xp += amount;
  for (const threshold of PROMOTION_XP_THRESHOLDS) {
    if (previous < threshold && threshold <= unit.xp) unit.promotionsReady++;
  }
}

function awardUnitXp(unit: UnitState, amount: number): void {
  if (!UNIT_TYPES[unit.type].civilian) grantExperience(unit, amount);
}

function advanceSeatEra(seat: SeatState): void {
  const counts: Record<number, number> = { 0: 0, 1: 0, 2: 0, 3: 0, 4: 0 };
  for (const tid of seat.techs) {
    const era = TECH_BY_ID[tid].era;
    counts[era] = (counts[era] ?? 0) + 1;
  }
  while (seat.era < 4 && (counts[seat.era] ?? 0) >= 2) {
    seat.era = (seat.era + 1) as EraId;
  }
}

// Copy mutable state only. Closed-turn receipts and previous history points are
// append-only. Re-cloning every receipt per command used to dominate late turns.
function copyMatch(source: MatchState, copyTiles: boolean): MatchState {
  const seats = Object.fromEntries(source.seatOrder.map(id => [id, { ...source.seats[id]!, history: [] }]));
  const state: MatchState = structuredClone({
    ...source, seats, feed: [], tiles: {}, commandLog: {}, earlierCommands: [],
  });
  for (const id of source.seatOrder) state.seats[id]!.history = source.seats[id]!.history.slice();
  state.feed = source.feed.slice();
  state.commandLog = { ...source.commandLog };
  state.earlierCommands = source.earlierCommands ?? [];
  if (copyTiles) {
    for (const key in source.tiles) {
      // The immutable river edges are generated once at map creation.
      state.tiles[key] = { ...source.tiles[key]! };
    }
  } else state.tiles = source.tiles;
  return state;
}

export function closeTurn(inputState: MatchState, nowMs: number): { state: MatchState; events: FeedEntryView[] } {
  const state = copyMatch(inputState, true);
  if (state.phase === 'ended') return { state, events: [] };
  const events: FeedEntryView[] = [];

  // 1. Update workers & snapshot incomes before mutations
  updateSupplyPenalties(state);
  const seatSnapshots: Record<string, ReturnType<typeof computeSeatTotals>> = {};
  for (const sid of state.seatOrder) {
    const seat = state.seats[sid];
    if (!seat || !seat.alive) continue;
    for (const c of Object.values(state.cities)) {
      if (c.owner === sid) assignWorkersForCity(state, c);
    }
    seatSnapshots[sid] = computeSeatTotals(state, sid);
  }

  // 2. Apply treasury, upkeep, science, culture per seat
  const completedWonders: { wonderId: WonderId; city: CityState; overflow: number }[] = [];

  for (const sid of state.seatOrder) {
    const seat = state.seats[sid];
    if (!seat || !seat.alive) continue;
    const snap = seatSnapshots[sid]!;

    let goldNext = floorCents(seat.gold + snap.goldPerTurn);
    let scienceIncome = snap.sciencePerTurn;
    if (goldNext < 0) {
      const deficit = -goldNext;
      const sciPenalty = Math.ceil(deficit / 2);
      scienceIncome = Math.max(0, scienceIncome - sciPenalty);
      goldNext = 0;
    }
    seat.gold = goldNext;
    seat.cultureStored = floorCents(seat.cultureStored + snap.culturePerTurn);
    seat.scienceStored = floorCents(seat.scienceStored + scienceIncome);

    // Golden Age tracking (Civ V-style surplus happiness accumulation)
    if (seat.goldenAgeTurns > 0) {
      seat.goldenAgeTurns -= 1;
      if (seat.goldenAgeTurns === 0) {
        events.push(pushFeed(state, 'system', `${NATION_BY_ID[seat.nation].name}: Золотой век завершился.`, undefined, [sid]));
      }
    } else if (snap.happiness.total > 0) {
      seat.goldenAgePoints += snap.happiness.total;
      if (seat.goldenAgePoints >= seat.goldenAgeNeeded) {
        seat.goldenAgePoints -= seat.goldenAgeNeeded;
        seat.goldenAgesTriggered += 1;
        seat.goldenAgeNeeded = pacedCost(state, GOLDEN_AGE_BASE_COST + seat.goldenAgesTriggered * GOLDEN_AGE_STEP_COST);
        seat.goldenAgeTurns = pacedCost(state, GOLDEN_AGE_DURATION + (seat.nation === 'persia' ? 4 : 0));
        events.push(
          pushFeed(
            state,
            'wonder',
            `Золотой век начался на ${seat.goldenAgeTurns} х. (+20% пр. и культ., +1 зол. с золотых клеток).`,
            undefined,
            [sid],
          ),
        );
      }
    }

    // 3. Research (max 1 tech per turn, full carry-over)
    if (seat.currentTech && !seat.techs.includes(seat.currentTech)) {
      const cost = getTechEffectiveCost(state, sid, seat.currentTech);
      const saved = seat.techProgress[seat.currentTech] ?? 0;
      const total = saved + seat.scienceStored;
      if (total >= cost) {
        seat.techs.push(seat.currentTech);
        seat.scienceStored = floorCents(total - cost);
        seat.techProgress[seat.currentTech] = 0;
        const doneName = TECH_BY_ID[seat.currentTech].name;
        events.push(pushFeed(state, 'system', `Технология изучена: «${doneName}».`, undefined, [sid]));
        const prevEra = seat.era;
        advanceSeatEra(seat);
        if (seat.era > prevEra) {
          events.push(pushFeed(state, 'wonder', `Новая эпоха: ${ERAS[seat.era]?.name ?? seat.era}!`, undefined, [sid]));
        }
        seat.currentTech = null;
        // Auto-select next available tech in current era if none picked (players can change freely)
        const nextTech = TECHS.find((t) => !seat.techs.includes(t.id) && t.era <= seat.era);
        if (nextTech) seat.currentTech = nextTech.id;
      } else {
        seat.techProgress[seat.currentTech] = floorCents(total);
        seat.scienceStored = 0;
      }
    }

    // 4. Process cities: growth, borders, production, healing
    const myCities = Object.values(state.cities)
      .filter((c) => c.owner === sid)
      .sort((a, b) => a.foundedOrder - b.foundedOrder);

    for (const city of myCities) {
      const y = computeCityYields(state, city);

      // Growth / starvation
      city.foodStored = floorCents(city.foodStored + y.netFood);
      const needFood = getFoodNeededForGrowth(city.population, state);
      if (city.foodStored >= needFood) {
        city.foodStored = floorCents(city.foodStored - needFood);
        city.population += 1;
        assignWorkersForCity(state, city);
        events.push(pushFeed(state, 'city', `${city.name}: население выросло до ${city.population}.`, [city.q, city.r], [sid]));
      } else if (city.foodStored < 0) {
        city.foodStored = 0;
        if (city.population > 1) {
          city.population -= 1;
          assignWorkersForCity(state, city);
        }
      }

      // Border expansion (BORDER_CULTURE_STEP local culture per tile)
      city.cultureStored = floorCents(city.cultureStored + y.culture);
      const borderCost = pacedCost(state, BORDER_CULTURE_STEP);
      if (city.cultureStored >= borderCost) {
        const tileCoord = pickNextBorderTile(state, city);
        if (tileCoord) {
          city.cultureStored = floorCents(city.cultureStored - borderCost);
          claimTileForCity(state, city, tileCoord[0], tileCoord[1]);
          events.push(pushFeed(state, 'city', `${city.name}: границы расширились.`, tileCoord, [sid]));
        }
      }

      // Healing
      if (!city.tookDamageThisTurn && city.hp < city.maxHp) {
        city.hp = Math.min(city.maxHp, city.hp + 10);
      }
      city.tookDamageThisTurn = false;
      if (city.capturedCooldown > 0) city.capturedCooldown -= 1;

      // Production queue
      const bonusStart = city.productionByOrder['bonus:start'] ?? 0;
      const bonusArch = city.productionByOrder['bonus:great_architect'] ?? 0;
      const bonusPool = bonusStart + bonusArch;

      // Profile decisions are never inserted into the five manual slots.
      // Stocks are per order, so changing priority preserves unfinished work.
      const autoB = city.queue.length === 0 ? pickAutoBuilding(state, city) : null;
      const active = city.queue[0] ?? (autoB ? { kind: 'building' as const, refId: autoB } : null);
      if (!active) {
        seat.gold = floorCents(seat.gold + y.production / 2);
        continue;
      }
      const meta = getOrderCostAndName(seat, active.kind, active.refId, state);
      if (!meta) {
        city.queue.shift();
        continue;
      }

      // Settler waits if pop < 2
      if (active.kind === 'unit' && active.refId === 'settler' && city.population < 2) {
        continue;
      }

      const orderKey = `${active.kind}:${active.refId}`;
      const invested = (city.productionByOrder[orderKey] ?? 0) + bonusPool;
      city.productionByOrder['bonus:start'] = 0;
      city.productionByOrder['bonus:great_architect'] = 0;

      const effProd = getOrderEffectiveProduction(state, city, active.kind, active.refId, y.production);
      const nextInvested = floorCents(invested + effProd);

      if (nextInvested >= meta.cost) {
        const overflow = floorCents(nextInvested - meta.cost);
        if (active.kind === 'wonder') {
          city.productionByOrder[orderKey] = nextInvested;
          completedWonders.push({ wonderId: active.refId as WonderId, city, overflow });
        } else if (active.kind === 'building') {
          const bId = active.refId as BuildingId;
          if (!city.buildings.includes(bId)) {
            city.buildings.push(bId);
            if (bId === 'walls') {
              city.maxHp += 40;
              city.hp += 40;
            }
          }
          city.productionByOrder[orderKey] = 0;
          if (overflow > 0) city.productionByOrder['bonus:start'] = overflow;
          city.queue.shift();
          events.push(pushFeed(state, 'city', `${city.name}: построено «${meta.name}».`, [city.q, city.r], [sid]));
        } else if (active.kind === 'project') {
          const pId = active.refId as ProjectId;
          if (pId === 'spaceport' && !seat.spaceportCityId) {
            city.projectsCompleted.push(pId);
            seat.spaceportCityId = city.id;
          } else if (pId === 'world_fair' && !seat.worldFairCityId) {
            city.projectsCompleted.push(pId);
            seat.worldFairCityId = city.id;
          } else if (pId.startsWith('module_') && !seat.modulesDone.includes(pId)) {
            seat.modulesDone.push(pId);
          }
          city.productionByOrder[orderKey] = 0;
          if (overflow > 0) city.productionByOrder['bonus:start'] = overflow;
          city.queue.shift();
          events.push(pushFeed(state, 'victory', `${city.name}: завершён проект «${meta.name}».`, [city.q, city.r], [sid]));
        } else if (active.kind === 'unit') {
          const uType = active.refId as UnitTypeId;
          const def = UNIT_TYPES[uType];
          const spawnTile = findSpawnTileForUnit(state, city, uType);
          if (!spawnTile) {
            // Keep queued until tile clears
            city.productionByOrder[orderKey] = meta.cost;
          } else {
            if (uType === 'settler') {
              city.population = Math.max(1, city.population - 1);
              assignWorkersForCity(state, city);
            }
            const u = createUnit(state, sid, uType, spawnTile[0], spawnTile[1]);
            u.embarked = false;
            city.productionByOrder[orderKey] = 0;
            if (overflow > 0) city.productionByOrder['bonus:start'] = overflow;
            city.queue.shift();
            events.push(
              pushFeed(
                state,
                'city',
                def.civilian && uType === 'settler'
                  ? `${city.name}: готов поселенец.`
                  : `${city.name}: обучен отряд «${meta.name}».`,
                spawnTile,
                [sid],
              ),
            );
          }
        }
      } else {
        city.productionByOrder[orderKey] = nextInvested;
      }
    }
  }

  // 5. Resolve wonder races
  const wonderGroups = new Map<WonderId, { wonderId: WonderId; city: CityState; overflow: number }[]>();
  for (const w of completedWonders) {
    const arr = wonderGroups.get(w.wonderId) ?? [];
    arr.push(w);
    wonderGroups.set(w.wonderId, arr);
  }
  for (const [wId, entries] of wonderGroups.entries()) {
    if (state.wondersTaken[wId]) {
      for (const e of entries) refundWonder(state, e.city, wId);
      continue;
    }
    entries.sort((a, b) => {
      if (b.overflow !== a.overflow) return b.overflow - a.overflow;
      const ha = hashString(`${state.seed}:${state.turn}:${wId}:${a.city.id}`);
      const hb = hashString(`${state.seed}:${state.turn}:${wId}:${b.city.id}`);
      return ha - hb;
    });
    const winner = entries[0]!;
    const wSeat = state.seats[winner.city.owner]!;
    winner.city.wonders.push(wId);
    wSeat.wondersBuilt.push(wId);
    winner.city.queue.shift();
    winner.city.productionByOrder[`wonder:${wId}`] = 0;
    if (winner.overflow > 0) {
      winner.city.productionByOrder['bonus:start'] =
        (winner.city.productionByOrder['bonus:start'] ?? 0) + winner.overflow;
    }
    state.wondersTaken[wId] = { owner: wSeat.id, cityName: winner.city.name };
    events.push(
      pushFeed(
        state,
        'wonder',
        `${NATION_BY_ID[wSeat.nation].name} возвёл чудо света «${WONDER_BY_ID[wId].name}» в городе ${winner.city.name}!`,
        [winner.city.q, winner.city.r],
      ),
    );
    for (let i = 1; i < entries.length; i++) {
      refundWonder(state, entries[i]!.city, wId);
    }
  }

  // 6. Great people
  checkGreatPeople(state, events);

  // 7. Heal units that skipped turn or are fortified without moving/attacking
  for (const u of Object.values(state.units)) {
    if ((u.skipped || u.fortified) && !u.movedThisTurn && !u.attackedThisTurn) {
      if (u.hp < 100) {
        const tile = state.tiles[tileKey(u.q, u.r)];
        const ownerCity = tile?.ownerCity ? state.cities[tile.ownerCity] : undefined;
        let heal = 10; // neutral
        if (ownerCity?.owner === u.owner) heal = 15;
        else if (ownerCity && getRelation(state, u.owner, ownerCity.owner).status === 'war') heal = 5;
        u.hp = Math.min(100, u.hp + heal);
        u.revision += 1;
      }
      if (u.fortified) {
        u.fortifiedTurns = Math.min(3, u.fortifiedTurns + 1);
      }
    }
    u.moves = getUnitMaxMoves(state, u);
    u.skipped = false;
    u.movedThisTurn = false;
    u.attackedThisTurn = false;

    // Auto-explore one smart step toward hidden fog or nearby ruins
    if (u.autoExplore && state.seats[u.owner]?.alive) {
      const seat = state.seats[u.owner]!;
      const exploredSet = new Set(seat.explored);
      let bestTile: [number, number] | null = null;
      let bestScore = -9999;
      for (const [nq, nr] of hexNeighbors(u.q, u.r)) {
        const step = computeStepCost(state, u, [u.q, u.r], [nq, nr]);
        if (!step.legal) continue;
        const nt = state.tiles[tileKey(nq, nr)];
        if (!nt) continue;
        let sc = nt.ruins ? 50 : 0;
        for (const [aq, ar] of hexNeighbors(nq, nr)) {
          const ak = tileKey(aq, ar);
          if (state.tiles[ak] && !exploredSet.has(ak)) sc += 3;
        }
        sc += ((nq * 7 + nr * 13 + state.turn) % 3) * 0.1;
        if (sc > bestScore) {
          bestScore = sc;
          bestTile = [nq, nr];
        }
      }
      if (bestTile) {
        u.q = bestTile[0];
        u.r = bestTile[1];
        u.moves = Math.max(0, u.moves - 1);
        u.revision += 1;
        const landTile = state.tiles[tileKey(u.q, u.r)];
        if (landTile?.ruins) {
          triggerRuins(state, seat, u, landTile, events);
        }
      } else {
        u.autoExplore = false;
      }
    }
  }

  // 8. Check victories before advancing turn
  const victoryMessages: string[] = [];
  resolveVictoriesAtTurnClose(state, victoryMessages);
  for (const msg of victoryMessages) {
    events.push(pushFeed(state, 'victory', msg));
  }

  // 9. Expire deals
  for (const deal of Object.values(state.deals)) {
    if (deal.state === 'pending' && deal.expiresAfterTurn !== undefined && state.turn >= deal.expiresAfterTurn) {
      deal.state = 'expired';
    } else if (deal.state === 'active' && deal.expiresAfterTurn !== undefined && state.turn >= deal.expiresAfterTurn) {
      deal.state = 'expired';
      if (deal.kind === 'open_borders') {
        expelGuests(state, deal.fromSeat, deal.toSeat);
      }
    }
  }

  // 10. Advance turn if match continues
  if ((state.phase as string) !== 'ended') {
    if (Object.keys(state.commandLog).length) {
      state.earlierCommands = [...(state.earlierCommands ?? []), state.commandLog];
      state.commandLog = {};
    }
    state.turn += 1;
    state.extendsUsed = 0;
    state.deadlineMs = nowMs + getTurnDurationMs(state, state.turn);
    for (const sid of state.seatOrder) {
      const seat = state.seats[sid]!;
      seat.ready = false;
      state.techsAtTurnStart[sid] = seat.techs.slice();
    }
    pushVisibilityEvents(state, events, refreshVisibilityAndContacts(state));
    updateSupplyPenalties(state);

    for (const sid of state.seatOrder) {
      const s = state.seats[sid]!;
      const sb = computeScoreBreakdown(state, sid);
      const cityCount = Object.values(state.cities).filter((c) => c.owner === sid).length;
      s.history.push({ turn: state.turn, cities: cityCount, science: Math.round(s.techs.length * 100 + s.scienceStored), score: sb.total });
    }
    events.push(pushFeed(state, 'system', `Начался ход ${state.turn} из ${state.maxTurns}.`));
  }

  return { state, events };
}

function refundWonder(state: MatchState, city: CityState, wonderId: WonderId): void {
  const key = `wonder:${wonderId}`;
  const invested = city.productionByOrder[key] ?? 0;
  city.productionByOrder['bonus:start'] =
    (city.productionByOrder['bonus:start'] ?? 0) + floorCents(invested * 0.5);
  city.productionByOrder[key] = 0;
  city.queue = city.queue.filter((q) => !(q.kind === 'wonder' && q.refId === wonderId));
}

function findSpawnTileForUnit(state: MatchState, city: CityState, type: UnitTypeId): [number, number] | null {
  const def = UNIT_TYPES[type];
  const isOccupied = (q: number, r: number) =>
    def.civilian ? Boolean(findCivilianUnitAt(state, q, r)) : Boolean(findCombatUnitAt(state, q, r));

  if (!def.naval) {
    if (!isOccupied(city.q, city.r)) return [city.q, city.r];
    for (const [nq, nr] of hexNeighbors(city.q, city.r)) {
      const t = state.tiles[tileKey(nq, nr)];
      if (!t || !TERRAINS[t.terrain].passableLand) continue;
      if (t.ownerCity && state.cities[t.ownerCity]?.owner !== city.owner) continue;
      if (!isOccupied(nq, nr)) return [nq, nr];
    }
  } else {
    for (const [nq, nr] of hexNeighbors(city.q, city.r)) {
      const t = state.tiles[tileKey(nq, nr)];
      if (!t || (t.terrain !== 'coast' && t.terrain !== 'ocean')) continue;
      if (!isOccupied(nq, nr)) return [nq, nr];
    }
  }
  return null;
}

function combatError(f: CombatForecast, cmd: Extract<Command, { type: 'ATTACK' | 'CITY_SHOT' }>): ErrorCode | null {
  if (f.targetRevision !== cmd.targetRevision || (cmd.forecastKey && f.forecastKey !== cmd.forecastKey)) return 'STALE';
  if (f.canAttack) return null;
  switch (f.blockedBy) {
    case 'cooldown':
    case 'turn': return 'COOLDOWN';
    case 'peace': return 'NO_WAR';
    case 'range': return 'OUT_OF_RANGE';
    case 'moves': return 'NO_MOVES';
    default: return 'INVALID_COMMAND';
  }
}

function advanceAfterCombat(state: MatchState, unit: UnitState, q: number, r: number, events: FeedEntryView[]): void {
  // A surviving melee escort captures a civilian when it occupies the tile.
  const civilian = findCivilianUnitAt(state, q, r);
  if (civilian && civilian.owner !== unit.owner) {
    const former = civilian.owner;
    civilian.owner = unit.owner;
    civilian.moves = 0;
    civilian.revision++;
    civilian.autoExplore = false;
    if (state.seats[former]) state.seats[former]!.ready = false;
    events.push(pushFeed(state, 'combat', 'Поселенец захвачен.', [q, r], [unit.owner, former]));
  }
  unit.q = q;
  unit.r = r;
  unit.movedThisTurn = true;
}

export function applyCommand(
  inputState: MatchState,
  actorId: string,
  command: Command,
  nowMs: number,
): ApplyResult {
  // A single step can change tiles only when entering ruins. The default
  // for new commands is a writable copy, never a shared map.
  const readOnlyMap = command.type === 'MOVE'
    ? !inputState.tiles[tileKey(...command.to)]?.ruins
    : ['READY', 'SKIP', 'FORTIFY', 'PROMOTE', 'AUTO_EXPLORE', 'RESEARCH', 'QUEUE', 'POLICY', 'COURSE', 'CHAT', 'CITY_SHOT', 'UPGRADE'].includes(command.type);
  let state = copyMatch(inputState, !readOnlyMap);
  let turnClosed = false;
  const events: FeedEntryView[] = [];

  const seat = state.seats[actorId];
  if (!seat) {
    return {
      state,
      receipt: { id: command.id, ok: false, seq: 0, error: 'UNAUTHORIZED', message: 'Неизвестный игрок' },
      events: [],
    };
  }

  // Idempotency check BEFORE turn boundary so retries of accepted commands after turn change still work!
  const logKey = `${actorId}:${command.id}`;
  const existing = state.commandLog[logKey] ?? state.earlierCommands?.find(page => page[logKey])?.[logKey];
  if (existing) {
    const hash = canonicalCommandHash(command);
    if (existing.hash === hash) {
      return { state, receipt: existing.receipt, events: [] };
    }
    const receipt: Receipt = { id: command.id, seq: ++seat.localSeq, ok: false,
      error: 'ID_CONFLICT', message: 'Конфликт идентификатора команды' };
    return { state, receipt, events: [] };
  }

  // Exclusive deadline check: nowMs >= deadlineMs closes the turn BEFORE processing the command
  if (state.phase === 'active' && nowMs >= state.deadlineMs) {
    const closed = closeTurn(state, nowMs);
    state = closed.state;
    events.push(...closed.events);
    turnClosed = true;
  }

  const currentSeat = state.seats[actorId]!;

  // Chat allowed even when ended or paused
  if (command.type === 'CHAT') {
    const text = command.text.trim();
    if (!text) return fail(state, currentSeat, command, 'INVALID_COMMAND', 'Пустое сообщение');
    const msg = {
      id: nextId(state, 'm'),
      turn: state.turn,
      channel: command.channel,
      fromSeat: actorId,
      ...(command.targetSeat ? { toSeat: command.targetSeat } : {}),
      text,
      timestamp: nowMs,
    };
    state.chat.push(msg);
    if (state.chat.length > 150) state.chat.shift();
    const receipt = makeReceipt(state, currentSeat, command, true);
    return { state, receipt, events, turnClosed };
  }

  if (command.type === 'PAUSE') {
    if (actorId !== state.hostSeatId && state.seatOrder.filter((id) => !state.seats[id]?.originallyBot).length > 1) {
      return fail(state, currentSeat, command, 'UNAUTHORIZED', 'Только хост');
    }
    if (command.paused && state.phase === 'active') {
      state.pausedRemainingMs = Math.max(1000, state.deadlineMs - nowMs);
      state.phase = 'paused';
    } else if (!command.paused && state.phase === 'paused') {
      state.deadlineMs = nowMs + (state.pausedRemainingMs ?? 60000);
      state.pausedRemainingMs = null;
      state.phase = 'active';
    }
    const receipt = makeReceipt(state, currentSeat, command, true);
    return { state, receipt, events, turnClosed };
  }

  if (command.type === 'OBSERVE') {
    if (currentSeat.alive) return fail(state, currentSeat, command, 'WRONG_PHASE', 'Доступно после поражения');
    currentSeat.observing = true;
    const receipt = makeReceipt(state, currentSeat, command, true);
    return { state, receipt, events, turnClosed };
  }

  if (command.type === 'TAKE_BOT') {
    if (currentSeat.alive) return fail(state, currentSeat, command, 'WRONG_PHASE', 'Доступно после поражения');
    if (currentSeat.observing) return fail(state, currentSeat, command, 'OBSERVER_LOCKED', 'После раскрытия карты вход закрыт');
    if (currentSeat.takenBotOnce) return fail(state, currentSeat, command, 'WRONG_PHASE', 'Пересадка уже использована');
    const target = state.seats[command.targetSeat];
    if (!target || !target.alive || !target.originallyBot || target.controller !== 'bot') {
      return fail(state, currentSeat, command, 'SEAT_TAKEN', 'Нельзя занять это место');
    }
    target.controller = 'human';
    target.connected = true;
    target.originallyBot = false;
    currentSeat.takenBotOnce = true;
    const receipt = makeReceipt(state, currentSeat, command, true);
    events.push(pushFeed(state, 'system', `${currentSeat.displayName} принял управление державой ${NATION_BY_ID[target.nation].name}.`));
    return { state, receipt, events, turnClosed };
  }

  if ((state.phase as string) !== 'active') {
    return fail(state, currentSeat, command, 'WRONG_PHASE', 'Ход недоступен');
  }

  if (command.turn !== state.turn) {
    return { ...fail(state, currentSeat, command, 'TURN_CLOSED', 'Ход уже закрыт'), events, turnClosed };
  }

  if (!currentSeat.alive) {
    return fail(state, currentSeat, command, 'UNAUTHORIZED', 'Держава выбыла');
  }

  if (command.type === 'TIMER') {
    if (actorId !== state.hostSeatId) return fail(state, currentSeat, command, 'UNAUTHORIZED', 'Только хост');
    state.firstHalfSec = command.firstHalfSec;
    state.secondHalfSec = command.secondHalfSec;
    const receipt = makeReceipt(state, currentSeat, command, true);
    return { state, receipt, events, turnClosed };
  }

  if (command.type === 'EXTEND') {
    if (state.extendsUsed >= 2) return fail(state, currentSeat, command, 'INVALID_COMMAND', 'Лимит продлений исчерпан');
    state.extendsUsed += 1;
    state.deadlineMs += 30000;
    events.push(pushFeed(state, 'system', `${currentSeat.displayName} продлил ход на 30 сек.`));
    const receipt = makeReceipt(state, currentSeat, command, true);
    return { state, receipt, events, turnClosed };
  }

  if (command.type === 'READY') {
    currentSeat.ready = command.value;
    const receipt = makeReceipt(state, currentSeat, command, true);
    const allReady = state.seatOrder.every((id) => {
      const s = state.seats[id]!;
      return !s.alive || s.ready;
    });
    if (allReady) {
      const closed = closeTurn(state, nowMs);
      state = closed.state;
      events.push(...closed.events);
      turnClosed = true;
    }
    return { state, receipt, events, turnClosed };
  }

  // Ready locks own commands until cancelled
  if (currentSeat.ready) {
    return fail(state, currentSeat, command, 'ALREADY_READY', 'Снимите «Готов» для приказа');
  }

  switch (command.type) {
    case 'MOVE': {
      const unit = state.units[command.unit];
      if (!unit) return fail(state, currentSeat, command, 'NOT_FOUND', 'Отряд не найден');
      if (unit.owner !== actorId) return fail(state, currentSeat, command, 'NOT_OWNER', 'Чужой отряд');
      if (unit.revision !== command.revision) return fail(state, currentSeat, command, 'STALE', 'Состояние отряда устарело');
      if (unit.moves <= 0) return fail(state, currentSeat, command, 'NO_MOVES', 'Нет очков движения');

      const step = computeStepCost(state, unit, [unit.q, unit.r], command.to);
      if (!step.legal) {
        const lower = (step.reason ?? '').toLowerCase();
        const code: ErrorCode =
          lower.includes('заня') || lower.includes('слот') ? 'OCCUPIED' : 'IMPASSABLE';
        return fail(state, currentSeat, command, code, step.reason);
      }

      const maxMoves = getUnitMaxMoves(state, unit);
      let movesLeft: number;
      if (unit.moves < step.cost) {
        // Fresh unit with insufficient max moves may take 1 legal step spending full turn
        if (unit.moves >= maxMoves - 1e-6 && maxMoves < step.cost) {
          movesLeft = 0;
        } else {
          return fail(state, currentSeat, command, 'NO_MOVES', 'Недостаточно очков движения');
        }
      } else {
        movesLeft = floorCents(unit.moves - step.cost);
      }

      // Capture undefended enemy civilian if at war
      const enemyCiv = findCivilianUnitAt(state, command.to[0], command.to[1]);
      if (enemyCiv && enemyCiv.owner !== actorId) {
        const oldOwner = enemyCiv.owner;
        enemyCiv.owner = actorId;
        enemyCiv.moves = 0;
        enemyCiv.revision += 1;
        if (state.seats[oldOwner]) state.seats[oldOwner]!.ready = false;
        events.push(pushFeed(state, 'combat', `${NATION_BY_ID[currentSeat.nation].name} захватил гражданский отряд.`, command.to, [actorId, oldOwner]));
      }

      const fromCoord: [number, number] = [unit.q, unit.r];
      const zocStop = isZoCMove(state, unit, fromCoord, command.to);
      unit.q = command.to[0];
      unit.r = command.to[1];
      unit.moves = zocStop ? 0 : movesLeft;
      unit.movedThisTurn = true;
      unit.skipped = false;
      unit.fortified = false;
      unit.fortifiedTurns = 0;
      unit.autoExplore = false;
      unit.revision += 1;
      if (step.embark) unit.embarked = true;
      if (step.disembark) unit.embarked = false;

      const landTile = state.tiles[tileKey(unit.q, unit.r)];
      if (landTile?.ruins) {
        triggerRuins(state, currentSeat, unit, landTile, events);
      }

      pushVisibilityEvents(state, events, refreshVisibilityAndContacts(state));

      const receipt = makeReceipt(state, currentSeat, command, true, undefined, undefined, { movesLeft: unit.moves });
      return { state, receipt, events, turnClosed };
    }

    case 'ATTACK': {
      const unit = state.units[command.unit];
      if (!unit) return fail(state, currentSeat, command, 'NOT_FOUND', 'Отряд не найден');
      if (unit.owner !== actorId) return fail(state, currentSeat, command, 'NOT_OWNER', 'Чужой отряд');
      if (unit.revision !== command.revision) return fail(state, currentSeat, command, 'STALE', 'Отряд изменился');

      const forecast = computeCombatForecast(state, unit, command.targetKind, command.targetId, nowMs);
      if (!forecast) return fail(state, currentSeat, command, 'NOT_FOUND', 'Цель недоступна');
      const error = combatError(forecast, command);
      if (error) return fail(state, currentSeat, command, error,
        error === 'STALE' ? 'Обстановка изменилась. Выберите цель ещё раз.' : forecast.reason);
      const { targetOwner: targetOwnerId, q: targetQ, r: targetR } = forecast;

      // Apply simultaneous damage
      unit.hp = forecast.attackerHpAfter;
      unit.moves = 0;
      unit.attackedThisTurn = true;
      unit.lastAttackAt = nowMs;
      unit.lastAttackTurn = state.turn;
      unit.skipped = false;
      unit.fortified = false;
      unit.fortifiedTurns = 0;
      unit.autoExplore = false;
      unit.revision += 1;
      if (unit.hp > 0) awardUnitXp(unit, forecast.ranged ? 3 : 5);

      const victimSeat = state.seats[targetOwnerId];
      if (victimSeat) victimSeat.ready = false;

      let captured = false;
      if (command.targetKind === 'unit') {
        const target = state.units[command.targetId]!;
        target.hp = forecast.defenderHpAfter;
        target.revision += 1;
        if (target.hp > 0) awardUnitXp(target, 4);
        if (target.hp <= 0) {
          delete state.units[target.id];
          onUnitKilled(state, currentSeat, events, [targetQ, targetR]);
          events.push(
            pushFeed(
              state,
              'combat',
              `${forecast.attackerName} уничтожил ${forecast.targetName} (-${forecast.attackerDamage} / -${forecast.defenderDamage}).`,
              [targetQ, targetR],
              victimSeat ? [actorId, victimSeat.id] : [actorId],
            ),
          );
          if (!forecast.ranged && unit.hp > 0 && !findCombatUnitAt(state, targetQ, targetR)) {
            advanceAfterCombat(state, unit, targetQ, targetR, events);
            captured = true;
          }
        } else {
          events.push(
            pushFeed(
              state,
              'combat',
              `${forecast.attackerName} атаковал ${forecast.targetName} (-${forecast.attackerDamage} / -${forecast.defenderDamage}).`,
              [targetQ, targetR],
              victimSeat ? [actorId, victimSeat.id] : [actorId],
            ),
          );
        }
      } else {
        const city = state.cities[command.targetId]!;
        city.hp = forecast.defenderHpAfter;
        city.tookDamageThisTurn = true;
        if (city.hp <= 0 && !forecast.ranged && unit.hp > 0) {
          // Capture civilians before elimination removes the defender's remaining units.
          const civilian = findCivilianUnitAt(state, targetQ, targetR);
          if (civilian && civilian.owner === city.owner) {
            civilian.owner = actorId;
            civilian.moves = 0;
            civilian.revision++;
            civilian.autoExplore = false;
          }
          captureCity(state, city, actorId, events);
          advanceAfterCombat(state, unit, targetQ, targetR, events);
          captured = true;
          if (state.seatOrder.filter(id => state.seats[id]?.alive).length === 1) {
            resolveVictoriesAtTurnClose(state, []);
          }
        } else {
          events.push(
            pushFeed(
              state,
              'combat',
              `${forecast.attackerName} осаждает ${city.name} (-${forecast.attackerDamage} HP).`,
              [city.q, city.r],
              [actorId, city.owner],
            ),
          );
        }
      }

      if (unit.hp <= 0) {
        delete state.units[unit.id];
        onUnitKilled(state, victimSeat, events, [unit.q, unit.r]);
      }

      checkGreatPeople(state, events);
      pushVisibilityEvents(state, events, refreshVisibilityAndContacts(state));
      const receipt = makeReceipt(state, currentSeat, command, true, undefined, undefined, {
        combat: {
          attackerHp: Math.max(0, forecast.attackerHpAfter),
          defenderHp: Math.max(0, forecast.defenderHpAfter),
          attackerDamage: forecast.attackerDamage,
          defenderDamage: forecast.defenderDamage,
          captured,
        },
      });
      return { state, receipt, events, turnClosed };
    }

    case 'CITY_SHOT': {
      const city = state.cities[command.city];
      if (!city) return fail(state, currentSeat, command, 'NOT_FOUND', 'Город не найден');
      if (city.owner !== actorId) return fail(state, currentSeat, command, 'NOT_OWNER', 'Чужой город');
      const forecast = computeCombatForecast(state, city, 'unit', command.targetUnit, nowMs);
      if (!forecast) return fail(state, currentSeat, command, 'NOT_FOUND', 'Цель недоступна');
      const error = combatError(forecast, command);
      if (error) return fail(state, currentSeat, command, error,
        error === 'STALE' ? 'Обстановка изменилась. Выберите цель ещё раз.' : forecast.reason);
      const target = state.units[command.targetUnit]!;
      const dmg = forecast.attackerDamage;
      target.hp = forecast.defenderHpAfter;
      target.revision += 1;
      city.lastShotTurn = state.turn;
      city.lastShotAt = nowMs;
      if (state.seats[target.owner]) state.seats[target.owner]!.ready = false;

      if (target.hp <= 0) {
        delete state.units[target.id];
        onUnitKilled(state, currentSeat, events, [target.q, target.r]);
      }
      events.push(
        pushFeed(state, 'combat', `Город ${city.name} обстрелял вражеский отряд (-${dmg} HP).`, [target.q, target.r], [actorId, target.owner]),
      );
      pushVisibilityEvents(state, events, refreshVisibilityAndContacts(state));
      const receipt = makeReceipt(state, currentSeat, command, true, undefined, undefined, {
        combat: { attackerHp: city.hp, defenderHp: target.hp, attackerDamage: dmg, defenderDamage: 0 },
      });
      return { state, receipt, events, turnClosed };
    }

    case 'SKIP': {
      const unit = state.units[command.unit];
      if (!unit) return fail(state, currentSeat, command, 'NOT_FOUND', 'Отряд не найден');
      if (unit.owner !== actorId) return fail(state, currentSeat, command, 'NOT_OWNER', 'Чужой отряд');
      if (unit.revision !== command.revision) return fail(state, currentSeat, command, 'STALE', 'Отряд изменился');
      unit.skipped = true;
      unit.autoExplore = false;
      unit.moves = 0;
      unit.revision += 1;
      const receipt = makeReceipt(state, currentSeat, command, true, undefined, undefined, { movesLeft: 0 });
      return { state, receipt, events, turnClosed };
    }

    case 'FORTIFY': {
      const unit = state.units[command.unit];
      if (!unit) return fail(state, currentSeat, command, 'NOT_FOUND', 'Отряд не найден');
      if (unit.owner !== actorId) return fail(state, currentSeat, command, 'NOT_OWNER', 'Чужой отряд');
      if (unit.revision !== command.revision) return fail(state, currentSeat, command, 'STALE', 'Отряд изменился');
      if (UNIT_TYPES[unit.type].civilian) return fail(state, currentSeat, command, 'INVALID_COMMAND', 'Нельзя укрепить гражданский отряд');
      unit.fortified = true;
      unit.fortifiedTurns = Math.max(1, unit.fortifiedTurns);
      unit.autoExplore = false;
      unit.skipped = true;
      unit.moves = 0;
      unit.revision += 1;
      const receipt = makeReceipt(state, currentSeat, command, true, undefined, undefined, { movesLeft: 0 });
      return { state, receipt, events, turnClosed };
    }

    case 'AUTO_EXPLORE': {
      const unit = state.units[command.unit];
      if (!unit) return fail(state, currentSeat, command, 'NOT_FOUND', 'Отряд не найден');
      if (unit.owner !== actorId) return fail(state, currentSeat, command, 'NOT_OWNER', 'Чужой отряд');
      if (unit.revision !== command.revision) return fail(state, currentSeat, command, 'STALE', 'Отряд изменился');
      unit.autoExplore = command.enabled;
      if (command.enabled) unit.fortified = false;
      unit.revision += 1;
      const receipt = makeReceipt(state, currentSeat, command, true);
      return { state, receipt, events, turnClosed };
    }

    case 'PROMOTE': {
      const unit = state.units[command.unit];
      if (!unit) return fail(state, currentSeat, command, 'NOT_FOUND', 'Отряд не найден');
      if (unit.owner !== actorId) return fail(state, currentSeat, command, 'NOT_OWNER', 'Чужой отряд');
      if (unit.revision !== command.revision) return fail(state, currentSeat, command, 'STALE', 'Отряд изменился');
      if (UNIT_TYPES[unit.type].civilian || unit.promotionsReady <= 0) return fail(state, currentSeat, command, 'REQUIREMENT_NOT_MET', 'Нет доступных повышений');
      const promoDef = PROMOTIONS[command.promotion];
      if (!promoDef) return fail(state, currentSeat, command, 'INVALID_COMMAND', 'Неизвестное повышение');
      unit.promotionsReady -= 1;
      if (command.promotion === 'instant_heal') {
        unit.hp = Math.min(100, unit.hp + 50);
      } else {
        unit.promotions.push(command.promotion);
      }
      unit.revision += 1;
      events.push(pushFeed(state, 'system', `${getUnitDisplayName(unit.type, currentSeat.nation)} получил повышение: «${promoDef.name}».`, [unit.q, unit.r], [actorId]));
      const receipt = makeReceipt(state, currentSeat, command, true);
      return { state, receipt, events, turnClosed };
    }

    case 'DISBAND': {
      const unit = state.units[command.unit];
      if (!unit) return fail(state, currentSeat, command, 'NOT_FOUND', 'Отряд не найден');
      if (unit.owner !== actorId) return fail(state, currentSeat, command, 'NOT_OWNER', 'Чужой отряд');
      if (unit.revision !== command.revision) return fail(state, currentSeat, command, 'STALE', 'Отряд изменился');
      delete state.units[unit.id];
      updateSupplyPenalties(state);
      const receipt = makeReceipt(state, currentSeat, command, true);
      return { state, receipt, events, turnClosed };
    }

    case 'MOVE_PATH': {
      const unit = state.units[command.unit];
      if (!unit) return fail(state, currentSeat, command, 'NOT_FOUND', 'Отряд не найден');
      if (unit.owner !== actorId) return fail(state, currentSeat, command, 'NOT_OWNER', 'Чужой отряд');
      if (unit.revision !== command.revision) return fail(state, currentSeat, command, 'STALE', 'Отряд изменился');
      if (unit.moves <= 0) return fail(state, currentSeat, command, 'NO_MOVES', 'Нет очков движения');

      const path = findUnitPath(state, unit, command.to);
      if (path.length === 0) return fail(state, currentSeat, command, 'IMPASSABLE', 'Путь недоступен');

      let stepped = false;
      for (const targetCoord of path) {
        if (unit.moves <= 0) break;
        const step = computeStepCost(state, unit, [unit.q, unit.r], targetCoord);
        if (!step.legal) break;
        const maxMoves = getUnitMaxMoves(state, unit);
        let movesLeft: number;
        if (unit.moves < step.cost) {
          if (!stepped && unit.moves >= maxMoves - 1e-6 && maxMoves < step.cost) {
            movesLeft = 0;
          } else {
            break;
          }
        } else {
          movesLeft = floorCents(unit.moves - step.cost);
        }
        const zocStop = isZoCMove(state, unit, [unit.q, unit.r], targetCoord);
        const enemyCiv = findCivilianUnitAt(state, targetCoord[0], targetCoord[1]);
        if (enemyCiv && enemyCiv.owner !== actorId) {
          const prevOwner = enemyCiv.owner;
          enemyCiv.owner = actorId;
          enemyCiv.moves = 0;
          enemyCiv.revision += 1;
          events.push(pushFeed(state, 'combat', `${NATION_BY_ID[currentSeat.nation].name} захватил гражданский отряд.`, targetCoord, [actorId, prevOwner]));
        }
        unit.q = targetCoord[0];
        unit.r = targetCoord[1];
        unit.moves = zocStop ? 0 : movesLeft;
        unit.movedThisTurn = true;
        unit.skipped = false;
        unit.fortified = false;
        unit.fortifiedTurns = 0;
        unit.autoExplore = false;
        unit.revision += 1;
        if (step.embark) unit.embarked = true;
        if (step.disembark) unit.embarked = false;
        stepped = true;

        const landTile = state.tiles[tileKey(unit.q, unit.r)];
        if (landTile?.ruins) {
          triggerRuins(state, currentSeat, unit, landTile, events);
          break; // pause on ruins discovery
        }
        if (zocStop) break;
      }

      if (!stepped) return fail(state, currentSeat, command, 'NO_MOVES', 'Невозможно пройти');
      pushVisibilityEvents(state, events, refreshVisibilityAndContacts(state));
      const receipt = makeReceipt(state, currentSeat, command, true, undefined, undefined, { movesLeft: unit.moves });
      return { state, receipt, events, turnClosed };
    }

    case 'BUY_ORDER': {
      const city = state.cities[command.city];
      if (!city || city.owner !== actorId) return fail(state, currentSeat, command, 'NOT_OWNER', 'Чужой город');
      if (command.queueIndex !== undefined) {
        const queued = city.queue[command.queueIndex];
        if (queued?.kind !== command.order.kind || queued.refId !== command.order.refId) {
          return fail(state, currentSeat, command, 'STALE', 'Очередь изменилась. Выберите заказ заново');
        }
      }
      if (command.order.kind !== 'building' && command.order.kind !== 'unit') {
        return fail(state, currentSeat, command, 'INVALID_COMMAND', 'За золото покупаются только здания и отряды');
      }
      const err = validateQueueOrder(state, currentSeat, city, command.order.kind, command.order.refId, true);
      if (err) return fail(state, currentSeat, command, err.code, err.message);
      const meta = getOrderCostAndName(currentSeat, command.order.kind, command.order.refId, state);
      if (!meta) return fail(state, currentSeat, command, 'INVALID_COMMAND', 'Неизвестный объект');
      const goldCost = meta.cost * GOLD_BUY_MULTIPLIER;
      if (currentSeat.gold < goldCost) {
        return fail(state, currentSeat, command, 'NO_FUNDS', `Нужно ${goldCost} золота`);
      }

      if (command.order.kind === 'building') {
        const bId = command.order.refId as BuildingId;
        city.buildings.push(bId);
        if (bId === 'walls') {
          city.maxHp += 40;
          city.hp += 40;
        }
        city.queue = city.queue.filter((q) => !(q.kind === 'building' && q.refId === bId));
        delete city.productionByOrder[`building:${bId}`];
        currentSeat.gold = floorCents(currentSeat.gold - goldCost);
        events.push(pushFeed(state, 'city', `${city.name}: куплено «${meta.name}» за ${goldCost} зол.`, [city.q, city.r], [actorId]));
      } else {
        const uType = command.order.refId as UnitTypeId;
        const spawnTile = findSpawnTileForUnit(state, city, uType);
        if (!spawnTile) return fail(state, currentSeat, command, 'OCCUPIED', 'Нет свободной клетки у города');
        if (uType === 'settler') {
          if (city.population < 2) return fail(state, currentSeat, command, 'REQUIREMENT_NOT_MET', 'Нужно население от 2');
          city.population = Math.max(1, city.population - 1);
          assignWorkersForCity(state, city);
        }
        createUnit(state, actorId, uType, spawnTile[0], spawnTile[1]);
        if (command.queueIndex !== undefined) city.queue.splice(command.queueIndex, 1);
        currentSeat.gold = floorCents(currentSeat.gold - goldCost);
        events.push(pushFeed(state, 'city', `${city.name}: нанят «${meta.name}» за ${goldCost} зол.`, [city.q, city.r], [actorId]));
      }
      const receipt = makeReceipt(state, currentSeat, command, true);
      return { state, receipt, events, turnClosed };
    }

    case 'UPGRADE': {
      const unit = state.units[command.unit];
      if (!unit) return fail(state, currentSeat, command, 'NOT_FOUND', 'Отряд не найден');
      if (unit.owner !== actorId) return fail(state, currentSeat, command, 'NOT_OWNER', 'Чужой отряд');
      if (unit.revision !== command.revision) return fail(state, currentSeat, command, 'STALE', 'Отряд изменился');
      const curDef = UNIT_TYPES[unit.type];
      const nextType = command.targetType as UnitTypeId;
      const nextDef = UNIT_TYPES[nextType];
      if (!nextDef || !curDef.upgradesTo.includes(nextType)) {
        return fail(state, currentSeat, command, 'INVALID_COMMAND', 'Недопустимое улучшение');
      }
      if (nextDef.tech && !currentSeat.techs.includes(nextDef.tech)) {
        return fail(state, currentSeat, command, 'REQUIREMENT_NOT_MET', 'Нужна технология');
      }
      const tile = state.tiles[tileKey(unit.q, unit.r)];
      const onOwn = tile?.ownerCity ? state.cities[tile.ownerCity]?.owner === actorId : false;
      if (!onOwn) return fail(state, currentSeat, command, 'INVALID_COMMAND', 'Только на своей земле');
      const cost = Math.max(0, orderPrice(state, 'unit', nextDef.cost) - orderPrice(state, 'unit', curDef.cost));
      if (currentSeat.gold < cost) return fail(state, currentSeat, command, 'NO_FUNDS', 'Недостаточно золота');
      if (nextDef.resource) {
        const { supply } = getSeatResources(state, actorId);
        if ((supply[nextDef.resource]?.available ?? 0) < 1) {
          return fail(state, currentSeat, command, 'NO_RESOURCE', 'Нет ресурса');
        }
      }
      currentSeat.gold = floorCents(currentSeat.gold - cost);
      unit.type = nextType;
      unit.moves = 0;
      unit.revision += 1;
      events.push(pushFeed(state, 'system', `${getUnitDisplayName(nextType, currentSeat.nation)} улучшен за ${cost} зол.`, [unit.q, unit.r], [actorId]));
      const receipt = makeReceipt(state, currentSeat, command, true);
      return { state, receipt, events, turnClosed };
    }

    case 'FOUND': {
      const unit = state.units[command.unit];
      if (!unit) return fail(state, currentSeat, command, 'NOT_FOUND', 'Поселенец не найден');
      if (unit.owner !== actorId) return fail(state, currentSeat, command, 'NOT_OWNER', 'Чужой отряд');
      if (unit.type !== 'settler') return fail(state, currentSeat, command, 'INVALID_COMMAND', 'Не поселенец');
      if (unit.revision !== command.revision) return fail(state, currentSeat, command, 'STALE', 'Отряд изменился');
      const check = canFoundCityAt(state, actorId, unit.q, unit.r);
      if (!check.ok) return fail(state, currentSeat, command, 'CANNOT_FOUND', check.reason);
      const startProd = currentSeat.course === 'expansion' ? pacedCost(state, 18) : 0;
      const name = nextCityName(state, currentSeat);
      createCity(state, actorId, unit.q, unit.r, false, name, startProd);
      delete state.units[unit.id];
      checkGreatPeople(state, events);
      pushVisibilityEvents(state, events, refreshVisibilityAndContacts(state));
      events.push(pushFeed(state, 'city', `Основан новый город: ${name}.`, [unit.q, unit.r], [actorId]));
      const receipt = makeReceipt(state, currentSeat, command, true);
      return { state, receipt, events, turnClosed };
    }

    case 'BUY_TILE': {
      const city = state.cities[command.city];
      if (!city || city.owner !== actorId) return fail(state, currentSeat, command, 'NOT_OWNER', 'Чужой город');
      const tile = state.tiles[tileKey(command.to[0], command.to[1])];
      if (!tile) return fail(state, currentSeat, command, 'NOT_FOUND', 'Клетка не найдена');
      if (hexDist([city.q, city.r], command.to) > 2) return fail(state, currentSeat, command, 'OUT_OF_RANGE', 'Далеко от города');
      if (tile.ownerCity) {
        const ownerCity = state.cities[tile.ownerCity];
        if (!ownerCity || ownerCity.owner !== actorId) return fail(state, currentSeat, command, 'OCCUPIED', 'Чужая клетка');
        if (ownerCity.q === tile.q && ownerCity.r === tile.r) {
          return fail(state, currentSeat, command, 'INVALID_COMMAND', 'Нельзя передать центр');
        }
        // Free transfer between own cities
        ownerCity.ownedTiles = ownerCity.ownedTiles.filter(([q, r]) => q !== tile.q || r !== tile.r);
        ownerCity.lockedTiles = ownerCity.lockedTiles.filter(([q, r]) => q !== tile.q || r !== tile.r);
        tile.ownerCity = city.id;
        tile.workedByCity = null;
        tile.lockedByCity = null;
        city.ownedTiles.push([tile.q, tile.r]);
        assignWorkersForCity(state, ownerCity);
        assignWorkersForCity(state, city);
        const receipt = makeReceipt(state, currentSeat, command, true);
        return { state, receipt, events, turnClosed };
      }
      const tileCost = getBuyTileCost(currentSeat.nation);
      if (currentSeat.gold < tileCost) return fail(state, currentSeat, command, 'NO_FUNDS', `Нужно ${tileCost} золота`);
      currentSeat.gold = floorCents(currentSeat.gold - tileCost);
      claimTileForCity(state, city, tile.q, tile.r);
      assignWorkersForCity(state, city);
      pushVisibilityEvents(state, events, refreshVisibilityAndContacts(state));
      const receipt = makeReceipt(state, currentSeat, command, true);
      return { state, receipt, events, turnClosed };
    }

    case 'IMPROVE': {
      const tile = state.tiles[tileKey(command.to[0], command.to[1])];
      if (!tile) return fail(state, currentSeat, command, 'NOT_FOUND', 'Клетка не найдена');
      const ownerCity = tile.ownerCity ? state.cities[tile.ownerCity] : undefined;
      if (!ownerCity || ownerCity.owner !== actorId) return fail(state, currentSeat, command, 'NOT_OWNER', 'Только на своей земле');
      const enemyOn = findUnitsAt(state, tile.q, tile.r).some((u) => u.owner !== actorId);
      if (enemyOn) return fail(state, currentSeat, command, 'OCCUPIED', 'Клетка занята врагом');

      if (command.kind === 'road') {
        if (tile.road) return fail(state, currentSeat, command, 'ALREADY_BUILT', 'Дорога уже есть');
        if (!TERRAINS[tile.terrain].passableLand) return fail(state, currentSeat, command, 'IMPASSABLE', 'Нельзя на воде/горах');
        const cost = currentSeat.nation === 'rome' ? ROME_ROAD_COST : ROAD_COST;
        if (currentSeat.gold < cost) return fail(state, currentSeat, command, 'NO_FUNDS', `Нужно ${cost} золота`);
        currentSeat.gold = floorCents(currentSeat.gold - cost);
        tile.road = true;
        const receipt = makeReceipt(state, currentSeat, command, true);
        return { state, receipt, events, turnClosed };
      }

      const impId = TERRAINS[tile.terrain].improvement;
      if (!impId) return fail(state, currentSeat, command, 'INVALID_COMMAND', 'Нельзя улучшить');
      if (tile.improvement === impId) return fail(state, currentSeat, command, 'ALREADY_BUILT', 'Уже улучшено');
      const cost = currentSeat.policies.citizenship >= 2 ? DISCOUNTED_IMPROVEMENT_COST : IMPROVEMENT_COST;
      if (currentSeat.gold < cost) return fail(state, currentSeat, command, 'NO_FUNDS', `Нужно ${cost} золота`);
      currentSeat.gold = floorCents(currentSeat.gold - cost);
      tile.improvement = impId;
      assignWorkersForCity(state, ownerCity);
      updateSupplyPenalties(state);
      const receipt = makeReceipt(state, currentSeat, command, true);
      return { state, receipt, events, turnClosed };
    }

    case 'ASSIGN': {
      const city = state.cities[command.city];
      if (!city || city.owner !== actorId) return fail(state, currentSeat, command, 'NOT_OWNER', 'Чужой город');
      const tile = state.tiles[tileKey(command.to[0], command.to[1])];
      if (!tile || tile.ownerCity !== city.id) return fail(state, currentSeat, command, 'NOT_OWNER', 'Клетка не принадлежит городу');
      if (tile.q === city.q && tile.r === city.r) return fail(state, currentSeat, command, 'INVALID_COMMAND', 'Центр всегда работает');
      if (command.locked) {
        if (!city.lockedTiles.some(([q, r]) => q === tile.q && r === tile.r)) {
          if (city.lockedTiles.length >= city.population) city.lockedTiles.shift();
          city.lockedTiles.push([tile.q, tile.r]);
          tile.lockedByCity = city.id;
        }
      } else {
        city.lockedTiles = city.lockedTiles.filter(([q, r]) => q !== tile.q || r !== tile.r);
        if (tile.lockedByCity === city.id) tile.lockedByCity = null;
      }
      assignWorkersForCity(state, city);
      const receipt = makeReceipt(state, currentSeat, command, true);
      return { state, receipt, events, turnClosed };
    }

    case 'QUEUE': {
      const city = state.cities[command.city];
      if (!city || city.owner !== actorId) return fail(state, currentSeat, command, 'NOT_OWNER', 'Чужой город');
      if (command.action === 'add' || command.action === 'replace') {
        const order = command.order;
        if (!order) return fail(state, currentSeat, command, 'INVALID_COMMAND', 'Нет заказа');
        if (command.action === 'add' && city.queue.length >= MAX_QUEUE_LENGTH) {
          return fail(state, currentSeat, command, 'QUEUE_FULL', 'Очередь заполнена (макс. 5)');
        }
        const checkErr = validateQueueOrder(state, currentSeat, city, order.kind, order.refId);
        if (checkErr) return fail(state, currentSeat, command, checkErr.code, checkErr.message);
        if (command.action === 'replace') {
          city.queue = [{ kind: order.kind, refId: order.refId }];
        } else {
          city.queue.push({ kind: order.kind, refId: order.refId });
        }
      } else if (command.action === 'remove') {
        const idx = command.index ?? 0;
        if (idx >= 0 && idx < city.queue.length) city.queue.splice(idx, 1);
      } else if (command.action === 'move_up') {
        const idx = command.index ?? 0;
        if (idx > 0 && idx < city.queue.length) {
          const [item] = city.queue.splice(idx, 1);
          city.queue.splice(idx - 1, 0, item!);
        }
      } else if (command.action === 'move_down') {
        const idx = command.index ?? 0;
        if (idx >= 0 && idx < city.queue.length - 1) {
          const [item] = city.queue.splice(idx, 1);
          city.queue.splice(idx + 1, 0, item!);
        }
      }
      const receipt = makeReceipt(state, currentSeat, command, true);
      return { state, receipt, events, turnClosed };
    }

    case 'PROFILE': {
      if (command.allCities) {
        for (const c of Object.values(state.cities)) {
          if (c.owner === actorId) {
            c.profile = command.profile;
            assignWorkersForCity(state, c);
          }
        }
      } else if (command.city) {
        const c = state.cities[command.city];
        if (!c || c.owner !== actorId) return fail(state, currentSeat, command, 'NOT_OWNER', 'Чужой город');
        c.profile = command.profile;
        assignWorkersForCity(state, c);
      }
      const receipt = makeReceipt(state, currentSeat, command, true);
      return { state, receipt, events, turnClosed };
    }

    case 'RESEARCH': {
      const techId = command.tech as TechId;
      const def = TECH_BY_ID[techId];
      if (!def) return fail(state, currentSeat, command, 'INVALID_COMMAND', 'Неизвестная технология');
      if (currentSeat.techs.includes(techId)) return fail(state, currentSeat, command, 'ALREADY_BUILT', 'Уже изучено');
      if (def.era > currentSeat.era) return fail(state, currentSeat, command, 'REQUIREMENT_NOT_MET', 'Эпоха не открыта');
      currentSeat.currentTech = techId;
      const receipt = makeReceipt(state, currentSeat, command, true);
      return { state, receipt, events, turnClosed };
    }

    case 'COURSE': {
      if (currentSeat.course) return fail(state, currentSeat, command, 'ALREADY_BUILT', 'Курс уже выбран');
      currentSeat.course = command.course;
      events.push(
        pushFeed(state, 'system', `Избран курс развития: «${command.course === 'tradition' ? 'Традиция' : 'Экспансия'}».`, undefined, [actorId]),
      );
      const receipt = makeReceipt(state, currentSeat, command, true);
      return { state, receipt, events, turnClosed };
    }

    case 'POLICY': {
      const branch = command.branch as PolicyBranchId;
      if (!POLICY_BRANCH_BY_ID[branch]) return fail(state, currentSeat, command, 'INVALID_COMMAND', 'Неизвестная ветка');
      const curTier = currentSeat.policies[branch] ?? 0;
      if (curTier >= 3) return fail(state, currentSeat, command, 'ALREADY_BUILT', 'Ветка завершена');
      const cost = getNextPolicyCost(currentSeat, state);
      if (currentSeat.cultureStored < cost) return fail(state, currentSeat, command, 'NO_FUNDS', `Нужно ${cost} культуры`);
      currentSeat.cultureStored = floorCents(currentSeat.cultureStored - cost);
      currentSeat.policies[branch] = curTier + 1;
      currentSeat.policiesBoughtCount += 1;
      events.push(
        pushFeed(state, 'system', `Открыта черта: «${POLICY_BRANCH_BY_ID[branch].name}» ${['I', 'II', 'III'][curTier]}.`, undefined, [actorId]),
      );
      const receipt = makeReceipt(state, currentSeat, command, true);
      return { state, receipt, events, turnClosed };
    }

    case 'WAR': {
      if (command.targetSeat === actorId) return fail(state, currentSeat, command, 'INVALID_COMMAND', 'Нельзя себе');
      const target = state.seats[command.targetSeat];
      if (!target || !target.alive) return fail(state, currentSeat, command, 'NOT_FOUND', 'Держава не найдена');
      const rel = getRelation(state, actorId, command.targetSeat);
      if (rel.status === 'war') return fail(state, currentSeat, command, 'ALREADY_AT_WAR', 'Уже война');
      if (rel.truceUntilTurn >= state.turn) return fail(state, currentSeat, command, 'PEACE_TRUCE', 'Действует перемирие');
      if (rel.nonAggressionUntilTurn >= state.turn) return fail(state, currentSeat, command, 'NON_AGGRESSION', 'Договор о ненападении');
      clearRelationsOnWar(state, actorId, command.targetSeat);
      target.ready = false;
      events.push(
        pushFeed(
          state,
          'diplomacy',
          `${NATION_BY_ID[currentSeat.nation].name} объявил войну державе ${NATION_BY_ID[target.nation].name}!`,
        ),
      );
      const receipt = makeReceipt(state, currentSeat, command, true);
      return { state, receipt, events, turnClosed };
    }

    case 'PEACE': {
      const target = state.seats[command.targetSeat];
      if (!target || !target.alive) return fail(state, currentSeat, command, 'NOT_FOUND', 'Держава не найдена');
      const rel = getRelation(state, actorId, command.targetSeat);
      if (rel.status !== 'war') return fail(state, currentSeat, command, 'INVALID_COMMAND', 'Нет войны');
      // Create peace proposal (auto-accepted if bot is losing or via DEAL accept)
      const dealId = nextId(state, 'd');
      state.deals[dealId] = {
        id: dealId,
        kind: 'peace',
        fromSeat: actorId,
        toSeat: command.targetSeat,
        state: 'pending',
        expiresAfterTurn: state.turn + 1,
      };
      events.push(
        pushFeed(
          state,
          'diplomacy',
          `${NATION_BY_ID[currentSeat.nation].name} предложил мир державе ${NATION_BY_ID[target.nation].name}.`,
          undefined,
          [actorId, target.id],
        ),
      );
      const receipt = makeReceipt(state, currentSeat, command, true);
      return { state, receipt, events, turnClosed };
    }

    case 'DEAL': {
      if (command.action === 'propose') {
        if (!command.targetSeat || !command.kind) return fail(state, currentSeat, command, 'INVALID_COMMAND', 'Неполный договор');
        const target = state.seats[command.targetSeat];
        if (!target || !target.alive) return fail(state, currentSeat, command, 'NOT_FOUND', 'Держава не найдена');
        const activeOffers = Object.values(state.deals).filter(
          (d) => d.fromSeat === actorId && d.toSeat === command.targetSeat && d.state === 'pending',
        ).length;
        if (activeOffers >= 3) return fail(state, currentSeat, command, 'DEAL_LIMIT', 'Лимит 3 предложений');
        if (command.kind === 'trade_route') {
          if (!currentSeat.techs.includes('trade')) return fail(state, currentSeat, command, 'REQUIREMENT_NOT_MET', 'Нужна Торговля');
          if (getActiveTradeRoutesForSeat(state, actorId) >= getMaxTradeRoutesForSeat(currentSeat)) {
            return fail(state, currentSeat, command, 'DEAL_LIMIT', 'Лимит торговых маршрутов');
          }
          const fc = command.fromCity ? state.cities[command.fromCity] : undefined;
          const tc = command.toCity ? state.cities[command.toCity] : undefined;
          if (!fc || !tc || fc.owner !== actorId || tc.owner !== command.targetSeat) {
            return fail(state, currentSeat, command, 'INVALID_COMMAND', 'Выберите города');
          }
          if (hexDist([fc.q, fc.r], [tc.q, tc.r]) > 12) return fail(state, currentSeat, command, 'OUT_OF_RANGE', 'Дистанция > 12');
        }
        const dealId = nextId(state, 'd');
        state.deals[dealId] = {
          id: dealId,
          kind: command.kind,
          fromSeat: actorId,
          toSeat: command.targetSeat,
          state: 'pending',
          expiresAfterTurn: state.turn + 1,
          ...(command.giveGold ? { giveGold: command.giveGold } : {}),
          ...(command.wantGold ? { wantGold: command.wantGold } : {}),
          ...(command.giveResource ? { giveResource: command.giveResource } : {}),
          ...(command.wantResource ? { wantResource: command.wantResource } : {}),
          ...(command.fromCity ? { fromCity: command.fromCity } : {}),
          ...(command.toCity ? { toCity: command.toCity } : {}),
        };
        const receipt = makeReceipt(state, currentSeat, command, true);
        return { state, receipt, events, turnClosed };
      }

      const deal = command.dealId ? state.deals[command.dealId] : undefined;
      if (!deal || deal.state !== 'pending') return fail(state, currentSeat, command, 'NOT_FOUND', 'Предложение не найдено');

      if (command.action === 'reject' || command.action === 'cancel') {
        if (deal.toSeat !== actorId && deal.fromSeat !== actorId) return fail(state, currentSeat, command, 'UNAUTHORIZED', 'Чужое предложение');
        deal.state = 'cancelled';
        const receipt = makeReceipt(state, currentSeat, command, true);
        return { state, receipt, events, turnClosed };
      }

      if (command.action === 'accept') {
        if (deal.toSeat !== actorId) return fail(state, currentSeat, command, 'UNAUTHORIZED', 'Не вам адресовано');
        const fromSeat = state.seats[deal.fromSeat]!;
        const toSeat = state.seats[deal.toSeat]!;

        if (deal.giveGold && fromSeat.gold < deal.giveGold) return fail(state, currentSeat, command, 'NO_FUNDS', 'У партнёра нет золота');
        if (deal.wantGold && toSeat.gold < deal.wantGold) return fail(state, currentSeat, command, 'NO_FUNDS', 'Недостаточно золота');

        if (deal.kind === 'exchange') {
          if (deal.giveResource && !hasFreeResource(state, fromSeat.id, deal.giveResource as ResourceId)) {
            return fail(state, currentSeat, command, 'NO_RESOURCE', 'Ресурс партнёра занят');
          }
          if (deal.wantResource && !hasFreeResource(state, toSeat.id, deal.wantResource as ResourceId)) {
            return fail(state, currentSeat, command, 'NO_RESOURCE', 'Ресурс занят');
          }
          if (deal.giveGold) {
            fromSeat.gold = floorCents(fromSeat.gold - deal.giveGold);
            toSeat.gold = floorCents(toSeat.gold + deal.giveGold);
          }
          if (deal.wantGold) {
            toSeat.gold = floorCents(toSeat.gold - deal.wantGold);
            fromSeat.gold = floorCents(fromSeat.gold + deal.wantGold);
          }
        } else if (deal.kind === 'peace') {
          const rk = relationKey(fromSeat.id, toSeat.id);
          state.relations[rk] = {
            status: 'peace',
            truceUntilTurn: state.turn + 3,
            openBordersUntilTurn: 0,
            nonAggressionUntilTurn: 0,
          };
          events.push(pushFeed(state, 'diplomacy', `${NATION_BY_ID[fromSeat.nation].name} и ${NATION_BY_ID[toSeat.nation].name} заключили мир.`));
        } else if (deal.kind === 'open_borders') {
          const rk = relationKey(fromSeat.id, toSeat.id);
          const rel = state.relations[rk] ?? { status: 'peace' as const, truceUntilTurn: 0, openBordersUntilTurn: 0, nonAggressionUntilTurn: 0 };
          rel.openBordersUntilTurn = state.turn + 5;
          state.relations[rk] = rel;
        } else if (deal.kind === 'non_aggression') {
          const rk = relationKey(fromSeat.id, toSeat.id);
          const rel = state.relations[rk] ?? { status: 'peace' as const, truceUntilTurn: 0, openBordersUntilTurn: 0, nonAggressionUntilTurn: 0 };
          rel.nonAggressionUntilTurn = state.turn + 5;
          state.relations[rk] = rel;
        }

        deal.state = 'active';
        deal.acceptedTurn = state.turn;
        deal.expiresAfterTurn = state.turn + (deal.kind === 'peace' ? 3 : 5);
        updateSupplyPenalties(state);
        const receipt = makeReceipt(state, currentSeat, command, true);
        return { state, receipt, events, turnClosed };
      }

      return fail(state, currentSeat, command, 'INVALID_COMMAND', 'Неизвестное действие');
    }

    default:
      return fail(state, currentSeat, command, 'INVALID_COMMAND', 'Неизвестная команда');
  }
}

function hasFreeResource(state: MatchState, seatId: string, res: ResourceId): boolean {
  const { luxuries, supply } = getSeatResources(state, seatId);
  if (supply[res]) return supply[res]!.available >= 1;
  return (luxuries[res] ?? 0) >= 1;
}

function validateQueueOrder(
  state: MatchState,
  seat: SeatState,
  city: CityState,
  kind: 'building' | 'unit' | 'wonder' | 'project',
  refId: string,
  buying = false,
): { code: ErrorCode; message: string } | null {
  if (kind === 'building') {
    const def = BUILDING_BY_ID[refId as BuildingId];
    if (!def) return { code: 'INVALID_COMMAND', message: 'Неизвестное здание' };
    if (city.buildings.includes(def.id)) return { code: 'ALREADY_BUILT', message: 'Уже построено' };
    if (!buying && city.queue.some((q) => q.kind === 'building' && q.refId === def.id)) return { code: 'ALREADY_BUILT', message: 'Уже в очереди' };
    if (def.tech && !seat.techs.includes(def.tech)) return { code: 'REQUIREMENT_NOT_MET', message: 'Нужна технология' };
    if (def.requiresBuilding && !city.buildings.includes(def.requiresBuilding)) return { code: 'REQUIREMENT_NOT_MET', message: 'Нужно предыдущее здание' };
    if (def.coastalOnly && !isCoastalCity(state, city.q, city.r)) return { code: 'REQUIREMENT_NOT_MET', message: 'Нужно побережье' };
    return null;
  }
  if (kind === 'unit') {
    const def = UNIT_TYPES[refId as UnitTypeId];
    if (!def) return { code: 'INVALID_COMMAND', message: 'Неизвестный отряд' };
    if (def.tech && !seat.techs.includes(def.tech)) return { code: 'REQUIREMENT_NOT_MET', message: 'Нужна технология' };
    if (def.coastalOnly && !isCoastalCity(state, city.q, city.r)) return { code: 'REQUIREMENT_NOT_MET', message: 'Нужно побережье' };
    if (def.resource) {
      const { supply } = getSeatResources(state, seat.id);
      if ((supply[def.resource]?.available ?? 0) < 1) return { code: 'NO_RESOURCE', message: 'Не хватает снабжения' };
    }
    return null;
  }
  if (kind === 'wonder') {
    const def = WONDER_BY_ID[refId as WonderId];
    if (!def) return { code: 'INVALID_COMMAND', message: 'Неизвестное чудо' };
    if (state.wondersTaken[def.id]) return { code: 'ALREADY_BUILT', message: 'Чудо уже построено' };
    if (seat.era < def.era) return { code: 'REQUIREMENT_NOT_MET', message: 'Эпоха не открыта' };
    return null;
  }
  if (kind === 'project') {
    const def = PROJECT_BY_ID[refId as ProjectId];
    if (!def) return { code: 'INVALID_COMMAND', message: 'Неизвестный проект' };
    const enabled = def.id === 'world_fair' ? state.modifiers?.victoryCulture : state.modifiers?.victoryScience;
    if (enabled === false) return { code: 'REQUIREMENT_NOT_MET', message: 'Этот путь к победе отключён' };
    if (Object.values(state.cities).some(c => c.owner === seat.id &&
      c.queue.some(q => q.kind === 'project' && q.refId === def.id))) {
      return { code: 'ALREADY_BUILT', message: 'Проект уже в очереди' };
    }
    for (const t of def.techs) {
      if (!seat.techs.includes(t)) return { code: 'REQUIREMENT_NOT_MET', message: 'Нужна технология' };
    }
    if (def.requiresSpaceport && !seat.spaceportCityId) {
      return { code: 'REQUIREMENT_NOT_MET', message: 'Сначала постройте космодром' };
    }
    if (def.requiresBranches && countFinishedBranches(state, seat.id) < def.requiresBranches) {
      return { code: 'REQUIREMENT_NOT_MET', message: 'Нужно завершить 2 ветки' };
    }
    if (def.id === 'spaceport' && seat.spaceportCityId) return { code: 'ALREADY_BUILT', message: 'Космодром уже есть' };
    if (def.id === 'world_fair' && seat.worldFairCityId) return { code: 'ALREADY_BUILT', message: 'Выставка уже есть' };
    if (def.id.startsWith('module_') && seat.modulesDone.includes(def.id)) {
      return { code: 'ALREADY_BUILT', message: 'Модуль уже готов' };
    }
    return null;
  }
  return { code: 'INVALID_COMMAND', message: 'Неверный тип заказа' };
}

export function getRNGSample(seed: string): number {
  return createRng(seed)();
}
