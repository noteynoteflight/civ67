import { z } from 'zod';

export type ErrorCode =
  | 'INVALID_COMMAND'
  | 'UNAUTHORIZED'
  | 'WRONG_PHASE'
  | 'TURN_CLOSED'
  | 'ID_CONFLICT'
  | 'NOT_FOUND'
  | 'NOT_OWNER'
  | 'NOT_VISIBLE'
  | 'STALE'
  | 'OCCUPIED'
  | 'NO_MOVES'
  | 'NO_FUNDS'
  | 'COOLDOWN'
  | 'IMPASSABLE'
  | 'OUT_OF_RANGE'
  | 'NO_WAR'
  | 'PEACE_TRUCE'
  | 'NON_AGGRESSION'
  | 'ALREADY_AT_WAR'
  | 'CANNOT_FOUND'
  | 'QUEUE_FULL'
  | 'REQUIREMENT_NOT_MET'
  | 'ALREADY_BUILT'
  | 'NO_RESOURCE'
  | 'DEAL_LIMIT'
  | 'RATE_LIMITED'
  | 'OBSERVER_LOCKED'
  | 'SEAT_TAKEN'
  | 'ALREADY_READY';

export const CoordSchema = z.tuple([z.number().int(), z.number().int()]);
export type Coord = z.infer<typeof CoordSchema>;

const BaseCommandFields = {
  id: z.string().min(1).max(64),
  turn: z.number().int().min(1),
};

export const OrderKindSchema = z.enum(['building', 'unit', 'wonder', 'project']);
export type OrderKind = z.infer<typeof OrderKindSchema>;

export const QueueOrderSchema = z.object({
  kind: OrderKindSchema,
  refId: z.string().min(1).max(40),
});
export type QueueOrder = z.infer<typeof QueueOrderSchema>;

