const path = require('path')
const http = require('http')
const express = require('express')
const middleware = require('webpack-dev-middleware')
const webpack = require('webpack')
const { WebSocketServer } = require('ws')

const logsConfig = require('../packages/logs/webpack.config')
const rumConfig = require('../packages/rum/webpack.config')
const rumWebGLConfig = require('../packages/rum-webgl/webpack.config')
const rumSlimConfig = require('../packages/rum-slim/webpack.config')
const workerConfig = require('../packages/worker/webpack.config')
const reactDemoConfig = require('../packages/rum-react/demo/webpack.config')
const vueDemoConfig = require('../packages/rum-vue/demo/webpack.config')
const angularDemoConfig = require('../packages/rum-angular/demo/webpack.config')

const app = express()
const webSocketSmokeIntakeEvents = []
const visitorIdSmokeIntakeEvents = []
// Deterministic remote-configuration responses for the initialization demo.
app.get('/v1/env_variable', (req, res) => {
  const applicationId = String(req.query.app_id || '')
  const mode = applicationId.replace(/^init-callback-/, '')
  if (mode === 'remote-http') return res.status(503).json({})
  if (mode === 'remote-invalid') return res.type('json').send('invalid JSON')
  if (mode === 'remote-content') return res.json({ content: [] })
  if (mode === 'remote-network') return req.socket.destroy()
  if (mode === 'remote-timeout') return setTimeout(() => res.json({ content: {} }), 11000)
  const content = {}
  if (mode === 'remote-validation') content['R.' + applicationId + '.sessionSampleRate'] = 200
  if (mode === 'remote-applied') content['R.' + applicationId + '.env'] = 'remote-init-demo'
  res.json({ content })
})
app.get('/__demo/init-worker-timeout.js', (req, res) => res.type('js').send('/* No initialization reply. */'))
app.get('/__demo/init-worker-error.js', (req, res) => res.type('js').send('throw new Error("Demo Worker initialization failed")'))
app.all('*', (req, res, next) => {
  res.header('Access-Control-Allow-Origin', '*')
  // 其它配置
  next()
})
const intakeBodyParser = express.raw({
  type: () => true,
  limit: '2mb'
})
function captureRumIntakeRequest(req, res) {
  if (Buffer.isBuffer(req.body)) {
    try {
      const rows = JSON.parse(req.body.toString('utf8'))
      rows.forEach((row) => {
        if (
          row.tags &&
          row.tags.app_id === 'websocket-smoke' &&
          row.fields &&
          row.fields.resource_type === 'websocket'
        ) {
          const fields = {}
          Object.keys(row.fields).forEach((key) => {
            if (
              key === 'resource_type' ||
              key.indexOf('resource_websocket_') === 0
            ) {
              fields[key] = row.fields[key]
            }
          })
          webSocketSmokeIntakeEvents.push({
            receivedAt: Date.now(),
            fields
          })
        }
        if (
          row.tags &&
          row.tags.app_id === 'visitor-id-smoke' &&
          row.fields &&
          row.fields.visitor_id
        ) {
          visitorIdSmokeIntakeEvents.push({
            receivedAt: Date.now(),
            measurement: row.measurement,
            runId: row.fields.visitor_id_demo_run_id,
            visitorId: row.fields.visitor_id,
            contextCase: row.fields.visitor_id_demo_context_case
          })
        }
      })
    } catch (error) {
      // Other demos can send line protocol or incomplete batches.
    }
  }
  if (webSocketSmokeIntakeEvents.length > 100) {
    webSocketSmokeIntakeEvents.splice(
      0,
      webSocketSmokeIntakeEvents.length - 100
    )
  }
  if (visitorIdSmokeIntakeEvents.length > 100) {
    visitorIdSmokeIntakeEvents.splice(
      0,
      visitorIdSmokeIntakeEvents.length - 100
    )
  }
  res.status(204).end()
}
// Keep replay and other demo intake routes body-agnostic.
app.post('/v1/write/rum', intakeBodyParser, captureRumIntakeRequest)
app.post('/v1/write/:type', (req, res) => res.status(204).end())
app.post('/v1/write/:type/:subtype', (req, res) =>
  res.status(204).end()
)
app.get('/__demo/intake', (req, res) => {
  const since = Number(req.query.since) || 0
  res.json({
    events: webSocketSmokeIntakeEvents.filter(
      (event) => event.receivedAt >= since
    )
  })
})
app.all(
  '/__demo/visitor-id/:matcher',
  express.text({ type: () => true, limit: '64kb' }),
  (req, res) => {
    const respond = () =>
      res.json({
        matcher: req.params.matcher,
        visitorId: req.get('x-demo-visitor-id') || null,
        method: req.method,
        body: typeof req.body === 'string' ? req.body : '',
        businessHeader: req.get('x-demo-business') || null,
        authorizationPreserved:
          req.get('authorization') === 'Bearer iframe-demo-value',
        contentType: req.get('content-type') || null,
        traceMarker: req.get('x-demo-trace') || null,
        sdkResourceHeader: req.get('x-rum-resource-id') || null
      })
    const delay = Math.min(Math.max(Number(req.query.delay) || 0, 0), 2000)
    if (delay) {
      setTimeout(respond, delay)
    } else {
      respond()
    }
  }
)
app.get('/__demo/visitor-id-intake', (req, res) => {
  const since = Number(req.query.since) || 0
  const runId = String(req.query.run || '')
  res.json({
    events: visitorIdSmokeIntakeEvents.filter(
      (event) =>
        event.receivedAt >= since && (!runId || event.runId === runId)
    )
  })
})
app.use(express.static(path.join(__dirname, '../demo')))
// Acceptance uses the actual minified artifacts, separate from dev middleware.
for (const packageName of ['rum', 'rum-slim', 'logs']) {
  app.use('/__demo/map-bundles', express.static(path.join(__dirname, '../packages', packageName, 'bundle')))
}
app.use(
  '/framework-react',
  express.static(path.join(__dirname, '../packages/rum-react/demo'))
)
app.use(
  '/framework-vue',
  express.static(path.join(__dirname, '../packages/rum-vue/demo'))
)
app.use(
  '/framework-angular',
  express.static(path.join(__dirname, '../packages/rum-angular/demo'))
)
for (const config of [
  rumConfig,
  rumWebGLConfig,
  rumSlimConfig,
  logsConfig,
  workerConfig,
  reactDemoConfig,
  vueDemoConfig,
  angularDemoConfig
]) {
  app.use(middleware(webpack(config(null, { mode: 'development' }))))
}
for (const framework of ['react', 'vue', 'angular']) {
  app.get(`/framework-${framework}/*`, (req, res) =>
    res.sendFile(
      path.join(__dirname, `../packages/rum-${framework}/demo/index.html`)
    )
  )
}

const port = Number(process.env.BROWSER_SDK_DEMO_PORT) || 8082
const server = http.createServer(app)
const webSocketServer = new WebSocketServer({
  server,
  path: '/ws-echo'
})

webSocketServer.on('connection', (socket) => {
  let receivedMessages = 0
  socket.on('message', (data, isBinary) => {
    receivedMessages += 1
    socket.send(data, { binary: isBinary })
    if (receivedMessages === 2) {
      socket.send('server-push')
    }
  })
  socket.on('error', () => {})
})

server.listen(port, () => console.log(`server listening on port ${port}.`))
