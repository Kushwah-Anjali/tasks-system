// Assemble the local audit evidence; never imported into the application.
const fs = require('node:fs');
const path = require('node:path');
const cp = require('node:child_process');
const root = path.resolve(__dirname, '../..');
const results = JSON.parse(fs.readFileSync(path.join(__dirname, 'browser-results.json'), 'utf8'));
const lint = JSON.parse(fs.readFileSync(path.join(__dirname, 'lint-results.json'), 'utf8'));
const git = args => cp.execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: ['ignore','pipe','ignore'] }).trim();
const changed = git(['diff','--numstat','--','client']).split('\n').filter(Boolean).map(line=>line.split('\t').at(-1));
const untracked = git(['ls-files','--others','--exclude-standard','--','client/src']).split('\n').filter(Boolean);
const files = [...new Set([...changed,...untracked])].sort();
const routeSources = {
  '/employee-dashboard':'EmployeeDashboard', '/employee-tasks':'EmployeeTasks', '/employee-leads':'EmployeeLeads', '/employee-leads/scheduled':'ScheduledLeads', '/employee-leads/101':'EmployeeLeadDetails', '/employee-leads/101/history/501':'EmployeeAssignmentHistory',
  '/settings':'Settings', '/attendance':'AttendanceManagement', '/dashboard':'ManagerDashboard', '/tasks':'Tasks', '/tasks/201':'TaskDetails', '/leads':'Leads', '/leads/scheduled':'ScheduledLeads', '/leads/101':'LeadDetails', '/employees':'Employees', '/employees/new':'AddEmployee', '/admin/accounts':'AdminAccounts', '/login':'Login',
};
const partialWorkflows = {
  EmployeeDashboard: 'Shortcut navigation, matching geometry and drawer interactions checked.',
  EmployeeTasks: 'Client sorting/filtering across all fixtures before pagination checked. Real task mutations unverified.',
  EmployeeLeads: 'Selected-tab requests and history-error isolation checked. Real assignment authorization unverified.',
  ScheduledLeads: 'Pagination, visible loading, response races, mobile modal and Escape checked. Real schedule mutations unverified.',
  LeadDetails: 'Sticky list navigation, detail tabs, CP/SM error preservation and delete-dialog safety checked. Deletion was not submitted.',
  EmployeeLeadDetails: 'Fixture Follow-up detail layout checked. Submission and other business states unverified.',
  EmployeeAssignmentHistory: 'Synthetic historical assignment detail layout checked. Real historical data unverified.',
  Settings: 'Password mismatch validation, avatar simulated success, centered result and dismissal checked. Real persistence unverified.',
  AdminAccounts: 'Role tabs and keyboard navigation; create-dialog opening/closing checked. Account mutations unverified.',
  AddEmployee: 'Responsive form layout checked; real registration workflow unverified.',
  AttendanceManagement: 'Manager and attendance-enabled employee layouts checked; marking/history persistence unverified.',
  ManagerDashboard: 'Fixture statistics and empty recent-attendance layout checked; real statistics unverified.',
  Tasks: 'Existing server sorting/pagination configuration preserved; fixture layout checked. Full task workflow unverified.',
  TaskDetails: 'Fixture task overview/timeline layout checked; real task history unverified.',
  Employees: 'Fixture table/filter layout checked; employee editing/access mutations unverified.',
  Login: 'Public smoke without fixtures checks native email validation and password visibility. No real sign-in attempted.',
};
const coverage = [...new Map(results.layouts.filter(row=>row.requestedWidth).map(row=>[row.role+':'+row.route,{role:row.role,route:row.route}])).values()].map(screen=>{
  const page = routeSources[screen.route];
  const checks = results.layouts.filter(row=>row.role===screen.role&&row.route===screen.route&&row.requestedWidth);
  return {...screen,source:`src/pages/${page}.tsx`,inspected:true,change:'Changed: shared design system plus page-specific icon/panel or interaction changes',verified:checks.map(row=>row.width),layoutStatus:checks.length===5&&checks.every(row=>row.scrollWidth<=row.width+1&&!row.alerts.length)?'Passed with local fixtures':'Partial or failed; inspect browser-results.json',functionalCoverage:partialWorkflows[page],blockedUnverified:'Live API responses, backend authorization, persistence and complete business workflows were not tested.'};
});
const report = {
  scope:'Frontend only. No push, deployment, backend/database/schema or API contract changes.',
  baseline:git(['rev-parse','--short','HEAD']),
  environment:results.environment,
  applicationURL:'http://127.0.0.1:5174 (built frontend, loopback-only static server; no backend proxy)',
  completed:[
    'Shared system font, 24–28px page titles, hierarchical section/body/supporting text; blue actions and existing semantic status meanings.',
    'Shared restrained light-glass surfaces with solid fallback, opaque inputs/table bodies, 4px Tailwind spacing scale and 44px control targets.',
    'Existing Phosphor icon family with bold context defaults; common action mappings, navigation/shortcut icon sizes, icon-button labels/tooltips.',
    'Matching My Tasks/My Leads cards, existing routes/permissions, desktop columns and mobile stacking.',
    'Compact shared role shells, mobile drawer inert states, focus trap/Escape/restoration, immediate backdrop removal and expanded-state attributes.',
    'Shared portalled dialogs, visible viewport-bounded content, topmost keyboard handling, result-dialog layering, busy-close guards and preserved errors/input values.',
    'Shared table scrolling/panning, plain-text lead phones, sticky header/customer stacking, complete-data employee task sorting/filtering/pagination.',
    'Fixed scheduled-lead pagination resetting to page 1, stale search responses, and employee lead tab request/error coupling.',
    'Replaced inert header search with existing-route quick links; clarified unsupported login controls; improved login validation/password accessibility.',
    'Settings now has one page heading. Employee creation preserves the existing confirmation-driven navigation flow.',
  ],
  coverage,
  checks:{typescript:'Passed: tsc -b --pretty false',lint:{errors:lint.reduce((n,file)=>n+file.errorCount,0),warnings:lint.reduce((n,file)=>n+file.warningCount,0),warningRules:[...new Set(lint.flatMap(file=>file.messages.map(message=>message.ruleId)))]},productionBuild:'Passed: tsc -b && vite build. Existing large-chunk warning remains.',realApplicationSmoke:results.realApplicationSmoke,fixtureInteractions:results.interactions,layoutChecks:results.layouts.length,browserErrors:results.errors,overflow:results.overflow,nativeBrowserZoom:results.nativeBrowserZoom,runFailure:results.failure||null},
  limitations:[
    'All authenticated screen data and mutation responses are synthetic fixtures injected only into the audit browser. These tests do not establish real APIs, authorization or persistence.',
    'Production output was scanned and contains no fixture adapter or synthetic-data marker; src has no audit/fixture imports.',
    'Native browser-toolbar 200% zoom is unverified; equivalent reflow at 720 CSS px / 2x device scale was checked separately.',
    'Emulated touch/wheel/mouse behavior was checked; physical devices and other browser engines remain unverified.',
    'Existing unavailable photo storage/upload behavior and self-service password recovery/session-duration support require separate backend/product work; no frontend simulation was added.',
  ],
  previousTestingFindings:[
    'Integrated browser request interception and screenshot resizing were unreliable; its preliminary screenshots are not used as evidence.',
    'The original headless run completed 105 fixture layouts but stopped at shortcut navigation. A fading backdrop could intercept clicks; it now unmounts immediately.',
    'Result-dialog centering was initially asserted during its opening animation. The settled dialog passed; this was a test-timing issue.',
    'Later test selectors attempted closed/hidden controls and an employee-only screen via the manager URL. Those were harness defects, not authorization defects.',
    'A dev-server navigation returned a blank page before React mounted. Final evidence is captured against the built frontend.',
    'Vite initially failed due sandbox access to configuration. The authorized build outside the sandbox passed.',
  ],
  unusedExistingComponents:['src/components/employeeTasks/TaskSummaryCards.tsx','src/components/tasks/EmployeeTaskTable.tsx','src/components/tasks/TaskDetailsModal.tsx','src/components/tasks/TaskProgressBar.tsx'],
  unusedNote:'These existing alternatives are unreachable from the current main.tsx import graph and were retained to avoid deleting unrelated code. The new shared design, table, icon and drawer modules are used.',
  modifiedFiles:files,
  addedAuditFiles:fs.readdirSync(__dirname).filter(file=>!['screenshots','report.html','screen-coverage.json'].includes(file)),
  screenshots:results.screenshots,
};
fs.writeFileSync(path.join(__dirname,'screen-coverage.json'),JSON.stringify(report,null,2));
const escape = value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const list = values=>'<ul>'+values.map(value=>'<li>'+escape(value)+'</li>').join('')+'</ul>';
const gallery=results.screenshots.map(file=>`<figure><a href="screenshots/${escape(file)}"><img loading="lazy" src="screenshots/${escape(file)}" alt="Fixture-based browser screenshot: ${escape(file)}"></a><figcaption>${escape(file)} — local fixture data</figcaption></figure>`).join('');
fs.writeFileSync(path.join(__dirname,'report.html'),`<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Frontend consistency audit</title><style>body{font:15px/1.6 system-ui,sans-serif;color:#1e293b;background:#f3f6fa;margin:0}main{max-width:1200px;margin:auto;padding:24px}h1{font-size:28px}h2{margin-top:32px;font-size:20px}.notice,section,figure{background:white;border:1px solid #dce3ed;border-radius:16px;padding:20px}table{border-collapse:collapse;min-width:900px;width:100%;font-size:13px}td,th{border-bottom:1px solid #dce3ed;padding:12px;text-align:left;vertical-align:top}.scroll{overflow:auto}a{color:#1d4ed8}.gallery{display:grid;grid-template-columns:repeat(auto-fit,minmax(280px,1fr));gap:16px}figure{margin:0}img{max-width:100%;max-height:550px;object-fit:contain;object-position:top}figcaption{font-size:12px;overflow-wrap:anywhere}code{overflow-wrap:anywhere}li{margin-bottom:8px}</style><main><h1>Frontend consistency and responsiveness audit</h1><p class="notice"><strong>Evidence boundary:</strong> public smoke tests use the built application without fixtures. Authenticated screen layouts and interactions use synthetic browser fixtures. No production writes, real sign-in, backend authorization or persistence verification was performed.</p><p>Baseline: ${escape(report.baseline)}. ${results.layouts.length} layout/reflow checks. Lint: ${report.checks.lint.errors} errors, ${report.checks.lint.warnings} compatibility warnings. <a href="screen-coverage.json">Full structured report and file manifest</a> · <a href="browser-results.json">Raw browser results</a></p><h2>Completed changes</h2>${list(report.completed)}<h2>Screen coverage</h2><p>Every row is source-inspected and changed through shared styling and/or its page component. Verification below is local and fixture-based; the final column states its practical limits.</p><div class="scroll"><table><thead><tr><th>Role / route</th><th>Screen</th><th>Layout verification</th><th>Interaction coverage / remaining work</th></tr></thead><tbody>${coverage.map(row=>`<tr><td>${escape(row.role)}<br><code>${escape(row.route)}</code></td><td><a href="../${escape(row.source)}">${escape(row.source)}</a></td><td>${escape(row.layoutStatus)}<br>${row.verified.join(', ')}px</td><td>${escape(row.functionalCoverage)}<br>${escape(row.blockedUnverified)}</td></tr>`).join('')}</tbody></table></div><h2>Checks</h2>${list([report.checks.typescript,report.checks.productionBuild,...(results.realApplicationSmoke||[]),...(results.interactions||[])])}<h2>Limitations and backend-dependent work</h2>${list(report.limitations)}<h2>Earlier failed/unfinished attempts</h2>${list(report.previousTestingFindings)}<h2>Actual browser screenshots</h2><p>Captured from the built frontend with synthetic local data. Click to open the original PNG.</p><div class="gallery">${gallery}</div><h2>Modified application files</h2><p>Only client files were changed for this frontend task. Existing backend changes from the earlier login work were preserved.</p><ul>${files.map(file=>`<li><a href="../${escape(file.replace(/^client\//,''))}">${escape(file)}</a></li>`).join('')}</ul><h2>Existing unused alternatives retained</h2>${list(report.unusedExistingComponents)}<p>${escape(report.unusedNote)}</p></main></html>`);
console.log(JSON.stringify({screens:coverage.length,applicationFiles:files.filter(file=>file.startsWith('client/src/')).length,layouts:results.layouts.length,interactions:results.interactions.length,failure:results.failure||null}));
