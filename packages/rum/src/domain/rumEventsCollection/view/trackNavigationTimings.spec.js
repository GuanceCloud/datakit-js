import { trackNavigationTimings } from './trackNavigationTimings'

describe('trackNavigationTimings', () => {
  let originalReadyState

  beforeEach(() => {
    jasmine.clock().install()
    originalReadyState = Object.getOwnPropertyDescriptor(document, 'readyState')
    Object.defineProperty(document, 'readyState', { configurable: true, value: 'complete' })
  })

  afterEach(() => {
    jasmine.clock().uninstall()
    if (originalReadyState) Object.defineProperty(document, 'readyState', originalReadyState)
    else delete document.readyState
  })

  it('should report processed navigation timings after load', () => {
    const callback = jasmine.createSpy('callback')
    const stop = trackNavigationTimings({}, callback, () => ({
      fetchStart: 1,
      responseEnd: 10,
      domComplete: 20,
      domContentLoadedEventEnd: 30,
      domInteractive: 15,
      loadEventEnd: 40,
      loadEventStart: 35,
      domContentLoadedEventStart: 25,
      responseStart: 5
    }))

    window.dispatchEvent(new Event('load'))
    jasmine.clock().tick(1)

    expect(callback).toHaveBeenCalledWith(
      jasmine.objectContaining({
        fetchStart: 1,
        responseEnd: 10,
        domComplete: 20,
        domContentLoaded: 30,
        domInteractive: 15,
        loadEvent: 40,
        firstByte: 5
      })
    )

    stop.stop()
  })

  it('should ignore incomplete navigation entries', () => {
    const callback = jasmine.createSpy('callback')

    trackNavigationTimings({}, callback, () => ({
      loadEventEnd: 0
    }))

    window.dispatchEvent(new Event('load'))
    jasmine.clock().tick(1)

    expect(callback).not.toHaveBeenCalled()
  })

  it('should ignore invalid first byte values and stop pending callback', () => {
    const callback = jasmine.createSpy('callback')
    const tracking = trackNavigationTimings({}, callback, () => ({
      fetchStart: 1,
      responseEnd: 10,
      domComplete: 20,
      domContentLoadedEventEnd: 30,
      domInteractive: 15,
      loadEventEnd: 40,
      loadEventStart: 35,
      domContentLoadedEventStart: 25,
      responseStart: -1
    }))

    window.dispatchEvent(new Event('load'))
    tracking.stop()
    jasmine.clock().tick(1)

    expect(callback).not.toHaveBeenCalled()

    trackNavigationTimings({}, callback, () => ({
      fetchStart: 1,
      responseEnd: 10,
      domComplete: 20,
      domContentLoadedEventEnd: 30,
      domInteractive: 15,
      loadEventEnd: 40,
      loadEventStart: 35,
      domContentLoadedEventStart: 25,
      responseStart: Number.MAX_SAFE_INTEGER
    }))

    window.dispatchEvent(new Event('load'))
    jasmine.clock().tick(1)

    expect(callback).toHaveBeenCalledWith(
      jasmine.objectContaining({
        firstByte: undefined
      })
    )
  })

  it('should keep domContentLoaded event start and end values in the processed payload', () => {
    const callback = jasmine.createSpy('callback')

    trackNavigationTimings({}, callback, () => ({
      fetchStart: 1,
      responseEnd: 10,
      domComplete: 20,
      domContentLoadedEventEnd: 30,
      domContentLoadedEventStart: 22,
      domInteractive: 15,
      loadEventEnd: 40,
      loadEventStart: 35,
      responseStart: 5
    }))

    window.dispatchEvent(new Event('load'))
    jasmine.clock().tick(1)

    expect(callback).toHaveBeenCalledWith(
      jasmine.objectContaining({
        domContentLoaded: 30,
        domContentLoadedEventEnd: 30,
        domContentLoadedEventStart: 22
      })
    )
  })

  it('should keep a zero first byte value when it is within the current page time', () => {
    const callback = jasmine.createSpy('callback')

    trackNavigationTimings({}, callback, () => ({
      fetchStart: 1,
      responseEnd: 10,
      domComplete: 20,
      domContentLoadedEventEnd: 30,
      domContentLoadedEventStart: 22,
      domInteractive: 15,
      loadEventEnd: 40,
      loadEventStart: 35,
      responseStart: 0
    }))

    window.dispatchEvent(new Event('load'))
    jasmine.clock().tick(1)

    expect(callback).toHaveBeenCalledWith(
      jasmine.objectContaining({
        firstByte: 0
      })
    )
  })

  it('should not schedule any callback when stopped before the load event fires', () => {
    Object.defineProperty(document, 'readyState', { configurable: true, value: 'loading' })
    const callback = jasmine.createSpy('callback')
    const tracking = trackNavigationTimings({}, callback, () => ({
      loadEventEnd: 40,
      responseStart: 5
    }))

    tracking.stop()
    window.dispatchEvent(new Event('load'))
    jasmine.clock().tick(1)

    expect(callback).not.toHaveBeenCalled()
  })

  ;[0, -1, NaN, Infinity, undefined, null, '120'].forEach(value => {
    it(`retries an invalid loadEventEnd (${String(value)}) and reports only once`, () => {
      const callback = jasmine.createSpy('callback')
      let entry = { loadEventEnd: value, responseStart: 0 }
      const read = jasmine.createSpy('read').and.callFake(() => entry)
      const tracking = trackNavigationTimings({}, callback, read)
      jasmine.clock().tick(201)
      expect(callback).not.toHaveBeenCalled()

      entry = { loadEventEnd: 120, responseStart: 0 }
      jasmine.clock().tick(100)
      expect(callback).toHaveBeenCalledOnceWith(jasmine.objectContaining({ loadEvent: 120 }))
      const reads = read.calls.count()
      expect(reads).toBeGreaterThan(1)
      jasmine.clock().tick(60000)
      expect(read.calls.count()).toBe(reads)
      expect(callback).toHaveBeenCalledTimes(1)
      tracking.stop()
    })
  })

  it('recovers when no navigation entry is available on the first read', () => {
    const callback = jasmine.createSpy('callback')
    const read = jasmine.createSpy('read').and.returnValues(undefined, null, { loadEventEnd: 40 })
    const tracking = trackNavigationTimings({}, callback, read)
    jasmine.clock().tick(201)
    expect(callback).toHaveBeenCalledOnceWith(jasmine.objectContaining({ loadEvent: 40 }))
    tracking.stop()
  })

  it('bounds polling for a permanently incomplete entry', () => {
    const read = jasmine.createSpy('read').and.returnValue({ loadEventEnd: 0 })
    const callback = jasmine.createSpy('callback')
    const tracking = trackNavigationTimings({}, callback, read)
    jasmine.clock().tick(60000)
    const reads = read.calls.count()
    expect(reads).toBeGreaterThan(1)
    expect(reads).toBeLessThanOrEqual(101)
    read.and.returnValue({ loadEventEnd: 40 })
    jasmine.clock().tick(60000)
    expect(read.calls.count()).toBe(reads)
    expect(callback).not.toHaveBeenCalled()
    tracking.stop()
  })

  it('cancels a pending retry when stopped', () => {
    const read = jasmine.createSpy('read').and.returnValue({ loadEventEnd: 0 })
    const callback = jasmine.createSpy('callback')
    const tracking = trackNavigationTimings({}, callback, read)
    jasmine.clock().tick(1)
    tracking.stop()
    read.and.returnValue({ loadEventEnd: 40 })
    jasmine.clock().tick(60000)
    expect(read).toHaveBeenCalledTimes(1)
    expect(callback).not.toHaveBeenCalled()
  })

  it('waits for load before starting retries', () => {
    Object.defineProperty(document, 'readyState', { configurable: true, value: 'loading' })
    const read = jasmine.createSpy('read').and.returnValues({ loadEventEnd: 0 }, { loadEventEnd: 40 })
    const callback = jasmine.createSpy('callback')
    const tracking = trackNavigationTimings({}, callback, read)
    jasmine.clock().tick(60000)
    expect(read).not.toHaveBeenCalled()
    Object.defineProperty(document, 'readyState', { configurable: true, value: 'complete' })
    window.dispatchEvent(new Event('load'))
    jasmine.clock().tick(101)
    expect(callback).toHaveBeenCalledOnceWith(jasmine.objectContaining({ loadEvent: 40 }))
    tracking.stop()
  })

  it('can complete a pending retry after a long suspension', () => {
    jasmine.clock().mockDate(new Date())
    const read = jasmine.createSpy('read').and.returnValues({ loadEventEnd: 0 }, { loadEventEnd: 40 })
    const callback = jasmine.createSpy('callback')
    const tracking = trackNavigationTimings({}, callback, read)
    jasmine.clock().tick(1)
    // Frozen/BFCache time advances the clock while the pending task is suspended.
    jasmine.clock().mockDate(new Date(Date.now() + 3600000))
    jasmine.clock().tick(100)
    expect(callback).toHaveBeenCalledOnceWith(jasmine.objectContaining({ loadEvent: 40 }))
    tracking.stop()
  })
})
