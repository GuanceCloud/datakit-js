import {
  ActionType,
  ResourceType,
  display,
  LifeCycle,
  LifeCycleEventType
} from '@cloudcare/browser-core'
import { startRumAssembly } from '../domain/assembly'

describe('rumPublicApi', () => {
  let makeRumPublicApi
  let makeSessionReplayPublicApi
  let originalBuildEnvVersion

  function createValidInitConfiguration(extra) {
    return Object.assign(
      {
        applicationId: 'app-1',
        datakitUrl: 'https://datakit.example.com'
      },
      extra
    )
  }

  beforeEach(() => {
    originalBuildEnvVersion = globalThis.__BUILD_ENV__SDK_VERSION__
    globalThis.__BUILD_ENV__SDK_VERSION__ = 'test-version'
    ;({ makeRumPublicApi } = require('./rumPublicApi'))
    ;({ makeSessionReplayPublicApi } = require('./sessionReplayPublicApi'))
  })

  afterEach(() => {
    globalThis.__BUILD_ENV__SDK_VERSION__ = originalBuildEnvVersion
  })

  it('should use the first pre-init startView as the initial manual view and expose common context', () => {
    const startRumResult = {
      addAction: jasmine.createSpy('addAction'),
      addError: jasmine.createSpy('addError'),
      addResource: jasmine.createSpy('addResource'),
      addTiming: jasmine.createSpy('addTiming'),
      getInternalContext: jasmine.createSpy('getInternalContext'),
      getViewContext: jasmine.createSpy('getViewContext'),
      lifeCycle: {},
      session: {},
      startSession: jasmine.createSpy('startSession'),
      setForcedSession: jasmine.createSpy('setForcedSession'),
      setViewContext: jasmine.createSpy('setViewContext'),
      setViewContextProperty: jasmine.createSpy('setViewContextProperty'),
      setViewName: jasmine.createSpy('setViewName'),
      startView: jasmine.createSpy('startView'),
      stopSession: jasmine.createSpy('stopSession'),
      viewContexts: {}
    }
    const startRumImpl = jasmine
      .createSpy('startRumImpl')
      .and.returnValue(startRumResult)
    const snapshotCanvasResult = { ok: true }
    const recorderApi = {
      isRecording: jasmine.createSpy('isRecording').and.returnValue(false),
      getSerializedNodeIdForDebug: jasmine
        .createSpy('getSerializedNodeIdForDebug')
        .and.returnValue(undefined),
      getReplayPerformanceForDebug: jasmine
        .createSpy('getReplayPerformanceForDebug')
        .and.returnValue(undefined),
      onRumStart: jasmine.createSpy('onRumStart'),
      snapshotCanvas: jasmine
        .createSpy('snapshotCanvas')
        .and.returnValue(snapshotCanvasResult),
      start: jasmine.createSpy('start'),
      stop: jasmine.createSpy('stop'),
      takeSubsequentFullSnapshot: jasmine.createSpy('takeSubsequentFullSnapshot')
    }
    const rumPublicApi = makeRumPublicApi(startRumImpl, recorderApi, {
      makeRecorderPublicApi: makeSessionReplayPublicApi
    })

    rumPublicApi.setGlobalContextProperty('account', 'pro')
    rumPublicApi.setUser({
      id: 'user-1',
      email: 'user@example.com'
    })
    rumPublicApi.startView('Checkout')
    rumPublicApi.init(
      createValidInitConfiguration({
        trackViewsManually: true
      })
    )

    expect(startRumImpl).toHaveBeenCalledTimes(1)
    expect(startRumImpl.calls.mostRecent().args[4]).toEqual({
      name: 'Checkout'
    })

    const getCommonContext = startRumImpl.calls.mostRecent().args[3]
    expect(getCommonContext()).toEqual({
      context: { account: 'pro' },
      user: {
        id: 'user-1',
        email: 'user@example.com'
      },
      hasReplay: undefined
    })
    expect(startRumResult.startView).not.toHaveBeenCalled()
    expect(recorderApi.onRumStart).toHaveBeenCalledWith(
      startRumResult.lifeCycle,
      jasmine.objectContaining({
        applicationId: 'app-1'
      }),
      startRumResult.session,
      startRumResult.viewContexts,
      undefined
    )
  })

  it('should expose and rotate the SDK-managed Visitor ID in global context', () => {
    var currentVisitorId = 'p11111111111111111111111111111111'
    const visitorIdManager = {
      getId: jasmine
        .createSpy('getId')
        .and.callFake(() => currentVisitorId),
      reset: jasmine.createSpy('reset').and.callFake(() => {
        currentVisitorId = 'p22222222222222222222222222222222'
      }),
      stop: jasmine.createSpy('stop')
    }
    const startVisitorId = jasmine
      .createSpy('startVisitorId')
      .and.returnValue(visitorIdManager)
    const startRumResult = {
      lifeCycle: {},
      session: {},
      viewContexts: {}
    }
    const startRumImpl = jasmine
      .createSpy('startRumImpl')
      .and.returnValue(startRumResult)
    const recorderApi = {
      isRecording: () => false,
      onRumStart: jasmine.createSpy('onRumStart')
    }
    const rumPublicApi = makeRumPublicApi(startRumImpl, recorderApi, {
      startVisitorId
    })

    rumPublicApi.setGlobalContextProperty('visitor_id', 'customer-value')
    rumPublicApi.setGlobalContextProperty('plan', 'pro')
    rumPublicApi.init(
      createValidInitConfiguration({
        visitorId: {
          enabled: true,
          header: 'x-tw-vid',
          match: ['https://api.example.com/']
        }
      })
    )

    expect(startVisitorId).toHaveBeenCalled()
    expect(rumPublicApi.getGlobalContext()).toEqual({
      plan: 'pro',
      visitor_id: 'p11111111111111111111111111111111'
    })
    const getCommonContext = startRumImpl.calls.mostRecent().args[3]
    expect(getCommonContext().context.visitor_id).toBe(
      'p11111111111111111111111111111111'
    )
    expect(getCommonContext().visitorId).toBe(currentVisitorId)

    rumPublicApi.clearGlobalContext()
    expect(rumPublicApi.getGlobalContext()).toEqual({
      visitor_id: 'p11111111111111111111111111111111'
    })

    rumPublicApi.resetVisitorId()
    expect(visitorIdManager.reset).toHaveBeenCalled()
    expect(rumPublicApi.getGlobalContext().visitor_id).toBe(
      'p22222222222222222222222222222222'
    )
  })

  ;[false, true].forEach((enabled) => {
    it('should clone global context only once with Visitor ID enabled=' + enabled, () => {
      const startRumImpl = jasmine.createSpy('startRumImpl').and.returnValue({
        lifeCycle: {}, session: {}, viewContexts: {}
      })
      const rumPublicApi = makeRumPublicApi(startRumImpl, {
        isRecording: () => false,
        onRumStart: () => {}
      }, {
        startVisitorId: () => ({
          getId: () => enabled ? 'p11111111111111111111111111111111' : undefined,
          stop: () => {}, reset: () => {}
        })
      })
      rumPublicApi.setGlobalContext({ clone_probe: { nested: ['kept'] } })
      rumPublicApi.init(createValidInitConfiguration())
      const getCommonContext = startRumImpl.calls.mostRecent().args[3]
      const originalHasOwn = Object.prototype.hasOwnProperty
      let cloneTraversals = 0
      spyOn(Object.prototype, 'hasOwnProperty').and.callFake(function (key) {
        if (key === 'clone_probe') {
          cloneTraversals += 1
        }
        return originalHasOwn.call(this, key)
      })

      const context = getCommonContext()
      const actualTraversals = cloneTraversals

      expect(actualTraversals).toBe(1)
      expect(context.context.clone_probe).toEqual({ nested: ['kept'] })
      expect(context.visitorId).toBe(
        enabled ? 'p11111111111111111111111111111111' : undefined
      )
      context.context.clone_probe.nested.push('not shared')
      expect(rumPublicApi.getGlobalContext().clone_probe.nested).toEqual(['kept'])
    })
  })

  ;['before init', 'plugin onInit', 'pending remote configuration'].forEach((stage) => {
    it('should enrich errors buffered ' + stage + ' with the SDK Visitor ID', () => {
      const sdkVisitorId = 'p11111111111111111111111111111111'
      const collected = jasmine.createSpy('collected')
      const OriginalXMLHttpRequest = window.XMLHttpRequest
      let remoteRequest
      class RemoteConfigurationRequest extends EventTarget {
        constructor() {
          super()
          remoteRequest = this
          this.open = jasmine.createSpy('open')
          this.send = jasmine.createSpy('send')
        }
      }
      const startRumImpl = (configuration, recorder, tracker, getCommonContext) => {
        const lifeCycle = new LifeCycle()
        startRumAssembly(
          configuration,
          lifeCycle,
          { findTrackedSession: () => ({ id: 'session-1' }) },
          { getId: () => 'user-1' },
          { findView: () => ({ id: 'view-1', context: { visitor_id: 'view-value' } }) },
          { findUrl: () => ({ url: 'https://example.com/' }) },
          { findActionId: () => undefined, findAllActionId: () => [] },
          { get: () => ({}) },
          getCommonContext,
          () => {},
          (callback) => callback({})
        )
        lifeCycle.subscribe(LifeCycleEventType.RUM_EVENT_COLLECTED, collected)
        return {
          lifeCycle, session: {}, viewContexts: {},
          addError: (error, savedCommonContext) => {
            lifeCycle.notify(LifeCycleEventType.RAW_RUM_EVENT_COLLECTED, {
              startTime: 0,
              rawRumEvent: { type: 'error', error: { message: 'bootstrap failure' } },
              savedCommonContext,
              customerContext: { visitor_id: 'event-value' }
            })
          }
        }
      }
      const rumPublicApi = makeRumPublicApi(startRumImpl, {
        isRecording: () => false, onRumStart: () => {}
      }, {
        startVisitorId: () => ({
          getId: () => sdkVisitorId, stop: () => {}, reset: () => {}
        })
      })
      const configuration = createValidInitConfiguration({
        visitorId: { enabled: true, header: 'x-tw-vid', match: ['https://example.com/'] }
      })
      rumPublicApi.setGlobalContext({ visitor_id: 'pre-init-customer-value', phase: stage })
      try {
        if (stage === 'before init') {
          rumPublicApi.addError(new Error('bootstrap failure'))
        } else if (stage === 'plugin onInit') {
          configuration.plugins = [{
            name: 'bootstrap-errors',
            onInit: ({ addError }) => addError({ error: new Error('bootstrap failure') })
          }]
        } else {
          window.XMLHttpRequest = RemoteConfigurationRequest
          configuration.remoteConfiguration = true
        }
        rumPublicApi.init(configuration)
        if (stage === 'pending remote configuration') {
          expect(collected).not.toHaveBeenCalled()
          rumPublicApi.addError(new Error('bootstrap failure'))
          remoteRequest.status = 200
          remoteRequest.responseText = JSON.stringify({ content: {} })
          remoteRequest.dispatchEvent(new Event('load'))
        }

        expect(collected).toHaveBeenCalledTimes(1)
        expect(collected.calls.mostRecent().args[0].context).toEqual({
          visitor_id: sdkVisitorId,
          phase: stage
        })
        expect(collected.calls.mostRecent().args[0].visitorId).toBeUndefined()
      } finally {
        window.XMLHttpRequest = OriginalXMLHttpRequest
      }
    })
  })

  it('should let plugins configure manual views before RUM starts', () => {
    const startRumResult = {
      addAction: jasmine.createSpy('addAction'),
      addError: jasmine.createSpy('addError'),
      addResource: jasmine.createSpy('addResource'),
      addTiming: jasmine.createSpy('addTiming'),
      getInternalContext: jasmine.createSpy('getInternalContext'),
      getViewContext: jasmine.createSpy('getViewContext'),
      lifeCycle: {},
      session: {},
      setForcedSession: jasmine.createSpy('setForcedSession'),
      setViewContext: jasmine.createSpy('setViewContext'),
      setViewContextProperty: jasmine.createSpy('setViewContextProperty'),
      setViewName: jasmine.createSpy('setViewName'),
      startView: jasmine.createSpy('startView'),
      stopSession: jasmine.createSpy('stopSession'),
      viewContexts: {}
    }
    const startRumImpl = jasmine
      .createSpy('startRumImpl')
      .and.returnValue(startRumResult)
    const recorderApi = {
      isRecording: jasmine.createSpy('isRecording').and.returnValue(false),
      getSerializedNodeIdForDebug: jasmine
        .createSpy('getSerializedNodeIdForDebug')
        .and.returnValue(undefined),
      getReplayPerformanceForDebug: jasmine
        .createSpy('getReplayPerformanceForDebug')
        .and.returnValue(undefined),
      onRumStart: jasmine.createSpy('onRumStart'),
      snapshotCanvas: jasmine.createSpy('snapshotCanvas'),
      start: jasmine.createSpy('start'),
      stop: jasmine.createSpy('stop'),
      takeSubsequentFullSnapshot: jasmine.createSpy('takeSubsequentFullSnapshot')
    }
    const plugin = {
      name: 'test-plugin',
      onInit: jasmine.createSpy('onInit').and.callFake(function (context) {
        context.initConfiguration.trackViewsManually = true
        context.publicApi.startView('Plugin initial view')
      }),
      onRumStart: jasmine.createSpy('onRumStart'),
      getConfigurationTelemetry: function () {
        return { router: true }
      }
    }
    const rumPublicApi = makeRumPublicApi(startRumImpl, recorderApi, {
      makeRecorderPublicApi: makeSessionReplayPublicApi
    })
    const initConfiguration = createValidInitConfiguration({
      plugins: [plugin]
    })

    rumPublicApi.init(initConfiguration)

    expect(plugin.onInit).toHaveBeenCalledWith({
      onConfigurationReady: jasmine.any(Function),
      addError: jasmine.any(Function),
      publicApi: rumPublicApi,
      rum: rumPublicApi,
      initConfiguration: initConfiguration
    })
    expect(initConfiguration.trackViewsManually).toBeTrue()
    expect(startRumImpl).toHaveBeenCalledTimes(1)
    expect(startRumImpl.calls.mostRecent().args[4]).toEqual({
      name: 'Plugin initial view'
    })
    const pluginAddError = plugin.onInit.calls.mostRecent().args[0].addError
    expect(plugin.onRumStart).toHaveBeenCalledWith({
      addError: pluginAddError,
      publicApi: rumPublicApi,
      rum: rumPublicApi
    })
    expect(plugin.onInit).toHaveBeenCalledBefore(plugin.onRumStart)
  })

  it('should protect plugin errors and preserve their common context', () => {
    const startRumResult = {
      addAction: jasmine.createSpy('addAction'),
      addError: jasmine.createSpy('addError'),
      addResource: jasmine.createSpy('addResource'),
      addTiming: jasmine.createSpy('addTiming'),
      getInternalContext: jasmine.createSpy('getInternalContext'),
      getViewContext: jasmine.createSpy('getViewContext'),
      lifeCycle: {},
      session: {},
      setForcedSession: jasmine.createSpy('setForcedSession'),
      setViewContext: jasmine.createSpy('setViewContext'),
      setViewContextProperty: jasmine.createSpy('setViewContextProperty'),
      setViewName: jasmine.createSpy('setViewName'),
      startView: jasmine.createSpy('startView'),
      stopSession: jasmine.createSpy('stopSession'),
      viewContexts: {}
    }
    const recorderApi = {
      isRecording: jasmine.createSpy('isRecording').and.returnValue(false),
      getReplayPerformanceForDebug: jasmine
        .createSpy('getReplayPerformanceForDebug')
        .and.returnValue(undefined),
      onRumStart: jasmine.createSpy('onRumStart'),
      start: jasmine.createSpy('start'),
      stop: jasmine.createSpy('stop')
    }
    let pluginAddError
    const pluginError = new Error('framework render failed')
    const plugin = {
      name: 'framework-plugin',
      onInit: function (context) {
        pluginAddError = context.addError
        context.initConfiguration.trackViewsManually = true
        context.addError({
          error: pluginError,
          handlingStack: 'framework stack',
          context: { feature: 'checkout', ignored: function () {} },
          startClocks: { relative: 10, timeStamp: 20 }
        })
        context.publicApi.setGlobalContextProperty('phase', 'after-error')
        context.publicApi.startView('Framework initial view')
      }
    }
    const rumPublicApi = makeRumPublicApi(
      jasmine.createSpy('startRumImpl').and.returnValue(startRumResult),
      recorderApi
    )
    rumPublicApi.setGlobalContextProperty('phase', 'before-error')

    rumPublicApi.init(
      createValidInitConfiguration({
        plugins: [plugin]
      })
    )

    expect(startRumResult.addError).toHaveBeenCalledWith(
      {
        error: pluginError,
        handlingStack: 'framework stack',
        context: { feature: 'checkout', ignored: '[Function] ignored' },
        startClocks: { relative: 10, timeStamp: 20 }
      },
      jasmine.objectContaining({
        context: { phase: 'before-error' }
      })
    )
    expect(pluginAddError).not.toBe(startRumResult.addError)

    startRumResult.addError.and.throwError('collector failed')
    expect(function () {
      pluginAddError({
        error: new Error('second framework error'),
        startClocks: { relative: 30, timeStamp: 40 }
      })
    }).not.toThrow()
  })

  it('should keep starting RUM when a plugin throws during initialization', () => {
    const displayErrorSpy = spyOn(display, 'error')
    const startRumResult = {
      addAction: jasmine.createSpy('addAction'),
      addError: jasmine.createSpy('addError'),
      addResource: jasmine.createSpy('addResource'),
      addTiming: jasmine.createSpy('addTiming'),
      getInternalContext: jasmine.createSpy('getInternalContext'),
      getViewContext: jasmine.createSpy('getViewContext'),
      lifeCycle: {},
      session: {},
      setForcedSession: jasmine.createSpy('setForcedSession'),
      setViewContext: jasmine.createSpy('setViewContext'),
      setViewContextProperty: jasmine.createSpy('setViewContextProperty'),
      setViewName: jasmine.createSpy('setViewName'),
      startView: jasmine.createSpy('startView'),
      stopSession: jasmine.createSpy('stopSession'),
      viewContexts: {}
    }
    const startRumImpl = jasmine
      .createSpy('startRumImpl')
      .and.returnValue(startRumResult)
    const recorderApi = {
      isRecording: jasmine.createSpy('isRecording').and.returnValue(false),
      getSerializedNodeIdForDebug: jasmine
        .createSpy('getSerializedNodeIdForDebug')
        .and.returnValue(undefined),
      getReplayPerformanceForDebug: jasmine
        .createSpy('getReplayPerformanceForDebug')
        .and.returnValue(undefined),
      onRumStart: jasmine.createSpy('onRumStart'),
      snapshotCanvas: jasmine.createSpy('snapshotCanvas'),
      start: jasmine.createSpy('start'),
      stop: jasmine.createSpy('stop'),
      takeSubsequentFullSnapshot: jasmine.createSpy('takeSubsequentFullSnapshot')
    }
    const pluginError = new Error('plugin failed')
    const plugin = {
      name: 'broken-plugin',
      onInit: jasmine.createSpy('onInit').and.throwError(pluginError)
    }
    const rumPublicApi = makeRumPublicApi(startRumImpl, recorderApi, {
      makeRecorderPublicApi: makeSessionReplayPublicApi
    })

    rumPublicApi.init(
      createValidInitConfiguration({
        plugins: [plugin]
      })
    )

    expect(displayErrorSpy).toHaveBeenCalledWith(
      'broken-plugin plugin onInit threw an error:',
      pluginError
    )
    expect(startRumImpl).toHaveBeenCalledTimes(1)
  })

  it('should delegate public APIs to the started strategy with sanitized payloads', () => {
    const startRumResult = {
      addAction: jasmine.createSpy('addAction'),
      addError: jasmine.createSpy('addError'),
      addResource: jasmine.createSpy('addResource'),
      addTiming: jasmine.createSpy('addTiming'),
      getInternalContext: jasmine.createSpy('getInternalContext').and.returnValue({
        view: { id: 'view-1' }
      }),
      getViewContext: jasmine.createSpy('getViewContext').and.returnValue({
        plan: 'pro'
      }),
      lifeCycle: {},
      session: {},
      startSession: jasmine.createSpy('startSession'),
      setForcedSession: jasmine.createSpy('setForcedSession'),
      setViewContext: jasmine.createSpy('setViewContext'),
      setViewContextProperty: jasmine.createSpy('setViewContextProperty'),
      setViewName: jasmine.createSpy('setViewName'),
      startView: jasmine.createSpy('startView'),
      stopSession: jasmine.createSpy('stopSession'),
      viewContexts: {}
    }
    const startRumImpl = jasmine
      .createSpy('startRumImpl')
      .and.returnValue(startRumResult)
    const recorderApi = {
      isRecording: jasmine.createSpy('isRecording').and.returnValue(true),
      getSerializedNodeIdForDebug: jasmine
        .createSpy('getSerializedNodeIdForDebug')
        .and.returnValue(42),
      getReplayPerformanceForDebug: jasmine
        .createSpy('getReplayPerformanceForDebug')
        .and.returnValue({
          processMutationsCount: 3
        }),
      onRumStart: jasmine.createSpy('onRumStart'),
      snapshotCanvas: jasmine.createSpy('snapshotCanvas'),
      start: jasmine.createSpy('start'),
      stop: jasmine.createSpy('stop'),
      takeSubsequentFullSnapshot: jasmine.createSpy('takeSubsequentFullSnapshot')
    }
    const rumPublicApi = makeRumPublicApi(startRumImpl, recorderApi, {
      makeRecorderPublicApi: makeSessionReplayPublicApi
    })

    rumPublicApi.init(createValidInitConfiguration())
    rumPublicApi.setViewName('Checkout')
    rumPublicApi.setViewContext({ plan: 'pro' })
    rumPublicApi.setViewContextProperty('step', 2)
    rumPublicApi.addResource({ url: '/asset.js', keep: true, fn: () => {} })
    rumPublicApi.addTypeAction('submit', 42, { nested: { ok: true } })
    rumPublicApi.addAction('clicked', { answer: 42 })
    rumPublicApi.addError(new Error('boom'), { extra: 'value' })
    rumPublicApi.addTiming('ready state', 123)
    rumPublicApi.stopSession()
    rumPublicApi.startSession({ sessionSampleRate: 100 })
    rumPublicApi.setForcedSession()

    expect(startRumResult.setViewName).toHaveBeenCalledWith('Checkout')
    expect(startRumResult.setViewContext).toHaveBeenCalledWith({ plan: 'pro' })
    expect(startRumResult.setViewContextProperty).toHaveBeenCalledWith(
      'step',
      2
    )
    expect(startRumResult.addResource).toHaveBeenCalledWith(
      jasmine.objectContaining({
        context: jasmine.objectContaining({
          url: '/asset.js',
          keep: true
        }),
        type: ResourceType.CUSTOM,
        startClocks: jasmine.any(Object),
        handlingStack: jasmine.any(String)
      })
    )
    expect(startRumResult.addAction).toHaveBeenCalledWith(
      jasmine.objectContaining({
        name: 'submit',
        type: ActionType.CUSTOM,
        context: { nested: { ok: true } },
        startClocks: jasmine.any(Object),
        handlingStack: jasmine.any(String)
      })
    )
    expect(startRumResult.addAction).toHaveBeenCalledWith(
      jasmine.objectContaining({
        name: 'clicked',
        type: ActionType.CUSTOM,
        context: { answer: 42 },
        startClocks: jasmine.any(Object),
        handlingStack: jasmine.any(String)
      })
    )
    expect(startRumResult.addError).toHaveBeenCalledWith(
      jasmine.objectContaining({
        error: jasmine.any(Error),
        context: { extra: 'value' },
        startClocks: jasmine.any(Object),
        handlingStack: jasmine.any(String)
      })
    )
    expect(startRumResult.addTiming).toHaveBeenCalledWith('ready state', 123)
    expect(startRumResult.stopSession).toHaveBeenCalled()
    expect(startRumResult.startSession).toHaveBeenCalledWith({
      sessionSampleRate: 100
    })
    expect(startRumResult.setForcedSession).toHaveBeenCalled()
    expect(rumPublicApi.getViewContext()).toEqual({ plan: 'pro' })
    expect(rumPublicApi.getInternalContext()).toEqual({
      view: { id: 'view-1' }
    })
  })

  it('should expose session replay controls and clone the init configuration', () => {
    const snapshotCanvasResult = { ok: true }
    const autoSnapshotResult = {
      status: 'completed',
      selectedCanvasCount: 1
    }
    const canvasMutationDebugResult = {
      canvasId: 42,
      encodedBytesCount: 2048
    }
    const autoSnapshotHistoryResult = [
      {
        status: 'completed',
        selectedCanvasCount: 1
      }
    ]
    const canvasMutationHistoryResult = [canvasMutationDebugResult]
    const replaySegmentFlushResult = {
      creationReason: 'init',
      flushReason: 'segment_duration_limit',
      recordCountsByType: {
        mutation: 12,
        canvas_mutation: 5
      }
    }
    const replaySegmentFlushHistoryResult = [
      {
        creationReason: 'init',
        flushReason: 'segment_duration_limit'
      },
      {
        creationReason: 'segment_bytes_limit',
        flushReason: 'segment_bytes_limit'
      }
    ]
    const replayPerformanceResult = {
      processMutationsCount: 7,
      mutationCallbackCount: 2,
      replaySegmentFlushCount: 1
    }
    const domMutationDebugResult = {
      addsCount: 1,
      removesCount: 0,
      textsCount: 0,
      attributesCount: 0
    }
    const domMutationHistoryResult = [domMutationDebugResult]
    const replayDebugResults = [
      autoSnapshotResult,
      autoSnapshotHistoryResult,
      canvasMutationDebugResult,
      canvasMutationHistoryResult,
      domMutationDebugResult,
      domMutationHistoryResult,
      replaySegmentFlushResult,
      replaySegmentFlushHistoryResult,
      replayPerformanceResult
    ]
    const startRumImpl = jasmine.createSpy('startRumImpl').and.returnValue({
      addAction: jasmine.createSpy('addAction'),
      addError: jasmine.createSpy('addError'),
      addResource: jasmine.createSpy('addResource'),
      addTiming: jasmine.createSpy('addTiming'),
      getInternalContext: jasmine.createSpy('getInternalContext'),
      getViewContext: jasmine.createSpy('getViewContext'),
      lifeCycle: {},
      session: {},
      startSession: jasmine.createSpy('startSession'),
      setForcedSession: jasmine.createSpy('setForcedSession'),
      setViewContext: jasmine.createSpy('setViewContext'),
      setViewContextProperty: jasmine.createSpy('setViewContextProperty'),
      setViewName: jasmine.createSpy('setViewName'),
      startView: jasmine.createSpy('startView'),
      stopSession: jasmine.createSpy('stopSession'),
      viewContexts: {}
    })
    const recorderApi = {
      isRecording: jasmine.createSpy('isRecording').and.returnValue(false),
      $rGetDebug: jasmine
        .createSpy('$rGetDebug')
        .and.callFake(function (debugIndex) {
          return replayDebugResults[debugIndex]
        }),
      flushReplayMutationsForDebug: jasmine.createSpy(
        'flushReplayMutationsForDebug'
      ),
      getSerializedNodeIdForDebug: jasmine
        .createSpy('getSerializedNodeIdForDebug')
        .and.returnValue(42),
      onRumStart: jasmine.createSpy('onRumStart'),
      snapshotCanvas: jasmine
        .createSpy('snapshotCanvas')
        .and.returnValue(snapshotCanvasResult),
      start: jasmine.createSpy('start'),
      stop: jasmine.createSpy('stop'),
      takeSubsequentFullSnapshot: jasmine.createSpy('takeSubsequentFullSnapshot')
    }
    const rumPublicApi = makeRumPublicApi(startRumImpl, recorderApi, {
      makeRecorderPublicApi: makeSessionReplayPublicApi
    })
    const initConfiguration = createValidInitConfiguration({
      sampleRate: 80
    })

    rumPublicApi.init(initConfiguration)
    const clonedInitConfiguration = rumPublicApi.getInitConfiguration()
    clonedInitConfiguration.applicationId = 'changed'

    expect(rumPublicApi.getInitConfiguration()).toEqual(
      jasmine.objectContaining({
        applicationId: 'app-1',
        sampleRate: 80
      })
    )

    rumPublicApi.startSessionReplayRecording({ force: true })
    expect(rumPublicApi.isRecording()).toBeFalse()
    rumPublicApi.stopSessionReplayRecording()
    rumPublicApi.takeSubsequentFullSnapshot()
    expect(
      rumPublicApi.getSerializedNodeIdForDebug(document.createElement('canvas'))
    ).toBe(42)
    expect(rumPublicApi.getLastAutoCanvasSnapshotResultForDebug()).toEqual(
      autoSnapshotResult
    )
    expect(rumPublicApi.getAutoCanvasSnapshotDebugHistoryForDebug()).toEqual(
      autoSnapshotHistoryResult
    )
    expect(rumPublicApi.getLastCanvasMutationForDebug()).toEqual(
      canvasMutationDebugResult
    )
    expect(rumPublicApi.getCanvasMutationHistoryForDebug()).toEqual(
      canvasMutationHistoryResult
    )
    expect(rumPublicApi.getLastDomMutationForDebug()).toEqual(
      domMutationDebugResult
    )
    expect(rumPublicApi.getDomMutationHistoryForDebug()).toEqual(
      domMutationHistoryResult
    )
    expect(rumPublicApi.getLastReplaySegmentFlushForDebug()).toEqual(
      replaySegmentFlushResult
    )
    expect(rumPublicApi.getReplaySegmentFlushHistoryForDebug()).toEqual(
      replaySegmentFlushHistoryResult
    )
    expect(rumPublicApi.getReplayPerformanceForDebug()).toEqual(
      replayPerformanceResult
    )
    rumPublicApi.flushReplayMutationsForDebug()
    expect(rumPublicApi.snapshotCanvas(document.createElement('canvas'))).toBe(
      snapshotCanvasResult
    )

    expect(recorderApi.start).toHaveBeenCalledWith({ force: true })
    expect(recorderApi.isRecording).toHaveBeenCalled()
    expect(recorderApi.stop).toHaveBeenCalled()
    expect(recorderApi.takeSubsequentFullSnapshot).toHaveBeenCalled()
    expect(recorderApi.getSerializedNodeIdForDebug).toHaveBeenCalled()
    expect(recorderApi.$rGetDebug.calls.allArgs()).toEqual([
      [0],
      [1],
      [2],
      [3],
      [4],
      [5],
      [6],
      [7],
      [8]
    ])
    expect(recorderApi.flushReplayMutationsForDebug).toHaveBeenCalled()
    expect(recorderApi.snapshotCanvas).toHaveBeenCalled()
  })

  it('should omit session replay controls when disabled by entry options', () => {
    const startRumImpl = jasmine.createSpy('startRumImpl')
    const recorderApi = {
      isRecording: jasmine.createSpy('isRecording').and.returnValue(false),
      onRumStart: jasmine.createSpy('onRumStart'),
      start: jasmine.createSpy('start'),
      stop: jasmine.createSpy('stop')
    }

    const rumPublicApi = makeRumPublicApi(startRumImpl, recorderApi, {
      makeRecorderPublicApi: undefined
    })

    expect(rumPublicApi.startSessionReplayRecording).toBeUndefined()
    expect(rumPublicApi.isRecording).toBeUndefined()
    expect(rumPublicApi.stopSessionReplayRecording).toBeUndefined()
    expect(rumPublicApi.takeSubsequentFullSnapshot).toBeUndefined()
    expect(rumPublicApi.snapshotCanvas).toBeUndefined()
  })

  it('should expose resource tracker APIs', () => {
    const startRumImpl = jasmine.createSpy('startRumImpl').and.returnValue({
      addAction: jasmine.createSpy('addAction'),
      addError: jasmine.createSpy('addError'),
      addResource: jasmine.createSpy('addResource'),
      addTiming: jasmine.createSpy('addTiming'),
      appendResourceContext: jasmine.createSpy('appendResourceContext'),
      createResourceTrackerId: jasmine.createSpy('createResourceTrackerId'),
      finishResource: jasmine.createSpy('finishResource'),
      getInternalContext: jasmine.createSpy('getInternalContext'),
      getResource: jasmine.createSpy('getResource'),
      getViewContext: jasmine.createSpy('getViewContext'),
      lifeCycle: {},
      session: {},
      startSession: jasmine.createSpy('startSession'),
      setForcedSession: jasmine.createSpy('setForcedSession'),
      setResourceContext: jasmine.createSpy('setResourceContext'),
      setViewContext: jasmine.createSpy('setViewContext'),
      setViewContextProperty: jasmine.createSpy('setViewContextProperty'),
      setViewName: jasmine.createSpy('setViewName'),
      startView: jasmine.createSpy('startView'),
      stopSession: jasmine.createSpy('stopSession'),
      viewContexts: {}
    })
    const recorderApi = {
      isRecording: jasmine.createSpy('isRecording').and.returnValue(false),
      getReplayPerformanceForDebug: jasmine
        .createSpy('getReplayPerformanceForDebug')
        .and.returnValue(undefined),
      onRumStart: jasmine.createSpy('onRumStart'),
      snapshotCanvas: jasmine.createSpy('snapshotCanvas'),
      start: jasmine.createSpy('start'),
      stop: jasmine.createSpy('stop'),
      takeSubsequentFullSnapshot: jasmine.createSpy('takeSubsequentFullSnapshot')
    }
    const rumPublicApi = makeRumPublicApi(startRumImpl, recorderApi)

    const trackerId = rumPublicApi.createResourceTrackerId()
    expect(typeof trackerId).toBe('string')

    rumPublicApi.setResourceContext(trackerId, {
      order_id: '123',
      fn: () => {}
    })
    rumPublicApi.appendResourceContext(trackerId, {
      result: 'success',
      nested: { ok: true }
    })

    expect(rumPublicApi.getResource(trackerId)).toEqual(
      jasmine.objectContaining({
        trackerId: trackerId,
        status: 'created',
        context: jasmine.objectContaining({
          order_id: '123',
          result: 'success',
          nested: { ok: true }
        })
      })
    )

    rumPublicApi.finishResource(trackerId)
    expect(rumPublicApi.getResource(trackerId)).toEqual(
      jasmine.objectContaining({
        status: 'finished'
      })
    )
  })
})
