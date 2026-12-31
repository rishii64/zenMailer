const http = require('node:http');
const { generateLicenseKey } = require('./license-common');
const { connectMongooseLicenseStore } = require('./license-models');
const { createMemoryAppDataStore, createMongooseAppDataStore } = require('./app-data-models');
const { LicenseService } = require('./license-service');
const { hydrateRuntimeEnv } = require('./runtime-vault');

const MAX_BODY_BYTES = 32 * 1024 * 1024;

function readJsonBody(req) {
    return new Promise((resolve, reject) => {
        const chunks = [];
        let size = 0;
        req.on('data', (chunk) => {
            size += chunk.length;
            if (size > MAX_BODY_BYTES) {
                reject(Object.assign(new Error('Request body too large.'), { statusCode: 413 }));
                req.destroy();
                return;
            }
            chunks.push(chunk);
        });
        req.on('end', () => {
            const raw = Buffer.concat(chunks).toString('utf8').trim();
            if (!raw) {
                resolve({});
                return;
            }
            try {
                resolve(JSON.parse(raw));
            } catch (_err) {
                reject(Object.assign(new Error('Invalid JSON payload.'), { statusCode: 400 }));
            }
        });
        req.on('error', reject);
    });
}

function sendJson(res, statusCode, data) {
    const body = JSON.stringify(data);
    res.writeHead(statusCode, {
        'Content-Type': 'application/json; charset=utf-8',
        'Content-Length': Buffer.byteLength(body),
        'Cache-Control': 'no-store'
    });
    res.end(body);
}

function extractBearerToken(req, body = {}) {
    const authHeader = String(req.headers.authorization || '').trim();
    if (/^bearer\s+/i.test(authHeader)) {
        return authHeader.replace(/^bearer\s+/i, '').trim();
    }
    return String(body.sessionToken || '').trim();
}

function classifyErrorStatus(err) {
    if (err?.statusCode) return err.statusCode;
    const msg = String(err?.message || '').toLowerCase();
    if (msg.includes('invalid user id') || msg.includes('invalid or not assigned') || msg.includes('expired')) return 401;
    if (msg.includes('already active on another device') || msg.includes('concurrent')) return 409;
    if (msg.includes('administrator') || msg.includes('different device') || msg.includes('suspended') || msg.includes('revoked')) return 403;
    if (msg.includes('not found')) return 404;
    if (msg.includes('already exists') || msg.includes('max user limit')) return 409;
    return 400;
}

