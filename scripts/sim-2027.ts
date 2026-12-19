// Runs full AI-only 2027 auctions and prints how close they land to reality.
// Usage: npm run sim -- [realism 0-1] [runs]
import { season2027Data as data } from '../src/data/load';
import { createAuction, player, simulateUntil } from '../src/engine/auction';
import { grade } from '../src/engine/grade';

const realism = Number(process.argv[2] ?? 0.7);
const runs = Number(process.argv[3] ?? 50);
const fmt = (l: number) => (l >= 100 ? `₹${+(l / 100).toFixed(2)} Cr` : `₹${l} L`);
let sold = 0, spent = 0, hits = 0;
let last;
for (let seed = 0; seed < runs; seed++) {
  const s = createAuction(data, { realism, humans: [] }, seed);
  simulateUntil(data, s, () => false);
  sold += Object.keys(s.sold).length;
  spent += Object.values(s.sold).reduce((a, v) => a + v.priceLakh, 0);
  hits += data.results.filter(r => s.sold[r.playerId]?.team === r.team).length;
  last = s;
}
console.log(`realism ${realism}, ${runs} runs`);
console.log(`avg sold ${(sold / runs).toFixed(1)} (real 68) · avg spend ${fmt(Math.round(spent / runs))} (real ₹223.2 Cr) · real buyer landed ${(100 * hits / runs / data.results.length).toFixed(0)}% of real buys`);
console.log('\nlast run, top 8 buys:');
Object.entries(last!.sold).sort((a, b) => b[1].priceLakh - a[1].priceLakh).slice(0, 8)
  .forEach(([id, v]) => { const real = data.results.find(r => r.playerId === id); console.log(`  ${player(data, id).name.padEnd(24)} ${v.team.padEnd(5)} ${fmt(v.priceLakh).padEnd(11)} real: ${real ? real.team + ' ' + fmt(real.priceLakh) : 'unsold'}`); });
console.log('\nlast run, grades:', Object.values(last!.teams).map(t => `${t.id} ${grade(t, data.rules).score}`).join(' · '));
