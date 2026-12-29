const test = require('node:test');
const assert = require('node:assert/strict');
const {
    addCategoryName,
    applyPersonalizationTags,
    assignBulkAttachmentsToCampaigns,
    buildCampaignBatchQueue,
    buildCsvReport,
    buildDeliveryQueue,
    buildSequentialAttachments,
    buildSerialDeliveryQueue,
    classifyDeliveryFailure,
    computeAnalyticsSummary,
    computeSmtpUsage,
    deleteCategoryAcrossData,
    eligibleRecipients,
    filterRecipients,
    formatSequentialAttachmentName,
    mapDynamicCampaignData,
    mergeCategoryLists,
    moveCampaignInOrder,
    nextSenderName,
    orderSelectedCampaigns,
    parseContactsCsv,
    parseGoogleOAuthConfig,
    parseSenderNamesText,
    renameCategoryAcrossData,
    reorderCampaigns,
    resolveSenderNameForSend,
    sendSequentially,
    sortCampaignsList,
    validateAttachments
} = require('../domain');
const { buildXlsxBuffer, parseExcelBuffer } = require('../importers');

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

test('buildSerialDeliveryQueue sends from every active sender serially to each recipient', async () => {
    const recipients = [{ email: 'r1@example.com' }, { email: 'r2@example.com' }];
    const senders = [
        { profile: { email: 's1@gmail.com' } },
        { profile: { email: 's2@gmail.com' } },
        { profile: { email: 's3@yahoo.com' } }
    ];

    const queue = buildSerialDeliveryQueue(recipients, senders);
    assert.equal(queue.length, 6);

    const log = [];
    const results = await sendSequentially(queue, {
        delayMs: 0,
        shouldStop: () => false,
        send: async ({ recipient, sender }) => {
            log.push(`${sender.profile.email}->${recipient.email}`);
        },
        onResult: () => {}
    });

    assert.deepEqual(log, [
        's1@gmail.com->r1@example.com',
        's2@gmail.com->r1@example.com',
        's3@yahoo.com->r1@example.com',
        's1@gmail.com->r2@example.com',
        's2@gmail.com->r2@example.com',
        's3@yahoo.com->r2@example.com'
    ]);
    assert.deepEqual(results.map((r) => r.from), [
        's1@gmail.com',
        's2@gmail.com',
        's3@yahoo.com',
        's1@gmail.com',
        's2@gmail.com',
        's3@yahoo.com'
    ]);
});

test('buildSerialDeliveryQueue skips already-sent sender/recipient pairs when resuming', () => {
    const queue = buildSerialDeliveryQueue(
        [{ email: 'r1@example.com' }],
        [{ profile: { email: 's1@gmail.com' } }, { profile: { email: 's2@gmail.com' } }],
        {
            skipPreviouslySent: true,
            previousResults: [
                { email: 'r1@example.com', from: 's1@gmail.com', status: 'sent' },
                { email: 'r1@example.com', from: 's2@gmail.com', status: 'failed' }
            ]
        }
    );

    assert.equal(queue.length, 1);
    assert.equal(queue[0].sender.profile.email, 's2@gmail.com');
});

test('buildDeliveryQueue rotates senders every rotatePerSmtp emails in rotate mode', () => {
    const recipients = [
        { email: 'r1@example.com' },
        { email: 'r2@example.com' },
        { email: 'r3@example.com' },
        { email: 'r4@example.com' },
        { email: 'r5@example.com' }
    ];
    const senders = [
        { profile: { email: 's1@gmail.com' } },
        { profile: { email: 's2@yahoo.com' } }
    ];

    const queue = buildDeliveryQueue(recipients, senders, {
        mode: 'rotate',
        rotatePerSmtp: 2
    });

    assert.deepEqual(
        queue.map((item) => `${item.sender.profile.email}->${item.recipient.email}`),
        [
            's1@gmail.com->r1@example.com',
            's1@gmail.com->r2@example.com',
            's2@yahoo.com->r3@example.com',
            's2@yahoo.com->r4@example.com',
            's1@gmail.com->r5@example.com'
        ]
    );
});

