const byId=id=>document.getElementById(id);
const menu=document.querySelector('aside');
const dialog=document.querySelector('dialog');
const zh=true;
let time=0,start=0,playing=false,animation;
function draw(){
  const i=frame(time,zh);
  const line=timelines[+zh][i][1];
  if(byId('transcript').textContent!==line)byId('transcript').textContent=line;
}
function controls(){
  menu.hidden=playing;
  byId('resume').textContent=time>=duration?'重播':time?'继续':'播放';
  byId('prev').disabled=time<13;
  byId('next').disabled=time>=duration-13;
  canvas.setAttribute('aria-label',playing?'暂停演示':'播放演示');
}
function pause(){
  playing=false;
  cancelAnimationFrame(animation);

  controls();
}
function tick(now){
  if(!playing)return;
  time=Math.min(duration,(now-start)/1000);
  draw();
  if(time>=duration){pause();return;}
  animation=requestAnimationFrame(tick);
}
function play(){
  if(time>=duration)time=0;
  start=performance.now()-time*1000;
  playing=true;
  controls();
  canvas.focus({preventScroll:true});
  animation=requestAnimationFrame(tick);
}
canvas.onclick=()=>playing?pause():play();
canvas.onkeydown=e=>{
  if(e.key===' '||e.key==='Enter'){e.preventDefault();canvas.click();}
};
byId('resume').onclick=play;
for(const [id,dir] of [['prev',-1],['next',1]])byId(id).onclick=()=>{
  time=(Math.min(9,Math.floor(time/13))+dir)*13;
  controls();draw();
};
byId('try').onclick=()=>dialog.showModal();
byId('close').onclick=()=>dialog.close();
ready.then(()=>{
  controls();draw();
  if(location.hash==='#preview'&&!matchMedia('(prefers-reduced-motion: reduce)').matches)play();
});
