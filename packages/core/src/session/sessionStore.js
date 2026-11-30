import { clearInterval, setInterval } from '../helper/timer'
import { Observable } from '../helper/observable'
import { display } from '../helper/display'
import { ONE_SECOND, dateNow, throttle, UUID, assign } from '../helper/tools'
import { selectCookieStrategy, initCookieStrategy } from './sessionInCookie'
import {
  getExpiredSessionState,
  getSessionExpirationTime,
  isSessionInExpiredState,
  isSessionInNotStartedState,
  isSessionStarted
} from './sessionState'
import {
  initLocalStorageStrategy,
  selectLocalStorageStrategy
} from './sessionInLocalStorage'
import { processSessionStoreOperations } from './sessionStoreOperations'
import { SessionPersistence } from './sessionConstants'

/**
 * Every second, the storage will be polled to check for any change that can occur
 * to the session state in another browser tab, or another window.
 * This value has been determined from our previous cookie-only implementation.
 */
export const STORAGE_POLL_DELAY = ONE_SECOND

/**
 * Checks if cookies are available as the preferred storage
 * Else, checks if LocalStorage is allowed and available
 */
export function selectSessionStoreStrategyType(initConfiguration) {
  switch (initConfiguration.sessionPersistence) {
    case SessionPersistence.COOKIE:
      return selectCookieStrategy(initConfiguration)

    case SessionPersistence.LOCAL_STORAGE:
      return selectLocalStorageStrategy()

    case undefined: {
      let sessionStoreStrategyType = selectCookieStrategy(initConfiguration)
      if (
        !sessionStoreStrategyType &&
        initConfiguration.allowFallbackToLocalStorage
      ) {
        sessionStoreStrategyType = selectLocalStorageStrategy()
      }
      return sessionStoreStrategyType
    }

    default:
      display.error(
        `Invalid session persistence '${String(
          initConfiguration.sessionPersistence
        )}'`
      )
  }
}

/**
 * Different session concepts:
 * - tracked, the session has an id and is updated along the user navigation
 * - not tracked, the session does not have an id but it is updated along the user navigation
 * - inactive, no session in store or session expired, waiting for a renew session
 */
