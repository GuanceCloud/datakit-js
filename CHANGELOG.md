# Changelog

## v3.3.26

- 修复会话回放首个快照超时后录制无法恢复的问题。同一视图最多重试一次，页面隐藏时延后重试，停止录制或切换视图时取消待执行的重试。
- 修复 XHTML 表单、嵌套选项文本和 Shadow DOM 中的回放隐私处理。默认遮罩用户输入时保留按钮文案，并修正 Canvas 录制对隐私标记的识别。
- 修复会话存储操作失败时的锁释放和队列恢复，保留最先发生的异常。
- 修复资源采集对超长 data URL 的处理、Logs 控制台输出的回退，以及 RUM 布局偏移时间戳的单位。
- 修复框架插件初始化期间的回调队列清理，恢复旧版 Demo 和 Nuxt 生产 Demo 的兼容性，并支持 npm 12 的发布检查。

## v3.3.25

- RUM 新增 `onInitSuccess`、`onInitError` 回调，支持识别初始化结果与远程配置回退，并修复重复启动和压缩 Worker 隔离问题。
- Fetch 资源耗时与传输字节数优先使用浏览器提供的 Resource Timing，保留可用字段，避免并发请求重复匹配。采集过程不读取或克隆业务响应流。
- 修复会话回放中过期的表单默认值、选中项和可编辑内容可能泄露的问题，统一回放和资源 URL 的隐私处理，收紧追踪请求的匹配范围。
- 修复 Web 页面退出、断网重连及上传积压时的批次顺序和发送处理；修复带自定义 `toJSON` 的不可扩展对象无法上报的问题，保留业务对象的属性描述符。
- 降低事件编码、URL 解析和回放压缩的开销，减少 Canvas 空闲调度和 Worker 内存占用。
- 修复跨窗口元素的点击采集，改进 Angular 路由重复初始化、启动阶段错误缓存和 URL 查询参数的隐私处理。

## v3.3.24

- 优化 Core、RUM 和 Logs 默认 npm ESM 产物，逐文件精简代码，降低接入项目的构建开销；无需额外 Vite 插件。
- 保留完整 SDK 功能、现有浏览器兼容目标、模块入口与共享 Core 实例，并组合原有 sourcemap，继续支持业务项目生成 sourcemap。
- 发布前自动检查 ESM 导出、函数契约、getter 副作用、ES5 语法及 sourcemap 回溯，检查失败时阻止 npm 和 OSS 发布。

## v3.3.23

- 修复部分 WebView 在 load 回调后导航指标尚未就绪时丢失指标的问题，增加有上限且可取消的重试；WebKit DOM timing 不完整时优先采用有效的旧版 timing，保留可用的原生指标。
- 为 RUM 和 Logs 增加 pagehide.persisted=false 的退出补发，并在发送前刷新当前 View 的停留时间和上下文；进入 BFCache 时不触发终止上报，终止 pagehide 不新增 Replay 编码或录制处理。
- 修复 Bridge 模式下失焦、隐藏及恢复导致 View 提前结束和重复创建的问题，保留当前 View ID、延迟到达的导航指标和资源计数。
- Bridge 恢复事件先捕获状态变化，再等待同步业务回调更新全局上下文后刷新 View；合并重复恢复信号，并在重新隐藏、退出或 View 结束时取消待执行刷新。
- 保留退出准备过程中触发的批次刷新原因及取消卸载回调，规范回退导航时间戳；补齐传输类型声明及普通 Web、BFCache、Replay 回归测试。

## v3.3.22

- 完整 RUM 和 RUM Slim 支持读取 `_GUANCE_SYNTHETICS_PUBLIC_ID`、`_GUANCE_SYNTHETICS_RESULT_ID`，为 View、Action、Resource、Error 和 Long Task 上传拨测任务及执行结果关联字段，并标记 `session_type=synthetics`。
- 支持标准拨测 Cookie 和旧版 SDK 后缀 Cookie，保留字符串全局变量优先级；标识后注入、切换和删除对后续事件生效，不改变采样率或 Replay 启动行为。
- 补充 `beforeSend` 关联字段类型、中英文接入文档及浏览器验收示例；修正公共拨测 Cookie 名称的读取。

