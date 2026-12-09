const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { spawnSync } = require('node:child_process')
const test = require('node:test')

const hookPath = path.join(__dirname, 'codex-hook.cjs')

function makeDataDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'codex-light-hook-'))
}

function runHook(dataDir, eventName, sessionId) {
  return runHookWithPayload(dataDir, eventName, { session_id: sessionId, cwd: '/tmp/workspace' })
}

function persistentTranscript(dataDir, name = 'rollout.jsonl') {
  const transcriptPath = path.join(dataDir, name)
  fs.writeFileSync(transcriptPath, '')
  return transcriptPath
}

function runHookWithPayload(dataDir, eventName, payload) {
  const result = spawnSync(process.execPath, [hookPath, eventName], {
    input: JSON.stringify({ hook_event_name: eventName, ...payload }),
    encoding: 'utf8',
    env: { ...process.env, CODEX_BLE_LIGHT_DATA_DIR: dataDir },
  })
  assert.equal(result.status, 0, result.stderr)
  return result.stdout
}

function runAntigravityHookWithPayload(dataDir, eventName, payload) {
  const result = spawnSync(process.execPath, [hookPath, eventName], {
    input: JSON.stringify({ hookEventName: eventName, ...payload }),
    encoding: 'utf8',
    env: { ...process.env, CODEX_BLE_LIGHT_DATA_DIR: dataDir },
  })
  assert.equal(result.status, 0, result.stderr)
  return result.stdout
}

test('an untracked SessionEnd preserves the current aggregate state', () => {
  const dataDir = makeDataDir()
  const statePath = path.join(dataDir, 'state.json')
  const original = `${JSON.stringify({
    schema_version: 8,
    aggregate_state: 'waiting',
    updated_at: Date.now(),
    last_event: 'PreToolUse',
    last_payload: { session_id: 'current-task' },
    tasks: {
      'current-task': { state: 'waiting', event: 'PreToolUse', workspace: '/tmp/workspace', updated_at: Date.now() },
    },
  }, null, 2)}\n`
  fs.writeFileSync(statePath, original)

  runHook(dataDir, 'SessionEnd', 'old-task')

  assert.equal(fs.readFileSync(statePath, 'utf8'), original)
  assert.match(fs.readFileSync(path.join(dataDir, 'hook.log'), 'utf8'), /ignored=untracked/)
})

test('a tracked SessionEnd removes that task and turns an empty aggregate off', () => {
  const dataDir = makeDataDir()
  fs.writeFileSync(path.join(dataDir, 'state.json'), `${JSON.stringify({
    schema_version: 8,
    aggregate_state: 'complete',
    updated_at: Date.now(),
    last_event: 'Stop',
    last_payload: { session_id: 'current-task' },
    tasks: {
      'current-task': { state: 'complete', event: 'Stop', workspace: '/tmp/workspace', updated_at: Date.now() },
    },
  })}\n`)

  runHook(dataDir, 'SessionEnd', 'current-task')

  const state = JSON.parse(fs.readFileSync(path.join(dataDir, 'state.json'), 'utf8'))
  assert.equal(state.aggregate_state, 'off')
  assert.deepEqual(state.tasks, {})
})

test('opening Codex without a prompt is idle and removes stale running tasks', () => {
  const dataDir = makeDataDir()
  const statePath = path.join(dataDir, 'state.json')
  fs.writeFileSync(statePath, `${JSON.stringify({
    schema_version: 8,
    aggregate_state: 'running',
    updated_at: Date.now() - 5 * 60 * 1000,
    last_event: 'PreToolUse',
    last_payload: { session_id: 'stale-task' },
    tasks: {
      'stale-task': { state: 'running', event: 'PreToolUse', workspace: '/tmp/workspace', updated_at: Date.now() - 5 * 60 * 1000 },
    },
  })}\n`)

  runHookWithPayload(dataDir, 'SessionStart', {
    session_id: 'new-session',
    cwd: '/tmp/workspace',
    transcript_path: persistentTranscript(dataDir),
  })

  const state = JSON.parse(fs.readFileSync(statePath, 'utf8'))
  assert.equal(state.aggregate_state, 'idle')
  assert.deepEqual(state.tasks, {
    'new-session': { state: 'idle', event: 'SessionStart', workspace: '/tmp/workspace', updated_at: state.tasks['new-session'].updated_at },
  })
})

