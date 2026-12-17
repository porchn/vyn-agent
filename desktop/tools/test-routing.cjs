const {buildSync}=require("esbuild");
const assert=require("node:assert/strict");
const mod={exports:{}};
new Function("module",buildSync({entryPoints:["src/lib/routing.ts"],bundle:true,format:"cjs",write:false}).outputFiles[0].text)(mod);
const {routeModel,routes}=mod.exports;
const models=routes.map(id=>({id,tools:true}));
const settings={model:"default",mode:"research",routes:Object.fromEntries(routes.map(k=>[k,k]))};
const tasks=[
 ["วางแผนพัฒนาระบบ","planning"],["ออกแบบระบบร้านค้า","planning"],["Design a system","planning"],
 ["เขียนโค้ด","coding"],["แก้บั๊ก","coding"],["debug this","coding"],
 ["research AI","research"],["หาข้อมูลราคา","research"],["https://example.org","research"],
 ["สวัสดี","general"],["แปลบทความ","general"],["Hello","general"]
];
for(const [task,name] of tasks)assert.equal(routeModel(task,settings,models,true),name);
assert.equal(routeModel("debug",settings,models,false),"general");
assert.equal(routeModel("debug",settings,[],true),"default");
assert.equal(routeModel("debug",settings,[{id:"coding",tools:false}],true),"default");
assert.equal(routeModel("debug",{...settings,planMode:true},models,true),"planning");
assert.equal(routeModel("debug",{...settings,routes:{}},models,true),"default");
console.log("PASS 12 routing examples and 5 scope, planning and fallback checks");
