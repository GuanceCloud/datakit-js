# @cloudcare/browser-rum 中文说明

## 基础接入

最小初始化示例：

```js
import { datafluxRum } from '@cloudcare/browser-rum'

datafluxRum.init({
  applicationId: 'Your Application ID',
  datakitOrigin: '<DataKit Domain Name or IP>',
  env: 'production',
  version: '1.0.0',
  sessionSampleRate: 100,
  sessionReplaySampleRate: 70,
  trackUserInteractions: true
})

datafluxRum.startSessionReplayRecording()
```

## 初始化结果

在 `init()` 中配置 `onInitSuccess` 和 `onInitError`，即可获取初始化结果，
`remoteConfiguration: true` 时也适用：

```js
datafluxRum.init({
  applicationId: '<APPLICATION_ID>',
  datakitOrigin: 'https://datakit.example.com',
  remoteConfiguration: true,
  onInitSuccess(result) {
    console.log('RUM 已就绪', result.remoteConfiguration)
  },
  onInitError(error) {
    console.error(error.code, error.message)
  }
})
```

成功回调等待远程配置、参数校验、会话存储检查和必要的压缩 Worker 握手完成。
远程请求失败会继续使用本地配置，成功结果为 `fallback`，原因见
`remoteConfigurationError`；其他结果为 `disabled` 或 `applied`。
回调可能同步触发，手动视图模式可在成功回调里调用 `startView()`。
`init()` 仍返回 `undefined`，`onReady()` 只表示 API 已加载；初始化成功不代表
数据已送达或 Replay 已启动。

