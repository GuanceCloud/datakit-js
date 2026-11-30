import { detachToJsonMethod, jsonStringify } from './jsonStringify'

describe('jsonStringify', () => {
  it('should ignore custom toJSON methods on plain objects', () => {
    const value = {
      a: 1,
      toJSON() {
        return 'overridden'
      }
    }

    expect(jsonStringify(value)).toBe('{"a":1}')
  })

  it('should restore detached toJSON methods after serialization', () => {
    const value = {
      a: 1,
      toJSON() {
        return 'overridden'
      }
    }

    jsonStringify(value)

    expect(value.toJSON()).toBe('overridden')
  })

  it('restores data and accessor hooks on non-extensible objects', () => {
    for (const hook of [
      { value: () => 'overridden', writable: false },
      { get() { throw new Error('hook must not run') } }
    ]) {
      const value = { count: 17 }
      Object.defineProperty(value, 'toJSON', { ...hook, configurable: true, enumerable: true })
      Object.preventExtensions(value)
      const original = Object.getOwnPropertyDescriptor(value, 'toJSON')
      expect(jsonStringify(value)).toBe('{"count":17}')
      expect(Object.getOwnPropertyDescriptor(value, 'toJSON')).toEqual(original)
      expect(jsonStringify(value, () => { throw new Error('replacer failed') }))
        .toBe('<error: unable to serialize object>')
      expect(Object.getOwnPropertyDescriptor(value, 'toJSON')).toEqual(original)
    }
  })

  it('restores host hooks if an input cannot be inspected', () => {
    const descriptor = Object.getOwnPropertyDescriptor(Object.prototype, 'toJSON')
    const hook = () => 'host'
    const input = new Proxy({}, { getPrototypeOf() { throw new Error('unavailable') } })
    try {
      Object.defineProperty(Object.prototype, 'toJSON', { value: hook, configurable: true })
      expect(jsonStringify(input)).toBe('<error: unable to serialize object>')
      expect(Object.prototype.toJSON).toBe(hook)
    } finally {
      if (descriptor) Object.defineProperty(Object.prototype, 'toJSON', descriptor)
      else delete Object.prototype.toJSON
    }
  })

  it('should return a fallback string when serialization throws', () => {
    const value = {
      get broken() {
        throw new Error('boom')
      }
    }

    expect(jsonStringify(value)).toBe('<error: unable to serialize object>')
  })

  it('should detach and restore a toJSON method manually', () => {
    const value = {
      toJSON() {
        return 'overridden'
      }
    }

    const restore = detachToJsonMethod(value)

    expect(value.toJSON).toBeUndefined()

    restore()

    expect(value.toJSON()).toBe('overridden')
  })
})
