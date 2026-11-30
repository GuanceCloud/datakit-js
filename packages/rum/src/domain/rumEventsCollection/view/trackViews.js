import {
  shallowClone,
  elapsed,
  UUID,
  ONE_MINUTE,
  throttle,
  clocksNow,
  clocksOrigin,
  timeStampNow,
  looksLikeRelativeTime,
  ViewLoadingType,
  LifeCycleEventType,
  PageExitReason,
  SESSION_TIME_OUT_DELAY,
  isHashAnAnchor,
  getPathFromHash,
  noop,
  setInterval,
  Observable,
  clearInterval,
  setTimeout,
  clearTimeout,
  isNullUndefinedDefaultValue,
  createContextManager,
  addEventListeners,
  DOM_EVENT,
  canUseEventBridge
} from '@cloudcare/browser-core'

import { trackInitialViewMetrics } from './trackInitialViewTimings'
import { trackCommonViewMetrics } from './trackCommonViewMetrics'
import { trackViewEventCounts } from './trackViewEventCounts'
import { trackSoftNavigationMetrics } from './trackSoftNavigationMetrics'
import { getSelectorFromElement } from '../actions/getSelectorsFromElement'
export var THROTTLE_VIEW_UPDATE_PERIOD = 3000
export var SESSION_KEEP_ALIVE_INTERVAL = 5 * ONE_MINUTE
export var KEEP_TRACKING_AFTER_VIEW_DELAY = 5 * ONE_MINUTE
export function trackViews(
  location,
  lifeCycle,
  domMutationObservable,
  configuration,
  locationChangeObservable,
  areViewsTrackedAutomatically,
  initialViewOptions,
  recorderApi
) {
  var eventBridgeAvailable = canUseEventBridge()
  var activeViews = new Set()
  function startNewView(
    loadingType,
    startClocks,
    viewOptions,
    canMatchSoftNavigation,
    fallbackNavigationType
  ) {
    var newlyCreatedView = newView(
      lifeCycle,
      domMutationObservable,
      configuration,
      location,
      loadingType,
      startClocks,
      viewOptions,
      canMatchSoftNavigation,
      fallbackNavigationType,
      recorderApi,
      eventBridgeAvailable
    )
    activeViews.add(newlyCreatedView)
    newlyCreatedView.stopObservable.subscribe(function () {
      activeViews.delete(newlyCreatedView)
      if (softNavigationView === newlyCreatedView) {
        softNavigationView = undefined
      }
    })
    return newlyCreatedView
  }
  var currentView = startNewView(
    ViewLoadingType.INITIAL_LOAD,
    clocksOrigin(),
    initialViewOptions
  )
  var softNavigationView
  var softNavigationInteractionId
  var softNavigationMetricsTracking = trackSoftNavigationMetrics(
    function (entry) {
      if (entry.entryType === 'soft-navigation') {
        softNavigationView = findSoftNavigationView(activeViews, entry)
        softNavigationInteractionId = entry.interactionId
        if (softNavigationView) {
          softNavigationView.$rSetSoftNavigationMetrics(
            entry.navigationType,
            entry.duration,
            getSoftNavigationLcp(
              configuration,
              entry.getLargestInteractionContentfulPaint
                ? entry.getLargestInteractionContentfulPaint()
                : entry.largestInteractionContentfulPaint
            )
          )
        }
      } else if (
        softNavigationView &&
        softNavigationInteractionId === entry.interactionId
      ) {
        softNavigationView.$rSetSoftNavigationMetrics(
          undefined,
          undefined,
          getSoftNavigationLcp(configuration, entry)
        )
      }
    }
  )
  var forcedSessionSubscription
  startViewLifeCycle()
  var pendingNavigation
  var locationChangeSubscription = renewViewOnLocationChange(
    locationChangeObservable
  )
  function startViewLifeCycle() {
    function renewCurrentView() {
      currentView = startNewView(ViewLoadingType.ROUTE_CHANGE, undefined, {
        name: currentView.name,
        service: currentView.service,
        version: currentView.version,
        excludeHashRouteOuterQuery: currentView.excludeHashRouteOuterQuery,
        context: currentView.contextManager.getContext()
      })
    }
    lifeCycle.subscribe(LifeCycleEventType.SESSION_RENEWED, renewCurrentView)
    forcedSessionSubscription = lifeCycle.subscribe(
      LifeCycleEventType.SESSION_FORCED,
      function () {
        currentView.update({ isForcedSessionUpdate: true })
      }
    )

    lifeCycle.subscribe(
      LifeCycleEventType.SESSION_EXPIRED,
      function (sessionExpirationTime) {
        var sessionExpirationClocks
        if (
          typeof sessionExpirationTime === 'number' &&
          sessionExpirationTime >= currentView.startClocks.timeStamp
        ) {
          const origin = clocksOrigin()
          sessionExpirationClocks = {
            relative: elapsed(origin.timeStamp, sessionExpirationTime),
            timeStamp: sessionExpirationTime
          }
        }
        currentView.end({
          sessionIsActive: false,
          endClocks: sessionExpirationClocks
        })
      }
    )
  }

  function renewViewOnLocationChange(locationChangeObservable) {
    return locationChangeObservable.subscribe(function (params) {
      var oldLocation = params.oldLocation
      var newLocation = params.newLocation
      if (areDifferentLocation(oldLocation, newLocation)) {
        if (!areViewsTrackedAutomatically) {
          pendingNavigation = [newLocation.href, params.navigationType]
          return
        }
        currentView.end()
        currentView = startNewView(
          ViewLoadingType.ROUTE_CHANGE,
          undefined,
          undefined,
          true,
          params.navigationType
        )
        return
      }
    })
  }

  return {
    addTiming: function (name, time) {
      if (typeof time === 'undefined') {
        time = timeStampNow()
      }
      currentView.addTiming(name, time)
    },
    startView: function (options, startClocks) {
      var fallbackNavigationType
      if (pendingNavigation && pendingNavigation[0] === location.href) {
        fallbackNavigationType = pendingNavigation[1]
      }
      pendingNavigation = undefined
      currentView.end({ endClocks: startClocks })
      currentView = startNewView(
        ViewLoadingType.ROUTE_CHANGE,
        startClocks,
        options,
        true,
        fallbackNavigationType
      )
    },
    setViewContext: (context) => {
      currentView.contextManager.setContext(context)
    },
    setViewContextProperty: (key, value) => {
      currentView.contextManager.setContextProperty(key, value)
    },
    setViewName: (name) => {
      currentView.setViewName(name)
    },
    getViewContext: () => currentView.contextManager.getContext(),
    stop: function () {
      if (locationChangeSubscription) {
        locationChangeSubscription.unsubscribe()
      }
      forcedSessionSubscription.unsubscribe()
      softNavigationMetricsTracking()
      currentView.end()
      activeViews.forEach(function (view) {
        view.stop()
      })
    }
  }
}

