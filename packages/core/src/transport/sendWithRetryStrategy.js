import { addEventListener } from '../browser/addEventListener'
import { clocksNow, ONE_SECOND } from '../helper/tools'
import { ONE_MEBI_BYTE, ONE_KIBI_BYTE } from '../helper/byteUtils'
import { ErrorSource } from '../helper/errorTools'
import { callMonitored } from '../helper/monitor'
import { clearTimeout, setTimeout } from '../helper/timer'
export var MAX_ONGOING_BYTES_COUNT = 80 * ONE_KIBI_BYTE
export var MAX_ONGOING_REQUESTS = 32
export var MAX_QUEUE_BYTES_COUNT = 20 * ONE_MEBI_BYTE
export var MAX_BACKOFF_TIME = 256 * ONE_SECOND
export var INITIAL_BACKOFF_TIME = ONE_SECOND
var ONLINE_NETWORK_ERROR_MAX_RETRIES = 3
// Ordered payloads intentionally allow only one in-flight request. Without a
// watchdog, a fetch/XHR that never settles blocks the complete ordered stream
// and lets its retry queue grow until the 20 MiB cap is reached.
export var ORDERED_REQUEST_TIMEOUT = 30 * ONE_SECOND

var TransportStatus = {
  UP: 0,
  FAILURE_DETECTED: 1,
  DOWN: 2
}

export function sendWithRetryStrategy(
  payload,
  state,
  sendStrategy,
  endpointUrl,
  reportError,
  urgent
) {
  if (!isPayloadValid(payload)) {
    state.$rPendingPayloads.delete(payload)
    return
  }
  // Exit submissions must not wait for ordinary backoff or bandwidth. Ordered
  // streams retain their existing queue; all responses share the retry logic.
  var urgentUnordered = urgent && !state.$rOnlineListener && state.$rDraining !== 'exit' &&
    !state.queuedPayloads.$rOfflineCount &&
    !payload.$rEnforceOrder && !state.bandwidthMonitor.ongoingOrderedRequestCount
  var canSend = !state.$rDraining && state.transportStatus === TransportStatus.UP &&
    !state.queuedPayloads.size() && state.bandwidthMonitor.canHandle(payload)
  if (navigator.onLine !== false && (urgentUnordered || canSend)) {
    state.$rPendingPayloads.add(payload)
    dispatch(payload, state, sendStrategy, endpointUrl, reportError)
  } else {
    queuePayload(payload, state, sendStrategy, endpointUrl, reportError)
  }
}

function dispatch(payload, state, sendStrategy, endpointUrl, reportError) {
  send(payload, state, sendStrategy, {
    onSuccess: function () {
      flushQueuedPayloads(state, sendStrategy, endpointUrl, reportError, true)
    },
    onFailure: function () {
      if (payload.$rEnforceOrder) {
        // The sole in-flight ordered head already owns these bytes. A retry
        // returns that same payload ahead of any tail admitted in the meantime.
        state.queuedPayloads.enqueueFirst(payload)
        scheduleRetry(state, sendStrategy, endpointUrl, reportError)
      } else {
        queuePayload(payload, state, sendStrategy, endpointUrl, reportError)
      }
    }
  })
}

export function canResumeOfflineQueue(state) {
  return state.$rOnlineListener && navigator.onLine !== false && state.transportStatus === TransportStatus.UP
}

function queuePayload(payload, state, sendStrategy, endpointUrl, reportError) {
  state.$rPendingPayloads.add(payload)
  // Reserve the waking arrival behind the offline prefix before dispatch can
  // reenter. Recheck the normal watermark if draining could not make room.
  if (canResumeOfflineQueue(state) && !state.$rDraining &&
      state.queuedPayloads.isFull()) {
    state.queuedPayloads.enqueue(payload, true)
    scheduleRetry(state, sendStrategy, endpointUrl, reportError)
    if (!state.queuedPayloads.removeOverflowTail(payload)) return
  }
  if (!enqueueAfterPruningInvalidPayloads(payload, state, sendStrategy, endpointUrl, reportError)) {
    state.$rPendingPayloads.delete(payload)
    notifyPermanentDrop(payload, 'queue_full')
    resumeAfterInvalidPayloadsPruned(
      !isPayloadValid(payload) && pruneInvalidPayloads(state), state, sendStrategy, endpointUrl, reportError
    )
  }
  scheduleRetry(state, sendStrategy, endpointUrl, reportError)
}

