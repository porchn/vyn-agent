const {buildSync}=require("esbuild");
const assert=require("node:assert/strict");
const js=buildSync({entryPoints:["src/language.ts"],bundle:true,format:"cjs",write:false,external:["@tauri-apps/api/core"]}).outputFiles[0].text;
let requests=0,broken=false;
const memory=new Map();
function load(){
 const mod={exports:{}};
 new Function("module","require","localStorage","window",js)(mod,()=>({invoke:async(cmd,args)=>{
  assert.equal(cmd,"translate_ui");requests++;
  return JSON.stringify(broken?["bad"]:args.labels.map(s=>"JP "+s));
 }}),{getItem:k=>memory.get(k),setItem:(k,v)=>memory.set(k,v)},{dispatchEvent(){}});
 return mod.exports;
}
(async()=>{
 const ui=load();
 assert.equal(ui.parseLanguage("เปลี่ยนภาษาโปรแกรมเป็นอังกฤษ"),"อังกฤษ");
 assert.equal(ui.parseLanguage("ช่วยอธิบายการเปลี่ยนภาษา"),undefined);
 await ui.changeLanguage("อังกฤษ","",null);
 assert.equal(ui.tr(0),"New chat");
 await ui.changeLanguage("ไทย","",null);
 assert.equal(requests,0);
 await ui.changeLanguage("Japanese","",null);
 assert.equal(load().tr(0),"JP New chat");
 await ui.changeLanguage("Japanese","",null);
 assert.equal(requests,4);
 assert.equal(ui.uiLabel(199),"JP The agent can read and edit files in the selected folder.");
 broken=true;
 await assert.rejects(ui.changeLanguage("French","",null));
 assert.equal(load().language(),"Japanese");
 console.log("PASS local switching, generated labels, persistence, reuse and invalid pack rejection");
})().catch(e=>{console.error(e);process.exitCode=1});
