import { LifeCycle, LifeCycleEventType } from '@cloudcare/browser-core'
import { resetFetchObservable } from '../../../core/src/browser/fetchObservable'
import { trackFetch, trackXhr } from './requestCollection'

describe('requestCollection', () => {
  let originalFetch
  let OriginalXMLHttpRequest
  let configuration

  class FakeXMLHttpRequest extends EventTarget {
    static DONE = 4

    constructor() {
      super()
      this.readyState = 0
      this.status = 0
      this.onreadystatechange = null
    }

    open(method, url) {
      this.method = method
      this.url = url
    }

    send() {}

    setRequestHeader() {}

    abort() {}
  }

  beforeEach(() => {
    originalFetch = window.fetch
    OriginalXMLHttpRequest = window.XMLHttpRequest
    window.XMLHttpRequest = FakeXMLHttpRequest
    configuration = {
      isIntakeUrl: () => false
    }
  })

  afterEach(() => {
    window.fetch = originalFetch
    window.XMLHttpRequest = OriginalXMLHttpRequest
    resetFetchObservable()
  })

  it('should notify xhr start and completion with tracing metadata', () => {
    const lifeCycle = new LifeCycle()
    const tracer = {
      traceXhr: jasmine.createSpy('traceXhr').and.callFake((context) => {
        context.visitorId = 'p11111111111111111111111111111111'
      }),
      clearTracingIfNeeded: jasmine.createSpy('clearTracingIfNeeded')
    }
    const started = jasmine.createSpy('started')
    const completed = jasmine.createSpy('completed')
    const tracking = trackXhr(lifeCycle, configuration, tracer)

    lifeCycle.subscribe(LifeCycleEventType.REQUEST_STARTED, started)
    lifeCycle.subscribe(LifeCycleEventType.REQUEST_COMPLETED, completed)

    const xhr = new XMLHttpRequest()
    xhr.open('post', '/api/orders')
    xhr.setRequestHeader('x-test', 'value')
    xhr.send()

    const startEvent = started.calls.mostRecent().args[0]
    expect(startEvent).toEqual(
      jasmine.objectContaining({
        requestIndex: jasmine.any(Number),
        url: jasmine.stringMatching(/\/api\/orders$/)
      })
    )
    expect(tracer.traceXhr).toHaveBeenCalled()

    xhr.status = 202
    xhr.readyState = XMLHttpRequest.DONE
    xhr.dispatchEvent(new Event('loadend'))

    expect(tracer.clearTracingIfNeeded).toHaveBeenCalled()
    expect(completed.calls.mostRecent().args[0]).toEqual(
      jasmine.objectContaining({
        type: 'xhr',
        method: 'POST',
        requestIndex: startEvent.requestIndex,
        status: 202,
        visitorId: 'p11111111111111111111111111111111',
        url: jasmine.stringMatching(/\/api\/orders$/),
        xhr
      })
    )

    tracking.stop()
  })

  it('should preserve cross-realm Request metadata without Visitor ID or tracing', async () => {
    const iframe = document.createElement('iframe')
    document.body.appendChild(iframe)
    window.fetch = jasmine.createSpy('fetch').and.returnValue(
      Promise.resolve(new Response(null, { status: 204 }))
    )
    const lifeCycle = new LifeCycle()
    const completed = jasmine.createSpy('completed')
    lifeCycle.subscribe(LifeCycleEventType.REQUEST_COMPLETED, completed)
    const tracking = trackFetch(lifeCycle, configuration, {
      traceFetch: () => {}, clearTracingIfNeeded: () => {}
    })
    try {
      const input = new iframe.contentWindow.Request(location.origin + '/api/cross-realm', {
        method: 'POST', headers: { 'x-business': 'preserved' }
      })
      await window.fetch(input)
      const event = completed.calls.mostRecent().args[0]
      expect(event.url).toBe(input.url)
      expect(event.method).toBe('POST')
      expect(event.requestHeaderContexts.get('x-business')).toBe('preserved')
    } finally {
      tracking.stop()
      iframe.remove()
    }
  })

  it('should complete at headers and leave a slow application stream untouched', async () => {
    const lifeCycle = new LifeCycle()
    const started = jasmine.createSpy('started')
    const completed = jasmine.createSpy('completed')
    lifeCycle.subscribe(LifeCycleEventType.REQUEST_STARTED, started)
    lifeCycle.subscribe(LifeCycleEventType.REQUEST_COMPLETED, completed)
    const tracer = {
      traceFetch: context => { context.visitorId = 'visitor' },
      clearTracingIfNeeded: jasmine.createSpy('clearTracingIfNeeded')
    }
    let pulls = 0
    const response = new Response(new ReadableStream({
      pull(controller) {
        controller.enqueue(new Uint8Array([++pulls]))
        if (pulls === 3) controller.close()
      }
    }), { status: 206 })
    const clone = spyOn(response, 'clone').and.callThrough()
    window.fetch = () => Promise.resolve(response)
    const tracking = trackFetch(lifeCycle, configuration, tracer)
    try {
      const result = await window.fetch('/api/orders', { method: 'PATCH', headers: { foo: 'bar' } })
      expect(result).toBe(response)
      expect(tracer.clearTracingIfNeeded).toHaveBeenCalledTimes(1)
      expect(completed).toHaveBeenCalledOnceWith(jasmine.objectContaining({
        type: 'fetch', method: 'PATCH', status: 206, visitorId: 'visitor',
        requestIndex: started.calls.first().args[0].requestIndex,
        requestHeaderContexts: { foo: 'bar' }, response
      }))
      expect(clone).not.toHaveBeenCalled()
      expect(response.bodyUsed).toBeFalse()
      expect(response.body.locked).toBeFalse()
      expect(pulls).toBe(1)
      expect(Array.from(new Uint8Array(await result.arrayBuffer()))).toEqual([1, 2, 3])
      expect(completed).toHaveBeenCalledTimes(1)
    } finally {
      tracking.stop()
    }
  })

  it('should preserve a rejected fetch and notify once with its original error', async () => {
    const lifeCycle = new LifeCycle()
    const completed = jasmine.createSpy('completed')
    lifeCycle.subscribe(LifeCycleEventType.REQUEST_COMPLETED, completed)
    const error = new DOMException('cancelled', 'AbortError')
    window.fetch = () => Promise.reject(error)
    const tracking = trackFetch(lifeCycle, configuration, {
      traceFetch() {}, clearTracingIfNeeded() {}
    })
    try {
      await expectAsync(window.fetch('/api/cancel')).toBeRejectedWith(error)
      expect(completed).toHaveBeenCalledOnceWith(jasmine.objectContaining({
        type: 'fetch', status: 0, isAborted: true, error, duration: jasmine.any(Number)
      }))
    } finally {
      tracking.stop()
    }
  })

  it('should read tracked request headers from a Request input object', async () => {
    const lifeCycle = new LifeCycle()
    const completed = jasmine.createSpy('completed')
    lifeCycle.subscribe(LifeCycleEventType.REQUEST_COMPLETED, completed)
    window.fetch = () => Promise.resolve(new Response(null, { status: 204 }))
    const tracking = trackFetch(lifeCycle, configuration, {
      traceFetch() {}, clearTracingIfNeeded() {}
    })
    try {
      const request = new Request('/api/request-object', {
        headers: { 'x-rum-resource-id': 'tracker-from-request' }
      })
      await window.fetch(request)
      expect(completed.calls.first().args[0].requestHeaderContexts.get('x-rum-resource-id'))
        .toBe('tracker-from-request')
    } finally {
      tracking.stop()
    }
  })
  it('keeps the tracker ID from dispatch when the application replaces its headers', async () => {
    const completed = jasmine.createSpy('completed')
    const lifeCycle = new LifeCycle()
    lifeCycle.subscribe(LifeCycleEventType.REQUEST_COMPLETED, completed)
    window.fetch = () => Promise.resolve(new Response(null, { status: 204 }))
    const tracking = trackFetch(lifeCycle, configuration, { traceFetch() {}, clearTracingIfNeeded() {} })
    try {
      const headers = new Headers({ 'x-rum-resource-id': 'at-send' })
      const promise = window.fetch('/orders', { headers })
      headers.set('x-rum-resource-id', 'later')
      await promise
      expect(completed.calls.first().args[0].resourceTrackerId).toBe('at-send')
      await window.fetch('/orders', { headers: {
        get() { throw new Error('not a Headers instance') },
        'X-RUM-Resource-ID': 'from-record'
      } })
      expect(completed.calls.mostRecent().args[0].resourceTrackerId).toBe('from-record')
    } finally {
      tracking.stop()
    }
  })

})
