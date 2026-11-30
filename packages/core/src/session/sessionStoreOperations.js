import { setTimeout } from '../helper/timer'
import {
  UUID,
  assign,
  ONE_SECOND,
  timeStampNow,
  elapsed
} from '../helper/tools'
import { expandSessionState, isSessionInExpiredState } from './sessionState'
import { addTelemetryDebug } from '../telemetry/telemetry'
export const LOCK_RETRY_DELAY = 10
export const LOCK_MAX_TRIES = 100

// Locks should be hold for a few milliseconds top, just the time it takes to read and write a
// cookie. Using one second should be enough in most situations.
export const LOCK_EXPIRATION_DELAY = ONE_SECOND
const LOCK_SEPARATOR = '--'
const bufferedOperations = []
let ongoing = false

export function processSessionStoreOperations(operations, sessionStoreStrategy) {
  let retries = 0
  bufferedOperations.push(() => needsLockRetry(operations, sessionStoreStrategy, retries++))
  if (!ongoing) drainOperations()
}

function drainOperations() {
  ongoing = true
  let retryScheduled = false
  let failure
  try {
    while (bufferedOperations.length) {
      try {
        if (bufferedOperations[0]()) {
          setTimeout(drainOperations, LOCK_RETRY_DELAY)
          retryScheduled = true
          break
        }
      } catch (error) {
        // Preserve the first synchronous error while allowing other instances to proceed.
        if (!failure) failure = { error }
      }
      bufferedOperations.shift()
    }
  } finally {
    ongoing = retryScheduled
  }
  if (failure) throw failure.error
}

function needsLockRetry(operations, sessionStoreStrategy, numberOfRetries) {
  const { isLockEnabled, persistSession, expireSession } = sessionStoreStrategy
  let currentLock
  let storedLock
  let session = readSession()

  function readSession() {
    const record = assign({}, sessionStoreStrategy.retrieveSession())
    storedLock = record.lock
    delete record.lock
    if (storedLock && isLockExpired(storedLock)) storedLock = undefined
    return record
  }

  function stillOwnsLock() {
    session = readSession()
    return storedLock === currentLock
  }

  function persistWithLock(value) {
    persistSession(assign({}, value, { lock: currentLock }))
  }

  if (isLockEnabled && numberOfRetries >= LOCK_MAX_TRIES) {
    addTelemetryDebug('Aborted session operation after max lock retries', {
      currentStore: { session, lock: storedLock }
    })
    return
  }
  let processedSession
  try {
    if (isLockEnabled) {
      // if someone has lock, retry later
      if (storedLock) {
        return true
      }
      // acquire lock
      currentLock = createLock()
      persistWithLock(session)
      // if lock is not acquired, retry later
      if (!stillOwnsLock()) {
        return true
      }
    }
    processedSession = operations.process(session)
    if (isLockEnabled && !stillOwnsLock()) return true

    if (processedSession && isSessionInExpiredState(processedSession)) {
      expireSession()
    } else {
      if (processedSession) {
        expandSessionState(processedSession)
        if (isLockEnabled) persistWithLock(processedSession)
        else persistSession(processedSession)
      }
      if (isLockEnabled) {
        if (!stillOwnsLock()) return true
        persistSession(session)
        processedSession = session
      }
    }
  } catch (error) {
    // A failing operation must not unlock another tab's session or mask the original error.
    try {
      if (currentLock && stillOwnsLock()) persistSession(session)
    } catch (_) {}
    throw error
  }
  // call after even if session is not persisted in order to perform operations on
  // up-to-date session state value => the value could have been modified by another tab
  if (operations.after) {
    operations.after(processedSession || session)
  }
}

export function createLock() {
  return UUID() + LOCK_SEPARATOR + timeStampNow()
}

function isLockExpired(lock) {
  const timeStamp = lock.split(LOCK_SEPARATOR)[1]
  return (
    !timeStamp ||
    elapsed(Number(timeStamp), timeStampNow()) > LOCK_EXPIRATION_DELAY
  )
}
