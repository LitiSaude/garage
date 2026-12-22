import { execFile } from 'node:child_process'
import { readFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { promisify } from 'node:util'

const run = promisify(execFile)

export const SENTINEL = 'pr-review-passed'

const REPO = /[/:]LitiSaude\/(los\.web|pygeia|ehr\.api)(?:\.git)?\/?$/i
const START = String.raw`(?:^|[\n;&|(])\s*(?:env\s+(?:-u\s+\S+\s+)*)?(?:\w+=\S*\s+)*`
const CREATE_PR = new RegExp(
	START + String.raw`gh\s+(?:pr\s+create\b|api\b(?=[^\n;&|]*\/pulls(?:\s|$))(?=[^\n;&|]*\s(?:-X\s*POST|--method[ =]POST|-f|-F|--input)\b))`,
)
const CD = /(?:^|[\n;&|(])\s*cd\s+("[^"]*"|'[^']*'|[^\s;&|)]+)/g

const MIGRATIONS = [
	/(?:^|[^\w-])prisma\s+(?:migrate\s+(?:reset|deploy|dev|resolve)|db\s+(?:push|execute))(?:\s|$)/,
	/npm\s+run\s+(?:backoffice|medical-appointments|attachments):(?:migrate|migration:create)(?:\s|$)/,
	/(?:^|[^\w-])alembic\s(?:[^\n;&|]*\s)?(?:upgrade|downgrade|stamp)(?:\s|$)/,
]
const PYGEIA_DATABASE_TARGET = /(?:^|[^\w-])make\s(?:[^\n;&|]*\s)?(?:\w+\.)?db\.(?:migrate|rollback|reset|drop|tunnel\.[\w.]+)(?:\s|$)/

/** Blanks quoted text, keeping offsets, so a commit message that mentions a command is not one. */
export function maskQuotes(command: string): string {
	return command.replace(/"(?:\\.|[^"\\])*"|'[^']*'/g, (text) => ' '.repeat(text.length))
}

export function createsPullRequest(command: string): boolean {
	return CREATE_PR.test(maskQuotes(command))
}

/** Where `gh` would run, or null when a `cd` in the command cannot be resolved without a shell. */
export function directoryOf(command: string, base: string): string | null {
	const end = CREATE_PR.exec(maskQuotes(command))?.index ?? command.length
	let directory = base
	for (const [, quoted] of command.slice(0, end).matchAll(CD)) {
		const path = quoted!.replace(/^(["'])(.*)\1$/, '$2')
		if (/[$`]/.test(path) || path === '-') return null
		directory = resolve(directory, path.replace(/^~(?=\/|$)/, homedir()))
	}
	return directory
}

export type Checkout = { repo: string; branch: string; dirty: boolean; ahead: boolean; passed: boolean }

/** The state of a covered checkout, or null when the directory is not one. */
export async function readCheckout(directory: string): Promise<Checkout | null> {
	const git = async (...args: string[]) => (await run('git', ['-C', directory, ...args])).stdout.trim()
	const repo = await git('remote', 'get-url', 'origin').then((url) => REPO.exec(url)?.[1]?.toLowerCase(), () => undefined)
	if (!repo) return null
	const [head, branch, status, gitDirectory, ahead] = await Promise.all([
		git('rev-parse', 'HEAD'),
		git('rev-parse', '--abbrev-ref', 'HEAD'),
		git('status', '--porcelain'),
		git('rev-parse', '--absolute-git-dir'),
		git('rev-list', '--count', 'origin/main..HEAD').catch(() => '0'),
	])
	const reviewed = await readFile(join(gitDirectory, SENTINEL), 'utf8').catch(() => '')
	return { repo, branch, dirty: status !== '', ahead: ahead !== '0', passed: reviewed.trim() === head }
}

/** Why the command must not run, or null when it may. */
export async function blockReason(command: string, base: string): Promise<string | null> {
	const bare = maskQuotes(command)
	const directory = directoryOf(command, base)
	const migrates = MIGRATIONS.some((pattern) => pattern.test(bare))
	const opensPullRequest = createsPullRequest(command)
	if (!migrates && !opensPullRequest && !PYGEIA_DATABASE_TARGET.test(bare)) return null

	if (!directory) {
		return 'Blocked: the directory of this command cannot be read. Run it again from the checkout, with a literal path in `cd`.'
	}
	const checkout = await readCheckout(directory)
	if (!checkout) return null

	if (migrates || (checkout.repo === 'pygeia' && PYGEIA_DATABASE_TARGET.test(bare))) {
		return 'Blocked: the agent never runs a migration or opens a tunnel to a deployed database. Put the SQL in the pull request and ask the person to decide.'
	}
	if (!opensPullRequest) return null
	if (checkout.dirty) {
		return 'Blocked: the checkout has uncommitted changes, so the review does not cover them. Commit or remove them, then run the pr-review:pr-review skill.'
	}
	if (!checkout.passed) {
		return 'Blocked: this commit has not passed the review. Load the pr-review:pr-review skill, follow it to the end, and open the pull request from there. Only a clean review round writes the marker.'
	}
	return null
}
