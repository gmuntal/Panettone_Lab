const $ = (id) => document.getElementById(id);
const fmtTime = (value) => value ? new Intl.DateTimeFormat('ca-ES', {hour:'2-digit', minute:'2-digit', day:'2-digit', month:'short'}).format(new Date(value)) : '—';
async function json(url, options={}) {
  const response = await fetch(url, {credentials:'same-origin', ...options});
  if (response.status === 401) { location.href='/login'; throw new Error('Sessió caducada'); }
  const payload = await response.json();
  if (!response.ok) throw new Error(payload.error || `HTTP ${response.status}`);
  return payload;
}
let freshPreviewUrl = null;
let activeFermentation = null;
let justFinishedFermentation = null;
let simpleGrowthRequest = 0;
let simpleGrowthState = null;
let fermenterHistoryCache = {readings:[],actions:[]};
let fermentationsCache = [];
let fermentationRequestSequence = 0;
let readingsCache = [];
let chartAmbientRows = [];
let chartProbeRows = [];
let lastKnownProbeReading = null;
let lastKnownReading = null;
let lastKnownPhoto = null;
let lastPhotoAttempt = null;
let lastMonitoringState = null;
let lastDashboardRefreshAt = null;
let probeRefreshSequence = 0;
let growthHistoryCache = [];
let photoLibrary = [];
let allPhotos = [];
let savedGrowthCalibration = null;
let growthCalibration = null; // local editing copy; never replace while dirty
let calibrationDirty = false;
let selectedReferenceId = null;
let selectedFinalId = null;
let explicitReferenceSelection = false;
let ignoreBackendCalibration = false;
let timelapseTimer = null;
let refreshSequence = 0;
let cameraFermentationId=null,cameraFollowsActive=true,cameraRequestSequence=0,cameraAnalysisTimer=null;
let calibrationTouched=false,displayCalibrationSignature=null;
const cameraSelections=new Map();
let cameraSelectionGeneration=0;
let vesselCalibration=null,finalPinned=false,playbackEndId=null,currentImageReady=false,currentImageSequence=0;
let manualSurfaceDraft=null,manualSurfaceDragging=false,wizardCameraReturn=false;
let simplePhotoRows=[],simplePhotoIndex=-1,lastChartPoints=[],chartGrowthRows=[],chartSessionDomain=null;
let simplePhotoFollowsLatest=true,simplePhotoRefreshPromise=null,simplePhotoSessionId=null,chartSessionId='active',chartTooltipPinned=false,chartKeyboardTime=null,lastChartDomain=[0,1],chartCursorTime=null,chartRefreshSequence=0;
let foregroundRefreshTimer=null;
const chartSeriesVisible={ambient:true,dough:true,humidity:true,growth:true};

function currentUiMode(){return document.documentElement.dataset.uiMode==='advanced'?'advanced':'simple';}
function chooseSimplePhotoAt(value){const session=chartSession()||activeFermentation,rows=!session||String(simplePhotoSessionId)===String(session.id)?simplePhotoRows:[],photo=window.PanettoneChartState.nearest(rows,new Date(Number(value)).toISOString());if(photo)simplePhotoIndex=rows.findIndex(row=>String(row.id)===String(photo.id));simplePhotoFollowsLatest=simplePhotoIndex===rows.length-1;renderSimpleDashboard();}
function prettyFermentationKind(value){return ({lievito_madre:'Lievito madre',first_dough:'Primer impasto',final_fermentation:'Fermentació final',other:'Una altra fermentació'})[value]||value||'Fermentació';}
function recordedFermentationKind(item){return /^Tipus de fermentació:\s*([^\r\n]+)/mi.exec(item?.notes||'')?.[1]?.trim()||null;}
function durationBetween(start,end){const seconds=Math.max(0,Math.floor((new Date(end).getTime()-new Date(start).getTime())/1000)),days=Math.floor(seconds/86400),hours=Math.floor(seconds%86400/3600),minutes=Math.floor(seconds%3600/60);return days?`${days} d ${hours} h`:`${hours} h ${minutes} min`;}
function renderSimpleDashboard(){
  const current=activeFermentation,finished=!current&&justFinishedFermentation;
  const title=$('simple-state-title'),message=$('simple-state-message');
  $('simple-finished').hidden=!finished;
  $('simple-start-button').hidden=Boolean(current||finished);
  $('simple-finish-button').hidden=!current;
  $('simple-note-button').hidden=!current;
  $('simple-detection-link').hidden=!current;
  $('simple-new-button').hidden=!finished;
  $('simple-session-state').textContent=current?'En curs':finished?'Finalitzada':'Preparat';
  $('header-fermentation-status').textContent=current?'Fermentació en curs':finished?'Fermentació finalitzada':'Preparat';
  const kind=recordedFermentationKind(current||finished);
  const photoSession=chartSession()||activeFermentation;
  const photoRowsMatchSession=!photoSession||String(simplePhotoSessionId)===String(photoSession.id);
  const visiblePhotoRows=photoRowsMatchSession?simplePhotoRows:[];
  title.textContent=current?(kind||'Fermentació en curs'):finished?'Ja està!':'Preparat per començar';
  message.textContent=current?'':finished?'La fermentació ha acabat. Pots consultar-ne el resum.':'Quan vulguis, inicia una fermentació.';
  $('simple-elapsed-fact').hidden=false;
  $('simple-elapsed').textContent=current?elapsedSince(current.started_at):'—';
  const sensorFresh=$('sensor-freshness').classList.contains('fresh');
  const tempText=$('temperature').textContent.replace('°C','').trim();
  $('simple-ambient-temperature').textContent=sensorFresh&&tempText!=='—'?tempText:'—';
  const probeValue=$('dough-temperature').textContent.replace('°C','').trim();
  const probeFresh=lastKnownProbeReading&&Date.now()-new Date(lastKnownProbeReading.captured_at).getTime()<=120000;
  $('simple-dough-fact').hidden=false;
  $('simple-dough-temperature').textContent=probeFresh&&probeValue!=='—'?probeValue:'—';
  const humidityText=$('humidity').textContent.replace('%','').trim();
  $('simple-humidity-fact').hidden=false;
  $('simple-humidity').textContent=sensorFresh&&humidityText!=='—'?humidityText:'—';
  const growth=simpleGrowthState?.fermentationId===current?.id?simpleGrowthState:null;
  $('simple-growth-fact').hidden=false;
  $('simple-growth').textContent=current&&growth?.factor!==null&&Number.isFinite(growth?.factor)?`×${growth.factor.toLocaleString('ca-ES',{minimumFractionDigits:1,maximumFractionDigits:2})}`:'—';
  const photo=visiblePhotoRows[simplePhotoIndex]||(!photoSession||String(lastKnownPhoto?.fermentation_id)===String(photoSession.id)?lastKnownPhoto:null);
  const image=$('simple-camera-image'),placeholder=$('simple-camera-placeholder'),stamp=$('simple-photo-time');
  if(photo?.camera_ok&&photo.filename){const imageUrl=`/photos/${encodeURIComponent(photo.filename)}?revision=${encodeURIComponent(photo.image_revision||photo.id)}`;if(image.dataset.photoUrl!==imageUrl){image.src=imageUrl;image.dataset.photoUrl=imageUrl;}image.hidden=false;placeholder.hidden=true;stamp.hidden=false;stamp.textContent=`${fmtTime(photo.captured_at)} · ${ageText(photo.captured_at)}`;}
  else{image.removeAttribute('src');image.hidden=true;placeholder.hidden=false;stamp.hidden=true;$('simple-camera-message').textContent=current&&!current.camera_enabled?'Les fotografies estan desactivades per a aquesta fermentació.':lastPhotoAttempt&&!lastPhotoAttempt.camera_ok?'No hem pogut obtenir una fotografia. Comprova que la càmera està encesa i connectada.':lastMonitoringState?.active?'Esperant la primera fotografia.':'El seguiment està aturat. Revisa els Ajustos o demana ajuda per activar-lo.';}
  const recording=Boolean(lastMonitoringState?.active);
  $('simple-recording-dot').classList.toggle('is-active',recording);
  $('simple-recording-state').textContent=recording?(current&&!current.camera_enabled?'Lectures guardant-se · fotos desactivades':'Fotos i lectures guardant-se'):current?'Dades sense desar':'Desament de dades aturat';
  const cameraFailed=Boolean(lastPhotoAttempt&&!lastPhotoAttempt.camera_ok);
  $('simple-recording-help').textContent=recording?(current&&!current.camera_enabled?'La fermentació continua i les lectures es desen; les fotos estan desactivades per a aquesta fermentació.':cameraFailed?'La fermentació continua i les lectures es desen, però no hem pogut fer l’última foto. Comprova que la càmera estigui encesa.':'Desem les fotos i lectures perquè quedin a l’historial. Aturar aquest desament no finalitza la fermentació.'):current?'La fermentació continua, però les fotos i lectures no es desen. Pots activar el desament a Ajustos.':'En iniciar una fermentació, activarem el desament de fotos i lectures si estava aturat.';
  const warning=$('simple-recording-warning');
  if(current&&!recording){warning.textContent='La fermentació continua, però ara no s’estan desant fotos ni lectures. Activa el registre a Ajustos si vols conservar aquestes dades.';warning.hidden=false;}
  else if(current&&!current.camera_enabled){warning.textContent='El registre està actiu, però les fotos estan desactivades per a aquesta fermentació.';warning.hidden=false;}
  else if(current&&cameraFailed){warning.textContent='No hem pogut fer l’última fotografia. Comprova que la càmera estigui encesa i connectada.';warning.hidden=false;}
  else warning.hidden=true;
  const hasPhoto=Boolean(photo?.camera_ok&&photo.filename);
  $('simple-photo-previous').disabled=!hasPhoto||(visiblePhotoRows.length>0&&simplePhotoIndex<=0);
  $('simple-photo-next').disabled=!hasPhoto||(visiblePhotoRows.length>0&&simplePhotoIndex>=visiblePhotoRows.length-1);
  $('simple-photo-expand').disabled=!image||image.hidden;
  const slider=$('simple-photo-timeline');
  slider.min=String(photoSession?.started_at?Date.parse(photoSession.started_at):simplePhotoRows.length?Date.parse(simplePhotoRows[0].captured_at):0);
  slider.max=String(visiblePhotoRows.length?Date.parse(visiblePhotoRows.at(-1).captured_at):0);slider.step='1000';slider.disabled=visiblePhotoRows.length<2;
  if(simplePhotoIndex>=0&&visiblePhotoRows[simplePhotoIndex])slider.value=String(Date.parse(visiblePhotoRows[simplePhotoIndex].captured_at));
  $('simple-photo-timeline-label').textContent=photo?`${fmtTime(photo.captured_at)}${visiblePhotoRows.length?` · ${simplePhotoIndex+1}/${visiblePhotoRows.length}`:''}`:'—';
  syncFullscreenPhotoView(photo,visiblePhotoRows,slider);
  if(finished){$('simple-finished-duration').textContent=`Durada: ${durationBetween(finished.started_at,finished.ended_at||Date.now())}`;const facts=$('simple-finished-facts');facts.replaceChildren();const entries=[];if(kind)entries.push(['Què hem fermentat',kind]);if(finished.initial_ph!==null&&finished.initial_ph!==undefined)entries.push(['pH inicial registrat',`${Number(finished.initial_ph).toFixed(2)}`]);const phEvents=(finished.events||[]).filter(event=>event.ph!==null&&event.ph!==undefined),lastPh=phEvents.at(-1);if(lastPh)entries.push(['Darrer pH registrat',`${Number(lastPh.ph).toFixed(2)}`]);if(finished.initial_dough_temp_c!==null&&finished.initial_dough_temp_c!==undefined)entries.push(['Temperatura inicial de la massa',`${Number(finished.initial_dough_temp_c).toFixed(1)} °C`]);const doughEvents=(finished.events||[]).filter(event=>event.dough_temp_c!==null&&event.dough_temp_c!==undefined),lastDough=doughEvents.at(-1);if(lastDough)entries.push(['Darrera temperatura de la massa',`${Number(lastDough.dough_temp_c).toFixed(1)} °C`]);for(const [name,value] of entries){const row=document.createElement('p');row.textContent=`${name}: ${value}`;facts.append(row);}if(!entries.length){const row=document.createElement('p');row.textContent='No hi ha més mesures registrades per mostrar.';facts.append(row);}}
}

async function refreshSimpleGrowth(){
  const current=activeFermentation;if(!current){simpleGrowthState=null;renderSimpleDashboard();return;}
  const request=++simpleGrowthRequest;
  try{const data=await json(`/api/growth/sequence?fermentation_id=${encodeURIComponent(current.id)}`);if(request!==simpleGrowthRequest||activeFermentation?.id!==current.id)return;
    const frame=(data.frames||[]).slice().reverse().find(item=>{const measurement=item.manual_measurement?.valid?item.manual_measurement:item.measurement;return measurement?.valid&&['correct','manual','manual_reference'].includes(measurement.quality)&&measurement.factor!==null&&measurement.factor!==undefined&&measurement.factor!==''&&Number.isFinite(Number(measurement.factor));});
    if(frame){const measurement=frame.manual_measurement?.valid?frame.manual_measurement:frame.measurement;simpleGrowthState={fermentationId:current.id,factor:Number(measurement.factor)};}else simpleGrowthState={fermentationId:current.id,factor:null};
  }catch{if(request===simpleGrowthRequest)simpleGrowthState={fermentationId:current.id,factor:null};}
  renderSimpleDashboard();
}

function formPayload(form) {
  return Object.fromEntries([...new FormData(form)].filter(([,value])=>value!==''));
}

async function refreshFermentation(sequence=null,details=false) {
  details=details||location.hash==='#fermentations';
  const fermentationRequest=++fermentationRequestSequence;
  const previousActiveId=activeFermentation?.id??null;
  const data=await json(`/api/fermentations${details?'?details=1':''}`);
  if(fermentationRequest!==fermentationRequestSequence||(sequence!==null&&sequence!==refreshSequence))return data;
  fermentationsCache=data.items||[];
  activeFermentation=data.active;
  if(activeFermentation)justFinishedFermentation=null;
  else if(previousActiveId)justFinishedFermentation=fermentationsCache.find(item=>String(item.id)===String(previousActiveId)&&item.ended_at)||null;
  $('session-status').textContent=activeFermentation
    ? `Fermentació #${activeFermentation.id} en curs des de ${fmtTime(activeFermentation.started_at)}. És el procés que segueixes; les lectures s’hi associen${activeFermentation.camera_enabled?' i les fotos es guarden mentre el desament és actiu.':'; les fotos estan desactivades en aquesta fermentació.'}`
    : 'Cap fermentació en curs. El desament automàtic guarda lectures i fotos de la cambra, encara que no hagis iniciat una fermentació.';
  $('fermentation-form').hidden=Boolean(activeFermentation);
  $('end-fermentation').hidden=!activeFermentation;
  updateChartSessionOptions();
  renderFermentations();
  return data;
}

function chartSession(){
  if(chartSessionId==='active')return activeFermentation||fermentationsCache.find(item=>!item.ended_at)||fermentationsCache[0]||null;
  return fermentationsCache.find(item=>String(item.id)===String(chartSessionId))||null;
}
function updateChartSessionOptions(){
  const select=$('chart-session'),signature=JSON.stringify(fermentationsCache.map(item=>[item.id,item.started_at,item.ended_at]));
  if(select.dataset.signature===signature)return;
  select.replaceChildren();
  const activeOption=document.createElement('option');activeOption.value='active';activeOption.textContent=activeFermentation?'Fermentació activa':'Fermentació més recent';select.append(activeOption);
  const defaultSessionId=activeFermentation?.id??fermentationsCache[0]?.id;
  for(const item of fermentationsCache){if(String(item.id)===String(defaultSessionId))continue;const option=document.createElement('option');option.value=String(item.id);option.textContent=`${recordedFermentationKind(item)||'Fermentació'} · ${new Date(item.started_at).toLocaleDateString('ca-ES')}${item.ended_at?'':' · en curs'}`;select.append(option);}
  select.dataset.signature=signature;
  if(chartSessionId!=='active'&&!fermentationsCache.some(item=>String(item.id)===String(chartSessionId)))chartSessionId='active';
  select.value=chartSessionId;
}
function renderGrowthSummary(points,session,pending){
  const summary=window.PanettoneChartState.growthSummary(points,session);
  const el=$('growth-summary');
  const facts=summary.hits.map(hit=>`×${hit.target} als ${durationBetween(session.started_at,new Date(hit.time).toISOString())}`);
  if(pending)facts.push('Analitzant fotos…');
  else if(summary.estimate){
    const {target,time}=summary.estimate;
    const hour=new Date(time).toLocaleTimeString('ca-ES',{hour:'2-digit',minute:'2-digit'});
    facts.push(`×${target} cap a les ${hour} (estimació si es manté el ritme)`);
  }else if(!session.ended_at && summary.hits.length<2 && summary.count)facts.push('Sense previsió fiable');
  el.textContent=facts.length?'Alçada · sessió completa · '+facts.join(' · '):'';
  el.hidden=!facts.length;
}

