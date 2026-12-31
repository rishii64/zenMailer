const crypto = require('node:crypto');
const os = require('node:os');
const { execFileSync } = require('node:child_process');

const DEFAULT_LICENSE_KEY = 'ZEN-ADMIN-2026';
const DEFAULT_ADMIN_USER_ID = 'admin@zenmailer.local';
const DEFAULT_ADMIN_PASSWORD = 'ChangeMe@2026';
const DEFAULT_LICENSE_SERVER_URL = 'http://127.0.0.1:4870';

const _FP_MASK = [0x7f, 0x12, 0xb9, 0x04, 0xd3, 0x8a, 0x6e, 0x51];

function redactSecrets(text) {
    return String(text || '').replace(/(mongodb(?:\+srv)?:\/\/)([^@\s/]+)@/gi, '$1***@');
}

function normalizeUserId(raw) {
    return String(raw || '').trim().toLowerCase();
}

function normalizeLicenseKey(raw) {
    return String(raw || '').trim().toUpperCase();
}

function normalizeServerUrl(rawUrl, fallback = DEFAULT_LICENSE_SERVER_URL) {
    const candidate = String(rawUrl || '').trim() || String(fallback || DEFAULT_LICENSE_SERVER_URL).trim();
    if (/mongodb(\+srv)?/i.test(candidate)) {
        throw new Error('Server URL must be the HTTP License Server URL (e.g. http://127.0.0.1:4870), not a MongoDB URI.');
    }
    let parsed;
    try {
        parsed = new URL(candidate);
    } catch (_err) {
        throw new Error('Enter a valid license server URL (e.g. http://127.0.0.1:4870 or https://license.example.com).');
    }
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
        throw new Error('License server URL must start with http:// or https://.');
    }
    return parsed.toString().replace(/\/+$/, '');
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

module.exports = {
    DEFAULT_ADMIN_PASSWORD,
    DEFAULT_ADMIN_USER_ID,
    DEFAULT_LICENSE_KEY,
    DEFAULT_LICENSE_SERVER_URL,
    _FP_MASK,
    computeMachineFingerprint,
    generateLicenseKey,
    generateSessionToken,
    getDeviceInfo,
    hashPassword,
    hashSessionToken,
    normalizeLicenseKey,
    normalizeServerUrl,
    normalizeUserId,
    redactSecrets,
    verifyPassword
};
