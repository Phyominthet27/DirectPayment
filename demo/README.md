# Direct Payment – demo

One website for the 5 Direct Payment Power Apps (HO, Marketing, Supplier, BR, Marketing BR).
Fake users. Without a database: fake requests in the browser, nothing is sent anywhere. Same look as Promotion Approval
(`src/styles.css` is copied from PromotionApprovalForm/frontend).

## Run

```
cd C:\MyFolder\DirectPayment\demo
npm install
npm run dev
```
Open http://localhost:5190 and pick a demo user.

On a server (AWS test server): `npm ci`, `npm run build`, then `node server.js`.
`.env` in this folder: `PORT=8130` (the port the admin gives) and `ANTHROPIC_API_KEY=` (empty = no AI check).

Database: `DB_HOST`, `DB_PORT`, `DB_NAME`, `DB_USER`, `DB_PASSWORD` in `.env` → the New request page takes the
approval route from `dp.route_preview` (tag "Database"). Empty `DB_HOST` = the demo's own rules.
Save draft writes `dp.requests` (DRAFT) + lines, files, invoice payments, AI check; Submit calls `dp.submit_request`
(form number + `dp.steps`). If the database refuses, the request is not submitted and the reason is shown.
Edit request / Cancel request (requester, before anyone acts): `dp.reopen_request` + `dp.submit_request` (same form
number) / `dp.cancel_request`.
Since 31-Dec-26 every screen reads the requests from the database, and approve / reject / paid (`dp.decide_step`), the GL
and bank changes and the approver's AI check are saved there (`server/dbApprovals.mjs`). Needs `db/01h_dp_upgrade_v131.sql`.
At the Cashier step, **Change** next to a bank account picks another saved account of the same supplier, with an optional reason.
It is saved together with **Mark as paid** (`cashier_bank`, `cashier_bank_account`, `bank_change_reason` of the line; the requester's
own account stays), and not at all with a reject. The reason column needs `db/01j_dp_upgrade_v133.sql`.

## Admin pages
Pick **Demo Admin** in the user list. The server refuses every admin call without the session it gives that user; for the other
users `#/admin` is only the main menu. Needs `db/01i_dp_upgrade_v132.sql`; without it the pages only show the data.

**No password is asked while `ADMIN_PASSWORD` (`.env`) is empty**, so anyone who can open the website can change bank accounts and
routes. Limit who can open it, or fill in a password (8 characters or more) and restart.

| Page | What it changes |
|---|---|
| Supplier banks | Bank accounts and wallets, contacts |
| Suppliers | Local or import, on or off |
| GL accounts | GL of each sub expense, GL of each supplier |
| Approval routes | Approvers per amount tier (Supporting, Marketing), Supplier steps, "Charged to", check a route |
| Approvers | Names, emails, temporary approvers, give all routes to someone else |
| Branches, Amount limits, Expense types, Who may do what | As named |
| Change history | Every change: when, who, before, after |

- The form reads these lists from the database (`POST /api/db/lists`) and picks up a change within about 30 seconds. The lists in
  `src/data.js` are only used without a database.
- Forms already in approval keep their approvers: `dp.steps` is a copy made at submit.
- The history shows "Demo Admin" for everybody. With `ADMIN_PASSWORD` it shows the name that the person typed at sign-in.
- Not on these pages, because the form's rules depend on them: payment types, currencies, wallet services, departments.
- Code: `server/masterData.mjs`, `server/formLists.mjs`, `src/pages/AdminData.jsx`, `src/pages/AdminRoutes.jsx`.

## Email notifications
| When | Who gets an email |
|---|---|
| Submit, or an edited form sent again | the first approver of the route only (and the temporary approver of that step, if there is one) |
| Approve | the next approver + the requester |
| Reject | the requester, with the reason |
| Mark as paid | the requester |

Each email has an overview of the form (no bank account numbers) and **Open form**, which opens `APP_URL/#/requests/<form number>`.

To turn it on:
1. Run `db/01h_dp_upgrade_v131.sql` in the database.
2. Fill in `APP_URL`, `MAIL_FROM` and one way to send (SMTP or Microsoft 365) in `.env`; restart.
3. Pick **Demo Admin**, open **Email notifications**, type your own address as the test address, switch **Send emails** on, and submit a form.
4. When it works, choose **The real people** there.

Emails start switched off and in test mode, so the real approvers get nothing by accident. They are sent after the request is
saved: a mail problem never stops a request. A failed email is tried 3 times, then listed on the admin page with the reason and
**Send again**. Code: `server/mail.mjs`, `server/admin.mjs`, `src/pages/Admin.jsx`.

**There is no real login yet.** Anyone who can open the website can pick a demo user, approve, and see every request. The
requesters are demo users without a mailbox, so in "real people" mode only approvers get emails. Add the company login before go-live;
then call `dp.decide_step` with `p_demo = FALSE` (`server/dbApprovals.mjs`), so only the step's own approver can decide.

## The idea
Two questions replace 5 apps:
1. **What are you paying?** Expense / Marketing / Supplier payment
2. **Head office or a branch?** (from the user's profile, can be changed)

The answers decide which boxes appear and the approval route (`buildRoute` in `src/data.js`).

## AI check (approvers only: amount vs invoices)
Requesters see no AI. At Submit the attachments are saved in `uploads/<form id>/`.
On the request page an **approver** clicks **Check with AI**: Claude (`claude-opus-5-5`) reads every
invoice / receipt (one or many, also several in one PDF), the server adds the totals and compares the sum
with the form's Amount. Supporting papers (waybills...) and duplicates are not counted.
**"Need human validation"** for handwritten or corrected invoices, unreadable totals, duplicates or
other currencies. Information only - the approver decides. The inbox shows a tag with the result.
Description checks (topic, date, payee) come later.

To turn it on:
1. Copy `.env.example` to `.env` in this folder.
2. Put your key after `ANTHROPIC_API_KEY=`.
3. Restart the demo (`npm run dev`).

The key stays on this PC (the check runs in the dev server, `server/checkInvoice.mjs`).
The files themselves are sent to Anthropic's API. Excel files are not read. Limit ~30 MB of files per check.

## Files
- `src/data.js` – rules (kinds, route, form number, amount in words) + sample data
- `src/pages/NewRequest.jsx` – the one form
- `src/pages/Approvals.jsx`, `RequestDetail.jsx` – approve / reject / mark as paid
- `src/pages/HowItWorks.jsx` – old app → new form table (good for presenting)
