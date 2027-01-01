import { LIMITS } from './files.ts'
import { git, mainsOf, remotesOf } from './git.ts'
import { run } from './run.ts'

export interface Line { kind: 'hunk' | 'add' | 'del' | 'same'; n: number; text: string }
export interface FileDiff { path: string; add: number; del: number; lines: Line[] }
export interface Check { name: string; state: 'ok' | 'failed' | 'pending' }
export interface Pull {
  number: number; title: string; url: string; files: number; add: number; del: number; checks: Check[]; diff: FileDiff[]
}

const DULL = /(^|\/)(package-lock\.json|pnpm-lock\.yaml|yarn\.lock|uv\.lock|Cargo\.lock|go\.sum)$|\.(lock|snap|svg|map|min\.js)$/
const QUIET = /\.(md|txt|json|ya?ml|toml)$|(^|\/)(tests?|__tests__|e2e|fixtures)\/|\.(test|spec|e2e)\./

/** Code first, then docs, config and tests, then generated files. */
const weight = (f: FileDiff) => (DULL.test(f.path) ? 2 : QUIET.test(f.path) ? 1 : 0)

export function parseDiff(patch: string): FileDiff[] {
  const files: FileDiff[] = []
  let file: FileDiff | undefined
  let oldLine = 0, newLine = 0, inHunk = false
  for (const raw of patch.split('\n')) {
    if (raw.startsWith('diff --git ')) {
      file = { path: raw.replace(/^.* b\//, ''), add: 0, del: 0, lines: [] }
      files.push(file)
      inHunk = false
      continue
    }
    if (!file) continue
    const hunk = raw.match(/^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/)
    const push = (kind: Line['kind'], n: number, text: string) => {
      if (file!.lines.length < LIMITS.changedLines) file!.lines.push({ kind, n, text: text.slice(0, 400) })
    }
    if (hunk) {
      oldLine = Number(hunk[1]); newLine = Number(hunk[2]); inHunk = true
      push('hunk', 0, raw)
    } else if (!inHunk) continue
    else if (raw[0] === '+') { file.add++; push('add', newLine++, raw.slice(1)) }
    else if (raw[0] === '-') { file.del++; push('del', oldLine++, raw.slice(1)) }
    else if (raw[0] === ' ') { oldLine++; push('same', newLine++, raw.slice(1)) }
  }
  return files.sort((a, b) => weight(a) - weight(b)).slice(0, LIMITS.changedFiles)
}

const FAILED = new Set(['FAILURE', 'ERROR', 'TIMED_OUT', 'CANCELLED', 'ACTION_REQUIRED', 'STARTUP_FAILURE'])
const PASSED = new Set(['SUCCESS', 'NEUTRAL', 'SKIPPED'])

export function toChecks(rollup: any[]): Check[] {
  const order = { failed: 0, pending: 1, ok: 2 }
  return rollup.map((c): Check => {
    const result = c.conclusion || c.state || ''
    return { name: c.name || c.context || '', state: FAILED.has(result) ? 'failed' : PASSED.has(result) ? 'ok' : 'pending' }
  }).sort((a, b) => order[a.state] - order[b.state])
}

/** Reads a pull request with the GitHub CLI, from inside the repository. Without it, or on another server, git knows less but enough. */
export const readPull = (path: string, number: number): Promise<Pull> => fromGitHub(path, number).catch(error => fromGit(path, number).catch(() => { throw error }))

/** Where GitLab, Gitea and Bitbucket Server keep the last commit of each request. */
const HEADS = ['refs/merge-requests/*/head', 'refs/pull/*/head', 'refs/pull-requests/*/from']
/** The changes of a request whose commit is here, as the one of a workspace is. No checks and no page: git does not know them. */
async function fromGit(path: string, number: number): Promise<Pull> {
  for (const remote of await remotesOf(path)) {
    const head = (await git(path, 'ls-remote', remote, ...HEADS.map(h => h.replace('*', String(number)))).catch(() => '')).split(/\s/)[0]
    if (!head || !await git(path, 'cat-file', '-e', `${head}^{commit}`).then(() => true, () => false)) continue
    const [main] = await mainsOf(path)
    if (!main) break
    const diff = (...as: string[]) => git(path, 'diff', ...as, `${main}...${head}`)
    const [title, patch, counts] = await Promise.all([
      git(path, 'log', '-1', '--format=%s', head), diff('--no-color', '--no-ext-diff', '--src-prefix=a/', '--dst-prefix=b/'), diff('--numstat'),
    ])
    // It is in the main branch already, and git does not say where it came from.
    if (!counts) break
    const files = counts.split('\n').filter(Boolean).map(line => line.split('\t')), sum = (at: number) => files.reduce((n, f) => n + (Number(f[at]) || 0), 0)
    return { number, title, url: '', files: files.length, add: sum(0), del: sum(1), checks: [], diff: parseDiff(patch) }
  }
  throw new Error('no such request')
}

async function fromGitHub(path: string, number: number): Promise<Pull> {
  const [view, patch] = await Promise.all([
    run(['gh', 'pr', 'view', String(number), '--json', 'number,title,url,additions,deletions,changedFiles,statusCheckRollup'], { cwd: path }),
    // GitHub refuses very large diffs. The rest is still worth showing.
    run(['gh', 'pr', 'diff', String(number), '--color', 'never'], { cwd: path }).catch(() => ''),
  ])
  const pr = JSON.parse(view)
  return {
    number: pr.number, title: pr.title, url: pr.url, files: pr.changedFiles, add: pr.additions, del: pr.deletions,
    checks: toChecks(pr.statusCheckRollup ?? []), diff: parseDiff(patch),
  }
}
