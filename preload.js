const { contextBridge, ipcRenderer, webUtils } = require('electron');

contextBridge.exposeInMainWorld('zenMailer', {
    getLicenseStatus: () => ipcRenderer.invoke('license:get-status'),
    loginLicense: (payload) => ipcRenderer.invoke('license:login', payload),
    deactivateLicense: () => ipcRenderer.invoke('license:deactivate'),
    closeApp: () => ipcRenderer.invoke('license:close-app'),
    getLicenseAdminOverview: () => ipcRenderer.invoke('license:admin-overview'),
    generateLicenseKey: () => ipcRenderer.invoke('license:admin-generate-key'),
    createLicense: (payload) => ipcRenderer.invoke('license:admin-create-license', payload),
    updateLicense: (payload) => ipcRenderer.invoke('license:admin-update-license', payload),
    createLicenseUser: (payload) => ipcRenderer.invoke('license:admin-create-user', payload),
    updateLicenseUser: (payload) => ipcRenderer.invoke('license:admin-update-user', payload),
    releaseLicenseDevice: (bindingId) => ipcRenderer.invoke('license:admin-release-device', bindingId),
    clearLicenseAuditLogs: () => ipcRenderer.invoke('license:admin-clear-audit-logs'),
    switchAdminWorkspace: (licenseId) => ipcRenderer.invoke('license:admin-switch-workspace', licenseId),
    onLicenseStatusChanged: (callback) => {
        const listener = (_event, data) => callback(data);
        ipcRenderer.on('license:status-changed', listener);
        return () => ipcRenderer.removeListener('license:status-changed', listener);
    },
    loadData: () => ipcRenderer.invoke('app:load-data'),
    createCategory: (name) => ipcRenderer.invoke('categories:create', name),
    renameCategory: (payload) => ipcRenderer.invoke('categories:rename', payload),
    deleteCategory: (name) => ipcRenderer.invoke('categories:delete', name),
    saveContact: (contact) => ipcRenderer.invoke('contacts:save', contact),
    deleteContact: (id) => ipcRenderer.invoke('contacts:delete', id),
    setAllContactsConsent: (consent) => ipcRenderer.invoke('contacts:set-all-consent', consent),
    deleteAllContacts: () => ipcRenderer.invoke('contacts:delete-all'),
    importContacts: () => ipcRenderer.invoke('contacts:import'),
    pickExcelImport: () => ipcRenderer.invoke('contacts:pick-excel'),
    pickTextImport: () => ipcRenderer.invoke('contacts:pick-text'),
    readClipboardImport: () => ipcRenderer.invoke('contacts:read-clipboard'),
    reparseTextImport: (payload) => ipcRenderer.invoke('contacts:reparse-text', payload),
    commitImport: (payload) => ipcRenderer.invoke('contacts:commit-import', payload),
    saveCampaign: (campaign) => ipcRenderer.invoke('campaigns:save', campaign),
    reorderCampaigns: (orderedIds) => ipcRenderer.invoke('campaigns:reorder', orderedIds),
    pickAttachments: () => ipcRenderer.invoke('campaigns:pick-attachments'),
    inspectAttachments: (paths) => ipcRenderer.invoke('campaigns:inspect-attachments', paths),
    getDroppedFilePath: (file) => (webUtils && typeof webUtils.getPathForFile === 'function' ? webUtils.getPathForFile(file) : (file?.path || '')),
    readAttachmentPreview: (payload) => ipcRenderer.invoke('campaigns:read-attachment-preview', payload),
    pickTemplateFile: () => ipcRenderer.invoke('campaigns:pick-template-file'),
    pickDynamicSource: () => ipcRenderer.invoke('campaigns:pick-dynamic-source'),
    mapDynamicRows: (payload) => ipcRenderer.invoke('campaigns:map-dynamic-rows', payload),
    pickImageFile: () => ipcRenderer.invoke('campaigns:pick-image'),
    exportCampaignFile: (payload) => ipcRenderer.invoke('campaigns:export-file', payload),
    startCampaign: (id) => ipcRenderer.invoke('campaigns:start', id),
    startCampaigns: (ids) => ipcRenderer.invoke('campaigns:start-batch', ids),
    stopCampaign: () => ipcRenderer.invoke('campaigns:stop'),
    restartCampaign: (id) => ipcRenderer.invoke('campaigns:restart', id),
    updateCampaignSettings: (payload) => ipcRenderer.invoke('campaigns:update-settings', payload),
    applyBulkAttachments: (payload) => ipcRenderer.invoke('campaigns:bulk-attach', payload),
    deleteCampaign: (id) => ipcRenderer.invoke('campaigns:delete', id),
    getSettings: () => ipcRenderer.invoke('settings:get'),
    saveSettings: (settings) => ipcRenderer.invoke('settings:save', settings),
    pickSenderNames: () => ipcRenderer.invoke('settings:pick-sender-names'),
    pickGmailOAuthConfig: (payload) => ipcRenderer.invoke('settings:pick-gmail-oauth-config', payload),
    authorizeGmailOAuth: (payload) => ipcRenderer.invoke('settings:authorize-gmail-oauth', payload),
    testSmtp: (settings) => ipcRenderer.invoke('settings:test-smtp', settings),
    getAnalyticsSummary: (filters) => ipcRenderer.invoke('analytics:get-summary', filters),
    exportAnalyticsReport: (payload) => ipcRenderer.invoke('analytics:export-report', payload),
    onCampaignUpdate: (callback) => {
        const listener = (_event, data) => callback(data);
        ipcRenderer.on('campaign:update', listener);
        return () => ipcRenderer.removeListener('campaign:update', listener);
    },
    onAnalyticsUpdate: (callback) => {
        const listener = () => callback();
        ipcRenderer.on('analytics:update', listener);
        return () => ipcRenderer.removeListener('analytics:update', listener);
    },
    onSettingsUpdate: (callback) => {
        const listener = (_event, data) => callback(data);
        ipcRenderer.on('settings:update', listener);
        return () => ipcRenderer.removeListener('settings:update', listener);
    }
});