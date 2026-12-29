const { DatabaseSync } = require('node:sqlite');
const crypto = require('node:crypto');
const os = require('node:os');
const { execFileSync } = require('node:child_process');

const DEFAULT_LICENSE_KEY = 'ZEN-LOCAL-ADMIN-2026';
const DEFAULT_ADMIN_USER_ID = 'admin@zenmailer.local';
const DEFAULT_ADMIN_PASSWORD = 'ChangeMe@2026';

function normalizeUserId(raw) {
    return String(raw || '').trim().toLowerCase();
}

function normalizeLicenseKey(raw) {
    return String(raw || '').trim().toUpperCase();
}

function hashPassword(password, saltHex = '') {
    const clean = String(password || '');
    if (!clean) throw new Error('Password is required.');
    const salt = saltHex ? Buffer.from(saltHex, 'hex') : crypto.randomBytes(16);
    const derived = crypto.scryptSync(clean, salt, 64);
    return `scrypt:${salt.toString('hex')}:${derived.toString('hex')}`;
}

function verifyPassword(password, storedHash) {
    const raw = String(storedHash || '');
    const parts = raw.split(':');
    if (parts.length !== 3 || parts[0] !== 'scrypt') return false;
    const salt = Buffer.from(parts[1], 'hex');
    const expected = Buffer.from(parts[2], 'hex');
    if (salt.length === 0 || expected.length === 0) return false;
    const actual = crypto.scryptSync(String(password || ''), salt, expected.length);
    return crypto.timingSafeEqual(expected, actual);
}

function hashSessionToken(token) {
    return crypto.createHash('sha256').update(String(token || ''), 'utf8').digest('hex');
}

function generateSessionToken() {
    return crypto.randomBytes(32).toString('hex');
}

function generateLicenseKey(prefix = 'ZEN') {
    const seg = () => crypto.randomBytes(2).toString('hex').toUpperCase();
    return `${String(prefix || 'ZEN').toUpperCase()}-${seg()}-${seg()}-${seg()}`;
}

function readWindowsMachineGuid() {
    if (process.platform !== 'win32') return '';
    try {
        const output = execFileSync(
            'reg',
            ['query', 'HKLM\\SOFTWARE\\Microsoft\\Cryptography', '/v', 'MachineGuid'],
            { encoding: 'utf8', timeout: 2000, windowsHide: true }
        );
        const match = output.match(/MachineGuid\s+REG_SZ\s+([^\r\n]+)/i);
        return match ? match[1].trim() : '';
    } catch (_err) {
        return '';
    }
}

function computeMachineFingerprint(overrides = {}) {
    if (overrides.machineId) return String(overrides.machineId).trim();
    const guid = readWindowsMachineGuid();
    const cpuModel = os.cpus()?.[0]?.model || 'unknown-cpu';
    const memBucket = Math.round(os.totalmem() / (1024 * 1024 * 1024));
    const raw = [
        guid || 'no-guid',
        os.hostname(),
        os.platform(),
        os.arch(),
        cpuModel,
        String(memBucket)
    ].join('|');
    const digest = crypto.createHash('sha256').update(raw, 'utf8').digest('hex').slice(0, 16).toUpperCase();
    return `DEV-${digest}`;
}

function getDeviceInfo(overrides = {}) {
    return {
        machineId: computeMachineFingerprint(overrides),
        machineName: String(overrides.machineName || os.hostname() || 'Unknown Device').trim(),
        platform: String(overrides.platform || `${os.platform()} ${os.arch()}`).trim()
    };
}

class LicenseManager {
    constructor(dbPath, options = {}) {
        this.dbPath = dbPath;
        this.db = new DatabaseSync(dbPath);
        this.nowFn = typeof options.now === 'function' ? options.now : () => new Date();
        this.initSchema();
        if (options.seedDefaults !== false) {
            this.seedDefaultsIfEmpty();
        }
    }

    nowIso() {
        return this.nowFn().toISOString();
    }

    close() {
        try {
            this.db.close();
        } catch (_err) {
            // Ignore double-close.
        }
    }