## v3.3.21

- 修复沿用已强制采样会话的新页面，在设置用户信息后再次调用 `setForcedSession()` 未立即更新 View 的问题。
- 每次显式调用 `setForcedSession()` 都立即发送当前 View 的最新用户信息、全局 Context 和 View Context，保持当前有效会话及 View ID。
- 内部 Replay 强制采样和会话轮询不增加额外请求；同步 RUM、RUM Slim 类型说明及上下文设置顺序示例。

## v3.3.20

- 修复已采样会话调用 `setForcedSession()` 后，当前 View 的最新用户信息未立即上报的问题。
- 保持当前 View 和有效会话 ID，重复强制调用不会重复触发立即上报，普通批次与退出补发行为保持不变。

## v3.3.19

- fix(rum): immediately deliver the current View when `setForcedSession()` first forces an uncollected Session, preserving its `view_id` and reusing the existing first-View transport.
- Keep repeated-force, already-collected Session, Session renewal, and Replay behavior unchanged; document the behavior for RUM and RUM Slim.

## v3.3.18

- fix(sdk): isolate internal Map usage from host applications that replace, omit, or partially implement the global Map constructor. Keep the native Map fast path when compatible and leave host globals unchanged.
- fix(sdk): provide callable disabled RUM, Slim, and Logs APIs when SDK construction fails, and prevent monitor logging failures from escaping into application code.
- fix(logs): restore context sanitization for named loggers created with createLogger().

## v3.3.17

- fix(rum): preserve complete DOM and CSS in Session Replay full snapshots without rejecting the baseline at the previous 4 MiB raw-size limit. Retain snapshot admission backpressure, privacy handling, and atomic baseline writes.
- fix(rum): preserve viewport records across full-snapshot transitions so Replay retains the correct viewport when seeking or recovering a baseline.
- fix(core): keep in-flight uploads and their response callbacks during page-exit flushing, and retain queued Replay payloads when beacon delivery is unavailable or over budget. Preserve ordinary RUM transport behavior and compatibility without native WeakSet.
- fix(rum): retain the next valid full snapshot when permanent retry failure invalidates an older Replay generation, preventing dependent increments from being sent without their baseline.

## v3.3.16

- feat(rum): reuse the App Visitor ID in full and Slim WebView integrations when `visitorId.enabled` is enabled and an allowed native bridge synchronously provides a valid ID through `getVisitorid()`. Fall back to Web-generated IDs when unavailable; native ID lifetime and rotation remain App-managed, and `resetVisitorId()` does not rotate a valid native ID.
- fix(rum): send the first eligible version of every initial or route View without waiting for the batch timer, while retaining the latest View updates for regular and page-exit delivery. Preserve sampling rules, compression fallback, and shared request limits.
- fix(rum): let `setForcedSession()` and `startSessionReplayRecording({ force: true })` bypass error-only sampling gates and release existing error-only Replay buffers. Correct cross-tab Session renewal and expiration boundaries, and restore error sampling after a forced Session ends; `setForcedSession()` alone does not start Replay recording.
- fix(core): preserve the script URL, line, and available column from `window.onerror` when an Error has no parseable stack frames, including script SyntaxErrors. Keep existing stack frames and do not fabricate missing locations.
- fix(rum): retain large linked and inline CSS in Session Replay within the combined DOM and CSS full-snapshot budget, reducing missing styles caused by separate stylesheet limits or ordinary string limits. Preserve privacy rules and fallback behavior when CSS cannot be read or exceeds capacity.
- fix(sdk): align public TypeScript declarations with runtime APIs across Core, RUM, Slim, and Logs. Export `TraceType` from full and Slim RUM, accept supported trace-format strings, restore legacy configuration aliases, and complete Logs forwarding, logger levels, and public type exports.
- fix(core): use `application/json;charset=UTF-8` for JSON upload Content-Type, including compressed payloads.
- docs: add SDK performance measurements and customer performance-check guides for CDN and npm integrations under `performance/`.

