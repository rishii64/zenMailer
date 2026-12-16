const test = require('node:test');
const assert = require('node:assert/strict');
const { eligibleRecipients, filterRecipients, parseContactsCsv, sendSequentially } = require('../domain');

test('CSV parsing handles quoted commas and only records explicit consent', () => {
    const result = parseContactsCsv([
        'Email,First Name,Last Name,Category,Consent',
        'sam@example.com,Sam,"Lee, Jr",Customers,yes',
        'pat@example.com,Pat,Kim,Customers,',
        'bad-address,No,Email,Customers,true'
    ].join('\n'));

    assert.equal(result.invalid, 1);
    assert.equal(result.contacts[0].lastName, 'Lee, Jr');
    assert.equal(result.contacts[0].consent, true);
    assert.equal(result.contacts[1].consent, false);
});

test('CSV import reports duplicate addresses case-insensitively', () => {
    const result = parseContactsCsv('Email,Consent\nSAM@example.com,yes\nsam@example.com,yes');
    assert.equal(result.contacts.length, 1);
    assert.equal(result.duplicates, 1);
});

test('campaign recipients must have consent, active status, and matching category', () => {
    const contacts = [
        { email: 'a@example.com', category: 'Customers', consent: true, status: 'active' },
        { email: 'b@example.com', category: 'Customers', consent: false, status: 'active' },
        { email: 'c@example.com', category: 'Customers', consent: true, status: 'unsubscribed' },
        { email: 'd@example.com', category: 'Leads', consent: true, status: 'active' }
    ];

    assert.deepEqual(eligibleRecipients(contacts, 'Customers').map((contact) => contact.email), ['a@example.com']);
    assert.deepEqual(eligibleRecipients(contacts).map((contact) => contact.email), ['a@example.com', 'd@example.com']);
});

test('delivery queue stops after a stop request and reports each result', async () => {
    const sent = [];
    const results = [];
    let stopped = false;
    const output = await sendSequentially([
        { email: 'a@example.com' },
        { email: 'b@example.com' }
    ], {
        delayMs: 0,
        shouldStop: () => stopped,
        send: async (recipient) => sent.push(recipient.email),
        onResult: (result) => {
            results.push(result);
            stopped = true;
        }
    });

    assert.deepEqual(sent, ['a@example.com']);
    assert.equal(output.length, 1);
    assert.equal(results[0].status, 'sent');
});

test('delivery queue captures per-recipient failures and continues', async () => {
    const output = await sendSequentially([
        { email: 'fail@example.com' },
        { email: 'ok@example.com' }
    ], {
        delayMs: 0,
        shouldStop: () => false,
        send: async (recipient) => {
            if (recipient.email.startsWith('fail')) throw new Error('SMTP rejected recipient');
        },
        onResult: () => {}
    });

    assert.deepEqual(output.map((result) => result.status), ['failed', 'sent']);
    assert.equal(output[0].error, 'SMTP rejected recipient');
});

test('filterRecipients applies category, company, city, and exclusion filters', () => {
    const contacts = [
        { email: 'a@acme.com', category: 'VIP', company: 'Acme Corp', city: 'Mumbai', consent: true, status: 'active' },
        { email: 'b@acme.com', category: 'VIP', company: 'Acme Corp', city: 'Delhi', consent: true, status: 'active' },
        { email: 'c@blocked.org', category: 'VIP', company: 'Acme Corp', city: 'Mumbai', consent: true, status: 'active' },
        { email: 'd@acme.com', category: 'VIP', company: 'Acme Corp', city: 'Mumbai', consent: false, status: 'active' }
    ];

    const filtered = filterRecipients(contacts, {
        category: 'VIP',
        filterSettings: {
            category: 'VIP',
            company: 'acme',
            city: 'mum',
            excludedDomains: '@blocked.org',
            excludedEmails: 'none@acme.com'
        }
    });

    assert.deepEqual(filtered.map((c) => c.email), ['a@acme.com']);
});