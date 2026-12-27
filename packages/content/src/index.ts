export const RULES_VERSION = 6 as const;
export const MAX_TURNS = 120 as const;
export const TURN_PRESETS = [60, 90, MAX_TURNS, 160, 200] as const;
export type Pace = { rulesVersion: number; maxTurns: number };

// Only new games adopt the tempo curve. v2 saves used the same prices at every length.
export function turnScale(game: Pace): number {
  return game.rulesVersion < 3 ? 1 : Math.max(0.5, game.maxTurns / MAX_TURNS);
}

export function pacedCost(game: Pace, base: number): number {
  return Math.max(1, Math.round(base * turnScale(game)));
}

// Later discoveries absorb the population and university boom. An extra city
// still pays for itself once developed. No cap on cities or minimum win turn.
export function researchPrice(game: Pace, era: number, base: number, cities: number, tech: TechId): number {
  if (game.rulesVersion < 3) return base;
  const eraMultiplier = [1, 1.38, 2.35, 3.65, 2.5][era] ?? 1;
  // Long games have more time for map exploration, gold purchases and trade.
  // The space race needs two final-era discoveries. Both still pay the
  // normal turn and empire scales, without the additional long-game surcharge.
  const spaceTech = game.rulesVersion >= 5 && (tech === 'computing' || tech === 'rocketry');
  const lateGrowth = spaceTech ? 1 : 1 + Math.max(0, turnScale(game) - 1) * Math.min(era, 3) * 0.075;
  // Standard campaigns leave little time for a second siege. On the longest
  // preset, cap the two space discoveries at the 160-turn research scale.
  if (game.rulesVersion >= 6) {
    if (tech === 'mechanics' && game.maxTurns === MAX_TURNS) base *= 0.6;
    if (spaceTech && game.maxTurns === 200) base *= 0.8;
  }
  return pacedCost(game, base * eraMultiplier * lateGrowth * (1 + 0.12 * Math.max(0, cities - 4)));
}

export function orderPrice(game: Pace, kind: 'unit' | 'building' | 'project' | 'wonder', base: number, refId?: string): number {
  if (kind === 'project' && refId === 'world_fair') {
    if (game.rulesVersion < 4) base = 195;
    if (game.rulesVersion >= 6 && game.maxTurns === 160) base *= 1.12;
  }
  if (game.rulesVersion < 3) return base;
  // More tactical opportunities on long maps, even as infrastructure slows down.
  if (kind === 'unit') return Math.round(base * (1 + (turnScale(game) - 1) * 0.75));
  return pacedCost(game, base * (kind === 'project' ? 1.45 : 1));
}
export const DEFAULT_TURN_DURATIONS: readonly number[] = [
  ...Array<number>(40).fill(45),
  ...Array<number>(40).fill(60),
  ...Array<number>(40).fill(90),
];
export const ATTACK_COOLDOWN_MS = 5000 as const;
export const MIN_CITY_DISTANCE = 4 as const;
export const CITY_RADIUS = 2 as const;
export const STARTING_GOLD = 45 as const;
export const POLICY_COSTS: readonly number[] = [30, 60, 100, 160, 235, 320];
export const LATER_POLICY_COST = 400 as const;
export const ROAD_COST = 8 as const;
export const ROME_ROAD_COST = 4 as const;
export const IMPROVEMENT_COST = 18 as const;
export const DISCOUNTED_IMPROVEMENT_COST = 14 as const;
export const BUY_TILE_COST = 24 as const;
export const BORDER_CULTURE_STEP = 12 as const;
export const MAX_QUEUE_LENGTH = 5 as const;
export const GOLDEN_AGE_BASE_COST = 120 as const;
export const GOLDEN_AGE_STEP_COST = 80 as const;
export const GOLDEN_AGE_DURATION = 10 as const;
export const GOLD_BUY_MULTIPLIER = 3 as const;

export const PROMOTION_XP_THRESHOLDS: readonly number[] = [10, 25, 45, 70, 100];

export type PromotionId = 'assault' | 'entrench' | 'instant_heal';

export const PROMOTIONS: Record<PromotionId, { id: PromotionId; name: string; description: string }> = {
  assault: { id: 'assault', name: 'Штурм', description: '+15% к силе в атаке (навсегда)' },
  entrench: { id: 'entrench', name: 'Окопы', description: '+15% к силе в обороне (навсегда)' },
  instant_heal: { id: 'instant_heal', name: 'Полевое лечение', description: 'Мгновенно восстанавливает +50 HP' },
};

export function formatGameYear(turn: number, maxTurns: number = MAX_TURNS): string {
  const t = Math.max(1, Math.min(maxTurns, turn));
  const p = (t - 1) / Math.max(1, maxTurns - 1);
  // Classic Civ-like curve: 4000 BCE -> 1600 BCE -> 50 CE -> 1850 CE -> 2050 CE
  let year: number;
  if (p <= 0.25) {
    year = Math.round(-4000 + (p / 0.25) * 2400);
  } else if (p <= 0.5) {
    year = Math.round(-1600 + ((p - 0.25) / 0.25) * 1650);
  } else if (p <= 0.75) {
    year = Math.round(50 + ((p - 0.5) / 0.25) * 1800);
  } else {
    year = Math.round(1850 + ((p - 0.75) / 0.25) * 200);
  }
  if (year < 0) return `${Math.abs(year)} до н.э.`;
  return `${year} н.э.`;
}

export type TerrainId =
  | 'grassland'
  | 'plains'
  | 'forest'
  | 'hills'
  | 'desert'
  | 'coast'
  | 'ocean'
  | 'mountain';

export type ImprovementId = 'farm' | 'lumbermill' | 'mine' | 'fishery';

export type ResourceId =
  | 'silk'
  | 'wine'
  | 'spices'
  | 'gems'
  | 'fur'
  | 'incense'
  | 'iron'
  | 'horses'
  | 'oil';

export const AMERICA_BUY_TILE_COST = 18 as const;

