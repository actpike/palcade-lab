import { messages } from './messages.js?v=1.0.0';
import { loadScene, draw, impact, clearScene } from './scene.js?v=1.0.3';
import { createPlaytest } from './playtest.js';
import { preloadAudio, unlockAudio, cue, toggleAudio } from './audio.js?v=1.0.3';

const $ = id => document.getElementById(id);
const findPad = () => Array.from(navigator.getGamepads?.() ?? []).find(p => p?.connected);
const number = n => n.toLocaleString(text.locale);
const t = (key, values) => text.t(key, values);
let palcade, text, room, state;
let ready = false, started = false, starting = false, busy = false, disconnected = false;
let titleNotice = 'loading', scoreNotice = '', rankStatus = '', ranks = [];
let sound = true, savedScore, lastRun, awaitingBegin = false, botBusy = false, scopedRun = false;
let publicSearch = false, startPrepared = false, togetherNotice = '';
let pendingRun, beginTimer, resumeOnTitle = false;
let aimDevice = 'pointer', inputDevice = matchMedia('(pointer: coarse)').matches ? 'touch' : 'keys';
let playtest, funnelId, funnelWave, withdrawnRun, notice, noticeUntil = 0, instantShotAt = 0;
let pointer, aim = -Math.PI/2, firing = false, tappedFire = false, movementTouch, fireTouch, lastInput = 0, padA = false, padMenu = false;
let stepPosition, stepDistance = 0, stepAt = 0, resultTimer;
let movementLogged = false, resultLogged = false;
const keys = new Set(), names = new Map();