export const CommandSchema = z.discriminatedUnion('type', [
  z.object({
    ...BaseCommandFields,
    type: z.literal('READY'),
    value: z.boolean(),
  }),
  z.object({
    ...BaseCommandFields,
    type: z.literal('MOVE'),
    unit: z.string().min(1).max(40),
    revision: z.number().int().min(0),
    to: CoordSchema,
  }),
  z.object({
    ...BaseCommandFields,
    type: z.literal('ATTACK'),
    unit: z.string().min(1).max(40),
    revision: z.number().int().min(0),
    targetKind: z.enum(['unit', 'city']),
    targetId: z.string().min(1).max(40),
    targetRevision: z.number().int().min(0),
    forecastKey: z.string().min(1).max(300).optional(),
  }),
  z.object({
    ...BaseCommandFields,
    type: z.literal('CITY_SHOT'),
    city: z.string().min(1).max(40),
    targetUnit: z.string().min(1).max(40),
    targetRevision: z.number().int().min(0),
    forecastKey: z.string().min(1).max(300).optional(),
  }),
  z.object({
    ...BaseCommandFields,
    type: z.literal('SKIP'),
    unit: z.string().min(1).max(40),
    revision: z.number().int().min(0),
  }),
  z.object({
    ...BaseCommandFields,
    type: z.literal('FORTIFY'),
    unit: z.string().min(1).max(40),
    revision: z.number().int().min(0),
  }),
  z.object({
    ...BaseCommandFields,
    type: z.literal('AUTO_EXPLORE'),
    unit: z.string().min(1).max(40),
    revision: z.number().int().min(0),
    enabled: z.boolean(),
  }),
  z.object({
    ...BaseCommandFields,
    type: z.literal('PROMOTE'),
    unit: z.string().min(1).max(40),
    revision: z.number().int().min(0),
    promotion: z.enum(['assault', 'entrench', 'instant_heal']),
  }),
  z.object({
    ...BaseCommandFields,
    type: z.literal('DISBAND'),
    unit: z.string().min(1).max(40),
    revision: z.number().int().min(0),
  }),
  z.object({
    ...BaseCommandFields,
    type: z.literal('MOVE_PATH'),
    unit: z.string().min(1).max(40),
    revision: z.number().int().min(0),
    to: CoordSchema,
  }),
  z.object({
    ...BaseCommandFields,
    type: z.literal('BUY_ORDER'),
    city: z.string().min(1).max(40),
    order: QueueOrderSchema,
    queueIndex: z.number().int().min(0).max(4).optional(),
  }),
  z.object({
    ...BaseCommandFields,
    type: z.literal('UPGRADE'),
    unit: z.string().min(1).max(40),
    revision: z.number().int().min(0),
    targetType: z.string().min(1).max(32),
  }),
  z.object({
    ...BaseCommandFields,
    type: z.literal('FOUND'),
    unit: z.string().min(1).max(40),
    revision: z.number().int().min(0),
  }),
  z.object({
    ...BaseCommandFields,
    type: z.literal('BUY_TILE'),
    city: z.string().min(1).max(40),
    to: CoordSchema,
  }),
  z.object({
    ...BaseCommandFields,
    type: z.literal('IMPROVE'),
    to: CoordSchema,
    kind: z.enum(['improvement', 'road']),
  }),
  z.object({
    ...BaseCommandFields,
    type: z.literal('ASSIGN'),
    city: z.string().min(1).max(40),
    to: CoordSchema,
    locked: z.boolean(),
  }),
  z.object({
    ...BaseCommandFields,
    type: z.literal('QUEUE'),
    city: z.string().min(1).max(40),
    action: z.enum(['add', 'remove', 'move_up', 'move_down', 'replace']),
    order: QueueOrderSchema.optional(),
    index: z.number().int().min(0).max(4).optional(),
  }),
  z.object({
    ...BaseCommandFields,
    type: z.literal('PROFILE'),
    city: z.string().min(1).max(40).optional(),
    allCities: z.boolean().optional(),
    profile: z.enum(['growth', 'production', 'science', 'trade', 'defense', 'balance']),
  }),
  z.object({
    ...BaseCommandFields,
    type: z.literal('RESEARCH'),
    tech: z.string().min(1).max(32),
  }),
  z.object({
    ...BaseCommandFields,
    type: z.literal('COURSE'),
    course: z.enum(['tradition', 'expansion']),
  }),
  z.object({
    ...BaseCommandFields,
    type: z.literal('POLICY'),
    branch: z.enum(['enlightenment', 'art', 'citizenship', 'warfare', 'exchange']),
  }),
  z.object({
    ...BaseCommandFields,
    type: z.literal('WAR'),
    targetSeat: z.string().min(1).max(40),
  }),
  z.object({
    ...BaseCommandFields,
    type: z.literal('PEACE'),
    targetSeat: z.string().min(1).max(40),
  }),
  z.object({
    ...BaseCommandFields,
    type: z.literal('DEAL'),
    action: z.enum(['propose', 'accept', 'reject', 'cancel']),
    dealId: z.string().min(1).max(40).optional(),
    targetSeat: z.string().min(1).max(40).optional(),
    kind: z.enum(['exchange', 'trade_route', 'open_borders', 'non_aggression', 'peace']).optional(),
    giveGold: z.number().int().min(0).max(10000).optional(),
    wantGold: z.number().int().min(0).max(10000).optional(),
    giveResource: z.string().min(1).max(24).optional(),
    wantResource: z.string().min(1).max(24).optional(),
    fromCity: z.string().min(1).max(40).optional(),
    toCity: z.string().min(1).max(40).optional(),
  }),
  z.object({
    ...BaseCommandFields,
    type: z.literal('CHAT'),
    channel: z.enum(['global', 'private']),
    targetSeat: z.string().min(1).max(40).optional(),
    text: z.string().min(1).max(280),
  }),
  z.object({
    ...BaseCommandFields,
    type: z.literal('EXTEND'),
  }),
  z.object({
    ...BaseCommandFields,
    type: z.literal('TIMER'),
    firstHalfSec: z.number().int().min(15).max(300),
    secondHalfSec: z.number().int().min(15).max(300),
  }),
  z.object({
    ...BaseCommandFields,
    type: z.literal('PAUSE'),
    paused: z.boolean(),
  }),
  z.object({
    ...BaseCommandFields,
    type: z.literal('TAKE_BOT'),
    targetSeat: z.string().min(1).max(40),
  }),
  z.object({
    ...BaseCommandFields,
    type: z.literal('OBSERVE'),
  }),
]);

export type Command = z.infer<typeof CommandSchema>;
export type Order<T extends Command = Command> = T extends Command ? Omit<T, 'id' | 'turn'> : never;

export interface Receipt {
  id: string;
  ok: boolean;
  seq: number;
  error?: ErrorCode;
  message?: string;
  movesLeft?: number;
  combat?: {
    attackerHp: number;
    defenderHp: number;
    attackerDamage: number;
    defenderDamage: number;
    captured?: boolean;
  };
}

