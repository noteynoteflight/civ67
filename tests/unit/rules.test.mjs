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
