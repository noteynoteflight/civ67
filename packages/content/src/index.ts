export const RULES_VERSION = 1 as const;
export const MAX_TURNS = 40 as const;
export const DEFAULT_TURN_DURATIONS: readonly number[] = [
  ...Array<number>(20).fill(60),
  ...Array<number>(20).fill(120),
];
export const ATTACK_COOLDOWN_MS = 5000 as const;
export const MIN_CITY_DISTANCE = 4 as const;
export const CITY_RADIUS = 2 as const;
export const STARTING_GOLD = 30 as const;
export const POLICY_COSTS: readonly number[] = [10, 20, 35, 55, 80, 110];
export const LATER_POLICY_COST = 140 as const;
export const ROAD_COST = 4 as const;
export const ROME_ROAD_COST = 2 as const;
export const IMPROVEMENT_COST = 10 as const;
export const DISCOUNTED_IMPROVEMENT_COST = 8 as const;
export const BUY_TILE_COST = 8 as const;
export const BORDER_CULTURE_STEP = 4 as const;
export const MAX_QUEUE_LENGTH = 5 as const;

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

export type NationId =
  | 'rome'
  | 'egypt'
  | 'greece'
  | 'persia'
  | 'china'
  | 'japan'
  | 'mali'
  | 'england';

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
    color: '#818862',
    accent: '#919A6E',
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
    color: '#9A9666',
    accent: '#ABA673',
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
    color: '#465E50',
    accent: '#547160',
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
    color: '#867B62',
    accent: '#9A8D71',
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
    color: '#BAA77D',
    accent: '#CBB88D',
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
    color: '#4E7788',
    accent: '#618C9D',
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
    color: '#345261',
    accent: '#416271',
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
    color: '#6B6E70',
    accent: '#8C9194',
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
    traitDescription: 'Дорога стоит 2 золота',
    uniqueUnit: { replaces: 'swordsman', name: 'Легион', melee: 21 },
    capitalNames: ['Рим', 'Остия', 'Равенна', 'Медиолан', 'Аквилиея', 'Капуя'],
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
    capitalNames: ['Фивы', 'Мемфис', 'Гелиополь', 'Александрия', 'Луксор', 'Абидос'],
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
    capitalNames: ['Афины', 'Спарта', 'Коринф', 'Дельфы', 'Милет', 'Фивы'],
  },
  {
    id: 'persia',
    name: 'Персия',
    color: '#7C3E82',
    secondaryColor: '#F0C76E',
    emblem: '☀',
    traitName: 'Царский двор',
    traitDescription: '+2 стартового счастья',
    uniqueBuilding: { replaces: 'market', name: 'Сатрапия', bonusGold: 2 },
    capitalNames: ['Персеполь', 'Сузы', 'Экбатана', 'Пасаргады', 'Сарды', 'Бактра'],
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
    capitalNames: ['Чанъань', 'Лоян', 'Нанкин', 'Ханчжоу', 'Чэнду', 'Кайфэн'],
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
    capitalNames: ['Киото', 'Эдо', 'Осака', 'Нара', 'Камакура', 'Нагасаки'],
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
    capitalNames: ['Тимбукту', 'Гао', 'Дженне', 'Ниани', 'Кубия', 'Такедда'],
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
    capitalNames: ['Лондон', 'Йорк', 'Бристоль', 'Оксфорд', 'Плимут', 'Кентербери'],
  },
];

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
  { id: 0, name: 'Древность', techCost: 12, cityStrength: 14 },
  { id: 1, name: 'Античность', techCost: 35, cityStrength: 18 },
  { id: 2, name: 'Средневековье', techCost: 85, cityStrength: 22 },
  { id: 3, name: 'Индустриальная', techCost: 170, cityStrength: 26 },
  { id: 4, name: 'Современность', techCost: 300, cityStrength: 30 },
];

export interface TechDef {
  id: TechId;
  name: string;
  era: EraId;
  cost: number;
  unlocksLabel: string;
}