export interface CombatForecast {
  attackerKind: 'unit' | 'city';
  targetRevision: number;
  targetOwner: string;
  q: number;
  r: number;
  // Stable across unrelated commands and clock ticks. Only the server computes it.
  forecastKey: string;
  blockedBy?: 'civilian' | 'embarked' | 'peace' | 'range' | 'moves' | 'turn' | 'cooldown' | 'siege';
  attackerTerritory: boolean;
  defenderTerritory: boolean;
  attackerUnsupplied: boolean;
  defenderUnsupplied: boolean;
  attackerId: string;
  attackerName: string;
  targetKind: 'unit' | 'city';
  targetId: string;
  targetName: string;
  attackerDamage: number;
  defenderDamage: number;
  attackerHpAfter: number;
  defenderHpAfter: number;
  attackerStrength: number;
  defenderStrength: number;
  terrainLabel: string;
  terrainBonusPct: number;
  riverPenalty: boolean;
  garrisonBonus: boolean;
  flankingBonusPct: number;
  fortifyBonusPct: number;
  attackerPromoPct: number;
  defenderPromoPct: number;
  ranged: boolean;
  siegeBonus: boolean;
  canAttack: boolean;
  cooldownLeftMs: number;
  reason?: string;
}

export interface TileView {
  q: number;
  r: number;
  state: 'hidden' | 'explored' | 'visible';
  terrain?: string;
  rivers?: number[]; // bit/direction indices 0..5 with river on edge
  resource?: string | null;
  improvement?: string | null;
  road?: boolean;
  ruins?: boolean;
  naturalWonder?: string | null;
  ownerSeat?: string | null;
  ownerCity?: string | null;
  workedByCity?: string | null;
  lockedByCity?: string | null;
  city?: {
    id: string;
    name: string;
    owner: string;
    population: number;
    hp: number;
    maxHp: number;
    isCapital: boolean;
    originalCapitalOf: string | null;
    hasWalls: boolean;
    hasSpaceport: boolean;
    hasWorldFair: boolean;
    wonders: string[];
    seenTurn: number;
    canShoot?: boolean;
    strength?: number;
    turnsToGrow?: number;
    buildingName?: string | null;
    buildingTurnsLeft?: number | null;
  } | null;
}

export interface UnitView {
  id: string;
  owner: string;
  type: string;
  displayName: string;
  q: number;
  r: number;
  hp: number;
  moves: number;
  maxMoves: number;
  revision: number;
  civilian: boolean;
  naval: boolean;
  siege: boolean;
  range: number;
  melee: number;
  ranged: number;
  skipped: boolean;
  fortified: boolean;
  fortifiedTurns: number;
  autoExplore: boolean;
  xp: number;
  nextPromoXp: number;
  /** Local legality only, for your own settler's current tile. */
  foundBlockedReason?: string;
  promotionsReady: number;
  promotions: string[];
  embarked: boolean;
  lastAttackAt: number;
  lastAttackTurn: number;
  cooldownLeftMs: number;
  supplyPenalty: boolean;
}

export interface CityDetailView {
  id: string;
  name: string;
  owner: string;
  q: number;
  r: number;
  foundedTurn: number;
  isCapital: boolean;
  originalCapitalOf: string | null;
  population: number;
  hp: number;
  maxHp: number;
  foodStored: number;
  foodNeeded: number;
  cultureStored: number;
  cultureNeeded: number;
  netFood: number;
  netProduction: number;
  netGold: number;
  netScience: number;
  netCulture: number;
  profile: string;
  buildings: string[];
  wonders: string[];
  projectsCompleted: string[];
  queue: {
    kind: OrderKind;
    refId: string;
    name: string;
    cost: number;
    invested: number;
    turnsLeft: number;
  }[];
  productionByOrder: Record<string, number>;
  productionRates: Record<OrderKind | 'settler', number>;
  autoBuilding: { kind: OrderKind; refId: string; name: string; cost: number; turnsLeft: number } | null;
  workedTiles: Coord[];
  lockedTiles: Coord[];
  ownedTiles: Coord[];
  canShoot: boolean;
  lastShotTurn: number;
  cooldownLeftMs: number;
  strength: number;
  hasGarrison: boolean;
  capturedCooldown: number;
}

export interface DealView {
  id: string;
  kind: 'exchange' | 'trade_route' | 'open_borders' | 'non_aggression' | 'peace';
  fromSeat: string;
  toSeat: string;
  state: 'pending' | 'active' | 'expired' | 'cancelled';
  acceptedTurn?: number;
  expiresAfterTurn?: number;
  giveGold?: number;
  wantGold?: number;
  giveResource?: string;
  wantResource?: string;
  fromCity?: string;
  toCity?: string;
}

