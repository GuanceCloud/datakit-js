import { LifeCycle, LifeCycleEventType, Observable, createPageExitObservable } from '@cloudcare/browser-core'
import { startLogsBatch } from './startLogsBatch'

describe('logs/startLogsBatch', () => {
  it('should send queued logs on terminal pagehide and continue after BFCache restoration', () => {
    const lifeCycle = new LifeCycle()
    const beacon = spyOn(navigator, 'sendBeacon').and.returnValue(true)
    const fetchSpy = spyOn(window, 'fetch').and.returnValue(Promise.resolve({ status: 200, type: 'basic' }))
    const batch = startLogsBatch({
      logsEndpoint: 'https://logs.example.com/v1/input', batchBytesLimit: 16384,
      batchMessagesLimit: 50, flushTimeout: 30000, messageBytesLimit: 4096
    }, lifeCycle, jasmine.createSpy('reportError'), createPageExitObservable(), { expireObservable: new Observable() })
    try {
      lifeCycle.notify(LifeCycleEventType.LOG_COLLECTED, { type: 'logger', date: 123, message: 'before-cache', status: 'info' })
      window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: true }))
      expect(beacon).not.toHaveBeenCalled()
      window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }))
      lifeCycle.notify(LifeCycleEventType.LOG_COLLECTED, { type: 'logger', date: 124, message: 'after-cache', status: 'info' })
      window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: false }))
      expect(beacon).not.toHaveBeenCalled()
      expect(fetchSpy).toHaveBeenCalledTimes(1)
      expect(fetchSpy.calls.first().args[1].keepalive).toBeTrue()
      const body = fetchSpy.calls.first().args[1].body
      expect(body).toContain('before-cache')
      expect(body).toContain('after-cache')
      window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: false }))
      expect(beacon).not.toHaveBeenCalled()
      expect(fetchSpy).toHaveBeenCalledTimes(1)
      expect(fetchSpy.calls.first().args[1].keepalive).toBeTrue()
    } finally {
      batch.stop()
    }
  })

  it('should expose a batch and forward collected logs to batch.add', () => {
    const lifeCycle = new LifeCycle()
    const batch = startLogsBatch(
      {
        logsEndpoint: 'https://logs.example.com/v1/input',
        batchBytesLimit: 1024,
        retryMaxSize: 3,
        batchMessagesLimit: 50,
        flushTimeout: 30000,
        messageBytesLimit: 256
      },
      lifeCycle,
      jasmine.createSpy('reportError'),
      new Observable(),
      {
        expireObservable: new Observable()
      }
    )
    const addSpy = jasmine.createSpy('add')
    const originalAdd = batch.add

    batch.add = addSpy
    lifeCycle.notify(LifeCycleEventType.LOG_COLLECTED, {
      message: 'hello',
      status: 'info'
    })

    expect(batch.flushObservable).toEqual(jasmine.any(Object))
    expect(addSpy).toHaveBeenCalledWith({
      message: 'hello',
      status: 'info'
    })

    batch.add = originalAdd
    batch.stop()
  })

  it('should forward each collected log event independently', () => {
    const lifeCycle = new LifeCycle()
    const batch = startLogsBatch(
      {
        logsEndpoint: 'https://logs.example.com/v1/input',
        batchBytesLimit: 1024,
        retryMaxSize: 3,
        batchMessagesLimit: 50,
        flushTimeout: 30000,
        messageBytesLimit: 256
      },
      lifeCycle,
      jasmine.createSpy('reportError'),
      new Observable(),
      {
        expireObservable: new Observable()
      }
    )
    const addSpy = jasmine.createSpy('add')
    const originalAdd = batch.add

    batch.add = addSpy
    lifeCycle.notify(LifeCycleEventType.LOG_COLLECTED, {
      message: 'first',
      status: 'info'
    })
    lifeCycle.notify(LifeCycleEventType.LOG_COLLECTED, {
      message: 'second',
      status: 'error'
    })

    expect(addSpy.calls.count()).toBe(2)
    expect(addSpy.calls.argsFor(0)[0]).toEqual({
      message: 'first',
      status: 'info'
    })
    expect(addSpy.calls.argsFor(1)[0]).toEqual({
      message: 'second',
      status: 'error'
    })

    batch.add = originalAdd
    batch.stop()
  })
})
