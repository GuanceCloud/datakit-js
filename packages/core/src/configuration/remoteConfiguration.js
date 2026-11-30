import { addEventListener } from '../browser/addEventListener'
import { display } from '../helper/display'
import { trim } from './transportConfiguration'
import { assign, objectEntries, getType } from '../helper/tools'
export const REMOTE_CONFIGURATION_TIMEOUT = 10000

export function fetchAndApplyRemoteConfiguration(initConfiguration, callback) {
  fetchRemoteConfiguration(initConfiguration, (remoteInitConfiguration, error) => {
    callback(
      applyRemoteConfiguration(initConfiguration, remoteInitConfiguration),
      getSimpleRemoteConfiguration(initConfiguration, remoteInitConfiguration),
      error
    )
  })
}

const modifiableFieldPaths = {
  sessionSampleRate: 'number',
  telemetrySampleRate: 'number',
  silentMultipleInit: 'boolean',
  service: 'string',
  env: 'string',
  version: 'string',
  tracingSampleRate: 'number',
  useCrossSiteSessionCookie: 'boolean',
  usePartitionedCrossSiteSessionCookie: 'boolean',
  useSecureSessionCookie: 'boolean',
  trackSessionAcrossSubdomains: 'boolean',
  storeContextsToLocal: 'boolean',
  storeContextsKey: 'string',
  sendContentTypeByJson: 'boolean',
  allowFallbackToLocalStorage: 'boolean',
  sessionOnErrorSampleRate: 'number',
  sessionReplaySampleRate: 'number',
  sessionReplayOnErrorSampleRate: 'number',
  trackUserInteractions: 'boolean',
  trackInteractions: 'boolean',
  actionNameAttribute: 'string',
  enablePrivacyForActionName: 'boolean',
  trackViewsManually: 'boolean',
  workerUrl: 'string',
  replayCanvasWorkerUrl: 'string',
  compressIntakeRequests: 'boolean',
  traceType: 'string'
}
function modificationByFieldsPath(remoteConfiguration, modifiableFieldPaths) {
  const result = {}
  objectEntries(modifiableFieldPaths).forEach(function (fieldEntry) {
    const fieldPath = fieldEntry[0]
    const fieldType = fieldEntry[1]
    // const sourceValue = sourceConfiguration[fieldPath]
    const remoteValue = remoteConfiguration[fieldPath]
    if (getType(remoteValue) === fieldType) {
      result[fieldPath] = remoteValue
    }
  })
  return result
}
export function getSimpleRemoteConfiguration(
  initConfiguration,
  remoteInitConfiguration
) {
  const simpleRemoteInitConfiguration = {}
  for (const key in remoteInitConfiguration) {
    if (remoteInitConfiguration[key] !== undefined) {
      //  ex
      //        {
      //     "R.d1b454d0_22eb_11ef_9b66_95ca11aa2c6c.sessionSampleRate": 80
      // }
      //  transform to
      // {
      //     "sessionSampleRate": 80
      // }
      const simpleKey = key.replace(
        'R.' + initConfiguration.applicationId + '.',
        ''
      )
      simpleRemoteInitConfiguration[simpleKey] = remoteInitConfiguration[key]
    }
  }
  return simpleRemoteInitConfiguration
}
export function applyRemoteConfiguration(
  initConfiguration,
  remoteInitConfiguration
) {
  const simpleRemoteInitConfiguration = getSimpleRemoteConfiguration(
    initConfiguration,
    remoteInitConfiguration
  )
  return assign(
    {},
    initConfiguration,
    modificationByFieldsPath(
      simpleRemoteInitConfiguration,
      modifiableFieldPaths
    )
  )
}

export function fetchRemoteConfiguration(configuration, callback) {
  var completed = false
  var listeners = []
  function complete(content, error) {
    if (completed) {
      return
    }
    completed = true
    try {
      listeners.forEach(function (listener) { listener.stop() })
      if (error) display.error('Error fetching the remote configuration.')
    } catch (_) {
      // A host override must not prevent delivery of the settled XHR result.
    }
    callback(content, error)
  }
  function fail(code, message, status) {
    var error = { code: code, message: message }
    if (status !== undefined) {
      error.status = status
    }
    complete({}, error)
  }

  try {
    const xhr = new XMLHttpRequest()
    listeners.push(addEventListener(xhr, 'load', function () {
      if (xhr.status !== 200) {
        fail('http_error', 'Remote configuration request returned an HTTP error.', xhr.status)
        return
      }
      var content
      try {
        var response = JSON.parse(xhr.responseText)
        content = response && response.content
      } catch (_) {
        // Malformed JSON and a missing content object have the same outcome.
      }
      if (getType(content) !== 'object') {
        fail('invalid_response', 'Remote configuration response is invalid.')
        return
      }
      complete(content)
    }))
    ;[
      ['error', 'network_error', 'Remote configuration request failed.'],
      ['timeout', 'timeout', 'Remote configuration request timed out.'],
      ['abort', 'aborted', 'Remote configuration request was aborted.']
    ].forEach(function (entry) {
      listeners.push(addEventListener(xhr, entry[0], function () {
        fail(entry[1], entry[2])
      }))
    })

    xhr.open('GET', buildEndpoint(configuration))
    xhr.timeout = REMOTE_CONFIGURATION_TIMEOUT
    xhr.send()
  } catch (_) {
    fail('request_error', 'Remote configuration request could not be started.')
  }
}

export function buildEndpoint(configuration) {
  var url =
    configuration.datakitOrigin ||
    configuration.datakitUrl ||
    configuration.site
  if (url.indexOf('/') === 0) {
    url = location.origin + trim(url)
  }
  var endpoint = url
  if (url.lastIndexOf('/') === url.length - 1) {
    endpoint = trim(url) + 'v1/env_variable'
  } else {
    endpoint = trim(url) + '/v1/env_variable'
  }
  endpoint += '?app_id=' + configuration.applicationId
  if (configuration.site && configuration.clientToken) {
    endpoint =
      endpoint + '&token=' + configuration.clientToken + '&to_headless=true'
  }
  return endpoint
}
