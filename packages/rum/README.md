# Web Application Integration

---

Guance application monitoring can collect metrics data from various web applications and analyze the performance of each web application endpoint in a visual manner.

## Prerequisites

**Note**: If you have enabled the RUM Headless service, the prerequisites have been automatically configured for you, and you can directly integrate the application.

- Install DataKit
- Configure the RUM Collector
- Ensure DataKit is accessible over the public network and has the IP geolocation database installed

## Application Integration {#access}

Log in to the Guance console, go to the **Synthetic Tests** page, click on the top-left corner **Create Application** to start creating a new application.

- Guance provides **Public DataWay** to directly receive RUM data without installing the DataKit collector. Configuring `site` and `clientToken` parameters is sufficient. It supports uploading SourceMap directly from the console, allowing multiple files to be uploaded based on different versions and environments.

- Guance also supports receiving RUM data via **local environment deployment**, which requires meeting the prerequisites.

Web application integration can be done in three ways: NPM integration, asynchronous loading, and synchronous loading.

| Integration Method | Description                                                                                                                                                                                         |
| ------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| NPM                | By bundling the SDK code into the frontend project, this method ensures no impact on the frontend page performance but may miss requests and errors before SDK initialization.                      |
| CDN Asynchronous   | Through CDN caching and asynchronous script introduction, it ensures that the SDK script download does not affect page load performance but may miss requests and errors before SDK initialization. |
| CDN Synchronous    | Through CDN caching and synchronous script introduction, it ensures capturing all errors, resources, requests, and performance metrics. However, it may impact page load performance.               |

=== "NPM"

    ```javascript
    import { datafluxRum } from '@cloudcare/browser-rum'

    datafluxRum.init({
      applicationId: 'guance',
      datakitOrigin: '<DataKit domain or IP>', // Required for DK integration
      clientToken: 'clientToken', // Required for public OpenWay integration
      site: 'public OpenWay address', // Required for public OpenWay integration
      env: 'production',
      version: '1.0.0',
      sessionSampleRate: 100,
      sessionReplaySampleRate: 70,
      trackInteractions: true,
      traceType: 'ddtrace', // Optional, default is ddtrace. Currently supports ddtrace, zipkin, skywalking_v3, jaeger, zipkin_single_header, w3c_traceparent
      allowedTracingOrigins: ['https://api.example.com', /https:\/\/.*\.my-api-domain\.com/],  // Optional, list of origins or regex patterns allowed to inject tracing headers
    })
    ```

=== "CDN Asynchronous Loading"

    ```javascript
    <script>
     (function (h, o, u, n, d) {
        h = h[d] = h[d] || {
          q: [],
          onReady: function (c) {
            h.q.push(c)
          }
        }
        d = o.createElement(u)
        d.async = 1
        d.src = n
        n = o.getElementsByTagName(u)[0]
        n.parentNode.insertBefore(d, n)
      })(
        window,
        document,
        'script',
        'https://static.guance.com/browser-sdk/v3/dataflux-rum.js',
        'DATAFLUX_RUM'
      )
      DATAFLUX_RUM.onReady(function () {
        DATAFLUX_RUM.init({
          applicationId: 'guance',
          datakitOrigin: '<DataKit domain or IP>', // Required for DK integration
          clientToken: 'clientToken', // Required for public OpenWay integration
          site: 'public OpenWay address', // Required for public OpenWay integration
          env: 'production',
          version: '1.0.0',
          sessionSampleRate: 100,
          sessionReplaySampleRate: 70,
          trackInteractions: true,
          traceType: 'ddtrace', // Optional, default is ddtrace. Currently supports ddtrace, zipkin, skywalking_v3, jaeger, zipkin_single_header, w3c_traceparent
          allowedTracingOrigins: ['https://api.example.com', /https:\/\/.*\.my-api-domain\.com/],  // Optional, list of origins or regex patterns allowed to inject tracing headers
        })
      })
    </script>
    ```

