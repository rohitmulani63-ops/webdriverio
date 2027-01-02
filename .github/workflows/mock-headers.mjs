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
    // the names of one header in one event, for example "Content-Type + content-type (same value)"
    const names = (headers, wanted) => {
        const found = headers.filter(({ name }) => name.toLowerCase() === wanted)
        const values = new Set(found.map(({ value }) => value.value))
        return (found.map(({ name }) => name).join(' + ') || 'none') + (found.length > 1 ? ` (${values.size === 1 ? 'same value' : 'different values'})` : '')
    }
    const seen = { before: new Set(), started: new Set(), response: new Set() }
    const isCheck = ({ request }) => /\/(request|response)-/.test(request.url)
    browser.on('network.beforeRequestSent', (event) => isCheck(event) && seen.before.add(names(event.request.headers, 'content-type')))
    browser.on('network.responseStarted', (event) => {
        if (isCheck(event)) {
            seen.started.add(names(event.request.headers, 'content-type'))
            seen.response.add(names(event.response.headers, 'cache-control'))
        }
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

    // two mocks for one URL: the older one has a filter that only the new code matches
    const older = await browser.mock('*/two-mocks', { responseHeaders: { 'Cache-Control': 'no-cache' } })
    older.respond('older')
    const newer = await browser.mock('*/two-mocks')
    newer.respond('newer')
    result['two-mocks'] = await browser.execute(async (url) => (await fetch(url)).text(), `${origin}/two-mocks`)
    console.log(`two-mocks: ${result['two-mocks']}`)
    await older.restore()
    await newer.restore()

    const protocol = await browser.execute(() => performance.getEntriesByType('navigation')[0].nextHopProtocol)
    console.log(`${protocol === 'h2' ? 'ok' : 'FAIL'}: protocol of the page: ${protocol}`)
    failed ||= protocol !== 'h2'
    console.log(`request header, beforeRequestSent: ${[...seen.before].join(', ')}`)
    console.log(`request header, responseStarted: ${[...seen.started].join(', ')}`)
    const isLowercase = [...seen.response].join() === 'cache-control'
    console.log(`${isLowercase ? 'ok' : 'FAIL'}: response header, responseStarted: ${[...seen.response].join(', ')}`)
    failed ||= !isLowercase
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
// Chrome shows no difference between old and new code here, the unit tests cover the request side
expect(result['request-capitals'] === 'mocked' && result['request-lowercase'] === 'mocked', 'both request filters match, in old and new code')
if (code === 'new') {
    expect(result['response-capitals'] === 'mocked', 'a response filter with capitals matches')
    expect(result['two-mocks'] === 'older', 'two mocks: the older one, whose filter matches now, answers')
} else {
    expect(result['response-capitals'] === 'server', 'old code: a response filter with capitals does not match')
    expect(result['two-mocks'] === 'newer', 'old code, two mocks: the newer one answers')
}
process.exit(failed ? 1 : 0)
