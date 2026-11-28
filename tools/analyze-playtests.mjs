import { readFile } from 'node:fs/promises';

const paths = process.argv.slice(2);
if (!paths.length) throw Error('Usage: node tools/analyze-playtests.mjs report.json [report.json …]');
const sessions = new Map();
const outcomes = ['win', 'loss', 'quit', 'host_ended', 'unconfirmed'];
for (const path of paths) {
  const run = JSON.parse(await readFile(path, 'utf8'));
  if (run.schemaVersion !== 1 || typeof run.sessionId !== 'string' ||
      !Array.isArray(run.waves) || !Array.isArray(run.seats) || !Array.isArray(run.impacts) ||
      !outcomes.includes(run.outcome)) throw Error('Invalid playtest report: ' + path);
  const previous = sessions.get(run.sessionId);
  if (!previous || run.elapsedMs > previous.elapsedMs ||
      (run.elapsedMs === previous.elapsedMs && previous.outcome === 'unconfirmed')) sessions.set(run.sessionId, run);
}

const cohorts = new Map();
for (const run of sessions.values()) {
  const key = JSON.stringify([run.revision ?? null, run.rulesVersion, run.difficulty, [...run.seats].sort()]);
  const group = cohorts.get(key) ?? [];
  group.push(run);
  cohorts.set(key, group);
}
const groups = [];
for (const [key, runs] of cohorts) {
  const [revision, rulesVersion, difficulty, seats] = JSON.parse(key);
  const counts = Object.fromEntries(outcomes.map(outcome => [outcome, 0]));
  const waves = {};
  const impactGrid = {};
  let droppedImpacts = 0;
  for (const run of runs) {
    counts[run.outcome]++;
    droppedImpacts += run.droppedImpacts;
    for (const wave of run.waves) {
      const key = wave.stage + ':' + wave.wave;
      const target = waves[key] ??= { reached: 0, cleared: 0, losses: 0, quits: 0, unconfirmed: 0,
        shots: 0, hits: 0, movedMs: 0, completedMs: 0, timedClears: 0, chargeWarnings: 0, teamStops: 0 };
      target.reached++;
      if (wave.clearedMs != null) {
        target.cleared++;
        if (wave.startedMs != null) {
          target.completedMs += wave.clearedMs - wave.startedMs;
          target.timedClears++;
        }
      }
      if (wave === run.waves.at(-1)) {
        if (run.outcome === 'loss') target.losses++;
        if (run.outcome === 'quit') target.quits++;
        if (run.outcome === 'unconfirmed') target.unconfirmed++;
      }
      for (const field of ['shots', 'hits', 'movedMs', 'chargeWarnings', 'teamStops']) target[field] += wave[field] ?? 0;
    }
    for (const hit of run.impacts) {
      const cell = [hit.stage, hit.wave, hit.kind, hit.enemy, Math.floor(hit.x/80), Math.floor(hit.y/80)].join(':');
      impactGrid[cell] = (impactGrid[cell] ?? 0) + 1;
    }
  }
  const firstInputs = field => runs.map(run=>run[field]).filter(value=>typeof value === 'number').sort((a,b)=>a-b);
  groups.push({ revision, rulesVersion, difficulty, seats, reports: runs.length,
    observedRounds: new Set(runs.map(run=>run.roundId ?? run.sessionId)).size,
    testers: new Set(runs.map(run=>run.testerId)).size, outcomes: counts, droppedImpacts,
    firstMoveMs: firstInputs('firstMoveMs'), firstShotMs: firstInputs('firstShotMs'), waves, impactGrid });
}
console.log(JSON.stringify({ schemaVersion: 1, unit: 'player_run', impactCellPx: 80, groups }, null, 2));
