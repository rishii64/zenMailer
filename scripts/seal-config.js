const fs = require('node:fs');
const path = require('node:path');
const { getDefaultVaultPath, readRuntimeVault, writeRuntimeVault } = require('../runtime-vault');

function main() {
    const rootDir = path.resolve(__dirname, '..');
    const envPath = path.join(rootDir, '.env');

    if (fs.existsSync(envPath) && typeof process.loadEnvFile === 'function') {
        try {
            process.loadEnvFile(envPath);
        } catch (_err) {
            // Fall back to existing env vars
        }
    }

    const mongoUri = String(process.env.MONGODB_URI || process.env.MONGO_URL || '').trim();
    const port = String(process.env.PORT || process.env.LICENSE_SERVER_PORT || '4870').trim();
    const targetPath = getDefaultVaultPath();

    if (!mongoUri) {
        const existing = readRuntimeVault([targetPath]);
        if (existing && existing.mongoUri) {
            console.log(`[seal-config] Verified existing runtime vault at ${path.relative(rootDir, targetPath)} (port: ${existing.port}).`);
            return;
        }
        console.error('[seal-config] Missing MONGODB_URI in .env or environment variables.');
        process.exit(1);
    }

    writeRuntimeVault({ mongoUri, port, targetPath });
    console.log(`[seal-config] Sealed runtime config -> ${path.relative(rootDir, targetPath)} (port: ${port}).`);
}

main();
