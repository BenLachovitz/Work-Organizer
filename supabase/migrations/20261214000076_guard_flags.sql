-- ============================================================================
-- Migration 76 : guard_flags -- manager-only, per-guard scheduling settings
--
-- First flag: no_minimum_guarantee ("ללא התחייבות לכמות"). The scheduler does
-- not penalise a marked guard for getting fewer than their כמות, so unmarked
-- guards are taken care of first.
--
-- A separate table rather than a profiles column: profiles_read (migration 3)
-- lets every signed-in guard read every column of every profile, and who is
-- marked here must stay between managers.
-- ============================================================================

CREATE TABLE guard_flags (
  guard_id             UUID PRIMARY KEY REFERENCES profiles(id) ON DELETE CASCADE,
  no_minimum_guarantee BOOLEAN NOT NULL DEFAULT FALSE
);

ALTER TABLE guard_flags ENABLE ROW LEVEL SECURITY;

CREATE POLICY guard_flags_manager_only ON guard_flags
  FOR ALL TO authenticated
  USING (is_manager())
  WITH CHECK (is_manager());

REVOKE ALL ON guard_flags FROM anon;
