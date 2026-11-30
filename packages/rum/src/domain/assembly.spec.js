import {
  LifeCycle,
  LifeCycleEventType,
  RumEventType,
  getCookie,
  setCookie,
  deleteCookie,
  SYNTHETICS_TEST_ID_COOKIE_NAME,
  SYNTHETICS_RESULT_ID_COOKIE_NAME
} from '@cloudcare/browser-core'
import { startRumAssembly } from './assembly'

describe('assembly', () => {
  let originalSyntheticsFlag
  let originalTestId
  let originalResultId
  let originalCookies

  beforeEach(() => {
    originalSyntheticsFlag = window._DATAFLUX_SYNTHETICS_BROWSER
    delete window._DATAFLUX_SYNTHETICS_BROWSER
    originalTestId = window._GUANCE_SYNTHETICS_PUBLIC_ID
    originalResultId = window._GUANCE_SYNTHETICS_RESULT_ID
    delete window._GUANCE_SYNTHETICS_PUBLIC_ID
    delete window._GUANCE_SYNTHETICS_RESULT_ID
    originalCookies = [SYNTHETICS_TEST_ID_COOKIE_NAME, SYNTHETICS_RESULT_ID_COOKIE_NAME].map(name => {
      const value = getCookie(name)
      deleteCookie(name)
      return { name, value }
    })
  })

  afterEach(() => {
    window._GUANCE_SYNTHETICS_PUBLIC_ID = originalTestId
    window._GUANCE_SYNTHETICS_RESULT_ID = originalResultId
    originalCookies.forEach(({ name, value }) => {
      deleteCookie(name)
      if (value !== undefined) setCookie(name, value, 60000)
    })
    if (originalSyntheticsFlag === undefined) {
      delete window._DATAFLUX_SYNTHETICS_BROWSER
    } else {
      window._DATAFLUX_SYNTHETICS_BROWSER = originalSyntheticsFlag
    }
  })

  function startAssembly(
    lifeCycle,
    beforeSend,
    reportError,
    sessionManager,
    getDeviceInfoImp,
    options = {}
  ) {
    startRumAssembly(
      {
        sdkName: 'rum-sdk',
        sdkVersion: '1.2.3',
        applicationId: 'app-1',
        env: 'prod',
        service: 'browser-sdk',
        version: '9.9.9',
        sessionSampleRate: 100,
        sessionReplaySampleRate: 50,
        sessionOnErrorSampleRate: 40,
        sessionReplayOnErrorSampleRate: 30,
        eventRateLimiterThreshold: 100,
        visitorId: options.visitorId,
        beforeSend
      },
      lifeCycle,
      sessionManager || {
        findTrackedSession: () => ({
          id: 'session-1',
          isSessionForced: false,
          isErrorSession: false,
          sessionHasError: true,
          errorSessionReplayAllowed: false
        })
      },
      {
        getId: () => 'user-1'
      },
      {
        findView: () => options.viewContextState || ({
          id: 'view-1',
          name: 'Checkout',
          service: 'checkout-ui',
          version: '2.0.0',
          context: options.viewContext || { viewTag: 'detail' }
        })
      },
      {
        findUrl: () => ({
          url: 'https://example.com/products/42',
          referrer: 'https://example.com/',
          host: 'example.com',
          path: '/products/42',
          pathGroup: '/products/?',
          pathname: '/products/42',
          urlQuery: { from: 'spec' }
        })
      },
      {
        findActionId: () => 'action-1',
        findAllActionId: () => ['action-1', 'action-2']
      },
      {
        get: () => ({ viewport: 'desktop' })
      },
      () =>
        options.commonContext || {
          context: { globalTag: 'root' },
          user: { email: 'test@example.com' },
          hasReplay: true
        },
      reportError || jasmine.createSpy('reportError'),
      getDeviceInfoImp
    )
  }

  it('should identify the first eligible View after error-only sampling unlocks', () => {
    const lifeCycle = new LifeCycle()
    const firstView = jasmine.createSpy('firstView')
    const session = { id: 'error-session', isErrorSession: true, sessionHasError: false }
    const viewContextState = { id: 'view-1', name: 'Checkout' }
    startAssembly(lifeCycle, undefined, undefined,
      { findTrackedSession: () => session }, cb => cb({}), { viewContextState })
    lifeCycle.subscribe(LifeCycleEventType.RUM_VIEW_FIRST_COLLECTED, firstView)
    function collect(documentVersion) {
      lifeCycle.notify(LifeCycleEventType.RAW_RUM_EVENT_COLLECTED, {
        startTime: 10,
        rawRumEvent: { type: 'view', _gc: { document_version: documentVersion } }
      })
    }
    collect(1)
    expect(firstView).not.toHaveBeenCalled()
    session.sessionHasError = true
    collect(2)
    expect(firstView).toHaveBeenCalledTimes(1)
    expect(firstView.calls.first().args[0]._gc.document_version).toBe(2)
    collect(3)
    expect(firstView).toHaveBeenCalledTimes(1)
  })

  it('should identify each View once while allowing late updates to older Views', () => {
    const lifeCycle = new LifeCycle()
    const firstView = jasmine.createSpy('firstView')
    const oldView = { id: 'old-view' }
    const options = { viewContextState: oldView }
    const nativeWeakSet = window.WeakSet
    try {
      window.WeakSet = undefined
      startAssembly(lifeCycle, undefined, undefined, undefined, cb => cb({}), options)
    } finally {
      window.WeakSet = nativeWeakSet
    }
    lifeCycle.subscribe(LifeCycleEventType.RUM_VIEW_FIRST_COLLECTED, firstView)
    function collect() {
      lifeCycle.notify(LifeCycleEventType.RAW_RUM_EVENT_COLLECTED, {
        startTime: 10, rawRumEvent: { type: 'view' }
      })
    }
    collect()
    collect()
    options.viewContextState = { id: 'new-view' }
    collect()
    options.viewContextState = oldView
    collect()
    expect(firstView.calls.allArgs().map(args => args[0].view.id)).toEqual(['old-view', 'new-view'])
  })

  it('should notify first-View delivery only after normal collection and beforeSend', () => {
    const lifeCycle = new LifeCycle()
    const collected = []
    startAssembly(lifeCycle, event => { event.context = { redacted: true } },
      undefined, undefined, cb => cb({}), { viewContextState: { id: 'view-1' } })
    lifeCycle.subscribe(LifeCycleEventType.RUM_EVENT_COLLECTED, event => collected.push(['normal', event]))
    lifeCycle.subscribe(LifeCycleEventType.RUM_VIEW_FIRST_COLLECTED, event => collected.push(['first', event]))
    lifeCycle.notify(LifeCycleEventType.RAW_RUM_EVENT_COLLECTED, {
      startTime: 10, rawRumEvent: { type: 'view' }
    })
    expect(collected.map(entry => entry[0])).toEqual(['normal', 'first'])
    expect(collected[1][1]).toBe(collected[0][1])
    expect(collected[1][1].context).toEqual({ redacted: true })
  })

  it('should send a forced update after beforeSend without repeating first-View delivery', () => {
    const lifeCycle = new LifeCycle()
    const firstView = jasmine.createSpy('firstView')
    const forcedView = jasmine.createSpy('forcedView')
    startAssembly(lifeCycle, event => { event.context = { redacted: true } },
      undefined, undefined, cb => cb({}), { viewContextState: { id: 'view-1' } })
    lifeCycle.subscribe(LifeCycleEventType.RUM_VIEW_FIRST_COLLECTED, firstView)
    lifeCycle.subscribe(LifeCycleEventType.RUM_VIEW_FORCED_COLLECTED, forcedView)
    function collect(isForcedSessionUpdate) {
      lifeCycle.notify(LifeCycleEventType.RAW_RUM_EVENT_COLLECTED, {
        startTime: 10, isForcedSessionUpdate, rawRumEvent: { type: 'view' }
      })
    }
    collect(false)
    collect(true)
    collect(false)
    expect(firstView).toHaveBeenCalledTimes(1)
    expect(forcedView).toHaveBeenCalledTimes(1)
    expect(forcedView.calls.first().args[0].context).toEqual({ redacted: true })
    expect(forcedView.calls.first().args[0].isForcedSessionUpdate).toBeUndefined()
  })

  it('should deliver a newly collectable forced View only once', () => {
    const lifeCycle = new LifeCycle()
    const firstView = jasmine.createSpy('firstView')
    const forcedView = jasmine.createSpy('forcedView')
    startAssembly(lifeCycle, undefined, undefined, undefined, cb => cb({}),
      { viewContextState: { id: 'view-1' } })
    lifeCycle.subscribe(LifeCycleEventType.RUM_VIEW_FIRST_COLLECTED, firstView)
    lifeCycle.subscribe(LifeCycleEventType.RUM_VIEW_FORCED_COLLECTED, forcedView)
    lifeCycle.notify(LifeCycleEventType.RAW_RUM_EVENT_COLLECTED, {
      startTime: 10, isForcedSessionUpdate: true, rawRumEvent: { type: 'view' }
    })
    expect(firstView).toHaveBeenCalledTimes(1)
    expect(forcedView).not.toHaveBeenCalled()
  })

  it('should assemble raw resource events into rum events with common contexts', () => {
    const lifeCycle = new LifeCycle()
    const collected = jasmine.createSpy('collected')
    startAssembly(lifeCycle)
    lifeCycle.subscribe(LifeCycleEventType.RUM_EVENT_COLLECTED, collected)

    lifeCycle.notify(LifeCycleEventType.RAW_RUM_EVENT_COLLECTED, {
      startTime: 10,
      rawRumEvent: {
        type: RumEventType.RESOURCE,
        resource: {
          url: 'https://cdn.example.com/app.js'
        },
        context: {
          visitor_id: 'request-time-visitor-id'
        }
      },
      customerContext: {
        productId: 42,
        visitor_id: 'current-visitor-id'
      },
      domainContext: { requestId: 'req-1' }
    })

    const event = collected.calls.mostRecent().args[0]
    expect(event.type).toBe('resource')
    expect(event.service).toBe('checkout-ui')
    expect(event.version).toBe('2.0.0')
    expect(event.application.id).toBe('app-1')
    expect(event.session.id).toBe('session-1')
    expect(event.session.type).toBe('user')
    expect(event.view.id).toBe('view-1')
    expect(event.view.url).toBe('https://example.com/products/42')
    expect(event.action).toEqual({
      id: 'action-1',
      ids: ['action-1', 'action-2']
    })
    expect(event.display).toEqual({ viewport: 'desktop' })
    expect(event.context).toEqual({
      globalTag: 'root',
      viewTag: 'detail',
      productId: 42,
      visitor_id: 'request-time-visitor-id'
    })
    expect(event.user).toEqual(
      jasmine.objectContaining({
        email: 'test@example.com',
        is_signin: 'T',
        is_login: true
      })
    )
  })

  describe('synthetics correlation', () => {
    let lifeCycle
    let collected
    let beforeSend

    beforeEach(() => {
      lifeCycle = new LifeCycle()
      collected = jasmine.createSpy('collected')
      beforeSend = jasmine.createSpy('beforeSend')
      startAssembly(lifeCycle, beforeSend, undefined, undefined, callback => callback({}))
      lifeCycle.subscribe(LifeCycleEventType.RUM_EVENT_COLLECTED, collected)
    })

    function collect(type = RumEventType.VIEW) {
      lifeCycle.notify(LifeCycleEventType.RAW_RUM_EVENT_COLLECTED, {
        startTime: 10,
        rawRumEvent: { type }
      })
      return collected.calls.mostRecent().args[0]
    }

    ;[RumEventType.VIEW, RumEventType.ACTION, RumEventType.RESOURCE,
      RumEventType.ERROR, RumEventType.LONG_TASK].forEach(type => {
      it('should correlate ' + type + ' and expose the IDs to beforeSend', () => {
        window._GUANCE_SYNTHETICS_PUBLIC_ID = 'browser-test'
        window._GUANCE_SYNTHETICS_RESULT_ID = 'execution-1'
        const event = collect(type)
        expect(event.synthetics).toEqual({ test_id: 'browser-test', result_id: 'execution-1' })
        expect(event.session.type).toBe('synthetics')
        expect(beforeSend.calls.mostRecent().args[0].synthetics).toEqual(event.synthetics)
      })
    })

    it('should prefer string globals and fall back independently to cookies', () => {
      setCookie(SYNTHETICS_TEST_ID_COOKIE_NAME, 'cookie-test', 60000)
      setCookie(SYNTHETICS_RESULT_ID_COOKIE_NAME, 'cookie-result', 60000)
      expect(collect().synthetics).toEqual({ test_id: 'cookie-test', result_id: 'cookie-result' })
      window._GUANCE_SYNTHETICS_PUBLIC_ID = 'global-test'
      window._GUANCE_SYNTHETICS_RESULT_ID = 123
      expect(collect().synthetics).toEqual({ test_id: 'global-test', result_id: 'cookie-result' })
      window._GUANCE_SYNTHETICS_RESULT_ID = 'global-result'
      expect(collect().synthetics).toEqual({ test_id: 'global-test', result_id: 'global-result' })
    })

    it('should support late injection, replacement and removal without retaining stale IDs', () => {
      expect(collect().synthetics).toBeUndefined()
      window._GUANCE_SYNTHETICS_PUBLIC_ID = 'test-1'
      window._GUANCE_SYNTHETICS_RESULT_ID = 'result-1'
      expect(collect().session.type).toBe('synthetics')
      window._GUANCE_SYNTHETICS_RESULT_ID = 'result-2'
      expect(collect().synthetics.result_id).toBe('result-2')
      delete window._GUANCE_SYNTHETICS_PUBLIC_ID
      expect(collect().synthetics).toEqual({ result_id: 'result-2' })
      delete window._GUANCE_SYNTHETICS_RESULT_ID
      const event = collect()
      expect(event.synthetics).toBeUndefined()
      expect(event.session.type).toBe('user')
    })

    it('should include a task ID even when no result ID has been injected', () => {
      window._GUANCE_SYNTHETICS_PUBLIC_ID = 'test-1'
      const event = collect()
      expect(event.synthetics).toEqual({ test_id: 'test-1' })
      expect(event.session.type).toBe('synthetics')
    })

    it('should omit empty or invalid IDs and preserve legacy session classification', () => {
      window._GUANCE_SYNTHETICS_PUBLIC_ID = ''
      window._GUANCE_SYNTHETICS_RESULT_ID = {}
      expect(collect().synthetics).toBeUndefined()
      expect(collect().session.type).toBe('user')
      window._DATAFLUX_SYNTHETICS_BROWSER = true
      expect(collect().session.type).toBe('synthetics')
      expect(collect().synthetics).toBeUndefined()
    })

    it('should retain string-global precedence when a global is empty', () => {
      setCookie(SYNTHETICS_TEST_ID_COOKIE_NAME, 'cookie-test', 60000)
      setCookie(SYNTHETICS_RESULT_ID_COOKIE_NAME, 'cookie-result', 60000)
      window._GUANCE_SYNTHETICS_PUBLIC_ID = ''
      window._GUANCE_SYNTHETICS_RESULT_ID = ''
      expect(collect().synthetics).toBeUndefined()
      expect(collect().session.type).toBe('user')
    })

    it('should not bypass session sampling just because synthetics IDs exist', () => {
      const untrackedLifeCycle = new LifeCycle()
      window._GUANCE_SYNTHETICS_PUBLIC_ID = 'test-1'
      window._GUANCE_SYNTHETICS_RESULT_ID = 'result-1'
      startAssembly(untrackedLifeCycle, undefined, undefined,
        { findTrackedSession: () => undefined }, callback => callback({}))
      untrackedLifeCycle.subscribe(LifeCycleEventType.RUM_EVENT_COLLECTED, collected)
      untrackedLifeCycle.notify(LifeCycleEventType.RAW_RUM_EVENT_COLLECTED, {
        startTime: 10, rawRumEvent: { type: RumEventType.VIEW }
      })
      expect(collected).not.toHaveBeenCalled()
    })
  })

  describe('Visitor ID context', () => {
    const currentVisitorId = 'p11111111111111111111111111111111'
    const requestVisitorId = 'p22222222222222222222222222222222'

    function startVisitorAssembly(lifeCycle, beforeSend, enabled = true) {
      startAssembly(
        lifeCycle,
        beforeSend,
        undefined,
        undefined,
        (callback) => callback({}),
        {
          visitorId: { enabled },
          commonContext: {
            context: { visitor_id: currentVisitorId, globalTag: 'kept' },
            visitorId: enabled ? currentVisitorId : undefined,
            user: {}
          },
          viewContext: { visitor_id: 'view-value', viewTag: 'kept' }
        }
      )
    }

    ;[
      RumEventType.VIEW,
      RumEventType.ACTION,
      RumEventType.ERROR,
      RumEventType.RESOURCE,
      RumEventType.LONG_TASK
    ].forEach((type) => {
      it('should preserve the SDK Visitor ID over view and customer contexts for ' + type, () => {
        const lifeCycle = new LifeCycle()
        const collected = jasmine.createSpy('collected')
        startVisitorAssembly(lifeCycle)
        lifeCycle.subscribe(LifeCycleEventType.RUM_EVENT_COLLECTED, collected)

        lifeCycle.notify(LifeCycleEventType.RAW_RUM_EVENT_COLLECTED, {
          startTime: 10,
          rawRumEvent: { type },
          customerContext: { visitor_id: 'customer-value', customerTag: 'kept' }
        })

        expect(collected.calls.mostRecent().args[0].context).toEqual({
          visitor_id: currentVisitorId,
          globalTag: 'kept',
          viewTag: 'kept',
          customerTag: 'kept'
        })
      })
    })

    it('should preserve the request-time Visitor ID after the current ID rotates', () => {
      const lifeCycle = new LifeCycle()
      const collected = jasmine.createSpy('collected')
      startVisitorAssembly(lifeCycle)
      lifeCycle.subscribe(LifeCycleEventType.RUM_EVENT_COLLECTED, collected)

      lifeCycle.notify(LifeCycleEventType.RAW_RUM_EVENT_COLLECTED, {
        startTime: 10,
        rawRumEvent: {
          type: RumEventType.RESOURCE,
          context: { visitor_id: requestVisitorId }
        },
        customerContext: { visitor_id: 'customer-value' }
      })

      expect(collected.calls.mostRecent().args[0].context.visitor_id).toBe(
        requestVisitorId
      )
    })

    it('should retain normal customer context precedence when Visitor ID is disabled', () => {
      const lifeCycle = new LifeCycle()
      const collected = jasmine.createSpy('collected')
      startVisitorAssembly(lifeCycle, undefined, false)
      lifeCycle.subscribe(LifeCycleEventType.RUM_EVENT_COLLECTED, collected)

      lifeCycle.notify(LifeCycleEventType.RAW_RUM_EVENT_COLLECTED, {
        startTime: 10,
        rawRumEvent: { type: RumEventType.ERROR },
        customerContext: { visitor_id: 'customer-value' }
      })

      expect(collected.calls.mostRecent().args[0].context.visitor_id).toBe(
        'customer-value'
      )
    })

    ;[undefined, 'pre-init-customer-value'].forEach((untrustedVisitorId) => {
      it('should enrich pre-init snapshots without trusting their visitor_id=' + untrustedVisitorId, () => {
        const lifeCycle = new LifeCycle()
        const collected = jasmine.createSpy('collected')
        startVisitorAssembly(lifeCycle)
        lifeCycle.subscribe(LifeCycleEventType.RUM_EVENT_COLLECTED, collected)
        const savedCommonContext = {
          context: { visitor_id: untrustedVisitorId, savedTag: 'kept' },
          user: { id: 'original-user' }
        }

        lifeCycle.notify(LifeCycleEventType.RAW_RUM_EVENT_COLLECTED, {
          startTime: 10,
          rawRumEvent: { type: RumEventType.ERROR },
          savedCommonContext,
          customerContext: { visitor_id: 'event-value' }
        })

        const event = collected.calls.mostRecent().args[0]
        expect(event.context).toEqual({
          visitor_id: currentVisitorId,
          savedTag: 'kept',
          viewTag: 'kept'
        })
        expect(event.user.id).toBe('original-user')
        expect(savedCommonContext.context.visitor_id).toBe(untrustedVisitorId)
      })
    })

    it('should keep a managed snapshot ID after reset instead of the current ID', () => {
      const lifeCycle = new LifeCycle()
      const collected = jasmine.createSpy('collected')
      startVisitorAssembly(lifeCycle)
      lifeCycle.subscribe(LifeCycleEventType.RUM_EVENT_COLLECTED, collected)

      lifeCycle.notify(LifeCycleEventType.RAW_RUM_EVENT_COLLECTED, {
        startTime: 10,
        rawRumEvent: { type: RumEventType.ERROR },
        savedCommonContext: {
          context: { visitor_id: 'customer-value' },
          visitorId: requestVisitorId,
          user: {}
        }
      })

      expect(collected.calls.mostRecent().args[0].context.visitor_id).toBe(requestVisitorId)
    })

    ;['replace', 'remove'].forEach((operation) => {
      it('should allow beforeSend to ' + operation + ' the managed Visitor ID', () => {
        const lifeCycle = new LifeCycle()
        const collected = jasmine.createSpy('collected')
        startVisitorAssembly(lifeCycle, (event) => {
          expect(event.context.visitor_id).toBe(currentVisitorId)
          if (operation === 'replace') {
            event.context.visitor_id = 'redacted'
          } else {
            delete event.context.visitor_id
          }
        })
        lifeCycle.subscribe(LifeCycleEventType.RUM_EVENT_COLLECTED, collected)

        lifeCycle.notify(LifeCycleEventType.RAW_RUM_EVENT_COLLECTED, {
          startTime: 10,
          rawRumEvent: { type: RumEventType.ERROR }
        })

        expect(collected.calls.mostRecent().args[0].context.visitor_id).toBe(
          operation === 'replace' ? 'redacted' : undefined
        )
      })
    })
  })

  it('should allow beforeSend to modify allowed fields and drop non-view events', () => {
    const lifeCycle = new LifeCycle()
    const collected = jasmine.createSpy('collected')
    startAssembly(
      lifeCycle,
      (event, domainContext) => {
        expect(domainContext).toEqual({ requestId: 'req-2' })
        event.resource.url = 'https://masked.example.com'
        event.context = { overwritten: true }
        return false
      }
    )
    lifeCycle.subscribe(LifeCycleEventType.RUM_EVENT_COLLECTED, collected)

    lifeCycle.notify(LifeCycleEventType.RAW_RUM_EVENT_COLLECTED, {
      startTime: 11,
      rawRumEvent: {
        type: RumEventType.RESOURCE,
        resource: {
          url: 'https://cdn.example.com/private.js'
        }
      },
      domainContext: { requestId: 'req-2' }
    })

    expect(collected).not.toHaveBeenCalled()
  })

  it('should not assemble or report events without a tracked session', () => {
    const lifeCycle = new LifeCycle()
    const collected = jasmine.createSpy('collected')
    startAssembly(lifeCycle, undefined, undefined, {
      findTrackedSession: () => undefined
    })
    lifeCycle.subscribe(LifeCycleEventType.RUM_EVENT_COLLECTED, collected)

    lifeCycle.notify(LifeCycleEventType.RAW_RUM_EVENT_COLLECTED, {
      startTime: 12,
      rawRumEvent: {
        type: RumEventType.RESOURCE,
        resource: {
          url: 'https://api.example.com/orders'
        }
      }
    })

    expect(collected).not.toHaveBeenCalled()
  })

  it('should buffer raw events until high entropy device information is ready', () => {
    const lifeCycle = new LifeCycle()
    const collected = jasmine.createSpy('collected')
    let resolveDeviceInfo
    startAssembly(lifeCycle, undefined, undefined, undefined, (callback) => {
      resolveDeviceInfo = callback
    })
    lifeCycle.subscribe(LifeCycleEventType.RUM_EVENT_COLLECTED, collected)

    lifeCycle.notify(LifeCycleEventType.RAW_RUM_EVENT_COLLECTED, {
      startTime: 13,
      rawRumEvent: {
        type: RumEventType.RESOURCE,
        resource: { url: 'https://cdn.example.com/deferred.js' }
      }
    })

    expect(collected).not.toHaveBeenCalled()
    resolveDeviceInfo({
      os: 'Windows',
      osVersion: '11',
      osVersionMajor: '11'
    })

    expect(collected.calls.mostRecent().args[0].device).toEqual({
      os: 'Windows',
      os_version: '11',
      os_version_major: '11'
    })
  })
})
