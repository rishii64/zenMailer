const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('zenMailer', {
    loadData: () => ipcRenderer.invoke('app:load-data'),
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
    pickAttachments: () => ipcRenderer.invoke('campaigns:pick-attachments'),
    pickTemplateFile: () => ipcRenderer.invoke('campaigns:pick-template-file'),
    pickImageFile: () => ipcRenderer.invoke('campaigns:pick-image'),
    exportCampaignFile: (payload) => ipcRenderer.invoke('campaigns:export-file', payload),
    startCampaign: (id) => ipcRenderer.invoke('campaigns:start', id),
    stopCampaign: () => ipcRenderer.invoke('campaigns:stop'),
    restartCampaign: (id) => ipcRenderer.invoke('campaigns:restart', id),
    updateCampaignSettings: (payload) => ipcRenderer.invoke('campaigns:update-settings', payload),
    deleteCampaign: (id) => ipcRenderer.invoke('campaigns:delete', id),
    saveSettings: (settings) => ipcRenderer.invoke('settings:save', settings),
    testSmtp: (settings) => ipcRenderer.invoke('settings:test-smtp', settings),
    onCampaignUpdate: (callback) => {
        const listener = (_event, data) => callback(data);
        ipcRenderer.on('campaign:update', listener);
        return () => ipcRenderer.removeListener('campaign:update', listener);
    }
});