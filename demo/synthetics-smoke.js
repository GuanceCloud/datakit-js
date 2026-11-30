(function () {
  var params = new URLSearchParams(location.search)
  var started = false
  var testCookie = 'guance-synthetics-public-id'
  var resultCookie = 'guance-synthetics-result-id'
  var legacyCookieSuffix = '_cs0_d0_sec0_part0'

  function cookie(name, value) {
    document.cookie = name + '=' + encodeURIComponent(value) + '; path=/; SameSite=Lax'
  }
  function clearIds() {
    delete window._GUANCE_SYNTHETICS_PUBLIC_ID
    delete window._GUANCE_SYNTHETICS_RESULT_ID
    delete window._DATAFLUX_SYNTHETICS_BROWSER
    ;[testCookie, resultCookie].forEach(function (name) {
      document.cookie = name + '=; Max-Age=0; path=/'
      document.cookie = name + legacyCookieSuffix + '=; Max-Age=0; path=/'
    })
  }
  function waitFor(check) {
    var deadline = Date.now() + 15000
    return new Promise(function (resolve, reject) {
      function poll() {
        if (check()) return resolve()
        if (Date.now() > deadline) return reject(new Error('Timed out waiting for RUM events'))
        setTimeout(poll, 50)
      }
      poll()
    })
  }

  window.runSyntheticsSmoke = async function (intakeConfiguration) {
    if (started) throw new Error('Reload before starting another case')
    started = true
    var runId = params.get('run') || 'synthetics-' + Date.now()
    var testCase = params.get('case') || 'globals'
    var bundle = params.get('bundle') === 'rum-slim' ? 'rum-slim' : 'rum'
    var result = window.syntheticsSmokeResult = {
      runId: runId, testCase: testCase, bundle: bundle, startedAt: Date.now(),
      events: [], checks: [], completed: false, passed: false
    }
    function render() {
      document.getElementById('status').textContent = result.completed
        ? result.passed ? '场景校验通过（上报与落库需另行核对）' : '场景校验失败'
        : '正在采集并校验'
      document.getElementById('result').textContent = JSON.stringify(result, null, 2)
    }
    function check(condition, message) {
      result.checks.push({ passed: !!condition, message: message })
      if (!condition) throw new Error(message)
    }
    var expected = {}
    var synthetic = false
    function globals(testId, resultId) {
      window._GUANCE_SYNTHETICS_PUBLIC_ID = testId
      window._GUANCE_SYNTHETICS_RESULT_ID = resultId
      expected = {}
      if (typeof testId === 'string' && testId) expected.test_id = testId
      if (typeof resultId === 'string' && resultId) expected.result_id = resultId
      synthetic = !!Object.keys(expected).length
    }
    try {
      clearIds()
      switch (testCase) {
        case 'globals': globals('task-' + runId, 'result-' + runId); break
        case 'cookies':
        case 'legacy-cookies':
        case 'mixed':
          var suffix = testCase === 'legacy-cookies' ? legacyCookieSuffix : ''
          cookie(testCookie + suffix, 'cookie-task-' + runId)
          cookie(resultCookie + suffix, 'cookie-result-' + runId)
          expected = { test_id: 'cookie-task-' + runId, result_id: 'cookie-result-' + runId }
          if (testCase === 'mixed') {
            window._GUANCE_SYNTHETICS_PUBLIC_ID = 'global-task-' + runId
            window._GUANCE_SYNTHETICS_RESULT_ID = 123
            expected.test_id = 'global-task-' + runId
          }
          synthetic = true
          break
        case 'empty':
          cookie(testCookie, 'stale-task')
          cookie(resultCookie, 'stale-result')
          globals('', '')
          break
        case 'invalid': globals(123, {}); break
        case 'task': globals('task-' + runId, undefined); break
        case 'result': globals(undefined, 'result-' + runId); break
        case 'legacy': window._DATAFLUX_SYNTHETICS_BROWSER = true; synthetic = true; break
        case 'late':
        case 'normal': break
        default: throw new Error('Unknown case: ' + testCase)
      }
      await new Promise(function (resolve, reject) {
        var script = document.createElement('script')
        script.src = '/__demo/map-bundles/dataflux-' + bundle + '.js'
        script.onload = resolve
        script.onerror = reject
        document.head.appendChild(script)
      })
      var sdk = window.DATAFLUX_RUM
      sdk.setGlobalContextProperty('synthetics_demo_run_id', runId)
      var configuration = Object.assign({
        applicationId: 'synthetics-smoke', datakitOrigin: location.origin,
        service: 'browser-sdk-synthetics-demo', env: 'synthetics-acceptance',
        sessionSampleRate: 100, sessionReplaySampleRate: 0,
        compressIntakeRequests: params.get('compress') === '1',
        sendContentTypeByJson: params.get('json') !== '0',
        defaultPrivacyLevel: params.get('privacy') || 'mask'
      }, intakeConfiguration || {}, {
        // Only retain correlation metadata, never intake credentials or page content.
        beforeSend: function (event) {
          result.events.push({
            type: event.type,
            sessionType: event.session.type,
            sessionId: event.session.id,
            viewId: event.view.id,
            synthetics: event.synthetics,
            actionName: event.action && event.action.target && event.action.target.name
          })
          render()
        }
      })
      if (configuration.site) delete configuration.datakitOrigin
      sdk.init(configuration)
      await waitFor(function () { return result.events.some(function (event) { return event.type === 'view' }) })
      async function probe(name) {
        sdk.addAction(name)
        await waitFor(function () { return result.events.some(function (event) { return event.actionName === name }) })
        var event = result.events.filter(function (event) { return event.actionName === name }).pop()
        check(JSON.stringify(event.synthetics || {}) === JSON.stringify(expected), name + ': IDs')
        check(event.sessionType === (synthetic ? 'synthetics' : 'user'), name + ': session type')
      }
      await probe('initial')
      if (testCase === 'late') {
        globals('late-task-' + runId, 'late-result-' + runId)
        await probe('injected')
        globals('late-task-' + runId, 'next-result-' + runId)
        await probe('replaced')
        clearIds(); expected = {}; synthetic = false
        await probe('removed')
      }
      sdk.addError(new Error('synthetics-smoke-' + runId))
      await fetch('/synthetics-smoke.html?resource=' + encodeURIComponent(runId))
      var end = performance.now() + 80
      while (performance.now() < end) { /* Generate one real Long Task. */ }
      await waitFor(function () {
        return ['error', 'resource', 'long_task'].every(function (type) {
          return result.events.some(function (event) { return event.type === type })
        })
      })
      // Preserve existing sampling; this explicit call only requests immediate View delivery.
      sdk.setForcedSession()
      result.completed = true
      result.passed = true
      result.finishedAt = Date.now()
    } catch (error) {
      result.completed = true
      result.error = String(error)
    }
    render()
    return result
  }
  document.getElementById('run').onclick = function () { window.runSyntheticsSmoke() }
})()
