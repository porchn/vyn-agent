const {buildSync}=require("esbuild");
const assert=require("node:assert/strict");
const tick=()=>new Promise(r=>setImmediate(r));
let confirmed=true,reloads=0,flushes=0;
global.confirm=()=>confirmed;
global.window={alert(){},location:{reload(){reloads++}},dispatchEvent(){}};
const calls=[];
function component(name){
 const result=buildSync({entryPoints:["src/components/"+name+".tsx"],external:["react","react/jsx-runtime","@tauri-apps/api/core","../store"],bundle:true,platform:"node",format:"cjs",write:false,jsx:"automatic"});
 const slots=[];let cursor;
 const react={useState(init){let i=cursor++;if(!(i in slots))slots[i]=init;return[slots[i],v=>slots[i]=v]},useEffect(fn){let i=cursor++;if(!slots[i]){slots[i]=true;fn()}}};
 const jsx=(type,p)=>typeof type==="function"?type(p):{type,...p};
 const mod={exports:{}};
 const modules={"react":react,"react/jsx-runtime":{jsx,jsxs:jsx},"../store":{store:{async flush(){flushes++},hasUnsavedChanges(){return false}}},"@tauri-apps/api/core":{async invoke(cmd,args){
 calls.push([cmd,args]);
 if(cmd==="memories")return args.save?[{...args.save,id:"m"}]:[];
 return {size:1048576,chats:2,notes:1,runs:1,days:0,result:"done"};
 }}};
 new Function("module","require",result.outputFiles[0].text)(mod,id=>modules[id]);
 return ()=>{
 cursor=0;
 const nodes=[];
 function walk(n){if(Array.isArray(n))n.forEach(walk);else if(n&&typeof n==="object"){nodes.push(n);walk(n.children)}}
 walk(mod.exports.default({projects:[{id:"ws-test",name:"Demo"}]}));
 return nodes;
 };
}
(async()=>{
 const memory=component("MemoryPanel");
 memory();await tick();
 assert.equal(calls.at(-1)[1].scope,"");
 const button=(render,label)=>render().find(n=>n.type==="button"&&n.children===label);
 button(memory,"+ เพิ่มความจำ").onClick();
 memory().find(n=>n.required&&n.type==="input").onChange({target:{value:"language"}});
 memory().find(n=>n.type==="textarea").onChange({target:{value:"Thai"}});
 memory().find(n=>n.type==="form").onSubmit({preventDefault(){}});
 await tick();assert.equal(calls.at(-1)[1].save.kind,"personal");
 button(memory,"ลบ").onClick();await tick();assert.equal(calls.at(-1)[1].remove,"m");
 console.log("PASS memory create and delete");
 if(!require("fs").existsSync("src/components/DataPanel.tsx"))return;
 const data=component("DataPanel");data();await tick();
 assert.equal(calls.at(-1)[1].action,"status");
 confirmed=false;button(data,"กู้คืน").onClick();await tick();assert.equal(flushes,0);
 confirmed=true;
 for(const [title,action] of [["สำรองฐานข้อมูล","backup"],["ส่งออกแชต","export"],["นำเข้าแชต","import"],["กู้คืน","restore"],["ตรวจสอบและคืนพื้นที่","maintain"]]){
 button(data,title).onClick();await tick();assert.equal(calls.at(-1)[1].action,action);
 }
 assert.equal(reloads,2);
 data().find(n=>n.type==="select").onChange({target:{value:"30"}});
 button(data,"บันทึกระยะเวลา").onClick();await tick();
 assert.deepEqual(calls.at(-1)[1],{action:"retention",retention:30});
 console.log("PASS backup, restore confirmation, import/export, maintenance, retention and reload");
})().catch(e=>{console.error(e);process.exitCode=1});
