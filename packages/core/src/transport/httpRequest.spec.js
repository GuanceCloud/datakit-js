import { createHttpRequest, fetchStrategyWithFallback } from './httpRequest'
import { INITIAL_BACKOFF_TIME, MAX_QUEUE_BYTES_COUNT } from './sendWithRetryStrategy'

describe('httpRequest', () => {
  let originalKeepaliveBudget
  let OriginalXMLHttpRequest
  let originalFetch
  let originalRequest
  let originalSendBeacon

  class FakeXMLHttpRequest extends EventTarget {
    constructor() {
      super()
      this.status = 0
      this.headers = {}
      this.open = jasmine.createSpy('open')
      this.send = jasmine.createSpy('send')
      this.abort = jasmine.createSpy('abort').and.callFake(() => {
        this.dispatchEvent(new Event('loadend'))
      })
      this.setRequestHeader = jasmine
        .createSpy('setRequestHeader')
        .and.callFake((name, value) => {
          this.headers[name] = value
        })
      FakeXMLHttpRequest.instances.push(this)
    }
  }

  FakeXMLHttpRequest.instances = []

  beforeEach(() => {
    // Other suites can leave mock fetches unresolved. Give this page fixture its own budget.
    originalKeepaliveBudget = window.__gcBrowserKeepalive
    window.__gcBrowserKeepalive = { bytes: 0 }
    OriginalXMLHttpRequest = window.XMLHttpRequest
    originalFetch = window.fetch
    originalRequest = window.Request
    originalSendBeacon = navigator.sendBeacon
    FakeXMLHttpRequest.instances = []
    window.XMLHttpRequest = FakeXMLHttpRequest
  })

  afterEach(() => {
    if (originalKeepaliveBudget) window.__gcBrowserKeepalive = originalKeepaliveBudget
    else delete window.__gcBrowserKeepalive
    window.XMLHttpRequest = OriginalXMLHttpRequest
    window.fetch = originalFetch
    window.Request = originalRequest
    navigator.sendBeacon = originalSendBeacon
  })

  describe('without native WeakSet', () => {
    let originalWeakSet

    beforeEach(() => {
      originalWeakSet = window.WeakSet
      window.WeakSet = undefined
    })

    afterEach(() => {
      window.WeakSet = originalWeakSet
    })

    function createRequest() {
      return createHttpRequest(
        'https://example.com/rum',
        60000,
        3,
        jasmine.createSpy('reportError')
      )
    }

    it('initializes and sends ordinary RUM through fetch', async () => {
      window.fetch = jasmine.createSpy('fetch').and.returnValue(
        Promise.resolve({ status: 200, type: 'basic' })
      )
      const request = createRequest()
      request.send({ data: 'ordinary-rum', bytesCount: 12 })
      expect(window.fetch).toHaveBeenCalledOnceWith(
        'https://example.com/rum?precision=ms',
        jasmine.objectContaining({ body: 'ordinary-rum' })
      )
      await Promise.resolve()
      await Promise.resolve()
      expect(request.$rPendingBytes()).toBe(0)
    })

    it('initializes and sends ordinary RUM through XHR without fetch', () => {
      window.fetch = undefined
      const request = createRequest()
      request.send({ data: 'ordinary-rum', bytesCount: 12 })
      const xhr = FakeXMLHttpRequest.instances[0]
      expect(xhr.send).toHaveBeenCalledOnceWith('ordinary-rum')
      xhr.status = 200
      xhr.dispatchEvent(new Event('loadend'))
      expect(request.$rPendingBytes()).toBe(0)
    })

    it('preserves legacy exit beacon and XHR fallback without fetch', () => {
      window.fetch = undefined
      const request = createRequest()
      navigator.sendBeacon = jasmine.createSpy('sendBeacon').and.returnValue(true)
      request.sendOnExit({ data: 'beacon', bytesCount: 6 })
      expect(navigator.sendBeacon).toHaveBeenCalledOnceWith(
        'https://example.com/rum?precision=ms', 'beacon'
      )
      expect(FakeXMLHttpRequest.instances.length).toBe(0)
      navigator.sendBeacon.and.returnValue(false)
      request.sendOnExit({ data: 'fallback', bytesCount: 8 })
      expect(FakeXMLHttpRequest.instances[0].send).toHaveBeenCalledOnceWith('fallback')
    })

    it('deduplicates Replay exit payloads using the compatible set', () => {
      const request = createRequest()
      const payload = { data: 'replay', bytesCount: 6, $rEnforceOrder: true }
      navigator.sendBeacon = jasmine.createSpy('sendBeacon').and.returnValue(true)
      expect(request.sendOnExit(payload, 60000).$rBytesCount).toBe(6)
      expect(request.sendOnExit(payload, 59994).$rBytesCount).toBe(0)
      expect(navigator.sendBeacon).toHaveBeenCalledTimes(1)
    })
  })

  for (const transport of ['fetch', 'fetch without keepalive', 'XHR']) {
    it('preserves simple cross-origin exit posts through ' + transport, () => {
      const sends = []
      const crossOrigin = 'https://intake.example'
      if (transport === 'XHR') window.fetch = undefined
      else window.fetch = (url, options) => {
        sends.push(options)
        return Promise.resolve({ status: 200 })
      }
      if (transport !== 'fetch') {
        window.Request = undefined
        navigator.sendBeacon = () => false
      }
      const crossRequest = createHttpRequest(crossOrigin, 60000)
      const localRequest = createHttpRequest('/intake', 60000)
      const text = { data: 'line', bytesCount: 4 }
      crossRequest.sendOnExit(text)
      localRequest.sendOnExit({ ...text })
      crossRequest.send({ ...text })
      crossRequest.sendOnExit({ ...text, type: 'application/json' })
      const requests = transport === 'XHR' ? FakeXMLHttpRequest.instances : sends
      expect(requests[0].headers).toEqual({})
      expect(requests[1].headers['x-client-timestamp']).toEqual(jasmine.any(String))
      expect(requests[2].headers['x-client-timestamp']).toEqual(jasmine.any(String))
      expect(requests[3].headers).toEqual({ 'Content-Type': 'application/json' })
      if (transport === 'fetch') expect(requests[0].keepalive).toBeTrue()
    })
  }

  for (const bytesCount of [100, 65000]) {
    it('keeps hidden Replay cross-origin simple through the regular queue, bytes=' + bytesCount, () => {
      window.fetch = jasmine.createSpy('fetch').and.resolveTo({ status: 200 })
      const request = createHttpRequest('https://intake.example/replay', 60000)
      request.send({
        data: new FormData(), bytesCount, $rEnforceOrder: true, $rPageHidden: true, $rKeepalive: bytesCount <= 60000
      })
      const options = window.fetch.calls.first().args[1]
      expect(options.headers).toEqual({})
      expect(!!options.keepalive).toBe(bytesCount <= 60000)
    })
  }

  it('uses the effective document origin for inherited and opaque frames, with a legacy fallback', () => {
    const original = Object.getOwnPropertyDescriptor(window, 'origin')
    window.fetch = jasmine.createSpy('fetch').and.resolveTo({ status: 200 })
    function send(endpoint, origin) {
      Object.defineProperty(window, 'origin', { configurable: true, value: origin })
      createHttpRequest(endpoint, 60000).sendOnExit({ data: 'line', bytesCount: 4 })
      return window.fetch.calls.mostRecent().args[1].headers['x-client-timestamp']
    }
    try {
      expect(send('https://parent.example/intake', 'https://parent.example')).toEqual(jasmine.any(String))
      expect(send(location.origin + '/intake', 'null')).toBeUndefined()
      expect(send('/intake', undefined)).toEqual(jasmine.any(String))
    } finally {
      if (original) Object.defineProperty(window, 'origin', original)
      else delete window.origin
    }
  })

  it('should use fetch without keepalive for regular requests', async () => {
    const onResponse = jasmine.createSpy('onResponse')
    window.fetch = jasmine
      .createSpy('fetch')
      .and.returnValue(Promise.resolve({ status: 202, type: 'basic' }))

    fetchStrategyWithFallback(
      'https://example.com/rum',
      {
        data: 'payload',
        bytesCount: 10,
        type: 'text/plain',
        encoding: 'gzip'
      },
      onResponse
    )

    await Promise.resolve()

    expect(window.fetch).toHaveBeenCalledWith(
      'https://example.com/rum?precision=ms&encoding=gzip',
      jasmine.objectContaining({
        method: 'POST',
        body: 'payload',
        mode: 'cors',
        headers: jasmine.objectContaining({
          'Content-Type': 'text/plain',
          'x-client-timestamp': jasmine.any(String)
        })
      })
    )
    expect(window.fetch.calls.mostRecent().args[1].keepalive).toBeUndefined()
    expect(onResponse).toHaveBeenCalledWith({ status: 202, type: 'basic' })
  })

  it('should use fetch without keepalive for FormData payloads', async () => {
    const onResponse = jasmine.createSpy('onResponse')
    const formData = new FormData()
    formData.append('segment', new Blob(['payload']), 'segment')
    window.fetch = jasmine
      .createSpy('fetch')
      .and.returnValue(Promise.resolve({ status: 202, type: 'basic' }))

    fetchStrategyWithFallback(
      'https://example.com/rum',
      {
        data: formData,
        bytesCount: 10
      },
      onResponse
    )

    await Promise.resolve()

    expect(window.fetch).toHaveBeenCalledWith(
      'https://example.com/rum?precision=ms',
      jasmine.objectContaining({
        method: 'POST',
        body: formData,
        mode: 'cors',
        headers: jasmine.objectContaining({
          'x-client-timestamp': jasmine.any(String)
        })
      })
    )
    expect(window.fetch.calls.mostRecent().args[1].keepalive).toBeUndefined()
    expect(onResponse).toHaveBeenCalledWith({ status: 202, type: 'basic' })
  })

  it('should use fetch keepalive when the payload requests it', async () => {
    const onResponse = jasmine.createSpy('onResponse')
    const formData = new FormData()
    formData.append('segment', new Blob(['payload']), 'segment')
    window.fetch = jasmine
      .createSpy('fetch')
      .and.returnValue(Promise.resolve({ status: 202, type: 'basic' }))

    fetchStrategyWithFallback(
      'https://example.com/replay',
      {
        data: formData,
        bytesCount: 10,
        $rKeepalive: true
      },
      onResponse
    )

    await Promise.resolve()

    expect(window.fetch.calls.mostRecent().args[1].keepalive).toBeTrue()
    expect(onResponse).toHaveBeenCalledWith({ status: 202, type: 'basic' })
  })

  it('sends five overlapping exit batches once and shares keepalive capacity across transports', async () => {
    const requests = ['/logs', '/rum'].map(url => createHttpRequest(url, 60000, 3, () => {}))
    const attempts = []
    window.fetch = (_url, options) => new Promise((resolve, reject) => {
      attempts.push({ options, resolve, reject })
    })
    const send = i => {
      const data = String(i).repeat(14900)
      requests[i % 2].sendOnExit({ data, bytesCount: data.length })
    }
    for (let i = 0; i < 5; i++) send(i)
    expect(attempts.map(a => !!a.options.keepalive)).toEqual([true, true, true, true, false])
    attempts[0].reject(new TypeError('response lost'))
    await Promise.resolve()
    await Promise.resolve()
    send(5)
    expect(attempts.map(a => a.options.body[0])).toEqual(['0', '1', '2', '3', '4', '5'])
    expect(attempts[5].options.keepalive).toBeTrue()
    attempts.slice(1).forEach(a => a.resolve({ status: 200 }))
    await Promise.resolve()
  })

  it('accounts for an admitted Replay beacon before choosing transport for three exit logs', () => {
    const replay = createHttpRequest('/replay', 60000)
    const logs = createHttpRequest('/logs', 60000)
    const attempts = []
    window.fetch = (_url, options) => {
      attempts.push(options)
      return new Promise(() => {})
    }
    navigator.sendBeacon = jasmine.createSpy('beacon').and.returnValue(true)
    const segment = { data: new FormData(), bytesCount: 38000, $rExitBytesCount: 40048, $rEnforceOrder: true }
    expect(replay.sendOnExit(segment, 60000).$rCurrentPayloadSent).toBeTrue()
    for (let i = 0; i < 3; i++) logs.sendOnExit({ data: String(i).repeat(13000), bytesCount: 13000 })
    expect(navigator.sendBeacon).toHaveBeenCalledTimes(1)
    expect(attempts.map(a => a.body[0])).toEqual(['0', '1', '2'])
    expect(attempts.map(a => !!a.keepalive)).toEqual([true, false, false])
  })

  it('releases only the completed beacon or one explicitly refused by the browser', () => {
    const observers = []
    spyOn(window, 'PerformanceObserver').and.callFake(function (callback) {
      observers.push(callback)
      return { observe() {}, disconnect() {} }
    })
    const replay = createHttpRequest('/replay', 60000)
    const logs = createHttpRequest('/logs', 60000)
    window.fetch = jasmine.createSpy('fetch').and.returnValue(new Promise(() => {}))
    navigator.sendBeacon = jasmine.createSpy('sendBeacon').and.returnValues(false, true, true)
    const segment = () => ({ data: 'segment', bytesCount: 20000, $rEnforceOrder: true })
    createHttpRequest('/refused', 60000).sendOnExit(segment(), 60000)
    expect(window.__gcBrowserKeepalive.bytes).toBe(0)
    replay.sendOnExit(segment(), 60000)
    replay.sendOnExit(segment(), 60000)
    const url = navigator.sendBeacon.calls.mostRecent().args[0]
    // WebKit drops fragments and reports this upload as 'other'.
    const name = url.split('#')[0]
    const completed = { getEntries: () => [{ name, initiatorType: 'other', responseEnd: 123 }] }
    expect(observers.length).toBe(2) // The refused attempt disconnected; the two admitted beacons share one observer.
    observers.forEach(cb => cb(completed))
    observers.forEach(cb => cb(completed))
    expect(window.__gcBrowserKeepalive.bytes).toBe(20000)
    logs.sendOnExit({ data: 'log', bytesCount: 40000 })
    expect(window.fetch.calls.mostRecent().args[1].keepalive).toBeTrue()
  })

  it('sends a refused beacon through the queue even if listener cleanup throws', async () => {
    const remove = document.removeEventListener
    spyOn(document, 'removeEventListener').and.callFake(function (...args) {
      remove.apply(this, args)
      if (args[0] === 'securitypolicyviolation') throw Error('host cleanup failed')
    })
    navigator.sendBeacon = jasmine.createSpy('beacon').and.returnValue(false)
    window.fetch = jasmine.createSpy('fetch').and.resolveTo({ status: 200 })
    const request = createHttpRequest('/replay', 60000)
    request.sendOnExit({ data: 'head', bytesCount: 4 }, 60000)
    await Promise.resolve()
    expect(window.fetch).toHaveBeenCalledTimes(1)
    expect(window.fetch.calls.first().args[1].body).toBe('head')
    expect(request.$rPendingBytes()).toBe(0)
    expect(window.__gcBrowserKeepalive.bytes).toBe(0)
  })

  it('releases only a trusted enforced connect-src block for the exact pending beacon', () => {
    const listen = spyOn(document, 'addEventListener').and.callThrough()
    navigator.sendBeacon = jasmine.createSpy('beacon').and.returnValue(true)
    const request = createHttpRequest('/replay', 60000)
    for (let i = 0; i < 2; i++) request.sendOnExit({ data: 'abc', bytesCount: 3 }, 60000)
    const [first, second] = navigator.sendBeacon.calls.allArgs().map(args => args[0])
    const onViolation = listen.calls.allArgs().find(args => args[0] === 'securitypolicyviolation')[1]
    const block = { blockedURI: first, disposition: 'enforce', effectiveDirective: 'connect-src', isTrusted: true }
    for (const change of [{ blockedURI: location.origin }, { disposition: 'report' },
      { effectiveDirective: 'img-src' }, { isTrusted: false }]) {
      onViolation({ ...block, ...change })
    }
    expect(window.__gcBrowserKeepalive.bytes).toBe(6)
    onViolation(block)
    onViolation(block)
    expect(window.__gcBrowserKeepalive.bytes).toBe(3)
    onViolation({ ...block, blockedURI: second })
    expect(window.__gcBrowserKeepalive.bytes).toBe(0)
    expect(window.__gcBrowserKeepalive.beacons).toBeUndefined()
    expect(navigator.sendBeacon).toHaveBeenCalledTimes(2)
  })

  describe('reconnect at the queue limit', () => {
    let originalOnline
    beforeEach(() => { originalOnline = Object.getOwnPropertyDescriptor(navigator, 'onLine') })
    afterEach(() => {
      if (originalOnline) Object.defineProperty(navigator, 'onLine', originalOnline)
      else delete navigator.onLine
    })
    for (const mode of ['budget', 'beacon refusal', 'legacy refusal']) {
      it('preserves ordinary headers when draining the offline queue after ' + mode, async () => {
        let online = false
        Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => online })
        if (mode === 'legacy refusal') window.Request = undefined
        navigator.sendBeacon = () => false
        const requests = []
        window.fetch = (_url, options) => {
          requests.push(options)
          return Promise.resolve({ status: 200 })
        }
        const request = createHttpRequest('https://intake.example/replay', 60000)
        const segment = data => ({ data, bytesCount: 5, $rEnforceOrder: true })
        request.send(segment('first'))
        request.send(segment('second'))
        online = true
        if (mode === 'legacy refusal') request.sendOnExit(segment('current'))
        else request.$rDrainOnExit(mode === 'budget' ? 0 : 60000)
        await new Promise(resolve => setTimeout(resolve, 0))
        expect(requests.map(r => r.body)).toEqual(mode === 'legacy refusal'
          ? ['first', 'second', 'current'] : ['first', 'second'])
        expect(requests.slice(0, 2).every(r => !!r.headers['x-client-timestamp'])).toBeTrue()
        if (mode === 'legacy refusal') expect(requests[2].headers['x-client-timestamp']).toBeUndefined()
        request.send(segment('ordinary'))
        expect(requests[requests.length - 1].headers['x-client-timestamp']).toEqual(jasmine.any(String))
      })
    }

    for (const mode of ['keepalive', 'legacy-refused']) {
      it('protects only the reconnect prefix when online traffic keeps the queue busy: ' + mode, async () => {
        let online = false
        Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => online })
        if (mode === 'legacy-refused') window.Request = undefined
        navigator.sendBeacon = () => false
        const calls = []
        const replies = []
        window.fetch = (_url, options) => {
          calls.push(options.body)
          return new Promise(resolve => replies.push(() => resolve({ status: 200 })))
        }
        const request = createHttpRequest('/logs', 60000)
        const large = data => ({ data, bytesCount: 50000 })
        request.send(large('offline A'))
        request.send(large('offline B'))
        online = true
        request.send(large('wake'))
        request.send(large('ordinary'))
        request.sendOnExit({ data: 'during recovery', bytesCount: 1 })
        expect(calls).toEqual(['offline A'])
        replies[0](); await Promise.resolve()
        expect(calls).toEqual(['offline A', 'offline B'])
        replies[1](); await Promise.resolve()
        expect(calls).toEqual(['offline A', 'offline B', 'wake'])
        request.sendOnExit({ data: 'after recovery', bytesCount: 1 })
        expect(calls[3]).toBe('after recovery')
        for (const reply of replies.slice(2)) { reply(); await Promise.resolve() }
        expect(calls).toEqual(['offline A', 'offline B', 'wake', 'after recovery', 'ordinary', 'during recovery'])
        replies.slice(4).forEach(reply => reply())
        await Promise.resolve()
        expect(request.$rPendingBytes()).toBe(0)
      })
    }

    for (const mode of ['regular', 'keepalive', 'legacy', 'legacy-refused']) {
      it('preserves the full offline FIFO and its waking batch through ' + mode, async () => {
        let online = false
        Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => online })
        const legacy = mode.indexOf('legacy') === 0
        if (legacy) window.Request = undefined
        const attempts = []
        const request = createHttpRequest('/logs', 60000)
        const old = Array.from({ length: 512 }, (_, i) => String(i))
        function accept(body) {
          attempts.push(body)
          if (body === old[1]) request.sendOnExit({ data: 'nested', bytesCount: 6 })
        }
        window.fetch = (_url, options) => {
          accept(options.body)
          return Promise.resolve({ status: 200 })
        }
        navigator.sendBeacon = jasmine.createSpy('beacon').and.callFake((_url, body) => {
          if (mode === 'legacy-refused') return false
          accept(body)
          return true
        })
        old.forEach(data => request.send({ data, bytesCount: MAX_QUEUE_BYTES_COUNT / old.length }))
        expect(request.$rPendingBytes()).toBe(MAX_QUEUE_BYTES_COUNT)
        expect(attempts).toEqual([])
        online = true
        const wake = { data: 'wake', bytesCount: 4 }
        if (mode === 'regular') request.send(wake)
        else request.sendOnExit(wake)
        await new Promise(resolve => setTimeout(resolve, 0))
        window.dispatchEvent(new Event('online'))
        expect(attempts).toEqual([...old, 'wake', 'nested'])
        expect(request.$rPendingBytes()).toBe(0)
        if (legacy) expect(navigator.sendBeacon).toHaveBeenCalled()
      })
    }
  })

  for (const mode of ['keepalive', 'legacy', 'legacy-refused']) {
    it('sends the last online exit batch once despite an ordinary backlog: ' + mode, async () => {
      if (mode !== 'keepalive') window.Request = undefined
      const sent = []
      const replies = []
      window.fetch = (_url, options) => {
        sent.push([options.body, options.keepalive ? 'keepalive' : 'fetch'])
        return new Promise(resolve => replies.push(() => resolve({ status: 200 })))
      }
      navigator.sendBeacon = (_url, body) => {
        if (mode === 'legacy-refused') return false
        sent.push([body, 'beacon'])
        return true
      }
      const request = createHttpRequest('/logs', 16384)
      const exit = { data: 'exit', bytesCount: 4 }
      for (let i = 0; i < 6; i++) request.send({ data: i, bytesCount: 15000 })
      expect(sent.length).toBe(5)
      request.sendOnExit(exit)
      request.sendOnExit(exit)
      expect(sent.slice(5)).toEqual([['exit', mode === 'legacy' ? 'beacon' :
        mode === 'keepalive' ? 'keepalive' : 'fetch']])
      for (const reply of replies) { reply(); await Promise.resolve() }
      expect(sent.map(attempt => attempt[0])).toEqual([0, 1, 2, 3, 4, 'exit', 5])
      expect(request.$rPendingBytes()).toBe(0)
    })
  }

  it('keeps bytes reserved after response headers until the intake body finishes', async () => {
    const request = createHttpRequest('/logs', 60000, 3, () => {})
    let stream
    const body = new ReadableStream({ start(controller) { stream = controller } })
    const calls = []
    window.fetch = (_url, options) => {
      calls.push(!!options.keepalive)
      return Promise.resolve({ status: 200, body: calls.length === 1 ? body : null })
    }
    const data = 'x'.repeat(40000)
    const exit = () => request.sendOnExit({ data, bytesCount: data.length })
    exit()
    await Promise.resolve()
    exit()
    stream.close()
    await Promise.resolve()
    await Promise.resolve()
    exit()
    await Promise.resolve()
    expect(calls).toEqual([true, false, true])
  })

  it('restores keepalive capacity when fetch throws synchronously', async () => {
    const request = createHttpRequest('/logs', 60000, 3, () => {})
    const calls = []
    window.fetch = (_url, options) => {
      calls.push(!!options.keepalive)
      if (calls.length === 1) throw new Error('host fetch threw')
      return Promise.resolve({ status: 200 })
    }
    const data = 'x'.repeat(50000)
    request.sendOnExit({ data, bytesCount: data.length })
    request.sendOnExit({ data, bytesCount: data.length })
    await Promise.resolve()
    expect(calls).toEqual([true, true])
  })

  for (const reason of ['exceeds the budget', 'is refused']) {
    it('hands off the full exit FIFO after the 429 head leaves and the next beacon ' + reason, async () => {
      jasmine.clock().install()
      try {
        const request = createHttpRequest('/replay', 60000, 3, () => {})
        const attempts = []
        window.fetch = (_url, options) => {
          attempts.push(options.body)
          return Promise.resolve({ status: attempts.length === 1 ? 429 : 200 })
        }
        navigator.sendBeacon = jasmine.createSpy('beacon').and.callFake((_url, data) => data === 'head')
        const ordered = (data, bytesCount) => ({ data, bytesCount, $rEnforceOrder: true })
        request.send(ordered('head', 30000))
        const refused = reason === 'is refused'
        request.send(ordered('suffix', refused ? 1000 : MAX_QUEUE_BYTES_COUNT - 30000))
        if (refused) request.send(ordered('padding', MAX_QUEUE_BYTES_COUNT - 31000))
        await Promise.resolve()
        expect(request.$rPendingBytes()).toBe(MAX_QUEUE_BYTES_COUNT)
        const result = request.sendOnExit(ordered('tail', 1), 60000)
        expect(result.$rBytesCount).toBe(30000)
        expect(attempts).toEqual(['head', 'suffix'])
        await Promise.resolve()
        await Promise.resolve()
        await Promise.resolve()
        jasmine.clock().tick(INITIAL_BACKOFF_TIME)
        expect(attempts).toEqual(refused ? ['head', 'suffix', 'padding', 'tail'] : ['head', 'suffix', 'tail'])
        expect(navigator.sendBeacon.calls.allArgs().map(args => args[1])).toEqual(refused ? ['head', 'suffix'] : ['head'])
        expect(request.$rPendingBytes()).toBe(0)
      } finally {
        jasmine.clock().uninstall()
      }
    })
  }

  it('releases a provisional exit tail when no queued prefix can leave', async () => {
    jasmine.clock().install()
    try {
      const request = createHttpRequest('/replay', 60000, 3, () => {})
      const attempts = []
      window.fetch = (_url, options) => {
        attempts.push(options.body)
        return Promise.resolve({ status: attempts.length === 1 ? 429 : 200 })
      }
      request.send({ bytesCount: MAX_QUEUE_BYTES_COUNT, data: 'prefix', $rEnforceOrder: true })
      await Promise.resolve()
      await Promise.resolve()
      const drop = jasmine.createSpy('drop')
      for (let i = 0; i < 2; i++) {
        const result = request.sendOnExit({ bytesCount: 1, data: 'tail', $rOnPermanentDrop: drop }, 60000)
        expect(result.$rPending).toBeFalse()
        expect(request.$rPendingBytes()).toBe(MAX_QUEUE_BYTES_COUNT)
      }
      expect(drop.calls.allArgs()).toEqual([['queue_full'], ['queue_full']])
      expect(attempts).toEqual(['prefix'])
      jasmine.clock().tick(INITIAL_BACKOFF_TIME)
      await Promise.resolve()
      expect(request.$rPendingBytes()).toBe(0)
      expect(attempts).toEqual(['prefix', 'prefix'])
    } finally {
      jasmine.clock().uninstall()
    }
  })

  it('should expose bytes retained by an ongoing request', async () => {
    var resolveRequest
    window.fetch = jasmine.createSpy('fetch').and.returnValue(
      new Promise((resolve) => {
        resolveRequest = resolve
      })
    )
    const request = createHttpRequest(
      'https://example.com/replay',
      1024,
      -1,
      jasmine.createSpy('reportError')
    )

    request.send({ data: 'payload', bytesCount: 10 })
    expect(request.$rPendingBytes()).toBe(10)

    resolveRequest({ status: 202, type: 'basic' })
    await Promise.resolve()
    expect(request.$rPendingBytes()).toBe(0)
  })

  it('should fallback to xhr when fetch is unavailable', () => {
    const onResponse = jasmine.createSpy('onResponse')
    window.fetch = undefined

    fetchStrategyWithFallback(
      'https://example.com/rum?token=1',
      {
        data: 'payload',
        bytesCount: 10,
        type: 'text/plain'
      },
      onResponse
    )

    const request = FakeXMLHttpRequest.instances[0]
    expect(request.open).toHaveBeenCalledWith(
      'POST',
      'https://example.com/rum?token=1&precision=ms',
      true
    )
    expect(request.headers['Content-Type']).toBe('text/plain')
    expect(request.headers['x-client-timestamp']).toEqual(jasmine.any(String))
    expect(request.send).toHaveBeenCalledWith('payload')

    request.status = 204
    request.dispatchEvent(new Event('loadend'))

    expect(onResponse).toHaveBeenCalledWith({ status: 204 })
  })

  it('should use legacy beacon and retryable XHR when fetch is unavailable', () => {
    window.fetch = undefined
    navigator.sendBeacon = jasmine.createSpy('sendBeacon').and.returnValue(true)
    const request = createHttpRequest(
      'https://example.com/rum',
      1024,
      -1,
      jasmine.createSpy('reportError')
    )

    const beaconResult = request.sendOnExit({
      data: 'payload',
      bytesCount: 10
    })

    expect(navigator.sendBeacon).toHaveBeenCalledWith(
      'https://example.com/rum?precision=ms',
      'payload'
    )
    expect(FakeXMLHttpRequest.instances.length).toBe(0)
    expect(beaconResult).toBeUndefined()

    navigator.sendBeacon.and.returnValue(false)
    const xhrResult = request.sendOnExit({
      data: 'payload',
      bytesCount: 10,
      type: 'text/plain'
    })

    const xhrRequest = FakeXMLHttpRequest.instances[0]
    expect(xhrRequest.open).toHaveBeenCalledWith(
      'POST',
      'https://example.com/rum?precision=ms',
      true
    )
    expect(xhrRequest.send).toHaveBeenCalledWith('payload')
    expect(xhrResult).toBeUndefined()
  })

  it('should use legacy beacon for FormData without keepalive support', () => {
    window.Request = undefined
    const formData = new FormData()
    formData.append('segment', new Blob(['payload']), 'segment')
    navigator.sendBeacon = jasmine.createSpy('sendBeacon').and.returnValue(true)
    const request = createHttpRequest(
      'https://example.com/rum',
      1024,
      -1,
      jasmine.createSpy('reportError')
    )

    request.sendOnExit({
      data: formData,
      bytesCount: 10
    })

    expect(navigator.sendBeacon).toHaveBeenCalledWith(
      'https://example.com/rum?precision=ms',
      formData
    )
    expect(FakeXMLHttpRequest.instances.length).toBe(0)
  })

  it('should not drain ordinary retry state for a legacy exit without a byte budget', async () => {
    window.Request = undefined
    var resolveOngoingRequest
    const signals = []
    window.fetch = jasmine
      .createSpy('fetch')
      .and.callFake(function (_url, options) {
        signals.push(options.signal)
        return new Promise(function (resolve) {
          resolveOngoingRequest = resolve
        })
      })
    navigator.sendBeacon = jasmine.createSpy('sendBeacon').and.returnValue(true)
    const request = createHttpRequest(
      'https://example.com/rum',
      200000,
      -1,
      jasmine.createSpy('reportError')
    )

    request.send({
      data: 'ordinary-in-flight',
      bytesCount: 10
    })
    const result = request.sendOnExit({
      data: 'current-exit',
      bytesCount: 10
    })

    expect(signals[0].aborted).toBe(false)
    expect(navigator.sendBeacon.calls.allArgs()).toEqual([
      ['https://example.com/rum?precision=ms', 'current-exit']
    ])
    expect(result).toBeUndefined()

    resolveOngoingRequest({ status: 200, type: 'basic' })
    await Promise.resolve()
    await Promise.resolve()
  })

  it('should not beacon an ordered non-terminal exit past an older in-flight payload', async () => {
    var resolveOlderRequest
    var generationValid = true
    const onPermanentDrop = jasmine
      .createSpy('onPermanentDrop')
      .and.callFake(function () {
        generationValid = false
      })
    window.fetch = jasmine.createSpy('fetch').and.callFake(function () {
      return new Promise(function (resolve) {
        resolveOlderRequest = resolve
      })
    })
    navigator.sendBeacon = jasmine.createSpy('sendBeacon').and.returnValue(true)
    const request = createHttpRequest(
      'https://example.com/replay',
      200000,
      -1,
      jasmine.createSpy('reportError')
    )
    const orderedProperties = {
      bytesCount: 10,
      $rEnforceOrder: true,
      $rIsValid: () => generationValid
    }

    request.send({
      ...orderedProperties,
      data: 'older-segment',
      $rOnPermanentDrop: onPermanentDrop
    })
    request.sendOnExit({
      ...orderedProperties,
      data: 'hidden-dependent-tail'
    })

    expect(window.fetch).toHaveBeenCalledTimes(1)
    expect(navigator.sendBeacon).not.toHaveBeenCalled()

    resolveOlderRequest({ status: 400, type: 'basic' })
    await Promise.resolve()
    await Promise.resolve()

    expect(onPermanentDrop).toHaveBeenCalledOnceWith('http_400')
    expect(window.fetch).toHaveBeenCalledTimes(1)
    expect(navigator.sendBeacon).not.toHaveBeenCalled()
  })

  describe('acknowledged exit delivery', () => {
    let request
    let attempts
    const payload = () => ({ data: 'complete-exit-batch', bytesCount: 19 })
    const settle = async () => {
      for (let i = 0; i < 6; i++) await Promise.resolve()
    }
    const respond = async (index, status) => {
      attempts[index].resolve({ status, type: 'basic' })
      await settle()
    }

    beforeEach(() => {
      jasmine.clock().install()
      attempts = []
      window.fetch = jasmine.createSpy('fetch').and.callFake((_url, options) =>
        new Promise((resolve, reject) => attempts.push({ options, resolve, reject }))
      )
      navigator.sendBeacon = jasmine.createSpy('sendBeacon').and.returnValue(true)
      request = createHttpRequest('https://example.com/rum', 60000, -1, jasmine.createSpy('reportError'))
    })
    afterEach(() => jasmine.clock().uninstall())

    for (const status of [200, 204]) {
      it('retains the complete exit payload until HTTP ' + status + ' and never resends it on repeated exits', async () => {
        const data = payload()
        request.sendOnExit(data)
        request.sendOnExit(data)
        expect(attempts.length).toBe(1)
        expect(attempts[0].options.body).toBe(data.data)
        expect(attempts[0].options.keepalive).toBeTrue()
        expect(request.$rPendingBytes()).toBe(data.bytesCount)
        expect(navigator.sendBeacon).not.toHaveBeenCalled()
        await respond(0, status)
        expect(request.$rPendingBytes()).toBe(0)
        request.sendOnExit(data)
        jasmine.clock().tick(30000)
        expect(attempts.length).toBe(1)
      })
    }

    for (const status of [429]) {
      it('retries the exact exit body after HTTP ' + status + ' once before acknowledgement', async () => {
        const data = payload()
        request.sendOnExit(data)
        await respond(0, status)
        request.sendOnExit(data)
        expect(request.$rPendingBytes()).toBe(data.bytesCount)
        expect(attempts.length).toBe(1)
        jasmine.clock().tick(INITIAL_BACKOFF_TIME)
        expect(attempts.length).toBe(2)
        expect(attempts[1].options.body).toBe(data.data)
        expect(attempts[1].options.keepalive).toBeTrue()
        await respond(1, 200)
        request.sendOnExit(data)
        jasmine.clock().tick(30000)
        expect(attempts.length).toBe(2)
        expect(request.$rPendingBytes()).toBe(0)
        expect(navigator.sendBeacon).not.toHaveBeenCalled()
      })
    }

    for (const status of [0, 408, 500, 502, 503, 504]) {
      it('delivers an ordinary batch after a transient failure ' + status, async () => {
        const data = payload()
        request.send(data)
        if (status === 0) {
          attempts[0].reject(new TypeError('Network error'))
          await settle()
        } else {
          await respond(0, status)
        }
        jasmine.clock().tick(INITIAL_BACKOFF_TIME)
        expect(attempts.map(attempt => attempt.options.body)).toEqual([data.data, data.data])
        await respond(1, 200)
        expect(request.$rPendingBytes()).toBe(0)
      })
    }

    it('retries an ordinary 503 when a different batch has been sent on exit', async () => {
      request.send({ data: 'ordinary', bytesCount: 8 })
      const exit = payload()
      request.sendOnExit(exit)
      await respond(1, 200)
      request.sendOnExit(exit)
      await respond(0, 503)
      jasmine.clock().tick(INITIAL_BACKOFF_TIME)
      expect(attempts.map(attempt => attempt.options.body)).toEqual(['ordinary', exit.data, 'ordinary'])
      expect(attempts.map(({ options }) => !!options.headers['x-client-timestamp'])).toEqual([true, false, true])
      await respond(2, 200)
      expect(request.$rPendingBytes()).toBe(0)
    })

    it('does not resubmit an in-flight batch after the exit flush takes ownership', async () => {
      const data = payload()
      request.send(data)
      request.sendOnExit(data)
      await respond(0, 503)
      request.sendOnExit(data)
      jasmine.clock().tick(30000)
      expect(attempts.length).toBe(1)
      expect(request.$rPendingBytes()).toBe(0)
    })

    for (const sendHidden of [false, true]) {
      it('does not retry a lost exit response, pageHidden=' + sendHidden, async () => {
        const data = payload()
        if (sendHidden) {
          data.$rPageHidden = true
          request.send(data)
        } else {
          request.sendOnExit(data)
        }
        attempts[0].reject(new TypeError('lost response after append'))
        await settle()
        jasmine.clock().tick(30000)
        expect(attempts.length).toBe(1)
        expect(request.$rPendingBytes()).toBe(0)
      })
    }

    for (const status of [408, 500, 502, 503, 504]) {
      it('does not resend an exit batch after ambiguous HTTP ' + status, async () => {
        const data = payload()
        request.sendOnExit(data)
        await respond(0, status)
        request.sendOnExit(data)
        jasmine.clock().tick(300000)
        expect(attempts.length).toBe(1)
        expect(navigator.sendBeacon).not.toHaveBeenCalled()
        expect(request.$rPendingBytes()).toBe(0)
      })
    }

    it('does not retry legacy XHR status zero after beacon refuses admission', () => {
      window.fetch = undefined
      navigator.sendBeacon.and.returnValue(false)
      const data = payload()
      request.sendOnExit(data)
      FakeXMLHttpRequest.instances[0].dispatchEvent(new Event('loadend'))
      request.sendOnExit(data)
      jasmine.clock().tick(300000)
      expect(FakeXMLHttpRequest.instances.length).toBe(1)
      expect(navigator.sendBeacon).toHaveBeenCalledTimes(1)
      expect(request.$rPendingBytes()).toBe(0)
    })

    it('does not abort or resubmit an in-flight regular payload on repeated exits', async () => {
      const data = payload()
      request.send(data)
      request.sendOnExit(data)
      expect(attempts.length).toBe(1)
      expect(attempts[0].options.signal.aborted).toBeFalse()
      await respond(0, 200)
      request.sendOnExit(data)
      expect(attempts.length).toBe(1)
      expect(navigator.sendBeacon).not.toHaveBeenCalled()
    })

    for (const ordered of [false, true]) {
      it('keeps one slow 429 retry when a new batch arrives, ordered=' + ordered, async () => {
        request.send({ ...payload(), data: 'A', $rEnforceOrder: ordered })
        await respond(0, 429)
        jasmine.clock().tick(INITIAL_BACKOFF_TIME)
        request.send({ ...payload(), data: 'B', $rEnforceOrder: ordered })
        jasmine.clock().tick(2 * INITIAL_BACKOFF_TIME)
        expect(attempts.map(a => a.options.body)).toEqual(['A', 'A'])
        await respond(1, 429)
        jasmine.clock().tick(2 * INITIAL_BACKOFF_TIME)
        expect(attempts.map(a => a.options.body)).toEqual(['A', 'A', 'A'])
        await respond(2, 200)
        expect(attempts.map(a => a.options.body)).toEqual(['A', 'A', 'A', 'B'])
        await respond(3, 200)
        expect(request.$rPendingBytes()).toBe(0)
      })
    }

    it('falls back once when beacon body preparation fails before invocation', async () => {
      window.Request = undefined
      spyOn(window, 'Blob').and.throwError('cannot prepare a Blob')
      const data = { ...payload(), type: 'text/plain' }
      request.sendOnExit(data)
      await respond(0, 200)
      request.sendOnExit(data)
      expect(attempts.length).toBe(1)
      expect(navigator.sendBeacon).not.toHaveBeenCalled()
    })

    it('does not resubmit a legacy beacon when its wrapper throws after admission', () => {
      window.Request = undefined
      const stored = []
      navigator.sendBeacon.and.callFake((_url, data) => {
        stored.push(data)
        throw Error('after admission')
      })
      const data = payload()
      request.sendOnExit(data)
      request.sendOnExit(data)
      jasmine.clock().tick(30000)
      expect(stored).toEqual([data.data])
      expect(attempts.length).toBe(0)
      expect(request.$rPendingBytes()).toBe(0)
    })

    it('starts the exit batch immediately while an older ordinary batch is backing off', async () => {
      request.send({ ...payload(), data: 'older-batch' })
      await respond(0, 429)
      request.sendOnExit(payload())
      expect(attempts.length).toBe(2)
      expect(attempts[1].options.body).toBe('complete-exit-batch')
      expect(attempts[1].options.keepalive).toBeTrue()
      await respond(1, 200)
      expect(attempts.length).toBe(3)
      expect(attempts[2].options.body).toBe('older-batch')
      await respond(2, 200)
      jasmine.clock().tick(30000)
      expect(attempts.length).toBe(3)
      expect(request.$rPendingBytes()).toBe(0)
    })

    for (const retryStatus of [200, 429]) {
      it('does not resend the in-flight retry head when an exit succeeds before HTTP ' + retryStatus, async () => {
        request.send({ ...payload(), data: 'older-batch' })
        await respond(0, 429)
        jasmine.clock().tick(INITIAL_BACKOFF_TIME)
        request.sendOnExit(payload())
        expect(attempts.length).toBe(3)
        await respond(2, 200)
        expect(attempts.length).toBe(3)
        await respond(1, retryStatus)
        if (retryStatus === 429) {
          jasmine.clock().tick(2 * INITIAL_BACKOFF_TIME)
          expect(attempts.length).toBe(4)
          expect(attempts[3].options.body).toBe('older-batch')
          await respond(3, 200)
        }
        jasmine.clock().tick(30000)
        expect(attempts.length).toBe(retryStatus === 200 ? 3 : 4)
        expect(request.$rPendingBytes()).toBe(0)
      })
    }

    it('retains a failed urgent tail until the in-flight retry head completes', async () => {
      request.send({ ...payload(), data: 'older-batch' })
      await respond(0, 429)
      jasmine.clock().tick(INITIAL_BACKOFF_TIME)
      const tail = payload()
      request.sendOnExit(tail)
      await respond(2, 429)
      request.sendOnExit(tail)
      expect(attempts.length).toBe(3)
      await respond(1, 200)
      expect(attempts.length).toBe(4)
      expect(attempts[3].options.body).toBe(tail.data)
      await respond(3, 200)
      jasmine.clock().tick(30000)
      expect(attempts.length).toBe(4)
      expect(request.$rPendingBytes()).toBe(0)
    })

    it('dispatches an urgent unordered exit from inside an ordinary queue send', async () => {
      const fetch = window.fetch.and.callFake((_url, options) =>
        new Promise(resolve => {
          attempts.push({ options, resolve })
          if (options.body === 'B') request.sendOnExit({ data: 'exit', bytesCount: 4 })
        })
      )
      request.send({ data: 'A', bytesCount: 100000 })
      request.send({ data: 'B', bytesCount: 100000 })
      await respond(0, 200)
      expect(fetch.calls.allArgs().map(args => args[1].body)).toEqual(['A', 'B', 'exit'])
      await respond(1, 200)
      await respond(2, 200)
      expect(request.$rPendingBytes()).toBe(0)
    })

    it('does not delay an exit behind ordinary upload bandwidth', async () => {
      request.send({ ...payload(), data: 'large-in-flight', bytesCount: 100000 })
      request.sendOnExit(payload())
      expect(attempts.length).toBe(2)
      expect(attempts[0].options.signal.aborted).toBeFalse()
      expect(attempts[1].options.keepalive).toBeTrue()
      await respond(1, 200)
      await respond(0, 200)
      expect(request.$rPendingBytes()).toBe(0)
    })

    it('waits for an older ordered payload before sending the exit tail', async () => {
      const head = { ...payload(), $rEnforceOrder: true }
      const tail = { ...payload(), data: 'ordered-tail', $rEnforceOrder: true }
      request.send(head)
      request.sendOnExit(tail)
      request.sendOnExit(tail)
      expect(attempts.length).toBe(1)
      await respond(0, 429)
      jasmine.clock().tick(INITIAL_BACKOFF_TIME)
      expect(attempts[1].options.body).toBe(head.data)
      await respond(1, 200)
      expect(attempts.length).toBe(3)
      expect(attempts[2].options.body).toBe(tail.data)
      expect(attempts[2].options.keepalive).toBeTrue()
      await respond(2, 200)
      expect(request.$rPendingBytes()).toBe(0)
    })

    it('keeps oversized exit payloads on the retryable regular transport', async () => {
      const data = { ...payload(), bytesCount: 70000 }
      request.sendOnExit(data)
      expect(attempts[0].options.keepalive).toBeUndefined()
      expect(attempts[0].options.body).toBe(data.data)
      await respond(0, 429)
      jasmine.clock().tick(INITIAL_BACKOFF_TIME)
      await respond(1, 200)
      expect(request.$rPendingBytes()).toBe(0)
      expect(navigator.sendBeacon).not.toHaveBeenCalled()
    })

    it('does not upload an invalidated replay generation on exit', () => {
      request.sendOnExit({ ...payload(), $rIsValid: () => false })
      expect(attempts.length).toBe(0)
      expect(navigator.sendBeacon).not.toHaveBeenCalled()
    })

    it('retains FormData and content type through an exit retry', async () => {
      const data = { ...payload(), data: new FormData() }
      data.data.append('segment', new Blob(['full-replay-data']), 'segment')
      request.sendOnExit(data)
      await respond(0, 429)
      jasmine.clock().tick(INITIAL_BACKOFF_TIME)
      expect(attempts[1].options.body).toBe(data.data)
      expect(attempts[1].options.headers['Content-Type']).toBeUndefined()
      await respond(1, 200)
    })

    it('deduplicates repeated exits without native WeakSet', async () => {
      const nativeWeakSet = window.WeakSet
      try {
        window.WeakSet = undefined
        request = createHttpRequest('https://example.com/rum', 60000, -1, jasmine.createSpy('reportError'))
        const data = payload()
        request.sendOnExit(data)
        request.sendOnExit(data)
        await respond(0, 200)
        request.sendOnExit(data)
        expect(attempts.length).toBe(1)
      } finally {
        window.WeakSet = nativeWeakSet
      }
    })

    for (const failure of ['false', 'unavailable']) {
      it('retries legacy XHR after beacon is ' + failure, () => {
        window.fetch = undefined
        if (failure === 'false') navigator.sendBeacon.and.returnValue(false)
        if (failure === 'unavailable') navigator.sendBeacon = undefined
        const data = payload()
        request.sendOnExit(data)
        const first = FakeXMLHttpRequest.instances[0]
        first.status = 429
        first.dispatchEvent(new Event('loadend'))
        request.sendOnExit(data)
        jasmine.clock().tick(INITIAL_BACKOFF_TIME)
        const retry = FakeXMLHttpRequest.instances[1]
        expect(retry.send).toHaveBeenCalledOnceWith(data.data)
        retry.status = 200
        retry.dispatchEvent(new Event('loadend'))
        request.sendOnExit(data)
        jasmine.clock().tick(30000)
        expect(FakeXMLHttpRequest.instances.length).toBe(2)
        expect(request.$rPendingBytes()).toBe(0)
      })
    }

    it('retries through regular fetch when keepalive is unsupported and beacon refuses the body', async () => {
      window.Request = undefined
      navigator.sendBeacon.and.returnValue(false)
      const data = payload()
      request.sendOnExit(data)
      expect(attempts[0].options.keepalive).toBeUndefined()
      await respond(0, 429)
      request.sendOnExit(data)
      jasmine.clock().tick(INITIAL_BACKOFF_TIME)
      expect(attempts[1].options.body).toBe(data.data)
      await respond(1, 200)
      request.sendOnExit(data)
      expect(navigator.sendBeacon).toHaveBeenCalledTimes(1)
      expect(attempts.length).toBe(2)
      expect(request.$rPendingBytes()).toBe(0)
    })

    it('preserves exit delivery when the host binds the Request constructor', () => {
      window.Request = originalRequest.bind(window)
      expect(window.Request.prototype).toBeUndefined()
      const data = payload()
      expect(() => request.sendOnExit(data)).not.toThrow()
      expect(navigator.sendBeacon).toHaveBeenCalledOnceWith('https://example.com/rum?precision=ms', data.data)
    })
  })

  describe('budgeted exit delivery', () => {
    let request
    let attempts
    const payload = (data, bytesCount = 10) => ({
      data, bytesCount, $rExitBytesCount: bytesCount, $rEnforceOrder: true
    })
    const respond = async (index, status) => {
      attempts[index].resolve({ status, type: 'basic' })
      await Promise.resolve()
      await Promise.resolve()
    }
    beforeEach(() => {
      jasmine.clock().install()
      attempts = []
      window.fetch = jasmine.createSpy('fetch').and.callFake((_url, options) =>
        new Promise(resolve => attempts.push({ options, resolve }))
      )
      navigator.sendBeacon = jasmine.createSpy('sendBeacon').and.returnValue(true)
      request = createHttpRequest('https://example.com/replay', 60000, -1, jasmine.createSpy('reportError'))
    })
    afterEach(() => jasmine.clock().uninstall())

    it('keeps a large in-flight upload and its dependent tail through repeated exits', async () => {
      request.send(payload('large', 5 * 1024 * 1024))
      const tail = payload('tail')
      expect(request.$rDrainOnExit(60000)).toEqual({
        $rBytesCount: 0, $rAllPayloadsSent: false, $rPending: true
      })
      for (let i = 0; i < 2; i++) {
        expect(request.sendOnExit(tail, 60000)).toEqual({
          $rBytesCount: 0, $rCurrentPayloadSent: false, $rPending: true
        })
      }
      expect(attempts[0].options.signal.aborted).toBeFalse()
      expect(navigator.sendBeacon).not.toHaveBeenCalled()
      expect(attempts.length).toBe(1)
      await respond(0, 200)
      expect(attempts.length).toBe(2)
      expect(attempts[1].options.body).toBe('tail')
      await respond(1, 200)
      expect(request.$rPendingBytes()).toBe(0)
      expect(request.$rDrainOnExit(60000)).toEqual({
        $rBytesCount: 0, $rAllPayloadsSent: true, $rPending: false
      })
    })

    it('does not resend a small in-flight request through beacon either', async () => {
      request.send(payload('small'))
      request.$rDrainOnExit(60000)
      expect(attempts[0].options.signal.aborted).toBeFalse()
      expect(navigator.sendBeacon).not.toHaveBeenCalled()
      await respond(0, 200)
      expect(request.$rPendingBytes()).toBe(0)
    })

    it('preserves failure callbacks and retries the head before the tail', async () => {
      request.send(payload('head'))
      request.sendOnExit(payload('tail'), 60000)
      await respond(0, 429)
      jasmine.clock().tick(INITIAL_BACKOFF_TIME)
      expect(attempts[1].options.body).toBe('head')
      request.$rDrainOnExit(60000)
      expect(attempts[1].options.signal.aborted).toBeFalse()
      expect(navigator.sendBeacon).not.toHaveBeenCalled()
      await respond(1, 200)
      expect(attempts[2].options.body).toBe('tail')
      await respond(2, 200)
      expect(request.$rPendingBytes()).toBe(0)
    })

    it('does not send a dependent tail when its preserved head is permanently rejected', async () => {
      let valid = true
      const head = { ...payload('head'), $rIsValid: () => valid,
        $rOnPermanentDrop: () => { valid = false } }
      request.send(head)
      request.sendOnExit({ ...payload('tail'), $rIsValid: () => valid }, 60000)
      await respond(0, 400)
      expect(valid).toBeFalse()
      expect(attempts.length).toBe(1)
      expect(navigator.sendBeacon).not.toHaveBeenCalled()
      expect(request.$rPendingBytes()).toBe(0)
    })

    for (const exitDuringRetry of [false, true]) {
      it('preserves a replacement full snapshot after a rejected retry with exit=' + exitDuringRetry, async () => {
        let valid = true
        const oldProperties = { $rIsValid: () => valid }
        const onPermanentDrop = jasmine.createSpy('onPermanentDrop').and.callFake(() => { valid = false })
        request.send({ ...payload('old-baseline'), ...oldProperties, $rOnPermanentDrop: onPermanentDrop })
        await respond(0, 429)
        jasmine.clock().tick(INITIAL_BACKOFF_TIME)
        request.send({ ...payload('old-incremental'), ...oldProperties })
        request.send(payload('replacement-fullsnapshot', 20))
        request.send(payload('replacement-incremental', 30))
        if (exitDuringRetry) request.$rDrainOnExit(60000)
        expect(attempts[1].options.signal.aborted).toBeFalse()
        expect(attempts.length).toBe(2)

        await respond(1, 400)
        expect(onPermanentDrop).toHaveBeenCalledOnceWith('http_400')
        expect(attempts[2].options.body).toBe('replacement-fullsnapshot')
        expect(request.$rPendingBytes()).toBe(50)
        await respond(2, 200)
        expect(attempts.map(attempt => attempt.options.body)).toEqual([
          'old-baseline', 'old-baseline', 'replacement-fullsnapshot', 'replacement-incremental'
        ])
        if (attempts[3]) await respond(3, 200)
        expect(request.$rPendingBytes()).toBe(0)
        expect(navigator.sendBeacon).not.toHaveBeenCalled()
      })
    }

    for (const queued of [false, true]) {
      it('retires an unconfirmed exit beacon and its replay dependents, queued=' + queued, async () => {
        let valid = true
        const dropped = jasmine.createSpy('drop').and.callFake(() => { valid = false })
        const head = { ...payload('head'), $rIsValid: () => valid, $rOnPermanentDrop: dropped }
        const tail = { ...payload('tail'), $rIsValid: () => valid }
        if (queued) {
          request.send(head)
          await respond(0, 429)
          request.send(tail)
        }
        navigator.sendBeacon.and.callFake(() => { throw Error('after admission') })
        if (queued) {
          expect(request.$rDrainOnExit(10)).toEqual({
            $rBytesCount: 10, $rAllPayloadsSent: false, $rPending: false, $rUnconfirmed: true
          })
        } else {
          expect(request.sendOnExit(head, 10)).toEqual({
            $rBytesCount: 10, $rCurrentPayloadSent: false, $rPending: false, $rUnconfirmed: true
          })
        }
        request.sendOnExit(head, 10)
        request.sendOnExit(tail, 10)
        jasmine.clock().tick(30000)
        expect(dropped).toHaveBeenCalledOnceWith('beacon_unconfirmed')
        expect(navigator.sendBeacon).toHaveBeenCalledTimes(1)
        expect(attempts.length).toBe(queued ? 1 : 0)
        expect(request.$rPendingBytes()).toBe(0)
      })
    }

    it('hands a queued retry to beacon once and cancels its retry timer', async () => {
      const head = payload('head')
      request.send(head)
      await respond(0, 429)
      expect(request.$rDrainOnExit(60000)).toEqual({
        $rBytesCount: 10, $rAllPayloadsSent: true, $rPending: false
      })
      request.sendOnExit(head, 59990)
      request.$rDrainOnExit(59990)
      jasmine.clock().tick(INITIAL_BACKOFF_TIME)
      expect(navigator.sendBeacon).toHaveBeenCalledOnceWith(
        jasmine.stringMatching(/^https:\/\/example\.com\/replay\?precision=ms&gc_beacon=/), 'head'
      )
      expect(attempts.length).toBe(1)
      expect(request.$rPendingBytes()).toBe(0)
    })

    for (const failure of ['false', 'unavailable']) {
      it('retains the queued head and retry timer when beacon is ' + failure, async () => {
        request.send(payload('head'))
        await respond(0, 429)
        if (failure === 'false') navigator.sendBeacon.and.returnValue(false)
        if (failure === 'unavailable') navigator.sendBeacon = undefined
        const result = request.sendOnExit(payload('tail'), 60000)
        expect(result).toEqual({
          $rBytesCount: 0, $rCurrentPayloadSent: false, $rPending: true
        })
        expect(FakeXMLHttpRequest.instances.length).toBe(0)
        jasmine.clock().tick(INITIAL_BACKOFF_TIME)
        expect(attempts[1].options.body).toBe('head')
        await respond(1, 200)
        expect(attempts[2].options.body).toBe('tail')
      })
    }

    it('retains a queued large head without letting a small tail overtake it', async () => {
      request.send(payload('large', 100000))
      await respond(0, 429)
      request.sendOnExit(payload('tail'), 60000)
      expect(navigator.sendBeacon).not.toHaveBeenCalled()
      expect(request.$rPendingBytes()).toBe(100010)
      jasmine.clock().tick(INITIAL_BACKOFF_TIME)
      expect(attempts[1].options.body).toBe('large')
      await respond(1, 200)
      expect(attempts[2].options.body).toBe('tail')
    })

    it('charges only accepted beacons and keeps the unaccepted suffix for regular delivery', async () => {
      request.send(payload('head', 20))
      await respond(0, 429)
      const tail = payload('tail', 10)
      expect(request.sendOnExit(tail, 25)).toEqual({
        $rBytesCount: 20, $rCurrentPayloadSent: false, $rPending: true
      })
      expect(navigator.sendBeacon).toHaveBeenCalledOnceWith(
        jasmine.stringMatching(/^https:\/\/example\.com\/replay\?precision=ms&gc_beacon=/), 'head'
      )
      expect(attempts[1].options.body).toBe('tail')
      request.sendOnExit(tail, 5)
      expect(attempts.length).toBe(2)
      await respond(1, 200)
      expect(request.$rPendingBytes()).toBe(0)
    })

    it('uses the regular transport for a new oversized exit payload', () => {
      const result = request.sendOnExit(payload('large', 100000), 60000)
      expect(result.$rPending).toBeTrue()
      expect(result.$rBytesCount).toBe(0)
      expect(attempts[0].options.body).toBe('large')
      expect(attempts[0].options.keepalive).toBeUndefined()
      expect(navigator.sendBeacon).not.toHaveBeenCalled()
    })

    it('preserves XHR uploads and sends the queued tail after completion', () => {
      window.fetch = undefined
      request.send(payload('xhr-head', 100000))
      request.sendOnExit(payload('tail'), 60000)
      const xhr = FakeXMLHttpRequest.instances[0]
      expect(xhr.abort).not.toHaveBeenCalled()
      expect(navigator.sendBeacon).not.toHaveBeenCalled()
      expect(FakeXMLHttpRequest.instances.length).toBe(1)
      xhr.status = 200
      xhr.dispatchEvent(new Event('loadend'))
      expect(FakeXMLHttpRequest.instances.length).toBe(2)
      expect(FakeXMLHttpRequest.instances[1].send).toHaveBeenCalledWith('tail')
    })
  })
})
