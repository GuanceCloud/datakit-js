// An exact npm view lookup returns an object in npm 10 and a one-item array in npm 12.
function parseNpmViewManifest(stdout) {
  const result = JSON.parse(stdout)
  if (!Array.isArray(result)) return result
  if (result.length !== 1) throw new Error('Expected one npm package manifest')
  return result[0]
}

module.exports = { parseNpmViewManifest }
