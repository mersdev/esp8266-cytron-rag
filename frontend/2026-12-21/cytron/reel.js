// The preview and MP4 use the same narration clock and ImageGen cutouts.
const canvas = document.querySelector('canvas');
const ctx = canvas.getContext('2d', {alpha:false});
ctx.scale(canvas.width/720,canvas.height/1280);
ctx.imageSmoothingQuality='high';
ctx.textBaseline='middle';
ctx.textAlign='center';
const cream='#eadcbd', ink='#2e4e33', gold='#eebd50';
ctx.fillStyle=cream;ctx.fillRect(0,0,720,1280);
const rust='#9c391e', teal='#036d61';
const art={};
const pictures='paper instagram';
const ready=Promise.all([document.fonts.load('900 92px Raleway'),
  document.fonts.load('900 75px "Noto Sans SC"','蜂鸣器接线'),
  document.fonts.load('700 35px "Noto Sans SC"','蜂鸣器接线'),
  ...pictures.split(' ').map(name=>{
  const img=art[name]=new Image();
  return new Promise((resolve,reject)=>{
    img.onload=resolve;
    img.onerror=reject;
    img.src='assets/'+name+(name==='instagram'?'.svg':'.png');
  });
})]);

function image(name,x,y,w,shadow=0){
  const im=art[name], h=w*im.height/im.width;
  if(shadow){
    ctx.shadowColor='#522f1633';
    ctx.shadowOffsetY=shadow;
    ctx.shadowBlur=shadow*1.4;
  }
  ctx.drawImage(im,x-w/2,y-h/2,w,h);
  if(shadow)ctx.shadowColor='transparent';
}
const english='px Raleway, system-ui, sans-serif';
const chinese='px "Noto Sans SC", "PingFang SC", "Noto Sans CJK SC", sans-serif';
let family=english;
const scale=canvas.height/1280;
function type(s,x,y,size,color=ink,max=630,weight=800,alignTop=false){
  ctx.font=weight+' '+size+family;
  const width=ctx.measureText(s).width;
  if(width>max)ctx.font=weight+' '+size*max/width+family;
  if(alignTop)y+=Math.ceil(ctx.measureText(s).actualBoundingBoxAscent*scale)/scale;
  ctx.fillStyle=color;
  ctx.fillText(s,x,y);
}

// The pipe separates the two inks in each headline line.
function headline(first,second,zh){
  const lines=[first.split('|'),second.split('|')];
  const size=zh?75:94;
  ctx.font='900 '+size+family;
  const width=parts=>ctx.measureText(parts.join('')).width;
  const fit=Math.min(1,608/Math.max(...lines.map(width)));
  ctx.font='900 '+size*fit+family;
  ctx.save();
  ctx.textAlign='left';
  ctx.textBaseline=zh?'middle':'alphabetic';
  lines.forEach((parts,row)=>{
    const x=(720-width(parts))/2;
    const y=zh?175+row*87:207+row*87*fit;
    ctx.fillStyle=row?ink:gold;
    ctx.fillText(parts[0],x,y);
    ctx.fillStyle=row?gold:ink;
    ctx.fillText(parts[1],x+width(parts)-ctx.measureText(parts[1]).width,y);
  });
  ctx.restore();
}

function caption(s,zh,credit,contentBottom){
  let lines=[s];
  ctx.font='700 35'+family;
  if(ctx.measureText(s).width>460){
    const words=s.split(zh?'':' '), join=zh?'':' ';
    let best=Infinity;
    for(let i=1;i<words.length;i++){
      const pair=[words.slice(0,i).join(join),words.slice(i).join(join)];
      if(/^[。，、？ ]/.test(pair[1]) || / $/.test(pair[0]) || (/[a-z0-9]$/i.test(pair[0]) && /^[a-z0-9]/i.test(pair[1])))continue;
      const w=Math.max(...pair.map(v=>ctx.measureText(v).width));
      if(w<best){lines=pair;best=w;}
    }
  }
  const rows=lines.map((line,i)=>({text:line,offset:i*38,size:35,max:570}));
  if(credit)rows.push({text:'('+credit+')',offset:lines.length*38+10,size:26,max:625});
  let top=Infinity,bottom=-Infinity;
  for(const row of rows){
    ctx.font='700 '+row.size+family;
    const width=ctx.measureText(row.text).width;
    if(width>row.max)ctx.font='700 '+row.size*row.max/width+family;
    const bounds=ctx.measureText(row.text);
    top=Math.min(top,row.offset-bounds.actualBoundingBoxAscent);
    bottom=Math.max(bottom,row.offset+bounds.actualBoundingBoxDescent);
  }
  const midpoint=(contentBottom+1218)/2;
  const firstBaseline=midpoint-(top+bottom)/2;
  rows.forEach(row=>type(row.text,360,firstBaseline+row.offset,row.size,ink,row.max,700));
  image('instagram',224,1233,30);
  family=english;
  type('PAPERCRAFT BY YING',365,1235,22,ink,268,700);
}

