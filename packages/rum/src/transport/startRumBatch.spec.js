import {
  createIdentityEncoder,
  createPageExitObservable,
  LifeCycle,
  LifeCycleEventType,
  Observable,
  PageExitReason,
  RumEventType
} from '@cloudcare/browser-core'
import { createDeflateEncoder } from '../domain/deflate/deflateEncoder'
import { EncoderStreamId } from '../domain/encoderStreamId'
import { startRumBatch } from './startRumBatch'

describe('startRumBatch', () => {
  let originalFetch
  let originalBeforeUnload

  beforeEach(() => {
    // Synthetic unload events must not invoke Karma's page-reload detector.
    originalBeforeUnload = window.onbeforeunload
    window.onbeforeunload = null
    originalFetch = window.fetch
    window.fetch = jasmine.createSpy('fetch').and.returnValue(
      Promise.resolve({
        status: 200,
        type: 'basic'
      })
    )
  })

  afterEach(() => {
    window.onbeforeunload = originalBeforeUnload
    window.fetch = originalFetch
  })

  describe('first View delivery', () => {
    let lifeCycle
    let batch
    let sessionExpireObservable
    let pageExitObservable
    let collectedViewIds
    let flushSpy
    let flushSubscription

    beforeEach(() => {
      jasmine.clock().install()
      lifeCycle = new LifeCycle()
      sessionExpireObservable = new Observable()
      pageExitObservable = new Observable()
      collectedViewIds = new Set()
      flushSpy = jasmine.createSpy('flush')
    })

    afterEach(() => {
      flushSubscription.unsubscribe()
      batch.stop()
      jasmine.clock().uninstall()
    })

    function startBatch(
      encoder = createIdentityEncoder(),
      sendContentTypeByJson = true,
      batchMessagesLimit = 50
    ) {
      batch = startRumBatch(
        {
          rumEndpoint: 'https://example.com/v1/write/rum',
          batchBytesLimit: 16384,
          batchMessagesLimit,
          flushTimeout: 30000,
          messageBytesLimit: 262144,
          sendContentTypeByJson
        },
        lifeCycle,
        new Observable(),
        jasmine.createSpy('reportError'),
        pageExitObservable,
        sessionExpireObservable,
        streamId => streamId === EncoderStreamId.RUM_INITIAL_VIEW
          ? encoder
          : createIdentityEncoder()
      )
      flushSubscription = batch.flushObservable.subscribe(flushSpy)
    }

    function collectView(id, documentVersion, loadingType = 'initial_load', forced = false) {
      const event = {
        _gc: {
          document_version: documentVersion,
          view_update_time: documentVersion
        },
        type: RumEventType.VIEW,
        date: 1,
        application: { id: 'app-1' },
        session: { id: 'session-1', type: 'user', is_sampling: true },
        service: 'web',
        source: 'browser',
        view: { id, loading_type: loadingType, time_spent: documentVersion }
      }
      lifeCycle.notify(LifeCycleEventType.RUM_EVENT_COLLECTED, event)
      if (!collectedViewIds.has(id)) {
        collectedViewIds.add(id)
        lifeCycle.notify(LifeCycleEventType.RUM_VIEW_FIRST_COLLECTED, event)
      } else if (forced) {
        lifeCycle.notify(LifeCycleEventType.RUM_VIEW_FORCED_COLLECTED, event)
      }
    }

    ;[false, true].forEach((sendContentTypeByJson) => {
      it(`should send the initial and every route View immediately (JSON: ${sendContentTypeByJson})`, () => {
        startBatch(createIdentityEncoder(), sendContentTypeByJson)
        collectView('initial-view', 1)

        expect(window.fetch).toHaveBeenCalledTimes(1)
        expect(String(window.fetch.calls.argsFor(0)[1].body)).toContain('initial-view')
        expect(flushSpy).not.toHaveBeenCalled()

        collectView('route-view', 1, 'route_change')
        collectView('manual-view', 1, 'route_change')
        expect(window.fetch).toHaveBeenCalledTimes(3)
        expect(String(window.fetch.calls.argsFor(1)[1].body)).toContain('route-view')
        expect(String(window.fetch.calls.argsFor(2)[1].body)).toContain('manual-view')

        jasmine.clock().tick(30000)
        expect(window.fetch).toHaveBeenCalledTimes(4)
      })
    })

    it('should batch subsequent versions and keep only the latest update at the original deadline', () => {
      startBatch()
      collectView('view-1', 1)
      collectView('view-1', 2)
      jasmine.clock().tick(20000)
      collectView('view-1', 3)
      jasmine.clock().tick(9999)
      expect(window.fetch).toHaveBeenCalledTimes(1)

      jasmine.clock().tick(1)
      expect(window.fetch).toHaveBeenCalledTimes(2)
      const rows = JSON.parse(window.fetch.calls.argsFor(1)[1].body)
      expect(rows.length).toBe(1)
      expect(rows[0].tags.view_id).toBe('view-1')
      expect(rows[0].fields.view_update_time).toBe(3)
      expect(flushSpy.calls.mostRecent().args[0].reason).toBe('duration_limit')
    })

    it('should send only the new View immediately while retaining every latest View in the regular batch', () => {
      startBatch()
      collectView('old-view', 1)
      collectView('old-view', 2)
      collectView('new-view', 1, 'route_change')
      expect(window.fetch).toHaveBeenCalledTimes(2)
      const rows = JSON.parse(window.fetch.calls.argsFor(1)[1].body)
      expect(rows.map((row) => row.tags.view_id)).toEqual(['new-view'])
      expect(rows.map((row) => row.fields.view_update_time)).toEqual([1])

      collectView('old-view', 3)
      collectView('new-view', 2, 'route_change')
      expect(window.fetch).toHaveBeenCalledTimes(2)
      sessionExpireObservable.notify()
      expect(window.fetch).toHaveBeenCalledTimes(3)
      const regularRows = JSON.parse(window.fetch.calls.argsFor(2)[1].body)
      expect(regularRows.map(row => row.tags.view_id)).toEqual(['old-view', 'new-view'])
      expect(regularRows.map(row => row.fields.view_update_time)).toEqual([3, 2])
    })

    it('should not send an empty extra batch when the initial batch reaches the message limit', () => {
      startBatch(createIdentityEncoder(), true, 1)
      collectView('view-1', 1)
      expect(window.fetch).toHaveBeenCalledTimes(2)
      expect(flushSpy).toHaveBeenCalledTimes(1)
      jasmine.clock().tick(30000)
      expect(window.fetch).toHaveBeenCalledTimes(2)
    })

    it('should send only the forced View and preserve other events and the regular deadline', () => {
      startBatch()
      collectView('previous-view', 1)
      collectView('current-view', 1)
      jasmine.clock().tick(20000)
      collectView('current-view', 2, 'initial_load', true)
      expect(window.fetch).toHaveBeenCalledTimes(3)
      const forcedRows = JSON.parse(window.fetch.calls.mostRecent().args[1].body)
      expect(forcedRows.map(row => row.tags.view_id)).toEqual(['current-view'])
      expect(forcedRows[0].fields.view_update_time).toBe(2)
      expect(flushSpy).not.toHaveBeenCalled()
      collectView('current-view', 3)
      jasmine.clock().tick(10000)
      expect(window.fetch).toHaveBeenCalledTimes(4)
      const regularRows = JSON.parse(window.fetch.calls.mostRecent().args[1].body)
      expect(regularRows.map(row => row.tags.view_id)).toEqual(['previous-view', 'current-view'])
      expect(regularRows.map(row => row.fields.view_update_time)).toEqual([1, 3])
      expect(flushSpy.calls.mostRecent().args[0].reason).toBe('duration_limit')
    })

    ;[false, true].forEach(sendContentTypeByJson => {
      it(`should keepalive all retained Views on hidden while the first fetches are pending (JSON: ${sendContentTypeByJson})`, async () => {
        window.fetch.and.callFake(() => new Promise(() => {}))
        spyOn(navigator, 'sendBeacon').and.returnValue(true)
        startBatch(createIdentityEncoder(), sendContentTypeByJson)
        collectView('old-view', 1)
        collectView('old-view', 2)
        collectView('current-view', 1, 'route_change')
        expect(window.fetch).toHaveBeenCalledTimes(2)

        pageExitObservable.notify({ reason: PageExitReason.HIDDEN })
        expect(navigator.sendBeacon).not.toHaveBeenCalled()
        expect(window.fetch).toHaveBeenCalledTimes(3)
        expect(window.fetch.calls.mostRecent().args[1].keepalive).toBeTrue()
        const body = window.fetch.calls.mostRecent().args[1].body
        const text = body instanceof Blob ? await body.text() : body
        expect(text).toContain('old-view')
        expect(text).toContain('current-view')
        if (sendContentTypeByJson) {
          expect(JSON.parse(text).map(row => row.fields.view_update_time)).toEqual([2, 1])
        }
        pageExitObservable.notify({ reason: PageExitReason.FROZEN })
        expect(navigator.sendBeacon).not.toHaveBeenCalled()
        expect(window.fetch).toHaveBeenCalledTimes(3)
        expect(window.fetch.calls.mostRecent().args[1].keepalive).toBeTrue()
      })
    })

    ;[false, true].forEach(sendContentTypeByJson => {
      it(`should flush retained data on terminal pagehide without duplicate exit payloads (JSON: ${sendContentTypeByJson})`, async () => {
        spyOn(navigator, 'sendBeacon').and.returnValue(true)
        pageExitObservable = createPageExitObservable()
        startBatch(createIdentityEncoder(), sendContentTypeByJson)
        collectView('terminal-view', 1)
        collectView('terminal-view', 2)
        window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: true }))
        expect(navigator.sendBeacon).not.toHaveBeenCalled()
        window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }))
        window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: false }))
        expect(window.fetch).toHaveBeenCalledTimes(2)
        expect(window.fetch.calls.mostRecent().args[1].keepalive).toBeTrue()
        const body = window.fetch.calls.mostRecent().args[1].body
        const text = body instanceof Blob ? await body.text() : body
        expect(text).toContain('terminal-view')
        if (sendContentTypeByJson) expect(JSON.parse(text)[0].fields.view_update_time).toBe(2)
        window.dispatchEvent(new Event('beforeunload'))
        window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: false }))
        expect(window.fetch).toHaveBeenCalledTimes(2)
        // Data collected between exit signals still needs the fallback.
        collectView('terminal-view', 3)
        window.dispatchEvent(new Event('beforeunload'))
        expect(window.fetch).toHaveBeenCalledTimes(3)
        collectView('terminal-view', 4)
        window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: false }))
        expect(window.fetch).toHaveBeenCalledTimes(4)
        expect(navigator.sendBeacon).not.toHaveBeenCalled()
      })
    })

    it('should send the first eligible version even when it is not version 1', () => {
      startBatch()
      collectView('error-sampled-view', 2)
      expect(window.fetch).toHaveBeenCalledTimes(1)
      expect(JSON.parse(window.fetch.calls.first().args[1].body)[0].fields.view_update_time).toBe(2)
      collectView('error-sampled-view', 3)
      expect(window.fetch).toHaveBeenCalledTimes(1)
    })

    it('should preserve the regular deadline when another first View is sent', () => {
      startBatch()
      collectView('old-view', 1)
      jasmine.clock().tick(20000)
      collectView('new-view', 1, 'route_change')
      expect(flushSpy).not.toHaveBeenCalled()
      jasmine.clock().tick(10000)
      expect(flushSpy).toHaveBeenCalledTimes(1)
      const rows = JSON.parse(window.fetch.calls.mostRecent().args[1].body)
      expect(rows.map(row => row.tags.view_id)).toEqual(['old-view', 'new-view'])
    })

    it('should share the request concurrency limit between initial and regular batches', () => {
      window.fetch.and.callFake(() => new Promise(() => {}))
      startBatch(createIdentityEncoder(), true, 1)
      for (let i = 0; i < 20; i += 1) collectView('view-' + i, 1)
      expect(window.fetch).toHaveBeenCalledTimes(32)
    })

    it('should unsubscribe both event paths on stop', () => {
      startBatch()
      collectView('before-stop', 1)
      batch.stop()
      collectView('after-stop', 1)
      collectView('before-stop', 2, 'initial_load', true)
      expect(window.fetch).toHaveBeenCalledTimes(1)
      expect(lifeCycle.callbacks[LifeCycleEventType.RUM_EVENT_COLLECTED].length).toBe(0)
      expect(lifeCycle.callbacks[LifeCycleEventType.RUM_VIEW_FIRST_COLLECTED].length).toBe(0)
      expect(lifeCycle.callbacks[LifeCycleEventType.RUM_VIEW_FORCED_COLLECTED].length).toBe(0)
    })

    it('should finish and send the compressed first View without waiting for the batch timer', async () => {
      const worker = {
        listeners: {},
        postMessage: jasmine.createSpy('postMessage'),
        addEventListener(type, listener) {
          this.listeners[type] = listener
        },
        removeEventListener: jasmine.createSpy('removeEventListener')
      }
      const encoder = createDeflateEncoder(worker, EncoderStreamId.RUM_INITIAL_VIEW)
      startBatch(encoder)
      collectView('compressed-view', 1)
      expect(window.fetch).not.toHaveBeenCalled()
      worker.listeners.message({
        data: {
          type: 'wrote',
          id: 0,
          streamId: EncoderStreamId.RUM_INITIAL_VIEW,
          additionalBytesCount: 2,
          result: new Uint8Array([1, 2]),
          trailer: new Uint8Array([3])
        }
      })
      expect(window.fetch).toHaveBeenCalledTimes(1)
      expect(window.fetch.calls.argsFor(0)[0]).toContain('encoding=deflate')
      const body = window.fetch.calls.argsFor(0)[1].body
      expect(new Uint8Array(await body.arrayBuffer())).toEqual(new Uint8Array([1, 2, 3]))
      collectView('compressed-view', 2, 'initial_load', true)
      expect(window.fetch).toHaveBeenCalledTimes(1)
      worker.listeners.message({
        data: {
          type: 'wrote',
          id: 1,
          streamId: EncoderStreamId.RUM_INITIAL_VIEW,
          additionalBytesCount: 2,
          result: new Uint8Array([4, 5]),
          trailer: new Uint8Array([6])
        }
      })
      expect(window.fetch).toHaveBeenCalledTimes(2)
      const forcedBody = window.fetch.calls.argsFor(1)[1].body
      expect(new Uint8Array(await forcedBody.arrayBuffer())).toEqual(new Uint8Array([4, 5, 6]))
      jasmine.clock().tick(30000)
      expect(window.fetch).toHaveBeenCalledTimes(3)
      encoder.stop()
    })

    it('should preserve the immediate first View if its compression worker fails', () => {
      const worker = {
        listeners: {},
        postMessage: jasmine.createSpy('postMessage'),
        addEventListener(type, listener) {
          this.listeners[type] = listener
        },
        removeEventListener: jasmine.createSpy('removeEventListener')
      }
      const encoder = createDeflateEncoder(worker, EncoderStreamId.RUM_INITIAL_VIEW)
      spyOn(encoder, 'finish').and.callThrough()
      startBatch(encoder)
      collectView('compressed-view', 1)
      expect(flushSpy).not.toHaveBeenCalled()
      expect(encoder.finish).toHaveBeenCalledTimes(1)

      worker.listeners.error(new Error('compression worker failed'))
      expect(window.fetch).toHaveBeenCalledTimes(1)
      expect(JSON.parse(window.fetch.calls.argsFor(0)[1].body)[0].tags.view_id).toBe('compressed-view')

      collectView('compressed-view', 2, 'initial_load', true)
      expect(window.fetch).toHaveBeenCalledTimes(2)
      expect(JSON.parse(window.fetch.calls.argsFor(1)[1].body)[0].fields.view_update_time).toBe(2)
      collectView('fallback-view', 1, 'route_change')
      expect(window.fetch).toHaveBeenCalledTimes(3)
      expect(JSON.parse(window.fetch.calls.argsFor(2)[1].body)[0].tags.view_id).toBe('fallback-view')
    })
  })

  it('should route view events through upsert and other events through add', () => {
    const lifeCycle = new LifeCycle()
    const telemetryEventObservable = new Observable()
    const pageExitObservable = new Observable()
    const sessionExpireObservable = new Observable()
    const encoder = {
      empty: true,
      isAsync: false,
      isEmpty() {
        return this.empty
      },
      estimateEncodedBytesCount(text) {
        return text.length
      },
      write: jasmine.createSpy('write').and.callFake((text, callback) => {
        encoder.empty = false
        if (callback) {
          callback(text.length)
        }
      }),
      finish: jasmine.createSpy('finish').and.callFake((callback) => {
        callback({
          output: 'encoded-rum-payload',
          outputBytesCount: 19
        })
      })
    }
    const createEncoder = jasmine
      .createSpy('createEncoder')
      .and.returnValue(encoder)

    const batch = startRumBatch(
      {
        rumEndpoint: 'https://example.com/v1/write/rum',
        batchBytesLimit: 1024,
        retryMaxSize: 3,
        batchMessagesLimit: 20,
        flushTimeout: 30000,
        messageBytesLimit: 256,
        sendContentTypeByJson: false
      },
      lifeCycle,
      telemetryEventObservable,
      jasmine.createSpy('reportError'),
      pageExitObservable,
      sessionExpireObservable,
      createEncoder
    )

    expect(createEncoder).toHaveBeenCalledWith(EncoderStreamId.RUM)
    expect(batch.flushObservable).toEqual(jasmine.any(Object))

    lifeCycle.notify(LifeCycleEventType.RUM_EVENT_COLLECTED, {
      type: RumEventType.VIEW,
      date: 1,
      application: { id: 'app-1' },
      session: { id: 'session-1', type: 'user', is_sampling: true },
      service: 'web',
      source: 'browser',
      display: {
        viewport: { width: 100, height: 200 }
      },
      view: { id: 'view-1', loading_type: 'initial_load' }
    })
    lifeCycle.notify(LifeCycleEventType.RUM_EVENT_COLLECTED, {
      type: RumEventType.ERROR,
      date: 2,
      application: { id: 'app-1' },
      session: { id: 'session-1', type: 'user', is_sampling: true },
      service: 'web',
      source: 'browser',
      error: { message: 'boom' }
    })
    telemetryEventObservable.notify({
      type: 'telemetry',
      date: 3,
      telemetry: { status: 'debug' }
    })
    sessionExpireObservable.notify()

    expect(encoder.write.calls.count()).toBe(3)
    expect(encoder.write.calls.argsFor(0)[0]).toContain('error')
    expect(encoder.write.calls.argsFor(1)[0]).toContain('telemetry')
    expect(encoder.write.calls.argsFor(2)[0]).toContain('view')
    expect(encoder.finish).toHaveBeenCalled()
    expect(window.fetch).toHaveBeenCalled()
  })

  it('should upload the failed compressed batch and the next batch through the identity fallback', async () => {
    const lifeCycle = new LifeCycle()
    const telemetryEventObservable = new Observable()
    const pageExitObservable = new Observable()
    const sessionExpireObservable = new Observable()
    const encoderError = new Error('compression worker failed')
    const worker = {
      listeners: {},
      postMessage: jasmine.createSpy('postMessage'),
      addEventListener(type, listener) {
        this.listeners[type] = listener
      },
      removeEventListener: jasmine.createSpy('removeEventListener')
    }
    const failedEncoder = createDeflateEncoder(
      worker,
      EncoderStreamId.RUM
    )
    spyOn(failedEncoder, 'stop').and.callThrough()

    startRumBatch(
      {
        rumEndpoint: 'https://example.com/v1/write/rum',
        batchBytesLimit: 1024,
        retryMaxSize: 3,
        batchMessagesLimit: 20,
        flushTimeout: 30000,
        messageBytesLimit: 256,
        sendContentTypeByJson: false
      },
      lifeCycle,
      telemetryEventObservable,
      jasmine.createSpy('reportError'),
      pageExitObservable,
      sessionExpireObservable,
      jasmine.createSpy('createEncoder').and.returnValue(failedEncoder)
    )

    lifeCycle.notify(LifeCycleEventType.RUM_EVENT_COLLECTED, {
      type: RumEventType.ERROR,
      date: 1,
      application: { id: 'app-1' },
      session: { id: 'session-1', type: 'user', is_sampling: true },
      service: 'web',
      source: 'browser',
      error: { message: 'compressed-before-failure' }
    })
    worker.listeners.message({
      data: {
        type: 'wrote',
        id: 0,
        streamId: EncoderStreamId.RUM,
        additionalBytesCount: 10,
        result: new Uint8Array([1, 2]),
        trailer: new Uint8Array([3])
      }
    })
    lifeCycle.notify(LifeCycleEventType.RUM_EVENT_COLLECTED, {
      type: RumEventType.ERROR,
      date: 2,
      application: { id: 'app-1' },
      session: { id: 'session-1', type: 'user', is_sampling: true },
      service: 'web',
      source: 'browser',
      error: { message: 'pending-at-failure' }
    })
    sessionExpireObservable.notify()
    worker.listeners.error(encoderError)
    await Promise.resolve()

    expect(window.fetch).toHaveBeenCalledTimes(1)
    expect(window.fetch.calls.argsFor(0)[1].body).toContain(
      'compressed-before-failure'
    )
    expect(window.fetch.calls.argsFor(0)[1].body).toContain(
      'pending-at-failure'
    )
    expect(window.fetch.calls.argsFor(0)[1].body.length).toBeGreaterThan(0)
    expect(failedEncoder.stop).toHaveBeenCalledTimes(1)

    lifeCycle.notify(LifeCycleEventType.RUM_EVENT_COLLECTED, {
      type: RumEventType.ERROR,
      date: 3,
      application: { id: 'app-1' },
      session: { id: 'session-1', type: 'user', is_sampling: true },
      service: 'web',
      source: 'browser',
      error: { message: 'identity-fallback-batch' }
    })
    sessionExpireObservable.notify()
    await Promise.resolve()

    expect(window.fetch).toHaveBeenCalledTimes(2)
    expect(window.fetch.calls.argsFor(1)[1].body).toContain(
      'identity-fallback-batch'
    )
    expect(window.fetch.calls.argsFor(1)[1].body.length).toBeGreaterThan(0)
  })

  it('should preserve messages when a recoverable stream error is followed by more writes', async () => {
    const lifeCycle = new LifeCycle()
    const telemetryEventObservable = new Observable()
    const pageExitObservable = new Observable()
    const sessionExpireObservable = new Observable()
    const streamError = new Error('stream compression failed')
    const worker = {
      listeners: {},
      postMessage: jasmine.createSpy('postMessage'),
      addEventListener(type, listener) {
        this.listeners[type] = listener
      },
      removeEventListener: jasmine.createSpy('removeEventListener')
    }
    const failedEncoder = createDeflateEncoder(
      worker,
      EncoderStreamId.RUM
    )
    spyOn(failedEncoder, 'stop').and.callThrough()

    startRumBatch(
      {
        rumEndpoint: 'https://example.com/v1/write/rum',
        batchBytesLimit: 1024,
        retryMaxSize: 3,
        batchMessagesLimit: 20,
        flushTimeout: 30000,
        messageBytesLimit: 256,
        sendContentTypeByJson: false
      },
      lifeCycle,
      telemetryEventObservable,
      jasmine.createSpy('reportError'),
      pageExitObservable,
      sessionExpireObservable,
      jasmine.createSpy('createEncoder').and.returnValue(failedEncoder)
    )

    lifeCycle.notify(LifeCycleEventType.RUM_EVENT_COLLECTED, {
      type: RumEventType.ERROR,
      date: 1,
      application: { id: 'app-1' },
      session: { id: 'session-1', type: 'user', is_sampling: true },
      service: 'web',
      source: 'browser',
      error: { message: 'before-stream-error' }
    })
    worker.listeners.message({
      data: {
        type: 'errored',
        error: streamError,
        streamId: EncoderStreamId.RUM
      }
    })

    expect(failedEncoder.stop).toHaveBeenCalledTimes(1)

    lifeCycle.notify(LifeCycleEventType.RUM_EVENT_COLLECTED, {
      type: RumEventType.ERROR,
      date: 2,
      application: { id: 'app-1' },
      session: { id: 'session-1', type: 'user', is_sampling: true },
      service: 'web',
      source: 'browser',
      error: { message: 'after-stream-error' }
    })
    sessionExpireObservable.notify()
    await Promise.resolve()

    expect(window.fetch).toHaveBeenCalledTimes(1)
    expect(window.fetch.calls.argsFor(0)[1].body).toContain(
      'before-stream-error'
    )
    expect(window.fetch.calls.argsFor(0)[1].body).toContain(
      'after-stream-error'
    )
  })
})
