import {
  createIdentityEncoder,
  stopSessionManager,
  ActionType,
  LifeCycle,
  LifeCycleEventType,
  Observable
} from '@cloudcare/browser-core'
import { makeRumRecorderApiStub } from './rumRecorderApiStub'
import { startRum, startRumEventCollection } from './rum'

describe('rum', () => {
  it('should wire view and url contexts and expose manual action collection', () => {
    const lifeCycle = new LifeCycle()
    const locationChangeObservable = new Observable()
    const rawRumEvents = []
    const pageStateHistory = {
      stop: jasmine.createSpy('stop'),
      wasInPageStateAt: jasmine.createSpy('wasInPageStateAt').and.returnValue(true)
    }

    lifeCycle.subscribe(LifeCycleEventType.RAW_RUM_EVENT_COLLECTED, (event) => {
      rawRumEvents.push(event)
    })

    const rumEventCollection = startRumEventCollection(
      lifeCycle,
      {
        trackUserInteractions: false
      },
      {
        href: 'https://example.com/products?sku=1',
        host: 'example.com',
        pathname: '/products',
        hash: ''
      },
      {
        findTrackedSession: () => undefined
      },
      {},
      pageStateHistory,
      locationChangeObservable,
      new Observable(),
      () => ({ context: { plan: 'pro' } }),
      jasmine.createSpy('reportError')
    )

    lifeCycle.notify(LifeCycleEventType.BEFORE_VIEW_CREATED, {
      id: 'view-1',
      name: 'Products',
      startClocks: {
        relative: 10,
        timeStamp: 20
      }
    })

    expect(rumEventCollection.viewContexts.findView(10)).toEqual(
      jasmine.objectContaining({
        id: 'view-1',
        name: 'Products'
      })
    )
    expect(rumEventCollection.urlContexts.findUrl(10)).toEqual(
      jasmine.objectContaining({
        url: 'https://example.com/products?sku=1',
        host: 'example.com',
        path: '/products',
        pathname: '/products'
      })
    )
    expect(rumEventCollection.actionContexts.findActionId()).toBeUndefined()
    expect(rumEventCollection.actionContexts.findAllActionId()).toBeUndefined()

    rumEventCollection.addAction(
      {
        name: 'Add to cart',
        type: ActionType.CUSTOM,
        context: { sku: '1' },
        startClocks: {
          relative: 15,
          timeStamp: 25
        }
      },
      { view: { id: 'saved-view' } }
    )

    expect(rawRumEvents[0]).toEqual(
      jasmine.objectContaining({
        savedCommonContext: { view: { id: 'saved-view' } },
        customerContext: { sku: '1' },
        startTime: 15,
        rawRumEvent: jasmine.objectContaining({
          type: 'action',
          action: jasmine.objectContaining({
            type: ActionType.CUSTOM,
            target: {
              name: 'Add to cart'
            }
          })
        })
      })
    )

    locationChangeObservable.notify({
      newLocation: {
        href: 'https://example.com/orders#/checkout',
        host: 'example.com',
        pathname: '/orders',
        hash: '#/checkout'
      }
    })

    expect(rumEventCollection.urlContexts.findUrl()).toEqual(
      jasmine.objectContaining({
        url: 'https://example.com/orders#/checkout',
        path: '/#/checkout',
        pathname: '/orders'
      })
    )

    rumEventCollection.stop()

    expect(pageStateHistory.stop).toHaveBeenCalled()
  })
  for (const [enabled, supported, expected] of [
    [false, true, 'longtask'],
    [true, true, 'long-animation-frame'],
    [true, false, 'longtask']
  ]) {
    it('subscribes and disconnects ' + expected + ' with LoAF enabled=' + enabled + ', supported=' + supported, () => {
      const observed = {}
      const previousVersion = globalThis.__BUILD_ENV__SDK_VERSION__
      globalThis.__BUILD_ENV__SDK_VERSION__ = 'test'
      const previousObserver = window.PerformanceObserver
      window.PerformanceObserver = class {
        observe({ type }) { observed[type] = this }
        disconnect = jasmine.createSpy('disconnect')
      }
      window.PerformanceObserver.supportedEntryTypes = supported ? ['long-animation-frame', 'longtask'] : ['longtask']
      let rum
      try {
        const { validateAndBuildRumConfiguration } = require('../domain/configuration')
        const configuration = validateAndBuildRumConfiguration({
          applicationId: 'observer-test',
          datakitUrl: location.origin,
          sessionPersistence: 'local-storage',
          trackViewsManually: true,
          enableLongAnimationFrame: enabled
        })
        rum = startRum(configuration, makeRumRecorderApiStub(), {}, () => ({}), undefined, createIdentityEncoder)
        expect(observed[expected]).toBeDefined()
        expect(observed[expected === 'longtask' ? 'long-animation-frame' : 'longtask']).toBeUndefined()
        rum.stop()
        rum = undefined
        expect(observed[expected].disconnect).toHaveBeenCalledTimes(1)
      } finally {
        if (rum) rum.stop()
        stopSessionManager()
        window.PerformanceObserver = previousObserver
        globalThis.__BUILD_ENV__SDK_VERSION__ = previousVersion
      }
    })
  }

})
