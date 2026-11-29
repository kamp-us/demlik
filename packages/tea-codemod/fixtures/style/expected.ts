import {Sub} from '@demlik/tea'

// Written with tabs, single quotes, no semicolons and no space inside braces.
export const keys = (d: string) => ({type: 'keys', data: d}) as const

export function start(ms: number, done: () => void): Sub.Dispose {
	const stop = Sub.timeout(ms, done)
	return stop
}
