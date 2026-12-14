-- ============================================================================
-- Migration 77 : the notification week must still be accepting submissions
--
-- notification_tick() and send-notifications both picked "the open week" as
-- the earliest roster_weeks row with status='open', without looking at its
-- deadline. A week a manager reopens by hand carries status_overridden_at, so
-- ensure_roster_weeks() never locks it again: it stays 'open' for good once
-- its deadline passes. Week 2026-10-18, reopened on 24 October, did exactly
-- that. From then on every tick compared the reminders against a deadline in
-- the past (no reminder ever due again), and every Sunday broadcast was
-- claimed against that same old week, so claim_notification_send() skipped
-- each guard who had already had one.
--
-- "Open" now means what it means in is_week_open() and in the app: status
-- 'open' AND the deadline still ahead. Defined once here, used by both.
-- ============================================================================

CREATE OR REPLACE FUNCTION public.notification_week()
RETURNS TABLE (week_start DATE, submission_deadline TIMESTAMPTZ)
LANGUAGE SQL STABLE SET search_path = public, pg_temp AS $$
  SELECT w.week_start, w.submission_deadline
    FROM roster_weeks w
   WHERE w.status = 'open' AND w.submission_deadline > NOW()
   ORDER BY w.week_start ASC
   LIMIT 1;
$$;

REVOKE ALL ON FUNCTION public.notification_week() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.notification_week() TO authenticated;


-- Same body as migration 42's, except for where v_deadline comes from.
CREATE OR REPLACE FUNCTION public.notification_tick()
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp, cron
AS $$
DECLARE
  v_url      TEXT;
  v_secret   TEXT;
  v_headers  JSONB;
  v_deadline TIMESTAMPTZ;
BEGIN
  SELECT notify_url, cron_secret INTO v_url, v_secret FROM notification_secrets WHERE id;

  IF v_url IS NULL OR v_secret IS NULL OR v_url = '' OR v_secret = '' THEN
    RETURN; -- not configured yet -- see notification_secrets' comment
  END IF;
  v_headers := jsonb_build_object('Content-Type', 'application/json', 'x-cron-secret', v_secret);

  IF public.broadcast_due() THEN
    PERFORM net.http_post(url := v_url, headers := v_headers, body := jsonb_build_object('type', 'broadcast'));
  END IF;

  SELECT w.submission_deadline INTO v_deadline FROM public.notification_week() w;

  IF v_deadline IS NOT NULL THEN
    IF public.reminder_due(v_deadline, INTERVAL '24 hours') THEN
      PERFORM net.http_post(url := v_url, headers := v_headers, body := jsonb_build_object('type', 'reminder_24h'));
    END IF;
    IF public.reminder_due(v_deadline, INTERVAL '2 hours') THEN
      PERFORM net.http_post(url := v_url, headers := v_headers, body := jsonb_build_object('type', 'reminder_2h'));
    END IF;
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION public.notification_tick() FROM PUBLIC, anon, authenticated;
