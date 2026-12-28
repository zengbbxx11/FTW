import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'

const root = resolve('apps/desktop')
const require = createRequire(resolve(root, 'package.json'))
const { createServer } = require('vite')
const { createElement } = require('react')
const { renderToStaticMarkup } = require('react-dom/server')
const server = await createServer({ root, configFile: false, appType: 'custom', esbuild: {jsx:'automatic'},
  server: {middlewareMode:true,hmr:false,watch:null}, optimizeDeps:{noDiscovery:true} })
try {
  const { CustomerJourney, initialJourney } = await server.ssrLoadModule('/src/crm/CustomerJourney.tsx')
  const { OrderSummary } = await server.ssrLoadModule('/src/crm/OrderSummary.tsx')
  const order = { input:{id:'first',contact_id:'contact',kind:'sample',title:'历史样品资料',status:'complete',items:[{model:'OLD-1'}]},
    legacy_import:true,revision:3,batches:[],activity_ids:['past'],updated_at:1798127000,created_at:1796000000,latest_activity_at:1794000000 }
  const current = {...order,legacy_import:false,updated_at:1797511000,created_at:1797511000,latest_activity_at:1797511000,
    input:{...order.input,id:'later',title:'Second trial',items:[{model:'NEW-2'}],status:'in_transit'}}
  const bulk = {...order, legacy_import:false, latest_activity_at:null, activity_ids:[],
    input:{...order.input,kind:'bulk',title:'Bulk order',id:'bulk',status:'shipping'}}
  const timeline = (orders, activities=[], position={}) => renderToStaticMarkup(createElement(CustomerJourney,{
    contact:'contact',position:{...initialJourney,...position},orders:{data:{orders}},overview:{activities}}))
  const empty = timeline([order,current,bulk])
  assert.doesNotMatch(empty,/单据更新|样品单更新|资料更新|历史样品单|Bulk order|Second trial|<li>/)
  assert.match(empty,/暂无动态/)
  const activity={id:'past',event_type:'sample',summary:'Original evaluation',occurred_at:1700000000}
  const shipment=(id,status,shipped_at)=>({input:{id,order_id:'bulk',status,reference:id,shipped_at,items:[]}})
  const shipped={...bulk,batches:[shipment('delivered-1','delivered',1700000001),
    shipment('no-date','in_transit',null),shipment('cancelled-1','cancelled',1700000002),
    shipment('pending-1','planned',1700000003),shipment('future-1','in_transit',4102444800)]}
  const valid=timeline([order,current,shipped],[activity])
  assert.equal(valid.match(/<li>/g)?.length,2)
  assert.ok(valid.indexOf('delivered-1') < valid.indexOf('Original evaluation'))
  assert.doesNotMatch(valid,/cancelled-1|pending-1|future-1|no-date|历史样品资料|资料更新/)
  assert.equal(valid,timeline([{...order,updated_at:1987654321},current,shipped],[activity]))
  assert.match(timeline([order],[activity],{keyword:'old-1'}),/Original evaluation/)
  assert.doesNotMatch(timeline([{...shipped,archived_at:1700100000}]),/delivered-1/)
  const summary = renderToStaticMarkup(createElement(OrderSummary,{query:{data:{orders:[order,current,shipped]}}}))
  assert.match(summary,/Second trial/)
  assert.match(summary,/最近寄送/)
  assert.doesNotMatch(summary,/OLD-1|订单更新|未登记寄送批次/)
  const quiet = renderToStaticMarkup(createElement(OrderSummary,{query:{data:{orders:[bulk]}}}))
  assert.doesNotMatch(quiet,/order-recent/)
  console.log('No synthetic updates for legacy, sample or bulk orders. Activity search, valid shipments and summary passed.')
} finally {
  await server.close()
}
