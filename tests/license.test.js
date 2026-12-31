const test = require('node:test');
const assert = require('node:assert/strict');
const {
    DEFAULT_ADMIN_PASSWORD,
    DEFAULT_ADMIN_USER_ID,
    DEFAULT_LICENSE_KEY,
    generateLicenseKey,
    hashPassword,
    normalizeServerUrl,
    redactSecrets,
    verifyPassword
} = require('../license-common');
const { LicenseService, createMemoryLicenseStore } = require('../license-service');
const { SHARED_WORKSPACE_KEY, createAppDataModels, createMemoryAppDataStore } = require('../app-data-models');
const { sealRuntimeBuffer, unsealRuntimeBuffer } = require('../runtime-vault');
const { createLicenseHttpServer } = require('../license-server');
const { LicenseHttpClient } = require('../license-client');

async function createTestService(options = {}) {
    const store = createMemoryLicenseStore();
    const service = new LicenseService(store, options);
    await service.seedDefaultsIfEmpty();
    return service;
}

test('password hashing uses salted scrypt and server URL normalization rejects invalid protocols', () => {
    const h1 = hashPassword('StrongPass!1');
    const h2 = hashPassword('StrongPass!1');
    assert.ok(h1.startsWith('scrypt:'));
    assert.notEqual(h1, h2);
    assert.equal(verifyPassword('StrongPass!1', h1), true);
    assert.equal(verifyPassword('WrongPass!1', h1), false);

    assert.equal(normalizeServerUrl('https://license.example.com/'), 'https://license.example.com');
    assert.throws(() => normalizeServerUrl('ftp://invalid.example.com'), /http:\/\/ or https:\/\//i);
    assert.throws(() => normalizeServerUrl('not-a-url'), /valid license server URL/i);
});

test('default seed initializes admin user and single-machine license without plaintext passwords', async () => {
    const service = await createTestService();
    const licenses = await service.listLicenses();
    const users = await service.listUsers();

    assert.equal(licenses.length, 1);
    assert.equal(licenses[0].licenseKey, DEFAULT_LICENSE_KEY);
    assert.equal(licenses[0].maxMachines, 1);
    assert.equal(licenses[0].isAdminLicense, true);

    assert.equal(users.length, 1);
    assert.equal(users[0].userId, DEFAULT_ADMIN_USER_ID);
    assert.equal(users[0].role, 'admin');
    assert.equal(users[0].passwordHash, undefined, 'listUsers must never expose passwordHash');
});

test('enforces single-machine binding, rejects concurrent device, and allows transfer after deactivation', async () => {
    const service = await createTestService();

    const loginA = await service.activateAndLogin({
        userId: DEFAULT_ADMIN_USER_ID,
        password: DEFAULT_ADMIN_PASSWORD,
        licenseKey: DEFAULT_LICENSE_KEY,
        machineId: 'DEV-AAAA1111',
        machineName: 'Workstation-A',
        platform: 'win32 x64'
    });
    assert.equal(loginA.ok, true);
    assert.equal(loginA.session.machineId, 'DEV-AAAA1111');

    const validA = await service.validateSession({ sessionToken: loginA.sessionToken, machineId: 'DEV-AAAA1111' });
    assert.equal(validA.valid, true);

    const replayB = await service.validateSession({ sessionToken: loginA.sessionToken, machineId: 'DEV-BBBB2222' });
    assert.equal(replayB.valid, false);
    assert.match(replayB.reason, /different device/i);

    await assert.rejects(
        () => service.activateAndLogin({
            userId: DEFAULT_ADMIN_USER_ID,
            password: DEFAULT_ADMIN_PASSWORD,
            licenseKey: DEFAULT_LICENSE_KEY,
            machineId: 'DEV-BBBB2222',
            machineName: 'Laptop-B'
        }),
        /already active on another device/i
    );

    const deact = await service.deactivateSession({ sessionToken: loginA.sessionToken, machineId: 'DEV-AAAA1111' });
    assert.equal(deact.deactivated, true);
    assert.equal((await service.validateSession({ sessionToken: loginA.sessionToken, machineId: 'DEV-AAAA1111' })).valid, false);

    const loginB = await service.activateAndLogin({
        userId: DEFAULT_ADMIN_USER_ID,
        password: DEFAULT_ADMIN_PASSWORD,
        machineId: 'DEV-BBBB2222',
        machineName: 'Laptop-B'
    });
    assert.equal(loginB.ok, true);
    assert.equal(loginB.session.machineId, 'DEV-BBBB2222');

    const auditEvents = (await service.listAuditLogs(20)).map((e) => e.eventType);
    assert.ok(auditEvents.includes('activation'));
    assert.ok(auditEvents.includes('concurrent_blocked'));
    assert.ok(auditEvents.includes('device_rejected'));
    assert.ok(auditEvents.includes('deactivation'));
});

test('validates credentials, mismatched license keys, maxUsers limits, and admin protections', async () => {
    const service = await createTestService();
    const key2 = generateLicenseKey();
    const lic2 = await service.createLicense({
        licenseKey: key2,
        label: 'Single Seat',
        maxUsers: 1,
        maxMachines: 1,
        validityDays: 30
    });

    const user1 = await service.createUser({
        userId: 'alice@company.com',
        displayName: 'Alice',
        password: 'Password123!',
        role: 'user',
        licenseId: lic2.id
    });
    assert.equal(user1.userId, 'alice@company.com');

    await assert.rejects(
        () => service.createUser({ userId: 'bob@company.com', password: 'Password123!', licenseId: lic2.id }),
        /max user limit/i
    );

    await assert.rejects(
        () => service.activateAndLogin({ userId: 'alice@company.com', password: 'WrongPassword', licenseKey: key2, machineId: 'DEV-ALICE1' }),
        /Invalid User ID or password/i
    );

    await assert.rejects(
        () => service.activateAndLogin({ userId: 'alice@company.com', password: 'Password123!', licenseKey: DEFAULT_LICENSE_KEY, machineId: 'DEV-ALICE1' }),
        /not assigned to this user/i
    );

    const adminLic = (await service.listLicenses()).find((l) => l.licenseKey === DEFAULT_LICENSE_KEY);
    await assert.rejects(() => service.updateLicense({ id: adminLic.id, status: 'suspended' }), /administrator license cannot be suspended or revoked/i);
    await assert.rejects(() => service.updateLicense({ id: adminLic.id, status: 'revoked' }), /administrator license cannot be suspended or revoked/i);

    const adminUser = (await service.listUsers()).find((u) => u.userId === DEFAULT_ADMIN_USER_ID);
    await assert.rejects(() => service.updateUser({ id: adminUser.id, status: 'disabled' }), /at least one active administrator/i);
});

test('enforces validity period expiry and works end-to-end over central HTTP server + client', async () => {
    let clock = new Date('2026-01-01T00:00:00.000Z');
    const service = await createTestService({ now: () => clock });
    const server = createLicenseHttpServer(service);

    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const port = server.address().port;
    const serverUrl = `http://127.0.0.1:${port}`;

    try {
        const clientA = new LicenseHttpClient({
            serverUrl,
            getDeviceInfo: () => ({ machineId: 'DEV-HTTP-A', machineName: 'HTTP-Box-A', platform: 'win32 x64' })
        });
        const clientB = new LicenseHttpClient({
            serverUrl,
            getDeviceInfo: () => ({ machineId: 'DEV-HTTP-B', machineName: 'HTTP-Box-B', platform: 'win32 x64' })
        });

        const health = await clientA.checkHealth();
        assert.equal(health.ok, true);
        assert.equal(health.db, 'mongoose');

        // Login via HTTP on Device A
        const loginA = await clientA.activateAndLogin({
            userId: DEFAULT_ADMIN_USER_ID,
            password: DEFAULT_ADMIN_PASSWORD,
            licenseKey: DEFAULT_LICENSE_KEY
        });
        assert.equal(loginA.ok, true);
        assert.equal(loginA.session.machineId, 'DEV-HTTP-A');

        // Create a 7-day trial license + user via Admin HTTP endpoints
        const trialLic = await clientA.createLicense(loginA.sessionToken, {
            label: 'Trial HTTP',
            maxUsers: 1,
            maxMachines: 1,
            validityDays: 7
        });
        await clientA.createUser(loginA.sessionToken, {
            userId: 'remote@company.com',
            password: 'RemoteUser123!',
            role: 'user',
            licenseId: trialLic.id
        });

        // Concurrent login from Device B on same trial license after Device B activates must fail on Device A
        const trialLoginB = await clientB.activateAndLogin({
            userId: 'remote@company.com',
            password: 'RemoteUser123!'
        });
        assert.equal(trialLoginB.ok, true);

        await assert.rejects(
            () => clientA.activateAndLogin({ userId: 'remote@company.com', password: 'RemoteUser123!' }),
            /already active on another device/i
        );

        // Regular user cannot call admin endpoints
        await assert.rejects(
            () => clientB.getAdminOverview(trialLoginB.sessionToken),
            /administrator privileges/i
        );

        // Advance 8 days -> trial session becomes invalid
        clock = new Date('2026-01-09T00:00:00.000Z');
        const expiredCheck = await clientB.validateSession({ sessionToken: trialLoginB.sessionToken });
        assert.equal(expiredCheck.valid, false);
        assert.match(expiredCheck.reason, /expired/i);

        // Deactivate Device A admin session -> Device B can activate admin license
        await clientA.deactivateSession({ sessionToken: loginA.sessionToken });
        const adminLoginB = await clientB.activateAndLogin({
            userId: DEFAULT_ADMIN_USER_ID,
            password: DEFAULT_ADMIN_PASSWORD,
            licenseKey: DEFAULT_LICENSE_KEY
        });
        assert.equal(adminLoginB.ok, true);
        assert.equal(adminLoginB.session.machineId, 'DEV-HTTP-B');
    } finally {
        await new Promise((resolve) => server.close(resolve));
    }
});

test('app-data routes store and isolate contacts, campaigns, categories, settings, and logs over HTTP', async () => {
    assert.equal(SHARED_WORKSPACE_KEY, 'shared');
    assert.equal(
        redactSecrets('connect failed mongodb+srv://alice:SuperSecret@cluster0.example.net/zenMailer'),
        'connect failed mongodb+srv://***@cluster0.example.net/zenMailer'
    );
    const models = createAppDataModels();
    await new models.Contact({ licenseId: 'lic-1', id: 'c1', email: 'alice@example.com' }).validate();
    await new models.Campaign({ licenseId: 'lic-1', id: 'cmp-1', order: 0 }).validate();
    await new models.Category({ licenseId: 'lic-1', name: 'VIP' }).validate();
    await new models.AppSetting({ licenseId: 'lic-1', settings: { connections: 3 } }).validate();
    await new models.DeliveryLog({ licenseId: 'lic-1', id: 'log-1', trackingId: 'trk-1' }).validate();

    const service = await createTestService();
    const appDataStore = createMemoryAppDataStore();
    const server = createLicenseHttpServer(service, appDataStore);
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));

    try {
        const port = server.address().port;
        const serverUrl = `http://127.0.0.1:${port}`;
        const adminClient = new LicenseHttpClient({
            serverUrl,
            getDeviceInfo: () => ({ machineId: 'DEV-DATA-A', machineName: 'DataBox-A', platform: 'win32 x64' })
        });
        const userClient = new LicenseHttpClient({
            serverUrl,
            getDeviceInfo: () => ({ machineId: 'DEV-DATA-B', machineName: 'DataBox-B', platform: 'win32 x64' })
        });

        await assert.rejects(
            () => adminClient.getAppData('invalid-token'),
            /deactivated|unauthorized|invalid/i
        );

        const adminLogin = await adminClient.activateAndLogin({
            userId: DEFAULT_ADMIN_USER_ID,
            password: DEFAULT_ADMIN_PASSWORD,
            licenseKey: DEFAULT_LICENSE_KEY
        });
        const secondLic = await adminClient.createLicense(adminLogin.sessionToken, {
            label: 'Workspace B',
            maxUsers: 1,
            maxMachines: 1
        });
        await adminClient.createUser(adminLogin.sessionToken, {
            userId: 'wsb@company.com',
            password: 'UserPass@2026',
            role: 'user',
            licenseId: secondLic.id
        });
        const userLogin = await userClient.activateAndLogin({
            userId: 'wsb@company.com',
            password: 'UserPass@2026'
        });

        const initial = await adminClient.getAppData(adminLogin.sessionToken);
        assert.equal(initial.hasData, false);

        await adminClient.saveAppData(adminLogin.sessionToken, {
            contacts: [{ id: 'c1', email: 'alice@example.com', name: 'Alice', category: 'VIP', consent: true }],
            campaigns: [{ id: 'cmp-1', subject: 'Welcome', body: 'Hello Alice', status: 'draft', order: 0 }],
            categories: ['VIP', 'Newsletter'],
            settings: { autoConfig: 'free', connections: 2 }
        });

        await adminClient.saveAppData(adminLogin.sessionToken, {
            upsertCampaigns: [{ id: 'cmp-1', subject: 'Welcome', status: 'finished', sent: 1, opened: 1, order: 0 }],
            appendLogs: [{ id: 'trk-1', trackingId: 'trk-1', toEmail: 'alice@example.com', status: 'sent', opened: false }]
        });
        await adminClient.saveAppData(adminLogin.sessionToken, {
            upsertLogs: [{ id: 'trk-1', trackingId: 'trk-1', toEmail: 'alice@example.com', status: 'sent', opened: true, openedCount: 1 }]
        });

        const reloaded = await adminClient.getAppData(adminLogin.sessionToken);
        assert.equal(reloaded.hasData, true);
        assert.equal(reloaded.contacts.length, 1);
        assert.equal(reloaded.contacts[0].email, 'alice@example.com');
        assert.equal(reloaded.campaigns[0].status, 'finished');
        assert.deepEqual(reloaded.categories, ['VIP', 'Newsletter']);
        assert.equal(reloaded.settings.connections, 2);
        assert.equal(reloaded.deliveryLogs.length, 1);
        assert.equal(reloaded.deliveryLogs[0].opened, true);

        const isolatedB = await userClient.getAppData(userLogin.sessionToken);
        assert.equal(isolatedB.hasData, false);
        assert.equal(isolatedB.contacts.length, 0);
    } finally {
        await new Promise((resolve) => server.close(resolve));
    }
});

