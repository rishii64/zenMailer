const crypto = require('node:crypto');
const mongoose = require('mongoose');

const { Schema } = mongoose;
const MAX_DELIVERY_LOGS = 50000;
const SHARED_WORKSPACE_KEY = 'shared';

const ContactSchema = new Schema({
    licenseId: { type: String, required: true, index: true },
    id: { type: String, required: true },
    email: { type: String, default: '', lowercase: true, trim: true },
    seq: { type: Number, default: 0 }
}, {
    strict: false,
    timestamps: false,
    collection: 'contacts'
});
ContactSchema.index({ licenseId: 1, id: 1 }, { unique: true });
ContactSchema.index({ licenseId: 1, seq: 1 });

const CampaignSchema = new Schema({
    licenseId: { type: String, required: true, index: true },
    id: { type: String, required: true },
    order: { type: Number, default: 0 }
}, {
    strict: false,
    timestamps: false,
    collection: 'campaigns'
});
CampaignSchema.index({ licenseId: 1, id: 1 }, { unique: true });
CampaignSchema.index({ licenseId: 1, order: 1 });

const CategorySchema = new Schema({
    licenseId: { type: String, required: true, index: true },
    name: { type: String, required: true, trim: true },
    seq: { type: Number, default: 0 }
}, {
    timestamps: true,
    collection: 'categories'
});
CategorySchema.index({ licenseId: 1, name: 1 }, { unique: true });
CategorySchema.index({ licenseId: 1, seq: 1 });

const AppSettingSchema = new Schema({
    licenseId: { type: String, required: true, unique: true },
    settings: { type: Schema.Types.Mixed, default: {} }
}, {
    timestamps: true,
    collection: 'appsettings'
});

const DeliveryLogSchema = new Schema({
    licenseId: { type: String, required: true, index: true },
    id: { type: String, required: true },
    trackingId: { type: String, default: '', index: true },
    timestamp: { type: String, default: '' },
    seq: { type: Number, default: 0 }
}, {
    strict: false,
    timestamps: false,
    collection: 'delivery_logs'
});
DeliveryLogSchema.index({ licenseId: 1, id: 1 }, { unique: true });
DeliveryLogSchema.index({ licenseId: 1, seq: 1 });

function createAppDataModels(connection = mongoose) {
    return {
        Contact: connection.models.Contact || connection.model('Contact', ContactSchema),
        Campaign: connection.models.Campaign || connection.model('Campaign', CampaignSchema),
        Category: connection.models.Category || connection.model('Category', CategorySchema),
        AppSetting: connection.models.AppSetting || connection.model('AppSetting', AppSettingSchema),
        DeliveryLog: connection.models.DeliveryLog || connection.model('DeliveryLog', DeliveryLogSchema)
    };
}

function stripInternalKeys(doc) {
    if (!doc || typeof doc !== 'object') return doc;
    const out = { ...doc };
    delete out._id;
    delete out.__v;
    delete out.licenseId;
    delete out.seq;
    return out;
}

function normalizeStringCategories(list = []) {
    const seen = new Set();
    const result = [];
    for (const raw of Array.isArray(list) ? list : []) {
        const clean = String(raw || '').trim();
        const key = clean.toLowerCase();
        if (!clean || key === 'all' || seen.has(key)) continue;
        seen.add(key);
        result.push(clean);
    }
    return result;
}

function cloneJson(value) {
    if (value === undefined) return undefined;
    return JSON.parse(JSON.stringify(value));
}

