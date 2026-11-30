import {
  createFlushController,
  startBatchWithReplica,
  ConsoleApiName,
  DefaultPrivacyLevel,
  NodePrivacyLevel,
  TraceType as CoreTraceType,
  type DatakitInitConfiguration,
  type LegacyDatakitInitConfiguration,
  type MatchOption as CoreMatchOption,
  type OriginMatchOption as CoreOriginMatchOption,
  type TracingOption as CoreTracingOption,
  type TraceTypeValue as CoreTraceTypeValue
} from '@cloudcare/browser-core'

// The preparation event must retain the full exit payload across both exports.
const terminalExitReason: import('@cloudcare/browser-core').PageExitReason = 'page_terminated'
declare const controller: ReturnType<typeof createFlushController>
declare const preparedBatch: ReturnType<typeof startBatchWithReplica>
;[controller, preparedBatch].forEach(batch => {
  batch.prepareUrgentFlushObservable.subscribe(event => {
    const reason: import('@cloudcare/browser-core').PageExitReason = event.reason
    event.$rOnCancel?.(() => {})
    // @ts-expect-error A regular threshold flush cannot be an exit preparation event.
    const invalid: 'bytes_limit' = event.reason
    void [reason, invalid]
  }).unsubscribe()
})
import {
  datafluxRum,
  TraceType,
  type MatchOption,
  type OriginMatchOption,
  type TracingOption,
  type TraceTypeValue,
  type RumInitConfiguration,
  type RumLegacyInitConfiguration,
  type RumSiteInitConfiguration
} from '@cloudcare/browser-rum'
import type { RumEvent, RumSyntheticsContext } from '@cloudcare/browser-rum'
import type { RumEvent as SlimRumEvent, RumSyntheticsContext as SlimSyntheticsContext } from '@cloudcare/browser-rum-slim'
import {
  datafluxRum as slimRum,
  TraceType as SlimTraceType,
  type MatchOption as SlimMatchOption,
  type OriginMatchOption as SlimOriginMatchOption,
  type TracingOption as SlimTracingOption,
  type TraceTypeValue as SlimTraceTypeValue,
  type RumSlimInitConfiguration,
  type RumSlimLegacyInitConfiguration,
  type RumSlimSiteInitConfiguration
} from '@cloudcare/browser-rum-slim'
import {
  datafluxLogs,
  type HandlerType,
  type Logger,
  type LoggerConfiguration,
  type LogsBaseInitConfiguration,
  type LogsInitConfiguration,
  type LogsLegacyInitConfiguration,
  type LogsSiteConfiguration,
  type LogsMessage,
  type StatusType
} from '@cloudcare/browser-logs'

