import { handleAttendance } from './attendance.js';
export default {
  async fetch(request, env) {
    const u = new URL(request.url);
    if (u.pathname === '/api/attendance') {
      if (request.method !== 'POST') return new Response('Method not allowed', {status:405,headers:{Allow:'POST'}});
      const length = request.headers.get('Content-Length');
      if (length && Number(length)>50000) return new Response('Request too large',{status:413});
      return handleAttendance(request, env);
    }
    const res = await env.ASSETS.fetch(request);
    const response = new Response(res.body, res);
    response.headers.set('Referrer-Policy','no-referrer');
    response.headers.set('X-Content-Type-Options','nosniff');
    response.headers.set('Content-Security-Policy',"default-src 'self'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self' data:; base-uri 'none'; form-action 'self'; frame-ancestors 'none'");
    return response;
  }
};
