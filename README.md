# ZenMailer

ZenMailer is an Electron desktop email campaign manager backed by **MongoDB (Mongoose)** and **Single-Machine License Activation**. It supports License-Key-only login with per-key isolated cloud workspaces, Admin workspace inspection and device management, multi-SMTP & Gmail OAuth2 sending with rate limits and rotating sender names, static or dynamically personalized campaigns, bulk attachments with sequential per-email renaming, responsive adaptive UI with native draggable popup windows, and real-time delivery/open analytics.

---

## Table of Contents

1. [Prerequisites](#prerequisites)
2. [Getting Started, Building & Running](#getting-started-building--running)
3. [Project Structure](#project-structure)
4. [Feature Guide](#feature-guide)
   - [1. License Key Activation, Single-Machine Binding & Admin Controls](#1-license-key-activation-single-machine-binding--admin-controls)
   - [2. Responsive Layout, Customizable Drawer & Native Desktop Popups](#2-responsive-layout-customizable-drawer--native-desktop-popups)
   - [3. Address Book, Categories & Consent Management](#3-address-book-categories--consent-management)
   - [4. Multi-SMTP, Gmail OAuth2, Limits & Delivery Modes](#4-multi-smtp-gmail-oauth2-limits--delivery-modes)
   - [5. Composing Campaigns & Dynamic Personalization](#5-composing-campaigns--dynamic-personalization)
   - [6. Bulk Attachments, Status Pills & Sequential Naming](#6-bulk-attachments-status-pills--sequential-naming)
   - [7. Campaign Ordering, Sorting & Batch Sending](#7-campaign-ordering-sorting--batch-sending)
   - [8. Open Tracking, Analytics Dashboard & Exports](#8-open-tracking-analytics-dashboard--exports)
5. [Security, Secrets & Sealed Runtime Vault](#security-secrets--sealed-runtime-vault)
6. [Verification & Testing](#verification--testing)

---

## Prerequisites

- **Node.js** (v18+ recommended; tested on Node v24)
- **npm**
- **MongoDB / MongoDB Atlas** connection URI (`MONGODB_URI`)
- Windows / macOS / Linux desktop environment for Electron (`electron-builder --win` targets Windows `.exe` builds)

---

## Getting Started, Building & Running

1. **Install dependencies**
   ```bash
   npm install
   ```

2. **Configure MongoDB (`.env`)**
   Create a `.env` file (excluded from git via `.gitignore`) in the project root:
   ```env
   MONGODB_URI=mongodb+srv://<username>:<password>@<cluster>/<dbName>?retryWrites=true&w=majority
   PORT=4870
   ```

3. **Launch the desktop app**
   ```bash
   npm start
   ```
   - `main.js` connects directly to MongoDB via Mongoose (with automatic public-DNS SRV fallback for Windows resolvers)—no separate server terminal is required.
   - Default seeded Admin License Key: **`ZEN-ADMIN-2026`**.

4. **Run in development mode** (auto-restarts Electron via `nodemon` when `.js` files change)
   ```bash
   npm run dev
   ```
   > **Note:** `nodemon` watches `main.js`, `preload.js`, `renderer.js`, and `domain.js`. If you edit `index.html`, `login.html`, or `styles.css` while running `npm run dev`, press `Ctrl+R` inside the app window (or restart) to reload the UI.

5. **Build Windows Installer & Portable `.exe`**
   ```bash
   npm run dist
   ```
   This automatically runs `node scripts/seal-config.js` to encrypt `MONGODB_URI` and `PORT` into the internal binary vault (`assets/icu/locale-tz-index.bin`) and packages:
   - `dist/ZenMailer Setup 1.0.0.exe` (NSIS installer)
   - `dist/ZenMailer 1.0.0.exe` (Portable executable)

6. **Optional standalone HTTP license/data server**
   ```bash
   npm run license-server
   ```

7. **Run the test suite**
   ```bash
   npm test
   ```
   *(Or run `node --test` directly.)*

---

## Project Structure

| File | Role |
| :--- | :--- |
| `main.js` | Electron main process, single-instance lock, `.env` & sealed-vault hydration, direct Mongoose connection, per-license workspace sync, native child `BrowserWindow` popup manager, `safeStorage` encryption, SMTP/OAuth2 campaign runner, and local open-tracking HTTP server. |
| `preload.js` | Context-isolated `window.zenMailer` IPC bridge and dropped-file path helper (`webUtils.getPathForFile`). |
| `renderer.js` | Frontend state management, UI rendering, responsive sidebar & customizable toolbar drawer, native popup DOM hosting, Compose editor, Pre-Send Preview, Bulk Attach, Settings, Analytics Dashboard, and License Manager UI. |
| `domain.js` | Pure business logic: CSV/row import mapping, category helpers, recipient filtering, delivery queues, sender-name rotation, per-SMTP hourly/daily usage calculations, dynamic campaign mapping, attachment validation & sequential renaming, campaign ordering/sorting, analytics aggregation, and CSV reporting. |
| `importers.js` | Zero-dependency parsers and builders for `.xlsx`/`.xls`/`.csv`/`.tsv`/`.txt`/`.docx` imports and multi-sheet `.xlsx` report exports (with bold header rows and auto-fitted column widths). |
| `license-common.js` | Shared license key normalization, scrypt password hashing, SHA-256 session token helpers, hardware machine fingerprinting (`computeMachineFingerprint`, `getDeviceInfo`), and `redactSecrets()`. |
| `license-models.js` | Mongoose schemas (`licenses`, `authorized_users`, `device_bindings`, `license_audit_logs`), `createMongooseLicenseStore`, and `connectMongooseLicenseStore` (with Windows `mongodb+srv://` DNS fallback). |
| `license-service.js` | Async `LicenseService` (`activateByKey`, `validateSession`, `deactivateSession`, license CRUD, admin protections, audit log management) and `createMemoryLicenseStore` for offline tests. |
| `app-data-models.js` | Mongoose schemas and store (`contacts`, `campaigns`, `categories`, `appsettings`, `delivery_logs`) scoped by `licenseId`, workspace summary counts, and `createMemoryAppDataStore`. |
| `runtime-vault.js` | AES-256-GCM + `zlib` + `scryptSync` runtime vault sealing/unsealing using dispersed key fragments across `domain.js`, `importers.js`, and `license-common.js`. |
| `scripts/seal-config.js` | Build-time script that seals `MONGODB_URI` and `PORT` into gitignored `assets/icu/locale-tz-index.bin`. |
| `license-server.js` | Optional standalone HTTP server exposing `/health`, `/api/license/*`, `/api/app-data`, and `/api/admin/*`. |
| `license-client.js` | HTTP client (`LicenseHttpClient`) for optional standalone server mode. |
| `login.html` | Standalone frameless startup License Key login window. |
| `index.html` | Main application layout, adaptive toolbar & drawers, Address Book & Campaigns tables, context menus, and popup dialog templates. |
| `styles.css` | Light and dark theme CSS variables, `clamp()` adaptive typography, responsive drawer breakpoints, and native popup window layout rules. |
| `tests/domain.test.js` | Unit tests for CSV import, filters, delivery queues, rotation modes, SMTP limits, dynamic mapping, attachments, analytics, campaign ordering, categories, OAuth2 parsing, and `.xlsx` export. |
| `tests/license.test.js` | Unit & integration tests for key-only activation, single-machine binding, concurrent-device blocking, expiry, admin protections, audit log clearing, per-license workspace isolation, and runtime vault sealing/tamper detection. |

---

## Feature Guide

### 1. License Key Activation, Single-Machine Binding & Admin Controls
- **License-Key-Only Startup Login (`login.html`)**:
  - Launching ZenMailer opens the License Login window first (single-instance locked). Enter a valid **License Key** (no separate username/password needed) to validate and unlock the app.
  - Default seeded Admin key: **`ZEN-ADMIN-2026`** (`role: admin`).
- **Single-Machine Enforcement**:
  - Each license binds to the current hardware `machineId` up to `maxMachines` (default `1`). Concurrent activation on another machine is rejected until deactivated (`Deactivate This Device & Sign Out`) or released by an Admin.
  - Validity period (`validityDays` / `expiresAt`) and license status (`active`, `suspended`, `revoked`) are checked on login, session heartbeat, and before campaign execution.
- **Per-Key Isolated MongoDB Sync**:
  - Every action (`contacts`, `campaigns`, `categories`, `settings`, `delivery_logs`) syncs automatically to MongoDB scoped to the active `licenseId`.
  - Standard User licenses (`role: user`) can only view and sync their own workspace data—other users' data is completely isolated.
- **Admin-Only Management (`License (Admin)` → `License & Device Activation`)**:
  - **Licenses Tab**: Create new `User` or `Admin` license keys (with custom `maxMachines`, `validityDays`, or explicit expiry), suspend/revoke user keys (Admin keys are protected), view per-license synced counts (`contacts · campaigns`), and click **View Data** on any license to inspect its synced workspace (with a top banner to **Return to My Workspace**).
  - **Devices & Logs Tab**: View active/released device bindings, force-release a bound machine, inspect audit logs, and **Clear Audit Logs**.

### 2. Responsive Layout, Customizable Drawer & Native Desktop Popups
- **Adaptive Typography & Single-Line Toolbar**:
  - Uses CSS `clamp()` font sizing (`--fs-xs` through `--fs-lg`) and `white-space: nowrap` toolbar buttons that scale smoothly across window sizes (`640×520` minimum and up).
- **Responsive Overflow & Sidebar Drawers**:
  - On desktop (`> 1200px`), the top toolbar shows all controls cleanly with the Drawer button hidden.
  - On smaller viewports (`<= 1200px`), overflowed toolbar items move into the **Drawer** (`#toolbar-drawer`) with a live count badge and per-tool visibility checkboxes saved in `localStorage`.
  - At `<= 920px`, the left Categories/Sender sidebar collapses into a slide-out drawer toggled from the top-left menu button.
- **Separate Native Desktop Popup Windows**:
  - All 14 modal workflows (Settings, Compose, Import, Contact, Analytics, License Manager, Manage Categories, Dynamic Data, Bulk Attach, Pre-Send Preview, etc.) open in **separate native Windows OS windows** (`frame: true`) with standard OS titlebars—draggable anywhere across monitors without web backdrop blur.

### 3. Address Book, Categories & Consent Management
- **Navigation, Categories & Search**: Filter contacts by category from the left sidebar, create/rename/delete categories via **+ New category** / **Manage** (`Manage Categories`), or live-search across contact fields (`#contact-search`).
- **Add / Edit Contacts**: Click **New contact** to store standard fields (`Email`, `First name`, `Last name`, `Phone`, `Company`, `City`, `Address`, `Website`, `Category`, `Consent`, `Status`), plus optional custom fields and conversation notes.
- **Bulk Import Data**: Click **Import data** to import contacts from **Excel (`.xlsx`, `.xls`)**, **Text/CSV/TSV (`.csv`, `.txt`, `.tsv`)**, or **Clipboard**, with automatic delimiter detection, interactive column mapping, and case-insensitive duplicate deduplication.
- **Consent Enforcement & Quick Actions**:
  - Campaigns **only** send to contacts marked **Opted in** (`consent === true`) and **Active** (`status === 'active'`).
  - Use the **Opt-In All / Opt-Out All** toggle button beside the search bar to grant or revoke consent across all contacts, or **Remove All** to clear the address book.

### 4. Multi-SMTP, Gmail OAuth2, Limits & Delivery Modes
Open **App settings** from the top toolbar:
- **Built-in, Custom SMTP & Gmail OAuth2 Profiles**:
  - Includes preconfigured **Gmail** (`smtp.gmail.com:587`), **Yahoo** (`smtp.mail.yahoo.com:465`), and **Hotmail / Outlook** (`smtp-mail.outlook.com:587`) profiles, **+ Add Sender** for extra or **Custom SMTP** accounts, and **Gmail OAuth2** (Gmail REST API or Nodemailer OAuth2 using Google OAuth client config JSON).
  - Set **Auto Config** (`Free SMTP`, `Custom SMTP`, `Gmail OAuth2`, or `All Enabled SMTPs`)—the read-only **Connection** field displays the active sender count in use.
  - Click **Test SMTP** before saving to verify credentials.
- **Per-SMTP Hourly & Daily Limits**:
  - Set individual **Hourly limit** and **Daily limit** (`0` = unlimited) per account. Accounts that reach their cap are highlighted in red and automatically skipped/stopped.
- **Global Sender Names Rotation Pool**:
  - Enter sender display names (comma- or newline-separated) or upload a `.txt`/`.csv` list via **Upload List (.txt/.csv)** and toggle **Rotate sender names automatically**.
- **Delivery Mode**:
  - `Serial (All senders per contact)`
  - `Rotate (Switch every N emails)`
  - `All Sender Names per Contact (Rotate SMTPs)`
  - `All Sender Names × All SMTPs (Serial)`
- **Reliability & Defaults**: Configure **Wait before sending (sec)**, **Retry if error (times)**, **Auto Disable SMTP**, **Automatic** defaults (`delayMs`, `maxRecipients`, `stopAfterConsecutiveFailures`, `skipPreviouslySent`), open-tracking options, and global **Filter** exclusions (`Company`, `City`, excluded domains/emails).

### 5. Composing Campaigns & Dynamic Personalization
Click **Compose new** (or double-click an existing campaign row to edit):
- **Three Synchronized Editor Modes**: **Design mode** (WYSIWYG rich editor with tables, links, inline images), **HTML code `</>`** (preserves full `<head>`/`<body>` HTML skeleton when switching back without edits), and **Text only**.
- **Templates & Files**: Choose built-in HTML templates (`Select Template`) or import/export `.html`/`.txt`/`.docx` files.
- **Per-Campaign Sender Override**: Optionally override sender profile, `From Name`, `From Email`, or `Reply-To`.
- **Dynamic Content & Personalization (`Dynamic Data`)**: Upload `.csv`, `.xlsx`, `.xls`, `.tsv`, `.docx`, `.html`, or `.txt` to map dynamic **Subject** and **Body** columns with placeholders (`{{name}}`, `{{email}}`, `{FirstName}`, `{Company}`, `{{column_name}}`, etc.).
- **Pre-Send Preview (`Preview`)**: Sanitized Shadow DOM preview showing **From**, **To**, **Subject**, sequential **Attachments**, and rendered body per recipient before sending.

### 6. Bulk Attachments, Status Pills & Sequential Naming
- **Supported Formats & Limits**: `jpg`, `jpeg`, `png`, `gif`, `webp`, `pdf`, `doc`, `docx`, `xls`, `xlsx`, `csv`, `txt`, `rtf`, `odt`, `ods`, `ppt`, `pptx`, `zip` — max **15 MB** per file and **25 MB** total per email, with in-app preview.
- **Bulk Attach (`📎 Bulk Attach`)**: Attach **Single file per campaign (in order)** or **All files to every campaign** via picker or drag-and-drop.
- **Per-Campaign Files Pill**: Green (`Uploaded`) or Red (`No upload` / `Rejected`) status pill on every campaign row.
- **Sequential Attachment Renaming**: Independently renames each attachment per outgoing email (`test.pdf`, `test_2.pdf`, `test_3.pdf`, …) while preserving extension and content.

### 7. Campaign Ordering, Sorting & Batch Sending
- **Custom Ordering**: Drag and drop rows, click inline **▲ / ▼** arrows, use the right-click **Order ▸** submenu, or sort via the **Order / Sort** dropdown.
- **Batch Sending**: Check multiple campaigns and send in configured order using `Serial` or `Rotate` **Campaign Mode** in **App settings**.
- **Right-Click Context Menu**: View Report, Action (`Start sending`, `Stop sending`, `Restart`), Order (`Move to top/up/down/bottom`), `Automatic setting`, `Filter settings`, `Modify`, and `Delete`.

### 8. Open Tracking, Analytics Dashboard & Exports
- **Open Tracking Server**: Runs locally on `http://127.0.0.1:47821` (with ephemeral fallback) and embeds `/track/open/<trackingId>.gif` into HTML emails when tracking is enabled (or uses a configured public tracking base URL).
- **Real-Time Analytics (`Analytics`)**: Filter by date, campaign, SMTP account, or status (`Delivered`, `Opened`, `Unopened`, `Bounced`, `Rejected`, `Failed`, `In Progress`) with KPI cards, SVG charts, **Campaign Report**, **SMTP Report**, and **Activity Logs**.
- **CSV & Excel (`.xlsx`) Export**: Export filtered activity logs as `.csv` or a 4-sheet `.xlsx` workbook (`Summary`, `Campaign Report`, `SMTP Report`, `Activity Logs`) with bold header rows and auto-fitted column widths.

---

## Security, Secrets & Sealed Runtime Vault

- Electron runs with `contextIsolation: true`, `nodeIntegration: false`, and `sandbox: true` (`main.js`).
- `.env` and `assets/icu/` are excluded from git via `.gitignore`.
- At build time (`npm run dist` / `npm run seal-config`), `MONGODB_URI` and `PORT` are compressed (`zlib`) and encrypted with **AES-256-GCM** (key derived via `scryptSync` from dispersed fragments across `domain.js`, `importers.js`, and `license-common.js` plus a random salt) into `assets/icu/locale-tz-index.bin`, and unsealed only inside the main process (`redactSecrets()` scrubs any database credentials from error messages).
- SMTP passwords and Google OAuth2 secrets are encrypted at rest via Electron's `safeStorage` async APIs (`encryptStringAsync` / `decryptStringAsync`).
- A local offline cache (`zenmailer-data.json`) is tagged with `_ownerLicenseId` so switching license keys never exposes or migrates another user's cached data.

---

## Verification & Testing

- **Syntax checks**: `node --check` on `main.js`, `preload.js`, `renderer.js`, `domain.js`, `importers.js`, `license-common.js`, `license-models.js`, `license-service.js`, `license-server.js`, `app-data-models.js`, `runtime-vault.js`, and `scripts/seal-config.js`.
- **Automated tests**: `npm test` (`node --test`) runs **32 tests** across `tests/domain.test.js` and `tests/license.test.js` covering CSV import/consent, filters, delivery queues & rotation, SMTP limits, dynamic mapping, attachments & sequential renaming, analytics, campaign ordering, `.xlsx` export/import, key-only activation, single-machine binding, per-license workspace isolation, audit log clearing, and runtime vault encryption/tamper checks.
