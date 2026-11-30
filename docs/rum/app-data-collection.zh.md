# Web 应用数据采集

## 数据类型

Guance RUM 主要包含 6 类数据：

| 类型 | 说明 |
| --- | --- |
| `session` | 会话级信息，关联当前会话下的页面、资源、操作、错误和长任务。 |
| `view` | 页面访问记录，同一页面停留期间采集到的资源、长任务、错误和操作会关联到对应 `view_id`。 |
| `resource` | 页面加载的静态资源与网络资源信息。 |
| `error` | 浏览器端捕获到的各类前端错误。 |
| `long_task` | 主线程阻塞超过 50ms 的长任务。 |
| `action` | 用户交互行为记录。 |

## 全局属性

### SDK 属性

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `sdk_name` | string | SDK 名称，例如 `df_web_rum_sdk`。 |
| `sdk_version` | string | SDK 版本。 |

### 应用属性

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `app_id` | string | 应用唯一标识，创建应用时生成。 |
| `env` | string | 环境，例如 `prod`、`gray`、`pre`、`common`、`local`。 |
| `version` | string | 版本号。 |
| `service` | string | 服务名。 |

### 用户与会话属性

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `userid` | string | 默认使用 Cookie 生成；也可以通过自定义用户标识覆盖。 |
| `session_id` | string | 会话 ID。15 分钟无活动视为会话结束。 |
| `session_type` | string | 会话类型，例如 `user` 或 `synthetics`。 |
| `synthetics_test_id` | string | 浏览器拨测任务 ID；有有效标识时随 RUM 事件上传。 |
| `synthetics_result_id` | string | 本次浏览器拨测执行结果 ID，用于关联单次拨测结果。 |
| `is_signin` | boolean | 是否为已登录用户。 |

### 设备与网络属性

常见字段包括：

- `os`
- `os_version`
- `browser`
- `browser_version`
- `screen_size`
- `network_type`
- `country`
- `province`
- `city`

这些字段会随着浏览器能力和部署环境不同而有所差异。

在浏览器提供 User-Agent Client Hints 时，SDK 会通过 `platformVersion` 区分
Windows 10 与 Windows 11。对于不支持该能力、拒绝返回高熵值或查询超时的浏览器，
SDK 继续使用 `navigator.userAgent`；由于 Windows 11 的传统 User-Agent 仍报告
`Windows NT 10.0`，此时无法区分 Windows 10 与 Windows 11。

## Fetch 资源耗时

SDK 在 Fetch Promise 兑现或拒绝时通知请求完成。浏览器提供 Resource Timing 后，SDK 将下载耗时、大小和网络阶段与同一次请求的状态码、方法和链路标识一起上报。业务可以按自己的节奏读取或取消响应体。

| `resource_duration_source` | `duration` 的含义 |
| --- | --- |
| `resource_timing` | 浏览器测得的资源加载耗时，单位为纳秒。 |
| `fetch_settled` | 从调用 Fetch 到 Promise 兑现或拒绝的耗时，单位为纳秒。 |

每次 Fetch 最多生成一条 Resource。合成响应和持续推送的 `text/event-stream` 可以直接上报请求信息。以 `fetch_settled` 上报后，后续读完或取消响应体不会再次上报。同 URL 并发且计时精度无法区分时，SDK 保留各自的请求信息。浏览器提供的各网络阶段和字节数独立上报。例如缓存命中时，已知的传输大小可以是 0；跨域权限受限或没有可匹配的 Timing 时，未知的大小和阶段耗时留空。SDK 最多跟踪 1,000 条待匹配请求。正数 `Content-Length` 的响应最多等候 5 分钟，其他响应最多等候 30 秒。页面退出、会话结束或达到容量上限时，SDK 用已有信息结算已返回的请求。

## 使用建议

- 业务侧做筛选和告警时，优先结合 `app_id`、`env`、`service`、`version` 这组字段。
- 用户分析建议结合 `userid`、`session_id`、`view_id` 观察。
- 对性能与异常做横向对比时，应尽量按浏览器、系统、地域分组。
