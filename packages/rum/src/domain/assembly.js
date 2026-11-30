import {
  extend2Lev,
  withSnakeCaseKeys,
  timeStampNow,
  isEmptyObject,
  LifeCycleEventType,
  RumEventType,
  createBoundedBuffer,
  getDeviceInfoWithHighEntropyValues,
  currentDrift,
  createEventRateLimiter,
  limitModification,
  getSyntheticsTestId,
  getSyntheticsResultId,
  display,
  assign,
  round,
  WeakSet
} from '@cloudcare/browser-core'
var SessionType = {
  SYNTHETICS: 'synthetics',
  USER: 'user'
}

var VIEW_MODIFIABLE_FIELD_PATHS = {
  'view.url': 'string',
  'view.referrer': 'string'
}

var USER_CUSTOMIZABLE_FIELD_PATHS = {
  context: 'object'
}
const ROOT_MODIFIABLE_FIELD_PATHS = {
  service: 'string',
  version: 'string'
}
var modifiableFieldPathsByEvent = {}
export function startRumAssembly(
  configuration,
  lifeCycle,
  sessionManager,
  userSessionManager,
  viewContexts,
  urlContexts,
  actionContexts,
  displayContext,
  getCommonContext,
  reportError,
  getDeviceInfoImp = getDeviceInfoWithHighEntropyValues
) {
  modifiableFieldPathsByEvent[RumEventType.VIEW] = assign(
    {},
    USER_CUSTOMIZABLE_FIELD_PATHS,
    VIEW_MODIFIABLE_FIELD_PATHS
  )
  modifiableFieldPathsByEvent[RumEventType.ERROR] = assign(
    {
      'error.message': 'string',
      'error.stack': 'string',
      'error.resource.url': 'string'
    },
    USER_CUSTOMIZABLE_FIELD_PATHS,
    VIEW_MODIFIABLE_FIELD_PATHS,
    ROOT_MODIFIABLE_FIELD_PATHS
  )
  modifiableFieldPathsByEvent[RumEventType.RESOURCE] = assign(
    {
      'resource.url': 'string'
    },
    USER_CUSTOMIZABLE_FIELD_PATHS,
    VIEW_MODIFIABLE_FIELD_PATHS,
    ROOT_MODIFIABLE_FIELD_PATHS
  )
  modifiableFieldPathsByEvent[RumEventType.ACTION] = assign(
    {
      'action.target.name': 'string'
    },
    USER_CUSTOMIZABLE_FIELD_PATHS,
    VIEW_MODIFIABLE_FIELD_PATHS,
    ROOT_MODIFIABLE_FIELD_PATHS
  )
  modifiableFieldPathsByEvent[RumEventType.LONG_TASK] = assign(
    {},
    USER_CUSTOMIZABLE_FIELD_PATHS,
    VIEW_MODIFIABLE_FIELD_PATHS
  )
  var eventRateLimiters = {}
  eventRateLimiters[RumEventType.ERROR] = createEventRateLimiter(
    RumEventType.ERROR,
    configuration.eventRateLimiterThreshold,
    reportError
  )
  eventRateLimiters[RumEventType.ACTION] = createEventRateLimiter(
    RumEventType.ACTION,
    configuration.eventRateLimiterThreshold,
    reportError
  )
  var pendingRawEvents = createBoundedBuffer()
  // Context objects belong to the existing View history. Weak references do
  // not retain ended Views or require a second history of every collected ID.
  var collectedViews = new WeakSet()
  var resolvedDeviceInfo
  getDeviceInfoImp(function (deviceInfo) {
    resolvedDeviceInfo = deviceInfo
    pendingRawEvents.drain()
  })
  lifeCycle.subscribe(
    LifeCycleEventType.RAW_RUM_EVENT_COLLECTED,
    function assemble(data) {
      if (!resolvedDeviceInfo) {
        pendingRawEvents.add(function () {
          assemble(data)
        })
        return
      }
      var startTime = data.startTime
      var rawRumEvent = data.rawRumEvent
      var savedCommonContext = data.savedCommonContext
      var customerContext = data.customerContext
      var domainContext = data.domainContext
      var viewContext = viewContexts.findView(startTime)
      var urlContext = urlContexts.findUrl(startTime)
      var session = sessionManager.findTrackedSession(startTime)
      if (session && session.isErrorSession && !session.sessionHasError) return
      if (session && viewContext && urlContext) {
        var actionId = actionContexts.findActionId(startTime)
        var actionIds = actionContexts.findAllActionId(startTime)
        var commonContext = savedCommonContext || getCommonContext()
        var synthetics = getSyntheticsContext()
        var rumContext = {
          _gc: {
            sdkName: configuration.sdkName,
            sdkVersion: configuration.sdkVersion,
            drift: currentDrift(),
            configuration: {
              session_sample_rate: round(configuration.sessionSampleRate, 3),
              session_replay_sample_rate: round(
                configuration.sessionReplaySampleRate,
                3
              ),
              session_on_error_sample_rate: round(
                configuration.sessionOnErrorSampleRate,
                3
              ),
              session_replay_on_error_sample_rate: round(
                configuration.sessionReplayOnErrorSampleRate,
                3
              )
            }
          },
          terminal: {
            type: 'web'
          },
          application: {
            id: configuration.applicationId
          },
          device: resolvedDeviceInfo,
          env: configuration.env || '',
          service: viewContext.service || configuration.service || 'browser',
          version: viewContext.version || configuration.version || '',
          source: 'browser',
          date: timeStampNow(),
          user: {
            id: userSessionManager.getId(),
            is_signin: 'F',
            is_login: false
          },
          session: {
            // must be computed on each event because synthetics instrumentation can be done after sdk execution
            // cf https://github.com/puppeteer/puppeteer/issues/3667
            type: getSessionType(synthetics),
            id: session.id,
            is_forced_session: session.isSessionForced
          },
          view: {
            id: viewContext.id,
            name: viewContext.name || urlContext.path,
            url: urlContext.url,
            referrer: urlContext.referrer,
            host: urlContext.host,
            path: urlContext.path,
            pathGroup: urlContext.pathGroup,
            pathname: urlContext.pathname,
            urlQuery: urlContext.urlQuery
          },
          action:
            needToAssembleWithAction(rawRumEvent) && actionId
              ? { id: actionId, ids: actionIds }
              : undefined,
          display: displayContext.get()
        }
        if (synthetics) {
          rumContext.synthetics = synthetics
        }
        var rumEvent = extend2Lev(rumContext, viewContext, rawRumEvent)
        var serverRumEvent = withSnakeCaseKeys(rumEvent)
        var context = extend2Lev(
          {},
          commonContext.context,
          viewContext.context,
          customerContext,
          rawRumEvent.context
        )
        if (configuration.visitorId && configuration.visitorId.enabled) {
          var visitorId =
            (rawRumEvent.type === RumEventType.RESOURCE &&
              rawRumEvent.context &&
              rawRumEvent.context.visitor_id) ||
            commonContext.visitorId ||
            (savedCommonContext && getCommonContext().visitorId)
          if (visitorId) {
            context.visitor_id = visitorId
          }
        }
        if (!isEmptyObject(context)) {
          serverRumEvent.context = context
        }
        if (!('has_replay' in serverRumEvent.session)) {
          serverRumEvent.session.has_replay = commonContext.hasReplay
        }

        if (session.errorSessionReplayAllowed) {
          serverRumEvent.session.has_replay =
            serverRumEvent.session.has_replay && session.sessionHasError
        }
        if (serverRumEvent.type === 'view') {
          serverRumEvent.session.sampled_for_error_replay =
            session.errorSessionReplayAllowed
          serverRumEvent.session.sampled_for_error_session =
            session.isErrorSession
          serverRumEvent.session.error_timestamp_for_session =
            session.sessionErrorTimestamp
        }
        if (!isEmptyObject(commonContext.user)) {
          // eslint-disable-next-line @typescript-eslint/no-unnecessary-type-assertion
          serverRumEvent.user = extend2Lev(
            {
              // id: session.getAnonymousID(),
              is_signin: 'T',
              is_login: true
            },
            commonContext.user
          )
        }

        if (
          shouldSend(
            serverRumEvent,
            configuration.beforeSend,
            domainContext,
            eventRateLimiters
          )
        ) {
          if (isEmptyObject(serverRumEvent.context)) {
            delete serverRumEvent.context
          }
          lifeCycle.notify(
            LifeCycleEventType.RUM_EVENT_COLLECTED,
            serverRumEvent
          )
          if (serverRumEvent.type === RumEventType.VIEW) {
            if (!collectedViews.has(viewContext)) {
              collectedViews.add(viewContext)
              lifeCycle.notify(
                LifeCycleEventType.RUM_VIEW_FIRST_COLLECTED,
                serverRumEvent
              )
            } else if (data.isForcedSessionUpdate) {
              // A sampled View may already have been sent before the user was
              // identified. Deliver this activation update without flushing
              // unrelated events or waiting for the regular batch deadline.
              lifeCycle.notify(
                LifeCycleEventType.RUM_VIEW_FORCED_COLLECTED,
                serverRumEvent
              )
            }
          }
        }
      }
    }
  )
}

