const crypto = require('node:crypto');
const mongoose = require('mongoose');
const {
    DEFAULT_ADMIN_PASSWORD,
    DEFAULT_ADMIN_USER_ID,
    DEFAULT_LICENSE_KEY,
    generateLicenseKey,
    generateSessionToken,
    getDeviceInfo,
    hashPassword,
    hashSessionToken,
    normalizeLicenseKey,
    normalizeUserId,
    verifyPassword
} = require('./license-common');
const { createLicenseModels } = require('./license-models');

function newObjectIdString() {
    return new mongoose.Types.ObjectId().toString();
}

function createMemoryLicenseStore() {
    const models = createLicenseModels(mongoose);
    const licenses = [];
    const users = [];
    const bindings = [];
    const auditLogs = [];

    const validateDoc = async (Model, payload) => {
        const doc = new Model(payload);
        try {
            await doc.validate();
        } catch (err) {
            const first = Object.values(err?.errors || {})[0];
            throw new Error(first?.message || err?.message || 'Validation failed.');
        }
        return doc.toObject();
    };

    const isoOrNull = (val) => {
        if (!val) return null;
        const d = val instanceof Date ? val : new Date(val);
        return Number.isNaN(d.getTime()) ? null : d.toISOString();
    };

    const cloneLicense = (l) => (l ? { ...l, expiresAt: isoOrNull(l.expiresAt), activatedAt: isoOrNull(l.activatedAt), createdAt: isoOrNull(l.createdAt), updatedAt: isoOrNull(l.updatedAt) } : null);
    const cloneUser = (u) => {
        if (!u) return null;
        const lic = licenses.find((l) => l.id === u.licenseId);
        return {
            ...u,
            licenseKey: lic?.licenseKey || '',
            licenseLabel: lic?.label || '',
            createdAt: isoOrNull(u.createdAt),
            updatedAt: isoOrNull(u.updatedAt)
        };
    };
    const cloneBinding = (b) => {
        if (!b) return null;
        const lic = licenses.find((l) => l.id === b.licenseId);
        const user = users.find((u) => u.id === b.userId);
        return {
            ...b,
            licenseKey: lic?.licenseKey || '',
            userRecordId: b.userId,
            userId: user?.userId || '',
            boundAt: isoOrNull(b.boundAt),
            lastHeartbeatAt: isoOrNull(b.lastHeartbeatAt),
            deactivatedAt: isoOrNull(b.deactivatedAt)
        };
    };

    return {
        async countLicenses() { return licenses.length; },
        async findLicenseById(id) { return cloneLicense(licenses.find((l) => l.id === String(id))); },
        async findLicenseByKey(licenseKey) { return cloneLicense(licenses.find((l) => l.licenseKey === licenseKey)); },
        async listLicenses() {
            return [...licenses].sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt)).map(cloneLicense);
        },
        async createLicense(data) {
            const now = new Date();
            const obj = await validateDoc(models.License, { ...data });
            if (licenses.some((l) => l.licenseKey === obj.licenseKey)) {
                throw new Error(`License key "${obj.licenseKey}" already exists.`);
            }
            const record = {
                id: String(obj._id),
                licenseKey: obj.licenseKey,
                label: obj.label || '',
                role: obj.role === 'admin' ? 'admin' : 'user',
                maxUsers: obj.maxUsers,
                maxMachines: obj.maxMachines,
                validityDays: obj.validityDays ?? null,
                expiresAt: isoOrNull(obj.expiresAt),
                status: obj.status || 'active',
                activatedAt: isoOrNull(obj.activatedAt),
                createdAt: now.toISOString(),
                updatedAt: now.toISOString()
            };
            licenses.push(record);
            return cloneLicense(record);
        },
        async updateLicense(id, updates) {
            const idx = licenses.findIndex((l) => l.id === String(id));
            if (idx < 0) return null;
            const merged = { ...licenses[idx], ...updates, updatedAt: new Date().toISOString() };
            await validateDoc(models.License, { ...merged, _id: merged.id });
            licenses[idx] = merged;
            return cloneLicense(merged);
        },

        async findUserById(id) { return cloneUser(users.find((u) => u.id === String(id))); },
        async findUserByUserId(userId) { return cloneUser(users.find((u) => u.userId === userId)); },
        async countUsersByLicense(licenseId) { return users.filter((u) => u.licenseId === String(licenseId)).length; },
        async hasAdminForLicense(licenseId) { return users.some((u) => u.licenseId === String(licenseId) && u.role === 'admin'); },
        async countOtherActiveAdmins(excludeUserId) {
            return users.filter((u) => u.id !== String(excludeUserId) && u.role === 'admin' && u.status === 'active').length;
        },
        async listUsers() {
            return [...users].sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt)).map(cloneUser);
        },
        async createUser(data) {
            const now = new Date();
            const obj = await validateDoc(models.AuthorizedUser, { ...data, licenseId: data.licenseId || newObjectIdString() });
            if (users.some((u) => u.userId === obj.userId)) {
                throw new Error(`User "${obj.userId}" already exists.`);
            }
            const record = {
                id: String(obj._id),
                userId: obj.userId,
                displayName: obj.displayName || '',
                passwordHash: obj.passwordHash,
                role: obj.role || 'user',
                licenseId: String(data.licenseId),
                status: obj.status || 'active',
                createdAt: now.toISOString(),
                updatedAt: now.toISOString()
            };
            users.push(record);
            return cloneUser(record);
        },
        async updateUser(id, updates) {
            const idx = users.findIndex((u) => u.id === String(id));
            if (idx < 0) return null;
            const merged = { ...users[idx], ...updates, updatedAt: new Date().toISOString() };
            await validateDoc(models.AuthorizedUser, { ...merged, _id: merged.id });
            users[idx] = merged;
            return cloneUser(merged);
        },

        async findActiveBindingsByLicense(licenseId) {
            return bindings.filter((b) => b.licenseId === String(licenseId) && b.isActive).map(cloneBinding);
        },
        async countActiveBindingsByLicense(licenseId) {
            return bindings.filter((b) => b.licenseId === String(licenseId) && b.isActive).length;
        },
        async findBindingByLicenseAndMachine(licenseId, machineId) {
            return cloneBinding(bindings.find((b) => b.licenseId === String(licenseId) && b.machineId === machineId));
        },
        async findActiveBindingByTokenHash(sessionTokenHash) {
            return cloneBinding(bindings.find((b) => b.sessionTokenHash === sessionTokenHash && b.isActive));
        },
        async findBindingById(id) {
            return cloneBinding(bindings.find((b) => b.id === String(id)));
        },
        async upsertBinding({ licenseId, machineId, ...rest }) {
            const idx = bindings.findIndex((b) => b.licenseId === String(licenseId) && b.machineId === machineId);
            if (idx >= 0) {
                bindings[idx] = { ...bindings[idx], ...rest, licenseId: String(licenseId), machineId };
                return cloneBinding(bindings[idx]);
            }
            const obj = await validateDoc(models.DeviceBinding, {
                licenseId: String(licenseId),
                machineId,
                userId: rest.userId ? String(rest.userId) : null,
                machineName: rest.machineName,
                platform: rest.platform,
                sessionTokenHash: rest.sessionTokenHash,
                isActive: rest.isActive !== false,
                boundAt: rest.boundAt,
                lastHeartbeatAt: rest.lastHeartbeatAt,
                deactivatedAt: rest.deactivatedAt || null
            });
            const record = {
                id: String(obj._id),
                licenseId: String(licenseId),
                userId: rest.userId ? String(rest.userId) : '',
                machineId,
                machineName: obj.machineName || '',
                platform: obj.platform || '',
                sessionTokenHash: obj.sessionTokenHash || '',
                isActive: obj.isActive === true,
                boundAt: isoOrNull(obj.boundAt),
                lastHeartbeatAt: isoOrNull(obj.lastHeartbeatAt),
                deactivatedAt: isoOrNull(obj.deactivatedAt)
            };
            bindings.push(record);
            return cloneBinding(record);
        },
        async updateBindingById(id, updates) {
            const idx = bindings.findIndex((b) => b.id === String(id));
            if (idx < 0) return null;
            bindings[idx] = { ...bindings[idx], ...updates };
            return cloneBinding(bindings[idx]);
        },
        async deactivateBindingsByLicense(licenseId, deactivatedAt) {
            for (const b of bindings) {
                if (b.licenseId === String(licenseId) && b.isActive) {
                    b.isActive = false;
                    b.sessionTokenHash = '';
                    b.deactivatedAt = isoOrNull(deactivatedAt);
                }
            }
        },
        async deactivateBindingsByUser(userId, deactivatedAt) {
            for (const b of bindings) {
                if (b.userId === String(userId) && b.isActive) {
                    b.isActive = false;
                    b.sessionTokenHash = '';
                    b.deactivatedAt = isoOrNull(deactivatedAt);
                }
            }
        },
        async listBindings() {
            return [...bindings]
                .sort((a, b) => Number(b.isActive) - Number(a.isActive) || Date.parse(b.lastHeartbeatAt) - Date.parse(a.lastHeartbeatAt))
                .map(cloneBinding);
        },

        async appendAuditLog(entry) {
            const obj = await validateDoc(models.LicenseAuditLog, {
                ...entry,
                createdAt: entry.createdAt || new Date()
            });
            const record = {
                id: String(obj._id),
                eventType: obj.eventType,
                userId: obj.userId || '',
                licenseKey: obj.licenseKey || '',
                machineId: obj.machineId || '',
                details: obj.details || '',
                createdAt: isoOrNull(obj.createdAt)
            };
            auditLogs.push(record);
            return { ...record };
        },
        async listAuditLogs(limit = 100) {
            const safeLimit = Math.max(1, Math.min(500, Math.floor(Number(limit) || 100)));
            return [...auditLogs]
                .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))
                .slice(0, safeLimit)
                .map((x) => ({ ...x }));
        },
        async clearAuditLogs() {
            const deleted = auditLogs.length;
            auditLogs.length = 0;
            return { deleted };
        },
        isReady() {
            return true;
        }
    };
}