// Consumers must be able to use every documented string with either SDK.
const traceTypes = [
  'ddtrace',
  'zipkin',
  'zipkin_single_header',
  'w3c_traceparent',
  'w3c_traceparent_64bit',
  'skywalking_v3',
  'jaeger'
] as const
const datakit = { applicationId: 'type-check', datakitOrigin: 'https://intake.example.com' }
const openway = { applicationId: 'type-check', site: 'https://intake.example.com', clientToken: 'fixture' }
window._GUANCE_SYNTHETICS_PUBLIC_ID = 'browser-test'
window._GUANCE_SYNTHETICS_RESULT_ID = 'execution-1'
// @ts-expect-error Synthetics identifiers must be strings.
window._GUANCE_SYNTHETICS_RESULT_ID = 123
const synthetics: RumSyntheticsContext = { test_id: 'browser-test', result_id: 'execution-1' }
const slimSynthetics: SlimSyntheticsContext = synthetics
const rumEvent: RumEvent = { synthetics }
const slimEvent: SlimRumEvent = { synthetics: slimSynthetics }
const readSynthetics = (event: RumEvent) => {
  const resultId: string | undefined = event.synthetics?.result_id
  // @ts-expect-error Result IDs are not numbers.
  const invalid: number | undefined = event.synthetics?.result_id
  void [resultId, invalid]
}
datafluxRum.init({ ...openway, beforeSend: readSynthetics })
slimRum.init({ ...openway, beforeSend: readSynthetics })
const initCallbacks = {
  onInitSuccess(result: import('@cloudcare/browser-rum').RumInitResult) {
    const state: 'disabled' | 'applied' | 'fallback' = result.remoteConfiguration
    const remoteError: import('@cloudcare/browser-rum-slim').RumRemoteConfigurationError | undefined = result.remoteConfigurationError
    void [state, remoteError]
  },
  onInitError(error: import('@cloudcare/browser-rum-slim').RumInitError) {
    const message: string = error.message
    // @ts-expect-error Error codes have a defined string union.
    const code: number = error.code
    void [message, code]
  }
}
datafluxRum.init({ ...openway, ...initCallbacks, remoteConfiguration: true })
slimRum.init({ ...datakit, ...initCallbacks, remoteConfiguration: true })
datafluxRum.init({ ...datakit, onInitSuccess(result) {
  // @ts-expect-error Initialization state is not a boolean.
  const state: boolean = result.remoteConfiguration
  void state
} })
void [rumEvent, slimEvent]
const coreTraceTypes: CoreTraceTypeValue[] = [...traceTypes]
const rumTraceTypes: TraceTypeValue[] = [...traceTypes]
const slimTraceTypes: SlimTraceTypeValue[] = [...traceTypes]
void [coreTraceTypes, rumTraceTypes, slimTraceTypes]
// Check each key against an independent literal, so swapped declaration values
// cannot pass merely because the overall union still contains all seven values.
const expectedTraceTypeMap = {
  DDTRACE: 'ddtrace',
  ZIPKIN_MULTI_HEADER: 'zipkin',
  ZIPKIN_SINGLE_HEADER: 'zipkin_single_header',
  W3C_TRACEPARENT: 'w3c_traceparent',
  W3C_TRACEPARENT_64: 'w3c_traceparent_64bit',
  SKYWALKING_V3: 'skywalking_v3',
  JAEGER: 'jaeger'
} as const
const constantMaps: Array<typeof expectedTraceTypeMap> = [CoreTraceType, TraceType, SlimTraceType]
void constantMaps

// Preserve every original enum member type and its exact literal value.
const coreMembers: readonly [
  CoreTraceType.DDTRACE,
  CoreTraceType.ZIPKIN_MULTI_HEADER,
  CoreTraceType.ZIPKIN_SINGLE_HEADER,
  CoreTraceType.W3C_TRACEPARENT,
  CoreTraceType.W3C_TRACEPARENT_64,
  CoreTraceType.SKYWALKING_V3,
  CoreTraceType.JAEGER
] = [
  CoreTraceType.DDTRACE,
  CoreTraceType.ZIPKIN_MULTI_HEADER,
  CoreTraceType.ZIPKIN_SINGLE_HEADER,
  CoreTraceType.W3C_TRACEPARENT,
  CoreTraceType.W3C_TRACEPARENT_64,
  CoreTraceType.SKYWALKING_V3,
  CoreTraceType.JAEGER
]
const rumMembers: readonly [
  TraceType.DDTRACE,
  TraceType.ZIPKIN_MULTI_HEADER,
  TraceType.ZIPKIN_SINGLE_HEADER,
  TraceType.W3C_TRACEPARENT,
  TraceType.W3C_TRACEPARENT_64,
  TraceType.SKYWALKING_V3,
  TraceType.JAEGER
] = [
  TraceType.DDTRACE,
  TraceType.ZIPKIN_MULTI_HEADER,
  TraceType.ZIPKIN_SINGLE_HEADER,
  TraceType.W3C_TRACEPARENT,
  TraceType.W3C_TRACEPARENT_64,
  TraceType.SKYWALKING_V3,
  TraceType.JAEGER
]
const slimMembers: readonly [
  SlimTraceType.DDTRACE,
  SlimTraceType.ZIPKIN_MULTI_HEADER,
  SlimTraceType.ZIPKIN_SINGLE_HEADER,
  SlimTraceType.W3C_TRACEPARENT,
  SlimTraceType.W3C_TRACEPARENT_64,
  SlimTraceType.SKYWALKING_V3,
  SlimTraceType.JAEGER
] = [
  SlimTraceType.DDTRACE,
  SlimTraceType.ZIPKIN_MULTI_HEADER,
  SlimTraceType.ZIPKIN_SINGLE_HEADER,
  SlimTraceType.W3C_TRACEPARENT,
  SlimTraceType.W3C_TRACEPARENT_64,
  SlimTraceType.SKYWALKING_V3,
  SlimTraceType.JAEGER
]
const expectedMembers: Array<typeof traceTypes> = [coreMembers, rumMembers, slimMembers]
void expectedMembers