    initSchema() {
        this.db.exec('PRAGMA foreign_keys = ON;');
        this.db.exec('PRAGMA journal_mode = WAL;');
        this.db.exec(`
            CREATE TABLE IF NOT EXISTS licenses (
                id TEXT PRIMARY KEY,
                license_key TEXT UNIQUE NOT NULL,
                label TEXT NOT NULL DEFAULT '',
                max_users INTEGER NOT NULL DEFAULT 1,
                max_machines INTEGER NOT NULL DEFAULT 1,
                validity_days INTEGER,
                expires_at TEXT,
                status TEXT NOT NULL DEFAULT 'active',
                activated_at TEXT,
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS authorized_users (
                id TEXT PRIMARY KEY,
                user_id TEXT UNIQUE NOT NULL,
                display_name TEXT NOT NULL DEFAULT '',
                password_hash TEXT NOT NULL,
                role TEXT NOT NULL DEFAULT 'user',
                license_id TEXT NOT NULL REFERENCES licenses(id) ON DELETE CASCADE,
                status TEXT NOT NULL DEFAULT 'active',
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS device_bindings (
                id TEXT PRIMARY KEY,
                license_id TEXT NOT NULL REFERENCES licenses(id) ON DELETE CASCADE,
                user_id TEXT NOT NULL REFERENCES authorized_users(id) ON DELETE CASCADE,
                machine_id TEXT NOT NULL,
                machine_name TEXT NOT NULL DEFAULT '',
                platform TEXT NOT NULL DEFAULT '',
                session_token_hash TEXT NOT NULL DEFAULT '',
                is_active INTEGER NOT NULL DEFAULT 1,
                bound_at TEXT NOT NULL,
                last_heartbeat_at TEXT NOT NULL,
                deactivated_at TEXT,
                UNIQUE(license_id, machine_id)
            );

            CREATE TABLE IF NOT EXISTS license_audit_logs (
                id TEXT PRIMARY KEY,
                event_type TEXT NOT NULL,
                user_id TEXT NOT NULL DEFAULT '',
                license_key TEXT NOT NULL DEFAULT '',
                machine_id TEXT NOT NULL DEFAULT '',
                details TEXT NOT NULL DEFAULT '',
                created_at TEXT NOT NULL
            );

            CREATE INDEX IF NOT EXISTS idx_bindings_license_active ON device_bindings(license_id, is_active);
            CREATE INDEX IF NOT EXISTS idx_users_license ON authorized_users(license_id);
            CREATE INDEX IF NOT EXISTS idx_audit_created ON license_audit_logs(created_at DESC);
        `);
    }

    withTransaction(fn) {
        this.db.exec('BEGIN IMMEDIATE;');
        try {
            const result = fn();
            this.db.exec('COMMIT;');
            return result;
        } catch (error) {
            try {
                this.db.exec('ROLLBACK;');
            } catch (_err) {
                // Ignore rollback error if transaction already aborted.
            }
            throw error;
        }
    }

    logAudit(eventType, { userId = '', licenseKey = '', machineId = '', details = '' } = {}) {
        this.db.prepare(`
            INSERT INTO license_audit_logs (id, event_type, user_id, license_key, machine_id, details, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?)
        `).run(
            crypto.randomUUID(),
            String(eventType || 'event'),
            String(userId || ''),
            String(licenseKey || ''),
            String(machineId || ''),
            String(details || ''),
            this.nowIso()
        );
    }

    seedDefaultsIfEmpty() {
        const countRow = this.db.prepare('SELECT COUNT(*) AS count FROM licenses').get();
        if (Number(countRow?.count || 0) > 0) return;

        const now = this.nowIso();
        const licenseId = crypto.randomUUID();
        this.db.prepare(`
            INSERT INTO licenses (id, license_key, label, max_users, max_machines, validity_days, expires_at, status, activated_at, created_at, updated_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, 'active', NULL, ?, ?)
        `).run(licenseId, DEFAULT_LICENSE_KEY, 'Default Single-Machine License', 5, 1, 365, null, now, now);

        const adminId = crypto.randomUUID();
        this.db.prepare(`
            INSERT INTO authorized_users (id, user_id, display_name, password_hash, role, license_id, status, created_at, updated_at)
            VALUES (?, ?, ?, ?, 'admin', ?, 'active', ?, ?)
        `).run(adminId, DEFAULT_ADMIN_USER_ID, 'Administrator', hashPassword(DEFAULT_ADMIN_PASSWORD), licenseId, now, now);

        this.logAudit('license_created', {
            userId: DEFAULT_ADMIN_USER_ID,
            licenseKey: DEFAULT_LICENSE_KEY,
            details: 'Seeded default admin license (1 machine, 5 users, 365-day validity)'
        });
    }