async function refreshUnifiedChart(){
  $('growth-summary').hidden=true;
  const request=++chartRefreshSequence,session=chartSession(),range=$('range').value;
  chartGrowthRows=[];chartAmbientRows=[];chartProbeRows=[];chartSessionDomain=null;chartCursorTime=null;
  chartTooltipPinned=false;$('chart-tooltip-content').textContent='Carregant dades…';
  if(!session){drawChart([]);$('chart-empty').textContent='Selecciona una fermentació per veure’n l’evolució.';$('chart-tooltip-content').textContent='Encara no hi ha cap fermentació per consultar.';return;}
  const start=session.started_at,end=session.ended_at||new Date().toISOString();
  const sessionEnd=Date.parse(end);
  const visibleStart=new Date(window.PanettoneChartState.rangeStart(session,range,sessionEnd)).toISOString();
  chartSessionDomain=range==='fermentation'?session:null;
  const growthRequest=json(`/api/growth/sequence?fermentation_id=${encodeURIComponent(session.id)}`)
    .then(data=>({data})).catch(error=>({error}));
  const [ambientResult,probeResult]=await Promise.allSettled([
    json(`/api/readings?start=${encodeURIComponent(visibleStart)}&end=${encodeURIComponent(end)}&fermentation_id=${encodeURIComponent(session.id)}`),
    json(`/api/probe/readings?start=${encodeURIComponent(visibleStart)}&end=${encodeURIComponent(end)}&fermentation_id=${encodeURIComponent(session.id)}`)
  ]);
  if(request!==chartRefreshSequence)return;
  if(ambientResult.status==='fulfilled')chartAmbientRows=ambientResult.value||[];
  else if(ambientResult.reason?.message!=='Sessió caducada')console.warn('No s’han pogut carregar les lectures ambientals de la fermentació seleccionada',ambientResult.reason);
  if(probeResult.status==='fulfilled')chartProbeRows=probeResult.value||[];
  else if(probeResult.reason?.message!=='Sessió caducada')console.warn('No s’han pogut carregar les lectures de la sonda de la fermentació seleccionada',probeResult.reason);
  drawChart(chartAmbientRows);
  const growthResult=await growthRequest;
  if(request!==chartRefreshSequence)return;
  if(growthResult.error){if(growthResult.error.message!=='Sessió caducada')console.warn('No s’ha pogut actualitzar el creixement del gràfic',growthResult.error);}
  else{
    chartGrowthRows=window.PanettoneChartState.growthPoints(growthResult.data.frames||[]);
    renderGrowthSummary(chartGrowthRows,session,growthResult.data.pending);
    const low=Date.parse(visibleStart),high=sessionEnd;
    chartGrowthRows=chartGrowthRows.filter(point=>Date.parse(point.captured_at)>=low&&Date.parse(point.captured_at)<=high);
  }
  drawChart(chartAmbientRows);
  if(lastChartPoints.length)showChartTooltipTime(latestChartTime());
  else $('chart-tooltip-content').textContent='Encara no hi ha dades per a aquesta fermentació.';
}

const eventLabels={refresh:'Refresc',ph_measurement:'Mesura de pH',dough_temperature:'Temperatura de la massa',
  fridge_in:'Entrada a la nevera',fridge_out:'Sortida de la nevera',target_temperature:'Canvi de consigna',
  manual_note:'Observació',incident:'Incidència',fermentation_start:'Inici de fermentació',fermentation_end:'Final de fermentació'};
const amount=(value,unit='g')=>value===null||value===undefined||value===''?'No registrat':`${Number(value).toLocaleString('ca-ES',{maximumFractionDigits:1})} ${unit}`;
function elapsedSince(value){
  const seconds=Math.max(0,Math.floor((Date.now()-new Date(value).getTime())/1000));
  const days=Math.floor(seconds/86400),hours=Math.floor(seconds%86400/3600),minutes=Math.floor(seconds%3600/60);
  return days?`${days} d ${hours} h`:`${hours} h ${minutes} min`;
}
function fermentationMetrics(item){
  const fields=[['Inici',fmtTime(item.started_at)],['Final',item.ended_at?fmtTime(item.ended_at):'En curs'],
    ['Massa mare inicial',amount(item.starter_mass_g)],['Farina inicial',amount(item.flour_g)],['Aigua inicial',amount(item.water_g)],
    ['Tipus de farina',item.flour_type||'No registrat'],['pH inicial registrat',item.initial_ph===null?'No registrat':`${Number(item.initial_ph).toFixed(2)} pH`],
    ['Temperatura inicial de la massa (mesurada)',item.initial_dough_temp_c===null?'No registrada':`${Number(item.initial_dough_temp_c).toFixed(1)} °C`],
    ['Consigna prevista',item.target_fermenter_temp_c===null?'No registrada':`${Number(item.target_fermenter_temp_c).toFixed(1)} °C`]];
  if(item.hydration_pct!==null)fields.push(['Hidratació registrada',`${Number(item.hydration_pct).toFixed(1)}%`]);
  else if(Number(item.flour_g)>0&&item.water_g!==null&&Number(item.water_g)>=0)fields.push(['Aigua/farina afegides (calculat)',`${(100*Number(item.water_g)/Number(item.flour_g)).toFixed(1)}% · no inclou l’aigua interna de la massa mare`]);
  return fields;
}
function renderFermentations(){
  const current=activeFermentation;
  const home=$('home-fermentation');home.hidden=false;
  $('home-fermentation-empty').hidden=Boolean(current);
  $('home-fermentation-grid').hidden=!current;
  const action=$('home-fermentation-action');
  action.textContent=current?'Obre la fermentació':'Comença una fermentació';
  action.dataset.open=current?'':'session-panel';
  $('home-fermentation-title').textContent=current?`Fermentació #${current.id}`:'Cap fermentació en curs';
  $('fermentation-live').classList.toggle('paused',!current);
  $('fermentation-live').innerHTML=`<i></i> ${current?'EN CURS':'SENSE FERMENTACIÓ ACTIVA'}`;
  if(current){
    $('home-fermentation-elapsed').textContent=elapsedSince(current.started_at);
    $('home-fermentation-ph').textContent=current.initial_ph===null?'No registrat':`${Number(current.initial_ph).toFixed(2)} pH`;
    const phEvents=(current.events||[]).filter(event=>event.ph!==null&&event.ph!==undefined);
    const latestPh=phEvents.at(-1);
    $('home-fermentation-last-ph').textContent=latestPh?`${Number(latestPh.ph).toFixed(2)} pH · ${fmtTime(latestPh.occurred_at)}`:$('home-fermentation-ph').textContent;
    $('home-fermentation-dough-temp').textContent=current.initial_dough_temp_c===null?'No registrada':`${Number(current.initial_dough_temp_c).toFixed(1)} °C`;
    $('home-fermentation-refreshes').textContent=(current.events||[]).filter(event=>event.event_type==='refresh').length;
    $('fermentation-detail-status').textContent=`Fermentació #${current.id} · inici ${new Date(current.started_at).toLocaleString('ca-ES')} · ${elapsedSince(current.started_at)} transcorreguts.`;
    const grid=$('fermentation-detail-grid');grid.replaceChildren();
    fermentationMetrics(current).forEach(([label,value])=>{const card=document.createElement('article');const name=document.createElement('span');name.textContent=label;const strong=document.createElement('strong');strong.textContent=value;card.append(name,strong);grid.append(card);});
    const timeline=$('fermentation-timeline');timeline.replaceChildren();
    (current.events||[]).slice().reverse().forEach(event=>{const li=document.createElement('li');const title=document.createElement('strong');title.textContent=eventLabels[event.event_type]||event.event_type;const time=document.createElement('time');time.textContent=new Date(event.occurred_at).toLocaleString('ca-ES');const detail=document.createElement('span');const parts=[];if(event.ph!==null)parts.push(`pH ${Number(event.ph).toFixed(2)}`);if(event.dough_temp_c!==null)parts.push(`massa ${Number(event.dough_temp_c).toFixed(1)} °C`);if(event.starter_mass_g!==null)parts.push(`massa mare ${amount(event.starter_mass_g)}`);if(event.flour_g!==null)parts.push(`farina ${amount(event.flour_g)}`);if(event.water_g!==null)parts.push(`aigua ${amount(event.water_g)}`);if(event.hydration_pct!==null)parts.push(`hidratació registrada ${Number(event.hydration_pct).toFixed(1)}%`);if(event.details)parts.push(event.details);detail.textContent=parts.join(' · ')||'Sense detalls addicionals registrats';li.append(title,time,detail);timeline.append(li);});
    $('export-active-fermentation').href=`/api/fermentations/${current.id}/export`;$('export-active-fermentation').dataset.exportUrl=`/api/fermentations/${current.id}/export`;$('export-active-fermentation').hidden=false;
  }else{
    $('fermentation-detail-status').textContent='No hi ha cap fermentació en curs. Comença’n una per agrupar-hi mesures i anotacions.';
    $('fermentation-detail-grid').replaceChildren();$('fermentation-timeline').replaceChildren();$('export-active-fermentation').hidden=true;$('export-active-fermentation').dataset.exportUrl='';
  }
  const sort=$('fermentation-sort')?.value||'date';const older=fermentationsCache.filter(item=>item.ended_at).slice().sort((a,b)=>sort==='storage'?(b.storage?.photo_bytes||0)-(a.storage?.photo_bytes||0):sort==='photos'?(b.storage?.available_photos||0)-(a.storage?.available_photos||0):new Date(b.started_at)-new Date(a.started_at)),list=$('fermentation-history');
  $('fermentation-count').textContent=`${older.length} ${older.length===1?'anterior':'anteriors'}`;list.replaceChildren();
  if(!older.length){const empty=document.createElement('p');empty.className='muted';empty.textContent='Encara no hi ha fermentacions finalitzades guardades.';list.append(empty);renderSimpleDashboard();if(activeFermentation)void refreshSimpleGrowth();return;}
  older.forEach(item=>{const card=document.createElement('article');card.className='history-item';const head=document.createElement('div');const title=document.createElement('h3');title.textContent=`${recordedFermentationKind(item)||'Fermentació'} · #${item.id}`;const dates=document.createElement('p');dates.textContent=`${new Date(item.started_at).toLocaleString('ca-ES')} – ${new Date(item.ended_at).toLocaleString('ca-ES')}`;head.append(title,dates);const summary=document.createElement('p');const lastPh=(item.events||[]).filter(event=>event.ph!==null).at(-1);summary.textContent=`pH inicial ${item.initial_ph===null?'no registrat':Number(item.initial_ph).toFixed(2)} · darrer pH ${lastPh?Number(lastPh.ph).toFixed(2):'no registrat'} · ${(item.events||[]).filter(event=>event.event_type==='refresh').length} refrescos · ${(item.events||[]).length} anotacions`;
    const details=document.createElement('details');const label=document.createElement('summary');label.textContent='Mesures i refrescos';const eventList=document.createElement('ol');(item.events||[]).forEach(event=>{const li=document.createElement('li');li.textContent=`${new Date(event.occurred_at).toLocaleString('ca-ES')} · ${eventLabels[event.event_type]||event.event_type}${event.ph!==null?` · pH ${Number(event.ph).toFixed(2)}`:''}${event.details?` · ${event.details}`:''}`;eventList.append(li);});details.append(label,eventList);card.append(head,summary,details);if(!item.archived_at){const exportLink=document.createElement('a');exportLink.className='secondary-button';exportLink.href=`/api/fermentations/${item.id}/export`;exportLink.textContent='Descarrega ZIP complet';card.append(exportLink);}
    const storage=item.storage;if(storage){const usage=document.createElement('p');usage.textContent=`${storage.status} · ${storage.available_photos} fotografies disponibles · ${formatBytes(storage.photo_bytes)} · ${elapsedSince(item.started_at)}`;card.append(usage);}
    if(item.archived_at){const archiveNote=document.createElement('p');archiveNote.textContent=`Arxivada · ${item.archive_saved_bytes?formatBytes(item.archive_saved_bytes)+' alliberats en fotos':''} · mostreig ${item.archive_sample_minutes||30} min`;card.append(archiveNote);if(item.archive_filename){const dl=document.createElement('a');dl.className='secondary-button';dl.href=`/api/fermentations/${item.id}/archive`;dl.textContent='Descarrega ZIP de recuperació';card.append(dl);const remove=document.createElement('button');remove.type='button';remove.className='secondary-button';remove.textContent='Elimina còpia ZIP de la Raspberry';remove.addEventListener('click',async()=>{if(!window.confirm('Elimina la còpia de recuperació de la Raspberry? Continua només si ja has descarregat i comprovat el ZIP al teu dispositiu.'))return;try{await json(`/api/fermentations/${item.id}/archive/remove`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({confirmed_download:true})});await refreshFermentation();}catch(error){window.alert(error.message);}});card.append(remove);}}
    if(!item.archived_at)card.append(createPeriodTools(item));
    if(item.archived_at)list.append(card);else card.append(createArchiveTools(item));list.append(card);});
  renderSimpleDashboard();
  if(activeFermentation)void refreshSimpleGrowth();
}

function localDateTimeInput(value){
  const date=new Date(value),offset=date.getTimezoneOffset()*60000;
  return new Date(date.getTime()-offset).toISOString().slice(0,16);
}
function createPeriodTools(item){
  const details=document.createElement('details');details.className='period-tools';
  const summary=document.createElement('summary');summary.textContent='Ajusta el període de la fermentació';details.append(summary);
  const note=document.createElement('p');note.className='metric-foot';note.textContent='L’ajust conserva totes les lectures i fotografies. Només canvia el període que es mostra i s’exporta.';details.append(note);
  const form=document.createElement('form');form.className='period-form';
  const startLabel=document.createElement('label');startLabel.textContent='Inici';const start=document.createElement('input');start.type='datetime-local';start.required=true;start.value=localDateTimeInput(item.started_at);startLabel.append(start);
  const endLabel=document.createElement('label');endLabel.textContent='Final';const end=document.createElement('input');end.type='datetime-local';end.required=true;end.value=localDateTimeInput(item.ended_at);endLabel.append(end);
  const preview=document.createElement('button');preview.type='button';preview.className='secondary-button';preview.textContent='Previsualitza';
  const save=document.createElement('button');save.type='submit';save.className='secondary-button';save.textContent='Desa període';
  const status=document.createElement('p');status.className='metric-foot';status.setAttribute('role','status');
  form.append(startLabel,endLabel,preview,save,status);details.append(form);
  const values=()=>({start:new Date(start.value).toISOString(),end:new Date(end.value).toISOString()});
  preview.addEventListener('click',async()=>{try{if(!start.value||!end.value)throw new Error('Indica les dues dates.');const period=values();const result=await json(`/api/fermentations/${item.id}/period-preview?start=${encodeURIComponent(period.start)}&end=${encodeURIComponent(period.end)}`);status.textContent=`Durada ${Math.round(result.duration_new_seconds/3600)} h · ${result.photos_affected} fotos i ${result.readings_affected} lectures quedarien fora del període; no s’esborren. Espai corresponent: ${formatBytes(result.recoverable_bytes_estimate)}.`;}catch(error){status.textContent=error.message;}});
  form.addEventListener('submit',async event=>{event.preventDefault();save.disabled=true;try{if(!start.value||!end.value)throw new Error('Indica les dues dates.');await json(`/api/fermentations/${item.id}/period`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(values())});status.textContent='Període actualitzat. Les dades originals es conserven.';await refreshFermentation();}catch(error){status.textContent=error.message;}finally{save.disabled=false;}});
  return details;
}

function createArchiveTools(item){
  const details=document.createElement('details');details.className='archive-tools';const summary=document.createElement('summary');summary.textContent='Previsualitza l’arxivament intel·ligent';details.append(summary);
  const intro=document.createElement('p');intro.className='metric-foot';intro.textContent='Només per a fermentacions finalitzades. El ZIP complet es guarda primer a la Raspberry i es verifica abans de retirar fotografies intermèdies.';details.append(intro);
  const controls=document.createElement('div');controls.className='archive-controls';const label=document.createElement('label');label.textContent='Mostreig';const select=document.createElement('select');for(const minutes of [10,15,30,60]){const option=document.createElement('option');option.value=minutes;option.textContent=`Cada ${minutes} minuts`;option.selected=minutes===30;select.append(option);}label.append(select);const previewButton=document.createElement('button');previewButton.type='button';previewButton.className='secondary-button';previewButton.textContent='Calcula previsualització';controls.append(label,previewButton);details.append(controls);
  const results=document.createElement('div');results.className='archive-preview';details.append(results);
  previewButton.addEventListener('click',async()=>{previewButton.disabled=true;results.textContent='Calculant selecció…';try{const plan=await json(`/api/fermentations/${item.id}/archive-preview?sample_minutes=${select.value}`);renderArchivePreview(item,plan,results,previewButton,select);}catch(error){results.textContent=error.message;}finally{previewButton.disabled=false;}});
  return details;
}
function renderArchivePreview(item,plan,container,previewButton,select){
  container.replaceChildren();const summary=document.createElement('p');summary.textContent=`Originals: ${plan.original_count} · es conservaran: ${plan.kept_count} · s’eliminaran: ${plan.removed_count} · espai de fotos ${formatBytes(plan.original_bytes)} · estalvi brut estimat ${formatBytes(plan.estimated_savings_bytes)} (el ZIP complet continuarà ocupant espai fins que el descarreguis i n’esborris la còpia local).`;container.append(summary);
  const list=document.createElement('div');list.className='archive-photo-list';container.append(list);const checkboxes=[];
  plan.photos.filter(photo=>photo.camera_ok&&photo.filename).forEach(photo=>{const row=document.createElement('div');row.className='archive-photo';const keepLabel=document.createElement('label');keepLabel.className='archive-keep';const input=document.createElement('input');input.type='checkbox';input.checked=photo.keep;input.disabled=photo.required_reasons.length>0;input.dataset.photoId=photo.id;checkboxes.push(input);keepLabel.append(input);if(photo.photo_url){const image=document.createElement('img');image.loading='lazy';image.src=photo.photo_url;image.alt=`Fotografia ${fmtTime(photo.captured_at)}`;keepLabel.append(image);}const caption=document.createElement('span');caption.textContent=`${fmtTime(photo.captured_at)} · ${formatBytes(photo.size_bytes)}${photo.required_reasons.length?` · obligatòria: ${photo.required_reasons.join(', ')}`:''}`;keepLabel.append(caption);row.append(keepLabel);const importantLabel=document.createElement('label');importantLabel.className='archive-important';const important=document.createElement('input');important.type='checkbox';important.checked=Boolean(photo.important);importantLabel.append(important,document.createTextNode(' Important'));important.addEventListener('change',async()=>{important.disabled=true;try{await json(`/api/fermentations/${item.id}/photos/${photo.id}/important`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({important:important.checked})});input.checked=true;input.disabled=important.checked||photo.required_reasons.length>0;}catch(error){important.checked=!important.checked;window.alert(error.message);}finally{important.disabled=false;}});row.append(importantLabel);list.append(row);});
  const exportLink=document.createElement('a');exportLink.className='secondary-button';exportLink.href=`/api/fermentations/${item.id}/export`;exportLink.textContent='Descarrega el ZIP complet abans de continuar';container.append(exportLink);
  const confirmLabel=document.createElement('label');confirmLabel.className='archive-confirm';const confirm=document.createElement('input');confirm.type='checkbox';const text=document.createElement('span');text.textContent='He descarregat i comprovat el ZIP complet al meu dispositiu.';confirmLabel.append(confirm,text);container.append(confirmLabel);
  const archiveButton=document.createElement('button');archiveButton.type='button';archiveButton.className='secondary-button';archiveButton.textContent='Confirma i arxiva les fotos no seleccionades';archiveButton.disabled=true;confirm.addEventListener('change',()=>archiveButton.disabled=!confirm.checked);container.append(archiveButton);
  archiveButton.addEventListener('click',async()=>{if(!confirm.checked||!window.confirm('Arxiva aquesta fermentació? Es retiraran de la carpeta de fotos les imatges no seleccionades. La còpia ZIP completa es mantindrà a la Raspberry per recuperar-les.'))return;archiveButton.disabled=true;try{const result=await json(`/api/fermentations/${item.id}/archive`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({sample_minutes:Number(select.value),keep_photo_ids:checkboxes.filter(box=>box.checked).map(box=>Number(box.dataset.photoId)),confirmed_export_download:true})});const feedback=document.createElement('p');feedback.textContent=`Arxivada. ${result.removed_count} fotografies retirades; ZIP verificat de ${formatBytes(result.archive_bytes)} conservat a la Raspberry.`;container.append(feedback);await refreshFermentation();}catch(error){archiveButton.disabled=false;const feedback=document.createElement('p');feedback.textContent=`No s’ha pogut arxivar: ${error.message}`;container.append(feedback);}});
}

