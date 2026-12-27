import test from 'node:test';
import assert from 'node:assert/strict';
import WebSocket from 'ws';
import { buildServer } from '../../apps/server/dist/index.js';

import { RoomManager } from '../../apps/server/dist/rooms/roomManager.js';
import { projectView } from '../../packages/rules/dist/index.js';

test('v2–v6 games keep space and fair costs on restart',async()=>{
  const {app,db,rooms}=await buildServer({host:'127.0.0.1',port:0,dbPath:':memory:'});
  let restored;
  try {
    const cases=[];
    for(const [version,turns,space,fair] of [
      [2,160,900,195],[3,160,3225,377],[4,160,3225,483],[5,160,3000,483],[6,160,3000,541],
      [5,200,3750,604],[6,200,3000,604],
    ]){
      const {roomId,seatId}=rooms.createRoom({quickStart:true,botCount:1,maxTurns:turns,seed:'long-space'});
      const room=rooms.rooms.get(roomId);
      const state=room.state;
      if(version<6) state.rulesVersion=version;
      const city=Object.values(state.cities).find(c=>c.owner===seatId);
      state.seats[seatId].techs.push('comms');
      Object.assign(state.seats[seatId].policies,{art:3,exchange:3});
      rooms.applyCommandInternal(room,seatId,{type:'QUEUE',id:'save-fair',turn:1,city:city.id,action:'add',
        order:{kind:'project',refId:'world_fair'}},Date.now());
      cases.push({roomId,seatId,version,turns,space,fair});
    }
    rooms.close();
    restored=new RoomManager(db);
    for(const {roomId,seatId,version,turns,space,fair} of cases) {
      const state=restored.rooms.get(roomId).state;
      assert.equal(state.rulesVersion,version);
      const view=projectView(state,seatId);
      assert.equal(view.self.techCosts.rocketry,space);
      assert.equal(view.self.techCosts.computing,space);
      assert.equal(view.self.techCosts.comms,version===2?900:turns===160?3225:4313);
      assert.equal(view.cities[0].queue[0].cost,fair);
    }
  } finally {
    restored?.close();
    await app.close();
  }
});

test('v3 rooms survive a manager restart with their original fair production cost',async()=>{
  const {app,db,rooms}=await buildServer({host:'127.0.0.1',port:0,dbPath:':memory:'});
  let restored;
  try {
    const {roomId,seatId}=rooms.createRoom({quickStart:true,botCount:1,seed:'legacy-fair'});
    const room=rooms.rooms.get(roomId);
    const state=room.state;
    assert.equal(state.rulesVersion,6);
    state.rulesVersion=3;
    const city=Object.values(state.cities).find(c=>c.owner===seatId);
    state.seats[seatId].techs.push('comms');
    Object.assign(state.seats[seatId].policies,{art:3,exchange:3});
    rooms.applyCommandInternal(room,seatId,{type:'QUEUE',id:'legacy',turn:1,city:city.id,action:'add',
      order:{kind:'project',refId:'world_fair'}},Date.now());
    rooms.close();
    restored=new RoomManager(db);
    const saved=restored.rooms.get(roomId).state;
    assert.equal(saved.rulesVersion,3);
    assert.equal(saved.phase,'paused');
    assert.equal(projectView(saved,seatId).cities[0].queue[0].cost,283);
  } finally {
    restored?.close();
    await app.close();
  }
});

function waitForMsg(ws, predicate, timeoutMs = 4000) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      ws.off('message', handler);
      reject(new Error('Timed out waiting for WS message'));
    }, timeoutMs);
    const handler = (raw) => {
      const msg = JSON.parse(raw.toString('utf8'));
      if (predicate(msg)) {
        clearTimeout(timer);
        ws.off('message', handler);
        resolve(msg);
      }
    };
    ws.on('message', handler);
  });
}

