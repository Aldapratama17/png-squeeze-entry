// Lossless PNG optimizer, using only Node built-ins.
import { readFileSync, writeFileSync, readdirSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { inflateSync, deflateSync, constants as Z } from 'node:zlib';
const W=1280,H=720,signature=Buffer.from([137,80,78,71,13,10,26,10]);
const crcTable=new Uint32Array(256);
for(let i=0;i<256;i++){let c=i;for(let j=0;j<8;j++)c=(c>>>1)^((c&1)?0xedb88320:0);crcTable[i]=c;}
function crc(b){let c=0xffffffff;for(const v of b)c=crcTable[(c^v)&255]^(c>>>8);return(c^0xffffffff)>>>0;}
function chunk(t,b){const r=Buffer.alloc(b.length+12);r.writeUInt32BE(b.length);r.write(t,4);r.set(b,8);r.writeUInt32BE(crc(r.subarray(4,-4)),r.length-4);return r;}
function png(f,z){const h=Buffer.alloc(13);h.writeUInt32BE(W);h.writeUInt32BE(H,4);h[8]=8;h[9]=f.ct;return Buffer.concat([signature,chunk('IHDR',h),...(f.plte?[chunk('PLTE',f.plte)]:[]),...(f.trns?[chunk('tRNS',f.trns)]:[]),chunk('IDAT',z),chunk('IEND',Buffer.alloc(0))]);}
function paeth(a,b,c){const x=b-c,y=a-c,ax=Math.abs(x),ay=Math.abs(y),az=Math.abs(x+y);return ax<=ay&&ax<=az?a:ay<=az?b:c;}
// Independent parser/unfilter/expander verifies the bytes that are actually written.
function decode(p,stored=false){
  if(!p.subarray(0,8).equals(signature))throw Error('signature');
  let h,plte,trns,ended=false,done=false;const ids=[];
  for(let a=8;a<p.length;){
    if(ended||a+12>p.length)throw Error('chunk boundary');
    const n=p.readUInt32BE(a),t=p.toString('ascii',a+4,a+8),b=p.subarray(a+8,a+8+n);
    if(a+n+12>p.length||crc(p.subarray(a+4,a+8+n))!==p.readUInt32BE(a+8+n))throw Error('CRC');
    if(!h&&t!=='IHDR')throw Error('first chunk');
    if(ids.length&&t!=='IDAT')done=true;
    if(t==='IHDR'){if(h||n!==13)throw Error('IHDR');h=b;}
    else if(t==='PLTE'){if(plte||ids.length||h[9]!==3||!n||n%3||n>768)throw Error('PLTE');plte=b;}
    else if(t==='tRNS'){if(trns||ids.length)throw Error('tRNS');trns=b;}
    else if(t==='IDAT'){if(done)throw Error('IDAT order');ids.push(b);}
    else if(t==='IEND'){if(n)throw Error('IEND');ended=true;}
    else throw Error('unknown chunk');a+=n+12;
  }
  const ct=h?.[9],bpp=({0:1,2:3,3:1,4:2,6:4})[ct];
  if(!ended||!ids.length||!bpp||h.readUInt32BE(0)!==W||h.readUInt32BE(4)!==H||h[8]!==8||h[10]||h[11]||h[12]||(stored&&ct!==6))throw Error('format');
  if(ct===3&&!plte)throw Error('missing palette');
  if(trns&&((ct===3&&trns.length>plte.length/3)||((ct===0||ct===2)&&(trns.length!==(ct===0?2:6)||trns.some((v,i)=>!(i&1)&&v)))||ct===4||ct===6))throw Error('transparency');
  const stride=W*bpp,raw=inflateSync(Buffer.concat(ids),{maxOutputLength:H*(stride+1)+1});
  if(raw.length!==H*(stride+1))throw Error('inflated length');const s=Buffer.alloc(H*stride);
  for(let y=0;y<H;y++){
    const t=raw[y*(stride+1)],o=y*stride,r=y*(stride+1)+1;if(t>4||(stored&&t!==0))throw Error('filter');
    for(let x=0;x<stride;x++){const a=x>=bpp?s[o+x-bpp]:0,b=y?s[o+x-stride]:0,c=y&&x>=bpp?s[o+x-stride-bpp]:0;s[o+x]=(raw[r+x]+(t===0?0:t===1?a:t===2?b:t===3?(a+b)>>1:paeth(a,b,c)))&255;}
  }
  if(ct===6)return s;
  const rgba=Buffer.alloc(W*H*4),key=trns?(ct===0?trns[1]:(trns[1]<<16)|(trns[3]<<8)|trns[5]):-1;
  for(let i=0,d=0;i<W*H;i++,d+=4){const k=i*bpp;
    if(ct===3){const e=s[i];if(e>=plte.length/3)throw Error('palette index');rgba[d]=plte[e*3];rgba[d+1]=plte[e*3+1];rgba[d+2]=plte[e*3+2];rgba[d+3]=trns&&e<trns.length?trns[e]:255;}
    else if(ct===0||ct===4){rgba[d]=rgba[d+1]=rgba[d+2]=s[k];rgba[d+3]=ct===4?s[k+1]:s[k]===key?0:255;}
    else{rgba[d]=s[k];rgba[d+1]=s[k+1];rgba[d+2]=s[k+2];rgba[d+3]=((s[k]<<16)|(s[k+1]<<8)|s[k+2])===key?0:255;}
  }return rgba;
}
function forms(rgba){
  let grey=true,opaque=true,key=-1,keyOK=true,many=false;const counts=new Map();
  for(let i=0;i<rgba.length;i+=4){const r=rgba[i],g=rgba[i+1],b=rgba[i+2],a=rgba[i+3],rgb=(r<<16)|(g<<8)|b,word=rgba.readUInt32LE(i);
    grey&&=r===g&&g===b;opaque&&=a===255;
    if(a!==255){if(a!==0||(key!==-1&&key!==rgb))keyOK=false;key=rgb;}
    if(!many){counts.set(word,(counts.get(word)||0)+1);if(counts.size>256)many=true;}
  }
  if(keyOK&&key!==-1)for(let i=0;i<rgba.length;i+=4)if(rgba[i+3]===255&&((rgba[i]<<16)|(rgba[i+1]<<8)|rgba[i+2])===key){keyOK=false;break;}
  const out=[];
  if(!many){
    const colors=[...counts].map(([word,count])=>({word,count,r:word&255,g:(word>>>8)&255,b:(word>>>16)&255,a:word>>>24}));
    for(const order of ['count','luma','first']){
      const entries=colors.slice();entries.sort((a,b)=>(a.a===255)-(b.a===255)||(a.a!==255?a.a-b.a:0)||(order==='count'?b.count-a.count:order==='luma'?299*(a.r-b.r)+587*(a.g-b.g)+114*(a.b-b.b):0));
      const map=new Map(entries.map((c,i)=>[c.word,i])),s=Buffer.alloc(W*H),p=Buffer.alloc(entries.length*3);let nt=0;
      entries.forEach((c,i)=>{p[i*3]=c.r;p[i*3+1]=c.g;p[i*3+2]=c.b;if(c.a!==255)nt=i+1;});
      for(let i=0;i<s.length;i++)s[i]=map.get(rgba.readUInt32LE(i*4));
      out.push({ct:3,bpp:1,s,plte:p,trns:nt?Buffer.from(entries.slice(0,nt).map(c=>c.a)):null,name:'palette-'+order});
    }
  }
  if(many||grey){
    const ct=grey?(opaque||keyOK&&key!==-1?0:4):(opaque||keyOK&&key!==-1?2:6),bpp=({0:1,2:3,4:2,6:4})[ct],s=ct===6?rgba:Buffer.alloc(W*H*bpp);
    if(ct!==6)for(let i=0,j=0;i<rgba.length;i+=4){s[j++]=rgba[i];if(ct===2){s[j++]=rgba[i+1];s[j++]=rgba[i+2];}else if(ct===4)s[j++]=rgba[i+3];}
    const trns=!opaque&&keyOK&&key!==-1?(ct===0?Buffer.from([0,key&255]):Buffer.from([0,key>>>16,0,(key>>>8)&255,0,key&255])):null;
    out.push({ct,bpp,s,plte:null,trns,name:'channels-'+ct});
  }return out;
}
function filterRows(f){
  const stride=W*f.bpp,n=H*(stride+1),fixed=Array.from({length:5},()=>Buffer.allocUnsafe(n));
  const sum=Buffer.allocUnsafe(n),pairs=Buffer.allocUnsafe(n),entropy=Buffer.allocUnsafe(n),seen=new Int32Array(65536);let stamp=0;
  for(let y=0;y<H;y++){
    const o=y*stride,r=y*(stride+1);let bestS=Infinity,bestP=Infinity,bestE=Infinity,ts=0,tp=0,te=0;
    for(let t=0;t<5;t++){
      const dest=fixed[t];dest[r]=t;let ss=0,pp=0;const hist=new Uint32Array(256);stamp++;
      for(let x=0;x<stride;x++){
        const a=x>=f.bpp?f.s[o+x-f.bpp]:0,b=y?f.s[o+x-stride]:0,c=y&&x>=f.bpp?f.s[o+x-stride-f.bpp]:0,v=(f.s[o+x]-(t===0?0:t===1?a:t===2?b:t===3?(a+b)>>1:paeth(a,b,c)))&255;
        dest[r+1+x]=v;ss+=Math.min(v,256-v);hist[v]++;
        if(x){const pair=(dest[r+x]<<8)|v;if(seen[pair]!==stamp){seen[pair]=stamp;pp++;}}
      }
      let ee=0;for(const c of hist)if(c)ee-=c*Math.log2(c/stride);
      if(ss<bestS){bestS=ss;ts=t;}if(pp<bestP){bestP=pp;tp=t;}if(ee<bestE){bestE=ee;te=t;}
    }
    sum.set(fixed[ts].subarray(r,r+stride+1),r);pairs.set(fixed[tp].subarray(r,r+stride+1),r);entropy.set(fixed[te].subarray(r,r+stride+1),r);
  }return{fixed,variants:[...fixed.map((raw,i)=>({raw,name:String(i)})),{raw:sum,name:'sum'},{raw:pairs,name:'pairs'},{raw:entropy,name:'entropy'}]};
}
function brute(f,fixed,level){
  const stride=W*f.bpp+1,out=Buffer.allocUnsafe(H*stride);
  for(let y=0;y<H;y++){
    const o=y*stride,dict=out.subarray(Math.max(0,o-32768),o);let best=Infinity,bt=0;
    for(let t=0;t<5;t++){const z=deflateSync(fixed[t].subarray(o,o+stride),{level,memLevel:9,...(o?{dictionary:dict}:{})});if(z.length<best){best=z.length;bt=t;}}
    out.set(fixed[bt].subarray(o,o+stride),o);
  }return out;
}
function optimize(rgba){
  let best=null;const shortlist=[];
  function trial(f,raw,name,opts){const z=deflateSync(raw,opts),size=z.length+(f.plte?f.plte.length+12:0)+(f.trns?f.trns.length+12:0);if(!best||size<best.size)best={f,raw,name,z,size};return{f,raw,name,z,size};}
  for(const f of forms(rgba)){
    const{fixed,variants}=filterRows(f);
    if(f.ct!==3||f.name==='palette-luma')variants.push({raw:brute(f,fixed,4),name:'brute4'});
    for(const{raw,name}of variants)shortlist.push(trial(f,raw,name,{level:6}));
  }
  shortlist.sort((a,b)=>a.size-b.size);
  for(const c of shortlist.slice(0,3)){
    for(const strategy of[Z.Z_DEFAULT_STRATEGY,Z.Z_FILTERED,Z.Z_HUFFMAN_ONLY,Z.Z_RLE,Z.Z_FIXED])trial(c.f,c.raw,c.name,{level:9,strategy});
    for(const windowBits of[13,14,15])trial(c.f,c.raw,c.name,{level:9,windowBits,memLevel:9});
  }return best;
}
const input=process.env.MAKEFUN_INPUT_DIR??'/input',output=process.env.MAKEFUN_OUTPUT_DIR??'/output';
for(const id of readdirSync(input).sort()){
  let original;try{original=readFileSync(join(input,id,'image.png'));}catch{continue;}
  const start=performance.now(),rgba=decode(original,true),best=optimize(rgba);let result=png(best.f,best.z);
  try{if(!decode(result).equals(rgba))throw Error('pixel mismatch');}catch(err){console.error(id,'verification failed',String(err));result=original;}
  mkdirSync(join(output,id),{recursive:true});const target=join(output,id,'image.png');writeFileSync(target,result);
  if(!decode(readFileSync(target)).equals(rgba)){writeFileSync(target,original);throw Error('disk verification');}
  console.log(id,result.length,best.f.name,best.name,((performance.now()-start)/1000).toFixed(3)+'s');
}
