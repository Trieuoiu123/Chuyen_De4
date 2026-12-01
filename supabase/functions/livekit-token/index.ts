// Supabase Edge Function: issue a short-lived LiveKit room token.
//
// Deploy:
//   supabase functions deploy livekit-token
//
// Required function secrets (set in Supabase, never in the Android app):
//   LIVEKIT_URL=wss://your-project.livekit.cloud
//   LIVEKIT_API_KEY=...
//   LIVEKIT_API_SECRET=...
//
// Supabase supplies SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY automatically.

import { createClient } from "npm:@supabase/supabase-js@2.118.0";
import { AccessToken, TrackSource } from "npm:livekit-server-sdk@2.19.1";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      ...cors,
      "Content-Type": "application/json",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);

  try {
    const authorization = req.headers.get("Authorization");
    const bearerMatch = authorization?.match(/^Bearer\s+(.+)$/i);
    const jwt = bearerMatch?.[1]?.trim();
    if (!jwt) return json({ error: "Missing authorization" }, 401);

    const supabaseUrl = Deno.env.get("SUPABASE_URL");
    const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    if (!supabaseUrl || !serviceRoleKey) {
      return json({ error: "Server auth is not configured" }, 500);
    }

    const supabase = createClient(supabaseUrl, serviceRoleKey, {
      auth: { persistSession: false },
    });

    const { data: authData, error: authError } = await supabase.auth.getUser(jwt);
    if (authError || !authData.user) return json({ error: "Invalid session" }, 401);

    let body: unknown;
    try {
      body = await req.json();
    } catch {
      return json({ error: "Invalid JSON body" }, 400);
    }
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      return json({ error: "JSON object body is required" }, 400);
    }
    const rawSessionId = (body as Record<string, unknown>).session_id;
    const sessionId = typeof rawSessionId === "string" ? rawSessionId.trim() : "";
    if (!UUID_RE.test(sessionId)) {
      return json({ error: "Valid session_id is required" }, 400);
    }

    const { data: session, error: sessionError } = await supabase
      .from("call_sessions")
      .select("id, room_name, caller_id, callee_id, status")
      .eq("id", sessionId)
      .maybeSingle();

    if (sessionError) return json({ error: "Could not verify call session" }, 500);
    if (!session) return json({ error: "Call not found" }, 404);
    if (session.caller_id !== authData.user.id && session.callee_id !== authData.user.id) {
      return json({ error: "Not a participant in this call" }, 403);
    }
    if (session.status !== "active") {
      return json({ error: "Call is not active yet" }, 409);
    }
    const roomName = typeof session.room_name === "string" ? session.room_name.trim() : "";
    if (!roomName) {
      return json({ error: "Call room is not ready" }, 500);
    }

    const { data: profile, error: profileError } = await supabase
      .from("profiles")
      .select("display_name, is_banned")
      .eq("id", authData.user.id)
      .maybeSingle();

    if (profileError) return json({ error: "Could not load profile" }, 500);
    if (!profile) return json({ error: "Profile not found" }, 404);
    if (profile.is_banned) return json({ error: "This account cannot join calls" }, 403);

    const url = Deno.env.get("LIVEKIT_URL")?.trim();
    const apiKey = Deno.env.get("LIVEKIT_API_KEY")?.trim();
    const apiSecret = Deno.env.get("LIVEKIT_API_SECRET")?.trim();
    if (!url || !apiKey || !apiSecret || (!url.startsWith("wss://") && !url.startsWith("ws://"))) {
      return json({ error: "LiveKit is not configured" }, 500);
    }

    const participantName =
      typeof profile.display_name === "string" && profile.display_name.trim().length > 0
        ? profile.display_name.trim().slice(0, 80)
        : "Learner";

    const at = new AccessToken(apiKey, apiSecret, {
      identity: authData.user.id,
      name: participantName,
      ttl: "2h",
    });
    at.addGrant({
      roomJoin: true,
      room: roomName,
      canPublish: true,
      canPublishSources: [TrackSource.MICROPHONE],
      canPublishData: true,
      canSubscribe: true,
    });

    return json({ url, token: await at.toJwt() });
  } catch (error) {
    console.error("livekit-token error", error);
    return json({ error: "Could not create a call token" }, 500);
  }
});
