const fs = require('fs')
const path = require('path')
const { spawnSync } = require('child_process')

// The full bundle includes DOM/Canvas 2D replay, framework plugin support,
// forced-session renewal, bridged WebView lifecycle boundaries, and the v3.3.6
// experimental WebSocket collector, including readable end-View paths, and
// privacy-aware Shadow DOM action names/selectors, Wujie cross-realm
// form/Canvas fallbacks, bounded acknowledged Replay delivery under
// memory/network pressure, and stable Visitor ID request headers with
// origin-safe matching, same-timestamp reset ordering, cross-realm Request
// preservation, retry-safe native XHR semantics, immediate first-View delivery,
// native Visitor ID bridge preference with safe Web fallback, and retained
// exit batches with first-eligible-View delivery.
// The optional WebGL implementation has its own package and size gate.  Keep
// this budget close to the measured base artifact, including the atomic full
// snapshot and ordered retry recovery paths, so it cannot drift back into the
// main package unnoticed.
// Private Map compatibility and safe public-API construction add 7597 raw /
// 2291 gzip bytes over bdaf616 (339008 / 112994), including the embedded worker.
// v3.3.20 CI measures 346989 raw / 115300 gzip with sampled-session View
// refresh. The following budget also includes synthetics correlation.
// Synthetics correlation adds 655 raw / 242 gzip bytes over dev dad1b0e
// (347081 / 115416), whose raw artifact already exceeded the previous budget.
// Synchronous urgent-flush preparation adds 242 raw / 75 gzip bytes over the
// timeOrigin-fixed baseline (347748 / 115659); measured: 347990 / 115734.
// Terminal pagehide fallback and Replay guards add 191 raw / 75 gzip bytes
// over dev 14d799c (348029 / 115748); measured: 348220 / 115823.
// One synchronous terminal View refresh adds 33 raw / 18 gzip bytes over
// dev e9ab5a0; measured: 348253 / 115841.
// Bounded navigation retries, validated legacy timing and capture-phase Bridge
// restore add 287 raw / 87 gzip bytes over dev d603b3e (348136 / 115793).
// Deferring/coalescing Bridge restores and canceling pending tasks adds another
// 175 raw / 62 gzip bytes; measured: 348598 / 115942.
// Initialization notifications, exit delivery and cross-window click recognition.
// Hash-route query isolation, the terminal Worker guard and bounded Replay retries.
// Replay metadata and initial referrer filtering add 236 raw / 99 gzip bytes.
// Validated plugin binding and initial document Resource URL filtering.
// Shared history cleanup and one-shot plugin callback release add 21 raw bytes.
// Passive Fetch timing correlation, including partially exposed timings and transport fields.
const RUM_BUNDLE_RAW_BYTES_LIMIT = 357302
// Initial replay snapshot throttling and visibility-aware retry add 142 gzip bytes (119139 -> 119281).
// Nested form text masking, XHTML updates and bounded Canvas privacy traversal.
const RUM_BUNDLE_GZIP_BYTES_LIMIT = 119339
// Size-sensitive applications can use the slim package, which intentionally
// omits Session Replay while retaining shared DOM privacy enforcement for RUM
// Action names. Gate it independently so growth in the full feature set never
// weakens the lightweight distribution's contract.
// v3.3.20 CI measures 174548 raw / 56395 gzip with the same View refresh.
// Slim correlation adds 629 raw / 200 gzip bytes over dev dad1b0e
// (174640 / 56526); measured candidate: 175269 / 56726.
// The same transport boundary adds 260 raw / 73 gzip bytes; measured:
// 175541 / 56802. Preserve the full exit behavior in the slim build too.
// Terminal pagehide adds 160 raw / 56 gzip bytes over dev 14d799c;
// measured: 175740 / 56879.
// The same terminal View refresh adds 33 raw / 16 gzip bytes;
// measured: 175773 / 56895.
// The same fixes add 287 raw / 90 gzip bytes over dev d603b3e
// (175664 / 56864); measured candidate: 175951 / 56954.
// Deferred Bridge restores add another 175 raw / 61 gzip bytes;
// measured: 176126 / 57015.
// The shared View and transport changes add 99 raw bytes to Slim.
// Shared View URL policy adds 208 raw / 80 gzip bytes.
// Slim shares the same Fetch collection and timing fallback.
const RUM_SLIM_BUNDLE_RAW_BYTES_LIMIT = 184589
const RUM_SLIM_BUNDLE_GZIP_BYTES_LIMIT = 59982
// This list mirrors the enumerable API exposed by makeRumPublicApi(),
// makeSessionReplayPublicApi(), and makePublicApi().  Keep it explicit so a
// production-only property mangle cannot silently rename a public method.
const RUM_PUBLIC_API_KEYS = [
  'addAction',
  'addDebugSession',
  'addError',
  'addResource',
  'addRumGlobalContext',
  'addTiming',
  'addTypeAction',
  'appendResourceContext',
  'clearDebugSession',
  'clearGlobalContext',
  'clearUser',
  'createResourceTrackerId',
  'finishResource',
  'flushReplayMutationsForDebug',
  'getAutoCanvasSnapshotDebugHistoryForDebug',
  'getCanvasMutationHistoryForDebug',
  'getDebugSession',
  'getDomMutationHistoryForDebug',
  'getGlobalContext',
  'getInitConfiguration',
  'getInternalContext',
  'getLastAutoCanvasSnapshotResultForDebug',
  'getLastCanvasMutationForDebug',
  'getLastDomMutationForDebug',
  'getLastReplaySegmentFlushForDebug',
  'getRemoteConfiguration',
  'getReplayPerformanceForDebug',
  'getReplaySegmentFlushHistoryForDebug',
  'getResource',
  'getRumGlobalContext',
  'getSerializedNodeIdForDebug',
  'getUser',
  'getViewContext',
  'init',
  'isRecording',
  'onReady',
  'removeGlobalContextProperty',
  'removeRumGlobalContext',
  'removeUser',
  'removeUserProperty',
  'resetVisitorId',
  'setForcedSession',
  'setGlobalContext',
  'setGlobalContextProperty',
  'setResourceContext',
  'setRumGlobalContext',
  'setUser',
  'setUserProperty',
  'setViewContext',
  'setViewContextProperty',
  'setViewName',
  'snapshotCanvas',
  'startSession',
  'startSessionReplayRecording',
  'startView',
  'stopSession',
  'stopSessionReplayRecording',
  'takeSubsequentFullSnapshot'
]
const RUM_SLIM_PUBLIC_API_KEYS = [
  'addAction',
  'addDebugSession',
  'addError',
  'addResource',
  'addRumGlobalContext',
  'addTiming',
  'addTypeAction',
  'appendResourceContext',
  'clearDebugSession',
  'clearGlobalContext',
  'clearUser',
  'createResourceTrackerId',
  'finishResource',
  'getDebugSession',
  'getGlobalContext',
  'getInitConfiguration',
  'getInternalContext',
  'getRemoteConfiguration',
  'getResource',
  'getRumGlobalContext',
  'getUser',
  'getViewContext',
  'init',
  'onReady',
  'removeGlobalContextProperty',
  'removeRumGlobalContext',
  'removeUser',
  'removeUserProperty',
  'resetVisitorId',
  'setForcedSession',
  'setGlobalContext',
  'setGlobalContextProperty',
  'setResourceContext',
  'setRumGlobalContext',
  'setUser',
  'setUserProperty',
  'setViewContext',
  'setViewContextProperty',
  'setViewName',
  'startSession',
  'startView',
  'stopSession'
]
const repositoryRoot = path.resolve(__dirname, '..')
const bundleProfileName = process.argv[3] || 'full'
const bundleProfiles = {
  full: {
    label: 'RUM bundle',
    rawBytesLimit: RUM_BUNDLE_RAW_BYTES_LIMIT,
    gzipBytesLimit: RUM_BUNDLE_GZIP_BYTES_LIMIT,
    publicApiKeys: RUM_PUBLIC_API_KEYS
  },
  dom: {
    label: 'RUM DOM replay bundle',
    rawBytesLimit: 330000,
    gzipBytesLimit: 111092,
    publicApiKeys: RUM_PUBLIC_API_KEYS
  },
  slim: {
    label: 'RUM slim bundle',
    rawBytesLimit: RUM_SLIM_BUNDLE_RAW_BYTES_LIMIT,
    gzipBytesLimit: RUM_SLIM_BUNDLE_GZIP_BYTES_LIMIT,
    publicApiKeys: RUM_SLIM_PUBLIC_API_KEYS
  }
}
const bundleProfile = bundleProfiles[bundleProfileName]
if (!bundleProfile) fail(`Unknown bundle profile: ${bundleProfileName}`)
const bundlePath = process.argv[2]
  ? path.resolve(process.argv[2])
  : path.join(repositoryRoot, 'packages/rum/bundle/dataflux-rum.js')