## v3.3.15

- chore: exclude local agent files from git and npm
- fix(rum): preserve visitor request compatibility and buffered context
- fix(demo): isolate visitor smoke sampling sessions
- fix(rum): preserve visitor id request and context semantics
- fix(rum): harden visitor id boundaries
- chore: remove local visitor id report
- feat(rum): add visitor id request headers
- merge: retry session replay after internal failure
- fix(rum): retry session replay after internal failure
- fix: lock

## v3.3.14

- fix: update lock
- test(rum): add Action privacy CN3 demo
- Merge branch 'codex/fix-action-name-privacy' into dev
- feat(rum): protect automatic action names
- fix(rum): keep hidden replay boundary stable
- fix(rum): pause replay anchors while hidden
- fix(rum): handle view duration edge cases
- fix(rum): bound view time spent by session expiration
- fix: lock

## v3.3.13

- fix: improve replay in-memory delivery reliability
- fix(rum): merge Session Replay duration alignment
- fix(rum): align session replay duration
- fix(core): identify Windows 11 with client hints
- fix: update core

## v3.3.12

- merge: fix Wujie session replay
- fix(rum): harden Wujie replay fallbacks
- fix(rum): record Wujie replay nodes across realms
- fix: update lock

## v3.3.11

- fix(rum): record Wujie iframe-realm form and canvas updates inside open Shadow DOM
- fix(rum): harden shadow dom action naming
- fix: update lock

## v3.3.10

- docs(rum): document shadow dom actions
- fix(rum): support shadow dom action metadata
- chore(build): increase rum bundle gzip budget

## v3.3.9

- fix(rum): prevent view batch flush starvation
- fix(rum): harden soft navigation compatibility
- Merge branch 'codex/soft-navigation-api' into dev
- test(demo): report soft navigation views to cn3
- feat(rum): measure soft navigation timings
- fix: update lock.json

## v3.3.8

- feat(rum): expose WebSocket end view path
- fix(rum): renew bridged WebView views on lifecycle changes
- fix(rum): prevent invalid initial view time spent
- feat(rum): allow trace headers without sampled session
- docs(rum): document webgl replay in v3.3.7

## Unreleased

- fix(rum): preserve cross-realm Fetch headers and retrying XHR Visitor IDs, support missing native WeakSet, and avoid duplicate context cloning while enriching pre-init events
- fix(rum): preserve Fetch/XHR request semantics, Visitor ID rotation, and reserved header/context boundaries
- feat(rum): add stable Visitor ID headers and RUM context with origin-safe matching and reset-safe storage fallback
- chore(build): align RUM bundle budgets with Visitor ID request support
- feat(rum): add opt-in DOM privacy controls for automatically collected Action names
- fix(rum): stop Session Replay time anchors from extending hidden periods
- fix(rum): end delayed-expiration Web Views at the actual Session boundary without limiting bridged WebView duration
- fix(core): retry transient online network failures with bounded jittered backoff
- fix(rum): preserve acknowledged Replay delivery while hidden and bound shared in-memory pressure
- chore(build): keep the RUM bundle size gate aligned with Replay reliability overhead
- fix(core): identify Windows 11 from User-Agent Client Hints while preserving the legacy User-Agent fallback
- fix(rum): keep Session time spent and Replay timelines fresh with bounded idle heartbeats
- fix(rum): resolve cross-realm Shadow DOM targets and prevent arbitrary text from becoming automatic Action names
- fix(rum): collect click Action names and selectors across open Shadow DOM boundaries
- feat(rum): enrich SPA route Views with Chrome Soft Navigation FCP/LCP and preserve route navigation type as a compatible fallback
- feat(rum): record the WebSocket segment end View path for readable viewer filtering
- fix(rum): prevent invalid initial view time spent when navigation start is unavailable
- fix(rum): renew bridged WebView views across foreground lifecycle changes to prevent stale performance and time-spent metrics

