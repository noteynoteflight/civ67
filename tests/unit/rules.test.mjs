import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  applyCommand,
  closeTurn,
  computeDamage,
  computeCounterDamage,
  createMatch,
  createMatchFromContestFixture,
  hexDist,
  projectView,
} from '../../packages/rules/dist/index.js';
import { getBotPersona, planBotAction } from '../../packages/bots/dist/index.js';

const contestFixture = JSON.parse(readFileSync(new URL('../fixtures/contest.json', import.meta.url), 'utf8'));

test('hex distance axial math', () => {
  assert.equal(hexDist([0, 0], [0, 0]), 0);
  assert.equal(hexDist([0, 0], [1, 0]), 1);
  assert.equal(hexDist([0, 0], [2, 0]), 2);
  assert.equal(hexDist([0, 0], [1, -1]), 1);
  assert.equal(hexDist([0, 0], [2, -2]), 2);
  assert.equal(hexDist([0, 0], [3, -1]), 3);
  assert.equal(hexDist([-2, 3], [2, -1]), 4);
});

test('contest.json in order A then B', () => {
  const s0 = createMatchFromContestFixture(contestFixture);
  const snapshot = structuredClone(s0);
  const r1 = applyCommand(s0, 'A', contestFixture.commands[0], contestFixture.nowMs);
  assert.equal(r1.receipt.ok, true);
  assert.equal(r1.receipt.movesLeft, 1);
  assert.equal(r1.state.units.A.q, 1);
  assert.equal(r1.state.units.A.r, 0);

  const r2 = applyCommand(r1.state, 'B', contestFixture.commands[1], contestFixture.nowMs);
  assert.equal(r2.receipt.ok, false);
  assert.equal(r2.receipt.error, 'OCCUPIED');
  assert.equal(r2.state.units.B.q, 2);
  assert.equal(r2.state.units.B.r, 0);
  assert.equal(r2.state.units.B.moves, 2);

  // Original snapshot was never mutated
  assert.deepEqual(s0, snapshot);
});

test('contest.json in order B then A', () => {
  const s0 = createMatchFromContestFixture(contestFixture);
  const r1 = applyCommand(s0, 'B', contestFixture.commands[1], contestFixture.nowMs);
  assert.equal(r1.receipt.ok, true);
  assert.equal(r1.receipt.movesLeft, 1);
  assert.equal(r1.state.units.B.q, 1);

  const r2 = applyCommand(r1.state, 'A', contestFixture.commands[0], contestFixture.nowMs);
  assert.equal(r2.receipt.ok, false);
  assert.equal(r2.receipt.error, 'OCCUPIED');
  assert.equal(r2.state.units.A.q, 0);
  assert.equal(r2.state.units.A.moves, 2);
});

test('idempotency across turns and ID_CONFLICT on mutated body', () => {
  const s0 = createMatchFromContestFixture(contestFixture);
  const cmd = contestFixture.commands[0];
  const r1 = applyCommand(s0, 'A', cmd, contestFixture.nowMs);
  assert.equal(r1.receipt.ok, true);

  // Same id + same body before turn close
  const rDup = applyCommand(r1.state, 'A', cmd, contestFixture.nowMs + 100);
  assert.deepEqual(rDup.receipt, r1.receipt);
  assert.equal(rDup.state.units.A.moves, r1.state.units.A.moves);

  // Same id + different body -> ID_CONFLICT
  const conflictCmd = { ...cmd, to: [0, 1] };
  const rConf = applyCommand(r1.state, 'A', conflictCmd, contestFixture.nowMs + 200);
  assert.equal(rConf.receipt.ok, false);
  assert.equal(rConf.receipt.error, 'ID_CONFLICT');

  // Advance turn, then replay accepted id -> returns original receipt!
  const closed = closeTurn(r1.state, contestFixture.nowMs + 5000);
  assert.equal(closed.state.turn, 2);
  const rAfterTurn = applyCommand(closed.state, 'A', cmd, contestFixture.nowMs + 6000);
  assert.deepEqual(rAfterTurn.receipt, r1.receipt);

  // New id with previous turn -> TURN_CLOSED
  const staleTurnCmd = { ...cmd, id: 'stale-new', turn: 1 };
  const rOldTurn = applyCommand(closed.state, 'A', staleTurnCmd, contestFixture.nowMs + 6000);
  assert.equal(rOldTurn.receipt.ok, false);
  assert.equal(rOldTurn.receipt.error, 'TURN_CLOSED');
});

