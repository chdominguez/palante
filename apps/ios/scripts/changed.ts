// What a change of the app needs at least: the unit tests, and the interface tests that the change adds or edits.
// Prints them for xcodebuild, or nothing when the app is as it is on main. All the others run in CI.
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'

const git = (...args: string[]) => execFileSync('git', args, { encoding: 'utf8' }).trim()

/** The lines that a diff without context leaves changed in the new file. */
export const lines = (diff: string) => [...diff.matchAll(/^@@ -\S+ \+(\d+)(?:,(\d+))? @@/gm)].flatMap(([, from, count]) =>
  // What was only taken out counts at the line before it.
  Array.from({ length: Math.max(1, Number(count ?? 1)) }, (_, i) => Number(from) + i))

/** The tests that have one of those lines. What they share names none. */
export function touched(source: string, changed: number[]) {
  const suite = source.match(/class (\w+): XCTestCase/)?.[1], found = new Set<string>()
  let test: string | undefined
  source.split('\n').forEach((line, i) => {
    if (/^ {4}\S/.test(line) && !/^ {4}\}/.test(line)) test = line.match(/^ {4}func (test\w+)\(/)?.[1]
    if (test && changed.includes(i + 1)) found.add(`UITests/${suite}/${test}`)
    if (/^ {4}(\}|func .*\}$)/.test(line)) test = undefined
  })
  return [...found]
}

if (import.meta.main) {
  process.chdir(git('rev-parse', '--show-toplevel'))
  const base = git('merge-base', process.env.BASE ?? 'origin/main', 'HEAD')
  const app = ['App', 'Notice', 'Tests', 'UITests', 'App.xcconfig', 'project.yml'].map(name => `apps/ios/${name}`)
  const files = [git('diff', '--name-only', '--diff-filter=d', base, '--', ...app, 'name.xcconfig'), git('ls-files', '--others', '--exclude-standard', '--', ...app)]
    .flatMap(list => list.split('\n')).filter(Boolean)
  const gone = git('diff', '--name-only', '--diff-filter=D', base, '--', ...app)
  if (files.length || gone) console.log(['Tests', ...files.filter(file => /UITests\/\w+\.swift$/.test(file))
    .flatMap(file => touched(readFileSync(file, 'utf8'), lines(git('diff', '-U0', base, '--', file))))].map(test => `-only-testing:${test}`).join('\n'))
}
