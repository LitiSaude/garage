import type { PluginAPI, QuickAction } from '@ampcode/plugin'

import { blockReason, readCheckout } from './gate.ts'

export default async function (amp: PluginAPI) {
	const root = () =>
		amp.system.workspaceRoot ? amp.helpers.filePathFromURI(amp.system.workspaceRoot) : process.cwd()
	const buttons = new Map<string, QuickAction>()

	amp.on('tool.call', async (event) => {
		const shell = amp.helpers.shellCommandFromToolCall(event)
		const message = shell && (await blockReason(shell.command, shell.dir ?? root()))
		return message ? { action: 'reject-and-continue', message } : { action: 'allow' }
	})

	amp.on('changes.prompt', async (event) => {
		if (event.workflow !== 'ship' || !(await readCheckout(root()))) return
		return { append: 'Before opening the pull request, load the pr-review:pr-review skill and follow it to the end.' }
	})

	amp.on('agent.end', async (event, ctx) => {
		buttons.get(ctx.thread.id)?.unsubscribe()
		buttons.delete(ctx.thread.id)
		if (event.status !== 'done') return
		const checkout = await readCheckout(root())
		if (!checkout || checkout.passed || !(checkout.dirty || checkout.ahead)) return
		buttons.set(
			ctx.thread.id,
			ctx.thread.createQuickAction({
				text: 'Review and open PR',
				icon: 'git-pull-request',
				action: 'send-message',
				args: { message: 'Run the pr-review skill on every repository changed in this thread.' },
			}),
		)
	})

	await amp.registerSkill({ path: 'skills/pr-review' })
}
