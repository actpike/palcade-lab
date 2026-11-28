const W = 960, H = 640, CX = W / 2, CY = H / 2;
const clamp = (n, lo, hi) => Math.max(lo, Math.min(hi, n));
const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const fountain = { x: CX, y: CY };
const axis = (n) => Number.isFinite(n) ? clamp(n, -1, 1) : 0;
const round = (n) => Math.round(n);
const coordinate = { type: 'number' };
const waves = [4, 8, 11, 1];
const PULSE_RADIUS = 165;
const PRACTICE_RADIUS = 210;
const TEAM_WINDOW_MS = 1000;
const tutorial = s => s.stage === 0 && s.wave === 0;
const activePlayers = s => Object.values(s.players).filter(p => !p.withdrawn);
const practiceCapped = (s, keeper) => tutorial(s) && keeper && !keeper.human
  && s.practiceAiKills >= 1 && activePlayers(s).some(p => p.human);

// The playtest ally lives in the round state, leaving the Palcade seat available.
const AI_ALLY_ID = 'pond-ai-ally';

function removeAlly(s) {
  if (!s.allyId) return;
  delete s.players[s.allyId];
  for (const [id, bolt] of Object.entries(s.bolts)) if (bolt.owner === s.allyId) delete s.bolts[id];
  s.allyId = null;
}

function makeKeeper(slot, kind) {
  return { slot, kind, human: kind === 'human',
    x: CX + (slot ? 100 : -100), y: CY + 45, angle: 0, input: null,
    cooldown: 0, stun: 0, moved: false, fired: false, withdrawn: false };
}

function metrics(s, p) {
  const key = s.stage * 4 + s.wave;
  return p.trace.waves[key] ??= { stage: s.stage + 1, wave: s.wave + 1,
    movedMs: 0, shots: 0, hits: 0, enteredMs: s.waveEnteredMs,
    startedMs: s.waveStartedMs, clearedMs: null, chargeWarnings: 0, teamStops: 0 };
}

function newTrace(s) {
  return { firstMoveMs: null, firstShotMs: null, joinedMs: s.elapsedMs, waves: {}, impacts: [], droppedImpacts: 0 };
}

function publishTrace(s, id, ctx, outcome = 'unconfirmed') {
  const trace = s.players[id]?.trace;
  if (!trace) return;
  ctx.send(id, { type: 'playtest', run: s.run, rulesVersion: '1.0.5', outcome,
    roundId: s.roundId, seat: s.players[id].slot, elapsedMs: s.elapsedMs,
    difficulty: s.pace, seats: s.startKinds,
    teamChargeStops: s.teamStops, hp: s.hp, score: s.score, ...trace, waves: Object.values(trace.waves) });
}

function recordImpact(s, kind, enemy, at, victim) {
  for (const p of activePlayers(s)) {
    if (!p.trace || (victim && victim !== p)) continue;
    if (p.trace.impacts.length >= 120) { p.trace.droppedImpacts++; continue; }
    p.trace.impacts.push({ kind, enemy: enemy.kind, stage: s.stage + 1, wave: s.wave + 1,
      elapsedMs: s.elapsedMs, x: round(at.x), y: round(at.y), hp: s.hp });
  }
}

function effects(ctx, kind, x = CX, y = CY, extra = {}) {
  const frequent = ['shot','hit'].includes(kind);
  ctx.broadcast({ type: 'effect', kind, x: round(x), y: round(y), ...extra }, { lossy: frequent });
}

