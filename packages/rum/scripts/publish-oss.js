const runOss = require('../../../scripts/publish-oss-base')
const { runMain } = require('../../../scripts/utils')

runMain(() =>
  runOss({
    filenames: ['dataflux-rum', 'dataflux-rum-dom']
  })
)
