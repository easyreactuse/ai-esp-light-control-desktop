const assert = require('node:assert/strict')
const test = require('node:test')
const {
  COMPLETE_DISPLAY_MS,
  RUNNING_IDLE_AFTER_MS,
  IDLE_INACTIVE_AFTER_MS,
  freshCodexSnapshot,
  resolveTimedCodexState,
} = require('./codex-state.cjs')

const start = Date.parse('2026-08-26T00:00:00.000Z')

function snapshot(aggregateState, updatedAt = start) {
  return {
    aggregate_state: aggregateState,
    updated_at: updatedAt,
    last_event: 'TestEvent',
    last_payload: { value: 1 },
  }
}

test('a new desktop run starts without persisted Codex sessions', () => {
  assert.deepEqual(freshCodexSnapshot(8, start), {
    schema_version: 8,
    aggregate_state: 'off',
    updated_at: start,
    last_event: 'AppStart',
    last_payload: {},
    tasks: {},
  })
})

test('idle becomes inactive after five minutes without activity', () => {
  assert.equal(resolveTimedCodexState(snapshot('idle'), start + IDLE_INACTIVE_AFTER_MS - 1).kind, 'idle')

  const state = resolveTimedCodexState(snapshot('idle'), start + IDLE_INACTIVE_AFTER_MS)
  assert.equal(state.kind, 'off')
  assert.equal(state.eventName, 'InactiveTimeout')
  assert.equal(state.receivedAt, '2026-08-26T00:05:00.000Z')
})

test('completion becomes idle briefly before the inactivity timeout', () => {
  assert.equal(resolveTimedCodexState(snapshot('complete'), start + COMPLETE_DISPLAY_MS - 1).kind, 'complete')
  assert.equal(resolveTimedCodexState(snapshot('complete'), start + COMPLETE_DISPLAY_MS).kind, 'idle')
  assert.equal(resolveTimedCodexState(snapshot('complete'), start + COMPLETE_DISPLAY_MS + IDLE_INACTIVE_AFTER_MS).kind, 'off')
})

test('stale running state becomes idle, then inactive five minutes later', () => {
  assert.equal(resolveTimedCodexState(snapshot('running'), start + RUNNING_IDLE_AFTER_MS).kind, 'idle')
  assert.equal(resolveTimedCodexState(snapshot('running'), start + RUNNING_IDLE_AFTER_MS + IDLE_INACTIVE_AFTER_MS).kind, 'off')
})

test('new activity resets the idle inactivity timer', () => {
  const refreshedAt = start + IDLE_INACTIVE_AFTER_MS - 1000
  const state = resolveTimedCodexState(snapshot('idle', refreshedAt), start + IDLE_INACTIVE_AFTER_MS)
  assert.equal(state.kind, 'idle')
})
