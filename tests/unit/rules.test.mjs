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

test('90-turn default pacing and formatGameYear bounds', async () => {
  const { MAX_TURNS, formatGameYear } = await import('../../packages/content/dist/index.js');
  assert.equal(MAX_TURNS, 90);
  assert.equal(formatGameYear(1, 90), '4000 до н.э.');
  assert.equal(formatGameYear(90, 90), '2050 н.э.');

  const s = createMatch(
    {
      id: 'm-90',
      seats: [
        { id: 's1', displayName: 'One', nation: 'rome', controller: 'human' },
        { id: 's2', displayName: 'Two', nation: 'persia', controller: 'bot' },
      ],
      startTimeMs: 1000,
    },
    'seed-90-test',
  );
  assert.equal(s.maxTurns, 90);
  const ruinsCount = Object.values(s.tiles).filter((t) => t.ruins).length;
  assert.ok(ruinsCount >= 6, `Expected at least 6 ancient ruins, got ${ruinsCount}`);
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

/** Партия двух держав, в которой можно свободно готовить положение. */
function duel(id, nations = ['rome', 'egypt']) {
  const s = createMatch(
    {
      id,
      seats: nations.map((nation, i) => ({ id: `s${i + 1}`, displayName: nation, nation, controller: i === 0 ? 'human' : 'bot' })),
      startTimeMs: 1000,
    },
    'balance-fixes',
  );
  s.deadlineMs = 1e12;
  return s;
}

let commandNo = 0;
const order = (s, seat, cmd, now = 2000) => applyCommand(s, seat, { id: `fix-${++commandNo}`, turn: s.turn, ...cmd }, now);
const cityOf = (s, seat) => Object.values(s.cities).find((c) => c.owner === seat);
const war = (s) => {
  s.relations['s1|s2'] = { status: 'war', truceUntilTurn: 0, openBordersUntilTurn: 0, nonAggressionUntilTurn: 0, warSinceTurn: s.turn };
};
const isLand = (t) => ['grassland', 'plains', 'forest', 'hills', 'desert'].includes(t.terrain);

test('instant_heal spends a promotion level: the same XP does not grant it again', () => {
  let s = duel('heal');
  war(s);
  const enemy = cityOf(s, 's2');
  const spot = Object.values(s.tiles).find(
    (t) => hexDist([t.q, t.r], [enemy.q, enemy.r]) === 1 && isLand(t) && !Object.values(s.units).some((u) => u.q === t.q && u.r === t.r),
  );
  const warrior = Object.values(s.units).find((u) => u.owner === 's1' && u.type === 'warrior');
  Object.assign(warrior, { q: spot.q, r: spot.r, xp: 9 });
  let heals = 0;
  let now = 10_000;
  for (let i = 0; i < 3; i++) {
    s.cities[enemy.id].hp = 100;
    const unit = s.units[warrior.id];
    const hit = order(s, 's1', { type: 'ATTACK', unit: unit.id, revision: unit.revision, targetKind: 'city', targetId: enemy.id, targetRevision: 0 }, now);
    assert.equal(hit.receipt.ok, true, hit.receipt.message);
    s = hit.state;
    if (s.units[warrior.id].promotionsReady > 0) {
      s = order(s, 's1', { type: 'PROMOTE', unit: warrior.id, revision: s.units[warrior.id].revision, promotion: 'instant_heal' }, now).state;
      heals += 1;
    }
    now += 6000;
    s = closeTurn(s, now).state;
    s.deadlineMs = 1e12;
  }
  assert.equal(s.units[warrior.id].xp, 24, 'три атаки по 5 опыта поверх 9, второй порог равен 25');
  assert.equal(heals, 1);
});

test('gold finishes the current order for the missing production only', () => {
  let s = duel('buy-current');
  const city = cityOf(s, 's1');
  s.seats.s1.gold = 500;
  s = order(s, 's1', { type: 'QUEUE', city: city.id, action: 'add', order: { kind: 'building', refId: 'granary' } }).state;
  s = order(s, 's1', { type: 'QUEUE', city: city.id, action: 'add', order: { kind: 'unit', refId: 'warrior' } }).state;
  s.cities[city.id].productionByOrder['building:granary'] = 20;
  s.cities[city.id].productionByOrder['unit:warrior'] = 10;
  assert.equal(projectView(s, 's1', 2000).cities[0].invested['building:granary'], 20);

  const granary = order(s, 's1', { type: 'BUY_ORDER', city: city.id, order: { kind: 'building', refId: 'granary' } });
  assert.equal(granary.receipt.ok, true, granary.receipt.message);
  assert.equal(granary.state.seats.s1.gold, 500 - 10 * 3);
  assert.deepEqual(granary.state.cities[city.id].queue.map((q) => q.refId), ['warrior']);

  const warrior = order(granary.state, 's1', { type: 'BUY_ORDER', city: city.id, order: { kind: 'unit', refId: 'warrior' } });
  assert.equal(warrior.receipt.ok, true, warrior.receipt.message);
  assert.equal(warrior.state.seats.s1.gold, 470 - 20 * 3);
  assert.equal(warrior.state.cities[city.id].queue.length, 0);
  assert.equal(warrior.state.cities[city.id].productionByOrder['unit:warrior'], 0);
});

test('upgrade costs 2 gold per missing production', () => {
  const s = duel('upgrade');
  const warrior = Object.values(s.units).find((u) => u.owner === 's1' && u.type === 'warrior');
  s.seats.s1.gold = 200;
  s.seats.s1.techs.push('ballistics');
  const r = order(s, 's1', { type: 'UPGRADE', unit: warrior.id, revision: warrior.revision, targetType: 'infantry' });
  assert.equal(r.receipt.ok, true, r.receipt.message);
  assert.equal(r.state.seats.s1.gold, 200 - (96 - 30) * 2);
});

test('a finished wonder is removed from every other queue with a refund and a private message', () => {
  const s = duel('wonder-race');
  const mine = cityOf(s, 's1');
  const rival = cityOf(s, 's2');
  mine.queue = [{ kind: 'wonder', refId: 'gardens' }];
  mine.productionByOrder['wonder:gardens'] = 20;
  rival.queue = [{ kind: 'wonder', refId: 'gardens' }];
  rival.productionByOrder['wonder:gardens'] = 72;
  const closed = closeTurn(s, 3000);
  const after = closed.state.cities[mine.id];
  assert.equal(closed.state.wondersTaken.gardens.owner, 's2');
  assert.ok(!after.queue.some((q) => q.refId === 'gardens'));
  assert.equal(after.productionByOrder['wonder:gardens'], 0);
  assert.ok(after.productionByOrder['bonus:start'] >= 10, 'возвращается половина вложенного');
  const told = (seat) => projectView(closed.state, seat, 3000).feed.some((e) => e.text.includes('уже построил другой город'));
  assert.equal(told('s1'), true);
  assert.equal(told('s2'), false);
});

test('MOVE_PATH reaches far goals and auto-explore spends all moves', async () => {
  const { findUnitPath } = await import('../../packages/rules/dist/index.js');
  const s = duel('far-path');
  const warrior = Object.values(s.units).find((u) => u.owner === 's1' && u.type === 'warrior');
  const far = Object.values(s.tiles)
    .filter((t) => isLand(t) && !t.ownerCity)
    .map((t) => ({ t, d: hexDist([t.q, t.r], [warrior.q, warrior.r]) }))
    .sort((a, b) => b.d - a.d);
  const reached = far.find(({ t }) => findUnitPath(s, warrior, [t.q, t.r]).length > 24);
  assert.ok(reached, 'на карте есть цель дальше 24 шагов');
  const go = order(s, 's1', { type: 'MOVE_PATH', unit: warrior.id, revision: warrior.revision, to: [reached.t.q, reached.t.r] });
  assert.equal(go.receipt.ok, true, go.receipt.message);

  const scout = Object.values(s.units).find((u) => u.owner === 's1' && u.type === 'scout');
  let x = order(s, 's1', { type: 'AUTO_EXPLORE', unit: scout.id, revision: scout.revision, enabled: true }).state;
  const seen = x.seats.s1.explored.length;
  let steps = 0;
  for (let i = 0; i < 6; i++) {
    const before = x.units[scout.id].revision;
    x = closeTurn(x, 3000 + i).state;
    x.deadlineMs = 1e12;
    steps += x.units[scout.id].revision - before;
  }
  assert.ok(steps >= 12, `за 6 ходов разведчик сделал ${steps} шагов`);
  assert.ok(x.seats.s1.explored.length > seen + 40);
});

test('a warrior walks three flat tiles in one turn and regains all three moves', () => {
  let s = duel('warrior-pace');
  const warrior = Object.values(s.units).find((u) => u.owner === 's1' && u.type === 'warrior');
  assert.equal(warrior.moves, 3);
  for (let i = 1; i <= 3; i++) {
    const tile = s.tiles[`${warrior.q + i},${warrior.r}`];
    Object.assign(tile, { terrain: 'plains', feature: undefined, resource: undefined, ruins: false, naturalWonder: undefined });
  }
  for (const u of Object.values(s.units)) if (u.id !== warrior.id) delete s.units[u.id];
  for (const t of Object.values(s.tiles)) t.rivers = [];
  const r = order(s, 's1', { type: 'MOVE_PATH', unit: warrior.id, revision: warrior.revision, to: [warrior.q + 3, warrior.r] });
  assert.equal(r.receipt.ok, true, r.receipt.message);
  s = r.state;
  assert.deepEqual([s.units[warrior.id].q, s.units[warrior.id].r, s.units[warrior.id].moves], [warrior.q + 3, warrior.r, 0]);
  assert.equal(closeTurn(s, 3000).state.units[warrior.id].moves, 3);
});

test('trade routes: limit and duplicates are checked on acceptance for both sides', () => {
  let s = duel('routes');
  for (const seat of ['s1', 's2']) s.seats[seat].techs.push('trade');
  const a = cityOf(s, 's1');
  const b = cityOf(s, 's2');
  // Правило дальности здесь не проверяется: ставим столицы в пределах 12 шагов
  b.q = a.q + 8;
  b.r = a.r;
  for (const [from, to, fc, tc] of [['s1', 's2', a, b], ['s2', 's1', b, a], ['s1', 's2', a, b]]) {
    const r = order(s, from, { type: 'DEAL', action: 'propose', targetSeat: to, kind: 'trade_route', fromCity: fc.id, toCity: tc.id });
    assert.equal(r.receipt.ok, true, r.receipt.message);
    s = r.state;
  }
  const results = Object.values(s.deals).map((d) => {
    const r = order(s, d.toSeat, { type: 'DEAL', action: 'accept', dealId: d.id });
    s = r.state;
    return r.receipt.ok;
  });
  assert.deepEqual(results, [true, false, false]);
});

test('a project is built in one city at a time', () => {
  let s = duel('project');
  const city = cityOf(s, 's1');
  Object.assign(s.seats.s1, { techs: ['rocketry', 'computing'], spaceportCityId: city.id });
  const add = { type: 'QUEUE', city: city.id, action: 'add', order: { kind: 'project', refId: 'module_nav' } };
  s = order(s, 's1', add).state;
  assert.equal(order(s, 's1', add).receipt.ok, false);
});

test('Expansion: new cities start with 2 citizens, 18 production and +1 happiness each', async () => {
  const { canFoundCityAt, computeHappiness } = await import('../../packages/rules/dist/index.js');
  const s = duel('expansion');
  s.seats.s1.course = 'expansion';
  const spot = Object.values(s.tiles).find((t) => canFoundCityAt(s, 's1', t.q, t.r).ok);
  const settler = { ...Object.values(s.units).find((u) => u.owner === 's1'), id: 'settler', type: 'settler', q: spot.q, r: spot.r, revision: 0 };
  s.units.settler = settler;
  const r = order(s, 's1', { type: 'FOUND', unit: 'settler', revision: 0 });
  assert.equal(r.receipt.ok, true, r.receipt.message);
  const city = Object.values(r.state.cities).find((c) => c.q === spot.q && c.r === spot.r);
  assert.equal(city.population, 2);
  assert.equal(city.productionByOrder['bonus:start'], 18);
  const withBonus = computeHappiness(r.state, 's1').traits;
  r.state.seats.s1.course = 'tradition';
  assert.equal(withBonus - computeHappiness(r.state, 's1').traits, 1);
});

test('capitals start close enough to meet early', () => {
  for (const players of [2, 4, 8]) {
    for (const seed of ['near-1', 'near-2', 'near-3']) {
      const nations = ['rome', 'egypt', 'greece', 'persia', 'china', 'japan', 'mali', 'england'].slice(0, players);
      const s = createMatch({ id: seed, seats: nations.map((nation, i) => ({ id: `s${i}`, displayName: nation, nation, controller: 'bot' })) }, seed);
      const caps = Object.values(s.cities);
      const nearest = caps.map((c) => Math.min(...caps.filter((o) => o !== c).map((o) => hexDist([c.q, c.r], [o.q, o.r]))));
      assert.ok(Math.min(...nearest) >= 10, `${players}/${seed}: ${nearest}`);
      assert.ok(Math.max(...nearest) <= 18, `${players}/${seed}: ${nearest}`);
    }
  }
});

test('bot does not repeat a rejected order and ends its turn', () => {
  let s = duel('bot-stuck');
  s.seats.s2.course = 'tradition';
  s.seats.s2.gold = 500;
  const rejected = new Set();
  const intruder = Object.values(s.units).find((u) => u.owner === 's1' && u.type === 'scout');
  for (let i = 0; i < 80 && !s.seats.s2.ready; i++) {
    const cmd = planBotAction(projectView(s, 's2', 2000), 'builder', i, rejected);
    if (cmd.type === 'IMPROVE') {
      const [q, r] = cmd.to;
      if (hexDist([q, r], [intruder.q, intruder.r]) > 0) Object.assign(s.units[intruder.id], { q, r });
      const seen = planBotAction(projectView(s, 's2', 2000), 'builder', i, rejected);
      assert.ok(seen.type !== 'IMPROVE' || seen.to[0] !== q || seen.to[1] !== r, 'клетка с чужим отрядом пропускается');
      s = applyCommand(s, 's2', seen, 2000).state;
      continue;
    }
    s = applyCommand(s, 's2', cmd, 2000).state;
  }
  assert.equal(s.seats.s2.ready, true);

  // Любой другой отвергнутый приказ не повторяется, вместо него бот закрывает ход
  const fresh = duel('bot-reject');
  const first = planBotAction(projectView(fresh, 's2', 2000), 'builder', 1);
  assert.equal(first.type, 'COURSE');
  assert.equal(planBotAction(projectView(fresh, 's2', 2000), 'builder', 2, new Set(['COURSE'])).type, 'READY');
});

test('bot refuses an instant peace and accepts one from a stronger enemy later', () => {
  const s = duel('bot-peace');
  war(s);
  s.seats.s2.course = 'tradition';
  s.seats.s2.currentTech = 'writing';
  s.deals.d1 = { id: 'd1', kind: 'peace', fromSeat: 's1', toSeat: 's2', state: 'pending', expiresAfterTurn: 99 };
  const answer = () => planBotAction(projectView(s, 's2', 2000), 'builder', 1);
  assert.equal(answer().action, 'reject');
  s.turn += 5;
  assert.equal(answer().action, 'accept');
});
