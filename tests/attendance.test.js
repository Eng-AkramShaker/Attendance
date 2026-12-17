import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {handleAttendance} from '../src/attendance.js';

function localD1(){const db=new DatabaseSync(':memory:');db.exec(readFileSync(new URL('../migrations/0001_initial.sql',import.meta.url),'utf8'));db.exec(readFileSync(new URL('../migrations/0002_teacher_meeting.sql',import.meta.url),'utf8'));db.exec(readFileSync(new URL('../migrations/0003_archive.sql',import.meta.url),'utf8'));db.exec(readFileSync(new URL('../migrations/0004_teacher_group.sql',import.meta.url),'utf8'));return {prepare(sql){return {bind(...args){return {first:async()=>db.prepare(sql).get(...args)||null,all:async()=>({results:db.prepare(sql).all(...args)}),run:async()=>({meta:db.prepare(sql).run(...args)})}}}},async batch(stmts){db.exec('BEGIN');try{const result=[];for(const s of stmts)result.push(await s.run());db.exec('COMMIT');return result}catch(e){db.exec('ROLLBACK');throw e}},close(){db.close()}}}

test('teacher, student, access control, whole selected days and immutable attendance',async()=>{
 const db=localD1();const env={DB:db,TEACHER_INVITE:'test-invite-only',OWNER_KEY:'test-owner-only'};
 const send=async(action,key,more={})=>{const r=await handleAttendance(new Request('https://example.invalid/api/attendance',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action,key,...more})}),env);return {code:r.status,...await r.json()}};
 const now=new Date(),parts=Object.fromEntries(new Intl.DateTimeFormat('en-CA',{timeZone:'Africa/Cairo',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(now).map(p=>[p.type,p.value])),today=parts.year+'-'+parts.month+'-'+parts.day,cairoDay=new Date(today+'T00:00:00Z'),day=cairoDay.getUTCDay(),opts={title:'حلقة اختبار',names:'طالبة اختبار أ\nطالبة اختبار ب',days:[day],zone:'UTC',teacher:'معلمة اختبار',meeting:'16:00',protected:true};
 assert.equal((await send('create','bad',opts)).code,403);
 assert.notEqual((await send('create',env.TEACHER_INVITE,{...opts,days:[]})).code,200);
 const c=await send('create',env.TEACHER_INVITE,opts);assert.equal(c.code,200);
 const a=await send('admin',c.admin);assert.equal(a.students.length,2);assert.equal(a.zone,'Africa/Cairo');assert.equal(a.teacher,opts.teacher);assert.equal(a.meeting,opts.meeting);assert.deepEqual(a.days,[day]);assert.equal(a.start,'00:00');assert.equal(a.end,'23:59');assert.match(a.students[0].pin,/^[0-9]{6}$/);
 assert.equal((await send('admin',c.access)).code,404);
 await db.prepare('UPDATE circles SET start=?,end=? WHERE admin=?').bind('12:00','12:00',c.admin).run();
 const v=await send('view',c.access);assert.equal(v.open,true);assert.equal(v.rows.length,2);assert.ok(!('pin' in v.rows[0]));
 const s=a.students[0];assert.equal((await send('mark',c.access,{student:s.id,pin:'invalid',state:'present',date:today})).code,403);
 assert.equal((await send('mark',c.access,{student:s.id,pin:s.pin,state:'present',date:today})).code,200);
 assert.equal((await send('mark',c.access,{student:s.id,pin:s.pin,state:'present',date:today})).code,409);
 assert.equal((await send('view',c.access,{date:today})).rows[0].state,'present');const currentMonth=await send('admin',c.admin);assert.equal(currentMonth.month,today.slice(0,7));assert.equal(currentMonth.daysInMonth,new Date(Date.UTC(cairoDay.getUTCFullYear(),cairoDay.getUTCMonth()+1,0)).getUTCDate());assert.equal(currentMonth.students[0].monthlyPresent,1);assert.equal(currentMonth.students[1].monthlyPresent,0);const yesterday=new Date(cairoDay.getTime()-86400000).toISOString().slice(0,10);assert.equal((await send('view',c.access,{date:yesterday})).date,today);assert.equal((await send('history',c.access,{date:yesterday})).code,404);const history=await send('history',c.admin,{date:yesterday});assert.equal(history.date,yesterday);assert.equal(history.open,false);assert.equal((await send('mark',c.access,{student:s.id,pin:s.pin,state:'present',date:yesterday})).code,409);
 assert.equal((await send('update',c.access,opts)).code,404);
 const changed={...opts,names:'طالبة اختبار أ\nطالبة جديدة',days:[(day+1)%7,(day+2)%7,(day+3)%7]};
 assert.equal((await send('update',c.admin,changed)).code,200);
 const a2=await send('admin',c.admin);assert.equal(a2.students[0].id,s.id);assert.equal(a2.students[0].pin,s.pin);assert.equal(a2.students.length,2);
 const v2=await send('view',c.access);assert.equal(v2.open,false);assert.equal((await send('mark',c.access,{student:a2.students[1].id,pin:a2.students[1].pin,state:'present',date:today})).code,409);
 assert.equal(v2.rows[0].state,'present');const simple=await send('create',env.TEACHER_INVITE,{...opts,protected:false});assert.equal(simple.code,200);const roster=await send('view',simple.access);assert.equal(roster.protected,false);assert.equal((await send('mark',simple.access,{student:roster.rows[0].id,state:'present',date:today})).code,200);assert.equal((await send('mark',simple.access,{student:roster.rows[0].id,state:'present',date:today})).code,409);assert.equal((await send('view',simple.access)).rows[0].state,'present');
 assert.equal((await send('owner_list',env.TEACHER_INVITE)).code,403);assert.equal((await send('owner_list',c.admin)).code,403);
 const list=await send('owner_list',env.OWNER_KEY);assert.equal(list.stats.circles,2);assert.equal(list.stats.records,2);const circle=list.circles.find(x=>x.access===simple.access);assert.equal(circle.students.length,2);assert.ok(!('pin' in circle.students[0]));
 assert.equal((await send('owner_archive',env.TEACHER_INVITE,{id:circle.id,archived:true})).code,403);
 assert.equal((await send('owner_archive',env.OWNER_KEY,{id:circle.id,archived:true})).code,200);assert.equal((await send('view',simple.access)).code,410);assert.equal((await send('admin',simple.admin)).code,410);
 assert.equal((await send('owner_archive',env.OWNER_KEY,{id:circle.id,archived:false})).code,200);assert.equal((await send('view',simple.access)).rows[0].state,'present');
 assert.equal((await send('create',env.OWNER_KEY,opts)).code,200);
 assert.equal((await send('owner_delete',env.TEACHER_INVITE,{id:circle.id,confirm:true})).code,403);
 assert.equal((await send('owner_delete',env.OWNER_KEY,{id:circle.id,confirm:true})).code,409);
 await db.prepare('INSERT INTO attempts VALUES (?,?,?,1)').bind(circle.id,circle.students[0].id,42).run();
 assert.equal((await send('owner_archive',env.OWNER_KEY,{id:circle.id,archived:true})).code,200);
 assert.equal((await send('owner_delete',env.OWNER_KEY,{id:circle.id})).code,400);
 assert.equal((await send('owner_delete',env.OWNER_KEY,{id:circle.id,confirm:true})).code,200);
 for(const table of ['students','attendance','attempts'])assert.equal((await db.prepare('SELECT COUNT(*) AS n FROM '+table+' WHERE circle=?').bind(circle.id).first()).n,0);
 assert.equal((await send('view',simple.access)).code,404);assert.equal((await send('owner_archive',env.OWNER_KEY,{id:circle.id,archived:false})).code,404);
 const after=await send('owner_list',env.OWNER_KEY);assert.equal(after.stats.circles,2);assert.equal(after.stats.records,1);assert.ok(!after.circles.some(c=>c.id===circle.id));assert.equal((await send('create_related',c.access,opts)).code,403);const related=await send('create_related',c.admin,{...opts,title:'حلقة ثانية',names:'طالبة جديدة'});assert.equal(related.code,200);assert.notEqual(related.admin,c.admin);assert.notEqual(related.access,c.access);assert.equal((await send('admin',related.admin)).students.length,1);assert.equal((await send('admin',c.admin)).students.length,2);const rootAdmin=await send('admin',c.admin),childAdmin=await send('admin',related.admin);assert.deepEqual(rootAdmin.relatedCircles.map(r=>r.admin),[c.admin,related.admin]);assert.deepEqual(childAdmin.relatedCircles.map(r=>r.admin),[c.admin,related.admin]);assert.equal(childAdmin.students[0].name,'طالبة جديدة');const third=await send('create_related',related.admin,{...opts,title:'حلقة ثالثة',names:'طالبة أخرى'});assert.equal(third.code,200);assert.deepEqual((await send('admin',third.admin)).relatedCircles.map(r=>r.admin),[c.admin,related.admin,third.admin]);assert.equal((await send('admin',related.access)).code,404);assert.equal((await send('view',related.access)).relatedCircles,undefined);db.close();
});
