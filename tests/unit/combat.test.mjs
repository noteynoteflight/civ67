import test from 'node:test';
import assert from 'node:assert/strict';
import { createMatch, projectView, applyCommand, closeTurn, computeVisibleSet, tileKey } from '../../packages/rules/dist/index.js';
import { CommandSchema, ClientWsMessageSchema } from '../../packages/protocol/dist/index.js';

function duel() {
  const s = createMatch({id:'duel',maxTurns:120,startTimeMs:10_000,
    seats:['rome','egypt'].map((nation,i)=>({id:'s'+i,nation,displayName:nation,controller:'human'}))},'ATLAS1');
  const [a,b] = Object.values(s.units).filter(u=>u.type==='warrior');
  const [home,enemy] = Object.values(s.cities);
  s.units = {[a.id]:a, [b.id]:b};
  s.relations['s0|s1'] = {status:'war',truceUntilTurn:0,openBordersUntilTurn:0,nonAggressionUntilTurn:0};
  Object.assign(a,{q:6,r:7});
  Object.assign(b,{q:7,r:7});
  for(const tile of Object.values(s.tiles)){
    if(tile.r===7 && tile.q>=5 && tile.q<=10) Object.assign(tile,{terrain:'plains',rivers:[]});
  }
  return {s,a,b,home,enemy};
}
function orders(s,attacker,target,kind='unit',now=11_000){
  const v=projectView(s,'s0',now);
  const forecast=v.combatForecasts.find(f=>f.attackerId===attacker.id && f.targetId===target.id);
  assert.ok(forecast, 'own visible encounter projected');
  assert.equal(forecast.targetKind,kind);
  const cmd=CommandSchema.parse({id:'combat101',turn:s.turn,forecastKey:forecast.forecastKey,
    targetRevision:forecast.targetRevision,...(s.cities[attacker.id]
      ? {type:'CITY_SHOT',city:attacker.id,targetUnit:target.id}
      : {type:'ATTACK',unit:attacker.id,revision:attacker.revision,targetKind:kind,targetId:target.id})});
  assert.ok(cmd.forecastKey);
  return {forecast,cmd};
}
test('wire orders cannot omit a forecast or silently capture a new settler',()=>{
  const {s,a,b}=duel();
  const {cmd}=orders(s,a,b);
  assert.ok(ClientWsMessageSchema.safeParse({kind:'COMMAND',command:cmd}).success);
  const {forecastKey, ...unsigned}=cmd;
  assert.ok(!ClientWsMessageSchema.safeParse({kind:'COMMAND',command:unsigned}).success);
  s.units.settler={...b,type:'settler',id:'settler'};
  assert.equal(applyCommand(s,'s0',cmd,11_100).receipt.error,'STALE');
});
test('blind artillery cannot target a unit or city behind the fog, even by id',()=>{
  const {s,a,b,enemy}=duel();
  a.type='artillery'; b.q=9;
  assert.ok(!computeVisibleSet(s,'s0').has(tileKey(b.q,b.r)));
  for(const target of [b,enemy]){
    if(target===enemy) Object.assign(enemy,{q:b.q,r:b.r});
    const r=applyCommand(s,'s0',{id:'blind001',turn:1,type:'ATTACK',unit:a.id,revision:0,
      targetKind:target===b?'unit':'city',targetId:target.id,targetRevision:0},11_000);
    assert.equal(r.receipt.ok,false);
    assert.equal(r.receipt.error,'NOT_FOUND');
    assert.equal(r.state.units[a.id].moves,2);
    assert.equal(projectView(s,'s0',11_000).combatForecasts.some(f=>f.targetId===target.id),false);
  }
});
test('stale flank invalidates an order before payment, unrelated events do not',()=>{
  const {s,a,b}=duel();
  const {forecast,cmd}=orders(s,a,b);
  assert.equal(forecast.attackerDamage,30);
  assert.equal(forecast.defenderDamage,20);
  s.units.ally={...a,id:'ally',q:8};
  const stale=applyCommand(s,'s0',cmd,12_000);
  assert.equal(stale.receipt.error,'STALE');
  assert.equal(stale.state.units[b.id].hp,100);
  assert.equal(stale.state.units[a.id].moves,2);
  s.units.ally.q=10;
  s.seats.s1.ready=true;
  s.seats.s0.gold+=42;
  const accepted=applyCommand(s,'s0',cmd,12_000);
  assert.ok(accepted.receipt.ok);
  assert.equal(accepted.receipt.combat.attackerHp,forecast.attackerHpAfter);
  assert.equal(accepted.receipt.combat.defenderHp,forecast.defenderHpAfter);
  assert.equal(accepted.state.seats.s1.ready,false);
});
test('city shields garrison, only surviving melee takes it and ends a duel at once',()=>{
  const {s,a,b,enemy}=duel();
  Object.assign(enemy,{q:b.q,r:b.r,hp:9});
  const rejected=applyCommand(s,'s0',{id:'invalid001',type:'ATTACK',turn:1,unit:a.id,revision:0,
    targetKind:'unit',targetId:b.id,targetRevision:0},11_000);
  assert.equal(rejected.receipt.ok,false);
  assert.ok(!projectView(s,'s0').combatForecasts.some(f=>f.targetId===b.id));
  const {forecast,cmd}=orders(s,a,enemy,'city');
  assert.ok(forecast.garrisonBonus);
  assert.equal(forecast.attackerDamage,9);
  const old=b.q;
  b.q++;
  const stale=applyCommand(s,'s0',cmd,11_100);
  assert.equal(stale.receipt.error,'STALE');
  b.q=old;
  const r=applyCommand(s,'s0',cmd,11_100);
  assert.equal(r.receipt.ok,true);
  assert.equal(r.receipt.combat.captured,true);
  assert.equal(r.state.cities[enemy.id].hp,40);
  assert.equal(r.state.units[a.id].q,enemy.q);
  assert.equal(r.state.phase,'ended');
  assert.deepEqual(r.state.result.winners,['s0']);
  assert.equal(s.cities[enemy.id].owner,'s1');
});
test('ranged and lethal counterattacks leave one HP, damage reports real losses',()=>{
  for(const type of ['archer','warrior']){
    const {s,a,b,enemy}=duel();
    a.type=type; a.hp=3;
    Object.assign(enemy,{q:b.q,r:b.r,hp:4});
    const {forecast,cmd}=orders(s,a,enemy,'city');
    assert.equal(forecast.attackerDamage,3);
    assert.equal(forecast.defenderDamage,type==='archer'?0:3);
    const r=applyCommand(s,'s0',cmd,11_100);
    assert.equal(r.state.cities[enemy.id].hp,1);
    assert.equal(r.state.cities[enemy.id].owner,'s1');
    assert.equal(r.state.phase,'active');
  }
});
test('city fire uses the displayed defense, changes ready and resets at exactly 5000 ms',()=>{
  const {s,b,home}=duel();
  Object.assign(home,{q:5,r:7});
  b.fortified=true; b.fortifiedTurns=2;
  s.seats.s1.ready=true;
  const {forecast,cmd}=orders(s,home,b);
  assert.equal(forecast.fortifyBonusPct,40);
  const r=applyCommand(s,'s0',cmd,11_000);
  assert.ok(r.receipt.ok);
  assert.equal(r.receipt.combat.defenderHp,forecast.defenderHpAfter);
  assert.equal(r.state.seats.s1.ready,false);
  const next=closeTurn(r.state,12_000).state;
  const attempt=orders(next,next.cities[home.id],next.units[b.id],'unit',15_999);
  assert.equal(attempt.forecast.cooldownLeftMs,1);
  assert.equal(applyCommand(next,'s0',{...attempt.cmd,id:'tooearly'},15_999).receipt.error,'COOLDOWN');
  assert.ok(applyCommand(next,'s0',{...attempt.cmd,id:'ontime'},16_000).receipt.ok);
});
test('defeating an escort never leaves a hostile civilian stacked under the attacker',()=>{
  const {s,a,b}=duel();
  b.hp=1;
  s.units.settler={...b,type:'settler',id:'settler',hp:100};
  assert.ok(!projectView(s,'s0').combatForecasts.some(f=>f.targetId==='settler'));
  const {cmd}=orders(s,a,b);
  const r=applyCommand(s,'s0',cmd,11_000);
  assert.equal(r.state.units.settler.owner,'s0');
  assert.equal(r.state.units.settler.moves,0);
  assert.equal(r.state.units[a.id].q,b.q);
});
