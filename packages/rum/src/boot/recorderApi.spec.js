import {
  BridgeCapability,
  LifeCycle,
  LifeCycleEventType,
  Observable,
  PageExitReason
} from '@cloudcare/browser-core'
import {
  makeRecorderApi
} from './recorderApi'
import {
  getDeflateWorkerStatus,
  resetDeflateWorkerState,
  DeflateWorkerStatus,
  startDeflateWorker
} from '../domain/deflate'

describe('recorderApi', () => {
  let originalBridge

  class FakeWorker extends EventTarget {
    constructor() {
      super()
      this.postMessage = jasmine.createSpy('postMessage')
      this.terminate = jasmine.createSpy('terminate')
    }
  }

  class SnapshotDispatchWorker {
    constructor() {
      this.listeners = {}
      this.postMessage = jasmine.createSpy('postMessage')
      this.terminate = jasmine.createSpy('terminate')
    }

    addEventListener(type, listener) {
      if (!this.listeners[type]) {
        this.listeners[type] = []
      }
      this.listeners[type].push(listener)
    }

    removeEventListener(type, listener) {
      this.listeners[type] = (this.listeners[type] || []).filter(
        (candidate) => candidate !== listener
      )
    }

    dispatchEvent(event) {
      ;(this.listeners[event.type] || [])
        .slice()
        .forEach((listener) => listener(event))
    }
  }

  beforeEach(() => {
    originalBridge = window.FTWebViewJavascriptBridge
    resetDeflateWorkerState()
  })

  afterEach(() => {
    window.FTWebViewJavascriptBridge = originalBridge
    resetDeflateWorkerState()
  })

  it('should return a no-op api when the bridge exists without record capability', () => {
    window.FTWebViewJavascriptBridge = {
      getAllowedWebViewHosts: () => JSON.stringify(['localhost']),
      getCapabilities: () => JSON.stringify([])
    }

    const recorderApi = makeRecorderApi(jasmine.createSpy('startRecordingImpl'))

    recorderApi.start()
    expect(recorderApi.isRecording()).toBeFalse()
    expect(recorderApi.getReplayStats('view-1')).toBeUndefined()
  })

  it('should start recording once rum starts and the deflate worker initializes', () => {
    const worker = new FakeWorker()
    const stopRecording = jasmine.createSpy('stopRecording')
    const takeSubsequentFullSnapshot = jasmine.createSpy(
      'takeSubsequentFullSnapshot'
    )
    const snapshotCanvas = jasmine.createSpy('snapshotCanvas')
    const getSerializedNodeIdForDebug = jasmine
      .createSpy('getSerializedNodeIdForDebug')
      .and.returnValue(42)
    const getLastAutoCanvasSnapshotResultForDebug = jasmine
      .createSpy('getLastAutoCanvasSnapshotResultForDebug')
      .and.returnValue({
        status: 'completed',
        selectedCanvasCount: 1
      })
    const getAutoCanvasSnapshotDebugHistoryForDebug = jasmine
      .createSpy('getAutoCanvasSnapshotDebugHistoryForDebug')
      .and.returnValue([{ status: 'completed', selectedCanvasCount: 1 }])
    const getLastCanvasMutationForDebug = jasmine
      .createSpy('getLastCanvasMutationForDebug')
      .and.returnValue({
        canvasId: 42,
        encodedBytesCount: 2048
      })
    const getCanvasMutationHistoryForDebug = jasmine
      .createSpy('getCanvasMutationHistoryForDebug')
      .and.returnValue([{ canvasId: 42, encodedBytesCount: 2048 }])
    const getLastDomMutationForDebug = jasmine
      .createSpy('getLastDomMutationForDebug')
      .and.returnValue({
        addsCount: 1,
        removesCount: 0,
        textsCount: 0,
        attributesCount: 0
      })
    const getDomMutationHistoryForDebug = jasmine
      .createSpy('getDomMutationHistoryForDebug')
      .and.returnValue([
        {
          addsCount: 1,
          removesCount: 0,
          textsCount: 0,
          attributesCount: 0
        }
      ])
    const getLastReplaySegmentFlushForDebug = jasmine
      .createSpy('getLastReplaySegmentFlushForDebug')
      .and.returnValue({
        creationReason: 'init',
        flushReason: 'segment_duration_limit',
        recordCountsByType: {
          canvas_mutation: 3
        }
      })
    const getReplaySegmentFlushHistoryForDebug = jasmine
      .createSpy('getReplaySegmentFlushHistoryForDebug')
      .and.returnValue([
        {
          creationReason: 'init',
          flushReason: 'segment_duration_limit'
        },
        {
          creationReason: 'segment_bytes_limit',
          flushReason: 'segment_bytes_limit'
        }
      ])
    const getReplayPerformanceForDebug = jasmine
      .createSpy('getReplayPerformanceForDebug')
      .and.returnValue({
        processMutationsCount: 12,
        mutationCallbackCount: 4,
        replaySegmentFlushCount: 2
      })
    const startRecordingImpl = jasmine
      .createSpy('startRecordingImpl')
      .and.returnValue({
        stop: stopRecording,
        takeSubsequentFullSnapshot,
        snapshotCanvas,
        getSerializedNodeIdForDebug,
        getLastAutoCanvasSnapshotResultForDebug,
        getAutoCanvasSnapshotDebugHistoryForDebug,
        getLastCanvasMutationForDebug,
        getCanvasMutationHistoryForDebug,
        getLastDomMutationForDebug,
        getDomMutationHistoryForDebug,
        getLastReplaySegmentFlushForDebug,
        getReplaySegmentFlushHistoryForDebug,
        getReplayPerformanceForDebug
      })

    const recorderApi = makeRecorderApi(startRecordingImpl, () => worker)
    const lifeCycle = new LifeCycle()
    const recordingStates = []
    recorderApi.recordingStateObservable.subscribe((isRecording) => {
      recordingStates.push(isRecording)
    })

    recorderApi.start()
    recorderApi.onRumStart(
      lifeCycle,
      { workerUrl: '/worker.js' },
      {
        findTrackedSession: () => ({
          sessionReplayAllowed: true
        })
      },
      {},
      undefined
    )

    expect(startRecordingImpl).toHaveBeenCalled()
    expect(recorderApi.isRecording()).toBeFalse()

    worker.dispatchEvent(
      new MessageEvent('message', {
        data: { type: 'initialized', version: '1.0.0' }
      })
    )

    expect(recorderApi.isRecording()).toBeTrue()
    expect(recordingStates).toEqual([true])

    recorderApi.takeSubsequentFullSnapshot()
    expect(takeSubsequentFullSnapshot).toHaveBeenCalled()

    const canvas = document.createElement('canvas')
    const snapshotResult = recorderApi.snapshotCanvas(canvas)
    expect(snapshotCanvas).toHaveBeenCalledWith(canvas, undefined)
    expect(snapshotResult).toBe(snapshotCanvas.calls.mostRecent().returnValue)
    expect(recorderApi.getSerializedNodeIdForDebug(canvas)).toBe(42)
    expect(getSerializedNodeIdForDebug).toHaveBeenCalledWith(canvas)
    expect(recorderApi.$rGetDebug(0)).toEqual({
      status: 'completed',
      selectedCanvasCount: 1
    })
    expect(getLastAutoCanvasSnapshotResultForDebug).toHaveBeenCalled()
    expect(recorderApi.$rGetDebug(1)).toEqual([
      { status: 'completed', selectedCanvasCount: 1 }
    ])
    expect(getAutoCanvasSnapshotDebugHistoryForDebug).toHaveBeenCalled()
    expect(recorderApi.$rGetDebug(2)).toEqual({
      canvasId: 42,
      encodedBytesCount: 2048
    })
    expect(getLastCanvasMutationForDebug).toHaveBeenCalled()
    expect(recorderApi.$rGetDebug(3)).toEqual([
      { canvasId: 42, encodedBytesCount: 2048 }
    ])
    expect(getCanvasMutationHistoryForDebug).toHaveBeenCalled()
    expect(recorderApi.$rGetDebug(4)).toEqual({
      addsCount: 1,
      removesCount: 0,
      textsCount: 0,
      attributesCount: 0
    })
    expect(getLastDomMutationForDebug).toHaveBeenCalled()
    expect(recorderApi.$rGetDebug(5)).toEqual([
      {
        addsCount: 1,
        removesCount: 0,
        textsCount: 0,
        attributesCount: 0
      }
    ])
    expect(getDomMutationHistoryForDebug).toHaveBeenCalled()
    expect(recorderApi.$rGetDebug(6)).toEqual({
      creationReason: 'init',
      flushReason: 'segment_duration_limit',
      recordCountsByType: {
        canvas_mutation: 3
      }
    })
    expect(getLastReplaySegmentFlushForDebug).toHaveBeenCalled()
    expect(recorderApi.$rGetDebug(7)).toEqual([
      {
        creationReason: 'init',
        flushReason: 'segment_duration_limit'
      },
      {
        creationReason: 'segment_bytes_limit',
        flushReason: 'segment_bytes_limit'
      }
    ])
    expect(getReplaySegmentFlushHistoryForDebug).toHaveBeenCalled()
    expect(recorderApi.$rGetDebug(8)).toEqual({
      processMutationsCount: 12,
      mutationCallbackCount: 4,
      replaySegmentFlushCount: 2
    })
    expect(getReplayPerformanceForDebug).toHaveBeenCalled()

    lifeCycle.notify(LifeCycleEventType.PAGE_EXITED, {
      reason: PageExitReason.PAGE_TERMINATED
    })
    expect(stopRecording).not.toHaveBeenCalled()
    expect(recorderApi.isRecording()).toBeTrue()
    expect(recordingStates).toEqual([true])

    lifeCycle.notify(LifeCycleEventType.PAGE_EXITED, {
      reason: PageExitReason.UNLOADING
    })
    expect(stopRecording).toHaveBeenCalledWith(PageExitReason.UNLOADING)
    expect(recordingStates).toEqual([true, false])

    recorderApi.takeSubsequentFullSnapshot()
    expect(takeSubsequentFullSnapshot).toHaveBeenCalledTimes(1)
  })

  it('should restart after canceled beforeunload unless explicitly stopped', () => {
    const worker = new FakeWorker()
    const stopRecording = jasmine.createSpy('stopRecording')
    const startRecordingImpl = jasmine
      .createSpy('startRecordingImpl')
      .and.returnValue({
        stop: stopRecording,
        isStopped: () => false,
        takeSubsequentFullSnapshot: jasmine.createSpy(
          'takeSubsequentFullSnapshot'
        )
      })
    const recorderApi = makeRecorderApi(startRecordingImpl, () => worker)
    const lifeCycle = new LifeCycle()
    const setForcedSession = jasmine.createSpy('setForcedSession')

    recorderApi.start({ force: true })
    recorderApi.onRumStart(
      lifeCycle,
      { workerUrl: '/worker.js' },
      {
        setForcedSession,
        findTrackedSession: () => ({
          sessionReplayAllowed: true
        })
      },
      {},
      undefined
    )
    worker.dispatchEvent(
      new MessageEvent('message', {
        data: { type: 'initialized', version: '1.0.0' }
      })
    )
    expect(startRecordingImpl).toHaveBeenCalledTimes(1)

    let recoverCanceledUnload
    lifeCycle.notify(LifeCycleEventType.PAGE_EXITED, {
      reason: PageExitReason.UNLOADING,
      $rOnCancel: (callback) => {
        recoverCanceledUnload = callback
      }
    })

    expect(stopRecording).toHaveBeenCalledOnceWith(
      PageExitReason.UNLOADING
    )
    expect(recorderApi.isRecording()).toBeFalse()

    recoverCanceledUnload()

    expect(startRecordingImpl).toHaveBeenCalledTimes(2)
    expect(setForcedSession).toHaveBeenCalledTimes(1)
    expect(recorderApi.isRecording()).toBeTrue()

    let staleRecovery
    lifeCycle.notify(LifeCycleEventType.PAGE_EXITED, {
      reason: PageExitReason.UNLOADING,
      $rOnCancel: (callback) => {
        staleRecovery = callback
      }
    })
    recorderApi.stop()
    staleRecovery()

    expect(startRecordingImpl).toHaveBeenCalledTimes(2)
    expect(recorderApi.isRecording()).toBeFalse()
  })

  it('should retry on the next view when recording stops during initialization', () => {
    const worker = new FakeWorker()
    const stop = jasmine.createSpy('stop')
    const takeSubsequentFullSnapshot = jasmine.createSpy(
      'takeSubsequentFullSnapshot'
    )
    const startRecordingImpl = jasmine
      .createSpy('startRecordingImpl')
      .and.callFake(function () {
        if (startRecordingImpl.calls.count() === 1) {
          arguments[6]('initial_full_snapshot_failure')
        }
        return {
          stop,
          isStopped: () => startRecordingImpl.calls.count() === 1,
          takeSubsequentFullSnapshot
        }
      })
    const recorderApi = makeRecorderApi(startRecordingImpl, () => worker)
    const lifeCycle = new LifeCycle()

    recorderApi.start()
    recorderApi.onRumStart(
      lifeCycle,
      { workerUrl: '/worker.js' },
      {
        findTrackedSession: () => ({
          sessionReplayAllowed: true
        })
      },
      {},
      undefined
    )
    worker.dispatchEvent(
      new MessageEvent('message', {
        data: { type: 'initialized', version: '1.0.0' }
      })
    )

    expect(startRecordingImpl).toHaveBeenCalledTimes(1)
    expect(recorderApi.isRecording()).toBeFalse()
    expect(stop).toHaveBeenCalledTimes(1)

    lifeCycle.notify(LifeCycleEventType.VIEW_CREATED)

    expect(startRecordingImpl).toHaveBeenCalledTimes(2)
    expect(recorderApi.isRecording()).toBeTrue()
    recorderApi.takeSubsequentFullSnapshot()
    expect(takeSubsequentFullSnapshot).toHaveBeenCalledTimes(1)
  })

  describe('initial snapshot timeout retries', () => {
    let recorder, lifeCycle, startRecording, visibility, originalVisibilityState

    function timeOut() {
      const onStopped = startRecording.calls.mostRecent().args[6]
      onStopped('initial_full_snapshot_serialization_timeout')
    }
    function setVisibility(value) {
      visibility = value
      document.dispatchEvent(new Event('visibilitychange'))
    }

    beforeEach(() => {
      jasmine.clock().install()
      visibility = 'visible'
      originalVisibilityState = Object.getOwnPropertyDescriptor(document, 'visibilityState')
      Object.defineProperty(document, 'visibilityState', {
        configurable: true,
        get: () => visibility
      })
      const worker = new FakeWorker()
      lifeCycle = new LifeCycle()
      startRecording = jasmine
        .createSpy('startRecording')
        .and.returnValue({ stop() {} })
      recorder = makeRecorderApi(startRecording, () => worker)
      recorder.start()
      recorder.onRumStart(
        lifeCycle,
        { workerUrl: '/worker.js' },
        { findTrackedSession: () => ({ sessionReplayAllowed: true }) },
        {}
      )
      worker.dispatchEvent(
        new MessageEvent('message', {
          data: { type: 'initialized', version: '1.0.0' }
        })
      )
    })

    afterEach(() => {
      recorder.stop()
      jasmine.clock().uninstall()
      if (originalVisibilityState) {
        Object.defineProperty(document, 'visibilityState', originalVisibilityState)
      } else {
        delete document.visibilityState
      }
    })

    it('retries once per view and respects an explicit stop', () => {
      timeOut()
      expect(recorder.isRecording()).toBeFalse()
      jasmine.clock().tick(1000)
      expect(recorder.isRecording()).toBeTrue()
      timeOut()
      jasmine.clock().tick(2000)
      expect(startRecording).toHaveBeenCalledTimes(2)

      lifeCycle.notify(LifeCycleEventType.VIEW_CREATED)
      timeOut()
      lifeCycle.notify(LifeCycleEventType.VIEW_CREATED)
      jasmine.clock().tick(1000)
      expect(startRecording).toHaveBeenCalledTimes(4)
      timeOut()
      recorder.stop()
      jasmine.clock().tick(1000)
      expect(startRecording).toHaveBeenCalledTimes(4)
      expect(recorder.isRecording()).toBeFalse()
    })

    it('keeps the retry while hidden and starts only once on return', () => {
      timeOut()
      jasmine.clock().tick(500)
      setVisibility('hidden')
      jasmine.clock().tick(65000)
      expect(startRecording).toHaveBeenCalledTimes(1)
      setVisibility('visible')
      expect(recorder.isRecording()).toBeTrue()
      timeOut()
      setVisibility('hidden')
      setVisibility('visible')
      jasmine.clock().tick(1000)
      expect(startRecording).toHaveBeenCalledTimes(2)
    })

    it('invalidates a hidden retry on view change, session expiry and explicit stop', () => {
      setVisibility('hidden')
      timeOut()
      jasmine.clock().tick(1000)
      lifeCycle.notify(LifeCycleEventType.VIEW_CREATED)
      setVisibility('visible')
      expect(startRecording).toHaveBeenCalledTimes(2)

      setVisibility('hidden')
      timeOut()
      jasmine.clock().tick(1000)
      lifeCycle.notify(LifeCycleEventType.SESSION_EXPIRED)
      setVisibility('visible')
      expect(startRecording).toHaveBeenCalledTimes(2)
      lifeCycle.notify(LifeCycleEventType.SESSION_RENEWED)
      expect(startRecording).toHaveBeenCalledTimes(3)

      setVisibility('hidden')
      timeOut()
      jasmine.clock().tick(1000)
      recorder.stop()
      setVisibility('visible')
      expect(startRecording).toHaveBeenCalledTimes(3)
      expect(recorder.isRecording()).toBeFalse()
    })
  })

  it('should retry an internal stop on the next view and ignore a stale stop callback', async () => {
    const worker = new FakeWorker()
    const stoppedCallbacks = []
    const getReplayPerformanceForDebug = jasmine.createSpy(
      'getReplayPerformanceForDebug'
    )
    const startRecordingImpl = jasmine
      .createSpy('startRecordingImpl')
      .and.callFake(function () {
        stoppedCallbacks.push(arguments[6])
        return {
          stop: jasmine.createSpy('stop'),
          takeSubsequentFullSnapshot: jasmine.createSpy(
            'takeSubsequentFullSnapshot'
          ),
          getReplayPerformanceForDebug
        }
      })
    const recorderApi = makeRecorderApi(startRecordingImpl, () => worker)
    const lifeCycle = new LifeCycle()

    recorderApi.start()
    recorderApi.onRumStart(
      lifeCycle,
      { workerUrl: '/worker.js' },
      {
        findTrackedSession: () => ({
          sessionReplayAllowed: true
        })
      },
      {},
      undefined
    )
    worker.dispatchEvent(
      new MessageEvent('message', {
        data: { type: 'initialized', version: '1.0.0' }
      })
    )
    expect(recorderApi.isRecording()).toBeTrue()

    stoppedCallbacks[0]('full_snapshot_failure')

    // Verify the callback changed state without relying on isRecording() to
    // reconcile the stopped implementation first.
    expect(recorderApi.$rGetDebug(8)).toBeUndefined()
    expect(
      await recorderApi.snapshotCanvas(document.createElement('canvas'))
    ).toEqual({
      ok: false,
      reason: 'not_recording'
    })

    expect(startRecordingImpl).toHaveBeenCalledTimes(1)

    lifeCycle.notify(LifeCycleEventType.VIEW_CREATED)

    expect(startRecordingImpl).toHaveBeenCalledTimes(2)
    expect(recorderApi.isRecording()).toBeTrue()

    stoppedCallbacks[0]('late_old_recording_stop')
    expect(recorderApi.isRecording()).toBeTrue()
  })

  it('should restart after runtime replay reset exhaustion on the next view', () => {
    const worker = new FakeWorker()
    const recordingStates = []
    const startRecordingImpl = jasmine
      .createSpy('startRecordingImpl')
      .and.callFake(() => {
        const recordingState = { stopped: false }
        recordingStates.push(recordingState)
        return {
          stop: jasmine.createSpy('stop'),
          isStopped: () => recordingState.stopped,
          takeSubsequentFullSnapshot: jasmine.createSpy(
            'takeSubsequentFullSnapshot'
          )
        }
      })
    const recorderApi = makeRecorderApi(startRecordingImpl, () => worker)
    const lifeCycle = new LifeCycle()

    recorderApi.start()
    recorderApi.onRumStart(
      lifeCycle,
      { workerUrl: '/worker.js' },
      {
        findTrackedSession: () => ({
          sessionReplayAllowed: true
        })
      },
      {},
      undefined
    )
    worker.dispatchEvent(
      new MessageEvent('message', {
        data: { type: 'initialized', version: '1.0.0' }
      })
    )
    expect(recorderApi.isRecording()).toBeTrue()

    // startRecording also marks itself stopped after repeated baseline reset
    // failures. The next View must reconcile that state first.
    recordingStates[0].stopped = true
    lifeCycle.notify(LifeCycleEventType.VIEW_CREATED)

    expect(startRecordingImpl).toHaveBeenCalledTimes(2)
    expect(recordingStates.length).toBe(2)
    expect(recorderApi.isRecording()).toBeTrue()
  })

  it('should go back to intent-to-start on session expiration and restart on renewal', () => {
    const worker = new FakeWorker()
    const startRecordingImpl = jasmine
      .createSpy('startRecordingImpl')
      .and.returnValue({
        stop: jasmine.createSpy('stop'),
        takeSubsequentFullSnapshot: jasmine.createSpy('takeSubsequentFullSnapshot'),
        snapshotCanvas: jasmine.createSpy('snapshotCanvas'),
        getSerializedNodeIdForDebug: jasmine
          .createSpy('getSerializedNodeIdForDebug'),
        getLastAutoCanvasSnapshotResultForDebug: jasmine
          .createSpy('getLastAutoCanvasSnapshotResultForDebug'),
        getAutoCanvasSnapshotDebugHistoryForDebug: jasmine
          .createSpy('getAutoCanvasSnapshotDebugHistoryForDebug'),
        getLastCanvasMutationForDebug: jasmine
          .createSpy('getLastCanvasMutationForDebug'),
        getCanvasMutationHistoryForDebug: jasmine
          .createSpy('getCanvasMutationHistoryForDebug'),
        getLastDomMutationForDebug: jasmine
          .createSpy('getLastDomMutationForDebug'),
        getDomMutationHistoryForDebug: jasmine
          .createSpy('getDomMutationHistoryForDebug'),
        getLastReplaySegmentFlushForDebug: jasmine
          .createSpy('getLastReplaySegmentFlushForDebug'),
        getReplaySegmentFlushHistoryForDebug: jasmine
          .createSpy('getReplaySegmentFlushHistoryForDebug'),
        getReplayPerformanceForDebug: jasmine
          .createSpy('getReplayPerformanceForDebug')
      })

    const recorderApi = makeRecorderApi(startRecordingImpl, () => worker)
    const lifeCycle = new LifeCycle()

    recorderApi.start()
    recorderApi.onRumStart(
      lifeCycle,
      { workerUrl: '/worker.js' },
      {
        findTrackedSession: () => ({
          sessionReplayAllowed: true
        })
      },
      {},
      undefined
    )

    expect(startRecordingImpl.calls.count()).toBe(1)

    lifeCycle.notify(LifeCycleEventType.SESSION_EXPIRED)
    lifeCycle.notify(LifeCycleEventType.SESSION_RENEWED)

    expect(startRecordingImpl.calls.count()).toBe(2)
  })

  it('should preserve force before rum starts and force the session before recording', () => {
    const worker = new FakeWorker()
    const startRecordingImpl = jasmine
      .createSpy('startRecordingImpl')
      .and.returnValue({
        stop: jasmine.createSpy('stop'),
        takeSubsequentFullSnapshot: jasmine.createSpy(
          'takeSubsequentFullSnapshot'
        )
      })
    const lifeCycle = new LifeCycle()
    let forced = false
    const sessionManager = {
      setForcedSession: jasmine
        .createSpy('setForcedSession')
        .and.callFake(function () {
          forced = true
          lifeCycle.notify(LifeCycleEventType.SESSION_RENEWED)
        }),
      findTrackedSession: function () {
        return forced
          ? {
              id: 'forced-session-id',
              sessionReplayAllowed: true
            }
          : undefined
      }
    }
    const recorderApi = makeRecorderApi(startRecordingImpl, () => worker)

    recorderApi.start({ force: true })
    recorderApi.onRumStart(
      lifeCycle,
      { workerUrl: '/worker.js' },
      sessionManager,
      {},
      undefined
    )

    expect(sessionManager.setForcedSession).toHaveBeenCalledTimes(1)
    expect(startRecordingImpl).toHaveBeenCalledTimes(1)

    recorderApi.start({ force: true })

    expect(startRecordingImpl).toHaveBeenCalledTimes(1)
  })

  it('should not force the session again when retrying an internal failure', () => {
    const worker = new FakeWorker()
    const stoppedCallbacks = []
    const startRecordingImpl = jasmine
      .createSpy('startRecordingImpl')
      .and.callFake(function () {
        stoppedCallbacks.push(arguments[6])
        return {
          stop: jasmine.createSpy('stop'),
          takeSubsequentFullSnapshot: jasmine.createSpy(
            'takeSubsequentFullSnapshot'
          )
        }
      })
    const setForcedSession = jasmine.createSpy('setForcedSession')
    const recorderApi = makeRecorderApi(startRecordingImpl, () => worker)
    const lifeCycle = new LifeCycle()

    recorderApi.start({ force: true })
    recorderApi.onRumStart(
      lifeCycle,
      { workerUrl: '/worker.js' },
      {
        setForcedSession,
        findTrackedSession: () => ({
          sessionReplayAllowed: true
        })
      },
      {},
      undefined
    )
    worker.dispatchEvent(
      new MessageEvent('message', {
        data: { type: 'initialized', version: '1.0.0' }
      })
    )

    stoppedCallbacks[0]('full_snapshot_failure')
    lifeCycle.notify(LifeCycleEventType.VIEW_CREATED)

    expect(startRecordingImpl).toHaveBeenCalledTimes(2)
    expect(setForcedSession).toHaveBeenCalledTimes(1)
    expect(recorderApi.isRecording()).toBeTrue()
  })

  it('should not retry a session-ineligible intent on each view', () => {
    const createDeflateWorkerImpl = jasmine.createSpy(
      'createDeflateWorkerImpl'
    )
    const startRecordingImpl = jasmine.createSpy('startRecordingImpl')
    const recorderApi = makeRecorderApi(
      startRecordingImpl,
      createDeflateWorkerImpl
    )
    const lifeCycle = new LifeCycle()

    recorderApi.start()
    recorderApi.onRumStart(
      lifeCycle,
      {},
      {
        findTrackedSession: () => ({
          sessionReplayAllowed: false
        })
      },
      {},
      undefined
    )

    lifeCycle.notify(LifeCycleEventType.VIEW_CREATED)
    lifeCycle.notify(LifeCycleEventType.VIEW_CREATED)

    expect(createDeflateWorkerImpl).not.toHaveBeenCalled()
    expect(startRecordingImpl).not.toHaveBeenCalled()
  })

  it('should start an intent-to-record when the current session becomes forced', () => {
    const worker = new FakeWorker()
    const startRecordingImpl = jasmine
      .createSpy('startRecordingImpl')
      .and.returnValue({
        stop: jasmine.createSpy('stop'),
        takeSubsequentFullSnapshot: jasmine.createSpy(
          'takeSubsequentFullSnapshot'
        )
      })
    const sessionStateUpdateObservable = new Observable()
    let forced = false
    const sessionManager = {
      sessionStateUpdateObservable,
      findTrackedSession: function () {
        return forced
          ? {
              id: 'forced-session-id',
              sessionReplayAllowed: true
            }
          : undefined
      }
    }
    const recorderApi = makeRecorderApi(startRecordingImpl, () => worker)
    recorderApi.onRumStart(
      new LifeCycle(),
      { workerUrl: '/worker.js' },
      sessionManager,
      {},
      undefined
    )

    recorderApi.start()
    forced = true
    sessionStateUpdateObservable.notify({
      previousState: { forcedSession: undefined },
      newState: { forcedSession: '1' }
    })

    expect(startRecordingImpl).toHaveBeenCalledTimes(1)
  })

  it('should retry with a new worker on the next view after a terminal encoder error', () => {
    const worker = new FakeWorker()
    const removeEventListenerSpy = spyOn(
      EventTarget.prototype,
      'removeEventListener'
    ).and.callThrough()
    const stopRecording = jasmine.createSpy('stopRecording')
    const createDeflateWorkerImpl = jasmine
      .createSpy('createDeflateWorkerImpl')
      .and.returnValue(worker)
    const startRecordingImpl = jasmine
      .createSpy('startRecordingImpl')
      .and.callFake(function () {
        return {
          stop: function () {
            stopRecording()
          },
          takeSubsequentFullSnapshot: jasmine.createSpy(
            'takeSubsequentFullSnapshot'
          )
        }
      })
    const recorderApi = makeRecorderApi(
      startRecordingImpl,
      createDeflateWorkerImpl
    )
    const lifeCycle = new LifeCycle()
    const sessionManager = {
      findTrackedSession: () => ({
        sessionReplayAllowed: true
      })
    }

    recorderApi.start()
    recorderApi.onRumStart(
      lifeCycle,
      { workerUrl: '/worker.js' },
      sessionManager,
      {},
      undefined
    )
    worker.dispatchEvent(
      new MessageEvent('message', {
        data: { type: 'initialized', version: '1.0.0' }
      })
    )

    expect(recorderApi.isRecording()).toBeTrue()

    worker.dispatchEvent(new Event('error'))

    expect(stopRecording).toHaveBeenCalledTimes(1)
    expect(recorderApi.isRecording()).toBeFalse()
    expect(getDeflateWorkerStatus()).toBe(DeflateWorkerStatus.Nil)
    expect(worker.terminate).toHaveBeenCalledTimes(1)
    expect(removeEventListenerSpy).toHaveBeenCalledTimes(4)

    lifeCycle.notify(LifeCycleEventType.VIEW_CREATED)

    expect(createDeflateWorkerImpl).toHaveBeenCalledTimes(2)
    expect(startRecordingImpl).toHaveBeenCalledTimes(2)

    worker.dispatchEvent(
      new MessageEvent('message', {
        data: { type: 'initialized', version: '1.0.1' }
      })
    )

    expect(recorderApi.isRecording()).toBeTrue()
  })

  it('should retry on session renewal when the recording implementation throws while starting', () => {
    const worker = new FakeWorker()
    const startupError = new Error('recording startup failed')
    const startRecordingImpl = jasmine
      .createSpy('startRecordingImpl')
      .and.callFake(function () {
        if (startRecordingImpl.calls.count() === 1) {
          throw startupError
        }
        return {
          stop: jasmine.createSpy('stop'),
          takeSubsequentFullSnapshot: jasmine.createSpy(
            'takeSubsequentFullSnapshot'
          )
        }
      })
    const recorderApi = makeRecorderApi(startRecordingImpl, () => worker)
    const lifeCycle = new LifeCycle()
    const sessionManager = {
      findTrackedSession: () => ({
        sessionReplayAllowed: true
      })
    }

    recorderApi.start()
    recorderApi.onRumStart(
      lifeCycle,
      { workerUrl: '/worker.js' },
      sessionManager,
      {},
      undefined
    )

    expect(startRecordingImpl).toHaveBeenCalledTimes(1)
    expect(recorderApi.isRecording()).toBeFalse()

    worker.dispatchEvent(
      new MessageEvent('message', {
        data: { type: 'initialized', version: '1.0.0' }
      })
    )
    lifeCycle.notify(LifeCycleEventType.SESSION_RENEWED)

    expect(startRecordingImpl).toHaveBeenCalledTimes(2)
    expect(recorderApi.isRecording()).toBeTrue()
  })

  it('should retry with a new owned worker on the next view after an initialization error', () => {
    // Model an event source that already snapshotted both listeners before the
    // controller failure callback removes the encoder listener.
    const firstWorker = new SnapshotDispatchWorker()
    const secondWorker = new FakeWorker()
    const createDeflateWorkerImpl = jasmine
      .createSpy('createDeflateWorkerImpl')
      .and.returnValues(firstWorker, secondWorker)
    const stopRecording = jasmine.createSpy('stopRecording')
    const startRecordingImpl = jasmine
      .createSpy('startRecordingImpl')
      .and.returnValue({
        stop: stopRecording,
        takeSubsequentFullSnapshot: jasmine.createSpy(
          'takeSubsequentFullSnapshot'
        )
      })
    const recorderApi = makeRecorderApi(
      startRecordingImpl,
      createDeflateWorkerImpl
    )
    const sessionManager = {
      findTrackedSession: () => ({
        sessionReplayAllowed: true
      })
    }
    const lifeCycle = new LifeCycle()

    recorderApi.start()
    recorderApi.onRumStart(
      lifeCycle,
      { workerUrl: '/worker.js' },
      sessionManager,
      {},
      undefined
    )
    firstWorker.dispatchEvent(new Event('error'))

    expect(stopRecording).toHaveBeenCalledTimes(1)
    expect(firstWorker.terminate).toHaveBeenCalledTimes(1)
    expect(recorderApi.isRecording()).toBeFalse()

    lifeCycle.notify(LifeCycleEventType.VIEW_CREATED)

    expect(createDeflateWorkerImpl).toHaveBeenCalledTimes(2)
    expect(startRecordingImpl).toHaveBeenCalledTimes(2)
    secondWorker.dispatchEvent(
      new MessageEvent('message', {
        data: { type: 'initialized', version: '1.0.1' }
      })
    )
    expect(recorderApi.isRecording()).toBeTrue()
  })

  it('should retry at most once per view when the encoder fails while starting', () => {
    const worker = new FakeWorker()
    const terminalError = new Error('worker post failed')
    worker.postMessage.and.callFake(function (message) {
      if (message.action === 'write') {
        throw terminalError
      }
    })
    const stopRecording = jasmine.createSpy('stopRecording')
    const startRecordingImpl = jasmine
      .createSpy('startRecordingImpl')
      .and.callFake(function (
        lifeCycle,
        configuration,
        sessionManager,
        viewContexts,
        deflateEncoder
      ) {
        deflateEncoder.write('first replay record')
        return {
          stop: function () {
            stopRecording()
            deflateEncoder.stop()
          },
          takeSubsequentFullSnapshot: jasmine.createSpy(
            'takeSubsequentFullSnapshot'
          )
        }
      })
    const recorderApi = makeRecorderApi(startRecordingImpl, () => worker)
    const lifeCycle = new LifeCycle()

    recorderApi.start()
    recorderApi.onRumStart(
      lifeCycle,
      { workerUrl: '/worker.js' },
      {
        findTrackedSession: () => ({
          sessionReplayAllowed: true
        })
      },
      {},
      undefined
    )

    expect(stopRecording).toHaveBeenCalledTimes(1)
    expect(startRecordingImpl).toHaveBeenCalledTimes(1)
    expect(recorderApi.isRecording()).toBeFalse()
    expect(getDeflateWorkerStatus()).toBe(DeflateWorkerStatus.Nil)

    lifeCycle.notify(LifeCycleEventType.VIEW_CREATED)

    expect(stopRecording).toHaveBeenCalledTimes(2)
    expect(startRecordingImpl).toHaveBeenCalledTimes(2)
    expect(recorderApi.isRecording()).toBeFalse()
  })

  it('should remain stopped when the final encoder write fails synchronously', () => {
    const worker = new FakeWorker()
    const terminalError = new Error('footer write failed')
    worker.postMessage.and.callFake(function (message) {
      if (message.action === 'write' && message.data === 'footer') {
        throw terminalError
      }
    })
    const stopRecording = jasmine.createSpy('stopRecording')
    const startRecordingImpl = jasmine
      .createSpy('startRecordingImpl')
      .and.callFake(function (
        lifeCycle,
        configuration,
        sessionManager,
        viewContexts,
        deflateEncoder
      ) {
        return {
          stop: function (flushReason) {
            stopRecording(flushReason)
            deflateEncoder.write('footer')
          },
          takeSubsequentFullSnapshot: jasmine.createSpy(
            'takeSubsequentFullSnapshot'
          )
        }
      })
    const recorderApi = makeRecorderApi(startRecordingImpl, () => worker)
    const lifeCycle = new LifeCycle()

    recorderApi.start()
    recorderApi.onRumStart(
      lifeCycle,
      { workerUrl: '/worker.js' },
      {
        findTrackedSession: () => ({
          sessionReplayAllowed: true
        })
      },
      {},
      undefined
    )
    worker.dispatchEvent(
      new MessageEvent('message', {
        data: { type: 'initialized', version: '1.0.0' }
      })
    )

    lifeCycle.notify(LifeCycleEventType.PAGE_EXITED, {
      reason: PageExitReason.UNLOADING
    })

    expect(stopRecording).toHaveBeenCalledOnceWith(PageExitReason.UNLOADING)
    expect(recorderApi.isRecording()).toBeFalse()
    expect(getDeflateWorkerStatus()).toBe(DeflateWorkerStatus.Nil)

    lifeCycle.notify(LifeCycleEventType.VIEW_CREATED)
    lifeCycle.notify(LifeCycleEventType.SESSION_RENEWED)

    expect(startRecordingImpl).toHaveBeenCalledTimes(1)
  })

  it('should fall back to an owned replay worker after a shared stream failure', () => {
    const sharedWorker = new FakeWorker()
    const fallbackWorker = new FakeWorker()
    startDeflateWorker(
      {},
      'RUM',
      jasmine.createSpy('rumFailure'),
      () => sharedWorker
    )
    sharedWorker.dispatchEvent(
      new MessageEvent('message', {
        data: { type: 'initialized', version: '1.0.0' }
      })
    )
    const createDeflateWorkerImpl = jasmine
      .createSpy('createDeflateWorkerImpl')
      .and.returnValue(fallbackWorker)
    const stopRecording = jasmine.createSpy('stopRecording')
    const startRecordingImpl = jasmine
      .createSpy('startRecordingImpl')
      .and.returnValue({
        stop: stopRecording,
        takeSubsequentFullSnapshot: jasmine.createSpy(
          'takeSubsequentFullSnapshot'
        )
      })
    const recorderApi = makeRecorderApi(
      startRecordingImpl,
      createDeflateWorkerImpl
    )
    const sessionManager = {
      findTrackedSession: () => ({
        sessionReplayAllowed: true
      })
    }
    const lifeCycle = new LifeCycle()

    recorderApi.start()
    recorderApi.onRumStart(
      lifeCycle,
      {},
      sessionManager,
      {},
      sharedWorker
    )

    expect(recorderApi.isRecording()).toBeTrue()
    expect(createDeflateWorkerImpl).not.toHaveBeenCalled()
    expect(startRecordingImpl.calls.mostRecent().args[4]).toEqual(
      jasmine.objectContaining({
        isAsync: true
      })
    )

    sharedWorker.dispatchEvent(new Event('error'))

    expect(stopRecording).toHaveBeenCalledTimes(1)
    expect(recorderApi.isRecording()).toBeFalse()
    expect(sharedWorker.terminate).not.toHaveBeenCalled()
    expect(getDeflateWorkerStatus()).toBe(DeflateWorkerStatus.Initialized)

    lifeCycle.notify(LifeCycleEventType.VIEW_CREATED)

    expect(createDeflateWorkerImpl).toHaveBeenCalledTimes(1)
    expect(startRecordingImpl).toHaveBeenCalledTimes(2)
    expect(recorderApi.isRecording()).toBeFalse()
    fallbackWorker.dispatchEvent(
      new MessageEvent('message', {
        data: { type: 'initialized', version: '1.0.1' }
      })
    )
    expect(recorderApi.isRecording()).toBeTrue()
    expect(sharedWorker.terminate).not.toHaveBeenCalled()
  })

  it('should stop a shared replay stream without terminating the RUM worker', () => {
    const sharedWorker = new FakeWorker()
    startDeflateWorker(
      {},
      'RUM',
      jasmine.createSpy('rumFailure'),
      () => sharedWorker
    )
    sharedWorker.dispatchEvent(
      new MessageEvent('message', {
        data: { type: 'initialized', version: '1.0.0' }
      })
    )
    const createDeflateWorkerImpl = jasmine.createSpy(
      'createDeflateWorkerImpl'
    )
    const stopRecording = jasmine.createSpy('stopRecording')
    const startRecordingImpl = jasmine
      .createSpy('startRecordingImpl')
      .and.returnValue({
        stop: stopRecording,
        takeSubsequentFullSnapshot: jasmine.createSpy(
          'takeSubsequentFullSnapshot'
        )
      })
    const recorderApi = makeRecorderApi(
      startRecordingImpl,
      createDeflateWorkerImpl
    )
    const lifeCycle = new LifeCycle()

    recorderApi.start()
    recorderApi.onRumStart(
      lifeCycle,
      {},
      {
        findTrackedSession: () => ({
          sessionReplayAllowed: true
        })
      },
      {},
      sharedWorker
    )
    expect(recorderApi.isRecording()).toBeTrue()

    recorderApi.stop()
    lifeCycle.notify(LifeCycleEventType.VIEW_CREATED)
    lifeCycle.notify(LifeCycleEventType.SESSION_RENEWED)

    expect(stopRecording).toHaveBeenCalledTimes(1)
    expect(startRecordingImpl).toHaveBeenCalledTimes(1)
    expect(sharedWorker.terminate).not.toHaveBeenCalled()
    expect(createDeflateWorkerImpl).not.toHaveBeenCalled()
    expect(recorderApi.isRecording()).toBeFalse()
  })

  it('should preserve an owned worker on a normal stop and reuse it', () => {
    const ownedWorker = new FakeWorker()
    const createDeflateWorkerImpl = jasmine
      .createSpy('createDeflateWorkerImpl')
      .and.returnValue(ownedWorker)
    const stopRecording = jasmine.createSpy('stopRecording')
    const startRecordingImpl = jasmine
      .createSpy('startRecordingImpl')
      .and.returnValue({
        stop: stopRecording,
        takeSubsequentFullSnapshot: jasmine.createSpy(
          'takeSubsequentFullSnapshot'
        )
      })
    const recorderApi = makeRecorderApi(
      startRecordingImpl,
      createDeflateWorkerImpl
    )

    recorderApi.start()
    recorderApi.onRumStart(
      new LifeCycle(),
      {},
      {
        findTrackedSession: () => ({
          sessionReplayAllowed: true
        })
      },
      {},
      undefined
    )
    ownedWorker.dispatchEvent(
      new MessageEvent('message', {
        data: { type: 'initialized', version: '1.0.0' }
      })
    )
    expect(recorderApi.isRecording()).toBeTrue()

    recorderApi.stop()
    recorderApi.start()

    expect(stopRecording).toHaveBeenCalledTimes(1)
    expect(ownedWorker.terminate).not.toHaveBeenCalled()
    expect(createDeflateWorkerImpl).toHaveBeenCalledTimes(1)
    expect(startRecordingImpl).toHaveBeenCalledTimes(2)
    expect(recorderApi.isRecording()).toBeTrue()
  })

  it('should retry with a new owned worker on the next view after initialization times out', () => {
    jasmine.clock().install()
    try {
      const replayWorker = new FakeWorker()
      const stopRecording = jasmine.createSpy('stopRecording')
      const startRecordingImpl = jasmine
        .createSpy('startRecordingImpl')
        .and.returnValue({
          stop: stopRecording,
          takeSubsequentFullSnapshot: jasmine.createSpy(
            'takeSubsequentFullSnapshot'
          )
        })
      const createDeflateWorkerImpl = jasmine
        .createSpy('createDeflateWorkerImpl')
        .and.returnValue(replayWorker)
      const recorderApi = makeRecorderApi(
        startRecordingImpl,
        createDeflateWorkerImpl
      )
      const sessionManager = {
        findTrackedSession: () => ({
          sessionReplayAllowed: true
        })
      }
      const lifeCycle = new LifeCycle()

      recorderApi.start()
      recorderApi.onRumStart(
        lifeCycle,
        {},
        sessionManager,
        {},
        undefined
      )

      jasmine.clock().tick(10000)

      expect(stopRecording).toHaveBeenCalledTimes(1)
      expect(replayWorker.terminate).toHaveBeenCalledTimes(1)
      expect(getDeflateWorkerStatus()).toBe(DeflateWorkerStatus.Nil)
      expect(createDeflateWorkerImpl).toHaveBeenCalledTimes(1)
      expect(recorderApi.isRecording()).toBeFalse()

      lifeCycle.notify(LifeCycleEventType.VIEW_CREATED)

      expect(createDeflateWorkerImpl).toHaveBeenCalledTimes(2)
      expect(startRecordingImpl).toHaveBeenCalledTimes(2)
    } finally {
      jasmine.clock().uninstall()
    }
  })

  it('should retry an owned worker creation failure at most once per view', () => {
    const createDeflateWorkerImpl = jasmine
      .createSpy('createDeflateWorkerImpl')
      .and.throwError('worker creation failed')
    const startRecordingImpl = jasmine.createSpy('startRecordingImpl')
    const recorderApi = makeRecorderApi(
      startRecordingImpl,
      createDeflateWorkerImpl
    )
    const lifeCycle = new LifeCycle()

    recorderApi.start()
    recorderApi.onRumStart(
      lifeCycle,
      {},
      {
        findTrackedSession: () => ({
          sessionReplayAllowed: true
        })
      },
      {},
      undefined
    )

    expect(createDeflateWorkerImpl).toHaveBeenCalledTimes(1)
    expect(startRecordingImpl).not.toHaveBeenCalled()
    expect(recorderApi.isRecording()).toBeFalse()

    lifeCycle.notify(LifeCycleEventType.VIEW_CREATED)

    expect(createDeflateWorkerImpl).toHaveBeenCalledTimes(2)
    expect(startRecordingImpl).not.toHaveBeenCalled()

    lifeCycle.notify(LifeCycleEventType.VIEW_CREATED)

    expect(createDeflateWorkerImpl).toHaveBeenCalledTimes(3)
    expect(startRecordingImpl).not.toHaveBeenCalled()
  })

  it('should keep snapshotCanvas as an async no-op before the recorder starts', async () => {
    const recorderApi = makeRecorderApi(jasmine.createSpy('startRecordingImpl'))

    const snapshotPromise = recorderApi.snapshotCanvas(
      document.createElement('canvas')
    )
    expect(snapshotPromise).toEqual(jasmine.any(Promise))
    expect(await snapshotPromise).toEqual({
      ok: false,
      reason: 'not_recording'
    })
    expect(
      recorderApi.getSerializedNodeIdForDebug(document.createElement('canvas'))
    ).toBeUndefined()
    expect(recorderApi.$rGetDebug(0)).toBeUndefined()
    expect(recorderApi.$rGetDebug(1)).toBeUndefined()
    expect(recorderApi.$rGetDebug(2)).toBeUndefined()
    expect(recorderApi.$rGetDebug(3)).toBeUndefined()
    expect(recorderApi.$rGetDebug(4)).toBeUndefined()
    expect(recorderApi.$rGetDebug(5)).toBeUndefined()
    expect(recorderApi.$rGetDebug(6)).toBeUndefined()
    expect(recorderApi.$rGetDebug(7)).toBeUndefined()
    expect(recorderApi.$rGetDebug(8)).toBeUndefined()
  })
})
