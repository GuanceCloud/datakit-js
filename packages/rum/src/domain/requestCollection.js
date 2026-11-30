import {
  RequestType,
  initFetchObservable,
  initXhrObservable,
  isRequest,
  LifeCycleEventType,
  relativeNow
} from '@cloudcare/browser-core'
import { isAllowedRequestUrl } from './rumEventsCollection/resource/resourceUtils'
import { getResourceTrackerIdFromHeaders } from './rumEventsCollection/resource/resourceTrackerManager'
import { startTracer } from './tracing/tracer'

var nextRequestIndex = 1

export function startRequestCollection(
  lifeCycle,
  configuration,
  sessionManager
) {
  var tracer = startTracer(configuration, sessionManager)
  var xhr = trackXhr(lifeCycle, configuration, tracer)
  var fetch = trackFetch(lifeCycle, configuration, tracer)
  return {
    stop: function () {
      xhr.stop()
      fetch.stop()
    }
  }
}

export function trackXhr(lifeCycle, configuration, tracer) {
  var subscription = initXhrObservable().subscribe(function (rawContext) {
    var context = rawContext
    if (!isAllowedRequestUrl(configuration, context.url)) {
      return
    }

    switch (context.state) {
      case 'start':
        tracer.traceXhr(context, context.xhr)
        context.requestIndex = getNextRequestIndex()

        lifeCycle.notify(LifeCycleEventType.REQUEST_STARTED, {
          requestIndex: context.requestIndex,
          url: context.url
        })
        break
      case 'complete':
        tracer.clearTracingIfNeeded(context)
        lifeCycle.notify(LifeCycleEventType.REQUEST_COMPLETED, {
          duration: context.duration,
          method: context.method,
          requestIndex: context.requestIndex,
          spanId: context.spanId,
          startClocks: context.startClocks,
          status: context.status,
          traceId: context.traceId,
          traceSampled: context.traceSampled,
          visitorId: context.visitorId,
          type: RequestType.XHR,
          url: context.url,
          xhr: context.xhr,
          isAborted: context.isAborted,
          requestHeaderContexts: context.requestHeaderContexts,
          handlingStack: context.handlingStack
        })
        break
    }
  })

  return {
    stop: function () {
      return subscription.unsubscribe()
    }
  }
}

export function trackFetch(lifeCycle, configuration, tracer) {
  var subscription = initFetchObservable().subscribe(function (rawContext) {
    var context = rawContext
    if (!isAllowedRequestUrl(configuration, context.url)) {
      return
    }

    switch (context.state) {
      case 'start':
        tracer.traceFetch(context)
        context.requestHeaderContexts = context.init?.headers ||
          (isRequest(context.input) ? context.input.headers : undefined)
        // Fetch snapshots its headers at dispatch. Applications can reuse or
        // mutate their Headers while the network timing is still pending.
        context.resourceTrackerId = getResourceTrackerIdFromHeaders(context.requestHeaderContexts)
        context.requestIndex = getNextRequestIndex()

        lifeCycle.notify(LifeCycleEventType.REQUEST_STARTED, {
          requestIndex: context.requestIndex,
          type: RequestType.FETCH,
          startClocks: context.startClocks,
          url: context.url
        })
        break
      case 'resolve':
        tracer.clearTracingIfNeeded(context)
        lifeCycle.notify(LifeCycleEventType.REQUEST_COMPLETED, {
          duration: relativeNow() - context.startClocks.relative,
          method: context.method,
          requestIndex: context.requestIndex,
          responseType: context.responseType,
          spanId: context.spanId,
          startClocks: context.startClocks,
          status: context.status,
          traceId: context.traceId,
          traceSampled: context.traceSampled,
          visitorId: context.visitorId,
          requestHeaderContexts: context.requestHeaderContexts,
          resourceTrackerId: context.resourceTrackerId,
          type: RequestType.FETCH,
          url: context.url,
          response: context.response,
          init: context.init,
          input: context.input,
          isAborted: context.isAborted,
          error: context.error,
          handlingStack: context.handlingStack
        })
        break
    }
  })
  return {
    stop: function () {
      return subscription.unsubscribe()
    }
  }
}

function getNextRequestIndex() {
  var result = nextRequestIndex
  nextRequestIndex += 1
  return result
}
