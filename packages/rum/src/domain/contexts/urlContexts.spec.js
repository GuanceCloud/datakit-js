import { LifeCycle, LifeCycleEventType } from '@cloudcare/browser-core'
import { startUrlContexts } from './urlContexts'

describe('urlContexts', () => {
  let originalReferrerDescriptor

  beforeEach(() => {
    originalReferrerDescriptor = Object.getOwnPropertyDescriptor(
      document,
      'referrer'
    )
    Object.defineProperty(document, 'referrer', {
      configurable: true,
      value: 'https://referrer.example/landing'
    })
  })

  afterEach(() => {
    if (originalReferrerDescriptor) {
      Object.defineProperty(
        document,
        'referrer',
        originalReferrerDescriptor
      )
    } else {
      delete document.referrer
    }
  })

  it('should create a url context when a view starts and close it when the view ends', () => {
    const lifeCycle = new LifeCycle()
    const unsubscribe = jasmine.createSpy('unsubscribe')
    const locationChangeObservable = {
      subscribe() {
        return { unsubscribe }
      }
    }
    const location = {
      href: 'https://example.com/orders/42?step=1',
      pathname: '/orders/42',
      hash: '',
      host: 'example.com'
    }

    const urlContexts = startUrlContexts(
      lifeCycle,
      locationChangeObservable,
      location
    )

    lifeCycle.notify(LifeCycleEventType.BEFORE_VIEW_CREATED, {
      startClocks: { relative: 10 }
    })

    expect(urlContexts.findUrl(10)).toEqual({
      url: 'https://example.com/orders/42?step=1',
      referrer: 'https://referrer.example/landing',
      host: 'example.com',
      path: '/orders/42',
      pathGroup: '/orders/?',
      urlQuery: { step: '1' },
      pathname: '/orders/42'
    })

    lifeCycle.notify(LifeCycleEventType.AFTER_VIEW_ENDED, {
      endClocks: { relative: 20 }
    })

    expect(urlContexts.findUrl(25)).toBeUndefined()
    urlContexts.stop()
    expect(unsubscribe).toHaveBeenCalled()
  })

  it('should update the active url context on location changes and preserve the referrer', () => {
    const lifeCycle = new LifeCycle()
    let onLocationChange
    const location = {
      href: 'https://example.com/#/products?sku=1',
      pathname: '/',
      search: '',
      hash: '#/products?sku=1',
      host: 'example.com'
    }
    const locationChangeObservable = {
      subscribe(callback) {
        onLocationChange = callback
        return { unsubscribe() {} }
      }
    }

    const urlContexts = startUrlContexts(
      lifeCycle,
      locationChangeObservable,
      location
    )

    lifeCycle.notify(LifeCycleEventType.BEFORE_VIEW_CREATED, {
      startClocks: { relative: 5 }
    })

    const firstContext = urlContexts.findUrl(5)
    expect(firstContext.path).toBe('/#/products')
    expect(firstContext.urlQuery).toEqual({ sku: '1' })

    onLocationChange({
      newLocation: {
        href:
          'https://example.com/?language=zh-CN&id=outside#/account/profile?id=9&title=%E6%B4%A5%E5%B8%82%E5%9B%BE%E4%B9%A6%E9%A6%86',
        pathname: '/',
        search: '?language=zh-CN&id=outside',
        hash:
          '#/account/profile?id=9&title=%E6%B4%A5%E5%B8%82%E5%9B%BE%E4%B9%A6%E9%A6%86',
        host: 'example.com'
      }
    })

    const changedContext = urlContexts.findUrl()
    expect(changedContext).toEqual({
      url:
        'https://example.com/?language=zh-CN&id=outside#/account/profile?id=9&title=%E6%B4%A5%E5%B8%82%E5%9B%BE%E4%B9%A6%E9%A6%86',
      referrer: 'https://referrer.example/landing',
      host: 'example.com',
      path: '/#/account/profile',
      pathGroup: '/#/account/profile',
      urlQuery: { language: 'zh-CN', id: '9', title: '津市图书馆' },
      pathname: '/'
    })
  })

  it('cleans the initial document referrer only for Angular-managed views', () => {
    const source = 'https://example.com/landing?campaign=qa'
    Object.defineProperty(document, 'referrer', { configurable: true, value: source })
    for (const managed of [true, false]) {
      for (const route of ['/app?tab=path', '/app?outer=qa#/users?tab=hash']) {
        const lifeCycle = new LifeCycle()
        const location = new URL(route, 'https://example.com')
        const urls = startUrlContexts(lifeCycle, { subscribe: () => ({ unsubscribe() {} }) }, location)
        lifeCycle.notify(LifeCycleEventType.BEFORE_VIEW_CREATED, {
          startClocks: { relative: 0 }, excludeHashRouteOuterQuery: managed
        })
        expect(urls.findUrl(0).referrer).toBe(managed ? 'https://example.com/landing' : source)
        expect(urls.$rGetDocumentUrl()).toBe(urls.findUrl(0).url)
        urls.stop()
      }
    }
  })

  it('excludes outer hash-route parameters from the view, location updates and the next referrer', () => {
    const lifeCycle = new LifeCycle()
    const location = new URL('https://example.com/app?code=outside#/orders?tab=inbox')
    let onLocationChange
    const urls = startUrlContexts(lifeCycle, {
      subscribe(callback) {
        onLocationChange = callback
        return { unsubscribe() {} }
      }
    }, location)
    const startView = relative => lifeCycle.notify(LifeCycleEventType.BEFORE_VIEW_CREATED, {
      startClocks: { relative }, excludeHashRouteOuterQuery: true
    })
    startView(0)
    expect(urls.findUrl(0).url).toBe('https://example.com/app#/orders?tab=inbox')
    expect(urls.findUrl(0).urlQuery).toEqual({ tab: 'inbox' })
    expect(location.search).toBe('?code=outside')

    onLocationChange({ newLocation: new URL('https://example.com/app?code=other#/orders?tab=sent') })
    expect(urls.findUrl().url).toBe('https://example.com/app#/orders?tab=sent')
    expect(urls.findUrl().urlQuery).toEqual({ tab: 'sent' })

    location.href = 'https://example.com/app/users?tab=active#details'
    startView(10000)
    expect(urls.findUrl(10000).referrer).toBe('https://example.com/app#/orders?tab=inbox')
    expect(urls.findUrl(10000).url).toBe(location.href)
    expect(urls.findUrl(10000).urlQuery).toEqual({ tab: 'active' })
    urls.stop()
  })

  it('should parse query parameters from an explicit hash route view URL', () => {
    const lifeCycle = new LifeCycle()
    const location = {
      href: 'https://example.com/current',
      pathname: '/current',
      search: '',
      hash: '',
      host: 'example.com'
    }
    const urlContexts = startUrlContexts(
      lifeCycle,
      {
        subscribe() {
          return { unsubscribe() {} }
        }
      },
      location
    )

    lifeCycle.notify(LifeCycleEventType.BEFORE_VIEW_CREATED, {
      startClocks: { relative: 10 },
      url: '/#/home?xybModuleCode=XYB_4307_430700_JSTSG_TSGWGBZ&title=%E6%B4%A5%E5%B8%82%E5%9B%BE%E4%B9%A6%E9%A6%86'
    })

    expect(urlContexts.findUrl(10).urlQuery).toEqual({
      xybModuleCode: 'XYB_4307_430700_JSTSG_TSGWGBZ',
      title: '津市图书馆'
    })
  })

  it('should resolve an explicit view URL and use it as the next view referrer', () => {
    const lifeCycle = new LifeCycle()
    const location = {
      href: 'https://example.com/current',
      pathname: '/current',
      hash: '',
      host: 'example.com'
    }
    const urlContexts = startUrlContexts(
      lifeCycle,
      {
        subscribe() {
          return { unsubscribe() {} }
        }
      },
      location
    )

    lifeCycle.notify(LifeCycleEventType.BEFORE_VIEW_CREATED, {
      startClocks: { relative: 10 },
      url: '/products/42?tab=details#reviews'
    })

    expect(urlContexts.findUrl(10)).toEqual({
      url: 'https://example.com/products/42?tab=details#reviews',
      referrer: 'https://referrer.example/landing',
      host: 'example.com',
      path: '/products/42',
      pathGroup: '/products/?',
      urlQuery: { tab: 'details' },
      pathname: '/products/42'
    })

    lifeCycle.notify(LifeCycleEventType.AFTER_VIEW_ENDED, {
      endClocks: { relative: 20 }
    })
    lifeCycle.notify(LifeCycleEventType.BEFORE_VIEW_CREATED, {
      startClocks: { relative: 30 },
      url: '/checkout'
    })

    expect(urlContexts.findUrl(30).referrer).toBe(
      'https://example.com/products/42?tab=details#reviews'
    )
  })
})
