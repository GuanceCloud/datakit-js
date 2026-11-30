# Track User Actions

## Overview

Browser monitoring automatically detects user interactions and provides deeper insights into user behavior without the need to manually instrument every click in your application.

You can achieve the following goals:

- Understand the performance of key interactions (for example, clicking an action button)
- Quantify feature adoption
- Identify steps leading to a browser error

## Control Collection of Action Data

The `trackUserInteractions` initialization parameter collects user clicks within the application. This means that sensitive and private data contained in the page may be included to identify elements with which users interact.

## Tracking User Interactions

The RUM SDK automatically tracks clicks. A click action is created if **all** of the following conditions are met:

- Activity is detected after the click. [Page activity status](./page-performance.md#page-active)
- The click does not result in loading a new page; in such cases, the RUM SDK generates another RUM View event.
- The Action name can be obtained.

## Action Metrics

| Metric                          | Type       | Description                                        |
| ------------------------------- | ---------- | -------------------------------------------------- |
| `action.duration`               | number(ns) | The load time of the action.                       |
| `action.action_long_task_count` | number     | Count of all long tasks collected for this action. |
| `action.action_resource_count`  | number     | Count of all resources collected for this action.  |
| `action.action_error_count`     | number     | Count of all errors collected for this action.     |

The RUM SDK calculates the action load time by listening for page activity after each click. When the page is no longer active, the action is considered complete.

## Action Attributes

| Attribute              | Type   | Description                                                                                                              |
| ---------------------- | ------ | ------------------------------------------------------------------------------------------------------------------------ |
| `action.action_id`     | String | The UUID of the user action.                                                                                             |
| `action.action_type`   | String | The type of user action. For custom user actions, it is set to "custom".                                                 |
| `action.action_target` | String | The element with which the user interacted. Only applicable to automatically collected actions.                          |
| `action.action_name`   | String | A user-friendly name (e.g., "Click on #checkout"). For custom user actions, the operation name provided in the API call. |

## Naming Actions

The RUM SDK uses various strategies to obtain the name of a click action. If you want more control, you can define the `data-guance-action-name` attribute on clickable elements (or any parent element).

For example:

```html
<a
  class="btn btn-default"
  href="#"
  role="button"
  data-guance-action-name="Test Button"
  >Click Me!</a
>
```

Using the `actionNameAttribute` initialization parameter, you can add a custom attribute to elements to specify the action name.

For example:

```html
<script>
  window.DATAFLUX_RUM.init({
    ...
    trackUserInteractions: true,
    actionNameAttribute: 'data-custom-name',
  ...
  })
</script>

<a
  class="btn btn-default"
  href="#"
  role="button"
  data-custom-name="Click Button"
  >Click Me!</a
>
```

When both attributes exist on an element, `data-guance-action-name` takes precedence.

## Protect Automatic Action Names

Set `enablePrivacyForActionName: true` to apply the DOM privacy level to automatically inferred Action names:

```javascript
window.DATAFLUX_RUM.init({
  // ...
  trackUserInteractions: true,
  enablePrivacyForActionName: true,
  defaultPrivacyLevel: 'mask-user-input'
})
```

The option defaults to `false` for backward compatibility. When enabled, the SDK resolves the effective privacy level from `defaultPrivacyLevel` and inherited `data-gc-privacy` attributes or `gc-privacy-*` classes.

| Privacy level | Automatic Action name behavior |
| ------------- | ------------------------------ |
| `allow` | Uses the existing naming strategies. |
| `mask` | Reports the fixed name `Masked Element` instead of DOM text or standard naming attributes. Masked descendants are excluded from an otherwise allowed name. |
| `mask-user-input` | Protects text and standard naming attributes on private form controls; non-form content keeps the existing behavior. |
| `hidden` | Does not create an automatic Action for clicks inside the hidden subtree. |

Names assigned through `data-guance-action-name` or `actionNameAttribute` are treated as intentional application metadata and remain available for `mask` and `mask-user-input`. A `hidden` subtree still does not generate an automatic Action. This option affects automatically collected Action names only; names passed to `addAction()` remain application-controlled.

### Naming Actions in Shadow DOM

For clicks inside an open Shadow DOM, the SDK uses the actual clicked element to generate the selector. Action names are extracted only from explicit naming attributes or interactive elements with clear semantics, such as buttons, links, and ARIA-labelled controls. Arbitrary text nodes and aggregated text from table rows or card containers are not used as Action names.

If a custom clickable container has no native interactive semantics, add `data-guance-action-name` to the clicked element or one of its ancestors, or configure a custom naming attribute with `actionNameAttribute`:

```html
<div data-guance-action-name="Open Payment" role="button">
  <!-- payment details -->
</div>
```

This restriction applies only to automatic Action naming across a Shadow DOM boundary. Regular DOM elements keep the existing naming strategy.

## Custom Actions

To extend user action data, use the `addAction` API to create custom actions. [Refer to details](./custom-sdk/add-action.md)
