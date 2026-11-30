import {
  drainQueuedPayloads,
  flushQueuedPayloads,
  getPendingPayloadsBytesCount,
  INITIAL_BACKOFF_TIME,
  MAX_ONGOING_BYTES_COUNT,
  MAX_QUEUE_BYTES_COUNT,
  newRetryState,
  ORDERED_REQUEST_TIMEOUT,
  sendWithRetryStrategy
} from './sendWithRetryStrategy'

describe('sendWithRetryStrategy', () => {
  let originalOnline

  beforeEach(() => {
    jasmine.clock().install()
    originalOnline = navigator.onLine
  })

  afterEach(() => {
    Object.defineProperty(navigator, 'onLine', {
      configurable: true,
      value: originalOnline
    })
    jasmine.clock().uninstall()
  })

  it('should send immediately when bandwidth is available and the request succeeds', () => {
    const state = newRetryState(3)
    const sendStrategy = jasmine
      .createSpy('sendStrategy')
      .and.callFake((payload, callback) => {
        callback({ status: 200, type: 'basic' })
      })

    sendWithRetryStrategy(
      { bytesCount: 10 },
      state,
      sendStrategy,
      '/rum',
      jasmine.createSpy('reportError')
    )

    expect(sendStrategy).toHaveBeenCalledTimes(1)
    expect(state.queuedPayloads.size()).toBe(0)
    expect(state.transportStatus).toBe(0)
  })

  it('keeps unsent offline batches in the FIFO and sends each once when online', () => {
    const state = newRetryState(3)
    const send = jasmine.createSpy('send').and.callFake((_payload, reply) => reply({ status: 200 }))
    const items = [{ bytesCount: 10 }, { bytesCount: 20 }]
    Object.defineProperty(navigator, 'onLine', { configurable: true, value: false })
    items.forEach(item => sendWithRetryStrategy(item, state, send, '/logs', () => {}))
    jasmine.clock().tick(3000)
    expect(send).not.toHaveBeenCalled()
    expect(getPendingPayloadsBytesCount(state)).toBe(30)
    Object.defineProperty(navigator, 'onLine', { configurable: true, value: true })
    window.dispatchEvent(new Event('online'))
    jasmine.clock().tick(3000)
    expect(send.calls.allArgs().map(args => args[0])).toEqual(items)
    expect(getPendingPayloadsBytesCount(state)).toBe(0)
    expect(items.every(item => !item.retry)).toBeTrue()
  })

  for (const urgent of [false, true]) {
    it('wakes the FIFO on an arriving batch after a missed online event, urgent=' + urgent, () => {
      const state = newRetryState(3)
      const attempts = []
      const send = (item, reply) => { attempts.push(item); reply({ status: 200 }) }
      const items = [1, 2].map(bytesCount => ({ bytesCount }))
      Object.defineProperty(navigator, 'onLine', { configurable: true, value: false })
      sendWithRetryStrategy(items[0], state, send, '/logs', () => {})
      Object.defineProperty(navigator, 'onLine', { configurable: true, value: true })
      sendWithRetryStrategy(items[1], state, send, '/logs', () => {}, urgent)
      expect(attempts).toEqual(items)
      window.dispatchEvent(new Event('online'))
      jasmine.clock().tick(10000)
      expect(attempts).toEqual(items)
      expect(getPendingPayloadsBytesCount(state)).toBe(0)
    })
  }

  it('waits through an offline 429 backoff and preserves the ordered tail', () => {
    const state = newRetryState(3)
    const attempts = []
    const send = (item, reply) => {
      attempts.push(item)
      reply({ status: attempts.length === 1 ? 429 : 200 })
    }
    const items = [1, 2].map(bytesCount => ({ bytesCount, $rEnforceOrder: true }))
    items.forEach(item => sendWithRetryStrategy(item, state, send, '/replay', () => {}))
    Object.defineProperty(navigator, 'onLine', { configurable: true, value: false })
    jasmine.clock().tick(10000)
    expect(attempts).toEqual([items[0]])
    Object.defineProperty(navigator, 'onLine', { configurable: true, value: true })
    window.dispatchEvent(new Event('online'))
    window.dispatchEvent(new Event('online'))
    jasmine.clock().tick(10000)
    expect(attempts).toEqual([items[0], ...items])
    expect(getPendingPayloadsBytesCount(state)).toBe(0)
  })

  it('should queue a payload and retry it after a recoverable failure', () => {
    const state = newRetryState(3)
    const responses = [
      { status: 429, type: 'basic' },
      { status: 200, type: 'basic' }
    ]
    const sendStrategy = jasmine
      .createSpy('sendStrategy')
      .and.callFake((payload, callback) => {
        callback(responses.shift())
      })

    sendWithRetryStrategy(
      { bytesCount: 10 },
      state,
      sendStrategy,
      '/rum',
      jasmine.createSpy('reportError')
    )

    expect(state.queuedPayloads.size()).toBe(1)
    expect(state.transportStatus).toBe(2)

    jasmine.clock().tick(INITIAL_BACKOFF_TIME)

    expect(sendStrategy).toHaveBeenCalledTimes(2)
    expect(state.queuedPayloads.size()).toBe(0)
    expect(state.transportStatus).toBe(0)
    expect(state.currentBackoffTime).toBe(INITIAL_BACKOFF_TIME)
  })

  for (const online of [true, false]) {
    for (const status of [0, 408, 500, 502, 503, 504]) {
      it('does not resubmit an exit request with ambiguous status ' + status + ' and online=' + online, () => {
        Object.defineProperty(navigator, 'onLine', { configurable: true, value: true })
        const state = newRetryState(-1, () => true)
        const drop = jasmine.createSpy('drop')
        const payload = { bytesCount: 10, $rOnPermanentDrop: drop }
        const stored = []
        const sender = (body, reply) => {
          stored.push(body)
          Object.defineProperty(navigator, 'onLine', { configurable: true, value: online })
          reply({ status })
        }
        sendWithRetryStrategy(payload, state, sender, '/rum', () => {})
        jasmine.clock().tick(300000)
        expect(stored).toEqual([payload])
        expect(drop).toHaveBeenCalledOnceWith('http_' + status)
        expect(getPendingPayloadsBytesCount(state)).toBe(0)
        expect(state.$rPendingPayloads.size).toBe(0)
        // A completed ambiguous attempt must not prevent new data sending.
        Object.defineProperty(navigator, 'onLine', { configurable: true, value: true })
        const next = { bytesCount: 5 }
        sendWithRetryStrategy(next, state, sender, '/rum', () => {})
        expect(stored).toEqual([payload, next])
      })
    }
  }

  it('limits ordinary online network failures to three retries', () => {
    const state = newRetryState(-1)
    const drop = jasmine.createSpy('drop')
    const payload = { bytesCount: 10, $rOnPermanentDrop: drop }
    const send = jasmine.createSpy('send').and.callFake((_, reply) => reply({ status: 0 }))
    sendWithRetryStrategy(payload, state, send, '/logs', () => {})
    jasmine.clock().tick(30000)
    expect(send).toHaveBeenCalledTimes(4)
    expect(drop).toHaveBeenCalledOnceWith('http_0')
    expect(getPendingPayloadsBytesCount(state)).toBe(0)
  })

  it('preserves the online network error budget across a rate-limited retry', () => {
    const state = newRetryState(-1)
    const statuses = [0, 0, 429, 0, 0]
    const drop = jasmine.createSpy('drop')
    const send = jasmine.createSpy('send').and.callFake((_, reply) => {
      reply({ status: statuses.shift() ?? 200 })
    })
    sendWithRetryStrategy({ bytesCount: 10, $rOnPermanentDrop: drop }, state, send, '/rum', () => {})
    jasmine.clock().tick(30000)
    expect(send).toHaveBeenCalledTimes(5)
    expect(drop).toHaveBeenCalledOnceWith('http_0')
  })

  it('keeps the online retry budget when the first ordinary request fails offline', () => {
    const state = newRetryState(-1)
    const send = jasmine.createSpy('send')
    sendWithRetryStrategy({ bytesCount: 10 }, state, send, '/logs', () => {})
    Object.defineProperty(navigator, 'onLine', { configurable: true, value: false })
    send.calls.first().args[1]({ status: 0 })
    jasmine.clock().tick(30000)
    expect(send).toHaveBeenCalledTimes(1)

    Object.defineProperty(navigator, 'onLine', { configurable: true, value: true })
    send.and.callFake((item, reply) => reply({ status: 0 }))
    window.dispatchEvent(new Event('online'))
    jasmine.clock().tick(60000)
    expect(send).toHaveBeenCalledTimes(5) // One offline failure, then four online attempts.
    expect(getPendingPayloadsBytesCount(state)).toBe(0)
  })

  it('should count a queued payload only once while it is being retried', () => {
    const state = newRetryState(-1)
    const payload = { bytesCount: 4 * 1024 * 1024 }
    let attempts = 0
    const sendStrategy = jasmine
      .createSpy('sendStrategy')
      .and.callFake((sentPayload, callback) => {
        attempts += 1
        if (attempts === 1) {
          callback({ status: 429, type: 'basic' })
        }
      })
    spyOn(Math, 'random').and.returnValue(0)

    sendWithRetryStrategy(
      payload,
      state,
      sendStrategy,
      '/rum',
      jasmine.createSpy('reportError')
    )
    jasmine.clock().tick(INITIAL_BACKOFF_TIME / 2)

    expect(sendStrategy).toHaveBeenCalledTimes(2)
    expect(state.queuedPayloads.size()).toBe(1)
    expect(state.bandwidthMonitor.ongoingRequestCount).toBe(1)
    expect(getPendingPayloadsBytesCount(state)).toBe(
      payload.bytesCount
    )
  })

  it('should apply equal jitter inside the retry backoff window', () => {
    const state = newRetryState(3)
    const responses = [
      { status: 429, type: 'basic' },
      { status: 200, type: 'basic' }
    ]
    const sendStrategy = jasmine
      .createSpy('sendStrategy')
      .and.callFake((payload, callback) => callback(responses.shift()))
    spyOn(Math, 'random').and.returnValue(0)

    sendWithRetryStrategy(
      { bytesCount: 10 },
      state,
      sendStrategy,
      '/rum',
      jasmine.createSpy('reportError')
    )
    jasmine.clock().tick(INITIAL_BACKOFF_TIME / 2 - 1)
    expect(sendStrategy).toHaveBeenCalledTimes(1)

    jasmine.clock().tick(1)
    expect(sendStrategy).toHaveBeenCalledTimes(2)
  })

  it('should not retry non-recoverable responses', () => {
    const state = newRetryState(3)
    const sendStrategy = jasmine
      .createSpy('sendStrategy')
      .and.callFake((payload, callback) => {
        callback({ status: 400, type: 'basic' })
      })

    sendWithRetryStrategy(
      { bytesCount: 10 },
      state,
      sendStrategy,
      '/rum',
      jasmine.createSpy('reportError')
    )

    jasmine.clock().tick(INITIAL_BACKOFF_TIME)

    expect(sendStrategy).toHaveBeenCalledTimes(1)
    expect(state.queuedPayloads.size()).toBe(0)
    expect(state.transportStatus).toBe(0)
  })

  it('should notify a payload when a non-recoverable response drops it', () => {
    const state = newRetryState(3)
    const onPermanentDrop = jasmine.createSpy('onPermanentDrop')

    sendWithRetryStrategy(
      { bytesCount: 10, $rOnPermanentDrop: onPermanentDrop },
      state,
      (payload, callback) => callback({ status: 400, type: 'basic' }),
      '/rum',
      jasmine.createSpy('reportError')
    )

    expect(onPermanentDrop).toHaveBeenCalledOnceWith('http_400')
  })

  it('should notify a payload once when its retry limit is exhausted', () => {
    const state = newRetryState(0)
    const onPermanentDrop = jasmine.createSpy('onPermanentDrop')
    const sendStrategy = (payload, callback) =>
      callback({ status: 429, type: 'basic' })

    sendWithRetryStrategy(
      { bytesCount: 10, $rOnPermanentDrop: onPermanentDrop },
      state,
      sendStrategy,
      '/rum',
      jasmine.createSpy('reportError')
    )
    jasmine.clock().tick(INITIAL_BACKOFF_TIME)

    expect(onPermanentDrop).toHaveBeenCalledOnceWith('retry_exhausted')
    expect(state.queuedPayloads.size()).toBe(0)
  })

  it('should notify a payload rejected by the retry queue', () => {
    const state = newRetryState(3)
    const callbacks = []
    const sendStrategy = (payload, callback) => {
      callbacks.push(callback)
    }
    const onPermanentDrop = jasmine.createSpy('onPermanentDrop')

    sendWithRetryStrategy(
      { bytesCount: MAX_ONGOING_BYTES_COUNT },
      state,
      sendStrategy,
      '/rum',
      jasmine.createSpy('reportError')
    )
    sendWithRetryStrategy(
      { bytesCount: MAX_QUEUE_BYTES_COUNT },
      state,
      sendStrategy,
      '/rum',
      jasmine.createSpy('reportError')
    )
    sendWithRetryStrategy(
      { bytesCount: 1, $rOnPermanentDrop: onPermanentDrop },
      state,
      sendStrategy,
      '/rum',
      jasmine.createSpy('reportError')
    )

    expect(callbacks).toHaveSize(1)
    expect(onPermanentDrop).toHaveBeenCalledOnceWith('queue_full')
  })

  it('should reclaim an invalid queued generation before dropping a new valid payload', () => {
    const state = newRetryState(3)
    const attempts = []
    const callbacks = []
    const sendStrategy = (payload, callback) => {
      attempts.push(payload)
      callbacks.push(callback)
    }
    const activePayload = { bytesCount: MAX_ONGOING_BYTES_COUNT }
    let staleGenerationValid = true
    const stalePayload = {
      bytesCount: MAX_QUEUE_BYTES_COUNT,
      $rEnforceOrder: true,
      $rIsValid: () => staleGenerationValid
    }
    const onPermanentDrop = jasmine.createSpy('onPermanentDrop')
    const nextPayload = {
      bytesCount: 1,
      $rEnforceOrder: true,
      $rOnPermanentDrop: onPermanentDrop
    }

    sendWithRetryStrategy(
      activePayload,
      state,
      sendStrategy,
      '/replay',
      jasmine.createSpy('reportError')
    )
    sendWithRetryStrategy(
      stalePayload,
      state,
      sendStrategy,
      '/replay',
      jasmine.createSpy('reportError')
    )
    staleGenerationValid = false
    sendWithRetryStrategy(
      nextPayload,
      state,
      sendStrategy,
      '/replay',
      jasmine.createSpy('reportError')
    )

    expect(onPermanentDrop).not.toHaveBeenCalled()
    expect(state.queuedPayloads.size()).toBe(1)
    expect(state.queuedPayloads.first()).toBe(nextPayload)
    expect(state.$rPendingPayloads.has(stalePayload)).toBeFalse()

    callbacks[0]({ status: 200, type: 'basic' })
    expect(attempts).toEqual([activePayload, nextPayload])
    callbacks[1]({ status: 200, type: 'basic' })
    expect(state.queuedPayloads.size()).toBe(0)
    expect(state.$rPendingPayloads.size).toBe(0)
  })

  it('should preserve a valid tail while pruning an oversized ordered queue', () => {
    const state = newRetryState(3)
    const sendStrategy = jasmine.createSpy('sendStrategy')
    const activePayload = { bytesCount: MAX_ONGOING_BYTES_COUNT }
    sendWithRetryStrategy(
      activePayload,
      state,
      sendStrategy,
      '/replay',
      jasmine.createSpy('reportError')
    )

    const orderedHead = {
      bytesCount: MAX_QUEUE_BYTES_COUNT,
      $rEnforceOrder: true
    }
    const invalidMiddle = {
      bytesCount: 1,
      $rIsValid: () => false
    }
    const validTail = { bytesCount: 1, $rEnforceOrder: true }
    ;[orderedHead, invalidMiddle, validTail].forEach(
      payload => state.$rPendingPayloads.add(payload)
    )
    expect(state.queuedPayloads.enqueue(invalidMiddle)).toBeTrue()
    expect(state.queuedPayloads.enqueue(validTail)).toBeTrue()
    expect(state.queuedPayloads.enqueueFirst(orderedHead)).toBeTrue()
    expect(state.queuedPayloads.bytesCount).toBe(
      MAX_QUEUE_BYTES_COUNT + 2
    )

    const onPermanentDrop = jasmine.createSpy('onPermanentDrop')
    const rejectedPayload = {
      bytesCount: 1,
      $rOnPermanentDrop: onPermanentDrop
    }
    sendWithRetryStrategy(
      rejectedPayload,
      state,
      sendStrategy,
      '/replay',
      jasmine.createSpy('reportError')
    )

    expect(onPermanentDrop).toHaveBeenCalledOnceWith('queue_full')
    expect(state.queuedPayloads.size()).toBe(2)
    expect(state.queuedPayloads.dequeue()).toBe(orderedHead)
    expect(state.queuedPayloads.dequeue()).toBe(validTail)
    expect(state.$rPendingPayloads.has(orderedHead)).toBeTrue()
    expect(state.$rPendingPayloads.has(validTail)).toBeTrue()
    expect(state.$rPendingPayloads.has(invalidMiddle)).toBeFalse()
    expect(state.$rPendingPayloads.has(rejectedPayload)).toBeFalse()

    drainQueuedPayloads(state, () => true)
  })

  it('should abort a hung invalid ordered generation after the retry queue fills', () => {
    const state = newRetryState(3)
    const attempts = []
    let firstResponse
    let generationValid = true
    const abort = jasmine.createSpy('abort').and.callFake(() => {
      firstResponse({ status: 0 })
    })
    const sendStrategy = jasmine
      .createSpy('sendStrategy')
      .and.callFake((payload, callback) => {
        attempts.push(payload)
        if (attempts.length === 1) {
          firstResponse = callback
          return { abort }
        }
        return { abort: jasmine.createSpy('replacementAbort') }
      })
    const reportError = jasmine.createSpy('reportError')
    const sharedProperties = {
      $rEnforceOrder: true,
      $rIsValid: () => generationValid
    }
    const hungPayload = { ...sharedProperties, bytesCount: 10 }
    const queuedPayload = {
      ...sharedProperties,
      bytesCount: MAX_QUEUE_BYTES_COUNT
    }
    const onPermanentDrop = jasmine
      .createSpy('onPermanentDrop')
      .and.callFake(() => {
        generationValid = false
      })
    const rejectedPayload = {
      ...sharedProperties,
      bytesCount: 1,
      $rOnPermanentDrop: onPermanentDrop
    }

    sendWithRetryStrategy(
      hungPayload,
      state,
      sendStrategy,
      '/replay',
      reportError
    )
    sendWithRetryStrategy(
      queuedPayload,
      state,
      sendStrategy,
      '/replay',
      reportError
    )
    sendWithRetryStrategy(
      rejectedPayload,
      state,
      sendStrategy,
      '/replay',
      reportError
    )

    expect(onPermanentDrop).toHaveBeenCalledOnceWith('queue_full')
    expect(abort).toHaveBeenCalledTimes(1)
    expect(attempts).toEqual([hungPayload])
    expect(state.$rOngoingRequests.size).toBe(0)
    expect(state.bandwidthMonitor.ongoingRequestCount).toBe(0)
    expect(state.bandwidthMonitor.ongoingOrderedRequestCount).toBe(0)
    expect(state.bandwidthMonitor.ongoingByteCount).toBe(0)
    expect(state.queuedPayloads.size()).toBe(0)
    expect(state.$rPendingPayloads.size).toBe(0)
    expect(state.transportStatus).toBe(0)

    jasmine.clock().tick(INITIAL_BACKOFF_TIME)
    expect(sendStrategy).toHaveBeenCalledTimes(1)

    const replacementPayload = {
      bytesCount: 10,
      $rEnforceOrder: true,
      $rIsValid: () => true
    }
    sendWithRetryStrategy(
      replacementPayload,
      state,
      sendStrategy,
      '/replay',
      reportError
    )

    expect(attempts).toEqual([hungPayload, replacementPayload])
    expect(state.queuedPayloads.size()).toBe(0)
    expect(state.$rOngoingRequests.size).toBe(1)
  })

  it('retires a hung ordered exit request and its dependent tail without resending', () => {
    const state = newRetryState(3, () => true)
    const attempts = []
    const callbacks = []
    const aborts = []
    let valid = true
    const drop = jasmine.createSpy('drop').and.callFake(() => { valid = false })
    const firstPayload = { bytesCount: 10, $rEnforceOrder: true, $rIsValid: () => valid, $rOnPermanentDrop: drop }
    const secondPayload = { bytesCount: 10, $rEnforceOrder: true, $rIsValid: () => valid }
    const sendStrategy = jasmine
      .createSpy('sendStrategy')
      .and.callFake((payload, callback) => {
        const abort = jasmine.createSpy('abort')
        attempts.push(payload)
        callbacks.push(callback)
        aborts.push(abort)
        return { abort }
      })

    sendWithRetryStrategy(
      firstPayload,
      state,
      sendStrategy,
      '/replay',
      jasmine.createSpy('reportError')
    )
    sendWithRetryStrategy(
      secondPayload,
      state,
      sendStrategy,
      '/replay',
      jasmine.createSpy('reportError')
    )

    expect(attempts).toEqual([firstPayload])
    expect(state.queuedPayloads.first()).toBe(secondPayload)

    jasmine.clock().tick(ORDERED_REQUEST_TIMEOUT)

    expect(aborts[0]).toHaveBeenCalledTimes(1)
    expect(state.$rOngoingRequests.size).toBe(0)
    expect(state.bandwidthMonitor.ongoingOrderedRequestCount).toBe(0)
    expect(drop).toHaveBeenCalledOnceWith('http_0')
    expect(state.queuedPayloads.size()).toBe(0)
    callbacks[0]({ status: 200, type: 'basic' }) // Late success cannot resurrect the old chain.
    jasmine.clock().tick(300000)
    expect(attempts).toEqual([firstPayload])
    const replacement = { bytesCount: 10, $rEnforceOrder: true }
    sendWithRetryStrategy(replacement, state, sendStrategy, '/replay', () => {})
    expect(attempts).toEqual([firstPayload, replacement])
    callbacks[1]({ status: 200, type: 'basic' })
    expect(getPendingPayloadsBytesCount(state)).toBe(0)
    expect(state.$rPendingPayloads.size).toBe(0)
  })

  it('should keep ordered dependents behind a payload and skip them when its generation is invalidated', () => {
    const state = newRetryState(3)
    const callbacks = []
    let generationValid = true
    const onPermanentDrop = jasmine
      .createSpy('onPermanentDrop')
      .and.callFake(() => {
        generationValid = false
      })
    const sendStrategy = jasmine
      .createSpy('sendStrategy')
      .and.callFake((payload, callback) => callbacks.push(callback))
    const sharedProperties = {
      bytesCount: 10,
      $rEnforceOrder: true,
      $rIsValid: () => generationValid
    }

    sendWithRetryStrategy(
      { ...sharedProperties, $rOnPermanentDrop: onPermanentDrop },
      state,
      sendStrategy,
      '/replay',
      jasmine.createSpy('reportError')
    )
    sendWithRetryStrategy(
      { ...sharedProperties },
      state,
      sendStrategy,
      '/replay',
      jasmine.createSpy('reportError')
    )

    expect(sendStrategy).toHaveBeenCalledTimes(1)
    expect(state.queuedPayloads.size()).toBe(1)

    callbacks[0]({ status: 400, type: 'basic' })

    expect(onPermanentDrop).toHaveBeenCalledOnceWith('http_400')
    expect(sendStrategy).toHaveBeenCalledTimes(1)
    expect(state.queuedPayloads.size()).toBe(0)
    expect(state.$rPendingPayloads.size).toBe(0)
  })

  for (const failure of [
    { status: 400, retryMaxSize: -1, reason: 'http_400' },
    { status: 429, retryMaxSize: 0, reason: 'retry_exhausted' }
  ]) {
    it('preserves the replacement baseline when the retried generation ends with ' + failure.reason, () => {
      const state = newRetryState(failure.retryMaxSize)
      const attempts = []
      const callbacks = []
      const reportError = jasmine.createSpy('reportError')
      const sendStrategy = (payload, callback) => {
        attempts.push(payload)
        callbacks.push(callback)
      }
      let valid = true
      const oldProperties = { bytesCount: 10, $rEnforceOrder: true, $rIsValid: () => valid }
      const onPermanentDrop = jasmine.createSpy('onPermanentDrop').and.callFake(() => { valid = false })
      const oldHead = { ...oldProperties, $rOnPermanentDrop: onPermanentDrop }
      const oldTail = { ...oldProperties }
      const replacementDrop = jasmine.createSpy('replacementDrop')
      const replacement = { bytesCount: 20, $rEnforceOrder: true, $rOnPermanentDrop: replacementDrop }
      const tail = { bytesCount: 30, $rEnforceOrder: true }
      const send = payload => sendWithRetryStrategy(payload, state, sendStrategy, '/replay', reportError)

      send(oldHead)
      callbacks[0]({ status: 429, type: 'basic' })
      jasmine.clock().tick(INITIAL_BACKOFF_TIME)
      send(oldTail)
      send(replacement)
      send(tail)
      expect(attempts).toEqual([oldHead, oldHead])
      expect(getPendingPayloadsBytesCount(state)).toBe(70)

      callbacks[1]({ status: failure.status, type: 'basic' })
      expect(onPermanentDrop).toHaveBeenCalledOnceWith(failure.reason)
      expect(attempts).toEqual([oldHead, oldHead, replacement])
      expect(getPendingPayloadsBytesCount(state)).toBe(50)
      expect(state.$rPendingPayloads.size).toBe(2)
      callbacks[2]({ status: 200, type: 'basic' })
      expect(attempts).toEqual([oldHead, oldHead, replacement, tail])
      if (callbacks[3]) callbacks[3]({ status: 200, type: 'basic' })
      expect(replacementDrop).not.toHaveBeenCalled()
      expect(state.queuedPayloads.size()).toBe(0)
      expect(state.queuedPayloads.bytesCount).toBe(0)
      expect(state.$rPendingPayloads.size).toBe(0)
      expect(state.$rOngoingRequests.size).toBe(0)
      expect(getPendingPayloadsBytesCount(state)).toBe(0)
      jasmine.clock().tick(ORDERED_REQUEST_TIMEOUT)
      expect(attempts.length).toBe(4)
    })
  }

  it('returns a refused ordered head to a full queue without readmitting it', () => {
    const state = newRetryState(3)
    const head = { bytesCount: 10, $rEnforceOrder: true }
    const tail = { bytesCount: MAX_QUEUE_BYTES_COUNT, $rEnforceOrder: true }
    const attempts = []
    let reply
    const send = (payload, callback) => { attempts.push(payload); reply = callback }
    const report = jasmine.createSpy('report')
    sendWithRetryStrategy(head, state, send, '/replay', report)
    sendWithRetryStrategy(tail, state, send, '/replay', report)
    expect(state.queuedPayloads.isFull()).toBeTrue()
    reply({ status: 429 })
    expect(getPendingPayloadsBytesCount(state)).toBe(head.bytesCount + tail.bytesCount)
    jasmine.clock().tick(INITIAL_BACKOFF_TIME)
    expect(attempts).toEqual([head, head])
    reply({ status: 200 })
    expect(attempts).toEqual([head, head, tail])
    reply({ status: 200 })
    jasmine.clock().tick(ORDERED_REQUEST_TIMEOUT)
    expect(getPendingPayloadsBytesCount(state)).toBe(0)
    expect(attempts.length).toBe(3)
  })

  it('should retry a failed ordered payload before later queued payloads', () => {
    const state = newRetryState(3)
    const firstPayload = { bytesCount: 10, $rEnforceOrder: true }
    const secondPayload = { bytesCount: 10, $rEnforceOrder: true }
    const attempts = []
    const callbacks = []
    const sendStrategy = jasmine
      .createSpy('sendStrategy')
      .and.callFake((payload, callback) => {
        attempts.push(payload)
        callbacks.push(callback)
      })

    sendWithRetryStrategy(
      firstPayload,
      state,
      sendStrategy,
      '/replay',
      jasmine.createSpy('reportError')
    )
    sendWithRetryStrategy(
      secondPayload,
      state,
      sendStrategy,
      '/replay',
      jasmine.createSpy('reportError')
    )

    callbacks[0]({ status: 429, type: 'basic' })
    jasmine.clock().tick(INITIAL_BACKOFF_TIME)

    expect(attempts).toEqual([firstPayload, firstPayload])
    callbacks[1]({ status: 200, type: 'basic' })

    expect(attempts).toEqual([
      firstPayload,
      firstPayload,
      secondPayload
    ])
  })

  it('should discard payloads invalidated while waiting for an ordered retry', () => {
    const state = newRetryState(3)
    const attempts = []
    const callbacks = []
    let generationValid = true
    const invalidatedPayload = {
      bytesCount: 10,
      $rEnforceOrder: true,
      $rIsValid: () => generationValid
    }
    const validPayload = { bytesCount: 10, $rEnforceOrder: true }
    const sendStrategy = (payload, callback) => {
      attempts.push(payload)
      callbacks.push(callback)
    }

    sendWithRetryStrategy(
      invalidatedPayload,
      state,
      sendStrategy,
      '/replay',
      jasmine.createSpy('reportError')
    )
    sendWithRetryStrategy(
      validPayload,
      state,
      sendStrategy,
      '/replay',
      jasmine.createSpy('reportError')
    )

    callbacks[0]({ status: 429, type: 'basic' })
    generationValid = false
    jasmine.clock().tick(INITIAL_BACKOFF_TIME)

    expect(attempts).toEqual([invalidatedPayload, validPayload])
    expect(state.queuedPayloads.size()).toBe(1)
    expect(state.queuedPayloads.first()).toBe(validPayload)

    callbacks[1]({ status: 200, type: 'basic' })
    expect(state.queuedPayloads.size()).toBe(0)
    expect(state.$rPendingPayloads.size).toBe(0)
  })

  it('should restart recovery when an invalid retry leaves the transport down and a new payload arrives', () => {
    const state = newRetryState(3)
    const attempts = []
    const callbacks = []
    let generationValid = true
    const invalidatedPayload = {
      bytesCount: 10,
      $rEnforceOrder: true,
      $rIsValid: () => generationValid
    }
    const validPayload = { bytesCount: 10, $rEnforceOrder: true }
    const sendStrategy = (payload, callback) => {
      attempts.push(payload)
      callbacks.push(callback)
    }

    sendWithRetryStrategy(
      invalidatedPayload,
      state,
      sendStrategy,
      '/replay',
      jasmine.createSpy('reportError')
    )
    callbacks[0]({ status: 429, type: 'basic' })
    generationValid = false
    jasmine.clock().tick(INITIAL_BACKOFF_TIME)

    expect(state.transportStatus).toBe(2)
    expect(state.queuedPayloads.size()).toBe(0)

    sendWithRetryStrategy(
      validPayload,
      state,
      sendStrategy,
      '/replay',
      jasmine.createSpy('reportError')
    )
    expect(state.queuedPayloads.first()).toBe(validPayload)

    jasmine.clock().tick(INITIAL_BACKOFF_TIME * 2)
    expect(attempts).toEqual([invalidatedPayload, validPayload])
    callbacks[1]({ status: 200, type: 'basic' })
    expect(state.queuedPayloads.size()).toBe(0)
    expect(state.transportStatus).toBe(0)
  })

  it('should queue payloads when bandwidth is saturated and retry them after the ongoing request succeeds', () => {
    const state = newRetryState(3)
    const callbacks = []
    const sendStrategy = jasmine
      .createSpy('sendStrategy')
      .and.callFake((payload, callback) => {
        callbacks.push(callback)
      })

    sendWithRetryStrategy(
      { bytesCount: MAX_ONGOING_BYTES_COUNT },
      state,
      sendStrategy,
      '/rum',
      jasmine.createSpy('reportError')
    )
    sendWithRetryStrategy(
      { bytesCount: 1 },
      state,
      sendStrategy,
      '/rum',
      jasmine.createSpy('reportError')
    )

    expect(sendStrategy).toHaveBeenCalledTimes(1)
    expect(state.queuedPayloads.size()).toBe(1)

    callbacks[0]({ status: 200, type: 'basic' })

    expect(sendStrategy).toHaveBeenCalledTimes(2)
    expect(state.queuedPayloads.size()).toBe(0)
  })

  it('does not retry a synchronous exit send strategy throw whose side effects are unknown', () => {
    const state = newRetryState(3, () => true)
    const payload = { bytesCount: 10 }
    const sendStrategy = jasmine
      .createSpy('sendStrategy')
      .and.throwError('send failed')

    Object.defineProperty(navigator, 'onLine', {
      configurable: true,
      value: true
    })

    expect(() =>
      sendWithRetryStrategy(
        payload,
        state,
        sendStrategy,
        '/rum',
        jasmine.createSpy('reportError')
      )
    ).not.toThrow()

    expect(state.$rOngoingRequests.size).toBe(0)
    expect(state.bandwidthMonitor.ongoingRequestCount).toBe(0)
    expect(state.bandwidthMonitor.ongoingByteCount).toBe(0)
    jasmine.clock().tick(300000)
    expect(sendStrategy).toHaveBeenCalledTimes(1)
    expect(state.queuedPayloads.size()).toBe(0)
    expect(payload.retry).toBeUndefined()
    expect(state.$rPendingPayloads.size).toBe(0)
  })

  it('retries a timed-out ordinary Replay head before its dependent tail', () => {
    const state = newRetryState(3)
    const head = { bytesCount: 10, $rEnforceOrder: true }
    const tail = { bytesCount: 20, $rEnforceOrder: true }
    const abort = jasmine.createSpy('abort')
    const replies = []
    const send = jasmine.createSpy('send').and.callFake((item, reply) => {
      replies.push(reply)
      return { abort }
    })
    sendWithRetryStrategy(head, state, send, '/replay', () => {})
    sendWithRetryStrategy(tail, state, send, '/replay', () => {})
    jasmine.clock().tick(ORDERED_REQUEST_TIMEOUT + INITIAL_BACKOFF_TIME)
    expect(abort).toHaveBeenCalledTimes(1)
    replies[0]({ status: 200 }) // Ignore the late response from the aborted attempt.
    expect(send.calls.allArgs().map(args => args[0])).toEqual([head, head])
    replies[1]({ status: 200 })
    expect(send.calls.mostRecent().args[0]).toBe(tail)
    replies[2]({ status: 200 })
    expect(getPendingPayloadsBytesCount(state)).toBe(0)
  })

  it('retires a repeatedly timed-out Replay head and sends the next valid snapshot', () => {
    const state = newRetryState(-1)
    let valid = true
    const dropped = jasmine.createSpy('drop').and.callFake(() => { valid = false })
    const ordered = { bytesCount: 10, $rEnforceOrder: true }
    const head = { ...ordered, $rIsValid: () => valid, $rOnPermanentDrop: dropped }
    const incremental = { ...ordered, $rIsValid: () => valid }
    const replacement = { ...ordered }
    const abort = jasmine.createSpy('abort')
    const send = jasmine.createSpy('send').and.callFake((payload, reply) => {
      if (payload === replacement) reply({ status: 200 })
      return { abort }
    })

    for (const payload of [head, incremental, replacement]) {
      sendWithRetryStrategy(payload, state, send, '/replay', () => {})
    }
    jasmine.clock().tick(5 * ORDERED_REQUEST_TIMEOUT)
    expect(send.calls.allArgs().map(args => args[0])).toEqual([head, head, head, head, replacement])
    expect(abort).toHaveBeenCalledTimes(4)
    expect(dropped).toHaveBeenCalledOnceWith('http_0')
    expect(getPendingPayloadsBytesCount(state)).toBe(0)
  })

  it('retries an ordinary send that throws synchronously', () => {
    const state = newRetryState(3)
    const send = jasmine.createSpy('send').and.throwError('send failed')
    sendWithRetryStrategy({ bytesCount: 10 }, state, send, '/logs', () => {})
    send.and.callFake((item, reply) => reply({ status: 200 }))
    jasmine.clock().tick(INITIAL_BACKOFF_TIME)
    expect(send).toHaveBeenCalledTimes(2)
    expect(getPendingPayloadsBytesCount(state)).toBe(0)
  })

  it('should settle once when the send strategy responds and then throws', () => {
    const state = newRetryState(3)
    const payload = { bytesCount: 10 }
    const sendStrategy = jasmine
      .createSpy('sendStrategy')
      .and.callFake((currentPayload, callback) => {
        callback({ status: 429, type: 'basic' })
        throw new Error('send failed after response')
      })

    expect(() =>
      sendWithRetryStrategy(
        payload,
        state,
        sendStrategy,
        '/rum',
        jasmine.createSpy('reportError')
      )
    ).not.toThrow()

    expect(state.$rOngoingRequests.size).toBe(0)
    expect(state.bandwidthMonitor.ongoingRequestCount).toBe(0)
    expect(state.bandwidthMonitor.ongoingByteCount).toBe(0)
    expect(state.queuedPayloads.size()).toBe(1)
    expect(state.queuedPayloads.bytesCount).toBe(payload.bytesCount)
    expect(state.$rPendingPayloads.size).toBe(1)
    const exit = jasmine.createSpy('exit').and.returnValue(true)
    drainQueuedPayloads(state, exit)
    expect(exit).toHaveBeenCalledOnceWith(payload)
    expect(state.$rPendingPayloads.size).toBe(0)
  })

  it('should preserve in-flight requests and callbacks while draining queued exit payloads', () => {
    const state = newRetryState(3)
    const callbacks = []
    const abort = jasmine.createSpy('abort')
    const sender = (payload, callback) => { callbacks.push(callback); return { abort } }
    const head = { bytesCount: 10, $rEnforceOrder: true }
    const tail = { bytesCount: 10, $rEnforceOrder: true }
    for (const payload of [head, tail]) {
      sendWithRetryStrategy(payload, state, sender, '/rum', jasmine.createSpy('reportError'))
    }
    const exitSender = jasmine.createSpy('exitSender').and.returnValue(true)
    drainQueuedPayloads(state, exitSender)
    expect(exitSender).not.toHaveBeenCalled()
    expect(abort).not.toHaveBeenCalled()
    expect(state.bandwidthMonitor.ongoingRequestCount).toBe(1)
    expect(state.queuedPayloads.size()).toBe(1)
    callbacks[0]({ status: 200 })
    expect(callbacks.length).toBe(2)
    callbacks[1]({ status: 200 })
    expect(getPendingPayloadsBytesCount(state)).toBe(0)
  })

  it('should dequeue only an accepted prefix and retain the timer for the remaining retry', () => {
    const state = newRetryState(3)
    const payloads = [{ bytesCount: 10 }, { bytesCount: 20 }, { bytesCount: 30 }]
    const sender = jasmine.createSpy('sender').and.callFake((payload, callback) => callback({ status: 429 }))
    payloads.forEach(payload => sendWithRetryStrategy(payload, state, sender, '/rum', jasmine.createSpy('reportError')))
    const timer = state.$rRetryTimeoutId
    drainQueuedPayloads(state, payload => payload === payloads[0])
    expect(state.queuedPayloads.size()).toBe(2)
    expect(state.queuedPayloads.first()).toBe(payloads[1])
    expect(state.$rRetryTimeoutId).toBe(timer)
    jasmine.clock().tick(INITIAL_BACKOFF_TIME)
    expect(sender.calls.mostRecent().args[0]).toBe(payloads[1])
  })

  it('should skip invalid queued generations without sending them', () => {
    const state = newRetryState(3)
    const invalid = { bytesCount: 10, $rIsValid: () => false }
    state.queuedPayloads.enqueue(invalid)
    const sender = jasmine.createSpy('sender')
    drainQueuedPayloads(state, sender)
    expect(sender).not.toHaveBeenCalled()
    expect(state.queuedPayloads.size()).toBe(0)
  })
  ;[{ status: 200 }, { status: 204 }, { status: 0, type: 'opaque' }].forEach((success) => {
    it('keeps ordered replay tails after the final retry succeeds: ' + JSON.stringify(success), () => {
      const state = newRetryState(3)
      let valid = true
      const drop = jasmine.createSpy('drop').and.callFake(() => { valid = false })
      const head = { bytesCount: 10, $rEnforceOrder: true, $rIsValid: () => valid, $rOnPermanentDrop: drop }
      const tail = { bytesCount: 10, $rEnforceOrder: true, $rIsValid: () => valid }
      const responses = [], attempts = []
      const send = (payload, callback) => { attempts.push(payload); responses.push(callback) }
      sendWithRetryStrategy(head, state, send, '/replay', () => {})
      sendWithRetryStrategy(tail, state, send, '/replay', () => {})
      for (let index = 0; index < 4; index++) {
        responses[index]({ status: 429 })
        jasmine.clock().tick(state.currentBackoffTime)
      }
      responses[4](success)
      expect(drop).not.toHaveBeenCalled()
      expect(attempts).toContain(tail)
      responses[5]({ status: 200 })
      expect(getPendingPayloadsBytesCount(state)).toBe(0)
    })
  })


  it('reports a full queue without endpoint credentials', () => {
    const state = newRetryState(3)
    state.queuedPayloads.enqueue({ bytesCount: MAX_QUEUE_BYTES_COUNT })
    const report = jasmine.createSpy('report')
    flushQueuedPayloads(state, () => {}, '/rum?token=example&x=y', report, true)
    expect(report.calls.first().args[0].message).toBe('Reached max /rum events size queued for upload: 20MiB')
  })

})
