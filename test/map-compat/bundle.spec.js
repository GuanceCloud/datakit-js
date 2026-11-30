describe('Map compatibility production bundle matrix', function () {
  it('keeps customer operations working in the real demo across all host Map modes', function (done) {
    var demoUrl = window.__karma__.config.args[0]
    var config = JSON.parse(window.__karma__.config.args[1] || '{}')
    var frame = document.createElement('iframe')
    frame.style.width = '900px'
    frame.style.height = '500px'
    function onMessage(event) {
      if (event.source !== frame.contentWindow || event.origin !== demoUrl || event.data.type !== 'map-compat-matrix-result') return
      window.removeEventListener('message', onMessage)
      var result = event.data.result
      console.log('MAP_COMPAT_RESULT ' + JSON.stringify(result))
      expect(result.results.length).toBe(30)
      result.results.forEach(function (testCase) {
        expect(testCase.ok).withContext(JSON.stringify(testCase)).toBe(true)
        expect(testCase.errors).toEqual([])
        expect(testCase.promiseIdentity).toBe(true)
        expect(testCase.hostMapUnchanged).toBe(true)
      })
      frame.remove()
      done()
    }
    window.addEventListener('message', onMessage)
    frame.onload = function () {
      frame.contentWindow.postMessage({ type: 'map-compat-matrix', config: config }, demoUrl)
    }
    frame.src = demoUrl + '/map-compat-smoke.html'
    document.body.appendChild(frame)
  }, 180000)
})
