import {
  createPageExitObservable,
  isPageExitReason,
  PageExitReason
} from './pageExitObservable'

describe('pageExitObservable', () => {
  let subscription
  let originalVisibilityState
  let originalBeforeUnload

  beforeEach(() => {
    // Synthetic unload events must not invoke Karma's page-reload detector.
    originalBeforeUnload = window.onbeforeunload
    window.onbeforeunload = null
    originalVisibilityState = document.visibilityState
  })

  afterEach(() => {
    window.onbeforeunload = originalBeforeUnload
    if (subscription) subscription.unsubscribe()
    Object.defineProperty(document, 'visibilityState', {
      configurable: true,
      value: originalVisibilityState
    })
  })

  it('should notify when the document becomes hidden', () => {
    const subscriber = jasmine.createSpy('subscriber')
    const observable = createPageExitObservable()

    subscription = observable.subscribe(subscriber)
    Object.defineProperty(document, 'visibilityState', {
      configurable: true,
      value: 'hidden'
    })
    window.dispatchEvent(new Event('visibilitychange'))

    expect(subscriber).toHaveBeenCalledWith({
      reason: PageExitReason.HIDDEN
    })
  })

  it('should notify on freeze events', () => {
    const subscriber = jasmine.createSpy('subscriber')
    const observable = createPageExitObservable()

    subscription = observable.subscribe(subscriber)
    window.dispatchEvent(new Event('freeze'))

    expect(subscriber).toHaveBeenCalledWith({
      reason: PageExitReason.FROZEN
    })
  })

  it('should stop notifying after unsubscribe', () => {
    const subscriber = jasmine.createSpy('subscriber')
    const observable = createPageExitObservable()
    subscription = observable.subscribe(subscriber)

    subscription.unsubscribe()
    Object.defineProperty(document, 'visibilityState', {
      configurable: true,
      value: 'hidden'
    })
    window.dispatchEvent(new Event('visibilitychange'))

    window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: false }))
    window.dispatchEvent(new Event('beforeunload'))
    window.dispatchEvent(new Event('freeze'))
    expect(subscriber).not.toHaveBeenCalled()
  })

  it('should report terminal pagehide even without beforeunload', () => {
    const subscriber = jasmine.createSpy('subscriber')
    subscription = createPageExitObservable().subscribe(subscriber)
    window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: false }))
    expect(subscriber).toHaveBeenCalledOnceWith({ reason: PageExitReason.PAGE_TERMINATED })
  })

  it('should ignore BFCache entry and still observe exits after restoration', () => {
    const subscriber = jasmine.createSpy('subscriber')
    subscription = createPageExitObservable().subscribe(subscriber)
    window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: true }))
    window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }))
    expect(subscriber).not.toHaveBeenCalled()
    window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: false }))
    expect(subscriber).toHaveBeenCalledOnceWith({ reason: PageExitReason.PAGE_TERMINATED })
  })

  it('should preserve the terminal fallback after beforeunload', () => {
    const subscriber = jasmine.createSpy('subscriber')
    subscription = createPageExitObservable().subscribe(subscriber)
    window.dispatchEvent(new Event('beforeunload'))
    window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: false }))
    expect(subscriber.calls.allArgs().map(([event]) => event.reason)).toEqual([
      PageExitReason.UNLOADING, PageExitReason.PAGE_TERMINATED
    ])
  })

  it('should identify page exit reasons', () => {
    expect(isPageExitReason(PageExitReason.HIDDEN)).toBeTrue()
    expect(isPageExitReason(PageExitReason.PAGE_TERMINATED)).toBeTrue()
    expect(isPageExitReason('not-a-page-exit')).toBeFalse()
  })
})
