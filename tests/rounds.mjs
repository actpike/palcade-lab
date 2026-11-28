import assert from 'node:assert/strict';
import game from '../server.js';

export function randomFor(seed) {
  return () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296);
}

// JSON.stringify silently drops undefined fields and converts non-finite numbers.
// Palcade rejects those values at the room boundary.
function assertRoomJson(value) {
  JSON.stringify(value, (key, entry) => {
    assert.notEqual(entry, undefined, `Undefined room value at ${key}`);
    if (typeof entry === 'number') assert.ok(Number.isFinite(entry), `Non-finite room value at ${key}`);
    return entry;
  });
}

function session(seed, kinds, roomStart) {
  const players = kinds.map((kind,i)=>({id:'seat'+i,kind,name:kind+i}));
  const packets = [], effects = [];
  let ends = 0, publicState;
  const ctx = {
    now: 2000, roomStart, random: randomFor(seed),
    broadcast(data) { assertRoomJson(data); effects.push(data); },
    send(id, data) { assertRoomJson(data); packets.push({id, data: structuredClone(data)}); },
    setPublic(s) { assertRoomJson(s); publicState = s; },
    end() { ends++; },
  };
  const state = game.init(ctx);
  assertRoomJson(state);
  for (const player of players) {
    game.join(state, player, ctx);
    assertRoomJson(game.view(state, player));
  }
  return {state,ctx,players,packets,effects,get ends(){return ends;},get publicState(){return publicState;}};
}

// Drives human input for end-to-end rule checks. This pilot is deliberately precise.
export function scriptedInput(state, player) {
  const p = state.players[player.id];
  if (!p) return;
  let enemy, best = Infinity;
  for (const candidate of Object.values(state.enemies)) {
    const threat = Math.hypot(candidate.x-480,candidate.y-320);
    if (threat < best) { best = threat; enemy = candidate; }
  }
  const approach = enemy ? Math.atan2(enemy.y-320,enemy.x-480) : -Math.PI/2;
  const side = approach + (p.slot ? .76 : -.76);
  const dx = 480 + 146*Math.cos(side) - p.x, dy = 320 + 146*Math.sin(side) - p.y;
  const scale = Math.max(30,Math.hypot(dx,dy));
  return {type:'input',x:dx/scale,y:dy/scale,
    angle:enemy ? Math.atan2(enemy.y-p.y,enemy.x-p.x) : p.angle,fire:!!enemy};
}

function checkReloadReplacement() {
  const {state,ctx,players,packets} = session(19,['human'],{hostId:'seat0'});
  const [host] = players;
  const begin = {type:'begin',pace:'breeze',withAlly:false,expectedRun:0};
  game.message(state,host,begin,ctx);
  ctx.now += 3600;
  game.tick(state,.05,ctx);
  assert.equal(state.phase,'play');
  assert.ok(Object.keys(state.enemies).length);
  game.join(state,host,ctx);
  game.message(state,host,{...begin,withAlly:true,expectedRun:1},ctx);
  assert.equal(state.run,2);
  assert.equal(state.phase,'prepare');
  assert.equal(state.wave,0);
  assert.ok(state.allyId);
  assert.equal(Object.keys(state.enemies).length,0);

  const pal = {id:'pal',kind:'pal',name:'Pal'};
  game.join(state,pal,ctx);
  game.message(state,host,{...begin,withAlly:true,expectedRun:2},ctx);
  assert.equal(state.run,2);
  assert.equal(state.allyId,null);
  assert.ok(state.players[pal.id]);
  assert.deepEqual(packets.at(-1),{id:host.id,data:{type:'beginRejected'}});
  game.leave(state,pal,ctx);
  game.message(state,host,{...begin,expectedRun:1},ctx);
  assert.equal(state.run,2);
}

