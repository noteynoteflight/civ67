import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { chromium } from 'playwright-core';
import { buildServer } from '../../apps/server/dist/index.js';

test('Chrome: configure a world, visit the lobby and manage a city and research', async () => {
  const {app} = await buildServer({host:'127.0.0.1',port:0,dbPath:':memory:'});
  const url = await app.listen({host:'127.0.0.1',port:0});
  let browser;
  try {
    browser = await chromium.launch({channel:process.env.CHANNEL || 'chrome',headless:true});
    const errors = [];
    const open = async width => {
      const page = await browser.newPage({viewport:{width,height:width===1920?1080:768},locale:'ru-RU'});
      page.setDefaultTimeout(5500);
      page.on('pageerror',e=>errors.push(e.message));
      await page.goto(url);
      await page.locator('.atlas-nation-grid').waitFor();
      return page;
    };
    const shot = async (page,name) => {
      await page.evaluate(()=>document.fonts.ready);
      const overflow = await page.evaluate(()=>[...document.querySelectorAll('.atlas-page,.modal-body,.city-catalog,.city-sidebar')]
        .some(el=>el.clientWidth && el.scrollWidth > el.clientWidth + 2));
      assert.equal(overflow,false,name+' horizontal overflow');
      if(process.env.FRAMES) await page.screenshot({path:join(process.env.FRAMES,name+'.png')});
    };
    const page = await open(1366);
    const button = name => page.getByRole('button',{name,exact:true});
    await shot(page,'menu');
    await button('Правила').click();
    await page.locator('.atlas-mods-panel select').first().waitFor();
    await shot(page,'rules');
    await page.locator('.atlas-mods-panel select').first().selectOption({index:1});
    await button('Карта').click();
    await button('Архипелаг').click();
    await button('Германия').click();
    await button('Правила').click();
    assert.equal(await page.locator('.atlas-mods-panel select').first().evaluate(el=>el.selectedIndex),1);
    await button('Карта').click();
    await button('Комната для друзей').click();
    await page.locator('.atlas-table').waitFor();
    await shot(page,'lobby');
    assert.match(await page.locator('.atlas-table').innerText(),/Германия/);
    await page.close();

    const game = await open(1366);
    await game.getByRole('button',{name:'Начать с ботами'}).click();
    await game.locator('.hud-layer').waitFor();
    const dialog = game.getByRole('dialog');
    const windowShot = async id => {
      await dialog.waitFor();
      assert.equal(await dialog.getAttribute('data-window'),id);
      assert.ok(await dialog.getByRole('timer').isVisible(), id+' shows timer');
      await shot(game,id);
    };
    await game.locator('.hud-research-pill').click();
    await windowShot('tech');
    assert.equal(await dialog.locator('.tech-node').count(),15);
    assert.equal(await dialog.locator('.tech-node:enabled').count(),2);
    const next = dialog.locator('.tech-node:enabled').first();
    const tech = await next.locator('strong').innerText();
    await next.click();
    await game.locator('.hud-research-pill').filter({hasText:tech}).waitFor();
    await game.keyboard.press('g');
    await game.getByText('Строительство и покупка',{exact:true}).click();
    await windowShot('city');
    await dialog.getByRole('button',{name:'Постройки',exact:true}).click();
    await dialog.locator('.city-build-actions .primary:enabled').first().click();
    await dialog.getByRole('button',{name:'Убрать',exact:true}).first().waitFor();
    await shot(game,'queue');
    await dialog.getByRole('button',{name:'Проекты',exact:true}).click();
    assert.ok(await dialog.locator('.catalog-empty').isVisible());
    await dialog.getByLabel('Только доступные').uncheck();
    assert.ok(await dialog.locator('.requirement').count() > 0);
    assert.equal(await dialog.locator('.city-build-card .primary:enabled').count(),0);
    await shot(game,'requirements');
    await game.keyboard.press('Escape');
    const windows = [
      ['.hud-stat.culture','policy'],
      ['.hud-nav-btn[aria-label="Города и держава"]','empire'],
      ['.hud-nav-btn[aria-label="Войска"]','army'],
      ['.hud-nav-btn[aria-label="Победы и чудеса"]','victory'],
      ['.hud-nav-btn[aria-label="Чат"]','chat'],
      ['.hud-nav-btn[aria-label="Дипломатия"]','diplomacy'],
      ['.hud-nav-btn[aria-label="Справка"]','help'],
      ['.hud-nav-btn[aria-label="Настройки"]','settings'],
    ];
    for(const [selector,id] of windows){
      await game.locator(selector).click();
      await windowShot(id);
      if(id==='help'){
        await game.keyboard.press('Tab');
        await game.keyboard.press('Tab');
        await game.keyboard.press('Enter');
        assert.ok(await game.locator('.help-more[open]').count(), 'keyboard can open the help section');
      }
      await game.keyboard.press('Escape');
      await dialog.waitFor({state:'hidden'});
    }
    assert.deepEqual(errors,[]);
  } finally {
    await browser?.close();
    await app.close();
  }
});
