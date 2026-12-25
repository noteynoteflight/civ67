import type {
  BuildingId,
  CityProfileId,
  CourseId,
  EraId,
  GreatPersonId,
  ImprovementId,
  NationId,
  NaturalWonderId,
  PolicyBranchId,
  ProjectId,
  ResourceId,
  TechId,
  TerrainId,
  UnitTypeId,
  WonderId,
} from '@veka/content';
import type {
  ChatMessageView,
  Coord,
  DealView,
  FeedEntryView,
  GameModifiers,
  OrderKind,
  Receipt,
  ScoreBreakdown,
  VictoryClaimView,
} from '@veka/protocol';

export interface TileState {
  q: number;
  r: number;
  terrain: TerrainId;
  rivers: number[]; // edge direction indices 0..5
  resource: ResourceId | null;
  improvement: ImprovementId | null;
  road: boolean;
  ruins?: boolean;
  naturalWonder?: NaturalWonderId | null;
  ownerCity: string | null;
  workedByCity: string | null;
  lockedByCity: string | null;
}

export interface CityQueueItem {
  kind: OrderKind;
  refId: string;
}

export interface CityState {
  id: string;
  name: string;
  owner: string;
  q: number;
  r: number;
  foundedTurn: number;
  foundedOrder: number;
  isCapital: boolean;
  originalCapitalOf: string | null;
  population: number;
  hp: number;
  maxHp: number;
  foodStored: number;
  cultureStored: number;
  productionByOrder: Record<string, number>; // key `${kind}:${refId}` -> invested prod
  queue: CityQueueItem[];
  profile: CityProfileId;
  buildings: BuildingId[];
  wonders: WonderId[];
  projectsCompleted: ProjectId[];
  ownedTiles: Coord[];
  lockedTiles: Coord[];
  workedTiles: Coord[];
  lastShotTurn: number;
  lastShotAt: number;
  tookDamageThisTurn: boolean;
  capturedCooldown: number;
}

export interface UnitState {
  id: string;
  owner: string;
  type: UnitTypeId;
  q: number;
  r: number;
  hp: number;
  moves: number;
  revision: number;
  lastAttackAt: number;
  lastAttackTurn: number;
  skipped: boolean;
  fortified: boolean;
  fortifiedTurns: number;
  autoExplore: boolean;
  xp: number;
  promotionsReady: number;
  promotions: string[];
  movedThisTurn: boolean;
  attackedThisTurn: boolean;
  embarked: boolean;
  createdOrder: number;
  supplyPenalty: boolean;
}

export interface RememberedCity {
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
}

export interface SeatHistoryPoint {
  turn: number;
  cities: number;
  science: number;
  score: number;
}

export interface SeatState {
  id: string;
  displayName: string;
  nation: NationId;
  controller: 'human' | 'bot';
  originallyBot: boolean;
  connected: boolean;
  ready: boolean;
  alive: boolean;
  observing: boolean;
  takenBotOnce: boolean;
  gold: number;
  scienceStored: number;
  cultureStored: number;
  goldenAgePoints: number;
  goldenAgeNeeded: number;
  goldenAgeTurns: number;
  goldenAgesTriggered: number;
  currentTech: TechId | null;
  techProgress: Record<string, number>;
  techs: TechId[];
  era: EraId;
  course: CourseId | null;
  policies: Record<PolicyBranchId, number>;
  policiesBoughtCount: number;
  metSeats: string[];
  wondersBuilt: WonderId[];
  spaceportCityId: string | null;
  modulesDone: ProjectId[];
  worldFairCityId: string | null;
  greatPeople: GreatPersonId[];
  kills: number;
  explored: string[]; // "q,r" keys
  discoveredNaturalWonders?: string[];
  rememberedCities: Record<string, RememberedCity>;
  localSeq: number;
  history: SeatHistoryPoint[];
}

export interface RelationState {
  status: 'peace' | 'war';
  truceUntilTurn: number;
  openBordersUntilTurn: number;
  nonAggressionUntilTurn: number;
}

export interface MatchConfig {
  id: string;
  seats: {
    id: string;
    displayName: string;
    nation: NationId;
    controller: 'human' | 'bot';
  }[];
  firstHalfSec?: number;
  secondHalfSec?: number;
  maxTurns?: number;
  hostSeatId?: string;
  startTimeMs?: number;
  mapWidth?: number;
  mapHeight?: number;
  modifiers?: Partial<GameModifiers>;
}

export interface FeedRecord extends FeedEntryView {
  /** Internal visibility scope: undefined = public event; array = only listed seat IDs (or observers). Never sent on wire. */
  audience?: string[];
}

export interface MatchState {
  id: string;
  rulesVersion: number;
  seed: string;
  subSeed: number;
  turn: number;
  modifiers?: GameModifiers;
  maxTurns: number;
  phase: 'active' | 'paused' | 'ended';
  deadlineMs: number;
  pausedRemainingMs: number | null;
  extendsUsed: number;
  firstHalfSec: number;
  secondHalfSec: number;
  hostSeatId: string;
  eventSeq: number;
  nextCityOrder: number;
  nextUnitOrder: number;
  nextEntityId: number;
  width: number;
  height: number;
  tiles: Record<string, TileState>;
  seats: Record<string, SeatState>;
  seatOrder: string[];
  cities: Record<string, CityState>;
  units: Record<string, UnitState>;
  relations: Record<string, RelationState>; // sorted "a|b"
  deals: Record<string, DealView>;
  victoryClaims: VictoryClaimView[];
  wondersTaken: Record<string, { owner: string; cityName: string }>;
  greatPeopleTaken: Record<string, { owner: string; nation: string }>;
  naturalWondersFirstFound?: Record<string, string>;
  techsAtTurnStart: Record<string, TechId[]>;
  feed: FeedRecord[];
  chat: ChatMessageView[];
  // Older entries remain immutable and searchable for reconnects and repeated ids.
  earlierCommands?: MatchState['commandLog'][];
  commandLog: Record<string, { hash: string; receipt: Receipt }>; // key `${seatId}:${cmdId}`
  result?: {
    winners: string[];
    reason: 'science' | 'culture' | 'conquest' | 'elimination' | 'score';
    scores: ScoreBreakdown[];
  };
}

export interface ApplyResult {
  state: MatchState;
  receipt: Receipt;
  events: FeedRecord[];
  turnClosed?: boolean;
}