test('activateByKey validates admin and user keys without username/password and syncs shared workspace', async () => {
    const service = await createTestService();
    const appDataStore = createMemoryAppDataStore();

    // Admin activates using only the default admin license key
    const adminLogin = await service.activateByKey({
        licenseKey: DEFAULT_LICENSE_KEY,
        machineId: 'DEV-KEY-ADMIN',
        machineName: 'Admin-PC',
        platform: 'win32 x64'
    });
    assert.equal(adminLogin.ok, true);
    assert.equal(adminLogin.session.role, 'admin');

    const checkAdmin = await service.validateSession({
        sessionToken: adminLogin.sessionToken,
        machineId: 'DEV-KEY-ADMIN'
    });
    assert.equal(checkAdmin.valid, true);
    assert.equal(checkAdmin.session.role, 'admin');

    // Admin creates a standard user key (1 machine)
    const userKey = await service.createLicense({
        label: 'Sales Rep',
        role: 'user',
        maxMachines: 1,
        validityDays: 30
    });
    assert.equal(userKey.role, 'user');

    // User activates on Machine 1 using only the license key
    const userLogin = await service.activateByKey({
        licenseKey: userKey.licenseKey,
        machineId: 'DEV-KEY-USER-1',
        machineName: 'Sales-Laptop-1'
    });
    assert.equal(userLogin.ok, true);
    assert.equal(userLogin.session.role, 'user');

    // Concurrent activation of same user key on Machine 2 is blocked
    await assert.rejects(
        () => service.activateByKey({
            licenseKey: userKey.licenseKey,
            machineId: 'DEV-KEY-USER-2',
            machineName: 'Sales-Laptop-2'
        }),
        /already active on another device/i
    );

    // User key 1 saves data to its own isolated workspace; User key 2 cannot see it; Admin can inspect summary & workspace
    const userKey2 = await service.createLicense({
        label: 'Marketing Rep',
        role: 'user',
        maxMachines: 1,
        validityDays: 30
    });
    await appDataStore.saveWorkspace(userKey.id, {
        contacts: [{ id: 'c-u1', email: 'lead@acme.com', name: 'Lead', consent: true }],
        campaigns: [{ id: 'cmp-u1', subject: 'User 1 Mail', status: 'draft', order: 0 }],
        categories: ['Leads']
    });

    const u1Workspace = await appDataStore.getWorkspace(userKey.id);
    assert.equal(u1Workspace.hasData, true);
    assert.equal(u1Workspace.contacts[0].email, 'lead@acme.com');

    const u2Workspace = await appDataStore.getWorkspace(userKey2.id);
    assert.equal(u2Workspace.hasData, false);
    assert.equal(u2Workspace.contacts.length, 0);

    const summary = await appDataStore.getWorkspaceSummary(userKey.id);
    assert.deepEqual(summary, { contactsCount: 1, campaignsCount: 1, logsCount: 0 });

    // User key cannot suspend admin license
    await assert.rejects(
        () => service.updateLicense({ id: adminLogin.session.licenseId, status: 'suspended' }),
        /administrator license cannot be suspended/i
    );

    // Clear audit logs removes existing entries cleanly
    assert.ok((await service.listAuditLogs()).length > 0);
    const cleared = await service.clearAuditLogs();
    assert.ok(cleared.deleted > 0);
    assert.equal((await service.listAuditLogs()).length, 0);
});

test('runtime vault seals mongoUri and port without plaintext leakage and rejects tampering', () => {
    const sampleUri = 'mongodb+srv://sampleUser:SamplePass99@cluster.test.mongodb.net/zenMailer?retryWrites=true&w=majority';
    const sealedA = sealRuntimeBuffer({ mongoUri: sampleUri, port: '4870' });
    const sealedB = sealRuntimeBuffer({ mongoUri: sampleUri, port: '4870' });

    assert.equal(Buffer.isBuffer(sealedA), true);
    assert.notEqual(sealedA.compare(sealedB), 0, 'random salt/iv/padding must prevent deterministic ciphertext');

    const ascii = sealedA.toString('utf8');
    assert.equal(ascii.includes('mongodb+srv://'), false);
    assert.equal(ascii.includes('SamplePass99'), false);
    assert.equal(ascii.includes('4870'), false);

    const unsealed = unsealRuntimeBuffer(sealedA);
    assert.equal(unsealed.mongoUri, sampleUri);
    assert.equal(unsealed.port, '4870');

    const tampered = Buffer.from(sealedA);
    tampered[53] ^= 0xff;
    assert.throws(() => unsealRuntimeBuffer(tampered));
});