export function getBuyTileCost(nation: NationId | string): number {
  return nation === 'america' ? AMERICA_BUY_TILE_COST : BUY_TILE_COST;
}

export type NaturalWonderId = 'kilimanjaro' | 'reef' | 'fountain' | 'sinai';

export interface NaturalWonderDef {
  id: NaturalWonderId;
  name: string;
  description: string;
  food: number;
  production: number;
  gold: number;
  science: number;
  culture: number;
  happiness: number;
  color: string;
  firstGold: number;
  laterGold: number;
}

export const NATURAL_WONDERS: readonly NaturalWonderDef[] = [
  {
    id: 'kilimanjaro',
    name: 'Килиманджаро',
    description: 'Величественный вулкан с плодородными склонами',
    food: 1,
    production: 2,
    gold: 0,
    science: 0,
    culture: 2,
    happiness: 1,
    color: '#D99E52',
    firstGold: 60,
    laterGold: 30,
  },
  {
    id: 'reef',
    name: 'Большой барьер',
    description: 'Живое чудо коралловых морей',
    food: 2,
    production: 0,
    gold: 1,
    science: 2,
    culture: 0,
    happiness: 1,
    color: '#4CC2C4',
    firstGold: 60,
    laterGold: 30,
  },
  {
    id: 'fountain',
    name: 'Источник юности',
    description: 'Древний ключ, дарующий здоровье и вдохновение',
    food: 2,
    production: 0,
    gold: 2,
    science: 0,
    culture: 2,
    happiness: 2,
    color: '#7FE0A8',
    firstGold: 65,
    laterGold: 35,
  },
  {
    id: 'sinai',
    name: 'Гора Синай',
    description: 'Священная вершина посреди песков',
    food: 0,
    production: 1,
    gold: 0,
    science: 2,
    culture: 3,
    happiness: 1,
    color: '#E5B977',
    firstGold: 60,
    laterGold: 30,
  },
];

export const NATURAL_WONDER_BY_ID: Record<NaturalWonderId, NaturalWonderDef> = Object.fromEntries(
  NATURAL_WONDERS.map((w) => [w.id, w]),
) as Record<NaturalWonderId, NaturalWonderDef>;

export type NationId =
  | 'rome'
  | 'egypt'
  | 'greece'
  | 'persia'
  | 'china'
  | 'japan'
  | 'mali'
  | 'england'
  | 'russia'
  | 'germany'
  | 'france'
  | 'arabia'
  | 'babylon'
  | 'korea'
  | 'aztec'
  | 'america';

export type CourseId = 'tradition' | 'expansion';

export type PolicyBranchId =
  | 'enlightenment'
  | 'art'
  | 'citizenship'
  | 'warfare'
  | 'exchange';

export type TechId =
  | 'craft'
  | 'writing'
  | 'masonry'
  | 'trade'
  | 'citizenship_tech'
  | 'navigation'
  | 'education'
  | 'printing'
  | 'mechanics'
  | 'steam'
  | 'engine'
  | 'ballistics'
  | 'rocketry'
  | 'computing'
  | 'comms';

export type EraId = 0 | 1 | 2 | 3 | 4;

export type BuildingId =
  | 'granary'
  | 'workshop'
  | 'library'
  | 'market'
  | 'monument'
  | 'walls'
  | 'arena'
  | 'university'
  | 'factory'
  | 'museum'
  | 'port';

export type WonderId = 'gardens' | 'lighthouse' | 'academy' | 'opera';

export type ProjectId =
  | 'spaceport'
  | 'module_engine'
  | 'module_habitat'
  | 'module_nav'
  | 'world_fair';

export type UnitTypeId =
  | 'settler'
  | 'scout'
  | 'warrior'
  | 'archer'
  | 'swordsman'
  | 'ship'
  | 'cavalry'
  | 'catapult'
  | 'infantry'
  | 'artillery'
  | 'tank';

export type CityProfileId =
  | 'growth'
  | 'production'
  | 'science'
  | 'trade'
  | 'defense'
  | 'balance';

export type GreatPersonId = 'architect' | 'scientist' | 'poet' | 'general';

export interface Yields {
  food: number;
  production: number;
  gold: number;
  science: number;
  culture: number;
}

export interface TerrainDef {
  id: TerrainId;
  name: string;
  food: number;
  production: number;
  gold: number;
  moveCost: number;
  passableLand: boolean;
  passableNaval: boolean;
  settleable: boolean;
  defenseBonus: number;
  improvement: ImprovementId | null;
  color: string;
  accent: string;
}

export const TERRAINS: Record<TerrainId, TerrainDef> = {
  grassland: {
    id: 'grassland',
    name: 'Луг',
    food: 3,
    production: 0,
    gold: 0,
    moveCost: 1,
    passableLand: true,
    passableNaval: false,
    settleable: true,
    defenseBonus: 0,
    improvement: 'farm',
    color: '#547342',
    accent: '#688a52',
  },
  plains: {
    id: 'plains',
    name: 'Равнина',
    food: 2,
    production: 1,
    gold: 0,
    moveCost: 1,
    passableLand: true,
    passableNaval: false,
    settleable: true,
    defenseBonus: 0,
    improvement: 'farm',
    color: '#857547',
    accent: '#9b8a57',
  },
  forest: {
    id: 'forest',
    name: 'Лес',
    food: 1,
    production: 2,
    gold: 0,
    moveCost: 2,
    passableLand: true,
    passableNaval: false,
    settleable: true,
    defenseBonus: 0.25,
    improvement: 'lumbermill',
    color: '#2b4735',
    accent: '#3c5e47',
  },
  hills: {
    id: 'hills',
    name: 'Холм',
    food: 0,
    production: 3,
    gold: 0,
    moveCost: 2,
    passableLand: true,
    passableNaval: false,
    settleable: true,
    defenseBonus: 0.25,
    improvement: 'mine',
    color: '#6e5e44',
    accent: '#857254',
  },
  desert: {
    id: 'desert',
    name: 'Пустыня',
    food: 0,
    production: 1,
    gold: 1,
    moveCost: 1,
    passableLand: true,
    passableNaval: false,
    settleable: true,
    defenseBonus: 0,
    improvement: 'mine',
    color: '#96835a',
    accent: '#aa966a',
  },
  coast: {
    id: 'coast',
    name: 'Побережье',
    food: 2,
    production: 0,
    gold: 2,
    moveCost: 2,
    passableLand: false,
    passableNaval: true,
    settleable: false,
    defenseBonus: 0,
    improvement: 'fishery',
    color: '#346478',
    accent: '#467c91',
  },
  ocean: {
    id: 'ocean',
    name: 'Море',
    food: 1,
    production: 0,
    gold: 1,
    moveCost: 2,
    passableLand: false,
    passableNaval: true,
    settleable: false,
    defenseBonus: 0,
    improvement: null,
    color: '#183242',
    accent: '#234559',
  },
  mountain: {
    id: 'mountain',
    name: 'Горы',
    food: 0,
    production: 0,
    gold: 0,
    moveCost: 99,
    passableLand: false,
    passableNaval: false,
    settleable: false,
    defenseBonus: 0,
    improvement: null,
    color: '#4a525a',
    accent: '#667078',
  },
};

