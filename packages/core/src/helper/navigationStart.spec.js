import { computeNavigationStart } from './navigationStart'

describe('computeNavigationStart', () => {
  it('should prefer a valid legacy navigation start', () => {
    expect(
      computeNavigationStart(
        {
          timing: { navigationStart: 1000 },
          timeOrigin: 2000.86,
          now: () => 100
        },
        3000
      )
    ).toBe(1000)
  })

  it('should fall back to timeOrigin when the legacy value is zero', () => {
    expect(
      computeNavigationStart(
        {
          timing: { navigationStart: 0 },
          timeOrigin: 2000,
          now: () => 100
        },
        3000
      )
    ).toBe(2000)
  })

  ;[undefined, { navigationStart: 0 }].forEach((timing) => {
    ;[
      [1793611875287.14, 1793611875287],
      [1793611875287.5, 1793611875288],
      [1793611875287.86, 1793611875288]
    ].forEach(([timeOrigin, expected]) => {
      it(`should round timeOrigin ${timeOrigin} to integer milliseconds when legacy timing is ${timing ? 'zero' : 'unavailable'}`, () => {
        expect(
          computeNavigationStart(
            { timing, timeOrigin, now: () => 100 },
            1793611876000
          )
        ).toBe(expected)
      })
    })
  })

  it('should derive the origin when navigation timing APIs are unavailable', () => {
    expect(
      computeNavigationStart(
        {
          now: () => 125.4
        },
        3000
      )
    ).toBe(2875)
  })
})