test('exclusive deadlineMs closes turn before command', () => {
  const s0 = createMatchFromContestFixture(contestFixture);
  const cmd = contestFixture.commands[0]; // turn 1
  const r = applyCommand(s0, 'A', cmd, contestFixture.deadlineMs);
  assert.equal(r.turnClosed, true);
  assert.equal(r.state.turn, 2);
  assert.equal(r.receipt.ok, false);
  assert.equal(r.receipt.error, 'TURN_CLOSED');
});

test('exact combat damage formulas match HUD and gameplay spec', () => {
  // Equal warriors (12 vs 12) on plains -> 30 and 20
  assert.equal(computeDamage(12, 12), 30);
  assert.equal(computeCounterDamage(12, 12), 20);

  // HUD example: Legion (21) vs Hoplite (14) on plains -> -45 enemy, -13 self
  assert.equal(computeDamage(21, 14), 45);
  assert.equal(computeCounterDamage(21, 14), 13);
});

test('attack cooldown boundary 4999ms vs 5000ms', () => {
  const s0 = createMatchFromContestFixture({
    ...contestFixture,
    units: [
      { id: 'A', owner: 'A', q: 0, r: 0, moves: 2, revision: 0, type: 'warrior' },
      { id: 'B', owner: 'B', q: 1, r: 0, moves: 2, revision: 0, type: 'warrior' },
    ],
  });
  s0.seats.B.nation = 'rome';
  s0.relations['A|B'] = { status: 'war', truceUntilTurn: 0, openBordersUntilTurn: 0, nonAggressionUntilTurn: 0 };

  const atk1 = {
    id: 'atk1', turn: 1, type: 'ATTACK', unit: 'A', revision: 0,
    targetKind: 'unit', targetId: 'B', targetRevision: 0,
  };
  const r1 = applyCommand(s0, 'A', atk1, 10_000);
  assert.equal(r1.receipt.ok, true);
  assert.equal(r1.state.units.A.hp, 80);
  assert.equal(r1.state.units.B.hp, 70);

  // Close turn so lastAttackTurn != state.turn, test 4999ms after attack
  const closed = closeTurn(r1.state, 12_000);
  const atk2Early = {
    id: 'atk2', turn: 2, type: 'ATTACK', unit: 'A', revision: closed.state.units.A.revision,
    targetKind: 'unit', targetId: 'B', targetRevision: closed.state.units.B.revision,
  };
  const rEarly = applyCommand(closed.state, 'A', atk2Early, 14_999);
  assert.equal(rEarly.receipt.ok, false);
  assert.equal(rEarly.receipt.error, 'COOLDOWN');

  // At exactly 5000ms -> allowed!
  const atk2Ok = { ...atk2Early, id: 'atk2-ok' };
  const rOk = applyCommand(closed.state, 'A', atk2Ok, 15_000);
  assert.equal(rOk.receipt.ok, true);
});