// Enum constants must retain their use in downstream enums, const enums and
// import-equals value aliases, not just ordinary property access.
enum CoreAppTraceFormat {
  DDTRACE = CoreTraceType.DDTRACE,
  ZIPKIN_MULTI_HEADER = CoreTraceType.ZIPKIN_MULTI_HEADER,
  ZIPKIN_SINGLE_HEADER = CoreTraceType.ZIPKIN_SINGLE_HEADER,
  W3C_TRACEPARENT = CoreTraceType.W3C_TRACEPARENT,
  W3C_TRACEPARENT_64 = CoreTraceType.W3C_TRACEPARENT_64,
  SKYWALKING_V3 = CoreTraceType.SKYWALKING_V3,
  JAEGER = CoreTraceType.JAEGER
}
const enum CoreConstAppTraceFormat {
  DDTRACE = CoreTraceType.DDTRACE,
  ZIPKIN_MULTI_HEADER = CoreTraceType.ZIPKIN_MULTI_HEADER,
  ZIPKIN_SINGLE_HEADER = CoreTraceType.ZIPKIN_SINGLE_HEADER,
  W3C_TRACEPARENT = CoreTraceType.W3C_TRACEPARENT,
  W3C_TRACEPARENT_64 = CoreTraceType.W3C_TRACEPARENT_64,
  SKYWALKING_V3 = CoreTraceType.SKYWALKING_V3,
  JAEGER = CoreTraceType.JAEGER
}
import CoreDDTRACE = CoreTraceType.DDTRACE
import CoreZIPKIN_MULTI_HEADER = CoreTraceType.ZIPKIN_MULTI_HEADER
import CoreZIPKIN_SINGLE_HEADER = CoreTraceType.ZIPKIN_SINGLE_HEADER
import CoreW3C_TRACEPARENT = CoreTraceType.W3C_TRACEPARENT
import CoreW3C_TRACEPARENT_64 = CoreTraceType.W3C_TRACEPARENT_64
import CoreSKYWALKING_V3 = CoreTraceType.SKYWALKING_V3
import CoreJAEGER = CoreTraceType.JAEGER
enum RumAppTraceFormat {
  DDTRACE = TraceType.DDTRACE,
  ZIPKIN_MULTI_HEADER = TraceType.ZIPKIN_MULTI_HEADER,
  ZIPKIN_SINGLE_HEADER = TraceType.ZIPKIN_SINGLE_HEADER,
  W3C_TRACEPARENT = TraceType.W3C_TRACEPARENT,
  W3C_TRACEPARENT_64 = TraceType.W3C_TRACEPARENT_64,
  SKYWALKING_V3 = TraceType.SKYWALKING_V3,
  JAEGER = TraceType.JAEGER
}
const enum RumConstAppTraceFormat {
  DDTRACE = TraceType.DDTRACE,
  ZIPKIN_MULTI_HEADER = TraceType.ZIPKIN_MULTI_HEADER,
  ZIPKIN_SINGLE_HEADER = TraceType.ZIPKIN_SINGLE_HEADER,
  W3C_TRACEPARENT = TraceType.W3C_TRACEPARENT,
  W3C_TRACEPARENT_64 = TraceType.W3C_TRACEPARENT_64,
  SKYWALKING_V3 = TraceType.SKYWALKING_V3,
  JAEGER = TraceType.JAEGER
}
import RumDDTRACE = TraceType.DDTRACE
import RumZIPKIN_MULTI_HEADER = TraceType.ZIPKIN_MULTI_HEADER
import RumZIPKIN_SINGLE_HEADER = TraceType.ZIPKIN_SINGLE_HEADER
import RumW3C_TRACEPARENT = TraceType.W3C_TRACEPARENT
import RumW3C_TRACEPARENT_64 = TraceType.W3C_TRACEPARENT_64
import RumSKYWALKING_V3 = TraceType.SKYWALKING_V3
import RumJAEGER = TraceType.JAEGER
enum SlimAppTraceFormat {
  DDTRACE = SlimTraceType.DDTRACE,
  ZIPKIN_MULTI_HEADER = SlimTraceType.ZIPKIN_MULTI_HEADER,
  ZIPKIN_SINGLE_HEADER = SlimTraceType.ZIPKIN_SINGLE_HEADER,
  W3C_TRACEPARENT = SlimTraceType.W3C_TRACEPARENT,
  W3C_TRACEPARENT_64 = SlimTraceType.W3C_TRACEPARENT_64,
  SKYWALKING_V3 = SlimTraceType.SKYWALKING_V3,
  JAEGER = SlimTraceType.JAEGER
}
const enum SlimConstAppTraceFormat {
  DDTRACE = SlimTraceType.DDTRACE,
  ZIPKIN_MULTI_HEADER = SlimTraceType.ZIPKIN_MULTI_HEADER,
  ZIPKIN_SINGLE_HEADER = SlimTraceType.ZIPKIN_SINGLE_HEADER,
  W3C_TRACEPARENT = SlimTraceType.W3C_TRACEPARENT,
  W3C_TRACEPARENT_64 = SlimTraceType.W3C_TRACEPARENT_64,
  SKYWALKING_V3 = SlimTraceType.SKYWALKING_V3,
  JAEGER = SlimTraceType.JAEGER
}
import SlimDDTRACE = SlimTraceType.DDTRACE
import SlimZIPKIN_MULTI_HEADER = SlimTraceType.ZIPKIN_MULTI_HEADER
import SlimZIPKIN_SINGLE_HEADER = SlimTraceType.ZIPKIN_SINGLE_HEADER
import SlimW3C_TRACEPARENT = SlimTraceType.W3C_TRACEPARENT
import SlimW3C_TRACEPARENT_64 = SlimTraceType.W3C_TRACEPARENT_64
import SlimSKYWALKING_V3 = SlimTraceType.SKYWALKING_V3
import SlimJAEGER = SlimTraceType.JAEGER
const enumExpressionMembers: Array<typeof traceTypes> = [
  [
    CoreAppTraceFormat.DDTRACE,
    CoreAppTraceFormat.ZIPKIN_MULTI_HEADER,
    CoreAppTraceFormat.ZIPKIN_SINGLE_HEADER,
    CoreAppTraceFormat.W3C_TRACEPARENT,
    CoreAppTraceFormat.W3C_TRACEPARENT_64,
    CoreAppTraceFormat.SKYWALKING_V3,
    CoreAppTraceFormat.JAEGER
  ],
  [
    CoreConstAppTraceFormat.DDTRACE,
    CoreConstAppTraceFormat.ZIPKIN_MULTI_HEADER,
    CoreConstAppTraceFormat.ZIPKIN_SINGLE_HEADER,
    CoreConstAppTraceFormat.W3C_TRACEPARENT,
    CoreConstAppTraceFormat.W3C_TRACEPARENT_64,
    CoreConstAppTraceFormat.SKYWALKING_V3,
    CoreConstAppTraceFormat.JAEGER
  ],
  [CoreDDTRACE, CoreZIPKIN_MULTI_HEADER, CoreZIPKIN_SINGLE_HEADER, CoreW3C_TRACEPARENT, CoreW3C_TRACEPARENT_64, CoreSKYWALKING_V3, CoreJAEGER],
  [
    RumAppTraceFormat.DDTRACE,
    RumAppTraceFormat.ZIPKIN_MULTI_HEADER,
    RumAppTraceFormat.ZIPKIN_SINGLE_HEADER,
    RumAppTraceFormat.W3C_TRACEPARENT,
    RumAppTraceFormat.W3C_TRACEPARENT_64,
    RumAppTraceFormat.SKYWALKING_V3,
    RumAppTraceFormat.JAEGER
  ],
  [
    RumConstAppTraceFormat.DDTRACE,
    RumConstAppTraceFormat.ZIPKIN_MULTI_HEADER,
    RumConstAppTraceFormat.ZIPKIN_SINGLE_HEADER,
    RumConstAppTraceFormat.W3C_TRACEPARENT,
    RumConstAppTraceFormat.W3C_TRACEPARENT_64,
    RumConstAppTraceFormat.SKYWALKING_V3,
    RumConstAppTraceFormat.JAEGER
  ],
  [RumDDTRACE, RumZIPKIN_MULTI_HEADER, RumZIPKIN_SINGLE_HEADER, RumW3C_TRACEPARENT, RumW3C_TRACEPARENT_64, RumSKYWALKING_V3, RumJAEGER],
  [
    SlimAppTraceFormat.DDTRACE,
    SlimAppTraceFormat.ZIPKIN_MULTI_HEADER,
    SlimAppTraceFormat.ZIPKIN_SINGLE_HEADER,
    SlimAppTraceFormat.W3C_TRACEPARENT,
    SlimAppTraceFormat.W3C_TRACEPARENT_64,
    SlimAppTraceFormat.SKYWALKING_V3,
    SlimAppTraceFormat.JAEGER
  ],
  [
    SlimConstAppTraceFormat.DDTRACE,
    SlimConstAppTraceFormat.ZIPKIN_MULTI_HEADER,
    SlimConstAppTraceFormat.ZIPKIN_SINGLE_HEADER,
    SlimConstAppTraceFormat.W3C_TRACEPARENT,
    SlimConstAppTraceFormat.W3C_TRACEPARENT_64,
    SlimConstAppTraceFormat.SKYWALKING_V3,
    SlimConstAppTraceFormat.JAEGER
  ],
  [SlimDDTRACE, SlimZIPKIN_MULTI_HEADER, SlimZIPKIN_SINGLE_HEADER, SlimW3C_TRACEPARENT, SlimW3C_TRACEPARENT_64, SlimSKYWALKING_V3, SlimJAEGER]
]
void enumExpressionMembers

