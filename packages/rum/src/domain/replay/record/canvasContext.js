import { PRIVACY_ATTR_NAME } from '../../../constants'
import { getNodePrivacyLevel, shouldMaskNode } from './privacy'

// Most drawing commands have no privacy-marked ancestor. Native matching
// skips unrelated ancestors on that hot path, including for an allowed canvas.
var privacySelector =
  `[${PRIVACY_ATTR_NAME}],.gc-privacy-hidden,.gc-privacy-mask,.gc-privacy-mask-user-input,.gc-privacy-allow,input,base,script,link,meta`

export function isCanvasPrivate(canvas, configuration) {
  try {
    var level = getNodePrivacyLevel(canvas, configuration.defaultPrivacyLevel, undefined, privacySelector)
    return shouldMaskNode(configuration, canvas, level)
  } catch (_) {
    return true
  }
}

var contextTypeByCanvas = new WeakMap()
var replayInternalCanvases = new WeakSet()

export var ReplayCanvasContextType = {
  Canvas2D: '2d',
  WebGL: 'webgl',
  WebGL2: 'webgl2'
}

export function normalizeReplayCanvasContextType(contextType) {
  if (typeof contextType !== 'string') {
    return
  }

  var normalizedContextType = contextType.toLowerCase()
  if (normalizedContextType === 'experimental-webgl') {
    return ReplayCanvasContextType.WebGL
  }
  if (
    normalizedContextType === ReplayCanvasContextType.Canvas2D ||
    normalizedContextType === ReplayCanvasContextType.WebGL ||
    normalizedContextType === ReplayCanvasContextType.WebGL2
  ) {
    return normalizedContextType
  }
}

export function setReplayCanvasContextType(canvas, contextType) {
  var normalizedContextType = normalizeReplayCanvasContextType(contextType)
  if (!canvas || !normalizedContextType) {
    return
  }
  contextTypeByCanvas.set(canvas, normalizedContextType)
}

export function getReplayCanvasContextType(canvas) {
  return canvas ? contextTypeByCanvas.get(canvas) : undefined
}

export function markReplayInternalCanvas(canvas) {
  if (canvas) {
    replayInternalCanvases.add(canvas)
  }
  return canvas
}

export function isReplayInternalCanvas(canvas) {
  return !!canvas && replayInternalCanvases.has(canvas)
}

export function isWebGLReplayCanvas(canvas) {
  var contextType = getReplayCanvasContextType(canvas)
  return (
    contextType === ReplayCanvasContextType.WebGL ||
    contextType === ReplayCanvasContextType.WebGL2
  )
}

export function getReplayCanvasRecordingDecision(configuration, canvas) {
  try {
    if (isCanvasPrivate(canvas, configuration)) return false
    return configuration.shouldRecordCanvas
      ? configuration.shouldRecordCanvas(canvas)
      : true
  } catch (_) {
    return false
  }
}
