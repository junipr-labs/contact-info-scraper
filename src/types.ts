export interface ActorInput {
    urls: string[];
    maxPages: number;
    followLinks: boolean;
    priorityPages: string[];
    extractEmails: boolean;
    extractPhones: boolean;
    extractSocials: boolean;
    extractAddresses: boolean;
    maxConcurrency: number;
    requestDelay: number;
    proxyConfiguration?: {
        useApifyProxy: boolean;
    };
}

export interface SocialProfiles {
    linkedin: string | null;
    twitter: string | null;
    facebook: string | null;
    instagram: string | null;
    youtube: string | null;
    github: string | null;
}

export interface ContactResult {
    url: string;
    emails: string[];
    phones: string[];
    socialProfiles: SocialProfiles;
    addresses: string[];
    contactPageUrl: string | null;
    scrapedAt: string;
}

export interface DomainState {
    emails: Set<string>;
    phones: Set<string>;
    socials: Map<string, string>;
    addresses: Set<string>;
    contactPageUrl: string | null;
    pagesCrawled: number;
}
