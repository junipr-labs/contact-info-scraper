// eslint-disable-next-line @typescript-eslint/no-explicit-any
type CheerioRoot = any;

// File extensions to ignore when matching emails
const IGNORED_EMAIL_EXTENSIONS = new Set([
    'png', 'jpg', 'jpeg', 'gif', 'svg', 'webp', 'ico', 'bmp', 'tiff',
    'css', 'js', 'map', 'woff', 'woff2', 'ttf', 'eot', 'otf',
    'mp3', 'mp4', 'avi', 'mov', 'wmv', 'flv', 'webm',
    'zip', 'tar', 'gz', 'rar', '7z',
    'pdf', 'doc', 'docx', 'xls', 'xlsx', 'ppt', 'pptx',
]);

// Common false-positive email patterns
const FALSE_POSITIVE_EMAIL_PATTERNS = [
    /^[a-f0-9]{32,}@/i,         // hash-like local part
    /^[0-9]+x[0-9]+@/i,         // dimension-like (100x200@)
    /example\.(com|org|net)$/i,  // example domains
    /^noreply@/i,                // noreply addresses (usually not useful contact info)
    /^no-reply@/i,
    /^donotreply@/i,
    /^mailer-daemon@/i,
    /^postmaster@/i,
    /sentry\.io$/i,              // error tracking
    /webpack/i,
    /localhost$/i,
];

/**
 * Extract email addresses from HTML content.
 * Filters out image/CSS/JS file references and common false positives.
 */
export function extractEmails(html: string): string[] {
    const emailRegex = /[a-zA-Z0-9._%+\-]+@[a-zA-Z0-9.\-]+\.[a-zA-Z]{2,}/g;
    const rawMatches = html.match(emailRegex) || [];
    const emails = new Set<string>();

    for (const match of rawMatches) {
        const lower = match.toLowerCase();

        // Skip file extensions that got matched as emails
        const tld = lower.split('.').pop() || '';
        if (IGNORED_EMAIL_EXTENSIONS.has(tld)) continue;

        // Skip false positive patterns
        let isFalsePositive = false;
        for (const pattern of FALSE_POSITIVE_EMAIL_PATTERNS) {
            if (pattern.test(lower)) {
                isFalsePositive = true;
                break;
            }
        }
        if (isFalsePositive) continue;

        // Skip very long email-like strings (likely encoded data)
        if (match.length > 80) continue;

        emails.add(lower);
    }

    return [...emails];
}

/**
 * Extract phone numbers from HTML content.
 * Handles international formats, US formats, and common variations.
 */
export function extractPhones(html: string): string[] {
    // Strip HTML tags for cleaner phone extraction
    const textContent = html.replace(/<[^>]+>/g, ' ');

    const phonePatterns = [
        // International format: +1-555-123-4567, +44 20 7946 0958
        /\+\d{1,3}[\s.\-]?\(?\d{1,4}\)?[\s.\-]?\d{1,4}[\s.\-]?\d{1,9}/g,
        // US format: (555) 123-4567
        /\(\d{3}\)\s?\d{3}[\s.\-]?\d{4}/g,
        // US format: 555-123-4567, 555.123.4567
        /(?<!\d)\d{3}[\s.\-]\d{3}[\s.\-]\d{4}(?!\d)/g,
        // Long international: 00 44 20 7946 0958
        /(?<!\d)00\s?\d{2,3}[\s.\-]\d{1,4}[\s.\-]\d{1,4}[\s.\-]?\d{1,4}(?!\d)/g,
    ];

    const phones = new Set<string>();

    for (const pattern of phonePatterns) {
        const matches = textContent.match(pattern) || [];
        for (const match of matches) {
            const cleaned = match.trim();

            // Skip version-number-like patterns (e.g., 1.2.3456)
            if (/^\d+\.\d+\.\d+$/.test(cleaned)) continue;

            // Skip very short matches (likely not phone numbers)
            const digitsOnly = cleaned.replace(/\D/g, '');
            if (digitsOnly.length < 7 || digitsOnly.length > 15) continue;

            // Skip dates (common false positive)
            if (/^\d{2}[\/.]\d{2}[\/.]\d{4}$/.test(cleaned)) continue;
            if (/^\d{4}[\/.]\d{2}[\/.]\d{2}$/.test(cleaned)) continue;

            // Skip IP-address-like patterns
            if (/^\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(cleaned)) continue;

            phones.add(cleaned);
        }
    }

    return [...phones];
}

