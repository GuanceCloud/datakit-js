import {
  canResumeOfflineQueue,
  drainQueuedPayloads,
  getPendingPayloadsBytesCount,
  isPayloadValid,
  newRetryState,
  notifyPermanentDrop,
  sendWithRetryStrategy
} from './sendWithRetryStrategy'
import { addEventListener } from '../browser/addEventListener'
import { monitor } from '../helper/monitor'
import { addTelemetryError } from '../telemetry/telemetry'
import { SDKMap } from '../helper/sdkMap'
import { buildUrl } from '../helper/urlPolyfill'
import { getLinkElementOrigin, getLocationOrigin } from '../helper/tools'
import { getGlobalObject } from '../init'
import { readBytesFromStream } from '../helper/readBytesFromStream'
/**
 * Use POST request without content type to:
 * - avoid CORS preflight requests
 * - allow usage of sendBeacon
 *
 * multiple elements are sent separated by \n in order
 * to be parsed correctly without content type header
 */
function addBatchPrecision(url, encoding) {
  if (!url) return url
  url = url + (url.indexOf('?') === -1 ? '?' : '&') + 'precision=ms'
  if (encoding) {
    url = url + '&encoding=' + encoding
  }
  return url
}
export function createHttpRequest(
  endpointUrl,
  bytesLimit,
  retryMaxSize,
  reportError
) {
  if (retryMaxSize === undefined) {
    retryMaxSize = -1
  }
  var exitAttempts = new WeakMap()
  const isExitPayload = payload => payload.$rPageHidden || exitAttempts.has(payload)
  var retryState = newRetryState(retryMaxSize, isExitPayload)
  var sendStrategyForRetry = function (payload, onResponse) {
    return fetchStrategyWithFallback(endpointUrl, payload, onResponse, isExitPayload(payload))
  }
  var sendWithRetry = function (payload, urgent) {
    sendWithRetryStrategy(
      payload,
      retryState,
      sendStrategyForRetry,
      endpointUrl,
      reportError,
      urgent
    )
  }

  function sendExitBeacon(payload) {
    var queued = trySendBeacon(endpointUrl, bytesLimit, payload)
    if (queued !== false) {
      exitAttempts.set(payload, queued)
      if (queued !== true) notifyPermanentDrop(payload, 'beacon_unconfirmed')
    }
    return queued
  }

  function claimExitPayload(payload) {
    if (payload && !exitAttempts.has(payload) && isPayloadValid(payload)) {
      exitAttempts.set(payload, undefined)
      if (!retryState.$rPendingPayloads.has(payload)) return payload
    }
  }

  function flushOnExit(bytesBudget, currentPayload, result) {
    var reservedBytes = 0
    var unconfirmed = false
    function trySend(payload) {
      var exitBytesCount = getExitBytesCount(payload)
      if (reservedBytes + exitBytesCount > bytesBudget) return false
      var queued = sendExitBeacon(payload)
      if (queued === false) return false
      // A host wrapper may throw after native admission. Reserve the bytes
      // and remove this attempt from the queue even without confirmation.
      reservedBytes += exitBytesCount
      if (queued !== true) unconfirmed = true
      return true
    }
    drainQueuedPayloads(retryState, trySend, sendStrategyForRetry, endpointUrl, reportError,
      claimExitPayload(currentPayload))
    if (result) {
      if (currentPayload) {
        result.$rCurrentPayloadSent = exitAttempts.get(currentPayload) === true
        result.$rPending = retryState.$rPendingPayloads.has(currentPayload)
      } else {
        result.$rPending = retryState.$rPendingPayloads.size > 0
        result.$rAllPayloadsSent = !unconfirmed && !result.$rPending
      }
      if (unconfirmed) result.$rUnconfirmed = true
    }
    return reservedBytes
  }

  // Preserve the public transport result for existing callers. Replay only
  // needs the bytes charged by this invocation of the queue owner.
  function sendOnExitWithBudget(bytesBudget, payload) {
    var result = {}
    result.$rBytesCount = flushOnExit(bytesBudget, payload, result)
    return result
  }

  return {
    send: function (payload) {
      sendWithRetry(payload)
    },
    sendOnExit: function (payload, bytesBudget) {
      if (!hasExitBudget(bytesBudget)) {
        if (!claimExitPayload(payload)) return
        if (supportsKeepalive()) {
          // Keep the existing retry queue responsible until the response is
          // known. A queued beacon gives no indication of an intake failure.
          payload.$rKeepalive = true
          sendWithRetry(payload, true)
          return
        }
        if (canResumeOfflineQueue(retryState)) {
          drainQueuedPayloads(retryState, function (head) {
            return sendExitBeacon(head) !== false
          }, sendStrategyForRetry, endpointUrl, reportError, payload)
          return
        }
        if (retryState.$rDraining === 'exit' || retryState.$rOnlineListener || retryState.queuedPayloads.$rOfflineCount) {
          sendWithRetry(payload)
          return
        }
        if (payload.$rEnforceOrder) {
          if (retryState.$rPendingPayloads.size) {
            sendWithRetry(payload)
          } else {
            // Only this head can use the unbudgeted legacy beacon. A nested
            // unload queues dependents until admission or fallback is settled.
            drainQueuedPayloads(retryState, function (head) {
              return head === payload && sendExitBeacon(head) !== false
            }, sendStrategyForRetry, endpointUrl, reportError, payload)
          }
          return
        }
        if (sendExitBeacon(payload) === false) {
          sendWithRetry(payload, true)
        }
        return
      }

      return sendOnExitWithBudget(bytesBudget, payload)
    },
    // Session Replay calls this explicitly on UNLOADING so retry payloads are
    // promoted even when there is no current segment to pass to sendOnExit().
    $rFlushOnExit: flushOnExit,
    $rDrainOnExit: function (bytesBudget) {
      if (!hasExitBudget(bytesBudget)) {
        return {
          $rBytesCount: 0,
          $rAllPayloadsSent: false
        }
      }

      return sendOnExitWithBudget(bytesBudget)
    },
    $rPendingBytes: function () {
      return getPendingPayloadsBytesCount(retryState)
    }
  }
}

