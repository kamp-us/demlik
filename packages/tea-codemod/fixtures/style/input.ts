import {fromTimeout, type Dispose} from '@demlik/tea'

// Written with tabs, single quotes, no semicolons and no space inside braces.
export const keys = (d: string) => ({type: 'keys', data: d}) as const

export function start(ms: number, done: () => void): Dispose {
	const stop = fromTimeout(ms, done)
	return stop
}
