import test from 'node:test';
import assert from 'node:assert/strict';
import { createMatch, projectView, applyCommand, closeTurn, getTechEffectiveCost, computeCityYields, assignWorkersForCity } from '../../packages/rules/dist/index.js';
import { planBotAction } from '../../packages/bots/dist/index.js';
import * as content from '../../packages/content/dist/index.js';

function match(maxTurns = 120, modifiers = {}) {
  return createMatch({id:'tempo', maxTurns, modifiers, startTimeMs:10_000,
    seats: ['rome','egypt'].map((nation,i)=>({id:'s'+i,nation,displayName:nation,controller:'bot'}))},'ATLAS1');
}
const issue = (s,cmd) => applyCommand(s,'s0',{id:'c'+s.seats.s0.localSeq,turn:s.turn,...cmd},11000);
const own = s => projectView(s,'s0',11000);
const capital = s => Object.values(s.cities).find(c=>c.owner==='s0');

test('conqueror prepares siege equipment and can declare war on a visible undefended capital',()=>{
  const view=own(match());
  Object.assign(view.self,{course:'expansion',techs:['writing','craft','trade','citizenship_tech','mechanics'],
    currentTech:'education',era:2,gold:0});
  view.turn=55;
  const army=view.units.filter(u=>u.owner==='s0');
  while(army.length<4) army.push({...army[0],id:'ally'+army.length});
  view.units=army;
  view.cities[0].population=1;
  const order=planBotAction(view,'conqueror',1);
  assert.equal(order.order?.refId,'catapult');
  view.cities[0].queue=[{kind:'unit',refId:'catapult'}];
  const rival=view.seats.find(s=>s.id==='s1');
  Object.assign(rival,{met:true,relation:'peace',truceTurns:0,nonAggressionTurns:0});
  const tile=view.tiles.find(t=>t.state==='visible' && !t.city && !t.ownerSeat && t.terrain && content.TERRAINS[t.terrain].settleable);
  tile.city={owner:'s1',id:'capital',originalCapitalOf:'s1'};
  const war=planBotAction(view,'conqueror',2);
  assert.equal(war.type,'WAR');
  assert.equal(war.targetSeat,'s1');
  rival.nonAggressionTurns=1;
  assert.notEqual(planBotAction(view,'conqueror',3).type,'WAR');
});

test('a conqueror holds a winning majority and artillery closes to spotting distance in fog',()=>{
  const v=own(match());
  v.turn=82;
  Object.assign(v.self,{course:'expansion',techs:['writing','craft','trade','citizenship_tech','mechanics','education','ballistics'],
    currentTech:'steam',era:3,gold:0});
  const rival=v.seats.find(s=>s.id==='s1');
  Object.assign(rival,{met:true,relation:'peace'});
  v.seats.push({...rival,id:'s2'},{...rival,id:'s3'});
  const city=v.cities[0];
  v.cities=['s0','s2','s3'].map((id,i)=>({...city,id,originalCapitalOf:id,q:-8-i,r:0,queue:[{kind:'building',refId:'library'}]}));
  const gun={...v.units[0],type:'artillery',siege:true,range:3,moves:2,maxMoves:2,q:0,r:0};
  v.units=[gun,{...gun,id:'reserve',moves:0,q:-1},{...gun,id:'reserve2',moves:0,q:-2}];
  v.tiles=[0,1,2,3].map(q=>({q,r:0,terrain:'plains',state:q===3?'explored':'visible'}));
  v.tiles[3].city={id:'target',owner:'s1',originalCapitalOf:'s1'};
  assert.notEqual(planBotAction(v,'conqueror',1).type,'WAR');
  v.cities.pop();
  rival.relation='war';
  const advance=planBotAction(v,'conqueror',2);
  assert.equal(advance.type,'MOVE');
  assert.deepEqual(advance.to,[1,0]);
  v.tiles[3].state='visible';
  const foot={...gun,type:'infantry',siege:false,range:1,id:'foot',q:2};
  v.units.unshift(foot);
  const hit={attackerKind:'unit',targetKind:'city',targetId:'target',canAttack:true,attackerHpAfter:80,
    defenderHpAfter:40,attackerDamage:30,defenderDamage:20,attackerId:foot.id};
  v.combatForecasts=[hit,{...hit,attackerId:gun.id,siegeBonus:true,ranged:true,defenderDamage:0}];
  assert.equal(planBotAction(v,'conqueror',3).unit,gun.id);
  hit.defenderHpAfter=0;
  assert.equal(planBotAction(v,'conqueror',4).unit,foot.id);
});

