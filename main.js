const { app, BrowserWindow, clipboard, dialog, ipcMain, safeStorage } = require('electron');
const nodemailer = require('nodemailer');
const crypto = require('node:crypto');
const http = require('node:http');
const fs = require('node:fs/promises');
const path = require('node:path');
const {
    addCategoryName,
    applyPersonalizationTags,
    assignBulkAttachmentsToCampaigns,
    buildCampaignBatchQueue,
    buildCsvReport,
    buildDeliveryQueue,
    buildSequentialAttachments,
    classifyAttachmentType,
    classifyDeliveryFailure,
    computeAnalyticsSummary,
    computeSmtpUsage,
    deleteCategoryAcrossData,
    eligibleRecipients,
    filterRecipients,
    mapDynamicCampaignData,
    mapRowsToContacts,
    mergeCategoryLists,
    nextSenderName,
    normalizeCampaignSendingMode,
    normalizeDeliveryMode,
    orderSelectedCampaigns,
    parseContactsCsv,
    parseSenderNamesText,
    renameCategoryAcrossData,
    reorderCampaigns,
    resolveProfileSenderNames,
    resolveSenderNameForSend,
    sendSequentially,
    suggestImportMapping,
    validateAttachments
} = require('./domain');
const { buildXlsxBuffer, decodeTextBuffer, parseDelimitedText, parseDocxBuffer, parseExcelBuffer } = require('./importers');

let mainWindow;
let storePath;
let store = { contacts: [], campaigns: [], settings: {}, deliveryLogs: [], categories: [] };
let activeCampaign = null;
let trackingServer = null;
let trackingServerPort = 0;
let globalSenderNameCursor = 0;
const TRACKING_PIXEL_GIF = Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7', 'base64');

async function persistStore() {
    if (Array.isArray(store.deliveryLogs) && store.deliveryLogs.length > 50000) {
        store.deliveryLogs = store.deliveryLogs.slice(-50000);
    }
    await fs.writeFile(storePath, JSON.stringify(store, null, 2), 'utf8');
}

const FREE_SMTP_PRESETS = [
    {
        id: 'free-google',
        provider: 'gmail',
        kind: 'free',
        label: 'Gmail',
        host: 'smtp.gmail.com',
        port: 587,
        secure: false
    },
    {
        id: 'free-yahoo',
        provider: 'yahoo',
        kind: 'free',
        label: 'Yahoo',
        host: 'smtp.mail.yahoo.com',
        port: 465,
        secure: true
    },
    {
        id: 'free-hotmail',
        provider: 'hotmail',
        kind: 'free',
        label: 'Hotmail',
        host: 'smtp-mail.outlook.com',
        port: 587,
        secure: false
    }
];

function findFreePreset(rawProfile = {}) {
    const byId = FREE_SMTP_PRESETS.find((p) => p.id === rawProfile.id);
    if (byId) return byId;
    const provider = String(rawProfile.provider || '').trim().toLowerCase();
    const byProvider = FREE_SMTP_PRESETS.find((p) => p.provider === provider);
    if (byProvider) return byProvider;
    const hostLower = String(rawProfile.host || '').toLowerCase();
    if (hostLower.includes('yahoo')) return FREE_SMTP_PRESETS[1];
    if (hostLower.includes('outlook') || hostLower.includes('hotmail') || hostLower.includes('office365')) {
        return FREE_SMTP_PRESETS[2];
    }
    return FREE_SMTP_PRESETS[0];
}

function defaultAutoSettings(raw = {}) {
    return {
        delayMs: Math.max(0, Math.min(60000, Number(raw.delayMs ?? 1000) || 0)),
        maxRecipients: Math.max(0, Math.floor(Number(raw.maxRecipients) || 0)),
        stopAfterConsecutiveFailures: Math.max(0, Math.floor(Number(raw.stopAfterConsecutiveFailures) || 0)),
        skipPreviouslySent: raw.skipPreviouslySent === true
    };
}

function defaultFilterSettings(raw = {}) {
    return {
        company: String(raw.company || '').trim(),
        city: String(raw.city || '').trim(),
        excludedDomains: String(raw.excludedDomains || '').trim(),
        excludedEmails: String(raw.excludedEmails || '').trim()
    };
}

function ensureNormalizedSettings(raw = {}) {
    const existingProfiles = Array.isArray(raw.smtpProfiles) ? raw.smtpProfiles : [];
    const byId = new Map(existingProfiles.map((p) => [p.id, p]));
    const defaultConn = Math.max(1, Math.min(20, Number(raw.connections) || 3));

    const freeProfiles = FREE_SMTP_PRESETS.map((preset) => {
        const saved = byId.get(preset.id) || {};
        const email = String(saved.email || '').trim();
        const senderNames = Array.isArray(saved.senderNames)
            ? parseSenderNamesText(saved.senderNames.join('\n'))
            : parseSenderNamesText(saved.senderNames);
        return {
            id: preset.id,
            provider: preset.provider,
            kind: 'free',
            label: preset.label,
            senderName: String(saved.senderName || '').trim(),
            senderNames,
            rotateSenderNames: saved.rotateSenderNames !== false,
            hourlyLimit: Math.max(0, Math.floor(Number(saved.hourlyLimit) || 0)),
            dailyLimit: Math.max(0, Math.floor(Number(saved.dailyLimit) || 0)),
            email,
            host: preset.host,
            port: preset.port,
            secure: preset.secure,
            username: String(saved.username || email).trim(),
            passwordEncrypted: String(saved.passwordEncrypted || ''),
            enabled: saved.enabled !== false,
            disabled: saved.disabled === true
        };
    });

    const builtInIds = new Set(FREE_SMTP_PRESETS.map((p) => p.id));
    const extraFreeProfiles = existingProfiles
        .filter((p) => p && p.kind === 'free' && !builtInIds.has(p.id))
        .map((p) => {
            const preset = findFreePreset(p);
            const email = String(p.email || '').trim();
            const senderNames = Array.isArray(p.senderNames)
                ? parseSenderNamesText(p.senderNames.join('\n'))
                : parseSenderNamesText(p.senderNames);
            return {
                id: String(p.id || `free-${crypto.randomUUID()}`),
                provider: preset.provider,
                kind: 'free',
                label: String(p.label || preset.label).trim(),
                senderName: String(p.senderName || '').trim(),
                senderNames,
                rotateSenderNames: p.rotateSenderNames !== false,
                hourlyLimit: Math.max(0, Math.floor(Number(p.hourlyLimit) || 0)),
                dailyLimit: Math.max(0, Math.floor(Number(p.dailyLimit) || 0)),
                email,
                host: preset.host,
                port: preset.port,
                secure: preset.secure,
                username: String(p.username || email).trim(),
                passwordEncrypted: String(p.passwordEncrypted || ''),
                enabled: p.enabled !== false,
                disabled: p.disabled === true
            };
        });

    const customProfiles = existingProfiles
        .filter((p) => p && p.kind === 'custom')
        .map((p) => {
            const senderNames = Array.isArray(p.senderNames)
                ? parseSenderNamesText(p.senderNames.join('\n'))
                : parseSenderNamesText(p.senderNames);
            return {
                id: String(p.id || `custom-${crypto.randomUUID()}`),
                provider: 'custom',
                kind: 'custom',
                label: String(p.label || p.host || 'Custom SMTP').trim(),
                senderName: String(p.senderName || '').trim(),
                senderNames,
                rotateSenderNames: p.rotateSenderNames !== false,
                hourlyLimit: Math.max(0, Math.floor(Number(p.hourlyLimit) || 0)),
                dailyLimit: Math.max(0, Math.floor(Number(p.dailyLimit) || 0)),
                email: String(p.email || '').trim(),
                host: String(p.host || '').trim(),
                port: Number(p.port) || 587,
                secure: p.secure === true,
                username: String(p.username || '').trim(),
                passwordEncrypted: String(p.passwordEncrypted || ''),
                enabled: p.enabled !== false,
                disabled: p.disabled === true
            };
        });

    let autoConfig = ['free', 'custom', 'all'].includes(raw.autoConfig) ? raw.autoConfig : 'free';
    let activeProfileId = String(raw.activeProfileId || '');

    // Migrate legacy single-SMTP settings if no profile has credentials yet
    const hasAnyProfileCreds = [...freeProfiles, ...customProfiles].some((p) => p.email || p.passwordEncrypted);
    if (!hasAnyProfileCreds && (raw.email || raw.host || raw.passwordEncrypted)) {
        const hostLower = String(raw.host || '').toLowerCase();
        const matchedFree = freeProfiles.find((p) =>
            (p.id === 'free-google' && hostLower.includes('gmail'))
            || (p.id === 'free-yahoo' && hostLower.includes('yahoo'))
            || (p.id === 'free-hotmail' && (hostLower.includes('outlook') || hostLower.includes('hotmail') || hostLower.includes('office365')))
        );
        if (matchedFree) {
            matchedFree.senderName = String(raw.senderName || '').trim();
            matchedFree.email = String(raw.email || '').trim();
            matchedFree.port = Number(raw.port) || matchedFree.port;
            matchedFree.secure = raw.secure === true;
            matchedFree.username = String(raw.username || '').trim();
            matchedFree.passwordEncrypted = String(raw.passwordEncrypted || '');
            activeProfileId = matchedFree.id;
            autoConfig = 'free';
        } else if (raw.host) {
            const migratedCustom = {
                id: `custom-${crypto.randomUUID()}`,
                kind: 'custom',
                label: String(raw.host || 'Custom SMTP').trim(),
                senderName: String(raw.senderName || '').trim(),
                email: String(raw.email || '').trim(),
                host: String(raw.host || '').trim(),
                port: Number(raw.port) || 587,
                secure: raw.secure === true,
                username: String(raw.username || '').trim(),
                passwordEncrypted: String(raw.passwordEncrypted || ''),
                connections: defaultConn,
                enabled: true,
                disabled: false
            };
            customProfiles.push(migratedCustom);
            activeProfileId = migratedCustom.id;
            autoConfig = 'custom';
        }
    }

    const allProfiles = [...freeProfiles, ...extraFreeProfiles, ...customProfiles];
    if (!allProfiles.some((p) => p.id === activeProfileId)) {
        activeProfileId = allProfiles.find((p) => (autoConfig === 'all' || p.kind === autoConfig) && p.email)?.id
            || allProfiles.find((p) => (autoConfig === 'all' || p.kind === autoConfig))?.id
            || freeProfiles[0].id;
    }

    const activeProfile = allProfiles.find((p) => p.id === activeProfileId) || freeProfiles[0];
    const activeCount = allProfiles.filter((p) =>
        (autoConfig === 'all' || p.kind === autoConfig)
        && p.enabled !== false
        && p.disabled !== true
    ).length;

    let rawGlobalSenderNames = raw.senderNames;
    if (rawGlobalSenderNames === undefined) {
        const legacyNames = allProfiles.flatMap((p) => Array.isArray(p.senderNames) ? p.senderNames : []);
        rawGlobalSenderNames = legacyNames;
    }
    const senderNames = Array.isArray(rawGlobalSenderNames)
        ? parseSenderNamesText(rawGlobalSenderNames.join('\n'))
        : parseSenderNamesText(rawGlobalSenderNames);

    return {
        autoConfig,
        deliveryMode: normalizeDeliveryMode(raw.deliveryMode),
        campaignSendingMode: normalizeCampaignSendingMode(raw.campaignSendingMode),
        activeProfileId,
        connections: activeCount,
        waitBeforeSending: Math.max(0, Math.floor(Number(raw.waitBeforeSending) || 0)),
        retryOnError: Math.max(0, Math.min(10, Math.floor(Number(raw.retryOnError) || 0))),
        rotatePerSmtp: Math.max(1, Math.floor(Number(raw.rotatePerSmtp ?? 1) || 1)),
        rotatePerCampaign: Math.max(1, Math.floor(Number(raw.rotatePerCampaign ?? 1) || 1)),
        autoDisableSmtp: Math.max(0, Math.floor(Number(raw.autoDisableSmtp) || 0)),
        senderNames,
        rotateSenderNames: raw.rotateSenderNames !== false,
        senderNameCursor: Math.max(0, Math.floor(Number(raw.senderNameCursor) || 0)),
        trackingEnabled: raw.trackingEnabled !== false,
        trackingBaseUrl: String(raw.trackingBaseUrl || '').trim(),
        smtpProfiles: allProfiles,
        defaultAutoSettings: defaultAutoSettings(raw.defaultAutoSettings),
        defaultFilterSettings: defaultFilterSettings(raw.defaultFilterSettings),
        senderName: activeProfile.senderName || String(raw.senderName || '').trim(),
        email: activeProfile.email || String(raw.email || '').trim(),
        host: activeProfile.host || String(raw.host || '').trim(),
        port: activeProfile.port || Number(raw.port) || 587,
        secure: typeof activeProfile.secure === 'boolean' ? activeProfile.secure : raw.secure === true,
        username: activeProfile.username || String(raw.username || '').trim(),
        passwordEncrypted: activeProfile.passwordEncrypted || String(raw.passwordEncrypted || '')
    };
}

