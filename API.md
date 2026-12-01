# API Reference

SmartEL communicates with two backend surfaces hosted on **Supabase**:

1. **Edge Functions** (`/functions/v1/*`) for post-verification auth landing and LiveKit room token minting.
2. **PostgREST RPCs** (`/rest/v1/rpc/*`) for profiles, matchmaking, friend calls, safety/reporting, and the weekly leaderboard.

All client requests target `BuildConfig.SUPABASE_URL` and include the public `anon` key (`BuildConfig.SUPABASE_ANON_KEY`) in the `apikey` header. Authenticated endpoints additionally require `Authorization: Bearer <supabase_access_jwt>`.

---

## 1. Supabase Edge Functions

### `GET / POST /functions/v1/auth-callback`

Source: [`supabase/functions/auth-callback/index.ts`](supabase/functions/auth-callback/index.ts)

Public post-verification landing page used as the Supabase Auth **Site URL** in confirmation emails. Supabase's function gateway serves public functions as plain text, so this endpoint returns a static confirmation message rather than HTML.

- **Auth required:** No (public).
- **Request:** Any HTTP method, no body required.
- **Response (`200 OK`):**
  - Headers:
    - `content-type: text/plain; charset=utf-8`
    - `cache-control: no-store`
    - `x-content-type-options: nosniff`
    - `referrer-policy: no-referrer`
  - Body: plain-text verification confirmation instructing the learner to return to the SmartEL app and sign in.

---

### `POST /functions/v1/livekit-token`

Source: [`supabase/functions/livekit-token/index.ts`](supabase/functions/livekit-token/index.ts)

Verifies that the caller is an unbanned participant in an `active` call session and mints a short-lived (2-hour) LiveKit room `AccessToken` scoped to that session's `room_name` with microphone publish, data publish, and subscribe grants.

- **CORS (`OPTIONS`):** Returns `200 ok` with `Access-Control-Allow-Origin: *`, `Access-Control-Allow-Headers: authorization, x-client-info, apikey, content-type`, and `Access-Control-Allow-Methods: POST, OPTIONS`.
- **Required Headers:**
  - `Authorization: Bearer <supabase_access_jwt>`
  - `apikey: <SUPABASE_ANON_KEY>`
  - `Content-Type: application/json`

#### Request Body

```json
{
  "session_id": "550e8400-e29b-41d4-a716-446655440000"
}
```

| Field | Type | Validation |
| --- | --- | --- |
| `session_id` | `string` | Required; must be a string of length `>= 10`. |

#### Success Response (`200 OK`)

```json
{
  "url": "wss://your-project.livekit.cloud",
  "token": "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9..."
}
```

| Field | Type | Description |
| --- | --- | --- |
| `url` | `string` | LiveKit Cloud WebSocket URL (`LIVEKIT_URL` secret). |
| `token` | `string` | Signed LiveKit JWT (`ttl: "2h"`, `identity: user.id`, `name: profile.display_name`, `room: session.room_name`, `canPublishSources: [TrackSource.MICROPHONE]`, `canPublishData: true`). |

#### Error Responses

All error responses return `Content-Type: application/json` with `{ "error": "<message>" }`:

| Status | Error Message | Condition |
| --- | --- | --- |
| `400` | `"session_id is required"` | Missing, non-string, or `< 10` char `session_id` (or invalid JSON body). |
| `401` | `"Missing authorization"` | Missing `Authorization` header. |
| `401` | `"Invalid session"` | Supabase `auth.getUser(jwt)` failed or returned no user. |
| `403` | `"Not a participant in this call"` | Authenticated user is neither `caller_id` nor `callee_id` on the session. |
| `403` | `"This account cannot join calls"` | Caller's `profiles.is_banned` is `true`. |
| `404` | `"Call not found"` | No `call_sessions` row matches `session_id`. |
| `404` | `"Profile not found"` | No `profiles` row exists for the authenticated user. |
| `405` | `"Method not allowed"` | HTTP method is neither `OPTIONS` nor `POST`. |
| `409` | `"Call is not active yet"` | `call_sessions.status` is not `"active"` (e.g. `"ringing"` or `"ended"`). |
| `500` | `"LiveKit is not configured"` | `LIVEKIT_URL`, `LIVEKIT_API_KEY`, or `LIVEKIT_API_SECRET` secret is missing. |
| `500` | `"Could not create a call token"` | Unexpected server exception. |

---

## 2. Supabase PostgREST RPC Contracts (`CallStore`)

Source: [`supabase/calls_schema.sql`](supabase/calls_schema.sql) and [`app/src/main/java/com/lingo/app/data/CallStore.kt`](app/src/main/java/com/lingo/app/data/CallStore.kt)

