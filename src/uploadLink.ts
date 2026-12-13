// The upload dialog's video link, read as early as YouTube shows it.
//
// The dialog's "Video link" field appears a few seconds after the file is
// chosen, long before Publish. Until YouTube has assigned the id its href is
// the bare base ("https://youtu.be"), so only a link with an id counts.
// Kept free of puppeteer so it can be tested without a browser.

export const videoBaseLink = 'https://youtu.be'
export const shortVideoBaseLink = 'https://youtube.com/shorts'
export const uploadLinkSelector = `[href^="${videoBaseLink}"], [href^="${shortVideoBaseLink}"]`

const completeLinkPattern = /^https:\/\/(?:youtu\.be|youtube\.com\/shorts)\/[A-Za-z0-9_-]{11}(?:$|[/?#])/

/** The first href that is a complete video link, or null while the id is pending. */
export function pickUploadLink(hrefs: Array<string | null | undefined>): string | null {
    for (const href of hrefs) {
        const link = typeof href === 'string' ? href.trim() : ''
        if (completeLinkPattern.test(link)) return link
    }
    return null
}

export interface LinkSource {
    /** The hrefs of every element matching uploadLinkSelector. Throws once the page is gone. */
    readHrefs: () => Promise<Array<string | null>>
    /** True once polling can never succeed again (page closed, browser disconnected). */
    isGone: () => boolean
}

export interface LinkReporter {
    /** Report a link now (at most once per distinct link). */
    report: (link: string | null | undefined) => void
    /** Poll the page until a complete link shows up, then report it. */
    startPolling: (source: LinkSource) => void
    stop: () => void
}

/**
 * Calls `onLink` once per distinct complete link, as soon as it is known.
 * Without `onLink` it does nothing, so callers that don't ask for the link
 * get no polling and no extra log line. Neither a throwing `onLink` nor a
 * page that closes mid-poll can escape as an (unhandled) rejection.
 */
export function createLinkReporter(
    onLink: ((url: string) => void) | undefined,
    log: (message: string) => void,
    warn: (message: string) => void,
    intervalMs = 1000
): LinkReporter {
    let reported: string | null = null
    let timer: ReturnType<typeof setTimeout> | undefined
    let stopped = false

    const stop = () => {
        stopped = true
        if (timer) clearTimeout(timer)
        timer = undefined
    }

    const report = (link: string | null | undefined) => {
        if (typeof onLink !== 'function') return
        const complete = pickUploadLink([link])
        if (!complete || complete === reported) return
        if (reported) warn(`Upload link changed from ${reported} to ${complete}`)
        reported = complete
        stop()
        log(`YOUTUBE_LINK=${complete}`)
        try {
            onLink(complete)
        } catch (err) {
            warn(`Error calling onLink function. Upload continues. Error: ${err}`)
        }
    }

    const startPolling = (source: LinkSource) => {
        if (typeof onLink !== 'function' || reported || stopped) return
        const tick = async () => {
            timer = undefined
            if (stopped) return
            try {
                const link = pickUploadLink(await source.readHrefs())
                if (link) {
                    report(link)
                    return
                }
            } catch {
                // A navigation or a busy page: try again unless the page is gone.
            }
            let gone = true
            try {
                gone = source.isGone()
            } catch {}
            if (stopped || gone) return
            timer = setTimeout(tick, intervalMs)
            // Never keep the caller's process alive just to poll.
            if (typeof timer === 'object' && timer && 'unref' in timer) timer.unref()
        }
        timer = setTimeout(tick, 0)
    }

    return { report, startPolling, stop }
}
