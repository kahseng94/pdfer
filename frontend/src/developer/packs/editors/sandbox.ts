export const sandbox = () => new Worker(new URL('./sandbox.worker.ts', import.meta.url), { type: 'module' })
