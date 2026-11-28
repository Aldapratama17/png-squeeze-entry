// Lossless PNG optimizer, using only Node built-ins.
import { readFileSync, writeFileSync, readdirSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { inflateSync, deflateSync, constants as Z } from 'node:zlib';
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
const W=1280,H=720,signature=Buffer.from([137,80,78,71,13,10,26,10]);
const crcTable=new Uint32Array(256);
for(let i=0;i<256;i++){let c=i;for(let j=0;j<8;j++)c=(c>>>1)^((c&1)?0xedb88320:0);crcTable[i]=c;}
function crc(b){let c=0xffffffff;for(const v of b)c=crcTable[(c^v)&255]^(c>>>8);return(c^0xffffffff)>>>0;}
function chunk(t,b){const r=Buffer.alloc(b.length+12);r.writeUInt32BE(b.length);r.write(t,4);r.set(b,8);r.writeUInt32BE(crc(r.subarray(4,-4)),r.length-4);return r;}
function png(f,z){const h=Buffer.alloc(13);h.writeUInt32BE(W);h.writeUInt32BE(H,4);h[8]=f.depth??8;h[9]=f.ct;return Buffer.concat([signature,chunk('IHDR',h),...(f.plte?[chunk('PLTE',f.plte)]:[]),...(f.trns?[chunk('tRNS',f.trns)]:[]),chunk('IDAT',z),chunk('IEND',Buffer.alloc(0))]);}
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
  const ct=h?.[9],depth=h?.[8],bpp=({0:1,2:3,3:1,4:2,6:4})[ct];
  if(!ended||!ids.length||!bpp||h.readUInt32BE(0)!==W||h.readUInt32BE(4)!==H||(ct===3?![1,2,4,8].includes(depth):depth!==8)||h[10]||h[11]||h[12]||(stored&&ct!==6))throw Error('format');
  if(ct===3&&!plte)throw Error('missing palette');
  if(trns&&((ct===3&&trns.length>plte.length/3)||((ct===0||ct===2)&&(trns.length!==(ct===0?2:6)||trns.some((v,i)=>!(i&1)&&v)))||ct===4||ct===6))throw Error('transparency');
  const stride=ct===3?Math.ceil(W*depth/8):W*bpp,raw=inflateSync(Buffer.concat(ids),{maxOutputLength:H*(stride+1)+1});
  if(raw.length!==H*(stride+1))throw Error('inflated length');const s=Buffer.alloc(H*stride);
  for(let y=0;y<H;y++){
    const t=raw[y*(stride+1)],o=y*stride,r=y*(stride+1)+1;if(t>4||(stored&&t!==0))throw Error('filter');
    for(let x=0;x<stride;x++){const a=x>=bpp?s[o+x-bpp]:0,b=y?s[o+x-stride]:0,c=y&&x>=bpp?s[o+x-stride-bpp]:0;s[o+x]=(raw[r+x]+(t===0?0:t===1?a:t===2?b:t===3?(a+b)>>1:paeth(a,b,c)))&255;}
  }
  if(ct===6)return s;
  const rgba=Buffer.alloc(W*H*4),key=trns?(ct===0?trns[1]:(trns[1]<<16)|(trns[3]<<8)|trns[5]):-1;
  for(let i=0,d=0;i<W*H;i++,d+=4){const k=i*bpp;
    if(ct===3){const bit=i*depth,e=(s[Math.floor(bit/8)]>>(8-depth-bit%8))&((1<<depth)-1);if(e>=plte.length/3)throw Error('palette index');rgba[d]=plte[e*3];rgba[d+1]=plte[e*3+1];rgba[d+2]=plte[e*3+2];rgba[d+3]=trns&&e<trns.length?trns[e]:255;}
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
    for(const order of (grey?['count','first','alpha-luma']:['count','luma','first','alpha-luma'])){
      const entries=colors.slice();entries.sort((a,b)=>order==='alpha-luma'?
        (a.a===255?16:a.a>>>4)-(b.a===255?16:b.a>>>4)||299*(a.r-b.r)+587*(a.g-b.g)+114*(a.b-b.b)||b.count-a.count:
        (a.a===255)-(b.a===255)||(a.a!==255?a.a-b.a:0)||(order==='count'?b.count-a.count:order==='luma'?299*(a.r-b.r)+587*(a.g-b.g)+114*(a.b-b.b):0));
      const depth=entries.length<=2?1:entries.length<=4?2:entries.length<=16?4:8,stride=Math.ceil(W*depth/8),map=new Map(entries.map((c,i)=>[c.word,i])),s=Buffer.alloc(H*stride),p=Buffer.alloc(entries.length*3);let nt=0;
      entries.forEach((c,i)=>{p[i*3]=c.r;p[i*3+1]=c.g;p[i*3+2]=c.b;if(c.a!==255)nt=i+1;});
      for(let i=0;i<W*H;i++){const x=i%W,y=Math.floor(i/W),v=map.get(rgba.readUInt32LE(i*4)),bit=x*depth;s[y*stride+(bit>>3)]|=v<<(8-depth-(bit&7));}
      out.push({ct:3,bpp:1,stride,depth,s,plte:p,trns:nt?Buffer.from(entries.slice(0,nt).map(c=>c.a)):null,name:'palette-'+order,screenOnly:grey});
    }
  }
  if(many||grey){
    const ct=grey?(opaque||keyOK&&key!==-1?0:4):(opaque||keyOK&&key!==-1?2:6),bpp=({0:1,2:3,4:2,6:4})[ct],s=ct===6?rgba:Buffer.alloc(W*H*bpp);
    if(ct!==6)for(let i=0,j=0;i<rgba.length;i+=4){s[j++]=rgba[i];if(ct===2){s[j++]=rgba[i+1];s[j++]=rgba[i+2];}else if(ct===4)s[j++]=rgba[i+3];}
    const trns=!opaque&&keyOK&&key!==-1?(ct===0?Buffer.from([0,key&255]):Buffer.from([0,key>>>16,0,(key>>>8)&255,0,key&255])):null;
    out.push({ct,bpp,s,plte:null,trns,name:'channels-'+ct});
  }
  // Keep the original alpha samples available for weighted filtering, including
  // packed palette bytes and transparent-key channel representations.
  if(!opaque)for(const f of out)f.rgba=rgba;
  return out.filter((f,i)=>!out.slice(0,i).some(p=>p.ct===f.ct&&p.depth===f.depth&&p.s.equals(f.s)&&
    (p.plte===f.plte||p.plte&&f.plte&&p.plte.equals(f.plte))&&(p.trns===f.trns||p.trns&&f.trns&&p.trns.equals(f.trns))));
}
function filterRows(f){
  const stride=f.stride??W*f.bpp,n=H*(stride+1),fixed=Array.from({length:5},()=>Buffer.allocUnsafe(n));
  const sum=Buffer.allocUnsafe(n),pairs=Buffer.allocUnsafe(n),entropy=Buffer.allocUnsafe(n),alpha=Buffer.allocUnsafe(n),neighbours=Buffer.allocUnsafe(n),seen=new Int32Array(65536),alphaWeights=new Uint8Array(stride),neighbourWeights=new Uint8Array(stride),hist=new Uint32Array(256);let stamp=0;
  for(let y=0;y<H;y++){
    const o=y*stride,r=y*(stride+1);let bestS=Infinity,bestP=Infinity,bestE=Infinity,bestA=Infinity,bestN=Infinity,ts=0,tp=0,te=0,ta=0,tn=0;
    for(let x=0;x<stride;x++){
      const pixel=y*W+(f.ct===3?Math.floor(x*8/f.depth):Math.floor(x/f.bpp)),v=f.s[o+x],transparent=f.rgba?.[pixel*4+3]===0;
      alphaWeights[x]=transparent?2:1;
      neighbourWeights[x]=transparent||x>=f.bpp&&v===f.s[o+x-f.bpp]||y&&v===f.s[o+x-stride]?2:1;
    }
    for(let t=0;t<5;t++){
      const dest=fixed[t];dest[r]=t;let ss=0,pp=0,aa=0,nn=0;hist.fill(0);stamp++;
      for(let x=0;x<stride;x++){
        const a=x>=f.bpp?f.s[o+x-f.bpp]:0,b=y?f.s[o+x-stride]:0,c=y&&x>=f.bpp?f.s[o+x-stride-f.bpp]:0,v=(f.s[o+x]-(t===0?0:t===1?a:t===2?b:t===3?(a+b)>>1:paeth(a,b,c)))&255;
        dest[r+1+x]=v;const magnitude=Math.min(v,256-v);ss+=magnitude;aa+=magnitude*alphaWeights[x];nn+=magnitude*neighbourWeights[x];hist[v]++;
        if(x){const pair=(dest[r+x]<<8)|v;if(seen[pair]!==stamp){seen[pair]=stamp;pp++;}}
      }
      let ee=0;for(const c of hist)if(c)ee-=c*Math.log2(c/stride);
      if(ss<bestS){bestS=ss;ts=t;}if(pp<bestP){bestP=pp;tp=t;}if(ee<bestE){bestE=ee;te=t;}
      if(aa<bestA){bestA=aa;ta=t;}if(nn<bestN){bestN=nn;tn=t;}
    }
    sum.set(fixed[ts].subarray(r,r+stride+1),r);pairs.set(fixed[tp].subarray(r,r+stride+1),r);entropy.set(fixed[te].subarray(r,r+stride+1),r);
    alpha.set(fixed[ta].subarray(r,r+stride+1),r);neighbours.set(fixed[tn].subarray(r,r+stride+1),r);
  }return{fixed,variants:[...fixed.map((raw,i)=>({raw,name:String(i)})),{raw:sum,name:'sum'},{raw:pairs,name:'pairs'},{raw:entropy,name:'entropy'},{raw:alpha,name:'sum-alpha'},{raw:neighbours,name:'sum-neighbours'}]};
}
function brute(f,fixed,level){
  const stride=(f.stride??W*f.bpp)+1,out=Buffer.allocUnsafe(H*stride);
  for(let y=0;y<H;y++){
    const o=y*stride,dict=out.subarray(Math.max(0,o-32768),o);let best=Infinity,bt=0;
    for(let t=0;t<5;t++){const z=deflateSync(fixed[t].subarray(o,o+stride),{level,memLevel:9,...(o?{dictionary:dict}:{})});if(z.length<best){best=z.length;bt=t;}}
    out.set(fixed[bt].subarray(o,o+stride),o);
  }return out;
}
// Length-limited canonical Huffman codes and a bounded shortest-path deflater.
const LB=[3,4,5,6,7,8,9,10,11,13,15,17,19,23,27,31,35,43,51,59,67,83,99,115,131,163,195,227,258];
const LE=[0,0,0,0,0,0,0,0,1,1,1,1,2,2,2,2,3,3,3,3,4,4,4,4,5,5,5,5,0];
const DB=[1,2,3,4,5,7,9,13,17,25,33,49,65,97,129,193,257,385,513,769,1025,1537,2049,3073,4097,6145,8193,12289,16385,24577];
const DE=[0,0,0,0,1,1,2,2,3,3,4,4,5,5,6,6,7,7,8,8,9,9,10,10,11,11,12,12,13,13];
const LC=new Uint8Array(259),DC=new Uint8Array(32769);
for(let k=0;k<LB.length;k++)for(let i=LB[k];i<=(k===28?258:LB[k+1]-1);i++)LC[i]=k;
for(let k=0;k<DB.length;k++)for(let i=DB[k];i<=(k===29?32768:DB[k+1]-1);i++)DC[i]=k;
function tree(freq,max=15){
  const active=[];for(let i=0;i<freq.length;i++)if(freq[i])active.push(i);
  if(active.length<2)for(let i=0;active.length<2;i++)if(!active.includes(i))active.push(i);
  const leaves=active.map(s=>({w:freq[s]||1,s})).sort((a,b)=>a.w-b.w||a.s-b.s),limit=2*leaves.length-2;
  let list=leaves;
  for(let level=1;level<max;level++){
    const packages=[];for(let i=0;i+1<list.length;i+=2)packages.push({w:list[i].w+list[i+1].w,a:list[i],b:list[i+1]});
    const next=[];let i=0,j=0;while(next.length<limit&&(i<leaves.length||j<packages.length)){
      if(j>=packages.length||i<leaves.length&&leaves[i].w<=packages[j].w)next.push(leaves[i++]);else next.push(packages[j++]);
    }list=next;
  }
  const lengths=new Uint8Array(freq.length);function assign(n){if(n.s!==undefined)lengths[n.s]++;else{assign(n.a);assign(n.b);}}
  for(let i=0;i<limit;i++)assign(list[i]);
  const counts=new Int32Array(max+1);for(const n of lengths)if(n)counts[n]++;
  const codes=new Uint16Array(freq.length),next=new Uint16Array(max+1);let c=0;
  for(let b=1;b<=max;b++){c=(c+counts[b-1])*2;next[b]=c;}
  for(let i=0;i<freq.length;i++){let n=lengths[i],v=next[n]++,r=0;for(let j=0;j<n;j++){r=(r<<1)|(v&1);v>>>=1;}codes[i]=r;}
  return{lengths,codes};
}
// Sequential parses share scratch storage; only the active prefix is reset.
const optimalWork={head:new Int32Array(65536),prev:new Int32Array(32768),matches:new Uint32Array(0),counts:new Uint8Array(0),choices:new Uint16Array(0),distances:new Uint16Array(0),cost:new Float64Array(0)};
function optimal(raw,blockSize=raw.length){
  const N=raw.length,passes=3,w=optimalWork;
  if(w.counts.length<N){w.matches=new Uint32Array(N*6);w.counts=new Uint8Array(N);}
  const capacity=Math.min(N,blockSize);
  if(w.choices.length<capacity){w.choices=new Uint16Array(capacity);w.distances=new Uint16Array(capacity);w.cost=new Float64Array(capacity+1);}
  const {head,prev,matches,counts}=w,view=new DataView(raw.buffer,raw.byteOffset,N);
  head.fill(-1);prev.fill(-1);matches.fill(0,0,N*6);counts.fill(0,0,N);
  const lengths=new Uint16Array(29),distances=new Uint16Array(29);
  for(let i=0;i<N-2;i++){
    const hash=((raw[i]*251+raw[i+1])*251+raw[i+2])&65535;let p=head[hash],best=2,dist=0,steps=i<200000?128:24;const limit=Math.min(258,N-i),prefix=raw[i]|raw[i+1]<<8|raw[i+2]<<16|raw[i+3]<<24;
    // Chains run nearest-first. A newly reached class therefore has its
    // smallest distance; retain that endpoint as well as the longest match.
    const preceding=i?matches[(i-1)*6]:0;
    const previousDistance=preceding&65535;
    if(previousDistance&&p===i-previousDistance&&(preceding>>>16)>3){
      let length=Math.min(limit,(preceding>>>16)-1);
      while(length+4<=limit&&view.getUint32(p+length,true)===view.getUint32(i+length,true))length+=4;
      while(length<limit&&raw[i+length]===raw[p+length])length++;
      if(length===limit){matches[i*6]=(length<<16)|previousDistance;counts[i]=1;prev[i&32767]=head[hash];head[hash]=i;continue;}
    }
    if((preceding&65535)===1&&(preceding>>>16)>3){best=Math.min(limit,(preceding>>>16)-1);dist=1;while(best<limit&&raw[i+best]===raw[i+best-1])best++;
      for(let k=0;k<=LC[best];k++){lengths[k]=Math.min(best,k===28?258:LB[k+1]-1);distances[k]=1;}}
    while(best<limit&&p>=0&&i-p<=32768&&steps--){
      const word=view.getInt32(p,true);
      // Preserve useful three-byte matches when the fourth byte differs.
      if(raw[p+best]===raw[i+best]&&(word===prefix||best===2&&(word&0xffffff)===(prefix&0xffffff))){
        // Advancing a previous match preserves all but its first byte. This
        // avoids rescanning 258 bytes at every position in repeated rows.
        let l=i-p===(preceding&65535)?Math.max(3,Math.min(limit,(preceding>>>16)-1)):3;
        while(l+4<=limit&&view.getUint32(p+l,true)===view.getUint32(i+l,true))l+=4;
        while(l<limit&&raw[p+l]===raw[i+l])l++;
        if(l>best){for(let k=best<3?0:LC[best]+1;k<=LC[l];k++){lengths[k]=Math.min(l,k===28?258:LB[k+1]-1);distances[k]=i-p;}best=l;dist=i-p;if(l===limit)break;}
      }
      const q=prev[p&32767];if(q>=p)break;p=q;
    }
    if(best>2){
      const base=i*6,last=LC[best];let count=1,lastDistance=dist;matches[base]=(best<<16)|dist;
      // Same-distance shorter entries are dominated. Keep the five longest
      // distinct-distance class improvements, reserving one slot for length 3–8.
      for(let k=last;k>=0&&count<5;k--)if(distances[k]&&distances[k]!==lastDistance){matches[base+count++]=(lengths[k]<<16)|distances[k];lastDistance=distances[k];}
      let shortClass=Math.min(5,last);while(shortClass&&distances[shortClass]!==distances[0])shortClass--;
      const short=lengths[shortClass];
      // The nearest short candidate can coincide with a retained endpoint.
      if(short<(matches[base+count-1]>>>16))matches[base+count++]=(short<<16)|distances[0];
      counts[i]=count;
    }prev[i&32767]=head[hash];head[hash]=i;
  }
  const bytes=[];let bits=0,nb=0;
  function put(v,n){bits|=v<<nb;nb+=n;while(nb>=8){bytes.push(bits&255);bits>>>=8;nb-=8;}}
  function emit(t,s){put(t.codes[s],t.lengths[s]);}
  const co=[16,17,18,0,8,7,9,6,10,5,11,4,12,3,13,2,14,1,15];
  for(let start=0;start<N;start+=blockSize){
    const end=Math.min(N,start+blockSize),n=end-start,choices=w.choices,choiceDistances=w.distances,cost=w.cost;cost[n]=0;
    let lf=new Uint32Array(286),df=new Uint32Array(30);lf[256]=1;
    // Greedy frequencies seed a backwards shortest path over useful match lengths.
    for(let i=start;i<end;){const m=matches[i*6],l=Math.min(m>>>16,end-i);if(l>=3){lf[257+LC[l]]++;df[DC[m&65535]]++;i+=l;}else lf[raw[i++]]++;}
    let lt,dt;
    for(let pass=0;pass<passes;pass++){
      const oldLf=lf,oldDf=df;
      lt=tree(lf);dt=tree(df);const lc=Float64Array.from(lt.lengths,v=>v||12),dc=Uint8Array.from(DC,k=>(dt.lengths[k]||12)+DE[k]),lengthCost=Uint8Array.from(LC,k=>LE[k]+lc[257+k]);
      for(let j=n-1;j>=0;j--){const i=start+j,offset=i*6,count=counts[i],remaining=n-j;let best=lc[raw[i]]+cost[j+1],chosen=1,distance=0;
        // Candidate endpoints (including near-end lengths) and a literal are
        // all independent DP transitions, so lazy matches require no heuristic.
        for(let a=0;a<count;a++){
          const m=matches[offset+a],max=Math.min(m>>>16,remaining),dist=m&65535,base=dc[dist];
          if(max<3)continue;
          for(let l=Math.max(3,max-3);l<=max;l++){const c=base+lengthCost[l]+cost[j+l];if(c<best){best=c;chosen=l;distance=dist;}}
        }
        cost[j]=best;choices[j]=chosen;choiceDistances[j]=distance;
      }
      lf=new Uint32Array(286);df=new Uint32Array(30);lf[256]=1;
      for(let j=0;j<n;){const l=choices[j];if(l>=3){lf[257+LC[l]]++;df[DC[choiceDistances[j]]]++;}else lf[raw[start+j]]++;j+=l;}
      let same=true;for(let i=0;i<lf.length;i++)if(lf[i]!==oldLf[i]){same=false;break;}if(same)for(let i=0;i<df.length;i++)if(df[i]!==oldDf[i]){same=false;break;}if(same)break;
    }
    lt=tree(lf);dt=tree(df);let nl=286,nd=30;while(nl>257&&!lt.lengths[nl-1])nl--;while(nd>1&&!dt.lengths[nd-1])nd--;
    const lens=[...lt.lengths.subarray(0,nl),...dt.lengths.subarray(0,nd)],runs=[],cf=new Uint32Array(19);
    for(let i=0;i<lens.length;){const v=lens[i];let count=1;while(i+count<lens.length&&lens[i+count]===v)count++;i+=count;
      if(v===0){while(count>=11){const n=Math.min(138,count);runs.push([18,n-11,7]);cf[18]++;count-=n;}if(count>=3){runs.push([17,count-3,3]);cf[17]++;count=0;}}
      else{runs.push([v,0,0]);cf[v]++;count--;while(count>=3){const n=Math.min(6,count);runs.push([16,n-3,2]);cf[16]++;count-=n;}}
      while(count--){runs.push([v,0,0]);cf[v]++;}
    }
    const ct=tree(cf,7);let nc=19;while(nc>4&&!ct.lengths[co[nc-1]])nc--;
    put(end===N?1:0,1);put(2,2);put(nl-257,5);put(nd-1,5);put(nc-4,4);for(let i=0;i<nc;i++)put(ct.lengths[co[i]],3);
    for(const[s,v,n]of runs){emit(ct,s);put(v,n);}
    for(let j=0;j<n;){const l=choices[j],i=start+j;if(l>=3){const k=LC[l],dist=choiceDistances[j],d=DC[dist];emit(lt,257+k);put(l-LB[k],LE[k]);emit(dt,d);put(dist-DB[d],DE[d]);}else emit(lt,raw[i]);j+=l;}emit(lt,256);
  }
  if(nb)bytes.push(bits&255);let a=1,b=0;for(let i=0;i<N;){const end=Math.min(N,i+5552);for(;i<end;i++){a+=raw[i];b+=a;}a%=65521;b%=65521;}
  const tail=Buffer.alloc(4);tail.writeUInt32BE(((b<<16)|a)>>>0);return Buffer.concat([Buffer.from([0x78,0xda]),Buffer.from(bytes),tail]);
}
const runStarted=performance.now();
const scales={i001:13547,i002:55063,i003:107892,i004:110521,i005:18669,i006:185295,i007:64285,i008:26807};
function optimize(rgba,scale=0){
  const started=performance.now(),fs=forms(rgba),formsMs=performance.now()-started;let best=null;const formBest=new Map(),candidates=[],weighted=[];
  function trial(f,raw,name,opts){const z=deflateSync(raw,opts),size=z.length+(f.plte?f.plte.length+12:0)+(f.trns?f.trns.length+12:0),candidate={f,raw,name,z,size};if(!best||size<best.size)best=candidate;const previous=candidates.find(c=>c.f===f&&c.raw===raw);if(previous){if(size<previous.size)Object.assign(previous,candidate);}else candidates.push(candidate);return candidate;}
  function record(c){const prev=formBest.get(c.f);if(!prev||c.size<prev.size)formBest.set(c.f,c);}
  for(const f of fs){

    if(f.screenOnly){const stride=f.stride??W,raw=Buffer.alloc(H*(stride+1));for(let y=0;y<H;y++)raw.set(f.s.subarray(y*stride,(y+1)*stride),y*(stride+1)+1);record(trial(f,raw,'0',{level:6}));continue;}
    const{fixed,variants}=filterRows(f);
    for(const{raw,name}of variants){
      if(['1','2','3','4','sum-alpha','sum-neighbours'].includes(name))continue;
      // Equal rows are common (opaque alpha weights equal the existing sum).
      // Avoid spending the sweep twice on byte-identical filtered candidates.
      if(candidates.some(c=>c.f===f&&c.raw.equals(raw)))continue;
      const c=trial(f,raw,name,{level:6});if(name.startsWith('sum-'))weighted.push(c);else record(c);
    }
    const screened=formBest.get(f);
    if((f.ct===0||f.ct===6)&&screened.z.length>screened.raw.length*(f.ct===0?0.05:0.025))record(trial(f,brute(f,fixed,4),'brute4',{level:6}));
  }
  const filtered=performance.now();
  // Screen broadly once, then spend the expensive sweep on the global winner.
  for(const c of [...candidates].sort((a,b)=>a.size-b.size).slice(0,1)){

    for(const strategy of[Z.Z_DEFAULT_STRATEGY,Z.Z_FILTERED])trial(c.f,c.raw,c.name,{level:9,strategy,memLevel:9});
    trial(c.f,c.raw,c.name,{level:9,memLevel:5});
  }
  const swept=performance.now();
  if(!candidates.length){const f0=fs[0];const {fixed}=f0.screenOnly?{fixed:null}:filterRows(f0);const raw=f0.screenOnly?(()=>{const st=f0.stride??W,rb=Buffer.alloc(H*(st+1));for(let y=0;y<H;y++)rb.set(f0.s.subarray(y*st,(y+1)*st),y*(st+1)+1);return rb;})():Buffer.from(fixed);trial(f0,raw,'fallback',{level:6});}
  candidates.sort((a,b)=>a.size-b.size);
  // Very sparse streams already favor zlib's block and run decisions. Spend
  // custom work on the denser streams where a new parse can repay its cost.
  const count=best.size+57<=0.60*scale||best.z.length<=Math.max(30000,best.raw.length*0.025)?0:1;
  for(const c of candidates.slice(0,count)){try{const blockSize=c.z.length>c.raw.length*0.025?(c.raw.length<1000000?65536:262144):c.raw.length;const z=optimal(c.raw,blockSize);if(z.length<c.z.length&&inflateSync(z).equals(c.raw)){const size=c.size-c.z.length+z.length;if(size<best.size)best={...c,z,size};}}catch(err){console.error('optimal parse fallback:',String(err));}}
  const done=performance.now();best.timing={forms:formsMs.toFixed(0),filtersAndZlib:(filtered-started-formsMs).toFixed(0),zlibSweep:(swept-filtered).toFixed(0),custom:(done-swept).toFixed(0)};return best;
}
const input=process.env.MAKEFUN_INPUT_DIR??'/input',output=process.env.MAKEFUN_OUTPUT_DIR??'/output';
export { decode, forms, png, filterRows, optimal };
function processInstance(id){
  let original;try{original=readFileSync(join(input,id,'image.png'));}catch{return null;}
  const start=performance.now(),rgba=decode(original,true),best=optimize(rgba,scales[id]);let result=png(best.f,best.z);
  try{if(!decode(result).equals(rgba))throw Error('pixel mismatch');}catch(err){console.error(id,'verification failed',String(err));result=original;}
  mkdirSync(join(output,id),{recursive:true});const target=join(output,id,'image.png');writeFileSync(target,result);
  if(!decode(readFileSync(target)).equals(rgba)){writeFileSync(target,original);throw Error('disk verification');}
  return{id,bytes:result.length,form:best.f.name,name:best.name,seconds:((performance.now()-start)/1000).toFixed(3),timing:best.timing};
}
if(process.env.PNG_SQUEEZE_LIBRARY!=='1'){
  if(!isMainThread){parentPort.postMessage(workerData.ids.map(processInstance).filter(Boolean));}
  else{
    const ids=readdirSync(input).sort(),jobs=[];
    // Fixed partitions keep search limits and outputs independent of scheduling.
    // Each worker reuses its parser workspace over four practice instances.
    for(let part=0;part<Math.min(2,ids.length);part++)jobs.push(new Promise((resolve,reject)=>{
      const worker=new Worker(new URL(import.meta.url),{workerData:{ids:ids.filter((_,i)=>i%2===part)}});
      let result;
      worker.on('message',value=>{result=value;});worker.on('error',reject);
      worker.on('exit',code=>code?reject(Error('PNG worker exited '+code)):resolve(result));
    }));
    const results=(await Promise.all(jobs)).flat().sort((a,b)=>a.id.localeCompare(b.id));
    for(const r of results){console.log(r.id,r.bytes,r.form,r.name,'pixel-exact OK',r.seconds+'s');console.error(r.id,JSON.stringify(r.timing));}
    console.log('Total runtime:',((performance.now()-runStarted)/1000).toFixed(3)+'s');
  }
}
