// Deterministic match lab. Each bot receives the same public view as a player.
// Run after build. One JSON line per match, suitable for combining independent batches.
import { createMatch, applyCommand, closeTurn, projectView, computeSeatTotals } from '../../packages/rules/dist/index.js';
import { getBotPersona, planBotAction } from '../../packages/bots/dist/index.js';
import { MAP_TYPES, NATIONS } from '../../packages/content/dist/index.js';
import { pathToFileURL } from 'node:url';

export function simulate({seed, maxTurns, count = 2, swap = false, pair = false, modifiers = {}, offset = 0}) {
  const seats = Array.from({length:count}, (_,i) => ({
    id:'s'+(i+1), displayName:'Bot '+(i+1), nation:NATIONS[(i+offset)%NATIONS.length].id, controller:'bot',
  }));
  let now = 10000;
  let state = createMatch({ id:'benchmark', seats, startTimeMs:now, maxTurns, firstHalfSec:45, secondHalfSec:90, modifiers },seed);
  const players = seats.map(({id,nation},i) => ({
    id,nation,persona:pair ? ['researcher','diplomat'][(i + Number(swap))%2] : getBotPersona(seed,id),
    discoveries:{}, projectOrders:{}, firstSiege:null, firstWar:null,
    embarkations:0, landings:0, cityAttacks:0, captures:0, capitalsTaken:[], era:[1], samples:[], course:null, project:null, university:null, secondCity:null,
  }));
  const rejected = {}, actions = {};
  let counter=0, deadlines=0, last=0, t0=performance.now();
  const checkpoints = new Set([10,20,30,40, ...[.25,.5,.75,.9].map(p=>Math.round(p*maxTurns))]);
  const sample = () => {
    for(const p of players) {
      const s=state.seats[p.id];
      const cities=Object.values(state.cities).filter(c=>c.owner===p.id);
      if (s.course) p.course=s.course;
      for (const id of s.techs) p.discoveries[id] ??= state.turn;
      if (!p.firstSiege && Object.values(state.units).some(u=>u.owner===p.id && (u.type==='catapult'||u.type==='artillery'))) p.firstSiege=state.turn;
      if (cities.length>=2) p.secondCity??=state.turn;
      if (s.era>=p.era.length) p.era.push(state.turn);
      if (cities.some(c=>c.buildings.includes('university'))) p.university??=state.turn;
      if (s.spaceportCityId||s.worldFairCityId) p.project??=state.turn;
      if (!checkpoints.has(state.turn)&&!state.result) continue;
      const totals=computeSeatTotals(state,p.id);
      p.samples.push({turn:state.turn,cities:cities.length,pop:cities.reduce((sum,c)=>sum+c.population,0),
        army:Object.values(state.units).filter(u=>u.owner===p.id && u.type!=='settler').length,
        techs:s.techs.length,policies:s.policiesBoughtCount,science:totals.sciencePerTurn,culture:totals.culturePerTurn,
        happiness:totals.happiness.total,modules:s.modulesDone.length,gold:Math.floor(s.gold)});
    }
  };
  while (state.phase==='active') {
    if (last!==state.turn) { last=state.turn;sample(); }
    if(now>=state.deadlineMs){deadlines++;state=closeTurn(state,now).state;continue;}
    for (const p of players) {
      if (!state.seats[p.id].alive || state.seats[p.id].ready) continue;
      const view=projectView(state,p.id,now);
      const cmd=planBotAction(view,p.persona,++counter);
      if (!cmd) continue;
      const r=applyCommand(state,p.id,cmd,now);
      if (r.receipt.ok && cmd.type==='WAR') p.firstWar ??= last;
      if (r.receipt.ok && cmd.type==='QUEUE' && cmd.order?.kind==='project') p.projectOrders[cmd.order.refId] ??= last;
      if (cmd.type==='MOVE' && r.receipt.ok) {
        const wasEmbarked=state.units[cmd.unit]?.embarked;
        const embarked=r.state.units[cmd.unit]?.embarked;
        if (embarked && !wasEmbarked) p.embarkations++;
        if (wasEmbarked && !embarked) p.landings++;
      }
      state=r.state;
      if (cmd.type==='ATTACK' && cmd.targetKind==='city' && r.receipt.ok) {
        p.cityAttacks++;
        if (r.receipt.combat?.captured) {
          p.captures++;
          const original = state.cities[cmd.targetId].originalCapitalOf;
          if (original) p.capitalsTaken.push({turn:last,original});
        }
      }
      actions[cmd.type]=(actions[cmd.type]??0)+1;
      if(!r.receipt.ok) {
        const k=cmd.type+' '+r.receipt.error+' '+(r.receipt.message??'');
        rejected[k]=(rejected[k]??0)+1;
      }
      if(state.turn!==last||state.phase!=='active')break;
    }
    now+=800;
  }
  sample();
  if (!state.result) throw new Error('Unfinished match');
  return {seed,mapType:state.modifiers.mapType,subSeed:state.subSeed,maxTurns,count,swap,turn:state.turn,reason:state.result.reason,winners:state.result.winners,
    players,actions,rejected,deadlines,elapsedMs:Math.round(performance.now()-t0)};
}

if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href){
  const [limits='120,160,200',seeds='ATLAS1',n='2',mode='natural',offset='0',presets='continents']=process.argv.slice(2);
  // Rotate map types by seed, never by game length or seat swap.
  const maps=presets.split(',');
  for (const id of maps) {
    if (!MAP_TYPES.some(m=>m.id===id)) throw new Error('Unknown map type: '+id);
  }
  for(const [index,seed] of seeds.split(',').entries()) for (const maxTurns of limits.split(',').map(Number)) {
    const modifiers={mapType:maps[index % maps.length]};
    for (const swap of (mode==='pair'?[false,true]:[false])) {
      console.log(JSON.stringify(simulate({seed,maxTurns,modifiers,count:Number(n),pair:mode==='pair',swap,offset:Number(offset)})));
    }
  }
}