export interface ImprovementDef {
  id: ImprovementId;
  name: string;
  bonus: Partial<Yields>;
}

export const IMPROVEMENTS: Record<ImprovementId, ImprovementDef> = {
  farm: { id: 'farm', name: 'Ферма', bonus: { food: 2 } },
  lumbermill: { id: 'lumbermill', name: 'Лесопилка', bonus: { production: 2 } },
  mine: { id: 'mine', name: 'Шахта', bonus: { production: 2 } },
  fishery: { id: 'fishery', name: 'Промысел', bonus: { gold: 2 } },
};

export interface ResourceDef {
  id: ResourceId;
  name: string;
  kind: 'luxury' | 'strategic';
  supply: number;
  terrains: readonly TerrainId[];
  revealedBy: TechId | null;
  symbol: string;
  color: string;
}

export const RESOURCES: Record<ResourceId, ResourceDef> = {
  silk: { id: 'silk', name: 'Шёлк', kind: 'luxury', supply: 1, terrains: ['forest', 'grassland'], revealedBy: null, symbol: 'S', color: '#D4A5C9' },
  wine: { id: 'wine', name: 'Вино', kind: 'luxury', supply: 1, terrains: ['plains', 'grassland'], revealedBy: null, symbol: 'W', color: '#A64D6B' },
  spices: { id: 'spices', name: 'Пряности', kind: 'luxury', supply: 1, terrains: ['forest', 'desert'], revealedBy: null, symbol: 'P', color: '#D47D3A' },
  gems: { id: 'gems', name: 'Самоцветы', kind: 'luxury', supply: 1, terrains: ['hills', 'desert'], revealedBy: null, symbol: 'G', color: '#4DC4B8' },
  fur: { id: 'fur', name: 'Мех', kind: 'luxury', supply: 1, terrains: ['forest'], revealedBy: null, symbol: 'F', color: '#B89B72' },
  incense: { id: 'incense', name: 'Благовония', kind: 'luxury', supply: 1, terrains: ['desert', 'plains'], revealedBy: null, symbol: 'I', color: '#E2D18B' },
  iron: { id: 'iron', name: 'Железо', kind: 'strategic', supply: 2, terrains: ['hills', 'plains'], revealedBy: null, symbol: 'Fe', color: '#8A9AA8' },
  horses: { id: 'horses', name: 'Лошади', kind: 'strategic', supply: 2, terrains: ['plains', 'grassland'], revealedBy: null, symbol: 'Hr', color: '#C28A4C' },
  oil: { id: 'oil', name: 'Нефть', kind: 'strategic', supply: 2, terrains: ['desert', 'coast', 'hills'], revealedBy: 'engine', symbol: 'Ol', color: '#33363B' },
};

export interface NationDef {
  id: NationId;
  name: string;
  color: string;
  secondaryColor: string;
  emblem: string;
  traitName: string;
  traitDescription: string;
  uniqueUnit?: {
    replaces: UnitTypeId;
    name: string;
    melee?: number;
    ranged?: number;
    attackBonus?: number;
  };
  uniqueBuilding?: {
    replaces: BuildingId;
    name: string;
    bonusHappiness?: number;
    bonusGold?: number;
    bonusCulture?: number;
    bonusProduction?: number;
  };
  capitalNames: readonly string[];
}

