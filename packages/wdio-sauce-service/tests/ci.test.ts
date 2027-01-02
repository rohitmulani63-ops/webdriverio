import { afterEach, beforeEach, expect, test, vi } from 'vitest'

beforeEach(() => {
    vi.resetModules()
    vi.stubEnv('GITHUB_ACTIONS', 'true')
})

afterEach(() => {
    vi.unstubAllEnvs()
})

test('should use the ref name on GitHub if no pull request started the workflow', async () => {
    vi.stubEnv('GITHUB_HEAD_REF', '')
    vi.stubEnv('GITHUB_REF_NAME', 'main')
    const { CI } = await import('../src/ci.js')
    expect(CI.refName).toBe('main')
})

test('should use the source branch of a pull request on GitHub', async () => {
    vi.stubEnv('GITHUB_HEAD_REF', 'my-branch')
    vi.stubEnv('GITHUB_REF_NAME', '123/merge')
    const { CI } = await import('../src/ci.js')
    expect(CI.refName).toBe('my-branch')
})