function createMongooseAppDataStore(connection = mongoose) {
    const models = createAppDataModels(connection);
    const { Contact, Campaign, Category, AppSetting, DeliveryLog } = models;

    async function replaceCollectionDocs(Model, licKey, items, { getId, buildDoc }) {
        const cleanItems = Array.isArray(items) ? items.filter((item) => item && typeof item === 'object') : [];
        const ids = [];
        const ops = cleanItems.map((item, idx) => {
            const id = getId(item);
            ids.push(id);
            const doc = buildDoc(item, id, idx);
            return {
                replaceOne: {
                    filter: { licenseId: licKey, id },
                    replacement: doc,
                    upsert: true
                }
            };
        });
        if (ops.length > 0) {
            await Model.bulkWrite(ops, { ordered: true });
        }
        await Model.deleteMany(
            ids.length > 0 ? { licenseId: licKey, id: { $nin: ids } } : { licenseId: licKey }
        );
    }

    return {
        models,
        async syncIndexes() {
            await Promise.all([
                Contact.syncIndexes(),
                Campaign.syncIndexes(),
                Category.syncIndexes(),
                AppSetting.syncIndexes(),
                DeliveryLog.syncIndexes()
            ]);
        },
        async getWorkspaceSummary(licenseId) {
            const licKey = String(licenseId || '');
            if (!licKey) return { contactsCount: 0, campaignsCount: 0, logsCount: 0 };
            const [contactsCount, campaignsCount, logsCount] = await Promise.all([
                Contact.countDocuments({ licenseId: licKey }),
                Campaign.countDocuments({ licenseId: licKey }),
                DeliveryLog.countDocuments({ licenseId: licKey })
            ]);
            return { contactsCount, campaignsCount, logsCount };
        },
        async getWorkspace(licenseId) {
            const licKey = String(licenseId || '');
            if (!licKey) throw new Error('License ID is required.');
            const [contactDocs, campaignDocs, categoryDocs, settingDoc, logDocs] = await Promise.all([
                Contact.find({ licenseId: licKey }).sort({ seq: 1 }).lean(),
                Campaign.find({ licenseId: licKey }).sort({ order: 1 }).lean(),
                Category.find({ licenseId: licKey }).sort({ seq: 1, name: 1 }).lean(),
                AppSetting.findOne({ licenseId: licKey }).lean(),
                DeliveryLog.find({ licenseId: licKey }).sort({ seq: 1, timestamp: 1 }).lean()
            ]);

            const contacts = contactDocs.map(stripInternalKeys);
            const campaigns = campaignDocs.map(stripInternalKeys);
            const categories = categoryDocs.map((c) => c.name);
            const deliveryLogs = logDocs.map(stripInternalKeys);
            const hasData = Boolean(
                contacts.length > 0
                || campaigns.length > 0
                || categories.length > 0
                || deliveryLogs.length > 0
                || (settingDoc && settingDoc.settings && Object.keys(settingDoc.settings).length > 0)
            );

            return {
                hasData,
                contacts,
                campaigns,
                categories,
                settings: settingDoc?.settings ? cloneJson(settingDoc.settings) : null,
                deliveryLogs
            };
        },
        async saveWorkspace(licenseId, payload = {}) {
            const licKey = String(licenseId || '');
            if (!licKey) throw new Error('License ID is required.');

            if (Array.isArray(payload.contacts)) {
                await replaceCollectionDocs(Contact, licKey, payload.contacts, {
                    getId: (item) => String(item.id || crypto.randomUUID()),
                    buildDoc: (item, id, idx) => ({
                        ...stripInternalKeys(item),
                        licenseId: licKey,
                        id,
                        email: String(item.email || '').trim().toLowerCase(),
                        seq: idx
                    })
                });
            }

            if (Array.isArray(payload.campaigns)) {
                await replaceCollectionDocs(Campaign, licKey, payload.campaigns, {
                    getId: (item) => String(item.id || crypto.randomUUID()),
                    buildDoc: (item, id, idx) => ({
                        ...stripInternalKeys(item),
                        licenseId: licKey,
                        id,
                        order: Number.isFinite(Number(item.order)) ? Number(item.order) : idx
                    })
                });
            } else if (Array.isArray(payload.upsertCampaigns) && payload.upsertCampaigns.length > 0) {
                const ops = payload.upsertCampaigns
                    .filter((item) => item && typeof item === 'object' && item.id)
                    .map((item) => {
                        const id = String(item.id);
                        return {
                            replaceOne: {
                                filter: { licenseId: licKey, id },
                                replacement: {
                                    ...stripInternalKeys(item),
                                    licenseId: licKey,
                                    id
                                },
                                upsert: true
                            }
                        };
                    });
                if (ops.length > 0) await Campaign.bulkWrite(ops, { ordered: true });
            }

            if (Array.isArray(payload.categories)) {
                const names = normalizeStringCategories(payload.categories);
                const ops = names.map((name, idx) => ({
                    replaceOne: {
                        filter: { licenseId: licKey, name },
                        replacement: { licenseId: licKey, name, seq: idx },
                        upsert: true
                    }
                }));
                if (ops.length > 0) await Category.bulkWrite(ops, { ordered: true });
                await Category.deleteMany(
                    names.length > 0 ? { licenseId: licKey, name: { $nin: names } } : { licenseId: licKey }
                );
            }

            if (payload.settings && typeof payload.settings === 'object') {
                await AppSetting.findOneAndUpdate(
                    { licenseId: licKey },
                    { $set: { licenseId: licKey, settings: cloneJson(payload.settings) } },
                    { upsert: true }
                );
            }

            if (payload.clearLogs === true) {
                await DeliveryLog.deleteMany({ licenseId: licKey });
            } else if (Array.isArray(payload.deliveryLogs)) {
                const capped = payload.deliveryLogs.slice(-MAX_DELIVERY_LOGS);
                await replaceCollectionDocs(DeliveryLog, licKey, capped, {
                    getId: (item) => String(item.id || item.trackingId || crypto.randomUUID()),
                    buildDoc: (item, id, idx) => ({
                        ...stripInternalKeys(item),
                        licenseId: licKey,
                        id,
                        trackingId: String(item.trackingId || ''),
                        timestamp: String(item.timestamp || ''),
                        seq: idx
                    })
                });
            } else {
                const appendLogs = Array.isArray(payload.appendLogs) ? payload.appendLogs.filter(Boolean) : [];
                const upsertLogs = Array.isArray(payload.upsertLogs) ? payload.upsertLogs.filter(Boolean) : [];
                if (appendLogs.length > 0 || upsertLogs.length > 0) {
                    const lastDoc = await DeliveryLog.findOne({ licenseId: licKey }).sort({ seq: -1 }).select('seq').lean();
                    let nextSeq = (Number(lastDoc?.seq) || 0) + 1;
                    const ops = [];
                    for (const item of appendLogs) {
                        const id = String(item.id || item.trackingId || crypto.randomUUID());
                        ops.push({
                            replaceOne: {
                                filter: { licenseId: licKey, id },
                                replacement: {
                                    ...stripInternalKeys(item),
                                    licenseId: licKey,
                                    id,
                                    trackingId: String(item.trackingId || ''),
                                    timestamp: String(item.timestamp || ''),
                                    seq: nextSeq++
                                },
                                upsert: true
                            }
                        });
                    }
                    for (const item of upsertLogs) {
                        const id = String(item.id || item.trackingId || crypto.randomUUID());
                        const clean = {
                            ...stripInternalKeys(item),
                            licenseId: licKey,
                            id,
                            trackingId: String(item.trackingId || ''),
                            timestamp: String(item.timestamp || '')
                        };
                        ops.push({
                            updateOne: {
                                filter: { licenseId: licKey, id },
                                update: {
                                    $set: clean,
                                    $setOnInsert: { seq: nextSeq++ }
                                },
                                upsert: true
                            }
                        });
                    }
                    if (ops.length > 0) await DeliveryLog.bulkWrite(ops, { ordered: true });
                    const totalCount = await DeliveryLog.countDocuments({ licenseId: licKey });
                    if (totalCount > MAX_DELIVERY_LOGS) {
                        const excess = totalCount - MAX_DELIVERY_LOGS;
                        const oldest = await DeliveryLog.find({ licenseId: licKey }).sort({ seq: 1 }).limit(excess).select('_id').lean();
                        if (oldest.length > 0) {
                            await DeliveryLog.deleteMany({ _id: { $in: oldest.map((d) => d._id) } });
                        }
                    }
                }
            }

            return { ok: true };
        }
    };
}