export function startSessionStore(
  sessionStoreStrategyType,
  productKey,
  computeSessionState
) {
  const renewObservable = new Observable()
  const expireObservable = new Observable()
  const sessionStateUpdateObservable = new Observable()
  const sessionStoreStrategy =
    sessionStoreStrategyType.type === SessionPersistence.COOKIE
      ? initCookieStrategy(sessionStoreStrategyType.cookieOptions)
      : initLocalStorageStrategy()
  const { expireSession } = sessionStoreStrategy

  const watchSessionTimeoutId = setInterval(watchSession, STORAGE_POLL_DELAY)
  let sessionCache

  startSession()

  const {
    throttled: throttledExpandOrRenewSession,
    cancel: cancelExpandOrRenewSession
  } = throttle(function () {
    processSessionStoreOperations(
      {
        process: function (sessionState) {
          if (isSessionInNotStartedState(sessionState)) {
            return
          }

          const synchronizedSession = synchronizeSession(sessionState)
          expandOrRenewSessionState(synchronizedSession)
          return synchronizedSession
        },
        after: function (sessionState) {
          if (isSessionStarted(sessionState) && !hasSessionInCache()) {
            renewSessionInCache(sessionState)
          }
          sessionCache = sessionState
        }
      },
      sessionStoreStrategy
    )
  }, STORAGE_POLL_DELAY)

  function expandSession() {
    processSessionStoreOperations(
      {
        process: function (sessionState) {
          return hasSessionInCache()
            ? synchronizeSession(sessionState)
            : undefined
        }
      },
      sessionStoreStrategy
    )
  }

  /**
   * allows two behaviors:
   * - if the session is active, synchronize the session cache without updating the session store
   * - if the session is not active, clear the session store and expire the session cache
   */
  function watchSession() {
    processSessionStoreOperations(
      {
        process: function (sessionState) {
          return isSessionInExpiredState(sessionState)
            ? getExpiredSessionState()
            : undefined
        },
        after: synchronizeSession
      },
      sessionStoreStrategy
    )
  }

  function synchronizeSession(sessionState) {
    const storedSessionExpirationTime = getSessionExpirationTime(sessionState)
    if (isSessionInExpiredState(sessionState)) {
      sessionState = getExpiredSessionState()
    }
    if (hasSessionInCache()) {
      if (isSessionInCacheOutdated(sessionState)) {
        expireSessionInCache(
          storedSessionExpirationTime === undefined
            ? getSessionExpirationTime(sessionCache)
            : storedSessionExpirationTime
        )
      } else {
        sessionStateUpdateObservable.notify({
          previousState: sessionCache,
          newState: sessionState
        })
        sessionCache = sessionState
      }
    }
    return sessionState
  }

  function startSession() {
    processSessionStoreOperations(
      {
        process: function (sessionState) {
          if (
            isSessionInNotStartedState(sessionState) ||
            isSessionInExpiredState(sessionState)
          ) {
            return getExpiredSessionState()
          }
        },
        after: function (sessionState) {
          // The first read can finish after session history has already started.
          if (!sessionCache && sessionState[productKey] !== undefined) {
            renewSessionInCache(sessionState)
          } else {
            sessionCache = sessionState
          }
        }
      },
      sessionStoreStrategy
    )
  }

  function expandOrRenewSessionState(sessionState, options) {
    if (isSessionInNotStartedState(sessionState)) {
      return false
    }

    const { trackingType, isTracked } = computeSessionState(
      sessionState[productKey]
    )
    sessionState[productKey] = trackingType
    delete sessionState.isExpired
    if ((isTracked || (options && options.force)) && !sessionState.id) {
      sessionState.id = UUID()
      sessionState.created = String(dateNow())
    }
    if (options && options.force) {
      sessionState.forcedSession = '1'
    }
  }

  function hasSessionInCache() {
    return sessionCache && sessionCache[productKey] !== undefined
  }

  function isSessionInCacheOutdated(sessionState) {
    return (
      sessionCache.id !== sessionState.id ||
      sessionCache[productKey] !== sessionState[productKey]
    )
  }

  function expireSessionInCache(sessionExpirationTime) {
    sessionCache = getExpiredSessionState()
    expireObservable.notify(sessionExpirationTime)
  }

  function renewSessionInCache(sessionState) {
    sessionCache = sessionState
    renewObservable.notify()
  }

  function updateSessionState(partialSessionState) {
    processSessionStoreOperations(
      {
        process: function (sessionState) {
          return assign({}, sessionState, partialSessionState)
        },
        after: synchronizeSession
      },
      sessionStoreStrategy
    )
  }

  function renewSession() {
    cancelExpandOrRenewSession()
    processSessionStoreOperations(
      {
        process: function () {
          const sessionState = getExpiredSessionState()
          expandOrRenewSessionState(sessionState)
          return sessionState
        },
        after: function (sessionState) {
          if (hasSessionInCache()) {
            expireSessionInCache()
          }
          renewSessionInCache(sessionState)
        }
      },
      sessionStoreStrategy
    )
  }

  function forceSession(onComplete) {
    cancelExpandOrRenewSession()
    let shouldRenew
    let sessionExpirationTime
    processSessionStoreOperations(
      {
        process: function (sessionState) {
          sessionExpirationTime = getSessionExpirationTime(sessionState)
          const isInactive =
            isSessionInNotStartedState(sessionState) ||
            isSessionInExpiredState(sessionState)
          // Compare before forcing assigns an id to an untracked session.
          // A different stored session must renew the local history and View.
          shouldRenew =
            isInactive ||
            (hasSessionInCache() && isSessionInCacheOutdated(sessionState))
          if (isInactive) {
            sessionState = getExpiredSessionState()
          }
          expandOrRenewSessionState(sessionState, { force: true })
          return sessionState
        },
        after: function (sessionState) {
          let previousState
          if (!shouldRenew && hasSessionInCache()) {
            previousState = sessionCache
            sessionCache = sessionState
            sessionStateUpdateObservable.notify({
              previousState,
              newState: sessionState
            })
          } else {
            if (hasSessionInCache()) {
              expireSessionInCache(
                sessionExpirationTime === undefined
                  ? getSessionExpirationTime(sessionCache)
                  : sessionExpirationTime
              )
            }
            renewSessionInCache(sessionState)
          }
          // Run only after persistence and history synchronization succeed.
          // A renewed session has no previous active state.
          if (onComplete) {
            onComplete(previousState)
          }
        }
      },
      sessionStoreStrategy
    )
  }

  return {
    expandOrRenewSession: throttledExpandOrRenewSession,
    expandSession,
    getSession: function () {
      return sessionCache
    },
    renewObservable,
    expireObservable,
    sessionStateUpdateObservable,
    restartSession: startSession,
    renewSession,
    forceSession,
    expire: function () {
      cancelExpandOrRenewSession()
      expireSession()
      synchronizeSession(getExpiredSessionState())
    },
    stop: function () {
      cancelExpandOrRenewSession()
      clearInterval(watchSessionTimeoutId)
    },
    updateSessionState
  }
}
