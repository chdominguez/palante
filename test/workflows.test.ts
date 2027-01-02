import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'

// The tests also run from a clone where nothing was installed, like the one of CI on a Mac. The one on Linux always has it.
const yaml = await import('yaml').catch(() => undefined)
const files = readdirSync('.github', { recursive: true, withFileTypes: true }).filter(file => file.isFile() && !/\.(png|jpe?g|gif)$/.test(file.name)).map(file => join(file.parentPath, file.name))

// GitHub leaves out a workflow that it cannot read, and nothing on the pull request says so.
test('no file of GitHub has control characters', () => {
  for (const path of files) assert.doesNotMatch(readFileSync(path, 'utf8'), /[\x00-\x08\x0b-\x1f\x7f]/, path)
})

test('the workflows are YAML that says when they run and what they do', { skip: !yaml && 'npm ci first' }, () => {
  for (const path of files.filter(path => /\.ya?ml$/.test(path))) {
    const read = yaml!.parseDocument(readFileSync(path, 'utf8'))
    assert.deepEqual([...read.errors, ...read.warnings].map(String), [], path)
    if (path.includes('workflows')) assert.ok(read.toJS().on && Object.keys(read.toJS().jobs).length, path)
  }
})