function logError(error) { console.error(error); }
function unlock() { void unlockAudio().catch(logError); }
function isHost() {
  if (!room) return !palcade?.roomStart;
  return room.me.id === (state?.host ?? palcade.roomStart?.hostId ?? room.me.id);
}
function activeRound() {
  return state?.phase === 'prepare' || state?.phase === 'play';
}
function privateRound() {
  return room?.players.length === 1 && room.players[0].id === room.me.id;
}
function hasHumanPartner() {
  return room?.players.some(player => player.kind === 'human' && player.id !== room.me.id);
}
async function startService() {
  if (!startPrepared) await palcade.gameservice.start();
  startPrepared = false;
}
function clearBegin() {
  clearTimeout(beginTimer);
  awaitingBegin = false;
  pendingRun = undefined;
}
function startEnabled() {
  if (resumeOnTitle) return ready && !busy && !disconnected && (!publicSearch || hasHumanPartner());
  return ready && !busy && !disconnected && isHost() && !awaitingBegin && (!activeRound() || privateRound()) && (!publicSearch || hasHumanPartner());
}
function refreshNames() {
  names.clear();
  for (const player of room?.players ?? []) names.set(player.id,player.name);
  if (state?.allyId) names.set(state.allyId, t('allyName'));
}
function open(dialog) {
  if (!dialog.open) dialog.showModal();
}
function dissolve() {
  const veil = $('sceneVeil');
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  for (const animation of veil.getAnimations()) animation.cancel();
  veil.animate([{opacity:.82},{opacity:0}],{duration:590,easing:'cubic-bezier(.22,.7,.35,1)'});
}
function footsteps(player, time) {
  if (!player || !started || disconnected || $('paused').open) {
    stepPosition = null;
    stepDistance = 0;
    return;
  }
  const [x,y] = player;
  if (stepPosition) {
    const travel = Math.hypot(x-stepPosition[0],y-stepPosition[1]);
    if (travel > 95) stepDistance = 0;
    else stepDistance += travel;
  }
  stepPosition = player;
  if (stepDistance < 36 || time < stepAt) return;
  stepDistance = 0;
  stepAt = time + 215;
  cue('step');
  impact({kind:'step',x,y});
}
function renderText() {
  document.documentElement.lang = text.locale;
  document.title = t('title');
  for (const node of document.querySelectorAll('[data-t]')) node.textContent = t(node.dataset.t);
  $('language').value = text.locale;
  $('language').setAttribute('aria-label',t('language'));
  $('titleArt').setAttribute('aria-label',t('artwork'));
  $('sound').textContent = sound ? '♪' : '♪ ×';
  $('sound').setAttribute('aria-label',t(sound ? 'audioOn' : 'audioOff'));
  refreshNames();
  renderState();
  renderRanks();
}
function renderState() {
  const host = isHost();
  $('setup').hidden = !host;
  $('start').hidden = !host && !busy && !resumeOnTitle;
  $('start').textContent = t(resumeOnTitle ? 'resumeMatch' : 'start');
  $('start').disabled = !startEnabled();
  $('playTogether').disabled = !ready || busy;
  $('lobby').hidden = !room;
  $('invite').disabled = busy || publicSearch || disconnected;
  $('findPlayer').hidden = Boolean(palcade.roomStart || publicSearch);
  $('findPlayer').disabled = !ready || busy || disconnected;
  $('startTogether').hidden = !room || (!host && !resumeOnTitle);
  $('startTogether').disabled = !room || !startEnabled();
  $('startTogether').textContent = $('start').textContent;
  $('closeTogether').disabled = busy;
  $('closeTogether').textContent = t(publicSearch && (!activeRound() || privateRound()) ? 'cancelSearch' : 'close');
  const lobbyStatus = togetherNotice || (['startChanged', 'fail'].includes(titleNotice) ? titleNotice : '') || (disconnected ? 'lost' : publicSearch
    ? hasHumanPartner() ? 'matchReady' : 'searching' : palcade.roomStart ? 'roomGathered' : 'friendInvite');
  $('togetherNotice').textContent = t(lobbyStatus);
  $('titleNotice').textContent = titleNotice ? t(titleNotice) : '';
  const players = room?.players ?? [];
  $('startAlly').hidden = !host || publicSearch || players.length >= 2 || resumeOnTitle;
  $('startAlly').disabled = !startEnabled();
  const pal = players.find(p=>p.kind === 'pal');
  const bot = players.find(p=>p.kind === 'bot');
  $('seats').textContent = players.map(p=>p.name).join(' · ');
  $('palSeat').textContent = disconnected ? t('lost') : !room ? t('seatsUnavailable')
    : pal ? t('palSeated',{name:pal.name}) : t('palAbsent');
  $('waiting').textContent = room && !host
    ? t('waiting',{name:names.get(state?.host ?? palcade.roomStart?.hostId) ?? '…'}) : '';
  $('bot').textContent = t(bot ? 'remove' : 'bot');
  $('bot').hidden = !room || !host || publicSearch;
  $('bot').disabled = botBusy || disconnected || (!bot && players.length >= 2);
  $('playtestExport').hidden = !playtest?.available;
  $('resultNotice').textContent = scoreNotice ? t(scoreNotice) : '';
  $('retryScore').hidden = scoreNotice !== 'scoreFail';
  $('replay').hidden = !host || withdrawnRun === state?.run;
  $('replay').disabled = busy || awaitingBegin || disconnected || (publicSearch && !hasHumanPartner());
  if (!state) return;
  $('chapter').textContent = t('chapter',{stage:state.stage+1});
  const stage = t('stage' + (state.stage+1));
  const wave = state.wave === 3 ? t('boss') : t('wave',{wave:state.wave+1});
  $('stage').textContent = stage;
  $('wave').textContent = wave;
  $('score').textContent = number(state.score);
  $('hp').max = state.maxHp;
  $('hp').value = state.hp;
  $('banner').hidden = !disconnected && state.phase !== 'prepare';
  $('bannerTitle').textContent = disconnected ? t('lost') : stage;
  $('bannerDetail').textContent = disconnected ? '' : wave + ' · ' + t('readyWave');
  const personalQuit = withdrawnRun === state.run;
  if (state.result || personalQuit) {
    const outcome = personalQuit ? 'quit' : state.result === 'quit' && !host ? 'hostQuit' : state.result;
    $('resultTitle').textContent = t(outcome);
    $('resultLine').textContent = t(personalQuit ? 'guestQuitLine' : outcome + 'Line');
    $('teamResult').textContent = state.teamStops ? t('teamResult',{count:state.teamStops}) : '';
    $('resultRank').hidden = outcome === 'quit' || outcome === 'hostQuit';
    $('resultScore').textContent = number(state.score);
  }
}

