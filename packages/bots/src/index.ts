import {
  BUILDING_BY_ID,
  DISCOUNTED_IMPROVEMENT_COST,
  IMPROVEMENT_COST,
  WONDERS,
  POLICY_BRANCHES,
  TECHS,
  TERRAINS,
  UNIT_TYPES,
  type PolicyBranchId,
  type TerrainId,
} from '@veka/content';
import type { Command, Coord, PlayerView, TileView, UnitView } from '@veka/protocol';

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
export function planBotAction(view: PlayerView, persona: BotPersona, cmdCounter: number): Command | null {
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

  // The engine selects a fallback automatically. Override it only for the
  // next strategic priority, including the technologies of the final era.
  const culturePlan = view.victoryOptions.culture &&
    (!view.victoryOptions.science || persona === 'builder' || persona === 'diplomat');
  const priorities = [
    'writing', 'craft', 'trade', 'citizenship_tech', 'education',
    persona === 'conqueror' ? 'mechanics' : 'printing',
    'steam', 'ballistics',
    ...(culturePlan ? ['comms', 'rocketry', 'computing'] : ['rocketry', 'computing', 'comms']),
  ];
  const available = TECHS.filter(t => t.era <= view.self.era && !view.self.techs.includes(t.id));
  const priority = priorities.find(id => available.some(t => t.id === id)) ?? available[0]?.id;
  if (priority && priority !== view.self.currentTech) {
    return { id: cid('tech'), turn: view.turn, type: 'RESEARCH', tech: priority };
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
            : ['art', 'exchange', 'citizenship', 'enlightenment', 'warfare'];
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
    if (deal.kind === 'open_borders' || deal.kind === 'non_aggression' || deal.kind === 'peace') {
      return { id: cid('deal-acc'), turn: view.turn, type: 'DEAL', action: 'accept', dealId: deal.id };
    }
    if (deal.kind === 'exchange' && !deal.wantGold && !deal.wantResource) {
      return { id: cid('deal-acc'), turn: view.turn, type: 'DEAL', action: 'accept', dealId: deal.id };
    }
  }

  // 4b. Claim ready promotions on units
  for (const u of view.units) {
    if (u.owner === view.mySeatId && u.promotionsReady > 0) {
      const promo = u.hp < 60 ? 'instant_heal' : persona === 'conqueror' ? 'assault' : 'entrench';
      return { id: cid('promo'), turn: view.turn, type: 'PROMOTE', unit: u.id, revision: u.revision, promotion: promo };
    }
  }

  // 5. Improve owned resource or tile if gold allows
  const impCost = (view.self.policies.citizenship ?? 0) >= 2 ? DISCOUNTED_IMPROVEMENT_COST : IMPROVEMENT_COST;
  if (view.self.gold >= impCost + 15) {
    for (const city of view.cities) {
      for (const [oq, or] of city.ownedTiles) {
        if (oq === city.q && or === city.r) continue;
        const t = tileMap.get(tileKey(oq, or));
        if (!t?.terrain || t.improvement || t.ownerSeat !== view.mySeatId) continue;
        if (view.units.some(u => u.q === oq && u.r === or && u.owner !== view.mySeatId)) continue;
        const def = TERRAINS[t.terrain as TerrainId];
        if (!def || !def.improvement) continue;
        if (t.resource || view.self.gold >= impCost + 40) {
          return { id: cid('imp'), turn: view.turn, type: 'IMPROVE', to: [oq, or], kind: 'improvement' };
        }
      }
    }
  }

  // 6. Queue city production if empty
  const myUnits = view.units.filter((u) => u.owner === view.mySeatId);
  const mySettlers = myUnits.filter((u) => u.type === 'settler').length;
  const targetCities = view.self.course === 'expansion' ? 6 : 4;
  const queued = view.cities.flatMap(c => c.queue);
  const queuedSettlers = queued.filter(q => q.refId === 'settler').length;
  const combatCount = myUnits.filter(u => !u.civilian).length
    + queued.filter(q => q.kind === 'unit' && q.refId !== 'settler').length;
  const byProduction = view.cities.slice().sort((a, b) => b.netProduction - a.netProduction);
  const free = byProduction.filter(c => c.queue.length === 0);
  const finishedBranches = Object.values(view.self.policies).filter(n => n >= 3).length;
  const planned = (id: string) => queued.some(q => q.refId === id);
  const best = free[0];
  const order = (refId: string): Command => ({
    id: cid('project'), turn: view.turn, type: 'QUEUE', city: best!.id,
    action: 'add', order: { kind: 'project', refId },
  });
  if (best && culturePlan && view.self.techs.includes('comms') && finishedBranches >= 2 &&
      !view.self.worldFairCityId && !planned('world_fair')) return order('world_fair');
  if (best && view.victoryOptions.science && view.self.techs.includes('rocketry')) {
    if (!view.self.spaceportCityId && !planned('spaceport')) return order('spaceport');
    if (view.self.spaceportCityId && view.self.techs.includes('computing')) {
      const next = ['module_engine', 'module_habitat', 'module_nav'].find(m =>
        !planned(m) && !view.self.modulesDone.includes(m));
      if (next) return order(next);
    }
  }
  for (const city of free) {
    // Build settler early if under target
    if (
      view.turn < Math.floor(view.maxTurns * 0.55) &&
      view.cities.length + mySettlers + queuedSettlers < targetCities &&
      mySettlers + queuedSettlers < 2 &&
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
    if (combatCount < Math.max(2, view.cities.length + (persona === 'conqueror' ? 2 : 0))) {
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
    // Give new cities food and production before expensive specialisation.
    const preferences = [
      'granary', 'workshop', 'library',
      ...(view.self.happiness < 3 ? ['arena'] : []),
      ...(culturePlan ? ['monument', 'museum', 'university'] : ['university', 'monument', 'museum']),
    ] as const;
    const build = preferences.find(id => {
      const def = BUILDING_BY_ID[id as keyof typeof BUILDING_BY_ID];
      return !city.buildings.includes(id) && (!def.tech || view.self.techs.includes(def.tech))
        && (!def.requiresBuilding || city.buildings.includes(def.requiresBuilding));
    });
    if (build) return { id: cid('q-b'), turn: view.turn, type: 'QUEUE', city: city.id, action: 'add', order: { kind: 'building', refId: build } };
    if (city.id === byProduction[0]?.id && view.cities.length >= 3) {
      const wonder = WONDERS.find(w => w.era <= view.self.era && !view.wondersTaken[w.id] && !planned(w.id)
        && (persona === 'builder' || (culturePlan ? w.id === 'opera' : w.id === 'academy')));
      if (wonder) return { id: cid('q-w'), turn: view.turn, type: 'QUEUE', city: city.id, action: 'add', order: {kind:'wonder', refId:wonder.id} };
    }
  }

  // 7. City defensive shot
  const enemyUnits = view.units.filter((u) => {
    if (u.owner === view.mySeatId) return false;
    const seat = view.seats.find((s) => s.id === u.owner);
    return seat?.relation === 'war';
  });
  for (const city of view.cities) {
    if (!city.canShoot) continue;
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
  const movable = myUnits.filter(u => !u.skipped && (u.moves > 0 || u.type === 'settler'));
  const allKnownCities = view.tiles.filter((t) => t.city).map((t) => ({ q: t.q, r: t.r, owner: t.city!.owner, id: t.city!.id }));

  const fronts = allKnownCities.filter(c => view.seats.some(s => s.id === c.owner && s.relation === 'war'));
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
      if (unit.moves <= 0) continue;
      const step = settlementRoute(view, tileMap, unit, allKnownCities);
      if (step) {
        return { id: cid('mov-set'), turn: view.turn, type: 'MOVE', unit: unit.id, revision: unit.revision, to: step };
      }
      return { id: cid('skip'), turn: view.turn, type: 'SKIP', unit: unit.id, revision: unit.revision };
    }

    // Combat unit: attack adjacent/ranged enemy at war if off cooldown
    if (unit.lastAttackTurn !== view.turn && unit.cooldownLeftMs <= 0 && !unit.embarked && unit.moves >= 0.5) {
      const maxRange = Math.max(1, unit.range);
      const targetUnit = enemyUnits.find(eu => !tileMap.get(tileKey(eu.q, eu.r))?.city
        && !eu.civilian && hexDist([unit.q, unit.r], [eu.q, eu.r]) <= maxRange);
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
        if (c.owner === view.mySeatId || tileMap.get(tileKey(c.q,c.r))?.state !== 'visible') return false;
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
    const target = [...enemyUnits, ...fronts].sort((a,b) =>
      hexDist([unit.q,unit.r],[a.q,a.r]) - hexDist([unit.q,unit.r],[b.q,b.r]))[0];
    // Keep a standing guard. A peaceful army should not wander for 200 turns.
    if (!target && unit.type !== 'scout' && view.turn > 12 && persona !== 'conqueror') {
      if (unit.fortified) continue;
      return { id:cid('guard'), turn:view.turn, type:'FORTIFY', unit:unit.id, revision:unit.revision };
    }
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

// Look beyond the current hex ring so a settler can walk around a bay
// or between two established cities instead of bouncing in a local optimum.
function settlementRoute(
  view: PlayerView, tiles: Map<string, TileView>, unit: UnitView,
  cities: { q: number; r: number }[],
): Coord | null {
  const start: Coord = [unit.q,unit.r];
  const open: {at:Coord; first:Coord; distance:number}[] = [{at:start, first:start, distance:0}];
  const seen = new Set([tileKey(...start)]);
  let best: Coord | null = null;
  let bestScore = -Infinity;
  for (let i = 0; i < open.length; i++) {
    const {at,first,distance} = open[i]!;
    if (distance >= 9) break;
    for (const [dq,dr] of HEX_DIRS) {
      const xy: Coord = [at[0]+dq, at[1]+dr];
      const k=tileKey(...xy);
      if (seen.has(k)) continue;
      seen.add(k);
      const t=tiles.get(k);
      if (!t?.terrain || !TERRAINS[t.terrain as TerrainId]?.passableLand ||
          (t.ownerSeat && t.ownerSeat !== unit.owner)) continue;
      if (view.units.some(u=>u.q===xy[0] && u.r===xy[1] && (u.civilian || u.owner !== unit.owner))) continue;
      const step = distance ? first : xy;
      open.push({at:xy,first:step,distance:distance+1});
      if (!TERRAINS[t.terrain as TerrainId].settleable ||
          cities.some(c => hexDist(xy,[c.q,c.r]) < 4)) continue;
      const fertility = HEX_DIRS.map(([x,y]) => {
        const cell = tiles.get(tileKey(xy[0]+x, xy[1]+y));
        if (!cell?.terrain || cell.ownerSeat) return 0;
        const base = TERRAINS[cell.terrain as TerrainId];
        return base.food + base.production + (cell.resource ? 4 : 0);
      }).sort((a,b)=>b-a).slice(0,3).reduce((a,b)=>a+b,0);
      const score = fertility + (t.resource ? 4 : 0) - distance * 2;
      if (score > bestScore) { bestScore=score; best=step; }
    }
  }
  const desired = best;
  if (desired) {
    // A preferred step over a river may require waiting for fresh movement.
    const step = pickMoveStep(view, tiles, unit, (q,r) => q===desired[0] && r===desired[1] ? 1 : 0);
    return step && hexDist(step,desired)===0 ? step : null;
  }
  return pickMoveStep(view, tiles, unit, (q,r) => {
    const fog = HEX_DIRS.filter(([x,y]) => tiles.get(tileKey(q+x,r+y))?.state==='hidden').length;
    return fog * 3 + Math.min(6,...cities.map(c=>hexDist([q,r],[c.q,c.r])));
  });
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

    const from = tileMap.get(tileKey(unit.q, unit.r));
    const direction = HEX_DIRS.findIndex(([x,y]) => x === dq && y === dr);
    const river = from?.rivers?.includes(direction) || t.rivers?.includes((direction+3)%6);
    const cost = from?.road && t.road ? 0.5 : ter.moveCost + (river && !def.naval ? 1 : 0);
    if (unit.moves < cost && unit.moves < unit.maxMoves - 0.01) continue;

    const sc = scoreFn(nq, nr);
    if (sc > bestScore) {
      bestScore = sc;
      best = [nq, nr];
    }
  }
  return best;
}
