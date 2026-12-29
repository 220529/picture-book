// 仅在临时书库的空白页面中绘制《山坡上的蓝花》。整本书共用角色与调色板。
export function illustrate(page){
  const canvas=document.createElement('canvas')
  canvas.width=1536
  canvas.height=1024
  const g=canvas.getContext('2d')
  g.scale(1.6,1.6)
  g.lineCap=g.lineJoin='round'
  let seed=page*987
  const rand=()=>((seed=seed*16807%2147483647)/2147483647)
  const ink='#583b37',cream='#fff4d8',red='#e45339'
  function pose(x,y,s,r,paint){
    g.save();g.translate(x,y);g.scale(s,s);g.rotate(r);paint();g.restore()
  }
  function paint(shape,color,line,width=4){
    if(color){g.fillStyle=color;g.fill(shape)}
    if(line){g.strokeStyle=line;g.lineWidth=width;g.stroke(shape)}
  }
  function oval(x,y,a,b,c,turn=0,line){
    const shape=new Path2D()
    shape.ellipse(x,y,a,b,turn,0,2*Math.PI)
    paint(shape,c,line)
  }
  const path=(d,...args)=>paint(new Path2D(d),...args)
  function flower(x,y,s,c='#448bc9'){
    pose(x,y,s,rand(),()=>{
      for(let i=0;i<5;i++){g.rotate(2*Math.PI/5);oval(0,-9,7,11,c)}
      oval(0,0,5,5,'#ffe481')
    })
  }
  function letter(x,y,s,t){
    pose(x,y,s,t,()=>{
      path('M-66 -41 L66 -41 L66 41 L-66 41 Z','#ffe7b5','#955c3b',3)
      path('M-66 -41 L0 7 L66 -41 Z','#fff7e3','#955c3b',3)
      flower(0,3,1.32)
    })
  }
  function rabbit(x,y,s){
    const running=[6,7,15].includes(page)
    pose(x,y,s,running ? .09 : 0,()=>{
      oval(-60,-40,27,28,cream,0,ink)
      oval(-36,0,32,14,cream,running?1:-.18,ink)
      oval(43,-3,34,16,cream,-.3,ink)
      path('M-36 -122 Q-65 -59 -71 -15 Q11 7 71 -22 L38 -114Z','#fcad49',ink)
      path('M-68 -29 Q0 -10 63 -34',null,cream,6)
      path('M-25 -126 Q-83 -140 -131 -105 L-107 -100 L-117 -81 Q-68 -96 -33 -97Z',red,ink)
      pose(0,-170,1,page===1 ? .23 : page<7 ? -.15 : .03,()=>{
        oval(-40,-86,25,77,cream,-.32,ink)
        oval(16,-90,24,78,cream,-.04,ink)
        oval(-40,-88,12,54,'#ffbaa1',-.32)
        oval(16,-93,11,52,'#ffbaa1',-.04)
        path('M-62 -32 Q-32 -73 28 -57 Q73 -49 78 -12 Q97 35 43 54 Q-42 75 -68 33 Q-85 4 -62 -32',cream,ink)
        oval(-13,21,17,10,'#ffb39b')
        oval(73,17,10,7,'#ffb39b')
        for(const x of [12,61]){
          oval(x,-1,5,8,ink)
          oval(x+1,-4,1.7,2,'white')
        }
        oval(42,9,6,4,'#ad563e')
        path('M42 11 Q40 26 29 19 M42 11 Q45 25 54 18',null,ink,3)
      })
      path('M-51 -123 Q4 -110 48 -128 Q72 -118 56 -98 Q0 -76 -58 -99 Q-68 -118 -51 -123Z',red,ink)
      if(page===3||page===24){
        oval(66,-105,18,45,cream,.68,ink)
        letter(137,-172,.86,.2)
      }else{
        if(page>=4&&page<=20&&page!==11)letter(63,-62,.67,-.23)
        oval(14,-67,36,16,cream,-.45,ink)
      }
    })
  }
  function hedgehog(x,y){
    pose(x,y,1,0,()=>{
      const p=new Path2D('M-72 0')
      for(let i=0;i<=36;i++){
        const angle=Math.PI+i*Math.PI/36,d=i%2?128:104
        p.lineTo(20+Math.cos(angle)*d,-30+Math.sin(angle)*d)
      }
      paint(p,'#945036',ink)
      oval(-14,-51,82,65,'#ffd89a',0,ink)
      oval(-94,-55,13,10,ink);oval(-48,-73,6,8,ink)
      oval(-31,-54,13,8,'#ee946c')
      for(const dx of [-31,39])oval(dx,7,25,11,ink)
      if(page>=21&&page!==23)letter(-33,-26,.58,.14)
    })
  }
  const sky=g.createLinearGradient(0,0,0,395)
  sky.addColorStop(0,'#93d4d8');sky.addColorStop(1,'#ffedb0')
  g.fillStyle=sky;g.fillRect(0,0,960,640)
  oval(page<7?722:236,132,75,75,'#fff6c2')
  for(const x of [115,380,833])pose(x,100+rand()*110,.6+rand()*.5,0,()=>{
    oval(0,0,109,21,'#fff8dc');oval(0,-19,62,33,'#fff8dc')
  })
  path('M0 270 Q180 241 409 350 Q698 166 960 270 V640 H0Z','#89bd95')
  path('M0 340 Q283 258 558 384 Q750 302 960 311 V640 H0Z','#5f9c77')
  path('M0 399 Q230 349 517 403 Q760 355 960 380 V640 H0Z','#bed270')
  if(page>=16){
    path('M762 438 Q852 302 804 178 L648 68 L681 12 L848 91 L853 0 H960 V386 L934 461 L860 437Z','#a7643b',ink)
    for(let i=0;i<55;i++)oval(560+rand()*490,rand()*145-64,107,81,['#236857','#35815a','#69a65b'][i%3])
  }
  if(page>=8&&page<=15){
    path('M322 393 Q926 352 960 410 V640 H0 V521 Q603 483 322 393Z','#60bec1')
    for(let i=0;i<48;i++)oval(rand()*960,478+rand()*142,rand()*33+8,2,'#a1e1d1')
    if(page>=10&&page<=14){
      oval(460,487,233,50,'#318e65')
      path('M227 482 Q457 568 690 468 Q517 577 256 506Z','#286352')
    }
    if(page===13){
      oval(155,511,55,27,'#ff9855',-.3)
      path('M117 518 L69 503 L93 554Z','#e57743');oval(183,496,5,5,ink)
    }
  }
  for(let i=0;i<165;i++){
    const x=rand()*960,y=rand()*230+407
    if(page>=8&&page<=15&&x>320&&x<850)continue
    const s=(y-260)/310
    oval(x,y,3*s,14*s,'#649857',rand()*1.8-1)
    if(i%3===0||page===23)flower(x,y-12*s,s*(page===23?1:.7),page>=16||i%4===0?'#357ec4':cream)
  }
  if(page===2)letter(478,301,3.45,-.18)
  else{
    const stream=page>=8&&page<=15
    const x=stream?[195,205,225,360,427,459,520,695][page-8]:page>=16?324:340+page%4*40
    oval(x,478,144,20,'#345c433b')
    rabbit(x,478,stream ? .92 : page===1 ? 1.22 : 1.07)
    if(page===1)letter(597,464,1.12,-.2)
    if(page>=19&&page!==24)hedgehog(660,477)
    if(page===21||page===22)for(let i=0;i<5;i++)oval(466+i*16,477+rand()*27,5,9,ink,i)
    if(page>=4&&page<=18)pose(579+page%3*58,199+page%5*32,1,-.48,()=>{
      for(const side of [-1,1]){
        oval(side*22,-12,19,32,'#2475a3',side*.64,ink)
        oval(side*18,15,15,19,'#57bfc9',side*.59,ink)
        oval(side*24,-18,8,10,'#8adce3')
      }
      oval(0,0,5,23,ink)
    })
  }
  for(const edge of [0,960])for(let i=0;i<45;i++){
    const x=edge+(rand()-.5)*330
    oval(x,596,21,45+rand()*65,i%2?'#1e685a':'#418663',rand()*2-1)
    if(i%3===0)flower(x,492+rand()*122,1.08+rand()*.49,i%2?'#5baff0':'#ffc558')
  }
  return canvas.toDataURL().split(',')[1]
}