class LicenseService {
    constructor(store, options = {}) {
        this.store = store;
        this.nowFn = typeof options.now === 'function' ? options.now : () => new Date();
        this.licenseLocks = new Map();
    }

    nowDate() {
        return this.nowFn();
    }

    nowIso() {
        return this.nowDate().toISOString();
    }

    async withLicenseLock(licenseId, fn) {
        const key = String(licenseId || 'global');
        const prev = this.licenseLocks.get(key) || Promise.resolve();
        const run = prev.then(fn, fn);
        this.licenseLocks.set(key, run.catch(() => {}));
        try {
            return await run;
        } finally {
            if (this.licenseLocks.get(key) === run) {
                this.licenseLocks.delete(key);
            }
        }
    }

    async logAudit(eventType, { userId = '', licenseKey = '', machineId = '', details = '' } = {}) {
        return this.store.appendAuditLog({
            eventType: String(eventType || 'event'),
            userId: String(userId || ''),
            licenseKey: String(licenseKey || ''),
            machineId: String(machineId || ''),
            details: String(details || ''),
            createdAt: this.nowDate()
        });
    }

    async seedDefaultsIfEmpty({
        licenseKey = DEFAULT_LICENSE_KEY,
        adminUserId = DEFAULT_ADMIN_USER_ID,
        adminPassword = DEFAULT_ADMIN_PASSWORD
    } = {}) {
        const count = await this.store.countLicenses();
        if (count > 0) return false;

        const license = await this.store.createLicense({
            licenseKey: normalizeLicenseKey(licenseKey),
            label: 'Default Administrator License',
            role: 'admin',
            maxUsers: 5,
            maxMachines: 1,
            validityDays: 365,
            expiresAt: null,
            status: 'active',
            activatedAt: null
        });

        await this.store.createUser({
            userId: normalizeUserId(adminUserId),
            displayName: 'Administrator',
            passwordHash: hashPassword(adminPassword),
            role: 'admin',
            licenseId: license.id,
            status: 'active'
        });

        await this.logAudit('license_created', {
            userId: normalizeUserId(adminUserId),
            licenseKey: license.licenseKey,
            details: 'Seeded default administrator license (1 machine, 5 users, 365-day validity)'
        });
        return true;
    }