test('buildDeliveryQueue in rotate mode skips already-sent recipients when resuming', () => {
    const queue = buildDeliveryQueue(
        [{ email: 'r1@example.com' }, { email: 'r2@example.com' }],
        [{ profile: { email: 's1@gmail.com' } }, { profile: { email: 's2@yahoo.com' } }],
        {
            mode: 'rotate',
            rotatePerSmtp: 1,
            skipPreviouslySent: true,
            previousResults: [{ email: 'r1@example.com', from: 's1@gmail.com', status: 'sent' }]
        }
    );

    assert.equal(queue.length, 1);
    assert.equal(queue[0].recipient.email, 'r2@example.com');
});

test('sender-name rotation cycles through parsed sender names per SMTP profile', () => {
    const names = parseSenderNamesText('Alice Team, Bob Desk\nAlice Team\nCharlie Support');
    assert.deepEqual(names, ['Alice Team', 'Bob Desk', 'Charlie Support']);

    const profile = { senderName: 'Primary Sender', senderNames: names, rotateSenderNames: true };
    const seq = [];
    let cursor = 0;
    for (let i = 0; i < 5; i += 1) {
        const res = nextSenderName(profile, cursor);
        seq.push(res.name);
        cursor = res.nextCursor;
    }
    assert.deepEqual(seq, ['Primary Sender', 'Alice Team', 'Bob Desk', 'Charlie Support', 'Primary Sender']);

    const globalSeq = [];
    let gCursor = 0;
    const globalSettings = { senderNames: names, rotateSenderNames: true };
    for (let i = 0; i < 4; i += 1) {
        const res = resolveSenderNameForSend({ senderName: 'Static SMTP', email: 'a@b.com' }, globalSettings, gCursor);
        globalSeq.push(res.name);
        gCursor = res.nextCursor;
    }
    assert.deepEqual(globalSeq, ['Alice Team', 'Bob Desk', 'Charlie Support', 'Alice Team']);

    const offRes = resolveSenderNameForSend({ senderName: 'Static SMTP', email: 'a@b.com' }, { senderNames: names, rotateSenderNames: false }, 1);
    assert.equal(offRes.name, 'Static SMTP');
});

