import { objectEntries, each, computeBytesCount } from '@cloudcare/browser-core'

// FormData chooses its own boundary. Budget the maximum 70 bytes at each
// delimiter so the synchronous exit path never needs to encode the body twice.
const PART_BYTES = 70 + '--\r\nContent-Disposition: form-data; name=""\r\n\r\n\r\n'.length
const CLOSING_BYTES = 70 + '----\r\n'.length
const FILE_HEADER_BYTES = '; filename=""\r\nContent-Type: application/octet-stream'.length

function fieldBytes(value, header) {
  const normalized = value.replace(/\r\n|\r|\n/g, '\r\n')
  return computeBytesCount(header ? normalized.replace(/["\r\n]/g, '%XX') : normalized)
}

export function buildReplayPayload(data, metadata, rawSegmentBytesCount) {
  const formData = new FormData()
  const segment = new Blob([data], { type: 'application/octet-stream' })
  const filename = metadata.session.id + '-' + metadata.start
  formData.append('segment', segment, filename)
  let exitBytes = CLOSING_BYTES + PART_BYTES + FILE_HEADER_BYTES + 'segment'.length +
    fieldBytes(filename, true) + segment.size

  function appendField(key, value) {
    formData.append(key, value)
    exitBytes += PART_BYTES + fieldBytes(key, true) + fieldBytes(value, false)
  }
  toFormEntries(metadata, appendField)
  appendField('raw_segment_size', String(rawSegmentBytesCount))
  return { data: formData, bytesCount: segment.size, $rExitBytesCount: exitBytes }
}

export function toFormEntries(input, onEntry, prefix) {
  if (prefix === undefined) {
    prefix = ''
  }
  each(objectEntries(input), function (item) {
    var value = item[1]
    var key = item[0]
    if (typeof value === 'object' && value !== null) {
      toFormEntries(value, onEntry, '' + prefix + key + '_')
    } else {
      onEntry('' + prefix + key, String(value))
    }
  })
}
