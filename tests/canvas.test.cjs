const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const app = fs.readFileSync(require('node:path').join(__dirname, '../dist/app.js'), 'utf8');
const code = app.slice(app.indexOf('function canvas(id)'),app.indexOf('function lowerFrame(t)'));
let width=390, height=280, calls=0;
const ctx={setTransform(){},clearRect(){calls++}};
const c={width:390,height:280,dataset:{height:280},getBoundingClientRect:()=>({height}),getContext:()=>ctx};
const sandbox={$:id=>id==='timeline'?{clientWidth:width}:c,devicePixelRatio:3};
const canvas=vm.runInNewContext(code+'\ncanvas',sandbox);
for(let i=0;i<30;i++){const r=canvas('roll');assert.equal(r.h,280);assert.equal(c.height,560);assert.equal(c.width,780)}
// Very wide zoomed timeline is capped at a predictable backing width.
width=10000;
for(let i=0;i<5;i++){canvas('roll');assert.equal(c.width,8192);assert.equal(c.height,Math.round(height*8192/width));}
height=300; width=800; canvas('roll');assert.equal(c.height,600);assert.equal(c.width,1600);
assert.equal(calls,36);
console.log('PASS: 36 HiDPI redraws, wide timeline and mobile/desktop resize.');
