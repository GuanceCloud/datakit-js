import * as react from '../../rum-react/src/domain/pluginState'
import * as vue from '../../rum-vue/src/domain/pluginState'
import { angularPlugin, trackAngularRouter, resetAngularPlugin } from '../../rum-angular/src'
import { addNuxtError, nuxtPlugin, resetNuxtPlugin } from '../../rum-nuxt/src'
import { addNextjsError, nextjsPlugin, resetNextjsPlugin, startNextjsView } from './index'

// This suite also runs under Node with no window. Initializing after enqueue
// makes retained server callbacks observable without inspecting private arrays.
describe('framework callbacks before SDK initialization', () => {
  const count = 502
  const expected = typeof window === 'undefined'
    ? []
    : Array.from({ length: 500 }, (_, index) => index + 2)

  for (const [name, state, initialize, reset] of [
    ['React', react, react.initializeReactPlugin, react.resetReactPlugin],
    ['Vue', vue, vue.initializeVuePlugin, vue.resetVuePlugin]
  ]) {
    it('bounds pending ' + name + ' init and start callbacks', () => {
      reset()
      const starts = []
      const errors = []
      for (let i = 0; i < count; i++) {
        state.onRumInit(() => starts.push(i))
        state.onRumStart(() => errors.push(i))
      }
      initialize({}, { publicApi: {}, addError() {} })
      expect(starts).toEqual(expected)
      expect(errors).toEqual(expected)
      reset()
    })
  }

  it('bounds Angular router registrations', () => {
    resetAngularPlugin()
    const subscriptions = []
    for (let i = 0; i < count; i++) {
      trackAngularRouter({ events: { subscribe: () => subscriptions.push(i) } })
    }
    angularPlugin({ router: true }).onInit({ initConfiguration: {}, publicApi: {} })
    expect(subscriptions).toEqual(expected)
    resetAngularPlugin()
  })

  it('bounds deferred Next.js views and Next.js and Nuxt errors', () => {
    resetNextjsPlugin()
    resetNuxtPlugin()
    const views = []
    const nextErrors = []
    const nuxtErrors = []
    const publicApi = { startView: view => views.push(Number(view.name)) }
    for (let i = 0; i < count; i++) {
      startNextjsView(String(i))
      addNextjsError(String(i))
      addNuxtError(String(i))
    }
    nextjsPlugin({ router: {} }).onInit({
      initConfiguration: {}, publicApi, addError: event => nextErrors.push(Number(event.error))
    })
    nuxtPlugin({ router: {} }).onRumStart({ publicApi, addError: event => nuxtErrors.push(Number(event.error)) })
    expect(views).toEqual(expected)
    expect(nextErrors).toEqual(expected)
    expect(nuxtErrors).toEqual(expected)
    resetNextjsPlugin()
    resetNuxtPlugin()
  })
})