for (const traceType of traceTypes) {
  datafluxRum.init({ ...datakit, traceType })
  slimRum.init({ ...datakit, traceType })
  datafluxRum.init({ ...openway, traceType, allowedTracingUrls: [{ match: /api/, traceType }] })
  slimRum.init({ ...openway, traceType, allowedTracingUrls: [{ match: /api/, traceType }] })
}

// Keep value imports as well as type imports usable at the consumer entry point.
for (const traceType of [CoreTraceType.DDTRACE, TraceType.DDTRACE, SlimTraceType.DDTRACE]) {
  datafluxRum.init({ ...datakit, traceType, allowedTracingUrls: [{ match: 'https://api.example.com', traceType }] })
  slimRum.init({ ...datakit, traceType, allowedTracingUrls: [{ match: 'https://api.example.com', traceType }] })
}
datafluxRum.init(datakit)
slimRum.init(datakit)

const matchers: MatchOption[] = ['https://api.example.com', /api/, (url) => url.includes('/api')]
const coreMatchers: CoreMatchOption[] = matchers
const slimMatchers: SlimMatchOption[] = matchers
const origins: OriginMatchOption[] = ['https://api.example.com', /api/]
const coreOrigins: CoreOriginMatchOption[] = origins
const slimOrigins: SlimOriginMatchOption[] = origins
const tracing: TracingOption = { match: (url) => url.includes('/api'), traceType: 'ddtrace' }
const coreTracing: CoreTracingOption = tracing
const slimTracing: SlimTracingOption = tracing
void [coreMatchers, slimMatchers, coreOrigins, slimOrigins, coreTracing, slimTracing]

