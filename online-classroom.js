
(() => {
'use strict';
const $ = id => document.getElementById(id);
const state = {sb:null,user:null,profile:null,room:null,channel:null,stroke:null,strokes:[],tool:'pen',recorder:null,recordChunks:[],pc:null,local:null,remote:null,peer:null,callChannel:null,inbox:null,callId:null,candidateQueue:[],seen:new Set()};
const say=(id,msg)=>{const e=$(id);if(e)e.textContent=msg};
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
function root(open){$('oc-root').classList.toggle('open',open)}
async function init(){
 try{
  const supabaseLib=window.supabase;
  if(!supabaseLib || typeof supabaseLib.createClient!=='function'){
   throw new Error('کتابخانه محلی Supabase بارگذاری نشد. فایل vendor/supabase-v2.js را بررسی کنید.');
  }
  const {createClient}=supabaseLib;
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
 if(user.is_anonymous){
  const guestName=(user.user_metadata?.display_name||'دانش‌آموز').trim();
  const upd=await state.sb.from('oc_profiles')
   .update({display_name:guestName}).eq('id',user.id);
  if(upd.error){say('oc-auth-status','ذخیره نام انجام نشد: '+upd.error.message);return}
  profile.display_name=guestName;
 }
 state.profile=profile;
 if(state.inbox) await state.sb.removeChannel(state.inbox);
 state.inbox=state.sb.channel('oc-inbox-'+user.id).on('broadcast',{event:'signal'},async({payload})=>handleInbox(payload)).subscribe();
 $('oc-auth').classList.add('oc-hidden');$('oc-app').classList.remove('oc-hidden');
 $('oc-who').textContent=profile.display_name||user.email;
 $('oc-role').textContent='نقش حساب: '+(profile.role==='teacher'?'معلم':'دانش‌آموز');
 $('oc-create-box').classList.toggle('oc-hidden',profile.role!=='teacher');
 $('oc-att-open').classList.toggle('oc-hidden',profile.role!=='teacher');
 await loadRooms();
 const invite=new URLSearchParams(location.search).get('code');
 if(invite){
  $('oc-invite-code').value=invite;
  await joinRoom();
 }
}

async function studentAuth(){
 const name=$('oc-student-name').value.trim();
 if(name.length<2)return say('oc-auth-status','نام را کامل وارد کنید.');
 if(!state.sb)return say('oc-auth-status','اتصال سامانه آماده نیست؛ صفحه را دوباره باز کنید.');
 say('oc-auth-status','در حال ورود به کلاس…');
 try{
  const {data,error}=await state.sb.auth.signInAnonymously({
   options:{data:{display_name:name}}
  });
  if(error)throw error;
  if(data.user)await afterLogin(data.user);
 }catch(e){
  say('oc-auth-status','ورود مهمان ناموفق بود: '+e.message+
   ' — ورود ناشناس باید در تنظیمات Supabase فعال شود.');
 }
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

async function loadRoomMembers(){
 const sel=$('oc-peer');
 if(!sel||!state.room)return;
 sel.innerHTML='<option value="">انتخاب دانش‌آموز</option>';
 const {data,error}=await state.sb.from('oc_members')
  .select('user_id,oc_profiles(display_name)')
  .eq('room_id',state.room);
 if(error){say('oc-call-status','فهرست اعضا: '+error.message);return}
 (data||[]).forEach(m=>{
  if(m.user_id===state.user.id)return;
  const o=document.createElement('option');
  o.value=m.user_id;
  o.textContent=m.oc_profiles?.display_name||'دانش‌آموز';
  sel.appendChild(o);
 });
}

async function selectRoom(id){
 if(state.channel)await state.sb.removeChannel(state.channel);
 state.room=id;state.strokes=[];drawBoard();
 await loadRoomMembers();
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
 const {data:inserted,error}=await state.sb.from('oc_messages').insert({room_id:state.room,user_id:state.user.id,sender_name:state.profile.display_name,body,file_path,file_name,file_type}).select().single();
 if(error)say('oc-chat-status',error.message);
 else {if(inserted)await renderMessage(inserted);say('oc-chat-status','ارسال شد.');}
}
async function uploadSelected(){const f=$('oc-file').files[0];if(!f)return say('oc-chat-status','ابتدا فایل را انتخاب کنید.');await sendMessage('',f);$('oc-file').value=''}
async function createRoom(){
 const name=$('oc-class-name').value.trim();if(!name)return;
 const {data,error}=await state.sb.from('oc_rooms').insert({name,created_by:state.user.id}).select().single();
 if(error)return say('oc-chat-status',error.message);
 const m=await state.sb.from('oc_members').insert({room_id:data.id,user_id:state.user.id,role:'teacher'});
 if(m.error)return say('oc-chat-status',m.error.message);
 $('oc-class-name').value='';const inviteUrl=new URL(location.pathname,location.origin);
 inviteUrl.searchParams.set('code',data.invite_code);
 $('oc-invite-result').innerHTML='لینک ورود دانش‌آموزان: <a href="'+esc(inviteUrl.href)+'">'+esc(inviteUrl.href)+'</a>';
await loadRooms();$('oc-class-select').value=data.id;await selectRoom(data.id);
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

async function requestMediaAccess(video=true){
 if(!window.isSecureContext){
  throw new Error('صفحه باید با HTTPS باز شود.');
 }
 if(!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia){
  throw new Error('این مرورگر دسترسی دوربین را پشتیبانی نمی‌کند.');
 }
 if(state.local){
  const audioOK=state.local.getAudioTracks().some(t=>t.readyState==='live');
  const videoOK=!video || state.local.getVideoTracks().some(t=>t.readyState==='live');
  if(audioOK && videoOK)return state.local;
  state.local.getTracks().forEach(t=>t.stop());
  state.local=null;
 }
 try{
  state.local=await navigator.mediaDevices.getUserMedia({
   audio:true,
   video:video?{facingMode:'user'}:false
  });
  const localVideo=$('oc-local');
  if(localVideo){
   localVideo.srcObject=state.local;
   localVideo.muted=true;
   localVideo.playsInline=true;
   try{await localVideo.play()}catch(_){}
  }
  say('oc-call-status','دوربین و میکروفون فعال شدند. اکنون می‌توانید تماس را شروع کنید.');
  return state.local;
 }catch(e){
  let msg=e.message||'خطای ناشناخته';
  if(e.name==='NotAllowedError')msg='مجوز دوربین یا میکروفون رد شده است. مجوز سایت را در تنظیمات مرورگر فعال کنید.';
  if(e.name==='NotFoundError')msg='دوربین یا میکروفون در دستگاه پیدا نشد.';
  if(e.name==='NotReadableError')msg='دوربین توسط برنامه دیگری استفاده می‌شود.';
  if(e.name==='OverconstrainedError')msg='تنظیمات دوربین پشتیبانی نمی‌شود.';
  throw new Error(msg);
 }
}

async function makePeer(peer,video,initiator){
 state.peer=peer;state.callId=crypto.randomUUID();state.candidateQueue=[];
 await requestMediaAccess(video);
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
 const peer=$('oc-peer')?.value;
 if(!peer || peer===state.user?.id)
  return say('oc-call-status','ابتدا یک دانش‌آموز را انتخاب کنید.');
 try{
  await requestMediaAccess(video);
  await makePeer(peer,video,true);
  say('oc-call-status','درخواست تماس ارسال شد؛ منتظر پاسخ مخاطب هستیم.');
 }catch(e){
  say('oc-call-status','تماس برقرار نشد: '+e.message);
  if(state.pc)hangup(false);
 }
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
 $('oc-login').onclick=()=>auth('login');$('oc-student-enter').onclick=studentAuth;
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
 window.ocCameraTest=async function(){
  const b=$('oc-camera-test');
  if(!b)return;
  b.disabled=true;
  say('oc-call-status','در حال درخواست دسترسی دوربین و میکروفون...');
  try{await requestMediaAccess(true)}
  catch(e){say('oc-call-status','خطا: '+(e.message||e))}
  finally{b.disabled=false}
 };
 $('oc-call-audio').onclick=()=>startCall(false);$('oc-call-video').onclick=()=>startCall(true);$('oc-hangup').onclick=hangup;
}
bind();init();
})();