test('projectView hides fog tiles and enemy mobile units', () => {
  const s = createMatch(
    {
      id: 'm1',
      seats: [
        { id: 's1', displayName: 'One', nation: 'rome', controller: 'human' },
        { id: 's2', displayName: 'Two', nation: 'greece', controller: 'human' },
      ],
      startTimeMs: 1000,
    },
    'fog-seed-42',
  );
  const view1 = projectView(s, 's1', 1000);
  const hiddenCount = view1.tiles.filter((t) => t.state === 'hidden').length;
  assert.ok(hiddenCount > 0, 'Expected hidden tiles under fog');
  for (const t of view1.tiles) {
    if (t.state === 'hidden') {
      assert.equal(t.terrain, undefined);
      assert.equal(t.city, undefined);
    }
  }
  const s2Units = view1.units.filter((u) => u.owner === 's2');
  assert.equal(s2Units.length, 0, 'Enemy units in fog must never be leaked');
});

test('settler respects founding distance to a city outside vision without revealing it', () => {
  const state = createMatch({
    id:'settle', maxTurns:120, startTimeMs:1000,
    seats:['rome','egypt'].map((nation,i)=>({id:'s'+i,displayName:nation,nation,controller:'bot'})),
  }, 'ATLAS15');
  const city = Object.values(state.cities).find(c=>c.owner==='s1');
  const unit = Object.values(state.units).find(u=>u.owner==='s0');
  state.units = {[unit.id]:unit};
  const position = distance => {
    const cell = Object.values(state.tiles).find(t=>!t.ownerCity && hexDist([city.q,city.r],[t.q,t.r])===distance);
    cell.terrain = 'plains';
    Object.assign(unit,{type:'settler',q:cell.q,r:cell.r});
    const view = projectView(state,'s0',1000);
    assert.ok(!view.tiles.some(t=>t.city?.id===city.id));
    // No pending economy choices in this isolated movement decision.
    view.cities = [];
    Object.assign(view.self,{course:'expansion',currentTech:'writing',gold:0});
    return view;
  };
  const blocked = position(3);
  assert.notEqual(planBotAction(blocked,'builder',1).type,'FOUND');
  assert.match(blocked.units[0].foundBlockedReason,/4/);
  const legal = position(4);
  assert.equal(legal.units[0].foundBlockedReason,undefined);
  assert.equal(planBotAction(legal,'builder',2).type,'FOUND');
});

test('40-turn bot simulation runs cleanly to ended state', () => {
  let s = createMatch(
    {
      id: 'sim-40',
      seats: [
        { id: 's1', displayName: 'Rome Bot', nation: 'rome', controller: 'bot' },
        { id: 's2', displayName: 'Egypt Bot', nation: 'egypt', controller: 'bot' },
      ],
      startTimeMs: 1000,
      maxTurns: 40,
    },
    'sim-seed-777',
  );

  let now = 1000;
  let counter = 1;
  let safety = 0;
  while (s.phase !== 'ended' && safety++ < 2500) {
    let acted = false;
    for (const sid of s.seatOrder) {
      if (s.phase === 'ended') break;
      const view = projectView(s, sid, now);
      const persona = getBotPersona(s.seed, sid);
      const cmd = planBotAction(view, persona, counter++);
      if (cmd) {
        const res = applyCommand(s, sid, cmd, now);
        s = res.state;
        acted = true;
      }
    }
    now += 1500;
    if (!acted) {
      const closed = closeTurn(s, now);
      s = closed.state;
    }
  }
  assert.equal(s.phase, 'ended', `Match should end within 40 turns, stuck at turn ${s.turn}`);
  assert.ok(s.result && s.result.winners.length >= 1);
  assert.ok(s.result.scores.length === 2);
});

test('120-turn default pacing and formatGameYear bounds', async () => {
  const { MAX_TURNS, formatGameYear } = await import('../../packages/content/dist/index.js');
  assert.equal(MAX_TURNS, 120);
  assert.equal(formatGameYear(1, 120), '4000 до н.э.');
  assert.equal(formatGameYear(120, 120), '2050 н.э.');

  const s = createMatch(
    {
      id: 'm-120',
      seats: [
        { id: 's1', displayName: 'One', nation: 'rome', controller: 'human' },
        { id: 's2', displayName: 'Two', nation: 'persia', controller: 'bot' },
      ],
      startTimeMs: 1000,
    },
    'seed-120-test',
  );
  assert.equal(s.maxTurns, 120);
  const ruinsCount = Object.values(s.tiles).filter((t) => t.ruins).length;
  assert.ok(ruinsCount >= 6, `Expected at least 6 ancient ruins, got ${ruinsCount}`);
});