export interface SeatSummaryView {
  id: string;
  displayName: string;
  nation: string;
  controller: 'human' | 'bot';
  originallyBot: boolean;
  connected: boolean;
  ready: boolean;
  alive: boolean;
  met: boolean;
  relation: 'self' | 'peace' | 'war';
  truceTurns: number;
  openBordersTurns: number;
  nonAggressionTurns: number;
  cityCount: number;
  capitalsHeld: number;
  score: number;
  techCount: number;
  wonderCount: number;
  branchesDone: number;
  spaceportBuilt: boolean;
  modulesDone: number;
  worldFairBuilt: boolean;
}

export interface VictoryClaimView {
  seatId: string;
  nation: string;
  kind: 'science' | 'culture' | 'conquest';
  cityName: string;
  cityCoord: Coord;
  claimedTurn: number;
  winOnTurn: number;
}

export interface ChatMessageView {
  id: string;
  turn: number;
  channel: 'global' | 'private';
  fromSeat: string;
  toSeat?: string;
  text: string;
  timestamp: number;
}

export interface FeedEntryView {
  id: string;
  turn: number;
  kind: 'combat' | 'wonder' | 'great_person' | 'victory' | 'diplomacy' | 'city' | 'system';
  text: string;
  coord?: Coord;
}

export interface ScoreBreakdown {
  seatId: string;
  nation: string;
  displayName: string;
  population: number;
  cities: number;
  techs: number;
  policies: number;
  wonders: number;
  foreignCapitals: number;
  greatPeople: number;
  happiness: number;
  gold: number;
  total: number;
  history: { turn: number; cities: number; science: number; score: number }[];
}

export interface PlayerView {
  matchId: string;
  mapType: MapType;
  rulesVersion: number;
  seq: number;
  serverTimeMs: number;
  turn: number;
  maxTurns: number;
  phase: 'lobby' | 'loading' | 'active' | 'paused' | 'ended';
  deadlineMs: number;
  timeRemainingMs: number;
  paused: boolean;
  extendsUsed: number;
  firstHalfSec: number;
  secondHalfSec: number;
  hostSeatId: string;
  mySeatId: string;
  victoryOptions: { science: boolean; culture: boolean; conquest: boolean };
  observing: boolean;
  canTakeBot: boolean;
  mapWidth: number;
  mapHeight: number;
  seed: string;
  self: {
    nation: string;
    gold: number;
    goldPerTurn: number;
    scienceStored: number;
    sciencePerTurn: number;
    cultureStored: number;
    culturePerTurn: number;
    happiness: number;
    happinessBreakdown: {
      base: number;
      luxuries: number;
      buildings: number;
      traits: number;
      populationPenalty: number;
      occupationPenalty: number;
    };
    currentTech: string | null;
    techProgress: Record<string, number>;
    techCosts: Record<string, number>;
    techs: string[];
    era: number;
    course: 'tradition' | 'expansion' | null;
    policies: Record<string, number>; // branchId -> tier 0..3
    nextPolicyCost: number;
    supply: Record<string, { total: number; used: number; available: number }>;
    luxuries: Record<string, number>;
    tradeRoutesUsed: number;
    tradeRoutesMax: number;
    wondersBuilt: string[];
    spaceportCityId: string | null;
    modulesDone: string[];
    worldFairCityId: string | null;
    greatPeople: string[];
    kills: number;
    ready: boolean;
    alive: boolean;
    takenBotOnce: boolean;
    freeUnitsCount: number;
    promotionsReadyCount: number;
    goldenAgeTurns: number;
    goldenAgePoints: number;
    goldenAgeNeeded: number;
    discoveredWonders?: string[];
  };
  seats: SeatSummaryView[];
  tiles: TileView[];
  units: UnitView[];
  combatForecasts: CombatForecast[];
  cities: CityDetailView[];
  deals: DealView[];
  victoryClaims: VictoryClaimView[];
  wondersTaken: Record<string, { owner: string; cityName: string }>;
  greatPeopleTaken: Record<string, { owner: string; nation: string }>;
  feed: FeedEntryView[];
  chat: ChatMessageView[];
  result?: {
    winners: string[];
    reason: 'science' | 'culture' | 'conquest' | 'elimination' | 'score';
    scores: ScoreBreakdown[];
  };
}

export const MapTypeSchema = z.enum([
  'continents',
  'pangaea',
  'archipelago',
  'inland_sea',
  'highlands',
  'twin_worlds',
]);
export type MapType = z.infer<typeof MapTypeSchema>;

export const MapSizePresetSchema = z.enum(['auto', 'small', 'medium', 'large']);
export type MapSizePreset = z.infer<typeof MapSizePresetSchema>;

