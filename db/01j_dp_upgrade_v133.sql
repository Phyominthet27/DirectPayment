/* Direct Payment v1.33 - the Cashier's reason for paying to another bank account (schema dp, database processapproval)
   Run after 01f (v1.29). Safe to run again: only a column is added, no row is changed.
   - bank_change_reason on dp.requests (Supplier form) and dp.request_lines (sub-expense lines), next to
     cashier_bank, cashier_bank_account, bank_changed_by, bank_changed_at. Optional, NULL = no reason given

   Without this file the website still works: the reason is then only in dp.history. */
BEGIN;

ALTER TABLE dp.requests      ADD COLUMN IF NOT EXISTS bank_change_reason VARCHAR(500);
ALTER TABLE dp.request_lines ADD COLUMN IF NOT EXISTS bank_change_reason VARCHAR(500);

COMMIT;
