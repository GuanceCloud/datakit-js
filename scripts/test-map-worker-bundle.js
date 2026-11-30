const vm = require('vm')
const fs = require('fs')
const path = require('path')
const assert = require('assert')
const zlib = require('zlib')

const source = fs.readFileSync(path.join(__dirname, '../packages/worker/bundle/worker.js'), 'utf8')
const modes = {
  native: '',
  legacy: 'Map = function () { this.put = function () {}; this.get = function () {} }',
  missing: 'Map = undefined',
  throwing: 'Map = function () { throw Error("host Map failure") }',
  partial: 'var OriginalMap = Map; Map = function () { var map = new OriginalMap(); map.has = undefined; return map }'
}
for (const [mode, setup] of Object.entries(modes)) {
  const messages = []
  let listener
  const scope = {
    postMessage: (message) => messages.push(message),
    addEventListener: (name, callback) => { listener = callback }
  }
  scope.self = scope
  const context = vm.createContext(scope)
  vm.runInContext(setup, context)
  vm.runInContext(source, context)
  listener({ data: { action: 'init' } })
  listener({ data: { action: 'write', id: '1', streamId: 'stream', data: 'map compatibility' } })
  assert.strictEqual(messages[0].type, 'initialized', mode)
  assert.strictEqual(messages[1].type, 'wrote', mode)
  function inflate(message) {
    return zlib.inflateSync(Buffer.from(message.result), { finishFlush: zlib.constants.Z_SYNC_FLUSH }).toString()
  }
  assert.strictEqual(inflate(messages[1]), 'map compatibility', mode)
  listener({ data: { action: 'reset', streamId: 'stream' } })
  listener({ data: { action: 'write', id: '2', streamId: 'stream', data: 'reset works' } })
  assert.strictEqual(inflate(messages[2]), 'reset works', mode)
  console.log(`${mode}: production worker init/write/reset passed`)
}
