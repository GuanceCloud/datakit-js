import {
  clocksOrigin,
  createContextManager,
  createIdentityEncoder,
  createPageExitObservable,
  LifeCycle,
  LifeCycleEventType,
  PageExitReason,
  Observable
} from '@cloudcare/browser-core'
import { startRumAssembly } from '../domain/assembly'
import { startViewContexts } from '../domain/contexts/viewContexts'
import { startViewCollection } from '../domain/rumEventsCollection/view/viewCollection'
import { startRumBatch } from './startRumBatch'
import { startRumEventBridge } from './startRumEventBridge'

describe('bridged View lifecycle delivery', () => {
  let original
  let cleanup
  let origin

  class PerformanceObserverStub {
    observe() {}
    disconnect() {}
  }
  PerformanceObserverStub.supportedEntryTypes = ['navigation']

  beforeEach(() => {
    original = {
      buildEnvVersion: globalThis.__BUILD_ENV__SDK_VERSION__,
      bridge: window.FTWebViewJavascriptBridge,
      observer: window.PerformanceObserver,
      entries: performance.getEntriesByType,
      fetch: window.fetch,
      focus: document.hasFocus,
      visibility: Object.getOwnPropertyDescriptor(document, 'visibilityState'),
      ready: Object.getOwnPropertyDescriptor(document, 'readyState'),
      prerendering: Object.getOwnPropertyDescriptor(document, 'prerendering')
    }
    globalThis.__BUILD_ENV__SDK_VERSION__ = 'test-version'
    origin = clocksOrigin().timeStamp
    jasmine.clock().install()
    jasmine.clock().mockDate(new Date(origin + 10))
    window.FTWebViewJavascriptBridge = undefined
    window.PerformanceObserver = PerformanceObserverStub
    window.fetch = jasmine.createSpy('fetch').and.returnValue(Promise.resolve({ status: 200, type: 'basic' }))
    spyOn(navigator, 'sendBeacon').and.returnValue(true)
    document.hasFocus = () => false
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' })
    Object.defineProperty(document, 'readyState', { configurable: true, value: 'loading' })
    Object.defineProperty(document, 'prerendering', { configurable: true, value: false })
    performance.getEntriesByType = type => type === 'navigation' ? [{
      fetchStart: 1, responseStart: 20, responseEnd: 40, domInteractive: 100,
      domContentLoadedEventStart: 200, domContentLoadedEventEnd: 250,
      domComplete: 450, loadEventStart: 490, loadEventEnd: 500
    }] : []
    cleanup = []
  })

  afterEach(() => {
    cleanup.reverse().forEach(stop => stop())
    jasmine.clock().uninstall()
    globalThis.__BUILD_ENV__SDK_VERSION__ = original.buildEnvVersion
    window.FTWebViewJavascriptBridge = original.bridge
    window.PerformanceObserver = original.observer
    performance.getEntriesByType = original.entries
    window.fetch = original.fetch
    document.hasFocus = original.focus
    for (const [property, key] of [['visibilityState', 'visibility'], ['readyState', 'ready'], ['prerendering', 'prerendering']]) {
      if (original[key]) Object.defineProperty(document, property, original[key])
      else delete document[property]
    }
  })

  function setup(bridge, replay = false, allowed = true, context = createContextManager()) {
    const lifeCycle = new LifeCycle()
    const pageExit = createPageExitObservable()
    const events = []
    const rows = []
    const configuration = {
      applicationId: 'test-app', service: 'bridge-view-lifecycle',
      sdkName: 'rum-sdk', sdkVersion: 'test', eventRateLimiterThreshold: 100,
      sessionSampleRate: 100, sessionReplaySampleRate: replay ? 100 : 0,
      sessionOnErrorSampleRate: 0, sessionReplayOnErrorSampleRate: 0,
      rumEndpoint: 'https://example.com/v1/write/rum',
      batchBytesLimit: 16384, batchMessagesLimit: 50, flushTimeout: 30000,
      messageBytesLimit: 262144, sendContentTypeByJson: true,
      excludedActivityUrls: [], defaultPrivacyLevel: 'mask',
      beforeSend(event) { if (event.context) delete event.context.redact_me }
    }
    if (bridge) {
      window.FTWebViewJavascriptBridge = {
        getAllowedWebViewHosts: () => JSON.stringify(allowed ? [location.hostname] : ['not-this-host.invalid']),
        sendEvent: text => rows.push(JSON.parse(text).data)
      }
    }
    if (bridge && allowed) {
      startRumEventBridge(lifeCycle)
      const subscription = pageExit.subscribe(event => lifeCycle.notify(LifeCycleEventType.PAGE_EXITED, event))
      cleanup.push(() => subscription.unsubscribe())
    } else {
      const batch = startRumBatch(configuration, lifeCycle, new Observable(), () => {},
        pageExit, new Observable(), createIdentityEncoder)
      cleanup.push(() => batch.stop())
    }
    const contexts = startViewContexts(lifeCycle)
    cleanup.push(() => contexts.stop())
    startRumAssembly(configuration, lifeCycle,
      { findTrackedSession: () => ({ id: 'test-session' }) },
      { getId: () => 'test-user' }, contexts,
      { findUrl: () => ({ url: 'https://example.com/product', path: '/product' }) },
      { findActionId() {}, findAllActionId: () => [] }, { get: () => ({}) },
      () => ({ context: context.getContext(), hasReplay: replay }), () => {}, cb => cb({}))
    lifeCycle.subscribe(LifeCycleEventType.RUM_EVENT_COLLECTED, event => events.push(event))
    const views = startViewCollection(lifeCycle, configuration,
      { href: 'https://example.com/product', pathname: '/product', hash: '' },
      new Observable(), new Observable(), { findAll: () => [] },
      { isRecording: () => replay, getReplayStats() {}, recordingStateObservable: new Observable() })
    cleanup.push(() => views.stop())
    const initialId = events[0].view.id
    const viewEvents = () => events.filter(event => event.type === 'view')
    const resource = (startTime = 20) => lifeCycle.notify(LifeCycleEventType.RAW_RUM_EVENT_COLLECTED, {
      startTime, rawRumEvent: { type: 'resource', date: origin + startTime,
        resource: { id: 'resource-' + startTime, type: 'fetch', url: 'https://example.com/data', duration: 100000000 } }
    })
    return { lifeCycle, context, views, events, rows, initialId, viewEvents, resource }
  }

  function visibility(value, time = Date.now() - origin) {
    Object.defineProperty(document, 'visibilityState', { configurable: true, value })
    const event = new Event('visibilitychange', { bubbles: true })
    Object.defineProperty(event, 'timeStamp', { value: time })
    document.dispatchEvent(event)
  }

  function completeLoad() {
    Object.defineProperty(document, 'readyState', { configurable: true, value: 'complete' })
    window.dispatchEvent(new Event('load'))
    jasmine.clock().tick(1)
  }

  ;[false, true].forEach(bridge => {
    ;['unfocused', 'blur', 'hidden'].forEach(mode => {
      it(`keeps late load and Resource data on the initial View (Bridge=${bridge}, ${mode})`, () => {
        const fixture = setup(bridge)
        expect(fixture.viewEvents().length).toBe(1)
        jasmine.clock().tick(20)
        if (mode === 'blur') window.dispatchEvent(new Event('blur'))
        if (mode === 'hidden') visibility('hidden')
        expect(fixture.viewEvents().length).toBe(bridge && mode === 'hidden' ? 2 : 1)
        jasmine.clock().tick(470)
        completeLoad()
        fixture.resource()
        fixture.resource(25)
        jasmine.clock().tick(3000)
        const initial = fixture.viewEvents().slice(-1)[0]
        expect(initial.view.id).toBe(fixture.initialId)
        expect(initial.view.loading_type).toBe('initial_load')
        expect(initial.view.is_active).toBeTrue()
        expect(initial.view.load_event).toBe(500000000)
        expect(initial.view.loading_time).toBe(mode === 'hidden' ? undefined : 500000000)
        expect(initial.view.resource.count).toBe(2)
        expect(fixture.events.filter(event => event.type === 'resource').every(event =>
          event.view.id === fixture.initialId)).toBeTrue()
        const count = fixture.viewEvents().length
        visibility('visible')
        window.dispatchEvent(new Event('focus'))
        window.dispatchEvent(new Event('resume'))
        jasmine.clock().tick(0)
        expect(fixture.viewEvents().length).toBe(count + (bridge && mode === 'hidden' ? 1 : 0))
        expect(new Set(fixture.viewEvents().map(event => event.view.id)).size).toBe(1)
        if (bridge) {
          const row = fixture.rows.filter(row => row.measurement === 'view').slice(-1)[0]
          expect(row.tags.view_id).toBe(fixture.initialId)
          expect(row.fields.view_resource_count).toBe(2)
          expect(row.fields.load_event).toBe(500000000)
          expect(window.fetch).not.toHaveBeenCalled()
          expect(navigator.sendBeacon).not.toHaveBeenCalled()
        }
      })
    })
  })

  ;[false, true].forEach(replay => {
    it(`flushes context once on hide/restore and preserves BFCache/terminal semantics (Replay=${replay})`, () => {
      const fixture = setup(true, replay)
      fixture.context.setContext({ marker: 'hidden', redact_me: 'private' })
      fixture.views.setViewContextProperty('phase', 'hidden')
      const before = fixture.viewEvents().length
      visibility('hidden')
      expect(fixture.viewEvents().length).toBe(before + 1)
      expect(fixture.rows.slice(-1)[0].fields.marker).toBe('hidden')
      expect(fixture.rows.slice(-1)[0].fields.phase).toBe('hidden')
      expect(fixture.rows.slice(-1)[0].fields.redact_me).toBeUndefined()
      window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: true }))
      expect(fixture.viewEvents().length).toBe(before + 1)
      fixture.context.setContextProperty('marker', 'restored')
      Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' })
      window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }))
      window.dispatchEvent(new Event('resume'))
      window.dispatchEvent(new Event('visibilitychange'))
      jasmine.clock().tick(0)
      expect(fixture.viewEvents().length).toBe(before + 2)
      expect(fixture.rows.slice(-1)[0].fields.marker).toBe('restored')
      window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: false }))
      window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: false }))
      expect(fixture.viewEvents().length).toBe(before + 3)
      expect(new Set(fixture.viewEvents().map(event => event.view.id)).size).toBe(1)
      jasmine.clock().tick(3000)
      expect(fixture.viewEvents().length).toBe(before + 3)
    })
  })

  it('retains an initially hidden View and publishes late metrics on restore', () => {
    visibility('hidden', 0)
    const fixture = setup(true)
    jasmine.clock().tick(490)
    completeLoad()
    fixture.resource()
    visibility('visible')
    jasmine.clock().tick(0)
    const latest = fixture.viewEvents().slice(-1)[0]
    expect(latest.view.id).toBe(fixture.initialId)
    expect(latest.view.load_event).toBe(500000000)
    expect(latest.view.loading_time).toBeUndefined()
    expect(latest.view.resource.count).toBe(1)
    expect(latest.view.is_active).toBeTrue()
  })

  it('preserves the old View late-resource grace period after an actual route change', () => {
    const fixture = setup(true)
    jasmine.clock().tick(490)
    completeLoad()
    visibility('hidden')
    jasmine.clock().tick(199)
    fixture.views.startView({ name: 'Next' }, { relative: 700, timeStamp: origin + 700 })
    const nextId = fixture.viewEvents().slice(-1)[0].view.id
    fixture.resource(20)
    fixture.resource(750)
    jasmine.clock().tick(3000)
    const old = fixture.viewEvents().filter(event => event.view.id === fixture.initialId).slice(-1)[0]
    expect(old.view.is_active).toBeFalse()
    expect(old.view.resource.count).toBe(1)
    const count = fixture.viewEvents().length
    visibility('visible')
    jasmine.clock().tick(0)
    expect(fixture.viewEvents().length).toBe(count + 1)
    const latest = fixture.viewEvents().slice(-1)[0]
    expect(latest.view.id).toBe(nextId)
    expect(latest.view.is_active).toBeTrue()
    expect(latest.view.resource.count).toBe(1)
  })

  it('does not update an expired View on restore', () => {
    const fixture = setup(true)
    visibility('hidden')
    fixture.lifeCycle.notify(LifeCycleEventType.SESSION_EXPIRED)
    const count = fixture.viewEvents().length
    visibility('visible')
    window.dispatchEvent(new Event('resume'))
    jasmine.clock().tick(0)
    expect(fixture.viewEvents().length).toBe(count)
  })

  it('keeps lifetime duration, including long background periods, without splitting the View', () => {
    const fixture = setup(true)
    visibility('hidden')
    const duration = 10 * 60 * 60 * 1000
    jasmine.clock().mockDate(new Date(origin + duration))
    visibility('visible', duration)
    jasmine.clock().tick(0)
    const latest = fixture.viewEvents().slice(-1)[0]
    expect(latest.view.id).toBe(fixture.initialId)
    expect(latest.view.time_spent).toBe(duration * 1000000)
  })

  it('keeps an unapproved Bridge host on the ordinary Web lifecycle path', () => {
    const fixture = setup(true, false, false)
    const count = fixture.viewEvents().length
    visibility('hidden')
    visibility('visible')
    window.dispatchEvent(new Event('resume'))
    jasmine.clock().tick(0)
    expect(fixture.viewEvents().length).toBe(count)
    expect(fixture.rows.length).toBe(0)
    expect(window.fetch).toHaveBeenCalled()
  })

  ;[false, true].forEach(bridge => {
    it(`includes navigation completed after the first post-load read (Bridge=${bridge})`, () => {
      const validEntries = performance.getEntriesByType
      performance.getEntriesByType = type => type === 'navigation'
        ? [{ ...validEntries(type)[0], loadEventEnd: 0 }] : validEntries(type)
      const fixture = setup(bridge)
      completeLoad()
      expect(fixture.viewEvents().slice(-1)[0].view.load_event).toBeUndefined()
      performance.getEntriesByType = validEntries
      fixture.resource()
      jasmine.clock().tick(3100)
      const latest = fixture.viewEvents().slice(-1)[0]
      expect(latest.view.id).toBe(fixture.initialId)
      expect(latest.view.load_event).toBe(500000000)
      expect(latest.view.loading_time).toBe(500000000)
      expect(latest.view.resource.count).toBe(1)
    })
  })

  ;[false, true].forEach(replay => {
    ;['hidden', 'visible', 'both'].forEach(blockedState => {
      it(`refreshes the same bridged View when document propagation is stopped (${blockedState}, Replay=${replay})`, () => {
        const fixture = setup(true, replay)
        const listener = event => {
          if (blockedState === 'both' || document.visibilityState === blockedState) {
            event.stopImmediatePropagation()
          }
        }
        document.addEventListener('visibilitychange', listener)
        cleanup.push(() => document.removeEventListener('visibilitychange', listener))
        const before = fixture.viewEvents().length
        visibility('hidden')
        expect(fixture.viewEvents().length).toBe(before + 1)
        fixture.context.setContextProperty('marker', 'restored')
        visibility('visible')
        window.dispatchEvent(new Event('resume'))
        window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }))
        jasmine.clock().tick(0)
        expect(fixture.viewEvents().length).toBe(before + 2)
        expect(fixture.rows.slice(-1)[0].fields.marker).toBe('restored')
        expect(new Set(fixture.viewEvents().map(event => event.view.id)).size).toBe(1)
      })
    })
  })

  it('observes document-targeted non-bubbling resume without duplicating visible updates', () => {
    const fixture = setup(true)
    visibility('hidden')
    const before = fixture.viewEvents().length
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' })
    document.dispatchEvent(new Event('resume'))
    visibility('visible')
    jasmine.clock().tick(0)
    expect(fixture.viewEvents().length).toBe(before + 1)
    expect(fixture.viewEvents().slice(-1)[0].view.id).toBe(fixture.initialId)
  })

  it('cancels pending navigation retries when View tracking stops', () => {
    const read = jasmine.createSpy('navigation').and.returnValue([{ loadEventEnd: 0 }])
    performance.getEntriesByType = read
    const fixture = setup(true)
    completeLoad()
    fixture.views.stop()
    const reads = read.calls.count()
    const updates = fixture.viewEvents().length
    read.and.returnValue([{ loadEventEnd: 500 }])
    jasmine.clock().tick(1000)
    expect(read.calls.count()).toBe(reads)
    expect(fixture.viewEvents().length).toBe(updates)
  })


  function settledFixture(bridge, replay = false, allowed = true) {
    const { makeRumPublicApi } = require('../boot/rumPublicApi')
    const api = makeRumPublicApi(() => {}, {})
    const fixture = setup(bridge, replay, allowed, { getContext: () => api.getGlobalContext() })
    jasmine.clock().tick(490)
    completeLoad()
    jasmine.clock().tick(4000)
    return { ...fixture, api }
  }

  function listen(target, type, listener) {
    target.addEventListener(type, listener)
    cleanup.push(() => target.removeEventListener(type, listener))
  }

  ;[false, true].forEach(replay => {
    ;['visibilitychange', 'resume', 'pageshow'].forEach(type => {
      ;[false, true].forEach(blockPropagation => {
        it(`captures setGlobal from the ${type} callback once (Replay=${replay}, block=${blockPropagation})`, () => {
          const fixture = settledFixture(true, replay)
          fixture.api.setGlobalContext({ marker: 'before', retained: true })
          visibility('hidden')
          const before = fixture.viewEvents().length
          const target = type === 'pageshow' ? window : document
          listen(target, type, event => {
            if (document.visibilityState !== 'visible') return
            fixture.api.setGlobalContext({ marker: type, retained: true })
            fixture.api.setGlobalContextProperty('callback_property', 'latest')
            fixture.api.setGlobalContextProperty('redact_me', 'private')
            if (blockPropagation) event.stopImmediatePropagation()
          })
          Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' })
          target.dispatchEvent(type === 'pageshow'
            ? new PageTransitionEvent(type, { persisted: true })
            : new Event(type, { bubbles: type === 'visibilitychange' }))
          // Repeated lifecycle signals must not publish before the application callback.
          visibility('visible')
          document.dispatchEvent(new Event('resume'))
          window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }))
          expect(fixture.viewEvents().length).toBe(before)
          jasmine.clock().tick(0)
          expect(fixture.viewEvents().length).toBe(before + 1)
          const row = fixture.rows.slice(-1)[0]
          expect(row.tags.view_id).toBe(fixture.initialId)
          expect(row.fields.marker).toBe(type)
          expect(row.fields.callback_property).toBe('latest')
          expect(row.fields.redact_me).toBeUndefined()
          jasmine.clock().tick(4000)
          expect(fixture.viewEvents().length).toBe(before + 1)
        })
      })
    })

    ;['hidden', 'unload', 'terminal', 'route', 'expired', 'stop'].forEach(boundary => {
      it(`cancels pending restore when its callback triggers ${boundary} (Replay=${replay})`, () => {
        const fixture = settledFixture(true, replay)
        visibility('hidden')
        listen(document, 'visibilitychange', () => {
          if (document.visibilityState !== 'visible') return
          fixture.api.setGlobalContextProperty('marker', boundary)
          if (boundary === 'hidden') visibility('hidden')
          if (boundary === 'unload') fixture.lifeCycle.notify(LifeCycleEventType.PAGE_EXITED, { reason: PageExitReason.UNLOADING })
          if (boundary === 'terminal') window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: false }))
          if (boundary === 'route') fixture.views.startView({ name: 'next' })
          if (boundary === 'expired') fixture.lifeCycle.notify(LifeCycleEventType.SESSION_EXPIRED)
          if (boundary === 'stop') fixture.views.stop()
        })
        visibility('visible')
        const afterCallback = fixture.viewEvents().length
        jasmine.clock().tick(0)
        expect(fixture.viewEvents().length).toBe(afterCallback)
        if (boundary !== 'route') {
          jasmine.clock().tick(4000)
          expect(fixture.viewEvents().length).toBe(afterCallback)
        } else {
          const ended = fixture.viewEvents().filter(event => event.view.id === fixture.initialId).slice(-1)[0]
          expect(ended.view.is_active).toBeFalse()
          expect(fixture.viewEvents().slice(-1)[0].view.id).not.toBe(fixture.initialId)
        }
        if (boundary !== 'unload' || !replay) expect(fixture.rows.slice(-1)[0].fields.marker).toBe(boundary)
      })
    })

    ;[false, true].forEach(denied => {
      it(`keeps ordinary Web free of restore updates (Replay=${replay}, denied Bridge=${denied})`, () => {
        const fixture = settledFixture(denied, replay, !denied)
        listen(document, 'visibilitychange', () => {
          if (document.visibilityState === 'visible') fixture.api.setGlobalContextProperty('marker', 'web-visible')
        })
        visibility('hidden')
        const hiddenCount = fixture.viewEvents().length
        visibility('visible')
        jasmine.clock().tick(4000)
        expect(fixture.viewEvents().length).toBe(hiddenCount)
        expect(fixture.rows.length).toBe(0)
        window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: false }))
        expect(fixture.viewEvents().slice(-1)[0].context.marker).toBe('web-visible')
      })
    })
  })

  it('refreshes only the latest restore after hide/restore repeats before the queued task', () => {
    const fixture = settledFixture(true)
    visibility('hidden')
    visibility('visible')
    visibility('hidden')
    const count = fixture.viewEvents().length
    fixture.api.setGlobalContextProperty('marker', 'second-restore')
    visibility('visible')
    jasmine.clock().tick(0)
    expect(fixture.viewEvents().length).toBe(count + 1)
    expect(fixture.rows.slice(-1)[0].fields.marker).toBe('second-restore')
  })
})
