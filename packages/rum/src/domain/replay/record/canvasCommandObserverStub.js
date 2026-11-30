import { noop } from '@cloudcare/browser-core'

export const replayCanvasSupported = false

export function startCanvasCommandCapture() {
  return { flush: noop, reset: noop, stop: noop }
}

export function startContinuousCanvasSnapshotLoop() {
  return { reset: noop, stop: noop }
}