function newView(
  lifeCycle,
  domMutationObservable,
  configuration,
  initialLocation,
  loadingType,
  startClocks,
  viewOptions,
  canMatchSoftNavigation,
  fallbackNavigationType,
  recorderApi,
  eventBridgeAvailable
) {
  var maxViewDuration = eventBridgeAvailable ? Infinity : SESSION_TIME_OUT_DELAY
  // Setup initial values
  if (startClocks === undefined) {
    startClocks = clocksNow()
  }
  var id = UUID()
  var stopObservable = new Observable()
  var customTimings = {}
  var documentVersion = 0
  var endClocks
  var location = shallowClone(initialLocation)
  const contextManager = createContextManager()
  var sessionIsActive = true
  var name
  var service
  var version
  var context
  if (viewOptions) {
    name = viewOptions.name
    service = viewOptions.service
    version = viewOptions.version
    context = viewOptions.context
  }
  if (context) {
    contextManager.setContext(context)
  }
  var viewCreatedEvent = {
    id: id,
    name: name,
    startClocks: startClocks,
    service: service,
    version: version,
    excludeHashRouteOuterQuery: viewOptions && viewOptions.excludeHashRouteOuterQuery,
    url: viewOptions && viewOptions.url
  }
  lifeCycle.notify(LifeCycleEventType.BEFORE_VIEW_CREATED, viewCreatedEvent)
  lifeCycle.notify(LifeCycleEventType.VIEW_CREATED, viewCreatedEvent)

  // Update the view every time the measures are changing
  var _scheduleViewUpdate = throttle(
    triggerViewUpdate,
    THROTTLE_VIEW_UPDATE_PERIOD,
    {
      leading: false
    }
  )
  var throttled = _scheduleViewUpdate.throttled
  var cancelScheduleViewUpdate = _scheduleViewUpdate.cancel

  var _trackCommonViewMetrics = trackCommonViewMetrics(
    lifeCycle,
    domMutationObservable,
    configuration,
    scheduleViewUpdate,
    loadingType,
    startClocks
  )
  var setLoadEvent = _trackCommonViewMetrics.setLoadEvent
  var stopCommonViewMetricsTracking = _trackCommonViewMetrics.stop
  var getCommonViewMetrics = _trackCommonViewMetrics.getCommonViewMetrics
  var stopINPTracking = _trackCommonViewMetrics.stopINPTracking
  var setViewEnd = _trackCommonViewMetrics.setViewEnd
  var _trackInitialViewTimings =
    loadingType === ViewLoadingType.INITIAL_LOAD
      ? trackInitialViewMetrics(
          configuration,
          startClocks,
          setLoadEvent,
          scheduleViewUpdate
        )
      : {
          stop: noop,
          initialViewMetrics: {}
        }
  var stopInitialViewMetricsTracking = _trackInitialViewTimings.stop
  var initialViewMetrics = _trackInitialViewTimings.initialViewMetrics
  var navigationType = fallbackNavigationType
  var _trackViewEventCounts = trackViewEventCounts(
    lifeCycle,
    id,
    scheduleViewUpdate
  )
  var stopEventCountsTracking = _trackViewEventCounts.stop
  var eventCounts = _trackViewEventCounts.eventCounts

  // Session keep alive
  var keepAliveIntervalId = setInterval(
    triggerViewUpdate,
    SESSION_KEEP_ALIVE_INTERVAL
  )
  var replayWasRecording = Boolean(
    recorderApi &&
    typeof recorderApi.isRecording === 'function' &&
    recorderApi.isRecording()
  )
  function updateReplayRecordingState(isRecording) {
    if (replayWasRecording === isRecording) {
      return
    }
    replayWasRecording = isRecording
    if (endClocks === undefined) {
      // Recorder start/stop boundaries need an immediate View update. The
      // existing five-minute View keepalive already covers long-lived active
      // Views, so Replay must not add a second one-minute upload loop.
      triggerViewUpdate()
    }
  }
  var replayRecordingStateSubscription
  var hasReplayRecordingStateObservable = Boolean(
    recorderApi &&
    recorderApi.recordingStateObservable &&
    typeof recorderApi.recordingStateObservable.subscribe === 'function'
  )
  if (hasReplayRecordingStateObservable) {
    replayRecordingStateSubscription =
      recorderApi.recordingStateObservable.subscribe(updateReplayRecordingState)
  }
  var terminalViewUpdated = false
  var restoreTimeoutId
  function cancelRestoreViewUpdate() {
    if (restoreTimeoutId !== undefined) {
      clearTimeout(restoreTimeoutId)
      restoreTimeoutId = undefined
    }
  }
  const pageMayExitSubscription = lifeCycle.subscribe(
    LifeCycleEventType.PAGE_EXITED,
    (pageMayExitEvent) => {
      cancelRestoreViewUpdate()
      if (pageMayExitEvent.reason === PageExitReason.PAGE_TERMINATED) {
        // Refresh duration and context before the batch's synchronous exit
        // flush. Keep Replay running; its terminal handler does no new work.
        if (!terminalViewUpdated) {
          terminalViewUpdated = true
          triggerViewUpdate()
        }
        return
      }
      var isReplayRecording =
        recorderApi &&
        typeof recorderApi.isRecording === 'function' &&
        recorderApi.isRecording()
      if (
        (pageMayExitEvent.reason === PageExitReason.UNLOADING &&
          (!isReplayRecording || !hasReplayRecordingStateObservable)) ||
        (pageMayExitEvent.reason !== PageExitReason.UNLOADING &&
          isReplayRecording) ||
        (eventBridgeAvailable && pageMayExitEvent.reason === PageExitReason.HIDDEN)
      ) {
        // Replay segments flush at non-terminal page-exit boundaries. Keep the View
        // duration aligned with those boundaries while Replay is active. A
        // bridged View also refreshes on hide without ending metric collection.
        // An active recorder with a state observable publishes its final View
        // after stop, so do not publish the same unload boundary twice here.
        triggerViewUpdate()
      }
    }
  )
  var stopWebViewRestoreTracking = noop
  if (eventBridgeAvailable) {
    var wasHidden = document.visibilityState === 'hidden'
    var stopRestoreListeners = addEventListeners(
      window,
      [DOM_EVENT.VISIBILITY_CHANGE, DOM_EVENT.RESUME, DOM_EVENT.PAGE_SHOW],
      function () {
        var isHidden = document.visibilityState === 'hidden'
        var shouldRefresh = wasHidden && !isHidden
        wasHidden = isHidden
        if (isHidden) {
          cancelRestoreViewUpdate()
        } else if (shouldRefresh && !terminalViewUpdated) {
          // Visibility is resumable, including BFCache. Keep the View identity,
          // navigation observers and late resource counters across this boundary.
          // Capture the transition now, but let application event handlers update
          // global context before assembling the restored View.
          restoreTimeoutId = setTimeout(function () {
            restoreTimeoutId = undefined
            if (
              endClocks === undefined &&
              !terminalViewUpdated &&
              document.visibilityState !== 'hidden'
            ) {
              triggerViewUpdate()
            }
          }, 0)
        }
      },
      { capture: true }
    ).stop
    stopWebViewRestoreTracking = function () {
      stopRestoreListeners()
      cancelRestoreViewUpdate()
    }
  }
  triggerViewUpdate()
  // View context update should always be throttled
  contextManager.changeObservable.subscribe(scheduleViewUpdate)

  function triggerBeforeViewUpdate() {
    lifeCycle.notify(LifeCycleEventType.BEFORE_VIEW_UPDATED, {
      id,
      name,
      context: contextManager.getContext(),
      startClocks
    })
  }
  function scheduleViewUpdate() {
    triggerBeforeViewUpdate()
    throttled()
  }

  function triggerViewUpdate(options) {
    cancelScheduleViewUpdate()
    triggerBeforeViewUpdate()
    documentVersion += 1
    var currentEnd =
      endClocks === undefined ? timeStampNow() : endClocks.timeStamp
    lifeCycle.notify(LifeCycleEventType.VIEW_UPDATED, {
      isForcedSessionUpdate: Boolean(options && options.isForcedSessionUpdate),
      customTimings: customTimings,
      documentVersion: documentVersion,
      id: id,
      name: name,
      service: service,
      version: version,
      context: contextManager.getContext(),
      loadingType: loadingType,
      navigationType: navigationType,
      location: location,
      startClocks: startClocks,
      commonViewMetrics: getCommonViewMetrics(),
      initialViewMetrics: initialViewMetrics,
      duration: Math.min(
        elapsed(startClocks.timeStamp, currentEnd),
        maxViewDuration
      ),
      isActive: endClocks === undefined,
      sessionIsActive: sessionIsActive,
      eventCounts: eventCounts
    })
  }
  var result = {
    update: triggerViewUpdate,
    name: name,
    service: service,
    version: version,
    contextManager: contextManager,
    excludeHashRouteOuterQuery: viewCreatedEvent.excludeHashRouteOuterQuery,
    startClocks: startClocks,
    stopObservable: stopObservable,
    end: function (options) {
      if (endClocks) {
        // view already ended
        return
      }
      endClocks = isNullUndefinedDefaultValue(
        options && options.endClocks,
        clocksNow()
      )
      sessionIsActive = isNullUndefinedDefaultValue(
        options && options.sessionIsActive,
        true
      )
      lifeCycle.notify(LifeCycleEventType.VIEW_ENDED, { endClocks: endClocks })
      lifeCycle.notify(LifeCycleEventType.AFTER_VIEW_ENDED, {
        endClocks: endClocks
      })
      clearInterval(keepAliveIntervalId)
      if (replayRecordingStateSubscription) {
        replayRecordingStateSubscription.unsubscribe()
      }
      setViewEnd(endClocks.relative)
      stopCommonViewMetricsTracking()
      pageMayExitSubscription.unsubscribe()
      stopWebViewRestoreTracking()
      triggerViewUpdate()
      setTimeout(function () {
        result.stop()
      }, KEEP_TRACKING_AFTER_VIEW_DELAY)
    },
    stop: function () {
      stopWebViewRestoreTracking()
      stopInitialViewMetricsTracking()
      stopEventCountsTracking()
      stopINPTracking()
      stopObservable.notify()
    },
    addTiming: function (name, time) {
      if (endClocks) {
        return
      }
      var relativeTime = looksLikeRelativeTime(time)
        ? time
        : elapsed(startClocks.timeStamp, time)
      customTimings[sanitizeTiming(name)] = relativeTime
      scheduleViewUpdate()
    },
    setViewName(updatedName) {
      name = updatedName
      triggerViewUpdate()
    },
    $rSetSoftNavigationMetrics: function (
      softNavigationType,
      firstContentfulPaint,
      largestContentfulPaint
    ) {
      navigationType = softNavigationType || navigationType
      if (typeof firstContentfulPaint === 'number') {
        initialViewMetrics.firstContentfulPaint = firstContentfulPaint
      }
      if (largestContentfulPaint) {
        initialViewMetrics.largestContentfulPaint = largestContentfulPaint
      }
      scheduleViewUpdate()
    }
  }
  result.$rLocation = location
  if (canMatchSoftNavigation) {
    result.$rSoftNavigationStart = startClocks.relative
  }
  return result
}

