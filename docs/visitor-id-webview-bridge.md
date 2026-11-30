# WebView Visitor ID 与 App 统一

## 目标与现状

Browser SDK 的 `visitorId.enabled` 开启后，原实现始终在 Web 侧生成 ID，
依次使用 localStorage、sessionStorage、内存保存，按 TTL 或显式 reset 轮转。
XHR/Fetch 请求头和 RUM `context.visitor_id` 已共用 manager，Resource 保留请求时的 ID。
已有 `FTWebViewJavascriptBridge` 提供同步读取接口及域名白名单，但 Browser SDK
尚未暴露 Visitor ID。此次基于 `origin/dev` 的 `45c6b48` 对接移动 SDK 已实现、尚未发布的 `getVisitorid()` 协议。

## 协议与实现边界

- 仅在 `visitorId.enabled: true` 时启用，复用现有 bridge 域名准入规则。
- 需要使用包含该接口的移动 SDK 版本，App 提供 `window.FTWebViewJavascriptBridge.getVisitorid()`，同步返回 App 当前
  Visitor ID。它应读取原生缓存，不能每次生成新 ID，也不能阻塞等待网络或主线程回调。
- 返回值为 1–256 个非空白可打印 ASCII 字符，原样使用，不添加 Web 的 p/s 前缀，
  不 hash、不 trim；空值、其他类型、Promise、控制字符和超长值视为不可用。
- 每次取 ID 时重新读取 bridge，支持 App 轮转和延迟注入。不得缓存原生 ID 到 Web
  storage；原生返回有效 ID 时不创建 Web 存储记录或 storage listener。
- 无 bridge、旧版无方法、未就绪、抛异常、非法值或域名未获准时，使用原有 Web
  manager。原生恢复后后续请求与事件自动采用原生 ID。
- App ID 的 TTL 和轮转归 App 管理；读取有效 App ID 时 Web `resetVisitorId()` 无操作，
  不调用未约定的原生 reset 方法。App 未提供有效 ID 时 reset 保持现有 Web 行为。
- 不改变请求匹配、追踪头、RUM 上下文保留、事件传输或请求在途快照语义。
- 移动 SDK 已实现该方法但尚未发布（用户确认）；上线需配套发布包含该接口的移动 SDK。
  iOS 若使用异步消息桥，应先同步到 JS 缓存，再由本方法同步返回。

## 验收清单（实施前）

| 场景 | 操作与预期 | 验证 |
| --- | --- | --- |
| 普通 Web / 旧 App | 无 bridge / 无新方法，ID、TTL、reset 和降级保持现状 | 已通过自动化测试 |
| 原生 ID | XHR、Fetch、全局与事件上下文等于 App ID；不访问 Web storage | 已通过自动化测试 |
| App 轮转 | 修改原生 ID，后续请求和事件同步；在途 Resource 保留旧值 | 已通过自动化测试 |
| Web reset / TTL | 原生有效时不独立换号；普通 Web 仍轮转 | 已通过自动化测试 |
| 延迟注入与恢复 | 先 Web 降级、后原生可用，后续立即采用原生 ID | 已通过自动化测试 |
| 域名边界 | 不允许的域名不调用原生 getter，不读取 App ID | 已通过自动化测试 |
| 异常 | 非法值、异常 getter、方法抛错、白名单异常均可降级 | 已通过自动化测试 |
| 关闭开关 | 不读 bridge，不生成 ID，不注入请求头 | 已通过自动化测试 |
| 生命周期 | stop 清理降级 manager 的 listener，无轮询或新全局回调 | 已通过自动化测试 |
| 构建与兼容 | Core/RUM/Slim 构建、类型、bundle contract 和体积检查 | 已通过 |
| 浏览器验收 | 本地 demo 模拟 bridge，真实请求 echo 与 RUM bridge envelope 核对 | 完整包和 Slim 各 8 类场景通过 |
| App / CN3 | 真机 App 采集 HTTP 2xx 与 CN3 对应字段回读 | 未执行：缺少包含未发布接口的 App 实包 |

