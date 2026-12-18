from pathlib import Path
import shutil, time, re, sys

p = Path("online-classroom.html")
if not p.exists():
    sys.exit("online-classroom.html پیدا نشد.")

backup = p.with_name("online-classroom.html.backup-" + str(int(time.time())))
shutil.copy2(p, backup)

html = p.read_text(encoding="utf-8")

if 'id="oc-final-workspace"' in html:
    sys.exit("این نسخه قبلاً نصب شده است.")

css = r"""
<style id="oc-final-design">
:root {
 --oc-blue:#2878d0;
 --oc-bg:#f2f5fa;
 --oc-border:#e5eaf1;
}
body {background:var(--oc-bg)!important}
#oc-final-workspace {
 direction:rtl;
 width:min(1200px,100%);
 height:min(850px,calc(100dvh - 25px));
 min-height:560px;
 margin:12px auto;
 background:white;
 border:1px solid var(--oc-border);
 border-radius:20px;
 overflow:hidden;
 display:flex;
 flex-direction:column;
 box-shadow:0 12px 40px #182d4712;
 font-family:Tahoma,Arial,sans-serif;
 color:#26364b;
}
#oc-final-workspace * {box-sizing:border-box}
#oc-final-workspace .oc-final-header {
 height:68px;flex-shrink:0;
 display:flex;align-items:center;justify-content:space-between;
 padding:0 20px;background:white;border-bottom:1px solid var(--oc-border);
}
#oc-final-workspace .oc-final-title {font-size:17px;font-weight:bold}
#oc-final-workspace .oc-final-subtitle {font-size:11px;color:#8995a5;margin-top:5px}
#oc-final-workspace button {
 border:0;border-radius:11px;padding:11px 15px;
 background:#edf4fc;color:#246bb1;cursor:pointer;font:inherit;
}
#oc-final-workspace button:hover {filter:brightness(.96)}
#oc-final-workspace .oc-menu-button {
 width:43px;height:43px;font-size:25px;padding:0;
 background:#f1f5fa;color:#26364b;
}
#oc-final-workspace .oc-final-body {
 position:relative;flex:1;min-height:0;overflow:hidden;background:#f7f9fc;
}
#oc-final-workspace .oc-final-view {
 display:none;position:absolute;inset:0;overflow:auto;padding:16px;
}
#oc-final-workspace .oc-final-view.active {display:block}
#oc-final-workspace .oc-final-view > .oc-card {
 margin:0 0 12px!important;width:100%!important;
 max-width:none!important;
}
#oc-final-workspace .oc-final-view .oc-card {
 border-radius:15px!important;box-shadow:0 2px 12px #172b450b!important;
}
#oc-final-workspace .oc-final-menu {
 position:absolute;z-index:1000;top:58px;left:15px;
 width:240px;padding:9px;background:white;border:1px solid var(--oc-border);
 border-radius:15px;box-shadow:0 12px 35px #152b4625;
 display:none;
}
#oc-final-workspace .oc-final-menu.open {display:block}
#oc-final-workspace .oc-final-menu button {
 display:block;width:100%;text-align:right;margin:3px 0;background:white;
 color:#34465d;padding:13px;
}
#oc-final-workspace .oc-final-menu button:hover {background:#eef5fd}
#oc-final-workspace .oc-final-menu .teacher-only {display:none}
#oc-final-workspace.teacher .oc-final-menu .teacher-only {display:block}
#oc-final-workspace .oc-final-footer {
 height:54px;flex-shrink:0;display:flex;align-items:center;
 justify-content:center;gap:8px;background:white;border-top:1px solid var(--oc-border);
 color:#8995a5;font-size:11px;
}
#oc-final-workspace .oc-final-view canvas {max-width:100%}
#oc-final-workspace .oc-final-view video {
 max-width:100%;border-radius:14px;
}
@media(max-width:650px) {
 #oc-final-workspace {
  width:100%;height:100dvh;min-height:0;margin:0;
  border-radius:0;border:0;
 }
 #oc-final-workspace .oc-final-header {height:60px;padding:0 12px}
 #oc-final-workspace .oc-final-view {padding:9px}
 #oc-final-workspace .oc-final-footer {height:42px}
}
body.oc-workspace-active {overflow:hidden!important}
</style>
"""

