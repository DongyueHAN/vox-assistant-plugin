'use strict';
const {placement}=require('./protocol.cjs');
// Geometry is in Electron's absolute desktop DIP units. Do not derive drag
// deltas from viewport coordinates, the current window position or its size.
// A repeated setPosition on Windows can grow a high-DPI window even at an
// identical position; we issue fixed-size bounds only for a new cursor target.
const HOLD_MS=150,THRESHOLD_DIP=5,LEASE_MS=1200,TICK_MS=16;
const point=p=>p&&Number.isFinite(p.x)&&Number.isFinite(p.y)?{x:Math.round(p.x),y:Math.round(p.y)}:null;
const tokenOK=v=>Number.isSafeInteger(v)&&v>0;
const sizeFor=(work,scale)=>{const {width,height}=placement(work,null,scale);return {width,height}};
function begin(token,cursor,bounds,now){
  cursor=point(cursor);const origin=point(bounds);
  if(!tokenOK(token)||!cursor||!origin)return null;
  return {token,cursor,origin,start:now,seen:now,target:{...origin},moved:false};
}
function step(g,cursor,now,work,scale){
  if(!g||now-g.seen>LEASE_MS)return {expired:true};
  cursor=point(cursor);if(!cursor)return {};
  const dx=cursor.x-g.cursor.x,dy=cursor.y-g.cursor.y;
  if(!g.moved&&(now-g.start<HOLD_MS||Math.hypot(dx,dy)<THRESHOLD_DIP))return {};
  const x=g.origin.x+dx,y=g.origin.y+dy;
  if(g.target.x===x&&g.target.y===y)return {};
  const rect={x,y,...sizeFor(work,scale)};
  g.moved=true;g.target=rect;return {rect};
}
function finish(g,work,scale){
  if(!g?.moved)return null;
  const size=sizeFor(work,scale);
  const rect={x:Math.max(work.x,Math.min(work.x+work.width-size.width,g.target.x)),
    y:Math.max(work.y,Math.min(work.y+work.height-size.height,g.target.y)),...size};
  const changed=Object.keys(rect).some(k=>rect[k]!==g.target[k]);
  return {rect,changed,anchor:{x:rect.x+rect.width/2,y:rect.y+rect.height}};
}
module.exports={begin,step,finish,tokenOK,HOLD_MS,THRESHOLD_DIP,LEASE_MS,TICK_MS};