function scheduleRetry(state, sendStrategy, endpointUrl, reportError) {
  if (!state.queuedPayloads.size() || state.$rRetryTimeoutId !== undefined) return
  if (navigator.onLine === false) {
    if (!state.$rOnlineListener) {
      state.$rOnlineListener = addEventListener(window, 'online', function () {
        scheduleRetry(state, sendStrategy, endpointUrl, reportError)
      })
    }
    return
  }
  // A new arrival can observe connectivity before (or instead of) the event.
  if (state.$rOnlineListener) {
    cancelRetry(state)
    if (state.transportStatus === TransportStatus.UP) {
      flushQueuedPayloads(state, sendStrategy, endpointUrl, reportError)
      return
    }
  }
  if (state.transportStatus !== TransportStatus.DOWN) return
  state.$rRetryTimeoutId = setTimeout(function () {
    state.$rRetryTimeoutId = undefined
    if (navigator.onLine === false) {
      scheduleRetry(state, sendStrategy, endpointUrl, reportError)
      return
    }
    if (state.transportStatus === TransportStatus.UP) {
      flushQueuedPayloads(state, sendStrategy, endpointUrl, reportError)
      return
    }
    if (state.transportStatus !== TransportStatus.DOWN || !state.queuedPayloads.size()) {
      return
    }
    var payload = firstValidPayload(state)
    if (!payload) {
      return
    }
    // The queue retains this head until its response. New arrivals must
    // wait for that response before another backoff timer can start.
    state.transportStatus = TransportStatus.FAILURE_DETECTED
    send(payload, state, sendStrategy, {
      $rPayloadRetainedInQueue: true,
      onSuccess: function () {
        // A permanent rejection may already have pruned this payload and
        // its dependents. Do not remove the next valid generation's head.
        if (state.queuedPayloads.first() === payload) {
          state.queuedPayloads.dequeue()
        }

        state.currentBackoffTime = INITIAL_BACKOFF_TIME
        flushQueuedPayloads(state, sendStrategy, endpointUrl, reportError)
      },
      onFailure: function () {
        state.currentBackoffTime = Math.min(
          MAX_BACKOFF_TIME,
          state.currentBackoffTime * 2
        )
        scheduleRetry(state, sendStrategy, endpointUrl, reportError)
      }
    })
  }, state.currentBackoffTime / 2 +
    (Math.random() * state.currentBackoffTime) / 2)
}

function send(payload, state, sendStrategy, responseData) {
  var onSuccess = responseData.onSuccess
  var onFailure = responseData.onFailure
  var ongoingRequest = {
    payload: payload,
    $rPayloadRetainedInQueue:
      responseData.$rPayloadRetainedInQueue
  }
  state.$rOngoingRequests.add(ongoingRequest)
  state.bandwidthMonitor.add(payload)
  function handleResponse(response) {
    if (!state.$rOngoingRequests.delete(ongoingRequest)) {
      return
    }
    clearOngoingRequestWatchdog(ongoingRequest)
    state.bandwidthMonitor.remove(payload)
    if (!shouldRetryRequest(response, state, payload)) {
      state.$rPendingPayloads.delete(payload)
      var permanentDropReason = getPermanentDropReason(
        response,
        state,
        payload
      )
      if (permanentDropReason) {
        notifyPermanentDrop(payload, permanentDropReason)
        if (!isPayloadValid(payload)) {
          pruneInvalidPayloads(state)
        }
      }
      state.transportStatus = TransportStatus.UP
      onSuccess()
    } else {
      // do not consider transport down if another ongoing request could succeed
      state.transportStatus =
        state.bandwidthMonitor.ongoingRequestCount > 0
          ? TransportStatus.FAILURE_DETECTED
          : TransportStatus.DOWN
      var retry = payload.retry || { count: 0 }
      retry.count++
      retry.lastFailureStatus = response.status
      if (response.status === 0 && navigator.onLine !== false) {
        retry.$rOnlineNetworkErrorCount = (retry.$rOnlineNetworkErrorCount || 0) + 1
      }
      payload.retry = retry
      onFailure()
    }
  }
  try {
    ongoingRequest.$rAbort = sendStrategy(payload, handleResponse)
    if (
      payload.$rEnforceOrder &&
      state.$rOngoingRequests.has(ongoingRequest)
    ) {
      ongoingRequest.$rWatchdogTimeoutId = setTimeout(function () {
        ongoingRequest.$rWatchdogTimeoutId = undefined
        if (!state.$rOngoingRequests.has(ongoingRequest)) {
          return
        }
        var abort = ongoingRequest.$rAbort
        // Settle before abort: XHR can dispatch loadend synchronously.
        handleResponse({ status: 0 })
        abortOngoingRequest(abort)
      }, ORDERED_REQUEST_TIMEOUT)
    }
  } catch (e) {
    handleResponse({ status: 0 })
  }
}