export const NATIONS: readonly NationDef[] = [
  {
    id: 'rome',
    name: 'Рим',
    color: '#A93226',
    secondaryColor: '#F3D27A',
    emblem: '⛨',
    traitName: 'Римские дороги',
    traitDescription: 'Дорога стоит вдвое дешевле (4 золота)',
    uniqueUnit: { replaces: 'swordsman', name: 'Легион', melee: 21 },
    capitalNames: ['Рим', 'Остия', 'Равенна', 'Медиолан', 'Аквилиея', 'Капуя', 'Верона', 'Неаполь'],
  },
  {
    id: 'egypt',
    name: 'Египет',
    color: '#C79B2A',
    secondaryColor: '#224152',
    emblem: '▲',
    traitName: 'Зодчие Нила',
    traitDescription: '+20% производства чудес',
    uniqueBuilding: { replaces: 'monument', name: 'Храм', bonusHappiness: 1 },
    capitalNames: ['Фивы', 'Мемфис', 'Гелиополь', 'Александрия', 'Луксор', 'Абидос', 'Гиза', 'Карнак'],
  },
  {
    id: 'greece',
    name: 'Эллада',
    color: '#2B62A5',
    secondaryColor: '#EBF0F5',
    emblem: 'Λ',
    traitName: 'Полисы торговли',
    traitDescription: '+1 культуры в столице за активный маршрут (до 3)',
    uniqueUnit: { replaces: 'warrior', name: 'Гоплит', melee: 14 },
    capitalNames: ['Афины', 'Спарта', 'Коринф', 'Дельфы', 'Милет', 'Аргос', 'Родос', 'Олимпия'],
  },
  {
    id: 'persia',
    name: 'Персия',
    color: '#7C3E82',
    secondaryColor: '#F0C76E',
    emblem: '☀',
    traitName: 'Царский двор',
    traitDescription: '+2 счастья и длительнее Золотой век',
    uniqueBuilding: { replaces: 'market', name: 'Сатрапия', bonusGold: 2 },
    capitalNames: ['Персеполь', 'Сузы', 'Экбатана', 'Пасаргады', 'Сарды', 'Бактра', 'Тарс', 'Ниневия'],
  },
  {
    id: 'china',
    name: 'Китай',
    color: '#2E7D5E',
    secondaryColor: '#E9C46A',
    emblem: '✦',
    traitName: 'Императорская академия',
    traitDescription: '+10% науки столицы',
    uniqueUnit: { replaces: 'archer', name: 'Арбалетчик', ranged: 16 },
    capitalNames: ['Чанъань', 'Лоян', 'Нанкин', 'Ханчжоу', 'Чэнду', 'Кайфэн', 'Пекин', 'Сучжоу'],
  },
  {
    id: 'japan',
    name: 'Япония',
    color: '#C74B66',
    secondaryColor: '#F7EFE1',
    emblem: '◎',
    traitName: 'Дары берега',
    traitDescription: '+1 производства с работающего побережья',
    uniqueUnit: { replaces: 'swordsman', name: 'Самурай', attackBonus: 4 },
    capitalNames: ['Киото', 'Эдо', 'Осака', 'Нара', 'Камакура', 'Нагасаки', 'Саппоро', 'Фукуока'],
  },
  {
    id: 'mali',
    name: 'Мали',
    color: '#B86A28',
    secondaryColor: '#F2E2B6',
    emblem: '◈',
    traitName: 'Золотые караваны',
    traitDescription: '+1 золота с работающих шахт',
    uniqueBuilding: { replaces: 'market', name: 'Караванный двор', bonusCulture: 2 },
    capitalNames: ['Тимбукту', 'Гао', 'Дженне', 'Ниани', 'Кубия', 'Такедда', 'Валата', 'Аудагаст'],
  },
  {
    id: 'england',
    name: 'Англия',
    color: '#36556B',
    secondaryColor: '#D9534F',
    emblem: '⚓',
    traitName: 'Владычица морей',
    traitDescription: '+1 движения кораблям',
    uniqueBuilding: { replaces: 'port', name: 'Верфь', bonusProduction: 3 },
    capitalNames: ['Лондон', 'Йорк', 'Бристоль', 'Оксфорд', 'Плимут', 'Кентербери', 'Дувр', 'Ливерпуль'],
  },
  {
    id: 'russia',
    name: 'Россия',
    color: '#8E3E33',
    secondaryColor: '#E5C675',
    emblem: '✦',
    traitName: 'Сибирские просторы',
    traitDescription: '+1 пр. с работающих железных, конных и нефтяных клеток',
    uniqueUnit: { replaces: 'cavalry', name: 'Казак', melee: 25, attackBonus: 2 },
    capitalNames: ['Москва', 'Новгород', 'Петербург', 'Казань', 'Владимир', 'Тверь', 'Ярославль', 'Смоленск'],
  },
  {
    id: 'germany',
    name: 'Германия',
    color: '#5B6770',
    secondaryColor: '#E8E3D5',
    emblem: '✚',
    traitName: 'Ганза и порядок',
    traitDescription: '+15% производства военных отрядов',
    uniqueUnit: { replaces: 'swordsman', name: 'Ландскнехт', attackBonus: 3 },
    capitalNames: ['Берлин', 'Гамбург', 'Мюнхен', 'Кёльн', 'Франкфурт', 'Дрезден', 'Бремен', 'Нюрнберг'],
  },
  {
    id: 'france',
    name: 'Франция',
    color: '#3B5C8C',
    secondaryColor: '#F2D785',
    emblem: '⚜',
    traitName: 'Город огней',
    traitDescription: '+1 культуры в каждом городе',
    uniqueUnit: { replaces: 'infantry', name: 'Мушкетёр', melee: 35 },
    capitalNames: ['Париж', 'Лион', 'Марсель', 'Орлеан', 'Бордо', 'Руан', 'Тулуза', 'Нант'],
  },
  {
    id: 'arabia',
    name: 'Аравия',
    color: '#3D7A5A',
    secondaryColor: '#E8D595',
    emblem: '☽',
    traitName: 'Шёлковый караван',
    traitDescription: '+2 золота с каждого активного торгового маршрута',
    uniqueBuilding: { replaces: 'market', name: 'Базар', bonusGold: 2, bonusCulture: 1 },
    capitalNames: ['Багдад', 'Мекка', 'Дамаск', 'Медина', 'Каир', 'Алеппо', 'Кордова', 'Басра'],
  },
  {
    id: 'babylon',
    name: 'Вавилон',
    color: '#2A7B88',
    secondaryColor: '#F0D88A',
    emblem: '◈',
    traitName: 'Врата науки',
    traitDescription: '+2 науки в столице',
    uniqueUnit: { replaces: 'archer', name: 'Вавилонский лучник', ranged: 15, melee: 9 },
    capitalNames: ['Вавилон', 'Ур', 'Ниппур', 'Урук', 'Лагаш', 'Сиппар', 'Борсиппа', 'Аккад'],
  },
  {
    id: 'korea',
    name: 'Корея',
    color: '#394D8F',
    secondaryColor: '#E8C5B0',
    emblem: '◐',
    traitName: 'Зал достойных',
    traitDescription: '+1 науки от Библиотек и Университетов',
    uniqueUnit: { replaces: 'catapult', name: 'Хвачха', ranged: 21 },
    capitalNames: ['Сеул', 'Пусан', 'Кёнджу', 'Пхеньян', 'Тэгу', 'Инчхон', 'Чонджу', 'Кэсон'],
  },
  {
    id: 'aztec',
    name: 'Ацтеки',
    color: '#2B8A7E',
    secondaryColor: '#D9644A',
    emblem: '❖',
    traitName: 'Цветочные войны',
    traitDescription: '+8 культуры за каждый уничтоженный вражеский отряд',
    uniqueBuilding: { replaces: 'granary', name: 'Плавучие сады', bonusHappiness: 1 },
    capitalNames: ['Теночтитлан', 'Тескоко', 'Тлакопан', 'Тласкала', 'Чолула', 'Цинцунцан', 'Малиналько', 'Сочимилько'],
  },
  {
    id: 'america',
    name: 'Америка',
    color: '#2C496E',
    secondaryColor: '#E06055',
    emblem: '★',
    traitName: 'Дикий фронтир',
    traitDescription: '+1 обзор сухопутным отрядам, покупка клеток за 18 зол.',
    uniqueUnit: { replaces: 'infantry', name: 'Минитмен', attackBonus: 3 },
    capitalNames: ['Вашингтон', 'Нью-Йорк', 'Бостон', 'Филадельфия', 'Чикаго', 'Сиэтл', 'Атланта', 'Денвер'],
  },
];

