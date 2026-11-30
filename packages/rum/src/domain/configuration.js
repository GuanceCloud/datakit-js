import { replayCanvasSupported } from './replayCanvasSupported'
import {
  assign,
  display,
  isPercentage,
  validateAndBuildConfiguration,
  validatePostRequestRequireParamsConfiguration,
  isArray,
  TraceType,
  isNullUndefinedDefaultValue,
  DefaultPrivacyLevel,
  objectHasValue,
  isMatchOption,
  catchUserErrors,
  getOrigin,
  each,
  isNumber,
  isString,
  getType,
  ExperimentalFeature
} from '@cloudcare/browser-core'
import { buildEnv } from '../boot/buildEnv'
import { isTracingOption } from '../domain/tracing/tracer'
import { validatePlugins } from './plugins'
import { DEFAULT_VISITOR_ID_TTL_HOURS } from './visitorId'

// The WebGL addon can install capture hooks in onInit, before configuration
// validation. Give plugins the capabilities of the selected bundle up front.
export function prepareReplayCanvasConfiguration(initConfiguration) {
  if (!replayCanvasSupported && initConfiguration.replayCanvasEnabled) {
    display.warn('Use dataflux-rum.js for Canvas replay.')
    return assign({}, initConfiguration, { replayCanvasEnabled: false })
  }
  return initConfiguration
}

var REPLAY_CANVAS_QUALITY_PRESETS = {
  low: {
    quality: 0.25,
    sampling: 1,
    autoInterval: 500,
    autoCooldown: 500,
    autoUnchangedBackoff: 5000,
    autoFailureBackoff: 7000,
    autoMaxPerRun: 1
  },
  medium: {
    quality: 0.4,
    sampling: 2,
    autoInterval: 250,
    autoCooldown: 250,
    autoUnchangedBackoff: 3000,
    autoFailureBackoff: 5000,
    autoMaxPerRun: 2
  },
  high: {
    quality: 0.5,
    sampling: 4,
    autoInterval: 125,
    autoCooldown: 125,
    autoUnchangedBackoff: 2000,
    autoFailureBackoff: 4000,
    autoMaxPerRun: 4
  }
}

var POSITIVE_REPLAY_CANVAS_OPTIONS = [
  ['replayCanvasMaxCanvasSize', 'Max Canvas Size'],
  ['replayCanvasMaxEncodedBytes', 'Max Encoded Bytes'],
  ['replayCanvasMaxConcurrentEncodes', 'Max Concurrent Encodes'],
  ['replayCanvasAutoInterval', 'Auto Interval'],
  ['replayCanvasAutoCooldown', 'Auto Cooldown'],
  ['replayCanvasAutoUnchangedBackoff', 'Auto Unchanged Backoff'],
  ['replayCanvasAutoFailureBackoff', 'Auto Failure Backoff'],
  ['replayCanvasAutoMaxPerRun', 'Auto Max Per Run']
]

