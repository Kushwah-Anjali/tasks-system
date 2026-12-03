/* Local-only browser audit. No application imports, dependencies, or real API calls. */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const assert = require('node:assert/strict');
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const root = __dirname;
const base = process.env.UI_AUDIT_BASE || 'http://127.0.0.1:5173';
assert.ok(['127.0.0.1','localhost','[::1]'].includes(new URL(base).hostname), 'Audit must target a local server');
const fixtures = JSON.parse(fs.readFileSync(path.join(root, 'fixtures.json'), 'utf8'));
const inject = '(()=>{\nconst fixtures=' + JSON.stringify(fixtures) + ';\nconst auditRoute=(()=>{\n' + fs.readFileSync(path.join(root, 'route-handler.txt'), 'utf8') + '\n})();\n' + fs.readFileSync(path.join(root, 'mock-xhr.txt'), 'utf8') + '\n})();';
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'tasks-ui-audit-'));
const browser = spawn('C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', ['--headless=new', '--remote-debugging-port=0', '--user-data-dir=' + profile, '--no-first-run', '--disable-gpu', 'about:blank'], { windowsHide: true, stdio: 'ignore' });
let ws;
const results = { environment: 'Local Edge headless; synthetic XHR fixtures; no live backend requests', layouts: [], interactions: [], screenshots: [], errors: [] };

