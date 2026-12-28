-- The conversion queue and recorded plans own their reminders, including later changes.
DROP VIEW ops_signals;
CREATE VIEW ops_signals AS
 WITH raw AS (
 SELECT s.*,'suggestion' category FROM ops_signal_candidates s
 JOIN ops_contact_flags g ON g.company_id=s.company_id
 WHERE NOT (g.suppressed OR g.gap OR g.uncertain)
 AND (s.opportunity_id IS NULL OR EXISTS(SELECT 1 FROM ops_decisions v WHERE v.id=s.opportunity_id AND v.company_id=s.company_id AND NOT v.archived AND (s.id NOT LIKE 'sample/%' OR v.status<>'paused')))
 AND (s.id NOT LIKE 'sample/%' OR (
   NOT EXISTS(SELECT 1 FROM ops_trial_queue q WHERE q.opportunity_id=s.opportunity_id)
   AND NOT EXISTS(SELECT 1 FROM ops_followups h
     WHERE (h.subject='order' AND instr(s.id,'sample/'||h.target||'/')=1)
        OR (h.subject='opportunity' AND h.target=s.opportunity_id))
 ))
 AND NOT EXISTS(SELECT 1 FROM ops_research r WHERE r.company_id=s.company_id AND r.state='conflict')
 AND NOT EXISTS(SELECT 1 FROM ops_decisions d WHERE d.company_id=s.company_id AND EXISTS(
 SELECT 1 FROM json_each(d.input,'$.commitments') j WHERE json_extract(j.value,'$.state')='open' AND json_extract(j.value,'$.due_at')>unixepoch()))
 AND NOT EXISTS(SELECT 1 FROM opportunity_review v WHERE v.id=s.opportunity_id)
 UNION ALL
 SELECT 'risk/'||company_id||'/'||uncertain||gap,company_id,NULL,0,'邮件待核对',
 CASE WHEN uncertain THEN '发送结果未知，禁止盲目重发。' ELSE '收件同步有缺口，不能认定客户没有回复。' END,'','exception' FROM ops_contact_flags WHERE uncertain OR gap
 UNION ALL
 SELECT 'conflict/'||id,company_id,CASE WHEN EXISTS(SELECT 1 FROM ops_decisions v WHERE v.id=ops_research.opportunity_id AND v.company_id=ops_research.company_id) THEN opportunity_id END,observed,'调查有冲突','请核对最新调查与已确认资料。',questions,'exception' FROM ops_research WHERE state='conflict'
 )
 SELECT raw.*,coalesce(r.revision,0) revision FROM raw LEFT JOIN ops_responses r ON r.id=raw.id
 WHERE category='exception' OR r.id IS NULL OR (r.decision='later' AND r.due_at<=unixepoch());
