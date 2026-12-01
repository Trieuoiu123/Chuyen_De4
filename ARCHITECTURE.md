# Architecture

SmartEL is a local-first Android app with an optional live-voice and account backend powered by **Supabase** and **LiveKit Cloud**. Learning progress, lessons, exams, Smart Review, and appearance preferences live on the device; Supabase owns authentication, matching, friend codes, safety controls, and the weekly leaderboard; LiveKit Cloud carries WebRTC audio and in-call emoji reactions.

---

## 1. End-to-End Data Flow

```text
┌─────────────────────────────────────────────────────────────────────────────┐
│ Android App (LingoApplication)                                              │
│                                                                             │
│  MainActivity ──► LingoTheme(ThemeMode) ──► LingoApp (UI Router & Overlays) │
│                         │                         │                         │
│                         ▼                         ▼                         │
│                  ProgressStore              CallStore (CallPhase FSM)       │
│            (SharedPreferences:              │         │                     │
│             lingo_progress)                 │         ├─► SecureSessionStorage
│                                             │         │   (Keystore AES-256)│
│                                             │         │                     │
│                                             │         ├─► LiveKit Room SDK  │
└─────────────────────────────────────────────┼─────────┼─────────────────────┘
                                              │         │
                 HTTPS (Auth, PostgREST RPCs, │         │ WSS (Audio + Data)
                        Edge Functions)       ▼         ▼
┌──────────────────────────────────┐    ┌─────────────────────────────────────┐
│ Supabase                         │    │ LiveKit Cloud                       │
│  • Auth (Email/Password + Reset) │    │  • WebRTC Audio Rooms               │
│  • PostgREST + RLS               │    │  • Microphone Track Publish/Sub     │
│  • SECURITY DEFINER RPCs         │    │  • Reliable Data ("lingo.reaction") │
│  • Edge: livekit-token           │    └─────────────────────────────────────┘
│  • Edge: auth-callback           │
└──────────────────────────────────┘
```

### Application Lifetime & Activity Shell

- **`LingoApplication`** (`app/src/main/java/com/lingo/app/LingoApplication.kt`) owns process-scoped `ProgressStore` and `CallStore` instances so configuration changes (such as screen rotation) never abandon an active exam, weekly test, or live voice call. On startup, it creates the notification channel and re-schedules local practice reminders if enabled.
- **`MainActivity`** (`app/src/main/java/com/lingo/app/MainActivity.kt`) enables edge-to-edge rendering, updates system status/navigation bar icon contrast via `applySystemBars(mode)` whenever `ThemeMode` changes, wraps the UI in `LingoTheme`, and forwards one-shot `recoveryIntent` (`lingo://reset-password`) and `EXTRA_OPEN_PRACTICE` intents to `LingoApp` before clearing them from the activity intent.
- **`LingoApp`** (`app/src/main/java/com/lingo/app/ui/LingoApp.kt`) routes between top-level gates and overlays:
  1. `LaunchCutscene` (if `!launchCutsceneDone`)
  2. `FirstLoginScreen` (mandatory when `callStore.isConfigured` and the user is restoring a session, signed out, or completing password recovery)
  3. `TestSessionScreen` (active CEFR level exam or weekly test)
  4. `CallSessionScreen` (active call when `callStore.phase != CallPhase.IDLE`)
  5. Feature overlays (`LevelPathScreen`, `LessonIntro` → `LessonScreen`, `QuizScreen` + `ReviewOverlay`, `FlashcardScreen`, `WordBankScreen`, `RoleplayScreen`, `SentenceTilesScreen`)
  6. Main 5-tab `Scaffold` (`Home`, `Learn`, `Practice`, `Call`, `Progress`) and the Settings sheet.

### Local Persistence (`ProgressStore`)

`ProgressStore` (`app/src/main/java/com/lingo/app/data/ProgressStore.kt`) wraps `SharedPreferences("lingo_progress")` and exposes all values as Compose `mutableStateOf` / `mutableIntStateOf` properties so writes propagate immediately across every screen:

- **Learning state:** `totalXp`, `todayXp`, `streak`, `bestStreak`, `dailyGoal`, `cefrLevel`, `activeDays`, `completedLessons`, `completedExams`, `completedRoleplays`, `solvedSentences`, `masteredWords`, `savedWords`, `quizAttempts`, `quizCorrect`, `perfectQuizzes`, and `totalMinutes`.
- **Tests & recovery:** On `init`, `settleAbandonedAttempts()` checks `activeLevelExamTarget` and `weeklyAttemptInProgress` so a killed process mid-exam enforces the retry cooldown (`examRetryAfterDay`).
- **Smart Review & UI preferences:** `reviewItems` (encoded `ReviewQueue`), `themeMode` (`PAPER` or `NIGHT`), `launchCutsceneVersion`, `lessonIntrosSeen`, and local reminder schedule settings (`remindersEnabled`, `reminderHour`, `reminderMinute`).

### Auth & Session Storage (`SecureSessionStorage` & `CallStore`)

- **`SecureSessionStorage`** (`app/src/main/java/com/lingo/app/data/SecureSessionStorage.kt`) stores the Supabase auth session (refresh token) in `EncryptedSharedPreferences("lingo_secure_auth")` backed by an Android Keystore `MasterKey` (`AES256_GCM` values, `AES256_SIV` keys). On first launch after upgrading from v1.8 or earlier, it migrates any legacy plaintext session from `com.lingo.app_preferences` and clears the old file. If the Keystore cannot be opened, it clears legacy preferences and falls back to `MemorySessionManager` rather than writing tokens in plaintext.
- **Password recovery:** Clicking a `lingo://reset-password` email link opens `MainActivity`, which passes the URI to `CallStore.handlePasswordResetLink`. `CallStore` extracts the implicit-flow `access_token` into memory only (never persisted) and sends a single `PUT /auth/v1/user` request with the new password before signing out any stale session.

### Live Voice Call Flow (`CallStore`, Supabase, and LiveKit)

`CallStore` (`app/src/main/java/com/lingo/app/data/CallStore.kt`) coordinates Supabase Auth, PostgREST RPCs, and the LiveKit Android SDK (`Room`) behind a single `CallPhase` state machine (`IDLE`, `SEARCHING`, `RINGING`, `CONNECTING`, `CONNECTED`, `SUMMARY`, `ERROR`):