test('world fair uses the new production budget only in fresh matches, other projects stay unchanged',()=>{
  for (const turns of [120,160,200]) {
    const state=match(turns);
    const seat=state.seats.s0;
    seat.techs.push('comms');
    Object.assign(seat.policies,{art:3,exchange:3});
    const cmd={type:'QUEUE',city:capital(state).id,action:'add',order:{kind:'project',refId:'world_fair'}};
    const current=issue(state,cmd);
    assert.ok(current.receipt.ok);
    assert.equal(own(current.state).cities[0].queue[0].cost,Math.round(250*1.45*turns/120));
    const prev=structuredClone(state);
    prev.rulesVersion=3;
    const legacy=issue(prev,cmd);
    assert.ok(legacy.receipt.ok);
    assert.equal(own(legacy.state).cities[0].queue[0].cost,Math.round(195*1.45*turns/120));
    assert.equal(content.orderPrice(state,'project',135),content.orderPrice(prev,'project',135));
  }
});

test('120 is still standard, 160 fits between it and 200 across the economy',()=>{
  assert.equal(content.MAX_TURNS,120);
  assert.deepEqual(content.TURN_PRESETS,[60,90,120,160,200]);
  const states=[120,160,200].map(t=>match(t));
  for(const metric of [
    s=>getTechEffectiveCost(s,'s0','education'),s=>own(s).self.nextPolicyCost,
    s=>own(s).cities[0].foodNeeded,s=>own(s).cities[0].autoBuilding.cost,
    s=>own(s).cities[0].cultureNeeded,
  ]){
    const [a,b,c]=states.map(metric);
    assert.ok(a<b && b<c,metric+' '+[a,b,c]);
  }
});

test('research view reports the real cost including catch-up, with full carry',()=>{
  for(const n of [120,160,200]){
    const s=match(n);
    const base=getTechEffectiveCost(s,'s0','writing');
    s.techsAtTurnStart.s1=['writing'];
    const cost=getTechEffectiveCost(s,'s0','writing');
    assert.equal(cost,Math.ceil(base*.75));
    s.seats.s0.techProgress.writing=cost-1;
    const v=own(s);
    assert.equal(v.self.techCosts.writing,cost);
    const r=closeTurn(s,12000).state;
    assert.ok(r.seats.s0.techs.includes('writing'));
    assert.equal(r.seats.s0.scienceStored,v.self.sciencePerTurn-1);
  }
});

test('paused version 2 economies keep legacy costs on long maps',()=>{
  const s=match(200);
  s.rulesVersion=2;
  assert.equal(getTechEffectiveCost(s,'s0','writing'),36);
  assert.equal(own(s).cities[0].foodNeeded,23);
  assert.equal(own(s).cities[0].autoBuilding.cost,30);
  assert.equal(own(s).self.nextPolicyCost,30);
});

test('buying a queued building pays the displayed price, no double build or free purchase',()=>{
  for(const limit of [120,160,200]){
    let s=match(limit);
    const c=capital(s);
    const order={kind:'building',refId:'granary'};
    s=issue(s,{type:'QUEUE',action:'add',city:c.id,order}).state;
    const cost=own(s).cities[0].queue[0].cost*content.GOLD_BUY_MULTIPLIER;
    s.seats.s0.gold=cost-1;
    assert.equal(issue(s,{type:'BUY_ORDER',city:c.id,order}).receipt.error,'NO_FUNDS');
    s.seats.s0.gold=cost;
    const r=issue(s,{type:'BUY_ORDER',city:c.id,order});
    assert.equal(r.receipt.ok,true);
    assert.equal(r.state.seats.s0.gold,0);
    assert.deepEqual(r.state.cities[c.id].buildings,['granary']);
    assert.deepEqual(r.state.cities[c.id].queue,[]);
  }
});

test('one victory project per empire, no duplicates in the same queue, respect disabled routes',()=>{
  const s=match();
  const cmd={type:'QUEUE',city:capital(s).id,action:'add',order:{kind:'project',refId:'spaceport'}};
  s.seats.s0.techs=['rocketry'];
  const r=issue(s,cmd);
  assert.equal(r.receipt.ok,true);
  assert.equal(issue(r.state,cmd).receipt.error,'ALREADY_BUILT');
  s.modifiers.victoryScience=false;
  assert.equal(issue(s,cmd).receipt.error,'REQUIREMENT_NOT_MET');
});

test('buying from a queue removes exactly that unit, a stale index never spends gold',()=>{
  const s=match(), c=capital(s), order={kind:'unit',refId:'scout'};
  c.queue=[{kind:'unit',refId:'warrior'},order];
  s.seats.s0.gold=1000;
  const request={type:'BUY_ORDER',city:c.id,order,queueIndex:1};
  const moved=issue(s,{...request,queueIndex:0});
  assert.equal(moved.receipt.error,'STALE');
  assert.equal(moved.state.seats.s0.gold,1000);
  const bought=issue(s,request);
  assert.equal(bought.receipt.ok,true);
  assert.deepEqual(capital(bought.state).queue,[c.queue[0]]);
  assert.equal(Object.keys(bought.state.units).length,Object.keys(s.units).length+1);
});

