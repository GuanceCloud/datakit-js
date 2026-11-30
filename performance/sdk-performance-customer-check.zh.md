# Browser SDK 性能影响测试说明（客户版 · CDN 接入）

适用范围：通过独立 CDN 脚本接入观测云 Browser RUM SDK 的 Web 应用。

通过 npm 包并由应用构建工具打包接入时，请使用 [npm 接入测试说明](sdk-performance-customer-check-npm.zh.md)。

测试目标：在同一页面上，对比正常加载 SDK 与不加载 SDK 时的页面加载和操作表现，帮助判断性能问题是否与 SDK 有关。使用 Chrome 开发者工具即可，无需修改应用代码或安装测试工具。建议预留 15–20 分钟。

## 一、填写测试信息

| 项目 | 填写内容 |
| --- | --- |
| 测试页面及功能 |  |
| 测试日期、时间、时区 |  |
| 操作系统、CPU、内存 |  |
| Chrome 版本 |  |
| SDK 版本、脚本地址 |  |
| 是否开启 Session Replay（会话回放） |  |
| 是否同时接入 Logs SDK |  |
| 当前问题及复现操作 |  |

本次默认评估 RUM SDK。如果还有独立的 Logs SDK，两组均保持 Logs 原有状态，并在表中注明。

## 二、统一测试条件

1. 使用同一台电脑、同一版本 Chrome、同一账号和同一批页面数据。
2. 关闭无关标签页，暂停下载等重负载任务，保持被测页面在前台。
3. 打开开发者工具：Windows/Linux 按 `F12` 或 `Ctrl+Shift+I`；macOS 按 `Command+Option+I`。
4. 在 Network（网络）面板勾选 Disable cache（停用缓存）。所有测试保持开发者工具打开、窗口大小一致，网络和 CPU 均先使用 No throttling（不降速）。
5. 固定一套容易复现问题的操作，每次约 20–30 秒。例如：

   ```text
   刷新页面 → 等待列表展示 → 输入相同搜索词 → 打开同一条详情 → 关闭详情 → 滚动列表
   ```

如果应用会保存搜索条件或展开状态，每轮开始前先恢复为相同状态。

## 三、A 组：正常加载 SDK

1. 确认没有屏蔽 SDK 请求，刷新页面。在 Network 中确认 SDK 脚本加载成功，且有正常的 RUM 上报。
2. 切换到 Performance（性能）面板，点击“录制并重新加载”（Record and reload）。
3. 重载录制可能在页面加载完成后自动停止。保存这份加载录制，命名为 `A1-sdk-on-load`，保留导出文件原有扩展名。
4. 页面稳定后，点击普通“录制”（Record）按钮，执行约定的搜索、点击和滚动操作，再点击 Stop（停止）。
5. 保存这份操作录制，命名为 `A1-sdk-on-actions`。

保存入口通常为 Performance 工具栏的下载/保存图标，或录制区域右键菜单中的 Save profile。不同 Chrome 版本的名称可能略有差异。

## 四、B 组：屏蔽 SDK 后对照

1. 在 Network 面板找到实际加载的独立 RUM 脚本，例如 `dataflux-rum.js` 或 `dataflux-rum-slim.js`。
2. 右键该请求，选择 Block request（阻止请求；旧版本名称可能为 Block request URL）。确认 Request conditions / Network request blocking 面板中的对应屏蔽规则已启用。
3. 刷新页面，确认：
   - SDK 请求显示 `(blocked:devtools)` 或类似阻止状态。
   - 没有备用地址、其他版本或其他入口重新加载 RUM SDK。
   - 当前页面没有新的 RUM 上报请求；检查前先清空旧请求列表。
   - 页面业务功能正常，与 A 组展示同样的数据。
4. 按 A 组步骤分别录制加载和业务操作，保存为 `B1-sdk-off-load`、`B1-sdk-off-actions`。

仅屏蔽上报接口会保留 SDK 的采集开销，并可能引入重试；本测试需要屏蔽 SDK 脚本。屏蔽规则只针对独立 SDK 文件，避免影响应用主 JavaScript 或整个 CDN 域名。

