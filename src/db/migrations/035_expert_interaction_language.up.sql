ALTER TABLE experts ADD COLUMN interaction_language text NOT NULL DEFAULT 'en'
  CHECK (interaction_language IN ('en', 'pt-BR'));

ALTER TABLE expert_web_link_challenges ADD COLUMN interaction_language text NOT NULL DEFAULT 'en'
  CHECK (interaction_language IN ('en', 'pt-BR'));

-- Keep the language fixed for accepted invitations, active sessions and queued messages.
ALTER TABLE whatsapp_invitations ADD COLUMN interaction_language text NOT NULL DEFAULT 'en'
  CHECK (interaction_language IN ('en', 'pt-BR'));

ALTER TABLE calls ADD COLUMN interaction_language text NOT NULL DEFAULT 'en'
  CHECK (interaction_language IN ('en', 'pt-BR'));
