import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'

import { blockReason, createsPullRequest, directoryOf, readCheckout, SENTINEL } from './gate.ts'

function checkout(repo: string) {
	const directory = mkdtempSync(join(tmpdir(), 'pr-review-'))
	const git = (...args: string[]) =>
		execFileSync('git', ['-C', directory, '-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { encoding: 'utf8' }).trim()
	git('init', '-q', '-b', 'feat/x')
	git('remote', 'add', 'origin', `https://github.com/${repo}.git`)
	git('commit', '-q', '--allow-empty', '-m', 'one')
	const pass = () => writeFileSync(join(directory, '.git', SENTINEL), `${git('rev-parse', 'HEAD')}\n`)
	return { directory, git, pass }
}

test('recognizes the commands that open a pull request', () => {
	for (const command of [
		'gh pr create --title "x"',
		'unset GITHUB_TOKEN; gh pr create --draft',
		'env -u GITHUB_TOKEN gh pr create',
		'GH_TOKEN=x gh pr create',
		'cd v1 && gh pr create',
		'git push &&\n  gh pr create',
		'gh api repos/LitiSaude/los.web/pulls -f title=x',
		'gh api -X POST repos/LitiSaude/los.web/pulls --input body.json',
	]) assert.equal(createsPullRequest(command), true, command)
})

test('ignores commands that only mention it or only read', () => {
	for (const command of [
		'git commit -m "run gh pr create later"',
		"grep -rn 'gh pr create' .",
		'gh pr view 1',
		'gh pr edit 1 --body-file b.md',
		'gh api repos/LitiSaude/los.web/pulls',
		'gh api repos/LitiSaude/los.web/pulls/1/comments -f body=x',
	]) assert.equal(createsPullRequest(command), false, command)
})

test('follows cd, and gives up on a path only a shell can resolve', () => {
	assert.equal(directoryOf('cd "/a b" && cd c && gh pr create', '/x'), '/a b/c')
	assert.equal(directoryOf('gh pr create && cd /other', '/x'), '/x')
	assert.equal(directoryOf('cd "$DIR" && gh pr create', '/x'), null)
})

test('blocks an unreviewed commit, allows it once reviewed, and blocks the next one', async () => {
	for (const repo of ['LitiSaude/los.web', 'LitiSaude/pygeia', 'LitiSaude/ehr.api']) {
		const { directory, git, pass } = checkout(repo)
		assert.match((await blockReason('gh pr create', directory))!, /has not passed the review/)
		pass()
		assert.equal(await blockReason('gh pr create', directory), null)
		git('commit', '-q', '--allow-empty', '-m', 'two')
		assert.match((await blockReason('gh pr create', directory))!, /has not passed the review/)
	}
})

test('blocks a reviewed commit with uncommitted changes', async () => {
	const { directory, pass } = checkout('LitiSaude/los.web')
	pass()
	writeFileSync(join(directory, 'new.ts'), '')
	assert.match((await blockReason('gh pr create', directory))!, /uncommitted changes/)
})

test('leaves other repositories alone', async () => {
	const { directory } = checkout('LitiSaude/mobile')
	assert.equal(await blockReason('gh pr create', directory), null)
	assert.equal(await blockReason('alembic upgrade head', directory), null)
	assert.equal(await readCheckout(tmpdir()), null)
})

test('blocks migrations and tunnels, not their generation or a mention', async () => {
	const pygeia = checkout('LitiSaude/pygeia').directory
	const ehr = checkout('LitiSaude/ehr.api').directory
	mkdirSync(join(pygeia, 'care_queue'))
	for (const command of [
		'poetry run alembic --config=private/db_migrations/alembic.ini upgrade head',
		'make care_queue.db.migrate',
		'cd care_queue && make db.rollback',
		'make db.tunnel.production.commerce',
	]) {
		assert.match((await blockReason(command, pygeia))!, /never runs a migration/, command)
	}
	assert.match((await blockReason('npx prisma migrate deploy', ehr))!, /never runs a migration/)
	assert.match((await blockReason('npm run backoffice:migrate', ehr))!, /never runs a migration/)
	for (const command of [
		'make care_queue.db.gen.migration MESSAGE="x"',
		'make care_queue.db.drift.check',
		'make care_queue.test.db.dump.generate',
		'git commit -m "alembic upgrade head"',
	]) assert.equal(await blockReason(command, pygeia), null, command)
	assert.equal(await blockReason('make backoffice.db.migrate', ehr), null)
	assert.equal(await blockReason('npx prisma generate', ehr), null)
})
