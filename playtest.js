// Each player keeps one opt-in report in their own Palcade save.
const key = 'playtest.latest.v1';
export function createPlaytest(palcade, onChange, onError) {
  const save = palcade.gameservice.save;
  let latest, activeId, lastRun, lastSavedAt = -Infinity, pending = Promise.resolve();
  let testerId = crypto.randomUUID();
  const load = async () => {
    try {
      const previous = await save.get(key);
      if (previous?.schemaVersion === 1) {
        testerId = previous.testerId;
        if (!latest) latest = previous;
      }
      onChange();
    } catch (e) { onError(e); }
  };
  function start() {
    activeId = crypto.randomUUID();
    lastSavedAt = -Infinity;
  }
  function receive(snapshot) {
    if (!activeId || (lastRun != null && lastRun !== snapshot.run)) start();
    lastRun = snapshot.run;
    const { type, run, ...data } = snapshot;
    latest = { schemaVersion: 1, revision: palcade.world.revisionId, testerId, sessionId: activeId, ...data };
    if (data.elapsedMs - lastSavedAt >= 15000 || data.outcome !== 'unconfirmed') {
      lastSavedAt = data.elapsedMs;
      const report = latest;
      pending = pending.then(() => save.set(key, report)).catch(onError);
    }
    onChange();
  }
  function download() {
    if (!latest) return;
    const blob = new Blob([JSON.stringify(latest, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = 'fountain-playtest-' + latest.sessionId + '.json';
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  return { load, start, receive, download, get available() { return !!latest; } };
}