export const TECHS: readonly TechDef[] = [
  { id: 'craft', name: 'Ремесло', era: 0, cost: 12, unlocksLabel: 'Мастерская, Мечник' },
  { id: 'writing', name: 'Письмо', era: 0, cost: 12, unlocksLabel: 'Библиотека' },
  { id: 'masonry', name: 'Кладка', era: 0, cost: 12, unlocksLabel: 'Стены, Лучник' },
  { id: 'trade', name: 'Торговля', era: 1, cost: 35, unlocksLabel: 'Рынок, Маршруты' },
  { id: 'citizenship_tech', name: 'Гражданство', era: 1, cost: 35, unlocksLabel: 'Арена' },
  { id: 'navigation', name: 'Навигация', era: 1, cost: 35, unlocksLabel: 'Порт, Корабль, Переправа' },
  { id: 'education', name: 'Образование', era: 2, cost: 85, unlocksLabel: 'Университет' },
  { id: 'printing', name: 'Печать', era: 2, cost: 85, unlocksLabel: 'Музей' },
  { id: 'mechanics', name: 'Механика', era: 2, cost: 85, unlocksLabel: 'Конница, Катапульта' },
  { id: 'steam', name: 'Пар', era: 3, cost: 170, unlocksLabel: 'Фабрика' },
  { id: 'engine', name: 'Двигатель', era: 3, cost: 170, unlocksLabel: 'Нефть, Танк' },
  { id: 'ballistics', name: 'Баллистика', era: 3, cost: 170, unlocksLabel: 'Пехота, Артиллерия' },
  { id: 'rocketry', name: 'Ракетостроение', era: 4, cost: 300, unlocksLabel: 'Космодром' },
  { id: 'computing', name: 'Вычисления', era: 4, cost: 300, unlocksLabel: 'Модули корабля' },
  { id: 'comms', name: 'Связь', era: 4, cost: 300, unlocksLabel: 'Всемирная выставка' },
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
  { id: 'granary', name: 'Амбар', cost: 10, tech: null, requiresBuilding: null, coastalOnly: false, effectLabel: '+2 еды', food: 2 },
  { id: 'monument', name: 'Памятник', cost: 10, tech: null, requiresBuilding: null, coastalOnly: false, effectLabel: '+2 культуры', culture: 2 },
  { id: 'workshop', name: 'Мастерская', cost: 14, tech: 'craft', requiresBuilding: null, coastalOnly: false, effectLabel: '+3 пр.', production: 3 },
  { id: 'library', name: 'Библиотека', cost: 14, tech: 'writing', requiresBuilding: null, coastalOnly: false, effectLabel: '+3 науки', science: 3 },
  { id: 'market', name: 'Рынок', cost: 14, tech: 'trade', requiresBuilding: null, coastalOnly: false, effectLabel: '+4 золота', gold: 4 },
  { id: 'walls', name: 'Стены', cost: 16, tech: 'masonry', requiresBuilding: null, coastalOnly: false, effectLabel: '+40 HP города', maxHpBonus: 40 },
  { id: 'port', name: 'Порт', cost: 16, tech: 'navigation', requiresBuilding: null, coastalOnly: true, effectLabel: '+2 еды, +2 зол.', food: 2, gold: 2 },
  { id: 'arena', name: 'Арена', cost: 18, tech: 'citizenship_tech', requiresBuilding: null, coastalOnly: false, effectLabel: '+2 счастья', happiness: 2 },
  { id: 'museum', name: 'Музей', cost: 24, tech: 'printing', requiresBuilding: 'monument', coastalOnly: false, effectLabel: '+4 культуры', culture: 4 },
  { id: 'university', name: 'Университет', cost: 26, tech: 'education', requiresBuilding: 'library', coastalOnly: false, effectLabel: '+1 науки/жит.', sciencePerPop: 1 },
  { id: 'factory', name: 'Фабрика', cost: 30, tech: 'steam', requiresBuilding: 'workshop', coastalOnly: false, effectLabel: '+5 пр.', production: 5 },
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
  { id: 'gardens', name: 'Сады', cost: 24, era: 0, effectLabel: '+2 еды 4 старейшим городам' },
  { id: 'lighthouse', name: 'Маяк', cost: 36, era: 1, effectLabel: '+1 морск. ход, +3 зол. столице' },
  { id: 'academy', name: 'Академия', cost: 48, era: 2, effectLabel: '+15% науки державы' },
  { id: 'opera', name: 'Опера', cost: 60, era: 3, effectLabel: '+8 культуры' },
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
  { id: 'spaceport', name: 'Космодром', cost: 45, techs: ['rocketry'], effectLabel: 'Открывает модули корабля' },
  { id: 'module_engine', name: 'Двигатель корабля', cost: 30, techs: ['computing'], requiresSpaceport: true, effectLabel: 'Модуль 1/3 для научной победы' },
  { id: 'module_habitat', name: 'Жилой модуль', cost: 30, techs: ['computing'], requiresSpaceport: true, effectLabel: 'Модуль 2/3 для научной победы' },
  { id: 'module_nav', name: 'Навигация корабля', cost: 30, techs: ['computing'], requiresSpaceport: true, effectLabel: 'Модуль 3/3 для научной победы' },
  { id: 'world_fair', name: 'Всемирная выставка', cost: 65, techs: ['comms'], requiresBranches: 2, effectLabel: 'Культурная победа' },
];

