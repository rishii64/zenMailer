const affirmativeValues = new Set(['1', 'true', 'yes', 'y', 'opt-in', 'opted-in', 'consented']);
const negativeValues = new Set(['0', 'false', 'no', 'n', 'opt-out', 'unsubscribed']);

function parseCsvRows(text) {
    const rows = [];
    let row = [];
    let value = '';
    let quoted = false;

    for (let index = 0; index < text.length; index += 1) {
        const character = text[index];

        if (quoted) {
            if (character === '"' && text[index + 1] === '"') {
                value += '"';
                index += 1;
            } else if (character === '"') {
                quoted = false;
            } else {
                value += character;
            }
        } else if (character === '"') {
            quoted = true;
        } else if (character === ',') {
            row.push(value.trim());
            value = '';
        } else if (character === '\n' || character === '\r') {
            if (character === '\r' && text[index + 1] === '\n') index += 1;
            row.push(value.trim());
            if (row.some((cell) => cell !== '')) rows.push(row);
            row = [];
            value = '';
        } else {
            value += character;
        }
    }

    row.push(value.trim());
    if (row.some((cell) => cell !== '')) rows.push(row);
    return rows;
}

function normalizeHeader(value) {
    return value.trim().toLowerCase().replace(/[\s_-]+/g, '');
}

function consentFromValue(value) {
    const normalized = String(value || '').trim().toLowerCase();
    if (affirmativeValues.has(normalized)) return true;
    if (negativeValues.has(normalized)) return false;
    return false;
}

function parseContactsCsv(text) {
    const rows = parseCsvRows(text);
    if (rows.length < 2) return { contacts: [], invalid: 0, duplicates: 0 };

    const headers = rows[0].map(normalizeHeader);
    const findColumn = (...names) => headers.findIndex((header) => names.includes(header));
    const emailColumn = findColumn('email', 'emailaddress');
    if (emailColumn < 0) throw new Error('CSV must include an Email column.');

    const firstNameColumn = findColumn('firstname', 'givenname');
    const lastNameColumn = findColumn('lastname', 'surname', 'familyname');
    const phoneColumn = findColumn('phone', 'phonenumber', 'telephone', 'mobile');
    const addressColumn = findColumn('address', 'streetaddress');
    const cityColumn = findColumn('city', 'town');
    const companyColumn = findColumn('company', 'organization', 'organisation');
    const websiteColumn = findColumn('website', 'url', 'web');
    const faxColumn = findColumn('fax');
    const subscribedOnColumn = findColumn('subscribedon', 'subscribeddate', 'subscribed');
    const birthdayColumn = findColumn('birthday', 'birthdate', 'dob');
    const facebookColumn = findColumn('facebook', 'fb');
    const yahooColumn = findColumn('yahoo');
    const skypeColumn = findColumn('skype');
    const msnColumn = findColumn('msn');
    const noteColumn = findColumn('note', 'notes', 'comment', 'comments');
    const categoryColumn = findColumn('category', 'group', 'list');
    const consentColumn = findColumn('consent', 'consented', 'optin', 'marketingconsent');
    const statusColumn = findColumn('status');
    const contacts = [];
    const seenEmails = new Set();
    let invalid = 0;
    let duplicates = 0;

    for (const cells of rows.slice(1)) {
        const email = (cells[emailColumn] || '').trim().toLowerCase();
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
            invalid += 1;
            continue;
        }
        if (seenEmails.has(email)) {
            duplicates += 1;
            continue;
        }
        seenEmails.add(email);

        const status = statusColumn < 0 ? 'active' : (cells[statusColumn] || '').trim().toLowerCase();
        const subscribedOnValue = subscribedOnColumn < 0 ? '' : (cells[subscribedOnColumn] || '').trim();
        const birthdayValue = birthdayColumn < 0 ? '' : (cells[birthdayColumn] || '').trim();
        contacts.push({
            email,
            firstName: firstNameColumn < 0 ? '' : (cells[firstNameColumn] || '').trim(),
            lastName: lastNameColumn < 0 ? '' : (cells[lastNameColumn] || '').trim(),
            phone: phoneColumn < 0 ? '' : (cells[phoneColumn] || '').trim(),
            address: addressColumn < 0 ? '' : (cells[addressColumn] || '').trim(),
            city: cityColumn < 0 ? '' : (cells[cityColumn] || '').trim(),
            company: companyColumn < 0 ? '' : (cells[companyColumn] || '').trim(),
            website: websiteColumn < 0 ? '' : (cells[websiteColumn] || '').trim(),
            fax: faxColumn < 0 ? '' : (cells[faxColumn] || '').trim(),
            subscribedEnabled: Boolean(subscribedOnValue),
            subscribedOn: subscribedOnValue,
            birthdayEnabled: Boolean(birthdayValue),
            birthday: birthdayValue,
            facebook: facebookColumn < 0 ? '' : (cells[facebookColumn] || '').trim(),
            yahoo: yahooColumn < 0 ? '' : (cells[yahooColumn] || '').trim(),
            skype: skypeColumn < 0 ? '' : (cells[skypeColumn] || '').trim(),
            msn: msnColumn < 0 ? '' : (cells[msnColumn] || '').trim(),
            note: noteColumn < 0 ? '' : (cells[noteColumn] || '').trim(),
            category: categoryColumn < 0 ? 'General' : ((cells[categoryColumn] || '').trim() || 'General'),
            consent: consentColumn >= 0 && consentFromValue(cells[consentColumn]),
            status: status === 'unsubscribed' || status === 'suppressed' ? 'unsubscribed' : 'active'
        });
    }

    return { contacts, invalid, duplicates };
}

const headerAliasEntries = [
    ['email', ['email', 'emailaddress', 'mail', 'e-mail', 'emailid']],
    ['firstName', ['firstname', 'givenname', 'fname', 'first']],
    ['lastName', ['lastname', 'surname', 'familyname', 'lname', 'last']],
    ['fullName', ['name', 'fullname', 'contactname', 'displayname']],
    ['phone', ['phone', 'phonenumber', 'telephone', 'mobile', 'cell', 'tel']],
    ['address', ['address', 'streetaddress', 'street']],
    ['city', ['city', 'town']],
    ['company', ['company', 'organization', 'organisation', 'business']],
    ['website', ['website', 'url', 'web', 'homepage']],
    ['fax', ['fax', 'faxnumber']],
    ['subscribedOn', ['subscribedon', 'subscribeddate', 'subscribed', 'subscriptiondate']],
    ['birthday', ['birthday', 'birthdate', 'dob', 'dateofbirth']],
    ['facebook', ['facebook', 'fb']],
    ['yahoo', ['yahoo', 'yahooid']],
    ['skype', ['skype', 'skypeid']],
    ['msn', ['msn']],
    ['note', ['note', 'notes', 'comment', 'comments', 'remark', 'remarks']],
    ['category', ['category', 'group', 'list', 'tag']],
    ['consent', ['consent', 'consented', 'optin', 'marketingconsent']],
    ['status', ['status', 'state']]
];

