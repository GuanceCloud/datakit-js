import { Observable } from '../helper/observable'
import { includes, values } from '../helper/tools'
import { DOM_EVENT } from '../helper/enums'
import {
  addEventListener,
  addEventListeners
} from '../browser/addEventListener'
import { setTimeout } from '../helper/timer'
export var PageExitReason = {
  HIDDEN: 'visibility_hidden',
  UNLOADING: 'before_unload',
  // Legacy resumable reason retained for existing consumers.
  PAGEHIDE: 'page_hide',
  PAGE_TERMINATED: 'page_terminated',
  FROZEN: 'page_frozen'
}

export function createPageExitObservable() {
  return new Observable(function (observable) {
    /**
     * Only event that guarantee to fire on mobile devices when the page transitions to background state
     * (e.g. when user switches to a different application, goes to homescreen, etc), or is being unloaded.
     */
    var visibilityChangeListener = addEventListeners(
      window,
      [DOM_EVENT.VISIBILITY_CHANGE, DOM_EVENT.FREEZE],
      function (event) {
        if (
          event.type === DOM_EVENT.VISIBILITY_CHANGE &&
          document.visibilityState === 'hidden'
        ) {
          /**
           * Only event that guarantee to fire on mobile devices when the page transitions to background state
           * (e.g. when user switches to a different application, goes to homescreen, etc), or is being unloaded.
           */
          observable.notify({ reason: PageExitReason.HIDDEN })
        } else if (event.type === DOM_EVENT.FREEZE) {
          /**
           * After transitioning in background a tab can be freezed to preserve resources. (cf: https://developer.chrome.com/blog/page-lifecycle-api)
           * Allow to collect events happening between hidden and frozen state.
           */
          observable.notify({ reason: PageExitReason.FROZEN })
        }
      },
      { capture: true }
    )

    var beforeUnloadListener = addEventListener(
      window,
      DOM_EVENT.BEFORE_UNLOAD,
      function () {
        observable.notify({
          reason: PageExitReason.UNLOADING,
          // beforeunload can be canceled by the application or browser. A
          // queued task only runs if the document survives, allowing replay
          // to restart from a clean Full Snapshot without weakening the
          // synchronous unload flush.
          $rOnCancel: function (callback) {
            setTimeout(callback, 0)
          }
        })
      }
    )

    // A late fallback for RUM/Logs data. Entering BFCache is resumable;
    // RUM refreshes its View before flushing, while Replay skips this boundary.
    var pageHideListener = addEventListener(
      window,
      DOM_EVENT.PAGE_HIDE,
      function (event) {
        if (!event.persisted) {
          observable.notify({ reason: PageExitReason.PAGE_TERMINATED })
        }
      }
    )

    return function () {
      visibilityChangeListener.stop()
      beforeUnloadListener.stop()
      pageHideListener.stop()
    }
  })
}

export function isPageExitReason(reason) {
  return includes(values(PageExitReason), reason)
}
