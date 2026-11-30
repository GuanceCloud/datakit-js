export type ContextValue = any
export interface Context {
  [x: string]: ContextValue
}
export interface User {
  id?: string | undefined
  email?: string | undefined
  name?: string | undefined
  [key: string]: unknown
}
export interface DeviceInfo {
  os: string
  osVersion: string
  osVersionMajor: string
  browser: string
  browserVersion: string
  browserVersionMajor: string
  screenSize: string
  networkType: string
  device: string
  timeZone: string
  userAgent: string
}
export declare function getDeviceInfo(): DeviceInfo
export declare function getDeviceInfoWithHighEntropyValues(
  callback: (deviceInfo: DeviceInfo) => void
): void
export declare const deviceInfo: DeviceInfo
export declare function isRequest(input: unknown): input is Request
export interface UrlParts {
  Username: string
  Password: string
  Port: string
  Protocol: string
  Host: string
  Path: string
  URL: string
  QueryString: string
  Fragment: string
  Hostname: string
  Origin: string
}
export declare function getUrlParts(url: string): UrlParts
export declare function getUrlParts(url?: string): Partial<UrlParts>
export type SessionPersistence = 'cookie' | 'local-storage'

/** Browser-test identifiers attached to collected RUM events. */
export interface RumSyntheticsContext {
  test_id?: string
  result_id?: string
}

export interface RumEvent {
  [key: string]: any
  /** SDK correlation metadata; modifications in beforeSend are ignored. */
  synthetics?: RumSyntheticsContext
}

/** Fetch resource passed to beforeSend. Durations are in nanoseconds. */
export interface RumFetchResourceEvent extends RumEvent {
  type: 'resource'
  resource: {
    [key: string]: any
    type: 'fetch'
    duration?: number
    duration_source?: 'resource_timing' | 'fetch_settled'
  }
}

declare global {
  interface Window {
    /** Browser-test task ID. Inject before RUM initialization when possible. */
    _GUANCE_SYNTHETICS_PUBLIC_ID?: string
    /** Unique result ID for this browser-test execution. */
    _GUANCE_SYNTHETICS_RESULT_ID?: string
  }
}

export declare const ConsoleApiName: {
  readonly log: 'log'
  readonly debug: 'debug'
  readonly info: 'info'
  readonly warn: 'warn'
  readonly error: 'error'
}
export type ConsoleApiName = (typeof ConsoleApiName)[keyof typeof ConsoleApiName]

export declare const RawReportType: {
  readonly intervention: 'intervention'
  readonly deprecation: 'deprecation'
  readonly cspViolation: 'csp_violation'
}
export type RawReportType = (typeof RawReportType)[keyof typeof RawReportType]

export interface SiteInitConfiguration {
  /**
   *  Data reporting token in openway mode, obtained from the TrueWatch Cloud console. Required.
   */
  clientToken: string | undefined

  /**
   *  Data reporting address in public openway mode, obtained from the TrueWatch Cloud console. Required.
   */
  site: string | undefined
}
export interface DatakitInitConfiguration {
  /** DataKit data reporting Origin:
   * Protocol (including ://), domain name (or IP address) [and port number]
   * For example:
   * https://www.datakit.com;
   * http://100.20.34.3:8088.
   */
  datakitOrigin: string
  /** @deprecated Use datakitOrigin instead. */
  datakitUrl?: string | undefined
}
/** @deprecated Use DatakitInitConfiguration with datakitOrigin instead. */
export interface LegacyDatakitInitConfiguration {
  /** @deprecated Use datakitOrigin instead. */
  datakitUrl: string
}
export interface InitConfiguration {
  /**
   *  Interceptor before sending data
   * @param event  Event content
   * @param context  Additional event properties
   * @returns
   */
  beforeSend?: (event: any, context?: any) => unknown | undefined
  /**
   * Data reporting sample rate, 100 means collect all; 0 means do not collect. Default is 100
   */
  sessionSampleRate?: number | undefined
  /** @deprecated Use sessionSampleRate instead. */
  sampleRate?: number | undefined
  telemetrySampleRate?: number | undefined
  silentMultipleInit?: boolean | undefined

