(() => {
"use strict";
const token=document.querySelector('meta[name="local-ai-token"]').content;
const $=id=>document.getElementById(id);
function text(tag,s){const e=document.createElement(tag);e.textContent=s;return e;}
async function refresh(){
 $("refresh").disabled=true;
 try{
  const r=await fetch("/api/status",{headers:{"X-Local-AI-Token":token},cache:"no-store"});
  if(!r.ok)throw Error("No se pudo consultar el núcleo.");
  const s=await r.json();$("runtime").textContent=s.available?"Motor local accesible":"Motor no disponible o sin configurar";
  $("details").replaceChildren();
  for(const [k,v] of [["Runtime",s.provider+" · "+s.mode],["Modelo activo",s.modelId||"Sin configurar"],["Cola",String(s.queueDepth)],["Equipo",s.device.platform+" · "+s.device.arch],["RAM total",(s.device.memoryBytes/1073741824).toFixed(1)+" GiB"]])$("details").append(text("dt",k),text("dd",v));
  $("modules").replaceChildren();
  if(!s.modules.length)$("modules").append(text("p","No tienes módulos instalados."));
  for(const m of s.modules){const div=document.createElement("article");div.append(text("h3",m.name),text("p",m.publisher+" · "+m.version));if(m.url){const a=text("a","Abrir módulo");a.href=m.url;div.append(a);}else div.append(text("p",m.instructions||"Herramienta externa: consulta su documentación."));$("modules").append(div);}
 }catch(e){$("runtime").textContent=e.message;}finally{$("refresh").disabled=false;}
}
$("refresh").addEventListener("click",refresh);refresh();
})();