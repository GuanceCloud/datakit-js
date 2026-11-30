import { SDKMap, CustomerDataType, resetMonitor } from '@cloudcare/browser-core'
import { makeDisabledLogsPublicApi } from './disabledLogsPublicApi'

describe('Logs construction isolation', () => {
  let previousApi
  let previousVersion
  beforeEach(() => {
    previousApi = window.DATAFLUX_LOGS
    previousVersion = globalThis.__BUILD_ENV__SDK_VERSION__
    globalThis.__BUILD_ENV__SDK_VERSION__ = 'test-version'
  })
  afterEach(() => {
    window.DATAFLUX_LOGS = previousApi
    globalThis.__BUILD_ENV__SDK_VERSION__ = previousVersion
    resetMonitor()
  })

  it('provides silent named loggers when public API construction throws', () => {
    const { makeLogsEntry } = require('./logsEntryFactory')
    const original = SDKMap.prototype.has
    spyOn(SDKMap.prototype, 'has').and.callFake(function (key) {
      if (key === CustomerDataType.GlobalContext) throw new Error('collection failure')
      return original.call(this, key)
    })
    const api = makeLogsEntry(() => {})
    expect(window.DATAFLUX_LOGS).toBe(api)
    expect(() => api.init({})).not.toThrow()
    expect(() => api.logger.error('still safe')).not.toThrow()
    const logger = api.createLogger('__proto__')
    expect(api.getLogger('__proto__')).toBe(logger)
    expect(logger.getHandler()).toBe('silent')
    expect(logger.getContext()).toEqual({})
  })

  it('keeps the fallback method surface aligned with the actual public API', () => {
    const { makeLogsPublicApi } = require('./logsPublicApi')
    expect(Object.keys(makeDisabledLogsPublicApi()).sort()).toEqual(Object.keys(makeLogsPublicApi(() => {})).sort())
  })

  it('constructs and retrieves a named logger with the real API', () => {
    const { makeLogsPublicApi } = require('./logsPublicApi')
    const api = makeLogsPublicApi(() => {})
    const logger = api.createLogger('compat', { context: { test: true } })
    expect(logger).toBeDefined()
    expect(api.getLogger('compat')).toBe(logger)
    expect(logger.getContext().test).toBe(true)
  })
})
