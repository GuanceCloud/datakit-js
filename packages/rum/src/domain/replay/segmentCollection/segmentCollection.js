import {
  ONE_SECOND,
  SDKMap,
  LifeCycleEventType,
  isPageExitReason,
  PageExitReason,
  assign,
  addTelemetryDebug,
  dateNow,
  setTimeout,
  clearTimeout
} from '@cloudcare/browser-core'
import { IncrementalSource, RecordType } from '../../../types'
import { buildReplayPayload } from './buildReplayPayload'
import { createSegment } from './segment'
import {
  isSessionReplayTimeAnchor,
  SESSION_REPLAY_TIME_ANCHOR_BACKPRESSURE_RESERVE
} from '../timeAnchor'

export var SEGMENT_DURATION_LIMIT = 5 * ONE_SECOND
/**
 * beacon payload max queue size implementation is 64kb
 * ensure that we leave room for logs, rum and potential other users
 */
export var SEGMENT_BYTES_LIMIT = 60000
var SEGMENT_PENDING_RAW_BYTES_LIMIT = 4 * 1024 * 1024
var LOCKED_SEGMENTS_LIMIT = 12
var REPLAY_MEMORY_BUDGET_BYTES = 48 * 1024 * 1024
var CANVAS_FLUSH_MIN_INTERVAL = 250
var MAX_CONSECUTIVE_FULL_SNAPSHOT_FAILURES = 3

// Segments are the main data structure for session replays. They contain context information used
// for indexing or UI needs, and a list of records (RRWeb 'events', renamed to avoid confusing
// namings). They are stored without any processing from the intake, and fetched one after the
// other while a session is being replayed. Their encoding (deflate) are carefully crafted to allow
// concatenating multiple segments together. Segments have a size overhead (metadata), so our goal is to
// build segments containing as many records as possible while complying with the various flush
// strategies to guarantee a good replay quality.
//
// When the recording starts, a segment is initially created.  The segment is flushed (finalized and
// sent) based on various events (non-exhaustive list):
//
// * the page visibility change or becomes to unload
// * the segment duration reaches a limit
// * the encoded segment bytes count reaches a limit
// * ...
//
// A segment cannot be created without its context.  If the RUM session ends and no session id is
// available when creating a new segment, records will be ignored, until the session is renewed and
// a new session id is available.
//
// Empty segments (segments with no record) aren't useful and should be ignored.
//
// To help investigate session replays issues, each segment is created with a "creation reason",
// indicating why the session has been created.

export function startSegmentCollection(
  lifeCycle,
  configuration,
  sessionManager,
  viewContexts,
  httpRequest,
  encoder,
  isLocked = false,
  additionalOptions
) {
  return doStartSegmentCollection(
    lifeCycle,
    function () {
      return computeSegmentContext(configuration, sessionManager, viewContexts)
    },
    httpRequest,
    encoder,
    isLocked,
    assign(
      {
        flushCanvasImmediately: configuration.replayCanvasFlushImmediately,
        pendingRawBytesLimit: SEGMENT_PENDING_RAW_BYTES_LIMIT,
        beforePageExitFlush: undefined,
        onReplayResetNeeded: undefined,
        onReplayResetExhausted: undefined,
        onSegmentFlushed: undefined
      },
      additionalOptions
    )
  )
}

var SegmentCollectionStatus = {
  WaitingForInitialRecord: 0,
  SegmentPending: 1,
  Stopped: 2
}

