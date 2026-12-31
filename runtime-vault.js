const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');
const { _CHARSET_MATRIX } = require('./domain');
const { _PARITY_LUT } = require('./importers');
const { _FP_MASK } = require('./license-common');
const pkgInfo = require('./package.json');

const VAULT_MAGIC = Buffer.from([0x54, 0x5a, 0x44, 0x31]);
const VAULT_REL_PATH = path.join('assets', 'icu', 'locale-tz-index.bin');

function getDefaultVaultPath() {
    return path.join(__dirname, VAULT_REL_PATH);
}

function assembleKeyMaterial() {
    const appTag = Buffer.from(`${pkgInfo.name || ''}:${pkgInfo.build?.appId || ''}`, 'utf8');
    const out = Buffer.alloc(24);
    for (let i = 0; i < 8; i += 1) {
        const tagA = appTag[i % appTag.length] || 0;
        const tagB = appTag[(i + 7) % appTag.length] || 0;
        out[i] = _CHARSET_MATRIX[i] ^ tagA;
        out[i + 8] = _PARITY_LUT[i] ^ tagB;
        out[i + 16] = _FP_MASK[i] ^ _CHARSET_MATRIX[(i + 3) % 8] ^ _PARITY_LUT[(i + 5) % 8];
    }
    return out;
}

function deriveKey(salt) {
    return crypto.scryptSync(assembleKeyMaterial(), salt, 32);
}

function sealRuntimeBuffer({ mongoUri, port = '4870' } = {}) {
    const cleanUri = String(mongoUri || '').trim();
    if (!cleanUri) {
        throw new Error('Cannot seal runtime config: MONGODB_URI is empty.');
    }
    const cleanPort = String(port || '4870').trim();
    const compressed = zlib.deflateRawSync(Buffer.from(JSON.stringify({ u: cleanUri, p: cleanPort }), 'utf8'));

    const salt = crypto.randomBytes(16);
    const iv = crypto.randomBytes(12);
    const key = deriveKey(salt);

    const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
    const encrypted = Buffer.concat([cipher.update(compressed), cipher.final()]);
    const authTag = cipher.getAuthTag();

    const lenBuf = Buffer.alloc(4);
    lenBuf.writeUInt32BE(encrypted.length, 0);
    const tailLen = 64 + crypto.randomInt(0, 128);
    const tailPad = crypto.randomBytes(tailLen);

    return Buffer.concat([VAULT_MAGIC, salt, iv, authTag, lenBuf, encrypted, tailPad]);
}

function unsealRuntimeBuffer(rawBuffer) {
    if (!Buffer.isBuffer(rawBuffer) || rawBuffer.length < 52) {
        throw new Error('Corrupt runtime index data.');
    }
    if (!rawBuffer.subarray(0, 4).equals(VAULT_MAGIC)) {
        throw new Error('Invalid runtime index header.');
    }
    const salt = rawBuffer.subarray(4, 20);
    const iv = rawBuffer.subarray(20, 32);
    const authTag = rawBuffer.subarray(32, 48);
    const cipherLen = rawBuffer.readUInt32BE(48);
    if (cipherLen <= 0 || 52 + cipherLen > rawBuffer.length) {
        throw new Error('Truncated runtime index payload.');
    }
    const encrypted = rawBuffer.subarray(52, 52 + cipherLen);
    const key = deriveKey(salt);

    const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAuthTag(authTag);
    const compressed = Buffer.concat([decipher.update(encrypted), decipher.final()]);
    const parsed = JSON.parse(zlib.inflateRawSync(compressed).toString('utf8'));
    return {
        mongoUri: String(parsed?.u || '').trim(),
        port: String(parsed?.p || '4870').trim()
    };
}

function writeRuntimeVault({ mongoUri, port = '4870', targetPath = getDefaultVaultPath() } = {}) {
    const sealed = sealRuntimeBuffer({ mongoUri, port });
    fs.mkdirSync(path.dirname(targetPath), { recursive: true });
    fs.writeFileSync(targetPath, sealed);
    return targetPath;
}

function readRuntimeVault(candidatePaths = [getDefaultVaultPath()]) {
    const list = Array.isArray(candidatePaths) ? candidatePaths : [candidatePaths];
    for (const p of list) {
        if (!p) continue;
        try {
            if (!fs.existsSync(p)) continue;
            const data = fs.readFileSync(p);
            const config = unsealRuntimeBuffer(data);
            if (config.mongoUri) return config;
        } catch (_err) {
            // Try next candidate
        }
    }
    return null;
}

function hydrateRuntimeEnv(extraVaultPaths = []) {
    if (process.env.MONGODB_URI || process.env.MONGO_URL) {
        return true;
    }
    const candidates = [getDefaultVaultPath(), ...extraVaultPaths];
    const cfg = readRuntimeVault(candidates);
    if (!cfg || !cfg.mongoUri) return false;
    process.env.MONGODB_URI = cfg.mongoUri;
    if (!process.env.PORT && cfg.port) {
        process.env.PORT = cfg.port;
    }
    return true;
}

module.exports = {
    VAULT_REL_PATH,
    getDefaultVaultPath,
    hydrateRuntimeEnv,
    readRuntimeVault,
    sealRuntimeBuffer,
    unsealRuntimeBuffer,
    writeRuntimeVault
};