function effectiveTrackingBaseUrl(settings = store.settings) {
    const customUrl = String(settings?.trackingBaseUrl || '').trim().replace(/\/+$/, '');
    if (customUrl) return customUrl;
    return trackingServerPort ? `http://127.0.0.1:${trackingServerPort}` : '';
}

function publicSettings() {
    const normalized = ensureNormalizedSettings(store.settings);
    const { passwordEncrypted, smtpProfiles, ...rest } = normalized;
    const logs = Array.isArray(store.deliveryLogs) ? store.deliveryLogs : [];
    return {
        ...rest,
        password: '',
        trackingServerUrl: trackingServerPort ? `http://127.0.0.1:${trackingServerPort}` : '',
        smtpProfiles: smtpProfiles.map(({ passwordEncrypted: profilePwd, ...profile }) => ({
            ...profile,
            password: '',
            hasPassword: Boolean(profilePwd),
            usage: computeSmtpUsage({ ...profile, hasPassword: Boolean(profilePwd) }, logs)
        }))
    };
}

async function decryptPassword(encoded = '') {
    if (!encoded || !(await safeStorage.isAsyncEncryptionAvailable())) return '';
    const { result, shouldReEncrypt } = await safeStorage.decryptStringAsync(Buffer.from(encoded, 'base64'));
    if (shouldReEncrypt && encoded === store.settings.passwordEncrypted) {
        try {
            store.settings.passwordEncrypted = (await safeStorage.encryptStringAsync(result)).toString('base64');
            await persistStore();
        } catch (error) {
            console.error('Could not re-encrypt stored SMTP password:', error);
        }
    }
    return result;
}

function sanitizeCustomFields(raw) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
    const clean = {};
    for (const [key, value] of Object.entries(raw)) {
        const cleanKey = String(key || '').trim();
        if (!cleanKey) continue;
        clean[cleanKey] = String(value ?? '').trim();
    }
    return clean;
}

function sanitizeConversations(raw) {
    if (!Array.isArray(raw)) return [];
    return raw
        .filter((entry) => entry && typeof entry === 'object')
        .map((entry) => ({
            id: String(entry.id || crypto.randomUUID()),
            timestamp: String(entry.timestamp || new Date().toISOString()),
            direction: entry.direction === 'inbound' ? 'inbound' : 'note',
            subject: String(entry.subject || '').trim(),
            message: String(entry.message || '').trim()
        }))
        .filter((entry) => entry.subject || entry.message);
}

function normalizedContact(input, existing = null) {
    const email = String(input.email || '').trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        throw new Error('Enter a valid email address.');
    }
    const subscribedEnabled = input.subscribedEnabled === true;
    const birthdayEnabled = input.birthdayEnabled === true;
    const subscribedOn = subscribedEnabled ? String(input.subscribedOn || '').trim() : '';
    const birthday = birthdayEnabled ? String(input.birthday || '').trim() : '';
    const now = new Date().toISOString();

    return {
        id: input.id || crypto.randomUUID(),
        email,
        firstName: String(input.firstName || '').trim(),
        lastName: String(input.lastName || '').trim(),
        phone: String(input.phone || '').trim(),
        address: String(input.address || '').trim(),
        city: String(input.city || '').trim(),
        company: String(input.company || '').trim(),
        website: String(input.website || '').trim(),
        fax: String(input.fax || '').trim(),
        subscribedEnabled,
        subscribedOn,
        birthdayEnabled,
        birthday,
        facebook: String(input.facebook || '').trim(),
        yahoo: String(input.yahoo || '').trim(),
        skype: String(input.skype || '').trim(),
        msn: String(input.msn || '').trim(),
        note: String(input.note || '').trim(),
        category: String(input.category || 'General').trim() || 'General',
        consent: input.consent === true,
        status: input.status === 'unsubscribed' ? 'unsubscribed' : 'active',
        customFields: sanitizeCustomFields(input.customFields),
        conversations: sanitizeConversations(input.conversations),
        createdAt: existing?.createdAt || input.createdAt || now,
        updatedAt: now
    };
}

function smtpOptions(settings, password) {
    const email = String(settings.email || '').trim();
    const username = String(settings.username || email).trim();
    if (!settings.host || !username || !email || !password) {
        throw new Error('Complete the sender email, SMTP host, username, and password in App Settings.');
    }
    const isSecure = settings.secure === true;
    const port = Number(settings.port) || (isSecure ? 465 : 587);
    return {
        host: settings.host,
        port,
        secure: isSecure,
        requireTLS: !isSecure && port === 587,
        auth: { user: username, pass: password }
    };
}

async function resolveSendingTransporters(settings, senderConfig = null) {
    const normalized = ensureNormalizedSettings(settings);
    const requestedProfileId = String(senderConfig?.profileId || '').trim();
    const useSpecificProfile = requestedProfileId && requestedProfileId !== 'auto';
    const matching = normalized.smtpProfiles.filter((profile) =>
        (useSpecificProfile ? profile.id === requestedProfileId : (normalized.autoConfig === 'all' || profile.kind === normalized.autoConfig))
        && profile.enabled !== false
        && profile.disabled !== true
        && profile.host
        && profile.email
        && (profile.username || profile.email)
        && profile.passwordEncrypted
    );

    const logs = Array.isArray(store.deliveryLogs) ? store.deliveryLogs : [];
    const resolved = [];
    for (const profile of matching) {
        const usage = computeSmtpUsage({ ...profile, hasPassword: true }, logs);
        if (usage.limitReached) continue;
        const password = await decryptPassword(profile.passwordEncrypted);
        if (!password) continue;
        resolved.push({
            profile,
            transporter: nodemailer.createTransport(smtpOptions(profile, password))
        });
    }

    if (resolved.length === 0 && matching.length === 0 && !useSpecificProfile) {
        const fallbackPassword = await decryptPassword(normalized.passwordEncrypted);
        if (normalized.host && (normalized.username || normalized.email) && normalized.email && fallbackPassword) {
            resolved.push({
                profile: {
                    id: normalized.activeProfileId || 'default',
                    label: normalized.host,
                    senderName: normalized.senderName,
                    senderNames: [],
                    rotateSenderNames: true,
                    hourlyLimit: 0,
                    dailyLimit: 0,
                    email: normalized.email,
                    consecutiveErrors: 0
                },
                transporter: nodemailer.createTransport(smtpOptions(normalized, fallbackPassword))
            });
        }
    }

    if (resolved.length === 0) {
        const anyConfiguredButLimited = matching.length > 0 && matching.every((profile) =>
            computeSmtpUsage({ ...profile, hasPassword: true }, logs).limitReached
        );
        if (anyConfiguredButLimited) {
            throw new Error('Hourly or daily SMTP sending limit has been reached for all configured SMTP accounts.');
        }
        const modeLabel = useSpecificProfile
            ? 'selected SMTP'
            : (normalized.autoConfig === 'custom'
                ? 'Custom SMTP'
                : (normalized.autoConfig === 'all' ? 'SMTP' : 'Free SMTP (Gmail, Yahoo, or Hotmail)'));
        throw new Error(`Configure and enable at least one ${modeLabel} account with email, username, and password in App Settings.`);
    }
    return resolved;
}

