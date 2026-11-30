import {
  LifeCycle,
  LifeCycleEventType,
  RumEventType,
  SessionPersistence,
  SESSION_STORE_KEY,
  SESSION_TIME_OUT_DELAY,
  stopSessionManager,
  relativeNow
} from '@cloudcare/browser-core'
import { startRumSessionManager } from './rumSessionManager'
import { startRumAssembly } from './assembly'
import { startRecording } from '../boot/startRecording'
import { SEGMENT_DURATION_LIMIT } from './replay/segmentCollection/segmentCollection'
import {
  getCookie,
  deleteCookie,
  resetInitCookies
} from '../../../core/src/browser/cookie'

const persistenceTypes = [
  SessionPersistence.LOCAL_STORAGE,
  SessionPersistence.COOKIE
]

persistenceTypes.forEach((persistence) => {
  describe(`forced session integration (${persistence})`, () => {
    let recording
    let now

    beforeEach(() => {
      now = new Date()
      jasmine.clock().install()
      jasmine.clock().mockDate(now)
      localStorage.clear()
      deleteCookie(SESSION_STORE_KEY, {})
      resetInitCookies()
    })

    afterEach(() => {
      if (recording) {
        recording.stop()
        recording = undefined
      }
      stopSessionManager()
      localStorage.clear()
      resetInitCookies()
      jasmine.clock().uninstall()
      deleteCookie(SESSION_STORE_KEY, {})
    })

    function readStoredSession() {
      return persistence === SessionPersistence.COOKIE
        ? getCookie(SESSION_STORE_KEY, {})
        : localStorage.getItem(SESSION_STORE_KEY)
    }

    function createManager(options = {}, lifeCycle = new LifeCycle()) {
      const configuration = Object.assign(
        {
          sessionStoreStrategyType: { type: persistence, cookieOptions: {} },
          sessionSampleRate: 0,
          sessionOnErrorSampleRate: 0,
          sessionReplaySampleRate: 0,
          sessionReplayOnErrorSampleRate: 0,
          eventRateLimiterThreshold: 100,
          defaultPrivacyLevel: 'mask-user-input'
        },
        options
      )
      return {
        configuration,
        lifeCycle,
        manager: startRumSessionManager(configuration, lifeCycle)
      }
    }

    function assembleAction({ configuration, lifeCycle, manager }) {
      const collected = jasmine.createSpy('RUM_EVENT_COLLECTED')
      lifeCycle.subscribe(LifeCycleEventType.RUM_EVENT_COLLECTED, collected)
      startRumAssembly(
        configuration,
        lifeCycle,
        manager,
        { getId: () => 'forced-session-user' },
        { findView: () => ({ id: 'forced-session-view' }) },
        { findUrl: () => ({ url: 'https://example.com/', path: '/' }) },
        { findActionId: () => undefined, findAllActionId: () => [] },
        { get: () => ({}) },
        () => ({ context: {}, user: {}, hasReplay: true }),
        jasmine.createSpy('reportError'),
        (callback) => callback({})
      )
      emitAction(lifeCycle)
      return collected
    }

    function emitAction(lifeCycle) {
      lifeCycle.notify(LifeCycleEventType.RAW_RUM_EVENT_COLLECTED, {
        startTime: relativeNow(),
        rawRumEvent: {
          type: RumEventType.ACTION,
          action: { id: 'forced-session-action' }
        }
      })
    }

    function startReplay({ configuration, lifeCycle, manager }) {
      const encoder = {
        empty: true,
        isAsync: false,
        isEmpty() {
          return this.empty
        },
        write(data, callback) {
          this.empty = false
          if (callback) {
            callback(data.length)
          }
        },
        finish(callback) {
          this.empty = true
          callback({
            rawBytesCount: 100,
            output: new Uint8Array([1, 2, 3]),
            outputBytesCount: 3
          })
        }
      }
      const send = jasmine.createSpy('replay send')
      recording = startRecording(
        lifeCycle,
        configuration,
        manager,
        { findView: () => ({ id: 'forced-session-view' }) },
        encoder, { send, sendOnExit: jasmine.createSpy('replay sendOnExit') }
      )
      return send
    }

    it('should assign an id and emit an action when forcing an untracked session', () => {
      const context = createManager()
      expect(context.manager.findTrackedSession()).toBeUndefined()
      context.manager.setForcedSession()
      expect(context.manager.findTrackedSession().id).toEqual(jasmine.any(String))
      expect(assembleAction(context)).toHaveBeenCalledTimes(1)
    })

    it('should send ordinary replay without an error when forced', () => {
      const context = createManager()
      context.manager.setForcedSession()
      const send = startReplay(context)
      jasmine.clock().tick(SEGMENT_DURATION_LIMIT)
      expect(send).toHaveBeenCalled()
    })

    ;[
      { sessionReplaySampleRate: 100 },
      { sessionReplaySampleRate: 0 },
      { sessionReplayOnErrorSampleRate: 100 }
    ].forEach((replayOptions, index) => {
      it(`RUM error-only variant ${index}: forcing must emit events before the first error`, () => {
        const context = createManager(Object.assign({ sessionOnErrorSampleRate: 100 }, replayOptions))
        context.manager.setForcedSession()
        expect(context.manager.findTrackedSession().isSessionForced).toBeTrue()
        expect(assembleAction(context)).toHaveBeenCalledTimes(1)
      })
    })

    ;[false, true].forEach((errorOnlySession) => {
      ;[false, true].forEach((forceAfterRecordingStarts) => {
        it(`Replay error-only: sessionErrorOnly=${errorOnlySession}, forceAfterStart=${forceAfterRecordingStarts} must send without an error`, () => {
          const context = createManager({
            sessionSampleRate: errorOnlySession ? 0 : 100,
            sessionOnErrorSampleRate: errorOnlySession ? 100 : 0,
            sessionReplayOnErrorSampleRate: 100
          })
          if (!forceAfterRecordingStarts) context.manager.setForcedSession()
          const send = startReplay(context)
          if (forceAfterRecordingStarts) context.manager.setForcedSession()
          expect(context.manager.findTrackedSession().isSessionForced).toBeTrue()
          jasmine.clock().tick(SEGMENT_DURATION_LIMIT)
          expect(send).toHaveBeenCalled()
        })
      })
    })

    it('cross-tab: forcing must adopt the new stored session id when the previous local session was forced', () => {
      const context = createManager({ sessionSampleRate: 100 })
      const expired = jasmine.createSpy('expired')
      const renewed = jasmine.createSpy('renewed')
      context.lifeCycle.subscribe(LifeCycleEventType.SESSION_EXPIRED, expired)
      context.lifeCycle.subscribe(LifeCycleEventType.SESSION_RENEWED, renewed)
      context.manager.setForcedSession()
      const oldId = context.manager.findTrackedSession().id
      // A second manager shares persistence, like another same-origin tab.
      const otherTab = createManager({ sessionSampleRate: 100 })
      otherTab.manager.startSession()
      const newId = otherTab.manager.findTrackedSession().id
      expect(newId).not.toBe(oldId)
      // Force before the 1-second polling loop sees the external renewal.
      context.manager.setForcedSession()
      jasmine.clock().tick(2000)
      expect(readStoredSession()).toContain(`id=${newId}`)
      expect(context.manager.findTrackedSession().id).toBe(newId)
      expect(expired).toHaveBeenCalledTimes(1)
      expect(renewed).toHaveBeenCalledTimes(1)
    })

    it('delayed expiry: forcing must notify the real expiration boundary', () => {
      const context = createManager({ sessionSampleRate: 100 })
      const expired = jasmine.createSpy('SESSION_EXPIRED')
      context.lifeCycle.subscribe(LifeCycleEventType.SESSION_EXPIRED, expired)
      const expirationTime = Number(/(?:^|&)expire=(\d+)/.exec(readStoredSession())[1])
      // Simulate a suspended tab resuming before its polling callback runs.
      jasmine.clock().mockDate(new Date(now.getTime() + SESSION_TIME_OUT_DELAY * 2))
      context.manager.setForcedSession()
      expect(expired).toHaveBeenCalledOnceWith(expirationTime)
    })

    it('should keep error-only RUM and Replay gated until an error when not forced', () => {
      const context = createManager({
        sessionOnErrorSampleRate: 100,
        sessionReplayOnErrorSampleRate: 100
      })
      const collected = assembleAction(context)
      expect(collected).not.toHaveBeenCalled()
      const send = startReplay(context)
      jasmine.clock().tick(SEGMENT_DURATION_LIMIT)
      expect(send).not.toHaveBeenCalled()

      context.manager.setErrorForSession()
      expect(send).toHaveBeenCalled()
      emitAction(context.lifeCycle)
      expect(collected).toHaveBeenCalledTimes(1)
    })

    it('should unlock buffered Replay once and keep the current session on repeated forcing', () => {
      const context = createManager({
        sessionSampleRate: 100,
        sessionReplayOnErrorSampleRate: 100
      })
      const sessionId = context.manager.findTrackedSession().id
      const renewed = jasmine.createSpy('renewed')
      context.lifeCycle.subscribe(LifeCycleEventType.SESSION_RENEWED, renewed)
      const send = startReplay(context)
      jasmine.clock().tick(SEGMENT_DURATION_LIMIT)
      expect(send).not.toHaveBeenCalled()

      context.manager.setForcedSession()
      expect(send).toHaveBeenCalledTimes(1)
      context.manager.setForcedSession()
      context.manager.setErrorForSession()
      expect(send).toHaveBeenCalledTimes(1)
      expect(context.manager.findTrackedSession().id).toBe(sessionId)
      expect(renewed).not.toHaveBeenCalled()
    })

    it('should restore the configured error-only sampling after a forced session ends', () => {
      const context = createManager({
        sessionOnErrorSampleRate: 100,
        sessionReplayOnErrorSampleRate: 100
      })
      context.manager.setForcedSession()
      expect(context.manager.findTrackedSession()).toEqual(
        jasmine.objectContaining({
          isSessionForced: true,
          isErrorSession: false,
          errorSessionReplayAllowed: false,
          sessionHasError: false
        })
      )
      context.manager.startSession()
      expect(context.manager.findTrackedSession()).toEqual(
        jasmine.objectContaining({
          isSessionForced: false,
          isErrorSession: true,
          errorSessionReplayAllowed: true,
          sessionHasError: false
        })
      )
      expect(assembleAction(context)).not.toHaveBeenCalled()
    })
  })
})
