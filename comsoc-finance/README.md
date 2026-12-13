# COMSOC Financial Management

React and Tailwind render the finance workspace. The Cloudflare Worker validates requests and enforces Treasurer and Auditor permissions. D1 stores the financial records and the receipt files.

## Start locally

Run these commands from the `comsoc-finance` directory:

```powershell
npm.cmd ci
npm.cmd run db:migrate
npm.cmd run setup:local
npm.cmd run dev
```

1. `ci` installs the versions in the lockfile.
2. `db:migrate` applies the numbered migrations to local D1. Run it again when a migration is added.
3. `setup:local` creates an ignored `.dev.vars` file with a random setup key. It preserves an existing file.
4. `dev` starts Vite and the Worker. Open the address printed in the terminal. On first use, copy the value of `SETUP_KEY` from `.dev.vars` into the setup page and choose separate passwords for Treasurer and Auditor. Each password must have at least 12 characters. Then sign in.

The dev server uses local storage. When working with actual records, keep the server on loopback. To back up the local database and receipts together, stop the server and copy the ignored `.wrangler/state` directory to a private location. Restore that copy only while the server is stopped. Keep backups and `.dev.vars` outside source control.

After signing in, choose a saved workspace or use the plus button to create one. Each workspace saves its own Ledger, allocations, opening balances, and reconciliation data in D1. Receipt files are stored privately in D1, up to 1 MB each and 200 MB in total. Deleting a statement frees its receipt files. Wait for the saving indicator to clear before closing the app. If another tab changed the same statement, reload the saved version before entering further changes.

The workspace chooser lists saved statements. Reports visualize cash flow and event budgets, and offer a consolidated CSV export.

## Workflows

- **Treasurer and Auditor** can both add and edit records. Only the Auditor can verify or flag a transaction, and never one they recorded. Each transaction's activity history and each cash count can be added to but not edited or removed.
- **General Ledger** lists the newest entries first. Add income, expenses, transfers, loans, and adjustments. An expense can be paid, to pay, or to reimburse. Settle it later with **Record payment**. Reverse a paid transaction with a reason. Its amounts cannot be edited.
- **Receipts:** attach up to 10 photos or PDFs to one transaction, and choose which items each one covers. Add more later from the transaction details. The **Receipts** page groups them by event.
- **Final Allocation** holds each event's budget and its allotted items, such as Decorations under Paskuhan. When you add an expense for that event, pick the allotted item on each item row, and it is deducted under that line. Items you already entered can be linked from **Allotted items** in the transaction details. An item can only link to allotted items in its own category.
- **Cash & GCash** shows account movements. Use it to record funds received or a balance correction. Its **Cash counts** section records a counted balance and its difference without changing the ledger. **Receipt storage** usage is in the account menu.
- **Reports** visualize cash flow and event budgets and offer a consolidated CSV export.
- **Account settings** change your display name and password. On the sign-in page, type the username (`treasurer` or `auditor`) so the browser can save the password. Tick **Keep me signed in** to stay signed in for 30 days instead of 8 hours.

## Verify

`npm.cmd test` builds the client and Worker, then runs tests against new, isolated D1 and R2 stores. They cover sign-in and lockout, roles and verification, multiple receipts, allotted-item links, protected history and cash counts, storage limits, and the ledger math. Your local finance data is outside the test stores.

## Host without R2

The production environment uses a separate hosted D1 database with no R2 bucket. Receipts are stored in D1, as they are locally.

Sign in with `npx.cmd wrangler login`. Create the `comsoc-finance-hosted` D1 database on the intended account and set its ID in `env.production.d1_databases` in `wrangler.jsonc`. Apply the migrations to that database with `npx.cmd wrangler d1 migrations apply DB --env production --remote`. Use `npm.cmd run build:hosted` to check the production build and `npm.cmd run deploy` to publish it. Set a new `SETUP_KEY` as a Worker secret for the deployed Worker before creating its first Treasurer and Auditor accounts.

The hosted database starts empty apart from migration seed data. Existing local statements, accounts, and receipts stay in local storage until explicitly migrated.
