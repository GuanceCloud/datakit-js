import {
  LifeCycleEventType,
  SESSION_TIME_OUT_DELAY,
  assign,
  relativeNow,
  createValueHistory,
  replaceNumberCharByPath,
  getQueryParamsFromUrl,
  getURLSearchParams,
  getPathFromHash,
  buildUrl
} from '@cloudcare/browser-core'

function withoutDocumentQuery(href) {
  var url = buildUrl(href)
  url.search = ''
  return url
}

/**
 * We want to attach to an event:
 * - the url corresponding to its start
 * - the referrer corresponding to the previous view url (or document referrer for initial view)
 */

export var URL_CONTEXT_TIME_OUT_DELAY = SESSION_TIME_OUT_DELAY

export function startUrlContexts(
  lifeCycle,
  locationChangeObservable,
  location
) {
  var urlContextHistory = createValueHistory({
    expireDelay: URL_CONTEXT_TIME_OUT_DELAY
  })

  var excludeHashRouteOuterQuery
  var previousViewUrl

  lifeCycle.subscribe(LifeCycleEventType.BEFORE_VIEW_CREATED, function (data) {
    excludeHashRouteOuterQuery = data.excludeHashRouteOuterQuery
    var viewLocation = location
    if (data.url) {
      try {
        viewLocation = buildUrl(data.url, location.href)
      } catch (error) {
        // Fall back to the browser location for invalid framework URLs.
      }
    }
    var referrer = previousViewUrl || document.referrer
    if (!previousViewUrl && referrer && excludeHashRouteOuterQuery) {
      // Browsers omit the source fragment, so its routing mode is unknown.
      referrer = withoutDocumentQuery(referrer).href
    }
    var context = buildUrlContext(viewLocation, referrer)
    urlContextHistory.add(context, data.startClocks.relative)
    previousViewUrl = context.url
  })
  lifeCycle.subscribe(LifeCycleEventType.AFTER_VIEW_ENDED, function (data) {
    urlContextHistory.closeActive(data.endClocks.relative)
  })
  var locationChangeSubscription = locationChangeObservable.subscribe(function (
    data
  ) {
    var current = urlContextHistory.find()
    if (current) {
      var changeTime = relativeNow()
      urlContextHistory.closeActive(changeTime)
      urlContextHistory.add(
        buildUrlContext(data.newLocation, current.referrer),
        changeTime
      )
    }
  })

  function getViewLocation(viewLocation) {
    return excludeHashRouteOuterQuery && viewLocation.hash?.indexOf('#/') === 0
      ? withoutDocumentQuery(viewLocation.href)
      : viewLocation
  }

  function buildUrlContext(viewLocation, referrer) {
    viewLocation = getViewLocation(viewLocation)
    var pathname = viewLocation.pathname
    var path = pathname
    var hash = viewLocation.hash
    if (hash && hash.indexOf('#/') === 0) {
      path = '/' + getPathFromHash(hash)
    }
    return {
      url: viewLocation.href,
      referrer,
      host: viewLocation.host,
      path: path,
      pathGroup: replaceNumberCharByPath(path),
      urlQuery: getLocationQuery(viewLocation),
      pathname: pathname
    }
  }

  function getLocationQuery(location) {
    var urlQuery =
      typeof location.search === 'string'
        ? getURLSearchParams(location.search)
        : getQueryParamsFromUrl(location.href.split('#')[0])
    var hash = location.hash
    var hashQueryIndex =
      hash && hash.indexOf('#/') === 0 ? hash.indexOf('?') : -1
    if (hashQueryIndex >= 0) {
      assign(urlQuery, getURLSearchParams(hash.slice(hashQueryIndex)))
    }
    return urlQuery
  }

  return {
    $rGetDocumentUrl: function () {
      return getViewLocation(location).href
    },
    findUrl: function (startTime) {
      return urlContextHistory.find(startTime)
    },
    stop: function () {
      locationChangeSubscription.unsubscribe()
      urlContextHistory.stop()
    }
  }
}
