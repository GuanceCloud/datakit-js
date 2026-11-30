import {
  initFetchObservable,
  isRequest,
  resetFetchObservable
} from './fetchObservable'

describe('fetchObservable', () => {
  let originalFetch

  beforeEach(() => {
    originalFetch = window.fetch
  })

  afterEach(() => {
    window.fetch = originalFetch
    resetFetchObservable()
  })

  it('should accept native Request brands and reject lookalike inputs', () => {
    const iframe = document.createElement('iframe')
    document.body.appendChild(iframe)
    try {
      const url = location.origin + '/api/brand-check'
      expect(isRequest(new Request(url))).toBeTrue()
      expect(isRequest(new iframe.contentWindow.Request(url))).toBeTrue()
      expect(isRequest({
        url, method: 'POST', headers: new Headers(),
        [Symbol.toStringTag]: 'Request'
      })).toBeFalse()
      expect(isRequest(new URL(url))).toBeFalse()
      expect(isRequest(url)).toBeFalse()
      expect(isRequest(null)).toBeFalse()
    } finally {
      iframe.remove()
    }
  })

  it('should notify before and after a successful fetch', (done) => {
    const subscriber = jasmine.createSpy('subscriber')
    let resolveFetch
    window.fetch = jasmine
      .createSpy('fetch')
      .and.returnValue(
        new Promise((resolve) => {
          resolveFetch = resolve
        })
      )

    const observable = initFetchObservable()
    const subscription = observable.subscribe(subscriber)

    window.fetch('/api/test', { method: 'post' })

    expect(subscriber.calls.count()).toBe(1)
    expect(subscriber.calls.argsFor(0)[0]).toEqual(
      jasmine.objectContaining({
        state: 'start',
        method: 'POST',
        url: jasmine.stringMatching(/\/api\/test$/)
      })
    )

    resolveFetch(new Response('', { status: 201 }))
    Promise.resolve().then(() => {
      expect(subscriber.calls.argsFor(1)[0]).toEqual(
        jasmine.objectContaining({
          state: 'resolve',
          status: 201,
          isAborted: false
        })
      )

      subscription.unsubscribe()
      done()
    })
  })

  it('should resolve relative Fetch URLs against the document base for Resource Timing', async () => {
    const base = document.createElement('base')
    base.href = location.origin + '/nested/api/'
    document.head.prepend(base)
    window.fetch = () => Promise.resolve(new Response(null, { status: 204 }))
    const subscriber = jasmine.createSpy('subscriber')
    const subscription = initFetchObservable().subscribe(subscriber)
    try {
      await window.fetch('orders')
      expect(subscriber.calls.first().args[0].url).toBe(base.href + 'orders')
    } finally {
      subscription.unsubscribe()
      base.remove()
    }
  })

  it('should complete when a Fetch wrapper fulfills without a response', async () => {
    window.fetch = () => Promise.resolve()
    const subscriber = jasmine.createSpy('subscriber')
    const subscription = initFetchObservable().subscribe(subscriber)
    try {
      expect(await window.fetch('/api/wrapped')).toBeUndefined()
      expect(subscriber.calls.mostRecent().args[0]).toEqual(jasmine.objectContaining({
        state: 'resolve', status: 0, isAborted: false
      }))
    } finally {
      subscription.unsubscribe()
    }
  })

  it('should notify aborted fetch errors', (done) => {
    const abortController = new AbortController()
    abortController.abort()
    const error = new DOMException('Aborted', 'AbortError')
    window.fetch = jasmine
      .createSpy('fetch')
      .and.returnValue(Promise.reject(error))

    const subscriber = jasmine.createSpy('subscriber')
    const observable = initFetchObservable()
    const subscription = observable.subscribe(subscriber)

    window.fetch('/api/test', { signal: abortController.signal }).catch(() => {
      expect(subscriber.calls.mostRecent().args[0]).toEqual(
        jasmine.objectContaining({
          state: 'resolve',
          status: 0,
          isAborted: true,
          error
        })
      )

      subscription.unsubscribe()
      done()
    })
  })

  it('should derive method and url from a Request input', (done) => {
    const subscriber = jasmine.createSpy('subscriber')
    let resolveFetch
    window.fetch = jasmine
      .createSpy('fetch')
      .and.returnValue(
        new Promise((resolve) => {
          resolveFetch = resolve
        })
      )

    const observable = initFetchObservable()
    const subscription = observable.subscribe(subscriber)
    const request = new Request('/api/request-input', { method: 'patch' })

    window.fetch(request)

    expect(subscriber.calls.argsFor(0)[0]).toEqual(
      jasmine.objectContaining({
        state: 'start',
        method: 'PATCH',
        url: jasmine.stringMatching(/\/api\/request-input$/)
      })
    )

    resolveFetch(new Response('', { status: 200 }))
    Promise.resolve().then(() => {
      subscription.unsubscribe()
      done()
    })
  })

  it('should derive method and url from a cross-realm Request input', async () => {
    const iframe = document.createElement('iframe')
    document.body.appendChild(iframe)
    window.fetch = jasmine.createSpy('fetch').and.returnValue(
      Promise.resolve(new Response(null, { status: 204 }))
    )
    const subscriber = jasmine.createSpy('subscriber')
    const subscription = initFetchObservable().subscribe(subscriber)
    try {
      const request = new iframe.contentWindow.Request(location.origin + '/api/cross-realm', {
        method: 'POST', body: 'business-payload'
      })
      expect(request instanceof Request).toBeFalse()
      window.fetch(request)
      expect(subscriber.calls.first().args[0]).toEqual(jasmine.objectContaining({
        method: 'POST', url: request.url
      }))
      await Promise.resolve()
    } finally {
      subscription.unsubscribe()
      iframe.remove()
    }
  })
  it('recognizes custom abort reasons on Request inputs and respects an overriding signal', async () => {
    const controller = new AbortController()
    controller.abort('cancelled')
    const request = new Request(location.href, { signal: controller.signal })
    window.fetch = () => Promise.reject('cancelled')
    const subscriber = jasmine.createSpy('subscriber')
    const subscription = initFetchObservable().subscribe(subscriber)
    try {
      for (const init of [undefined, { signal: new AbortController().signal }, { signal: null }]) {
        await window.fetch(request, init).catch(() => {})
        expect(subscriber.calls.mostRecent().args[0]).toEqual(jasmine.objectContaining({
          status: 0, isAborted: !init, error: 'cancelled'
        }))
      }
      const init = { signal: controller.signal }
      const pending = window.fetch(location.href, init)
      init.signal = new AbortController().signal
      await pending.catch(() => {})
      expect(subscriber.calls.mostRecent().args[0].isAborted).toBeTrue()
    } finally {
      subscription.unsubscribe()
    }
  })
})