function run(session, intervals, mode = 'assist') {
  const {state,ctx,players} = session;
  const host = players.find(p=>p.id===state.host);
  // In the all-bot test the lobby host issues the begin command and leaves before play.
  const director = host ?? {id:'director',name:'Director',kind:'human'};
  if (!host) {
    game.leave(state,players[0],ctx);
    game.join(state,director,ctx);
  }
  if (players[1]) game.message(state,players[1],{type:'begin',pace:'breeze'},ctx);
  assert.ok(['lobby','result'].includes(state.phase));
  const previousEnds = session.ends;
  game.message(state,director,{type:'begin',pace:'breeze',withAlly:mode==='ally'},ctx);
  if (!host) {
    game.leave(state,director,ctx);
    game.join(state,players[0],ctx);
  }
  assert.equal(state.phase,'prepare');
  assert.equal(state.score,0);
  assert.equal(state.hp,state.maxHp);
  const waves = new Set();
  const ally = state.players[state.allyId];
  if (mode === 'ally') assert.ok(ally && ally.slot !== state.players[host.id].slot);
  let removed = false;
  for (let i=0; i<10000 && state.phase!=='result'; i++) {
    const dt = intervals[i % intervals.length];
    ctx.now += dt*1000;
    waves.add(state.stage+':'+state.wave);
    if (mode==='mixed' && i===160) { game.leave(state,players[1],ctx); removed=true; }
    if (removed && i===200) { game.join(state,players[1],ctx); removed=false; }
    for (const player of players) {
      if (!state.players[player.id]) continue;
      const view=game.view(state,player);
      assertRoomJson(view);
      assert.equal(view.you.slot,state.players[player.id].slot);
      assert.equal(Object.hasOwn(view.you,'input'),false);
      assert.ok(JSON.stringify(view).length<16000);
      if (mode==='idle' && (state.stage || state.wave)) continue;
      if (player.kind==='pal' && i%31===0) {
        const enemy=view.enemies[0];
        const action=enemy ? {type:'shoot',x:enemy.x,y:enemy.y} : {type:'guard',x:380,y:365};
        game.message(state,player,action,ctx);
        assert.ok(state.players[player.id].input.until>ctx.now);
        assert.equal(game.bot(state,player,ctx),undefined);
      }
      const input = player.kind === 'human' ? scriptedInput(state,player) : game.bot(state,player,ctx);
      if (input) game.message(state,player,input,ctx);
      if (input) assert.ok(state.players[player.id].input);
    }
    game.tick(state,dt,ctx);
    if (state.stage === 0 && state.wave === 0) {
      assert.equal(state.hp,state.maxHp);
      assert.ok(Object.values(state.players).every(p=>p.stun === 0));
    }
  }
  if (mode === 'ally') assert.ok(ally.moved && ally.fired);
  const botsOnly = players.every(p=>p.kind === 'bot');
  if (botsOnly) assert.ok(['win','loss'].includes(state.result) && waves.size >= 3);
  else assert.equal(state.result,mode==='idle'?'loss':'win');
  assert.equal(session.ends,previousEnds+1);
  assert.equal(session.publicState.phase,'result');
  assert.equal(session.publicState.score,state.score);
  if (state.result === 'win') assert.equal(waves.size,12);
  if (mode==='idle') assert.equal(state.hp,0);
  else if (state.result === 'win') assert.ok(state.score>=1200*3);
  return {result:state.result,score:state.score,waves:waves.size};
}

function botChecks() {
  const {state,ctx,players} = session(63,['human','bot'],null);
  const [host,bot] = players;
  game.message(state,host,{type:'begin',pace:'breeze'},ctx);
  state.phase = 'play';
  state.stage = 1;
  state.enemies = {
    near: {x:480,y:180,kind:0,hitUntil:Infinity,visibleAt:ctx.now},
    far: {x:900,y:450,kind:0,visibleAt:ctx.now},
  };
  const keeper = state.players[bot.id];
  const inputs = [];
  let lastShotAt = -Infinity;
  let shots = 0, onTarget = 0;
  for (let i=0;i<7200;i++) {
    ctx.now += 50;
    const input = game.bot(state,bot,ctx);
    assertRoomJson(input);
    assert.ok(Math.hypot(input.x,input.y) <= .461);
    if (i < 28) assert.equal(input.fire,false);
    if (input.fire) {
      assert.ok(ctx.now - lastShotAt >= 720);
      lastShotAt = ctx.now;
      shots++;
      const target = state.enemies.near;
      const offset = input.angle - Math.atan2(target.y - keeper.y, target.x - keeper.x);
      if (Math.abs(Math.sin(offset)) * Math.hypot(target.x - keeper.x, target.y - keeper.y) <= 18) onTarget++;
    }
    inputs.push(input);
  }
  assert.equal(keeper.botPlan.target,'near');
  assert.ok(shots > 300 && onTarget / shots >= .8 && onTarget / shots <= .9);
  console.log('AI stationary target aim', onTarget, '/', shots);
  assert.ok(inputs.some(p=>p.fire) && inputs.slice(30).some(p=>!p.fire));
  assert.ok(new Set(inputs.slice(30).map(p=>p.angle)).size > 10);
}

