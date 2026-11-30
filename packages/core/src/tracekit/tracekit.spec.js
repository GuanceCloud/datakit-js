import { startUnhandledErrorCollection } from './tracekit'
import { toStackTraceString } from '../helper/errorTools'

describe('tracekit', () => {
  let collection

  afterEach(() => {
    if (collection) {
      collection.stop()
      collection = undefined
    }
    window.onerror = null
    window.onunhandledrejection = null
  })

  describe('onerror source location', () => {
    let callback

    beforeEach(() => {
      // These tests call onerror directly; do not forward synthetic errors to Karma.
      window.onerror = null
      callback = jasmine.createSpy('callback')
      collection = startUnhandledErrorCollection(callback)
    })

    ;[
      'SyntaxError: Unexpected end of input',
      undefined,
      'unrecognized stack format'
    ].forEach((stack) => {
      it(`should preserve the browser location when stack is ${stack}`, () => {
        const error = new SyntaxError('Unexpected end of input')
        error.stack = stack

        window.onerror(error.message, 'https://example.com/app.js', 3, 1, error)

        const [stackTrace, originalError] = callback.calls.mostRecent().args
        expect(originalError).toBe(error)
        expect(toStackTraceString(stackTrace)).toBe(
          'SyntaxError: Unexpected end of input\n  at <anonymous> @ https://example.com/app.js:3:1'
        )
      })
    })

    it('should retain existing frames instead of replacing them with onerror coordinates', () => {
      const error = new Error('boom')
      error.stack =
        'Error: boom\n    at fail (https://example.com/app.js:10:20)\n    at https://example.com/main.js:30:40'

      window.onerror(error.message, 'https://example.com/other.js', 1, 2, error)

      expect(toStackTraceString(callback.calls.mostRecent().args[0])).toBe(
        'Error: boom\n  at fail @ https://example.com/app.js:10:20\n  at <anonymous> @ https://example.com/main.js:30:40'
      )
    })

    ;[undefined, 0].forEach((column) => {
      it(`should preserve the line when column is ${column}`, () => {
        const error = new SyntaxError('Unexpected end of input')
        error.stack = String(error)

        window.onerror(
          error.message,
          'https://example.com/app.js',
          3,
          column,
          error
        )

        expect(toStackTraceString(callback.calls.mostRecent().args[0])).toBe(
          'SyntaxError: Unexpected end of input\n  at <anonymous> @ https://example.com/app.js:3'
        )
      })
    })

    ;[
      { url: '', line: 3 },
      { url: undefined, line: 3 },
      { url: 'https://example.com/app.js', line: 0 },
      { url: 'https://example.com/app.js', line: undefined }
    ].forEach(({ url, line }) => {
      it(`should not invent a location for url=${url}, line=${line}`, () => {
        const error = new SyntaxError('Unexpected end of input')
        error.stack = String(error)

        window.onerror(error.message, url, line, 0, error)

        expect(callback.calls.mostRecent().args[0].stack).toEqual([])
      })
    })

    it('should still collect browser coordinates without an Error object', () => {
      window.onerror(
        'Uncaught SyntaxError: Unexpected end of input',
        'https://example.com/app.js',
        3,
        1
      )

      expect(callback).toHaveBeenCalledWith(
        {
          name: 'SyntaxError',
          message: 'Unexpected end of input',
          stack: [{ url: 'https://example.com/app.js', line: 3, column: 1 }]
        },
        'Uncaught SyntaxError: Unexpected end of input'
      )
    })

    it('should leave stackless promise rejections without a fabricated location', () => {
      const error = new SyntaxError('Unexpected end of input')
      error.stack = String(error)

      window.onunhandledrejection({ reason: error })

      expect(callback).toHaveBeenCalledWith(
        { name: 'SyntaxError', message: 'Unexpected end of input', stack: [] },
        error
      )
    })
  })

  it('should collect unhandled promise rejections', () => {
    const callback = jasmine.createSpy('callback')
    const collection = startUnhandledErrorCollection(callback)
    const error = new Error('promise failed')

    window.onunhandledrejection({ reason: error })

    expect(callback).toHaveBeenCalledWith(
      jasmine.objectContaining({
        message: 'promise failed',
        name: 'Error'
      }),
      error
    )

    collection.stop()
  })

  it('should restore instrumented handlers when stopped', () => {
    const collection = startUnhandledErrorCollection(jasmine.createSpy('cb'))

    expect(typeof window.onerror).toBe('function')
    expect(typeof window.onunhandledrejection).toBe('function')

    collection.stop()

    expect(typeof window.onerror).toBe('function')
    expect(typeof window.onunhandledrejection).toBe('function')
  })
})
