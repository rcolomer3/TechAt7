import {readFileSync} from 'node:fs';
import {franc} from 'franc-min';
import {canonical,hash,titleKey,plain,madridDate} from './core.mjs';

export function planPublication(now,{date,archive=false,scheduled=false}={}){
 const today=madridDate(now);
 const hour=Number(new Intl.DateTimeFormat('en-GB',{timeZone:'Europe/Madrid',hour:'2-digit',hourCycle:'h23'}).format(now));
 if(scheduled&&!date&&!archive){
  // Use the calendar date in Madrid, including on daylight saving changes.
  const previousDay=new Date(today+'T12:00:00Z');
  previousDay.setUTCDate(previousDay.getUTCDate()-1);
  const recovery={date:madridDate(previousDay),archive:true,optional:true};
  // Scheduled checks are a fallback: a missing edition is not a workflow failure.
  return hour<19?[recovery]:[recovery,{date:today,archive:false,optional:true}];
 }
 return [{date:date||today,archive,prepare:(date||today)===today&&hour<19}];
}

/** Extra editions live beside the daily edition and never replace it. */
export function editionFile(date,extra=false){
 return extra?`${date}-extra.json`:`${date}.json`;
}
export function digestId(date,extra=false){
 return extra?`${date}-extra`:date;
}

const categoryCatalog=JSON.parse(readFileSync(new URL('../src/categories.json',import.meta.url),'utf8'));
export const categories=categoryCatalog.categories.map(category=>category.name);
export function sentenceCount(text){
 const normalized=text.replace(/EE\.\s?UU\./g,'Estados Unidos').replace(/p\.\s?ej\./gi,'por ejemplo');
 return [...new Intl.Segmenter('es',{granularity:'sentence'}).segment(normalized)].filter(s=>s.segment.trim()).length;
}
function sourceURL(value){
 const url=new URL(canonical(value));
 if(url.username||url.password||url.port||url.hostname==='localhost'||!url.hostname.includes('.')||/^[\d.]+$/.test(url.hostname)||url.hostname.endsWith('.local'))throw new Error('Fuente no válida.');
 if(url.pathname==='/'&&!url.search)throw new Error('La fuente debe enlazar el artículo, no solo la portada.');
 return url.href;
}

function optionalImage(image){
 if(typeof image?.url!=='string'||image.url.length>2048||typeof image.alt!=='string')return;
 const alt=plain(image.alt);
 if(!alt||alt.length>160)return;
 try{
  const url=new URL(image.url);
  if(url.protocol!=='https:'||url.username||url.password||url.port||!url.hostname.includes('.')||/^[\d.]+$/.test(url.hostname)||url.hostname.endsWith('.local'))return;
  return {url:url.href,alt};
 }catch{return;}
}

function validateEditionEvents(items,storyKeys,editionDate){
 if(!Array.isArray(items))throw new Error('Los eventos de la edición deben ser una lista.');
 const seen=new Set();
 return items.map(event=>{
  if(!event||event.confirmed!==true||!storyKeys.has(titleKey(event.storyKey))){
   throw new Error('Cada evento debe estar confirmado y vinculado a una noticia de esta edición.');
  }
  const {eventKey,date}=event;
  if(typeof eventKey!=='string'||!/^[a-z0-9]+(?:-[a-z0-9]+)+$/.test(eventKey)||eventKey.length>120||seen.has(eventKey)){
   throw new Error('Cada evento necesita un identificador estable y único en la edición.');
  }
  const timestamp=new Date(date+'T12:00:00Z');
  if(typeof date!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(date)||!Number.isFinite(timestamp.getTime())
   ||timestamp.toISOString().slice(0,10)!==date||date<=editionDate){
   throw new Error('La fecha del evento debe ser posterior a la de la edición.');
  }
  const title=plain(event.title),summary=plain(event.summary);
  if(!title||title.length>180||!summary||summary.length>600){
   throw new Error('Cada evento necesita un título y una descripción breve.');
  }
  const url=sourceURL(event.url);
  if(new URL(url).hostname!==event.officialHost)throw new Error('El evento necesita un enlace al anuncio oficial.');
  seen.add(eventKey);
  return {eventKey,storyKey:titleKey(event.storyKey),title,summary,date,url,confirmed:true};
 });
}

