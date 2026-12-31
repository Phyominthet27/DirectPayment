/* Direct Payment v1.31 - approve / reject in the database + e-mail notifications (schema dp, database processapproval)
   Run after 01f (v1.29); 01g is not needed first. Safe to run again: nothing is deleted, the settings are kept.
   Run it BEFORE the website that needs it.
   - dp.decide_step      : approve / reject the waiting step; the last step = PAID
   - dp.email_settings   : the admin page's switches (one row). E-mails start switched OFF and in "test address only"
   - dp.email_log        : every notification: waiting, sent, failed, skipped */
BEGIN;

CREATE TABLE IF NOT EXISTS dp.email_settings (
    id            INT           NOT NULL DEFAULT 1,
    is_on         BOOLEAN       NOT NULL DEFAULT FALSE,     -- the main switch
    to_approver   BOOLEAN       NOT NULL DEFAULT TRUE,      -- a form waits for this approver
    to_requester  BOOLEAN       NOT NULL DEFAULT TRUE,      -- the form was approved / rejected / paid
    test_only     BOOLEAN       NOT NULL DEFAULT TRUE,      -- TRUE = every e-mail goes to test_to, never to the real people
    test_to       VARCHAR(254),
    updated_at    TIMESTAMP     NOT NULL DEFAULT now(),
    CONSTRAINT pk_dp_email_settings PRIMARY KEY (id),
    CONSTRAINT ck_dp_email_settings_one CHECK (id = 1),
    CONSTRAINT ck_dp_email_settings_test CHECK (NOT is_on OR NOT test_only OR test_to IS NOT NULL)
);
INSERT INTO dp.email_settings (id) VALUES (1) ON CONFLICT (id) DO NOTHING;

CREATE TABLE IF NOT EXISTS dp.email_log (
    email_id      BIGINT        GENERATED ALWAYS AS IDENTITY,
    request_id    BIGINT,                                   -- NULL = a test e-mail from the admin page
    form_id       VARCHAR(30),
    audience      VARCHAR(10)   NOT NULL,                   -- APPROVER | REQUESTER | TEST
    event         VARCHAR(12)   NOT NULL,                   -- SUBMITTED | RESUBMITTED | APPROVED | REJECTED | PAID | TEST
    step_no       INT,                                      -- APPROVER: the step that waits
    to_name       VARCHAR(200),
    to_email      VARCHAR(254),                             -- who it is for
    sent_to       VARCHAR(254),                             -- where it really went (the test address in test mode)
    subject       VARCHAR(300)  NOT NULL,
    body_html     TEXT          NOT NULL,
    body_text     TEXT          NOT NULL,
    status        VARCHAR(10)   NOT NULL DEFAULT 'QUEUED',  -- QUEUED | SENDING | SENT | FAILED | SKIPPED
    note          TEXT,                                     -- why it failed / was skipped
    attempts      INT           NOT NULL DEFAULT 0,
    created_at    TIMESTAMP     NOT NULL DEFAULT now(),
    next_try_at   TIMESTAMP     NOT NULL DEFAULT now(),
    claimed_at    TIMESTAMP,
    sent_at       TIMESTAMP,
    CONSTRAINT pk_dp_email_log PRIMARY KEY (email_id),
    CONSTRAINT fk_dp_email_log_request FOREIGN KEY (request_id) REFERENCES dp.requests (request_id) ON DELETE CASCADE,
    CONSTRAINT ck_dp_email_log_audience CHECK (audience IN ('APPROVER', 'REQUESTER', 'TEST')),
    CONSTRAINT ck_dp_email_log_status CHECK (status IN ('QUEUED', 'SENDING', 'SENT', 'FAILED', 'SKIPPED'))
);
CREATE INDEX IF NOT EXISTS ix_dp_email_log_waiting ON dp.email_log (next_try_at) WHERE status IN ('QUEUED', 'SENDING');
CREATE INDEX IF NOT EXISTS ix_dp_email_log_request ON dp.email_log (request_id);

-- decide_step: approve or reject the step that waits now. Returns the request's new status: IN_APPROVAL | REJECTED | PAID.
-- p_step_no = the step the person saw on the screen: when somebody else was faster, nothing changes and they are told.
-- p_demo = TRUE: the website has no real login yet, so its demo users act for the approver (their demo e-mail is recorded).
--          With a real login call it with FALSE: then only the step's approver or temporary approver may decide.
-- Example: SELECT dp.decide_step(7, 1, TRUE, 'approver@example.com', 'OK');
CREATE OR REPLACE FUNCTION dp.decide_step(p_request_id BIGINT, p_step_no INT, p_approve BOOLEAN, p_by_email VARCHAR,
                                          p_remarks TEXT DEFAULT NULL, p_demo BOOLEAN DEFAULT FALSE)
