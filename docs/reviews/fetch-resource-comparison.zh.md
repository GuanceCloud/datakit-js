# 同一笔 Fetch 的 RUM 上报对照

在 Chrome 157.0.8103.79 的两个独立浏览器上下文中，分别加载 `dev` 的 `ade336c` 和 `codex/fetch-response-timing` 的 RUM Slim 生产包。两个页面使用相同的应用、服务、视图、采样率、追踪配置和资源自定义上下文，向同一个本地服务各发送一次请求。

## 真实网络请求

- 方法和地址为 `POST http://127.0.0.1:58462/orders/42?currency=CNY&part=1`，请求头 `Content-Type: application/json`，业务请求体为 `{"sku":"SDK-42","quantity":2}`。
- 服务端核对两次请求的方法、地址、业务请求体和 Content-Type。它返回相同的 HTTP 201、gzip 响应头和两段响应字节，间隔约 120 ms。业务端读到的 4124 字节正文 SHA-256 均为 `db6e5a441031e5dc8240cda2ba6fcf2a70e8b15a9657dbfda7315508c9aaf050`。
- 两次各上传一条 Resource。计数范围是 intake JSON 的 `tags` 和 `fields`，外层 `measurement`、`time` 单独比较。36 个标签全部保留，字段由 30 个增至 31 个。旧版的 66 项中，53 项值相同，13 项随请求实例或实测耗时变化。新增一项 `resource_duration_source`。

| 上传项 | 修改前 | 修改后 |
| --- | --- | --- |
| `resource_duration_source` | `缺省` | `resource_timing` |
| `resource_size` | `4124` | `4124` |
| `resource_encode_size` | `70` | `70` |
| `resource_decode_size` | `4124` | `4124` |
| `resource_transfer_size` | `370` | `370` |
| `resource_protocol` | `http/1.1` | `http/1.1` |
| `resource_delivery_type` | `other` | `other` |
| `resource_render_blocking_status` | `non-blocking` | `non-blocking` |
| `duration` | `121900000` | `122300000` |
| `resource_ttfb` | `500000` | `600000` |
| `resource_first_byte` | `500000` | `600000` |
| `resource_trans` | `121000000` | `121400000` |
| `resource_first_byte_time` | `{"duration":500000,"start":400000}` | `{"duration":600000,"start":300000}` |
| `resource_download_time` | `{"duration":121000000,"start":900000}` | `{"duration":121400000,"start":900000}` |

上表耗时单位为 ns，大小单位为 B，阶段对象中的 `start` 是相对资源起点的偏移。两次 `duration` 各自与 Chrome 的原生记录一致。本地 HTTP 请求复用了连接，Chrome 在这两个样本中均未单列 DNS 或 TCP，且该请求没有 TLS 和重定向阶段。

`resource_method=POST`、`resource_status=201`、`resource_status_group=2xx`、完整 URL、路径分组、查询参数、自定义字段 `fixture=order-42`、应用、采样和设备字段均一致。独立浏览器上下文产生各自的 `userid`、`visitor_id`、`session_id`、`view_id`。每笔请求各有自己的 `resource_id`、`trace_id`、`span_id` 和外层事件时间。完整 JSON 列在文末。

## 用相同 Timing 核对可选字段

第二组仍然发出相同的 HTTP 请求，测试在 Chrome 的 Resource Timing 接口注入相同的相对时间、协议标志和缓存字节数。该组用于验证字段映射，阶段值由测试给定。两版均保留了 36 个标签和原有 38 个字段，修复版多出耗时来源。全部资源指标逐值相同。两个页面的 `visitor_id` 和时钟修正字段 `drift` 各自取值。

| 字段 | 修改前 | 修改后 |
| --- | --- | --- |
| `duration` | `80000000` | `80000000` |
| `resource_dns` | `3000000` | `3000000` |
| `resource_tcp` | `7000000` | `7000000` |
| `resource_ssl` | `6000000` | `6000000` |
| `resource_redirect` | `2000000` | `2000000` |
| `resource_ttfb` | `10000000` | `10000000` |
| `resource_trans` | `50000000` | `50000000` |
| `resource_dns_time` | `{"duration":3000000,"start":4000000}` | `{"duration":3000000,"start":4000000}` |
| `resource_connect_time` | `{"duration":7000000,"start":8000000}` | `{"duration":7000000,"start":8000000}` |
| `resource_ssl_time` | `{"duration":6000000,"start":9000000}` | `{"duration":6000000,"start":9000000}` |
| `resource_redirect_time` | `{"duration":2000000,"start":1000000}` | `{"duration":2000000,"start":1000000}` |
| `resource_transfer_size` | `0` | `0` |

