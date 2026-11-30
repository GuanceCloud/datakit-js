import { RumEventType } from './helper/enums'
export var commonTags = {
  sdk_name: '_gc.sdk_name',
  sdk_version: '_gc.sdk_version',
  app_id: 'application.id',
  env: 'env',
  service: 'service',
  version: 'version',
  source: 'source',
  userid: 'user.id',
  user_email: 'user.email',
  user_name: 'user.name',
  session_id: 'session.id',
  session_type: 'session.type',
  synthetics_test_id: 'synthetics.test_id',
  synthetics_result_id: 'synthetics.result_id',
  session_is_forced: 'session.is_forced_session',
  session_sampling: 'session.is_sampling',
  is_signin: 'user.is_signin',
  os: 'device.os',
  os_version: 'device.os_version',
  os_version_major: 'device.os_version_major',
  browser: 'device.browser',
  browser_version: 'device.browser_version',
  browser_version_major: 'device.browser_version_major',
  screen_size: 'device.screen_size',
  network_type: 'device.network_type',
  time_zone: 'device.time_zone',
  device: 'device.device',
  user_agent: 'device.user_agent',
  view_id: 'view.id',
  view_referrer: 'view.referrer',
  view_url: 'view.url',
  view_host: 'view.host',
  view_path: 'view.path',
  view_name: 'view.name',
  view_path_group: 'view.path_group',
  view_path_name: 'view.pathname'
}
export var commonFields = {
  view_url_query: 'view.url_query',
  action_id: 'action.id',
  action_ids: 'action.ids',
  view_in_foreground: 'view.in_foreground',
  display: 'display',
  session_has_replay: 'session.has_replay',
  is_login: 'user.is_login',
  page_states: '_gc.page_states',
  session_sample_rate: '_gc.configuration.session_sample_rate',
  session_replay_sample_rate: '_gc.configuration.session_replay_sample_rate',
  session_on_error_sample_rate:
    '_gc.configuration.session_on_error_sample_rate',
  session_replay_on_error_sample_rate:
    '_gc.configuration.session_replay_on_error_sample_rate',
  drift: '_gc.drift'
}
// Most intake names mirror the nested field name. Keep exceptions explicit
// and expand these fixed schemas once, preserving their field order.
function appendFieldPaths(fields, root, prefix, paths) {
  paths.forEach(function (path) {
    var key = typeof path === 'string' ? path : path[0]
    fields[prefix + key] = root + '.' + (typeof path === 'string' ? path : path[1])
  })
  return fields
}

