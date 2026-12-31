// "Sign in with Google": the browser gets a signed ID token from Google, and this checks it with Google's public
// keys. Nothing in it is kept but a hash of the account's number, so no email, name or photo reaches the game.
// https://developers.google.com/identity/gsi/web/guides/verify-google-id-token

const KEYS = 'https://www.googleapis.com/oauth2/v3/certs';
const ISSUERS = ['accounts.google.com', 'https://accounts.google.com'];
/** Clocks differ a little between servers. */
const SLACK = 60;

type Jwk = JsonWebKey & { kid?: string };
type Fetch = (url: string) => Promise<Response>;
const part = <T>(s: string): T => JSON.parse(Buffer.from(s, 'base64url').toString('utf8')) as T;

export class Google {
  private keys: Jwk[] = [];
  private until = 0;
  private asked = 0;
  constructor(private client: string, private get: Fetch, private now: () => number = Date.now) {}

  /** Google changes its keys every few weeks and says how long each answer is good for. */
  private async key(kid: string): Promise<Jwk | undefined> {
    const now = this.now(), hit = () => this.keys.find(k => k.kid === kid);
    // a key nobody has heard of is looked up once a minute at most, however many bad tokens come in
    if (this.until <= now || (!hit() && now - this.asked > 60_000)) {
      this.asked = now;
      const r = await this.get(KEYS);
      if (!r.ok) throw new Error(`Google keys: ${r.status}`);
      this.keys = ((await r.json()) as { keys: Jwk[] }).keys;
      this.until = now + Math.max(60, Number(/max-age=(\d+)/.exec(r.headers.get('cache-control') ?? '')?.[1] ?? 3600)) * 1000;
    }
    return hit();
  }

  /** The Google account's number, or null for anything that isn't a fresh token of theirs for this site. */
  async sub(token: unknown): Promise<string | null> {
    if (typeof token !== 'string' || token.length > 4000) return null;
    const [h, p, s, more] = token.split('.');
    if (!h || !p || !s || more !== undefined) return null;
    let head: { alg?: string; kid?: string }, body: { iss?: string; aud?: string; sub?: string; exp?: number; nbf?: number };
    try { head = part(h); body = part(p); } catch { return null; }
    if (head?.alg !== 'RS256' || typeof head.kid !== 'string') return null;
    const now = this.now() / 1000;
    if (!ISSUERS.includes(String(body?.iss)) || !this.client || body.aud !== this.client) return null;
    if (typeof body.exp !== 'number' || body.exp < now - SLACK || (body.nbf ?? 0) > now + SLACK) return null;
    if (typeof body.sub !== 'string' || !/^\d{1,255}$/.test(body.sub)) return null;
    const jwk = await this.key(head.kid);
    if (!jwk || jwk.kty !== 'RSA') return null;
    const alg = { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' };
    const key = await crypto.subtle.importKey('jwk', { kty: 'RSA', n: jwk.n, e: jwk.e }, alg, false, ['verify']);
    return await crypto.subtle.verify(alg.name, key, Buffer.from(s, 'base64url'), Buffer.from(`${h}.${p}`)) ? body.sub : null;
  }
}
