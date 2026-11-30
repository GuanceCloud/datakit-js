import { ONE_HOUR } from '@cloudcare/browser-core'
import { createVisitorIdManager, startVisitorId, VISITOR_ID_STORAGE_KEY } from './index'

describe('Visitor ID native bridge', () => {
  let originalBridge
  let manager
  let now
  let localStorage
  let options

  beforeEach(() => {
    originalBridge = window.FTWebViewJavascriptBridge
    window.FTWebViewJavascriptBridge = undefined
    now = 1000
    let sequence = 0
    const values = {}
    localStorage = {
      getItem: jasmine.createSpy('getItem').and.callFake(key => values[key] || null),
      setItem: jasmine.createSpy('setItem').and.callFake((key, value) => { values[key] = value })
    }
    options = {
      localStorage,
      sessionStorage: undefined,
      getNow: () => now,
      createIdentifier: () => String(++sequence).padStart(32, '0')
    }
  })

  afterEach(() => {
    if (manager) manager.stop()
    manager = undefined
    window.FTWebViewJavascriptBridge = originalBridge
  })

  function start() {
    manager = createVisitorIdManager({ ttlHours: 1 }, options)
    return manager
  }

  function setNativeId(id) {
    window.FTWebViewJavascriptBridge = {
      getAllowedWebViewHosts: () => JSON.stringify([location.hostname]),
      getVisitorid: jasmine.createSpy('getVisitorid').and.returnValue(id)
    }
    return window.FTWebViewJavascriptBridge
  }

  it('should use the App ID unchanged without accessing Web storage or registering a listener', () => {
    const addListener = spyOn(EventTarget.prototype, 'addEventListener').and.callThrough()
    const bridge = setNativeId('app:AbC-123_456')
    start()
    expect(manager.getId()).toBe('app:AbC-123_456')
    now += 2 * ONE_HOUR
    manager.reset()
    expect(manager.getId()).toBe('app:AbC-123_456')
    bridge.getVisitorid.and.returnValue('app:new-account')
    expect(manager.getId()).toBe('app:new-account')
    expect(localStorage.getItem).not.toHaveBeenCalled()
    expect(localStorage.setItem).not.toHaveBeenCalled()
    expect(addListener.calls.allArgs().filter(args => args[0] === 'storage')).toEqual([])
  })

  it('should preserve ordinary Web TTL, reset and persistence', () => {
    start()
    const initialId = manager.getId()
    expect(initialId).toMatch(/^p[0-9a-f]{32}$/)
    now += ONE_HOUR
    expect(manager.getId()).not.toBe(initialId)
    const expiredId = manager.getId()
    manager.reset()
    expect(manager.getId()).not.toBe(expiredId)
    expect(JSON.parse(localStorage.getItem(VISITOR_ID_STORAGE_KEY)).id).toBe(manager.getId())
  })

  it('should adopt a late native bridge and resume the existing fallback when it becomes unavailable', () => {
    start()
    const fallbackId = manager.getId()
    const bridge = setNativeId('native-ready')
    expect(manager.getId()).toBe('native-ready')
    manager.reset()
    bridge.getVisitorid.and.returnValue(undefined)
    expect(manager.getId()).toBe(fallbackId)
    manager.reset()
    expect(manager.getId()).not.toBe(fallbackId)
    bridge.getVisitorid.and.returnValue('native-recovered')
    expect(manager.getId()).toBe('native-recovered')
  })

  it('should create a stable fallback lazily and remove its storage listener on stop', () => {
    const addListener = spyOn(EventTarget.prototype, 'addEventListener').and.callThrough()
    const removeListener = spyOn(EventTarget.prototype, 'removeEventListener').and.callThrough()
    const bridge = setNativeId('native-first')
    start()
    bridge.getVisitorid.and.throwError('unavailable')
    const fallbackId = manager.getId()
    expect(manager.getId()).toBe(fallbackId)
    const listener = addListener.calls.allArgs().find(args => args[0] === 'storage')
    expect(listener).toBeDefined()
    manager.stop()
    expect(removeListener).toHaveBeenCalledWith('storage', listener[1], listener[2])
  })

  it('should not read the App ID outside allowed hosts, and should recheck host access', () => {
    const bridge = setNativeId('native-allowed')
    bridge.getAllowedWebViewHosts = () => '["not-this-host.invalid"]'
    start()
    const fallbackId = manager.getId()
    expect(bridge.getVisitorid).not.toHaveBeenCalled()
    bridge.getAllowedWebViewHosts = () => JSON.stringify([location.hostname])
    expect(manager.getId()).toBe('native-allowed')
    bridge.getAllowedWebViewHosts = () => '[]'
    expect(manager.getId()).toBe(fallbackId)
  })

  ;[undefined, null, '', ' ', 'native\n', 'native\r', 'native\t', 'native\u0000',
    '访客', '\u007f', 'a'.repeat(257), 123, {}, { then: () => {} }].forEach((value, index) => {
    it('should fall back for invalid native return value ' + index, () => {
      setNativeId(value)
      start()
      const id = manager.getId()
      expect(id).toMatch(/^p[0-9a-f]{32}$/)
      expect(manager.getId()).toBe(id)
    })
  })

  it('should accept the maximum supported ID length unchanged', () => {
    const id = 'a'.repeat(256)
    setNativeId(id)
    expect(start().getId()).toBe(id)
  })

  ;['legacy', 'property', 'method', 'hosts-json', 'hosts-method'].forEach(failure => {
    it('should contain bridge failure: ' + failure, () => {
      const bridge = setNativeId('native-id')
      if (failure === 'legacy') delete bridge.getVisitorid
      if (failure === 'property') Object.defineProperty(bridge, 'getVisitorid', {
        get: () => { throw new Error('native property unavailable') }
      })
      if (failure === 'method') bridge.getVisitorid.and.throwError('native unavailable')
      if (failure === 'hosts-json') bridge.getAllowedWebViewHosts = () => 'not-json'
      if (failure === 'hosts-method') bridge.getAllowedWebViewHosts = () => { throw new Error('hosts unavailable') }
      expect(start().getId()).toMatch(/^p[0-9a-f]{32}$/)
    })
  })

  it('should not access the native bridge when Visitor ID is disabled', () => {
    const bridge = setNativeId('disabled-id')
    manager = startVisitorId({ visitorId: { enabled: false } })
    expect(manager.getId()).toBeUndefined()
    manager.reset()
    expect(bridge.getVisitorid).not.toHaveBeenCalled()
  })
})
