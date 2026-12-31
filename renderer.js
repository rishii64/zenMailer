const api = window.zenMailer;
const state = {
    contacts: [],
    campaigns: [],
    categories: [],
    settings: {},
    activeCategory: 'All',
    selectedCampaignId: null,
    checkedCampaignIds: new Set(),
    campaignSortMode: 'custom',
    draggingCampaignId: null,
    contextCampaignId: null,
    reportCampaignId: null,
    reportFilter: 'all',
    settingsDraft: null,
    toastTimer: null,
    contactDraft: {
        customFields: {},
        conversations: []
    },
    importDraft: {
        source: 'excel',
        fileName: '',
        sheets: [],
        activeSheetIndex: 0,
        rawText: '',
        delimiter: 'auto',
        rows: [],
        hasHeader: false,
        mapping: []
    },
    composeDraft: {
        id: null,
        mode: 'design',
        attachments: [],
        savedRange: null,
        spellcheck: true,
        designDirty: false,
        designBaselineHtml: '',
        senderConfig: { profileId: 'auto', fromName: '', fromEmail: '', replyTo: '' },
        dynamicConfig: { subjectMode: 'static', bodyMode: 'static', sourceFileName: '', hasHeader: true, headers: [], mapping: [], splitCommaNames: true, useImportedRecipients: true, rows: [] }
    },
    dynamicDraft: {
        sourceFileName: '',
        sheets: [],
        activeSheetIndex: 0,
        rows: [],
        headers: [],
        mapping: [],
        hasHeader: true
    },
    previewState: {
        items: [],
        index: 0
    },
    dashboardTab: 'overview',
    license: {
        authenticated: false,
        version: '1.0.0',
        serverUrl: 'http://127.0.0.1:4870',
        device: null,
        session: null,
        adminOverview: null
    }
};

const elements = {
    contactsBody: document.querySelector('#contacts-body'),
    campaignsBody: document.querySelector('#campaigns-body'),
    contactSearch: document.querySelector('#contact-search'),
    categoryList: document.querySelector('#category-list'),
    senderPanel: document.querySelector('#sender-panel'),
    contactsEmpty: document.querySelector('#contacts-empty'),
    campaignsEmpty: document.querySelector('#campaigns-empty'),
    toast: document.querySelector('#toast'),
    footerMessage: document.querySelector('#footer-message'),
    stopButton: document.querySelector('[data-action="stop"]')
};

