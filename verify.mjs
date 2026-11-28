// Run with: node verify.mjs /path/to/kit
// The contest decoder is an independent oracle; it is never a runtime dependency.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { deflateSync, inflateSync } from 'node:zlib';
import assert from 'node:assert/strict';
process.env.PNG_SQUEEZE_LIBRARY='1';
const {decode,forms,png,filterRows,optimal}=await import('./main.ts');
const kit=resolve(process.argv[2]??'/root/makefun/png-squeeze');
const {decodePng}=await import(`${kit}/program/scorer/checker/png.mjs`);
const {points}=await import(`${kit}/program/scorer/checker/check.mjs`);
const fixtures=[
  // 185 colors keep this fixture within the oracle's 8-bit-only palette API.
  ['palette alpha and hidden RGB',i=>[i%37*5,i%37*3,i%37*7,[0,37,128,254,255][i%5]]],
  ['grey transparency key',i=>{const g=i%256;return[g,g,g,g===17?0:255];}],
  ['grey partial alpha',i=>{const g=i%256;return[g,g,g,(i>>>8)%256];}],
  ['RGB transparency key',i=>i%7===0?[13,19,23,0]:[i%256,(i>>>8)%256,97,255]],
  ['RGBA transparent RGB collision',i=>[i%256,(i>>>8)%256,97,i%3?255:0]],
];
for(const [name,pixel] of fixtures){
  const rgba=Buffer.alloc(1280*720*4);
  for(let i=0;i<1280*720;i++)rgba.set(pixel(i),i*4);
  const raw=Buffer.alloc(720*(1280*4+1));
  for(let y=0;y<720;y++)raw.set(rgba.subarray(y*5120,(y+1)*5120),y*5121+1);
  const source=png({ct:6},deflateSync(raw,{level:0}));
  assert(decode(source,true).equals(rgba));
  const candidates=forms(rgba);
  for(const f of candidates){
    const {variants}=filterRows(f);
    for(const {raw,name:filter} of variants){
      const encoded=png(f,deflateSync(raw,{level:1}));
      const check=decodePng(encoded,{width:1280,height:720});
      assert(check.ok,`${name}, ${f.name}, ${filter}: ${check.why}`);
      assert(Buffer.from(check.rgba).equals(rgba));
      assert(decode(encoded).equals(rgba));
    }
  }
  console.log('Exact:',name,candidates.map(f=>f.name).join(', '));
}
// The contest oracle rejects sub-byte palettes; independently compare their
// decoded RGBA samples with known fixtures using the entry's packed decoder.
for(const count of [2,4,16]){
  const rgba=Buffer.alloc(1280*720*4);
  for(let i=0;i<1280*720;i++){const k=i%count;rgba.set([k*11,k*5,k*13,k%2?255:0],i*4);}
  for(const f of forms(rgba))for(const {raw} of filterRows(f).variants){
    assert(f.depth<8);assert(decode(png(f,deflateSync(raw,{level:1}))).equals(rgba));
  }
  console.log('Exact: packed palette',count,'colors');
}
// Grow and shrink the shared scratch buffers, cross window/block boundaries,
// and retain three-byte matches when the fourth byte differs.
for(const raw of [Buffer.from('abcabcabcabc'.repeat(100)),Buffer.alloc(70000),Buffer.from(Array.from({length:70000},(_,i)=>(i*37+(i>>>7))&255)),Buffer.from('abcXabcYabcZ'),Buffer.from([1,2,3]),Buffer.from([7])]){
  for(const blockSize of [raw.length,1024]){
    const z=optimal(raw,blockSize);assert(inflateSync(z).equals(raw));assert(z.equals(optimal(raw,blockSize)));
  }
}
const manifest=JSON.parse(readFileSync(`${kit}/practice/reference/manifest.json`));let total=0;
for(const {id,key} of manifest.instances){
  const answer=readFileSync(`out/${id}/image.png`),reference=readFileSync(`${kit}/practice/reference/${id}/image.png`);
  const score=points({'image.png':readFileSync(`practice/input/${id}/image.png`)},key,{'image.png':answer});
  assert(score.valid&&score.points>0,JSON.stringify(score));
  const decoded=decodePng(answer);assert(Buffer.from(decoded.rgba).equals(Buffer.from(decodePng(readFileSync(`practice/input/${id}/image.png`)).rgba)));
  assert(answer.length<reference.length);total+=score.points;
  console.log(`${id}: ${answer.length} bytes; reference ${reference.length}; beat YES; score ${score.points.toFixed(2)}`);
}
console.log('Mean score:',(total/8).toFixed(2));
