// Read-only fixture data from the planner's session sess-kxhx8vhv, events
// 6428–6460. Keep the real program shapes, with unrelated search text redacted.
// These strings are displayed, never evaluated.
export const matrixReadPrograms = [
  "const r = await matrix.sessions.list({provider:'antigravity', limit:200}); return r.sessions.filter(s=>s.background_tasks>0).map(s=>({id:s.id,t:s.title,st:s.status,bg:s.background_tasks,m:s.machine}));",
  "const r = await matrix.sessions.search('sess-kxhx8vhv', {query:'x', limit:1}).catch(e=>null); const out=[]; for (const q of ['git status']) { } const l = await matrix.sessions.list({limit:200, query:'open design'}); return l.sessions.map(s=>({id:s.id,t:s.title,p:s.provider,st:s.status,bg:s.background_tasks}));",
  "const r = await matrix.sessions.search('sess-1796552534713', {query:'git status', limit:5, chars:600}); return r;",
  "const out=[]; for (const s of [417,418,419,420,421,422,423,424,425,426]) { try { const e = await matrix.sessions.event('sess-1796552534713', s, {describe:false, limit:40}); out.push({s, d: JSON.stringify(e.page.data).slice(0,900)}); } catch(err){ out.push({s, err:String(err.code||err)}) } } return out;",
  "const r = await matrix.sessions.search('sess-1796552534713', {query:'show --stat 4d575886b', limit:3, chars:300}); const out=[]; for (const m of r.matches) { const e = await matrix.sessions.event('sess-1796552534713', m.seq, {limit:40}); out.push(JSON.stringify(e.page.data).slice(0,1500)); } const cnt = await matrix.sessions.search('sess-1796552534713', {query:'Command exited with code', limit:64, chars:200}); return {out, exits: cnt.matches.map(m=>m.text.match(/code (-?\\d+)/)?.[1])};",
  "const r = await matrix.sessions.search('sess-1796552534713', {query:'code 127', limit:5, chars:400}); const out=[]; for (const m of r.matches) { const e = await matrix.sessions.event('sess-1796552534713', m.seq, {path:'/update/content/0/content/text', chars:400}); const t = await matrix.sessions.event('sess-1796552534713', m.seq, {path:'/update/title', chars:200}).catch(()=>null); out.push({seq:m.seq, title: t?.page?.data, text:e.page.data}); } return out;",
  "const l = await matrix.control.list('sessions'); const i = await matrix.sessions.info('sess-9g9ww2yd'); return {l: JSON.stringify(l).slice(0,2000), st:i.status, q:i.queued};",
  "const l = await matrix.control.list('sessions'); return l.operations.map(o=>o.name).filter(n=>/send|prompt|message|steer|queue/.test(n));",
  "const l = await matrix.control.list(); const names = (l.operations||[]).map(o=>o.name); return names.filter(n=>/send|prompt|message|steer|queue|follow/.test(n));",
] as const;

export const longQuery =
  "transcript tool rows, display at actual available width — " +
  "compare the per-row summary, result, status and detail arrow with the previous tool calls; " +
  "preserve the entire query text in the collapsed projection until the available width runs out.";
