// Fork-only check. WebdriverIO talks to a small local server, and the server hands
// each `mobile:` call to `executeMethod` of the real Appium driver class. The driver
// commands themselves are replaced by recorders, so no device is involved.
import http from 'node:http'
import path from 'node:path'
import { createRequire } from 'node:module'
import { pathToFileURL } from 'node:url'

const [wdioEntry, driversDir, expected] = process.argv.slice(2)
const { remote } = await import(pathToFileURL(path.resolve(wdioEntry)).href)

const requireFromDrivers = createRequire(path.join(path.resolve(driversDir), 'package.json'))
const load = async (name) => {
    try {
        // the packages only export their entry for `import`, so go through package.json
        const dir = path.dirname(requireFromDrivers.resolve(`${name}/package.json`))
        return (await import(pathToFileURL(path.join(dir, 'build/lib/index.js')).href)).default
    } catch (err) {
        console.log(`FAIL: could not load ${name} (${err.code ?? err.name})`)
        process.exit(1)
    }
}

const drivers = {
    Android: { automationName: 'UiAutomator2', Driver: await load('appium-uiautomator2-driver') },
    iOS: { automationName: 'XCUITest', Driver: await load('appium-xcuitest-driver') }
}

let received

function callDriver(Driver, script, args) {
    const spec = Driver.executeMethodMap[script]
    const driver = Object.create(Driver.prototype)
    if (spec) {
        const names = [...(spec.params?.required ?? []), ...(spec.params?.optional ?? [])]
        driver[spec.command] = async (...values) => {
            received = Object.fromEntries(names.map((name, i) => [name, values[i]]).filter(([, value]) => value !== undefined))
            return null
        }
    }
    return driver.executeMethod(script, args)
}

async function startServer(platformName) {
    const { automationName, Driver } = drivers[platformName]
    const server = http.createServer(async (req, res) => {
        let body = ''
        for await (const chunk of req) {
            body += chunk
        }
        const reply = (status, value) => {
            res.writeHead(status, { 'content-type': 'application/json' })
            res.end(JSON.stringify({ value }))
        }
        if (req.method === 'POST' && req.url === '/session') {
            return reply(200, {
                sessionId: 'check',
                capabilities: { platformName, 'appium:automationName': automationName, 'appium:deviceName': 'check' }
            })
        }
        if (req.method === 'POST' && req.url.endsWith('/execute/sync')) {
            const { script, args } = JSON.parse(body)
            if (script.startsWith('mobile:')) {
                try {
                    return reply(200, await callDriver(Driver, script, args))
                } catch (err) {
                    return reply(500, { error: 'unknown error', message: String(err.message).split('\n')[0].slice(0, 120), stacktrace: '' })
                }
            }
        }
        return reply(200, null)
    })
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
    return server
}

const checks = [
    // the five commands
    ['toggleEnrollTouchId(false)', 'iOS', (b) => b.toggleEnrollTouchId(false), { isEnabled: false }],
    ['unlock with a PIN', 'Android', (b) => b.unlock({ strategy: 'uiautomator', unlockType: 'pin', unlockKey: '1234', timeoutMs: 5000 }), { key: '1234', type: 'pin', strategy: 'uiautomator', timeoutMs: 5000 }],
    ['gsmSignal(4)', 'Android', (b) => b.gsmSignal(4), { strength: 4 }],
    ["toggleNetworkSpeed('lte')", 'Android', (b) => b.toggleNetworkSpeed('lte'), { speed: 'lte' }],
    ["powerAC('on')", 'Android', (b) => b.powerAC('on'), { state: 'on' }],
    // these have to work with the old and the new code
    ['toggleEnrollTouchId()', 'iOS', (b) => b.toggleEnrollTouchId(), {}],
    ['unlock() on iOS', 'iOS', (b) => b.unlock(), {}],
    ['unlock() on Android', 'Android', (b) => b.unlock(), {}],
    ['unlock with the names of the driver', 'Android', (b) => b.unlock({ key: '1234', type: 'pin' }), { key: '1234', type: 'pin' }],
    ['gsmVoice, a neighbour', 'Android', (b) => b.gsmVoice('on'), { state: 'on' }]
]
const BROKEN_BEFORE = 5

const sorted = (value) => JSON.stringify(Object.entries(value ?? {}).sort(([a], [b]) => a.localeCompare(b)))
const results = []

for (const platformName of Object.keys(drivers)) {
    const server = await startServer(platformName)
    const browser = await remote({
        hostname: '127.0.0.1',
        port: server.address().port,
        path: '/',
        logLevel: 'silent',
        connectionRetryCount: 0,
        capabilities: {
            platformName,
            'appium:automationName': drivers[platformName].automationName,
            'appium:deviceName': 'check',
            'wdio:enforceWebDriverClassic': true
        }
    })
    for (const [name, platform, run, want] of checks) {
        if (platform !== platformName) {
            continue
        }
        received = undefined
        let error
        await run(browser).catch((err) => { error = err })
        const pass = !error && received !== undefined && sorted(received) === sorted(want)
        results.push({ name, pass })
        console.log(`${pass ? 'ok  ' : 'BAD '} ${name}: ${error ? `refused, ${String(error.message).split('\n')[0].slice(0, 110)}` : `the driver got ${JSON.stringify(received)}`}`)
    }
    server.closeAllConnections()
    server.close()
}

const isFive = ({ name }) => checks.findIndex(([n]) => n === name) < BROKEN_BEFORE
const right = results.length === checks.length && results.every((result) => result.pass === (expected === 'new' || !isFive(result)))
console.log(right ? `pass: as expected for the ${expected} code` : `FAIL: not what the ${expected} code should do`)
process.exit(right ? 0 : 1)
