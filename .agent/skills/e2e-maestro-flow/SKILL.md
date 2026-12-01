---
name: e2e-maestro-flow
description: Standards for authoring and executing Maestro E2E YAML flows against com.lingo.app on a connected Android emulator or physical device with verifiable screenshot and log artifacts.
---

# E2E Maestro Flow

Use this skill when creating, updating, or running `.maestro/*.yaml` end-to-end tests for `com.lingo.app`.

## Prerequisites
1. Ensure an Android emulator or physical device is online (`adb devices`).
2. Build and install the debug APK:
   ```bash
   ./gradlew :app:assembleDebug --no-daemon --max-workers=2 --console=plain
   adb install -r app/build/outputs/apk/debug/app-debug.apk
   ./gradlew --stop
   ```
3. Ensure `maestro` CLI is available on `PATH` (or `D:\maestro\maestro\bin\maestro.bat`).

## Flow Authoring Standards
- Always set `appId: com.lingo.app` at the top of each `.maestro/*.yaml` file.
- **Launch Cutscene handling**: On cold start, `LaunchCutscene` renders a 3.2s full sequence (first launch per version) or 1.2s sting (subsequent launches) with a **Skip intro** action (`CutsceneScreen.kt`). Use `tapOn` with `optional: true` on `"Skip intro"` or `waitForAnimationToEnd` before asserting `FirstLoginScreen` or `HomeScreen`.
- **Signed-out vs Signed-in builds**:
  - Debug builds without `LINGO_SUPABASE_URL` / `LINGO_SUPABASE_ANON_KEY` in `local.properties` show `FirstLoginScreen` on first launch and display offline/unconfigured states in `CallHubScreen` (`"Calls are offline in this build"`).
  - Never hardcode real user credentials or Supabase secrets in `.maestro/*.yaml` files.
- **ThemeMode & Accessibility**: Prefer `assertVisible` on stable text/labels rather than brittle pixel coordinates whenever possible, and call `takeScreenshot` at key milestones so artifacts are verifiable.

## Execution & Artifacts
Run the suite and save screenshots + debug logs:
```bash
maestro test .maestro/ --format junit --output .maestro/report.xml
```
Or run individual flows with `--debug-output .maestro/artifacts/`.
Record the exact command, device serial/API level, pass/fail counts, and screenshot paths in `TEST-REPORT.md`.