=== "CDN Synchronous Loading"

    ```javascript
    <script src="https://static.guance.com/browser-sdk/v3/dataflux-rum.js" type="text/javascript"></script>
    <script>
      window.DATAFLUX_RUM &&
        window.DATAFLUX_RUM.init({
          applicationId: 'guance',
          datakitOrigin: '<DataKit domain or IP>', // Required for DK integration
          clientToken: 'clientToken', // Required for public OpenWay integration
          site: 'public OpenWay address', // Required for public OpenWay integration
          env: 'production',
          version: '1.0.0',
          sessionSampleRate: 100,
          sessionReplaySampleRate: 70,
          trackInteractions: true,
          traceType: 'ddtrace', // Optional, default is ddtrace. Currently supports ddtrace, zipkin, skywalking_v3, jaeger, zipkin_single_header, w3c_traceparent
          allowedTracingOrigins: ['https://api.example.com', /https:\/\/.*\.my-api-domain\.com/],  // Optional, list of origins or regex patterns allowed to inject tracing headers
        })
    </script>
    ```

## Visitor ID request header

The SDK can inject a stable anonymous Visitor ID into matching XHR and Fetch
requests and expose the same value as RUM `context.visitor_id`:

```js
datafluxRum.init({
  // ...
  visitorId: {
    enabled: true,
    header: 'x-rum-visitor-id',
    match: [
      'https://api.example.com/',
      /^https:\/\/gateway\.example\.com\//,
      function (url) {
        return url.indexOf('/security/') !== -1
      }
    ],
    ttlHours: 24
  }
})
```

`header` must be a lowercase writable request header and cannot overlap an
authentication, CSRF, signature, tracing header, or the SDK resource correlation
header `x-rum-resource-id`. `match` supports URL-prefix
strings, `RegExp`, and `(url) => boolean` functions. String prefixes only match
within their declared origin, so similarly prefixed hostnames are not matched.
Requests outside `match` retain their existing headers, including headers supplied
by `injectTraceHeader`. The SDK reserves `context.visitor_id` across global, view,
and event contexts; a matching Resource event keeps the ID sent with its request,
even if the ID is reset while the request is in flight. `beforeSend` can still
modify or remove context fields.
The default TTL is 24 hours. When local storage is unavailable, the SDK falls
back to session storage and then current-page memory without generating a new
value for every request. When multiple valid storage records exist, the newest
record is used so a refresh cannot restore the value from before a rotation. Call
`datafluxRum.resetVisitorId()` only after a confirmed logout or account switch.
Do not call it from repeatable 401 or unauthenticated-request branches, which
would continually rotate the bucket and bypass the limit.

In an allowed WebView, the SDK prefers the synchronous return value of
`window.FTWebViewJavascriptBridge.getVisitorid()` for request headers and RUM
context. Use a native SDK version that exposes this optional method; older versions may
not support it. Return the current App ID as 1–256 non-whitespace printable ASCII
characters. The value is used unchanged and is never stored in Web storage.
Native IDs ignore the Web TTL, and `resetVisitorId()` is a no-op while the bridge
returns a valid ID: the App owns rotation. Each read picks up App-side changes;
in-flight Resource events retain their request-time ID. Missing, invalid or
throwing getters, or disallowed hosts, fall back to the Web behavior above.
A bridge that becomes ready later is used on subsequent reads. Async native
bridges must expose a synchronously readable JS cache, not a Promise.

Cross-origin requests require the configured header in the API's CORS policy.
The ID is only a rate-limit bucket and observability correlation key, not an
authentication credential, tenant identity, or audit identity. Because clients
can forge the ID, keep any rate-limit mitigation period short to limit the
impact of one visitor reusing another visitor's ID.

## Initialization results

Pass `onInitSuccess` and `onInitError` to `init()` to observe initialization,
including when `remoteConfiguration: true`:

```js
datafluxRum.init({
  applicationId: '<APPLICATION_ID>',
  datakitOrigin: 'https://datakit.example.com',
  remoteConfiguration: true,
  onInitSuccess(result) {
    console.log('RUM is ready', result.remoteConfiguration)
  },
  onInitError(error) {
    console.error(error.code, error.message)
  }
})
```

Success waits for remote configuration, validation, session storage, and any
required compression Worker handshake. Remote fetch failures fall back to local
configuration and report `remoteConfiguration: 'fallback'`, with details in
`remoteConfigurationError`; other states are `'disabled'` and `'applied'`.
Callbacks can be synchronous. Manual view tracking can call `startView()` inside
the success callback. `init()` returns `undefined`; `onReady()` only means the SDK
APIs loaded. Success does not confirm intake delivery or Replay recording.