function createLicenseHttpServer(service, appDataStore = createMemoryAppDataStore()) {
    const requireAuth = async (req, body = {}, requireAdmin = false) => {
        const sessionToken = extractBearerToken(req, body);
        const machineId = String(req.headers['x-machine-id'] || body.machineId || '').trim();
        const check = await service.validateSession({ sessionToken, machineId });
        if (!check.valid) {
            const err = new Error(check.reason || 'Unauthorized session.');
            err.statusCode = 401;
            throw err;
        }
        if (requireAdmin && check.session.role !== 'admin') {
            const err = new Error('Administrator privileges are required.');
            err.statusCode = 403;
            throw err;
        }
        return check.session;
    };

    const server = http.createServer(async (req, res) => {
        const urlPath = (req.url || '/').split('?')[0];
        const method = String(req.method || 'GET').toUpperCase();

        try {
            if (method === 'GET' && urlPath === '/health') {
                const ready = typeof service.store?.isReady === 'function' ? service.store.isReady() : true;
                sendJson(res, ready ? 200 : 503, {
                    ok: ready,
                    service: 'zenmailer-license-server',
                    db: 'mongoose',
                    ready
                });
                return;
            }

            const body = ['POST', 'PUT', 'PATCH'].includes(method) ? await readJsonBody(req) : {};

            if (method === 'POST' && urlPath === '/api/license/activate') {
                const resData = await service.activateAndLogin(body);
                sendJson(res, 200, resData);
                return;
            }

            if (method === 'POST' && urlPath === '/api/license/validate') {
                const sessionToken = extractBearerToken(req, body);
                const machineId = String(req.headers['x-machine-id'] || body.machineId || '').trim();
                const check = await service.validateSession({ sessionToken, machineId });
                sendJson(res, check.valid ? 200 : 401, check);
                return;
            }

            if (method === 'POST' && urlPath === '/api/license/deactivate') {
                const sessionToken = extractBearerToken(req, body);
                const machineId = String(req.headers['x-machine-id'] || body.machineId || '').trim();
                const out = await service.deactivateSession({ sessionToken, machineId });
                sendJson(res, 200, out);
                return;
            }

            if (method === 'GET' && urlPath === '/api/app-data') {
                const session = await requireAuth(req, {}, false);
                const workspace = await appDataStore.getWorkspace(session.licenseId);
                sendJson(res, 200, workspace);
                return;
            }

            if (method === 'PUT' && urlPath === '/api/app-data') {
                const session = await requireAuth(req, body, false);
                const saved = await appDataStore.saveWorkspace(session.licenseId, body);
                sendJson(res, 200, saved);
                return;
            }

            if (method === 'GET' && urlPath === '/api/admin/overview') {
                await requireAuth(req, {}, true);
                const [licenses, users, bindings, auditLogs] = await Promise.all([
                    service.listLicenses(),
                    service.listUsers(),
                    service.listBindings(),
                    service.listAuditLogs(100)
                ]);
                sendJson(res, 200, { licenses, users, bindings, auditLogs });
                return;
            }

            if (method === 'POST' && urlPath === '/api/admin/licenses/generate-key') {
                await requireAuth(req, body, true);
                sendJson(res, 200, { licenseKey: generateLicenseKey() });
                return;
            }

            if (method === 'POST' && urlPath === '/api/admin/licenses') {
                await requireAuth(req, body, true);
                const created = await service.createLicense(body);
                sendJson(res, 201, created);
                return;
            }

            if (method === 'PATCH' && urlPath === '/api/admin/licenses') {
                await requireAuth(req, body, true);
                const updated = await service.updateLicense(body);
                sendJson(res, 200, updated);
                return;
            }

            if (method === 'POST' && urlPath === '/api/admin/users') {
                await requireAuth(req, body, true);
                const created = await service.createUser(body);
                sendJson(res, 201, created);
                return;
            }

            if (method === 'PATCH' && urlPath === '/api/admin/users') {
                await requireAuth(req, body, true);
                const updated = await service.updateUser(body);
                sendJson(res, 200, updated);
                return;
            }

            if (method === 'POST' && urlPath === '/api/admin/devices/release') {
                await requireAuth(req, body, true);
                const out = await service.forceDeactivateBinding(body.bindingId);
                sendJson(res, 200, out);
                return;
            }

            if (method === 'POST' && urlPath === '/api/admin/audit-logs/clear') {
                await requireAuth(req, body, true);
                const out = await service.clearAuditLogs();
                sendJson(res, 200, out);
                return;
            }

            sendJson(res, 404, { error: 'Not found.' });
        } catch (error) {
            sendJson(res, classifyErrorStatus(error), {
                error: error?.message || 'License server error.'
            });
        }
    });

    return server;
}

async function startCentralLicenseServer(config = {}) {
    try {
        if (typeof process.loadEnvFile === 'function') process.loadEnvFile();
    } catch (_err) {
        // Optional .env file
    }
    hydrateRuntimeEnv();
    const mongoUri = config.mongoUri || process.env.MONGODB_URI || process.env.MONGO_URL;
    if (!mongoUri) {
        throw new Error('MONGODB_URI is required (set it in .env or environment variables).');
    }
    const port = Number(config.port ?? process.env.PORT ?? process.env.LICENSE_SERVER_PORT ?? 4870);
    const host = config.host || process.env.HOST || '0.0.0.0';

    const db = await connectMongooseLicenseStore(mongoUri);
    const appDataStore = createMongooseAppDataStore(db.connection);
    await appDataStore.syncIndexes();
    const service = new LicenseService(db.store);
    if (process.env.SEED_DEFAULT_ADMIN !== 'false') {
        await service.seedDefaultsIfEmpty({
            licenseKey: process.env.DEFAULT_LICENSE_KEY,
            adminUserId: process.env.DEFAULT_ADMIN_USER_ID,
            adminPassword: process.env.DEFAULT_ADMIN_PASSWORD
        });
    }

    const server = createLicenseHttpServer(service, appDataStore);
    await new Promise((resolve, reject) => {
        server.once('error', reject);
        server.listen(port, host, resolve);
    });

    const addr = server.address();
    console.log(`[ZenMailer Server] Listening on http://${host}:${addr.port} (Mongoose connected, DB: ${db.connection.name})`);

    const shutdown = async () => {
        server.close();
        await db.close();
        process.exit(0);
    };
    process.on('SIGINT', shutdown);
    process.on('SIGTERM', shutdown);

    return { server, db, service, appDataStore };
}

if (require.main === module) {
    startCentralLicenseServer().catch((err) => {
        console.error('[ZenMailer License Server] Failed to start:', err.message);
        process.exit(1);
    });
}

module.exports = {
    createLicenseHttpServer,
    startCentralLicenseServer
};