function escapeHtml(value) {
    return String(value ?? '').replace(/[&<>"']/g, (character) => ({
        '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    })[character]);
}

function getPreferredTheme() {
    try {
        const stored = localStorage.getItem('zenmailer-theme');
        if (stored === 'dark' || stored === 'light') return stored;
    } catch (_err) {
        // Ignore storage errors and fall back to system preference.
    }
    return window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

const desktopPopupWindows = new Map();

function applyTheme(theme) {
    const resolved = theme === 'dark' ? 'dark' : 'light';
    document.documentElement.dataset.theme = resolved;
    for (const { win } of desktopPopupWindows.values()) {
        if (win && !win.closed && win.document?.documentElement) {
            win.document.documentElement.dataset.theme = resolved;
        }
    }
    const toggleBtn = document.querySelector('#theme-toggle-btn');
    const toggleLabel = document.querySelector('#theme-toggle-label');
    if (toggleBtn) {
        const isDark = resolved === 'dark';
        toggleBtn.setAttribute('aria-pressed', String(isDark));
        toggleBtn.title = isDark ? 'Switch to light theme' : 'Switch to dark theme';
        toggleBtn.setAttribute('aria-label', isDark ? 'Switch to light theme' : 'Switch to dark theme');
    }
    if (toggleLabel) {
        toggleLabel.textContent = resolved === 'dark' ? 'Light' : 'Dark';
    }
    try {
        localStorage.setItem('zenmailer-theme', resolved);
    } catch (_err) {
        // Ignore storage errors.
    }
}

applyTheme(getPreferredTheme());

document.querySelector('#theme-toggle-btn')?.addEventListener('click', () => {
    const next = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
    applyTheme(next);
});

function showMessage(message, isError = false) {
    elements.footerMessage.textContent = message;
    elements.toast.textContent = message;
    elements.toast.classList.add('visible');
    elements.toast.classList.toggle('is-error', isError);
    clearTimeout(state.toastTimer);
    state.toastTimer = setTimeout(() => elements.toast.classList.remove('visible'), 3200);
}

const _origGetById = document.getElementById.bind(document);
const _origQuerySelector = document.querySelector.bind(document);
const _origQuerySelectorAll = document.querySelectorAll.bind(document);

document.getElementById = (id) => {
    const local = _origGetById(id);
    if (local) return local;
    for (const { win } of desktopPopupWindows.values()) {
        if (win && !win.closed) {
            const found = win.document?.getElementById(id);
            if (found) return found;
        }
    }
    return null;
};

document.querySelector = (sel) => {
    const local = _origQuerySelector(sel);
    if (local) return local;
    for (const { win } of desktopPopupWindows.values()) {
        if (win && !win.closed) {
            const found = win.document?.querySelector(sel);
            if (found) return found;
        }
    }
    return null;
};

document.querySelectorAll = (sel) => {
    const results = [..._origQuerySelectorAll(sel)];
    for (const { win } of desktopPopupWindows.values()) {
        if (win && !win.closed) {
            results.push(...(win.document?.querySelectorAll(sel) || []));
        }
    }
    return results;
};

function restorePopupDialogToMain(id) {
    const entry = desktopPopupWindows.get(id);
    if (!entry) return;
    desktopPopupWindows.delete(id);
    const { dlg, win } = entry;
    if (dlg) {
        dlg.classList.remove('desktop-popup-dialog');
        dlg.removeAttribute('open');
        if (dlg.ownerDocument !== document) {
            document.body.appendChild(dlg);
        }
    }
    if (win && !win.closed) {
        try {
            win.close();
        } catch (_err) {}
    }
}

function showDialog(id) {
    const dlg = document.getElementById(id);
    if (!dlg) return;

    const existing = desktopPopupWindows.get(id);
    if (existing && existing.win && !existing.win.closed) {
        existing.win.focus();
        return;
    }

    let popupWin = null;
    try {
        popupWin = window.open('', id, 'width=860,height=640');
    } catch (_err) {
        popupWin = null;
    }

    if (!popupWin || !popupWin.document) {
        dlg.showModal();
        return;
    }

    const pDoc = popupWin.document;
    pDoc.documentElement.dataset.theme = document.documentElement.dataset.theme || 'light';
    const titleText = dlg.querySelector('.dialog-header h2, .settings-header h2, .compose-header h2, .um-titlebar-left span, h2')?.textContent?.trim() || 'ZenMailer';
    const cssHref = new URL('styles.css', window.location.href).href;
    pDoc.head.innerHTML = `<meta charset="UTF-8"><meta name="color-scheme" content="light dark"><title>${escapeHtml(titleText)}</title><link rel="stylesheet" href="${cssHref}">`;
    pDoc.body.className = 'desktop-popup-body';

    dlg.classList.add('desktop-popup-dialog');
    dlg.setAttribute('open', '');
    pDoc.body.appendChild(dlg);

    desktopPopupWindows.set(id, { win: popupWin, dlg });

    pDoc.addEventListener('click', handleGlobalClick);
    pDoc.addEventListener('keydown', handleGlobalPasteKeydown);
    popupWin.addEventListener('keydown', (event) => {
        if (event.key === 'Escape') {
            event.preventDefault();
            hideDialog(id);
        }
    });
    popupWin.addEventListener('beforeunload', () => {
        const current = desktopPopupWindows.get(id);
        if (!current) return;
        desktopPopupWindows.delete(id);
        if (current.dlg) {
            current.dlg.classList.remove('desktop-popup-dialog');
            current.dlg.removeAttribute('open');
            document.body.appendChild(current.dlg);
        }
    });
}

function hideDialog(id) {
    if (desktopPopupWindows.has(id)) {
        restorePopupDialogToMain(id);
        return;
    }
    const dlg = document.getElementById(id);
    if (dlg && typeof dlg.close === 'function') {
        dlg.close();
    }
}

window.addEventListener('beforeunload', () => {
    for (const id of [...desktopPopupWindows.keys()]) {
        restorePopupDialogToMain(id);
    }
});

function displayError(error) {
    showMessage(error.message || 'Something went wrong.', true);
}

function categories() {
    const seen = new Set();
    const out = [];
    const add = (raw) => {
        const clean = String(raw || '').trim();
        if (!clean) return;
        const lower = clean.toLowerCase();
        if (lower === 'all' || seen.has(lower)) return;
        seen.add(lower);
        out.push(clean);
    };
    add('General');
    for (const name of Array.isArray(state.categories) ? state.categories : []) add(name);
    for (const contact of state.contacts) add(contact?.category);
    for (const campaign of state.campaigns) {
        add(campaign?.category);
        add(campaign?.filterSettings?.category);
    }
    return out.sort((a, b) => a.localeCompare(b));
}

function pad2(num) {
    return String(num).padStart(2, '0');
}

function nowLocalDateTimeInput() {
    const now = new Date();
    return `${now.getFullYear()}-${pad2(now.getMonth() + 1)}-${pad2(now.getDate())}T${pad2(now.getHours())}:${pad2(now.getMinutes())}`;
}

function todayLocalDateInput() {
    const now = new Date();
    return `${now.getFullYear()}-${pad2(now.getMonth() + 1)}-${pad2(now.getDate())}`;
}

function toDateTimeLocalValue(raw) {
    if (!raw) return nowLocalDateTimeInput();
    if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(raw)) return raw.slice(0, 16);
    const parsed = new Date(raw);
    if (Number.isNaN(parsed.getTime())) return nowLocalDateTimeInput();
    return `${parsed.getFullYear()}-${pad2(parsed.getMonth() + 1)}-${pad2(parsed.getDate())}T${pad2(parsed.getHours())}:${pad2(parsed.getMinutes())}`;
}

function toDateValue(raw) {
    if (!raw) return todayLocalDateInput();
    if (/^\d{4}-\d{2}-\d{2}/.test(raw)) return raw.slice(0, 10);
    const parsed = new Date(raw);
    if (Number.isNaN(parsed.getTime())) return todayLocalDateInput();
    return `${parsed.getFullYear()}-${pad2(parsed.getMonth() + 1)}-${pad2(parsed.getDate())}`;
}

function formatDateTimeCell(raw) {
    if (!raw) return '—';
    const parsed = new Date(raw);
    if (Number.isNaN(parsed.getTime())) return raw;
    return `${pad2(parsed.getDate())}/${pad2(parsed.getMonth() + 1)}/${parsed.getFullYear()} ${pad2(parsed.getHours())}:${pad2(parsed.getMinutes())}`;
}

function formatDateCell(raw) {
    if (!raw) return '—';
    const match = String(raw).match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (match) return `${match[3]}/${match[2]}/${match[1]}`;
    const parsed = new Date(raw);
    if (Number.isNaN(parsed.getTime())) return raw;
    return `${pad2(parsed.getDate())}/${pad2(parsed.getMonth() + 1)}/${parsed.getFullYear()}`;
}

function visibleContacts() {
    const query = elements.contactSearch.value.trim().toLowerCase();
    return state.contacts.filter((contact) => {
        const categoryMatches = state.activeCategory === 'All' || contact.category === state.activeCategory;
        const text = [
            contact.email,
            contact.firstName,
            contact.lastName,
            contact.phone,
            contact.company,
            contact.city,
            contact.address,
            contact.website,
            contact.fax,
            contact.facebook,
            contact.yahoo,
            contact.skype,
            contact.msn,
            contact.note,
            contact.category
        ].filter(Boolean).join(' ').toLowerCase();
        return categoryMatches && (!query || text.includes(query));
    });
}

function renderCategories() {
    const values = ['All', ...categories()];
    if (!values.includes(state.activeCategory)) state.activeCategory = 'All';
    document.querySelector('#category-count').textContent = String(categories().length);
    elements.categoryList.innerHTML = values.map((category) => {
        const count = category === 'All'
            ? state.contacts.length
            : state.contacts.filter((contact) => contact.category === category).length;
        return `<button type="button" class="category-item ${state.activeCategory === category ? 'active' : ''}" data-category="${escapeHtml(category)}"><span class="category-name">${escapeHtml(category)}</span><span class="category-count">${count}</span></button>`;
    }).join('');
    const categorySelect = document.querySelector('#campaign-category');
    const currentValue = categorySelect.value;
    categorySelect.innerHTML = ['All', ...categories()].map((category) => `<option value="${escapeHtml(category)}">${category === 'All' ? 'All categories' : escapeHtml(category)}</option>`).join('');
    if ([...categorySelect.options].some((option) => option.value === currentValue)) categorySelect.value = currentValue;
    const contactCatList = document.querySelector('#contact-category-options');
    if (contactCatList) {
        contactCatList.innerHTML = categories().map((category) => `<option value="${escapeHtml(category)}"></option>`).join('');
    }
    updateEligibleCount();
}

function updateEligibleCount() {
    const eligible = state.contacts.filter((contact) => contact.consent === true && contact.status === 'active');
    document.querySelector('#eligibility-summary').textContent = `${eligible.length} opted-in`;
    const category = document.querySelector('#campaign-category').value || 'All';
    const count = eligible.filter((contact) => category === 'All' || contact.category === category).length;
    document.querySelector('#campaign-eligible-count').textContent = `${count} active opted-in contact${count === 1 ? '' : 's'} will be eligible. Unsubscribed and non-consenting contacts are always excluded.`;
}

function renderContacts() {
    const contacts = visibleContacts();
    document.querySelector('#contact-count').textContent = String(state.contacts.length);
    document.querySelector('#visible-contact-count').textContent = `${contacts.length} contact${contacts.length === 1 ? '' : 's'}`;
    const allOptedIn = state.contacts.length > 0 && state.contacts.every((c) => c.consent === true);
    const toggleConsentBtn = document.querySelector('#toggle-consent-all-btn');
    if (toggleConsentBtn) {
        toggleConsentBtn.disabled = state.contacts.length === 0;
        toggleConsentBtn.textContent = allOptedIn ? 'Opt-Out All' : 'Opt-In All';
        toggleConsentBtn.classList.toggle('compact-action-emerald', !allOptedIn);
        toggleConsentBtn.classList.toggle('compact-action-amber', allOptedIn);
    }
    const removeAllContactsBtn = document.querySelector('#remove-all-contacts-btn');
    if (removeAllContactsBtn) removeAllContactsBtn.disabled = state.contacts.length === 0;
    elements.contactsEmpty.classList.toggle('visible', contacts.length === 0);
    elements.contactsEmpty.querySelector('strong').textContent = state.contacts.length ? 'No matching contacts' : 'Your address book is ready';
    elements.contactsEmpty.querySelector('span:last-child').textContent = state.contacts.length ? 'Try another search or category.' : 'Add a contact or import a CSV to get started.';
    elements.contactsBody.innerHTML = contacts.map((contact, index) => {
        const subscribedText = contact.subscribedEnabled && contact.subscribedOn ? formatDateTimeCell(contact.subscribedOn) : '—';
        const birthdayText = contact.birthdayEnabled && contact.birthday ? formatDateCell(contact.birthday) : '—';
        return `<tr data-contact-id="${escapeHtml(contact.id)}">
        <td>${String(index + 1).padStart(2, '0')}</td>
        <td class="email-cell" title="${escapeHtml(contact.email)}">${escapeHtml(contact.email)}</td>
        <td>${escapeHtml(contact.firstName || '—')}</td>
        <td>${escapeHtml(contact.lastName || '—')}</td>
        <td>${escapeHtml(contact.phone || '—')}</td>
        <td>${escapeHtml(contact.company || '—')}</td>
        <td>${escapeHtml(contact.city || '—')}</td>
        <td title="${escapeHtml(contact.address || '')}">${escapeHtml(contact.address || '—')}</td>
        <td title="${escapeHtml(contact.website || '')}">${escapeHtml(contact.website || '—')}</td>
        <td>${escapeHtml(contact.fax || '—')}</td>
        <td>${escapeHtml(subscribedText)}</td>
        <td>${escapeHtml(birthdayText)}</td>
        <td>${escapeHtml(contact.facebook || '—')}</td>
        <td>${escapeHtml(contact.yahoo || '—')}</td>
        <td>${escapeHtml(contact.skype || '—')}</td>
        <td>${escapeHtml(contact.msn || '—')}</td>
        <td title="${escapeHtml(contact.note || '')}">${escapeHtml(contact.note || '—')}</td>
        <td>${escapeHtml(contact.category)}</td>
        <td class="${contact.consent ? 'consent-yes' : 'consent-no'}">${contact.consent ? 'Opted in' : 'No consent'}</td>
        <td class="${contact.status === 'active' ? 'status-active' : 'status-unsubscribed'}">${contact.status === 'active' ? 'Active' : 'Unsubscribed'}</td>
        <td><button class="row-delete" type="button" data-delete-contact="${escapeHtml(contact.id)}" aria-label="Delete ${escapeHtml(contact.email)}" title="Delete contact">×</button></td>
    </tr>`;
    }).join('');
    renderCategories();
}

function statusClass(status) {
    return `status-${String(status || 'draft').toLowerCase().replace(/[^a-z]+/g, '-')}`;
}

function syncCampaignBatchUi() {
    const validIds = new Set(state.campaigns.map((c) => c.id));
    for (const id of Array.from(state.checkedCampaignIds)) {
        if (!validIds.has(id)) state.checkedCampaignIds.delete(id);
    }
    const checkedCount = state.checkedCampaignIds.size;
    const totalCount = state.campaigns.length;
    const selectAll = document.querySelector('#campaign-select-all');
    if (selectAll) {
        selectAll.disabled = totalCount === 0;
        selectAll.checked = totalCount > 0 && checkedCount === totalCount;
        selectAll.indeterminate = checkedCount > 0 && checkedCount < totalCount;
    }
    const batchSummary = document.querySelector('#campaign-batch-summary');
    if (batchSummary) {
        batchSummary.hidden = checkedCount === 0;
        batchSummary.textContent = `${checkedCount} selected`;
    }
    const startLabel = document.querySelector('[data-action="start"] span:last-child');
    if (startLabel) {
        startLabel.textContent = checkedCount > 1 ? `Start ${checkedCount} campaigns` : 'Start now';
    }
    const bulkBtn = document.querySelector('#campaign-bulk-attach-btn');
    if (bulkBtn) {
        bulkBtn.disabled = totalCount === 0;
    }
}

function campaignAttachmentPillInfo(campaign) {
    const attachments = Array.isArray(campaign?.attachments) ? campaign.attachments : [];
    const status = campaign?.attachmentStatus;
    const invalidItem = attachments.find((a) => a && a.valid === false);
    if (status?.state === 'rejected' || invalidItem) {
        return {
            pillClass: 'is-rejected',
            label: 'Rejected',
            title: status?.reason || invalidItem?.error || 'Attachment upload rejected'
        };
    }
    if (attachments.length > 0) {
        return {
            pillClass: 'is-uploaded',
            label: attachments.length === 1 ? 'Uploaded' : `Uploaded (${attachments.length})`,
            title: attachments.map((a) => a.filename).filter(Boolean).join(', ') || 'File uploaded'
        };
    }
    return {
        pillClass: 'is-not-uploaded',
        label: 'No upload',
        title: status?.reason || 'No file uploaded — click to attach'
    };
}

function renderCampaigns() {
    document.querySelector('#campaign-count').textContent = String(state.campaigns.length);
    elements.campaignsEmpty.classList.toggle('visible', state.campaigns.length === 0);
    syncCampaignBatchUi();
    const anySending = state.campaigns.some((c) => c.status === 'sending');
    const sortSelect = document.querySelector('#campaign-sort-select');
    if (sortSelect) {
        sortSelect.value = state.campaignSortMode || 'custom';
        sortSelect.disabled = anySending || state.campaigns.length < 2;
    }
    const totalCampaigns = state.campaigns.length;
    elements.campaignsBody.innerHTML = state.campaigns.map((campaign, idx) => {
        const selected = campaign.id === state.selectedCampaignId;
        const checked = state.checkedCampaignIds.has(campaign.id);
        const progress = Math.max(0, Math.min(100, Number(campaign.progress) || 0));
        const recipients = campaign.total || 0;
        const opened = campaign.opened === null || campaign.opened === undefined ? '—' : campaign.opened;
        const pill = campaignAttachmentPillInfo(campaign);
        return `<tr data-campaign-id="${escapeHtml(campaign.id)}" draggable="${anySending ? 'false' : 'true'}" class="${selected ? 'selected' : ''}">
            <td><input class="campaign-select-check campaign-row-check" type="checkbox" data-check-campaign="${escapeHtml(campaign.id)}" ${checked ? 'checked' : ''} aria-label="Select ${escapeHtml(campaign.subject)}"></td>
            <td class="campaign-order-cell">
                <span class="drag-handle${anySending ? ' is-disabled' : ''}" title="${anySending ? 'Stop sending to reorder' : 'Drag to reorder'}" aria-hidden="true">⋮⋮</span>
                <span class="order-num">${idx + 1}</span>
                <span class="order-arrows">
                    <button class="order-move-btn" type="button" data-move-campaign="${escapeHtml(campaign.id)}" data-move-dir="up" ${idx === 0 || anySending ? 'disabled' : ''} title="Move up" aria-label="Move ${escapeHtml(campaign.subject)} up">▲</button>
                    <button class="order-move-btn" type="button" data-move-campaign="${escapeHtml(campaign.id)}" data-move-dir="down" ${idx === totalCampaigns - 1 || anySending ? 'disabled' : ''} title="Move down" aria-label="Move ${escapeHtml(campaign.subject)} down">▼</button>
                </span>
            </td>
            <td title="${escapeHtml(campaign.subject)}">${escapeHtml(campaign.subject)}</td>
            <td>${escapeHtml(campaign.category === 'All' ? 'All categories' : campaign.category)}</td>
            <td class="campaign-files-cell"><button type="button" class="attach-status-pill ${pill.pillClass}" data-campaign-pill="${escapeHtml(campaign.id)}" title="${escapeHtml(pill.title)}"><span class="pill-dot"></span>${escapeHtml(pill.label)}</button></td>
            <td>${recipients}</td>
            <td>${campaign.sent || 0}</td>
            <td>${opened}</td>
            <td class="progress-cell"><div class="progress-track" aria-label="${progress}%"><div class="progress-fill" style="width:${progress}%"></div></div></td>
            <td class="status-label ${statusClass(campaign.status)}">${escapeHtml(campaign.status || 'Draft')}${campaign.error ? `: ${escapeHtml(campaign.error)}` : ''}</td>
        </tr>`;
    }).join('');
    updateFooter();
}

function selectCampaignRow(campaignId) {
    state.selectedCampaignId = campaignId;
    elements.campaignsBody.querySelectorAll('tr[data-campaign-id]').forEach((row) => {
        const selected = row.dataset.campaignId === campaignId;
        row.classList.toggle('selected', selected);
    });
    updateFooter();
}

function updateFooter() {
    const selected = state.campaigns.find((campaign) => campaign.id === state.selectedCampaignId);
    document.querySelector('#footer-total').textContent = String(selected?.total || 0);
    document.querySelector('#footer-sent').textContent = String(selected?.sent || 0);
    document.querySelector('#footer-failed').textContent = String(selected?.failed || 0);
    document.querySelector('#footer-progress').textContent = selected?.status === 'sending'
        ? `${selected.progress || 0}%`
        : selected?.status || 'Idle';
    elements.stopButton.disabled = !state.campaigns.some((campaign) => campaign.status === 'sending');
}

function profileHasCredentials(p) {
    if (!p) return false;
    if (p.kind === 'gmail-oauth') {
        return Boolean(p.email && p.oauthClientId && p.hasOAuthConfig && p.hasOAuthToken);
    }
    return Boolean(p.host && p.email && (p.username || p.email) && (p.hasPassword || p.password));
}

function configuredActiveSenders(settings = state.settings) {
    const autoConfig = ['free', 'custom', 'gmail-oauth', 'all'].includes(settings?.autoConfig) ? settings.autoConfig : 'free';
    const profiles = Array.isArray(settings?.smtpProfiles) ? settings.smtpProfiles : [];
    return profiles.filter((p) =>
        (autoConfig === 'all' || p.kind === autoConfig)
        && p.enabled !== false
        && p.disabled !== true
        && profileHasCredentials(p)
    );
}

function renderSender() {
    const readySenders = configuredActiveSenders();
    const primary = readySenders[0];
    const email = primary?.email || state.settings.email || '';
    const isOAuth = primary?.kind === 'gmail-oauth';
    const host = isOAuth
        ? (primary.oauthTransport === 'nodemailer-oauth2' ? 'Nodemailer OAuth2' : 'Gmail REST API')
        : (primary?.host || state.settings.host || '');
    const port = primary?.port || state.settings.port || 587;
    document.querySelector('#sender-email').textContent = email || 'Not configured';
    if (readySenders.length > 1) {
        document.querySelector('#sender-host').textContent = `${host} · ${readySenders.length} active senders`;
    } else {
        document.querySelector('#sender-host').textContent = email
            ? (isOAuth ? host : `${host || 'SMTP host missing'} · port ${port}`)
            : 'Add SMTP or Gmail OAuth2 in App Settings.';
    }
    document.querySelector('.sender-dot').style.background = email && (isOAuth || host) ? '#63a36f' : '#98a39c';
}

function renderAll() {
    renderContacts();
    renderCampaigns();
    renderSender();
}

function showContactFormError(message) {
    const box = document.querySelector('#contact-form-error');
    box.textContent = message;
    box.hidden = false;
}

function clearContactFormError() {
    const box = document.querySelector('#contact-form-error');
    box.textContent = '';
    box.hidden = true;
}

function closeGearPopover() {
    const popover = document.querySelector('#contact-gear-popover');
    const gearBtn = document.querySelector('#contact-gear-btn');
    popover.hidden = true;
    gearBtn.setAttribute('aria-expanded', 'false');
}

function switchContactTab(tabName) {
    const isBasic = tabName !== 'conversation';
    document.querySelector('#contact-tab-btn-basic').classList.toggle('active', isBasic);
    document.querySelector('#contact-tab-btn-basic').setAttribute('aria-selected', String(isBasic));
    document.querySelector('#contact-tab-btn-conversation').classList.toggle('active', !isBasic);
    document.querySelector('#contact-tab-btn-conversation').setAttribute('aria-selected', String(!isBasic));
    document.querySelector('#contact-tab-basic').hidden = !isBasic;
    document.querySelector('#contact-tab-conversation').hidden = isBasic;
    if (!isBasic) renderContactConversation();
}

function campaignEntriesForEmail(email) {
    const target = String(email || '').trim().toLowerCase();
    if (!target) return [];
    const items = [];
    for (const campaign of state.campaigns) {
        const matches = (campaign.results || []).filter((entry) => String(entry.email || '').toLowerCase() === target);
        matches.forEach((result, idx) => {
            const fromLabel = result.from ? ` (from ${result.from})` : '';
            items.push({
                id: `camp-${campaign.id}-${idx}`,
                timestamp: campaign.finishedAt || campaign.startedAt || campaign.updatedAt || '',
                kind: result.status === 'sent' ? 'Campaign sent' : 'Delivery failed',
                statusClass: result.status === 'sent' ? 'is-sent' : 'is-failed',
                subject: campaign.subject || campaign.name || 'Campaign',
                message: result.error
                    ? `Error${fromLabel}: ${result.error}`
                    : `Delivered via "${campaign.name || campaign.subject}"${fromLabel}`
            });
        });
    }
    return items;
}

function renderContactConversation() {
    const email = document.querySelector('#contact-email').value.trim().toLowerCase();
    const first = document.querySelector('#contact-first').value.trim();
    const last = document.querySelector('#contact-last').value.trim();
    const fullName = `${first} ${last}`.trim();
    document.querySelector('#conv-contact-display').textContent = fullName ? `${fullName} (${email || 'No email yet'})` : (email || 'New contact');

    const campaignItems = campaignEntriesForEmail(email);
    const manualItems = (state.contactDraft.conversations || []).map((entry) => ({
        id: entry.id,
        timestamp: entry.timestamp,
        kind: entry.direction === 'inbound' ? 'Inbound reply' : 'Conversation note',
        statusClass: '',
        subject: entry.subject || 'Note',
        message: entry.message || ''
    }));

    const combined = [...manualItems, ...campaignItems].sort((a, b) => String(b.timestamp).localeCompare(String(a.timestamp)));
    document.querySelector('#contact-conversation-count').textContent = String(combined.length);

    const timeline = document.querySelector('#conv-timeline');
    if (combined.length === 0) {
        timeline.innerHTML = '<div class="um-conv-empty">No conversation history or campaign messages for this contact yet.</div>';
        return;
    }
    timeline.innerHTML = combined.map((item) => `<div class="um-conv-item ${item.statusClass}">
        <div class="um-conv-item-head">
            <span>${escapeHtml(item.kind)}</span>
            <span>${escapeHtml(item.timestamp ? formatDateTimeCell(item.timestamp) : '')}</span>
        </div>
        <div class="um-conv-item-title">${escapeHtml(item.subject)}</div>
        ${item.message ? `<div class="um-conv-item-body">${escapeHtml(item.message)}</div>` : ''}
    </div>`).join('');
}

function syncDateControl(checkboxSelector, inputSelector) {
    const enabled = document.querySelector(checkboxSelector).checked;
    document.querySelector(inputSelector).disabled = !enabled;
}

function openContact(contact = null) {
    const form = document.querySelector('#contact-form');
    form.reset();
    clearContactFormError();
    closeGearPopover();

    const isEdit = Boolean(contact);
    document.querySelector('#contact-window-title').textContent = isEdit ? 'Edit contact' : 'Add new contact';
    document.querySelector('#contact-dialog-title').textContent = isEdit ? 'Edit Contact' : 'Add Contact';
    document.querySelector('#contact-id').value = contact?.id || '';
    document.querySelector('#contact-email').value = contact?.email || '';
    document.querySelector('#contact-first').value = contact?.firstName || '';
    document.querySelector('#contact-last').value = contact?.lastName || '';
    document.querySelector('#contact-phone').value = contact?.phone || '';
    document.querySelector('#contact-address').value = contact?.address || '';
    document.querySelector('#contact-city').value = contact?.city || '';
    document.querySelector('#contact-company').value = contact?.company || '';
    document.querySelector('#contact-website').value = contact?.website || '';
    document.querySelector('#contact-fax').value = contact?.fax || '';

    const subEnabled = contact?.subscribedEnabled === true;
    document.querySelector('#contact-subscribed-enabled').checked = subEnabled;
    document.querySelector('#contact-subscribed-on').value = toDateTimeLocalValue(contact?.subscribedOn);
    syncDateControl('#contact-subscribed-enabled', '#contact-subscribed-on');

    const bdayEnabled = contact?.birthdayEnabled === true;
    document.querySelector('#contact-birthday-enabled').checked = bdayEnabled;
    document.querySelector('#contact-birthday').value = toDateValue(contact?.birthday);
    syncDateControl('#contact-birthday-enabled', '#contact-birthday');

    document.querySelector('#contact-facebook').value = contact?.facebook || '';
    document.querySelector('#contact-yahoo').value = contact?.yahoo || '';
    document.querySelector('#contact-skype').value = contact?.skype || '';
    document.querySelector('#contact-msn').value = contact?.msn || '';
    const contactCatList = document.querySelector('#contact-category-options');
    if (contactCatList) {
        contactCatList.innerHTML = categories().map((category) => `<option value="${escapeHtml(category)}"></option>`).join('');
    }
    document.querySelector('#contact-category').value = contact?.category || (state.activeCategory !== 'All' ? state.activeCategory : 'General');
    document.querySelector('#contact-note').value = contact?.note || '';

    const removeBtn = document.querySelector('#gear-remove-contact-btn');
    removeBtn.disabled = !isEdit;
    removeBtn.title = isEdit ? 'Remove this contact from the address book' : 'Only available for saved contacts';

    state.contactDraft = {
        customFields: { ...(contact?.customFields || {}) },
        conversations: Array.isArray(contact?.conversations) ? contact.conversations.map((entry) => ({ ...entry })) : []
    };

    renderContactConversation();
    switchContactTab('basic');
    showDialog('contact-dialog');
    document.querySelector('#contact-email').focus();
}

const composeTemplates = {
    newsletter: {
        subject: 'Monthly Newsletter & Updates',
        html: `<div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; border: 1px solid #dfe4ea; background: #ffffff;">
  <div style="background: #2f5597; color: #ffffff; padding: 20px 24px;">
    <h1 style="margin: 0; font-size: 22px;">Monthly Newsletter</h1>
    <p style="margin: 6px 0 0; font-size: 13px; color: #dce7fa;">Updates and highlights for {FirstName}</p>
  </div>
  <div style="padding: 22px 24px; color: #2b313a; font-size: 14px; line-height: 1.6;">
    <p>Hello {FirstName},</p>
    <p>Here are our latest updates, helpful tips, and upcoming releases tailored for {Company}.</p>
    <p style="margin: 18px 0;"><a href="https://example.com" style="display: inline-block; padding: 10px 18px; background: #2f7554; color: #ffffff; text-decoration: none; border-radius: 3px;">Read Full Update</a></p>
    <p>Best regards,<br>The ZenMailer Team</p>
  </div>
</div>`
    },
    promo: {
        subject: 'Special Offer for {FirstName}',
        html: `<div style="font-family: Georgia, serif; max-width: 600px; margin: 0 auto; border: 1px solid #e6dfd5; background: #ffffff;">
  <div style="background: #b3542d; color: #ffffff; padding: 22px 24px; text-align: center;">
    <h1 style="margin: 0; font-size: 24px;">Exclusive Offer Inside</h1>
    <p style="margin: 6px 0 0; font-size: 13px;">Limited-time savings for valued subscribers</p>
  </div>
  <div style="padding: 22px 24px; color: #2b2b2b; font-size: 14px; line-height: 1.6;">
    <p>Hi {FirstName},</p>
    <p>Enjoy special access to our latest collection this week.</p>
    <p style="text-align: center; margin: 20px 0;"><a href="https://example.com" style="display: inline-block; padding: 11px 22px; background: #b3542d; color: #ffffff; text-decoration: none; font-weight: bold;">Claim Offer Now</a></p>
    <p>Warm regards,<br>Sales Team</p>
  </div>
</div>`
    },
    welcome: {
        subject: 'Welcome aboard, {FirstName}!',
        html: `<div style="font-family: Tahoma, sans-serif; max-width: 580px; margin: 0 auto; padding: 24px; border: 1px solid #dce3ea; background: #ffffff; color: #242a30; line-height: 1.6;">
  <h2 style="margin-top: 0; color: #285d40;">Welcome, {FirstName}!</h2>
  <p>Thank you for connecting with us using <b>{Email}</b>.</p>
  <p>We look forward to sharing useful updates with you.</p>
  <p>Cheers,<br>Customer Success</p>
</div>`
    },
    event: {
        subject: 'You are invited: Upcoming Live Event',
        html: `<div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; border: 1px solid #d7dde6; background: #ffffff; padding: 24px; color: #222933;">
  <h2 style="margin-top: 0; color: #2c4b7c;">You Are Invited</h2>
  <p>Dear {FullName},</p>
  <p>Join us for our upcoming session. Here are the key details:</p>
  <table style="width: 100%; border-collapse: collapse; margin: 12px 0;">
    <tr><td style="border: 1px solid #cbd3de; padding: 8px;"><b>Date</b></td><td style="border: 1px solid #cbd3de; padding: 8px;">Friday, 10:00 AM</td></tr>
    <tr><td style="border: 1px solid #cbd3de; padding: 8px;"><b>Location</b></td><td style="border: 1px solid #cbd3de; padding: 8px;">Online Webinar</td></tr>
  </table>
  <p><a href="https://example.com">Confirm your seat</a></p>
</div>`
    },
    simple: {
        subject: 'Quick note for {FirstName}',
        html: `<div style="font-family: Times New Roman, serif; font-size: 16px; color: #1f242b; line-height: 1.55;">
  <p>Hi {FirstName},</p>
  <p>I hope you are doing well. I wanted to reach out regarding {Company}.</p>
  <p>Let me know if you have a few minutes to connect this week.</p>
  <p>Best regards,</p>
</div>`
    },
    blank: {
        subject: '',
        html: ''
    }
};

function sanitizeEditorHtml(html) {
    const parser = new DOMParser();
    const doc = parser.parseFromString(String(html || ''), 'text/html');
    doc.querySelectorAll('script, iframe, object, embed').forEach((node) => node.remove());
    doc.querySelectorAll('*').forEach((el) => {
        for (const attr of [...el.attributes]) {
            const name = attr.name.toLowerCase();
            const val = String(attr.value || '').trim().toLowerCase();
            if (name.startsWith('on') || ((name === 'href' || name === 'src') && val.startsWith('javascript:'))) {
                el.removeAttribute(attr.name);
            }
        }
    });
    return doc.body.innerHTML;
}

function mergeBodyIntoHtmlSkeleton(originalHtml, updatedBodyHtml) {
    const source = String(originalHtml || '');
    const bodyMatch = source.match(/(<body\b[^>]*>)([\s\S]*?)(<\/body>)/i);
    if (!bodyMatch) return updatedBodyHtml;
    const bodyOpen = bodyMatch[1];
    const bodyClose = bodyMatch[3];
    const leading = bodyMatch[2].startsWith('\r\n') ? '\r\n' : (bodyMatch[2].startsWith('\n') ? '\n' : '');
    const trailing = bodyMatch[2].endsWith('\n') ? '\n' : '';
    const trimmedUpdated = String(updatedBodyHtml || '').replace(/^\s+|\s+$/g, '');
    const replacement = `${bodyOpen}${leading}${trimmedUpdated}${trailing}${bodyClose}`;
    return source.slice(0, bodyMatch.index) + replacement + source.slice(bodyMatch.index + bodyMatch[0].length);
}

function syncDesignBaseline() {
    const designEl = document.querySelector('#compose-design-editor');
    state.composeDraft.designBaselineHtml = designEl.innerHTML;
    state.composeDraft.designDirty = false;
}

function hasDesignEdits() {
    const designEl = document.querySelector('#compose-design-editor');
    return designEl.innerHTML !== state.composeDraft.designBaselineHtml;
}

function currentComposeHtml() {
    const designEl = document.querySelector('#compose-design-editor');
    const htmlEl = document.querySelector('#compose-html-editor');
    if (state.composeDraft.mode === 'text') return '';
    if (state.composeDraft.mode === 'design') {
        if (hasDesignEdits()) {
            return mergeBodyIntoHtmlSkeleton(htmlEl.value, designEl.innerHTML).trim();
        }
        return htmlEl.value.trim() || designEl.innerHTML.trim();
    }
    return htmlEl.value.trim();
}

function htmlToPlainTextClient(html) {
    const parser = new DOMParser();
    const doc = parser.parseFromString(String(html || ''), 'text/html');
    doc.querySelectorAll('script, style').forEach((node) => node.remove());
    doc.querySelectorAll('br').forEach((br) => br.replaceWith('\n'));
    doc.querySelectorAll('p, div, li, tr, h1, h2, h3, h4, h5, h6').forEach((block) => {
        block.append('\n');
    });
    return (doc.body.textContent || '').replace(/\n{3,}/g, '\n\n').trim();
}

function plainTextToHtml(text) {
    const clean = String(text || '').trim();
    if (!clean) return '';
    return clean
        .split(/\n{2,}/)
        .map((para) => `<p>${escapeHtml(para).replace(/\n/g, '<br>')}</p>`)
        .join('');
}

function showComposeError(message) {
    const box = document.querySelector('#campaign-form-error');
    box.textContent = message;
    box.hidden = false;
}

function clearComposeError() {
    const box = document.querySelector('#campaign-form-error');
    box.textContent = '';
    box.hidden = true;
}

function closeComposeMenus() {
    document.querySelectorAll('[data-compose-dropdown]').forEach((menu) => {
        menu.hidden = true;
    });
    document.querySelectorAll('[data-compose-menu]').forEach((trigger) => {
        trigger.setAttribute('aria-expanded', 'false');
    });
    const saveDrop = document.querySelector('#compose-save-dropdown');
    if (saveDrop) saveDrop.hidden = true;
    const saveBtn = document.querySelector('#compose-save-menu-btn');
    if (saveBtn) saveBtn.setAttribute('aria-expanded', 'false');
}

function closeComposeInlineBars() {
    document.querySelector('#compose-find-bar').hidden = true;
    document.querySelector('#compose-link-popover').hidden = true;
    document.querySelector('#compose-table-popover').hidden = true;
}

function formatFileSize(bytes) {
    const num = Number(bytes) || 0;
    if (num < 1024) return `${num} B`;
    if (num < 1024 * 1024) return `${Math.round(num / 1024)} KB`;
    return `${(num / (1024 * 1024)).toFixed(1)} MB`;
}

function formatSequentialAttachmentNameClient(filename = 'file', emailIndex = 1) {
    const cleanName = String(filename || 'file').split(/[/\\]/).pop() || 'file';
    const seq = Math.max(1, Math.floor(Number(emailIndex) || 1));
    if (seq <= 1) return cleanName;
    const lastDot = cleanName.lastIndexOf('.');
    if (lastDot > 0) {
        return `${cleanName.slice(0, lastDot)}_${seq}${cleanName.slice(lastDot)}`;
    }
    return `${cleanName}_${seq}`;
}

function renderAttachmentChipList(box, items, { previewAttr, removeAttr, summaryEl = null } = {}) {
    if (!box) return;
    box.innerHTML = items.map((file, idx) => {
        const ext = String(file.ext || (file.filename || '').split('.').pop() || '').toUpperCase() || 'FILE';
        const invalid = file.valid === false;
        const tip = invalid ? `${file.path} — ${file.error}` : file.path;
        return `<span class="compose-attach-chip ${invalid ? 'is-invalid' : ''}" title="${escapeHtml(tip)}">
            <span class="attach-type-badge">${escapeHtml(ext)}</span>
            <span>${escapeHtml(file.filename)} (${formatFileSize(file.size)})</span>
            ${invalid ? `<small>${escapeHtml(file.error || 'Invalid')}</small>` : ''}
            <button class="attach-chip-btn" type="button" ${previewAttr}="${idx}" title="Preview ${escapeHtml(file.filename)}" aria-label="Preview ${escapeHtml(file.filename)}">👁</button>
            <button class="attach-chip-btn" type="button" ${removeAttr}="${idx}" title="Remove ${escapeHtml(file.filename)}" aria-label="Remove ${escapeHtml(file.filename)}">×</button>
        </span>`;
    }).join('');
    if (summaryEl) {
        const totalBytes = items.reduce((sum, f) => sum + (Number(f?.size) || 0), 0);
        summaryEl.textContent = items.length === 0
            ? '0 files'
            : `${items.length} file${items.length === 1 ? '' : 's'} · ${formatFileSize(totalBytes)} / 25 MB`;
    }
}

function appendUniqueAttachments(targetList, incomingFiles = []) {
    const existingPaths = new Set(targetList.map((item) => item.path));
    let added = 0;
    for (const file of incomingFiles) {
        if (!file || !file.path || existingPaths.has(file.path)) continue;
        targetList.push(file);
        existingPaths.add(file.path);
        added += 1;
    }
    return added;
}

function wireAttachmentDropzone(boxEl, onFiles, onError) {
    if (!boxEl) return;
    boxEl.addEventListener('dragover', (event) => {
        if (!event.dataTransfer?.types?.includes('Files')) return;
        event.preventDefault();
        boxEl.classList.add('is-drag-over');
    });
    boxEl.addEventListener('dragleave', (event) => {
        if (!boxEl.contains(event.relatedTarget)) {
            boxEl.classList.remove('is-drag-over');
        }
    });
    boxEl.addEventListener('drop', async (event) => {
        event.preventDefault();
        boxEl.classList.remove('is-drag-over');
        const dropped = Array.from(event.dataTransfer?.files || []);
        if (!dropped.length) return;
        try {
            const paths = dropped.map((f) => api.getDroppedFilePath(f)).filter(Boolean);
            if (!paths.length) {
                onError('Could not read dropped file path(s). Use the file picker button instead.');
                return;
            }
            const res = await api.inspectAttachments(paths);
            if (!res.cancelled) onFiles(res.files || []);
        } catch (error) {
            onError(error.message || 'Could not attach dropped file(s).');
        }
    });
}

function renderComposeAttachments() {
    renderAttachmentChipList(
        document.querySelector('#campaign-attachments-box'),
        state.composeDraft.attachments || [],
        { previewAttr: 'data-preview-attachment', removeAttr: 'data-remove-attachment' }
    );
}

function saveComposeSelection() {
    const editor = document.querySelector('#compose-design-editor');
    const selection = window.getSelection();
    if (!selection || selection.rangeCount === 0) return;
    const range = selection.getRangeAt(0);
    if (editor.contains(range.commonAncestorContainer)) {
        state.composeDraft.savedRange = range.cloneRange();
    }
}

function restoreComposeSelection() {
    const editor = document.querySelector('#compose-design-editor');
    editor.focus();
    const selection = window.getSelection();
    if (state.composeDraft.savedRange && selection) {
        selection.removeAllRanges();
        selection.addRange(state.composeDraft.savedRange);
    }
}

function insertTextIntoTextarea(textarea, snippet) {
    const start = textarea.selectionStart ?? textarea.value.length;
    const end = textarea.selectionEnd ?? textarea.value.length;
    textarea.setRangeText(snippet, start, end, 'end');
    textarea.focus();
}

function insertHtmlAtComposeCursor(htmlSnippet) {
    if (state.composeDraft.mode === 'html') {
        insertTextIntoTextarea(document.querySelector('#compose-html-editor'), htmlSnippet);
        return;
    }
    if (state.composeDraft.mode === 'text') {
        insertTextIntoTextarea(document.querySelector('#compose-text-editor'), htmlToPlainTextClient(htmlSnippet));
        return;
    }
    restoreComposeSelection();
    document.execCommand('insertHTML', false, htmlSnippet);
    saveComposeSelection();
}

function updateComposeToolbarState() {
    const mode = state.composeDraft.mode;
    const isDesign = mode === 'design';
    const isHtml = mode === 'html';
    const isText = mode === 'text';

    document.querySelector('#compose-font-family').disabled = isText;
    document.querySelector('#compose-font-size').disabled = isText;
    document.querySelector('#compose-tag-select').disabled = false;

    document.querySelectorAll('.compose-toolbar [data-cmd]').forEach((btn) => {
        btn.disabled = isText;
        if (isDesign) {
            const cmd = btn.dataset.cmd;
            let active = false;
            try { active = document.queryCommandState(cmd); } catch (_err) { active = false; }
            btn.classList.toggle('active', active);
        } else {
            btn.classList.remove('active');
        }
    });

    document.querySelector('#compose-color-btn').disabled = isText;
    document.querySelector('#compose-color-input').disabled = isText;
    document.querySelector('#compose-unlink-btn').disabled = isText;
    document.querySelector('#compose-clear-format-btn').disabled = isText;
    document.querySelector('#compose-link-btn').disabled = isText;
    document.querySelector('#compose-image-btn').disabled = isText;

    document.querySelectorAll('[data-compose-menu-action^="table-"]').forEach((btn) => {
        btn.disabled = !isDesign;
    });
    const insertTableBtn = document.querySelector('[data-compose-menu-action="insert-table"]');
    if (insertTableBtn) insertTableBtn.disabled = isText;
    const clearFmtMenuBtn = document.querySelector('[data-compose-menu-action="clear-format"]');
    if (clearFmtMenuBtn) clearFmtMenuBtn.disabled = isText;
    const undoBtn = document.querySelector('[data-compose-menu-action="undo"]');
    const redoBtn = document.querySelector('[data-compose-menu-action="redo"]');
    if (undoBtn) undoBtn.disabled = false;
    if (redoBtn) redoBtn.disabled = false;
}

function switchComposeMode(nextMode) {
    const currentMode = state.composeDraft.mode;
    if (currentMode === nextMode) return;
    const designEl = document.querySelector('#compose-design-editor');
    const htmlEl = document.querySelector('#compose-html-editor');
    const textEl = document.querySelector('#compose-text-editor');

    if (currentMode === 'design') {
        if (hasDesignEdits()) {
            htmlEl.value = mergeBodyIntoHtmlSkeleton(htmlEl.value, designEl.innerHTML);
            syncDesignBaseline();
        }
        if (nextMode === 'text' && !textEl.value.trim()) {
            textEl.value = htmlToPlainTextClient(htmlEl.value || designEl.innerHTML);
        }
    } else if (currentMode === 'html') {
        designEl.innerHTML = sanitizeEditorHtml(htmlEl.value);
        syncDesignBaseline();
        if (nextMode === 'text' && !textEl.value.trim()) {
            textEl.value = htmlToPlainTextClient(htmlEl.value);
        }
    } else if (currentMode === 'text') {
        if ((nextMode === 'design' || nextMode === 'html') && !htmlEl.value.trim() && textEl.value.trim()) {
            const converted = plainTextToHtml(textEl.value);
            htmlEl.value = converted;
            designEl.innerHTML = converted;
            syncDesignBaseline();
        }
    }

    if (nextMode === 'design' && currentMode !== 'html' && htmlEl.value) {
        designEl.innerHTML = sanitizeEditorHtml(htmlEl.value);
        syncDesignBaseline();
    }

    state.composeDraft.mode = nextMode;
    designEl.hidden = nextMode !== 'design';
    htmlEl.hidden = nextMode !== 'html';
    textEl.hidden = nextMode !== 'text';

    document.querySelectorAll('[data-compose-mode]').forEach((btn) => {
        const active = btn.dataset.composeMode === nextMode;
        btn.classList.toggle('active', active);
        btn.setAttribute('aria-selected', String(active));
    });

    closeComposeInlineBars();
    updateComposeToolbarState();

    if (nextMode === 'design') designEl.focus();
    if (nextMode === 'html') htmlEl.focus();
    if (nextMode === 'text') textEl.focus();
}

function resetComposeEditor(campaign = null) {
    clearComposeError();
    closeComposeMenus();
    closeComposeInlineBars();

    const mode = ['design', 'html', 'text'].includes(campaign?.mode) ? campaign.mode : 'design';
    const htmlContent = campaign?.html || (campaign?.body && mode !== 'text' ? plainTextToHtml(campaign.body) : '');
    const textContent = campaign?.body || (htmlContent ? htmlToPlainTextClient(htmlContent) : '');

    state.composeDraft = {
        id: campaign?.id || null,
        mode,
        attachments: Array.isArray(campaign?.attachments) ? campaign.attachments.map((item) => ({ ...item })) : [],
        sequentialAttachmentNames: campaign?.sequentialAttachmentNames !== false,
        savedRange: null,
        spellcheck: true,
        designDirty: false,
        designBaselineHtml: '',
        senderConfig: {
            profileId: campaign?.senderConfig?.profileId || 'auto',
            fromName: campaign?.senderConfig?.fromName || '',
            fromEmail: campaign?.senderConfig?.fromEmail || '',
            replyTo: campaign?.senderConfig?.replyTo || ''
        },
        dynamicConfig: campaign?.dynamicConfig
            ? {
                subjectMode: campaign.dynamicConfig.subjectMode === 'dynamic' ? 'dynamic' : 'static',
                bodyMode: campaign.dynamicConfig.bodyMode === 'dynamic' ? 'dynamic' : 'static',
                sourceFileName: campaign.dynamicConfig.sourceFileName || '',
                hasHeader: campaign.dynamicConfig.hasHeader !== false,
                headers: [...(campaign.dynamicConfig.headers || [])],
                mapping: [...(campaign.dynamicConfig.mapping || [])],
                splitCommaNames: campaign.dynamicConfig.splitCommaNames !== false,
                useImportedRecipients: campaign.dynamicConfig.useImportedRecipients !== false,
                rows: [...(campaign.dynamicConfig.rows || [])]
            }
            : { subjectMode: 'static', bodyMode: 'static', sourceFileName: '', hasHeader: true, headers: [], mapping: [], splitCommaNames: true, useImportedRecipients: true, rows: [] }
    };

    const isEdit = Boolean(campaign);
    document.querySelector('#campaign-window-title').textContent = isEdit ? 'Edit Campaign' : 'Compose Message';
    document.querySelector('#compose-save-icon').textContent = isEdit ? '✓' : '+';
    document.querySelector('#compose-save-label').textContent = isEdit ? 'Save changes' : 'Add to pending list';

    document.querySelector('#campaign-id').value = campaign?.id || '';
    document.querySelector('#campaign-name').value = campaign?.name || '';
    const senderProfileSelect = document.querySelector('#campaign-sender-profile');
    if (senderProfileSelect) {
        const profiles = Array.isArray(state.settings?.smtpProfiles) ? state.settings.smtpProfiles : [];
        senderProfileSelect.innerHTML = [
            `<option value="auto">Auto (Use App Settings)</option>`,
            ...profiles.map((p) => `<option value="${escapeHtml(p.id)}">${escapeHtml(p.label || p.host)} (${escapeHtml(p.email || 'unconfigured')})</option>`)
        ].join('');
        senderProfileSelect.value = state.composeDraft.senderConfig.profileId || 'auto';
    }
    document.querySelector('#campaign-sender-name').value = state.composeDraft.senderConfig.fromName || '';
    document.querySelector('#campaign-sender-email').value = state.composeDraft.senderConfig.fromEmail || '';
    document.querySelector('#campaign-reply-to').value = state.composeDraft.senderConfig.replyTo || '';
    updateComposeDynamicBanner();
    const categorySelect = document.querySelector('#campaign-category');
    const targetCategory = campaign?.category || (state.activeCategory === 'All' ? 'All' : state.activeCategory);
    if (targetCategory && ![...categorySelect.options].some((option) => option.value === targetCategory)) {
        const option = document.createElement('option');
        option.value = targetCategory;
        option.textContent = targetCategory === 'All' ? 'All categories' : targetCategory;
        categorySelect.appendChild(option);
    }
    categorySelect.value = targetCategory || 'All';
    document.querySelector('#campaign-subject').value = campaign?.subject || '';

    const designEl = document.querySelector('#compose-design-editor');
    const htmlEl = document.querySelector('#compose-html-editor');
    const textEl = document.querySelector('#compose-text-editor');

    designEl.innerHTML = sanitizeEditorHtml(htmlContent);
    htmlEl.value = htmlContent;
    textEl.value = textContent;
    syncDesignBaseline();

    designEl.spellcheck = true;
    textEl.spellcheck = true;
    document.querySelector('#compose-spellcheck-btn').classList.add('active');
    document.querySelector('#compose-spellcheck-btn').setAttribute('aria-pressed', 'true');
    document.querySelector('#compose-font-family').value = 'Times New Roman';
    document.querySelector('#compose-font-size').value = '3';
    document.querySelector('#compose-tag-select').value = '';

    renderComposeAttachments();
    updateEligibleCount();

    designEl.hidden = mode !== 'design';
    htmlEl.hidden = mode !== 'html';
    textEl.hidden = mode !== 'text';
    document.querySelectorAll('[data-compose-mode]').forEach((btn) => {
        const active = btn.dataset.composeMode === mode;
        btn.classList.toggle('active', active);
        btn.setAttribute('aria-selected', String(active));
    });
    updateComposeToolbarState();
}

function openCampaign(campaign = null) {
    document.querySelector('#campaign-dialog').classList.remove('is-maximized');
    resetComposeEditor(campaign);
    showDialog('campaign-dialog');
    document.querySelector('#campaign-subject').focus();
}

function switchSettingsTab(tabName) {
    const isGeneral = tabName === 'general';
    const isAutomatic = tabName === 'automatic';
    const isFilter = tabName === 'filter';
    document.querySelector('#settings-tab-general').hidden = !isGeneral;
    document.querySelector('#settings-tab-automatic').hidden = !isAutomatic;
    document.querySelector('#settings-tab-filter').hidden = !isFilter;

    document.querySelectorAll('[data-settings-tab]').forEach((btn) => {
        const active = btn.dataset.settingsTab === tabName;
        btn.classList.toggle('active', active);
        btn.setAttribute('aria-selected', String(active));
    });
}

const BUILT_IN_FREE_IDS = new Set(['free-google', 'free-yahoo', 'free-hotmail']);
const FREE_PROVIDER_TEMPLATES = {
    gmail: { provider: 'gmail', label: 'Gmail', host: 'smtp.gmail.com', port: 587, secure: false },
    yahoo: { provider: 'yahoo', label: 'Yahoo', host: 'smtp.mail.yahoo.com', port: 465, secure: true },
    hotmail: { provider: 'hotmail', label: 'Hotmail', host: 'smtp-mail.outlook.com', port: 587, secure: false }
};

function defaultSmtpDraftFromSettings(settings = {}) {
    const fallbackProfiles = [
        { id: 'free-google', provider: 'gmail', kind: 'free', label: 'Gmail', senderName: '', email: '', host: 'smtp.gmail.com', port: 587, secure: false, username: '', password: '', hasPassword: false, enabled: true, disabled: false },
        { id: 'free-yahoo', provider: 'yahoo', kind: 'free', label: 'Yahoo', senderName: '', email: '', host: 'smtp.mail.yahoo.com', port: 465, secure: true, username: '', password: '', hasPassword: false, enabled: true, disabled: false },
        { id: 'free-hotmail', provider: 'hotmail', kind: 'free', label: 'Hotmail', senderName: '', email: '', host: 'smtp-mail.outlook.com', port: 587, secure: false, username: '', password: '', hasPassword: false, enabled: true, disabled: false }
    ];
    const profiles = Array.isArray(settings.smtpProfiles) && settings.smtpProfiles.length
        ? settings.smtpProfiles.map((p) => ({ ...p, password: '' }))
        : fallbackProfiles;
    const autoConfig = ['free', 'custom', 'gmail-oauth', 'all'].includes(settings.autoConfig) ? settings.autoConfig : 'free';
    const validModes = ['serial-all', 'rotate', 'sender-names-rotate', 'sender-names-serial'];
    return {
        autoConfig,
        deliveryMode: validModes.includes(settings.deliveryMode) ? settings.deliveryMode : 'serial-all',
        campaignSendingMode: settings.campaignSendingMode === 'rotate' ? 'rotate' : 'serial',
        activeProfileId: settings.activeProfileId || profiles.find((p) => autoConfig === 'all' || p.kind === autoConfig)?.id || profiles[0].id,
        connections: Number(settings.connections) || 3,
        waitBeforeSending: Number(settings.waitBeforeSending) || 0,
        retryOnError: Number(settings.retryOnError) || 0,
        rotatePerSmtp: Number(settings.rotatePerSmtp ?? 1) || 1,
        rotatePerCampaign: Number(settings.rotatePerCampaign ?? 1) || 1,
        autoDisableSmtp: Number(settings.autoDisableSmtp) || 0,
        senderNames: Array.isArray(settings.senderNames) ? settings.senderNames : parseSenderNamesInput(settings.senderNames),
        rotateSenderNames: settings.rotateSenderNames !== false,
        trackingEnabled: settings.trackingEnabled !== false,
        trackingBaseUrl: String(settings.trackingBaseUrl || ''),
        trackingServerUrl: String(settings.trackingServerUrl || ''),
        smtpProfiles: profiles,
        defaultAutoSettings: { ...(settings.defaultAutoSettings || { delayMs: 1000, maxRecipients: 0, stopAfterConsecutiveFailures: 0, skipPreviouslySent: false }) },
        defaultFilterSettings: { ...(settings.defaultFilterSettings || { company: '', city: '', excludedDomains: '', excludedEmails: '' }) }
    };
}

function parseSenderNamesInput(rawText) {
    const seen = new Set();
    const out = [];
    for (const part of String(rawText || '').split(/[\r\n,]+/)) {
        const clean = part.trim();
        if (!clean || seen.has(clean.toLowerCase())) continue;
        seen.add(clean.toLowerCase());
        out.push(clean);
    }
    return out;
}

function activeDraftProfile() {
    const draft = state.settingsDraft;
    if (!draft) return null;
    return draft.smtpProfiles.find((p) => p.id === draft.activeProfileId)
        || draft.smtpProfiles.find((p) => draft.autoConfig === 'all' || p.kind === draft.autoConfig)
        || draft.smtpProfiles[0]
        || null;
}

function syncProfileEditorToDraft() {
    const profile = activeDraftProfile();
    if (!profile) return;
    const canRename = !BUILT_IN_FREE_IDS.has(profile.id);
    if (canRename) {
        const fallbackLabel = profile.kind === 'custom'
            ? 'Custom SMTP'
            : (profile.kind === 'gmail-oauth' ? 'Gmail OAuth2' : (FREE_PROVIDER_TEMPLATES[profile.provider]?.label || 'SMTP'));
        profile.label = document.querySelector('#setting-profile-label').value.trim() || fallbackLabel;
    }
    if (profile.kind === 'custom') {
        profile.host = document.querySelector('#setting-host').value.trim();
        profile.port = Number(document.querySelector('#setting-port').value) || 587;
        profile.secure = document.querySelector('#setting-secure').value === 'true';
    }
    if (profile.kind === 'gmail-oauth') {
        const selTransport = document.querySelector('#setting-oauth-transport')?.value;
        profile.oauthTransport = selTransport === 'nodemailer-oauth2' ? 'nodemailer-oauth2' : 'gmail-api';
    }
    const previousEmail = profile.email;
    profile.senderName = document.querySelector('#setting-name').value.trim();
    profile.hourlyLimit = Math.max(0, Math.floor(Number(document.querySelector('#setting-smtp-hourly-limit').value) || 0));
    profile.dailyLimit = Math.max(0, Math.floor(Number(document.querySelector('#setting-smtp-daily-limit').value) || 0));
    profile.email = document.querySelector('#setting-email').value.trim();
    if (profile.kind !== 'gmail-oauth') {
        const enteredUsername = document.querySelector('#setting-username').value.trim();
        if (!enteredUsername || enteredUsername === previousEmail) {
            profile.username = profile.email;
            if (!enteredUsername && profile.email) {
                document.querySelector('#setting-username').value = profile.email;
            }
        } else {
            profile.username = enteredUsername;
        }
        const enteredPwd = document.querySelector('#setting-password').value;
        if (enteredPwd) profile.password = enteredPwd;
    } else {
        profile.username = profile.email;
    }
    profile.enabled = document.querySelector('#setting-profile-enabled').checked;
    if (profile.enabled) profile.disabled = false;
}

function activeSmtpCount(draft = state.settingsDraft) {
    if (!draft) return 0;
    return draft.smtpProfiles.filter((p) =>
        (draft.autoConfig === 'all' || p.kind === draft.autoConfig)
        && p.enabled !== false
        && p.disabled !== true
    ).length;
}

function updateConnectionCountDisplay() {
    const el = document.querySelector('#setting-connections');
    if (el) el.value = String(activeSmtpCount());
}

function updateSmtpLimitHighlightAndBanner(profile) {
    if (!profile) return;
    const hourlyInput = document.querySelector('#setting-smtp-hourly-limit');
    const dailyInput = document.querySelector('#setting-smtp-daily-limit');
    const usage = profile.usage || {};
    const hourlySent = usage.hourlySent || 0;
    const dailySent = usage.dailySent || 0;
    const hourlyLimit = Math.max(0, Math.floor(Number(profile.hourlyLimit) || 0));
    const dailyLimit = Math.max(0, Math.floor(Number(profile.dailyLimit) || 0));
    const hourlyReached = hourlyLimit > 0 && hourlySent >= hourlyLimit;
    const dailyReached = dailyLimit > 0 && dailySent >= dailyLimit;

    hourlyInput.classList.toggle('is-limit-hit', hourlyReached);
    hourlyInput.closest('.field')?.classList.toggle('is-limit-hit-field', hourlyReached);
    dailyInput.classList.toggle('is-limit-hit', dailyReached);
    dailyInput.closest('.field')?.classList.toggle('is-limit-hit-field', dailyReached);

    const hasCreds = profileHasCredentials(profile);
    const liveStatus = profile.disabled
        ? 'Auto-disabled'
        : (profile.enabled === false
            ? 'Paused'
            : (!hasCreds
                ? (profile.kind === 'gmail-oauth' ? 'Needs OAuth setup' : 'Needs credentials')
                : (dailyReached && hourlyReached
                    ? 'Hourly & Daily limit reached'
                    : (dailyReached ? 'Daily limit reached' : (hourlyReached ? 'Hourly limit reached' : 'Ready')))));
    const hrLimitText = hourlyLimit > 0 ? hourlyLimit : '∞';
    const dayLimitText = dailyLimit > 0 ? dailyLimit : '∞';
    const bannerEl = document.querySelector('#setting-smtp-usage-banner');
    const anyHit = hourlyReached || dailyReached || profile.disabled;
    bannerEl.classList.toggle('is-limit-hit', Boolean(anyHit));
    bannerEl.innerHTML = `Usage: <span class="${hourlyReached ? 'usage-hit-red' : ''}">${hourlySent}/${hrLimitText} hourly</span> · <span class="${dailyReached ? 'usage-hit-red' : ''}">${dailySent}/${dayLimitText} daily</span> · <span class="${anyHit ? 'usage-hit-red' : ''}">Status: ${escapeHtml(liveStatus)}</span>`;
}

function renderSmtpProfileEditor() {
    const draft = state.settingsDraft;
    if (!draft) return;
    const profile = activeDraftProfile();
    const editorEl = document.querySelector('#setting-profile-editor');
    if (!profile) {
        editorEl.hidden = true;
        return;
    }
    editorEl.hidden = false;
    const isCustom = profile.kind === 'custom';
    const isOAuth = profile.kind === 'gmail-oauth';
    const isRemovable = !BUILT_IN_FREE_IDS.has(profile.id);
    document.querySelector('#setting-profile-heading').textContent = profile.label || profile.host || 'Sender Account';
    document.querySelector('#setting-profile-badge').textContent = isOAuth ? 'Gmail OAuth2' : (isCustom ? 'Custom' : 'Free');
    document.querySelector('#setting-remove-custom-btn').hidden = !isRemovable;

    const labelInput = document.querySelector('#setting-profile-label');
    labelInput.value = profile.label || '';
    labelInput.readOnly = !isRemovable;

    document.querySelector('#setting-name').value = profile.senderName || '';
    document.querySelector('#setting-smtp-hourly-limit').value = String(profile.hourlyLimit || 0);
    document.querySelector('#setting-smtp-daily-limit').value = String(profile.dailyLimit || 0);
    document.querySelector('#setting-email').value = profile.email || '';

    document.querySelector('#setting-smtp-only-fields').hidden = isOAuth;
    document.querySelector('#setting-oauth-fields').hidden = !isOAuth;

    if (isOAuth) {
        document.querySelector('#setting-oauth-transport').value = profile.oauthTransport === 'nodemailer-oauth2' ? 'nodemailer-oauth2' : 'gmail-api';
        const configStatusEl = document.querySelector('#setting-oauth-config-status');
        if (profile.hasOAuthConfig && profile.oauthClientId) {
            const projText = profile.oauthProjectId ? `${profile.oauthProjectId} · ` : '';
            configStatusEl.textContent = `Loaded (${projText}${profile.oauthClientId.slice(0, 20)}…)`;
            configStatusEl.className = 'oauth-status-text is-ok';
        } else {
            configStatusEl.textContent = 'No OAuth2 JSON uploaded';
            configStatusEl.className = 'oauth-status-text is-missing';
        }
        const authStatusEl = document.querySelector('#setting-oauth-auth-status');
        const authBtn = document.querySelector('#setting-oauth-authorize-btn');
        if (profile.hasOAuthToken) {
            authStatusEl.textContent = `Authorized as ${profile.oauthAuthorizedEmail || profile.email || 'Google account'}`;
            authStatusEl.className = 'oauth-status-text is-ok';
            authBtn.textContent = 'Re-authorize';
        } else {
            authStatusEl.textContent = 'Not authorized yet';
            authStatusEl.className = 'oauth-status-text is-missing';
            authBtn.textContent = 'Authorize Google';
        }
        authBtn.disabled = !(profile.hasOAuthConfig && profile.oauthClientId);
        document.querySelector('#test-smtp').textContent = profile.oauthTransport === 'nodemailer-oauth2' ? 'Test OAuth2' : 'Test API';
    } else {
        const hostInput = document.querySelector('#setting-host');
        const portInput = document.querySelector('#setting-port');
        const secureSelect = document.querySelector('#setting-secure');
        hostInput.value = profile.host || '';
        hostInput.readOnly = !isCustom;
        portInput.value = String(profile.port || 587);
        portInput.readOnly = !isCustom;
        secureSelect.value = String(profile.secure === true);
        secureSelect.disabled = !isCustom;
        document.querySelector('#setting-username').value = profile.username || profile.email || '';
        const pwdInput = document.querySelector('#setting-password');
        pwdInput.value = profile.password || '';
        pwdInput.placeholder = profile.hasPassword ? 'Saved (leave blank to keep)' : 'App password or SMTP secret';
        document.querySelector('#test-smtp').textContent = 'Test SMTP';
    }
    document.querySelector('#setting-profile-enabled').checked = profile.enabled !== false && profile.disabled !== true;

    updateSmtpLimitHighlightAndBanner(profile);
}

function renderSmtpProfileList({ preserveEditorInputs = false } = {}) {
    const draft = state.settingsDraft;
    if (!draft) return;
    const caption = draft.autoConfig === 'custom'
        ? 'Custom SMTP servers (add one or more custom SMTP accounts)'
        : (draft.autoConfig === 'gmail-oauth'
            ? 'Gmail OAuth2 accounts (send via Gmail REST API or Nodemailer OAuth2)'
            : (draft.autoConfig === 'all'
                ? 'All enabled SMTP & Gmail OAuth2 accounts send serially to each opted-in recipient'
                : 'Free SMTP presets: Gmail, Yahoo & Hotmail (add extra accounts anytime)'));
    document.querySelector('#smtp-mode-caption').textContent = caption;

    const visible = draft.smtpProfiles.filter((p) => draft.autoConfig === 'all' || p.kind === draft.autoConfig);
    if (visible.length > 0 && !visible.some((p) => p.id === draft.activeProfileId)) {
        draft.activeProfileId = visible[0].id;
    }

    const listEl = document.querySelector('#setting-profile-list');
    listEl.innerHTML = visible.map((profile) => {
        const isActive = profile.id === draft.activeProfileId;
        const hasCreds = profileHasCredentials(profile);
        const usage = profile.usage || {};
        const hourlySent = usage.hourlySent || 0;
        const dailySent = usage.dailySent || 0;
        const hourlyLimit = Math.max(0, Math.floor(Number(profile.hourlyLimit) || 0));
        const dailyLimit = Math.max(0, Math.floor(Number(profile.dailyLimit) || 0));
        const hourlyReached = hourlyLimit > 0 && hourlySent >= hourlyLimit;
        const dailyReached = dailyLimit > 0 && dailySent >= dailyLimit;
        const limitReached = hourlyReached || dailyReached;
        const dotClass = profile.disabled || limitReached
            ? 'is-disabled'
            : (profile.enabled !== false && hasCreds ? 'is-ready' : '');
        const statusText = profile.disabled
            ? 'Auto-disabled'
            : (profile.enabled === false
                ? 'Disabled'
                : (!hasCreds
                    ? (profile.kind === 'gmail-oauth' ? 'Needs OAuth setup' : 'Needs credentials')
                    : (dailyReached && hourlyReached
                        ? 'Hourly & Daily limit reached'
                        : (dailyReached ? 'Daily limit reached' : (hourlyReached ? 'Hourly limit reached' : 'Ready')))));
        const hrText = `${hourlySent}/${hourlyLimit > 0 ? hourlyLimit : '∞'}`;
        const dayText = `${dailySent}/${dailyLimit > 0 ? dailyLimit : '∞'}`;
        const subText = profile.kind === 'gmail-oauth'
            ? `${profile.oauthTransport === 'nodemailer-oauth2' ? 'Nodemailer OAuth2' : 'Gmail REST API'} · ${profile.email || profile.oauthAuthorizedEmail || 'Not authorized'}`
            : (profile.email || profile.host || 'Not configured');
        return `<button type="button" class="smtp-profile-card ${isActive ? 'active' : ''}" data-smtp-profile="${escapeHtml(profile.id)}" role="option" aria-selected="${String(isActive)}">
            <div class="smtp-profile-card-top">
                <span class="smtp-profile-card-name">${escapeHtml(profile.label || profile.host || 'Sender Account')}</span>
                <span class="smtp-status-dot ${dotClass}" title="${escapeHtml(statusText)}"></span>
            </div>
            <div class="smtp-profile-card-sub">${escapeHtml(subText)}</div>
            <div class="smtp-profile-card-meta">
                <span class="${limitReached || profile.disabled ? 'usage-hit-red' : ''}">${escapeHtml(statusText)}</span>
                <span>·</span>
                <span class="smtp-profile-usage"><span class="${hourlyReached ? 'usage-hit-red' : ''}">Hr ${hrText}</span> · <span class="${dailyReached ? 'usage-hit-red' : ''}">Day ${dayText}</span></span>
            </div>
        </button>`;
    }).join('');

    updateConnectionCountDisplay();
    if (preserveEditorInputs) {
        updateSmtpLimitHighlightAndBanner(activeDraftProfile());
    } else {
        renderSmtpProfileEditor();
    }
}

function addSmtpProfile(requestedProvider = null) {
    if (!state.settingsDraft) return;
    syncProfileEditorToDraft();
    const providerKey = requestedProvider || document.querySelector('#setting-add-provider')?.value || 'custom';
    const isCustom = providerKey === 'custom';

    let newProfile;
    if (providerKey === 'gmail-oauth') {
        const count = state.settingsDraft.smtpProfiles.filter((p) => p.kind === 'gmail-oauth').length + 1;
        newProfile = {
            id: `gmail-oauth-${Date.now()}-${Math.random().toString(16).slice(2, 6)}`,
            provider: 'gmail-oauth',
            kind: 'gmail-oauth',
            label: `Gmail OAuth2 ${count}`,
            senderName: '',
            email: '',
            host: 'smtp.gmail.com',
            port: 465,
            secure: true,
            username: '',
            password: '',
            hasPassword: false,
            oauthTransport: 'gmail-api',
            oauthProjectId: '',
            oauthClientId: '',
            oauthAuthUri: 'https://accounts.google.com/o/oauth2/auth',
            oauthTokenUri: 'https://oauth2.googleapis.com/token',
            oauthRedirectUris: ['http://localhost'],
            oauthAuthorizedEmail: '',
            oauthAuthorizedAt: '',
            hasOAuthConfig: false,
            hasOAuthToken: false,
            enabled: true,
            disabled: false
        };
        if (state.settingsDraft.autoConfig === 'free' || state.settingsDraft.autoConfig === 'custom') {
            state.settingsDraft.autoConfig = 'gmail-oauth';
            document.querySelector('#setting-auto-config').value = 'gmail-oauth';
        }
    } else if (isCustom) {
        const count = state.settingsDraft.smtpProfiles.filter((p) => p.kind === 'custom').length + 1;
        newProfile = {
            id: `custom-${Date.now()}-${Math.random().toString(16).slice(2, 6)}`,
            provider: 'custom',
            kind: 'custom',
            label: `Custom SMTP ${count}`,
            senderName: '',
            email: '',
            host: '',
            port: 587,
            secure: false,
            username: '',
            password: '',
            hasPassword: false,
            enabled: true,
            disabled: false
        };
        if (state.settingsDraft.autoConfig === 'free' || state.settingsDraft.autoConfig === 'gmail-oauth') {
            state.settingsDraft.autoConfig = 'custom';
            document.querySelector('#setting-auto-config').value = 'custom';
        }
    } else {
        const tpl = FREE_PROVIDER_TEMPLATES[providerKey] || FREE_PROVIDER_TEMPLATES.gmail;
        const count = state.settingsDraft.smtpProfiles.filter((p) => p.provider === tpl.provider).length + 1;
        newProfile = {
            id: `free-${tpl.provider}-${Date.now()}-${Math.random().toString(16).slice(2, 6)}`,
            provider: tpl.provider,
            kind: 'free',
            label: `${tpl.label} ${count}`,
            senderName: '',
            email: '',
            host: tpl.host,
            port: tpl.port,
            secure: tpl.secure,
            username: '',
            password: '',
            hasPassword: false,
            enabled: true,
            disabled: false
        };
        if (state.settingsDraft.autoConfig === 'custom' || state.settingsDraft.autoConfig === 'gmail-oauth') {
            state.settingsDraft.autoConfig = 'free';
            document.querySelector('#setting-auto-config').value = 'free';
        }
    }

    state.settingsDraft.smtpProfiles.push(newProfile);
    state.settingsDraft.activeProfileId = newProfile.id;
    renderSmtpProfileList();
    document.querySelector('#setting-profile-label').focus();
}

function syncRotateInputState() {
    const mode = document.querySelector('#setting-delivery-mode').value;
    const rotateInput = document.querySelector('#setting-rotate-per-smtp');
    const isRotate = mode === 'rotate' || mode === 'sender-names-rotate';
    rotateInput.disabled = !isRotate;
    rotateInput.closest('.settings-kv-row')?.classList.toggle('is-disabled-row', !isRotate);
    rotateInput.title = isRotate
        ? 'Number of emails sent per SMTP before rotating to the next sender'
        : 'Switch Delivery Mode to a Rotate option to customize rotation interval';

    const campaignMode = document.querySelector('#setting-campaign-mode').value;
    const rotateCampaignInput = document.querySelector('#setting-rotate-per-campaign');
    const isCampaignRotate = campaignMode === 'rotate';
    rotateCampaignInput.disabled = !isCampaignRotate;
    rotateCampaignInput.closest('.settings-kv-row')?.classList.toggle('is-disabled-row', !isCampaignRotate);
    rotateCampaignInput.title = isCampaignRotate
        ? 'Number of emails sent per campaign before rotating to the next campaign'
        : 'Switch Campaign Mode to Rotate to customize campaign rotation interval';
}

function applyLiveSettingsUsageToDraft(freshSettings) {
    if (!freshSettings || !state.settingsDraft) return;
    const byId = new Map((freshSettings.smtpProfiles || []).map((p) => [p.id, p]));
    for (const draftProfile of state.settingsDraft.smtpProfiles) {
        const live = byId.get(draftProfile.id);
        if (!live) continue;
        draftProfile.usage = live.usage;
        draftProfile.disabled = live.disabled;
    }
    if (document.querySelector('#settings-dialog')?.open) {
        syncProfileEditorToDraft();
        renderSmtpProfileList({ preserveEditorInputs: true });
    }
}

let settingsRefreshTimer = null;

async function refreshSettingsStatus() {
    try {
        const fresh = await api.getSettings();
        state.settings = fresh;
        renderSender();
        applyLiveSettingsUsageToDraft(fresh);
    } catch (_err) {
        // Ignore transient background refresh failures while modal closes.
    }
}

function stopSettingsRefreshTimer() {
    if (settingsRefreshTimer) {
        clearInterval(settingsRefreshTimer);
        settingsRefreshTimer = null;
    }
}

function openSettings() {
    state.settingsDraft = defaultSmtpDraftFromSettings(state.settings);
    const draft = state.settingsDraft;

    switchSettingsTab('general');
    document.querySelector('#setting-auto-config').value = draft.autoConfig;
    document.querySelector('#setting-delivery-mode').value = draft.deliveryMode;
    document.querySelector('#setting-campaign-mode').value = draft.campaignSendingMode || 'serial';
    document.querySelector('#setting-wait-seconds').value = String(draft.waitBeforeSending);
    document.querySelector('#setting-retry-count').value = String(draft.retryOnError);
    document.querySelector('#setting-rotate-per-smtp').value = String(draft.rotatePerSmtp);
    document.querySelector('#setting-rotate-per-campaign').value = String(draft.rotatePerCampaign ?? 1);
    syncRotateInputState();
    document.querySelector('#setting-auto-disable').value = String(draft.autoDisableSmtp);
    document.querySelector('#setting-sender-names').value = Array.isArray(draft.senderNames) ? draft.senderNames.join('\n') : '';
    document.querySelector('#setting-rotate-sender-names').checked = draft.rotateSenderNames !== false;

    document.querySelector('#setting-auto-delay-ms').value = String(draft.defaultAutoSettings.delayMs ?? 1000);
    document.querySelector('#setting-auto-max-recipients').value = String(draft.defaultAutoSettings.maxRecipients ?? 0);
    document.querySelector('#setting-auto-stop-failures').value = String(draft.defaultAutoSettings.stopAfterConsecutiveFailures ?? 0);
    document.querySelector('#setting-auto-skip-sent').checked = draft.defaultAutoSettings.skipPreviouslySent === true;
    document.querySelector('#setting-tracking-enabled').checked = draft.trackingEnabled !== false;
    document.querySelector('#setting-tracking-base-url').value = draft.trackingBaseUrl || '';
    document.querySelector('#setting-tracking-server-note').textContent = draft.trackingServerUrl
        ? `Built-in local open-tracking endpoint active at ${draft.trackingServerUrl}/track/open/<id>.gif`
        : 'Local open-tracking server starts automatically with the app.';

    document.querySelector('#setting-filter-company').value = draft.defaultFilterSettings.company || '';
    document.querySelector('#setting-filter-city').value = draft.defaultFilterSettings.city || '';
    document.querySelector('#setting-filter-domains').value = draft.defaultFilterSettings.excludedDomains || '';
    document.querySelector('#setting-filter-emails').value = draft.defaultFilterSettings.excludedEmails || '';

    renderSmtpProfileList();
    document.querySelector('#smtp-result').textContent = '';
    document.querySelector('#smtp-result').classList.remove('error');
    showDialog('settings-dialog');

    void refreshSettingsStatus();
    stopSettingsRefreshTimer();
    settingsRefreshTimer = setInterval(() => {
        if (!document.querySelector('#settings-dialog')?.open) {
            stopSettingsRefreshTimer();
            return;
        }
        void refreshSettingsStatus();
    }, 10000);
}

function settingsFromForm() {
    syncProfileEditorToDraft();
    const draft = state.settingsDraft || defaultSmtpDraftFromSettings(state.settings);
    const selectedAutoConfig = document.querySelector('#setting-auto-config').value;
    const selectedDeliveryMode = document.querySelector('#setting-delivery-mode').value;
    const selectedCampaignMode = document.querySelector('#setting-campaign-mode').value;
    const validModes = ['serial-all', 'rotate', 'sender-names-rotate', 'sender-names-serial'];
    return {
        autoConfig: ['free', 'custom', 'gmail-oauth', 'all'].includes(selectedAutoConfig) ? selectedAutoConfig : 'free',
        deliveryMode: validModes.includes(selectedDeliveryMode) ? selectedDeliveryMode : 'serial-all',
        campaignSendingMode: selectedCampaignMode === 'rotate' ? 'rotate' : 'serial',
        activeProfileId: draft.activeProfileId,
        connections: activeSmtpCount(draft),
        waitBeforeSending: Number(document.querySelector('#setting-wait-seconds').value) || 0,
        retryOnError: Number(document.querySelector('#setting-retry-count').value) || 0,
        rotatePerSmtp: Number(document.querySelector('#setting-rotate-per-smtp').value) || 1,
        rotatePerCampaign: Number(document.querySelector('#setting-rotate-per-campaign').value) || 1,
        autoDisableSmtp: Number(document.querySelector('#setting-auto-disable').value) || 0,
        senderNames: parseSenderNamesInput(document.querySelector('#setting-sender-names').value),
        rotateSenderNames: document.querySelector('#setting-rotate-sender-names').checked,
        trackingEnabled: document.querySelector('#setting-tracking-enabled').checked,
        trackingBaseUrl: document.querySelector('#setting-tracking-base-url').value.trim(),
        smtpProfiles: draft.smtpProfiles,
        defaultAutoSettings: {
            delayMs: Number(document.querySelector('#setting-auto-delay-ms').value),
            maxRecipients: Number(document.querySelector('#setting-auto-max-recipients').value),
            stopAfterConsecutiveFailures: Number(document.querySelector('#setting-auto-stop-failures').value),
            skipPreviouslySent: document.querySelector('#setting-auto-skip-sent').checked
        },
        defaultFilterSettings: {
            company: document.querySelector('#setting-filter-company').value.trim(),
            city: document.querySelector('#setting-filter-city').value.trim(),
            excludedDomains: document.querySelector('#setting-filter-domains').value.trim(),
            excludedEmails: document.querySelector('#setting-filter-emails').value.trim()
        }
    };
}

function normalizeFilterListClient(value) {
    return String(value || '')
        .split(/[\s,;]+/)
        .map((item) => item.trim().toLowerCase())
        .filter(Boolean);
}

function filterCampaignRecipients(campaign, overrideFilter = null) {
    const globalFilter = state.settings?.defaultFilterSettings || {};
    const localFilter = overrideFilter || campaign?.filterSettings || {};
    const category = localFilter.category || campaign?.category || 'All';
    const companyQuery = String(localFilter.company || globalFilter.company || '').trim().toLowerCase();
    const cityQuery = String(localFilter.city || globalFilter.city || '').trim().toLowerCase();
    const combinedDomains = [globalFilter.excludedDomains, localFilter.excludedDomains].filter(Boolean).join(', ');
    const combinedEmails = [globalFilter.excludedEmails, localFilter.excludedEmails].filter(Boolean).join(', ');
    const excludedDomains = new Set(normalizeFilterListClient(combinedDomains).map((d) => d.replace(/^@/, '')));
    const excludedEmails = new Set(normalizeFilterListClient(combinedEmails));

    return state.contacts.filter((contact) => {
        if (contact.consent !== true || contact.status !== 'active') return false;
        if (category !== 'All' && contact.category !== category) return false;
        const email = String(contact.email || '').trim().toLowerCase();
        const domain = email.split('@')[1] || '';
        if (excludedEmails.has(email)) return false;
        if (domain && excludedDomains.has(domain)) return false;
        if (companyQuery && !String(contact.company || '').toLowerCase().includes(companyQuery)) return false;
        if (cityQuery && !String(contact.city || '').toLowerCase().includes(cityQuery)) return false;
        return true;
    });
}

function effectiveCampaignRecipientsClient(campaign) {
    const settingsAuto = state.settings?.defaultAutoSettings || {};
    const auto = { ...settingsAuto, ...(campaign?.autoSettings || {}) };
    let recipients = filterCampaignRecipients(campaign);
    const maxRecipients = Math.max(0, Number(auto.maxRecipients) || 0);
    if (maxRecipients > 0) {
        recipients = recipients.slice(0, maxRecipients);
    }
    return recipients;
}

async function startCampaignById(campaignId) {
    const campaign = state.campaigns.find((entry) => entry.id === campaignId);
    if (!campaign) {
        openCampaign();
        return;
    }
    const recipients = effectiveCampaignRecipientsClient(campaign);
    if (!recipients.length) {
        showMessage('No active, opted-in contacts match this campaign and its filter settings.', true);
        return;
    }
    const sendersCount = Math.max(1, configuredActiveSenders().length);
    const deliveryMode = state.settings?.deliveryMode || 'serial-all';
    const rotateEvery = Math.max(1, Number(state.settings?.rotatePerSmtp ?? 1) || 1);
    const globalNames = Array.isArray(state.settings?.senderNames) ? state.settings.senderNames : [];
    const expandNamesCount = (state.settings?.rotateSenderNames === true && globalNames.length > 0) ? globalNames.length : 1;

    let totalEmails = recipients.length * sendersCount;
    let promptText = `Send “${campaign.subject}” to ${recipients.length} opted-in contact${recipients.length === 1 ? '' : 's'}?`;
    if (deliveryMode === 'sender-names-rotate') {
        totalEmails = recipients.length * expandNamesCount;
        promptText = `Send “${campaign.subject}” to ${recipients.length} opted-in contact${recipients.length === 1 ? '' : 's'} × ${expandNamesCount} sender name${expandNamesCount === 1 ? '' : 's'} (${totalEmails} emails total, rotating across ${sendersCount} active SMTP${sendersCount === 1 ? '' : 's'})?`;
    } else if (deliveryMode === 'sender-names-serial') {
        totalEmails = recipients.length * sendersCount * expandNamesCount;
        promptText = `Send “${campaign.subject}” to ${recipients.length} opted-in contact${recipients.length === 1 ? '' : 's'} × ${sendersCount} SMTP${sendersCount === 1 ? '' : 's'} × ${expandNamesCount} sender name${expandNamesCount === 1 ? '' : 's'} (${totalEmails} emails total)?`;
    } else if (sendersCount > 1) {
        totalEmails = deliveryMode === 'rotate' ? recipients.length : recipients.length * sendersCount;
        promptText = deliveryMode === 'rotate'
            ? `Send “${campaign.subject}” to ${recipients.length} opted-in contact${recipients.length === 1 ? '' : 's'} (rotating across ${sendersCount} active senders every ${rotateEvery} email${rotateEvery === 1 ? '' : 's'})?`
            : `Send “${campaign.subject}” to ${recipients.length} opted-in contact${recipients.length === 1 ? '' : 's'} from ${sendersCount} active senders serially (${totalEmails} emails total)?`;
    }
    const confirmed = window.confirm(promptText);
    if (!confirmed) return;
    try {
        await api.startCampaign(campaign.id);
        showMessage('Campaign started.');
    } catch (error) {
        displayError(error);
        if (error.message.includes('SMTP')) openSettings();
    }
}

async function reorderCampaignList(orderedIds, sortMode = 'custom', feedback = 'Campaign sending order updated.') {
    if (state.campaigns.some((c) => c.status === 'sending')) {
        showMessage('Stop the running campaign before reordering campaigns.', true);
        return;
    }
    try {
        state.campaignSortMode = sortMode;
        state.campaigns = await api.reorderCampaigns(orderedIds);
        renderCampaigns();
        if (feedback) showMessage(feedback);
    } catch (error) {
        displayError(error);
    }
}

async function moveCampaignByDirection(campaignId, direction) {
    const ids = state.campaigns.map((c) => c.id);
    const idx = ids.indexOf(campaignId);
    if (idx < 0) return;
    let target = idx;
    if (direction === 'up') target = Math.max(0, idx - 1);
    else if (direction === 'down') target = Math.min(ids.length - 1, idx + 1);
    else if (direction === 'top') target = 0;
    else if (direction === 'bottom') target = ids.length - 1;
    if (target === idx) return;
    const [moved] = ids.splice(idx, 1);
    ids.splice(target, 0, moved);
    await reorderCampaignList(ids, 'custom', 'Campaign sending order updated.');
}

async function startCampaignBatch(campaignIds) {
    const wanted = new Set(Array.isArray(campaignIds) ? campaignIds : [campaignIds]);
    const selected = state.campaigns.filter((entry) => wanted.has(entry.id));
    if (selected.length === 0) {
        openCampaign();
        return;
    }
    if (selected.length === 1) {
        await startCampaignById(selected[0].id);
        return;
    }
    const mode = state.settings?.campaignSendingMode === 'rotate' ? 'rotate' : 'serial';
    const rotatePerCampaign = Math.max(1, Number(state.settings?.rotatePerCampaign ?? 1) || 1);
    const modeLabel = mode === 'rotate'
        ? `rotating across campaigns every ${rotatePerCampaign} email${rotatePerCampaign === 1 ? '' : 's'}`
        : 'serially (one campaign after another)';
    const promptText = `Send ${selected.length} selected campaigns in configured order (${modeLabel})?\n\n${selected.map((c, i) => `${i + 1}. ${c.subject || 'Untitled'}`).join('\n')}`;
    if (!window.confirm(promptText)) return;
    try {
        await api.startCampaigns(selected.map((c) => c.id));
        showMessage(`Started ${selected.length} campaigns (${mode === 'rotate' ? 'Rotate' : 'Serial'}).`);
    } catch (error) {
        displayError(error);
        if (error.message.includes('SMTP')) openSettings();
    }
}

async function startSelectedCampaign() {
    if (state.checkedCampaignIds.size > 0) {
        const orderedCheckedIds = state.campaigns
            .filter((entry) => state.checkedCampaignIds.has(entry.id))
            .map((entry) => entry.id);
        await startCampaignBatch(orderedCheckedIds);
        return;
    }
    if (!state.selectedCampaignId) {
        openCampaign();
        return;
    }
    await startCampaignById(state.selectedCampaignId);
}

async function handleGlobalClick(event) {
    const action = event.target.closest('[data-action]')?.dataset.action;
    if (action) {
        try {
            if (action === 'new-contact') openContact();
            if (action === 'import') openImportModal();
            if (action === 'toggle-consent-all') {
                if (state.contacts.length === 0) return;
                const allOptedIn = state.contacts.every((c) => c.consent === true);
                const nextConsent = !allOptedIn;
                const prompt = nextConsent
                    ? `Grant opt-in permission to all ${state.contacts.length} contacts in the address book?`
                    : `Opt out all ${state.contacts.length} contacts in the address book?`;
                if (!window.confirm(prompt)) return;
                state.contacts = await api.setAllContactsConsent(nextConsent);
                renderAll();
                showMessage(nextConsent
                    ? `All ${state.contacts.length} contacts marked as opted in.`
                    : `All ${state.contacts.length} contacts opted out.`);
            }
            if (action === 'remove-all-contacts') {
                if (state.contacts.length === 0) return;
                if (!window.confirm(`Remove all ${state.contacts.length} contacts from the address book? This cannot be undone.`)) return;
                state.contacts = await api.deleteAllContacts();
                renderAll();
                showMessage('All contacts removed from the address book.');
            }
            if (action === 'compose') openCampaign();
            if (action === 'start') await startSelectedCampaign();
            if (action === 'stop') {
                await api.stopCampaign();
                showMessage('Stopping after the current message…');
            }
            if (action === 'license') await openLicenseManager();
            if (action === 'settings') openSettings();
            if (action === 'dashboard') await openDashboard();
            if (action === 'menu-file') showMessage('Use the toolbar to manage contacts and campaigns.');
            if (action === 'menu-edit') document.querySelector('#contact-search').focus();
            if (action === 'menu-tools') openSettings();
            if (action === 'menu-help') showMessage('ZenMailer stores contacts and campaigns on this device.');
        } catch (error) {
            displayError(error);
        }
    }

    const closeId = event.target.closest('[data-close]')?.dataset.close;
    if (closeId) hideDialog(closeId);

    const contactTab = event.target.closest('[data-contact-tab]')?.dataset.contactTab;
    if (contactTab) switchContactTab(contactTab);

    if (!event.target.closest('#campaign-context-menu')) closeCampaignContextMenu();
    if (!event.target.closest('.um-gear-wrap')) closeGearPopover();
    if (!event.target.closest('.compose-menu-group') && !event.target.closest('.compose-split-wrap') && !event.target.closest('#compose-tip-template-btn')) {
        closeComposeMenus();
    }

    const previewAttachIdx = event.target.closest('[data-preview-attachment]')?.dataset.previewAttachment;
    if (previewAttachIdx !== undefined) {
        const file = state.composeDraft.attachments[Number(previewAttachIdx)];
        if (file) void openAttachmentPreview(file);
    }

    const removeAttachIdx = event.target.closest('[data-remove-attachment]')?.dataset.removeAttachment;
    if (removeAttachIdx !== undefined) {
        state.composeDraft.attachments.splice(Number(removeAttachIdx), 1);
        renderComposeAttachments();
    }

    const category = event.target.closest('[data-category]')?.dataset.category;
    if (category) {
        state.activeCategory = category;
        renderContacts();
    }

    const deleteId = event.target.closest('[data-delete-contact]')?.dataset.deleteContact;
    if (deleteId) {
        const contact = state.contacts.find((entry) => entry.id === deleteId);
        if (contact && window.confirm(`Delete ${contact.email} from the address book?`)) {
            try {
                state.contacts = await api.deleteContact(deleteId);
                renderAll();
                showMessage('Contact deleted.');
            } catch (error) { displayError(error); }
        }
    }

    const contactRow = event.target.closest('[data-contact-id]');
    if (contactRow && !event.target.closest('button')) {
        const contact = state.contacts.find((entry) => entry.id === contactRow.dataset.contactId);
        if (contact) openContact(contact);
    }

    const pillCampaignId = event.target.closest('[data-campaign-pill]')?.dataset.campaignPill;
    if (pillCampaignId) {
        selectCampaignRow(pillCampaignId);
        openBulkAttachModal(pillCampaignId);
        return;
    }

    const moveBtn = event.target.closest('[data-move-campaign]');
    if (moveBtn) {
        await moveCampaignByDirection(moveBtn.dataset.moveCampaign, moveBtn.dataset.moveDir);
        return;
    }

    const checkCampaignId = event.target.closest('[data-check-campaign]')?.dataset.checkCampaign;
    if (checkCampaignId) {
        if (event.target.checked) state.checkedCampaignIds.add(checkCampaignId);
        else state.checkedCampaignIds.delete(checkCampaignId);
        syncCampaignBatchUi();
        return;
    }

    const campaignRow = event.target.closest('[data-campaign-id]');
    if (campaignRow) {
        selectCampaignRow(campaignRow.dataset.campaignId);
    }
}
document.addEventListener('click', handleGlobalClick);

document.querySelector('#contact-search').addEventListener('input', renderContacts);
document.querySelector('#campaign-category').addEventListener('change', updateEligibleCount);

document.querySelector('#contact-subscribed-enabled').addEventListener('change', (event) => {
    const enabled = event.target.checked;
    if (enabled && !document.querySelector('#contact-subscribed-on').value) {
        document.querySelector('#contact-subscribed-on').value = nowLocalDateTimeInput();
    }
    syncDateControl('#contact-subscribed-enabled', '#contact-subscribed-on');
});

document.querySelector('#contact-birthday-enabled').addEventListener('change', (event) => {
    if (event.target.checked && !document.querySelector('#contact-birthday').value) {
        document.querySelector('#contact-birthday').value = todayLocalDateInput();
    }
    syncDateControl('#contact-birthday-enabled', '#contact-birthday');
});

document.querySelector('#contact-gear-btn').addEventListener('click', (event) => {
    event.stopPropagation();
    const popover = document.querySelector('#contact-gear-popover');
    const willOpen = popover.hidden;
    popover.hidden = !willOpen;
    event.currentTarget.setAttribute('aria-expanded', String(willOpen));
});

document.querySelector('#gear-remove-contact-btn').addEventListener('click', async () => {
    const id = document.querySelector('#contact-id').value;
    if (!id) return;
    const contact = state.contacts.find((entry) => entry.id === id);
    if (!contact) return;
    closeGearPopover();
    if (!window.confirm(`Remove ${contact.email} from the address book?`)) return;
    try {
        state.contacts = await api.deleteContact(id);
        hideDialog('contact-dialog');
        renderAll();
        showMessage('Contact removed.');
    } catch (error) {
        showContactFormError(error.message || 'Could not remove contact.');
        displayError(error);
    }
});

document.querySelector('#conv-add-btn').addEventListener('click', () => {
    const direction = document.querySelector('#conv-direction').value;
    const subjectInput = document.querySelector('#conv-subject');
    const messageInput = document.querySelector('#conv-message');
    const subject = subjectInput.value.trim();
    const message = messageInput.value.trim();
    if (!subject && !message) return;

    state.contactDraft.conversations.unshift({
        id: `${Date.now()}-${Math.random().toString(16).slice(2, 7)}`,
        timestamp: new Date().toISOString(),
        direction,
        subject: subject || (direction === 'inbound' ? 'Inbound reply' : 'Note'),
        message
    });
    subjectInput.value = '';
    messageInput.value = '';
    renderContactConversation();
});

document.querySelector('#contact-email').addEventListener('input', clearContactFormError);

document.querySelector('#contact-form').addEventListener('submit', async (event) => {
    event.preventDefault();
    clearContactFormError();

    const email = document.querySelector('#contact-email').value.trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        switchContactTab('basic');
        showContactFormError('Enter a valid email address.');
        document.querySelector('#contact-email').focus();
        return;
    }

    const id = document.querySelector('#contact-id').value || undefined;
    const existing = id ? state.contacts.find((entry) => entry.id === id) : null;
    const subscribedEnabled = document.querySelector('#contact-subscribed-enabled').checked;
    const birthdayEnabled = document.querySelector('#contact-birthday-enabled').checked;
    const consent = subscribedEnabled
        ? true
        : (existing?.subscribedEnabled ? false : existing?.consent === true);

    const contactCategory = document.querySelector('#contact-category').value.trim() || 'General';
    if (contactCategory.toLowerCase() === 'all') {
        showContactFormError('"All" is reserved. Enter a category name such as General, VIP, or Leads.');
        document.querySelector('#contact-category').focus();
        return;
    }

    try {
        state.contacts = await api.saveContact({
            id,
            email,
            firstName: document.querySelector('#contact-first').value,
            lastName: document.querySelector('#contact-last').value,
            phone: document.querySelector('#contact-phone').value,
            address: document.querySelector('#contact-address').value,
            city: document.querySelector('#contact-city').value,
            company: document.querySelector('#contact-company').value,
            website: document.querySelector('#contact-website').value,
            fax: document.querySelector('#contact-fax').value,
            subscribedEnabled,
            subscribedOn: subscribedEnabled ? document.querySelector('#contact-subscribed-on').value : '',
            birthdayEnabled,
            birthday: birthdayEnabled ? document.querySelector('#contact-birthday').value : '',
            facebook: document.querySelector('#contact-facebook').value,
            yahoo: document.querySelector('#contact-yahoo').value,
            skype: document.querySelector('#contact-skype').value,
            msn: document.querySelector('#contact-msn').value,
            note: document.querySelector('#contact-note').value,
            category: contactCategory,
            consent,
            status: existing?.status || 'active',
            customFields: state.contactDraft.customFields,
            conversations: state.contactDraft.conversations
        });
        if (!state.categories.some((name) => name.toLowerCase() === contactCategory.toLowerCase())) {
            state.categories = [...state.categories, contactCategory];
        }
        hideDialog('contact-dialog');
        renderAll();
        showMessage('Contact saved.');
    } catch (error) {
        showContactFormError(error.message || 'Could not save contact.');
        displayError(error);
    }
});

const importFieldOptions = [
    ['ignore', 'Ignore'],
    ['email', 'Email'],
    ['firstName', 'First Name'],
    ['lastName', 'Last Name'],
    ['fullName', 'Full Name'],
    ['phone', 'Phone'],
    ['address', 'Address'],
    ['city', 'City'],
    ['company', 'Company'],
    ['website', 'Website'],
    ['fax', 'Fax'],
    ['subscribedOn', 'Subscribed on'],
    ['birthday', 'Birthday'],
    ['facebook', 'Facebook'],
    ['yahoo', 'Yahoo'],
    ['skype', 'Skype'],
    ['msn', 'MSN'],
    ['note', 'Note'],
    ['category', 'Category'],
    ['consent', 'Consent'],
    ['status', 'Status']
];

function showImportError(message) {
    const box = document.querySelector('#import-form-error');
    box.textContent = message;
    box.hidden = false;
}

function clearImportError() {
    const box = document.querySelector('#import-form-error');
    box.textContent = '';
    box.hidden = true;
}

function showImportStep(step) {
    const isStep2 = step === 2;
    document.querySelector('#import-dialog').classList.toggle('is-step-2', isStep2);
    document.querySelector('#import-step-1').hidden = isStep2;
    document.querySelector('#import-step-2').hidden = !isStep2;
    const importEntry = desktopPopupWindows.get('import-dialog');
    if (importEntry?.win && !importEntry.win.closed) {
        try {
            importEntry.win.resizeTo(isStep2 ? 840 : 480, isStep2 ? 620 : 370);
        } catch (_err) {}
    }
}

function openImportModal() {
    clearImportError();
    state.importDraft = {
        source: 'excel',
        fileName: '',
        sheets: [],
        activeSheetIndex: 0,
        rawText: '',
        delimiter: 'auto',
        rows: [],
        hasHeader: false,
        mapping: []
    };
    const excelRadio = document.querySelector('input[name="import-source"][value="excel"]');
    if (excelRadio) excelRadio.checked = true;
    document.querySelector('#import-default-consent').checked = false;
    showImportStep(1);
    showDialog('import-dialog');
}

function renderImportPreview() {
    const draft = state.importDraft;
    const rows = draft.rows || [];
    const dataRows = draft.hasHeader ? rows.slice(1) : rows;
    const colCount = rows.reduce((max, row) => Math.max(max, row.length), 0);

    document.querySelector('#import-source-name').textContent = draft.source === 'clipboard'
        ? 'Clipboard'
        : (draft.fileName || 'Import preview');
    document.querySelector('#import-row-summary').textContent = `${dataRows.length} row${dataRows.length === 1 ? '' : 's'}`;

    const sheetWrap = document.querySelector('#import-sheet-wrap');
    const sheetSelect = document.querySelector('#import-sheet-select');
    if (draft.source === 'excel' && draft.sheets.length > 0) {
        sheetWrap.hidden = false;
        sheetSelect.innerHTML = draft.sheets.map((sheet, idx) => `<option value="${idx}" ${idx === draft.activeSheetIndex ? 'selected' : ''}>${escapeHtml(sheet.name)}</option>`).join('');
    } else {
        sheetWrap.hidden = true;
        sheetSelect.innerHTML = '';
    }

    const isTextOrClipboard = draft.source === 'text' || draft.source === 'clipboard';
    document.querySelector('#import-delimiter-wrap').hidden = !isTextOrClipboard;
    if (isTextOrClipboard) {
        document.querySelector('#import-delimiter-select').value = draft.delimiter || 'auto';
    }

    document.querySelector('#import-clipboard-wrap').hidden = draft.source !== 'clipboard';
    document.querySelector('#import-has-header').checked = Boolean(draft.hasHeader);

    const head = document.querySelector('#import-preview-head');
    const body = document.querySelector('#import-preview-body');
    const emptyEl = document.querySelector('#import-preview-empty');

    if (rows.length === 0 || colCount === 0) {
        head.innerHTML = '';
        body.innerHTML = '';
        emptyEl.hidden = false;
        document.querySelector('#import-commit-btn').disabled = true;
        return;
    }

    emptyEl.hidden = true;
    document.querySelector('#import-commit-btn').disabled = false;

    const firstRow = rows[0] || [];
    head.innerHTML = `<tr>${Array.from({ length: colCount }, (_v, colIdx) => {
        const selected = draft.mapping[colIdx] || 'ignore';
        const optionsHtml = importFieldOptions.map(([value, label]) => `<option value="${value}" ${value === selected ? 'selected' : ''}>${escapeHtml(label)}</option>`).join('');
        const hint = draft.hasHeader ? `<span class="import-col-header-hint" title="${escapeHtml(firstRow[colIdx] || '')}">${escapeHtml(firstRow[colIdx] || `Column ${colIdx + 1}`)}</span>` : '';
        return `<th><select class="import-col-select" data-import-col="${colIdx}" aria-label="Column ${colIdx + 1} field">${optionsHtml}</select>${hint}</th>`;
    }).join('')}</tr>`;

    body.innerHTML = dataRows.slice(0, 8).map((row) => `<tr>${Array.from({ length: colCount }, (_v, colIdx) => {
        const val = row[colIdx] || '';
        return `<td title="${escapeHtml(val)}">${escapeHtml(val || '—')}</td>`;
    }).join('')}</tr>`).join('');
}

async function loadClipboardIntoImport() {
    clearImportError();
    const result = await api.readClipboardImport();
    state.importDraft = {
        source: 'clipboard',
        fileName: 'Clipboard',
        sheets: [],
        activeSheetIndex: 0,
        rawText: result.rawText || '',
        delimiter: result.delimiter || 'auto',
        rows: result.rows || [],
        hasHeader: Boolean(result.hasHeader),
        mapping: result.mapping || []
    };
    document.querySelector('#import-clipboard-text').value = state.importDraft.rawText;
    showImportStep(2);
    renderImportPreview();
}

async function advanceImportStep() {
    clearImportError();
    const source = document.querySelector('input[name="import-source"]:checked')?.value || 'excel';
    try {
        if (source === 'excel') {
            const result = await api.pickExcelImport();
            if (result.cancelled) return;
            const firstSheet = result.sheets[0] || { name: 'Sheet 1', rows: [], hasHeader: false, mapping: [] };
            state.importDraft = {
                source: 'excel',
                fileName: result.fileName || '',
                sheets: result.sheets || [],
                activeSheetIndex: 0,
                rawText: '',
                delimiter: 'auto',
                rows: firstSheet.rows || [],
                hasHeader: Boolean(firstSheet.hasHeader),
                mapping: [...(firstSheet.mapping || [])]
            };
            showImportStep(2);
            renderImportPreview();
            return;
        }
        if (source === 'text') {
            const result = await api.pickTextImport();
            if (result.cancelled) return;
            state.importDraft = {
                source: 'text',
                fileName: result.fileName || '',
                sheets: [],
                activeSheetIndex: 0,
                rawText: result.rawText || '',
                delimiter: result.delimiter || 'auto',
                rows: result.rows || [],
                hasHeader: Boolean(result.hasHeader),
                mapping: [...(result.mapping || [])]
            };
            showImportStep(2);
            renderImportPreview();
            return;
        }
        await loadClipboardIntoImport();
    } catch (error) {
        showImportError(error.message || 'Could not read import data.');
    }
}

document.querySelector('#import-next-btn').addEventListener('click', advanceImportStep);

document.querySelector('#import-back-btn').addEventListener('click', () => {
    clearImportError();
    showImportStep(1);
});

document.querySelector('#import-sheet-select').addEventListener('change', (event) => {
    const idx = Number(event.target.value) || 0;
    const sheet = state.importDraft.sheets[idx];
    if (!sheet) return;
    state.importDraft.activeSheetIndex = idx;
    state.importDraft.rows = sheet.rows || [];
    state.importDraft.hasHeader = Boolean(sheet.hasHeader);
    state.importDraft.mapping = [...(sheet.mapping || [])];
    renderImportPreview();
});

async function reparseCurrentImportText() {
    clearImportError();
    const text = state.importDraft.source === 'clipboard'
        ? document.querySelector('#import-clipboard-text').value
        : state.importDraft.rawText;
    const delimiter = document.querySelector('#import-delimiter-select').value || 'auto';
    const result = await api.reparseTextImport({ text, delimiter });
    state.importDraft.rawText = text;
    state.importDraft.delimiter = delimiter;
    state.importDraft.rows = result.rows || [];
    state.importDraft.hasHeader = Boolean(result.hasHeader);
    state.importDraft.mapping = [...(result.mapping || [])];
    renderImportPreview();
}

document.querySelector('#import-delimiter-select').addEventListener('change', () => {
    void reparseCurrentImportText();
});

document.querySelector('#import-clipboard-text').addEventListener('input', () => {
    void reparseCurrentImportText();
});

document.querySelector('#import-has-header').addEventListener('change', (event) => {
    state.importDraft.hasHeader = event.target.checked;
    renderImportPreview();
});

document.querySelector('#import-preview-head').addEventListener('change', (event) => {
    const colAttr = event.target.dataset.importCol;
    if (colAttr === undefined) return;
    state.importDraft.mapping[Number(colAttr)] = event.target.value;
    clearImportError();
});

document.querySelector('#import-form').addEventListener('submit', async (event) => {
    event.preventDefault();
    clearImportError();

    if (document.querySelector('#import-step-2').hidden) {
        await advanceImportStep();
        return;
    }

    try {
        const defaultCategory = state.activeCategory !== 'All' ? state.activeCategory : 'General';
        const result = await api.commitImport({
            rows: state.importDraft.rows,
            mapping: state.importDraft.mapping,
            hasHeader: state.importDraft.hasHeader,
            defaultCategory,
            defaultConsent: document.querySelector('#import-default-consent').checked
        });
        state.contacts = result.contacts;
        if (Array.isArray(result.categories)) state.categories = result.categories;
        hideDialog('import-dialog');
        renderAll();
        showMessage(`Imported ${result.imported} contact${result.imported === 1 ? '' : 's'}; ${result.invalid} invalid and ${result.duplicates} duplicate row${result.duplicates === 1 ? '' : 's'} skipped.`);
    } catch (error) {
        showImportError(error.message || 'Could not import contacts.');
    }
});

function handleGlobalPasteKeydown(event) {
    if (!(event.ctrlKey || event.metaKey) || event.key.toLowerCase() !== 'v') return;
    const importDialog = document.querySelector('#import-dialog');
    if (importDialog.open && !document.querySelector('#import-step-1').hidden) {
        event.preventDefault();
        const clipRadio = document.querySelector('input[name="import-source"][value="clipboard"]');
        if (clipRadio) clipRadio.checked = true;
        void loadClipboardIntoImport();
        return;
    }
    const anyDialogOpen = Boolean(document.querySelector('dialog[open]'));
    const activeTag = document.activeElement?.tagName;
    const isEditable = activeTag === 'INPUT' || activeTag === 'TEXTAREA' || activeTag === 'SELECT' || document.activeElement?.isContentEditable;
    if (!anyDialogOpen && !isEditable) {
        event.preventDefault();
        openImportModal();
        const clipRadio = document.querySelector('input[name="import-source"][value="clipboard"]');
        if (clipRadio) clipRadio.checked = true;
        void loadClipboardIntoImport();
    }
}
document.addEventListener('keydown', handleGlobalPasteKeydown);

async function saveComposeCampaign(startImmediately = false) {
    clearComposeError();
    const subject = document.querySelector('#campaign-subject').value.trim();
    const mode = state.composeDraft.mode;
    const designEl = document.querySelector('#compose-design-editor');
    const htmlEl = document.querySelector('#compose-html-editor');
    const textEl = document.querySelector('#compose-text-editor');

    const html = currentComposeHtml();
    const body = mode === 'text'
        ? textEl.value.trim()
        : htmlToPlainTextClient(html);

    const dyn = state.composeDraft.dynamicConfig || {};
    const hasDynSubject = dyn.subjectMode === 'dynamic' && Array.isArray(dyn.rows) && dyn.rows.some((r) => r?.subject);
    const hasDynBody = dyn.bodyMode === 'dynamic' && Array.isArray(dyn.rows) && dyn.rows.some((r) => r?.body);

    if (!subject && !hasDynSubject) {
        showComposeError('Enter a subject (or map a dynamic Subject column) before saving.');
        document.querySelector('#campaign-subject').focus();
        return;
    }
    if (!hasDynBody && ((mode === 'text' && !body) || (mode !== 'text' && !html && !body))) {
        showComposeError('Write a message (or map a dynamic Body column) before saving.');
        if (mode === 'design') designEl.focus();
        else if (mode === 'html') htmlEl.focus();
        else textEl.focus();
        return;
    }

    const invalidAttach = (state.composeDraft.attachments || []).find((a) => a.valid === false);
    if (invalidAttach) {
        showComposeError(`Remove invalid attachment “${invalidAttach.filename}”: ${invalidAttach.error}`);
        return;
    }

    const senderConfig = {
        profileId: document.querySelector('#campaign-sender-profile')?.value || 'auto',
        fromName: document.querySelector('#campaign-sender-name')?.value.trim() || '',
        fromEmail: document.querySelector('#campaign-sender-email')?.value.trim() || '',
        replyTo: document.querySelector('#campaign-reply-to')?.value.trim() || ''
    };
    state.composeDraft.senderConfig = senderConfig;

    try {
        const savedId = state.composeDraft.id || undefined;
        state.campaigns = await api.saveCampaign({
            id: savedId,
            name: document.querySelector('#campaign-name').value,
            category: document.querySelector('#campaign-category').value,
            subject,
            html,
            body,
            mode,
            attachments: state.composeDraft.attachments,
            sequentialAttachmentNames: state.composeDraft.sequentialAttachmentNames !== false,
            senderConfig,
            dynamicConfig: dyn
        });
        state.selectedCampaignId = savedId || state.campaigns[0]?.id || null;
        hideDialog('campaign-dialog');
        renderCampaigns();
        if (startImmediately) {
            await startSelectedCampaign();
        } else {
            showMessage(savedId ? 'Campaign updated.' : 'Campaign added to pending list.');
        }
    } catch (error) {
        showComposeError(error.message || 'Could not save campaign.');
        displayError(error);
    }
}

function closeCampaignContextMenu() {
    const menu = document.querySelector('#campaign-context-menu');
    const submenu = document.querySelector('#ctx-action-submenu');
    const parentBtn = document.querySelector('[data-campaign-ctx="action-parent"]');
    const orderSub = document.querySelector('#ctx-order-submenu');
    const orderBtn = document.querySelector('[data-campaign-ctx="order-parent"]');
    if (menu) menu.hidden = true;
    if (submenu) {
        submenu.hidden = true;
        submenu.classList.remove('open-left');
    }
    if (orderSub) {
        orderSub.hidden = true;
        orderSub.classList.remove('open-left');
    }
    if (parentBtn) parentBtn.setAttribute('aria-expanded', 'false');
    if (orderBtn) orderBtn.setAttribute('aria-expanded', 'false');
    state.contextCampaignId = null;
}

function showSubmenu(submenuEl, parentBtn) {
    const menu = document.querySelector('#campaign-context-menu');
    if (!menu || menu.hidden || !submenuEl) return;
    submenuEl.hidden = false;
    submenuEl.classList.remove('open-left');
    const subRect = submenuEl.getBoundingClientRect();
    if (subRect.right > window.innerWidth - 8) {
        submenuEl.classList.add('open-left');
    }
    if (parentBtn) parentBtn.setAttribute('aria-expanded', 'true');
}

function showActionSubmenu() {
    hideOrderSubmenu();
    showSubmenu(
        document.querySelector('#ctx-action-submenu'),
        document.querySelector('[data-campaign-ctx="action-parent"]')
    );
}

function hideActionSubmenu() {
    const submenu = document.querySelector('#ctx-action-submenu');
    const parentBtn = document.querySelector('[data-campaign-ctx="action-parent"]');
    if (submenu) submenu.hidden = true;
    if (parentBtn) parentBtn.setAttribute('aria-expanded', 'false');
}

function showOrderSubmenu() {
    hideActionSubmenu();
    showSubmenu(
        document.querySelector('#ctx-order-submenu'),
        document.querySelector('[data-campaign-ctx="order-parent"]')
    );
}

function hideOrderSubmenu() {
    const submenu = document.querySelector('#ctx-order-submenu');
    const parentBtn = document.querySelector('[data-campaign-ctx="order-parent"]');
    if (submenu) submenu.hidden = true;
    if (parentBtn) parentBtn.setAttribute('aria-expanded', 'false');
}

function openCampaignContextMenu(campaignId, clientX, clientY) {
    const campaignIndex = state.campaigns.findIndex((entry) => entry.id === campaignId);
    if (campaignIndex < 0) return;
    const campaign = state.campaigns[campaignIndex];
    selectCampaignRow(campaignId);
    state.contextCampaignId = campaignId;

    const menu = document.querySelector('#campaign-context-menu');
    const anySending = state.campaigns.some((entry) => entry.status === 'sending');
    const isSending = campaign.status === 'sending';
    const isFirst = campaignIndex === 0;
    const isLast = campaignIndex === state.campaigns.length - 1;

    menu.querySelector('[data-campaign-ctx="start"]').disabled = anySending;
    menu.querySelector('[data-campaign-ctx="stop"]').disabled = !isSending;
    menu.querySelector('[data-campaign-ctx="restart"]').disabled = isSending;
    menu.querySelector('[data-campaign-ctx="move-top"]').disabled = anySending || isFirst;
    menu.querySelector('[data-campaign-ctx="move-up"]').disabled = anySending || isFirst;
    menu.querySelector('[data-campaign-ctx="move-down"]').disabled = anySending || isLast;
    menu.querySelector('[data-campaign-ctx="move-bottom"]').disabled = anySending || isLast;
    menu.querySelector('[data-campaign-ctx="auto-setting"]').disabled = isSending;
    menu.querySelector('[data-campaign-ctx="filter-settings"]').disabled = isSending;
    menu.querySelector('[data-campaign-ctx="modify"]').disabled = isSending;
    menu.querySelector('[data-campaign-ctx="delete"]').disabled = isSending;

    hideActionSubmenu();
    hideOrderSubmenu();
    menu.hidden = false;
    const rect = menu.getBoundingClientRect();
    const x = Math.max(8, Math.min(clientX, window.innerWidth - rect.width - 8));
    const y = Math.max(8, Math.min(clientY, window.innerHeight - rect.height - 8));
    menu.style.left = `${x}px`;
    menu.style.top = `${y}px`;
}

function renderCampaignReport(campaign) {
    if (!campaign) return;
    document.querySelector('#report-campaign-subject').textContent = campaign.subject || campaign.name || 'Campaign Report';
    const statusEl = document.querySelector('#report-status-pill');
    statusEl.textContent = campaign.status || 'draft';
    statusEl.className = `report-status-pill ${statusClass(campaign.status)}`;

    const categoryLabel = campaign.category === 'All' ? 'All categories' : (campaign.category || 'All categories');
    const timingParts = [`Category: ${categoryLabel}`];
    if (campaign.startedAt) timingParts.push(`Started: ${formatDateTimeCell(campaign.startedAt)}`);
    if (campaign.finishedAt) timingParts.push(`Finished: ${formatDateTimeCell(campaign.finishedAt)}`);
    document.querySelector('#report-meta-details').textContent = timingParts.join(' · ');

    const progress = Math.max(0, Math.min(100, Number(campaign.progress) || 0));
    document.querySelector('#report-total').textContent = String(campaign.total || 0);
    document.querySelector('#report-sent').textContent = String(campaign.sent || 0);
    document.querySelector('#report-opened').textContent = String(campaign.opened || 0);
    document.querySelector('#report-failed').textContent = String(campaign.failed || 0);
    document.querySelector('#report-progress').textContent = `${progress}%`;

    const errBox = document.querySelector('#report-error-banner');
    if (campaign.error) {
        errBox.textContent = campaign.error;
        errBox.hidden = false;
    } else {
        errBox.textContent = '';
        errBox.hidden = true;
    }

    document.querySelectorAll('[data-report-filter]').forEach((btn) => {
        btn.classList.toggle('active', btn.dataset.reportFilter === state.reportFilter);
    });

    const allResults = Array.isArray(campaign.results) ? campaign.results : [];
    const filtered = state.reportFilter === 'all'
        ? allResults
        : (state.reportFilter === 'opened'
            ? allResults.filter((entry) => entry.opened === true)
            : allResults.filter((entry) => entry.status === state.reportFilter));

    const tbody = document.querySelector('#report-results-body');
    const emptyEl = document.querySelector('#report-empty');
    emptyEl.classList.toggle('visible', filtered.length === 0);
    emptyEl.textContent = allResults.length === 0
        ? 'No delivery attempts recorded for this campaign yet.'
        : `No ${state.reportFilter} deliveries in this campaign.`;

    tbody.innerHTML = filtered.map((entry, idx) => {
        const senderLabel = entry.fromName ? `${entry.fromName} <${entry.from || ''}>` : (entry.from || '—');
        const statusText = entry.opened ? `${entry.status} · opened` : entry.status;
        return `<tr>
        <td>${String(idx + 1).padStart(2, '0')}</td>
        <td title="${escapeHtml(senderLabel)}">${escapeHtml(senderLabel)}</td>
        <td class="email-cell" title="${escapeHtml(entry.email)}">${escapeHtml(entry.email)}</td>
        <td class="${entry.status === 'sent' ? 'consent-yes' : 'consent-no'}">${escapeHtml(statusText)}</td>
        <td title="${escapeHtml(entry.error || 'Delivered')}">${escapeHtml(entry.error || (entry.openedAt ? `Opened ${formatDateTimeCell(entry.openedAt)}` : 'Delivered'))}</td>
    </tr>`;
    }).join('');

    document.querySelector('#report-restart-btn').disabled = campaign.status === 'sending';
}

function openCampaignReport(campaign) {
    state.reportCampaignId = campaign.id;
    state.reportFilter = 'all';
    renderCampaignReport(campaign);
    showDialog('campaign-report-dialog');
}

function openCampaignAutoSettings(campaign) {
    const auto = campaign.autoSettings || {};
    document.querySelector('#auto-campaign-id').value = campaign.id;
    document.querySelector('#auto-campaign-subtitle').textContent = campaign.subject || campaign.name || 'Campaign';
    document.querySelector('#auto-delay-ms').value = String(auto.delayMs ?? 1000);
    document.querySelector('#auto-max-recipients').value = String(auto.maxRecipients ?? 0);
    document.querySelector('#auto-stop-failures').value = String(auto.stopAfterConsecutiveFailures ?? 0);
    document.querySelector('#auto-skip-sent').checked = auto.skipPreviouslySent === true;
    showDialog('campaign-auto-dialog');
}

function filterDraftFromModal() {
    return {
        category: document.querySelector('#filter-category').value || 'All',
        company: document.querySelector('#filter-company').value.trim(),
        city: document.querySelector('#filter-city').value.trim(),
        excludedDomains: document.querySelector('#filter-excluded-domains').value.trim(),
        excludedEmails: document.querySelector('#filter-excluded-emails').value.trim()
    };
}

function updateFilterPreviewCount() {
    const id = document.querySelector('#filter-campaign-id').value;
    const campaign = state.campaigns.find((entry) => entry.id === id) || {};
    const matches = filterCampaignRecipients(campaign, filterDraftFromModal());
    document.querySelector('#filter-eligible-preview').textContent = `${matches.length} active opted-in contact${matches.length === 1 ? '' : 's'} match these filters.`;
}

function openCampaignFilterSettings(campaign) {
    const filter = campaign.filterSettings || {};
    const categorySelect = document.querySelector('#filter-category');
    const available = ['All', ...categories()];
    const targetCategory = filter.category || campaign.category || 'All';
    if (targetCategory && !available.includes(targetCategory)) available.push(targetCategory);
    categorySelect.innerHTML = available
        .map((cat) => `<option value="${escapeHtml(cat)}">${cat === 'All' ? 'All categories' : escapeHtml(cat)}</option>`)
        .join('');
    categorySelect.value = targetCategory;

    document.querySelector('#filter-campaign-id').value = campaign.id;
    document.querySelector('#filter-campaign-subtitle').textContent = campaign.subject || campaign.name || 'Campaign';
    document.querySelector('#filter-company').value = filter.company || '';
    document.querySelector('#filter-city').value = filter.city || '';
    document.querySelector('#filter-excluded-domains').value = filter.excludedDomains || '';
    document.querySelector('#filter-excluded-emails').value = filter.excludedEmails || '';
    updateFilterPreviewCount();
    showDialog('campaign-filter-dialog');
}

async function restartCampaignById(campaignId) {
    const campaign = state.campaigns.find((entry) => entry.id === campaignId);
    if (!campaign) return;
    try {
        state.campaigns = await api.restartCampaign(campaign.id);
        renderCampaigns();
        const refreshed = state.campaigns.find((entry) => entry.id === campaign.id);
        if (document.querySelector('#campaign-report-dialog').open && state.reportCampaignId === campaign.id && refreshed) {
            renderCampaignReport(refreshed);
        }
        showMessage('Campaign sending state reset.');
    } catch (error) {
        displayError(error);
    }
}

async function deleteCampaignById(campaignId) {
    const campaign = state.campaigns.find((entry) => entry.id === campaignId);
    if (!campaign) return;
    if (!window.confirm(`Delete campaign “${campaign.subject || campaign.name || 'Untitled'}”?`)) return;
    try {
        state.campaigns = await api.deleteCampaign(campaign.id);
        if (state.selectedCampaignId === campaign.id) {
            state.selectedCampaignId = state.campaigns[0]?.id || null;
        }
        renderCampaigns();
        showMessage('Campaign deleted.');
    } catch (error) {
        displayError(error);
    }
}

document.querySelector('#campaigns-body').addEventListener('contextmenu', (event) => {
    const campaignRow = event.target.closest('[data-campaign-id]');
    if (!campaignRow) return;
    event.preventDefault();
    openCampaignContextMenu(campaignRow.dataset.campaignId, event.clientX, event.clientY);
});

const ctxActionGroup = document.querySelector('#ctx-action-group');
ctxActionGroup.addEventListener('mouseenter', showActionSubmenu);
ctxActionGroup.addEventListener('mouseleave', hideActionSubmenu);

const ctxOrderGroup = document.querySelector('#ctx-order-group');
ctxOrderGroup.addEventListener('mouseenter', showOrderSubmenu);
ctxOrderGroup.addEventListener('mouseleave', hideOrderSubmenu);

document.querySelector('#campaign-context-menu').addEventListener('click', async (event) => {
    const item = event.target.closest('[data-campaign-ctx]');
    if (!item || item.disabled) return;
    const action = item.dataset.campaignCtx;
    if (action === 'action-parent') {
        event.stopPropagation();
        const submenu = document.querySelector('#ctx-action-submenu');
        if (submenu.hidden) showActionSubmenu();
        else hideActionSubmenu();
        return;
    }
    if (action === 'order-parent') {
        event.stopPropagation();
        const submenu = document.querySelector('#ctx-order-submenu');
        if (submenu.hidden) showOrderSubmenu();
        else hideOrderSubmenu();
        return;
    }

    const campaignId = state.contextCampaignId;
    closeCampaignContextMenu();
    if (!campaignId) return;
    const campaign = state.campaigns.find((entry) => entry.id === campaignId);
    if (!campaign) return;

    if (action === 'view-report') openCampaignReport(campaign);
    else if (action === 'start') await startCampaignById(campaign.id);
    else if (action === 'stop') {
        await api.stopCampaign();
        showMessage('Stopping after the current message…');
    } else if (action === 'restart') await restartCampaignById(campaign.id);
    else if (action === 'move-top') await moveCampaignByDirection(campaign.id, 'top');
    else if (action === 'move-up') await moveCampaignByDirection(campaign.id, 'up');
    else if (action === 'move-down') await moveCampaignByDirection(campaign.id, 'down');
    else if (action === 'move-bottom') await moveCampaignByDirection(campaign.id, 'bottom');
    else if (action === 'auto-setting') openCampaignAutoSettings(campaign);
    else if (action === 'filter-settings') openCampaignFilterSettings(campaign);
    else if (action === 'modify') openCampaign(campaign);
    else if (action === 'delete') await deleteCampaignById(campaign.id);
});

document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') closeCampaignContextMenu();
});
window.addEventListener('resize', closeCampaignContextMenu);
document.querySelector('.campaign-scroll')?.addEventListener('scroll', closeCampaignContextMenu);

