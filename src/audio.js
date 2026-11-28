let context, master, music, effects, buffers, active = true, trackStarted = false;
const clips = {};
let lastPulseHit = -Infinity, lastPop = -Infinity;
const cues = {
  shot: [560,310,.075,.025], hit: [640,390,.1,.04], playerHit: [260,145,.26,.08], fountainHit: [345,172,.32,.095],
  pulseWindup: [410,770,.48,.028], pulseHit: [360,570,.17,.031],
  bossWindup: [200,335,.53,.06], bossDash: [630,207,.26,.08],
  teamHit: [660,990,.17,.047], bossWarpWarning: [285,500,.33,.04], bossWarpIn: [360,880,.29,.065],
  teamStop: [525,1050,.39,.088], bossStop: [360,740,.26,.075],
  quit: [392,294,.31,.045],
  clear: [662,1020,.23,.036], pulse: [260,680,.35,.065], ui: [450,680,.1,.035],
  loss: [470,210,.52,.06],
};

export function preloadAudio() {
  buffers = Promise.all(['music','pop','step'].map(async name => {
    const response = await fetch('./assets/' + name + '.mp3');
    if (!response.ok) throw Error('Audio asset unavailable: ' + name);
    return [name, await response.arrayBuffer()];
  }));
  return buffers;
}

export async function unlockAudio() {
  if (!context) {
    context = new AudioContext();
    master = context.createGain();
    master.gain.value = active ? 1 : 0;
    master.connect(context.destination);
    music = context.createGain();
    music.gain.value = .76;
    music.connect(master);
    effects = context.createGain();
    effects.connect(master);
  }
  await context.resume();
  if (trackStarted) return;
  trackStarted = true;
  for (const [name, data] of await buffers) clips[name] = await context.decodeAudioData(data);
  const buffer = clips.music, fade = 1.5;
  function cycle(at) {
    const source = context.createBufferSource(), gain = context.createGain();
    source.buffer = buffer;
    source.connect(gain).connect(music);
    gain.gain.setValueAtTime(0,at);
    gain.gain.linearRampToValueAtTime(1,at+fade);
    gain.gain.setValueAtTime(1,at+buffer.duration-fade);
    gain.gain.linearRampToValueAtTime(0,at+buffer.duration);
    source.start(at);
    const next = at + buffer.duration - fade;
    setTimeout(()=>cycle(Math.max(context.currentTime,next)), Math.max(10,(next-context.currentTime-.3)*1000));
  }
  cycle(context.currentTime);
}

export function toggleAudio() {
  active = !active;
  master?.gain.setTargetAtTime(active ? 1 : 0,context.currentTime,.06);
  return active;
}

// Staggered attacks give the celesta melody room over the harp chord.
const fanfares = {
  bossPop: [[72,.04],[76,.19],[79,.34],[84,.51],[55,.51],[60,.57],[67,.63]],
  stageClear: [[69,1.15],[74,1.30],[78,1.45],[81,1.62],[50,1.62],[57,1.68],[66,1.74]],
  win: [[67,0],[71,.15],[74,.30],[79,.46],[81,.76],[83,.94],[86,1.16],
    [55,.46],[62,.52],[67,.58],[55,1.16],[62,1.22],[71,1.28],[79,1.34]]
};

function fanfare(notes, at, emphasis) {
  for (const [pitch, delay] of notes) {
    const start = at + delay;
    const hz = 440 * 2 ** ((pitch - 69) / 12);
    for (const [ratio, peak, length] of [[1,.083,.54],[2.01,.023,.19],[3,.007,.085]]) {
      const osc = context.createOscillator(), gain = context.createGain();
      osc.frequency.value = hz * ratio;
      gain.gain.setValueAtTime(.0001,start);
      gain.gain.exponentialRampToValueAtTime(peak * emphasis,start+.011);
      gain.gain.exponentialRampToValueAtTime(.0001,start+length);
      osc.connect(gain).connect(master);
      osc.start(start); osc.stop(start+length);
    }
  }
}

export function cue(kind) {
  if (!context || context.state !== 'running') return;
  if (!cues[kind] && !fanfares[kind] && kind !== 'pop' && kind !== 'step') return;
  const at = context.currentTime;
  if (kind === 'pulseHit' && at - lastPulseHit < .105) return;
  if (kind === 'pulseHit') lastPulseHit = at;
  if (fanfares[kind]) {
    const boss = kind === 'bossPop';
    const until = at + (boss ? 1.15 : 2.35);
    for (const [channel, bed, ducked] of [[music, .76, .14], [effects, 1, .28]]) {
      channel.gain.cancelScheduledValues(at);
      channel.gain.setTargetAtTime(ducked, at, .035);
      channel.gain.setTargetAtTime(bed, until, .32);
    }
    fanfare(fanfares[kind], at, boss ? 2.2 : 1.45);
    return;
  }
  if (kind === 'pop' && at - lastPop < .075) return;
  if (kind === 'pop') lastPop = at;
  const gain = context.createGain();
  gain.connect(effects);
  if (clips[kind] && (kind === 'pop' || kind === 'step')) {
    const source = context.createBufferSource();
    source.buffer = clips[kind];
    source.playbackRate.value = .90 + Math.random()*.25;
    gain.gain.value = kind === 'step' ? .26 : .39;
    source.connect(gain);
    source.start();
    return;
  }
  if (!cues[kind]) return;
  const [from,to,length,level] = cues[kind];
  const osc = context.createOscillator();
  osc.type = kind === 'playerHit' || kind === 'fountainHit' ? 'triangle' : 'sine';
  osc.frequency.setValueAtTime(from,at);
  osc.frequency.exponentialRampToValueAtTime(to,at+length);
  gain.gain.setValueAtTime(.001,at);
  gain.gain.exponentialRampToValueAtTime(level,at+.013);
  gain.gain.exponentialRampToValueAtTime(.0001,at+length);
  osc.connect(gain);
  osc.start(at);
  osc.stop(at+length);
}
