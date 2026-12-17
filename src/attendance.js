const uuid = () => crypto.randomUUID().replaceAll('-', '');
const pin = () => String(crypto.getRandomValues(new Uint32Array(1))[0] % 1000000).padStart(6, '0');
const EGYPT_ZONE = 'Africa/Cairo';
function clock() { const parts = new Intl.DateTimeFormat('en-CA', { timeZone: EGYPT_ZONE, year: 'numeric', month: '2-digit', day: '2-digit', weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date()); const p = Object.fromEntries(parts.map(x => [x.type, x.value])); return { date: `${p.year}-${p.month}-${p.day}`, time: `${p.hour}:${p.minute}`, day: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(p.weekday) }; }
function config(x) { const title = String(x.title || '').trim(); const names = [...new Set(String(x.names || '').split('\n').map(s => s.trim()).filter(Boolean))]; const days = Array.isArray(x.days) ? [...new Set(x.days)] : []; const start = '00:00', end = '23:59', zone = EGYPT_ZONE, teacher = String(x.teacher || '').trim(), meeting = String(x.meeting || ''), protectedMode = x.protected === false ? 0 : 1; if (!teacher || teacher.length > 100 || !/^([01]\d|2[0-3]):[0-5]\d$/.test(meeting) || !title || title.length > 100 || !names.length || names.length > 100 || names.some(s => s.length > 100) || !days.length || days.length > 7 || days.some(d => !Number.isInteger(d) || d < 0 || d > 6))
    throw Error('أكمل اسم المعلمة والأسماء وأيام التحفيظ ووقت الحلقة بصورة صحيحة.'); return { title, names, days: JSON.stringify(days.sort((a, b) => a - b)), start, end, zone, teacher, meeting, protectedMode }; }
function open(c, t) { return JSON.parse(c.days).includes(t.day); }
function response(x, status = 200) { return Response.json(x, { status, headers: { 'Cache-Control': 'no-store' } }); }
export async function handleAttendance(request, env) {
    try {
        const x = await request.json();
        const db = env.DB;
        if (!db)
            return response({ error: 'قاعدة البيانات غير متاحة.' }, 503);
        const get = (sql, ...a) => db.prepare(sql).bind(...a).first();
        const all = async (sql, ...a) => (await db.prepare(sql).bind(...a).all()).results;
        const key = String(x.key || '');
        if (key.length > 100)
            return response({ error: 'رابط غير صحيح.' }, 400);
        const isOwner = !!env.OWNER_KEY && key === env.OWNER_KEY;
        if (x.action === 'owner_list') {
            if (!isOwner)
                return response({ error: 'لوحة الإدارة خاصة بالمالك.' }, 403);
            const circles = await all('SELECT id,title,teacher,admin,access,days,meeting,zone,archived,(SELECT COUNT(*) FROM attendance a WHERE a.circle=c.id) AS records FROM circles c ORDER BY archived, teacher, title');
            const students = await all('SELECT circle,id,name,active FROM students ORDER BY rowid');
            const byCircle = new Map();
            for (const student of students) {
                const list = byCircle.get(student.circle) || [];
                list.push(student);
                byCircle.set(student.circle, list);
            }
            return response({ circles: circles.map(c => ({ ...c, zone: EGYPT_ZONE, days: JSON.parse(c.days), students: byCircle.get(c.id) || [] })), stats: { circles: circles.length, students: students.length, records: circles.reduce((n, c) => n + Number(c.records), 0) } });
        }
        if (x.action === 'owner_delete') {
            if (!isOwner)
                return response({ error: 'لوحة الإدارة خاصة بالمالك.' }, 403);
            if (x.confirm !== true)
                return response({ error: 'يجب تأكيد الحذف النهائي.' }, 400);
            const id = String(x.id || '');
            const target = await get('SELECT id,archived FROM circles WHERE id=?', id);
            if (!target)
                return response({ error: 'الحلقة غير موجودة.' }, 404);
            if (!target.archived)
                return response({ error: 'انقل الحلقة إلى الأرشيف أولاً.' }, 409);
            const statements = ['attendance', 'attempts', 'students'].map(table => db.prepare('DELETE FROM ' + table + ' WHERE circle IN (SELECT id FROM circles WHERE id=? AND archived=1)').bind(id));
            const result = await db.batch([...statements, db.prepare('DELETE FROM circles WHERE id=? AND archived=1').bind(id)]);
            if (!result[result.length - 1].meta.changes)
                return response({ error: 'الحلقة لم تعد مؤرشفة.' }, 409);
            return response({ ok: true });
        }
        if (x.action === 'owner_archive') {
            if (!isOwner)
                return response({ error: 'لوحة الإدارة خاصة بالمالك.' }, 403);
            if (typeof x.archived !== 'boolean')
                return response({ error: 'اختيار غير صالح.' }, 400);
            const result = await db.prepare('UPDATE circles SET archived=? WHERE id=?').bind(x.archived ? 1 : 0, String(x.id || '')).run();
            if (!result.meta.changes)
                return response({ error: 'الحلقة غير موجودة.' }, 404);
            return response({ ok: true });
        }
        if (x.action === 'create' || x.action === 'create_related') {
            let teacherGroup = '';
            if (x.action === 'create_related') {
                const source = await get('SELECT id,teacher_group FROM circles WHERE admin=? AND archived=0', key);
                if (!source)
                    return response({ error: 'رابط المعلمة غير صحيح أو الحلقة مؤرشفة.' }, 403);
                teacherGroup = source.teacher_group || source.id;
            }
            else if (!(env.TEACHER_INVITE && key === env.TEACHER_INVITE) && !isOwner)
                return response({ error: 'رابط إنشاء الحلقة غير صحيح.' }, 403);
            const f = config(x);
            const id = uuid(), admin = uuid(), access = uuid();
            await db.batch([db.prepare('INSERT INTO circles (id,title,admin,access,days,start,end,zone,teacher,meeting,protected,teacher_group) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)').bind(id, f.title, admin, access, f.days, f.start, f.end, f.zone, f.teacher, f.meeting, f.protectedMode, teacherGroup || id), ...f.names.map(name => db.prepare('INSERT INTO students (id,circle,name,pin,active) VALUES (?,?,?,?,1)').bind(uuid(), id, name, pin()))]);
            return response({ admin, access });
        }
        const adminAction = ['admin', 'update', 'history'].includes(x.action);
        const c = await get(adminAction ? 'SELECT * FROM circles WHERE admin=?' : 'SELECT * FROM circles WHERE access=?', key);
        if (!c)
            return response({ error: 'هذا الرابط غير صالح.' }, 404);
        if (c.archived)
            return response({ error: 'هذه الحلقة مؤرشفة حالياً.' }, 410);
        const t = clock();
        if (x.action === 'admin') {
            const month = t.date.slice(0, 7), year = Number(month.slice(0, 4)), monthNumber = Number(month.slice(5, 7));
            const daysInMonth = new Date(Date.UTC(year, monthNumber, 0)).getUTCDate();
            const nextMonth = new Date(Date.UTC(year, monthNumber, 1)).toISOString().slice(0, 10);
            const students = await all("SELECT s.id,s.name,s.pin,(SELECT COUNT(*) FROM attendance a WHERE a.circle=s.circle AND a.student=s.id AND a.state='present' AND a.date>=? AND a.date<?) AS monthlyPresent FROM students s WHERE s.circle=? AND s.active=1 ORDER BY s.rowid", month + '-01', nextMonth, c.id);
            const group = c.teacher_group || c.id;
            const related = await all('SELECT id,title,admin,days,meeting,(SELECT COUNT(*) FROM students s WHERE s.circle=c.id AND s.active=1) AS studentCount FROM circles c WHERE c.archived=0 AND (c.id=? OR c.teacher_group=?) ORDER BY c.rowid', group, group);
            const relatedCircles = related.map(r => ({ ...r, days: JSON.parse(r.days) }));
            return response({ relatedCircles, title: c.title, teacher: c.teacher, meeting: c.meeting, protected: !!c.protected, days: JSON.parse(c.days), start: '00:00', end: '23:59', zone: EGYPT_ZONE, access: c.access, month, daysInMonth, students });
        }
        if (x.action === 'update') {
            const f = config(x);
            const found = await all('SELECT id,name FROM students WHERE circle=?', c.id);
            const byName = new Map(found.map(s => [s.name, s.id]));
            const statements = [db.prepare('UPDATE circles SET title=?, days=?, start=?, end=?, zone=?, teacher=?, meeting=?, protected=? WHERE id=?').bind(f.title, f.days, f.start, f.end, f.zone, f.teacher, f.meeting, f.protectedMode, c.id), db.prepare('UPDATE students SET active=0 WHERE circle=?').bind(c.id), ...f.names.map(name => byName.has(name) ? db.prepare('UPDATE students SET active=1 WHERE id=? AND circle=?').bind(byName.get(name), c.id) : db.prepare('INSERT INTO students (id,circle,name,pin,active) SELECT ?,?,?,?,1 WHERE EXISTS (SELECT 1 FROM circles WHERE id=? AND archived=0)').bind(uuid(), c.id, name, pin(), c.id))];
            await db.batch(statements);
            return response({ ok: true });
        }
        if (x.action === 'mark') {
            if (!open(c, t) || x.date !== t.date)
                return response({ error: 'التسجيل مغلق الآن.' }, 409);
            if (x.state !== 'present')
                return response({ error: 'اختيار غير صالح.' }, 400);
            const s = await get('SELECT * FROM students WHERE id=? AND circle=? AND active=1', String(x.student), c.id);
            if (!s)
                return response({ error: 'الاسم غير موجود.' }, 404);
            if (c.protected) {
                const bucket = Math.floor(Date.now() / 600000);
                const tries = await get('SELECT count FROM attempts WHERE circle=? AND student=? AND bucket=?', c.id, s.id, bucket);
                if ((tries?.count || 0) >= 10)
                    return response({ error: 'محاولات كثيرة، انتظر عشر دقائق.' }, 429);
                if (String(x.pin) !== s.pin) {
                    await db.prepare('INSERT INTO attempts VALUES (?,?,?,1) ON CONFLICT(circle,student,bucket) DO UPDATE SET count=count+1').bind(c.id, s.id, bucket).run();
                    return response({ error: 'الرمز الشخصي غير صحيح.' }, 403);
                }
            }
            const result = await db.prepare('INSERT OR IGNORE INTO attendance (circle,student,date,state,recorded) SELECT ?,?,?,?,? WHERE EXISTS (SELECT 1 FROM circles WHERE id=? AND archived=0)').bind(c.id, s.id, t.date, x.state, new Date().toISOString(), c.id).run();
            if (!result.meta.changes)
                return response({ error: 'تم تسجيل حضوركِ لهذا اليوم مسبقاً ولا يمكن تعديله.' }, 409);
            return response({ ok: true });
        }
        if (x.action === 'view' || x.action === 'history') {
            const date = x.action === 'history' && x.date ? String(x.date) : t.date;
            if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || date > t.date)
                return response({ error: 'تاريخ غير صالح.' }, 400);
            const rows = await all('SELECT s.id,s.name,a.state FROM students s LEFT JOIN attendance a ON a.student=s.id AND a.circle=s.circle AND a.date=? WHERE s.circle=? AND (s.active=1 OR a.state IS NOT NULL) ORDER BY s.rowid', date, c.id);
            return response({ title: c.title, teacher: c.teacher, meeting: c.meeting, protected: !!c.protected, date, today: t.date, open: x.action === 'view' && date === t.date && open(c, t), days: JSON.parse(c.days), start: '00:00', end: '23:59', zone: EGYPT_ZONE, rows });
        }
        return response({ error: 'طلب غير معروف.' }, 400);
    }
    catch (e) {
        return response({ error: e?.message?.startsWith('أكمل') ? e.message : 'تعذر إتمام الطلب. حاول مرة أخرى.' }, 500);
    }
}