document.querySelectorAll('[data-report-filter]').forEach((btn) => {
    btn.addEventListener('click', () => {
        state.reportFilter = btn.dataset.reportFilter || 'all';
        const campaign = state.campaigns.find((entry) => entry.id === state.reportCampaignId);
        if (campaign) renderCampaignReport(campaign);
    });
});

document.querySelector('#report-restart-btn').addEventListener('click', async () => {
    if (!state.reportCampaignId) return;
    await restartCampaignById(state.reportCampaignId);
});

document.querySelector('#campaign-auto-form').addEventListener('submit', async (event) => {
    event.preventDefault();
    const id = document.querySelector('#auto-campaign-id').value;
    try {
        state.campaigns = await api.updateCampaignSettings({
            id,
            autoSettings: {
                delayMs: Number(document.querySelector('#auto-delay-ms').value),
                maxRecipients: Number(document.querySelector('#auto-max-recipients').value),
                stopAfterConsecutiveFailures: Number(document.querySelector('#auto-stop-failures').value),
                skipPreviouslySent: document.querySelector('#auto-skip-sent').checked
            }
        });
        hideDialog('campaign-auto-dialog');
        renderCampaigns();
        showMessage('Automatic settings saved.');
    } catch (error) {
        displayError(error);
    }
});

