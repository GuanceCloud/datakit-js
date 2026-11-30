import { createFetchTimingRegistry, MAX_PENDING_FETCHES, FETCH_TIMING_TIMEOUT, DOWNLOAD_TIMING_TIMEOUT } from './fetchTimingRegistry'

describe('Fetch Resource Timing correlation', () => {
  const url = 'https://example.org/orders'
  let collect, registry

  beforeEach(() => {
    jasmine.clock().install()
    collect = jasmine.createSpy('collect')
    registry = createFetchTimingRegistry(collect)
  })
  afterEach(() => {
    registry.stop()
    jasmine.clock().uninstall()
  })

  function begin(id, start, requestUrl = url) {
    const request = {
      requestIndex: id, url: requestUrl, startClocks: { relative: start },
      duration: 10, response: { headers: new Headers() }
    }
    registry.start(request)
    return request
  }

  it('matches concurrent requests by network start in either delivery order', () => {
    const a = begin(1, 0, url + '#section')
    const b = begin(2, 3)
    const timingA = { name: url, startTime: 1, duration: 2000 }
    const timingB = { name: url, startTime: 4, duration: 50 }
    registry.observe(timingB)
    registry.complete(a)
    registry.complete(b)
    jasmine.clock().tick(0)
    registry.observe(timingA)
    registry.observe(timingB)
    jasmine.clock().tick(FETCH_TIMING_TIMEOUT)
    expect(collect.calls.allArgs()).toEqual([[b, timingB], [a, timingA]])
  })

  it('never reuses a completed entry for the next Fetch on a rounded clock', () => {
    const first = begin(1, 2)
    registry.complete(first)
    const original = { name: url, initiatorType: 'fetch', startTime: 3, duration: 0 }
    registry.observe(original)
    const second = begin(2, 3)
    registry.complete(second)
    // The buffer retains the same native entry already delivered by the observer.
    spyOn(performance, 'getEntriesByName').and.returnValue([original])
    registry.lookup(2)
    registry.observe(original)
    expect(collect.calls.allArgs()).toEqual([[first, original]])

    const fresh = { ...original, duration: 7 }
    registry.observe(fresh)
    registry.flush()
    expect(collect.calls.allArgs()).toEqual([[first, original], [second, fresh]])
  })

  it('does not assign a late entry from a finished request to an older one', () => {
    const a = begin(1, 0)
    const b = begin(2, 2)
    b.response = undefined
    registry.complete(b)
    jasmine.clock().tick(0)
    begin(3, 5)
    registry.observe({ name: url, startTime: 3 })
    registry.complete(a)
    registry.flush()
    expect(collect.calls.allArgs()).toEqual([[b, undefined], [a, undefined]])
  })

  it('falls back for indistinguishable starts, synthetic responses and SSE', () => {
    const a = begin(1, 0)
    const b = begin(2, 0)
    registry.observe({ name: url, startTime: 1 })
    registry.complete(b)
    registry.complete(a)
    const stream = begin(3, 4)
    stream.response.headers.set('Content-Type', 'text/event-stream; charset=utf-8')
    registry.complete(stream)
    const synthetic = begin(4, 6)
    synthetic.responseType = 'default'
    registry.complete(synthetic)
    jasmine.clock().tick(0)
    expect(collect.calls.allArgs()).toEqual([
      [b, undefined], [a, undefined], [stream, undefined], [synthetic, undefined]
    ])
  })

  it('publishes one SSE resource even when closing the stream produces a late timing', () => {
    const stream = begin(1, 10)
    stream.status = 200
    stream.response.headers.set('Content-Type', 'text/event-stream')
    registry.complete(stream)
    jasmine.clock().tick(0)
    expect(collect).toHaveBeenCalledOnceWith(stream, undefined)

    const entry = { name: url, initiatorType: 'fetch', startTime: 11, duration: 500, responseStatus: 200 }
    spyOn(performance, 'getEntriesByName').and.returnValue([entry])
    registry.observe(entry)
    registry.flush()
    jasmine.clock().tick(DOWNLOAD_TIMING_TIMEOUT)
    expect(collect).toHaveBeenCalledTimes(1)
  })

  it('releases requests at timeout and on exit without re-emitting late entries', () => {
    const timedOut = begin(1, 5)
    registry.complete(timedOut)
    jasmine.clock().tick(FETCH_TIMING_TIMEOUT)
    registry.observe({ name: url, startTime: 6 })
    const exiting = begin(2, 10)
    registry.complete(exiting)
    registry.flush()
    registry.flush()
    registry.observe({ name: url, startTime: 11 })
    jasmine.clock().tick(FETCH_TIMING_TIMEOUT)
    expect(collect.calls.allArgs()).toEqual([[timedOut, undefined], [exiting, undefined]])
  })

  it('keeps a finite download past the stream deadline but bounds retention', () => {
    const request = begin(1, 2)
    request.response.headers.set('content-length', '16777216')
    registry.complete(request)
    jasmine.clock().tick(FETCH_TIMING_TIMEOUT + 1)
    expect(collect).not.toHaveBeenCalled()
    const entry = { name: url, startTime: 3, duration: FETCH_TIMING_TIMEOUT + 1 }
    registry.observe(entry)
    expect(collect).toHaveBeenCalledOnceWith(request, entry)

    const unread = begin(2, 4)
    unread.response.headers.set('content-length', '1024')
    registry.complete(unread)
    jasmine.clock().tick(DOWNLOAD_TIMING_TIMEOUT)
    expect(collect.calls.mostRecent().args).toEqual([unread, undefined])
  })

  it('accepts browser timing when an opaque response hides the status from Fetch', () => {
    const request = begin(1, 10)
    request.status = 0
    request.responseType = 'opaque'
    const entry = { name: url, startTime: 11, duration: 200, responseStatus: 200 }
    registry.complete(request)
    registry.observe(entry)
    expect(collect).toHaveBeenCalledOnceWith(request, entry)
  })

  it('recovers buffered entries on exit when the observer callback has not run', () => {
    const request = begin(1, 10)
    request.status = 200
    const entry = { name: url, initiatorType: 'fetch', startTime: 11, duration: 200, responseStatus: 200 }
    spyOn(performance, 'getEntriesByName').and.returnValue([
      entry, { ...entry, initiatorType: 'xmlhttprequest' }, { ...entry, responseStatus: 404 }
    ])
    registry.complete(request)
    registry.flush()
    registry.observe(entry)
    expect(collect).toHaveBeenCalledOnceWith(request, entry)
  })

  it('uses the fragment-bearing buffer key and recovers timing before immediate fallback', () => {
    const request = begin(1, 5, url + '#section')
    request.response = undefined
    const timing = { initiatorType: 'fetch', startTime: 6, duration: 4 }
    spyOn(performance, 'getEntriesByName').and.callFake(name => name === request.url ? [timing] : [])
    registry.complete(request)
    jasmine.clock().tick(0)
    registry.observe({ ...timing, name: url })
    expect(collect).toHaveBeenCalledOnceWith(request, timing)
  })

  it('keeps an already observed timing on exit and recovers pending buffer entries on eviction', () => {
    const first = begin(1, 0)
    const early = { initiatorType: 'fetch', name: url, startTime: 1, duration: 2 }
    registry.observe(early)
    registry.complete(first)
    const buffered = { ...early, startTime: 2 }
    spyOn(performance, 'getEntriesByName').and.returnValue([buffered])
    registry.flush()
    expect(collect).toHaveBeenCalledOnceWith(first, early)
    const next = begin(2, 2)
    registry.complete(next)
    for (let i = 0; i < MAX_PENDING_FETCHES; i++) begin(3 + i, 3 + i)
    expect(collect.calls.mostRecent().args).toEqual([next, buffered])
  })

  it('preserves settled and in-flight requests when the registry is full', () => {
    const settled = begin(1, 0)
    registry.complete(settled)
    const inFlight = begin(2, 1)
    for (let i = 2; i < MAX_PENDING_FETCHES + 2; i++) begin(i + 1, i)
    registry.complete(inFlight)
    expect(collect.calls.allArgs()).toEqual([[settled, undefined], [inFlight]])
  })

  it('cancels waiting callbacks on teardown', () => {
    registry.complete(begin(1, 0))
    registry.stop()
    jasmine.clock().tick(FETCH_TIMING_TIMEOUT)
    expect(collect).not.toHaveBeenCalled()
  })
})
