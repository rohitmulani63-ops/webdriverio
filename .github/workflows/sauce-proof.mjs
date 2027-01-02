// fork-only proof: the real testrunner with the real Jasmine and Mocha adapters and the real Sauce
// service. Only the driver is the repo's own mock, and the calls to Sauce Labs are caught, nothing is sent.
// Runs as tests/sauce-proof.mjs. usage: node sauce-proof.mjs <new|old>
import { readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { Launcher } from '@wdio/cli'

const code = process.argv[2]
if (code !== 'new' && code !== 'old') {
    throw new Error('first argument: new or old')
}
const here = path.dirname(fileURLToPath(import.meta.url))
const out = path.join(process.env.RUNNER_TEMP, 'sauce-proof')
process.env.WDIO_UNIT_TESTS = '1'

// it never ends with an open question
setTimeout(() => {
    console.log('FAIL: no result after 90 seconds')
    process.exit(1)
}, 90_000).unref()

writeFileSync(path.join(here, 'sauce-proof.spec.js'), `
describe('outer', () => {
    it('inner', async () => {
        expect(1).toBe(1)
    })
})
`)
writeFileSync(path.join(here, 'sauce-proof.conf.js'), `
import { appendFileSync } from 'node:fs'
import SauceService from '../packages/wdio-sauce-service/build/index.js'

class CaughtSauceService extends SauceService {
    constructor (...args) {
        super(...args)
        this._api = {
            createTestRunsV1: async (body) => appendFileSync(process.env.PROOF_FILE, JSON.stringify(body) + '\\n'),
            updateJob: async () => {},
            uploadJobAssets: async () => {}
        }
    }
    // without user and key the service would switch itself off
    beforeSession (config, caps, specs, cid) {
        this._cid = cid
    }
    async setAnnotation () {}
}

export const config = {
    specs: ['./sauce-proof.spec.js'],
    capabilities: [{
        browserName: 'chrome',
        'sauce:options': { build: 'proof build', tags: ['proof tag'] }
    }],
    logLevel: 'error',
    reporters: [],
    services: ['webdriver-mock', [CaughtSauceService, {}]]
}
`)

let failed = false
const expect = (actual, wanted, text) => {
    const ok = JSON.stringify(actual) === JSON.stringify(wanted)
    console.log(`${ok ? 'ok' : 'FAIL'}: ${text}: ${JSON.stringify(actual)}${ok ? '' : `, wanted ${JSON.stringify(wanted)}`}`)
    failed ||= !ok
}

const isNew = code === 'new'
const branch = process.env.GITHUB_REF_NAME
// this workflow runs on a push, so this is how GitHub really sets it
expect(process.env.GITHUB_HEAD_REF, '', 'GITHUB_HEAD_REF on a push')

for (const framework of ['jasmine', 'mocha']) {
    process.env.PROOF_FILE = `${out}-${framework}.jsonl`
    writeFileSync(process.env.PROOF_FILE, '')
    const exitCode = await new Launcher(path.join(here, 'sauce-proof.conf.js'), { framework }).run()
    expect(exitCode, 0, `${framework}, exit code of the testrunner`)

    const bodies = readFileSync(process.env.PROOF_FILE, 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line))
    expect(bodies.map((body) => body.test_runs.length), [1], `${framework}, calls with their number of test runs`)
    const run = bodies[0]?.test_runs[0] ?? {}
    const jasmineName = isNew ? 'outer inner' : 'undefined - undefined'
    expect(run.name, framework === 'jasmine' ? jasmineName : 'outer - inner', `${framework}, name`)
    expect(run.build_name, isNew ? 'proof build' : '', `${framework}, build`)
    expect(run.tags ?? null, isNew ? ['proof tag'] : null, `${framework}, tags`)
    expect(run.ci?.branch, isNew ? branch : '', `${framework}, branch`)
    expect(run.ci?.ref_name, isNew ? branch : '', `${framework}, ref name`)
    expect(run.status, 'passed', `${framework}, status`)
}
process.exit(failed ? 1 : 0)
