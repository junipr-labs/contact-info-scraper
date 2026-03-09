import { Actor, log } from 'apify';
import { CheerioCrawler, type CheerioCrawlingContext } from 'crawlee';
import type { ActorInput, ContactResult, DomainState, SocialProfiles } from './types.js';
import { extractEmails, extractPhones, extractSocials, extractAddresses, isContactRelatedPage } from './extractors.js';

const INPUT_DEFAULTS: ActorInput = {
    urls: ['https://crawlee.dev'],
    maxPages: 10,
    followLinks: true,
    priorityPages: ['/contact', '/about', '/team', '/impressum', '/support'],
    extractEmails: true,
    extractPhones: true,
    extractSocials: true,
    extractAddresses: true,
    maxConcurrency: 5,
    requestDelay: 1000,
    proxyConfiguration: { useApifyProxy: true },
};

await Actor.init();

try {
    const rawInput = (await Actor.getInput<Partial<ActorInput>>()) ?? {};
    const input: ActorInput = { ...INPUT_DEFAULTS, ...rawInput };

    // Validate and normalize URLs
    if (!input.urls || !Array.isArray(input.urls) || input.urls.length === 0) {
        input.urls = INPUT_DEFAULTS.urls;
    }

    // Filter out invalid URLs
    const validUrls: string[] = [];
    for (const url of input.urls) {
        try {
            new URL(url);
            validUrls.push(url);
        } catch {
            log.warning(`Skipping invalid URL: ${url}`);
        }
    }

    if (validUrls.length === 0) {
        throw new Error('No valid URLs provided. Each URL must include protocol (e.g., https://example.com).');
    }

    log.info(`Starting contact info scraper for ${validUrls.length} URL(s)`);
    log.info(`Max pages per domain: ${input.maxPages} | Follow links: ${input.followLinks} | Concurrency: ${input.maxConcurrency}`);

    // Track state per domain
    const domainStates = new Map<string, DomainState>();

    function getDomainState(url: string): DomainState {
        const hostname = new URL(url).hostname;
        if (!domainStates.has(hostname)) {
            domainStates.set(hostname, {
                emails: new Set(),
                phones: new Set(),
                socials: new Map(),
                addresses: new Set(),
                contactPageUrl: null,
                pagesCrawled: 0,
            });
        }
        return domainStates.get(hostname)!;
    }

    // Set up proxy configuration
    const proxyConfiguration = input.proxyConfiguration
        ? await Actor.createProxyConfiguration(input.proxyConfiguration)
        : undefined;

    const crawler = new CheerioCrawler({
        proxyConfiguration,
        maxRequestsPerCrawl: input.maxPages * validUrls.length,
        maxConcurrency: input.maxConcurrency,
        requestHandlerTimeoutSecs: 30,
        ignoreSslErrors: true,
        useSessionPool: true,
        persistCookiesPerSession: true,
        // Add delay between requests
        ...(input.requestDelay > 0 ? {
            minConcurrency: 1,
            maxRequestsPerMinute: Math.max(1, Math.floor(60000 / input.requestDelay)),
        } : {}),

        async requestHandler({ request, $, body, enqueueLinks }: CheerioCrawlingContext) {
            const url = request.loadedUrl || request.url;
            const hostname = new URL(url).hostname;
            const state = getDomainState(url);

            // Check per-domain page limit
            if (state.pagesCrawled >= input.maxPages) {
                return;
            }
            state.pagesCrawled++;

            const html = typeof body === 'string' ? body : body.toString();

            log.info(`Scraping [${state.pagesCrawled}/${input.maxPages}]: ${url}`);

            // Track contact page URL
            if (isContactRelatedPage(url)) {
                state.contactPageUrl = url;
            }

            // Extract emails
            if (input.extractEmails) {
                const emails = extractEmails(html);
                for (const email of emails) {
                    state.emails.add(email);
                }
                if (emails.length > 0) {
                    log.debug(`Found ${emails.length} email(s) on ${url}`);
                }
            }

            // Extract phones
            if (input.extractPhones) {
                const phones = extractPhones(html);
                for (const phone of phones) {
                    state.phones.add(phone);
                }
                if (phones.length > 0) {
                    log.debug(`Found ${phones.length} phone(s) on ${url}`);
                }
            }

            // Extract social profiles
            if (input.extractSocials) {
                const socials = extractSocials($);
                for (const [platform, profileUrl] of socials) {
                    if (!state.socials.has(platform)) {
                        state.socials.set(platform, profileUrl);
                    }
                }
            }

            // Extract addresses
            if (input.extractAddresses) {
                const addresses = extractAddresses($);
                for (const addr of addresses) {
                    state.addresses.add(addr);
                }
            }

            // Follow internal links if enabled
            if (input.followLinks && state.pagesCrawled < input.maxPages) {
                // Prioritize contact-related pages
                const globs = input.priorityPages.map(p => ({
                    glob: `https://${hostname}${p}*`,
                }));

                // Also follow general internal links
                globs.push({
                    glob: `https://${hostname}/**`,
                });
                globs.push({
                    glob: `http://${hostname}/**`,
                });

                await enqueueLinks({
                    globs: globs.map(g => g.glob),
                    transformRequestFunction(req) {
                        const reqHostname = new URL(req.url).hostname;
                        if (reqHostname !== hostname) return false;
                        const domState = getDomainState(req.url);
                        if (domState.pagesCrawled >= input.maxPages) return false;

                        // Prioritize contact-related pages
                        if (isContactRelatedPage(req.url)) {
                            req.userData = { ...req.userData, priority: 1 };
                        }
                        return req;
                    },
                });
            }
        },

        failedRequestHandler({ request }, error) {
            const errorMessage = error instanceof Error ? error.message : String(error);
            log.error(`Request failed: ${request.url} - ${errorMessage}`);
        },
    });

    // Build initial request list: start URLs + priority pages for each
    const initialRequests: Array<{ url: string; userData?: Record<string, unknown> }> = [];

    for (const startUrl of validUrls) {
        initialRequests.push({ url: startUrl });

        if (input.followLinks) {
            const origin = new URL(startUrl).origin;
            for (const priorityPath of input.priorityPages) {
                const priorityUrl = `${origin}${priorityPath}`;
                initialRequests.push({
                    url: priorityUrl,
                    userData: { priority: 1 },
                });
            }
        }
    }

    await crawler.run(initialRequests);

    // Build and push results
    let totalSites = 0;

    for (const startUrl of validUrls) {
        const hostname = new URL(startUrl).hostname;
        const state = domainStates.get(hostname);

        if (!state) {
            log.warning(`No data collected for ${hostname}`);
            continue;
        }

        const socialProfiles: SocialProfiles = {
            linkedin: state.socials.get('linkedin') || null,
            twitter: state.socials.get('twitter') || null,
            facebook: state.socials.get('facebook') || null,
            instagram: state.socials.get('instagram') || null,
            youtube: state.socials.get('youtube') || null,
            github: state.socials.get('github') || null,
        };

        const result: ContactResult = {
            url: startUrl,
            emails: [...state.emails].sort(),
            phones: [...state.phones].sort(),
            socialProfiles,
            addresses: [...state.addresses],
            contactPageUrl: state.contactPageUrl,
            scrapedAt: new Date().toISOString(),
        };

        await Actor.pushData(result);
        totalSites++;

        const totalContactPoints =
            result.emails.length +
            result.phones.length +
            Object.values(result.socialProfiles).filter(v => v !== null).length +
            result.addresses.length;

        log.info(`${hostname}: ${result.emails.length} emails, ${result.phones.length} phones, ${Object.values(result.socialProfiles).filter(v => v !== null).length} social profiles, ${result.addresses.length} addresses`);

        // PPE event: charge per site scraped
        await Actor.charge({ eventName: 'site-scraped', count: 1 });
    }

    log.info(`=== Contact Info Scraper Complete ===`);
    log.info(`Sites scraped: ${totalSites}`);

} catch (err) {
    log.error(`Actor failed: ${err}`);
    throw err;
} finally {
    await Actor.exit();
}
