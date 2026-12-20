import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,existsSync} from 'node:fs';
import {dirname,resolve} from 'node:path';
test('workspace layout',async()=>{await import('../scripts/check-structure.mjs')});
test('local links',()=>{
 for(const path of ['README.md','docs/HUD.md','docs/gameplay.md','docs/network.md']){
  for(const [,link] of readFileSync(path,'utf8').matchAll(/\]\(([^)]+)\)/g)){
   if(!link.startsWith('https://'))assert.ok(existsSync(resolve(dirname(path),link)),link)
  }
 }
});
test('contest fixture preconditions',()=>{
 const f=JSON.parse(readFileSync('tests/fixtures/contest.json'));
 assert.deepEqual(f.commands.map(c=>c.to),[[1,0],[1,0]]);
 assert.deepEqual(f.units.map(u=>u.q),[0,2]);
 assert.ok(f.nowMs<f.deadlineMs);
});
test('balance tables',()=>{
 const data=JSON.parse(readFileSync('packages/content/v1/balance.json'));
 assert.equal(data.nations.length,8);
 assert.equal(data.technologies.length,5);
 assert.equal(data.turnDurationSeconds.reduce((a,b)=>a+b),3600);
 assert.equal(data.turnDurationSeconds.length,data.turns);
 assert.equal(data.policyCosts.reduce((a,b)=>a+b),310);
});