test('a compact SessionStart keeps an active turn running', () => {
  const dataDir = makeDataDir()

  runHookWithPayload(dataDir, 'SessionStart', {
    session_id: 'active-session',
    cwd: '/tmp/workspace',
    source: 'compact',
    transcript_path: persistentTranscript(dataDir),
  })

  const state = JSON.parse(fs.readFileSync(path.join(dataDir, 'state.json'), 'utf8'))
  assert.equal(state.aggregate_state, 'running')
  assert.equal(state.tasks['active-session'].state, 'running')
})

test('a transient background session never changes the visible state', () => {
  const dataDir = makeDataDir()

  runHookWithPayload(dataDir, 'SessionStart', { session_id: 'ambient-suggestion', cwd: '/tmp/workspace' })
  runHook(dataDir, 'UserPromptSubmit', 'ambient-suggestion')
  runHook(dataDir, 'PreToolUse', 'ambient-suggestion')
  runHook(dataDir, 'PostToolUse', 'ambient-suggestion')

  let state = JSON.parse(fs.readFileSync(path.join(dataDir, 'state.json'), 'utf8'))
  assert.equal(state.aggregate_state, 'off')
  assert.deepEqual(state.tasks, {})
  assert.ok(state.ignored_sessions['ambient-suggestion'])

  runHook(dataDir, 'Stop', 'ambient-suggestion')
  state = JSON.parse(fs.readFileSync(path.join(dataDir, 'state.json'), 'utf8'))
  assert.equal(state.aggregate_state, 'off')
  assert.deepEqual(state.ignored_sessions, {})
  assert.match(fs.readFileSync(path.join(dataDir, 'hook.log'), 'utf8'), /ignored=transient/)
})

test('an ignored session is promoted when a persistent transcript appears', () => {
  const dataDir = makeDataDir()
  runHookWithPayload(dataDir, 'SessionStart', { session_id: 'real-task', cwd: '/tmp/workspace' })

  runHookWithPayload(dataDir, 'UserPromptSubmit', {
    session_id: 'real-task',
    cwd: '/tmp/workspace',
    transcript_path: persistentTranscript(dataDir),
  })

  const state = JSON.parse(fs.readFileSync(path.join(dataDir, 'state.json'), 'utf8'))
  assert.equal(state.aggregate_state, 'running')
  assert.equal(state.tasks['real-task'].state, 'running')
  assert.deepEqual(state.ignored_sessions, {})
})

test('lifecycle events map to the expanded Codex states', () => {
  const cases = [
    ['UserPromptSubmit', {}, 'running'],
    ['PreToolUse', {}, 'waiting'],
    ['PostToolUse', {}, 'running'],
    ['PermissionRequest', {}, 'confirmation'],
    ['PostToolUseFailure', {}, 'warning'],
    ['PostToolUse', { tool_response: { is_error: true } }, 'warning'],
    ['Stop', {}, 'complete'],
    ['Stop', { success: false }, 'blocked'],
    ['SessionEnd', { reason: 'failed' }, 'blocked'],
  ]

  for (const [eventName, payload, expected] of cases) {
    const dataDir = makeDataDir()
    runHookWithPayload(dataDir, eventName, { session_id: 'task', cwd: '/tmp/workspace', ...payload })
    const state = JSON.parse(fs.readFileSync(path.join(dataDir, 'state.json'), 'utf8'))
    assert.equal(state.aggregate_state, expected, eventName)
    assert.equal(state.tasks.task.state, expected, eventName)
  }
})

test('a blocking state takes precedence over other active tasks', () => {
  const dataDir = makeDataDir()
  runHook(dataDir, 'UserPromptSubmit', 'running-task')
  runHookWithPayload(dataDir, 'Stop', { session_id: 'blocked-task', cwd: '/tmp/workspace', status: 'failed' })

  const state = JSON.parse(fs.readFileSync(path.join(dataDir, 'state.json'), 'utf8'))
  assert.equal(state.aggregate_state, 'blocked')
})

