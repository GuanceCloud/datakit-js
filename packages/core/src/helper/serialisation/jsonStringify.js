import { noop } from '../tools'

/**
 * Custom implementation of JSON.stringify that ignores some toJSON methods. We need to do that
 * because some sites badly override toJSON on certain objects. Removing all toJSON methods from
 * nested values would be too costly, so we just detach them from the root value, and native classes
 * used to build JSON values (Array and Object).
 *
 * Note: this still assumes that JSON.stringify is correct.
 */
export function jsonStringify(value, replacer, space) {
  if (typeof value !== 'object' || value === null) {
    return JSON.stringify(value)
  }

  var restoreObject = noop
  var restoreArray = noop
  var restorePrototype = noop
  var restoreValue = noop
  try {
    restoreObject = detachToJsonMethod(Object.prototype)
    restoreArray = detachToJsonMethod(Array.prototype)
    restorePrototype = detachToJsonMethod(Object.getPrototypeOf(value))
    restoreValue = detachToJsonMethod(value)
    return JSON.stringify(value, replacer, space)
  } catch {
    return '<error: unable to serialize object>'
  } finally {
    // The value or its prototype can also be one of the native prototypes.
    restoreValue()
    restorePrototype()
    restoreArray()
    restoreObject()
  }
}

export function detachToJsonMethod(value) {
  const descriptor = value && Object.getOwnPropertyDescriptor(value, 'toJSON')
  if (descriptor && descriptor.configurable) {
    // Removing the key would make restoration impossible on a non-extensible object.
    Object.defineProperty(value, 'toJSON', { value: undefined, enumerable: false })
    return function () {
      Object.defineProperty(value, 'toJSON', descriptor)
    }
  }
  return noop
}