    isLicenseExpired(license) {
        if (!license || !license.expiresAt) return false;
        const expiryMs = Date.parse(license.expiresAt);
        if (Number.isNaN(expiryMs)) return false;
        return this.nowDate().getTime() > expiryMs;
    }

    formatPublicSession(user, license, binding) {
        const expiryMs = license.expiresAt ? Date.parse(license.expiresAt) : NaN;
        const daysRemaining = Number.isNaN(expiryMs)
            ? null
            : Math.max(0, Math.ceil((expiryMs - this.nowDate().getTime()) / 86400000));
        const role = user?.role || (license.licenseKey === DEFAULT_LICENSE_KEY ? 'admin' : (license.role || 'user'));
        return {
            userRecordId: user?.id || '',
            userId: user?.userId || license.licenseKey,
            displayName: user?.displayName || license.label || license.licenseKey,
            role,
            licenseId: license.id,
            licenseKey: license.licenseKey,
            licenseLabel: license.label || '',
            licenseStatus: license.status,
            maxUsers: license.maxUsers,
            maxMachines: license.maxMachines,
            validityDays: license.validityDays,
            activatedAt: license.activatedAt || '',
            expiresAt: license.expiresAt || '',
            daysRemaining,
            bindingId: binding.id,
            machineId: binding.machineId,
            machineName: binding.machineName,
            platform: binding.platform,
            boundAt: binding.boundAt || '',
            lastHeartbeatAt: binding.lastHeartbeatAt || ''
        };
    }

