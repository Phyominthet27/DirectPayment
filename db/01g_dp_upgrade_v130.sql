/* Direct Payment v1.30 - supplier bank accounts (schema dp, database processapproval)
   Run ONCE, after 01f_dp_upgrade_v129.sql. Then run 04_dp_supplier_banks_data.sql.
   - dp.payee_banks: each account now belongs to a supplier (+ branch, BP code, bank or wallet)
   - dp.payee_contacts: contact person, phone, e-mail, company registration no
   Stops, and changes nothing, if dp.payee_banks already has rows. */
BEGIN;

DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM dp.payee_banks) THEN
        RAISE EXCEPTION 'dp.payee_banks already has rows - nothing was changed. Check them first.';
    END IF;
END $$;

ALTER TABLE dp.payee_banks
    ADD COLUMN supplier_name  VARCHAR(200) NOT NULL,
    ADD COLUMN branch_code    VARCHAR(10)  NOT NULL,                  -- 'HO' (YGN sheet) or a branch code, as in dp.branches
    ADD COLUMN bp_code        VARCHAR(20),
    ADD COLUMN account_type   VARCHAR(6)   NOT NULL DEFAULT 'BANK',   -- BANK | WALLET (KBZPay)
    ADD COLUMN check_note     TEXT,                                   -- why Finance must check it; NULL = nothing found
    ADD COLUMN source_row     VARCHAR(30),                            -- Excel sheet and row, e.g. 'YGN row 71'
    ADD COLUMN updated_at     TIMESTAMP    NOT NULL DEFAULT now(),
    DROP CONSTRAINT uq_dp_payee_banks,                                -- one account can serve several suppliers
    ADD CONSTRAINT uq_dp_payee_banks UNIQUE (supplier_name, branch_code, bank_name, account_no),
    ADD CONSTRAINT ck_dp_payee_banks_type CHECK (account_type IN ('BANK', 'WALLET')),
    ADD CONSTRAINT ck_dp_payee_banks_digits CHECK (account_no ~ '^[0-9]+$'),
    -- an account can be switched on only when its bank is known and a wallet has a Myanmar mobile number
    ADD CONSTRAINT ck_dp_payee_banks_active CHECK (NOT is_active OR (bank_name <> 'Unknown bank'
        AND (account_type <> 'WALLET' OR account_no ~ '^09[0-9]{7,9}$')));

CREATE INDEX ix_dp_payee_banks_supplier ON dp.payee_banks (supplier_name, branch_code) WHERE is_active;

CREATE TABLE dp.payee_contacts (
    supplier_name    VARCHAR(200)  NOT NULL,
    branch_code      VARCHAR(10)   NOT NULL,
    department       VARCHAR(50)   NOT NULL DEFAULT '',               -- YGN sheet: procurement | CS | FM
    bp_code          VARCHAR(20),
    company_reg_no   VARCHAR(100),
    contact_person   VARCHAR(200),
    contact_number   VARCHAR(200),
    email            VARCHAR(500),
    updated_at       TIMESTAMP     NOT NULL DEFAULT now(),
    CONSTRAINT pk_dp_payee_contacts PRIMARY KEY (supplier_name, branch_code, department)
);

COMMIT;
