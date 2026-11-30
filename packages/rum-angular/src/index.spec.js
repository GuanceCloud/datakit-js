import '@angular/compiler'
import { NavigationEnd } from '@angular/router'

import {
  addAngularError,
  angularPlugin,
  computeAngularViewName,
  createAngularErrorHandler,
  resetAngularPlugin,
  trackAngularRouter
} from './index'
import { provideRumErrorHandler, provideRumRouter } from './providers'

describe('rum angular plugin', () => {
  beforeEach(() => {
    resetAngularPlugin()
  })

  it('should enable manual views when router integration is enabled', () => {
    const rum = {
      addError: jasmine.createSpy('addError'),
      startView: jasmine.createSpy('startView')
    }
    const initConfiguration = {}
    const plugin = angularPlugin({ router: true })

    plugin.onInit({ publicApi: rum, rum, initConfiguration })

    expect(initConfiguration.trackViewsManually).toBeTrue()
    expect(plugin.getConfigurationTelemetry()).toEqual({ router: true })
  })

  it('reuses the Router subscription and initial View when retrying with a fresh plugin', () => {
    const callbacks = []
    const router = {
      navigated: true, url: '/home', routerState: { snapshot: { root: {} } },
      events: { subscribe(callback) { callbacks.push(callback); return { unsubscribe() {} } } }
    }
    const rum = { startView: jasmine.createSpy('startView') }
    const context = { publicApi: rum, initConfiguration: {} }
    angularPlugin({ router, getViewName: () => 'original' }).onInit(context)
    angularPlugin({ router, getViewName: () => 'corrected' }).onInit(context)
    expect(callbacks.length).toBe(1)
    expect(rum.startView).toHaveBeenCalledTimes(1)
    callbacks[0](new NavigationEnd(2, '/orders', '/orders'))
    expect(rum.startView).toHaveBeenCalledTimes(2)
    expect(rum.startView.calls.mostRecent().args[0].name).toBe('corrected')
    const otherRum = { startView: jasmine.createSpy('otherView') }
    angularPlugin({ router }).onInit({ publicApi: otherRum, initConfiguration: {} })
    expect(callbacks.length).toBe(2)
    expect(otherRum.startView).toHaveBeenCalledTimes(1)
  })

  it('unsubscribes the previous plugin-owned Router when the integration changes', () => {
    const context = { publicApi: { startView() {} }, initConfiguration: {} }
    function createRouter() {
      const unsubscribe = jasmine.createSpy('unsubscribe')
      const router = { events: { subscribe: () => ({ unsubscribe }) } }
      return { router, unsubscribe }
    }
    const first = createRouter()
    const second = createRouter()
    angularPlugin({ router: first.router }).onInit(context)
    angularPlugin({ router: second.router }).onInit(context)
    expect(first.unsubscribe).toHaveBeenCalledTimes(1)
    expect(second.unsubscribe).not.toHaveBeenCalled()
    angularPlugin({ router: true }).onInit(context)
    expect(second.unsubscribe).toHaveBeenCalledTimes(1)
  })

  it('should retain errors before initialization and unwrap Angular errors', () => {
    const addError = jasmine.createSpy('addError')
    const rum = {}
    const originalError = new Error('component failed')

    addAngularError(
      { ngOriginalError: { originalError: originalError } },
      { feature: 'checkout' }
    )
    const plugin = angularPlugin()
    plugin.onInit({ addError, publicApi: rum, rum, initConfiguration: {} })

    expect(addError).toHaveBeenCalledOnceWith(
      jasmine.objectContaining({
        error: originalError,
        handlingStack: jasmine.any(String),
        context: {
          framework: 'angular',
          feature: 'checkout'
        },
        startClocks: jasmine.any(Object)
      })
    )
  })

  it('keeps the latest 500 errors until the Router configuration is accepted', () => {
    const first = jasmine.createSpy('rejected handler')
    const accepted = jasmine.createSpy('accepted handler')
    const rum = { startView() {} }
    let ready
    const context = { publicApi: rum, initConfiguration: {}, onConfigurationReady(cb) { ready = cb } }

    angularPlugin({ router: true }).onInit({ ...context, addError: first })
    for (let i = 0; i < 505; i++) addAngularError('queued ' + i)
    angularPlugin({ router: true }).onInit({ ...context, addError: accepted })
    expect(first).not.toHaveBeenCalled()
    expect(accepted).not.toHaveBeenCalled()
    ready()
    expect(accepted.calls.allArgs().map(([event]) => event.error))
      .toEqual(Array.from({ length: 500 }, (_, i) => 'queued ' + (i + 5)))
    addAngularError('live')
    expect(accepted.calls.mostRecent().args[0].error).toBe('live')
  })

  it('should preserve an existing Angular error handler', () => {
    const delegate = { handleError: jasmine.createSpy('handleError') }
    const handler = createAngularErrorHandler(delegate)
    const error = new Error('boom')

    handler.handleError(error)

    expect(delegate.handleError).toHaveBeenCalledOnceWith(error)
  })

  it('should compute primary route templates and wildcard values', () => {
    expect(
      computeAngularViewName({
        children: [
          {
            outlet: 'sidebar',
            routeConfig: { path: 'help' },
            children: []
          },
          {
            outlet: 'primary',
            routeConfig: { path: 'users' },
            children: [
              {
                outlet: 'primary',
                routeConfig: { path: ':id' },
                children: []
              }
            ]
          }
        ]
      })
    ).toBe('/users/:id')
    expect(
      computeAngularViewName({
        children: [
          {
            outlet: 'primary',
            routeConfig: { path: '**' },
            url: [{ path: 'missing' }, { path: 'page' }],
            children: []
          }
        ]
      })
    ).toBe('/missing/page')
  })

  it('uses the browser URL for the home view when the router has already navigated', () => {
    const rum = { startView: jasmine.createSpy('startView') }
    const router = {
      navigated: true,
      url: '/',
      routerState: { snapshot: { root: { children: [] } } },
      events: { subscribe: jasmine.createSpy('subscribe') }
    }

    trackAngularRouter(router, rum)

    expect(rum.startView).toHaveBeenCalledOnceWith({
      name: '/',
      excludeHashRouteOuterQuery: true,
      context: { framework: 'angular', router: 'angular-router' }
    })
  })

  it('uses the browser URL for a dynamic route and ignores guards and query-only changes', () => {
    const rum = {
      startView: jasmine.createSpy('startView')
    }
    var routerSubscriber
    const root = {
      children: [
        {
          outlet: 'primary',
          routeConfig: { path: 'orders' },
          children: [
            {
              outlet: 'primary',
              routeConfig: { path: ':id' },
              children: []
            }
          ]
        }
      ]
    }
    const router = {
      events: {
        subscribe: jasmine
          .createSpy('subscribe')
          .and.callFake(function (callback) {
            routerSubscriber = callback
            return { unsubscribe: jasmine.createSpy('unsubscribe') }
          })
      },
      routerState: {
        snapshot: { root }
      }
    }

    trackAngularRouter(router, rum)
    routerSubscriber(
      {
        id: 1,
        url: '/orders/42',
        urlAfterRedirects: '/orders/42',
        state: { root },
        shouldActivate: true
      }
    )
    expect(rum.startView).not.toHaveBeenCalled()

    routerSubscriber(
      new NavigationEnd(
        2,
        '/orders/42?tab=items',
        '/orders/42?tab=items'
      )
    )
    expect(rum.startView).toHaveBeenCalledOnceWith({
      name: '/orders/:id',
      excludeHashRouteOuterQuery: true,
      context: {
        framework: 'angular',
        router: 'angular-router'
      }
    })

    routerSubscriber(
      new NavigationEnd(
        3,
        '/orders/42?tab=summary',
        '/orders/42?tab=summary'
      )
    )
    expect(rum.startView).toHaveBeenCalledTimes(1)
  })

  it('should expose Angular environment providers', () => {
    expect(provideRumErrorHandler()).toEqual(
      jasmine.objectContaining({ ɵproviders: jasmine.any(Array) })
    )
    expect(provideRumRouter()).toEqual(
      jasmine.objectContaining({ ɵproviders: jasmine.any(Array) })
    )
  })
})