    async activateByKey({ licenseKey = '', machineId = '', machineName = '', platform = '' } = {}) {
        const normKey = normalizeLicenseKey(licenseKey);
        const device = getDeviceInfo({ machineId, machineName, platform });

        if (!normKey) {
            throw new Error('Enter a valid License Key.');
        }

        const license = await this.store.findLicenseByKey(normKey);
        if (!license) {
            await this.logAudit('login_failed', {
                licenseKey: normKey,
                machineId: device.machineId,
                details: 'Invalid license key'
            });
            throw new Error('Invalid License Key.');
        }

        return this._activateLicenseBinding({ license, user: null, actorLabel: normKey, device });
    }

    async _activateLicenseBinding({ license, user = null, actorLabel = '', device }) {
        return this.withLicenseLock(license.id, async () => {
            const freshLicense = await this.store.findLicenseById(license.id);
            if (!freshLicense || freshLicense.status !== 'active') {
                await this.logAudit('login_failed', {
                    userId: user?.userId || '',
                    licenseKey: freshLicense?.licenseKey || license.licenseKey,
                    machineId: device.machineId,
                    details: `License status is ${freshLicense?.status || 'missing'}`
                });
                throw new Error(`License is ${freshLicense?.status || 'invalid'}. Contact your administrator.`);
            }

            let workingLicense = freshLicense;
            const nowMs = this.nowDate().getTime();
            const nowDate = new Date(nowMs);

            if (!workingLicense.activatedAt) {
                const expiresAt = workingLicense.expiresAt
                    ? new Date(workingLicense.expiresAt)
                    : (workingLicense.validityDays && workingLicense.validityDays > 0
                        ? new Date(nowMs + workingLicense.validityDays * 86400000)
                        : null);
                workingLicense = await this.store.updateLicense(workingLicense.id, {
                    activatedAt: nowDate,
                    expiresAt
                });
            }

            if (this.isLicenseExpired(workingLicense)) {
                await this.logAudit('expired', {
                    userId: user?.userId || '',
                    licenseKey: workingLicense.licenseKey,
                    machineId: device.machineId,
                    details: `License expired at ${workingLicense.expiresAt}`
                });
                throw new Error(`License expired on ${String(workingLicense.expiresAt).slice(0, 10)}.`);
            }

            const activeBindings = await this.store.findActiveBindingsByLicense(workingLicense.id);
            const sameMachine = activeBindings.find((b) => b.machineId === device.machineId);
            const otherMachines = activeBindings.filter((b) => b.machineId !== device.machineId);
            const maxMachines = Math.max(1, Number(workingLicense.maxMachines) || 1);

            if (!sameMachine && otherMachines.length >= maxMachines) {
                const blocker = otherMachines[0];
                await this.logAudit('concurrent_blocked', {
                    userId: user?.userId || '',
                    licenseKey: workingLicense.licenseKey,
                    machineId: device.machineId,
                    details: `Blocked: already active on ${blocker.machineName || blocker.machineId} (${blocker.machineId})`
                });
                throw new Error(
                    `This license is already active on another device (${blocker.machineName || blocker.machineId}). Deactivate it there first.`
                );
            }

            const sessionToken = generateSessionToken();
            const tokenHash = hashSessionToken(sessionToken);

            const binding = await this.store.upsertBinding({
                licenseId: workingLicense.id,
                userId: user?.id || null,
                machineId: device.machineId,
                machineName: device.machineName,
                platform: device.platform,
                sessionTokenHash: tokenHash,
                isActive: true,
                boundAt: nowDate,
                lastHeartbeatAt: nowDate,
                deactivatedAt: null
            });

            await this.logAudit(sameMachine ? 'login' : 'activation', {
                userId: user?.userId || actorLabel,
                licenseKey: workingLicense.licenseKey,
                machineId: device.machineId,
                details: `Activated on ${device.machineName} (${device.platform})`
            });

            return {
                ok: true,
                sessionToken,
                session: this.formatPublicSession(user, workingLicense, binding)
            };
        });
    }