export function validateEdition(input,expectedDate,{extra=false}={}){
 if(input?.schemaVersion!==1||input.language!=='es'||input.producer!=='chatgpt')throw new Error('La edición debe proceder de ChatGPT y estar en español.');
 if(!/^\d{4}-\d{2}-\d{2}$/.test(input.date)||input.date!==expectedDate||new Date(input.date+'T12:00:00Z').toISOString().slice(0,10)!==input.date)throw new Error('Fecha de edición incorrecta.');
 if(input.shortEdition!==undefined&&input.shortEdition!==true)throw new Error('shortEdition debe ser true u omitirse.');
 const shortEdition=input.shortEdition===true;
 if(shortEdition&&extra)throw new Error('La edición extra requiere 10–20 noticias y no admite el formato corto.');
 const articleCount=Array.isArray(input.articles)?input.articles.length:0;
 if(shortEdition){
  if(articleCount<1||articleCount>9)throw new Error('Una edición corta debe tener 1–9 noticias completas.');
 }else if(articleCount<10||articleCount>20){
  throw new Error('Se necesitan 10–20 noticias completas o marcar una edición diaria corta.');
 }
 const urls=new Set(),topics=new Set(),titles=new Set(),domains=new Set();
 const articles=input.articles.map(item=>{
  const title=plain(item.title),topicKey=titleKey(item.storyKey);
  if(!title||title.length<20||title.length>180||!categories.includes(item.category)||topicKey.length<12)throw new Error('Titular, categoría o identificador del acontecimiento no válidos.');
  if(/\b(announcing|announces|introducing|launches|new builds|here is|here are|what you need|with the|for the)\b/i.test(title))throw new Error('El titular debe estar en español.');
  if(!Array.isArray(item.sentences)||item.sentences.length<4||item.sentences.length>5)throw new Error('Cada noticia necesita 4–5 frases.');
  const sentences=item.sentences.map(plain),summary=sentences.join(' ');
  if(sentences.some(s=>s.length<30||!/[.!?]$/.test(s))||summary.length<240||summary.length>1600||sentenceCount(summary)<4||sentenceCount(summary)>5)throw new Error('El resumen está incompleto o tiene una extensión incorrecta.');
  if(franc(summary,{minLength:100})!=='spa')throw new Error('El resumen no está en español.');
  if(/como modelo de lenguaje|no puedo|no se proporciona|información insuficiente|as an ai/i.test(summary))throw new Error('El resumen contiene relleno o una respuesta de error.');
  if(!Array.isArray(item.sources)||!item.sources.length||item.sources.length>3)throw new Error('Cada noticia necesita fuentes verificables.');
  const sources=item.sources.map(s=>{
   const name=plain(s.name),url=sourceURL(s.url),publishedAt=new Date(s.publishedAt).toISOString();
   const age=(new Date(input.date+'T23:59:59Z')-new Date(publishedAt))/3600000;
   if(name.length<3||name.length>100||!Number.isFinite(age)||age<0||age>72)throw new Error('Fuente sin nombre o fecha reciente verificable.');
   domains.add(new URL(url).hostname.replace(/^www\./,''));return {name,url,publishedAt};
  });
  const url=sources[0].url,key=titleKey(title);
  if(topics.has(topicKey)||titles.has(key)||sources.some(s=>urls.has(s.url)))throw new Error('Hay acontecimientos repetidos en la edición.');
  topics.add(topicKey);titles.add(key);sources.forEach(s=>urls.add(s.url));
  const image=optionalImage(item.image);
  return {id:hash(url),title,summary,...(image?{image}:{}),category:item.category,source:sources.map(s=>s.name).join(' · '),url,publishedAt:sources[0].publishedAt,sources,topicKey};
 });
 const minimumDomains=Math.min(3,articleCount);
 if(domains.size<minimumDomains)throw new Error(minimumDomains===3?'Se necesitan al menos tres fuentes diferentes en la edición.':'Cada noticia de una edición con dos artículos requiere un dominio distinto.');
 const events=validateEditionEvents(input.events===undefined?[]:input.events,topics,input.date);
 return {date:input.date,language:'es',editorialVersion:2,summaryMethod:'chatgpt-researched',articles,...(events.length?{events}:{})};
}
export function rejectRepeats(articles,previous){
 for(const a of articles){
  if(previous.some(old=>old.topicKey===a.topicKey||titleKey(old.title)===titleKey(a.title)||(old.url&&canonical(old.url)===a.url)||(old.sources||[]).some(s=>a.sources.some(n=>canonical(s.url)===n.url))))throw new Error('Noticia ya publicada en una edición anterior: '+a.title);
 }
}
export function editionHash({date,articles,events}){
 return hash(JSON.stringify({date,articles,...(events?.length?{events}:{})}));
}
export async function deliverOnce({db,messaging,tokenDoc,date,articles,eventCount=0}){
 const delivery=db.doc(`deliveries/${date}-${hash(tokenDoc.ref.path)}`);
 // Backwards compatibility with the former scheduled/manual split.
 if((await db.doc(`deliveries/${date}-scheduled-${hash(tokenDoc.ref.path)}`).get()).exists)return 'skipped';
 try{await delivery.create({state:'claimed',claimedAt:new Date().toISOString()});}
 catch(error){
  if(error.code!==6&&error.code!=='already-exists')throw error;
  const state=(await delivery.get()).data()?.state;
  if(state==='accepted')return 'skipped';
  if(state==='invalid')return 'invalid';
  return 'uncertain';
 }
 try{
  const title=articles===0?'Ya tienes eventos en la agenda':'Ya tienes las noticias de hoy';
  const body=[];
  if(articles>0){
   const news=articles===1?'1 noticia resumida':`${articles} noticias resumidas`;
   body.push(`${news} en español.`);
  }
  if(eventCount>0){
   const events=eventCount===1?'1 evento':`${eventCount} eventos`;
   body.push(`${events} en la agenda.`);
  }else{
   body.push('Abre la edición.');
  }
  await messaging.send({token:tokenDoc.data().token,data:{title,body:body.join(' '),date},webpush:{headers:{TTL:'86400',Urgency:'normal'}}});
 }catch(error){
  const invalid=['messaging/registration-token-not-registered','messaging/invalid-registration-token'].includes(error.code);
  await delivery.set({state:invalid?'invalid':'uncertain',code:error.code||'transport-error'},{merge:true});
  if(invalid)await tokenDoc.ref.delete();return invalid?'invalid':'uncertain';
 }
 // Failure after FCM acceptance does not allow a resend: the claim remains.
 await delivery.set({state:'accepted',sentAt:new Date().toISOString()},{merge:true});return 'accepted';
}