  service?: string | undefined
  /** Current environment of the web application, such as prod: production; gray: gray environment; pre: pre-release; common: daily; local: local environment. */
  env?: string | undefined
  /** Version number of the web application. */
  version?: string | undefined
  /** Trace data sampling percentage: 100 means collect all; 0 means do not collect. */
  tracingSampleRate?: number | undefined
  /**
   * @deprecated use usePartitionedCrossSiteSessionCookie instead
   */
  useCrossSiteSessionCookie?: boolean | undefined
  /**
   * Whether to use cross-site cookies, enabling third-party cookie partitioning. By default, cross-site is not allowed, such as nested cross-domain iframes.
   */
  usePartitionedCrossSiteSessionCookie?: boolean | undefined
  useSecureSessionCookie?: boolean | undefined
  trackSessionAcrossSubdomains?: boolean | undefined
  /**
   * Whether to store public data in localStorage, default is not to store
   */
  storeContextsToLocal?: boolean | undefined
  /**
   * Define the key for storing in localStorage. If not filled, it is automatically generated. This parameter is mainly to distinguish the problem of sharing store under different subpaths of the same domain.
   */
  storeContextsKey?: string | undefined
  /**
   * Send data as application/json, default is text
   */
  sendContentTypeByJson?: boolean | undefined
  /**
   * When cookies are not available, you can enable this option to store data in localStorage
   */
  allowFallbackToLocalStorage?: boolean | undefined
  /**
   * Which storage strategy to use for persisting sessions. Can be either 'cookie' or 'local-storage'.
   *
   * Important: If you are using the RUM and Logs Browser SDKs, this option must be configured with identical values
   * @default "cookie"
   */
  sessionPersistence?: SessionPersistence | undefined
  /**
   * Enables opt-in experimental SDK capabilities.
   * Use `track_websockets` to collect connection-level WebSocket resource metrics.
   */
  enableExperimentalFeatures?: string[] | undefined
}
export declare const ExperimentalFeature: {
  readonly TRACK_WEBSOCKETS: 'track_websockets'
}
export type ExperimentalFeature =
  (typeof ExperimentalFeature)[keyof typeof ExperimentalFeature]
export declare const ResourceType: {
  readonly DOCUMENT: 'document'
  readonly XHR: 'xhr'
  readonly BEACON: 'beacon'
  readonly FETCH: 'fetch'
  readonly CSS: 'css'
  readonly JS: 'js'
  readonly IMAGE: 'image'
  readonly FONT: 'font'
  readonly MEDIA: 'media'
  readonly WEBSOCKET: 'websocket'
  readonly OTHER: 'other'
  readonly CUSTOM: 'custom'
}
export type ResourceType = (typeof ResourceType)[keyof typeof ResourceType]
export enum TraceType {
  DDTRACE = 'ddtrace',
  ZIPKIN_MULTI_HEADER = 'zipkin',
  ZIPKIN_SINGLE_HEADER = 'zipkin_single_header',
  W3C_TRACEPARENT = 'w3c_traceparent',
  W3C_TRACEPARENT_64 = 'w3c_traceparent_64bit',
  SKYWALKING_V3 = 'skywalking_v3',
  JAEGER = 'jaeger'
}
/** Trace formats accepted by configuration, as enum members or string literals. */
export type TraceTypeValue =
  | TraceType
  | 'ddtrace'
  | 'zipkin'
  | 'zipkin_single_header'
  | 'w3c_traceparent'
  | 'w3c_traceparent_64bit'
  | 'skywalking_v3'
  | 'jaeger'
export declare const DefaultPrivacyLevel: {
  readonly ALLOW: 'allow'
  readonly MASK: 'mask'
  readonly MASK_USER_INPUT: 'mask-user-input'
}
export type DefaultPrivacyLevel =
  (typeof DefaultPrivacyLevel)[keyof typeof DefaultPrivacyLevel]

export declare const NodePrivacyLevel: {
  readonly IGNORE: 'ignore'
  readonly HIDDEN: 'hidden'
  readonly ALLOW: 'allow'
  readonly MASK: 'mask'
  readonly MASK_USER_INPUT: 'mask-user-input'
}
export type NodePrivacyLevel =
  (typeof NodePrivacyLevel)[keyof typeof NodePrivacyLevel]
export type OriginMatchOption = string | RegExp
export type MatchOption = string | RegExp | ((value: string) => boolean)
export type TracingOption = {
  match: MatchOption
  traceType: TraceTypeValue
}

