import {
  assign,
  getStatusGroup,
  UUID,
  extend,
  extend2Lev,
  relativeToClocks,
  getUrlParts,
  getQueryParamsFromUrl,
  replaceNumberCharByPath,
  RequestType,
  ResourceType,
  RumEventType,
  LifeCycleEventType,
  toServerDuration,
  createTaskQueue,
  addTelemetryError
} from '@cloudcare/browser-core'
import { getResourceTrackerIdFromHeaders } from './resourceTrackerManager'
import { createFetchTimingRegistry } from './fetchTimingRegistry'
import { createRequestResourceEntryMatcher } from './matchRequestResourceEntry'
import {
  computePerformanceResourceDetails,
  computeResourceEntryDuration,
  computeResourceEntryType,
  computeResourceEntrySize,
  isResourceEntryRequestType,
  isResourceUrlLimit,
  sanitizeDataUrl,
  computeResourceEntryDeliveryType,
  computeResourceEntryProtocol
} from './resourceUtils'
import { PageState } from '../../contexts/pageStateHistory'
import {
  createPerformanceObservable,
  RumPerformanceEntryType
} from '../../performanceObservable'
import { retrieveInitialDocumentResourceTiming } from './retrieveInitialDocumentResourceTiming'
export function startResourceCollection(
  lifeCycle,
  configuration,
  pageStateHistory,
  taskQueue,
  retrieveInitialDocumentResourceTimingImpl,
  resourceTrackerManager,
  excludeDocumentQuery
) {
  if (taskQueue === undefined) {
    taskQueue = createTaskQueue()
  }
  if (typeof retrieveInitialDocumentResourceTimingImpl === 'undefined') {
    retrieveInitialDocumentResourceTimingImpl =
      retrieveInitialDocumentResourceTiming
  }
  if (resourceTrackerManager) {
    resourceTrackerManager.setFlushTrackedResource(function (rawEvent) {
      lifeCycle.notify(LifeCycleEventType.RAW_RUM_EVENT_COLLECTED, rawEvent)
    })
  }
  var requestResourceEntryMatcher = createRequestResourceEntryMatcher()
  var webSocketSubscription = lifeCycle.subscribe(
    LifeCycleEventType.WEBSOCKET_COMPLETED,
    function (event) {
      try {
        lifeCycle.notify(
          LifeCycleEventType.RAW_RUM_EVENT_COLLECTED,
          processWebSocket(event)
        )
      } catch (error) {
        addTelemetryError(error)
      }
    }
  )
  const observesFetchTiming = window.PerformanceObserver && (
    !PerformanceObserver.supportedEntryTypes || PerformanceObserver.supportedEntryTypes.includes('resource')
  )
  const canMatchFetch = observesFetchTiming || window.performance?.getEntriesByName
  const fetchTimings = createFetchTimingRegistry((request, entry) => {
    publishResource(() => processRequest(request, pageStateHistory, entry))
  })
  const started = lifeCycle.subscribe(LifeCycleEventType.REQUEST_STARTED, request => {
    if (request.type === RequestType.FETCH && canMatchFetch) fetchTimings.start(request)
  })
  const completed = lifeCycle.subscribe(LifeCycleEventType.REQUEST_COMPLETED, request => {
    if (request.type === RequestType.FETCH) {
      fetchTimings.complete(request)
      if (!observesFetchTiming && canMatchFetch) {
        const id = request.requestIndex
        taskQueue.push(() => fetchTimings.lookup(id))
      }
    } else {
      handleResource(() => processRequest(request, pageStateHistory,
        requestResourceEntryMatcher.matchRequestResourceEntry(request)))
    }
  })
  const exiting = lifeCycle.subscribe(LifeCycleEventType.PAGE_EXITED, fetchTimings.flush)
  const sessionExpired = lifeCycle.subscribe(LifeCycleEventType.SESSION_EXPIRED, fetchTimings.flush)
  var performanceResourceSubscription = createPerformanceObservable(
    configuration,
    {
      type: RumPerformanceEntryType.RESOURCE,
      buffered: true
    }
  ).subscribe(function (entries) {
    var loop = function (entry) {
      if (entry.initiatorType === 'fetch') {
        fetchTimings.observe(entry)
      } else if (
        !isResourceEntryRequestType(entry) &&
        !isResourceUrlLimit(entry.name, configuration.resourceUrlLimit)
      ) {
        handleResource(function () {
          return processResourceEntry(entry, configuration)
        })
      }
    }
    for (var _i = 0, entries_1 = entries; _i < entries_1.length; _i++) {
      var entry = entries_1[_i]
      loop(entry)
    }
  })

  retrieveInitialDocumentResourceTimingImpl(configuration, function (timing) {
    handleResource(function () {
      return processResourceEntry(timing, configuration)
    })
  }, excludeDocumentQuery)
  function handleResource(computeRawEvent) {
    taskQueue.push(() => publishResource(computeRawEvent))
  }
  function publishResource(computeRawEvent) {
    try {
      const rawEvent = computeRawEvent()
      if (rawEvent) {
        if (
          resourceTrackerManager &&
          rawEvent.domainContext &&
          rawEvent.domainContext.resourceTrackerId &&
          resourceTrackerManager.trackRequestResource(
            rawEvent.domainContext.resourceTrackerId,
            rawEvent
          )
        ) {
          return
        }
        lifeCycle.notify(LifeCycleEventType.RAW_RUM_EVENT_COLLECTED, rawEvent)
      }
    } catch (error) {
      addTelemetryError(error)
    }
  }
  return {
    stop: function () {
      started.unsubscribe()
      completed.unsubscribe()
      exiting.unsubscribe()
      sessionExpired.unsubscribe()
      fetchTimings.stop()
      webSocketSubscription.unsubscribe()
      performanceResourceSubscription.unsubscribe()
    },
    addResource: (resource, savedCommonContext) => {
      handleResource(function () {
        return extend(
          { savedCommonContext: savedCommonContext },
          processCustomResource(resource)
        )
      })
    }
  }
}

