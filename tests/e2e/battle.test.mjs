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
      if(width===1920) await page.addInitScript(()=>localStorage.setItem('veka.scale','1.25'));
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
      // The initial HUD can render before the WebSocket patch with the relocated rival.
      const targets=page.locator('.ctx-actions button.danger');
      await targets.filter({hasText:'Цели (1)'}).waitFor();
      const x=width/2+Math.sqrt(3)*38*Math.min(1.85,Math.max(1.3,height/495));
      const y=height/2;
      const checkLayout = async () => {
        const rect = selector => page.locator(selector).boundingBox();
        const clock = await rect('.turn-status');
        assert.ok(clock && Math.abs(clock.x + clock.width/2 - width/2) < 2 && clock.y < 40, 'clock at top centre');
        const economy = await rect('.hud-resource-bar');
        assert.ok(economy.x + economy.width < clock.x, 'resources clear of timer');
        const mini = await rect('.minimap-canvas');
        const end = await rect('.br-ready-btn');
        const battle = await rect('.battle-panel');
        assert.ok(mini.x < 60 && mini.y > height*.7 && end.x > width*.7, 'corners');
        assert.ok(battle && Math.abs(battle.x + battle.width/2 - width/2)<2 && battle.y > height*.78, 'battle at bottom centre');
        assert.ok(mini.x + mini.width < battle.x && battle.x + battle.width < end.x, 'no overlap');
        assert.match(await page.locator('.battle-panel').innerText(),/100\s*→\s*80/);
        assert.match(await page.locator('.battle-panel').innerText(),/100\s*→\s*70/);
      };
      if (button==='left') {
        await page.keyboard.press('q');
        await targets.filter({hasText:'Отмена'}).waitFor();
        await page.mouse.click(x,y);
        const attack=page.getByRole('button',{name:'Атаковать',exact:true});
        await attack.waitFor();
        assert.equal(await page.locator('.br-ready-btn kbd').count(), 0, 'Enter is blocked during confirmation');
        await checkLayout();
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
        await page.mouse.move(x,y);
        await page.locator('.battle-panel.preview').waitFor();
        await checkLayout();
        if (process.env.FRAMES) {
          await page.waitForTimeout(1800);
          await page.screenshot({path:join(process.env.FRAMES,'hover.png')});
        }
        await page.mouse.click(x,y,{button:'right'});
      }
      await page.locator('.battle-panel[data-pinned=true]').waitFor({state:'hidden'});
      await page.waitForFunction(()=>!document.querySelector('.command-guide'));
      assert.ok(room.state.units[rival.id].hp<100);
      assert.equal(room.state.units[own.id].moves,0);
      assert.equal(room.state.units[own.id].lastAttackTurn,1);
      if (button === 'left') {
        const hp = room.state.units[rival.id].hp;
        await page.keyboard.press('Escape');
        await page.keyboard.press('g');
        await page.getByRole('button',{name:/Прицел/}).click();
        await page.mouse.click(x,y);
        const fire = page.getByRole('button',{name:'Обстрелять',exact:true});
        await fire.waitFor();
        assert.equal(room.state.units[rival.id].hp,hp);
        await page.keyboard.press('Escape');
        await page.locator('.battle-panel[data-pinned=true]').waitFor({state:'hidden'});
        assert.equal(room.state.units[rival.id].hp,hp);
        await page.mouse.click(x,y);
        await fire.click();
        await page.locator('.battle-panel[data-pinned=true]').waitFor({state:'hidden'});
        assert.ok(room.state.units[rival.id].hp<hp);
      }
      const ready = page.locator('.br-ready-btn');
      const waiting = page.locator('.br-ready-btn.active');
      const interrupted = page.locator('.ready-interrupted');
      await ready.click();
      await waiting.waitFor();
      await waiting.click();
      await waiting.waitFor({state:'hidden'});
      assert.equal(await interrupted.count(),0,'manual cancellation is quiet');
      room.state.relations[relationKey(own.owner,rival.owner)].status='peace';
      rooms.broadcastPatch(room);
      await ready.click();
      await waiting.waitFor();
      rooms.applyCommandInternal(room,rival.owner,{type:'WAR',id:'declare',turn:1,targetSeat:seatId},Date.now());
      assert.equal(room.state.seats[seatId].ready,false);
      await interrupted.waitFor();
      if (process.env.FRAMES) await page.screenshot({path:join(process.env.FRAMES,'reset-'+button+'.png')});
      await page.keyboard.press('Enter');
      await waiting.waitFor();
      await interrupted.waitFor({state:'hidden'});
      await waiting.click();
      await waiting.waitFor({state:'hidden'});
      await page.keyboard.press('Escape');
      Object.assign(room.state.units[own.id],{type:'settler',moves:2});
      rooms.broadcastPatch(room,[{kind:'system',id:'tech-complete',turn:1,text:'Технология изучена: «Письмо».'}]);
      const card = page.locator('.celebration-card');
      await card.waitFor();
      assert.equal(await page.locator('.notif-medallion-row').filter({hasText:'Письмо'}).count(),0);
      const opening = await card.boundingBox();
      assert.ok(opening.x + opening.width < width/2,'opening leaves the map centre clear');
      await page.mouse.click(width/2,height/2);
      await page.locator('.found-blocked').waitFor();
      assert.ok(await page.getByRole('button',{name:/Основать/}).isDisabled());
      await page.keyboard.press('b');
      await page.locator('.hud-toast').filter({hasText:'минимум 4'}).waitFor();
      if (process.env.FRAMES) {
        await page.waitForTimeout(300);
        await page.screenshot({path:join(process.env.FRAMES,'settler-'+button+'.png')});
      }
      // Model the top bar at the end of a long game at each HUD scale.
      room.state.turn = 135;
      Object.assign(room.state.seats[seatId], {nation:'germany',gold:12345,goldenAgePoints:111});
      rooms.broadcastPatch(room);
      await page.setViewportSize({width:1366,height:768});
      await page.locator('.turn-status').filter({hasText:'135'}).waitFor();
      assert.equal(await card.count(),0);
      await page.locator('.hud-stat.gold').filter({hasText:'12345'}).waitFor();
      const resources = await page.locator('.hud-resource-bar').boundingBox();
      const timer = await page.locator('.turn-status').boundingBox();
      assert.ok(resources.x + resources.width < timer.x, 'late game resources clear of timer');
      if (process.env.FRAMES) await page.screenshot({path:join(process.env.FRAMES,'late-'+button+'.png')});
      await page.close();
    }
    assert.deepEqual(errors,[]);
  } finally { await browser?.close(); await app.close(); }
});