## 缺少可匹配 Timing 的请求

第三组使用默认的行协议上传，旧版的查找接口对这两个 URL 返回空数组，修复版在缺少 Resource Timing API 的环境中运行。有限响应用约 250 ms 返回 `ab`，推送响应在返回响应头并发出第一条消息后保持打开，测试在 500 ms 后调用 `abort()`。两版都收到相同的 HTTP 200、相同的有限响应正文或推送首条消息。

| 请求 | 修改前 | 修改后 |
| --- | --- | --- |
| 有限分块响应 | 252 ms，正文结束后生成事件 | 0.9 ms，正文结束前已生成事件 |
| 持续推送 | 502 ms，取消后才生成事件 | 1 ms，流打开时已生成事件 |

修复版这两行均带 `resource_duration_source=fetch_settled`，记录从 Fetch 调用到 Promise 兑现的时间。这四次 Fetch 各有一条 Resource，四个不同的资源 ID；SSE 关闭后没有第二条记录。四条记录均没有浏览器实测的大小和下载阶段。统计完整下载耗时时可筛选 `resource_duration_source=resource_timing`。如果在结算后才出现可用 Timing，该事件仍保留当时已知的字段。已返回请求最多等候 30 秒，正数 `Content-Length` 的响应最多等候 5 分钟；页面退出、会话结束或达到 1,000 条待匹配上限可能提前结算。

## 推送流正常关闭后会再上报吗

另用支持完整 Resource Timing 的 Chrome 发起 SSE 请求。服务端发送两条消息，约 550 ms 后正常关闭。浏览器读取全部 26 B，拿到原生 Timing，再触发页面退出。表中是同一笔 Fetch 的累计 Resource 条数。

| 观察时刻 | 修改前 | 修改后 |
| --- | ---: | ---: |
| 收到响应头，流仍打开 | 0 | 1 |
| 读完两条消息，浏览器已有 Resource Timing | 1 | 1 |
| 页面退出并刷新上传队列 | 1 | 1 |

旧版上报 `duration=551000000` ns 和 `resource_size=26` B。修复版在流打开时上报 `duration=800000` ns、`resource_duration_source=fetch_settled`，那时最终大小及下载阶段未知。随后浏览器测得完整连接耗时约 552.4 ms，SDK 没有补发或改写这条事件。CN3 在服务 `fetch-sse-eof-ab-mwongbbs` 中查回两条记录，修改前后各一条。

## CN3 核验

- 真实样本的应用是 `test_dcl`，服务是 `fetch-field-ab-mwoncftj`，首条样本时间为 `2026-11-20T15:17:25.391+08:00`。修改前后对应的 `resource_id` 分别为 `6ee3fa4b-1695-4f70-adcc-3ee6e8d02bd8` 和 `cb329ba5-14ac-4761-9b61-6ef96cb5074c`。
- 两个包含样本的 intake 请求均返回 HTTP 200。按两个 ID 查回 Resource，浏览器原始事件的每一个字段名都能在查询结果中找到。普通请求与固定 Timing 两组中，除 `source` 外，其余上传的标签和字段值均与 CN3 逐项一致。两版上传的 `tags.source` 都是 `browser`，CN3 的 RUM 查询列 `source` 都返回 `resource`。
- 固定 Timing 的服务为 `fetch-fixed-ab-mwoncftn`。行协议边界用例的服务为 `fetch-edges-ab-mwoncfun`，四条记录的 ID、方法、状态、耗时和耗时来源均已核对。

```text
R::resource:(resource_id, resource_method, resource_status, duration, resource_duration_source, resource_size, resource_encode_size, resource_decode_size, resource_transfer_size, trace_id, span_id, visitor_id, fixture) { service = "fetch-field-ab-mwoncftj" AND resource_url_path = "/orders/42" }
```

## 覆盖范围

