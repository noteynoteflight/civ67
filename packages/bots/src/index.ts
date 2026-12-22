import {
  BOT_MIN_WAR_TURNS,
  BUILDING_BY_ID,
  POLICY_BRANCHES,
  TECHS,
  TERRAINS,
  UNIT_TYPES,
  type PolicyBranchId,
  type TerrainId,
} from '@veka/content';
import type { Command, Coord, DealView, PlayerView, TileView } from '@veka/protocol';

const HEX_DIRS: readonly Coord[] = [
  [1, 0],
  [1, -1],
  [0, -1],
  [-1, 0],
  [-1, 1],
  [0, 1],
];

function hexDist(a: Coord, b: Coord): number {
  const dq = a[0] - b[0];
  const dr = a[1] - b[1];
  return Math.max(Math.abs(dq), Math.abs(dr), Math.abs(dq + dr));
}

function tileKey(q: number, r: number): string {
  return `${q},${r}`;
}

export type BotPersona = 'builder' | 'conqueror' | 'researcher' | 'diplomat';

export function getBotPersona(seed: string, seatId: string): BotPersona {
  let h = 2166136261;
  const s = `${seed}:${seatId}`;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  const personas: BotPersona[] = ['builder', 'conqueror', 'researcher', 'diplomat'];
  return personas[Math.abs(h) % personas.length]!;
}

/**
 * Computes the next legal command for a bot given ONLY its fog-filtered PlayerView.
 * Never accesses hidden map or server internals.
 */
export function planBotAction(
  view: PlayerView,
  persona: BotPersona,
  cmdCounter: number,
  rejected: ReadonlySet<string> = NOTHING_REJECTED,
): Command | null {
  const command = chooseAction(view, persona, cmdCounter, rejected);
  // Сервер уже отказал в этом приказе: лучше закончить ход, чем повторять его до конца таймера
  if (command && rejected.has(botActionKey(command))) {
    return { id: `bot-${view.mySeatId}-t${view.turn}-ready-${cmdCounter}`, turn: view.turn, type: 'READY', value: true };
  }
  return command;
}

const NOTHING_REJECTED: ReadonlySet<string> = new Set();

/** Ключ приказа без номера и версии отряда: по нему бот помнит отказы сервера в течение хода. */
export function botActionKey(command: Command): string {
  switch (command.type) {
    case 'IMPROVE':
      return `IMPROVE:${command.to[0]},${command.to[1]}`;
    case 'QUEUE':
    case 'CITY_SHOT':
      return `${command.type}:${command.city}`;
    case 'MOVE':
    case 'ATTACK':
    case 'FOUND':
    case 'SKIP':
    case 'FORTIFY':
    case 'PROMOTE':
      return `UNIT:${command.unit}`;
    case 'DEAL':
      return `DEAL:${command.dealId ?? ''}`;
    default:
      return command.type;
  }
}

