ALTER TABLE expert_pre_registrations ADD COLUMN phone text NOT NULL DEFAULT ''
  CHECK (phone = btrim(phone) AND char_length(phone) <= 40 AND
    (phone = '' OR (phone ~ '^\+?[0-9() .-]+$' AND
      char_length(regexp_replace(phone, '[^0-9]', '', 'g')) BETWEEN 7 AND 15)));