export const ERA_QUOTES: Record<EraId, string> = {
  0: '«Всякая великая держава начинается с первого очага и первой борозды.»',
  1: '«Мрамор помнит законы и торговые пути дольше, чем имена царей.»',
  2: '«Печатное слово и крепкий щит меняют судьбы целых королевств.»',
  3: '«Пар и сталь стирают расстояния, измеряя мир уже не милями, а часами.»',
  4: '«Человечество взглянуло на звёзды и впервые подумало о новом доме.»',
};

export const TECH_QUOTES: Record<TechId, string> = {
  craft: '«Умелые руки превращают камень и руду в опору цивилизации.»',
  writing: '«Слово, записанное на глине или бумаге, переживает века.»',
  masonry: '«Кто умеет возводить стены, тот выбирает, кого впускать внутрь.»',
  trade: '«Там, где идут караваны, чаще звучит договор, а не меч.»',
  citizenship_tech: '«Город крепок не только башнями, но и согласием его жителей.»',
  navigation: '«Компас и парус превратили океан из преграды в дорогу.»',
  education: '«Свет знаний умножается каждый раз, когда им делятся.»',
  printing: '«Один станок разносит мысль быстрее сотни гонцов.»',
  mechanics: '«Рычаг и колесо дарят человеку силу великанов.»',
  steam: '«Кипящая вода привела в движение фабрики и целую эпоху.»',
  engine: '«Мотор дал скорость тем, кто осмелился оставить лошадь позади.»',
  ballistics: '«Точный расчёт изменил само искусство войны.»',
  rocketry: '«Чтобы покинуть Землю, нужно сначала рассчитать путь к небу.»',
  computing: '«Машина не устаёт считать, освобождая разум для открытий.»',
  comms: '«Мир стал одной площадью, где голос слышен на другом краю океана.»',
};

export const WONDER_QUOTES: Record<WonderId, string> = {
  gardens: '«Сады, поднятые к небу, становятся легендой ещё при жизни строителей.»',
  lighthouse: '«Огонь на высокой башне спасает корабли и приносит славу гавани.»',
  academy: '«Собрание мудрецов двигает историю быстрее, чем любая армия.»',
  opera: '«Белые паруса музыки возвышают город над суетой эпох.»',
};

export const NATION_BY_ID: Record<NationId, NationDef> = Object.fromEntries(
  NATIONS.map((n) => [n.id, n]),
) as Record<NationId, NationDef>;

export interface EraDef {
  id: EraId;
  name: string;
  techCost: number;
  cityStrength: number;
}

export const ERAS: readonly EraDef[] = [
  { id: 0, name: 'Древность', techCost: 36, cityStrength: 14 },
  { id: 1, name: 'Античность', techCost: 105, cityStrength: 19 },
  { id: 2, name: 'Средневековье', techCost: 250, cityStrength: 24 },
  { id: 3, name: 'Индустриальная', techCost: 500, cityStrength: 30 },
  { id: 4, name: 'Современность', techCost: 900, cityStrength: 36 },
];

export interface TechDef {
  id: TechId;
  name: string;
  era: EraId;
  cost: number;
  unlocksLabel: string;
}

export const TECHS: readonly TechDef[] = [
  { id: 'craft', name: 'Ремесло', era: 0, cost: 36, unlocksLabel: 'Мастерская, Мечник' },
  { id: 'writing', name: 'Письмо', era: 0, cost: 36, unlocksLabel: 'Библиотека' },
  { id: 'masonry', name: 'Кладка', era: 0, cost: 36, unlocksLabel: 'Стены, Лучник' },
  { id: 'trade', name: 'Торговля', era: 1, cost: 105, unlocksLabel: 'Рынок, Маршруты' },
  { id: 'citizenship_tech', name: 'Гражданство', era: 1, cost: 105, unlocksLabel: 'Арена' },
  { id: 'navigation', name: 'Навигация', era: 1, cost: 105, unlocksLabel: 'Порт, Корабль, Переправа' },
  { id: 'education', name: 'Образование', era: 2, cost: 250, unlocksLabel: 'Университет' },
  { id: 'printing', name: 'Печать', era: 2, cost: 250, unlocksLabel: 'Музей' },
  { id: 'mechanics', name: 'Механика', era: 2, cost: 250, unlocksLabel: 'Конница, Катапульта' },
  { id: 'steam', name: 'Пар', era: 3, cost: 500, unlocksLabel: 'Фабрика' },
  { id: 'engine', name: 'Двигатель', era: 3, cost: 500, unlocksLabel: 'Нефть, Танк' },
  { id: 'ballistics', name: 'Баллистика', era: 3, cost: 500, unlocksLabel: 'Пехота, Артиллерия' },
  { id: 'rocketry', name: 'Ракетостроение', era: 4, cost: 900, unlocksLabel: 'Космодром' },
  { id: 'computing', name: 'Вычисления', era: 4, cost: 900, unlocksLabel: 'Модули корабля' },
  { id: 'comms', name: 'Связь', era: 4, cost: 900, unlocksLabel: 'Всемирная выставка' },
];

