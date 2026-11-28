const W = 960, H = 640, X = 480, Y = 320;
const c = document.querySelector('canvas').getContext('2d');
const sprites = {};
const particles = [];
const positions = new Map();
let pulse = -Infinity, damage = -Infinity, bossDown = -Infinity;
const rings = [], rewards = [];
const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)');
const TAU = Math.PI * 2;

export async function loadScene() {
  await Promise.all(['pond','keeper','enemy','drop'].map(async name => {
    const image = new Image();
    image.src = './assets/' + name + '.webp';
    await image.decode();
    sprites[name] = image;
  }));
}

function ellipse(x,y,rx,ry,color,width = 0) {
  c.beginPath();
  c.ellipse(x,y,rx,ry,0,0,TAU);
  if (width) { c.lineWidth = width; c.strokeStyle = color; c.stroke(); }
  else { c.fillStyle = color; c.fill(); }
}

function sprite(name, x, y, height, time, seed, filter = 'none') {
  const image = sprites[name];
  const bob = Math.sin(time * .005 + seed) * 2;
  const width = height * image.width / image.height;
  ellipse(x,y + 5,width * .44, height * .14,'#31396d31');
  c.save();
  c.translate(x,y + bob);
  c.filter = filter;
  // Stack the shaded lower silhouette below the painted face layer.
  for (let layer = 3; layer > 0; layer--) {
    c.globalAlpha = .15;
    c.drawImage(image, -width/2, -height * .78 + layer, width, height);
  }
  c.globalAlpha = 1;
  c.drawImage(image,-width/2,-height * .78,width,height);
  c.restore();
}

function smooth(key,x,y,live,frozen) {
  live.add(key);
  let p = positions.get(key);
  if (!p) { p = {x,y}; positions.set(key,p); }
  if (frozen) return p;
  p.x += (x-p.x)*.58;
  p.y += (y-p.y)*.58;
  return p;
}

export function impact({kind,x,y,mine,points,combo}) {
  const time = performance.now();
  if (kind === 'pulse') { pulse = time; return; }
  if (kind === 'playerHit' && mine) damage = time;
  if (kind === 'bossPop') bossDown = time;
  if (kind === 'step') { rings.push({x,y,time,color:'#edfaff',r:15}); return; }
  if (points && (mine || combo || kind === 'bossPop')) rewards.push({x,y,time,points});
  const bloom = kind === 'pop' || kind === 'bossPop' || kind === 'win';
  const major = kind === 'bossPop' || kind === 'win';
  const colors = { playerHit:'#c95482', fountainHit:'#e68c64', pulseHit:'#327ca8', teamStop:'#8660bb',
    teamHit:'#8660bb', bossWarpOut:'#9788be', bossWarpIn:'#a3dbf1',
    bossStop:'#6184b7', bossDash:'#9f5187', bossPop:'#be9def', pop:'#dbc4ff' };
  const count = ({shot:4,hit:6,pop:21,playerHit:14,fountainHit:19,pulseHit:14,
    teamStop:18,teamHit:14,bossWarpOut:19,bossWarpIn:24,bossStop:14,bossDash:12,bossPop:44,clear:18,win:42})[kind] ?? 0;
  const color = colors[kind] ?? '#f1fcff';
  if (colors[kind] || kind === 'hit') rings.push({x,y,time,color,r:kind === 'hit' ? 18 : kind === 'bossPop' ? 72 : 38});
  if (bloom) rings.push({x,y,time:time+85,color:'#fff5ce',r:major ? 104 : 45});
  for (let i = 0; i < count; i++) {
    let a = Math.random() * TAU;
    if (kind === 'pulseHit') a = Math.atan2(y-Y,x-X) + (Math.random()-.5)*1.9;
    if (kind === 'bossDash') a = Math.atan2(Y-y,X-x) + (Math.random()-.5)*.7;
    const speed = 18 + Math.random() * (kind === 'pulseHit' || kind === 'bossDash' ? 155 : major ? 170 : bloom ? 116 : 83);
    particles.push({x,y,vx:Math.cos(a)*speed,vy:Math.sin(a)*speed,t:time,life:240+Math.random()*(major ? 790 : 330), petal:bloom && i%3 === 0,
      r:1.5+Math.random()*3.2,color:i%3 ? color : '#f5f4ff'});
  }
}

export function clearScene() {
  positions.clear();
  particles.length = rings.length = rewards.length = 0;
  pulse = damage = bossDown = -Infinity;
}

