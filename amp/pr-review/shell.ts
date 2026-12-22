import { homedir } from 'node:os'
import { resolve } from 'node:path'

/** One simple command, with the directory it runs in, or null when only a shell could tell. */
export type Command = { words: string[]; directory: string | null }

const KEYWORDS = new Set(['if', 'then', 'elif', 'else', 'while', 'until', 'do', '!', '{', 'time', 'command', 'exec', 'nohup', 'nice'])
const ASSIGNMENT = /^\w+\+?=/
/** Stands for text only a shell can expand. */
export const UNKNOWN = '\0'
const SHELL = /^(?:.*\/)?(?:ba|z|da)?sh$/
const TOP_LEVEL = '$(git rev-parse --show-toplevel)'

/** Drops what may come before the program: keywords, assignments, `env`, `sudo` and `timeout`. */
function stripPrefix(words: string[]): string[] {
	let rest = words
	for (;;) {
		const [first] = rest
		if (first === undefined) return rest
		const program = first.replace(/^.*\//, '')
		if (first === 'time' && rest[1] === '-p') rest = rest.slice(2)
		else if (KEYWORDS.has(first) || ASSIGNMENT.test(first)) rest = rest.slice(1)
		else if (program === 'env' || program === 'sudo' || program === 'timeout') {
			let next = 1
			while (rest[next]?.startsWith('-')) next += /^(?:-[uCskS]|--(?:signal|kill-after|unset|chdir|user))$/.test(rest[next]!) ? 2 : 1
			rest = rest.slice(program === 'timeout' ? next + 1 : next)
		} else return rest
	}
}

/** Splits a shell script into its simple commands. Quoted text, comments and heredocs are not commands, unless a shell reads them. */
export function parseCommands(script: string, base: string | null): Command[] {
	const commands: Command[] = []
	let position = 0

	function parse(start: string | null, closing: ')' | '`' | null) {
		let directory = start
		const outer: (string | null)[] = []
		const heredocs: { delimiter: string; tabs: boolean }[] = []
		let words: string[] = []
		let word: string | null = null
		let shellOnLine = false
		let redirect: 'target' | 'heredoc' | 'heredoc-tabs' | null = null

		const add = (text: string) => { word = (word ?? '') + text }
		const endWord = () => {
			if (word === null) return
			if (redirect === null) words.push(word)
			else if (redirect !== 'target') heredocs.push({ delimiter: word, tabs: redirect === 'heredoc-tabs' })
			word = null
			redirect = null
		}
		const endCommand = () => {
			endWord()
			const command = stripPrefix(words)
			words = []
			redirect = null
			const [program, ...args] = command
			if (program === undefined) return
			if (SHELL.test(program)) shellOnLine = true
			if (program === 'cd' || program === 'pushd') {
				const path = (args.find((arg) => !/^-[LPe@]+$/.test(arg) && arg !== '--') ?? '~').replace(/^\$(?:HOME|\{HOME\})(?=\/|$)/, '~')
				const known = !path.includes(UNKNOWN) && !/[$*?]/.test(path) && path !== '-'
				const absolute = /^[/~]/.test(path)
				directory = known && (absolute || directory !== null) ? resolve(directory ?? '/', path.replace(/^~(?=\/|$)/, homedir())) : null
			} else if (program === 'popd') directory = null
			else if (SHELL.test(program) && args.some((arg) => /^-\w*c$/.test(arg))) {
				const inner = args[args.findIndex((arg) => /^-\w*c$/.test(arg)) + 1]
				if (inner) commands.push(...parseCommands(inner, directory))
			} else if (program === 'eval') commands.push(...parseCommands(args.join(' '), directory))
			else commands.push({ words: command, directory })
		}
		const substitution = (length: number, end: ')' | '`') => {
			position += length
			parse(directory, end)
			add(UNKNOWN)
		}
		const skipHeredocs = () => {
			for (const { delimiter, tabs } of heredocs.splice(0)) {
				const start = position
				let closed = false
				while (!closed && position < script.length) {
					const end = script.indexOf('\n', position)
					const line = script.slice(position, end < 0 ? script.length : end)
					position = end < 0 ? script.length : end + 1
					closed = (tabs ? line.replace(/^\t+/, '') : line) === delimiter
				}
				if (closed && shellOnLine) commands.push(...parseCommands(script.slice(start, position), directory))
				// Never closed, so it was not a heredoc: read the text as commands instead of dropping it.
				if (!closed) position = start
			}
			shellOnLine = false
		}

		while (position < script.length) {
			const character = script[position]!
			const next = script[position + 1]
			if (character === closing && outer.length === 0) { position++; break }
			if (character === '\\') {
				if (next !== '\n' && next !== undefined) add(next)
				position += 2
			} else if (character === '$' && next === "'") {
				position += 2
				add('')
				while (position < script.length && script[position] !== "'") {
					if (script[position] === '\\') position++
					add(script[position] ?? '')
					position++
				}
				position++
			} else if (character === "'") {
				const end = script.indexOf("'", position + 1)
				add(script.slice(position + 1, end < 0 ? script.length : end))
				position = end < 0 ? script.length : end + 1
			} else if (character === '"') {
				add('')
				position++
				while (position < script.length && script[position] !== '"') {
					const inside = script[position]!
					const following = script[position + 1]
					if (inside === '\\' && following !== undefined && '"\\$`\n'.includes(following)) {
						if (following !== '\n') add(following)
						position += 2
					} else if (script.startsWith(TOP_LEVEL, position)) { add('.'); position += TOP_LEVEL.length }
					else if (inside === '$' && following === '(') substitution(2, ')')
					else if (inside === '`') substitution(1, '`')
					else { add(inside); position++ }
				}
				position++
			} else if (script.startsWith(TOP_LEVEL, position)) { add('.'); position += TOP_LEVEL.length }
			else if (character === '$' && next === '(') substitution(2, ')')
			else if (character === '`') substitution(1, '`')
			else if (character === '#' && word === null) {
				const end = script.indexOf('\n', position)
				position = end < 0 ? script.length : end
			} else if (character === '<' || character === '>' || (character === '&' && next === '>')) {
				if (word !== null && /^\d+$/.test(word)) word = null
				endWord()
				const operator = /^(?:<<<|<<-|<<|<&|<>|>>|>&|>\||&>>|&>|<|>)/.exec(script.slice(position, position + 3))![0]
				redirect = operator === '<<' ? 'heredoc' : operator === '<<-' ? 'heredoc-tabs' : 'target'
				position += operator.length
			} else if (character === '(' && next === '(' && word === null && words.length === 0 && script.indexOf('))', position) > 0) {
				position = script.indexOf('))', position) + 2
			} else if (character === '(') { endCommand(); outer.push(directory); position++ }
			else if (character === ')') { endCommand(); if (outer.length > 0) directory = outer.pop()!; position++ }
			else if (character === '\n') { endCommand(); position++; skipHeredocs() }
			else if (character === ';' || character === '&' || character === '|') { endCommand(); position++ }
			else if (/\s/.test(character)) { endWord(); position++ }
			else { add(character); position++ }
		}
		endCommand()
	}

	while (position < script.length) parse(base, null)
	return commands
}
