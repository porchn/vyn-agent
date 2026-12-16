// Exercise the form handlers without WebView2. Disk behavior is tested in commands.rs.
const assert=require("node:assert/strict");
const {buildSync}=require("esbuild");
const bundle=buildSync({entryPoints:["src/components/WorkspaceDialog.tsx"],external:["react","react/jsx-runtime","../api","../store","./icons"],bundle:true,platform:"node",format:"cjs",jsx:"automatic",write:false});
const slots=[],calls=[];
let cursor=0;
const hooks={
  useState(initial){const n=cursor++; if(!(n in slots)) slots[n]=initial; return [slots[n],v=>slots[n]=v]},
  useEffect(fn){const n=cursor++;if(!slots[n]){slots[n]=true;fn()}}
};
const base="C:/Users/Test/Documents/Vyn Projects";
let saved=base;
const api={setProjectBase:async path=>{saved=path},projectBase:async()=>saved,pickDirectory:async()=>"D:/custom"};
const store={closeDialog(){},async addWorkspace(...args){calls.push(args)}};
const jsx=(type,props)=>({type,...props});
const mod={exports:{}};
new Function("module","require",bundle.outputFiles[0].text)(mod,id=>({"react":hooks,"react/jsx-runtime":{jsx,jsxs:jsx,Fragment:"fragment"},"../api":api,"../store":{store},"./icons":{}})[id]);
function render(dialog="create"){
  cursor=0;
  const nodes=[];
  function walk(n){if(Array.isArray(n))return n.forEach(walk); if(!n||typeof n!=="object")return; nodes.push(n);walk(n.children)}
  walk(mod.exports.default({state:{dialog}}));
  return nodes;
}
const tick=()=>new Promise(resolve=>setImmediate(resolve));
(async()=>{
  render();await tick();
  const initial=render();
  assert(!initial.some(n=>n.id==="workspace-folder"));
  assert(initial.some(n=>n.type==="b" && n.children===base));
  assert(initial.some(n=>n.type==="submit"&&n.disabled));
  initial.find(n=>n.autoFocus).onChange({target:{value:"test0011"}});
  const filled=render();
  assert(filled.some(n=>n.type==="submit"&&!n.disabled));
  filled.find(n=>n.onSubmit).onSubmit({preventDefault(){}});
  await tick();
  assert.deepEqual(calls,[[base,"test0011",false]]);
  slots.length=0;
  render("settings");await tick();
  const settings=render("settings");
  assert(settings.some(n=>n.className==="settings-version" && n.children==="Vyn Agent v"+require("../src-tauri/tauri.conf.json").version));
  assert(settings.some(n=>n.className==="settings-page"));
  assert(settings.some(n=>n.type==="h1" && n.children==="Settings"));
  assert(settings.some(n=>n.type==="h2" && n.children==="Projects"));
  assert(!settings.some(n=>n.role==="dialog"));
  assert.equal(settings.find(n=>n.id==="workspace-folder").value,base);
  assert(settings.some(n=>n.type==="submit"&&n.disabled));
  await settings.find(n=>n.className==="ghost" && n.onClick.name==="browse").onClick();
  render("settings").find(n=>n.onSubmit).onSubmit({preventDefault(){}});
  await tick();
  assert.equal(saved,"D:/custom");
  for(const dialog of ["newProject","create","resumeCreate"]){
    slots.length=0;
    render(dialog);await tick();
    const form=render(dialog);
    assert(!form.some(n=>n.id==="workspace-folder"));
    form.find(n=>n.autoFocus).onChange({target:{value:"test0011"}});
    const next=render(dialog);
    assert.equal(next.find(n=>n.type==="b").children,"D:/custom"+String.fromCharCode(92)+"test0011");
    next.find(n=>n.onSubmit).onSubmit({preventDefault(){}});
    await tick();
    assert.deepEqual(calls.at(-1),["D:/custom","test0011",dialog==="newProject"]);
  }
  slots.length=0;
  const open=render("workspace");
  assert.equal(open.find(n=>n.id==="workspace-folder").value,"");
  assert(open.some(n=>n.type==="submit"&&n.disabled));
  console.log("PASS Settings, all three project entry points, default value, name-only submit, empty existing-folder form");
})().catch(e=>{console.error(e);process.exitCode=1});