async function main() {
  const activePort = path.join(profile, 'DevToolsActivePort');
  for (let i = 0; i < 100 && !fs.existsSync(activePort); i++) await sleep(100);
  if (!fs.existsSync(activePort)) throw new Error('Headless browser did not start');
  const port = fs.readFileSync(activePort, 'utf8').split('\n')[0].trim();
  const targets = await (await fetch('http://127.0.0.1:' + port + '/json/list')).json();
  const target = targets.find(target => target.type === 'page');
  ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject; });
  let id = 0;
  const pending = new Map();
  ws.onmessage = event => {
    const message = JSON.parse(event.data);
    if (message.id) { const callback = pending.get(message.id); pending.delete(message.id); if (message.error) callback.reject(new Error(message.error.message)); else callback.resolve(message.result); }
    else if (message.method === 'Runtime.exceptionThrown') results.errors.push(message.params.exceptionDetails.text);
  };
  const send = (method, params = {}) => new Promise((resolve, reject) => {
    const next = ++id;
    const timer = setTimeout(() => { pending.delete(next); reject(new Error('Browser protocol timed out: ' + method)); }, 20000);
    timer.unref();
    pending.set(next, { resolve: value => { clearTimeout(timer); resolve(value); }, reject: error => { clearTimeout(timer); reject(error); } });
    ws.send(JSON.stringify({ id: next, method, params }));
  });
  const evaluate = async expression => {
    const result = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text);
    return result.result.value;
  };
  const waitFor = async expression => {
    for (let i = 0; i < 300; i++) { if (await evaluate(expression)) return; await sleep(50); }
    console.error('Wait diagnostic:', JSON.stringify(await evaluate(`({path:location.pathname,title:document.title,heading:document.querySelector('h1, #login-heading')?.textContent,xhr:window.XMLHttpRequest?.name,pending:window.__auditPending,body:document.body?.innerText.slice(0,300)})`)));
    throw new Error('Timed out: ' + expression);
  };
  const viewport = async width => { await send('Emulation.setDeviceMetricsOverride', { width, height: 900, deviceScaleFactor: 1, mobile: false }); };
  let userScript;
  const navigate = async (route, role = 'employee', permission = false) => {
    const user = { id: role === 'employee' ? 90001 : role === 'manager' ? 90002 : 90003, full_name: 'Audit ' + role, email: role + '@example.invalid', role, can_manage_attendance: permission };
    if (userScript) await send('Page.removeScriptToEvaluateOnNewDocument', { identifier: userScript });
    userScript = (await send('Page.addScriptToEvaluateOnNewDocument', { source: `localStorage.setItem('user', ${JSON.stringify(JSON.stringify(user))});` })).identifier;
    await send('Page.navigate', { url: base + route });
    await waitFor(`location.pathname === ${JSON.stringify(route)} && document.querySelector('h1, #login-heading') && window.XMLHttpRequest.name === 'AuditXHR' && !window.__auditPending`);
    await sleep(75);
  };
  const screenshot = async name => {
    const result = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
    fs.writeFileSync(path.join(root, 'screenshots', name + '.png'), Buffer.from(result.data, 'base64'));
    if (!results.screenshots.includes(name + '.png')) results.screenshots.push(name + '.png');
  };
  const click = async selector => {
    const point = await evaluate(`(()=>{const element=document.querySelector(${JSON.stringify(selector)});if(!element)throw Error('Missing '+${JSON.stringify(selector)});element.scrollIntoView({block:'center'});const rect=element.getBoundingClientRect();return {x:rect.x+rect.width/2,y:rect.y+rect.height/2};})()`);
    await send('Input.dispatchMouseEvent', { type: 'mousePressed', ...point, button: 'left', clickCount: 1 });
    await send('Input.dispatchMouseEvent', { type: 'mouseReleased', ...point, button: 'left', clickCount: 1 });
    await sleep(80);
  };
  const clickText = async (text, scope = 'body') => {
    await evaluate(`(()=>{document.querySelector('[data-audit-click]')?.removeAttribute('data-audit-click');const element=[...document.querySelector(${JSON.stringify(scope)}).querySelectorAll('button,summary')].find(n=>n.getClientRects().length && n.textContent.trim()===${JSON.stringify(text)});if(!element)throw Error('Missing action '+${JSON.stringify(text)});element.setAttribute('data-audit-click','true');})()`);
    await click('[data-audit-click]');
  };
  const key = async (value, code, modifiers = 0) => {
    await send('Input.dispatchKeyEvent',{type:'keyDown',key:value,code:value,windowsVirtualKeyCode:code,modifiers});
    await send('Input.dispatchKeyEvent',{type:'keyUp',key:value,code:value,windowsVirtualKeyCode:code,modifiers});
    await sleep(40);
  };
  const fill = async (selector, value) => {
    await evaluate(`(()=>{const element=document.querySelector(${JSON.stringify(selector)});element.focus();const proto=element.tagName==='TEXTAREA'?HTMLTextAreaElement.prototype:HTMLInputElement.prototype;Object.getOwnPropertyDescriptor(proto,'value').set.call(element,${JSON.stringify(value)});element.dispatchEvent(new Event('input',{bubbles:true}));})()`);
    await sleep(30);
  };
  await send('Page.enable');
  await send('Runtime.enable');
  // Block real API traffic even if a future app change bypasses the fixture XHR.
  await send('Network.enable');
  await send('Network.setBlockedURLs', { urls: ['*/api/*'] });
  await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
  await viewport(390);
  await send('Page.navigate', { url: base + '/login' });
  await waitFor(`!!document.querySelector('#login-heading')`);
  assert.equal(await evaluate(`window.XMLHttpRequest.name`), 'XMLHttpRequest');
  await fill('#email','invalid-address');
  await click('button[type="submit"]');
  assert.equal(await evaluate(`document.querySelector('#email').validity.typeMismatch`),true);
  await fill('#password','local-test-password');
  await click('button[aria-label="Show password"]');
  assert.equal(await evaluate(`document.querySelector('#password').type`),'text');
  await send('Page.navigate', {url: base + '/leads'});
  await waitFor(`location.pathname === '/login' && !!document.querySelector('#login-heading')`);
  results.realApplicationSmoke = ['Public login renders without fixtures; native email validation and password visibility work', 'Unauthenticated client route redirects to login; backend authorization remains unverified'];
  await send('Page.addScriptToEvaluateOnNewDocument', { source: inject });
  const screens = [
    ['employee','/employee-dashboard'], ['employee','/employee-tasks'], ['employee','/employee-leads'], ['employee','/employee-leads/scheduled'], ['employee','/employee-leads/101'], ['employee','/employee-leads/101/history/501'], ['employee','/settings'], ['employee','/attendance',true],
    ['manager','/dashboard'], ['manager','/tasks'], ['manager','/tasks/201'], ['manager','/leads'], ['manager','/leads/scheduled'], ['manager','/leads/101'], ['manager','/employees'], ['manager','/employees/new'], ['manager','/attendance'], ['manager','/settings'],
    ['admin','/admin/accounts'], ['admin','/settings'], ['employee','/login'],
  ];
  if (process.argv.includes('--interactions')) {
    const previous = JSON.parse(fs.readFileSync(path.join(root,'browser-results.json'),'utf8'));
    results.layouts = previous.layouts.filter(row=>row.requestedWidth);
    results.screenshots = previous.screenshots || [];
  }
  for (const width of process.argv.includes('--interactions') ? [] : [360,390,768,1024,1440]) {
    await viewport(width);
    for (const [role, route, permission] of screens) {
      await navigate(route, role, permission);
      const measurement = await evaluate(`({width:innerWidth,scrollWidth:document.documentElement.scrollWidth,title:document.querySelector('h1, #login-heading')?.textContent,alerts:[...document.querySelectorAll('[role="alert"]')].filter(n=>n.getClientRects().length).map(n=>n.textContent)})`);
      results.layouts.push({ role, route, requestedWidth: width, ...measurement });
      if ((width === 360 || width === 1440) && ['/employee-dashboard','/leads','/leads/101','/employees/new'].includes(route)) await screenshot(role + '-' + route.split('/').filter(Boolean).join('-') + '-' + width);
    }
    console.log('Layout matrix complete at ' + width + 'px');
    fs.writeFileSync(path.join(root,'browser-results.json'),JSON.stringify({...results,phase:'layouts through '+width+'px'},null,2));
  }
  // Existing permissions, shortcuts, and mobile drawer keyboard behavior.
  await viewport(390); await navigate('/employee-dashboard');
  assert.equal(await evaluate(`document.querySelector('aside').inert`), true);
  await click('button[aria-label="Open sidebar"]');
  assert.equal(await evaluate(`document.querySelector('.app-content').inert`), true);
  assert.equal(await evaluate(`document.querySelector('aside').contains(document.activeElement)`), true);
  await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
  await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
  await sleep(50);
  assert.equal(await evaluate(`document.querySelector('aside').inert`), true);
  assert.equal(await evaluate(`!!document.querySelector('aside a[href="/attendance"]')`), false);
  await click('main a[href="/employee-leads"]');
  await waitFor(`location.pathname === '/employee-leads' && !window.__auditPending`);
  results.interactions.push('Employee shortcut navigation; attendance permission visibility; drawer inert state, focus, Escape and restoration');

  await viewport(1440); await navigate('/leads/scheduled','manager');
  await evaluate(`[...document.querySelectorAll('button')].find(b=>b.textContent.trim()==='Next').click()`);
  await waitFor(`!window.__auditPending && document.body.textContent.includes('Page 2 of 3')`);
  assert.ok(await evaluate(`window.__auditRequests.some(r=>r.url.includes('/leads/schedules?')&&new URL(r.url).searchParams.get('page')==='2')`));
  results.interactions.push('Scheduled leads Next requests page 2 and renders Page 2 of 3');

  await navigate('/leads','manager');
  await click('tbody button[aria-label^="Show more"]');
  await waitFor(`!!document.querySelector('[role="dialog"]')`);
  assert.equal(await evaluate(`document.querySelector('[role="dialog"]').closest('table')`), null);
  assert.ok(await evaluate(`document.querySelector('[role="dialog"]').textContent.length > 400`));
  await click('[role="dialog"] button[aria-label="Close dialog"]');
  assert.equal(await evaluate(`location.pathname`), '/leads');
  const rowPoint = await evaluate(`(()=>{const table=document.querySelector('.lead-table-scroll');const cell=table.querySelector('tbody tr td:nth-child(3)');const r=cell.getBoundingClientRect();return {x:r.x+50,y:r.y+50};})()`);
  await send('Input.dispatchMouseEvent',{type:'mouseMoved',...rowPoint});
  await send('Input.dispatchMouseEvent',{type:'mousePressed',...rowPoint,button:'left',clickCount:1});
  await send('Input.dispatchMouseEvent',{type:'mouseMoved',x:rowPoint.x-100,y:rowPoint.y-25,button:'left',buttons:1});
  await send('Input.dispatchMouseEvent',{type:'mouseReleased',x:rowPoint.x-100,y:rowPoint.y-25,button:'left',clickCount:1});
  assert.equal(await evaluate(`location.pathname`), '/leads');
  assert.ok(await evaluate(`document.querySelector('.lead-table-scroll').scrollLeft > 0`));
  await evaluate(`document.querySelector('.lead-table-scroll').scrollLeft=0`);
  await click('tbody tr td:nth-child(3)');
  await waitFor(`location.pathname.startsWith('/leads/')`);
  results.interactions.push('Long-content modal escapes table/glass clipping; close does not navigate; mouse panning scrolls without opening row; ordinary row click opens detail');

  await navigate('/settings','employee');
  await click('#avatar-presets button');
  await evaluate(`[...document.querySelectorAll('button')].find(b=>b.textContent.trim()==='Save').click()`);
  await waitFor(`!!document.querySelector('.app-result-dialog')`);
  await sleep(400);
  await screenshot('form-centered-result-dialog-1440');
  results.resultDialogBounds = await evaluate(`(()=>{const r=document.querySelector('.app-result-dialog').getBoundingClientRect();return {x:r.x,y:r.y,width:r.width,height:r.height,viewportWidth:innerWidth,viewportHeight:innerHeight};})()`);
  results.resultDialogTypography = await evaluate(`({body:getComputedStyle(document.body).fontFamily,popup:getComputedStyle(document.querySelector('.app-result-dialog')).fontFamily,title:getComputedStyle(document.querySelector('.app-result-title')).fontFamily,message:getComputedStyle(document.querySelector('.app-result-message')).fontFamily})`);
  assert.equal(results.resultDialogTypography.title,results.resultDialogTypography.body,JSON.stringify(results.resultDialogTypography));
  const centered = await evaluate(`(()=>{const r=document.querySelector('.app-result-dialog').getBoundingClientRect();return Math.abs(r.x+r.width/2-innerWidth/2)<4&&Math.abs(r.y+r.height/2-innerHeight/2)<4;})()`);
  assert.ok(centered, JSON.stringify(results.resultDialogBounds));
  await click('.app-result-confirm');
  await waitFor(`!document.querySelector('.swal2-popup')`);
  results.interactions.push('Avatar form submit uses existing API; simulated success result is centered and dismisses');
  await fill('#current-password','old-test-password'); await fill('#new-password','new-test-password'); await fill('#confirm-new-password','different-password');
  await click('button[type="submit"]');
  assert.ok(await evaluate(`document.body.textContent.includes('New passwords do not match')`));
  assert.equal(await evaluate(`document.querySelector('#new-password').value`),'new-test-password');
  results.interactions.push('Password validation keeps error visible and preserves entered values');

  // Full-data employee task sorting precedes client pagination.
  await navigate('/employee-tasks');
  assert.equal(await evaluate(`document.querySelectorAll('tbody tr').length`),10);
  await click('thead th:first-child button'); await click('thead th:first-child button');
  assert.ok(await evaluate(`document.querySelector('tbody tr').textContent.includes('Audit task 26')`));
  await click('button[aria-label="Next page"]');
  assert.ok(await evaluate(`document.body.textContent.includes('Page 2 of 3')`));
  await fill('input[type="search"]','Audit task 26');
  await waitFor(`document.querySelectorAll('tbody tr').length === 1`);
  assert.ok(await evaluate(`document.body.textContent.includes('Page 1 of 1')`));
  results.interactions.push('Employee task sorting covers all 26 fixtures before pagination; search resets page and filters the complete dataset');

  await navigate('/leads','manager');
  await click('thead th:first-child button'); await click('thead th:first-child button');
  await waitFor(`!window.__auditPending && document.querySelector('tbody tr').textContent.includes('Audit Customer 26')`);
  assert.ok(await evaluate(`window.__auditRequests.some(r=>r.url.includes('/leads?')&&new URL(r.url).searchParams.get('sortBy')==='customerName'&&new URL(r.url).searchParams.get('sortDirection')==='desc')`));
  assert.equal(await evaluate(`document.querySelectorAll('tbody a[href^="tel:"]').length`),0);
  await evaluate(`(()=>{const table=document.querySelector('.lead-table-scroll');table.scrollTop=100;table.scrollLeft=100;})()`);
  const sticky = await evaluate(`(()=>{const table=document.querySelector('.lead-table-scroll'),a=table.querySelector('th:first-child'),b=table.querySelector('td:first-child');return {left:Math.abs(a.getBoundingClientRect().left-table.getBoundingClientRect().left),top:Math.abs(a.getBoundingClientRect().top-table.getBoundingClientRect().top),headerZ:Number(getComputedStyle(a).zIndex),cellZ:Number(getComputedStyle(b).zIndex)};})()`);
  assert.ok(sticky.left<2 && sticky.top<2 && sticky.headerZ>sticky.cellZ,JSON.stringify(sticky));
  await evaluate(`document.querySelector('.lead-table-scroll').scrollLeft=0`);
  const wheelPoint = await evaluate(`(()=>{const e=document.querySelector('.lead-table-scroll');e.scrollIntoView({block:'center'});const r=e.getBoundingClientRect();return {x:r.x+250,y:r.y+100};})()`);
  await send('Input.dispatchMouseEvent',{type:'mouseWheel',...wheelPoint,deltaX:120,deltaY:50}); await sleep(200);
  assert.ok(await evaluate(`document.querySelector('.lead-table-scroll').scrollLeft>0`));
  assert.equal(await evaluate(`location.pathname`),'/leads');
  results.interactions.push('Manager lead sort sends existing server parameters; phones are plain text; sticky customer/header stay aligned with correct stacking; wheel/trackpad scrolling does not navigate');

  // Explicit fixture error and empty cases never replace real app API behavior.
  await evaluate(`window.__auditScenario={emptyPath:'/leads'}`);
  await fill('input[placeholder="Name or phone"]','no-match');
  await waitFor(`!window.__auditPending && !document.querySelector('tbody tr')`);
  assert.ok(await evaluate(`/no leads|no .*match/i.test(document.querySelector('main').textContent)`));
  await evaluate(`window.__auditScenario={failPath:'/leads'}`);
  await fill('input[placeholder="Name or phone"]','failure');
  await waitFor(`!window.__auditPending && !!document.querySelector('[role="alert"]')`);
  assert.ok(await evaluate(`document.querySelector('[role="alert"]').textContent.length>0`));
  await evaluate(`window.__auditScenario={}`);
  results.interactions.push('Manager leads exposes fixture-based empty and error states without hiding errors');

  await navigate('/leads/101','manager');
  await clickText('Referral details');
  await clickText('Add missing CP / SM');
  await waitFor(`!!document.querySelector('[role="dialog"]')`);
  await fill('[role="dialog"] input','Audit partner');
  await evaluate(`(()=>{const d=document.querySelector('[role="dialog"]');const controls=[...d.querySelectorAll('button,input,select,textarea')].filter(n=>!n.disabled&&n.getClientRects().length);controls.at(-1).focus();})()`);
  await key('Tab',9);
  assert.equal(await evaluate(`document.activeElement.getAttribute('aria-label')`),'Close dialog');
  await click('[role="dialog"] button[type="submit"]');
  await waitFor(`!!document.querySelector('.app-result-dialog')`); await sleep(350);
  assert.ok(await evaluate(`!!document.querySelector('[role="dialog"] input')`));
  await key('Escape',27);
  await waitFor(`!document.querySelector('.swal2-popup')`);
  assert.equal(await evaluate(`document.querySelector('[role="dialog"] input').value`),'Audit partner');
  assert.ok(await evaluate(`document.body.textContent.includes('Local audit: simulated validation failure')`));
  await key('Escape',27);
  await waitFor(`!document.querySelector('.app-modal')`);
  await clickText('Actions'); await clickText('Delete lead');
  await waitFor(`!!document.querySelector('[role="alertdialog"]')`);
  assert.equal(await evaluate(`document.querySelector('[role="alertdialog"]').closest('main')`),null);
  assert.equal(await evaluate(`document.querySelector('[role="alertdialog"] button[type="submit"]').disabled`),true);
  await key('Escape',27);
  assert.equal(await evaluate(`!!document.querySelector('[role="alertdialog"]')`),false);
  results.interactions.push('Lead CP/SM modal traps focus; simulated mutation error stays above it and Escape preserves entered values; destructive confirmation is portalled, disabled until confirmed, and Escape closes without deletion');

  await viewport(390); await navigate('/employee-leads/scheduled','employee');
  await clickText('Reschedule');
  await waitFor(`!!document.querySelector('.app-modal')`);
  const modalBounds = await evaluate(`(()=>{const r=document.querySelector('.app-modal').getBoundingClientRect();return {left:r.left,right:r.right,top:r.top,bottom:r.bottom,width:innerWidth,height:innerHeight};})()`);
  assert.ok(modalBounds.left>=0&&modalBounds.right<=modalBounds.width&&modalBounds.top>=0&&modalBounds.bottom<=modalBounds.height,JSON.stringify(modalBounds));
  await screenshot('schedule-form-mobile-390');
  await key('Escape',27);
  results.interactions.push('Mobile scheduled-lead form fits viewport and closes with Escape');

  await navigate('/admin/accounts','admin');
  await click('#admin-tab-employee');
  assert.equal(await evaluate(`document.querySelector('#admin-tab-employee').getAttribute('aria-selected')`),'true');
  await key('ArrowLeft',37);
  assert.equal(await evaluate(`document.querySelector('#admin-tab-manager').getAttribute('aria-selected')`),'true');
  await clickText('Add Manager');
  await waitFor(`!!document.querySelector('.app-modal')`);
  await key('Escape',27);
  assert.equal(await evaluate(`!!document.querySelector('.app-modal')`),false);
  results.interactions.push('IT Admin account tabs support keyboard navigation; create-account dialog opens/closes without writes');

  await navigate('/employee-leads');
  assert.equal(await evaluate(`window.__auditRequests.some(r=>r.url.includes('/leads/mine/history'))`),false);
  await evaluate(`window.__auditScenario={failPath:'/leads/mine/history'}`);
  await click('[role="tablist"] button:nth-child(2)');
  await waitFor(`!window.__auditPending && !!document.querySelector('[role="alert"]')`);
  await click('[role="tablist"] button:first-child');
  await waitFor(`!window.__auditPending && !!document.querySelector('tbody tr') && !document.querySelector('[role="alert"]')`);
  results.interactions.push('Employee leads requests only the selected tab; simulated history failure does not hide current assignments');

  await navigate('/leads/scheduled','manager');
  await evaluate(`window.__auditScenario={slowSearch:'Audit Customer 01'}`);
  await fill('input[placeholder="Customer or phone"]','Audit Customer 01');
  assert.ok(await evaluate(`document.body.textContent.includes('Loading')`));
  await fill('input[placeholder="Customer or phone"]','Audit Customer 26');
  await waitFor(`!window.__auditPending && document.querySelector('tbody tr')?.textContent.includes('Audit Customer 26')`);
  assert.equal(await evaluate(`document.querySelectorAll('tbody tr').length`),1);
  results.interactions.push('Scheduled leads loading is visible; a slow old response cannot replace a newer search result');

  await viewport(390); await navigate('/leads','manager');
  await fill('input[placeholder="Name or phone"]','');
  await waitFor(`!window.__auditPending && !!document.querySelector('.lead-table-scroll')`);
  await evaluate(`document.querySelector('.lead-table-scroll').scrollIntoView({block:'center'})`);
  await send('Emulation.setTouchEmulationEnabled',{enabled:true,maxTouchPoints:1});
  const touchPoint = await evaluate(`(()=>{const r=document.querySelector('.lead-table-scroll').getBoundingClientRect();return {x:r.left+250,y:Math.max(100,r.top+100)};})()`);
  await send('Input.synthesizeScrollGesture',{...touchPoint,xDistance:-100,yDistance:-100,gestureSourceType:'touch',preventFling:true,speed:400});
  if (!await evaluate(`(()=>{const t=document.querySelector('.lead-table-scroll');return t.scrollTop>0||t.scrollLeft>0;})()`)) {
    await send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[touchPoint]});
    for (let step=1;step<=8;step++) { await send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x:touchPoint.x-step*12,y:touchPoint.y-step*12}]}); await sleep(20); }
    await send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]}); await sleep(250);
  }
  results.touchCheck = await evaluate(`(()=>{const t=document.querySelector('.lead-table-scroll');return {scrollTop:t.scrollTop,scrollLeft:t.scrollLeft,scrollHeight:t.scrollHeight,clientHeight:t.clientHeight,touchAction:getComputedStyle(t).touchAction,overflow:getComputedStyle(t).overflow};})()`);
  assert.ok(results.touchCheck.scrollTop>0||results.touchCheck.scrollLeft>0,JSON.stringify(results.touchCheck));
  assert.equal(await evaluate(`location.pathname`),'/leads');
  await send('Emulation.setTouchEmulationEnabled',{enabled:false});
  results.interactions.push('Emulated touch scrolling moves the lead table without opening a row; physical-device gestures remain unverified');

  // A 1440px browser at 200% zoom has a 720 CSS-pixel layout viewport.
  // This verifies equivalent reflow, without claiming native browser-toolbar zoom.
  await send('Emulation.setDeviceMetricsOverride',{width:720,height:450,deviceScaleFactor:2,mobile:false});
  for(const [role,route] of [['employee','/employee-dashboard'],['manager','/leads'],['manager','/leads/101'],['manager','/employees/new'],['admin','/admin/accounts']]){
    await navigate(route,role);
    results.layouts.push({role,route,zoom:'200% equivalent reflow',...await evaluate(`({width:innerWidth,scrollWidth:document.documentElement.scrollWidth})`)});
  }
  results.nativeBrowserZoom = 'Unverified: checked 200% equivalent reflow at 720 CSS px / deviceScaleFactor 2 instead.';
  results.overflow = results.layouts.filter(row=>row.scrollWidth>row.width+1);
  fs.writeFileSync(path.join(root,'browser-results.json'),JSON.stringify(results,null,2));
  console.log(JSON.stringify({layouts:results.layouts.length,overflow:results.overflow,interactions:results.interactions,errors:results.errors}));
  assert.equal(results.overflow.length,0,'Page-level horizontal overflow detected');
  assert.equal(results.errors.length,0,'Browser runtime errors detected');
  await send('Browser.close');
}
main().catch(error=>{
  results.failure=error.stack;fs.writeFileSync(path.join(root,'browser-results.json'),JSON.stringify(results,null,2));console.error(error.message);process.exitCode=1;
}).finally(()=>{ws?.close();browser.kill();});