test('production profile prevents avoidable starvation while respecting manually locked fields',()=>{
  const s=match(), c=capital(s);
  c.profile='production';
  const [first,...rest]=c.ownedTiles.slice(1);
  for (const xy of rest) s.tiles[xy.join(',')].terrain='hills';
  s.tiles[first.join(',')].terrain='grassland';
  c.lockedTiles=[rest[0]];
  assignWorkersForCity(s,c);
  assert.ok(computeCityYields(s,c).netFood>=0);
  assert.ok(c.workedTiles.some(xy=>xy.join()===rest[0].join()));
});

test('bot does not retry an improvement occupied by a rival, a river step it cannot afford, or a duplicate module',()=>{
  const v=own(match());
  v.self.course='tradition';
  v.self.currentTech='writing';
  v.self.gold=100;
  const c=v.cities[0];
  const t=v.tiles.find(t=>t.ownerSeat==='s0'&&!t.city&&t.terrain!=='mountain');
  c.ownedTiles=[[t.q,t.r]];
  v.units=[{...v.units[0],owner:'s1',id:'foe',q:t.q,r:t.r}];
  c.queue=[{kind:'unit',refId:'warrior'}];
  assert.notEqual(planBotAction(v,'researcher',1)?.type,'IMPROVE');
  const w={...v.units[0],owner:'s0',q:0,r:0,moves:1,maxMoves:2};
  v.units=[w];
  v.tiles=[{q:0,r:0,terrain:'plains',state:'visible',rivers:[0]},{q:1,r:0,terrain:'plains',state:'visible'}];
  v.self.gold=0;
  assert.notEqual(planBotAction(v,'researcher',2)?.type,'MOVE');
  v.self.techs=content.TECHS.map(t=>t.id);
  v.self.currentTech=null;
  v.self.spaceportCityId=c.id;
  v.units=Array.from({length:6},(_,i)=>({...w,id:'w'+i,moves:0}));
  c.queue=[{kind:'project',refId:'module_engine'}];
  v.cities.push({...c,id:'other',queue:[]});
  const cmd=planBotAction(v,'researcher',3);
  assert.equal(cmd?.order?.refId,'module_habitat');
});

test('original receipts survive conflicts, many turn boundaries and JSON persistence',()=>{
  let s=match();
  const cmd={type:'COURSE',course:'tradition',turn:1,id:'original'};
  const r=applyCommand(s,'s0',cmd,11000);
  s=applyCommand(r.state,'s0',{...cmd,course:'expansion'},11001).state;
  for(let i=0;i<6;i++) s=closeTurn(s,12000+1000*i).state;
  const reloaded=JSON.parse(JSON.stringify(s));
  assert.deepEqual(applyCommand(reloaded,'s0',cmd,20000).receipt,r.receipt);
});

test('auto construction yields immediately to manual orders and keeps invested production',()=>{
  let s=closeTurn(match(),12000).state;
  const c=capital(s), auto=own(s).cities[0].autoBuilding;
  assert.ok(auto);
  assert.deepEqual(c.queue,[]);
  const stock=c.productionByOrder['building:'+auto.refId];
  assert.ok(stock>0);
  s=issue(s,{type:'QUEUE',action:'add',city:c.id,order:{kind:'unit',refId:'scout'}}).state;
  assert.equal(own(s).cities[0].queue[0].refId,'scout');
  s=issue(s,{type:'PROFILE',city:c.id,profile:'science'}).state;
  assert.equal(own(s).cities[0].queue[0].refId,'scout');
  assert.equal(capital(s).productionByOrder['building:'+auto.refId],stock);
});

test('personal queue and map ETA account for carry, saved work and earlier orders',()=>{
  const s=match(160), c=capital(s);
  c.queue=[{kind:'building',refId:'granary'},{kind:'unit',refId:'warrior'}];
  c.productionByOrder={'bonus:start':12,'building:granary':27};
  const v=own(s), city=v.cities[0];
  assert.equal(city.queue[0].invested,39);
  assert.equal(city.queue[0].turnsLeft,1);
  assert.equal(v.tiles.find(t=>t.city?.id===city.id).city.buildingTurnsLeft,1);
  assert.ok(city.queue[1].turnsLeft>city.queue[0].turnsLeft);
  const next=closeTurn(s,12000).state;
  assert.ok(capital(next).buildings.includes('granary'));
  assert.equal(own(next).cities[0].queue[0].turnsLeft,city.queue[1].turnsLeft-1);
});
