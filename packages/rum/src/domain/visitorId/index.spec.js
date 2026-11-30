import { ONE_HOUR, TraceType, display } from '@cloudcare/browser-core'
import { startTracer } from '../tracing/tracer'
import {
  initFetchObservable,
  resetFetchObservable
} from '../../../../core/src/browser/fetchObservable'
import { initXhrObservable } from '../../../../core/src/browser/xhrObservable'
import {
  VISITOR_ID_CONTEXT_KEY,
  VISITOR_ID_STORAGE_KEY,
  createVisitorIdManager,
  matchesVisitorIdUrl,
  startVisitorIdRequestCollection
} from './index'

describe('visitorId', () => {
  function createStorage(options) {
    var values = {}
    options = options || {}
    return {
      getItem: function (key) {
        if (options.throwOnGet) {
          throw new Error('get is unavailable')
        }
        return Object.prototype.hasOwnProperty.call(values, key)
          ? values[key]
          : null
      },
      setItem: function (key, value) {
        if (options.throwOnSet) {
          throw new Error('set is unavailable')
        }
        if (options.ignoreSet) {
          return
        }
        values[key] = String(value)
      },
      removeItem: function (key) {
        if (options.throwOnRemove) {
          throw new Error('remove is unavailable')
        }
        if (options.ignoreRemove) {
          return
        }
        delete values[key]
      }
    }
  }

  function createIdentifierSequence() {
    var index = 0
    return function () {
      index += 1
      return String(index).padStart(32, '0')
    }
  }

  it('should persist one ID and reuse it across manager instances', () => {
    const persistentStorage = createStorage()
    const createIdentifier = createIdentifierSequence()
    const options = {
      localStorage: persistentStorage,
      sessionStorage: createStorage(),
      getNow: () => 1000,
      createIdentifier
    }
    const firstManager = createVisitorIdManager({ ttlHours: 24 }, options)
    const secondManager = createVisitorIdManager({ ttlHours: 24 }, options)

    expect(firstManager.getId()).toBe('p00000000000000000000000000000001')
    expect(secondManager.getId()).toBe(firstManager.getId())
    expect(
      JSON.parse(persistentStorage.getItem(VISITOR_ID_STORAGE_KEY))
    ).toEqual({
      id: firstManager.getId(),
      createdAt: 1000,
      revision: 0
    })

    firstManager.stop()
    secondManager.stop()
  })

  it('should rotate the ID after TTL expiration and on explicit reset', () => {
    var now = 1000
    const manager = createVisitorIdManager(
      { ttlHours: 1 },
      {
        localStorage: createStorage(),
        sessionStorage: createStorage(),
        getNow: () => now,
        createIdentifier: createIdentifierSequence()
      }
    )

    const initialId = manager.getId()
    now += ONE_HOUR - 1
    expect(manager.getId()).toBe(initialId)

    now += 1
    expect(manager.getId()).toBe('p00000000000000000000000000000002')

    manager.reset()
    expect(manager.getId()).toBe('p00000000000000000000000000000003')
    manager.stop()
  })

  it('should fall back to session storage and then memory without changing per request', () => {
    const sessionStorage = createStorage()
    const createIdentifier = createIdentifierSequence()
    const sessionManager = createVisitorIdManager(
      { ttlHours: 24 },
      {
        localStorage: createStorage({ throwOnSet: true }),
        sessionStorage,
        getNow: () => 1000,
        createIdentifier
      }
    )

    expect(sessionManager.getId()).toBe('s00000000000000000000000000000001')
    expect(sessionManager.getId()).toBe('s00000000000000000000000000000001')

    const restoredSessionManager = createVisitorIdManager(
      { ttlHours: 24 },
      {
        localStorage: createStorage({ throwOnGet: true, throwOnSet: true }),
        sessionStorage,
        getNow: () => 1000,
        createIdentifier
      }
    )
    expect(restoredSessionManager.getId()).toBe(sessionManager.getId())

    const memoryManager = createVisitorIdManager(
      { ttlHours: 24 },
      {
        localStorage: undefined,
        sessionStorage: undefined,
        getNow: () => 1000,
        createIdentifier
      }
    )
    expect(memoryManager.getId()).toBe('s00000000000000000000000000000002')
    expect(memoryManager.getId()).toBe(memoryManager.getId())

    sessionManager.stop()
    restoredSessionManager.stop()
    memoryManager.stop()
  })

  ;[
    {
      name: 'silently drops writes',
      localStorage: createStorage({ ignoreSet: true })
    },
    {
      name: 'cannot read writes back',
      localStorage: createStorage({ throwOnGet: true })
    }
  ].forEach(function (testCase) {
    it('should fall back to session storage when local storage ' + testCase.name, () => {
      const sessionStorage = createStorage()
      const manager = createVisitorIdManager(
        { ttlHours: 24 },
        {
          localStorage: testCase.localStorage,
          sessionStorage,
          getNow: () => 1000,
          createIdentifier: createIdentifierSequence()
        }
      )

      expect(manager.getId()).toBe('s00000000000000000000000000000001')
      expect(
        JSON.parse(sessionStorage.getItem(VISITOR_ID_STORAGE_KEY))
      ).toEqual({
        id: 's00000000000000000000000000000001',
        createdAt: 1000,
        revision: 0
      })
      manager.stop()
    })
  })

  it('should reject an older persistent record when a reset write is silently dropped', () => {
    var now = 1000
    const persistentStorageOptions = {}
    const persistentStorage = createStorage(persistentStorageOptions)
    const sessionStorage = createStorage()
    const manager = createVisitorIdManager(
      { ttlHours: 24 },
      {
        localStorage: persistentStorage,
        sessionStorage,
        getNow: () => now,
        createIdentifier: createIdentifierSequence()
      }
    )

    expect(manager.getId()).toBe('p00000000000000000000000000000001')
    now += 1
    persistentStorageOptions.ignoreSet = true
    manager.reset()

    expect(manager.getId()).toBe('s00000000000000000000000000000002')
    expect(
      JSON.parse(persistentStorage.getItem(VISITOR_ID_STORAGE_KEY)).id
    ).toBe('p00000000000000000000000000000001')
    manager.stop()
  })

  it('should restore a newer session record instead of an older persistent record', () => {
    const persistentStorage = createStorage()
    const sessionStorage = createStorage()
    persistentStorage.setItem(
      VISITOR_ID_STORAGE_KEY,
      JSON.stringify({
        id: 'p00000000000000000000000000000001',
        createdAt: 1000
      })
    )
    sessionStorage.setItem(
      VISITOR_ID_STORAGE_KEY,
      JSON.stringify({
        id: 's00000000000000000000000000000002',
        createdAt: 2000
      })
    )

    const manager = createVisitorIdManager(
      { ttlHours: 24 },
      {
        localStorage: persistentStorage,
        sessionStorage,
        getNow: () => 2000,
        createIdentifier: createIdentifierSequence()
      }
    )

    expect(manager.getId()).toBe('s00000000000000000000000000000002')
    manager.stop()
  })

  ;[
    { name: 'removes the old session record', options: {} },
    { name: 'cannot remove the old session record', options: { throwOnRemove: true } },
    { name: 'silently ignores session removal', options: { ignoreRemove: true } }
  ].forEach(function (testCase) {
    it('should retain a same-timestamp persistent reset when storage ' + testCase.name, () => {
      const persistentOptions = { throwOnSet: true }
      const persistentStorage = createStorage(persistentOptions)
      const sessionStorage = createStorage(testCase.options)
      const options = {
        localStorage: persistentStorage,
        sessionStorage,
        getNow: () => 1000,
        createIdentifier: createIdentifierSequence()
      }
      const manager = createVisitorIdManager({ ttlHours: 24 }, options)
      const sessionId = manager.getId()
      persistentOptions.throwOnSet = false
      manager.reset()
      const resetId = manager.getId()
      expect(resetId).not.toBe(sessionId)
      expect(resetId.charAt(0)).toBe('p')
      const restoredManager = createVisitorIdManager({ ttlHours: 24 }, options)
      expect(restoredManager.getId()).toBe(resetId)

      manager.stop()
      restoredManager.stop()
    })
  })

  it('should retain a same-timestamp session reset when persistent writes fail', () => {
    const persistentOptions = {}
    const options = {
      localStorage: createStorage(persistentOptions),
      sessionStorage: createStorage(),
      getNow: () => 1000,
      createIdentifier: createIdentifierSequence()
    }
    const manager = createVisitorIdManager({ ttlHours: 24 }, options)
    persistentOptions.ignoreSet = true
    manager.reset()
    const resetId = manager.getId()
    const restoredManager = createVisitorIdManager({ ttlHours: 24 }, options)
    expect(resetId.charAt(0)).toBe('s')
    expect(restoredManager.getId()).toBe(resetId)
    manager.stop()
    restoredManager.stop()
  })

  it('should read the latest persistent reset when a stale same-timestamp event arrives', () => {
    const options = {
      localStorage: createStorage(),
      sessionStorage: createStorage(),
      getNow: () => 1000,
      createIdentifier: createIdentifierSequence()
    }
    const firstManager = createVisitorIdManager({ ttlHours: 24 }, options)
    const secondManager = createVisitorIdManager({ ttlHours: 24 }, options)
    firstManager.reset()
    const staleValue = options.localStorage.getItem(VISITOR_ID_STORAGE_KEY)
    secondManager.reset()
    const latestId = secondManager.getId()

    window.dispatchEvent(new StorageEvent('storage', {
      key: VISITOR_ID_STORAGE_KEY,
      newValue: staleValue
    }))

    expect(firstManager.getId()).toBe(latestId)
    expect(secondManager.getId()).toBe(latestId)
    firstManager.stop()
    secondManager.stop()
  })

  it('should keep an equal-revision persistent update after reloading a fallback session', () => {
    const persistentStorage = createStorage()
    const sessionStorage = createStorage()
    sessionStorage.setItem(VISITOR_ID_STORAGE_KEY, JSON.stringify({
      id: 's00000000000000000000000000000001', createdAt: 1000, revision: 1
    }))
    const options = {
      localStorage: persistentStorage, sessionStorage, getNow: () => 1000
    }
    const manager = createVisitorIdManager({ ttlHours: 24 }, options)
    const persistentId = 'p00000000000000000000000000000002'
    const updatedValue = JSON.stringify({
      id: persistentId, createdAt: 1000, revision: 1
    })
    persistentStorage.setItem(VISITOR_ID_STORAGE_KEY, updatedValue)
    window.dispatchEvent(new StorageEvent('storage', {
      key: VISITOR_ID_STORAGE_KEY, newValue: updatedValue
    }))
    const restoredManager = createVisitorIdManager({ ttlHours: 24 }, options)
    expect(manager.getId()).toBe(persistentId)
    expect(restoredManager.getId()).toBe(persistentId)
    manager.stop()
    restoredManager.stop()
  })

  it('should ignore an older persistent storage event after session fallback', () => {
    const persistentStorage = createStorage()
    const sessionStorage = createStorage()
    sessionStorage.setItem(
      VISITOR_ID_STORAGE_KEY,
      JSON.stringify({
        id: 's00000000000000000000000000000002',
        createdAt: 2000
      })
    )
    const manager = createVisitorIdManager(
      { ttlHours: 24 },
      {
        localStorage: persistentStorage,
        sessionStorage,
        getNow: () => 3000,
        createIdentifier: createIdentifierSequence()
      }
    )

    window.dispatchEvent(
      new StorageEvent('storage', {
        key: VISITOR_ID_STORAGE_KEY,
        newValue: JSON.stringify({
          id: 'p00000000000000000000000000000001',
          createdAt: 1500
        })
      })
    )

    expect(manager.getId()).toBe('s00000000000000000000000000000002')
    manager.stop()
  })

  it('should support string, RegExp, and function matchers deterministically', () => {
    const globalRegExp = /\/v\d+\/orders/g

    expect(
      matchesVisitorIdUrl(
        ['https://api.example.com/'],
        'https://api.example.com/orders'
      )
    ).toBeTrue()
    expect(
      matchesVisitorIdUrl(
        ['https://api.example.com'],
        'https://api.example.com/orders'
      )
    ).toBeTrue()
    expect(
      matchesVisitorIdUrl(
        ['https://api.example.com'],
        'https://api.example.com.evil.test/orders'
      )
    ).toBeFalse()
    expect(
      matchesVisitorIdUrl(
        [globalRegExp],
        'https://gateway.example.com/v1/orders'
      )
    ).toBeTrue()
    expect(
      matchesVisitorIdUrl(
        [globalRegExp],
        'https://gateway.example.com/v1/orders'
      )
    ).toBeTrue()
    expect(
      matchesVisitorIdUrl(
        [(url) => url.indexOf('/security/') !== -1],
        'https://example.com/security/check'
      )
    ).toBeTrue()
    expect(
      matchesVisitorIdUrl(
        ['https://api.example.com/'],
        'https://other.example.com/'
      )
    ).toBeFalse()
    expect(globalRegExp.lastIndex).toBe(0)
  })

  it('should isolate matcher errors from requests', () => {
    const displayErrorSpy = spyOn(display, 'error')

    expect(
      matchesVisitorIdUrl(
        [
          () => {
            throw new Error('matcher failed')
          }
        ],
        'https://api.example.com/'
      )
    ).toBeFalse()
    expect(displayErrorSpy).toHaveBeenCalled()
  })

  describe('request injection', () => {
    let originalFetch
    let OriginalXMLHttpRequest
    let fetchSpy

    class FakeXMLHttpRequest extends EventTarget {
      static DONE = 4

      constructor() {
        super()
        this.readyState = 0
      this.status = 0
      this.requestHeaders = {}
      this.opened = false
      this.sent = false
    }

      open() {
        if (this.throwOnOpen) {
          throw new Error('open failed')
        }
        this.opened = true
        this.sent = false
      }

      send() {
        this.sent = true
      }

      setRequestHeader(name, value) {
        if (!this.opened || this.sent) {
          throw new Error('invalid XHR state')
        }
        const normalizedName = name.toLowerCase()
        const currentValue = this.requestHeaders[normalizedName]
        this.requestHeaders[normalizedName] = currentValue
          ? currentValue + ', ' + value
          : value
      }

      abort() {}
    }

    beforeEach(() => {
      originalFetch = window.fetch
      OriginalXMLHttpRequest = window.XMLHttpRequest
      window.XMLHttpRequest = FakeXMLHttpRequest
      fetchSpy = jasmine
        .createSpy('fetch')
        .and.returnValue(Promise.resolve(new Response(null, { status: 204 })))
      window.fetch = fetchSpy
    })

    afterEach(() => {
      window.fetch = originalFetch
      window.XMLHttpRequest = OriginalXMLHttpRequest
      resetFetchObservable()
    })

    it('should inject the same ID into matching XHR and Fetch requests only', () => {
      const visitorId = 'p11111111111111111111111111111111'
      const configuration = {
        isIntakeUrl: () => false,
        sessionSampleRate: 0,
        tracingSampleRate: 0,
        visitorId: {
          enabled: true,
          header: 'x-tw-vid',
          match: [
            /\/visitor-id\/regexp/,
            (url) => url.indexOf('/visitor-id/function') !== -1
          ]
        }
      }
      const manager = {
        getId: jasmine.createSpy('getId').and.returnValue(visitorId)
      }
      const collection = startVisitorIdRequestCollection(configuration, manager)
      const observedXhrContexts = []
      const observedFetchContexts = []
      const xhrSubscription = initXhrObservable().subscribe((context) => {
        if (context.state === 'start') {
          observedXhrContexts.push(context)
        }
      })
      const fetchSubscription = initFetchObservable().subscribe((context) => {
        if (context.state === 'start') {
          observedFetchContexts.push(context)
        }
      })

      const xhr = new XMLHttpRequest()
      xhr.open('GET', '/visitor-id/regexp')
      xhr.send()
      expect(xhr.requestHeaders['x-tw-vid']).toBe(visitorId)
      expect(observedXhrContexts[0].visitorId).toBe(visitorId)

      const unmatchedXhr = new XMLHttpRequest()
      unmatchedXhr.open('GET', '/unmatched')
      unmatchedXhr.send()
      expect(unmatchedXhr.requestHeaders['x-tw-vid']).toBeUndefined()

      window.fetch('/visitor-id/function', {
        headers: { 'x-existing': 'preserved' }
      })
      const fetchInit = fetchSpy.calls.mostRecent().args[1]
      expect(fetchInit.headers.get('x-existing')).toBe('preserved')
      expect(fetchInit.headers.get('x-tw-vid')).toBe(visitorId)
      expect(observedFetchContexts[0].visitorId).toBe(visitorId)
      expect(manager.getId).toHaveBeenCalledTimes(2)

      xhrSubscription.unsubscribe()
      fetchSubscription.unsubscribe()
      collection.stop()
    })

    ;[
      { tracingEnabled: false, matchOrigin: true },
      { tracingEnabled: false, matchOrigin: false },
      { tracingEnabled: true, matchOrigin: false }
    ].forEach(function (testCase) {
      const tracingEnabled = testCase.tracingEnabled
      it('should preserve cross-realm Request headers with tracing ' + tracingEnabled + ' and origin matching ' + testCase.matchOrigin, async () => {
        const iframe = document.createElement('iframe')
        document.body.appendChild(iframe)
        const url = location.origin + '/visitor-id/cross-realm'
        const match = testCase.matchOrigin ? location.origin : url
        const configuration = {
          isIntakeUrl: () => false,
          allowedTracingUrls: [{ match, traceType: TraceType.DDTRACE }],
          tracingSampleRate: 100,
          visitorId: { enabled: true, header: 'x-tw-vid', match: [match] }
        }
        const collection = startVisitorIdRequestCollection(configuration, {
          getId: () => 'p11111111111111111111111111111111'
        })
        const tracer = startTracer(configuration, {
          findTrackedSession: () => ({ id: '00000000-0000-0000-0000-000000000001' })
        })
        const traceSubscription = initFetchObservable().subscribe(function (context) {
          if (tracingEnabled && context.state === 'start') {
            tracer.traceFetch(context)
          }
        })
        try {
          const input = new iframe.contentWindow.Request(url, {
            method: 'POST', body: 'cross-realm-body', credentials: 'include',
            headers: { authorization: 'Bearer test-only', 'x-business': 'preserved' }
          })
          window.fetch(input)
          const args = fetchSpy.calls.mostRecent().args
          const sentRequest = new Request(args[0], args[1])
          expect(sentRequest.url).toBe(url)
          expect(sentRequest.method).toBe('POST')
          expect(sentRequest.credentials).toBe('include')
          expect(sentRequest.headers.get('authorization')).toBe('Bearer test-only')
          expect(sentRequest.headers.get('x-business')).toBe('preserved')
          expect(sentRequest.headers.get('x-tw-vid')).toBe('p11111111111111111111111111111111')
          expect(sentRequest.headers.has('x-datadog-trace-id')).toBe(tracingEnabled)
          expect(await sentRequest.text()).toBe('cross-realm-body')
        } finally {
          traceSubscription.unsubscribe()
          collection.stop()
          iframe.remove()
        }
      })
    })

    it('should inject with an unavailable native WeakSet', () => {
      const nativeWeakSet = window.WeakSet
      let collection
      try {
        window.WeakSet = undefined
        collection = startVisitorIdRequestCollection({
          isIntakeUrl: () => false,
          visitorId: { enabled: true, header: 'x-tw-vid', match: [location.origin] }
        }, { getId: () => 'p11111111111111111111111111111111' })
        const xhr = new XMLHttpRequest()
        xhr.open('GET', '/visitor-id/weak-set')
        xhr.send()
        expect(xhr.requestHeaders['x-tw-vid']).toBe('p11111111111111111111111111111111')
      } finally {
        window.WeakSet = nativeWeakSet
        if (collection) collection.stop()
      }
    })

    it('should reuse the first injected ID after a native send retry and an ID reset', () => {
      window.XMLHttpRequest = OriginalXMLHttpRequest
      const nativeSend = XMLHttpRequest.prototype.send
      const setHeader = spyOn(XMLHttpRequest.prototype, 'setRequestHeader').and.callThrough()
      const send = spyOn(XMLHttpRequest.prototype, 'send').and.callFake(function (body) {
        if (typeof body === 'symbol') return nativeSend.call(this, body)
      })
      let currentId = 'p11111111111111111111111111111111'
      const getId = jasmine.createSpy('getId').and.callFake(() => currentId)
      const collection = startVisitorIdRequestCollection({
        isIntakeUrl: () => false,
        visitorId: { enabled: true, header: 'x-tw-vid', match: [location.origin] }
      }, { getId })
      const visitorIds = []
      const subscription = initXhrObservable().subscribe(function (context) {
        if (context.state === 'start') visitorIds.push(context.visitorId)
      })
      try {
        const xhr = new XMLHttpRequest()
        xhr.open('POST', '/visitor-id/send-retry')
        expect(() => xhr.send(Symbol('invalid-body'))).toThrow()
        currentId = 'p22222222222222222222222222222222'
        xhr.send('valid-body')
        expect(send.calls.mostRecent().args).toEqual(['valid-body'])
        expect(setHeader.calls.allArgs()).toEqual([
          ['x-tw-vid', 'p11111111111111111111111111111111']
        ])
        expect(visitorIds).toEqual([
          'p11111111111111111111111111111111',
          'p11111111111111111111111111111111'
        ])
        expect(getId).toHaveBeenCalledTimes(1)
        xhr.dispatchEvent(new Event('loadend'))
        xhr.open('POST', '/visitor-id/reopened')
        xhr.send('new-request-body')
        expect(setHeader.calls.mostRecent().args).toEqual(['x-tw-vid', currentId])
        xhr.dispatchEvent(new Event('loadend'))
      } finally {
        subscription.unsubscribe()
        collection.stop()
      }
      const xhrAfterStop = new XMLHttpRequest()
      xhrAfterStop.open('POST', '/visitor-id/stopped')
      xhrAfterStop.setRequestHeader('x-tw-vid', 'caller-after-stop')
      xhrAfterStop.send('body-after-stop')
      expect(setHeader.calls.mostRecent().args).toEqual(['x-tw-vid', 'caller-after-stop'])
      expect(getId).toHaveBeenCalledTimes(2)
    })

    it('should protect header edits after a failed send and preserve errors after a successful send', async () => {
      window.XMLHttpRequest = OriginalXMLHttpRequest
      const setHeader = spyOn(XMLHttpRequest.prototype, 'setRequestHeader').and.callThrough()
      spyOn(display, 'warn')
      const collection = startVisitorIdRequestCollection({
        isIntakeUrl: () => false,
        visitorId: { enabled: true, header: 'x-tw-vid', match: [location.origin] }
      }, { getId: () => 'p11111111111111111111111111111111' })
      const xhr = new XMLHttpRequest()
      const completed = new Promise(resolve => xhr.addEventListener('loadend', resolve))
      try {
        xhr.open('GET', '/context.html')
        expect(() => xhr.send(Symbol('invalid-body'))).toThrow()
        xhr.setRequestHeader('x-tw-vid', 'caller-after-failure')
        xhr.send()
        expect(setHeader.calls.allArgs()).toEqual([
          ['x-tw-vid', 'p11111111111111111111111111111111']
        ])
        expect(() => xhr.setRequestHeader('x-tw-vid', 'caller-after-send')).toThrow()
        expect(() => xhr.send()).toThrow()
        expect(() => xhr.setRequestHeader('x-tw-vid', 'caller-after-duplicate-send')).toThrow()
        await completed
      } finally {
        xhr.abort()
        collection.stop()
      }
    })

    it('should replace a caller-provided Fetch header with the managed ID', () => {
      const displayWarnSpy = spyOn(display, 'warn')
      const configuration = {
        isIntakeUrl: () => false,
        visitorId: {
          enabled: true,
          header: 'x-tw-vid',
          match: [location.origin + '/visitor-id/']
        }
      }
      const collection = startVisitorIdRequestCollection(configuration, {
        getId: () => 'p11111111111111111111111111111111'
      })

      window.fetch('/visitor-id/conflict', {
        headers: { 'x-tw-vid': 'caller-value' }
      })

      const headers = fetchSpy.calls.mostRecent().args[1].headers
      expect(new Headers(headers).get('x-tw-vid')).toBe(
        'p11111111111111111111111111111111'
      )
      expect(displayWarnSpy).toHaveBeenCalled()
      collection.stop()
    })

    it('should replace the Visitor ID header on a Fetch Request input', () => {
      const displayWarnSpy = spyOn(display, 'warn')
      const configuration = {
        isIntakeUrl: () => false,
        visitorId: {
          enabled: true,
          header: 'x-tw-vid',
          match: [location.origin + '/visitor-id/']
        }
      }
      const collection = startVisitorIdRequestCollection(configuration, {
        getId: () => 'p11111111111111111111111111111111'
      })

      window.fetch(
        new Request(location.origin + '/visitor-id/request', {
          headers: { 'x-tw-vid': 'caller-value' }
        })
      )

      const [request, init] = fetchSpy.calls.mostRecent().args
      expect(init.headers.get('x-tw-vid')).toBe(
        'p11111111111111111111111111111111'
      )
      expect(request.headers.get('x-tw-vid')).toBe('caller-value')
      expect(displayWarnSpy).toHaveBeenCalled()
      collection.stop()
    })

    ;['inherited', 'non-enumerable'].forEach(function (fieldType) {
      it('should preserve ' + fieldType + ' Fetch options and business headers', async () => {
        const controller = new AbortController()
        const fields = {
          method: 'POST',
          body: 'business-payload',
          headers: { 'x-business': 'preserved' },
          credentials: 'include',
          signal: controller.signal
        }
        const init = fieldType === 'inherited' ? Object.create(fields) : {}
        if (fieldType === 'non-enumerable') {
          Object.keys(fields).forEach(function (field) {
            Object.defineProperty(init, field, { value: fields[field] })
          })
        }
        const collection = startVisitorIdRequestCollection({
          isIntakeUrl: () => false,
          visitorId: { enabled: true, header: 'x-tw-vid', match: [location.origin] }
        }, { getId: () => 'p11111111111111111111111111111111' })

        window.fetch(location.origin + '/visitor-id/options', init)

        const [input, sentInit] = fetchSpy.calls.mostRecent().args
        const request = new Request(input, sentInit)
        expect(request.method).toBe('POST')
        expect(await request.text()).toBe('business-payload')
        expect(request.credentials).toBe('include')
        expect(request.headers.get('x-business')).toBe('preserved')
        expect(request.headers.get('x-tw-vid')).toBe('p11111111111111111111111111111111')
        controller.abort()
        expect(request.signal.aborted).toBeTrue()
        expect(init.headers).toBe(fields.headers)
        collection.stop()
      })
    })

    it('should leave a caller Request body untouched while preserving init overrides', async () => {
      const collection = startVisitorIdRequestCollection({
        isIntakeUrl: () => false,
        visitorId: { enabled: true, header: 'x-tw-vid', match: [location.origin] }
      }, { getId: () => 'p11111111111111111111111111111111' })
      const body = new ReadableStream({
        start(controller) {
          controller.enqueue(new TextEncoder().encode('stream-payload'))
          controller.close()
        }
      })
      const input = new Request(location.origin + '/visitor-id/request-body', {
        method: 'POST', body, duplex: 'half', credentials: 'include',
        headers: { 'x-business': 'preserved' }
      })
      window.fetch(input, { credentials: 'omit' })

      const [sentInput, sentInit] = fetchSpy.calls.mostRecent().args
      expect(sentInput).toBe(input)
      expect(input.bodyUsed).toBeFalse()
      expect(input.body.locked).toBeFalse()
      expect(input.headers.has('x-tw-vid')).toBeFalse()
      const request = new Request(sentInput, sentInit)
      expect(request.credentials).toBe('omit')
      expect(request.headers.get('x-business')).toBe('preserved')
      expect(await request.text()).toBe('stream-payload')
      collection.stop()
    })

    it('should read each Fetch option getter once with its original receiver', () => {
      const reads = { body: 0, credentials: 0 }
      const prototype = {
        get credentials() {
          expect(this).toBe(init)
          reads.credentials += 1
          return 'include'
        }
      }
      const init = Object.create(prototype)
      Object.defineProperty(init, 'body', {
        enumerable: true,
        get() {
          expect(this).toBe(init)
          reads.body += 1
          return undefined
        }
      })
      const collection = startVisitorIdRequestCollection({
        isIntakeUrl: () => false,
        visitorId: { enabled: true, header: 'x-tw-vid', match: [location.origin] }
      }, { getId: () => 'p11111111111111111111111111111111' })
      window.fetch(location.origin + '/visitor-id/getters', init)
      expect(reads).toEqual({ body: 1, credentials: 1 })
      expect(fetchSpy.calls.mostRecent().args[1].credentials).toBe('include')
      collection.stop()
    })

    it('should inject into a used Request when init provides a new body and headers', async () => {
      const collection = startVisitorIdRequestCollection({
        isIntakeUrl: () => false,
        visitorId: { enabled: true, header: 'x-tw-vid', match: [location.origin] }
      }, { getId: () => 'p11111111111111111111111111111111' })
      const input = new Request(location.origin + '/visitor-id/reused-body', {
        method: 'POST', body: 'old-body', headers: { 'x-old': 'old' }
      })
      await input.text()
      window.fetch(input, { body: 'new-body', headers: { 'x-new': 'new' } })

      const [sentInput, sentInit] = fetchSpy.calls.mostRecent().args
      const request = new Request(sentInput, sentInit)
      expect(request.headers.has('x-old')).toBeFalse()
      expect(request.headers.get('x-new')).toBe('new')
      expect(request.headers.get('x-tw-vid')).toBe('p11111111111111111111111111111111')
      expect(await request.text()).toBe('new-body')
      collection.stop()
    })

    it('should reserve the header before native OPENED callbacks set headers and send', () => {
      window.XMLHttpRequest = OriginalXMLHttpRequest
      const setHeader = spyOn(XMLHttpRequest.prototype, 'setRequestHeader').and.callThrough()
      spyOn(XMLHttpRequest.prototype, 'send')
      spyOn(display, 'warn')
      const collection = startVisitorIdRequestCollection({
        isIntakeUrl: () => false,
        visitorId: { enabled: true, header: 'x-tw-vid', match: [location.origin] }
      }, { getId: () => 'p11111111111111111111111111111111' })
      const xhr = new XMLHttpRequest()
      xhr.onreadystatechange = function () {
        if (xhr.readyState === XMLHttpRequest.OPENED) {
          xhr.setRequestHeader('x-tw-vid', 'caller-value')
          xhr.send()
        }
      }

      xhr.open('GET', '/visitor-id/native-open')

      expect(setHeader.calls.allArgs()).toEqual([
        ['x-tw-vid', 'p11111111111111111111111111111111']
      ])
      collection.stop()
    })

    it('should preserve native XHR open errors and leave failed requests unreserved', () => {
      window.XMLHttpRequest = OriginalXMLHttpRequest
      const collection = startVisitorIdRequestCollection({
        isIntakeUrl: () => false,
        visitorId: { enabled: true, header: 'x-tw-vid', match: [location.origin] }
      }, { getId: () => 'p11111111111111111111111111111111' })
      const xhr = new XMLHttpRequest()
      let openError
      try {
        xhr.open('GET', 'http://[')
      } catch (error) {
        openError = error
      }
      expect(openError.name).toBe('SyntaxError')
      expect(() => xhr.setRequestHeader('x-tw-vid', 'caller')).toThrow()
      collection.stop()
    })

    it('should replace caller-provided XHR header values with one managed ID', () => {
      const displayWarnSpy = spyOn(display, 'warn')
      const configuration = {
        isIntakeUrl: () => false,
        visitorId: {
          enabled: true,
          header: 'x-tw-vid',
          match: [location.origin + '/visitor-id/']
        }
      }
      const collection = startVisitorIdRequestCollection(configuration, {
        getId: () => 'p11111111111111111111111111111111'
      })
      const xhr = new XMLHttpRequest()

      xhr.open('GET', '/visitor-id/conflict')
      xhr.setRequestHeader('X-TW-VID', 'caller-value')
      xhr.setRequestHeader('x-tw-vid', 'another-caller-value')
      xhr.send()

      expect(xhr.requestHeaders['x-tw-vid']).toBe(
        'p11111111111111111111111111111111'
      )
      expect(displayWarnSpy).toHaveBeenCalled()
      collection.stop()
    })

    it('should leave a caller-provided XHR header unchanged on unmatched requests', () => {
      const configuration = {
        isIntakeUrl: () => false,
        visitorId: {
          enabled: true,
          header: 'x-tw-vid',
          match: [location.origin + '/visitor-id/']
        }
      }
      const collection = startVisitorIdRequestCollection(configuration, {
        getId: () => 'p11111111111111111111111111111111'
      })
      const xhr = new XMLHttpRequest()

      xhr.open('GET', '/unmatched')
      xhr.setRequestHeader('x-tw-vid', 'caller-value')
      expect(xhr.requestHeaders['x-tw-vid']).toBe('caller-value')
      xhr.send()

      expect(xhr.requestHeaders['x-tw-vid']).toBe('caller-value')
      collection.stop()
    })

    it('should preserve native header errors after a failed XHR open', () => {
      const configuration = {
        isIntakeUrl: () => false,
        visitorId: {
          enabled: true,
          header: 'x-tw-vid',
          match: [location.origin + '/visitor-id/']
        }
      }
      const manager = {
        getId: jasmine.createSpy('getId')
      }
      const collection = startVisitorIdRequestCollection(
        configuration,
        manager
      )
      const xhr = new XMLHttpRequest()
      xhr.throwOnOpen = true

      expect(() => xhr.open('GET', '/visitor-id/failed-open')).toThrowError(
        'open failed'
      )
      expect(() =>
        xhr.setRequestHeader('x-tw-vid', 'caller-value')
      ).toThrowError('invalid XHR state')
      expect(manager.getId).not.toHaveBeenCalled()
      collection.stop()
    })

    it('should expose the reserved context key', () => {
      expect(VISITOR_ID_CONTEXT_KEY).toBe('visitor_id')
    })
  })
})