    async activateAndLogin({ userId, password, licenseKey = '', machineId = '', machineName = '', platform = '' } = {}) {
        const normUser = normalizeUserId(userId);
        const normKey = normalizeLicenseKey(licenseKey);
        const device = getDeviceInfo({ machineId, machineName, platform });

        if (!normUser && normKey) {
            return this.activateByKey({ licenseKey: normKey, machineId, machineName, platform });
        }
        if (!normUser || !password) {
            throw new Error('Enter both User ID / Email and password.');
        }

        const user = await this.store.findUserByUserId(normUser);
        if (!user || user.status !== 'active') {
            await this.logAudit('login_failed', {
                userId: normUser,
                licenseKey: normKey,
                machineId: device.machineId,
                details: user ? 'User account is disabled' : 'User not found'
            });
            throw new Error('Invalid User ID or password.');
        }

        if (!verifyPassword(password, user.passwordHash)) {
            await this.logAudit('login_failed', {
                userId: normUser,
                licenseKey: normKey,
                machineId: device.machineId,
                details: 'Incorrect password'
            });
            throw new Error('Invalid User ID or password.');
        }

        let license;
        if (normKey) {
            license = await this.store.findLicenseByKey(normKey);
            if (!license || license.id !== user.licenseId) {
                await this.logAudit('login_failed', {
                    userId: normUser,
                    licenseKey: normKey,
                    machineId: device.machineId,
                    details: 'License key does not match this authorized user'
                });
                throw new Error('License key is invalid or not assigned to this user.');
            }
        } else {
            license = await this.store.findLicenseById(user.licenseId);
        }

        if (!license) {
            throw new Error('No license is assigned to this user.');
        }

        return this._activateLicenseBinding({ license, user, actorLabel: normUser, device });
    }

