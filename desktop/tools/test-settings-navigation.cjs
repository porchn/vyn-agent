const {buildSync}=require("esbuild");
const assert=require("node:assert/strict");
const bundle=buildSync({entryPoints:["src/App.tsx"],external:["react","react/jsx-runtime","./components/*","./store"],bundle:true,platform:"node",format:"cjs",jsx:"automatic",write:false});
const state={loaded:true,currentSessionId:"one",dialog:null,entries:[]};
const store={sessionWorkspaceId:()=>"ws-default",currentWorkspace:()=>null,getSnapshot:()=>state};
const slots=[];
let cursor;
const hooks={
  useState(value){
    const n=cursor++;
    if(!(n in slots)) slots[n]=typeof value==="function"?value():value;
    return [slots[n],v=>slots[n]=typeof v==="function"?v(slots[n]):v];
  },
  useRef:current=>({current}),useEffect(){},useSyncExternalStore:(_,get)=>get()
};
global.localStorage={getItem:()=>null};
const jsx=(type,props)=>({type,...props});
const mod={exports:{}};
new Function("module","require",bundle.outputFiles[0].text)(mod,id=>({"react":hooks,"react/jsx-runtime":{jsx,jsxs:jsx,Fragment:"fragment"},"./store":{store}})[id]??id);
function render(){
  cursor=0;
  const nodes=[];
  function walk(n){if(Array.isArray(n))return n.forEach(walk);if(!n||typeof n!=="object")return;nodes.push(n);walk(n.children)}
  walk(mod.exports.default());
  return nodes;
}
const composer=()=>render().find(n=>n.type==="./components/InputBar");
composer().setDraft("unsent text");
state.dialog="settings";
assert(!composer());
assert.equal(render().filter(n=>n.type==="./components/WorkspaceDialog").length,1);
state.dialog=null;
assert.equal(composer().draft,"unsent text");
state.currentSessionId="two";
assert.equal(composer().draft,"");
console.log("PASS Settings replaces the chat area and retains the original session draft");