export const WaterLevelSchema = z.enum(['low', 'normal', 'high']);
export type WaterLevel = z.infer<typeof WaterLevelSchema>;

export const ResourceDensitySchema = z.enum(['scarce', 'normal', 'abundant']);
export type ResourceDensity = z.infer<typeof ResourceDensitySchema>;

export const BotDifficultySchema = z.enum(['easy', 'normal', 'hard', 'deity']);
export type BotDifficulty = z.infer<typeof BotDifficultySchema>;

export const GameModifiersSchema = z.object({
  mapType: MapTypeSchema.default('continents'),
  mapSize: MapSizePresetSchema.default('auto'),
  waterLevel: WaterLevelSchema.default('normal'),
  resourceDensity: ResourceDensitySchema.default('normal'),
  naturalWonders: z.number().int().min(0).max(4).default(3),
  ruinsEnabled: z.boolean().default(true),
  startingGold: z.number().int().min(0).max(500).default(45),
  extraScout: z.boolean().default(false),
  botDifficulty: BotDifficultySchema.default('normal'),
  victoryScience: z.boolean().default(true),
  victoryCulture: z.boolean().default(true),
  victoryConquest: z.boolean().default(true),
});
export type GameModifiers = z.infer<typeof GameModifiersSchema>;

export const DEFAULT_GAME_MODIFIERS: GameModifiers = {
  mapType: 'continents',
  mapSize: 'auto',
  waterLevel: 'normal',
  resourceDensity: 'normal',
  naturalWonders: 3,
  ruinsEnabled: true,
  startingGold: 45,
  extraScout: false,
  botDifficulty: 'normal',
  victoryScience: true,
  victoryCulture: true,
  victoryConquest: true,
};

export interface MapPreviewTile {
  q: number;
  r: number;
  t: string; // terrain id
  rv?: boolean;
  rs?: boolean;
  nw?: string;
  ru?: boolean;
}

export interface MapPreviewResponse {
  width: number;
  height: number;
  seed: string;
  mapType: MapType;
  tiles: MapPreviewTile[];
  starts: Coord[];
  stats: {
    landPct: number;
    mountains: number;
    resources: number;
    wonders: number;
    ruins: number;
    minStartDist: number;
  };
}

export interface RoomLobbyInfo {
  roomId: string;
  phase: 'lobby' | 'loading' | 'active' | 'paused' | 'ended';
  hostSeatId: string;
  seed: string;
  maxSeats: number;
  maxTurns: number;
  firstHalfSec: number;
  secondHalfSec: number;
  modifiers?: GameModifiers;
  seats: {
    id: string;
    displayName: string;
    nation: string;
    controller: 'human' | 'bot';
    ready: boolean;
    connected: boolean;
  }[];
}

export const ClientWsMessageSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('COMMAND'),
    command: CommandSchema.refine(cmd => (cmd.type !== 'ATTACK' && cmd.type !== 'CITY_SHOT') || !!cmd.forecastKey,
      'Обновите прогноз перед атакой'),
  }),
  z.object({
    kind: z.literal('SYNC'),
  }),
  z.object({
    kind: z.literal('PING'),
    ts: z.number(),
  }),
  z.object({
    kind: z.literal('LOBBY_SELECT_NATION'),
    nation: z.string().min(1).max(24),
  }),
  z.object({
    kind: z.literal('LOBBY_SET_READY'),
    ready: z.boolean(),
  }),
  z.object({
    kind: z.literal('LOBBY_CONFIG'),
    botCount: z.number().int().min(0).max(7).optional(),
    maxTurns: z.number().int().min(40).max(250).optional(),
    firstHalfSec: z.number().int().min(15).max(300).optional(),
    secondHalfSec: z.number().int().min(15).max(300).optional(),
    seed: z.string().min(1).max(64).optional(),
    modifiers: GameModifiersSchema.partial().optional(),
  }),
  z.object({
    kind: z.literal('LOBBY_START'),
  }),
]);

export type ClientWsMessage = z.infer<typeof ClientWsMessageSchema>;

export type ServerWsMessage =
  | { kind: 'LOBBY'; lobby: RoomLobbyInfo; mySeatId: string }
  | { kind: 'SNAPSHOT'; view: PlayerView }
  | { kind: 'RECEIPT'; receipt: Receipt }
  | { kind: 'PATCH'; seq: number; view: PlayerView; events?: FeedEntryView[] }
  | { kind: 'PONG'; ts: number; serverTimeMs: number }
  | { kind: 'ERROR'; code: ErrorCode; message: string }
  | { kind: 'REPLACED'; message: string };