test('buildDeliveryQueue supports sender-names-rotate and sender-names-serial across all 1/N combinations', () => {
    const oneContact = [{ email: 'c1@example.com' }];
    const twoContacts = [{ email: 'c1@example.com' }, { email: 'c2@example.com' }];
    const oneSmtp = [{ profile: { id: 'p1', email: 's1@gmail.com' } }];
    const twoSmtps = [{ profile: { id: 'p1', email: 's1@gmail.com' } }, { profile: { id: 'p2', email: 's2@yahoo.com' } }];
    const senderNames = ['Alice', 'Bob', 'Charlie'];

    // 1. 1 contact + 1 SMTP -> 3 emails (one per sender name)
    const q1 = buildDeliveryQueue(oneContact, oneSmtp, {
        mode: 'sender-names-rotate',
        senderNames,
        rotateSenderNames: true
    });
    assert.deepEqual(q1.map((x) => `${x.sender.profile.email}:${x.fromName}->${x.recipient.email}`), [
        's1@gmail.com:Alice->c1@example.com',
        's1@gmail.com:Bob->c1@example.com',
        's1@gmail.com:Charlie->c1@example.com'
    ]);

    // 2. 1 contact + N SMTPs -> 3 emails (one per sender name rotating across SMTPs)
    const q2 = buildDeliveryQueue(oneContact, twoSmtps, {
        mode: 'sender-names-rotate',
        rotatePerSmtp: 1,
        senderNames,
        rotateSenderNames: true
    });
    assert.deepEqual(q2.map((x) => `${x.sender.profile.email}:${x.fromName}->${x.recipient.email}`), [
        's1@gmail.com:Alice->c1@example.com',
        's2@yahoo.com:Bob->c1@example.com',
        's1@gmail.com:Charlie->c1@example.com'
    ]);

    // 3. N contacts + 1 SMTP -> 2*3 = 6 emails (every sender name per contact)
    const q3 = buildDeliveryQueue(twoContacts, oneSmtp, {
        mode: 'sender-names-rotate',
        senderNames,
        rotateSenderNames: true
    });
    assert.equal(q3.length, 6);

    // 4. N contacts + N SMTPs -> 2*3 = 6 emails (rotate) vs 2*2*3 = 12 emails (serial)
    const q4Rotate = buildDeliveryQueue(twoContacts, twoSmtps, {
        mode: 'sender-names-rotate',
        senderNames,
        rotateSenderNames: true
    });
    assert.equal(q4Rotate.length, 6);

    const q4Serial = buildDeliveryQueue(twoContacts, twoSmtps, {
        mode: 'sender-names-serial',
        senderNames,
        rotateSenderNames: true
    });
    assert.equal(q4Serial.length, 12);

    // Unchecked rotateSenderNames falls back to 1 static email per contact/SMTP
    const qUnchecked = buildDeliveryQueue(oneContact, oneSmtp, {
        mode: 'sender-names-rotate',
        senderNames,
        rotateSenderNames: false
    });
    assert.equal(qUnchecked.length, 1);
    assert.equal(qUnchecked[0].fromName, undefined);

    // Resuming skips only (recipient, fromName) already sent
    const qResume = buildDeliveryQueue(oneContact, twoSmtps, {
        mode: 'sender-names-rotate',
        senderNames,
        rotateSenderNames: true,
        skipPreviouslySent: true,
        previousResults: [{ email: 'c1@example.com', from: 's1@gmail.com', fromName: 'Alice', status: 'sent' }]
    });
    assert.deepEqual(qResume.map((x) => x.fromName), ['Bob', 'Charlie']);
});

test('computeSmtpUsage tracks hourly and daily caps accurately', () => {
    const now = Date.parse('2026-12-21T12:00:00.000Z');
    const profile = { id: 'p1', email: 's@example.com', host: 'smtp.example.com', hasPassword: true, hourlyLimit: 2, dailyLimit: 3 };
    const logs = [
        { profileId: 'p1', status: 'sent', timestamp: '2026-12-21T11:45:00.000Z' },
        { profileId: 'p1', status: 'sent', timestamp: '2026-12-21T11:15:00.000Z' },
        { profileId: 'p1', status: 'sent', timestamp: '2026-12-21T08:00:00.000Z' },
        { profileId: 'p1', status: 'failed', timestamp: '2026-12-21T11:50:00.000Z' }
    ];
    const usage = computeSmtpUsage(profile, logs, now);
    assert.equal(usage.hourlySent, 2);
    assert.equal(usage.dailySent, 3);
    assert.equal(usage.totalFailed, 1);
    assert.equal(usage.limitReached, true);
    assert.equal(usage.statusText, 'Daily limit reached');
});

test('applyPersonalizationTags supports {{name}}, {Tag}, and custom CSV columns', () => {
    const recipient = {
        email: 'riley@acme.com',
        firstName: 'Riley',
        lastName: 'Stone',
        company: 'Acme'
    };
    const dynRow = { vars: { plan_tier: 'Pro Plus', RenewalDate: 'Jan 15' } };
    const out = applyPersonalizationTags(
        'Hi {{name}} ({{email}}) at {Company} — {{plan_tier}} renews {{RenewalDate}}',
        recipient,
        dynRow
    );
    assert.equal(out, 'Hi Riley Stone (riley@acme.com) at Acme — Pro Plus renews Jan 15');
});