    isLicenseExpired(license) {
        if (!license || !license.expires_at) return false;
        const expiryMs = Date.parse(license.expires_at);
        if (Number.isNaN(expiryMs)) return false;
        return this.nowFn().getTime() > expiryMs;
    }

    formatPublicSession(user, license, binding) {
        const expiryMs = license.expires_at ? Date.parse(license.expires_at) : NaN;
        const daysRemaining = Number.isNaN(expiryMs)
            ? null
            : Math.max(0, Math.ceil((expiryMs - this.nowFn().getTime()) / 86400000));
        return {
            userRecordId: user.id,
            userId: user.user_id,
            displayName: user.display_name || user.user_id,
            role: user.role,
            licenseId: license.id,
            licenseKey: license.license_key,
            licenseLabel: license.label || '',
            licenseStatus: license.status,
            maxUsers: license.max_users,
            maxMachines: license.max_machines,
            validityDays: license.validity_days,
            activatedAt: license.activated_at || '',
            expiresAt: license.expires_at || '',
            daysRemaining,
            bindingId: binding.id,
            machineId: binding.machine_id,
            machineName: binding.machine_name,
            platform: binding.platform,
            boundAt: binding.bound_at,
            lastHeartbeatAt: binding.last_heartbeat_at
        };
    }

    activateAndLogin({ userId, password, licenseKey = '', machineId = '', machineName = '', platform = '' } = {}) {
        const normUser = normalizeUserId(userId);
        const normKey = normalizeLicenseKey(licenseKey);
        const device = getDeviceInfo({ machineId, machineName, platform });

        if (!normUser || !password) {
            throw new Error('Enter both User ID / Email and password.');
        }

        let auditFailure = null;
        const result = this.withTransaction(() => {
            const fail = (eventType, details, message, licKey = normKey) => {
                auditFailure = { eventType, userId: normUser, licenseKey: licKey, machineId: device.machineId, details };
                return { failed: true, message };
            };

            const user = this.db.prepare('SELECT * FROM authorized_users WHERE user_id = ?').get(normUser);
            if (!user || user.status !== 'active') {
                return fail('login_failed', user ? 'User account is disabled' : 'User not found', 'Invalid User ID or password.');
            }

            if (!verifyPassword(password, user.password_hash)) {
                return fail('login_failed', 'Incorrect password', 'Invalid User ID or password.');
            }

            let license;
            if (normKey) {
                license = this.db.prepare('SELECT * FROM licenses WHERE license_key = ?').get(normKey);
                if (!license || license.id !== user.license_id) {
                    return fail('login_failed', 'License key does not match this authorized user', 'License key is invalid or not assigned to this user.');
                }
            } else {
                license = this.db.prepare('SELECT * FROM licenses WHERE id = ?').get(user.license_id);
            }

            if (!license) {
                return fail('login_failed', 'No license assigned', 'No license is assigned to this user.');
            }
            if (license.status !== 'active') {
                return fail('login_failed', `License status is ${license.status}`, `License is ${license.status}. Contact your administrator.`, license.license_key);
            }

            const nowMs = this.nowFn().getTime();
            const now = new Date(nowMs).toISOString();

            if (!license.activated_at) {
                const expiresAt = license.expires_at
                    || (license.validity_days && license.validity_days > 0
                        ? new Date(nowMs + license.validity_days * 86400000).toISOString()
                        : null);
                this.db.prepare(`
                    UPDATE licenses SET activated_at = ?, expires_at = ?, updated_at = ? WHERE id = ?
                `).run(now, expiresAt, now, license.id);
                license = { ...license, activated_at: now, expires_at: expiresAt, updated_at: now };
            }

            if (this.isLicenseExpired(license)) {
                return fail('expired', `License expired at ${license.expires_at}`, `License expired on ${license.expires_at.slice(0, 10)}.`, license.license_key);
            }

            const activeBindings = this.db.prepare(`
                SELECT * FROM device_bindings WHERE license_id = ? AND is_active = 1
            `).all(license.id);
            const sameMachine = activeBindings.find((b) => b.machine_id === device.machineId);
            const otherMachines = activeBindings.filter((b) => b.machine_id !== device.machineId);
            const maxMachines = Math.max(1, Number(license.max_machines) || 1);

            if (!sameMachine && otherMachines.length >= maxMachines) {
                const blocker = otherMachines[0];
                return fail(
                    'concurrent_blocked',
                    `Blocked: already active on ${blocker.machine_name || blocker.machine_id} (${blocker.machine_id})`,
                    `This license is already active on another device (${blocker.machine_name || blocker.machine_id}). Deactivate it there first.`,
                    license.license_key
                );
            }

            const sessionToken = generateSessionToken();
            const tokenHash = hashSessionToken(sessionToken);

            const existingRow = this.db.prepare(`
                SELECT * FROM device_bindings WHERE license_id = ? AND machine_id = ?
            `).get(license.id, device.machineId);

            let bindingId;
            if (existingRow) {
                bindingId = existingRow.id;
                this.db.prepare(`
                    UPDATE device_bindings
                    SET user_id = ?, machine_name = ?, platform = ?, session_token_hash = ?,
                        is_active = 1, bound_at = ?, last_heartbeat_at = ?, deactivated_at = NULL
                    WHERE id = ?
                `).run(user.id, device.machineName, device.platform, tokenHash, now, now, bindingId);
            } else {
                bindingId = crypto.randomUUID();
                this.db.prepare(`
                    INSERT INTO device_bindings (id, license_id, user_id, machine_id, machine_name, platform, session_token_hash, is_active, bound_at, last_heartbeat_at, deactivated_at)
                    VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, ?, NULL)
                `).run(bindingId, license.id, user.id, device.machineId, device.machineName, device.platform, tokenHash, now, now);
            }

            const binding = this.db.prepare('SELECT * FROM device_bindings WHERE id = ?').get(bindingId);
            this.logAudit(existingRow && existingRow.is_active ? 'login' : 'activation', {
                userId: normUser,
                licenseKey: license.license_key,
                machineId: device.machineId,
                details: `Activated on ${device.machineName} (${device.platform})`
            });

            return {
                ok: true,
                sessionToken,
                session: this.formatPublicSession(user, license, binding)
            };
        });

        if (result?.failed && auditFailure) {
            this.logAudit(auditFailure.eventType, auditFailure);
            throw new Error(result.message);
        }
        return result;
    }