function shouldSend(event, beforeSend, domainContext, eventRateLimiters) {
  if (beforeSend) {
    var result = limitModification(
      event,
      modifiableFieldPathsByEvent[event.type],
      function (event) {
        return beforeSend(event, domainContext)
      }
    )
    if (result === false && event.type !== RumEventType.VIEW) {
      return false
    }
    if (result === false) {
      display.warn("Can't dismiss view events using beforeSend!")
    }
  }
  var rateLimitReached = false
  if (eventRateLimiters[event.type]) {
    rateLimitReached = eventRateLimiters[event.type].isLimitReached()
  }
  return !rateLimitReached
}
function needToAssembleWithAction(event) {
  return (
    [RumEventType.ERROR, RumEventType.RESOURCE, RumEventType.LONG_TASK].indexOf(
      event.type
    ) !== -1
  )
}

function getSyntheticsContext() {
  // Read on every event: browser tests can inject or replace IDs after init.
  var testId = getSyntheticsTestId()
  var resultId = getSyntheticsResultId()
  if (!testId && !resultId) {
    return undefined
  }
  var context = {}
  if (testId) {
    context.test_id = testId
  }
  if (resultId) {
    context.result_id = resultId
  }
  return context
}

function getSessionType(synthetics) {
  return !synthetics && window._DATAFLUX_SYNTHETICS_BROWSER === undefined
    ? SessionType.USER
    : SessionType.SYNTHETICS
}