## v3.3.7

- feat(rum): allow trace header injection without a sampled session
- docs(rum): clarify canvas replay sampling
- fix(release): guard WebGL package publishing
- fix(rum): preserve replay fidelity under load
- perf(rum): deduplicate replay worker internals
- fix(rum): preserve replay under mixed canvas load
- Merge branch 'dev' into codex/session-replay-webgl
- feat(rum): harden session replay and extract webgl addon
- fix(rum): parse hash route view query
- Merge remote-tracking branch 'origin/dev' into codex/session-replay-webgl
- feat(rum): harden session replay canvas and recovery

## v3.3.6

- fix: resolve browser SDK docs repository path
- Merge branch 'dev' into codex/rum-framework-plugins
- docs: align canvas fallback behavior
- fix: validate all package refs in changed docs
- fix: enforce brand-specific browser package docs
- feat: add browser SDK docs publishing skill
- fix(rum): support forced session renewal
- feat: expand framework integrations and websocket tracking
- feat: add WebSocket resource tracking
- test: remove invalid canvas serialization case
- feat: add RUM framework plugins
- fix: preserve visible loading time candidates

## v3.3.5

- fix: unlock error replay sessions

## v3.3.4

- fix: remove keepalive from regular fetch transport
- fix: add slim oss

## v3.3.3

- v3.3.2
- Add Electron RUM access docs
- Verify normal collection in RUM slim smoke demo
- Add RUM slim smoke demo
- Use generic compression worker naming
- Merge branch 'dev' into codex-rum-slim-package
- fix: add publish-oss
- Add slim RUM package
- v3.3.1
- Fix replay mutation reparent handling and tracing ids

## v3.3.2

- Add Electron RUM access docs
- Verify normal collection in RUM slim smoke demo
- Add RUM slim smoke demo
- Use generic compression worker naming
- Merge branch 'dev' into codex-rum-slim-package
- fix: add publish-oss
- Add slim RUM package
- v3.3.1
- Fix replay mutation reparent handling and tracing ids

## v3.3.1

- Fix replay mutation reparent handling and tracing ids
- fix: add test

## v3.3.0

- fix: add docs
- fix: update docs
- fix: update docs
- feat: add doc
- fix: add canvas record
- fix: add resource tracker
- fix: larget mutaion
- fix: add replay canvas
- fix: add canvas replay
- fix: add replay unit
- chore: update cls demo setup
- test: expand core and rum unit coverage
- fix: add md
- fix: add sourcemap demo

## v3.2.51

- feat: add monitorError
- fix: console error format

## v3.2.50

- fix: log handle sankbug

## v3.2.49

- fix: add mutaion try catch

## v3.2.48

- fix: update publishconfig
- fix: add author
- fix: style
- fix: style

## v3.2.47

- fix: add traceSmapled

## v3.2.46

- fix: style

## v3.2.45

- fix: getRemoteConfiguration pre bug

## v3.2.44

- fix: remove console
- fix: add bridge sendEvent error
- fix: add  prerenderingchange lis

## v3.2.43

- fix: remove getType

## v3.2.42

- fix: remove monitor
- fix: update getRemoteConfigration handler
- fix: add addResource method
- fix: display noop handler

## v3.2.41

- fix: add EventListener EventTarget bug

## v3.2.40

- fix: unsubscrbe
- fix: add takeSubsequentFullSnapshot method
- fix: update repository
- fix: add user agent
- feat: add session_is_forced
- feat: add requestHeaderContexts
- feat: add force session

## v3.2.39

- fix: encoder pendingdata bug
- fix: add demo
- fix: add timeZone

## v3.2.38

- fix: add demo
- fix: pendingData to string
- fix: add SessionPersistence import
- fix: remove monitor
- fix: update getId
- fix: add md

