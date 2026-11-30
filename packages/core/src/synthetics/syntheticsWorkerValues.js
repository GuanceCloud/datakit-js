import { getCookie } from '../browser/cookie'
import { findCommaSeparatedValue } from '../helper/tools'

export var SYNTHETICS_TEST_ID_COOKIE_NAME = 'guance-synthetics-public-id'
export var SYNTHETICS_RESULT_ID_COOKIE_NAME = 'guance-synthetics-result-id'
export var SYNTHETICS_INJECTS_RUM_COOKIE_NAME = 'guance-synthetics-injects-rum'

export function willSyntheticsInjectRum() {
  return Boolean(
    window._GUANCE_SYNTHETICS_INJECTS_RUM ||
      getCookie(SYNTHETICS_INJECTS_RUM_COOKIE_NAME)
  )
}

export function getSyntheticsTestId() {
  var value =
    typeof window._GUANCE_SYNTHETICS_PUBLIC_ID === 'string'
      ? window._GUANCE_SYNTHETICS_PUBLIC_ID
      : getSyntheticsCookie(SYNTHETICS_TEST_ID_COOKIE_NAME)
  return typeof value === 'string' ? value : undefined
}

export function getSyntheticsResultId() {
  var value =
    typeof window._GUANCE_SYNTHETICS_RESULT_ID === 'string'
      ? window._GUANCE_SYNTHETICS_RESULT_ID
      : getSyntheticsCookie(SYNTHETICS_RESULT_ID_COOKIE_NAME)
  return typeof value === 'string' ? value : undefined
}

function getSyntheticsCookie(name) {
  // Test runners use the public cookie names. Retain SDK-suffixed cookies
  // for integrations that previously used the shared setCookie helper.
  var value = findCommaSeparatedValue(document.cookie, name)
  return value === undefined ? getCookie(name) : value
}
