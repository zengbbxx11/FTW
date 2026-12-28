-- The order is the settlement authority. A date and its source are optional.
CREATE TABLE sample_payment_dates(
 order_id TEXT PRIMARY KEY REFERENCES crm_orders(id), revision INTEGER NOT NULL,
 paid_on TEXT, basis TEXT NOT NULL
);
CREATE INDEX orders_sample_payment ON crm_orders(contact_id,id) WHERE kind='sample' AND archived_at IS NULL;
CREATE TRIGGER sample_payment_changed AFTER UPDATE OF payment_status,paid_amount,currency ON crm_orders
WHEN NEW.kind='sample' AND (OLD.payment_status IS NOT NEW.payment_status OR OLD.paid_amount IS NOT NEW.paid_amount OR OLD.currency IS NOT NEW.currency)
BEGIN
 UPDATE sample_payment_dates SET paid_on=NULL,revision=revision+1,basis='收款资料发生变化，请重新核实日期'
 WHERE order_id=NEW.id AND paid_on IS NOT NULL;
END;

CREATE VIEW sample_sales AS
WITH ownership AS (
 SELECT l.target,CASE WHEN count(*)=1 THEN min(l.opportunity_id) END decision,count(*) num
 FROM opportunity_links l WHERE l.kind='order' GROUP BY l.target
), orders AS (
 SELECT o.*,lower(trim(o.payment_status)) payment,
 CASE WHEN o.paid_amount IS NULL THEN NULL ELSE cast(o.paid_amount AS REAL)>0 END positive
 FROM crm_orders o WHERE o.kind='sample' AND o.archived_at IS NULL
)
SELECT o.id,o.contact_id,o.revision,o.title,o.currency,o.total_override,o.paid_amount,o.updated_at,
 CASE
 WHEN o.payment IN ('refunded','已退款','退款','全额退款','cancelled','已取消') THEN 'refunded'
 WHEN o.payment IN ('free','免费','免费样品','赠送','赠样') THEN CASE WHEN positive THEN 'unverified' ELSE 'free' END
 WHEN o.payment IN ('paid','已付','已付清','已收款','已付款','已支付','付清','全款','已全付','已收全款')
      AND (positive OR positive IS NULL) AND (o.total_override IS NULL OR cast(o.total_override AS REAL)>0) THEN 'paid'
 WHEN positive AND o.payment IN ('','partial','partially_paid','部分收款','部分付款','部分支付','部分已付')
      AND (o.total_override IS NULL OR cast(o.total_override AS REAL)>0) THEN 'paid'
 ELSE 'unverified' END settlement,
 p.paid_on,p.basis,coalesce(p.revision,0) date_revision,
 cm.company_id,d.id opportunity_id,coalesce(d.channel,'') channel,d.status stage,d.won_at,d.archived,
 coalesce(l.num,0) link_count,c.display_name,c.country_region,c.archived_at contact_archived
 FROM orders o JOIN contacts c ON c.id=o.contact_id
 LEFT JOIN sample_payment_dates p ON p.order_id=o.id
 LEFT JOIN crm_company_memberships cm ON cm.contact_id=c.id
 LEFT JOIN ownership l ON l.target=o.id
 LEFT JOIN ops_decisions d ON d.id=l.decision AND EXISTS(
   SELECT 1 FROM opportunity_members m WHERE m.opportunity_id=l.decision AND m.contact_id=o.contact_id);