function hasExitBudget(bytesBudget) {
  return typeof bytesBudget === 'number' && isFinite(bytesBudget) && bytesBudget >= 0
}

function getExitBytesCount(payload) {
  var bytesCount =
    payload && typeof payload.$rExitBytesCount === 'number'
      ? payload.$rExitBytesCount
      : payload && payload.bytesCount
  return typeof bytesCount === 'number' && isFinite(bytesCount)
    ? Math.max(bytesCount, 0)
    : 0
}

function supportsKeepalive() {
  return typeof fetch === 'function' && typeof Request === 'function' &&
    'keepalive' in (Request.prototype || {})
}

// Standalone RUM and Logs bundles share the browser's keepalive quota.
function reserveKeepalive(bytes) {
  var page = getGlobalObject()
  var budget = page.__gcBrowserKeepalive || (page.__gcBrowserKeepalive = { bytes: 0 })
  if (budget.bytes + bytes <= 60000) {
    budget.bytes += bytes
    return budget
  }
}

// A query parameter survives WebKit's Resource Timing URL normalization.
// Observe the exact request URL; a completed timing is not an intake acknowledgement.
function trackBeacon(budget, url, bytes) {
  if (!budget.beacons) {
    const pending = new SDKMap()
    const observer = new PerformanceObserver(function (list) {
      list.getEntries().forEach(function (entry) {
        if (entry.responseEnd > 0 && (entry.initiatorType === 'beacon' || entry.initiatorType === 'other')) {
          release(entry.name)
        }
      })
    })
    function onPolicyViolation(event) {
      if (event.isTrusted && event.disposition === 'enforce' && event.effectiveDirective === 'connect-src') {
        release(event.blockedURI)
      }
    }
    function release(name) {
      if (!pending.has(name)) return
      budget.bytes -= pending.get(name)
      pending.delete(name)
      if (!pending.size) {
        budget.beacons = undefined
        try {
          observer.disconnect()
          document.removeEventListener('securitypolicyviolation', onPolicyViolation, true)
        } catch (_) { /* Cleanup must preserve the native Beacon admission result. */ }
      }
    }
    observer.observe({ entryTypes: ['resource'] })
    try {
      document.addEventListener('securitypolicyviolation', onPolicyViolation, true)
    } catch (error) {
      observer.disconnect()
      throw error
    }
    budget.beacons = { pending, release }
  }
  budget.beacons.pending.set(url, bytes)
  return budget.beacons.release
}