const rumConfiguration: RumInitConfiguration = { ...datakit, traceType: 'zipkin' }
const rumSiteConfiguration: RumSiteInitConfiguration = { ...openway, traceType: 'jaeger' }
const slimConfiguration: RumSlimInitConfiguration = { ...datakit, traceType: 'zipkin' }
const slimSiteConfiguration: RumSlimSiteInitConfiguration = { ...openway, traceType: 'jaeger' }
datafluxRum.init(rumConfiguration)
datafluxRum.init(rumSiteConfiguration)
slimRum.init(slimConfiguration)
slimRum.init(slimSiteConfiguration)

// Retain documented compatibility aliases without weakening the required
// endpoint on existing named configuration types or their interface extensions.
interface ExtendedDatakitConfiguration extends DatakitInitConfiguration {}
interface ExtendedRumConfiguration extends RumInitConfiguration {}
interface ExtendedSlimConfiguration extends RumSlimInitConfiguration {}
interface ExtendedLogsConfiguration extends LogsSiteConfiguration {}
const modernEndpoints: string[] = [
  ({} as ExtendedDatakitConfiguration).datakitOrigin,
  ({} as ExtendedRumConfiguration).datakitOrigin,
  ({} as ExtendedSlimConfiguration).datakitOrigin,
  ({} as ExtendedLogsConfiguration).datakitOrigin
]
void modernEndpoints
const legacyDatakit: LegacyDatakitInitConfiguration = { datakitUrl: datakit.datakitOrigin }
const legacyRum: RumLegacyInitConfiguration = { applicationId: datakit.applicationId, ...legacyDatakit }
const legacySlim: RumSlimLegacyInitConfiguration = legacyRum
const legacyLogs: LogsLegacyInitConfiguration = legacyDatakit
datafluxRum.init(legacyRum)
slimRum.init(legacySlim)
datafluxLogs.init(legacyLogs)
// Existing consumers can provide both the modern and legacy address names.
datafluxRum.init({ ...datakit, datakitUrl: datakit.datakitOrigin })
slimRum.init({ ...datakit, datakitUrl: datakit.datakitOrigin })
datafluxLogs.init({ datakitOrigin: datakit.datakitOrigin, datakitUrl: datakit.datakitOrigin })
const legacyOptions = {
  sampleRate: 80,
  trackInteractions: true,
  allowedDDTracingOrigins: ['https://api.example.com', /api/, (origin: string) => origin.includes('example.com')]
}
datafluxRum.init({ applicationId: 'type-check', datakitUrl: datakit.datakitOrigin, ...legacyOptions })
slimRum.init({ applicationId: 'type-check', datakitUrl: datakit.datakitOrigin, ...legacyOptions })
datafluxLogs.init({ datakitUrl: datakit.datakitOrigin, sampleRate: 80 })
datafluxRum.init({ ...datakit, ...legacyOptions, trackUserInteractions: false, sessionSampleRate: 50 })
slimRum.init({ ...openway, ...legacyOptions })
datafluxLogs.init({ ...openway, sampleRate: 80 })

