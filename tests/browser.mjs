import assert from 'node:assert/strict';
import http from 'node:http';
import {setTimeout as delay} from 'node:timers/promises';
import {readFile} from 'node:fs/promises';
import {extname} from 'node:path';
import {fileURLToPath} from 'node:url';
import {encode,decode} from '@msgpack/msgpack';

import {chromium} from 'playwright';
import game from '../server.js';
import {randomFor,scriptedInput} from './rounds.mjs';

process.chdir(fileURLToPath(new URL('../',import.meta.url)));
const mime = {'.js':'text/javascript','.css':'text/css','.html':'text/html','.webp':'image/webp','.mp3':'audio/mpeg'};
const parent = `<!DOCTYPE html><meta name="viewport" content="width=device-width, initial-scale=1"><style>body{margin:0}iframe{width:100vw;height:100vh;border:0;display:block}</style><script>
let frame;
function emit(event,data) {
  if(event==='room.message') data={packet:new Uint8Array(data).buffer};
  frame.contentWindow.postMessage({__palcade:1,event,data},'*');
}
addEventListener('message',async e=>{
  if(e.source!==frame.contentWindow || !e.data.__palcade || !e.data.method)return;
  const {method,id,params}=e.data;
  if(params?.packet)params.packet=Array.from(new Uint8Array(params.packet));
  const result=await rpc(method,params);
  if(id!==undefined)frame.contentWindow.postMessage({__palcade:1,id,result},'*');
});
</script><iframe sandbox="allow-scripts allow-pointer-lock allow-modals allow-forms allow-downloads" src="/index.html"></iframe><script>frame=document.querySelector('iframe')</script>`;
const server=http.createServer(async(req,res)=>{
  try{
    const path=new URL(req.url,'http://localhost').pathname;
    res.setHeader('Access-Control-Allow-Origin','*');
    if(path==='/harness'){res.setHeader('Content-Type','text/html');res.end(parent);return;}
    res.setHeader('Content-Type',mime[extname(path)] ?? 'application/octet-stream');
    res.end(await readFile('.'+path));
  }catch{res.writeHead(404);res.end();}
});
await new Promise(r=>server.listen(0,'127.0.0.1',r));
const base='http://127.0.0.1:'+server.address().port;
const sdkUrl = 'https://cdn.palcade.ai/sdk/v2.5/palcade.js';
const sdkResponse = await fetch(sdkUrl);
assert.ok(sdkResponse.ok, 'Cannot load the Palcade SDK');
const sdk = await sdkResponse.text();
const browser = await chromium.launch({executablePath:process.env.CHROMIUM_PATH,args:['--no-sandbox']});
const actors=[{id:'host',name:'Aoi',kind:'human',color:'#4f8cff'},{id:'guest',name:'Mizuki',kind:'human',color:'#8667bb'}];
const errors=[];
let roster=[], pages=[], ctx, state, pub, ends, roomStart, events;
const saves = new Map();
function strict(value) {
  JSON.stringify(value, (k, v) => {
    assert.notEqual(v, undefined, k);
    if (typeof v === 'number') assert.ok(Number.isFinite(v), k);
    return v;
  });
}
function configure(usedRoom) {
  roster=[]; pages=[]; ends=0; events=[];
  roomStart=usedRoom?{hostId:'host',players:[...actors,{id:'missing',name:'Absent'}]}:null;
  ctx={now:Date.now(),roomStart,random:randomFor(23),broadcast(data){if (!['shot','hit','bossPop','stageClear'].includes(data.kind)) events.push({data});},send(id,data){events.push({id,data});},setPublic(s){strict(s); pub=s;},end(){ends++;}};
  state=game.init(ctx);
  pub=null;
}
async function push() {
  const pending = events.splice(0);
  for (const p of pages.filter(p=>p.joined)) {
    const packets = pending.filter(e=>!e.id || e.id===p.player.id).map(e=>Array.from(encode({t:'msg',data:e.data})));
    if(packets.length) await p.page.evaluate(packets=>packets.forEach(packet=>emit('room.message',packet)),packets);
  }
  await Promise.all(pages.filter(p=>p.joined).map(p=>p.page.evaluate(([s,now])=>{emit('room.frame',{at:now});emit('room.state',s);},[pub,ctx.now])));
}
async function pilot(locale,player,mobile = false) {
  const page=await browser.newPage(mobile
    ? {viewport:{width:390,height:750},isMobile:true,hasTouch:true}
    : {viewport:{width:1360,height:840}});
  const p={page,player,joined:false,methods:[],points:[],inputs:[]};
  pages.push(p);
  page.on('pageerror',e=>errors.push(String(e)));
  page.on('console',m=>{if(m.type()==='error') errors.push(m.text());});
  await page.route(sdkUrl,route=>route.fulfill({body:sdk,contentType:'text/javascript'}));
  await page.route(/fonts\.(googleapis|gstatic)\.com/,route=>route.fulfill({status:200,body:''}));
  await page.exposeFunction('rpc',async (method,params)=>{
    p.methods.push(method);
    if(method==='hello') {
      assert.equal(params.startScreen,true);
      return {locale, player, roomStart, world:{id:'test',revisionId:'test',maxPlayers:2}, preview:true};
    }
    if(method==='locale.get')return locale;
    if(method==='room.join') {
      p.joined=true;
      if (!roster.some(seat=>seat.id===player.id)) roster.push(player);
      game.join(state,player,ctx);
      for(const other of pages.filter(o=>o!==p && o.joined))await other.page.evaluate(person=>emit('room.join',person),player);
      return {id:'pond',me:player,players:roster,state:pub};
    }
    if(method==='room.leave') {
      p.joined=false;
      roster=roster.filter(seat=>seat.id!==player.id);
      game.leave(state,player,ctx);
      for(const other of pages.filter(o=>o.joined))await other.page.evaluate(person=>emit('room.leave',person),player);
      await push();
    }
    if(method==='room.send') {
      const {data}=decode(Uint8Array.from(params.packet));
      if(data.type==='input')p.inputs.push(data);
      game.message(state,player,data,ctx);
      if(data.type==='begin') await push();
    }
    if(method==='save.set') saves.set(player.id,params.json);
    if(method==='save.get')return saves.get(player.id) ?? null;
    if(method==='scores.submit') p.points.push(params.value);
    if(method==='scores.top')return p.points.length?[{name:player.name,best:Math.max(...p.points)}]:[];
    if(method==='replay') {
      // The outer Palcade Room opens a new World instance.
      for(const other of pages) other.joined=false;
      roster=[]; state=game.init(ctx); pub=null;
      setTimeout(()=>void Promise.all(pages.map(other=>other.page.reload())),80);
    }
    return null;
  });
  await page.goto(base+'/harness');
  p.ui=page.frameLocator('iframe');
  await p.ui.locator('#language').waitFor();
  return p;
}
async function checkTouch(host,locale) {
  const canvas = host.ui.locator('canvas');
  const box = await canvas.boundingBox();
  assert.ok(box.width >= 350 && box.x >= 0 && box.x + box.width <= 390);
  assert.match(await host.ui.locator('#coach').textContent(), locale === 'ja' ? /左をドラッグ/ : /Drag left/);
  const touch = (id,x,y) => ({id,x:Math.round(box.x + x*box.width),y:Math.round(box.y + y*box.height)});
  const cdp = await host.page.context().newCDPSession(host.page);
  const dispatch = (type,...touchPoints) => cdp.send('Input.dispatchTouchEvent',{type,touchPoints});
  const left = touch(1,.2,.6);
  const moved = touch(1,.35,.6);
  const extraLeft = touch(2,.1,.4);
  const right = touch(3,.8,.4);
  await dispatch('touchStart',left);
  await dispatch('touchMove',moved);
  await dispatch('touchStart',moved,extraLeft);
  await delay(150);
  assert.ok(host.inputs.some(input=>input.x > .5 && !input.fire));
  assert.ok(host.inputs.every(input=>!input.fire));
  await dispatch('touchStart',moved,extraLeft,right);
  await delay(150);
  assert.ok(host.inputs.some(input=>input.x > .5 && input.fire));
  await dispatch('touchEnd');
  await delay(150);
  assert.deepEqual(host.inputs.slice(-1).map(({x,y,fire})=>[x,y,fire]),[[0,0,false]]);
  await cdp.detach();
  await host.page.setViewportSize({width:667,height:375});
  const landscape = await canvas.boundingBox();
  assert.ok(landscape.width > box.width && landscape.y >= 0 && landscape.y + landscape.height <= 375);
  await host.page.setViewportSize({width:390,height:750});
}

