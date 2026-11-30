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
      traceType: 'ddtrace', // Optional, default is ddtrace. Currently supports ddtrace, zipkin, skywalking_v3, jaeger, zipkin_single_header, w3c_traceparent, w3c_traceparent_64bit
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
          traceType: 'ddtrace', // Optional, default is ddtrace. Currently supports ddtrace, zipkin, skywalking_v3, jaeger, zipkin_single_header, w3c_traceparent, w3c_traceparent_64bit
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
          traceType: 'ddtrace', // Optional, default is ddtrace. Currently supports ddtrace, zipkin, skywalking_v3, jaeger, zipkin_single_header, w3c_traceparent, w3c_traceparent_64bit
          allowedTracingOrigins: ['https://api.example.com', /https:\/\/.*\.my-api-domain\.com/],  // Optional, list of origins or regex patterns allowed to inject tracing headers
        })
    </script>
    ```

### TypeScript tracing configuration

`traceType` accepts string literals or the `TraceType` constant exported by the NPM
entry point. Import `TraceTypeValue`, `MatchOption`, `TracingOption`, `RumInitConfiguration`, and
`RumSiteInitConfiguration` as types directly from `@cloudcare/browser-rum`.
`TraceType` retains its existing enum type semantics. Use `TraceTypeValue` when
annotating a string variable, for example `const format: TraceTypeValue = 'w3c_traceparent'`.
Configuration fields can contain either representation. When reading `traceType`
from `getInitConfiguration()`, annotate it as `TraceTypeValue | undefined`.

```typescript
import { datafluxRum, TraceType, type TracingOption } from '@cloudcare/browser-rum'

