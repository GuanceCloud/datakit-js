import { base64Encode, getUrlParts, getType, UUID } from '@cloudcare/browser-core'

export function SkyWalkingTracer(configuration, requestUrl, traceSampled) {
  this._spanId = UUID()
  this._traceId = UUID()
  this._applicationId = configuration.applicationId
  this._env = configuration.env
  this._version = configuration.version
  this._urlParse = getUrlParts(requestUrl)
  this._traceSampled = traceSampled
  if (
    configuration.generateTraceId &&
    getType(configuration.generateTraceId) === 'function'
  ) {
    const customTraceId = configuration.generateTraceId()
    if (getType(customTraceId) === 'string') {
      this.customTraceId = customTraceId
    }
  }
}
SkyWalkingTracer.prototype = {
  isTracingSupported: function () {
    if (this._env && this._version && this._urlParse) return true
    return false
  },
  getSpanId: function () {
    return this._spanId
  },
  getTraceId: function () {
    if (this.customTraceId) {
      return this.customTraceId
    }
    return this._traceId
  },
  getSkyWalkingSw8: function () {
    try {
      return [
        this._traceSampled ? '1' : '0',
        base64Encode(this.getTraceId()),
        base64Encode(this.getSpanId()),
        '0',
        base64Encode(this._applicationId + '_rum_' + this._env),
        base64Encode(this._version),
        base64Encode(window.location.pathname),
        base64Encode(this._urlParse.Host)
      ].join('-')
    } catch (err) {
      return ''
    }
  },
  makeTracingHeaders: function () {
    return {
      sw8: this.getSkyWalkingSw8()
    }
  }
}
