import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, renameSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'

import { blockReason, buttonFor, type Checkout, firstButton, readCheckout, readCheckouts, SENTINEL } from './gate.ts'
import { parseCommands } from './shell.ts'

function checkout(repo: string) {
	const directory = mkdtempSync(join(tmpdir(), 'pr-review-'))
	const git = (...args: string[]) =>
		execFileSync('git', ['-C', directory, '-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { encoding: 'utf8' }).trim()
	git('init', '-q', '-b', 'feat/x')
	git('remote', 'add', 'origin', `https://github.com/${repo}.git`)
	git('commit', '-q', '--allow-empty', '-m', 'one')
	mkdirSync(join(directory, 'care_queue'))
	const pass = () => writeFileSync(join(directory, '.git', SENTINEL), `${git('rev-parse', 'HEAD')}\n`)
	return { directory, git, pass }
}

const web = checkout('LitiSaude/los.web')
const pygeia = checkout('LitiSaude/pygeia')
const ehr = checkout('LitiSaude/ehr.api')
const other = checkout('LitiSaude/mobile')

async function expectAll(commands: string[], directory: string, reason: RegExp | null) {
	for (const command of commands) {
		const actual = await blockReason(command, directory)
		if (reason) assert.match(actual ?? 'allowed', reason, command)
		else assert.equal(actual, null, command)
	}
}

test('splits a script into commands with their directories', () => {
	const parse = (script: string) => parseCommands(script, '/x').map(({ words, directory }) => [words.join(' '), directory])
	assert.deepEqual(parse('cd "/a b" && cd c && ls; cd ..; pwd'), [['ls', '/a b/c'], ['pwd', '/a b']])
	assert.deepEqual(parse('(cd /t && ls); pwd'), [['ls', '/t'], ['pwd', '/x']])
	assert.deepEqual(parse('cd "$D" && ls; cd /k; pwd'), [['ls', null], ['pwd', '/k']])
	assert.deepEqual(parse("cat > b.md <<'EOF'\nDon't; ls\nEOF\npwd 2>&1 | wc -l"), [['cat', '/x'], ['pwd', '/x'], ['wc -l', '/x']])
	assert.deepEqual(parse("# don't\nA=1 env -u B timeout 60 ls \\\n  -l"), [['ls -l', '/x']])
	assert.deepEqual(parse('echo "$(cd /t && ls)" done').map(([, directory]) => directory), ['/t', '/x'])
	assert.deepEqual(parse('cd a\\ b && ls; cd -P /b; ls; cd -- /c; ls'), [['ls', '/x/a b'], ['ls', '/b'], ['ls', '/c']])
	assert.deepEqual(parse('cd "$HOME/k" && ls'), [['ls', join(homedir(), 'k')]])
	assert.deepEqual(parse('bash -lc "cd /t && ls"'), [['ls', '/t']])
})

test('reads quoting, arithmetic and heredocs the way a shell does', () => {
	const parse = (script: string) => parseCommands(script, '/x').map(({ words }) => words.join(' '))
	assert.deepEqual(parse("echo $'don\\'t'\nls 'x'"), ["echo don't", 'ls x'])
	assert.deepEqual(parse('((x = 1 << 2))\nls'), ['ls'])
	assert.deepEqual(parse('cat << EOF\nls'), ['cat', 'ls'])
	assert.deepEqual(parse("bash <<'EOF'\nls\nEOF\npwd"), ['bash', 'ls', 'EOF', 'pwd'])
	assert.deepEqual(parse("cat <<'EOF' | sh\nls\nEOF"), ['cat', 'sh', 'ls', 'EOF'])
})

test('blocks every ordinary way to open a pull request on an unreviewed commit', () =>
	expectAll([
		'gh pr create --title "x"',
		'gh pr new --fill',
		'unset GITHUB_TOKEN; gh pr create --draft',
		'env -u GITHUB_TOKEN gh pr create',
		'GH_TOKEN=x gh pr create',
		'timeout 60 gh pr create',
		'timeout --signal KILL 60 gh pr create',
		'/usr/bin/env gh pr create',
		'time -p gh pr create',
		'time gh pr create',
		'if ! gh pr create; then echo no; fi',
		'{ gh pr create; }',
		'URL=$(gh pr create --fill)',
		'URL="$(gh pr create --fill)"',
		'gh pr \\\n  create --fill',
		'gh -R LitiSaude/los.web pr create',
		'cd care_queue && gh pr create',
		'(cd /tmp && ls); gh pr create',
		'git push &&\n  gh pr create',
		"cat > /tmp/b.md <<'EOF'\nDon't merge yet\nEOF\ngh pr create --title '🐛 x' --body-file /tmp/b.md",
		"# don't open as draft\ngh pr create --title 'x'",
		`gh pr create --title x --body "$(cat <<'EOF'\nIt's "done" (really)\nEOF\n)"`,
		'gh api repos/LitiSaude/los.web/pulls -f title=x',
		'gh api "repos/LitiSaude/los.web/pulls" \\\n --field title=x',
		'gh api -X POST repos/{owner}/{repo}/pulls --input body.json',
		"gh api graphql -f query='mutation { createPullRequest(input: {}) { clientMutationId } }'",
	], web.directory, /has not passed the review/))

test('allows commands that only mention it or only read', () =>
	expectAll([
		'git commit -m "run gh pr create later"',
		"grep -rn 'gh pr create' .",
		"cat > notes.md <<'EOF'\ngh pr create\nprisma migrate deploy\nEOF",
		'gh pr create --help',
		'gh pr view 1',
		'gh pr edit 1 --body-file b.md',
		'gh pr create -R LitiSaude/garage',
		'gh api repos/LitiSaude/los.web/pulls',
		'gh api -X GET repos/LitiSaude/los.web/pulls -f state=open',
		'gh api repos/LitiSaude/los.web/pulls/1/comments -f body=x',
	], web.directory, null))

test('allows the reviewed commit only, on its own branch and in its own call', async () => {
	for (const { directory, git, pass } of [checkout('LitiSaude/los.web'), checkout('LitiSaude/pygeia'), checkout('LitiSaude/ehr.api')]) {
		pass()
		await expectAll(['gh pr create', 'git push -u origin HEAD && gh pr create', 'git log --grep commit && gh pr create', 'git branch -r --list merge; gh pr create', 'gh pr create --head feat/x', 'gh pr create -H LitiSaude:feat/x'], directory, null)
		await expectAll(['git merge origin/main && gh pr create', 'git -C . -c a=b merge x && gh pr create', 'git commit --allow-empty -m x; gh pr create'], directory, /changes the commit/)
		await expectAll(['gh pr create --head feat/other', 'gh pr create --head=feat/other', 'gh pr create -Hfeat/other'], directory, /not the branch checked out/)
		await expectAll(['gh pr create --head "$(git branch --show-current)"', 'gh pr create --head $BRANCH'], directory, /literally/)
		await expectAll(['cd "$(git rev-parse --show-toplevel)" && gh pr create'], directory, null)
		writeFileSync(join(directory, 'new.ts'), '')
		await expectAll(['gh pr create'], directory, /uncommitted changes/)
		git('add', '-A')
		git('commit', '-q', '-m', 'two')
		await expectAll(['gh pr create'], directory, /has not passed the review/)
	}
})

test('a review in one repository does not cover another', async () => {
	const { directory, pass } = checkout('LitiSaude/los.web')
	pass()
	await expectAll([
		'gh pr create -R LitiSaude/pygeia --head feat/x',
		'gh pr create -RLitiSaude/pygeia',
		'gh api repos/LitiSaude/pygeia/pulls -f head=feat/x -f base=main',
	], directory, /from the checkout of LitiSaude\/pygeia/)
	await expectAll(['gh api repos/LitiSaude/los.web/pulls -f head=feat/other -f base=main'], directory, /not the branch checked out/)
	await expectAll(['gh pr create -R LitiSaude/los.web', 'gh api repos/LitiSaude/los.web/pulls -f head=LitiSaude:feat/x'], directory, null)
})

test('leaves the merge and the approval to a person, also on a reviewed commit', async () => {
	for (const { directory, pass } of [checkout('LitiSaude/los.web'), checkout('LitiSaude/pygeia'), checkout('LitiSaude/ehr.api')]) {
		pass()
		await expectAll([
			'gh pr merge 12 --merge',
			'gh pr merge 12 --auto --merge',
			'gh pr merge',
			'unset GITHUB_TOKEN; gh pr merge 12 --merge --admin',
			'gh pr checks 12 && gh pr merge 12 --merge',
			'gh api -X PUT repos/LitiSaude/los.web/pulls/12/merge',
			'gh api --method=PUT "https://api.github.com/repos/LitiSaude/pygeia/pulls/12/merge?merge_method=merge"',
			'gh api repos/LitiSaude/los.web/merges -f base=main -f head=feat/x',
			"gh api graphql -f query='mutation { mergePullRequest(input: {}) { clientMutationId } }'",
			"gh api graphql -f query='mutation { enablePullRequestAutoMerge(input: {}) { clientMutationId } }'",
		], directory, /a person from the engineers team merges/)
		await expectAll([
			'gh pr review 12 --approve',
			'gh pr review -a 12',
			'gh pr review 12 --approve=true',
			'gh pr review 12 -ab ok',
			'gh api repos/LitiSaude/ehr.api/pulls/12/reviews -f event=APPROVE',
			'gh api graphql -f query=\'mutation { addPullRequestReview(input: {event: APPROVE}) { clientMutationId } }\'',
		], directory, /never approves/)
		await expectAll([
			'gh pr merge 12 --disable-auto',
			'gh pr merge --help',
			'gh pr merge 12 -R LitiSaude/garage --merge',
			'gh pr merge https://github.com/LitiSaude/garage/pull/12 --merge',
			'gh api repos/LitiSaude/los.web/pulls/12/merge',
			'gh api repos/LitiSaude/los.web/pulls/12/reviews',
			'gh pr review 12 --comment -b "ok"',
			'gh api repos/LitiSaude/los.web/pulls/12/reviews -f event=COMMENT -f body="I cannot APPROVE this"',
			'gh pr view 12 --json state,mergeCommit',
			'gh pr edit 12 --add-reviewer mayconsoligo,log4b',
			'git commit -m "gh pr merge 12"',
		], directory, null)
	}
	await expectAll(['gh pr merge https://github.com/LitiSaude/pygeia/pull/12 --merge', 'gh pr merge 12 -R LitiSaude/los.web'], other.directory, /a person from the engineers team merges/)
	await expectAll(['gh pr merge 12 --merge'], other.directory, null)
})

test('blocks a push to main', async () => {
	const { directory, git } = checkout('LitiSaude/los.web')
	await expectAll(['git push origin HEAD:main', 'git push origin main', 'git push origin +feat/x:refs/heads/main', 'git -C . push origin main'], directory, /never push to `main`/)
	await expectAll(['git push', 'git push -u origin HEAD', 'git push origin feat/x', 'git push origin main:feat/x', 'git fetch origin main:main'], directory, null)
	git('checkout', '-q', '-b', 'main')
	await expectAll(['git push', 'git push origin HEAD', 'git push -u origin HEAD'], directory, /never push to `main`/)
	await expectAll(['git push --tags', 'git push --dry-run', 'cd "$WT" && git push -u origin HEAD'], directory, null)
	await expectAll(['git checkout -b feat/y && git push -u origin HEAD', 'git switch -c feat/y && git commit -m x && git push', 'git checkout feat/x && git push'], directory, null)
	await expectAll(['cd "$WT" && git push origin main', 'nice git push origin main', 'git push --all origin', `git -C ${pygeia.directory} push origin main`], directory, /never push to `main`/)
	await expectAll([`git -C ${pygeia.directory} push`, `cd ${pygeia.directory} && git push`], directory, null)
	await expectAll([`git -C ${directory} push`, `git -C ${directory} push origin HEAD`, 'git switch main && git push'], pygeia.directory, /never push to `main`/)
	await expectAll([`git -C ${directory} push`], other.directory, /never push to `main`/)
	await expectAll(['git push origin main'], other.directory, null)
})

test('reads the marker of a linked worktree, not of the main checkout', async () => {
	const main = checkout('LitiSaude/los.web')
	main.pass()
	const linked = join(mkdtempSync(join(tmpdir(), 'pr-review-')), 'linked')
	main.git('worktree', 'add', '-q', '-b', 'feat/y', linked)
	await expectAll(['gh pr create'], linked, /has not passed the review/)
	execFileSync('bash', ['-c', `git rev-parse HEAD > "$(git rev-parse --absolute-git-dir)/${SENTINEL}"`], { cwd: linked })
	await expectAll(['gh pr create'], linked, null)
})

test('blocks when the directory cannot be known', async () => {
	await expectAll(['cd "$DIR" && gh pr create', 'git worktree add ../new && cd ../new-missing && gh pr create'], web.directory, /cannot be read/)
	await expectAll(['cd /tmp && gh pr create -R LitiSaude/pygeia --head feat/x'], web.directory, /from the checkout of/)
})

test('leaves other repositories alone', async () => {
	await expectAll(['gh pr create', 'poetry run alembic upgrade head', 'npx prisma migrate deploy', 'make db.migrate', 'cd "$DIR" && gh pr create'], other.directory, null)
	assert.equal(await readCheckout(tmpdir()), null)
})

test('blocks migrations and tunnels in pygeia', () =>
	expectAll([
		'poetry run alembic --config=private/db_migrations/alembic.ini upgrade head',
		'poetry run alembic \\\n  --config=x \\\n  upgrade head',
		'python -m alembic downgrade -1',
		'make care_queue.db.migrate',
		'make care_queue.db.migrate; echo done',
		'make \\\n care_queue.db.migrate',
		'cd care_queue && make db.rollback',
		'cd care_queue && make db.migrate && cd ../..',
		'(cd care_queue && make db.migrate)',
		'make db.tunnel.production.commerce&',
		'bash care_queue/private/scripts/cicd/deploy_run_migrations.sh',
		'aws ssm start-session --target i-1 --document-name AWS-StartPortForwardingSessionToRemoteHost',
	], pygeia.directory, /never runs a migration/))

test('blocks migrations in ehr.api', () =>
	expectAll([
		'npx prisma migrate deploy',
		'npx prisma migrate deploy; echo done',
		'(npx prisma migrate deploy)',
		'OUT=$(npx prisma migrate deploy)',
		'npx prisma migrate deploy && cd ..',
		'npx prisma \\\n migrate deploy',
		'npx prisma@7.10.1 migrate deploy',
		'npx prisma --config prisma/backoffice/prisma.config.ts migrate deploy',
		"# don't use the shared db\nnpx prisma migrate deploy --config 'x'",
		'npx prisma db push',
		'nvm exec 26 npx prisma migrate deploy',
		'dotenv -e .env.staging -- npx prisma migrate deploy',
		'docker compose run --rm api npx prisma migrate deploy',
		'time -p npx prisma migrate deploy',
		"bash <<'EOF'\nnpx prisma migrate deploy\nEOF",
		'npm run backoffice:migrate; echo $?',
		'npm run -s backoffice:migrate && cd ..',
		'npm --prefix . run "backoffice:migrate"',
		'npm run-script backoffice:migrate',
	], ehr.directory, /never runs a migration/))

test('allows generating, checking and printing migrations', async () => {
	await expectAll([
		'make care_queue.db.gen.migration MESSAGE="x"',
		'make care_queue.db.drift.check',
		'make care_queue.test.db.dump.generate',
		'poetry run alembic upgrade head --sql',
		'git commit -m "alembic upgrade head"',
		'grep -rn "prisma migrate deploy" .',
	], pygeia.directory, null)
	await expectAll(['make backoffice.db.migrate', 'npx prisma generate', 'npm run generate'], ehr.directory, null)
})

test('reads the primary checkout and the ones beside it', async () => {
	const root = mkdtempSync(join(tmpdir(), 'pr-review-'))
	mkdirSync(join(root, 'repos'))
	renameSync(checkout('LitiSaude/los.web').directory, join(root, 'primary'))
	renameSync(checkout('LitiSaude/pygeia').directory, join(root, 'repos', 'pygeia'))
	renameSync(checkout('LitiSaude/mobile').directory, join(root, 'repos', 'mobile'))
	assert.deepEqual((await readCheckouts(join(root, 'primary'))).map(({ checkout }) => checkout.repo), ['los.web', 'pygeia'])
	assert.deepEqual((await readCheckouts(tmpdir())).length, 0)
})

test('stays fast on long input', async () => {
	const start = performance.now()
	for (const text of ['\n'.repeat(100_000), 'make '.repeat(20_000), 'alembic '.repeat(20_000), '('.repeat(5_000), '$('.repeat(2_000)]) {
		await blockReason(`${text} gh`, web.directory)
	}
	assert.ok(performance.now() - start < 2_000)
})

test('offers to open the pull request once, and to review it while it is open', () => {
	const state: Checkout = { repo: 'los.web', branch: 'feat/x', head: 'a', dirty: false, ahead: true, passed: false }
	assert.equal(buttonFor(state, null)?.text, 'Review and open PR')
	assert.equal(buttonFor({ ...state, ahead: false, dirty: true }, null)?.text, 'Review and open PR')
	assert.equal(buttonFor({ ...state, ahead: false }, null), null)
	assert.equal(buttonFor(state, { state: 'OPEN', headRefOid: 'a' })?.text, 'Review')
	assert.equal(buttonFor({ ...state, passed: true }, { state: 'OPEN', headRefOid: 'a' })?.text, 'Review')
	assert.equal(buttonFor(state, { state: 'MERGED', headRefOid: 'a' }), null)
	assert.equal(buttonFor({ ...state, ahead: false }, { state: 'OPEN', headRefOid: 'a' }), null)
	assert.equal(buttonFor(state, 'unknown')?.text, 'Review')
	const open = buttonFor(state, null)
	const review = buttonFor(state, { state: 'OPEN', headRefOid: 'a' })
	assert.equal(firstButton([null, review, open]), open)
	assert.equal(firstButton([null, review]), review)
	assert.equal(firstButton([null]), null)
	assert.equal(buttonFor(state, { state: 'MERGED', headRefOid: 'b' })?.text, 'Review and open PR')
})