export const PROJECT_BY_ID: Record<ProjectId, ProjectDef> = Object.fromEntries(
  PROJECTS.map((p) => [p.id, p]),
) as Record<ProjectId, ProjectDef>;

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
    id: 'settler', name: 'Поселенец', cost: 16, melee: 0, ranged: 0, range: 0, moves: 3, vision: 2,
    upkeep: 0, civilian: true, naval: false, siege: false, tech: null, resource: null, coastalOnly: false,
    symbol: '⚑', upgradesTo: [], isWarriorLine: false,
  },
  scout: {
    id: 'scout', name: 'Разведчик', cost: 8, melee: 7, ranged: 0, range: 1, moves: 4, vision: 3,
    upkeep: 1, civilian: false, naval: false, siege: false, tech: null, resource: null, coastalOnly: false,
    symbol: '➤', upgradesTo: [], isWarriorLine: false,
  },
  warrior: {
    id: 'warrior', name: 'Воин', cost: 10, melee: 12, ranged: 0, range: 1, moves: 2, vision: 2,
    upkeep: 1, civilian: false, naval: false, siege: false, tech: null, resource: null, coastalOnly: false,
    symbol: '⚔', upgradesTo: ['swordsman', 'infantry'], isWarriorLine: true,
  },
  archer: {
    id: 'archer', name: 'Лучник', cost: 14, melee: 8, ranged: 13, range: 2, moves: 2, vision: 2,
    upkeep: 1, civilian: false, naval: false, siege: false, tech: 'masonry', resource: null, coastalOnly: false,
    symbol: '➶', upgradesTo: [], isWarriorLine: false,
  },
  swordsman: {
    id: 'swordsman', name: 'Мечник', cost: 18, melee: 18, ranged: 0, range: 1, moves: 2, vision: 2,
    upkeep: 1, civilian: false, naval: false, siege: false, tech: 'craft', resource: 'iron', coastalOnly: false,
    symbol: '🛡', upgradesTo: ['infantry'], isWarriorLine: true,
  },
  ship: {
    id: 'ship', name: 'Корабль', cost: 20, melee: 16, ranged: 17, range: 2, moves: 4, vision: 2,
    upkeep: 2, civilian: false, naval: true, siege: false, tech: 'navigation', resource: null, coastalOnly: true,
    symbol: '⛵', upgradesTo: [], isWarriorLine: false,
  },
  cavalry: {
    id: 'cavalry', name: 'Конница', cost: 24, melee: 23, ranged: 0, range: 1, moves: 4, vision: 2,
    upkeep: 2, civilian: false, naval: false, siege: false, tech: 'mechanics', resource: 'horses', coastalOnly: false,
    symbol: '♞', upgradesTo: ['tank'], isWarriorLine: false,
  },
  catapult: {
    id: 'catapult', name: 'Катапульта', cost: 22, melee: 9, ranged: 18, range: 2, moves: 2, vision: 2,
    upkeep: 1, civilian: false, naval: false, siege: true, tech: 'mechanics', resource: null, coastalOnly: false,
    symbol: '☄', upgradesTo: ['artillery'], isWarriorLine: false,
  },
  infantry: {
    id: 'infantry', name: 'Пехота', cost: 32, melee: 32, ranged: 0, range: 1, moves: 2, vision: 2,
    upkeep: 1, civilian: false, naval: false, siege: false, tech: 'ballistics', resource: null, coastalOnly: false,
    symbol: '⛨', upgradesTo: [], isWarriorLine: true,
  },
  artillery: {
    id: 'artillery', name: 'Артиллерия', cost: 36, melee: 15, ranged: 30, range: 3, moves: 2, vision: 2,
    upkeep: 1, civilian: false, naval: false, siege: true, tech: 'ballistics', resource: null, coastalOnly: false,
    symbol: '✹', upgradesTo: [], isWarriorLine: false,
  },
  tank: {
    id: 'tank', name: 'Танк', cost: 44, melee: 40, ranged: 0, range: 1, moves: 4, vision: 2,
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
  { id: 'citizenship', name: 'Гражданство', tiers: ['+2 счастья', 'Улучшения стоят 8', '+15% пр. зданий'] },
  { id: 'warfare', name: 'Военное дело', tiers: ['+1 обзора воинам и преемникам', 'Содержание 3 отрядов бесплатно', '+10% силы на своей земле'] },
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
  architect: { id: 'architect', name: 'Архитектор', condition: '3 города', reward: '+12 производства в столице' },
  scientist: { id: 'scientist', name: 'Учёный', condition: '4 технологии', reward: '+25 науки' },
  poet: { id: 'poet', name: 'Поэт', condition: '2 чуда', reward: '+30 культуры' },
  general: { id: 'general', name: 'Полководец', condition: '3 уничтоженных отряда', reward: 'Лечение войск на +20' },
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
    description: '+35% производства поселенцев и 6 стартового производства новым городам',
  },
};
