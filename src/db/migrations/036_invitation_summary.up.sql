ALTER TABLE whatsapp_invitations ADD COLUMN summary text;
-- Pending legacy envelopes use the previous question footer and cannot be re-bound safely.
UPDATE channel_outbox SET state='cancelled', failure_code='INVITATION_VERSION_CHANGED'
WHERE state='pending' AND source_key IN (SELECT 'whatsapp-invitation:' || id::text FROM whatsapp_invitations WHERE state IN ('pending','accepted'));
UPDATE whatsapp_invitations SET state='invalidated' WHERE state IN ('pending','accepted');