export function processWebSocket(event) {
  var duration = event.endClocks.timeStamp - event.startClocks.timeStamp
  return {
    startTime: event.startClocks.relative,
    rawRumEvent: {
      date: event.startClocks.timeStamp,
      type: RumEventType.RESOURCE,
      resource: assign(getResourceUrlFields(event.url), {
        id: UUID(),
        type: ResourceType.WEBSOCKET,
        duration: toServerDuration(duration),
        websocket: {
          connectionId: event.connectionId,
          handshakeSucceeded: event.handshakeSucceeded,
          startTime: event.startClocks.timeStamp,
          endTime: event.endClocks.timeStamp,
          startViewId: event.startViewId,
          endViewId: event.endViewId,
          endViewPath: event.endViewPath,
          trackingEndReason: event.trackingEndReason,
          closeCode: event.closeCode,
          closeReason: event.closeReason,
          wasClean: event.wasClean,
          messagesIn: event.messagesIn,
          messagesOut: event.messagesOut,
          timeToFirstMessageIn: toServerDuration(
            event.firstMessageInOffset
          ),
          timeToFirstMessageOut: toServerDuration(
            event.firstMessageOutOffset
          ),
          lastMessageInAt: event.lastMessageInAt,
          longestInboundSilence: toServerDuration(
            event.longestInboundSilence
          ),
          inboundIdleDurationBeforeClose: toServerDuration(
            event.inboundIdleDurationBeforeClose
          ),
          bufferedAmountMax: event.bufferedAmountMax,
          protocol: event.protocol,
          setupDuration: toServerDuration(event.setupDuration)
        }
      })
    },
    domainContext: {
      isWebSocket: true,
      webSocket: event.webSocket
    }
  }
}

function getResourceUrlFields(rawUrl) {
  var url = sanitizeDataUrl(rawUrl)
  var parts = getUrlParts(url)
  return {
    url: url,
    urlHost: parts.Host,
    urlPath: parts.Path,
    urlPathGroup: replaceNumberCharByPath(parts.Path),
    urlQuery: getQueryParamsFromUrl(url)
  }
}

