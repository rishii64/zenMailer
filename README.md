# ZenMailer

ZenMailer is a local-first Electron desktop application for managing opted-in contact lists, configuring multiple SMTP accounts with rate limits and rotating sender names, composing static or dynamically personalized email campaigns, managing bulk attachments with sequential per-email renaming, and tracking real-time delivery analytics.

---

## Table of Contents

1. [Prerequisites](#prerequisites)
2. [Getting Started & Running the App](#getting-started--running-the-app)
3. [Project Structure](#project-structure)
4. [Feature Guide](#feature-guide)
   - [1. Address Book & Consent Management](#1-address-book--consent-management)
   - [2. Multi-SMTP Settings, Limits & Delivery Modes](#2-multi-smtp-settings-limits--delivery-modes)
   - [3. Composing Campaigns & Dynamic Personalization](#3-composing-campaigns--dynamic-personalization)
   - [4. Bulk Attachments, Status Pills & Sequential Naming](#4-bulk-attachments-status-pills--sequential-naming)
   - [5. Campaign Ordering, Sorting & Batch Sending](#5-campaign-ordering-sorting--batch-sending)
   - [6. Open Tracking, Analytics Dashboard & Exports](#6-open-tracking-analytics-dashboard--exports)
5. [Security & Local Storage](#security--local-storage)
6. [Verification & Testing](#verification--testing)

---

## Prerequisites

- **Node.js** (v18+ recommended; tested on Node v24)
- **npm**
- Windows / macOS / Linux desktop environment for Electron

---

## Getting Started & Running the App

1. **Install dependencies**
   ```bash
   npm install
   ```

2. **Launch the application**
   ```bash
   npm start
   ```

3. **Run in development mode** (auto-restarts Electron via `nodemon` when `.js` files change)
   ```bash
   npm run dev
   ```
   > **Note:** `nodemon` watches `main.js`, `preload.js`, `renderer.js`, and `domain.js`. If you edit `index.html` or `styles.css` while running `npm run dev`, press `Ctrl+R` inside the app window (or restart) to reload the UI.

4. **Run the unit test suite**
   ```bash
   npm test
   ```
   *(Or run `node --test` directly.)*

---

## Project Structure

| File | Role |
| :--- | :--- |
| `main.js` | Electron main process, IPC handlers, `safeStorage` encryption, SMTP transport & batch campaign runner, local open-tracking HTTP server, and persistence (`zenmailer-data.json`). |
| `preload.js` | Context-isolated `window.zenMailer` IPC bridge and dropped-file path helper (`webUtils.getPathForFile`). |
| `renderer.js` | Frontend state management, UI rendering, Compose rich-text/HTML editor, Pre-Send Preview, Bulk Attach modal, Settings modal, and Analytics Dashboard charts. |
| `domain.js` | Pure business logic: CSV/row import mapping, recipient filtering, delivery queues, sender-name rotation, per-SMTP hourly/daily usage calculations, dynamic campaign mapping, attachment validation & sequential renaming, campaign ordering/sorting, analytics aggregation, and CSV reporting. |
| `importers.js` | Zero-dependency parsers and builders for `.xlsx`/`.xls`/`.csv`/`.tsv`/`.txt`/`.docx` imports and multi-sheet `.xlsx` report exports (with bold header rows and auto-fitted column widths). |
| `index.html` | Application layout, toolbars, Address Book & Campaigns tables, context menus, and dialogs. |
| `styles.css` | Light and dark theme CSS variables, fixed sidebar & scrollable content layout, tables, pills, modals, and dashboard styles. |
| `tests/domain.test.js` | Unit tests covering parsing, filtering, delivery queues, rotation modes, SMTP limits, dynamic mapping, attachments, analytics, campaign ordering, and `.xlsx` export. |

---

## Feature Guide

### 1. Address Book & Consent Management
- **Fixed Navigation & Search**: Filter contacts by category from the fixed left sidebar (`.sidebar`), or live-search across contact fields using `#contact-search`.
- **Add / Edit Contacts**: Click **New contact** to store standard fields (`Email`, `First name`, `Last name`, `Phone`, `Company`, `City`, `Address`, `Website`, `Category`, `Consent`, `Status`), plus optional custom fields and conversation notes.
- **Bulk Import Data**: Click **Import data** to import contacts from **Excel (`.xlsx`, `.xls`)**, **Text/CSV/TSV (`.csv`, `.txt`, `.tsv`)**, or **Clipboard**, with automatic delimiter detection, interactive column mapping, and case-insensitive duplicate deduplication.
- **Consent Enforcement & Quick Actions**:
  - Campaigns **only** send to contacts marked **Opted in** (`consent === true`) and **Active** (`status === 'active'`).
  - Use the **Opt-In All / Opt-Out All** toggle button beside the search bar to grant or revoke consent across all contacts, or **Remove All** to clear the address book.

### 2. Multi-SMTP Settings, Limits & Delivery Modes
Open **App settings** from the top toolbar:
- **Built-in & Custom SMTP Profiles**:
  - Includes preconfigured **Gmail** (`smtp.gmail.com:587`), **Yahoo** (`smtp.mail.yahoo.com:465`), and **Hotmail / Outlook** (`smtp-mail.outlook.com:587`) profiles, plus **+ Add Sender** to add extra Gmail/Yahoo/Hotmail or **Custom SMTP** accounts.
  - Set **Auto Config** (`Free SMTP`, `Custom SMTP`, or `All Enabled SMTPs`)—the read-only **Connection** field displays the active SMTP count in use.
  - Click **Test SMTP** before saving to verify credentials (`nodemailer.verify()`).
  - Passwords are encrypted at rest using Electron's `safeStorage` async APIs (`encryptStringAsync` / `decryptStringAsync`).
- **Per-SMTP Hourly & Daily Limits**:
  - Set individual **Hourly limit** and **Daily limit** (`0` = unlimited) per SMTP account.
  - Usage refreshes live while sending and on a 10-second interval while Settings is open. Accounts that reach their hourly or daily cap are highlighted in red and automatically skipped/stopped (without falling back to unlimited defaults).
- **Global Sender Names Rotation Pool**:
  - Enter sender display names (comma- or newline-separated) or upload a `.txt`/`.csv` list via **Upload List (.txt/.csv)**.
  - Check **Rotate sender names automatically** to cycle through names across outgoing emails.
- **Delivery Mode** (how contacts, active SMTPs, and global sender names combine):
  - `Serial (All senders per contact)`: Every active SMTP sends to each opted-in recipient.
  - `Rotate (Switch every N emails)`: Distributes recipients across active SMTPs, switching every **Rotate per SMTP** emails.
  - `All Sender Names per Contact (Rotate SMTPs)`: Fires one email per global sender name to each contact while rotating across active SMTPs every `N` emails.
  - `All Sender Names × All SMTPs (Serial)`: Fires one email per global sender name from every active SMTP to each contact.
  - **Rotate per SMTP** is automatically enabled only for Rotate delivery modes and visually disabled for Serial modes.
- **Reliability & Defaults**: Configure **Wait before sending (sec)**, **Retry if error (times)**, **Auto Disable SMTP** (disables an SMTP profile after `N` continuous errors), **Automatic** defaults (`delayMs`, `maxRecipients`, `stopAfterConsecutiveFailures`, `skipPreviouslySent`), open-tracking options, and global **Filter** exclusions (`Company`, `City`, excluded domains/emails).

### 3. Composing Campaigns & Dynamic Personalization
Click **Compose new** (or double-click an existing campaign row to edit):
- **Three Synchronized Editor Modes**:
  - **Design mode**: WYSIWYG rich editor with font family/size, bold/italic/underline, alignment, lists, colors, links, tables (insert/add/remove rows & columns), inline images, and spellcheck.
  - **HTML code `</>`**: Raw HTML editor with quick formatting helpers. Switching between **HTML code → Design mode → HTML code** without making edits preserves your original full `<head>`/`<body>` HTML skeleton.
  - **Text only**: Plain-text message editor.
- **Templates & Files**: Choose built-in HTML templates (`Select Template`) or import/export `.html`/`.txt` files from the **File** menu.
- **Per-Campaign Sender Override**: Optionally override the sender SMTP profile, `From Name`, `From Email`, or `Reply-To` in **Settings → Sender Override**.
- **Dynamic Content & Personalization (`Dynamic Data`)**:
  - Upload tabular datasets (`.csv`, `.xlsx`, `.xls`, `.tsv`) or document templates (`.docx`, `.html`, `.txt`).
  - Configure **Static** vs **Dynamic** per-row **Subject** and **Email body** sources, header toggle, comma-separated name expansion, and recipient source (`Email` column vs Address Book merge).
  - Map columns to built-in placeholders (`{{name}}`, `{{email}}`, `{FirstName}`, `{LastName}`, `{FullName}`, `{Company}`, `{City}`) and custom column placeholders (`{{column_name}}`).
- **Pre-Send Preview (`Preview`)**:
  - Opens a sanitized Shadow DOM preview modal displaying **From**, **To**, **Subject**, sequential **Attachments**, and rendered HTML/text body for each queued recipient (`‹ Previous` / `Next ›`) before saving or sending.

### 4. Bulk Attachments, Status Pills & Sequential Naming
Manage campaign attachments either in the **Compose** modal (`Attach File`) or across multiple campaigns from the **Campaigns** header:
- **Supported Formats & Limits**:
  - Allowed formats: `jpg`, `jpeg`, `png`, `gif`, `webp`, `pdf`, `doc`, `docx`, `xls`, `xlsx`, `csv`, `txt`, `rtf`, `odt`, `ods`, `ppt`, `pptx`, `zip`.
  - Limits: **15 MB** max per file and **25 MB** max total per email.
  - Click the eye (`👁`) icon on any attachment chip to preview images, PDFs, or text/CSV/DOCX/XLSX contents in-app.
- **Bulk Attach (`📎 Bulk Attach`, beside `Order: Custom`)**:
  - Target **Checked campaigns**, the **Selected campaign**, or **All campaigns**.
  - Select multiple files or **drag and drop** files directly onto the dropzone.
  - Choose **Assignment mode**:
    - **Single file per campaign (in order)**: Assigns File 1 → Campaign 1, File 2 → Campaign 2, File 3 → Campaign 3 following your configured campaign order, with a live **Order Mapping Preview**.
    - **All files to every campaign**: Attaches all selected files to every targeted campaign (with an option to merge or replace existing attachments).
- **Per-Campaign Files Status Pill**:
  - Every campaign row shows a **Files** pill:
    - **Green (`Uploaded` / `Uploaded (N)`)**: Valid file(s) attached and ready.
    - **Red (`Not uploaded`)**: No files attached to the campaign.
    - **Red (`Rejected`)**: Attachment rejected (unsupported format, oversized, or missing on disk; hover for exact reason).
  - Click any row's pill to open **Bulk Attach** directly for that campaign.
- **Sequential Attachment Renaming**:
  - When **Sequential rename per email** is checked, each attachment is renamed independently per outgoing email while keeping its original extension and file content intact:
    - Email 1: `test.pdf`
    - Email 2: `test_2.pdf`
    - Email 3: `test_3.pdf`
    - Email 4: `test_4.pdf`

### 5. Campaign Ordering, Sorting & Batch Sending
- **Custom Ordering**:
  - **Drag and drop** campaign rows to arrange their exact sending sequence.
  - Use the inline **▲ / ▼** arrows in the **Order** column, or right-click a campaign and use the **Order ▸** submenu (`Move to top`, `Move up`, `Move down`, `Move to bottom`).
  - Use the **Order / Sort** dropdown (`#campaign-sort-select`) for one-click sorting by `Subject (A–Z)`, `Subject (Z–A)`, `Pending / Draft first`, `Most Recipients`, `Newest first`, or `Oldest first`.
  - Custom order is persisted to disk (`campaigns:reorder`), and reordering is locked while sending is active.
- **Single or Multi-Campaign Sending**:
  - Check one or more campaigns (or use the header **Select All** checkbox) and click **Start now** / **Start N campaigns**. If none are checked, the highlighted row is used.
  - Batch sending always respects your configured campaign sequence (not checkbox click order).
  - Configure **Campaign Mode** in **App settings**:
    - `Serial (One campaign after another)`: Completes Campaign 1, then Campaign 2, etc.
    - `Rotate (Switch campaign every N emails)`: Interleaves outgoing emails across selected campaigns every **Rotate per campaign** emails.
- **Right-Click Context Menu**: View Report, Action (`Start sending`, `Stop sending`, `Restart`), Order (`Move to top/up/down/bottom`), `Automatic setting`, `Filter settings`, `Modify`, and `Delete`.

### 6. Open Tracking, Analytics Dashboard & Exports
- **Open Tracking Server**:
  - Automatically starts a local HTTP tracking-pixel server on `http://127.0.0.1:47821` (with automatic ephemeral fallback port if `47821` is occupied) and embeds `/track/open/<trackingId>.gif` into HTML emails when tracking is enabled.
  - Clearly separates **Delivered** (`sent`) from **Read / Opened** (`opened`, `openedCount`, `openedAt`), as well as **Bounced** (`550–553` / mailbox errors) vs **Rejected** (`535`/`554`/auth/policy/limit errors).
  - *(For opens from external recipients over the internet, configure a public base URL forwarding `/track/open/...` under **Settings → Automatic → Public tracking base URL**.)*
- **Real-Time Analytics Dashboard (`Dashboard`)**:
  - Filter by date range, campaign, SMTP account, or status (`All`, `Delivered`, `Opened`, `Unopened`, `Bounced`, `Rejected`, `Failed`, `In Progress`).
  - View 6 live KPI cards, SVG breakdown & daily trend charts, **Campaign Report**, **SMTP Report**, and **Activity Logs**.
- **CSV & Excel (`.xlsx`) Export**:
  - Export filtered activity logs as `.csv`, or export a 4-sheet `.xlsx` workbook (`Summary`, `Campaign Report`, `SMTP Report`, `Activity Logs`) formatted with **bold header rows** and **auto-fitted column widths**.

---

## Security & Local Storage

- Electron runs with `contextIsolation: true`, `nodeIntegration: false`, and `sandbox: true` (`main.js`).
- All contacts, campaigns, settings, and delivery logs are stored locally in `zenmailer-data.json` inside Electron's `userData` directory.
- SMTP passwords are never exposed back to the renderer and are encrypted at rest via `safeStorage`.

---

## Verification & Testing

- Syntax checks: `node --check` on `domain.js`, `importers.js`, `main.js`, `preload.js`, and `renderer.js`.
- Unit tests: `npm test` (`node --test tests/domain.test.js`) covers CSV import/consent, filters, delivery queues & rotation modes, SMTP limits, dynamic mapping, attachments & sequential renaming, bulk ordered assignment, analytics, campaign ordering, and `.xlsx` export/import.
