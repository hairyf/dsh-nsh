import {Canvas} from 'nsh';
export function SupermeshIcon(p:{size:number;tint:string}){
  return <Canvas style={{width:p.size,height:p.size,pointerEvents:'none'}} draw={(c,{width})=>{
    c.scale(width/20,width/20); c.strokeStyle=p.tint; c.lineWidth=1.6;
    c.beginPath();
    c.roundRect(2.5, 2.5, 6.5, 6.5, 1.7);
    c.stroke();
    c.beginPath();
    c.moveTo(5.75, 9);
    c.lineTo(5.75, 12.5);
    c.arc(7.5, 12.5, 1.75, Math.PI, Math.PI / 2, true);
    c.lineTo(11, 14.25);
    c.stroke();
    c.beginPath();
    c.roundRect(11, 11, 6.5, 6.5, 1.7);
    c.stroke();
  }}/>;
}