['#filter-category', '#filter-company', '#filter-city', '#filter-excluded-domains', '#filter-excluded-emails'].forEach((selector) => {
    const el = document.querySelector(selector);
    el?.addEventListener(selector === '#filter-category' ? 'change' : 'input', updateFilterPreviewCount);
});

document.querySelector('#filter-reset-btn').addEventListener('click', () => {
    document.querySelector('#filter-category').value = 'All';
    document.querySelector('#filter-company').value = '';
    document.querySelector('#filter-city').value = '';
    document.querySelector('#filter-excluded-domains').value = '';
    document.querySelector('#filter-excluded-emails').value = '';
    updateFilterPreviewCount();
});

document.querySelector('#campaign-filter-form').addEventListener('submit', async (event) => {
    event.preventDefault();
    const id = document.querySelector('#filter-campaign-id').value;
    try {
        state.campaigns = await api.updateCampaignSettings({
            id,
            filterSettings: filterDraftFromModal()
        });
        hideDialog('campaign-filter-dialog');
        renderCampaigns();
        showMessage('Filter settings saved.');
    } catch (error) {
        displayError(error);
    }
});

document.querySelector('#campaigns-body').addEventListener('dblclick', (event) => {
    if (event.target.closest('button, input')) return;
    const campaignRow = event.target.closest('[data-campaign-id]');
    if (!campaignRow) return;
    const campaign = state.campaigns.find((entry) => entry.id === campaignRow.dataset.campaignId);
    if (!campaign) return;
    if (campaign.status === 'sending') {
        showMessage('Stop the running campaign before editing it.', true);
        return;
    }
    selectCampaignRow(campaign.id);
    openCampaign(campaign);
});

