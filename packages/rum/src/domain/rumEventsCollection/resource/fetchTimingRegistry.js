import { SDKMap, WeakSet, setTimeout, clearTimeout } from '@cloudcare/browser-core'

export const MAX_PENDING_FETCHES = 1000
export const FETCH_TIMING_TIMEOUT = 30000
// Allow finite downloads to outlive the stream fallback, within the five-minute
// Action history used to associate the eventual resource with its parent.
export const DOWNLOAD_TIMING_TIMEOUT = 5 * 60000

export function createFetchTimingRegistry(collect) {
  const pending = new SDKMap()
  const byUrl = new SDKMap()
  // The observer and the performance buffer can deliver the same native entry.
  const usedEntries = new WeakSet()

  function remove(slot) {
    if (slot.timer !== undefined) clearTimeout(slot.timer)
    pending.delete(slot.id)
    const requests = byUrl.get(slot.url)
    requests.splice(requests.indexOf(slot), 1)
    if (!requests.length) byUrl.delete(slot.url)
  }

  function finish(slot) {
    remove(slot)
    if (slot.entry) usedEntries.add(slot.entry)
    collect(slot.request, slot.entry)
  }

  function start(request) {
    const url = request.url.split('#', 1)[0]
    const requests = byUrl.get(url) || []
    const start = request.startClocks.relative
    const previous = requests[requests.length - 1]
    // Keep the upper bound after a newer request finishes. Its late entry
    // must never be attributed to an older request for the same URL.
    if (previous) previous.nextStart = Math.min(previous.nextStart, start)
    const slot = { id: request.requestIndex, url, start, nextStart: Infinity }
    if (previous && previous.start === start) {
      previous.ambiguous = slot.ambiguous = true
    }
    requests.push(slot)
    byUrl.set(url, requests)
    pending.set(slot.id, slot)
    if (pending.size > MAX_PENDING_FETCHES) {
      const oldest = pending.values().next().value
      if (oldest.request) flushSlot(oldest)
      else remove(oldest)
    }
  }

  function matches(slot, entry) {
    const request = slot.request
    return (
      !slot.ambiguous &&
      !usedEntries.has(entry) &&
      entry.startTime >= slot.start &&
      entry.startTime < slot.nextStart &&
      (!request || (entry.startTime <= slot.start + request.duration &&
        (!request.status || !entry.responseStatus || entry.responseStatus === request.status)))
    )
  }

  function observe(entry) {
    const requests = byUrl.get(entry.name.split('#', 1)[0])
    if (!requests) return
    for (let i = requests.length - 1; i >= 0; i--) {
      const slot = requests[i]
      if (entry.startTime < slot.start) continue
      if (matches(slot, entry)) {
        slot.entry = entry
        if (slot.request) finish(slot)
      }
      return
    }
  }

  // One buffer lookup on older browsers, and a final lookup when a timeout or
  // page exit wins the race with observer delivery. Never poll for completion.
  function lookup(id) {
    const slot = pending.get(id)
    if (!slot?.request || slot.ambiguous || !window.performance?.getEntriesByName) return
    let entries
    try {
      entries = performance.getEntriesByName(slot.request.url, 'resource')
      if (!entries.length && slot.request.url !== slot.url) {
        entries = performance.getEntriesByName(slot.url, 'resource')
      }
    } catch {
      return
    }
    for (let i = entries.length - 1; i >= 0; i--) {
      const entry = entries[i]
      if (entry.initiatorType === 'fetch' && entry.duration >= 0 && matches(slot, entry)) {
        slot.entry = entry
        finish(slot)
        return true
      }
    }
  }

  function flushSlot(slot) {
    if (slot.request && (slot.entry || !lookup(slot.id))) finish(slot)
  }

  function complete(request) {
    const slot = pending.get(request.requestIndex)
    if (!slot) {
      // Evicted while in flight, or no Resource Timing API is available.
      collect(request)
      return
    }
    slot.request = request
    if (slot.entry && !matches(slot, slot.entry)) slot.entry = undefined
    const timeout = slot.entry || slot.ambiguous ? 0 : getTimingTimeout(request)
    // Keep assembly and beforeSend outside the application's fetch microtask.
    // A synchronous exit flush can still collect this slot before the timer fires.
    slot.timer = setTimeout(() => flushSlot(slot), timeout)
  }

  return {
    start, observe, complete, lookup,
    flush: () => pending.forEach(flushSlot),
    stop: () => pending.forEach(remove)
  }
}

function getTimingTimeout(request) {
  try {
    const response = request.response
    if (!response || (request.responseType === 'default' && !response.url)) return 0
    const headers = response.headers
    if (/^text\/event-stream\b/i.test(headers?.get?.('content-type'))) return 0
    if (Number(headers?.get?.('content-length')) > 0) return DOWNLOAD_TIMING_TIMEOUT
  } catch {
    // A Fetch wrapper may return a Response-like object with throwing getters.
  }
  return FETCH_TIMING_TIMEOUT
}
