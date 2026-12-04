import { compile } from '../src/compiler';
const src = process.argv[2]; const t = (process.argv[3] ?? 'com') as 'com'|'exe';
const r = compile(src, { template: t }); console.log(r.ok ? r.asm : r.error.message);
