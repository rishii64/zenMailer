const test = require('node:test');
const assert = require('node:assert/strict');
const {
    DEFAULT_ADMIN_PASSWORD,
    DEFAULT_ADMIN_USER_ID,
    DEFAULT_LICENSE_KEY,
    LicenseManager,
    generateLicenseKey,
    hashPassword,
    verifyPassword
} = require('../license');

function createTestManager(options = {}) {
    return new LicenseManager(':memory:', options);
}

test('password hashing uses salted scrypt and verifies securely', () => {
    const h1 = hashPassword('StrongPass!1');
    const h2 = hashPassword('StrongPass!1');
    assert.ok(h1.startsWith('scrypt:'));
    assert.notEqual(h1, h2, 'random salt should produce unique hashes');
    assert.equal(verifyPassword('StrongPass!1', h1), true);
    assert.equal(verifyPassword('WrongPass!1', h1), false);
    assert.equal(verifyPassword('StrongPass!1', 'invalid-hash'), false);
});

test('default seed initializes admin user and single-machine license without plaintext passwords', () => {
    const mgr = createTestManager();
    try {
        const licenses = mgr.listLicenses();
        const users = mgr.listUsers();
        assert.equal(licenses.length, 1);
        assert.equal(licenses[0].licenseKey, DEFAULT_LICENSE_KEY);
        assert.equal(licenses[0].maxMachines, 1);
        assert.equal(users.length, 1);
        assert.equal(users[0].userId, DEFAULT_ADMIN_USER_ID);
        assert.equal(users[0].role, 'admin');

        const rawUser = mgr.db.prepare('SELECT password_hash FROM authorized_users WHERE user_id = ?').get(DEFAULT_ADMIN_USER_ID);
        assert.ok(rawUser.password_hash.startsWith('scrypt:'));
        assert.notEqual(rawUser.password_hash, DEFAULT_ADMIN_PASSWORD);
    } finally {
        mgr.close();
    }
});

test('enforces single-machine binding, rejects concurrent device, and allows transfer after deactivation', () => {
    const mgr = createTestManager();
    try {
        const loginA = mgr.activateAndLogin({
            userId: DEFAULT_ADMIN_USER_ID,
            password: DEFAULT_ADMIN_PASSWORD,
            licenseKey: DEFAULT_LICENSE_KEY,
            machineId: 'DEV-AAAA1111',
            machineName: 'Workstation-A',
            platform: 'win32 x64'
        });
        assert.equal(loginA.ok, true);
        assert.equal(loginA.session.machineId, 'DEV-AAAA1111');

        // Same machine validates cleanly
        const validA = mgr.validateSession({ sessionToken: loginA.sessionToken, machineId: 'DEV-AAAA1111' });
        assert.equal(validA.valid, true);

        // Token replay from a different device is rejected
        const replayB = mgr.validateSession({ sessionToken: loginA.sessionToken, machineId: 'DEV-BBBB2222' });
        assert.equal(replayB.valid, false);
        assert.match(replayB.reason, /different device/i);

        // Second device cannot activate concurrently
        assert.throws(() => mgr.activateAndLogin({
            userId: DEFAULT_ADMIN_USER_ID,
            password: DEFAULT_ADMIN_PASSWORD,
            licenseKey: DEFAULT_LICENSE_KEY,
            machineId: 'DEV-BBBB2222',
            machineName: 'Laptop-B'
        }), /already active on another device/i);

        // Deactivate Device A -> Device B can now activate
        const deact = mgr.deactivateSession({ sessionToken: loginA.sessionToken, machineId: 'DEV-AAAA1111' });
        assert.equal(deact.deactivated, true);
        assert.equal(mgr.validateSession({ sessionToken: loginA.sessionToken, machineId: 'DEV-AAAA1111' }).valid, false);

        const loginB = mgr.activateAndLogin({
            userId: DEFAULT_ADMIN_USER_ID,
            password: DEFAULT_ADMIN_PASSWORD,
            machineId: 'DEV-BBBB2222',
            machineName: 'Laptop-B'
        });
        assert.equal(loginB.ok, true);
        assert.equal(loginB.session.machineId, 'DEV-BBBB2222');

        const auditEvents = mgr.listAuditLogs(20).map((e) => e.event_type);
        assert.ok(auditEvents.includes('activation'));
        assert.ok(auditEvents.includes('concurrent_blocked'));
        assert.ok(auditEvents.includes('device_rejected'));
        assert.ok(auditEvents.includes('deactivation'));
    } finally {
        mgr.close();
    }
});

