const dns = require('node:dns');
const mongoose = require('mongoose');
const { redactSecrets } = require('./license-common');

const { Schema } = mongoose;

const LicenseSchema = new Schema({
    licenseKey: { type: String, required: true, unique: true, uppercase: true, trim: true },
    label: { type: String, default: '', trim: true },
    role: { type: String, enum: ['admin', 'user'], default: 'user' },
    maxUsers: { type: Number, required: true, min: 1, default: 1 },
    maxMachines: { type: Number, required: true, min: 1, default: 1 },
    validityDays: { type: Number, default: null },
    expiresAt: { type: Date, default: null },
    status: { type: String, enum: ['active', 'suspended', 'revoked'], default: 'active' },
    activatedAt: { type: Date, default: null }
}, {
    timestamps: true,
    collection: 'licenses'
});

const AuthorizedUserSchema = new Schema({
    userId: { type: String, required: true, unique: true, lowercase: true, trim: true },
    displayName: { type: String, default: '', trim: true },
    passwordHash: { type: String, required: true },
    role: { type: String, enum: ['admin', 'user'], default: 'user' },
    licenseId: { type: Schema.Types.ObjectId, ref: 'License', required: true, index: true },
    status: { type: String, enum: ['active', 'disabled'], default: 'active' }
}, {
    timestamps: true,
    collection: 'authorized_users'
});

const DeviceBindingSchema = new Schema({
    licenseId: { type: Schema.Types.ObjectId, ref: 'License', required: true },
    userId: { type: Schema.Types.ObjectId, ref: 'AuthorizedUser', required: false, default: null },
    machineId: { type: String, required: true, trim: true },
    machineName: { type: String, default: '', trim: true },
    platform: { type: String, default: '', trim: true },
    sessionTokenHash: { type: String, default: '', index: true },
    isActive: { type: Boolean, default: true },
    boundAt: { type: Date, required: true },
    lastHeartbeatAt: { type: Date, required: true },
    deactivatedAt: { type: Date, default: null }
}, {
    timestamps: false,
    collection: 'device_bindings'
});

DeviceBindingSchema.index({ licenseId: 1, machineId: 1 }, { unique: true });
DeviceBindingSchema.index({ licenseId: 1, isActive: 1 });

const LicenseAuditLogSchema = new Schema({
    eventType: { type: String, required: true, trim: true },
    userId: { type: String, default: '', trim: true },
    licenseKey: { type: String, default: '', trim: true },
    machineId: { type: String, default: '', trim: true },
    details: { type: String, default: '', trim: true },
    createdAt: { type: Date, default: Date.now, index: -1 }
}, {
    timestamps: false,
    collection: 'license_audit_logs'
});

function createLicenseModels(connection = mongoose) {
    return {
        License: connection.models.License || connection.model('License', LicenseSchema),
        AuthorizedUser: connection.models.AuthorizedUser || connection.model('AuthorizedUser', AuthorizedUserSchema),
        DeviceBinding: connection.models.DeviceBinding || connection.model('DeviceBinding', DeviceBindingSchema),
        LicenseAuditLog: connection.models.LicenseAuditLog || connection.model('LicenseAuditLog', LicenseAuditLogSchema)
    };
}

