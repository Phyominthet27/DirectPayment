/* Direct Payment v1.32 - admin pages for the setup data (schema dp, database processapproval)
   Run after 01g (v1.30) and 01h (v1.31). Safe to run again: nothing is deleted, no setup row is changed.
   Run it BEFORE the website that needs it.
   - dp.admin_log : every change made on the admin pages: when, who, what it was, what it is now
   - the website's database user may change the setup tables (supplier banks, approvers, routes, GL accounts ...)

   After the first change on the admin pages, 02_dp_starting_data.sql stops instead of overwriting those changes. */
BEGIN;

DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns
                   WHERE table_schema = 'dp' AND table_name = 'payee_banks' AND column_name = 'supplier_name') THEN
        RAISE EXCEPTION 'Run 01g_dp_upgrade_v130.sql first - nothing was changed.';
    END IF;
END $$;

CREATE TABLE IF NOT EXISTS dp.admin_log (
    log_id      BIGINT        GENERATED ALWAYS AS IDENTITY,
    changed_at  TIMESTAMP     NOT NULL DEFAULT now(),
    changed_by  VARCHAR(100),                             -- the name typed at the admin sign-in
    area        VARCHAR(30)   NOT NULL,                   -- banks | approvers | supporting | marketing | gl ...
    action      VARCHAR(10)   NOT NULL,                   -- ADD | CHANGE | REMOVE
    item        VARCHAR(500)  NOT NULL,                   -- what was changed, in words
    before_row  JSONB,                                    -- NULL = added
    after_row   JSONB,                                    -- NULL = removed
    CONSTRAINT pk_dp_admin_log PRIMARY KEY (log_id),
    CONSTRAINT ck_dp_admin_log_action CHECK (action IN ('ADD', 'CHANGE', 'REMOVE'))
);

-- same owner and same users as dp.requests (when another user, e.g. postgres, runs this file)
DO $$
DECLARE
    v_owner NAME;
    g       RECORD;
    t       TEXT;
BEGIN
    SELECT pg_get_userbyid(relowner) INTO v_owner FROM pg_class WHERE oid = 'dp.requests'::regclass;
    IF v_owner <> current_user THEN
        EXECUTE format('ALTER TABLE dp.admin_log OWNER TO %I', v_owner);
    END IF;
    FOR g IN SELECT DISTINCT a.grantee::regrole::TEXT AS who
             FROM pg_class c CROSS JOIN LATERAL aclexplode(c.relacl) a
             WHERE c.oid = 'dp.requests'::regclass AND a.privilege_type = 'INSERT' AND a.grantee <> 0 AND a.grantee <> c.relowner
    LOOP
        EXECUTE format('GRANT SELECT, INSERT ON dp.admin_log TO %s', g.who);       -- the history can be read and added to, not changed
        FOREACH t IN ARRAY ARRAY['approvers', 'amount_tiers', 'rule_supporting', 'rule_marketing', 'rule_supplier', 'rule_charged_to',
                                 'branches', 'suppliers', 'supplier_gl', 'expense_types', 'sub_expense_types', 'step_permissions',
                                 'payee_banks', 'payee_contacts']
        LOOP
            IF to_regclass('dp.' || t) IS NOT NULL THEN
                EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON dp.%I TO %s', t, g.who);
            END IF;
        END LOOP;
    END LOOP;
END;
$$;

COMMIT;
