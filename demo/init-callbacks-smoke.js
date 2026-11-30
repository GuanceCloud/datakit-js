(function () {
  var params = new URLSearchParams(location.search)
  var started = false
  window.runInitCallbacksSmoke = async function (intakeConfiguration) {
    if (started) throw new Error('Reload before starting another case')
    started = true
    var mode = params.get('case') || 'remote-applied'
    var bundle = params.get('bundle') === 'rum-slim' ? 'rum-slim' : 'rum'
    var result = window.initCallbacksSmokeResult = {
      runId: params.get('run') || 'init-' + Date.now(), mode: mode, bundle: bundle,
      startedAt: Date.now(), callbacks: [], events: [], completed: false
    }
    function render() {
      document.getElementById('result').textContent = JSON.stringify(result, null, 2)
    }
    await new Promise(function (resolve, reject) {
      var script = document.createElement('script')
      script.src = '/__demo/map-bundles/dataflux-' + bundle + '.js'
      script.onload = resolve
      script.onerror = reject
      document.head.appendChild(script)
    })
    var sdk = window.DATAFLUX_RUM
    var cachedFetch
    sdk.setGlobalContextProperty('init_callback_run_id', result.runId)
    var configuration = Object.assign({
      applicationId: 'init-callback-' + mode, datakitOrigin: location.origin,
      service: 'browser-sdk-init-callbacks-demo', env: 'init-callbacks-acceptance',
      remoteConfiguration: mode !== 'local' && mode !== 'cached-fetch', sessionSampleRate: 100,
      sessionReplaySampleRate: 0, trackViewsManually: params.get('manual') === '1',
      defaultPrivacyLevel: params.get('privacy') || 'mask',
      compressIntakeRequests: params.get('compress') === '1',
      sendContentTypeByJson: params.get('json') !== '0'
    }, intakeConfiguration || {}, {
      beforeSend: function (event) {
        result.events.push({
          type: event.type, sessionId: event.session.id, viewId: event.view.id, env: event.env,
          cachedFetchProbe: !!(event.resource && event.resource.url && event.resource.url.indexOf('cachedFetchProbe=' + result.runId) !== -1)
        })
        render()
      },
      onInitSuccess: function (outcome) {
        result.callbacks.push({ type: 'success', outcome: outcome, timestamp: Date.now() })
        var resolvedConfiguration = sdk.getInitConfiguration()
        result.configurationAtSuccess = resolvedConfiguration ? {
          applicationId: resolvedConfiguration.applicationId,
          service: resolvedConfiguration.service,
          trackViewsManually: !!resolvedConfiguration.trackViewsManually
        } : null
        if (configuration.trackViewsManually) sdk.startView({ name: 'init-callbacks-manual' })
        if (mode === 'cached-fetch') {
          cachedFetch('/init-callbacks-smoke.html?cachedFetchProbe=' + result.runId)
        }
        sdk.addAction('init-callback-ready')
        sdk.setForcedSession()
        result.completed = true
        render()
        if (mode === 'callback-throws') throw new Error('Demo success callback error')
      },
      onInitError: function (error) {
        result.callbacks.push({ type: 'error', error: error, timestamp: Date.now() })
        result.completed = true
        render()
      }
    })
    if (configuration.site) delete configuration.datakitOrigin
    if (mode === 'invalid-config') configuration.applicationId = ''
    if (mode === 'invalid-plugins') configuration.plugins = [{ name: '' }]
    if (mode === 'storage-unavailable') configuration.sessionPersistence = 'unavailable'
    if (mode === 'cached-fetch') {
      configuration.remoteConfiguration = false
      configuration.compressIntakeRequests = true
      configuration.sendContentTypeByJson = false
    }
    if (mode === 'worker-error' || mode === 'worker-timeout') {
      configuration.compressIntakeRequests = true
      configuration.sendContentTypeByJson = false
      configuration.workerUrl = location.origin + '/__demo/init-' + mode + '.js'
    }
    if (mode === 'bridge') {
      window.FTWebViewJavascriptBridge = {
        getAllowedWebViewHosts: function () { return JSON.stringify([location.hostname]) },
        getPrivacyLevel: function () { return 'mask' },
        sendEvent: function () { result.bridgeEventCount = (result.bridgeEventCount || 0) + 1 }
      }
    }
    // Exercise asynchronous compression handshakes after returning from init().
    var returned = sdk.init(configuration)
    cachedFetch = window.fetch
    result.initReturnedUndefined = returned === undefined
    result.callbacksAtReturn = result.callbacks.length
    if (mode === 'duplicate') {
      sdk.init(Object.assign({}, configuration, {
        onInitSuccess: function () { result.duplicateUnexpectedSuccess = true },
        onInitError: function (error) { result.duplicateError = error }
      }))
    }
    render()
    return result.runId
  }
})()