function summary(s) {
  return {
    phase: s.phase, host: s.host, allyId: s.allyId ?? null, pace: s.pace, hp: s.hp, maxHp: s.maxHp, score: s.score,
    stage: s.stage, wave: s.wave, until: s.until, result: s.result, run: s.run, left: s.left,
    pulseAt: s.pulseAt || 0, pulseReadyAt: s.nextPulse || 0, pulseRadius: PULSE_RADIUS,
    teamStops: s.teamStops || 0, tutorial: tutorial(s), practiceRadius: PRACTICE_RADIUS, practiceAiWaiting: tutorial(s) && s.practiceAiKills >= 1,
    players: Object.fromEntries(Object.entries(s.players).map(([id, p]) => [id, [round(p.x), round(p.y), round(p.angle * 100), p.slot, p.stun, p.moved, p.fired, p.withdrawn]])),
    enemies: Object.fromEntries(Object.entries(s.enemies).map(([id, e]) => [id, [round(e.x), round(e.y), e.kind, e.hp, e.maxHp, e.charge, e.chargeHits, e.chargeMask, e.warp ?? null, e.arrivedAt ?? 0]])),
    bolts: Object.fromEntries(Object.entries(s.bolts).map(([id, b]) => [id, [round(b.x), round(b.y), b.slot]])),
  };
}

function resetRound(s, ctx) {
  const now = ctx.now;
  s.run++;
  s.result = null;
  s.score = 0;
  s.hp = s.maxHp = s.pace === 'breeze' ? 120 : 84;
  s.stage = 0;
  s.wave = 0;
  s.enemies = {};
  s.bolts = {};
  s.nextPulse = now;
  s.pulseAt = 0;
  s.teamStops = 0;
  s.practiceAiKills = 0;
  s.startedAt = now;
  s.roundId = now.toString(36) + '-' + Math.floor(ctx.random() * 2**48).toString(36);
  s.elapsedMs = 0;
  s.nextTraceAt = now;
  s.startKinds = Object.values(s.players).map(p => p.kind);
  for (const p of Object.values(s.players)) {
    p.x = CX + (p.slot ? 100 : -100);
    p.y = CY + 45;
    p.angle = p.slot ? 0 : Math.PI;
    p.input = null;
    p.cooldown = 0;
    p.botPlan = null;
    p.stun = 0;
    p.moved = p.fired = p.withdrawn = false;
    p.trace = p.optIn ? newTrace(s) : null;
  }
  prepare(s, now, 3200);
}

function prepare(s, now, delay) {
  s.phase = 'prepare';
  s.waveEnteredMs = s.elapsedMs;
  s.waveStartedMs = null;
  for (const p of activePlayers(s)) {
    p.botPlan = null;
    if (p.trace) metrics(s, p);
  }
  s.until = now + delay;
  s.pulseAt = 0;
  const solo = activePlayers(s).length < 2;
  s.waveCount = waves[s.wave] + (s.wave === 3 || tutorial(s) ? 0 : s.stage * 2 + (solo ? -2 : 0));
  s.left = s.waveCount;
  s.spawnAt = s.until + 350;
}

function spawn(s, ctx) {
  const boss = s.wave === 3;
  const i = s.waveCount - s.left;
  const side = boss || (s.stage === 0 && s.wave === 0) ? 0
    : (s.stage === 0 && s.wave === 1) ? (Math.floor(i / (activePlayers(s).length < 2 ? 2 : 1)) % 2 ? 1 : 3)
    : (Math.floor(i / (activePlayers(s).length < 2 ? 2 : 1)) + s.stage) % 4;
  const edge = tutorial(s) ? .34 + ctx.random() * .32 : .12 + ctx.random() * .76;
  const x = side === 1 ? W - 25 : side === 3 ? 25 : W * edge;
  const y = side === 0 ? 24 : side === 2 ? H - 24 : H * edge;
  const kind = tutorial(s) ? 0 : boss ? 2 : (i + s.stage > 2 && i % 3 === 0 ? 1 : 0);
  const hp = tutorial(s) ? 1 : boss ? 38 + s.stage * 11 : kind === 1 ? 5 + s.stage : 2 + s.stage;
  s.enemies[++s.serial] = { x, y, kind, hp, maxHp: hp, visibleAt: ctx.now, charge: 0, chargeHits: 0, chargeMask: 0, nextCharge: ctx.now + 2200, stagger: 0 };
  s.left--;
  s.spawnAt = ctx.now + (tutorial(s) ? 1350 : Math.max(540, 1540 - s.wave * 240 - s.stage * 170 +
    (activePlayers(s).length < 2 ? 360 : 0) - (s.pace === 'storm' ? 140 : 0)));
}

