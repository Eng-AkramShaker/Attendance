const uuid = () => crypto.randomUUID().replaceAll('-', '');
const pin = () => String(crypto.getRandomValues(new Uint32Array(1))[0] % 1000000).padStart(6, '0');
const zones = ['Africa/Cairo', 'Asia/Riyadh', 'Asia/Kolkata', 'Asia/Dubai', 'Asia/Amman', 'Africa/Khartoum', 'Europe/London', 'UTC'];
function clock(zone) { const parts = new Intl.DateTimeFormat('en-CA', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit', weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date()); const p = Object.fromEntries(parts.map(x => [x.type, x.value])); return { date: `${p.year}-${p.month}-${p.day}`, time: `${p.hour}:${p.minute}`, day: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(p.weekday) }; }
function config(x) { const title = String(x.title || '').trim(); const names = [...new Set(String(x.names || '').split('\n').map(s => s.trim()).filter(Boolean))]; const days = Array.isArray(x.days) ? [...new Set(x.days.map(Number))] : []; const start = String(x.start), end = String(x.end), zone = String(x.zone); if (!title || title.length > 100 || !names.length || names.length > 100 || names.some(s => s.length > 100) || days.length !== 2 || days.some(d => !Number.isInteger(d) || d < 0 || d > 6) || !/^([01]\d|2[0-3]):[0-5]\d$/.test(start) || !/^([01]\d|2[0-3]):[0-5]\d$/.test(end) || start > end || !zones.includes(zone))
    throw Error('أكمل اسم الحلقة والأسماء واليومين والموعد بصورة صحيحة.'); return { title, names, days: JSON.stringify(days), start, end, zone }; }
function open(c, t) { return JSON.parse(c.days).includes(t.day) && t.time >= c.start && t.time <= c.end; }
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
        if (x.action === 'create') {
            if (!env.TEACHER_INVITE || key !== env.TEACHER_INVITE)
                return response({ error: 'رابط إنشاء الحلقة غير صحيح.' }, 403);
            const f = config(x);
            const id = uuid(), admin = uuid(), access = uuid();
            await db.batch([db.prepare('INSERT INTO circles VALUES (?,?,?,?,?,?,?,?)').bind(id, f.title, admin, access, f.days, f.start, f.end, f.zone), ...f.names.map(name => db.prepare('INSERT INTO students (id,circle,name,pin,active) VALUES (?,?,?,?,1)').bind(uuid(), id, name, pin()))]);
            return response({ admin, access });
        }
        const adminAction = ['admin', 'update'].includes(x.action);
        const c = await get(adminAction ? 'SELECT * FROM circles WHERE admin=?' : 'SELECT * FROM circles WHERE access=?', key);
        if (!c)
            return response({ error: 'هذا الرابط غير صالح.' }, 404);
        const t = clock(c.zone);
        if (x.action === 'admin')
            return response({ title: c.title, days: JSON.parse(c.days), start: c.start, end: c.end, zone: c.zone, access: c.access, students: await all('SELECT id,name,pin FROM students WHERE circle=? AND active=1 ORDER BY rowid', c.id) });
        if (x.action === 'update') {
            const f = config(x);
            const found = await all('SELECT id,name FROM students WHERE circle=?', c.id);
            const byName = new Map(found.map(s => [s.name, s.id]));
            const statements = [db.prepare('UPDATE circles SET title=?, days=?, start=?, end=?, zone=? WHERE id=?').bind(f.title, f.days, f.start, f.end, f.zone, c.id), db.prepare('UPDATE students SET active=0 WHERE circle=?').bind(c.id), ...f.names.map(name => byName.has(name) ? db.prepare('UPDATE students SET active=1 WHERE id=? AND circle=?').bind(byName.get(name), c.id) : db.prepare('INSERT INTO students (id,circle,name,pin,active) VALUES (?,?,?,?,1)').bind(uuid(), c.id, name, pin()))];
            await db.batch(statements);
            return response({ ok: true });
        }
        if (x.action === 'mark') {
            if (!open(c, t) || x.date !== t.date)
                return response({ error: 'التسجيل مغلق الآن.' }, 409);
            if (!['present', 'absent'].includes(x.state))
                return response({ error: 'اختيار غير صالح.' }, 400);
            const s = await get('SELECT * FROM students WHERE id=? AND circle=? AND active=1', String(x.student), c.id);
            if (!s)
                return response({ error: 'الاسم غير موجود.' }, 404);
            const bucket = Math.floor(Date.now() / 600000);
            const tries = await get('SELECT count FROM attempts WHERE circle=? AND student=? AND bucket=?', c.id, s.id, bucket);
            if ((tries?.count || 0) >= 10)
                return response({ error: 'محاولات كثيرة، انتظر عشر دقائق.' }, 429);
            if (String(x.pin) !== s.pin) {
                await db.prepare('INSERT INTO attempts VALUES (?,?,?,1) ON CONFLICT(circle,student,bucket) DO UPDATE SET count=count+1').bind(c.id, s.id, bucket).run();
                return response({ error: 'الرمز الشخصي غير صحيح.' }, 403);
            }
            const result = await db.prepare('INSERT OR IGNORE INTO attendance VALUES (?,?,?,?,?)').bind(c.id, s.id, t.date, x.state, new Date().toISOString()).run();
            if (!result.meta.changes)
                return response({ error: 'تم تسجيل حضوركِ لهذا اليوم مسبقاً ولا يمكن تعديله.' }, 409);
            return response({ ok: true });
        }
        if (x.action === 'view') {
            const date = x.date ? String(x.date) : t.date;
            if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || date > t.date)
                return response({ error: 'تاريخ غير صالح.' }, 400);
            const rows = await all('SELECT s.id,s.name,a.state FROM students s LEFT JOIN attendance a ON a.student=s.id AND a.circle=s.circle AND a.date=? WHERE s.circle=? AND (s.active=1 OR a.state IS NOT NULL) ORDER BY s.rowid', date, c.id);
            return response({ title: c.title, date, today: t.date, open: date === t.date && open(c, t), days: JSON.parse(c.days), start: c.start, end: c.end, zone: c.zone, rows });
        }
        return response({ error: 'طلب غير معروف.' }, 400);
    }
    catch (e) {
        return response({ error: e?.message?.startsWith('أكمل') ? e.message : 'تعذر إتمام الطلب. حاول مرة أخرى.' }, 500);
    }
}
