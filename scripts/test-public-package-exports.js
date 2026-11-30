const assert = require('assert')
const fs = require('fs')
const os = require('os')
const path = require('path')
const webpack = require('webpack')

const root = path.resolve(__dirname, '..')
const packages = ['core', 'rum', 'rum-slim', 'logs']
const expectedTraceType = {
  DDTRACE: 'ddtrace',
  ZIPKIN_MULTI_HEADER: 'zipkin',
  ZIPKIN_SINGLE_HEADER: 'zipkin_single_header',
  W3C_TRACEPARENT: 'w3c_traceparent',
  W3C_TRACEPARENT_64: 'w3c_traceparent_64bit',
  SKYWALKING_V3: 'skywalking_v3',
  JAEGER: 'jaeger'
}

function validateExports(modules, format) {
  for (const name of ['core', 'rum', 'rum-slim']) {
    assert.deepStrictEqual(modules[name].TraceType, expectedTraceType, `${name} ${format} TraceType export`)
  }
  for (const name of ['rum', 'rum-slim']) {
    assert.strictEqual(typeof modules[name].datafluxRum.init, 'function', `${name} ${format} init export`)
  }
  assert.deepStrictEqual(modules.core.ConsoleApiName, {
    log: 'log', debug: 'debug', info: 'info', warn: 'warn', error: 'error'
  }, `core ${format} ConsoleApiName export`)
  assert.deepStrictEqual(modules.core.DefaultPrivacyLevel, {
    ALLOW: 'allow', MASK: 'mask', MASK_USER_INPUT: 'mask-user-input'
  }, `core ${format} DefaultPrivacyLevel export`)
  assert.deepStrictEqual(modules.core.NodePrivacyLevel, {
    IGNORE: 'ignore', HIDDEN: 'hidden', ALLOW: 'allow', MASK: 'mask', MASK_USER_INPUT: 'mask-user-input'
  }, `core ${format} NodePrivacyLevel export`)
  assert.strictEqual(typeof modules.logs.datafluxLogs.init, 'function', `logs ${format} init export`)
  for (const method of ['ok', 'debug', 'info', 'notice', 'warn', 'error', 'critical', 'alert', 'emerg']) {
    assert.strictEqual(typeof modules.logs.datafluxLogs.logger[method], 'function', `logs ${format} logger.${method}`)
  }
}

function bundleEsm(entry, outputDirectory) {
  // These packages publish an ESM entry through `module`. Native import(name)
  // resolves their `main` CJS entry, so use a bundler to exercise the real ESM
  // artifacts, including ESM entries of workspace dependencies.
  const compiler = webpack({
    mode: 'development',
    context: root,
    target: 'node',
    devtool: false,
    entry,
    output: { path: outputDirectory, filename: 'public-api.cjs', library: { type: 'commonjs2' } },
    resolve: { mainFields: ['module', 'main'] },
    optimization: { minimize: false }
  })
  return new Promise((resolve, reject) => {
    compiler.run((error, stats) => {
      compiler.close((closeError) => {
        if (error || closeError) return reject(error || closeError)
        if (stats.hasErrors()) return reject(new Error(stats.toString({ all: false, errors: true })))
        resolve(require(path.join(outputDirectory, 'public-api.cjs')))
      })
    })
  })
}

async function main() {
  const temporaryDirectory = fs.mkdtempSync(path.join(os.tmpdir(), 'browser-sdk-public-exports-'))
  try {
    const commonjsModules = {}
    const esmImports = []
    for (const [index, directory] of packages.entries()) {
      const packageDirectory = path.join(root, 'packages', directory)
      const manifest = require(path.join(packageDirectory, 'package.json'))
      commonjsModules[directory] = require(path.join(packageDirectory, manifest.main))
      const esmEntry = path.join(packageDirectory, manifest.module)
      assert.ok(fs.existsSync(esmEntry), `${directory} ESM artifact must be built before checking exports`)
      esmImports.push(`import * as package${index} from ${JSON.stringify(esmEntry)};`)
    }
    validateExports(commonjsModules, 'CJS')
    const entry = path.join(temporaryDirectory, 'entry.js')
    esmImports.push(`export default {${packages.map((directory, index) => `${JSON.stringify(directory)}: package${index}`).join(',')}};`)
    fs.writeFileSync(entry, esmImports.join('\n'))
    validateExports((await bundleEsm(entry, temporaryDirectory)).default, 'ESM')
    console.log('Validated Core, RUM, Slim, and Logs public runtime contracts in built CJS and ESM artifacts.')
  } finally {
    fs.rmSync(temporaryDirectory, { recursive: true, force: true })
  }
}

main().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
