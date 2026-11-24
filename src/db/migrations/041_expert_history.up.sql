-- E26 M26.2: the specialist's history, read through three SECURITY DEFINER functions. The portal role holds no grant on
-- answer_feedback (its assessment mixes the criteria and the specialist comment with the private comment and the safety
-- signals), so these functions are the only way it reads an evaluation, and they return the criteria and the specialist
-- comment only. Each one finds the specialist by expert_accounts.user_id and never receives an expert id (D-E26-2).
--
-- A session is a call that has an investigation (the evaluation hangs from it); an answer is a specialist message with
-- release_status not_required or released, evaluated by the agent-origin row of the same answer and version (D-E26-1).
-- Session state, by precedence (D-E26-4): none (no answers), pending (an answer without evaluation while the
-- investigation is draft, active or paused), missing (the same with the investigation completed or cancelled),
-- attention (a criterion partially_met or not_met), ok. The criteria are read by direct expression inside a LATERAL, never
-- by an aggregating CTE joined to the list or by jsonb_each_text (E26 achado 16: 1.5 s against 0.13 s). No new index (achado 18).

CREATE FUNCTION expert_history_list(p_user text, p_q text, p_since timestamptz, p_status text, p_sort text, p_limit int, p_offset int)
RETURNS TABLE(call_id uuid, started_at timestamptz, title text, answers int, rated int, attention int, met int, assessed int, state text, total bigint)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public SET plan_cache_mode = force_custom_plan AS $$
#variable_conflict use_column
DECLARE
  v_q text;
