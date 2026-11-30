(function () {
  var originalFetch = window.fetch
  var lastBusinessPromise
  var intakeStatuses = []
  var xhrUrls = new WeakMap()
  var originalOpen = XMLHttpRequest.prototype.open
  var originalSend = XMLHttpRequest.prototype.send
  XMLHttpRequest.prototype.open = function (method, url) {
    xhrUrls.set(this, String(url))
    return originalOpen.apply(this, arguments)
  }
  XMLHttpRequest.prototype.send = function () {
    var xhr = this
    var url = xhrUrls.get(xhr) || ''
    if (url.indexOf('/v1/write/') !== -1) {
      xhr.addEventListener('loadend', function () {
        intakeStatuses.push({ path: new URL(url, location.href).pathname, status: xhr.status })
      })
    }
    return originalSend.apply(this, arguments)
  }
  // A host fetch wrapper lets us verify the SDK returns the exact original promise.
  window.fetch = function () {
    lastBusinessPromise = originalFetch.apply(this, arguments)
    var url = String(arguments[0])
    if (url.indexOf('/v1/write/') !== -1) {
      lastBusinessPromise.then(function (response) {
        intakeStatuses.push({ path: new URL(url, location.href).pathname, status: response.status })
      }, function () { intakeStatuses.push({ status: 0 }) })
    }
    return lastBusinessPromise
  }
  var errors = []
  window.addEventListener('error', function (event) { errors.push(String(event.message)) })
  window.addEventListener('unhandledrejection', function (event) { errors.push(String(event.reason)) })
  window.addEventListener('message', async function start(event) {
    if (event.source !== parent || event.origin !== location.origin || event.data.type !== 'map-compat-start') return
    window.removeEventListener('message', start)
    var args = event.data
    var testCase = args.testCase
    var hasReplay = testCase.sdk === 'rum' || testCase.sdk === 'rum-dom'
    var OriginalMap = window.Map
    function LegacyMap() {
      this.keyArray = []; this.valArray = []
      this.put = function (key, value) { this.keyArray.push(key); this.valArray.push(value) }
      this.get = function (key) { return this.valArray[this.keyArray.indexOf(key)] }
    }
    if (testCase.mode === 'legacy') window.Map = LegacyMap
    if (testCase.mode === 'missing') window.Map = undefined
    if (testCase.mode === 'throwing') window.Map = function () { throw new Error('host Map unavailable') }
    if (testCase.mode === 'partial') window.Map = function () { var map = new OriginalMap(); map.has = undefined; return map }
    var hostMap = window.Map
    var result = { errors: errors, events: {}, intakeStatuses: intakeStatuses, runId: args.runId }
    function check(condition, name) { if (!condition) throw new Error(name) }
    try {
      await new Promise(function (resolve, reject) {
        var script = document.createElement('script')
        script.src = '/__demo/map-bundles/dataflux-' + testCase.sdk + '.js'
        script.onload = resolve
        script.onerror = function () { reject(new Error('bundle load failed')) }
        document.head.appendChild(script)
      })
      var api = testCase.sdk === 'logs' ? window.DATAFLUX_LOGS : window.DATAFLUX_RUM
      check(api && typeof api.init === 'function', 'API not published')
      var config = Object.assign({
        applicationId: 'map-compat-smoke', datakitUrl: location.origin,
        service: 'browser-sdk-map-compat', env: 'compat-acceptance',
        sessionSampleRate: 100, sessionReplaySampleRate: 100,
        compressIntakeRequests: false, defaultPrivacyLevel: testCase.privacy,
        enableExperimentalFeatures: ['track_websockets']
      }, args.config, {
        beforeSend: function (event) {
          result.events[event.type || 'log'] = (result.events[event.type || 'log'] || 0) + 1
          return true
        }
      })
      if (testCase.sdk === 'rum-dom') {
        config.replayCanvasEnabled = true
        config.plugins = [{
          name: 'canvas-capability-probe',
          onInit: function (context) { result.pluginCanvasEnabled = context.initConfiguration.replayCanvasEnabled }
        }]
      }
      if (config.site) delete config.datakitUrl
      api.setGlobalContext({ map_compat_run_id: args.runId, map_compat_case: testCase.sdk + '-' + testCase.mode + '-' + testCase.privacy })
      api.setUser({ id: 'map-compat-test' })
      api.init(config)
      check(api.getGlobalContext().map_compat_run_id === args.runId, 'context unavailable')
      if (hasReplay) api.startSessionReplayRecording()
      if (testCase.sdk === 'rum-dom') {
        check(result.pluginCanvasEnabled === false, 'DOM bundle enabled Canvas for a plugin')
        check(config.replayCanvasEnabled === true, 'SDK changed caller configuration')
      }
      if (testCase.sdk === 'logs') {
        api.logger.info('map-compat-business-log')
        api.createLogger('compat').warn('named logger')
        // Reach the documented batch threshold without waiting for the 30s
        // timer or treating sendBeacon's queue acceptance as HTTP delivery.
        for (var logIndex = 0; logIndex < 50; logIndex++) api.logger.debug('map-compat-batch-' + logIndex)
      } else {
        api.addAction('map-compat-business-action', { map_compat_run_id: args.runId })
        var trackerId = api.createResourceTrackerId()
        check(!!trackerId, 'tracker unavailable')
        api.setResourceContext(trackerId, { probe: true })
        check(!!api.getResource(trackerId), 'tracker lookup failed')
        api.finishResource(trackerId)
      }
      var clicked = 0
      document.getElementById('business').onclick = function () { clicked++ }
      document.getElementById('business').click()
      check(clicked === 1, 'business click failed')
      var promise = window.fetch('/map-compat-frame.html')
      result.promiseIdentity = promise === lastBusinessPromise
      check(result.promiseIdentity, 'fetch promise replaced')
      check((await promise).status === 200, 'business fetch failed')
      var controller = new AbortController()
      controller.abort()
      var rejected = window.fetch('/map-compat-frame.html', { signal: controller.signal })
      var originalRejected = lastBusinessPromise
      var failures = await Promise.all([rejected.catch(function (e) { return e }), originalRejected.catch(function (e) { return e })])
      check(rejected === originalRejected && failures[0] === failures[1] && failures[0].name === 'AbortError', 'business rejection changed')
      await new Promise(function (resolve, reject) {
        var xhr = new XMLHttpRequest()
        xhr.open('GET', '/map-compat-frame.html')
        xhr.onload = function () { xhr.status === 200 ? resolve() : reject(new Error('XHR failed')) }
        xhr.onerror = reject
        check(xhr.send() === undefined, 'XHR send return changed')
      })
      var shadow = document.getElementById('shadow').attachShadow({ mode: 'open' })
      shadow.innerHTML = '<input value="shadow value"><span>before</span>'
      shadow.querySelector('span').textContent = 'after'
      var canvas = document.getElementById('canvas')
      canvas.getContext('2d').fillRect(0, 0, 20, 20)
      if (hasReplay) {
        var readyUntil = Date.now() + 8000
        while (!api.isRecording() && Date.now() < readyUntil) {
          await new Promise(function (resolve) { setTimeout(resolve, 100) })
        }
        api.takeSubsequentFullSnapshot()
        result.recording = api.isRecording()
        check(result.recording, 'Replay failed to start')
      }
      await new Promise(function (resolve) { setTimeout(resolve, 3500) })
      check(intakeStatuses.some(function (request) { return request.status >= 200 && request.status < 300 }), 'no intake HTTP 2xx')
      check(window.Map === hostMap, 'SDK changed host Map')
      check(!errors.length, 'uncaught SDK error')
      check(Object.keys(result.events).length > 0, 'no SDK events collected')
      result.hostMapUnchanged = true
      result.ok = true
    } catch (error) {
      result.ok = false
      result.error = String(error)
    }
    document.getElementById('result').textContent = JSON.stringify(result)
    parent.postMessage({ type: 'map-compat-result', result: result }, location.origin)
  })
  parent.postMessage({ type: 'map-compat-ready' }, location.origin)
})()