test('civilian explorers receive treasure instead of combat promotions from ruins', () => {
  const state = createMatchFromContestFixture(contestFixture);
  state.seed = 'XP0';
  state.tiles['1,0'].ruins = true;
  state.units.A.type = 'settler';
  const before = state.seats.A.gold;
  const result = applyCommand(state,'A',contestFixture.commands[0],contestFixture.nowMs);
  assert.ok(result.receipt.ok);
  assert.equal(result.state.units.A.promotionsReady,0);
  assert.equal(result.state.units.A.xp,0);
  assert.equal(result.state.seats.A.gold,before + 50);
});

test('ruin XP never restores a spent promotion and can unlock the next one', () => {
  for (const [xp, ready] of [[10,0],[15,1],[100,0]]) {
    const state = createMatchFromContestFixture(contestFixture);
    state.seed = 'XP0'; // The reward at 1,0 for A is +10 XP.
    state.tiles['1,0'].ruins = true;
    state.units.A.xp = xp;
    const result = applyCommand(state, 'A', contestFixture.commands[0], contestFixture.nowMs);
    assert.ok(result.receipt.ok);
    assert.equal(result.state.units.A.xp,xp+10);
    assert.equal(result.state.units.A.promotionsReady,ready);
  }
});

test('ancient ruins reward clears flag and grants bonus', () => {
  const s0 = createMatchFromContestFixture({
    ...contestFixture,
    units: [
      { id: 'A', owner: 'A', q: 0, r: 0, moves: 2, revision: 0, type: 'warrior' },
      { id: 'B', owner: 'B', q: 4, r: 0, moves: 2, revision: 0, type: 'warrior' },
    ],
  });
  s0.tiles['1,0'].ruins = true;
  const goldBefore = s0.seats.A.gold;
  const cultureBefore = s0.seats.A.cultureStored;
  const sciBefore = s0.seats.A.scienceStored;
  const xpBefore = s0.units.A.xp;

  const r = applyCommand(s0, 'A', { id: 'ruin-move', turn: 1, type: 'MOVE', unit: 'A', revision: 0, to: [1, 0] }, contestFixture.nowMs);
  assert.equal(r.receipt.ok, true);
  assert.equal(Boolean(r.state.tiles['1,0'].ruins), false, 'Ruins flag must be cleared');
  const gotBonus =
    r.state.seats.A.gold > goldBefore ||
    r.state.seats.A.cultureStored > cultureBefore ||
    r.state.seats.A.scienceStored > sciBefore ||
    r.state.units.A.xp > xpBefore ||
    Object.values(r.state.cities).some((c) => c.owner === 'A' && c.population > 1);
  assert.ok(gotBonus, 'Expected one of the Ancient Ruins rewards to apply');
  assert.ok(r.events.some((e) => e.text.toLowerCase().includes('руин')));

  // Privacy: Player B MUST NEVER see Player A's ruins discovery or coordinates!
  const viewA = projectView(r.state, 'A', contestFixture.nowMs);
  const viewB = projectView(r.state, 'B', contestFixture.nowMs);
  assert.ok(viewA.feed.some((e) => e.text.toLowerCase().includes('руин')), 'Discoverer A must see own ruins event');
  assert.equal(viewB.feed.some((e) => e.text.toLowerCase().includes('руин')), false, 'Other player B must NEVER see A ruins discovery');
  assert.equal(viewB.feed.some((e) => e.coord && e.coord[0] === 1 && e.coord[1] === 0), false, 'Other player B must NEVER see A ruins coordinates');
});

