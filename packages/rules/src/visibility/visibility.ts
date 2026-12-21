import { NATION_BY_ID, NATURAL_WONDER_BY_ID, UNIT_TYPES } from '@veka/content';
import type { Coord } from '@veka/protocol';
import type { MatchState } from '../types.js';
import { getTilesInRadius, tileKey } from '../map/hex.js';
import { relationKey } from '../rng.js';

export interface VisibilityEvent {
  kind: 'diplomacy' | 'wonder';
  text: string;
  coord?: Coord;
  audience: string[];
}

export function computeVisibleSet(state: MatchState, seatId: string): Set<string> {
  const seat = state.seats[seatId];
  if (!seat) return new Set();
  if (seat.observing) {
    return new Set(Object.keys(state.tiles));
  }
  const visible = new Set<string>();

  for (const city of Object.values(state.cities)) {
    if (city.owner !== seatId) continue;
    for (const t of getTilesInRadius(state, [city.q, city.r], 2)) {
      visible.add(tileKey(t.q, t.r));
    }
    for (const [oq, or] of city.ownedTiles) {
      visible.add(tileKey(oq, or));
    }
  }

  const warfareBonus = seat.policies.warfare >= 1 ? 1 : 0;
  const americaBonus = seat.nation === 'america' ? 1 : 0;
  for (const unit of Object.values(state.units)) {
    if (unit.owner !== seatId) continue;
    const base = UNIT_TYPES[unit.type];
    const vision = base.vision + (base.isWarriorLine ? warfareBonus : 0) + (!base.naval ? americaBonus : 0);
    for (const t of getTilesInRadius(state, [unit.q, unit.r], vision)) {
      visible.add(tileKey(t.q, t.r));
    }
  }

  return visible;
}

export function refreshVisibilityAndContacts(state: MatchState): VisibilityEvent[] {
  const events: VisibilityEvent[] = [];
  if (!state.naturalWondersFirstFound) state.naturalWondersFirstFound = {};

  for (const seatId of state.seatOrder) {
    const seat = state.seats[seatId];
    if (!seat || !seat.alive) continue;
    if (!seat.discoveredNaturalWonders) seat.discoveredNaturalWonders = [];

    const visible = computeVisibleSet(state, seatId);
    const exploredSet = new Set(seat.explored);
    for (const key of visible) {
      exploredSet.add(key);
      const tile = state.tiles[key];
      if (!tile) continue;

      // Natural Wonder discovery reward (strictly private to discoverer)
      if (tile.naturalWonder && !seat.discoveredNaturalWonders.includes(tile.naturalWonder)) {
        seat.discoveredNaturalWonders.push(tile.naturalWonder);
        const nw = NATURAL_WONDER_BY_ID[tile.naturalWonder];
        if (nw) {
          const isFirst = !state.naturalWondersFirstFound[tile.naturalWonder];
          if (isFirst) state.naturalWondersFirstFound[tile.naturalWonder] = seatId;
          const bonusGold = isFirst ? nw.firstGold : nw.laterGold;
          seat.gold += bonusGold;
          events.push({
            kind: 'wonder',
            text: isFirst
              ? `Вы первыми открыли чудо природы «${nw.name}»! (+${bonusGold} зол., +${nw.happiness} сч.)`
              : `Открыто чудо природы «${nw.name}» (+${bonusGold} зол., +${nw.happiness} сч.).`,
            coord: [tile.q, tile.r],
            audience: [seatId],
          });
        }
      }

      if (tile.ownerCity) {
        const ownerCity = state.cities[tile.ownerCity];
        if (ownerCity && ownerCity.owner !== seatId) {
          recordContact(state, seatId, ownerCity.owner, events);
        }
      }
    }
    seat.explored = Array.from(exploredSet);

    for (const city of Object.values(state.cities)) {
      const ck = tileKey(city.q, city.r);
      if (visible.has(ck)) {
        seat.rememberedCities[ck] = {
          id: city.id,
          name: city.name,
          owner: city.owner,
          population: city.population,
          hp: city.hp,
          maxHp: city.maxHp,
          isCapital: city.isCapital,
          originalCapitalOf: city.originalCapitalOf,
          hasWalls: city.buildings.includes('walls'),
          hasSpaceport: city.projectsCompleted.includes('spaceport'),
          hasWorldFair: city.projectsCompleted.includes('world_fair'),
          wonders: city.wonders.slice(),
          seenTurn: state.turn,
        };
        if (city.owner !== seatId) {
          recordContact(state, seatId, city.owner, events);
        }
      }
    }

    for (const unit of Object.values(state.units)) {
      if (unit.owner === seatId) continue;
      if (visible.has(tileKey(unit.q, unit.r))) {
        recordContact(state, seatId, unit.owner, events);
      }
    }
  }
  return events;
}

function recordContact(state: MatchState, a: string, b: string, log: VisibilityEvent[]): void {
  if (a === b) return;
  const seatA = state.seats[a];
  const seatB = state.seats[b];
  if (!seatA || !seatB) return;
  let added = false;
  if (!seatA.metSeats.includes(b)) {
    seatA.metSeats.push(b);
    added = true;
  }
  if (!seatB.metSeats.includes(a)) {
    seatB.metSeats.push(a);
    added = true;
  }
  if (added) {
    const rk = relationKey(a, b);
    if (!state.relations[rk]) {
      state.relations[rk] = {
        status: 'peace',
        truceUntilTurn: 0,
        openBordersUntilTurn: 0,
        nonAggressionUntilTurn: 0,
      };
    }
    const nameA = NATION_BY_ID[seatA.nation]?.name ?? seatA.displayName;
    const nameB = NATION_BY_ID[seatB.nation]?.name ?? seatB.displayName;
    log.push({
      kind: 'diplomacy',
      text: `${nameA} и ${nameB} установили дипломатический контакт.`,
      audience: [a, b],
    });
  }
}

export function getRelation(state: MatchState, a: string, b: string) {
  if (a === b) return { status: 'peace' as const, truceUntilTurn: 0, openBordersUntilTurn: 0, nonAggressionUntilTurn: 0 };
  const rk = relationKey(a, b);
  return state.relations[rk] ?? { status: 'peace' as const, truceUntilTurn: 0, openBordersUntilTurn: 0, nonAggressionUntilTurn: 0 };
}