function clearCampaignDragHighlights() {
    elements.campaignsBody.querySelectorAll('tr[data-campaign-id]').forEach((row) => {
        row.classList.remove('is-dragging', 'is-drag-over-above', 'is-drag-over-below');
    });
}

document.querySelector('#campaigns-body').addEventListener('dragstart', (event) => {
    if (state.campaigns.some((c) => c.status === 'sending')) {
        event.preventDefault();
        return;
    }
    const row = event.target.closest('tr[data-campaign-id]');
    if (!row) return;
    state.draggingCampaignId = row.dataset.campaignId;
    row.classList.add('is-dragging');
    if (event.dataTransfer) {
        event.dataTransfer.effectAllowed = 'move';
        event.dataTransfer.setData('text/plain', state.draggingCampaignId);
    }
});

document.querySelector('#campaigns-body').addEventListener('dragover', (event) => {
    if (!state.draggingCampaignId) return;
    const row = event.target.closest('tr[data-campaign-id]');
    if (!row || row.dataset.campaignId === state.draggingCampaignId) return;
    event.preventDefault();
    if (event.dataTransfer) event.dataTransfer.dropEffect = 'move';
    const rect = row.getBoundingClientRect();
    const above = event.clientY < rect.top + rect.height / 2;
    clearCampaignDragHighlights();
    elements.campaignsBody.querySelector(`tr[data-campaign-id="${CSS.escape(state.draggingCampaignId)}"]`)?.classList.add('is-dragging');
    row.classList.add(above ? 'is-drag-over-above' : 'is-drag-over-below');
});

document.querySelector('#campaigns-body').addEventListener('dragleave', (event) => {
    const row = event.target.closest('tr[data-campaign-id]');
    if (row && !row.contains(event.relatedTarget)) {
        row.classList.remove('is-drag-over-above', 'is-drag-over-below');
    }
});

document.querySelector('#campaigns-body').addEventListener('drop', async (event) => {
    if (!state.draggingCampaignId) return;
    const targetRow = event.target.closest('tr[data-campaign-id]');
    const sourceId = state.draggingCampaignId;
    state.draggingCampaignId = null;
    const above = targetRow ? targetRow.classList.contains('is-drag-over-above') : false;
    clearCampaignDragHighlights();
    if (!targetRow || targetRow.dataset.campaignId === sourceId) return;
    event.preventDefault();

    const ids = state.campaigns.map((c) => c.id);
    const fromIdx = ids.indexOf(sourceId);
    const toIdx = ids.indexOf(targetRow.dataset.campaignId);
    if (fromIdx < 0 || toIdx < 0) return;

    ids.splice(fromIdx, 1);
    let insertAt = ids.indexOf(targetRow.dataset.campaignId);
    if (!above) insertAt += 1;
    ids.splice(insertAt, 0, sourceId);
    await reorderCampaignList(ids, 'custom', 'Campaign sending order updated.');
});

document.querySelector('#campaigns-body').addEventListener('dragend', () => {
    state.draggingCampaignId = null;
    clearCampaignDragHighlights();
});

document.querySelector('#campaign-sort-select').addEventListener('change', async (event) => {
    const sortBy = event.target.value || 'custom';
    if (sortBy === 'custom') {
        state.campaignSortMode = 'custom';
        return;
    }
    const statusRank = { draft: 0, stopped: 1, failed: 2, finished: 3, sending: 4 };
    const sorted = [...state.campaigns].sort((a, b) => {
        if (sortBy === 'subject-asc') {
            return String(a?.subject || a?.name || '').localeCompare(String(b?.subject || b?.name || ''), undefined, { sensitivity: 'base' });
        }
        if (sortBy === 'subject-desc') {
            return String(b?.subject || b?.name || '').localeCompare(String(a?.subject || a?.name || ''), undefined, { sensitivity: 'base' });
        }
        if (sortBy === 'status') {
            const ra = statusRank[String(a?.status || 'draft').toLowerCase()] ?? 9;
            const rb = statusRank[String(b?.status || 'draft').toLowerCase()] ?? 9;
            if (ra !== rb) return ra - rb;
            return String(a?.subject || '').localeCompare(String(b?.subject || ''), undefined, { sensitivity: 'base' });
        }
        if (sortBy === 'recipients-desc') {
            return (Number(b?.total) || 0) - (Number(a?.total) || 0);
        }
        if (sortBy === 'newest') {
            return Date.parse(b?.updatedAt || b?.createdAt || 0) - Date.parse(a?.updatedAt || a?.createdAt || 0);
        }
        if (sortBy === 'oldest') {
            return Date.parse(a?.updatedAt || a?.createdAt || 0) - Date.parse(b?.updatedAt || b?.createdAt || 0);
        }
        return 0;
    });
    await reorderCampaignList(sorted.map((c) => c.id), sortBy, 'Campaigns sorted and sending sequence saved.');
});

document.querySelector('#compose-maximize-btn').addEventListener('click', () => {
    document.querySelector('#campaign-dialog').classList.toggle('is-maximized');
});

document.querySelectorAll('[data-compose-mode]').forEach((btn) => {
    btn.addEventListener('click', () => {
        switchComposeMode(btn.dataset.composeMode);
    });
});

document.querySelectorAll('[data-compose-menu]').forEach((trigger) => {
    trigger.addEventListener('click', (event) => {
        event.stopPropagation();
        const name = trigger.dataset.composeMenu;
        const dropdown = document.querySelector(`[data-compose-dropdown="${name}"]`);
        const willOpen = dropdown.hidden;
        closeComposeMenus();
        dropdown.hidden = !willOpen;
        trigger.setAttribute('aria-expanded', String(willOpen));
    });
});

document.querySelector('#compose-tip-template-btn').addEventListener('click', (event) => {
    event.stopPropagation();
    const trigger = document.querySelector('[data-compose-menu="template"]');
    const dropdown = document.querySelector('[data-compose-dropdown="template"]');
    closeComposeMenus();
    dropdown.hidden = false;
    trigger.setAttribute('aria-expanded', 'true');
});

document.querySelectorAll('[data-compose-template]').forEach((btn) => {
    btn.addEventListener('click', () => {
        const tpl = composeTemplates[btn.dataset.composeTemplate];
        closeComposeMenus();
        if (!tpl) return;
        const designEl = document.querySelector('#compose-design-editor');
        const htmlEl = document.querySelector('#compose-html-editor');
        const textEl = document.querySelector('#compose-text-editor');
        const subjectEl = document.querySelector('#campaign-subject');

        const cleanHtml = sanitizeEditorHtml(tpl.html);
        htmlEl.value = tpl.html;
        designEl.innerHTML = cleanHtml;
        syncDesignBaseline();
        textEl.value = htmlToPlainTextClient(tpl.html);
        if (!subjectEl.value.trim() && tpl.subject) {
            subjectEl.value = tpl.subject;
        }
        if (state.composeDraft.mode === 'text') {
            switchComposeMode('design');
        }
        clearComposeError();
    });
});

function tableCellFromSelection() {
    const editor = document.querySelector('#compose-design-editor');
    const selection = window.getSelection();
    if (!selection || selection.rangeCount === 0) return null;
    let node = selection.anchorNode;
    if (node && node.nodeType === Node.TEXT_NODE) node = node.parentElement;
    if (!node || !editor.contains(node)) return null;
    return node.closest('td, th');
}

function handleTableAction(action) {
    if (action === 'insert-table') {
        closeComposeInlineBars();
        document.querySelector('#compose-table-popover').hidden = false;
        document.querySelector('#compose-table-rows').focus();
        return;
    }
    const cell = tableCellFromSelection();
    if (!cell) {
        showMessage('Place cursor inside a table cell first.', true);
        return;
    }
    const row = cell.closest('tr');
    const table = cell.closest('table');
    if (!row || !table) return;
    const cellIndex = cell.cellIndex;

    if (action === 'table-add-row') {
        const newRow = row.cloneNode(true);
        newRow.querySelectorAll('td, th').forEach((td) => { td.innerHTML = '&nbsp;'; });
        row.after(newRow);
    } else if (action === 'table-add-col') {
        table.querySelectorAll('tr').forEach((tr) => {
            const newCell = document.createElement(tr.rowIndex === 0 && tr.cells[0]?.tagName === 'TH' ? 'th' : 'td');
            newCell.innerHTML = '&nbsp;';
            const ref = tr.cells[cellIndex];
            if (ref) ref.after(newCell);
            else tr.appendChild(newCell);
        });
    } else if (action === 'table-del-row') {
        if (table.rows.length <= 1) table.remove();
        else row.remove();
    } else if (action === 'table-del-col') {
        if (row.cells.length <= 1) table.remove();
        else {
            table.querySelectorAll('tr').forEach((tr) => {
                if (tr.cells[cellIndex]) tr.cells[cellIndex].remove();
            });
        }
    }
}

document.querySelectorAll('[data-compose-menu-action]').forEach((btn) => {
    btn.addEventListener('click', async () => {
        const action = btn.dataset.composeMenuAction;
        closeComposeMenus();

        if (action === 'new') {
            resetComposeEditor(null);
            document.querySelector('#campaign-subject').focus();
            return;
        }
        if (action === 'save') {
            await saveComposeCampaign(false);
            return;
        }
        if (action === 'open-file') {
            try {
                const res = await api.pickTemplateFile();
                if (res.cancelled) return;
                const designEl = document.querySelector('#compose-design-editor');
                const htmlEl = document.querySelector('#compose-html-editor');
                const textEl = document.querySelector('#compose-text-editor');
                if (res.isHtml) {
                    htmlEl.value = res.content;
                    designEl.innerHTML = sanitizeEditorHtml(res.content);
                    syncDesignBaseline();
                    textEl.value = htmlToPlainTextClient(res.content);
                    switchComposeMode('design');
                } else {
                    textEl.value = res.content;
                    switchComposeMode('text');
                }
                showMessage(`Loaded ${res.fileName}.`);
            } catch (error) {
                showComposeError(error.message || 'Could not load file.');
            }
            return;
        }
        if (action === 'export-file') {
            try {
                const mode = state.composeDraft.mode;
                const content = mode === 'text'
                    ? document.querySelector('#compose-text-editor').value
                    : currentComposeHtml();
                const res = await api.exportCampaignFile({ mode, content });
                if (!res.cancelled) showMessage('Message exported.');
            } catch (error) {
                showComposeError(error.message || 'Could not export message.');
            }
            return;
        }
        if (action === 'find-replace') {
            closeComposeInlineBars();
            document.querySelector('#compose-find-bar').hidden = false;
            document.querySelector('#compose-find-input').focus();
            return;
        }
        if (action.startsWith('table-') || action === 'insert-table') {
            handleTableAction(action);
            return;
        }

        const cmdMap = {
            undo: 'undo',
            redo: 'redo',
            cut: 'cut',
            copy: 'copy',
            paste: 'paste',
            'select-all': 'selectAll',
            'clear-format': 'removeFormat'
        };
        const cmd = cmdMap[action];
        if (!cmd) return;
        if (state.composeDraft.mode === 'design') {
            restoreComposeSelection();
            document.execCommand(cmd, false, null);
            updateComposeToolbarState();
        } else if (state.composeDraft.mode === 'html' && cmd === 'removeFormat') {
            applyHtmlCodeFormatting('removeFormat');
        } else {
            const ta = state.composeDraft.mode === 'html'
                ? document.querySelector('#compose-html-editor')
                : document.querySelector('#compose-text-editor');
            ta.focus();
            if (cmd === 'selectAll') ta.select();
            else if (cmd === 'paste') {
                try {
                    const clip = await api.readClipboardImport();
                    insertTextIntoTextarea(ta, clip.rawText || '');
                } catch (_err) {
                    document.execCommand('paste');
                }
            } else {
                document.execCommand(cmd, false, null);
            }
        }
    });
});

function appendComposeAttachments(files = []) {
    const added = appendUniqueAttachments(state.composeDraft.attachments, files);
    renderComposeAttachments();
    if (added > 0) showMessage(`Attached ${added} file${added === 1 ? '' : 's'} to campaign.`);
}

document.querySelector('#compose-attach-btn').addEventListener('click', async () => {
    try {
        const res = await api.pickAttachments();
        if (res.cancelled) return;
        appendComposeAttachments(res.files || []);
    } catch (error) {
        showComposeError(error.message || 'Could not attach file.');
    }
});

wireAttachmentDropzone(
    document.querySelector('#campaign-attachments-box'),
    appendComposeAttachments,
    showComposeError
);

// --- Bulk Attachment Modal (Campaigns Section) ---
const bulkAttachState = {
    files: []
};

function resolveBulkTargetCampaignIds(mode) {
    if (mode === 'checked') {
        return state.campaigns.filter((c) => state.checkedCampaignIds.has(c.id)).map((c) => c.id);
    }
    if (mode === 'selected') {
        const target = state.campaigns.find((c) => c.id === state.selectedCampaignId);
        return target ? [target.id] : [];
    }
    return state.campaigns.map((c) => c.id);
}

function renderBulkAttachOrderPreview() {
    const previewEl = document.querySelector('#bulk-attach-order-preview');
    const mode = document.querySelector('#bulk-attach-mode')?.value || 'all-to-each';
    const targetMode = document.querySelector('#bulk-attach-target')?.value || 'all';
    const targetIds = resolveBulkTargetCampaignIds(targetMode);
    if (!previewEl || mode !== 'one-per-campaign' || targetIds.length === 0) {
        if (previewEl) previewEl.hidden = true;
        return;
    }
    const replace = document.querySelector('#bulk-attach-replace')?.checked === true;
    const orderedCampaigns = targetIds
        .map((id) => state.campaigns.find((c) => c.id === id))
        .filter(Boolean);
    previewEl.hidden = false;
    previewEl.innerHTML = orderedCampaigns.map((campaign, idx) => {
        const file = bulkAttachState.files[idx] || null;
        let badgeClass = 'is-ok';
        let label = '';
        if (file) {
            if (file.valid === false) {
                badgeClass = 'is-bad';
                label = `Rejected (${file.filename}: ${file.error || 'invalid'})`;
            } else {
                label = file.filename;
            }
        } else if (!replace && Array.isArray(campaign.attachments) && campaign.attachments.length > 0) {
            label = `Keeps existing (${campaign.attachments.length})`;
        } else {
            badgeClass = 'is-bad';
            label = 'No upload';
        }
        return `<div class="bulk-preview-row">
            <span class="bulk-preview-campaign">${idx + 1}. ${escapeHtml(campaign.subject || 'Untitled')}</span>
            <span class="bulk-preview-file ${badgeClass}">${escapeHtml(label)}</span>
        </div>`;
    }).join('');
}

function renderBulkAttachFiles() {
    renderAttachmentChipList(
        document.querySelector('#bulk-attach-box'),
        bulkAttachState.files,
        {
            previewAttr: 'data-preview-bulk-att',
            removeAttr: 'data-remove-bulk-att',
            summaryEl: document.querySelector('#bulk-attach-summary')
        }
    );
    renderBulkAttachOrderPreview();
}

function openBulkAttachModal(forcedCampaignId = null) {
    if (!state.campaigns.length) {
        showMessage('Create a campaign first before adding bulk attachments.', true);
        return;
    }
    const errEl = document.querySelector('#bulk-attach-error');
    errEl.hidden = true;
    errEl.textContent = '';

    const checkedIds = resolveBulkTargetCampaignIds('checked');
    const selectedCampaign = state.campaigns.find((c) => c.id === (forcedCampaignId || state.selectedCampaignId));
    const targetSelect = document.querySelector('#bulk-attach-target');
    const options = [];
    if (checkedIds.length > 0) {
        options.push(`<option value="checked">Checked campaigns (${checkedIds.length})</option>`);
    }
    if (selectedCampaign) {
        options.push(`<option value="selected">Selected campaign: ${escapeHtml(selectedCampaign.subject || 'Untitled')}</option>`);
    }
    options.push(`<option value="all">All campaigns (${state.campaigns.length})</option>`);
    targetSelect.innerHTML = options.join('');
    if (forcedCampaignId && selectedCampaign) {
        targetSelect.value = 'selected';
    } else {
        targetSelect.value = checkedIds.length > 0 ? 'checked' : (selectedCampaign ? 'selected' : 'all');
    }

    const initialIds = resolveBulkTargetCampaignIds(targetSelect.value);
    const defaultMode = initialIds.length > 1 ? 'one-per-campaign' : 'all-to-each';
    const modeSelect = document.querySelector('#bulk-attach-mode');
    modeSelect.value = defaultMode;

    const seedFiles = [];
    let seqDefault = true;
    if (initialIds.length === 1) {
        const c = state.campaigns.find((entry) => entry.id === initialIds[0]);
        if (c) {
            appendUniqueAttachments(seedFiles, c.attachments || []);
            seqDefault = c.sequentialAttachmentNames !== false;
        }
    }
    bulkAttachState.files = seedFiles;
    document.querySelector('#bulk-seq-attachments').checked = seqDefault;
    document.querySelector('#bulk-attach-replace').checked = defaultMode === 'one-per-campaign';
    renderBulkAttachFiles();
    showDialog('bulk-attachment-dialog');
}

