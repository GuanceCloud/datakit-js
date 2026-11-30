// Start npm run dev first; this suite exercises the demo against built bundles.
module.exports = function (config) {
  config.set({
    frameworks: ['jasmine'],
    files: ['bundle.spec.js', '../rum-bundle/startup.spec.js'],
    browsers: [process.env.KARMA_BROWSER === 'firefox' ? 'FirefoxHeadless' : 'ChromeHeadlessNoSandbox'],
    customLaunchers: { ChromeHeadlessNoSandbox: { base: 'ChromeHeadless', flags: ['--no-sandbox'] } },
    client: { args: [process.env.MAP_DEMO_URL || 'http://localhost:8082', process.env.MAP_DEMO_CONFIG || ''] },
    singleRun: true,
    reporters: ['dots'],
    browserNoActivityTimeout: 180000
  })
}