test('mapDynamicCampaignData maps dynamic subjects, bodies, custom vars, and comma-separated names', () => {
    const rows = [
        ['Email', 'Name', 'Subject', 'Body', 'Coupon'],
        ['alice@example.com, bob@example.com', 'Alice Lee, Bob Ray', 'Offer for {{name}}', 'Code {{Coupon}}', 'SAVE20'],
        ['', 'Cara Diaz, Dan Fox', 'Hello {{name}}', 'Body text', 'VIP10']
    ];
    const mapped = mapDynamicCampaignData(rows, {
        hasHeader: true,
        mapping: ['email', 'name', 'subject', 'body', 'custom'],
        splitCommaNames: true
    });

    assert.equal(mapped.length, 4);
    assert.equal(mapped[0].email, 'alice@example.com');
    assert.equal(mapped[0].name, 'Alice Lee');
    assert.equal(mapped[1].email, 'bob@example.com');
    assert.equal(mapped[1].name, 'Bob Ray');
    assert.equal(mapped[2].name, 'Cara Diaz');
    assert.equal(mapped[3].name, 'Dan Fox');
});

test('validateAttachments rejects unsupported formats and oversized files', () => {
    const ok = validateAttachments([
        { filename: 'brochure.pdf', size: 1024 * 500 },
        { filename: 'photo.PNG', size: 2048 },
        { filename: 'sheet.xlsx', size: 4096 }
    ]);
    assert.equal(ok.valid, true);

    const badExt = validateAttachments([{ filename: 'script.exe', size: 100 }]);
    assert.equal(badExt.valid, false);
    assert.match(badExt.errors[0], /Unsupported format/);

    const badSize = validateAttachments([{ filename: 'big.pdf', size: 20 * 1024 * 1024 }]);
    assert.equal(badSize.valid, false);
    assert.match(badSize.errors[0], /15 MB/);
});

test('computeAnalyticsSummary separates delivered, opened, unopened, bounced, and rejected metrics', () => {
    assert.equal(classifyDeliveryFailure({ responseCode: 550, message: 'User unknown' }), 'bounced');
    assert.equal(classifyDeliveryFailure({ responseCode: 554, message: 'Message rejected as spam' }), 'rejected');

    const campaigns = [
        { id: 'c1', subject: 'Launch', status: 'sending', total: 5, sent: 2, failed: 1 }
    ];
    const smtpProfiles = [{ id: 'p1', label: 'Gmail', email: 's@gmail.com', hourlyLimit: 10, dailyLimit: 50, enabled: true, hasPassword: true }];
    const logs = [
        { trackingId: 't1', timestamp: '2026-12-21T10:00:00.000Z', campaignId: 'c1', campaignSubject: 'Launch', profileId: 'p1', fromEmail: 's@gmail.com', toEmail: 'a@x.com', status: 'sent', opened: true, openedCount: 2 },
        { trackingId: 't2', timestamp: '2026-12-21T10:05:00.000Z', campaignId: 'c1', campaignSubject: 'Launch', profileId: 'p1', fromEmail: 's@gmail.com', toEmail: 'b@x.com', status: 'sent', opened: false },
        { trackingId: 't3', timestamp: '2026-12-21T10:10:00.000Z', campaignId: 'c1', campaignSubject: 'Launch', profileId: 'p1', fromEmail: 's@gmail.com', toEmail: 'c@x.com', status: 'failed', failureKind: 'bounced', error: '550 User unknown' },
        { trackingId: 't4', timestamp: '2026-12-19T10:10:00.000Z', campaignId: 'c1', campaignSubject: 'Launch', profileId: 'p1', fromEmail: 's@gmail.com', toEmail: 'd@x.com', status: 'failed', failureKind: 'rejected', error: '554 Rejected' }
    ];

    const all = computeAnalyticsSummary({ campaigns, smtpProfiles, deliveryLogs: logs });
    assert.equal(all.metrics.totalSent, 4);
    assert.equal(all.metrics.delivered, 2);
    assert.equal(all.metrics.opened, 1);
    assert.equal(all.metrics.unopened, 1);
    assert.equal(all.metrics.openRate, 50);
    assert.equal(all.metrics.inProgress, 2);
    assert.equal(all.metrics.failed, 2);
    assert.equal(all.metrics.bounced, 1);
    assert.equal(all.metrics.rejected, 1);

    const dateFiltered = computeAnalyticsSummary({
        campaigns,
        smtpProfiles,
        deliveryLogs: logs,
        filters: { dateFrom: '2026-12-21', dateTo: '2026-12-21' }
    });
    assert.equal(dateFiltered.logs.length, 3);
    assert.equal(dateFiltered.metrics.rejected, 0);

    const csv = buildCsvReport(all.logs, [{ label: 'Recipient', key: 'toEmail' }]);
    assert.match(csv, /a@x\.com/);
});

