import type {
  Context,
  RumInitConfiguration,
  RumLegacyInitConfiguration,
  RumSiteInitConfiguration,
  User
} from '@cloudcare/browser-core'
export { TraceType } from '@cloudcare/browser-core'
export type {
  Context,
  User,
  RumEvent,
  RumFetchResourceEvent,
  RumSyntheticsContext,
  RumInitResult,
  RumInitError,
  RumRemoteConfigurationError,
  MatchOption,
  OriginMatchOption,
  TraceTypeValue,
  TracingOption
} from '@cloudcare/browser-core'

export interface InternalContext {
  application: {
    id: string
  }
  session: {
    id: string | undefined
  }
  view?: {
    id: string
    url: string
    referrer: string
    name?: string
    host: string
    path: string
    urlQuery: string
    pathGroup: string
    pathname: string
  }
  userAction?: {
    id: string
    ids: string[]
  }
}

export interface StartSessionOptions {
  /**
   * Overrides the runtime RUM session sample rate for the new session and
   * subsequent automatic session renewals.
   */
  sessionSampleRate?: number
}

export interface ResourceTrackerSnapshot {
  trackerId: string
  status:
    | 'created'
    | 'request_collected'
    | 'finished'
    | 'flushed'
    | 'timeout_flushed'
    | 'cleared'
  context: Context
  resource?:
    | {
        type?: string
        url?: string
        method?: string
        status?: number
      }
    | undefined
  rawRumEvent?: object | undefined
}

export interface ViewOptions {
  /** @internal The Angular router plugin excludes the document query from hash routes. */
  excludeHashRouteOuterQuery?: boolean
  name?: string | undefined
  service?: string | undefined
  version?: string | undefined
  url?: string | undefined
  context?: Context | undefined
}

export interface RumPluginApi {
  startView: (options?: string | ViewOptions) => void
  setViewName: (name: string) => void
  setViewContext: (context: Context) => void
  setViewContextProperty: (key: string, value: any) => void
  addAction: (name: string, context?: object | undefined) => void
  addTypeAction: (
    name: string,
    type?: string,
    context?: object | undefined
  ) => void
  addError: (error: unknown, context?: object | undefined) => void
  getInternalContext: (
    startTime?: number | undefined
  ) => InternalContext | undefined
}

export interface RumPluginContext {
  addError: (error: RumPluginError) => void
  publicApi: RumPluginApi
  rum: RumPluginApi
  /** Register during onInit to run after configuration validation and before the initial View. */
  onConfigurationReady?: (callback: () => void) => void
  initConfiguration: RumSlimPluginInitConfiguration
}

export interface RumPluginStartContext {
  addError: (error: RumPluginError) => void
  publicApi: RumPluginApi
  rum: RumPluginApi
}

export interface RumPluginError {
  error: unknown
  handlingStack?: string | undefined
  context?: Context | undefined
  startClocks: {
    relative: number
    timeStamp: number
  }
}

export interface RumPlugin {
  name: string
  onInit?: (context: RumPluginContext) => void
  onRumStart?: (context: RumPluginStartContext) => void
  getConfigurationTelemetry?: () => Record<string, unknown>
}

type RumSlimUnsupportedInitOption =
  | 'sessionReplaySampleRate'
  | 'sessionReplayOnErrorSampleRate'
  | 'workerUrl'
  | 'replayCanvasWorkerUrl'
  | 'compressIntakeRequests'
  | 'shouldMaskNode'
  | 'replayCanvasEnabled'
  | 'replayCanvasMode'
  | 'replayCanvasSampling'
  | 'replayCanvasMimeType'
  | 'replayCanvasQuality'
  | 'replayCanvasMaxCanvasSize'
  | 'replayCanvasMaxEncodedBytes'
  | 'replayCanvasMaxConcurrentEncodes'
  | 'replayCanvasFlushImmediately'
  | 'replayCanvasAutoInterval'
  | 'replayCanvasAutoCooldown'
  | 'replayCanvasAutoUnchangedBackoff'
  | 'replayCanvasAutoFailureBackoff'
  | 'replayCanvasAutoMaxPerRun'
  | 'shouldRecordCanvas'

export type RumSlimInitConfiguration = Omit<
  RumInitConfiguration,
  RumSlimUnsupportedInitOption
>
export type RumSlimSiteInitConfiguration = Omit<
  RumSiteInitConfiguration,
  RumSlimUnsupportedInitOption
>
/** @deprecated Use RumSlimInitConfiguration with datakitOrigin instead. */
export type RumSlimLegacyInitConfiguration = Omit<
  RumLegacyInitConfiguration,
  RumSlimUnsupportedInitOption
>
export type RumSlimPluginInitConfiguration = (
  | RumSlimInitConfiguration
  | RumSlimLegacyInitConfiguration
  | RumSlimSiteInitConfiguration
) & {
  plugins?: RumPlugin[] | undefined
}

/** On API construction failure, collection is disabled; methods remain callable and context getters return empty objects. */
export declare const datafluxRum: {
  init: (initConfiguration: RumSlimPluginInitConfiguration) => void
  startView: (options?: string | ViewOptions) => void
  setViewName: (name: string) => void
  setViewContext: (context: Context) => void
  setViewContextProperty: (key: string, value: any) => void
  getViewContext: () => Context
  setGlobalContextProperty: (key: any, value: any) => void
  addRumGlobalContext: (key: any, value: any) => void
  removeGlobalContextProperty: (key: any) => void
  removeRumGlobalContext: (key: any) => void
  getGlobalContext: () => Context
  setGlobalContext: (context: any) => void
  clearGlobalContext: () => void
  /** Rotates the Web-generated Visitor ID immediately. No-op while an allowed native bridge provides a valid Visitor ID; the App owns its rotation. */
  resetVisitorId: () => void
  getInternalContext: (
    startTime?: number | undefined
  ) => InternalContext | undefined
  /** Returns a clone of the accepted configuration, including resolved overrides. Available before the first manual view; does not prove initialization succeeded. */
  getInitConfiguration: () =>
    | RumSlimPluginInitConfiguration
    | undefined
  getRemoteConfiguration: (
    callback: (remoteConfiguration: object) => void
  ) => undefined
  addResource: (context?: object | undefined) => void
  addAction: (name: string, context?: object | undefined) => void
  addTypeAction: (
    name: string,
    type?: string,
    context?: object | undefined
  ) => void
  addError: (error: unknown, context?: object | undefined) => void
  addTiming: (name: string, time?: number | undefined) => void
  setUser: (newUser: User) => void
  getUser: () => Context
  setUserProperty: (key: any, property: any) => void
  removeUserProperty: (key: any) => void
  clearUser: () => void
  stopSession: () => void
  startSession: (options?: StartSessionOptions) => void
  /**
   * Forces the current session to be tracked without waiting for an error, assigning an ID if needed.
   * Each call immediately sends the current view with the latest user, global,
   * and view context, including calls on an already forced session.
   * Preserves the current active session and view IDs; an expired session renews.
   * Set user and context before calling. Each call requests one immediate View
   * send through beforeSend and the usual transport limits and retries.
   */
  setForcedSession: () => void
  createResourceTrackerId: () => string
  setResourceContext: (trackerId: string, context: Context) => void
  appendResourceContext: (trackerId: string, context: Context) => void
  finishResource: (trackerId: string) => void
  getResource: (trackerId: string) => ResourceTrackerSnapshot | undefined
} & {
  onReady(callback: () => void): void
}