document.querySelector('#campaign-bulk-attach-btn').addEventListener('click', () => openBulkAttachModal(null));
document.querySelector('#bulk-attach-target').addEventListener('change', renderBulkAttachOrderPreview);
document.querySelector('#bulk-attach-mode').addEventListener('change', (event) => {
    document.querySelector('#bulk-attach-replace').checked = event.target.value === 'one-per-campaign';
    renderBulkAttachOrderPreview();
});
document.querySelector('#bulk-attach-replace').addEventListener('change', renderBulkAttachOrderPreview);

document.querySelector('#bulk-attach-pick-btn').addEventListener('click', async () => {
    const errEl = document.querySelector('#bulk-attach-error');
    errEl.hidden = true;
    try {
        const res = await api.pickAttachments();
        if (res.cancelled) return;
        appendUniqueAttachments(bulkAttachState.files, res.files || []);
        renderBulkAttachFiles();
    } catch (error) {
        errEl.textContent = error.message || 'Could not select files.';
        errEl.hidden = false;
    }
});

document.querySelector('#bulk-attach-clear-btn').addEventListener('click', () => {
    bulkAttachState.files = [];
    renderBulkAttachFiles();
});

document.querySelector('#bulk-attach-box').addEventListener('click', (event) => {
    const previewIdx = event.target.closest('[data-preview-bulk-att]')?.dataset.previewBulkAtt;
    if (previewIdx !== undefined) {
        const file = bulkAttachState.files[Number(previewIdx)];
        if (file) void openAttachmentPreview(file);
        return;
    }
    const removeIdx = event.target.closest('[data-remove-bulk-att]')?.dataset.removeBulkAtt;
    if (removeIdx !== undefined) {
        bulkAttachState.files.splice(Number(removeIdx), 1);
        renderBulkAttachFiles();
    }
});

wireAttachmentDropzone(
    document.querySelector('#bulk-attach-box'),
    (files) => {
        appendUniqueAttachments(bulkAttachState.files, files);
        renderBulkAttachFiles();
    },
    (msg) => {
        const errEl = document.querySelector('#bulk-attach-error');
        errEl.textContent = msg;
        errEl.hidden = false;
    }
);

document.querySelector('#bulk-attachment-form').addEventListener('submit', async (event) => {
    event.preventDefault();
    const errEl = document.querySelector('#bulk-attach-error');
    errEl.hidden = true;
    const targetMode = document.querySelector('#bulk-attach-target').value;
    const distributionMode = document.querySelector('#bulk-attach-mode').value;
    const campaignIds = resolveBulkTargetCampaignIds(targetMode);
    if (!campaignIds.length) {
        errEl.textContent = 'No target campaigns selected.';
        errEl.hidden = false;
        return;
    }
    try {
        const seqEnabled = document.querySelector('#bulk-seq-attachments').checked;
        const replace = document.querySelector('#bulk-attach-replace').checked;
        state.campaigns = await api.applyBulkAttachments({
            campaignIds,
            attachments: bulkAttachState.files,
            distributionMode,
            sequentialAttachmentNames: seqEnabled,
            replace
        });
        renderCampaigns();
        hideDialog('bulk-attachment-dialog');
        const updatedSet = new Set(campaignIds);
        const rejectedCount = state.campaigns.filter((c) => updatedSet.has(c.id) && c.attachmentStatus?.state === 'rejected').length;
        const uploadedCount = state.campaigns.filter((c) => updatedSet.has(c.id) && c.attachmentStatus?.state === 'uploaded').length;
        if (rejectedCount > 0) {
            showMessage(`Attachments updated: ${uploadedCount} uploaded, ${rejectedCount} rejected.`, true);
        } else {
            showMessage(`Attachments applied to ${campaignIds.length} campaign${campaignIds.length === 1 ? '' : 's'} (${uploadedCount} uploaded).`);
        }
    } catch (error) {
        errEl.textContent = error.message || 'Could not apply bulk attachments.';
        errEl.hidden = false;
    }
});

document.querySelector('#compose-clear-attach-btn').addEventListener('click', () => {
    state.composeDraft.attachments = [];
    renderComposeAttachments();
});

const designEditor = document.querySelector('#compose-design-editor');
designEditor.addEventListener('mouseup', () => { saveComposeSelection(); updateComposeToolbarState(); });
designEditor.addEventListener('keyup', () => { saveComposeSelection(); updateComposeToolbarState(); });
designEditor.addEventListener('blur', saveComposeSelection);
designEditor.addEventListener('input', () => {
    state.composeDraft.designDirty = true;
    clearComposeError();
});
document.querySelector('#compose-html-editor').addEventListener('input', clearComposeError);
document.querySelector('#compose-text-editor').addEventListener('input', clearComposeError);
document.querySelector('#campaign-subject').addEventListener('input', clearComposeError);

const htmlFontSizePx = {
    '1': '10px',
    '2': '13px',
    '3': '16px',
    '4': '18px',
    '5': '24px',
    '6': '32px',
    '7': '48px'
};

function wrapHtmlCodeSelection(openTag, closeTag) {
    const htmlEl = document.querySelector('#compose-html-editor');
    const start = htmlEl.selectionStart ?? htmlEl.value.length;
    const end = htmlEl.selectionEnd ?? htmlEl.value.length;
    const selected = htmlEl.value.slice(start, end);
    const wrapped = `${openTag}${selected}${closeTag}`;
    htmlEl.setRangeText(wrapped, start, end, 'select');
    htmlEl.focus();
    if (selected.length === 0) {
        const caret = start + openTag.length;
        htmlEl.setSelectionRange(caret, caret);
    } else {
        htmlEl.setSelectionRange(start, start + wrapped.length);
    }
}

function applyHtmlCodeFormatting(cmd, arg = '') {
    const htmlEl = document.querySelector('#compose-html-editor');
    const start = htmlEl.selectionStart ?? htmlEl.value.length;
    const end = htmlEl.selectionEnd ?? htmlEl.value.length;
    const selected = htmlEl.value.slice(start, end);

    if (cmd === 'bold') return wrapHtmlCodeSelection('<b>', '</b>');
    if (cmd === 'italic') return wrapHtmlCodeSelection('<i>', '</i>');
    if (cmd === 'underline') return wrapHtmlCodeSelection('<u>', '</u>');
    if (cmd === 'justifyLeft') return wrapHtmlCodeSelection('<div style="text-align: left;">', '</div>');
    if (cmd === 'justifyCenter') return wrapHtmlCodeSelection('<div style="text-align: center;">', '</div>');
    if (cmd === 'justifyRight') return wrapHtmlCodeSelection('<div style="text-align: right;">', '</div>');
    if (cmd === 'insertUnorderedList') {
        if (selected.includes('\n')) {
            const items = selected
                .split(/\r?\n/)
                .map((line) => line.trim())
                .filter(Boolean)
                .map((line) => `  <li>${line}</li>`)
                .join('\n');
            const listHtml = `<ul>\n${items || '  <li></li>'}\n</ul>`;
            htmlEl.setRangeText(listHtml, start, end, 'select');
            htmlEl.focus();
            return;
        }
        return wrapHtmlCodeSelection('<ul>\n  <li>', '</li>\n</ul>');
    }
    if (cmd === 'fontName') return wrapHtmlCodeSelection(`<span style="font-family: ${escapeHtml(arg)};">`, '</span>');
    if (cmd === 'fontSize') {
        const px = htmlFontSizePx[String(arg)] || '16px';
        return wrapHtmlCodeSelection(`<span style="font-size: ${px};">`, '</span>');
    }
    if (cmd === 'foreColor') return wrapHtmlCodeSelection(`<span style="color: ${escapeHtml(arg)};">`, '</span>');
    if (cmd === 'unlink') {
        if (!selected) return;
        const cleaned = selected.replace(/<\/?a\b[^>]*>/gi, '');
        htmlEl.setRangeText(cleaned, start, end, 'select');
        htmlEl.focus();
        return;
    }
    if (cmd === 'removeFormat') {
        if (!selected) return;
        const cleaned = selected.replace(/<[^>]+>/g, '');
        htmlEl.setRangeText(cleaned, start, end, 'select');
        htmlEl.focus();
    }
}

document.querySelector('#compose-font-family').addEventListener('change', (event) => {
    if (state.composeDraft.mode === 'text') return;
    if (state.composeDraft.mode === 'html') {
        applyHtmlCodeFormatting('fontName', event.target.value);
        return;
    }
    restoreComposeSelection();
    document.execCommand('fontName', false, event.target.value);
    saveComposeSelection();
});

document.querySelector('#compose-font-size').addEventListener('change', (event) => {
    if (state.composeDraft.mode === 'text') return;
    if (state.composeDraft.mode === 'html') {
        applyHtmlCodeFormatting('fontSize', event.target.value);
        return;
    }
    restoreComposeSelection();
    document.execCommand('fontSize', false, event.target.value);
    saveComposeSelection();
});

document.querySelector('#compose-tag-select').addEventListener('change', (event) => {
    const tag = event.target.value;
    if (!tag) return;
    event.target.value = '';
    if (state.composeDraft.mode === 'html') {
        insertTextIntoTextarea(document.querySelector('#compose-html-editor'), tag);
    } else if (state.composeDraft.mode === 'text') {
        insertTextIntoTextarea(document.querySelector('#compose-text-editor'), tag);
    } else {
        restoreComposeSelection();
        document.execCommand('insertText', false, tag);
        saveComposeSelection();
    }
});

document.querySelectorAll('.compose-toolbar [data-cmd]').forEach((btn) => {
    btn.addEventListener('mousedown', (event) => {
        event.preventDefault();
    });
    btn.addEventListener('click', () => {
        if (state.composeDraft.mode === 'text') return;
        if (state.composeDraft.mode === 'html') {
            applyHtmlCodeFormatting(btn.dataset.cmd);
            return;
        }
        restoreComposeSelection();
        document.execCommand(btn.dataset.cmd, false, null);
        saveComposeSelection();
        updateComposeToolbarState();
    });
});

document.querySelector('#compose-color-input').addEventListener('mousedown', saveComposeSelection);
document.querySelector('#compose-color-input').addEventListener('input', (event) => {
    const color = event.target.value;
    document.querySelector('#compose-color-bar').style.background = color;
    if (state.composeDraft.mode === 'text') return;
    if (state.composeDraft.mode === 'html') {
        applyHtmlCodeFormatting('foreColor', color);
        return;
    }
    restoreComposeSelection();
    document.execCommand('foreColor', false, color);
    saveComposeSelection();
});

document.querySelector('#compose-link-btn').addEventListener('click', () => {
    if (state.composeDraft.mode === 'text') return;
    saveComposeSelection();
    closeComposeInlineBars();
    let selText = '';
    if (state.composeDraft.mode === 'design') {
        selText = window.getSelection()?.toString() || '';
    } else {
        const htmlEl = document.querySelector('#compose-html-editor');
        selText = htmlEl.value.slice(htmlEl.selectionStart ?? 0, htmlEl.selectionEnd ?? 0);
    }
    document.querySelector('#compose-link-url').value = 'https://';
    document.querySelector('#compose-link-text').value = selText;
    document.querySelector('#compose-link-popover').hidden = false;
    document.querySelector('#compose-link-url').focus();
});

document.querySelector('#compose-link-apply-btn').addEventListener('click', () => {
    const url = document.querySelector('#compose-link-url').value.trim();
    const label = document.querySelector('#compose-link-text').value.trim();
    if (!url || /^javascript:/i.test(url)) return;
    document.querySelector('#compose-link-popover').hidden = true;
    const text = label || url;
    insertHtmlAtComposeCursor(`<a href="${escapeHtml(url)}" target="_blank" rel="noopener noreferrer">${escapeHtml(text)}</a>`);
});

document.querySelector('#compose-link-cancel-btn').addEventListener('click', () => {
    document.querySelector('#compose-link-popover').hidden = true;
});

document.querySelector('#compose-unlink-btn').addEventListener('click', () => {
    if (state.composeDraft.mode === 'text') return;
    if (state.composeDraft.mode === 'html') {
        applyHtmlCodeFormatting('unlink');
        return;
    }
    restoreComposeSelection();
    document.execCommand('unlink', false, null);
    saveComposeSelection();
});

document.querySelector('#compose-image-btn').addEventListener('click', async () => {
    if (state.composeDraft.mode === 'text') return;
    saveComposeSelection();
    try {
        const res = await api.pickImageFile();
        if (res.cancelled) return;
        insertHtmlAtComposeCursor(`<img src="${escapeHtml(res.dataUrl)}" alt="${escapeHtml(res.fileName)}">`);
    } catch (error) {
        showComposeError(error.message || 'Could not insert image.');
    }
});

document.querySelector('#compose-clear-format-btn').addEventListener('click', () => {
    if (state.composeDraft.mode === 'text') return;
    if (state.composeDraft.mode === 'html') {
        applyHtmlCodeFormatting('removeFormat');
        return;
    }
    restoreComposeSelection();
    document.execCommand('removeFormat', false, null);
    saveComposeSelection();
    updateComposeToolbarState();
});

document.querySelector('#compose-spellcheck-btn').addEventListener('click', (event) => {
    state.composeDraft.spellcheck = !state.composeDraft.spellcheck;
    const on = state.composeDraft.spellcheck;
    document.querySelector('#compose-design-editor').spellcheck = on;
    document.querySelector('#compose-text-editor').spellcheck = on;
    event.currentTarget.classList.toggle('active', on);
    event.currentTarget.setAttribute('aria-pressed', String(on));
});

document.querySelector('#compose-table-apply-btn').addEventListener('click', () => {
    const rows = Math.max(1, Math.min(20, Number(document.querySelector('#compose-table-rows').value) || 3));
    const cols = Math.max(1, Math.min(12, Number(document.querySelector('#compose-table-cols').value) || 3));
    const hasHeader = document.querySelector('#compose-table-header').checked;
    let html = '<table style="border-collapse: collapse; width: 100%;">';
    for (let r = 0; r < rows; r += 1) {
        html += '<tr>';
        for (let c = 0; c < cols; c += 1) {
            if (hasHeader && r === 0) html += `<th style="border: 1px solid #9aa4b2; padding: 6px;">Header ${c + 1}</th>`;
            else html += '<td style="border: 1px solid #9aa4b2; padding: 6px;">&nbsp;</td>';
        }
        html += '</tr>';
    }
    html += '</table><p></p>';
    document.querySelector('#compose-table-popover').hidden = true;
    insertHtmlAtComposeCursor(html);
});

document.querySelector('#compose-table-cancel-btn').addEventListener('click', () => {
    document.querySelector('#compose-table-popover').hidden = true;
});

function replaceInCompose(replaceAll) {
    const find = document.querySelector('#compose-find-input').value;
    const replacement = document.querySelector('#compose-replace-input').value;
    if (!find) return;

    const mode = state.composeDraft.mode;
    if (mode === 'html' || mode === 'text') {
        const ta = mode === 'html'
            ? document.querySelector('#compose-html-editor')
            : document.querySelector('#compose-text-editor');
        ta.value = replaceAll ? ta.value.split(find).join(replacement) : ta.value.replace(find, replacement);
        return;
    }
    const editor = document.querySelector('#compose-design-editor');
    const walker = document.createTreeWalker(editor, NodeFilter.SHOW_TEXT);
    const nodes = [];
    let current;
    while ((current = walker.nextNode())) nodes.push(current);
    for (const node of nodes) {
        if (node.nodeValue.includes(find)) {
            node.nodeValue = replaceAll
                ? node.nodeValue.split(find).join(replacement)
                : node.nodeValue.replace(find, replacement);
            if (!replaceAll) break;
        }
    }
}

document.querySelector('#compose-replace-one-btn').addEventListener('click', () => replaceInCompose(false));
document.querySelector('#compose-replace-all-btn').addEventListener('click', () => replaceInCompose(true));
document.querySelector('#compose-find-close-btn').addEventListener('click', () => {
    document.querySelector('#compose-find-bar').hidden = true;
});

document.querySelector('#compose-save-menu-btn').addEventListener('click', (event) => {
    event.stopPropagation();
    const dropdown = document.querySelector('#compose-save-dropdown');
    const willOpen = dropdown.hidden;
    closeComposeMenus();
    dropdown.hidden = !willOpen;
    event.currentTarget.setAttribute('aria-expanded', String(willOpen));
});

document.querySelectorAll('[data-compose-save-option]').forEach((btn) => {
    btn.addEventListener('click', () => {
        const option = btn.dataset.composeSaveOption;
        closeComposeMenus();
        void saveComposeCampaign(option === 'send-now');
    });
});

document.querySelector('#campaign-form').addEventListener('submit', async (event) => {
    event.preventDefault();
    await saveComposeCampaign(false);
});

document.querySelectorAll('[data-settings-tab]').forEach((btn) => {
    btn.addEventListener('click', () => {
        switchSettingsTab(btn.dataset.settingsTab);
    });
});

document.querySelector('#campaign-select-all').addEventListener('change', (event) => {
    if (event.target.checked) {
        state.campaigns.forEach((c) => state.checkedCampaignIds.add(c.id));
    } else {
        state.checkedCampaignIds.clear();
    }
    renderCampaigns();
});

document.querySelector('#setting-delivery-mode').addEventListener('change', () => {
    if (!state.settingsDraft) return;
    const val = document.querySelector('#setting-delivery-mode').value;
    const validModes = ['serial-all', 'rotate', 'sender-names-rotate', 'sender-names-serial'];
    state.settingsDraft.deliveryMode = validModes.includes(val) ? val : 'serial-all';
    syncRotateInputState();
});

document.querySelector('#setting-campaign-mode').addEventListener('change', () => {
    if (!state.settingsDraft) return;
    const val = document.querySelector('#setting-campaign-mode').value;
    state.settingsDraft.campaignSendingMode = val === 'rotate' ? 'rotate' : 'serial';
    syncRotateInputState();
});

document.querySelector('#setting-auto-config').addEventListener('change', (event) => {
    if (!state.settingsDraft) return;
    syncProfileEditorToDraft();
    const val = event.target.value;
    state.settingsDraft.autoConfig = ['free', 'custom', 'gmail-oauth', 'all'].includes(val) ? val : 'free';
    if (state.settingsDraft.autoConfig === 'custom' && !state.settingsDraft.smtpProfiles.some((p) => p.kind === 'custom')) {
        addSmtpProfile('custom');
        return;
    }
    if (state.settingsDraft.autoConfig === 'gmail-oauth' && !state.settingsDraft.smtpProfiles.some((p) => p.kind === 'gmail-oauth')) {
        addSmtpProfile('gmail-oauth');
        return;
    }
    renderSmtpProfileList();
});

document.querySelector('#setting-oauth-transport').addEventListener('change', () => {
    syncProfileEditorToDraft();
    renderSmtpProfileEditor();
    renderSmtpProfileList({ preserveEditorInputs: true });
});

document.querySelector('#setting-oauth-upload-btn').addEventListener('click', async () => {
    const resultEl = document.querySelector('#smtp-result');
    resultEl.textContent = '';
    resultEl.classList.remove('error');
    try {
        syncProfileEditorToDraft();
        const profile = activeDraftProfile();
        if (!profile || profile.kind !== 'gmail-oauth') return;
        const res = await api.pickGmailOAuthConfig({ profileId: profile.id });
        if (res.cancelled) return;
        profile.oauthProjectId = res.projectId || '';
        profile.oauthClientId = res.clientId || '';
        profile.oauthAuthUri = res.authUri || 'https://accounts.google.com/o/oauth2/auth';
        profile.oauthTokenUri = res.tokenUri || 'https://oauth2.googleapis.com/token';
        profile.oauthRedirectUris = res.redirectUris || ['http://localhost'];
        profile.hasOAuthConfig = true;
        renderSmtpProfileEditor();
        renderSmtpProfileList({ preserveEditorInputs: true });
        resultEl.textContent = `Loaded OAuth2 config from ${res.fileName}. Now click "Authorize Google".`;
    } catch (error) {
        resultEl.textContent = error.message || 'Could not load OAuth2 config file.';
        resultEl.classList.add('error');
    }
});

document.querySelector('#setting-oauth-authorize-btn').addEventListener('click', async () => {
    const resultEl = document.querySelector('#smtp-result');
    const authBtn = document.querySelector('#setting-oauth-authorize-btn');
    resultEl.textContent = 'Opening browser for Google OAuth2 authorization…';
    resultEl.classList.remove('error');
    authBtn.disabled = true;
    try {
        syncProfileEditorToDraft();
        const profile = activeDraftProfile();
        if (!profile || profile.kind !== 'gmail-oauth') return;
        const res = await api.authorizeGmailOAuth({
            profileId: profile.id,
            email: profile.email,
            oauthClientId: profile.oauthClientId,
            oauthProjectId: profile.oauthProjectId,
            oauthAuthUri: profile.oauthAuthUri,
            oauthTokenUri: profile.oauthTokenUri
        });
        profile.hasOAuthConfig = true;
        profile.hasOAuthToken = true;
        profile.oauthAuthorizedEmail = res.authorizedEmail || profile.email;
        profile.oauthAuthorizedAt = res.authorizedAt || '';
        if (!profile.email && res.authorizedEmail) {
            profile.email = res.authorizedEmail;
            profile.username = res.authorizedEmail;
        }
        renderSmtpProfileEditor();
        renderSmtpProfileList({ preserveEditorInputs: true });
        resultEl.textContent = `Authorized as ${profile.oauthAuthorizedEmail || profile.email}. Click OK to save or Test.`;
    } catch (error) {
        resultEl.textContent = error.message || 'Google authorization failed.';
        resultEl.classList.add('error');
        renderSmtpProfileEditor();
    }
});

document.querySelector('#setting-add-custom-btn').addEventListener('click', () => addSmtpProfile());

document.querySelector('#setting-profile-list').addEventListener('click', (event) => {
    const card = event.target.closest('[data-smtp-profile]');
    if (!card || !state.settingsDraft) return;
    syncProfileEditorToDraft();
    state.settingsDraft.activeProfileId = card.dataset.smtpProfile;
    renderSmtpProfileList();
});

document.querySelector('#setting-remove-custom-btn').addEventListener('click', () => {
    const draft = state.settingsDraft;
    const profile = activeDraftProfile();
    if (!draft || !profile || BUILT_IN_FREE_IDS.has(profile.id)) return;
    draft.smtpProfiles = draft.smtpProfiles.filter((p) => p.id !== profile.id);
    const nextMatch = draft.smtpProfiles.find((p) => draft.autoConfig === 'all' || p.kind === draft.autoConfig);
    if (nextMatch) {
        draft.activeProfileId = nextMatch.id;
    } else {
        draft.autoConfig = 'free';
        document.querySelector('#setting-auto-config').value = 'free';
        draft.activeProfileId = draft.smtpProfiles[0]?.id || 'free-google';
    }
    renderSmtpProfileList();
});

document.querySelector('#setting-secure').addEventListener('change', (event) => {
    const portInput = document.querySelector('#setting-port');
    if (event.target.value === 'true' && portInput.value === '587') portInput.value = '465';
    if (event.target.value === 'false' && portInput.value === '465') portInput.value = '587';
    syncProfileEditorToDraft();
    renderSmtpProfileList();
});

['#setting-profile-label', '#setting-name', '#setting-smtp-hourly-limit', '#setting-smtp-daily-limit', '#setting-email', '#setting-host', '#setting-port', '#setting-username', '#setting-profile-enabled'].forEach((selector) => {
    const el = document.querySelector(selector);
    const evt = selector === '#setting-profile-enabled' ? 'change' : 'input';
    el?.addEventListener(evt, () => {
        syncProfileEditorToDraft();
        renderSmtpProfileList({ preserveEditorInputs: true });
    });
});

document.querySelector('#setting-sender-names')?.addEventListener('input', () => {
    if (!state.settingsDraft) return;
    state.settingsDraft.senderNames = parseSenderNamesInput(document.querySelector('#setting-sender-names').value);
});

document.querySelector('#setting-rotate-sender-names')?.addEventListener('change', (event) => {
    if (!state.settingsDraft) return;
    state.settingsDraft.rotateSenderNames = event.target.checked;
});

document.querySelector('#setting-upload-sender-names-btn').addEventListener('click', async () => {
    try {
        const res = await api.pickSenderNames();
        if (res.cancelled) return;
        const currentNames = parseSenderNamesInput(document.querySelector('#setting-sender-names').value);
        const merged = parseSenderNamesInput([...currentNames, ...(res.names || [])].join('\n'));
        document.querySelector('#setting-sender-names').value = merged.join('\n');
        if (state.settingsDraft) state.settingsDraft.senderNames = merged;
        showMessage(`Loaded ${res.names?.length || 0} sender name(s) from ${res.fileName} into global pool.`);
    } catch (error) {
        displayError(error);
    }
});

// --- Dynamic Campaign Content & Personalization ---
function updateComposeDynamicBanner() {
    const dyn = state.composeDraft.dynamicConfig || {};
    const banner = document.querySelector('#compose-dynamic-banner');
    const summary = document.querySelector('#compose-dynamic-summary');
    const rowCount = Array.isArray(dyn.rows) ? dyn.rows.length : 0;
    const isActive = dyn.subjectMode === 'dynamic' || dyn.bodyMode === 'dynamic' || rowCount > 0;
    banner.hidden = !isActive;
    if (isActive) {
        const parts = [];
        if (dyn.sourceFileName) parts.push(`Dataset: ${dyn.sourceFileName} (${rowCount} rows)`);
        if (dyn.subjectMode === 'dynamic') parts.push('Dynamic Subject');
        if (dyn.bodyMode === 'dynamic') parts.push('Dynamic Body');
        summary.textContent = parts.join(' · ') || 'Dynamic personalization active';
    }
}

function suggestDynamicRole(header) {
    const h = String(header || '').trim().toLowerCase().replace(/[\s_-]+/g, '');
    if (['email', 'emailaddress', 'mail', 'to'].includes(h)) return 'email';
    if (['name', 'fullname', 'recipient', 'recipients'].includes(h)) return 'name';
    if (['firstname', 'fname'].includes(h)) return 'firstName';
    if (['lastname', 'lname', 'surname'].includes(h)) return 'lastName';
    if (['subject', 'emailsubject', 'title'].includes(h)) return 'subject';
    if (['body', 'content', 'message', 'html', 'emailbody'].includes(h)) return 'body';
    return 'custom';
}

function renderDynamicMappingModal() {
    const d = state.dynamicDraft;
    const rows = Array.isArray(d.rows) ? d.rows : [];
    const hasHeader = document.querySelector('#dyn-has-header').checked;
    const headers = rows.length > 0
        ? (hasHeader ? rows[0].map((c, i) => String(c || '').trim() || `col_${i + 1}`) : rows[0].map((_, i) => `col_${i + 1}`))
        : (d.headers || []);
    d.headers = headers;

    if (d.mapping.length !== headers.length) {
        d.mapping = headers.map((h) => suggestDynamicRole(h));
    }

    const roles = [
        ['custom', 'Custom variable {{col}}'],
        ['email', 'Recipient Email'],
        ['name', 'Recipient Name(s)'],
        ['firstName', 'First Name'],
        ['lastName', 'Last Name'],
        ['subject', 'Dynamic Subject'],
        ['body', 'Dynamic Body']
    ];

    document.querySelector('#dyn-mapping-grid').innerHTML = headers.map((h, idx) => `
        <div class="dyn-map-card">
            <strong>${escapeHtml(h)}</strong>
            <select class="um-input" data-dyn-col="${idx}">
                ${roles.map(([val, lbl]) => `<option value="${val}" ${d.mapping[idx] === val ? 'selected' : ''}>${lbl}</option>`).join('')}
            </select>
        </div>
    `).join('');

    const chips = ['{{name}}', '{{email}}', ...headers.map((h) => `{{${h}}}`)];
    document.querySelector('#dyn-placeholder-chips').innerHTML = [...new Set(chips)]
        .slice(0, 18)
        .map((tag) => `<span class="dyn-chip">${escapeHtml(tag)}</span>`)
        .join('');

    const dataRows = hasHeader ? rows.slice(1) : rows;
    document.querySelector('#dyn-preview-head').innerHTML = headers.length
        ? `<tr>${headers.map((h) => `<th>${escapeHtml(h)}</th>`).join('')}</tr>`
        : '';
    document.querySelector('#dyn-preview-body').innerHTML = dataRows.slice(0, 6).map((row) =>
        `<tr>${headers.map((_h, idx) => `<td>${escapeHtml(row[idx] || '')}</td>`).join('')}</tr>`
    ).join('');
}

function openDynamicCampaignModal() {
    const dyn = state.composeDraft.dynamicConfig || {};
    state.dynamicDraft = {
        sourceFileName: dyn.sourceFileName || '',
        sheets: [],
        activeSheetIndex: 0,
        rows: dyn.rawRows || [],
        headers: dyn.headers || [],
        mapping: [...(dyn.mapping || [])],
        hasHeader: dyn.hasHeader !== false
    };
    document.querySelector('#dyn-source-file').textContent = dyn.sourceFileName
        ? `${dyn.sourceFileName} (${(dyn.rows || []).length} mapped rows)`
        : 'No dynamic dataset loaded';
    document.querySelector('#dyn-sheet-wrap').hidden = true;
    document.querySelector('#dyn-subject-mode').value = dyn.subjectMode || 'static';
    document.querySelector('#dyn-body-mode').value = dyn.bodyMode || 'static';
    document.querySelector('#dyn-has-header').checked = dyn.hasHeader !== false;
    document.querySelector('#dyn-split-comma-names').checked = dyn.splitCommaNames !== false;
    document.querySelector('#dyn-use-imported-recipients').checked = dyn.useImportedRecipients !== false;
    renderDynamicMappingModal();
    showDialog('dynamic-campaign-dialog');
}

document.querySelector('#compose-dynamic-btn').addEventListener('click', openDynamicCampaignModal);
document.querySelector('#compose-dynamic-edit-btn').addEventListener('click', openDynamicCampaignModal);

