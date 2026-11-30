import { catchUserErrors, displayAlreadyInitializedError, getType } from '@cloudcare/browser-core'

export function callInitCallback(configuration, name, result) {
  if (configuration && getType(configuration[name]) === 'function') {
    catchUserErrors(configuration[name], name + ' callback threw an error:')(result)
  }
}

export function reportInitError(configuration, code, message) {
  callInitCallback(configuration, 'onInitError', { code: code, message: message })
}

export function reportAlreadyInitialized(configuration) {
  displayAlreadyInitializedError('DATAFLUX_RUM', configuration)
  reportInitError(configuration, 'already_initialized', 'RUM is already initialized or initialization is in progress.')
}
