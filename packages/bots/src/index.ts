import {
  BUILDING_BY_ID,
  DISCOUNTED_IMPROVEMENT_COST,
  IMPROVEMENT_COST,
  MIN_CITY_DISTANCE,
  orderPrice,
  GOLD_BUY_MULTIPLIER,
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
  const campaign = persona === 'conqueror' && view.victoryOptions.conquest;
  // The map preset is public in the lobby. Do not infer undiscovered coasts.
  const islandMap = view.mapType === 'archipelago' || view.mapType === 'twin_worlds';
  const priorities = [
    'writing', 'craft', islandMap ? 'navigation' : 'trade', 'citizenship_tech',
    ...(campaign ? ['mechanics', 'education', 'ballistics', 'steam']
      : ['education', 'printing', 'steam', 'ballistics']),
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

  // A university pays per citizen. Buy in the largest eligible city first,
  // keeping a reserve and finishing existing builds if over half paid for.
  if (persona === 'researcher' && view.victoryOptions.science && view.self.techs.includes('education')) {
    const cost = orderPrice(view,'building',BUILDING_BY_ID.university.cost);
    if (view.self.gold >= cost * GOLD_BUY_MULTIPLIER + 50) {
      const campus = view.cities.filter(c => c.buildings.includes('library') && !c.buildings.includes('university')
        && (c.productionByOrder['building:university'] ?? 0) < cost / 2)
        .sort((a,b) => b.population - a.population)[0];
      if (campus) return {id:cid('campus'),type:'BUY_ORDER',turn:view.turn,city:campus.id,
        order:{kind:'building',refId:'university'}};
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
  const siegeCount = myUnits.filter(u => u.siege).length
    + queued.filter(q => q.refId === 'catapult' || q.refId === 'artillery').length;
  const modern = view.self.techs.includes('ballistics');
  const siegeGoal = campaign && view.self.techs.includes('mechanics') ? 3 : 0;
  // Refits consume the same gold and require the same territory as a manual upgrade.
  if (modern) {
    for (const u of myUnits) {
      if (tileMap.get(tileKey(u.q,u.r))?.ownerSeat !== view.mySeatId) continue;
      const targetType = u.type === 'catapult' ? 'artillery'
        : u.type === 'warrior' || u.type === 'swordsman' ? 'infantry' : null;
      if (!targetType) continue;
      const price = orderPrice(view,'unit',UNIT_TYPES[targetType].cost)
        - orderPrice(view,'unit',UNIT_TYPES[u.type as keyof typeof UNIT_TYPES].cost);
      if (view.self.gold >= price) {
        return { id:cid('upgrade'), turn:view.turn, type:'UPGRADE', unit:u.id, revision:u.revision, targetType };
      }
    }
  }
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
  // Choose one front using only visible units and remembered cities.
  const movable = myUnits.filter(u => !u.skipped && (u.moves > 0 || u.type === 'settler'));
  const allKnownCities = view.tiles.flatMap(t => t.city ? [{
    q:t.q, r:t.r, owner:t.city.owner, id:t.city.id, original:t.city.originalCapitalOf,
  }] : []);
  const atWar = (owner:string) => view.seats.some(s => s.id === owner && s.relation === 'war');
  const fronts = allKnownCities.filter(c => atWar(c.owner));
  const home = view.cities.find(c => c.originalCapitalOf === view.mySeatId) ?? view.cities[0];
  const distance = (a:{q:number;r:number}, b:{q:number;r:number}) => hexDist([a.q,a.r],[b.q,b.r]);
  const capitals = fronts.filter(c => c.original != null);
  const aim = home && capitals.sort((a,b) => Number(b.original === view.mySeatId) - Number(a.original === view.mySeatId)
    || distance(home,a) - distance(home,b))[0];
  const army = myUnits.filter(u => !u.civilian);
  const conquered = new Set(view.cities.map(c => c.originalCapitalOf).filter(id => id != null));
  const nextFront = aim ?? fronts.find(c => !conquered.has(c.owner));
  const siegeNeeded = siegeCount < siegeGoal;
  const needScout = campaign && !army.some(u=>u.type==='scout') && !planned('scout') &&
    view.turn > 20 && view.tiles.some(t => t.state === 'hidden');
  const armyGoal = Math.max(2, view.cities.length + (campaign ? 2 : 0)) + siegeGoal;
  const unitType = siegeNeeded ? (modern ? 'artillery' : 'catapult')
    : needScout ? 'scout'
    : modern ? 'infantry'
    : campaign && view.self.techs.includes('mechanics') && (view.self.supply.horses?.available ?? 0) > 0 ? 'cavalry'
    : view.self.techs.includes('craft') && (view.self.supply.iron?.available ?? 0) > 0 ? 'swordsman'
    : view.self.techs.includes('masonry') ? 'archer' : 'warrior';
  const recruit = siegeNeeded || needScout || combatCount < armyGoal;
  if (campaign && recruit && nextFront && view.self.gold >=
      orderPrice(view,'unit',UNIT_TYPES[unitType].cost) * GOLD_BUY_MULTIPLIER + 50) {
    // Buy at a free city centre near the front, rather than marching from home.
    const depot = view.cities.filter(c => !army.some(u => distance(c,u) === 0))
      .sort((a,b) => distance(a,nextFront) - distance(b,nextFront))[0];
    if (depot) return { id:cid('reinforce'), type:'BUY_ORDER', turn:view.turn, city:depot.id,
      order:{kind:'unit',refId:unitType} };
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
    if (recruit) {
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
    const shot = view.combatForecasts.filter(f => f.attackerId === city.id && f.canAttack)
      .sort((a,b) => a.defenderHpAfter - b.defenderHpAfter)[0];
    if (shot) {
      return {
        id: cid('cshot'), turn: view.turn, type: 'CITY_SHOT', city: city.id,
        targetUnit: shot.targetId, targetRevision: shot.targetRevision, forecastKey: shot.forecastKey,
      };
    }
  }

  const holdingMajority = conquered.has(view.mySeatId) && conquered.size > view.seats.length / 2;
  if (campaign && home && !aim && !holdingMajority && view.turn >= 18 && army.length >= 3) {
    const enemies = view.seats.filter(s => s.alive && s.met && s.relation === 'peace'
      && s.truceTurns === 0 && s.nonAggressionTurns === 0);
    const accessible = (owner:string) => enemies.some(e => e.id === owner);
    const target = allKnownCities.filter(c => accessible(c.owner) && c.original != null)
      .sort((a,b) => distance(home,a) - distance(home,b))[0];
    // Without a confirmed capital, first investigate a frontier rather than chasing a distant scout.
    const border = !target && !nextFront && view.tiles.find(t => t.ownerSeat && accessible(t.ownerSeat)
      && army.some(u => distance(u,t) <= 2));
    const rival = target?.owner ?? (border ? border.ownerSeat : null);
    if (rival) return { id:cid('war'), turn:view.turn, type:'WAR', targetSeat:rival };
  }

  // 9. Bombard first, then let a surviving melee unit occupy the city.
  const orders = view.combatForecasts.filter(f => f.attackerKind === 'unit' && f.canAttack &&
    f.attackerHpAfter > 0 && (f.ranged || !f.defenderHpAfter || f.attackerHpAfter >= 15));
  const priorityOf = (f:typeof orders[number]) => {
    const city = f.targetKind === 'city';
    const capture = city && !f.defenderHpAfter;
    return (capture ? 1000 : 0) + (f.targetId === aim?.id ? 200 : 0) + (f.siegeBonus ? 120 : 0)
      + (!f.defenderHpAfter ? 90 : 0) + f.attackerDamage - f.defenderDamage;
  };
  const attack = orders.sort((a,b) => priorityOf(b) - priorityOf(a))[0];
  if (attack) {
    const unit = myUnits.find(u => u.id === attack.attackerId)!;
    return {
      id:cid('atk'), turn:view.turn, type:'ATTACK', unit:unit.id, revision:unit.revision,
      targetKind:attack.targetKind, targetId:attack.targetId, targetRevision:attack.targetRevision,
      forecastKey:attack.forecastKey,
    };
  }

  for (const unit of movable) {
    // Settler: found city if legal, else walk away from existing cities
    if (unit.type === 'settler') {
      const t = tileMap.get(tileKey(unit.q, unit.r));
      const tooClose = allKnownCities.some((c) => hexDist([unit.q, unit.r], [c.q, c.r]) < MIN_CITY_DISTANCE);
      const settleable = t?.terrain && TERRAINS[t.terrain as TerrainId]?.settleable;
      const foreign = t?.ownerSeat && t.ownerSeat !== view.mySeatId;
      if (!unit.foundBlockedReason && settleable && !tooClose && !foreign) {
        return { id: cid('found'), turn: view.turn, type: 'FOUND', unit: unit.id, revision: unit.revision };
      }
      if (unit.moves <= 0) continue;
      const step = settlementRoute(view, tileMap, unit, allKnownCities);
      if (step) {
        return { id: cid('mov-set'), turn: view.turn, type: 'MOVE', unit: unit.id, revision: unit.revision, to: step };
      }
      return { id: cid('skip'), turn: view.turn, type: 'SKIP', unit: unit.id, revision: unit.revision };
    }

    // Heal if injured
    if (unit.hp < 50) {
      return { id: cid('heal'), turn: view.turn, type: 'FORTIFY', unit: unit.id, revision: unit.revision };
    }

    // Move toward enemy, ruins, or explore fog
    const nearest = [...enemyUnits, ...fronts].sort((a,b) => distance(unit,a) - distance(unit,b))[0];
    const target = !campaign ? nearest : unit.type === 'scout' ? undefined
      : aim ?? (nearest && !conquered.has(nearest.owner) ? nearest : nextFront);
    // Keep a standing guard. A peaceful army should not wander for 200 turns.
    if (!target && unit.type !== 'scout' && view.turn > 12 && !campaign) {
      if (unit.fortified) continue;
      return { id:cid('guard'), turn:view.turn, type:'FORTIFY', unit:unit.id, revision:unit.revision };
    }
    if (campaign || (islandMap && view.self.techs.includes('navigation'))) {
      const step = march(view, tileMap, unit, target);
      if (step) return { id:cid('march'), turn:view.turn, type:'MOVE', unit:unit.id, revision:unit.revision, to:step };
      return { id:cid('hold'), turn:view.turn, type:'FORTIFY', unit:unit.id, revision:unit.revision };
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

function canTraverse(view: PlayerView, unit: UnitView, terrain: string): boolean {
  const tile = TERRAINS[terrain as TerrainId];
  if (!tile) return false;
  if (unit.naval) return tile.passableNaval;
  return tile.passableLand || (tile.passableNaval && view.self.techs.includes('navigation'));
}

// Find a firing position or a frontier. Do not walk back and forth when the
// next step costs more movement than remains this turn.
function march(view:PlayerView, tiles:Map<string,TileView>, unit:UnitView, target?:{q:number;r:number}):Coord|null {
  // A remembered target is not a spotter. Long-range guns must first see
  // the city themselves or have a friendly unit providing sight.
  const range = target && tiles.get(tileKey(target.q,target.r))?.state !== 'visible'
    ? Math.min(unit.range, UNIT_TYPES[unit.type as keyof typeof UNIT_TYPES].vision) : unit.range;
  const origin:Coord = [unit.q,unit.r];
  const open = [{at:origin,first:origin}];
  const seen = new Set([tileKey(...origin)]);
  const occupied = new Set(view.units.filter(u => !u.civilian || u.owner !== unit.owner).map(u => tileKey(u.q,u.r)));
  const allowed = new Set(view.seats.filter(s => s.relation === 'war' || s.openBordersTurns > 0).map(s => s.id));
  allowed.add(unit.owner);
  let best:Coord|null = null;
  let closest = Infinity;
  for (let i=0; i<open.length; i++) {
    const {at, first} = open[i]!;
    const d = target ? hexDist(at,[target.q,target.r]) : 0;
    // Embarked land units cannot fire or occupy a city from the water.
    const terrain = tiles.get(tileKey(...at))?.terrain;
    if (target && d <= range && terrain && (unit.naval || TERRAINS[terrain as TerrainId].passableLand)) {
      if (!i) return null;
      best = first;
      break;
    }
    for (const [dq,dr] of HEX_DIRS) {
      const next:Coord = [at[0]+dq,at[1]+dr];
      const key = tileKey(...next);
      if (seen.has(key)) continue;
      const tile = tiles.get(key);
      if (tile?.state === 'hidden') {
        if (d < closest && i) { closest=d; best=first; }
        continue;
      }
      seen.add(key);
      if (!tile?.terrain || !canTraverse(view,unit,tile.terrain) || occupied.has(key)
        || (tile.ownerSeat && !allowed.has(tile.ownerSeat)) || (tile.city && tile.city.owner !== unit.owner)) continue;
      open.push({ at:next, first:i ? first : next });
    }
    if (!target && best) break;
  }
  if (!best) return null;
  const step = pickMoveStep(view,tiles,unit,(q,r)=>q===best[0] && r===best[1] ? 1 : 0);
  return step && hexDist(step,best)===0 ? step : null;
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
      if (!t?.terrain || !canTraverse(view,unit,t.terrain) ||
          (t.ownerSeat && t.ownerSeat !== unit.owner)) continue;
      if (view.units.some(u=>u.q===xy[0] && u.r===xy[1] && (u.civilian || u.owner !== unit.owner))) continue;
      const step = distance ? first : xy;
      open.push({at:xy,first:step,distance:distance+1});
      if (!TERRAINS[t.terrain as TerrainId].settleable ||
          cities.some(c => hexDist(xy,[c.q,c.r]) < MIN_CITY_DISTANCE)) continue;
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
    if (!canTraverse(view,unit,t.terrain)) continue;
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
    // As in computeStepCost, embarking or landing consumes the remaining moves.
    const cost = def.naval ? 2 : unit.embarked !== ter.passableNaval ? unit.moves
      : ter.passableNaval ? 2 : from?.road && t.road ? 0.5 : ter.moveCost + (river ? 1 : 0);
    if (unit.moves < cost && unit.moves < unit.maxMoves - 0.01) continue;

    const sc = scoreFn(nq, nr);
    if (sc > bestScore) {
      bestScore = sc;
      best = [nq, nr];
    }
  }
  return best;
}
