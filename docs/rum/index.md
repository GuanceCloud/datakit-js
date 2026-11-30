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

## Custom Data TAG Addition

Use the `setGlobalContextProperty` or `setGlobalContext` API to add extra TAGs to all RUM events [Add custom tag](./custom-sdk/add-additional-tag.md).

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

Use the `addError` API to add custom Error Metrics data [Add custom Error](./custom-sdk/add-error.md).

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

Use the `setUser` API to add identification attributes (such as ID, name, email) for the current user [Add custom user information](./custom-sdk/user-id.md).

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

## Correlating Browser Synthetic Tests

Before page scripts initialize RUM, the test runner can inject:

```js
window._GUANCE_SYNTHETICS_PUBLIC_ID = 'browser-test-id'
window._GUANCE_SYNTHETICS_RESULT_ID = 'unique-execution-result-id'
```

Both RUM and RUM Slim attach non-empty IDs as `synthetics.test_id` and
`synthetics.result_id` to collected View, Action, Resource, Error and Long Task
events, including the event passed to `beforeSend`. Transport tags are
`synthetics_test_id` and `synthetics_result_id`; `session_type` becomes `synthetics`
when either ID is present. Each ID is optional. The legacy
`_DATAFLUX_SYNTHETICS_BROWSER` session marker remains supported.

String globals take precedence over the corresponding readable cookies,
`guance-synthetics-public-id` and `guance-synthetics-result-id`. Legacy cookie names
with the shared SDK cookie suffix remain supported; the public names take precedence.
Non-string globals
fall back to cookies. An empty string global also takes precedence, but produces
no correlation field. IDs are read whenever an event is assembled; later changes
do not rewrite previously sent events. Reinject globals on each page navigation
or set cookies for the target domain. Use an isolated browser context and a unique
result ID for each execution to prevent stale correlation.

These IDs do not change sampling or start Replay. Configure `sessionSampleRate: 100`
for full collection during a test. Replay continues to follow its existing sampling
and recording configuration and is linked through `session_id` and `view_id`.
The synthetic-test platform must store and use the same task and result IDs.

## Runtime Session Control

Calling `startSession()` immediately ends the current session and creates a new
one without waiting for user activity. It can also override the runtime session
sample rate used by the new session and subsequent automatic renewals:

```javascript
datafluxRum.startSession({
  sessionSampleRate: 100
})
```

To immediately collect and record a session that was not selected by sampling,
use:

```javascript
datafluxRum.startSessionReplayRecording({ force: true })
```

Forced sessions receive a `session_id` and are marked with
`session.is_forced_session: true`.
You can also call `setForcedSession()` to force tracking of the current session,
preserving its ID while it remains active. Every call immediately sends the
latest version of the current View, including its user, global context and View
context, even when the session is already forced. The active View ID is preserved.
Set the required context before calling this method. Each call requests one
immediate send through `beforeSend` and the usual transport limits; there is no need to
call it after every context change.

```js
datafluxRum.setUser({ id: userId })
datafluxRum.setGlobalContextProperty('vip_force_replay', true)
datafluxRum.setForcedSession()
```

Forced sessions send RUM and Replay
without waiting for an error, including any existing error-only replay buffer.
This method does not itself request recording; use
`startSessionReplayRecording({ force: true })` to start recording.
Calling `setForcedSession()` alone does not change sampling configuration for
subsequent sessions.

## Session Replay Configuration

### Ensure SDK Version Support

Ensure that the SDK version you are using supports session replay functionality (usually versions `> 3.0.0`).

### Enable Session Replay Recording

After initializing the SDK, call the `startSessionReplayRecording()` method to enable session replay recording. You can choose to enable it under specific conditions, such as after user login [Enable session recording](../replay.md).

## Important Notes

- Session replay still does not fully support elements like iframes, videos, and audio.
- 2D canvas recording requires more than just turning on Session Replay. To make it work, you should explicitly configure:
  - `sessionReplaySampleRate`
  - `replayCanvasEnabled: true`
  - `replayCanvasMode`
  - and in `auto` mode, also explicitly configure `replayCanvasSampling`
- The current default `replayCanvasMode` is `auto`.
- For the full canvas setup, refer to [Canvas Replay Recording Guide](../replay-canvas.md).
- If you need to attach custom business fields to auto-collected `resource` events, refer to [Resource Hook Guide](../resource-hook.md).
- Ensure static resources (such as fonts, images) remain accessible during replay, which may require setting up CORS policies.
- For CSS styles and mouse hover events, ensure CSS rules can be accessed via the CSSStyleSheet interface.

## Debugging and Optimization

- Use the logging and monitoring tools provided by the SDK to debug and optimize your application performance.
- Adjust parameters like `sessionSampleRate` and `sessionReplaySampleRate` based on business needs to optimize data collection.

By following these steps, you can successfully integrate the Guance RUM SDK into your web application and start collecting data and using session replay features to optimize user experience and performance.