// Read-back unions must include the configurations accepted during init.
const rumReadBack: ReturnType<typeof datafluxRum.getInitConfiguration> = legacyRum
const slimReadBack: ReturnType<typeof slimRum.getInitConfiguration> = legacySlim
const logsReadBack: ReturnType<typeof datafluxLogs.getInitConfiguration> = legacyLogs
void [rumReadBack, slimReadBack, logsReadBack]
// Adding legacy return branches must preserve existing property narrowing.
const currentRumConfiguration = datafluxRum.getInitConfiguration()
if (currentRumConfiguration && 'datakitOrigin' in currentRumConfiguration) {
  const endpoint: string = currentRumConfiguration.datakitOrigin
  endpoint.toLowerCase()
}
const currentSlimConfiguration = slimRum.getInitConfiguration()
const currentRumTraceType: TraceTypeValue | undefined = currentRumConfiguration?.traceType
const currentSlimTraceType: SlimTraceTypeValue | undefined = currentSlimConfiguration?.traceType
void [currentRumTraceType, currentSlimTraceType]
if (currentSlimConfiguration && 'datakitOrigin' in currentSlimConfiguration) {
  const endpoint: string = currentSlimConfiguration.datakitOrigin
  endpoint.toLowerCase()
}
const currentLogsConfiguration = datafluxLogs.getInitConfiguration()
if (currentLogsConfiguration && 'datakitOrigin' in currentLogsConfiguration) {
  const endpoint: string = currentLogsConfiguration.datakitOrigin
  endpoint.toLowerCase()
}
// @ts-expect-error modern named DataKit configuration still requires datakitOrigin
const missingModernDatakit: DatakitInitConfiguration = legacyDatakit
// @ts-expect-error modern named RUM configuration still requires datakitOrigin
const missingModernRum: RumInitConfiguration = legacyRum
// @ts-expect-error modern named Slim configuration still requires datakitOrigin
const missingModernSlim: RumSlimInitConfiguration = legacySlim
// @ts-expect-error modern named Logs DataKit configuration still requires datakitOrigin
const missingModernLogs: LogsSiteConfiguration = legacyLogs
// @ts-expect-error RUM must have an intake endpoint
datafluxRum.init({ applicationId: 'type-check', ...legacyOptions })
// @ts-expect-error Slim must have an intake endpoint
slimRum.init({ applicationId: 'type-check', ...legacyOptions })
// @ts-expect-error Logs must have an intake endpoint
datafluxLogs.init({ sampleRate: 80 })
// @ts-expect-error an undefined legacy endpoint does not satisfy the required address
datafluxRum.init({ applicationId: 'type-check', datakitUrl: undefined })
// @ts-expect-error public OpenWay integration still requires its token
slimRum.init({ applicationId: 'type-check', site: openway.site })
// @ts-expect-error public OpenWay integration still requires its site
datafluxLogs.init({ clientToken: openway.clientToken })
// @ts-expect-error legacy sample rates must be numbers
datafluxRum.init({ ...datakit, sampleRate: '80' })
// @ts-expect-error legacy interaction tracking must be a boolean
slimRum.init({ ...datakit, trackInteractions: 'true' })
// @ts-expect-error legacy tracing origins must be supported matchers
datafluxRum.init({ ...datakit, allowedDDTracingOrigins: [42] })
// @ts-expect-error legacy Slim configurations must not expose replay settings
slimRum.init({ ...legacySlim, sessionReplaySampleRate: 100 })
void [missingModernDatakit, missingModernRum, missingModernSlim, missingModernLogs]