export function draw(s, time, local, pointer, names, now) {
  if (!sprites.pond || !s) return;
  c.drawImage(sprites.pond,0,0,W,H);
  c.save();
  const hitAge = time-damage;
  const frozen = !reduceMotion.matches && (hitAge < 65 || time-bossDown < 100);
  if (!reduceMotion.matches && hitAge < 200) {
    const falloff = 1 - hitAge/200;
    c.translate(Math.sin(hitAge*.16)*5*falloff, Math.cos(hitAge*.2)*3*falloff);
  }
  if (s.stage) {
    c.fillStyle = s.stage === 1 ? '#6653ac26' : '#24255868';
    c.fillRect(0,0,W,H);
  }
  if (s.stage === 1) {
    c.strokeStyle = '#f0faff70'; c.lineWidth = 1.3;
    for (let i = 0; i < 29; i++) {
      const x = (i*113 + time*.043)%W, y = (i*97+time*.23)%H;
      c.beginPath(); c.moveTo(x,y); c.lineTo(x+3,y+12); c.stroke();
    }
  }
  const live = new Set();
  const objects = [];
  for (const [id,[x,y,kind,hp,maxHp,charge,chargeHits,chargeMask,warp,arrivedAt]] of Object.entries(s.enemies)) {
    const key = 'e'+id;
    const previous = positions.get(key);
    if (arrivedAt && previous && previous.arrivedAt !== arrivedAt) positions.delete(key);
    const p = smooth(key,x,y,live,frozen);
    p.arrivedAt = arrivedAt;
    if (warp) {
      const progress = Math.max(0, Math.min(1, 1 - (warp.at - now) / 490));
      ellipse(warp.x,warp.y,42,30,'#cbefff50');
      c.setLineDash([6,5]);
      ellipse(warp.x,warp.y,43,31,'#7866ab',2.5);
      c.setLineDash([]);
      ellipse(warp.x,warp.y,9+24*progress,7+19*progress,'#fff4ff',2);
    }
    if (charge && now < charge) {
      const gradient = c.createLinearGradient(x,y,X,Y);
      gradient.addColorStop(0,'#993d96a6'); gradient.addColorStop(1,'#b74b7cbf');
      c.strokeStyle = gradient; c.lineWidth = 32 + 10 * (1-Math.min(1,(charge-now)/1300));
      c.beginPath(); c.moveTo(x,y); c.lineTo(X,Y); c.stroke();
      c.strokeStyle = '#fff0fa'; c.lineWidth = 2; c.setLineDash([8,8]); c.lineDashOffset = -time*.055;
      c.stroke(); c.setLineDash([]);
      const heading = Math.atan2(Y-y,X-x);
      const px = x+(X-x)*.62, py = y+(Y-y)*.62;
      c.beginPath();
      c.moveTo(px-13*Math.cos(heading-.6),py-13*Math.sin(heading-.6));
      c.lineTo(px,py);
      c.lineTo(px-13*Math.cos(heading+.6),py-13*Math.sin(heading+.6));
      c.stroke();
    }
    objects.push({ y:p.y, draw:() => {
      const size = [43,58,102][kind] * (charge ? now < charge ? .92 + .08 * Math.sin(time*.019) : 1.17 : 1);
      if (charge && now < charge) ellipse(p.x,p.y-17,43,36,'#fcdfedbf',3);
      sprite('enemy',p.x,p.y,size,time,Number(id),kind === 1 ? 'hue-rotate(19deg) saturate(1.4)' : kind === 2 ? 'saturate(1.4) contrast(1.1)' : 'none');
      if (kind === 2 || hp < maxHp) {
        const width = size * .67;
        c.fillStyle = '#293352ad'; c.fillRect(p.x-width/2,p.y+size*.28,width,5);
        c.fillStyle = '#e4c6fc'; c.fillRect(p.x-width/2,p.y+size*.28,width*hp/maxHp,5);
        if (charge && now < charge) {
          for (let i=0;i<4;i++) ellipse(p.x+(i-1.5)*13,p.y+size*.28+14,4,4,
            i < chargeHits ? (chargeMask === 2 ? '#ad75dd' : '#327ca8') : '#fff0fa');
        }
      }
    }});
  }
  const glow = .5 + Math.sin(time*.004)*.15;
  ellipse(X,Y+6,52,32,'rgba(242,253,255,' + glow + ')',1.8);
  ellipse(X,Y+6,58,37,'#c5f3ffad',1);
  if (s.tutorial) {
    c.setLineDash([6,8]);
    ellipse(X,Y,s.practiceRadius,s.practiceRadius,'#6585b39c',2);
    c.setLineDash([]);
  }
  if (s.pulseAt) {
    const fraction = 1 - Math.max(0,Math.min(1,(s.pulseAt-now)/550));
    ellipse(X,Y,s.pulseRadius,s.pulseRadius,'#cbefff35');
    c.setLineDash([6,8]);
    ellipse(X,Y,s.pulseRadius,s.pulseRadius,'#427faabf',2.6);
    c.setLineDash([]);
    ellipse(X,Y-22,32+22*fraction,31+22*fraction,'#f5ffff',2+fraction*3);
    for (let i=0;i<8;i++) {
      const a = i*TAU/8 + fraction;
      const radius = 89 - 55*fraction;
      ellipse(X+Math.cos(a)*radius,Y-20+Math.sin(a)*radius,3,3,'#f5ffff');
    }
  }
  sprite('drop', X,Y-6, time-pulse < 150 ? 71 : s.pulseAt ? 57 : 62,time,4);
  if (time-pulse < 620) {
    const fraction = (time-pulse)/620;
    const radius = 45 + (s.pulseRadius-45)*(1-(1-fraction)**6);
    c.globalAlpha = 1-fraction;
    ellipse(X,Y,radius,radius,'#f5ffff',6);
    ellipse(X,Y,radius+6,radius+6,'#438bbd',2.6);
    c.globalAlpha = 1;
  }
  for (const [id,[x,y,encoded,slot,stun,,,withdrawn]] of Object.entries(s.players)) {
    if (withdrawn) continue;
    const p = smooth('p'+id,x,y,live,frozen);
    const angle = id === local && pointer ? Math.atan2(pointer.y-p.y,pointer.x-p.x) : encoded/100;
    objects.push({ y:p.y, draw:() => {
      const color = slot ? '#8c67b3' : '#326da6';
      ellipse(p.x,p.y+4,23,12,id === local ? '#fff' : '#eff8ff9e',2.3);
      if (stun > now) ellipse(p.x,p.y-12,28,28,'#ca6396',3);
      sprite('keeper',p.x,p.y,stun > now ? 48 : 55,time,slot*3,stun > now ? 'saturate(.5) brightness(1.18)' : slot ? 'hue-rotate(26deg) saturate(1.19)' : 'hue-rotate(-23deg)');
      c.save(); c.translate(p.x,p.y-3); c.rotate(angle);
      c.lineCap = 'round'; c.lineWidth = 7; c.strokeStyle = color;
      c.beginPath(); c.moveTo(13,0); c.lineTo(25,0); c.stroke();
      c.strokeStyle = '#e9fbff'; c.lineWidth = 3; c.stroke();
      c.restore();
      const name = names.get(id);
      if (name) {
        c.font = '700 13px "Zen Maru Gothic", sans-serif'; c.textAlign = 'center';
        c.strokeStyle = '#f9f7ff'; c.lineWidth = 4; c.lineJoin = 'round';
        c.strokeText(name,p.x,p.y+26,140); c.fillStyle = '#243553'; c.fillText(name,p.x,p.y+26,140);
      }
    }});
  }
  objects.sort((a,b)=>a.y-b.y);
  for (const o of objects) o.draw();
  for (const [id,[x,y,slot]] of Object.entries(s.bolts)) {
    const p = smooth('b'+id,x,y,live,frozen);
    ellipse(p.x,p.y,7,7,slot ? '#ab81ea' : '#3e9bca');
    ellipse(p.x,p.y,5,5,slot ? '#e1c8ff' : '#b4edff');
    ellipse(p.x-1.4,p.y-1.6,2,1.6,'#fff');
  }
  for (const key of positions.keys()) if (!live.has(key)) positions.delete(key);
  c.restore();
  for (let i = rings.length-1; i >= 0; i--) {
    const ring = rings[i], f = (time-ring.time)/340;
    if (f < 0) continue;
    if (f >= 1) { rings.splice(i,1); continue; }
    const radius = ring.r * (.25 + .75 * (1-(1-f)**2));
    c.globalAlpha = 1-f;
    ellipse(ring.x,ring.y,radius,radius,ring.color,2.5);
  }
  for (let i = particles.length-1; i >= 0; i--) {
    const p = particles[i], age = time-p.t;
    if (age >= p.life) { particles.splice(i,1); continue; }
    c.globalAlpha = 1-age/p.life;
    const travel = reduceMotion.matches ? 0 : .55 * (1-Math.exp(-age/330));
    const x = p.x + p.vx * travel, y = p.y + p.vy * travel;
    if (p.petal) {
      c.save(); c.translate(x,y); c.rotate(reduceMotion.matches ? 0 : age*.005+p.vx);
      ellipse(0,0,p.r*1.65,p.r*.74,p.color);
      c.restore();
    } else ellipse(x,y,p.r,p.r,p.color);
  }
  for (let i = rewards.length-1; i >= 0; i--) {
    const reward = rewards[i], f = (time-reward.time)/940;
    if (f >= 1) { rewards.splice(i,1); continue; }
    const x = Math.min(W-44,Math.max(44,reward.x));
    const y = Math.max(25,reward.y-16-(reduceMotion.matches ? 0 : 37*(1-(1-f)**3)));
    c.globalAlpha = Math.min(1,(1-f)*3);
    c.font = '700 20px "Zen Maru Gothic", sans-serif';
    c.textAlign = 'center'; c.strokeStyle = '#3a325e'; c.lineWidth = 4; c.lineJoin = 'round';
    const label = '+' + reward.points;
    c.strokeText(label,x,y); c.fillStyle = '#fff4c9'; c.fillText(label,x,y);
  }
  c.globalAlpha = 1;
  if (hitAge < 260) {
    const vignette = c.createRadialGradient(X,Y,220,X,Y,565);
    vignette.addColorStop(0,'#c16b9900'); vignette.addColorStop(1,'rgba(164,51,112,' + (.32*(1-(time-damage)/260)) + ')');
    c.fillStyle = vignette; c.fillRect(0,0,W,H);
  }
  if (pointer && s.phase === 'play') {
    ellipse(pointer.x,pointer.y,10,10,'#265883',2);
    ellipse(pointer.x,pointer.y,8,8,'#f6ffff',1);
  }
}
