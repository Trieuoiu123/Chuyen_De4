# SmartEL (`com.lingo.app`) — Agent Instructions

This document defines the architecture, conventions, and guardrails for AI coding agents working in the `SmartEL` repository.

---

## 1. Project Overview & Architecture

`SmartEL` (`com.lingo.app`) is a native Android app (Kotlin + Jetpack Compose + Material 3, min SDK 26, target/compile SDK 37) for daily English learning and live audio-only practice calls.

- **Single-Activity & App Shell:** `MainActivity.kt` hosts `LingoTheme(mode)` and `LingoApp(...)` (`app/src/main/java/com/lingo/app/ui/LingoApp.kt`).
- **Overlay Navigation:** `LingoApp` manages top-level `Tab` state (`HOME`, `LEARN`, `PRACTICE`, `COMMUNITY`, `PROGRESS`) and modal/full-screen overlays (`lessonId`, `introLessonId`, `quizModeName`, `testKindName`, `showFlashcards`, `showWordBank`, `showRoleplay`, `showSentenceTiles`, `showSettings`, `reviewOrigin`, `showLevelPath`) via `openTab()`, `clearOverlays()`, and `openLesson()`.
- **Application-Scoped State Stores:** `ProgressStore` (`data/ProgressStore.kt`) and `CallStore` (`data/CallStore.kt`) are application-scoped (wired from `LingoApplication.kt`) and passed down into `LingoApp`.
- **Pure Domain Helpers (`app/src/main/java/com/lingo/app/data/`):**
  - `LevelSystem.kt` — XP, CEFR level progression, and scoring calculations.
  - `ReviewQueue.kt` — Smart Review queue encoding/decoding, validation, and two-right clearing logic.
  - `CutscenePolicy.kt` — Launch cutscene (`PAPER`/version-gated) and one-time lesson intro gating.
  - `NextStep.kt` — Next recommended learning step computation.
  - `ReminderSchedule.kt` — Practice reminder scheduling calculations.
- **Backend & Real-Time Audio:**
  - **Supabase Auth:** Email/password sign-up, sign-in, session restore (`SecureSessionStorage.kt`), and `lingo://reset-password` recovery.
  - **Supabase PostgREST:** `SELECT` on RLS-protected tables + `SECURITY DEFINER` RPCs for writes, matchmaking, friend codes, ratings, reports, blocks, and weekly leaderboards.
  - **Supabase Edge Functions:** `livekit-token` (JWT-authenticated LiveKit room token minting) and `auth-callback` (public confirmation landing page).
  - **LiveKit Cloud:** Audio-only rooms over WSS with reliable data messages for emoji reactions (no video, no in-call text).
- **Starter-Kit Adaptation Note:** Conventions from `quochn-RisingStar/jetpack-compose-starter-kit` (strict separation of UI vs. state/data, token-driven theming, composable previews and accessibility semantics) are adapted directly to SmartEL's existing `com.lingo.app` store/overlay architecture **without** introducing `ViewModel` or Jetpack Navigation boilerplate.

---

## 2. Mandatory Context-Reading Rules

Before making any non-trivial change, agents **must** read:
1. `BRIEF.md` — product scope, constraints, and acceptance criteria.
2. `DESIGN-1.9.md` — visual identity, typography, spacing, motion, and component specs.
3. `SECURITY-REVIEW.md` — attack surface, data-flow bounds, and accepted/fixed security findings.
4. `supabase/README.md` — Supabase Auth, schema/RPC, Edge Functions, and LiveKit setup.

---

## 3. UI Anti-Slop & Theme Rules

