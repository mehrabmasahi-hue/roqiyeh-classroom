
(() => {
'use strict';
const $ = id => document.getElementById(id);
const state = {sb:null,user:null,profile:null,room:null,channel:null,stroke:null,strokes:[],tool:'pen',recorder:null,recordChunks:[],pc:null,local:null,remote:null,peer:null,callChannel:null,inbox:null,callId:null,candidateQueue:[],seen:new Set()};
const say=(id,msg)=>{const e=$(id);if(e)e.textContent=msg};
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
function root(open){$('oc-root').classList.toggle('open',open)}
async function init(){
 try{
  const {createClient}=await import('https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm');
  const cfg=window.OC_SUPABASE_CONFIG||{};
  if(!cfg.url||!cfg.anonKey){say('oc-auth-status','ابتدا فایل config.js را با آدرس پروژه و کلید Publishable تنظیم کنید.');return}
  state.sb=createClient(cfg.url,cfg.anonKey,{auth:{persistSession:true,autoRefreshToken:true,detectSessionInUrl:true}});
  const {data:{session}}=await state.sb.auth.getSession();
  if(session) await afterLogin(session.user);
 }catch(e){say('oc-auth-status','خطا در راه‌اندازی: '+e.message)}
}
async function afterLogin(user){
 state.user=user;
 const {data:profile,error}=await state.sb.from('oc_profiles').select('*').eq('id',user.id).maybeSingle();
 if(error){say('oc-auth-status',error.message);return}
 if(!profile){say('oc-auth-status','پروفایل هنوز ساخته نشده است. SQL نصب را اجرا کنید و دوباره وارد شوید.');return}
 state.profile=profile;
 if(state.inbox) await state.sb.removeChannel(state.inbox);
 state.inbox=state.sb.channel('oc-inbox-'+user.id).on('broadcast',{event:'signal'},async({payload})=>handleInbox(payload)).subscribe();
 $('oc-auth').classList.add('oc-hidden');$('oc-app').classList.remove('oc-hidden');
 $('oc-who').textContent=profile.display_name||user.email;
 $('oc-role').textContent='نقش حساب: '+(profile.role==='teacher'?'معلم':'دانش‌آموز');
 $('oc-create-box').classList.toggle('oc-hidden',profile.role!=='teacher');
 $('oc-att-open').classList.toggle('oc-hidden',profile.role!=='teacher');
 await loadRooms();
}
async function auth(mode){
 const email=$('oc-email').value.trim(),password=$('oc-password').value;
 if(!email||password.length<8){say('oc-auth-status','ایمیل و رمز حداقل ۸ کاراکتری وارد کنید.');return}
 say('oc-auth-status','در حال اتصال…');
 const r=mode==='signup'?await state.sb.auth.signUp({email,password,options:{data:{display_name:email.split('@')[0]}}}):await state.sb.auth.signInWithPassword({email,password});
 if(r.error){say('oc-auth-status',r.error.message);return}
 if(r.data.user) await afterLogin(r.data.user);
 if(mode==='signup'&&!r.data.session)say('oc-auth-status','حساب ساخته شد. ایمیل را تأیید کنید، سپس وارد شوید.');
}
async function loadRooms(){
 const {data,error}=await state.sb.from('oc_members').select('room_id,oc_rooms(id,name,invite_code,created_at)').eq('user_id',state.user.id);
 if(error){say('oc-chat-status',error.message);return}
 const sel=$('oc-class-select');sel.innerHTML='';
 (data||[]).forEach(m=>{if(m.oc_rooms){const o=document.createElement('option');o.value=m.oc_rooms.id;o.textContent=m.oc_rooms.name;sel.append(o)}});
 if(sel.options.length){sel.value=state.room||sel.options[0].value;await selectRoom(sel.value)}else{state.room=null;say('oc-chat-status','هنوز عضو کلاسی نیستید. معلم باید کلاس بسازد و اعضا را اضافه کند.')}
}
async function selectRoom(id){
 if(state.channel)await state.sb.removeChannel(state.channel);
 state.room=id;state.strokes=[];drawBoard();
 const {data:msgs,error}=await state.sb.from('oc_messages').select('*').eq('room_id',id).order('created_at').limit(100);
 if(error){say('oc-chat-status',error.message);return}
 $('oc-messages').innerHTML='';(msgs||[]).forEach(renderMessage);
 const {data:board}=await state.sb.from('oc_board').select('strokes').eq('room_id',id).maybeSingle();
 if(board?.strokes){state.strokes=board.strokes;drawBoard()}
 state.channel=state.sb.channel('oc-room-'+id)
 .on('postgres_changes',{event:'INSERT',schema:'public',table:'oc_messages',filter:'room_id=eq.'+id},p=>renderMessage(p.new))
 .on('postgres_changes',{event:'UPDATE',schema:'public',table:'oc_board',filter:'room_id=eq.'+id},p=>{if(p.new.updated_by!==state.user.id){state.strokes=p.new.strokes||[];drawBoard()}})
 .on('postgres_changes',{event:'*',schema:'public',table:'oc_attendance',filter:'room_id=eq.'+id},()=>loadAttendance())
 .subscribe();
 await loadAttendance();
}
async function renderMessage(m){
 if(state.seen.has(m.id))return;state.seen.add(m.id);
 const d=document.createElement('div');d.className='oc-msg'+(m.user_id===state.user.id?' mine':'');
 const who=m.user_id===state.user.id?'شما':(m.sender_name||'عضو کلاس');
 let body=esc(m.body||'');
 if(m.file_path){const signed=await state.sb.storage.from('oc-class-files').createSignedUrl(m.file_path,60*60);const u=esc(signed.data?.signedUrl||''),name=esc(m.file_name||'پیوست');const mime=m.file_type||'';
 body+=mime.startsWith('image/')?`<br><a href="${u}" target="_blank" rel="noopener"><img src="${u}" alt="${name}" style="max-width:220px;border-radius:10px"></a>`:mime.startsWith('audio/')?`<br><audio controls src="${u}" style="max-width:220px"></audio>`:mime.startsWith('video/')?`<br><video controls src="${u}" style="max-width:240px"></video>`:`<br><a href="${u}" target="_blank" rel="noopener">${name}</a>`;
 }
 d.innerHTML=`<small>${esc(who)} · ${new Date(m.created_at).toLocaleString('fa-IR')}</small>${body}`;
 $('oc-messages').append(d);$('oc-messages').scrollTop=$('oc-messages').scrollHeight;
}
async function sendMessage(body='',file=null){
 if(!state.room)return say('oc-chat-status','ابتدا عضو یک کلاس شوید.');
 let file_path=null,file_name=null,file_type=null;
 if(file){
  const safe=file.name.replace(/[^a-zA-Z0-9._-]/g,'_'),path=`${state.room}/${state.user.id}/${Date.now()}-${safe}`;
  const up=await state.sb.storage.from('oc-class-files').upload(path,file,{upsert:false,contentType:file.type||'application/octet-stream'});
  if(up.error)return say('oc-chat-status',up.error.message);
  const signed=await state.sb.storage.from('oc-class-files').createSignedUrl(path,60*60*24*7);
  if(signed.error)return say('oc-chat-status',signed.error.message);
  file_path=path;file_name=file.name;file_type=file.type;
 }
 const {error}=await state.sb.from('oc_messages').insert({room_id:state.room,user_id:state.user.id,sender_name:state.profile.display_name,body,file_path,file_name,file_type});
 if(error)say('oc-chat-status',error.message);else say('oc-chat-status','ارسال شد.');
}
async function uploadSelected(){const f=$('oc-file').files[0];if(!f)return say('oc-chat-status','ابتدا فایل را انتخاب کنید.');await sendMessage('',f);$('oc-file').value=''}
async function createRoom(){
 const name=$('oc-class-name').value.trim();if(!name)return;
 const {data,error}=await state.sb.from('oc_rooms').insert({name,created_by:state.user.id}).select().single();
 if(error)return say('oc-chat-status',error.message);
 const m=await state.sb.from('oc_members').insert({room_id:data.id,user_id:state.user.id,role:'teacher'});
 if(m.error)return say('oc-chat-status',m.error.message);
 $('oc-class-name').value='';$('oc-invite-result').textContent='کد دعوت کلاس: '+data.invite_code+' — آن را فقط به اعضای مجاز بدهید.';await loadRooms();$('oc-class-select').value=data.id;await selectRoom(data.id);
}
async function joinRoom(){
 const code=$('oc-invite-code').value.trim().toUpperCase();
 if(!code)return say('oc-chat-status','کد دعوت را وارد کنید.');
 const {data,error}=await state.sb.rpc('oc_join_room',{invite_code_input:code});
 if(error)return say('oc-chat-status',error.message);
 $('oc-invite-code').value='';say('oc-chat-status','به کلاس «'+(data||'')+'» پیوستید.');await loadRooms();
}
function canvas(){return $('oc-board').getContext('2d')}
function drawBoard(){const c=$('oc-board'),x=canvas();x.clearRect(0,0,c.width,c.height);x.fillStyle='#fff';x.fillRect(0,0,c.width,c.height);for(const s of state.strokes){if(!s.points?.length)continue;x.beginPath();x.strokeStyle=s.color;x.lineWidth=s.width;x.lineCap='round';x.lineJoin='round';s.points.forEach((p,i)=>i?x.lineTo(p.x,p.y):x.moveTo(p.x,p.y));x.stroke()}}
function pos(e){const r=$('oc-board').getBoundingClientRect();return{x:(e.clientX-r.left)*1200/r.width,y:(e.clientY-r.top)*500/r.height}}
async function saveBoard(){if(!state.room)return;const {error}=await state.sb.from('oc_board').upsert({room_id:state.room,strokes:state.strokes,updated_by:state.user.id},{onConflict:'room_id'});if(error)say('oc-chat-status','تخته: '+error.message)}
async function loadAttendance(){
 if(!state.room)return;const {data,error}=await state.sb.from('oc_attendance').select('*').eq('room_id',state.room).order('created_at',{ascending:false}).limit(80);
 if(error)return say('oc-att-status',error.message);
 $('oc-att-list').innerHTML=(data||[]).map(a=>`<div class="oc-msg">${esc(a.student_name||'دانش‌آموز')} — ${a.status==='present'?'حاضر':'در انتظار'}</div>`).join('');
}
async function openAttendance(){
 if(state.profile.role!=='teacher'||!state.room)return;
 const {error}=await state.sb.from('oc_attendance').insert({room_id:state.room,user_id:state.user.id,student_name:'جلسه جدید',status:'session'});
 say('oc-att-status',error?error.message:'جلسه حضور و غیاب باز شد.');await loadAttendance();
}
async function attend(){
 if(!state.room)return;const {error}=await state.sb.from('oc_attendance').upsert({room_id:state.room,user_id:state.user.id,student_name:state.profile.display_name,status:'present'},{onConflict:'room_id,user_id'});
 say('oc-att-status',error?error.message:'حضور شما ثبت شد.');await loadAttendance();
}
async function makePeer(peer,video,initiator){
 state.peer=peer;state.callId=crypto.randomUUID();state.candidateQueue=[];
 state.local=await navigator.mediaDevices.getUserMedia({audio:true,video:video?{facingMode:'user'}:false});
 $('oc-local').srcObject=state.local;
 state.pc=new RTCPeerConnection({iceServers:[{urls:'stun:stun.l.google.com:19302'}]});
 state.remote=new MediaStream();$('oc-remote').srcObject=state.remote;
 state.local.getTracks().forEach(t=>state.pc.addTrack(t,state.local));
 state.pc.ontrack=e=>e.streams[0].getTracks().forEach(t=>state.remote.addTrack(t));
 state.pc.onicecandidate=e=>{if(e.candidate)sendInbox(peer,{type:'candidate',callId:state.callId,candidate:e.candidate})};
 state.pc.onconnectionstatechange=()=>say('oc-call-status','وضعیت تماس: '+state.pc.connectionState);
 if(initiator){const offer=await state.pc.createOffer();await state.pc.setLocalDescription(offer);await sendInbox(peer,{type:'invite',callId:state.callId,sdp:offer,video})}
}
async function sendInbox(to,data){
 const ch=state.sb.channel('oc-inbox-'+to);
 await new Promise((resolve,reject)=>{const timer=setTimeout(()=>reject(new Error('مهلت اتصال سیگنال پایان یافت')),10000);ch.subscribe(status=>{if(status==='SUBSCRIBED'){clearTimeout(timer);resolve()}else if(status==='CHANNEL_ERROR'||status==='TIMED_OUT'){clearTimeout(timer);reject(new Error('کانال تماس در دسترس نیست'))}})});
 const result=await ch.send({type:'broadcast',event:'signal',payload:{from:state.user.id,to,data}});
 await state.sb.removeChannel(ch);
 if(result!=='ok')throw new Error('ارسال سیگنال تماس ناموفق بود');
}
async function handleInbox(p){
 if(!p||p.to!==state.user.id)return;
 const d=p.data||{};
 try{
  if(d.type==='invite'){
   if(state.pc){await sendInbox(p.from,{type:'busy',callId:d.callId});return}
   const ok=confirm('تماس '+(d.video?'تصویری':'صوتی')+' ورودی از یک عضو کلاس. پاسخ می‌دهید؟');
   if(!ok){await sendInbox(p.from,{type:'reject',callId:d.callId});return}
   state.callId=d.callId;state.peer=p.from;
   await makePeer(p.from,!!d.video,false);state.callId=d.callId;
   await state.pc.setRemoteDescription(d.sdp);
   const answer=await state.pc.createAnswer();await state.pc.setLocalDescription(answer);
   await sendInbox(p.from,{type:'answer',callId:d.callId,sdp:answer});
   for(const c of state.candidateQueue.splice(0))await state.pc.addIceCandidate(c);
  }else if(d.callId===state.callId){
   if(d.type==='answer'&&state.pc){await state.pc.setRemoteDescription(d.sdp);for(const c of state.candidateQueue.splice(0))await state.pc.addIceCandidate(c)}
   if(d.type==='candidate'&&state.pc){if(state.pc.remoteDescription)await state.pc.addIceCandidate(d.candidate);else state.candidateQueue.push(d.candidate)}
   if(d.type==='reject')say('oc-call-status','تماس رد شد.');
   if(d.type==='busy')say('oc-call-status','مخاطب در تماس دیگری است.');
   if(d.type==='hangup')hangup(false);
  }
 }catch(e){say('oc-call-status','خطای تماس: '+e.message);hangup(false)}
}
async function startCall(video){
 const peer=$('oc-peer').value.trim();if(!peer||peer===state.user.id)return say('oc-call-status','شناسه کاربری معتبر مخاطب را وارد کنید.');
 if(!navigator.mediaDevices?.getUserMedia)return say('oc-call-status','مرورگر باید از HTTPS و تماس پشتیبانی کند.');
 try{await makePeer(peer,video,true);say('oc-call-status','درخواست تماس ارسال شد؛ منتظر پاسخ مخاطب هستیم.')}
 catch(e){say('oc-call-status','تماس برقرار نشد: '+e.message);hangup(false)}
}
function hangup(notify=true){
 if(notify&&state.peer&&state.callId)sendInbox(state.peer,{type:'hangup',callId:state.callId}).catch(()=>{});
 if(state.local)state.local.getTracks().forEach(t=>t.stop());
 if(state.pc)state.pc.close();
 state.local=null;state.pc=null;state.callId=null;state.peer=null;state.candidateQueue=[];
 $('oc-local').srcObject=null;$('oc-remote').srcObject=null;say('oc-call-status','تماس پایان یافت.');
}
function bind(){
 $('oc-launch').onclick=()=>root(true);$('oc-close').onclick=()=>root(false);
 $('oc-login').onclick=()=>auth('login');$('oc-signup').onclick=()=>auth('signup');
 $('oc-logout').onclick=async()=>{hangup();await state.sb.auth.signOut();state.user=null;state.profile=null;$('oc-app').classList.add('oc-hidden');$('oc-auth').classList.remove('oc-hidden')};
 $('oc-refresh').onclick=loadRooms;$('oc-create').onclick=createRoom;$('oc-join').onclick=joinRoom;$('oc-class-select').onchange=e=>selectRoom(e.target.value);
 $('oc-send').onclick=()=>{const v=$('oc-message').value.trim();if(v){sendMessage(v);$('oc-message').value=''}};$('oc-message').onkeydown=e=>{if(e.key==='Enter')$('oc-send').click()};
 $('oc-upload').onclick=uploadSelected;
 $('oc-record').onclick=async()=>{try{if(state.recorder?.state==='recording'){state.recorder.stop();$('oc-record').textContent='🎙 ضبط ویس';return}const stream=await navigator.mediaDevices.getUserMedia({audio:true});state.recordChunks=[];state.recorder=new MediaRecorder(stream);state.recorder.ondataavailable=e=>{if(e.data.size)state.recordChunks.push(e.data)};state.recorder.onstop=async()=>{const f=new File(state.recordChunks,'voice-'+Date.now()+'.webm',{type:state.recorder.mimeType||'audio/webm'});stream.getTracks().forEach(t=>t.stop());await sendMessage('',f)};state.recorder.start();$('oc-record').textContent='⏹ پایان ضبط'}catch(e){say('oc-chat-status','دسترسی میکروفون داده نشد: '+e.message)}};
 $('oc-att-open').onclick=openAttendance;$('oc-attend').onclick=attend;
 $('oc-pen').onclick=()=>state.tool='pen';$('oc-eraser').onclick=()=>state.tool='eraser';$('oc-clear').onclick=()=>{state.strokes=[];drawBoard();saveBoard()};
 const c=$('oc-board');c.onpointerdown=e=>{if(!state.room)return;c.setPointerCapture(e.pointerId);state.stroke={color:state.tool==='eraser'?'#ffffff':'#1f5c50',width:state.tool==='eraser'?28:4,points:[pos(e)]};state.strokes.push(state.stroke);drawBoard()};
 c.onpointermove=e=>{if(!state.stroke)return;state.stroke.points.push(pos(e));drawBoard()};
 c.onpointerup=()=>{if(state.stroke){state.stroke=null;saveBoard()}};
 $('oc-call-audio').onclick=()=>startCall(false);$('oc-call-video').onclick=()=>startCall(true);$('oc-hangup').onclick=hangup;
}
bind();init();
})();