export const TECH_BY_ID: Record<TechId, TechDef> = Object.fromEntries(
  TECHS.map((t) => [t.id, t]),
) as Record<TechId, TechDef>;

export interface BuildingDef {
  id: BuildingId;
  name: string;
  cost: number;
  tech: TechId | null;
  requiresBuilding: BuildingId | null;
  coastalOnly: boolean;
  effectLabel: string;
  food?: number;
  production?: number;
  gold?: number;
  science?: number;
  sciencePerPop?: number;
  culture?: number;
  happiness?: number;
  maxHpBonus?: number;
}

export const BUILDINGS: readonly BuildingDef[] = [
  { id: 'granary', name: 'Амбар', cost: 30, tech: null, requiresBuilding: null, coastalOnly: false, effectLabel: '+2 еды', food: 2 },
  { id: 'monument', name: 'Памятник', cost: 30, tech: null, requiresBuilding: null, coastalOnly: false, effectLabel: '+2 культуры', culture: 2 },
  { id: 'workshop', name: 'Мастерская', cost: 42, tech: 'craft', requiresBuilding: null, coastalOnly: false, effectLabel: '+3 пр.', production: 3 },
  { id: 'library', name: 'Библиотека', cost: 42, tech: 'writing', requiresBuilding: null, coastalOnly: false, effectLabel: '+3 науки', science: 3 },
  { id: 'market', name: 'Рынок', cost: 42, tech: 'trade', requiresBuilding: null, coastalOnly: false, effectLabel: '+4 золота', gold: 4 },
  { id: 'walls', name: 'Стены', cost: 48, tech: 'masonry', requiresBuilding: null, coastalOnly: false, effectLabel: '+40 HP города', maxHpBonus: 40 },
  { id: 'port', name: 'Порт', cost: 48, tech: 'navigation', requiresBuilding: null, coastalOnly: true, effectLabel: '+2 еды, +2 зол.', food: 2, gold: 2 },
  { id: 'arena', name: 'Арена', cost: 54, tech: 'citizenship_tech', requiresBuilding: null, coastalOnly: false, effectLabel: '+2 счастья', happiness: 2 },
  { id: 'museum', name: 'Музей', cost: 72, tech: 'printing', requiresBuilding: 'monument', coastalOnly: false, effectLabel: '+4 культуры', culture: 4 },
  { id: 'university', name: 'Университет', cost: 78, tech: 'education', requiresBuilding: 'library', coastalOnly: false, effectLabel: '+1 науки/жит.', sciencePerPop: 1 },
  { id: 'factory', name: 'Фабрика', cost: 90, tech: 'steam', requiresBuilding: 'workshop', coastalOnly: false, effectLabel: '+5 пр.', production: 5 },
];

export const BUILDING_BY_ID: Record<BuildingId, BuildingDef> = Object.fromEntries(
  BUILDINGS.map((b) => [b.id, b]),
) as Record<BuildingId, BuildingDef>;

export interface WonderDef {
  id: WonderId;
  name: string;
  cost: number;
  era: EraId;
  effectLabel: string;
}

export const WONDERS: readonly WonderDef[] = [
  { id: 'gardens', name: 'Висячие сады', cost: 72, era: 0, effectLabel: '+2 еды 4 старейшим городам' },
  { id: 'lighthouse', name: 'Фаросский маяк', cost: 108, era: 1, effectLabel: '+1 морск. ход, +3 зол. столице' },
  { id: 'academy', name: 'Великая академия', cost: 144, era: 2, effectLabel: '+15% науки державы' },
  { id: 'opera', name: 'Сиднейская опера', cost: 180, era: 3, effectLabel: '+8 культуры' },
];

export const WONDER_BY_ID: Record<WonderId, WonderDef> = Object.fromEntries(
  WONDERS.map((w) => [w.id, w]),
) as Record<WonderId, WonderDef>;

export interface ProjectDef {
  id: ProjectId;
  name: string;
  cost: number;
  techs: readonly TechId[];
  requiresSpaceport?: boolean;
  requiresBranches?: number;
  effectLabel: string;
}

export const PROJECTS: readonly ProjectDef[] = [
  { id: 'spaceport', name: 'Космодром', cost: 135, techs: ['rocketry'], effectLabel: 'Открывает модули корабля' },
  { id: 'module_engine', name: 'Двигатель корабля', cost: 90, techs: ['computing'], requiresSpaceport: true, effectLabel: 'Модуль 1/3 для научной победы' },
  { id: 'module_habitat', name: 'Жилой модуль', cost: 90, techs: ['computing'], requiresSpaceport: true, effectLabel: 'Модуль 2/3 для научной победы' },
  { id: 'module_nav', name: 'Навигация корабля', cost: 90, techs: ['computing'], requiresSpaceport: true, effectLabel: 'Модуль 3/3 для научной победы' },
  { id: 'world_fair', name: 'Всемирная выставка', cost: 250, techs: ['comms'], requiresBranches: 2, effectLabel: 'Культурная победа' },
];

export const PROJECT_BY_ID: Record<ProjectId, ProjectDef> = Object.fromEntries(
  PROJECTS.map((p) => [p.id, p]),
) as Record<ProjectId, ProjectDef>;

export function unitBaseMoves(game: Pace, unit: UnitTypeDef): number {
  return unit.moves + (game.rulesVersion >= 6 && game.maxTurns === MAX_TURNS && unit.siege ? 1 : 0);
}

export interface UnitTypeDef {
  id: UnitTypeId;
  name: string;
  cost: number;
  melee: number;
  ranged: number;
  range: number;
  moves: number;
  vision: number;
  upkeep: number;
  civilian: boolean;
  naval: boolean;
  siege: boolean;
  tech: TechId | null;
  resource: ResourceId | null;
  coastalOnly: boolean;
  symbol: string;
  upgradesTo: readonly UnitTypeId[];
  isWarriorLine: boolean;
}