function emitCampaignUpdate(campaign) {
    if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('campaign:update', campaign);
        mainWindow.webContents.send('analytics:update');
        mainWindow.webContents.send('settings:update', publicSettings());
    }
}

function htmlToPlainText(html) {
    return String(html || '')
        .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, ' ')
        .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, ' ')
        .replace(/<br\s*\/?>/gi, '\n')
        .replace(/<\/(p|div|li|tr|h[1-6])>/gi, '\n')
        .replace(/<[^>]+>/g, '')
        .replace(/&nbsp;/gi, ' ')
        .replace(/&lt;/gi, '<')
        .replace(/&gt;/gi, '>')
        .replace(/&quot;/gi, '"')
        .replace(/&#39;/gi, "'")
        .replace(/&amp;/gi, '&')
        .replace(/\n{3,}/g, '\n\n')
        .trim();
}

function mergeGlobalAndCampaignFilter(campaign) {
    const globalFilter = ensureNormalizedSettings(store.settings).defaultFilterSettings;
    const localFilter = campaign.filterSettings || {};
    const combineCsv = (a, b) => [a, b].filter(Boolean).join(', ');
    return {
        ...campaign,
        filterSettings: {
            category: localFilter.category || campaign.category || 'All',
            company: localFilter.company || globalFilter.company || '',
            city: localFilter.city || globalFilter.city || '',
            excludedDomains: combineCsv(globalFilter.excludedDomains, localFilter.excludedDomains),
            excludedEmails: combineCsv(globalFilter.excludedEmails, localFilter.excludedEmails)
        }
    };
}

function effectiveCampaignRecipients(campaign) {
    const settingsAuto = ensureNormalizedSettings(store.settings).defaultAutoSettings;
    const auto = { ...settingsAuto, ...(campaign.autoSettings || {}) };
    const dynamicRows = Array.isArray(campaign?.dynamicConfig?.rows) ? campaign.dynamicConfig.rows : [];
    const dynamicEmails = dynamicRows.filter((row) => row && row.email);
    let recipients;

    if (dynamicEmails.length > 0 && campaign?.dynamicConfig?.useImportedRecipients !== false) {
        const contactsByEmail = new Map(store.contacts.map((c) => [c.email, c]));
        const pseudoContacts = [];
        const seen = new Set();
        for (const row of dynamicEmails) {
            const email = String(row.email || '').trim().toLowerCase();
            if (!email || seen.has(email)) continue;
            seen.add(email);
            const existing = contactsByEmail.get(email);
            if (existing && existing.status === 'unsubscribed') continue;
            pseudoContacts.push({
                ...(existing || {}),
                id: existing?.id || `dyn-${email}`,
                email,
                firstName: row.firstName || existing?.firstName || '',
                lastName: row.lastName || existing?.lastName || '',
                name: row.name || '',
                company: row.vars?.company || existing?.company || '',
                city: row.vars?.city || existing?.city || '',
                phone: row.vars?.phone || existing?.phone || '',
                website: row.vars?.website || existing?.website || '',
                customFields: { ...(existing?.customFields || {}), ...(row.vars || {}) },
                dynamicRow: row,
                category: existing?.category || campaign.category || 'All',
                consent: true,
                status: 'active'
            });
        }
        recipients = filterRecipients(pseudoContacts, mergeGlobalAndCampaignFilter({ ...campaign, category: 'All' }));
    } else {
        const baseRecipients = filterRecipients(store.contacts, mergeGlobalAndCampaignFilter(campaign));
        const rowsByEmail = new Map();
        const rowsByName = new Map();
        for (const row of dynamicRows) {
            if (row?.email) rowsByEmail.set(String(row.email).trim().toLowerCase(), row);
            if (row?.name) rowsByName.set(String(row.name).trim().toLowerCase(), row);
        }
        recipients = baseRecipients.map((contact, idx) => {
            const fullName = `${contact.firstName || ''} ${contact.lastName || ''}`.trim().toLowerCase();
            const dynamicRow = rowsByEmail.get(contact.email)
                || (fullName ? rowsByName.get(fullName) : null)
                || (dynamicRows.length > 0 && !dynamicEmails.length ? dynamicRows[idx % dynamicRows.length] : null);
            return dynamicRow ? { ...contact, dynamicRow } : contact;
        });
    }

    const maxRecipients = Math.max(0, Number(auto.maxRecipients) || 0);
    if (maxRecipients > 0) {
        recipients = recipients.slice(0, maxRecipients);
    }
    return recipients;
}

function appendTrackingPixel(html, trackingUrl) {
    if (!trackingUrl || !html) return html;
    const pixel = `<img src="${trackingUrl}" width="1" height="1" alt="" style="display:none;width:1px;height:1px;border:0;opacity:0;" />`;
    if (/<\/body>/i.test(html)) {
        return html.replace(/<\/body>/i, `${pixel}</body>`);
    }
    return `${html}${pixel}`;
}