function showPage(name,writeHistory=true){
  let valid=['home','fermenter','fermentations','camera','settings','more'].includes(name)?name:'home';
  if(currentUiMode()==='simple'&&!['home','fermentations','settings','camera'].includes(valid))valid='home';
  if(valid!=='camera'&&timelapseTimer){clearInterval(timelapseTimer);timelapseTimer=null;$('timelapse-toggle').textContent='Reprodueix timelapse';}
  document.querySelectorAll('[data-page]').forEach(section=>{const selected=section.dataset.page===valid;section.hidden=!selected;section.classList.toggle('is-active',selected);});
  const selectedView=valid==='camera'||(valid==='settings'&&currentUiMode()==='advanced')?'more':valid;
  document.querySelectorAll(`[data-mode-nav="${currentUiMode()}"]`).forEach(button=>{const selected=button.dataset.view===selectedView;button.classList.toggle('is-active',selected);if(selected)button.setAttribute('aria-current','page');else button.removeAttribute('aria-current');});
  if(valid==='fermentations'&&currentUiMode()==='simple')document.querySelector('[data-fermentation-tab="archive"]')?.click();
  if(valid==='fermentations')void refreshFermentation(null,true);
  if(writeHistory)history.replaceState(null,'',`#${valid}`);
  if(valid==='home')drawChart(chartAmbientRows);
  if(valid==='fermenter'&&fermenterHistoryCache.readings.length)drawFermenterChart(fermenterHistoryCache.readings,fermenterHistoryCache.actions,Number($('fermenter-form').elements.target_c.value));
  if(valid==='camera'){drawGrowthChart(growthHistoryCache);void refreshCamera();}
  if(valid==='settings'){void refreshResources();void refreshPushState();}
  window.scrollTo({top:0,behavior:'auto'});
}

function syncUiMode(){
  const mode=currentUiMode(),select=$('ui-mode-preference');if(select)select.value=mode;
  const page=document.querySelector('[data-page]:not([hidden])')?.dataset.page;
  if(mode==='simple'&&!['home','fermentations','settings','camera'].includes(page))showPage('home');
  else if(mode==='advanced'&&page==='settings')showPage('more');
  if(document.querySelector('[data-page="fermentations"]:not([hidden])')&&mode==='simple')document.querySelector('[data-fermentation-tab="archive"]')?.click();
}
window.addEventListener('panettone:modechange',syncUiMode);

window.addEventListener('panettone:themechange',()=>{
  const page=document.querySelector('[data-page]:not([hidden])')?.dataset.page;
  if(page==='home')drawChart(chartAmbientRows);
  else if(page==='camera')drawGrowthChart(growthHistoryCache);
  else if(page==='fermenter'&&fermenterHistoryCache.readings.length)
    drawFermenterChart(fermenterHistoryCache.readings,fermenterHistoryCache.actions,Number($('fermenter-form').elements.target_c.value));
});

const formatBytes=value=>{if(!Number.isFinite(value))return 'No disponible';const units=['B','KB','MB','GB','TB'];let amount=value,index=0;while(amount>=1024&&index<units.length-1){amount/=1024;index++;}return `${amount.toFixed(index?1:0)} ${units[index]}`;};
async function refreshResources(){
  try{const data=await json('/api/resources'),system=data.system,app=data.application,disk=system.data_disk,memory=system.memory;
    $('resource-status').textContent=disk?`Disc de dades: ${formatBytes(disk.used_bytes)} ocupats de ${formatBytes(disk.total_bytes)} (${disk.used_percent}%) · ${formatBytes(disk.available_bytes)} disponibles.`:'No s’ha pogut llegir l’espai del disc.';
    const root=system.root_disk;const entries=[`Sistema: ${root?`${formatBytes(root.used_bytes)} de ${formatBytes(root.total_bytes)} ocupats (${root.used_percent}%) · ${formatBytes(root.available_bytes)} disponibles`:'No disponible'}`,`RAM: ${formatBytes(memory.used_bytes)} / ${formatBytes(memory.total_bytes)} (${memory.used_percent??'—'}%) · procés: ${formatBytes(memory.process_rss_bytes)}`,`Serveis: ${Object.entries(system.services||{}).map(([name,state])=>`${name} ${state}`).join(' · ')||'No disponible'}`,`Fotografies originals disponibles: ${app.photo_count??'—'} · ${formatBytes(app.photos_bytes)}`,`SQLite: ${formatBytes(app.sqlite_bytes)}`,`ZIPs d’arxivament locals: ${formatBytes(app.archives_bytes)} · còpies SQLite: ${formatBytes(app.backup_bytes)}`,`Fitxers temporals Panettone Lab: ${formatBytes(app.temporary_bytes)}`,`Logs: no consultables des del contenidor (Docker els conserva a stdout)`];
    $('resource-details').replaceChildren(...entries.map(text=>{const p=document.createElement('p');p.textContent=text;return p;}));
  }catch(error){$('resource-status').textContent=`No s’han pogut consultar els recursos: ${error.message}`;}
}
function base64ToBytes(value){const normalized=value.replace(/-/g,'+').replace(/_/g,'/');const raw=atob(normalized);return Uint8Array.from(raw,char=>char.charCodeAt(0));}
async function refreshPushState(){
  try{const data=await json('/api/push'),supported=window.isSecureContext&&'serviceWorker'in navigator&&'PushManager'in window&&'Notification'in window;
    if(!supported){$('push-status').textContent='Aquest navegador o origen no admet notificacions push. Cal HTTPS segur; a iPhone, instal·la la PWA a la pantalla d’inici (iOS/iPadOS 16.4 o posterior).';$('push-enable').disabled=true;return;}
    const subscription=await (await navigator.serviceWorker.ready).pushManager.getSubscription();
    $('push-status').textContent=!data.configured?'El servidor encara no té les claus VAPID configurades.':subscription?`Actives en aquest dispositiu · permís ${Notification.permission} · ${data.subscription_count} dispositiu(s) registrat(s).`: `Disponibles · permís ${Notification.permission} · ${data.subscription_count} dispositiu(s) registrat(s).`;
    $('push-enable').disabled=!data.configured||Notification.permission==='denied';$('push-test').disabled=!data.configured||!subscription;$('push-disable').hidden=!subscription;
    for(const input of document.querySelectorAll('[data-push-category]'))input.checked=Boolean(data.preferences[`${input.dataset.pushCategory}_enabled`]);
    const deviceSummary=(data.devices||[]).map((device,index)=>`Dispositiu ${index+1}: subscrit ${new Date(device.created_at).toLocaleString('ca-ES')}${device.last_sent_at?` · darrer enviament ${new Date(device.last_sent_at).toLocaleString('ca-ES')}`:''}${device.last_error?` · error ${device.last_error}`:''}`).join(' · ');
    if(data.last_notification||deviceSummary)$('push-feedback').textContent=[deviceSummary,data.last_notification?`Darrera notificació enviada: ${new Date(data.last_notification.sent_at).toLocaleString('ca-ES')} · ${data.last_notification.category}.`:null].filter(Boolean).join(' · ');
  }catch(error){$('push-status').textContent=`Estat de notificacions no disponible: ${error.message}`;}
}
document.querySelectorAll('[data-push-category]').forEach(input=>input.addEventListener('change',async()=>{try{const prefs=Object.fromEntries([...document.querySelectorAll('[data-push-category]')].map(item=>[item.dataset.pushCategory,item.checked]));await json('/api/push/preferences',{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify(prefs)});}catch(error){$('push-feedback').textContent=error.message;}}));
$('push-enable').addEventListener('click',async()=>{
  $('push-feedback').textContent='Demanant permís i activant el dispositiu…';
  try{const permission=await Notification.requestPermission();if(permission!=='granted'){ $('push-feedback').textContent=permission==='denied'?'Permís denegat. Canvia’l a la configuració del navegador.':'Activació cancel·lada.';await refreshPushState();return;}
    const data=await json('/api/push'),registration=await navigator.serviceWorker.ready;
    const subscription=await registration.pushManager.subscribe({userVisibleOnly:true,applicationServerKey:base64ToBytes(data.public_key)});
    await json('/api/push/subscriptions',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(subscription)});$('push-feedback').textContent='Notificacions activades en aquest dispositiu.';await refreshPushState();
  }catch(error){$('push-feedback').textContent=`No s’han pogut activar les notificacions: ${error.message}`;}
});
$('push-test').addEventListener('click',async()=>{try{$('push-feedback').textContent='Enviant notificació de prova…';const sub=await (await navigator.serviceWorker.ready).pushManager.getSubscription();const result=await json('/api/push/test',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({endpoint:sub?.endpoint})});$('push-feedback').textContent=`Prova enviada a ${result.sent} dispositiu(s).`;await refreshPushState();}catch(error){$('push-feedback').textContent=`Error en la prova: ${error.message}`;}});
$('push-disable').addEventListener('click',async()=>{try{const sub=await (await navigator.serviceWorker.ready).pushManager.getSubscription();if(sub){await json('/api/push/subscriptions',{method:'DELETE',headers:{'Content-Type':'application/json'},body:JSON.stringify({endpoint:sub.endpoint})});await sub.unsubscribe();}$('push-feedback').textContent='Notificacions desactivades en aquest dispositiu.';await refreshPushState();}catch(error){$('push-feedback').textContent=error.message;}});

let exportInProgress=false;
if(document.addEventListener)document.addEventListener('click',async event=>{
  const link=event.target.closest('a.export-active, .history-item a[href*="/export"]');if(!link)return;event.preventDefault();
  if(exportInProgress)return;const url=link.dataset.exportUrl||link.getAttribute('href');if(!url||url==='#')return;
  exportInProgress=true;const feedback=$('export-feedback');if(feedback)feedback.textContent='Preparant el ZIP…';link.setAttribute('aria-busy','true');
  const exportWindow=window.open('about:blank','_blank');
  try{const response=await fetch(url,{credentials:'same-origin'});if(response.status===401){if(exportWindow)exportWindow.close();location.href='/login';return;}if(!response.ok)throw new Error(`HTTP ${response.status}`);
    const blob=await response.blob(),name=(response.headers.get('Content-Disposition')?.match(/filename="?([^";]+)"?/i)||[])[1]||`panettone_lab_${new Date().toISOString().slice(0,10)}.zip`;
    const file=new File([blob],name,{type:'application/zip'});const objectUrl=URL.createObjectURL(blob);
    if(exportWindow&&!exportWindow.closed){
      const doc=exportWindow.document;doc.title='Exportació · Panettone Lab';doc.body.replaceChildren();
      const style=doc.createElement('style');style.textContent='body{font:16px system-ui;max-width:620px;margin:12vh auto;padding:24px;color:#173b32;background:#f6f8f5}a,button{display:inline-block;margin:8px 8px 8px 0;padding:12px 16px;border:1px solid #d7e4dc;border-radius:10px;background:white;color:#174c42;font:inherit;text-decoration:none}';doc.head.append(style);
      const title=doc.createElement('h1');title.textContent='ZIP preparat';const note=doc.createElement('p');note.textContent='Desa el fitxer o comparteix-lo. Tanca aquesta pestanya i torna a Panettone Lab quan vulguis.';
      const download=doc.createElement('a');download.href=objectUrl;download.download=name;download.textContent='Descarrega el ZIP';
      const share=doc.createElement('button');share.type='button';share.textContent='Comparteix…';share.hidden=!(exportWindow.navigator.share&&exportWindow.navigator.canShare&&exportWindow.navigator.canShare({files:[file]}));
      share.addEventListener('click',async()=>{try{await exportWindow.navigator.share({files:[file],title:'Exportació Panettone Lab'});}catch(error){if(error.name!=='AbortError')note.textContent=`No s’ha pogut obrir el full de compartir: ${error.message}`;}});
      const back=doc.createElement('a');back.href='/#fermentations';back.textContent='Torna a Panettone Lab';doc.body.append(title,note,download,share,back);
      if(feedback)feedback.textContent='ZIP preparat en una pestanya separada. Panettone Lab continua obert.';
    }else if(feedback){feedback.replaceChildren(document.createTextNode('ZIP preparat. Desa’l des d’aquí: '));const download=document.createElement('a');download.href=objectUrl;download.download=name;download.target='_blank';download.rel='noopener';download.textContent='Descarrega ZIP';feedback.append(download);if(navigator.share&&navigator.canShare&&navigator.canShare({files:[file]})){const share=document.createElement('button');share.type='button';share.className='secondary-button';share.textContent='Comparteix…';share.addEventListener('click',async()=>{try{await navigator.share({files:[file],title:'Exportació Panettone Lab'});}catch(error){if(error.name!=='AbortError')feedback.append(document.createTextNode(` Error: ${error.message}`));}});feedback.append(share);}}
    else{const link=document.createElement('a');link.href=objectUrl;link.target='_blank';link.rel='noopener';link.textContent='Obre el ZIP';document.body.append(link);}
    setTimeout(()=>URL.revokeObjectURL(objectUrl),10*60*1000);
  }catch(error){if(exportWindow&&!exportWindow.closed){exportWindow.document.body.textContent=error.message;const back=exportWindow.document.createElement('a');back.href='/#fermentations';back.textContent='Torna a Panettone Lab';exportWindow.document.body.append(back);}if(error.name==='AbortError'){if(feedback)feedback.textContent='Exportació cancel·lada. Panettone Lab continua obert.';}else if(feedback)feedback.textContent=`No s’ha pogut preparar el ZIP: ${error.message}`;
  }finally{link.removeAttribute('aria-busy');exportInProgress=false;}
});
document.querySelectorAll('[data-view]').forEach(button=>button.addEventListener('click',()=>showPage(button.dataset.view)));
document.querySelectorAll('[data-go]').forEach(button=>button.addEventListener('click',()=>{
  showPage(button.dataset.go);
  const target=button.dataset.open?document.getElementById(button.dataset.open):null;
  if(target){target.open=true;requestAnimationFrame(()=>target.scrollIntoView({behavior:'smooth',block:'center'}));}
}));
window.addEventListener('hashchange',()=>showPage(location.hash.slice(1),false));
document.querySelectorAll('[data-fermentation-tab]').forEach(button=>button.addEventListener('click',()=>{
  const name=button.dataset.fermentationTab;
  document.querySelectorAll('[data-fermentation-tab]').forEach(tab=>{const selected=tab===button;tab.classList.toggle('is-selected',selected);tab.setAttribute('aria-selected',String(selected));});
  document.querySelectorAll('[data-fermentation-panel]').forEach(panel=>panel.hidden=panel.dataset.fermentationPanel!==name);
}));
document.querySelector('#fermentation-sort')?.addEventListener('change',renderFermentations);

function cssToken(name,fallback){
  if(typeof getComputedStyle!=='function'||!document.documentElement)return fallback;
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim()||fallback;
}