if (!fs.existsSync(bundlePath)) {
  fail(`RUM bundle not found: ${bundlePath}`)
}

const publicApiResult = inspectPublicApi(
  bundlePath,
  bundleProfile.publicApiKeys
)
const rawBytes = fs.statSync(bundlePath).size
const gzipResult = spawnSync('gzip', ['-9', '-n', '-c', bundlePath], {
  encoding: null,
  maxBuffer: 5 * 1024 * 1024
})

if (gzipResult.error) {
  fail(`Unable to run deterministic gzip size check: ${gzipResult.error.message}`)
}
if (gzipResult.status !== 0) {
  fail(
    `Deterministic gzip size check failed: ${String(
      gzipResult.stderr || ''
    ).trim()}`
  )
}

const gzipBytes = gzipResult.stdout.length
console.log(
  [
    `${bundleProfile.label}: ${path.relative(repositoryRoot, bundlePath)}`,
    `public API: ${publicApiResult.apiKeyCount} methods (contract verified)`,
    `raw: ${rawBytes} / ${bundleProfile.rawBytesLimit} bytes`,
    `gzip -9 -n: ${gzipBytes} / ${bundleProfile.gzipBytesLimit} bytes`
  ].join('\n')
)

const failures = []
if (rawBytes > bundleProfile.rawBytesLimit) {
  failures.push(
    `raw size exceeds the limit by ${
      rawBytes - bundleProfile.rawBytesLimit
    } bytes`
  )
}
if (gzipBytes > bundleProfile.gzipBytesLimit) {
  failures.push(
    `gzip size exceeds the limit by ${
      gzipBytes - bundleProfile.gzipBytesLimit
    } bytes`
  )
}
if (failures.length) {
  fail(failures.join('; '))
}