document.querySelector('#dyn-import-btn').addEventListener('click', async () => {
    try {
        const res = await api.pickDynamicSource();
        if (res.cancelled) return;
        if (res.kind === 'document') {
            if (res.isHtml) {
                document.querySelector('#compose-html-editor').value = res.text;
                document.querySelector('#compose-design-editor').innerHTML = sanitizeEditorHtml(res.text);
                syncDesignBaseline();
                switchComposeMode('design');
            } else {
                document.querySelector('#compose-text-editor').value = res.text;
                switchComposeMode('text');
            }
            hideDialog('dynamic-campaign-dialog');
            showMessage(`Loaded content from ${res.fileName} into editor.`);
            return;
        }
        const sheets = res.sheets || [];
        state.dynamicDraft.sourceFileName = res.fileName;
        state.dynamicDraft.sheets = sheets;
        state.dynamicDraft.activeSheetIndex = 0;
        state.dynamicDraft.rows = sheets[0]?.rows || [];
        state.dynamicDraft.mapping = [];
        document.querySelector('#dyn-source-file').textContent = `${res.fileName} (${Math.max(0, state.dynamicDraft.rows.length - 1)} rows)`;
        const sheetWrap = document.querySelector('#dyn-sheet-wrap');
        const sheetSelect = document.querySelector('#dyn-sheet-select');
        sheetWrap.hidden = sheets.length <= 1;
        sheetSelect.innerHTML = sheets.map((s, idx) => `<option value="${idx}">${escapeHtml(s.name)}</option>`).join('');
        renderDynamicMappingModal();
    } catch (error) {
        displayError(error);
    }
});

document.querySelector('#dyn-sheet-select').addEventListener('change', (event) => {
    const idx = Number(event.target.value) || 0;
    const sheet = state.dynamicDraft.sheets[idx];
    if (!sheet) return;
    state.dynamicDraft.activeSheetIndex = idx;
    state.dynamicDraft.rows = sheet.rows || [];
    state.dynamicDraft.mapping = [];
    renderDynamicMappingModal();
});

document.querySelector('#dyn-has-header').addEventListener('change', renderDynamicMappingModal);
document.querySelector('#dyn-mapping-grid').addEventListener('change', (event) => {
    const idx = event.target.dataset.dynCol;
    if (idx !== undefined) state.dynamicDraft.mapping[Number(idx)] = event.target.value;
});

document.querySelector('#dyn-clear-btn').addEventListener('click', () => {
    state.composeDraft.dynamicConfig = { subjectMode: 'static', bodyMode: 'static', sourceFileName: '', hasHeader: true, headers: [], mapping: [], splitCommaNames: true, useImportedRecipients: true, rows: [] };
    updateComposeDynamicBanner();
    hideDialog('dynamic-campaign-dialog');
    showMessage('Campaign reset to static subject & body.');
});

document.querySelector('#dynamic-campaign-form').addEventListener('submit', async (event) => {
    event.preventDefault();
    try {
        const hasHeader = document.querySelector('#dyn-has-header').checked;
        const splitCommaNames = document.querySelector('#dyn-split-comma-names').checked;
        const rows = state.dynamicDraft.rows || [];
        const mapped = rows.length > 0
            ? await api.mapDynamicRows({ rows, hasHeader, mapping: state.dynamicDraft.mapping, splitCommaNames })
            : (state.composeDraft.dynamicConfig?.rows || []);
        state.composeDraft.dynamicConfig = {
            subjectMode: document.querySelector('#dyn-subject-mode').value === 'dynamic' ? 'dynamic' : 'static',
            bodyMode: document.querySelector('#dyn-body-mode').value === 'dynamic' ? 'dynamic' : 'static',
            sourceFileName: state.dynamicDraft.sourceFileName,
            hasHeader,
            headers: state.dynamicDraft.headers,
            mapping: [...state.dynamicDraft.mapping],
            splitCommaNames,
            useImportedRecipients: document.querySelector('#dyn-use-imported-recipients').checked,
            rawRows: rows,
            rows: mapped
        };
        updateComposeDynamicBanner();
        hideDialog('dynamic-campaign-dialog');
        showMessage(`Dynamic configuration applied (${mapped.length} rows).`);
    } catch (error) {
        displayError(error);
    }
});

// --- Personalized Email Pre-Send Preview & Attachment Preview ---
function applyPersonalizationClient(template, recipient = {}, dynamicRow = null) {
    const first = String(recipient.firstName || '').trim();
    const last = String(recipient.lastName || '').trim();
    const full = `${first} ${last}`.trim() || String(recipient.name || dynamicRow?.name || '').trim();
    const map = {
        email: String(recipient.email || dynamicRow?.email || ''),
        firstname: first,
        lastname: last,
        fullname: full,
        name: full || first || String(recipient.email || dynamicRow?.email || ''),
        company: String(recipient.company || ''),
        city: String(recipient.city || ''),
        phone: String(recipient.phone || ''),
        website: String(recipient.website || '')
    };
    const addVars = (obj) => {
        if (!obj || typeof obj !== 'object') return;
        for (const [k, v] of Object.entries(obj)) {
            const clean = String(k || '').trim();
            if (!clean) continue;
            map[clean.toLowerCase()] = String(v ?? '');
            map[clean.toLowerCase().replace(/[\s_-]+/g, '')] = String(v ?? '');
        }
    };
    addVars(recipient.customFields);
    addVars(dynamicRow?.vars || dynamicRow);
    return String(template || '').replace(/\{\{\s*([^{}]+?)\s*\}\}|\{([a-zA-Z0-9_ .-]+)\}/g, (m, dbl, sgl) => {
        const raw = (dbl !== undefined ? dbl : sgl) || '';
        const lower = raw.trim().toLowerCase();
        const norm = lower.replace(/[\s_-]+/g, '');
        if (Object.prototype.hasOwnProperty.call(map, lower)) return map[lower];
        if (Object.prototype.hasOwnProperty.call(map, norm)) return map[norm];
        return m;
    });
}

function sanitizePreviewDocumentHtml(html) {
    const parser = new DOMParser();
    const doc = parser.parseFromString(String(html || ''), 'text/html');
    doc.querySelectorAll('script, iframe, object, embed, base, meta').forEach((node) => node.remove());
    doc.querySelectorAll('*').forEach((el) => {
        for (const attr of [...el.attributes]) {
            const name = attr.name.toLowerCase();
            const val = String(attr.value || '').trim().toLowerCase();
            if (name.startsWith('on') || ((name === 'href' || name === 'src') && (val.startsWith('javascript:') || val.startsWith('vbscript:')))) {
                el.removeAttribute(attr.name);
            }
        }
    });
    const headStyles = [...doc.head.querySelectorAll('style')]
        .map((styleEl) => styleEl.textContent || '')
        .filter(Boolean)
        .join('\n');
    const bodyStyle = doc.body.getAttribute('style') || '';
    const baseCss = `:host{display:block;color:#1f242b;font-family:Arial,sans-serif;font-size:14px;line-height:1.5;word-break:break-word;}img{max-width:100%;height:auto;}table{max-width:100%;}p:first-child{margin-top:0;}`;
    const styleBlock = `<style>${baseCss}${headStyles ? '\n' + headStyles : ''}</style>`;
    const bodyInner = doc.body.innerHTML;
    return `${styleBlock}<div class="preview-email-root"${bodyStyle ? ` style="${escapeHtml(bodyStyle)}"` : ''}>${bodyInner}</div>`;
}

function renderEmailPreviewStep() {
    const { items, index } = state.previewState;
    const item = items[index] || {};
    document.querySelector('#preview-counter').textContent = `Recipient ${index + 1} of ${items.length}`;
    document.querySelector('#preview-prev-btn').disabled = index <= 0;
    document.querySelector('#preview-next-btn').disabled = index >= items.length - 1;
    document.querySelector('#preview-from').textContent = item.from || '—';
    document.querySelector('#preview-to').textContent = item.to || '—';
    document.querySelector('#preview-subject').textContent = item.subject || '(No subject)';
    document.querySelector('#preview-attachments').textContent = item.attachmentsText || 'None';

    const frame = document.querySelector('#preview-html-frame');
    const textPre = document.querySelector('#preview-text-body');
    if (item.isHtml) {
        frame.hidden = false;
        textPre.hidden = true;
        const shadow = frame.shadowRoot || frame.attachShadow({ mode: 'open' });
        shadow.innerHTML = sanitizePreviewDocumentHtml(item.bodyHtml || '');
    } else {
        frame.hidden = true;
        textPre.hidden = false;
        textPre.textContent = item.bodyText || '';
    }
}

document.querySelector('#compose-preview-btn').addEventListener('click', () => {
    const dyn = state.composeDraft.dynamicConfig || {};
    const subjectTpl = document.querySelector('#campaign-subject').value.trim();
    const mode = state.composeDraft.mode;
    const rawHtml = currentComposeHtml() || (mode === 'design' ? document.querySelector('#compose-design-editor').innerHTML.trim() : '');
    const rawText = mode === 'text' ? document.querySelector('#compose-text-editor').value : htmlToPlainTextClient(rawHtml);

    const category = document.querySelector('#campaign-category').value || 'All';
    const eligible = state.contacts.filter((c) => c.consent === true && c.status === 'active' && (category === 'All' || c.category === category));
    const dynRows = Array.isArray(dyn.rows) ? dyn.rows : [];
    const recipients = (dynRows.some((r) => r.email) && dyn.useImportedRecipients !== false)
        ? dynRows.filter((r) => r.email).map((r) => ({ email: r.email, firstName: r.firstName, lastName: r.lastName, name: r.name, dynamicRow: r }))
        : (eligible.length > 0 ? eligible.map((c, i) => ({ ...c, dynamicRow: dynRows[i % (dynRows.length || 1)] || null })) : [{ email: 'sample@example.com', firstName: 'Alex', lastName: 'Morgan', company: 'Acme Co', city: 'Mumbai', dynamicRow: dynRows[0] || null }]);

    const profiles = Array.isArray(state.settings?.smtpProfiles) ? state.settings.smtpProfiles : [];
    const selectedPid = document.querySelector('#campaign-sender-profile')?.value || 'auto';
    const activeSenders = profiles.filter((p) =>
        (selectedPid && selectedPid !== 'auto' ? p.id === selectedPid : (state.settings?.autoConfig === 'all' || p.kind === state.settings?.autoConfig))
        && p.enabled !== false && p.disabled !== true && p.email
    );
    const customFromName = document.querySelector('#campaign-sender-name')?.value.trim() || '';
    const customFromEmail = document.querySelector('#campaign-sender-email')?.value.trim() || '';
    const seqRenameEnabled = state.composeDraft.sequentialAttachmentNames !== false;
    const rawAttachments = state.composeDraft.attachments || [];

    const globalPool = Array.isArray(state.settings?.senderNames) ? state.settings.senderNames : [];
    const rotateGlobal = state.settings?.rotateSenderNames !== false && globalPool.length > 0;
    const deliveryMode = state.settings?.deliveryMode || 'serial-all';
    const rotatePerSmtp = Math.max(1, Number(state.settings?.rotatePerSmtp ?? 1) || 1);
    const previewPlan = [];
    if (deliveryMode === 'sender-names-rotate' && rotateGlobal) {
        let slot = 0;
        for (const r of recipients) {
            for (const name of globalPool) {
                const sender = activeSenders[Math.floor(slot / rotatePerSmtp) % (activeSenders.length || 1)] || { senderName: 'ZenMailer', email: 'sender@example.com' };
                previewPlan.push({ recipient: r, sender, fromName: customFromName || name });
                slot += 1;
            }
        }
    } else if (deliveryMode === 'sender-names-serial' && rotateGlobal) {
        for (const r of recipients) {
            for (const sender of (activeSenders.length ? activeSenders : [{ senderName: 'ZenMailer', email: 'sender@example.com' }])) {
                for (const name of globalPool) {
                    previewPlan.push({ recipient: r, sender, fromName: customFromName || name });
                }
            }
        }
    } else {
        recipients.forEach((r, idx) => {
            const sender = activeSenders[idx % (activeSenders.length || 1)] || { senderName: 'ZenMailer', email: 'sender@example.com' };
            const fromName = customFromName || (rotateGlobal ? globalPool[idx % globalPool.length] : (sender.senderName || sender.email));
            previewPlan.push({ recipient: r, sender, fromName });
        });
    }

    state.previewState.items = previewPlan.slice(0, 50).map(({ recipient, sender, fromName }, idx) => {
        const fromEmail = customFromEmail || sender.email;
        const dynRow = recipient.dynamicRow || null;
        const subjSrc = (dyn.subjectMode === 'dynamic' && dynRow?.subject) ? dynRow.subject : subjectTpl;
        const usesDynBody = dyn.bodyMode === 'dynamic' && dynRow?.body;
        const bodySrc = usesDynBody ? dynRow.body : (mode === 'text' ? rawText : rawHtml);
        const rendered = applyPersonalizationClient(bodySrc, recipient, dynRow);
        const isHtml = usesDynBody ? /<\s*(html|body|div|p|table|span|br|h[1-6])\b/i.test(rendered) : mode !== 'text';
        const emailSeq = idx + 1;
        const attachmentsText = rawAttachments.length > 0
            ? rawAttachments.map((a) => {
                const name = seqRenameEnabled ? formatSequentialAttachmentNameClient(a.filename, emailSeq) : a.filename;
                return `${name} (${formatFileSize(a.size)})`;
            }).join(', ')
            : 'None';
        return {
            from: `${fromName} <${fromEmail}>`,
            to: recipient.email,
            subject: applyPersonalizationClient(subjSrc, recipient, dynRow),
            isHtml,
            bodyHtml: isHtml ? rendered : '',
            bodyText: isHtml ? '' : rendered,
            attachmentsText
        };
    });
    state.previewState.index = 0;
    renderEmailPreviewStep();
    showDialog('compose-preview-dialog');
});

document.querySelector('#preview-prev-btn').addEventListener('click', () => {
    if (state.previewState.index > 0) {
        state.previewState.index -= 1;
        renderEmailPreviewStep();
    }
});

document.querySelector('#preview-next-btn').addEventListener('click', () => {
    if (state.previewState.index < state.previewState.items.length - 1) {
        state.previewState.index += 1;
        renderEmailPreviewStep();
    }
});

async function openAttachmentPreview(file) {
    try {
        const res = await api.readAttachmentPreview({ path: file.path });
        document.querySelector('#att-preview-title').textContent = res.filename;
        document.querySelector('#att-preview-meta').textContent = `${res.ext.toUpperCase()} · ${formatFileSize(res.size)}`;
        const img = document.querySelector('#att-preview-image');
        const pdf = document.querySelector('#att-preview-pdf');
        const textPre = document.querySelector('#att-preview-text');
        const empty = document.querySelector('#att-preview-empty');
        img.hidden = true;
        pdf.hidden = true;
        textPre.hidden = true;
        empty.hidden = true;

        if (res.kind === 'image' && res.dataUrl) {
            img.src = res.dataUrl;
            img.hidden = false;
        } else if (res.ext === 'pdf' && res.dataUrl) {
            pdf.src = res.dataUrl;
            pdf.hidden = false;
        } else if (res.text !== undefined) {
            textPre.textContent = res.text || '(Empty document)';
            textPre.hidden = false;
        } else {
            empty.hidden = false;
        }
        showDialog('attachment-preview-dialog');
    } catch (error) {
        displayError(error);
    }
}

// --- Real-Time Email Tracking & Reporting Dashboard ---
function renderDashboardCharts(summary) {
    const m = summary.metrics;
    const total = Math.max(1, m.delivered + m.failed + m.inProgress);
    const segments = [
        { label: 'Opened', value: m.opened, color: '#5865f2' },
        { label: 'Delivered (Unread)', value: m.unopened, color: '#10a37f' },
        { label: 'Bounced / Rejected / Failed', value: m.failed, color: '#e5484d' },
        { label: 'In Progress', value: m.inProgress, color: '#d97706' }
    ];
    let offset = 0;
    const radius = 52;
    const circumference = 2 * Math.PI * radius;
    const arcs = segments.map((seg) => {
        const len = (seg.value / total) * circumference;
        const dash = `${len.toFixed(1)} ${(circumference - len).toFixed(1)}`;
        const arc = `<circle cx="70" cy="70" r="${radius}" fill="none" stroke="${seg.color}" stroke-width="18" stroke-dasharray="${dash}" stroke-dashoffset="${(-offset).toFixed(1)}" transform="rotate(-90 70 70)"/>`;
        offset += len;
        return arc;
    }).join('');
    document.querySelector('#dash-breakdown-chart').innerHTML = `
        <div style="display:flex;align-items:center;gap:18px;width:100%;justify-content:center;">
            <svg width="140" height="140" viewBox="0 0 140 140">
                <circle cx="70" cy="70" r="${radius}" fill="none" stroke="rgba(148,163,184,0.18)" stroke-width="18"/>
                ${arcs}
                <text x="70" y="67" text-anchor="middle" fill="currentColor" font-size="18" font-weight="700">${m.openRate}%</text>
                <text x="70" y="83" text-anchor="middle" fill="currentColor" opacity="0.65" font-size="10">Open rate</text>
            </svg>
            <div style="display:grid;gap:6px;font-size:12px;">
                ${segments.map((s) => `<div style="display:flex;align-items:center;gap:7px;"><span style="width:10px;height:10px;border-radius:3px;background:${s.color};display:inline-block;"></span><span>${escapeHtml(s.label)}: <strong>${s.value}</strong></span></div>`).join('')}
            </div>
        </div>`;

    const series = summary.dailySeries || [];
    if (series.length === 0) {
        document.querySelector('#dash-daily-chart').innerHTML = '<span class="muted-copy">No dated activity recorded yet.</span>';
        return;
    }
    const maxVal = Math.max(1, ...series.map((d) => Math.max(d.delivered + d.failed, d.opened)));
    const w = 420;
    const h = 160;
    const step = w / series.length;
    const barW = Math.max(8, Math.min(22, step * 0.34));
    const bars = series.map((d, i) => {
        const x0 = i * step + step * 0.18;
        const delH = Math.round((d.delivered / maxVal) * 115);
        const opnH = Math.round((d.opened / maxVal) * 115);
        return `
            <rect x="${x0.toFixed(1)}" y="${130 - delH}" width="${barW.toFixed(1)}" height="${delH}" rx="3" fill="#10a37f"><title>${d.date}: ${d.delivered} delivered</title></rect>
            <rect x="${(x0 + barW + 2).toFixed(1)}" y="${130 - opnH}" width="${barW.toFixed(1)}" height="${opnH}" rx="3" fill="#5865f2"><title>${d.date}: ${d.opened} opened</title></rect>
            <text x="${(x0 + barW).toFixed(1)}" y="148" text-anchor="middle" fill="currentColor" opacity="0.65" font-size="9">${d.date.slice(5)}</text>`;
    }).join('');
    document.querySelector('#dash-daily-chart').innerHTML = `<svg viewBox="0 0 ${w} ${h}" width="100%" height="185">${bars}</svg>`;
}

function dashboardFiltersFromUI() {
    return {
        dateFrom: document.querySelector('#dash-date-from').value || '',
        dateTo: document.querySelector('#dash-date-to').value || '',
        campaignId: document.querySelector('#dash-campaign-filter').value || '',
        smtpId: document.querySelector('#dash-smtp-filter').value || '',
        status: document.querySelector('#dash-status-filter').value || 'all'
    };
}

async function refreshDashboard() {
    const summary = await api.getAnalyticsSummary(dashboardFiltersFromUI());
    const m = summary.metrics;
    document.querySelector('#dash-kpi-sent').textContent = String(m.totalSent);
    document.querySelector('#dash-kpi-delivered').textContent = String(m.delivered);
    document.querySelector('#dash-kpi-opened').textContent = String(m.opened);
    document.querySelector('#dash-kpi-open-rate').textContent = `${m.openRate}% open rate`;
    document.querySelector('#dash-kpi-unopened').textContent = String(m.unopened);
    document.querySelector('#dash-kpi-inprogress').textContent = String(m.inProgress);
    document.querySelector('#dash-kpi-failed').textContent = String(m.failed);
    document.querySelector('#dash-kpi-bounce-breakdown').textContent = `${m.bounced} bounced · ${m.rejected} rejected`;

    renderDashboardCharts(summary);

    document.querySelector('#dash-campaigns-body').innerHTML = summary.campaignReports.map((c) => `<tr>
        <td>${escapeHtml(c.subject)}</td>
        <td>${escapeHtml(c.status)}</td>
        <td class="consent-yes">${c.delivered}</td>
        <td>${c.opened}</td>
        <td>${c.unopened}</td>
        <td>${c.openRate}%</td>
        <td class="consent-no">${c.failed} (${c.bounced} bounced)</td>
        <td>${c.inProgress}</td>
    </tr>`).join('') || '<tr><td colspan="8" class="muted-copy">No campaign data for selected filters.</td></tr>';

    document.querySelector('#dash-smtp-body').innerHTML = summary.smtpReports.map((s) => `<tr>
        <td>${escapeHtml(s.label)}</td>
        <td>${escapeHtml(s.email)}</td>
        <td>${escapeHtml(s.statusText)}</td>
        <td>${s.hourlySent}/${s.hourlyLimit || '∞'}</td>
        <td>${s.dailySent}/${s.dailyLimit || '∞'}</td>
        <td class="consent-yes">${s.delivered}</td>
        <td>${s.opened}</td>
        <td class="consent-no">${s.failed} (${s.bounced} bounced)</td>
    </tr>`).join('') || '<tr><td colspan="8" class="muted-copy">No SMTP activity recorded.</td></tr>';

    document.querySelector('#dash-logs-body').innerHTML = summary.logs.map((r) => `<tr>
        <td>${escapeHtml(formatDateTimeCell(r.timestamp))}</td>
        <td>${escapeHtml(r.campaignSubject || '—')}</td>
        <td>${escapeHtml(r.fromName ? `${r.fromName} <${r.fromEmail || ''}>` : (r.fromEmail || '—'))}</td>
        <td class="email-cell">${escapeHtml(r.toEmail)}</td>
        <td class="${r.status === 'sent' ? 'consent-yes' : 'consent-no'}">${escapeHtml(r.status === 'failed' && r.failureKind ? r.failureKind : r.status)}</td>
        <td>${r.opened ? `Opened (${r.openedCount || 1}x)` : (r.status === 'sent' ? 'Unread' : '—')}</td>
        <td title="${escapeHtml(r.error || '')}">${escapeHtml(r.error || 'Delivered')}</td>
    </tr>`).join('') || '<tr><td colspan="7" class="muted-copy">No email activity logs found.</td></tr>';
}

function switchDashboardTab(tab) {
    state.dashboardTab = tab;
    document.querySelectorAll('[data-dash-tab]').forEach((btn) => {
        btn.classList.toggle('active', btn.dataset.dashTab === tab);
    });
    ['overview', 'campaigns', 'smtp', 'logs'].forEach((name) => {
        document.querySelector(`#dash-panel-${name}`).hidden = name !== tab;
    });
}

async function openDashboard() {
    const campaignSelect = document.querySelector('#dash-campaign-filter');
    campaignSelect.innerHTML = [
        '<option value="">All campaigns</option>',
        ...state.campaigns.map((c) => `<option value="${escapeHtml(c.id)}">${escapeHtml(c.subject || c.name || 'Untitled')}</option>`)
    ].join('');
    const smtpSelect = document.querySelector('#dash-smtp-filter');
    const profiles = Array.isArray(state.settings?.smtpProfiles) ? state.settings.smtpProfiles : [];
    smtpSelect.innerHTML = [
        '<option value="">All SMTP accounts</option>',
        ...profiles.map((p) => `<option value="${escapeHtml(p.id)}">${escapeHtml(p.label || p.host)} (${escapeHtml(p.email || '—')})</option>`)
    ].join('');
    switchDashboardTab('overview');
    await refreshDashboard();
    showDialog('dashboard-dialog');
}

document.querySelectorAll('[data-dash-tab]').forEach((btn) => {
    btn.addEventListener('click', () => switchDashboardTab(btn.dataset.dashTab));
});

['#dash-date-from', '#dash-date-to', '#dash-campaign-filter', '#dash-smtp-filter', '#dash-status-filter'].forEach((sel) => {
    document.querySelector(sel)?.addEventListener('change', () => { void refreshDashboard(); });
});

document.querySelector('#dash-refresh-btn').addEventListener('click', () => { void refreshDashboard(); });

async function triggerReportExport(format, scope = 'dashboard') {
    try {
        const filters = scope === 'campaign'
            ? { campaignId: state.reportCampaignId || '' }
            : dashboardFiltersFromUI();
        const res = await api.exportAnalyticsReport({ format, scope, filters });
        if (!res.cancelled) showMessage(`Report exported to ${res.filePath}`);
    } catch (error) {
        displayError(error);
    }
}

document.querySelector('#dash-export-csv-btn').addEventListener('click', () => triggerReportExport('csv', 'dashboard'));
document.querySelector('#dash-export-xlsx-btn').addEventListener('click', () => triggerReportExport('xlsx', 'dashboard'));
document.querySelector('#report-export-csv-btn').addEventListener('click', () => triggerReportExport('csv', 'campaign'));
document.querySelector('#report-export-xlsx-btn').addEventListener('click', () => triggerReportExport('xlsx', 'campaign'));

api.onAnalyticsUpdate(() => {
    if (document.querySelector('#dashboard-dialog').open) {
        void refreshDashboard();
    }
});

api.onSettingsUpdate((freshSettings) => {
    state.settings = freshSettings || {};
    renderSender();
    applyLiveSettingsUsageToDraft(state.settings);
});

document.querySelector('#settings-dialog')?.addEventListener('close', stopSettingsRefreshTimer);

document.querySelector('#settings-form').addEventListener('submit', async (event) => {
    event.preventDefault();
    try {
        state.settings = await api.saveSettings(settingsFromForm());
        hideDialog('settings-dialog');
        renderSender();
        showMessage('Settings saved.');
    } catch (error) {
        document.querySelector('#smtp-result').textContent = error.message;
        document.querySelector('#smtp-result').classList.add('error');
    }
});

document.querySelector('#test-smtp').addEventListener('click', async () => {
    const result = document.querySelector('#smtp-result');
    syncProfileEditorToDraft();
    const profile = activeDraftProfile();
    result.textContent = profile?.kind === 'gmail-oauth'
        ? (profile.oauthTransport === 'nodemailer-oauth2' ? 'Testing Nodemailer OAuth2 connection…' : 'Testing Gmail REST API connection…')
        : 'Testing SMTP connection…';
    result.classList.remove('error');
    try {
        if (!profile) throw new Error('Select or add a sender account first.');
        const response = await api.testSmtp({
            profileId: profile.id,
            kind: profile.kind,
            senderName: profile.senderName,
            email: profile.email,
            host: profile.host,
            port: profile.port,
            secure: profile.secure,
            username: profile.username,
            password: profile.password,
            oauthTransport: profile.oauthTransport,
            oauthClientId: profile.oauthClientId,
            oauthTokenUri: profile.oauthTokenUri,
            connections: profile.connections
        });
        result.textContent = response.message;
    } catch (error) {
        result.textContent = error.message || 'Connection test failed.';
        result.classList.add('error');
    }
});

function renderCategoryManagerList() {
    const listEl = document.querySelector('#category-manager-list');
    if (!listEl) return;
    const allCats = categories();
    listEl.innerHTML = allCats.map((cat) => {
        const count = state.contacts.filter((c) => (c.category || 'General') === cat).length;
        const isDefault = cat.toLowerCase() === 'general';
        return `<div class="category-mgr-row" data-cat-row="${escapeHtml(cat)}">
            <input class="um-input" type="text" value="${escapeHtml(cat)}" data-cat-input="${escapeHtml(cat)}" aria-label="Rename category ${escapeHtml(cat)}">
            <span class="category-mgr-count">${count} contact${count === 1 ? '' : 's'}</span>
            <button class="compact-action" type="button" data-cat-rename="${escapeHtml(cat)}">Rename</button>
            <button class="compact-action compact-action-danger" type="button" data-cat-delete="${escapeHtml(cat)}" ${isDefault ? 'disabled title="Default category cannot be deleted"' : `title="Delete ${escapeHtml(cat)} (contacts move to General)"`}>Delete</button>
        </div>`;
    }).join('');
}

function openCategoryManager(focusAddInput = false) {
    const errEl = document.querySelector('#category-manager-error');
    errEl.hidden = true;
    errEl.textContent = '';
    document.querySelector('#new-category-name').value = '';
    renderCategoryManagerList();
    showDialog('category-manager-dialog');
    if (focusAddInput) document.querySelector('#new-category-name').focus();
}

document.querySelector('#new-category-btn').addEventListener('click', () => openCategoryManager(true));
document.querySelector('#manage-categories-btn').addEventListener('click', () => openCategoryManager(false));

document.querySelector('#category-create-form').addEventListener('submit', async (event) => {
    event.preventDefault();
    const errEl = document.querySelector('#category-manager-error');
    errEl.hidden = true;
    const inputEl = document.querySelector('#new-category-name');
    const name = inputEl.value.trim();
    try {
        const res = await api.createCategory(name);
        state.categories = res.categories || [];
        inputEl.value = '';
        renderCategoryManagerList();
        renderCategories();
        showMessage(`Category "${res.created}" created.`);
    } catch (error) {
        errEl.textContent = error.message || 'Could not create category.';
        errEl.hidden = false;
    }
});

