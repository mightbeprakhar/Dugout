// One-off: pulls the hand-collected 2027 data out of the prototype page into data/seasons/2027/*.json
import { readFileSync, writeFileSync } from 'node:fs';
const html = readFileSync(new URL('../docs/prototype/index.html', import.meta.url), 'utf8');
const grab = (start, end) => { const i = html.indexOf(start); return html.slice(i + start.length, html.indexOf(end, i + start.length)); };
const TEAMS = eval(grab('const TEAMS=', ';\n// set role'));
const POOL = grab('const POOL=`', '`;');
const REAL = grab('const REAL="', '";');
const CN = { NZ: 'New Zealand', AUS: 'Australia', ENG: 'England', SA: 'South Africa', SL: 'Sri Lanka', WI: 'West Indies', AFG: 'Afghanistan', ZIM: 'Zimbabwe', USA: 'USA' };
const ROLE = { B: 'BAT', W: 'WK', A: 'AR', P: 'PACE', S: 'SPIN' };
const TIER = { A: 90, B: 82, C: 74, D: 65 };
const slug = s => s.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

const teams = TEAMS.map(t => ({
  id: t.id, name: t.name, colors: { primary: t.c, onPrimary: t.k }, purseLakh: t.purse,
  retained: t.r.split(';').map(s => { const overseas = s[0] === '*'; if (overseas) s = s.slice(1); const [name, r, tier] = s.split(':');
    return { id: slug(name), name, role: ROLE[r], overseas, ratingEstimate: TIER[tier] }; }),
}));
const pool = [];
POOL.trim().split('\n').forEach(line => { const parts = line.trim().split('|'); const [set, r] = parts.shift().split(' ');
  parts.forEach(e => { const [name, b, c] = e.split('~'); const country = c ? CN[c] : 'India';
    pool.push({ id: slug(name), lot: pool.length + 1, set, name, country, overseas: country !== 'India', role: ROLE[r],
      status: country === 'USA' ? 'associate' : set[0] === 'U' ? 'uncapped' : 'capped', basePriceLakh: b ? +b : 30 }); }); });
const results = [];
REAL.split(';').forEach(blk => { const [team, ...xs] = blk.split('|'); xs.forEach(x => { const [name, p] = x.split('~'); const pl = pool.find(q => q.name === name);
  if (!pl) throw new Error('unmatched ' + name); results.push({ playerId: pl.id, team, priceLakh: +p }); }); });

const out = (f, o) => writeFileSync(new URL(`../data/seasons/2027/${f}`, import.meta.url), JSON.stringify(o, null, 2) + '\n');
out('teams.json', teams); out('pool.json', pool); out('results.json', results);
console.log(teams.length, 'teams,', pool.length, 'pool,', results.length, 'results');