function inspectPublicApi(bundlePath, expectedPublicApiKeys) {
  var previousDatafluxRum = globalThis.DATAFLUX_RUM
  var hadDatafluxRum = Object.prototype.hasOwnProperty.call(
    globalThis,
    'DATAFLUX_RUM'
  )

  try {
    delete globalThis.DATAFLUX_RUM
    delete require.cache[require.resolve(bundlePath)]
    require(bundlePath)

    var publicApi = globalThis.DATAFLUX_RUM
    if (!publicApi || typeof publicApi !== 'object') {
      throw new Error('DATAFLUX_RUM global was not created')
    }

    var actualKeys = Object.keys(publicApi).sort()
    var expectedKeys = expectedPublicApiKeys.slice().sort()
    var missingKeys = expectedKeys.filter((key) => !actualKeys.includes(key))
    var unexpectedKeys = actualKeys.filter(
      (key) => !expectedKeys.includes(key)
    )
    var nonFunctionKeys = expectedKeys.filter(
      (key) => typeof publicApi[key] !== 'function'
    )
    var failures = []

    if (missingKeys.length) {
      failures.push(`missing methods: ${missingKeys.join(', ')}`)
    }
    if (unexpectedKeys.length) {
      failures.push(`unexpected methods: ${unexpectedKeys.join(', ')}`)
    }
    if (nonFunctionKeys.length) {
      failures.push(`non-function methods: ${nonFunctionKeys.join(', ')}`)
    }
    if (typeof publicApi._setDebug !== 'function') {
      failures.push('hidden _setDebug method is missing or not a function')
    }
    if (failures.length) {
      throw new Error(failures.join('; '))
    }

    return { apiKeyCount: actualKeys.length }
  } catch (error) {
    fail(`RUM public API contract check failed: ${error.message}`)
  } finally {
    if (hadDatafluxRum) {
      globalThis.DATAFLUX_RUM = previousDatafluxRum
    } else {
      delete globalThis.DATAFLUX_RUM
    }
  }
}

function fail(message) {
  console.error(message)
  process.exit(1)
}