function clearInput() {
  keys.clear();
  firing = tappedFire = false;
  movementTouch = fireTouch = null;
}
function reportResult(s) {
  if (resultLogged || !scopedRun || !started) return;
  resultLogged = true;
  if (s.result !== 'quit') palcade.world.analytics.logOnboardingFunnelStep(3,'Finished a run');
  palcade.world.analytics.reportResult({outcome:s.result === 'loss' ? 'lose' : s.result,stage:s.stage+1,score:s.score});
  if (s.result === 'quit') return;
  savedScore = s.score;
  void submitScore();
}
async function submitScore() {
  if (savedScore == null) return;
  const score = savedScore;
  scoreNotice = '';
  renderState();
  try { await palcade.gameservice.scores.submit(score); }
  catch (e) {
    logError(e);
    if (savedScore === score) { scoreNotice = 'scoreFail'; renderState(); }
  }
}
function stateChanged(next) {
  if (!next) return;
  const previousPhase = state?.phase;
  const chapterChanged = state?.run === next.run && state.stage !== next.stage;
  const allyChanged = state?.allyId !== next.allyId;
  const relevant = !state || ['phase','host','hp','maxHp','stage','wave','score','run','result'].some(key=>state[key] !== next[key]);
  // Play from the authoritative transition so result and effect packet order cannot mute the last boss.
  const finalBossCleared = previousPhase !== 'result' && next.phase === 'result' && next.result === 'win';
  if (started && state?.run === next.run && (chapterChanged || finalBossCleared)) {
    cue('bossPop');
    if (chapterChanged) cue('stageClear');
  }
  state = next;
  if (chapterChanged && started) dissolve();
  if (allyChanged) refreshNames();
  const me = room?.me.id;
  if (next.players[me]?.[7] && withdrawnRun !== next.run && started) {
    withdrawnRun = next.run;
    reportResult({...next,result:'quit'});
    finishView('quit');
    renderState();
    return;
  }
  if (!started && (busy || resumeOnTitle) || (awaitingBegin && next.run === pendingRun)) {
    renderState();
    return;
  }
  if (activeRound() && !started && !starting && !awaitingBegin && isHost() && privateRound() && !$('titleScreen').hidden) {
    renderState();
    return;
  }
  if (activeRound() && withdrawnRun !== next.run) {
    if (lastRun !== next.run) {
      lastRun = next.run;
      clearBegin();
      resultLogged = false;
      scoreNotice = '';
      savedScore = null;
      clearTimeout(resultTimer);
      stepPosition = null;
      stepDistance = stepAt = 0;
      clearScene();
      noticeUntil = instantShotAt = 0;
      funnelId = crypto.randomUUID();
      funnelWave = 0;
      if ($('results').open) dissolve();
      $('results').close();
      $('ranking').close();
      $('help').close();
    }
    if (!started && !starting) {
      scopedRun = true;
      void beginGuest();
    } else if (started) { showArena(); reportWave(); }
  }
  if (next.phase === 'result' && previousPhase !== 'result' && lastRun === next.run && started) {
    reportResult(next);
    finishView(next.result);
  }
  if (relevant) renderState();
}
function finishView(outcome) {
  clearInput();
  $('paused').close();
  if (outcome !== 'win') cue(outcome);
  started = scopedRun = false;
  $('menu').hidden = true;
  if (outcome === 'win') {
    const run = state.run;
    resultTimer = setTimeout(()=>{
      if (state?.run !== run || started || $('arena').hidden) return;
      cue('win');
      open($('results'));
    },1150);
    impact({kind:'win',x:480,y:320});
  } else open($('results'));
}
function reportWave() {
  const step = state.stage * 4 + state.wave + 1;
  if (step <= funnelWave) return;
  funnelWave = step;
  palcade.world.analytics.logFunnelStep('Defense waves',funnelId,step,'Wave ' + step);
}
function showArena() {
  $('together').close();
  if ($('arena').hidden) dissolve();
  $('titleScreen').hidden = true;
  $('arena').hidden = false;
  $('menu').hidden = false;
}
async function beginGuest() {
  starting = true;
  try {
    await startService();
    if (state && ['prepare','play'].includes(state.phase)) {
      started = true;
      showArena();
      reportWave();
    } else if (state?.result) {
      started = true;
      reportResult(state);
      finishView(state.result);
    }
  } catch (e) {
    logError(e);
    titleNotice = 'fail';
  } finally { starting = false; renderState(); }
}