    async validateSession({ sessionToken, machineId = '' } = {}) {
        if (!sessionToken) return { valid: false, reason: 'No active session.' };
        const device = getDeviceInfo({ machineId });
        const tokenHash = hashSessionToken(sessionToken);

        const binding = await this.store.findActiveBindingByTokenHash(tokenHash);
        if (!binding) return { valid: false, reason: 'Session has been deactivated or signed out.' };

        if (binding.machineId !== device.machineId) {
            await this.logAudit('device_rejected', {
                userId: binding.userId || '',
                licenseKey: binding.licenseKey || '',
                machineId: device.machineId,
                details: `Session token used on unauthorized device (bound to ${binding.machineId})`
            });
            return { valid: false, reason: 'This session belongs to a different device.' };
        }

        let user = null;
        if (binding.userRecordId) {
            user = await this.store.findUserById(binding.userRecordId);
            if (!user || user.status !== 'active') {
                return { valid: false, reason: 'User account is disabled.' };
            }
        }

        const license = await this.store.findLicenseById(binding.licenseId);
        if (!license || license.status !== 'active') {
            return { valid: false, reason: `License is ${license?.status || 'invalid'}.` };
        }
        if (this.isLicenseExpired(license)) {
            await this.logAudit('expired', {
                userId: user?.userId || license.licenseKey,
                licenseKey: license.licenseKey,
                machineId: device.machineId,
                details: `Session expired at ${license.expiresAt}`
            });
            return { valid: false, reason: `License expired on ${String(license.expiresAt).slice(0, 10)}.` };
        }

        const nowDate = this.nowDate();
        const refreshed = await this.store.updateBindingById(binding.id, { lastHeartbeatAt: nowDate });
        return {
            valid: true,
            session: this.formatPublicSession(user, license, refreshed || binding)
        };
    }

    async deactivateSession({ sessionToken, machineId = '' } = {}) {
        if (!sessionToken) return { deactivated: false };
        const device = getDeviceInfo({ machineId });
        const tokenHash = hashSessionToken(sessionToken);

        const binding = await this.store.findActiveBindingByTokenHash(tokenHash);
        if (!binding) return { deactivated: false };
        if (machineId && binding.machineId !== device.machineId) {
            throw new Error('Cannot deactivate a binding from a different machine.');
        }

        await this.store.updateBindingById(binding.id, {
            isActive: false,
            sessionTokenHash: '',
            deactivatedAt: this.nowDate()
        });

        await this.logAudit('deactivation', {
            userId: binding.userId || '',
            licenseKey: binding.licenseKey || '',
            machineId: binding.machineId,
            details: `Deactivated device ${binding.machineName || binding.machineId}`
        });
        return { deactivated: true };
    }

    async listLicenses() {
        const all = await this.store.listLicenses();
        return Promise.all(all.map(async (lic) => {
            const [userCount, activeDevices, hasAdminUser] = await Promise.all([
                this.store.countUsersByLicense(lic.id),
                this.store.countActiveBindingsByLicense(lic.id),
                this.store.hasAdminForLicense(lic.id)
            ]);
            return {
                ...lic,
                expiresAt: lic.expiresAt || '',
                activatedAt: lic.activatedAt || '',
                userCount,
                activeDevices,
                isAdminLicense: lic.licenseKey === DEFAULT_LICENSE_KEY || lic.role === 'admin' || hasAdminUser,
                expired: this.isLicenseExpired(lic)
            };
        }));
    }

