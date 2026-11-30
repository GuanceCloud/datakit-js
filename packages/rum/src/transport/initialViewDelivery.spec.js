import {
  createIdentityEncoder,
  clocksNow,
  LifeCycle,
  LifeCycleEventType,
  Observable,
  PageExitReason
} from '@cloudcare/browser-core'
import { startRumAssembly } from '../domain/assembly'
import { startViewContexts } from '../domain/contexts/viewContexts'
import { startViewCollection } from '../domain/rumEventsCollection/view/viewCollection'
import { startRumBatch } from './startRumBatch'

describe('initial View delivery integration', () => {
  it('should immediately send the first error-sampled View and retain the error and View for hidden', async () => {
    jasmine.clock().install()
    const originalFetch = window.fetch
    const originalPerformanceObserver = window.PerformanceObserver
    window.PerformanceObserver = undefined
    window.fetch = jasmine.createSpy('fetch').and.callFake(() => new Promise(() => {}))
    spyOn(navigator, 'sendBeacon').and.returnValue(true)
    const lifeCycle = new LifeCycle()
    const pageExitObservable = new Observable()
    const session = { id: 'error-session', isErrorSession: true, sessionHasError: false }
    const configuration = {
      rumEndpoint: 'https://example.com/v1/write/rum',
      batchBytesLimit: 16384,
      batchMessagesLimit: 50,
      flushTimeout: 30000,
      messageBytesLimit: 262144,
      sendContentTypeByJson: true,
      applicationId: 'app-1',
      sessionSampleRate: 0,
      sessionOnErrorSampleRate: 100,
      sessionReplaySampleRate: 0,
      sessionReplayOnErrorSampleRate: 0,
      defaultPrivacyLevel: 'mask',
      trackViewsManually: true,
      excludedActivityUrls: [],
      eventRateLimiterThreshold: 100
    }
    const batch = startRumBatch(configuration, lifeCycle, new Observable(), () => {},
      pageExitObservable, new Observable(), createIdentityEncoder)
    const viewContexts = startViewContexts(lifeCycle)
    let collection
    try {
      startRumAssembly(configuration, lifeCycle,
        { findTrackedSession: () => session },
        { getId: () => 'user-1' }, viewContexts,
        { findUrl: () => ({ url: 'https://example.com/checkout', path: '/checkout' }) },
        { findActionId: () => undefined, findAllActionId: () => [] },
        { get: () => ({}) }, () => ({ user: {}, context: {} }), () => {}, cb => cb({}))
      collection = startViewCollection(lifeCycle, configuration,
        { href: 'https://example.com/checkout' }, new Observable(), new Observable(),
        { findAll: () => [] }, { getReplayStats: () => undefined, isRecording: () => false },
        { name: 'Checkout' })
      expect(window.fetch).not.toHaveBeenCalled()
      session.sessionHasError = true
      lifeCycle.notify(LifeCycleEventType.RAW_RUM_EVENT_COLLECTED, {
        startTime: clocksNow().relative,
        rawRumEvent: {
          type: 'error', date: Date.now(),
          error: { id: 'error-1', message: 'Checkout failed', source: 'custom' }
        }
      })
      jasmine.clock().tick(3000)
      expect(window.fetch).toHaveBeenCalledTimes(1)
      const firstRows = JSON.parse(window.fetch.calls.first().args[1].body)
      expect(firstRows.length).toBe(1)
      expect(firstRows[0].measurement).toBe('view')
      expect(firstRows[0].fields.view_update_time).toBe(2)
      expect(firstRows[0].fields.view_error_count).toBe(1)

      pageExitObservable.notify({ reason: PageExitReason.HIDDEN })
      expect(navigator.sendBeacon).not.toHaveBeenCalled()
      expect(window.fetch).toHaveBeenCalledTimes(2)
      expect(window.fetch.calls.mostRecent().args[1].keepalive).toBeTrue()
      const exitRows = JSON.parse(window.fetch.calls.mostRecent().args[1].body)
      expect(exitRows.map(row => row.measurement)).toEqual(['error', 'view'])
      expect(exitRows[1].tags.view_id).toBe(firstRows[0].tags.view_id)
      expect(exitRows[1].fields.view_update_time).toBe(2)
    } finally {
      batch.stop()
      if (collection) collection.stop()
      viewContexts.stop()
      window.PerformanceObserver = originalPerformanceObserver
      window.fetch = originalFetch
      jasmine.clock().uninstall()
    }
  })
})
