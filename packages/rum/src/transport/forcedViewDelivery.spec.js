import {
  createIdentityEncoder,
  LifeCycle,
  LifeCycleEventType,
  Observable,
  PageExitReason,
  SessionPersistence,
  SESSION_STORE_KEY,
  SESSION_TIME_OUT_DELAY,
  stopSessionManager
} from '@cloudcare/browser-core'
import { deleteCookie, getCookie, setCookie, resetInitCookies } from '../../../core/src/browser/cookie'
import { LOCK_RETRY_DELAY } from '../../../core/src/session/sessionStoreOperations'
import { startRumSessionManager } from '../domain/rumSessionManager'
import { startRumAssembly } from '../domain/assembly'
import { startViewContexts } from '../domain/contexts/viewContexts'
import { startViewCollection } from '../domain/rumEventsCollection/view/viewCollection'
import { startRumBatch } from './startRumBatch'

;[SessionPersistence.LOCAL_STORAGE, SessionPersistence.COOKIE].forEach((persistence) => {
  describe(`forced View delivery (${persistence})`, () => {
    let originalFetch
    let originalPerformanceObserver
    let batch
    let collection
    let viewContexts
    let now

    beforeEach(() => {
      now = new Date()
      jasmine.clock().install()
      jasmine.clock().mockDate(now)
      localStorage.removeItem(SESSION_STORE_KEY)
      deleteCookie(SESSION_STORE_KEY, {})
      resetInitCookies()
      originalFetch = window.fetch
      originalPerformanceObserver = window.PerformanceObserver
      window.PerformanceObserver = undefined
      // Keep the first request pending to exercise the independent exit copy.
      window.fetch = jasmine.createSpy('fetch').and.callFake(() => new Promise(() => {}))
      spyOn(navigator, 'sendBeacon').and.returnValue(true)
    })

    afterEach(() => {
      if (batch) batch.stop()
      if (collection) collection.stop()
      if (viewContexts) viewContexts.stop()
      stopSessionManager()
      localStorage.removeItem(SESSION_STORE_KEY)
      deleteCookie(SESSION_STORE_KEY, {})
      resetInitCookies()
      window.fetch = originalFetch
      window.PerformanceObserver = originalPerformanceObserver
      jasmine.clock().uninstall()
      batch = collection = viewContexts = undefined
    })

    function setup(options = {}, getDeviceInfo = cb => cb({})) {
      const lifeCycle = new LifeCycle()
      const pageExitObservable = new Observable()
      const configuration = Object.assign({
        sessionStoreStrategyType: { type: persistence, cookieOptions: {} },
        rumEndpoint: 'https://example.com/v1/write/rum',
        batchBytesLimit: 16384,
        batchMessagesLimit: 50,
        flushTimeout: 30000,
        messageBytesLimit: 262144,
        sendContentTypeByJson: true,
        applicationId: 'forced-view-app',
        sessionSampleRate: 0,
        sessionOnErrorSampleRate: 0,
        sessionReplaySampleRate: 0,
        sessionReplayOnErrorSampleRate: 0,
        defaultPrivacyLevel: 'mask',
        trackViewsManually: true,
        excludedActivityUrls: [],
        eventRateLimiterThreshold: 100
      }, options)
      const session = startRumSessionManager(configuration, lifeCycle)
      batch = startRumBatch(configuration, lifeCycle, new Observable(), () => {},
        pageExitObservable, session.expireObservable, createIdentityEncoder)
      viewContexts = startViewContexts(lifeCycle)
      const commonContext = { user: {}, context: {} }
      startRumAssembly(configuration, lifeCycle, session,
        { getId: () => 'forced-view-user' }, viewContexts,
        { findUrl: () => ({ url: 'https://example.com/checkout', path: '/checkout' }) },
        { findActionId: () => undefined, findAllActionId: () => [] },
        { get: () => ({}) }, () => commonContext, () => {}, getDeviceInfo)
      const recordingStateObservable = new Observable()
      const recorderApi = {
        getReplayStats: () => undefined,
        isRecording: () => false,
        recordingStateObservable
      }
      const updates = []
      lifeCycle.subscribe(LifeCycleEventType.VIEW_UPDATED, event => updates.push(event))
      collection = startViewCollection(lifeCycle, configuration,
        { href: 'https://example.com/checkout' }, new Observable(), new Observable(),
        { findAll: () => [] }, recorderApi, { name: 'Checkout' })
      return { session, lifeCycle, pageExitObservable, recordingStateObservable, updates, configuration, commonContext }
    }

    function firstView() {
      const rows = JSON.parse(window.fetch.calls.first().args[1].body)
      expect(rows.length).toBe(1)
      expect(rows[0].measurement).toBe('view')
      return rows[0]
    }

    function latestView() {
      const rows = JSON.parse(window.fetch.calls.mostRecent().args[1].body)
      expect(rows.length).toBe(1)
      return rows[0]
    }

    it('should send once per explicit force call with the latest user, global and View context', () => {
      const { session, commonContext } = setup()
      session.setForcedSession({ refreshView: true })
      const initialView = firstView()
      expect(window.fetch).toHaveBeenCalledTimes(1)

      commonContext.user = { id: 'vip-user' }
      commonContext.context = { vip: true, phase: 'global' }
      collection.setViewContext({ phase: 'checkout', cart: 'cart-2' })
      expect(window.fetch).toHaveBeenCalledTimes(1)
      session.setForcedSession({ refreshView: true })
      expect(window.fetch).toHaveBeenCalledTimes(2)
      expect(latestView().tags.view_id).toBe(initialView.tags.view_id)
      expect(latestView().tags.session_id).toBe(initialView.tags.session_id)
      expect(latestView().tags.userid).toBe('vip-user')
      expect(latestView().fields.vip).toBe(true)
      expect(latestView().fields.phase).toBe('checkout')
      expect(latestView().fields.cart).toBe('cart-2')
      expect(latestView().fields.view_update_time).toBe(initialView.fields.view_update_time + 1)

      // Even an unchanged explicit call requests one send. Polling and internal
      // Replay forcing must not inherit that behavior.
      session.setForcedSession({ refreshView: true })
      expect(window.fetch).toHaveBeenCalledTimes(3)
      const explicitVersion = latestView().fields.view_update_time
      session.setForcedSession()
      session.setErrorForSession()
      jasmine.clock().tick(6000)
      expect(window.fetch).toHaveBeenCalledTimes(3)
      expect(navigator.sendBeacon).not.toHaveBeenCalled()

      jasmine.clock().tick(24000)
      expect(window.fetch).toHaveBeenCalledTimes(4)
      expect(latestView().tags.userid).toBe('vip-user')
      expect(latestView().fields.view_update_time).toBeGreaterThanOrEqual(explicitVersion)
    })

    it('should refresh an anonymous first View when another page restores an already forced session', () => {
      const firstPage = setup()
      firstPage.session.setForcedSession({ refreshView: true })
      const firstSessionId = firstView().tags.session_id
      const firstViewId = firstView().tags.view_id
      batch.stop()
      collection.stop()
      viewContexts.stop()
      stopSessionManager()
      window.fetch.calls.reset()

      const { session, commonContext } = setup()
      const anonymousView = firstView()
      expect(anonymousView.tags.session_id).toBe(firstSessionId)
      expect(anonymousView.tags.view_id).not.toBe(firstViewId)
      expect(anonymousView.tags.userid).toBe('forced-view-user')
      commonContext.user = { id: 'restored-vip' }
      commonContext.context = { current_page: 'next' }
      session.setForcedSession({ refreshView: true })
      expect(window.fetch).toHaveBeenCalledTimes(2)
      expect(latestView().tags.session_id).toBe(firstSessionId)
      expect(latestView().tags.view_id).toBe(anonymousView.tags.view_id)
      expect(latestView().tags.userid).toBe('restored-vip')
      expect(latestView().fields.current_page).toBe('next')
      expect(latestView().fields.view_update_time).toBe(2)
    })

    it('should refresh only the active route on a repeated explicit force call', () => {
      const { session, commonContext } = setup({ sessionSampleRate: 100 })
      session.setForcedSession({ refreshView: true })
      const oldViewId = latestView().tags.view_id
      collection.startView({ name: 'Confirmation' })
      const currentViewId = viewContexts.findView().id
      window.fetch.calls.reset()
      commonContext.context = { phase: 'confirmation' }
      session.setForcedSession({ refreshView: true })
      expect(window.fetch).toHaveBeenCalledTimes(1)
      expect(latestView().tags.view_id).toBe(currentViewId)
      expect(latestView().tags.view_id).not.toBe(oldViewId)
      expect(latestView().fields.phase).toBe('confirmation')
    })

    it('should pass repeated explicit force updates through beforeSend', () => {
      let phase = 'first'
      const beforeSend = jasmine.createSpy('beforeSend').and.callFake(event => {
        event.context.checked_phase = phase
      })
      const { session } = setup({ beforeSend })
      session.setForcedSession({ refreshView: true })
      expect(window.fetch).toHaveBeenCalledTimes(1)
      phase = 'repeat'
      session.setForcedSession({ refreshView: true })
      expect(window.fetch).toHaveBeenCalledTimes(2)
      expect(beforeSend).toHaveBeenCalledTimes(2)
      expect(latestView().fields.checked_phase).toBe('repeat')
    })

    if (persistence === SessionPersistence.COOKIE) {
      it('should wait for the cookie lock before sending each queued explicit force update', () => {
        const { session, commonContext } = setup()
        session.setForcedSession({ refreshView: true })
        const storedSession = getCookie(SESSION_STORE_KEY, {})
        setCookie(SESSION_STORE_KEY, storedSession + '&lock=busy--' + now.getTime(), 60000, {})
        commonContext.context = { phase: 'after-lock' }
        session.setForcedSession({ refreshView: true })
        session.setForcedSession({ refreshView: true })
        expect(window.fetch).toHaveBeenCalledTimes(1)
        setCookie(SESSION_STORE_KEY, storedSession, 60000, {})
        jasmine.clock().tick(LOCK_RETRY_DELAY)
        expect(window.fetch).toHaveBeenCalledTimes(3)
        expect(latestView().fields.phase).toBe('after-lock')
        expect(latestView().fields.view_update_time).toBe(4)
      })
    }

    ;[0, 100].forEach(sessionOnErrorSampleRate => {
      it(`should immediately send the existing View after force without advancing timers (error sampling ${sessionOnErrorSampleRate})`, () => {
        const { session, updates } = setup({ sessionOnErrorSampleRate })
        const viewId = viewContexts.findView().id
        expect(window.fetch).not.toHaveBeenCalled()
        session.setForcedSession()
        expect(window.fetch).toHaveBeenCalledTimes(1)
        expect(firstView().tags.view_id).toBe(viewId)
        expect(firstView().tags.session_id).toBe(session.findTrackedSession().id)
        expect(updates.length).toBe(2)
        // Repeated internal forcing, such as Replay startup, stays idempotent.
        session.setForcedSession()
        expect(window.fetch).toHaveBeenCalledTimes(1)
        expect(updates.length).toBe(2)
      })
    })

    it('should retain the forced View for an immediate hidden exit while its first request is pending', async () => {
      const { session, pageExitObservable } = setup()
      session.setForcedSession()
      expect(window.fetch).toHaveBeenCalledTimes(1)
      pageExitObservable.notify({ reason: PageExitReason.HIDDEN })
      expect(navigator.sendBeacon).not.toHaveBeenCalled()
      expect(window.fetch).toHaveBeenCalledTimes(2)
      expect(window.fetch.calls.mostRecent().args[1].keepalive).toBeTrue()
      const rows = JSON.parse(window.fetch.calls.mostRecent().args[1].body)
      expect(rows.length).toBe(1)
      expect(rows[0].tags.view_id).toBe(firstView().tags.view_id)
      expect(rows[0].tags.session_id).toBe(firstView().tags.session_id)
    })

    it('should immediately send the latest user and context when an already sampled session becomes forced', () => {
      const { session, recordingStateObservable, commonContext } = setup({ sessionSampleRate: 100 })
      const initialView = firstView()
      commonContext.user = { id: 'vip-user' }
      commonContext.context = { vip: true }
      session.setForcedSession()
      expect(window.fetch).toHaveBeenCalledTimes(2)
      const rows = JSON.parse(window.fetch.calls.mostRecent().args[1].body)
      expect(rows.length).toBe(1)
      expect(rows[0].tags.view_id).toBe(initialView.tags.view_id)
      expect(rows[0].tags.session_id).toBe(initialView.tags.session_id)
      expect(rows[0].tags.userid).toBe('vip-user')
      expect(rows[0].tags.session_is_forced).toBe('true')
      expect(rows[0].fields.view_update_time).toBe(2)
      expect(rows[0].fields.vip).toBe(true)
      expect(navigator.sendBeacon).not.toHaveBeenCalled()
      session.setForcedSession()
      recordingStateObservable.notify(true)
      jasmine.clock().tick(6000)
      expect(window.fetch).toHaveBeenCalledTimes(2)
    })

    it('should preserve forced delivery while device information delays assembly', () => {
      let resolveDeviceInfo
      const { session, commonContext } = setup({ sessionSampleRate: 100 }, callback => {
        resolveDeviceInfo = callback
      })
      commonContext.user = { id: 'vip-user' }
      session.setForcedSession()
      expect(window.fetch).not.toHaveBeenCalled()
      resolveDeviceInfo({})
      expect(window.fetch).toHaveBeenCalledTimes(2)
      const rows = JSON.parse(window.fetch.calls.mostRecent().args[1].body)
      expect(rows[0].tags.userid).toBe('vip-user')
      expect(rows[0].fields.view_update_time).toBe(2)
    })

    it('should immediately send only the current sampled View after a route change', () => {
      const { session, commonContext } = setup({ sessionSampleRate: 100 })
      const oldViewId = viewContexts.findView().id
      collection.startView({ name: 'Confirmation' })
      const currentViewId = viewContexts.findView().id
      commonContext.user = { id: 'vip-user' }
      session.setForcedSession()
      expect(window.fetch).toHaveBeenCalledTimes(3)
      const rows = JSON.parse(window.fetch.calls.mostRecent().args[1].body)
      expect(rows.length).toBe(1)
      expect(rows[0].tags.view_id).toBe(currentViewId)
      expect(rows[0].tags.view_id).not.toBe(oldViewId)
      expect(rows[0].tags.userid).toBe('vip-user')
    })

    it('should not resend the first forced View when Replay starts', () => {
      const { session, recordingStateObservable } = setup()
      session.setForcedSession()
      recordingStateObservable.notify(true)
      expect(window.fetch).toHaveBeenCalledTimes(1)
    })

    ;['stopped', 'expired', 'cross-tab'].forEach(boundary => {
      it(`should send exactly one new View when forcing a ${boundary} session`, () => {
        const { session, updates, configuration, commonContext } = setup()
        const oldViewId = viewContexts.findView().id
        if (boundary === 'stopped') {
          session.expire()
        } else if (boundary === 'expired') {
          jasmine.clock().mockDate(new Date(now.getTime() + SESSION_TIME_OUT_DELAY * 2))
        } else {
          const otherTab = startRumSessionManager(configuration, new LifeCycle())
          otherTab.startSession({ sessionSampleRate: 100 })
        }
        session.setForcedSession({ refreshView: true })
        expect(window.fetch).toHaveBeenCalledTimes(1)
        expect(firstView().tags.view_id).not.toBe(oldViewId)
        expect(firstView().tags.view_id).toBe(viewContexts.findView().id)
        expect(updates.filter(event => event.id === viewContexts.findView().id).length).toBe(1)
      })
    })

    it('should update only the current View after a route change', () => {
      const { session, updates } = setup()
      collection.startView({ name: 'Confirmation' })
      const currentViewId = viewContexts.findView().id
      const previousUpdates = updates.length
      session.setForcedSession()
      expect(window.fetch).toHaveBeenCalledTimes(1)
      expect(firstView().tags.view_id).toBe(currentViewId)
      expect(updates.length).toBe(previousUpdates + 1)
    })

    it('should unsubscribe from forced session updates when collection stops', () => {
      const { session, updates } = setup()
      collection.stop()
      collection = undefined
      const previousUpdates = updates.length
      session.setForcedSession()
      expect(updates.length).toBe(previousUpdates)
      expect(window.fetch).not.toHaveBeenCalled()
    })
  })
})
