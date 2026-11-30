describe('RUM production bundle startup', () => {
  it('starts once and sends one error when the first View starts another View in beforeSend', async () => {
    const frame = document.createElement('iframe')
    document.body.appendChild(frame)
    try {
      const win = frame.contentWindow
      const errors = []
      win.fetch = (_url, { body }) => {
        errors.push(...JSON.parse(body).filter(row => row.measurement === 'error'))
        return Promise.resolve(new win.Response(null, { status: 204 }))
      }
      const script = win.document.createElement('script')
      await new Promise((resolve, reject) => {
        script.onload = resolve
        script.onerror = reject
        script.src = window.__karma__.config.args[0] + '/__demo/map-bundles/dataflux-rum.js'
        win.document.head.appendChild(script)
      })

      const rum = win.DATAFLUX_RUM
      const onRumStart = jasmine.createSpy('onRumStart')
      let requestedView = false
      rum.init({
        applicationId: 'startup-test', datakitOrigin: location.origin,
        sessionSampleRate: 100, sessionPersistence: 'local-storage', sendContentTypeByJson: true,
        plugins: [{ name: 'test', onRumStart }],
        beforeSend(event) {
          if (!requestedView && event.type === 'view') {
            requestedView = true
            rum.startView('Checkout')
          }
        }
      })
      const error = new win.Error('Checkout failed')
      win.dispatchEvent(new win.ErrorEvent('error', { error, message: error.message }))
      win.dispatchEvent(new win.PageTransitionEvent('pagehide'))

      expect(requestedView).toBeTrue()
      expect(onRumStart).toHaveBeenCalledTimes(1)
      expect(errors.length).toBe(1)
      expect(errors[0].fields.error_message).toBe(error.message)
      expect(errors[0].tags.view_name).toBe('Checkout')
    } finally {
      frame.remove()
    }
  })
})