See [callback timing, error codes, and retry behavior](../../docs/rum/app-access.md#initialization-result).
TypeScript exports include `RumInitResult`, `RumInitError`, and `RumRemoteConfigurationError`.

## Configuration {#config}

### Initialization Parameters

| Parameter                              | Type                             | Required | Default Value | Description                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| -------------------------------------- | -------------------------------- | -------- | ------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `applicationId`                        | String                           | Yes      |               | The application ID created in Guance.                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `remoteConfiguration` | Boolean | No | `false` | Fetch remote configuration before initialization. The request times out after 10 seconds and falls back to local settings on failure. |
| `onInitSuccess` | `(result: RumInitResult) => void` | No | | Called when initialization succeeds; may run synchronously. Manual view tracking does not wait for the first view. See [initialization results](#initialization-results). |
| `onInitError` | `(error: RumInitError) => void` | No | | Called on initialization failure or rejection of this call. Remote fallback followed by successful initialization uses `onInitSuccess`. |
| `datakitOrigin`                        | String                           | Yes      |               | DataKit data reporting Origin. Format: `protocol (including: //), domain name (or IP address) [and port number]`. Example: [https://www.datakit.com](https://www.datakit.com); [http://100.20.34.3:8088](http://100.20.34.3:8088).                                                                                                                                                                                                                                                            |
| `clientToken`                          | String                           | Yes      |               | The data reporting token for openway access, obtained from the Guance console (required for public openway integration).                                                                                                                                                                                                                                                                                                                                                                      |
| `site`                                 | String                           | Yes      |               | The data reporting address for public openway access, obtained from the Guance console (required for public openway integration).                                                                                                                                                                                                                                                                                                                                                             |
| `env`                                  | String                           | No       |               | The current environment of the web application, such as prod: production; gray: gray release; pre: pre-release; common: daily; local: local.                                                                                                                                                                                                                                                                                                                                                  |
| `version`                              | String                           | No       |               | The version number of the web application.                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `service`                              | String                           | No       | `browser`     | The service name of the current application, defaults to `browser`, supports custom configuration.                                                                                                                                                                                                                                                                                                                                                                                            |
| `sessionSampleRate`                    | Number                           | No       | `100`         | Percentage of metric data collection:<br>`100` means full collection; `0` means no collection.                                                                                                                                                                                                                                                                                                                                                                                                |
| `sessionReplaySampleRate`              | Number                           | No       | `100`         | Percentage of [Session Replay](../../docs/replay.md) data collection: <br>`100` means full collection; `0` means no collection.                                                                                                                                                                                                                                                                                                                                                               |
| `trackSessionAcrossSubdomains`         | Boolean                          | No       | `false`       | Subdomains under the same domain share cache.                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `usePartitionedCrossSiteSessionCookie` | Boolean                          | No       | `false`       | Whether to enable partitioned secure cross-site session cookie [more details](https://developers.google.com/privacy-sandbox/3pcd/chips?hl=en)                                                                                                                                                                                                                                                                                                                                                 |
| `useSecureSessionCookie`               | Boolean                          | No       | `false`       | Use secure session cookies. This will disable RUM events sent over insecure (non-HTTPS) connections.                                                                                                                                                                                                                                                                                                                                                                                          |
| `traceType`                            | Enum                             | No       | `ddtrace`     | Configure the tracing tool type. Defaults to `ddtrace` if not set. Currently supports `ddtrace`, `zipkin`, `skywalking_v3`, `jaeger`, `zipkin_single_header`, `w3c_traceparent`.<br><br>:warning: <br>1. `opentelemetry` supports `zipkin_single_header`, `w3c_traceparent`, `zipkin`, `jaeger`.<br>2. This setting depends on `allowedTracingOrigins`.<br>3. Setting the corresponding `traceType` requires configuring the appropriate `Access-Control-Allow-Headers` for the API services. |
| `traceId128Bit`                        | Boolean                          | No       | `false`       | Whether to generate `traceID` using 128-bit format, corresponding to `traceType`, currently supports `zipkin`, `jaeger`.                                                                                                                                                                                                                                                                                                                                                                      |
| `allowedTracingOrigins`                | Array                            | No       | `[]`          | List of origins or regex patterns allowed to inject tracing headers. Can be request origin or regex, origin format: `protocol (including: //), domain name (or IP address) [and port number]`. Example: <br>`["https://api.example.com", /https:\\/\\/._\\.my-api-domain\\.com/]`.                                                                                                                                                                                                            |
| `allowedTracingUrls`                   | Array                            | No       | `[]`          | URL matching list for requests associated with APM. Can be request URLs, regex, or match function, example: `["https://api.example.com/xxx", /https:\/\/.*\.my-api-domain\.com\/xxx/, function(url) {if (url === 'xxx') { return false} else { return true }}]`. This parameter extends `allowedTracingOrigins`, configuring either one is sufficient.                                                                                                                                        |
| `visitorId`                            | Object                           | No       | `{ enabled: false }` | Inject a stable anonymous Visitor ID into matching XHR and Fetch requests and expose the same value as RUM `context.visitor_id`. When enabled, `header` and a non-empty String/RegExp/Function `match` list are required; `ttlHours` defaults to 24.                                                                                                                                                                                                                                          |
| `trackUserInteractions`                | Boolean                          | No       | `false`       | Whether to enable user interaction tracking.                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `actionNameAttribute`                  | String                           | No       |               | Version requirement:`>3.1.2`. Add custom attributes to elements to specify action names. For more details, refer to [Tracking User Actions](../../docs/rum/tracking-user-actions.md)                                                                                                                                                                                                                                                                                                          |
| `beforeSend`                           | Function(event, context):Boolean | No       |               | Version requirement:`>3.1.2`. Intercept and modify data, refer to [Data Interception](../../docs/rum/before-send.md)                                                                                                                                                                                                                                                                                                                                                                          |
| `storeContextsToLocal`                 | Boolean                          | No       |               | Version requirement:`>3.1.2`. Whether to cache custom user data locally in localStorage, e.g., data added via `setUser`, `addGlobalContext` APIs.                                                                                                                                                                                                                                                                                                                                             |
| `storeContextsKey`                     | String                           | No       |               | Version requirement:`>3.1.18`. Define the key used to store data in localStorage, defaults to auto-generated if not specified. This parameter helps differentiate storage across different subpaths within the same domain.                                                                                                                                                                                                                                                                   |
| `compressIntakeRequests`               | Boolean                          | No       |               | Compress RUM data request content to reduce bandwidth usage when sending large amounts of data, reducing the number of data requests. Compression occurs in the WebWorker thread. For CSP security policy, refer to [CSP Security](../../docs/rum/content-security-policy.md#webwork). SDK version requirement `>= 3.2.0`. DataKit version requirement `>=1.60`. Deployment Plan version requirement `>= 1.96.178`.                                                                           |
| `workerUrl`                            | String                           | No       |               | Self-hosted URL for the existing session replay/compress deflate worker. By default, the SDK uses an inlined blob worker, so in CSP secure access scenarios you need to allow `worker-src blob:` or host the worker yourself. For CSP security policy, refer to [CSP Security](../../docs/rum/content-security-policy.md#webwork). SDK version requirement `>= 3.2.0`.                                                           |
| `replayCanvasWorkerUrl`                | String                           | No       |               | Self-hosted URL for the dedicated canvas encode worker (`canvas-worker.js`). This only affects canvas snapshot encoding and does not replace `workerUrl` or the existing deflate worker. Use this in stricter CSP/security environments where blob workers are blocked.                                                                                                                                        |
| `replayCanvasEnabled`                  | Boolean                          | No       | `false`       | Whether to enable canvas recording for Session Replay. This is the primary switch for all canvas recording behavior. If this is not set to `true`, no canvas recording will occur.                                                                                                                                                                                      |
| `replayCanvasMode`                     | `'manual' \| 'auto'`             | No       | `auto`        | Canvas recording mode. `manual` requires calling `snapshotCanvas(canvas)` explicitly. `auto` enables automatic canvas recording, and is the default when `replayCanvasEnabled` is turned on. You should still explicitly configure `replayCanvasSampling` for predictable behavior.                                                                              |
| `replayCanvasSampling`                 | Number / `'all'`                 | No       | `2`           | Only applies in `auto` mode. Use `2` as the recommended starting point for automatic snapshot sampling. Numeric values select snapshot sampling; tune cadence with `replayCanvasAutoInterval` and the cooldown/backoff options. Use `'all'` for higher-fidelity automatic recording; in complex scenes, the SDK may still fall back to snapshot recording.                                                                                                                           |
| `replayCanvasQuality`                  | `'low' \| 'medium' \| 'high'` / Number | No | `0.4` | Canvas snapshot encode quality. Named presets also change sampling and automatic scheduling budgets; use a number from `0` to `1` to change image quality only. |

### Canvas replay notes

- Canvas replay does not work by default.
- To make canvas replay actually work, you must satisfy all of the following:
  - Session Replay is sampled in (`sessionReplaySampleRate > 0` or `sessionReplayOnErrorSampleRate` is hit)
  - Session Replay recording is started with `startSessionReplayRecording()`
  - `replayCanvasEnabled: true` is configured
  - The target is a `2d canvas`; WebGL/WebGL2 additionally requires
    `@cloudcare/browser-rum-webgl` registered in `auto` mode
- In `manual` mode, business code must also call `snapshotCanvas(canvas)`.
- `replayCanvasMode` still controls whether canvas replay is `manual` or `auto`.
- `replayCanvasSampling` controls how `auto` canvas replay is recorded:
  - a number: snapshot sampling
  - `'all'`: higher-fidelity auto recording
- WebGL/WebGL2 are not included in this main package. Install
  `@cloudcare/browser-rum-webgl` and register `webglReplayPlugin()` through
  `plugins` when needed; the addon uses draw-driven, budgeted pixel snapshots.
- `replayCanvasWorkerUrl` only affects snapshot encoding. It does not replace `workerUrl`.
- In `replayCanvasSampling: 'all'` mode, some complex scenes may still fall back to snapshot recording.
- Without a named quality preset, the automatic scheduling baseline is a
  per-canvas target interval of `250 ms`, a `250 ms` cooldown, a `3000 ms`
  unchanged full-encode validation window, a `5000 ms` failure backoff, and at most `2` canvases per
  run. Multiple canvases are scheduled fairly under a global capture budget,
  so their effective cadence can be lower than the target interval. Unchanged
  Canvas 2D frames keep using lightweight, progressively backed-off probes
  during the validation window instead of pausing capture. An explicit
  individual option overrides only its corresponding preset value. See the
  [Canvas recording guide](../../docs/replay-canvas.en.md) for the complete
  preset matrix. `replayCanvasFlushImmediately` defaults to `true` in `manual`
  mode and `false` in `auto` mode.

This faster baseline applies to Canvas 2D. Unless interval/cooldown are
explicitly configured, the WebGL addon retains a more conservative GPU
readback cadence; see the Canvas recording guide for the exact matrix.

Recommended minimum configurations:

Manual mode:

```js
datafluxRum.init({
  // ...
  sessionReplaySampleRate: 100,
  replayCanvasEnabled: true,
  replayCanvasMode: 'manual',
  replayCanvasQuality: 'medium'
})

datafluxRum.startSessionReplayRecording()
```

Auto snapshot mode:

```js
datafluxRum.init({
  // ...
  sessionReplaySampleRate: 100,
  replayCanvasEnabled: true,
  replayCanvasMode: 'auto',
  replayCanvasSampling: 2,
  replayCanvasQuality: 'medium'
})

datafluxRum.startSessionReplayRecording()
```

Higher-fidelity auto mode:

```js
datafluxRum.init({
  // ...
  sessionReplaySampleRate: 100,
  replayCanvasEnabled: true,
  replayCanvasMode: 'auto',
  replayCanvasSampling: 'all',
  replayCanvasQuality: 'medium'
})

datafluxRum.startSessionReplayRecording()
```

If CSP blocks blob workers, add:

```js
datafluxRum.init({
  // ...
  replayCanvasWorkerUrl: '/canvas-worker.js'
})
```

For canvas recording, the parameters you should treat as required in practice are:

- `sessionReplaySampleRate`
- `replayCanvasEnabled`
- `replayCanvasMode`

And in `auto` mode, also explicitly set:

- `replayCanvasSampling`
  - `2`: recommended starting value
  - a number: snapshot sampling; cadence is controlled by the auto interval and
    cooldown/backoff options
  - `'all'`: higher-fidelity auto recording