test('validates credentials, mismatched license keys, and max_users limits', () => {
    const mgr = createTestManager();
    try {
        const key2 = generateLicenseKey();
        const lic2 = mgr.createLicense({
            licenseKey: key2,
            label: 'Single Seat',
            maxUsers: 1,
            maxMachines: 1,
            validityDays: 30
        });

        const user1 = mgr.createUser({
            userId: 'alice@company.com',
            displayName: 'Alice',
            password: 'Password123!',
            role: 'user',
            licenseId: lic2.id
        });
        assert.equal(user1.userId, 'alice@company.com');

        // Exceeding max_users is rejected
        assert.throws(() => mgr.createUser({
            userId: 'bob@company.com',
            password: 'Password123!',
            licenseId: lic2.id
        }), /max user limit/i);

        // Wrong password rejected
        assert.throws(() => mgr.activateAndLogin({
            userId: 'alice@company.com',
            password: 'WrongPassword',
            licenseKey: key2,
            machineId: 'DEV-ALICE1'
        }), /Invalid User ID or password/i);

        // Mismatched license key rejected
        assert.throws(() => mgr.activateAndLogin({
            userId: 'alice@company.com',
            password: 'Password123!',
            licenseKey: DEFAULT_LICENSE_KEY,
            machineId: 'DEV-ALICE1'
        }), /not assigned to this user/i);

        // Disabled user rejected
        mgr.updateUser({ id: user1.id, status: 'disabled' });
        assert.throws(() => mgr.activateAndLogin({
            userId: 'alice@company.com',
            password: 'Password123!',
            licenseKey: key2,
            machineId: 'DEV-ALICE1'
        }), /Invalid User ID or password/i);
    } finally {
        mgr.close();
    }
});

test('enforces validity period expiry, suspension/revocation, and admin device release', () => {
    let clock = new Date('2026-01-01T00:00:00.000Z');
    const mgr = createTestManager({ now: () => clock });
    try {
        const lic = mgr.createLicense({
            label: 'Short Trial',
            maxUsers: 2,
            maxMachines: 1,
            validityDays: 7
        });
        mgr.createUser({
            userId: 'trial@company.com',
            password: 'TrialPassword!',
            licenseId: lic.id
        });

        const active = mgr.activateAndLogin({
            userId: 'trial@company.com',
            password: 'TrialPassword!',
            machineId: 'DEV-TRIAL1',
            machineName: 'TrialPC'
        });
        assert.equal(active.session.daysRemaining, 7);

        // Advance clock by 8 days -> expired
        clock = new Date('2026-01-09T00:00:00.000Z');
        const checkExp = mgr.validateSession({ sessionToken: active.sessionToken, machineId: 'DEV-TRIAL1' });
        assert.equal(checkExp.valid, false);
        assert.match(checkExp.reason, /expired/i);

        // Extend expiry & suspend -> blocks login
        mgr.updateLicense({ id: lic.id, expiresAt: '2026-02-01T00:00:00.000Z', status: 'suspended' });
        assert.throws(() => mgr.activateAndLogin({
            userId: 'trial@company.com',
            password: 'TrialPassword!',
            machineId: 'DEV-TRIAL1'
        }), /suspended/i);

        // Reactivate, bind, and force release via admin
        mgr.updateLicense({ id: lic.id, status: 'active' });
        const reactivated = mgr.activateAndLogin({
            userId: 'trial@company.com',
            password: 'TrialPassword!',
            machineId: 'DEV-TRIAL1'
        });
        assert.equal(mgr.validateSession({ sessionToken: reactivated.sessionToken, machineId: 'DEV-TRIAL1' }).valid, true);

        mgr.forceDeactivateBinding(reactivated.session.bindingId);
        assert.equal(mgr.validateSession({ sessionToken: reactivated.sessionToken, machineId: 'DEV-TRIAL1' }).valid, false);
    } finally {
        mgr.close();
    }
});

test('blocks suspending or revoking administrator licenses and disabling the last active admin', () => {
    const mgr = createTestManager();
    try {
        const licenses = mgr.listLicenses();
        const adminLic = licenses.find((l) => l.licenseKey === DEFAULT_LICENSE_KEY);
        assert.equal(adminLic.isAdminLicense, true);

        assert.throws(() => mgr.updateLicense({ id: adminLic.id, status: 'suspended' }), /administrator license cannot be suspended or revoked/i);
        assert.throws(() => mgr.updateLicense({ id: adminLic.id, status: 'revoked' }), /administrator license cannot be suspended or revoked/i);

        const adminUser = mgr.listUsers().find((u) => u.userId === DEFAULT_ADMIN_USER_ID);
        assert.throws(() => mgr.updateUser({ id: adminUser.id, status: 'disabled' }), /at least one active administrator/i);
        assert.throws(() => mgr.updateUser({ id: adminUser.id, role: 'user' }), /at least one active administrator/i);
    } finally {
        mgr.close();
    }
});