export function doStartSegmentCollection(
  lifeCycle,
  getSegmentContext,
  httpRequest,
  encoder,
  isLocked,
  options
) {
  if (options === undefined) {
    options = {}
  }
  var pendingRawBytesLimit =
    typeof options.pendingRawBytesLimit === 'number'
      ? options.pendingRawBytesLimit
      : SEGMENT_PENDING_RAW_BYTES_LIMIT
  var lockedSegments = []
  var memoryBudget = options.memoryBudget
  var firstLockedSequence = 0
  var reportedDropReasons = {}
  var lastCanvasFlushAt = -Infinity
  var canvasFlushTimeoutId
  var replayResetNeeded = false
  var replayResetReason
  var replayResetNotificationSent = false
  var replayResetNotificationTimeoutId
  var activeBaselineGeneration = 0
  var nextBaselineGeneration = 0
  var baselineGenerationStates = {}
  var transportGenerationStates = {}
  var consecutiveFullSnapshotFailures = 0
  var replayRecoveryExhausted = false
  var lifecycleSubscriptionsStopped = false
  var nextSegmentSequence = 0
  var lastAddRecordWasBackpressured = false
  var backpressuredSerializedRecordData = new WeakMap()
  var unloadingTransportLatched = false
  var unloadingDeliveryBytesRemaining
  var unloadingDeliveryBudgetExhausted = false
  var unloadingRetryPayloadsDrained = false
  var mandatoryRecoveryPending = false
  var bufferCheckoutPending = false
  var activeBaselineTransaction
  var state = {
    $rStatus: SegmentCollectionStatus.WaitingForInitialRecord,
    $rNextReason: 'init',
    $rLocked: isLocked,
    $rGeneration: activeBaselineGeneration
  }
  if (memoryBudget) {
    memoryBudget.$rSegment = getSegmentMemoryUsage
  }
  function prepareRecordsBeforePageExit(pageExitEvent) {
    if (!options.beforePageExitFlush) {
      return
    }
    try {
      return options.beforePageExitFlush(pageExitEvent)
    } catch (error) {
      addTelemetryDebug(
        'Session Replay failed to prepare records before page exit.',
        {
          reason: pageExitEvent && pageExitEvent.reason,
          error: String(error)
        }
      )
    }
  }
  var subscribeViewCreated = lifeCycle.subscribe(
    LifeCycleEventType.VIEW_CREATED,
    function () {
      flushSegment('view_change')
    }
  )
  var unsubscribeViewCreated = subscribeViewCreated.unsubscribe
  var subscribePageExited = lifeCycle.subscribe(
    LifeCycleEventType.PAGE_EXITED,
    function (pageExitEvent) {
      if (
        state.$rStatus === SegmentCollectionStatus.Stopped ||
        pageExitEvent.reason === PageExitReason.PAGE_TERMINATED
      ) {
        // Terminal pagehide refreshes the RUM View but skips Replay work.
        // DOM/Canvas preparation and Replay encoding are too late here.
        return
      }
      prepareRecordsBeforePageExit(pageExitEvent)
      upgradeSegmentTransportsForPageExit(pageExitEvent.reason)
      if (
        state.$rLocked &&
        pageExitEvent.reason === PageExitReason.UNLOADING
      ) {
        firstLockedSequence = nextSegmentSequence + 1
        lockedSegments = []
      }
      flushSegment(pageExitEvent.reason)
      if (flushPendingSegmentEncodingsForUnload(pageExitEvent.reason)) {
        // The synchronous drain releases encoder backpressure. Give staged DOM
        // mutations one final admission pass, then flush that second segment
        // through the same unload-safe transport.
        prepareRecordsBeforePageExit(pageExitEvent)
        flushSegment(pageExitEvent.reason)
        flushPendingSegmentEncodingsForUnload(pageExitEvent.reason)
      }
    }
  )
  var unsubscribePageExited = subscribePageExited.unsubscribe

  function reportDroppedRecord(reason, estimatedBytesCount) {
    if (reportedDropReasons[reason]) {
      return
    }
    reportedDropReasons[reason] = true
    addTelemetryDebug('Session Replay record discarded.', {
      reason: reason,
      estimated_bytes_count: estimatedBytesCount
    })
  }

  function clearReplayResetNotificationTimeout() {
    if (replayResetNotificationTimeoutId !== undefined) {
      clearTimeout(replayResetNotificationTimeoutId)
      replayResetNotificationTimeoutId = undefined
    }
  }

  function getPendingRawBytesCount() {
    return encoder.getPendingRawBytesCount
      ? encoder.getPendingRawBytesCount()
      : 0
  }

  function scheduleReplayResetNotification() {
    if (
      !replayResetNeeded ||
      replayResetNotificationSent ||
      replayResetNotificationTimeoutId !== undefined ||
      !options.onReplayResetNeeded ||
      state.$rStatus === SegmentCollectionStatus.Stopped ||
      getPendingRawBytesCount() > 0
    ) {
      return
    }

    replayResetNotificationTimeoutId = setTimeout(function () {
      replayResetNotificationTimeoutId = undefined
      if (
        !replayResetNeeded ||
        replayResetNotificationSent ||
        state.$rStatus === SegmentCollectionStatus.Stopped ||
        getPendingRawBytesCount() > 0
      ) {
        return
      }
      replayResetNotificationSent = true
      options.onReplayResetNeeded(replayResetReason)
    }, 0)
  }

  function markReplayResetNeeded(reason, shouldNotifyAgain) {
    if (!replayResetNeeded || shouldNotifyAgain) {
      replayResetReason = reason
      replayResetNotificationSent = false
      if (shouldNotifyAgain) {
        clearReplayResetNotificationTimeout()
      }
    }
    replayResetNeeded = true
    scheduleReplayResetNotification()
  }

  function clearReplayResetNeeded() {
    replayResetNeeded = false
    replayResetReason = undefined
    replayResetNotificationSent = false
    clearReplayResetNotificationTimeout()
  }

  function unsubscribeLifecycle() {
    if (lifecycleSubscriptionsStopped) {
      return
    }
    lifecycleSubscriptionsStopped = true
    unsubscribeViewCreated()
    unsubscribePageExited()
  }

  function exhaustReplayRecovery(reason) {
    if (replayRecoveryExhausted) {
      return
    }
    replayRecoveryExhausted = true
    clearReplayResetNeeded()
    clearCanvasFlushTimeout()
    firstLockedSequence = nextSegmentSequence + 1
    lockedSegments = []
    baselineGenerationStates = {}
    transportGenerationStates = {}
    if (state.$rStatus === SegmentCollectionStatus.SegmentPending) {
      // A dependent segment can already exist when the asynchronous failure
      // of the third replacement baseline arrives. Finalize-discard its
      // shared deflate stream before stopping, otherwise a later explicit
      // recorder restart can prepend these abandoned bytes to the new
      // baseline.
      discardCurrentSegment('recovery_exhausted')
    }
    state = {
      $rStatus: SegmentCollectionStatus.Stopped,
      $rLocked: false
    }
    unsubscribeLifecycle()
    if (options.onReplayResetExhausted) {
      options.onReplayResetExhausted(reason)
    }
  }

  function failBaselineGeneration(
    baselineGeneration,
    reason,
    isFullSnapshotFailure
  ) {
    if (baselineGeneration > 0) {
      baselineGenerationStates[baselineGeneration] = 'invalid'
    }
    if (baselineGeneration !== activeBaselineGeneration) {
      tryCleanupBaselineGeneration(baselineGeneration)
      return
    }

    if (isFullSnapshotFailure) {
      consecutiveFullSnapshotFailures += 1
      if (
        consecutiveFullSnapshotFailures >=
        MAX_CONSECUTIVE_FULL_SNAPSHOT_FAILURES
      ) {
        exhaustReplayRecovery(reason)
        return
      }
    }
    markReplayResetNeeded(reason, true)
  }

  function tryCleanupBaselineGeneration(baselineGeneration) {
    if (
      baselineGeneration <= 0 ||
      baselineGeneration === activeBaselineGeneration ||
      (transportGenerationStates[baselineGeneration] &&
        transportGenerationStates[baselineGeneration].$rPendingFlushes.size)
    ) {
      return
    }
    delete baselineGenerationStates[baselineGeneration]
    delete transportGenerationStates[baselineGeneration]
  }

  function getTransportGenerationState(baselineGeneration) {
    if (!transportGenerationStates[baselineGeneration]) {
      transportGenerationStates[baselineGeneration] = {
        $rFirstDroppedSequence: Infinity,
        $rPendingFlushes: new SDKMap()
      }
    }
    return transportGenerationStates[baselineGeneration]
  }

  function clearCanvasFlushTimeout() {
    if (canvasFlushTimeoutId !== undefined) {
      clearTimeout(canvasFlushTimeoutId)
      canvasFlushTimeoutId = undefined
    }
  }

  function upgradeSegmentTransportsForPageExit(flushReason) {
    if (!isPageExitReason(flushReason)) {
      return
    }
    var exitState =
      flushReason === PageExitReason.HIDDEN
        ? PageExitReason.HIDDEN
        : true
    if (flushReason === PageExitReason.UNLOADING) {
      unloadingTransportLatched = true
      if (unloadingDeliveryBytesRemaining === undefined) {
        unloadingDeliveryBytesRemaining = SEGMENT_BYTES_LIMIT
      }
      drainRetryPayloadsForUnload()
    }
    Object.keys(transportGenerationStates).forEach(function (generation) {
      transportGenerationStates[generation].$rPendingFlushes.forEach(function (transport) {
        transport.$rExit = exitState
      })
    })
  }

  function flushPendingSegmentEncodingsSync() {
    if (encoder.flushPendingActionsSync) {
      encoder.flushPendingActionsSync(SEGMENT_BYTES_LIMIT)
      return true
    }
    return false
  }

  function drainRetryPayloadsForUnload() {
    if (unloadingRetryPayloadsDrained) {
      return
    }
    unloadingRetryPayloadsDrained = true
    flushOnUnload()
  }

  function flushOnUnload(payload, estimatedBytes) {
    var usedBytes
    if (httpRequest.$rFlushOnExit) {
      usedBytes = httpRequest.$rFlushOnExit(unloadingDeliveryBytesRemaining, payload)
    } else {
      // Older injected transports can reject a suffix instead of retaining it.
      var result
      if (payload) result = httpRequest.sendOnExit(payload, unloadingDeliveryBytesRemaining)
      else if (httpRequest.$rDrainOnExit) result = httpRequest.$rDrainOnExit(unloadingDeliveryBytesRemaining)
      if (result && typeof result.$rBytesCount === 'number' && isFinite(result.$rBytesCount) && result.$rBytesCount >= 0) {
        usedBytes = result.$rBytesCount
        var refused = payload ? !result.$rCurrentPayloadSent : result.$rAllPayloadsSent === false
        if (refused && !result.$rPending && !result.$rUnconfirmed) {
          unloadingDeliveryBudgetExhausted = true
          if (payload) reportDroppedRecord('page_exit_delivery_budget', estimatedBytes)
        }
      } else {
        usedBytes = estimatedBytes || 0
      }
    }
    unloadingDeliveryBytesRemaining = Math.max(0, unloadingDeliveryBytesRemaining - usedBytes)
  }

  function flushPendingSegmentEncodingsForUnload(flushReason) {
    return (
      flushReason === PageExitReason.UNLOADING &&
      flushPendingSegmentEncodingsSync()
    )
  }

  function handlePermanentTransportDrop(segmentResult, reason) {
    // Keep earlier segments valid even if they are still encoding or queued.
    var generation = segmentResult.$rTransportGeneration
    generation.$rFirstDroppedSequence = Math.min(generation.$rFirstDroppedSequence, segmentResult.$rSequence)
    if (
      state.$rStatus === SegmentCollectionStatus.Stopped ||
      replayRecoveryExhausted
    ) {
      return
    }
    var dropReason = 'transport_' + reason
    reportDroppedRecord(dropReason, 0)
    if (segmentResult.$rGeneration === activeBaselineGeneration) {
      markReplayResetNeeded(dropReason, true)
    }
  }

  function sendSegment(segmentResult) {
    function isValid() {
      return segmentResult.$rSequence < segmentResult.$rTransportGeneration.$rFirstDroppedSequence
    }
    if (!isValid()) return
    const metadata = segmentResult.$rMetadata
    const encoderResult = segmentResult.$rEncoder
    if (
      __BUILD_ENV__REPLAY_DEBUG_ENABLED__ &&
      options.onSegmentFlushed
    ) {
      options.onSegmentFlushed({
        creationReason: metadata.creation_reason,
        flushReason: segmentResult.$rReason,
        recordsCount: metadata.records_count,
        recordCountsByType: segmentResult.$rCounts,
        start: metadata.start,
        end: metadata.end,
        indexInView: metadata.index_in_view,
        rawBytesCount: encoderResult.rawBytesCount
      })
    }
    var shouldUseExitTransport =
      !segmentResult.$rRegular &&
      (segmentResult.$rExit === true ||
        unloadingTransportLatched)
    var payload = buildReplayPayload(encoderResult.output, metadata, encoderResult.rawBytesCount)
    var estimatedDeliveryBytesCount = payload.$rExitBytesCount
    if (shouldUseExitTransport && unloadingTransportLatched && unloadingDeliveryBudgetExhausted) {
      reportDroppedRecord('page_exit_delivery_budget', estimatedDeliveryBytesCount)
      return
    }

    payload.$rEnforceOrder = true
    payload.$rPageHidden = !shouldUseExitTransport && segmentResult.$rExit === PageExitReason.HIDDEN
    payload.$rKeepalive = payload.$rPageHidden && estimatedDeliveryBytesCount <= SEGMENT_BYTES_LIMIT
    payload.$rIsValid = isValid
    payload.$rOnPermanentDrop = function (reason) {
      handlePermanentTransportDrop(segmentResult, reason)
    }
    // Blob owns the encoded bytes after buildReplayPayload(). Release the
    // original Uint8Array reference while transport callbacks keep only the
    // generation metadata.
    segmentResult.$rEncoder = undefined

    if (shouldUseExitTransport && unloadingTransportLatched) {
      flushOnUnload(payload, estimatedDeliveryBytesCount)
    } else if (shouldUseExitTransport) {
      httpRequest.sendOnExit(payload)
    } else {
      httpRequest.send(payload)
    }
  }

  function retainLockedSegment(segmentResult) {
    // Locked error-session buffers are only delivered after checkout. Clear
    // any historical page-exit hint so a later unlock uses regular transport.
    segmentResult.$rExit = false
    segmentResult.$rRegular = true
    if (replayResetNeeded) {
      // A valid replacement snapshot clears the reset before delivery.
      return
    }
    if (segmentResult.$rMetadata.has_full_snapshot) {
      firstLockedSequence = segmentResult.$rSequence
      lockedSegments = []
    }
    lockedSegments.push(segmentResult)

    if (
      lockedSegments.length > LOCKED_SEGMENTS_LIMIT ||
      (memoryBudget &&
        getSegmentMemoryUsage() + memoryBudget.$rRecord() >
          REPLAY_MEMORY_BUDGET_BYTES)
    ) {
      // Incremental segments form a dependency chain. Keeping the anchor while
      // deleting a middle segment can leave later records referencing nodes the
      // player never received. Retire the whole lock generation and admit no
      // more incrementals until a replacement full snapshot starts a new chain.
      firstLockedSequence = nextSegmentSequence + 1
      lockedSegments = []
      markReplayResetNeeded('locked_buffer_capacity')
      // Records already admitted to the current segment still belong to the
      // overflowing lock epoch. Finalize that segment now so its immutable
      // epoch can reject the result, and force the replacement Full Snapshot
      // to start a clean segment.
      flushSegment('locked_buffer_capacity')
    }
  }

  function getLockedSegmentsBytesCount() {
    return lockedSegments.reduce(function (bytesCount, segmentResult) {
      var encoderResult = segmentResult.$rEncoder
      return (
        bytesCount +
        (encoderResult &&
          typeof encoderResult.outputBytesCount === 'number'
          ? encoderResult.outputBytesCount
          : 0)
      )
    }, 0)
  }

  function getSegmentMemoryUsage() {
    return (
      getPendingRawBytesCount() +
      getLockedSegmentsBytesCount() +
      (typeof httpRequest.$rPendingBytes === 'function'
        ? httpRequest.$rPendingBytes()
        : 0)
    )
  }

  function drainLockedSegments() {
    const segmentsToSend = lockedSegments
    lockedSegments = []
    if (
      segmentsToSend.length > 0 &&
      !segmentsToSend.some(function (segmentResult) {
        return segmentResult.$rMetadata.has_full_snapshot
      })
    ) {
      markReplayResetNeeded('locked_buffer_missing_full_snapshot')
      return
    }
    segmentsToSend.forEach(function (segmentResult) {
      segmentResult.$rExit = false
      segmentResult.$rRegular = true
      sendSegment(segmentResult)
    })
  }

  function deliverSegmentResult(segmentResult) {
    if (!segmentResult.$rLocked) {
      sendSegment(segmentResult)
      return
    }
    if (
      segmentResult.$rSequence < firstLockedSequence ||
      segmentResult.$rReason === 'buffer_checkout' ||
      segmentResult.$rReason === 'stop' ||
      segmentResult.$rReason === PageExitReason.UNLOADING
    ) {
      return
    }
    if (state.$rLocked) {
      retainLockedSegment(segmentResult)
    } else {
      segmentResult.$rExit = false
      segmentResult.$rRegular = true
      sendSegment(segmentResult)
    }
  }

  function confirmBaselineGeneration(baselineGeneration, segmentResult) {
    if (
      replayRecoveryExhausted ||
      baselineGenerationStates[baselineGeneration] === 'invalid'
    ) {
      return
    }
    baselineGenerationStates[baselineGeneration] = 'confirmed'
    if (
      baselineGeneration === activeBaselineGeneration &&
      (!replayResetNeeded ||
        !segmentResult.$rLocked ||
        segmentResult.$rSequence >= firstLockedSequence)
    ) {
      consecutiveFullSnapshotFailures = 0
      clearReplayResetNeeded()
    }

    deliverSegmentResult(segmentResult)
  }

  function handleSuccessfulSegment(baselineGeneration, segmentResult) {
    if (segmentResult.$rMetadata.has_full_snapshot) {
      confirmBaselineGeneration(baselineGeneration, segmentResult)
      return
    }
    if (baselineGeneration === 0) {
      deliverSegmentResult(segmentResult)
      return
    }

    var baselineState = baselineGenerationStates[baselineGeneration]
    if (baselineState === 'confirmed') {
      deliverSegmentResult(segmentResult)
    } else if (
      baselineState !== 'invalid' &&
      baselineGeneration === activeBaselineGeneration &&
      !replayRecoveryExhausted
    ) {
      failBaselineGeneration(
        baselineGeneration,
        'missing_full_snapshot',
        false
      )
    }
  }

  function resetState(flushReason) {
    if (flushReason !== 'stop') {
      state = {
        $rStatus: SegmentCollectionStatus.WaitingForInitialRecord,
        $rNextReason: flushReason,
        $rLocked: state.$rLocked,
        $rGeneration: activeBaselineGeneration
      }
    } else {
      state = {
        $rStatus: SegmentCollectionStatus.Stopped,
        $rLocked: false
      }
    }
  }

  function handleFlushedSegment(
    flushReason,
    wasLocked,
    baselineGeneration,
    metadata,
    encoderResult,
    recordCountsByType,
    transport
  ) {
    if (replayRecoveryExhausted) {
      return
    }
    const generation = getTransportGenerationState(baselineGeneration)
    if (transport.$rSequence >= generation.$rFirstDroppedSequence) return
    if (encoderResult.error) {
      generation.$rFirstDroppedSequence = transport.$rSequence
      reportDroppedRecord('encoder_error', 0)
      if (metadata.has_full_snapshot) {
        failBaselineGeneration(baselineGeneration, 'encoder_error', true)
      } else if (baselineGeneration === activeBaselineGeneration) {
        markReplayResetNeeded('encoder_error', true)
      }
      return
    }
    // SEGMENT_BYTES_LIMIT is a rolling target and a beacon budget, not a hard
    // limit for regular fetch requests. The asynchronous deflate result can
    // legitimately overshoot its estimate. Discarding that finalized segment
    // would invalidate the replay chain and can force an impossible
    // replacement snapshot on large pages. sendSegment() applies the bounded
    // page-exit delivery budget separately.
    const segmentResult = {
      $rMetadata: metadata,
      $rEncoder: encoderResult,
      $rReason: flushReason,
      $rExit: transport.$rExit,
      $rLocked: wasLocked,
      $rGeneration: baselineGeneration,
      $rTransportGeneration: generation,
      $rSequence: transport.$rSequence
    }
    if (__BUILD_ENV__REPLAY_DEBUG_ENABLED__) {
      segmentResult.$rCounts = recordCountsByType
    }
    handleSuccessfulSegment(baselineGeneration, segmentResult)
  }

  function flushSegment(flushReason, callback, isStopping) {
    if (state.$rStatus === SegmentCollectionStatus.Stopped) {
      if (callback) {
        callback()
      }
      return
    }
    if (
      state.$rStatus === SegmentCollectionStatus.SegmentPending &&
      state.$rMandatoryRecoveryHold
    ) {
      if (isStopping) {
        mandatoryRecoveryPending = false
        discardCurrentSegment('mandatory_recovery_incomplete')
        // discardCurrentSegment() normally returns to Waiting so a recovery
        // baseline can create the next stream. A terminal stop must override
        // that reusable state even though the discard finish is asynchronous.
        resetState('stop')
      }
      if (callback) {
        callback()
      }
      return
    }
    if (flushReason !== 'canvas_snapshot') {
      clearCanvasFlushTimeout()
    }
    if (state.$rStatus === SegmentCollectionStatus.SegmentPending) {
      const segmentState = state
      const wasLocked = segmentState.$rLocked
      const baselineGeneration = state.$rGeneration
      const transport = {
        $rExit:
          flushReason === PageExitReason.HIDDEN
            ? PageExitReason.HIDDEN
            : isPageExitReason(flushReason),
        $rSequence: segmentState.$rSequence
      }
      clearTimeout(state.$rExpiration)
      resetState(isStopping ? 'stop' : flushReason)
      if (!segmentState.$rSegment.isEmpty()) {
        const pending = getTransportGenerationState(baselineGeneration).$rPendingFlushes
        pending.set(transport.$rSequence, transport)
        segmentState.$rSegment.flush(function (metadata, encoderResult, recordCountsByType) {
          transport.$rFinish = function () {
            handleFlushedSegment(flushReason, wasLocked, baselineGeneration,
              metadata, encoderResult, recordCountsByType, transport)
            // Even a discarded suffix can release the last pending raw bytes.
            scheduleReplayResetNotification()
            if (callback) callback()
          }
          // A dependent encoding may finish first. Release completed entries
          // in capture order; independent snapshots have their own generation.
          const entries = pending.values()
          let head
          try {
            while ((head = entries.next().value) && head.$rFinish) {
              pending.delete(head.$rSequence)
              head.$rFinish()
            }
          } finally {
            tryCleanupBaselineGeneration(baselineGeneration)
          }
        })
        return
      }
    }
    resetState(isStopping ? 'stop' : flushReason)
    if (callback) {
      callback()
    }
  }

  function ensureSegment() {
    if (state.$rStatus !== SegmentCollectionStatus.WaitingForInitialRecord) {
      return state.$rStatus === SegmentCollectionStatus.SegmentPending
    }
    var context = getSegmentContext()
    if (!context) {
      return false
    }

    state = {
      $rStatus: SegmentCollectionStatus.SegmentPending,
      $rSegment: createSegment({
        encoder: encoder,
        context: context,
        creationReason: state.$rNextReason
      }),
      $rLocked: state.$rLocked,
      $rSequence: ++nextSegmentSequence,
      $rGeneration: activeBaselineGeneration,
      $rHasSnapshot: false,
      $rMandatoryRecoveryHold: mandatoryRecoveryPending,
      $rExpiration: setTimeout(function () {
        flushSegment('segment_duration_limit')
      }, SEGMENT_DURATION_LIMIT)
    }
    return true
  }

  function discardEmptyCurrentSegment(reason) {
    if (
      state.$rStatus === SegmentCollectionStatus.SegmentPending &&
      state.$rSegment.isEmpty()
    ) {
      clearTimeout(state.$rExpiration)
      resetState(reason)
    }
  }

  function discardCurrentSegment(reason) {
    if (state.$rStatus !== SegmentCollectionStatus.SegmentPending) {
      return
    }
    var discardedSegment = state.$rSegment
    var isEmpty = discardedSegment.isEmpty()
    clearTimeout(state.$rExpiration)
    resetState(reason)
    if (!isEmpty) {
      // The deflate encoder is shared by consecutive segments. Merely
      // forgetting this Segment would leave its already-written bytes in the
      // active stream and prepend them to the replacement baseline. Finalize
      // the stream to reset the encoder, but deliberately ignore its result.
      discardedSegment.$rDiscard(function () {
        // A rejected mandatory Full Snapshot may have marked recovery while
        // encoder writes were still pending. Wake the deferred notification
        // after finish drains that backlog, even though this segment result is
        // intentionally not delivered.
        scheduleReplayResetNotification()
      })
    }
  }

  function addRecordToCurrentSegment(
    record,
    serializedRecordData,
    ignoreSegmentBytesLimit
  ) {
    const segmentState = state
    const segment = segmentState.$rSegment
    var synchronousEncoderError
    var isTimeAnchor = isSessionReplayTimeAnchor(record)
    var recordPendingRawBytesLimit = pendingRawBytesLimit
    if (isTimeAnchor && recordPendingRawBytesLimit !== undefined) {
      recordPendingRawBytesLimit +=
        SESSION_REPLAY_TIME_ANCHOR_BACKPRESSURE_RESERVE
    }
    var addResult = segment.addRecord(
      record,
      function (encodedBytesCount, error) {
        if (
          state.$rStatus !== SegmentCollectionStatus.SegmentPending ||
          state.$rSegment !== segment
        ) {
          scheduleReplayResetNotification()
          return
        }
        if (error) {
          synchronousEncoderError = error
          var isBaselineTransactionFailure =
            activeBaselineTransaction &&
            activeBaselineTransaction.$rSegment === segment
          clearTimeout(state.$rExpiration)
          reportDroppedRecord('encoder_error', 0)
          resetState('encoder_error')
          failBaselineGeneration(
            segmentState.$rGeneration,
            'encoder_error',
            segmentState.$rHasSnapshot ||
              Boolean(isBaselineTransactionFailure)
          )
        } else if (
          encodedBytesCount > SEGMENT_BYTES_LIMIT &&
          !segmentState.$rMandatoryRecoveryHold
        ) {
          if (
            activeBaselineTransaction &&
            activeBaselineTransaction.$rSegment === segment
          ) {
            // Meta + Focus + FullSnapshot is one replay baseline. An encoder
            // callback may run synchronously while those records are being
            // added; flushing after Meta would expose an incomplete baseline
            // and leave the following records without a current segment.
            activeBaselineTransaction.$rExceededSegmentBytesLimit = true
          } else {
            flushSegment('segment_bytes_limit')
          }
        }
        scheduleReplayResetNotification()
      },
      ignoreSegmentBytesLimit ? undefined : SEGMENT_BYTES_LIMIT,
      // The SDK time anchor is a fixed, tiny, state-free boundary. Give it a
      // small bounded reserve behind the regular worker backlog without
      // synchronously draining that backlog; segment size and async action
      // ordering remain unchanged.
      recordPendingRawBytesLimit,
      serializedRecordData
    )
    if (synchronousEncoderError) {
      return {
        status: 'encoder_error',
        error: synchronousEncoderError
      }
    }
    return addResult
  }

  function flushCanvasWithRateLimit() {
    const now = dateNow()
    const timeUntilNextFlush =
      CANVAS_FLUSH_MIN_INTERVAL - (now - lastCanvasFlushAt)
    if (timeUntilNextFlush <= 0) {
      lastCanvasFlushAt = now
      flushSegment('canvas_snapshot')
      return
    }
    if (canvasFlushTimeoutId === undefined) {
      canvasFlushTimeoutId = setTimeout(function () {
        canvasFlushTimeoutId = undefined
        lastCanvasFlushAt = dateNow()
        flushSegment('canvas_snapshot')
      }, timeUntilNextFlush)
    }
  }

  function addRecordWithBaselineGeneration(
    record,
    serializedRecordData,
    ignoreSegmentBytesLimit
  ) {
    var segmentState = state
    var previousBaselineGeneration = activeBaselineGeneration
    var previousSegmentBaselineGeneration = segmentState.$rGeneration
    var previousHasFullSnapshot = segmentState.$rHasSnapshot
    var fullSnapshotGeneration

    if (record.type === RecordType.FullSnapshot) {
      var previousActiveBaselineGeneration = activeBaselineGeneration
      fullSnapshotGeneration = ++nextBaselineGeneration
      activeBaselineGeneration = fullSnapshotGeneration
      baselineGenerationStates[fullSnapshotGeneration] = 'pending'
      segmentState.$rGeneration = fullSnapshotGeneration
      segmentState.$rHasSnapshot = true
    }

    var result = addRecordToCurrentSegment(
      record,
      serializedRecordData,
      ignoreSegmentBytesLimit
    )
    if (
      result.status === 'segment_full' &&
      fullSnapshotGeneration !== undefined
    ) {
      delete baselineGenerationStates[fullSnapshotGeneration]
      activeBaselineGeneration = previousBaselineGeneration
      segmentState.$rGeneration = previousSegmentBaselineGeneration
      segmentState.$rHasSnapshot = previousHasFullSnapshot
      fullSnapshotGeneration = undefined
    } else if (fullSnapshotGeneration !== undefined) {
      tryCleanupBaselineGeneration(previousActiveBaselineGeneration)
    }

    return {
      $rResult: result,
      $rGeneration: segmentState.$rGeneration
    }
  }

  function rejectRecordAdmission(wasBackpressured) {
    lastAddRecordWasBackpressured = Boolean(wasBackpressured)
    return false
  }

  function startFreshBaselineTransactionSegment() {
    if (
      state.$rStatus === SegmentCollectionStatus.SegmentPending &&
      !state.$rSegment.isEmpty()
    ) {
      if (state.$rMandatoryRecoveryHold) {
        discardCurrentSegment('mandatory_recovery_replaced')
      } else {
        flushSegment('full_snapshot')
      }
    }
    return ensureSegment()
  }

  function tryAddBaselineTransaction(records, ignoreSegmentBytesLimit) {
    var transaction = {
      $rSegment: state.$rSegment,
      $rExceededSegmentBytesLimit: false
    }
    activeBaselineTransaction = transaction
    var attempt
    try {
      for (var index = 0; index < records.length; index += 1) {
        var record = records[index]
        var addResult = addRecordWithBaselineGeneration(
          record,
          backpressuredSerializedRecordData.get(record),
          ignoreSegmentBytesLimit
        )
        if (addResult.$rResult.status !== 'added') {
          attempt = {
            $rAddResult: addResult,
            $rRecord: record
          }
          break
        }
      }
      if (!attempt) {
        attempt = {
          $rAddResult: addResult,
          $rRecord: records[records.length - 1]
        }
      }
    } finally {
      activeBaselineTransaction = undefined
    }
    attempt.$rExceededSegmentBytesLimit =
      transaction.$rExceededSegmentBytesLimit
    return attempt
  }

  function rejectBaselineTransaction(records, attempt) {
    var result = attempt.$rAddResult.$rResult
    var record = attempt.$rRecord
    records.forEach(function (baselineRecord) {
      backpressuredSerializedRecordData.delete(baselineRecord)
    })
    if (result.status === 'encoder_error') {
      mandatoryRecoveryPending = false
      bufferCheckoutPending = false
      discardCurrentSegment('baseline_transaction_encoder_error')
      return rejectRecordAdmission()
    }
    if (result.status === 'record_too_large') {
      reportDroppedRecord(
        record.type === RecordType.FullSnapshot
          ? 'full_snapshot_too_large'
          : 'record_too_large',
        result.estimatedBytesCount
      )
    } else {
      reportDroppedRecord(
        record.type === RecordType.FullSnapshot
          ? 'full_snapshot_encoder_backpressure'
          : 'encoder_backpressure',
        result.estimatedBytesCount
      )
    }
    if (record.type === RecordType.FullSnapshot) {
      failBaselineGeneration(
        attempt.$rAddResult.$rGeneration,
        result.status === 'record_too_large'
          ? 'full_snapshot_too_large'
          : 'full_snapshot_encoder_backpressure',
        result.status === 'record_too_large'
      )
    }
    mandatoryRecoveryPending = false
    bufferCheckoutPending = false
    discardCurrentSegment('baseline_transaction_rejected')
    return rejectRecordAdmission(result.status === 'encoder_backpressure')
  }

  function addBaselineRecords(records) {
    lastAddRecordWasBackpressured = false
    if (
      state.$rStatus === SegmentCollectionStatus.Stopped ||
      !records ||
      records.length !== 3 ||
      records[0].type !== RecordType.Meta ||
      records[1].type !== RecordType.Focus ||
      records[2].type !== RecordType.FullSnapshot ||
      !startFreshBaselineTransactionSegment()
    ) {
      return rejectRecordAdmission()
    }

    var attempt = tryAddBaselineTransaction(records, false)
    if (attempt.$rAddResult.$rResult.status === 'segment_full') {
      if (
        typeof attempt.$rAddResult.$rResult.serializedRecordData ===
        'string'
      ) {
        backpressuredSerializedRecordData.set(
          attempt.$rRecord,
          attempt.$rAddResult.$rResult.serializedRecordData
        )
      }
      // Meta and Focus are the prelude of the Full Snapshot, not independent
      // replay state. Retire this unsent attempt and replay the complete
      // transaction in a fresh segment. Like a Full Snapshot as the first
      // physical record, the retry may exceed the estimated segment target by
      // the small prelude; the finalized payload still goes through the hard
      // SEGMENT_BYTES_LIMIT delivery check.
      discardCurrentSegment('baseline_transaction_retry')
      if (!ensureSegment()) {
        return rejectRecordAdmission()
      }
      attempt = tryAddBaselineTransaction(records, true)
    }

    if (attempt.$rAddResult.$rResult.status !== 'added') {
      return rejectBaselineTransaction(records, attempt)
    }

    records.forEach(function (record) {
      backpressuredSerializedRecordData.delete(record)
    })
    if (mandatoryRecoveryPending) {
      mandatoryRecoveryPending = false
      bufferCheckoutPending = false
      state.$rMandatoryRecoveryHold = false
      flushSegment('mandatory_full_snapshot')
    } else if (attempt.$rExceededSegmentBytesLimit) {
      flushSegment('segment_bytes_limit')
    }
    return true
  }

  var segmentCollection = {
    $rAddBaselineRecords: addBaselineRecords,
    addRecord: function (record) {
      lastAddRecordWasBackpressured = false
      var isTimeAnchor = isSessionReplayTimeAnchor(record)
      if (state.$rStatus === SegmentCollectionStatus.Stopped) {
        return rejectRecordAdmission()
      }
      if (
        bufferCheckoutPending &&
        record.type !== RecordType.FullSnapshot &&
        record.type !== RecordType.Meta &&
        record.type !== RecordType.Focus
      ) {
        return rejectRecordAdmission()
      }
      if (
        replayResetNeeded &&
        record.type !== RecordType.FullSnapshot &&
        record.type !== RecordType.Meta &&
        record.type !== RecordType.Focus &&
        baselineGenerationStates[activeBaselineGeneration] !== 'pending'
      ) {
        return rejectRecordAdmission()
      }

      if (!ensureSegment()) {
        return rejectRecordAdmission()
      }

      var addResult = addRecordWithBaselineGeneration(
        record,
        backpressuredSerializedRecordData.get(record)
      )
      var result = addResult.$rResult
      if (result.status === 'segment_full') {
        var serializedRecordData = result.serializedRecordData
        if (state.$rMandatoryRecoveryHold) {
          discardCurrentSegment('mandatory_recovery_replaced')
        } else {
          flushSegment('segment_bytes_limit')
        }
        if (!ensureSegment()) {
          return rejectRecordAdmission()
        }
        addResult = addRecordWithBaselineGeneration(
          record,
          serializedRecordData
        )
        result = addResult.$rResult
      }

      if (result.status === 'record_too_large') {
        backpressuredSerializedRecordData.delete(record)
        reportDroppedRecord(
          'record_too_large',
          result.estimatedBytesCount
        )
        discardEmptyCurrentSegment('record_too_large')
        // Incremental admission fails synchronously, before the recorder
        // publishes any DOM membership carried by the record. Returning false
        // lets it cancel that staged membership, so the existing baseline
        // remains valid and does not need a global reset.
        if (
          record.type !== RecordType.IncrementalSnapshot &&
          !isTimeAnchor
        ) {
          failBaselineGeneration(
            addResult.$rGeneration,
            record.type === RecordType.FullSnapshot
              ? 'full_snapshot_too_large'
              : 'record_too_large',
            record.type === RecordType.FullSnapshot
          )
        }
        if (
          record.type === RecordType.FullSnapshot &&
          mandatoryRecoveryPending
        ) {
          mandatoryRecoveryPending = false
          bufferCheckoutPending = false
          discardCurrentSegment('mandatory_recovery_failed')
        }
        return rejectRecordAdmission()
      }
      if (result.status === 'encoder_backpressure') {
        if (typeof result.serializedRecordData === 'string') {
          backpressuredSerializedRecordData.set(
            record,
            result.serializedRecordData
          )
        }
        reportDroppedRecord(
          'encoder_backpressure',
          result.estimatedBytesCount
        )
        if (state.$rSegment.isEmpty()) {
          discardEmptyCurrentSegment('encoder_backpressure')
        } else {
          flushSegment('encoder_backpressure')
        }
        // Later records may be waiting behind a large FullSnapshot write.
        // Their temporary rejection must not invalidate that already-admitted
        // baseline. The recorder retries them after the encoder drains;
        // Meta/Focus within an atomic baseline use rejectBaselineTransaction.
        if (record.type === RecordType.FullSnapshot) {
          failBaselineGeneration(
            addResult.$rGeneration,
            record.type === RecordType.FullSnapshot
              ? 'full_snapshot_encoder_backpressure'
              : 'encoder_backpressure',
            false
          )
        }
        if (
          record.type === RecordType.FullSnapshot &&
          mandatoryRecoveryPending
        ) {
          mandatoryRecoveryPending = false
          bufferCheckoutPending = false
          discardCurrentSegment('mandatory_recovery_failed')
        }
        return rejectRecordAdmission(true)
      }

      backpressuredSerializedRecordData.delete(record)
      if (result.status === 'encoder_error') {
        if (
          record.type === RecordType.FullSnapshot &&
          mandatoryRecoveryPending
        ) {
          mandatoryRecoveryPending = false
          bufferCheckoutPending = false
          discardCurrentSegment('mandatory_recovery_failed')
        }
        return rejectRecordAdmission()
      }
      if (
        record.type === RecordType.FullSnapshot &&
        mandatoryRecoveryPending
      ) {
        mandatoryRecoveryPending = false
        bufferCheckoutPending = false
        state.$rMandatoryRecoveryHold = false
        flushSegment('mandatory_full_snapshot')
      }

      if (
        options.flushCanvasImmediately &&
        isCanvasMutationRecord(record) &&
        state.$rStatus === SegmentCollectionStatus.SegmentPending
      ) {
        flushCanvasWithRateLimit()
      }
      return true
    },
    $rWasLastAddRecordBackpressured: function () {
      return lastAddRecordWasBackpressured
    },

    unlockSegment: function () {
      state.$rLocked = false
      drainLockedSegments()
    },
    flushBufferSegment: function (callback) {
      if (bufferCheckoutPending) {
        return false
      }
      bufferCheckoutPending = true
      firstLockedSequence = nextSegmentSequence + 1
      lockedSegments = []
      var callbackWasInvoked = false
      flushSegment('buffer_checkout', function () {
        callbackWasInvoked = true
        beginMandatoryRecovery()
        if (callback) {
          callback()
        }
      })
      // A non-empty segment finishes asynchronously. Enter the hold before
      // application code can enqueue another record or unlock the error
      // session, so no post-checkout incrementals can be sent without the
      // replacement baseline.
      if (!callbackWasInvoked) {
        beginMandatoryRecovery()
      }
      return true
    },
    isLocked: function () {
      return state.$rLocked
    },
    $rBeginMandatoryRecovery: function () {
      beginMandatoryRecovery()
    },
    $rDiscardMandatoryRecovery: function () {
      if (!mandatoryRecoveryPending) {
        return
      }
      mandatoryRecoveryPending = false
      bufferCheckoutPending = false
      if (
        state.$rStatus === SegmentCollectionStatus.SegmentPending &&
        state.$rMandatoryRecoveryHold
      ) {
        discardCurrentSegment('mandatory_recovery_incomplete')
      }
    },
    stop: function (flushReason) {
      firstLockedSequence = nextSegmentSequence + 1
      lockedSegments = []
      bufferCheckoutPending = false
      clearCanvasFlushTimeout()
      clearReplayResetNotificationTimeout()
      upgradeSegmentTransportsForPageExit(flushReason)
      var stopEvent = isPageExitReason(flushReason)
        ? { reason: flushReason }
        : undefined
      prepareRecordsBeforePageExit(stopEvent)
      if (flushReason === PageExitReason.UNLOADING) {
        flushSegment(flushReason || 'stop')
        if (flushPendingSegmentEncodingsForUnload(flushReason)) {
          // A synchronous encoder drain can release admission backpressure.
          // Ask the still-active recorder for one final mutation pass before
          // terminally closing the second unload-safe segment.
          prepareRecordsBeforePageExit(stopEvent)
        }
      }
      flushSegment(flushReason || 'stop', undefined, true)
      // Normal stop/session renewal leaves shared encoder groups to complete
      // asynchronously. Only a real unload uses the bounded synchronous drain.
      flushPendingSegmentEncodingsForUnload(flushReason)
      unsubscribeLifecycle()
    }
  }
  if (__BUILD_ENV__REPLAY_DEBUG_ENABLED__) {
    segmentCollection.getBaselineGenerationStateCountForDebug = function () {
      return Object.keys(baselineGenerationStates).length
    }
  }
  return segmentCollection

  function beginMandatoryRecovery() {
    mandatoryRecoveryPending = true
    if (state.$rStatus === SegmentCollectionStatus.SegmentPending) {
      state.$rMandatoryRecoveryHold = true
      clearTimeout(state.$rExpiration)
    }
  }
}

function isCanvasMutationRecord(record) {
  return (
    record &&
    record.type === RecordType.IncrementalSnapshot &&
    record.data &&
    record.data.source === IncrementalSource.CanvasMutation
  )
}

export function computeSegmentContext(
  configuration,
  sessionManager,
  viewContexts
) {
  var session = sessionManager.findTrackedSession()
  var viewContext = viewContexts.findView()
  if (!session || !viewContext) {
    return undefined
  }
  return {
    sdk: {
      name: configuration.sdkName,
      version: configuration.sdkVersion
    },
    env: configuration.env || '',
    service: viewContext.service || configuration.service || 'browser',
    version: viewContext.version || configuration.version || '',
    app: {
      id: configuration.applicationId
    },
    session: {
      id: session.id
    },
    view: {
      id: viewContext.id
    }
  }
}

export function setSegmentBytesLimit(newSegmentBytesLimit = 60_000) {
  SEGMENT_BYTES_LIMIT = newSegmentBytesLimit
}