// An invalid value must remain a compile error; widening a type to string or any
// makes @ts-expect-error fail and therefore cannot silently pass this suite.
// @ts-expect-error unknown trace type
datafluxRum.init({ ...datakit, traceType: 'unknown-tracer' })
// @ts-expect-error unknown trace type
slimRum.init({ ...datakit, traceType: 'unknown-tracer' })
// @ts-expect-error unknown nested trace type
datafluxRum.init({ ...datakit, allowedTracingUrls: [{ match: /api/, traceType: 'unknown-tracer' }] })
// @ts-expect-error unknown nested trace type
slimRum.init({ ...datakit, allowedTracingUrls: [{ match: /api/, traceType: 'unknown-tracer' }] })
// @ts-expect-error trace matchers cannot be numbers
const invalidTracing: TracingOption = { match: 42, traceType: 'ddtrace' }
// @ts-expect-error origin matchers do not accept functions
const invalidOrigin: OriginMatchOption = (url: string) => url.includes('/api')
// @ts-expect-error public constants are readonly
TraceType.DDTRACE = 'ddtrace'
// @ts-expect-error Slim configurations must not expose replay settings
const invalidSlimConfiguration: RumSlimInitConfiguration = { ...datakit, sessionReplaySampleRate: 100 }
void [invalidTracing, invalidOrigin, invalidSlimConfiguration]

