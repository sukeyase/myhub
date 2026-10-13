# Optional local HTTP integration

The private desktop build does not start its HTTP API by default. The normal
resource-management UI uses its existing trusted Electron IPC and does not need
this service. Automatic upstream updating remains disabled separately.

Only a process launched with the exact environment value
`GRM_ENABLE_HTTP_API=1` starts the optional API. Unset it, or use any other value,
and restart the application to keep the API off. No application setting silently
enables it. The service binds only to `127.0.0.1:8765`; this is not a remote or LAN
service.

When deliberately enabled, it provides read/create/update/delete operations for
local resource records. Native integrations must send `Host: 127.0.0.1:8765` or
`Host: localhost:8765`. Requests without an Origin header are allowed for these
hosts. Requests with Origin must match the exact HTTP origin of that Host,
including port. Other hosts, opaque (`null`) origins and cross-origin browser
requests are rejected with 403 before JSON parsing or database route execution.
There are no wildcard or other cross-origin CORS grants. A browser frontend on
another port is cross-origin and is not supported by this private-build API.
Duplicate Host or Origin headers are rejected using the original header list,
before Node's normalized headers can hide a conflicting duplicate Host.

This request boundary is not authentication. Any local process able to connect
can still read or mutate records when the API is enabled, including by sending
its own headers. Enable it only when that local-process access is intended.
Disabling the API is the default privacy boundary; do not expose or proxy this
port to another machine.

The existing graceful shutdown still waits for an active API server to close.
With the API disabled, its stop operation completes as idle. No HTTP server or
real database is needed for the focused VM regression tests:

- `src/tests/desktop-rebuild/api-server-request-boundary.spec.ts`
- `src/tests/desktop-rebuild/api-server-close-completion.spec.ts`
- `src/tests/desktop-rebuild/api-server-close-callback-races.spec.ts`
- `src/tests/desktop-rebuild/main-service-quit-wait.spec.ts`

These tests cover the actual module/route source with in-memory dependencies;
they are not a claim of live browser, Electron, socket or installer validation.
