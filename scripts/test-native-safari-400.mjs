import assert from 'node:assert/strict'
import {execFileSync, spawn} from 'node:child_process'
import {createHash, randomBytes} from 'node:crypto'
import {mkdir, readFile, writeFile} from 'node:fs/promises'
import {createServer} from 'node:net'
import path from 'node:path'
import {setTimeout as wait} from 'node:timers/promises'
import {inspectPngEvidence} from './png-evidence.mjs'

const sourceCommit = '0c6e13000adcc8e3079b46ac1d1ae5c5474dc74c'
const manifestDigest = 'bf64c805d11c9f721f039797e56abfecf185de46c765902a9992c733f0ee7eb4'
const expectedRuntime = '59f2ad78a1f533d160932c30b0df37e938214b07dc7198253e9aa25ec2634f92'
const addedChecks = new Set([
  '.github/workflows/native-safari-400.yml',
  'scripts/png-evidence.mjs',
  'scripts/test-native-safari-400.mjs',
])
const digest = bytes => createHash('sha256').update(bytes).digest('hex')
const commandOutput = (command, args) => execFileSync(command, args, {encoding:'utf8',timeout:25000}).trim()
const output = path.resolve(process.env.AGENT_COMPARE_UI_ARTIFACTS ?? '.runtime-checks/safari-400')

async function checkPackage() {
  const head = commandOutput('git', ['rev-parse', 'HEAD'])
  const delta = commandOutput('git', ['diff', '--name-only', sourceCommit, head]).split(/\r?\n/).filter(Boolean)
  assert.ok(delta.every(file => addedChecks.has(file)), 'The validation branch changes a candidate file')
  const packArgs=['pack','--dry-run','--ignore-scripts','--json']
  const raw=process.platform==='win32'
    ? commandOutput(process.execPath,[path.join(path.dirname(process.execPath),'node_modules','npm','bin','npm-cli.js'),...packArgs])
    : commandOutput('npm',packArgs)
  const listing = JSON.parse(raw)
  const info = Array.isArray(listing) ? listing[0] : listing['dsh-agent-compare']
  assert.equal(info.name,'dsh-agent-compare')
  assert.equal(info.version,'4.0.0')
  assert.equal(info.files.length,167)
  const entries = await Promise.all(info.files.map(async ({path:file}) => {
    assert.ok(!path.isAbsolute(file) && !file.split('/').includes('..'))
    return file+'\t'+digest(await readFile(file))
  }))
  assert.equal(digest(entries.sort().join('\n')+'\n'),manifestDigest,'Package contents differ from the candidate')
  assert.equal(digest(await readFile('lib/client.js')),expectedRuntime)
  await mkdir(output,{recursive:true})
  await writeFile(path.join(output,'candidate-content.json'),JSON.stringify({
    sourceCommit, validationHead:head, files:entries.length, manifestDigest, clientSha256:expectedRuntime,
  },null,2))
}

async function until(probe, label, limit = 15000) {
  const deadline = Date.now()+limit
  while (Date.now()<deadline) {
    const value=await probe()
    if(value)return value
    await wait(150)
  }
  throw Error(label+' did not complete')
}

async function availablePort() {
  const server=createServer()
  await new Promise((resolve,reject)=>{
    server.once('error',reject)
    server.listen(0,'127.0.0.1',resolve)
  })
  const address=server.address()
  await new Promise(resolve=>server.close(resolve))
  assert.ok(address && typeof address === 'object')
  return address.port
}

async function stop(child) {
  if(!child || child.exitCode!==null || child.signalCode!==null || !child.pid)return
  const exited=new Promise(resolve=>child.once('exit',resolve))
  child.kill('SIGTERM')
  await Promise.race([exited,wait(2000)])
  if(child.exitCode===null && child.signalCode===null) {
    child.kill('SIGKILL')
    await Promise.race([exited,wait(2000)])
  }
  assert.ok(child.exitCode!==null || child.signalCode!==null,'Owned process is still running')
}

