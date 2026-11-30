import {
  createBoundedBuffer,
  display,
  canUseEventBridge,
  catchUserErrors,
  monitorError,
  willSyntheticsInjectRum,
  noop,
  timeStampNow,
  clocksNow,
  assign,
  addTelemetryConfiguration,
  initFetchObservable,
  deepClone,
  fetchAndApplyRemoteConfiguration,
  getEventBridge,
  getType
} from '@cloudcare/browser-core'
import { prepareReplayCanvasConfiguration, validateAndBuildRumConfiguration } from '../domain/configuration'
import { getPluginsTelemetry, validatePlugins } from '../domain/plugins'
import { callInitCallback, reportInitError, reportAlreadyInitialized } from './initCallbacks'

export function createPreStartStrategy(
  rumPublicApiOptions,
  getCommonContext,
  doStartRum
) {
  var ignoreInitIfSyntheticsWillInjectRum =
    rumPublicApiOptions.ignoreInitIfSyntheticsWillInjectRum
  var startCompressionWorker = rumPublicApiOptions.startCompressionWorker
  var overrideInitConfiguration = rumPublicApiOptions.overrideInitConfiguration
  var bufferApiCalls = createBoundedBuffer()
  var remoteConfigurationCallbacks = createBoundedBuffer()
  var firstStartViewCall

  var compressionWorker

  var cachedInitConfiguration
  var cachedConfiguration
  var cachedRemoteConfiguration
  var hasStarted
  var pendingAttempt
  var workerFailed = false
  var resourceTrackerManager = rumPublicApiOptions.resourceTrackerManager
  function tryStartRum() {
    if (hasStarted || workerFailed || !cachedInitConfiguration || !cachedConfiguration) {
      return
    }

    var initialViewOptions

    if (cachedConfiguration.trackViewsManually) {
      if (!firstStartViewCall) {
        return
      }
      // An initial view is always created when starting RUM.
      // When tracking views automatically, any startView call before RUM start creates an extra
      // view.
      // When tracking views manually, we use the ViewOptions from the first startView call as the
      // initial view options, and we remove the actual startView call so we don't create an extra
      // view.
      bufferApiCalls.remove(firstStartViewCall.callback)
      initialViewOptions = firstStartViewCall.options
    }

    hasStarted = true
    var startRumResult = doStartRum(
      cachedConfiguration,
      compressionWorker,
      initialViewOptions
    )

    bufferApiCalls.drain(startRumResult)
  }

  function fail(attempt, code, message) {
    if (pendingAttempt !== attempt) return
    attempt.$rConfigurationReadyCallbacks = undefined
    pendingAttempt = undefined
    if (code === 'worker_initialization_failed') workerFailed = true
    reportInitError(attempt, code, message)
  }

  function run(attempt, callback) {
    if (pendingAttempt !== attempt) return
    try {
      callback()
    } catch (error) {
      fail(attempt, 'initialization_failed', 'An error occurred while initializing RUM.')
      monitorError(error)
    }
  }

  function doInit(attempt, initConfiguration, remoteConfiguration, remoteError) {
    var eventBridgeAvailable = canUseEventBridge()
    if (eventBridgeAvailable) {
      initConfiguration = overrideInitConfigurationForBridge(initConfiguration)
    }
    if (overrideInitConfiguration) {
      initConfiguration = overrideInitConfiguration(initConfiguration)
    }

    // Update the exposed initConfiguration to reflect the bridge and remote configuration overrides
    cachedInitConfiguration = initConfiguration
    cachedRemoteConfiguration = remoteConfiguration
    remoteConfigurationCallbacks.drain(cachedRemoteConfiguration)
    var telemetryConfiguration = deepClone(initConfiguration)
    if (initConfiguration.plugins) {
      telemetryConfiguration.plugins = getPluginsTelemetry(
        initConfiguration.plugins
      )
    }
    addTelemetryConfiguration(telemetryConfiguration)
    var configuration = validateAndBuildRumConfiguration(initConfiguration)
    if (!configuration) {
      fail(attempt, 'invalid_configuration', 'Invalid RUM configuration.')
      return
    }

    if (rumPublicApiOptions.onConfigurationReady) {
      rumPublicApiOptions.onConfigurationReady(configuration)
    }

    if (!eventBridgeAvailable && !configuration.sessionStoreStrategyType) {
      display.warn(
        'No storage available for session. We will not send any data.'
      )
      fail(attempt, 'storage_unavailable', 'No storage available for the RUM session.')
      return
    }

    var prepared = false
    var workerReady = true
    function notifyIfReady() {
      if (!prepared || !workerReady || pendingAttempt !== attempt) return
      pendingAttempt = undefined
      const result = { remoteConfiguration: 'disabled' }
      if (remoteError) {
        result.remoteConfiguration = 'fallback'
        result.remoteConfigurationError = remoteError
      } else if (remoteConfiguration !== undefined) {
        result.remoteConfiguration = 'applied'
      }
      callInitCallback(attempt, 'onInitSuccess', result)
    }

    if (
      configuration.compressIntakeRequests &&
      !configuration.sendContentTypeByJson &&
      !eventBridgeAvailable &&
      startCompressionWorker
    ) {
      workerReady = false
      function onWorkerError(reason) {
        fail(attempt, 'worker_initialization_failed', reason || 'Unable to create the RUM compression Worker.')
      }
      compressionWorker = startCompressionWorker(configuration, 'RUM', onWorkerError, undefined, function () {
        workerReady = true
        notifyIfReady()
      })
      if (!compressionWorker || workerFailed) {
        onWorkerError()
        return
      }
    }

    // Let plugins queue the initial manual View before collection starts.
    const callbacks = attempt.$rConfigurationReadyCallbacks
    attempt.$rConfigurationReadyCallbacks = undefined
    callbacks.forEach(function (callback) {
      catchUserErrors(callback, 'Plugin configuration callback threw an error:')()
    })
    cachedConfiguration = configuration
    // Instrument fetch before returning so libraries can cache the wrapped function.
    initFetchObservable().subscribe(noop)
    tryStartRum()
    // The handshake gates the notification. Collection starts as soon as the Worker exists.
    prepared = true
    notifyIfReady()
  }

  return {
    init: function (initConfiguration, publicApi) {
      if (workerFailed) return
      if (!initConfiguration) {
        display.error('Missing configuration')
        return
      }
      if (pendingAttempt || cachedConfiguration) {
        reportAlreadyInitialized(initConfiguration)
        return
      }

      // If we are in a Synthetics test configured to automatically inject a RUM instance, we want
      // to completely discard the customer application RUM instance by ignoring their init() call.
      // But, we should not ignore the init() call from the Synthetics-injected RUM instance, so the
      // internal `ignoreInitIfSyntheticsWillInjectRum` option is here to bypass this condition.
      if (ignoreInitIfSyntheticsWillInjectRum && willSyntheticsInjectRum()) {
        cachedInitConfiguration = initConfiguration
        reportInitError(initConfiguration, 'initialization_ignored', 'RUM initialization was delegated to Synthetics.')
        return
      }
      // Expose the accepted configuration regardless of initialization success.
      initConfiguration = prepareReplayCanvasConfiguration(initConfiguration)
      cachedInitConfiguration = initConfiguration
      const attempt = pendingAttempt = {
        onInitSuccess: initConfiguration.onInitSuccess,
        onInitError: initConfiguration.onInitError,
        $rConfigurationReadyCallbacks: []
      }
      run(attempt, function () {
        if (!validatePlugins(initConfiguration.plugins)) {
          fail(attempt, 'invalid_plugins', 'Invalid RUM plugins configuration.')
          return
        }
        if (rumPublicApiOptions.onInit) {
          rumPublicApiOptions.onInit(initConfiguration, publicApi, function (callback) {
            if (attempt.$rConfigurationReadyCallbacks) attempt.$rConfigurationReadyCallbacks.push(callback)
          })
        }
        const pluginsRequireManualViewTracking =
          !!initConfiguration.plugins && initConfiguration.trackViewsManually === true
        if (initConfiguration.remoteConfiguration) {
          fetchAndApplyRemoteConfiguration(initConfiguration, function (resolved, remote, error) {
            run(attempt, function () {
              if (pluginsRequireManualViewTracking) resolved.trackViewsManually = true
              doInit(attempt, resolved, remote, error)
            })
          })
        } else {
          doInit(attempt, initConfiguration)
        }
      })
    },

    getInitConfiguration: function () {
      return cachedInitConfiguration
    },
    getRemoteConfiguration: function (callback) {
      if (getType(callback) === 'function') {
        callback = catchUserErrors(callback, 'getRemoteConfiguration callback threw an error:')
        if (cachedRemoteConfiguration) {
          callback(cachedRemoteConfiguration)
        } else {
          remoteConfigurationCallbacks.add(callback)
        }
      }
    },
    getInternalContext: noop,

    stopSession: noop,
    startSession: function (options) {
      bufferApiCalls.add((startRumResult) => startRumResult.startSession(options))
    },
    setForcedSession: function () {
      bufferApiCalls.add((startRumResult) => startRumResult.setForcedSession())
    },
    addTiming: function (name, time) {
      if (time === undefined) {
        time = timeStampNow()
      }
      bufferApiCalls.add(function (startRumResult) {
        startRumResult.addTiming(name, time)
      })
    },

    startView: function (options, startClocks) {
      if (startClocks === undefined) {
        startClocks = clocksNow()
      }
      const callback = function (startRumResult) {
        startRumResult.startView(options, startClocks)
      }
      bufferApiCalls.add(callback)

      if (!firstStartViewCall) {
        firstStartViewCall = { options: options, callback: callback }
        tryStartRum()
      }
    },
    setViewName(name) {
      bufferApiCalls.add((startRumResult) => startRumResult.setViewName(name))
    },

    setViewContext(context) {
      bufferApiCalls.add((startRumResult) =>
        startRumResult.setViewContext(context)
      )
    },

    setViewContextProperty(key, value) {
      bufferApiCalls.add((startRumResult) =>
        startRumResult.setViewContextProperty(key, value)
      )
    },

    getViewContext: () => {},

    addTypeAction: function (action, type, commonContext) {
      if (commonContext === undefined) {
        commonContext = getCommonContext()
      }
      bufferApiCalls.add(function (startRumResult) {
        startRumResult.addTypeAction(action, type, commonContext)
      })
    },
    addAction: function (action, commonContext) {
      if (commonContext === undefined) {
        commonContext = getCommonContext()
      }
      bufferApiCalls.add(function (startRumResult) {
        startRumResult.addAction(action, commonContext)
      })
    },
    addResource: function (resource, commonContext) {
      if (commonContext === undefined) {
        commonContext = getCommonContext()
      }
      bufferApiCalls.add(function (startRumResult) {
        startRumResult.addResource(resource, commonContext)
      })
    },
    addError: function (providedError, commonContext) {
      if (commonContext === undefined) {
        commonContext = getCommonContext()
      }
      bufferApiCalls.add(function (startRumResult) {
        startRumResult.addError(providedError, commonContext)
      })
    },
    createResourceTrackerId: function () {
      return resourceTrackerManager.createTrackerId()
    },
    setResourceContext: function (trackerId, context) {
      resourceTrackerManager.setResourceContext(trackerId, context)
    },
    appendResourceContext: function (trackerId, context) {
      resourceTrackerManager.appendResourceContext(trackerId, context)
    },
    finishResource: function (trackerId) {
      resourceTrackerManager.finishResource(trackerId)
    },
    getResource: function (trackerId) {
      return resourceTrackerManager.getResource(trackerId)
    }
  }
}

function overrideInitConfigurationForBridge(initConfiguration) {
  return assign({}, initConfiguration, {
    applicationId: '00000000-aaaa-0000-aaaa-000000000000',
    clientToken: 'empty',
    sessionSampleRate: 100,
    defaultPrivacyLevel:
      initConfiguration.defaultPrivacyLevel ??
      getEventBridge()?.getPrivacyLevel()
  })
}
