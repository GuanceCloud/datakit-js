import { TraceType } from '@cloudcare/browser-core'
import {
  isTracingOption,
  clearTracingIfNeeded,
  startTracer
} from './tracer'

describe('tracer', () => {
  it('should validate tracing options', () => {
    expect(
      isTracingOption({
        match: /api/,
        traceType: TraceType.DDTRACE
      })
    ).toBeTrue()
    expect(
      isTracingOption({
        match: 'https://example.com'
      })
    ).toBeFalse()
    expect(isTracingOption('invalid')).toBeFalse()
  })

  it('should clear tracing identifiers only for pending non-aborted requests', () => {
    const context = {
      status: 0,
      isAborted: false,
      traceId: 'trace-id',
      spanId: 'span-id',
      traceSampled: true
    }

    clearTracingIfNeeded(context)

    expect(context.traceId).toBeUndefined()
    expect(context.spanId).toBeUndefined()
    expect(context.traceSampled).toBeUndefined()

    const keptContext = {
      status: 500,
      isAborted: false,
      traceId: 'trace-id',
      spanId: 'span-id',
      traceSampled: false
    }
    clearTracingIfNeeded(keptContext)
    expect(keptContext.traceId).toBe('trace-id')
  })

  it('should inject fetch tracing headers and custom headers when allowed', () => {
    const tracer = startTracer(
      {
        allowedTracingUrls: [
          {
            match: 'https://example.com/api',
            traceType: TraceType.DDTRACE
          }
        ],
        tracingSampleRate: 100,
        injectTraceHeader: (context) => ({
          'x-extra-trace': context.url
        })
      },
      {
        findTrackedSession: () => ({
          id: '00000000-0000-0000-0000-000000000001'
        })
      }
    )
    const context = {
      url: 'https://example.com/api/orders',
      input: new Request('https://example.com/api/orders'),
      init: undefined
    }

    tracer.traceFetch(context)

    expect(context.traceId).toEqual(jasmine.any(String))
    expect(context.spanId).toEqual(jasmine.any(String))
    expect(context.traceSampled).toBeTrue()
    expect(context.input.headers.get('x-datadog-origin')).toBe('rum')
    expect(context.input.headers.get('x-extra-trace')).toBe(
      'https://example.com/api/orders'
    )
  })

  it('should preserve business headers while tracing a cross-realm Request without Visitor ID', async () => {
    const iframe = document.createElement('iframe')
    document.body.appendChild(iframe)
    try {
      const url = location.origin + '/api/cross-realm'
      const context = {
        url,
        input: new iframe.contentWindow.Request(url, {
          method: 'POST', body: 'traced-body',
          headers: { authorization: 'Bearer test-only', 'x-business': 'preserved' }
        })
      }
      const tracer = startTracer({
        allowedTracingUrls: [{ match: url, traceType: TraceType.DDTRACE }],
        tracingSampleRate: 100
      }, {
        findTrackedSession: () => ({ id: '00000000-0000-0000-0000-000000000001' })
      })
      tracer.traceFetch(context)
      const request = new Request(context.input, context.init)
      expect(request.headers.get('authorization')).toBe('Bearer test-only')
      expect(request.headers.get('x-business')).toBe('preserved')
      expect(request.headers.has('x-datadog-trace-id')).toBeTrue()
      expect(await request.text()).toBe('traced-body')
    } finally {
      iframe.remove()
    }
  })

  it('should prevent injectTraceHeader from overwriting the Visitor ID header', () => {
    const tracer = startTracer(
      {
        allowedTracingUrls: [
          {
            match: 'https://example.com/api',
            traceType: TraceType.DDTRACE
          }
        ],
        tracingSampleRate: 100,
        visitorId: {
          enabled: true,
          header: 'x-tw-vid'
        },
        injectTraceHeader: () => ({
          'x-tw-vid': 'custom-value',
          'x-extra-trace': 'kept'
        })
      },
      {
        findTrackedSession: () => ({
          id: '00000000-0000-0000-0000-000000000001'
        })
      }
    )
    const context = {
      url: 'https://example.com/api/orders',
      visitorId: 'sdk-managed-value',
      input: new Request('https://example.com/api/orders', {
        headers: {
          'x-tw-vid': 'sdk-managed-value'
        }
      }),
      init: undefined
    }

    tracer.traceFetch(context)

    expect(context.input.headers.get('x-tw-vid')).toBe('sdk-managed-value')
    expect(context.input.headers.get('x-extra-trace')).toBe('kept')
  })

  ;['fetch Request', 'fetch init', 'XHR'].forEach((requestType) => {
    it('should keep custom tracing headers when Visitor ID was not injected into ' + requestType, () => {
      const tracer = startTracer(
        {
          allowedTracingUrls: [
            {
              match: 'https://example.com/api',
              traceType: TraceType.DDTRACE
            }
          ],
          tracingSampleRate: 100,
          visitorId: {
            enabled: true,
            header: 'x-tw-vid',
            match: ['https://example.com/api/security/']
          },
          injectTraceHeader: () => ({ 'x-tw-vid': 'custom-value' })
        },
        {
          findTrackedSession: () => ({
            id: '00000000-0000-0000-0000-000000000001'
          })
        }
      )
      const context = { url: 'https://example.com/api/public/orders' }

      if (requestType === 'XHR') {
        const xhr = { setRequestHeader: jasmine.createSpy('setRequestHeader') }
        tracer.traceXhr(context, xhr)
        expect(xhr.setRequestHeader).toHaveBeenCalledWith(
          'x-tw-vid',
          'custom-value'
        )
      } else {
        context.input =
          requestType === 'fetch Request'
            ? new Request(context.url)
            : context.url
        tracer.traceFetch(context)
        const headers =
          requestType === 'fetch Request'
            ? context.input.headers
            : new Headers(context.init.headers)
        expect(headers.get('x-tw-vid')).toBe('custom-value')
      }
    })
  })

  it('should inject xhr headers only when url matches and a session exists', () => {
    const tracer = startTracer(
      {
        allowedTracingUrls: [
          {
            match: /allowed/,
            traceType: TraceType.W3C_TRACEPARENT
          }
        ],
        tracingSampleRate: 100
      },
      {
        findTrackedSession: () => ({
          id: '00000000-0000-0000-0000-000000000001'
        })
      }
    )
    const xhr = {
      setRequestHeader: jasmine.createSpy('setRequestHeader')
    }

    tracer.traceXhr(
      {
        url: 'https://example.com/allowed'
      },
      xhr
    )
    expect(xhr.setRequestHeader).toHaveBeenCalled()

    xhr.setRequestHeader.calls.reset()
    tracer.traceXhr(
      {
        url: 'https://example.com/blocked'
      },
      xhr
    )
    expect(xhr.setRequestHeader).not.toHaveBeenCalled()
  })

  it('should not inject xhr tracing headers without a session by default', () => {
    const tracer = startTracer(
      {
        allowedTracingUrls: [
          {
            match: /allowed/,
            traceType: TraceType.W3C_TRACEPARENT
          }
        ],
        tracingSampleRate: 100
      },
      {
        findTrackedSession: () => undefined
      }
    )
    const xhr = {
      setRequestHeader: jasmine.createSpy('setRequestHeader')
    }

    tracer.traceXhr(
      {
        url: 'https://example.com/allowed'
      },
      xhr
    )

    expect(xhr.setRequestHeader).not.toHaveBeenCalled()
  })

  it('should inject xhr tracing headers without a session when allowed', () => {
    const tracer = startTracer(
      {
        allowTraceHeaderWithoutSession: true,
        allowedTracingUrls: [
          {
            match: /allowed/,
            traceType: TraceType.W3C_TRACEPARENT
          }
        ],
        tracingSampleRate: 100
      },
      {
        findTrackedSession: () => undefined
      }
    )
    const xhr = {
      setRequestHeader: jasmine.createSpy('setRequestHeader')
    }
    const context = {
      url: 'https://example.com/allowed'
    }

    tracer.traceXhr(context, xhr)

    expect(xhr.setRequestHeader).toHaveBeenCalledWith(
      'traceparent',
      jasmine.any(String)
    )
    expect(context.traceId).toEqual(jasmine.any(String))
    expect(context.spanId).toEqual(jasmine.any(String))
    expect(context.traceSampled).toBeTrue()
  })
})
