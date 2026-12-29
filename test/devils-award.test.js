'use strict';
const test=require('node:test');const assert=require('node:assert/strict');const {Collection}=require('discord.js');const {createCanvas,loadImage}=require('@napi-rs/canvas');
const {DEVILS_AWARD,DEVILS_LAYOUT,LOCOLINHO_AWARD,renderAward,awardPayload,publishAward}=require('../power-ranking/weekly-award');
const row={discordId:'winner',playerName:'Devils Spieler',points:321.75,matches:18,averageRating:8.42,manOfTheMatch:5};
test('The Devils template renders the full round profile photo, name and current weekly statistics',async()=>{
 const avatar=createCanvas(600,400);const av=avatar.getContext('2d');av.fillStyle='#00ff00';av.fillRect(0,0,600,400);
 const buffer=await renderAward(row,'2026-W53','Ein langer Devils Spielername',avatar.toDataURL('image/png'),DEVILS_AWARD);
 const image=await loadImage(buffer);assert.equal(image.width,image.height);assert.ok(image.width>=1024);
 const canvas=createCanvas(image.width,image.height);canvas.getContext('2d').drawImage(image,0,0);const ctx=canvas.getContext('2d'),scale=image.width/1254;
 for(const [dx,dy] of [[0,0],[90,155]]){
  const pixel=ctx.getImageData(Math.round((DEVILS_LAYOUT.portraitX+dx)*scale),Math.round((DEVILS_LAYOUT.portraitY+dy)*scale),1,1).data;
  assert.ok(pixel[1]>245&&pixel[0]<10&&pixel[2]<10,'portrait should be visible inside its circular crop');
 }
 const noAvatar=await renderAward(row,'2026-W53','Kein Avatar',null,DEVILS_AWARD);assert.equal(noAvatar.subarray(1,4).toString(),'PNG');
});
test('Devils publication uses its own attachment and role; other clubs keep their existing branding',()=>{
 const payload=awardPayload([row],'2026-W53',Buffer.from('test'),DEVILS_AWARD);
 assert.equal(payload.files[0].name,'devil-der-woche.png');assert.equal(payload.embeds[0].data.image.url,'attachment://devil-der-woche.png');
 assert.match(payload.content,/<@&1587445552847523942>/);assert.deepEqual(payload.allowedMentions.roles,['1587445552847523942']);
 assert.equal(awardPayload([row],'2026-W53',Buffer.from('test')).files[0].name,'loco-der-woche.png');
 assert.equal(awardPayload([row],'2026-W53',Buffer.from('test'),LOCOLINHO_AWARD).files[0].name,'loco-der-woche.png');
});
test('The automatic Devils award fetches the winner avatar and posts its image plus text only once',async()=>{
 const sent=new Collection();const archive={publicationStatus:'pending',ranking:[row]};let renders=0;
 const args={target:{messages:{fetch:async()=>sent},send:async payload=>{const message={id:String(sent.size+1),author:{id:'bot'},content:payload.content,embeds:(payload.embeds||[]).map(e=>e.data)};sent.set(message.id,message);return message;}},
 guild:{members:{fetch:async id=>{assert.equal(id,'winner');return {displayName:'Actual Winner',displayAvatarURL:()=> 'https://example.test/avatar.png'};}}},
 botId:'bot',key:'2026-W53',archive,branding:DEVILS_AWARD,savePublication:value=>Object.assign(archive,value),
 render:async(r,key,name,url,branding)=>{renders++;assert.equal(name,'Actual Winner');assert.equal(url,'https://example.test/avatar.png');assert.equal(branding,DEVILS_AWARD);return Buffer.from('test');}};
 await publishAward(args);await publishAward(args);assert.equal(renders,1);assert.equal(sent.size,2);assert.equal(archive.publicationStatus,'posted');
 assert.equal(sent.first().embeds[0].image.url,'attachment://devil-der-woche.png');
});
