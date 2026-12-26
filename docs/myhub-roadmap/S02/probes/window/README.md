# S02 Windows private-window probe

Run from the designated author worktree with Node. Use the prepared physical temporary copy with its own Electron 45.3.3 x64 executable, production build and native dependencies.

```powershell
$stage = '<isolated-temporary-root>/stage/green-resources-manager'
node docs/myhub-roadmap/S02/probes/window/run.cjs $stage
node docs/myhub-roadmap/S02/probes/window/run.cjs $stage --host
node --test docs/myhub-roadmap/S02/probes/window/static.test.cjs
```

The first command starts a hidden native Electron window from the production private controller, store, preload and HTML. It enables the store with Windows safeStorage and the staged native driver, checks the one-time recovery-code view, unlocks using the form, verifies the recovery code using the form and checks the active database handle. It clicks the quick-lock button and observes destruction and handle closure, then reopens a fresh window and partition in the locked state. The runner closes that Electron process before starting a second one against the same synthetic store to verify cold-start locking.

The host command uses the real ordinary application bootstrap with the approved process-local witness. It invokes open and quick lock through the ordinary preload, checks the ordinary file-read IPC against synthetic control and protected files, and verifies disguise lock and simulated lock-screen and suspend. It verifies ordinary reads while the private window is open and after lock, and checks that clearing disguise or simulating resume leaves the private window closed.

Each command uses a new sibling directory under system TEMP. Its ordinary data root, browser profile and private store are separate. The runner retains the phase JSONL files and fixtures for review. Electron stdout and stderr go to the null sink. Diagnostics record phase identifiers and boolean results. Generated passwords and recovery codes stay in the test processes' memory. The probe suppresses application windows showing or taking focus, mutes audio and blocks network, clipboard, downloads and external launches. The native BrowserWindow, application IPC, preload and private storage remain active.

The host needs a stage snapshot that includes the validated S02 smoke hold-open path and a current renderer build. The runner leaves the physical application copy as supplied. These checks cover the isolated development flows. A packaged release and the full G1–G6 matrix need their own acceptance.
