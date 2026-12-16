const api = window.zenMailer;
const state = {
    contacts: [],
    campaigns: [],
    settings: {},
    activeCategory: 'All',
    selectedCampaignId: null,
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
        spellcheck: true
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

function showMessage(message, isError = false) {
    elements.footerMessage.textContent = message;
    elements.toast.textContent = message;
    elements.toast.classList.add('visible');
    elements.toast.style.borderColor = isError ? '#d9b8b2' : '';
    elements.toast.style.color = isError ? '#914c42' : '';
    clearTimeout(state.toastTimer);
    state.toastTimer = setTimeout(() => elements.toast.classList.remove('visible'), 3200);
}

function showDialog(id) {
    document.getElementById(id).showModal();
}

function hideDialog(id) {
    document.getElementById(id).close();
}

function displayError(error) {
    showMessage(error.message || 'Something went wrong.', true);
}

function categories() {
    return [...new Set(state.contacts.map((contact) => contact.category || 'General'))].sort((a, b) => a.localeCompare(b));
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

function renderCampaigns() {
    document.querySelector('#campaign-count').textContent = String(state.campaigns.length);
    elements.campaignsEmpty.classList.toggle('visible', state.campaigns.length === 0);
    elements.campaignsBody.innerHTML = state.campaigns.map((campaign) => {
        const selected = campaign.id === state.selectedCampaignId;
        const progress = Math.max(0, Math.min(100, Number(campaign.progress) || 0));
        const recipients = campaign.total || 0;
        const opened = campaign.opened === null || campaign.opened === undefined ? '—' : campaign.opened;
        return `<tr data-campaign-id="${escapeHtml(campaign.id)}" class="${selected ? 'selected' : ''}">
            <td><span class="selection-dot">${selected ? '●' : '○'}</span></td>
            <td title="${escapeHtml(campaign.subject)}">${escapeHtml(campaign.subject)}</td>
            <td>${escapeHtml(campaign.category === 'All' ? 'All categories' : campaign.category)}</td>
            <td>${recipients}</td>
            <td>${campaign.sent || 0}</td>
            <td>${opened}</td>
            <td class="progress-cell"><div class="progress-track" aria-label="${progress}%"><div class="progress-fill" style="width:${progress}%"></div></div></td>
            <td class="status-label ${statusClass(campaign.status)}">${escapeHtml(campaign.status || 'Draft')}${campaign.error ? `: ${escapeHtml(campaign.error)}` : ''}</td>
        </tr>`;
    }).join('');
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

function renderSender() {
    const email = state.settings.email || '';
    document.querySelector('#sender-email').textContent = email || 'Not configured';
    document.querySelector('#sender-host').textContent = email
        ? `${state.settings.host || 'SMTP host missing'} · port ${state.settings.port || 587}`
        : 'Add SMTP details in App Settings.';
    document.querySelector('.sender-dot').style.background = email && state.settings.host ? '#63a36f' : '#98a39c';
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
        const result = (campaign.results || []).find((entry) => String(entry.email || '').toLowerCase() === target);
        if (result) {
            items.push({
                id: `camp-${campaign.id}`,
                timestamp: campaign.finishedAt || campaign.startedAt || campaign.updatedAt || '',
                kind: result.status === 'sent' ? 'Campaign sent' : 'Delivery failed',
                statusClass: result.status === 'sent' ? 'is-sent' : 'is-failed',
                subject: campaign.subject || campaign.name || 'Campaign',
                message: result.error ? `Error: ${result.error}` : `Delivered via "${campaign.name || campaign.subject}"`
            });
        }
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

function renderComposeAttachments() {
    const box = document.querySelector('#campaign-attachments-box');
    const items = state.composeDraft.attachments || [];
    box.innerHTML = items.map((file, idx) => `<span class="compose-attach-pill" title="${escapeHtml(file.path)}">
        <span>${escapeHtml(file.filename)} (${formatFileSize(file.size)})</span>
        <button type="button" data-remove-attachment="${idx}" aria-label="Remove ${escapeHtml(file.filename)}">×</button>
    </span>`).join('');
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
    const designEl = document.querySelector('#compose-design-editor');
    const htmlEl = document.querySelector('#compose-html-editor');
    const textEl = document.querySelector('#compose-text-editor');

    if (currentMode === 'design') {
        htmlEl.value = designEl.innerHTML;
        if (nextMode === 'text' && !textEl.value.trim()) {
            textEl.value = htmlToPlainTextClient(designEl.innerHTML);
        }
    } else if (currentMode === 'html') {
        designEl.innerHTML = sanitizeEditorHtml(htmlEl.value);
        if (nextMode === 'text' && !textEl.value.trim()) {
            textEl.value = htmlToPlainTextClient(htmlEl.value);
        }
    } else if (currentMode === 'text') {
        if ((nextMode === 'design' || nextMode === 'html') && !htmlEl.value.trim() && textEl.value.trim()) {
            const converted = plainTextToHtml(textEl.value);
            htmlEl.value = converted;
            designEl.innerHTML = converted;
        }
    }

    if (nextMode === 'design' && currentMode !== 'html' && htmlEl.value) {
        designEl.innerHTML = sanitizeEditorHtml(htmlEl.value);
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
        savedRange: null,
        spellcheck: true
    };

    document.querySelector('#campaign-id').value = campaign?.id || '';
    document.querySelector('#campaign-name').value = campaign?.name || '';
    document.querySelector('#campaign-category').value = campaign?.category || (state.activeCategory === 'All' ? 'All' : state.activeCategory);
    document.querySelector('#campaign-subject').value = campaign?.subject || '';

    const designEl = document.querySelector('#compose-design-editor');
    const htmlEl = document.querySelector('#compose-html-editor');
    const textEl = document.querySelector('#compose-text-editor');

    designEl.innerHTML = sanitizeEditorHtml(htmlContent);
    htmlEl.value = htmlContent;
    textEl.value = textContent;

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

function openSettings() {
    const settings = state.settings;
    document.querySelector('#setting-name').value = settings.senderName || '';
    document.querySelector('#setting-email').value = settings.email || '';
    document.querySelector('#setting-host').value = settings.host || '';
    document.querySelector('#setting-port').value = settings.port || 587;
    document.querySelector('#setting-secure').value = String(settings.secure === true);
    document.querySelector('#setting-username').value = settings.username || '';
    document.querySelector('#setting-password').value = '';
    document.querySelector('#smtp-result').textContent = '';
    document.querySelector('#smtp-result').classList.remove('error');
    showDialog('settings-dialog');
}

function settingsFromForm() {
    return {
        senderName: document.querySelector('#setting-name').value.trim(),
        email: document.querySelector('#setting-email').value.trim(),
        host: document.querySelector('#setting-host').value.trim(),
        port: Number(document.querySelector('#setting-port').value) || 587,
        secure: document.querySelector('#setting-secure').value === 'true',
        username: document.querySelector('#setting-username').value.trim(),
        password: document.querySelector('#setting-password').value
    };
}

async function startSelectedCampaign() {
    const campaign = state.campaigns.find((entry) => entry.id === state.selectedCampaignId);
    if (!campaign) {
        openCampaign();
        return;
    }
    const recipients = state.contacts.filter((contact) => contact.consent === true
        && contact.status === 'active'
        && (campaign.category === 'All' || contact.category === campaign.category));
    if (!recipients.length) {
        showMessage('No active, opted-in contacts match this campaign.', true);
        return;
    }
    const confirmed = window.confirm(`Send “${campaign.subject}” to ${recipients.length} opted-in contact${recipients.length === 1 ? '' : 's'}?`);
    if (!confirmed) return;
    try {
        await api.startCampaign(campaign.id);
        showMessage('Campaign started.');
    } catch (error) {
        displayError(error);
        if (error.message.includes('SMTP')) openSettings();
    }
}

document.addEventListener('click', async (event) => {
    const action = event.target.closest('[data-action]')?.dataset.action;
    if (action) {
        try {
            if (action === 'new-contact') openContact();
            if (action === 'import') openImportModal();
            if (action === 'compose') openCampaign();
            if (action === 'start') await startSelectedCampaign();
            if (action === 'stop') {
                await api.stopCampaign();
                showMessage('Stopping after the current message…');
            }
            if (action === 'settings') openSettings();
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

    if (!event.target.closest('.um-gear-wrap')) closeGearPopover();
    if (!event.target.closest('.compose-menu-group') && !event.target.closest('.compose-split-wrap') && !event.target.closest('#compose-tip-template-btn')) {
        closeComposeMenus();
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

    const campaignRow = event.target.closest('[data-campaign-id]');
    if (campaignRow) {
        state.selectedCampaignId = campaignRow.dataset.campaignId;
        renderCampaigns();
    }
});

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
            category: existing?.category || (state.activeCategory !== 'All' ? state.activeCategory : 'General'),
            consent,
            status: existing?.status || 'active',
            customFields: state.contactDraft.customFields,
            conversations: state.contactDraft.conversations
        });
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
        hideDialog('import-dialog');
        renderAll();
        showMessage(`Imported ${result.imported} contact${result.imported === 1 ? '' : 's'}; ${result.invalid} invalid and ${result.duplicates} duplicate row${result.duplicates === 1 ? '' : 's'} skipped.`);
    } catch (error) {
        showImportError(error.message || 'Could not import contacts.');
    }
});

document.addEventListener('keydown', (event) => {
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
});

async function saveComposeCampaign(startImmediately = false) {
    clearComposeError();
    const subject = document.querySelector('#campaign-subject').value.trim();
    const mode = state.composeDraft.mode;
    const designEl = document.querySelector('#compose-design-editor');
    const htmlEl = document.querySelector('#compose-html-editor');
    const textEl = document.querySelector('#compose-text-editor');

    const html = mode === 'design'
        ? designEl.innerHTML.trim()
        : (mode === 'html' ? htmlEl.value.trim() : '');
    const body = mode === 'text'
        ? textEl.value.trim()
        : htmlToPlainTextClient(html);

    if (!subject) {
        showComposeError('Enter a subject before saving.');
        document.querySelector('#campaign-subject').focus();
        return;
    }
    if ((mode === 'text' && !body) || (mode !== 'text' && !html && !body)) {
        showComposeError('Write a message before saving.');
        if (mode === 'design') designEl.focus();
        else if (mode === 'html') htmlEl.focus();
        else textEl.focus();
        return;
    }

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
            attachments: state.composeDraft.attachments
        });
        state.selectedCampaignId = savedId || state.campaigns[0]?.id || null;
        hideDialog('campaign-dialog');
        renderCampaigns();
        if (startImmediately) {
            await startSelectedCampaign();
        } else {
            showMessage('Campaign added to pending list.');
        }
    } catch (error) {
        showComposeError(error.message || 'Could not save campaign.');
        displayError(error);
    }
}