function connectWs(port, token) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws?token=${encodeURIComponent(token)}`);
    ws.once('open', () => resolve(ws));
    ws.once('error', reject);
  });
}

test('healthz, room create, join, start, move, ready advances exactly one turn', async () => {
  const { app } = await buildServer({ port: 0, host: '127.0.0.1', dbPath: ':memory:' });
  await app.listen({ port: 0, host: '127.0.0.1' });
  const addr = app.server.address();
  const port = typeof addr === 'object' && addr ? addr.port : 0;

  try {
    const health = await fetch(`http://127.0.0.1:${port}/healthz`);
    assert.equal(health.status, 200);
    const hJson = await health.json();
    assert.equal(hJson.ok, true);

    // Create room with 0 bots (2 humans will join)
    const cRes = await fetch(`http://127.0.0.1:${port}/api/rooms`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ displayName: 'Host', nation: 'rome', botCount: 0 }),
    });
    assert.equal(cRes.status, 201);
    const created = await cRes.json();

    const jRes = await fetch(`http://127.0.0.1:${port}/api/rooms/${created.roomId}/join`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ displayName: 'Guest', nation: 'greece', inviteCode: created.inviteCode }),
    });
    assert.equal(jRes.status, 200);
    const joined = await jRes.json();

    const ws1 = await connectWs(port, created.resumeToken);
    const ws2 = await connectWs(port, joined.resumeToken);

    // Start match
    const snap1P = waitForMsg(ws1, (m) => m.kind === 'SNAPSHOT');
    const snap2P = waitForMsg(ws2, (m) => m.kind === 'SNAPSHOT');
    ws1.send(JSON.stringify({ kind: 'LOBBY_START' }));
    const [snap1, snap2] = await Promise.all([snap1P, snap2P]);
    assert.equal(snap1.view.turn, 1);
    assert.equal(snap2.view.turn, 1);

    // Verify fog privacy over WS: seat 1 does not receive seat 2 mobile units
    assert.equal(snap1.view.units.filter((u) => u.owner === joined.seatId).length, 0);
    assert.equal(snap2.view.units.filter((u) => u.owner === created.seatId).length, 0);

    // Both ready up -> exactly one new turn (turn 2)
    const p1 = waitForMsg(ws1, (m) => m.kind === 'PATCH' && m.view.turn === 2);
    const p2 = waitForMsg(ws2, (m) => m.kind === 'PATCH' && m.view.turn === 2);
    ws1.send(JSON.stringify({ kind: 'COMMAND', command: { id: 'r1', turn: 1, type: 'READY', value: true } }));
    ws2.send(JSON.stringify({ kind: 'COMMAND', command: { id: 'r2', turn: 1, type: 'READY', value: true } }));
    const [patch1, patch2] = await Promise.all([p1, p2]);
    assert.equal(patch1.view.turn, 2);
    assert.equal(patch2.view.turn, 2);

    ws1.close();
    ws2.close();
  } finally {
    await app.close();
  }
});

test('100x concurrent command race through real WebSockets yields exactly one winner per pair', async () => {
  const { app, rooms } = await buildServer({ port: 0, host: '127.0.0.1', dbPath: ':memory:' });
  await app.listen({ port: 0, host: '127.0.0.1' });
  const addr = app.server.address();
  const port = typeof addr === 'object' && addr ? addr.port : 0;

  try {
    // Prepare 100 contested matches using contest fixture geometry
    const { createMatchFromContestFixture } = await import('../../packages/rules/dist/index.js');
    for (let i = 0; i < 100; i++) {
      const created = rooms.createRoom({ displayName: 'A', nation: 'rome', botCount: 0 });
      const joined = rooms.joinRoom(created.roomId, { displayName: 'B', nation: 'greece' });
      assert.equal(joined.ok, true);

      // Access internal room state safely for deterministic fixture race setup
      const room = rooms.rooms.get(created.roomId);
      room.state = createMatchFromContestFixture({
        turn: 1,
        nowMs: Date.now(),
        deadlineMs: Date.now() + 60_000,
        terrain: 'plains',
        tiles: [[0, 0], [1, 0], [2, 0]],
        units: [
          { id: 'uA', owner: created.seatId, q: 0, r: 0, moves: 2, revision: 0, type: 'warrior' },
          { id: 'uB', owner: joined.seatId, q: 2, r: 0, moves: 2, revision: 0, type: 'warrior' },
        ],
      });
      room.phase = 'active';

      const wsA = await connectWs(port, created.resumeToken);
      const wsB = await connectWs(port, joined.resumeToken);

      const recAP = waitForMsg(wsA, (m) => m.kind === 'RECEIPT' && m.receipt.id === `raceA-${i}`);
      const recBP = waitForMsg(wsB, (m) => m.kind === 'RECEIPT' && m.receipt.id === `raceB-${i}`);

      const msgA = JSON.stringify({
        kind: 'COMMAND',
        command: { id: `raceA-${i}`, turn: 1, type: 'MOVE', unit: 'uA', revision: 0, to: [1, 0] },
      });
      const msgB = JSON.stringify({
        kind: 'COMMAND',
        command: { id: `raceB-${i}`, turn: 1, type: 'MOVE', unit: 'uB', revision: 0, to: [1, 0] },
      });

      if (i % 2 === 0) {
        wsA.send(msgA);
        wsB.send(msgB);
      } else {
        wsB.send(msgB);
        wsA.send(msgA);
      }

      const [rA, rB] = await Promise.all([recAP, recBP]);
      const okCount = Number(rA.receipt.ok) + Number(rB.receipt.ok);
      assert.equal(okCount, 1, `Pair ${i} must have exactly 1 winner`);
      const loser = rA.receipt.ok ? rB.receipt : rA.receipt;
      assert.equal(loser.error, 'OCCUPIED');

      wsA.close();
      wsB.close();
    }
  } finally {
    await app.close();
  }
});