function clearOngoingRequestWatchdog(ongoingRequest) {
  if (ongoingRequest.$rWatchdogTimeoutId !== undefined) {
    clearTimeout(ongoingRequest.$rWatchdogTimeoutId)
    ongoingRequest.$rWatchdogTimeoutId = undefined
  }
}

function abortOngoingRequest(abort) {
  if (!abort || typeof abort.abort !== 'function') {
    return
  }
  try {
    abort.abort()
  } catch (e) {
    // Transport cleanup must continue when cancellation is unavailable.
  }
}

export function flushQueuedPayloads(state, sendStrategy, endpointUrl, reportError, afterSuccess) {
  if (state.$rDraining) return
  // A retry keeps its head until its own response; concurrent exits must wait.
  var retryInProgress = false
  state.$rOngoingRequests.forEach(function (request) {
    if (request.$rPayloadRetainedInQueue) retryInProgress = true
  })
  if (retryInProgress) return
  // Keep the unread suffix in this FIFO while host code runs.
  state.$rDraining = 'regular'
  try {
    if (afterSuccess && state.queuedPayloads.isFull() && !state.queueFullReported) {
      state.queueFullReported = true
      callMonitored(reportError, undefined, [{
        message: 'Reached max ' + endpointUrl.split(/[?#]/, 1)[0] + ' events size queued for upload: ' +
          MAX_QUEUE_BYTES_COUNT / ONE_MEBI_BYTE + 'MiB',
        source: ErrorSource.AGENT,
        startClocks: clocksNow()
      }])
    }
    var head
    while (state.transportStatus === TransportStatus.UP && (head = firstValidPayload(state))) {
      if (navigator.onLine === false) {
        scheduleRetry(state, sendStrategy, endpointUrl, reportError)
        break
      }
      if (!state.bandwidthMonitor.canHandle(head)) break
      state.queuedPayloads.dequeue()
      dispatch(head, state, sendStrategy, endpointUrl, reportError)
    }
  } finally {
    state.$rDraining = false
  }
}

function retryLimitReached(state, payload) {
  return state.retryMaxSize > -1 && payload.retry && payload.retry.count > state.retryMaxSize
}

function shouldRetryRequest(response, state, payload) {
  if (retryLimitReached(state, payload) || response.type === 'opaque') return false
  if (response.status === 429) return true
  // Once exit owns this batch, an ambiguous failure may follow an actual append.
  if (state.$rIsExitPayload && state.$rIsExitPayload(payload)) return false
  if (response.status === 0) {
    return navigator.onLine === false || !payload.retry ||
      (payload.retry.$rOnlineNetworkErrorCount || 0) < ONLINE_NETWORK_ERROR_MAX_RETRIES
  }
  return response.status === 408 || response.status >= 500
}

function getPermanentDropReason(response, state, payload) {
  if (
    response.type === 'opaque' ||
    (response.status >= 200 && response.status < 300)
  ) {
    return
  }
  if (retryLimitReached(state, payload)) {
    return 'retry_exhausted'
  }
  return 'http_' + response.status
}

export function notifyPermanentDrop(payload, reason) {
  if (
    !payload ||
    payload.$rPermanentDropNotified ||
    typeof payload.$rOnPermanentDrop !== 'function'
  ) {
    return
  }
  payload.$rPermanentDropNotified = true
  try {
    payload.$rOnPermanentDrop(reason)
  } catch (e) {
    // Transport cleanup and queue progression must not depend on replay
    // recovery callbacks succeeding.
  }
}

export function isPayloadValid(payload) {
  if (!payload || typeof payload.$rIsValid !== 'function') {
    return true
  }
  try {
    return payload.$rIsValid() !== false
  } catch (e) {
    return false
  }
}

function enqueueAfterPruningInvalidPayloads(
  payload,
  state,
  sendStrategy,
  endpointUrl,
  reportError
) {
  if (state.queuedPayloads.enqueue(payload)) return true
  var invalidPayloadPruned = pruneInvalidPayloads(state)
  var queued = state.queuedPayloads.enqueue(payload)
  resumeAfterInvalidPayloadsPruned(
    invalidPayloadPruned,
    state,
    sendStrategy,
    endpointUrl,
    reportError
  )
  return queued
}

function pruneInvalidPayloads(state) {
  var invalidPayloadPruned = false
  var queuedPayloads = state.queuedPayloads
  var validQueuedPayloads = []
  var offlineCount = 0
  while (queuedPayloads.size() > 0) {
    var wasOffline = queuedPayloads.$rOfflineCount
    var queuedPayload = queuedPayloads.dequeue()
    if (isPayloadValid(queuedPayload)) {
      // Preserve the complete valid queue, including its permitted one-item
      // overshoot. Re-applying admission while compacting could silently drop
      // a valid tail after an ordered head crossed the byte watermark.
      validQueuedPayloads.push(queuedPayload)
      if (wasOffline) offlineCount++
    } else {
      invalidPayloadPruned = true
      state.$rPendingPayloads.delete(queuedPayload)
    }
  }
  state.queuedPayloads = newPayloadQueue(validQueuedPayloads, offlineCount)

  state.$rOngoingRequests.forEach(function (ongoingRequest) {
    if (isPayloadValid(ongoingRequest.payload)) {
      return
    }
    if (!state.$rOngoingRequests.delete(ongoingRequest)) return
    invalidPayloadPruned = true
    clearOngoingRequestWatchdog(ongoingRequest)
    state.bandwidthMonitor.remove(ongoingRequest.payload)
    state.$rPendingPayloads.delete(ongoingRequest.payload)
    abortOngoingRequest(ongoingRequest.$rAbort)
  })
  return invalidPayloadPruned
}

function cancelRetry(state) {
  if (state.$rRetryTimeoutId !== undefined) {
    clearTimeout(state.$rRetryTimeoutId)
    state.$rRetryTimeoutId = undefined
  }
  if (state.$rOnlineListener) {
    // Include the waking batch, but leave later online arrivals outside the FIFO prefix.
    state.queuedPayloads.$rOfflineCount = state.queuedPayloads.size()
    const listener = state.$rOnlineListener
    state.$rOnlineListener = undefined
    try { listener.stop() } catch (_) { /* A host override may reject cleanup. */ }
  }
}

function resumeAfterInvalidPayloadsPruned(
  invalidPayloadPruned,
  state,
  sendStrategy,
  endpointUrl,
  reportError
) {
  if (
    !invalidPayloadPruned ||
    state.bandwidthMonitor.ongoingRequestCount > 0
  ) {
    return
  }
  cancelRetry(state)
  state.transportStatus = TransportStatus.UP
  state.currentBackoffTime = INITIAL_BACKOFF_TIME
  flushQueuedPayloads(state, sendStrategy, endpointUrl, reportError, true)
}

export function newRetryState(retryMaxSize, isExitPayload) {
  return {
    transportStatus: TransportStatus.UP,
    currentBackoffTime: INITIAL_BACKOFF_TIME,
    bandwidthMonitor: newBandwidthMonitor(),
    queuedPayloads: newPayloadQueue(),
    queueFullReported: false,
    retryMaxSize: retryMaxSize,
    $rIsExitPayload: isExitPayload,
    $rDraining: false,
    $rRetryTimeoutId: undefined,
    $rOnlineListener: undefined,
    $rOngoingRequests: new Set(),
    $rPendingPayloads: new Set()
  }
}

// Transfer only queued payloads accepted by the exit transport. In-flight
// requests keep their callbacks, watchdog and bandwidth reservation: aborting
// them before a replacement is possible can truncate the HTTP request body.
export function drainQueuedPayloads(state, trySend, sendStrategy, endpointUrl, reportError, currentPayload) {
  if (state.$rDraining || state.$rOngoingRequests.size) {
    if (currentPayload) queuePayload(currentPayload, state, sendStrategy, endpointUrl, reportError)
    return
  }
  const waking = canResumeOfflineQueue(state)
  state.$rDraining = 'exit'
  var sent = false
  try {
    if (currentPayload) {
      // Claim the FIFO position before invoking host code. The outer drain
      // reconciles an over-cap reservation before regular transport takes over.
      state.$rPendingPayloads.add(currentPayload)
      state.queuedPayloads.enqueue(currentPayload, true)
    }
    if (waking) cancelRetry(state)
    var payload
    while ((payload = firstValidPayload(state))) {
      if (!trySend(payload)) break
      sent = true
      if (state.queuedPayloads.first() === payload) state.queuedPayloads.dequeue()
      state.$rPendingPayloads.delete(payload)
    }
    if (!waking && currentPayload && state.queuedPayloads.removeOverflowTail(currentPayload)) {
      queuePayload(currentPayload, state, sendStrategy, endpointUrl, reportError)
    }
  } finally {
    state.$rDraining = false
  }
  var head = state.queuedPayloads.first()
  // Once the refused prefix has left, an unsent suffix can use regular transport.
  if (!head || (sendStrategy && sent && !head.retry)) {
    cancelRetry(state)
    state.transportStatus = TransportStatus.UP
    state.currentBackoffTime = INITIAL_BACKOFF_TIME
  }
  if (head && sendStrategy && state.transportStatus === TransportStatus.UP) {
    flushQueuedPayloads(state, sendStrategy, endpointUrl, reportError)
  }
  if (waking && currentPayload && state.queuedPayloads.removeOverflowTail(currentPayload)) {
    queuePayload(currentPayload, state, sendStrategy, endpointUrl, reportError)
  }
}

export function getPendingPayloadsBytesCount(state) {
  var pendingBytesCount =
    state.queuedPayloads.bytesCount +
    state.bandwidthMonitor.ongoingByteCount
  // A retry attempt keeps the queue head until it succeeds. Its ongoing
  // request is a second reference to the same payload, not additional memory.
  state.$rOngoingRequests.forEach(function (ongoingRequest) {
    if (ongoingRequest.$rPayloadRetainedInQueue) {
      pendingBytesCount -= ongoingRequest.payload.bytesCount
    }
  })
  return pendingBytesCount
}

function firstValidPayload(state) {
  var payload
  while ((payload = state.queuedPayloads.first())) {
    if (isPayloadValid(payload)) return payload
    state.queuedPayloads.dequeue()
    state.$rPendingPayloads.delete(payload)
  }
}

function newPayloadQueue(initialPayloads, offlineCount) {
  var queue = initialPayloads || []
  var head = 0
  var initialBytesCount = 0
  for (var index = 0; index < queue.length; index += 1) {
    initialBytesCount += queue[index].bytesCount
  }
  return {
    bytesCount: initialBytesCount,
    $rOfflineCount: offlineCount || 0,
    enqueue: function (payload, reserve) {
      if (!reserve && this.isFull()) {
        return false
      }
      queue.push(payload)
      this.bytesCount += payload.bytesCount
      return true
    },
    removeOverflowTail: function (payload) {
      if (queue[queue.length - 1] !== payload ||
          this.bytesCount - payload.bytesCount < MAX_QUEUE_BYTES_COUNT) return false
      queue.pop()
      this.$rOfflineCount = Math.min(this.$rOfflineCount, this.size())
      this.bytesCount -= payload.bytesCount
      return true
    },
    enqueueFirst: function (payload) {
      if (this.$rOfflineCount) this.$rOfflineCount++
      if (head > 0) {
        head -= 1
        queue[head] = payload
      } else {
        queue.unshift(payload)
      }
      this.bytesCount += payload.bytesCount
      return true
    },
    first: function () {
      return queue[head]
    },
    dequeue: function () {
      var payload = queue[head]
      if (payload) {
        queue[head] = undefined
        head += 1
        if (this.$rOfflineCount) this.$rOfflineCount--
        this.bytesCount -= payload.bytesCount
        if (head === queue.length) {
          queue = []
          head = 0
        }
      }
      return payload
    },
    size: function () {
      return queue.length - head
    },
    isFull: function () {
      return this.bytesCount >= MAX_QUEUE_BYTES_COUNT
    }
  }
}

function newBandwidthMonitor() {
  return {
    ongoingRequestCount: 0,
    ongoingOrderedRequestCount: 0,
    ongoingByteCount: 0,
    canHandle: function (payload) {
      if (
        this.ongoingOrderedRequestCount > 0 ||
        (payload.$rEnforceOrder && this.ongoingRequestCount > 0)
      ) {
        return false
      }
      return (
        this.ongoingRequestCount === 0 ||
        (this.ongoingByteCount + payload.bytesCount <=
          MAX_ONGOING_BYTES_COUNT &&
          this.ongoingRequestCount < MAX_ONGOING_REQUESTS)
      )
    },
    add: function (payload) {
      this.ongoingRequestCount += 1
      if (payload.$rEnforceOrder) {
        this.ongoingOrderedRequestCount += 1
      }
      this.ongoingByteCount += payload.bytesCount
    },
    remove: function (payload) {
      this.ongoingRequestCount -= 1
      if (payload.$rEnforceOrder) {
        this.ongoingOrderedRequestCount -= 1
      }
      this.ongoingByteCount -= payload.bytesCount
    }
  }
}