function end(s, result, ctx) {
  s.phase = 'result';
  s.until = 0;
  s.result = result;
  s.bolts = {};
  for (const [id, p] of Object.entries(s.players)) {
    p.input = null;
    if (!p.withdrawn) publishTrace(s, id, ctx, result === 'quit' && id !== s.quitBy ? 'host_ended' : result);
  }
  ctx.setPublic(summary(s));
  ctx.end();
}

const WARP_CLEARANCE = 150;

function prepareBossWarp(s, e, now, ctx) {
  const facing = Math.atan2(e.y - CY, e.x - CX);
  const keepers = activePlayers(s);
  const candidates = Array.from({ length: 24 }, (_, i) => {
    const angle = facing + (65 + i * 10) * Math.PI / 180;
    return { x: CX + 258 * Math.cos(angle), y: CY + 258 * Math.sin(angle) };
  }).filter(point => keepers.every(p => distance(point, p) >= WARP_CLEARANCE));
  e.charge = 0;
  e.stagger = now + 490;
  // Two keepers cannot cover this arc at the required clearance.
  e.warp = { ...candidates[Math.floor(ctx.random() * candidates.length)], at: e.stagger };
  effects(ctx, 'bossWarpWarning', e.warp.x, e.warp.y);
}

function enemySpeed(s, e, now, dt) {
  if (e.stagger > now) return -148;
  if (tutorial(s)) return Math.min(37, Math.max(0, (distance(e, fountain) - PRACTICE_RADIUS) / Math.max(dt, .001)));
  if (e.charge) return now >= e.charge ? 235 : 0;
  if (e.hitUntil > now || now < (e.arrivedAt ?? -Infinity) + 550) return 0;
  return [46, 35, 30][e.kind] + s.stage * 7 + s.wave * 4;
}

