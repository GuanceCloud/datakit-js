# 用户行为追踪

## 概述

Guance RUM 可以自动识别用户点击行为，帮助你了解关键交互的性能、使用频率以及错误前的操作路径。

## 开启自动行为采集

使用 `trackUserInteractions: true` 后，SDK 会自动采集点击行为。

需要注意：

- 页面中的敏感文本可能会参与元素命名
- 对隐私要求较高的页面，应配合命名策略和事件过滤使用

## 自动行为的判定条件

一个点击行为会被记录为 action，通常需要同时满足：

- 点击后页面存在活动
- 点击没有直接触发新页面加载
- SDK 能拿到可用的 action 名称

## 常见指标

- `action.duration`
- `action.action_long_task_count`
- `action.action_resource_count`
- `action.action_error_count`

## Action 命名

你可以使用：

- `data-guance-action-name`
- 或 `actionNameAttribute`

来显式指定元素对应的行为名称。

```html
<button data-guance-action-name="Submit Order">Submit</button>
```

## 保护自动 Action 名称

设置 `enablePrivacyForActionName: true` 后，SDK 会将 DOM 隐私级别应用到自动推断的 Action 名称：

```javascript
window.DATAFLUX_RUM.init({
  // ...
  trackUserInteractions: true,
  enablePrivacyForActionName: true,
  defaultPrivacyLevel: 'mask-user-input'
})
```

该开关默认为 `false`，以保持现有应用的命名行为。开启后，SDK 会结合 `defaultPrivacyLevel` 与祖先元素上的 `data-gc-privacy` 属性或 `gc-privacy-*` 类名计算实际隐私级别。

| 隐私级别 | 自动 Action 名称行为 |
| -------- | -------------------- |
| `allow` | 沿用现有命名策略。 |
| `mask` | 使用固定名称 `Masked Element`，不会读取 DOM 文本或标准命名属性；允许区域中的遮罩后代文本也会被排除。 |
| `mask-user-input` | 保护私密表单控件的文本和标准命名属性，非表单内容保持现有行为。 |
| `hidden` | 隐藏子树中的点击不生成自动 Action。 |

通过 `data-guance-action-name` 或 `actionNameAttribute` 显式指定的名称被视为应用主动提供的业务元数据，在 `mask` 和 `mask-user-input` 下仍可使用；`hidden` 子树仍不会生成自动 Action。该开关只影响自动采集的 Action 名称，通过 `addAction()` 传入的名称仍由应用自行控制。

### Shadow DOM 中的 Action 命名

对于开放 Shadow DOM 内的点击，SDK 会使用实际点击元素生成 selector。Action 名称只从显式命名属性或按钮、链接、ARIA 等具有明确语义的交互元素中提取，不会将任意文本节点、表格行或卡片容器的聚合文本作为名称。

如果自定义可点击容器没有原生交互语义，请在点击元素或其祖先上添加 `data-guance-action-name`，或通过 `actionNameAttribute` 配置自定义命名属性：

```html
<div data-guance-action-name="Open Payment" role="button">
  <!-- payment details -->
</div>
```

该限制只应用于跨越 Shadow DOM 边界的自动 Action 命名，普通 DOM 保持原有命名策略。

## 自定义行为

如果自动采集不够，可以调用 `addAction()` 创建自定义 action。详细见 [自定义 Action](./custom-sdk/add-action.md)。
