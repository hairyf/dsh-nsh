import {test,expect} from 'bun:test';
import {darkRegion,finishFrame,glide} from '../../app/features/browser/browser-motion';

test('completion wiggle hits each keyframe then fades, reduced motion skips rotation',()=>{
  for(const [fraction,angle] of [[0,0],[.18,-14],[.38,10],[.58,-6],[.78,2.5],[1,0]]){
    expect(finishFrame(280+620*fraction,false).angle).toBeCloseTo(angle,3);
  }
  expect(finishFrame(960,false).opacity).toBe(1);
  expect(finishFrame(1340,false).opacity).toBe(0);
  expect(finishFrame(500,true).angle).toBe(0);
  expect(finishFrame(500,true).opacity).toBe(0);
});
test('cursor travel is monotonic and bounded',()=>{
  expect(glide(0)).toBe(0);expect(glide(1)).toBe(1);
  for(let i=1;i<=100;i++)expect(glide(i/100)).toBeGreaterThanOrEqual(glide((i-1)/100));
});
test('sample clipped 3x3 at corners, not a wrapped row or a single bright pixel',()=>{
  const grid=new Uint8Array(3072).fill(255);
  for(const i of [0,1,64])grid[i]=0;
  expect(darkRegion(grid,{x:0,y:0})).toBe(true);
  expect(darkRegion(grid,{x:1,y:1})).toBe(false);
  expect(darkRegion(grid.fill(128),{x:.5,y:.5})).toBe(false);
});
