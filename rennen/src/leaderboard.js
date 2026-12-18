// Tägliche Bestenliste mit austauschbarem Speicher-Adapter.
//
// Ein Adapter ist ein Objekt mit:
//   name:     string                      – für Anzeige/Debug
//   online:   boolean                     – true, wenn die Liste für alle Besucher gilt
//   list(trackId, limit)   -> Promise<Entry[]>   (beliebige Reihenfolge erlaubt)
//   submit(trackId, entry) -> Promise<void>
// Entry: { name, timeMs, bestLapMs, laps, createdAt }
//
// Weitere Backends (z. B. Firebase Firestore) brauchen nur diese zwei Methoden –
// der Spiel-Code spricht ausschließlich mit der Klasse `Leaderboard` unten.
import { SUPABASE_URL, SUPABASE_ANON_KEY, SUPABASE_TABLE } from './config.js';

// v2: Strecke mit Gelände (Punkt-zu-Punkt) – Zeiten der alten Rundkurse sind nicht vergleichbar.
const LS_PREFIX = 'dc-lb2:';
const LEGACY_PREFIX = 'dc-leaderboard:';
const KEEP_DAYS = 45;

export function sanitizeName(raw) {
  return String(raw ?? '')
    .replace(/[\u0000-\u001f\u007f<>]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 16);
}

/** Standard: Speicherung im Browser, gruppiert nach Strecken-ID (YYYY-MM-DD). */
export class LocalStorageAdapter {
  constructor() {
    this.name = 'Lokal (dieser Browser)';
    this.online = false;
    this.prune();
  }

  read(trackId) {
    try { return JSON.parse(localStorage.getItem(LS_PREFIX + trackId)) || []; } catch { return []; }
  }

  async list(trackId, limit = 50) {
    return this.read(trackId).sort((a, b) => a.timeMs - b.timeMs).slice(0, limit);
  }

  async submit(trackId, entry) {
    const all = this.read(trackId);
    all.push(entry);
    all.sort((a, b) => a.timeMs - b.timeMs);
    localStorage.setItem(LS_PREFIX + trackId, JSON.stringify(all.slice(0, 100)));
  }

  /** Alte Tage aufräumen, damit der Speicher nicht wächst. */
  prune() {
    try {
      const cutoff = new Date(Date.now() - KEEP_DAYS * 864e5).toISOString().slice(0, 10);
      for (let i = localStorage.length - 1; i >= 0; i--) {
        const k = localStorage.key(i);
        if (k?.startsWith(LEGACY_PREFIX)) { localStorage.removeItem(k); continue; }
        if (k?.startsWith(LS_PREFIX) && /^\d{4}-\d{2}-\d{2}$/.test(k.slice(LS_PREFIX.length))
          && k.slice(LS_PREFIX.length) < cutoff) localStorage.removeItem(k);
      }
    } catch { /* Privatmodus o. Ä. */ }
  }
}

/** Online: Supabase REST (PostgREST). Aktiv, sobald URL + anon key in config.js stehen. */
export class SupabaseAdapter {
  constructor(url, anonKey, table) {
    this.name = 'Online (Supabase)';
    this.online = true;
    this.base = url.replace(/\/+$/, '') + '/rest/v1/' + encodeURIComponent(table);
    this.headers = { apikey: anonKey, Authorization: 'Bearer ' + anonKey, 'Content-Type': 'application/json' };
  }

  async list(trackId, limit = 50) {
    const q = new URLSearchParams({
      select: 'name,time_ms,best_lap_ms,laps,created_at',
      track_id: 'eq.' + trackId,
      order: 'time_ms.asc',
      limit: String(limit),
    });
    const res = await fetchWithTimeout(this.base + '?' + q, { headers: this.headers });
    if (!res.ok) throw new Error('Supabase list: HTTP ' + res.status);
    const rows = await res.json();
    return rows.map((r) => ({ name: r.name, timeMs: r.time_ms, bestLapMs: r.best_lap_ms, laps: r.laps, createdAt: r.created_at }));
  }

  async submit(trackId, entry) {
    const res = await fetchWithTimeout(this.base, {
      method: 'POST',
      headers: { ...this.headers, Prefer: 'return=minimal' },
      body: JSON.stringify({
        track_id: trackId, name: entry.name, time_ms: Math.round(entry.timeMs),
        best_lap_ms: Math.round(entry.bestLapMs), laps: entry.laps,
      }),
    });
    if (!res.ok) throw new Error('Supabase submit: HTTP ' + res.status + ' ' + (await res.text()).slice(0, 200));
  }
}

async function fetchWithTimeout(url, opts, ms = 8000) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), ms);
  try { return await fetch(url, { ...opts, signal: ctrl.signal }); } finally { clearTimeout(t); }
}

/** Fassade fürs Spiel: wählt den Adapter, fällt bei Netzwerkfehlern auf lokal zurück. */
export class Leaderboard {
  constructor(primary, local = new LocalStorageAdapter()) {
    this.primary = primary;
    this.local = local;
  }

  get online() { return this.primary.online; }
  get sourceName() { return this.primary.name; }

  /** Top-N des Tages, pro Name nur die beste Zeit. */
  async top(trackId, n = 10) {
    let rows, source = this.primary.name, error = null;
    try {
      rows = await this.primary.list(trackId, 100);
    } catch (e) {
      error = e;
      rows = await this.local.list(trackId, 100);
      source = this.local.name + ' – online nicht erreichbar';
    }
    const best = new Map();
    for (const r of rows) {
      if (r.laps != null && r.laps !== 1) continue; // alte Mehrrunden-Zeiten nicht vergleichen
      const key = r.name.toLowerCase();
      if (!best.has(key) || best.get(key).timeMs > r.timeMs) best.set(key, r);
    }
    const list = [...best.values()].sort((a, b) => a.timeMs - b.timeMs).slice(0, n);
    return { list, source, error };
  }

  /** Speichert eine Zeit. Lokal wird immer mitgeschrieben (eigene Historie). */
  async submit(trackId, { name, timeMs, bestLapMs, laps }) {
    const entry = { name: sanitizeName(name) || 'Anonym', timeMs, bestLapMs, laps, createdAt: new Date().toISOString() };
    let error = null;
    if (this.primary !== this.local) {
      try { await this.primary.submit(trackId, entry); } catch (e) { error = e; }
    }
    await this.local.submit(trackId, entry);
    return { entry, error };
  }
}

export function createLeaderboard() {
  const local = new LocalStorageAdapter();
  if (SUPABASE_URL && SUPABASE_ANON_KEY) {
    return new Leaderboard(new SupabaseAdapter(SUPABASE_URL, SUPABASE_ANON_KEY, SUPABASE_TABLE), local);
  }
  return new Leaderboard(local, local);
}