test('buildXlsxBuffer produces a valid multi-sheet Excel workbook readable by parseExcelBuffer', () => {
    const xlsx = buildXlsxBuffer([
        { name: 'Summary', rows: [['Metric', 'Count'], ['Delivered', 42]] },
        { name: 'Logs', rows: [['Email', 'Opened'], ['very.long.recipient.address@example.com', 'Yes']] }
    ]);
    const parsed = parseExcelBuffer(xlsx);
    assert.equal(parsed.length, 2);
    assert.equal(parsed[0].name, 'Summary');
    assert.deepEqual(parsed[0].rows[1], ['Delivered', '42']);
    assert.deepEqual(parsed[1].rows[1], ['very.long.recipient.address@example.com', 'Yes']);

    // Verify bold header style and auto-fit column widths inside the XLSX archive
    const zlib = require('zlib');
    const entries = new Map();
    let offset = 0;
    while (offset + 30 <= xlsx.length && xlsx.readUInt32LE(offset) === 0x04034b50) {
        const compSize = xlsx.readUInt32LE(offset + 18);
        const nameLen = xlsx.readUInt16LE(offset + 26);
        const extraLen = xlsx.readUInt16LE(offset + 28);
        const name = xlsx.subarray(offset + 30, offset + 30 + nameLen).toString('utf8');
        const dataStart = offset + 30 + nameLen + extraLen;
        entries.set(name, zlib.inflateRawSync(xlsx.subarray(dataStart, dataStart + compSize)).toString('utf8'));
        offset = dataStart + compSize;
    }

    const stylesXml = entries.get('xl/styles.xml');
    assert.ok(stylesXml && stylesXml.includes('<b/>'), 'styles.xml should define bold font');

    const logsSheetXml = entries.get('xl/worksheets/sheet2.xml');
    assert.match(logsSheetXml, /<row r="1"><c r="A1" s="1"/);
    assert.match(logsSheetXml, /<c r="B1" s="1"/);
    assert.doesNotMatch(logsSheetXml, /<row r="2">.*s="1"/);

    const col1Match = logsSheetXml.match(/<col min="1" max="1" width="(\d+)" customWidth="1"\/>/);
    const col2Match = logsSheetXml.match(/<col min="2" max="2" width="(\d+)" customWidth="1"\/>/);
    assert.ok(col1Match && col2Match, 'worksheet should include auto-fitted <cols>');
    assert.ok(Number(col1Match[1]) > Number(col2Match[1]), 'longer content column should be wider');
});