- Chrome 全量单元测试通过 2,528 项。固定字段集同时断言 JSON 和行协议，覆盖完整、字段缺省、抛错、缺少 `toJSON` 四种序列化；另验证乱序并发、迟到 Timing、同起点歧义、取消、超时、退出和容量上限。
- 在 Chrome 中将同一 URL 的两个请求起点设为同一时刻。首个 GET 完成后，POST 在下载期间触发页面退出。CN3 服务 `fetch-review-clock-mwonoigc` 查回两条记录，GET 上报 `resource_timing` 和 257 B，POST 上报 `fetch_settled`，大小留空。业务分别读回 257 B 和 4,097 B。
- 生产包和本地 demo 在 Full、DOM、Slim、仅有 Timing 缓冲区、缺少 Timing API 五种配置共核对 67 条 CN3 Resource。覆盖 16 MiB 慢消费者、超过 30 秒的有限下载、SSE、空响应、跨域限制、opaque、重定向、HTTP 错误、自定义上下文及同 URL 并发。30 种 Map、SDK、隐私设置组合通过浏览器测试。
- 对 16 MiB 可计数响应流，业务开始读取前，关闭采集、旧版、修复版分别拉取 64 KiB、16 MiB、64 KiB。三个配置下业务均读回完整的 16 MiB，逐字节校验相同。

## Datadog 对照范围

