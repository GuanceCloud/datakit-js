import { defineGlobal, getGlobalObject, monitorError, callMonitored } from '@cloudcare/browser-core'
import { makeLogsPublicApi } from './logsPublicApi'
import { makeDisabledLogsPublicApi } from './disabledLogsPublicApi'

export function makeLogsEntry(startLogs) {
  var api
  try {
    api = makeLogsPublicApi(startLogs)
  } catch (error) {
    api = makeDisabledLogsPublicApi()
    monitorError(error)
  }
  callMonitored(function () { defineGlobal(getGlobalObject(), 'DATAFLUX_LOGS', api) })
  return api
}
