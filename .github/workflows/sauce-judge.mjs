// fork-only: every named case needs its own expected status, a missing or skipped case is red.
// usage: node sauce-judge.mjs <new|old|changed> <vitest json report>
import { readFileSync } from 'node:fs'

const [code, file] = process.argv.slice(2)
const columns = { new: 0, old: 1, changed: 2 }
if (!(code in columns)) {
    throw new Error('first argument: new, old or changed')
}

// wanted status: new code, old code, new code without GITHUB_HEAD_REF
const cases = {
    'afterTest should collect testRun info': ['passed', 'passed', 'passed'],
    'afterTest should collect build and tags from sauce:options': ['passed', 'failed', 'passed'],
    'afterTest should collect the full name of a Jasmine test': ['passed', 'failed', 'passed'],
    'should use the ref name on GitHub if no pull request started the workflow': ['passed', 'failed', 'passed'],
    'should use the source branch of a pull request on GitHub': ['passed', 'passed', 'failed']
}

const results = JSON.parse(readFileSync(file, 'utf8')).testResults.flatMap((suite) => suite.assertionResults)
// only a failed assertion counts as "failed", any other error is a broken test
const statusOf = ({ status, failureMessages }) =>
    status === 'failed' && !failureMessages?.[0]?.startsWith('AssertionError') ? 'broken' : status

let bad = false
for (const [name, wanted] of Object.entries(cases)) {
    const found = results.filter(({ title }) => title === name).map(statusOf)
    const ok = found.length === 1 && found[0] === wanted[columns[code]]
    bad ||= !ok
    console.log(`${ok ? 'ok' : 'WRONG'}: ${found.join(' + ') || 'missing'}, wanted ${wanted[columns[code]]}: ${name}`)
}

const others = results.filter(({ title }) => !(title in cases))
const notPassed = others.filter(({ status }) => status !== 'passed')
notPassed.forEach((result) => console.log(`WRONG: ${statusOf(result)}: ${result.title}`))
console.log(`other tests of the package: ${others.length - notPassed.length} of ${others.length} passed`)
process.exit(bad || notPassed.length || others.length < 50 ? 1 : 0)