    validateSession({ sessionToken, machineId = '' } = {}) {
        if (!sessionToken) return { valid: false, reason: 'No active session.' };
        const device = getDeviceInfo({ machineId });
        const tokenHash = hashSessionToken(sessionToken);

        const binding = this.db.prepare(`
            SELECT * FROM device_bindings WHERE session_token_hash = ? AND is_active = 1
        `).get(tokenHash);
        if (!binding) return { valid: false, reason: 'Session has been deactivated or signed out.' };

        if (binding.machine_id !== device.machineId) {
            this.logAudit('device_rejected', {
                machineId: device.machineId,
                details: `Session token used on unauthorized device (bound to ${binding.machine_id})`
            });
            return { valid: false, reason: 'This session belongs to a different device.' };
        }

        const user = this.db.prepare('SELECT * FROM authorized_users WHERE id = ?').get(binding.user_id);
        if (!user || user.status !== 'active') {
            return { valid: false, reason: 'User account is disabled.' };
        }

        const license = this.db.prepare('SELECT * FROM licenses WHERE id = ?').get(binding.license_id);
        if (!license || license.status !== 'active') {
            return { valid: false, reason: `License is ${license?.status || 'invalid'}.` };
        }
        if (this.isLicenseExpired(license)) {
            this.logAudit('expired', {
                userId: user.user_id,
                licenseKey: license.license_key,
                machineId: device.machineId,
                details: `Session expired at ${license.expires_at}`
            });
            return { valid: false, reason: `License expired on ${license.expires_at.slice(0, 10)}.` };
        }

        const now = this.nowIso();
        this.db.prepare('UPDATE device_bindings SET last_heartbeat_at = ? WHERE id = ?').run(now, binding.id);
        const refreshed = { ...binding, last_heartbeat_at: now };

        return {
            valid: true,
            session: this.formatPublicSession(user, license, refreshed)
        };
    }