    async createLicense({ licenseKey = '', label = '', role = 'user', maxUsers = 1, maxMachines = 1, validityDays = 365, expiresAt = null } = {}) {
        const key = normalizeLicenseKey(licenseKey) || generateLicenseKey();
        const existing = await this.store.findLicenseByKey(key);
        if (existing) throw new Error(`License key "${key}" already exists.`);
        const safeRole = role === 'admin' ? 'admin' : 'user';
        const safeMaxUsers = Math.max(1, Math.floor(Number(maxUsers) || 1));
        const safeMaxMachines = Math.max(1, Math.floor(Number(maxMachines) || 1));
        const safeValidity = validityDays === '' || validityDays === null || validityDays === undefined
            ? null
            : Math.max(1, Math.floor(Number(validityDays) || 1));
        if (expiresAt && Number.isNaN(Date.parse(expiresAt))) {
            throw new Error('Invalid expiry date.');
        }

        const created = await this.store.createLicense({
            licenseKey: key,
            label: String(label || '').trim(),
            role: safeRole,
            maxUsers: safeMaxUsers,
            maxMachines: safeMaxMachines,
            validityDays: safeValidity,
            expiresAt: expiresAt ? new Date(expiresAt) : null,
            status: 'active',
            activatedAt: null
        });

        await this.logAudit('license_created', {
            licenseKey: key,
            details: `Role: ${safeRole}, Max users: ${safeMaxUsers}, Max machines: ${safeMaxMachines}, Validity: ${safeValidity || 'none'}d`
        });
        const all = await this.listLicenses();
        return all.find((l) => l.id === created.id) || created;
    }

    async updateLicense({ id, label, role, maxUsers, maxMachines, validityDays, expiresAt, status } = {}) {
        const current = await this.store.findLicenseById(id);
        if (!current) throw new Error('License not found.');

        const nextStatus = ['active', 'suspended', 'revoked'].includes(status) ? status : current.status;
        const hasAdminUser = await this.store.hasAdminForLicense(current.id);
        const isCurrentAdmin = current.licenseKey === DEFAULT_LICENSE_KEY || current.role === 'admin' || hasAdminUser;
        if (nextStatus !== 'active' && isCurrentAdmin) {
            throw new Error('The administrator license cannot be suspended or revoked.');
        }
        const nextRole = role === 'admin' || role === 'user' ? role : (current.role || 'user');
        if (current.licenseKey === DEFAULT_LICENSE_KEY && nextRole !== 'admin') {
            throw new Error('The default administrator license role cannot be downgraded.');
        }

        const nextLabel = label !== undefined ? String(label).trim() : current.label;
        const nextMaxUsers = maxUsers !== undefined ? Math.max(1, Math.floor(Number(maxUsers) || 1)) : current.maxUsers;
        const nextMaxMachines = maxMachines !== undefined ? Math.max(1, Math.floor(Number(maxMachines) || 1)) : current.maxMachines;
        const nextValidity = validityDays !== undefined
            ? (validityDays === '' || validityDays === null ? null : Math.max(1, Math.floor(Number(validityDays) || 1)))
            : current.validityDays;

        let nextExpiry = current.expiresAt ? new Date(current.expiresAt) : null;
        if (expiresAt !== undefined) {
            if (!expiresAt) nextExpiry = null;
            else {
                if (Number.isNaN(Date.parse(expiresAt))) throw new Error('Invalid expiry date.');
                nextExpiry = new Date(expiresAt);
            }
        }

        await this.store.updateLicense(id, {
            label: nextLabel,
            role: nextRole,
            maxUsers: nextMaxUsers,
            maxMachines: nextMaxMachines,
            validityDays: nextValidity,
            expiresAt: nextExpiry,
            status: nextStatus
        });

        if (nextStatus !== 'active') {
            await this.store.deactivateBindingsByLicense(id, this.nowDate());
        }

        await this.logAudit('license_updated', {
            licenseKey: current.licenseKey,
            details: `Status: ${nextStatus}, Max users: ${nextMaxUsers}, Max machines: ${nextMaxMachines}`
        });
        const all = await this.listLicenses();
        return all.find((l) => l.id === id);
    }

    async listUsers() {
        const users = await this.store.listUsers();
        return users.map(({ passwordHash, ...rest }) => rest);
    }