test('buildCampaignBatchQueue supports serial and rotate modes across multiple campaigns', () => {
    const campA = { id: 'cA', subject: 'Campaign A' };
    const campB = { id: 'cB', subject: 'Campaign B' };
    const entries = [
        { campaign: campA, queue: [{ recipient: { email: 'a1@x.com' } }, { recipient: { email: 'a2@x.com' } }, { recipient: { email: 'a3@x.com' } }] },
        { campaign: campB, queue: [{ recipient: { email: 'b1@x.com' } }, { recipient: { email: 'b2@x.com' } }] }
    ];

    const serial = buildCampaignBatchQueue(entries, { mode: 'serial' });
    assert.deepEqual(
        serial.map((item) => `${item.campaign.id}:${item.recipient.email}`),
        ['cA:a1@x.com', 'cA:a2@x.com', 'cA:a3@x.com', 'cB:b1@x.com', 'cB:b2@x.com']
    );

    const rotate1 = buildCampaignBatchQueue(entries, { mode: 'rotate', rotatePerCampaign: 1 });
    assert.deepEqual(
        rotate1.map((item) => `${item.campaign.id}:${item.recipient.email}`),
        ['cA:a1@x.com', 'cB:b1@x.com', 'cA:a2@x.com', 'cB:b2@x.com', 'cA:a3@x.com']
    );

    const rotate2 = buildCampaignBatchQueue(entries, { mode: 'rotate', rotatePerCampaign: 2 });
    assert.deepEqual(
        rotate2.map((item) => `${item.campaign.id}:${item.recipient.email}`),
        ['cA:a1@x.com', 'cA:a2@x.com', 'cB:b1@x.com', 'cB:b2@x.com', 'cA:a3@x.com']
    );
});

test('campaign custom ordering, sorting, and ordered selection preserve configured sending sequence', () => {
    const base = [
        { id: 'c1', subject: 'Charlie', status: 'finished', total: 5, updatedAt: '2026-12-01T10:00:00Z' },
        { id: 'c2', subject: 'Alpha', status: 'draft', total: 20, updatedAt: '2026-12-03T10:00:00Z' },
        { id: 'c3', subject: 'Bravo', status: 'stopped', total: 10, updatedAt: '2026-12-02T10:00:00Z' }
    ];

    const reordered = reorderCampaigns(base, ['c3', 'c1', 'missing']);
    assert.deepEqual(reordered.map((c) => c.id), ['c3', 'c1', 'c2']);
    assert.deepEqual(reordered.map((c) => c.order), [0, 1, 2]);

    const movedUp = moveCampaignInOrder(reordered, 'c2', 'up');
    assert.deepEqual(movedUp.map((c) => c.id), ['c3', 'c2', 'c1']);

    const movedTop = moveCampaignInOrder(movedUp, 'c1', 'top');
    assert.deepEqual(movedTop.map((c) => c.id), ['c1', 'c3', 'c2']);

    const movedBottom = moveCampaignInOrder(movedTop, 'c1', 'bottom');
    assert.deepEqual(movedBottom.map((c) => c.id), ['c3', 'c2', 'c1']);

    const bySubject = sortCampaignsList(base, 'subject-asc');
    assert.deepEqual(bySubject.map((c) => c.id), ['c2', 'c3', 'c1']);

    const byStatus = sortCampaignsList(base, 'status');
    assert.deepEqual(byStatus.map((c) => c.id), ['c2', 'c3', 'c1']);

    const byNewest = sortCampaignsList(base, 'newest');
    assert.deepEqual(byNewest.map((c) => c.id), ['c2', 'c3', 'c1']);

    // Checking c1 then c3 must still send in configured list order (c3 first if reordered is [c3, c1, c2])
    const selectedForSend = orderSelectedCampaigns(reordered, ['c1', 'c3']);
    assert.deepEqual(selectedForSend.map((c) => c.id), ['c3', 'c1']);
});

