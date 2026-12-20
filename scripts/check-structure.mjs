import {existsSync, readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
const dirs = ["tests/unit", "tests/integration", "tests/e2e", "tests/fixtures", "tests/simulation", "infra/railway", "infra/radmin", "apps/client/src/map", "apps/client/src/ui", "apps/client/src/network", "apps/client/src/state", "apps/client/public/assets/terrain", "apps/client/public/assets/units", "apps/client/public/assets/icons", "apps/server/src/http", "apps/server/src/ws", "apps/server/src/rooms", "apps/server/src/session", "apps/server/src/persistence", "apps/server/migrations", "packages/rules/src/map", "packages/rules/src/turn", "packages/rules/src/economy", "packages/rules/src/combat", "packages/rules/src/progression", "packages/rules/src/diplomacy", "packages/rules/src/victory", "packages/rules/src/visibility", "packages/protocol/src/commands", "packages/protocol/src/events", "packages/protocol/src/views", "packages/bots/src/planning", "packages/bots/src/scoring", "packages/content/src", "packages/content/v1"];
const modules = JSON.parse(readFileSync('package.json')).workspaces;
assert.equal(modules.length,6);
for(const path of modules){
 const manifest = JSON.parse(readFileSync(path+'/package.json'));
 assert.equal(manifest.name,'@veka/'+path.split('/')[1]);
}
for(const path of [...dirs,'AGENTS.md','TASKS.md','PROMPT.md','docs/gameplay.md','docs/contracts.md','docs/acceptance.md','docs/client.md','docs/network.md','docs/HUD.md','docs/references/HUD-compact.png','packages/content/v1/balance.json','tests/fixtures/contest.json']) assert.ok(existsSync(path),path);
console.log(modules.length+' workspaces, '+dirs.length+' directories, documents and references OK');