export const UNIT_TYPES: Record<UnitTypeId, UnitTypeDef> = {
  settler: {
    id: 'settler', name: 'Поселенец', cost: 48, melee: 0, ranged: 0, range: 0, moves: 3, vision: 2,
    upkeep: 0, civilian: true, naval: false, siege: false, tech: null, resource: null, coastalOnly: false,
    symbol: '⚑', upgradesTo: [], isWarriorLine: false,
  },
  scout: {
    id: 'scout', name: 'Разведчик', cost: 24, melee: 7, ranged: 0, range: 1, moves: 4, vision: 3,
    upkeep: 1, civilian: false, naval: false, siege: false, tech: null, resource: null, coastalOnly: false,
    symbol: '➤', upgradesTo: [], isWarriorLine: false,
  },
  warrior: {
    id: 'warrior', name: 'Воин', cost: 30, melee: 12, ranged: 0, range: 1, moves: 2, vision: 2,
    upkeep: 1, civilian: false, naval: false, siege: false, tech: null, resource: null, coastalOnly: false,
    symbol: '⚔', upgradesTo: ['swordsman', 'infantry'], isWarriorLine: true,
  },
  archer: {
    id: 'archer', name: 'Лучник', cost: 42, melee: 8, ranged: 13, range: 2, moves: 2, vision: 2,
    upkeep: 1, civilian: false, naval: false, siege: false, tech: 'masonry', resource: null, coastalOnly: false,
    symbol: '➶', upgradesTo: [], isWarriorLine: false,
  },
  swordsman: {
    id: 'swordsman', name: 'Мечник', cost: 54, melee: 18, ranged: 0, range: 1, moves: 2, vision: 2,
    upkeep: 1, civilian: false, naval: false, siege: false, tech: 'craft', resource: 'iron', coastalOnly: false,
    symbol: '🛡', upgradesTo: ['infantry'], isWarriorLine: true,
  },
  ship: {
    id: 'ship', name: 'Корабль', cost: 60, melee: 16, ranged: 17, range: 2, moves: 4, vision: 2,
    upkeep: 2, civilian: false, naval: true, siege: false, tech: 'navigation', resource: null, coastalOnly: true,
    symbol: '⛵', upgradesTo: [], isWarriorLine: false,
  },
  cavalry: {
    id: 'cavalry', name: 'Конница', cost: 72, melee: 23, ranged: 0, range: 1, moves: 4, vision: 2,
    upkeep: 2, civilian: false, naval: false, siege: false, tech: 'mechanics', resource: 'horses', coastalOnly: false,
    symbol: '♞', upgradesTo: ['tank'], isWarriorLine: false,
  },
  catapult: {
    id: 'catapult', name: 'Катапульта', cost: 66, melee: 9, ranged: 18, range: 2, moves: 2, vision: 2,
    upkeep: 1, civilian: false, naval: false, siege: true, tech: 'mechanics', resource: null, coastalOnly: false,
    symbol: '☄', upgradesTo: ['artillery'], isWarriorLine: false,
  },
  infantry: {
    id: 'infantry', name: 'Пехота', cost: 96, melee: 32, ranged: 0, range: 1, moves: 2, vision: 2,
    upkeep: 1, civilian: false, naval: false, siege: false, tech: 'ballistics', resource: null, coastalOnly: false,
    symbol: '⛨', upgradesTo: [], isWarriorLine: true,
  },
  artillery: {
    id: 'artillery', name: 'Артиллерия', cost: 108, melee: 15, ranged: 30, range: 3, moves: 2, vision: 2,
    upkeep: 1, civilian: false, naval: false, siege: true, tech: 'ballistics', resource: null, coastalOnly: false,
    symbol: '✹', upgradesTo: [], isWarriorLine: false,
  },
  tank: {
    id: 'tank', name: 'Танк', cost: 132, melee: 40, ranged: 0, range: 1, moves: 4, vision: 2,
    upkeep: 2, civilian: false, naval: false, siege: false, tech: 'engine', resource: 'oil', coastalOnly: false,
    symbol: '▣', upgradesTo: [], isWarriorLine: false,
  },
};

export function getUnitDisplayName(type: UnitTypeId, nation: NationId): string {
  const def = NATION_BY_ID[nation];
  if (def.uniqueUnit && def.uniqueUnit.replaces === type) {
    return def.uniqueUnit.name;
  }
  return UNIT_TYPES[type].name;
}

export function getUnitStats(type: UnitTypeId, nation: NationId): UnitTypeDef & { displayName: string; attackBonus: number } {
  const base = UNIT_TYPES[type];
  const def = NATION_BY_ID[nation];
  const uu = def.uniqueUnit && def.uniqueUnit.replaces === type ? def.uniqueUnit : undefined;
  return {
    ...base,
    melee: uu?.melee ?? base.melee,
    ranged: uu?.ranged ?? base.ranged,
    displayName: uu?.name ?? base.name,
    attackBonus: uu?.attackBonus ?? 0,
  };
}

export function getBuildingDisplayName(id: BuildingId, nation: NationId): string {
  const def = NATION_BY_ID[nation];
  if (def.uniqueBuilding && def.uniqueBuilding.replaces === id) {
    return def.uniqueBuilding.name;
  }
  return BUILDING_BY_ID[id].name;
}

export function getBuildingStats(id: BuildingId, nation: NationId): BuildingDef & { displayName: string } {
  const base = BUILDING_BY_ID[id];
  const def = NATION_BY_ID[nation];
  const ub = def.uniqueBuilding && def.uniqueBuilding.replaces === id ? def.uniqueBuilding : undefined;
  return {
    ...base,
    displayName: ub?.name ?? base.name,
    happiness: (base.happiness ?? 0) + (ub?.bonusHappiness ?? 0),
    gold: (base.gold ?? 0) + (ub?.bonusGold ?? 0),
    culture: (base.culture ?? 0) + (ub?.bonusCulture ?? 0),
    production: (base.production ?? 0) + (ub?.bonusProduction ?? 0),
  };
}

