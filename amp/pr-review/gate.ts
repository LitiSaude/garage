import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { readdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { promisify } from 'node:util'

import { type Command, parseCommands, UNKNOWN } from './shell.ts'

const run = promisify(execFile)

export const SENTINEL = 'pr-review-passed'

const COVERED = /^LitiSaude\/(los\.web|pygeia|ehr\.api)$/i
const REMOTE = /[/:]([^/:]+\/[^/]+?)(?:\.git)?\/?$/
const MOVES_HEAD = new Set(['merge', 'pull', 'commit', 'rebase', 'switch', 'checkout', 'reset', 'cherry-pick', 'revert', 'am'])

/** Programs that only read or print their arguments, so a migration named there does not run. */
const READERS = /^(?:git|gh|grep|rg|ag|sed|awk|cat|echo|printf|head|tail|less|ls|find|code)$/

const after = (words: string[], first: RegExp, second: RegExp) => {
	const index = words.findIndex((word) => first.test(word))
	return index >= 0 && words.slice(index + 1).some((word) => second.test(word))
}

function gitSubcommand(words: string[]): string | undefined {
	let index = 1
	while (words[index]?.startsWith('-')) index += /^-[Cc]$/.test(words[index]!) ? 2 : 1
	return words[index]
}

function optionValue(words: string[], ...names: string[]): string | undefined {
	for (const [index, word] of words.entries()) {
		if (names.includes(word)) return words[index + 1]
		const name = names.find((candidate) => candidate.startsWith('--') && word.startsWith(`${candidate}=`))
		if (name) return word.slice(name.length + 1)
		const short = names.find((candidate) => /^-\w$/.test(candidate) && word.startsWith(candidate))
		if (short) return word.slice(2)
	}
	return undefined
}

/** The `gh` call that opens a pull request, with the repository and branch it names, if any. */
function pullRequestCreation({ words }: Command): { repo?: string; head?: string } | null {
	if (!/(?:^|\/)gh$/.test(words[0]!) || words.includes('--help')) return null
	const repo = optionValue(words, '-R', '--repo')
	const args = words.slice(1).filter((word, index, all) => !word.startsWith('-') && !['-R', '--repo'].includes(all[index - 1] ?? ''))
	if (args[0] === 'pr' && (args[1] === 'create' || args[1] === 'new')) {
		return { repo, head: optionValue(words, '-H', '--head')?.replace(/^.*:/, '') }
	}
	if (args[0] !== 'api') return null
	if (args.includes('graphql')) return words.some((word) => word.includes('createPullRequest')) ? {} : null
	const endpoint = words.map((word) => /^\/?repos\/([^/]+\/[^/]+)\/pulls$/.exec(word)).find(Boolean)
	const method = optionValue(words, '-X', '--method')
	const head = words.map((word) => /^(?:-[fF]|--(?:raw-)?field=)?head=(?:.*:)?(.*)$/.exec(word)?.[1]).find(Boolean)
	const sendsBody = words.some((word) => /^(?:-[fF]|--(?:raw-)?field|--input)/.test(word))
	return endpoint && (method ? method.toUpperCase() === 'POST' : sendsBody) ? { repo: endpoint[1], head } : null
}

/** `pygeia` marks the targets that only exist there; ehr.api's Makefile refuses a database that is not local. */
function databaseChange({ words }: Command): 'any' | 'pygeia' | null {
	if (READERS.test(words[0]!.replace(/^.*\//, ''))) return null
	if (after(words, /(?:^|\/)make$/, /^(?:\w+\.)?db\.(?:migrate|rollback|reset|drop|tunnel\..+)$/)) return 'pygeia'
	const prisma = /(?:^|\/)prisma(?:@.*)?$/
	const changes =
		words.some((word) => /(?:^|\/)deploy_run_migrations\.sh$/.test(word)) ||
		(words.includes('start-session') && words.some((word) => word.includes('PortForwarding'))) ||
		(after(words, prisma, /^migrate$/) && after(words, /^migrate$/, /^(?:reset|deploy|dev|resolve)$/)) ||
		(after(words, prisma, /^db$/) && after(words, /^db$/, /^(?:push|execute)$/)) ||
		words.some((word) => /^(?:backoffice|medical-appointments|attachments):(?:migrate|migration:create)$/.test(word)) ||
		// `--sql` prints the statements instead of running them.
		(after(words, /(?:^|\/)alembic$/, /^(?:upgrade|downgrade|stamp)$/) && !words.includes('--sql'))
	return changes ? 'any' : null
}

export type Checkout = { repo: string; branch: string; head: string; dirty: boolean; ahead: boolean; passed: boolean }

/** The state of a covered checkout, or null when the directory is not one. */
export async function readCheckout(directory: string): Promise<Checkout | null> {
	const git = async (...args: string[]) => (await run('git', ['-C', directory, ...args], { timeout: 20_000, maxBuffer: 64 * 1024 * 1024 })).stdout.trim()
	const remote = await git('remote', 'get-url', 'origin').catch(() => '')
	const repo = COVERED.exec(REMOTE.exec(remote)?.[1] ?? '')?.[1]?.toLowerCase()
	if (!repo) return null
	const [head, branch, status, marker, ahead] = await Promise.all([
		git('rev-parse', 'HEAD').catch(() => ''),
		git('rev-parse', '--abbrev-ref', 'HEAD').catch(() => ''),
		git('status', '--porcelain'),
		git('rev-parse', '--absolute-git-dir').then((path) => readFile(join(path, SENTINEL), 'utf8')).catch(() => ''),
		git('rev-list', '--count', 'origin/main..HEAD').catch(() => '0'),
	])
	return { repo, branch, head, dirty: status !== '', ahead: ahead !== '0', passed: head !== '' && marker.trim() === head }
}

/** Why the script must not run, or null when it may. */
export async function blockReason(script: string, base: string): Promise<string | null> {
	if (!/\bgh\b|prisma|alembic|migrat|\bmake\b|start-session/.test(script)) return null
	let headMoved = false
	for (const command of parseCommands(script, base)) {
		const { words, directory } = command
		if (words[0] === 'git' && MOVES_HEAD.has(gitSubcommand(words) ?? '')) headMoved = true
		const change = databaseChange(command)
		const creation = pullRequestCreation(command)
		if (!change && !creation) continue

		const named = creation?.repo && !/[{}$]/.test(creation.repo) && !creation.repo.includes(UNKNOWN) ? creation.repo.split('/').slice(-2).join('/') : undefined
		if (named && !COVERED.test(named)) continue
		if (directory === null || !existsSync(directory)) {
			if (!named && !(await readCheckout(base))) continue
			return 'Blocked: the directory of this command cannot be read. Run it on its own from the checkout, with a literal path in `cd`.'
		}
		const checkout = await readCheckout(directory)
		if (!checkout && !named) continue
		if (!checkout || (named && named.split('/')[1]!.toLowerCase() !== checkout.repo)) {
			return `Blocked: run this from the checkout of ${named}, so its review can be checked.`
		}
		if (change === 'any' || (change === 'pygeia' && checkout.repo === 'pygeia')) {
			return 'Blocked: the agent never runs a migration or opens a tunnel to a deployed database. Put the SQL in the pull request and ask the person to decide.'
		}
		if (!creation) continue
		if (headMoved) {
			return 'Blocked: an earlier part of this command changes the commit. Run `gh pr create` in its own call, after the review passed on the final commit.'
		}
		if (creation.head && (creation.head.includes(UNKNOWN) || creation.head.includes('$'))) {
			return 'Blocked: write the branch name in `--head` literally, or leave `--head` out.'
		}
		if (creation.head && creation.head !== checkout.branch) {
			return `Blocked: \`--head ${creation.head}\` is not the branch checked out here (${checkout.branch}), so its review cannot be checked.`
		}
		if (checkout.dirty) {
			return 'Blocked: the checkout has uncommitted changes, so the review does not cover them. Commit or remove them, then run the pr-review:pr-review skill.'
		}
		if (!checkout.passed) {
			return 'Blocked: this commit has not passed the review. Load the pr-review:pr-review skill, follow it to the end, and open the pull request from there. Only a clean review round writes the marker.'
		}
	}
	return null
}

export const hasChanges = (checkout: Checkout) => checkout.dirty || checkout.ahead

export type PullRequest = { state: 'OPEN' | 'CLOSED' | 'MERGED'; headRefOid: string }
export type Button = { text: string; icon: 'git-pull-request' | 'eye'; message: string }

/** The pull request of the branch checked out in the directory, null when there is none, or `unknown` when GitHub does not answer. */
export async function readPullRequest(directory: string): Promise<PullRequest | null | 'unknown'> {
	return run('gh', ['pr', 'view', '--json', 'state,headRefOid'], { cwd: directory, timeout: 10_000 })
		.then(({ stdout }) => JSON.parse(stdout) as PullRequest)
		.catch((error: { stderr?: string }) => (error.stderr?.includes('no pull requests found') ? null : 'unknown'))
}

/** The primary checkout and the additional ones, which an orb puts in `../repos/`. */
export async function readCheckouts(root: string): Promise<{ checkout: Checkout; directory: string }[]> {
	const siblings = join(root, '..', 'repos')
	const names = await readdir(siblings).catch(() => [])
	const directories = [root, ...names.map((name) => join(siblings, name))]
	const checkouts = await Promise.all(directories.map((directory) => readCheckout(directory).catch(() => null)))
	return checkouts.flatMap((checkout, index) => (checkout ? [{ checkout, directory: directories[index]! }] : []))
}

/** One button for the thread: a pull request still to open comes before one to review again. */
export function firstButton(buttons: (Button | null)[]): Button | null {
	return buttons.find((button) => button?.icon === 'git-pull-request') ?? buttons.find((button) => button !== null) ?? null
}

/** The button to offer: open the pull request the first time, review it again while it is open. */
export function buttonFor(checkout: Checkout, pullRequest: PullRequest | null | 'unknown'): Button | null {
	if (!hasChanges(checkout)) return null
	if (pullRequest === 'unknown') {
		return { text: 'Review', icon: 'eye', message: 'Run the pr-review skill on every repository changed in this thread.' }
	}
	if (pullRequest?.state === 'OPEN') {
		return {
			text: 'Review',
			icon: 'eye',
			message: 'Run the pr-review skill on every repository changed in this thread. The pull request is already open: review what changed, handle its review comments and red checks, fix what is wrong, and push to the same pull request.',
		}
	}
	const finished = pullRequest !== null && pullRequest.headRefOid === checkout.head && !checkout.dirty
	if (finished) return null
	return {
		text: 'Review and open PR',
		icon: 'git-pull-request',
		message: 'Run the pr-review skill on every repository changed in this thread, then open the pull requests.',
	}
}
