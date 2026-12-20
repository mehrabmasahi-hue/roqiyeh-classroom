import { createClient } from "npm:@supabase/supabase-js@2";
const URL = Deno.env.get("SUPABASE_URL")!;
const KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const ADMIN_PASSWORD = Deno.env.get("CLASS_ADMIN_PASSWORD")!;
const TOKEN_SECRET = Deno.env.get("CLASS_ADMIN_TOKEN_SECRET")!;
const BUCKET = "class-lessons";
const db = createClient(URL, KEY, { auth: { persistSession: false, autoRefreshToken: false } });
const enc = new TextEncoder();
const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
};
const json = (data: unknown, status=200) => new Response(JSON.stringify(data), {
  status, headers: {...cors,"Content-Type":"application/json; charset=utf-8"}
});
function b64u(bytes: Uint8Array) {
  let s=""; for (const b of bytes) s+=String.fromCharCode(b);
  return btoa(s).replaceAll("+","-").replaceAll("/","_").replace(/=+$/g,"");
}
function unb64u(s:string) {
  const b=atob(s.replaceAll("-","+").replaceAll("_","/")+"=".repeat((4-s.length%4)%4));
  return Uint8Array.from(b,c=>c.charCodeAt(0));
}
async function key() {
  return crypto.subtle.importKey("raw",enc.encode(TOKEN_SECRET),{name:"HMAC",hash:"SHA-256"},false,["sign","verify"]);
}
async function token() {
  const payload=`${Math.floor(Date.now()/1000)+28800}.${crypto.randomUUID()}`;
  const sig=new Uint8Array(await crypto.subtle.sign("HMAC",await key(),enc.encode(payload)));
  return `${b64u(enc.encode(payload))}.${b64u(sig)}`;
}
async function isAdmin(req:Request) {
  const t=(req.headers.get("authorization")||"").replace(/^Bearer\s+/i,"");
  const [p,s]=t.split("."); if(!p||!s) return false;
  try {
    const payload=new TextDecoder().decode(unb64u(p));
    if(Number(payload.split(".")[0])<Math.floor(Date.now()/1000)) return false;
    return await crypto.subtle.verify("HMAC",await key(),unb64u(s),enc.encode(payload));
  } catch { return false; }
}
function safeName(n:string) { return (n||"lesson.html").replace(/[^\p{L}\p{N}._-]+/gu,"_").slice(0,100); }

Deno.serve(async (req:Request) => {
  if(req.method==="OPTIONS") return new Response("ok",{headers:cors});
  if(req.method==="GET") {
    const {data,error}=await db.from("class_lessons").select("id,title,file_path,original_name,created_at").order("created_at",{ascending:false}).limit(100);
    if(error) return json({error:"دریافت فهرست درس‌ها ناموفق بود."},500);
    return json({lessons:(data||[]).map(x=>({...x,url:db.storage.from(BUCKET).getPublicUrl(x.file_path).data.publicUrl}))});
  }
  if(req.method!=="POST") return json({error:"Method not allowed"},405);
  let body:Record<string,unknown>;
  try { body=await req.json(); } catch { return json({error:"درخواست نامعتبر است."},400); }

  if(body.action==="login") {
    const supplied=String(body.password||"");
    if(!ADMIN_PASSWORD||supplied.length!==ADMIN_PASSWORD.length) return json({error:"رمز مدیریت درست نیست."},401);
    let diff=0; for(let i=0;i<supplied.length;i++) diff|=supplied.charCodeAt(i)^ADMIN_PASSWORD.charCodeAt(i);
    if(diff!==0) return json({error:"رمز مدیریت درست نیست."},401);
    return json({token:await token(),expiresIn:28800});
  }
  if(!(await isAdmin(req))) return json({error:"نشست مدیریت منقضی شده است؛ دوباره وارد شو."},401);

  if(body.action==="create") {
    const title=String(body.title||"").trim();
    const filename=safeName(String(body.fileName||"lesson.html"));
    const base64=String(body.fileBase64||"");
    if(title.length<2||title.length>120) return json({error:"عنوان درس باید بین ۲ تا ۱۲۰ نویسه باشد."},400);
    if(!/\.html?$/i.test(filename)) return json({error:"فقط فایل HTML یا HTM پذیرفته می‌شود."},400);
    if(!base64||base64.length>11200000) return json({error:"حداکثر حجم فایل ۸ مگابایت است."},413);
    let bytes:Uint8Array;
    try { const binary=atob(base64); bytes=Uint8Array.from(binary,c=>c.charCodeAt(0)); }
    catch { return json({error:"محتوای فایل قابل خواندن نیست."},400); }
    if(bytes.length>8*1024*1024) return json({error:"حداکثر حجم فایل ۸ مگابایت است."},413);
    const path=`${crypto.randomUUID()}.html`;
    const up=await db.storage.from(BUCKET).upload(path,bytes,{contentType:"text/html",upsert:false});
    if(up.error) return json({error:"بارگذاری فایل ناموفق بود: "+up.error.message},500);
    const ins=await db.from("class_lessons").insert({title,file_path:path,original_name:filename})
      .select("id,title,file_path,original_name,created_at").single();
    if(ins.error) {
      await db.storage.from(BUCKET).remove([path]);
      return json({error:"ثبت درس ناموفق بود: "+ins.error.message},500);
    }
    return json({lesson:{...ins.data,url:db.storage.from(BUCKET).getPublicUrl(path).data.publicUrl}},201);
  }
  if(body.action==="delete") {
    const id=String(body.id||"");
    const del=await db.from("class_lessons").delete().eq("id",id).select("file_path").single();
    if(del.error||!del.data) return json({error:"حذف درس انجام نشد."},404);
    await db.storage.from(BUCKET).remove([del.data.file_path]);
    return json({ok:true});
  }
  return json({error:"عملیات ناشناخته است."},400);
});
