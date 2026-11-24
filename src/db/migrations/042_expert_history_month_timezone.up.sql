-- PRD-26 M26.5: the month of the ratings summary is read in Brazilian time, like the month headers of the list (041 used UTC, so a
-- session at 22:30 on the last day of a month fell into the next month of the chart). Same signature and body as 041 but the time zone;
-- CREATE OR REPLACE keeps the grants and the owner.
-- The criteria by month (month of the session start in Brazilian time, `America/Sao_Paulo`, the same month the list groups by) and level, over the sessions the list would show with the same
-- filters. Only evaluated criteria count: not_assessed is left out, so it is never part of "met out of assessed".
CREATE OR REPLACE FUNCTION expert_history_summary(p_user text, p_q text, p_since timestamptz, p_status text)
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
  SELECT to_char(sh.created_at AT TIME ZONE 'America/Sao_Paulo', 'YYYY-MM'), v.criterion, v.level, count(*)::int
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