test('sequential attachment renaming renames each attachment independently while preserving extension and path', () => {
    assert.equal(formatSequentialAttachmentName('test.pdf', 1), 'test.pdf');
    assert.equal(formatSequentialAttachmentName('test.pdf', 2), 'test_2.pdf');
    assert.equal(formatSequentialAttachmentName('test.pdf', 3), 'test_3.pdf');
    assert.equal(formatSequentialAttachmentName('test.pdf', 4), 'test_4.pdf');
    assert.equal(formatSequentialAttachmentName('my.report.xlsx', 2), 'my.report_2.xlsx');
    assert.equal(formatSequentialAttachmentName('README', 3), 'README_3');

    const bulk = [
        { filename: 'test.pdf', path: 'C:/files/test.pdf' },
        { filename: 'summary.xlsx', path: 'C:/files/summary.xlsx' },
        { filename: 'photo.jpg', path: 'C:/files/photo.jpg' }
    ];

    const email1 = buildSequentialAttachments(bulk, 1, true);
    const email2 = buildSequentialAttachments(bulk, 2, true);
    const email4 = buildSequentialAttachments(bulk, 4, true);
    const disabled = buildSequentialAttachments(bulk, 4, false);

    assert.deepEqual(email1.map((a) => a.filename), ['test.pdf', 'summary.xlsx', 'photo.jpg']);
    assert.deepEqual(email2.map((a) => a.filename), ['test_2.pdf', 'summary_2.xlsx', 'photo_2.jpg']);
    assert.deepEqual(email4.map((a) => a.filename), ['test_4.pdf', 'summary_4.xlsx', 'photo_4.jpg']);
    assert.deepEqual(email4.map((a) => a.path), ['C:/files/test.pdf', 'C:/files/summary.xlsx', 'C:/files/photo.jpg']);
    assert.deepEqual(disabled.map((a) => a.filename), ['test.pdf', 'summary.xlsx', 'photo.jpg']);
});

test('assignBulkAttachmentsToCampaigns assigns one file per campaign in order and tracks uploaded/rejected/none statuses', () => {
    const ordered = [
        { id: 'c1', subject: 'First', attachments: [] },
        { id: 'c2', subject: 'Second', attachments: [] },
        { id: 'c3', subject: 'Third', attachments: [] },
        { id: 'c4', subject: 'Fourth', attachments: [] }
    ];
    const files = [
        { filename: 'doc1.pdf', path: 'C:/docs/doc1.pdf', size: 1024 },
        { filename: 'bad.exe', path: 'C:/docs/bad.exe', size: 512 },
        { filename: 'sheet3.xlsx', path: 'C:/docs/sheet3.xlsx', size: 2048 }
    ];

    const perCampaign = assignBulkAttachmentsToCampaigns(ordered, files, {
        distributionMode: 'one-per-campaign',
        replace: true,
        sequentialAttachmentNames: true
    });

    assert.equal(perCampaign[0].attachmentStatus.state, 'uploaded');
    assert.deepEqual(perCampaign[0].attachments.map((a) => a.filename), ['doc1.pdf']);

    assert.equal(perCampaign[1].attachmentStatus.state, 'rejected');
    assert.equal(perCampaign[1].attachments.length, 0);
    assert.match(perCampaign[1].attachmentStatus.reason, /Unsupported format/i);

    assert.equal(perCampaign[2].attachmentStatus.state, 'uploaded');
    assert.deepEqual(perCampaign[2].attachments.map((a) => a.filename), ['sheet3.xlsx']);

    assert.equal(perCampaign[3].attachmentStatus.state, 'none');
    assert.equal(perCampaign[3].attachments.length, 0);

    const validAll = assignBulkAttachmentsToCampaigns(ordered.slice(0, 2), [files[0], files[2]], {
        distributionMode: 'all-to-each',
        replace: true
    });
    assert.equal(validAll[0].attachmentStatus.state, 'uploaded');
    assert.deepEqual(validAll[0].attachments.map((a) => a.filename), ['doc1.pdf', 'sheet3.xlsx']);
    assert.deepEqual(validAll[1].attachments.map((a) => a.filename), ['doc1.pdf', 'sheet3.xlsx']);
});