function findSoftNavigationView(activeViews, softNavigation) {
  // History tracking creates the View before Chrome emits its paint-backed
  // soft-navigation entry. Enrich that View instead of creating a duplicate.
  var matchingView
  var closestStart = Infinity
  activeViews.forEach(function (view) {
    var startDelay = view.$rSoftNavigationStart - softNavigation.startTime
    if (
      startDelay >= -1 &&
      startDelay < closestStart &&
      view.$rLocation.href === softNavigation.name
    ) {
      matchingView = view
      closestStart = startDelay
    }
  })
  return matchingView
}

function getSoftNavigationLcp(configuration, entry) {
  var candidate = entry && entry.largestContentfulPaint
  var renderTime = candidate && (candidate.renderTime || candidate.loadTime)
  if (renderTime) {
    return {
      value: Math.max(renderTime - entry.startTime, 0),
      targetSelector:
        candidate.element &&
        getSelectorFromElement(
          candidate.element,
          configuration.actionNameAttribute
        )
    }
  }
}

/**
 * Timing name is used as facet path that must contain only letters, digits, or the characters - _ . @ $
 */
function sanitizeTiming(name) {
  var sanitized = name.replace(/[^a-zA-Z0-9-_.@$]/g, '_')
  if (sanitized !== name) {
    console.warn(
      'Invalid timing name: ' + name + ', sanitized to: ' + sanitized
    )
  }
  return sanitized
}

function areDifferentLocation(currentLocation, otherLocation) {
  return (
    currentLocation.pathname !== otherLocation.pathname ||
    (!isHashAnAnchor(otherLocation.hash) &&
      getPathFromHash(otherLocation.hash) !==
        getPathFromHash(currentLocation.hash))
  )
}
