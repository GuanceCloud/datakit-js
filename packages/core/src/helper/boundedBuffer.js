import { removeItem } from './tools'
var BUFFER_LIMIT = 500
export function createBoundedBuffer() {
  var buffer = []

  var add = function (callback) {
    var length = buffer.push(callback)
    if (length > BUFFER_LIMIT) {
      buffer.splice(0, 1)
    }
  }

  var remove = function (callback) {
    removeItem(buffer, callback)
  }

  const drain = function (arg) {
    var pending = buffer
    buffer = []
    pending.forEach(function (callback) {
      callback(arg)
    })
  }

  return {
    add: add,
    remove: remove,
    drain: drain
  }
}