function simulate(s, dt, now, ctx) {
  for (const [id, p] of Object.entries(s.players)) {
    const input = p.input;
    if (!input || input.until < now || p.stun > now || practiceCapped(s, p)) continue;
    const norm = Math.max(1, Math.hypot(input.x, input.y));
    const x = clamp(p.x + input.x * 230 * dt / norm, 24, W - 24);
    const y = clamp(p.y + input.y * 230 * dt / norm, 24, H - 24);
    const radius = Math.hypot(x - CX, y - CY);
    if (radius >= 58 && (p.x !== x || p.y !== y)) {
      p.x = x; p.y = y;
      p.moved = true;
      if (p.trace) {
        p.trace.firstMoveMs ??= s.elapsedMs;
        metrics(s, p).movedMs += dt * 1000;
      }
    }
    p.angle = input.angle;
    if (s.phase !== 'play' || !input.fire || p.cooldown > now) continue;
    const vx = Math.cos(p.angle), vy = Math.sin(p.angle);
    s.bolts[++s.serial] = { x: p.x + vx * 19, y: p.y + vy * 19, vx, vy, owner: id, slot: p.slot, ttl: .81 };
    p.cooldown = now + 145;
    p.fired = true;
    if (p.trace) {
      p.trace.firstShotMs ??= s.elapsedMs;
      metrics(s, p).shots++;
    }
    effects(ctx, 'shot', p.x + vx * 19, p.y + vy * 19, { playerId: id });
  }

  if (s.phase !== 'play') return;
  const enemies = Object.entries(s.enemies);
  const near = enemies.some(([, e]) => distance(e, fountain) < 138);
  if (near && !s.pulseAt && now >= s.nextPulse) {
    s.pulseAt = now + 550;
    effects(ctx, 'pulseWindup');
  }
  if (s.pulseAt && now >= s.pulseAt) {
    let pushed = 0;
    for (const [, e] of enemies) {
      const r = Math.max(1, distance(e, fountain));
      if (r >= PULSE_RADIUS) continue;
      pushed++;
      effects(ctx, 'pulseHit', e.x, e.y);
      e.stagger = now + 490;
      e.charge = 0;
      e.nextCharge = now + 1800;
      if (e.kind === 2 && !e.warp) prepareBossWarp(s, e, now, ctx);
    }
    s.pulseAt = 0;
    s.nextPulse = now + 10500;
    effects(ctx, 'pulse', CX, CY, { pushed });
  }

  for (const [id, e] of enemies) {
    if (e.warp && now >= e.warp.at) {
      if (activePlayers(s).some(p => distance(p, e.warp) < WARP_CLEARANCE)) {
        prepareBossWarp(s, e, now, ctx);
        continue;
      }
      effects(ctx, 'bossWarpOut', e.x, e.y);
      e.x = e.warp.x;
      e.y = e.warp.y;
      e.warp = null;
      e.arrivedAt = now;
      e.nextCharge = now + 1350;
      e.hitUntil = 0;
      effects(ctx, 'bossWarpIn', e.x, e.y);
      continue;
    }
    const r = Math.max(1, distance(e, fountain));
    if (e.kind === 2 && !e.warp && !e.charge && now >= e.nextCharge && now >= e.stagger) {
      e.charge = now + 1300;
      e.chargeHits = 0;
      e.chargeMask = 0;
      e.firstChargeShooter = null;
      for (const p of activePlayers(s)) if (p.trace) metrics(s, p).chargeWarnings++;
      effects(ctx, 'bossWindup', e.x, e.y);
    }
    const charging = e.charge && now >= e.charge;
    if (charging && e.launched !== e.charge) {
      e.launched = e.charge;
      effects(ctx, 'bossDash', e.x, e.y);
    }
    if (charging && now > e.charge + 680) {
      prepareBossWarp(s, e, now, ctx);
    }
    const speed = enemySpeed(s, e, now, dt);
    e.x += (CX - e.x) / r * speed * dt;
    e.y += (CY - e.y) / r * speed * dt;
    if (tutorial(s) || e.warp || e.stagger > now || now < (e.arrivedAt ?? -Infinity) + 550) continue;
    for (const [playerId, p] of Object.entries(s.players)) {
      if (p.withdrawn || now < p.stun + 550 || distance(p, e) > (e.kind === 2 ? 43 : 20)) continue;
      p.stun = now + 480;
      effects(ctx, 'playerHit', p.x, p.y, { playerId });
      recordImpact(s, 'player_hit', e, p, p);
    }
    if (r > (e.kind === 2 ? 69 : 56)) continue;
    s.hp = Math.max(0, s.hp - [8, 13, 24][e.kind]);
    effects(ctx, 'fountainHit', e.x, e.y);
    recordImpact(s, 'fountain_hit', e, e);
    if (e.kind !== 2) delete s.enemies[id];
    else {
      e.x += (e.x - CX) / r * 112;
      e.y += (e.y - CY) / r * 112;
      prepareBossWarp(s, e, now, ctx);
    }
  }

  const host = s.players[s.host];
  const holdPracticeTarget = tutorial(s) && host && (!host.moved || !host.fired) && !s.left;
  let remaining = holdPracticeTarget ? Object.keys(s.enemies).length : 0;
  for (const [id, b] of Object.entries(s.bolts)) {
    const shooter = s.players[b.owner];
    // Resolve the limit per bolt, including multiple hits in the same simulation step.
    if (!shooter || practiceCapped(s, shooter)) {
      delete s.bolts[id];
      continue;
    }
    const travel = 630 * dt;
    let hit = null;
    let closest = Infinity;
    for (const [enemyId, e] of enemies) {
      if (!s.enemies[enemyId] || remaining === 1 && b.owner !== s.host) continue;
      const projection = clamp((e.x - b.x) * b.vx + (e.y - b.y) * b.vy, 0, travel);
      const radius = [18, 24, 42][e.kind];
      if (projection < closest && Math.hypot(e.x - b.x - b.vx * projection, e.y - b.y - b.vy * projection) <= radius) {
        hit = [enemyId, e];
        closest = projection;
      }
    }
    if (hit) {
      const [enemyId, e] = hit;
      const hits = e.recentHits ??= [null, null];
      const alliedHit = hits[1 - b.slot];
      const combo = alliedHit && alliedHit.owner !== b.owner && now - alliedHit.at <= TEAM_WINDOW_MS
        && s.players[alliedHit.owner] && !s.players[alliedHit.owner].withdrawn;
      const comboStarted = combo && now >= (e.comboUntil ?? 0);
      if (combo) e.comboUntil = now + TEAM_WINDOW_MS;
      hits[b.slot] = { owner: b.owner, at: now };
      e.hp = Math.max(0, e.hp - (combo ? 2 : 1));
      if (shooter?.trace && !shooter.withdrawn) metrics(s, shooter).hits++;
      e.hitUntil = now + 55;
      const team = e.firstChargeShooter != null && e.firstChargeShooter !== b.owner;
      if (e.charge && now < e.charge) {
        e.firstChargeShooter ??= b.owner;
        e.chargeHits++;
        e.chargeMask |= 1 << b.slot;
      }
      if (e.charge && now < e.charge && (team || e.chargeHits >= 4)) {
        if (team) {
          s.teamStops++;
          for (const p of activePlayers(s)) if (p.trace) metrics(s, p).teamStops++;
        }
        effects(ctx, team ? 'teamStop' : 'bossStop', e.x, e.y);
        const range = Math.max(1, distance(e, fountain));
        e.x = clamp(e.x + (e.x-CX) * 34 / range, 24, W-24);
        e.y = clamp(e.y + (e.y-CY) * 34 / range, 24, H-24);
        if (e.hp) prepareBossWarp(s, e, now, ctx);
      }
      const points = Math.round([100, 180, 1200][e.kind] * (combo ? 1.2 : 1));
      if (comboStarted) effects(ctx, 'teamHit', b.x + b.vx * closest, b.y + b.vy * closest);
      effects(ctx, e.hp ? 'hit' : e.kind === 2 ? 'bossPop' : 'pop',
        b.x + b.vx * closest, b.y + b.vy * closest,
        e.hp ? {} : { playerId: b.owner, points, combo: !!combo });
      if (e.hp <= 0) {
        delete s.enemies[enemyId];
        if (holdPracticeTarget) remaining--;
        s.score += points;
        if (tutorial(s) && !shooter.human) s.practiceAiKills++;
      }
      delete s.bolts[id];
      continue;
    }
    b.x += b.vx * travel;
    b.y += b.vy * travel;
    b.ttl -= dt;
    if (b.ttl <= 0 || b.x < 0 || b.x > W || b.y < 0 || b.y > H) delete s.bolts[id];
  }
}

