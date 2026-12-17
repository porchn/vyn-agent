const assert=require("node:assert/strict");
const {buildSync}=require("esbuild");
const mod={exports:{}};
new Function("module",buildSync({entryPoints:["src/lib/schedule.ts"],bundle:true,write:false,format:"cjs"}).outputFiles[0].text)(mod);
const {consume,dueJob}=mod.exports;
const job={id:"a",session:"chat",context:"ws",due:100,left:2,interval:60000};
const get=(time,session="chat",context="ws",busy=false)=>dueJob([job],time,session,context,busy);
assert.equal(get(99),undefined);
assert.equal(get(100),job);
assert.equal(get(100,"other"),undefined);
assert.equal(get(100,"chat","different"),undefined);
assert.equal(get(100,"chat","ws",true),undefined);
assert.equal(get(3600100),undefined);
const next=consume([job],job,1000);
assert.deepEqual(next,[{...job,due:61000,left:1}]);
assert.deepEqual(consume(next,next[0],61000),[]);
console.log("PASS schedule isolation, busy, expiration, bounded repeat");

// Exercise the schedule form and timer as a pair with no real agent calls.
const built = buildSync({
  entryPoints:["src/components/Schedule.tsx"],bundle:true,write:false,
  format:"cjs",platform:"node",jsx:"automatic",
  external:["react","react/jsx-runtime","../store","./Sidebar","./schedule.css"]
});
const ui={exports:{}}, calls=[];
const state={loaded:true,currentSessionId:"alpha",settings:{mode:"code",model:"demo"},
  sessions:[{id:"alpha",title:"First"},{id:"beta",title:"Other"}],profile:{email:"local"}};
let busy=false,timer,now=Date.now();
const store={currentWorkspace:()=>({id:"ws",dir:"test"}),getSnapshot:()=>state,
  send:async task=>calls.push(task)};
const react={useState:v=>[v,()=>{}],useRef:current=>({current}),useEffect:fn=>fn()};
const jsx=(type,props)=>({type,...props});
const modules={"react":react,"react/jsx-runtime":{jsx,jsxs:jsx},
  "../store":{store,isAgentBusy:()=>busy},"./Sidebar":{},"./schedule.css":{}};
class Clock extends Date {static now(){return now}}
new Function("module","require","window","FormData","Date",built.outputFiles[0].text)(
  ui,id=>modules[id],{setInterval:fn=>{timer=fn}},class{constructor(f){return f}},Clock);
const view=ui.exports.default({state,collapsed:false});
const form=view.children[1].children.find(c=>c?.type==="form");
const data={task:"scheduled task",due:new Date(now+60000).toISOString(),interval:60,count:2};
form.onSubmit({preventDefault(){},currentTarget:{get:k=>data[k],reset(){}}});
timer();
assert.equal(calls.length,0);
now+=60001;
state.currentSessionId="beta";timer();
state.currentSessionId="alpha";state.settings.model="other";timer();
state.settings.model="demo";busy=true;timer();
busy=false;state.dialog="account";timer();
assert.equal(calls.length,0);
state.dialog=null;timer();timer();
assert.deepEqual(calls,["scheduled task"]);
now+=3600000;timer();timer();
now+=3600000;timer();
assert.deepEqual(calls,["scheduled task","scheduled task"]);
console.log("PASS schedule form, session switch, model change, dialog, busy, timer and exact dispatch count");
