# SplitClone — Mobile-First Splitwise Clone (Google Sheets + Drive + Apps Script)

A mobile-first Progressive Web App (PWA) for splitting group and non-group bills with **100% integer paise/cents financial accuracy**, greedy debt simplification, and zero backend hosting costs.

## Architecture
- **Frontend:** React 19 + TypeScript + Tailwind CSS v4 + Vite + Zod + Lucide Icons
- **Financial Engine:** `src/lib/finance.ts` (unit-tested with Vitest in `src/lib/finance.test.ts`)
- **Backend Bridge:** `backend/Code.gs` (Google Apps Script Web App with `LockService`, salted SHA-256 passwords, auto-initialized 4-tab schema, and Google Drive receipt storage)

---

## 5-Step Deployment Checklist

1. **Create the Google Sheet Database**
   - Open [sheets.new](https://sheets.new) and create a new Google Spreadsheet (e.g., `SplitClone Database`).
   - Do **not** manually create tabs — `Code.gs` automatically verifies and creates `Users`, `Groups`, `Expenses`, and `Settlements` with exact headers on the first request.

2. **Add `Code.gs` to Apps Script**
   - Inside your Google Sheet, click **Extensions → Apps Script**.
   - Delete any placeholder code in `Code.gs`, paste the entire contents of `backend/Code.gs`, and press **Save (Ctrl+S)**.

3. **Deploy as a Web App**
   - Click **Deploy → New deployment → Select type: Web app**.
   - Set **Execute as:** `Me (your Google account)`.
   - Set **Who has access:** `Anyone` (required so your friends' phones can call the API without Google OAuth prompts).
   - Click **Deploy**, authorize the Sheets & Drive permissions when prompted, and copy the resulting `https://script.google.com/macros/s/.../exec` URL.

4. **Connect the Frontend to Your Web App URL**
   - **Option A (Pre-configured for all friends):** Create a `.env` file (or add an Environment Variable in Vercel/GitHub Actions) with:
     ```env
     VITE_APPS_SCRIPT_URL=https://script.google.com/macros/s/YOUR_ID/exec
     ```
   - **Option B (Runtime setup):** Open the app, click **Google Apps Script Setup** on the Login screen, paste your `/exec` URL, and click **Save URL**.

5. **Publish to Vercel or GitHub Pages & Install on Phone**
   - **Vercel:** Push this folder to GitHub, import the repo in Vercel (Framework Preset: `Vite`, Build Command: `npm run build`, Output Directory: `dist`), add `VITE_APPS_SCRIPT_URL`, and deploy.
   - **GitHub Pages:** Run `npm run build` and publish the `dist/` folder (already configured with `base: './'` for subpath hosting).
   - **Install as PWA:** Open the deployed URL on your phone (Chrome → *Add to Home Screen* / Safari → *Share → Add to Home Screen*).

---

## Local Development & Testing

```bash
npm install
npm test        # Runs Vitest financial math & debt simplification test suite
npm run dev     # Starts local dev server (supports built-in Demo Mode!)
npm run build   # Type-checks and builds production bundle into dist/
```
