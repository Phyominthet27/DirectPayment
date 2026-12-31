# Direct Payment – PostgreSQL database (schema `dp`)

Run these in database **processapproval**, in this order (pgAdmin, DBeaver or psql):

| File | What it does |
|---|---|
| `01a_dp_transaction_tables.sql` | Only the request tables (requests, lines, steps, files ...). Safe to run again. |
| `01_dp_schema.sql` | Creates schema `dp`: rule tables + functions (+ request tables if missing). Run **once**. |
| `01b_dp_upgrade_v125.sql` | Only if `01_dp_schema.sql` v1.24 (or older) was already run: brings it to v1.25. |
| `01c_dp_upgrade_v126.sql` | Only if v1.25 was already run: adds `invoice_amount` + `pay_percent` (part payment) to `requests` and `request_lines`. |
| `01d_dp_upgrade_v127.sql` | Only if v1.26 was already run: Edit request (`dp.reopen_request`; `dp.submit_request` keeps the form number). |
| `01e_dp_upgrade_v128.sql` | Only if v1.27 was already run: Bill to for PG = "Pahtama Group". |
| `01f_dp_upgrade_v129.sql` | Only if v1.28 was already run: Principal + Brand optional on Supporting lines; Cashier may change the payee bank (`dp.change_line_bank` / `dp.change_request_bank`). |
| `01g_dp_upgrade_v130.sql` | Every database, new ones too, after the files above: supplier bank accounts (`dp.payee_banks` per supplier, `dp.payee_contacts`). Run it **before** the website that needs it. |
| `01h_dp_upgrade_v131.sql` | Every database, new ones too, after `01f`: approve / reject (`dp.decide_step`) and email notifications (`dp.email_settings`, `dp.email_log`). Safe to run again. Run it **before** the website that needs it. |
| `01i_dp_upgrade_v132.sql` | Every database, new ones too, after `01g` and `01h`: change history of the admin pages (`dp.admin_log`) and the rights the website needs to change the setup tables. Safe to run again. Without it the admin pages only show the data. |
| `01j_dp_upgrade_v133.sql` | Every database, new ones too, after `01f`: the Cashier's reason for paying to another bank account (`bank_change_reason`). Safe to run again. Without it the reason is only in `dp.history`. |
| `02_dp_starting_data.sql` | Lists, amount tiers, approvers, branches, suppliers, approval rules. Can be run again; requests are not touched. Stops when these were changed on the admin pages. |
| `03_dp_check_routes.sql` | Read-only check: `dp.route_preview()` vs the demo's routes. The last result must say **mismatches = 0**. |

Each file runs in one transaction: if something fails, nothing is changed.

psql example:
```
psql -h <host> -p <port> -U <user> -d processapproval -v ON_ERROR_STOP=1 -f 01_dp_schema.sql
```

## New CSV export from SharePoint?
1. Put the CSVs in `C:\MyFolder\DirectPayment\master doc` (same file names)
2. `node make_db_sql.mjs` (makes 02 and 03 again)
3. Run 02, then 03

## Tables
- **Rules:** `approvers`, `amount_tiers`, `rule_supporting`, `branches` (BICApproversList + HO cashier), `rule_marketing`, `rule_charged_to`, `rule_supplier`, `suppliers`
- **Lists:** `lists`, `expense_types`, `sub_expense_types` (**sample GL codes** until the real GL mapping comes), `payee_banks` (supplier bank accounts, only `is_active` rows are offered; the real rows are **never** in this repository), `payee_contacts`, view `v_marketing_brands`
- **Requests:** `requests` (drafts = status `DRAFT`), `request_lines`, `steps`, `files`, `ai_checks`, `invoice_payments`, `history`
- **Admin pages:** `admin_log` (every change: when, who, before, after). The pages change the rule and list tables above, `supplier_gl` and `step_permissions`
- **Emails:** `email_settings` (one row: the switches of the admin page), `email_log` (each email: waiting, sent, failed, skipped)

## Functions
- `dp.tier_of(amount, currency)` → `'T2'`
- `dp.route_preview(kind, branch_code, bu, expense_type, department, principal, brand, amount, currency, budget_source)` → the approval chain
- `dp.submit_request(request_id, by_email)` → checks the draft, gives the form number (`DPF-HO-50001`), copies the chain into `steps`
- `dp.decide_step(request_id, step_no, approve, by_email, remarks, demo)` → approves / rejects the waiting step; the last step = `PAID`

## Before go-live
- `SELECT setval('dp.form_no_seq', <last Power Apps number>);` so numbers continue from the old apps
- Still open: Supplier Account check rule (Power App has 4 people), `supplier_gl`, real GL codes (admin pages → GL accounts)
- `02_dp_starting_data.sql` contains approver e-mails – keep it inside the company
