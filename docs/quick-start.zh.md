# RUM SDK 快速开始

## 概述

Guance RUM SDK 用于采集 Web 应用的真实用户行为、性能和错误数据。

本文档只保留最常用的接入步骤。更完整的配置说明请继续查看：

- [应用接入说明](./rum/app-access.zh.md)
- [框架插件接入说明](./rum/framework-plugins.zh.md)
- [WebSocket 长连接采集](./websocket-tracking.md)
- [Canvas 录制使用手册](./replay-canvas.md)

## NPM 接入

```bash
npm install @cloudcare/browser-rum
```

```js
import { datafluxRum } from '@cloudcare/browser-rum'

datafluxRum.init({
  applicationId: 'Your Application ID',
  clientToken: '<CLIENT_TOKEN>',
  site: '<PUBLIC_DATAWAY_URL>',
  env: 'production',
  version: '1.0.0',
  sessionSampleRate: 100,
  sessionReplaySampleRate: 70,
  trackUserInteractions: true
})

datafluxRum.startSessionReplayRecording()
```

## CDN 接入

```html
<script src="https://static.guance.com/browser-sdk/v3/dataflux-rum.js" type="text/javascript"></script>
<script>
  window.DATAFLUX_RUM &&
    window.DATAFLUX_RUM.init({
      applicationId: 'Your Application ID',
      clientToken: '<CLIENT_TOKEN>',
      site: '<PUBLIC_DATAWAY_URL>',
      env: 'production',
      version: '1.0.0',
      sessionSampleRate: 100,
      sessionReplaySampleRate: 70,
      trackUserInteractions: true
    })

  window.DATAFLUX_RUM && window.DATAFLUX_RUM.startSessionReplayRecording()
</script>
```

以上示例使用 Public DataWay，这是当前推荐的公网接入方式。如果使用 DataKit
直连，请用 `datakitOrigin: '<DATAKIT_ORIGIN>'` 替换 `site` 和
`clientToken`。两种上报地址配置不要同时使用。

## 获取初始化结果

RUM 和 RUM Slim 都支持在 `init()` 配置中传入 `onInitSuccess` 和
`onInitError`。每次初始化调用只会收到一次结果；重复调用 `init()` 会向该次调用的
`onInitError` 返回 `already_initialized`，不会替换正在初始化的回调。

```js
datafluxRum.init({
  applicationId: 'Your Application ID',
  clientToken: '<CLIENT_TOKEN>',
  site: '<PUBLIC_DATAWAY_URL>',
  remoteConfiguration: true,
  onInitSuccess(result) {
    // disabled：未启用远程配置；applied：远程配置已处理；fallback：使用本地配置降级。
    console.log('RUM 初始化成功', result.remoteConfiguration)
    if (result.remoteConfiguration === 'fallback') {
      console.log('远程配置降级原因', result.remoteConfigurationError.code)
    }
  },
  onInitError(error) {
    console.error('RUM 初始化失败', error.code, error.message)
  }
})
```

成功回调在配置校验、会话存储检查和必要的压缩 Worker 初始化完成后触发；自动视图模式
还会等待 RUM 启动完成。手动视图模式不会等待首个 `startView()`，可以在成功回调里
调用 `startView()`。成功回调不表示事件已经上传或落库，也不保证后续运行不会发生错误。

开启远程配置后，回调会等待远程请求处理完成。请求超时（10 秒）、HTTP 错误、网络错误、
取消或响应格式错误都会保留本地配置继续初始化；若初始化成功，结果为 `fallback`，
`remoteConfigurationError` 包含 `code`、`message`，HTTP 错误还包含 `status`。
`applied` 包括远程配置内容为空对象的情况。

初始化失败的 `error.code` 为 `invalid_configuration`、`invalid_plugins`、
`storage_unavailable`、`worker_initialization_failed` 或 `initialization_failed`。
重复初始化、Synthetics 接管、SDK 构造失败禁用分别返回 `already_initialized`、
`initialization_ignored`、`sdk_disabled`。回调内抛出的异常会被隔离。

`init()` 仍返回 `undefined`，不能通过 `await init()` 等待；`onReady()` 仅表示 API
已加载，`getRemoteConfiguration()` 回调仅表示远程配置已处理，都不表示初始化成功。

回调可能同步执行，包括未开启远程配置时的本地初始化和非法插件等本地拒绝场景。
完整的[回调时机、错误码、重试与手动视图示例](./rum/app-access.zh.md#initialization-result)
见应用接入文档。

## Session Replay

启用 Session Replay 至少需要两步：

1. `init()` 时配置 `sessionReplaySampleRate`
2. 初始化完成后调用 `startSessionReplayRecording()`

## Canvas 录制

如果需要 DOM 回放且无需录制 Canvas，可以选用同一 CDN 目录下的
`dataflux-rum-dom.js`，或自托管构建产物 `packages/rum/bundle/dataflux-rum-dom.js`。它使用相同的初始化 API，
保留 DOM 回放和 RUM 事件。需要 Canvas 2D 或 WebGL 回放的页面请使用完整的
`dataflux-rum.js`。每个页面只加载其中一个入口。

如果你还需要录制 `canvas`，除了开启 Session Replay，还必须显式配置：

- `replayCanvasEnabled: true`
- `replayCanvasMode`
- `auto` 模式下再显式配置 `replayCanvasSampling`

当前 `replayCanvasMode` 默认值是 `auto`。  
更完整的接入方式见 [Canvas 录制使用手册](./replay-canvas.md)。
