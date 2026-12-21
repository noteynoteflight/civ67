import { NATION_BY_ID } from '@veka/content';
import type { ScoreBreakdown, VictoryClaimView } from '@veka/protocol';
import { computeHappiness } from '../economy/economy.js';
import type { MatchState } from '../types.js';

export function countFinishedBranches(state: MatchState, seatId: string): number {
  const seat = state.seats[seatId];
  if (!seat) return 0;
  return Object.values(seat.policies).filter((tier) => tier >= 3).length;
}

export function getOriginalCapitals(state: MatchState): string[] {
  return Object.values(state.cities)
    .filter((c) => c.originalCapitalOf !== null)
    .map((c) => c.id);
}

export function checkVictoryConditionForSeat(
  state: MatchState,
  seatId: string,
): { kind: 'science' | 'culture' | 'conquest'; cityName: string; cityCoord: [number, number] } | null {
  const seat = state.seats[seatId];
  if (!seat || !seat.alive) return null;

  const allowSci = state.modifiers?.victoryScience ?? true;
  const allowCul = state.modifiers?.victoryCulture ?? true;
  const allowConq = state.modifiers?.victoryConquest ?? true;

  // Science: spaceport intact + 3 modules completed
  if (allowSci && seat.spaceportCityId && seat.modulesDone.length >= 3) {
    const sp = state.cities[seat.spaceportCityId];
    if (sp && sp.owner === seatId && sp.projectsCompleted.includes('spaceport')) {
      return { kind: 'science', cityName: sp.name, cityCoord: [sp.q, sp.r] };
    }
  }

  // Culture: 2 finished branches + comms + intact world fair
  if (allowCul && seat.worldFairCityId && seat.techs.includes('comms') && countFinishedBranches(state, seatId) >= 2) {
    const wf = state.cities[seat.worldFairCityId];
    if (wf && wf.owner === seatId && wf.projectsCompleted.includes('world_fair')) {
      return { kind: 'culture', cityName: wf.name, cityCoord: [wf.q, wf.r] };
    }
  }

  // Conquest: hold own original capital + strictly more than half of all original capitals
  if (allowConq) {
    const allOrigIds = state.seatOrder;
    const threshold = Math.floor(allOrigIds.length / 2) + 1;
    const myCities = Object.values(state.cities).filter((c) => c.owner === seatId);
    const holdsOwnCapital = myCities.some((c) => c.originalCapitalOf === seatId);
    const capitalsHeld = myCities.filter((c) => c.originalCapitalOf !== null);
    if (holdsOwnCapital && capitalsHeld.length >= threshold) {
      const ownCap = myCities.find((c) => c.originalCapitalOf === seatId)!;
      return { kind: 'conquest', cityName: ownCap.name, cityCoord: [ownCap.q, ownCap.r] };
    }
  }

  return null;
}

export function computeScoreBreakdown(state: MatchState, seatId: string): ScoreBreakdown {
  const seat = state.seats[seatId]!;
  const myCities = Object.values(state.cities).filter((c) => c.owner === seatId);
  const population = myCities.reduce((sum, c) => sum + c.population, 0);
  const cities = myCities.length * 3;
  const techs = seat.techs.length * 5;
  const policies = seat.policiesBoughtCount * 8;
  const wonders = myCities.reduce((sum, c) => sum + c.wonders.length, 0) * 12;
  const foreignCapitals =
    myCities.filter((c) => c.originalCapitalOf !== null && c.originalCapitalOf !== seatId).length * 15;
  const greatPeople = seat.greatPeople.length * 4;
  const happiness = computeHappiness(state, seatId).total;
  const gold = Math.floor(seat.gold);
  const total = population + cities + techs + policies + wonders + foreignCapitals + greatPeople;
  return {
    seatId,
    nation: seat.nation,
    displayName: seat.displayName,
    population,
    cities,
    techs,
    policies,
    wonders,
    foreignCapitals,
    greatPeople,
    happiness,
    gold,
    total,
    history: seat.history.slice(),
  };
}

