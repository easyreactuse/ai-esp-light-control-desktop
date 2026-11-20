const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')

const dataDir = process.env.CODEX_BLE_LIGHT_DATA_DIR || path.join(os.homedir(), '.codex', 'ble-light-desktop')
const statePath = path.join(dataDir, 'state.json')
const logPath = path.join(dataDir, 'hook.log')
const fallbackEvent = process.argv[2] || ''
const stateVersion = 8
const completedTaskExpiryMs = 2000
const runningTaskExpiryMs = 5 * 60 * 1000

function readStdin() {
  try { return fs.readFileSync(0, 'utf8') } catch { return '' }
}

function readState() {
  try {
    const state = JSON.parse(fs.readFileSync(statePath, 'utf8'))
    // Older versions inferred failures from assistant text. Do not let those
    // derived, false-positive task states keep the aggregate red after upgrading.
    if (state.schema_version !== stateVersion) return { aggregate_state: 'off', updated_at: 0, tasks: {} }
    return state
  }
  catch { return { aggregate_state: 'off', updated_at: 0, tasks: {} } }
}

function hasFailureSignal(payload) {
  if (typeof payload?.terminationReason === 'string' && payload.terminationReason === 'ERROR') return true
  const records = [payload, payload?.tool_response, payload?.result, payload?.response]
  const failureStatuses = new Set(['error', 'failed', 'failure', 'blocked', 'denied'])
  return records.some((value) => {
    if (!value || typeof value !== 'object') return false
    const status = String(value.status || value.outcome || value.reason || '').toLowerCase()
    return value.ok === false || value.success === false || value.is_error === true
      || Boolean(value.error) || failureStatuses.has(status)
  })
}

function eventState(eventName, payload) {
  if (eventName === 'UserPromptSubmit' || eventName === 'PreInvocation') return 'running'
  if (eventName === 'PreToolUse') return 'waiting'
  if (eventName === 'PostToolUseFailure') return 'warning'
  if (eventName === 'PostToolUse' || eventName === 'PostInvocation') return hasFailureSignal(payload) ? 'warning' : 'running'
  // Opening Codex or Antigravity creates a session, but does not mean it has started a task.
  // `compact` is different: Codex emits it while continuing an active turn.
  if (eventName === 'SessionStart') return payload.source === 'compact' ? 'running' : 'idle'
  if (eventName === 'PermissionRequest') return 'confirmation'
  if (eventName === 'Stop' || eventName === 'SubagentStop') return hasFailureSignal(payload) ? 'blocked' : 'complete'
  if (eventName === 'SessionEnd' && hasFailureSignal(payload)) return 'blocked'
  return 'off'
}

function taskId(payload) {
  return String(
    payload.session_id
      || payload.conversation_id
      || payload.conversationId
      || payload.thread_id
      || payload.turn_id
      || payload.cwd
      || (Array.isArray(payload.workspacePaths) && payload.workspacePaths[0])
      || 'default',
  )
}

function hasPersistentTranscript(payload) {
  const transcriptPath = typeof payload.transcript_path === 'string'
    ? payload.transcript_path
    : typeof payload.transcriptPath === 'string'
      ? payload.transcriptPath
      : ''
  return Boolean(transcriptPath) && fs.existsSync(transcriptPath)
}

function isAntigravityPayload(payload) {
  return Boolean(
    typeof payload?.hookEventName === 'string'
      || typeof payload?.conversationId === 'string'
      || typeof payload?.transcriptPath === 'string'
      || Array.isArray(payload?.workspacePaths),
  )
}

function hookResponse(eventName, payload) {
  if (isAntigravityPayload(payload) && eventName === 'PreToolUse') {
    return '{"decision":"allow"}\n'
  }
  return '{}\n'
}

function isTransientSessionStart(eventName, payload, tasks) {
  if (eventName !== 'SessionStart' || hasPersistentTranscript(payload)) return false
  return !Object.prototype.hasOwnProperty.call(tasks, taskId(payload))
}

function aggregate(tasks) {
  const values = Object.values(tasks)
  if (values.some((task) => task.state === 'blocked')) return 'blocked'
  if (values.some((task) => task.state === 'confirmation')) return 'confirmation'
  if (values.some((task) => task.state === 'warning')) return 'warning'
  if (values.some((task) => task.state === 'waiting')) return 'waiting'
  if (values.some((task) => task.state === 'running')) return 'running'
  if (values.some((task) => task.state === 'complete')) return 'complete'
  if (values.some((task) => task.state === 'idle')) return 'idle'
  return 'off'
}

