import { display, initFetchObservable, resetFetchObservable, resetMonitor, resetTelemetry } from '@cloudcare/browser-core'
import { angularPlugin, resetAngularPlugin, trackAngularRouter } from '../../../rum-angular/src'
import { makeRecorderApiStub } from './recorderApiStub'

describe('RUM initialization callbacks', () => {
  let createPreStartStrategy
  let makeRumPublicApi
  let previousVersion
  let originalXHR
  let originalFetch
  let requests
  let startRum
  let onInitSuccess
  let onInitError

  function configuration(extra) {
    return Object.assign({
      applicationId: 'init-callback', datakitOrigin: 'https://example.com',
      onInitSuccess, onInitError
    }, extra)
  }
  function strategy(options) {
    return createPreStartStrategy(options || {}, () => ({}), startRum)
  }
  function respond(response, status = 200) {
    const xhr = requests[requests.length - 1]
    xhr.status = status
    xhr.responseText = JSON.stringify(response)
    xhr.dispatchEvent(new Event('load'))
  }

  beforeEach(() => {
    previousVersion = globalThis.__BUILD_ENV__SDK_VERSION__
    globalThis.__BUILD_ENV__SDK_VERSION__ = 'test-version'
    ;({ createPreStartStrategy } = require('./perStartRum'))
    ;({ makeRumPublicApi } = require('./rumPublicApi'))
    originalXHR = window.XMLHttpRequest
    originalFetch = window.fetch
    resetFetchObservable()
    requests = []
    window.XMLHttpRequest = class extends EventTarget {
      constructor() { super(); requests.push(this) }
      open() {}
      send() {}
    }
    startRum = jasmine.createSpy('startRum').and.returnValue({ startView() {} })
    onInitSuccess = jasmine.createSpy('onInitSuccess')
    onInitError = jasmine.createSpy('onInitError')
    spyOn(display, 'error')
    spyOn(display, 'warn')
  })
  afterEach(() => {
    globalThis.__BUILD_ENV__SDK_VERSION__ = previousVersion
    window.XMLHttpRequest = originalXHR
    window.fetch = originalFetch
    resetFetchObservable()
    resetMonitor()
    resetTelemetry()
  })

  it('notifies success after automatic RUM startup and keeps init returning void', () => {
    const api = strategy()
    expect(api.init(configuration())).toBeUndefined()
    expect(onInitSuccess).toHaveBeenCalledOnceWith({ remoteConfiguration: 'disabled' })
    expect(startRum).toHaveBeenCalledBefore(onInitSuccess)
    expect(onInitError).not.toHaveBeenCalled()
  })

  it('waits for remote configuration and applies it before success', () => {
    strategy().init(configuration({ remoteConfiguration: true }))
    expect(onInitSuccess).not.toHaveBeenCalled()
    expect(startRum).not.toHaveBeenCalled()
    respond({ content: { 'R.init-callback.service': 'remote-service' } })
    expect(startRum.calls.mostRecent().args[0].service).toBe('remote-service')
    expect(onInitSuccess).toHaveBeenCalledOnceWith({ remoteConfiguration: 'applied' })
    expect(onInitError).not.toHaveBeenCalled()
  })

  ;['error', 'timeout', 'abort'].forEach(event => {
    it('reports successful local fallback after remote ' + event, () => {
      strategy().init(configuration({ remoteConfiguration: true }))
      requests[0].dispatchEvent(new Event(event))
      respond({ content: {} })
      expect(onInitSuccess).toHaveBeenCalledOnceWith(jasmine.objectContaining({
        remoteConfiguration: 'fallback', remoteConfigurationError: jasmine.any(Object)
      }))
      expect(onInitError).not.toHaveBeenCalled()
      expect(startRum).toHaveBeenCalledTimes(1)
    })
  })

  it('reports validation failure after remote overrides and allows a new attempt', () => {
    const api = strategy()
    api.init(configuration({ remoteConfiguration: true }))
    respond({ content: { 'R.init-callback.sessionSampleRate': 200 } })
    expect(onInitError).toHaveBeenCalledOnceWith(jasmine.objectContaining({ code: 'invalid_configuration' }))
    expect(onInitSuccess).not.toHaveBeenCalled()
    api.init(configuration())
    expect(onInitSuccess).toHaveBeenCalledTimes(1)
  })

  ;[
    [{ applicationId: '' }, 'invalid_configuration'],
    [{ plugins: [{ name: '' }] }, 'invalid_plugins'],
    [{ sessionPersistence: 'unavailable' }, 'storage_unavailable']
  ].forEach(([extra, code]) => {
    it('reports ' + code + ' without success', () => {
      strategy().init(configuration(extra))
      expect(onInitError).toHaveBeenCalledOnceWith(jasmine.objectContaining({ code }))
      expect(onInitSuccess).not.toHaveBeenCalled()
      expect(startRum).not.toHaveBeenCalled()
    })
  })

  ;[false, true].forEach(invalid => {
    it('releases configuration callbacks with a retained plugin context, invalid=' + invalid, async () => {
      if (typeof window.gc !== 'function' || typeof WeakRef !== 'function') pending('Requires explicit GC')
      let context, scratch
      let calls = 0
      function register(ctx) {
        const data = { value: 1 }
        ctx.onConfigurationReady(() => { calls += data.value })
        return new WeakRef(data)
      }
      const plugin = {
        name: 'setup',
        onInit(ctx) {
          context = ctx
          scratch = register(ctx)
        }
      }
      const api = makeRumPublicApi(startRum, makeRecorderApiStub(), {})
      api.init(configuration({
        applicationId: invalid ? '' : 'init-callback',
        trackViewsManually: true,
        plugins: [plugin]
      }))
      const late = register(context)
      expect(calls).toBe(invalid ? 0 : 1)
      // WeakRef keeps a newly referenced object alive until the current job ends.
      await new Promise(resolve => window.setTimeout(resolve, 0))
      window.gc()
      expect(scratch.deref()).toBeUndefined()
      expect(late.deref()).toBeUndefined()
      expect(context.publicApi).toBe(api)
    })
  })

  describe('Angular Router initialization retries', () => {
    let api, views, actions

    function router(path) {
      const handlers = []
      return {
        url: path,
        navigated: true,
        routerState: { snapshot: { root: {} } },
        events: { subscribe(handler) { handlers.push(handler) } },
        navigate(url) {
          this.url = url
          handlers.forEach(handler => handler({ id: 1, url, urlAfterRedirects: url }))
        }
      }
    }

    function plugin(target, getViewName = (_root, url) => url) {
      return angularPlugin({ router: target, getViewName })
    }

    beforeEach(() => {
      resetAngularPlugin()
      views = []
      actions = []
      api = makeRumPublicApi((_config, _recorder, _tracker, _context, initialView) => {
        views.push(initialView?.name || 'automatic')
        return {
          lifeCycle: {}, session: {}, viewContexts: {},
          startView(view) { views.push(view.name) },
          addAction(action) { actions.push(action.name) }
        }
      }, makeRecorderApiStub(), {})
    })
    afterEach(resetAngularPlugin)

    it('uses only the corrected Router and preserves queued business calls', () => {
      const old = router('/previous')
      const current = router('/current')
      api.init(configuration({ applicationId: '', plugins: [plugin(old)] }))
      api.startView('business')
      api.addAction('queued')
      api.init(configuration({ plugins: [plugin(current)] }))
      old.navigate('/from-old-router')
      current.navigate('/next')
      expect(views).toEqual(['business', '/current', '/next'])
      expect(actions).toEqual(['queued'])
    })

    it('discards the failed plugin when the retry uses automatic tracking', () => {
      const old = router('/previous')
      api.init(configuration({ applicationId: '', plugins: [plugin(old)] }))
      api.init(configuration())
      old.navigate('/from-old-router')
      expect(views).toEqual(['automatic'])
    })

    it('uses the corrected naming function for the current route without another navigation', () => {
      const current = router('/current')
      api.init(configuration({ applicationId: '', plugins: [plugin(current, () => undefined)] }))
      api.init(configuration({ plugins: [plugin(current)] }))
      expect(onInitSuccess).toHaveBeenCalledTimes(1)
      expect(views).toEqual(['/current'])
    })

    it('retains a pending provider until an accepted configuration and reads its latest route', () => {
      const current = router('/previous')
      trackAngularRouter(current)
      api.init(configuration({ remoteConfiguration: true, plugins: [plugin(true)] }))
      current.navigate('/intermediate')
      respond({ content: { 'R.init-callback.sessionSampleRate': 200 } })
      current.navigate('/current')
      api.init(configuration({ plugins: [plugin(true)] }))
      current.navigate('/next')
      expect(views).toEqual(['/current', '/next'])
    })
  })

  it('lets manual-view callers start the first view inside onInitSuccess', () => {
    const api = strategy()
    onInitSuccess.and.callFake(() => {
      expect(startRum).not.toHaveBeenCalled()
      api.startView({ name: 'first-view' })
    })
    api.init(configuration({ remoteConfiguration: true, trackViewsManually: true }))
    respond({ content: {} })
    expect(startRum).toHaveBeenCalledTimes(1)
    expect(startRum.calls.mostRecent().args[2]).toEqual({ name: 'first-view' })
    expect(onInitSuccess).toHaveBeenCalledTimes(1)
  })

  ;[false, true].forEach(fails => {
    it('waits for the compression Worker to ' + (fails ? 'fail' : 'initialize'), () => {
      let ready, fail
      const api = strategy({ startCompressionWorker: (config, source, onFailure, factory, onReady) => {
        ready = onReady; fail = onFailure
        return {}
      } })
      api.init(configuration({ compressIntakeRequests: true, sendContentTypeByJson: false }))
      expect(onInitSuccess).not.toHaveBeenCalled()
      expect(startRum).toHaveBeenCalledTimes(1)
      if (fails) {
        fail(); ready()
        expect(onInitError).toHaveBeenCalledOnceWith(jasmine.objectContaining({ code: 'worker_initialization_failed' }))
        expect(onInitSuccess).not.toHaveBeenCalled()
      } else {
        ready(); ready(); fail()
        expect(onInitSuccess).toHaveBeenCalledTimes(1)
        expect(onInitError).not.toHaveBeenCalled()
        expect(startRum).toHaveBeenCalledTimes(1)
      }
    })
  })

  ;[false, true].forEach(compressed => {
    it('runs the plugin on the current URL before buffered calls, compressed=' + compressed, () => {
      const originalUrl = location.href
      const calls = []
      let ready
      const api = makeRumPublicApi(() => ({
        lifeCycle: {}, session: {}, viewContexts: {},
        startView(view) { calls.push(view.name) },
        addAction(action) { calls.push(action.name) }
      }), makeRecorderApiStub(), {
        startCompressionWorker(_config, _name, _fail, _factory, onReady) {
          ready = onReady
          return {}
        }
      })
      try {
        api.init(configuration({
          remoteConfiguration: true, compressIntakeRequests: compressed,
          plugins: [{ name: 'router', onRumStart() {
            calls.push(location.pathname + location.search)
            api.startView('plugin')
          } }]
        }))
        history.replaceState({}, '', '/intermediate')
        api.startView('queued')
        history.replaceState({}, '', '/landing?q=2')
        respond({ content: {} })
        api.addAction('live')
        expect(calls).toEqual(['/landing?q=2', 'plugin', 'queued', 'live'])
        if (compressed) {
          expect(onInitSuccess).not.toHaveBeenCalled()
          ready()
        }
        expect(onInitSuccess).toHaveBeenCalledOnceWith({ remoteConfiguration: 'applied' })
      } finally {
        history.replaceState({}, '', originalUrl)
      }
    })
  })

  it('reports a Worker failure once even when the error handler calls init again', () => {
    let fail, ready
    const worker = jasmine.createSpy('startCompressionWorker').and.callFake((_config, _name, reject, _factory, resolve) => {
      fail = reject
      ready = resolve
      return {}
    })
    const api = makeRumPublicApi(() => ({ lifeCycle: {}, session: {}, viewContexts: {} }),
      makeRecorderApiStub(), { startCompressionWorker: worker })
    onInitError.and.callFake(() => api.init(configuration()))
    api.init(configuration({ compressIntakeRequests: true }))
    fail('Worker script blocked')
    fail('late error')
    ready()
    expect(worker).toHaveBeenCalledTimes(1)
    expect(onInitError).toHaveBeenCalledOnceWith({ code: 'worker_initialization_failed', message: 'Worker script blocked' })
    expect(onInitSuccess).not.toHaveBeenCalled()
  })

  it('keeps manual collection stopped after an asynchronous Worker failure', () => {
    let rejectWorker
    const api = strategy({
      startCompressionWorker(_config, _name, reject) {
        rejectWorker = reject
        return {}
      }
    })
    onInitError.and.callFake(() => api.startView({ name: 'from-error' }))
    api.init(configuration({ compressIntakeRequests: true, trackViewsManually: true }))
    rejectWorker('Handshake failed')
    api.startView({ name: 'next-route' })
    expect(onInitError).toHaveBeenCalledOnceWith({
      code: 'worker_initialization_failed', message: 'Handshake failed'
    })
    expect(startRum).not.toHaveBeenCalled()
    expect(onInitSuccess).not.toHaveBeenCalled()
  })

  it('reports synchronous Worker construction failure once', () => {
    strategy({ startCompressionWorker: (config, source, fail) => { fail() } })
      .init(configuration({ compressIntakeRequests: true, sendContentTypeByJson: false }))
    expect(onInitError).toHaveBeenCalledOnceWith(jasmine.objectContaining({ code: 'worker_initialization_failed' }))
    expect(onInitSuccess).not.toHaveBeenCalled()
  })

  it('instruments fetch before a pending Worker so application-cached fetch remains observable', async () => {
    let ready
    window.fetch = jasmine.createSpy('fetch').and.returnValue(Promise.resolve(new Response('{}')))
    strategy({ startCompressionWorker: (config, source, fail, factory, onReady) => {
      ready = onReady
      return {}
    } }).init(configuration({ compressIntakeRequests: true, sendContentTypeByJson: false }))
    const cachedFetch = window.fetch
    expect(onInitSuccess).not.toHaveBeenCalled()
    ready()
    const subscriber = jasmine.createSpy('subscriber')
    const subscription = initFetchObservable().subscribe(subscriber)
    try {
      await cachedFetch('/cached-during-init')
      expect(subscriber).toHaveBeenCalledWith(jasmine.objectContaining({
        url: location.origin + '/cached-during-init'
      }))
    } finally {
      subscription.unsubscribe()
    }
  })

  it('exposes a clone of the merged configuration inside manual-view success callbacks', () => {
    let configurationAtSuccess
    const api = makeRumPublicApi(() => ({ lifeCycle: {}, session: {}, viewContexts: {} }), makeRecorderApiStub())
    onInitSuccess.and.callFake(() => { configurationAtSuccess = api.getInitConfiguration() })
    api.init(configuration({ remoteConfiguration: true, trackViewsManually: true }))
    respond({ content: { 'R.init-callback.service': 'remote-service' } })
    expect(configurationAtSuccess).toEqual(jasmine.objectContaining({ service: 'remote-service' }))
    configurationAtSuccess.service = 'changed-by-application'
    expect(api.getInitConfiguration().service).toBe('remote-service')
    api.startView('first-view')
    expect(api.getInitConfiguration().service).toBe('remote-service')
  })

  it('reports unexpected startup exceptions including asynchronous remote startup', () => {
    startRum.and.throwError('startup failed')
    strategy().init(configuration({ remoteConfiguration: true }))
    respond({ content: {} })
    expect(onInitError).toHaveBeenCalledOnceWith(jasmine.objectContaining({ code: 'initialization_failed' }))
    expect(onInitSuccess).not.toHaveBeenCalled()
  })

  it('isolates callback exceptions without converting success into failure', () => {
    const api = strategy()
    onInitSuccess.and.throwError('business callback')
    api.getRemoteConfiguration(() => { throw new Error('remote callback') })
    api.init(configuration({ remoteConfiguration: true }))
    respond({ content: {} })
    expect(startRum).toHaveBeenCalledTimes(1)
    expect(onInitSuccess).toHaveBeenCalledTimes(1)
    expect(onInitError).not.toHaveBeenCalled()
  })

  it('isolates failure callback exceptions and permits retry after validation failure', () => {
    onInitError.and.throwError('business callback')
    const api = strategy()
    expect(() => api.init(configuration({ applicationId: '' }))).not.toThrow()
    api.init(configuration())
    expect(onInitError).toHaveBeenCalledTimes(1)
    expect(onInitSuccess).toHaveBeenCalledTimes(1)
  })

  it('reports duplicate calls separately while preserving the original pending callbacks', () => {
    const api = strategy()
    const duplicateError = jasmine.createSpy('duplicateError')
    const duplicateSuccess = jasmine.createSpy('duplicateSuccess')
    api.init(configuration({ remoteConfiguration: true }))
    api.init(configuration({ onInitError: duplicateError, onInitSuccess: duplicateSuccess }))
    expect(duplicateError).toHaveBeenCalledOnceWith(jasmine.objectContaining({ code: 'already_initialized' }))
    respond({ content: {} })
    expect(onInitSuccess).toHaveBeenCalledTimes(1)
    expect(onInitError).not.toHaveBeenCalled()
    expect(duplicateSuccess).not.toHaveBeenCalled()
  })

  it('reports duplicate calls through the public API after the post-start strategy swap', () => {
    const api = makeRumPublicApi(() => ({ lifeCycle: {}, session: {}, viewContexts: {} }), makeRecorderApiStub())
    api.init(configuration())
    api.init(configuration())
    expect(onInitSuccess).toHaveBeenCalledTimes(1)
    expect(onInitError).toHaveBeenCalledOnceWith(jasmine.objectContaining({ code: 'already_initialized' }))
  })
})
