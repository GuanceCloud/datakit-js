const assert = require('assert')
const fs = require('fs')
const os = require('os')
const path = require('path')
const vm = require('vm')
const babel = require('@babel/core')
const acorn = require('acorn')
const { TraceMap, originalPositionFor } = require('@jridgewell/trace-mapping')
const { optimizeModule, optimizeDirectory } = require('./optimize-esm')

async function main() {
  const source = `/*! retained license */
export function publicApi(value, unused) {
  var observed = 0;
  var data = { get value() { observed++; return value; } };
  data.value;
  return { result: value, observed: observed, snapshotCanvas: 'public-field' };
}
export function throwProbe() { throw new Error('SOURCE_MAP_PROBE'); }
`
  const compiled = babel.transformSync(source, {
    configFile: false, babelrc: false, filename: 'fixture.js',
    sourceFileName: '../src/fixture.js', sourceMaps: true,
    presets: [['@babel/preset-env', { modules: false }]]
  })
  const result = await optimizeModule(compiled.code, compiled.map, 'fixture.js')
  const cjs = babel.transformSync(result.code, {
    configFile: false, babelrc: false,
    plugins: ['@babel/plugin-transform-modules-commonjs']
  }).code
  acorn.parse(cjs, { ecmaVersion: 5 })
  const context = { exports: {} }
  vm.runInNewContext(cjs, context)
  assert.deepStrictEqual(Object.keys(context.exports).sort(), ['publicApi', 'throwProbe'])
  assert.strictEqual(context.exports.publicApi.name, 'publicApi')
  assert.strictEqual(context.exports.publicApi.length, 2)
  assert.deepStrictEqual(JSON.parse(JSON.stringify(context.exports.publicApi(7))), {
    result: 7, observed: 1, snapshotCanvas: 'public-field'
  })
  assert(result.code.includes('retained license'))
  assert(result.code.includes('sourceMappingURL=fixture.js.map'))
  const offset = result.code.indexOf('SOURCE_MAP_PROBE')
  const lines = result.code.slice(0, offset).split('\n')
  const original = originalPositionFor(new TraceMap(result.map), {
    line: lines.length, column: lines[lines.length - 1].length
  })
  assert.strictEqual(original.source, '../src/fixture.js')
  assert.strictEqual(original.line, 8)

  const temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'sdk-esm-optimize-'))
  try {
    fs.writeFileSync(path.join(temporary, 'fixture.js'), compiled.code)
    await assert.rejects(optimizeDirectory(temporary), /ENOENT/)
    fs.writeFileSync(path.join(temporary, 'fixture.js.map'), JSON.stringify(compiled.map))
    const stats = await optimizeDirectory(temporary)
    assert.strictEqual(stats.modules, 1)
    assert(stats.afterBytes < stats.beforeBytes)
  } finally {
    fs.rmSync(temporary, { recursive: true, force: true })
  }
  console.log('Validated ESM exports, function contracts, getter effects, ES5 syntax and composed source maps.')
}

main().catch((error) => { console.error(error); process.exitCode = 1 })
