#pragma once

#include <Arduino.h>

static const char LOCAL_PANEL_HTML[] PROGMEM = R"HTML(<!doctype html>
<html lang="tr">
<head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Bulgur | Yerel Panel</title>
<style>
:root{font-family:system-ui,-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;color:#e9f1f5;background:#0d1720}
*{box-sizing:border-box}body{margin:0;min-height:100vh;background:radial-gradient(circle at 80% 0,#18394a 0,transparent 42%),#0d1720}
.wrap{max-width:1050px;margin:auto;padding:26px 18px 50px}header{display:flex;justify-content:space-between;align-items:center;gap:16px;margin-bottom:32px}
.brand{display:flex;align-items:center;gap:13px}.mark{width:43px;height:43px;border-radius:13px;background:#27d5ad;color:#0b2426;display:grid;place-items:center;font-size:24px;font-weight:900}
h1{font-size:23px;letter-spacing:-.5px;margin:0}.sub{color:#96adba;font-size:13px;margin:3px 0 0}.pill{border:1px solid #294655;border-radius:100px;padding:8px 12px;font-size:13px;color:#a7c3cf}
.dot{display:inline-block;width:8px;height:8px;border-radius:50%;background:#ffb85c;margin-right:7px}.online .dot{background:#37d6a6}.bad .dot{background:#ff7272}
.hero{border:1px solid #295064;background:linear-gradient(115deg,#143444,#172a35);border-radius:22px;padding:25px;margin-bottom:18px;display:flex;justify-content:space-between;gap:20px;align-items:center}
.eyebrow{color:#6fe7c5;text-transform:uppercase;letter-spacing:2px;font-size:11px;font-weight:800}.hero h2{font-size:27px;margin:7px 0}.hero p{margin:0;color:#a9c0ca;font-size:14px}.badge{padding:10px 15px;border-radius:12px;background:#16483d;color:#91f0cb;font-weight:700;white-space:nowrap}
.grid{display:grid;grid-template-columns:1fr 1fr;gap:18px}.card{background:#14242f;border:1px solid #29404d;border-radius:20px;padding:22px;min-width:0}
.cardtop{display:flex;justify-content:space-between;align-items:start;gap:8px}.card h3{margin:0;font-size:19px}.card small{color:#8ba4b1}.state{padding:6px 10px;border-radius:100px;font-size:12px;font-weight:700;background:#283b46;color:#c0d0d8}
.state.normal{background:#16483d;color:#8debc3}.state.warn{background:#594021;color:#ffd38a}.state.danger,.state.offline{background:#542b34;color:#ffacb5}
.metrics{display:grid;grid-template-columns:repeat(3,1fr);gap:10px;margin:20px 0}.metric{background:#1a303c;border-radius:14px;padding:14px 11px;min-width:0}.metric span{display:block;color:#97b0ba;font-size:12px}.metric strong{font-size:23px;display:block;margin-top:5px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.details{display:grid;grid-template-columns:1fr 1fr;gap:9px;border-top:1px solid #29404d;padding-top:16px}.details div{font-size:13px;color:#8fa9b5}.details b{display:block;color:#e2eef3;font-weight:600;margin-top:3px;font-size:15px}
.foot{display:flex;justify-content:space-between;gap:12px;align-items:center;margin-top:20px;color:#7e9aa7;font-size:12px}.foot a{color:#72e1c1;text-decoration:none}.error{display:none;color:#ffb2b2;margin:12px 0}
@media(max-width:650px){header{align-items:flex-start}.hero{display:block}.badge{display:inline-block;margin-top:18px}.grid{grid-template-columns:1fr}.metrics{gap:7px}.metric strong{font-size:20px}.foot{display:block}}
</style>
</head>
<body><div class="wrap">
<header><div class="brand"><div class="mark">B</div><div><h1>Bulgur</h1><p class="sub">GasSentinel · Yerel izleme</p></div></div><div class="pill" id="link"><i class="dot"></i>Bağlanıyor</div></header>
<section class="hero"><div><div class="eyebrow">Merkez ESP32</div><h2>Canlı tesis durumu</h2><p>Ölçümler doğrudan Bulgur ağı üzerinden geliyor. İnternet gerekmez.</p></div><div class="badge" id="overall">Veri bekleniyor</div></section>
<p class="error" id="error">Merkezden veri alınamadı. Bağlantıyı kontrol edin.</p>
<div class="grid">
<section class="card" id="paint"><div class="cardtop"><div><h3>Boyahane</h3><small>Raspberry Pi Pico W</small></div><span class="state">Bekleniyor</span></div><div class="metrics"><div class="metric"><span>Gaz · ham ADC</span><strong class="gas">—</strong></div><div class="metric"><span>Sıcaklık</span><strong class="temp">—</strong></div><div class="metric"><span>Nem</span><strong class="hum">—</strong></div></div><div class="details"><div>İçerideki kişi<b class="people">—</b></div><div>Fan<b class="actuator">—</b></div><div>Son ölçüm<b class="age">—</b></div><div>Örnek no<b class="seq">—</b></div></div></section>
<section class="card" id="weld"><div class="cardtop"><div><h3>Kaynak odası</h3><small>ESP32</small></div><span class="state">Bekleniyor</span></div><div class="metrics"><div class="metric"><span>Gaz · ham ADC</span><strong class="gas">—</strong></div><div class="metric"><span>Sıcaklık</span><strong class="temp">—</strong></div><div class="metric"><span>Nem</span><strong class="hum">—</strong></div></div><div class="details"><div>İçerideki kişi<b class="people">—</b></div><div>Pencere<b class="actuator">—</b></div><div>Son ölçüm<b class="age">—</b></div><div>Örnek no<b class="seq">—</b></div></div></section>
</div><div class="foot"><span id="network">Ağ durumu bekleniyor</span><span>5 saniyede bir yenilenir · <a href="/health">Bağlantı</a> · <a href="/metrics">Tanılama</a></span></div></div>
<script>
const labels={normal:'Normal',warn:'Uyarı',danger:'Tehlike',offline:'Bağlantı yok'};
const set=(root,selector,value)=>root.querySelector(selector).textContent=value;
const number=(value,suffix='')=>value===null||value===undefined||!Number.isFinite(Number(value))?'—':Number(value).toFixed(suffix?1:0)+suffix;
function room(id,info){
 const el=document.getElementById(id),data=info.telemetry||{},fresh=info.age_ms!==null&&info.age_ms<20000;
 const level=fresh?(info.level||'normal'):'offline',state=el.querySelector('.state');state.className='state '+level;state.textContent=labels[level]||'Bilinmiyor';
 set(el,'.gas',fresh?number(data.gas?.raw):'—');set(el,'.temp',fresh?number(data.temp,' °C'):'—');set(el,'.hum',fresh?number(data.hum,' %'):'—');
 set(el,'.people',info.occupants);set(el,'.actuator',fresh?(id==='paint'?(data.actuator_on?'Açık':'Kapalı'):(data.window===undefined?'—':data.window+'°')):'—');
 set(el,'.age',info.age_ms===null?'Henüz veri yok':Math.floor(info.age_ms/1000)+' sn önce');set(el,'.seq',data.sample_seq??'—');return level;
}
async function refresh(){try{
 const res=await fetch('/local-state',{cache:'no-store'});if(!res.ok)throw Error(res.status);const d=await res.json();
 const p=room('paint',d.paint),w=room('weld',d.weld),overall=document.getElementById('overall');
 overall.textContent=p==='danger'||w==='danger'?'Tehlike':p==='warn'||w==='warn'?'Uyarı':p==='offline'||w==='offline'?'Eksik bağlantı':'Sistem normal';
 const link=document.getElementById('link');link.className='pill online';link.innerHTML='<i class="dot"></i>Yerel ağ bağlı';
 document.getElementById('network').textContent='Bulgur · '+d.clients+' bağlı cihaz · İnternet '+(d.uplink?'bağlı':'yok')+' · Bulut '+(d.mqtt?'bağlı':'yok')+' · Kuyruk '+d.queue_bytes+' bayt';
 document.getElementById('error').style.display='none';
 }catch(e){document.getElementById('link').className='pill bad';document.getElementById('link').innerHTML='<i class="dot"></i>Bağlantı kesildi';document.getElementById('error').style.display='block';}}
refresh();setInterval(refresh,5000);
</script></body></html>)HTML";
