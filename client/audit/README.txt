Frontend consistency audit

Open report.html for the screen inventory, changed-file manifest, actual browser
screenshots, checks, and limitations. screen-coverage.json and browser-results.json
contain the structured evidence.

The authenticated screen data is synthetic. The fixtures and XHR adapter are
test resources, not application code. They are injected only into a separate
temporary-profile headless Edge browser. The runner blocks real /api/ traffic.
No real authentication, backend authorization, persistence, export generation,
or complete business workflow is established by these tests.

The report also records public login and unauthenticated-route smoke checks
performed without fixtures. No valid sign-in or production write is attempted.

Reproduce on this Windows workstation (requires the existing Node runtime and
installed Microsoft Edge; no added npm dependencies):

1. From client: npm.cmd run build
2. From client: node audit/serve-build.cjs
3. In another PowerShell window, from client:
   $env:UI_AUDIT_BASE='http://127.0.0.1:5174'
   node audit/run-browser-audit.cjs
   node audit/build-report.cjs

The local static server serves only dist on 127.0.0.1:5174 and has no backend
proxy. The browser runner refuses non-loopback target hosts.

Only the existing Vite build output belongs in a frontend deployment. This
audit directory is not imported by src and is absent from dist. Do not copy
test fixtures or the test XHR adapter into a deployed application.

Native browser-toolbar 200% zoom and physical devices remain unverified.
Equivalent 200% reflow (720 CSS-pixel viewport at 2x device scale), native mouse
and wheel events, and explicit emulated touchscreen events were checked.