export interface VisitorIdConfiguration {
  /** Enables the Visitor ID request header, preferring the allowed native bridge's synchronous getVisitorid() when available. Defaults to false. */
  enabled?: boolean | undefined
  /** Lowercase writable HTTP request header name; authentication, CSRF, signature, tracing, and x-rum-resource-id headers are rejected. */
  header?: string | undefined
  /** URL matchers. Strings match URL prefixes within the same origin; RegExp and functions receive the full URL. */
  match?: MatchOption[] | undefined
  /** Web-generated Visitor ID lifetime in hours. Defaults to 24. Native Visitor ID lifetime is managed by the App. */
  ttlHours?: number | undefined
}

export declare function isMatchOption(item: unknown): item is MatchOption
/**
 * Returns true if value can be matched by at least one of the provided MatchOptions.
 * When comparing strings, setting useStartsWith to true will compare the value with the start of
 * the option, instead of requiring an exact match.
 */
export declare function matchList(
  list: MatchOption[],
  value: string,
  useStartsWith?: boolean
): boolean

/** A compression Worker startup failure ends initialization for this SDK instance. */
export interface RumInitError {
  code:
    | 'invalid_configuration'
    | 'invalid_plugins'
    | 'storage_unavailable'
    | 'worker_initialization_failed'
    | 'initialization_failed'
    | 'already_initialized'
    | 'initialization_ignored'
    | 'sdk_disabled'
  /** Includes the Worker creation or handshake failure reason when available. */
  message: string
}

export interface RumRemoteConfigurationError {
  code: 'http_error' | 'network_error' | 'timeout' | 'aborted' | 'invalid_response' | 'request_error'
  message: string
  status?: number
}

export interface RumInitResult {
  remoteConfiguration: 'disabled' | 'applied' | 'fallback'
  remoteConfigurationError?: RumRemoteConfigurationError
}

export interface RumBaseInitConfiguration extends InitConfiguration {
  /** Called once after configuration and required Workers are ready. Manual view tracking may still be waiting for startView(). Does not confirm intake delivery. */
  onInitSuccess?: (result: RumInitResult) => void
  /** Called once when this init call fails or is rejected. Remote fetch failures use local configuration and are reported in onInitSuccess instead, if initialization succeeds. */
  onInitError?: (error: RumInitError) => void
  beforeSend?: (event: RumEvent, context?: any) => unknown | undefined
  /** Application ID created from TrueWatch Cloud */
  applicationId: string
  /**
   * Exclude some URLs that affect the accuracy of loadingtime indicators. See the following documentation for details:
   * https://docs.truewatch.com/security/page-performance/#_3
   */
  excludedActivityUrls?: MatchOption[] | undefined
  /**
   * Absolute HTTP(S) strings match the same origin and URL prefix.
   * RegExp and function matchers receive the complete request URL.
   */
  allowedTracingUrls?: Array<MatchOption | TracingOption> | undefined
  /**
   * Whether trace headers may be injected when the current RUM session is not
   * sampled. No RUM data is reported for the unsampled session. Defaults to false.
   */
  allowTraceHeaderWithoutSession?: boolean | undefined
  /**
   * Generates a stable, anonymous Visitor ID for matching XHR and Fetch
   * requests and exposes the same value as `context.visitor_id` on RUM events.
   * This feature is independent from RUM session and tracing sampling.
   */
  visitorId?: VisitorIdConfiguration | undefined
  /** @deprecated Use allowedTracingUrls instead. String origins match scheme, host and port. */
  allowedTracingOrigins?: Array<OriginMatchOption> | undefined
  /** @deprecated Use allowedTracingUrls instead. Function matchers receive the request origin. */
  allowedDDTracingOrigins?: MatchOption[] | undefined
  /** mask-user-input masks editable text and option labels, including text in their descendants. */
  defaultPrivacyLevel?: DefaultPrivacyLevel | undefined
  /**
   * Error session compensation sample rate:
   * - When the session is not sampled by `sessionSampleRate`, if an error occurs during the session, it will be collected according to this ratio.
   * Such sessions will start recording events when an error occurs and continue until the session ends.
   * - Value range 0-100, 100 means collect all error sessions, 0 means ignore error sessions
   */
  sessionOnErrorSampleRate?: number | undefined