document.querySelector('#campaigns-body').addEventListener('dblclick', (event) => {
    const campaignRow = event.target.closest('[data-campaign-id]');
    if (!campaignRow) return;
    const campaign = state.campaigns.find((entry) => entry.id === campaignRow.dataset.campaignId);
    if (campaign) openCampaign(campaign);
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
                const content = mode === 'design'
                    ? document.querySelector('#compose-design-editor').innerHTML
                    : (mode === 'html'
                        ? document.querySelector('#compose-html-editor').value
                        : document.querySelector('#compose-text-editor').value);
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

document.querySelector('#compose-attach-btn').addEventListener('click', async () => {
    try {
        const res = await api.pickAttachments();
        if (res.cancelled) return;
        const existingPaths = new Set(state.composeDraft.attachments.map((item) => item.path));
        for (const file of res.files) {
            if (!existingPaths.has(file.path)) {
                state.composeDraft.attachments.push(file);
                existingPaths.add(file.path);
            }
        }
        renderComposeAttachments();
    } catch (error) {
        showComposeError(error.message || 'Could not attach file.');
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
designEditor.addEventListener('input', clearComposeError);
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

document.querySelector('#settings-form').addEventListener('submit', async (event) => {
    event.preventDefault();
    try {
        state.settings = await api.saveSettings(settingsFromForm());
        hideDialog('settings-dialog');
        renderSender();
        showMessage('Sender settings saved.');
    } catch (error) {
        document.querySelector('#smtp-result').textContent = error.message;
        document.querySelector('#smtp-result').classList.add('error');
    }
});

document.querySelector('#test-smtp').addEventListener('click', async () => {
    const result = document.querySelector('#smtp-result');
    result.textContent = 'Testing SMTP connection…';
    result.classList.remove('error');
    try {
        const response = await api.testSmtp(settingsFromForm());
        result.textContent = response.message;
    } catch (error) {
        result.textContent = error.message || 'SMTP connection failed.';
        result.classList.add('error');
    }
});

document.querySelector('#category-tab').addEventListener('click', () => {
    document.querySelector('#category-tab').classList.add('active');
    document.querySelector('#category-tab').setAttribute('aria-selected', 'true');
    document.querySelector('#sender-tab').classList.remove('active');
    document.querySelector('#sender-tab').setAttribute('aria-selected', 'false');
    elements.categoryList.hidden = false;
    elements.senderPanel.hidden = true;
});

document.querySelector('#sender-tab').addEventListener('click', () => {
    document.querySelector('#sender-tab').classList.add('active');
    document.querySelector('#sender-tab').setAttribute('aria-selected', 'true');
    document.querySelector('#category-tab').classList.remove('active');
    document.querySelector('#category-tab').setAttribute('aria-selected', 'false');
    elements.categoryList.hidden = true;
    elements.senderPanel.hidden = false;
});

api.onCampaignUpdate((updated) => {
    const index = state.campaigns.findIndex((campaign) => campaign.id === updated.id);
    if (index >= 0) state.campaigns[index] = updated;
    if (!state.selectedCampaignId) state.selectedCampaignId = updated.id;
    renderCampaigns();
    if (updated.status !== 'sending') showMessage(`Campaign ${updated.status}.`);
});

api.loadData().then((data) => {
    state.contacts = data.contacts || [];
    state.campaigns = data.campaigns || [];
    state.settings = data.settings || {};
    state.selectedCampaignId = state.campaigns[0]?.id || null;
    renderAll();
}).catch(displayError);