function processRequest(request, pageStateHistory, matchingTiming) {
  var startClocks = matchingTiming
    ? relativeToClocks(matchingTiming.startTime)
    : request.startClocks
  var tracingInfo = computeRequestTracingInfo(request)

  var type =
    request.type === RequestType.XHR ? ResourceType.XHR : ResourceType.FETCH
  var correspondingTimingOverrides = matchingTiming
    ? computeResourceEntryMetrics(matchingTiming)
    : undefined

  var duration = computeRequestDuration(
    pageStateHistory,
    startClocks,
    request.duration
  )

  var resourceEvent = extend2Lev(
    {
      date: startClocks.timeStamp,
      resource: assign(getResourceUrlFields(request.url), {
        id: UUID(),
        type: type,
        duration: duration,
        durationSource: type === ResourceType.FETCH && (matchingTiming || duration !== undefined)
          ? (matchingTiming ? 'resource_timing' : 'fetch_settled')
          : undefined,
        method: request.method,
        status: request.status,
        statusGroup: getStatusGroup(request.status),
        deliveryType:
          matchingTiming && computeResourceEntryDeliveryType(matchingTiming),
        protocol: matchingTiming && computeResourceEntryProtocol(matchingTiming)
      }),
      type: RumEventType.RESOURCE
    },
    tracingInfo,
    correspondingTimingOverrides
  )
  if (request.visitorId) {
    resourceEvent.context = { visitor_id: request.visitorId }
  }
  return {
    startTime: startClocks.relative,
    rawRumEvent: resourceEvent,
    domainContext: {
      performanceEntry: type === ResourceType.FETCH && matchingTiming
        ? snapshotFetchTiming(matchingTiming)
        : matchingTiming,
      xhr: request.xhr,
      requestHeaderContexts: request.requestHeaderContexts,
      response: request.response,
      requestInput: request.input,
      requestInit: request.init,
      error: request.error,
      isAborted: request.isAborted,
      handlingStack: request.handlingStack,
      resourceTrackerId: 'resourceTrackerId' in request
        ? request.resourceTrackerId
        : getResourceTrackerIdFromHeaders(request.requestHeaderContexts)
    }
  }
}

function processResourceEntry(entry, configuration) {
  var startClocks = relativeToClocks(entry.startTime)
  var tracingInfo = computeResourceEntryTracingInfo(entry)
  var type = computeResourceEntryType(entry)
  var entryMetrics = computeResourceEntryMetrics(entry)
  var resourceEvent = extend2Lev(
    {
      date: startClocks.timeStamp,
      resource: assign(getResourceUrlFields(entry.name), {
        id: UUID(),
        type: type,
        method: 'GET',
        status: discardZeroStatus(entry.responseStatus),
        statusGroup: getStatusGroup(entry.responseStatus),
        deliveryType: computeResourceEntryDeliveryType(entry),
        protocol: computeResourceEntryProtocol(entry)
      }),
      type: RumEventType.RESOURCE
    },
    tracingInfo,
    entryMetrics
  )
  return {
    startTime: startClocks.relative,
    rawRumEvent: resourceEvent,
    domainContext: {
      performanceEntry: entry
    }
  }
}
function processCustomResource(resource) {
  var resourceEvent = {
    date: resource.startClocks.timeStamp,
    resource: {
      id: UUID(),
      type: resource.type
    },
    type: RumEventType.RESOURCE
  }
  return {
    customerContext: resource.context,
    startTime: resource.startClocks.relative,
    rawRumEvent: resourceEvent,
    domainContext: {
      resource: resource
    }
  }
}
function computeResourceEntryMetrics(entry) {
  return {
    resource: extend2Lev(
      {},
      {
        duration: computeResourceEntryDuration(entry)
      },
      computeResourceEntrySize(entry),
      computePerformanceResourceDetails(entry)
    )
  }
}

function computeRequestTracingInfo(request) {
  var hasBeenTraced = request.traceSampled && request.traceId && request.spanId
  if (!hasBeenTraced) {
    return undefined
  }
  return {
    _gc: {
      spanId: request.spanId,
      traceId: request.traceId
    },
    resource: { id: UUID() }
  }
}

function computeRequestDuration(pageStateHistory, startClocks, duration) {
  return !pageStateHistory.wasInPageStateDuringPeriod(
    PageState.FROZEN,
    startClocks.relative,
    duration
  )
    ? toServerDuration(duration)
    : undefined
}
function computeResourceEntryTracingInfo(entry) {
  return entry.traceId ? { _gc: { traceId: entry.traceId } } : undefined
}
/**
 * The status is 0 for cross-origin resources without CORS headers, so the status is meaningless, and we shouldn't report it
 * https://developer.mozilla.org/en-US/docs/Web/API/PerformanceResourceTiming/responseStatus#cross-origin_response_status_codes
 */
function discardZeroStatus(statusCode) {
  return statusCode === 0 ? undefined : statusCode
}

// Preserve the enumerable snapshot exposed to beforeSend. Some WebViews omit
// newer WebIDL attributes from toJSON(), although the entry exposes them.
function snapshotFetchTiming(entry) {
  try {
    if (typeof entry.toJSON === 'function') {
      const snapshot = entry.toJSON()
      if (snapshot && typeof snapshot === 'object') {
        for (const key in entry) {
          if (snapshot[key] === undefined) {
            const value = entry[key]
            if (typeof value !== 'function') snapshot[key] = value
          }
        }
        return snapshot
      }
    }
  } catch {
    // The original entry still has the browser metrics.
  }
  return entry
}
