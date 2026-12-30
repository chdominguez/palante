import { readFileSync } from 'node:fs'
import { join } from 'node:path'

/** The name people see. It lives in a file the iOS build reads too. */
export const NAME = readFileSync(join(import.meta.dirname, '../name.xcconfig'), 'utf8').match(/^APP_NAME = (.+)$/m)![1]!.trim()
