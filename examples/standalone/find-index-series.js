import { remote } from 'webdriverio'

/**
 * fork-only proof for webdriverio/webdriverio#16645:
 * $$().findIndexSeries() with a real headless Chrome
 */
const browser = await remote({
    capabilities: {
        browserName: 'chrome',
        'goog:chromeOptions': { args: ['--headless=new', '--no-sandbox'] }
    }
})

try {
    await browser.url('data:text/html,<ul><li>a</li><li>b</li><li>c</li></ul>')
    const items = browser.$$('li')
    const found = await items.findIndexSeries(async (el) => (await el.getText()) === 'b')
    const notFound = await items.findIndexSeries(async () => false)
    console.log(`findIndexSeries match: ${found}`)
    console.log(`findIndexSeries no match: ${notFound}`)
    await browser.deleteSession()
} catch (err) {
    console.log(`Something went wrong: ${err.stack}`)
    await browser.deleteSession()
    process.exit(1)
}