function drawChart(rows) {
  const canvas=$('chart'),box=canvas.getBoundingClientRect(),dpr=window.devicePixelRatio||1;
  if(!box.width||!box.height)return;
  canvas.width=box.width*dpr;canvas.height=box.height*dpr;
  const ctx=canvas.getContext('2d');ctx.scale(dpr,dpr);lastChartPoints=[];
  const w=box.width,h=box.height,p={l:48,r:58,t:16,b:28};
  const sessionStart=chartSessionDomain?Date.parse(chartSessionDomain.started_at):null,sessionEnd=chartSessionDomain?(chartSessionDomain.ended_at?Date.parse(chartSessionDomain.ended_at):Date.now()):null;
  const inSession=row=>!chartSessionDomain||(Date.parse(row.captured_at)>=sessionStart&&Date.parse(row.captured_at)<=sessionEnd);
  const ambient=rows.filter(row=>Number.isFinite(Date.parse(row.captured_at))&&inSession(row));
  const dough=chartProbeRows.filter(row=>Number.isFinite(Date.parse(row.captured_at))&&inSession(row));
  const validRows=(data,key)=>data.filter(row=>row.sensor_ok&&Number.isFinite(Number(row[key]))&&row[key]!==null);
  const ambientTemp=chartSeriesVisible.ambient?validRows(ambient,'temperature_c'):[],doughTemp=chartSeriesVisible.dough?validRows(dough,'temperature_c'):[],humidity=chartSeriesVisible.humidity?validRows(ambient,'humidity_rh'):[];
  const growth=chartSeriesVisible.growth?chartGrowthRows.filter(inSession):[];
  const temperatures=[...ambientTemp,...doughTemp].map(row=>Number(row.temperature_c));
  const humidities=humidity.map(row=>Number(row.humidity_rh));
  const all=[...ambientTemp,...doughTemp,...humidity,...growth].sort((a,b)=>Date.parse(a.captured_at)-Date.parse(b.captured_at));
  const hasData=all.length>0;
  $('chart-empty').textContent=!Object.values(chartSeriesVisible).some(Boolean)?'Activa almenys una sèrie per veure les dades.':(rows.length||dough.length)?'No hi ha cap valor vàlid de sensor en aquest període.':'Encara no hi ha lectures en aquest període.';
  $('chart-empty').style.display=hasData?'none':'grid';
  renderChartTable(ambientTemp,doughTemp,humidity,growth);
  if(!hasData){lastChartDomain=[0,1];return;}
  const bounds=(values,pad,fallback)=>values.length?[Math.floor(values.reduce((a,b)=>Math.min(a,b))-pad),Math.ceil(values.reduce((a,b)=>Math.max(a,b))+pad)]:fallback;
  const [tMin,tMax]=bounds(temperatures,1,[0,1]),[hMin,hMax]=bounds(humidities,5,[0,1]);
  const times=all.map(row=>Date.parse(row.captured_at));
  const [first,last]=chartSessionDomain?[sessionStart,sessionEnd]:[times[0],times.at(-1)];
  lastChartDomain=[first,last];
  lastChartPoints=[...ambientTemp.map(row=>({series:'Cambra',row,key:'temperature_c',unit:'°C'})),...doughTemp.map(row=>({series:'Massa',row,key:'temperature_c',unit:'°C'})),...humidity.map(row=>({series:'Humitat',row,key:'humidity_rh',unit:'%'})),...growth.map(row=>({series:'Creixement',row,key:'factor',unit:'×'}))];
  const plot=(value,min,max)=>max===min?.5:(value-min)/(max-min);
  ctx.font='10px sans-serif';ctx.fillStyle=cssToken('--chart-label','#596c62');ctx.strokeStyle=cssToken('--chart-grid','#e8ece9');ctx.lineWidth=1;
  for(let i=0;i<4;i++){
    const y=p.t+(h-p.t-p.b)*i/3;
    ctx.beginPath();ctx.moveTo(p.l,y);ctx.lineTo(w-p.r,y);ctx.stroke();
    if(temperatures.length)ctx.fillText(`${(tMax-(tMax-tMin)*i/3).toFixed(1)}°`,1,y+3);
    if(humidities.length)ctx.fillText(`${(hMax-(hMax-hMin)*i/3).toFixed(0)}%`,w-p.r+4,y+3);
  }
  if(!temperatures.length)ctx.fillText('Sense °C',0,p.t-4);
  if(!humidities.length)ctx.fillText('Sense %',w-p.r+2,p.t-4);
  const growthMin=1,growthMax=Math.max(3,Math.ceil(growth.reduce((a,row)=>Math.max(a,row.factor),1)));
  if(growth.length){ctx.fillStyle=cssToken('--chart-growth','#8056a8');for(let i=0;i<3;i++){const factor=growthMax-(growthMax-growthMin)*i/2,y=p.t+(h-p.t-p.b)*i/2;ctx.fillText(`×${factor.toFixed(0)}`,w-p.r-36,y+3);}}
  const series=(data,key,min,max,color)=>{
    ctx.strokeStyle=color;ctx.lineWidth=2;ctx.lineJoin='round';ctx.beginPath();let started=false,previous=null;
    const maxGap=window.PanettoneChartState.gapLimit(data);
    data.forEach(row=>{const value=Number(row[key]),time=Date.parse(row.captured_at);
      if(!row.sensor_ok||row[key]===null||!Number.isFinite(value)){started=false;previous=null;return;}
      if(previous!==null&&time-previous>maxGap)started=false;
      const x=p.l+(w-p.l-p.r)*plot(time,first,last),y=p.t+(h-p.t-p.b)*(1-plot(value,min,max));
      if(!started){ctx.moveTo(x,y);started=true}else ctx.lineTo(x,y);previous=time;
    });ctx.stroke();
  };
  if(ambientTemp.length)series(ambient,'temperature_c',tMin,tMax,cssToken('--chart-temperature','#d77d2b'));
  if(doughTemp.length)series(dough,'temperature_c',tMin,tMax,cssToken('--chart-dough','#557dce'));
  if(humidity.length)series(ambient,'humidity_rh',hMin,hMax,cssToken('--chart-humidity','#32906b'));
  if(growth.length){
    ctx.strokeStyle=cssToken('--chart-growth','#8056a8');ctx.lineWidth=2;ctx.beginPath();let started=false,previous=null;const maxGap=window.PanettoneChartState.gapLimit(growth,300000);
    growth.forEach(row=>{const time=Date.parse(row.captured_at);if(previous!==null&&time-previous>maxGap)started=false;const x=p.l+(w-p.l-p.r)*plot(time,first,last),y=p.t+(h-p.t-p.b)*(1-plot(row.factor,growthMin,growthMax));if(started)ctx.lineTo(x,y);else ctx.moveTo(x,y);started=true;previous=time;});ctx.stroke();
    ctx.fillStyle=cssToken('--chart-growth','#8056a8');for(const row of growth){ctx.beginPath();ctx.arc(p.l+(w-p.l-p.r)*plot(Date.parse(row.captured_at),first,last),p.t+(h-p.t-p.b)*(1-plot(row.factor,growthMin,growthMax)),2.5,0,Math.PI*2);ctx.fill();}
  }
  if(chartCursorTime!==null&&!$('chart-tooltip').hidden&&Number.isFinite(chartCursorTime)){
    const cursorX=p.l+(w-p.l-p.r)*plot(Math.max(first,Math.min(last,chartCursorTime)),first,last);
    ctx.save();ctx.strokeStyle=cssToken('--chart-cursor','#526e62');ctx.lineWidth=1.5;ctx.setLineDash([4,3]);
    ctx.beginPath();ctx.moveTo(cursorX,p.t);ctx.lineTo(cursorX,h-p.b);ctx.stroke();ctx.restore();
  }
  ctx.fillStyle=cssToken('--chart-label','#74837e');
  if(chartSessionDomain){const totalHours=Math.max(0,(last-first)/3600000),step=Math.max(1,Math.ceil(totalHours/Math.max(2,Math.floor((w-p.l-p.r)/48))));for(let hour=0;hour<=totalHours;hour+=step){const x=p.l+(w-p.l-p.r)*hour/Math.max(totalHours,1);ctx.fillText(`${hour} h`,Math.min(w-p.r-25,x),h-4);}}
  else{const label=time=>new Intl.DateTimeFormat('ca-ES',{hour:'2-digit',minute:'2-digit'}).format(new Date(time));ctx.fillText(label(first),p.l,h-4);ctx.fillText(label(last),Math.max(p.l,w-p.r-35),h-4);}
}

document.querySelectorAll('[data-chart-series]').forEach(button=>button.addEventListener('click',()=>{
  const key=button.dataset.chartSeries;chartSeriesVisible[key]=!chartSeriesVisible[key];
  button.setAttribute('aria-pressed',String(chartSeriesVisible[key]));button.classList.toggle('is-muted',!chartSeriesVisible[key]);drawChart(chartAmbientRows);
  if(lastChartPoints.length)showChartTooltipTime(chartCursorTime??latestChartTime());
  else $('chart-tooltip-content').textContent='Activa una sèrie per consultar-ne els valors.';
}));
$('chart').addEventListener('pointermove',event=>{if(event.pointerType==='touch'){chartTooltipPinned=true;showChartTooltipAt(event,true);}else showChartTooltipAt(event,false);});
$('chart').addEventListener('pointerdown',event=>{chartTooltipPinned=event.pointerType==='touch';showChartTooltipAt(event,true);});
$('chart').addEventListener('keydown',event=>{if(!['ArrowLeft','ArrowRight','Escape'].includes(event.key))return;event.preventDefault();if(event.key==='Escape'){chartTooltipPinned=false;const latest=lastChartPoints.length?latestChartTime():null;if(latest!==null)showChartTooltipTime(latest);return;}if(!lastChartPoints.length)return;chartKeyboardTime=chartKeyboardTime??lastChartDomain[0];chartKeyboardTime=Math.max(lastChartDomain[0],Math.min(lastChartDomain[1],chartKeyboardTime+(event.key==='ArrowRight'?60000:-60000)));chartTooltipPinned=true;showChartTooltipTime(chartKeyboardTime,true);});
function showChartTooltipAt(event,syncPhoto){const rect=$('chart').getBoundingClientRect(),ratio=Math.max(0,Math.min(1,(event.clientX-rect.left-48)/(rect.width-48-58)));showChartTooltipTime(lastChartDomain[0]+(lastChartDomain[1]-lastChartDomain[0])*ratio,syncPhoto);}
function showChartTooltipTime(target,syncPhoto=false){
  if(!lastChartPoints.length)return;
  chartCursorTime=target;
  const groups=['Cambra','Massa','Humitat','Creixement'],maxDeltas={Cambra:90000,Massa:180000,Humitat:90000,Creixement:180000};
  const chosen=[];
  for(const name of groups){const candidates=lastChartPoints.filter(point=>point.series===name).map(point=>({...point,delta:Math.abs(Date.parse(point.row.captured_at)-target)})).sort((a,b)=>a.delta-b.delta);const point=candidates[0];
    if(point&&point.delta<=maxDeltas[name]){const value=Number(point.row[point.key]).toLocaleString('ca-ES',{maximumFractionDigits:2}),initial={Cambra:'C',Massa:'M',Humitat:'H',Creixement:'G'}[name];chosen.push({name,text:`${initial}: ${name==='Creixement'?'×':''}${value}${name==='Creixement'?'':' '+point.unit}`});}
  }
  const photo=window.PanettoneChartState.nearest(simplePhotoRows,new Date(target).toISOString(),180000);
  if(photo&&syncPhoto){const index=simplePhotoRows.findIndex(row=>String(row.id)===String(photo.id));if(index>=0){simplePhotoIndex=index;simplePhotoFollowsLatest=index===simplePhotoRows.length-1&&target>=Date.parse(photo.captured_at);renderSimpleDashboard();}}
  const content=$('chart-tooltip-content');content.replaceChildren();
  const elapsed=chartSessionDomain?durationBetween(chartSessionDomain.started_at,new Date(target).toISOString()):new Date(target).toLocaleTimeString('ca-ES',{hour:'2-digit',minute:'2-digit'});
  const time=document.createElement('strong');time.className='chart-tooltip-time';time.textContent=elapsed;content.append(time);
  for(const item of chosen){const value=document.createElement('span');value.className=`chart-tooltip-value chart-tooltip-${item.name.toLowerCase()}`;value.textContent=item.text;content.append(value);}
  if(!chosen.length){const empty=document.createElement('span');empty.textContent='No hi ha mostres a prop d’aquest instant.';content.append(empty);}
  if(photo){const photoTime=document.createElement('span');photoTime.className='chart-tooltip-photo';photoTime.textContent=fmtTime(photo.captured_at);content.append(photoTime);}
  $('chart-tooltip').hidden=false;
  drawChart(chartAmbientRows);
}

function latestChartTime(){
  return lastChartPoints.reduce((latest,p)=>Math.max(latest,Date.parse(p.row.captured_at)),-Infinity);
}

function renderChartTable(ambientTemp,doughTemp,humidity,growth=[]){
  const body=$('chart-data-body'),points=[];
  for(const [label,rows,key,unit] of [['Cambra',ambientTemp,'temperature_c','°C'],['Massa',doughTemp,'temperature_c','°C'],['Humitat relativa',humidity,'humidity_rh','%'],['Creixement',growth,'factor','×']]){
    rows.slice(-12).forEach(row=>points.push({label,time:row.captured_at,value:Number(row[key]),unit}));
  }
  points.sort((a,b)=>Date.parse(b.time)-Date.parse(a.time));body.replaceChildren();
  if(!points.length){const tr=document.createElement('tr'),td=document.createElement('td');td.colSpan=3;td.textContent='Encara no hi ha valors vàlids disponibles.';tr.append(td);body.append(tr);return;}
  for(const point of points){const tr=document.createElement('tr');for(const value of [point.label,new Date(point.time).toLocaleString('ca-ES'),`${point.value.toLocaleString('ca-ES',{maximumFractionDigits:1})} ${point.unit}`]){const td=document.createElement('td');td.textContent=value;tr.append(td);}body.append(tr);}
}

const probeLabels={disabled:'Sonda desactivada',paused:'Registre automàtic aturat',waiting:'Esperant primera lectura',stale:'Lectura antiga',token_not_configured:'Falta configurar el token al servidor',timeout:'Sonda sense resposta',connection_failed:'Sense connexió amb la sonda',authentication_failed:'Token de sonda incorrecte',invalid_sensor_reading:'Lectura de sonda no vàlida',unexpected_sensor:'Sonda diferent de l’esperada',repeated_or_regressed_sample:'La sonda repeteix una mostra antiga'};
function renderProbeTemperature(value){
  const metric=$('dough-temperature'),unit=document.createElement('small');unit.textContent='°C';
  metric.replaceChildren(document.createTextNode(Number.isFinite(value)?value.toFixed(1):'—'),unit);
}
async function refreshProbe(){
  const sequence=++probeRefreshSequence;
  const controller=new AbortController(),timeout=setTimeout(()=>controller.abort(),8000);
  try{
    // A historical chart selection must never replace the live probe reading.
    const status=await json('/api/probe',{signal:controller.signal});
    if(sequence!==probeRefreshSequence)return;
    const valid=status.valid && status.temperature_c!=null && Number.isFinite(Number(status.temperature_c));
    if(valid){
      lastKnownProbeReading={temperature_c:Number(status.temperature_c),captured_at:status.last_attempt_at};
    }else if(!lastKnownProbeReading){
      const rows=await json('/api/probe/readings?hours=24',{signal:controller.signal});
      if(sequence!==probeRefreshSequence)return;
      lastKnownProbeReading=rows.reverse().find(row=>row.sensor_ok && row.temperature_c!=null && Number.isFinite(Number(row.temperature_c)))||null;
    }
    renderProbeTemperature(lastKnownProbeReading?.temperature_c??null);
    $('dough-temperature-status').textContent=lastKnownProbeReading
      ?`${valid?'Darrera lectura':'Darrera lectura vàlida'} · ${fmtTime(lastKnownProbeReading.captured_at)} · ${ageText(lastKnownProbeReading.captured_at)}${valid?'':` · ${probeLabels[status.state]||'sonda sense actualitzar'}`}`
      :(probeLabels[status.state]||'Sonda no disponible');
    if(!$('probe-form').dataset.dirty){$('probe-enabled').checked=status.config.enabled;$('probe-url').value=status.config.url;}
    $('probe-config-status').textContent=status.config.token_configured?'Token de lectura configurat al servidor':'Cal configurar DOUGH_PROBE_TOKEN al servidor';
    drawChart(chartAmbientRows);
  }catch(error){if(sequence===probeRefreshSequence){renderProbeTemperature(lastKnownProbeReading?.temperature_c??null);$('dough-temperature-status').textContent=lastKnownProbeReading?`Darrera lectura vàlida · ${fmtTime(lastKnownProbeReading.captured_at)} · ${ageText(lastKnownProbeReading.captured_at)} · no s’ha pogut actualitzar`:'No s’ha pogut consultar la sonda';}}
  finally{clearTimeout(timeout);}
}