async function connect() {
  room = await palcade.room.join();
  disconnected = false;
  refreshNames();
  room.on('state',stateChanged);
  room.on('message',event=>{
    if (event?.type === 'beginRejected' && awaitingBegin) {
      resumeOnTitle = activeRound();
      clearBegin();
      started = scopedRun = false;
      titleNotice = 'startChanged';
      renderState();
      return;
    }
    if (event?.type === 'playtest' && $('consent').checked) {
      playtest.receive(event);
      return;
    }
    if (event?.type !== 'effect' || !started) return;
    const mine = event.playerId === room.me.id;
    if (event.kind === 'shot' && mine) return;
    impact({...event, mine});
    if (!['bossPop', 'stageClear'].includes(event.kind) && (event.kind !== 'playerHit' || mine)) cue(event.kind);
    const key = event.kind === 'pop' && mine ? 'nicePop' : event.kind === 'clear' ? 'waveClear' : event.kind;
    const priorities = { nicePop:1, teamHit:2, pulse:2, waveClear:3, bossStop:4, teamStop:5, fountainHit:6,
      playerHit:7, stageClear:8, bossPop:9 };
    const relevant = (key !== 'playerHit' || mine) && (key !== 'pulse' || event.pushed > 0);
    const time = performance.now();
    if (relevant && priorities[key] && (time >= noticeUntil || priorities[key] > priorities[notice])) {
      notice = key;
      noticeUntil = time + (key === 'playerHit' ? 480 : key === 'nicePop' ? 780 : 1650);
      $('feedback').dataset.tone = ['nicePop','waveClear','bossPop','stageClear','teamStop','teamHit'].includes(key) ? 'praise' : '';
      $('feedback').animate([{opacity:.5},{opacity:1}],{duration:240,easing:'ease-out'});
    }
  });
  const rosterChanged = () => {
    refreshNames();
    if (publicSearch && !started && !starting && !awaitingBegin && activeRound() && hasHumanPartner() && isHost()) {
      resumeOnTitle = true;
    }
    renderState();
  };
  room.on('join',rosterChanged);
  room.on('leave',rosterChanged);
  room.on('disconnected',()=>{
    disconnected = true; clearInput(); titleNotice = 'lost'; renderState();
  });
  room.on('reconnected',()=>{
    disconnected = false; titleNotice = ''; refreshNames(); stateChanged(room.state); renderState();
  });
  room.on('closed',()=>{
    room = state = null;
    publicSearch = startPrepared = false;
    togetherNotice = 'fail';
    resumeOnTitle = false;
    clearBegin();
    disconnected = started = scopedRun = false;
    lastRun = withdrawnRun = null;
    showTitle('fail');
  });
  room.on('error',e=>{ logError(e); disconnected = false; if (awaitingBegin) started = scopedRun = false; clearBegin(); titleNotice = 'fail'; renderState(); });
  syncConsent();
  stateChanged(room.state);
  renderState();
}
function syncConsent() {
  if (!room) return;
  playtest.start();
  room.send({type:'playtest',enabled:$('consent').checked});
}
function showTitle(notice = '') {
  clearTimeout(resultTimer);
  if ($('titleScreen').hidden) dissolve();
  $('paused').close();
  $('results').close();
  $('titleScreen').hidden = false;
  $('arena').hidden = true;
  $('menu').hidden = true;
  titleNotice = notice;
  clearInput();
  renderState();
}
async function findPlayer() {
  if (!ready || busy || publicSearch || disconnected || palcade.roomStart) return;
  unlock();
  busy = publicSearch = true;
  togetherNotice = 'connects';
  renderState();
  try {
    if (!room) {
      // For direct launches, the SDK requires Start before the first join.
      await palcade.gameservice.start();
      startPrepared = true;
      await connect();
    }
    togetherNotice = '';
  } catch (e) {
    logError(e);
    publicSearch = startPrepared = false;
    togetherNotice = 'fail';
  } finally {
    busy = false;
    renderState();
    if (publicSearch && activeRound() && hasHumanPartner()) {
      if (isHost()) resumeOnTitle = true;
      stateChanged(state);
    }
  }
}
async function closeTogether() {
  if (busy) return;
  if (!publicSearch || activeRound() && !privateRound()) {
    $('together').close();
    return;
  }
  busy = true;
  renderState();
  try {
    const previousRoom = room;
    room = state = null;
    publicSearch = startPrepared = disconnected = resumeOnTitle = false;
    lastRun = withdrawnRun = null;
    refreshNames();
    await previousRoom?.leave();
    $('together').close();
  } catch (e) {
    logError(e);
    togetherNotice = 'fail';
  } finally {
    busy = false;
    renderState();
  }
}