var HTTP_HEADER_NAME_PATTERN = /^[!#$%&'*+\-.^_`|~0-9a-z]+$/
var FORBIDDEN_VISITOR_ID_HEADERS = [
  'b3',
  'traceparent',
  'tracestate',
  'uber-trace-id',
  'sw8',
  'x-gc-trace-id',
  'x-gc-span-id',
  'x-rum-resource-id'
]
var FORBIDDEN_VISITOR_ID_HEADER_FRAGMENTS = [
  'authorization',
  'authentication',
  'api-key',
  'api_key',
  'apikey',
  'auth-token',
  'auth_token',
  'access-token',
  'access_token',
  'session-token',
  'session_token',
  'refresh-token',
  'refresh_token',
  'id-token',
  'id_token',
  'security-token',
  'security_token',
  'csrf',
  'xsrf',
  'jwt',
  'signature'
]
var FORBIDDEN_REQUEST_HEADERS = [
  'accept-charset',
  'accept-encoding',
  'access-control-request-headers',
  'access-control-request-method',
  'authorization',
  'connection',
  'content-length',
  'cookie',
  'cookie2',
  'date',
  'dnt',
  'expect',
  'host',
  'keep-alive',
  'origin',
  'permissions-policy',
  'referer',
  'te',
  'trailer',
  'transfer-encoding',
  'upgrade',
  'via'
]

function getReplayCanvasQualityPreset(value) {
  return typeof value === 'string'
    ? REPLAY_CANVAS_QUALITY_PRESETS[value]
    : undefined
}

export function validateAndBuildRumConfiguration(initConfiguration) {
  if (!initConfiguration.applicationId) {
    display.error(
      'Application ID is not configured, no RUM data will be collected.'
    )
    return
  }
  var requireParamsValidate =
    validatePostRequestRequireParamsConfiguration(initConfiguration)
  if (!requireParamsValidate) return
  if (
    initConfiguration.sessionOnErrorSampleRate !== undefined &&
    !isPercentage(initConfiguration.sessionOnErrorSampleRate)
  ) {
    display.error(
      'Error Session  Sample Rate should be a number between 0 and 100'
    )
    return
  }
  if (
    initConfiguration.sessionReplaySampleRate !== undefined &&
    !isPercentage(initConfiguration.sessionReplaySampleRate)
  ) {
    display.error(
      'Session Replay Sample Rate should be a number between 0 and 100'
    )
    return
  }
  if (
    initConfiguration.sessionReplayOnErrorSampleRate !== undefined &&
    !isPercentage(initConfiguration.sessionReplayOnErrorSampleRate)
  ) {
    display.error(
      'Error Session Replay Sample Rate should be a number between 0 and 100'
    )
    return
  }
  var allowedTracingUrls = validateAndBuildTracingOptions(initConfiguration)
  if (!allowedTracingUrls) {
    return
  }
  var visitorId = validateAndBuildVisitorIdConfiguration(
    initConfiguration.visitorId
  )
  if (!visitorId) {
    return
  }
  //   if (initConfiguration.allowedTracingOrigins !== undefined) {
  //     if (!isArray(initConfiguration.allowedTracingOrigins)) {
  //       display.error('Allowed Tracing Origins should be an array')
  //       return
  //     }
  //   }
  //   if (initConfiguration.allowedDDTracingOrigins !== undefined) {
  //     if (!isArray(initConfiguration.allowedDDTracingOrigins)) {
  //       display.error('Allowed Tracing Origins should be an array')
  //       return
  //     }
  //   }
  if (
    initConfiguration.tracingSampleRate !== undefined &&
    !isPercentage(initConfiguration.tracingSampleRate)
  ) {
    display.error('Tracing Sample Rate should be a number between 0 and 100')
    return
  }
  if (
    initConfiguration.excludedActivityUrls !== undefined &&
    !isArray(initConfiguration.excludedActivityUrls)
  ) {
    display.error('Excluded Activity Urls should be an array')
    return
  }
  if (!validatePlugins(initConfiguration.plugins)) {
    return
  }
  if (
    initConfiguration.replayCanvasMode !== undefined &&
    initConfiguration.replayCanvasMode !== 'manual' &&
    initConfiguration.replayCanvasMode !== 'auto'
  ) {
    display.error("Replay Canvas Mode should be 'manual' or 'auto'")
    return
  }
  if (
    initConfiguration.replayCanvasQuality !== undefined &&
    !(
      getReplayCanvasQualityPreset(initConfiguration.replayCanvasQuality) ||
      (typeof initConfiguration.replayCanvasQuality === 'number' &&
        initConfiguration.replayCanvasQuality >= 0 &&
        initConfiguration.replayCanvasQuality <= 1)
    )
  ) {
    display.error(
      "Replay Canvas Quality should be 'low', 'medium', 'high', or a number between 0 and 1"
    )
    return
  }
  if (
    initConfiguration.replayCanvasSampling !== undefined &&
    !(
      initConfiguration.replayCanvasSampling === 'all' ||
      (isNumber(initConfiguration.replayCanvasSampling) &&
        initConfiguration.replayCanvasSampling > 0)
    )
  ) {
    display.error(
      "Replay Canvas Sampling should be 'all' or a positive number"
    )
    return
  }
  for (
    var replayCanvasOptionIndex = 0;
    replayCanvasOptionIndex < POSITIVE_REPLAY_CANVAS_OPTIONS.length;
    replayCanvasOptionIndex += 1
  ) {
    var replayCanvasOption =
      POSITIVE_REPLAY_CANVAS_OPTIONS[replayCanvasOptionIndex]
    var replayCanvasOptionValue = initConfiguration[replayCanvasOption[0]]
    if (
      replayCanvasOptionValue !== undefined &&
      (!isNumber(replayCanvasOptionValue) || replayCanvasOptionValue <= 0)
    ) {
      display.error(
        'Replay Canvas ' +
          replayCanvasOption[1] +
          ' should be a positive number'
      )
      return
    }
  }

  var baseConfiguration = validateAndBuildConfiguration(initConfiguration)
  if (!baseConfiguration) {
    return
  }
  var trackUserInteractions = !!isNullUndefinedDefaultValue(
    initConfiguration.trackUserInteractions,
    initConfiguration.trackInteractions
  )
  var replayCanvasMode = isNullUndefinedDefaultValue(
    initConfiguration.replayCanvasMode,
    'auto'
  )
  var replayCanvasQualityPreset = getReplayCanvasQualityPreset(
    initConfiguration.replayCanvasQuality
  )
  var replayCanvasSampling = initConfiguration.replayCanvasSampling
  if (replayCanvasSampling === undefined || replayCanvasSampling === null) {
    replayCanvasSampling = replayCanvasQualityPreset
      ? replayCanvasQualityPreset.sampling
      : 2
  }
  var replayCanvasAutoInterval = isNullUndefinedDefaultValue(
    initConfiguration.replayCanvasAutoInterval,
    replayCanvasQualityPreset
      ? replayCanvasQualityPreset.autoInterval
      : REPLAY_CANVAS_QUALITY_PRESETS.medium.autoInterval
  )
  var replayCanvasAutoCooldown = isNullUndefinedDefaultValue(
    initConfiguration.replayCanvasAutoCooldown,
    replayCanvasQualityPreset
      ? replayCanvasQualityPreset.autoCooldown
      : replayCanvasAutoInterval
  )
  return assign(
    {
      applicationId: initConfiguration.applicationId,
      actionNameAttribute: initConfiguration.actionNameAttribute,
      enablePrivacyForActionName: isNullUndefinedDefaultValue(
        initConfiguration.enablePrivacyForActionName,
        false
      ),
      sessionReplaySampleRate: isNullUndefinedDefaultValue(
        initConfiguration.sessionReplaySampleRate,
        100
      ),
      sessionOnErrorSampleRate: isNullUndefinedDefaultValue(
        initConfiguration.sessionOnErrorSampleRate,
        0
      ),
      sessionReplayOnErrorSampleRate: isNullUndefinedDefaultValue(
        initConfiguration.sessionReplayOnErrorSampleRate,
        0
      ),
      tracingSampleRate: isNullUndefinedDefaultValue(
        initConfiguration.tracingSampleRate,
        100
      ),
      allowTraceHeaderWithoutSession:
        !!initConfiguration.allowTraceHeaderWithoutSession,
      allowedTracingUrls: allowedTracingUrls,
      visitorId: visitorId,
      injectTraceHeader:
        initConfiguration.injectTraceHeader &&
        catchUserErrors(
          initConfiguration.injectTraceHeader,
          'injectTraceHeader threw an error:'
        ),
      generateTraceId:
        initConfiguration.generateTraceId &&
        catchUserErrors(
          initConfiguration.generateTraceId,
          'generateTraceId threw an error:'
        ),
      excludedActivityUrls: isNullUndefinedDefaultValue(
        initConfiguration.excludedActivityUrls,
        []
      ),
      workerUrl: initConfiguration.workerUrl,
      replayCanvasWorkerUrl: initConfiguration.replayCanvasWorkerUrl,
      compressIntakeRequests: !!initConfiguration.compressIntakeRequests,
      trackUserInteractions: trackUserInteractions,
      trackWebSockets:
        isArray(initConfiguration.enableExperimentalFeatures) &&
        initConfiguration.enableExperimentalFeatures.indexOf(
          ExperimentalFeature.TRACK_WEBSOCKETS
        ) !== -1,
      enableLongAnimationFrame: !!initConfiguration.enableLongAnimationFrame,
      trackViewsManually: !!initConfiguration.trackViewsManually,
      plugins: initConfiguration.plugins || [],
      sessionReplayWebGL: replayCanvasSupported ? initConfiguration.sessionReplayWebGL : undefined,
      replayCanvasEnabled: replayCanvasSupported && !!initConfiguration.replayCanvasEnabled,
      replayCanvasMode: replayCanvasMode,
      replayCanvasSampling: replayCanvasSampling,
      replayCanvasQuality: isNullUndefinedDefaultValue(
        replayCanvasQualityPreset
          ? replayCanvasQualityPreset.quality
          : initConfiguration.replayCanvasQuality,
        0.4
      ),
      replayCanvasMimeType: isNullUndefinedDefaultValue(
        initConfiguration.replayCanvasMimeType,
        'image/webp'
      ),
      replayCanvasMaxCanvasSize: isNullUndefinedDefaultValue(
        initConfiguration.replayCanvasMaxCanvasSize,
        1280
      ),
      replayCanvasMaxEncodedBytes: isNullUndefinedDefaultValue(
        initConfiguration.replayCanvasMaxEncodedBytes,
        40000
      ),
      replayCanvasMaxConcurrentEncodes: isNullUndefinedDefaultValue(
        initConfiguration.replayCanvasMaxConcurrentEncodes,
        1
      ),
      replayCanvasAutoInterval: replayCanvasAutoInterval,
      replayCanvasAutoCooldown: replayCanvasAutoCooldown,
      replayCanvasAutoUnchangedBackoff: isNullUndefinedDefaultValue(
        initConfiguration.replayCanvasAutoUnchangedBackoff,
        replayCanvasQualityPreset
          ? replayCanvasQualityPreset.autoUnchangedBackoff
          : 3000
      ),
      replayCanvasAutoFailureBackoff: isNullUndefinedDefaultValue(
        initConfiguration.replayCanvasAutoFailureBackoff,
        replayCanvasQualityPreset
          ? replayCanvasQualityPreset.autoFailureBackoff
          : 5000
      ),
      replayCanvasAutoMaxPerRun: isNullUndefinedDefaultValue(
        initConfiguration.replayCanvasAutoMaxPerRun,
        replayCanvasQualityPreset
          ? replayCanvasQualityPreset.autoMaxPerRun
          : 2
      ),
      replayCanvasFlushImmediately: isNullUndefinedDefaultValue(
        initConfiguration.replayCanvasFlushImmediately,
        replayCanvasMode === 'manual'
      ),
      traceType: isNullUndefinedDefaultValue(
        initConfiguration.traceType,
        TraceType.DDTRACE
      ),
      traceId128Bit: !!initConfiguration.traceId128Bit,
      defaultPrivacyLevel: objectHasValue(
        DefaultPrivacyLevel,
        initConfiguration.defaultPrivacyLevel
      )
        ? initConfiguration.defaultPrivacyLevel
        : DefaultPrivacyLevel.MASK_USER_INPUT,
      shouldMaskNode:
        initConfiguration.shouldMaskNode &&
        catchUserErrors(
          initConfiguration.shouldMaskNode,
          'shouldMaskNode threw an error:'
        ),
      shouldRecordCanvas:
        initConfiguration.shouldRecordCanvas &&
        function (canvas) {
          try {
            return initConfiguration.shouldRecordCanvas(canvas)
          } catch (error) {
            display.error('shouldRecordCanvas threw an error:', error)
            return false
          }
        }
    },
    baseConfiguration,
    buildEnv
  )
}

export function validateAndBuildVisitorIdConfiguration(visitorId) {
  if (visitorId === undefined) {
    return { enabled: false }
  }
  if (getType(visitorId) !== 'object') {
    display.error('Visitor ID configuration should be an object')
    return
  }
  if (
    visitorId.enabled !== undefined &&
    typeof visitorId.enabled !== 'boolean'
  ) {
    display.error('Visitor ID enabled should be a boolean')
    return
  }
  if (visitorId.enabled !== true) {
    return { enabled: false }
  }
  if (!isValidVisitorIdHeader(visitorId.header)) {
    display.error(
      'Visitor ID header should be a lowercase, writable HTTP header name and must not overlap authentication, CSRF, signature, tracing, or SDK resource tracking headers'
    )
    return
  }
  if (
    !isArray(visitorId.match) ||
    visitorId.match.length === 0 ||
    visitorId.match.some(function (matchOption) {
      return (
        !isMatchOption(matchOption) ||
        (isString(matchOption) && matchOption.length === 0)
      )
    })
  ) {
    display.error(
      'Visitor ID match should be a non-empty array of strings, RegExp values, or functions'
    )
    return
  }
  if (
    visitorId.ttlHours !== undefined &&
    (!isNumber(visitorId.ttlHours) ||
      !isFinite(visitorId.ttlHours) ||
      visitorId.ttlHours <= 0)
  ) {
    display.error('Visitor ID TTL should be a positive number of hours')
    return
  }

  return {
    enabled: true,
    header: visitorId.header,
    match: visitorId.match.slice(),
    ttlHours: isNullUndefinedDefaultValue(
      visitorId.ttlHours,
      DEFAULT_VISITOR_ID_TTL_HOURS
    )
  }
}

function isValidVisitorIdHeader(header) {
  if (
    !isString(header) ||
    header !== header.toLowerCase() ||
    !HTTP_HEADER_NAME_PATTERN.test(header)
  ) {
    return false
  }
  if (
    header.indexOf('proxy-') === 0 ||
    header.indexOf('sec-') === 0 ||
    header.indexOf('x-datadog-') === 0 ||
    header.indexOf('x-b3-') === 0 ||
    FORBIDDEN_VISITOR_ID_HEADER_FRAGMENTS.some(function (fragment) {
      return header.indexOf(fragment) !== -1
    })
  ) {
    return false
  }
  return (
    FORBIDDEN_REQUEST_HEADERS.indexOf(header) === -1 &&
    FORBIDDEN_VISITOR_ID_HEADERS.indexOf(header) === -1
  )
}

/**
 * Handles allowedTracingUrls and processes legacy allowedTracingOrigins
 */
function validateAndBuildTracingOptions(initConfiguration) {
  // Advise about parameters precedence.
  if (
    initConfiguration.allowedTracingUrls !== undefined &&
    initConfiguration.allowedTracingOrigins !== undefined
  ) {
    display.warn(
      'Both allowedTracingUrls and allowedTracingOrigins (deprecated) have been defined. The parameter allowedTracingUrls will override allowedTracingOrigins.'
    )
  }
  // Handle allowedTracingUrls first
  if (initConfiguration.allowedTracingUrls !== undefined) {
    if (!isArray(initConfiguration.allowedTracingUrls)) {
      display.error('Allowed Tracing URLs should be an array')
      return
    }
    // if (initConfiguration.allowedTracingUrls.length !== 0 && initConfiguration.service === undefined) {
    //   display.error('Service needs to be configured when tracing is enabled')
    //   return
    // }
    // Convert from (MatchOption | TracingOption) to TracingOption, remove unknown properties
    var tracingOptions = []
    each(initConfiguration.allowedTracingUrls, function (option) {
      if (isMatchOption(option)) {
        tracingOptions.push({
          match: option,
          traceType: isNullUndefinedDefaultValue(
            initConfiguration.traceType,
            TraceType.DDTRACE
          )
        })
      } else if (isTracingOption(option)) {
        tracingOptions.push(option)
      } else {
        display.warn(
          'Allowed Tracing Urls parameters should be a string, RegExp, function, or an object. Ignoring parameter',
          option
        )
      }
    })
    return tracingOptions
  }

  // Handle conversion of allowedTracingOrigins to allowedTracingUrls
  if (initConfiguration.allowedTracingOrigins !== undefined) {
    if (!isArray(initConfiguration.allowedTracingOrigins)) {
      display.error('Allowed Tracing Origins should be an array')
      return
    }

    var tracingOptions = []
    each(initConfiguration.allowedTracingOrigins, function (legacyMatchOption) {
      var tracingOption = convertLegacyMatchOptionToTracingOption(
        legacyMatchOption,
        isNullUndefinedDefaultValue(
          initConfiguration.traceType,
          TraceType.DDTRACE
        )
      )
      if (tracingOption) {
        tracingOptions.push(tracingOption)
      }
    })

    return tracingOptions
  }
  // Handle conversion of allowedDDTracingOrigins to allowedTracingUrls
  if (initConfiguration.allowedDDTracingOrigins !== undefined) {
    if (!isArray(initConfiguration.allowedDDTracingOrigins)) {
      display.error('Allowed Tracing Origins should be an array')
      return
    }

    var tracingOptions = []
    each(
      initConfiguration.allowedDDTracingOrigins,
      function (legacyMatchOption) {
        var tracingOption = convertLegacyMatchOptionToTracingOption(
          legacyMatchOption,
          isNullUndefinedDefaultValue(
            initConfiguration.traceType,
            TraceType.DDTRACE
          )
        )
        if (tracingOption) {
          tracingOptions.push(tracingOption)
        }
      }
    )

    return tracingOptions
  }

  return []
}

/**
 * Converts parameters from the deprecated allowedTracingOrigins
 * to allowedTracingUrls. Handles the change from origin to full URLs.
 */
function convertLegacyMatchOptionToTracingOption(item, traceType) {
  var match
  if (typeof item === 'string') {
    match = item
  } else if (item instanceof RegExp) {
    match = function (url) {
      return item.test(getOrigin(url))
    }
  } else if (typeof item === 'function') {
    match = function (url) {
      return item(getOrigin(url))
    }
  }

  if (match === undefined) {
    display.warn(
      'Allowed Tracing Origins parameters should be a string, RegExp or function. Ignoring parameter',
      item
    )
    return undefined
  }

  return { match: match, traceType: traceType }
}