function chooseAction(view: PlayerView, persona: BotPersona, cmdCounter: number, rejected: ReadonlySet<string>): Command | null {
  if (view.phase !== 'active' || !view.self.alive || view.self.ready) return null;

  const cid = (tag: string) => `bot-${view.mySeatId}-t${view.turn}-${tag}-${cmdCounter}`;
  const tileMap = new Map<string, TileView>();
  for (const t of view.tiles) {
    tileMap.set(tileKey(t.q, t.r), t);
  }

  // 1. Pick starting course immediately
  if (!view.self.course) {
    return {
      id: cid('course'),
      turn: view.turn,
      type: 'COURSE',
      course: persona === 'conqueror' || persona === 'diplomat' ? 'expansion' : 'tradition',
    };
  }

  // 2. Pick research if empty
  if (!view.self.currentTech) {
    const available = TECHS.filter(
      (t) => t.era <= view.self.era && !view.self.techs.includes(t.id),
    );
    if (available.length > 0) {
      let choice = available[0]!;
      if (persona === 'conqueror') {
        choice = available.find((t) => ['craft', 'masonry', 'mechanics', 'ballistics', 'engine'].includes(t.id)) ?? choice;
      } else if (persona === 'researcher') {
        choice = available.find((t) => ['writing', 'education', 'rocketry', 'computing'].includes(t.id)) ?? choice;
      } else if (persona === 'diplomat') {
        choice = available.find((t) => ['trade', 'citizenship_tech', 'navigation', 'comms'].includes(t.id)) ?? choice;
      }
      return { id: cid('tech'), turn: view.turn, type: 'RESEARCH', tech: choice.id };
    }
  }

  // 3. Buy a policy if affordable
  if (view.self.cultureStored >= view.self.nextPolicyCost) {
    const preferredOrder: PolicyBranchId[] =
      persona === 'conqueror'
        ? ['warfare', 'citizenship', 'enlightenment', 'exchange', 'art']
        : persona === 'researcher'
          ? ['enlightenment', 'citizenship', 'art', 'exchange', 'warfare']
          : persona === 'builder'
            ? ['art', 'citizenship', 'enlightenment', 'exchange', 'warfare']
            : ['exchange', 'art', 'citizenship', 'enlightenment', 'warfare'];
    for (const branch of preferredOrder) {
      if ((view.self.policies[branch] ?? 0) < 3) {
        return { id: cid('policy'), turn: view.turn, type: 'POLICY', branch };
      }
    }
    const fallback = POLICY_BRANCHES.find((b) => (view.self.policies[b.id] ?? 0) < 3);
    if (fallback) {
      return { id: cid('policy'), turn: view.turn, type: 'POLICY', branch: fallback.id };
    }
  }

  // 4. Accept reasonable incoming peace or balanced exchange deals
  for (const deal of view.deals) {
    if (deal.state !== 'pending' || deal.toSeat !== view.mySeatId) continue;
    if (rejected.has(`DEAL:${deal.id}`)) continue;
    const action = acceptsDeal(view, persona, deal) ? 'accept' : 'reject';
    return { id: cid('deal'), turn: view.turn, type: 'DEAL', action, dealId: deal.id };
  }

  // 4b. Claim ready promotions on units
  for (const u of view.units) {
    if (u.owner === view.mySeatId && u.promotionsReady > 0 && !rejected.has(`UNIT:${u.id}`)) {
      const promo = u.hp < 60 ? 'instant_heal' : persona === 'conqueror' ? 'assault' : 'entrench';
      return { id: cid('promo'), turn: view.turn, type: 'PROMOTE', unit: u.id, revision: u.revision, promotion: promo };
    }
  }

  // 5. Improve owned resource or tile if gold allows
  const impCost = (view.self.policies.citizenship ?? 0) >= 2 ? 14 : 18;
  if (view.self.gold >= impCost + 15) {
    const occupiedByOthers = new Set(view.units.filter((u) => u.owner !== view.mySeatId).map((u) => tileKey(u.q, u.r)));
    for (const city of view.cities) {
      for (const [oq, or] of city.ownedTiles) {
        if (oq === city.q && or === city.r) continue;
        const t = tileMap.get(tileKey(oq, or));
        if (!t || !t.terrain || t.improvement) continue;
        const def = TERRAINS[t.terrain as TerrainId];
        if (!def || !def.improvement) continue;
        if (occupiedByOthers.has(tileKey(oq, or)) || rejected.has(`IMPROVE:${oq},${or}`)) continue;
        if (t.resource || view.self.gold >= impCost + 40) {
          return { id: cid('imp'), turn: view.turn, type: 'IMPROVE', to: [oq, or], kind: 'improvement' };
        }
      }
    }
  }

  // 6. Queue city production if empty
  const myUnits = view.units.filter((u) => u.owner === view.mySeatId);
  const mySettlers = myUnits.filter((u) => u.type === 'settler').length;
  const projectsInWork = new Set(view.cities.flatMap((c) => c.queue.filter((q) => q.kind === 'project').map((q) => q.refId)));
  const targetCities = view.self.course === 'expansion' ? 5 : 4;
  for (const city of view.cities) {
    if (city.queue.length > 0 || rejected.has(`QUEUE:${city.id}`)) continue;
    // Build settler early if under target
    if (
      view.turn < Math.floor(view.maxTurns * 0.55) &&
      view.cities.length + mySettlers < targetCities &&
      city.population >= 2 &&
      view.self.happiness >= 0
    ) {
      return {
        id: cid('q-set'),
        turn: view.turn,
        type: 'QUEUE',
        city: city.id,
        action: 'add',
        order: { kind: 'unit', refId: 'settler' },
      };
    }
    // Build a defender if army is tiny
    const combatCount = myUnits.filter((u) => !u.civilian).length;
    if (combatCount < Math.max(2, view.cities.length + 1)) {
      const unitType = view.self.techs.includes('ballistics')
        ? 'infantry'
        : view.self.techs.includes('craft') && (view.self.supply.iron?.available ?? 0) > 0
          ? 'swordsman'
          : view.self.techs.includes('masonry')
            ? 'archer'
            : 'warrior';
      return {
        id: cid('q-unit'),
        turn: view.turn,
        type: 'QUEUE',
        city: city.id,
        action: 'add',
        order: { kind: 'unit', refId: unitType },
      };
    }
    // Victory projects
    if (view.self.techs.includes('rocketry') && !view.self.spaceportCityId && !projectsInWork.has('spaceport')) {
      return { id: cid('q-sp'), turn: view.turn, type: 'QUEUE', city: city.id, action: 'add', order: { kind: 'project', refId: 'spaceport' } };
    }
    if (view.self.spaceportCityId && view.self.techs.includes('computing')) {
      const mod = ['module_engine', 'module_habitat', 'module_nav'].find((m) => !view.self.modulesDone.includes(m) && !projectsInWork.has(m));
      if (mod) {
        return { id: cid('q-mod'), turn: view.turn, type: 'QUEUE', city: city.id, action: 'add', order: { kind: 'project', refId: mod } };
      }
    }
    // Otherwise let profile pick or pick a building
    const buildPref = persona === 'researcher' ? 'library' : persona === 'builder' ? 'monument' : 'granary';
    const bDef = BUILDING_BY_ID[buildPref];
    if (!city.buildings.includes(buildPref) && (!bDef.tech || view.self.techs.includes(bDef.tech))) {
      return { id: cid('q-b'), turn: view.turn, type: 'QUEUE', city: city.id, action: 'add', order: { kind: 'building', refId: buildPref } };
    }
  }

  // 7. City defensive shot
  const enemyUnits = view.units.filter((u) => {
    if (u.owner === view.mySeatId) return false;
    const seat = view.seats.find((s) => s.id === u.owner);
    return seat?.relation === 'war';
  });
  for (const city of view.cities) {
    if (!city.canShoot || rejected.has(`CITY_SHOT:${city.id}`)) continue;
    const target = enemyUnits.find((eu) => hexDist([city.q, city.r], [eu.q, eu.r]) <= 2);
    if (target) {
      return {
        id: cid('cshot'),
        turn: view.turn,
        type: 'CITY_SHOT',
        city: city.id,
        targetUnit: target.id,
        targetRevision: target.revision,
      };
    }
  }

  // 8. Consider declaring war if conqueror with advantage & met neighbor
  if (view.turn >= 18 && persona === 'conqueror') {
    const metPeace = view.seats.find(
      (s) => s.id !== view.mySeatId && s.alive && s.met && s.relation === 'peace' && s.truceTurns === 0 && s.nonAggressionTurns === 0,
    );
    const myCombat = myUnits.filter((u) => !u.civilian).length;
    if (metPeace && myCombat >= 3) {
      const visibleTarget = view.units.find((u) => u.owner === metPeace.id);
      if (visibleTarget) {
        return { id: cid('war'), turn: view.turn, type: 'WAR', targetSeat: metPeace.id };
      }
    }
  }

  // 9. Act with movable units
  const movable = myUnits.filter((u) => !u.skipped && u.moves > 0 && !rejected.has(`UNIT:${u.id}`));
  const allKnownCities = view.tiles.filter((t) => t.city).map((t) => ({ q: t.q, r: t.r, owner: t.city!.owner, id: t.city!.id }));

  for (const unit of movable) {
    // Settler: found city if legal, else walk away from existing cities
    if (unit.type === 'settler') {
      const t = tileMap.get(tileKey(unit.q, unit.r));
      const tooClose = allKnownCities.some((c) => hexDist([unit.q, unit.r], [c.q, c.r]) < 4);
      const settleable = t?.terrain && TERRAINS[t.terrain as TerrainId]?.settleable;
      const foreign = t?.ownerSeat && t.ownerSeat !== view.mySeatId;
      if (settleable && !tooClose && !foreign) {
        return { id: cid('found'), turn: view.turn, type: 'FOUND', unit: unit.id, revision: unit.revision };
      }
      const step = pickMoveStep(view, tileMap, unit, (nq, nr) => {
        const minCityDist = allKnownCities.length > 0
          ? Math.min(...allKnownCities.map((c) => hexDist([nq, nr], [c.q, c.r])))
          : 5;
        return Math.min(minCityDist, 6);
      });
      if (step) {
        return { id: cid('mov-set'), turn: view.turn, type: 'MOVE', unit: unit.id, revision: unit.revision, to: step };
      }
      return { id: cid('skip'), turn: view.turn, type: 'SKIP', unit: unit.id, revision: unit.revision };
    }

    // Combat unit: attack adjacent/ranged enemy at war if off cooldown
    if (unit.lastAttackTurn !== view.turn && unit.cooldownLeftMs <= 0 && !unit.embarked && unit.moves >= 0.5) {
      const maxRange = Math.max(1, unit.range);
      const targetUnit = enemyUnits.find((eu) => hexDist([unit.q, unit.r], [eu.q, eu.r]) <= maxRange);
      if (targetUnit && (unit.hp >= 35 || unit.ranged > 0)) {
        return {
          id: cid('atk'),
          turn: view.turn,
          type: 'ATTACK',
          unit: unit.id,
          revision: unit.revision,
          targetKind: 'unit',
          targetId: targetUnit.id,
          targetRevision: targetUnit.revision,
        };
      }
      const targetCity = allKnownCities.find((c) => {
        if (c.owner === view.mySeatId) return false;
        const s = view.seats.find((x) => x.id === c.owner);
        return s?.relation === 'war' && hexDist([unit.q, unit.r], [c.q, c.r]) <= maxRange;
      });
      if (targetCity) {
        return {
          id: cid('atkc'),
          turn: view.turn,
          type: 'ATTACK',
          unit: unit.id,
          revision: unit.revision,
          targetKind: 'city',
          targetId: targetCity.id,
          targetRevision: 0,
        };
      }
    }

    // Heal if injured
    if (unit.hp < 50) {
      return { id: cid('heal'), turn: view.turn, type: 'FORTIFY', unit: unit.id, revision: unit.revision };
    }

    // Move toward enemy, ruins, or explore fog
    const target = enemyUnits[0];
    const step = pickMoveStep(view, tileMap, unit, (nq, nr) => {
      if (target) return -hexDist([nq, nr], [target.q, target.r]);
      const tile = tileMap.get(tileKey(nq, nr));
      let score = tile?.ruins ? 40 : 0;
      for (const [dq, dr] of HEX_DIRS) {
        const nt = tileMap.get(tileKey(nq + dq, nr + dr));
        if (!nt || nt.state === 'hidden') score += 3;
        else if (nt.state === 'explored') score += 1;
      }
      return score + ((nq * 7 + nr * 13 + view.turn) % 3) * 0.1;
    });
    if (step) {
      return { id: cid('mov'), turn: view.turn, type: 'MOVE', unit: unit.id, revision: unit.revision, to: step };
    }
    return { id: cid('skip'), turn: view.turn, type: 'SKIP', unit: unit.id, revision: unit.revision };
  }

  // 10. Ready up
  return { id: cid('ready'), turn: view.turn, type: 'READY', value: true };
}

