import {
  createHttpRequest,
  LifeCycle,
  LifeCycleEventType,
  Observable,
  PageExitReason,
  resetTelemetry,
  startFakeTelemetry
} from '@cloudcare/browser-core'
import {
  computeSegmentContext,
  doStartSegmentCollection,
  SEGMENT_BYTES_LIMIT,
  SEGMENT_DURATION_LIMIT,
  setSegmentBytesLimit
} from './segmentCollection'
import { IncrementalSource, RecordType } from '../../../types'
import {
  createDeflateEncoder,
  DeflateEncoderStreamId
} from '../../deflate/deflateEncoder'
import {
  SESSION_REPLAY_TIME_ANCHOR_BACKPRESSURE_RESERVE,
  SESSION_REPLAY_TIME_ANCHOR_RECORD_TYPE,
  SESSION_REPLAY_TIME_ANCHOR_TAG
} from '../timeAnchor'

describe('segmentCollection', () => {
  let originalKeepaliveBudget
  let originalSegmentBytesLimit

  beforeEach(() => {
    // Mock beacons do not produce the browser timing entry that releases their bytes.
    originalKeepaliveBudget = window.__gcBrowserKeepalive
    window.__gcBrowserKeepalive = { bytes: 0 }
    jasmine.clock().install()
    jasmine.clock().mockDate(new Date(0))
    originalSegmentBytesLimit = 60000
    setSegmentBytesLimit(originalSegmentBytesLimit)
  })

  afterEach(() => {
    if (originalKeepaliveBudget) window.__gcBrowserKeepalive = originalKeepaliveBudget
    else delete window.__gcBrowserKeepalive
    jasmine.clock().uninstall()
    setSegmentBytesLimit(originalSegmentBytesLimit)
  })

  function createEncoder() {
    const encoder = {
      empty: true,
      isEmpty() {
        return this.empty
      },
      write: jasmine.createSpy('write').and.callFake((data, callback) => {
        encoder.empty = false
        if (callback) {
          callback(data.length)
        }
      }),
      finish: jasmine.createSpy('finish').and.callFake((callback) => {
        encoder.empty = true
        callback({
          rawBytesCount: 100,
          output: new Uint8Array([1, 2, 3]),
          outputBytesCount: 3
        })
      }),
      estimateEncodedBytesCount: () => 1,
      getPendingEncodedBytesCount: () => 0,
      getPendingRawBytesCount: () => 0
    }
    return encoder
  }

  function createDeferredEncoder() {
    const pendingFinishes = []
    const encoder = {
      write: jasmine.createSpy('write').and.callFake((data, callback) => {
        if (callback) {
          callback(data.length)
        }
      }),
      finish: jasmine.createSpy('finish').and.callFake((callback) => {
        pendingFinishes.push(callback)
      }),
      estimateEncodedBytesCount: () => 1,
      getPendingEncodedBytesCount: () => 0,
      getPendingRawBytesCount: () => 0,
      resolve(index, result) {
        pendingFinishes[index](
          result || {
            rawBytesCount: 100,
            output: new Uint8Array([1, 2, 3]),
            outputBytesCount: 3
          }
        )
      }
    }
    return encoder
  }

  it('should deliver a large baseline while later viewport records wait for the encoder', () => {
    const lifeCycle = new LifeCycle()
    const send = jasmine.createSpy('send')
    const reset = jasmine.createSpy('reset')
    const encoder = createDeferredEncoder()
    let pendingBytes = 0
    encoder.write.and.callFake((data) => { pendingBytes += data.length * 2 })
    encoder.getPendingRawBytesCount = () => pendingBytes
    const collection = doStartSegmentCollection(lifeCycle, () => ({
      session: { id: 'large-session' }, view: { id: 'large-view' }
    }), { send, sendOnExit: jasmine.createSpy('sendOnExit') }, encoder, false, { onReplayResetNeeded: reset })
    expect(collection.$rAddBaselineRecords([
      { type: RecordType.Meta, timestamp: 1 },
      { type: RecordType.Focus, timestamp: 1 },
      { type: RecordType.FullSnapshot, timestamp: 1, data: { node: { css: 'x'.repeat(5 * 1024 * 1024) } } }
    ])).toBeTrue()
    const viewport = { type: RecordType.VisualViewport, timestamp: 2, data: { width: 800, height: 600 } }
    expect(collection.addRecord(viewport)).toBeFalse()
    expect(collection.$rWasLastAddRecordBackpressured()).toBeTrue()
    pendingBytes = 0
    encoder.resolve(0)
    jasmine.clock().tick(0)
    expect(send).toHaveBeenCalledTimes(1)
    expect(reset).not.toHaveBeenCalled()
    expect(collection.addRecord(viewport)).toBeTrue()
    expect(collection.addRecord({ type: RecordType.IncrementalSnapshot, timestamp: 3 })).toBeTrue()
    collection.stop()
  })

  it('should compute segment context from session and view', () => {
    expect(
      computeSegmentContext(
        {
          sdkName: 'df_web_rum_sdk',
          sdkVersion: '1.0.0',
          applicationId: 'app-1',
          env: 'prod',
          service: 'fallback-service',
          version: 'fallback-version'
        },
        {
          findTrackedSession: () => ({ id: 'session-1' })
        },
        {
          findView: () => ({
            id: 'view-1',
            service: 'view-service',
            version: 'view-version'
          })
        }
      )
    ).toEqual({
      sdk: {
        name: 'df_web_rum_sdk',
        version: '1.0.0'
      },
      env: 'prod',
      service: 'view-service',
      version: 'view-version',
      app: {
        id: 'app-1'
      },
      session: {
        id: 'session-1'
      },
      view: {
        id: 'view-1'
      }
    })

    expect(
      computeSegmentContext(
        {},
        {
          findTrackedSession: () => undefined
        },
        {
          findView: () => ({ id: 'view-1' })
        }
      )
    ).toBeUndefined()
  })

  it('should flush a segment when a page-exit event occurs', () => {
    const lifeCycle = new LifeCycle()
    const send = jasmine.createSpy('send')
    const sendOnExit = jasmine.createSpy('sendOnExit')
    const encoder = createEncoder()

    const segmentCollection = doStartSegmentCollection(
      lifeCycle,
      () => ({
        session: { id: 'session-1' },
        view: { id: 'view-1' }
      }),
      { send, sendOnExit },
      encoder,
      false
    )

    segmentCollection.addRecord({ type: 2, timestamp: 10 })
    lifeCycle.notify(LifeCycleEventType.PAGE_EXITED, { reason: 'before_unload' })

    expect(sendOnExit).toHaveBeenCalledTimes(1)
    expect(send).not.toHaveBeenCalled()
  })

  it('should leave a pending Replay segment untouched on terminal pagehide', () => {
    const lifeCycle = new LifeCycle()
    const encoder = createEncoder()
    const request = { send: jasmine.createSpy('send'), sendOnExit: jasmine.createSpy('sendOnExit') }
    const prepare = jasmine.createSpy('prepare')
    const collection = doStartSegmentCollection(lifeCycle,
      () => ({ session: { id: 'session-1' }, view: { id: 'view-1' } }),
      request, encoder, false, { beforePageExitFlush: prepare })
    collection.addRecord({ type: RecordType.FullSnapshot, timestamp: 10 })
    lifeCycle.notify(LifeCycleEventType.PAGE_EXITED, { reason: PageExitReason.PAGE_TERMINATED })
    expect(prepare).not.toHaveBeenCalled()
    expect(encoder.finish).not.toHaveBeenCalled()
    expect(request.send).not.toHaveBeenCalled()
    expect(request.sendOnExit).not.toHaveBeenCalled()
    collection.addRecord({ type: RecordType.IncrementalSnapshot, timestamp: 20, data: { source: IncrementalSource.Mutation } })
    lifeCycle.notify(LifeCycleEventType.PAGE_EXITED, { reason: PageExitReason.HIDDEN })
    expect(prepare).toHaveBeenCalledTimes(1)
    expect(request.send).toHaveBeenCalledTimes(1)
    expect(request.send.calls.mostRecent().args[0].$rPageHidden).toBeTrue()
    expect(request.send.calls.mostRecent().args[0].$rKeepalive).toBeTrue()
    expect(request.sendOnExit).not.toHaveBeenCalled()
    collection.stop()
  })

  it('should prepare pending records before flushing on page exit', () => {
    const lifeCycle = new LifeCycle()
    const callOrder = []
    const encoder = createEncoder()
    encoder.finish.and.callFake((callback) => {
      callOrder.push('flush')
      callback({
        rawBytesCount: 100,
        output: new Uint8Array([1]),
        outputBytesCount: 1
      })
    })
    const segmentCollection = doStartSegmentCollection(
      lifeCycle,
      () => ({
        session: { id: 'session-1' },
        view: { id: 'view-1' }
      }),
      {
        send: jasmine.createSpy('send'),
        sendOnExit: jasmine.createSpy('sendOnExit')
      },
      encoder,
      false,
      {
        beforePageExitFlush: () => {
          callOrder.push('prepare')
        }
      }
    )

    segmentCollection.addRecord({ type: RecordType.FullSnapshot, timestamp: 10 })
    lifeCycle.notify(LifeCycleEventType.PAGE_EXITED, {
      reason: PageExitReason.HIDDEN
    })

    expect(callOrder).toEqual(['prepare', 'flush'])
  })

  it('should use an acknowledged keepalive request while hidden', () => {
    const lifeCycle = new LifeCycle()
    const send = jasmine.createSpy('send')
    const sendOnExit = jasmine.createSpy('sendOnExit')
    const segmentCollection = doStartSegmentCollection(
      lifeCycle,
      () => ({
        session: { id: 'session-1' },
        view: { id: 'view-1' }
      }),
      { send, sendOnExit },
      createEncoder(),
      false
    )

    segmentCollection.addRecord({
      type: RecordType.FullSnapshot,
      timestamp: 10
    })
    lifeCycle.notify(LifeCycleEventType.PAGE_EXITED, {
      reason: PageExitReason.HIDDEN
    })

    expect(send).toHaveBeenCalledTimes(1)
    expect(send.calls.mostRecent().args[0].$rKeepalive).toBeTrue()
    expect(sendOnExit).not.toHaveBeenCalled()
  })

  it('should keep using the exit transport when the page freezes', () => {
    const lifeCycle = new LifeCycle()
    const send = jasmine.createSpy('send')
    const sendOnExit = jasmine.createSpy('sendOnExit')
    const segmentCollection = doStartSegmentCollection(
      lifeCycle,
      () => ({
        session: { id: 'session-1' },
        view: { id: 'view-1' }
      }),
      { send, sendOnExit },
      createEncoder(),
      false
    )

    segmentCollection.addRecord({
      type: RecordType.FullSnapshot,
      timestamp: 10
    })
    lifeCycle.notify(LifeCycleEventType.PAGE_EXITED, {
      reason: PageExitReason.FROZEN
    })

    expect(send).not.toHaveBeenCalled()
    expect(sendOnExit).toHaveBeenCalledTimes(1)
  })

  it('should retry pending records after synchronously draining encoder backpressure on unload', () => {
    const lifeCycle = new LifeCycle()
    const send = jasmine.createSpy('send')
    const sendOnExit = jasmine.createSpy('sendOnExit')
    const onSegmentFlushed = jasmine.createSpy('onSegmentFlushed')
    const pendingFinishes = []
    let pendingRawBytesCount = 0
    const encoder = {
      write: jasmine.createSpy('write').and.callFake((data, callback) => {
        if (callback) {
          callback(data.length)
        }
      }),
      finish: jasmine.createSpy('finish').and.callFake((callback) => {
        pendingFinishes.push(callback)
      }),
      estimateEncodedBytesCount: () => 1,
      getPendingEncodedBytesCount: () => 0,
      getPendingRawBytesCount: () => pendingRawBytesCount,
      flushPendingActionsSync: jasmine
        .createSpy('flushPendingActionsSync')
        .and.callFake(() => {
          pendingRawBytesCount = 0
          pendingFinishes.splice(0).forEach((callback) => {
            callback({
              rawBytesCount: 100,
              output: new Uint8Array([1, 2, 3]),
              outputBytesCount: 3
            })
          })
        })
    }
    const prepareResults = []
    let segmentCollection
    segmentCollection = doStartSegmentCollection(
      lifeCycle,
      () => ({
        session: { id: 'session-1' },
        view: { id: 'view-1' }
      }),
      { send, sendOnExit },
      encoder,
      false,
      {
        pendingRawBytesLimit: 1000,
        onSegmentFlushed,
        beforePageExitFlush: () => {
          prepareResults.push(
            segmentCollection.addRecord({
              type: RecordType.IncrementalSnapshot,
              timestamp: 20 + prepareResults.length
            })
          )
        }
      }
    )

    expect(
      segmentCollection.addRecord({
        type: RecordType.FullSnapshot,
        timestamp: 10
      })
    ).toBeTrue()
    pendingRawBytesCount = 1000

    lifeCycle.notify(LifeCycleEventType.PAGE_EXITED, {
      reason: PageExitReason.UNLOADING
    })

    expect(prepareResults).toEqual([false, true])
    expect(encoder.flushPendingActionsSync).toHaveBeenCalledTimes(2)
    expect(encoder.finish).toHaveBeenCalledTimes(2)
    expect(send).not.toHaveBeenCalled()
    expect(sendOnExit).toHaveBeenCalledTimes(2)
    expect(
      onSegmentFlushed.calls.allArgs().map((args) => ({
        flushReason: args[0].flushReason,
        recordsCount: args[0].recordsCount
      }))
    ).toEqual([
      { flushReason: 'encoder_backpressure', recordsCount: 1 },
      { flushReason: PageExitReason.UNLOADING, recordsCount: 1 }
    ])
  })

  it('should flush a segment when the duration limit is reached', () => {
    const lifeCycle = new LifeCycle()
    const send = jasmine.createSpy('send')
    const encoder = createEncoder()

    const segmentCollection = doStartSegmentCollection(
      lifeCycle,
      () => ({
        session: { id: 'session-1' },
        view: { id: 'view-1' }
      }),
      { send, sendOnExit: jasmine.createSpy('sendOnExit') },
      encoder,
      false
    )

    segmentCollection.addRecord({ type: 2, timestamp: 10 })
    jasmine.clock().tick(SEGMENT_DURATION_LIMIT)

    expect(send).toHaveBeenCalledTimes(1)
  })

  it('should flush a segment when encoded bytes exceed the limit', () => {
    const lifeCycle = new LifeCycle()
    const send = jasmine.createSpy('send')
    const encoder = createEncoder()
    setSegmentBytesLimit(5)

    const segmentCollection = doStartSegmentCollection(
      lifeCycle,
      () => ({
        session: { id: 'session-1' },
        view: { id: 'view-1' }
      }),
      { send, sendOnExit: jasmine.createSpy('sendOnExit') },
      encoder,
      false
    )

    segmentCollection.addRecord({ type: 2, timestamp: 10, value: 'x' })

    expect(send).toHaveBeenCalledTimes(1)
  })

  it('should not send locked segments on view change until unlocked', () => {
    const lifeCycle = new LifeCycle()
    const send = jasmine.createSpy('send')
    const encoder = createEncoder()

    const segmentCollection = doStartSegmentCollection(
      lifeCycle,
      () => ({
        session: { id: 'session-1' },
        view: { id: 'view-1' }
      }),
      { send, sendOnExit: jasmine.createSpy('sendOnExit') },
      encoder,
      true
    )

    segmentCollection.addRecord({ type: 2, timestamp: 10 })
    lifeCycle.notify(LifeCycleEventType.VIEW_CREATED)

    expect(send).not.toHaveBeenCalled()

    segmentCollection.unlockSegment()
    expect(send).toHaveBeenCalledTimes(1)

    segmentCollection.addRecord({ type: 3, timestamp: 20 })
    lifeCycle.notify(LifeCycleEventType.VIEW_CREATED)

    expect(send).toHaveBeenCalledTimes(2)
  })

  it('should drain a hidden locked segment through the regular transport after unlock', () => {
    const lifeCycle = new LifeCycle()
    const send = jasmine.createSpy('send')
    const sendOnExit = jasmine.createSpy('sendOnExit')
    const segmentCollection = doStartSegmentCollection(
      lifeCycle,
      () => ({
        session: { id: 'session-1' },
        view: { id: 'view-1' }
      }),
      { send, sendOnExit },
      createEncoder(),
      true
    )

    segmentCollection.addRecord({
      type: RecordType.FullSnapshot,
      timestamp: 10
    })
    lifeCycle.notify(LifeCycleEventType.PAGE_EXITED, {
      reason: PageExitReason.HIDDEN
    })

    expect(send).not.toHaveBeenCalled()
    expect(sendOnExit).not.toHaveBeenCalled()

    segmentCollection.unlockSegment()

    expect(send).toHaveBeenCalledTimes(1)
    expect(sendOnExit).not.toHaveBeenCalled()
  })

  it('should flush immediately for canvas mutation records when configured', () => {
    const lifeCycle = new LifeCycle()
    const send = jasmine.createSpy('send')
    const encoder = createEncoder()

    const segmentCollection = doStartSegmentCollection(
      lifeCycle,
      () => ({
        session: { id: 'session-1' },
        view: { id: 'view-1' }
      }),
      { send, sendOnExit: jasmine.createSpy('sendOnExit') },
      encoder,
      false,
      { flushCanvasImmediately: true }
    )

    segmentCollection.addRecord({
      type: RecordType.IncrementalSnapshot,
      timestamp: 10,
      data: {
        source: IncrementalSource.CanvasMutation,
        id: 1,
        commands: []
      }
    })

    expect(send).toHaveBeenCalledTimes(1)
  })

  it('should not flush immediately for canvas mutation records when not configured', () => {
    const lifeCycle = new LifeCycle()
    const send = jasmine.createSpy('send')
    const encoder = createEncoder()

    const segmentCollection = doStartSegmentCollection(
      lifeCycle,
      () => ({
        session: { id: 'session-1' },
        view: { id: 'view-1' }
      }),
      { send, sendOnExit: jasmine.createSpy('sendOnExit') },
      encoder,
      false,
      { flushCanvasImmediately: false }
    )

    segmentCollection.addRecord({
      type: RecordType.IncrementalSnapshot,
      timestamp: 10,
      data: {
        source: IncrementalSource.CanvasMutation,
        id: 1,
        commands: []
      }
    })

    expect(send).not.toHaveBeenCalled()

    jasmine.clock().tick(SEGMENT_DURATION_LIMIT)

    expect(send).toHaveBeenCalledTimes(1)
  })

  it('should expose segment flush debug data when a segment is flushed', () => {
    const lifeCycle = new LifeCycle()
    const send = jasmine.createSpy('send')
    const onSegmentFlushed = jasmine.createSpy('onSegmentFlushed')
    const encoder = createEncoder()

    const segmentCollection = doStartSegmentCollection(
      lifeCycle,
      () => ({
        session: { id: 'session-1' },
        view: { id: 'view-1' }
      }),
      { send, sendOnExit: jasmine.createSpy('sendOnExit') },
      encoder,
      false,
      { flushCanvasImmediately: false, onSegmentFlushed }
    )

    segmentCollection.addRecord({ type: 2, timestamp: 10 })
    jasmine.clock().tick(SEGMENT_DURATION_LIMIT)

    expect(onSegmentFlushed).toHaveBeenCalledWith({
      creationReason: 'init',
      flushReason: 'segment_duration_limit',
      recordsCount: 1,
      recordCountsByType: {
        full_snapshot: 1
      },
      start: 10,
      end: 10,
      indexInView: jasmine.any(Number),
      rawBytesCount: 100
    })
  })

  it('should keep a bounded rolling buffer while locked and send it only after unlock', () => {
    const lifeCycle = new LifeCycle()
    const send = jasmine.createSpy('send')
    const encoder = createEncoder()
    const segmentCollection = doStartSegmentCollection(
      lifeCycle,
      () => ({
        session: { id: 'session-1' },
        view: { id: 'view-1' }
      }),
      { send, sendOnExit: jasmine.createSpy('sendOnExit') },
      encoder,
      true
    )

    for (let index = 0; index < 12; index += 1) {
      segmentCollection.addRecord({
        type:
          index === 0
            ? RecordType.FullSnapshot
            : RecordType.IncrementalSnapshot,
        timestamp: index
      })
      jasmine.clock().tick(SEGMENT_DURATION_LIMIT)
    }

    expect(send).not.toHaveBeenCalled()

    segmentCollection.unlockSegment()

    expect(send).toHaveBeenCalledTimes(12)
  })

  it('should replace an overflowing locked chain with a new full snapshot', () => {
    const lifeCycle = new LifeCycle()
    const send = jasmine.createSpy('send')
    const onSegmentFlushed = jasmine.createSpy('onSegmentFlushed')
    const onReplayResetNeeded = jasmine.createSpy('onReplayResetNeeded')
    const segmentCollection = doStartSegmentCollection(
      lifeCycle,
      () => ({
        session: { id: 'session-1' },
        view: { id: 'view-1' }
      }),
      { send, sendOnExit: jasmine.createSpy('sendOnExit') },
      createEncoder(),
      true,
      { onSegmentFlushed, onReplayResetNeeded }
    )

    segmentCollection.addRecord({
      type: RecordType.FullSnapshot,
      timestamp: 0
    })
    jasmine.clock().tick(SEGMENT_DURATION_LIMIT)
    for (let timestamp = 1; timestamp <= 12; timestamp += 1) {
      segmentCollection.addRecord({
        type: RecordType.IncrementalSnapshot,
        timestamp
      })
      jasmine.clock().tick(SEGMENT_DURATION_LIMIT)
    }
    jasmine.clock().tick(0)

    expect(onReplayResetNeeded).toHaveBeenCalledOnceWith(
      'locked_buffer_capacity'
    )
    segmentCollection.unlockSegment()
    expect(send).not.toHaveBeenCalled()
    expect(
      segmentCollection.addRecord({
        type: RecordType.IncrementalSnapshot,
        timestamp: 13
      })
    ).toBeFalse()

    expect(
      segmentCollection.addRecord({
        type: RecordType.FullSnapshot,
        timestamp: 14
      })
    ).toBeTrue()
    jasmine.clock().tick(SEGMENT_DURATION_LIMIT)
    expect(
      segmentCollection.addRecord({
        type: RecordType.IncrementalSnapshot,
        timestamp: 15
      })
    ).toBeTrue()
    jasmine.clock().tick(SEGMENT_DURATION_LIMIT)

    const flushedSegments = onSegmentFlushed.calls
      .allArgs()
      .map((args) => args[0])
    expect(send).toHaveBeenCalledTimes(2)
    expect(flushedSegments.map((segment) => segment.start)).toEqual([14, 15])
    expect(flushedSegments[0].recordCountsByType).toEqual({
      full_snapshot: 1
    })
  })

  it('should discard an open segment from the overflowing lock generation', () => {
    const lifeCycle = new LifeCycle()
    const send = jasmine.createSpy('send')
    const onSegmentFlushed = jasmine.createSpy('onSegmentFlushed')
    const onReplayResetNeeded = jasmine.createSpy('onReplayResetNeeded')
    const encoder = createDeferredEncoder()
    const segmentCollection = doStartSegmentCollection(
      lifeCycle,
      () => ({
        session: { id: 'session-1' },
        view: { id: 'view-1' }
      }),
      { send, sendOnExit: jasmine.createSpy('sendOnExit') },
      encoder,
      true,
      { onSegmentFlushed, onReplayResetNeeded }
    )

    segmentCollection.addRecord({
      type: RecordType.FullSnapshot,
      timestamp: 0
    })
    jasmine.clock().tick(SEGMENT_DURATION_LIMIT)
    for (let timestamp = 1; timestamp <= 12; timestamp += 1) {
      segmentCollection.addRecord({
        type: RecordType.IncrementalSnapshot,
        timestamp
      })
      jasmine.clock().tick(SEGMENT_DURATION_LIMIT)
    }
    // This record is still in an open segment when the earlier asynchronous
    // results fill and overflow the locked buffer.
    segmentCollection.addRecord({
      type: RecordType.IncrementalSnapshot,
      timestamp: 13
    })

    for (let index = 0; index <= 12; index += 1) {
      encoder.resolve(index)
    }
    segmentCollection.unlockSegment()
    encoder.resolve(13)
    jasmine.clock().tick(0)

    expect(send).not.toHaveBeenCalled()
    expect(onSegmentFlushed).not.toHaveBeenCalled()
    expect(onReplayResetNeeded).toHaveBeenCalledOnceWith(
      'locked_buffer_capacity'
    )
    expect(
      segmentCollection.addRecord({
        type: RecordType.IncrementalSnapshot,
        timestamp: 14
      })
    ).toBeFalse()

    expect(
      segmentCollection.addRecord({
        type: RecordType.FullSnapshot,
        timestamp: 15
      })
    ).toBeTrue()
    jasmine.clock().tick(SEGMENT_DURATION_LIMIT)
    encoder.resolve(14)
    expect(
      segmentCollection.addRecord({
        type: RecordType.IncrementalSnapshot,
        timestamp: 16
      })
    ).toBeTrue()
    jasmine.clock().tick(SEGMENT_DURATION_LIMIT)
    encoder.resolve(15)

    expect(send).toHaveBeenCalledTimes(2)
    expect(
      onSegmentFlushed.calls.allArgs().map((args) => args[0].start)
    ).toEqual([15, 16])
  })

  it('should send an open locked segment when it is unlocked before stop', () => {
    const lifeCycle = new LifeCycle()
    const send = jasmine.createSpy('send')
    const segmentCollection = doStartSegmentCollection(
      lifeCycle,
      () => ({
        session: { id: 'session-1' },
        view: { id: 'view-1' }
      }),
      { send, sendOnExit: jasmine.createSpy('sendOnExit') },
      createEncoder(),
      true
    )

    segmentCollection.addRecord({
      type: RecordType.FullSnapshot,
      timestamp: 10
    })
    segmentCollection.unlockSegment()
    segmentCollection.stop()

    expect(send).toHaveBeenCalledTimes(1)
  })

  it('should send an open locked segment on exit after it is unlocked', () => {
    const lifeCycle = new LifeCycle()
    const sendOnExit = jasmine.createSpy('sendOnExit')
    const segmentCollection = doStartSegmentCollection(
      lifeCycle,
      () => ({
        session: { id: 'session-1' },
        view: { id: 'view-1' }
      }),
      { send: jasmine.createSpy('send'), sendOnExit },
      createEncoder(),
      true
    )

    segmentCollection.addRecord({
      type: RecordType.FullSnapshot,
      timestamp: 10
    })
    segmentCollection.unlockSegment()
    lifeCycle.notify(LifeCycleEventType.PAGE_EXITED, {
      reason: PageExitReason.UNLOADING
    })

    expect(sendOnExit).toHaveBeenCalledTimes(1)
  })

  it('should stay stopped when a stale page-exit callback runs after stop', () => {
    const subscribers = {}
    const lifeCycle = {
      subscribe(type, callback) {
        subscribers[type] = callback
        return {
          unsubscribe: jasmine.createSpy('unsubscribe')
        }
      }
    }
    const encoder = createEncoder()
    const send = jasmine.createSpy('send')
    const sendOnExit = jasmine.createSpy('sendOnExit')
    const beforePageExitFlush = jasmine.createSpy('beforePageExitFlush')
    const segmentCollection = doStartSegmentCollection(
      lifeCycle,
      () => ({
        session: { id: 'session-1' },
        view: { id: 'view-1' }
      }),
      { send, sendOnExit },
      encoder,
      false,
      { beforePageExitFlush }
    )

    segmentCollection.addRecord({
      type: RecordType.FullSnapshot,
      timestamp: 10
    })
    segmentCollection.stop()
    const writesAfterStop = encoder.write.calls.count()
    const finishesAfterStop = encoder.finish.calls.count()

    subscribers[LifeCycleEventType.PAGE_EXITED]({
      reason: 'before_unload'
    })
    segmentCollection.addRecord({
      type: RecordType.IncrementalSnapshot,
      timestamp: 20
    })

    expect(encoder.write.calls.count()).toBe(writesAfterStop)
    expect(encoder.finish.calls.count()).toBe(finishesAfterStop)
    expect(send).toHaveBeenCalledTimes(1)
    expect(sendOnExit).not.toHaveBeenCalled()
    expect(beforePageExitFlush).toHaveBeenCalledTimes(1)
  })

  it('should discard the locked rolling buffer on buffer checkout', () => {
    const lifeCycle = new LifeCycle()
    const send = jasmine.createSpy('send')
    const checkoutCallback = jasmine.createSpy('checkoutCallback')
    const segmentCollection = doStartSegmentCollection(
      lifeCycle,
      () => ({
        session: { id: 'session-1' },
        view: { id: 'view-1' }
      }),
      { send, sendOnExit: jasmine.createSpy('sendOnExit') },
      createEncoder(),
      true
    )

    segmentCollection.addRecord({ type: 2, timestamp: 10 })
    jasmine.clock().tick(SEGMENT_DURATION_LIMIT)
    segmentCollection.addRecord({ type: 3, timestamp: 20 })
    segmentCollection.flushBufferSegment(checkoutCallback)
    segmentCollection.unlockSegment()

    expect(checkoutCallback).toHaveBeenCalled()
    expect(send).not.toHaveBeenCalled()
  })

  it('should gate an unlocked checkout until its replacement baseline is admitted', () => {
    const lifeCycle = new LifeCycle()
    const send = jasmine.createSpy('send')
    const encoder = createDeferredEncoder()
    const flushedSegments = []
    const segmentCollection = doStartSegmentCollection(
      lifeCycle,
      () => ({
        session: { id: 'session-1' },
        view: { id: 'view-1' }
      }),
      { send, sendOnExit: jasmine.createSpy('sendOnExit') },
      encoder,
      true,
      {
        onSegmentFlushed: (segment) => flushedSegments.push(segment)
      }
    )

    segmentCollection.addRecord({
      type: RecordType.FullSnapshot,
      timestamp: 10
    })
    segmentCollection.flushBufferSegment(() => {
      segmentCollection.addRecord({
        type: RecordType.Meta,
        timestamp: 30
      })
      segmentCollection.addRecord({
        type: RecordType.Focus,
        timestamp: 30
      })
      segmentCollection.addRecord({
        type: RecordType.FullSnapshot,
        timestamp: 30
      })
    })
    segmentCollection.unlockSegment()

    expect(
      segmentCollection.addRecord({
        type: RecordType.IncrementalSnapshot,
        timestamp: 20
      })
    ).toBeFalse()
    expect(send).not.toHaveBeenCalled()

    encoder.resolve(0)
    expect(send).not.toHaveBeenCalled()
    encoder.resolve(1)

    expect(send).toHaveBeenCalledTimes(1)
    expect(flushedSegments.length).toBe(1)
    expect(flushedSegments[0].recordCountsByType).toEqual({
      meta: 1,
      focus: 1,
      full_snapshot: 1
    })
  })

  it('should stop admitting records when the asynchronous encoder backlog is full', () => {
    const lifeCycle = new LifeCycle()
    // Leave enough per-record headroom for the conservative serialization
    // preflight while starting close enough to the global backlog watermark
    // for the fourth record to be rejected.
    let pendingRawBytesCount = 800
    const encoder = {
      isEmpty: () => false,
      estimateEncodedBytesCount: () => 1,
      getPendingRawBytesCount: () => pendingRawBytesCount,
      write: jasmine.createSpy('write').and.callFake((data) => {
        pendingRawBytesCount += data.length * 2
      }),
      finish: jasmine.createSpy('finish')
    }
    setSegmentBytesLimit(1000)
    const segmentCollection = doStartSegmentCollection(
      lifeCycle,
      () => ({
        session: { id: 'session-1' },
        view: { id: 'view-1' }
      }),
      {
        send: jasmine.createSpy('send'),
        sendOnExit: jasmine.createSpy('sendOnExit')
      },
      encoder,
      false,
      { pendingRawBytesLimit: 1000 }
    )

    segmentCollection.addRecord({ type: 2, timestamp: 10 })
    segmentCollection.addRecord({ type: 3, timestamp: 20 })
    segmentCollection.addRecord({ type: 3, timestamp: 30 })
    segmentCollection.addRecord({ type: 3, timestamp: 40 })

    // Three records are admitted. The fourth is rejected, and only the
    // closing metadata is posted while the previous raw strings are pending.
    expect(encoder.write).toHaveBeenCalledTimes(4)
  })

  it('should cap immediate canvas segment flushes to one per merge window', () => {
    const lifeCycle = new LifeCycle()
    const send = jasmine.createSpy('send')
    const segmentCollection = doStartSegmentCollection(
      lifeCycle,
      () => ({
        session: { id: 'session-1' },
        view: { id: 'view-1' }
      }),
      { send, sendOnExit: jasmine.createSpy('sendOnExit') },
      createEncoder(),
      false,
      { flushCanvasImmediately: true }
    )
    const canvasRecord = {
      type: RecordType.IncrementalSnapshot,
      timestamp: 10,
      data: {
        source: IncrementalSource.CanvasMutation,
        id: 1,
        commands: []
      }
    }

    segmentCollection.addRecord(canvasRecord)
    segmentCollection.addRecord({
      ...canvasRecord,
      timestamp: 20
    })

    expect(send).toHaveBeenCalledTimes(1)
    jasmine.clock().tick(249)
    expect(send).toHaveBeenCalledTimes(1)
    jasmine.clock().tick(1)
    expect(send).toHaveBeenCalledTimes(2)
  })

  it('should synchronously encode and send a segment before the unload handler returns', () => {
    const lifeCycle = new LifeCycle()
    const send = jasmine.createSpy('send')
    const sendOnExit = jasmine.createSpy('sendOnExit')
    const worker = {
      listeners: {},
      postMessage: jasmine.createSpy('postMessage'),
      addEventListener(type, listener) {
        this.listeners[type] = listener
      },
      removeEventListener: jasmine.createSpy('removeEventListener')
    }
    const encoder = createDeflateEncoder(
      worker,
      DeflateEncoderStreamId.REPLAY
    )
    const segmentCollection = doStartSegmentCollection(
      lifeCycle,
      () => ({
        session: { id: 'session-1' },
        view: { id: 'view-1' }
      }),
      { send, sendOnExit },
      encoder,
      false
    )

    segmentCollection.addRecord({ type: 2, timestamp: 10 })
    lifeCycle.notify(LifeCycleEventType.PAGE_EXITED, {
      reason: 'before_unload'
    })

    expect(send).not.toHaveBeenCalled()
    expect(sendOnExit).toHaveBeenCalledTimes(1)

    worker.listeners.message({
      data: {
        type: 'wrote',
        id: 0,
        streamId: DeflateEncoderStreamId.REPLAY,
        additionalBytesCount: 1,
        result: new Uint8Array([1]),
        trailer: new Uint8Array([3])
      }
    })
    worker.listeners.message({
      data: {
        type: 'wrote',
        id: 1,
        streamId: DeflateEncoderStreamId.REPLAY,
        additionalBytesCount: 1,
        result: new Uint8Array([2]),
        trailer: new Uint8Array([3])
      }
    })

    expect(sendOnExit).toHaveBeenCalledTimes(1)
  })

  it('should upgrade an already in-flight segment to sendOnExit during unload', () => {
    const lifeCycle = new LifeCycle()
    const send = jasmine.createSpy('send')
    const sendOnExit = jasmine.createSpy('sendOnExit')
    const worker = {
      listeners: {},
      postMessage: jasmine.createSpy('postMessage'),
      addEventListener(type, listener) {
        this.listeners[type] = listener
      },
      removeEventListener: jasmine.createSpy('removeEventListener')
    }
    const encoder = createDeflateEncoder(
      worker,
      DeflateEncoderStreamId.REPLAY
    )
    const segmentCollection = doStartSegmentCollection(
      lifeCycle,
      () => ({
        session: { id: 'session-1' },
        view: { id: 'view-1' }
      }),
      { send, sendOnExit },
      encoder,
      false
    )

    segmentCollection.addRecord({
      type: RecordType.FullSnapshot,
      timestamp: 10
    })
    lifeCycle.notify(LifeCycleEventType.VIEW_CREATED)
    segmentCollection.stop(PageExitReason.UNLOADING)

    expect(send).not.toHaveBeenCalled()
    expect(sendOnExit).toHaveBeenCalledTimes(1)

    worker.listeners.message({
      data: {
        type: 'wrote',
        id: 0,
        streamId: DeflateEncoderStreamId.REPLAY,
        additionalBytesCount: 1,
        result: new Uint8Array([1]),
        trailer: new Uint8Array([3])
      }
    })
    worker.listeners.message({
      data: {
        type: 'wrote',
        id: 1,
        streamId: DeflateEncoderStreamId.REPLAY,
        additionalBytesCount: 1,
        result: new Uint8Array([2]),
        trailer: new Uint8Array([3])
      }
    })

    expect(send).not.toHaveBeenCalled()
    expect(sendOnExit).toHaveBeenCalledTimes(1)
  })

  it('should send a regular finalized segment that exceeds the beacon byte limit', () => {
    const lifeCycle = new LifeCycle()
    const send = jasmine.createSpy('send')
    const encoder = createEncoder()
    const flushedSegments = []
    const onReplayResetNeeded = jasmine.createSpy(
      'onReplayResetNeeded'
    )
    setSegmentBytesLimit(2)
    const segmentCollection = doStartSegmentCollection(
      lifeCycle,
      () => ({
        session: { id: 'session-1' },
        view: { id: 'view-1' }
      }),
      { send, sendOnExit: jasmine.createSpy('sendOnExit') },
      encoder,
      false,
      {
        onReplayResetNeeded,
        onSegmentFlushed: (segment) => flushedSegments.push(segment)
      }
    )

    expect(
      segmentCollection.$rAddBaselineRecords([
        {
          type: RecordType.Meta,
          timestamp: 10,
          data: { width: 1280, height: 720 }
        },
        {
          type: RecordType.Focus,
          timestamp: 10,
          data: { has_focus: true }
        },
        {
          type: RecordType.FullSnapshot,
          timestamp: 10
        }
      ])
    ).toBeTrue()

    expect(send).toHaveBeenCalledTimes(1)
    expect(flushedSegments[0].recordCountsByType).toEqual({
      meta: 1,
      focus: 1,
      full_snapshot: 1
    })
    expect(onReplayResetNeeded).not.toHaveBeenCalled()

    expect(
      segmentCollection.addRecord({
        type: RecordType.IncrementalSnapshot,
        timestamp: 20,
        data: {
          source: IncrementalSource.Mutation
        }
      })
    ).toBeTrue()
    jasmine.clock().tick(SEGMENT_DURATION_LIMIT)

    expect(send).toHaveBeenCalledTimes(2)
    expect(flushedSegments[1].recordCountsByType).toEqual({
      mutation: 1
    })
    expect(onReplayResetNeeded).not.toHaveBeenCalled()
  })

  it('should use sendOnExit when stop receives a page-exit reason', () => {
    const lifeCycle = new LifeCycle()
    const send = jasmine.createSpy('send')
    const sendOnExit = jasmine.createSpy('sendOnExit')
    const segmentCollection = doStartSegmentCollection(
      lifeCycle,
      () => ({
        session: { id: 'session-1' },
        view: { id: 'view-1' }
      }),
      { send, sendOnExit },
      createEncoder(),
      false
    )

    segmentCollection.addRecord({
      type: RecordType.FullSnapshot,
      timestamp: 10
    })
    segmentCollection.stop(PageExitReason.UNLOADING)

    expect(send).not.toHaveBeenCalled()
    expect(sendOnExit).toHaveBeenCalledTimes(1)
  })

  it('should drain prior retry payloads on unload when the current segment is empty', () => {
    const lifeCycle = new LifeCycle()
    const send = jasmine.createSpy('send')
    const sendOnExit = jasmine.createSpy('sendOnExit')
    const drainOnExit = jasmine
      .createSpy('drainOnExit')
      .and.returnValue({
        $rBytesCount: 12000,
        $rAllPayloadsSent: true
      })
    const segmentCollection = doStartSegmentCollection(
      lifeCycle,
      () => ({
        session: { id: 'session-1' },
        view: { id: 'view-1' }
      }),
      { send, sendOnExit, $rDrainOnExit: drainOnExit },
      createEncoder(),
      false
    )

    lifeCycle.notify(LifeCycleEventType.PAGE_EXITED, {
      reason: PageExitReason.UNLOADING
    })
    segmentCollection.stop(PageExitReason.UNLOADING)

    expect(drainOnExit).toHaveBeenCalledOnceWith(SEGMENT_BYTES_LIMIT)
    expect(send).not.toHaveBeenCalled()
    expect(sendOnExit).not.toHaveBeenCalled()
  })

  it('should hand an oversized unload tail to transport after draining prior retries', () => {
    const lifeCycle = new LifeCycle()
    const send = jasmine.createSpy('send')
    const sendOnExit = jasmine.createSpy('sendOnExit')
    const drainOnExit = jasmine
      .createSpy('drainOnExit')
      .and.returnValue({
        $rBytesCount: 10000,
        $rAllPayloadsSent: true
      })
    const encoder = createDeferredEncoder()
    const segmentCollection = doStartSegmentCollection(
      lifeCycle,
      () => ({
        session: { id: 'session-1' },
        view: { id: 'view-1' }
      }),
      { send, sendOnExit, $rDrainOnExit: drainOnExit },
      encoder,
      false
    )

    segmentCollection.addRecord({
      type: RecordType.FullSnapshot,
      timestamp: 10
    })
    lifeCycle.notify(LifeCycleEventType.PAGE_EXITED, {
      reason: PageExitReason.UNLOADING
    })
    encoder.resolve(0, {
      rawBytesCount: 50000,
      output: new Uint8Array(50000),
      outputBytesCount: 50000
    })

    expect(drainOnExit).toHaveBeenCalledOnceWith(SEGMENT_BYTES_LIMIT)
    expect(send).not.toHaveBeenCalled()
    expect(sendOnExit).toHaveBeenCalledOnceWith(
      jasmine.objectContaining({ bytesCount: 50000, $rExitBytesCount: jasmine.any(Number) }),
      50000
    )
  })

  it('should preserve a pending transport chain and admit unload tails without reporting a drop', () => {
    const telemetryEvents = startFakeTelemetry()
    try {
      const lifeCycle = new LifeCycle()
      const drainOnExit = jasmine.createSpy('drainOnExit').and.returnValue({
        $rBytesCount: 0, $rAllPayloadsSent: false, $rPending: true
      })
      const sendOnExit = jasmine.createSpy('sendOnExit').and.returnValue({
        $rBytesCount: 0, $rCurrentPayloadSent: false, $rPending: true
      })
      const encoder = createDeferredEncoder()
      const collection = doStartSegmentCollection(lifeCycle,
        () => ({ session: { id: 'session-1' }, view: { id: 'view-1' } }),
        { send: jasmine.createSpy('send'), sendOnExit, $rDrainOnExit: drainOnExit }, encoder, false)
      collection.addRecord({ type: RecordType.FullSnapshot, timestamp: 10 })
      lifeCycle.notify(LifeCycleEventType.VIEW_CREATED)
      collection.addRecord({ type: RecordType.IncrementalSnapshot, timestamp: 20 })
      lifeCycle.notify(LifeCycleEventType.PAGE_EXITED, { reason: PageExitReason.UNLOADING })
      encoder.resolve(0, { rawBytesCount: 100000, output: new Uint8Array(100000), outputBytesCount: 100000 })
      encoder.resolve(1)
      expect(sendOnExit).toHaveBeenCalledTimes(2)
      expect(sendOnExit.calls.allArgs().map(args => args[1])).toEqual([60000, 60000])
      expect(sendOnExit.calls.allArgs().every(args => args[0].$rIsValid())).toBeTrue()
      expect(JSON.stringify(telemetryEvents)).not.toContain('page_exit_delivery_budget')
    } finally {
      resetTelemetry()
    }
  })

  it('keeps a single queue owner during synchronous reentry from beacon', async () => {
    const lifecycle = new LifeCycle()
    const encoder = createDeferredEncoder()
    const accepted = []
    let reentered = false
    const exit = () => lifecycle.notify(LifeCycleEventType.PAGE_EXITED, { reason: PageExitReason.UNLOADING })
    const fetch = spyOn(window, 'fetch').and.callFake((_url, options) => {
      const index = options.body.get('index_in_view')
      if (fetch.calls.count() === 1) return Promise.resolve({ status: 429 })
      accepted.push(index)
      return Promise.resolve({ status: 200 })
    })
    spyOn(navigator, 'sendBeacon').and.callFake((_url, body) => {
      accepted.push(body.get('index_in_view'))
      if (!reentered) {
        reentered = true
        exit()
        encoder.resolve(2)
      }
      return true
    })
    const request = createHttpRequest('/replay', 60000, 3, () => {})
    const collection = doStartSegmentCollection(lifecycle, () => ({
      session: { id: 's' }, view: { id: 'reentrant' }
    }), request, encoder, false)
    for (let i = 0; i < 3; i++) {
      collection.addRecord({ type: i ? RecordType.IncrementalSnapshot : RecordType.FullSnapshot, timestamp: 10 + i })
      if (i < 2) {
        lifecycle.notify(LifeCycleEventType.VIEW_CREATED)
        const bytes = i === 0 ? 36000 : 28000
        encoder.resolve(i, { rawBytesCount: bytes, output: new Uint8Array(bytes), outputBytesCount: bytes })
        await Promise.resolve()
        await Promise.resolve()
      }
    }
    const first = Number(fetch.calls.first().args[1].body.get('index_in_view'))
    exit()
    jasmine.clock().tick(1000)
    for (let i = 0; i < 6; i++) await Promise.resolve()
    expect(accepted.map(Number)).toEqual([first, first + 1, first + 2])
    expect(request.$rPendingBytes()).toBe(0)
    collection.stop()
  })

  it('keeps the queued prefix ahead of a new segment when ordinary fetch reenters unload', async () => {
    const life = new LifeCycle()
    const encoder = createDeferredEncoder()
    const request = createHttpRequest('/replay', 60000, 3, () => {})
    const collection = doStartSegmentCollection(life, () => ({
      session: { id: 's' }, view: { id: 'ordinary-reentry' }
    }), request, encoder, false)
    const exit = () => life.notify(LifeCycleEventType.PAGE_EXITED, { reason: PageExitReason.UNLOADING })
    const attempts = []
    let first
    spyOn(window, 'fetch').and.callFake((_url, options) => {
      const index = Number(options.body.get('index_in_view'))
      if (first === undefined) first = index
      const offset = index - first
      attempts.push(offset)
      if (offset === 1) {
        exit()
        encoder.resolve(3)
      }
      return Promise.resolve({ status: offset === 0 ? 429 : offset === 3 ? 400 : 200 })
    })
    const beacons = []
    spyOn(navigator, 'sendBeacon').and.callFake((_url, body) => {
      beacons.push(Number(body.get('index_in_view')) - first)
      return true
    })
    for (let i = 0; i < 4; i++) {
      collection.addRecord({ type: i ? RecordType.IncrementalSnapshot : RecordType.FullSnapshot, timestamp: i + 10 })
      if (i < 3) {
        life.notify(LifeCycleEventType.VIEW_CREATED)
        const bytes = [36000, 28000, 3][i]
        encoder.resolve(i, { rawBytesCount: bytes, outputBytesCount: bytes, output: new Uint8Array(bytes) })
        await Promise.resolve()
        await Promise.resolve()
      }
    }
    exit()
    for (let i = 0; i < 10; i++) await Promise.resolve()
    expect(attempts).toEqual([0, 1, 2, 3])
    expect(beacons).toEqual([0])
    expect(request.$rPendingBytes()).toBe(0)
    collection.stop()
  })

  for (const status of [200, 400]) {
    it('keeps the legacy freeze head in the FIFO during synchronous unload with status ' + status, async () => {
      const life = new LifeCycle()
      const request = createHttpRequest('/replay', 60000, 3, () => {})
      const encoder = createDeferredEncoder()
      const collection = doStartSegmentCollection(life, () => ({
        session: { id: 's' }, view: { id: 'legacy-freeze-' + status }
      }), request, encoder, false)
      const attempts = [], accepted = []
      const index = body => Number(body.get('start')) - 10
      const originalRequest = window.Request
      window.Request = undefined
      try {
        spyOn(window, 'fetch').and.callFake((_url, options) => {
          const i = index(options.body)
          attempts.push('fetch' + i)
          if (i !== 0 || status === 200) accepted.push(i)
          return Promise.resolve({ status: i === 0 ? status : 200 })
        })
        spyOn(navigator, 'sendBeacon').and.callFake((_url, body) => {
          const i = index(body)
          attempts.push('beacon' + i)
          if (i === 0) {
            life.notify(LifeCycleEventType.PAGE_EXITED, { reason: PageExitReason.UNLOADING })
            encoder.resolve(1)
            return false
          }
          accepted.push(i)
          return true
        })
        ;[RecordType.FullSnapshot, RecordType.IncrementalSnapshot].forEach((type, i) => {
          collection.addRecord({ type, timestamp: i + 10 })
          life.notify(LifeCycleEventType.VIEW_CREATED)
        })
        life.notify(LifeCycleEventType.PAGE_EXITED, { reason: PageExitReason.FROZEN })
        encoder.resolve(0)
        await Promise.resolve()
        await Promise.resolve()
        expect(attempts).toEqual(status === 200 ? ['beacon0', 'fetch0', 'fetch1'] : ['beacon0', 'fetch0'])
        expect(accepted).toEqual(status === 200 ? [0, 1] : [])
        expect(request.$rPendingBytes()).toBe(0)
      } finally {
        window.Request = originalRequest
        collection.stop()
      }
    })
  }

  it('keeps a full exit FIFO ordered when beacon reenters before a refused incremental', async () => {
    const life = new LifeCycle()
    const encoder = createDeferredEncoder()
    const request = createHttpRequest('/replay', 60000, 3, () => {})
    const collection = doStartSegmentCollection(life, () => ({
      session: { id: 's' }, view: { id: 'full-exit-reentry' }
    }), request, encoder, false)
    const sizes = [1000, 1000]
    for (let left = 20 * 1024 * 1024 - 2000; left > 0; left -= 40960) {
      sizes.push(Math.min(left, 40960))
    }
    const refused = sizes.length
    sizes.push(1000, 1000, 1000)
    function finish(i) {
      const output = new Uint8Array(sizes[i])
      encoder.resolve(i, { output, rawBytesCount: output.length, outputBytesCount: output.length })
    }
    const accepted = [], attempts = []
    let refuseFirst
    const indexOf = body => Number(body.get('start')) - 10
    spyOn(window, 'fetch').and.callFake((_url, options) => {
      const i = indexOf(options.body)
      attempts.push(i)
      if (i === 0) return new Promise(resolve => { refuseFirst = resolve })
      if (i !== refused) accepted.push(i)
      return Promise.resolve({ status: i === refused ? 400 : 200 })
    })
    spyOn(navigator, 'sendBeacon').and.callFake((_url, body) => {
      const i = indexOf(body)
      attempts.push(i)
      accepted.push(i)
      if (i === 1) finish(refused + 1)
      return true
    })
    sizes.forEach((_, i) => {
      const type = i === 0 || i === refused + 2 ? RecordType.FullSnapshot : RecordType.IncrementalSnapshot
      expect(collection.addRecord({ type, timestamp: 10 + i })).toBeTrue()
      life.notify(LifeCycleEventType.VIEW_CREATED)
      if (i < refused) finish(i)
    })
    life.notify(LifeCycleEventType.PAGE_EXITED, { reason: PageExitReason.UNLOADING })
    refuseFirst({ status: 429 })
    await Promise.resolve()
    await Promise.resolve()
    expect(request.$rPendingBytes()).toBe(20 * 1024 * 1024)
    finish(refused)
    finish(refused + 2)
    jasmine.clock().tick(1000)
    for (let i = 0; i < sizes.length + 10; i++) await Promise.resolve()
    const prefix = Array.from({ length: refused }, (_, i) => i)
    expect(attempts).toEqual([0, ...prefix, refused, refused + 2])
    expect(accepted).toEqual([...prefix, refused + 2])
    expect(request.$rPendingBytes()).toBe(0)
    collection.stop()
  })

  it('preserves every admitted segment before the queue-full boundary and admits the replacement snapshot', async () => {
    const life = new LifeCycle()
    const report = jasmine.createSpy('queue full warning').and.throwError('reporting hook failed')
    const request = createHttpRequest('/replay', 60000, 3, report)
    const encoder = createDeferredEncoder()
    const collection = doStartSegmentCollection(life, () => ({
      session: { id: 's' }, view: { id: 'queue-full-prefix' }
    }), request, encoder, false)
    let unblock, signal
    const attempts = []
    spyOn(window, 'fetch').and.callFake((_url, options) => {
      attempts.push(Number(options.body.get('index_in_view')))
      if (attempts.length === 2) {
        signal = options.signal
        return new Promise(resolve => { unblock = resolve })
      }
      return Promise.resolve({ status: 200 })
    })
    const output = new Uint8Array(40960)
    function stage(type, index) {
      expect(collection.addRecord({ type, timestamp: 10 + index })).toBeTrue()
      life.notify(LifeCycleEventType.VIEW_CREATED)
    }
    const resolve = i => encoder.resolve(i, { output, rawBytesCount: output.length, outputBytesCount: output.length })
    stage(RecordType.FullSnapshot, 0)
    resolve(0)
    await Promise.resolve()
    await Promise.resolve()
    for (let i = 1; i <= 515; i++) stage(RecordType.IncrementalSnapshot, i)
    resolve(1)
    for (let i = 2; i <= 513; i++) resolve(i)
    expect(request.$rPendingBytes()).toBe(513 * output.length)
    resolve(514)
    resolve(515)
    expect(signal.aborted).toBeFalse()
    expect(request.$rPendingBytes()).toBe(513 * output.length)
    unblock({ status: 200 })
    for (let i = 0; i < 520; i++) await Promise.resolve()
    stage(RecordType.FullSnapshot, 516)
    resolve(516)
    for (let i = 0; i < 10; i++) await Promise.resolve()
    const relative = attempts.map(index => index - attempts[0])
    expect(report).toHaveBeenCalledTimes(1)
    expect(relative).toEqual([...Array(514).keys(), 516])
    expect(request.$rPendingBytes()).toBe(0)
    collection.stop()
  })

  function stageDeferredSegments(types, locked, options) {
    const life = new LifeCycle()
    const encoder = createDeferredEncoder()
    const sent = []
    const collection = doStartSegmentCollection(life, () => ({
      session: { id: 's' }, view: { id: 'encoding-order' }
    }), { send: p => sent.push(Number(p.data.get('start'))) }, encoder, locked, options)
    types.forEach((type, i) => {
      expect(collection.addRecord({ type, timestamp: i + 10 })).toBeTrue()
      life.notify(LifeCycleEventType.VIEW_CREATED)
    })
    return { encoder, collection, sent }
  }

  it('releases encoded segments with a legacy Set that has no values iterator', () => {
    const { encoder, sent, collection } = stageDeferredSegments(
      [RecordType.FullSnapshot, RecordType.IncrementalSnapshot], false)
    const values = Set.prototype.values
    try {
      Set.prototype.values = undefined
      encoder.resolve(1)
      encoder.resolve(0)
    } finally {
      Set.prototype.values = values
      collection.stop()
    }
    expect(sent).toEqual([10, 11])
  })

  it('only delivers the valid prefix when an earlier encoding fails after a dependent finished', () => {
    const { FullSnapshot: full, IncrementalSnapshot: inc } = RecordType
    const { encoder, sent, collection } = stageDeferredSegments([full, inc, inc, inc, full], false)
    encoder.resolve(0)
    encoder.resolve(3)
    expect(sent).toEqual([10])
    encoder.resolve(2, { error: new Error('encoding failed') })
    encoder.resolve(1)
    encoder.resolve(4)
    expect(sent).toEqual([10, 11, 14])
    collection.stop()
  })

  it('requests a replacement when the last invalid dependent releases encoder backpressure', () => {
    const { FullSnapshot: full, IncrementalSnapshot: inc } = RecordType
    const reset = jasmine.createSpy('reset')
    const { encoder, collection, sent } = stageDeferredSegments([full, inc, inc], false, { onReplayResetNeeded: reset })
    encoder.resolve(0)
    encoder.getPendingRawBytesCount = () => 100
    encoder.resolve(1, { error: new Error('encoding failed') })
    jasmine.clock().tick(0)
    expect(reset).not.toHaveBeenCalled()
    encoder.getPendingRawBytesCount = () => 0
    encoder.resolve(2)
    jasmine.clock().tick(0)
    expect(reset).toHaveBeenCalledOnceWith('encoder_error')
    expect(sent).toEqual([10])
    collection.stop()
  })

  for (const unlockEarly of [false, true]) {
    it('retains the newest locked snapshot when older results finish ' + (unlockEarly ? 'after unlock' : 'before unlock'), () => {
      const { FullSnapshot: full, IncrementalSnapshot: inc } = RecordType
      const { encoder, sent, collection } = stageDeferredSegments([full, inc, full, inc], true)
      encoder.resolve(2)
      if (unlockEarly) collection.unlockSegment()
      encoder.resolve(0)
      encoder.resolve(1)
      encoder.resolve(3)
      if (!unlockEarly) collection.unlockSegment()
      expect(sent).toEqual([12, 13])
      collection.stop()
    })
  }

  it('keeps the prefix before the earliest transport failure even if a later failure is reported first', () => {
    const life = new LifeCycle()
    const encoder = createDeferredEncoder()
    const submitted = []
    const transport = { send(payload) { submitted.push(payload) } }
    const collection = doStartSegmentCollection(life, () => ({
      session: { id: 's' }, view: { id: 'late-prefix' }
    }), transport, encoder, false)
    for (let i = 0; i < 5; i++) {
      collection.addRecord({ type: i ? RecordType.IncrementalSnapshot : RecordType.FullSnapshot, timestamp: i + 10 })
      life.notify(LifeCycleEventType.VIEW_CREATED)
    }
    ;[0, 3, 1, 2].forEach(i => encoder.resolve(i))
    expect(submitted.map(p => Number(p.data.get('start')))).toEqual([10, 11, 12, 13])
    submitted[3].$rOnPermanentDrop('queue_full')
    submitted[2].$rOnPermanentDrop('http_400')
    encoder.resolve(4)
    expect(submitted.map(p => p.$rIsValid())).toEqual([true, true, false, false])
    collection.stop()
  })

  it('keeps the independent snapshot after a buffered incremental invalidates its generation', () => {
    const lifecycle = new LifeCycle()
    const encoder = createDeferredEncoder()
    const accepted = []
    spyOn(navigator, 'sendBeacon').and.callFake((_url, body) => {
      accepted.push(Number(body.get('index_in_view')))
      if (accepted.length === 2) throw Error('host threw after admission')
      return true
    })
    const fetch = spyOn(window, 'fetch')
    const collection = doStartSegmentCollection(lifecycle, () => ({
      session: { id: 's' }, view: { id: 'buffered' }
    }), createHttpRequest('/replay', 60000, 3, () => {}), encoder, false)
    const records = [RecordType.FullSnapshot, RecordType.IncrementalSnapshot,
      RecordType.IncrementalSnapshot, RecordType.FullSnapshot]
    records.forEach((type, i) => {
      collection.addRecord({ type, timestamp: 10 + i })
      if (i < 3) lifecycle.notify(LifeCycleEventType.VIEW_CREATED)
    })
    lifecycle.notify(LifeCycleEventType.PAGE_EXITED, { reason: PageExitReason.UNLOADING })
    ;[1, 2, 0, 3].forEach(index => encoder.resolve(index))
    expect(accepted).toEqual([accepted[0], accepted[0] + 1, accepted[0] + 3])
    expect(fetch).not.toHaveBeenCalled()
    collection.stop()
  })

  it('charges an unconfirmed beacon without exhausting the remaining unload budget', () => {
    const telemetryEvents = startFakeTelemetry()
    try {
      const lifeCycle = new LifeCycle()
      const encoder = createDeferredEncoder()
      const drainOnExit = () => ({
        $rBytesCount: 1000, $rAllPayloadsSent: false, $rUnconfirmed: true
      })
      const sendOnExit = jasmine.createSpy('sendOnExit').and.returnValue({
        $rBytesCount: 2000, $rCurrentPayloadSent: false, $rUnconfirmed: true
      })
      const collection = doStartSegmentCollection(lifeCycle,
        () => ({ session: { id: 'session-1' }, view: { id: 'view-1' } }),
        { send: jasmine.createSpy('send'), sendOnExit, $rDrainOnExit: drainOnExit }, encoder, false)
      collection.addRecord({ type: RecordType.FullSnapshot, timestamp: 10 })
      lifeCycle.notify(LifeCycleEventType.VIEW_CREATED)
      collection.addRecord({ type: RecordType.FullSnapshot, timestamp: 20 })
      lifeCycle.notify(LifeCycleEventType.PAGE_EXITED, { reason: PageExitReason.UNLOADING })
      encoder.resolve(0)
      encoder.resolve(1)
      expect(sendOnExit.calls.allArgs().map(args => args[1])).toEqual([59000, 57000])
      expect(JSON.stringify(telemetryEvents)).not.toContain('page_exit_delivery_budget')
    } finally {
      resetTelemetry()
    }
  })

  it('should let a deferred segment finish asynchronously after a normal stop', () => {
    const lifeCycle = new LifeCycle()
    const send = jasmine.createSpy('send')
    const encoder = createDeferredEncoder()
    encoder.flushPendingActionsSync = jasmine
      .createSpy('flushPendingActionsSync')
      .and.callFake(() => encoder.resolve(0))
    const segmentCollection = doStartSegmentCollection(
      lifeCycle,
      () => ({
        session: { id: 'session-1' },
        view: { id: 'view-1' }
      }),
      { send, sendOnExit: jasmine.createSpy('sendOnExit') },
      encoder,
      false
    )

    segmentCollection.addRecord({
      type: RecordType.FullSnapshot,
      timestamp: 10
    })
    segmentCollection.stop('manual_stop')

    expect(encoder.flushPendingActionsSync).not.toHaveBeenCalled()
    expect(send).not.toHaveBeenCalled()

    encoder.resolve(0)

    expect(send).toHaveBeenCalledTimes(1)
  })

  it('should preserve multiple real deflate groups over 60 KiB after a normal stop', () => {
    const listeners = {}
    const worker = {
      postMessage: jasmine.createSpy('postMessage'),
      addEventListener: (type, listener) => {
        listeners[type] = listener
      },
      removeEventListener: jasmine.createSpy('removeEventListener')
    }
    const encoder = createDeflateEncoder(
      worker,
      DeflateEncoderStreamId.REPLAY
    )
    const flushPendingActionsSync = spyOn(
      encoder,
      'flushPendingActionsSync'
    ).and.callThrough()
    const send = jasmine.createSpy('send')
    const sendOnExit = jasmine.createSpy('sendOnExit')
    const lifeCycle = new LifeCycle()
    const segmentCollection = doStartSegmentCollection(
      lifeCycle,
      () => ({
        session: { id: 'session-1' },
        view: { id: 'view-1' }
      }),
      { send, sendOnExit },
      encoder,
      false,
      {
        // Mirrors a final anchor that could not be admitted. A normal stop must
        // not synchronously consume and clear older shared encoder groups.
        beforePageExitFlush: () => false
      }
    )

    expect(
      segmentCollection.addRecord({
        type: RecordType.FullSnapshot,
        timestamp: 10,
        data: { value: 'a'.repeat(40000) }
      })
    ).toBeTrue()
    lifeCycle.notify(LifeCycleEventType.VIEW_CREATED)
    expect(
      segmentCollection.addRecord({
        type: RecordType.IncrementalSnapshot,
        timestamp: 20,
        data: { value: 'b'.repeat(40000) }
      })
    ).toBeTrue()
    lifeCycle.notify(LifeCycleEventType.VIEW_CREATED)
    const pendingRawBytesBeforeStop = encoder.getPendingRawBytesCount()
    expect(pendingRawBytesBeforeStop).toBeGreaterThan(SEGMENT_BYTES_LIMIT)

    segmentCollection.stop('manual_stop')

    expect(flushPendingActionsSync).not.toHaveBeenCalled()
    expect(encoder.getPendingRawBytesCount()).toBe(pendingRawBytesBeforeStop)
    expect(send).not.toHaveBeenCalled()

    for (let id = 0; id < 4; id += 1) {
      listeners.message({
        data: {
          type: 'wrote',
          id,
          streamId: DeflateEncoderStreamId.REPLAY,
          additionalBytesCount: 1,
          result: new Uint8Array([id + 1]),
          trailer: new Uint8Array([9])
        }
      })
    }

    expect(send).toHaveBeenCalledTimes(2)
    expect(sendOnExit).not.toHaveBeenCalled()
    expect(encoder.getPendingRawBytesCount()).toBe(0)
  })

  it('should keep async encoder boundaries ordered across recorder generations', () => {
    const listeners = {}
    const worker = {
      postMessage: jasmine.createSpy('postMessage'),
      addEventListener: (type, listener) => {
        listeners[type] = listener
      },
      removeEventListener: jasmine.createSpy('removeEventListener')
    }
    const encoder = createDeflateEncoder(
      worker,
      DeflateEncoderStreamId.REPLAY
    )
    const send = jasmine.createSpy('send')
    const request = {
      send,
      sendOnExit: jasmine.createSpy('sendOnExit')
    }
    const startCollection = (sessionId) =>
      doStartSegmentCollection(
        new LifeCycle(),
        () => ({
          session: { id: sessionId },
          view: { id: 'view-1' }
        }),
        request,
        encoder,
        false
      )

    const firstCollection = startCollection('session-1')
    firstCollection.addRecord({
      type: RecordType.FullSnapshot,
      timestamp: 10
    })
    firstCollection.stop('session_expire')
    const secondCollection = startCollection('session-2')
    secondCollection.addRecord({
      type: RecordType.FullSnapshot,
      timestamp: 20
    })
    secondCollection.stop('manual_stop')

    expect(
      worker.postMessage.calls.allArgs().map((args) => args[0].action)
    ).toEqual(['write', 'write', 'reset', 'write', 'write', 'reset'])
    expect(send).not.toHaveBeenCalled()

    listeners.message({
      data: {
        type: 'wrote',
        id: 0,
        streamId: DeflateEncoderStreamId.REPLAY,
        additionalBytesCount: 5,
        result: new Uint8Array([1]),
        trailer: new Uint8Array([9])
      }
    })
    expect(send).not.toHaveBeenCalled()
    listeners.message({
      data: {
        type: 'wrote',
        id: 1,
        streamId: DeflateEncoderStreamId.REPLAY,
        additionalBytesCount: 5,
        result: new Uint8Array([2]),
        trailer: new Uint8Array([3])
      }
    })
    expect(send).toHaveBeenCalledTimes(1)
    expect(send.calls.argsFor(0)[0].data.get('session_id')).toBe(
      'session-1'
    )

    listeners.message({
      data: {
        type: 'wrote',
        id: 2,
        streamId: DeflateEncoderStreamId.REPLAY,
        additionalBytesCount: 5,
        result: new Uint8Array([4]),
        trailer: new Uint8Array([9])
      }
    })
    expect(send).toHaveBeenCalledTimes(1)
    listeners.message({
      data: {
        type: 'wrote',
        id: 3,
        streamId: DeflateEncoderStreamId.REPLAY,
        additionalBytesCount: 5,
        result: new Uint8Array([5]),
        trailer: new Uint8Array([6])
      }
    })
    expect(send).toHaveBeenCalledTimes(2)
    expect(send.calls.argsFor(1)[0].data.get('session_id')).toBe(
      'session-2'
    )
  })

  it('should finalize but not send a mandatory recovery tail when its baseline is abandoned', () => {
    const lifeCycle = new LifeCycle()
    const send = jasmine.createSpy('send')
    const sendOnExit = jasmine.createSpy('sendOnExit')
    const encoder = createEncoder()
    const segmentCollection = doStartSegmentCollection(
      lifeCycle,
      () => ({
        session: { id: 'session-1' },
        view: { id: 'view-1' }
      }),
      { send, sendOnExit },
      encoder,
      false
    )

    segmentCollection.addRecord({
      type: RecordType.FullSnapshot,
      timestamp: 10
    })
    segmentCollection.addRecord({
      type: RecordType.IncrementalSnapshot,
      timestamp: 20
    })
    segmentCollection.$rBeginMandatoryRecovery()
    segmentCollection.$rDiscardMandatoryRecovery()

    expect(encoder.finish).toHaveBeenCalledTimes(1)
    expect(send).not.toHaveBeenCalled()
    expect(sendOnExit).not.toHaveBeenCalled()

    segmentCollection.addRecord({
      type: RecordType.FullSnapshot,
      timestamp: 30
    })
    segmentCollection.stop()

    expect(encoder.finish).toHaveBeenCalledTimes(2)
    expect(send).toHaveBeenCalledTimes(1)
    expect(sendOnExit).not.toHaveBeenCalled()
  })

  it('should only release a held recovery tail after its replacement baseline is admitted', () => {
    const lifeCycle = new LifeCycle()
    const send = jasmine.createSpy('send')
    const encoder = createEncoder()
    const segmentCollection = doStartSegmentCollection(
      lifeCycle,
      () => ({
        session: { id: 'session-1' },
        view: { id: 'view-1' }
      }),
      {
        send,
        sendOnExit: jasmine.createSpy('sendOnExit')
      },
      encoder,
      false
    )

    segmentCollection.addRecord({
      type: RecordType.FullSnapshot,
      timestamp: 10
    })
    segmentCollection.addRecord({
      type: RecordType.IncrementalSnapshot,
      timestamp: 20
    })
    segmentCollection.$rBeginMandatoryRecovery()

    expect(send).not.toHaveBeenCalled()
    segmentCollection.addRecord({
      type: RecordType.FullSnapshot,
      timestamp: 30
    })

    expect(encoder.finish).toHaveBeenCalledTimes(1)
    expect(send).toHaveBeenCalledTimes(1)
  })

  it('should remain stopped after discarding a held mandatory recovery tail', () => {
    const lifeCycle = new LifeCycle()
    const encoder = createEncoder()
    const segmentCollection = doStartSegmentCollection(
      lifeCycle,
      () => ({
        session: { id: 'session-1' },
        view: { id: 'view-1' }
      }),
      {
        send: jasmine.createSpy('send'),
        sendOnExit: jasmine.createSpy('sendOnExit')
      },
      encoder,
      false
    )

    segmentCollection.addRecord({
      type: RecordType.FullSnapshot,
      timestamp: 10
    })
    segmentCollection.$rBeginMandatoryRecovery()
    segmentCollection.stop()

    expect(encoder.finish).toHaveBeenCalledTimes(1)
    expect(
      segmentCollection.addRecord({
        type: RecordType.FullSnapshot,
        timestamp: 20
      })
    ).toBeFalse()
  })

  it('should notify recovery after an asynchronously discarded mandatory tail drains encoder backpressure', () => {
    const lifeCycle = new LifeCycle()
    const encoder = createDeferredEncoder()
    let pendingRawBytesCount = 0
    encoder.getPendingRawBytesCount = () => pendingRawBytesCount
    const onReplayResetNeeded = jasmine.createSpy('onReplayResetNeeded')
    const segmentCollection = doStartSegmentCollection(
      lifeCycle,
      () => ({
        session: { id: 'session-1' },
        view: { id: 'view-1' }
      }),
      {
        send: jasmine.createSpy('send'),
        sendOnExit: jasmine.createSpy('sendOnExit')
      },
      encoder,
      false,
      {
        pendingRawBytesLimit: 1000,
        onReplayResetNeeded
      }
    )

    segmentCollection.addRecord({
      type: RecordType.FullSnapshot,
      timestamp: 10
    })
    segmentCollection.addRecord({
      type: RecordType.IncrementalSnapshot,
      timestamp: 20
    })
    segmentCollection.$rBeginMandatoryRecovery()
    pendingRawBytesCount = 1000

    expect(
      segmentCollection.addRecord({
        type: RecordType.FullSnapshot,
        timestamp: 30
      })
    ).toBeFalse()
    expect(onReplayResetNeeded).not.toHaveBeenCalled()

    pendingRawBytesCount = 0
    encoder.resolve(0)
    jasmine.clock().tick(0)

    expect(onReplayResetNeeded).toHaveBeenCalledOnceWith(
      'full_snapshot_encoder_backpressure'
    )
  })

  it('should not exhaust recovery on repeated transient full snapshot backpressure', () => {
    const lifeCycle = new LifeCycle()
    const encoder = createEncoder()
    let pendingRawBytesCount = 1000
    encoder.getPendingRawBytesCount = () => pendingRawBytesCount
    const onReplayResetExhausted = jasmine.createSpy(
      'onReplayResetExhausted'
    )
    const segmentCollection = doStartSegmentCollection(
      lifeCycle,
      () => ({
        session: { id: 'session-1' },
        view: { id: 'view-1' }
      }),
      {
        send: jasmine.createSpy('send'),
        sendOnExit: jasmine.createSpy('sendOnExit')
      },
      encoder,
      false,
      {
        pendingRawBytesLimit: 1000,
        onReplayResetNeeded: jasmine.createSpy('onReplayResetNeeded'),
        onReplayResetExhausted
      }
    )

    for (let attempt = 0; attempt < 4; attempt += 1) {
      expect(
        segmentCollection.addRecord({
          type: RecordType.FullSnapshot,
          timestamp: 10 + attempt
        })
      ).toBeFalse()
      expect(
        segmentCollection.$rWasLastAddRecordBackpressured()
      ).toBeTrue()
    }

    expect(onReplayResetExhausted).not.toHaveBeenCalled()
    pendingRawBytesCount = 0
    expect(
      segmentCollection.addRecord({
        type: RecordType.FullSnapshot,
        timestamp: 20
      })
    ).toBeTrue()
  })

  it('should gate a replay generation after a permanent transport drop', () => {
    const lifeCycle = new LifeCycle()
    const onReplayResetNeeded = jasmine.createSpy('onReplayResetNeeded')
    const send = jasmine.createSpy('send').and.callFake((payload) => {
      if (send.calls.count() === 1) {
        payload.$rOnPermanentDrop('queue_full')
      }
    })
    const segmentCollection = doStartSegmentCollection(
      lifeCycle,
      () => ({
        session: { id: 'session-1' },
        view: { id: 'view-1' }
      }),
      { send, sendOnExit: jasmine.createSpy('sendOnExit') },
      createEncoder(),
      false,
      { onReplayResetNeeded }
    )

    expect(
      segmentCollection.addRecord({
        type: RecordType.FullSnapshot,
        timestamp: 10
      })
    ).toBeTrue()
    lifeCycle.notify(LifeCycleEventType.VIEW_CREATED)
    jasmine.clock().tick(0)

    expect(onReplayResetNeeded).toHaveBeenCalledOnceWith(
      'transport_queue_full'
    )
    expect(
      segmentCollection.addRecord({
        type: RecordType.IncrementalSnapshot,
        timestamp: 20
      })
    ).toBeFalse()
    expect(
      segmentCollection.addRecord({
        type: RecordType.FullSnapshot,
        timestamp: 30
      })
    ).toBeTrue()
    lifeCycle.notify(LifeCycleEventType.VIEW_CREATED)

    expect(send).toHaveBeenCalledTimes(2)
  })

  it('should isolate a stopped collection late transport callback from a new collection', () => {
    const payloads = []
    const request = {
      send: (payload) => payloads.push(payload),
      sendOnExit: jasmine.createSpy('sendOnExit')
    }
    const firstLifeCycle = new LifeCycle()
    const firstCollection = doStartSegmentCollection(
      firstLifeCycle,
      () => ({
        session: { id: 'session-1' },
        view: { id: 'view-1' }
      }),
      request,
      createEncoder(),
      false
    )
    firstCollection.addRecord({
      type: RecordType.FullSnapshot,
      timestamp: 10
    })
    firstLifeCycle.notify(LifeCycleEventType.VIEW_CREATED)
    firstCollection.stop('session_expire')

    const secondLifeCycle = new LifeCycle()
    const onReplayResetNeeded = jasmine.createSpy('onReplayResetNeeded')
    const secondCollection = doStartSegmentCollection(
      secondLifeCycle,
      () => ({
        session: { id: 'session-2' },
        view: { id: 'view-2' }
      }),
      request,
      createEncoder(),
      false,
      { onReplayResetNeeded }
    )
    secondCollection.addRecord({
      type: RecordType.FullSnapshot,
      timestamp: 20
    })
    secondLifeCycle.notify(LifeCycleEventType.VIEW_CREATED)

    payloads[0].$rOnPermanentDrop('retry_exhausted')
    jasmine.clock().tick(0)

    expect(onReplayResetNeeded).not.toHaveBeenCalled()
    expect(
      secondCollection.addRecord({
        type: RecordType.IncrementalSnapshot,
        timestamp: 30
      })
    ).toBeTrue()
  })

  it('should request a new full snapshot and gate incrementals after dropping a full snapshot', () => {
    const lifeCycle = new LifeCycle()
    const onReplayResetNeeded = jasmine.createSpy('onReplayResetNeeded')
    const encoder = createEncoder()
    const segmentCollection = doStartSegmentCollection(
      lifeCycle,
      () => ({
        session: { id: 'session-1' },
        view: { id: 'view-1' }
      }),
      {
        send: jasmine.createSpy('send'),
        sendOnExit: jasmine.createSpy('sendOnExit')
      },
      encoder,
      false,
      {
        pendingRawBytesLimit: 1000,
        onReplayResetNeeded
      }
    )

    expect(
      segmentCollection.addRecord({
        type: RecordType.FullSnapshot,
        timestamp: 10,
        value: { toJSON() { throw new Error('invalid snapshot') } }
      })
    ).toBeFalse()
    const writesAfterDroppedSnapshot = encoder.write.calls.count()
    expect(
      segmentCollection.addRecord({
        type: RecordType.IncrementalSnapshot,
        timestamp: 20
      })
    ).toBeFalse()
    expect(
      segmentCollection.$rWasLastAddRecordBackpressured()
    ).toBeFalse()
    jasmine.clock().tick(0)

    expect(encoder.write.calls.count()).toBe(writesAfterDroppedSnapshot)
    expect(onReplayResetNeeded).toHaveBeenCalledOnceWith(
      'full_snapshot_too_large'
    )

    expect(
      segmentCollection.addRecord({
        type: RecordType.FullSnapshot,
        timestamp: 30
      })
    ).toBeTrue()
    expect(
      segmentCollection.addRecord({
        type: RecordType.IncrementalSnapshot,
        timestamp: 40
      })
    ).toBeTrue()

    expect(encoder.write.calls.count()).toBeGreaterThan(
      writesAfterDroppedSnapshot
    )
  })

  it('should keep Meta and Focus with a replacement full snapshot', () => {
    const lifeCycle = new LifeCycle()
    const flushedSegments = []
    const segmentCollection = doStartSegmentCollection(
      lifeCycle,
      () => ({
        session: { id: 'session-1' },
        view: { id: 'view-1' }
      }),
      {
        send: jasmine.createSpy('send'),
        sendOnExit: jasmine.createSpy('sendOnExit')
      },
      createEncoder(),
      false,
      {
        pendingRawBytesLimit: 1000,
        onReplayResetNeeded: jasmine.createSpy('onReplayResetNeeded'),
        onSegmentFlushed: (segment) => flushedSegments.push(segment)
      }
    )

    expect(
      segmentCollection.addRecord({
        type: RecordType.FullSnapshot,
        timestamp: 10,
        value: { toJSON() { throw new Error('invalid snapshot') } }
      })
    ).toBeFalse()
    jasmine.clock().tick(0)

    expect(
      segmentCollection.addRecord({
        type: RecordType.Meta,
        timestamp: 20,
        data: { width: 1280, height: 720 }
      })
    ).toBeTrue()
    expect(
      segmentCollection.addRecord({
        type: RecordType.Focus,
        timestamp: 20,
        data: { has_focus: true }
      })
    ).toBeTrue()
    expect(
      segmentCollection.addRecord({
        type: RecordType.FullSnapshot,
        timestamp: 20
      })
    ).toBeTrue()
    jasmine.clock().tick(SEGMENT_DURATION_LIMIT)

    expect(flushedSegments.length).toBe(1)
    expect(flushedSegments[0].recordCountsByType).toEqual({
      meta: 1,
      focus: 1,
      full_snapshot: 1
    })
  })

  ;['Meta', 'Focus', 'FullSnapshot'].forEach(
    (failingRecordName, failingWriteIndex) => {
      it(
        'should reject the baseline transaction when ' +
          failingRecordName +
          ' encoding fails synchronously',
        () => {
          const lifeCycle = new LifeCycle()
          const encoder = createEncoder()
          let writeIndex = 0
          encoder.write.and.callFake((data, callback) => {
            encoder.empty = false
            const currentWriteIndex = writeIndex
            writeIndex += 1
            if (!callback) {
              return
            }
            if (
              currentWriteIndex % (failingWriteIndex + 1) ===
              failingWriteIndex
            ) {
              callback(0, new Error('synchronous encoder failure'))
            } else {
              callback(data.length)
            }
          })
          const onReplayResetNeeded = jasmine.createSpy(
            'onReplayResetNeeded'
          )
          const onReplayResetExhausted = jasmine.createSpy(
            'onReplayResetExhausted'
          )
          const segmentCollection = doStartSegmentCollection(
            lifeCycle,
            () => ({
              session: { id: 'session-1' },
              view: { id: 'view-1' }
            }),
            {
              send: jasmine.createSpy('send'),
              sendOnExit: jasmine.createSpy('sendOnExit')
            },
            encoder,
            false,
            {
              onReplayResetNeeded,
              onReplayResetExhausted
            }
          )

          for (let attemptIndex = 0; attemptIndex < 3; attemptIndex += 1) {
            let accepted
            expect(() => {
              accepted = segmentCollection.$rAddBaselineRecords([
                {
                  type: RecordType.Meta,
                  timestamp: 10 + attemptIndex,
                  data: { width: 1280, height: 720 }
                },
                {
                  type: RecordType.Focus,
                  timestamp: 10 + attemptIndex,
                  data: { has_focus: true }
                },
                {
                  type: RecordType.FullSnapshot,
                  timestamp: 10 + attemptIndex
                }
              ])
            }).not.toThrow()
            expect(accepted).toBeFalse()
            if (attemptIndex < 2) {
              jasmine.clock().tick(0)
              expect(onReplayResetNeeded).toHaveBeenCalledTimes(
                attemptIndex + 1
              )
            }
          }

          expect(encoder.write).toHaveBeenCalledTimes(
            (failingWriteIndex + 1) * 3
          )
          expect(onReplayResetNeeded.calls.allArgs()).toEqual([
            ['encoder_error'],
            ['encoder_error']
          ])
          expect(onReplayResetExhausted).toHaveBeenCalledOnceWith(
            'encoder_error'
          )
        }
      )
    }
  )

  it('should replay the whole baseline transaction when its prelude fills the segment', () => {
    setSegmentBytesLimit(2)
    const lifeCycle = new LifeCycle()
    const flushedSegments = []
    spyOn(JSON, 'stringify').and.callThrough()
    const encoder = createEncoder()
    encoder.write.and.callFake((_data, callback) => {
      encoder.empty = false
      if (callback) {
        callback(1)
      }
    })
    encoder.finish.and.callFake((callback) => {
      encoder.empty = true
      callback({
        rawBytesCount: 1,
        output: new Uint8Array([1]),
        outputBytesCount: 1
      })
    })
    const segmentCollection = doStartSegmentCollection(
      lifeCycle,
      () => ({
        session: { id: 'session-1' },
        view: { id: 'view-1' }
      }),
      {
        send: jasmine.createSpy('send'),
        sendOnExit: jasmine.createSpy('sendOnExit')
      },
      encoder,
      false,
      {
        onReplayResetNeeded: jasmine.createSpy('onReplayResetNeeded'),
        onSegmentFlushed: (segment) => flushedSegments.push(segment)
      }
    )

    expect(
      segmentCollection.addRecord({
        type: RecordType.FullSnapshot,
        timestamp: 10
      })
    ).toBeTrue()
    expect(
      segmentCollection.addRecord({
        type: RecordType.IncrementalSnapshot,
        timestamp: 11
      })
    ).toBeTrue()

    const replacementFullSnapshot = {
      type: RecordType.FullSnapshot,
      timestamp: 20
    }
    expect(
      segmentCollection.$rAddBaselineRecords([
        {
          type: RecordType.Meta,
          timestamp: 20,
          data: { width: 1280, height: 720 }
        },
        {
          type: RecordType.Focus,
          timestamp: 20,
          data: { has_focus: true }
        },
        replacementFullSnapshot
      ])
    ).toBeTrue()
    jasmine.clock().tick(SEGMENT_DURATION_LIMIT)

    expect(flushedSegments.length).toBe(2)
    expect(flushedSegments[1].recordCountsByType).toEqual({
      meta: 1,
      focus: 1,
      full_snapshot: 1
    })
    expect(
      flushedSegments.some(
        (segment) =>
          segment.recordCountsByType.meta &&
          !segment.recordCountsByType.full_snapshot
      )
    ).toBeFalse()
    // Existing segment, discarded prelude attempt, successful transaction.
    expect(encoder.finish).toHaveBeenCalledTimes(3)
    expect(
      JSON.stringify.calls
        .allArgs()
        .filter((args) => args[0] === replacementFullSnapshot).length
    ).toBe(1)
  })

  it('should discard a rejected baseline transaction without sending its prelude', () => {
    const lifeCycle = new LifeCycle()
    const send = jasmine.createSpy('send')
    const flushedSegments = []
    const segmentCollection = doStartSegmentCollection(
      lifeCycle,
      () => ({
        session: { id: 'session-1' },
        view: { id: 'view-1' }
      }),
      {
        send,
        sendOnExit: jasmine.createSpy('sendOnExit')
      },
      createEncoder(),
      false,
      {
        pendingRawBytesLimit: 1000,
        onReplayResetNeeded: jasmine.createSpy('onReplayResetNeeded'),
        onSegmentFlushed: (segment) => flushedSegments.push(segment)
      }
    )

    expect(segmentCollection.flushBufferSegment()).toBeTrue()
    expect(
      segmentCollection.$rAddBaselineRecords([
        {
          type: RecordType.Meta,
          timestamp: 20,
          data: { width: 1280, height: 720 }
        },
        {
          type: RecordType.Focus,
          timestamp: 20,
          data: { has_focus: true }
        },
        {
          type: RecordType.FullSnapshot,
          timestamp: 20,
          value: { toJSON() { throw new Error('invalid snapshot') } }
        }
      ])
    ).toBeFalse()
    jasmine.clock().tick(SEGMENT_DURATION_LIMIT)

    expect(send).not.toHaveBeenCalled()
    expect(flushedSegments).toEqual([])
    expect(segmentCollection.flushBufferSegment()).toBeTrue()
    expect(
      segmentCollection.$rAddBaselineRecords([
        {
          type: RecordType.Meta,
          timestamp: 30,
          data: { width: 1280, height: 720 }
        },
        {
          type: RecordType.Focus,
          timestamp: 30,
          data: { has_focus: true }
        },
        {
          type: RecordType.FullSnapshot,
          timestamp: 30
        }
      ])
    ).toBeTrue()
    expect(send).toHaveBeenCalledTimes(1)
    expect(flushedSegments[0].recordCountsByType).toEqual({
      meta: 1,
      focus: 1,
      full_snapshot: 1
    })
  })

  it('should locally reject an oversized incremental without requesting a baseline reset', () => {
    const lifeCycle = new LifeCycle()
    const onReplayResetNeeded = jasmine.createSpy('onReplayResetNeeded')
    const encoder = createEncoder()
    const segmentCollection = doStartSegmentCollection(
      lifeCycle,
      () => ({
        session: { id: 'session-1' },
        view: { id: 'view-1' }
      }),
      {
        send: jasmine.createSpy('send'),
        sendOnExit: jasmine.createSpy('sendOnExit')
      },
      encoder,
      false,
      {
        pendingRawBytesLimit: 1000,
        onReplayResetNeeded
      }
    )

    expect(
      segmentCollection.addRecord({
        type: RecordType.FullSnapshot,
        timestamp: 10
      })
    ).toBeTrue()
    expect(
      segmentCollection.addRecord({
        type: RecordType.IncrementalSnapshot,
        timestamp: 20,
        value: 'x'.repeat(600)
      })
    ).toBeFalse()
    jasmine.clock().tick(0)

    expect(onReplayResetNeeded).not.toHaveBeenCalled()
    expect(
      segmentCollection.addRecord({
        type: RecordType.IncrementalSnapshot,
        timestamp: 30
      })
    ).toBeTrue()
    expect(
      segmentCollection.$rWasLastAddRecordBackpressured()
    ).toBeFalse()
  })

  it('should reject an oversized first canvas record and recover with a smaller frame', () => {
    const lifeCycle = new LifeCycle()
    const onReplayResetNeeded = jasmine.createSpy('onReplayResetNeeded')
    const encoder = createEncoder()
    const send = jasmine.createSpy('send')
    const segmentCollection = doStartSegmentCollection(
      lifeCycle,
      () => ({
        session: { id: 'session-1' },
        view: { id: 'view-1' }
      }),
      {
        send,
        sendOnExit: jasmine.createSpy('sendOnExit')
      },
      encoder,
      false,
      { onReplayResetNeeded }
    )
    const oversizedEncodedBytesCount = 80 * 1024
    const oversizedBase64Length = Math.ceil(
      (oversizedEncodedBytesCount * 4) / 3
    )

    expect(
      segmentCollection.addRecord({
        type: RecordType.FullSnapshot,
        timestamp: 10
      })
    ).toBeTrue()
    expect(
      segmentCollection.addRecord({
        type: RecordType.IncrementalSnapshot,
        timestamp: 20,
        data: {
          source: IncrementalSource.CanvasMutation,
          encodedBytesCount: oversizedEncodedBytesCount,
          commands: [
            {
              property: 'drawImage',
              args: ['A'.repeat(oversizedBase64Length)]
            }
          ]
        }
      })
    ).toBeFalse()
    const writesAfterOversizedFrame = encoder.write.calls.count()

    expect(onReplayResetNeeded).not.toHaveBeenCalled()
    expect(encoder.finish).not.toHaveBeenCalled()
    expect(send).not.toHaveBeenCalled()
    expect(
      segmentCollection.addRecord({
        type: RecordType.IncrementalSnapshot,
        timestamp: 30,
        data: {
          source: IncrementalSource.CanvasMutation,
          encodedBytesCount: 3,
          commands: [
            {
              property: 'drawImage',
              args: ['QUJD']
            }
          ]
        }
      })
    ).toBeTrue()
    expect(encoder.write.calls.count()).toBe(writesAfterOversizedFrame + 1)
  })

  it('should recover after synchronously rejecting an incremental for encoder backpressure', () => {
    const lifeCycle = new LifeCycle()
    const onReplayResetNeeded = jasmine.createSpy('onReplayResetNeeded')
    const encoder = createEncoder()
    let pendingRawBytesCount = 0
    encoder.getPendingRawBytesCount = () => pendingRawBytesCount
    const segmentCollection = doStartSegmentCollection(
      lifeCycle,
      () => ({
        session: { id: 'session-1' },
        view: { id: 'view-1' }
      }),
      {
        send: jasmine.createSpy('send'),
        sendOnExit: jasmine.createSpy('sendOnExit')
      },
      encoder,
      false,
      {
        pendingRawBytesLimit: 1000,
        onReplayResetNeeded
      }
    )

    expect(
      segmentCollection.addRecord({
        type: RecordType.FullSnapshot,
        timestamp: 10
      })
    ).toBeTrue()
    pendingRawBytesCount = 950
    expect(
      segmentCollection.addRecord({
        type: RecordType.IncrementalSnapshot,
        timestamp: 20
      })
    ).toBeFalse()
    expect(
      segmentCollection.$rWasLastAddRecordBackpressured()
    ).toBeTrue()
    jasmine.clock().tick(0)

    expect(onReplayResetNeeded).not.toHaveBeenCalled()
    pendingRawBytesCount = 0
    const writesBeforeRecovery = encoder.write.calls.count()
    expect(
      segmentCollection.addRecord({
        type: RecordType.IncrementalSnapshot,
        timestamp: 30
      })
    ).toBeTrue()
    expect(
      segmentCollection.$rWasLastAddRecordBackpressured()
    ).toBeFalse()
    expect(encoder.write.calls.count()).toBeGreaterThan(writesBeforeRecovery)
  })

  it('should admit only the fixed internal time anchor through a bounded encoder reserve', () => {
    const lifeCycle = new LifeCycle()
    const onReplayResetNeeded = jasmine.createSpy('onReplayResetNeeded')
    const encoder = createEncoder()
    let pendingRawBytesCount = 0
    encoder.getPendingRawBytesCount = () => pendingRawBytesCount
    const segmentCollection = doStartSegmentCollection(
      lifeCycle,
      () => ({
        session: { id: 'session-1' },
        view: { id: 'view-1' }
      }),
      {
        send: jasmine.createSpy('send'),
        sendOnExit: jasmine.createSpy('sendOnExit')
      },
      encoder,
      false,
      {
        pendingRawBytesLimit: 1000,
        onReplayResetNeeded
      }
    )

    expect(
      segmentCollection.addRecord({
        type: RecordType.FullSnapshot,
        timestamp: 10
      })
    ).toBeTrue()
    pendingRawBytesCount = 950
    expect(
      segmentCollection.addRecord({
        type: SESSION_REPLAY_TIME_ANCHOR_RECORD_TYPE,
        timestamp: 20,
        data: {
          tag: SESSION_REPLAY_TIME_ANCHOR_TAG,
          payload: {}
        }
      })
    ).toBeTrue()
    expect(
      segmentCollection.$rWasLastAddRecordBackpressured()
    ).toBeFalse()
    jasmine.clock().tick(0)
    expect(onReplayResetNeeded).not.toHaveBeenCalled()

    pendingRawBytesCount =
      1000 + SESSION_REPLAY_TIME_ANCHOR_BACKPRESSURE_RESERVE
    expect(
      segmentCollection.addRecord({
        type: SESSION_REPLAY_TIME_ANCHOR_RECORD_TYPE,
        timestamp: 25,
        data: {
          tag: SESSION_REPLAY_TIME_ANCHOR_TAG,
          payload: {}
        }
      })
    ).toBeFalse()
    expect(
      segmentCollection.$rWasLastAddRecordBackpressured()
    ).toBeTrue()
    jasmine.clock().tick(0)
    expect(onReplayResetNeeded).not.toHaveBeenCalled()

    // Other records do not use the anchor reserve. They wait for capacity
    // without invalidating the already-admitted baseline.
    pendingRawBytesCount = 0
    expect(
      segmentCollection.addRecord({
        type: RecordType.IncrementalSnapshot,
        timestamp: 30
      })
    ).toBeTrue()
    pendingRawBytesCount = 950
    expect(
      segmentCollection.addRecord({
        type: RecordType.Focus,
        timestamp: 40,
        data: { has_focus: true }
      })
    ).toBeFalse()
    pendingRawBytesCount = 0
    expect(
      segmentCollection.addRecord({
        type: RecordType.IncrementalSnapshot,
        timestamp: 50
      })
    ).toBeTrue()
    expect(onReplayResetNeeded).not.toHaveBeenCalled()
  })

  it('should reject an oversized same-tag Custom record and invalidate the baseline', () => {
    const lifeCycle = new LifeCycle()
    const onReplayResetNeeded = jasmine.createSpy('onReplayResetNeeded')
    const segmentCollection = doStartSegmentCollection(
      lifeCycle,
      () => ({
        session: { id: 'session-1' },
        view: { id: 'view-1' }
      }),
      {
        send: jasmine.createSpy('send'),
        sendOnExit: jasmine.createSpy('sendOnExit')
      },
      createEncoder(),
      false,
      {
        pendingRawBytesLimit: 1000,
        onReplayResetNeeded
      }
    )

    expect(
      segmentCollection.addRecord({
        type: RecordType.FullSnapshot,
        timestamp: 10
      })
    ).toBeTrue()
    expect(
      segmentCollection.addRecord({
        type: SESSION_REPLAY_TIME_ANCHOR_RECORD_TYPE,
        timestamp: 20,
        data: {
          tag: SESSION_REPLAY_TIME_ANCHOR_TAG,
          payload: {},
          padding: 'x'.repeat(5000)
        }
      })
    ).toBeFalse()
    jasmine.clock().tick(0)

    expect(onReplayResetNeeded).toHaveBeenCalledOnceWith('record_too_large')
    expect(
      segmentCollection.addRecord({
        type: RecordType.IncrementalSnapshot,
        timestamp: 30
      })
    ).toBeFalse()
  })

  it('should stringify the same backpressured record only once across retries', () => {
    const lifeCycle = new LifeCycle()
    const encoder = createEncoder()
    let pendingRawBytesCount = 0
    encoder.getPendingRawBytesCount = () => pendingRawBytesCount
    const segmentCollection = doStartSegmentCollection(
      lifeCycle,
      () => ({
        session: { id: 'session-1' },
        view: { id: 'view-1' }
      }),
      {
        send: jasmine.createSpy('send'),
        sendOnExit: jasmine.createSpy('sendOnExit')
      },
      encoder,
      false,
      { pendingRawBytesLimit: 1000 }
    )

    expect(
      segmentCollection.addRecord({
        type: RecordType.FullSnapshot,
        timestamp: 10
      })
    ).toBeTrue()
    const record = {
      type: RecordType.IncrementalSnapshot,
      timestamp: 20,
      data: { source: IncrementalSource.Scroll, id: 1, x: 2, y: 3 }
    }
    const stringify = spyOn(JSON, 'stringify').and.callThrough()
    pendingRawBytesCount = 950

    expect(segmentCollection.addRecord(record)).toBeFalse()
    expect(segmentCollection.addRecord(record)).toBeFalse()
    pendingRawBytesCount = 0
    expect(segmentCollection.addRecord(record)).toBeTrue()

    expect(
      stringify.calls.allArgs().filter((args) => args[0] === record).length
    ).toBe(1)
  })

  it('should hold dependent segments until their full snapshot is finalized', () => {
    const lifeCycle = new LifeCycle()
    const send = jasmine.createSpy('send')
    const onSegmentFlushed = jasmine.createSpy('onSegmentFlushed')
    const encoder = createDeferredEncoder()
    const segmentCollection = doStartSegmentCollection(
      lifeCycle,
      () => ({
        session: { id: 'session-1' },
        view: { id: 'view-1' }
      }),
      { send, sendOnExit: jasmine.createSpy('sendOnExit') },
      encoder,
      false,
      { onSegmentFlushed }
    )

    segmentCollection.addRecord({
      type: RecordType.FullSnapshot,
      timestamp: 10
    })
    lifeCycle.notify(LifeCycleEventType.VIEW_CREATED)
    segmentCollection.addRecord({
      type: RecordType.IncrementalSnapshot,
      timestamp: 20
    })
    lifeCycle.notify(LifeCycleEventType.VIEW_CREATED)
    segmentCollection.addRecord({
      type: RecordType.IncrementalSnapshot,
      timestamp: 30
    })
    lifeCycle.notify(LifeCycleEventType.VIEW_CREATED)

    encoder.resolve(2)
    encoder.resolve(1)
    expect(send).not.toHaveBeenCalled()

    encoder.resolve(0)
    expect(send).toHaveBeenCalledTimes(3)
    expect(
      onSegmentFlushed.calls.allArgs().map((args) => args[0].start)
    ).toEqual([10, 20, 30])
  })

  ;[PageExitReason.FROZEN, PageExitReason.PAGEHIDE].forEach(
    (pageExitReason) => {
      it(
        'should upgrade a completed pending dependent segment on ' +
          pageExitReason,
        () => {
          const lifeCycle = new LifeCycle()
          const send = jasmine.createSpy('send')
          const sendOnExit = jasmine.createSpy('sendOnExit')
          const encoder = createDeferredEncoder()
          const segmentCollection = doStartSegmentCollection(
            lifeCycle,
            () => ({
              session: { id: 'session-1' },
              view: { id: 'view-1' }
            }),
            { send, sendOnExit },
            encoder,
            false
          )

          segmentCollection.addRecord({
            type: RecordType.FullSnapshot,
            timestamp: 10
          })
          lifeCycle.notify(LifeCycleEventType.VIEW_CREATED)
          segmentCollection.addRecord({
            type: RecordType.IncrementalSnapshot,
            timestamp: 20
          })
          lifeCycle.notify(LifeCycleEventType.VIEW_CREATED)

          // Complete the dependent first so it leaves the encoder in-flight set
          // and waits for its baseline generation.
          encoder.resolve(1)
          expect(send).not.toHaveBeenCalled()
          expect(sendOnExit).not.toHaveBeenCalled()

          lifeCycle.notify(LifeCycleEventType.PAGE_EXITED, {
            reason: pageExitReason
          })
          encoder.resolve(0)

          expect(send).not.toHaveBeenCalled()
          expect(sendOnExit).toHaveBeenCalledTimes(2)
        }
      )
    }
  )

  it('should upgrade completed pending dependents to keepalive fetches while hidden', () => {
    const lifeCycle = new LifeCycle()
    const send = jasmine.createSpy('send')
    const sendOnExit = jasmine.createSpy('sendOnExit')
    const encoder = createDeferredEncoder()
    const segmentCollection = doStartSegmentCollection(
      lifeCycle,
      () => ({
        session: { id: 'session-1' },
        view: { id: 'view-1' }
      }),
      { send, sendOnExit },
      encoder,
      false
    )

    segmentCollection.addRecord({
      type: RecordType.FullSnapshot,
      timestamp: 10
    })
    lifeCycle.notify(LifeCycleEventType.VIEW_CREATED)
    segmentCollection.addRecord({
      type: RecordType.IncrementalSnapshot,
      timestamp: 20
    })
    lifeCycle.notify(LifeCycleEventType.VIEW_CREATED)

    encoder.resolve(1)
    lifeCycle.notify(LifeCycleEventType.PAGE_EXITED, {
      reason: PageExitReason.HIDDEN
    })
    encoder.resolve(0)

    expect(send).toHaveBeenCalledTimes(2)
    expect(
      send.calls.allArgs().every((args) => args[0].$rKeepalive)
    ).toBeTrue()
    expect(sendOnExit).not.toHaveBeenCalled()
  })

  it('should send a completed dependent segment through the exit transport after unload', () => {
    const lifeCycle = new LifeCycle()
    const send = jasmine.createSpy('send')
    const sendOnExit = jasmine.createSpy('sendOnExit')
    const encoder = createDeferredEncoder()
    const segmentCollection = doStartSegmentCollection(
      lifeCycle,
      () => ({
        session: { id: 'session-1' },
        view: { id: 'view-1' }
      }),
      { send, sendOnExit },
      encoder,
      false
    )

    segmentCollection.addRecord({
      type: RecordType.FullSnapshot,
      timestamp: 10
    })
    lifeCycle.notify(LifeCycleEventType.VIEW_CREATED)
    segmentCollection.addRecord({
      type: RecordType.IncrementalSnapshot,
      timestamp: 20
    })
    lifeCycle.notify(LifeCycleEventType.VIEW_CREATED)

    encoder.resolve(1)
    expect(send).not.toHaveBeenCalled()
    expect(sendOnExit).not.toHaveBeenCalled()

    lifeCycle.notify(LifeCycleEventType.PAGE_EXITED, {
      reason: PageExitReason.UNLOADING
    })
    encoder.resolve(0)

    expect(send).not.toHaveBeenCalled()
    expect(sendOnExit).toHaveBeenCalledTimes(2)
  })

  it('should retain the ordered suffix when only the prefix fits the unload budget', () => {
    const lifeCycle = new LifeCycle()
    const send = jasmine.createSpy('send')
    const sendOnExit = jasmine.createSpy('sendOnExit').and.callFake((payload, budget) => {
      const accepted = payload.$rExitBytesCount <= budget
      return { $rBytesCount: accepted ? payload.$rExitBytesCount : 0,
        $rCurrentPayloadSent: accepted, $rPending: !accepted }
    })
    const onSegmentFlushed = jasmine.createSpy('onSegmentFlushed')
    const encoder = createDeferredEncoder()
    const segmentCollection = doStartSegmentCollection(
      lifeCycle,
      () => ({
        session: { id: 'session-1' },
        view: { id: 'view-1' }
      }),
      { send, sendOnExit },
      encoder,
      false,
      { onSegmentFlushed }
    )

    segmentCollection.addRecord({
      type: RecordType.FullSnapshot,
      timestamp: 10
    })
    lifeCycle.notify(LifeCycleEventType.VIEW_CREATED)
    segmentCollection.addRecord({
      type: RecordType.IncrementalSnapshot,
      timestamp: 20
    })
    lifeCycle.notify(LifeCycleEventType.VIEW_CREATED)
    segmentCollection.addRecord({
      type: RecordType.IncrementalSnapshot,
      timestamp: 30
    })
    lifeCycle.notify(LifeCycleEventType.VIEW_CREATED)

    const makeEncoderResult = (bytesCount) => ({
      rawBytesCount: bytesCount,
      output: new Uint8Array(bytesCount),
      outputBytesCount: bytesCount
    })
    encoder.resolve(2, makeEncoderResult(20000))
    encoder.resolve(1, makeEncoderResult(40000))
    lifeCycle.notify(LifeCycleEventType.PAGE_EXITED, {
      reason: PageExitReason.UNLOADING
    })
    encoder.resolve(0, makeEncoderResult(30000))

    expect(send).not.toHaveBeenCalled()
    expect(sendOnExit).toHaveBeenCalledTimes(3)
    expect(
      sendOnExit.calls.allArgs().map((args) => args[0].bytesCount)
    ).toEqual([30000, 40000, 20000])
    expect(
      onSegmentFlushed.calls.allArgs().map((args) => args[0].start)
    ).toEqual([10, 20, 30])
    expect(
      segmentCollection.getBaselineGenerationStateCountForDebug()
    ).toBe(1)
  })

  it('should include promoted transport bytes and report a dropped current unload segment', () => {
    const telemetryEvents = startFakeTelemetry()
    try {
      const lifeCycle = new LifeCycle()
      const send = jasmine.createSpy('send')
      const sendOnExit = jasmine
        .createSpy('sendOnExit')
        .and.returnValue({
          $rBytesCount: 55000,
          $rCurrentPayloadSent: false
        })
      const encoder = createDeferredEncoder()
      const segmentCollection = doStartSegmentCollection(
        lifeCycle,
        () => ({
          session: { id: 'session-1' },
          view: { id: 'view-1' }
        }),
        { send, sendOnExit },
        encoder,
        false
      )

      segmentCollection.addRecord({
        type: RecordType.FullSnapshot,
        timestamp: 10
      })
      lifeCycle.notify(LifeCycleEventType.PAGE_EXITED, {
        reason: PageExitReason.UNLOADING
      })
      encoder.resolve(0, {
        rawBytesCount: 10000,
        output: new Uint8Array(10000),
        outputBytesCount: 10000
      })

      expect(send).not.toHaveBeenCalled()
      expect(sendOnExit).toHaveBeenCalledTimes(1)
      expect(sendOnExit.calls.argsFor(0)[1]).toBe(SEGMENT_BYTES_LIMIT)
      expect(telemetryEvents).toContain(
        jasmine.objectContaining({
          message: 'Session Replay record discarded.',
          reason: 'page_exit_delivery_budget',
          estimated_bytes_count: sendOnExit.calls.first().args[0].$rExitBytesCount
        })
      )
    } finally {
      resetTelemetry()
    }
  })

  it('should reserve multipart envelope bytes for every unload segment', () => {
    const lifeCycle = new LifeCycle()
    const send = jasmine.createSpy('send')
    const sendOnExit = jasmine.createSpy('sendOnExit').and.callFake((payload, budget) => {
      const accepted = payload.$rExitBytesCount <= budget
      return { $rBytesCount: accepted ? payload.$rExitBytesCount : 0,
        $rCurrentPayloadSent: accepted, $rPending: !accepted }
    })
    const encoder = createDeferredEncoder()
    const segmentCollection = doStartSegmentCollection(
      lifeCycle,
      () => ({
        session: { id: 'session-1' },
        view: { id: 'view-1' }
      }),
      { send, sendOnExit },
      encoder,
      false
    )

    for (let index = 0; index < 8; index += 1) {
      segmentCollection.addRecord({
        type:
          index === 0
            ? RecordType.FullSnapshot
            : RecordType.IncrementalSnapshot,
        timestamp: (index + 1) * 10
      })
      lifeCycle.notify(LifeCycleEventType.VIEW_CREATED)
    }

    lifeCycle.notify(LifeCycleEventType.PAGE_EXITED, {
      reason: PageExitReason.UNLOADING
    })
    const encoderResult = {
      rawBytesCount: 7000,
      output: new Uint8Array(7000),
      outputBytesCount: 7000
    }
    for (let index = 1; index < 8; index += 1) {
      encoder.resolve(index, encoderResult)
    }
    encoder.resolve(0, encoderResult)

    expect(send).not.toHaveBeenCalled()
    expect(sendOnExit).toHaveBeenCalledTimes(8)
    expect(
      sendOnExit.calls.allArgs().map((args) => args[0].bytesCount)
    ).toEqual([7000, 7000, 7000, 7000, 7000, 7000, 7000, 7000])
    const calls = sendOnExit.calls.allArgs()
    for (let i = 0; i < 6; i++) {
      const [payload, remaining] = calls[i]
      expect(payload.$rExitBytesCount).toBeGreaterThan(7000)
      expect(calls[i + 1][1]).toBe(remaining - payload.$rExitBytesCount)
    }
    expect(calls[6][0].$rExitBytesCount).toBeGreaterThan(calls[6][1])
    expect(calls[7][1]).toBe(calls[6][1])
  })

  it('should discard in-flight dependents when their full snapshot fails', () => {
    const lifeCycle = new LifeCycle()
    const send = jasmine.createSpy('send')
    const onReplayResetNeeded = jasmine.createSpy('onReplayResetNeeded')
    const encoder = createDeferredEncoder()
    const segmentCollection = doStartSegmentCollection(
      lifeCycle,
      () => ({
        session: { id: 'session-1' },
        view: { id: 'view-1' }
      }),
      { send, sendOnExit: jasmine.createSpy('sendOnExit') },
      encoder,
      false,
      { onReplayResetNeeded }
    )

    segmentCollection.addRecord({
      type: RecordType.FullSnapshot,
      timestamp: 10
    })
    lifeCycle.notify(LifeCycleEventType.VIEW_CREATED)
    segmentCollection.addRecord({
      type: RecordType.IncrementalSnapshot,
      timestamp: 20
    })
    lifeCycle.notify(LifeCycleEventType.VIEW_CREATED)

    encoder.resolve(1)
    encoder.resolve(0, {
      rawBytesCount: 100,
      output: new Uint8Array(),
      outputBytesCount: 0,
      error: new Error('failed')
    })
    jasmine.clock().tick(0)

    expect(send).not.toHaveBeenCalled()
    expect(onReplayResetNeeded).toHaveBeenCalledOnceWith('encoder_error')
  })

  it('should stop collecting after three consecutive full snapshot failures', () => {
    const lifeCycle = new LifeCycle()
    const encoder = createEncoder()
    encoder.finish.and.callFake((callback) => {
      callback({
        rawBytesCount: 0,
        output: new Uint8Array(),
        outputBytesCount: 0,
        error: new Error('failed')
      })
    })
    const onReplayResetNeeded = jasmine.createSpy('onReplayResetNeeded')
    const onReplayResetExhausted = jasmine.createSpy(
      'onReplayResetExhausted'
    )
    const segmentCollection = doStartSegmentCollection(
      lifeCycle,
      () => ({
        session: { id: 'session-1' },
        view: { id: 'view-1' }
      }),
      {
        send: jasmine.createSpy('send'),
        sendOnExit: jasmine.createSpy('sendOnExit')
      },
      encoder,
      false,
      {
        onReplayResetNeeded,
        onReplayResetExhausted
      }
    )
    const fullSnapshot = {
      type: RecordType.FullSnapshot,
      timestamp: 10
    }

    segmentCollection.addRecord(fullSnapshot)
    lifeCycle.notify(LifeCycleEventType.VIEW_CREATED)
    jasmine.clock().tick(0)
    segmentCollection.addRecord({ ...fullSnapshot, timestamp: 20 })
    lifeCycle.notify(LifeCycleEventType.VIEW_CREATED)
    jasmine.clock().tick(0)
    segmentCollection.addRecord({ ...fullSnapshot, timestamp: 30 })
    lifeCycle.notify(LifeCycleEventType.VIEW_CREATED)
    const writesAfterFailureLimit = encoder.write.calls.count()
    segmentCollection.addRecord({
      type: RecordType.FullSnapshot,
      timestamp: 40
    })

    expect(onReplayResetNeeded).toHaveBeenCalledTimes(2)
    expect(onReplayResetExhausted).toHaveBeenCalledOnceWith(
      'encoder_error'
    )
    expect(encoder.write.calls.count()).toBe(writesAfterFailureLimit)
  })

  it('should discard an active dependent segment when asynchronous recovery is exhausted', () => {
    const lifeCycle = new LifeCycle()
    const encoder = createDeferredEncoder()
    const onReplayResetExhausted = jasmine.createSpy(
      'onReplayResetExhausted'
    )
    const segmentCollection = doStartSegmentCollection(
      lifeCycle,
      () => ({
        session: { id: 'session-1' },
        view: { id: 'view-1' }
      }),
      {
        send: jasmine.createSpy('send'),
        sendOnExit: jasmine.createSpy('sendOnExit')
      },
      encoder,
      false,
      {
        onReplayResetNeeded: jasmine.createSpy('onReplayResetNeeded'),
        onReplayResetExhausted
      }
    )

    for (let attempt = 0; attempt < 3; attempt += 1) {
      segmentCollection.addRecord({
        type: RecordType.FullSnapshot,
        timestamp: attempt * 10 + 10
      })
      lifeCycle.notify(LifeCycleEventType.VIEW_CREATED)
      if (attempt === 2) {
        segmentCollection.addRecord({
          type: RecordType.IncrementalSnapshot,
          timestamp: 35
        })
      }
      encoder.resolve(attempt, {
        rawBytesCount: 100,
        output: new Uint8Array(),
        outputBytesCount: 0,
        error: new Error('failed')
      })
      jasmine.clock().tick(0)
    }

    // Three failed baseline finishes plus the discard boundary for the
    // dependent segment that was active when the last callback arrived.
    expect(encoder.finish).toHaveBeenCalledTimes(4)
    expect(onReplayResetExhausted).toHaveBeenCalledOnceWith(
      'encoder_error'
    )
    expect(
      segmentCollection.addRecord({
        type: RecordType.FullSnapshot,
        timestamp: 40
      })
    ).toBeFalse()
    encoder.resolve(3)
  })

  it('should release completed baseline generation state across many view snapshots', () => {
    const lifeCycle = new LifeCycle()
    const segmentCollection = doStartSegmentCollection(
      lifeCycle,
      () => ({
        session: { id: 'session-1' },
        view: { id: 'view-1' }
      }),
      {
        send: jasmine.createSpy('send'),
        sendOnExit: jasmine.createSpy('sendOnExit')
      },
      createEncoder(),
      false
    )

    for (let generation = 1; generation <= 100; generation += 1) {
      segmentCollection.addRecord({
        type: RecordType.FullSnapshot,
        timestamp: generation
      })
      lifeCycle.notify(LifeCycleEventType.VIEW_CREATED)
      expect(
        segmentCollection.getBaselineGenerationStateCountForDebug()
      ).toBe(1)
    }
  })

  it('should retain an old baseline generation until its asynchronous segment finishes', () => {
    const lifeCycle = new LifeCycle()
    const encoder = createDeferredEncoder()
    const send = jasmine.createSpy('send')
    const segmentCollection = doStartSegmentCollection(
      lifeCycle,
      () => ({
        session: { id: 'session-1' },
        view: { id: 'view-1' }
      }),
      { send, sendOnExit: jasmine.createSpy('sendOnExit') },
      encoder,
      false
    )

    segmentCollection.addRecord({
      type: RecordType.FullSnapshot,
      timestamp: 10
    })
    lifeCycle.notify(LifeCycleEventType.VIEW_CREATED)
    segmentCollection.addRecord({
      type: RecordType.FullSnapshot,
      timestamp: 20
    })
    lifeCycle.notify(LifeCycleEventType.VIEW_CREATED)

    expect(
      segmentCollection.getBaselineGenerationStateCountForDebug()
    ).toBe(2)

    encoder.resolve(1)
    expect(
      segmentCollection.getBaselineGenerationStateCountForDebug()
    ).toBe(2)

    encoder.resolve(0, {
      rawBytesCount: 100,
      output: new Uint8Array(),
      outputBytesCount: 0,
      error: new Error('stale baseline failed')
    })

    expect(
      segmentCollection.getBaselineGenerationStateCountForDebug()
    ).toBe(1)
    expect(send).toHaveBeenCalledTimes(1)
  })
})
