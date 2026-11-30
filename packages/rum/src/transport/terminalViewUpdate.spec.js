import {
  createContextManager,
  createIdentityEncoder,
  createPageExitObservable,
  LifeCycle,
  LifeCycleEventType,
  Observable
} from '@cloudcare/browser-core'
import { startRumAssembly } from '../domain/assembly'
import { startViewContexts } from '../domain/contexts/viewContexts'
import { createDeflateEncoder } from '../domain/deflate/deflateEncoder'
import { EncoderStreamId } from '../domain/encoderStreamId'
import { startViewCollection } from '../domain/rumEventsCollection/view/viewCollection'
import { startRumBatch } from './startRumBatch'
import { startRumEventBridge } from './startRumEventBridge'

describe('terminal View update delivery', () => {
  let original
  let cleanup

  beforeEach(() => {
    original = {
      fetch: window.fetch,
      observer: window.PerformanceObserver,
      bridge: window.FTWebViewJavascriptBridge,
      beforeUnload: window.onbeforeunload,
      visibility: Object.getOwnPropertyDescriptor(document, 'visibilityState'),
      focus: document.hasFocus
    }
    window.onbeforeunload = null
    window.fetch = jasmine.createSpy('fetch').and.returnValue(Promise.resolve({ status: 200, type: 'basic' }))
    window.PerformanceObserver = undefined
    window.FTWebViewJavascriptBridge = undefined
    document.hasFocus = () => true
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' })
    spyOn(navigator, 'sendBeacon').and.returnValue(true)
    jasmine.clock().install()
    jasmine.clock().mockDate(new Date())
    cleanup = []
  })

  afterEach(() => {
    cleanup.reverse().forEach(stop => stop())
    jasmine.clock().uninstall()
    window.fetch = original.fetch
    window.PerformanceObserver = original.observer
    window.FTWebViewJavascriptBridge = original.bridge
    window.onbeforeunload = original.beforeUnload
    document.hasFocus = original.focus
    if (original.visibility) Object.defineProperty(document, 'visibilityState', original.visibility)
    else delete document.visibilityState
  })

  function setup({ json = true, compressed = false, replay = false, bridge = false } = {}) {
    const lifeCycle = new LifeCycle()
    const pageExit = createPageExitObservable()
    const globalContext = createContextManager()
    const events = []
    const bridgeRows = []
    const recorder = { isRecording: () => replay, getReplayStats: () => undefined }
    const configuration = {
      applicationId: 'test-app', service: 'terminal-view-test',
      sdkName: 'rum-sdk', sdkVersion: 'test', eventRateLimiterThreshold: 100,
      sessionSampleRate: 100, sessionReplaySampleRate: replay ? 100 : 0,
      sessionOnErrorSampleRate: 0, sessionReplayOnErrorSampleRate: 0,
      rumEndpoint: 'https://example.com/v1/write/rum',
      batchBytesLimit: 16384, batchMessagesLimit: 50, flushTimeout: 30000,
      messageBytesLimit: 262144, sendContentTypeByJson: json,
      trackViewsManually: true, excludedActivityUrls: [], defaultPrivacyLevel: 'mask',
      beforeSend(event) {
        if (event.context) delete event.context.redact_me
      }
    }
    if (bridge) {
      window.FTWebViewJavascriptBridge = {
        sendEvent: text => bridgeRows.push(JSON.parse(text).data)
      }
      startRumEventBridge(lifeCycle)
      const sub = pageExit.subscribe(event => lifeCycle.notify(LifeCycleEventType.PAGE_EXITED, event))
      cleanup.push(() => sub.unsubscribe())
    } else {
      const worker = { postMessage() {}, addEventListener() {}, removeEventListener() {} }
      const batch = startRumBatch(configuration, lifeCycle, new Observable(), () => {}, pageExit,
        new Observable(), streamId => {
          const encoder = compressed && streamId === EncoderStreamId.RUM
            ? createDeflateEncoder(worker, streamId) : createIdentityEncoder()
          if (encoder.stop) cleanup.push(() => encoder.stop())
          return encoder
        })
      cleanup.push(() => batch.stop())
    }
    const contexts = startViewContexts(lifeCycle)
    cleanup.push(() => contexts.stop())
    startRumAssembly(configuration, lifeCycle,
      { findTrackedSession: () => ({ id: 'session-1' }) },
      { getId: () => 'test-user' }, contexts,
      { findUrl: () => ({ url: 'https://example.com/cart', path: '/cart' }) },
      { findActionId() {}, findAllActionId: () => [] }, { get: () => ({}) },
      () => ({ context: globalContext.getContext(), hasReplay: replay }), () => {}, cb => cb({}))
    lifeCycle.subscribe(LifeCycleEventType.RUM_EVENT_COLLECTED, event => events.push(event))
    const views = startViewCollection(lifeCycle, configuration,
      { href: 'https://example.com/cart', pathname: '/cart', hash: '' },
      new Observable(), new Observable(), { findAll: () => [] }, recorder)
    cleanup.push(() => views.stop())
    views.startView({ name: 'Cart' }, { relative: 1, timeStamp: Date.now() })
    const targetId = events[events.length - 1].view.id
    const targetEvents = () => events.filter(event => event.type === 'view' && event.view.id === targetId)
    return { views, events, targetId, targetEvents, globalContext, bridgeRows, lifeCycle }
  }

  function terminal() {
    window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: false }))
  }

  ;[{ json: true }, { json: false }, { json: false, compressed: true }].forEach(mode => {
    ;[false, true].forEach(replay => {
      it(`sends current duration and late context before returning (JSON=${mode.json}, compressed=${!!mode.compressed}, Replay=${replay})`, async () => {
        const fixture = setup({ ...mode, replay })
        jasmine.clock().tick(500)
        fixture.views.setViewContextProperty('phase', 'old')
        jasmine.clock().tick(3000)
        expect(fixture.targetEvents().slice(-1)[0].view.time_spent).toBe(3500000000)
        jasmine.clock().tick(8000)
        fixture.globalContext.setContext({ terminal_marker: 'late-global', redact_me: 'redact-fixture' })
        fixture.views.setViewContextProperty('phase', 'terminal')
        const count = fixture.targetEvents().length
        window.fetch.calls.reset()
        terminal()

        const latest = fixture.targetEvents().slice(-1)[0]
        expect(fixture.targetEvents().length).toBe(count + 1)
        expect(latest.view.time_spent).toBe(11500000000)
        expect(latest.context).toEqual({ terminal_marker: 'late-global', phase: 'terminal' })
        expect(latest.view.is_active).toBeTrue()
        expect(latest.session.has_replay).toBe(replay)
        expect(window.fetch).toHaveBeenCalledTimes(1)
        expect(navigator.sendBeacon).not.toHaveBeenCalled()
        expect(window.fetch.calls.mostRecent().args[1].keepalive).toBeTrue()
        const body = window.fetch.calls.mostRecent().args[1].body
        const text = body instanceof Blob ? await body.text() : body
        expect(text).toContain('late-global')
        expect(text).not.toContain('redact-fixture')
        if (mode.json) {
          const rows = JSON.parse(text).filter(row => row.tags.view_id === fixture.targetId)
          expect(rows.length).toBe(1)
          expect(rows[0].fields.time_spent).toBe(11500000000)
          expect(rows[0].fields.view_update_time).toBe(latest._gc.view_update_time)
        } else {
          const rows = text.split('\n').filter(row => row.includes('view_id=' + fixture.targetId))
          expect(rows.length).toBe(1)
          expect(rows[0]).toContain('time_spent=11500000000')
        }
        terminal()
        jasmine.clock().tick(3000)
        expect(fixture.targetEvents().length).toBe(count + 1)
        expect(window.fetch).toHaveBeenCalledTimes(1)
      })
    })
  })

  it('keeps BFCache resumable and refreshes once on the later terminal exit', () => {
    const fixture = setup()
    jasmine.clock().tick(1000)
    const count = fixture.targetEvents().length
    for (let i = 0; i < 2; i++) {
      window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: true }))
      window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }))
    }
    expect(fixture.targetEvents().length).toBe(count)
    expect(navigator.sendBeacon).not.toHaveBeenCalled()
    jasmine.clock().tick(1000)
    terminal()
    expect(fixture.targetEvents().slice(-1)[0].view.time_spent).toBe(2000000000)
    expect(fixture.targetEvents().length).toBe(count + 1)
  })

  it('includes changes after beforeunload without treating canceled unload as terminal', () => {
    const fixture = setup()
    jasmine.clock().tick(1000)
    const initialFetchCount = window.fetch.calls.count()
    window.dispatchEvent(new Event('beforeunload'))
    const count = fixture.targetEvents().length
    jasmine.clock().tick(500)
    fixture.globalContext.setContextProperty('after_unload', true)
    terminal()
    expect(fixture.targetEvents().length).toBe(count + 1)
    expect(fixture.targetEvents().slice(-1)[0].view.time_spent).toBe(1500000000)
    expect(fixture.targetEvents().slice(-1)[0].context.after_unload).toBeTrue()
    expect(window.fetch).toHaveBeenCalledTimes(initialFetchCount + 2)
    terminal()
    expect(window.fetch).toHaveBeenCalledTimes(initialFetchCount + 2)
  })

  it('updates only the current View and gives each new View its own terminal guard', () => {
    const fixture = setup()
    jasmine.clock().tick(1000)
    terminal()
    fixture.views.startView({ name: 'Next' }, { relative: 2, timeStamp: Date.now() })
    const endedCount = fixture.targetEvents().length
    const nextId = fixture.events.slice(-1)[0].view.id
    jasmine.clock().tick(500)
    terminal()
    expect(fixture.targetEvents().length).toBe(endedCount)
    const nextEvents = fixture.events.filter(event => event.view.id === nextId)
    expect(nextEvents.length).toBe(2)
    expect(nextEvents[1].view.time_spent).toBe(500000000)
  })

  it('does not revive a View already ended by session expiration', () => {
    const fixture = setup()
    jasmine.clock().tick(1000)
    fixture.lifeCycle.notify(LifeCycleEventType.SESSION_EXPIRED)
    const count = fixture.targetEvents().length
    terminal()
    expect(fixture.targetEvents().length).toBe(count)
    expect(fixture.targetEvents().slice(-1)[0].view.is_active).toBeFalse()
  })

  it('forwards a refreshed View directly to the native bridge once', () => {
    const fixture = setup({ bridge: true })
    jasmine.clock().tick(1200)
    fixture.globalContext.setContextProperty('terminal_marker', 'bridge-late')
    const before = fixture.bridgeRows.length
    terminal()
    expect(fixture.bridgeRows.length).toBe(before + 1)
    const row = fixture.bridgeRows.slice(-1)[0]
    expect(row.tags.view_id).toBe(fixture.targetId)
    expect(row.fields.time_spent).toBe(1200000000)
    expect(row.fields.terminal_marker).toBe('bridge-late')
    terminal()
    expect(fixture.bridgeRows.length).toBe(before + 1)
    expect(navigator.sendBeacon).not.toHaveBeenCalled()
    expect(window.fetch).not.toHaveBeenCalled()
  })
})
