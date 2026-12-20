(() => {
  "use strict";
  const API="https://fafwfwcfdwygtaxxifyb.supabase.co/functions/v1/class-lessons";
  let token="",busy=false;
  const $=id=>document.getElementById(id);
  const date=v=>{try{return new Date(v).toLocaleDateString("fa-IR")}catch{return ""}};
  const status=(s,bad=false)=>{const e=$("lessonAdminStatus");if(e){e.textContent=s;e.style.color=bad?"#b42318":"#1f5c50"}};
  async function call(method,body,auth=""){
    const headers={"Content-Type":"application/json","apikey":"sb_publishable_VLFKHDP_vSLRY75ncB59Aw_u68EzmeR"}; if(auth) headers.Authorization=`Bearer ${auth}`;
    const r=await fetch(API,{method,headers,cache:"no-store",...(body?{body:JSON.stringify(body)}:{})});
    const d=await r.json().catch(()=>({}));
    if(!r.ok) throw new Error(d.error||"ارتباط با سرور برقرار نشد.");
    return d;
  }
  function section(){
    if($("publishedLessons")) return;
    const s=document.createElement("section");s.id="publishedLessons";s.className="lesson-published";
    s.innerHTML='<div class="lesson-published-head"><div><h2>📘 درس‌های افزوده‌شده</h2><p>درس‌های جدید کلاس در این قسمت قرار می‌گیرند.</p></div></div><div id="publishedLessonCards" class="lesson-published-grid"></div>';
    (document.querySelector("main")||document.body).appendChild(s);
  }
  function panel(){
    if($("lessonAdminPanel")) return;
    const p=document.createElement("div");p.id="lessonAdminPanel";p.className="lesson-admin-panel";
    p.innerHTML='<div class="lesson-admin-inner"><div class="lesson-admin-top"><h2>📚 پنل مدیریت درس‌های کلاس</h2><button type="button" class="lesson-admin-secondary" id="lmClose">بازگشت به کلاس ✕</button></div><p>ابتدا موضوع درس را بنویس، سپس فایل HTML را انتخاب و ثبت کن.</p><form id="lmForm"><label class="lesson-admin-field"><span>موضوع / عنوان درس</span><input id="lmTitle" maxlength="120" required placeholder="مثلاً آموزش نشانه ش"></label><label class="lesson-admin-field"><span>فایل HTML درس</span><input id="lmFile" type="file" accept=".html,.htm,text/html" required></label><div class="lesson-admin-actions"><button class="lesson-admin-primary" id="lmSubmit" type="submit">ثبت درس در سایت</button><button class="lesson-admin-secondary" id="lmRefresh" type="button">تازه‌سازی فهرست</button><button class="lesson-admin-secondary" id="lmLogout" type="button">خروج از مدیریت</button></div></form><div id="lessonAdminStatus" class="lesson-admin-status" role="status"></div><div class="lesson-admin-list"><h3>درس‌های ثبت‌شده</h3><div id="lmList"></div></div></div>';
    document.body.appendChild(p);
    $("lmClose").onclick=()=>p.classList.remove("show");
    $("lmRefresh").onclick=load;
    $("lmLogout").onclick=()=>{token="";p.classList.remove("show")};
    $("lmForm").onsubmit=publish;
  }
  function cards(items){
    section();const box=$("publishedLessonCards");box.replaceChildren();
    if(!items.length){const e=document.createElement("div");e.className="lesson-published-empty";e.textContent="هنوز درسی ثبت نشده است.";box.append(e);return}
    for(const x of items){const a=document.createElement("a");a.className="lesson-published-card";a.href=x.url;a.target="_blank";a.rel="noopener noreferrer";const b=document.createElement("b");b.textContent="📖 "+x.title;const sm=document.createElement("small");sm.textContent="افزوده‌شده در "+date(x.created_at)+" · مشاهده درس ←";a.append(b,sm);box.append(a)}
  }
  async function load(){
    try{
      const d=await call("GET");const items=d.lessons||[];cards(items);
      if($("lmList")){const list=$("lmList");list.replaceChildren();if(!items.length)list.textContent="هنوز درسی ثبت نشده است.";for(const x of items){const row=document.createElement("div");row.className="lesson-admin-item";const t=document.createElement("span");t.textContent=x.title+" · "+date(x.created_at);const a=document.createElement("a");a.href=x.url;a.target="_blank";a.rel="noopener noreferrer";a.textContent="مشاهده";row.append(t,a);list.append(row)}}
    }catch(e){if($("publishedLessonCards"))$("publishedLessonCards").textContent="دریافت درس‌ها ممکن نشد؛ پس از راه‌اندازی سرور دوباره تلاش کن.";if($("lessonAdminStatus"))status(e.message,true)}
  }
  async function publish(ev){
    ev.preventDefault();if(busy)return;
    const title=$("lmTitle").value.trim(),file=$("lmFile").files[0];
    if(!title||!file)return status("عنوان درس و فایل HTML را انتخاب کن.",true);
    if(!/\.html?$/i.test(file.name))return status("فقط فایل HTML یا HTM پذیرفته می‌شود.",true);
    if(file.size>8*1024*1024)return status("حجم فایل باید حداکثر ۸ مگابایت باشد.",true);
    busy=true;$("lmSubmit").disabled=true;$("lmSubmit").textContent="در حال بارگذاری…";status("در حال ارسال فایل و ثبت درس…");
    try{
      const bytes=new Uint8Array(await file.arrayBuffer());let binary="";
      for(let i=0;i<bytes.length;i+=32768)binary+=String.fromCharCode(...bytes.subarray(i,i+32768));
      await call("POST",{action:"create",title,fileName:file.name,fileBase64:btoa(binary)},token);
      $("lmForm").reset();status("درس با موفقیت ثبت شد و به کارت‌های سایت اضافه شد. 🌟");await load();
    }catch(e){status(e.message,true)}
    finally{busy=false;$("lmSubmit").disabled=false;$("lmSubmit").textContent="ثبت درس در سایت"}
  }
  window.openAdmin=function(){
    if($("adminInput"))$("adminInput").value="";
    if($("adminErr"))$("adminErr").textContent="";
    const loginButton=$("adminShade")?.querySelector("button.primaryAction");
    if(loginButton)loginButton.textContent="ورود به پنل مدیریت";
    $("adminShade")?.classList.add("show");$("adminInput")?.focus();
  };
  window.checkAdmin=async function(){
    const password=$("adminInput")?.value||"",err=$("adminErr"),btn=$("adminShade")?.querySelector("button.primaryAction");
    if(!password){if(err)err.textContent="رمز مدیریت را وارد کن.";return}
    if(btn){btn.disabled=true;btn.textContent="در حال بررسی…"}
    try{
      const d=await call("POST",{action:"login",password});token=d.token;
      $("adminShade")?.classList.remove("show");panel();$("lessonAdminPanel").classList.add("show");
      status("ورود مدیر موفق بود. فایل HTML درس را انتخاب کن.");await load();
    }catch(e){if(err)err.textContent=e.message}
    finally{if(btn){btn.disabled=false;btn.textContent="ورود به پنل مدیریت"}}
  };
  section();load();
})();