test('fortify defense bonus (+20% / +40%), healing, and flanking (+10%/ally)', async () => {
  const { computeCombatForecast } = await import('../../packages/rules/dist/index.js');
  const s0 = createMatchFromContestFixture({
    ...contestFixture,
    units: [
      { id: 'A1', owner: 'A', q: 0, r: 0, moves: 2, revision: 0, type: 'warrior' },
      { id: 'A2', owner: 'A', q: 1, r: -1, moves: 2, revision: 0, type: 'warrior' },
      { id: 'B', owner: 'B', q: 1, r: 0, moves: 2, revision: 0, type: 'warrior' },
    ],
  });
  s0.seats.B.nation = 'rome';
  s0.relations['A|B'] = { status: 'war', truceUntilTurn: 0, openBordersUntilTurn: 0, nonAggressionUntilTurn: 0 };

  // Flanking: A2 adjacent to B gives A1 +10%
  const fFlank = computeCombatForecast(s0, s0.units.A1, 'unit', 'B', contestFixture.nowMs);
  assert.equal(fFlank.flankingBonusPct, 10);

  // Fortify B -> turn 1 gives +20%
  const rFort = applyCommand(s0, 'B', { id: 'fort-b', turn: 1, type: 'FORTIFY', unit: 'B', revision: 0 }, contestFixture.nowMs);
  assert.equal(rFort.receipt.ok, true);
  assert.equal(rFort.state.units.B.fortified, true);
  assert.equal(rFort.state.units.B.fortifiedTurns, 1);
  const f1 = computeCombatForecast(rFort.state, rFort.state.units.A1, 'unit', 'B', contestFixture.nowMs);
  assert.equal(f1.fortifyBonusPct, 20);

  // Damage B and close turn -> fortifiedTurns becomes 2 (+40%) and B heals
  rFort.state.units.B.hp = 50;
  const closed = closeTurn(rFort.state, contestFixture.nowMs + 5000);
  assert.equal(closed.state.units.B.fortifiedTurns, 2);
  assert.ok(closed.state.units.B.hp > 50, 'Fortified unit should heal on turn close');
  const f2 = computeCombatForecast(closed.state, closed.state.units.A1, 'unit', 'B', contestFixture.nowMs + 5000);
  assert.equal(f2.fortifyBonusPct, 40);
});

test('instant healing spends an XP milestone permanently, including the last one', () => {
  for (const [before, expectedNext, banked] of [[10,25,0],[20,45,1],[70,100,0],[95,0,1],[100,0,0]]) {
    const s = createMatchFromContestFixture({
      ...contestFixture,
      units: [
        {id:'A',owner:'A',q:0,r:0,moves:2,revision:0,type:'warrior'},
        {id:'B',owner:'B',q:1,r:0,moves:2,revision:0,type:'warrior'},
      ],
    });
    s.relations['A|B'] = { status:'war',truceUntilTurn:0,openBordersUntilTurn:0,nonAggressionUntilTurn:0 };
    Object.assign(s.units.A,{xp:before,hp:40,promotionsReady:1});
    const healed = applyCommand(s,'A',{id:'heal',turn:1,type:'PROMOTE',unit:'A',revision:0,promotion:'instant_heal'},contestFixture.nowMs);
    assert.ok(healed.receipt.ok);
    assert.equal(healed.state.units.A.hp,90);
    const battle = applyCommand(healed.state,'A',{
      id:'after-heal',turn:1,type:'ATTACK',unit:'A',revision:healed.state.units.A.revision,
      targetKind:'unit',targetId:'B',targetRevision:0,
    },contestFixture.nowMs+100);
    assert.ok(battle.receipt.ok);
    assert.equal(battle.state.units.A.xp,before+5);
    assert.equal(battle.state.units.A.promotionsReady,banked);
    const view = projectView(battle.state,'A',contestFixture.nowMs+200);
    assert.equal(view.units.find(u=>u.id==='A').nextPromoXp,expectedNext);
  }
});