- **Token-Driven Styling Only:** Strictly enforce `DesignTokens.kt` (`LingoPalette`, `LingoPalettes.Paper`, `LingoPalettes.Night`, `LocalLingoPalette`, `LingoSpacing`, `LingoRadii`) and `Theme.kt` (`LingoTheme`, `ThemeMode.PAPER` / `ThemeMode.NIGHT`, `LingoTypography`, `LingoShapes`, `LingoMotion`).
- **No Hardcoded Colors:** Never hardcode `Color(0x...)` in `*Screen.kt` or `Components.kt`. Always read from `LocalLingoPalette.current` or the theme getters in `Theme.kt` (`Cream`, `Paper`, `Ink`, `InkSoft`, `Forest`, `Emerald`, `Mint`, `MintDeep`, `Lime`, `LimeSoft`, `Coral`, `CoralDeep`, `Peach`, `Blue`, `Sky`, `Purple`, `Lavender`, `Teal`, `Seafoam`, `DeepTeal`, `Gold`, `Sand`, `Line`, `Muted`, `Danger`, `PureWhite`, `OnCoral`, `OnBrandMuted`, `FocusRing`).
- **Touch Targets & Semantics:** Every interactive control must have at least a `48.dp` × `48.dp` touch target. All icon-only controls must provide a TalkBack `contentDescription`, and headings/interactive states must use proper Compose `semantics`.
- **WCAG 2.2 AA Contrast:** Verify contrast in both `ThemeMode.PAPER` and `ThemeMode.NIGHT`. **Never** place `Cream` or white text on `Coral` (use `OnCoral`, `CoralDeep`, or `Ink` instead).
- **No Color-Only Status Indicators:** Always pair success, error, or tricky/review states with an icon, label, or descriptive copy.
- **Font Scale & Motion:** Layouts must remain usable and scrollable at 200% font scale (`fontScale >= 1.5`), and transitions must use `LingoMotion` (`quick` 150 ms, `standard` 240 ms, `expressive` 600 ms, `celebration` 800 ms) while respecting system animation scale / reduced motion.

---

## 4. State-Separation & Domain Rules

- **Keep Logic Out of UI:** Keep persistence, scoring, review-queue state, and network/matchmaking logic inside `app/src/main/java/com/lingo/app/data/` (`ProgressStore`, `CallStore`, and pure Kotlin domain helpers) and **out** of `*Screen.kt` composables.
- **UI State Scope:** `*Screen.kt` composables should only manage ephemeral local UI state (e.g., scroll position, chip selection, form input before submission) and delegate state mutations to `ProgressStore` / `CallStore`.
- **Protect Leveling Math:** Never alter XP or leveling math in `LevelSystem.kt` unless explicitly requested by the user.
- **Preserve Local Data:** Never clear, rename, or break existing `SharedPreferences` keys in `ProgressStore` or `SecureSessionStorage` across app updates.

---

## 5. Database & Backend Rules

- **Immutable Existing Migrations:** Never edit existing SQL files in `supabase/migrations/` (`20261021000000_live_calls.sql`, `20261026000000_security_hardening.sql`). Always add a new timestamped migration file (`YYYYMMDDHHMMSS_<description>.sql`).
- **Zero Secrets in Client/Repo:** Never ship `service_role`, `LIVEKIT_API_SECRET`, `SUPABASE_DB_PASSWORD`, `SUPABASE_ACCESS_TOKEN`, or SMTP passwords in `local.properties`, tracked files, or the APK. Only the public `SUPABASE_URL` and `SUPABASE_ANON_KEY` belong in the Android build; deployment secrets stay in untracked `supabase/.env.local`.
- **RPC & RLS Discipline:** All database writes must go through validated `SECURITY DEFINER` RPCs with strict RLS policies; never grant broad table DML to `anon` or `authenticated`.

---

## 6. Testing & Verification Rules

- **No Superficial Post-Hoc Unit Tests:** NEVER write superficial unit tests after writing code just to pad coverage.
- **Maestro E2E Primary:** Highly prefer Maestro E2E tests (`.maestro/`) running on an active Android emulator or physical device as the primary verification mechanism, producing verifiable artifacts (screenshots and logs).
- **Failure-Mode-First for Domain Modules:** If testing a pure domain module in isolation (`LevelSystem.kt`, `ReviewQueue.kt`, `CutscenePolicy.kt`, `NextStep.kt`, `ReminderSchedule.kt`), FIRST list/write all failure modes and edge cases, THEN write the implementation.
- **Required Gradle Verification:** Always verify changes with:
  ```bash
  ./gradlew :app:testDebugUnitTest :app:assembleDebug --no-daemon --max-workers=2 --console=plain
  ./gradlew --stop
  ```
  Always run `./gradlew --stop` afterwards to release Gradle daemon memory.