async function start(withAlly = false) {
  if (!startEnabled()) return;
  unlock();
  busy = true;
  titleNotice = 'connects';
  scoreNotice = '';
  renderState();
  try {
    if (state?.phase === 'result' && palcade.roomStart && !resumeOnTitle) {
      await palcade.room.replay();
      return;
    }
    await startService();
    if (!room) await connect();
    if (resumeOnTitle && !withAlly && activeRound()) {
      resumeOnTitle = false;
      started = scopedRun = true;
      titleNotice = '';
      stateChanged(state);
      return;
    }
    resumeOnTitle = false;
    if (!isHost() || (activeRound() && !privateRound())) {
      // Keep an existing shared round available through an explicit resume.
      resumeOnTitle = activeRound();
      titleNotice = 'startChanged';
      return;
    }
    started = scopedRun = true;
    awaitingBegin = true;
    pendingRun = state?.run ?? 0;
    beginTimer = setTimeout(()=>{
      clearBegin();
      started = scopedRun = false;
      titleNotice = 'fail';
      renderState();
    },8000);
    titleNotice = '';
    room.send({type:'begin',pace:$('pace').value,withAlly,requirePartner:publicSearch,expectedRun:pendingRun});
  } catch (e) {
    logError(e);
    titleNotice = 'fail';
    scoreNotice = 'fail';
    clearBegin();
    started = scopedRun = false;
  } finally {
    busy = false;
    renderState();
  }
}
function updateSound() {
  unlock();
  sound = toggleAudio();
  renderText();
}
function renderRanks() {
  if (!text) return;
  $('rankStatus').textContent = rankStatus ? t(rankStatus) : '';
  $('rankList').replaceChildren(...ranks.map(entry=>{
    const li = document.createElement('li');
    const name = document.createElement('span');
    const value = document.createElement('span');
    name.textContent = entry.name;
    value.textContent = number(entry.best);
    li.append(name,value);
    return li;
  }));
}
async function leaderboard() {
  cue('ui');
  const fromResults = $('results').open;
  if (fromResults) {
    $('results').close();
    $('ranking').addEventListener('close', () => {
      if (state?.phase === 'result' && !$('arena').hidden) open($('results'));
    }, { once:true });
  }
  open($('ranking'));
  ranks = [];
  rankStatus = 'loading';
  renderRanks();
  try {
    ranks = await palcade.gameservice.scores.top(10);
    rankStatus = ranks.length ? '' : 'empty';
  } catch (e) { logError(e); rankStatus = 'fail'; }
  renderRanks();
}

function pause() {
  if (!started || $('arena').hidden) return;
  clearInput();
  if ($('paused').open) $('paused').close();
  else open($('paused'));
}
function boardPoint(event) {
  const box = $('board').getBoundingClientRect();
  return {x:(event.clientX-box.left)*960/box.width,y:(event.clientY-box.top)*640/box.height};
}
function setupInput() {
  document.addEventListener('pointerdown',unlock,{once:true});
  document.addEventListener('keydown',unlock,{once:true});
  window.addEventListener('keydown',event=>{
    if (event.code === 'KeyM' && !event.repeat) updateSound();
    if (event.code === 'Escape' && started && !event.repeat && !$('paused').open) { pause(); event.preventDefault(); }
    if (started && !$('paused').open && event.target.tagName !== 'SELECT') {
      const controls = ['KeyW','KeyA','KeyS','KeyD','ArrowLeft','ArrowUp','ArrowRight','ArrowDown'];
      if (controls.includes(event.code)) { inputDevice = 'keys'; keys.add(event.code); event.preventDefault(); }
    }
  });
  window.addEventListener('keyup',e=>keys.delete(e.code));
  window.addEventListener('blur',()=>{ clearInput(); if (!$('paused').open) pause(); });
  const canvas = document.querySelector('canvas');
  canvas.addEventListener('contextmenu',e=>e.preventDefault());
  canvas.addEventListener('pointerdown',e=>{
    if (!e.isPrimary && e.pointerType !== 'touch') return;
    const p = boardPoint(e);
    if (e.pointerType === 'touch') {
      inputDevice = 'touch';
      if (p.x < 480) {
        if (movementTouch) return;
        movementTouch = {id:e.pointerId,start:p,current:p};
      } else {
        if (fireTouch != null) return;
        fireTouch = e.pointerId;
        aimDevice = 'pointer';
        pointer = p;
        firing = tappedFire = true;
      }
    } else {
      if (e.button !== 0) return;
      inputDevice = 'keys';
      aimDevice = 'pointer';
      pointer = p;
      firing = tappedFire = true;
    }
    canvas.setPointerCapture(e.pointerId);
  });
  canvas.addEventListener('pointermove',e=>{
    const p = boardPoint(e);
    if (e.pointerType !== 'touch' || fireTouch === e.pointerId) { pointer = p; aimDevice = 'pointer'; }
    if (movementTouch?.id === e.pointerId) movementTouch.current = p;
  });
  function release(e) {
    if (movementTouch?.id === e.pointerId) movementTouch = null;
    if (e.pointerType !== 'touch' || fireTouch === e.pointerId) {
      firing = false;
      fireTouch = null;
    }
  }
  for (const event of ['pointerup','pointercancel','lostpointercapture']) canvas.addEventListener(event,release);
}

