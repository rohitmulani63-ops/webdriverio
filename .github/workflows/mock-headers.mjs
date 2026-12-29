// fork-only proof: header filters of browser.mock() in a real headless Chrome, over HTTP/2.
// usage: node mock-headers.mjs <new|old> <key file> <certificate file>
import { readFileSync } from 'node:fs'
import http2 from 'node:http2'
import { remote } from 'webdriverio'

const [code, keyFile, certFile] = process.argv.slice(2)
if (code !== 'new' && code !== 'old') {
    throw new Error('first argument: new or old')
}

// the whole check takes a few seconds; never let a hanging browser hold the job
setTimeout(() => {
    console.log('FAIL: no result after 60 seconds')
    process.exit(1)
}, 60_000).unref()

const server = http2.createSecureServer({ key: readFileSync(keyFile), cert: readFileSync(certFile) }, (req, res) => {
    req.resume()
    if (req.url === '/') {
        res.writeHead(200, { 'Content-Type': 'text/html' })
        return res.end('<title>proof</title>')
    }
    res.writeHead(200, { 'Content-Type': 'text/plain', 'Cache-Control': 'no-cache' })
    res.end('server')
})
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
const origin = `https://127.0.0.1:${server.address().port}`

const browser = await remote({
    logLevel: 'error',
    capabilities: {
        browserName: 'chrome',
        acceptInsecureCerts: true,
        'goog:chromeOptions': { args: ['--headless=new', '--no-sandbox'] }
    }
})

const filters = {
    'response-capitals': { responseHeaders: { 'Cache-Control': 'no-cache' } },
    'response-lowercase': { responseHeaders: { 'cache-control': 'no-cache' } },
    'response-other-value': { responseHeaders: { 'Cache-Control': 'no-store' } },
    'request-capitals': { requestHeaders: { 'Content-Type': 'application/json' } },
    'request-lowercase': { requestHeaders: { 'content-type': 'application/json' } },
    'request-other-value': { requestHeaders: { 'Content-Type': 'text/css' } }
}
const result = {}
let failed = false

try {
    await browser.url(`${origin}/`)
    const seen = { request: new Set(), response: new Set() }
    browser.on('network.responseStarted', ({ request, response }) => {
        request.headers.forEach(({ name }) => /^content-type$/i.test(name) && seen.request.add(name))
        response.headers.forEach(({ name }) => /^cache-control$/i.test(name) && seen.response.add(name))
    })

    for (const [name, filter] of Object.entries(filters)) {
        const mock = await browser.mock(`*/${name}`, filter)
        mock.respond('mocked')
        result[name] = await browser.execute(async (url) => {
            const response = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' })
            return response.text()
        }, `${origin}/${name}`)
        console.log(`${name}: ${result[name]}`)
        await mock.restore()
    }

    const protocols = await browser.execute(() => [...new Set(performance.getEntriesByType('resource').map((entry) => entry.nextHopProtocol))])
    console.log(`protocol: ${protocols.join(', ')}`)
    console.log(`names as the browser reports them: request ${[...seen.request].join(', ')}; response ${[...seen.response].join(', ')}`)
} finally {
    await browser.deleteSession()
    server.close()
}

const expect = (ok, text) => {
    console.log(`${ok ? 'ok' : 'FAIL'}: ${text}`)
    failed ||= !ok
}
expect(result['response-lowercase'] === 'mocked', 'a response filter in the case of the browser matches')
expect(result['response-other-value'] === 'server', 'a response filter with another value does not match')
expect(result['request-other-value'] === 'server', 'a request filter with another value does not match')
if (code === 'new') {
    expect(result['response-capitals'] === 'mocked', 'a response filter with capitals matches')
    expect(result['request-capitals'] === 'mocked' && result['request-lowercase'] === 'mocked', 'both request filters match')
} else {
    expect(result['response-capitals'] === 'server', 'old code: a response filter with capitals does not match')
    expect(result['request-capitals'] === 'server' || result['request-lowercase'] === 'server', 'old code: the two request filters do not both match')
}
process.exit(failed ? 1 : 0)
