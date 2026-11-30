import {
  includes,
  extend2Lev,
  ErrorSource,
  timeStampNow,
  LifeCycleEventType,
  isArray,
  globalConsole,
  ConsoleApiName,
  callMonitored,
  originalConsoleMethods
} from '@cloudcare/browser-core'
import { HandlerType } from '../../logger'

export var STATUS_PRIORITIES = {
  ok: 0,
  debug: 1,
  info: 2,
  notice: 4,
  warn: 5,
  error: 6,
  critical: 7,
  alert: 8,
  emerg: 9
}

var loggerToConsoleApiName = {
  ok: ConsoleApiName.log,
  debug: ConsoleApiName.debug,
  info: ConsoleApiName.info,
  notice: ConsoleApiName.info,
  warn: ConsoleApiName.warn,
  error: ConsoleApiName.error,
  critical: ConsoleApiName.error,
  alert: ConsoleApiName.error,
  emerg: ConsoleApiName.error
}

export function startLoggerCollection(lifeCycle) {
  function handleLog(
    logsMessage,
    logger,
    handlingStack,
    savedCommonContext,
    savedDate
  ) {
    var messageContext = extend2Lev(logger.getContext(), logsMessage.context)
    if (isAuthorized(logsMessage.status, HandlerType.console, logger)) {
      displayInConsole(logsMessage, messageContext)
    }
    if (isAuthorized(logsMessage.status, HandlerType.http, logger)) {
      var rawLogEventData = {
        rawLogsEvent: {
          date: savedDate || timeStampNow(),
          message: logsMessage.message,
          status: logsMessage.status,
          origin: ErrorSource.LOGGER
        },
        messageContext: messageContext,
        savedCommonContext: savedCommonContext
      }
      if (handlingStack) {
        rawLogEventData.domainContext = { handlingStack }
      }
      lifeCycle.notify(LifeCycleEventType.RAW_LOG_COLLECTED, rawLogEventData)
    }
  }

  return {
    handleLog: handleLog
  }
}

export function isAuthorized(status, handlerType, logger) {
  var loggerHandler = logger.getHandler()
  var sanitizedHandlerType = isArray(loggerHandler)
    ? loggerHandler
    : [loggerHandler]
  return (
    STATUS_PRIORITIES[status] >= STATUS_PRIORITIES[logger.getLevel()] &&
    includes(sanitizedHandlerType, handlerType)
  )
}
function displayInConsole(data, messageContext) {
  var method = originalConsoleMethods[loggerToConsoleApiName[data.status]] || originalConsoleMethods.log
  callMonitored(method, globalConsole, [data.message, messageContext])
}
