import { describe, it, expect, vi, afterEach } from 'vitest';
import { identify, resolveCandidates, lookupErrorMessage } from '../src/lib/lookup.js';
import { parseTypedNdc } from '../src/lib/ndc.js';

const json = (body, status = 200) => ({ ok: status >= 200 && status < 300, status, json: async () => body });
const NDC = '0409-4902-34';
const fdaHit = { generic_name: 'Morphine Sulfate', brand_name: 'Morphine Sulfate', labeler_name: 'Hospira', dosage_form: 'INJECTION', active_ingredients: [{ strength: '4 mg/mL' }], packaging: [{ package_ndc: NDC, description: '10 CARTRIDGE in 1 CARTON' }] };

afterEach(() => vi.unstubAllGlobals());

describe('identify when the lookup cannot be made', () => {
  it('does not call an NDC unknown when neither database could be reached', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('Failed to fetch'); }));
    const r = await identify(NDC);
    expect(r.item).toBeUndefined();
    expect(r.unresolved).toBe('0409490234');
    expect(r.unreachable).toBe(true);
    expect(r.warnings.join(' ')).not.toMatch(/not in RxNorm/);
    expect(r.warnings.join(' ')).toMatch(/could not be reached|No connection/);
  });

  it('says the NDC is not listed when both databases answered without it', async () => {
    vi.stubGlobal('fetch', vi.fn(async (url) => (String(url).includes('rxnav') ? json({ ndcStatus: { status: 'UNKNOWN' } }) : json({}, 404))));
    const r = await identify(NDC);
    expect(r.unresolved).toBe('0409490234');
    expect(r.unreachable).toBeUndefined();
    expect(r.warnings.join(' ')).toMatch(/not in RxNorm/);
  });

  it('still finds the drug when one database is down', async () => {
    vi.stubGlobal('fetch', vi.fn(async (url) => { if (String(url).includes('rxnav')) throw new TypeError('Failed to fetch'); return json({ results: [fdaHit] }); }));
    const r = await identify(NDC);
    expect(r.item).toMatchObject({ ndc11: '00409490234', name: 'Morphine Sulfate', strength: '4 mg/mL' });
  });

  it('needs no network for a drug already on the device', async () => {
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);
    const known = { '00409490234': { ndc11: '00409490234', name: 'morphine' } };
    expect((await identify(NDC, known)).item.name).toBe('morphine');
    expect(fetch).not.toHaveBeenCalled();
  });

  it('resolveCandidates throws when nothing was found and a source failed', async () => {
    vi.stubGlobal('fetch', vi.fn(async (url) => { if (String(url).includes('fda.gov')) throw new TypeError('Failed to fetch'); return json({ ndcStatus: { status: 'UNKNOWN' } }); }));
    await expect(resolveCandidates(parseTypedNdc(NDC).candidates)).rejects.toThrow();
  });
});

describe('lookupErrorMessage', () => {
  it('puts a network failure and a timeout in plain words', () => {
    expect(lookupErrorMessage(new TypeError('Failed to fetch'))).toMatch(/could not be reached/);
    expect(lookupErrorMessage(Object.assign(new Error('x'), { name: 'TimeoutError' }))).toMatch(/in time/);
    expect(lookupErrorMessage(new Error('api.fda.gov answered 500'))).toBe('Lookup failed: api.fda.gov answered 500');
  });
});