async function validateSafari() {
  assert.equal(process.platform,'darwin')
  const expectedArchitecture=process.env.AGENT_COMPARE_NATIVE_ARCH
  assert.ok(expectedArchitecture==='arm64' || expectedArchitecture==='x64','Specify the required native architecture')
  assert.equal(process.arch,expectedArchitecture)
  assert.equal(commandOutput('/usr/bin/uname',['-m']),expectedArchitecture==='arm64'?'arm64':'x86_64')
  assert.equal(process.env.AGENT_COMPARE_UI_PREVIEW_HOSTS,undefined,'Use the product default preview hostnames')
  const macOS=commandOutput('/usr/bin/sw_vers',['-productVersion'])
  const driverVersion=commandOutput('/usr/bin/safaridriver',['--version'])
  assert.match(macOS,/^26\./)
  assert.match(driverVersion,/\b27\.2\b/)
  const receipt={sourceCommit, manifestDigest, macOS, architecture:process.arch, driverVersion, phase:'driver', passed:false}
  let driver, awake, session, harness, endpoint, launchError
  const save=()=>writeFile(path.join(output,'native-safari-result.json'),JSON.stringify(receipt,null,2))
  async function request(method,route,body) {
    const response=await fetch(endpoint+route,{
      method,headers:{'content-type':'application/json'},
      ...(body===undefined?{}:{body:JSON.stringify(body)}),signal:AbortSignal.timeout(44000),
    })
    const result=await response.json()
    if(!response.ok || result.value?.error)throw Error(method+' '+route+' '+(result.value?.message ?? response.status))
    return result.value
  }
  const action=(method,route,body)=>request(method,'/session/'+session+route,body)
  const js=(script,...args)=>action('POST','/execute/sync',{script,args})
  const url=target=>action('POST','/url',{url:target})
  const find=async selector=>(await action('POST','/elements',{using:'css selector',value:selector}))[0]
  const id=element=>element['element-6066-11e4-a52e-4f735466cecf']??element.ELEMENT
  const frame=element=>action('POST','/frame',{id:element})
  const searchSelector='input[type=search]'
  const readSearch=()=>js('return document.querySelector(arguments[0])?.value',searchSelector)
  const typeInto=(element,text)=>action('POST','/element/'+id(element)+'/value',{text,value:Array.from(text)})
  const capture=async (file,element)=>{
    const route=element?'/element/'+id(element)+'/screenshot':'/screenshot'
    const bytes=Buffer.from(await action('GET',route),'base64')
    await writeFile(path.join(output,file),bytes)
    return {file,sha256:digest(bytes),...inspectPngEvidence(bytes)}
  }
  const observeInput=()=>js(`
    const input=document.querySelector(arguments[0]);
    window.__nativeInputEvents=[];
    for(const type of ['pointerdown','focus','keydown','beforeinput','input']){
      input.addEventListener(type,event=>{
        if(window.__nativeInputEvents.length<24){
          window.__nativeInputEvents.push({type:event.type,trusted:event.isTrusted});
        }
      });
    }
  `,searchSelector)
  const inputState=()=>js(`
    const field=document.querySelector(arguments[0]);
    const r=field.getBoundingClientRect();
    return {value:field.value,focused:document.activeElement===field,
      documentFocus:document.hasFocus(),visible:document.visibilityState,rect:r.toJSON(),
      events:window.__nativeInputEvents??[]};
  `,searchSelector)
  const pointerClick=(x,y)=>action('POST','/actions',{
    actions:[{type:'pointer',id:'preview-mouse',parameters:{pointerType:'mouse'},actions:[
      {type:'pointerMove',duration:100,origin:'viewport',x,y},
      {type:'pointerDown',button:0},
      {type:'pointerUp',button:0},
    ]}],
  })
  let controlUrl
  try {
    await save()
    const port=await availablePort()
    endpoint='http://127.0.0.1:'+port
    driver=spawn('/usr/bin/safaridriver',['--port',String(port)],{stdio:'ignore'})
    driver.once('error',error=>{launchError=error})
    awake=spawn('/usr/bin/caffeinate',['-d','-i','-u','-t','420'],{stdio:'ignore'})
    awake.once('error',error=>{launchError=error})
    await until(()=>{
      if(launchError)throw launchError
      const assertions=commandOutput('/usr/bin/pmset',['-g','assertions'])
      return assertions.includes('pid '+awake.pid+'(')&&/PreventUserIdleDisplaySleep\s+1/.test(assertions)
    },'Disposable display wake assertion',10000)
    receipt.wakeAssertionObserved=true
    await until(async()=>{
      if(launchError)throw launchError
      if(driver.exitCode!==null)throw Error('Safari driver exited before creating a session')
      return (await request('GET','/status').catch(()=>undefined))?.ready
    },'Safari WebDriver readiness')
    // Prove Launch Services can start stock Safari separately from WebDriver.
    receipt.phase='stock-launch'
    await save()
    commandOutput('/usr/bin/open',['-a','/Applications/Safari.app','about:blank'])
    await until(()=>{
      try {
        const pid=commandOutput('/usr/bin/pgrep',['-x','Safari']).split(/\s+/)[0]
        const front=commandOutput('/usr/bin/lsappinfo',['front'])
        return /^\d+$/.test(pid) && commandOutput('/usr/bin/lsappinfo',['info','-only','bundleid',front]).includes('com.apple.Safari')
      } catch {return false}
    },'Stock Safari visible in the foreground',35000)
    receipt.safariFrontBeforeSession=true
    console.log('Stock Safari running in the foreground before requesting a separate automation window')
    receipt.phase='native-session'
    await save()
    const opened=await request('POST','/session',{capabilities:{alwaysMatch:{browserName:'safari'}}})
    session=opened.sessionId
    receipt.browser=opened.capabilities.browserName
    receipt.browserVersion=opened.capabilities.browserVersion
    assert.ok(session)
    assert.equal(receipt.browser.toLowerCase(),'safari')
    assert.match(receipt.browserVersion,/^27\.2(?:$|\.)/)
    receipt.phase='product-preview'
    await save()

    const {createUiHarness}=await import('./preview-ui.mjs')
    harness=await createUiHarness({port:0,demoPort:0})
    await action('POST','/timeouts',{implicit:0,pageLoad:30000,script:30000})
    const screen=await js('return {width:screen.availWidth,height:screen.availHeight}')
    assert.ok(screen.width>=900&&screen.height>=600,'A visible native desktop is required')
    receipt.window=await action('POST','/window/rect',{x:0,y:0,width:Math.min(screen.width,1440),height:Math.min(screen.height,920)})
    const firstWindow=await action('GET','/window')
    await action('POST','/window',{handle:firstWindow})
    await url(harness.url+'/?state=judging')
    await until(()=>js('return document.querySelectorAll(".ac-card iframe").length===2'),'Two comparison frames')
    receipt.viewport=await js('return {width:innerWidth,height:innerHeight}')
    assert.ok(await js('const title=document.querySelector(".ac-sheet .ac-title");const r=title.getBoundingClientRect();return document.visibilityState==="visible" && title.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2))'),'Comparison is in the foreground')
    const previews=await js('return [...document.querySelectorAll(".ac-card iframe")].map(frame=>frame.src)')
    const hosts=previews.map(target=>new URL(target).hostname)
    assert.ok(new Set(hosts).size===2&&hosts.every(host=>/^ac-[a-f0-9]{32}\.localhost$/.test(host)))
    receipt.previewHosts=hosts
    controlUrl=previews[0]

    const frameSelector=label=>'.ac-card[data-label="'+label+'"] iframe'
    const toFrame=async label=>frame(await find(frameSelector(label)))
    const typed='Safari native input'
    receipt.phase='embedded-input'
    await action('POST','/execute/async',{
      script:`
        const done=arguments[arguments.length-1], frame=document.querySelector(arguments[0]);
        const elements=[frame.closest('.ac-card'),frame.closest('.ac-sheet')];
        const animations=elements.flatMap(element=>element.getAnimations())
          .filter(animation=>Number.isFinite(animation.effect?.getComputedTiming().endTime));
        Promise.allSettled(animations.map(animation=>animation.finished))
          .then(()=>requestAnimationFrame(()=>done()));
      `,
      args:[frameSelector('A')],
    })
    await js(`
      const frame=document.querySelector(arguments[0]);
      frame.parentElement.scrollIntoView({block:"center",inline:"nearest",behavior:"instant"});
    `,frameSelector('A'))
    await action('POST','/execute/async',{
      script:'const done=arguments[arguments.length-1];requestAnimationFrame(()=>requestAnimationFrame(()=>done()))',args:[],
    })
    await toFrame('A')
    await until(()=>find(searchSelector),'Candidate A live preview')
    await observeInput()
    const before=await inputState()
    await frame(null)
    const point=await js(`
      const frame=document.querySelector(arguments[0]), r=frame.getBoundingClientRect(), field=arguments[1];
      const x=Math.round(r.left+(field.left+field.width/2)*r.width/frame.clientWidth);
      const y=Math.round(r.top+(field.top+field.height/2)*r.height/frame.clientHeight);
      const hit=document.elementFromPoint(x,y);
      return {x,y,visible:hit===frame,hit:hit?.tagName??null,
        frameRect:r.toJSON(),layout:{width:frame.clientWidth,height:frame.clientHeight}};
    `,frameSelector('A'),before.rect)
    receipt.input={before,point}
    assert.equal(point.visible,true,'The A search field is not reachable at its visual location')
    await pointerClick(point.x,point.y)
    receipt.input.topFocus=await js('return document.activeElement===document.querySelector(arguments[0])',frameSelector('A'))
    await toFrame('A')
    receipt.input.afterClick=await inputState()
    assert.equal(receipt.input.afterClick.focused,true,'The visual mouse click did not focus the embedded input')
    await typeInto(await find(searchSelector),typed)
    let entered
    try {
      entered=await until(async()=>(await readSearch())===typed,'Native Safari text entry',5500)
    } finally {
      receipt.input.afterTyping=await inputState()
    }
    assert.equal(entered,true)
    assert.ok(receipt.input.afterTyping.events.some(event=>event.type==='input'&&event.trusted),
      'The embedded field did not observe a native input event')
    assert.equal(await readSearch(),typed)
    const marker=randomBytes(12).toString('hex')
    await js('window.__nativeAcceptance=arguments[0]',marker)
    await frame(null)
    await toFrame('B')
    await until(()=>find(searchSelector),'Candidate B live preview')
    assert.equal(await readSearch(),'')
    await frame(null)

    await js('const control=document.querySelector(".ac-language select"); control.value="en"; control.dispatchEvent(new Event("change",{bubbles:true}))')
    await until(()=>js('return document.querySelector(".ac-sheet")?.closest(".ac-root")?.lang==="en"'),'English interface')
    await toFrame('A')
    assert.equal(await js('return window.__nativeAcceptance'),marker,'Language change must retain the frame document')
    assert.equal(await readSearch(),typed)
    await frame(null)
    await js('const control=document.querySelector(".ac-language select"); control.value="zh-CN"; control.dispatchEvent(new Event("change",{bubbles:true}))')
    await until(()=>js('return document.querySelector(".ac-sheet")?.closest(".ac-root")?.lang==="zh-CN"'),'Chinese interface')

    receipt.phase='comparison-screenshot'
    receipt.screenshot=await capture('safari-comparison.png',await find('.ac-sheet'))
    assert.ok(receipt.screenshot.colors>=128&&receipt.screenshot.distinctPixels>=1500,'The native screenshot is blank or incomplete')
    receipt.independentInput=true
    receipt.frameIdentityPreserved=true
    receipt.interfaceLanguages=['en','zh-CN']

    receipt.phase='direct-preview-storage'
    const key='ac-native-'+randomBytes(8).toString('hex')
    const anchor=await find('.ac-card[data-label="A"] a.ac-preview-open')
    await action('POST','/element/'+id(anchor)+'/click',{})
    const direct=await until(async()=> (await action('GET','/window/handles')).find(handle=>handle!==firstWindow),'A direct preview opens in its own tab')
    await action('POST','/window',{handle:direct})
    await until(()=>js('return location.hostname===arguments[0] && !!document.querySelector("input[type=search]")',hosts[0]),'Candidate A direct tab')
    assert.equal(await js('return window.opener===null'),true)
    await action('POST','/cookie',{cookie:{name:key,value:'candidate-a',path:'/',sameSite:'Lax'}})
    await js('localStorage.setItem(arguments[0],"candidate-a");sessionStorage.setItem(arguments[0],"candidate-a")',key)
    const readState=()=>js('const key=arguments[0];return {cookie:document.cookie.split(";").some(part=>part.trim()===key+"=candidate-a"),local:localStorage.getItem(key),session:sessionStorage.getItem(key)}',key)
    assert.deepEqual(await readState(),{cookie:true,local:'candidate-a',session:'candidate-a'})
    await url(previews[1])
    await until(()=>js('return location.hostname===arguments[0] && !!document.querySelector("input[type=search]")',hosts[1]),'Candidate B direct tab')
    assert.deepEqual(await readState(),{cookie:false,local:null,session:null})
    await url(previews[0])
    assert.deepEqual(await readState(),{cookie:true,local:'candidate-a',session:'candidate-a'})
    receipt.firstPartyStateIndependent=true
    receipt.foreground=true
    receipt.passed=true
  } catch(error) {
    receipt.failure=String(error.message).slice(0,400)
    await save()
    if(session){
      await frame(null).catch(()=>{})
      receipt.failureScreenshot=await capture('safari-failure.png').catch(cause=>({error:String(cause.message).slice(0,180)}))
    }
    if(receipt.phase==='embedded-input' && controlUrl){
      try {
        await url(controlUrl)
        const field=await until(()=>find(searchSelector),'Same fixture as a top-level page',6000)
        await observeInput()
        await action('POST','/element/'+id(field)+'/click',{})
        await typeInto(field,'Safari direct control')
        await until(async()=>(await readSearch())==='Safari direct control','Direct control text entry',5500).catch(()=>{})
        receipt.directInputControl=await inputState()
      } catch(cause){
        receipt.directInputControl={error:String(cause.message).slice(0,220)}
      }
    }
    throw error
  } finally {
    try {
      if(session)await action('DELETE','')
      await stop(driver)
      await stop(awake)
      await harness?.close()
      receipt.ownedResourcesClosed=true
    } catch(error) {
      receipt.cleanupFailure=String(error.message).slice(0,240)
      receipt.passed=false
      process.exitCode=1
      await Promise.allSettled([stop(driver),stop(awake),harness?.close()])
    }
    await save()
  }
}

await checkPackage()
if(!process.argv.includes('--check-package')) await validateSafari()