function escapeHtmlBasic(value) {
    return String(value ?? '').replace(/[&<>"']/g, (ch) => ({
        '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    })[ch]);
}

async function runCampaignBatch(campaigns) {
    const settings = ensureNormalizedSettings(store.settings);
    const transporterPool = new Map();
    const campaignStates = new Map();
    const retryLimit = Math.max(0, Number(settings.retryOnError) || 0);
    const autoDisableThreshold = Math.max(0, Number(settings.autoDisableSmtp) || 0);
    const trackingBaseUrl = settings.trackingEnabled !== false ? effectiveTrackingBaseUrl(settings) : '';
    const batchDelayMs = Math.max(
        0,
        Math.min(60000, Number((campaigns[0]?.autoSettings?.delayMs ?? settings.defaultAutoSettings.delayMs ?? 1000)) || 0)
    );

    const resolvePooledTransporters = async (senderConfig) => {
        const entries = await resolveSendingTransporters(settings, senderConfig);
        return entries.map((entry) => {
            const key = entry.profile.id;
            if (transporterPool.has(key)) {
                entry.transporter.close();
                return transporterPool.get(key);
            }
            transporterPool.set(key, entry);
            return entry;
        });
    };

    try {
        const perCampaignQueues = [];
        for (const campaign of campaigns) {
            const attachmentValidation = await validateCampaignAttachmentsOnDisk(campaign.attachments || []);
            if (!attachmentValidation.valid) {
                campaign.attachmentStatus = {
                    state: 'rejected',
                    count: (campaign.attachments || []).length,
                    reason: attachmentValidation.errors[0] || 'One or more attachments are invalid.'
                };
                emitCampaignUpdate(campaign);
                throw new Error(attachmentValidation.errors[0] || `One or more attachments are invalid in "${campaign.subject}".`);
            }
            if ((campaign.attachments || []).length > 0) {
                campaign.attachmentStatus = {
                    state: 'uploaded',
                    count: campaign.attachments.length,
                    reason: ''
                };
            }
            const entries = await resolvePooledTransporters(campaign.senderConfig);
            const recipients = effectiveCampaignRecipients(campaign);
            const auto = { ...settings.defaultAutoSettings, ...(campaign.autoSettings || {}) };
            const previousResults = Array.isArray(campaign.results) ? [...campaign.results] : [];
            const queue = buildDeliveryQueue(recipients, entries, {
                mode: settings.deliveryMode,
                rotatePerSmtp: settings.rotatePerSmtp,
                senderNames: settings.senderNames,
                rotateSenderNames: settings.rotateSenderNames,
                skipPreviouslySent: auto.skipPreviouslySent === true,
                previousResults
            });
            if (queue.length === 0) continue;

            const attachments = Array.isArray(campaign.attachments)
                ? campaign.attachments
                    .filter((item) => item && item.path)
                    .map((item) => ({ filename: item.filename || path.basename(item.path), path: item.path }))
                : [];
            const emailSequenceOffset = auto.skipPreviouslySent === true
                ? previousResults.filter((entry) => entry && entry.status === 'sent').length
                : 0;
            campaignStates.set(campaign.id, {
                campaign,
                entries,
                attachments,
                auto,
                emailSequence: emailSequenceOffset,
                outcomes: [],
                consecutiveFailures: 0,
                total: queue.length
            });
            perCampaignQueues.push({ campaign, queue });

            campaign.status = 'sending';
            campaign.total = queue.length;
            campaign.sent = 0;
            campaign.failed = 0;
            campaign.opened = 0;
            campaign.progress = 0;
            campaign.error = '';
            campaign.finishedAt = '';
            campaign.results = [];
            campaign.startedAt = new Date().toISOString();
            emitCampaignUpdate(campaign);
        }

        const batchQueue = buildCampaignBatchQueue(perCampaignQueues, {
            mode: settings.campaignSendingMode,
            rotatePerCampaign: settings.rotatePerCampaign
        });
        await persistStore();

        if (settings.waitBeforeSending > 0 && batchQueue.length > 0) {
            await sleepCancellable(settings.waitBeforeSending * 1000);
        }

        await sendSequentially(batchQueue, {
            delayMs: batchDelayMs,
            shouldStop: () => activeCampaign?.stopRequested === true,
            resolveSender: (item) => {
                const cState = campaignStates.get(item.campaign?.id);
                const entries = cState ? cState.entries : Array.from(transporterPool.values());
                const logs = Array.isArray(store.deliveryLogs) ? store.deliveryLogs : [];
                const isEligibleEntry = (entry) => {
                    if (!entry || entry.autoDisabled) return false;
                    const usage = computeSmtpUsage({ ...entry.profile, hasPassword: true }, logs);
                    if (usage.limitReached) {
                        entry.limitReached = true;
                        return false;
                    }
                    return true;
                };
                if (isEligibleEntry(item.sender)) return item.sender;
                if (settings.deliveryMode === 'rotate' || settings.deliveryMode === 'sender-names-rotate' || item.sender?.limitReached || item.sender?.autoDisabled) {
                    const fallback = entries.find(isEligibleEntry);
                    if (fallback) return fallback;
                }
                return item.sender;
            },
            send: async ({ campaign, recipient, sender: current, fromName: queuedFromName }) => {
                const cState = campaignStates.get(campaign.id);
                const entries = cState ? cState.entries : Array.from(transporterPool.values());
                const logs = Array.isArray(store.deliveryLogs) ? store.deliveryLogs : [];
                const anyUsable = entries.some((entry) =>
                    !entry.autoDisabled && !computeSmtpUsage({ ...entry.profile, hasPassword: true }, logs).limitReached
                );
                if (!anyUsable) {
                    throw new Error('All active SMTP accounts have either reached their hourly/daily sending limit or been auto-disabled.');
                }
                if (current.autoDisabled) {
                    throw new Error(`SMTP account ${current.profile.email} was auto-disabled after repeated errors.`);
                }
                if (computeSmtpUsage({ ...current.profile, hasPassword: true }, logs).limitReached) {
                    throw new Error(`SMTP account ${current.profile.email} reached its hourly/daily sending limit.`);
                }

                const dynRow = recipient.dynamicRow || null;
                const subjectSource = (campaign.dynamicConfig?.subjectMode === 'dynamic' && dynRow?.subject)
                    ? dynRow.subject
                    : campaign.subject;
                const subject = applyPersonalizationTags(subjectSource, recipient, dynRow);

                const usesDynamicBody = campaign.dynamicConfig?.bodyMode === 'dynamic' && dynRow?.body;
                const textSource = usesDynamicBody
                    ? dynRow.body
                    : (campaign.body || htmlToPlainText(campaign.html));
                const text = applyPersonalizationTags(textSource, recipient, dynRow);

                const trackingId = trackingBaseUrl ? crypto.randomUUID() : '';
                const trackingUrl = trackingId ? `${trackingBaseUrl}/track/open/${trackingId}.gif` : '';

                const senderConfig = campaign.senderConfig || {};
                let fromName = String(senderConfig.fromName || queuedFromName || '').trim();
                if (!fromName) {
                    const cursor = Number(store.settings.senderNameCursor ?? globalSenderNameCursor) || 0;
                    const resolvedName = resolveSenderNameForSend(current.profile, settings, cursor);
                    fromName = resolvedName.name || current.profile.email;
                    globalSenderNameCursor = resolvedName.nextCursor;
                    store.settings.senderNameCursor = resolvedName.nextCursor;
                }
                const fromEmail = String(senderConfig.fromEmail || '').trim() || current.profile.email;
                const replyTo = String(senderConfig.replyTo || '').trim();

                if (cState) cState.emailSequence += 1;
                const mailAttachments = cState
                    ? buildSequentialAttachments(
                        cState.attachments,
                        cState.emailSequence,
                        campaign.sequentialAttachmentNames !== false
                    )
                    : [];

                const mail = {
                    from: { name: fromName, address: fromEmail },
                    ...(replyTo ? { replyTo } : {}),
                    to: recipient.email,
                    subject,
                    text,
                    attachments: mailAttachments
                };

                if (usesDynamicBody) {
                    const looksHtml = /<\s*(html|body|div|p|table|span|br|h[1-6])\b/i.test(dynRow.body);
                    const rawHtml = looksHtml
                        ? applyPersonalizationTags(dynRow.body, recipient, dynRow)
                        : `<div style="white-space:pre-wrap;font-family:inherit;">${escapeHtmlBasic(text)}</div>`;
                    mail.html = trackingUrl ? appendTrackingPixel(rawHtml, trackingUrl) : rawHtml;
                } else if (campaign.mode !== 'text' && campaign.html) {
                    const personalizedHtml = applyPersonalizationTags(campaign.html, recipient, dynRow);
                    mail.html = trackingUrl ? appendTrackingPixel(personalizedHtml, trackingUrl) : personalizedHtml;
                }

                let lastError;
                for (let attempt = 0; attempt <= retryLimit; attempt += 1) {
                    try {
                        await current.transporter.sendMail(mail);
                        current.consecutiveErrors = 0;
                        return {
                            fromName,
                            profileId: current.profile.id,
                            trackingId
                        };
                    } catch (err) {
                        lastError = err;
                        if (activeCampaign?.stopRequested) break;
                    }
                }

                current.consecutiveErrors = (current.consecutiveErrors || 0) + 1;
                if (autoDisableThreshold > 0 && current.consecutiveErrors >= autoDisableThreshold) {
                    current.autoDisabled = true;
                    const storedProfile = (store.settings.smtpProfiles || []).find((p) => p.id === current.profile.id);
                    if (storedProfile) storedProfile.disabled = true;
                }
                throw lastError;
            },
            onResult: async (result, completed) => {
                const itemCampaign = batchQueue[completed - 1]?.campaign;
                if (!itemCampaign) return;
                const cState = campaignStates.get(itemCampaign.id);
                if (!cState) return;
                const nowIso = new Date().toISOString();
                const enrichedResult = {
                    ...result,
                    timestamp: nowIso,
                    opened: false,
                    openedAt: '',
                    openedCount: 0
                };
                cState.outcomes.push(enrichedResult);
                if (!Array.isArray(store.deliveryLogs)) store.deliveryLogs = [];
                store.deliveryLogs.push({
                    id: enrichedResult.trackingId || crypto.randomUUID(),
                    trackingId: enrichedResult.trackingId || '',
                    timestamp: nowIso,
                    campaignId: itemCampaign.id,
                    campaignSubject: itemCampaign.subject || itemCampaign.name || 'Untitled',
                    profileId: enrichedResult.profileId || '',
                    fromEmail: enrichedResult.from || '',
                    fromName: enrichedResult.fromName || '',
                    toEmail: enrichedResult.email || '',
                    status: enrichedResult.status,
                    failureKind: enrichedResult.failureKind || '',
                    error: enrichedResult.error || '',
                    opened: false,
                    openedAt: '',
                    openedCount: 0
                });

                if (enrichedResult.status === 'failed') cState.consecutiveFailures += 1;
                else cState.consecutiveFailures = 0;
                const maxFailures = Math.max(0, Number(cState.auto.stopAfterConsecutiveFailures) || 0);
                if (maxFailures > 0 && cState.consecutiveFailures >= maxFailures && activeCampaign) {
                    activeCampaign.stopRequested = true;
                    itemCampaign.error = `Auto-stopped after ${cState.consecutiveFailures} consecutive failures.`;
                }
                itemCampaign.results = cState.outcomes;
                itemCampaign.sent = cState.outcomes.filter((entry) => entry.status === 'sent').length;
                itemCampaign.failed = cState.outcomes.filter((entry) => entry.status === 'failed').length;
                itemCampaign.opened = cState.outcomes.filter((entry) => entry.opened === true).length;
                itemCampaign.progress = cState.total === 0 ? 100 : Math.round((cState.outcomes.length / cState.total) * 100);
                itemCampaign.lastResult = enrichedResult;
                if (cState.outcomes.length >= cState.total && !activeCampaign?.stopRequested) {
                    itemCampaign.status = 'finished';
                    itemCampaign.finishedAt = nowIso;
                }
                await persistStore();
                emitCampaignUpdate(itemCampaign);
            }
        });
    } catch (error) {
        for (const cState of campaignStates.values()) {
            if (cState.campaign.status === 'sending') {
                cState.campaign.status = 'failed';
                cState.campaign.error = error.message || 'SMTP connection failed.';
            }
        }
    } finally {
        const nowIso = new Date().toISOString();
        for (const cState of campaignStates.values()) {
            const c = cState.campaign;
            if (c.status === 'sending') {
                c.status = activeCampaign?.stopRequested ? 'stopped' : 'finished';
            }
            c.finishedAt = nowIso;
            emitCampaignUpdate(c);
        }
        activeCampaign = null;
        await persistStore();
        for (const entry of transporterPool.values()) {
            entry.transporter?.close();
        }
    }
}

async function validateCampaignAttachmentsOnDisk(attachments = []) {
    const checked = [];
    for (const item of Array.isArray(attachments) ? attachments : []) {
        if (!item || !item.path) continue;
        let size = Number(item.size) || 0;
        let missing = false;
        try {
            const stat = await fs.stat(item.path);
            size = stat.size;
        } catch (_err) {
            missing = true;
        }
        checked.push({ ...item, size, missing });
    }
    return validateAttachments(checked);
}

function allKnownCategories() {
    return mergeCategoryLists(store.categories, store.contacts, store.campaigns);
}

function registerIpcHandlers() {
    ipcMain.handle('app:load-data', () => ({
        contacts: store.contacts,
        campaigns: store.campaigns,
        settings: publicSettings(),
        categories: allKnownCategories()
    }));

    ipcMain.handle('categories:create', async (_event, name) => {
        store.categories = addCategoryName(allKnownCategories(), name);
        await persistStore();
        return { categories: allKnownCategories(), created: String(name || '').trim() };
    });

    ipcMain.handle('categories:rename', async (_event, payload = {}) => {
        if (activeCampaign) throw new Error('Stop the running campaign before renaming categories.');
        const res = renameCategoryAcrossData({
            categories: allKnownCategories(),
            contacts: store.contacts,
            campaigns: store.campaigns,
            from: payload.from,
            to: payload.to
        });
        store.categories = res.categories;
        store.contacts = res.contacts;
        store.campaigns = res.campaigns;
        await persistStore();
        return {
            categories: allKnownCategories(),
            contacts: store.contacts,
            campaigns: store.campaigns,
            renamedTo: String(payload.to || '').trim()
        };
    });

    ipcMain.handle('categories:delete', async (_event, name) => {
        if (activeCampaign) throw new Error('Stop the running campaign before deleting categories.');
        const res = deleteCategoryAcrossData({
            categories: allKnownCategories(),
            contacts: store.contacts,
            campaigns: store.campaigns,
            name
        });
        store.categories = res.categories;
        store.contacts = res.contacts;
        store.campaigns = res.campaigns;
        await persistStore();
        return {
            categories: allKnownCategories(),
            contacts: store.contacts,
            campaigns: store.campaigns
        };
    });

    ipcMain.handle('contacts:save', async (_event, input) => {
        const existingIndex = input?.id
            ? store.contacts.findIndex((entry) => entry.id === input.id)
            : -1;
        const existing = existingIndex >= 0 ? store.contacts[existingIndex] : null;
        const contact = normalizedContact(input, existing);
        const duplicate = store.contacts.find((entry) => entry.email === contact.email && entry.id !== contact.id);
        if (duplicate) throw new Error('A contact with this email already exists.');
        if (existingIndex < 0) store.contacts.unshift(contact);
        else store.contacts[existingIndex] = contact;
        store.categories = mergeCategoryLists([...(store.categories || []), contact.category], store.contacts, store.campaigns);
        await persistStore();
        return store.contacts;
    });

    ipcMain.handle('contacts:delete', async (_event, id) => {
        store.contacts = store.contacts.filter((contact) => contact.id !== id);
        await persistStore();
        return store.contacts;
    });

    ipcMain.handle('contacts:set-all-consent', async (_event, consent) => {
        const optedIn = Boolean(consent);
        const now = new Date().toISOString();
        store.contacts = store.contacts.map((contact) => ({
            ...contact,
            consent: optedIn,
            subscribedEnabled: optedIn,
            subscribedOn: optedIn ? (contact.subscribedOn || now) : '',
            updatedAt: now
        }));
        await persistStore();
        return store.contacts;
    });

    ipcMain.handle('contacts:delete-all', async () => {
        store.contacts = [];
        await persistStore();
        return store.contacts;
    });

    ipcMain.handle('contacts:import', async () => {
        const selection = await dialog.showOpenDialog(mainWindow, {
            title: 'Import contacts',
            filters: [{ name: 'CSV files', extensions: ['csv'] }],
            properties: ['openFile']
        });
        if (selection.canceled || !selection.filePaths[0]) return { cancelled: true };

        const contents = await fs.readFile(selection.filePaths[0], 'utf8');
        const parsed = parseContactsCsv(contents);
        const existingEmails = new Set(store.contacts.map((contact) => contact.email));
        const contacts = parsed.contacts.filter((contact) => !existingEmails.has(contact.email))
            .map((contact) => normalizedContact(contact));
        store.contacts = [...contacts, ...store.contacts];
        store.categories = allKnownCategories();
        await persistStore();
        return {
            ...parsed,
            duplicates: parsed.duplicates + parsed.contacts.length - contacts.length,
            imported: contacts.length,
            contacts: store.contacts,
            categories: allKnownCategories()
        };
    });

    ipcMain.handle('contacts:pick-excel', async () => {
        const selection = await dialog.showOpenDialog(mainWindow, {
            title: 'Import from Excel',
            filters: [{ name: 'Excel files (*.xlsx, *.xls)', extensions: ['xlsx', 'xls'] }],
            properties: ['openFile']
        });
        if (selection.canceled || !selection.filePaths[0]) return { cancelled: true };

        const filePath = selection.filePaths[0];
        const buffer = await fs.readFile(filePath);
        const parsedSheets = parseExcelBuffer(buffer);
        const sheets = parsedSheets.map((sheet) => ({
            name: sheet.name,
            rows: sheet.rows,
            ...suggestImportMapping(sheet.rows)
        }));
        return {
            cancelled: false,
            fileName: path.basename(filePath),
            sheets
        };
    });

    ipcMain.handle('contacts:pick-text', async () => {
        const selection = await dialog.showOpenDialog(mainWindow, {
            title: 'Import from Text',
            filters: [
                { name: 'Text & CSV files (*.txt, *.csv, *.tsv)', extensions: ['txt', 'csv', 'tsv'] },
                { name: 'All files', extensions: ['*'] }
            ],
            properties: ['openFile']
        });
        if (selection.canceled || !selection.filePaths[0]) return { cancelled: true };

        const filePath = selection.filePaths[0];
        const rawText = decodeTextBuffer(await fs.readFile(filePath));
        const { delimiter, rows } = parseDelimitedText(rawText, 'auto');
        return {
            cancelled: false,
            fileName: path.basename(filePath),
            rawText,
            delimiter,
            rows,
            ...suggestImportMapping(rows)
        };
    });

    ipcMain.handle('contacts:read-clipboard', () => {
        const rawText = clipboard.readText() || '';
        const { delimiter, rows } = parseDelimitedText(rawText, 'auto');
        return {
            rawText,
            delimiter,
            rows,
            ...suggestImportMapping(rows)
        };
    });

    ipcMain.handle('contacts:reparse-text', (_event, payload) => {
        const rawText = String(payload?.text || '');
        const delimiterOption = payload?.delimiter || 'auto';
        const { delimiter, rows } = parseDelimitedText(rawText, delimiterOption);
        return {
            delimiter,
            rows,
            ...suggestImportMapping(rows)
        };
    });

    ipcMain.handle('contacts:commit-import', async (_event, payload) => {
        const parsed = mapRowsToContacts(payload?.rows || [], {
            hasHeader: payload?.hasHeader,
            mapping: payload?.mapping,
            defaultCategory: payload?.defaultCategory,
            defaultConsent: payload?.defaultConsent
        });
        const existingEmails = new Set(store.contacts.map((contact) => contact.email));
        const contacts = parsed.contacts
            .filter((contact) => !existingEmails.has(contact.email))
            .map((contact) => normalizedContact(contact));
        store.contacts = [...contacts, ...store.contacts];
        store.categories = allKnownCategories();
        await persistStore();
        return {
            invalid: parsed.invalid,
            duplicates: parsed.duplicates + parsed.contacts.length - contacts.length,
            imported: contacts.length,
            contacts: store.contacts,
            categories: allKnownCategories()
        };
    });

    ipcMain.handle('campaigns:save', async (_event, input) => {
        const mode = ['design', 'html', 'text'].includes(input.mode) ? input.mode : 'design';
        const html = mode === 'text' ? '' : String(input.html || '').trim();
        const body = String(input.body || '').trim() || (html ? htmlToPlainText(html) : '');
        const rawAttachments = Array.isArray(input.attachments)
            ? input.attachments
                .filter((entry) => entry && entry.path)
                .map((entry) => ({
                    filename: String(entry.filename || path.basename(entry.path)),
                    path: String(entry.path),
                    size: Number(entry.size) || 0,
                    ext: String(entry.ext || path.extname(entry.path).replace('.', '').toLowerCase()),
                    kind: String(entry.kind || classifyAttachmentType(entry.filename || entry.path))
                }))
            : [];
        const attachmentValidation = await validateCampaignAttachmentsOnDisk(rawAttachments);
        if (!attachmentValidation.valid) {
            throw new Error(attachmentValidation.errors[0] || 'Invalid campaign attachment(s).');
        }

        const subject = String(input.subject || '').trim();
        const dynamicConfig = input.dynamicConfig && typeof input.dynamicConfig === 'object'
            ? {
                subjectMode: input.dynamicConfig.subjectMode === 'dynamic' ? 'dynamic' : 'static',
                bodyMode: input.dynamicConfig.bodyMode === 'dynamic' ? 'dynamic' : 'static',
                sourceFileName: String(input.dynamicConfig.sourceFileName || '').trim(),
                hasHeader: input.dynamicConfig.hasHeader !== false,
                headers: Array.isArray(input.dynamicConfig.headers) ? input.dynamicConfig.headers.map((h) => String(h || '')) : [],
                mapping: Array.isArray(input.dynamicConfig.mapping) ? input.dynamicConfig.mapping.map((m) => String(m || 'custom')) : [],
                splitCommaNames: input.dynamicConfig.splitCommaNames !== false,
                useImportedRecipients: input.dynamicConfig.useImportedRecipients !== false,
                rows: Array.isArray(input.dynamicConfig.rows) ? input.dynamicConfig.rows.slice(0, 10000) : []
            }
            : { subjectMode: 'static', bodyMode: 'static', sourceFileName: '', hasHeader: true, headers: [], mapping: [], splitCommaNames: true, useImportedRecipients: true, rows: [] };

        const senderConfig = input.senderConfig && typeof input.senderConfig === 'object'
            ? {
                profileId: String(input.senderConfig.profileId || 'auto').trim() || 'auto',
                fromName: String(input.senderConfig.fromName || '').trim(),
                fromEmail: String(input.senderConfig.fromEmail || '').trim(),
                replyTo: String(input.senderConfig.replyTo || '').trim()
            }
            : { profileId: 'auto', fromName: '', fromEmail: '', replyTo: '' };

        const hasDynamicSubject = dynamicConfig.subjectMode === 'dynamic' && dynamicConfig.rows.some((r) => r?.subject);
        const hasDynamicBody = dynamicConfig.bodyMode === 'dynamic' && dynamicConfig.rows.some((r) => r?.body);

        const campaign = {
            id: input.id || crypto.randomUUID(),
            name: String(input.name || '').trim() || subject || 'Untitled campaign',
            subject,
            body,
            html,
            mode,
            attachments: attachmentValidation.items,
            attachmentStatus: {
                state: attachmentValidation.items.length > 0 ? 'uploaded' : 'none',
                count: attachmentValidation.items.length,
                reason: ''
            },
            sequentialAttachmentNames: input.sequentialAttachmentNames !== false,
            senderConfig,
            dynamicConfig,
            category: String(input.category || 'All'),
            status: 'draft',
            total: 0,
            sent: 0,
            failed: 0,
            opened: null,
            progress: 0,
            results: [],
            updatedAt: new Date().toISOString()
        };
        if ((!campaign.subject && !hasDynamicSubject) || (!campaign.body && !campaign.html && !hasDynamicBody)) {
            throw new Error('Enter a subject and message (or map dynamic subject/body columns) before saving.');
        }
        const existingIndex = store.campaigns.findIndex((entry) => entry.id === campaign.id);
        if (existingIndex < 0) store.campaigns.unshift(campaign);
        else store.campaigns[existingIndex] = { ...store.campaigns[existingIndex], ...campaign };
        store.campaigns = store.campaigns.map((entry, idx) => ({ ...entry, order: idx }));
        await persistStore();
        return store.campaigns;
    });

    ipcMain.handle('campaigns:reorder', async (_event, orderedIds = []) => {
        if (activeCampaign) {
            throw new Error('Stop sending before reordering campaigns.');
        }
        store.campaigns = reorderCampaigns(store.campaigns, orderedIds);
        await persistStore();
        return store.campaigns;
    });

    async function inspectAttachmentPaths(filePaths = []) {
        const cleanPaths = Array.from(new Set(
            (Array.isArray(filePaths) ? filePaths : [])
                .map((p) => String(p || '').trim())
                .filter(Boolean)
        ));
        const files = [];
        for (const filePath of cleanPaths) {
            try {
                const stat = await fs.stat(filePath);
                if (!stat.isFile()) continue;
                files.push({
                    filename: path.basename(filePath),
                    path: filePath,
                    size: stat.size
                });
            } catch (_err) {
                files.push({
                    filename: path.basename(filePath),
                    path: filePath,
                    size: 0,
                    missing: true
                });
            }
        }
        const validation = validateAttachments(files);
        return { cancelled: files.length === 0, files: validation.items, validation };
    }

    ipcMain.handle('campaigns:pick-attachments', async () => {
        const selection = await dialog.showOpenDialog(mainWindow, {
            title: 'Bulk Attach Files',
            filters: [
                {
                    name: 'Supported attachments (Images, PDF, Word, Excel, Docs)',
                    extensions: ['jpg', 'jpeg', 'png', 'gif', 'webp', 'pdf', 'doc', 'docx', 'xls', 'xlsx', 'csv', 'txt', 'rtf', 'odt', 'ods', 'ppt', 'pptx', 'zip']
                },
                { name: 'All files', extensions: ['*'] }
            ],
            properties: ['openFile', 'multiSelections']
        });
        if (selection.canceled || !selection.filePaths.length) return { cancelled: true };
        return inspectAttachmentPaths(selection.filePaths);
    });

    ipcMain.handle('campaigns:inspect-attachments', async (_event, filePaths = []) => {
        return inspectAttachmentPaths(filePaths);
    });

    ipcMain.handle('campaigns:read-attachment-preview', async (_event, payload = {}) => {
        const filePath = String(payload.path || '').trim();
        if (!filePath) throw new Error('Attachment path is missing.');
        const stat = await fs.stat(filePath);
        const filename = path.basename(filePath);
        const ext = path.extname(filename).replace('.', '').toLowerCase();
        const kind = classifyAttachmentType(filename);

        if (kind === 'image' && stat.size <= 10 * 1024 * 1024) {
            const mimeMap = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp' };
            const dataUrl = `data:${mimeMap[ext] || 'image/png'};base64,${(await fs.readFile(filePath)).toString('base64')}`;
            return { filename, ext, kind, size: stat.size, dataUrl };
        }
        if (ext === 'pdf' && stat.size <= 10 * 1024 * 1024) {
            const dataUrl = `data:application/pdf;base64,${(await fs.readFile(filePath)).toString('base64')}`;
            return { filename, ext, kind, size: stat.size, dataUrl };
        }
        if (ext === 'docx') {
            const text = parseDocxBuffer(await fs.readFile(filePath));
            return { filename, ext, kind, size: stat.size, text: text.slice(0, 80000) };
        }
        if (ext === 'xlsx' || ext === 'xls') {
            const sheets = parseExcelBuffer(await fs.readFile(filePath));
            const previewRows = (sheets[0]?.rows || []).slice(0, 40).map((row) => row.join(' | ')).join('\n');
            return { filename, ext, kind, size: stat.size, text: previewRows };
        }
        if (['txt', 'csv', 'rtf', 'html', 'htm'].includes(ext)) {
            const text = decodeTextBuffer(await fs.readFile(filePath));
            return { filename, ext, kind, size: stat.size, text: text.slice(0, 80000) };
        }
        return { filename, ext, kind, size: stat.size, summaryOnly: true };
    });

    ipcMain.handle('campaigns:pick-template-file', async () => {
        const selection = await dialog.showOpenDialog(mainWindow, {
            title: 'Load HTML, Word, or Text Message',
            filters: [
                { name: 'Documents (*.html, *.htm, *.txt, *.docx)', extensions: ['html', 'htm', 'txt', 'docx'] },
                { name: 'All files', extensions: ['*'] }
            ],
            properties: ['openFile']
        });
        if (selection.canceled || !selection.filePaths[0]) return { cancelled: true };

        const filePath = selection.filePaths[0];
        const buffer = await fs.readFile(filePath);
        if (/\.docx$/i.test(filePath)) {
            const content = parseDocxBuffer(buffer);
            return {
                cancelled: false,
                fileName: path.basename(filePath),
                content,
                isHtml: false
            };
        }
        const content = decodeTextBuffer(buffer);
        const isHtml = /\.(html?|xhtml)$/i.test(filePath) || /<\s*(html|body|table|div|p|span|h[1-6])\b/i.test(content);
        return {
            cancelled: false,
            fileName: path.basename(filePath),
            content,
            isHtml
        };
    });

    ipcMain.handle('campaigns:pick-dynamic-source', async () => {
        const selection = await dialog.showOpenDialog(mainWindow, {
            title: 'Import Dynamic Campaign Content / Data',
            filters: [
                { name: 'Data & Documents (*.csv, *.xlsx, *.xls, *.txt, *.tsv, *.docx, *.html)', extensions: ['csv', 'xlsx', 'xls', 'txt', 'tsv', 'docx', 'html', 'htm'] },
                { name: 'All files', extensions: ['*'] }
            ],
            properties: ['openFile']
        });
        if (selection.canceled || !selection.filePaths[0]) return { cancelled: true };

        const filePath = selection.filePaths[0];
        const fileName = path.basename(filePath);
        const buffer = await fs.readFile(filePath);

        if (/\.(xlsx|xls)$/i.test(filePath)) {
            const sheets = parseExcelBuffer(buffer);
            return { cancelled: false, kind: 'tabular', fileName, sheets };
        }
        if (/\.docx$/i.test(filePath)) {
            return { cancelled: false, kind: 'document', fileName, text: parseDocxBuffer(buffer), isHtml: false };
        }
        if (/\.html?$/i.test(filePath)) {
            return { cancelled: false, kind: 'document', fileName, text: decodeTextBuffer(buffer), isHtml: true };
        }
        const rawText = decodeTextBuffer(buffer);
        const parsed = parseDelimitedText(rawText, 'auto');
        if (parsed.rows.length >= 2 && (parsed.delimiter !== 'lines' || /\.(csv|tsv)$/i.test(filePath))) {
            return {
                cancelled: false,
                kind: 'tabular',
                fileName,
                sheets: [{ name: fileName, rows: parsed.rows }]
            };
        }
        return { cancelled: false, kind: 'document', fileName, text: rawText, isHtml: false };
    });

    ipcMain.handle('campaigns:map-dynamic-rows', (_event, payload = {}) => {
        return mapDynamicCampaignData(payload.rows || [], {
            hasHeader: payload.hasHeader !== false,
            mapping: payload.mapping || [],
            splitCommaNames: payload.splitCommaNames !== false
        });
    });

    ipcMain.handle('campaigns:pick-image', async () => {
        const selection = await dialog.showOpenDialog(mainWindow, {
            title: 'Insert Image',
            filters: [
                { name: 'Images (*.png, *.jpg, *.jpeg, *.gif, *.webp, *.svg)', extensions: ['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg'] }
            ],
            properties: ['openFile']
        });
        if (selection.canceled || !selection.filePaths[0]) return { cancelled: true };

        const filePath = selection.filePaths[0];
        const ext = path.extname(filePath).toLowerCase().replace('.', '');
        const mimeMap = {
            png: 'image/png',
            jpg: 'image/jpeg',
            jpeg: 'image/jpeg',
            gif: 'image/gif',
            webp: 'image/webp',
            svg: 'image/svg+xml'
        };
        const mime = mimeMap[ext] || 'image/png';
        const dataUrl = `data:${mime};base64,${(await fs.readFile(filePath)).toString('base64')}`;
        return { cancelled: false, fileName: path.basename(filePath), dataUrl };
    });

    ipcMain.handle('campaigns:export-file', async (_event, payload) => {
        const isText = payload?.mode === 'text';
        const selection = await dialog.showSaveDialog(mainWindow, {
            title: isText ? 'Save Text Message' : 'Save HTML Message',
            defaultPath: isText ? 'message.txt' : 'message.html',
            filters: isText
                ? [{ name: 'Text file (*.txt)', extensions: ['txt'] }]
                : [{ name: 'HTML file (*.html)', extensions: ['html', 'htm'] }]
        });
        if (selection.canceled || !selection.filePath) return { cancelled: true };
        await fs.writeFile(selection.filePath, String(payload?.content || ''), 'utf8');
        return { cancelled: false, filePath: selection.filePath };
    });

    async function startCampaignsInternal(ids = []) {
        if (activeCampaign) throw new Error('A campaign is already running. Stop it before starting another.');
        const uniqueIds = Array.from(new Set((Array.isArray(ids) ? ids : [ids]).filter(Boolean)));
        if (uniqueIds.length === 0) throw new Error('Select at least one campaign first.');

        const selectedCampaigns = orderSelectedCampaigns(store.campaigns, uniqueIds);
        if (selectedCampaigns.length === 0) throw new Error('Select a campaign first.');

        const normalizedSettings = ensureNormalizedSettings(store.settings);
        let totalQueued = 0;

        for (const campaign of selectedCampaigns) {
            const hasDynamicSubject = campaign.dynamicConfig?.subjectMode === 'dynamic'
                && Array.isArray(campaign.dynamicConfig.rows)
                && campaign.dynamicConfig.rows.some((r) => r?.subject);
            const hasDynamicBody = campaign.dynamicConfig?.bodyMode === 'dynamic'
                && Array.isArray(campaign.dynamicConfig.rows)
                && campaign.dynamicConfig.rows.some((r) => r?.body);
            if ((!campaign.subject && !hasDynamicSubject) || (!campaign.body && !campaign.html && !hasDynamicBody)) {
                throw new Error(`Campaign "${campaign.subject || 'Untitled'}" needs a subject and message.`);
            }
            const attachmentValidation = await validateCampaignAttachmentsOnDisk(campaign.attachments || []);
            if (!attachmentValidation.valid) {
                throw new Error(attachmentValidation.errors[0] || `Fix invalid attachments in "${campaign.subject}" before starting.`);
            }
            const recipients = effectiveCampaignRecipients(campaign);
            if (recipients.length === 0) {
                throw new Error(`No eligible contacts match "${campaign.subject}" and its filter settings.`);
            }
            const previewTransporters = await resolveSendingTransporters(store.settings, campaign.senderConfig);
            for (const entry of previewTransporters) entry.transporter.close();
            const auto = { ...normalizedSettings.defaultAutoSettings, ...(campaign.autoSettings || {}) };
            totalQueued += buildDeliveryQueue(recipients, previewTransporters, {
                mode: normalizedSettings.deliveryMode,
                rotatePerSmtp: normalizedSettings.rotatePerSmtp,
                senderNames: normalizedSettings.senderNames,
                rotateSenderNames: normalizedSettings.rotateSenderNames,
                skipPreviouslySent: auto.skipPreviouslySent === true,
                previousResults: campaign.results
            }).length;
        }

        if (totalQueued === 0) {
            throw new Error('All matching recipients have already received the selected campaign(s).');
        }
        activeCampaign = { id: selectedCampaigns[0].id, ids: selectedCampaigns.map((c) => c.id), stopRequested: false };
        void runCampaignBatch(selectedCampaigns);
        return { started: true, count: selectedCampaigns.length };
    }

    ipcMain.handle('campaigns:start', async (_event, id) => startCampaignsInternal([id]));
    ipcMain.handle('campaigns:start-batch', async (_event, ids) => startCampaignsInternal(ids));

    ipcMain.handle('campaigns:stop', () => {
        if (!activeCampaign) return { stopped: false };
        activeCampaign.stopRequested = true;
        return { stopped: true };
    });

    ipcMain.handle('campaigns:restart', async (_event, id) => {
        if (activeCampaign?.id === id || activeCampaign?.ids?.includes(id)) {
            throw new Error('Stop the running campaign before restarting it.');
        }
        const index = store.campaigns.findIndex((entry) => entry.id === id);
        if (index < 0) throw new Error('Campaign not found.');
        const existing = store.campaigns[index];
        if (existing.status === 'sending') {
            throw new Error('Stop the running campaign before restarting it.');
        }
        store.campaigns[index] = {
            ...existing,
            status: 'draft',
            total: 0,
            sent: 0,
            failed: 0,
            opened: null,
            progress: 0,
            results: [],
            error: '',
            lastResult: null,
            startedAt: '',
            finishedAt: '',
            updatedAt: new Date().toISOString()
        };
        await persistStore();
        return store.campaigns;
    });

    ipcMain.handle('campaigns:update-settings', async (_event, payload = {}) => {
        const index = store.campaigns.findIndex((entry) => entry.id === payload.id);
        if (index < 0) throw new Error('Campaign not found.');
        const existing = store.campaigns[index];
        if (existing.status === 'sending' || activeCampaign?.id === payload.id || activeCampaign?.ids?.includes(payload.id)) {
            throw new Error('Stop the running campaign before changing its settings.');
        }
        const next = { ...existing, updatedAt: new Date().toISOString() };
        if (payload.autoSettings && typeof payload.autoSettings === 'object') {
            next.autoSettings = {
                delayMs: Math.max(0, Math.min(60000, Number(payload.autoSettings.delayMs ?? 1000) || 0)),
                maxRecipients: Math.max(0, Math.floor(Number(payload.autoSettings.maxRecipients) || 0)),
                stopAfterConsecutiveFailures: Math.max(0, Math.floor(Number(payload.autoSettings.stopAfterConsecutiveFailures) || 0)),
                skipPreviouslySent: payload.autoSettings.skipPreviouslySent === true
            };
        }
        if (payload.filterSettings && typeof payload.filterSettings === 'object') {
            const category = String(payload.filterSettings.category || existing.category || 'All').trim() || 'All';
            next.category = category;
            next.filterSettings = {
                category,
                company: String(payload.filterSettings.company || '').trim(),
                city: String(payload.filterSettings.city || '').trim(),
                excludedDomains: String(payload.filterSettings.excludedDomains || '').trim(),
                excludedEmails: String(payload.filterSettings.excludedEmails || '').trim()
            };
        }
        store.campaigns[index] = next;
        await persistStore();
        return store.campaigns;
    });

    ipcMain.handle('campaigns:bulk-attach', async (_event, payload = {}) => {
        const ids = Array.from(new Set((Array.isArray(payload.campaignIds) ? payload.campaignIds : []).filter(Boolean)));
        if (ids.length === 0) throw new Error('Select at least one target campaign.');

        const orderedTargets = orderSelectedCampaigns(store.campaigns, ids);
        if (orderedTargets.length === 0) throw new Error('Select at least one valid target campaign.');

        for (const target of orderedTargets) {
            if (activeCampaign?.id === target.id || activeCampaign?.ids?.includes(target.id) || target.status === 'sending') {
                throw new Error(`Stop "${target.subject || 'running campaign'}" before modifying its attachments.`);
            }
        }

        const rawFiles = Array.isArray(payload.attachments) ? payload.attachments : [];
        const checkedFiles = [];
        for (const item of rawFiles) {
            if (!item || !item.path) continue;
            let size = Number(item.size) || 0;
            let missing = false;
            try {
                const stat = await fs.stat(item.path);
                if (!stat.isFile()) missing = true;
                else size = stat.size;
            } catch (_err) {
                missing = true;
            }
            checkedFiles.push({
                filename: item.filename || path.basename(item.path),
                path: item.path,
                size,
                missing
            });
        }

        const distributionMode = payload.distributionMode === 'one-per-campaign' ? 'one-per-campaign' : 'all-to-each';
        const replace = payload.replace === true;
        const sequentialAttachmentNames = payload.sequentialAttachmentNames !== false;
        const updatedTargets = assignBulkAttachmentsToCampaigns(orderedTargets, checkedFiles, {
            distributionMode,
            replace,
            sequentialAttachmentNames,
            updatedAt: new Date().toISOString()
        });

        const byId = new Map(updatedTargets.map((c) => [c.id, c]));
        store.campaigns = store.campaigns.map((entry) => byId.get(entry.id) || entry);
        await persistStore();
        return store.campaigns;
    });

    ipcMain.handle('campaigns:delete', async (_event, id) => {
        if (activeCampaign?.id === id || activeCampaign?.ids?.includes(id)) {
            throw new Error('Stop the running campaign before deleting it.');
        }
        const target = store.campaigns.find((entry) => entry.id === id);
        if (!target) throw new Error('Campaign not found.');
        if (target.status === 'sending') {
            throw new Error('Stop the running campaign before deleting it.');
        }
        store.campaigns = store.campaigns.filter((entry) => entry.id !== id);
        await persistStore();
        return store.campaigns;
    });

    ipcMain.handle('settings:save', async (_event, input = {}) => {
        const current = ensureNormalizedSettings(store.settings);
        const existingById = new Map(current.smtpProfiles.map((p) => [p.id, p]));
        const incomingProfiles = Array.isArray(input.smtpProfiles) ? input.smtpProfiles : current.smtpProfiles;

        const nextProfiles = [];
        for (const rawProfile of incomingProfiles) {
            if (!rawProfile || !rawProfile.id) continue;
            const prev = existingById.get(rawProfile.id) || {};
            const plainPassword = String(rawProfile.password || '');
            let passwordEncrypted = prev.passwordEncrypted || '';
            if (plainPassword) {
                if (!(await safeStorage.isAsyncEncryptionAvailable())) {
                    throw new Error('Secure credential storage is unavailable on this system; SMTP settings were not saved.');
                }
                passwordEncrypted = (await safeStorage.encryptStringAsync(plainPassword)).toString('base64');
            }
            const senderNames = Array.isArray(rawProfile.senderNames)
                ? parseSenderNamesText(rawProfile.senderNames.join('\n'))
                : parseSenderNamesText(rawProfile.senderNames);
            nextProfiles.push({
                id: String(rawProfile.id),
                provider: String(rawProfile.provider || (rawProfile.kind === 'custom' ? 'custom' : findFreePreset(rawProfile).provider)),
                kind: rawProfile.kind === 'custom' ? 'custom' : 'free',
                label: String(rawProfile.label || rawProfile.host || 'SMTP').trim(),
                senderName: String(rawProfile.senderName || '').trim(),
                senderNames,
                rotateSenderNames: rawProfile.rotateSenderNames !== false,
                hourlyLimit: Math.max(0, Math.floor(Number(rawProfile.hourlyLimit) || 0)),
                dailyLimit: Math.max(0, Math.floor(Number(rawProfile.dailyLimit) || 0)),
                email: String(rawProfile.email || '').trim(),
                host: String(rawProfile.host || '').trim(),
                port: Number(rawProfile.port) || 587,
                secure: rawProfile.secure === true,
                username: String(rawProfile.username || '').trim(),
                passwordEncrypted,
                enabled: rawProfile.enabled !== false,
                disabled: rawProfile.disabled === true
            });
        }

        store.settings = ensureNormalizedSettings({
            ...current,
            autoConfig: ['free', 'custom', 'all'].includes(input.autoConfig) ? input.autoConfig : 'free',
            deliveryMode: normalizeDeliveryMode(input.deliveryMode),
            campaignSendingMode: normalizeCampaignSendingMode(input.campaignSendingMode),
            activeProfileId: String(input.activeProfileId || current.activeProfileId),
            connections: Math.max(1, Math.min(20, Number(input.connections) || current.connections || 3)),
            waitBeforeSending: Math.max(0, Math.floor(Number(input.waitBeforeSending) || 0)),
            retryOnError: Math.max(0, Math.min(10, Math.floor(Number(input.retryOnError) || 0))),
            rotatePerSmtp: Math.max(1, Math.floor(Number(input.rotatePerSmtp ?? 1) || 1)),
            rotatePerCampaign: Math.max(1, Math.floor(Number(input.rotatePerCampaign ?? 1) || 1)),
            autoDisableSmtp: Math.max(0, Math.floor(Number(input.autoDisableSmtp) || 0)),
            senderNames: Array.isArray(input.senderNames)
                ? parseSenderNamesText(input.senderNames.join('\n'))
                : parseSenderNamesText(input.senderNames),
            rotateSenderNames: input.rotateSenderNames !== false,
            senderNameCursor: Math.max(0, Math.floor(Number(current.senderNameCursor) || 0)),
            trackingEnabled: input.trackingEnabled !== false,
            trackingBaseUrl: String(input.trackingBaseUrl || '').trim(),
            smtpProfiles: nextProfiles,
            defaultAutoSettings: input.defaultAutoSettings || current.defaultAutoSettings,
            defaultFilterSettings: input.defaultFilterSettings || current.defaultFilterSettings
        });
        await persistStore();
        return publicSettings();
    });

    ipcMain.handle('settings:get', () => publicSettings());

    ipcMain.handle('settings:pick-sender-names', async () => {
        const selection = await dialog.showOpenDialog(mainWindow, {
            title: 'Import Sender Names List',
            filters: [
                { name: 'Text & CSV files (*.txt, *.csv)', extensions: ['txt', 'csv'] },
                { name: 'All files', extensions: ['*'] }
            ],
            properties: ['openFile']
        });
        if (selection.canceled || !selection.filePaths[0]) return { cancelled: true };
        const filePath = selection.filePaths[0];
        const names = parseSenderNamesText(decodeTextBuffer(await fs.readFile(filePath)));
        return { cancelled: false, fileName: path.basename(filePath), names };
    });

    ipcMain.handle('analytics:get-summary', (_event, filters = {}) => {
        const normalized = ensureNormalizedSettings(store.settings);
        return {
            ...computeAnalyticsSummary({
                campaigns: store.campaigns,
                smtpProfiles: normalized.smtpProfiles.map(({ passwordEncrypted, ...p }) => ({ ...p, hasPassword: Boolean(passwordEncrypted) })),
                deliveryLogs: store.deliveryLogs,
                filters
            }),
            trackingServerUrl: trackingServerPort ? `http://127.0.0.1:${trackingServerPort}` : ''
        };
    });

    ipcMain.handle('analytics:export-report', async (_event, payload = {}) => {
        const format = payload.format === 'xlsx' ? 'xlsx' : 'csv';
        const normalized = ensureNormalizedSettings(store.settings);
        const summary = computeAnalyticsSummary({
            campaigns: store.campaigns,
            smtpProfiles: normalized.smtpProfiles.map(({ passwordEncrypted, ...p }) => ({ ...p, hasPassword: Boolean(passwordEncrypted) })),
            deliveryLogs: store.deliveryLogs,
            filters: payload.filters || {}
        });

        const defaultName = payload.scope === 'campaign'
            ? `campaign-report.${format}`
            : `zenmailer-analytics.${format}`;
        const selection = await dialog.showSaveDialog(mainWindow, {
            title: format === 'xlsx' ? 'Export Excel Report' : 'Export CSV Report',
            defaultPath: defaultName,
            filters: format === 'xlsx'
                ? [{ name: 'Excel Workbook (*.xlsx)', extensions: ['xlsx'] }]
                : [{ name: 'CSV Report (*.csv)', extensions: ['csv'] }]
        });
        if (selection.canceled || !selection.filePath) return { cancelled: true };

        if (format === 'csv') {
            const csv = buildCsvReport(summary.logs, [
                { label: 'Timestamp', key: 'timestamp' },
                { label: 'Campaign', key: 'campaignSubject' },
                { label: 'From Name', key: 'fromName' },
                { label: 'SMTP Email', key: 'fromEmail' },
                { label: 'Recipient', key: 'toEmail' },
                { label: 'Delivery Status', key: 'status' },
                { label: 'Failure Type', key: 'failureKind' },
                { label: 'Opened', get: (r) => (r.opened ? 'Yes' : 'No') },
                { label: 'Opened At', key: 'openedAt' },
                { label: 'Open Count', key: 'openedCount' },
                { label: 'Details', key: 'error' }
            ]);
            await fs.writeFile(selection.filePath, csv, 'utf8');
        } else {
            const m = summary.metrics;
            const xlsxBuffer = buildXlsxBuffer([
                {
                    name: 'Summary',
                    rows: [
                        ['Metric', 'Value'],
                        ['Total Emails Sent', m.totalSent],
                        ['Successfully Delivered', m.delivered],
                        ['Read / Opened', m.opened],
                        ['Unread / Unopened', m.unopened],
                        ['Open Rate (%)', m.openRate],
                        ['Active / In-Progress', m.inProgress],
                        ['Failed (Total)', m.failed],
                        ['Bounced', m.bounced],
                        ['Rejected', m.rejected]
                    ]
                },
                {
                    name: 'Campaign Report',
                    rows: [
                        ['Campaign', 'Status', 'Total', 'Delivered', 'Opened', 'Unopened', 'Open Rate %', 'Failed', 'Bounced', 'Rejected', 'In Progress'],
                        ...summary.campaignReports.map((c) => [
                            c.subject, c.status, c.total, c.delivered, c.opened, c.unopened, c.openRate, c.failed, c.bounced, c.rejected, c.inProgress
                        ])
                    ]
                },
                {
                    name: 'SMTP Report',
                    rows: [
                        ['SMTP Label', 'SMTP Email', 'Status', 'Hourly Sent', 'Hourly Limit', 'Daily Sent', 'Daily Limit', 'Delivered', 'Opened', 'Failed', 'Bounced'],
                        ...summary.smtpReports.map((s) => [
                            s.label, s.email, s.statusText, s.hourlySent, s.hourlyLimit || 'Unlimited', s.dailySent, s.dailyLimit || 'Unlimited', s.delivered, s.opened, s.failed, s.bounced
                        ])
                    ]
                },
                {
                    name: 'Activity Logs',
                    rows: [
                        ['Timestamp', 'Campaign', 'From Name', 'SMTP Email', 'Recipient', 'Delivery Status', 'Failure Type', 'Opened', 'Opened At', 'Open Count', 'Details'],
                        ...summary.logs.map((r) => [
                            r.timestamp || '', r.campaignSubject || '', r.fromName || '', r.fromEmail || '', r.toEmail || '', r.status || '', r.failureKind || '', r.opened ? 'Yes' : 'No', r.openedAt || '', r.openedCount || 0, r.error || ''
                        ])
                    ]
                }
            ]);
            await fs.writeFile(selection.filePath, xlsxBuffer);
        }

        return { cancelled: false, filePath: selection.filePath };
    });

    ipcMain.handle('settings:test-smtp', async (_event, input = {}) => {
        const current = ensureNormalizedSettings(store.settings);
        const profile = input.profileId
            ? current.smtpProfiles.find((p) => p.id === input.profileId)
            : null;
        const encryptedFallback = input.profileId ? (profile?.passwordEncrypted || '') : current.passwordEncrypted;
        const password = String(input.password || '') || await decryptPassword(encryptedFallback);
        const transporter = nodemailer.createTransport(smtpOptions(input, password));
        try {
            await transporter.verify();
            return { ok: true, message: `SMTP connection verified (${input.host}).` };
        } finally {
            transporter.close();
        }
    });
}

async function createWindow() {
    mainWindow = new BrowserWindow({
        width: 1360,
        height: 860,
        minWidth: 860,
        minHeight: 620,
        backgroundColor: '#f3f4f1',
        webPreferences: {
            preload: path.join(__dirname, 'preload.js'),
            contextIsolation: true,
            nodeIntegration: false,
            sandbox: true
        }
    });
    await mainWindow.loadFile('index.html');
}

async function recordOpenEvent(trackingId) {
    if (!trackingId) return;
    const nowIso = new Date().toISOString();
    let updated = false;

    for (const log of Array.isArray(store.deliveryLogs) ? store.deliveryLogs : []) {
        if (log && log.trackingId === trackingId) {
            log.opened = true;
            if (!log.openedAt) log.openedAt = nowIso;
            log.lastOpenedAt = nowIso;
            log.openedCount = (Number(log.openedCount) || 0) + 1;
            updated = true;
        }
    }

    for (const campaign of Array.isArray(store.campaigns) ? store.campaigns : []) {
        let campaignTouched = false;
        for (const r of Array.isArray(campaign.results) ? campaign.results : []) {
            if (r && r.trackingId === trackingId) {
                r.opened = true;
                if (!r.openedAt) r.openedAt = nowIso;
                r.openedCount = (Number(r.openedCount) || 0) + 1;
                campaignTouched = true;
                updated = true;
            }
        }
        if (campaignTouched) {
            campaign.opened = campaign.results.filter((entry) => entry.opened === true).length;
            emitCampaignUpdate(campaign);
        }
    }

    if (updated) {
        await persistStore();
        if (mainWindow && !mainWindow.isDestroyed()) {
            mainWindow.webContents.send('analytics:update');
        }
    }
}

function startTrackingServer() {
    return new Promise((resolve) => {
        const server = http.createServer((req, res) => {
            const urlPath = (req.url || '').split('?')[0];
            const match = urlPath.match(/^\/track\/open\/([a-zA-Z0-9-]+)(?:\.gif)?$/);
            if (req.method === 'GET' && match) {
                const trackingId = match[1];
                void recordOpenEvent(trackingId);
                res.writeHead(200, {
                    'Content-Type': 'image/gif',
                    'Content-Length': TRACKING_PIXEL_GIF.length,
                    'Cache-Control': 'no-store, no-cache, must-revalidate, private'
                });
                res.end(TRACKING_PIXEL_GIF);
                return;
            }
            res.writeHead(404);
            res.end();
        });

        server.on('error', () => {
            const fallback = http.createServer(server.listeners('request')[0]);
            fallback.listen(0, '127.0.0.1', () => {
                trackingServer = fallback;
                trackingServerPort = fallback.address()?.port || 0;
                resolve(trackingServerPort);
            });
        });

        server.listen(47821, '127.0.0.1', () => {
            trackingServer = server;
            trackingServerPort = server.address()?.port || 47821;
            resolve(trackingServerPort);
        });
    });
}

app.whenReady().then(async () => {
    storePath = path.join(app.getPath('userData'), 'zenmailer-data.json');
    try {
        const saved = JSON.parse(await fs.readFile(storePath, 'utf8'));
        store = { ...store, ...saved };
        if (!Array.isArray(store.deliveryLogs)) store.deliveryLogs = [];
        if (!Array.isArray(store.categories)) store.categories = [];
    } catch (error) {
        if (error.code !== 'ENOENT') console.error('Could not read local app data:', error);
    }
    await startTrackingServer();
    registerIpcHandlers();
    await createWindow();
    app.on('activate', () => {
        if (BrowserWindow.getAllWindows().length === 0) void createWindow();
    });
});

app.on('before-quit', () => {
    trackingServer?.close();
});

app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit();
});