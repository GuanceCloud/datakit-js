window.runMapCompatibility = async function (config, cases) {
  var results = []
  var runId = 'map-' + Date.now()
  cases = cases || ['native', 'legacy', 'missing', 'throwing', 'partial'].flatMap(function (mode) {
    return [
      { mode: mode, sdk: 'rum', privacy: 'allow' },
      { mode: mode, sdk: 'rum', privacy: 'mask' },
      { mode: mode, sdk: 'rum', privacy: 'mask-user-input' },
      { mode: mode, sdk: 'rum-dom', privacy: 'mask' },
      { mode: mode, sdk: 'rum-slim', privacy: 'mask' },
      { mode: mode, sdk: 'logs', privacy: 'mask' }
    ]
  })
  for (var testCase of cases) {
    var result = await new Promise(function (resolve) {
      var frame = document.createElement('iframe')
      var timer = setTimeout(function () { finish({ ok: false, error: 'frame timeout' }) }, 20000)
      function finish(result) {
        clearTimeout(timer)
        window.removeEventListener('message', onMessage)
        frame.remove()
        resolve(Object.assign({}, testCase, result))
      }
      function onMessage(event) {
        if (event.source !== frame.contentWindow || event.origin !== location.origin) return
        if (event.data.type === 'map-compat-ready') {
          frame.contentWindow.postMessage({ type: 'map-compat-start', config: config || {}, testCase: testCase, runId: runId }, location.origin)
        } else if (event.data.type === 'map-compat-result') finish(event.data.result)
      }
      window.addEventListener('message', onMessage)
      frame.src = 'map-compat-frame.html'
      document.getElementById('frames').appendChild(frame)
    })
    results.push(result)
    document.getElementById('results').textContent = JSON.stringify({ runId: runId, results: results }, null, 2)
  }
  return (window.mapCompatibilityResult = { runId: runId, results: results, ok: results.every(function (r) { return r.ok }) })
}
document.getElementById('run').onclick = function () { window.runMapCompatibility() }
// Local Karma harness: run this same demo in Firefox/Chrome, using real bundles
// and the dev server. Never accept commands from a remote parent page.
window.addEventListener('message', function (event) {
  if (event.source !== parent || !/^http:\/\/(localhost|127\.0\.0\.1):\d+$/.test(event.origin) || event.data.type !== 'map-compat-matrix') return
  window.runMapCompatibility(event.data.config, event.data.cases).then(function (result) {
    event.source.postMessage({ type: 'map-compat-matrix-result', result: result }, event.origin)
  })
})
