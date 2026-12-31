// The IPL's ten sides as the data sources name them.

export const TEAM_OF: Record<string, string> = {
  'Chennai Super Kings': 'CSK', 'Mumbai Indians': 'MI', 'Royal Challengers Bengaluru': 'RCB', 'Royal Challengers Bangalore': 'RCB',
  'Kolkata Knight Riders': 'KKR', 'Sunrisers Hyderabad': 'SRH', 'Rajasthan Royals': 'RR', 'Delhi Capitals': 'DC', 'Punjab Kings': 'PBKS',
  'Gujarat Titans': 'GT', 'Lucknow Super Giants': 'LSG',
};
export const TEAM_NAME: Record<string, string> = {
  CSK: 'Chennai', MI: 'Mumbai', RCB: 'Bengaluru', KKR: 'Kolkata', SRH: 'Hyderabad', RR: 'Rajasthan', DC: 'Delhi', PBKS: 'Punjab', GT: 'Gujarat', LSG: 'Lucknow',
};
/** The sides' colours, as elsewhere in the game (data/seasons/<year>/teams.json). */
export const TEAM_COLOR: Record<string, { primary: string; onPrimary: string }> = {
  CSK: { primary: '#f9cd05', onPrimary: '#231900' },
  DC: { primary: '#2f5be8', onPrimary: '#fff' },
  GT: { primary: '#a9bbd9', onPrimary: '#0f1a2e' },
  KKR: { primary: '#8150cc', onPrimary: '#fff' },
  LSG: { primary: '#22c3d0', onPrimary: '#002b30' },
  MI: { primary: '#4aa3ff', onPrimary: '#04203f' },
  PBKS: { primary: '#ff5a52', onPrimary: '#2a0003' },
  RR: { primary: '#ff3d9a', onPrimary: '#2b0016' },
  RCB: { primary: '#d8282f', onPrimary: '#fff' },
  SRH: { primary: '#ff7a1a', onPrimary: '#2a1200' },
};

/** A side's short name from whatever a source calls it ("Chennai Super Kings", "CSK", "Royal Challengers Bengaluru Inning 1"). */
export function teamId(raw: string): string | null {
  const s = raw.trim();
  if (TEAM_NAME[s.toUpperCase()]) return s.toUpperCase();
  for (const [name, id] of Object.entries(TEAM_OF)) if (s.toLowerCase().startsWith(name.toLowerCase())) return id;
  return null;
}