export function resolveVictoriesAtTurnClose(state: MatchState, events: string[]): void {
  const aliveSeats = state.seatOrder.filter((id) => state.seats[id]?.alive);

  // Last seat standing wins immediately
  if (aliveSeats.length <= 1) {
    const scores = state.seatOrder.map((id) => computeScoreBreakdown(state, id)).sort((a, b) => compareScores(a, b));
    state.phase = 'ended';
    state.result = {
      winners: aliveSeats.length === 1 ? aliveSeats : scores.length > 0 ? [scores[0]!.seatId] : [],
      reason: 'elimination',
      scores,
    };
    return;
  }

  // Filter out broken claims and detect completed claims
  const survivingClaims: VictoryClaimView[] = [];
  const completedThisTurn: { seatId: string; kind: 'science' | 'culture' | 'conquest' }[] = [];

  for (const claim of state.victoryClaims) {
    const check = checkVictoryConditionForSeat(state, claim.seatId);
    if (!check || check.kind !== claim.kind) {
      events.push(`Заявка на победу державы ${NATION_BY_ID[state.seats[claim.seatId]!.nation].name} сорвана!`);
      continue;
    }
    if (state.turn >= claim.winOnTurn) {
      completedThisTurn.push({ seatId: claim.seatId, kind: claim.kind });
    }
    survivingClaims.push(claim);
  }

  // Add new claims
  for (const seatId of aliveSeats) {
    const check = checkVictoryConditionForSeat(state, seatId);
    if (!check) continue;
    const already = survivingClaims.some((c) => c.seatId === seatId && c.kind === check.kind);
    if (!already) {
      const claim: VictoryClaimView = {
        seatId,
        nation: state.seats[seatId]!.nation,
        kind: check.kind,
        cityName: check.cityName,
        cityCoord: check.cityCoord,
        claimedTurn: state.turn,
        winOnTurn: state.turn === state.maxTurns ? state.turn : state.turn + 1,
      };
      survivingClaims.push(claim);
      if (state.turn === state.maxTurns) {
        completedThisTurn.push({ seatId, kind: check.kind });
      } else {
        events.push(
          `Заявка на победу (${labelVictory(check.kind)}): ${NATION_BY_ID[claim.nation as keyof typeof NATION_BY_ID].name}, ключевой город ${check.cityName}!`,
        );
      }
    }
  }
  state.victoryClaims = survivingClaims;

  // Check if anyone won on this turn
  if (completedThisTurn.length > 0) {
    const allScores = state.seatOrder.map((id) => computeScoreBreakdown(state, id));
    const winnerIds = Array.from(new Set(completedThisTurn.map((c) => c.seatId)));
    const winnerScores = allScores.filter((s) => winnerIds.includes(s.seatId)).sort(compareScores);
    const best = winnerScores[0]!;
    const tiedWinners = winnerScores
      .filter((s) => compareScores(s, best) === 0)
      .map((s) => s.seatId);
    const reason = completedThisTurn.find((c) => c.seatId === tiedWinners[0])?.kind ?? 'score';
    state.phase = 'ended';
    state.result = {
      winners: tiedWinners,
      reason,
      scores: allScores.sort(compareScores),
    };
    return;
  }

  // Turn 40 ends by score
  if (state.turn >= state.maxTurns) {
    const allScores = state.seatOrder.map((id) => computeScoreBreakdown(state, id)).sort(compareScores);
    const aliveScores = allScores.filter((s) => state.seats[s.seatId]?.alive);
    const best = aliveScores[0] ?? allScores[0]!;
    const winners = aliveScores.filter((s) => compareScores(s, best) === 0).map((s) => s.seatId);
    state.phase = 'ended';
    state.result = {
      winners,
      reason: 'score',
      scores: allScores,
    };
  }
}

export function compareScores(a: ScoreBreakdown, b: ScoreBreakdown): number {
  if (b.total !== a.total) return b.total - a.total;
  if (b.happiness !== a.happiness) return b.happiness - a.happiness;
  return b.gold - a.gold;
}

function labelVictory(kind: 'science' | 'culture' | 'conquest'): string {
  if (kind === 'science') return 'Наука';
  if (kind === 'culture') return 'Культура';
  return 'Завоевание';
}
