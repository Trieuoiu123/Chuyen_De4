---
name: code-and-security-review
description: Audit checklist for Jetpack Compose UI, SecureSessionStorage, ProgressStore, Supabase RLS migrations, and Edge Functions (auth-callback, livekit-token) against SECURITY-REVIEW.md and DESIGN-1.9.md.
---

# Code and Security Review

Use this skill before shipping changes or when auditing `com.lingo.app` and `supabase/`.

## 1. Jetpack Compose UI & Anti-Slop Checklist
- **No hardcoded hex colors**: Search `app/src/main/java/com/lingo/app/ui/*.kt` for `Color(0x` outside `DesignTokens.kt` and `Theme.kt`. All screen/component colors must use `LocalLingoPalette` / theme getters so `ThemeMode.PAPER` and `ThemeMode.NIGHT` both render cleanly.
- **Contrast & Accessibility**: Never place `Cream` or white text on `Coral` (fails WCAG AA). Verify 48dp minimum touch targets, `contentDescription` on icon-only controls, and `fontScale >= 1.5f` / 200% font-scale scrollability.
- **State separation**: Keep persistence, scoring, and network calls in `data/` (`ProgressStore`, `CallStore`, pure domain objects), not inside `*Screen.kt`.

## 2. Android Storage, Manifest & Secrets
- **`SecureSessionStorage.kt`**: Confirm Supabase sessions use `EncryptedSharedPreferences` backed by Android Keystore (`MasterKey.KeyScheme.AES256_GCM`) with `MemorySessionManager()` fallback—never plaintext `SharedPreferences`.
- **Backup exclusions**: Verify `app/src/main/res/xml/backup_rules.xml` and `data_extraction_rules.xml` both exclude `lingo_secure_auth.xml` and `com.lingo.app_preferences.xml`.
- **`AndroidManifest.xml`**: Confirm `CAMERA`, `FOREGROUND_SERVICE`, `FOREGROUND_SERVICE_MEDIA_PROJECTION`, and `ScreenCaptureService` remain removed via `tools:node="remove"`, and only `MainActivity` is `android:exported="true"`.
- **`ProgressStore.kt`**: Verify preference decoding (`ReviewQueue.decode`, `ThemeMode`) validates IDs (`^[A-Za-z0-9_-]{1,80}$`), bounds counts/lines (`MAX_ITEMS = 200`), and never logs learner data or tokens.

## 3. Supabase RLS & Edge Functions
- **Migrations**: Never edit existing files in `supabase/migrations/`. Verify `20261026000000_security_hardening.sql` invariants: `anon` has no table grants, `authenticated` has `SELECT` only (all writes via `SECURITY DEFINER` RPCs), and internal helpers (`is_active_user`, `is_blocked_pair`, `touch_last_seen`, `expire_stale_calls`) remain revoked from `public, anon, authenticated`.
- **`supabase/functions/livekit-token/index.ts`**:
  - Enforces `POST` (plus `OPTIONS`), valid `Bearer` JWT via `supabase.auth.getUser(jwt)`, UUID `session_id`, participant membership (`caller_id` or `callee_id`), `status === "active"`, `!profile.is_banned`, non-empty `session.room_name`, and valid `LIVEKIT_URL`/`LIVEKIT_API_KEY`/`LIVEKIT_API_SECRET`.
  - Returns generic error messages (no stack traces or internal DB errors) with `Cache-Control: no-store` and `X-Content-Type-Options: nosniff`.
- **`supabase/functions/auth-callback/index.ts`**:
  - Returns `text/plain; charset=utf-8` with `cache-control: no-store`, `x-content-type-options: nosniff`, `referrer-policy: no-referrer`, and rejects unsupported HTTP methods.

## 4. Verification
Run unit tests, Android Lint, and debug build:
```bash
./gradlew :app:testDebugUnitTest :app:lintDebug :app:assembleDebug --no-daemon --max-workers=2 --console=plain
./gradlew --stop
```