function toIso(value) {
    if (!value) return null;
    const d = value instanceof Date ? value : new Date(value);
    return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

function serializeLicense(doc) {
    if (!doc) return null;
    return {
        id: String(doc._id),
        licenseKey: doc.licenseKey,
        label: doc.label || '',
        role: doc.role === 'admin' ? 'admin' : 'user',
        maxUsers: Number(doc.maxUsers) || 1,
        maxMachines: Number(doc.maxMachines) || 1,
        validityDays: doc.validityDays ?? null,
        expiresAt: toIso(doc.expiresAt),
        status: doc.status || 'active',
        activatedAt: toIso(doc.activatedAt),
        createdAt: toIso(doc.createdAt),
        updatedAt: toIso(doc.updatedAt)
    };
}

function serializeUser(doc) {
    if (!doc) return null;
    const licObj = doc.licenseId && typeof doc.licenseId === 'object' && doc.licenseId._id
        ? doc.licenseId
        : null;
    return {
        id: String(doc._id),
        userId: doc.userId,
        displayName: doc.displayName || '',
        passwordHash: doc.passwordHash,
        role: doc.role || 'user',
        licenseId: licObj ? String(licObj._id) : String(doc.licenseId),
        licenseKey: licObj?.licenseKey || '',
        licenseLabel: licObj?.label || '',
        status: doc.status || 'active',
        createdAt: toIso(doc.createdAt),
        updatedAt: toIso(doc.updatedAt)
    };
}

function serializeBinding(doc) {
    if (!doc) return null;
    const licObj = doc.licenseId && typeof doc.licenseId === 'object' && doc.licenseId._id ? doc.licenseId : null;
    const userObj = doc.userId && typeof doc.userId === 'object' && doc.userId._id ? doc.userId : null;
    return {
        id: String(doc._id),
        licenseId: licObj ? String(licObj._id) : String(doc.licenseId),
        licenseKey: licObj?.licenseKey || '',
        userRecordId: userObj ? String(userObj._id) : (doc.userId ? String(doc.userId) : ''),
        userId: userObj?.userId || '',
        machineId: doc.machineId,
        machineName: doc.machineName || '',
        platform: doc.platform || '',
        sessionTokenHash: doc.sessionTokenHash || '',
        isActive: doc.isActive === true,
        boundAt: toIso(doc.boundAt),
        lastHeartbeatAt: toIso(doc.lastHeartbeatAt),
        deactivatedAt: toIso(doc.deactivatedAt)
    };
}

function serializeAuditLog(doc) {
    if (!doc) return null;
    return {
        id: String(doc._id),
        eventType: doc.eventType,
        userId: doc.userId || '',
        licenseKey: doc.licenseKey || '',
        machineId: doc.machineId || '',
        details: doc.details || '',
        createdAt: toIso(doc.createdAt)
    };
}

function createMongooseLicenseStore(connection = mongoose) {
    const { License, AuthorizedUser, DeviceBinding, LicenseAuditLog } = createLicenseModels(connection);

    return {
        models: { License, AuthorizedUser, DeviceBinding, LicenseAuditLog },

        async countLicenses() {
            return License.countDocuments();
        },
        async findLicenseById(id) {
            if (!mongoose.isValidObjectId(id)) return null;
            return serializeLicense(await License.findById(id).lean());
        },
        async findLicenseByKey(licenseKey) {
            return serializeLicense(await License.findOne({ licenseKey }).lean());
        },
        async listLicenses() {
            const docs = await License.find().sort({ createdAt: -1 }).lean();
            return docs.map(serializeLicense);
        },
        async createLicense(data) {
            const doc = await License.create(data);
            return serializeLicense(doc.toObject());
        },
        async updateLicense(id, updates) {
            if (!mongoose.isValidObjectId(id)) return null;
            const doc = await License.findByIdAndUpdate(id, { $set: updates }, { new: true, runValidators: true }).lean();
            return serializeLicense(doc);
        },

        async findUserById(id) {
            if (!mongoose.isValidObjectId(id)) return null;
            return serializeUser(await AuthorizedUser.findById(id).populate('licenseId', 'licenseKey label').lean());
        },
        async findUserByUserId(userId) {
            return serializeUser(await AuthorizedUser.findOne({ userId }).populate('licenseId', 'licenseKey label').lean());
        },
        async countUsersByLicense(licenseId) {
            return AuthorizedUser.countDocuments({ licenseId });
        },
        async hasAdminForLicense(licenseId) {
            const doc = await AuthorizedUser.findOne({ licenseId, role: 'admin' }).select('_id').lean();
            return Boolean(doc);
        },
        async countOtherActiveAdmins(excludeUserId) {
            return AuthorizedUser.countDocuments({
                _id: { $ne: excludeUserId },
                role: 'admin',
                status: 'active'
            });
        },
        async listUsers() {
            const docs = await AuthorizedUser.find()
                .populate('licenseId', 'licenseKey label')
                .sort({ createdAt: -1 })
                .lean();
            return docs.map(serializeUser);
        },
        async createUser(data) {
            const doc = await AuthorizedUser.create(data);
            const populated = await AuthorizedUser.findById(doc._id).populate('licenseId', 'licenseKey label').lean();
            return serializeUser(populated);
        },
        async updateUser(id, updates) {
            if (!mongoose.isValidObjectId(id)) return null;
            const doc = await AuthorizedUser.findByIdAndUpdate(id, { $set: updates }, { new: true, runValidators: true })
                .populate('licenseId', 'licenseKey label')
                .lean();
            return serializeUser(doc);
        },

        async findActiveBindingsByLicense(licenseId) {
            const docs = await DeviceBinding.find({ licenseId, isActive: true }).lean();
            return docs.map(serializeBinding);
        },
        async countActiveBindingsByLicense(licenseId) {
            return DeviceBinding.countDocuments({ licenseId, isActive: true });
        },
        async findBindingByLicenseAndMachine(licenseId, machineId) {
            return serializeBinding(await DeviceBinding.findOne({ licenseId, machineId }).lean());
        },
        async findActiveBindingByTokenHash(sessionTokenHash) {
            return serializeBinding(
                await DeviceBinding.findOne({ sessionTokenHash, isActive: true })
                    .populate('licenseId', 'licenseKey')
                    .populate('userId', 'userId')
                    .lean()
            );
        },
        async findBindingById(id) {
            if (!mongoose.isValidObjectId(id)) return null;
            return serializeBinding(await DeviceBinding.findById(id).lean());
        },
        async upsertBinding({ licenseId, machineId, ...rest }) {
            const doc = await DeviceBinding.findOneAndUpdate(
                { licenseId, machineId },
                { $set: { licenseId, machineId, ...rest } },
                { new: true, upsert: true, runValidators: true, setDefaultsOnInsert: true }
            ).lean();
            return serializeBinding(doc);
        },
        async updateBindingById(id, updates) {
            if (!mongoose.isValidObjectId(id)) return null;
            const doc = await DeviceBinding.findByIdAndUpdate(id, { $set: updates }, { new: true }).lean();
            return serializeBinding(doc);
        },
        async deactivateBindingsByLicense(licenseId, deactivatedAt) {
            await DeviceBinding.updateMany(
                { licenseId, isActive: true },
                { $set: { isActive: false, sessionTokenHash: '', deactivatedAt } }
            );
        },
        async deactivateBindingsByUser(userId, deactivatedAt) {
            await DeviceBinding.updateMany(
                { userId, isActive: true },
                { $set: { isActive: false, sessionTokenHash: '', deactivatedAt } }
            );
        },
        async listBindings() {
            const docs = await DeviceBinding.find()
                .populate('licenseId', 'licenseKey')
                .populate('userId', 'userId')
                .sort({ isActive: -1, lastHeartbeatAt: -1 })
                .lean();
            return docs.map(serializeBinding);
        },

        async appendAuditLog(entry) {
            const doc = await LicenseAuditLog.create(entry);
            return serializeAuditLog(doc.toObject());
        },
        async listAuditLogs(limit = 100) {
            const safeLimit = Math.max(1, Math.min(500, Math.floor(Number(limit) || 100)));
            const docs = await LicenseAuditLog.find().sort({ createdAt: -1 }).limit(safeLimit).lean();
            return docs.map(serializeAuditLog);
        },
        async clearAuditLogs() {
            const res = await LicenseAuditLog.deleteMany({});
            return { deleted: res.deletedCount || 0 };
        },

        isReady() {
            return connection.readyState === 1;
        }
    };
}

async function openConnectionWithSrvFallback(mongoUri, options = {}) {
    const baseOpts = {
        serverSelectionTimeoutMS: options.serverSelectionTimeoutMS || 10000
    };
    const conn = mongoose.createConnection(mongoUri, baseOpts);
    try {
        await conn.asPromise();
        return conn;
    } catch (err) {
        await conn.close().catch(() => {});
        const msg = String(err?.message || '');
        const isSrvDnsError = /^mongodb\+srv:\/\//i.test(mongoUri)
            && (/querySrv/i.test(msg) || /ECONNREFUSED|ETIMEOUT|ENOTFOUND|ESERVFAIL/i.test(msg));
        if (!isSrvDnsError) {
            throw new Error(redactSecrets(err?.message || 'Database connection failed.'));
        }

        // Windows/ISP local DNS resolvers often refuse SRV queries; retry with public DNS + IPv4.
        dns.setServers(['1.1.1.1', '8.8.8.8']);
        const retryConn = mongoose.createConnection(mongoUri, {
            ...baseOpts,
            family: 4
        });
        try {
            await retryConn.asPromise();
            return retryConn;
        } catch (retryErr) {
            await retryConn.close().catch(() => {});
            throw new Error(
                redactSecrets(`${retryErr.message}. Check network/DNS or Atlas IP Access List.`)
            );
        }
    }
}

async function connectMongooseLicenseStore(mongoUri, options = {}) {
    if (!mongoUri) {
        throw new Error('MongoDB connection URI is required (set MONGODB_URI).');
    }
    const conn = await openConnectionWithSrvFallback(mongoUri, options);
    const store = createMongooseLicenseStore(conn);
    await Promise.all([
        store.models.License.syncIndexes(),
        store.models.AuthorizedUser.syncIndexes(),
        store.models.DeviceBinding.syncIndexes(),
        store.models.LicenseAuditLog.syncIndexes()
    ]);
    return {
        connection: conn,
        store,
        async close() {
            await conn.close();
        }
    };
}

module.exports = {
    AuthorizedUserSchema,
    DeviceBindingSchema,
    LicenseAuditLogSchema,
    LicenseSchema,
    connectMongooseLicenseStore,
    createLicenseModels,
    createMongooseLicenseStore
};
