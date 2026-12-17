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

function buildDeliveryQueue(recipients, senders, options = {}) {
    if (!Array.isArray(recipients) || !Array.isArray(senders) || senders.length === 0) return [];
    const mode = options.mode === 'rotate' ? 'rotate' : 'serial-all';
    if (mode === 'serial-all') {
        return buildSerialDeliveryQueue(recipients, senders, options);
    }

    const rotatePerSmtp = Math.max(1, Math.floor(Number(options.rotatePerSmtp ?? 1) || 1));
    const skipPreviouslySent = options.skipPreviouslySent === true;
    const sentRecipients = new Set();
    if (skipPreviouslySent && Array.isArray(options.previousResults)) {
        for (const entry of options.previousResults) {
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

async function sendSequentially(items, options) {
    const results = [];

    for (let index = 0; index < items.length; index += 1) {
        if (options.shouldStop()) break;

        const rawItem = items[index];
        const recipient = rawItem?.recipient || rawItem;
        const resolvedSender = options.resolveSender ? options.resolveSender(rawItem) : rawItem?.sender;
        const item = rawItem?.recipient ? { recipient, sender: resolvedSender } : recipient;
        const senderEmail = String(resolvedSender?.email || resolvedSender?.profile?.email || '').trim();
        let result;
        try {
            await options.send(item);
            result = {
                email: recipient.email,
                ...(senderEmail ? { from: senderEmail } : {}),
                status: 'sent',
                error: ''
            };
        } catch (error) {
            result = {
                email: recipient.email,
                ...(senderEmail ? { from: senderEmail } : {}),
                status: 'failed',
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

module.exports = {
    buildDeliveryQueue,
    buildSerialDeliveryQueue,
    consentFromValue,
    eligibleRecipients,
    filterRecipients,
    isCampaignEligible,
    mapRowsToContacts,
    parseContactsCsv,
    sendSequentially,
    suggestImportMapping
};