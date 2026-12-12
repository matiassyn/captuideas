'use strict';
const TYPES={receta:['Receta','--rec'],codigo:['Código','--cod'],link:['Link','--lnk'],nota:['Nota','--not'],otro:['Otro','--otr']};
const $=id=>document.getElementById(id);
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const norm=s=>String(s??'').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g,'');
const SECRET=/\b(gsk_|sk-|sk_live_|ghp_|github_pat_|xox[bp]-|AKIA|AIza)[A-Za-z0-9_\-]{10,}/;
const CACHE_KEY='captuideas_items';
const sb=supabase.createClient(window.CAPTU_CONFIG.url,window.CAPTU_CONFIG.key,{auth:{persistSession:true,autoRefreshToken:true,detectSessionInUrl:true}});

let user=null,items=[],filter='todo',tagF='',editing='',confirmDel='',secretOk='',signup=false;
const status=t=>{$('status').textContent=t||''};
const loginStatus=t=>{$('loginStatus').textContent=t||''};

if('serviceWorker' in navigator)navigator.serviceWorker.register('sw.js').catch(()=>{});

/* ---------- utilidades ---------- */
function platformOf(u){
  if(!u)return'';
  const h=(u.match(/^https?:\/\/([^/?#]+)/i)||[])[1]||'';
  const m=[['instagram','Instagram'],['tiktok','TikTok'],['youtu','YouTube'],['x.com','X'],['twitter','X'],['github','GitHub'],['claude.ai','Claude'],['pinterest','Pinterest'],['facebook','Facebook']];
  for(const [k,v] of m)if(h.includes(k))return v;
  return h.replace(/^www\./,'');
}
function guessType(raw,url){
  if(/[{};]|=>|def |function |import |<\/?\w+>/.test(raw)&&raw.split('\n').length>2)return'codigo';
  return url?'link':'nota';
}
const fmtDate=t=>{try{return new Date(Number(t)).toLocaleDateString('es',{day:'numeric',month:'short',year:'numeric'})}catch(e){return''}};
const newId=()=>Date.now().toString(36)+Math.random().toString(36).slice(2,7);
const saveCache=()=>{try{localStorage.setItem(CACHE_KEY,JSON.stringify(items))}catch(e){}};
const loadCache=()=>{try{return JSON.parse(localStorage.getItem(CACHE_KEY)||'[]')}catch(e){return[]}};
const clean=it=>({id:it.id,raw:it.raw||'',note:it.note||'',url:it.url||'',platform:it.platform||'',type:TYPES[it.type]?it.type:'otro',title:it.title||'',summary:it.summary||'',tags:it.tags||[],created:Number(it.created)||Date.now(),ai:it.ai||'off'});

/* ---------- vista ---------- */
function visible(){
  const q=norm($('q').value.trim());
  return items.filter(it=>{
    if(filter!=='todo'&&it.type!==filter)return false;
    if(tagF&&!(it.tags||[]).includes(tagF))return false;
    if(!q)return true;
    return norm([it.title,it.summary,it.note,it.raw,(it.tags||[]).join(' '),it.platform].join(' ')).includes(q);
  });
}
function renderChips(){
  const n=t=>items.filter(i=>t==='todo'||i.type===t).length;
  let h=['todo',...Object.keys(TYPES)].filter(t=>t==='todo'||n(t)).map(t=>`<button class="chip" data-f="${t}" aria-pressed="${filter===t}">${t==='todo'?'Todo':TYPES[t][0]} ${n(t)}</button>`).join('');
  if(tagF)h+=`<button class="chip" data-clear="1" aria-pressed="true">#${esc(tagF)} ✕</button>`;
  $('chips').innerHTML=h;
}
function card(it){
  const [tn,tc]=TYPES[it.type]||TYPES.otro;
  const url=/^https:\/\//i.test(it.url||'')?it.url:'';
  const body=it.type==='codigo'?`<pre>${esc(it.raw)}</pre>`:'';
  const ai=it.ai==='pending'?' · etiquetando…':it.ai==='error'?' · sin etiquetas automáticas':'';
  const tags=(it.tags||[]).map(t=>`<button class="tag" data-tag="${esc(t)}">#${esc(t)}</button>`).join('');
  const ed=editing===it.id?`<div class="edit"><input type="text" id="e_title" value="${esc(it.title)}" aria-label="Título"><input type="text" id="e_tags" value="${esc((it.tags||[]).join(', '))}" aria-label="Etiquetas separadas por comas"><input type="text" id="e_note" value="${esc(it.note)}" aria-label="Nota" placeholder="Nota"><select id="e_type" aria-label="Tipo">${Object.keys(TYPES).map(k=>`<option value="${k}"${k===it.type?' selected':''}>${TYPES[k][0]}</option>`).join('')}</select><div class="acts"><button class="btn" data-act="saveEdit" data-id="${esc(it.id)}">Guardar cambios</button><button class="ghost" data-act="cancel">Cancelar</button></div></div>`:'';
  const del=confirmDel===it.id?`<button class="ghost danger" data-act="del" data-id="${esc(it.id)}">Sí, borrar</button><button class="ghost" data-act="cancel">No</button>`:`<button class="ghost" data-act="askDel" data-id="${esc(it.id)}">Borrar</button>`;
  return `<article class="item" style="--c:var(${tc})"><div class="meta"><span class="type">${tn}</span>${it.platform?`<span>${esc(it.platform)}</span>`:''}<span>${esc(fmtDate(it.created))}${ai}</span></div>
  <h3>${esc(it.title||'Sin título')}</h3>${it.summary?`<p>${esc(it.summary)}</p>`:''}${it.note?`<p class="note">${esc(it.note)}</p>`:''}${body}
  ${url?`<a class="url" href="${esc(url)}" target="_blank" rel="noopener">Abrir en ${esc(it.platform||'el navegador')} ↗</a>`:''}
  <div class="tags">${tags}</div>${ed}
  <div class="acts"><button class="ghost" data-act="copy" data-id="${esc(it.id)}">Copiar</button><button class="ghost" data-act="edit" data-id="${esc(it.id)}">Editar</button><button class="ghost" data-act="retag" data-id="${esc(it.id)}">Re-etiquetar</button>${del}</div></article>`;
}
function render(){
  $('count').textContent=items.length===1?'1 cosa guardada':`${items.length} cosas guardadas`;
  $('offline').hidden=navigator.onLine;
  renderChips();
  if(!items.length){$('list').innerHTML=`<div class="empty"><h3>Tu biblioteca está vacía</h3><p>Así se guarda algo desde el móvil:</p><ol><li>En Instagram o TikTok toca Compartir y luego Copiar enlace.</li><li>Abre Captuideas, toca Pegar y añade una nota corta.</li><li>Toca Guardar. Se titula y etiqueta solo, y luego lo encuentras buscando.</li></ol><p class="hint">¿Tenías cosas en la versión de claude.ai? Allí toca Exportar y aquí Importar.</p></div>`;return}
  const v=visible();
  $('list').innerHTML=v.length?v.map(card).join(''):`<div class="empty"><h3>Nada coincide</h3><p>Prueba con otra palabra o quita el filtro.</p></div>`;
}

/* ---------- datos ---------- */
async function load(){
  const {data,error}=await sb.from('items').select('id,raw,note,url,platform,type,title,summary,tags,created,ai').order('created',{ascending:false});
  if(error){status(navigator.onLine?'No se pudo cargar: '+error.message:'');render();return}
  items=data.map(clean);saveCache();render();
}
async function update(id,upd){
  const {error}=await sb.from('items').update(upd).eq('id',id);
  if(error)throw error;
  const it=items.find(i=>i.id===id);if(it)Object.assign(it,upd);saveCache();render();
}
async function enrich(it){
  try{await update(it.id,{ai:'pending'})}catch(_){}
  try{
    const {data,error}=await sb.functions.invoke('enrich',{body:{raw:it.raw,note:it.note,url:it.url,platform:it.platform,type:it.type}});
    if(error||!data)throw error||new Error('sin respuesta');
    const upd={ai:'done'};
    if(TYPES[data.type])upd.type=data.type;
    if(typeof data.title==='string'&&data.title&&(!it.note||data.mode==='ia'))upd.title=data.title.slice(0,120);
    if(typeof data.summary==='string'&&data.summary)upd.summary=data.summary.slice(0,400);
    if(Array.isArray(data.tags))upd.tags=[...new Set([...(it.tags||[]),...data.tags.map(t=>norm(t).replace(/^#/,'').trim()).filter(Boolean)])].slice(0,8);
    await update(it.id,upd);
  }catch(e){try{await update(it.id,{ai:'error'})}catch(_){}}
}

/* ---------- login ---------- */
function showLogin(){$('loginView').hidden=false;$('appView').hidden=true;$('outBtn').hidden=true;$('count').textContent=''}
function showApp(){$('loginView').hidden=true;$('appView').hidden=false;$('outBtn').hidden=false;items=loadCache();render();load()}
$('modeBtn').onclick=()=>{
  signup=!signup;
  $('loginTitle').textContent=signup?'Crear tu cuenta':'Entrar';
  $('loginBtn').textContent=signup?'Crear cuenta':'Entrar';
  $('modeBtn').textContent=signup?'Ya tengo cuenta: entrar':'Es mi primera vez: crear cuenta';
  $('loginHint').textContent=signup?'Solo se puede crear una cuenta: la tuya. Usa una contraseña de al menos 8 caracteres.':'Tu biblioteca es privada. Entra con tu correo y tu contraseña.';
  $('pass').autocomplete=signup?'new-password':'current-password';loginStatus('');
};
$('loginForm').addEventListener('submit',async ev=>{
  ev.preventDefault();
  const email=$('email').value.trim(),password=$('pass').value;
  $('loginBtn').disabled=true;loginStatus(signup?'Creando cuenta…':'Entrando…');
  try{
    if(signup){
      const {data,error}=await sb.auth.signUp({email,password,options:{emailRedirectTo:location.origin+location.pathname}});
      if(error)throw error;
      if(data.session)return;
      loginStatus('Hecho. Te he enviado un correo: abre el enlace para confirmar (si la página que abre da error, no pasa nada). Luego vuelve aquí y entra.');
      signup=true;$('modeBtn').click();
    }else{
      const {error}=await sb.auth.signInWithPassword({email,password});
      if(error)throw error;
    }
  }catch(e){
    const m=String(e&&e.message||'');
    loginStatus(/Invalid login/i.test(m)?'Correo o contraseña incorrectos.':/not confirmed/i.test(m)?'Falta confirmar el correo: abre el enlace que te llegó.':/ya tiene dueño|Database error/i.test(m)?'Esta biblioteca ya tiene dueño. Entra con tu cuenta.':'No se pudo: '+m);
  }finally{$('loginBtn').disabled=false}
});
$('outBtn').onclick=async()=>{await sb.auth.signOut();localStorage.removeItem(CACHE_KEY);items=[]};
sb.auth.onAuthStateChange((ev,session)=>{
  const u=session&&session.user||null;
  if(u&&(!user||user.id!==u.id)){user=u;showApp()}
  else if(!u){user=null;showLogin()}
});

/* ---------- acciones ---------- */
$('capForm').addEventListener('submit',async ev=>{
  ev.preventDefault();
  const raw=$('inText').value.trim(),note=$('inNote').value.trim();
  if(!raw&&!note){status('Pega algo primero.');return}
  if(!navigator.onLine){status('Sin conexión. Prueba otra vez cuando tengas internet.');return}
  if(SECRET.test(raw)&&secretOk!==raw){secretOk=raw;status('Ojo: esto parece una clave de API o contraseña. Mejor no guardarla aquí. Si de verdad quieres, pulsa Guardar otra vez.');return}
  const url=(raw.match(/https?:\/\/[^\s<>"']+/i)||[''])[0].replace(/[).,]+$/,'');
  const platform=platformOf(url),type=guessType(raw||note,url);
  const it=clean({id:newId(),raw:raw||note,note:raw?note:'',url,platform,type,title:note||(platform?`${TYPES[type][0]} de ${platform}`:(raw.split('\n')[0]||'').slice(0,60)),created:Date.now(),ai:'pending'});
  $('saveBtn').disabled=true;
  try{
    const {error}=await sb.from('items').insert(it);
    if(error)throw error;
    items.unshift(it);saveCache();render();
    $('inText').value='';$('inNote').value='';status('Guardado.');
    enrich(it);
  }catch(e){status('No se pudo guardar: '+(e&&e.message||'error'))}
  finally{$('saveBtn').disabled=false}
});
$('pasteBtn').onclick=async()=>{try{const t=await navigator.clipboard.readText();if(t)$('inText').value=t;$('inNote').focus()}catch(_){status('No pude leer el portapapeles. Mantén pulsado en la caja y elige Pegar.')}};
$('clearBtn').onclick=()=>{$('inText').value='';$('inNote').value='';status('')};
$('q').addEventListener('input',render);
$('chips').addEventListener('click',e=>{const b=e.target.closest('button');if(!b)return;if(b.dataset.clear)tagF='';else filter=b.dataset.f;render()});
$('list').addEventListener('click',async e=>{
  const t=e.target.closest('[data-tag]');if(t){tagF=t.dataset.tag;render();return}
  const b=e.target.closest('[data-act]');if(!b)return;
  const it=items.find(i=>i.id===b.dataset.id);const a=b.dataset.act;
  if(a==='cancel'){editing='';confirmDel='';render()}
  else if(a==='edit'){editing=it.id;confirmDel='';render()}
  else if(a==='askDel'){confirmDel=it.id;render()}
  else if(a==='del'){confirmDel='';const {error}=await sb.from('items').delete().eq('id',it.id);if(error){status('No se pudo borrar.');render()}else{items=items.filter(i=>i.id!==it.id);saveCache();render()}}
  else if(a==='copy'){try{await navigator.clipboard.writeText(it.url||it.raw);b.textContent='Copiado'}catch(_){b.textContent='No se pudo copiar'}}
  else if(a==='retag'){b.textContent='Etiquetando…';enrich(it)}
  else if(a==='saveEdit'){
    const upd={title:$('e_title').value.trim(),note:$('e_note').value.trim(),type:$('e_type').value,tags:[...new Set($('e_tags').value.split(',').map(s=>norm(s).replace(/^#/,'').trim()).filter(Boolean))]};
    editing='';try{await update(it.id,upd)}catch(_){status('No se pudo guardar el cambio.');render()}
  }
});
$('expBtn').onclick=async()=>{
  const name='captuideas-'+new Date().toLocaleDateString('sv')+'.json';
  const data=JSON.stringify({app:'Captuideas',exported:new Date().toISOString(),items},null,2);
  const file=new File([data],name,{type:'application/json'});
  try{
    if(navigator.canShare&&navigator.canShare({files:[file]})){await navigator.share({files:[file],title:name});status('Exportado.');return}
  }catch(e){if(e&&e.name==='AbortError'){status('Exportación cancelada.');return}}
  const a=document.createElement('a');a.href=URL.createObjectURL(file);a.download=name;document.body.appendChild(a);a.click();setTimeout(()=>{URL.revokeObjectURL(a.href);a.remove()},2000);status('Exportado.');
};
$('impBtn').onclick=()=>$('impFile').click();
$('impFile').onchange=async()=>{
  const f=$('impFile').files[0];if(!f)return;
  try{
    const j=JSON.parse(await f.text());const arr=Array.isArray(j)?j:j.items;
    const rows=(arr||[]).filter(it=>it&&typeof it.id==='string'&&!items.some(x=>x.id===it.id)).map(it=>clean({...it,id:it.id.replace(/[^\w-]/g,'').slice(0,40)||newId(),raw:String(it.raw||''),note:String(it.note||''),url:String(it.url||''),platform:String(it.platform||''),title:String(it.title||''),summary:String(it.summary||''),tags:Array.isArray(it.tags)?it.tags.map(String).slice(0,8):[],ai:'done'}));
    if(rows.length){const {error}=await sb.from('items').upsert(rows,{onConflict:'id',ignoreDuplicates:true});if(error)throw error}
    status(`Importadas ${rows.length} cosas.`);await load();
  }catch(e){status('Ese archivo no parece una exportación de Captuideas.')}
  $('impFile').value='';
};
addEventListener('online',()=>{render();if(user)load()});
addEventListener('offline',render);
document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='visible'&&user&&navigator.onLine)load()});
sb.auth.getSession().then(({data})=>{if(!data.session){items=[];showLogin()}});