对照版本为 `8b883cfc`。Fetch 拦截器按订阅方的正文需求决定是否读取克隆，普通 RUM 计时走忽略正文路径，显式 GraphQL 响应错误采集可以请求正文。请求层记录方法、状态和追踪上下文，资源层观察浏览器 Timing，处理回调乱序并匹配请求，再组装字节数、协议和网络分段。Guance 额外保留无法获得 Timing 时的请求记录和耗时来源。[Fetch 拦截](https://github.com/DataDog/browser-sdk/blob/8b883cfc18265c318e3e8fe0e293008ec41eb81e/packages/browser-core/src/browser/fetchObservable.ts) · [请求采集](https://github.com/DataDog/browser-sdk/blob/8b883cfc18265c318e3e8fe0e293008ec41eb81e/packages/browser-rum-core/src/domain/requestCollection.ts) · [请求匹配](https://github.com/DataDog/browser-sdk/blob/8b883cfc18265c318e3e8fe0e293008ec41eb81e/packages/browser-rum-core/src/domain/resource/requestRegistry.ts) · [事件组装](https://github.com/DataDog/browser-sdk/blob/8b883cfc18265c318e3e8fe0e293008ec41eb81e/packages/browser-rum-core/src/domain/resource/resourceCollection.ts) · [资源指标](https://github.com/DataDog/browser-sdk/blob/8b883cfc18265c318e3e8fe0e293008ec41eb81e/packages/browser-rum-core/src/domain/resource/resourceUtils.ts)

## 实际上传的完整 Resource JSON

以下两个对象直接取自各自收到 HTTP 200 的 intake 请求体，保留了原始数据类型。嵌套的阶段对象按 SDK 上传格式保留为 JSON 字符串。

<details>
<summary>修改前 · dev ade336c</summary>

```json
{
  "tags": {
    "sdk_name": "df_web_rum_sdk",
    "sdk_version": "3.3.24",
    "app_id": "test_dcl",
    "env": "cn3-demo",
    "service": "fetch-field-ab-mwoncftj",
    "version": "3.3.7-dev",
    "source": "browser",
    "userid": "cc0fa59c-5fb4-4d03-9c9a-ba3e131790d4",
    "session_id": "2a502dba-92fc-4eec-adf0-73c76b72c22c",
    "session_type": "user",
    "is_signin": "F",
    "os": "Mac OS",
    "os_version": "10.15.7",
    "os_version_major": "10",
    "browser": "Chrome",
    "browser_version": "157.0.0.0",
    "browser_version_major": "157",
    "screen_size": "1280*720",
    "network_type": "wifi",
    "time_zone": "Asia/Shanghai",
    "device": "PC",
    "user_agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) HeadlessChrome/157.0.0.0 Safari/537.36",
    "view_id": "2fc3525c-6793-4036-876b-0777170c1039",
    "view_referrer": "http://127.0.0.1:58462/compare.html",
    "view_url": "http://127.0.0.1:58462/compare.html",
    "view_host": "127.0.0.1:58462",
    "view_path": "/compare.html",
    "view_name": "fetch-field-comparison",
    "view_path_group": "/compare.html",
    "view_path_name": "/compare.html",
    "trace_id": "8883583380645139059",
    "span_id": "4515788463915212435",
    "resource_id": "6ee3fa4b-1695-4f70-adcc-3ee6e8d02bd8",
    "resource_status": "201",
    "resource_status_group": "2xx",
    "resource_method": "POST"
  },
  "fields": {
    "view_url_query": "{}",
    "display": "{\"viewport\":{\"width\":1280,\"height\":720}}",
    "is_login": false,
    "session_sample_rate": 100,
    "session_replay_sample_rate": 0,
    "session_on_error_sample_rate": 0,
    "session_replay_on_error_sample_rate": 0,
    "drift": 0,
    "duration": 121900000,
    "resource_size": 4124,
    "resource_url": "http://127.0.0.1:58462/orders/42?currency=CNY&part=1",
    "resource_url_host": "127.0.0.1",
    "resource_url_path": "/orders/42",
    "resource_url_path_group": "/orders/?",
    "resource_url_query": "{\"currency\":\"CNY\",\"part\":\"1\"}",
    "resource_delivery_type": "other",
    "resource_type": "fetch",
    "resource_protocol": "http/1.1",
    "resource_encode_size": 70,
    "resource_decode_size": 4124,
    "resource_transfer_size": 370,
    "resource_render_blocking_status": "non-blocking",
    "resource_ttfb": 500000,
    "resource_trans": 121000000,
    "resource_first_byte": 500000,
    "resource_download_time": "{\"duration\":121000000,\"start\":900000}",
    "resource_first_byte_time": "{\"duration\":500000,\"start\":400000}",
    "visitor_id": "p39c243bb799ece8bd0f132b7408e1343",
    "fixture": "order-42",
    "custom_keys": "[\"visitor_id\",\"fixture\"]"
  },
  "measurement": "resource",
  "time": 1795159045391
}
```

</details>

<details>
<summary>修改后 · codex/fetch-response-timing</summary>

```json
{
  "tags": {
    "sdk_name": "df_web_rum_sdk",
    "sdk_version": "3.3.24",
    "app_id": "test_dcl",
    "env": "cn3-demo",
    "service": "fetch-field-ab-mwoncftj",
    "version": "3.3.7-dev",
    "source": "browser",
    "userid": "bcb293c2-e4b0-4c83-84c4-b7d05eb256a2",
    "session_id": "a4f1cedd-85fd-4fa0-9e4a-41d9d47c2a1a",
    "session_type": "user",
    "is_signin": "F",
    "os": "Mac OS",
    "os_version": "10.15.7",
    "os_version_major": "10",
    "browser": "Chrome",
    "browser_version": "157.0.0.0",
    "browser_version_major": "157",
    "screen_size": "1280*720",
    "network_type": "wifi",
    "time_zone": "Asia/Shanghai",
    "device": "PC",
    "user_agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) HeadlessChrome/157.0.0.0 Safari/537.36",
    "view_id": "36f66d67-0058-4504-bafc-c83c9151cbaa",
    "view_referrer": "http://127.0.0.1:58462/compare.html",
    "view_url": "http://127.0.0.1:58462/compare.html",
    "view_host": "127.0.0.1:58462",
    "view_path": "/compare.html",
    "view_name": "fetch-field-comparison",
    "view_path_group": "/compare.html",
    "view_path_name": "/compare.html",
    "trace_id": "5377100163396966776",
    "span_id": "8914271917518576024",
    "resource_id": "cb329ba5-14ac-4761-9b61-6ef96cb5074c",
    "resource_status": "201",
    "resource_status_group": "2xx",
    "resource_method": "POST"
  },
  "fields": {
    "view_url_query": "{}",
    "display": "{\"viewport\":{\"width\":1280,\"height\":720}}",
    "is_login": false,
    "session_sample_rate": 100,
    "session_replay_sample_rate": 0,
    "session_on_error_sample_rate": 0,
    "session_replay_on_error_sample_rate": 0,
    "drift": 0,
    "duration": 122300000,
    "resource_duration_source": "resource_timing",
    "resource_size": 4124,
    "resource_url": "http://127.0.0.1:58462/orders/42?currency=CNY&part=1",
    "resource_url_host": "127.0.0.1",
    "resource_url_path": "/orders/42",
    "resource_url_path_group": "/orders/?",
    "resource_url_query": "{\"currency\":\"CNY\",\"part\":\"1\"}",
    "resource_delivery_type": "other",
    "resource_type": "fetch",
    "resource_protocol": "http/1.1",
    "resource_encode_size": 70,
    "resource_decode_size": 4124,
    "resource_transfer_size": 370,
    "resource_render_blocking_status": "non-blocking",
    "resource_ttfb": 600000,
    "resource_trans": 121400000,
    "resource_first_byte": 600000,
    "resource_download_time": "{\"duration\":121400000,\"start\":900000}",
    "resource_first_byte_time": "{\"duration\":600000,\"start\":300000}",
    "visitor_id": "p1ed8290757cea92218cc47c3cd2cf8e2",
    "fixture": "order-42",
    "custom_keys": "[\"visitor_id\",\"fixture\"]"
  },
  "measurement": "resource",
  "time": 1795159046231
}
```

</details>
