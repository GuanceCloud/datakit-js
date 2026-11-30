import {
  computeTimingsFromDeprecatedPerformanceTiming,
  getNavigationEntry
} from './performanceUtils'
import { RumPerformanceEntryType } from './performanceObservable'
import { getNavigationStart } from '@cloudcare/browser-core'
import { trackNavigationTimings } from './rumEventsCollection/view/trackNavigationTimings'

describe('performanceUtils', () => {
  let originalPerformanceObserver
  let originalGetEntriesByType
  let originalTiming

  beforeEach(() => {
    originalPerformanceObserver = window.PerformanceObserver
    originalGetEntriesByType = performance.getEntriesByType
    originalTiming = performance.timing
  })

  afterEach(() => {
    window.PerformanceObserver = originalPerformanceObserver
    performance.getEntriesByType = originalGetEntriesByType
    Object.defineProperty(performance, 'timing', {
      configurable: true,
      value: originalTiming
    })
  })

  function mockNavigationEntry(navigationEntry) {
    window.PerformanceObserver = {
      supportedEntryTypes: [RumPerformanceEntryType.NAVIGATION]
    }
    performance.getEntriesByType = jasmine
      .createSpy('getEntriesByType')
      .and.returnValue(navigationEntry ? [navigationEntry] : [])
  }

  function mockLegacyTimings() {
    const navigationStart = getNavigationStart()
    Object.defineProperty(performance, 'timing', {
      configurable: true,
      value: {
        navigationStart,
        fetchStart: navigationStart + 10,
        responseEnd: navigationStart + 200,
        domInteractive: navigationStart + 234,
        domContentLoadedEventEnd: navigationStart + 345,
        domComplete: navigationStart + 456,
        loadEventEnd: navigationStart + 567,
        secureConnectionStart: 0
      }
    })
  }

  it('should return the navigation performance entry when supported', () => {
    const navigationEntry = { entryType: RumPerformanceEntryType.NAVIGATION }

    window.PerformanceObserver = {
      supportedEntryTypes: [RumPerformanceEntryType.NAVIGATION]
    }
    performance.getEntriesByType = jasmine
      .createSpy('getEntriesByType')
      .and.returnValue([navigationEntry])

    expect(getNavigationEntry()).toBe(navigationEntry)
    expect(performance.getEntriesByType).toHaveBeenCalledWith(
      RumPerformanceEntryType.NAVIGATION
    )
  })

  it('should compute a navigation-like entry from deprecated performance timing', () => {
    window.PerformanceObserver = {
      supportedEntryTypes: []
    }
    Object.defineProperty(performance, 'timing', {
      configurable: true,
      value: {
        navigationStart: 1000,
        domComplete: 1450,
        responseEnd: 1200,
        secureConnectionStart: 0
      }
    })

    const timings = computeTimingsFromDeprecatedPerformanceTiming()
    const entry = getNavigationEntry()

    expect(entry.entryType).toBe(RumPerformanceEntryType.NAVIGATION)
    expect(entry.initiatorType).toBe('navigation')
    expect(entry.startTime).toBe(0)
    expect(entry.duration).toBe(timings.responseEnd)
    expect(entry.domComplete).toBe(timings.domComplete)
    expect(entry.responseEnd).toBe(timings.responseEnd)
    expect(entry.secureConnectionStart).toBe(0)
    expect(entry.toJSON()).toEqual(
      jasmine.objectContaining({
        entryType: RumPerformanceEntryType.NAVIGATION,
        responseEnd: timings.responseEnd
      })
    )
  })

  it('should preserve complete native navigation timings', () => {
    const navigationEntry = {
      loadEventEnd: 32,
      domComplete: 20,
      domInteractive: 12,
      domContentLoadedEventEnd: 16
    }
    mockNavigationEntry(navigationEntry)
    mockLegacyTimings()

    expect(getNavigationEntry()).toBe(navigationEntry)
  })

  it('should recover WebKit navigation DOM timings from legacy performance timing', () => {
    mockNavigationEntry({
      loadEventEnd: 32,
      domComplete: 0,
      domInteractive: 0,
      domContentLoadedEventEnd: 0
    })
    mockLegacyTimings()

    const entry = getNavigationEntry()

    expect(entry.loadEventEnd).toBe(567)
    expect(entry.domComplete).toBe(456)
    expect(entry.domInteractive).toBe(234)
    expect(entry.domContentLoadedEventEnd).toBe(345)
    expect(entry.secureConnectionStart).toBe(0)
    expect(entry.toJSON()).toEqual(
      jasmine.objectContaining({
        entryType: RumPerformanceEntryType.NAVIGATION,
        domComplete: 456,
        loadEventEnd: 567
      })
    )
  })

  it('should recover navigation timings when native DOM completion is negative', () => {
    mockNavigationEntry({ loadEventEnd: 32, domComplete: -1 })
    mockLegacyTimings()

    expect(getNavigationEntry().domComplete).toBe(456)
  })

  it('should preserve an unfinished native navigation even when legacy timings are populated', () => {
    const navigationEntry = { loadEventEnd: 0, domComplete: 0 }
    mockNavigationEntry(navigationEntry)
    mockLegacyTimings()

    expect(getNavigationEntry()).toBe(navigationEntry)
  })

  ;[
    { loadEventEnd: 0, domComplete: 0 },
    { loadEventEnd: 0, domComplete: 20 },
    { loadEventEnd: 40, domComplete: 0 },
    { loadEventEnd: 40, domComplete: 50 },
    { loadEventEnd: Infinity, domComplete: 20 },
    { loadEventEnd: NaN, domComplete: 20 },
    {}
  ].forEach((legacy, index) => {
    it(`retains native metrics when legacy timing cannot improve them (case ${index})`, () => {
      const native = { loadEventEnd: 120, domComplete: 0, responseStart: 10 }
      mockNavigationEntry(native)
      const start = getNavigationStart()
      Object.defineProperty(performance, 'timing', { configurable: true, value: {
        navigationStart: start,
        ...Object.fromEntries(Object.entries(legacy).map(([key, value]) =>
          [key, value === 0 ? 0 : start + value]))
      } })
      expect(getNavigationEntry()).toBe(native)
    })
  })

  it('retains the native entry when legacy timing is unavailable', () => {
    const native = { loadEventEnd: 120, domComplete: 0 }
    mockNavigationEntry(native)
    Object.defineProperty(performance, 'timing', { configurable: true, value: undefined })
    expect(getNavigationEntry()).toBe(native)
  })

  it('delivers the available native timing when legacy completion is zero', () => {
    mockNavigationEntry({ loadEventEnd: 120, domComplete: 0, responseStart: 0 })
    Object.defineProperty(performance, 'timing', { configurable: true, value: {
      navigationStart: getNavigationStart(), loadEventEnd: 0, domComplete: 0
    } })
    jasmine.clock().install()
    const callback = jasmine.createSpy('navigationTimings')
    const tracking = trackNavigationTimings({}, callback)
    try {
      jasmine.clock().tick(1)
      expect(callback).toHaveBeenCalledOnceWith(jasmine.objectContaining({ loadEvent: 120 }))
    } finally {
      tracking.stop()
      jasmine.clock().uninstall()
    }
  })

  it('should fall back when navigation timing is supported but no entry exists', () => {
    mockNavigationEntry()
    mockLegacyTimings()

    expect(getNavigationEntry().loadEventEnd).toBe(567)
  })

  it('should report recovered navigation timings after load', () => {
    mockNavigationEntry({ loadEventEnd: 32, domComplete: 0 })
    mockLegacyTimings()
    const callback = jasmine.createSpy('navigationTimings')
    jasmine.clock().install()
    let tracking
    try {
      tracking = trackNavigationTimings({}, callback)
      window.dispatchEvent(new Event('load'))
      jasmine.clock().tick(1)

      expect(callback).toHaveBeenCalledTimes(1)
      expect(callback).toHaveBeenCalledWith(
        jasmine.objectContaining({
          domInteractive: 234,
          domContentLoaded: 345,
          domComplete: 456,
          loadEvent: 567
        })
      )
    } finally {
      if (tracking) {
        tracking.stop()
      }
      jasmine.clock().uninstall()
    }
  })

  it('should compute relative timings only for numeric values', () => {
    Object.defineProperty(performance, 'timing', {
      configurable: true,
      value: {
        navigationStart: 500,
        fetchStart: 520,
        domInteractive: 650,
        redirectCount: '2',
        connectEnd: 0
      }
    })

    const timings = computeTimingsFromDeprecatedPerformanceTiming()

    expect(timings.redirectCount).toBeUndefined()
    expect(timings.fetchStart - timings.navigationStart).toBe(20)
    expect(timings.domInteractive - timings.navigationStart).toBe(150)
    expect(timings.connectEnd).toBe(0)
  })
})
