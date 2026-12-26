export type Point={x:number;y:number};
export const clamp=(v:number)=>Math.max(0,Math.min(1,v));
export function curve(t:number,x1:number,y1:number,x2:number,y2:number){
  if(t<=0||t>=1)return clamp(t);
  const at=(u:number,a:number,b:number)=>3*u*(1-u)*((1-u)*a+u*b)+u**3;
  let lo=0,hi=1;
  for(let i=0;i<18;i++){
    const mid=(lo+hi)/2;
    if(at(mid,x1,x2)<t)lo=mid;else hi=mid;
  }
  return at(hi,y1,y2);
}
export const glide=(t:number)=>curve(t,.6,0,.2,1);
export const tapEase=(t:number)=>curve(t,.4,0,.2,1);
const frames=[[0,0],[.18,-14],[.38,10],[.58,-6],[.78,2.5],[1,0]];
export function finishFrame(ms:number,reduced:boolean){
  const t=clamp((ms-280)/620);
  let angle=0;
  if(!reduced)for(let i=1;i<frames.length;i++){
    const [end,b]=frames[i], [start,a]=frames[i-1];
    if(t<=end){angle=a+(b-a)*curve((t-start)/(end-start),.36,.07,.19,.97);break;}
  }
  const fade=reduced?curve((ms-200)/300,0,0,.58,1):curve((ms-960)/380,.4,0,1,1);
  return {angle,opacity:1-fade,scale:1-.18*fade};
}
export function darkRegion(grid:Uint8Array,point:Point){
  const x=Math.min(63,Math.floor(clamp(point.x)*64)),y=Math.min(47,Math.floor(clamp(point.y)*48));
  let total=0,count=0;
  for(let j=Math.max(0,y-1);j<=Math.min(47,y+1);j++)
    for(let i=Math.max(0,x-1);i<=Math.min(63,x+1);i++){total+=grid[j*64+i];count++;}
  return total/count<128;
}