function frame(time) {
  requestAnimationFrame(frame);
  const pad = findPad();
  if (pad) {
    const a = pad.buttons[0]?.pressed;
    if (a && !padA) {
      if ($('paused').open) $('paused').close();
      else if ($('results').open && !$('ranking').open) void start(Boolean(state?.allyId));
      else if ($('together').open) {
        if (document.activeElement?.tagName === 'BUTTON') document.activeElement.click();
      } else if (!$('help').open && !$('ranking').open && !$('titleScreen').hidden) void start(document.activeElement === $('startAlly'));
    }
    padA = a;
    const menu = pad.buttons[9]?.pressed;
    if (menu && !padMenu) pause();
    padMenu = menu;
  } else {
    padA = padMenu = false;
    if (inputDevice === 'pad') { inputDevice = 'keys'; aimDevice = 'pointer'; }
  }
  if ($('arena').hidden || !state) return;
  const me = room?.me.id;
  const player = state.players[me];
  const usingStick = !!pad && Math.hypot(pad.axes[2] ?? 0,pad.axes[3] ?? 0) > .22;
  if (usingStick) { aimDevice = 'pad'; inputDevice = 'pad'; }
  if (player && pointer && aimDevice === 'pointer') aim = Math.atan2(pointer.y-player[1],pointer.x-player[0]);
  if (usingStick) aim = Math.atan2(pad.axes[3],pad.axes[2]);
  const aimPointer = aimDevice === 'pad' && player ? {x:player[0]+Math.cos(aim)*90,y:player[1]+Math.sin(aim)*90} : pointer;
  const now = room.serverNow();
  footsteps(player,time);
  draw(state,time,me,aimPointer,names,now);
  const bubble = state.pulseAt ? t('bubbleCast') : state.pulseReadyAt > now
    ? t('bubbleWait',{seconds:Math.ceil((state.pulseReadyAt-now)/1000)}) : t('bubbleReady');
  const team = Object.values(state.players).filter(p=>!p[7]).length > 1;
  const hostPlayer = state.players[state.host];
  const coach = state.tutorial
    ? player?.[5] && player[6]
      ? (hostPlayer && (!hostPlayer[5] || !hostPlayer[6]) ? 'practiceWait' : state.practiceAiWaiting ? 'practiceAllyWait' : 'practiceShoot')
      : inputDevice === 'pad' ? 'practicePad' : inputDevice === 'touch' ? 'practiceTouch' : 'practiceKeys'
    : state.wave === 3 ? (team ? 'bossTeam' : 'bossCoach')
    : state.stage === 0 && state.wave === 1 ? (team ? 'lanesTeam' : 'lanes') : 'priority';
  if ($('bubble').textContent !== bubble) $('bubble').textContent = bubble;
  const hint = t(coach);
  if ($('coach').textContent !== hint) $('coach').textContent = hint;
  const visibleNotice = (started || state.result === 'win' && !$('results').open) && noticeUntil > time;
  $('feedback').hidden = !visibleNotice;
  if (visibleNotice && $('feedback').textContent !== t(notice)) $('feedback').textContent = t(notice);
  if (state.phase === 'prepare' && !disconnected) {
    const seconds = Math.max(1,Math.ceil((state.until-room.serverNow())/1000));
    const detail = $('wave').textContent + ' · ' + t('readyWave') + ' ' + seconds;
    if ($('bannerDetail').textContent !== detail) $('bannerDetail').textContent = detail;
  }
  if (!player || !started || disconnected || time-lastInput < 40) return;
  lastInput = time;
  const press = (...codes) => Number(codes.some(code=>keys.has(code)));
  let x = press('KeyD','ArrowRight') - press('KeyA','ArrowLeft');
  let y = press('KeyS','ArrowDown') - press('KeyW','ArrowUp');
  if (movementTouch) {
    x = (movementTouch.current.x-movementTouch.start.x)/60;
    y = (movementTouch.current.y-movementTouch.start.y)/60;
  }
  if (pad && Math.hypot(pad.axes[0] ?? 0,pad.axes[1] ?? 0) > .2) { x = pad.axes[0]; y = pad.axes[1]; }
  const fire = !$('paused').open && (firing || tappedFire || (pad?.buttons[7]?.value ?? 0) > .15);
  if (state.phase === 'play' || !firing) tappedFire = false;
  if ($('paused').open) x = y = 0;
  if (fire && state.phase === 'play' && player[4] <= now && time >= instantShotAt) {
    instantShotAt = time + 145;
    impact({kind:'shot', x:player[0]+Math.cos(aim)*23, y:player[1]+Math.sin(aim)*23});
    cue('shot');
  }
  if (!fire) instantShotAt = 0;
  if (!movementLogged && (x || y)) {
    movementLogged = true;
    palcade.world.analytics.logOnboardingFunnelStep(2,'Moved');
  }
  room.send({type:'input',x,y,angle:aim,fire},{lossy:true});
}