const tracing: TracingOption = {
  match: 'https://api.example.com',
  traceType: TraceType.W3C_TRACEPARENT
}
datafluxRum.init({
  applicationId: 'guance',
  datakitOrigin: 'https://datakit.example.com',
  traceType: 'w3c_traceparent',
  allowedTracingUrls: [tracing]
})
```

The Slim package also exports `TraceType`, `TraceTypeValue`, `MatchOption`, and `TracingOption`;
its configuration types are `RumSlimInitConfiguration` and
`RumSlimSiteInitConfiguration`. CDN integrations continue to use string values;
`TraceType` is a named NPM module export.

## Initialization results {#initialization-result}

RUM and RUM Slim accept `onInitSuccess(result)` and `onInitError(error)` in their
`init()` configuration, with both NPM and CDN integrations. Each call receives at
most one outcome. Exceptions thrown by these callbacks are isolated and do not
turn successful initialization into a failure.

```js
datafluxRum.init({
  applicationId: 'Your Application ID',
  site: '<PUBLIC_DATAWAY_URL>',
  clientToken: '<CLIENT_TOKEN>',
  remoteConfiguration: true,
  onInitSuccess(result) {
    if (result.remoteConfiguration === 'fallback') {
      console.warn('Using local configuration', result.remoteConfigurationError)
    }
    console.log('RUM is ready', result.remoteConfiguration)
  },
  onInitError(error) {
    console.error('RUM initialization failed', error.code, error.message)
  }
})
```

For CDN integrations, replace `datafluxRum` with `window.DATAFLUX_RUM`. With an
asynchronously loaded script, continue calling `init()` inside `onReady()`.

### Callback timing

When remote configuration resolves, collection starts on the current page. The compression Worker handshake gates the success callback. Active collectors continue during the handshake.

Success waits for remote configuration processing when enabled, configuration
validation, session storage checks, and any required compression Worker handshake.
Automatic view tracking also waits for RUM startup. Manual view tracking does not
wait for the first `startView()`, so it can be called inside the success callback:

```js
datafluxRum.init({
  applicationId: 'Your Application ID',
  datakitOrigin: '<DATAKIT_ORIGIN>',
  remoteConfiguration: true,
  trackViewsManually: true,
  onInitSuccess() {
    datafluxRum.startView({ name: 'Home' })
  },
  onInitError(error) {
    console.error(error.code, error.message)
  }
})
```

Callbacks can run synchronously, including local initialization without a pending
Worker, invalid plugin rejection, and duplicate calls. Prepare any variables used
by the callbacks before calling `init()`. It still returns `undefined`, so
`await init()` does not wait for initialization.

### Success and remote configuration fallback

| Field | Meaning |
| --- | --- |
| `result.remoteConfiguration` | `disabled`: remote configuration is off; `applied`: the remote response was processed; `fallback`: local configuration was used after a remote request failure. |
| `result.remoteConfigurationError` | Present for `fallback`, with `code`, `message`, and a numeric `status` for HTTP errors. |

The remote request times out after 10 seconds. Non-200 responses, network errors,
cancellation, timeout, invalid JSON, and non-object `content` fall back to local
configuration. These report `onInitError` only if subsequent initialization fails.
Fallback codes are `http_error`, `network_error`, `aborted`, `timeout`,
`invalid_response`, and `request_error`. `applied` includes valid empty responses
such as `{ content: {} }`; it does not guarantee that any setting was overridden.

Full RUM also waits for a required compression Worker handshake, whose timeout is
10 seconds. The two phases can run sequentially, so total initialization can take
longer than 10 seconds. Slim does not use this compression Worker path.

### Failures

Each error includes `code` and a readable `message`:

| `error.code` | Cause and handling |
| --- | --- |
| `invalid_configuration` | Local or remotely overridden settings are invalid. Correct them before retrying `init()`. |
| `invalid_plugins` | Invalid plugin configuration. Correct it before retrying. |
| `storage_unavailable` | No session storage is available. Check cookies, localStorage, or session persistence settings before retrying. |
| `worker_initialization_failed` | Worker creation failed, the handshake reported an error, or the handshake timed out. Initialization ends and `message` gives the reason. This instance ignores further `init()` calls. If manual view collection has not started, subsequent `startView()` calls leave it stopped. Correct the cause and reload the page. |
| `initialization_failed` | Another initialization exception. Investigate the SDK error, fix it, and reload; do not assume another `init()` can reset partially started collectors. |
| `already_initialized` | This call was rejected because initialization is pending or complete. The original call retains its callbacks. |
| `initialization_ignored` | Initialization was delegated to a Synthetics-injected instance. |
| `sdk_disabled` | SDK API construction failed and collection was disabled. Investigate the error before reloading. |

`silentMultipleInit` only suppresses the duplicate-call console message; it does
not suppress the `already_initialized` callback. Do not unconditionally retry
`init()` inside that callback.

### Other readiness signals

`onReady()` only indicates that SDK APIs are loaded. `getRemoteConfiguration()`
runs before validation and startup. `getInitConfiguration()` may return accepted
settings even after initialization fails. These APIs do not prove initialization
succeeded. In manual view mode, the success callback can read a clone of the
merged settings through `getInitConfiguration()` before calling `startView()`.

Success does not confirm intake delivery, persistence, a sampled session, active
Replay recording, or future runtime health. A plugin's `onInit` runs before the
remote request, while `onRumStart` waits for the initial view to actually start.
In manual view mode, `onInitSuccess` does not wait for that view.

TypeScript consumers can import `RumInitResult`, `RumInitError`, and
`RumRemoteConfigurationError` from either `@cloudcare/browser-rum` or
`@cloudcare/browser-rum-slim`. These configuration callbacks do not apply to Logs.

## Configuration {#config}

### Initialization Parameters

| Parameter                              | Type                             | Required | Default Value | Description                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| -------------------------------------- | -------------------------------- | -------- | ------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `applicationId`                        | String                           | Yes      |               | The application ID created in Guance.                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `remoteConfiguration` | Boolean | No | `false` | Fetch remote configuration before initialization. The request times out after 10 seconds and falls back to local settings on failure. |
| `onInitSuccess` | `(result: RumInitResult) => void` | No | | Called when initialization succeeds; may run synchronously. Manual view tracking does not wait for the first view. See [initialization results](#initialization-result). |
| `onInitError` | `(error: RumInitError) => void` | No | | Called on initialization failure or rejection of this call. Remote fallback followed by successful initialization uses `onInitSuccess`. |
| `datakitOrigin`                        | String                           | Yes      |               | DataKit data reporting Origin. Format: `protocol (including: //), domain name (or IP address) [and port number]`. Example: [https://www.datakit.com](https://www.datakit.com); [http://100.20.34.3:8088](http://100.20.34.3:8088).                                                                                                                                                                                                                                                            |
| `clientToken`                          | String                           | Yes      |               | The data reporting token for openway access, obtained from the Guance console (required for public openway integration).                                                                                                                                                                                                                                                                                                                                                                      |
| `site`                                 | String                           | Yes      |               | The data reporting address for public openway access, obtained from the Guance console (required for public openway integration).                                                                                                                                                                                                                                                                                                                                                             |
| `env`                                  | String                           | No       |               | The current environment of the web application, such as prod: production; gray: gray release; pre: pre-release; common: daily; local: local.                                                                                                                                                                                                                                                                                                                                                  |
| `version`                              | String                           | No       |               | The version number of the web application.                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `service`                              | String                           | No       | `browser`     | The service name of the current application, defaults to `browser`, supports custom configuration.                                                                                                                                                                                                                                                                                                                                                                                            |
| `sessionSampleRate`                    | Number                           | No       | `100`         | Percentage of metric data collection:<br>`100` means full collection; `0` means no collection.                                                                                                                                                                                                                                                                                                                                                                                                |
| `sessionReplaySampleRate`              | Number                           | No       | `100`         | Percentage of [Session Replay](../replay.md) data collection: <br>`100` means full collection; `0` means no collection.                                                                                                                                                                                                                                                                                                                                                                       |
| `trackSessionAcrossSubdomains`         | Boolean                          | No       | `false`       | Subdomains under the same domain share cache.                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `usePartitionedCrossSiteSessionCookie` | Boolean                          | No       | `false`       | Whether to enable partitioned secure cross-site session cookie [more details](https://developers.google.com/privacy-sandbox/3pcd/chips?hl=en)                                                                                                                                                                                                                                                                                                                                                 |
| `useSecureSessionCookie`               | Boolean                          | No       | `false`       | Use secure session cookies. This will disable RUM events sent over insecure (non-HTTPS) connections.                                                                                                                                                                                                                                                                                                                                                                                          |
| `traceType`                            | string                             | No       | `ddtrace`     | Configure the tracing tool type. Defaults to `ddtrace` if not set. Currently supports `ddtrace`, `zipkin`, `skywalking_v3`, `jaeger`, `zipkin_single_header`, `w3c_traceparent`, `w3c_traceparent_64bit`.<br><br>:warning: <br>1. `opentelemetry` supports `zipkin_single_header`, `w3c_traceparent`, `zipkin`, `jaeger`.<br>2. This setting depends on `allowedTracingOrigins`.<br>3. Setting the corresponding `traceType` requires configuring the appropriate `Access-Control-Allow-Headers` for the API services. |
| `traceId128Bit`                        | Boolean                          | No       | `false`       | Whether to generate `traceID` using 128-bit format, corresponding to `traceType`, currently supports `zipkin`, `jaeger`.                                                                                                                                                                                                                                                                                                                                                                      |
| `allowedTracingOrigins`                | Array                            | No       | `[]`          | List of origins or regex patterns allowed to inject tracing headers. Can be request origin or regex, origin format: `protocol (including: //), domain name (or IP address) [and port number]`. Example: <br>`["https://api.example.com", /https:\\/\\/._\\.my-api-domain\\.com/]`.                                                                                                                                                                                                            |
| `allowedTracingUrls`                   | Array                            | No       | `[]`          | URL matching list for requests associated with APM. Can be request URLs, regex, or match function, example: `["https://api.example.com/xxx", /https:\/\/.*\.my-api-domain\.com\/xxx/, function(url) {if (url === 'xxx') { return false} else { return true }}]`. This parameter extends `allowedTracingOrigins`, configuring either one is sufficient.                                                                                                                                        |
| `allowTraceHeaderWithoutSession`       | Boolean                          | No       | `false`       | Allows XHR/Fetch requests matching `allowedTracingUrls` to receive trace headers even when the current RUM session is not sampled. Enabling it does not create a session or report RUM data for that unsampled session. |
| `trackUserInteractions`                | Boolean                          | No       | `false`       | Whether to enable user interaction tracking.                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `enablePrivacyForActionName`           | Boolean                          | No       | `false`       | Whether automatic Action names follow DOM privacy levels. Masked names use a fixed placeholder, and clicks in hidden elements do not create automatic Actions. Explicit Action name attributes remain available. For details, refer to [Tracking User Actions](./tracking-user-actions.md#protect-automatic-action-names). |
| `actionNameAttribute`                  | String                           | No       |               | Version requirement:`>3.1.2`. Add custom attributes to elements to specify action names. For more details, refer to [Tracking User Actions](./tracking-user-actions.md)                                                                                                                                                                                                                                                                                                                       |
| `beforeSend`                           | Function(event, context):Boolean | No       |               | Version requirement:`>3.1.2`. Intercept and modify data, refer to [Data Interception](./before-send.md)                                                                                                                                                                                                                                                                                                                                                                                       |
| `storeContextsToLocal`                 | Boolean                          | No       |               | Version requirement:`>3.1.2`. Whether to cache custom user data locally in localStorage, e.g., data added via `setUser`, `addGlobalContext` APIs.                                                                                                                                                                                                                                                                                                                                             |
| `storeContextsKey`                     | String                           | No       |               | Version requirement:`>3.1.18`. Define the key used to store data in localStorage, defaults to auto-generated if not specified. This parameter helps differentiate storage across different subpaths within the same domain.                                                                                                                                                                                                                                                                   |
| `compressIntakeRequests`               | Boolean                          | No       |               | Compress RUM data request content to reduce bandwidth usage when sending large amounts of data, reducing the number of data requests. Compression occurs in the WebWorker thread. For CSP security policy, refer to [CSP Security](./content-security-policy.md#webwork). SDK version requirement `>= 3.2.0`. DataKit version requirement `>=1.60`. Deployment Plan version requirement `>= 1.96.178`.                                                                                        |
| `workerUrl`                            | String                           | No       |               | Self-hosted URL for the existing session replay/compress deflate worker. By default, the SDK uses an inlined blob worker, so in CSP secure access scenarios you need to allow `worker-src blob:` or host the worker yourself. For CSP security policy, refer to [CSP Security](./content-security-policy.md#webwork). SDK version requirement `>= 3.2.0`.                                                            |
| `replayCanvasWorkerUrl`                | String                           | No       |               | Self-hosted URL for the dedicated canvas encode worker (`canvas-worker.js`). This only affects canvas snapshot encoding and does not replace `workerUrl` or the existing deflate worker. Use this in stricter CSP/security environments where blob workers are blocked.                                                                                                                                 |
| `replayCanvasEnabled`                  | Boolean                          | No       | `false`       | Whether to enable canvas recording for Session Replay. This is the primary switch for all canvas recording behavior. If this is not set to `true`, no canvas recording will occur.                                                                                                                                                                                     |
| `replayCanvasMode`                     | `'manual' \| 'auto'`             | No       | `auto`        | Canvas recording mode. `manual` requires calling `snapshotCanvas(canvas)` explicitly. `auto` enables automatic canvas recording, and is the default when `replayCanvasEnabled` is turned on. You should still explicitly configure `replayCanvasSampling` for predictable behavior.                                                                             |
| `replayCanvasSampling`                 | Number / `'all'`                 | No       | `2`           | Only applies when `replayCanvasMode: 'auto'` is used.<br>Use a positive number (starting with `2` is recommended) to select the safer automatic snapshot path. The number itself does not control cadence; tune cadence with `replayCanvasAutoInterval` and the cooldown/backoff options.<br>Use `'all'` for higher-fidelity automatic recording that tries to preserve more of the drawing process. In complex scenes, the SDK may still fall back to snapshot recording.                                                                                                                                                  |
| `replayCanvasQuality`                  | `'low' \| 'medium' \| 'high'` / Number | No | `0.4` | Canvas snapshot encode quality. Named presets also change sampling and automatic scheduling budgets. |
| `replayCanvasAutoInterval`             | Number                           | No       | `250`         | Per-canvas automatic snapshot target interval in milliseconds. Multiple canvases remain bounded by fair scheduling and the global capture budget. |
| `replayCanvasAutoCooldown`             | Number                           | No       | `250`         | Minimum automatic snapshot cooldown per canvas in milliseconds. |
| `replayCanvasAutoUnchangedBackoff`     | Number                           | No       | `3000`        | Time in milliseconds before unchanged lightweight signatures are revalidated with a full encode. Lightweight probes continue at a bounded, adaptive cadence during this window. |
| `replayCanvasAutoFailureBackoff`       | Number                           | No       | `5000`        | Backoff after an automatic capture failure in milliseconds. |
| `replayCanvasAutoMaxPerRun`            | Number                           | No       | `2`           | Maximum canvases processed in one automatic scheduling run. |
| `replayCanvasFlushImmediately`         | Boolean                          | No       | `manual: true` / `auto: false` | Whether an accepted canvas frame requests an immediate replay flush. |

### Canvas Replay Notes

- Canvas replay does not work by default.
- To make canvas replay actually work, all of the following must be true:
  - Session Replay is sampled in (`sessionReplaySampleRate > 0` or `sessionReplayOnErrorSampleRate` is hit)
  - `startSessionReplayRecording()` has been called
  - `replayCanvasEnabled: true` is configured
  - The target element is a `2d canvas`; WebGL/WebGL2 additionally requires
    the optional `@cloudcare/browser-rum-webgl` plugin in `auto` mode
- In `manual` mode, business code must also call `snapshotCanvas(canvas)`.
- `replayCanvasMode` controls whether canvas replay is `manual` or `auto`.
- `replayCanvasSampling` controls the recording strategy used by `auto` mode:
  - `2`: recommended starting point, safer automatic snapshot sampling
  - other positive numbers: the same automatic snapshot path; do not use this number to tune cadence
  - `'all'`: higher-fidelity auto recording
- Automatic snapshot cadence is controlled by `replayCanvasAutoInterval` and the cooldown/backoff options.
- These faster defaults apply to Canvas 2D. Unless interval/cooldown are
  explicitly configured, the WebGL addon retains a more conservative GPU
  readback cadence to avoid multiplying `readPixels` cost by default.
- `replayCanvasWorkerUrl` only affects snapshot encoding. It does not replace `workerUrl`.
- In `replayCanvasSampling: 'all'` mode, some complex scenes may still fall back to snapshot recording.
- WebGL/WebGL2 always uses the optional plugin's budgeted pixel-snapshot path;
  `'all'` only enables command capture for Canvas 2D.
- The defaults in the table apply when no `low`, `medium`, or `high` named
  quality preset is used. A named preset replaces quality, sampling, interval,
  cooldown, unchanged/failure backoff, and max-per-run together; an explicitly
  configured individual option overrides only its corresponding preset value.
  Use a numeric `replayCanvasQuality` from `0` to `1` when you only want to
  change image quality. See the [Canvas recording guide](../replay-canvas.en.md)
  for the complete preset matrix.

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
  - other positive numbers: the same automatic snapshot path
  - `'all'`: higher-fidelity auto recording

Use `replayCanvasAutoInterval` and the cooldown/backoff options to tune automatic snapshot cadence.
