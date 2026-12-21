const stories=[['cytron','','蜂鸣器为什么不响？','','蜂鸣器为什么不响？\n\n'+scenes.map(s=>s[3].join('')).join('\n\n')]];
const $=id=>document.getElementById(id), topic=$('topic'),lang=$('lang'),mic=$('mic');
let zh=true,rec,timer,busy=false;

const takes=new Map(),key=()=>stories[topic.selectedIndex][0]+'-zh';
function review(){
  $('takes').replaceChildren();
  for(const take of takes.get(key())||[])$('takes').append(take);
}
function show(){
  document.documentElement.lang='zh-Hans';
  stories.forEach((s,i)=>topic.options[i].text=s[zh?2:1]);
  
  mic.textContent='录音';
  $('info').textContent='按自己的节奏朗读，边读边往下滑。停止后试听，离开前请保存录音。';
  $('clock').textContent='0:00';
  const main=document.querySelector('main');
  main.replaceChildren();
  stories[topic.selectedIndex][zh?4:3].split('\n\n').forEach((line,i)=>{
    const el=document.createElement(i?'p':'h1');el.textContent=line;main.append(el);
  });
  review();window.scrollTo(0,0);
}
stories.forEach(s=>topic.add(new Option(s[1],s[0])));
topic.value=location.hash.slice(1);
if(topic.selectedIndex<0)topic.selectedIndex=0;
topic.onchange=show;
function reset(){
  clearInterval(timer);busy=topic.disabled=lang.disabled=mic.disabled=false;
  mic.className='';mic.textContent='录音';review();
}
mic.onclick=async()=>{
  if(busy){
    if(rec?.state==='recording'){mic.disabled=true;rec.stop()}
    return;
  }
  document.querySelectorAll('audio').forEach(a=>a.pause());
  busy=topic.disabled=lang.disabled=mic.disabled=true;
  let stream;
  try{
    stream=await navigator.mediaDevices.getUserMedia({audio:true});
    rec=new MediaRecorder(stream);
    const chunks=[],id=key();
    rec.ondataavailable=e=>{if(e.data.size)chunks.push(e.data)};
    rec.onstop=()=>{
      stream.getTracks().forEach(t=>t.stop());
      reset();
      if(!chunks.length){$('info').textContent='未录到声音，请重试。';return}
      const list=takes.get(id)||[],type=chunks[0].type||rec.mimeType;
      const link=document.createElement('a'),player=document.createElement('audio'),row=document.createElement('section');
      player.controls=true;link.href=player.src=URL.createObjectURL(new Blob(chunks,{type}));
      link.download=id+'-'+Date.now()+(type.includes('mp4')?'.m4a':type.includes('ogg')?'.ogg':'.webm');
      link.textContent='保存录音 '+(list.length+1);
      link.onclick=()=>{row.dataset.saved='yes'};
      row.append(link,player);list.unshift(row);takes.set(id,list);review();
      $('info').textContent='请保存到主题文件夹。关闭页面前可重新录制，之前的录音也会保留。';
    };
    rec.start();mic.disabled=false;mic.textContent='停止';mic.className='live';
    $('takes').replaceChildren();window.scrollTo(0,0);
    $('info').textContent='正在本机录音 · 请往下滑动阅读';
    const start=Date.now();
    timer=setInterval(()=>{const n=Math.floor((Date.now()-start)/1000);$('clock').textContent=Math.floor(n/60)+':'+String(n%60).padStart(2,'0')},250);
  }catch(e){
    stream?.getTracks().forEach(t=>t.stop());reset();
    $('info').textContent='请使用 Chrome 或 Safari 打开 HTTPS 页面，并允许使用麦克风。';
  }
};
window.onbeforeunload=e=>{if(busy||[...takes.values()].flat().some(row=>!row.dataset.saved)){e.preventDefault();e.returnValue=true}};
show();