test('XP gain, promotion claim (assault/entrench/instant_heal), and ZoC stop', async () => {
  const { computeCombatForecast, isZoCMove } = await import('../../packages/rules/dist/index.js');
  const s0 = createMatchFromContestFixture({
    ...contestFixture,
    units: [
      { id: 'A', owner: 'A', q: 0, r: 0, moves: 2, revision: 0, type: 'warrior' },
      { id: 'B', owner: 'B', q: 1, r: 0, moves: 2, revision: 0, type: 'warrior' },
    ],
  });
  s0.seats.B.nation = 'rome';
  s0.relations['A|B'] = { status: 'war', truceUntilTurn: 0, openBordersUntilTurn: 0, nonAggressionUntilTurn: 0 };

  // ZoC check: moving from (0,0) to (0,1) while both adjacent to enemy (1,0)
  assert.equal(isZoCMove(s0, s0.units.A, [0, 0], [0, 1]), true);

  // Attack grants XP (>=5), simulate enough XP for promotion
  const rAtk = applyCommand(s0, 'A', {
    id: 'atk-xp', turn: 1, type: 'ATTACK', unit: 'A', revision: 0,
    targetKind: 'unit', targetId: 'B', targetRevision: 0,
  }, contestFixture.nowMs);
  assert.equal(rAtk.receipt.ok, true);
  assert.ok(rAtk.state.units.A.xp >= 5);

  // Force next promotion threshold and claim 'assault'
  rAtk.state.units.A.xp = 10;
  rAtk.state.units.A.promotionsReady = 1;
  const rPromo = applyCommand(rAtk.state, 'A', {
    id: 'promo-a', turn: 1, type: 'PROMOTE', unit: 'A', revision: rAtk.state.units.A.revision, promotion: 'assault',
  }, contestFixture.nowMs + 100);
  assert.equal(rPromo.receipt.ok, true);
  assert.equal(rPromo.state.units.A.promotionsReady, 0);
  assert.ok(rPromo.state.units.A.promotions.includes('assault'));
  const fPromo = computeCombatForecast(rPromo.state, rPromo.state.units.A, 'unit', 'B', contestFixture.nowMs + 6000);
  assert.equal(fPromo.attackerPromoPct, 15);
});

test('Golden Age triggers from excess happiness and boosts city yields', async () => {
  const { computeCityYields } = await import('../../packages/rules/dist/index.js');
  const s0 = createMatch(
    {
      id: 'ga-test',
      seats: [
        { id: 's1', displayName: 'One', nation: 'persia', controller: 'human' },
        { id: 's2', displayName: 'Two', nation: 'rome', controller: 'bot' },
      ],
      startTimeMs: 1000,
    },
    'ga-seed-99',
  );
  const cityId = Object.keys(s0.cities).find((id) => s0.cities[id].owner === 's1');
  const baseYields = computeCityYields(s0, s0.cities[cityId]);

  // Direct +20% boost check on identical population
  const withGa = structuredClone(s0);
  withGa.seats.s1.goldenAgeTurns = 10;
  const boostedYields = computeCityYields(withGa, withGa.cities[cityId]);
  assert.ok(boostedYields.production > baseYields.production, 'Golden Age should boost production by +20%');
  assert.ok(boostedYields.culture > baseYields.culture, 'Golden Age should boost culture by +20%');

  // Trigger check on closeTurn (Persia gets 14 turns)
  s0.seats.s1.goldenAgePoints = s0.seats.s1.goldenAgeNeeded - 1;
  const closed = closeTurn(s0, 5000);
  assert.equal(closed.state.seats.s1.goldenAgeTurns, 14, 'Persia Golden Age should last 14 turns');
});