function acceptsDeal(view: PlayerView, persona: BotPersona, deal: DealView): boolean {
  switch (deal.kind) {
    case 'peace': {
      // Нападение не заканчивается миром на следующий же ход, а побеждающий бот продолжает войну
      const enemy = view.seats.find((s) => s.id === deal.fromSeat);
      if (!enemy || enemy.warTurns < BOT_MIN_WAR_TURNS) return false;
      const threat = armyStrength(view, deal.fromSeat);
      return threat === 0 || armyStrength(view, view.mySeatId) < threat * 1.3 || enemy.warTurns >= BOT_MIN_WAR_TURNS * 4;
    }
    case 'non_aggression':
      return persona !== 'conqueror';
    case 'open_borders':
      return true;
    case 'exchange':
      return !deal.wantGold && !deal.wantResource;
    default:
      return false;
  }
}

/** Сила видимых боевых отрядов державы с учётом здоровья. */
function armyStrength(view: PlayerView, seatId: string): number {
  return view.units
    .filter((u) => u.owner === seatId && !u.civilian)
    .reduce((sum, u) => sum + (Math.max(u.melee, u.ranged) * u.hp) / 100, 0);
}

function pickMoveStep(
  view: PlayerView,
  tileMap: Map<string, TileView>,
  unit: PlayerView['units'][number],
  scoreFn: (nq: number, nr: number) => number,
): Coord | null {
  const def = UNIT_TYPES[unit.type as keyof typeof UNIT_TYPES];
  if (!def) return null;
  let best: Coord | null = null;
  let bestScore = -99999;

  for (const [dq, dr] of HEX_DIRS) {
    const nq = unit.q + dq;
    const nr = unit.r + dr;
    const t = tileMap.get(tileKey(nq, nr));
    if (!t || t.state === 'hidden' || !t.terrain) continue;
    const ter = TERRAINS[t.terrain as TerrainId];
    if (!ter) continue;
    if (def.naval ? !ter.passableNaval : !ter.passableLand) continue;
    if (t.city && t.city.owner !== view.mySeatId) continue;
    if (t.ownerSeat && t.ownerSeat !== view.mySeatId) {
      const s = view.seats.find((x) => x.id === t.ownerSeat);
      if (!s || (s.relation !== 'war' && s.openBordersTurns <= 0)) continue;
    }
    const occupied = view.units.some(
      (u) => u.q === nq && u.r === nr && (u.owner !== view.mySeatId || u.civilian === unit.civilian),
    );
    if (occupied) continue;

    const cost = ter.moveCost;
    if (unit.moves < cost && unit.moves < unit.maxMoves - 0.01) continue;

    const sc = scoreFn(nq, nr);
    if (sc > bestScore) {
      bestScore = sc;
      best = [nq, nr];
    }
  }
  return best;
}
