# Guance RUM SDK 接入指南

## 基础接入

最小初始化示例：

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

## 关键说明

- Public DataWay 使用 `site + clientToken`，这是当前主要接入方式
- DataKit 直连改用 `datakitOrigin`；不要和 `site + clientToken` 同时配置
- `sessionReplaySampleRate` 控制 Session Replay 采样率
- `startSessionReplayRecording()` 必须显式调用
- 如果不调用 `startSessionReplayRecording()`，Replay 不会开始

## 关联浏览器拨测

拨测执行器可以在页面脚本运行前注入以下非空字符串，完整 RUM 和 RUM Slim 均支持：

```js
window._GUANCE_SYNTHETICS_PUBLIC_ID = 'browser-test-id'
window._GUANCE_SYNTHETICS_RESULT_ID = 'unique-execution-result-id'
// 接下来加载并初始化 RUM SDK。
```

SDK 为采集到的 View、Action、Resource、Error 和 Long Task 附加
`synthetics.test_id`、`synthetics.result_id`（可在 `beforeSend` 中读取）。
实际上传字段为 `synthetics_test_id`、`synthetics_result_id`，且 `session_type` 为 `synthetics`。
只提供一个 ID 时，仅上传该字段；两个 ID 都未提供时不增加关联字段。
旧的 `_DATAFLUX_SYNTHETICS_BROWSER` 会话标记继续生效。

每个标识优先读取字符串全局变量，否则分别回退到当前页面可读取的
`guance-synthetics-public-id`、`guance-synthetics-result-id` Cookie。
同时兼容旧版共享 Cookie 工具添加后缀的名称；两者并存时，优先使用上述无后缀名称。
空字符串全局变量仍优先于 Cookie，但不生成关联字段；数字、对象等不会被转成 ID。
SDK 每次组装事件时重新读取标识，后注入或更新只影响后续组装的事件，不回写已经发送的数据。
跨页面导航时，执行器需要重新注入变量，或按目标域设置 Cookie。
每次拨测应使用独立浏览器上下文，并为执行结果生成唯一 ID，避免复用上一次拨测的标识。

这些标识不改变采样率，也不自动启动 Replay。需要完整采集时，在拨测使用的 RUM
初始化配置中设置 `sessionSampleRate: 100`；Replay 仍按其采样和启动配置执行，
通过已有的 `session_id`、`view_id` 关联。拨测平台需要保存并使用相同的任务和执行结果 ID。

## 运行时会话控制

调用 `startSession()` 会立即结束当前会话并创建新会话，不需要等待下一次用户交互。可以同时覆盖运行时会话采样率；该采样率也会用于后续自动续会：

```js
datafluxRum.startSession({
  sessionSampleRate: 100
})
```

当当前会话未命中采样，但需要立即采集并录制 Replay 时，可以使用：

```js
datafluxRum.startSessionReplayRecording({ force: true })
```

强制会话会生成 `session_id`，并通过 `session.is_forced_session: true` 标记。
`setForcedSession()` 也可单独用于强制采集当前会话；它会保留当前有效会话的 ID。
每次调用都会立即发送当前 View 的最新版本，包含调用前设置的 User、全局 Context 和 View Context；已经 forced 的会话也会发送，当前有效 View 的 ID 保持不变。
请先设置所需上下文，再调用此方法。每次调用都会请求一次即时发送，仍经过现有 `beforeSend` 处理和传输机制，不必在每次修改上下文后都调用。

```js
datafluxRum.setUser({ id: userId })
datafluxRum.setGlobalContextProperty('vip_force_replay', true)
datafluxRum.setForcedSession()
```

强制会话不再等待错误发生才上报 RUM 或 Replay，已经缓存的错误采样 Replay 也会解除缓冲限制并发送。
该方法不会单独创建录制意图；需要开始录制时，使用上面的 `startSessionReplayRecording({ force: true })`。
单独调用 `setForcedSession()` 不会修改后续会话的采样配置。

## Canvas 录制

如果要启用 canvas 录制，除了 Session Replay，本质上还要再配置：

- `replayCanvasEnabled: true`
- `replayCanvasMode`
- `auto` 模式下建议显式配置 `replayCanvasSampling`

当前 `replayCanvasMode` 默认值是 `auto`。

详细说明见：

- [应用接入说明](./app-access.zh.md)
- [Electron 应用接入说明](./electron-access.zh.md)
- [框架插件接入说明](./framework-plugins.zh.md)
- [React 插件接入说明](./framework-react.zh.md)
- [Vue 插件接入说明](./framework-vue.zh.md)
- [Angular 插件接入说明](./framework-angular.zh.md)
- [Next.js 插件接入说明](./framework-nextjs.zh.md)
- [Nuxt 插件接入说明](./framework-nuxt.zh.md)
- [WebSocket 长连接采集](../websocket-tracking.md)
- [Canvas 录制使用手册](../replay-canvas.md)