  /**
   * Session Replay full collection sample rate:
   * - Used to control the proportion of full data collection for all session replays
   * - Value range 0-100, 100 means full collection, 0 means no collection
   **/
  sessionReplaySampleRate?: number | undefined

  /** Error session replay compensation sample rate:
   * - When the session is not sampled by `sessionReplaySampleRate`, if an error occurs during the session, it will be collected according to this ratio.
   * Such replays will record up to one minute of events before the error occurs and continue recording until the session ends.
   * 100 means collect all; 0 means do not collect.
   */
  sessionReplayOnErrorSampleRate?: number | undefined
  /**
   * Whether to enable user interaction collection.
   */
  trackUserInteractions?: boolean | undefined
  /** @deprecated Use trackUserInteractions instead. */
  trackInteractions?: boolean | undefined
  /**
   * Specify how to get the action data name. By default, it is obtained automatically. You can specify the element's specific attribute name, such as alt, name, title, aria-labelledby, aria-label, data-truewatch-action-name, etc.
   */
  actionNameAttribute?: string | undefined
  /**
   * Enables privacy controls for automatically collected action names. Masked
   * elements use a fixed placeholder and hidden elements do not generate
   * automatic actions. Explicit action name attributes remain available.
   * Defaults to false.
   */
  enablePrivacyForActionName?: boolean | undefined
  trackViewsManually?: boolean | undefined
  /**
   * sessionReplay and compressIntakeRequests data compression are both done in the web worker thread, so by default, you need to allow worker-src blob: under CSP security access, or use workerUrl to host the worker address yourself
   */
  workerUrl?: string
  /**
   * Canvas snapshot encoding is done in a dedicated canvas worker thread. By
   * default it uses an inlined blob worker, or you can host a separate
   * canvas-worker bundle yourself for stricter CSP/security environments.
   */
  replayCanvasWorkerUrl?: string
  /**
   * Compress RUM data request content to reduce bandwidth usage when sending large amounts of data. Compression is done in the Worker thread.
   */
  compressIntakeRequests?: boolean | undefined
  /**
   * Whether to enable remote configuration for data collection. Disabled by default.
   * The remote configuration feature allows you to dynamically modify data collection configuration items without releasing a new version.
   * For example: you can modify the sampling rate, whether to enable user interaction collection, etc. in the remote configuration.
   * The remote configuration feature needs to be enabled in the TrueWatch Cloud console.
   * Requests time out after 10 seconds. Fetch errors fall back to local configuration;
   * onInitSuccess reports this with remoteConfiguration: 'fallback'.
   *
   */
  remoteConfiguration?: boolean | undefined
  /**
   * Configure the trace header format. Defaults to ddtrace. Supports ddtrace,
   * zipkin, zipkin_single_header, w3c_traceparent, w3c_traceparent_64bit,
   * skywalking_v3, and jaeger.
   */
  traceType?: TraceTypeValue
  /**
   * Whether to generate traceID in 128-bit mode, corresponding to traceType. Currently supported types: zipkin, jaeger.
   */
  traceId128Bit?: boolean | undefined
  /**
   * After Fetch/Xhr interception, add extra header-keys to the request header, affected by allowedTracingUrls
   * @param context  Additional information attached to the request, including traceid, spanid, url, etc.
   * @returns Returns a key: value object, the extra keys to be added to the request
   */
  injectTraceHeader?: (content: any) => { [key: string]: string } | undefined
  /**
   * traceId generator, overrides the SDK's internal traceId implementation. Default is not configured.
   * @returns Returns the traceId corresponding to the traceType type.
   */
  generateTraceId?: () => string
  /**
   * Whether to enable longAnimationFrame collection, overriding longtask collection. Currently in debugging stage.
   */
  enableLongAnimationFrame?: boolean | undefined
  /**
   * Whether to mask a node's data in session replay, can be used to implement masking for specific nodes
   * @param node Node object
   * @param privacyLevel Current privacy level
   * @returns true means mask the node, false means do not mask and continue privacyLevel logic
   */
  shouldMaskNode?: (node: Node, privacyLevel: NodePrivacyLevel) => boolean
  /**
   * Whether to enable canvas recording for session replay.
   */
  replayCanvasEnabled?: boolean | undefined
  /**
   * Canvas replay recording mode. Defaults to `auto`.
   * `manual` records only when `snapshotCanvas()` is called.
   * `auto` performs automatic canvas recording.
   */
  replayCanvasMode?: 'manual' | 'auto' | undefined
  /**
   * Canvas replay capture strategy. A number selects snapshot sampling; tune
   * its cadence with replayCanvasAutoInterval and the cooldown/backoff options.
   * `'all'` enables 2D command capture, with automatic snapshot fallback for
   * unsupported replay-fidelity cases. Defaults to a numeric sampling mode.
   */
  replayCanvasSampling?: 'all' | number | undefined
  /**
   * Encoded image mime type used for canvas snapshots.
   */
  replayCanvasMimeType?: string | undefined
  /**
   * Encoded image quality for canvas snapshots. Supports `low`, `medium`, `high`,
   * or a number from 0 to 1 for advanced overrides.
   */
  replayCanvasQuality?: 'low' | 'medium' | 'high' | number | undefined
  /**
   * Maximum canvas edge size before downscaling for encoding.
   */
  replayCanvasMaxCanvasSize?: number | undefined
  /**
   * Maximum encoded bytes allowed for a single canvas snapshot.
   */
  replayCanvasMaxEncodedBytes?: number | undefined
  /**
   * Maximum number of concurrent canvas encoding tasks.
   */
  replayCanvasMaxConcurrentEncodes?: number | undefined
  /**
   * Whether canvas mutations should be flushed into a replay segment immediately.
   */
  replayCanvasFlushImmediately?: boolean | undefined
  /**
   * Per-canvas auto snapshot target interval in milliseconds when
   * `replayCanvasMode` is `auto`. Actual cadence can be lower when multiple
   * canvases share the global capture budget.
   */
  replayCanvasAutoInterval?: number | undefined
  /**
   * Minimum per-canvas cooldown in milliseconds after a successful auto snapshot.
   */
  replayCanvasAutoCooldown?: number | undefined
  /**
   * Time in milliseconds before unchanged lightweight signatures are
   * revalidated with a full encode. Lightweight probes continue at a bounded,
   * adaptive cadence during this window.
   */
  replayCanvasAutoUnchangedBackoff?: number | undefined
  /**
   * Backoff in milliseconds after an auto snapshot fails.
   */
  replayCanvasAutoFailureBackoff?: number | undefined
  /**
   * Maximum number of canvases processed in a single auto snapshot run.
   */
  replayCanvasAutoMaxPerRun?: number | undefined
  /**
   * Canvas recording honors inherited privacy and shouldMaskNode. Returning `false` skips the canvas.
   * Returning a number assigns auto mode priority, where higher values are processed first.
   */
  shouldRecordCanvas?:
    | ((canvas: HTMLCanvasElement) => boolean | number | undefined)
    | undefined
}
export type RumInitConfiguration = RumBaseInitConfiguration &
  DatakitInitConfiguration