1. **Profile & Presence:** On authentication, `CallStore` calls `sync_profile` (pushing the learner's local `cefrLevel`), loads `my_profile` and `queue_size`, and starts background polling via `my_call_state()` to detect incoming friend calls.
2. **Matching / Ringing:**
   - **Random same-level match:** `startMatch()` polls `claim_match()` every 2 seconds. On the server, `claim_match()` acquires a per-level PostgreSQL advisory lock (`pg_advisory_xact_lock`), skips blocked or banned users, pairs the oldest waiting learner at the same CEFR level, and creates an `active` session in `call_sessions`.
   - **Friend-code call:** `startFriendCall(code)` calls `start_friend_call(p_code)`, creating a `ringing` session (cross-level allowed). The callee polls `my_call_state()`, enters `RINGING`, and calls `accept_call(p_session)` or `decline_call(p_session)`.
3. **Token Minting & WebRTC Join:** Once the session is `active`, `CallStore` transitions to `CONNECTING`, requests microphone permission if needed, and POSTs `{ "session_id": "<uuid>" }` to the `livekit-token` Supabase Edge Function with the user's Supabase JWT.
4. **In-Call & Teardown:** `livekit-token` verifies session membership, active status, and non-banned profile status, then signs a 2-hour LiveKit `AccessToken` scoped to `session.room_name` with microphone publish and data-channel permissions. `CallStore` connects the LiveKit `Room`, publishes the local microphone track, and exchanges emoji reactions (`CallReaction`) over reliable data messages on topic `lingo.reaction`. Ending, skipping, or reporting calls updates `call_sessions` via `end_call` or `report_call` (which triggers an automatic block), and post-call ratings go through `rate_call`.

---

## 2. Theming (`DesignTokens.kt`, `Theme.kt`, `ThemeMode`)

The design system supports two appearances defined by `ThemeMode` (`PAPER` and `NIGHT`):

- **Tokens (`app/src/main/java/com/lingo/app/ui/DesignTokens.kt`):**
  - `LingoPalette` defines every semantic and surface color (`cream`, `paper`, `ink`, `inkSoft`, `forest`, `emerald`, `mint`, `lime`, `coral`, `onCoral`, `onBrandMuted`, `focus`, etc.).
  - `LingoPalettes.Paper` is the default warm-paper and deep-forest palette.
  - `LingoPalettes.Night` is a dark-forest and lime palette where `forest` becomes bright lime (`#D9F27C`) and `cream`/`paper` become dark forest surfaces (`#0E1713` / `#16221C`), preserving WCAG contrast across existing `Forest`/`Cream` call sites.
  - `LingoSpacing` provides the shared spacing scale (`xxs` 4 dp through `xxl` 32 dp).
- **Theme Wiring (`app/src/main/java/com/lingo/app/ui/Theme.kt`):**
  - `LingoTheme(mode: ThemeMode)` provides `LocalLingoPalette` via `CompositionLocalProvider` and configures Material 3 `colorScheme`, `LingoTypography` (serif display/headline, sans body/label), and `LingoShapes`.
  - Top-level `@Composable` color getters (`Cream`, `Paper`, `Ink`, `Forest`, `OnCoral`, `OnBrandMuted`, `FocusRing`, etc.) read `LocalLingoPalette.current`, allowing screens to react immediately when `ProgressStore.themeMode` changes.
- **Persistence & Exceptions:** `theme_mode` is persisted locally in `ProgressStore` and intentionally survives a learning-progress reset. The launch cutscene (`LingoApp.kt`) explicitly pins `LocalLingoPalette provides LingoPalettes.Paper` so the dark-forest brand sequence never inverts in Night mode.

---

## 3. Cutscene & Smart Review Architecture

### Launch & Lesson-Intro Cutscenes

- **`CutscenePolicy`** (`app/src/main/java/com/lingo/app/data/CutscenePolicy.kt`) keeps gating rules pure and unit-testable:
  - `launchMode(seenVersion, currentVersion, isDeepLink)` returns `NONE` when opened via a password-recovery deep link, `FULL` (3.2 s sequence) when `seenVersion < currentVersion`, and `STING` (1.2 s logo sting) on subsequent cold starts.
  - `shouldShowLessonIntro(lessonId, completedLessons, seenIntros)` returns `true` only for lessons that are neither completed nor previously entered.
- **`LingoApp`** marks `store.markLessonIntroSeen(target.id)` immediately on entry (so backing out never replays the intro) and renders `LessonIntro` with `CutsceneContent.sparkFor(lesson.id)`—local, unsaved idea chips that preview the lesson's creative task.

### Smart Review Queue

- **`ReviewQueue`** (`app/src/main/java/com/lingo/app/data/ReviewQueue.kt`) implements a pure, local-only spaced-repetition queue (bounded to `MAX_ITEMS = 200`, `SESSION_SIZE = 5`, `CLEAR_STREAK = 2`):
  - Any wrong answer on an auto-scorable exercise (lesson questions, practice quizzes, or weekly tests; creative `WRITE` tasks are excluded) calls `recordMiss`, adding the exercise ID or incrementing `misses` and resetting `correctStreak` to `0`.
  - `due(items, validIds, limit)` filters to valid bundled exercise IDs and sorts hardest-first (`misses` descending, then oldest `lastSeenAt`, then `exerciseId`).
  - During a review session (`ReviewScreen`), `recordCorrect` increments `correctStreak`; reaching `CLEAR_STREAK` (2 consecutive correct answers) removes the item from the queue.
- **Navigation Integration:** `LingoApp` hosts `ReviewOverlay` over `QuizScreen` or the main `Scaffold` depending on `reviewOrigin` (`"home"`, `"practice"`, or `"quiz"`), preserving underlying quiz results when the learner navigates back.