async function boot() {
  palcade = await Palcade.init({ startScreen:true });
  text = await palcade.i18n.create({messages});
  playtest = createPlaytest(palcade, renderState, logError);
  void playtest.load();
  $('consent').onchange = syncConsent;
  $('playtestExport').onclick = () => playtest.download();
  text.onChange(renderText);
  $('language').onchange = e=>text.setLocale(e.target.value);
  $('language').hidden = $('sound').hidden = $('helpButton').hidden = $('rankButton').hidden = false;
  $('sound').onclick = updateSound;
  $('menu').onclick = pause;
  $('quitRun').onclick = () => {
    if (started && !disconnected) room.send({type:'quit'});
  };
  $('resume').onclick = ()=>$('paused').close();
  $('start').onclick = ()=>void start();
  $('playTogether').onclick = () => {
    togetherNotice = '';
    if (titleNotice === 'fail') titleNotice = '';
    renderState();
    open($('together'));
  };
  $('findPlayer').onclick = findPlayer;
  $('closeTogether').onclick = closeTogether;
  $('together').addEventListener('cancel', e => { e.preventDefault(); void closeTogether(); });
  $('startTogether').onclick = () => void start();
  $('startAlly').onclick = ()=>void start(true);
  $('replay').onclick = ()=>void start(Boolean(state?.allyId));
  $('helpButton').onclick = ()=>{ cue('ui'); open($('help')); };
  $('rankButton').onclick = $('resultRank').onclick = leaderboard;
  $('retryScore').onclick = submitScore;
  $('back').onclick = ()=>showTitle();
  $('results').addEventListener('cancel',e=>e.preventDefault());
  $('invite').onclick = async ()=>{
    try { await palcade.social.invite(); }
    catch (e) { logError(e); togetherNotice = 'inviteFailed'; renderState(); }
  };
  $('bot').onclick = async ()=>{
    botBusy = true;
    renderState();
    try {
      const bot = room.players.find(p=>p.kind === 'bot');
      if (bot) await palcade.gameservice.bot.remove(bot.id);
      else await palcade.gameservice.bot.create();
    } catch (e) { logError(e); titleNotice = 'fail'; }
    finally { botBusy = false; renderState(); }
  };
  renderText();
  setupInput();
  requestAnimationFrame(frame);
  const assets = Promise.all([loadScene(),preloadAudio()]);
  const titlePaint = new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
  await titlePaint;
  await palcade.ready();
  palcade.world.analytics.logOnboardingFunnelStep(1,'Loaded');
  await Promise.all([assets,palcade.roomStart ? connect() : Promise.resolve()]);
  ready = true;
  if (!disconnected) titleNotice = '';
  renderState();
}
boot().catch(e=>{
  logError(e);
  $('titleNotice').textContent = text ? t('fatal') : messages.ja.fatal + ' / ' + messages.en.fatal;
});