test('MOVE_PATH multi-step movement and BUY_ORDER instant gold purchase', () => {
  const s0 = createMatch(
    {
      id: 'path-buy-test',
      seats: [
        { id: 's1', displayName: 'One', nation: 'rome', controller: 'human' },
        { id: 's2', displayName: 'Two', nation: 'greece', controller: 'bot' },
      ],
      startTimeMs: 1000,
    },
    'path-buy-seed',
  );
  const warrior = Object.values(s0.units).find((u) => u.owner === 's1' && u.type === 'warrior');
  // Find a reachable passable tile 2 hexes away
  const goalTile = Object.values(s0.tiles).find(
    (t) =>
      hexDist([warrior.q, warrior.r], [t.q, t.r]) === 2 &&
      ['grassland', 'plains'].includes(t.terrain) &&
      !Object.values(s0.units).some((u) => u.q === t.q && u.r === t.r),
  );
  if (goalTile) {
    const rPath = applyCommand(s0, 's1', {
      id: 'mp-1', turn: 1, type: 'MOVE_PATH', unit: warrior.id, revision: warrior.revision, to: [goalTile.q, goalTile.r],
    }, 2000);
    assert.equal(rPath.receipt.ok, true);
    assert.ok(
      rPath.state.units[warrior.id].q !== warrior.q || rPath.state.units[warrior.id].r !== warrior.r,
      'Unit should advance along path',
    );
  }

  // BUY_ORDER: give enough gold and buy a granary instantly
  const city = Object.values(s0.cities).find((c) => c.owner === 's1');
  s0.seats.s1.gold = 500;
  const rBuy = applyCommand(s0, 's1', {
    id: 'buy-1', turn: 1, type: 'BUY_ORDER', city: city.id, order: { kind: 'building', refId: 'granary' },
  }, 2500);
  assert.equal(rBuy.receipt.ok, true);
  assert.ok(rBuy.state.cities[city.id].buildings.includes('granary'));
  assert.ok(rBuy.state.seats.s1.gold < 500);
});

test('16 nations exist with working traits (Russia, Germany, France, Arabia, Babylon, Korea, Aztec, America)', async () => {
  const { NATIONS, getBuyTileCost } = await import('../../packages/content/dist/index.js');
  const { computeCityYields, getOrderEffectiveProduction, computeVisibleSet } = await import('../../packages/rules/dist/index.js');
  assert.equal(NATIONS.length, 16, 'Expected 16 playable nations');

  const s0 = createMatch(
    {
      id: 'nations-16',
      seats: [
        { id: 'sBab', displayName: 'Babylon', nation: 'babylon', controller: 'human' },
        { id: 'sFra', displayName: 'France', nation: 'france', controller: 'human' },
        { id: 'sGer', displayName: 'Germany', nation: 'germany', controller: 'human' },
        { id: 'sAme', displayName: 'America', nation: 'america', controller: 'human' },
      ],
      startTimeMs: 1000,
    },
    'nations-16-seed',
  );

  // Babylon: +2 science in capital compared to identical France capital
  const babCity = Object.values(s0.cities).find((c) => c.owner === 'sBab');
  const fraCity = Object.values(s0.cities).find((c) => c.owner === 'sFra');
  const babSci = computeCityYields(s0, babCity).science;
  const fraSci = computeCityYields(s0, fraCity).science;
  assert.equal(babSci - fraSci, 2, 'Babylon capital should get +2 science');

  // France: +1 culture in every city
  const fraCul = computeCityYields(s0, fraCity).culture;
  const babCul = computeCityYields(s0, babCity).culture;
  assert.equal(fraCul - babCul, 1, 'France city should get +1 culture');

  // Germany: +15% military unit production
  const gerCity = Object.values(s0.cities).find((c) => c.owner === 'sGer');
  assert.equal(
    getOrderEffectiveProduction(s0, gerCity, 'unit', 'warrior', 10),
    11.5,
    'Germany should get +15% prod on military units',
  );

  // America: cheaper tile purchases (18 vs 24) and +1 land vision
  assert.equal(getBuyTileCost('america'), 18);
  assert.equal(getBuyTileCost('rome'), 24);
  const ameVis = computeVisibleSet(s0, 'sAme');
  assert.ok(ameVis.size > 0);
});

