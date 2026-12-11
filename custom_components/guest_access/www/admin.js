(()=>{
  'use strict';
  const endpoint='/api/guest_access/admin';
  const $=id=>document.getElementById(id);
  let snapshot={entities:[],actions:{},guests:{},audit:[]};
  let selected=null;

  async function api(body){
    const response=await fetch(endpoint,{method:body?'POST':'GET',credentials:'same-origin',headers:body?{'Content-Type':'application/json'}:{},body:body?JSON.stringify(body):undefined});
    if(!response.ok){const message=await response.text();throw Error(message||`Request failed (${response.status})`)}
    return response.json();
  }

  function serviceChoices(domain){
    return ({switch:['switch.turn_on','switch.turn_off'],light:['light.turn_on','light.turn_off'],cover:['cover.open_cover','cover.close_cover'],script:['script.turn_on'],automation:['automation.trigger']})[domain]||[];
  }

  function renderEntityList(){
    const query=$('entitySearch').value.trim().toLocaleLowerCase();
    const domain=$('domainFilter').value;
    const entities=snapshot.entities.filter(item=>(!domain||item.domain===domain)&&(!query||`${item.name} ${item.entity_id} ${item.area}`.toLocaleLowerCase().includes(query)));
    const host=$('entityList');host.replaceChildren();
    if(!entities.length){const empty=document.createElement('div');empty.className='entity-empty';empty.textContent=snapshot.entities.length?'No entities match this search.':'No supported Home Assistant entities were found.';host.append(empty);return}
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
    const label=$('actionLabel');if(!label.value||selected.previousEntity!==entity.entity_id)label.value=entity.name;
    const select=$('actionService');select.replaceChildren();
    for(const service of serviceChoices(entity.domain)){const option=document.createElement('option');option.value=service;option.textContent=service;select.append(option)}
    select.disabled=!select.options.length;
    if(!select.options.length){const option=document.createElement('option');option.textContent='No supported action';select.append(option)}
    $('selectedEntity').textContent=`Selected: ${entity.name} · ${entity.entity_id}`;$('selectedEntity').hidden=false;
    renderEntityList();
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
      const detail=document.createElement('span');detail.className='control-sub';detail.textContent=`${action.entity_id} · ${action.service}`;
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
    renderEntityList();renderControls();renderGuests();renderAudit();
  }

  async function refresh(){
    $('refresh').disabled=true;
    try{snapshot=await api();render();$('refresh').setAttribute('aria-label','Dashboard refreshed')}
    catch(error){showError(error)}finally{$('refresh').disabled=false}
  }

  function showError(error){const status=$('actionStatus');status.textContent=error.message;status.classList.add('error');window.setTimeout(()=>{status.textContent='';status.classList.remove('error')},7000)}

  $('entitySearch').addEventListener('input',renderEntityList);$('domainFilter').addEventListener('change',renderEntityList);$('refresh').addEventListener('click',refresh);
  $('newAction').addEventListener('submit',async event=>{
    event.preventDefault();if(!selected)return;
    const button=event.currentTarget.querySelector('button[type="submit"]');button.disabled=true;
    try{const service=$('actionService').value;const slug=selected.entity_id.toLowerCase().replace(/[^a-z0-9_-]+/g,'_').replace(/^_+|_+$/g,'').slice(0,22);const actionId=`entity_${slug}_${service.replace('.','_')}`.slice(0,48);await api({operation:'set_action',action:{id:actionId,label:$('actionLabel').value,service,entity_id:selected.entity_id}});$('actionStatus').textContent='Control added. Choose which guests can use it.';$('actionStatus').classList.remove('error');await refresh()}
    catch(error){showError(error)}finally{button.disabled=false}
  });
  $('newGuest').addEventListener('submit',async event=>{
    event.preventDefault();const form=event.currentTarget;const fields=new FormData(form);const button=form.querySelector('button[type="submit"]');button.disabled=true;
    try{const result=await api({operation:'create_guest',guest_id:fields.get('id'),name:fields.get('name')});$('newLink').textContent=`Copy this link now; it will not be shown again:\n${result.url}`;$('newLink').classList.remove('error');form.reset();await refresh()}
    catch(error){$('newLink').textContent=error.message;$('newLink').classList.add('error')}
    finally{button.disabled=false}
  });
  refresh();
})();
