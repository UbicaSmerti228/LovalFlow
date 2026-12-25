const assert=require('node:assert/strict');
const VC=require('../dist/voices.js');
assert.equal(VC.models.length,6);
assert.equal(VC.filter('гуми')[0].id,'gumi');
assert.equal(VC.filter('flower','commercial','ja')[0].id,'flower');
assert.deepEqual(VC.filter('','free','ru').map(x=>x.id),['chiaki','awata','nishiren']);
assert.equal(VC.filter('','commercial','ru').length,0);
assert.equal(VC.filter('unknown unknown').length,0);
assert.equal(new Set(VC.models.map(x=>x.id)).size,VC.models.length);
for(const v of VC.models){assert.equal(new URL(v.url).protocol,'https:');if(v.repo)assert.equal(new URL(v.repo).protocol,'https:')}
console.log('PASS: 6 models, Russian aliases, search, license/language filters, verified link formats.');