(() => {
  const $ = id => document.getElementById(id);
  const shell = $("oc-messenger-shell");
  if (!shell || shell.dataset.ready) return;
  shell.dataset.ready = "1";

  const slot = $("oc-chat-slot");
  const direct = $("oc-direct-messages");
  const input = $("oc-direct-input");
  const title = $("oc-chat-title");
  let activeRoom = "group";
  let client = null;
  let currentUser = null;
  let roomId = null;
  let channel = null;

  function notify(message) { alert(message); }

  function mountGroupChat() {
    const card = document.querySelector("#oc-messages")?.closest(".oc-card");
    if (card && slot && !slot.contains(card)) slot.appendChild(card);
  }

  function showGroup() {
    activeRoom = "group";
    title.textContent = "گفتگوی عمومی کلاس";
    slot.hidden = false;
    direct.hidden = true;
    mountGroupChat();
    document.querySelectorAll(".oc-conversation").forEach(x =>
      x.classList.toggle("active", x.dataset.chat === "group"));
  }

  async function loadPrivateMessages() {
    if (!client || !currentUser || !roomId || activeRoom === "group") return;
    const other = activeRoom;
    const { data, error } = await client.from("oc_direct_messages")
      .select("*").eq("room_id", roomId)
      .or(`and(sender_id.eq.${currentUser.id},recipient_id.eq.${other}),and(sender_id.eq.${other},recipient_id.eq.${currentUser.id})`)
      .order("created_at", { ascending: true }).limit(200);

    if (error) {
      console.error(error);
      notify("دریافت پیام خصوصی ناموفق بود. تنظیمات SQL را بررسی کنید.");
      return;
    }

    direct.replaceChildren();
    (data || []).forEach(msg => {
      const div = document.createElement("div");
      div.className = "oc-direct-message";
      const body = document.createElement("div");
      body.textContent = msg.body || "پیوست";
      const time = document.createElement("small");
      time.textContent = new Date(msg.created_at).toLocaleString();
      div.append(body, time);
      direct.appendChild(div);
    });
    direct.scrollTop = direct.scrollHeight;
  }

  async function sendPrivateMessage() {
    const body = input.value.trim();
    if (!body) return;
    if (!client || !currentUser || !roomId || activeRoom === "group") {
      notify("ابتدا وارد حساب شوید و یک کلاس انتخاب کنید.");
      return;
    }
    const { error } = await client.from("oc_direct_messages").insert({
      room_id: roomId,
      sender_id: currentUser.id,
      recipient_id: activeRoom,
      body
    });
    if (error) {
      console.error(error);
      notify("ارسال پیام انجام نشد. دسترسی‌ها و جدول پیام خصوصی را بررسی کنید.");
      return;
    }
    input.value = "";
    loadPrivateMessages();
  }

  $("oc-direct-send")?.addEventListener("click", sendPrivateMessage);
  input?.addEventListener("keydown", e => {
    if (e.key === "Enter") sendPrivateMessage();
  });

  document.querySelectorAll("[data-chat='group']").forEach(btn =>
    btn.addEventListener("click", showGroup));

  $("oc-conversation-search")?.addEventListener("input", e => {
    const q = e.target.value.toLowerCase();
    document.querySelectorAll(".oc-conversation").forEach(btn => {
      btn.hidden = !btn.textContent.toLowerCase().includes(q);
    });
  });

  $("oc-chat-file")?.addEventListener("click", () => $("oc-chat-file-input")?.click());

  $("oc-open-audio")?.addEventListener("click", () => {
    document.querySelector("#oc-audio-call, [data-call='audio']")?.click()
      || notify("برای تماس صوتی از بخش تماس‌های کلاس استفاده کنید.");
  });
  $("oc-open-video")?.addEventListener("click", () => {
    document.querySelector("#oc-video-call, [data-call='video']")?.click()
      || notify("برای تماس تصویری از بخش تماس‌های کلاس استفاده کنید.");
  });

  function findSupabase() {
    client = window.ocSupabase || window.supabaseClient ||
      window.OC_SUPABASE_CLIENT || null;
    currentUser = window.ocCurrentUser || null;
    roomId = window.ocCurrentRoomId || null;
  }

  findSupabase();
  showGroup();

  const observer = new MutationObserver(() => {
    mountGroupChat();
    findSupabase();
  });
  observer.observe(document.body, { childList: true, subtree: true });

  window.ocMessenger = {
    setSession(c, u, r) {
      client = c; currentUser = u; roomId = r;
    },
    openPrivate(userId, userName) {
      activeRoom = userId;
      title.textContent = userName || "گفتگوی خصوصی";
      slot.hidden = true;
      direct.hidden = false;
      loadPrivateMessages();
    },
    refresh: loadPrivateMessages
  };
})();
