import {
  getReplayCanvasContextType,
  isCanvasPrivate,
  isReplayInternalCanvas,
  isWebGLReplayCanvas,
  markReplayInternalCanvas,
  normalizeReplayCanvasContextType,
  ReplayCanvasContextType,
  setReplayCanvasContextType
} from './canvasContext'
import { MAX_PRIVACY_ANCESTOR_DEPTH } from './privacy'

describe('replay/record/canvasContext', () => {
  it('stops privacy traversal at the document root', () => {
    const doc = document.implementation.createHTMLDocument()
    const canvas = doc.createElement('canvas')
    doc.body.appendChild(canvas)
    const readHost = jasmine.createSpy('document.host')
    Object.defineProperty(doc, 'host', { get: readHost })

    expect(isCanvasPrivate(canvas, {})).toBeFalse()
    canvas.className = 'gc-privacy-allow'
    expect(isCanvasPrivate(canvas, { defaultPrivacyLevel: 'mask' })).toBeFalse()
    expect(readHost).not.toHaveBeenCalled()
  })

  it('should normalize supported canvas context names', () => {
    expect(normalizeReplayCanvasContextType('2D')).toBe(
      ReplayCanvasContextType.Canvas2D
    )
    expect(normalizeReplayCanvasContextType('experimental-webgl')).toBe(
      ReplayCanvasContextType.WebGL
    )
    expect(normalizeReplayCanvasContextType('webgl2')).toBe(
      ReplayCanvasContextType.WebGL2
    )
    expect(normalizeReplayCanvasContextType('bitmaprenderer')).toBeUndefined()
  })

  it('skips unrelated ancestors on each draw and immediately picks up privacy changes', () => {
    const ancestor = document.createElement('div')
    ancestor.className = 'chart-gc-privacy-mask'
    const canvas = ancestor.appendChild(document.createElement('canvas'))
    canvas.className = 'gc-privacy-allow'
    const read = spyOn(ancestor, 'getAttribute').and.callThrough()
    expect(isCanvasPrivate(canvas, { defaultPrivacyLevel: 'mask' })).toBeFalse()
    expect(read).not.toHaveBeenCalled()
    ancestor.classList.add('gc-privacy-hidden')
    expect(isCanvasPrivate(canvas, { defaultPrivacyLevel: 'mask' })).toBeTrue()
  })

  it('should remember whether a canvas uses WebGL', () => {
    var canvas = document.createElement('canvas')

    setReplayCanvasContextType(canvas, 'webgl')

    expect(getReplayCanvasContextType(canvas)).toBe('webgl')
    expect(isWebGLReplayCanvas(canvas)).toBeTrue()
  })

  it('counts unmarked ancestors toward the privacy traversal limit', () => {
    let parent = document.createElement('div')
    for (let i = 0; i < MAX_PRIVACY_ANCESTOR_DEPTH; i++) {
      parent = parent.appendChild(document.createElement('div'))
    }
    const canvas = parent.appendChild(document.createElement('canvas'))
    canvas.className = 'gc-privacy-allow'
    expect(isCanvasPrivate(canvas, { defaultPrivacyLevel: 'allow' })).toBeTrue()
  })

  it('should mark SDK-owned canvases so capture hooks can ignore them', () => {
    var canvas = document.createElement('canvas')

    expect(markReplayInternalCanvas(canvas)).toBe(canvas)
    expect(isReplayInternalCanvas(canvas)).toBeTrue()
  })

  it('resolves canvas privacy across shadow roots and applies the configured mask callback', () => {
    const host = document.createElement('div')
    const canvas = document.createElement('canvas')
    host.attachShadow({ mode: 'open' }).appendChild(canvas)
    expect(isCanvasPrivate(canvas, { defaultPrivacyLevel: 'mask' })).toBeTrue()
    expect(isCanvasPrivate(canvas, { defaultPrivacyLevel: 'mask-user-input' })).toBeFalse()
    host.className = 'gc-privacy-mask'
    expect(isCanvasPrivate(canvas, {})).toBeTrue()
    canvas.setAttribute('data-gc-privacy', 'allow')
    expect(isCanvasPrivate(canvas, {})).toBeFalse()
    expect(isCanvasPrivate(canvas, { shouldMaskNode: node => node === canvas })).toBeTrue()
    host.className = 'gc-privacy-hidden'
    expect(isCanvasPrivate(canvas, {})).toBeTrue()
    document.createElement('script').appendChild(host)
    host.className = ''
    expect(isCanvasPrivate(canvas, {})).toBeTrue()
  })

})
