const { DEFAULT_LICENSE_SERVER_URL, getDeviceInfo, normalizeServerUrl } = require('./license-common');

class LicenseHttpClient {
    constructor(options = {}) {
        this.serverUrl = normalizeServerUrl(options.serverUrl, DEFAULT_LICENSE_SERVER_URL);
        this.timeoutMs = Math.max(1500, Number(options.timeoutMs) || 8000);
        this.getDeviceFn = typeof options.getDeviceInfo === 'function' ? options.getDeviceInfo : getDeviceInfo;
    }

    getServerUrl() {
        return this.serverUrl;
    }

    setServerUrl(nextUrl) {
        this.serverUrl = normalizeServerUrl(nextUrl, DEFAULT_LICENSE_SERVER_URL);
        return this.serverUrl;
    }

    async request(method, pathname, { body = null, sessionToken = '', customUrl = '', timeoutMs = 0 } = {}) {
        const base = customUrl ? normalizeServerUrl(customUrl, this.serverUrl) : this.serverUrl;
        const target = `${base}${pathname}`;
        const device = this.getDeviceFn();
        const headers = {
            'Accept': 'application/json',
            'x-machine-id': device.machineId
        };
        if (sessionToken) headers.Authorization = `Bearer ${sessionToken}`;
        if (body !== null) headers['Content-Type'] = 'application/json';

        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), timeoutMs > 0 ? timeoutMs : this.timeoutMs);
        let response;
        try {
            response = await fetch(target, {
                method,
                headers,
                body: body !== null ? JSON.stringify(body) : undefined,
                signal: controller.signal
            });
        } catch (err) {
            const detail = err?.name === 'AbortError'
                ? 'connection timed out'
                : (err?.cause?.code || err?.message || 'connection failed');
            const netErr = new Error(`Cannot reach license server at ${base} (${detail}). Start the server or update the Server URL.`);
            netErr.isNetworkError = true;
            throw netErr;
        } finally {
            clearTimeout(timer);
        }

        const data = await response.json().catch(() => ({}));
        if (!response.ok) {
            const apiErr = new Error(data.error || data.reason || `License server returned HTTP ${response.status}.`);
            apiErr.statusCode = response.status;
            apiErr.data = data;
            throw apiErr;
        }
        return data;
    }

    async checkHealth(customUrl = '') {
        return this.request('GET', '/health', { customUrl });
    }

    async activateAndLogin({ userId, password, licenseKey = '', serverUrl = '' } = {}) {
        if (serverUrl) this.setServerUrl(serverUrl);
        const device = this.getDeviceFn();
        return this.request('POST', '/api/license/activate', {
            body: {
                userId,
                password,
                licenseKey,
                machineId: device.machineId,
                machineName: device.machineName,
                platform: device.platform
            }
        });
    }

    async validateSession({ sessionToken } = {}) {
        if (!sessionToken) return { valid: false, reason: 'No active session.' };
        const device = this.getDeviceFn();
        try {
            return await this.request('POST', '/api/license/validate', {
                sessionToken,
                body: { machineId: device.machineId }
            });
        } catch (err) {
            if (err.isNetworkError) throw err;
            return {
                valid: false,
                reason: err.data?.reason || err.message || 'Invalid license session.'
            };
        }
    }

    async deactivateSession({ sessionToken } = {}) {
        if (!sessionToken) return { deactivated: false };
        const device = this.getDeviceFn();
        return this.request('POST', '/api/license/deactivate', {
            sessionToken,
            body: { machineId: device.machineId }
        });
    }

    async getAdminOverview(sessionToken) {
        return this.request('GET', '/api/admin/overview', { sessionToken });
    }

    async generateLicenseKey(sessionToken) {
        return this.request('POST', '/api/admin/licenses/generate-key', { sessionToken, body: {} });
    }

    async createLicense(sessionToken, payload) {
        return this.request('POST', '/api/admin/licenses', { sessionToken, body: payload });
    }

    async updateLicense(sessionToken, payload) {
        return this.request('PATCH', '/api/admin/licenses', { sessionToken, body: payload });
    }

    async createUser(sessionToken, payload) {
        return this.request('POST', '/api/admin/users', { sessionToken, body: payload });
    }

    async updateUser(sessionToken, payload) {
        return this.request('PATCH', '/api/admin/users', { sessionToken, body: payload });
    }

    async forceDeactivateBinding(sessionToken, bindingId) {
        return this.request('POST', '/api/admin/devices/release', { sessionToken, body: { bindingId } });
    }

    async getAppData(sessionToken) {
        return this.request('GET', '/api/app-data', { sessionToken, timeoutMs: 30000 });
    }

    async saveAppData(sessionToken, payload) {
        return this.request('PUT', '/api/app-data', { sessionToken, body: payload, timeoutMs: 30000 });
    }
}

module.exports = {
    LicenseHttpClient
};