function drawGrowthChart(rows) {
  const canvas=$('growth-chart'),box=canvas.getBoundingClientRect(),dpr=window.devicePixelRatio||1;
  canvas.width=box.width*dpr;canvas.height=box.height*dpr;
  const ctx=canvas.getContext('2d');ctx.scale(dpr,dpr);
  const ref=allPhotos.find(p=>String(p.id)===String(selectedReferenceId)),end=photoLibrary.find(p=>String(p.id)===String(selectedFinalId));
  const series=ref&&end&&!calibrationDirty?PanettoneCameraState.series(rows,ref,end):[];
  const valid=series.filter(p=>Number.isFinite(p.growth_score));
  $('growth-empty').textContent=calibrationDirty?'Desa el calibratge per mostrar les estimacions.':'Encara no hi ha deteccions fiables en aquest interval.';
  $('growth-empty').style.display=valid.length?'none':'grid';
  const analyzed=series.filter(p=>!['pending','uncalibrated'].includes(p.measurement?.quality));
  $('growth-coverage').textContent=series.length?`${analyzed.length}/${series.length} fotografies analitzades · ${valid.length} vàlides (${Math.round(100*valid.length/series.length)}% de cobertura) · ${fmtTime(ref.captured_at)} – ${fmtTime(end.captured_at)}`:'';
  const markers=$('growth-milestones');markers.replaceChildren();
  for(const item of ref?PanettoneCameraState.milestones(series,ref):[]){const text=document.createElement('p');const minutes=Math.floor(item.elapsed_seconds/60);text.textContent=`${item.threshold===100?'Duplicació ×2':'Triplicació ×3'} · ${fmtTime(item.captured_at)} · ${Math.floor(minutes/60)} h ${minutes%60} min · +${item.percent.toFixed(0)}%. Primera fotografia vàlida que supera el llindar.`;markers.append(text);}
  if(!valid.length||!box.width)return;
  const w=box.width,h=box.height,p={l:44,r:14,t:18,b:30};
  const low=Math.floor(Math.min(0,...valid.map(x=>x.growth_score))/25)*25,high=Math.max(100,Math.ceil(Math.max(...valid.map(x=>x.growth_score))/25)*25);
  const first=new Date(ref.captured_at).getTime(),last=new Date(end.captured_at).getTime(),span=Math.max(1,last-first);
  const xAt=at=>p.l+(w-p.l-p.r)*(new Date(at).getTime()-first)/span,yAt=value=>p.t+(h-p.t-p.b)*(1-(value-low)/(high-low));
  ctx.font='11px sans-serif';ctx.fillStyle=cssToken('--chart-label','#74877d');ctx.strokeStyle=cssToken('--chart-grid','#e0e9e3');ctx.lineWidth=1;
  for(let n=0;n<5;n++){const value=low+(high-low)*n/4,y=yAt(value);ctx.beginPath();ctx.moveTo(p.l,y);ctx.lineTo(w-p.r,y);ctx.stroke();ctx.fillText(`${value.toFixed(0)}%`,1,y+3);}
  for(const threshold of [100,200])if(threshold<=high){ctx.setLineDash([4,4]);ctx.strokeStyle=cssToken('--chart-milestone','#c39b5e');ctx.beginPath();ctx.moveTo(p.l,yAt(threshold));ctx.lineTo(w-p.r,yAt(threshold));ctx.stroke();ctx.setLineDash([]);}
  ctx.strokeStyle=cssToken('--chart-growth','#3e9375');ctx.lineWidth=2;ctx.beginPath();let penDown=false;
  const times=series.map((r,i)=>i?new Date(r.captured_at)-new Date(series[i-1].captured_at):null).filter(t=>t>0).sort((a,b)=>a-b);
  const maxGap=times.length?Math.max(180000,times[Math.floor(times.length/2)]*2.5):Infinity;
  series.forEach((row,index)=>{if(!Number.isFinite(row.growth_score)){penDown=false;return;}if(index&&new Date(row.captured_at)-new Date(series[index-1].captured_at)>maxGap)penDown=false;const x=xAt(row.captured_at),y=yAt(row.growth_score);if(penDown)ctx.lineTo(x,y);else ctx.moveTo(x,y);penDown=true;});ctx.stroke();
  ctx.fillStyle=cssToken('--chart-growth','#3e9375');for(const row of valid){ctx.beginPath();ctx.arc(xAt(row.captured_at),yAt(row.growth_score),2,0,Math.PI*2);ctx.fill();}
  for(const mark of PanettoneCameraState.milestones(series,ref)){ctx.fillStyle=cssToken('--chart-milestone','#b58138');ctx.beginPath();ctx.arc(xAt(mark.captured_at),yAt(mark.percent),4,0,Math.PI*2);ctx.fill();}
  ctx.fillStyle=cssToken('--chart-label','#74877d');ctx.fillText(fmtTime(ref.captured_at),p.l,h-5);ctx.fillText(fmtTime(end.captured_at),Math.max(p.l,w-p.r-95),h-5);
}
function growthFor(photo){
  if(!photo||!growthCalibration||calibrationDirty||!displayCalibrationSignature||photo.analysisSignature!==displayCalibrationSignature)return null;
  const manual=photo.manual_measurement;
  if(manual?.valid&&Number.isFinite(manual.percent)&&Number.isFinite(manual.factor))return {...manual,surface:manual.surface_y_ratio,source:'manual'};
  const result=photo.measurement;
  if(!result?.valid||!Number.isFinite(result.percent)||!Number.isFinite(result.factor))return null;
  return {...result,surface:result.surface_y_ratio,source:'automatic'};
}
function detectionExplanation(measurement){
  const reasons={
    insufficient_vertical_resolution:'La imatge no ofereix prou detall vertical del recipient.',
    insufficient_spatial_support:'La vora candidata no continua per prou zones interiors; podria ser un reflex.',
    ambiguous_surface:'Les vores candidates no coincideixen prou entre les zones analitzades.',
    sudden_change:'El canvi respecte de la fotografia anterior és massa gran; s’omet per evitar un salt no fiable.',
    image_geometry_changed:'La mida de la imatge ha canviat respecte de la referència.',
    reference_image_unavailable:'No s’ha pogut llegir la fotografia de referència.',
    image_unavailable:'No s’ha pogut llegir aquesta fotografia.',
    capture_failed:'La captura ha fallat o no té una imatge vàlida.',
    pending:'L’anàlisi d’aquesta fotografia encara està pendent.',
    calibration_required:'Calibratge necessari per calcular l’alçada.'
  };
  return reasons[measurement?.reason]||'No s’ha pogut determinar la superfície amb prou fiabilitat.';
}
function renderGrowth(){
  const photo=photoLibrary.find(p=>String(p.id)===String(selectedFinalId));
  const result=currentImageReady?growthFor(photo):null;
  const pending=!calibrationDirty&&(!currentImageReady||photo?.measurement?.quality==='pending');
  const percent=result?`${result.percent>=0?'+':''}${result.percent.toFixed(0)}%`:'—';
  const factor=result?`×${result.factor.toFixed(2).replace('.',',')}`:pending?'Processant…':photo?.measurement?.quality==='uncertain'?'Detecció dubtosa':'No detectable';
  const threshold=PanettoneCameraState.thresholdState(result?.percent);
  $('growth-overlay').className=`growth-overlay ${threshold}`;
  $('growth-overlay-percent').textContent=percent;$('growth-overlay-factor').textContent=factor;
  $('growth-overlay-milestone').textContent=threshold==='tripled'?'Massa triplicada':threshold==='doubled'?'Massa duplicada':'';
  $('growth-level').textContent=calibrationDirty?'Calibratge pendent de desar':result?(threshold==='tripled'?'Massa triplicada':threshold==='doubled'?'Massa duplicada':'Creixement visual'):pending?'Analitzant la seqüència…':'Sense detecció fiable';
  $('growth-detail').textContent=result?`${fmtTime(photo.captured_at)} · ${photo.archived_at?'Anàlisi guardada abans de l’arxivament; original al ZIP':result.quality==='manual_reference'?'Referència manual':result.source==='manual'?'Mesura manual':'Detecció automàtica'} · estimació d’alçada`:calibrationDirty?'Desa els ajustos per recalcular.':detectionExplanation(photo?.measurement);
  $('growth-change').textContent=growthCalibration?.captured_at?`Referència · ${fmtTime(growthCalibration.captured_at)}`:'Cal calibrar';
  $('comparison-growth').textContent=calibrationDirty?'Calibratge pendent de desar':result?`${result.source==='manual'?'Mesura manual':'Detecció automàtica'} · ${percent} · ${factor}`:pending?'Calculant aquesta fotografia…':'— · No detectable';
  $('current-surface-line').hidden=!result||Boolean(manualSurfaceDraft);
  if(result)$('current-surface-line').style.top=`${result.surface*100}%`;
  $('manual-correction-toggle').disabled=!photo||!currentImageReady||!growthCalibration||calibrationDirty;
  $('manual-correction-toggle').textContent=photo?.manual_measurement?.valid?'Modificar correcció manual':'Corregir superfície';
  $('manual-correction-toggle').setAttribute('aria-pressed',String(Boolean(manualSurfaceDraft)));
  $('manual-provenance').textContent=photo?.manual_measurement?.valid?`Mesura manual · ${fmtTime(photo.manual_measurement.created_at)}`:'';
  $('manual-correction-delete').hidden=!photo?.manual_measurement?.valid;
  $('manual-surface-line').hidden=!manualSurfaceDraft||!currentImageReady;
  if(manualSurfaceDraft)$('manual-surface-line').style.top=`${manualSurfaceDraft*100}%`;
  updateManualPreview();
  $('baseline-button').disabled=!photo;
  const selectedMeasurement=photo?.manual_measurement?.valid?photo.manual_measurement:photo?.measurement?.valid?photo.measurement:null;
  const measurementPrefix=photo?.manual_measurement?.valid?'manual · ':'';
  $('timeline-selection-label').textContent=photo?`${fmtTime(photo.captured_at)} · ${selectedMeasurement?`${measurementPrefix}${selectedMeasurement.percent>=0?'+':''}${selectedMeasurement.percent.toFixed(0)}%`:'—'}`:'—';
  renderCalibrationGuides();
}
function renderTimelineMarkers(){
  const host=$('timeline-markers');if(!host)return;host.replaceChildren();
  const markers=PanettoneCameraState.markers(growthHistoryCache||[]).filter(item=>photoLibrary.some(photo=>String(photo.id)===String(item.photo_id)));
  host.hidden=!markers.length;
  for(const marker of markers){const button=document.createElement('button');button.type='button';button.className=`timeline-marker ${marker.kind}`;button.dataset.photoId=String(marker.photo_id);button.title=marker.label;button.textContent=`${marker.label} · ${fmtTime(marker.captured_at)}`;button.addEventListener('click',()=>selectPhoto(marker.photo_id));host.append(button);}
}
function updateManualPreview(){
  const calibration=growthCalibration,y=manualSurfaceDraft;
  if(!calibration||!Number.isFinite(y)){$('manual-growth-preview').textContent='Alçada estimada: —';return;}
  const initial=Number(calibration.bottom_y)-Number(calibration.initial_surface_y),current=Number(calibration.bottom_y)-y;
  if(initial<=0||current<=0){$('manual-growth-preview').textContent='Aquesta línia queda fora de la zona calibrada.';return;}
  const factor=current/initial,percent=(factor-1)*100;
  $('manual-growth-preview').textContent=`Alçada relativa ${Math.round(factor*100)}% · creixement ${percent>=0?'+':''}${percent.toFixed(0)}%`;
  $('manual-surface-line').setAttribute('aria-valuenow',String(Math.round((1-y)*100)));
}
function beginManualCorrection(){
  const photo=photoLibrary.find(p=>String(p.id)===String(selectedFinalId));
  if(!photo||!currentImageReady||!growthCalibration||calibrationDirty)return;
  manualSurfaceDraft=photo.manual_measurement?.valid?photo.manual_measurement.surface_y_ratio:
    photo.measurement?.valid?photo.measurement.surface_y_ratio:growthCalibration.initial_surface_y;
  $('manual-editor').hidden=false;renderGrowth();$('manual-surface-line').focus({preventScroll:true});
}
function moveManualSurface(event){
  const frame=$('camera-current-image').closest('.camera-frame'),rect=frame.getBoundingClientRect(),bottom=Number(growthCalibration?.bottom_y??.94);
  manualSurfaceDraft=Math.max(.01,Math.min(bottom-.005,(event.clientY-rect.top)/rect.height));renderGrowth();
}
function cancelManualCorrection(){manualSurfaceDraft=null;$('manual-editor').hidden=true;renderGrowth();}
async function saveManualCorrection(){
  const photo=photoLibrary.find(p=>String(p.id)===String(selectedFinalId));if(!photo||!Number.isFinite(manualSurfaceDraft))return;
  const button=$('manual-correction-save');button.disabled=true;
  try{
    await json(`/api/growth/manual/${photo.id}`,{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify({fermentation_id:cameraFermentationId,surface_y_ratio:manualSurfaceDraft})});
    manualSurfaceDraft=null;$('manual-editor').hidden=true;$('calibration-feedback').textContent='Correcció manual desada. La detecció automàtica original es conserva.';
    await refreshCamera();
  }catch(error){$('calibration-feedback').textContent=`No s’ha pogut desar la correcció: ${error.message}`;}
  finally{button.disabled=false;}
}
async function deleteManualCorrection(){
  const photo=photoLibrary.find(p=>String(p.id)===String(selectedFinalId));if(!photo?.manual_measurement?.valid)return;
  const button=$('manual-correction-delete');button.disabled=true;
  try{await json(`/api/growth/manual/${photo.id}?fermentation_id=${cameraFermentationId}`,{method:'DELETE'});manualSurfaceDraft=null;$('manual-editor').hidden=true;$('calibration-feedback').textContent='Correcció manual eliminada de la vista; l’historial d’auditoria es conserva.';await refreshCamera();}
  catch(error){$('calibration-feedback').textContent=`No s’ha pogut eliminar la correcció: ${error.message}`;}
  finally{button.disabled=false;}
}

function renderMonitoring(state) {
  const badge=$('monitoring-status'),button=$('monitoring-button');
  badge.classList.toggle('paused',!state.active);
  badge.innerHTML=`<i></i> ${state.active?'REGISTRE ACTIU':'REGISTRE ATURAT'}`;
  button.textContent=state.active?'Atura registre':'Inicia registre';
  button.classList.toggle('stop',state.active);
  const camera=$('camera-status');
  if(!state.active){camera.className='camera-status paused';camera.querySelector('span').textContent='Registre automàtic aturat';}
}

function ageText(timestamp){
  const seconds=Math.floor((Date.now()-new Date(timestamp).getTime())/1000);
  if(!Number.isFinite(seconds))return 'hora desconeguda';
  if(seconds<0)return 'hora futura';
  if(seconds<60)return 'ara';
  if(seconds<3600)return `fa ${Math.floor(seconds/60)} min`;
  if(seconds<86400)return `fa ${Math.floor(seconds/3600)} h`;
  return `fa ${Math.floor(seconds/86400)} dies`;
}
function setMetricValue(id,value,unit){
  const metric=$(id),small=document.createElement('small');small.textContent=unit;
  const number=Number.isFinite(Number(value))&&value!==null?Number(value).toLocaleString('ca-ES',{minimumFractionDigits:1,maximumFractionDigits:1}):'—';
  metric.replaceChildren(document.createTextNode(number),small);
}
function renderReadingFreshness(reading,latestAttempt=null){
  const badge=$('sensor-freshness');
  if(!reading){
    const attempted=latestAttempt&&latestAttempt.captured_at;
    if(attempted&&!latestAttempt.sensor_ok){badge.className='data-freshness stale';badge.querySelector('span').textContent='Sensor · darrer intent fallit';$('temperature-time').textContent=`Intent de lectura fallit · ${fmtTime(latestAttempt.captured_at)}`;$('humidity-time').textContent=`Intent de lectura fallit · ${fmtTime(latestAttempt.captured_at)}`;}
    else if(attempted){badge.className='data-freshness unknown';badge.querySelector('span').textContent='Sensor · sense valors vàlids';$('temperature-time').textContent=`La mostra no inclou una temperatura vàlida · ${fmtTime(latestAttempt.captured_at)}`;$('humidity-time').textContent=`La mostra no inclou una humitat vàlida · ${fmtTime(latestAttempt.captured_at)}`;}
    else{badge.className='data-freshness unknown';badge.querySelector('span').textContent='Sensor · sense lectures';$('temperature-time').textContent='No hi ha cap lectura vàlida registrada.';$('humidity-time').textContent='No hi ha cap lectura vàlida registrada.';}
    return;
  }
  const ageSeconds=Math.max(0,(Date.now()-new Date(reading.captured_at).getTime())/1000);
  const limit=Math.max(60,Number(badge.dataset.intervalSeconds||30)*2);
  const recent=Number.isFinite(ageSeconds)&&ageSeconds<=limit;
  badge.className=`data-freshness ${recent?'fresh':'stale'}`;
  badge.querySelector('span').textContent=`Sensor · dada ${recent?'recent':'antiga'} · ${ageText(reading.captured_at)}`;
  const attemptTime=Date.parse(latestAttempt?.captured_at||'');
  const validTime=Date.parse(reading.captured_at||'');
  const failedNewer=latestAttempt&& !latestAttempt.sensor_ok&&Number.isFinite(attemptTime)&&attemptTime>validTime;
  const detail=`${fmtTime(reading.captured_at)} · ${ageText(reading.captured_at)}`;
  const freshness=failedNewer?' · l’últim intent ha fallat':recent?'':' · no actualitzada';
  $('temperature-time').textContent=reading.temperature_c!==null&&Number.isFinite(Number(reading.temperature_c))
    ?`Temperatura vàlida · ${detail}${freshness}`:`Sense valor de temperatura · mostra ${detail}${freshness}`;
  $('humidity-time').textContent=reading.humidity_rh!==null&&Number.isFinite(Number(reading.humidity_rh))
    ?`Humitat vàlida · ${detail}${freshness}`:`Sense valor d’humitat · mostra ${detail}${freshness}`;
}
function renderCurrentReadings(readings,stateReading){
  const latestValid=[...readings].reverse().find(row=>row.sensor_ok&&(
    (row.temperature_c!==null&&Number.isFinite(Number(row.temperature_c)))||
    (row.humidity_rh!==null&&Number.isFinite(Number(row.humidity_rh)))
  ));
  if(latestValid)lastKnownReading=latestValid;
  const shown=lastKnownReading;
  setMetricValue('temperature',shown?.temperature_c,'°C');
  setMetricValue('humidity',shown?.humidity_rh,'%');
  renderReadingFreshness(shown,stateReading||readings.at(-1));
}
function renderCameraFreshness(photo,monitoring){
  const camera=$('camera-status'),label=camera.querySelector('span');
  if(!photo){
    if(lastPhotoAttempt&&!lastPhotoAttempt.camera_ok){camera.className='camera-status bad';label.textContent='Darrera prova de càmera fallida';$('photo-time').textContent=`Últim intent · ${fmtTime(lastPhotoAttempt.captured_at)} · ${ageText(lastPhotoAttempt.captured_at)}`;return;}
    camera.className='camera-status unknown';label.textContent=monitoring.active?'Encara no hi ha captures':'Encara no hi ha cap registre';$('photo-time').textContent='L’hora de captura apareixerà aquí.';return;
  }
  const pausedInSession=activeFermentation&&!activeFermentation.camera_enabled;
  if(lastPhotoAttempt&&!lastPhotoAttempt.camera_ok){camera.className='camera-status bad';label.textContent='Darrera prova de càmera fallida';$('photo-time').textContent=`Últim intent · ${fmtTime(lastPhotoAttempt.captured_at)} · ${ageText(lastPhotoAttempt.captured_at)} · última imatge vàlida ${fmtTime(photo.captured_at)}`;return;}
  const ageSeconds=Math.max(0,(Date.now()-new Date(photo.captured_at).getTime())/1000);
  const limit=Math.max(120,Number(camera.dataset.intervalSeconds||120)*2);
  const recent=Number.isFinite(ageSeconds)&&ageSeconds<=limit;
  if(!monitoring.active||pausedInSession){camera.className='camera-status paused';label.textContent=pausedInSession?'Fotos pausades en aquesta fermentació':'Registre automàtic aturat';}
  else{camera.className=`camera-status ${recent?'ok':'stale'}`;label.textContent=recent?'Darrera captura recent':'Darrera captura antiga';}
  $('photo-time').textContent=`Captura vàlida · ${fmtTime(photo.captured_at)} · ${ageText(photo.captured_at)}${recent?'':' · no actualitzada'}`;
}

