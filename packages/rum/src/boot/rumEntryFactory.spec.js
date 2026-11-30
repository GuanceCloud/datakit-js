import { resetMonitor, startMonitorErrorCollection } from '@cloudcare/browser-core'
import { makeDisabledRumPublicApi } from './disabledRumPublicApi'

describe('RUM construction isolation', () => {
  let makeRumEntry
  let previousApi
  let previousVersion
  beforeEach(() => {
    previousApi = window.DATAFLUX_RUM
    previousVersion = globalThis.__BUILD_ENV__SDK_VERSION__
    globalThis.__BUILD_ENV__SDK_VERSION__ = 'test-version'
    ;({ makeRumEntry } = require('./rumEntryFactory'))
  })
  afterEach(() => {
    window.DATAFLUX_RUM = previousApi
    globalThis.__BUILD_ENV__SDK_VERSION__ = previousVersion
    resetMonitor()
  })

  it('publishes callable fallback methods and drains pre-load onReady after construction fails', async () => {
    const error = new Error('recorder constructor failed')
    const collected = jasmine.createSpy('collected')
    startMonitorErrorCollection(collected)
    let continued = false
    window.DATAFLUX_RUM = { q: [() => { window.DATAFLUX_RUM.init({}); continued = true }] }
    const api = makeRumEntry(() => { throw error }, { makeRecorderPublicApi() {} })
    expect(window.DATAFLUX_RUM).toBe(api)
    expect(continued).toBe(true)
    expect(collected).toHaveBeenCalledWith(error)
    expect(api.isRecording()).toBe(false)
    expect(api.getUser()).toEqual({})
    expect(api.createResourceTrackerId()).toBe('')
    expect(await api.snapshotCanvas()).toEqual({ ok: false, reason: 'not_recording' })
    expect(() => api.startSessionReplayRecording()).not.toThrow()
  })

  it('keeps fallback full/slim method surfaces aligned with the actual public API', () => {
    const { makeRumPublicApi } = require('./rumPublicApi')
    const { makeSessionReplayPublicApi } = require('./sessionReplayPublicApi')
    const { makeRecorderApiStub } = require('./recorderApiStub')
    ;[false, true].forEach((replay) => {
      const actual = makeRumPublicApi(() => {}, makeRecorderApiStub(), {
        makeRecorderPublicApi: replay ? makeSessionReplayPublicApi : undefined
      })
      expect(Object.keys(makeDisabledRumPublicApi(replay)).sort()).toEqual(Object.keys(actual).sort())
    })
  })

  it('preserves application callback exceptions for direct onReady calls', () => {
    const api = makeDisabledRumPublicApi(false)
    expect(() => api.onReady(() => { throw new Error('business error') })).toThrowError('business error')
  })

  it('reports a disabled SDK to the init error callback', () => {
    const onInitError = jasmine.createSpy('onInitError')
    const onInitSuccess = jasmine.createSpy('onInitSuccess')
    makeDisabledRumPublicApi(false).init({ onInitError, onInitSuccess })
    expect(onInitError).toHaveBeenCalledOnceWith(jasmine.objectContaining({ code: 'sdk_disabled' }))
    expect(onInitSuccess).not.toHaveBeenCalled()
  })
})
