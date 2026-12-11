(()=>{
  'use strict';
  const endpoint='/api/guest_access/admin';
  const $=id=>document.getElementById(id);
  let snapshot={entities:[],actions:{},guests:{},audit:[],update:{},pages:[{id:'page_1',name:'Page 1'}],action_pages:{}};
  let selected=null;
  let loading=false;
  let entityError='';
  let refreshSequence=0;
  const pendingRequests=new Map();

  async function api(body){
    if(window.parent===window)throw Error('Open Guest Access from the Home Assistant sidebar to manage guests.');
    const requestId=[...crypto.getRandomValues(new Uint8Array(16))].map(value=>value.toString(16).padStart(2,'0')).join('');
    return new Promise((resolve,reject)=>{
      const timeoutMs=body?.operation==='install_update'?180000:40000;
      const timeout=window.setTimeout(()=>{pendingRequests.delete(requestId);reject(Error('Home Assistant did not respond. Check the connection and try again.'))},timeoutMs);
      pendingRequests.set(requestId,{resolve,reject,timeout});
      window.parent.postMessage({type:'guest_access_api_request',request_id:requestId,endpoint,method:body?'POST':'GET',...(body?{body}:{})},window.location.origin);
    });
  }

  function renderEntityList(){
    const query=$('entitySearch').value.trim().toLocaleLowerCase();
    const service=$('actionService').value;
    const domain=service?service.split('.',1)[0]:'';
    const entities=snapshot.entities.filter(item=>(!domain||item.domain===domain)&&(!query||`${item.name} ${item.entity_id} ${item.area}`.toLocaleLowerCase().includes(query)));
    const host=$('entityList');host.replaceChildren();
    if(!entities.length){const empty=document.createElement('div');empty.className='entity-empty';empty.textContent=loading?'Loading Home Assistant entities…':entityError?`Could not load entities: ${entityError}`:!service?'Choose an action in Step 1 to show matching entities.':snapshot.entities.length?`No ${domain} entities match this search. Clear the search or check that the entity supports this action.`:'No supported Home Assistant entities were returned. Check the dashboard connection and refresh.';host.append(empty);return}
    for(const entity of entities){
      const button=document.createElement('button');button.type='button';button.className='entity-option';button.setAttribute('role','option');button.setAttribute('aria-selected',String(selected?.entity_id===entity.entity_id));
      const name=document.createElement('span');name.className='entity-name';name.textContent=entity.name;
      const meta=document.createElement('span');meta.className='entity-meta';meta.textContent=[entity.area,entity.entity_id].filter(Boolean).join(' · ');name.append(meta);
      const state=document.createElement('span');state.className='entity-state';state.textContent=entity.state;
      button.append(name,state);button.addEventListener('click',()=>selectEntity(entity));host.append(button);
    }
  }

  function selectEntity(entity){
    selected=entity;
    $('actionEntity').value=entity.entity_id;
    const service=$('actionService').value;
    const actionName=({'script.turn_on':'Run','automation.trigger':'Trigger','button.press':'Press','switch.control':'Control','switch.turn_on':'Control','switch.turn_off':'Control','light.control':'Control','light.turn_on':'Control','light.turn_off':'Control','cover.open_cover':'Open','cover.close_cover':'Close'})[service]||'Use';
    $('actionLabel').value=`${actionName} ${entity.name}`.slice(0,64);
    $('selectedEntity').textContent=`Selected: ${entity.name} · ${entity.entity_id}`;$('selectedEntity').hidden=false;
    renderEntityList();
  }

  function renderActionPageOptions(){
    const host=$('actionPageOptions');host.replaceChildren();
    const legend=document.createElement('legend');legend.textContent='Show this button on';host.append(legend);
    for(const [index,page]of snapshot.pages.entries()){
      const label=document.createElement('label');const input=document.createElement('input');input.type='checkbox';input.name='page_ids';input.value=page.id;input.checked=index===0;
      label.append(input,document.createTextNode(page.name));host.append(label);
    }
  }

  function renderPages(){
    const host=$('pagesList');host.replaceChildren();
    if(!snapshot.pages.length){const empty=document.createElement('p');empty.className='empty';empty.textContent='At least one page is required.';host.append(empty);return}
    const actions=Object.entries(snapshot.actions);
    for(const page of snapshot.pages){
      const card=document.createElement('section');card.className='page-card';
      const heading=document.createElement('div');heading.className='page-heading';
      const name=document.createElement('input');name.className='input';name.value=page.name;name.maxLength=64;name.setAttribute('aria-label',`Name for ${page.name}`);
      const save=document.createElement('button');save.type='button';save.className='button';save.textContent='Save name';save.addEventListener('click',async()=>{save.disabled=true;try{await api({operation:'rename_page',page_id:page.id,name:name.value});$('pageStatus').textContent='Page name saved.';$('pageStatus').classList.remove('error');await refresh()}catch(error){$('pageStatus').textContent=error.message;$('pageStatus').classList.add('error')}finally{save.disabled=false}});
      const remove=document.createElement('button');remove.type='button';remove.className='button danger';remove.textContent='Remove page';remove.disabled=snapshot.pages.length<=1;remove.setAttribute('aria-label',`Remove ${page.name}`);remove.addEventListener('click',async()=>{remove.disabled=true;try{await api({operation:'remove_page',page_id:page.id});$('pageStatus').textContent='Page removed. Any buttons on it were moved to the first remaining page.';$('pageStatus').classList.remove('error');await refresh()}catch(error){$('pageStatus').textContent=error.message;$('pageStatus').classList.add('error')}finally{remove.disabled=snapshot.pages.length<=1}});
      heading.append(name,save,remove);card.append(heading);
      const controls=document.createElement('div');controls.className='page-controls';
      if(!actions.length){const empty=document.createElement('span');empty.className='guest-sub';empty.textContent='Add a control first, then choose this page in the button list.';controls.append(empty)}
      for(const [actionId,action]of actions){
        const label=document.createElement('label');const input=document.createElement('input');input.type='checkbox';input.checked=(snapshot.action_pages[actionId]||[snapshot.pages[0].id]).includes(page.id);input.setAttribute('aria-label',`${action.label} on ${page.name}`);
        input.addEventListener('change',async()=>{
          input.disabled=true;
          const assigned=snapshot.action_pages[actionId]||[snapshot.pages[0].id];
          const selected=input.checked?[...new Set([...assigned,page.id])]:assigned.filter(id=>id!==page.id);
          try{await api({operation:'set_action_pages',action_id:actionId,page_ids:selected});$('pageStatus').textContent=`${action.label} page placement saved.`;$('pageStatus').classList.remove('error');await refresh()}
          catch(error){input.checked=!input.checked;$('pageStatus').textContent=error.message;$('pageStatus').classList.add('error')}
          finally{input.disabled=false}
        });
        label.append(input,document.createTextNode(action.label));controls.append(label);
      }
      card.append(controls);host.append(card);
    }
  }

  function makeButton(label,operation,guestId,deviceId){
    const button=document.createElement('button');button.type='button';button.className='button';button.textContent=label;
    button.addEventListener('click',async()=>{button.disabled=true;try{const result=await api({operation,guest_id:guestId,...(deviceId?{device_id:deviceId}:{})});if(operation==='rotate_link'){$('newLink').textContent=`Copy this link now; it will not be shown again:\n${result.url}`;$('newLink').classList.remove('error');$('newLink').scrollIntoView({behavior:'smooth',block:'center'})}await refresh()}catch(error){showError(error)}finally{button.disabled=false}});return button;
  }

  function renderControls(){
    const host=$('controlsList');host.replaceChildren();const actions=Object.entries(snapshot.actions);
    if(!actions.length){const empty=document.createElement('p');empty.className='empty';empty.textContent='Select an entity above to add your first guest control.';host.append(empty);return}
    for(const [id,action]of actions){
      const row=document.createElement('div');row.className='control-row';
      const title=document.createElement('span');title.className='guest-title';title.textContent=action.label;
      const pageNames=(snapshot.action_pages[id]||[snapshot.pages[0]?.id]).map(pageId=>snapshot.pages.find(page=>page.id===pageId)?.name).filter(Boolean);
      const detail=document.createElement('span');detail.className='control-sub';detail.textContent=`${action.entity_id} · ${action.service} · ${pageNames.join(', ')}`;
      const remove=document.createElement('button');remove.type='button';remove.className='button danger';remove.textContent='Remove';remove.addEventListener('click',async()=>{remove.disabled=true;try{await api({operation:'remove_action',action_id:id});await refresh()}catch(error){showError(error)}finally{remove.disabled=false}});
      row.append(title,detail,remove);
      host.append(row);
    }
  }

  function renderGuests(){
    const host=$('guests');host.replaceChildren();const guests=Object.entries(snapshot.guests);
    if(!guests.length){const empty=document.createElement('p');empty.className='empty';empty.textContent='No guests yet. Create a guest link above to get started.';host.append(empty);return}
    for(const [id,guest]of guests){
      const row=document.createElement('div');row.className='guest-row';
      const title=document.createElement('div');const name=document.createElement('span');name.className='guest-title';name.textContent=guest.name;const sub=document.createElement('span');sub.className='guest-sub';sub.textContent=`${id} · ${guest.enabled?'Link active':'Link revoked'}`;title.append(name,sub);
      const grants=document.createElement('div');grants.className='guest-permissions';
      const actions=Object.entries(snapshot.actions);
      if(!actions.length){const note=document.createElement('span');note.className='guest-sub';note.textContent='Add controls above to grant access.';grants.append(note)}
      for(const [actionId,action]of actions){const label=document.createElement('label');const input=document.createElement('input');input.type='checkbox';input.checked=(guest.actions||[]).includes(actionId);input.setAttribute('aria-label',`${action.label} access for ${guest.name}`);input.addEventListener('change',async()=>{input.disabled=true;const chosen=[...grants.querySelectorAll('input:checked')].map(item=>item.value);try{await api({operation:'set_permissions',guest_id:id,actions:chosen});await refresh()}catch(error){input.checked=!input.checked;showError(error)}finally{input.disabled=false}});input.value=actionId;label.append(input,document.createTextNode(action.label));grants.append(label)}
      const actionsHost=document.createElement('div');actionsHost.className='row';actionsHost.append(makeButton(guest.enabled?'Rotate link':'Create new link','rotate_link',id));
      const revoke=makeButton('Revoke','revoke_link',id);revoke.classList.add('danger');revoke.disabled=!guest.enabled;actionsHost.append(revoke);
      row.append(title,grants,actionsHost);host.append(row);
      for(const device of guest.devices||[]){const deviceRow=document.createElement('div');deviceRow.className='device-row';deviceRow.append(document.createTextNode(`${device.label||'Browser'} · ${device.approved?'Approved':'Waiting for approval'} `));if(!device.approved)deviceRow.append(makeButton('Approve','approve_device',id,device.id));deviceRow.append(makeButton('Remove browser','revoke_device',id,device.id));host.append(deviceRow)}
    }
  }

  function renderAudit(){
    const host=$('audit');host.replaceChildren();const events=(snapshot.audit||[]).slice().reverse();
    if(!events.length){const empty=document.createElement('p');empty.className='empty';empty.textContent='No guest activity has been recorded.';host.append(empty);return}
    for(const event of events){const row=document.createElement('div');row.className='audit-row';const label=document.createElement('span');label.textContent=`${snapshot.guests[event.guest_id]?.name||event.guest_id} · ${event.label}`;const time=document.createElement('time');time.dateTime=event.at;const parsed=new Date(event.at);time.textContent=Number.isNaN(parsed.valueOf())?event.at:parsed.toLocaleString();row.append(label,time);host.append(row)}
  }

  function render(){
    $('entityCount').textContent=snapshot.entities.length.toLocaleString();$('controlCount').textContent=Object.keys(snapshot.actions).length.toLocaleString();$('guestCount').textContent=Object.keys(snapshot.guests).length.toLocaleString();
    renderEntityList();renderActionPageOptions();renderControls();renderPages();renderGuests();renderAudit();renderUpdate();
  }

  async function refresh(){
    const sequence=++refreshSequence;
    $('refresh').disabled=true;
    loading=true;entityError='';renderEntityList();
    try{const nextSnapshot=await api();if(sequence!==refreshSequence)return;snapshot=nextSnapshot;loading=false;render();$('refresh').setAttribute('aria-label','Dashboard refreshed')}
    catch(error){if(sequence!==refreshSequence)return;loading=false;entityError=error.message;renderEntityList();showError(error)}finally{if(sequence===refreshSequence)$('refresh').disabled=false}
  }

  function showError(error){const status=$('actionStatus');status.textContent=error.message;status.classList.add('error');window.setTimeout(()=>{status.textContent='';status.classList.remove('error')},7000)}

  function setUpdateMessage(message,error=false,releaseUrl=''){
    const status=$('updateStatus');status.replaceChildren(document.createTextNode(message));status.classList.toggle('error',error);
    if(releaseUrl){const link=document.createElement('a');link.href=releaseUrl;link.target='_blank';link.rel='noopener noreferrer';link.textContent=' View release notes';status.append(link)}
  }

  function renderUpdate(){
    const update=snapshot.update||{};
    $('installedVersion').textContent=`Installed version ${update.installed_version||'unknown'}`;
    $('installUpdate').hidden=!update.update_available;
    $('restartHomeAssistant').hidden=!update.restart_required;
    if(update.update_available)setUpdateMessage(`Version ${update.latest_version} is available. Install it as step 2.`,false,update.release_url);
    else if(update.restart_required)setUpdateMessage(`Version ${update.installed_version} is installed. Restart Home Assistant as step 3.`);
    else if(update.latest_version)setUpdateMessage(`Guest Access is up to date (${update.installed_version}).`);
  }

  window.addEventListener('message',event=>{
    if(event.origin!==window.location.origin||event.source!==window.parent)return;
    const message=event.data;
    if(message?.type==='guest_access_panel_connected'){void refresh();return}
    if(message?.type!=='guest_access_api_response'||typeof message.request_id!=='string')return;
    const pending=pendingRequests.get(message.request_id);
    if(!pending)return;
    pendingRequests.delete(message.request_id);window.clearTimeout(pending.timeout);
    if(message.status<200||message.status>=300){pending.reject(Error(message.body||`Request failed (${message.status||'no response'})`));return}
    try{pending.resolve(JSON.parse(message.body))}catch{pending.reject(Error('Home Assistant returned an invalid response.'))}
  });
  if(window.parent===window){$('guests').textContent='Open Guest Access from the Home Assistant sidebar to manage guests.'}
  else $('guests').textContent='Connecting to Home Assistant…';
  $('entitySearch').addEventListener('input',renderEntityList);$('refresh').addEventListener('click',refresh);
  $('startAddPage').addEventListener('click',()=>{$('newPage').hidden=false;$('pageName').focus()});
  $('cancelAddPage').addEventListener('click',()=>{$('newPage').reset();$('newPage').hidden=true;$('startAddPage').focus()});
  $('newPage').addEventListener('submit',async event=>{
    event.preventDefault();const button=event.currentTarget.querySelector('button[type="submit"]');button.disabled=true;
    try{const result=await api({operation:'add_page',name:$('pageName').value});snapshot.pages.push(result.page);event.currentTarget.reset();event.currentTarget.hidden=true;$('pageStatus').textContent='Page added. Choose which controls should appear on it.';$('pageStatus').classList.remove('error');render()}
    catch(error){$('pageStatus').textContent=error.message;$('pageStatus').classList.add('error')}
    finally{button.disabled=false}
  });
  $('checkUpdate').addEventListener('click',async()=>{
    const button=$('checkUpdate');button.disabled=true;button.textContent='Checking…';setUpdateMessage('Checking GitHub for the latest stable release…');
    try{const result=await api({operation:'check_update'});snapshot.update=result.update;renderUpdate()}
    catch(error){setUpdateMessage(error.message,true)}
    finally{button.disabled=false;button.textContent='Check for updates'}
  });
  $('installUpdate').addEventListener('click',async()=>{
    const button=$('installUpdate');button.disabled=true;setUpdateMessage('Downloading and validating the update. Keep this page open…');
    try{const result=await api({operation:'install_update'});snapshot.update=result.update;renderUpdate()}
    catch(error){setUpdateMessage(error.message,true)}
    finally{button.disabled=false}
  });
  $('restartHomeAssistant').addEventListener('click',async()=>{
    const button=$('restartHomeAssistant');button.disabled=true;setUpdateMessage('Sending the Home Assistant restart request…');
    try{await api({operation:'restart_home_assistant'});setUpdateMessage('Restart requested. Home Assistant will be unavailable briefly while it restarts.')}
    catch(error){button.disabled=false;setUpdateMessage(error.message,true)}
  });
  $('actionService').addEventListener('change',()=>{selected=null;$('actionEntity').value='';$('actionLabel').value='';$('selectedEntity').hidden=true;renderEntityList()});
  $('startAddControl').addEventListener('click',()=>{$('controlWizard').hidden=false;$('startAddControl').setAttribute('aria-expanded','true');$('controlWizard').scrollIntoView({behavior:'smooth',block:'start'});$('actionService').focus()});
  $('cancelAddControl').addEventListener('click',()=>{$('controlWizard').hidden=true;$('startAddControl').setAttribute('aria-expanded','false');$('newAction').reset();$('actionService').value='';selected=null;$('actionEntity').value='';$('selectedEntity').hidden=true;renderEntityList();$('startAddControl').focus()});
  $('newAction').addEventListener('submit',async event=>{
    event.preventDefault();if(!selected||!$('actionService').value)return;
    const button=event.currentTarget.querySelector('button[type="submit"]');button.disabled=true;
    try{const pageIds=[...$('actionPageOptions').querySelectorAll('input:checked')].map(input=>input.value);if(!pageIds.length)throw Error('Choose at least one guest page for this control.');const service=$('actionService').value;const slug=selected.entity_id.toLowerCase().replace(/[^a-z0-9_-]+/g,'_').replace(/^_+|_+$/g,'').slice(0,22);const actionId=`entity_${slug}_${service.replace('.','_')}`.slice(0,48);await api({operation:'set_action',page_ids:pageIds,action:{id:actionId,label:$('actionLabel').value,service,entity_id:selected.entity_id}});$('actionStatus').textContent='Control saved on the selected page. Choose which guests can use it below.';$('actionStatus').classList.remove('error');$('controlWizard').hidden=true;$('startAddControl').setAttribute('aria-expanded','false');event.currentTarget.reset();$('actionService').value='';selected=null;$('actionEntity').value='';$('selectedEntity').hidden=true;renderEntityList();await refresh()}
    catch(error){showError(error)}finally{button.disabled=false}
  });
  $('newGuest').addEventListener('submit',async event=>{
    event.preventDefault();const form=event.currentTarget;const fields=new FormData(form);const button=form.querySelector('button[type="submit"]');button.disabled=true;
    try{const rawName=String(fields.get('name')||'').trim();const slug=rawName.toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g,'').replace(/[^a-z0-9_-]+/g,'-').replace(/^-+|-+$/g,'').slice(0,32)||'guest';const suffix=[...crypto.getRandomValues(new Uint8Array(4))].map(value=>value.toString(16).padStart(2,'0')).join('');const result=await api({operation:'create_guest',guest_id:`${slug}-${suffix}`,name:rawName});$('newLink').textContent=`${rawName} · copy this link now; it will not be shown again:\n${result.url}`;$('newLink').classList.remove('error');form.reset();snapshot.guests[result.guest_id]={name:rawName,enabled:true,actions:[],devices:[]};renderGuests();$('guestCount').textContent=Object.keys(snapshot.guests).length.toLocaleString()}
    catch(error){$('newLink').textContent=error.message;$('newLink').classList.add('error')}
    finally{button.disabled=false}
  });
})();