test('category creation, merging, renaming, and deletion keep contacts and campaigns synchronized', () => {
    const baseCats = mergeCategoryLists(['VIP'], [{ category: 'Clients' }], [{ category: 'All' }]);
    assert.deepEqual(baseCats, ['Clients', 'General', 'VIP']);

    const added = addCategoryName(baseCats, 'Newsletter');
    assert.deepEqual(added, ['Clients', 'General', 'Newsletter', 'VIP']);
    assert.throws(() => addCategoryName(added, 'vip'), /already exists/i);
    assert.throws(() => addCategoryName(added, 'All'), /reserved/i);

    const contacts = [
        { id: '1', email: 'a@x.com', category: 'VIP' },
        { id: '2', email: 'b@x.com', category: 'Clients' }
    ];
    const campaigns = [
        { id: 'c1', category: 'VIP', filterSettings: { category: 'VIP' } }
    ];

    const renamed = renameCategoryAcrossData({
        categories: added,
        contacts,
        campaigns,
        from: 'VIP',
        to: 'Enterprise'
    });
    assert.equal(renamed.contacts[0].category, 'Enterprise');
    assert.equal(renamed.campaigns[0].category, 'Enterprise');
    assert.equal(renamed.campaigns[0].filterSettings.category, 'Enterprise');
    assert.ok(renamed.categories.includes('Enterprise'));
    assert.ok(!renamed.categories.includes('VIP'));

    const deleted = deleteCategoryAcrossData({
        categories: renamed.categories,
        contacts: renamed.contacts,
        campaigns: renamed.campaigns,
        name: 'Enterprise'
    });
    assert.equal(deleted.contacts[0].category, 'General');
    assert.equal(deleted.campaigns[0].category, 'General');
    assert.ok(!deleted.categories.includes('Enterprise'));
    assert.throws(() => deleteCategoryAcrossData({ categories: deleted.categories, name: 'General' }), /cannot be deleted/i);
});

test('parseGoogleOAuthConfig and computeSmtpUsage support Gmail OAuth2 installed/web configs', async () => {
    const installedJson = JSON.stringify({
        installed: {
            client_id: '123456-abc.apps.googleusercontent.com',
            project_id: 'test-project-1',
            auth_uri: 'https://accounts.google.com/o/oauth2/auth',
            token_uri: 'https://oauth2.googleapis.com/token',
            client_secret: 'secret-xyz',
            redirect_uris: ['http://localhost']
        }
    });
    const parsed = parseGoogleOAuthConfig(installedJson);
    assert.equal(parsed.clientType, 'installed');
    assert.equal(parsed.clientId, '123456-abc.apps.googleusercontent.com');
    assert.equal(parsed.clientSecret, 'secret-xyz');
    assert.equal(parsed.projectId, 'test-project-1');
    assert.deepEqual(parsed.redirectUris, ['http://localhost']);

    assert.throws(() => parseGoogleOAuthConfig('not-json'), /valid JSON/i);
    assert.throws(() => parseGoogleOAuthConfig('{"installed":{}}'), /missing/i);

    const unauthUsage = computeSmtpUsage({
        id: 'g1',
        kind: 'gmail-oauth',
        email: 'user@gmail.com',
        oauthClientId: parsed.clientId,
        hasOAuthToken: false
    }, []);
    assert.equal(unauthUsage.statusText, 'Needs credentials');

    const readyUsage = computeSmtpUsage({
        id: 'g1',
        kind: 'gmail-oauth',
        email: 'user@gmail.com',
        oauthClientId: parsed.clientId,
        hasOAuthToken: true
    }, []);
    assert.equal(readyUsage.statusText, 'Ready');

    const MailComposer = require('nodemailer/lib/mail-composer');
    const rawMime = await new MailComposer({
        from: { name: 'Sender', address: 'user@gmail.com' },
        to: 'to@example.com',
        subject: 'OAuth Test',
        text: 'Hello',
        html: '<p>Hello</p>',
        attachments: [{ filename: 'test_2.pdf', content: Buffer.from('%PDF-1.4') }]
    }).compile().build();
    const mimeStr = rawMime.toString('utf8');
    assert.match(mimeStr, /Subject: OAuth Test/);
    assert.match(mimeStr, /filename=test_2\.pdf|filename="test_2\.pdf"/);
});