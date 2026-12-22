import type { PluginAPI, PluginThread, QuickAction } from '@ampcode/plugin'

import { blockReason, buttonFor, firstButton, hasChanges, readCheckouts, readPullRequest } from './gate.ts'

export default async function (amp: PluginAPI) {
	const root = () =>
		amp.system.workspaceRoot ? amp.helpers.filePathFromURI(amp.system.workspaceRoot) : process.cwd()
	const buttons = new Map<string, QuickAction>()

	async function refreshButton(thread: PluginThread) {
		const checkouts = (await readCheckouts(root())).filter(({ checkout }) => hasChanges(checkout))
		const button = firstButton(
			await Promise.all(checkouts.map(async ({ checkout, directory }) => buttonFor(checkout, await readPullRequest(directory)))),
		)
		buttons.get(thread.id)?.unsubscribe()
		buttons.delete(thread.id)
		if (!button) return
		const { text, icon, message } = button
		buttons.set(thread.id, thread.createQuickAction({ text, icon, action: 'send-message', args: { message } }))
	}

	amp.on('tool.call', async (event) => {
		const shell = amp.helpers.shellCommandFromToolCall(event)
		const message =
			shell &&
			(await blockReason(shell.command, shell.dir ?? root()).catch(
				(error: unknown) => `Blocked: the state of the checkout could not be read (${String(error)}). Fix that and run the command again.`,
			))
		return message ? { action: 'reject-and-continue', message } : { action: 'allow' }
	})

	amp.on('changes.prompt', async (event) => {
		if (event.workflow !== 'ship' || (await readCheckouts(root())).length === 0) return
		return { append: 'Before opening the pull request, load the pr-review:pr-review skill and follow it to the end.' }
	})

	amp.on('session.start', (_event, ctx) => refreshButton(ctx.thread))
	amp.on('agent.end', async (_event, ctx) => refreshButton(ctx.thread))

	await amp.registerSkill({ path: 'skills/pr-review' })
}