ui = r"""
<div id="oc-final-workspace">
 <header class="oc-final-header">
  <div>
   <div class="oc-final-title" id="oc-final-class-name">کلاس آنلاین</div>
   <div class="oc-final-subtitle" id="oc-final-view-name">گفتگوی کلاس</div>
  </div>
  <button class="oc-menu-button" id="oc-final-menu-toggle" aria-label="تنظیمات">⋮</button>
 </header>

 <div class="oc-final-menu" id="oc-final-menu">
  <button class="teacher-only" data-view="settings">⚙️ تنظیمات کلاس</button>
  <button class="teacher-only" data-view="attendance">📋 حضور و غیاب</button>
  <button class="teacher-only" data-view="board">✏️ فعال‌کردن تخته هوشمند</button>
  <button data-view="chat">💬 بازگشت به گفتگو</button>
  <button data-view="video">📹 تماس تصویری</button>
  <button data-view="audio">🎙 گفتگوی صوتی</button>
  <button class="teacher-only" id="oc-final-end-class">⏹ پایان کلاس</button>
 </div>

 <main class="oc-final-body">
  <section class="oc-final-view active" data-panel="chat" id="oc-final-chat"></section>
  <section class="oc-final-view" data-panel="board" id="oc-final-board"></section>
  <section class="oc-final-view" data-panel="video" id="oc-final-video"></section>
  <section class="oc-final-view" data-panel="audio" id="oc-final-audio"></section>
  <section class="oc-final-view" data-panel="attendance" id="oc-final-attendance"></section>
  <section class="oc-final-view" data-panel="settings" id="oc-final-settings">
   <h3>تنظیمات کلاس</h3>
   <label>نام کلاس</label>
   <input id="oc-final-name-input" placeholder="نام جدید کلاس">
   <button id="oc-final-save-name">ذخیره نام</button>
   <p>برای تغییر نام دائمی، این گزینه باید به اطلاعات کلاس در پایگاه داده متصل شود.</p>
  </section>
 </main>
 <footer class="oc-final-footer">سامانه کلاس آنلاین</footer>
</div>
"""

script = r"""
<script id="oc-final-controller">
(() => {
 const root=document.getElementById("oc-final-workspace");
 if(!root || root.dataset.ready)return;
 root.dataset.ready="1";
 document.body.classList.add("oc-workspace-active");

 const $=id=>document.getElementById(id);
 const menu=$("oc-final-menu");
 const names={
  chat:"گفتگوی کلاس",board:"تخته هوشمند",video:"تماس تصویری",
  audio:"گفتگوی صوتی",attendance:"حضور و غیاب",settings:"تنظیمات کلاس"
 };

 function moveCard(selector,target){
  const node=document.querySelector(selector);
  const dest=$(target);
  if(node && dest && !dest.contains(node))dest.appendChild(node);
 }
 function moveExistingFeatures(){
  moveCard("#oc-messages","oc-final-chat");
  moveCard("#oc-board","oc-final-board");
  moveCard("#oc-whiteboard","oc-final-board");
  moveCard("#oc-attendance","oc-final-attendance");
  moveCard("#oc-video-call","oc-final-video");
  moveCard("#oc-audio-call","oc-final-audio");

  const cards=[...document.querySelectorAll("body .oc-card")];
  cards.forEach(card=>{
   if(root.contains(card))return;
   const text=(card.innerText||"").toLowerCase();
   if(text.includes("تخته")||text.includes("whiteboard"))
    $("oc-final-board").appendChild(card);
   else if(text.includes("حضور")||text.includes("attendance"))
    $("oc-final-attendance").appendChild(card);
   else if(text.includes("تماس تصویری")||text.includes("video call"))
    $("oc-final-video").appendChild(card);
   else if(text.includes("تماس صوتی")||text.includes("audio call"))
    $("oc-final-audio").appendChild(card);
   else if(text.includes("پیام")||text.includes("گفتگو"))
    $("oc-final-chat").appendChild(card);
  });
 }
 function showView(name){
  document.querySelectorAll("#oc-final-workspace .oc-final-view")
   .forEach(x=>x.classList.toggle("active",x.dataset.panel===name));
  $("oc-final-view-name").textContent=names[name]||name;
  menu.classList.remove("open");
 }
 $("oc-final-menu-toggle").onclick=()=>menu.classList.toggle("open");
 menu.querySelectorAll("[data-view]").forEach(btn=>{
  btn.addEventListener("click",()=>showView(btn.dataset.view));
 });
 $("oc-final-save-name").onclick=()=>{
  const value=$("oc-final-name-input").value.trim();
  if(!value)return;
  $("oc-final-class-name").textContent=value;
  const oldName=document.querySelector("#oc-room-name, #oc-class-name");
  if(oldName && "value" in oldName)oldName.value=value;
  alert("نام در این صفحه تغییر کرد. برای ذخیره دائمی باید به پایگاه داده متصل شود.");
 };
 $("oc-final-end-class").onclick=()=>{
  if(confirm("آیا می‌خواهید از محیط کلاس خارج شوید؟")){
   showView("chat");
   menu.classList.remove("open");
  }
 };
 moveExistingFeatures();

 const roleText=()=>{
  const el=document.querySelector("#oc-role, [data-role]");
  return (el?.textContent||el?.getAttribute("data-role")||"").toLowerCase();
 };
 function updateRole(){
  const role=roleText();
  const isTeacher=role.includes("teacher")||role.includes("معلم")||role.includes("مدیر");
  root.classList.toggle("teacher",isTeacher);
 }
 updateRole();

 const observer=new MutationObserver(()=>{
  moveExistingFeatures();
  updateRole();
 });
 observer.observe(document.body,{childList:true,subtree:true});
 showView("chat");
})();
</script>
"""

html = html.replace("</body>", css + ui + script + "\n</body>")
p.write_text(html, encoding="utf-8")
print("طراحی جدید اعمال شد.")
print("Backup:", backup)
