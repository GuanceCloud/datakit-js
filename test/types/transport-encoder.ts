import {
  startBatchWithReplica,
  type BatchConfiguration,
  type BatchEncoder,
  type BatchEncoderResult,
  type HttpRequest,
  type PageExitEvent,
  type Subscribable
} from '@cloudcare/browser-core'

// A custom identity encoder need only return the required transport fields.
const minimalResult: BatchEncoderResult = { output: 'plain', outputBytesCount: 5 }
const identityResult: BatchEncoderResult = {
  output: 'plain',
  outputBytesCount: 5,
  rawBytesCount: 5,
  pendingData: []
}
const deflateResult: BatchEncoderResult = {
  output: new Uint8Array([1, 2, 3]),
  outputBytesCount: 3,
  rawBytesCount: 5,
  encoding: 'deflate'
}
const failedResult: BatchEncoderResult = {
  output: new Uint8Array(),
  outputBytesCount: 0,
  encoding: 'deflate',
  error: new Error('compression failed')
}
const nativeWorkerError: BatchEncoderResult = {
  ...failedResult,
  error: new ErrorEvent('error', { message: 'worker crashed' })
}
const serializedWorkerError: BatchEncoderResult = {
  ...failedResult,
  error: 'Error: postMessage failed'
}

// Check a consumer implementation, including both worker callback paths.
function makeEncoder(result: BatchEncoderResult, isAsync: boolean): BatchEncoder {
  return {
    isAsync,
    isEmpty: () => false,
    estimateEncodedBytesCount: data => typeof data === 'number' ? data : data.length,
    write(data, callback) {
      if (data === 'fail') {
        callback?.(0, new Error('worker failed'))
      } else {
        callback?.(data.length)
      }
      // Native worker events and serialized errors are forwarded unchanged.
      callback?.(0, new ErrorEvent('error'))
      callback?.(0, 'worker failed')
      // @ts-expect-error The byte count must remain numeric even on failure.
      callback?.('0', new Error('worker failed'))
    },
    finish(callback) {
      callback(result)
      callback(failedResult)
    },
    finishSync() {
      return { ...result, pendingData: ['unfinished write'] }
    }
  }
}

const identityEncoder = makeEncoder(identityResult, false)
const deflateEncoder = makeEncoder(deflateResult, true)
deflateEncoder.write('data')
deflateEncoder.write('data', bytesCount => { const bytes: number = bytesCount; void bytes })
deflateEncoder.write('fail', (bytesCount, error) => {
  const bytes: number = bytesCount
  const forwardedError: unknown = error
  // @ts-expect-error Error values must be narrowed before use.
  const requiredError: Error = error
  if (error instanceof Error || error instanceof ErrorEvent) {
    const message: string = error.message
    void message
  } else if (typeof error === 'string') {
    const message: string = error
    void message
  }
  void [bytes, forwardedError, requiredError]
})
function consumeResult(result: BatchEncoderResult) {
  const output: string | Uint8Array = result.output
  const encoding: string | undefined = result.encoding
  const rawBytes: number | undefined = result.rawBytesCount
  const pending: string[] | undefined = result.pendingData
  const error: unknown = result.error
  // @ts-expect-error A finished result can also contain a non-Error worker failure.
  const resultError: Error | undefined = result.error
  // @ts-expect-error Identity results may omit the encoding.
  const requiredEncoding: string = result.encoding
  void [output, encoding, rawBytes, pending, error, resultError, requiredEncoding]
}
deflateEncoder.finish(consumeResult)
consumeResult(deflateEncoder.finishSync())
consumeResult(minimalResult)
consumeResult(nativeWorkerError)
consumeResult(serializedWorkerError)

// Use the encoders at the actual exported batch boundary, including fallback.
declare const configuration: BatchConfiguration
declare const request: HttpRequest
declare const pageExitObservable: Subscribable<PageExitEvent>
declare const sessionExpireObservable: Subscribable<void>
;[identityEncoder, deflateEncoder].forEach(encoder => {
  startBatchWithReplica(
    configuration,
    { request, encoder, encoderFallback: () => identityEncoder },
    () => {},
    pageExitObservable,
    sessionExpireObservable
  ).stop()
})

// @ts-expect-error The encoding must be a string.
const invalidEncoding: BatchEncoderResult = { ...minimalResult, encoding: 1 }
// @ts-expect-error Raw sizes must be numeric.
const invalidRawBytes: BatchEncoderResult = { ...minimalResult, rawBytesCount: '5' }
// @ts-expect-error Pending writes are raw strings, not encoded byte arrays.
const invalidPending: BatchEncoderResult = { ...minimalResult, pendingData: [new Uint8Array()] }
// @ts-expect-error Encoder output must be text or bytes.
const invalidOutput: BatchEncoderResult = { ...minimalResult, output: 5 }
void [invalidEncoding, invalidRawBytes, invalidPending, invalidOutput]