function checks() {
  const pal = {id:'pal',kind:'pal'};
  assert.doesNotThrow(()=>game.tick(null,.05,{}));
  assert.equal(game.bot(null,pal),undefined);
  assert.equal(game.view(null,pal),null);
  const practice = session(9,['human'],null);
  const [host] = practice.players;
  game.message(practice.state,host,{type:'begin',pace:'breeze',withAlly:true},practice.ctx);
  const allyId = practice.state.allyId;
  assert.ok(allyId);
  game.join(practice.state,host,practice.ctx);
  assert.equal(practice.state.allyId,allyId);
  game.join(practice.state,pal,practice.ctx);
  assert.equal(practice.state.allyId,null);
  assert.equal(practice.state.players[allyId],undefined);
  assert.equal(practice.state.players[pal.id].slot,1);

  const s = session(9,['human','human'],null);
  const {state,ctx,players,packets,effects} = s;
  game.message(state,players[0],{type:'playtest',enabled:true},ctx);
  game.message(state,players[0],{type:'begin',pace:'storm',withAlly:true},ctx);
  assert.equal(state.allyId,null);
  function tick() { ctx.now += 50; game.tick(state,.05,ctx); }
  for (let i=0;i<440;i++) tick();
  assert.equal(state.wave,0);
  assert.equal(state.hp,state.maxHp);
  assert.equal(Object.keys(state.enemies).length, 4);
  for (const e of Object.values(state.enemies)) {
    assert.ok(Math.abs(Math.hypot(e.x - 480, e.y - 320) - 210) < .01);
  }
  assert.ok(effects.every(e => e.kind !== 'pulseHit'));
  assert.ok(effects.every(e=>!['playerHit','fountainHit'].includes(e.kind)));
  assert.ok(packets.length && packets.every(p=>p.id===players[0].id));
  assert.equal(packets.at(-1).data.outcome,'unconfirmed');

  game.message(state,players[1],{type:'playtest',enabled:true},ctx);
  game.message(state,players[1],{type:'quit'},ctx);
  assert.equal(packets.at(-1).data.outcome,'quit');
  assert.equal(state.phase,'play');
  game.message(state,players[0],{type:'quit'},ctx);
  assert.equal(packets.at(-1).data.outcome,'quit');
  assert.equal(s.ends,1);
  assert.equal(state.result,'quit');
  assert.ok(!JSON.stringify(s.publicState).includes('trace'));

  game.message(state,players[0],{type:'begin',pace:'breeze'},ctx);
  assert.equal(state.teamStops,0);
  assert.equal(state.players.seat1.withdrawn,false);
  state.wave=3;
  state.phase='play';
  state.left=0;
  state.enemies={'1':{x:480,y:100,kind:2,hp:38,maxHp:38,charge:ctx.now+1300,stagger:0,chargeMask:0,chargeHits:0}};
  state.bolts={'2':{x:480,y:165,vx:0,vy:-1,slot:0,owner:'seat0',ttl:.8},
    '3':{x:480,y:165,vx:0,vy:-1,slot:1,owner:'seat1',ttl:.8}};
  tick();
  assert.equal(state.teamStops,1);
  assert.equal(state.enemies['1'].charge,0);
  assert.ok(effects.some(e=>e.kind==='teamStop'));
  const boss = state.enemies['1'];
  assert.equal(boss.hp, 35);
  assert.ok(effects.some(e => e.kind === 'teamHit'));
  const destination = boss.warp;
  assert.ok(Math.abs(Math.hypot(destination.x - 480, destination.y - 320) - 258) < .01);
  assert.ok(destination.y > 180 || Math.abs(destination.x - 480) > 150);
  for (const p of Object.values(state.players)) {
    assert.ok(Math.hypot(destination.x - p.x, destination.y - p.y) >= 150);
  }
  Object.assign(state.players.seat1, {x: destination.x, y: destination.y});
  while (ctx.now < destination.at) tick();
  const replacement = boss.warp;
  assert.ok(replacement.at > destination.at);
  assert.ok(Math.hypot(replacement.x - destination.x, replacement.y - destination.y) >= 150);
  assert.ok(!effects.some(e => e.kind === 'bossWarpIn' || e.kind === 'playerHit'));
  while (ctx.now < replacement.at) tick();
  assert.equal(boss.warp, null);
  assert.equal(boss.x, replacement.x);
  assert.equal(boss.y, replacement.y);
  assert.ok(effects.some(e => e.kind === 'bossWarpIn'));

  // Two in-flight ally bolts in one tick still get at most one practice knockout.
  const ai = session(55,['human'],null);
  game.message(ai.state, ai.players[0], {type:'begin',pace:'breeze',withAlly:true}, ai.ctx);
  const ally = ai.state.allyId;
  ai.state.phase = 'play';
  ai.state.left = 0;
  ai.state.enemies = {
    '1': {x:430,y:110,kind:0,hp:1,maxHp:1,charge:0,chargeHits:0,chargeMask:0,stagger:0},
    '2': {x:530,y:110,kind:0,hp:1,maxHp:1,charge:0,chargeHits:0,chargeMask:0,stagger:0},
  };
  ai.state.bolts = {
    '3': {x:430,y:150,vx:0,vy:-1,slot:1,owner:ally,ttl:.8},
    '4': {x:530,y:150,vx:0,vy:-1,slot:1,owner:ally,ttl:.8},
  };
  ai.ctx.now += 50;
  game.tick(ai.state,.05,ai.ctx);
  assert.equal(ai.state.practiceAiKills,1);
  assert.deepEqual(Object.keys(ai.state.enemies),['2']);
  assert.equal(ai.publicState.practiceAiWaiting,true);
  assert.equal(game.bot(ai.state,{id:ally},ai.ctx),undefined);

  for (const [delay, expected] of [[50,120],[1100,100]]) {
    const combo = session(39,['human','human'],null);
    const {state,ctx} = combo;
    game.message(state,combo.players[0],{type:'begin',pace:'breeze'},ctx);
    state.phase = 'play';
    state.wave = 1;
    state.left = 0;
    state.enemies = {'1':{x:480,y:100,kind:0,hp:2,maxHp:2,charge:0,chargeHits:0,chargeMask:0,stagger:0}};
    const hit = (slot, ms) => {
      state.bolts = {'2':{x:480,y:100,vx:0,vy:-1,slot,owner:'seat'+slot,ttl:.8}};
      ctx.now += ms;
      game.tick(state,.05,ctx);
    };
    hit(0,50);
    hit(1,delay);
    assert.equal(combo.effects.find(e => e.kind === 'pop').points, expected);
    assert.equal(state.score, expected + 250);
  }
}
if (process.argv[1]?.endsWith('/rounds.mjs')) {
  checks();
  botChecks();
  for (const seed of [1,26,57]) {
    const s = session(seed,['bot','bot'],null);
    console.log(seed,'bots',run(s,[.05]),'replay',run(s,[.03,.06,.081]));
  }
  const s = session(114,['human','pal'],{hostId:'seat0',players:[{id:'seat0'},{id:'absent'}]});
  console.log('human + Pal actions',run(s,[.06]),'replay',run(s,[.033,.073,.05]));
  console.log('human + bot joins/leaves',run(session(13,['human','bot'],null),[.043,.053,.065],'mixed'));
  const practice = session(21,['human'],null);
  console.log('human + in-game AI',run(practice,[.05],'ally'),
    'replay',run(practice,[.033,.073,.05],'ally'));
  checkReloadReplacement();
  console.log('solo',run(session(47,['human'],null),[.05]));
  console.log('idle',run(session(11,['human'],null),[.05],'idle'));
}