export interface PolicyBranchDef {
  id: PolicyBranchId;
  name: string;
  tiers: readonly [string, string, string];
}

export const POLICY_BRANCHES: readonly PolicyBranchDef[] = [
  { id: 'enlightenment', name: 'Просвещение', tiers: ['+2 науки в столице', '+1 науки библиотекам', '+15% науки'] },
  { id: 'art', name: 'Искусство', tiers: ['+1 культуры памятникам', '+15% к чудесам', '+2 культуры музеям'] },
  { id: 'citizenship', name: 'Гражданство', tiers: ['+2 счастья', 'Улучшения стоят 14', '+15% пр. зданий'] },
  { id: 'warfare', name: 'Военное дело', tiers: ['+1 обзора воинов и преемников', 'Содержание 3 отрядов бесплатно', '+10% силы на своей земле'] },
  { id: 'exchange', name: 'Обмен', tiers: ['+1 золота рынкам', '+1 торговый маршрут', '+2 золота за маршрут'] },
];

export const POLICY_BRANCH_BY_ID: Record<PolicyBranchId, PolicyBranchDef> = Object.fromEntries(
  POLICY_BRANCHES.map((p) => [p.id, p]),
) as Record<PolicyBranchId, PolicyBranchDef>;

export const CITY_PROFILES: readonly { id: CityProfileId; name: string; preferredBuilding: BuildingId }[] = [
  { id: 'growth', name: 'Рост', preferredBuilding: 'granary' },
  { id: 'production', name: 'Промышленность', preferredBuilding: 'workshop' },
  { id: 'science', name: 'Наука', preferredBuilding: 'library' },
  { id: 'trade', name: 'Торговля', preferredBuilding: 'market' },
  { id: 'defense', name: 'Оборона', preferredBuilding: 'walls' },
  { id: 'balance', name: 'Баланс', preferredBuilding: 'granary' },
];

export const GREAT_PEOPLE: Record<GreatPersonId, { id: GreatPersonId; name: string; condition: string; reward: string }> = {
  architect: { id: 'architect', name: 'Архитектор', condition: '3 города', reward: '+36 производства в столице' },
  scientist: { id: 'scientist', name: 'Учёный', condition: '4 технологии', reward: '+75 науки' },
  poet: { id: 'poet', name: 'Поэт', condition: '2 чуда', reward: '+90 культуры' },
  general: { id: 'general', name: 'Полководец', condition: '3 уничтоженных отряда', reward: 'Лечение войск на +25' },
};

export interface MapSizeSpec {
  width: number;
  height: number;
  minCapitalDist: number;
}

export function getMapSizeForPlayers(count: number): MapSizeSpec {
  if (count <= 2) return { width: 32, height: 22, minCapitalDist: 12 };
  if (count <= 4) return { width: 44, height: 30, minCapitalDist: 11 };
  if (count <= 6) return { width: 54, height: 36, minCapitalDist: 10 };
  return { width: 64, height: 40, minCapitalDist: 10 };
}

export const COURSES: Record<CourseId, { id: CourseId; name: string; description: string }> = {
  tradition: {
    id: 'tradition',
    name: 'Традиция',
    description: '+25% положительного остатка еды и производства зданий 4 старейшим городам',
  },
  expansion: {
    id: 'expansion',
    name: 'Экспансия',
    description: '+35% производства поселенцев и 18 стартового производства новым городам',
  },
};

export const MAP_TYPES: readonly { id: 'continents' | 'pangaea' | 'archipelago' | 'inland_sea' | 'highlands' | 'twin_worlds'; name: string; description: string }[] = [
  { id: 'continents', name: 'Континенты', description: 'Классический материк с заливами и полуостровами' },
  { id: 'pangaea', name: 'Пангея', description: 'Единый большой континент — быстрый контакт и войны' },
  { id: 'archipelago', name: 'Архипелаг', description: 'Острова и проливы — ставка на флот и побережья' },
  { id: 'inland_sea', name: 'Внутреннее море', description: 'Кольцо земель вокруг центрального моря' },
  { id: 'highlands', name: 'Нагорье', description: 'Горы, перевалы и холмы — сильная оборона' },
  { id: 'twin_worlds', name: 'Два мира', description: 'Два крупных материка, разделённых проливом' },
];

export const MAP_SIZE_PRESETS: readonly { id: 'auto' | 'small' | 'medium' | 'large'; name: string; hint: string }[] = [
  { id: 'auto', name: 'Авто', hint: 'По числу игроков' },
  { id: 'small', name: 'Малая', hint: '32×22 · быстро' },
  { id: 'medium', name: 'Средняя', hint: '44×30 · баланс' },
  { id: 'large', name: 'Большая', hint: '56×36 · простор' },
];

export const WATER_LEVELS: readonly { id: 'low' | 'normal' | 'high'; name: string }[] = [
  { id: 'low', name: 'Низкий' },
  { id: 'normal', name: 'Средний' },
  { id: 'high', name: 'Высокий' },
];

export const RESOURCE_DENSITIES: readonly { id: 'scarce' | 'normal' | 'abundant'; name: string }[] = [
  { id: 'scarce', name: 'Редкие' },
  { id: 'normal', name: 'Обычные' },
  { id: 'abundant', name: 'Обильные' },
];

export const BOT_DIFFICULTIES: readonly { id: 'easy' | 'normal' | 'hard' | 'deity'; name: string; hint: string }[] = [
  { id: 'easy', name: 'Лёгкий', hint: '−25% старта у ботов' },
  { id: 'normal', name: 'Норма', hint: 'Равные условия' },
  { id: 'hard', name: 'Тяжёлый', hint: '+60 зол. и +1 нау. ботам' },
  { id: 'deity', name: 'Бог', hint: '+120 зол., +2 нау., +1 пр.' },
];

export const DEAL_KIND_LABELS: Record<string, string> = {
  exchange: 'Обмен ресурсами',
  trade_route: 'Торговый путь',
  open_borders: 'Открытые границы',
  non_aggression: 'Пакт о ненападении',
  peace: 'Мирный договор',
};
