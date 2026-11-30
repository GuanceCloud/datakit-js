import {
  createIdentityEncoder,
  LifeCycle,
  LifeCycleEventType,
  Observable,
  PageExitReason
} from '@cloudcare/browser-core'
import { createDeflateEncoder } from '../domain/deflate/deflateEncoder'
import { EncoderStreamId } from '../domain/encoderStreamId'
import { startRumBatch } from './startRumBatch'

describe('urgent RUM preparation', () => {
  let batch
  let encoder
  let originalFetch

  beforeEach(() => {
    jasmine.clock().install()
    originalFetch = window.fetch
    window.fetch = jasmine.createSpy('fetch').and.returnValue(Promise.resolve({ status: 200, type: 'basic' }))
    spyOn(navigator, 'sendBeacon').and.returnValue(true)
  })

  afterEach(() => {
    if (batch) batch.stop()
    if (encoder && encoder.stop) encoder.stop()
    window.fetch = originalFetch
    jasmine.clock().uninstall()
    batch = encoder = undefined
  })

  ;[false, true].forEach(json => {
    ;[false, true].forEach(compressed => {
      ;['messages', 'bytes'].forEach(limit => {
        ;[PageExitReason.UNLOADING, PageExitReason.HIDDEN, PageExitReason.FROZEN, PageExitReason.PAGE_TERMINATED].forEach(reason => {
          it(`should send prepared data only on exit (${json ? 'JSON' : 'line'}, compressed=${compressed}, ${limit}, ${reason})`, async () => {
            const lifeCycle = new LifeCycle()
            const pageExitObservable = new Observable()
            const worker = {
              postMessage: jasmine.createSpy('postMessage'),
              addEventListener: jasmine.createSpy('addEventListener'),
              removeEventListener: jasmine.createSpy('removeEventListener')
            }
            encoder = compressed
              ? createDeflateEncoder(worker, EncoderStreamId.RUM)
              : createIdentityEncoder()
            // Model incompressible input so the byte boundary is deterministic.
            if (compressed) spyOn(encoder, 'estimateEncodedBytesCount').and.callFake(data => data.length)
            batch = startRumBatch({
              rumEndpoint: 'https://example.com/v1/write/rum',
              batchBytesLimit: limit === 'bytes' ? 1400 : 16384,
              batchMessagesLimit: limit === 'messages' ? 2 : 50,
              flushTimeout: 30000,
              messageBytesLimit: 262144,
              sendContentTypeByJson: json
            }, lifeCycle, new Observable(), () => {}, pageExitObservable,
            new Observable(), () => encoder)
            const flushes = []
            const subscription = batch.flushObservable.subscribe(event => flushes.push(event))
            const context = { padding: 'x'.repeat(800) }
            const view = version => ({
              type: 'view', date: 123, context,
              _gc: { document_version: version, view_update_time: version },
              view: { id: 'exit-view', name: 'version-' + version, time_spent: version }
            })
            const event = { reason, $rOnCancel: jasmine.createSpy('onCancel') }
            const prepare = jasmine.createSpy('prepare').and.callFake(received => {
              expect(received).toBe(event)
              lifeCycle.notify(LifeCycleEventType.RUM_EVENT_COLLECTED, view(2))
              lifeCycle.notify(LifeCycleEventType.RUM_EVENT_COLLECTED, {
                type: 'error', date: 124, context,
                error: { message: 'prepared-error' }
              })
              // A worker write is still pending; a subsequent View upsert must
              // also honor the message limit before the worker acknowledges it.
              if (compressed && limit === 'messages') {
                lifeCycle.notify(LifeCycleEventType.RUM_EVENT_COLLECTED, view(2))
              }
            })
            lifeCycle.subscribe(LifeCycleEventType.PAGE_EXITED, prepare)
            lifeCycle.notify(LifeCycleEventType.RUM_EVENT_COLLECTED, view(1))
            pageExitObservable.notify(event)

            expect(prepare).toHaveBeenCalledTimes(1)
            expect(navigator.sendBeacon).not.toHaveBeenCalled()
            expect(window.fetch.calls.allArgs().every(([, options]) => options.keepalive)).toBeTrue()
            expect(flushes.length).toBe(2)
            expect(flushes.every(flush => flush.reason === reason)).toBeTrue()
            const bodies = await Promise.all(window.fetch.calls.allArgs().map(async ([, options]) =>
              options.body instanceof Blob ? options.body.text() : options.body))
            const text = bodies.join('\n')
            expect(text).toContain('version-2')
            expect(text).not.toContain('version-1')
            expect(text.split('prepared-error').length - 1).toBe(1)
            if (json) {
              const rows = bodies.flatMap(body => JSON.parse(body))
              expect(rows.length).toBe(2)
              expect(rows.find(row => row.measurement === 'view').fields.view_update_time).toBe(2)
            }

            subscription.unsubscribe()
            batch.stop()
            pageExitObservable.notify(event)
            expect(prepare).toHaveBeenCalledTimes(1)
          })
        })
      })
    })
  })
})