function createMemoryAppDataStore() {
    const workspaces = new Map();

    function ensureWorkspace(licenseId) {
        const key = String(licenseId || '');
        if (!workspaces.has(key)) {
            workspaces.set(key, {
                hasData: false,
                contacts: [],
                campaigns: [],
                categories: [],
                settings: null,
                deliveryLogs: []
            });
        }
        return workspaces.get(key);
    }

    return {
        async syncIndexes() {},
        async getWorkspaceSummary(licenseId) {
            const ws = ensureWorkspace(licenseId);
            return {
                contactsCount: ws.contacts.length,
                campaignsCount: ws.campaigns.length,
                logsCount: ws.deliveryLogs.length
            };
        },
        async getWorkspace(licenseId) {
            const ws = ensureWorkspace(licenseId);
            return cloneJson(ws);
        },
        async saveWorkspace(licenseId, payload = {}) {
            const ws = ensureWorkspace(licenseId);
            if (Array.isArray(payload.contacts)) {
                ws.contacts = cloneJson(payload.contacts);
                ws.hasData = true;
            }
            if (Array.isArray(payload.campaigns)) {
                ws.campaigns = cloneJson(payload.campaigns);
                ws.hasData = true;
            } else if (Array.isArray(payload.upsertCampaigns)) {
                for (const item of payload.upsertCampaigns) {
                    if (!item || !item.id) continue;
                    const idx = ws.campaigns.findIndex((c) => c.id === item.id);
                    if (idx >= 0) ws.campaigns[idx] = cloneJson(item);
                    else ws.campaigns.push(cloneJson(item));
                }
                ws.hasData = true;
            }
            if (Array.isArray(payload.categories)) {
                ws.categories = normalizeStringCategories(payload.categories);
                ws.hasData = true;
            }
            if (payload.settings && typeof payload.settings === 'object') {
                ws.settings = cloneJson(payload.settings);
                ws.hasData = true;
            }
            if (payload.clearLogs === true) {
                ws.deliveryLogs = [];
                ws.hasData = true;
            } else if (Array.isArray(payload.deliveryLogs)) {
                ws.deliveryLogs = cloneJson(payload.deliveryLogs).slice(-MAX_DELIVERY_LOGS);
                ws.hasData = true;
            } else {
                const updates = [
                    ...(Array.isArray(payload.appendLogs) ? payload.appendLogs : []),
                    ...(Array.isArray(payload.upsertLogs) ? payload.upsertLogs : [])
                ].filter(Boolean);
                for (const item of updates) {
                    const id = String(item.id || item.trackingId || crypto.randomUUID());
                    const copy = { ...cloneJson(item), id };
                    const idx = ws.deliveryLogs.findIndex((l) => l.id === id);
                    if (idx >= 0) ws.deliveryLogs[idx] = copy;
                    else ws.deliveryLogs.push(copy);
                }
                if (ws.deliveryLogs.length > MAX_DELIVERY_LOGS) {
                    ws.deliveryLogs = ws.deliveryLogs.slice(-MAX_DELIVERY_LOGS);
                }
                if (updates.length > 0) ws.hasData = true;
            }
            return { ok: true };
        }
    };
}

module.exports = {
    AppSettingSchema,
    CampaignSchema,
    CategorySchema,
    ContactSchema,
    DeliveryLogSchema,
    SHARED_WORKSPACE_KEY,
    createAppDataModels,
    createMemoryAppDataStore,
    createMongooseAppDataStore
};
