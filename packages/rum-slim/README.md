# @cloudcare/browser-rum-slim

Slim Guance Browser SDK RUM package.

This package shares the core RUM implementation with `@cloudcare/browser-rum`, but excludes Session Replay controls and the `compressIntakeRequests` deflate worker path to reduce browser bundle size.

```js
import { datafluxRum } from '@cloudcare/browser-rum-slim'

datafluxRum.init({
  applicationId: '<APPLICATION_ID>',
  datakitOrigin: 'https://datakit.example.com'
})
```

## Initialization results

Slim supports the same `onInitSuccess` and `onInitError` configuration callbacks
as full RUM, including asynchronous remote configuration:

```js
datafluxRum.init({
  applicationId: '<APPLICATION_ID>',
  datakitOrigin: 'https://datakit.example.com',
  remoteConfiguration: true,
  trackViewsManually: true,
  onInitSuccess(result) {
    console.log('Slim is ready', result.remoteConfiguration)
    datafluxRum.startView({ name: 'Home' })
  },
  onInitError(error) {
    console.error(error.code, error.message)
  }
})
```

`remoteConfiguration` is `'disabled'`, `'applied'`, or `'fallback'`. Fallback means
the remote request failed and local settings were used; details are available in
`remoteConfigurationError`. The request timeout is 10 seconds. Slim does not wait
for a compression Worker. Callbacks may run synchronously, and `init()` still
returns `undefined`. Success does not confirm event delivery.

See [callback timing, error codes, and retry behavior](../../docs/rum/app-access.md#initialization-result).
The package exports `RumInitResult`, `RumInitError`, and `RumRemoteConfigurationError` types.

