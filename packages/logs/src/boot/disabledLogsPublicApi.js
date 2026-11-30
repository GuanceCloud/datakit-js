// Used only if construction fails, before collectors have been installed.
export function makeDisabledLogsPublicApi() {
  function noop() {}
  function emptyContext() { return {} }
  function makeLogger() {
    var logger = {}
    ;['log', 'ok', 'debug', 'info', 'notice', 'warn', 'error', 'critical', 'alert',
      'emerg', 'setContext', 'setContextProperty', 'removeContextProperty',
      'clearContext', 'setHandler', 'setLevel', 'addContext', 'removeContext'
    ].forEach(function (name) { logger[name] = noop })
    logger.getContext = emptyContext
    logger.getHandler = function () { return 'silent' }
    logger.getLevel = function () { return 'debug' }
    return logger
  }
  var loggers = Object.create(null)
  var api = { logger: makeLogger() }
  ;['init', 'setGlobalContext', 'setGlobalContextProperty',
    'removeGlobalContextProperty', 'clearGlobalContext', 'getInitConfiguration',
    'getInternalContext', 'setUser', 'setUserProperty', 'removeUserProperty',
    'clearUser'
  ].forEach(function (name) { api[name] = noop })
  api.getGlobalContext = api.getUser = emptyContext
  api.createLogger = function (name) { return (loggers[name] = makeLogger()) }
  api.getLogger = function (name) { return loggers[name] }
  api.onReady = function (callback) { callback() }
  return api
}