async function steps(n,assist) {
  for(let i=0;i<n && state.phase!=='result';i++) {
    ctx.now+=50;
    if(assist)for(const player of roster) {
      const command=scriptedInput(state,player);
      if(command)game.message(state,player,command,ctx);
    }
    game.tick(state,.05,ctx);
    if(i%175===0)await push();
  }
  await push();
}
try {
  for (const locale of ['ja','en']) for (const usedRoom of [false,true]) {
    configure(usedRoom);
    const host = await pilot(locale,actors[0],!usedRoom);
    if (!usedRoom) {
      await host.ui.locator('#helpButton').click();
      await host.ui.locator('#help summary').click();
      await host.ui.locator('#consent').check();
      assert.equal(await host.ui.locator('#playtestExport').isVisible(),false);
      await host.ui.locator('#help form button').click();
    }
    const solo = host.ui.locator('#start:enabled');
    const ally = host.ui.locator('#startAlly:enabled');
    await solo.click();
    await host.ui.locator('#arena').waitFor();
    if (!usedRoom) assert.ok(host.methods.indexOf('start') < host.methods.indexOf('room.join'));
    await steps(85,false);
    assert.equal(state.phase,'play');
    assert.equal(state.wave,0);
    assert.equal(state.allyId,null);
    assert.ok(Object.keys(state.enemies).length);
    if (!usedRoom) await checkTouch(host,locale);

    // The browser and SDK reboot while the server and seat survive F5.
    if (!usedRoom) {
      for (let i = 0; i < 30 && !saves.has(host.player.id); i++) {
        await steps(10,false);
        await delay(30);
      }
      assert.equal(JSON.parse(saves.get(host.player.id) ?? 'null')?.schemaVersion,1);
    }
    host.joined = false;
    host.methods.length = 0;
    await host.page.reload();
    if (!usedRoom) {
      await host.ui.locator('#helpButton').click();
      await host.ui.locator('#help summary').click();
      const download = host.page.waitForEvent('download');
      await host.ui.locator('#playtestExport').click();
      assert.match((await download).suggestedFilename(),/^fountain-playtest-.+\.json$/);
      assert.equal(await host.ui.locator('#consent').isChecked(),false);
      await host.ui.locator('#help form button').click();
      saves.delete(host.player.id);
    }
    await host.ui.locator('#playTogether:enabled').click();
    await ally.waitFor();
    assert.equal(await host.ui.locator('#findPlayer').isVisible(),!usedRoom);
    await host.ui.locator('#invite').click();
    assert.ok(host.methods.includes('social.invite'));
    assert.equal(await host.ui.locator('#arena').isVisible(),false);
    assert.ok(!host.methods.includes('start'));
    if (usedRoom) assert.ok(host.methods.includes('room.join'));
    await ally.click();
    await host.ui.locator('#arena').waitFor();
    if (!usedRoom) assert.ok(host.methods.indexOf('start') < host.methods.indexOf('room.join'));
    assert.equal(await host.ui.locator('#gameVersion').textContent(),'ver 1.0.0');
    assert.equal(state.run,2);
    assert.equal(state.phase,'prepare');
    assert.equal(state.stage,0);
    assert.equal(state.wave,0);
    assert.equal(state.score,0);
    assert.equal(Object.keys(state.enemies).length,0);
    assert.ok(state.allyId);
    await steps(250,false);
    assert.ok(state.players[state.allyId].moved && state.players[state.allyId].fired);
    await steps(10000,true);
    assert.equal(state.result,'win');
    assert.equal(ends,1);
    await host.ui.locator('#results').waitFor();
    assert.equal(await host.ui.locator('#resultTitle').textContent(),locale==='ja'?'泉に光が戻った！':'The fountains shine again!');
    assert.equal(await host.ui.locator('#results [data-t="exportLog"]').count(),0);
    await host.ui.locator('#resultRank').click();
    await host.ui.locator('#rankList li').getByText('Aoi').waitFor();
    assert.match(await host.ui.locator('[data-t="rankNote"]').textContent(),locale === 'ja' ? /難易度・編成共通/ : /all difficulties and team sizes/);
    await host.ui.locator('#ranking button').click();
    await host.ui.locator('#replay').click();
    if (usedRoom) {
      await host.ui.locator('#playTogether:enabled').click();
      await ally.click();
    }
    await host.ui.locator('#arena').waitFor();
    await host.ui.locator('#results').waitFor({state:'hidden'});
    assert.ok(state.allyId);
    assert.equal(state.phase,'prepare');
    await host.page.close();
    console.log(locale,usedRoom?'Room start':'mobile direct start + touch','F5 → AI → win → replay');
  }
  for (const locale of ['ja','en']) {
    configure(false);
    const host = await pilot(locale,actors[0]);
    const guest = await pilot(locale,actors[1]);
    const search = async player => {
      await player.ui.locator('#playTogether:enabled').click();
      await player.ui.locator('#findPlayer:enabled').click();
    };
    await search(host);
    await host.ui.locator('#seats').getByText('Aoi').waitFor();
    assert.equal(await host.ui.locator('#startTogether').isDisabled(),true);
    assert.equal(state.phase,'lobby');
    game.message(state,actors[0],{type:'begin',pace:'breeze',requirePartner:true,expectedRun:0},ctx);
    assert.equal(state.phase,'lobby');
    await host.ui.locator('#closeTogether:enabled').click();
    await host.ui.locator('#together').waitFor({state:'hidden'});
    assert.equal(roster.length,0);
    await search(host);
    await host.ui.locator('#seats').getByText('Aoi').waitFor();
    await search(guest);
    await host.ui.locator('#seats').getByText('Aoi · Mizuki').waitFor();
    assert.equal(await guest.ui.locator('#startTogether').isVisible(),false);
    await host.ui.locator('#startTogether:enabled').click();
    for (const player of [host,guest]) {
      await player.ui.locator('#arena').waitFor();
      assert.ok(player.methods.indexOf('start') < player.methods.indexOf('room.join'));
    }
    assert.equal(state.allyId,null);
    assert.deepEqual(Object.keys(state.players).sort(),['guest','host']);
    await steps(10000,true);
    assert.equal(state.result,'win');
    for (const player of [host,guest]) await player.ui.locator('#results').waitFor();
    await host.ui.locator('#replay').click();
    for (const player of [host,guest]) {
      await player.ui.locator('#arena').waitFor();
      await player.ui.locator('#results').waitFor({state:'hidden'});
      await player.page.close();
    }
    assert.equal(state.run,2);
    console.log(locale,'public lobby → cancel → two humans → win → replay');
  }
  assert.deepEqual(errors,[]);
} finally {
  await browser.close();
  server.close();
}
