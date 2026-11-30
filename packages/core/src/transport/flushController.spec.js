import { Observable } from '../helper/observable'
import { createFlushController } from './flushController'

describe('flushController', () => {
  let pageExitObservable
  let sessionExpireObservable
  let flushRequestObservable
  let flushController
  let flushSpy
  let flushSubscription

  beforeEach(() => {
    jasmine.clock().install()

    pageExitObservable = new Observable()
    sessionExpireObservable = new Observable()
    flushRequestObservable = new Observable()
    flushController = createFlushController({
      messagesLimit: 2,
      bytesLimit: 10,
      durationLimit: 100,
      pageExitObservable,
      sessionExpireObservable,
      flushRequestObservable
    })
    flushSpy = jasmine.createSpy('flushSpy')
    flushSubscription = flushController.flushObservable.subscribe(flushSpy)
  })

  afterEach(() => {
    flushSubscription.unsubscribe()
    jasmine.clock().uninstall()
  })

  ;['before_unload', 'visibility_hidden', 'page_frozen'].forEach(reason => {
    it(`should prepare even an empty batch before flushing (${reason})`, () => {
      const onCancel = jasmine.createSpy('onCancel')
      const event = { reason, $rOnCancel: onCancel }
      const order = []
      flushController.prepareUrgentFlushObservable.subscribe(received => {
        expect(received).toBe(event)
        order.push('prepare')
        flushController.notifyBeforeAddMessage(3)
        flushController.notifyAfterAddMessage()
      })
      flushSpy.and.callFake(() => order.push('flush'))
      pageExitObservable.notify(event)
      expect(order).toEqual(['prepare', 'flush'])
      expect(flushSpy).toHaveBeenCalledWith({ reason, messagesCount: 1, bytesCount: 3 })
    })

    ;['bytes-before', 'bytes-after', 'messages', 'explicit', 'session'].forEach(limit => {
      it(`should retain ${reason} for a ${limit} flush during preparation`, () => {
        flushController.notifyBeforeAddMessage(limit === 'bytes-before' ? 8 : 3)
        flushController.notifyAfterAddMessage()
        flushController.prepareUrgentFlushObservable.subscribe(() => {
          if (limit === 'bytes-after') {
            flushController.notifyAfterAddMessage(7)
          } else if (limit === 'explicit') {
            flushRequestObservable.notify('view_created')
          } else if (limit === 'session') {
            sessionExpireObservable.notify()
          } else {
            flushController.notifyBeforeAddMessage(3)
            flushController.notifyAfterAddMessage()
          }
        })
        pageExitObservable.notify({ reason })
        expect(flushSpy.calls.count()).toBe(2)
        expect(flushSpy.calls.allArgs().every(([event]) => event.reason === reason)).toBeTrue()
        flushSpy.calls.reset()
        flushController.notifyBeforeAddMessage(3)
        flushRequestObservable.notify('view_created')
        expect(flushSpy.calls.first().args[0].reason).toBe('view_created')
      })
    })
  })

  it('should restore the outer reason after nested preparation', () => {
    flushController.prepareUrgentFlushObservable.subscribe(event => {
      if (event.reason === 'before_unload') {
        pageExitObservable.notify({ reason: 'visibility_hidden' })
        flushController.notifyBeforeAddMessage(3)
        flushRequestObservable.notify('view_created')
      }
    })
    pageExitObservable.notify({ reason: 'before_unload' })
    expect(flushSpy.calls.allArgs().map(([event]) => event.reason)).toEqual([
      'visibility_hidden', 'before_unload', 'before_unload'
    ])
  })

  it('should flush buffered data and restore the reason if preparation throws', () => {
    flushController.notifyBeforeAddMessage(3)
    flushController.prepareUrgentFlushObservable.subscribe(() => { throw new Error('prepare failed') })
    expect(() => pageExitObservable.notify({ reason: 'before_unload' })).toThrowError('prepare failed')
    expect(flushSpy.calls.first().args[0].reason).toBe('before_unload')
    flushController.notifyBeforeAddMessage(3)
    flushRequestObservable.notify('view_created')
    expect(flushSpy.calls.mostRecent().args[0].reason).toBe('view_created')
  })

  it('should restore the reason even if the exit flush throws', () => {
    flushSpy.and.throwError('send failed')
    expect(() => pageExitObservable.notify({ reason: 'before_unload' })).toThrowError('send failed')
    flushSpy.and.stub()
    flushController.notifyBeforeAddMessage(3)
    flushRequestObservable.notify('view_created')
    expect(flushSpy.calls.mostRecent().args[0].reason).toBe('view_created')
  })

  it('should stop preparation when the batch unsubscribes', () => {
    const prepare = jasmine.createSpy('prepare')
    flushController.prepareUrgentFlushObservable.subscribe(prepare)
    flushSubscription.unsubscribe()
    pageExitObservable.notify({ reason: 'before_unload' })
    expect(prepare).not.toHaveBeenCalled()
  })

  it('should flush when the messages limit is reached', () => {
    flushController.notifyBeforeAddMessage(3)
    flushController.notifyAfterAddMessage()
    flushController.notifyBeforeAddMessage(4)
    flushController.notifyAfterAddMessage()

    expect(flushSpy).toHaveBeenCalledWith({
      reason: 'messages_limit',
      messagesCount: 2,
      bytesCount: 7
    })
    expect(flushController.getMessagesCount()).toBe(0)
  })

  it('should flush when the bytes limit is exceeded before adding a message', () => {
    flushController.notifyBeforeAddMessage(8)
    flushController.notifyBeforeAddMessage(3)

    expect(flushSpy).toHaveBeenCalledWith({
      reason: 'bytes_limit',
      messagesCount: 1,
      bytesCount: 8
    })
    expect(flushController.getMessagesCount()).toBe(1)
  })

  it('should flush when the duration limit is reached', () => {
    flushController.notifyBeforeAddMessage(3)

    jasmine.clock().tick(100)

    expect(flushSpy).toHaveBeenCalledWith({
      reason: 'duration_limit',
      messagesCount: 1,
      bytesCount: 3
    })
  })

  it('should flush on page exit and session expiration', () => {
    flushController.notifyBeforeAddMessage(3)
    pageExitObservable.notify({ reason: 'before_unload' })

    expect(flushSpy).toHaveBeenCalledWith({
      reason: 'before_unload',
      messagesCount: 1,
      bytesCount: 3
    })

    flushSpy.calls.reset()
    flushController.notifyBeforeAddMessage(2)
    sessionExpireObservable.notify()

    expect(flushSpy).toHaveBeenCalledWith({
      reason: 'session_expire',
      messagesCount: 1,
      bytesCount: 2
    })
  })

  it('should notify an empty current batch on page exit for async journal draining', () => {
    pageExitObservable.notify({ reason: 'before_unload' })

    expect(flushSpy).toHaveBeenCalledOnceWith({
      reason: 'before_unload',
      messagesCount: 0,
      bytesCount: 0
    })

    flushSpy.calls.reset()
    sessionExpireObservable.notify()
    expect(flushSpy).not.toHaveBeenCalled()
  })

  it('should flush on request and start a fresh duration deadline for later messages', () => {
    flushRequestObservable.notify('view_created')
    expect(flushSpy).not.toHaveBeenCalled()

    flushController.notifyBeforeAddMessage(3)
    jasmine.clock().tick(60)
    flushRequestObservable.notify('view_created')
    expect(flushSpy).toHaveBeenCalledOnceWith({
      reason: 'view_created',
      messagesCount: 1,
      bytesCount: 3
    })
    expect(flushController.getMessagesCount()).toBe(0)

    flushSpy.calls.reset()
    flushController.notifyBeforeAddMessage(4)
    jasmine.clock().tick(99)
    expect(flushSpy).not.toHaveBeenCalled()
    jasmine.clock().tick(1)
    expect(flushSpy).toHaveBeenCalledOnceWith({
      reason: 'duration_limit',
      messagesCount: 1,
      bytesCount: 4
    })
  })

  it('should stop listening for flush requests when the batch unsubscribes', () => {
    flushSubscription.unsubscribe()
    expect(flushRequestObservable.observers.length).toBe(0)
  })

  it('should cancel the duration timer when all messages are removed', () => {
    flushController.notifyBeforeAddMessage(3)
    flushController.notifyAfterRemoveMessage(3)

    jasmine.clock().tick(100)

    expect(flushSpy).not.toHaveBeenCalled()
    expect(flushController.getMessagesCount()).toBe(0)
  })

  it('should keep the original duration deadline when a message is replaced', () => {
    flushController.notifyBeforeAddMessage(3)

    jasmine.clock().tick(60)
    flushController.notifyAfterRemoveMessage(3, true)
    flushController.notifyBeforeAddMessage(4)
    jasmine.clock().tick(40)

    expect(flushSpy).toHaveBeenCalledOnceWith({
      reason: 'duration_limit',
      messagesCount: 1,
      bytesCount: 4
    })
  })
})