export default {
  maxPlayers: 2,
  tickRate: 20,
  instructions: 'Protect the fountain at (480,320) in a 960x640 pond. Break three enemy waves and a boss in each of three stages. Read view.you, view.enemies (x,y,kind,hp,charge) and view.phase. Use guard near the fountain, or aim at approaching enemies with shoot. The host starts. The first wave is safe practice. Later, split lanes, then focus the boss during its warning. A hit within one second of an ally hitting the same enemy deals double damage and awards 20% more points on a knockout. Four shots from one keeper or one hit from each keeper cancels the charge. After knockback the boss warns where it will reappear away from keepers. If anyone approaches that point, it warns at a new location. In practice, AI stops after one AI knockout when a human is playing.',
  actions: {
    guard: { description: 'Move toward this pond position and aim automatically at the nearest threat.', input: { type: 'object', properties: { x: coordinate, y: coordinate }, required: ['x', 'y'], additionalProperties: false } },
    shoot: { description: 'Hold your position and fire toward this point.', input: { type: 'object', properties: { x: coordinate, y: coordinate }, required: ['x', 'y'], additionalProperties: false } },
  },
  init(ctx) {
    return { phase: 'lobby', host: ctx.roomStart?.hostId ?? null, allyId: null, players: {}, enemies: {}, bolts: {}, pace: 'breeze', hp: 120, maxHp: 120, stage: 0, wave: 0, score: 0, until: 0, serial: 0, result: null, run: 0, left: 0, pulseAt: 0, teamStops: 0 };
  },
  join(s, player, ctx) {
    if (Object.hasOwn(s.players, player.id) && player.id !== s.allyId) return;
    removeAlly(s);
    if (Object.keys(s.players).length >= 2) return;
    const slot = Object.values(s.players).some(p => p.slot === 0) ? 1 : 0;
    const currentHost = s.players[s.host];
    if (player.kind === 'human' && (!currentHost || (player.id === ctx.roomStart?.hostId && s.phase === 'lobby'))) s.host = player.id;
    s.players[player.id] = makeKeeper(slot, player.kind);
    ctx.setPublic(summary(s));
  },
  leave(s, player, ctx) {
    if (s.phase === 'play' || s.phase === 'prepare') publishTrace(s, player.id, ctx);
    delete s.players[player.id];
    if (s.host === player.id) s.host = Object.keys(s.players).find(id => s.players[id].human) ?? null;
    ctx.setPublic(summary(s));
  },
  message(s, player, data, ctx) {
    if (player.id === s.allyId) return;
    if (!Object.hasOwn(s.players, player.id) || !data) return;
    const p = s.players[player.id];
    if (data.type === 'playtest' && p.human && typeof data.enabled === 'boolean') {
      p.optIn = data.enabled;
      if (!p.optIn) p.trace = null;
      else if (!p.trace && !p.withdrawn && ['prepare','play'].includes(s.phase)) {
        p.trace = newTrace(s);
        publishTrace(s, player.id, ctx);
      }
      return;
    }
    if (data.type === 'begin') {
      const active = s.phase === 'prepare' || s.phase === 'play';
      const canReplace = data.expectedRun === s.run && Object.keys(s.players).every(id => id === player.id || id === s.allyId);
      const hasHumanPartner = Object.entries(s.players).some(([id, seat]) => id !== player.id && seat.human);
      if ((data.requirePartner === true && !hasHumanPartner) || player.id !== s.host || !p.human || !['breeze', 'storm'].includes(data.pace) ||
          (data.expectedRun !== undefined && data.expectedRun !== s.run) || (active && !canReplace)) {
        ctx.send(player.id, { type: 'beginRejected' });
        return;
      }
      if (active) publishTrace(s, player.id, ctx);
      removeAlly(s);
      if (data.withAlly === true && Object.keys(s.players).length === 1) {
        s.allyId = player.id === AI_ALLY_ID ? AI_ALLY_ID + '-2' : AI_ALLY_ID;
        s.players[s.allyId] = makeKeeper(1 - p.slot, 'bot');
      }
      s.pace = data.pace;
      resetRound(s, ctx);
      ctx.setPublic(summary(s));
      return;
    }
    if (s.phase !== 'prepare' && s.phase !== 'play') return;
    if (p.withdrawn) return;
    if (data.type === 'quit' && p.human) {
      if (player.id === s.host) {
        s.quitBy = player.id;
        end(s, 'quit', ctx);
      } else {
        publishTrace(s, player.id, ctx, 'quit');
        p.withdrawn = true;
        p.input = null;
        for (const [id, bolt] of Object.entries(s.bolts)) if (bolt.owner === player.id) delete s.bolts[id];
        ctx.setPublic(summary(s));
      }
      return;
    }
    applyInput(p, data, ctx);
    if (['guard', 'shoot'].includes(data.type) && Number.isFinite(data.x) && Number.isFinite(data.y)) {
      const dx = clamp(data.x, 24, W - 24) - p.x;
      const dy = clamp(data.y, 24, H - 24) - p.y;
      const moving = data.type === 'guard';
      const target = moving ? nearest(s, p) : { x: p.x + dx, y: p.y + dy };
      const range = Math.max(24, Math.hypot(dx, dy));
      p.input = { x: moving ? dx / range : 0, y: moving ? dy / range : 0, angle: target ? Math.atan2(target.y - p.y, target.x - p.x) : p.angle, fire: !!target, until: ctx.now + 1800, palCommand: p.kind === 'pal' };
    }
  },
  tick(s, dt, ctx) {
    if (!s) return;
    if (s.phase !== 'prepare' && s.phase !== 'play') return;
    s.elapsedMs = round(ctx.now - s.startedAt);
    if (s.phase === 'prepare' && ctx.now >= s.until) {
      s.phase = 'play';
      s.waveStartedMs = s.elapsedMs;
      for (const p of activePlayers(s)) if (p.trace) metrics(s, p).startedMs = s.elapsedMs;
      s.until = 0;
    }
    if (s.phase === 'play' && s.left && ctx.now >= s.spawnAt) spawn(s, ctx);
    if (s.allyId) {
      const input = botInput(s, s.allyId, ctx);
      if (input) applyInput(s.players[s.allyId], input, ctx);
      else s.players[s.allyId].input = null;
    }
    const elapsed = clamp(dt, 0, .2);
    const steps = Math.max(1, Math.ceil(elapsed / .05));
    for (let i = 0; i < steps; i++) simulate(s, elapsed / steps, ctx.now, ctx);
    if (!s.hp) { end(s, 'loss', ctx); return; }
    const host = s.players[s.host];
    const cleared = s.phase === 'play' && !s.left && !Object.keys(s.enemies).length;
    const practiced = !tutorial(s) || !host || host.moved && host.fired;
    if (cleared && practiced) {
      for (const p of activePlayers(s)) if (p.trace) metrics(s, p).clearedMs = s.elapsedMs;
      s.score += 250;
      s.bolts = {};
      if (s.wave === 3) {
        s.score += s.hp * 15 + (s.pace === 'storm' ? 600 : 0);
        s.hp = Math.min(s.maxHp, s.hp + 24);
        if (s.stage === 2) { end(s, 'win', ctx); return; }
        effects(ctx, 'stageClear');
        s.stage++;
        s.wave = 0;
      } else {
        s.wave++;
        effects(ctx, 'clear');
      }
      prepare(s, ctx.now, 2700);
      s.nextTraceAt = ctx.now;
    }
    if (ctx.now >= s.nextTraceAt) {
      s.nextTraceAt = ctx.now + 3000;
      for (const [id, p] of Object.entries(s.players)) {
        if (!p.trace || p.withdrawn) continue;
        metrics(s, p);
        publishTrace(s, id, ctx);
      }
    }
    ctx.setPublic(summary(s));
  },
  view(s, player) {
    if (!s) return null;
    const p = Object.hasOwn(s.players, player.id) ? s.players[player.id] : null;
    return { phase: s.phase, stage: s.stage + 1, wave: s.wave + 1, hp: s.hp, score: s.score, result: s.result,
      you: p ? { x: p.x, y: p.y, angle: p.angle, slot: p.slot, moved: p.moved, fired: p.fired } : null,
      enemies: Object.values(s.enemies).map(({ x, y, kind, hp, charge, chargeHits, warp }) => ({ x, y, kind, hp, charge, chargeHits, warp: warp ?? null })),
      fountain, tutorial: tutorial(s), pulseAt: s.pulseAt, pulseRadius: PULSE_RADIUS, teamStops: s.teamStops };
  },
  bot(s, player, ctx) { return botInput(s, player.id, ctx); },
};