export type RumSiteInitConfiguration = RumBaseInitConfiguration &
  SiteInitConfiguration
/** @deprecated Use RumInitConfiguration with datakitOrigin instead. */
export type RumLegacyInitConfiguration = RumBaseInitConfiguration &
  LegacyDatakitInitConfiguration

/** Transport payload shared by RUM and Logs. */
export interface HttpRequestPayload {
  data: BodyInit
  bytesCount: number
  type?: string
  encoding?: string
  /** @internal */
  $rExitBytesCount?: number
  /** @internal */
  $rEnforceOrder?: boolean
  /** @internal */
  $rKeepalive?: boolean
  /** @internal */
  $rIsValid?: () => boolean
  /** @internal */
  $rOnPermanentDrop?: (reason: string) => void
}
export interface HttpRequestExitResult {
  /** Exit budget consumed by queued or possibly queued beacon attempts. */
  $rBytesCount: number
  /** A beacon invocation threw with unknown admission. */
  $rUnconfirmed?: true
  $rCurrentPayloadSent: boolean
  /** The current payload remains owned by the regular upload/retry queue. */
  $rPending: boolean
}
export interface HttpRequest {
  /**
   * Online network errors and ordered upload timeouts share a three-retry budget per batch.
   * Ordinary batches also retry HTTP 408, HTTP 429 and server errors.
   */
  send(payload: HttpRequestPayload): void
  /** Exit batches retry explicit HTTP 429 refusals only. */
  sendOnExit(payload: HttpRequestPayload, bytesBudget?: number): HttpRequestExitResult | void
  /** @internal */
  $rFlushOnExit?(bytesBudget: number, payload?: HttpRequestPayload): number
  /** @internal */
  $rDrainOnExit(bytesBudget: number): {
    $rBytesCount: number
    $rAllPayloadsSent: boolean
    $rUnconfirmed?: true
    $rPending?: boolean
  }
  /** @internal */
  $rPendingBytes(): number
}
export declare function createHttpRequest(
  endpointUrl: string,
  bytesLimit: number,
  retryMaxSize: number | undefined,
  reportError: (error: Context) => void
): HttpRequest