test('Antigravity camelCase lifecycle events map to the expected states and return valid contracts', () => {
  const dataDir = makeDataDir()
  const transcriptPath = persistentTranscript(dataDir, 'transcript.jsonl')

  let stdout = runAntigravityHookWithPayload(dataDir, 'SessionStart', {
    conversationId: 'agy-1',
    workspacePaths: ['/tmp/agy-workspace'],
    transcriptPath,
  })
  assert.deepEqual(JSON.parse(stdout), {})
  let state = JSON.parse(fs.readFileSync(path.join(dataDir, 'state.json'), 'utf8'))
  assert.equal(state.aggregate_state, 'idle')
  assert.equal(state.tasks['agy-1'].workspace, '/tmp/agy-workspace')

  stdout = runAntigravityHookWithPayload(dataDir, 'PreInvocation', {
    conversationId: 'agy-1',
    cwd: '/tmp/agy-workspace',
    transcriptPath,
  })
  assert.deepEqual(JSON.parse(stdout), {})
  state = JSON.parse(fs.readFileSync(path.join(dataDir, 'state.json'), 'utf8'))
  assert.equal(state.aggregate_state, 'running')

  stdout = runAntigravityHookWithPayload(dataDir, 'PreToolUse', {
    conversationId: 'agy-1',
    cwd: '/tmp/agy-workspace',
    toolCall: { id: 'toolu_1', name: 'run_command', args: { CommandLine: 'npm test' } },
  })
  assert.deepEqual(JSON.parse(stdout), { decision: 'allow' })
  state = JSON.parse(fs.readFileSync(path.join(dataDir, 'state.json'), 'utf8'))
  assert.equal(state.aggregate_state, 'waiting')

  stdout = runAntigravityHookWithPayload(dataDir, 'PostToolUse', {
    conversationId: 'agy-1',
    cwd: '/tmp/agy-workspace',
    error: 'exit status 1',
  })
  assert.deepEqual(JSON.parse(stdout), {})
  state = JSON.parse(fs.readFileSync(path.join(dataDir, 'state.json'), 'utf8'))
  assert.equal(state.aggregate_state, 'warning')

  stdout = runAntigravityHookWithPayload(dataDir, 'PostToolUse', {
    conversationId: 'agy-1',
    cwd: '/tmp/agy-workspace',
  })
  assert.deepEqual(JSON.parse(stdout), {})
  state = JSON.parse(fs.readFileSync(path.join(dataDir, 'state.json'), 'utf8'))
  assert.equal(state.aggregate_state, 'running')

  stdout = runAntigravityHookWithPayload(dataDir, 'Stop', {
    conversationId: 'agy-1',
    cwd: '/tmp/agy-workspace',
    terminationReason: 'NO_TOOL_CALL',
  })
  assert.deepEqual(JSON.parse(stdout), {})
  state = JSON.parse(fs.readFileSync(path.join(dataDir, 'state.json'), 'utf8'))
  assert.equal(state.aggregate_state, 'complete')

  stdout = runAntigravityHookWithPayload(dataDir, 'Stop', {
    conversationId: 'agy-1',
    cwd: '/tmp/agy-workspace',
    terminationReason: 'ERROR',
    error: 'Quota exhausted',
  })
  assert.deepEqual(JSON.parse(stdout), {})
  state = JSON.parse(fs.readFileSync(path.join(dataDir, 'state.json'), 'utf8'))
  assert.equal(state.aggregate_state, 'blocked')
})

test('Claude Code lifecycle events map to the expected states and never return a permission decision', () => {
  const dataDir = makeDataDir()
  const transcriptPath = persistentTranscript(dataDir, 'claude-session.jsonl')
  const base = { session_id: 'claude-1', transcript_path: transcriptPath, cwd: '/tmp/claude-workspace', permission_mode: 'default' }
  const readState = () => JSON.parse(fs.readFileSync(path.join(dataDir, 'state.json'), 'utf8'))

  const steps = [
    ['SessionStart', { source: 'startup' }, 'idle'],
    ['UserPromptSubmit', { prompt: 'fix the tests' }, 'running'],
    ['PreToolUse', { tool_name: 'Bash', tool_input: { command: 'npm test' } }, 'waiting'],
    ['PermissionRequest', { tool_name: 'Bash', tool_input: { command: 'rm -rf build' } }, 'confirmation'],
    ['PostToolUse', { tool_name: 'Bash', tool_response: { stdout: 'ok', stderr: '', interrupted: false } }, 'running'],
    ['PostToolUseFailure', { tool_name: 'Bash', error: 'exit code 1' }, 'warning'],
    ['SessionStart', { source: 'compact' }, 'running'],
    ['Stop', { stop_hook_active: false }, 'complete'],
  ]
  for (const [eventName, payload, expected] of steps) {
    const stdout = runHookWithPayload(dataDir, eventName, { ...base, ...payload })
    assert.deepEqual(JSON.parse(stdout), {}, eventName)
    const state = readState()
    assert.equal(state.aggregate_state, expected, eventName)
    assert.equal(state.tasks['claude-1'].workspace, '/tmp/claude-workspace', eventName)
  }

  runHookWithPayload(dataDir, 'SessionEnd', { ...base, reason: 'prompt_input_exit' })
  const state = readState()
  assert.equal(state.aggregate_state, 'off')
  assert.equal(state.tasks['claude-1'], undefined)
})
