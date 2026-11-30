# Guance RUM SDK Quick Start Guide

## Overview

Guance RUM SDK (Real User Monitoring) provides a powerful set of tools for monitoring and analyzing the behavior and performance of real users in web applications. This quick start guide will help you integrate the RUM SDK into your web application quickly, distinguishing between DK method integration and public DataWay integration, and detailing how to add custom data TAGs.

## Prerequisites

- **Install DataKit**: Ensure that DataKit is installed and configured to be publicly accessible (for DK method integration) .
- **Configure RUM Collector**: Follow the Guance documentation to configure the RUM collector .

## Integration Methods

### 1. DK Method Integration

- Ensure that DataKit is installed and configured to be publicly accessible.
- Obtain parameters such as `applicationId`, `env`, `version` from the Guance console Create Application.
- When integrating the SDK, configure `datakitOrigin` with the domain name or IP of DataKit.

### 2. Public OpenWay Integration

- Log in to the Guance console, go to the **Synthetic Tests** page, click on **Create Application** in the top-left corner, and obtain parameters like `applicationId`, `clientToken`, and `site`. Create Application
- Configure `site` and `clientToken` parameters, supporting SourceMap uploads via the console.
- When integrating the SDK, there's no need to configure `datakitOrigin`; the SDK will send data to the public DataWay by default.

## SDK Integration

### NPM Integration

Install and import the SDK in your front-end project:

```bash
npm install @cloudcare/browser-rum
```

Initialize the SDK in your project:

```javascript
import { datafluxRum } from '@cloudcare/browser-rum'

datafluxRum.init({
  applicationId: 'Your Application ID',
  datakitOrigin: '<DataKit Domain Name or IP>', // Required for DK method integration
  clientToken: 'clientToken', // Required for public OpenWay integration
  site: 'Public OpenWay URL', // Required for public OpenWay integration
  env: 'production',
  version: '1.0.0',
  sessionSampleRate: 100,
  sessionReplaySampleRate: 70,
  trackUserInteractions: true
  // Other optional configurations...
})

// Enable session replay recording
datafluxRum.startSessionReplayRecording()
```

### Asynchronous CDN Loading

Add the script to your HTML file:

```html
<script>
  ;(function (h, o, u, n, d) {
    h = h[d] = h[d] || {
      q: [],
      onReady: function (c) {
        h.q.push(c)
      }
    }
    ;(d = o.createElement(u)), (d.async = 1), (d.src = n)
    n = o.getElementsByTagName(u)[0]
    n.parentNode.insertBefore(d, n)
  })(
    window,
    document,
    'script',
    'https://static.guance.com/browser-sdk/v3/dataflux-rum.js',
    'DATAFLUX_RUM'
  )

  window.DATAFLUX_RUM.onReady(function () {
    window.DATAFLUX_RUM.init({
      applicationId: 'Your Application ID',
      datakitOrigin: '<DataKit Domain Name or IP>', // Required for DK method integration
      clientToken: 'clientToken', // Required for public OpenWay integration
      site: 'Public OpenWay URL', // Required for public OpenWay integration
      env: 'production',
      version: '1.0.0',
      sessionSampleRate: 100,
      sessionReplaySampleRate: 70,
      trackUserInteractions: true
      // Other configurations...
    })
    // Enable session replay recording
    window.DATAFLUX_RUM.startSessionReplayRecording()
  })
</script>
```

### Synchronous CDN Loading

Add the script to your HTML file:

```html
<script
  src="https://static.guance.com/browser-sdk/v3/dataflux-rum.js"
  type="text/javascript"
></script>
<script>
  window.DATAFLUX_RUM &&
    window.DATAFLUX_RUM.init({
      applicationId: 'Your Application ID',
      datakitOrigin: '<DataKit Domain Name or IP>', // Required for DK method integration
      clientToken: 'clientToken', // Required for public OpenWay integration
      site: 'Public OpenWay URL', // Required for public OpenWay integration
      env: 'production',
      version: '1.0.0',
      sessionSampleRate: 100,
      sessionReplaySampleRate: 70,
      trackUserInteractions: true
      // Other configurations...
    })
  // Enable session replay recording
  window.DATAFLUX_RUM && window.DATAFLUX_RUM.startSessionReplayRecording()
</script>
```

## Initialization results

RUM and RUM Slim accept initialization callbacks, including with remote configuration:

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

Remote request failures fall back to local configuration; successful initialization
reports `'fallback'` and `remoteConfigurationError`. Other states are `'disabled'`
and `'applied'`. Callbacks can run synchronously. With manual views, call
`startView()` inside the success callback if desired. `init()` returns `undefined`;
`onReady()` only indicates API availability. Success does not confirm event delivery.

