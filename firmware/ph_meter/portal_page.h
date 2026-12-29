// หน้าตั้งค่าที่เครื่องส่งให้มือถือ (ไม่มีเน็ตตอนเปิด ห้ามโหลดอะไรจากข้างนอก)
#pragma once

const char PORTAL_PAGE[] = R"rawhtml(<!doctype html>
<html lang="th"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>ตั้งค่าเครื่องวัด pH</title>
<style>
*{box-sizing:border-box}
body{margin:0;background:#f6f1ea;color:#3a2a1c;font:18px/1.5 system-ui,sans-serif}
main{max-width:30rem;margin:auto;padding:1rem}
h1{font-size:1.5rem;margin:.3rem 0}
form,#done{background:#fff;border-radius:1rem;padding:1rem;margin-top:.8rem}
label{display:block;font-weight:600;margin:1rem 0 .3rem}
label:first-child{margin-top:0}
input,select,textarea,button{width:100%;font:inherit;min-height:48px;padding:.6rem .8rem;border:1px solid #b09881;border-radius:.7rem;background:#fff;color:inherit}
textarea{font-family:monospace;font-size:16px;resize:none;word-break:break-all}
button{background:#7e5433;color:#ffe4c1;border:0;font-weight:700}
button.sub{background:#e7e0d8;color:#3a2a1c;margin-top:.5rem}
button:disabled{opacity:.55}
.chk{display:flex;align-items:center;gap:.6rem;font-weight:400;min-height:44px;margin:.2rem 0}
.chk input{width:24px;min-height:24px;height:24px}
small{display:block;color:#6b5641}
#msg{margin:1rem 0 0;padding:.8rem;border-radius:.7rem;background:#fff3dc;border-left:5px solid #f59e0b}
#msg.bad{background:#fde8e8;border-color:#dc2626}
[hidden]{display:none!important}
#go{margin-top:1.2rem}
</style></head><body><main>
<h1>ตั้งค่าเครื่องวัด pH</h1><small id="name"></small>
<form id="f">
<label for="net">Wi-Fi ที่บ้าน</label>
<select id="net"><option value="">กำลังค้นหา...</option></select>
<input id="ssid" maxlength="32" placeholder="พิมพ์ชื่อ Wi-Fi" autocapitalize="none" autocorrect="off" hidden>
<small>เห็นเฉพาะ Wi-Fi 2.4 GHz เพราะเครื่องต่อ 5 GHz ไม่ได้</small>
<button type="button" class="sub" id="scan">ค้นหาใหม่</button>
<label for="pass">รหัส Wi-Fi</label>
<input id="pass" type="password" maxlength="64" autocapitalize="none" autocorrect="off" autocomplete="off">
<label class="chk"><input type="checkbox" id="show"> แสดงรหัส</label>
<small id="keep" hidden>เว้นว่าง = ใช้รหัสเดิม</small>
<label for="key">กุญแจเครื่อง</label>
<textarea id="key" rows="3" autocapitalize="none" autocorrect="off" spellcheck="false" placeholder="วางกุญแจที่คัดลอกจากหน้าเว็บ"></textarea>
<small id="keyhint"></small>
<button id="go">บันทึกและลองเชื่อมต่อ</button>
<div id="msg" role="status" hidden></div>
</form>
<div id="done" hidden><h1>ตั้งค่าเสร็จแล้ว</h1><p id="donemsg"></p><p>ต่อมือถือกลับ Wi-Fi บ้าน แล้วเปิดหน้าน้ำในเว็บ รอค่าแรกราว 1-2 นาที</p></div>
</main><script>
const $=i=>document.getElementById(i),OTHER='\u0000';let saved='',hint='',busy=false;
const say=(t,bad)=>{$('msg').hidden=!t;$('msg').textContent=t;$('msg').className=bad?'bad':'';if(t)$('msg').scrollIntoView({block:'nearest'})};
const get=async(u,o={})=>{const c=new AbortController(),t=setTimeout(()=>c.abort(),6000);try{return await fetch(u,{...o,signal:c.signal,cache:'no-store'})}finally{clearTimeout(t)}};
const wait=ms=>new Promise(r=>setTimeout(r,ms));
const ssid=()=>$('net').value===OTHER?$('ssid').value:$('net').value;
const key=()=>$('key').value.replace(/\s/g,'');
function upd(){$('ssid').hidden=$('net').value!==OTHER;$('keep').hidden=!(saved&&ssid()===saved);const n=key().length;
$('keyhint').textContent=n?'ใส่แล้ว '+n+' จาก 48 ตัว':hint?'เว้นว่าง = ใช้กุญแจเดิม (ลงท้าย '+hint+')':'กุญแจ 48 ตัว ได้ตอนกดเพิ่มเครื่องในเว็บ'}
function nets(l){const cur=$('net').value,best={};for(const n of l)if(n.s&&(!(n.s in best)||n.r>best[n.s]))best[n.s]=n.r;
const names=Object.keys(best).sort((a,b)=>best[b]-best[a]);if(saved&&!names.includes(saved))names.push(saved);
$('net').replaceChildren(new Option('เลือก Wi-Fi',''),...names.map(s=>new Option(s+(s in best?best[s]<-75?' (สัญญาณอ่อน)':'':' (ไม่เจอตอนนี้)'),s)),new Option('พิมพ์ชื่อเอง',OTHER));
$('net').value=cur===OTHER||names.includes(cur)?cur:names.includes(saved)?saved:'';upd()}
async function info(q=''){$('scan').disabled=true;try{for(let i=0;i<15;i++){let j;try{j=await(await get('/info'+(i?'':q))).json()}catch{await wait(1000);continue}
$('name').textContent=j.name;saved=j.ssid;hint=j.hint;if(!j.scanning)return nets(j.nets);await wait(1000)}say('ค้นหา Wi-Fi ไม่สำเร็จ กดค้นหาใหม่อีกครั้ง',1)}finally{$('scan').disabled=false}}
$('scan').onclick=()=>info('?scan=1');$('net').onchange=$('ssid').oninput=$('key').oninput=upd;$('show').onchange=e=>$('pass').type=e.target.checked?'text':'password';
$('f').onsubmit=async e=>{e.preventDefault();if(busy)return;const s=ssid(),k=key(),p=$('pass').value;
if(!s)return say('เลือก Wi-Fi ก่อน',1);if(!k&&!hint)return say('วางกุญแจเครื่องก่อน',1);if(k&&!/^[0-9a-f]{48}$/i.test(k))return say('กุญแจต้องยาว 48 ตัว มีแค่ 0-9 กับ a-f คัดลอกใหม่อีกครั้ง',1);
if(p&&p.length<8)return say('รหัส Wi-Fi ต้องยาวอย่างน้อย 8 ตัว',1);
busy=true;$('go').disabled=true;say('กำลังลองเชื่อมต่อ รอสักครู่ (ไม่เกิน 1 นาที)');
try{const r=await get('/save',{method:'POST',body:new URLSearchParams({ssid:s,pass:p,key:k})});if(!r.ok)throw Error(await r.text());
for(let i=0,lost=0;i<60;i++){await wait(1500);let j;try{j=await(await get('/status')).json();lost=0}catch{if(++lost===4)say('มือถือหลุดจาก Wi-Fi ของเครื่อง ต่อกลับแล้วรอสักครู่ ถ้าไฟบนเครื่องหยุดกระพริบเร็วแล้ว แปลว่าตั้งค่าสำเร็จ');continue}
if(j.state==='busy'){say(j.msg);continue}if(j.state==='fail')throw Error(j.msg);if(j.state==='ok'){$('f').hidden=true;$('done').hidden=false;$('donemsg').textContent=j.msg;return}}
throw Error('ใช้เวลานานเกินไป ลองใหม่อีกครั้ง')}catch(x){say(x.name==='Error'?x.message:'ติดต่อเครื่องไม่ได้ เช็คว่ามือถือยังต่อ Wi-Fi ของเครื่องอยู่',1)}finally{busy=false;$('go').disabled=false}};
info();
</script></body></html>)rawhtml";