    async createUser({ userId, displayName = '', password, role = 'user', licenseId } = {}) {
        const normUser = normalizeUserId(userId);
        if (!normUser) throw new Error('User ID / Email is required.');
        if (!password || String(password).length < 6) {
            throw new Error('Password must be at least 6 characters.');
        }
        const license = await this.store.findLicenseById(licenseId);
        if (!license) throw new Error('Select a valid license.');

        const exists = await this.store.findUserByUserId(normUser);
        if (exists) throw new Error(`User "${normUser}" already exists.`);

        const userCount = await this.store.countUsersByLicense(license.id);
        if (userCount >= license.maxUsers) {
            throw new Error(`License "${license.licenseKey}" has reached its max user limit (${license.maxUsers}).`);
        }

        const safeRole = role === 'admin' ? 'admin' : 'user';
        const created = await this.store.createUser({
            userId: normUser,
            displayName: String(displayName || '').trim(),
            passwordHash: hashPassword(password),
            role: safeRole,
            licenseId: license.id,
            status: 'active'
        });

        await this.logAudit('user_created', {
            userId: normUser,
            licenseKey: license.licenseKey,
            details: `Role: ${safeRole}`
        });
        const { passwordHash, ...pub } = created;
        return pub;
    }

    async updateUser({ id, displayName, role, status, licenseId, password } = {}) {
        const current = await this.store.findUserById(id);
        if (!current) throw new Error('User not found.');

        const nextLicenseId = licenseId || current.licenseId;
        if (nextLicenseId !== current.licenseId) {
            const targetLic = await this.store.findLicenseById(nextLicenseId);
            if (!targetLic) throw new Error('Target license not found.');
            const count = await this.store.countUsersByLicense(targetLic.id);
            if (count >= targetLic.maxUsers) {
                throw new Error(`Target license has reached its max user limit (${targetLic.maxUsers}).`);
            }
        }

        const nextName = displayName !== undefined ? String(displayName).trim() : current.displayName;
        const nextRole = ['admin', 'user'].includes(role) ? role : current.role;
        const nextStatus = ['active', 'disabled'].includes(status) ? status : current.status;
        if (current.role === 'admin' && (nextStatus !== 'active' || nextRole !== 'admin')) {
            const otherAdmins = await this.store.countOtherActiveAdmins(id);
            if (otherAdmins === 0) {
                throw new Error('At least one active administrator account must remain enabled.');
            }
        }
        if (password && String(password).length < 6) {
            throw new Error('Password must be at least 6 characters.');
        }

        const updates = {
            displayName: nextName,
            role: nextRole,
            status: nextStatus,
            licenseId: nextLicenseId
        };
        if (password) updates.passwordHash = hashPassword(password);

        const updated = await this.store.updateUser(id, updates);
        if (nextStatus !== 'active') {
            await this.store.deactivateBindingsByUser(id, this.nowDate());
        }

        await this.logAudit('user_updated', {
            userId: current.userId,
            details: `Role: ${nextRole}, Status: ${nextStatus}${password ? ', Password reset' : ''}`
        });
        const { passwordHash, ...pub } = updated;
        return pub;
    }

    async listBindings() {
        return this.store.listBindings();
    }

    async forceDeactivateBinding(bindingId) {
        const binding = await this.store.findBindingById(bindingId);
        if (!binding) throw new Error('Device binding not found.');
        await this.store.updateBindingById(bindingId, {
            isActive: false,
            sessionTokenHash: '',
            deactivatedAt: this.nowDate()
        });
        await this.logAudit('deactivation', {
            machineId: binding.machineId,
            details: `Admin released device ${binding.machineName || binding.machineId}`
        });
        return { deactivated: true };
    }

    async listAuditLogs(limit = 100) {
        return this.store.listAuditLogs(limit);
    }

    async clearAuditLogs() {
        return this.store.clearAuditLogs();
    }
}

module.exports = {
    LicenseService,
    createMemoryLicenseStore
};
