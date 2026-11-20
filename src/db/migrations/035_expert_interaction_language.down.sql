DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM experts WHERE interaction_language <> 'en')
    OR EXISTS (SELECT 1 FROM expert_web_link_challenges WHERE interaction_language <> 'en')
    OR EXISTS (SELECT 1 FROM whatsapp_invitations WHERE interaction_language <> 'en')
    OR EXISTS (SELECT 1 FROM calls WHERE interaction_language <> 'en') THEN
    RAISE EXCEPTION 'Cannot remove saved specialist interaction languages or localized interaction history';
  END IF;
END $$;

ALTER TABLE calls DROP COLUMN interaction_language;
ALTER TABLE whatsapp_invitations DROP COLUMN interaction_language;
ALTER TABLE expert_web_link_challenges DROP COLUMN interaction_language;
ALTER TABLE experts DROP COLUMN interaction_language;