/** SDK-private collection selection; does not modify the host Map. */
export declare const SDKMap: MapConstructor

/** Shared SDK transport primitives. */
export interface Subscription {
  unsubscribe(): void
}
export interface Subscribable<T> {
  subscribe(callback: (event: T) => void): Subscription
}
export type PageExitReason = 'visibility_hidden' | 'before_unload' | 'page_hide' | 'page_frozen' | 'page_terminated'
export interface PageExitEvent {
  reason: PageExitReason
  /** @internal Runs if a beforeunload is canceled and the document survives. */
  $rOnCancel?: (callback: () => void) => void
}
export type FlushReason = PageExitReason | 'duration_limit' | 'bytes_limit' | 'messages_limit'
  | 'session_expire' | 'view_created' | 'session_forced'
export interface FlushEvent {
  reason: FlushReason
  messagesCount: number
  bytesCount: number
}
export interface FlushController {
  flushObservable: Subscribable<FlushEvent>
  /** Synchronous preparation; all flushes during notification retain the exit reason. */
  prepareUrgentFlushObservable: Subscribable<PageExitEvent>
  getMessagesCount(): number
  notifyBeforeAddMessage(estimatedMessageBytesCount: number): void
  notifyAfterAddMessage(messageBytesCountDiff?: number): void
  notifyAfterRemoveMessage(messageBytesCount: number, keepDurationLimitTimeout?: boolean): void
}
export declare function createFlushController(options: {
  messagesLimit: number
  bytesLimit: number
  durationLimit: number
  pageExitObservable: Subscribable<PageExitEvent>
  sessionExpireObservable: Subscribable<void>
  flushRequestObservable?: Subscribable<FlushReason>
}): FlushController

export interface BatchEncoderResult {
  output: string | Uint8Array
  outputBytesCount: number
  /** Encoding passed to intake; omitted for uncompressed output. */
  encoding?: string
  rawBytesCount?: number
  /** Raw writes still pending when finishing synchronously. */
  pendingData?: string[]
  /** Worker errors and thrown values are forwarded without normalization. */
  error?: unknown
}
export interface BatchEncoder {
  isAsync: boolean
  isEmpty(): boolean
  estimateEncodedBytesCount(data: string | number): number
  write(data: string, callback?: (bytesCount: number, error?: unknown) => void): void
  finish(callback: (result: BatchEncoderResult) => void): void
  finishSync(): BatchEncoderResult
}
export interface BatchConfiguration {
  batchMessagesLimit: number
  batchBytesLimit: number
  flushTimeout: number
  messageBytesLimit: number
  /** Retry limit for retryable upload failures. */
  retryMaxSize?: number
  sendContentTypeByJson?: boolean
}
export interface PreparedBatch {
  flushObservable: Subscribable<FlushEvent>
  prepareUrgentFlushObservable: Subscribable<PageExitEvent>
  add(message: RumEvent): void
  upsert(message: RumEvent, key: string): void
  stop(): void
}
export declare function startBatchWithReplica(
  configuration: BatchConfiguration,
  primary: {
    endpoint?: string
    request?: HttpRequest
    encoder: BatchEncoder
    encoderFallback?: () => BatchEncoder
    flushRequestObservable?: Subscribable<FlushReason>
  },
  reportError: (error: Context) => void,
  pageExitObservable: Subscribable<PageExitEvent>,
  sessionExpireObservable: Subscribable<void>,
  batchFactoryImp?: (options: {
    encoder: BatchEncoder
    encoderFallback?: () => BatchEncoder
    request: HttpRequest
    flushController: FlushController
    bytesLimit: number
    messageBytesLimit: number
    sendContentTypeByJson?: boolean
  }) => Pick<PreparedBatch, 'add' | 'upsert' | 'stop'> & { flushController: FlushController }
): PreparedBatch
