const { app, BrowserWindow, clipboard, dialog, ipcMain, safeStorage } = require('electron');
const nodemailer = require('nodemailer');
const crypto = require('node:crypto');
const fs = require('node:fs/promises');
const path = require('node:path');
const {
    buildDeliveryQueue,
    eligibleRecipients,
    filterRecipients,
    mapRowsToContacts,
    parseContactsCsv,
    sendSequentially,
    suggestImportMapping
} = require('./domain');
const { decodeTextBuffer, parseDelimitedText, parseExcelBuffer } = require('./importers');

let mainWindow;
let storePath;
let store = { contacts: [], campaigns: [], settings: {} };
let activeCampaign = null;

async function persistStore() {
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
        return {
            id: preset.id,
            provider: preset.provider,
            kind: 'free',
            label: preset.label,
            senderName: String(saved.senderName || '').trim(),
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
            return {
                id: String(p.id || `free-${crypto.randomUUID()}`),
                provider: preset.provider,
                kind: 'free',
                label: String(p.label || preset.label).trim(),
                senderName: String(p.senderName || '').trim(),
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
        .map((p) => ({
            id: String(p.id || `custom-${crypto.randomUUID()}`),
            provider: 'custom',
            kind: 'custom',
            label: String(p.label || p.host || 'Custom SMTP').trim(),
            senderName: String(p.senderName || '').trim(),
            email: String(p.email || '').trim(),
            host: String(p.host || '').trim(),
            port: Number(p.port) || 587,
            secure: p.secure === true,
            username: String(p.username || '').trim(),
            passwordEncrypted: String(p.passwordEncrypted || ''),
            enabled: p.enabled !== false,
            disabled: p.disabled === true
        }));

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

    return {
        autoConfig,
        deliveryMode: raw.deliveryMode === 'rotate' ? 'rotate' : 'serial-all',
        activeProfileId,
        connections: activeCount,
        waitBeforeSending: Math.max(0, Math.floor(Number(raw.waitBeforeSending) || 0)),
        retryOnError: Math.max(0, Math.min(10, Math.floor(Number(raw.retryOnError) || 0))),
        rotatePerSmtp: Math.max(1, Math.floor(Number(raw.rotatePerSmtp ?? 1) || 1)),
        sendingLimitPerMin: Math.max(0, Math.floor(Number(raw.sendingLimitPerMin ?? 60) || 0)),
        sendingLimitPerHour: Math.max(0, Math.floor(Number(raw.sendingLimitPerHour ?? 3600) || 0)),
        autoDisableSmtp: Math.max(0, Math.floor(Number(raw.autoDisableSmtp) || 0)),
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

function publicSettings() {
    const normalized = ensureNormalizedSettings(store.settings);
    const { passwordEncrypted, smtpProfiles, ...rest } = normalized;
    return {
        ...rest,
        password: '',
        smtpProfiles: smtpProfiles.map(({ passwordEncrypted: profilePwd, ...profile }) => ({
            ...profile,
            password: '',
            hasPassword: Boolean(profilePwd)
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

async function resolveSendingTransporters(settings) {
    const normalized = ensureNormalizedSettings(settings);
    const matching = normalized.smtpProfiles.filter((profile) =>
        (normalized.autoConfig === 'all' || profile.kind === normalized.autoConfig)
        && profile.enabled !== false
        && profile.disabled !== true
        && profile.host
        && profile.email
        && (profile.username || profile.email)
        && profile.passwordEncrypted
    );

    const resolved = [];
    for (const profile of matching) {
        const password = await decryptPassword(profile.passwordEncrypted);
        if (!password) continue;
        resolved.push({
            profile,
            transporter: nodemailer.createTransport(smtpOptions(profile, password))
        });
    }

    if (resolved.length === 0) {
        const fallbackPassword = await decryptPassword(normalized.passwordEncrypted);
        if (normalized.host && (normalized.username || normalized.email) && normalized.email && fallbackPassword) {
            resolved.push({
                profile: {
                    id: normalized.activeProfileId || 'default',
                    label: normalized.host,
                    senderName: normalized.senderName,
                    email: normalized.email,
                    consecutiveErrors: 0
                },
                transporter: nodemailer.createTransport(smtpOptions(normalized, fallbackPassword))
            });
        }
    }

    if (resolved.length === 0) {
        const modeLabel = normalized.autoConfig === 'custom'
            ? 'Custom SMTP'
            : (normalized.autoConfig === 'all' ? 'SMTP' : 'Free SMTP (Gmail, Yahoo, or Hotmail)');
        throw new Error(`Configure and enable at least one ${modeLabel} account with email, username, and password in App Settings.`);
    }
    return resolved;
}

function emitCampaignUpdate(campaign) {
    if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('campaign:update', campaign);
    }
}

function applyPersonalizationTags(template, recipient) {
    const first = recipient.firstName || '';
    const last = recipient.lastName || '';
    const full = `${first} ${last}`.trim();
    const replacements = {
        email: recipient.email || '',
        firstname: first,
        lastname: last,
        fullname: full,
        company: recipient.company || '',
        city: recipient.city || '',
        phone: recipient.phone || '',
        website: recipient.website || ''
    };
    return String(template || '').replace(/\{([a-zA-Z0-9_]+)\}/g, (match, key) => {
        const lower = key.toLowerCase();
        return Object.prototype.hasOwnProperty.call(replacements, lower) ? replacements[lower] : match;
    });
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
    let recipients = filterRecipients(store.contacts, mergeGlobalAndCampaignFilter(campaign));
    const maxRecipients = Math.max(0, Number(auto.maxRecipients) || 0);
    if (maxRecipients > 0) {
        recipients = recipients.slice(0, maxRecipients);
    }
    return recipients;
}

async function sleepCancellable(ms) {
    if (ms <= 0) return;
    const step = 200;
    let elapsed = 0;
    while (elapsed < ms) {
        if (activeCampaign?.stopRequested) break;
        const chunk = Math.min(step, ms - elapsed);
        await new Promise((resolve) => setTimeout(resolve, chunk));
        elapsed += chunk;
    }
}

async function runCampaign(campaign) {
    const settings = ensureNormalizedSettings(store.settings);
    let transporterEntries = [];
    const outcomes = [];
    const auto = { ...settings.defaultAutoSettings, ...(campaign.autoSettings || {}) };
    const baseDelayMs = Math.max(0, Math.min(60000, Number(auto.delayMs ?? 1000) || 0));
    const perMinDelay = settings.sendingLimitPerMin > 0 ? Math.ceil(60000 / settings.sendingLimitPerMin) : 0;
    const perHourDelay = settings.sendingLimitPerHour > 0 ? Math.ceil(3600000 / settings.sendingLimitPerHour) : 0;
    const delayMs = Math.max(baseDelayMs, perMinDelay, perHourDelay);
    const maxFailures = Math.max(0, Number(auto.stopAfterConsecutiveFailures) || 0);
    const retryLimit = Math.max(0, Number(settings.retryOnError) || 0);
    const autoDisableThreshold = Math.max(0, Number(settings.autoDisableSmtp) || 0);
    let consecutiveCampaignFailures = 0;

    try {
        transporterEntries = await resolveSendingTransporters(settings);
        const recipients = effectiveCampaignRecipients(campaign);
        const previousResults = Array.isArray(campaign.results) ? [...campaign.results] : [];
        const deliveryQueue = buildDeliveryQueue(recipients, transporterEntries, {
            mode: settings.deliveryMode,
            rotatePerSmtp: settings.rotatePerSmtp,
            skipPreviouslySent: auto.skipPreviouslySent === true,
            previousResults
        });
        const attachments = Array.isArray(campaign.attachments)
            ? campaign.attachments
                .filter((item) => item && item.path)
                .map((item) => ({ filename: item.filename || path.basename(item.path), path: item.path }))
            : [];
        campaign.status = 'sending';
        campaign.total = deliveryQueue.length;
        campaign.sent = 0;
        campaign.failed = 0;
        campaign.opened = null;
        campaign.progress = 0;
        campaign.error = '';
        campaign.finishedAt = '';
        campaign.results = [];
        campaign.startedAt = new Date().toISOString();
        await persistStore();
        emitCampaignUpdate(campaign);

        if (settings.waitBeforeSending > 0) {
            await sleepCancellable(settings.waitBeforeSending * 1000);
        }

        await sendSequentially(deliveryQueue, {
            delayMs,
            shouldStop: () => activeCampaign?.stopRequested === true,
            resolveSender: (item) => {
                if (settings.deliveryMode !== 'rotate' || !item.sender?.autoDisabled) return item.sender;
                const fallback = transporterEntries.find((entry) => !entry.autoDisabled);
                return fallback || item.sender;
            },
            send: async ({ recipient, sender: current }) => {
                if (!transporterEntries.some((entry) => !entry.autoDisabled)) {
                    throw new Error('All configured SMTP accounts were auto-disabled after repeated errors.');
                }
                if (current.autoDisabled) {
                    throw new Error(`SMTP account ${current.profile.email} was auto-disabled after repeated errors.`);
                }

                const subject = applyPersonalizationTags(campaign.subject, recipient);
                const textSource = campaign.body || htmlToPlainText(campaign.html);
                const text = applyPersonalizationTags(textSource, recipient);
                const mail = {
                    from: { name: current.profile.senderName || current.profile.email, address: current.profile.email },
                    to: recipient.email,
                    subject,
                    text,
                    attachments
                };
                if (campaign.mode !== 'text' && campaign.html) {
                    mail.html = applyPersonalizationTags(campaign.html, recipient);
                }

                let lastError;
                for (let attempt = 0; attempt <= retryLimit; attempt += 1) {
                    try {
                        const info = await current.transporter.sendMail(mail);
                        current.consecutiveErrors = 0;
                        return info;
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
            onResult: async (result, completed, total) => {
                outcomes.push(result);
                if (result.status === 'failed') consecutiveCampaignFailures += 1;
                else consecutiveCampaignFailures = 0;
                if (maxFailures > 0 && consecutiveCampaignFailures >= maxFailures && activeCampaign) {
                    activeCampaign.stopRequested = true;
                    campaign.error = `Auto-stopped after ${consecutiveCampaignFailures} consecutive failures.`;
                }
                campaign.results = outcomes;
                campaign.sent = outcomes.filter((entry) => entry.status === 'sent').length;
                campaign.failed = outcomes.filter((entry) => entry.status === 'failed').length;
                campaign.progress = total === 0 ? 100 : Math.round((completed / total) * 100);
                campaign.lastResult = result;
                await persistStore();
                emitCampaignUpdate(campaign);
            }
        });
        campaign.status = activeCampaign?.stopRequested ? 'stopped' : 'finished';
    } catch (error) {
        campaign.status = 'failed';
        campaign.error = error.message || 'SMTP connection failed.';
    } finally {
        campaign.finishedAt = new Date().toISOString();
        activeCampaign = null;
        await persistStore();
        emitCampaignUpdate(campaign);
        for (const entry of transporterEntries) {
            entry.transporter?.close();
        }
    }
}

function registerIpcHandlers() {
    ipcMain.handle('app:load-data', () => ({
        contacts: store.contacts,
        campaigns: store.campaigns,
        settings: publicSettings()
    }));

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
        await persistStore();
        return {
            ...parsed,
            duplicates: parsed.duplicates + parsed.contacts.length - contacts.length,
            imported: contacts.length,
            contacts: store.contacts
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
        await persistStore();
        return {
            invalid: parsed.invalid,
            duplicates: parsed.duplicates + parsed.contacts.length - contacts.length,
            imported: contacts.length,
            contacts: store.contacts
        };
    });

    ipcMain.handle('campaigns:save', async (_event, input) => {
        const mode = ['design', 'html', 'text'].includes(input.mode) ? input.mode : 'design';
        const html = mode === 'text' ? '' : String(input.html || '').trim();
        const body = String(input.body || '').trim() || (html ? htmlToPlainText(html) : '');
        const attachments = Array.isArray(input.attachments)
            ? input.attachments
                .filter((entry) => entry && entry.path)
                .map((entry) => ({
                    filename: String(entry.filename || path.basename(entry.path)),
                    path: String(entry.path),
                    size: Number(entry.size) || 0
                }))
            : [];
        const subject = String(input.subject || '').trim();
        const campaign = {
            id: input.id || crypto.randomUUID(),
            name: String(input.name || '').trim() || subject || 'Untitled campaign',
            subject,
            body,
            html,
            mode,
            attachments,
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
        if (!campaign.subject || (!campaign.body && !campaign.html)) {
            throw new Error('Enter a subject and message before saving.');
        }
        const existingIndex = store.campaigns.findIndex((entry) => entry.id === campaign.id);
        if (existingIndex < 0) store.campaigns.unshift(campaign);
        else store.campaigns[existingIndex] = { ...store.campaigns[existingIndex], ...campaign };
        await persistStore();
        return store.campaigns;
    });

    ipcMain.handle('campaigns:pick-attachments', async () => {
        const selection = await dialog.showOpenDialog(mainWindow, {
            title: 'Attach File',
            properties: ['openFile', 'multiSelections']
        });
        if (selection.canceled || !selection.filePaths.length) return { cancelled: true };

        const files = await Promise.all(selection.filePaths.map(async (filePath) => {
            const stat = await fs.stat(filePath);
            return {
                filename: path.basename(filePath),
                path: filePath,
                size: stat.size
            };
        }));
        return { cancelled: false, files };
    });

    ipcMain.handle('campaigns:pick-template-file', async () => {
        const selection = await dialog.showOpenDialog(mainWindow, {
            title: 'Load HTML or Text Message',
            filters: [
                { name: 'HTML & Text files (*.html, *.htm, *.txt)', extensions: ['html', 'htm', 'txt'] },
                { name: 'All files', extensions: ['*'] }
            ],
            properties: ['openFile']
        });
        if (selection.canceled || !selection.filePaths[0]) return { cancelled: true };

        const filePath = selection.filePaths[0];
        const content = decodeTextBuffer(await fs.readFile(filePath));
        const isHtml = /\.(html?|xhtml)$/i.test(filePath) || /<\s*(html|body|table|div|p|span|h[1-6])\b/i.test(content);
        return {
            cancelled: false,
            fileName: path.basename(filePath),
            content,
            isHtml
        };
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

    ipcMain.handle('campaigns:start', async (_event, id) => {
        if (activeCampaign) throw new Error('A campaign is already running. Stop it before starting another.');
        const campaign = store.campaigns.find((entry) => entry.id === id);
        if (!campaign) throw new Error('Select a campaign first.');
        if (!campaign.subject || (!campaign.body && !campaign.html)) {
            throw new Error('The campaign needs a subject and message.');
        }
        const recipients = effectiveCampaignRecipients(campaign);
        if (recipients.length === 0) {
            throw new Error('No eligible contacts match this campaign and its filter settings.');
        }
        const previewTransporters = await resolveSendingTransporters(store.settings);
        for (const entry of previewTransporters) entry.transporter.close();
        const normalizedSettings = ensureNormalizedSettings(store.settings);
        const auto = { ...normalizedSettings.defaultAutoSettings, ...(campaign.autoSettings || {}) };
        if (buildDeliveryQueue(recipients, previewTransporters, {
            mode: normalizedSettings.deliveryMode,
            rotatePerSmtp: normalizedSettings.rotatePerSmtp,
            skipPreviouslySent: auto.skipPreviouslySent === true,
            previousResults: campaign.results
        }).length === 0) {
            throw new Error('All matching recipients have already received this campaign.');
        }
        activeCampaign = { id, stopRequested: false };
        void runCampaign(campaign);
        return { started: true };
    });

    ipcMain.handle('campaigns:stop', () => {
        if (!activeCampaign) return { stopped: false };
        activeCampaign.stopRequested = true;
        return { stopped: true };
    });

    ipcMain.handle('campaigns:restart', async (_event, id) => {
        if (activeCampaign?.id === id) {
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
        if (existing.status === 'sending' || activeCampaign?.id === payload.id) {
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

    ipcMain.handle('campaigns:delete', async (_event, id) => {
        if (activeCampaign?.id === id) {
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
            nextProfiles.push({
                id: String(rawProfile.id),
                provider: String(rawProfile.provider || (rawProfile.kind === 'custom' ? 'custom' : findFreePreset(rawProfile).provider)),
                kind: rawProfile.kind === 'custom' ? 'custom' : 'free',
                label: String(rawProfile.label || rawProfile.host || 'SMTP').trim(),
                senderName: String(rawProfile.senderName || '').trim(),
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
            deliveryMode: input.deliveryMode === 'rotate' ? 'rotate' : 'serial-all',
            activeProfileId: String(input.activeProfileId || current.activeProfileId),
            connections: Math.max(1, Math.min(20, Number(input.connections) || current.connections || 3)),
            waitBeforeSending: Math.max(0, Math.floor(Number(input.waitBeforeSending) || 0)),
            retryOnError: Math.max(0, Math.min(10, Math.floor(Number(input.retryOnError) || 0))),
            rotatePerSmtp: Math.max(1, Math.floor(Number(input.rotatePerSmtp ?? 1) || 1)),
            sendingLimitPerMin: Math.max(0, Math.floor(Number(input.sendingLimitPerMin ?? 60) || 0)),
            sendingLimitPerHour: Math.max(0, Math.floor(Number(input.sendingLimitPerHour ?? 3600) || 0)),
            autoDisableSmtp: Math.max(0, Math.floor(Number(input.autoDisableSmtp) || 0)),
            smtpProfiles: nextProfiles,
            defaultAutoSettings: input.defaultAutoSettings || current.defaultAutoSettings,
            defaultFilterSettings: input.defaultFilterSettings || current.defaultFilterSettings
        });
        await persistStore();
        return publicSettings();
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

app.whenReady().then(async () => {
    storePath = path.join(app.getPath('userData'), 'zenmailer-data.json');
    try {
        const saved = JSON.parse(await fs.readFile(storePath, 'utf8'));
        store = { ...store, ...saved };
    } catch (error) {
        if (error.code !== 'ENOENT') console.error('Could not read local app data:', error);
    }
    registerIpcHandlers();
    await createWindow();
    app.on('activate', () => {
        if (BrowserWindow.getAllWindows().length === 0) void createWindow();
    });
});

app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit();
});