    deactivateSession({ sessionToken, machineId = '' } = {}) {
        if (!sessionToken) return { deactivated: false };
        const device = getDeviceInfo({ machineId });
        const tokenHash = hashSessionToken(sessionToken);

        return this.withTransaction(() => {
            const binding = this.db.prepare(`
                SELECT * FROM device_bindings WHERE session_token_hash = ? AND is_active = 1
            `).get(tokenHash);
            if (!binding) return { deactivated: false };
            if (machineId && binding.machine_id !== device.machineId) {
                throw new Error('Cannot deactivate a binding from a different machine.');
            }
            const now = this.nowIso();
            this.db.prepare(`
                UPDATE device_bindings
                SET is_active = 0, session_token_hash = '', deactivated_at = ?
                WHERE id = ?
            `).run(now, binding.id);

            const user = this.db.prepare('SELECT user_id FROM authorized_users WHERE id = ?').get(binding.user_id);
            const license = this.db.prepare('SELECT license_key FROM licenses WHERE id = ?').get(binding.license_id);
            this.logAudit('deactivation', {
                userId: user?.user_id || '',
                licenseKey: license?.license_key || '',
                machineId: binding.machine_id,
                details: `Deactivated device ${binding.machine_name || binding.machine_id}`
            });
            return { deactivated: true };
        });
    }

    listLicenses() {
        const rows = this.db.prepare('SELECT * FROM licenses ORDER BY created_at DESC').all();
        return rows.map((lic) => {
            const userCount = Number(this.db.prepare('SELECT COUNT(*) AS c FROM authorized_users WHERE license_id = ?').get(lic.id)?.c || 0);
            const activeDevices = Number(this.db.prepare('SELECT COUNT(*) AS c FROM device_bindings WHERE license_id = ? AND is_active = 1').get(lic.id)?.c || 0);
            const hasAdminUser = Boolean(this.db.prepare("SELECT 1 FROM authorized_users WHERE license_id = ? AND role = 'admin' LIMIT 1").get(lic.id));
            return {
                id: lic.id,
                licenseKey: lic.license_key,
                label: lic.label,
                maxUsers: lic.max_users,
                maxMachines: lic.max_machines,
                validityDays: lic.validity_days,
                expiresAt: lic.expires_at || '',
                status: lic.status,
                activatedAt: lic.activated_at || '',
                userCount,
                activeDevices,
                isAdminLicense: lic.license_key === DEFAULT_LICENSE_KEY || hasAdminUser,
                expired: this.isLicenseExpired(lic),
                createdAt: lic.created_at,
                updatedAt: lic.updated_at
            };
        });
    }

    createLicense({ licenseKey = '', label = '', maxUsers = 1, maxMachines = 1, validityDays = 365, expiresAt = null } = {}) {
        const key = normalizeLicenseKey(licenseKey) || generateLicenseKey();
        const existing = this.db.prepare('SELECT id FROM licenses WHERE license_key = ?').get(key);
        if (existing) throw new Error(`License key "${key}" already exists.`);
        const safeMaxUsers = Math.max(1, Math.floor(Number(maxUsers) || 1));
        const safeMaxMachines = Math.max(1, Math.floor(Number(maxMachines) || 1));
        const safeValidity = validityDays === '' || validityDays === null || validityDays === undefined
            ? null
            : Math.max(1, Math.floor(Number(validityDays) || 1));
        const safeExpiry = expiresAt ? new Date(expiresAt).toISOString() : null;
        if (expiresAt && Number.isNaN(Date.parse(expiresAt))) {
            throw new Error('Invalid expiry date.');
        }

        const id = crypto.randomUUID();
        const now = this.nowIso();
        this.db.prepare(`
            INSERT INTO licenses (id, license_key, label, max_users, max_machines, validity_days, expires_at, status, activated_at, created_at, updated_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, 'active', NULL, ?, ?)
        `).run(id, key, String(label || '').trim(), safeMaxUsers, safeMaxMachines, safeValidity, safeExpiry, now, now);

        this.logAudit('license_created', {
            licenseKey: key,
            details: `Max users: ${safeMaxUsers}, Max machines: ${safeMaxMachines}, Validity: ${safeValidity || 'none'}d`
        });
        return this.listLicenses().find((l) => l.id === id);
    }

