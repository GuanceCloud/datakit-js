import {
  LifeCycle,
  LifeCycleEventType,
  RequestType,
  processedMessageByDataMap,
  withSnakeCaseKeys,
  ResourceType
} from '@cloudcare/browser-core'
import { startResourceCollection } from './resourceCollection'
import { createResourceTrackerManager } from './resourceTrackerManager'

describe('resourceCollection', () => {
  let OriginalPerformanceObserver

  class FakePerformanceObserver {
    constructor(callback) {
      this.deliver = entries => callback({ getEntries: () => entries })
      this.disconnect = jasmine.createSpy('disconnect')
      FakePerformanceObserver.instances.push(this)
    }

    observe() {}
  }

  FakePerformanceObserver.instances = []
  FakePerformanceObserver.supportedEntryTypes = ['resource']

  beforeEach(() => {
    OriginalPerformanceObserver = window.PerformanceObserver
    window.PerformanceObserver = FakePerformanceObserver
    globalThis.PerformanceObserver = FakePerformanceObserver
    FakePerformanceObserver.instances = []
  })

  afterEach(() => {
    window.PerformanceObserver = OriginalPerformanceObserver
    globalThis.PerformanceObserver = OriginalPerformanceObserver
  })

  it('should synchronously convert completed WebSockets into RUM resources', () => {
    const lifeCycle = new LifeCycle()
    const collected = jasmine.createSpy('collected')
    const collection = startResourceCollection(
      lifeCycle,
      {
        resourceUrlLimit: 1024,
        isIntakeUrl: () => false
      },
      {
        wasInPageStateDuringPeriod: () => false
      },
      {
        push: jasmine.createSpy('push')
      },
      () => {}
    )
    const webSocket = {}
    lifeCycle.subscribe(LifeCycleEventType.RAW_RUM_EVENT_COLLECTED, collected)

    lifeCycle.notify(LifeCycleEventType.WEBSOCKET_COMPLETED, {
      webSocket,
      connectionId: 'connection-1',
      url: 'wss://example.com/rooms/42?token=masked',
      protocol: 'chat.v1',
      startClocks: { relative: 10, timeStamp: 1000 },
      endClocks: { relative: 80, timeStamp: 1060 },
      startViewId: 'view-a',
      endViewId: 'view-b',
      endViewPath: '/end',
      messagesIn: { count: 2, size: 16 },
      messagesOut: { count: 1, size: 4 },
      firstMessageInOffset: 5,
      firstMessageOutOffset: 6,
      lastMessageInAt: 1050,
      longestInboundSilence: 20,
      inboundIdleDurationBeforeClose: 10,
      bufferedAmountMax: 8,
      closeCode: 1000,
      closeReason: 'done',
      wasClean: true,
      handshakeSucceeded: true,
      trackingEndReason: 'close_event',
      setupDuration: 4
    })

    expect(collected).toHaveBeenCalledTimes(1)
    expect(collected.calls.mostRecent().args[0]).toEqual(
      jasmine.objectContaining({
        startTime: 10,
        rawRumEvent: jasmine.objectContaining({
          date: 1000,
          type: 'resource',
          resource: jasmine.objectContaining({
            type: ResourceType.WEBSOCKET,
            url: 'wss://example.com/rooms/42?token=masked',
            urlHost: 'example.com',
            urlPath: '/rooms/42',
            urlPathGroup: '/rooms/?',
            duration: 60000000,
            websocket: {
              connectionId: 'connection-1',
              handshakeSucceeded: true,
              startTime: 1000,
              endTime: 1060,
              startViewId: 'view-a',
              endViewId: 'view-b',
              endViewPath: '/end',
              trackingEndReason: 'close_event',
              closeCode: 1000,
              closeReason: 'done',
              wasClean: true,
              messagesIn: { count: 2, size: 16 },
              messagesOut: { count: 1, size: 4 },
              timeToFirstMessageIn: 5000000,
              timeToFirstMessageOut: 6000000,
              lastMessageInAt: 1050,
              longestInboundSilence: 20000000,
              inboundIdleDurationBeforeClose: 10000000,
              bufferedAmountMax: 8,
              protocol: 'chat.v1',
              setupDuration: 4000000
            }
          })
        }),
        domainContext: {
          isWebSocket: true,
          webSocket
        }
      })
    )

    collection.stop()
  })

  it('should delay tracked request resources until finishResource is called', () => {
    const lifeCycle = new LifeCycle()
    const collected = jasmine.createSpy('collected')
    const resourceTrackerManager = createResourceTrackerManager()
    startResourceCollection(
      lifeCycle,
      {
        resourceUrlLimit: 1024,
        isIntakeUrl: () => false
      },
      {
        wasInPageStateDuringPeriod: () => false
      },
      {
        push: (task) => task()
      },
      () => {},
      resourceTrackerManager
    )

    lifeCycle.subscribe(LifeCycleEventType.RAW_RUM_EVENT_COLLECTED, collected)

    const resourceId = resourceTrackerManager.createTrackerId()
    resourceTrackerManager.setResourceContext(resourceId, {
      order_id: '123'
    })

    lifeCycle.notify(LifeCycleEventType.REQUEST_COMPLETED, {
      url: 'https://example.com/api/orders?x=1',
      method: 'POST',
      status: 204,
      type: RequestType.FETCH,
      duration: 12,
      startClocks: {
        relative: 100,
        timeStamp: 200
      },
      requestHeaderContexts: {
        'x-rum-resource-id': resourceId
      }
    })

    expect(collected).not.toHaveBeenCalled()
    expect(resourceTrackerManager.getResource(resourceId)).toEqual(
      jasmine.objectContaining({
        trackerId: resourceId,
        status: 'request_collected',
        context: {
          order_id: '123'
        },
        resource: jasmine.objectContaining({
          method: 'POST',
          status: 204
        })
      })
    )

    resourceTrackerManager.appendResourceContext(resourceId, {
      result: 'success'
    })
    resourceTrackerManager.finishResource(resourceId)

    expect(collected).toHaveBeenCalledTimes(1)
    expect(collected.calls.mostRecent().args[0]).toEqual(
      jasmine.objectContaining({
        customerContext: {
          order_id: '123',
          result: 'success'
        },
        rawRumEvent: jasmine.objectContaining({
          type: 'resource'
        })
      })
    )
  })

  it('should timeout flush tracked resources when finishResource is not called', () => {
    jasmine.clock().install()
    const lifeCycle = new LifeCycle()
    const collected = jasmine.createSpy('collected')
    const resourceTrackerManager = createResourceTrackerManager()
    startResourceCollection(
      lifeCycle,
      {
        resourceUrlLimit: 1024,
        isIntakeUrl: () => false
      },
      {
        wasInPageStateDuringPeriod: () => false
      },
      {
        push: (task) => task()
      },
      () => {},
      resourceTrackerManager
    )

    lifeCycle.subscribe(LifeCycleEventType.RAW_RUM_EVENT_COLLECTED, collected)

    const resourceId = resourceTrackerManager.createTrackerId()
    lifeCycle.notify(LifeCycleEventType.REQUEST_COMPLETED, {
      url: 'https://example.com/api/orders?x=1',
      method: 'GET',
      status: 200,
      type: RequestType.XHR,
      duration: 12,
      startClocks: {
        relative: 100,
        timeStamp: 200
      },
      requestHeaderContexts: {
        'x-rum-resource-id': resourceId
      }
    })

    expect(collected).not.toHaveBeenCalled()

    jasmine.clock().tick(30000)

    expect(collected).toHaveBeenCalledTimes(1)
    expect(resourceTrackerManager.getResource(resourceId)).toEqual(
      jasmine.objectContaining({
        status: 'timeout_flushed'
      })
    )
    jasmine.clock().uninstall()
  })

  it('should flush tracked resources when finishResource is called before request completion', () => {
    const lifeCycle = new LifeCycle()
    const collected = jasmine.createSpy('collected')
    const resourceTrackerManager = createResourceTrackerManager()
    startResourceCollection(
      lifeCycle,
      {
        resourceUrlLimit: 1024,
        isIntakeUrl: () => false
      },
      {
        wasInPageStateDuringPeriod: () => false
      },
      {
        push: (task) => task()
      },
      () => {},
      resourceTrackerManager
    )

    lifeCycle.subscribe(LifeCycleEventType.RAW_RUM_EVENT_COLLECTED, collected)

    const resourceId = resourceTrackerManager.createTrackerId()
    resourceTrackerManager.setResourceContext(resourceId, {
      order_id: 'finish-before-complete'
    })
    resourceTrackerManager.finishResource(resourceId)

    lifeCycle.notify(LifeCycleEventType.REQUEST_COMPLETED, {
      url: 'https://example.com/api/orders?finish=before',
      method: 'GET',
      status: 200,
      type: RequestType.XHR,
      duration: 12,
      startClocks: {
        relative: 100,
        timeStamp: 200
      },
      requestHeaderContexts: {
        'x-rum-resource-id': resourceId
      }
    })

    expect(collected).toHaveBeenCalledTimes(1)
    expect(collected.calls.mostRecent().args[0]).toEqual(
      jasmine.objectContaining({
        customerContext: {
          order_id: 'finish-before-complete'
        }
      })
    )
    expect(resourceTrackerManager.getResource(resourceId)).toEqual(
      jasmine.objectContaining({
        status: 'flushed'
      })
    )
  })

  it('should continue processing later resources when a RAW_RUM_EVENT_COLLECTED subscriber throws', () => {
    const lifeCycle = new LifeCycle()
    const crashingSubscriber = jasmine
      .createSpy('crashingSubscriber')
      .and.callFake(() => {
        throw new Error('subscriber boom')
      })
    const collected = jasmine.createSpy('collected')

    startResourceCollection(
      lifeCycle,
      {
        resourceUrlLimit: 1024,
        isIntakeUrl: () => false
      },
      {
        wasInPageStateDuringPeriod: () => false
      },
      {
        push: (task) => task()
      },
      () => {}
    )

    lifeCycle.subscribe(LifeCycleEventType.RAW_RUM_EVENT_COLLECTED, collected)
    lifeCycle.subscribe(
      LifeCycleEventType.RAW_RUM_EVENT_COLLECTED,
      crashingSubscriber
    )

    expect(() => {
      lifeCycle.notify(LifeCycleEventType.REQUEST_COMPLETED, {
        url: 'https://example.com/a.js',
        method: 'GET',
        status: 200,
        type: RequestType.FETCH,
        duration: 12,
        startClocks: {
          relative: 100,
          timeStamp: 200
        }
      })
    }).not.toThrow()

    expect(() => {
      lifeCycle.notify(LifeCycleEventType.REQUEST_COMPLETED, {
        url: 'https://example.com/b.js',
        method: 'GET',
        status: 200,
        type: RequestType.FETCH,
        duration: 12,
        startClocks: {
          relative: 130,
          timeStamp: 230
        }
      })
    }).not.toThrow()

    expect(crashingSubscriber).toHaveBeenCalledTimes(2)
    expect(collected).toHaveBeenCalledTimes(2)
  })

  it('should match tracked xhr requests with mixed-case resource tracker headers', () => {
    const lifeCycle = new LifeCycle()
    const collected = jasmine.createSpy('collected')
    const resourceTrackerManager = createResourceTrackerManager()
    startResourceCollection(
      lifeCycle,
      {
        resourceUrlLimit: 1024,
        isIntakeUrl: () => false
      },
      {
        wasInPageStateDuringPeriod: () => false
      },
      {
        push: (task) => task()
      },
      () => {},
      resourceTrackerManager
    )

    lifeCycle.subscribe(LifeCycleEventType.RAW_RUM_EVENT_COLLECTED, collected)

    const resourceId = resourceTrackerManager.createTrackerId()
    resourceTrackerManager.setResourceContext(resourceId, {
      request_type: 'xhr'
    })

    lifeCycle.notify(LifeCycleEventType.REQUEST_COMPLETED, {
      url: 'https://example.com/api/orders?xhr=1',
      method: 'GET',
      status: 200,
      type: RequestType.XHR,
      duration: 12,
      startClocks: {
        relative: 100,
        timeStamp: 200
      },
      requestHeaderContexts: {
        'X-RUM-RESOURCE-ID': resourceId
      }
    })

    expect(collected).not.toHaveBeenCalled()
    resourceTrackerManager.finishResource(resourceId)
    expect(collected).toHaveBeenCalledTimes(1)
    expect(resourceTrackerManager.getResource(resourceId)).toEqual(
      jasmine.objectContaining({
        status: 'flushed',
        context: {
          request_type: 'xhr'
        }
      })
    )
  })

  it('should collect completed requests into raw resource events', () => {
    const lifeCycle = new LifeCycle()
    const collected = jasmine.createSpy('collected')
    startResourceCollection(
      lifeCycle,
      {
        resourceUrlLimit: 1024,
        isIntakeUrl: () => false
      },
      {
        wasInPageStateDuringPeriod: () => false
      },
      {
        push: (task) => task()
      },
      () => {}
    )

    lifeCycle.subscribe(LifeCycleEventType.RAW_RUM_EVENT_COLLECTED, collected)
    lifeCycle.notify(LifeCycleEventType.REQUEST_COMPLETED, {
      url: 'https://example.com/api/orders?x=1',
      method: 'POST',
      status: 204,
      type: RequestType.FETCH,
      duration: 12,
      startClocks: {
        relative: 100,
        timeStamp: 200
      },
      traceId: 'trace-id',
      spanId: 'span-id',
      traceSampled: true,
      visitorId: 'p11111111111111111111111111111111'
    })

    const event = collected.calls.mostRecent().args[0]
    expect(event.rawRumEvent.type).toBe('resource')
    expect(event.rawRumEvent.resource.type).toBe(ResourceType.FETCH)
    expect(event.rawRumEvent.resource.method).toBe('POST')
    expect(event.rawRumEvent.resource.status).toBe(204)
    expect(event.rawRumEvent._gc).toEqual({
      traceId: 'trace-id',
      spanId: 'span-id'
    })
    expect(event.rawRumEvent.context).toEqual({
      visitor_id: 'p11111111111111111111111111111111'
    })
  })

  it('should preserve trace metadata for tracked requests after finishResource', () => {
    const lifeCycle = new LifeCycle()
    const collected = jasmine.createSpy('collected')
    const resourceTrackerManager = createResourceTrackerManager()
    startResourceCollection(
      lifeCycle,
      {
        resourceUrlLimit: 1024,
        isIntakeUrl: () => false
      },
      {
        wasInPageStateDuringPeriod: () => false
      },
      {
        push: (task) => task()
      },
      () => {},
      resourceTrackerManager
    )

    lifeCycle.subscribe(LifeCycleEventType.RAW_RUM_EVENT_COLLECTED, collected)

    const resourceId = resourceTrackerManager.createTrackerId()
    resourceTrackerManager.setResourceContext(resourceId, {
      trace_expected: 'true'
    })

    lifeCycle.notify(LifeCycleEventType.REQUEST_COMPLETED, {
      url: 'https://example.com/api/traced',
      method: 'POST',
      status: 202,
      type: RequestType.FETCH,
      duration: 12,
      startClocks: {
        relative: 100,
        timeStamp: 200
      },
      traceId: 'tracked-trace-id',
      spanId: 'tracked-span-id',
      traceSampled: true,
      visitorId: 'p22222222222222222222222222222222',
      requestHeaderContexts: {
        'x-rum-resource-id': resourceId
      }
    })

    expect(collected).not.toHaveBeenCalled()
    resourceTrackerManager.finishResource(resourceId)

    expect(collected).toHaveBeenCalledTimes(1)
    expect(collected.calls.mostRecent().args[0]).toEqual(
      jasmine.objectContaining({
        customerContext: {
          trace_expected: 'true'
        },
        rawRumEvent: jasmine.objectContaining({
          _gc: {
            traceId: 'tracked-trace-id',
            spanId: 'tracked-span-id'
          },
          context: {
            visitor_id: 'p22222222222222222222222222222222'
          }
        })
      })
    )
  })

  it('should fall back to the normal resource path when the tracker id is missing', () => {
    const lifeCycle = new LifeCycle()
    const collected = jasmine.createSpy('collected')
    const resourceTrackerManager = createResourceTrackerManager()
    startResourceCollection(
      lifeCycle,
      {
        resourceUrlLimit: 1024,
        isIntakeUrl: () => false
      },
      {
        wasInPageStateDuringPeriod: () => false
      },
      {
        push: (task) => task()
      },
      () => {},
      resourceTrackerManager
    )

    lifeCycle.subscribe(LifeCycleEventType.RAW_RUM_EVENT_COLLECTED, collected)
    lifeCycle.notify(LifeCycleEventType.REQUEST_COMPLETED, {
      url: 'https://example.com/api/missing-tracker',
      method: 'GET',
      status: 200,
      type: RequestType.XHR,
      duration: 12,
      startClocks: {
        relative: 100,
        timeStamp: 200
      },
      requestHeaderContexts: {
        'x-rum-resource-id': 'unknown-tracker-id'
      }
    })

    expect(collected).toHaveBeenCalledTimes(1)
    expect(collected.calls.mostRecent().args[0]).toEqual(
      jasmine.objectContaining({
        rawRumEvent: jasmine.objectContaining({
          type: 'resource',
          resource: jasmine.objectContaining({
            method: 'GET',
            status: 200
          })
        })
      })
    )
  })

  it('should downgrade the second request to the normal path when the same tracker id is reused', () => {
    const lifeCycle = new LifeCycle()
    const collected = jasmine.createSpy('collected')
    const resourceTrackerManager = createResourceTrackerManager()
    startResourceCollection(
      lifeCycle,
      {
        resourceUrlLimit: 1024,
        isIntakeUrl: () => false
      },
      {
        wasInPageStateDuringPeriod: () => false
      },
      {
        push: (task) => task()
      },
      () => {},
      resourceTrackerManager
    )

    lifeCycle.subscribe(LifeCycleEventType.RAW_RUM_EVENT_COLLECTED, collected)

    const resourceId = resourceTrackerManager.createTrackerId()
    resourceTrackerManager.setResourceContext(resourceId, {
      order_id: 'single-use'
    })

    lifeCycle.notify(LifeCycleEventType.REQUEST_COMPLETED, {
      url: 'https://example.com/api/first',
      method: 'GET',
      status: 200,
      type: RequestType.FETCH,
      duration: 12,
      startClocks: {
        relative: 100,
        timeStamp: 200
      },
      requestHeaderContexts: {
        'x-rum-resource-id': resourceId
      }
    })

    expect(collected).not.toHaveBeenCalled()

    lifeCycle.notify(LifeCycleEventType.REQUEST_COMPLETED, {
      url: 'https://example.com/api/second',
      method: 'POST',
      status: 201,
      type: RequestType.XHR,
      duration: 12,
      startClocks: {
        relative: 120,
        timeStamp: 220
      },
      requestHeaderContexts: {
        'x-rum-resource-id': resourceId
      }
    })

    expect(collected).toHaveBeenCalledTimes(1)
    expect(collected.calls.mostRecent().args[0]).toEqual(
      jasmine.objectContaining({
        rawRumEvent: jasmine.objectContaining({
          resource: jasmine.objectContaining({
            method: 'POST',
            status: 201
          })
        })
      })
    )

    resourceTrackerManager.finishResource(resourceId)

    expect(collected).toHaveBeenCalledTimes(2)
    expect(collected.calls.argsFor(1)[0]).toEqual(
      jasmine.objectContaining({
        customerContext: {
          order_id: 'single-use'
        },
        rawRumEvent: jasmine.objectContaining({
          resource: jasmine.objectContaining({
            method: 'GET',
            status: 200
          })
        })
      })
    )
  })

  it('should use request clocks when no matching performance timing exists', () => {
    const lifeCycle = new LifeCycle()
    const collected = jasmine.createSpy('collected')
    const originalGetEntriesByName = performance.getEntriesByName
    performance.getEntriesByName = jasmine
      .createSpy('getEntriesByName')
      .and.returnValue([])

    startResourceCollection(
      lifeCycle,
      {
        resourceUrlLimit: 1024,
        isIntakeUrl: () => false
      },
      {
        wasInPageStateDuringPeriod: () => false
      },
      {
        push: (task) => task()
      },
      () => {}
    )

    lifeCycle.subscribe(LifeCycleEventType.RAW_RUM_EVENT_COLLECTED, collected)
    lifeCycle.notify(LifeCycleEventType.REQUEST_COMPLETED, {
      url: 'https://example.com/api/fallback',
      method: 'GET',
      status: 200,
      type: RequestType.XHR,
      duration: 12,
      startClocks: {
        relative: 44,
        timeStamp: 55
      }
    })

    const event = collected.calls.mostRecent().args[0]
    expect(event.startTime).toBe(44)
    expect(event.rawRumEvent.date).toBe(55)
    expect(event.domainContext.performanceEntry).toBeUndefined()

    performance.getEntriesByName = originalGetEntriesByName
  })

  it('should add custom resources and preserve saved context', () => {
    const lifeCycle = new LifeCycle()
    const collected = jasmine.createSpy('collected')
    const collection = startResourceCollection(
      lifeCycle,
      {
        resourceUrlLimit: 1024,
        isIntakeUrl: () => false
      },
      {
        wasInPageStateDuringPeriod: () => false
      },
      {
        push: (task) => task()
      },
      () => {}
    )

    lifeCycle.subscribe(LifeCycleEventType.RAW_RUM_EVENT_COLLECTED, collected)
    collection.addResource(
      {
        type: ResourceType.OTHER,
        startClocks: {
          relative: 5,
          timeStamp: 6
        },
        context: { source: 'manual' }
      },
      { view: { id: 'view-1' } }
    )

    const event = collected.calls.mostRecent().args[0]
    expect(event.savedCommonContext).toEqual({ view: { id: 'view-1' } })
    expect(event.customerContext).toEqual({ source: 'manual' })
    expect(event.rawRumEvent.resource.type).toBe(ResourceType.OTHER)
  })

  it('should collect the initial document resource timing and stop the performance observer', () => {
    const lifeCycle = new LifeCycle()
    const collected = jasmine.createSpy('collected')
    lifeCycle.subscribe(LifeCycleEventType.RAW_RUM_EVENT_COLLECTED, collected)
    const collection = startResourceCollection(
      lifeCycle,
      {
        resourceUrlLimit: 1024,
        isIntakeUrl: () => false
      },
      {
        wasInPageStateDuringPeriod: () => false
      },
      {
        push: (task) => task()
      },
      (_configuration, callback) => {
        callback({
          name: 'https://example.com/index.html',
          entryType: 'resource',
          initiatorType: 'initial_document',
          startTime: 0,
          duration: 10,
          responseStatus: 200,
          deliveryType: '',
          nextHopProtocol: 'h2',
          decodedBodySize: 1,
          encodedBodySize: 1,
          transferSize: 1,
          fetchStart: 0,
          domainLookupStart: 0,
          domainLookupEnd: 0,
          connectStart: 0,
          connectEnd: 0,
          requestStart: 1,
          responseStart: 5,
          responseEnd: 10
        })
      }
    )

    expect(collected).toHaveBeenCalled()
    expect(collected.calls.mostRecent().args[0].rawRumEvent.resource.type).toBe(
      ResourceType.DOCUMENT
    )

    collection.stop()
    expect(FakePerformanceObserver.instances[0].disconnect).toHaveBeenCalled()
  })

  it('should omit request duration when the request overlaps a frozen page state', () => {
    const lifeCycle = new LifeCycle()
    const collected = jasmine.createSpy('collected')
    startResourceCollection(
      lifeCycle,
      {
        resourceUrlLimit: 1024,
        isIntakeUrl: () => false
      },
      {
        wasInPageStateDuringPeriod: () => true
      },
      {
        push: (task) => task()
      },
      () => {}
    )

    lifeCycle.subscribe(LifeCycleEventType.RAW_RUM_EVENT_COLLECTED, collected)
    lifeCycle.notify(LifeCycleEventType.REQUEST_COMPLETED, {
      url: 'https://example.com/api/frozen',
      method: 'GET',
      status: 200,
      type: RequestType.XHR,
      duration: 45,
      startClocks: {
        relative: 10,
        timeStamp: 20
      }
    })

    const event = collected.calls.mostRecent().args[0]
    expect(event.rawRumEvent.resource.duration).toBeUndefined()
    expect(event.rawRumEvent.resource.type).toBe(ResourceType.XHR)
  })

  it('should discard zero response status for performance resource entries', () => {
    const lifeCycle = new LifeCycle()
    const collected = jasmine.createSpy('collected')
    lifeCycle.subscribe(LifeCycleEventType.RAW_RUM_EVENT_COLLECTED, collected)

    startResourceCollection(
      lifeCycle,
      {
        resourceUrlLimit: 1024,
        isIntakeUrl: () => false
      },
      {
        wasInPageStateDuringPeriod: () => false
      },
      {
        push: (task) => task()
      },
      (_configuration, callback) => {
        callback({
          name: 'https://static.example.com/app.css',
          entryType: 'resource',
          initiatorType: 'link',
          startTime: 0,
          duration: 10,
          responseStatus: 0,
          deliveryType: '',
          nextHopProtocol: '',
          decodedBodySize: 1,
          encodedBodySize: 1,
          transferSize: 0,
          fetchStart: 0,
          domainLookupStart: 0,
          domainLookupEnd: 0,
          connectStart: 0,
          connectEnd: 0,
          requestStart: 1,
          responseStart: 5,
          responseEnd: 10
        })
      }
    )

    const event = collected.calls.mostRecent().args[0]
    expect(event.rawRumEvent.resource.status).toBeUndefined()
    expect(event.rawRumEvent.resource.statusGroup).toBeUndefined()
    expect(event.rawRumEvent.resource.protocol).toBeUndefined()
  })

  it("should normalize empty deliveryType to 'other' for performance resource entries", () => {
    const lifeCycle = new LifeCycle()
    const collected = jasmine.createSpy('collected')
    lifeCycle.subscribe(LifeCycleEventType.RAW_RUM_EVENT_COLLECTED, collected)

    startResourceCollection(
      lifeCycle,
      {
        resourceUrlLimit: 1024,
        isIntakeUrl: () => false
      },
      {
        wasInPageStateDuringPeriod: () => false
      },
      {
        push: (task) => task()
      },
      (_configuration, callback) => {
        callback({
          name: 'https://static.example.com/app.css',
          entryType: 'resource',
          initiatorType: 'link',
          startTime: 0,
          duration: 10,
          responseStatus: 200,
          deliveryType: '',
          nextHopProtocol: 'h2',
          decodedBodySize: 1,
          encodedBodySize: 1,
          transferSize: 1,
          fetchStart: 0,
          domainLookupStart: 0,
          domainLookupEnd: 0,
          connectStart: 0,
          connectEnd: 0,
          requestStart: 1,
          responseStart: 5,
          responseEnd: 10
        })
      }
    )

    const event = collected.calls.mostRecent().args[0]
    expect(event.rawRumEvent.resource.deliveryType).toBe('other')
    expect(event.rawRumEvent.resource.protocol).toBe('h2')
  })

  it('should attach trace identifiers coming from performance resource entries', () => {
    const lifeCycle = new LifeCycle()
    const collected = jasmine.createSpy('collected')
    lifeCycle.subscribe(LifeCycleEventType.RAW_RUM_EVENT_COLLECTED, collected)

    startResourceCollection(
      lifeCycle,
      {
        resourceUrlLimit: 1024,
        isIntakeUrl: () => false
      },
      {
        wasInPageStateDuringPeriod: () => false
      },
      {
        push: (task) => task()
      },
      (_configuration, callback) => {
        callback({
          name: 'https://static.example.com/app.js',
          entryType: 'resource',
          initiatorType: 'script',
          startTime: 0,
          duration: 10,
          responseStatus: 200,
          deliveryType: 'cache',
          nextHopProtocol: 'h2',
          decodedBodySize: 1,
          encodedBodySize: 1,
          transferSize: 1,
          traceId: 'entry-trace-id',
          fetchStart: 0,
          domainLookupStart: 0,
          domainLookupEnd: 0,
          connectStart: 0,
          connectEnd: 0,
          requestStart: 1,
          responseStart: 5,
          responseEnd: 10
        })
      }
    )

    const event = collected.calls.mostRecent().args[0]
    expect(event.rawRumEvent._gc).toEqual({ traceId: 'entry-trace-id' })
  })

  it('should keep the original performance entry in domain context for resource timings', () => {
    const lifeCycle = new LifeCycle()
    const collected = jasmine.createSpy('collected')
    const entry = {
      name: 'https://static.example.com/app.js',
      entryType: 'resource',
      initiatorType: 'script',
      startTime: 0,
      duration: 10,
      responseStatus: 204,
      deliveryType: 'cache',
      nextHopProtocol: 'h2',
      decodedBodySize: 1,
      encodedBodySize: 1,
      transferSize: 1,
      fetchStart: 0,
      domainLookupStart: 0,
      domainLookupEnd: 0,
      connectStart: 0,
      connectEnd: 0,
      requestStart: 1,
      responseStart: 5,
      responseEnd: 10
    }
    lifeCycle.subscribe(LifeCycleEventType.RAW_RUM_EVENT_COLLECTED, collected)

    startResourceCollection(
      lifeCycle,
      {
        resourceUrlLimit: 1024,
        isIntakeUrl: () => false
      },
      {
        wasInPageStateDuringPeriod: () => false
      },
      {
        push: (task) => task()
      },
      (_configuration, callback) => {
        callback(entry)
      }
    )

    const event = collected.calls.mostRecent().args[0]
    expect(event.domainContext.performanceEntry).toBe(entry)
    expect(event.rawRumEvent.resource.statusGroup).toBe('2xx')
  })

  it('should keep non-success response status groups for performance resource entries', () => {
    const lifeCycle = new LifeCycle()
    const collected = jasmine.createSpy('collected')
    const entry = {
      name: 'https://static.example.com/missing.css',
      entryType: 'resource',
      initiatorType: 'link',
      startTime: 0,
      duration: 10,
      responseStatus: 404,
      deliveryType: 'cache',
      nextHopProtocol: 'h2',
      decodedBodySize: 1,
      encodedBodySize: 1,
      transferSize: 1,
      fetchStart: 0,
      domainLookupStart: 0,
      domainLookupEnd: 0,
      connectStart: 0,
      connectEnd: 0,
      requestStart: 1,
      responseStart: 5,
      responseEnd: 10
    }
    lifeCycle.subscribe(LifeCycleEventType.RAW_RUM_EVENT_COLLECTED, collected)

    startResourceCollection(
      lifeCycle,
      {
        resourceUrlLimit: 1024,
        isIntakeUrl: () => false
      },
      {
        wasInPageStateDuringPeriod: () => false
      },
      {
        push: (task) => task()
      },
      (_configuration, callback) => {
        callback(entry)
      }
    )

    const event = collected.calls.mostRecent().args[0]
    expect(event.rawRumEvent.resource.status).toBe(404)
    expect(event.rawRumEvent.resource.statusGroup).toBe('4xx')
  })

  it('should not attach tracing metadata for performance resource entries without a trace id', () => {
    const lifeCycle = new LifeCycle()
    const collected = jasmine.createSpy('collected')
    lifeCycle.subscribe(LifeCycleEventType.RAW_RUM_EVENT_COLLECTED, collected)

    startResourceCollection(
      lifeCycle,
      {
        resourceUrlLimit: 1024,
        isIntakeUrl: () => false
      },
      {
        wasInPageStateDuringPeriod: () => false
      },
      {
        push: (task) => task()
      },
      (_configuration, callback) => {
        callback({
          name: 'https://static.example.com/app.js',
          entryType: 'resource',
          initiatorType: 'script',
          startTime: 0,
          duration: 10,
          responseStatus: 200,
          deliveryType: 'cache',
          nextHopProtocol: 'h2',
          decodedBodySize: 1,
          encodedBodySize: 1,
          transferSize: 1,
          fetchStart: 0,
          domainLookupStart: 0,
          domainLookupEnd: 0,
          connectStart: 0,
          connectEnd: 0,
          requestStart: 1,
          responseStart: 5,
          responseEnd: 10
        })
      }
    )

    const event = collected.calls.mostRecent().args[0]
    expect(event.rawRumEvent._gc).toBeUndefined()
  })

  it('should add custom resources without a customer context when none is provided', () => {
    const lifeCycle = new LifeCycle()
    const collected = jasmine.createSpy('collected')
    const collection = startResourceCollection(
      lifeCycle,
      {
        resourceUrlLimit: 1024,
        isIntakeUrl: () => false
      },
      {
        wasInPageStateDuringPeriod: () => false
      },
      {
        push: (task) => task()
      },
      () => {}
    )

    lifeCycle.subscribe(LifeCycleEventType.RAW_RUM_EVENT_COLLECTED, collected)
    collection.addResource({
      type: ResourceType.OTHER,
      startClocks: {
        relative: 7,
        timeStamp: 8
      }
    })

    const event = collected.calls.mostRecent().args[0]
    expect(event.customerContext).toBeUndefined()
    expect(event.rawRumEvent.resource.type).toBe(ResourceType.OTHER)
  })

  it('should keep the original custom resource in domain context', () => {
    const lifeCycle = new LifeCycle()
    const collected = jasmine.createSpy('collected')
    const collection = startResourceCollection(
      lifeCycle,
      {
        resourceUrlLimit: 1024,
        isIntakeUrl: () => false
      },
      {
        wasInPageStateDuringPeriod: () => false
      },
      {
        push: (task) => task()
      },
      () => {}
    )
    const resource = {
      type: ResourceType.OTHER,
      startClocks: {
        relative: 17,
        timeStamp: 18
      }
    }

    lifeCycle.subscribe(LifeCycleEventType.RAW_RUM_EVENT_COLLECTED, collected)
    collection.addResource(resource)

    const event = collected.calls.mostRecent().args[0]
    expect(event.startTime).toBe(17)
    expect(event.domainContext.resource).toBe(resource)
  })

  it('should use custom resource clocks for the emitted event date', () => {
    const lifeCycle = new LifeCycle()
    const collected = jasmine.createSpy('collected')
    const collection = startResourceCollection(
      lifeCycle,
      {
        resourceUrlLimit: 1024,
        isIntakeUrl: () => false
      },
      {
        wasInPageStateDuringPeriod: () => false
      },
      {
        push: (task) => task()
      },
      () => {}
    )

    lifeCycle.subscribe(LifeCycleEventType.RAW_RUM_EVENT_COLLECTED, collected)
    collection.addResource(
      {
        type: ResourceType.OTHER,
        startClocks: {
          relative: 70,
          timeStamp: 80
        }
      },
      {}
    )

    const event = collected.calls.mostRecent().args[0]
    expect(event.startTime).toBe(70)
    expect(event.rawRumEvent.date).toBe(80)
    expect(event.savedCommonContext).toEqual({})
  })

  it('should keep savedCommonContext undefined for custom resources when none is provided', () => {
    const lifeCycle = new LifeCycle()
    const collected = jasmine.createSpy('collected')
    const collection = startResourceCollection(
      lifeCycle,
      {
        resourceUrlLimit: 1024,
        isIntakeUrl: () => false
      },
      {
        wasInPageStateDuringPeriod: () => false
      },
      {
        push: (task) => task()
      },
      () => {}
    )

    lifeCycle.subscribe(LifeCycleEventType.RAW_RUM_EVENT_COLLECTED, collected)
    collection.addResource({
      type: ResourceType.OTHER,
      startClocks: {
        relative: 81,
        timeStamp: 82
      }
    })

    const event = collected.calls.mostRecent().args[0]
    expect(event.savedCommonContext).toBeUndefined()
    expect(event.domainContext.resource.context).toBeUndefined()
  })

  it('should not attach tracing metadata when the request was not sampled', () => {
    const lifeCycle = new LifeCycle()
    const collected = jasmine.createSpy('collected')
    startResourceCollection(
      lifeCycle,
      {
        resourceUrlLimit: 1024,
        isIntakeUrl: () => false
      },
      {
        wasInPageStateDuringPeriod: () => false
      },
      {
        push: (task) => task()
      },
      () => {}
    )

    lifeCycle.subscribe(LifeCycleEventType.RAW_RUM_EVENT_COLLECTED, collected)
    lifeCycle.notify(LifeCycleEventType.REQUEST_COMPLETED, {
      url: 'https://example.com/api/orders',
      method: 'GET',
      status: 200,
      type: RequestType.FETCH,
      duration: 10,
      startClocks: {
        relative: 50,
        timeStamp: 60
      },
      traceId: 'trace-id',
      spanId: 'span-id',
      traceSampled: false
    })

    const event = collected.calls.mostRecent().args[0]
    expect(event.rawRumEvent._gc).toBeUndefined()
  })

  it('should not attach tracing metadata when a sampled request is missing span identifiers', () => {
    const lifeCycle = new LifeCycle()
    const collected = jasmine.createSpy('collected')
    startResourceCollection(
      lifeCycle,
      {
        resourceUrlLimit: 1024,
        isIntakeUrl: () => false
      },
      {
        wasInPageStateDuringPeriod: () => false
      },
      {
        push: (task) => task()
      },
      () => {}
    )

    lifeCycle.subscribe(LifeCycleEventType.RAW_RUM_EVENT_COLLECTED, collected)
    lifeCycle.notify(LifeCycleEventType.REQUEST_COMPLETED, {
      url: 'https://example.com/api/orders',
      method: 'GET',
      status: 200,
      type: RequestType.FETCH,
      duration: 10,
      startClocks: {
        relative: 50,
        timeStamp: 60
      },
      traceId: 'trace-id',
      traceSampled: true
    })

    const event = collected.calls.mostRecent().args[0]
    expect(event.rawRumEvent._gc).toBeUndefined()
  })

  it('should not attach tracing metadata when a sampled request is missing a trace id', () => {
    const lifeCycle = new LifeCycle()
    const collected = jasmine.createSpy('collected')
    startResourceCollection(
      lifeCycle,
      {
        resourceUrlLimit: 1024,
        isIntakeUrl: () => false
      },
      {
        wasInPageStateDuringPeriod: () => false
      },
      {
        push: (task) => task()
      },
      () => {}
    )

    lifeCycle.subscribe(LifeCycleEventType.RAW_RUM_EVENT_COLLECTED, collected)
    lifeCycle.notify(LifeCycleEventType.REQUEST_COMPLETED, {
      url: 'https://example.com/api/orders',
      method: 'GET',
      status: 200,
      type: RequestType.FETCH,
      duration: 10,
      startClocks: {
        relative: 50,
        timeStamp: 60
      },
      spanId: 'span-id',
      traceSampled: true
    })

    const event = collected.calls.mostRecent().args[0]
    expect(event.rawRumEvent._gc).toBeUndefined()
  })

  for (const serialization of ['complete', 'partial', 'throws', 'unavailable']) {
    it('preserves the complete Fetch intake schema with ' + serialization + ' Timing.toJSON', () => {
      const url = 'https://example.org/orders/42?fixture=field'
      const entry = {
        name: url, entryType: 'resource', initiatorType: 'fetch',
        startTime: 10, duration: 40, redirectStart: 10, redirectEnd: 12, fetchStart: 12,
        domainLookupStart: 13, domainLookupEnd: 15, connectStart: 15, secureConnectionStart: 16,
        connectEnd: 19, requestStart: 20, responseStart: 25, responseEnd: 50,
        responseStatus: 206, deliveryType: 'cache', nextHopProtocol: 'h2',
        decodedBodySize: 256, encodedBodySize: 64, transferSize: 0, renderBlockingStatus: 'non-blocking'
      }
      if (serialization === 'complete') entry.toJSON = () => ({ ...entry })
      if (serialization === 'partial') entry.toJSON = () => ({ startTime: 10, duration: 40, nextHopProtocol: undefined })
      if (serialization === 'throws') entry.toJSON = () => { throw new Error('unavailable') }
      const lifeCycle = new LifeCycle()
      const collection = startResourceCollection(lifeCycle, { isIntakeUrl: () => false },
        { wasInPageStateDuringPeriod: () => false }, { push: task => task() }, () => {})
      const collected = jasmine.createSpy('collected')
      lifeCycle.subscribe(LifeCycleEventType.RAW_RUM_EVENT_COLLECTED, collected)
      try {
        const request = {
          requestIndex: 1, url, type: RequestType.FETCH, method: 'POST', status: 206,
          startClocks: { relative: 9, timeStamp: 100 }, duration: 17,
          traceId: 'trace', spanId: 'span', traceSampled: true, visitorId: 'visitor',
          response: new Response(null, { status: 206 })
        }
        lifeCycle.notify(LifeCycleEventType.REQUEST_STARTED, request)
        lifeCycle.notify(LifeCycleEventType.REQUEST_COMPLETED, request)
        FakePerformanceObserver.instances[0].deliver([entry])
        expect(collected).toHaveBeenCalledTimes(1)
        const { rawRumEvent, domainContext } = collected.calls.first().args[0]
        expect(domainContext.response).toBe(request.response)
        expect(domainContext.performanceEntry).toEqual(jasmine.objectContaining({
          responseEnd: 50, decodedBodySize: 256, nextHopProtocol: 'h2', renderBlockingStatus: 'non-blocking'
        }))
        const { rowData, rowStr } = processedMessageByDataMap(withSnakeCaseKeys(rawRumEvent))
        const ms = 1000000
        const phase = (start, duration) => JSON.stringify({ duration: duration * ms, start: start * ms })
        const expected = {
          duration: 40 * ms, resource_duration_source: 'resource_timing', resource_type: 'fetch',
          resource_url: url, resource_url_host: 'example.org', resource_url_path: '/orders/42',
          resource_url_path_group: '/orders/?', resource_url_query: '{"fixture":"field"}',
          resource_delivery_type: 'cache', resource_protocol: 'h2', resource_render_blocking_status: 'non-blocking',
          resource_size: 256, resource_decode_size: 256, resource_encode_size: 64, resource_transfer_size: 0,
          resource_dns: 2 * ms, resource_tcp: 4 * ms, resource_ssl: 3 * ms, resource_ttfb: 5 * ms,
          resource_first_byte: 5 * ms, resource_trans: 25 * ms, resource_redirect: 2 * ms,
          resource_dns_time: phase(3, 2), resource_connect_time: phase(5, 4), resource_ssl_time: phase(6, 3),
          resource_first_byte_time: phase(10, 5), resource_download_time: phase(15, 25), resource_redirect_time: phase(0, 2),
          visitor_id: 'visitor', custom_keys: '["visitor_id"]'
        }
        expect(rowData.fields).toEqual(expected)
        expect(rowData.tags).toEqual({
          resource_id: jasmine.any(String), resource_method: 'POST', resource_status: '206',
          resource_status_group: '2xx', trace_id: 'trace', span_id: 'span'
        })
        for (const [key, value] of Object.entries(expected)) {
          const serialized = typeof value === 'string' ? JSON.stringify(value) : String(value)
          expect(rowStr).withContext(key).toContain(key + '=' + serialized)
        }
        for (const [key, value] of Object.entries(rowData.tags)) expect(rowStr).toContain(key + '=' + value)
      } finally {
        collection.stop()
      }
    })
  }

  it('should expose matched timing details and request domain context for completed requests', () => {
    const lifeCycle = new LifeCycle()
    const collected = jasmine.createSpy('collected')
    const url = 'https://example.com/api/orders?x=1'
    const matchedEntry = {
      name: url, entryType: 'resource', initiatorType: 'fetch',
      startTime: 21,
      duration: 10,
      fetchStart: 21,
      domainLookupStart: 21,
      domainLookupEnd: 21,
      connectStart: 21,
      connectEnd: 21,
      requestStart: 21,
      responseStart: 25,
      responseEnd: 29,
      responseStatus: 202,
      deliveryType: 'cache',
      nextHopProtocol: 'h3',
      decodedBodySize: 2,
      encodedBodySize: 2,
      transferSize: 2,
      toJSON: jasmine.createSpy('toJSON').and.returnValue({
        startTime: 21,
        duration: 10,
        responseStatus: 202,
        deliveryType: 'cache',
        nextHopProtocol: 'h3',
        decodedBodySize: 2,
        encodedBodySize: 2,
        transferSize: 2,
        fetchStart: 21,
        domainLookupStart: 21,
        domainLookupEnd: 21,
        connectStart: 21,
        connectEnd: 21,
        requestStart: 21,
        responseStart: 25,
        responseEnd: 29
      })
    }

    startResourceCollection(
      lifeCycle,
      {
        resourceUrlLimit: 1024,
        isIntakeUrl: () => false
      },
      {
        wasInPageStateDuringPeriod: () => false
      },
      {
        push: (task) => task()
      },
      () => {}
    )

    lifeCycle.subscribe(LifeCycleEventType.RAW_RUM_EVENT_COLLECTED, collected)
    const xhr = {}
    const response = { ok: true }
    const input = { path: '/orders' }
    const init = { method: 'POST' }
    lifeCycle.notify(LifeCycleEventType.REQUEST_STARTED, {
      requestIndex: 1, url, type: RequestType.FETCH, startClocks: { relative: 20 }
    })
    const error = new Error('network')
    lifeCycle.notify(LifeCycleEventType.REQUEST_COMPLETED, {
      requestIndex: 1, url,
      method: 'POST',
      status: 202,
      type: RequestType.FETCH,
      duration: 8,
      startClocks: {
        relative: 20,
        timeStamp: 30
      },
      xhr,
      response,
      input,
      init,
      error,
      isAborted: true,
      handlingStack: 'request-stack',
      requestHeaderContexts: [{ header: 'x-test' }]
    })

    expect(collected).not.toHaveBeenCalled()
    FakePerformanceObserver.instances[0].deliver([matchedEntry])
    expect(collected).toHaveBeenCalledTimes(1)
    const event = collected.calls.mostRecent().args[0]
    expect(event.startTime).toBe(21)
    expect(event.rawRumEvent.resource.duration).toBe(10000000)
    expect(event.rawRumEvent.resource.durationSource).toBe('resource_timing')
    expect(event.rawRumEvent.date).toEqual(jasmine.any(Number))
    expect(event.rawRumEvent.resource.deliveryType).toBe('cache')
    expect(event.rawRumEvent.resource.protocol).toBe('h3')
    expect(event.domainContext.performanceEntry).toEqual(jasmine.objectContaining({ responseStatus: 202 }))
    expect(event.domainContext.xhr).toBe(xhr)
    expect(event.domainContext.response).toBe(response)
    expect(event.domainContext.requestInput).toBe(input)
    expect(event.domainContext.requestInit).toBe(init)
    expect(event.domainContext.error).toBe(error)
    expect(event.domainContext.isAborted).toBeTrue()
    expect(event.domainContext.handlingStack).toBe('request-stack')
    expect(event.domainContext.requestHeaderContexts).toEqual([{ header: 'x-test' }])

  })
  it('derives all uploaded URL fields from the bounded data URL', () => {
    const lifeCycle = new LifeCycle()
    const collected = jasmine.createSpy()
    lifeCycle.subscribe(LifeCycleEventType.RAW_RUM_EVENT_COLLECTED, collected)
    const url = 'DATA:text/plain,private,' + 'x'.repeat(24000) + '?q=private'
    const collection = startResourceCollection(
      lifeCycle, { isIntakeUrl: () => false, resourceUrlLimit: 50000 },
      { wasInPageStateDuringPeriod: () => false }, { push: task => task() }, () => {}
    )
    try {
      lifeCycle.notify(LifeCycleEventType.REQUEST_COMPLETED, {
        url, method: 'GET', status: 200, type: RequestType.XHR, duration: 12,
        startClocks: { relative: 10, timeStamp: 20 }
      })
      FakePerformanceObserver.instances[0].deliver([{
        entryType: 'resource', initiatorType: 'img', name: url, duration: 12,
        startTime: 10, responseEnd: 22
      }])
      expect(collected.calls.count()).toBe(2)
      for (const [event] of collected.calls.allArgs()) {
        expect(event.rawRumEvent.resource.url).toBe('DATA:text/plain,[...]')
        expect(JSON.stringify(event.rawRumEvent)).not.toContain('private')
      }
    } finally {
      collection.stop()
    }
  })

})