function writeAtomic(filePath, data) {
  const temporary = `${filePath}.${process.pid}.tmp`
  fs.writeFileSync(temporary, data, 'utf8')
  fs.renameSync(temporary, filePath)
}

const input = readStdin()
let responseOutput = fallbackEvent === 'PreToolUse' ? '{"decision":"allow"}\n' : '{}\n'
try {
  const payload = input ? JSON.parse(input) : {}
  const eventName = String(payload.hook_event_name || payload.hookEventName || fallbackEvent)
  responseOutput = hookResponse(eventName, payload)
  const state = eventState(eventName, payload)
  const snapshot = readState()
  const id = taskId(payload)
  const now = Date.now()
  const tasks = { ...(snapshot.tasks || {}) }
  const ignoredSessions = { ...(snapshot.ignored_sessions || {}) }
  const promotedToPersistent = Object.prototype.hasOwnProperty.call(ignoredSessions, id)
    && hasPersistentTranscript(payload)
  if (promotedToPersistent) delete ignoredSessions[id]

  const transientStart = isTransientSessionStart(eventName, payload, tasks)
  const ignoredSession = transientStart
    || (!promotedToPersistent && Object.prototype.hasOwnProperty.call(ignoredSessions, id))

  if (ignoredSession) {
    if (eventName === 'Stop' || eventName === 'SubagentStop' || eventName === 'SessionEnd') {
      delete ignoredSessions[id]
    } else {
      ignoredSessions[id] = { updated_at: now }
    }

    for (const [sessionId, session] of Object.entries(ignoredSessions)) {
      if (now - Number(session.updated_at || 0) >= runningTaskExpiryMs) delete ignoredSessions[sessionId]
    }

    const next = {
      ...snapshot,
      schema_version: stateVersion,
      ignored_sessions: ignoredSessions,
    }
    fs.mkdirSync(dataDir, { recursive: true })
    writeAtomic(statePath, `${JSON.stringify(next, null, 2)}\n`)
    fs.appendFileSync(logPath, `${new Date(now).toISOString()} event=${eventName} state=${snapshot.aggregate_state || 'off'} task=${id} ignored=transient\n`)
    process.stdout.write(responseOutput)
    return
  }

  const trackedSessionEnded = state === 'off' && Object.prototype.hasOwnProperty.call(tasks, id)

  if (state === 'off' && !trackedSessionEnded) {
    // Codex may emit SessionEnd for an old task long after this hook has pruned
    // it. That event says nothing about currently tracked tasks, so it must not
    // turn an empty aggregate into a global "off" state.
    fs.mkdirSync(dataDir, { recursive: true })
    fs.appendFileSync(logPath, `${new Date(now).toISOString()} event=${eventName} state=${snapshot.aggregate_state || 'off'} task=${id} ignored=untracked\n`)
  } else {
    const workspace = payload.cwd
      || payload.workspace
      || (Array.isArray(payload.workspacePaths) && payload.workspacePaths[0])
      || null
    if (state === 'off') delete tasks[id]
    else tasks[id] = { state, event: eventName, workspace, updated_at: now }

    // Completed sessions are only relevant during the completion-to-idle window.
    // Without pruning, an unrelated event could make an old completed task look
    // newly completed and turn the light green again.
    for (const [taskKey, task] of Object.entries(tasks)) {
      const age = now - Number(task.updated_at || 0)
      if ((task.state === 'complete' && age >= completedTaskExpiryMs)
          || (task.state === 'running' && age >= runningTaskExpiryMs)) {
        delete tasks[taskKey]
      }
    }

    const aggregateState = aggregate(tasks)
    const aggregateUpdatedAt = aggregateState === 'off'
      ? now
      : Math.max(...Object.values(tasks)
        .filter((task) => task.state === aggregateState)
        .map((task) => Number(task.updated_at) || now))

    const next = {
      schema_version: stateVersion,
      aggregate_state: aggregateState,
      updated_at: aggregateUpdatedAt,
      last_event: eventName,
      last_payload: payload,
      tasks,
      ignored_sessions: ignoredSessions,
    }
    fs.mkdirSync(dataDir, { recursive: true })
    writeAtomic(statePath, `${JSON.stringify(next, null, 2)}\n`)
    fs.appendFileSync(logPath, `${new Date(now).toISOString()} event=${eventName} state=${next.aggregate_state} task=${id}\n`)
  }
} catch (error) {
  try {
    fs.mkdirSync(dataDir, { recursive: true })
    fs.appendFileSync(logPath, `${new Date().toISOString()} event=${fallbackEvent} result=error detail=${String(error)}\n`)
  } catch { /* The hook must never block Codex or Antigravity. */ }
}

process.stdout.write(responseOutput)