/**
 * Extract social media profile links from anchor tags.
 */
export function extractSocials($: CheerioRoot): Map<string, string> {
    const socials = new Map<string, string>();

    const platformPatterns: Array<{ key: string; patterns: RegExp[] }> = [
        {
            key: 'linkedin',
            patterns: [/linkedin\.com\/(?:company|in|school)\//i],
        },
        {
            key: 'twitter',
            patterns: [/(?:twitter\.com|x\.com)\/(?!share|intent|search)/i],
        },
        {
            key: 'facebook',
            patterns: [/facebook\.com\/(?!sharer|share|dialog)/i],
        },
        {
            key: 'instagram',
            patterns: [/instagram\.com\/(?!p\/)/i],
        },
        {
            key: 'youtube',
            patterns: [/youtube\.com\/(?:channel|c|user|@)/i],
        },
        {
            key: 'github',
            patterns: [/github\.com\/[a-zA-Z0-9\-_]+\/?$/i],
        },
    ];

    $('a[href]').each((_i: number, el: unknown) => {
        const href = $(el).attr('href');
        if (!href) return;

        for (const { key, patterns } of platformPatterns) {
            // Only set if not already found (first match wins — usually most prominent)
            if (socials.has(key)) continue;

            for (const pattern of patterns) {
                if (pattern.test(href)) {
                    // Normalize the URL
                    let url = href.trim();
                    // Remove trailing query params for cleaner URLs
                    try {
                        const parsed = new URL(url);
                        // Keep the path but remove tracking params
                        parsed.search = '';
                        parsed.hash = '';
                        url = parsed.toString().replace(/\/$/, '');
                    } catch {
                        // If it's a relative URL or malformed, just use as-is
                    }
                    socials.set(key, url);
                    break;
                }
            }
        }
    });

    return socials;
}

/**
 * Extract physical addresses from page text.
 * Uses heuristic patterns for US and common international address formats.
 */
export function extractAddresses($: CheerioRoot): string[] {
    const addresses: string[] = [];

    // Look for address-related structured data first
    $('address, [itemprop="address"], [itemtype*="PostalAddress"]').each((_i: number, el: unknown) => {
        const text = $(el).text().trim().replace(/\s+/g, ' ');
        if (text.length > 10 && text.length < 300) {
            addresses.push(text);
        }
    });

    // Look for common address patterns in text content
    const bodyText = $('body').text().replace(/\s+/g, ' ');

    // US address pattern: number + street name + city, state ZIP
    const usAddressRegex = /\d{1,5}\s+[\w\s.]+(?:Street|St|Avenue|Ave|Boulevard|Blvd|Drive|Dr|Road|Rd|Lane|Ln|Way|Court|Ct|Place|Pl|Circle|Cir|Highway|Hwy|Parkway|Pkwy|Suite|Ste|Floor|Fl)\.?\s*(?:#?\s*\d+\s*)?[,\s]+[A-Z][a-zA-Z\s]+[,\s]+[A-Z]{2}\s+\d{5}(?:-\d{4})?/g;

    const usMatches = bodyText.match(usAddressRegex) || [];
    for (const match of usMatches) {
        const cleaned = match.trim();
        if (cleaned.length > 10 && cleaned.length < 300) {
            addresses.push(cleaned);
        }
    }

    // De-duplicate addresses (normalize whitespace for comparison)
    const seen = new Set<string>();
    return addresses.filter(addr => {
        const normalized = addr.toLowerCase().replace(/\s+/g, ' ').trim();
        if (seen.has(normalized)) return false;
        seen.add(normalized);
        return true;
    });
}

/**
 * Check if a URL path looks like a contact/about page.
 */
export function isContactRelatedPage(url: string): boolean {
    const path = url.toLowerCase();
    const contactPaths = [
        '/contact', '/about', '/team', '/impressum',
        '/support', '/help', '/reach-us', '/get-in-touch',
        '/connect', '/feedback', '/company', '/info',
    ];
    return contactPaths.some(p => path.includes(p));
}