    updateLicense({ id, label, maxUsers, maxMachines, validityDays, expiresAt, status } = {}) {
        const current = this.db.prepare('SELECT * FROM licenses WHERE id = ?').get(id);
        if (!current) throw new Error('License not found.');

        const nextLabel = label !== undefined ? String(label).trim() : current.label;
        const nextMaxUsers = maxUsers !== undefined ? Math.max(1, Math.floor(Number(maxUsers) || 1)) : current.max_users;
        const nextMaxMachines = maxMachines !== undefined ? Math.max(1, Math.floor(Number(maxMachines) || 1)) : current.max_machines;
        const nextValidity = validityDays !== undefined
            ? (validityDays === '' || validityDays === null ? null : Math.max(1, Math.floor(Number(validityDays) || 1)))
            : current.validity_days;
        let nextExpiry = current.expires_at;
        if (expiresAt !== undefined) {
            if (!expiresAt) nextExpiry = null;
            else {
                if (Number.isNaN(Date.parse(expiresAt))) throw new Error('Invalid expiry date.');
                nextExpiry = new Date(expiresAt).toISOString();
            }
        }
        const nextStatus = ['active', 'suspended', 'revoked'].includes(status) ? status : current.status;
        const hasAdminUser = Boolean(this.db.prepare("SELECT 1 FROM authorized_users WHERE license_id = ? AND role = 'admin' LIMIT 1").get(id));
        if (nextStatus !== 'active' && (current.license_key === DEFAULT_LICENSE_KEY || hasAdminUser)) {
            throw new Error('The administrator license cannot be suspended or revoked.');
        }
        const now = this.nowIso();

        this.db.prepare(`
            UPDATE licenses
            SET label = ?, max_users = ?, max_machines = ?, validity_days = ?, expires_at = ?, status = ?, updated_at = ?
            WHERE id = ?
        `).run(nextLabel, nextMaxUsers, nextMaxMachines, nextValidity, nextExpiry, nextStatus, now, id);

        if (nextStatus !== 'active') {
            this.db.prepare('UPDATE device_bindings SET is_active = 0, session_token_hash = \'\', deactivated_at = ? WHERE license_id = ? AND is_active = 1').run(now, id);
        }

        this.logAudit('license_updated', {
            licenseKey: current.license_key,
            details: `Status: ${nextStatus}, Max users: ${nextMaxUsers}, Max machines: ${nextMaxMachines}`
        });
        return this.listLicenses().find((l) => l.id === id);
    }

    listUsers() {
        const rows = this.db.prepare(`
            SELECT u.*, l.license_key, l.label AS license_label
            FROM authorized_users u
            JOIN licenses l ON l.id = u.license_id
            ORDER BY u.created_at DESC
        `).all();
        return rows.map((u) => ({
            id: u.id,
            userId: u.user_id,
            displayName: u.display_name,
            role: u.role,
            licenseId: u.license_id,
            licenseKey: u.license_key,
            licenseLabel: u.license_label,
            status: u.status,
            createdAt: u.created_at,
            updatedAt: u.updated_at
        }));
    }

    createUser({ userId, displayName = '', password, role = 'user', licenseId } = {}) {
        const normUser = normalizeUserId(userId);
        if (!normUser) throw new Error('User ID / Email is required.');
        if (!password || String(password).length < 6) {
            throw new Error('Password must be at least 6 characters.');
        }
        const license = this.db.prepare('SELECT * FROM licenses WHERE id = ?').get(licenseId);
        if (!license) throw new Error('Select a valid license.');

        const exists = this.db.prepare('SELECT id FROM authorized_users WHERE user_id = ?').get(normUser);
        if (exists) throw new Error(`User "${normUser}" already exists.`);

        const userCount = Number(this.db.prepare('SELECT COUNT(*) AS c FROM authorized_users WHERE license_id = ?').get(license.id)?.c || 0);
        if (userCount >= license.max_users) {
            throw new Error(`License "${license.license_key}" has reached its max user limit (${license.max_users}).`);
        }

        const safeRole = role === 'admin' ? 'admin' : 'user';
        const id = crypto.randomUUID();
        const now = this.nowIso();
        this.db.prepare(`
            INSERT INTO authorized_users (id, user_id, display_name, password_hash, role, license_id, status, created_at, updated_at)
            VALUES (?, ?, ?, ?, ?, ?, 'active', ?, ?)
        `).run(id, normUser, String(displayName || '').trim(), hashPassword(password), safeRole, license.id, now, now);

        this.logAudit('user_created', {
            userId: normUser,
            licenseKey: license.license_key,
            details: `Role: ${safeRole}`
        });
        return this.listUsers().find((u) => u.id === id);
    }