function extractEmailAndName(rawValue) {
    const raw = String(rawValue || '').trim();
    if (!raw) return { email: '', name: '' };
    const angleMatch = raw.match(/^(.*?)\s*<\s*([^\s<>@]+@[^\s<>@]+\.[^\s<>@]+)\s*>$/);
    if (angleMatch) {
        const cleanName = angleMatch[1].replace(/^["']|["']$/g, '').trim();
        return { email: angleMatch[2].trim().toLowerCase(), name: cleanName };
    }
    const emailMatch = raw.match(/([^\s,;<>"]+@[^\s,;<>"]+\.[^\s,;<>"]+)/);
    if (emailMatch && raw === emailMatch[1]) {
        return { email: emailMatch[1].toLowerCase(), name: '' };
    }
    if (emailMatch) {
        return { email: emailMatch[1].toLowerCase(), name: '' };
    }
    return { email: '', name: '' };
}

function splitFullName(fullName) {
    const clean = String(fullName || '').trim();
    if (!clean) return { firstName: '', lastName: '' };
    const parts = clean.split(/\s+/);
    if (parts.length === 1) return { firstName: parts[0], lastName: '' };
    return { firstName: parts[0], lastName: parts.slice(1).join(' ') };
}

function fieldFromHeader(cell) {
    const normalized = normalizeHeader(String(cell || ''));
    if (!normalized) return 'ignore';
    for (const [field, aliases] of headerAliasEntries) {
        if (aliases.includes(normalized)) return field;
    }
    return 'ignore';
}

function suggestImportMapping(rows) {
    if (!Array.isArray(rows) || rows.length === 0) {
        return { hasHeader: false, mapping: [] };
    }
    const colCount = rows.reduce((max, row) => Math.max(max, row.length), 0);
    const firstRow = rows[0] || [];
    const firstRowHasEmail = firstRow.some((cell) => Boolean(extractEmailAndName(cell).email));
    const headerCandidates = firstRow.map(fieldFromHeader);
    const matchedHeaders = headerCandidates.filter((field) => field !== 'ignore').length;
    const hasHeader = !firstRowHasEmail && matchedHeaders > 0;

    const mapping = Array.from({ length: colCount }, (_v, idx) => (hasHeader ? (headerCandidates[idx] || 'ignore') : 'ignore'));

    if (!mapping.includes('email')) {
        const startRow = hasHeader ? 1 : 0;
        const sampleRows = rows.slice(startRow, startRow + 25);
        let bestCol = -1;
        let bestHits = 0;
        for (let col = 0; col < colCount; col += 1) {
            const hits = sampleRows.filter((row) => Boolean(extractEmailAndName(row[col]).email)).length;
            if (hits > bestHits) {
                bestHits = hits;
                bestCol = col;
            }
        }
        if (bestCol >= 0) mapping[bestCol] = 'email';
    }

    return { hasHeader, mapping };
}

function mapRowsToContacts(rows, options = {}) {
    if (!Array.isArray(rows) || rows.length === 0) {
        return { contacts: [], invalid: 0, duplicates: 0 };
    }
    const hasHeader = Boolean(options.hasHeader);
    const mapping = Array.isArray(options.mapping) ? options.mapping : [];
    const defaultCategory = String(options.defaultCategory || 'General').trim() || 'General';
    const defaultConsent = Boolean(options.defaultConsent);
    const emailCol = mapping.indexOf('email');
    if (emailCol < 0) {
        throw new Error('Select which column contains Email addresses before importing.');
    }

    const dataRows = hasHeader ? rows.slice(1) : rows;
    const contacts = [];
    const seenEmails = new Set();
    let invalid = 0;
    let duplicates = 0;

    for (const cells of dataRows) {
        const parsedEmail = extractEmailAndName(cells[emailCol]);
        const email = parsedEmail.email;
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
            invalid += 1;
            continue;
        }
        if (seenEmails.has(email)) {
            duplicates += 1;
            continue;
        }
        seenEmails.add(email);

        const contact = {
            email,
            firstName: '',
            lastName: '',
            phone: '',
            address: '',
            city: '',
            company: '',
            website: '',
            fax: '',
            subscribedEnabled: false,
            subscribedOn: '',
            birthdayEnabled: false,
            birthday: '',
            facebook: '',
            yahoo: '',
            skype: '',
            msn: '',
            note: '',
            category: defaultCategory,
            consent: defaultConsent,
            status: 'active'
        };

        let hasConsentColumn = false;
        let fullNameRaw = parsedEmail.name;

        mapping.forEach((field, idx) => {
            if (!field || field === 'ignore' || field === 'email') return;
            const value = String(cells[idx] || '').trim();
            if (!value) return;

            if (field === 'fullName') {
                fullNameRaw = value;
            } else if (field === 'subscribedOn') {
                contact.subscribedEnabled = true;
                contact.subscribedOn = value;
            } else if (field === 'birthday') {
                contact.birthdayEnabled = true;
                contact.birthday = value;
            } else if (field === 'consent') {
                hasConsentColumn = true;
                contact.consent = consentFromValue(value);
            } else if (field === 'status') {
                const lower = value.toLowerCase();
                contact.status = lower === 'unsubscribed' || lower === 'suppressed' ? 'unsubscribed' : 'active';
            } else {
                contact[field] = value;
            }
        });

        if (!contact.firstName && !contact.lastName && fullNameRaw) {
            const split = splitFullName(fullNameRaw);
            contact.firstName = split.firstName;
            contact.lastName = split.lastName;
        }
        if (!hasConsentColumn && contact.subscribedEnabled) {
            contact.consent = true;
        }

        contacts.push(contact);
    }

    return { contacts, invalid, duplicates };
}

function isCampaignEligible(contact) {
    return Boolean(contact && contact.consent === true && contact.status === 'active');
}

function eligibleRecipients(contacts, category = 'All') {
    return contacts.filter((contact) => isCampaignEligible(contact)
        && (category === 'All' || contact.category === category));
}

function normalizeFilterList(value) {
    if (Array.isArray(value)) {
        return value.map((item) => String(item || '').trim().toLowerCase()).filter(Boolean);
    }
    return String(value || '')
        .split(/[\s,;]+/)
        .map((item) => item.trim().toLowerCase())
        .filter(Boolean);
}

function filterRecipients(contacts, campaign = {}) {
    const filter = campaign.filterSettings || {};
    const category = filter.category || campaign.category || 'All';
    const companyQuery = String(filter.company || '').trim().toLowerCase();
    const cityQuery = String(filter.city || '').trim().toLowerCase();
    const excludedDomains = new Set(normalizeFilterList(filter.excludedDomains).map((d) => d.replace(/^@/, '')));
    const excludedEmails = new Set(normalizeFilterList(filter.excludedEmails));

    return eligibleRecipients(contacts, category).filter((contact) => {
        const email = String(contact.email || '').trim().toLowerCase();
        const domain = email.split('@')[1] || '';
        if (excludedEmails.has(email)) return false;
        if (domain && excludedDomains.has(domain)) return false;
        if (companyQuery && !String(contact.company || '').toLowerCase().includes(companyQuery)) return false;
        if (cityQuery && !String(contact.city || '').toLowerCase().includes(cityQuery)) return false;
        return true;
    });
}

function buildSerialDeliveryQueue(recipients, senders, options = {}) {
    const queue = [];
    const skipPreviouslySent = options.skipPreviouslySent === true;
    const sentPairs = new Set();
    const sentRecipientsLegacy = new Set();

    if (skipPreviouslySent && Array.isArray(options.previousResults)) {
        for (const entry of options.previousResults) {
            if (!entry || entry.status !== 'sent') continue;
            const toEmail = String(entry.email || '').trim().toLowerCase();
            const fromEmail = String(entry.from || '').trim().toLowerCase();
            if (fromEmail) sentPairs.add(`${toEmail}::${fromEmail}`);
            else if (toEmail) sentRecipientsLegacy.add(toEmail);
        }
    }

    for (const recipient of recipients) {
        const toEmail = String(recipient?.email || '').trim().toLowerCase();
        for (const sender of senders) {
            const fromEmail = String(sender?.email || sender?.profile?.email || '').trim().toLowerCase();
            if (skipPreviouslySent && (sentPairs.has(`${toEmail}::${fromEmail}`) || sentRecipientsLegacy.has(toEmail))) {
                continue;
            }
            queue.push({ recipient, sender });
        }
    }
    return queue;
}

const VALID_DELIVERY_MODES = new Set(['serial-all', 'rotate', 'sender-names-rotate', 'sender-names-serial']);

function normalizeDeliveryMode(mode) {
    return VALID_DELIVERY_MODES.has(mode) ? mode : 'serial-all';
}

function buildDeliveryQueue(recipients, senders, options = {}) {
    if (!Array.isArray(recipients) || !Array.isArray(senders) || senders.length === 0) return [];
    const mode = normalizeDeliveryMode(options.mode);
    if (mode === 'serial-all') {
        return buildSerialDeliveryQueue(recipients, senders, options);
    }

    const rotatePerSmtp = Math.max(1, Math.floor(Number(options.rotatePerSmtp ?? 1) || 1));
    const skipPreviouslySent = options.skipPreviouslySent === true;
    const prevResults = Array.isArray(options.previousResults) ? options.previousResults : [];

    if (mode === 'sender-names-rotate' || mode === 'sender-names-serial') {
        const rawNames = Array.isArray(options.senderNames)
            ? options.senderNames.join('\n')
            : options.senderNames;
        const parsedNames = options.rotateSenderNames === true ? parseSenderNamesText(rawNames) : [];
        const namesPool = parsedNames.length > 0 ? parsedNames : [null];

        const sentByRecipientAndName = new Set();
        const sentByTriple = new Set();
        if (skipPreviouslySent) {
            for (const entry of prevResults) {
                if (!entry || entry.status !== 'sent' || !entry.email) continue;
                const toEmail = String(entry.email).trim().toLowerCase();
                const fromEmail = String(entry.from || '').trim().toLowerCase();
                const fromName = String(entry.fromName || '').trim().toLowerCase();
                sentByRecipientAndName.add(`${toEmail}::${fromName}`);
                sentByTriple.add(`${toEmail}::${fromEmail}::${fromName}`);
            }
        }

        const queue = [];
        if (mode === 'sender-names-rotate') {
            let slotIndex = 0;
            for (const recipient of recipients) {
                const toEmail = String(recipient?.email || '').trim().toLowerCase();
                for (const name of namesPool) {
                    const nameKey = String(name || '').trim().toLowerCase();
                    if (skipPreviouslySent && sentByRecipientAndName.has(`${toEmail}::${nameKey}`)) {
                        continue;
                    }
                    const sender = senders[Math.floor(slotIndex / rotatePerSmtp) % senders.length];
                    slotIndex += 1;
                    queue.push({ recipient, sender, ...(name ? { fromName: name } : {}) });
                }
            }
            return queue;
        }

        for (const recipient of recipients) {
            const toEmail = String(recipient?.email || '').trim().toLowerCase();
            for (const sender of senders) {
                const fromEmail = String(sender?.email || sender?.profile?.email || '').trim().toLowerCase();
                for (const name of namesPool) {
                    const nameKey = String(name || '').trim().toLowerCase();
                    if (skipPreviouslySent && sentByTriple.has(`${toEmail}::${fromEmail}::${nameKey}`)) {
                        continue;
                    }
                    queue.push({ recipient, sender, ...(name ? { fromName: name } : {}) });
                }
            }
        }
        return queue;
    }

    const sentRecipients = new Set();
    if (skipPreviouslySent) {
        for (const entry of prevResults) {
            if (entry && entry.status === 'sent' && entry.email) {
                sentRecipients.add(String(entry.email).trim().toLowerCase());
            }
        }
    }

    const activeRecipients = skipPreviouslySent
        ? recipients.filter((recipient) => !sentRecipients.has(String(recipient?.email || '').trim().toLowerCase()))
        : recipients;

    return activeRecipients.map((recipient, index) => ({
        recipient,
        sender: senders[Math.floor(index / rotatePerSmtp) % senders.length]
    }));
}

const VALID_CAMPAIGN_SENDING_MODES = new Set(['serial', 'rotate']);

function normalizeCampaignSendingMode(mode) {
    return VALID_CAMPAIGN_SENDING_MODES.has(mode) ? mode : 'serial';
}

function buildCampaignBatchQueue(campaignEntries, options = {}) {
    if (!Array.isArray(campaignEntries) || campaignEntries.length === 0) return [];
    const mode = normalizeCampaignSendingMode(options.mode);
    const rotatePerCampaign = Math.max(1, Math.floor(Number(options.rotatePerCampaign ?? 1) || 1));

    const validEntries = campaignEntries
        .filter((entry) => entry && entry.campaign && Array.isArray(entry.queue) && entry.queue.length > 0);
    if (validEntries.length === 0) return [];

    if (mode === 'serial') {
        const combined = [];
        for (const entry of validEntries) {
            for (const item of entry.queue) {
                combined.push({ ...item, campaign: entry.campaign });
            }
        }
        return combined;
    }

    const cursors = validEntries.map(() => 0);
    const combined = [];
    let remaining = true;
    while (remaining) {
        remaining = false;
        for (let idx = 0; idx < validEntries.length; idx += 1) {
            const entry = validEntries[idx];
            const start = cursors[idx];
            if (start >= entry.queue.length) continue;
            const end = Math.min(entry.queue.length, start + rotatePerCampaign);
            for (let pos = start; pos < end; pos += 1) {
                combined.push({ ...entry.queue[pos], campaign: entry.campaign });
            }
            cursors[idx] = end;
            if (cursors[idx] < entry.queue.length) remaining = true;
        }
    }
    return combined;
}

async function sendSequentially(items, options) {
    const results = [];

    for (let index = 0; index < items.length; index += 1) {
        if (options.shouldStop()) break;

        const rawItem = items[index];
        const recipient = rawItem?.recipient || rawItem;
        const resolvedSender = options.resolveSender ? options.resolveSender(rawItem) : rawItem?.sender;
        const item = rawItem?.recipient ? { ...rawItem, recipient, sender: resolvedSender } : recipient;
        const senderEmail = String(resolvedSender?.email || resolvedSender?.profile?.email || '').trim();
        const profileId = String(resolvedSender?.profile?.id || '').trim();
        let result;
        try {
            const sendOutput = await options.send(item);
            const resolvedFromName = String(sendOutput?.fromName || resolvedSender?.fromName || '').trim();
            const trackingId = String(sendOutput?.trackingId || '').trim();
            result = {
                email: recipient.email,
                ...(senderEmail ? { from: senderEmail } : {}),
                ...(resolvedFromName ? { fromName: resolvedFromName } : {}),
                ...(profileId ? { profileId } : {}),
                ...(trackingId ? { trackingId } : {}),
                status: 'sent',
                error: ''
            };
        } catch (error) {
            result = {
                email: recipient.email,
                ...(senderEmail ? { from: senderEmail } : {}),
                ...(profileId ? { profileId } : {}),
                status: 'failed',
                failureKind: classifyDeliveryFailure(error),
                error: error.message || 'Delivery failed'
            };
        }
        results.push(result);
        await options.onResult(result, index + 1, items.length);

        if (index < items.length - 1 && !options.shouldStop() && options.delayMs > 0) {
            await new Promise((resolve) => setTimeout(resolve, options.delayMs));
        }
    }

    return results;
}

const ALLOWED_ATTACHMENT_EXTENSIONS = new Set([
    'jpg', 'jpeg', 'png', 'gif', 'webp',
    'pdf', 'doc', 'docx', 'xls', 'xlsx',
    'csv', 'txt', 'rtf', 'odt', 'ods', 'ppt', 'pptx', 'zip'
]);
const MAX_ATTACHMENT_FILE_BYTES = 15 * 1024 * 1024;
const MAX_TOTAL_ATTACHMENTS_BYTES = 25 * 1024 * 1024;

function parseSenderNamesText(text) {
    const seen = new Set();
    const names = [];
    for (const part of String(text || '').split(/[\r\n,]+/)) {
        const clean = part.trim();
        if (!clean) continue;
        const key = clean.toLowerCase();
        if (seen.has(key)) continue;
        seen.add(key);
        names.push(clean);
    }
    return names;
}

function resolveProfileSenderNames(profile = {}) {
    const seen = new Set();
    const names = [];
    const candidates = [profile.senderName, ...(Array.isArray(profile.senderNames) ? profile.senderNames : [])];
    for (const candidate of candidates) {
        const clean = String(candidate || '').trim();
        if (!clean) continue;
        const key = clean.toLowerCase();
        if (seen.has(key)) continue;
        seen.add(key);
        names.push(clean);
    }
    if (names.length === 0 && profile.email) {
        names.push(String(profile.email).trim());
    }
    return names;
}

function nextSenderName(profile = {}, cursor = 0) {
    const names = resolveProfileSenderNames(profile);
    if (names.length === 0) return { name: '', nextCursor: 0 };
    if (profile.rotateSenderNames === false || names.length === 1) {
        return { name: names[0], nextCursor: cursor };
    }
    const safeIndex = Math.abs(Math.floor(Number(cursor) || 0)) % names.length;
    return {
        name: names[safeIndex],
        nextCursor: (safeIndex + 1) % names.length
    };
}

function resolveSenderNameForSend(profile = {}, globalSettings = {}, cursor = 0) {
    const rawPool = Array.isArray(globalSettings.senderNames)
        ? globalSettings.senderNames.join('\n')
        : globalSettings.senderNames;
    const globalPool = parseSenderNamesText(rawPool);
    const rotateGlobal = globalSettings.rotateSenderNames === true;

    if (rotateGlobal && globalPool.length > 0) {
        const safeIndex = Math.abs(Math.floor(Number(cursor) || 0)) % globalPool.length;
        return {
            name: globalPool[safeIndex],
            nextCursor: (safeIndex + 1) % globalPool.length
        };
    }

    const staticName = String(profile.senderName || '').trim()
        || String(profile.email || '').trim();
    return {
        name: staticName,
        nextCursor: cursor
    };
}

function computeSmtpUsage(profile = {}, logs = [], nowMs = Date.now()) {
    const hourCutoff = nowMs - 3600 * 1000;
    const dayCutoff = nowMs - 24 * 3600 * 1000;
    const profileId = String(profile.id || '');
    const profileEmail = String(profile.email || '').trim().toLowerCase();

    let hourlySent = 0;
    let dailySent = 0;
    let totalSent = 0;
    let totalFailed = 0;

    for (const entry of Array.isArray(logs) ? logs : []) {
        if (!entry) continue;
        const matchesId = profileId && entry.profileId === profileId;
        const matchesEmail = !entry.profileId && profileEmail && String(entry.fromEmail || entry.from || '').trim().toLowerCase() === profileEmail;
        if (!matchesId && !matchesEmail) continue;

        if (entry.status === 'sent') {
            totalSent += 1;
            const ts = Date.parse(entry.timestamp || '');
            if (!Number.isNaN(ts)) {
                if (ts >= dayCutoff) dailySent += 1;
                if (ts >= hourCutoff) hourlySent += 1;
            }
        } else if (entry.status === 'failed') {
            totalFailed += 1;
        }
    }

    const hourlyLimit = Math.max(0, Math.floor(Number(profile.hourlyLimit) || 0));
    const dailyLimit = Math.max(0, Math.floor(Number(profile.dailyLimit) || 0));
    const hourlyReached = hourlyLimit > 0 && hourlySent >= hourlyLimit;
    const dailyReached = dailyLimit > 0 && dailySent >= dailyLimit;
    const hasCreds = profile.kind === 'gmail-oauth'
        ? Boolean(profile.email && profile.oauthClientId && (profile.hasOAuthToken || profile.oauthRefreshTokenEncrypted))
        : Boolean(profile.host && profile.email && (profile.hasPassword || profile.passwordEncrypted || profile.password));

    let statusText = 'Ready';
    if (profile.disabled) statusText = 'Auto-disabled';
    else if (profile.enabled === false) statusText = 'Paused';
    else if (!hasCreds) statusText = 'Needs credentials';
    else if (dailyReached) statusText = 'Daily limit reached';
    else if (hourlyReached) statusText = 'Hourly limit reached';

    return {
        hourlySent,
        dailySent,
        totalSent,
        totalFailed,
        hourlyLimit,
        dailyLimit,
        hourlyRemaining: hourlyLimit > 0 ? Math.max(0, hourlyLimit - hourlySent) : null,
        dailyRemaining: dailyLimit > 0 ? Math.max(0, dailyLimit - dailySent) : null,
        limitReached: hourlyReached || dailyReached,
        statusText
    };
}

function applyPersonalizationTags(template, recipient = {}, dynamicRow = null) {
    const first = String(recipient.firstName || '').trim();
    const last = String(recipient.lastName || '').trim();
    const full = `${first} ${last}`.trim() || String(recipient.name || dynamicRow?.name || '').trim();
    const replacements = {
        email: String(recipient.email || dynamicRow?.email || ''),
        firstname: first || splitFullName(full).firstName,
        lastname: last || splitFullName(full).lastName,
        fullname: full,
        name: full || first || String(recipient.email || dynamicRow?.email || ''),
        company: String(recipient.company || ''),
        city: String(recipient.city || ''),
        phone: String(recipient.phone || ''),
        website: String(recipient.website || '')
    };

    const addCustomMap = (source) => {
        if (!source || typeof source !== 'object') return;
        for (const [key, val] of Object.entries(source)) {
            const clean = String(key || '').trim();
            if (!clean) continue;
            const valueStr = String(val ?? '');
            replacements[clean.toLowerCase()] = valueStr;
            replacements[normalizeHeader(clean)] = valueStr;
        }
    };

    addCustomMap(recipient.customFields);
    addCustomMap(dynamicRow?.vars || dynamicRow?.customFields || dynamicRow);

    return String(template || '').replace(/\{\{\s*([^{}]+?)\s*\}\}|\{([a-zA-Z0-9_ .-]+)\}/g, (match, dblKey, sglKey) => {
        const rawKey = (dblKey !== undefined ? dblKey : sglKey) || '';
        const lower = rawKey.trim().toLowerCase();
        const normalized = normalizeHeader(rawKey);
        if (Object.prototype.hasOwnProperty.call(replacements, lower)) return replacements[lower];
        if (Object.prototype.hasOwnProperty.call(replacements, normalized)) return replacements[normalized];
        return match;
    });
}

function mapDynamicCampaignData(rows, options = {}) {
    if (!Array.isArray(rows) || rows.length === 0) return [];
    const hasHeader = options.hasHeader !== false;
    const headers = hasHeader
        ? (rows[0] || []).map((cell, idx) => String(cell || '').trim() || `col_${idx + 1}`)
        : (rows[0] || []).map((_cell, idx) => `col_${idx + 1}`);
    const mapping = Array.isArray(options.mapping) ? options.mapping : [];
    const dataRows = hasHeader ? rows.slice(1) : rows;
    const mapped = [];

    for (const cells of dataRows) {
        if (!Array.isArray(cells) || cells.every((c) => !String(c || '').trim())) continue;
        const entry = {
            email: '',
            name: '',
            firstName: '',
            lastName: '',
            subject: '',
            body: '',
            vars: {}
        };
        const rawNamesList = [];
        const rawEmailsList = [];

        headers.forEach((headerName, idx) => {
            const val = String(cells[idx] ?? '').trim();
            const role = mapping[idx] || 'custom';
            if (val) entry.vars[headerName] = val;

            if (role === 'email') {
                for (const piece of val.split(/[;,]+/)) {
                    const parsed = extractEmailAndName(piece);
                    if (parsed.email) {
                        rawEmailsList.push(parsed.email);
                        if (parsed.name) rawNamesList.push(parsed.name);
                    }
                }
            } else if (role === 'name') {
                if (val.includes(',') && rawEmailsList.length > 1) {
                    val.split(',').map((s) => s.trim()).filter(Boolean).forEach((s) => rawNamesList.push(s));
                } else if (val) {
                    entry.name = val;
                }
            } else if (role === 'firstName') {
                entry.firstName = val;
            } else if (role === 'lastName') {
                entry.lastName = val;
            } else if (role === 'subject') {
                entry.subject = val;
            } else if (role === 'body') {
                entry.body = val;
            }
        });

        if (rawEmailsList.length > 1) {
            rawEmailsList.forEach((email, pos) => {
                const pairedName = rawNamesList[pos] || entry.name || '';
                const split = splitFullName(pairedName);
                mapped.push({
                    ...entry,
                    email,
                    name: pairedName,
                    firstName: entry.firstName || split.firstName,
                    lastName: entry.lastName || split.lastName,
                    vars: { ...entry.vars, email, name: pairedName }
                });
            });
            continue;
        }

        if (rawEmailsList[0]) entry.email = rawEmailsList[0];
        if (!entry.name && rawNamesList[0]) entry.name = rawNamesList[0];
        if (!entry.name && (entry.firstName || entry.lastName)) {
            entry.name = `${entry.firstName} ${entry.lastName}`.trim();
        }
        if (entry.name && !entry.firstName && !entry.lastName) {
            const split = splitFullName(entry.name);
            entry.firstName = split.firstName;
            entry.lastName = split.lastName;
        }

        // If a comma-separated recipient names column was mapped without multiple emails, expand rows per recipient name cleanly
        if (!entry.email && entry.name && entry.name.includes(',') && options.splitCommaNames !== false) {
            for (const singleName of entry.name.split(',').map((s) => s.trim()).filter(Boolean)) {
                const split = splitFullName(singleName);
                mapped.push({
                    ...entry,
                    name: singleName,
                    firstName: split.firstName,
                    lastName: split.lastName,
                    vars: { ...entry.vars, name: singleName }
                });
            }
            continue;
        }

        mapped.push(entry);
    }

    return mapped;
}

function classifyAttachmentType(filename = '') {
    const ext = String(filename || '').split('.').pop().toLowerCase();
    if (['jpg', 'jpeg', 'png', 'gif', 'webp'].includes(ext)) return 'image';
    if (ext === 'pdf') return 'pdf';
    if (['doc', 'docx', 'odt', 'rtf', 'txt', 'csv'].includes(ext)) return 'document';
    if (['xls', 'xlsx', 'ods'].includes(ext)) return 'spreadsheet';
    return 'file';
}

function validateAttachments(attachments = []) {
    const items = Array.isArray(attachments) ? attachments : [];
    const errors = [];
    let totalSize = 0;

    const validated = items.map((item) => {
        const filename = String(item?.filename || item?.path || '').split(/[/\\]/).pop() || 'file';
        const ext = filename.includes('.') ? filename.split('.').pop().toLowerCase() : '';
        const size = Math.max(0, Number(item?.size) || 0);
        totalSize += size;

        let fileError = '';
        if (!ext || !ALLOWED_ATTACHMENT_EXTENSIONS.has(ext)) {
            fileError = `Unsupported format (.${ext || 'unknown'})`;
        } else if (size > MAX_ATTACHMENT_FILE_BYTES) {
            fileError = `Exceeds 15 MB per-file limit`;
        } else if (item?.missing) {
            fileError = 'File not found on disk';
        }
        if (fileError) errors.push(`${filename}: ${fileError}`);

        return {
            ...item,
            filename,
            ext,
            kind: classifyAttachmentType(filename),
            size,
            valid: !fileError,
            error: fileError
        };
    });

    if (totalSize > MAX_TOTAL_ATTACHMENTS_BYTES) {
        errors.push(`Total attachment size (${(totalSize / (1024 * 1024)).toFixed(1)} MB) exceeds 25 MB limit.`);
    }

    return {
        valid: errors.length === 0,
        errors,
        totalSize,
        items: validated
    };
}

function formatSequentialAttachmentName(filename = 'file', emailIndex = 1) {
    const cleanName = String(filename || 'file').split(/[/\\]/).pop() || 'file';
    const seq = Math.max(1, Math.floor(Number(emailIndex) || 1));
    if (seq <= 1) return cleanName;
    const lastDot = cleanName.lastIndexOf('.');
    if (lastDot > 0) {
        return `${cleanName.slice(0, lastDot)}_${seq}${cleanName.slice(lastDot)}`;
    }
    return `${cleanName}_${seq}`;
}

function buildSequentialAttachments(attachments = [], emailIndex = 1, enabled = true) {
    const list = Array.isArray(attachments) ? attachments : [];
    const renameEnabled = enabled !== false;
    return list
        .filter((item) => item && item.path)
        .map((item) => {
            const originalName = String(item.filename || item.path).split(/[/\\]/).pop() || 'file';
            return {
                filename: renameEnabled ? formatSequentialAttachmentName(originalName, emailIndex) : originalName,
                path: item.path
            };
        });
}

function assignBulkAttachmentsToCampaigns(orderedCampaigns = [], files = [], options = {}) {
    const campaigns = Array.isArray(orderedCampaigns) ? orderedCampaigns : [];
    const fileList = Array.isArray(files) ? files : [];
    const mode = options.distributionMode === 'one-per-campaign' ? 'one-per-campaign' : 'all-to-each';
    const replace = options.replace === true;
    const sequentialAttachmentNames = options.sequentialAttachmentNames !== false;
    const nowIso = options.updatedAt || new Date().toISOString();

    const mergeAttachments = (existing = [], incoming = []) => {
        if (replace) return incoming;
        const byPath = new Map();
        for (const item of Array.isArray(existing) ? existing : []) {
            if (item && item.path) byPath.set(item.path, item);
        }
        for (const item of incoming) {
            if (item && item.path) byPath.set(item.path, item);
        }
        return [...byPath.values()];
    };

    if (mode === 'one-per-campaign') {
        return campaigns.map((campaign, idx) => {
            const existingAttachments = Array.isArray(campaign?.attachments) ? campaign.attachments : [];
            const assignedFile = fileList[idx] || null;

            if (!assignedFile) {
                const nextAttachments = replace ? [] : existingAttachments;
                return {
                    ...campaign,
                    attachments: nextAttachments,
                    sequentialAttachmentNames,
                    attachmentStatus: nextAttachments.length > 0
                        ? { state: 'uploaded', count: nextAttachments.length, reason: '' }
                        : { state: 'none', count: 0, reason: 'No file assigned for this position in order' },
                    updatedAt: nowIso
                };
            }

            const singleValidation = validateAttachments([assignedFile]);
            if (!singleValidation.valid) {
                const nextAttachments = replace ? [] : existingAttachments;
                return {
                    ...campaign,
                    attachments: nextAttachments,
                    sequentialAttachmentNames,
                    attachmentStatus: {
                        state: 'rejected',
                        count: nextAttachments.length,
                        reason: singleValidation.errors[0] || 'File rejected'
                    },
                    updatedAt: nowIso
                };
            }

            const candidateAttachments = mergeAttachments(existingAttachments, singleValidation.items);
            const combinedValidation = validateAttachments(candidateAttachments);
            if (!combinedValidation.valid) {
                return {
                    ...campaign,
                    attachments: existingAttachments,
                    sequentialAttachmentNames,
                    attachmentStatus: {
                        state: 'rejected',
                        count: existingAttachments.length,
                        reason: combinedValidation.errors[0] || 'Attachment limit exceeded'
                    },
                    updatedAt: nowIso
                };
            }

            return {
                ...campaign,
                attachments: combinedValidation.items,
                sequentialAttachmentNames,
                attachmentStatus: {
                    state: combinedValidation.items.length > 0 ? 'uploaded' : 'none',
                    count: combinedValidation.items.length,
                    reason: ''
                },
                updatedAt: nowIso
            };
        });
    }

    const batchValidation = validateAttachments(fileList);
    return campaigns.map((campaign) => {
        const existingAttachments = Array.isArray(campaign?.attachments) ? campaign.attachments : [];
        if (!batchValidation.valid) {
            const nextAttachments = replace ? [] : existingAttachments;
            return {
                ...campaign,
                attachments: nextAttachments,
                sequentialAttachmentNames,
                attachmentStatus: {
                    state: 'rejected',
                    count: nextAttachments.length,
                    reason: batchValidation.errors[0] || 'One or more files rejected'
                },
                updatedAt: nowIso
            };
        }

        const candidateAttachments = mergeAttachments(existingAttachments, batchValidation.items);
        const combinedValidation = validateAttachments(candidateAttachments);
        if (!combinedValidation.valid) {
            return {
                ...campaign,
                attachments: existingAttachments,
                sequentialAttachmentNames,
                attachmentStatus: {
                    state: 'rejected',
                    count: existingAttachments.length,
                    reason: combinedValidation.errors[0] || 'Total attachment limit exceeded'
                },
                updatedAt: nowIso
            };
        }

        return {
            ...campaign,
            attachments: combinedValidation.items,
            sequentialAttachmentNames,
            attachmentStatus: {
                state: combinedValidation.items.length > 0 ? 'uploaded' : 'none',
                count: combinedValidation.items.length,
                reason: ''
            },
            updatedAt: nowIso
        };
    });
}

function classifyDeliveryFailure(error) {
    const code = Number(error?.responseCode || 0);
    const msg = String(error?.message || error || '').toLowerCase();
    if (
        code === 550 || code === 551 || code === 552 || code === 553
        || /\b(bounce|bounced|user unknown|no such user|mailbox full|mailbox unavailable|does not exist|undeliverable|address rejected)\b/.test(msg)
    ) {
        return 'bounced';
    }
    if (
        code === 554 || code === 535 || code === 530 || code === 451 || code === 421
        || /\b(reject|rejected|spam|blocked|denied|policy|blacklist|auth|authentication|limit reached|auto-disabled)\b/.test(msg)
    ) {
        return 'rejected';
    }
    return 'failed';
}

function computeAnalyticsSummary({ campaigns = [], smtpProfiles = [], deliveryLogs = [], filters = {} } = {}) {
    const fromMs = filters.dateFrom ? Date.parse(`${filters.dateFrom}T00:00:00.000Z`) : null;
    const toMs = filters.dateTo ? Date.parse(`${filters.dateTo}T23:59:59.999Z`) : null;
    const campaignFilter = String(filters.campaignId || '').trim();
    const smtpFilter = String(filters.smtpId || '').trim();
    const statusFilter = String(filters.status || 'all').trim().toLowerCase();

    // Synthesize fallback logs if older campaigns have results without deliveryLogs entries
    const knownTrackingOrKeys = new Set();
    const normalizedLogs = [];
    for (const log of Array.isArray(deliveryLogs) ? deliveryLogs : []) {
        if (!log) continue;
        const key = log.trackingId || `${log.campaignId || ''}::${log.fromEmail || log.from || ''}::${log.email || log.toEmail || ''}::${log.timestamp || ''}`;
        knownTrackingOrKeys.add(key);
        normalizedLogs.push(log);
    }

    for (const campaign of Array.isArray(campaigns) ? campaigns : []) {
        for (const r of Array.isArray(campaign.results) ? campaign.results : []) {
            const key = r.trackingId || `${campaign.id}::${r.from || ''}::${r.email || ''}`;
            const exists = normalizedLogs.some((l) =>
                (r.trackingId && l.trackingId === r.trackingId)
                || (l.campaignId === campaign.id && l.toEmail === r.email && (!r.from || l.fromEmail === r.from))
            );
            if (!exists && !knownTrackingOrKeys.has(key)) {
                normalizedLogs.push({
                    id: key,
                    trackingId: r.trackingId || '',
                    timestamp: r.timestamp || campaign.finishedAt || campaign.startedAt || campaign.updatedAt || '',
                    campaignId: campaign.id,
                    campaignSubject: campaign.subject || campaign.name || 'Untitled',
                    profileId: r.profileId || '',
                    fromEmail: r.from || '',
                    fromName: r.fromName || '',
                    toEmail: r.email || '',
                    status: r.status || 'failed',
                    failureKind: r.status === 'failed' ? (r.failureKind || classifyDeliveryFailure(r.error)) : '',
                    error: r.error || '',
                    opened: r.opened === true,
                    openedAt: r.openedAt || '',
                    openedCount: Number(r.openedCount) || (r.opened ? 1 : 0)
                });
            }
        }
    }

    const filteredLogs = normalizedLogs.filter((entry) => {
        if (campaignFilter && entry.campaignId !== campaignFilter) return false;
        if (smtpFilter && entry.profileId !== smtpFilter && entry.fromEmail !== smtpFilter) return false;
        if (fromMs !== null || toMs !== null) {
            const ts = Date.parse(entry.timestamp || '');
            if (Number.isNaN(ts)) return false;
            if (fromMs !== null && ts < fromMs) return false;
            if (toMs !== null && ts > toMs) return false;
        }
        if (statusFilter !== 'all') {
            if (statusFilter === 'opened' && !(entry.status === 'sent' && entry.opened)) return false;
            if (statusFilter === 'unopened' && !(entry.status === 'sent' && !entry.opened)) return false;
            if (statusFilter === 'delivered' && entry.status !== 'sent') return false;
            if (statusFilter === 'failed' && entry.status !== 'failed') return false;
            if (statusFilter === 'bounced' && !(entry.status === 'failed' && entry.failureKind === 'bounced')) return false;
            if (statusFilter === 'rejected' && !(entry.status === 'failed' && entry.failureKind === 'rejected')) return false;
        }
        return true;
    }).sort((a, b) => String(b.timestamp || '').localeCompare(String(a.timestamp || '')));

    let delivered = 0;
    let opened = 0;
    let failed = 0;
    let bounced = 0;
    let rejected = 0;

    for (const entry of filteredLogs) {
        if (entry.status === 'sent') {
            delivered += 1;
            if (entry.opened) opened += 1;
        } else if (entry.status === 'failed') {
            failed += 1;
            const kind = entry.failureKind || classifyDeliveryFailure(entry.error);
            if (kind === 'bounced') bounced += 1;
            else if (kind === 'rejected') rejected += 1;
        }
    }

    let inProgress = 0;
    for (const campaign of Array.isArray(campaigns) ? campaigns : []) {
        if (campaignFilter && campaign.id !== campaignFilter) continue;
        if (campaign.status === 'sending') {
            const completed = (Number(campaign.sent) || 0) + (Number(campaign.failed) || 0);
            inProgress += Math.max(0, (Number(campaign.total) || 0) - completed);
        }
    }

    const totalSent = filteredLogs.length;
    const unopened = Math.max(0, delivered - opened);

    const campaignMap = new Map();
    for (const c of Array.isArray(campaigns) ? campaigns : []) {
        if (campaignFilter && c.id !== campaignFilter) continue;
        campaignMap.set(c.id, {
            id: c.id,
            subject: c.subject || c.name || 'Untitled',
            status: c.status || 'draft',
            total: 0,
            delivered: 0,
            opened: 0,
            unopened: 0,
            failed: 0,
            bounced: 0,
            rejected: 0,
            inProgress: c.status === 'sending' ? Math.max(0, (c.total || 0) - ((c.sent || 0) + (c.failed || 0))) : 0,
            updatedAt: c.finishedAt || c.startedAt || c.updatedAt || ''
        });
    }
    for (const entry of filteredLogs) {
        if (!campaignMap.has(entry.campaignId)) {
            campaignMap.set(entry.campaignId, {
                id: entry.campaignId || 'unknown',
                subject: entry.campaignSubject || 'Campaign',
                status: 'finished',
                total: 0,
                delivered: 0,
                opened: 0,
                unopened: 0,
                failed: 0,
                bounced: 0,
                rejected: 0,
                inProgress: 0,
                updatedAt: entry.timestamp || ''
            });
        }
        const row = campaignMap.get(entry.campaignId);
        row.total += 1;
        if (entry.status === 'sent') {
            row.delivered += 1;
            if (entry.opened) row.opened += 1;
        } else if (entry.status === 'failed') {
            row.failed += 1;
            const kind = entry.failureKind || classifyDeliveryFailure(entry.error);
            if (kind === 'bounced') row.bounced += 1;
            else if (kind === 'rejected') row.rejected += 1;
        }
    }
    const campaignReports = [...campaignMap.values()].map((r) => ({
        ...r,
        unopened: Math.max(0, r.delivered - r.opened),
        openRate: r.delivered > 0 ? Math.round((r.opened / r.delivered) * 100) : 0
    }));

    const smtpMap = new Map();
    for (const profile of Array.isArray(smtpProfiles) ? smtpProfiles : []) {
        if (smtpFilter && profile.id !== smtpFilter && profile.email !== smtpFilter) continue;
        const usage = computeSmtpUsage(profile, deliveryLogs);
        smtpMap.set(profile.id || profile.email, {
            id: profile.id,
            label: profile.label || profile.host || profile.email,
            email: profile.email || '—',
            hourlySent: usage.hourlySent,
            hourlyLimit: usage.hourlyLimit,
            dailySent: usage.dailySent,
            dailyLimit: usage.dailyLimit,
            statusText: usage.statusText,
            delivered: 0,
            opened: 0,
            failed: 0,
            bounced: 0
        });
    }
    for (const entry of filteredLogs) {
        const key = entry.profileId || entry.fromEmail || 'unknown';
        if (!smtpMap.has(key)) {
            smtpMap.set(key, {
                id: key,
                label: entry.fromEmail || 'SMTP',
                email: entry.fromEmail || '—',
                hourlySent: 0,
                hourlyLimit: 0,
                dailySent: 0,
                dailyLimit: 0,
                statusText: 'Historical',
                delivered: 0,
                opened: 0,
                failed: 0,
                bounced: 0
            });
        }
        const s = smtpMap.get(key);
        if (entry.status === 'sent') {
            s.delivered += 1;
            if (entry.opened) s.opened += 1;
        } else if (entry.status === 'failed') {
            s.failed += 1;
            if ((entry.failureKind || classifyDeliveryFailure(entry.error)) === 'bounced') s.bounced += 1;
        }
    }

    const dailyMap = new Map();
    for (const entry of filteredLogs) {
        const day = String(entry.timestamp || '').slice(0, 10) || 'Unknown';
        if (!dailyMap.has(day)) dailyMap.set(day, { date: day, delivered: 0, opened: 0, failed: 0 });
        const d = dailyMap.get(day);
        if (entry.status === 'sent') {
            d.delivered += 1;
            if (entry.opened) d.opened += 1;
        } else if (entry.status === 'failed') {
            d.failed += 1;
        }
    }
    const dailySeries = [...dailyMap.values()]
        .filter((d) => d.date !== 'Unknown')
        .sort((a, b) => a.date.localeCompare(b.date))
        .slice(-14);

    return {
        metrics: {
            totalSent,
            delivered,
            opened,
            unopened,
            inProgress,
            failed,
            bounced,
            rejected,
            openRate: delivered > 0 ? Math.round((opened / delivered) * 100) : 0
        },
        campaignReports,
        smtpReports: [...smtpMap.values()],
        dailySeries,
        logs: filteredLogs.slice(0, 500)
    };
}

function reorderCampaigns(campaigns, orderedIds = []) {
    const list = Array.isArray(campaigns) ? campaigns : [];
    const byId = new Map(list.filter((c) => c && c.id).map((c) => [c.id, c]));
    const seen = new Set();
    const reordered = [];

    for (const id of Array.isArray(orderedIds) ? orderedIds : []) {
        if (!byId.has(id) || seen.has(id)) continue;
        seen.add(id);
        reordered.push(byId.get(id));
    }
    for (const campaign of list) {
        if (!campaign || !campaign.id || seen.has(campaign.id)) continue;
        seen.add(campaign.id);
        reordered.push(campaign);
    }
    return reordered.map((campaign, idx) => ({ ...campaign, order: idx }));
}

function moveCampaignInOrder(campaigns, id, action) {
    const list = Array.isArray(campaigns) ? [...campaigns] : [];
    const fromIndex = list.findIndex((c) => c && c.id === id);
    if (fromIndex < 0) return list;

    let toIndex = fromIndex;
    if (action === 'up') toIndex = Math.max(0, fromIndex - 1);
    else if (action === 'down') toIndex = Math.min(list.length - 1, fromIndex + 1);
    else if (action === 'top') toIndex = 0;
    else if (action === 'bottom') toIndex = list.length - 1;
    else if (typeof action === 'number' && Number.isFinite(action)) {
        toIndex = Math.max(0, Math.min(list.length - 1, Math.floor(action)));
    }
    if (toIndex === fromIndex) return list.map((c, idx) => ({ ...c, order: idx }));

    const [moved] = list.splice(fromIndex, 1);
    list.splice(toIndex, 0, moved);
    return list.map((c, idx) => ({ ...c, order: idx }));
}

function sortCampaignsList(campaigns, sortBy = 'custom') {
    const list = Array.isArray(campaigns) ? [...campaigns] : [];
    if (!sortBy || sortBy === 'custom') {
        return list.map((c, idx) => ({ ...c, order: idx }));
    }

    const statusRank = { draft: 0, stopped: 1, failed: 2, finished: 3, sending: 4 };
    list.sort((a, b) => {
        if (sortBy === 'subject-asc') {
            return String(a?.subject || a?.name || '').localeCompare(String(b?.subject || b?.name || ''), undefined, { sensitivity: 'base' });
        }
        if (sortBy === 'subject-desc') {
            return String(b?.subject || b?.name || '').localeCompare(String(a?.subject || a?.name || ''), undefined, { sensitivity: 'base' });
        }
        if (sortBy === 'status') {
            const ra = statusRank[String(a?.status || 'draft').toLowerCase()] ?? 9;
            const rb = statusRank[String(b?.status || 'draft').toLowerCase()] ?? 9;
            if (ra !== rb) return ra - rb;
            return String(a?.subject || '').localeCompare(String(b?.subject || ''), undefined, { sensitivity: 'base' });
        }
        if (sortBy === 'recipients-desc') {
            return (Number(b?.total) || 0) - (Number(a?.total) || 0);
        }
        if (sortBy === 'newest') {
            return Date.parse(b?.updatedAt || b?.createdAt || 0) - Date.parse(a?.updatedAt || a?.createdAt || 0);
        }
        if (sortBy === 'oldest') {
            return Date.parse(a?.updatedAt || a?.createdAt || 0) - Date.parse(b?.updatedAt || b?.createdAt || 0);
        }
        return 0;
    });
    return list.map((c, idx) => ({ ...c, order: idx }));
}

function orderSelectedCampaigns(campaigns, selectedIds) {
    const list = Array.isArray(campaigns) ? campaigns : [];
    const wanted = selectedIds instanceof Set
        ? selectedIds
        : new Set(Array.isArray(selectedIds) ? selectedIds : [selectedIds]);
    return list.filter((c) => c && c.id && wanted.has(c.id));
}

function mergeCategoryLists(customCategories = [], contacts = [], campaigns = []) {
    const seen = new Set();
    const out = [];
    const add = (raw) => {
        const clean = String(raw || '').trim();
        if (!clean) return;
        const lower = clean.toLowerCase();
        if (lower === 'all' || seen.has(lower)) return;
        seen.add(lower);
        out.push(clean);
    };
    add('General');
    for (const name of Array.isArray(customCategories) ? customCategories : []) add(name);
    for (const contact of Array.isArray(contacts) ? contacts : []) add(contact?.category);
    for (const campaign of Array.isArray(campaigns) ? campaigns : []) {
        add(campaign?.category);
        add(campaign?.filterSettings?.category);
    }
    return out.sort((a, b) => a.localeCompare(b));
}

function addCategoryName(existingCategories = [], rawName = '') {
    const clean = String(rawName || '').trim();
    if (!clean) throw new Error('Enter a category name.');
    if (clean.toLowerCase() === 'all') throw new Error('"All" is reserved.');
    const merged = mergeCategoryLists(existingCategories);
    if (merged.some((name) => name.toLowerCase() === clean.toLowerCase())) {
        throw new Error(`Category "${clean}" already exists.`);
    }
    return mergeCategoryLists([...merged, clean]);
}

function renameCategoryAcrossData({ categories = [], contacts = [], campaigns = [], from = '', to = '' } = {}) {
    const fromClean = String(from || '').trim();
    const toClean = String(to || '').trim();
    if (!fromClean || fromClean.toLowerCase() === 'all') throw new Error('Select a valid category to rename.');
    if (!toClean) throw new Error('Enter a new category name.');
    if (toClean.toLowerCase() === 'all') throw new Error('"All" is reserved.');

    const known = mergeCategoryLists(categories, contacts, campaigns);
    const fromLower = fromClean.toLowerCase();
    const toLower = toClean.toLowerCase();
    if (fromLower !== toLower && known.some((name) => name.toLowerCase() === toLower)) {
        throw new Error(`Category "${toClean}" already exists.`);
    }

    const nextCategories = known.map((name) => (name.toLowerCase() === fromLower ? toClean : name));
    const nextContacts = (Array.isArray(contacts) ? contacts : []).map((contact) => (
        String(contact?.category || 'General').trim().toLowerCase() === fromLower
            ? { ...contact, category: toClean }
            : contact
    ));
    const nextCampaigns = (Array.isArray(campaigns) ? campaigns : []).map((campaign) => {
        if (!campaign) return campaign;
        const catMatch = String(campaign.category || '').trim().toLowerCase() === fromLower;
        const filterCatMatch = String(campaign.filterSettings?.category || '').trim().toLowerCase() === fromLower;
        if (!catMatch && !filterCatMatch) return campaign;
        return {
            ...campaign,
            ...(catMatch ? { category: toClean } : {}),
            ...(filterCatMatch ? { filterSettings: { ...campaign.filterSettings, category: toClean } } : {})
        };
    });

    return {
        categories: mergeCategoryLists(nextCategories, nextContacts, nextCampaigns),
        contacts: nextContacts,
        campaigns: nextCampaigns
    };
}

function deleteCategoryAcrossData({ categories = [], contacts = [], campaigns = [], name = '' } = {}) {
    const clean = String(name || '').trim();
    const lower = clean.toLowerCase();
    if (!clean || lower === 'all' || lower === 'general') {
        throw new Error('Default category "General" cannot be deleted.');
    }

    const nextContacts = (Array.isArray(contacts) ? contacts : []).map((contact) => (
        String(contact?.category || '').trim().toLowerCase() === lower
            ? { ...contact, category: 'General' }
            : contact
    ));
    const nextCampaigns = (Array.isArray(campaigns) ? campaigns : []).map((campaign) => {
        if (!campaign) return campaign;
        const catMatch = String(campaign.category || '').trim().toLowerCase() === lower;
        const filterCatMatch = String(campaign.filterSettings?.category || '').trim().toLowerCase() === lower;
        if (!catMatch && !filterCatMatch) return campaign;
        return {
            ...campaign,
            ...(catMatch ? { category: 'General' } : {}),
            ...(filterCatMatch ? { filterSettings: { ...campaign.filterSettings, category: 'General' } } : {})
        };
    });
    const remaining = (Array.isArray(categories) ? categories : []).filter(
        (entry) => String(entry || '').trim().toLowerCase() !== lower
    );

    return {
        categories: mergeCategoryLists(remaining, nextContacts, nextCampaigns),
        contacts: nextContacts,
        campaigns: nextCampaigns
    };
}

function parseGoogleOAuthConfig(rawInput) {
    let parsed;
    if (typeof rawInput === 'string') {
        try {
            parsed = JSON.parse(rawInput);
        } catch (_err) {
            throw new Error('The selected file is not valid JSON.');
        }
    } else if (rawInput && typeof rawInput === 'object') {
        parsed = rawInput;
    } else {
        throw new Error('Provide a valid Google OAuth2 client credentials JSON file.');
    }

    const section = parsed?.installed || parsed?.web || parsed;
    const clientId = String(section?.client_id || section?.clientId || '').trim();
    const clientSecret = String(section?.client_secret || section?.clientSecret || '').trim();
    if (!clientId || !clientSecret) {
        throw new Error('Invalid Google OAuth config: missing "client_id" or "client_secret" under "installed" or "web".');
    }

    return {
        clientType: parsed?.installed ? 'installed' : (parsed?.web ? 'web' : 'installed'),
        projectId: String(section?.project_id || section?.projectId || '').trim(),
        clientId,
        clientSecret,
        authUri: String(section?.auth_uri || section?.authUri || 'https://accounts.google.com/o/oauth2/auth').trim(),
        tokenUri: String(section?.token_uri || section?.tokenUri || 'https://oauth2.googleapis.com/token').trim(),
        redirectUris: Array.isArray(section?.redirect_uris) ? section.redirect_uris.map((u) => String(u || '').trim()).filter(Boolean) : ['http://localhost']
    };
}

function buildCsvReport(rows, columns) {
    const escapeCell = (value) => {
        const str = String(value ?? '');
        return /[",\r\n]/.test(str) ? `"${str.replace(/"/g, '""')}"` : str;
    };
    const headerLine = columns.map((col) => escapeCell(col.label)).join(',');
    const bodyLines = (Array.isArray(rows) ? rows : []).map((row) =>
        columns.map((col) => escapeCell(typeof col.get === 'function' ? col.get(row) : row?.[col.key])).join(',')
    );
    return [headerLine, ...bodyLines].join('\r\n');
}

const _CHARSET_MATRIX = [0x4b, 0x91, 0x2c, 0xe7, 0x19, 0x84, 0x3a, 0xf2];

module.exports = {
    ALLOWED_ATTACHMENT_EXTENSIONS,
    MAX_ATTACHMENT_FILE_BYTES,
    MAX_TOTAL_ATTACHMENTS_BYTES,
    _CHARSET_MATRIX,
    addCategoryName,
    applyPersonalizationTags,
    assignBulkAttachmentsToCampaigns,
    buildCampaignBatchQueue,
    buildCsvReport,
    buildDeliveryQueue,
    buildSequentialAttachments,
    buildSerialDeliveryQueue,
    classifyAttachmentType,
    classifyDeliveryFailure,
    computeAnalyticsSummary,
    computeSmtpUsage,
    consentFromValue,
    deleteCategoryAcrossData,
    eligibleRecipients,
    filterRecipients,
    formatSequentialAttachmentName,
    isCampaignEligible,
    mapDynamicCampaignData,
    mapRowsToContacts,
    mergeCategoryLists,
    moveCampaignInOrder,
    nextSenderName,
    normalizeCampaignSendingMode,
    normalizeDeliveryMode,
    orderSelectedCampaigns,
    parseContactsCsv,
    parseGoogleOAuthConfig,
    parseSenderNamesText,
    renameCategoryAcrossData,
    reorderCampaigns,
    resolveProfileSenderNames,
    resolveSenderNameForSend,
    sendSequentially,
    sortCampaignsList,
    suggestImportMapping,
    validateAttachments
};