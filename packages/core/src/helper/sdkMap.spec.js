import { SDKMap, chooseMapConstructor } from './sdkMap'

describe('SDKMap', () => {
  it('uses the host constructor directly when its Map contract works', () => {
    expect(SDKMap).toBe(Map)
    expect(chooseMapConstructor(Map, WeakMap)).toBe(Map)
    expect(Object.getPrototypeOf(new SDKMap()) === Map.prototype).toBe(true)
  })

  it('rejects missing, throwing, incomplete and semantically broken constructors', () => {
    function LegacyMap() { this.put = function () {}; this.get = function () {} }
    function ThrowingMap() { throw new Error('host constructor') }
    function BrokenMap() { const map = new Map(); map.has = () => false; return map }
    ;[undefined, LegacyMap, ThrowingMap, BrokenMap].forEach((Candidate) => {
      const Constructor = chooseMapConstructor(Candidate, WeakMap)
      const map = new Constructor()
      expect(map.set('test', 42).get('test')).toBe(42)
      expect(map.has('test')).toBe(true)
      expect(Map.prototype.has).toEqual(jasmine.any(Function))
    })
    expect(LegacyMap.prototype.has).toBeUndefined()
  })

  ;[WeakMap, undefined].forEach((ObjectIndex) => {
    describe(ObjectIndex ? 'fallback with object index' : 'fallback without object index', () => {
      let Constructor
      beforeEach(() => { Constructor = chooseMapConstructor(undefined, ObjectIndex) })

      it('preserves key identity, NaN, signed zero and primitive type distinctions', () => {
        const map = new Constructor()
        const keys = [Object.freeze({}), {}, function () {}, document.createElement('div'),
          NaN, 0, 1, '1', '__proto__', 'constructor', undefined, null, false, Symbol('key')]
        keys.forEach((key, index) => expect(map.set(key, index)).toBe(map))
        keys.forEach((key, index) => expect(map.get(key)).toBe(index))
        expect(map.size).toBe(keys.length)
        expect(map.get(-0)).toBe(map.get(0))
        map.set(NaN, 'updated')
        expect(map.size).toBe(keys.length)
        expect(map.get(NaN)).toBe('updated')
        expect(map.has({})).toBe(false)
        expect(map.delete('missing')).toBe(false)
        expect(map.delete(keys[0])).toBe(true)
        expect(map.has(keys[0])).toBe(false)
        expect(map.get(keys[0])).toBeUndefined()
        expect(Object.getOwnPropertyNames(keys[0])).toEqual([])
      })

      it('supports entries and iterable construction, with insertion-order iteration', () => {
        const map = new Constructor(new Map([['a', 1], ['b', 2]]))
        map.set('a', 3)
        map.delete('b')
        map.set('c', 4).set('b', 5)
        expect(Array.from(map)).toEqual([['a', 3], ['c', 4], ['b', 5]])
        expect(Array.from(map.keys())).toEqual(['a', 'c', 'b'])
        expect(Array.from(map.values())).toEqual([3, 4, 5])
        expect(new Constructor([[-0, 1]]).keys().next().value).toBe(0)
        expect(() => new Constructor([1])).toThrowError(TypeError)
      })

      it('matches native live iterators during delete, append, clear and reinsert', () => {
        function run(C) {
          const map = new C([['a', 1], ['b', 2], ['c', 3]])
          const iterator = map.entries()
          const result = [iterator.next()]
          map.delete('a'); map.delete('b'); map.set('d', 4)
          result.push(iterator.next())
          map.clear(); map.set('e', 5)
          result.push(iterator.next(), iterator.next())
          map.set('f', 6)
          result.push(iterator.next())
          return result
        }
        expect(run(Constructor)).toEqual(run(Map))
      })

      it('matches native forEach mutation semantics and releases deleted values', () => {
        function run(C) {
          const map = new C([['a', 1], ['b', 2]])
          const seen = []
          const receiver = {}
          map.forEach(function (value, key, owner) {
            expect(this).toBe(receiver)
            expect(owner).toBe(map)
            seen.push([key, value])
            if (key === 'a') { map.clear(); map.set('c', 3) }
          }, receiver)
          return seen
        }
        expect(run(Constructor)).toEqual(run(Map))
        const map = new Constructor([['a', {}]])
        const node = map.$rHead.$rNext
        map.delete('a')
        expect(node.$rKey).toBeUndefined()
        expect(node.$rValue).toBeUndefined()
        expect(map.size).toBe(0)
        expect(() => map.forEach(null)).toThrowError(TypeError)
      })

      it('matches native results for a deterministic sequence of mixed operations', () => {
        const native = new Map()
        const fallback = new Constructor()
        const keys = [NaN, -0, 4, '4', '__proto__', {}, Object.freeze({}), null]
        let seed = 27
        for (let i = 0; i < 1000; i++) {
          seed = (seed * 1664525 + 1013904223) >>> 0
          const key = keys[seed % keys.length]
          const op = (seed >>> 8) % 5
          if (op < 2) { native.set(key, i); fallback.set(key, i) }
          else if (op === 2) expect(fallback.delete(key)).toBe(native.delete(key))
          else if (op === 3) expect(fallback.get(key)).toBe(native.get(key))
          else if (i % 37 === 0) { native.clear(); fallback.clear() }
          expect(fallback.size).toBe(native.size)
          expect(Array.from(fallback)).toEqual(Array.from(native))
        }
      })
    })
  })
})