See the [English reference](docs/rum/app-access.md#initialization-result) or
[中文说明](docs/rum/app-access.zh.md#initialization-result) for timing, Worker readiness,
error codes, retry behavior, and TypeScript types.

## Custom Data TAG Addition

Use the `setGlobalContextProperty` or `setGlobalContext` API to add extra TAGs to all RUM events [Add custom tag](./docs/rum/custom-sdk/add-additional-tag.md).

### Example

```javascript
// Add a single TAG using setGlobalContextProperty
window.DATAFLUX_RUM &&
  window.DATAFLUX_RUM.setGlobalContextProperty('userName', 'John Doe')

// Add multiple TAGs using setGlobalContext
window.DATAFLUX_RUM &&
  window.DATAFLUX_RUM.setGlobalContext({
    userAge: 28,
    userGender: 'Male'
  })
```

With the above code, you can add `userName`, `userAge`, and `userGender` TAGs to all RUM events.

## Tracking User Actions

### Control Whether to Enable Action Collection

Control whether to collect user click actions through the `trackUserInteractions` initialization parameter.

### Customize Action Names

- Customize Action names by adding the `data-guance-action-name` attribute or `data-custom-name` (depending on the `actionNameAttribute` configuration) to clickable elements.

### Use `addAction` API to Customize Actions

```javascript
// Synchronous CDN loading
window.DATAFLUX_RUM &&
  window.DATAFLUX_RUM.addAction('cart', {
    amount: 42,
    nb_items: 2,
    items: ['socks', 't-shirt']
  })

// Asynchronous CDN loading
window.DATAFLUX_RUM.onReady(function () {
  window.DATAFLUX_RUM.addAction('cart', {
    amount: 42,
    nb_items: 2,
    items: ['socks', 't-shirt']
  })
})

// NPM
import { datafluxRum } from '@cloudcare/browser-rum'
datafluxRum &&
  datafluxRum.addAction('cart', {
    amount: 42,
    nb_items: 2,
    items: ['socks', 't-shirt']
  })
```

## Custom Error Addition

Use the `addError` API to add custom Error Metrics data [Add custom Error](./docs/rum/custom-sdk/add-error.md).

```javascript
// Synchronous CDN loading
const error = new Error('Something wrong occurred.')
window.DATAFLUX_RUM && DATAFLUX_RUM.addError(error, { pageStatus: 'beta' })

// Asynchronous CDN loading
window.DATAFLUX_RUM.onReady(function () {
  const error = new Error('Something wrong occurred.')
  window.DATAFLUX_RUM.addError(error, { pageStatus: 'beta' })
})

// NPM
import { datafluxRum } from '@cloudcare/browser-rum'
const error = new Error('Something wrong occurred.')
datafluxRum.addError(error, { pageStatus: 'beta' })
```

## Custom User Identification

Use the `setUser` API to add identification attributes (such as ID, name, email) for the current user [Add custom user information](./docs/rum/custom-sdk/user-id.md).

```javascript
// Synchronous CDN loading
window.DATAFLUX_RUM &&
  window.DATAFLUX_RUM.setUser({
    id: '1234',
    name: 'John Doe',
    email: 'john@doe.com'
  })

// Asynchronous CDN loading
window.DATAFLUX_RUM.onReady(function () {
  window.DATAFLUX_RUM.setUser({
    id: '1234',
    name: 'John Doe',
    email: 'john@doe.com'
  })
})

// NPM
import { datafluxRum } from '@cloudcare/browser-rum'
datafluxRum.setUser({ id: '1234', name: 'John Doe', email: 'john@doe.com' })
```

## Session Replay Configuration

### Ensure SDK Version Support

Ensure that the SDK version you are using supports session replay functionality (usually versions `> 3.0.0`).

### Enable Session Replay Recording

After initializing the SDK, call the `startSessionReplayRecording()` method to enable session replay recording. You can choose to enable it under specific conditions, such as after user login [Enable session recording](./docs/replay.md).

## Important Notes

- Session replay still does not fully support elements like iframes, videos, and audio.
- 2D canvas recording is supported, but it requires explicit canvas configuration in addition to enabling Session Replay. For details, refer to [Canvas Replay Recording Guide](./docs/replay-canvas.md).
- Ensure static resources (such as fonts, images) remain accessible during replay, which may require setting up CORS policies.
- For CSS styles and mouse hover events, ensure CSS rules can be accessed via the CSSStyleSheet interface.

## Debugging and Optimization

- Use the logging and monitoring tools provided by the SDK to debug and optimize your application performance.
- Adjust parameters like `sessionSampleRate` and `sessionReplaySampleRate` based on business needs to optimize data collection.

## Local Development

### Start Demo Server

Run the local demo server:

```bash
npm run dev
```

### Exercise Initialization Callbacks

Build the production bundles before starting the demo server:

```bash
npm run build --workspace @cloudcare/browser-rum --workspace @cloudcare/browser-rum-slim
npm run dev
```

Open `http://localhost:8082/init-callbacks-smoke.html?case=remote-applied`, then run
`runInitCallbacksSmoke()` in the browser console. Add `bundle=rum-slim`, `manual=1`,
or `privacy=allow`, `privacy=mask-user-input`, or `privacy=mask` to cover variants.
Other cases include `local`, `remote-http`, `remote-invalid`, `remote-content`,
`remote-network`, `remote-timeout`, `remote-validation`, `invalid-config`,
`invalid-plugins`, `storage-unavailable`, `duplicate`, `callback-throws`, `bridge`,
`worker-error`, `worker-timeout`, and `cached-fetch` (a cached Fetch request after
the compression Worker handshake). Worker cases apply to full RUM. Reload between
cases. Local intake 204 responses only verify the demo path; CN3 persistence must
be checked separately with the corresponding run and View IDs.

### Run Unit Tests

Run the full unit test suite:

```bash
npm run test:unit
```

Run a single spec file:

```bash
npm run test:unit:file -- packages/core/src/helper/valueHistory.spec.js
```

You can also use a short file name. When the match is unique, it will be resolved automatically:

```bash
npm run test:unit:file -- valueHistory.spec.js
```

Run tests by case name with `grep`:

```bash
npm run test:unit:grep -- valueHistory
```

Combine `--spec` and `--grep` to reduce bundling scope and only execute matching cases:

```bash
npm run test:unit -- --spec packages/core/src/helper/valueHistory.spec.js --grep "should clear expired entries automatically"
```

By following these steps, you can successfully integrate the Guance RUM SDK into your web application and start collecting data and using session replay features to optimize user experience and performance.
