const fs = require('fs')
const path = require('path')
const { minify } = require('terser')

// Keep the existing per-file ESM layout and exports. In particular, do not
// bundle Core into its consumers or raise the Babel browser compatibility target.
async function optimizeModule(code, sourceMap, filename) {
  return minify({ [filename]: code }, {
    module: true,
    ecma: 5,
    safari10: true,
    mangle: false,
    keep_fnames: true,
    keep_classnames: true,
    compress: {
      passes: 1,
      inline: false,
      pure_getters: false,
      keep_fargs: true,
      drop_debugger: false
    },
    format: {
      comments: /@license|@preserve|^!/,
      preserve_annotations: true
    },
    sourceMap: {
      content: sourceMap,
      filename,
      url: `${filename}.map`,
      asObject: true
    }
  })
}

function listModules(directory) {
  return fs.readdirSync(directory, { withFileTypes: true })
    .sort((left, right) => left.name.localeCompare(right.name))
    .flatMap((entry) => {
      const filename = path.join(directory, entry.name)
      if (entry.isDirectory()) return listModules(filename)
      return entry.isFile() && entry.name.endsWith('.js') ? [filename] : []
    })
}

async function optimizeDirectory(directory) {
  const files = listModules(directory)
  let beforeBytes = 0
  let afterBytes = 0
  for (const filename of files) {
    const code = fs.readFileSync(filename, 'utf8')
    // Babel emits one map beside each module. Missing maps should fail the
    // release build instead of silently degrading source map support.
    const sourceMap = JSON.parse(fs.readFileSync(`${filename}.map`, 'utf8'))
    const result = await optimizeModule(code, sourceMap, path.basename(filename))
    const optimizedCode = `${result.code}\n`
    beforeBytes += Buffer.byteLength(code)
    afterBytes += Buffer.byteLength(optimizedCode)
    fs.writeFileSync(filename, optimizedCode)
    fs.writeFileSync(`${filename}.map`, JSON.stringify(result.map))
  }
  return { modules: files.length, beforeBytes, afterBytes }
}

if (require.main === module) {
  const directory = process.argv[2]
  if (!directory) {
    console.error('Usage: node scripts/optimize-esm.js <directory>')
    process.exitCode = 1
  } else {
    optimizeDirectory(path.resolve(directory)).then(
      (result) => console.log(`Optimized ESM: ${JSON.stringify(result)}`),
      (error) => { console.error(error); process.exitCode = 1 }
    )
  }
}

module.exports = { optimizeModule, optimizeDirectory }
