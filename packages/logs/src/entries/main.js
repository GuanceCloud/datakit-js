import { makeLogsEntry } from '../boot/logsEntryFactory'
import { startLogs } from '../boot/startLogs'

export const datafluxLogs = makeLogsEntry(startLogs)
