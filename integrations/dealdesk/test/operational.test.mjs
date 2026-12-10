import { test,before,after } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { database, attachTestAuthAdmin } from './database.mjs';
import { mutate,operationalTools } from '../src/operational.mjs';
import { validateZillowUrl,mapZillow,safeZillowData } from '../src/zillow.mjs';
import { createHostedServer,ORGANIZATION,RESOURCE } from '../backend/hosted.mjs';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
let pg,db,deal,task;
const identity={sub:randomUUID(),client_id:randomUUID(),session_id:randomUUID()};
before(async()=>{
 ({pg,db}=await database());
 attachTestAuthAdmin(db);
 await pg.exec('CREATE ROLE supabase_auth_admin;');
 for(const f of ['002-oauth.sql','003-operational.sql','007-hosted-expansion.sql','008-full-user-capabilities.sql','009-users-activity-dashboard.sql']) await pg.exec(await readFile(new URL('../backend/'+f,import.meta.url),'utf8'));
 await pg.query('INSERT INTO "PluginOAuthGrants" (client_id,user_id,organization_id,resource,operational_writes) VALUES ($1,$2,$3,$4,true)',[identity.client_id,identity.sub,ORGANIZATION,RESOURCE]);
});
after(async()=>{await pg.close();});
const run=(name,args,who=identity)=>mutate(db,name,args,who);
test('create deal defaults, idempotency, exact fields, address and MLS duplicate conflicts',async()=>{
 const request_id=randomUUID();
 const input={request_id,fields:{address:'999 Test Dr., Atlanta, GA 30307',mls:'TEST-123',listPrice:123000}};
 deal=(await run('create_deal',input)).record;
 assert.equal(deal.offerDecision,'No Offer Made Yet');assert.equal(deal._revision,0);
 assert.equal((await run('create_deal',input)).replayed,true);
 for(const fields of [{address:'999 Test Drive, Atlanta GA 30307'},{address:'888 Other Road',mls:'test-123'}]) await assert.rejects(run('create_deal',{fields}),e=>e.code==='DUPLICATE'&&e.details.existing_deals[0].deal_id===deal.id);
 await assert.rejects(run('create_deal',{...input,fields:{address:'changed'}}),e=>e.code==='REQUEST_ID_REUSED');
});
test('PATCH preserves unspecified fields and rejects stale revisions',async()=>{
 deal=(await run('update_deal',{deal_id:deal.id,expected_revision:0,fields:{offerPrice:100000,offerDecision:'Seller Counter-Offered'}})).record;
 assert.equal(deal._revision,1);assert.equal(deal.listPrice,123000);assert.equal(deal.offerDecisionTracking.length,1);
 await assert.rejects(run('update_deal',{deal_id:deal.id,expected_revision:0,fields:{listPrice:1}}),e=>e.code==='CONFLICT');
});
test('append note preserves logs with attribution and idempotency',async()=>{
 const request_id=randomUUID(); const input={deal_id:deal.id,body:'Test note',category:'Reconciliation',request_id};
 const a=await run('add_deal_note',input);assert.match(a.note,/ChatGPT/);assert.equal(a.record._revision,2);
 assert.equal((await run('add_deal_note',input)).replayed,true);
 const b=await run('add_deal_note',{deal_id:deal.id,body:'Second'});assert.equal(b.record.logs.length,2);assert.equal(b.record.logs[0],a.note);
});
test('tasks support datetime, priority, PATCH and completion with concurrency',async()=>{
 task=(await run('create_task',{fields:{title:'Test follow-up',entityType:'Deals',entityId:deal.id,dueDate:'2026-10-20T14:30:00-04:00',priority:'High'}})).record;
 assert.equal(task._revision,0);assert.equal(task.status,'Open');
 task=(await run('update_task',{task_id:task.id,expected_revision:0,fields:{status:'Completed'}})).record;
 assert.equal(task._revision,1);assert.equal(task.status,'Completed');assert.equal(task.priority,'High');
 await assert.rejects(run('update_task',{task_id:task.id,expected_revision:0,fields:{title:'stale'}}),e=>e.code==='CONFLICT');
});
test('create_buyer defaults, idempotency, duplicates, partial buyBox merge, and revision conflicts',async()=>{
 const request_id=randomUUID();
 const input={request_id,fields:{name:'Peach Capital LLC',email:'Acquisitions@PeachCap.com',phone:'(404) 555-0199',buyBox:{locations:'Atlanta, Decatur',minPrice:200000,maxPrice:600000,propertyTypes:['Renovation']}}};
 let buyer=(await run('create_buyer',input)).record;
 assert.equal(buyer.status,'New Lead');
 assert.equal(buyer.subscriptionStatus,'Subscribed');
 assert.equal(buyer.propertiesBought,0);
 assert.deepEqual(buyer.notes,[]);
 assert.equal(buyer._revision,0);
 assert.equal((await run('create_buyer',input)).replayed,true);
 await assert.rejects(run('create_buyer',{...input,fields:{name:'Changed'}}),e=>e.code==='REQUEST_ID_REUSED');
 await assert.rejects(run('create_buyer',{fields:{name:'Dup Email',email:'acquisitions@peachcap.com'}}),e=>e.code==='DUPLICATE'&&e.details.existing_buyers[0].buyer_id===buyer.id);
 await assert.rejects(run('create_buyer',{fields:{name:'Dup Phone',phone:'404-555-0199'}}),e=>e.code==='DUPLICATE'&&e.details.existing_buyers[0].buyer_id===buyer.id);
 const noEmailReq=randomUUID();
 const solo=(await run('create_buyer',{request_id:noEmailReq,fields:{name:'Solo Name Buyer'}})).record;
 await assert.rejects(run('create_buyer',{fields:{name:' solo name buyer '}}),e=>e.code==='DUPLICATE'&&e.details.existing_buyers[0].buyer_id===solo.id);
 buyer=(await run('update_buyer',{buyer_id:buyer.id,expected_revision:0,fields:{status:'Vetted Buyer',buyBox:{maxPrice:750000,minBedrooms:3}}})).record;
 assert.equal(buyer._revision,1);
 assert.equal(buyer.status,'Vetted Buyer');
 assert.equal(buyer.buyBox.locations,'Atlanta, Decatur');
 assert.equal(buyer.buyBox.minPrice,200000);
 assert.equal(buyer.buyBox.maxPrice,750000);
 assert.equal(buyer.buyBox.minBedrooms,3);
 assert.deepEqual(buyer.buyBox.propertyTypes,['Renovation']);
 await assert.rejects(run('update_buyer',{buyer_id:buyer.id,expected_revision:0,fields:{companyName:'Stale Co'}}),e=>e.code==='CONFLICT');
 await assert.rejects(run('update_buyer',{buyer_id:buyer.id,expected_revision:1,fields:{buyBox:{maxPrice:100000}}}),e=>e.code==='INVALID_REQUEST');
 for(const fields of [{organization_id:'other'},{notes:[]},{status:'Fake'},{email:'bad'},{buyBox:{minPrice:-1}},{nextFollowUpDate:'tomorrow'}]) await assert.rejects(run('update_buyer',{buyer_id:buyer.id,expected_revision:1,fields}));
 await assert.rejects(run('update_buyer',{buyer_id:solo.id,expected_revision:0,fields:{email:'acquisitions@peachcap.com'}}),e=>e.code==='DUPLICATE');
 const otherBuyer=randomUUID();
 await pg.query('INSERT INTO "Buyers"(id,name,email,organization_id) VALUES($1,$2,$3,$4)',[otherBuyer,'Other Org Buyer','other@other.org','other']);
 await assert.rejects(run('update_buyer',{buyer_id:otherBuyer,expected_revision:0,fields:{status:'VIP Buyer'}}),e=>e.code==='NOT_FOUND');
 const archivedBuyer=randomUUID();
 await pg.query('INSERT INTO "Buyers"(id,name,organization_id,"pluginArchivedAt") VALUES($1,$2,$3,$4)',[archivedBuyer,'Archived Buyer',ORGANIZATION,'2026-01-01T00:00:00Z']);
 await assert.rejects(run('update_buyer',{buyer_id:archivedBuyer,expected_revision:0,fields:{status:'VIP Buyer'}}),e=>e.code==='ARCHIVED');
});
test('add_buyer_note and add_agent_note preserve existing notes, attribute ChatGPT, enforce idempotency and tenant bounds',async()=>{
 const buyerId=randomUUID();
 const agentId=randomUUID();
 await pg.query('INSERT INTO "Buyers"(id,name,notes,organization_id) VALUES($1,$2,$3,$4)',[buyerId,'History Buyer',JSON.stringify(['2026-01-01 - User: Legacy buyer note']),ORGANIZATION]);
 await pg.query('INSERT INTO "Agents"(id,name,notes,organization_id) VALUES($1,$2,$3,$4)',[agentId,'History Agent',JSON.stringify(['2026-01-02 - User: Legacy agent note']),ORGANIZATION]);
 const bReq=randomUUID();
 const bInput={buyer_id:buyerId,body:'Confirmed proof of funds',category:'Verification',request_id:bReq};
 const bNote1=await run('add_buyer_note',bInput);
 assert.match(bNote1.note,/ChatGPT \/ DealDesk Hosted \| \[Verification\] Confirmed proof of funds/);
 assert.equal(bNote1.record.notes.length,2);
 assert.equal(bNote1.record.notes[0],'2026-01-01 - User: Legacy buyer note');
 assert.equal(bNote1.record.notes[1],bNote1.note);
 assert.equal((await run('add_buyer_note',bInput)).replayed,true);
 await assert.rejects(run('add_buyer_note',{buyer_id:randomUUID(),body:'Different target',request_id:bReq}),e=>e.code==='REQUEST_ID_REUSED');
 const bNote2=await run('add_buyer_note',{buyer_id:buyerId,body:'Prefers Fulton County'});
 assert.equal(bNote2.record.notes.length,3);
 assert.equal(bNote2.record.notes[1],bNote1.note);
 const aReq=randomUUID();
 const aNote=await run('add_agent_note',{agent_id:agentId,body:'Agent confirmed seller flexibility',category:'Follow-up',request_id:aReq});
 assert.match(aNote.note,/ChatGPT \/ DealDesk Hosted \| \[Follow-up\] Agent confirmed seller flexibility/);
 assert.equal(aNote.record.notes.length,2);
 assert.equal(aNote.record.notes[0],'2026-01-02 - User: Legacy agent note');
 assert.equal(aNote.record.notes[1],aNote.note);
 assert.equal((await run('add_agent_note',{agent_id:agentId,body:'Agent confirmed seller flexibility',category:'Follow-up',request_id:aReq})).replayed,true);
 const otherAgent=randomUUID();
 await pg.query('INSERT INTO "Agents"(id,name,organization_id) VALUES($1,$2,$3)',[otherAgent,'Other Org Agent','other']);
 await assert.rejects(run('add_agent_note',{agent_id:otherAgent,body:'Should fail'}),e=>e.code==='NOT_FOUND');
 await assert.rejects(run('add_buyer_note',{buyer_id:buyerId,body:'Denied'},{...identity,sub:randomUUID()}),e=>e.code==='WRITES_DISABLED');
});
test('organization isolation, unknown fields, invalid enums/numbers/dates and denied identities',async()=>{
 const other=randomUUID();await pg.query('INSERT INTO "Deals"(id,address,organization_id) VALUES($1,$2,$3)',[other,'Other org','other']);
 await assert.rejects(run('update_deal',{deal_id:other,expected_revision:0,fields:{offerPrice:1}}),e=>e.code==='NOT_FOUND');
 await assert.rejects(run('create_task',{fields:{title:'No',entityType:'Deals',entityId:other,dueDate:'2026-10-20'}}),e=>e.code==='NOT_FOUND');
 for(const fields of [{organization_id:'other'},{logs:[]},{offerPrice:-1},{offerDecision:'Fake'},{propertyType:'Fake'},{dealType:['Fake']},{agentEmail:'bad'},{nextFollowUpDate:'tomorrow'}]) await assert.rejects(run('update_deal',{deal_id:deal.id,expected_revision:3,fields}));
 for(const who of [{...identity,sub:randomUUID()},{...identity,client_id:randomUUID()},{...identity,session_id:null}]) await assert.rejects(run('create_deal',{fields:{address:'Unauthorized'}},who),e=>e.code==='WRITES_DISABLED');
});
test('audit is atomic, attributed and retains before/after values; ordinary roles cannot write',async()=>{
 const rows=(await pg.query('SELECT * FROM "PluginMutationAudit" ORDER BY id')).rows;
 assert.equal(rows.length,12);for(const row of rows){assert.equal(row.user_id,identity.sub);assert.equal(row.session_id,identity.session_id);assert.equal(row.organization_id,ORGANIZATION);}
 const patch=rows.find(r=>r.tool==='update_deal');assert.equal(patch.previous_values.listPrice,123000);assert.equal(patch.new_values.offerPrice,100000);assert.equal(patch.resulting_revision,1);
 const buyerAudit=rows.find(r=>r.tool==='update_buyer');assert.equal(buyerAudit.entity_type,'Buyers');assert.equal(buyerAudit.new_values.status,'Vetted Buyer');
 const agentAudit=rows.find(r=>r.tool==='add_agent_note');assert.equal(agentAudit.entity_type,'Agents');assert.ok(agentAudit.changed_fields.includes('notes'));
 await pg.exec('SET ROLE authenticated');await assert.rejects(pg.query('SELECT * FROM "PluginMutationAudit"'));await pg.exec('RESET ROLE');
 // Force audit failure: the business update must roll back with it.
 await pg.exec(`CREATE FUNCTION public.reject_audit() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'test failure'; END $$; CREATE TRIGGER reject_audit BEFORE INSERT ON "PluginMutationAudit" FOR EACH ROW EXECUTE FUNCTION public.reject_audit();`);
 await assert.rejects(run('update_task',{task_id:task.id,expected_revision:1,fields:{title:'Should roll back'}}));
 assert.equal((await pg.query('SELECT title FROM "PluginTasks" WHERE id=$1',[task.id])).rows[0].title,'Test follow-up');
 await pg.exec('DROP TRIGGER reject_audit ON "PluginMutationAudit";');
});
test('hosted transport exposes all 66 user-capability tools across all tables, dashboard, activity feed, and user creation',async()=>{
 await pg.query('INSERT INTO "OffMarketProperties"(id,"Address","City","State","Zip","Interested","Trash",organization_id) VALUES($1,$2,$3,$4,$5,$6,$7,$8),($9,$10,$11,$12,$13,$14,$15,$16)',[501,'501 Scouter Way','Decatur','GA','30030',true,false,ORGANIZATION,505,'505 UI Legacy Dr','Atlanta','GA','30306',true,false,null]);
 await pg.query('UPDATE "OffMarketProperties" SET "Text Message 2 Sent"=true,"TMS 2 Date and Time"=$1 WHERE id=505',[new Date().toISOString()]);
 const server=createHostedServer(db,{
   identity,
   writes:true,
   zillow:async()=>[{address:'Zillow test',mappedComps:[{address:'Comp',price:1}]}],
   sendEmail:async input=>({status:'success',results:input.recipients.map(r=>({email:r.email,status:'success',messageId:'ses-123'}))}),
   geminiComps:async input=>([{address:input.address+' Comp 1',sqft:1800,saleDate:'05/10/2026',salePrice:410000}]),
   geminiChat:async input=>`Answer: ${input.message}`,
 });
 const [a,b]=InMemoryTransport.createLinkedPair();await server.connect(a);const client=new Client({name:'test',version:'1'});await client.connect(b);
 const listed=await client.listTools();assert.equal(listed.tools.length,68);
 for(const [table,name] of [['Buyers','buyer'],['Agents','agent']]) await pg.query(`INSERT INTO "${table}"(id,name,organization_id) VALUES($1,$2,$3)`,[randomUUID(),name,ORGANIZATION]);
 for(const name of ['search_deals','search_buyers','search_agents','search_tasks','search_off_market_properties']) assert.ok((await client.callTool({name,arguments:{limit:1}})).structuredContent.records.length);
 for(const [name,table] of [['buyer','Buyers'],['agent','Agents']]) {const rid=(await pg.query(`SELECT id FROM "${table}" LIMIT 1`)).rows[0].id;assert.ok((await client.callTool({name:'get_'+name,arguments:{[name+'_id']:rid}})).structuredContent.record);}
 assert.equal((await client.callTool({name:'get_off_market_property',arguments:{property_id:501}})).structuredContent.record.Address,'501 Scouter Way');

 // Deal full fields + update_offer + archive/restore + move_deal + delete_deal
 const fullDeal=(await client.callTool({name:'create_deal',arguments:{fields:{address:'400 Full User Rd',lockBoxCode:'9988',ownerLLCName:'Test Holdings LLC',dispo:{photos:true,blast:false}}}})).structuredContent.record;
 assert.equal(fullDeal.lockBoxCode,'9988');
 const offered=(await client.callTool({name:'update_offer',arguments:{deal_id:fullDeal.id,expected_revision:fullDeal._revision,fields:{offerPrice:550000,offerDecision:'Seller Counter-Offered'}}})).structuredContent.record;
 assert.equal(offered.offerPrice,550000);
 const archived=(await client.callTool({name:'archive_record',arguments:{record_type:'Deals',record_id:offered.id,reason:'Testing archive',expected_revision:offered._revision}})).structuredContent.record;
 assert.ok(archived.pluginArchivedAt);
 const restored=(await client.callTool({name:'restore_record',arguments:{record_type:'Deals',record_id:archived.id,expected_revision:archived._revision}})).structuredContent.record;
 assert.equal(restored.pluginArchivedAt,null);
 const movedJv=(await client.callTool({name:'move_deal',arguments:{deal_id:restored.id,target_pipeline:'dfd',expected_revision:restored._revision}})).structuredContent;
 assert.equal(movedJv.moved_to,'JVDeals');
 assert.equal((await client.callTool({name:'search_jv_deals',arguments:{query:'400 Full User Rd'}})).structuredContent.records.length,1);
 const deletedJv=(await client.callTool({name:'delete_jv_deal',arguments:{deal_id:movedJv.record.id}})).structuredContent;
 assert.equal(deletedJv.deleted,true);

 // Buyers + Agents + Wholesalers + move_contact
 const createdBuyer=(await client.callTool({name:'create_buyer',arguments:{fields:{name:'MCP Tool Buyer',email:'mcp@buyer.test'}}})).structuredContent.record;
 assert.equal(createdBuyer.status,'New Lead');
 const notedBuyer=(await client.callTool({name:'add_buyer_note',arguments:{buyer_id:createdBuyer.id,body:'MCP buyer note'}})).structuredContent;
 assert.equal(notedBuyer.record.notes.length,1);
 const createdAgent=(await client.callTool({name:'create_agent',arguments:{fields:{name:'Alex Agent',email:'alex@agent.test',investorFriendly:true}}})).structuredContent.record;
 assert.equal(createdAgent.agentFirstName,'Alex');
 const mcpAgentId=(await pg.query(`SELECT id FROM "Agents" WHERE name='agent'`)).rows[0].id;
 const notedAgent=(await client.callTool({name:'add_agent_note',arguments:{agent_id:mcpAgentId,body:'MCP agent note'}})).structuredContent;
 assert.equal(notedAgent.record.notes.length,1);
 const movedWholesaler=(await client.callTool({name:'move_contact',arguments:{contact_id:createdAgent.id,source_table:'Agents',target_table:'Wholesalers',expected_revision:createdAgent._revision}})).structuredContent;
 assert.equal(movedWholesaler.moved_to,'Wholesalers');
 assert.equal((await client.callTool({name:'get_wholesaler',arguments:{wholesaler_id:movedWholesaler.record.id}})).structuredContent.record.name,'Alex Agent');
 const deletedWs=(await client.callTool({name:'delete_wholesaler',arguments:{wholesaler_id:movedWholesaler.record.id}})).structuredContent;
 assert.equal(deletedWs.deleted,true);

 // Off-Market Scouter CRUD + templates + text/call tries + Valuation & Comparables
 const omCreated=(await client.callTool({name:'create_off_market_property',arguments:{fields:{Address:'502 Scouter Ln',City:'Atlanta',State:'GA'}}})).structuredContent.record;
 const ts1='2026-11-29T17:10:00.000Z', ts3='2026-11-29T17:15:00.000Z', callTs2='2026-11-29T17:20:00.000Z';
 const renoComp1={sqft:2800,address:'101 Reno St, Atlanta, GA 30306',saleDate:'03/15/2026',salePrice:925000,softenerPercent:5};
 const newComp1={sqft:4652,address:'3886 Rains Ct NE, Brookhaven, GA 30319',saleDate:'03/20/2026',salePrice:2265000};
 const omUpdated=(await client.callTool({name:'update_off_market_property',arguments:{property_id:omCreated.id,expected_revision:omCreated._revision,fields:{Interested:true,'My Estimated Offer':250000,'Text Message 1 Sent':true,'TMS 1 Date and Time':ts1,'Text Message 3 Sent':true,'TMS 3 Date and Time':ts3,'Called Owner Try 2':true,'Called Try 2 Date and Time':callTs2,'Renovation ARV':878750,'Renovation ARV Toggle':false,'New Construction ARV':2265000,'New Construction ARV Toggle':true,'Renovation Comparable 1':renoComp1,'New Construction Comparable 1':newComp1}}})).structuredContent.record;
 assert.equal(omUpdated.Interested,true);
 assert.equal(omUpdated['My Estimated Offer'],250000);
 assert.equal(omUpdated['Text Message 1 Sent'],true);
 assert.equal(omUpdated['TMS 1 Date and Time'],ts1);
 assert.equal(omUpdated['Text Message 3 Sent'],true);
 assert.equal(omUpdated['TMS 3 Date and Time'],ts3);
 assert.equal(omUpdated['Called Owner Try 2'],true);
 assert.equal(omUpdated['Called Try 2 Date and Time'],callTs2);
 assert.equal(omUpdated['Renovation ARV'],878750);
 assert.equal(omUpdated['Renovation ARV Toggle'],false);
 assert.equal(omUpdated['New Construction ARV'],2265000);
 assert.equal(omUpdated['New Construction ARV Toggle'],true);
 assert.deepEqual(omUpdated['Renovation Comparable 1'],renoComp1);
 assert.deepEqual(omUpdated['New Construction Comparable 1'],newComp1);
 const omFiltered=(await client.callTool({name:'search_off_market_properties',arguments:{filters:{'Text Message 1 Sent':true,'Called Owner Try 2':true,'New Construction ARV Toggle':true}}})).structuredContent.records;
 assert.equal(omFiltered.length,1);
 assert.equal(omFiltered[0].id,omCreated.id);
 await client.callTool({name:'update_off_market_templates',arguments:{fields:{'Text Message Template 1':'Hi owner at [Address]'}}});
 const tplRead=(await client.callTool({name:'get_off_market_templates',arguments:{}})).structuredContent.templates;
 assert.equal(tplRead['Text Message Template 1'],'Hi owner at [Address]');
 assert.equal((await client.callTool({name:'delete_off_market_property',arguments:{property_id:omCreated.id}})).structuredContent.deleted,true);

 // Workspace CRM CRUD & secret masking on Integrations
 const contact=(await client.callTool({name:'create_workspace_record',arguments:{table:'Contacts',fields:{name:'Lender Bob',email:'bob@lender.test'}}})).structuredContent.record;
 assert.equal(contact.name,'Lender Bob');
 assert.equal((await client.callTool({name:'search_workspace_records',arguments:{table:'Contacts',query:'Lender Bob'}})).structuredContent.records.length,1);
 const integ=(await client.callTool({name:'create_workspace_record',arguments:{table:'Integrations',fields:{organization:'AZRE',twilioPhoneNumber:'+14045550111'}}})).structuredContent.record;
 await pg.query('UPDATE "Integrations" SET "twilioAuthToken"=$1 WHERE id=$2',['top-secret',integ.id]);
 const integRead=(await client.callTool({name:'get_workspace_record',arguments:{table:'Integrations',record_id:integ.id}})).structuredContent.record;
 assert.equal(integRead.twilioPhoneNumber,'+14045550111');
 assert.equal(integRead.twilioAuthToken,undefined);
 assert.equal((await client.callTool({name:'delete_workspace_record',arguments:{table:'Contacts',record_id:contact.id}})).structuredContent.deleted,true);

 // Email + Gemini services
 const emailOut=(await client.callTool({name:'send_email',arguments:{recipients:[{email:'buyer@example.com'}],subject:'New Deal',body:'<p>Deal</p>'}})).structuredContent;
 assert.equal(emailOut.status,'success');
 assert.equal((await client.callTool({name:'generate_ai_comps',arguments:{address:'400 Full User Rd'}})).structuredContent.comps.length,1);
 assert.match((await client.callTool({name:'ai_search_chat',arguments:{message:'ATL median price?'}})).structuredContent.reply,/ATL median price/);

 // User account creation (creates Auth user + Users profile + optional MCP grant; never returns/audits password)
 const userReqId=randomUUID();
 const createdUser=(await client.callTool({name:'create_user',arguments:{request_id:userReqId,name:'API Operator',email:'Operator@AzreTest.com',password:'Str0ngPass!123',position:'Acquisitions',grant_mcp_access:true,mcp_operational_writes:true}})).structuredContent;
 assert.equal(createdUser.user.email,'operator@azretest.com');
 assert.equal(createdUser.user.position,'Acquisitions');
 assert.equal(createdUser.mcp_grant.enabled,true);
 assert.equal(createdUser.mcp_grant.operational_writes,true);
 assert.ok(!JSON.stringify(createdUser).includes('Str0ngPass!123'));
 assert.equal((await client.callTool({name:'create_user',arguments:{request_id:userReqId,name:'API Operator',email:'Operator@AzreTest.com',password:'Str0ngPass!123',position:'Acquisitions',grant_mcp_access:true,mcp_operational_writes:true}})).structuredContent.replayed,true);
 assert.equal((await client.callTool({name:'create_user',arguments:{name:'Dup',email:'operator@azretest.com',password:'AnotherPass!123'}})).isError,true);
 const userAuditRows=(await pg.query(`SELECT * FROM "PluginMutationAudit" WHERE tool='create_user'`)).rows;
 assert.equal(userAuditRows.length,1);
 assert.ok(!JSON.stringify(userAuditRows).includes('Str0ngPass!123'));

 // Activity feed (log_activity grouping + get_activity_feed) & Dashboard (get_dashboard)
 const act1=(await client.callTool({name:'log_activity',arguments:{action_type:'UPDATE',entity_type:'DEAL',entity_id:deal.id,entity_display:'999 Test Dr',description:'Updated offerPrice',metadata:{offerPrice:100000}}})).structuredContent;
 assert.equal(act1.grouped,false);
 const act2=(await client.callTool({name:'log_activity',arguments:{action_type:'UPDATE',entity_type:'DEAL',entity_id:deal.id,entity_display:'999 Test Dr',description:'Updated status',metadata:{status:'Analyzing'}}})).structuredContent;
 assert.equal(act2.grouped,true);
 assert.equal(act2.activity.metadata.offerPrice,100000);
 assert.equal(act2.activity.metadata.status,'Analyzing');
 await client.callTool({name:'log_activity',arguments:{action_type:'LOI_SENT',entity_type:'DEAL',entity_id:deal.id,entity_display:'999 Test Dr',description:'Sent LOI'}});
 const feedAll=(await client.callTool({name:'get_activity_feed',arguments:{limit:10}})).structuredContent;
 assert.equal(feedAll.activities.length,2);
 assert.equal(feedAll.activities[0].action_type,'LOI_SENT');
 const dash=(await client.callTool({name:'get_dashboard',arguments:{timeframe:'week'}})).structuredContent;
 assert.ok(dash.kpis.totalDeals>=1);
 assert.ok(dash.timeframeMetrics.totalOwnerTextsSent>=1);
 assert.ok(dash.recentActivity.length>=2);
 assert.ok(dash.usersSummary.users.some(u=>u.name==='API Operator'));
 assert.ok(!JSON.stringify(dash).includes('Str0ngPass!123'));
 assert.equal((await client.callTool({name:'search_off_market_properties',arguments:{query:'505 UI Legacy'}})).structuredContent.records.length,1);

 // Apply 010 migration: sets DEFAULT org_azre_00001 and backfills NULL organization_id rows for Hosted writes
 await pg.exec(await readFile(new URL('../backend/010-offmarket-org-scope.sql',import.meta.url),'utf8'));
 const legacyRow=(await client.callTool({name:'get_off_market_property',arguments:{property_id:505}})).structuredContent.record;
 const legacyUpdated=(await client.callTool({name:'update_off_market_property',arguments:{property_id:505,expected_revision:legacyRow._revision,fields:{Interested:false}}})).structuredContent.record;
 assert.equal(legacyUpdated.Interested,false);
 // Apply 011 migration: enables operational_writes on existing active grants and defaults new grants to true
 const roUser=randomUUID(), roClient=randomUUID();
 await pg.query('INSERT INTO "PluginOAuthGrants" (client_id,user_id,organization_id,resource,enabled) VALUES ($1,$2,$3,$4,true)',[roClient,roUser,ORGANIZATION,RESOURCE]);
 assert.equal((await pg.query('SELECT operational_writes FROM "PluginOAuthGrants" WHERE user_id=$1',[roUser])).rows[0].operational_writes,false);
 await pg.exec(await readFile(new URL('../backend/011-enable-all-writes.sql',import.meta.url),'utf8'));
 assert.equal((await pg.query('SELECT operational_writes FROM "PluginOAuthGrants" WHERE user_id=$1',[roUser])).rows[0].operational_writes,true);
 const futureUser=randomUUID();
 await pg.query('INSERT INTO "PluginOAuthGrants" (client_id,user_id,organization_id,resource,enabled) VALUES ($1,$2,$3,$4,true)',[randomUUID(),futureUser,ORGANIZATION,RESOURCE]);
 assert.equal((await pg.query('SELECT operational_writes FROM "PluginOAuthGrants" WHERE user_id=$1',[futureUser])).rows[0].operational_writes,true);
 await pg.exec(await readFile(new URL('../backend/012-offmarket-text-call-tries.sql',import.meta.url),'utf8'));
 await pg.exec(await readFile(new URL('../backend/013-offmarket-valuation-comparables.sql',import.meta.url),'utf8'));
 await pg.exec(await readFile(new URL('../backend/017-offmarket-owner-interested.sql',import.meta.url),'utf8'));
 await pg.exec(await readFile(new URL('../backend/019-offmarket-phone-number-status.sql',import.meta.url),'utf8'));
 await pg.exec(await readFile(new URL('../backend/020-offmarket-conversation-tracker.sql',import.meta.url),'utf8'));
 await pg.exec(await readFile(new URL('../backend/021-offmarket-text-call-trackers-backfill.sql',import.meta.url),'utf8'));
 const phoneStatusSample={'Owner 1 Phone Number 1':{ownerNumber:1,ownerName:'Alex Owner',phoneField:'Owner 1 Phone Number 1',phoneNumber:'(404) 555-0101',status:'Phone Number Does Not Work'},'Owner 4 Phone Number 2':{ownerNumber:4,ownerName:'Pat Fourth',phoneField:'Owner 4 Phone Number 2',phoneNumber:'(404) 555-0402',status:'Wrong Phone Number'}};
 const smsSample=[{id:'sms-1',message:'I sent a text message to the owner',loggedAt:'2026-12-09T23:01:00.000Z',loggedAtEst:'12/09/2026, 6:01 PM EST',loggedBy:'Ashari Zakar',ownerName:'Alex Owner',ownerPhoneNumber:'(404) 555-0101'}];
 const callSample=[{id:'call-1',message:'I called the owner',loggedAt:'2026-12-09T23:02:00.000Z',loggedAtEst:'12/09/2026, 6:02 PM EST',loggedBy:'Ashari Zakar',ownerName:'Alex Owner',ownerPhoneNumber:'(404) 555-0101'}];
 const conversationSample=[{id:'conv-1',message:'I had a conversation live with the owner',loggedAt:'2026-12-09T23:03:00.000Z',loggedAtEst:'12/09/2026, 6:03 PM EST',loggedBy:'Ashari Zakar',ownerName:'Alex Owner',ownerPhoneNumber:'(404) 555-0101'}];
 const omPost012=(await client.callTool({name:'create_off_market_property',arguments:{fields:{Address:'503 Post 012 Ln',City:'Atlanta',State:'GA','Owner Interested':true,'Text Message 2 Sent':true,'Called Owner Try 3':true,'DNC Status':false,'Phone Number Status':phoneStatusSample,'Text Message Tracker':smsSample,'Phone Call Tracker':callSample,'Conversation Tracker':conversationSample,'Renovation ARV':750000,'Renovation ARV Toggle':true,'Renovation Comparable 2':{sqft:2200,address:'202 Comp Way',saleDate:'04/01/2026',salePrice:750000}}}})).structuredContent.record;
 assert.equal(omPost012['Owner Interested'],true);
 assert.equal(omPost012['Text Message 2 Sent'],true);
 assert.equal(omPost012['Called Owner Try 3'],true);
 assert.equal(omPost012['DNC Status'],false);
 assert.equal(omPost012['Phone Number Status']['Owner 1 Phone Number 1'].status,'Phone Number Does Not Work');
 assert.equal(omPost012['Phone Number Status']['Owner 4 Phone Number 2'].status,'Wrong Phone Number');
 assert.equal(omPost012['Text Message Tracker'][0].loggedBy,'Ashari Zakar');
 assert.equal(omPost012['Phone Call Tracker'][0].ownerName,'Alex Owner');
 assert.equal(omPost012['Conversation Tracker'].length,1);
 assert.equal(omPost012['Conversation Tracker'][0].message,'I had a conversation live with the owner');
 assert.equal(omPost012['Conversation Tracker'][0].ownerPhoneNumber,'(404) 555-0101');
 const dncIso='2026-12-09T23:09:00.000Z';
 const omPhoneStatusPatch=(await client.callTool({name:'update_off_market_property',arguments:{property_id:omPost012.id,expected_revision:omPost012._revision,fields:{'DNC Status':true,'DNC Date and Time':dncIso,'Phone Number Status':{'Owner 1 Phone Number 1':{ownerNumber:1,ownerName:'Alex Owner',phoneField:'Owner 1 Phone Number 1',phoneNumber:'(404) 555-0101',status:'Wrong Phone Number'}},'Conversation Tracker':[{id:'conv-2',message:'I had a conversation live with the owner',loggedAt:'2026-12-09T23:10:00.000Z',loggedAtEst:'12/09/2026, 6:10 PM EST',loggedBy:'Ashari Zakar',ownerName:'Alex Owner',ownerPhoneNumber:'(404) 555-0101'},...conversationSample]}}})).structuredContent.record;
 assert.equal(omPhoneStatusPatch['DNC Status'],true);
 assert.equal(omPhoneStatusPatch['DNC Date and Time'],dncIso);
 assert.equal(omPhoneStatusPatch['Phone Number Status']['Owner 1 Phone Number 1'].status,'Wrong Phone Number');
 assert.equal(omPhoneStatusPatch['Conversation Tracker'].length,2);
 const omDncSearch=(await client.callTool({name:'search_off_market_properties',arguments:{filters:{'DNC Status':true,'DNC Date and Time':dncIso}}})).structuredContent;
 assert.ok(omDncSearch.records.some(r=>r.id===omPost012.id));
 const invalidPhoneStatus=await client.callTool({name:'update_off_market_property',arguments:{property_id:omPost012.id,expected_revision:omPhoneStatusPatch._revision,fields:{'Phone Number Status':{'Owner 1 Phone Number 1':{status:'Invalid Status Value'}}}}});
 assert.equal(invalidPhoneStatus.isError,true);
 assert.equal(omPost012['Renovation ARV'],750000);
 assert.equal(omPost012['Renovation ARV Toggle'],true);
 assert.equal(omPost012['Renovation Comparable 2'].salePrice,750000);
 const omOwnerIntSearch=(await client.callTool({name:'search_off_market_properties',arguments:{filters:{'Owner Interested':true}}})).structuredContent;
 assert.ok(omOwnerIntSearch.records.some(r=>r.id===omPost012.id));

 // Pre-014 fallback: newest-first OffMarketProperties Notes even when Supabase RPC hasn't run 014 yet
 await pg.query('UPDATE "OffMarketProperties" SET "Notes"=$1 WHERE id=$2',[JSON.stringify('Legacy UI plain-text seller note'),omPost012.id]);
 const pre014Req=randomUUID();
 const pre014Note=(await client.callTool({name:'add_off_market_note',arguments:{property_id:omPost012.id,body:'Pre-014 fallback note',category:'Outreach',request_id:pre014Req}})).structuredContent;
 assert.equal(pre014Note.record.Notes.length,2);
 assert.match(pre014Note.record.Notes[0],/ChatGPT \/ DealDesk Hosted \| \[Outreach\] Pre-014 fallback note/);
 assert.equal(pre014Note.record.Notes[1],'Legacy UI plain-text seller note');
 assert.equal((await client.callTool({name:'add_off_market_note',arguments:{property_id:omPost012.id,body:'Pre-014 fallback note',category:'Outreach',request_id:pre014Req}})).structuredContent.replayed,true);
 await pg.query('INSERT INTO "OffMarketProperties"(id,"Address",organization_id) VALUES($1,$2,$3)',[509,'509 Foreign Org Ln','other']);
 assert.equal((await client.callTool({name:'add_off_market_note',arguments:{property_id:509,body:'Should fail'}})).isError,true);

 // Apply 014 + 022 migrations and verify native SQL RPC path prepends newest-first
 await pg.exec(await readFile(new URL('../backend/014-offmarket-notes.sql',import.meta.url),'utf8'));
 await pg.exec(await readFile(new URL('../backend/022-offmarket-dnc-notes-and-trackers.sql',import.meta.url),'utf8'));
 const omNoteReq=randomUUID();
 const omNote1=(await client.callTool({name:'add_off_market_note',arguments:{property_id:omPost012.id,body:'Spoke with owner; open to $285k cash',category:'Outreach',request_id:omNoteReq}})).structuredContent;
 assert.equal(omNote1.record.Notes.length,3);
 assert.match(omNote1.record.Notes[0],/ChatGPT \/ DealDesk Hosted \| \[Outreach\] Spoke with owner; open to \$285k cash/);
 assert.equal(omNote1.record.Notes[1],pre014Note.note);
 assert.equal(omNote1.record.Notes[2],'Legacy UI plain-text seller note');
 assert.equal((await client.callTool({name:'add_off_market_note',arguments:{property_id:omPost012.id,body:'Spoke with owner; open to $285k cash',category:'Outreach',request_id:omNoteReq}})).structuredContent.replayed,true);
 const omNote2=(await client.callTool({name:'create_note',arguments:{record_type:'OffMarketProperties',record_id:omPost012.id,text:'Follow-up call scheduled Friday'}})).structuredContent;
 assert.equal(omNote2.record.Notes.length,4);
 assert.match(omNote2.record.Notes[0],/Follow-up call scheduled Friday/);
 assert.equal(omNote2.record.Notes[1],omNote1.note);
 assert.equal(omNote2.record.Notes[3],'Legacy UI plain-text seller note');
 assert.equal((await client.callTool({name:'add_off_market_note',arguments:{property_id:509,body:'Should fail'}})).isError,true);

 await client.callTool({name:'delete_off_market_property',arguments:{property_id:omPost012.id}});

 // Apply 016 migration and verify Buyers Project Tracker + Disposition & Dashboard widgets
 await pg.exec(await readFile(new URL('../backend/016-project-tracker-and-widgets.sql',import.meta.url),'utf8'));
 const trackerBuyer=(await client.callTool({name:'create_buyer',arguments:{fields:{name:'Tracker Buyer LLC',companyName:'Peachtree Capital Holdings',status:'Vetted Buyer',buyBox:{locations:'30009, 30306',propertyTypes:['New Build']},projectTracker:[{status:'Sold Property',address:'372 Karen Dr, Alpharetta, GA 30009',boughtFor:435000,soldFor:2375000,yearBuild:2025,soldDate:'05/15/2026'}]}}})).structuredContent.record;
 assert.equal(trackerBuyer.projectTracker.length,1);
 assert.equal(trackerBuyer['Project Tracker'][0].address,'372 Karen Dr, Alpharetta, GA 30009');
 const companySearch=(await client.callTool({name:'search_buyers',arguments:{query:'Peachtree Capital'}})).structuredContent;
 assert.ok(companySearch.records.some(b=>b.id===trackerBuyer.id));
 const updatedTrackerBuyer=(await client.callTool({name:'update_buyer',arguments:{buyer_id:trackerBuyer.id,expected_revision:trackerBuyer._revision,fields:{'Project Tracker':[...trackerBuyer['Project Tracker'],{status:'Active Listing',address:'120 Peachtree St, Atlanta, GA 30306',boughtFor:500000,soldFor:1100000,soldDate:'06/01/2026'}]}}})).structuredContent.record;
 assert.equal(updatedTrackerBuyer.projectTracker.length,2);
 const trackerSearchAddr=(await client.callTool({name:'search_buyers',arguments:{project_tracker_query:'Karen Drive'}})).structuredContent;
 assert.ok(trackerSearchAddr.records.some(b=>b.id===trackerBuyer.id));
 const trackerSearchYear=(await client.callTool({name:'search_buyers',arguments:{project_tracker_query:'2025'}})).structuredContent;
 assert.ok(trackerSearchYear.records.some(b=>b.id===trackerBuyer.id));
 const trackerSearchMiss=(await client.callTool({name:'search_buyers',arguments:{project_tracker_query:'9999 Nonexistent Tracker Ave'}})).structuredContent;
 assert.equal(trackerSearchMiss.records.length,0);
 const dispoWidgetRes=(await client.callTool({name:'get_dashboard_widgets',arguments:{group:'disposition'}})).structuredContent;
 assert.ok(dispoWidgetRes.dispositionMetrics.allBuyers.count>=1);
 assert.ok(dispoWidgetRes.widgets['vetted-buyers-by-zip'].data.newBuild.rows.some(r=>r.zip==='30009'));
 const compDeal=(await client.callTool({name:'create_deal',arguments:{fields:{address:'410 Comp Match Rd',renovationComparable1:{address:'372 Karen Drive, Alpharetta, GA 30009',saleDate:'05/15/2026',salePrice:2375000,sqft:4200},newConstructionComparable1:{address:'999 Unmatched New Build Way, Atlanta, GA 30306',saleDate:'06/01/2026',salePrice:1950000,sqft:4500}}}})).structuredContent.record;
 const compMatchRes=(await client.callTool({name:'match_comp_investors',arguments:{deal_id:compDeal.id}})).structuredContent;
 assert.equal(compMatchRes.matchedCount,1);
 assert.equal(compMatchRes.unmatchedCount,1);
 assert.equal(compMatchRes.comps.find(c=>c.compKey==='renovationComparable1').status,'Buyer Match');
 assert.equal(compMatchRes.comps.find(c=>c.compKey==='newConstructionComparable1').status,'Add Investor');
 const addrMatchRes=(await client.callTool({name:'match_comp_investors',arguments:{address:'372 Karen Dr, Alpharetta, GA 30009'}})).structuredContent;
 assert.equal(addrMatchRes.status,'Buyer Match');
 assert.equal(addrMatchRes.matchedBuyers[0].buyerId,trackerBuyer.id);
 const linkedBuyerRes=(await client.callTool({name:'link_comp_to_buyer',arguments:{buyer_id:trackerBuyer.id,expected_revision:updatedTrackerBuyer._revision,deal_id:compDeal.id,comp_key:'newConstructionComparable1',status:'Sold Property',boughtFor:650000,yearBuild:2026}})).structuredContent;
 assert.equal(linkedBuyerRes.record.projectTracker.length,3);
 assert.equal(linkedBuyerRes.project.address,'999 Unmatched New Build Way, Atlanta, GA 30306');
 assert.equal(linkedBuyerRes.project.boughtFor,650000);
 assert.equal(linkedBuyerRes.project.soldFor,1950000);
 assert.equal(linkedBuyerRes.project.yearBuild,2026);
 const compMatchAfterLink=(await client.callTool({name:'match_comp_investors',arguments:{deal_id:compDeal.id}})).structuredContent;
 assert.equal(compMatchAfterLink.matchedCount,2);
 assert.equal(compMatchAfterLink.unmatchedCount,0);
 const customLinkedRes=(await client.callTool({name:'link_comp_to_buyer',arguments:{buyer_id:trackerBuyer.id,expected_revision:linkedBuyerRes.record._revision,address:'1277 Avalon Pl NE, Atlanta, GA 30306',status:'Sold Property',boughtFor:600000,soldFor:2568000,soldDate:'2025-05-23',yearBuild:2024}})).structuredContent;
 assert.equal(customLinkedRes.record.projectTracker.length,4);
 assert.equal(customLinkedRes.project.address,'1277 Avalon Pl NE, Atlanta, GA 30306');
 assert.equal(customLinkedRes.project.boughtFor,600000);
 assert.equal(customLinkedRes.project.soldFor,2568000);
 assert.equal(customLinkedRes.project.soldDate,'05/23/2025');
 assert.equal(customLinkedRes.project.yearBuild,2024);
 await client.callTool({name:'delete_deal',arguments:{deal_id:compDeal.id}});

 for(const name of ['get_deal','match_buyers']) assert.ok(!(await client.callTool({name,arguments:{deal_id:deal.id}})).isError);
 const before=(await pg.query('SELECT count(*)::int n FROM "PluginMutationAudit"')).rows[0].n;
 for(const name of ['import_from_zillow','pull_zillow_comps']) assert.equal((await client.callTool({name,arguments:{url:'https://www.zillow.com/homedetails/123_zpid/'}})).structuredContent.saved,false);
 assert.equal((await pg.query('SELECT count(*)::int n FROM "PluginMutationAudit"')).rows[0].n,before);
 await client.close();await server.close();
});
test('Zillow blocks arbitrary hosts, redirects in input, malformed URLs; safe mapping preserves fractions',()=>{
 for(const url of ['http://www.zillow.com/homedetails/1_zpid/','https://zillow.com.evil.test/homedetails/1_zpid/','https://user@zillow.com/homedetails/1_zpid/','https://zillow.com/search/','https://127.0.0.1/','garbage']) assert.throws(()=>validateZillowUrl(url));
 assert.equal(validateZillowUrl('https://zillow.com/homedetails/test/123_zpid/?redirect=https://evil.test'),'https://www.zillow.com/homedetails/123_zpid/');
 assert.equal(mapZillow({address:'test',bathrooms:2.5,price:'$100,000'}).bathrooms,2.5);
 assert.deepEqual(safeZillowData([{address:'test',collector_id:'private',api_key:'secret'}]),[{address:'test'}]);
});