// Other public constant/value unions must accept their documented literals.
const consoleMethods: ConsoleApiName[] = ['log', 'debug', 'info', 'warn', 'error']
datafluxLogs.init({ datakitOrigin: datakit.datakitOrigin, forwardConsoleLogs: consoleMethods })
datafluxLogs.init({ datakitOrigin: datakit.datakitOrigin, forwardConsoleLogs: [ConsoleApiName.error] })
datafluxLogs.init({ datakitOrigin: datakit.datakitOrigin, forwardConsoleLogs: 'all', forwardReports: 'all' })
datafluxLogs.init({ datakitOrigin: datakit.datakitOrigin, forwardReports: ['intervention', 'deprecation', 'csp_violation'] })
// @ts-expect-error unknown console method
datafluxLogs.init({ datakitOrigin: datakit.datakitOrigin, forwardConsoleLogs: ['unknown-method'] })
// @ts-expect-error unknown report type
datafluxLogs.init({ datakitOrigin: datakit.datakitOrigin, forwardReports: ['unknown-report'] })
const logsBaseConfiguration: LogsBaseInitConfiguration = { forwardConsoleLogs: 'all' }
const logsConfiguration: LogsInitConfiguration = { ...openway, ...logsBaseConfiguration }
const logsSiteConfiguration: LogsSiteConfiguration = { ...datakit, ...logsBaseConfiguration }
datafluxLogs.init(logsConfiguration)
datafluxLogs.init(logsSiteConfiguration)
const loggerConfiguration: LoggerConfiguration = { level: 'notice', handler: ['console', 'http'], context: { component: 'fixture' } }
const logger: Logger = datafluxLogs.createLogger('fixture', loggerConfiguration)
const statuses: StatusType[] = ['ok', 'debug', 'info', 'notice', 'warn', 'error', 'critical', 'alert', 'emerg']
for (const status of statuses) {
  logger.setLevel(status)
  logger.log('fixture', {}, status)
  logger[status]('fixture', { component: 'fixture' }, new Error('fixture'))
}
const handlers: HandlerType[] = ['console', 'http', 'silent']
logger.setHandler(handlers)
const logsMessage: LogsMessage = { message: 'fixture', status: 'critical', context: { component: 'fixture' } }
void logsMessage
// @ts-expect-error unknown logger level
datafluxLogs.createLogger('fixture', { level: 'unknown-level' })
// @ts-expect-error unknown logger handler
datafluxLogs.createLogger('fixture', { handler: 'unknown-handler' })
// @ts-expect-error unknown log status
logger.log('fixture', {}, 'unknown-status')
const privacyLevels: DefaultPrivacyLevel[] = ['allow', 'mask', 'mask-user-input']
const nodePrivacyLevels: NodePrivacyLevel[] = [
  'ignore', 'hidden', ...privacyLevels, NodePrivacyLevel.ALLOW, NodePrivacyLevel.MASK
]
datafluxRum.init({ ...datakit, defaultPrivacyLevel: DefaultPrivacyLevel.MASK })
slimRum.init({ ...datakit, defaultPrivacyLevel: 'mask-user-input' })
// @ts-expect-error unknown node privacy level
const invalidNodePrivacy: NodePrivacyLevel = 'unknown-privacy'
void [nodePrivacyLevels, invalidNodePrivacy]