$('monitoring-button').addEventListener('click',async()=>{const button=$('monitoring-button');button.disabled=true;try{const result=await json('/api/monitoring',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({active:!button.classList.contains('stop')})});renderMonitoring(result);await refresh();}catch(error){window.alert(error.message);}finally{button.disabled=false;}});

function openFermentationWizard(){
  const form=$('simple-fermentation-form');form.reset();form.elements.camera_enabled.checked=true;$('other-kind-field').hidden=true;$('other-kind').required=false;$('other-kind').value='';
  form.querySelectorAll('[data-wizard-step]').forEach(step=>step.hidden=step.dataset.wizardStep!=='1');
  $('wizard-step-label').textContent='PAS 1 DE 3';$('wizard-title').textContent='Què fermentarem?';$('wizard-feedback').textContent='';
  $('fermentation-wizard').showModal();
}
function showWizardStep(number){
  $('simple-fermentation-form').querySelectorAll('[data-wizard-step]').forEach(step=>step.hidden=step.dataset.wizardStep!==String(number));
  $('wizard-step-label').textContent=`PAS ${number} DE 3`;
  $('wizard-title').textContent=number===1?'Què fermentarem?':number===2?'Paràmetres bàsics':'Revisa abans de començar';
  if(number===3){const form=$('simple-fermentation-form'),kind=form.elements.fermentation_kind.value,custom=$('other-kind').value.trim();$('wizard-summary-kind').textContent=kind==='other'?(custom||'Una altra fermentació'):prettyFermentationKind(kind);$('wizard-summary-camera').textContent=form.elements.camera_enabled.checked?'Sí':'No';}
}
$('simple-start-button').addEventListener('click',openFermentationWizard);
$('simple-new-button').addEventListener('click',()=>{justFinishedFermentation=null;renderSimpleDashboard();openFermentationWizard();});
$('advanced-start-fermentation')?.addEventListener('click',openFermentationWizard);
$('fermentation-kind').addEventListener('change',event=>{$('other-kind-field').hidden=event.currentTarget.value!=='other';$('other-kind').required=event.currentTarget.value==='other';});
$('simple-fermentation-form').querySelectorAll('[data-wizard-next]').forEach(button=>button.addEventListener('click',()=>{const form=$('simple-fermentation-form'),step=Number(button.closest('[data-wizard-step]').dataset.wizardStep);if(step===1&&form.elements.fermentation_kind.value==='other'&&!$('other-kind').value.trim()){$('other-kind').focus();return;}showWizardStep(step+1);}));
$('simple-fermentation-form').querySelectorAll('[data-wizard-back]').forEach(button=>button.addEventListener('click',()=>showWizardStep(Number(button.closest('[data-wizard-step]').dataset.wizardStep)-1)));
$('fermentation-wizard').querySelectorAll('[data-wizard-close]').forEach(button=>button.addEventListener('click',()=>$('fermentation-wizard').close()));
$('simple-calibration-start').addEventListener('click',()=>{wizardCameraReturn=true;$('camera-return-wizard').hidden=false;$('fermentation-wizard').close();showPage('camera');});
$('camera-return-wizard').addEventListener('click',()=>{wizardCameraReturn=false;$('camera-return-wizard').hidden=true;showPage('home');showWizardStep(2);$('fermentation-wizard').showModal();});

async function createFermentation(payload,feedback,form){
  let startedMonitoringHere=false;
  try{
    if(currentUiMode()==='simple'&&!lastMonitoringState?.active){
      feedback.textContent='Activant el seguiment de fotos i lectures…';
      await json('/api/monitoring',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({active:true})});
      lastMonitoringState={...(lastMonitoringState||{}),active:true};startedMonitoringHere=true;
    }
  }
  catch(error){feedback.textContent=`No s’ha pogut preparar el seguiment. ${error.message}`;return;}
  try{
    await json('/api/fermentations',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload)});
  }catch(error){
    if(startedMonitoringHere){try{lastMonitoringState=await json('/api/monitoring',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({active:false})});}catch{}}
    feedback.textContent=`No s’ha pogut iniciar. ${error.message}`;
    return;
  }
  form?.reset();$('fermentation-wizard').close();justFinishedFermentation=null;await refresh();
}
$('simple-fermentation-form').addEventListener('submit',async event=>{
  event.preventDefault();const form=event.currentTarget,payload=Object.fromEntries(new FormData(form));
  const selected=payload.fermentation_kind,kind=selected==='other'?$('other-kind').value.trim():prettyFermentationKind(selected),note=payload.notes||'';
  delete payload.fermentation_kind;delete payload.notes;
  payload.notes=`Tipus de fermentació: ${kind}${note?`\n${note}`:''}`;payload.camera_enabled=form.elements.camera_enabled.checked;
  $('wizard-feedback').textContent='Iniciant fermentació…';await createFermentation(payload,$('wizard-feedback'),form);
});
$('fermentation-form').addEventListener('submit',async event=>{event.preventDefault();const form=event.currentTarget,payload=Object.fromEntries(new FormData(form));payload.camera_enabled=form.elements.camera_enabled.checked;await createFermentation(payload,$('session-status'),form);});
async function finishFermentation(button){
  const current=activeFermentation;
  if(!current||button.disabled)return;
  button.disabled=true;
  try{
    const finished=await json(`/api/fermentations/${current.id}/end`,{method:'POST'});
    if(!finished?.ended_at)throw new Error('El servidor no ha confirmat la data de finalització.');
    activeFermentation=null;
    justFinishedFermentation=finished;
    const index=fermentationsCache.findIndex(item=>String(item.id)===String(finished.id));
    if(index>=0)fermentationsCache[index]={...fermentationsCache[index],...finished};
    else fermentationsCache.unshift(finished);
    $('simple-finish-feedback').textContent='Fermentació finalitzada. Les dades i fotografies es conserven.';
    renderFermentations();
    // Completion is already committed. Refresh dashboard data independently so a
    // slow history/chart request cannot turn a successful close into a false error.
    void refresh();
  }catch(error){window.alert(`No s’ha pogut confirmar la finalització. ${error.message}`);}
  finally{button.disabled=false;}
}
$('simple-finish-button').addEventListener('click',()=>{if(activeFermentation&&window.confirm('Vols finalitzar aquesta fermentació?'))void finishFermentation($('simple-finish-button'));});
async function loadSimplePhotos(){
  return refreshSimplePhotos(true);
}
async function refreshSimplePhotos(force=false){
  if(simplePhotoRefreshPromise)return simplePhotoRefreshPromise;
  const previousId=simplePhotoRows[simplePhotoIndex]?.id;
  const wasLatest=simplePhotoFollowsLatest||simplePhotoIndex<0||simplePhotoIndex===simplePhotoRows.length-1;
  const session=chartSession()||activeFermentation;
  const start=session?.started_at,end=session?.ended_at||new Date().toISOString();
  const full=force||!session||String(simplePhotoSessionId)!==String(session.id)||!simplePhotoRows.length;
  const from=full?start:(simplePhotoRows.at(-1)?.captured_at||start);
  const url=from?`/api/photos?start=${encodeURIComponent(from)}&end=${encodeURIComponent(end)}&limit=${full?3000:100}`:'/api/photos?limit=48';
  simplePhotoRefreshPromise=(async()=>{
    try{
      const rows=await json(url),newRows=(rows||[]).filter(row=>row.camera_ok&&row.filename&&(!session||String(row.fermentation_id)===String(session.id)))
        .sort((a,b)=>Date.parse(a.captured_at)-Date.parse(b.captured_at)||a.id-b.id);
      const currentSession=chartSession()||activeFermentation;
      if(String(session?.id??'')!==String(currentSession?.id??''))return;
      if(session)simplePhotoSessionId=session.id;
      const valid=full?newRows:[...simplePhotoRows,...newRows].filter((row,index,all)=>all.findIndex(other=>String(other.id)===String(row.id))===index);
      const previousStillAvailable=valid.some(row=>String(row.id)===String(previousId));
      simplePhotoRows=valid;
      if(wasLatest||!previousStillAvailable){simplePhotoIndex=valid.length-1;simplePhotoFollowsLatest=true;}
      else{simplePhotoIndex=valid.findIndex(row=>String(row.id)===String(previousId));simplePhotoFollowsLatest=false;}
      renderSimpleDashboard();
    }catch(error){if(force)$('simple-camera-message').textContent='No hem pogut carregar les fotografies. Comprova la connexió i torna-ho a provar.';}
    finally{simplePhotoRefreshPromise=null;}
  })();
  return simplePhotoRefreshPromise;
}
async function stepSimplePhoto(delta){
  if(!simplePhotoRows.length){try{await loadSimplePhotos();}catch(error){$('simple-camera-message').textContent='No hem pogut carregar les fotografies anteriors. Comprova la connexió i torna-ho a provar.';return;}}
  if(!simplePhotoRows.length)return;
  if(simplePhotoIndex<0)simplePhotoIndex=simplePhotoRows.length-1;
  simplePhotoIndex=Math.max(0,Math.min(simplePhotoRows.length-1,simplePhotoIndex+delta));simplePhotoFollowsLatest=simplePhotoIndex===simplePhotoRows.length-1;renderSimpleDashboard();
}
$('simple-photo-previous').addEventListener('click',()=>void stepSimplePhoto(-1));
$('simple-photo-next').addEventListener('click',()=>void stepSimplePhoto(1));
$('simple-photo-timeline').addEventListener('input',event=>chooseSimplePhotoAt(event.currentTarget.value));
function syncFullscreenPhotoView(photo,rows,slider){const dialog=$('photo-fullscreen-dialog');if(!dialog.open)return;const image=$('simple-camera-image'),fullImage=$('photo-fullscreen-image');if(photo?.camera_ok&&photo.filename&&!image.hidden)fullImage.src=image.src;const fullSlider=$('photo-fullscreen-timeline');fullSlider.min=slider.min;fullSlider.max=slider.max;fullSlider.step=slider.step;fullSlider.value=photo?String(Date.parse(photo.captured_at)):slider.value;fullSlider.disabled=slider.disabled;$('photo-fullscreen-timeline-label').textContent=$('simple-photo-timeline-label').textContent;$('photo-fullscreen-previous').disabled=!photo||rows.length<2||simplePhotoIndex<=0;$('photo-fullscreen-next').disabled=!photo||rows.length<2||simplePhotoIndex>=rows.length-1;}
function openSimplePhotoFullscreen(){if($('simple-camera-image').hidden)return;$('photo-fullscreen-image').src=$('simple-camera-image').src;$('photo-fullscreen-dialog').showModal();renderSimpleDashboard();}
$('simple-photo-expand').addEventListener('click',openSimplePhotoFullscreen);
$('photo-fullscreen-close').addEventListener('click',()=>$('photo-fullscreen-dialog').close());
$('photo-fullscreen-previous').addEventListener('click',()=>void stepSimplePhoto(-1));
$('photo-fullscreen-next').addEventListener('click',()=>void stepSimplePhoto(1));
$('photo-fullscreen-timeline').addEventListener('input',event=>chooseSimplePhotoAt(event.currentTarget.value));
$('photo-fullscreen-dialog').addEventListener('click',event=>{if(event.target===$('photo-fullscreen-dialog'))$('photo-fullscreen-dialog').close();});
for(const eventName of ['gesturestart','gesturechange'])document.addEventListener(eventName,event=>event.preventDefault(),{passive:false});
$('end-fermentation').addEventListener('click',()=>{if(activeFermentation&&window.confirm('Finalitzar aquesta fermentació?'))void finishFermentation($('end-fermentation'));});
$('simple-view-summary').addEventListener('click',()=>showPage('fermentations'));
$('simple-note-button').addEventListener('click',()=>{$('simple-note-form').reset();$('simple-note-feedback').textContent='';$('simple-note-dialog').showModal();});
$('simple-note-dialog').querySelectorAll('[data-note-close]').forEach(button=>button.addEventListener('click',()=>$('simple-note-dialog').close()));
$('simple-note-form').addEventListener('submit',async event=>{event.preventDefault();const form=event.currentTarget,feedback=$('simple-note-feedback');try{await json('/api/events',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({event_type:'manual_note',details:form.elements.details.value.trim()})});$('simple-note-dialog').close();await refreshFermentation();}catch(error){feedback.textContent=`No s’ha pogut desar la nota. ${error.message}`;}});
$('fermenter-form').addEventListener('submit',async event=>{event.preventDefault();const form=event.currentTarget,feedback=$('fermenter-feedback'),payload=Object.fromEntries(new FormData(form));for(const input of form.querySelectorAll('input[type=checkbox]'))payload[input.name]=input.checked;payload.max_on_seconds=Number(payload.max_on_seconds)*60;try{feedback.textContent='Desant configuració…';await json('/api/fermenter',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload)});feedback.textContent='Configuració desada.';await refreshFermenterOnly();}catch(error){feedback.textContent=`No s’ha pogut desar: ${error.message}`;}});
document.querySelectorAll('.stepper [data-step]').forEach(button=>button.addEventListener('click',()=>{const input=button.parentElement.querySelector('input');input.value=(Number(input.value)+Number(button.dataset.step)).toFixed(1);input.dispatchEvent(new Event('change',{bubbles:true}));}));
$('blanket-test-start').addEventListener('click',async()=>{const seconds=Number($('blanket-test-duration').value);if(!window.confirm(`Iniciar una prova física de ${seconds} segons? Confirma que ets al costat de la fermentadora i que les proteccions físiques s’han revisat.`))return;const button=$('blanket-test-start');button.disabled=true;$('blanket-test-status').textContent='Demanant prova temporitzada…';try{await json('/api/fermenter/test',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({duration_seconds:seconds})});await refreshFermenterOnly();}catch(error){$('blanket-test-status').textContent=error.message;}finally{button.disabled=false;}});
$('blanket-test-stop').addEventListener('click',async()=>{if(!window.confirm('Demanar ara l’apagada de la manta?'))return;try{await json('/api/fermenter/test/stop',{method:'POST'});await refreshFermenterOnly();}catch(error){$('blanket-test-status').textContent=error.message;}});
$('event-form').addEventListener('submit',async event=>{event.preventDefault();const form=event.currentTarget,payload=Object.fromEntries(new FormData(form));try{await json('/api/events',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload)});form.reset();$('event-feedback').textContent='Anotació desada.';await refresh();}catch(error){$('event-feedback').textContent=`No s’ha pogut desar: ${error.message}`;}});

