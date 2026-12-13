// Link detection for the onLink option. Runs on the build output:
//   npm run build && node --test tests/*.test.js
const assert = require('node:assert/strict')
const test = require('node:test')
const { pickUploadLink, createLinkReporter, uploadLinkSelector } = require('../dist/uploadLink')

// The upload dialog's "Video link" field, as YouTube Studio renders it while
// the id is pending and once it is known (trimmed to the parts that matter).
const pendingDialog = `
<div class="video-url-fadeable style-scope ytcp-video-info">
  <span class="label style-scope ytcp-video-info">Video link</span>
  <span class="value style-scope ytcp-video-info"><a class="style-scope ytcp-video-info" target="_blank" href="https://youtu.be"></a></span>
</div>`
const readyDialog = `
<a class="ytcp-uploads-dialog" href="https://support.google.com/youtube/answer/57407">Learn more</a>
<div class="video-url-fadeable style-scope ytcp-video-info">
  <span class="label style-scope ytcp-video-info">Video link</span>
  <span class="value style-scope ytcp-video-info"><a class="style-scope ytcp-video-info" target="_blank" href="https://youtu.be/WJUxdQG0etc">https://youtu.be/WJUxdQG0etc</a></span>
</div>`

// What querySelectorAll(uploadLinkSelector) returns on such a fragment.
function hrefsMatchingSelector(html) {
    const prefixes = [...uploadLinkSelector.matchAll(/\[href\^="([^"]+)"\]/g)].map((m) => m[1])
    return [...html.matchAll(/href="([^"]*)"/g)].map((m) => m[1]).filter((h) => prefixes.some((p) => h.startsWith(p)))
}

test('the selector covers regular and Shorts links', () => {
    assert.match(uploadLinkSelector, /\[href\^="https:\/\/youtu\.be"\]/)
    assert.match(uploadLinkSelector, /\[href\^="https:\/\/youtube\.com\/shorts"\]/)
})

test('no link while the dialog still shows the bare base', () => {
    assert.deepEqual(hrefsMatchingSelector(pendingDialog), ['https://youtu.be'])
    assert.equal(pickUploadLink(hrefsMatchingSelector(pendingDialog)), null)
})

test('the link once the dialog shows the id', () => {
    assert.equal(pickUploadLink(hrefsMatchingSelector(readyDialog)), 'https://youtu.be/WJUxdQG0etc')
})

test('only complete links count', () => {
    assert.equal(pickUploadLink([]), null)
    assert.equal(pickUploadLink([null, undefined, '']), null)
    assert.equal(pickUploadLink(['https://youtu.be/']), null)
    assert.equal(pickUploadLink(['https://youtu.be/short']), null)
    assert.equal(pickUploadLink(['https://youtube.com/shorts']), null)
    assert.equal(pickUploadLink(['https://youtu.be/WJUxdQG0etcX']), null)
    assert.equal(pickUploadLink(['https://youtu.be', ' https://youtu.be/a_b-C1d2E3f ']), 'https://youtu.be/a_b-C1d2E3f')
    assert.equal(pickUploadLink(['https://youtube.com/shorts/a_b-C1d2E3f']), 'https://youtube.com/shorts/a_b-C1d2E3f')
    assert.equal(pickUploadLink(['https://youtu.be/a_b-C1d2E3f?t=1']), 'https://youtu.be/a_b-C1d2E3f?t=1')
})

function collector() {
    const calls = { links: [], logs: [], warns: [] }
    return {
        calls,
        onLink: (url) => calls.links.push(url),
        log: (m) => calls.logs.push(m),
        warn: (m) => calls.warns.push(m)
    }
}

test('report: once per link, with a YOUTUBE_LINK log line', () => {
    const c = collector()
    const r = createLinkReporter(c.onLink, c.log, c.warn)
    r.report('https://youtu.be')
    r.report('https://youtu.be/WJUxdQG0etc')
    r.report('https://youtu.be/WJUxdQG0etc')
    assert.deepEqual(c.calls.links, ['https://youtu.be/WJUxdQG0etc'])
    assert.deepEqual(c.calls.logs, ['YOUTUBE_LINK=https://youtu.be/WJUxdQG0etc'])
    // A different link later (should not happen) is reported too, with a warning.
    r.report('https://youtu.be/a_b-C1d2E3f')
    assert.deepEqual(c.calls.links, ['https://youtu.be/WJUxdQG0etc', 'https://youtu.be/a_b-C1d2E3f'])
    assert.equal(c.calls.warns.length, 1)
})

test('without onLink nothing is polled, logged or called', async () => {
    const c = collector()
    const r = createLinkReporter(undefined, c.log, c.warn, 1)
    let reads = 0
    r.startPolling({ readHrefs: async () => (reads++, ['https://youtu.be/WJUxdQG0etc']), isGone: () => false })
    r.report('https://youtu.be/WJUxdQG0etc')
    await new Promise((res) => setTimeout(res, 20))
    assert.equal(reads, 0)
    assert.deepEqual(c.calls, { links: [], logs: [], warns: [] })
})

test('a throwing onLink is logged, not thrown', () => {
    const c = collector()
    const r = createLinkReporter(() => { throw new Error('boom') }, c.log, c.warn)
    assert.doesNotThrow(() => r.report('https://youtu.be/WJUxdQG0etc'))
    assert.match(c.calls.warns[0], /onLink.*boom/)
})

test('polling reports the link as soon as it appears, then stops', async () => {
    const c = collector()
    const r = createLinkReporter(c.onLink, c.log, c.warn, 1)
    const pages = [new Error('Execution context was destroyed'), ['https://youtu.be'], ['https://youtu.be/WJUxdQG0etc']]
    let reads = 0
    r.startPolling({
        readHrefs: async () => {
            const next = pages[Math.min(reads++, pages.length - 1)]
            if (next instanceof Error) throw next
            return next
        },
        isGone: () => false
    })
    await new Promise((res) => setTimeout(res, 50))
    assert.deepEqual(c.calls.links, ['https://youtu.be/WJUxdQG0etc'])
    assert.equal(reads, 3)
})

test('polling stops when the page is gone or on stop()', async () => {
    const c = collector()
    let reads = 0
    const gone = createLinkReporter(c.onLink, c.log, c.warn, 1)
    gone.startPolling({
        readHrefs: async () => {
            reads++
            throw new Error('Target closed')
        },
        isGone: () => true
    })
    await new Promise((res) => setTimeout(res, 20))
    assert.equal(reads, 1)

    let stoppedReads = 0
    const stopped = createLinkReporter(c.onLink, c.log, c.warn, 1)
    stopped.startPolling({ readHrefs: async () => (stoppedReads++, ['https://youtu.be']), isGone: () => false })
    await new Promise((res) => setTimeout(res, 10))
    stopped.stop()
    const atStop = stoppedReads
    await new Promise((res) => setTimeout(res, 20))
    assert.ok(stoppedReads - atStop <= 1)
    assert.deepEqual(c.calls.links, [])
})

test('a throwing isGone ends polling without an unhandled rejection', async () => {
    const c = collector()
    let reads = 0
    const r = createLinkReporter(c.onLink, c.log, c.warn, 1)
    r.startPolling({
        readHrefs: async () => (reads++, []),
        isGone: () => {
            throw new Error('browser gone')
        }
    })
    await new Promise((res) => setTimeout(res, 20))
    assert.equal(reads, 1)
})
