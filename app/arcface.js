// Modern face pipeline: SCRFD face finder (with 5 landmarks) -> similarity alignment to 112x112 -> ArcFace R50 (512 numbers).
const ArcFace=(()=>{
  const DST=[[38.2946,51.6963],[73.5318,51.5014],[56.0252,71.7366],[41.5493,92.3655],[70.7299,92.2041]];
  const SIZE=640,STRIDES=[8,16,32];
  let det=null,rec=null,ep='';
  async function init(o){
    const opts=[];if(o.webgpu)opts.push(['webgpu']);opts.push(['wasm']);
    for(const eps of opts){try{det=await ort.InferenceSession.create(o.det,{executionProviders:eps,graphOptimizationLevel:'all',logSeverityLevel:3});rec=await ort.InferenceSession.create(o.rec,{executionProviders:eps,graphOptimizationLevel:'all',logSeverityLevel:3});ep=eps[0];return ep}catch(e){det=rec=null;if(eps[0]==='wasm')throw e}}
  }
  const cv=(w,h)=>{const c=typeof OffscreenCanvas!=='undefined'?new OffscreenCanvas(w,h):Object.assign(document.createElement('canvas'),{width:w,height:h});return c};
  function nchw(data,w,h,mean,std){const n=w*h,out=new Float32Array(3*n);for(let i=0;i<n;i++){out[i]=(data[i*4]-mean)/std;out[n+i]=(data[i*4+1]-mean)/std;out[2*n+i]=(data[i*4+2]-mean)/std}return out}
  async function detect(src,W,H,thresh=.5){
    const s=SIZE/Math.max(W,H),nw=Math.round(W*s),nh=Math.round(H*s);
    const c=cv(SIZE,SIZE),x=c.getContext('2d',{willReadFrequently:true});x.fillStyle='#000';x.fillRect(0,0,SIZE,SIZE);x.imageSmoothingQuality='high';x.drawImage(src,0,0,nw,nh);
    const t=new ort.Tensor('float32',nchw(x.getImageData(0,0,SIZE,SIZE).data,SIZE,SIZE,127.5,128),[1,3,SIZE,SIZE]);
    const r=await det.run({[det.inputNames[0]]:t});const o=det.outputNames.map(n=>r[n].data);
    const cand=[];
    STRIDES.forEach((st,i)=>{const sc=o[i],bb=o[i+3],kp=o[i+6],fw=SIZE/st;
      for(let a=0;a<sc.length;a++){if(sc[a]<thresh)continue;const cell=a>>1,cx=(cell%fw)*st,cy=Math.floor(cell/fw)*st;
        const b=[cx-bb[a*4]*st,cy-bb[a*4+1]*st,cx+bb[a*4+2]*st,cy+bb[a*4+3]*st].map(v=>v/s);
        const k=[];for(let j=0;j<5;j++)k.push([(cx+kp[a*10+j*2]*st)/s,(cy+kp[a*10+j*2+1]*st)/s]);
        cand.push({box:b,kps:k,score:sc[a]})}});
    cand.sort((p,q)=>q.score-p.score);const keep=[];
    const area=b=>(b[2]-b[0])*(b[3]-b[1]);
    for(const c of cand){if(keep.every(k=>{const w=Math.max(0,Math.min(c.box[2],k.box[2])-Math.max(c.box[0],k.box[0])),h=Math.max(0,Math.min(c.box[3],k.box[3])-Math.max(c.box[1],k.box[1]));const i=w*h;return i/(area(c.box)+area(k.box)-i)<=.4}))keep.push(c)}
    return keep;
  }
  // Least-squares similarity transform (rotation, uniform scale, shift) from the 5 landmarks to the template.
  function similarity(src){
    let mx=0,my=0,dx=0,dy=0;for(let i=0;i<5;i++){mx+=src[i][0];my+=src[i][1];dx+=DST[i][0];dy+=DST[i][1]}mx/=5;my/=5;dx/=5;dy/=5;
    let num_a=0,num_b=0,den=0;for(let i=0;i<5;i++){const sx=src[i][0]-mx,sy=src[i][1]-my,tx=DST[i][0]-dx,ty=DST[i][1]-dy;num_a+=sx*tx+sy*ty;num_b+=sx*ty-sy*tx;den+=sx*sx+sy*sy}
    const a=num_a/den,b=num_b/den;return[a,b,dx-(a*mx-b*my),dy-(b*mx+a*my)];
  }
  async function embed(src,faces){
    if(!faces.length)return[];
    const n=faces.length,buf=new Float32Array(n*3*112*112),c=cv(112,112),x=c.getContext('2d',{willReadFrequently:true});
    faces.forEach((f,i)=>{const [a,b,tx,ty]=similarity(f.kps);x.setTransform(1,0,0,1,0,0);x.fillStyle='#000';x.fillRect(0,0,112,112);x.setTransform(a,b,-b,a,tx,ty);x.imageSmoothingQuality='high';x.drawImage(src,0,0);
      buf.set(nchw(x.getImageData(0,0,112,112).data,112,112,127.5,127.5),i*3*112*112)});
    const r=await rec.run({[rec.inputNames[0]]:new ort.Tensor('float32',buf,[n,3,112,112])});const out=r[rec.outputNames[0]].data;
    return faces.map((f,i)=>{const e=out.slice(i*512,(i+1)*512);let s=0;for(const v of e)s+=v*v;s=Math.sqrt(s)||1;for(let j=0;j<512;j++)e[j]/=s;return e});
  }
  return{init,detect,embed,get ep(){return ep}};
})();