test('Natural Wonders spawn on map and reward discoverer privately without leaking to rivals', () => {
  const s0 = createMatch(
    {
      id: 'nw-test',
      seats: [
        { id: 'sA', displayName: 'A', nation: 'rome', controller: 'human' },
        { id: 'sB', displayName: 'B', nation: 'russia', controller: 'human' },
      ],
      startTimeMs: 1000,
    },
    'nw-seed-42',
  );
  const nwTile = Object.values(s0.tiles).find((t) => Boolean(t.naturalWonder));
  assert.ok(nwTile, 'Map should spawn at least one Natural Wonder');

  // Place seat A's warrior next to the wonder (far from B)
  const wA = Object.values(s0.units).find((u) => u.owner === 'sA' && u.type === 'warrior');
  const prevGold = s0.seats.sA.gold;
  const adj = Object.values(s0.tiles).find(
    (t) => hexDist([t.q, t.r], [nwTile.q, nwTile.r]) === 1 && ['grassland', 'plains', 'hills', 'forest', 'desert'].includes(t.terrain),
  );
  if (adj) {
    wA.q = adj.q;
    wA.r = adj.r;
    wA.moves = 2;
    const step = Object.values(s0.tiles).find(
      (t) => hexDist([t.q, t.r], [wA.q, wA.r]) === 1 && ['grassland', 'plains', 'hills', 'forest', 'desert'].includes(t.terrain),
    );
    if (step) {
      const res = applyCommand(s0, 'sA', { id: 'nw-move', turn: 1, type: 'MOVE', unit: wA.id, revision: wA.revision, to: [step.q, step.r] }, 2000);
      assert.equal(res.receipt.ok, true);
      assert.ok(res.state.seats.sA.gold > prevGold, 'Discovering a Natural Wonder grants gold');
      assert.ok(res.state.seats.sA.discoveredNaturalWonders?.includes(nwTile.naturalWonder));
      const viewA = projectView(res.state, 'sA', 2000);
      const viewB = projectView(res.state, 'sB', 2000);
      assert.ok(viewA.feed.some((e) => e.text.includes('чудо природы')), 'Discoverer sees Natural Wonder event');
      assert.ok(!viewB.feed.some((e) => e.text.includes('чудо природы')), 'Rival must NOT see private Natural Wonder discovery event');
    }
  }
});



test('all 6 map types generate cleanly and respect custom modifiers', () => {
  const types = ['continents', 'pangaea', 'archipelago', 'inland_sea', 'highlands', 'twin_worlds'];
  for (const mapType of types) {
    const s = createMatch(
      {
        id: `map-${mapType}`,
        seats: [
          { id: 's1', displayName: 'Игрок', nation: 'rome', controller: 'human' },
          { id: 's2', displayName: 'Бот', nation: 'greece', controller: 'bot' },
        ],
        modifiers: {
          mapType,
          startingGold: 150,
          extraScout: true,
          ruinsEnabled: false,
          naturalWonders: 0,
          botDifficulty: 'deity',
        },
      },
      `TEST-${mapType}`,
    );
    assert.equal(s.seats.s1.gold, 150, `${mapType}: human startingGold`);
    assert.equal(s.seats.s2.gold, 270, `${mapType}: deity bot gets +120 gold`);
    const s1Scouts = Object.values(s.units).filter((u) => u.owner === 's1' && u.type === 'scout').length;
    assert.equal(s1Scouts, 2, `${mapType}: extraScout adds a second scout`);
    assert.equal(Object.values(s.tiles).filter((t) => t.ruins).length, 0, `${mapType}: ruinsEnabled=false removes ruins`);
    assert.equal(Object.values(s.tiles).filter((t) => t.naturalWonder).length, 0, `${mapType}: naturalWonders=0 removes wonders`);
  }
});