如果出现新的业务异常、关键请求失败或页面内容明显改变，该轮结果无效，请先反馈现象。若无法确认 SDK 已停止加载，请将 Network 截图交给研发核对。

## 五、交错重复 3 轮

按下面顺序测试，每次都恢复相同的页面初始状态：

```text
A1 → B1 → A2 → B2 → A3 → B3
```

切回 A 组时取消 SDK 屏蔽；切到 B 组时重新启用屏蔽。每次切换后刷新并确认状态。全过程保持开发者工具打开，避免屏蔽规则因关闭开发者工具而失效。

完成后将得到 6 份加载录制和 6 份操作录制。如果只需要定位点击或滚动卡顿，可以仅保留 6 份操作录制。

## 六、记录结果

LCP 表示页面主要内容的显示时间，可在加载录制中查看。操作录制重点关注同一次交互是否延迟、是否出现明显长任务和掉帧。不会读取指标时，保留录制文件和体感描述即可，由研发分析。

| 轮次 | SDK 状态已确认 | LCP（ms，可选） | 最明显的卡顿操作 | 现象及持续时间 | 录制文件 |
| --- | --- | --- | --- | --- | --- |
| A1：开启 |  |  |  |  |  |
| B1：关闭 |  |  |  |  |  |
| A2：开启 |  |  |  |  |  |
| B2：关闭 |  |  |  |  |  |
| A3：开启 |  |  |  |  |  |
| B3：关闭 |  |  |  |  |  |

初步判断：

- 关闭 SDK 后多轮都明显改善：存在相关性，由研发结合调用栈确认具体开销。
- 两组差异较小或波动方向不一致：当前结果不足以归因，可以继续检查业务代码、接口和设备负载。
- 只有一次异常：记录该次操作及文件，不直接作为总体结论。

数字对比使用三次结果的中位数（排序后的中间值）。不要把录制总时长当成 CPU 消耗，也不要把一次交互的延迟当作线上用户 INP 分位数；主线程任务及长任务由研发在相同操作区间内比较。

## 七、可选：单独判断 Replay 的影响

适用于“页面加载完成后，开启回放时点击或滚动变卡”的情况。

1. 取消 SDK 屏蔽并刷新，等待 SDK 初始化及 Replay 启动。在 Console（控制台）确认 `window.DATAFLUX_RUM.isRecording()` 返回 `true`。
2. 录制正常开启 Replay 时的固定业务操作，保存为 `replay-on-actions-1`。
3. 重新刷新并回到相同页面状态，等待 SDK 初始化，在 Console 执行：

   ```javascript
   window.DATAFLUX_RUM.stopSessionReplayRecording()
   window.DATAFLUX_RUM.isRecording() // 应为 false
   ```

4. 等待停止操作完成，使用普通“录制”按钮重新录制相同业务操作，保存为 `replay-off-actions-1`。这次录制前不要再刷新页面。
5. 停止录制后再次检查 `isRecording()`，确认没有被应用自动重新开启。需要比较时同样重复 3 轮。

如果相关方法不存在或 Replay 原本未开启，跳过此项。这个方法用于运行期定位，不能比较首屏开销，也不能消除之前已经发生的录制开销。刷新页面后，应用可能按原配置重新开启 Replay。

## 八、恢复并回传

1. 删除或关闭本次添加的 SDK 屏蔽规则，刷新页面，确认 SDK 脚本及上报恢复正常。
2. 将测试信息、结果表、固定操作步骤、对应录制文件打包，通过约定渠道提供给研发。
3. 注明哪一步最明显，以及关闭 SDK 或 Replay 后该现象是否仍出现。

Performance 文件可能包含页面地址和截图，请按贵司流程脱敏；不要附带账号密码、Token 或 Cookie。

参考：[Chrome Performance 面板](https://developer.chrome.com/docs/devtools/performance/overview)、[Chrome 请求屏蔽](https://developer.chrome.com/docs/devtools/request-conditions)、[Google 第三方脚本对照方法](https://web.dev/articles/identify-slow-third-party-javascript)。