本次不涉及 Vue、主题、UI 权限、路由或多语言资源；域名权限沿用 bridge 既有规则。

## 验证记录（2026-09-14）

- 定向 Karma/Jasmine：bridge helper、Visitor ID manager、请求注入共 67/67 通过。
- 全量 Karma/Jasmine：2047/2047 通过，seed `79534`；新增 27 项确定性同步测试。
- Core、完整 RUM 和 RUM Slim 的 CJS/ESM/生产 bundle 构建通过；公开类型检查通过。
- 完整 RUM 58 项公开 API、Slim 42 项公开 API、事件字段 contract 通过；完整 RUM
  的 WebGL 包边界检查通过。
- 本机 9876 端口另有 Blender 服务，因此测试使用 `--port 19876`；浏览器为
  Chrome Headless 145，仍使用仓库的 ChromeHeadlessNoSandbox 配置。
- 独立 worktree 复用主 checkout 的 root、rum-react 和 rum-angular 的 node_modules，
  未安装新依赖或修改 lock 文件。

### 包体积

从同一 `dev` 基线独立构建，保留完整功能后按测量结果小幅更新预算：

| 包 | dev raw / gzip -9 -n | 本次 raw / gzip -9 -n | 增量 raw / gzip | 新预算 raw / gzip |
| --- | --- | --- | --- | --- |
| RUM | 338269 / 112724 B | 338699 / 112863 B | +430 / +139 B | 338800 / 112950 B |
| Slim | 168867 / 54654 B | 169297 / 54804 B | +430 / +150 B | 169400 / 54900 B |

### 浏览器验收

`npm run dev`（`BROWSER_SDK_DEMO_PORT=8086`）启动本次 worktree 的 demo。
以生成的生产 bundle 覆盖本地静态入口进行验收，SDK 版本为 3.3.15。
`chrome-devtools` MCP 被正在运行的共享 profile 占用，改用 CUA 的内置浏览器
Chromium 152 执行逐项验收。

页面：`http://localhost:8086/visitor-id-webview.html?mode=native&sdk=full`。
将 `sdk` 改为 `slim` 可验证 Slim；Case 下拉框对应以下场景。

| mode | 每包检查数 | 完整包 | Slim |
| --- | --- | --- | --- |
| native | 13 | 通过 | 通过 |
| web | 5 | 通过 | 通过 |
| legacy | 6 | 通过 | 通过 |
| invalid | 6 | 通过 | 通过 |
| throwing | 6 | 通过 | 通过 |
| denied | 6 | 通过 | 通过 |
| delayed | 12 | 通过 | 通过 |
| disabled | 8 | 通过 | 通过 |

共 16 组、124 项检查通过。XHR/Fetch 的本地 echo 请求返回 HTTP 200，原生 A/B
换号后的请求头、RUM error 字段和在途 Resource 的旧 ID 均核对一致。
示例使用 `app:visitor-A` / `app:visitor-B`，未记录任何真实用户 ID 或凭据。

### 验证边界

移动 SDK 已实现该接口但未发布，由用户确认；本次未修改或发布移动 SDK。
尚未拿到包含接口的 App 实包，因此未执行真机 App 上报 HTTP 2xx 与 CN3 回读。
本地 echo 的 HTTP 200 和模拟 bridge 收到事件，只能证明 Browser 侧行为；不能替代
原生上传和 CN3 入库证据。需要配套移动 SDK 版本完成这一项后再认定端到端可用。

## 合并前 review

- 已复查 `getVisitorid()` 大小写、原生方法 receiver、域名准入、返回值校验、关闭开关、
  原生/浏览器轮转、动态 bridge 切换、资源清理和请求时 ID 快照，没有发现阻塞合并的运行时问题。
- 补齐 Slim 包 `resetVisitorId()` 的类型说明，与完整包一致：原生有效时由 App 统一轮转。
- 运行时和测试代码未改变，沿用上述全量单测、生产构建与浏览器验收结果；公开类型重新校验。
- 真机 App 与 CN3 验证仍保留为发布联调项，不将模拟 bridge 验收视为原生入库证据。