export var dataMap = {
  view: {
    type: RumEventType.VIEW,
    tags: {
      view_loading_type: 'view.loading_type',
      view_navigation_type: 'view.navigation_type',
      view_apdex_level: 'view.apdex_level',
      view_privacy_replay_level: 'privacy.replay_level'
    },
    fields: appendFieldPaths({
      view_update_time: '_gc.view_update_time',
      sampled_for_replay: 'session.sampled_for_replay',
      sampled_for_error_replay: 'session.sampled_for_error_replay',
      sampled_for_error_session: 'session.sampled_for_error_session',
      session_error_timestamp: 'session.error_timestamp_for_session',
      is_active: 'view.is_active',
      session_replay_stats: '_gc.replay_stats',
      session_is_active: 'session.is_active',
      view_error_count: 'view.error.count',
      view_resource_count: 'view.resource.count',
      view_long_task_count: 'view.long_task.count',
      view_action_count: 'view.action.count'
    }, 'view', '', [
      'first_contentful_paint',
      'largest_contentful_paint',
      'largest_contentful_paint_element_selector',
      'cumulative_layout_shift',
      'cumulative_layout_shift_time',
      'cumulative_layout_shift_target_selector',
      'first_input_delay',
      'loading_time',
      'dom_interactive',
      'dom_content_loaded',
      'dom_complete',
      'load_event',
      'first_input_time',
      'first_input_target_selector',
      ['first_paint_time', 'fpt'],
      'interaction_to_next_paint',
      'interaction_to_next_paint_target_selector',
      'resource_load_time',
      ['time_to_interactive', 'tti'],
      'dom',
      'dom_ready',
      'time_spent',
      'first_byte',
      ['frustration_count', 'frustration.count'],
      'custom_timings'
    ])
  },
  resource: {
    type: RumEventType.RESOURCE,
    tags: {
      trace_id: '_gc.trace_id',
      span_id: '_gc.span_id',
      resource_id: 'resource.id',
      resource_status: 'resource.status',
      resource_status_group: 'resource.status_group',
      resource_method: 'resource.method'
    },
    fields: appendFieldPaths({
      duration: 'resource.duration'
    }, 'resource', 'resource_', [
      'duration_source',
      'size',
      'url',
      'url_host',
      'url_path',
      'url_path_group',
      'url_query',
      'delivery_type',
      'type',
      'protocol',
      ['encode_size', 'encoded_body_size'],
      ['decode_size', 'decoded_body_size'],
      'transfer_size',
      'render_blocking_status',
      'dns',
      'tcp',
      'ssl',
      'ttfb',
      'trans',
      'redirect',
      ['first_byte', 'firstbyte'],
      'dns_time',
      'download_time',
      'first_byte_time',
      'connect_time',
      'ssl_time',
      'redirect_time'
    ])
  },
  error: {
    type: RumEventType.ERROR,
    tags: {
      error_id: 'error.id',
      trace_id: '_gc.trace_id',
      span_id: '_gc.span_id',
      error_source: 'error.source',
      error_type: 'error.type',
      error_handling: 'error.handling'
      //   resource_url: 'error.resource.url',
      //   resource_url_host: 'error.resource.url_host',
      //   resource_url_path: 'error.resource.url_path',
      //   resource_url_path_group: 'error.resource.url_path_group',
      //   resource_status: 'error.resource.status',
      //   resource_status_group: 'error.resource.status_group',
      //   resource_method: 'error.resource.method'
    },
    fields: {
      error_message: ['string', 'error.message'],
      error_stack: ['string', 'error.stack'],
      error_causes: ['string', 'error.causes'],
      error_handling_stack: ['string', 'error.handling_stack']
    }
  },
  long_task: {
    type: RumEventType.LONG_TASK,
    tags: {
      long_task_id: 'long_task.id'
    },
    fields: {
      duration: 'long_task.duration',
      blocking_duration: 'long_task.blocking_duration',
      first_ui_event_timestamp: 'long_task.first_ui_event_timestamp',
      render_start: 'long_task.render_start',
      style_and_layout_start: 'long_task.style_and_layout_start',
      long_task_start_time: 'long_task.start_time',
      scripts: ['string', 'long_task.scripts']
    }
  },
  action: {
    type: RumEventType.ACTION,
    tags: {
      action_type: 'action.type'
    },
    fields: {
      action_name: 'action.target.name',
      duration: 'action.loading_time',
      action_error_count: 'action.error.count',
      action_resource_count: 'action.resource.count',
      action_frustration_types: 'action.frustration.type',
      action_long_task_count: 'action.long_task.count',
      action_target: '_gc.action.target',
      action_position: '_gc.action.position'
    }
  },
  telemetry: {
    type: 'telemetry',
    fields: {
      status: 'telemetry.status',
      message: ['string', 'telemetry.message'],
      type: 'telemetry.type',
      error_stack: ['string', 'telemetry.error.stack'],
      error_kind: ['string', 'telemetry.error.kind'],
      connectivity: ['string', 'telemetry.connectivity'],
      runtime_env: ['string', 'telemetry.runtime_env'],
      usage: ['string', 'telemetry.usage'],
      configuration: ['string', 'telemetry.configuration']
    }
  },
  browser_log: {
    type: RumEventType.LOGGER,
    tags: {
      error_source: 'error.source',
      error_type: 'error.type',
      error_resource_url: 'http.url',
      error_resource_url_host: 'http.url_host',
      error_resource_url_path: 'http.url_path',
      error_resource_url_path_group: 'http.url_path_group',
      error_resource_status: 'http.status_code',
      error_resource_status_group: 'http.status_group',
      error_resource_method: 'http.method',
      action_id: 'user_action.id',
      service: 'service',
      status: 'status'
    },
    fields: {
      message: ['string', 'message'],
      error_message: ['string', 'error.message'],
      error_stack: ['string', 'error.stack']
    }
  }
}

// Keep the WebSocket schema in one compact list.  The flattened intake key
// mirrors the nested payload path, with dots replaced by underscores.
;[
  'connection_id',
  'handshake_succeeded',
  'start_time',
  'end_time',
  'start_view_id',
  'end_view_id',
  'end_view_path',
  'tracking_end_reason',
  'close_code',
  'close_reason',
  'was_clean',
  'messages_in.count',
  'messages_in.size',
  'messages_out.count',
  'messages_out.size',
  'time_to_first_message_in',
  'time_to_first_message_out',
  'last_message_in_at',
  'longest_inbound_silence',
  'inbound_idle_duration_before_close',
  'buffered_amount_max',
  'protocol',
  'setup_duration'
].forEach(function (path) {
  dataMap.resource.fields[
    'resource_websocket_' + path.replace('.', '_')
  ] = 'resource.websocket.' + path
})
