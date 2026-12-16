const { app, BrowserWindow, clipboard, dialog, ipcMain, safeStorage } = require('electron');
const nodemailer = require('nodemailer');
const crypto = require('node:crypto');
const fs = require('node:fs/promises');
const path = require('node:path');
const {
    eligibleRecipients,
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

function publicSettings() {
    const { passwordEncrypted, ...settings } = store.settings;
    return { ...settings, password: '' };
}

function decryptPassword(encoded = '') {
    if (!encoded || !safeStorage.isEncryptionAvailable()) return '';
    return safeStorage.decryptString(Buffer.from(encoded, 'base64'));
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
    if (!settings.host || !settings.username || !settings.email || !password) {
        throw new Error('Complete the sender email, SMTP host, username, and password in App Settings.');
    }
    return {
        host: settings.host,
        port: Number(settings.port) || 587,
        secure: settings.secure === true,
        auth: { user: settings.username, pass: password }
    };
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

async function runCampaign(campaign) {
    const settings = store.settings;
    let transporter;
    const outcomes = [];

    try {
        const password = decryptPassword(settings.passwordEncrypted);
        transporter = nodemailer.createTransport(smtpOptions(settings, password));
        const recipients = eligibleRecipients(store.contacts, campaign.category);
        const attachments = Array.isArray(campaign.attachments)
            ? campaign.attachments
                .filter((item) => item && item.path)
                .map((item) => ({ filename: item.filename || path.basename(item.path), path: item.path }))
            : [];
        campaign.status = 'sending';
        campaign.total = recipients.length;
        campaign.sent = 0;
        campaign.failed = 0;
        campaign.opened = null;
        campaign.results = [];
        campaign.startedAt = new Date().toISOString();
        await persistStore();
        emitCampaignUpdate(campaign);

        await sendSequentially(recipients, {
            delayMs: 1000,
            shouldStop: () => activeCampaign?.stopRequested === true,
            send: async (recipient) => {
                const subject = applyPersonalizationTags(campaign.subject, recipient);
                const textSource = campaign.body || htmlToPlainText(campaign.html);
                const text = applyPersonalizationTags(textSource, recipient);
                const mail = {
                    from: { name: settings.senderName || settings.email, address: settings.email },
                    to: recipient.email,
                    subject,
                    text,
                    attachments
                };
                if (campaign.mode !== 'text' && campaign.html) {
                    mail.html = applyPersonalizationTags(campaign.html, recipient);
                }
                return transporter.sendMail(mail);
            },
            onResult: async (result, completed, total) => {
                outcomes.push(result);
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
        transporter?.close();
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
        if (eligibleRecipients(store.contacts, campaign.category).length === 0) {
            throw new Error('No eligible contacts have explicit consent in this category.');
        }
        smtpOptions(store.settings, decryptPassword(store.settings.passwordEncrypted));
        activeCampaign = { id, stopRequested: false };
        void runCampaign(campaign);
        return { started: true };
    });

    ipcMain.handle('campaigns:stop', () => {
        if (!activeCampaign) return { stopped: false };
        activeCampaign.stopRequested = true;
        return { stopped: true };
    });

    ipcMain.handle('settings:save', async (_event, input) => {
        const password = String(input.password || '');
        const previousEncrypted = store.settings.passwordEncrypted || '';
        if (password && !safeStorage.isEncryptionAvailable()) {
            throw new Error('Secure credential storage is unavailable on this system; SMTP settings were not saved.');
        }
        const passwordEncrypted = password
            ? safeStorage.encryptString(password).toString('base64')
            : previousEncrypted;
        store.settings = {
            senderName: String(input.senderName || '').trim(),
            email: String(input.email || '').trim(),
            host: String(input.host || '').trim(),
            port: Number(input.port) || 587,
            secure: input.secure === true,
            username: String(input.username || '').trim(),
            passwordEncrypted
        };
        await persistStore();
        return publicSettings();
    });

    ipcMain.handle('settings:test-smtp', async (_event, input) => {
        const password = String(input.password || '') || decryptPassword(store.settings.passwordEncrypted);
        const transporter = nodemailer.createTransport(smtpOptions(input, password));
        try {
            await transporter.verify();
            return { ok: true, message: 'SMTP connection verified.' };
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