BEGIN
  IF p_status IS NULL OR p_status NOT IN ('all', 'ok', 'attention', 'nofb') THEN
    RAISE EXCEPTION 'EXPERT_HISTORY_STATUS_INVALID' USING ERRCODE = '22023';
  END IF;
  IF p_sort IS NULL OR p_sort NOT IN ('recent', 'old', 'attention') THEN
    RAISE EXCEPTION 'EXPERT_HISTORY_SORT_INVALID' USING ERRCODE = '22023';
  END IF;
  IF p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 100 OR p_offset IS NULL OR p_offset < 0 THEN
    RAISE EXCEPTION 'EXPERT_HISTORY_PAGE_INVALID' USING ERRCODE = '22023';
  END IF;
  -- Accent-insensitive search without an extension (D-E26-7): the same translate on both sides, the term's LIKE wildcards escaped.
  v_q := translate(lower(btrim(coalesce(p_q, ''))), 'áàâãäéèêëíìîïóòôõöúùûüçÁÀÂÃÄÉÈÊËÍÌÎÏÓÒÔÕÖÚÙÛÜÇ',
    'aaaaaeeeeiiiiooooouuuuc' || 'aaaaaeeeeiiiiooooouuuuc');
  v_q := replace(replace(replace(v_q, '\', '\\'), '%', '\%'), '_', '\_');
  RETURN QUERY
  WITH sess AS (
    SELECT c.id, c.created_at, inv.state AS inv_state, NULLIF(btrim(i.summary), '') AS title
    FROM expert_accounts ea
    JOIN calls c ON c.expert_id = ea.expert_id
    JOIN investigations inv ON inv.id = c.investigation_id
    LEFT JOIN whatsapp_invitations i ON i.id = c.whatsapp_invitation_id
    WHERE ea.user_id = p_user
      AND (p_since IS NULL OR c.created_at >= p_since)
      AND (v_q = '' OR translate(lower(i.summary), 'áàâãäéèêëíìîïóòôõöúùûüçÁÀÂÃÄÉÈÊËÍÌÎÏÓÒÔÕÖÚÙÛÜÇ',
        'aaaaaeeeeiiiiooooouuuuc' || 'aaaaaeeeeiiiiooooouuuuc') LIKE '%' || v_q || '%')
  ),
  cls AS (
    SELECT s.id, s.created_at, s.title, a.answers, a.rated, a.attention, a.met, a.assessed,
      CASE WHEN a.answers = 0 THEN 'none'
           WHEN a.answers > a.rated AND s.inv_state IN ('draft', 'active', 'paused') THEN 'pending'
           WHEN a.answers > a.rated THEN 'missing'
           WHEN a.attention > 0 THEN 'attention'
           ELSE 'ok' END AS state
    FROM sess s
    CROSS JOIN LATERAL (
      SELECT count(m.id)::int AS answers, count(f.id)::int AS rated,
        coalesce(sum((f.assessment #>> '{criteria,relevance}' IN ('partially_met', 'not_met'))::int
                   + (f.assessment #>> '{criteria,completeness}' IN ('partially_met', 'not_met'))::int
                   + (f.assessment #>> '{criteria,clarity}' IN ('partially_met', 'not_met'))::int
                   + (f.assessment #>> '{criteria,usefulness}' IN ('partially_met', 'not_met'))::int), 0)::int AS attention,
        coalesce(sum((f.assessment #>> '{criteria,relevance}' = 'met')::int
                   + (f.assessment #>> '{criteria,completeness}' = 'met')::int
                   + (f.assessment #>> '{criteria,clarity}' = 'met')::int
                   + (f.assessment #>> '{criteria,usefulness}' = 'met')::int), 0)::int AS met,
        coalesce(sum((f.assessment #>> '{criteria,relevance}' IN ('met', 'partially_met', 'not_met'))::int
                   + (f.assessment #>> '{criteria,completeness}' IN ('met', 'partially_met', 'not_met'))::int
                   + (f.assessment #>> '{criteria,clarity}' IN ('met', 'partially_met', 'not_met'))::int
                   + (f.assessment #>> '{criteria,usefulness}' IN ('met', 'partially_met', 'not_met'))::int), 0)::int AS assessed
      FROM messages m
      LEFT JOIN answer_feedback f ON f.answer_id = m.id AND f.answer_version = m.version AND f.origin = 'agent'
      WHERE m.call_id = s.id AND m.author = 'expert' AND m.release_status IN ('not_required', 'released')
    ) a
  )
  SELECT cls.id, cls.created_at, cls.title, cls.answers, cls.rated, cls.attention, cls.met, cls.assessed, cls.state,
    count(*) OVER ()
  FROM cls
  WHERE p_status = 'all'
    OR (p_status = 'ok' AND cls.state = 'ok')
    OR (p_status = 'attention' AND cls.state = 'attention')
    OR (p_status = 'nofb' AND cls.state NOT IN ('ok', 'attention'))
  ORDER BY CASE WHEN p_sort = 'attention' THEN cls.attention END DESC NULLS LAST,
           CASE WHEN p_sort = 'old' THEN cls.created_at END ASC,
           cls.created_at DESC, cls.id
  LIMIT p_limit OFFSET p_offset;
END $$;

-- The criteria by month (UTC month of the session start) and level, over the sessions the list would show with the same
-- filters. Only evaluated criteria count: not_assessed is left out, so it is never part of "met out of assessed".
CREATE FUNCTION expert_history_summary(p_user text, p_q text, p_since timestamptz, p_status text)
RETURNS TABLE(month text, criterion text, level text, n int)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public SET plan_cache_mode = force_custom_plan AS $$
#variable_conflict use_column
DECLARE
  v_q text;
BEGIN
  IF p_status IS NULL OR p_status NOT IN ('all', 'ok', 'attention', 'nofb') THEN
    RAISE EXCEPTION 'EXPERT_HISTORY_STATUS_INVALID' USING ERRCODE = '22023';
  END IF;
  v_q := translate(lower(btrim(coalesce(p_q, ''))), 'áàâãäéèêëíìîïóòôõöúùûüçÁÀÂÃÄÉÈÊËÍÌÎÏÓÒÔÕÖÚÙÛÜÇ',
    'aaaaaeeeeiiiiooooouuuuc' || 'aaaaaeeeeiiiiooooouuuuc');
  v_q := replace(replace(replace(v_q, '\', '\\'), '%', '\%'), '_', '\_');
  RETURN QUERY
  WITH sess AS (
    SELECT c.id, c.created_at, inv.state AS inv_state
    FROM expert_accounts ea
    JOIN calls c ON c.expert_id = ea.expert_id
    JOIN investigations inv ON inv.id = c.investigation_id
    LEFT JOIN whatsapp_invitations i ON i.id = c.whatsapp_invitation_id
    WHERE ea.user_id = p_user
      AND (p_since IS NULL OR c.created_at >= p_since)
      AND (v_q = '' OR translate(lower(i.summary), 'áàâãäéèêëíìîïóòôõöúùûüçÁÀÂÃÄÉÈÊËÍÌÎÏÓÒÔÕÖÚÙÛÜÇ',
        'aaaaaeeeeiiiiooooouuuuc' || 'aaaaaeeeeiiiiooooouuuuc') LIKE '%' || v_q || '%')
  ),
  -- One pass over the answers of the sessions in scope: the window sums classify each session without a second scan.
  ans AS (
    SELECT s.id, s.created_at, s.inv_state, f.assessment,
      count(*) OVER (PARTITION BY s.id) AS answers, count(f.id) OVER (PARTITION BY s.id) AS rated,
      sum(coalesce((f.assessment #>> '{criteria,relevance}' IN ('partially_met', 'not_met'))::int, 0)
        + coalesce((f.assessment #>> '{criteria,completeness}' IN ('partially_met', 'not_met'))::int, 0)
        + coalesce((f.assessment #>> '{criteria,clarity}' IN ('partially_met', 'not_met'))::int, 0)
        + coalesce((f.assessment #>> '{criteria,usefulness}' IN ('partially_met', 'not_met'))::int, 0)) OVER (PARTITION BY s.id) AS attention
    FROM sess s
    JOIN messages m ON m.call_id = s.id AND m.author = 'expert' AND m.release_status IN ('not_required', 'released')
    LEFT JOIN answer_feedback f ON f.answer_id = m.id AND f.answer_version = m.version AND f.origin = 'agent'
  ),
  shown AS (
    SELECT a.created_at, a.assessment FROM ans a
    -- The session states the list filters by: ok and attention need every answer evaluated, nofb is any answer without one.
    WHERE a.assessment IS NOT NULL AND (p_status = 'all'
      OR (p_status = 'ok' AND a.answers = a.rated AND a.attention = 0)
      OR (p_status = 'attention' AND a.answers = a.rated AND a.attention > 0)
      OR (p_status = 'nofb' AND a.answers > a.rated))
  )
  SELECT to_char(sh.created_at AT TIME ZONE 'UTC', 'YYYY-MM'), v.criterion, v.level, count(*)::int
  FROM shown sh
  CROSS JOIN LATERAL (VALUES
    ('relevance', sh.assessment #>> '{criteria,relevance}'),
    ('completeness', sh.assessment #>> '{criteria,completeness}'),
    ('clarity', sh.assessment #>> '{criteria,clarity}'),
    ('usefulness', sh.assessment #>> '{criteria,usefulness}')) AS v(criterion, level)
  WHERE v.level IN ('met', 'partially_met', 'not_met')
  GROUP BY 1, 2, 3
  ORDER BY 1, 2, 3;
END $$;

-- One session of the account: the header, the rounds in order and the neighbours in the list order (created_at DESC, id).
-- A session of another account and an id that does not exist both return no row. With no answers the header is the only row,
-- its round columns null. A round is a released answer with the question it replied to (the evaluated question, or else the
-- latest question before the answer) and, when the agent evaluated it, the four criteria and the specialist comment.
CREATE FUNCTION expert_history_session(p_user text, p_call uuid)
RETURNS TABLE(title text, started_at timestamptz, state text, wa_accepted boolean, previous_call_id uuid, next_call_id uuid,
  round int, question text, question_at timestamptz, answer text, answer_at timestamptz,
  relevance text, completeness text, clarity text, usefulness text, specialist_comment text, answer_state text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  WITH me AS (
    SELECT c.id, c.created_at, c.expert_id, inv.state AS inv_state, NULLIF(btrim(i.summary), '') AS title,
      coalesce(o.choice = 'accepted', false) AS wa
    FROM expert_accounts ea
    JOIN calls c ON c.expert_id = ea.expert_id AND c.id = p_call
    JOIN investigations inv ON inv.id = c.investigation_id
    LEFT JOIN whatsapp_invitations i ON i.id = c.whatsapp_invitation_id
    LEFT JOIN whatsapp_feedback_offers o ON o.call_id = c.id
    WHERE ea.user_id = p_user
  ),
  rounds AS (
    SELECT row_number() OVER (ORDER BY m.created_at, m.id)::int AS n, m.id, m.content, m.created_at, f.id AS feedback_id,
      f.assessment, f.question_id
    FROM me
    JOIN messages m ON m.call_id = me.id AND m.author = 'expert' AND m.release_status IN ('not_required', 'released')
    LEFT JOIN answer_feedback f ON f.answer_id = m.id AND f.answer_version = m.version AND f.origin = 'agent'
  ),
  st AS (
    SELECT count(*)::int AS answers, count(feedback_id)::int AS rated,
      coalesce(sum((assessment #>> '{criteria,relevance}' IN ('partially_met', 'not_met'))::int
                 + (assessment #>> '{criteria,completeness}' IN ('partially_met', 'not_met'))::int
                 + (assessment #>> '{criteria,clarity}' IN ('partially_met', 'not_met'))::int
                 + (assessment #>> '{criteria,usefulness}' IN ('partially_met', 'not_met'))::int), 0)::int AS attention
    FROM rounds
  )
  SELECT me.title, me.created_at,
    CASE WHEN st.answers = 0 THEN 'none'
         WHEN st.answers > st.rated AND me.inv_state IN ('draft', 'active', 'paused') THEN 'pending'
         WHEN st.answers > st.rated THEN 'missing'
         WHEN st.attention > 0 THEN 'attention'
         ELSE 'ok' END,
    me.wa, prev.id, nxt.id,
    r.n, q.content, q.created_at, r.content, r.created_at,
    r.assessment #>> '{criteria,relevance}', r.assessment #>> '{criteria,completeness}',
    r.assessment #>> '{criteria,clarity}', r.assessment #>> '{criteria,usefulness}',
    r.assessment ->> 'specialistComment',
    CASE WHEN r.n IS NULL THEN NULL
         WHEN r.feedback_id IS NOT NULL THEN 'rated'
         WHEN me.inv_state IN ('draft', 'active', 'paused') THEN 'pending'
         ELSE 'missing' END
  FROM me
  CROSS JOIN st
  LEFT JOIN rounds r ON true
  LEFT JOIN LATERAL (
    SELECT qm.content, qm.created_at FROM messages qm
    WHERE qm.call_id = me.id AND qm.author = 'user'
      AND (qm.id = r.question_id OR (qm.created_at, qm.id) <= (r.created_at, r.id))
    ORDER BY coalesce(qm.id = r.question_id, false) DESC, qm.created_at DESC, qm.id DESC
    LIMIT 1
  ) q ON r.n IS NOT NULL
  LEFT JOIN LATERAL (
    SELECT c2.id FROM calls c2 JOIN investigations i2 ON i2.id = c2.investigation_id
    WHERE c2.expert_id = me.expert_id AND (c2.created_at > me.created_at OR (c2.created_at = me.created_at AND c2.id < me.id))
    ORDER BY c2.created_at ASC, c2.id DESC LIMIT 1
  ) prev ON true
  LEFT JOIN LATERAL (
    SELECT c2.id FROM calls c2 JOIN investigations i2 ON i2.id = c2.investigation_id
    WHERE c2.expert_id = me.expert_id AND (c2.created_at < me.created_at OR (c2.created_at = me.created_at AND c2.id > me.id))
    ORDER BY c2.created_at DESC, c2.id ASC LIMIT 1
  ) nxt ON true
  ORDER BY r.n
$$;

-- Callable only by the roles that ROLE_FUNCTIONS grants (the portal), never by PUBLIC.
REVOKE ALL ON FUNCTION expert_history_list(text, text, timestamptz, text, text, int, int),
  expert_history_summary(text, text, timestamptz, text), expert_history_session(text, uuid) FROM PUBLIC;
