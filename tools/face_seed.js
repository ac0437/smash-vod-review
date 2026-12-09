const fs=require('fs');
eval(fs.readFileSync('port/face.js','utf8')+';globalThis.F={faceFeat,faceDist,faceMedian};');
const crops=JSON.parse(fs.readFileSync('port/face_crops.json'));
const groups={};
for(const c of crops){const k=c.name+'|'+c.clip+'|'+c.side;(groups[k]=groups[k]||[]).push(F.faceFeat(Uint8ClampedArray.from(c.px),c.w,c.h))}
const meds=Object.entries(groups).map(([k,l])=>({k,f:F.faceMedian(l)}));
for(const a of meds)console.log(a.k.padEnd(30),meds.map(b=>F.faceDist(a.f,b.f).toFixed(2)).join(' '));
// per-frame spread (single frames vs own median)
for(const [k,l] of Object.entries(groups)){const m=meds.find(x=>x.k===k).f;console.log('single-frame vs median',k,Math.max(...l.map(f=>F.faceDist(f,m))).toFixed(2))}
// seeds: one per character per side (both sides kept, portraits sit on different backgrounds)
const seeds=meds.map(m=>({name:m.k.split('|')[0],f:m.f.map(x=>+x.toFixed(3)),seed:true}));
fs.writeFileSync('port/face_seeds.json',JSON.stringify(seeds));
