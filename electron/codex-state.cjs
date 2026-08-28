const COMPLETE_DISPLAY_MS = 2000
const RUNNING_IDLE_AFTER_MS = 5 * 60 * 1000
const IDLE_INACTIVE_AFTER_MS = 5 * 60 * 1000

function freshCodexSnapshot(schemaVersion, now = Date.now()) {
  return {
    schema_version: schemaVersion,
    aggregate_state: 'off',
    updated_at: now,
    last_event: 'AppStart',
    last_payload: {},
    tasks: {},
  }
}

function resolveTimedCodexState(snapshot, now = Date.now()) {
  const updatedAt = Number(snapshot.updated_at) || now
  const age = now - updatedAt
  const idleDelay = snapshot.aggregate_state === 'complete'
    ? COMPLETE_DISPLAY_MS
    : snapshot.aggregate_state === 'running'
      ? RUNNING_IDLE_AFTER_MS
      : 0
  const idleAt = updatedAt + idleDelay
  const becomesIdle = idleDelay > 0 && age >= idleDelay
  const inactiveAt = idleAt + IDLE_INACTIVE_AFTER_MS
  const becomesInactive = (snapshot.aggregate_state === 'idle' || becomesIdle)
    && now >= inactiveAt
  const kind = becomesInactive ? 'off' : becomesIdle ? 'idle' : (snapshot.aggregate_state || 'off')
  const transitionAt = becomesInactive ? inactiveAt : becomesIdle ? idleAt : updatedAt

  return {
    kind,
    payload: snapshot.last_payload || {},
    eventName: becomesInactive ? 'InactiveTimeout' : becomesIdle ? 'IdleTimeout' : (snapshot.last_event || ''),
    receivedAt: new Date(transitionAt).toISOString(),
  }
}

module.exports = {
  COMPLETE_DISPLAY_MS,
  RUNNING_IDLE_AFTER_MS,
  IDLE_INACTIVE_AFTER_MS,
  freshCodexSnapshot,
  resolveTimedCodexState,
}