const clamp=x=>Math.min(1,Math.max(0,x));
const ease=x=>1-(1-clamp(x))**3;



function cut(n,x,y,w,angle=0){
  const im=art.paper, r=im.width/2;
  ctx.save();ctx.translate(x,y);ctx.rotate(angle);
  ctx.shadowColor='#47280c33';ctx.shadowOffsetY=10;ctx.shadowBlur=12;
  ctx.drawImage(im,n%2*r,Math.floor(n/2)*r,r,r,-w/2,-w/2,w,w);
  ctx.restore();
}
function slip(text,x,y,w,bg=ink,fg=cream,size=34){
  ctx.fillStyle='#44290021';ctx.fillRect(x-w/2+3,y-34,w,82);
  ctx.fillStyle=bg;ctx.fillRect(x-w/2,y-41,w,82);
  ctx.beginPath();ctx.moveTo(x+w/2-20,y-41);ctx.lineTo(x+w/2,y-21);ctx.lineTo(x+w/2-20,y-21);ctx.fillStyle='#ffffff65';ctx.fill();
  type(text,x,y-3,size,fg,w-32);
}
function frame(t,zh=true){
  const i=Math.min(39,Math.floor(t/3.25)),[,line,n]=timelines[1][i],s=scenes[n];
  const u=t-n*13, enter=ease(u/.65),beat=i%4;
  family=chinese;ctx.fillStyle=cream;ctx.fillRect(0,0,720,1280);
  type('纸雕实验室    /    '+String(n+1).padStart(2,'0')+'   ·   10',360,68,24,teal);
  headline(s[0],s[1],true);
  const dy=(1-enter)*100, bob=Math.sin(u*2)*6;
  let credit='';
  if(n===0||n===5){
    cut(0,191-dy,539,306,-.09);cut(1,530+dy,539,315,.08);
    cut(2,360,386+bob,159,.08*Math.sin(u*6));
    type('Maker ESP32',191,713,31);type('Robo Pico',530,713,31);
    slip(n?'GPIO26':'？',191,790,268,teal);
    slip(n&&beat>0?'GP22':'？',530,790,268,rust);
    if(n)credit='资料：Maker ESP32 第 5 页、Robo Pico 第 4 页';
  }else if(n===3||n===8){
    cut(3,360,552+dy,468,bob/145);
    if(n===3){slip(beat<2?'引用 [1]  →  第 4 页':'蜂鸣器  →  GP22',360,793,467,teal);credit='资料：Robo Pico 数据表第 4 页'}
    else slip('核对型号，再查手册',360,792,468,rust);
  }else if(n===2||n===4){
    cut(n===2?1:0,300,526+dy,395,-.08);
    cut(2,530,620+bob,202,.11);
    const reveal=beat>=(n===2?1:3);
    slip(reveal?(n===2?'GP22   [1]':'GPIO26   [1]'):'正在查询…',360,780,412,teal,cream,45);
    if(reveal)credit=n===2?'资料：Robo Pico 数据表第 4 页':'资料：Maker ESP32 教程第 5 页';
  }else{
    cut(n===1?1:n===9?2:3,360,494+dy,340,bob/120);
    const q=n===9?'我的板子是……，我想……':s[2];
    slip(q.slice(0,Math.ceil(q.length*clamp(u/4)))+(u<4?'│':''),360,731,626,'#fff8e7',ink,30);
    slip(n===9?'去提问':'发送  ↑',518,831,188,beat>1?teal:gold,beat>1?cream:ink,30);
  }
  const label=['同一段程序，两个引脚','输入板名和问题','点击回答中的 [1]','对照原始标注','这次查的是另一块板','换板后，重新核对引脚','补充你使用的开发环境','写清完整型号','通用回答 · 没有教程引用','暂停演示，点「去提问」'][n];
  type(label,360,930,34,ink,620);
  caption(line,true,credit,960);
  ctx.fillStyle=teal;ctx.fillRect(0,1272,720*t/duration,8);
  return i;
}