Direct table writes from `anon` and `authenticated` roles are revoked (`supabase/migrations/20261026000000_security_hardening.sql`). All mutations run through `SECURITY DEFINER` RPCs invoked via `POST /rest/v1/rpc/<function_name>` with `Authorization: Bearer <jwt>` and `apikey: <SUPABASE_ANON_KEY>`.

### Shared `CallDto` Shape

Returned by `my_call_state`, `claim_match`, `start_friend_call`, and `accept_call` (0 or 1 row):

| Column | Type | Notes |
| --- | --- | --- |
| `session_id` | `uuid` | Call session ID |
| `status` | `text` | `"ringing"`, `"active"`, or `"ended"` |
| `call_kind` | `text` | `"match"` or `"friend"` |
| `is_caller` | `boolean` | `true` if `caller_id = auth.uid()` |
| `partner_id` | `uuid` | Partner's user ID |
| `partner_name` | `text` | Partner's display name |
| `partner_level` | `cefr_level` | `A1`, `A2`, `B1`, `B2`, `C1`, `C2`, or `TOP` |
| `partner_avatar` | `text` | Sticker key (e.g. `"SPROUT"`) |
| `partner_rating` | `numeric` | Average rating (`0` if unrated) |
| `partner_rating_count` | `integer` | Total ratings received |
| `partner_country` | `text?` | Optional country label |
| `room_name` | `text` | LiveKit room identifier |
| `started_at` | `timestamptz?` | Set when call becomes `"active"` |
| `created_at` | `timestamptz` | Session creation timestamp |

### RPC Reference

| RPC | Parameters (JSON) | Returns | Purpose |
| --- | --- | --- | --- |
| `my_profile` | `{}` | `ProfileDto?` (`display_name`, `friend_code`, `cefr_level`, `rating`, `rating_count`, `calls_completed`, `minutes_talked`, `avatar_sticker`, `country`) | Fetch the signed-in learner's profile and call stats. |
| `sync_profile` | `{ "p_display_name"?: text, "p_level"?: text, "p_avatar"?: text }` | `void` | Upsert profile and sync local CEFR level (`A1`–`TOP`) and `last_seen`. |
| `queue_size` | `{}` | `integer` | Count of active, unbanned learners waiting in the caller's CEFR level queue. |
| `my_call_state` | `{}` | `CallDto?` | Poll for an active or ringing session; expires stale calls and touches `last_seen`. |
| `claim_match` | `{}` | `CallDto?` | Atomically join the same-level queue and pair with the oldest eligible waiting partner (`status = "active"`). |
| `leave_call_queue` | `{}` | `void` | Remove the caller from `call_queue`. |
| `start_friend_call` | `{ "p_code": text }` | `CallDto` | Start a cross-level `"ringing"` call to a 6-character friend code (requires partner online within 2 minutes, unblocked, and idle). |
| `accept_call` | `{ "p_session": uuid }` | `CallDto` | Callee accepts a `"ringing"` session, transitioning it to `"active"` and setting `started_at`. |
| `decline_call` | `{ "p_session": uuid }` | `void` | Callee declines a `"ringing"` session (`end_reason = 'declined'`). |
| `end_call` | `{ "p_session": uuid, "p_reason"?: text }` | `void` | Idempotently end a call (`ended`, `skipped`, `disconnected`, `reported`, `declined`, `no_answer`) and credit `calls_completed` / `seconds_talked`. |
| `rate_call` | `{ "p_session": uuid, "p_stars": integer }` | `{ "average": numeric, "rating_count": integer }` | Submit a 1–5 star rating for a finished call (one rating per rater per session). |
| `report_call` | `{ "p_session": uuid, "p_reason": text }` | `void` | Record a report (`bad_language`, `harassment`, `sexual`, `threat`, `other`), auto-block the reported user via trigger, and end the call. |
| `submit_weekly_score` | `{ "p_score": integer }` | `void` | Submit weekly test score (`0..10`) for the current server week; only the first submission per week counts. |
| `weekly_leaderboard` | `{}` | `List<WeeklyDto>` (`user_id`, `display_name`, `country`, `cefr_level`, `score`, `is_you`) | Top 100 unbanned learners at the caller's CEFR level for the current week. |

---

## 3. Direct Supabase Auth Endpoints

In addition to `supabase-kt` Auth (`signInWith(Email)`, `signUpWith(Email)`, `resetPasswordForEmail`, `signOut`), `CallStore.updatePassword` calls:

- **`PUT /auth/v1/user`**: Updates the user's password during a `lingo://reset-password` recovery flow using the in-memory recovery `access_token` (`Authorization: Bearer <recovery_token>`, `apikey: <SUPABASE_ANON_KEY>`, body `{ "password": "<newPassword>" }`).
