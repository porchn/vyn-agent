// Exercise the rendered local history and rating actions without opening a real profile.
const assert=require("node:assert/strict");
const {buildSync}=require("esbuild");
const js=buildSync({entryPoints:["src/components/RunHistory.tsx"],bundle:true,write:false,format:"cjs",platform:"node",jsx:"automatic",external:["react","react/jsx-runtime","@tauri-apps/api/core"]});
let cursor=0;
const slots=[],calls=[];
const react={
  useState(initial){const i=cursor++;if(!(i in slots))slots[i]=initial;return [slots[i],v=>slots[i]=v]},
  useEffect(fn){const i=cursor++;if(!slots[i]){slots[i]=true;fn()}}
};
const jsx=(type,props)=>typeof type==="function"?type(props):{type,...props};
const run={id:"test",task:"abcdefgh",status:"completed",started:"1",duration:"2400",rating:"0",events:[
  {kind:"model",name:"demo",status:"ok",ms:1200,extra:{prompt_tokens:7,completion_tokens:2}},
  {kind:"verification",name:"worker",status:"passed",ms:0,extra:{source:"machine",passed:2,failed:0}},
  {kind:"tool",name:"file_read",status:"ok",ms:1}
]};
const modules={"react":react,"react/jsx-runtime":{jsx,jsxs:jsx},"@tauri-apps/api/core":{async invoke(cmd,args){calls.push([cmd,args]);return cmd==="run_history"?[run]:undefined}}};
const mod={exports:{}};
new Function("module","require",js.outputFiles[0].text)(mod,id=>modules[id]);
function render(){
  cursor=0;
  const nodes=[];
  function walk(n){if(Array.isArray(n))n.forEach(walk);else if(n&&typeof n==="object"){nodes.push(n);walk(n.children)}}
  walk(mod.exports.default({id:"test"}));
  return nodes;
}
const tick=()=>new Promise(resolve=>setImmediate(resolve));
(async()=>{
  render();await tick();
  assert.deepEqual(calls[0],["run_history",{id:"test"}]);
  const output=JSON.stringify(render());
  for(const text of ["file_read","demo","worker","2.4 s","1 tools"])assert(output.includes(text));
  for(const [index,rating] of [[0,1],[1,-1],[1,0]]){
    render().filter(n=>n.type==="button")[index].onClick();
    await tick();
    assert.deepEqual(calls.at(-1),["rate_run",{id:"test",rating}]);
    assert.equal(render().filter(n=>n["aria-pressed"]).length,rating===0?0:1);
  }
  run.events.push({kind:"verification",name:"recheck",status:"failed",ms:12,extra:{source:"machine",failed:1,passed:0}});
  const toggle=()=>render().find(n=>n.type==="button" && n["aria-pressed"]!==undefined && JSON.stringify(n.children).includes("ปัญหา"));
  toggle().onClick();
  const filtered=JSON.stringify(render());
  assert(filtered.includes("recheck"));
  assert(!filtered.includes("file_read"));
  render().find(n=>n.type==="button" && n["aria-pressed"]).onClick();
  assert(JSON.stringify(render()).includes("file_read"));
  console.log("PASS issue filter and restoration");
  console.log("PASS run details, model, verification, tool, feedback, change and undo");
})().catch(e=>{console.error(e);process.exitCode=1});