let calibrationDrag=null;
function renderCalibrationGuides(){const c=growthCalibration||{left_x:.32,right_x:.68,bottom_y:.94,initial_surface_y:.72};const overlay=$('calibration-overlay');overlay.style.setProperty('--guide-left',`${c.left_x*100}%`);overlay.style.setProperty('--guide-right',`${c.right_x*100}%`);overlay.style.setProperty('--guide-top',`${c.initial_surface_y*100}%`);overlay.style.setProperty('--guide-bottom',`${c.bottom_y*100}%`);document.querySelectorAll('[data-guide]').forEach(line=>{const key=line.dataset.guide;line.style.left=key.endsWith('_x')?`${c[key]*100}%`:'';line.style.top=key.endsWith('_y')?`${c[key]*100}%`:'';});}
const calibrationDetails=document.querySelector('.calibration-settings');
if(calibrationDetails)calibrationDetails.addEventListener('toggle',()=>{$('calibration-overlay').hidden=!calibrationDetails.open;});
function syncCameraFrame(image){if(!image.naturalWidth||!image.naturalHeight)return;image.closest('.camera-frame').style.aspectRatio=`${image.naturalWidth}/${image.naturalHeight}`;}
['camera-reference-image','camera-current-image'].forEach(id=>$(id).addEventListener('load',event=>{syncCameraFrame(event.currentTarget);if(id==='camera-reference-image')renderCalibrationGuides();}));
function cameraPoint(event){const frame=$('camera-reference-image').closest('.camera-frame'),r=frame.getBoundingClientRect(),image=$('camera-reference-image');let left=r.left,top=r.top,width=r.width,height=r.height;if(image.naturalWidth&&image.naturalHeight){const scale=Math.min(r.width/image.naturalWidth,r.height/image.naturalHeight);width=image.naturalWidth*scale;height=image.naturalHeight*scale;left+=(r.width-width)/2;top+=(r.height-height)/2;}return{x:Math.max(0,Math.min(1,(event.clientX-left)/width)),y:Math.max(0,Math.min(1,(event.clientY-top)/height))};}
function moveGuide(key,event){const point=cameraPoint(event),c=growthCalibration||{left_x:.32,right_x:.68,bottom_y:.94,initial_surface_y:.72},horizontal=key.endsWith('_y');let value=horizontal?point.y:point.x;const bounds={left_x:[0,c.right_x-.04],right_x:[c.left_x+.04,1],initial_surface_y:[0,c.bottom_y-.02],bottom_y:[c.initial_surface_y+.02,1]}[key];value=Math.max(bounds[0],Math.min(bounds[1],value));growthCalibration={...c,[key]:value};calibrationDirty=true;calibrationTouched=true;renderCalibrationGuides();renderGrowth();drawGrowthChart(growthHistoryCache);}
document.querySelectorAll('[data-guide]').forEach(line=>{line.addEventListener('pointerdown',event=>{event.preventDefault();line.setPointerCapture(event.pointerId);calibrationDrag={key:line.dataset.guide,pointerId:event.pointerId,line};moveGuide(calibrationDrag.key,event);});line.addEventListener('pointermove',event=>{if(!calibrationDrag||calibrationDrag.pointerId!==event.pointerId)return;moveGuide(calibrationDrag.key,event);});const finish=event=>{if(calibrationDrag?.pointerId===event.pointerId)calibrationDrag=null;};line.addEventListener('pointerup',finish);line.addEventListener('pointercancel',finish);});
function adjustCalibrationGuide(direction){
  growthCalibration=growthCalibration||{left_x:.32,right_x:.68,bottom_y:.94,initial_surface_y:.72};
  const key=$('calibration-guide').value,step=.002;
  const bounds={left_x:[0,growthCalibration.right_x-.04],right_x:[growthCalibration.left_x+.04,1],initial_surface_y:[0,growthCalibration.bottom_y-.02],bottom_y:[growthCalibration.initial_surface_y+.02,1]}[key];
  growthCalibration[key]=Math.max(bounds[0],Math.min(bounds[1],growthCalibration[key]+direction*step));
  calibrationDirty=true;calibrationTouched=true;
  renderCalibrationGuides();renderGrowth();drawGrowthChart(growthHistoryCache);
}
$('calibration-minus').addEventListener('click',()=>adjustCalibrationGuide(-1));
$('calibration-plus').addEventListener('click',()=>adjustCalibrationGuide(1));
renderCalibrationGuides();$('calibration-overlay').hidden=true;
let manualPointerId=null;
$('manual-correction-toggle').addEventListener('click',()=>{if($('manual-editor').hidden)beginManualCorrection();else cancelManualCorrection();});
$('manual-correction-save').addEventListener('click',saveManualCorrection);
$('manual-correction-cancel').addEventListener('click',cancelManualCorrection);
$('manual-correction-delete').addEventListener('click',deleteManualCorrection);
$('manual-surface-line').addEventListener('pointerdown',event=>{event.preventDefault();manualPointerId=event.pointerId;event.currentTarget.setPointerCapture(event.pointerId);manualSurfaceDragging=true;moveManualSurface(event);});
$('manual-surface-line').addEventListener('pointermove',event=>{if(manualSurfaceDragging&&manualPointerId===event.pointerId)moveManualSurface(event);});
for(const name of ['pointerup','pointercancel','lostpointercapture'])$('manual-surface-line').addEventListener(name,event=>{if(manualPointerId===event.pointerId){manualSurfaceDragging=false;manualPointerId=null;}});
$('manual-surface-line').addEventListener('keydown',event=>{if(!manualSurfaceDraft)return;const delta=event.shiftKey?0.01:0.003;if(event.key==='ArrowUp'){event.preventDefault();manualSurfaceDraft=Math.max(.01,manualSurfaceDraft-delta);renderGrowth();}else if(event.key==='ArrowDown'){event.preventDefault();manualSurfaceDraft=Math.min(Number(growthCalibration.bottom_y)-.005,manualSurfaceDraft+delta);renderGrowth();}});
function renderFermenter(data,historyData=null) {
  historyData=historyData||fermenterHistoryCache;
  const {config,runtime,schedule}=data,form=$('fermenter-form');
  $('fermenter-temperature').textContent=runtime.temperature_c===null?'— °C':`${Number(runtime.temperature_c).toFixed(1)} °C`;
  $('fermenter-target').textContent=`${Number(config.target_c).toFixed(1).replace('.',',')} °C`;
  const real=Boolean(data.real_output_control_enabled);
  $('fermenter-control-badge').textContent=real?'CONTROL REAL · SHELLY switch:0':'SIMULACIÓ · SENSE ORDRES REALS';
  $('fermenter-safety-banner').textContent=real?'Control habilitat amb watchdog local al Shelly; el control continua subjecte al tall tèrmic físic independent.':data.physical_control_block_reason||'Control real bloquejat fins que es verifiquin les proteccions físiques.';
  $('fermenter-demand-label').textContent=real?'Sortida real de la manta':'Demanda simulada';
  $('fermenter-mode-label').textContent={stopped:'Aturat',automatic:real?'Automàtic · real':'Automàtic · simulació',manual:real?'Manual · real':'Manual · simulació'}[config.mode]||config.mode;
  const heaterOn=real?runtime.switch0_on===true:Boolean(runtime.simulated_heater_on);
  $('fermenter-heater').textContent=heaterOn?'ON':'OFF';
  $('fermenter-heater').classList.toggle('sim-on',heaterOn);
  $('home-control-demand-label').textContent=real?'Sortida de calefacció':'Demanda de calefacció simulada';
  $('home-control-demand').textContent=heaterOn?'ON':'OFF';
  $('home-control-mode').textContent=`${real?'Control real':'Simulació'} · ${{stopped:'Aturat',automatic:'Automàtic',manual:'Manual'}[config.mode]||config.mode}`;
  $('home-control-target').textContent=`${Number(config.target_c).toFixed(1)} °C`;
  $('home-physical-output').textContent=runtime.switch0_on===null?'Desconeguda':runtime.switch0_on?'ON':'OFF';
  const fresh=runtime.sensor_fresh;
  $('fermenter-sensor-status').textContent=fresh?`DHT22 · fa ${runtime.sensor_age_seconds}s`:`Sense lectura fiable · ${runtime.error||'dada caducada'}`;
  $('fermenter-sensor-status').style.color=fresh?'':'var(--red)';
  const outputs=runtime.switch0_on===null?'desconeguda':runtime.switch0_on?'ON':'OFF';
  $('fermenter-physical-outputs').textContent=`Shelly switch:0 (manta confirmada): ${outputs}`;
  const since=runtime.heater_on_since?Math.max(0,Math.floor((Date.now()-new Date(runtime.heater_on_since))/1000)):null;
  $('fermenter-timer').textContent=heaterOn&&since!==null?`Encès · ${Math.floor(since/60)} min ${since%60}s`:`${runtime.reason||'Aturat'}`;
  const testActive=['starting','running'].includes(runtime.test_status)&&runtime.test_until;
  const testRemaining=testActive?Math.max(0,Math.ceil((new Date(runtime.test_until)-Date.now())/1000)):0;
  $('blanket-test-start').disabled=!real||!fresh||config.mode!=='stopped'||testActive||runtime.switch0_on!==false;
  $('blanket-test-stop').hidden=!testActive;
  $('blanket-test-status').textContent=testActive?`Prova en curs · apagada automàtica del Shelly en ${testRemaining} s.`:runtime.test_status==='completed'?'Darrera prova acabada i apagada confirmada.':runtime.test_status==='interrupted'?'Darrera prova interrompuda per un reinici; l’autoapagada local del Shelly havia de tallar-la.':!real?(data.physical_control_block_reason||'Prova bloquejada per seguretat.'):!fresh?'Prova bloquejada: lectura de temperatura no vàlida o antiga.':config.mode!=='stopped'?'Atura el control abans de provar.':runtime.switch0_on!==false?'Cal confirmar que switch:0 és OFF abans de provar.':'Prova física supervisada disponible.';
  $('fermenter-schedule').textContent=schedule.next_change?`${schedule.label} · canvi ${fmtTime(schedule.next_change)}`:schedule.label;
  $('fermenter-alert').hidden=!(runtime.error||runtime.lockout_reason||(!fresh&&runtime.observed_at));
  $('fermenter-alert').textContent=runtime.lockout_reason?`ALARMA BLOQUEJADA: ${runtime.lockout_reason}. Calefacció desactivada.`:runtime.error?`Alarma de comunicació: ${runtime.error}. Calefacció desactivada.`:!fresh&&runtime.observed_at?'La lectura del DHT22 és massa antiga. Calefacció desactivada.':'';
  const simpleAlert=$('simple-safety-alert');simpleAlert.hidden=$('fermenter-alert').hidden;
  simpleAlert.textContent=runtime.lockout_reason?'Alerta de seguretat: la calefacció s’ha aturat. Demana ajuda abans de continuar.':runtime.error?'No hi ha comunicació amb el control de temperatura. La calefacció està aturada.':!fresh&&runtime.observed_at?'No arriba una lectura recent de temperatura. La calefacció està aturada.':'';
  $('page-home').querySelector('.simple-home').classList.toggle('has-safety-alert',!simpleAlert.hidden);
  $('ack-fermenter-alarm').hidden=!runtime.lockout_reason;
  const values={mode:config.mode,target_c:config.target_c,hysteresis_c:config.hysteresis_c,
    min_switch_seconds:config.min_switch_seconds,max_on_seconds:Math.round(config.max_on_seconds/60),
    overtemp_c:config.overtemp_c,schedule_start:config.schedule_start,schedule_end:config.schedule_end};
  Object.entries(values).forEach(([key,value])=>{const input=form.elements.namedItem(key);if(input&&document.activeElement!==input)input.value=value;});
  for(const key of ['continuous','schedule_enabled','manual_on']){const input=form.elements.namedItem(key);if(input&&document.activeElement!==input)input.checked=Boolean(config[key]);}
  const manual=form.elements.namedItem('manual_on');manual.disabled=config.mode!=='manual';
  const labels=Object.fromEntries([['configuration','Configuració'],['simulated_output_on','Demanda simulada ON'],['simulated_output_off','Demanda simulada OFF'],['alarm','Alarma'],['schedule','Horari'],['safe_restart','Reinici segur']]);
  const list=$('fermenter-action-list');list.replaceChildren();
  if(!data.actions.length){const li=document.createElement('li');li.className='muted';li.textContent='Encara no hi ha actuacions.';list.append(li);}
  data.actions.slice(0,12).forEach(action=>{const li=document.createElement('li');li.className=action.event_type==='alarm'?'alarm':'';li.textContent=`${fmtTime(action.occurred_at)} · ${labels[action.event_type]||action.event_type} · ${action.details||action.mode}`;list.append(li);});
  drawFermenterChart(historyData.readings||[],historyData.actions||[],Number(config.target_c));
}

function drawFermenterChart(readings,actions,target) {
  const canvas=$('fermenter-chart'),box=canvas.getBoundingClientRect(),dpr=window.devicePixelRatio||1;
  canvas.width=box.width*dpr;canvas.height=box.height*dpr;
  const ctx=canvas.getContext('2d');ctx.scale(dpr,dpr);const w=box.width,h=box.height,p={l:38,r:10,t:12,b:24};
  const rows=readings.filter(x=>Number.isFinite(x.temperature_c));$('fermenter-chart-empty').style.display=rows.length?'none':'grid';if(!rows.length)return;
  const temps=rows.map(x=>x.temperature_c),lo=Math.floor(Math.min(...temps,target)-1),hi=Math.ceil(Math.max(...temps,target)+1),range=Math.max(1,hi-lo);
  const xAt=i=>p.l+(w-p.l-p.r)*i/Math.max(1,rows.length-1),yAt=v=>p.t+(h-p.t-p.b)*(1-(v-lo)/range);
  ctx.font='10px sans-serif';ctx.fillStyle=cssToken('--chart-label','#9aa69f');ctx.strokeStyle=cssToken('--chart-grid','#edf0ed');ctx.lineWidth=1;
  for(let i=0;i<4;i++){const value=hi-range*i/3,y=yAt(value);ctx.beginPath();ctx.moveTo(p.l,y);ctx.lineTo(w-p.r,y);ctx.stroke();ctx.fillText(value.toFixed(0),2,y+3);}
  const targetChanges=actions.filter(a=>a.event_type==='configuration'&&Number.isFinite(a.target_c))
    .map(a=>({at:new Date(a.occurred_at).getTime(),value:Number(a.target_c)})).sort((a,b)=>a.at-b.at);
  let targetIndex=-1;
  const targetAt=timestamp=>{while(targetIndex+1<targetChanges.length&&targetChanges[targetIndex+1].at<=timestamp)targetIndex++;return targetIndex<0?target:targetChanges[targetIndex].value;};
  ctx.strokeStyle=cssToken('--chart-target','#d9954c');ctx.setLineDash([5,4]);ctx.beginPath();
  rows.forEach((row,i)=>{const x=xAt(i),y=yAt(targetAt(new Date(row.captured_at).getTime()));if(i===0)ctx.moveTo(x,y);else ctx.lineTo(x,y);});
  ctx.stroke();ctx.setLineDash([]);
  ctx.strokeStyle=cssToken('--chart-temperature','#3e9375');ctx.lineWidth=2;ctx.beginPath();rows.forEach((row,i)=>{const x=xAt(i),y=yAt(row.temperature_c);if(i===0)ctx.moveTo(x,y);else ctx.lineTo(x,y);});ctx.stroke();
  const start=new Date(rows[0].captured_at).getTime(),end=new Date(rows.at(-1).captured_at).getTime(),span=Math.max(1,end-start);
  ctx.strokeStyle=cssToken('--chart-output','#7859a6');ctx.lineWidth=2;actions.filter(a=>a.event_type==='simulated_output_on'||a.event_type==='simulated_output_off').forEach(a=>{const x=p.l+(w-p.l-p.r)*(new Date(a.occurred_at).getTime()-start)/span;ctx.beginPath();ctx.moveTo(x,h-p.b-8);ctx.lineTo(x,h-p.b);ctx.stroke();});
  ctx.fillStyle=cssToken('--chart-label','#9aa69f');ctx.fillText(fmtTime(rows[0].captured_at),p.l,h-3);ctx.fillText(fmtTime(rows.at(-1).captured_at),Math.max(p.l,w-p.r-42),h-3);
}

async function refreshFermenterOnly(){try{renderFermenter(await json('/api/fermenter'));}catch(error){if(error.message!=='Sessió caducada')console.warn('Estat de la fermentadora no disponible',error);}}