完整的[回调时机、错误码与重试说明](../../docs/rum/app-access.zh.md#initialization-result)
见应用接入文档。TypeScript 可导入 `RumInitResult`、`RumInitError`、
`RumRemoteConfigurationError` 类型。

## 访客标识请求头

可以为命中的 XHR 和 Fetch 请求注入稳定、匿名且独立于链路追踪的访客标识，
同时将相同值写入 RUM 事件的 `context.visitor_id`：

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

- `header` 必须为合法的小写可写请求头，不能使用鉴权、CSRF、签名、链路追踪请求头或 SDK 资源关联头 `x-rum-resource-id`。
- `match` 支持 URL 前缀字符串、`RegExp` 和 `(url) => boolean` 函数；字符串只会在其声明的同一 Origin 内命中，不会匹配名称前缀相同的其他域名。
- 未命中 `match` 的请求保留原有请求头，包括 `injectTraceHeader` 提供的头。
- `context.visitor_id` 由 SDK 管理，全局、View 和事件自定义上下文中的同名字段不会覆盖它；匹配的 Resource 事件保留请求发起时的 ID。`beforeSend` 仍可修改或删除上下文字段。
- 默认有效期为 24 小时；优先持久化到 `localStorage`，不可用时依次降级到
  `sessionStorage` 和当前页面内存，降级后也不会按请求重新生成；存在多级有效记录时使用最新记录，避免刷新后恢复轮转前的旧值。
- 用户成功退出登录或切换账户后调用 `datafluxRum.resetVisitorId()`；不要在 401、未认证请求等可能重复触发的失败分支调用，否则会持续换桶并绕过限流。
- 跨域请求会触发 CORS 预检，服务端必须允许该自定义请求头。
- 访客标识只能用于限流分桶和可观测性关联，不能用于鉴权、租户隔离或审计。
- 访客标识可被客户端伪造，限流处罚时间应保持较短，避免攻击者冒用其他访客 ID
  造成长时间误封。

### WebView 与 App 统一

开启 `visitorId.enabled` 后，若当前域名允许使用观测云 bridge，SDK 优先读取
`window.FTWebViewJavascriptBridge.getVisitorid()` 的同步返回值，原样用于请求头和
`context.visitor_id`。需使用包含该接口的移动 SDK 版本，返回当前原生 ID（1–256 个非空白可打印
ASCII 字符）；仅接入旧版 App SDK 不代表已有此能力。

App ID 不写入 Web 存储，不受 Web `ttlHours` 影响；此时 Web `resetVisitorId()` 无操作，
退出或切换账户后应由 App 统一轮转。SDK 每次读取最新原生 ID，在途 Resource 仍保留
请求发起时的 ID。无方法、未就绪、返回非法值、读取异常或域名未获准时自动回退到上述
Web 生成逻辑；bridge 后续可用时自动采用 App ID。异步消息桥需先将原生 ID 同步到 JS
缓存，再由该方法同步返回，不能直接返回 Promise。

## Session Replay

启用 Session Replay 至少需要：

1. 在 `init()` 时配置 `sessionReplaySampleRate`
2. 初始化完成后调用 `startSessionReplayRecording()`

如果不调用 `startSessionReplayRecording()`，Replay 不会开始。

## Canvas 录制相关配置

如果你只关心 canvas 录制，这几个参数最重要：

| 参数 | 默认值 | 说明 |
| --- | --- | --- |
| `replayCanvasEnabled` | `false` | canvas 录制总开关。不设为 `true` 就不会录制 canvas。 |
| `replayCanvasMode` | `auto` | `manual` 或 `auto`。`manual` 需要主动调用 `snapshotCanvas(canvas)`。 |
| `replayCanvasSampling` | `2` | 仅在 `auto` 模式下生效。填 `2`：推荐起始值，自动 snapshot 更稳。数值表示使用 snapshot sampling；采集节奏由 `replayCanvasAutoInterval` 和 cooldown/backoff 配置控制。填 `'all'`：更高还原度的自动录制，复杂场景下仍可能回退为 snapshot。建议显式配置。 |
| `replayCanvasQuality` | `0.4` | Canvas snapshot 编码质量。`low`、`medium`、`high` 字符串预设还会一起调整 sampling 和自动调度预算；只改图片质量时请传 `0` 到 `1` 的数字。 |
| `replayCanvasWorkerUrl` |  | canvas snapshot 编码专用 worker 地址，只影响 canvas 编码，不替代原 `workerUrl`。 |

未使用字符串预设时，自动调度基线为：每个 canvas 的目标 interval `250 ms`、
cooldown `250 ms`、unchanged 完整编码校验窗口 `3000 ms`、failure backoff `5000 ms`、
每轮最多 `2` 个 canvas。多 canvas 会公平轮转，并受全局采集预算限制，因此实际
频率可能低于目标 interval。校验窗口内，未变化的 Canvas 2D 仍会以逐步退避且有界
的轻量探测发现后续变化，不会暂停采集 `3000 ms`。显式单项配置会覆盖字符串预设里的对应值；完整 preset 矩阵见
[Canvas 录制使用手册](../../docs/replay-canvas.md)。`replayCanvasFlushImmediately`
在 `manual` 模式默认 `true`，在 `auto` 模式默认 `false`。

以上高频基线用于 Canvas 2D。WebGL 插件未显式配置 interval/cooldown 时继续采用
更保守的 GPU 读回节奏；显式配置才会分别覆盖。详见 Canvas 录制使用手册。

## 实际上应视为必填的项

- `sessionReplaySampleRate`
- `replayCanvasEnabled: true`
- `replayCanvasMode`

如果是 `auto` 模式，还应显式配置：

- `replayCanvasSampling`
  - `2`：推荐默认值
  - 数值：使用 snapshot sampling；频率由 auto interval 和
    cooldown/backoff 配置控制
  - `'all'`：更高还原度的自动录制
- WebGL/WebGL2 不包含在本主包中。需要时额外安装
  `@cloudcare/browser-rum-webgl`，并在 `plugins` 中注册
  `webglReplayPlugin()`；它在 `auto` 模式下使用绘制驱动且受预算控制的像素快照。

## 推荐最小配置

### 手动录制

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

### 自动 snapshot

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

### 自动高还原度录制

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

## 更多说明

- [应用接入说明](../../docs/rum/app-access.zh.md)
- [Canvas 录制使用手册](../../docs/replay-canvas.md)