function applyInput(p, data, ctx) {
  if (data?.type !== 'input' || !Number.isFinite(data.angle)) return;
  p.input = { x: axis(data.x), y: axis(data.y), angle: clamp(data.angle, -Math.PI, Math.PI),
    fire: data.fire === true, until: ctx.now + 320 };
}

function botInput(s, id, ctx) {
  if (!s) return;
  const p = s.players[id];
  if (!p || p.withdrawn || !['play', 'prepare'].includes(s.phase)) return;
  if (practiceCapped(s, p)) return;
  if (p.input?.palCommand && p.input.until > ctx.now) return;
  const host = s.players[s.host];
  if (tutorial(s) && host && (!host.moved || !host.fired) && !s.left && Object.keys(s.enemies).length === 1
      && p !== host && !p.human) return;
  const now = ctx.now;
  const r = ctx.random;
  const plan = p.botPlan ??= {
    scanAt: now, target: null, x: p.x, y: p.y,
    drift: 0, aimError: 0, angle: p.angle, shotAt: now
  };
  if (now >= plan.scanAt) {
    plan.scanAt = now + 460 + r() * 310;
    let target = null;
    let best = Infinity;
    for (const [key, e] of Object.entries(s.enemies)) {
      if (now - (e.visibleAt ?? 0) < 1050) continue;
      const urgency = distance(e, fountain) + .13 * distance(e, p) - (key === plan.target ? 30 : 0);
      if (urgency < best) { best = urgency; target = key; }
    }
    if (target && target !== plan.target) {
      plan.shotAt = Math.max(plan.shotAt, now + 430 + r() * 230);
    }
    plan.target = target;
    plan.drift = (r() - .5) * 1.48;
    plan.aimError = (r() - .5) * .10;
    const e = s.enemies[target];
    if (e) { plan.x = e.x; plan.y = e.y; }
  }
  const side = p.slot ? 1 : -1;
  const heading = plan.target ? Math.atan2(plan.y - CY, plan.x - CX) : p.slot ? 0 : Math.PI;
  const flank = heading + side * .68 + plan.drift * .55;
  const dx = CX + Math.cos(flank) * 158 - p.x;
  const dy = CY + Math.sin(flank) * 158 - p.y;
  const move = Math.atan2(dy, dx) + plan.drift + .12 * Math.sin(now / 210);
  const speed = .46 * Math.min(1, Math.hypot(dx, dy) / 58);
  const target = s.enemies[plan.target];
  let wanted = heading;
  if (target) {
    const radius = Math.max(1, distance(target, fountain));
    const flight = distance(target, p) / 630;
    const lead = enemySpeed(s, target, now, .05) * flight / radius;
    wanted = Math.atan2(target.y + (CY - target.y) * lead - p.y,
      target.x + (CX - target.x) * lead - p.x) + plan.aimError * .35;
  }
  const turn = Math.atan2(Math.sin(wanted - plan.angle), Math.cos(wanted - plan.angle));
  const maxTurn = 3.7 * clamp((now - (plan.lastAt ?? now)) / 1000, 0, .15);
  const angle = plan.angle + clamp(turn, -maxTurn, maxTurn);
  plan.angle = Math.atan2(Math.sin(angle), Math.cos(angle));
  plan.lastAt = now;
  const fire = now >= plan.shotAt && target && !target.warp
    && Math.abs(turn) <= maxTurn && distance(target, p) < 360;
  // Single shots with a short pause and an occasional wider aiming error.
  let shotAngle = plan.angle;
  if (fire) {
    plan.shotAt = now + 720 + r() * 380;
    if (r() < .13) {
      const miss = Math.atan2([18, 24, 42][target.kind] + 13, distance(target, p));
      shotAngle += r() < .5 ? -miss : miss;
    }
  }
  return { type: 'input', x: Math.cos(move) * speed, y: Math.sin(move) * speed,
    angle: shotAngle, fire: !!fire };
}

function nearest(s, p) {
  let enemy;
  let best = Infinity;
  const duet = activePlayers(s).length > 1;
  for (const e of Object.values(s.enemies)) {
    const otherLane = (e.x >= CX ? 1 : 0) !== p.slot;
    const urgency = distance(e, fountain) + distance(e, p) * .42 + (duet && otherLane && e.kind !== 2 ? 105 : 0);
    if (urgency < best) { best = urgency; enemy = e; }
  }
  return enemy;
}