document.querySelector('#category-manager-list').addEventListener('click', async (event) => {
    const errEl = document.querySelector('#category-manager-error');
    errEl.hidden = true;
    const renameFrom = event.target.closest('[data-cat-rename]')?.dataset.catRename;
    if (renameFrom !== undefined) {
        const row = event.target.closest('[data-cat-row]');
        const nextName = row?.querySelector('input')?.value.trim() || '';
        if (!nextName || nextName === renameFrom) return;
        try {
            const res = await api.renameCategory({ from: renameFrom, to: nextName });
            state.categories = res.categories || [];
            state.contacts = res.contacts || state.contacts;
            state.campaigns = res.campaigns || state.campaigns;
            if (state.activeCategory.toLowerCase() === renameFrom.toLowerCase()) {
                state.activeCategory = res.renamedTo || nextName;
            }
            renderCategoryManagerList();
            renderAll();
            showMessage(`Renamed "${renameFrom}" to "${res.renamedTo}".`);
        } catch (error) {
            errEl.textContent = error.message || 'Could not rename category.';
            errEl.hidden = false;
        }
        return;
    }

    const deleteName = event.target.closest('[data-cat-delete]')?.dataset.catDelete;
    if (deleteName !== undefined) {
        const count = state.contacts.filter((c) => (c.category || 'General') === deleteName).length;
        const msg = count > 0
            ? `Delete category "${deleteName}"? Its ${count} contact${count === 1 ? '' : 's'} will be moved to "General".`
            : `Delete category "${deleteName}"?`;
        if (!window.confirm(msg)) return;
        try {
            const res = await api.deleteCategory(deleteName);
            state.categories = res.categories || [];
            state.contacts = res.contacts || state.contacts;
            state.campaigns = res.campaigns || state.campaigns;
            if (state.activeCategory.toLowerCase() === deleteName.toLowerCase()) {
                state.activeCategory = 'All';
            }
            renderCategoryManagerList();
            renderAll();
            showMessage(`Deleted category "${deleteName}".`);
        } catch (error) {
            errEl.textContent = error.message || 'Could not delete category.';
            errEl.hidden = false;
        }
    }
});

document.querySelector('#category-tab').addEventListener('click', () => {
    document.querySelector('#category-tab').classList.add('active');
    document.querySelector('#category-tab').setAttribute('aria-selected', 'true');
    document.querySelector('#sender-tab').classList.remove('active');
    document.querySelector('#sender-tab').setAttribute('aria-selected', 'false');
    document.querySelector('#sidebar-category-actions').hidden = false;
    elements.categoryList.hidden = false;
    elements.senderPanel.hidden = true;
});

document.querySelector('#sender-tab').addEventListener('click', () => {
    document.querySelector('#sender-tab').classList.add('active');
    document.querySelector('#sender-tab').setAttribute('aria-selected', 'true');
    document.querySelector('#category-tab').classList.remove('active');
    document.querySelector('#category-tab').setAttribute('aria-selected', 'false');
    document.querySelector('#sidebar-category-actions').hidden = true;
    elements.categoryList.hidden = true;
    elements.senderPanel.hidden = false;
});

api.onCampaignUpdate((updated) => {
    const index = state.campaigns.findIndex((campaign) => campaign.id === updated.id);
    if (index >= 0) state.campaigns[index] = updated;
    if (!state.selectedCampaignId) state.selectedCampaignId = updated.id;
    renderCampaigns();
    if (document.querySelector('#campaign-report-dialog').open && state.reportCampaignId === updated.id) {
        renderCampaignReport(updated);
    }
    if (updated.status !== 'sending') showMessage(`Campaign ${updated.status}.`);
});

// --- Single-Machine License Activation & Management ---
function applyLicenseStatusUi(status) {
    state.license.authenticated = Boolean(status?.authenticated);
    state.license.version = status?.version || '1.0.0';
    state.license.serverUrl = status?.serverUrl || state.license.serverUrl || 'http://127.0.0.1:4870';
    state.license.device = status?.device || null;
    state.license.session = status?.session || null;

    const versionEl = document.querySelector('#license-version-label');
    if (versionEl) versionEl.textContent = `Version: v${state.license.version}`;
    const deviceEl = document.querySelector('#license-device-label');
    if (deviceEl && state.license.device) {
        deviceEl.textContent = `Device: ${state.license.device.machineId}`;
        deviceEl.title = `${state.license.device.machineName} (${state.license.device.platform})`;
    }

    const overlay = document.querySelector('#license-login-overlay');
    const shell = document.querySelector('.app-shell');
    const btnLabel = document.querySelector('#license-btn-label');

    if (state.license.authenticated) {
        overlay.hidden = true;
        if (shell) shell.inert = false;
        if (btnLabel) btnLabel.textContent = state.license.session?.role === 'admin' ? 'License (Admin)' : 'License';
    } else {
        document.querySelectorAll('dialog[open]').forEach((dlg) => {
            if (dlg.id) hideDialog(dlg.id);
            else dlg.close();
        });
        overlay.hidden = false;
        if (shell) shell.inert = true;
        if (btnLabel) btnLabel.textContent = 'License';
        const keyInput = document.querySelector('#license-key');
        if (keyInput) keyInput.value = '';
        setTimeout(() => document.querySelector('#license-key')?.focus(), 50);
    }
}

function showLicenseLoginError(msg) {
    const err = document.querySelector('#license-login-error');
    err.textContent = msg || '';
    err.hidden = !msg;
}

function showLicenseAdminError(msg) {
    const err = document.querySelector('#license-admin-error');
    err.textContent = msg || '';
    err.hidden = !msg;
}

function switchLicenseTab(tabName) {
    ['session', 'licenses', 'users', 'devices'].forEach((t) => {
        const panel = document.querySelector(`#lic-panel-${t}`);
        if (panel) panel.hidden = t !== tabName;
    });
    document.querySelectorAll('[data-lic-tab]').forEach((btn) => {
        btn.classList.toggle('active', btn.dataset.licTab === tabName);
    });
}

function renderLicenseSessionPanel() {
    const s = state.license.session;
    const grid = document.querySelector('#lic-session-grid');
    if (!grid) return;
    if (!s) {
        grid.innerHTML = '<div class="empty-inline visible">Not signed in.</div>';
        return;
    }
    const expiryLabel = s.expiresAt
        ? `${s.expiresAt.slice(0, 10)} (${s.daysRemaining ?? 0} day${s.daysRemaining === 1 ? '' : 's'} left)`
        : 'Perpetual';
    grid.innerHTML = `
        <div class="lic-info-card"><span>Authorized User</span><strong>${escapeHtml(s.displayName)} (${escapeHtml(s.userId)})</strong></div>
        <div class="lic-info-card"><span>Role &amp; Status</span><strong>${escapeHtml(s.role)} · ${escapeHtml(s.licenseStatus)}</strong></div>
        <div class="lic-info-card"><span>License Key</span><strong>${escapeHtml(s.licenseKey)}</strong></div>
        <div class="lic-info-card"><span>Expiry / Validity</span><strong>${escapeHtml(expiryLabel)}</strong></div>
        <div class="lic-info-card"><span>Bound Device ID</span><strong>${escapeHtml(s.machineId)}</strong></div>
        <div class="lic-info-card"><span>Hostname &amp; Platform</span><strong>${escapeHtml(s.machineName)} (${escapeHtml(s.platform)})</strong></div>
        <div class="lic-info-card"><span>Max Users / Machines</span><strong>${s.maxUsers} user${s.maxUsers === 1 ? '' : 's'} · ${s.maxMachines} machine${s.maxMachines === 1 ? '' : 's'}</strong></div>
        <div class="lic-info-card"><span>Last Validated</span><strong>${escapeHtml(formatDateTimeCell(s.lastHeartbeatAt))}</strong></div>
    `;
}

function licStatusPill(status, expired = false) {
    const clean = String(status || '').toLowerCase();
    if (expired || clean === 'revoked' || clean === 'disabled' || clean === 'released') {
        return `<span class="lic-pill is-bad">${escapeHtml(expired ? 'Expired' : status)}</span>`;
    }
    if (clean === 'suspended') {
        return `<span class="lic-pill is-warn">${escapeHtml(status)}</span>`;
    }
    return `<span class="lic-pill is-ok">${escapeHtml(status || 'Active')}</span>`;
}

function licAuditPill(eventType) {
    const ev = String(eventType || '').toLowerCase();
    let cls = 'is-admin';
    if (ev === 'activation' || ev === 'login') cls = 'is-ok';
    else if (ev === 'deactivation' || ev === 'license_updated' || ev === 'user_updated') cls = 'is-warn';
    else if (ev === 'login_failed' || ev === 'concurrent_blocked' || ev === 'device_rejected' || ev === 'expired') cls = 'is-bad';
    return `<span class="lic-pill ${cls}">${escapeHtml(eventType)}</span>`;
}

function renderLicenseAdminPanels() {
    const data = state.license.adminOverview;
    if (!data) return;

    const licSelect = document.querySelector('#lic-user-new-license');
    if (licSelect) {
        licSelect.innerHTML = (data.licenses || [])
            .map((l) => `<option value="${escapeHtml(l.id)}">${escapeHtml(l.licenseKey)} (${l.userCount}/${l.maxUsers} users)</option>`)
            .join('');
    }

    const licBody = document.querySelector('#lic-licenses-body');
    if (licBody) {
        licBody.innerHTML = (data.licenses || []).map((l) => {
            const expiryText = l.expiresAt ? l.expiresAt.slice(0, 10) : (l.validityDays ? `${l.validityDays}d on activation` : 'Perpetual');
            const toggleStatus = l.status === 'active' ? 'suspended' : 'active';
            const toggleLabel = l.status === 'active' ? 'Suspend' : 'Activate';
            const actionsHtml = l.isAdminLicense
                ? `<span class="lic-pill is-admin" title="Administrator license cannot be suspended or revoked">Protected (Admin)</span>
                   <button class="compact-action" type="button" data-lic-view-ws="${escapeHtml(l.id)}">View Data</button>`
                : `<button class="compact-action" type="button" data-lic-view-ws="${escapeHtml(l.id)}">View Data</button>
                   <button class="compact-action" type="button" data-lic-toggle-id="${escapeHtml(l.id)}" data-lic-toggle-status="${toggleStatus}">${toggleLabel}</button>
                   ${l.status !== 'revoked' ? `<button class="compact-action compact-action-danger" type="button" data-lic-toggle-id="${escapeHtml(l.id)}" data-lic-toggle-status="revoked">Revoke</button>` : ''}`;
            return `<tr>
                <td><code>${escapeHtml(l.licenseKey)}</code></td>
                <td>${escapeHtml(l.label || '—')}</td>
                <td>${escapeHtml(l.isAdminLicense ? 'admin' : (l.role || 'user'))}</td>
                <td>${l.activeDevices} / ${l.maxMachines}</td>
                <td>${Number(l.contactsCount) || 0} contacts · ${Number(l.campaignsCount) || 0} campaigns</td>
                <td>${escapeHtml(expiryText)}${l.expired ? ' (Expired)' : ''}</td>
                <td>${licStatusPill(l.status, l.expired)}</td>
                <td>${actionsHtml}</td>
            </tr>`;
        }).join('');
    }

    const userBody = document.querySelector('#lic-users-body');
    if (userBody) {
        userBody.innerHTML = (data.users || []).map((u) => {
            const nextStatus = u.status === 'active' ? 'disabled' : 'active';
            const isSelf = u.userId === state.license.session?.userId;
            return `<tr>
                <td>${escapeHtml(u.userId)}</td>
                <td>${escapeHtml(u.displayName || '—')}</td>
                <td><span class="lic-pill ${u.role === 'admin' ? 'is-admin' : 'is-ok'}">${escapeHtml(u.role)}</span></td>
                <td><code>${escapeHtml(u.licenseKey)}</code></td>
                <td>${licStatusPill(u.status)}</td>
                <td>
                    <button class="compact-action" type="button" data-user-toggle-id="${escapeHtml(u.id)}" data-user-toggle-status="${nextStatus}" ${isSelf ? 'disabled title="Cannot disable the signed-in admin"' : ''}>${u.status === 'active' ? 'Disable' : 'Enable'}</button>
                    <button class="compact-action" type="button" data-user-reset-pwd="${escapeHtml(u.id)}" data-user-email="${escapeHtml(u.userId)}">Reset Pwd</button>
                </td>
            </tr>`;
        }).join('');
    }

    const bindBody = document.querySelector('#lic-bindings-body');
    if (bindBody) {
        bindBody.innerHTML = (data.bindings || []).map((b) => `<tr>
            <td title="${escapeHtml(b.licenseKey)}"><code>${escapeHtml(b.licenseKey)}</code></td>
            <td>${escapeHtml(b.userId)}</td>
            <td title="${escapeHtml(b.machineId)}"><code>${escapeHtml(b.machineId)}</code></td>
            <td>${escapeHtml(b.machineName || '—')}</td>
            <td>${escapeHtml(formatDateTimeCell(b.lastHeartbeatAt))}</td>
            <td>${licStatusPill(b.isActive ? 'Active' : 'Released')}</td>
            <td>${b.isActive ? `<button class="compact-action compact-action-danger" type="button" data-release-binding="${escapeHtml(b.id)}">Release</button>` : '—'}</td>
        </tr>`).join('') || '<tr><td colspan="7">No device bindings yet.</td></tr>';
    }

    const auditBody = document.querySelector('#lic-audit-body');
    const clearAuditBtn = document.querySelector('#lic-clear-audit-btn');
    if (clearAuditBtn) {
        clearAuditBtn.disabled = !(data.auditLogs && data.auditLogs.length > 0);
    }
    if (auditBody) {
        auditBody.innerHTML = (data.auditLogs || []).map((a) => {
            const createdAt = a.createdAt || a.created_at || '';
            const eventType = a.eventType || a.event_type || '';
            const userId = a.userId || a.user_id || '';
            const licKey = a.licenseKey || a.license_key || '';
            const machineId = a.machineId || a.machine_id || '';
            return `<tr>
            <td>${escapeHtml(formatDateTimeCell(createdAt))}</td>
            <td>${licAuditPill(eventType)}</td>
            <td>${escapeHtml(userId || '—')}</td>
            <td title="${escapeHtml(licKey)}">${licKey ? `<code>${escapeHtml(licKey)}</code>` : '—'}</td>
            <td title="${escapeHtml(machineId)}">${machineId ? `<code>${escapeHtml(machineId)}</code>` : '—'}</td>
            <td title="${escapeHtml(a.details || '')}">${escapeHtml(a.details || '—')}</td>
        </tr>`;
        }).join('') || '<tr><td colspan="6">No audit entries yet.</td></tr>';
    }
}

async function refreshLicenseAdminOverview() {
    if (state.license.session?.role !== 'admin') return;
    state.license.adminOverview = await api.getLicenseAdminOverview();
    renderLicenseAdminPanels();
}

async function openLicenseManager() {
    showLicenseAdminError('');
    const isAdmin = state.license.session?.role === 'admin';
    document.querySelector('#lic-tab-btn-licenses').hidden = !isAdmin;
    document.querySelector('#lic-tab-btn-users').hidden = true;
    document.querySelector('#lic-tab-btn-devices').hidden = !isAdmin;
    const dbStatusEl = document.querySelector('#lic-db-status');
    if (dbStatusEl) {
        dbStatusEl.textContent = state.license.dbConnected
            ? 'Central Database: Connected · Data isolated per license key (Admin can inspect all)'
            : 'Central Database: Ready';
    }

    switchLicenseTab('session');
    renderLicenseSessionPanel();
    showDialog('license-manager-dialog');

    if (isAdmin) {
        try {
            await refreshLicenseAdminOverview();
        } catch (error) {
            showLicenseAdminError(error.message || 'Could not load license database.');
        }
    }
}

document.querySelectorAll('[data-lic-tab]').forEach((btn) => {
    btn.addEventListener('click', () => {
        showLicenseAdminError('');
        switchLicenseTab(btn.dataset.licTab);
    });
});

document.querySelector('#license-login-close-btn').addEventListener('click', () => {
    void api.closeApp();
});

document.querySelector('#license-login-form').addEventListener('submit', async (event) => {
    event.preventDefault();
    showLicenseLoginError('');
    const submitBtn = document.querySelector('#license-login-btn');
    submitBtn.disabled = true;
    try {
        const status = await api.loginLicense({
            licenseKey: document.querySelector('#license-key').value.trim()
        });
        applyLicenseStatusUi(status);
        await loadAppData();
        showMessage(`Activated (${status.session?.licenseKey || 'License'}).`);
    } catch (error) {
        showLicenseLoginError(error.message || 'License activation failed.');
    } finally {
        submitBtn.disabled = false;
    }
});

document.querySelector('#license-deactivate-btn').addEventListener('click', async () => {
    if (!window.confirm('Deactivate this license on this device and sign out? Another authorized machine will then be able to activate it.')) {
        return;
    }
    try {
        const status = await api.deactivateLicense();
        applyLicenseStatusUi(status);
        showMessage('Device deactivated successfully.');
    } catch (error) {
        showLicenseAdminError(error.message || 'Could not deactivate device.');
    }
});

document.querySelector('#lic-gen-key-btn').addEventListener('click', async () => {
    try {
        const res = await api.generateLicenseKey();
        document.querySelector('#lic-new-key').value = res.licenseKey || '';
    } catch (error) {
        showLicenseAdminError(error.message || 'Could not generate license key.');
    }
});

document.querySelector('#lic-create-form').addEventListener('submit', async (event) => {
    event.preventDefault();
    showLicenseAdminError('');
    try {
        await api.createLicense({
            licenseKey: document.querySelector('#lic-new-key').value.trim(),
            label: document.querySelector('#lic-new-label').value.trim(),
            role: document.querySelector('#lic-new-role')?.value || 'user',
            maxUsers: 1,
            maxMachines: Number(document.querySelector('#lic-new-max-machines').value) || 1,
            validityDays: document.querySelector('#lic-new-validity-days').value ? Number(document.querySelector('#lic-new-validity-days').value) : null,
            expiresAt: document.querySelector('#lic-new-expires-at').value || null
        });
        event.target.reset();
        document.querySelector('#lic-new-max-machines').value = '1';
        document.querySelector('#lic-new-validity-days').value = '365';
        await refreshLicenseAdminOverview();
        showMessage('License created.');
    } catch (error) {
        showLicenseAdminError(error.message || 'Could not create license.');
    }
});

document.querySelector('#lic-user-create-form').addEventListener('submit', async (event) => {
    event.preventDefault();
    showLicenseAdminError('');
    try {
        await api.createLicenseUser({
            userId: document.querySelector('#lic-user-new-id').value.trim(),
            displayName: document.querySelector('#lic-user-new-name').value.trim(),
            password: document.querySelector('#lic-user-new-password').value,
            role: document.querySelector('#lic-user-new-role').value,
            licenseId: document.querySelector('#lic-user-new-license').value
        });
        event.target.reset();
        await refreshLicenseAdminOverview();
        showMessage('Authorized user added.');
    } catch (error) {
        showLicenseAdminError(error.message || 'Could not add user.');
    }
});

document.querySelector('#license-manager-dialog').addEventListener('click', async (event) => {
    const licBtn = event.target.closest('[data-lic-toggle-id]');
    if (licBtn) {
        try {
            await api.updateLicense({ id: licBtn.dataset.licToggleId, status: licBtn.dataset.licToggleStatus });
            await refreshLicenseAdminOverview();
            showMessage(`License status updated to ${licBtn.dataset.licToggleStatus}.`);
        } catch (error) {
            showLicenseAdminError(error.message || 'Could not update license.');
        }
        return;
    }

    const userToggle = event.target.closest('[data-user-toggle-id]');
    if (userToggle) {
        try {
            await api.updateLicenseUser({ id: userToggle.dataset.userToggleId, status: userToggle.dataset.userToggleStatus });
            await refreshLicenseAdminOverview();
            showMessage(`User updated to ${userToggle.dataset.userToggleStatus}.`);
        } catch (error) {
            showLicenseAdminError(error.message || 'Could not update user.');
        }
        return;
    }

    const resetBtn = event.target.closest('[data-user-reset-pwd]');
    if (resetBtn) {
        const nextPwd = window.prompt(`Enter a new password (min 6 characters) for ${resetBtn.dataset.userEmail}:`);
        if (!nextPwd) return;
        try {
            await api.updateLicenseUser({ id: resetBtn.dataset.userResetPwd, password: nextPwd });
            await refreshLicenseAdminOverview();
            showMessage('Password updated.');
        } catch (error) {
            showLicenseAdminError(error.message || 'Could not reset password.');
        }
        return;
    }

    const relBtn = event.target.closest('[data-release-binding]');
    if (relBtn) {
        if (!window.confirm('Release this device binding? That machine will be signed out immediately.')) return;
        try {
            await api.releaseLicenseDevice(relBtn.dataset.releaseBinding);
            await refreshLicenseAdminOverview();
            showMessage('Device binding released.');
        } catch (error) {
            showLicenseAdminError(error.message || 'Could not release device.');
        }
        return;
    }

    const viewWsBtn = event.target.closest('[data-lic-view-ws]');
    if (viewWsBtn) {
        try {
            await switchAdminWorkspaceView(viewWsBtn.dataset.licViewWs);
            hideDialog('license-manager-dialog');
        } catch (error) {
            showLicenseAdminError(error.message || 'Could not switch workspace.');
        }
        return;
    }

    if (event.target.closest('#lic-clear-audit-btn')) {
        if (!window.confirm('Clear all license audit logs from the database? This cannot be undone.')) return;
        try {
            const out = await api.clearLicenseAuditLogs();
            await refreshLicenseAdminOverview();
            showMessage(`Cleared ${out?.deleted ?? 0} audit log entries.`);
        } catch (error) {
            showLicenseAdminError(error.message || 'Could not clear audit logs.');
        }
    }
});

async function switchAdminWorkspaceView(targetLicenseId = '') {
    const res = await api.switchAdminWorkspace(targetLicenseId);
    state.contacts = res.contacts || [];
    state.campaigns = res.campaigns || [];
    state.categories = res.categories || [];
    state.settings = res.settings || {};
    state.selectedCampaignId = state.campaigns[0]?.id || null;
    renderAll();

    const banner = document.querySelector('#admin-workspace-banner');
    const bannerText = document.querySelector('#admin-workspace-banner-text');
    if (res.viewingWorkspaceLicenseId && res.viewingLicense) {
        bannerText.textContent = `Viewing synced workspace: ${res.viewingLicense.licenseKey}${res.viewingLicense.label ? ` (${res.viewingLicense.label})` : ''}`;
        banner.hidden = false;
        showMessage(`Loaded workspace for ${res.viewingLicense.licenseKey}.`);
    } else {
        banner.hidden = true;
        showMessage('Returned to your Admin workspace.');
    }
}

document.querySelector('#admin-workspace-return-btn')?.addEventListener('click', () => {
    void switchAdminWorkspaceView('');
});

/* Responsive Sidebar & Customizable Toolbar Drawer */
const TOOLBAR_PREFS_KEY = 'zenmailer-toolbar-prefs';
const TOOLBAR_ITEMS_META = [
    { id: 'new-contact', label: 'New contact', action: 'new-contact', defaultVisible: true },
    { id: 'import', label: 'Import data', action: 'import', defaultVisible: true },
    { id: 'compose', label: 'Compose new', action: 'compose', defaultVisible: true },
    { id: 'start', label: 'Start now', action: 'start', defaultVisible: true },
    { id: 'stop', label: 'Stop now', action: 'stop', defaultVisible: true },
    { id: 'dashboard', label: 'Analytics', action: 'dashboard', defaultVisible: true },
    { id: 'license', label: 'License', action: 'license', defaultVisible: true },
    { id: 'settings', label: 'App settings', action: 'settings', defaultVisible: true },
    { id: 'language', label: 'Language', action: null, defaultVisible: true },
    { id: 'theme', label: 'Theme', action: null, defaultVisible: true }
];

function loadToolbarPrefs() {
    const defaults = Object.fromEntries(TOOLBAR_ITEMS_META.map((item) => [item.id, item.defaultVisible]));
    try {
        const saved = JSON.parse(localStorage.getItem(TOOLBAR_PREFS_KEY) || '{}');
        return { ...defaults, ...(saved && typeof saved === 'object' ? saved : {}) };
    } catch (_err) {
        return defaults;
    }
}

function saveToolbarPrefs(prefs) {
    try {
        localStorage.setItem(TOOLBAR_PREFS_KEY, JSON.stringify(prefs));
    } catch (_err) {}
}

function syncToolbarDrawer() {
    const prefs = loadToolbarPrefs();
    const drawerActionsEl = document.querySelector('#toolbar-drawer-actions');
    const drawerPrefsEl = document.querySelector('#toolbar-drawer-prefs');
    const badgeEl = document.querySelector('#toolbar-drawer-badge');
    if (!drawerActionsEl || !drawerPrefsEl) return;

    let hiddenCount = 0;
    const overflowButtons = [];

    for (const item of TOOLBAR_ITEMS_META) {
        const topEl = document.querySelector(`.toolbar [data-tool-id="${item.id}"]`);
        if (!topEl) continue;
        const isVisiblePref = prefs[item.id] !== false;
        topEl.classList.toggle('tool-hidden-by-pref', !isVisiblePref);
        const computedHidden = window.getComputedStyle(topEl).display === 'none';
        if (!isVisiblePref || computedHidden) {
            hiddenCount += 1;
            overflowButtons.push(item);
        }
    }

    if (badgeEl) {
        badgeEl.textContent = String(hiddenCount);
        badgeEl.hidden = hiddenCount === 0;
    }

    drawerActionsEl.innerHTML = overflowButtons.length > 0
        ? overflowButtons.map((item) => {
            if (item.id === 'theme') {
                const isDark = document.documentElement.dataset.theme === 'dark';
                return `<button class="tool-button" type="button" data-drawer-theme="true">${isDark ? 'Switch to Light' : 'Switch to Dark'}</button>`;
            }
            if (item.id === 'language') {
                return `<button class="tool-button" type="button" data-drawer-lang="true">Language: ${escapeHtml(document.querySelector('#language-select')?.value || 'English')}</button>`;
            }
            const srcBtn = document.querySelector(`.toolbar [data-tool-id="${item.id}"]`);
            const disabledAttr = srcBtn?.disabled ? 'disabled' : '';
            return `<button class="tool-button" type="button" data-drawer-action="${escapeHtml(item.action)}" ${disabledAttr}>${escapeHtml(item.label)}</button>`;
        }).join('')
        : '<span class="muted-copy">All toolbar actions are currently visible in the top bar. Uncheck items on the right to move them into this drawer.</span>';

    drawerPrefsEl.innerHTML = TOOLBAR_ITEMS_META.map((item) => `
        <label class="toolbar-pref-item">
            <input type="checkbox" data-tool-pref-id="${escapeHtml(item.id)}" ${prefs[item.id] !== false ? 'checked' : ''}>
            <span>${escapeHtml(item.label)}</span>
        </label>
    `).join('');
}

function setSidebarDrawerOpen(open) {
    const shell = document.querySelector('.app-shell');
    const backdrop = document.querySelector('#sidebar-backdrop');
    const toggleBtn = document.querySelector('#sidebar-drawer-toggle');
    if (!shell) return;
    shell.classList.toggle('sidebar-drawer-open', Boolean(open));
    if (backdrop) backdrop.hidden = !open;
    if (toggleBtn) toggleBtn.setAttribute('aria-expanded', String(Boolean(open)));
}

document.querySelector('#sidebar-drawer-toggle')?.addEventListener('click', () => {
    const isOpen = document.querySelector('.app-shell')?.classList.contains('sidebar-drawer-open');
    setSidebarDrawerOpen(!isOpen);
});

document.querySelector('#sidebar-backdrop')?.addEventListener('click', () => {
    setSidebarDrawerOpen(false);
});

document.querySelector('#category-list')?.addEventListener('click', () => {
    if (window.innerWidth <= 920) setSidebarDrawerOpen(false);
});

document.querySelector('#toolbar-drawer-btn')?.addEventListener('click', () => {
    const drawer = document.querySelector('#toolbar-drawer');
    const btn = document.querySelector('#toolbar-drawer-btn');
    if (!drawer) return;
    const nextOpen = drawer.hidden;
    if (nextOpen) syncToolbarDrawer();
    drawer.hidden = !nextOpen;
    if (btn) btn.setAttribute('aria-expanded', String(nextOpen));
});

document.querySelector('#toolbar-drawer-actions')?.addEventListener('click', (event) => {
    const actionBtn = event.target.closest('[data-drawer-action]');
    if (actionBtn) {
        const target = document.querySelector(`.toolbar [data-action="${actionBtn.dataset.drawerAction}"]`);
        document.querySelector('#toolbar-drawer').hidden = true;
        target?.click();
        return;
    }
    if (event.target.closest('[data-drawer-theme]')) {
        document.querySelector('#theme-toggle-btn')?.click();
        syncToolbarDrawer();
        return;
    }
    if (event.target.closest('[data-drawer-lang]')) {
        showMessage(`Current language: ${document.querySelector('#language-select')?.value || 'English'}`);
    }
});

document.querySelector('#toolbar-drawer-prefs')?.addEventListener('change', (event) => {
    const cb = event.target.closest('[data-tool-pref-id]');
    if (!cb) return;
    const prefs = loadToolbarPrefs();
    prefs[cb.dataset.toolPrefId] = cb.checked;
    saveToolbarPrefs(prefs);
    syncToolbarDrawer();
});

document.querySelector('#toolbar-reset-btn')?.addEventListener('click', () => {
    localStorage.removeItem(TOOLBAR_PREFS_KEY);
    syncToolbarDrawer();
});

window.addEventListener('resize', () => {
    if (window.innerWidth > 920) setSidebarDrawerOpen(false);
    if (window.innerWidth > 1200) {
        const drawer = document.querySelector('#toolbar-drawer');
        const btn = document.querySelector('#toolbar-drawer-btn');
        if (drawer) drawer.hidden = true;
        if (btn) btn.setAttribute('aria-expanded', 'false');
    }
    syncToolbarDrawer();
});

syncToolbarDrawer();

async function loadAppData() {
    const data = await api.loadData();
    state.contacts = data.contacts || [];
    state.campaigns = data.campaigns || [];
    state.categories = data.categories || [];
    state.settings = data.settings || {};
    state.selectedCampaignId = state.campaigns[0]?.id || null;
    renderAll();
}

api.onLicenseStatusChanged((status) => {
    applyLicenseStatusUi(status);
});

api.getLicenseStatus()
    .then(async (status) => {
        applyLicenseStatusUi(status);
        if (status.authenticated) {
            await loadAppData();
        }
    })
    .catch((err) => {
        showLicenseLoginError(err.message || 'Could not initialize licensing.');
    });