    updateUser({ id, displayName, role, status, licenseId, password } = {}) {
        const current = this.db.prepare('SELECT * FROM authorized_users WHERE id = ?').get(id);
        if (!current) throw new Error('User not found.');

        const nextLicenseId = licenseId || current.license_id;
        if (nextLicenseId !== current.license_id) {
            const targetLic = this.db.prepare('SELECT * FROM licenses WHERE id = ?').get(nextLicenseId);
            if (!targetLic) throw new Error('Target license not found.');
            const count = Number(this.db.prepare('SELECT COUNT(*) AS c FROM authorized_users WHERE license_id = ?').get(targetLic.id)?.c || 0);
            if (count >= targetLic.max_users) {
                throw new Error(`Target license has reached its max user limit (${targetLic.max_users}).`);
            }
        }

        const nextName = displayName !== undefined ? String(displayName).trim() : current.display_name;
        const nextRole = ['admin', 'user'].includes(role) ? role : current.role;
        const nextStatus = ['active', 'disabled'].includes(status) ? status : current.status;
        if (current.role === 'admin' && (nextStatus !== 'active' || nextRole !== 'admin')) {
            const otherAdmins = Number(
                this.db.prepare("SELECT COUNT(*) AS c FROM authorized_users WHERE role = 'admin' AND status = 'active' AND id != ?").get(id)?.c || 0
            );
            if (otherAdmins === 0) {
                throw new Error('At least one active administrator account must remain enabled.');
            }
        }
        const nextHash = password ? hashPassword(password) : current.password_hash;
        if (password && String(password).length < 6) {
            throw new Error('Password must be at least 6 characters.');
        }

        const now = this.nowIso();
        this.db.prepare(`
            UPDATE authorized_users
            SET display_name = ?, role = ?, status = ?, license_id = ?, password_hash = ?, updated_at = ?
            WHERE id = ?
        `).run(nextName, nextRole, nextStatus, nextLicenseId, nextHash, now, id);

        if (nextStatus !== 'active') {
            this.db.prepare('UPDATE device_bindings SET is_active = 0, session_token_hash = \'\', deactivated_at = ? WHERE user_id = ? AND is_active = 1').run(now, id);
        }

        this.logAudit('user_updated', {
            userId: current.user_id,
            details: `Role: ${nextRole}, Status: ${nextStatus}${password ? ', Password reset' : ''}`
        });
        return this.listUsers().find((u) => u.id === id);
    }

    listBindings() {
        const rows = this.db.prepare(`
            SELECT b.*, u.user_id AS user_email, l.license_key
            FROM device_bindings b
            JOIN authorized_users u ON u.id = b.user_id
            JOIN licenses l ON l.id = b.license_id
            ORDER BY b.is_active DESC, b.last_heartbeat_at DESC
        `).all();
        return rows.map((b) => ({
            id: b.id,
            licenseId: b.license_id,
            licenseKey: b.license_key,
            userRecordId: b.user_id,
            userId: b.user_email,
            machineId: b.machine_id,
            machineName: b.machine_name,
            platform: b.platform,
            isActive: b.is_active === 1,
            boundAt: b.bound_at,
            lastHeartbeatAt: b.last_heartbeat_at,
            deactivatedAt: b.deactivated_at || ''
        }));
    }

    forceDeactivateBinding(bindingId) {
        const binding = this.db.prepare('SELECT * FROM device_bindings WHERE id = ?').get(bindingId);
        if (!binding) throw new Error('Device binding not found.');
        const now = this.nowIso();
        this.db.prepare(`
            UPDATE device_bindings
            SET is_active = 0, session_token_hash = '', deactivated_at = ?
            WHERE id = ?
        `).run(now, bindingId);
        this.logAudit('deactivation', {
            machineId: binding.machine_id,
            details: `Admin released device ${binding.machine_name || binding.machine_id}`
        });
        return { deactivated: true };
    }

    listAuditLogs(limit = 100) {
        const safeLimit = Math.max(1, Math.min(500, Math.floor(Number(limit) || 100)));
        return this.db.prepare(`
            SELECT * FROM license_audit_logs ORDER BY created_at DESC LIMIT ?
        `).all(safeLimit);
    }
}

module.exports = {
    DEFAULT_ADMIN_PASSWORD,
    DEFAULT_ADMIN_USER_ID,
    DEFAULT_LICENSE_KEY,
    LicenseManager,
    computeMachineFingerprint,
    generateLicenseKey,
    getDeviceInfo,
    hashPassword,
    verifyPassword
};
