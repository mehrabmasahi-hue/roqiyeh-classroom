// Edge Function: livekit-token
// صدور توکن کوتاه‌مدت LiveKit بعد از اعتبارسنجی کاربر و عضویت در کلاس (RLS با توکن خود کاربر).
// Secrets لازم: LIVEKIT_URL (wss://...), LIVEKIT_API_KEY, LIVEKIT_API_SECRET
import { createClient } from "npm:@supabase/supabase-js@2.45.4";
import { AccessToken, RoomServiceClient } from "npm:livekit-server-sdk@2.6.1";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};
const json = (b: unknown, status = 200) =>
  new Response(JSON.stringify(b), { status, headers: { ...cors, "Content-Type": "application/json" } });

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  try {
    const auth = req.headers.get("Authorization");
    if (!auth) return json({ error: "ورود لازم است" }, 401);

    const sb = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_ANON_KEY")!, {
      global: { headers: { Authorization: auth } },
    });
    const { data: u, error: ue } = await sb.auth.getUser();
    if (ue || !u.user) return json({ error: "نشست نامعتبر" }, 401);

    const body = await req.json();
    const classroomId = String(body.classroom_id ?? "");
    if (!/^[0-9a-f-]{36}$/i.test(classroomId)) return json({ error: "شناسه کلاس نامعتبر" }, 400);

    // RLS: اگر عضو کلاس نباشد، سطری برنمی‌گردد.
    const { data: cls } = await sb.from("classrooms").select("id,teacher_id").eq("id", classroomId).maybeSingle();
    if (!cls) return json({ error: "دسترسی به این کلاس ندارید" }, 403);
    const { data: prof } = await sb.from("profiles").select("role,full_name").eq("id", u.user.id).single();
    const isTeacher = cls.teacher_id === u.user.id || prof?.role === "admin";

    const lkUrl = Deno.env.get("LIVEKIT_URL")!;
    const key = Deno.env.get("LIVEKIT_API_KEY")!, secret = Deno.env.get("LIVEKIT_API_SECRET")!;
    const svc = new RoomServiceClient(lkUrl.replace(/^wss:/, "https:").replace(/^ws:/, "http:"), key, secret);
    const classRoom = `class-${classroomId}`;

    const action = body.action ?? "token";

    if (action === "token") {
      const mode = body.mode === "live" ? "live" : "class";
      const { data: sess } = await sb.from("classroom_sessions").select("id").eq("classroom_id", classroomId).is("ended_at", null).maybeSingle();
      if (!sess) return json({ error: "کلاس هنوز شروع نشده" }, 409);
      if (mode === "live") {
        const { data: live } = await sb.from("live_streams").select("id").eq("classroom_id", classroomId).is("ended_at", null).maybeSingle();
        if (!live) return json({ error: "پخش زنده فعال نیست" }, 409);
      }
      const room = mode === "live" ? `live-${classroomId}` : classRoom;
      const at = new AccessToken(key, secret, {
        identity: u.user.id, name: prof?.full_name || "کاربر", ttl: "1h",
        metadata: JSON.stringify({ role: isTeacher ? "teacher" : "student" }),
      });
      at.addGrant({
        room, roomJoin: true, canSubscribe: true,
        canPublish: isTeacher, canPublishData: true, roomAdmin: isTeacher && mode === "class",
      });
      return json({ token: await at.toJwt(), url: lkUrl, room });
    }

    // بقیه‌ی عملیات فقط معلم
    if (!isTeacher) return json({ error: "فقط معلم" }, 403);

    if (action === "publish") {
      // body: identity (شناسه) یا all_students:true ؛ allow:boolean
      const allow = !!body.allow;
      const parts = await svc.listParticipants(classRoom);
      const targets = body.all_students
        ? parts.filter((p) => p.identity !== u.user.id)
        : parts.filter((p) => p.identity === String(body.identity));
      for (const p of targets) {
        await svc.updateParticipant(classRoom, p.identity, undefined, {
          canPublish: allow, canSubscribe: true, canPublishData: true,
        } as any);
      }
      return json({ ok: true, count: targets.length });
    }

    if (action === "mute") {
      const p = await svc.getParticipant(classRoom, String(body.identity));
      for (const t of p.tracks) {
        if (t.type === 0 /* AUDIO */) await svc.mutePublishedTrack(classRoom, p.identity, t.sid, !!body.muted);
      }
      return json({ ok: true });
    }

    return json({ error: "عملیات ناشناخته" }, 400);
  } catch (e) {
    return json({ error: String((e as Error).message ?? e) }, 500);
  }
});
