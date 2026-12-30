import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import index from '../data/photos/index.json';
import manifestFile from '../data/photos/manifest.json';
import permissions from '../data/photos/permissions.json';
import rejected from '../data/photos/rejected.json';
import { FREE, NON_COMMERCIAL, dateIn, fullNames, itemFor, photoKey, plain, spread, taken, whose, type Person } from '../scripts/data/photo-rules';
import { eraOf } from '../src/lib/kit';
import { pickPhoto } from '../src/lib/photos';
import { OWN, PERMISSION, addPhoto, readForm } from '../src/lib/photoStore';
import { mayReview } from '../src/lib/reviewAccess';

const DIR = join(__dirname, '..', 'public', 'players');
interface Photo { year: number; date: string; nc?: true; file: string; artist: string; license: string; source?: string; by: string }
const manifest = manifestFile as unknown as Record<string, { name: string; photos: Photo[] }>;

describe('the photos we have', () => {
  it('every photo is there, small, dated, credited and under a licence we may use', () => {
    const no = new Set((rejected as string[]).map(photoKey));
    for (const [id, m] of Object.entries(manifest)) {
      expect(m.photos.length, id).toBeGreaterThan(0);
      expect(new Set(m.photos.map(p => p.year)).size, id).toBe(m.photos.length);
      for (const p of m.photos) {
        const at = `${id} ${p.year}`, file = join(DIR, id, `${p.year}.webp`);
        expect(existsSync(file), at).toBe(true);
        expect(statSync(file).size, at).toBeLessThanOrEqual(25_000);
        expect(p.date.startsWith(String(p.year)), at).toBe(true);
        expect(p.artist, at).toBeTruthy();
        // given to us: a permission on file, and only what came through the form may skip having a licence
        expect(p.file.startsWith(OWN), at).toBe(p.by === 'own');
        if (p.by === 'own') { expect(p.license, at).toBe(PERMISSION); expect((permissions as Record<string, { from: string; how: string }>)[p.file]?.how, at).toBeTruthy(); }
        else expect(p.license, at).toMatch(p.nc ? NON_COMMERCIAL : FREE);
        if (p.by === 'own') { if (p.source) expect(p.source, at).toMatch(/^https?:\/\//); }
        else if (p.file.startsWith('openverse:')) expect(p.source, at).toMatch(/^https:\/\//);
        else { expect(p.nc, at).toBeUndefined(); expect(p.source, at).toMatch(/^https:\/\/commons\.wikimedia\.org\/wiki\/File:/); }
        expect(no.has(photoKey(p.file)), `${at} was rejected`).toBe(false);
      }
    }
  });
  it('no file without a credit, and no photo used for two players', () => {
    for (const d of existsSync(DIR) ? readdirSync(DIR) : []) expect(readdirSync(join(DIR, d)).sort(), d).toEqual(manifest[d]?.photos.map(p => `${p.year}.webp`));
    const files = Object.values(manifest).flatMap(m => m.photos.map(p => photoKey(p.file)));
    const twice = files.filter((f, i) => files.indexOf(f) !== i);
    expect(twice).toEqual([]);
  });
  it('the bundled index is the manifest, dates only', () => {
    expect(index).toEqual(Object.fromEntries(Object.entries(manifest).map(([id, m]) => [id, m.photos.map(p => Number(p.date.slice(0, 7).replace('-', '')) * (p.nc ? -1 : 1))])));
  });
});

describe('whose photo a file is', () => {
  const man = (id: string, name: string, ...categories: string[]): Person => ({ id, names: fullNames([name]), categories });
  const steyn = man('dale-steyn', 'Dale Steyn', 'Dale Steyn'), dhoni = man('ms-dhoni', 'M. S. Dhoni', 'Mahendra Singh Dhoni');
  const rohit = man('rohit-sharma', 'Rohit Sharma', 'Rohit Sharma'), rohit2 = man('rohit-sharma-2', 'Rohit Sharma'), kaushik = man('shivil-kaushik', 'Shivil Kaushik');
  const all = [steyn, dhoni, rohit, rohit2, kaushik];
  const f = (title: string, description = '', ...categories: string[]) => whose({ title: `File:${title}`, description, categories }, all);

  it('his Commons category, or his name with cricket around it', () => {
    expect(f('IMG 2210.jpg', '', 'Dale Steyn')).toEqual({ id: 'dale-steyn', by: 'category' });
    expect(f('Shivil Kaushik bowling for Gujarat Lions.jpg')).toEqual({ id: 'shivil-kaushik', by: 'name' });
    expect(f('DSC_1.jpg', 'Shivil Kaushik at the nets before the T20')).toEqual({ id: 'shivil-kaushik', by: 'name' });
    expect(f('MSDhoni2011.jpg', 'at the MCG')).toEqual({ id: 'ms-dhoni', by: 'name' });
    expect(f('IMG 7.jpg', 'Bowling at the nets', 'Shivil Kaushik')).toEqual({ id: 'shivil-kaushik', by: 'name' }); // a category by his name that Wikidata doesn't know
    expect(typeof f('IMG 7.jpg', 'Reading the news', 'Shivil Kaushik')).toBe('string');
    expect(typeof f('Shivil Kaushik at a wedding.jpg')).toBe('string');
    expect(typeof f('Kaushik bowling in the IPL.jpg')).toBe('string');
  });
  it("never one that could be somebody else's", () => {
    expect(typeof f('Dale Steyn and MS Dhoni.jpg', 'cricket', 'Dale Steyn', 'Mahendra Singh Dhoni')).toBe('string');
    expect(typeof f('Final 2013.jpg', 'cricket', 'Dale Steyn', 'Mahendra Singh Dhoni')).toBe('string');
    expect(typeof f('Rohit Sharma batting in the IPL.jpg')).toBe('string'); // two players of that name
    expect(f('Rohit Sharma batting in the IPL.jpg', '', 'Rohit Sharma')).toEqual({ id: 'rohit-sharma', by: 'category' });
    expect(typeof f('Shivil Kaushik.jpg', 'cricket', 'Dale Steyn')).toBe('string');
    expect(typeof f('MS Dhoni wax statue.jpg', 'cricket', 'Mahendra Singh Dhoni')).toBe('string');
    expect(typeof f('AI-generated Dale Steyn.jpg', '', 'Dale Steyn')).toBe('string');
  });
  it('a namesake is not him, and a caption that only mentions him is not his photo', () => {
    const f2 = (title: string, description = '', ...categories: string[]) => whose({ title: `File:${title}`, description, categories }, [man('brandon-king', 'Brandon King'), man('ali-khan', 'Ali Khan'), man('jason-smith', 'Jason Smith'), man('mitchell-starc', 'Mitchell Starc'), steyn]);
    expect(typeof f2('USMC-061002-M-2740R-009.jpg', 'Lance Cpl. Brandon King, a rifleman with 2nd Marine Regiment')).toBe('string');
    expect(typeof f2('Iftikhar Ali Khan Pataudi 1931.jpg', 'Iftikhar Ali (1910 - 1952), who set a record for the annual cricket match against Cambridge')).toBe('string');
    expect(typeof f2('Luke Babbitt.jpg', 'Heat at Wizards', 'Jason Smith', '2016–17 Miami Heat season')).toBe('string');
    expect(typeof f2('Jermaine Blackwood batting at Perth Stadium.jpg', 'The West Indian batsman Jermaine Blackwood batting in the First Test, facing the bowling of the tall Mitchell Starc')).toBe('string');
    expect(f2('Starc 01.jpg', 'Bowling in the First Test: Mitchell Starc')).toEqual({ id: 'mitchell-starc', by: 'name' });
    expect(f2('IMG 1.jpg', 'Australian cricketer Mitchell Starc during the Ashes')).toEqual({ id: 'mitchell-starc', by: 'name' });
    expect(whose({ title: 'File:Mithun manhas.jpg', description: '', categories: [] }, [{ ...man('mithun-manhas', 'Mithun Manhas'), image: 'Mithun_manhas.jpg' }, steyn])).toEqual({ id: 'mithun-manhas', by: 'item' }); // his Wikidata item's picture
    expect(typeof f2('Dale Steyn and Paul Harris.jpg', 'cricket', 'Dale Steyn')).toBe('string'); // which of them?
    expect(typeof f2('Morne Morkel and Dale Steyn (Morkel cropped).jpg', 'cricket', 'Dale Steyn')).toBe('string'); // a crop of the other one
    expect(whose({ title: 'File:DSC 0042', description: 'cricket, india, bangalore, nets, practice, stadium, evening, fast bowler, mitchell starc', categories: [], tags: true }, [man('mitchell-starc', 'Mitchell Starc')])).toEqual({ id: 'mitchell-starc', by: 'name' });
    expect(whose({ title: 'File:Fast bowler at the nets', description: 'cricket, mitchellstarc, scg', categories: [], tags: true }, [man('mitchell-starc', 'Mitchell Starc')])).toEqual({ id: 'mitchell-starc', by: 'name' });
    expect(dateIn('Him (late 2010s)')).toBeNull();
    expect(typeof f2('Dale Steyn and Harris.jpg', 'cricket', 'Dale Steyn')).toBe('string');
    expect(typeof f2('Dale Steyn With Paul Harris.jpg', 'cricket', 'Dale Steyn')).toBe('string');
    expect(f2('Dale Steyn and Paul Harris (Steyn cropped).jpg', 'cricket', 'Dale Steyn')).toEqual({ id: 'dale-steyn', by: 'category' });
    expect(f2('Dale Steyn with the Deccan Chargers.jpg', '', 'Dale Steyn')).toEqual({ id: 'dale-steyn', by: 'category' });
  });
  it("Commons' own statement of who is in it", () => {
    const two = [{ ...man('stuart-broad', 'Stuart Broad'), qid: 'Q1' }, { ...man('owais-shah', 'Owais Shah'), qid: 'Q2' }];
    const g = (depicts: string[], title = 'DSC 1') => whose({ title: `File:${title}.jpg`, description: '', categories: [], depicts }, two);
    expect(g(['Q1'])).toEqual({ id: 'stuart-broad', by: 'item' });
    expect(typeof g(['Q1', 'Q2'])).toBe('string');
    expect(typeof g(['Q1'], 'Owais Shah batting')).toBe('string');
    // another player of his name, or one named beside him, doesn't undo what his category says
    const rohits = [{ ...man('rohit-sharma', 'Rohit Sharma'), qid: 'Q3', categories: ['Rohit Sharma'] }, man('rohit-sharma-2', 'Rohit Sharma'), man('mitchell-starc', 'Mitchell Starc')];
    for (const depicts of [['Q3'], ['Q3', 'Q9'], undefined]) expect(whose({ title: 'File:Rohit Sharma in 2012.jpg', description: '', categories: ['Rohit Sharma'], depicts }, rohits)).toEqual({ id: 'rohit-sharma', by: 'category' });
  });
  it('a player with no Wikidata match: the only cricketer of his name and country', () => {
    const all = new Map([
      ['stuart broad', [{ qid: 'Q1', name: 'Stuart Broad', country: 'United Kingdom', born: '1986-06-24' }]],
      ['ravi kumar', [{ qid: 'Q2', name: 'Ravi Kumar', country: 'India', born: '1990-01-01' }, { qid: 'Q3', name: 'Ravi Kumar', country: 'India', born: '2003-01-01' }]],
      ['ajay singh', [{ qid: 'Q4', name: 'Ajay Singh', country: 'India', born: '1931-01-01' }]],
      ['usman khan', [{ qid: 'Q5', name: 'Usman Khan', country: 'Pakistan', born: '1995-01-01', espn: '9' }]],
    ]);
    const f = (name: string, country: string, linked = false, seasons: [number, number] = [2015, 2020]) => itemFor({ names: [plain(name)], country, linked, seasons }, all)?.qid;
    expect(f('Stuart Broad', 'England')).toBe('Q1');
    expect(f('Ravi Kumar', 'India')).toBeUndefined(); // two of them
    expect(itemFor({ names: ['x y'], country: 'India', linked: false, seasons: [2015, 2015] }, new Map([['x y', [{ qid: 'Q6', name: 'X Y', country: 'Canada; India', born: '1990-01-01' }]]]))?.qid).toBe('Q6');
    expect(f('Ajay Singh', 'India')).toBeUndefined(); // too old
    expect(f('Usman Khan', 'India')).toBeUndefined(); // another country's
    expect(f('Usman Khan', '?')).toBeUndefined(); // we don't know his country
    expect(f('Stuart Broad', 'England', false, [2030, 2030])).toBeUndefined(); // too old by then: a namesake
    expect(f('Usman Khan', 'Pakistan')).toBe('Q5');
    expect(f('Usman Khan', 'Pakistan', true)).toBeUndefined(); // his Cricinfo id is another man's
  });
  it('licences: NC only where it is marked', () => {
    for (const l of ['CC0', 'CC BY 2.0', 'CC BY-SA 4.0', 'Public domain', 'GODL-India']) expect(l).toMatch(FREE);
    for (const l of ['CC BY-NC 2.0', 'CC BY-NC-SA 2.0', 'CC BY-ND 2.0', 'All rights reserved']) expect(l).not.toMatch(FREE);
    expect('CC BY-NC-SA 2.0').toMatch(NON_COMMERCIAL);
    expect('CC BY-NC-ND 2.0').not.toMatch(NON_COMMERCIAL);
  });
  it('a crop and its original are one photo', () => {
    expect(photoKey('File:Dale Steyn (cropped).jpg')).toBe(photoKey('File:Dale Steyn.jpg'));
    expect(photoKey('File:Praveen-Kumar.jpg')).not.toBe(photoKey('File:Praveen Kumar.jpg')); // two men
    expect(photoKey('File:Dale Steyn 2.jpg')).not.toBe(photoKey('File:Dale Steyn.jpg'));
    expect(plain('M. S. Dhoni')).toBe('ms dhoni');
  });
});

describe('when it was taken', () => {
  it('reads dates as they are written', () => {
    expect(dateIn('2009-01-25 14:20:11')).toBe('2009-01-25');
    expect(dateIn('Taken on 3 June 2012, 10:31')).toBe('2012-06-03');
    expect(dateIn('April 5th, 2014')).toBe('2014-04-05');
    expect(dateIn('Chennai, May 2011')).toBe('2011-05');
    expect(dateIn('IPL 2010 final')).toBe('2010');
    expect(dateIn('IMG_20180407_1.jpg')).toBe('2018-04-07');
    expect(dateIn('Shirt 1999345')).toBeNull();
  });
  it('page date, then the text, then the upload as a guess', () => {
    const x = { title: 'File:A.jpg', description: '', uploaded: '2015-03-02T00:00:00Z' };
    expect(taken({ ...x, original: '2009-01-25' })).toEqual({ date: '2009-01-25' });
    expect(taken({ ...x, original: '2000-01-01', description: 'during the 2012 IPL' }, '1990-01-01')).toEqual({ date: '2012' }); // a camera with no clock set
    expect(taken({ ...x, original: '2019-01-01' })).toEqual({ date: '2015-03-02', guess: true }); // after the upload
    expect(taken({ ...x, title: 'File:Him at Royal Challengers.jpg', original: '2000-01-01' })).toEqual({ date: '2015-03-02', guess: true }); // before there was an IPL
    expect(taken(x)).toEqual({ date: '2015-03-02', guess: true });
  });
  it('spreads the years it keeps', () => {
    expect(spread([2008, 2009, 2010, 2011, 2018, 2020], 3)).toEqual([2008, 2011, 2020]);
    expect(spread([2008, 2009, 2014, 2020], 3)).toEqual([2008, 2014, 2020]);
    expect(spread([2012], 6)).toEqual([2012]);
  });
});

describe('which photo a player shows', () => {
  const dates = [200901, 201406, 201812, 202303];
  it('an auction: the last one before it, else the first after', () => {
    expect(pickPhoto(dates, 201801)).toBe(2014);
    expect(pickPhoto(dates, 201812)).toBe(2018);
    expect(pickPhoto(dates, 202612)).toBe(2023);
    expect(pickPhoto(dates, 200802)).toBe(2009);
    expect(pickPhoto([], 200802)).toBeNull();
  });
  it('a peak: one from those years, else the nearest', () => {
    expect(pickPhoto(dates, { from: 2013, to: 2015 })).toBe(2014);
    expect(pickPhoto(dates, { from: 2010, to: 2012 })).toBe(2009);
    expect(pickPhoto(dates, { from: 2020, to: 2022 })).toBe(2023);
  });
  it('the illustration follows the era', () => {
    expect([2008, 2012, 2013, 2017, 2018, 2022, 2023, 2027].map(eraOf)).toEqual(['polo', 'polo', 'raglan', 'raglan', 'panel', 'panel', 'fade', 'fade']);
  });
});

describe('the review page', () => {
  it('opens under next dev on this computer, or with the key', () => {
    expect(mayReview('localhost:3000', null, { NODE_ENV: 'development' })).toBe(true);
    expect(mayReview('dugout.example', null, { NODE_ENV: 'development' })).toBe(false);
    expect(mayReview('localhost', null, { NODE_ENV: 'production' })).toBe(false); // the Host header is the visitor's to choose
    expect(mayReview('dugout.example', '', { NODE_ENV: 'production' })).toBe(false);
    expect(mayReview('dugout.example', 'wrong', { NODE_ENV: 'production', PHOTO_REVIEW_KEY: 'right' })).toBe(false);
    expect(mayReview('dugout.example', 'right', { NODE_ENV: 'production', PHOTO_REVIEW_KEY: 'right' })).toBe(true);
  });
});

describe('adding a photo we were given', () => {
  const now = new Date('2026-12-30T10:00:00Z');
  const picture = async (w = 600, h = 750, hue = 30) => `data:image/jpeg;base64,${(await sharp({ create: { width: w, height: h, channels: 3, background: { r: hue, g: 90, b: 60 } } }).jpeg().toBuffer()).toString('base64')}`;
  const form = async (over: Record<string, unknown> = {}) => ({ id: 'a-b', date: '2018-04', artist: 'Ravi', how: 'Email, 3 December 2026', sure: true, image: await picture(), ...over });
  const checkout = () => {
    const root = mkdtempSync(join(tmpdir(), 'photos-'));
    for (const d of ['data/seasons/2018', 'data/photos', 'public/players']) mkdirSync(join(root, d), { recursive: true });
    writeFileSync(join(root, 'data/seasons/2018/pool.json'), JSON.stringify([{ id: 'a-b', name: 'A B', country: 'India' }]));
    writeFileSync(join(root, 'data/seasons/2018/teams.json'), JSON.stringify([{ retained: [{ id: 'c-d', name: 'C D', overseas: true }] }]));
    return root;
  };
  const read = (root: string, f: string) => JSON.parse(readFileSync(join(root, 'data/photos', f), 'utf8'));

  it('saves the card, its credit, its date and the permission', async () => {
    const root = checkout();
    try {
      const p = await addPhoto(root, readForm(await form({ nc: true }), now), now);
      expect(p).toMatchObject({ year: 2018, date: '2018-04', nc: true, artist: 'Ravi', license: PERMISSION, by: 'own' });
      const file = join(root, 'public/players/a-b/2018.webp'), meta = await sharp(readFileSync(file)).metadata();
      expect([meta.width, meta.height, meta.format]).toEqual([300, 375, 'webp']);
      expect(statSync(file).size).toBeLessThanOrEqual(25_000);
      expect(read(root, 'index.json')).toEqual({ 'a-b': [-201804] });
      expect(read(root, 'manifest.json')['a-b'].photos).toEqual([p]);
      expect(read(root, 'permissions.json')).toEqual({ [p.file]: { from: 'Ravi', how: 'Email, 3 December 2026', added: '2026-12-30' } });
      // one photo a year: a second needs a say-so, and takes the first one's permission with it
      const next = await form({ image: await picture(600, 750, 200) });
      await expect(addPhoto(root, readForm(next, now), now)).rejects.toThrow('already has a 2018 photo');
      const q = await addPhoto(root, readForm({ ...next, replace: true }, now), now);
      expect(Object.keys(read(root, 'permissions.json'))).toEqual([q.file]);
      // two at once both land; the same picture can't be two players
      await expect(addPhoto(root, readForm({ ...next, id: 'c-d' }, now), now)).rejects.toThrow('already on a card');
      await Promise.all(['2012', '2014'].map(async (date, i) => addPhoto(root, readForm(await form({ id: 'c-d', date, image: await picture(600, 750, 60 + i * 50) }), now), now)));
      expect(read(root, 'index.json')).toEqual({ 'a-b': [201804], 'c-d': [2012, 2014] });
    } finally { rmSync(root, { recursive: true }); }
  });
  it('refuses what it should', async () => {
    const root = checkout();
    try {
      for (const over of [{ date: 'last year' }, { date: '2018-02-31' }, { date: '2027' }, { artist: ' ' }, { how: '' }, { sure: false }, { source: 'javascript:alert(1)' }, { image: 'data:text/html;base64,aGk=' }]) {
        const f = await form(over);
        expect(() => readForm(f, now), JSON.stringify(over).slice(0, 60)).toThrow();
      }
      for (const over of [{ id: '../../x' }, { image: await picture(80, 100) }, { image: await picture(600, 600) }, { image: `data:image/png;base64,${Buffer.from('not a picture').toString('base64')}` }])
        await expect(addPhoto(root, readForm(await form(over), now), now)).rejects.toThrow();
      expect(readdirSync(join(root, 'public/players'))).toEqual([]);
      expect(existsSync(join(root, 'data/photos/manifest.json'))).toBe(false);
      expect(readForm(await form({ mine: true, how: '' }), now).how).toBeTruthy();
    } finally { rmSync(root, { recursive: true }); }
  });
});
