import { createBoundedBuffer } from '@cloudcare/browser-core'

var activeRum
var activeConfiguration
var activeAddError
var pendingInitCallbacks = createBoundedBuffer()
var pendingStartCallbacks = createBoundedBuffer()

export function initializeReactPlugin(configuration, context) {
  activeRum = getPublicApi(context)
  activeConfiguration = configuration
  activeAddError = context.addError || activeAddError

  pendingInitCallbacks.drain()
  drainPendingErrors()
}

export function startReactPlugin(context) {
  activeRum = getPublicApi(context) || activeRum
  activeAddError = context.addError || activeAddError
  drainPendingErrors()
}

export function onRumInit(callback) {
  if (activeRum && activeConfiguration) {
    callback(activeConfiguration, activeRum)
  } else if (typeof window !== 'undefined') {
    pendingInitCallbacks.add(() => callback(activeConfiguration, activeRum))
  }
}

export function onRumStart(callback) {
  if (activeAddError) {
    callback(activeAddError)
  } else if (typeof window !== 'undefined') {
    pendingStartCallbacks.add(callback)
  }
}

export function resetReactPlugin() {
  activeRum = undefined
  activeConfiguration = undefined
  activeAddError = undefined
  pendingInitCallbacks = createBoundedBuffer()
  pendingStartCallbacks = createBoundedBuffer()
}

function drainPendingErrors() {
  if (activeAddError) {
    pendingStartCallbacks.drain(activeAddError)
  }
}

function getPublicApi(context) {
  return context && (context.publicApi || context.rum)
}
