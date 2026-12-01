import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { once } from 'node:events';
import { request as httpRequest } from 'node:http';
import express from 'express';
import { database, attachTestAuthAdmin } from './database.mjs';
import { executeOperation, makeHandler } from '../backend/handler.mjs';
import { DealDeskClient } from '../src/client.mjs';
import { createServer, createHttpApp } from '../src/server.mjs';
import { invoke, tools } from '../src/tools.mjs';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { fileURLToPath } from 'node:url';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';

let pg,db;
const config={organizationId:'azre-test',writes:true,archive:true};
const run=req=>executeOperation(db,req,config);
const fixture=async(table,payload)=> (await run({action:'create',table,request_id:randomUUID(),payload})).record;
before(async()=>{({pg,db}=await database());attachTestAuthAdmin(db);});
after(async()=>{await pg.close();});

test('migration is repeatable and audit stores field names, not note content',async()=>{
  await pg.exec(await readFile(new URL('../backend/001-plugin.sql',import.meta.url),'utf8'));
  const row=await fixture('Deals',{address:'100 Test Lane'});
  await run({action:'append_note',table:'Deals',id:row.id,expected_revision:row._revision,note:'private-note-value'});
  const result=await pg.query('SELECT * FROM "PluginAudit" WHERE "entityId"=$1',[row.id]);
  assert.equal(result.rows.length,2);
  assert.ok(result.rows[1].changedFields.includes('logs'));
  assert.ok(!JSON.stringify(result.rows).includes('private-note-value'));
});
test('organization isolation applies to reads, writes and task targets',async()=>{
  const row=await fixture('Deals',{address:'Tenant boundary'});
  const foreign={...config,organizationId:'other-org'};
  assert.equal((await executeOperation(db,{action:'read',table:'Deals',id:row.id},foreign)).records.length,0);
  await assert.rejects(executeOperation(db,{action:'update',table:'Deals',id:row.id,expected_revision:0,payload:{address:'Cross-tenant'}},foreign),{code:'NOT_FOUND'});
  await assert.rejects(executeOperation(db,{action:'create',table:'PluginTasks',request_id:randomUUID(),payload:{title:'Bad target',entityType:'Deals',entityId:row.id,dueDate:'2026-10-01'}},foreign),{code:'NOT_FOUND'});
});
test('concurrent edits cannot overwrite each other, including frontend writes',async()=>{
  const row=await fixture('Deals',{address:'Concurrent fixture',renovationEstimate:100});
  const results=await Promise.allSettled([200,300].map(value=>run({action:'update',table:'Deals',id:row.id,expected_revision:0,payload:{renovationEstimate:value}})));
  assert.equal(results.filter(r=>r.status==='fulfilled').length,1);
  assert.equal(results.find(r=>r.status==='rejected').reason.code,'CONFLICT');
  await pg.query('UPDATE "Deals" SET address=$1 WHERE id=$2',['Frontend edit',row.id]);
  await assert.rejects(run({action:'update',table:'Deals',id:row.id,expected_revision:1,payload:{renovationEstimate:400}}),{code:'CONFLICT'});
});
test('notes append without losing history and buy boxes merge',async()=>{
  const row=await fixture('Buyers',{name:'Buyer fixture',buyBox:{locations:'City: Atlanta',minPrice:200,maxPrice:500}});
  const updated=(await run({action:'update',table:'Buyers',id:row.id,expected_revision:0,payload:{buyBox:{maxPrice:600}}})).record;
  assert.equal(updated.buyBox.locations,'City: Atlanta');
  assert.equal(updated.buyBox.minPrice,200);
  await run({action:'append_note',table:'Buyers',id:row.id,expected_revision:1,note:'First note'});
  const last=(await run({action:'append_note',table:'Buyers',id:row.id,expected_revision:2,note:'Second note'})).record;
  assert.equal(last.notes.length,2);
  await assert.rejects(run({action:'update',table:'Buyers',id:row.id,expected_revision:3,payload:{buyBox:{maxPrice:50}}}));
});
test('creation request IDs prevent sequential duplicates and conflicting reuse',async()=>{
  const request={action:'create',table:'Deals',request_id:randomUUID(),payload:{address:'Idempotency fixture'}};
  await run(request);
  assert.equal((await run(request)).replayed,true);
  await assert.rejects(run({...request,payload:{address:'Different'}}),{code:'REQUEST_ID_REUSED'});
});
test('archive is reversible, excludes search, and prevents hidden edits',async()=>{
  const row=await fixture('Deals',{address:'Archive fixture'});
  await run({action:'archive',table:'Deals',id:row.id,expected_revision:0,reason:'Test'});
  assert.equal((await run({action:'read',table:'Deals',id:row.id})).records.length,0);
  await assert.rejects(run({action:'update',table:'Deals',id:row.id,expected_revision:1,payload:{address:'Bad edit'}}),{code:'ARCHIVED'});
  await run({action:'restore',table:'Deals',id:row.id,expected_revision:1});
  assert.equal((await run({action:'read',table:'Deals',id:row.id})).records.length,1);
});
test('pagination covers all pages, search text is literal, and unsupported writes fail',async()=>{
  for(let i=0;i<3;i++) await fixture('Deals',{address:`Paging_test_${i}`});
  const first=await run({action:'read',table:'Deals',query:'Paging_test_',limit:2});
  assert.equal(first.records.length,2); assert.equal(first.next_offset,2);
  const second=await run({action:'read',table:'Deals',query:'Paging_test_',limit:2,offset:2});
  assert.equal(second.records.length,1);assert.equal(second.next_offset,null);
  await assert.rejects(run({action:'read',table:'Users'}));
  await assert.rejects(executeOperation(db,{action:'delete',table:'Deals',id:first.records[0].id},{...config,writes:false}),{code:'WRITES_DISABLED'});
  const deletedDeal=await run({action:'delete',table:'Deals',id:first.records[0].id});
  assert.equal(deletedDeal.deleted,true);
  assert.equal((await run({action:'read',table:'Deals',id:first.records[0].id})).records.length,0);
  await assert.rejects(run({action:'update',table:'Deals',id:second.records[0].id,expected_revision:0,payload:{organization_id:'escape'}}));
});
test('offer updates target Deals and maintain stage history',async()=>{
  const row=await fixture('Deals',{address:'Offer fixture'});
  const options={client:{operate:run},writes:true,archive:true};
  const result=await invoke('update_offer',{deal_id:row.id,expected_revision:0,fields:{offerPrice:875000,offerDecision:'Seller Counter-Offered'}},options);
  assert.equal(result.record.offerPrice,875000);
  assert.equal(result.record.offerDecisionTracking[0].status,'Seller Counter-Offered');
  assert.equal(result.record.status,'Analyzing');
});
test('write and archive gates enforced independently on both layers',async()=>{
  await assert.rejects(invoke('create_deal',{request_id:randomUUID(),fields:{address:'Blocked'}},{client:{operate:()=>assert.fail('Must not call backend')}}),{code:'WRITES_DISABLED'});
  await assert.rejects(executeOperation(db,{action:'create',table:'Deals',request_id:randomUUID(),payload:{address:'Blocked'}},{...config,writes:false}),{code:'WRITES_DISABLED'});
  const row=await fixture('Deals',{address:'Archive gate'});
  await assert.rejects(executeOperation(db,{action:'archive',table:'Deals',id:row.id,expected_revision:0,reason:'test'},{...config,archive:false}),{code:'ARCHIVE_DISABLED'});
  const key='default-writes-key-'.repeat(2), app=express();app.use(express.json());
  app.post('/default',makeHandler({createClient:()=>db,env:{DEALDESK_PLUGIN_API_KEY:key,DEALDESK_PLUGIN_ORGANIZATION_ID:config.organizationId,SUPABASE_SERVICE_ROLE_KEY:'test-only',VITE_SUPABASE_URL:'https://db.example'}}));
  app.post('/disabled',makeHandler({createClient:()=>db,env:{DEALDESK_PLUGIN_API_KEY:key,DEALDESK_PLUGIN_ORGANIZATION_ID:config.organizationId,SUPABASE_SERVICE_ROLE_KEY:'test-only',VITE_SUPABASE_URL:'https://db.example',DEALDESK_PLUGIN_WRITES:'false',DEALDESK_PLUGIN_ARCHIVE:'false'}}));
  const listener=app.listen(0,'127.0.0.1'); await once(listener,'listening');
  const baseUrl=`http://127.0.0.1:${listener.address().port}`;
  try {
    const reqId=randomUUID();
    const created=await fetch(baseUrl+'/default',{method:'POST',headers:{'Content-Type':'application/json',Authorization:`Bearer ${key}`},body:JSON.stringify({action:'create',table:'Deals',request_id:reqId,payload:{address:'Default Enabled Deal'}})});
    assert.equal(created.status,200);
    const archived=await fetch(baseUrl+'/default',{method:'POST',headers:{'Content-Type':'application/json',Authorization:`Bearer ${key}`},body:JSON.stringify({action:'archive',table:'Deals',id:reqId,expected_revision:0,reason:'test'})});
    assert.equal(archived.status,200);
    const blocked=await fetch(baseUrl+'/disabled',{method:'POST',headers:{'Content-Type':'application/json',Authorization:`Bearer ${key}`},body:JSON.stringify({action:'create',table:'Deals',request_id:randomUUID(),payload:{address:'Blocked'}})});
    assert.equal(blocked.status,403);
  } finally {await new Promise(resolve=>listener.close(resolve));}
});
test('backend HTTP authentication and real client round trip',async()=>{
  const key='test-plugin-key-'.repeat(4), app=express();app.use(express.json());
  app.post('/api/ai/plugin',makeHandler({createClient:()=>db,env:{DEALDESK_PLUGIN_API_KEY:key,DEALDESK_PLUGIN_ORGANIZATION_ID:config.organizationId,SUPABASE_SERVICE_ROLE_KEY:'test-only',VITE_SUPABASE_URL:'https://db.example',DEALDESK_PLUGIN_WRITES:'true'}}));
  const listener=app.listen(0,'127.0.0.1'); await once(listener,'listening');
  const url=`http://127.0.0.1:${listener.address().port}/api/ai/plugin`;
  try {
    assert.equal((await fetch(url,{method:'POST',headers:{'Content-Type':'application/json'},body:'{}'})).status,401);
    const client=new DealDeskClient({url,apiKey:key});
    const result=await client.operate({action:'read',table:'Deals',limit:2}); assert.equal(result.records.length,2);
    assert.ok(!JSON.stringify(result).includes('organization_id'));
  } finally {await new Promise(resolve=>listener.close(resolve));}
});
test('MCP SDK initializes, lists all tools, calls read and rejects mass assignment',async()=>{
  const [a,b]=InMemoryTransport.createLinkedPair();
  const server=createServer({client:{operate:run},writes:true});
  const client=new Client({name:'test',version:'1.0.0'});
  await server.connect(a);await client.connect(b);
  try {
    const result=await client.listTools();assert.equal(result.tools.length,tools.length);
    const read=await client.callTool({name:'search_deals',arguments:{limit:1}}); assert.equal(read.structuredContent.records.length,1);
    const bad=await client.callTool({name:'create_deal',arguments:{request_id:randomUUID(),fields:{address:'Bad',organization_id:'escape'}}});assert.equal(bad.isError,true);
    assert.ok(result.tools.filter(t=>t.name.startsWith('search_')).every(t=>t.annotations.readOnlyHint));
  } finally {await client.close();await server.close();}
});
test('HTTP MCP transport authenticates and rejects browser origins and hostile hosts',async()=>{
  const token='test-mcp-token-'.repeat(4);
  const app=createHttpApp({client:{operate:run}},{token});
  const listener=app.listen(0,'127.0.0.1');await once(listener,'listening');
  const url=new URL(`http://127.0.0.1:${listener.address().port}/mcp`);
  const client=new Client({name:'http-test',version:'1.0.0'});
  try {
    assert.equal((await fetch(url,{method:'POST'})).status,401);
    assert.equal((await fetch(url,{method:'POST',headers:{Authorization:`Bearer ${token}`,Origin:'https://bad.example'}})).status,403);
    const hostileStatus=await new Promise((resolve,reject)=>{const req=httpRequest(url,{method:'POST',headers:{Authorization:`Bearer ${token}`,Host:'bad.example'}},res=>{res.resume();resolve(res.statusCode);});req.on('error',reject);req.end();});
    assert.equal(hostileStatus,403);
    await client.connect(new StreamableHTTPClientTransport(url,{requestInit:{headers:{Authorization:`Bearer ${token}`}}}));
    assert.equal((await client.listTools()).tools.length,tools.length);
    assert.equal((await client.callTool({name:'search_buyers',arguments:{limit:1}})).isError,undefined);
  } finally {await client.close();await new Promise(resolve=>listener.close(resolve));}
});
test('stdio child process exposes tools without writing logs to its protocol stream',async()=>{
  const client=new Client({name:'stdio-test',version:'1.0.0'});
  const transport=new StdioClientTransport({command:process.execPath,args:[fileURLToPath(new URL('../src/server.mjs',import.meta.url))],env:{DEALDESK_PLUGIN_API_KEY:'test-key-'.repeat(8),DEALDESK_PLUGIN_URL:'https://example.com/api/ai/plugin'},stderr:'pipe'});
  try {await client.connect(transport);assert.equal((await client.listTools()).tools.length,tools.length);}
  finally {await client.close();}
});
test('task creation and retrieval use the real plugin task table',async()=>{
  const row=await fixture('Deals',{address:'Task target'});
  const result=await invoke('create_task',{request_id:randomUUID(),fields:{title:'Confirm demolition approval',entityType:'Deals',entityId:row.id,dueDate:'2026-10-01'}},{client:{operate:run},writes:true});
  assert.equal(result.record.status,'Open');
  const found=await invoke('search_tasks',{filters:{entityId:row.id}},{client:{operate:run}});
  assert.equal(found.records[0].title,'Confirm demolition approval');
});
test('full user capabilities: lockBoxCode, Agents/Wholesalers/JVDeals/OffMarket CRUD, move_deal/move_contact, secrets masked, and services',async()=>{
  const d=await fixture('Deals',{address:'700 Full Field St',lockBoxCode:'1234',motivationSignals:['Probate']});
  assert.equal(d.lockBoxCode,'1234');
  assert.deepEqual(d.motivationSignals,['Probate']);
  const agent=(await run({action:'create',table:'Agents',request_id:randomUUID(),payload:{name:'Jane Broker',email:'jane@broker.test',handlesInvestments:true}})).record;
  assert.equal(agent.agentFirstName,'Jane');
  assert.equal(agent.agentLastName,'Broker');
  const movedAgent=await run({action:'move_contact',id:agent.id,expected_revision:agent._revision,source_table:'Agents',target_table:'Wholesalers'});
  assert.equal(movedAgent.moved_to,'Wholesalers');
  assert.equal((await run({action:'read',table:'Agents',id:agent.id})).records.length,0);
  const movedDeal=await run({action:'move_deal',id:d.id,expected_revision:d._revision,target_pipeline:'dfd'});
  assert.equal(movedDeal.moved_to,'JVDeals');
  assert.equal((await run({action:'read',table:'Deals',id:d.id})).records.length,0);
  const om=(await run({action:'create',table:'OffMarketProperties',payload:{Address:'800 Scouter Blvd',City:'Atlanta',State:'GA'}})).record;
  assert.ok(typeof om.id==='number');
  const tms2Ts='2026-11-29T17:12:00.000Z', call3Ts='2026-11-29T17:18:00.000Z';
  const renoComp={sqft:2400,address:'100 Reno Way',saleDate:'02/10/2026',salePrice:800000};
  const newComp={sqft:4652,address:'3886 Rains Ct NE, Brookhaven, GA 30319',saleDate:'03/20/2026',salePrice:2265000};
  const omUpd=(await run({action:'update',table:'OffMarketProperties',id:om.id,expected_revision:om._revision,payload:{Interested:true,'Text Message 2 Sent':true,'TMS 2 Date and Time':tms2Ts,'Called Owner Try 3':true,'Called Try 3 Date and Time':call3Ts,'Renovation ARV':800000,'Renovation ARV Toggle':true,'New Construction ARV':2265000,'New Construction ARV Toggle':false,'Renovation Comparable 1':renoComp,'New Construction Comparable 1':newComp}})).record;
  assert.equal(omUpd.Interested,true);
  assert.equal(omUpd['Text Message 2 Sent'],true);
  assert.equal(omUpd['TMS 2 Date and Time'],tms2Ts);
  assert.equal(omUpd['Called Owner Try 3'],true);
  assert.equal(omUpd['Called Try 3 Date and Time'],call3Ts);
  assert.equal(omUpd['Renovation ARV'],800000);
  assert.equal(omUpd['Renovation ARV Toggle'],true);
  assert.equal(omUpd['New Construction ARV'],2265000);
  assert.equal(omUpd['New Construction ARV Toggle'],false);
  assert.deepEqual(omUpd['Renovation Comparable 1'],renoComp);
  assert.deepEqual(omUpd['New Construction Comparable 1'],newComp);
  const omFiltered=await invoke('search_off_market_properties',{filters:{'Text Message 2 Sent':true,'TMS 2 Date and Time':tms2Ts,'Called Owner Try 3':true,'Called Try 3 Date and Time':call3Ts,'Renovation ARV Toggle':true,'New Construction ARV Toggle':false}},{client:{operate:run}});
  assert.equal(omFiltered.records.length,1);
  assert.equal(omFiltered.records[0].id,om.id);
  const omNotIntFalse=await invoke('search_off_market_properties',{filters:{"I'm Not Interested":false}},{client:{operate:run}});
  assert.equal(omNotIntFalse.records.length,1);
  assert.equal(omNotIntFalse.records[0].id,om.id);
  assert.equal((await invoke('search_off_market_properties',{filters:{"I'm Not Interested":true}},{client:{operate:run}})).records.length,0);
  await pg.query('UPDATE "OffMarketProperties" SET "Notes"=$1 WHERE id=$2',[JSON.stringify('Existing UI modal plain note'),om.id]);
  const omReadBeforeNote=(await run({action:'read',table:'OffMarketProperties',id:om.id})).records[0];
  const omNoted=(await invoke('add_off_market_note',{property_id:om.id,body:'Called owner, left voicemail',category:'Call',expected_revision:omReadBeforeNote._revision},{client:{operate:run},writes:true})).record;
  assert.equal(omNoted.Notes.length,2);
  assert.match(omNoted.Notes[0],/\[Call\] Called owner, left voicemail/);
  assert.equal(omNoted.Notes[1],'Existing UI modal plain note');
  const omNoted2=(await invoke('create_note',{record_type:'OffMarketProperties',record_id:om.id,text:'Owner texted back',expected_revision:omNoted._revision},{client:{operate:run},writes:true})).record;
  assert.equal(omNoted2.Notes.length,3);
  assert.match(omNoted2.Notes[0],/Owner texted back/);
  assert.equal(omNoted2.Notes[2],'Existing UI modal plain note');
  await run({action:'delete',table:'OffMarketProperties',id:om.id});
  await pg.query('INSERT INTO "OffMarketProperties"(id,"Address","City","State",organization_id) VALUES($1,$2,$3,$4,$5),($6,$7,$8,$9,$10)',[801,'801 UI Imported Rd','Roswell','GA',null,802,'802 Other Org Rd','Atlanta','GA','other']);
  const masterRun=r=>executeOperation(db,r,{...config,organizationId:'org_azre_00001'});
  const legacyRead=await invoke('search_off_market_properties',{query:'801 UI Imported'},{client:{operate:masterRun}});
  assert.equal(legacyRead.records.length,1);
  assert.equal(legacyRead.records[0].id,801);
  assert.equal((await invoke('search_off_market_properties',{query:'801 UI Imported'},{client:{operate:run}})).records.length,0);
  assert.equal((await invoke('search_off_market_properties',{query:'802 Other Org'},{client:{operate:masterRun}})).records.length,0);
  const legacyUpd=(await masterRun({action:'update',table:'OffMarketProperties',id:801,expected_revision:legacyRead.records[0]._revision,payload:{Interested:true}})).record;
  assert.equal(legacyUpd.Interested,true);
  await masterRun({action:'delete',table:'OffMarketProperties',id:801});
  const intRow=(await run({action:'create',table:'Integrations',request_id:randomUUID(),payload:{organization:'AZRE',twilioPhoneNumber:'+14045550100'}})).record;
  await pg.query('UPDATE "Integrations" SET "twilioAuthToken"=$1,"supabaseKey"=$2 WHERE id=$3',['secret-twilio','secret-sb',intRow.id]);
  const readInt=(await run({action:'read',table:'Integrations',id:intRow.id})).records[0];
  assert.equal(readInt.twilioPhoneNumber,'+14045550100');
  assert.equal(readInt.twilioAuthToken,undefined);
  assert.equal(readInt.supabaseKey,undefined);
  const svcCfg={
    ...config,
    services:{
      sendEmail:async p=>({status:'success',results:[{email:p.recipients[0].email,status:'success',messageId:'msg-1'}]}),
      zillow:async()=>[{address:'900 Zillow Way',price:350000,bathrooms:2}],
      geminiComps:async p=>([{address:p.address+' Comp',sqft:1500,saleDate:'05/01/2026',salePrice:380000}]),
      geminiChat:async p=>`Reply to: ${p.message}`,
    },
  };
  await assert.rejects(executeOperation(db,{action:'send_email',recipients:[{email:'a@b.com'}],subject:'Hi',body:'Hello'},{...svcCfg,writes:false}),{code:'WRITES_DISABLED'});
  const emailRes=await executeOperation(db,{action:'send_email',recipients:[{email:'a@b.com'}],subject:'Hi',body:'Hello'},svcCfg);
  assert.equal(emailRes.status,'success');
  const compsRes=await executeOperation(db,{action:'gemini_comps',address:'123 Main'},svcCfg);
  assert.equal(compsRes.comps.length,1);
  const chatRes=await executeOperation(db,{action:'gemini_chat',message:'Market trends?'},svcCfg);
  assert.match(chatRes.reply,/Market trends/);
  const zRes=await executeOperation(db,{action:'zillow_scrape',url:'https://www.zillow.com/homedetails/123_zpid/',create_deal:true},svcCfg);
  assert.equal(zRes.saved,true);
  assert.equal(zRes.record.address,'900 Zillow Way');
});
test('plugin handler & Local MCP support user creation, activity feed, and dashboard with write gates',async()=>{
  await assert.rejects(executeOperation(db,{action:'create_user',name:'Blocked',email:'blocked@azre.test',password:'Password123!'},{...config,writes:false}),{code:'WRITES_DISABLED'});
  await assert.rejects(executeOperation(db,{action:'log_activity',action_type:'CREATE',entity_type:'DEAL',entity_id:'1',description:'Blocked'},{...config,writes:false}),{code:'WRITES_DISABLED'});
  const created=await invoke('create_user',{name:'Plugin User',email:'plugin.user@azre.test',password:'SecretPass123!',position:'Dispositions'},{client:{operate:run},writes:true});
  assert.equal(created.user.email,'plugin.user@azre.test');
  assert.equal(created.user.position,'Dispositions');
  assert.ok(!JSON.stringify(created).includes('SecretPass123!'));
  await assert.rejects(run({action:'create_user',name:'Dup',email:'plugin.user@azre.test',password:'SecretPass123!'}),{code:'DUPLICATE'});
  await invoke('log_activity',{action_type:'LOI_SENT',entity_type:'DEAL',entity_id:'deal-1',description:'Sent LOI from MCP'},{client:{operate:run},writes:true});
  const feed=await invoke('get_activity_feed',{limit:5},{client:{operate:run}});
  assert.equal(feed.activities.length,1);
  assert.equal(feed.activities[0].action_type,'LOI_SENT');
  const dash=await invoke('get_dashboard',{timeframe:'week'},{client:{operate:run}});
  assert.equal(typeof dash.kpis.totalDeals,'number');
  assert.ok(dash.usersSummary.users.some(u=>u.name==='Plugin User'));
  assert.equal(dash.recentActivity.length,1);
});
