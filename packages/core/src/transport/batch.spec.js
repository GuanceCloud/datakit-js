import { Observable } from '../helper/observable'
import { display } from '../helper/display'
import { createIdentityEncoder } from '../helper/encoder'
import { computeBytesCount } from '../helper/byteUtils'
import { jsonStringify } from '../helper/serialisation/jsonStringify'
import { createBatch, processedMessageByDataMap } from './batch'
import { createFlushController } from './flushController'

describe('batch', () => {
  it('preserves the wire representation of escaped tags, Unicode, zero and false', () => {
    const mapped = processedMessageByDataMap({
      type: 'view', date: 123, service: 'a, b=c', view: { time_spent: 0 },
      context: { service: 'blocked', off: false, missing: null, caption: '茶🙂 "x"' }
    })
    expect(mapped.rowData).toEqual({
      tags: { service: 'a, b=c' },
      fields: { time_spent: 0, off: false, caption: '茶🙂 "x"', custom_keys: '["off","caption"]' },
      measurement: 'view', time: 123
    })
    expect(mapped.rowStr).toBe(
      'view,service=a\\,\\ b\\=c time_spent=0,off=false,caption="茶🙂 \\"x\\"",custom_keys="[\\"off\\",\\"caption\\"]" 123'
    )
  })

  ;[true, false].forEach(sendContentTypeByJson => {
    it('preserves null-prototype and non-extensible fields for every measurement, JSON=' + sendContentTypeByJson, () => {
      const flushRequestObservable = new Observable()
      const send = jasmine.createSpy('send')
      const batch = createBatch({
        encoder: createIdentityEncoder(),
        request: { send },
        bytesLimit: 100000,
        messageBytesLimit: 100000,
        sendContentTypeByJson,
        flushController: createFlushController({
          messagesLimit: 50, bytesLimit: 100000, durationLimit: 30000,
          pageExitObservable: new Observable(), sessionExpireObservable: new Observable(),
          flushRequestObservable
        })
      })
      const types = ['view', 'action', 'resource', 'error', 'long_task', 'logger', 'telemetry']
      const plain = { text: '"quoted"' }
      function makeEvent(type, nested) {
        const fields = { nested, zero: 0, off: false, missing: null }
        // Logs assembly flattens user fields onto the event. RUM keeps them in context.
        return {
          type, date: 123, service: 'a, b=c', message: '中文🙂',
          view: { time_spent: 0 }, resource: { duration: 0 }, telemetry: { status: 'debug' },
          ...(type === 'logger' ? fields : { context: { ...fields, service: 'shadowed' } })
        }
      }
      const dict = Object.assign(Object.create(null), plain)
      const fixed = { ...plain }
      Object.defineProperty(fixed, 'toJSON', {
        configurable: true,
        enumerable: true,
        get() { throw new Error('unexpected toJSON') }
      })
      Object.preventExtensions(fixed)
      const original = Object.getOwnPropertyDescriptor(fixed, 'toJSON')
      const mapped = types.map(type => processedMessageByDataMap(makeEvent(type, plain)))
      const expected = sendContentTypeByJson
        ? JSON.stringify(mapped.map(item => item.rowData))
        : mapped.map(item => item.rowStr).join('\n')
      try {
        for (const nested of [dict, fixed]) {
          types.forEach(type => batch.add(makeEvent(type, nested)))
          flushRequestObservable.notify('duration_limit')
          expect(send).toHaveBeenCalledTimes(1)
          expect(send.calls.first().args[0].data).toBe(expected)
          send.calls.reset()
        }
        expect(Object.getOwnPropertyDescriptor(fixed, 'toJSON')).toEqual(original)
      } finally {
        batch.stop()
      }
    })
  })

  ;['view', 'action', 'resource', 'error', 'long_task'].forEach(type => {
    it('should serialize synthetics IDs in JSON and line protocol for ' + type, () => {
      const processed = processedMessageByDataMap({
        type,
        date: 123,
        synthetics: { test_id: 'task-1', result_id: 'run-2' },
        session: { type: 'synthetics' },
        context: { synthetics_test_id: 'customer-override', probe: true }
      })
      expect(processed.rowData.tags.synthetics_test_id).toBe('task-1')
      expect(processed.rowData.tags.synthetics_result_id).toBe('run-2')
      expect(processed.rowData.tags.session_type).toBe('synthetics')
      expect(processed.rowData.fields.synthetics_test_id).toBeUndefined()
      expect(processed.rowStr).toContain('synthetics_test_id=task-1')
      expect(processed.rowStr).toContain('synthetics_result_id=run-2')
      expect(processed.rowStr).not.toContain('customer-override')
    })
  })

  it('should not serialize absent synthetics IDs on ordinary RUM events', () => {
    const processed = processedMessageByDataMap({
      type: 'view', date: 123, session: { type: 'user' }, view: { time_spent: 1 }
    })
    expect(processed.rowData.tags.synthetics_test_id).toBeUndefined()
    expect(processed.rowData.tags.synthetics_result_id).toBeUndefined()
    expect(processed.rowStr).not.toContain('synthetics_')
  })

  it('should flush a repeatedly updated View at the original duration deadline', () => {
    jasmine.clock().install()
    try {
      const pageExitObservable = new Observable()
      const sessionExpireObservable = new Observable()
      const send = jasmine.createSpy('send')
      const batch = createBatch({
        encoder: createIdentityEncoder(),
        request: {
          send,
          sendOnExit: jasmine.createSpy('sendOnExit')
        },
        bytesLimit: 10000,
        messageBytesLimit: 10000,
        sendContentTypeByJson: false,
        flushController: createFlushController({
          messagesLimit: 50,
          bytesLimit: 10000,
          durationLimit: 100,
          pageExitObservable,
          sessionExpireObservable
        })
      })

      batch.upsert(
        {
          type: 'view',
          date: 1,
          view: { id: 'view-1', name: 'initial-view', time_spent: 1 }
        },
        'view-1'
      )
      jasmine.clock().tick(60)
      batch.upsert(
        {
          type: 'view',
          date: 2,
          view: { id: 'view-1', name: 'updated-view', time_spent: 2 }
        },
        'view-1'
      )
      jasmine.clock().tick(40)

      expect(send).toHaveBeenCalledTimes(1)
      expect(send.calls.mostRecent().args[0].data).toContain('updated-view')
      expect(send.calls.mostRecent().args[0].data).not.toContain('initial-view')
    } finally {
      jasmine.clock().uninstall()
    }
  })

  it('should map telemetry messages into row data', () => {
    const processed = processedMessageByDataMap({
      type: 'telemetry',
      date: 123,
      service: 'browser-rum-sdk',
      telemetry: {
        status: 'debug',
        message: 'test message',
        runtime_env: {
          is_worker: false
        }
      }
    })

    expect(processed.rowData).toEqual(
      jasmine.objectContaining({
        measurement: 'telemetry',
        time: 123,
        fields: jasmine.objectContaining({
          status: 'debug',
          message: 'test message',
          runtime_env: '{"is_worker":false}'
        })
      })
    )
    expect(processed.rowStr).toContain('telemetry')
  })

  it('should include custom context fields and custom_keys in mapped row data', () => {
    const processed = processedMessageByDataMap({
      type: 'telemetry',
      date: 123,
      telemetry: {
        status: 'debug'
      },
      context: {
        customField: 'value'
      }
    })

    expect(processed.rowData.fields.customField).toBe('value')
    expect(processed.rowData.fields.custom_keys).toBe('["customField"]')
  })

  it('should serialize WebSocket resource metrics into transport fields', () => {
    const processed = processedMessageByDataMap({
      type: 'resource',
      date: 123,
      resource: {
        id: 'resource-1',
        type: 'websocket',
        url: 'wss://example.com/socket',
        duration: 10000000,
        websocket: {
          connection_id: 'connection-1',
          handshake_succeeded: true,
          end_view_path: '/end',
          tracking_end_reason: 'close_event',
          messages_in: { count: 2, size: 16 },
          messages_out: { count: 1, size: 4 },
          setup_duration: 3000000
        }
      }
    })

    expect(processed.rowData.fields).toEqual(
      jasmine.objectContaining({
        resource_type: 'websocket',
        resource_websocket_connection_id: 'connection-1',
        resource_websocket_handshake_succeeded: true,
        resource_websocket_end_view_path: '/end',
        resource_websocket_tracking_end_reason: 'close_event',
        resource_websocket_messages_in_count: 2,
        resource_websocket_messages_in_size: 16,
        resource_websocket_messages_out_count: 1,
        resource_websocket_messages_out_size: 4,
        resource_websocket_setup_duration: 3000000
      })
    )
    expect(processed.rowStr).toContain(
      'resource_websocket_connection_id="connection-1"'
    )
    expect(processed.rowStr).toContain(
      'resource_websocket_end_view_path="/end"'
    )
  })

  it('should discard messages bigger than the allowed size', () => {
    const flushObservable = new Observable()
    const flushController = {
      flushObservable,
      notifyBeforeAddMessage: jasmine.createSpy('notifyBeforeAddMessage'),
      notifyAfterAddMessage: jasmine.createSpy('notifyAfterAddMessage'),
      notifyAfterRemoveMessage: jasmine.createSpy('notifyAfterRemoveMessage')
    }
    const encoder = {
      isAsync: false,
      isEmpty: () => true,
      estimateEncodedBytesCount: () => 100,
      write: jasmine.createSpy('write'),
      finish: jasmine.createSpy('finish')
    }

    spyOn(display, 'warn')

    const batch = createBatch({
      encoder,
      request: {
        send: jasmine.createSpy('send'),
        sendOnExit: jasmine.createSpy('sendOnExit')
      },
      messageBytesLimit: 10,
      sendContentTypeByJson: false,
      flushController
    })

    batch.add({ type: 'telemetry', date: 1, telemetry: { status: 'debug' } })

    expect(display.warn).toHaveBeenCalled()
    expect(encoder.write).not.toHaveBeenCalled()
    expect(flushController.notifyBeforeAddMessage).not.toHaveBeenCalled()
  })

  it('should flush encoded data through the regular request path', () => {
    const flushObservable = new Observable()
    const flushController = {
      flushObservable,
      notifyBeforeAddMessage: jasmine.createSpy('notifyBeforeAddMessage'),
      notifyAfterAddMessage: jasmine.createSpy('notifyAfterAddMessage'),
      notifyAfterRemoveMessage: jasmine.createSpy('notifyAfterRemoveMessage')
    }
    const send = jasmine.createSpy('send')
    const encoder = {
      isAsync: false,
      empty: true,
      isEmpty() {
        return this.empty
      },
      estimateEncodedBytesCount: (message) => message.length,
      write: jasmine.createSpy('write').and.callFake((text, callback) => {
        encoder.empty = false
        if (callback) {
          callback(text.length)
        }
      }),
      finish: jasmine.createSpy('finish').and.callFake((callback) => {
        callback({
          output: 'encoded-payload',
          outputBytesCount: 14
        })
      })
    }

    createBatch({
      encoder,
      request: {
        send,
        sendOnExit: jasmine.createSpy('sendOnExit')
      },
      messageBytesLimit: 1000,
      sendContentTypeByJson: false,
      flushController
    }).add({ type: 'telemetry', date: 1, telemetry: { status: 'debug' } })

    flushObservable.notify({ reason: 'duration_limit' })

    expect(send).toHaveBeenCalledWith(
      jasmine.objectContaining({
        data: 'encoded-payload',
        bytesCount: 14
      })
    )
  })

  it('should send the failed batch without compression and use the fallback encoder for the next batch', () => {
    const flushObservable = new Observable()
    const flushController = {
      flushObservable,
      notifyBeforeAddMessage: jasmine.createSpy('notifyBeforeAddMessage'),
      notifyAfterAddMessage: jasmine.createSpy('notifyAfterAddMessage'),
      notifyAfterRemoveMessage: jasmine.createSpy('notifyAfterRemoveMessage')
    }
    const send = jasmine.createSpy('send')
    const encoderError = new Error('compression worker failed')
    const finishCallbacks = []
    const failedEncoder = {
      isAsync: true,
      empty: true,
      isEmpty() {
        return this.empty
      },
      estimateEncodedBytesCount: (message) => message.length / 8,
      write: jasmine.createSpy('write').and.callFake(function (
        text,
        callback
      ) {
        failedEncoder.empty = false
        if (callback) {
          callback(text.length)
        }
      }),
      finish: jasmine.createSpy('finish').and.callFake((callback) => {
        failedEncoder.empty = true
        finishCallbacks.push(callback)
      }),
      stop: jasmine.createSpy('stop')
    }
    const encoderFallback = jasmine
      .createSpy('encoderFallback')
      .and.callFake(createIdentityEncoder)
    const batch = createBatch({
      encoder: failedEncoder,
      encoderFallback,
      request: {
        send,
        sendOnExit: jasmine.createSpy('sendOnExit')
      },
      messageBytesLimit: 1000,
      sendContentTypeByJson: false,
      flushController
    })

    batch.add({
      type: 'telemetry',
      date: 1,
      telemetry: { status: 'debug', message: 'failed-batch' }
    })
    flushObservable.notify({ reason: 'duration_limit' })

    batch.add({
      type: 'telemetry',
      date: 2,
      telemetry: {
        status: 'debug',
        message: 'queued-before-fallback'
      }
    })
    finishCallbacks.shift()({
      output: new Uint8Array(0),
      outputBytesCount: 0,
      error: encoderError
    })

    expect(send).toHaveBeenCalledTimes(1)
    expect(send.calls.argsFor(0)[0]).toEqual(
      jasmine.objectContaining({
        data: jasmine.stringMatching(/failed-batch/),
        bytesCount: jasmine.any(Number)
      })
    )
    expect(send.calls.argsFor(0)[0].bytesCount).toBeGreaterThan(0)
    expect(send.calls.argsFor(0)[0].encoding).toBeUndefined()
    expect(encoderFallback).toHaveBeenCalledTimes(1)
    expect(failedEncoder.stop).toHaveBeenCalledTimes(1)

    batch.add({
      type: 'telemetry',
      date: 3,
      telemetry: { status: 'debug', message: 'fallback-batch' }
    })
    flushObservable.notify({ reason: 'duration_limit' })

    expect(send).toHaveBeenCalledTimes(2)
    expect(send.calls.argsFor(1)[0]).toEqual(
      jasmine.objectContaining({
        data: jasmine.stringMatching(/fallback-batch/),
        bytesCount: jasmine.any(Number)
      })
    )
    expect(send.calls.argsFor(1)[0].data).toContain(
      'queued-before-fallback'
    )
    expect(send.calls.argsFor(1)[0].bytesCount).toBeGreaterThan(0)
    expect(encoderFallback).toHaveBeenCalledTimes(1)
  })

  it('should preserve the original upsert estimate when the encoder changes', () => {
    const flushObservable = new Observable()
    const notifyAfterRemoveMessage = jasmine.createSpy(
      'notifyAfterRemoveMessage'
    )
    const writeCallbacks = []
    const failedEncoder = {
      isAsync: true,
      isEmpty: () => false,
      estimateEncodedBytesCount: (message) => message.length / 8,
      write: jasmine.createSpy('write').and.callFake((_text, callback) => {
        writeCallbacks.push(callback)
      }),
      finish: jasmine.createSpy('finish'),
      stop: jasmine.createSpy('stop')
    }
    const batch = createBatch({
      encoder: failedEncoder,
      encoderFallback: createIdentityEncoder,
      request: {
        send: jasmine.createSpy('send'),
        sendOnExit: jasmine.createSpy('sendOnExit')
      },
      messageBytesLimit: 1000,
      sendContentTypeByJson: false,
      flushController: {
        flushObservable,
        notifyBeforeAddMessage: jasmine.createSpy('notifyBeforeAddMessage'),
        notifyAfterAddMessage: jasmine.createSpy('notifyAfterAddMessage'),
        notifyAfterRemoveMessage
      }
    })
    const firstView = {
      type: 'telemetry',
      date: 1,
      telemetry: { status: 'debug', message: 'first view value' }
    }
    const firstSerializedMessage = processedMessageByDataMap(firstView).rowStr
    const firstEstimatedBytes =
      failedEncoder.estimateEncodedBytesCount(firstSerializedMessage)

    batch.upsert(firstView, 'view-1')
    batch.add({
      type: 'telemetry',
      date: 2,
      telemetry: { status: 'debug', message: 'trigger fallback' }
    })
    writeCallbacks.shift()(0, new Error('stream failed'))
    batch.upsert(
      {
        type: 'telemetry',
        date: 3,
        telemetry: { status: 'debug', message: 'updated view value' }
      },
      'view-1'
    )

    expect(notifyAfterRemoveMessage).toHaveBeenCalledOnceWith(
      firstEstimatedBytes,
      true
    )
  })

  it('should preserve the JSON content type on a regular encoded flush', () => {
    const flushObservable = new Observable()
    const send = jasmine.createSpy('send')
    const batch = createBatch({
      encoder: createIdentityEncoder(),
      request: {
        send,
        sendOnExit: jasmine.createSpy('sendOnExit')
      },
      messageBytesLimit: 1000,
      sendContentTypeByJson: true,
      flushController: {
        flushObservable,
        notifyBeforeAddMessage: jasmine.createSpy('notifyBeforeAddMessage'),
        notifyAfterAddMessage: jasmine.createSpy('notifyAfterAddMessage'),
        notifyAfterRemoveMessage: jasmine.createSpy('notifyAfterRemoveMessage')
      }
    })

    batch.add({
      type: 'telemetry',
      date: 1,
      telemetry: { status: 'debug', message: 'json-batch' }
    })
    flushObservable.notify({ reason: 'duration_limit' })

    expect(send).toHaveBeenCalledOnceWith(
      jasmine.objectContaining({
        data: jasmine.stringMatching(/^\[.*\]$/),
        type: 'application/json;charset=UTF-8'
      })
    )
  })

  it('should not send an empty payload when an encoder fails without buffered messages', () => {
    const flushObservable = new Observable()
    const send = jasmine.createSpy('send')
    const batch = createBatch({
      encoder: {
        isAsync: false,
        isEmpty: () => true,
        estimateEncodedBytesCount: (message) => message.length,
        write: jasmine.createSpy('write'),
        finish: jasmine.createSpy('finish').and.callFake((callback) => {
          callback({
            output: new Uint8Array(0),
            outputBytesCount: 0,
            error: new Error('encoder failed')
          })
        })
      },
      encoderFallback: createIdentityEncoder,
      request: {
        send,
        sendOnExit: jasmine.createSpy('sendOnExit')
      },
      messageBytesLimit: 1000,
      sendContentTypeByJson: false,
      flushController: {
        flushObservable,
        notifyBeforeAddMessage: jasmine.createSpy('notifyBeforeAddMessage'),
        notifyAfterAddMessage: jasmine.createSpy('notifyAfterAddMessage'),
        notifyAfterRemoveMessage: jasmine.createSpy('notifyAfterRemoveMessage')
      }
    })

    flushObservable.notify({ reason: 'duration_limit' })

    expect(send).not.toHaveBeenCalled()
  })

  it('should split pending raw messages and upserts by byte size on page exit', () => {
    const flushObservable = new Observable()
    const send = jasmine.createSpy('sendOnExit')
    const pendingData = []
    const encoder = {
      isAsync: true,
      empty: true,
      isEmpty() {
        return this.empty
      },
      estimateEncodedBytesCount: () => 1,
      write: jasmine.createSpy('write').and.callFake((text, callback) => {
        encoder.empty = false
        pendingData.push(text)
        if (callback) {
          callback(1)
        }
      }),
      finishSync: jasmine.createSpy('finishSync').and.callFake(() => ({
        output: new Uint8Array(0),
        outputBytesCount: 0,
        pendingData: pendingData.splice(0)
      }))
    }
    const messages = [1, 2, 3, 4].map((date) => ({
      type: 'telemetry',
      date,
      telemetry: {
        status: 'debug',
        message: `pending-message-${date}-${'x'.repeat(40)}`
      }
    }))
    const serializedMessages = messages.map(
      (message) => processedMessageByDataMap(message).rowStr
    )
    const bytesLimit = Math.max(
      ...serializedMessages.map(computeBytesCount)
    )
    const batch = createBatch({
      encoder,
      request: {
        send: jasmine.createSpy('send'),
        sendOnExit: send
      },
      bytesLimit,
      messageBytesLimit: 1000,
      sendContentTypeByJson: false,
      flushController: {
        flushObservable,
        notifyBeforeAddMessage: jasmine.createSpy('notifyBeforeAddMessage'),
        notifyAfterAddMessage: jasmine.createSpy('notifyAfterAddMessage'),
        notifyAfterRemoveMessage: jasmine.createSpy('notifyAfterRemoveMessage')
      }
    })

    batch.add(messages[0])
    batch.add(messages[1])
    batch.upsert(messages[2], 'view-1')
    batch.upsert(messages[3], 'view-2')
    flushObservable.notify({ reason: 'before_unload' })

    expect(
      send.calls.allArgs().map((args) => args[0].data)
    ).toEqual(serializedMessages)
    send.calls.allArgs().forEach((args) => {
      expect(args[0].bytesCount).toBeLessThanOrEqual(bytesLimit)
    })
  })

  it('should restore JSON messages across an unfinished flush on page exit', () => {
    const flushObservable = new Observable()
    const send = jasmine.createSpy('sendOnExit')
    const regularSend = jasmine.createSpy('send')
    const pendingData = []
    const finishCallbacks = []
    const partialEncodedOutput = 'compressed-json-prefix'
    const encoder = {
      isAsync: true,
      empty: true,
      isEmpty() {
        return this.empty
      },
      estimateEncodedBytesCount: () => 1,
      write: jasmine.createSpy('write').and.callFake((text, callback) => {
        encoder.empty = false
        pendingData.push(text)
        if (callback) {
          callback(1)
        }
      }),
      finish: jasmine.createSpy('finish').and.callFake((callback) => {
        encoder.empty = true
        finishCallbacks.push(callback)
      }),
      finishSync: jasmine.createSpy('finishSync').and.callFake(() => ({
        output: partialEncodedOutput,
        outputBytesCount: computeBytesCount(partialEncodedOutput),
        encoding: 'deflate',
        pendingData: pendingData.splice(0)
      }))
    }
    const messages = [1, 2, 3, 4, 5].map((date) => ({
      type: 'telemetry',
      date,
      telemetry: {
        status: 'debug',
        message: `pending-json-${date}-{"nested":"value"}-${'x'.repeat(40)}`
      }
    }))
    const serializedMessages = messages.map((message) =>
      jsonStringify(processedMessageByDataMap(message).rowData)
    )
    const bytesLimit =
      Math.max(...serializedMessages.map(computeBytesCount)) + 2
    const batch = createBatch({
      encoder,
      request: {
        send: regularSend,
        sendOnExit: send
      },
      bytesLimit,
      messageBytesLimit: 1000,
      sendContentTypeByJson: true,
      flushController: {
        flushObservable,
        notifyBeforeAddMessage: jasmine.createSpy('notifyBeforeAddMessage'),
        notifyAfterAddMessage: jasmine.createSpy('notifyAfterAddMessage'),
        notifyAfterRemoveMessage: jasmine.createSpy('notifyAfterRemoveMessage')
      }
    })

    batch.add(messages[0])
    batch.upsert(messages[1], 'view-1')
    batch.upsert(messages[2], 'view-2')
    flushObservable.notify({ reason: 'duration_limit' })

    expect(encoder.finish).toHaveBeenCalledTimes(1)
    expect(finishCallbacks).toHaveSize(1)
    expect(regularSend).not.toHaveBeenCalled()

    // Simulate the worker having compressed the first JSON write while the
    // previous batch footer (which also contains its two upserts) is pending.
    expect(pendingData.shift()).toContain(serializedMessages[0])
    batch.add(messages[3])
    batch.upsert(messages[4], 'view-3')
    flushObservable.notify({ reason: 'before_unload' })

    expect(send).toHaveBeenCalledTimes(serializedMessages.length)
    send.calls.allArgs().forEach((args, index) => {
      const payload = args[0]
      expect(payload.type).toBe('application/json;charset=UTF-8')
      expect(payload.bytesCount).toBeLessThanOrEqual(bytesLimit)
      expect(JSON.parse(payload.data)).toEqual([
        JSON.parse(serializedMessages[index])
      ])
    })

    expect(
      send.calls
        .allArgs()
        .some((args) => args[0].data === partialEncodedOutput)
    ).toBeFalse()

    finishCallbacks[0]({
      output: 'late-compressed-payload',
      outputBytesCount: 23,
      encoding: 'deflate'
    })
    expect(regularSend).not.toHaveBeenCalled()
    expect(send).toHaveBeenCalledTimes(serializedMessages.length)
  })

  it('should preserve one oversized pending message on page exit', () => {
    const flushObservable = new Observable()
    const send = jasmine.createSpy('sendOnExit')
    const pendingData = []
    const encoder = {
      isAsync: true,
      isEmpty: () => pendingData.length === 0,
      estimateEncodedBytesCount: () => 1,
      write: jasmine.createSpy('write').and.callFake((text, callback) => {
        pendingData.push(text)
        callback(1)
      }),
      finishSync: jasmine.createSpy('finishSync').and.callFake(() => ({
        output: new Uint8Array(0),
        outputBytesCount: 0,
        pendingData: pendingData.splice(0)
      }))
    }
    const message = {
      type: 'telemetry',
      date: 1,
      telemetry: {
        status: 'debug',
        message: 'pending oversized message '.repeat(20)
      }
    }
    const serializedMessage = processedMessageByDataMap(message).rowStr
    const bytesLimit = computeBytesCount(serializedMessage) - 1
    const batch = createBatch({
      encoder,
      request: {
        send: jasmine.createSpy('send'),
        sendOnExit: send
      },
      bytesLimit,
      messageBytesLimit: 1000,
      sendContentTypeByJson: false,
      flushController: {
        flushObservable,
        notifyBeforeAddMessage: jasmine.createSpy('notifyBeforeAddMessage'),
        notifyAfterAddMessage: jasmine.createSpy('notifyAfterAddMessage'),
        notifyAfterRemoveMessage: jasmine.createSpy('notifyAfterRemoveMessage')
      }
    })

    batch.add(message)
    flushObservable.notify({ reason: 'before_unload' })

    expect(send).toHaveBeenCalledOnceWith(
      jasmine.objectContaining({
        data: serializedMessage,
        bytesCount: computeBytesCount(serializedMessage)
      })
    )
    expect(send.calls.argsFor(0)[0].bytesCount).toBeGreaterThan(bytesLimit)
  })

  it('should split fallback messages by their raw byte size on page exit', () => {
    const flushObservable = new Observable()
    const send = jasmine.createSpy('send')
    const failedEncoder = {
      isAsync: true,
      empty: true,
      isEmpty() {
        return this.empty
      },
      estimateEncodedBytesCount: () => 1,
      write: jasmine.createSpy('write').and.callFake((text, callback) => {
        failedEncoder.empty = false
        if (callback) {
          callback(1)
        }
      }),
      finishSync: jasmine.createSpy('finishSync').and.returnValue({
        output: new Uint8Array(0),
        outputBytesCount: 0,
        error: new Error('compression failed')
      }),
      stop: jasmine.createSpy('stop')
    }
    const messages = [1, 2, 3].map((date) => ({
      type: 'telemetry',
      date,
      telemetry: {
        status: 'debug',
        message: `fallback-message-${date}-${'x'.repeat(40)}`
      }
    }))
    const serializedMessages = messages.map(
      (message) => processedMessageByDataMap(message).rowStr
    )
    const bytesLimit =
      Math.max(...serializedMessages.map(computeBytesCount)) + 1

    const batch = createBatch({
      encoder: failedEncoder,
      encoderFallback: createIdentityEncoder,
      request: {
        send: jasmine.createSpy('send'),
        sendOnExit: send
      },
      bytesLimit,
      messageBytesLimit: 1000,
      sendContentTypeByJson: false,
      flushController: {
        flushObservable,
        notifyBeforeAddMessage: jasmine.createSpy('notifyBeforeAddMessage'),
        notifyAfterAddMessage: jasmine.createSpy('notifyAfterAddMessage'),
        notifyAfterRemoveMessage: jasmine.createSpy('notifyAfterRemoveMessage')
      }
    })

    messages.forEach((message) => batch.add(message))
    flushObservable.notify({ reason: 'before_unload' })

    expect(send).toHaveBeenCalledTimes(serializedMessages.length)
    expect(
      send.calls.allArgs().map((args) => args[0].data)
    ).toEqual(serializedMessages)
    send.calls.allArgs().forEach((args) => {
      expect(args[0].bytesCount).toBeLessThanOrEqual(bytesLimit)
    })
  })

  it('should split the first identity batch after a write error', () => {
    const flushObservable = new Observable()
    const send = jasmine.createSpy('send')
    let writeCount = 0
    const failedEncoder = {
      isAsync: true,
      empty: true,
      isEmpty() {
        return this.empty
      },
      estimateEncodedBytesCount: () => 1,
      write: jasmine.createSpy('write').and.callFake((text, callback) => {
        failedEncoder.empty = false
        writeCount += 1
        callback(
          1,
          writeCount === 2 ? new Error('stream write failed') : undefined
        )
      }),
      finish: jasmine.createSpy('finish'),
      stop: jasmine.createSpy('stop')
    }
    const encoderFallback = jasmine
      .createSpy('encoderFallback')
      .and.callFake(createIdentityEncoder)
    const messages = [1, 2, 3].map((date) => ({
      type: 'telemetry',
      date,
      telemetry: {
        status: 'debug',
        message: `identity-message-${date}-${'x'.repeat(40)}`
      }
    }))
    const serializedMessages = messages.map(
      (message) => processedMessageByDataMap(message).rowStr
    )
    const bytesLimit =
      Math.max(...serializedMessages.map(computeBytesCount)) + 1

    const batch = createBatch({
      encoder: failedEncoder,
      encoderFallback,
      request: {
        send,
        sendOnExit: jasmine.createSpy('sendOnExit')
      },
      bytesLimit,
      messageBytesLimit: 1000,
      sendContentTypeByJson: false,
      flushController: {
        flushObservable,
        notifyBeforeAddMessage: jasmine.createSpy('notifyBeforeAddMessage'),
        notifyAfterAddMessage: jasmine.createSpy('notifyAfterAddMessage'),
        notifyAfterRemoveMessage: jasmine.createSpy('notifyAfterRemoveMessage')
      }
    })

    messages.forEach((message) => batch.add(message))
    flushObservable.notify({ reason: 'duration_limit' })

    expect(encoderFallback).toHaveBeenCalledTimes(1)
    expect(failedEncoder.stop).toHaveBeenCalledTimes(1)
    expect(send).toHaveBeenCalledTimes(serializedMessages.length)
    expect(
      send.calls.allArgs().map((args) => args[0].data)
    ).toEqual(serializedMessages)
    send.calls.allArgs().forEach((args) => {
      expect(args[0].bytesCount).toBeLessThanOrEqual(bytesLimit)
    })
  })

  it('should keep fallback JSON chunks valid and preserve their content type', () => {
    const flushObservable = new Observable()
    const send = jasmine.createSpy('send')
    const failedEncoder = {
      isAsync: false,
      isEmpty: () => false,
      estimateEncodedBytesCount: () => 1,
      write: jasmine.createSpy('write').and.callFake((_text, callback) => {
        if (callback) {
          callback(1)
        }
      }),
      finish: jasmine.createSpy('finish').and.callFake((callback) => {
        callback({
          output: new Uint8Array(0),
          outputBytesCount: 0,
          error: new Error('compression failed')
        })
      })
    }
    const messages = [1, 2].map((date) => ({
      type: 'telemetry',
      date,
      telemetry: {
        status: 'debug',
        message: `json-fallback-${date}-${'x'.repeat(40)}`
      }
    }))
    const serializedMessages = messages.map((message) =>
      jsonStringify(processedMessageByDataMap(message).rowData)
    )
    const bytesLimit =
      Math.max(...serializedMessages.map(computeBytesCount)) + 2

    const batch = createBatch({
      encoder: failedEncoder,
      encoderFallback: createIdentityEncoder,
      request: {
        send,
        sendOnExit: jasmine.createSpy('sendOnExit')
      },
      bytesLimit,
      messageBytesLimit: 1000,
      sendContentTypeByJson: true,
      flushController: {
        flushObservable,
        notifyBeforeAddMessage: jasmine.createSpy('notifyBeforeAddMessage'),
        notifyAfterAddMessage: jasmine.createSpy('notifyAfterAddMessage'),
        notifyAfterRemoveMessage: jasmine.createSpy('notifyAfterRemoveMessage')
      }
    })

    messages.forEach((message) => batch.add(message))
    flushObservable.notify({ reason: 'duration_limit' })

    expect(send).toHaveBeenCalledTimes(serializedMessages.length)
    send.calls.allArgs().forEach((args, index) => {
      const payload = args[0]
      expect(payload.type).toBe('application/json;charset=UTF-8')
      expect(payload.bytesCount).toBeLessThanOrEqual(bytesLimit)
      expect(JSON.parse(payload.data)).toEqual([
        JSON.parse(serializedMessages[index])
      ])
    })
  })

  it('should send an indivisible fallback message even when it exceeds the batch limit', () => {
    const flushObservable = new Observable()
    const send = jasmine.createSpy('send')
    const failedEncoder = {
      isAsync: false,
      isEmpty: () => true,
      estimateEncodedBytesCount: () => 1,
      write: jasmine.createSpy('write').and.callFake((_text, callback) => {
        callback(1)
      }),
      finish: jasmine.createSpy('finish').and.callFake((callback) => {
        callback({
          output: new Uint8Array(0),
          outputBytesCount: 0,
          error: new Error('compression failed')
        })
      })
    }
    const message = {
      type: 'telemetry',
      date: 1,
      telemetry: {
        status: 'debug',
        message: '单条超限消息'.repeat(30)
      }
    }
    const serializedMessage = processedMessageByDataMap(message).rowStr
    const bytesLimit = computeBytesCount(serializedMessage) - 1

    const batch = createBatch({
      encoder: failedEncoder,
      encoderFallback: createIdentityEncoder,
      request: {
        send,
        sendOnExit: jasmine.createSpy('sendOnExit')
      },
      bytesLimit,
      messageBytesLimit: 1000,
      sendContentTypeByJson: false,
      flushController: {
        flushObservable,
        notifyBeforeAddMessage: jasmine.createSpy('notifyBeforeAddMessage'),
        notifyAfterAddMessage: jasmine.createSpy('notifyAfterAddMessage'),
        notifyAfterRemoveMessage: jasmine.createSpy('notifyAfterRemoveMessage')
      }
    })

    batch.add(message)
    flushObservable.notify({ reason: 'duration_limit' })

    expect(send).toHaveBeenCalledOnceWith(
      jasmine.objectContaining({
        data: serializedMessage,
        bytesCount: computeBytesCount(serializedMessage)
      })
    )
    expect(send.calls.argsFor(0)[0].bytesCount).toBeGreaterThan(bytesLimit)
  })

  it('should drain an unfinished raw batch on page exit when the current batch is empty', () => {
    const flushObservable = new Observable()
    const finishCallbacks = []
    const regularSend = jasmine.createSpy('send')
    const sendOnExit = jasmine.createSpy('sendOnExit')
    const encoder = {
      isAsync: true,
      isEmpty: () => false,
      estimateEncodedBytesCount: () => 1,
      write: jasmine.createSpy('write').and.callFake((text, callback) => {
        if (callback) {
          callback(1)
        }
      }),
      finish: jasmine.createSpy('finish').and.callFake((callback) => {
        finishCallbacks.push(callback)
      }),
      finishSync: jasmine.createSpy('finishSync').and.returnValue({
        output: new Uint8Array(0),
        outputBytesCount: 0,
        pendingData: []
      })
    }
    const message = {
      type: 'telemetry',
      date: 1,
      telemetry: { status: 'debug', message: 'pending-on-exit' }
    }
    const serializedMessage = processedMessageByDataMap(message).rowStr
    const batch = createBatch({
      encoder,
      request: { send: regularSend, sendOnExit },
      bytesLimit: 1000,
      messageBytesLimit: 1000,
      sendContentTypeByJson: false,
      flushController: {
        flushObservable,
        notifyBeforeAddMessage: jasmine.createSpy('notifyBeforeAddMessage'),
        notifyAfterAddMessage: jasmine.createSpy('notifyAfterAddMessage'),
        notifyAfterRemoveMessage: jasmine.createSpy('notifyAfterRemoveMessage')
      }
    })

    batch.add(message)
    flushObservable.notify({ reason: 'duration_limit', messagesCount: 1 })
    flushObservable.notify({ reason: 'before_unload', messagesCount: 0 })

    expect(sendOnExit).toHaveBeenCalledOnceWith(
      jasmine.objectContaining({ data: serializedMessage })
    )
    expect(regularSend).not.toHaveBeenCalled()

    finishCallbacks[0]({
      output: 'late-compressed-payload',
      outputBytesCount: 23,
      encoding: 'deflate'
    })
    expect(regularSend).not.toHaveBeenCalled()
    expect(sendOnExit).toHaveBeenCalledTimes(1)
  })

  it('should fall back and drain bounded raw journals without duplicate late sends', () => {
    spyOn(display, 'warn')
    const flushObservable = new Observable()
    const finishCallbacks = []
    const send = jasmine.createSpy('send')
    const failedEncoder = {
      isAsync: true,
      isEmpty: () => false,
      estimateEncodedBytesCount: () => 1,
      write: jasmine.createSpy('write').and.callFake((text, callback) => {
        if (callback) {
          callback(1)
        }
      }),
      finish: jasmine.createSpy('finish').and.callFake((callback) => {
        finishCallbacks.push(callback)
      }),
      stop: jasmine.createSpy('stop')
    }
    const messages = [1, 2].map((date) => ({
      type: 'telemetry',
      date,
      telemetry: { status: 'debug', message: `raw-journal-${date}` }
    }))
    const serializedMessages = messages.map(
      (message) => processedMessageByDataMap(message).rowStr
    )
    const batch = createBatch({
      encoder: failedEncoder,
      encoderFallback: createIdentityEncoder,
      request: { send, sendOnExit: jasmine.createSpy('sendOnExit') },
      bytesLimit: 1000,
      messageBytesLimit: 1000,
      maxPendingRawBytes: computeBytesCount(serializedMessages[0]) + 1,
      sendContentTypeByJson: false,
      flushController: {
        flushObservable,
        notifyBeforeAddMessage: jasmine.createSpy('notifyBeforeAddMessage'),
        notifyAfterAddMessage: jasmine.createSpy('notifyAfterAddMessage'),
        notifyAfterRemoveMessage: jasmine.createSpy('notifyAfterRemoveMessage')
      }
    })

    batch.add(messages[0])
    flushObservable.notify({ reason: 'duration_limit', messagesCount: 1 })
    batch.add(messages[1])

    expect(failedEncoder.stop).toHaveBeenCalledTimes(1)
    expect(send).toHaveBeenCalledOnceWith(
      jasmine.objectContaining({ data: serializedMessages[0] })
    )

    flushObservable.notify({ reason: 'duration_limit', messagesCount: 1 })
    expect(send.calls.allArgs().map((args) => args[0].data)).toEqual(
      serializedMessages
    )

    finishCallbacks[0]({
      output: 'late-compressed-payload',
      outputBytesCount: 23,
      encoding: 'deflate'
    })
    expect(send).toHaveBeenCalledTimes(2)
  })

  it('should not count repeated upserts for the same key twice in the raw journal', () => {
    const flushObservable = new Observable()
    const failedEncoder = {
      isAsync: true,
      isEmpty: () => false,
      estimateEncodedBytesCount: () => 1,
      write: jasmine.createSpy('write'),
      finish: jasmine.createSpy('finish'),
      stop: jasmine.createSpy('stop')
    }
    const message = {
      type: 'telemetry',
      date: 1,
      telemetry: { status: 'debug', message: 'same-upsert' }
    }
    const serializedMessage = processedMessageByDataMap(message).rowStr
    const batch = createBatch({
      encoder: failedEncoder,
      encoderFallback: createIdentityEncoder,
      request: {
        send: jasmine.createSpy('send'),
        sendOnExit: jasmine.createSpy('sendOnExit')
      },
      bytesLimit: 1000,
      messageBytesLimit: 1000,
      maxPendingRawBytes: computeBytesCount(serializedMessage) + 1,
      sendContentTypeByJson: false,
      flushController: {
        flushObservable,
        notifyBeforeAddMessage: jasmine.createSpy('notifyBeforeAddMessage'),
        notifyAfterAddMessage: jasmine.createSpy('notifyAfterAddMessage'),
        notifyAfterRemoveMessage: jasmine.createSpy('notifyAfterRemoveMessage')
      }
    })

    for (let index = 0; index < 10; index += 1) {
      batch.upsert(message, 'view-1')
    }

    expect(failedEncoder.stop).not.toHaveBeenCalled()
  })

  it('should ignore late encoder byte corrections from an already flushed batch', () => {
    const flushObservable = new Observable()
    const writeCallbacks = []
    const notifyAfterAddMessage = jasmine.createSpy(
      'notifyAfterAddMessage'
    )
    const encoder = {
      isAsync: true,
      isEmpty: () => false,
      estimateEncodedBytesCount: () => 1,
      write: jasmine.createSpy('write').and.callFake((text, callback) => {
        writeCallbacks.push(callback)
      }),
      finish: jasmine.createSpy('finish')
    }
    const batch = createBatch({
      encoder,
      request: {
        send: jasmine.createSpy('send'),
        sendOnExit: jasmine.createSpy('sendOnExit')
      },
      bytesLimit: 1000,
      messageBytesLimit: 1000,
      sendContentTypeByJson: false,
      flushController: {
        flushObservable,
        notifyBeforeAddMessage: jasmine.createSpy('notifyBeforeAddMessage'),
        notifyAfterAddMessage,
        notifyAfterRemoveMessage: jasmine.createSpy('notifyAfterRemoveMessage')
      }
    })

    batch.add({
      type: 'telemetry',
      date: 1,
      telemetry: { status: 'debug', message: 'late-byte-correction' }
    })
    flushObservable.notify({ reason: 'duration_limit', messagesCount: 1 })
    writeCallbacks[0](20)

    expect(notifyAfterAddMessage).not.toHaveBeenCalled()
  })
})
