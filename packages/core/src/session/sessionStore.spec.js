import {
  selectSessionStoreStrategyType,
  startSessionStore
} from './sessionStore'
import {
  SessionPersistence,
  SESSION_STORE_KEY,
  SESSION_TIME_OUT_DELAY
} from './sessionConstants'
import { processSessionStoreOperations } from './sessionStoreOperations'
import { display } from '../helper/display'

describe('sessionStore', () => {
  const now = new Date('2024-01-01T00:00:00.000Z')

  beforeEach(() => {
    jasmine.clock().install()
    jasmine.clock().mockDate(now)
    localStorage.clear()
  })

  afterEach(() => {
    jasmine.clock().uninstall()
    localStorage.clear()
  })

  it('should select storage strategies and report invalid persistence values', () => {
    const displayErrorSpy = spyOn(display, 'error')

    expect(
      selectSessionStoreStrategyType({
        sessionPersistence: SessionPersistence.LOCAL_STORAGE
      })
    ).toEqual({ type: SessionPersistence.LOCAL_STORAGE })

    expect(
      selectSessionStoreStrategyType({
        allowFallbackToLocalStorage: true
      })
    ).toBeDefined()

    expect(
      selectSessionStoreStrategyType({
        sessionPersistence: 'invalid'
      })
    ).toBeUndefined()
    expect(displayErrorSpy).toHaveBeenCalledWith(
      "Invalid session persistence 'invalid'"
    )
  })

  it('should initialize with an expired session and renew it on first tracked expansion', () => {
    const store = startSessionStore(
      { type: SessionPersistence.LOCAL_STORAGE },
      'rum',
      function () {
        return { trackingType: 'tracked', isTracked: true }
      }
    )
    const renewSpy = jasmine.createSpy('renew')
    store.renewObservable.subscribe(renewSpy)

    expect(store.getSession()).toEqual({ isExpired: '1' })

    store.expandOrRenewSession()

    const session = store.getSession()
    expect(session.rum).toBe('tracked')
    expect(session.id).toEqual(jasmine.any(String))
    expect(session.created).toBe(String(now.getTime()))
    expect(renewSpy).toHaveBeenCalledTimes(1)
    expect(localStorage.getItem(SESSION_STORE_KEY)).toContain('rum=tracked')

    store.stop()
  })

  it('should notify session updates when the same session is modified', () => {
    const store = startSessionStore(
      { type: SessionPersistence.LOCAL_STORAGE },
      'rum',
      function () {
        return { trackingType: 'tracked', isTracked: true }
      }
    )
    const updateSpy = jasmine.createSpy('update')

    store.expandOrRenewSession()
    store.sessionStateUpdateObservable.subscribe(updateSpy)
    store.updateSessionState({ plan: 'pro' })

    expect(updateSpy).toHaveBeenCalledTimes(1)
    expect(updateSpy.calls.mostRecent().args[0]).toEqual({
      previousState: jasmine.objectContaining({
        rum: 'tracked'
      }),
      newState: jasmine.objectContaining({
        rum: 'tracked',
        plan: 'pro'
      })
    })
    expect(store.getSession()).toEqual(
      jasmine.objectContaining({
        rum: 'tracked',
        plan: 'pro'
      })
    )

    store.stop()
  })

  it('should notify expiration when the active session is explicitly expired', () => {
    const store = startSessionStore(
      { type: SessionPersistence.LOCAL_STORAGE },
      'rum',
      function () {
        return { trackingType: 'tracked', isTracked: true }
      }
    )
    const expireSpy = jasmine.createSpy('expire')

    store.expandOrRenewSession()
    store.expireObservable.subscribe(expireSpy)
    store.expire()

    expect(expireSpy).toHaveBeenCalledTimes(1)
    expect(store.getSession()).toEqual({ isExpired: '1' })
    expect(localStorage.getItem(SESSION_STORE_KEY)).toBe('isExpired=1')

    store.stop()
  })

  it('should immediately replace the active session when renewed explicitly', () => {
    const store = startSessionStore(
      { type: SessionPersistence.LOCAL_STORAGE },
      'rum',
      function () {
        return { trackingType: 'tracked', isTracked: true }
      }
    )
    store.expandOrRenewSession()
    const previousSessionId = store.getSession().id
    const expireSpy = jasmine.createSpy('expire')
    const renewSpy = jasmine.createSpy('renew')
    store.expireObservable.subscribe(expireSpy)
    store.renewObservable.subscribe(renewSpy)

    store.renewSession()

    expect(expireSpy).toHaveBeenCalledTimes(1)
    expect(renewSpy).toHaveBeenCalledTimes(1)
    expect(store.getSession()).toEqual(
      jasmine.objectContaining({
        rum: 'tracked',
        id: jasmine.any(String)
      })
    )
    expect(store.getSession().id).not.toBe(previousSessionId)

    store.stop()
  })

  it('should assign an id when forcing an active untracked session', () => {
    const store = startSessionStore(
      { type: SessionPersistence.LOCAL_STORAGE },
      'rum',
      function () {
        return { trackingType: 'untracked', isTracked: false }
      }
    )
    store.expandOrRenewSession()
    const updateSpy = jasmine.createSpy('update')
    const expireSpy = jasmine.createSpy('expire')
    const renewSpy = jasmine.createSpy('renew')
    store.sessionStateUpdateObservable.subscribe(updateSpy)
    store.expireObservable.subscribe(expireSpy)
    store.renewObservable.subscribe(renewSpy)

    store.forceSession()

    expect(store.getSession()).toEqual(
      jasmine.objectContaining({
        rum: 'untracked',
        id: jasmine.any(String),
        forcedSession: '1'
      })
    )
    expect(localStorage.getItem(SESSION_STORE_KEY)).toContain('forcedSession=1')
    expect(updateSpy).toHaveBeenCalledTimes(1)
    expect(expireSpy).not.toHaveBeenCalled()
    expect(renewSpy).not.toHaveBeenCalled()

    store.stop()
  })

  it('should immediately renew a forced session after expiration', () => {
    const store = startSessionStore(
      { type: SessionPersistence.LOCAL_STORAGE },
      'rum',
      function () {
        return { trackingType: 'untracked', isTracked: false }
      }
    )
    store.expandOrRenewSession()
    store.expire()
    const renewSpy = jasmine.createSpy('renew')
    store.renewObservable.subscribe(renewSpy)

    store.forceSession()

    expect(store.getSession()).toEqual(
      jasmine.objectContaining({
        rum: 'untracked',
        id: jasmine.any(String),
        forcedSession: '1'
      })
    )
    expect(renewSpy).toHaveBeenCalledTimes(1)

    store.stop()
  })

  it('should report force completion after notifying updates or renewal', () => {
    const store = startSessionStore(
      { type: SessionPersistence.LOCAL_STORAGE },
      'rum',
      () => ({ trackingType: 'tracked', isTracked: true })
    )
    store.expandOrRenewSession()
    const sessionId = store.getSession().id
    const observed = []
    store.sessionStateUpdateObservable.subscribe(() => observed.push('update'))
    store.renewObservable.subscribe(() => observed.push('renew'))
    const completed = jasmine.createSpy('completed').and.callFake(() => {
      observed.push('complete')
      expect(store.getSession().forcedSession).toBe('1')
      expect(localStorage.getItem(SESSION_STORE_KEY)).toContain('forcedSession=1')
    })
    store.forceSession(completed)
    expect(completed.calls.mostRecent().args[0].forcedSession).toBeUndefined()
    store.forceSession(completed)
    expect(completed.calls.mostRecent().args[0].forcedSession).toBe('1')
    expect(store.getSession().id).toBe(sessionId)
    store.expire()
    store.forceSession(completed)
    expect(completed.calls.mostRecent().args[0]).toBeUndefined()
    expect(store.getSession().id).not.toBe(sessionId)
    expect(observed).toEqual(['update', 'complete', 'update', 'complete', 'renew', 'complete'])
    store.stop()
  })

  it('should not restore an expired session when restarting the store', () => {
    const store = startSessionStore(
      { type: SessionPersistence.LOCAL_STORAGE },
      'rum',
      function () {
        return { trackingType: 'tracked', isTracked: true }
      }
    )

    store.expandOrRenewSession()
    const createdSession = store.getSession()

    jasmine.clock().mockDate(
      new Date(now.getTime() + SESSION_TIME_OUT_DELAY + 1)
    )
    store.restartSession()

    expect(createdSession.id).toEqual(jasmine.any(String))
    expect(store.getSession()).toEqual({ isExpired: '1' })

    store.stop()
  })

  it('should report the real expiration boundary after delayed detection', () => {
    const store = startSessionStore(
      { type: SessionPersistence.LOCAL_STORAGE },
      'rum',
      function () {
        return { trackingType: 'tracked', isTracked: true }
      }
    )
    const expireSpy = jasmine.createSpy('expire')

    store.expandOrRenewSession()
    const sessionExpirationTime = Number(store.getSession().expire)
    store.expireObservable.subscribe(expireSpy)

    jasmine.clock().mockDate(
      new Date(now.getTime() + SESSION_TIME_OUT_DELAY * 2)
    )
    store.expandSession()

    expect(expireSpy).toHaveBeenCalledOnceWith(sessionExpirationTime)

    store.stop()
  })

  it('can expire before the initial store read and cancels a trailing expansion on stop', () => {
    const computeState = jasmine.createSpy('computeState').and.returnValue({ trackingType: '1', isTracked: true })
    let store
    processSessionStoreOperations({
      process() {
        store = startSessionStore({ type: SessionPersistence.LOCAL_STORAGE }, 'rum', computeState)
        expect(() => store.expire()).not.toThrow()
      }
    }, { retrieveSession: () => ({}) })
    store.expandOrRenewSession()
    store.expandOrRenewSession()
    store.stop()
    jasmine.clock().tick(2000)
    expect(computeState).toHaveBeenCalledTimes(1)
  })

})
