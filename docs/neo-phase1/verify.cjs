// Run with Node + Playwright. No server, product IPC, storage or real accounts.
const {chromium}=require(process.env.FTW_PLAYWRIGHT_MODULE || 'playwright')
const assert=require('node:assert/strict')
const {pathToFileURL}=require('node:url')
const {join}=require('node:path')
const url=pathToFileURL(join(__dirname,'index.html')).href
async function verify(){
 const browser=await chromium.launch({headless:true,executablePath:process.env.FTW_BROWSER_EXECUTABLE||undefined})
 const errors=[], requests=[], overflow=[]
 let checks=0
 try{
 const page=await browser.newPage({offline:true,reducedMotion:'reduce'})
 page.setDefaultTimeout(3000)
 page.on('pageerror',e=>errors.push(e.message))
 page.on('console',c=>{if(c.type()==='error')errors.push(c.text())})
 page.on('request',r=>{if(!r.url().startsWith('file:'))requests.push(r.url())})
 const act=a=>page.locator('button[data-a="'+a+'"]:visible').first().click()
 const ok=()=>page.locator('dialog[open] button[type=submit]').click()
 const text=sel=>page.locator(sel).innerText()
 const fill=(name,val)=>page.locator('dialog [name="'+name+'"]').fill(val)
 for(const mode of 'ABC'){
  await page.setViewportSize({width:1440,height:900})
  await page.goto(url+'#'+mode)
  await page.reload()
  assert(await page.locator('body.'+mode).count())
  if(mode==='C'){await act('focus:1');assert.match(await text('.sheet'),/Form Assembly/)}
  if(mode==='B'){await act('zone:1');assert.match(await text('.timebig'),/17:40/)}
  await act('go:clients')
  await page.keyboard.press('Control+f')
  assert.equal(await page.evaluate(()=>document.activeElement.id),'q')
  await page.locator('#q').fill('nordform')
  assert.equal(await page.locator('.tr:not(.th)').count(),2)
  await act('select:8')
  await act('detail:8')
  await act('tab:公司联系人')
  assert.match(await text('.spread'),/Lena Vogt/)
  await act('back')
  assert.equal(await page.locator('#q').inputValue(),'nordform')
  await page.locator('#q').fill('')
  await act('select:0')
  if(mode!=='B'){
   await page.locator('.split').press('ArrowLeft')
   assert.equal(await page.locator('.split').getAttribute('aria-valuenow'),'391')
  }else{await page.keyboard.press('j');assert.match(await text('.quick'),/Theo Park/);await page.keyboard.press('k')}
  await act('log:0')
  await fill('body','<em>hello</em> 3000 K')
  await page.keyboard.press('Control+k')
  assert.equal(await page.locator('#cmd').count(),0)
  await ok()
  assert.match(await text('.quick'),/<em>hello/)
  await act('go:agent')
  await act('accept');await ok()
  await act('pause')
  await act('detail:0')
  assert.match(await text('.spread'),/石墨灰/)
  await act('tab:样品与订单')
  await act('order:0');await act('batch')
  await page.locator('[name=batch]').selectOption('3');await ok()
  assert.match(await text('.spread'),/异常/)
  assert.match(await text('.spread'),/报价跟进/)
  await act('go:mail')
  await act('folder:待核对');await act('link');await ok()
  assert.match(await text('.reader'),/已关联 Emi/)
  await act('folder:收件箱');await act('message:5');await act('reply')
  assert.match(await text('dialog'),/buy@kado.example/)
  await page.keyboard.press('Escape')
  await act('folder:待审核');await act('reject')
  await fill('reason','确认交付日期');await ok()
  await act('trash');await ok();await act('restore')
  await act('edit');await fill('body','Revised terms');await ok()
  assert.match(await text('.reader'),/人工重新批准/)
  await act('submit');await act('approve');await ok()
  assert.match(await text('.reader'),/未入队/)
  await act('folder:收件箱');await act('reply');await fill('body','New reply');await ok()
  assert.match(await text('.reader'),/New reply/)
  await page.keyboard.press('Control+k');await page.fill('#cmd','Nova 80')
  await page.keyboard.press('ArrowDown');await page.keyboard.press('Enter')
  assert.match(await text('.work'),/Nova 80/)
  await act('go:clients');await act('new')
  for(const [name,val] of Object.entries({name:'Test Contact',co:'Test Company',country:'测试',email:'test@example.invalid'}))await fill(name,val)
  await ok();assert.match(await text('.work'),/Test Contact/)
  await act('go:settings');await act('motion');await act('theme')
  assert(await page.locator('body.reduce').count())
  console.log(mode+' workflow OK')
 }
 for(const [width,height] of [[700,600],[920,690],[1100,720],[1366,768],[1440,900],[1920,1040]]){
  await page.setViewportSize({width,height})
  await page.reload()
  for(const mode of 'ABC'){
   await act('mode:'+mode)
   for(const scheme of [0,1]){
   await act('theme')
   for(const route of ['go:home','go:clients','detail:0','go:mail','folder:待核对','folder:待审核','go:agent','go:orders','go:history','go:settings']){
    await act(route)
    let widths=await page.evaluate(()=>[...document.querySelectorAll('header,.work,.bar,.tableScroll,.folders,.mailbody,.letter,.foot,.quick,.sheet,.agenda,.spread,.readtop,.hero .intro,.sidecontext')].filter(n=>n.clientWidth&&n.scrollWidth>n.clientWidth+2).map(n=>[n.className,n.scrollWidth-n.clientWidth]))
    if(widths.length)overflow.push({width,mode,route,widths})
    checks++
    if(route==='go:clients'){
     await act('select:0');assert(await page.locator('.quick').isVisible())
     await act('new')
     const box=await page.locator('dialog').boundingBox()
     assert(box.x>=0&&box.y>=0&&box.x+box.width<=width+1&&box.y+box.height<=height+1)
     await page.keyboard.press('Escape')
    }
   }
   }
  }
 }
 console.log(JSON.stringify({checks,errors,requests,overflow}))
 assert.deepEqual([...errors,...requests,...overflow],[])
 }finally{await browser.close()}
}
verify().catch(e=>{console.error(e);process.exitCode=1})