RETURNS VARCHAR LANGUAGE plpgsql AS $$
DECLARE
    r         dp.requests%ROWTYPE;
    s         dp.steps%ROWTYPE;
    v_next    INT;
    v_status  VARCHAR;
    v_by      VARCHAR;
    v_remarks TEXT := NULLIF(btrim(COALESCE(p_remarks, '')), '');
BEGIN
    SELECT * INTO r FROM dp.requests WHERE request_id = p_request_id FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Request % not found', p_request_id; END IF;
    IF r.status <> 'IN_APPROVAL' THEN
        RAISE EXCEPTION '% is already %', COALESCE(r.form_id, p_request_id::TEXT), lower(replace(r.status, '_', ' '));
    END IF;
    SELECT * INTO s FROM dp.steps WHERE request_id = p_request_id AND status = 'PENDING' ORDER BY step_no LIMIT 1;
    IF NOT FOUND THEN RAISE EXCEPTION '% has no step waiting', r.form_id; END IF;
    IF p_step_no IS DISTINCT FROM s.step_no THEN
        RAISE EXCEPTION '% was decided already. It now waits for % (%)', r.form_id, s.approver_name, s.role;
    END IF;
    IF p_approve IS NULL THEN RAISE EXCEPTION 'Approve or reject?'; END IF;
    IF COALESCE(btrim(p_by_email), '') = '' THEN RAISE EXCEPTION 'Who decides? (no e-mail)'; END IF;
    IF NOT p_demo AND NOT (lower(p_by_email) = lower(s.approver_email) OR lower(p_by_email) = lower(s.temp_approver_email)) IS TRUE THEN
        RAISE EXCEPTION 'Only the % (% or the temporary approver) can decide now', s.role, s.approver_name;
    END IF;
    IF NOT p_approve AND v_remarks IS NULL THEN RAISE EXCEPTION 'A reason is required to reject %', r.form_id; END IF;

    v_by := CASE WHEN lower(p_by_email) = lower(COALESCE(s.temp_approver_email, '')) THEN s.temp_approver_name ELSE s.approver_name END
            || ' (' || s.role || ')';
    UPDATE dp.steps
    SET status = CASE WHEN p_approve THEN 'APPROVED' ELSE 'REJECTED' END, acted_at = now(), acted_by_email = p_by_email, remarks = v_remarks
    WHERE request_id = p_request_id AND step_no = s.step_no;

    IF p_approve THEN
        SELECT min(step_no) INTO v_next FROM dp.steps WHERE request_id = p_request_id AND status = 'WAITING';
        IF v_next IS NOT NULL THEN
            UPDATE dp.steps SET status = 'PENDING', assigned_at = now() WHERE request_id = p_request_id AND step_no = v_next;
        END IF;
    END IF;
    v_status := CASE WHEN NOT p_approve THEN 'REJECTED' WHEN v_next IS NULL THEN 'PAID' ELSE 'IN_APPROVAL' END;

    UPDATE dp.requests
    SET status = v_status, current_step_no = CASE WHEN v_status = 'IN_APPROVAL' THEN v_next END,
        finished_at = CASE WHEN v_status = 'IN_APPROVAL' THEN NULL ELSE now() END, updated_at = now()
    WHERE request_id = p_request_id;
    INSERT INTO dp.history (request_id, action, by_name, by_email, comment)
    VALUES (p_request_id, CASE v_status WHEN 'REJECTED' THEN 'Rejected' WHEN 'PAID' THEN 'Paid' ELSE 'Approved' END, v_by, p_by_email, v_remarks);
    RETURN v_status;
END;
$$;

-- same owner and same users as dp.requests (when another user, e.g. postgres, runs this file)
DO $$
DECLARE
    v_owner NAME;
    g       RECORD;
BEGIN
    SELECT pg_get_userbyid(relowner) INTO v_owner FROM pg_class WHERE oid = 'dp.requests'::regclass;
    IF v_owner <> current_user THEN
        EXECUTE format('ALTER TABLE dp.email_settings OWNER TO %I', v_owner);
        EXECUTE format('ALTER TABLE dp.email_log OWNER TO %I', v_owner);
        EXECUTE format('ALTER FUNCTION dp.decide_step(BIGINT, INT, BOOLEAN, VARCHAR, TEXT, BOOLEAN) OWNER TO %I', v_owner);
    END IF;
    FOR g IN SELECT DISTINCT a.grantee::regrole::TEXT AS who
             FROM pg_class c CROSS JOIN LATERAL aclexplode(c.relacl) a
             WHERE c.oid = 'dp.requests'::regclass AND a.privilege_type = 'INSERT' AND a.grantee <> 0 AND a.grantee <> c.relowner
    LOOP
        EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON dp.email_settings, dp.email_log TO %s', g.who);
    END LOOP;
END;
$$;

COMMIT;
