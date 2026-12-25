import test from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';
import { buildServer } from '../../apps/server/dist/index.js';
import { relationKey } from '../../packages/rules/dist/index.js';
import { join } from 'node:path';

test('Chrome: inspect safely, pin across a patch, attack by button and right click', async () => {
  const { app, rooms } = await buildServer({ host:'127.0.0.1', port:0, dbPath:':memory:' });
  let browser;
  try {
    const url = await app.listen({ host:'127.0.0.1', port:0 });
    browser = await chromium.launch({ channel:process.env.CHANNEL || 'chrome',headless:true });
    const errors=[];
    for (const [width,height,button] of [[1366,768,'left'],[1920,1080,'right']]) {
      const page=await browser.newPage({ viewport:{width,height}, locale:'ru-RU' });
      page.setDefaultTimeout(5000);
      page.on('pageerror',error=>errors.push(error.message));
      await page.goto(url);
      await page.getByRole('button',{name:'160',exact:true}).click();
      const response=page.waitForResponse(r=>r.url().endsWith('/api/rooms') && r.request().method()==='POST');
      await page.getByRole('button',{name:'Начать с ботами'}).click();
      const { roomId,seatId }=await (await response).json();
      const room=rooms.rooms.get(roomId);
      const state=room.state;
      assert.equal(state.maxTurns,160);
      const own=Object.values(state.units).find(u=>u.owner===seatId && u.type==='warrior');
      const rival=Object.values(state.units).find(u=>u.owner!==seatId && u.type==='warrior');
      // Arrange the encounter inside this test's isolated in-memory server.
      for (const s of Object.values(state.seats)) s.controller='human';
      state.units={[own.id]:own,[rival.id]:rival};
      Object.assign(rival,{q:own.q+1,r:own.r});
      state.relations[relationKey(own.owner,rival.owner)]={status:'war',truceUntilTurn:0,openBordersUntilTurn:0,nonAggressionUntilTurn:0};
      await page.locator('.hud-layer').waitFor();
      rooms.broadcastPatch(room);
      await page.mouse.click(width/2,height/2);
      await page.locator('.command-guide').waitFor();
      const x=width/2+Math.sqrt(3)*38*Math.min(1.85,Math.max(1.3,height/495));
      const y=height/2;
      if (button==='left') {
        await page.keyboard.press('q');
        await page.mouse.click(x,y);
        const attack=page.getByRole('button',{name:'Атаковать',exact:true});
        await attack.waitFor();
        assert.equal(room.state.units[rival.id].hp,100);
        await page.mouse.move(200, height-80);
        room.state.seats[seatId].gold+=1;
        rooms.broadcastPatch(room);
        assert.ok(await attack.isEnabled());
        if (process.env.FRAMES) {
          await page.waitForTimeout(1800); // Let fixture relocation effects finish before the optional screenshot.
          await page.screenshot({path:join(process.env.FRAMES,'battle.png')});
        }
        room.state.units[rival.id].revision++;
        rooms.broadcastPatch(room);
        await page.locator('.battle-panel[data-stale=true]').waitFor();
        await page.mouse.click(x,y,{button:'right'});
        assert.equal(room.state.units[rival.id].hp,100);
        await page.getByRole('button',{name:'Обновить прогноз'}).click();
        await attack.click();
      } else {
        await page.mouse.click(x,y,{button:'right'});
      }
      await page.locator('.battle-panel[data-pinned=true]').waitFor({state:'hidden'});
      await page.waitForFunction(()=>!document.querySelector('.command-guide'));
      assert.ok(room.state.units[rival.id].hp<100);
      assert.equal(room.state.units[own.id].moves,0);
      assert.equal(room.state.units[own.id].lastAttackTurn,1);
      await page.close();
    }
    assert.deepEqual(errors,[]);
  } finally { await browser?.close(); await app.close(); }
});