function trySendBeacon(endpointUrl, bytesLimit, payload) {
  if (navigator.onLine === false) return false
  var invoked = false
  var release
  try {
    var beacon = navigator.sendBeacon
    if (typeof beacon !== 'function' || !(payload.bytesCount < bytesLimit)) return false
    var url = addBatchPrecision(endpointUrl, payload.encoding)
    var body = payload.type ? new Blob([payload.data], { type: payload.type }) : payload.data
    if (supportsKeepalive()) {
      var bytes = Math.max(1, getExitBytesCount(payload))
      url = buildUrl(url, document.baseURI).href.split('#')[0]
      var budget = reserveKeepalive(bytes)
      if (!budget) return false
      budget.sequence = (budget.sequence || 0) + 1
      url += '&gc_beacon=' + budget.sequence
      try {
        release = trackBeacon(budget, url, bytes)
      } catch (_) {
        budget.bytes -= bytes
        return false
      }
    }
    invoked = true
    var accepted = beacon.call(navigator, url, body)
    if (accepted === false && release) release(url)
    return accepted
  } catch (e) {
    reportBeaconError(e)
    // Failure before invocation is safe to fall back from. Once invoked,
    // an exception gives no indication whether the browser queued the body.
    return invoked ? undefined : false
  }
}
var hasReportedBeaconError = false

function reportBeaconError(e) {
  if (!hasReportedBeaconError) {
    hasReportedBeaconError = true
    addTelemetryError(e)
  }
}
export function fetchStrategyWithFallback(
  endpointUrl,
  payload,
  onResponse,
  isExit
) {
  var url = addBatchPrecision(endpointUrl, payload.encoding)
  // A custom header turns a cross-origin exit POST into a preflight.
  // Preserve simple Beacon-compatible bodies through fetch/XHR fallbacks and retries.
  var timestamp = !isExit || getLinkElementOrigin(buildUrl(url, document.baseURI)) === (window.origin || getLocationOrigin())
    ? Date.now().toString() : undefined
  if (typeof fetch === 'function') {
    return sendFetch(url, payload, onResponse, timestamp)
  } else {
    return sendXHR(url, payload, onResponse, timestamp)
  }
}

function sendXHR(url, payload, onResponse, timestamp) {
  const data = payload.data
  const request = new XMLHttpRequest()
  request.open('POST', url, true)
  if (data instanceof Blob) {
    request.setRequestHeader('Content-Type', data.type)
  } else if (payload.type) {
    request.setRequestHeader('Content-Type', payload.type)
  }
  if (timestamp) request.setRequestHeader('x-client-timestamp', timestamp)
  addEventListener(
    request,
    'loadend',
    function () {
      if (typeof onResponse === 'function') {
        onResponse({ status: request.status })
      }
    },
    {
      once: true
    }
  )
  request.send(data)
  return request
}
function sendFetch(url, payload, onResponse, timestamp) {
  const controller =
    typeof AbortController === 'function' && new AbortController()
  const fetchOption = {
    method: 'POST',
    body: payload.data,
    mode: 'cors'
  }
  const headers = {}
  if (timestamp) headers['x-client-timestamp'] = timestamp
  if (payload.type) {
    headers['Content-Type'] = payload.type
  }
  fetchOption.headers = headers
  if (controller) {
    fetchOption.signal = controller.signal
  }

  var budget
  var reservedBytes = 0
  if (payload.$rKeepalive) {
    // Standalone bundles in the same page share one budget. Reserve before
    // calling fetch so a synchronous reentry sees this request too.
    try {
      var bytes = getExitBytesCount(payload)
      budget = reserveKeepalive(bytes)
      if (budget) {
        reservedBytes = bytes
        fetchOption.keepalive = true
      }
    } catch (_) {
      // A host that disallows the shared property still gets ordinary fetch.
    }
  }

  function release() {
    if (reservedBytes) {
      budget.bytes -= reservedBytes
      reservedBytes = 0
    }
  }
  try {
    fetch(url, fetchOption).then(
      monitor(function (response) {
        // Fetch resolves at headers. The browser can still charge the upload
        // until its response ends. Discard intake bytes without buffering them.
        try {
          if (reservedBytes && response.body && !response.body.locked) {
            readBytesFromStream(response.body, release, { bytesLimit: Infinity, collectStreamBody: false })
          } else {
            release()
          }
        } catch (_) {
          release()
        }
        if (typeof onResponse === 'function') {
          onResponse({ status: response.status, type: response.type })
        }
      }),
      monitor(function () {
        release()
        if (typeof onResponse === 'function') onResponse({ status: 0 })
      })
    )
  } catch (error) {
    release()
    throw error
  }
  if (controller) {
    return controller
  }
}