function stopPlayback(){if(timelapseTimer)clearInterval(timelapseTimer);timelapseTimer=null;$('timelapse-toggle').textContent='Reprodueix';}
function selectPhoto(id,{manual=true}={}){
  const index=photoLibrary.findIndex(p=>String(p.id)===String(id));if(index<0)return;
  if(String(selectedFinalId)!==String(id)){manualSurfaceDraft=null;$('manual-editor').hidden=true;}
  if(manual){stopPlayback();finalPinned=true;playbackEndId=id;}
  const photo=photoLibrary[index];selectedFinalId=photo.id;$('photo-select').value=String(photo.id);$('photo-latest').disabled=index===photoLibrary.length-1&&!finalPinned;
  $('camera-current-time').textContent=`${new Date(photo.captured_at).toLocaleString('ca-ES')} · fermentació #${photo.fermentation_id}`;
  $('photo-previous').disabled=index===0;$('photo-next').disabled=index===photoLibrary.length-1;$('photo-timeline').value=String(index);
  const image=$('camera-current-image'),src=`/photos/${encodeURIComponent(photo.filename)}?revision=${photo.image_revision||''}`;
  if(image.dataset.photoId!==String(photo.id)||image.dataset.imageRevision!==photo.image_revision){
    const sequence=++currentImageSequence;currentImageReady=false;image.hidden=true;image.dataset.photoId=String(photo.id);image.dataset.imageRevision=photo.image_revision;
    const preload=new Image();preload.onload=()=>{if(sequence!==currentImageSequence||String(selectedFinalId)!==String(photo.id))return;image.src=src;image.hidden=false;currentImageReady=true;renderGrowth();};
    preload.onerror=()=>{if(sequence!==currentImageSequence)return;currentImageReady=false;$('growth-overlay-factor').textContent='Imatge no disponible';};preload.src=src;
  }
  renderGrowth();drawGrowthChart(growthHistoryCache);renderTimelineMarkers();
}
function selectReference(id,{userInitiated=false,rebuild=true}={}){
  const photo=allPhotos.find(p=>String(p.id)===String(id));if(!photo)return;
  stopPlayback();++cameraRequestSequence;selectedReferenceId=photo.id;$('photo-reference-select').value=String(photo.id);
  $('camera-reference-image').src=`/photos/${encodeURIComponent(photo.filename)}`;$('camera-reference-time').textContent=new Date(photo.captured_at).toLocaleString('ca-ES');
  if(String(growthCalibration?.photo_id)!==String(photo.id)){
    const source=growthCalibration||savedGrowthCalibration||vesselCalibration||{};
    growthCalibration={left_x:source.left_x??.32,right_x:source.right_x??.68,bottom_y:source.bottom_y??.94,
      initial_surface_y:photo.measurement?.valid?photo.measurement.surface_y_ratio:source.initial_surface_y??.72,
      photo_id:photo.id,captured_at:photo.captured_at};
    calibrationDirty=true;
  }
  if(userInitiated){explicitReferenceSelection=true;calibrationTouched=true;}
  renderCalibrationGuides();renderGrowth();
  if(rebuild)renderPhotoLibrary(allPhotos);
}
function autoReferenceForFermentation(fermentation){return fermentation?PanettoneCameraState.firstPhotoAtOrAfter(allPhotos,fermentation.started_at):null;}
function renderPhotoLibrary(rows){
  allPhotos=rows.filter(p=>p.camera_ok&&p.filename&&String(p.fermentation_id)===String(cameraFermentationId)).slice().sort((a,b)=>new Date(a.captured_at)-new Date(b.captured_at)||a.id-b.id);
  const ref=allPhotos.find(p=>String(p.id)===String(selectedReferenceId))||allPhotos[0];
  if(!ref){photoLibrary=[];$('photo-select').replaceChildren();$('photo-reference-select').replaceChildren();$('camera-current-image').removeAttribute('src');$('camera-reference-image').removeAttribute('src');currentImageReady=false;++currentImageSequence;$('camera-current-image').hidden=true;$('camera-current-image').dataset.photoId='';$('camera-library-count').textContent='0 imatges disponibles';$('photo-timeline').disabled=true;$('photo-previous').disabled=true;$('photo-next').disabled=true;renderGrowth();drawGrowthChart([]);renderTimelineMarkers();$('photo-grid').replaceChildren();$('photo-count').textContent='0 imatges';return;}
  selectedReferenceId=ref.id;photoLibrary=allPhotos.filter(p=>new Date(p.captured_at)>=new Date(ref.captured_at));
  for(const [id,photos] of [['photo-select',photoLibrary],['photo-reference-select',allPhotos]]){const select=$(id);select.replaceChildren();for(const photo of photos){const option=document.createElement('option');option.value=String(photo.id);option.textContent=fmtTime(photo.captured_at);select.append(option);}}
  $('photo-reference-select').value=String(ref.id);$('camera-reference-image').hidden=false;$('camera-reference-image').src=`/photos/${encodeURIComponent(ref.filename)}?revision=${ref.image_revision||''}`;$('camera-reference-time').textContent=new Date(ref.captured_at).toLocaleString('ca-ES');
  const slider=$('photo-timeline');slider.max=String(Math.max(0,photoLibrary.length-1));slider.disabled=photoLibrary.length<2;
  $('camera-library-count').textContent=`${photoLibrary.length} imatges disponibles`;
  const id=(!finalPinned&&!timelapseTimer)?photoLibrary.at(-1).id:PanettoneCameraState.preservePhotoId(selectedFinalId,photoLibrary);
  if(!growthCalibration){growthCalibration={...(vesselCalibration||{left_x:.32,right_x:.68,bottom_y:.94}),initial_surface_y:.72,photo_id:ref.id,captured_at:ref.captured_at};calibrationDirty=true;}
  if(!photoLibrary.some(p=>String(p.id)===String(playbackEndId)))playbackEndId=null;
  selectPhoto(id,{manual:false});
  const grid=$('photo-grid');grid.replaceChildren();const thumbnails=PanettoneCameraState.sample(allPhotos,$('photo-sampling').value);
  $('photo-count').textContent=`${thumbnails.length} mostrades · ${allPhotos.length} originals`;
  for(const photo of thumbnails){const button=document.createElement('button');button.type='button';button.className='photo-item';const img=document.createElement('img');img.loading='lazy';img.src=`/photos/${encodeURIComponent(photo.filename)}`;img.alt=`Captura ${fmtTime(photo.captured_at)}`;const time=document.createElement('time');time.textContent=fmtTime(photo.captured_at);button.append(img,time);button.onclick=()=>{if(photoLibrary.some(p=>p.id===photo.id))selectPhoto(photo.id);else $('calibration-feedback').textContent='Aquesta captura és anterior a la referència. Selecciona-la com a fotografia inicial per analitzar-la.';};grid.append(button);}
}
// Camera state belongs to a fermentation, never to the last request or picker.
function rememberCameraSelection(){
  if(cameraFermentationId===null)return;
  cameraSelections.set(String(cameraFermentationId),{
    finalId:selectedFinalId,finalPinned,playbackEndId,
    draft:calibrationDirty&&calibrationTouched&&growthCalibration?{...growthCalibration}:null,
    referenceId:calibrationDirty&&calibrationTouched?selectedReferenceId:null
  });
}
function cameraLoadStatus(message,busy=false){
  $('camera-load-status').textContent=message;
  $('page-camera').setAttribute('aria-busy',String(busy));
  for(const id of ['calibration-save','calibration-reset','calibration-minus','calibration-plus','calibration-guide','photo-reference-select','photo-select'])$(id).disabled=allPhotos.length===0;
}
function resetCameraSelection({forget=true}={}){
  ++cameraSelectionGeneration;
  if(forget)cameraSelections.delete(String(cameraFermentationId));
  stopPlayback();clearTimeout(cameraAnalysisTimer);++cameraRequestSequence;++currentImageSequence;
  selectedReferenceId=null;selectedFinalId=null;growthCalibration=null;savedGrowthCalibration=null;vesselCalibration=null;
  calibrationDirty=false;calibrationTouched=false;explicitReferenceSelection=false;finalPinned=false;playbackEndId=null;manualSurfaceDraft=null;$('manual-editor').hidden=true;
  currentImageReady=false;displayCalibrationSignature=null;growthHistoryCache=[];allPhotos=[];photoLibrary=[];
  for(const id of ['camera-current-image','camera-reference-image']){const image=$(id);image.hidden=true;image.removeAttribute('src');image.dataset.photoId='';image.dataset.imageRevision='';}
  $('camera-reference-time').textContent='—';$('camera-current-time').textContent='—';$('calibration-feedback').textContent='';
  renderPhotoLibrary([]);$('photo-latest').disabled=true;
}
function selectCameraFermentation(id,{followActive=false,fetchNow=true}={}){
  const next=Number(id);if(!Number.isSafeInteger(next)||next<1)return;
  cameraFollowsActive=followActive;
  if(String(next)===String(cameraFermentationId)){$('camera-fermentation').value=String(next);return;}
  rememberCameraSelection();cameraFermentationId=next;resetCameraSelection({forget:false});
  const saved=cameraSelections.get(String(next));
  if(saved){
    selectedFinalId=saved.finalId;finalPinned=saved.finalPinned;playbackEndId=saved.playbackEndId;
    if(saved.draft){growthCalibration={...saved.draft};selectedReferenceId=saved.referenceId;calibrationDirty=true;calibrationTouched=true;}
  }
  $('camera-fermentation').value=String(next);
  cameraLoadStatus(`Carregant la fermentació #${next}…`,true);
  if(fetchNow)void refreshCamera();
}
async function refreshCamera(){
  if(cameraFermentationId===null)return;
  clearTimeout(cameraAnalysisTimer);
  const sequence=++cameraRequestSequence,fermentation=cameraFermentationId;
  cameraLoadStatus(`${allPhotos.length?'Actualitzant':'Carregant'} la fermentació #${fermentation}…`,true);
  try{
    const data=await json(`/api/growth/sequence?fermentation_id=${fermentation}${selectedReferenceId?`&reference_id=${selectedReferenceId}`:''}`);
    if(sequence!==cameraRequestSequence||String(fermentation)!==String(cameraFermentationId))return;
    if(data.fermentation_id!==undefined&&String(data.fermentation_id)!==String(fermentation))throw new Error('La resposta no correspon a la fermentació seleccionada.');
    vesselCalibration=data.vessel;
    if(!calibrationDirty||!calibrationTouched){calibrationDirty=false;savedGrowthCalibration=data.calibration;growthCalibration=data.calibration?{...data.calibration}:null;}
    if(!selectedReferenceId)selectedReferenceId=data.reference_id;
    displayCalibrationSignature=data.calibration_signature;data.frames=data.frames.map(p=>({...p,analysisSignature:displayCalibrationSignature}));
    const measured=new Map(data.frames.map(p=>[p.id,p]));
    growthHistoryCache=data.frames;renderPhotoLibrary((data.available_photos||data.frames).map(p=>measured.get(p.id)||p));renderGrowth();drawGrowthChart(data.frames);
    const item=fermentationsCache.find(row=>String(row.id)===String(fermentation));
    const state=item?.archived_at?'Arxivada':item?.ended_at?'Finalitzada':'Activa';
    cameraLoadStatus(`Fermentació #${fermentation} · ${state} · ${allPhotos.length} fotografies${data.pending?' · Analitzant…':''}`);
    if(data.pending&&location.hash==='#camera')cameraAnalysisTimer=setTimeout(refreshCamera,1500);
  }catch(error){
    if(sequence!==cameraRequestSequence||String(fermentation)!==String(cameraFermentationId))return;
    cameraLoadStatus(`No s’ha pogut carregar la fermentació #${fermentation}: ${error.message}`);
    console.warn('No s’ha pogut carregar la fermentació seleccionada',error);
  }
}
function renderCameraFermentations(){
  if(cameraFollowsActive){const next=activeFermentation?.id??fermentationsCache[0]?.id??null;if(next!==null&&String(next)!==String(cameraFermentationId))selectCameraFermentation(next,{followActive:true,fetchNow:false});}
  const select=$('camera-fermentation');
  // Keep native Safari pickers intact during polling unless their options change.
  const signature=JSON.stringify(fermentationsCache.map(row=>[row.id,row.started_at,row.ended_at,row.archived_at]));
  if(select.dataset.optionsSignature!==signature){
    select.replaceChildren();
    for(const row of fermentationsCache){const option=document.createElement('option');option.value=String(row.id);option.textContent=`#${row.id} · ${new Date(row.started_at).toLocaleString('ca-ES')} · ${row.archived_at?'arxivada':row.ended_at?'finalitzada':'activa'}`;select.append(option);}
    select.dataset.optionsSignature=signature;
    if(cameraFermentationId!==null)select.value=String(cameraFermentationId);
  }
}

async function refresh() {
  void refreshProbe();
  const requestSequence=++refreshSequence;
  const previousActiveId=activeFermentation?.id??null;
  const rangeHours=24; // The chart window must not change live device history.
  try {
    const [state,readings,monitoring,fermenter,fermenterHistoryData,fermentationData]=await Promise.all([
      json('/api/state'),json(`/api/readings?hours=${rangeHours}`),json('/api/monitoring'),json('/api/fermenter'),
      json(`/api/fermenter/history?hours=${rangeHours}`),refreshFermentation(requestSequence,location.hash==='#fermentations')
    ]);
    if(!PanettoneCameraState.isLatestRequest(requestSequence,refreshSequence))return;
    readingsCache=readings;
    renderCameraFermentations();
    fermenterHistoryCache=fermenterHistoryData;
    renderMonitoring(monitoring);
    renderFermenter(fermenter,fermenterHistoryData);
    const reading=state.reading;
    renderCurrentReadings(readings,reading);
    const photo=state.photo,camera=$('camera-status');
    lastPhotoAttempt=photo||lastPhotoAttempt;
    if(photo?.camera_ok&&photo.filename)lastKnownPhoto=photo;
    renderCameraFreshness(lastKnownPhoto,monitoring);
    await refreshUnifiedChart();
    void refreshSimplePhotos();
    lastDashboardRefreshAt=new Date();$('dashboard-refresh').textContent=`Consulta completada · ${lastDashboardRefreshAt.toLocaleTimeString('ca-ES',{hour:'2-digit',minute:'2-digit',second:'2-digit'})}`;$('dashboard-feedback').hidden=true;
    if(location.hash==='#camera')void refreshCamera();
    lastMonitoringState=monitoring;
    renderFermentations();
  }catch(error){if(error.message!=='Sessió caducada'){
    console.warn('No s’ha pogut actualitzar el dashboard',error);
    $('dashboard-feedback').textContent=`No s’ha pogut actualitzar el dashboard. Es mantenen les últimes dades carregades${lastDashboardRefreshAt?` (${lastDashboardRefreshAt.toLocaleTimeString('ca-ES',{hour:'2-digit',minute:'2-digit'})})`:''}.`;
    $('dashboard-feedback').hidden=false;
    if(lastKnownReading)renderReadingFreshness(lastKnownReading);
    if(lastKnownPhoto)renderCameraFreshness(lastKnownPhoto,lastMonitoringState||{active:false});
  }}
}

$('photo-select').addEventListener('change',event=>selectPhoto(event.currentTarget.value));
$('photo-reference-select').addEventListener('change',event=>selectReference(event.currentTarget.value,{userInitiated:true}));
$('use-fermentation-start').addEventListener('click',()=>{
  const photo=autoReferenceForFermentation(fermentationsCache.find(f=>String(f.id)===String(cameraFermentationId)));
  if(!photo){$('calibration-feedback').textContent='Encara no hi ha cap captura a partir de l’inici d’aquesta fermentació.';return;}
  explicitReferenceSelection=false;selectReference(photo.id,{userInitiated:true});
  $('calibration-feedback').textContent='Referència de l’inici seleccionada. Desa el calibratge per conservar-la.';
});
$('photo-previous').addEventListener('click',()=>{const i=photoLibrary.findIndex(photo=>String(photo.id)===$('photo-select').value);if(i>0)selectPhoto(photoLibrary[i-1].id);});
$('photo-next').addEventListener('click',()=>{const i=photoLibrary.findIndex(photo=>String(photo.id)===$('photo-select').value);if(i>=0&&i<photoLibrary.length-1)selectPhoto(photoLibrary[i+1].id);});
$('photo-timeline').addEventListener('input',event=>{const photo=photoLibrary[Number(event.currentTarget.value)];if(photo)selectPhoto(photo.id);});
function playTimelapse(){
  if(!photoLibrary.length)return;
  finalPinned=true;playbackEndId=playbackEndId||selectedFinalId||photoLibrary.at(-1).id;
  const frames=PanettoneCameraState.playbackFrames(photoLibrary,playbackEndId);
  if(!frames.length)return;
  if(String(selectedFinalId)===String(frames.at(-1).id))selectPhoto(frames[0].id,{manual:false});
  $('timelapse-toggle').textContent='Pausa';
  timelapseTimer=setInterval(()=>{const next=PanettoneCameraState.nextPhotoId(selectedFinalId,frames);if(String(next)===String(selectedFinalId)){stopPlayback();return;}selectPhoto(next,{manual:false});},Math.max(75,1500/Number($('timelapse-speed').value)));
}
$('timelapse-toggle').addEventListener('click',()=>{if(timelapseTimer)stopPlayback();else playTimelapse();});
$('timelapse-reset').addEventListener('click',()=>{stopPlayback();finalPinned=true;if(photoLibrary.length)selectPhoto(photoLibrary[Math.min(1,photoLibrary.length-1)].id,{manual:false});});
$('baseline-button').addEventListener('click',async()=>{
  const photo=photoLibrary.find(p=>String(p.id)===$('photo-select').value);if(!photo)return;
  selectReference(photo.id,{userInitiated:true,rebuild:false});$('calibration-feedback').textContent='Desant la fotografia inicial i el calibratge…';
  await saveGrowthCalibration(photo);
});
$('calibration-save').addEventListener('click',async()=>{
  const photo=allPhotos.find(p=>String(p.id)===String(growthCalibration?.photo_id));if(!photo){$('calibration-feedback').textContent='No s’ha pogut desar: la fotografia de referència no està disponible.';return;}
  await saveGrowthCalibration(photo);
});
async function saveGrowthCalibration(photo){
  const fermentation=cameraFermentationId,generation=cameraSelectionGeneration;
  const isCurrent=()=>fermentation===cameraFermentationId&&generation===cameraSelectionGeneration;
  const submitted={...growthCalibration,photo_id:photo.id};
  try{
    await json('/api/growth/calibration',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(submitted)});
    const confirmed=await json(`/api/growth?photo_id=${encodeURIComponent(photo.id)}`);
    const saved=confirmed.calibration;
    if(!isCurrent()){
      const previous=cameraSelections.get(String(fermentation));
      if(previous?.draft&&PanettoneCameraState.calibrationMatches(saved,submitted)&&PanettoneCameraState.calibrationMatches(previous.draft,submitted)){previous.draft=null;previous.referenceId=null;}
      return;
    }
    if(!PanettoneCameraState.calibrationMatches(saved,submitted))throw new Error('El servidor no ha retornat el mateix calibratge que s’ha enviat.');
    if(!PanettoneCameraState.calibrationMatches(growthCalibration,submitted)){savedGrowthCalibration={...saved};$('calibration-feedback').textContent='Calibratge anterior desat; encara hi ha ajustos locals pendents.';return;}
    savedGrowthCalibration={...saved};growthCalibration={...saved};selectedReferenceId=photo.id;selectedFinalId=$('photo-select').value||photo.id;
    calibrationDirty=false;calibrationTouched=false;ignoreBackendCalibration=false;displayCalibrationSignature=null;growthHistoryCache=[];renderGrowth();
    const savedAt=saved.saved_at||new Date().toISOString();
    $('calibration-feedback').textContent=`Calibratge desat correctament · ${new Date(savedAt).toLocaleString('ca-ES')}`;
    renderCalibrationGuides();await refreshCamera();
  }catch(error){if(isCurrent())$('calibration-feedback').textContent=`No s’ha pogut desar el calibratge: ${error.message}`;}
}
$('calibration-reset').addEventListener('click',async()=>{
  const fermentation=cameraFermentationId,generation=cameraSelectionGeneration;
  try{
    await json('/api/growth/calibration?fermentation_id='+fermentation,{method:'DELETE'});
    cameraSelections.delete(String(fermentation));
    if(fermentation!==cameraFermentationId||generation!==cameraSelectionGeneration)return;
    resetCameraSelection();const resetGeneration=cameraSelectionGeneration;await refreshCamera();
    if(fermentation===cameraFermentationId&&resetGeneration===cameraSelectionGeneration)$('calibration-feedback').textContent='Calibratge restablert. Els calibratges anteriors es conserven a l’historial intern; fotografies i lectures intactes.';
  }catch(error){if(fermentation===cameraFermentationId&&generation===cameraSelectionGeneration)$('calibration-feedback').textContent=error.message;}
});
$('camera-fermentation').addEventListener('change',event=>selectCameraFermentation(event.currentTarget.value));
$('photo-latest').addEventListener('click',()=>{if(!photoLibrary.length)return;stopPlayback();finalPinned=false;playbackEndId=null;selectPhoto(photoLibrary.at(-1).id,{manual:false});});

$('range').addEventListener('change',()=>void refreshUnifiedChart());
$('chart-session').addEventListener('change',event=>{chartSessionId=event.currentTarget.value;void refreshUnifiedChart();void refreshSimplePhotos();});
$('photo-sampling').addEventListener('change',()=>renderPhotoLibrary(allPhotos));
$('timelapse-speed').addEventListener('change',()=>{if(timelapseTimer){stopPlayback();playTimelapse();}});
let timer;
window.addEventListener('resize',()=>{clearTimeout(timer);timer=setTimeout(refresh,200)});
function refreshOnForeground(){if(document.visibilityState==='hidden')return;clearTimeout(foregroundRefreshTimer);foregroundRefreshTimer=setTimeout(()=>{void refresh();},300);}
window.addEventListener('pageshow',refreshOnForeground);
window.addEventListener('focus',refreshOnForeground);
document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='visible')refreshOnForeground();});
$('probe-form').addEventListener('input',()=>{$('probe-form').dataset.dirty='1';});
$('probe-form').addEventListener('submit',async event=>{
  event.preventDefault();const button=event.currentTarget.querySelector('button');button.disabled=true;
  try{await json('/api/probe',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({enabled:$('probe-enabled').checked,url:$('probe-url').value})});delete $('probe-form').dataset.dirty;await refreshProbe();}
  catch(error){$('probe-config-status').textContent=error.message;}
  finally{button.disabled=false;}
});
showPage(location.hash.slice(1),false);refresh();setInterval(refresh,30000);
setInterval(refreshFermenterOnly,5000);
if('serviceWorker'in navigator){const version=document.body.dataset.appVersion;navigator.serviceWorker.register(`/service-worker.js?v=${encodeURIComponent(version)}`,{updateViaCache:'none'}).catch(()=>{});}