## v3.2.37

- fix: source action type
- fix: update duration
- fix: add addTypeAction method

## v3.2.36

- fix: update max queue bytes
- fix: add track history

## v3.2.35

- v3.2.34
- fix: deflate pendingData bug

## v3.2.34

- fix: deflate pendingData bug

## v3.2.33

- fix: add url hash path

## v3.2.32

- fix: add x-client-timestamp header

## v3.2.31

- fix: remove x-client-timestamp

## v3.2.30

- fix: add pendingData handler
- fix: add x-client-timestamp
- fix: updated changelog.md

## v3.2.29

- fix: removed console logs
- fix: added `sessionPersistence` config for store selection
- fix: added `view_update_time` to document version
- fix: corrected `xhr` to `fetch` transmission
- fix: added `allowedTracingOrigins` type
- fix: fixed session lock bug
- fix: added `.gitignore`
- fix: removed unicode translation logic

## v3.2.28

- fix: added translation logic
- fix: removed unicode translation logic

## v3.2.27

- fix: updated `trackFirstHidden` handler

## v3.2.26

- fix: ignored error source reports
- fix: fixed Zipkin trace bug

## v3.2.25

- fix: fixed `eventBridge` bug
- fix: initialized `pageStates` with `performanceEntry`

## v3.2.24

- fix: removed console logs
- fix: updated `eventBridge`
- fix: updated `listenerTarget`
- fix: fixed session store bug
- fix: added Safari Wasm stack trace parsing support
- fix: updated `getAllowedWebViewHosts`

## v3.2.23

- fix: `tracingSampleRate` default value bug (should be 100)

## v3.2.22

- fix: removed monitor console logs

## v3.2.21

- (no entries)

## v3.2.19

- fix: tracked `setErrorForSession`
- fix: handled `firstHidden` visibility change
- feat: added `shouldMaskNode` for custom session replay masking
- fix: added documentation
- fix: added `sessionOnErrorSampleRate` config
- fix: added `sampled_for_error_replay` field
- fix: added `replaysOnErrorSampleRate` for error session replay only

## v3.2.18

- fix: updated view name extraction method

## v3.2.17

- fix: fixed cookie access condition logic

## v3.2.16

- fix: removed `decodeURIComponent` logic

## v3.2.15

- fix: `matchRequestResourceEntry` length > 2
- feat: added view operation APIs

## v3.2.14

- fix: memory optimization in `getSelectorFromElement`

## v3.2.13

- fix: `hasRedirection` updated `redirectEnd`
- fix: timeout `flush` logic updated
- fix: added telemetry data reporting

## v3.2.12

- fix: fixed `entry` scope issue during resource collection

## v3.2.11

- fix: added `deliveryType`, `protocol` fields
- feat: updated `resource_url`, `resource_url_query` to field types

## v3.2.10

- fix: `statusGroup` bug

## v3.2.9

- feat: added `generateTraceId` config

## v3.2.8

- feat: added `retryMaxSize` config
- fix: removed console logs

## v3.2.7

- fix: `sessionSampleRate = 0` incorrectly defaulting to 100

## v3.2.6

- feat: added storage support
- feat: added `allowFallbackToLocalStorage` for cookie fallback

## v3.2.5

- fix: `deflate` bug

## v3.2.4

- feat: added delayed resource collection logic

## v3.2.3

- fix: updated Babel config
- fix: improved init config logic for logs and RUM
- fix: removed default `renderBlockingStatus` value

## v3.2.2

- fix: removed console logs
- fix: IE browser compatibility support
- fix: added Babel config for IE support

## v3.2.1

- fix: fixed cookie authorization issue

## v3.2.0

- feat: added `longAnimationFrameCollection`
- fix: CLS handler
- fix: error stack and message reporting
- feat: `compressData` handler
- fix: sendBeacon error handling
- fix: fetch handling improvements
- fix: resource ID, worker URL, and status management
- fix: internal config and import cleanup
- fix: updated documentation
