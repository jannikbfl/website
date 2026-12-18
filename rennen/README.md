# Daily Circuit – tägliches 3D-Rennspiel

Erreichbar unter **https://biefel.de/rennen/**. Jeden Tag (UTC) entsteht aus dem Datum eine neue Strecke –
für alle Spieler weltweit identisch. Eine Runde auf Zeit, Tages-Bestenliste. (Die Rundenzahl steht als
`RACE_LAPS` in `src/config.js`; die Bestenliste vergleicht nur Zeiten mit gleicher Rundenzahl.)

- Kein Build-Schritt, keine npm-Abhängigkeiten: reines ES-Modul-JavaScript, direkt von GitHub Pages ausgeliefert.
- three.js r187 liegt selbst gehostet unter `assets/vendor/three/` (per Import-Map eingebunden, kein CDN →
  keine IP-Übertragung an Dritte). Wer lieber ein CDN nutzt, ersetzt in `index.html` die Import-Map-Zeile.
- Alle Texturen, der Himmel, die Strecke, die Deko und das Auto entstehen zur Laufzeit im Code.
  Gesamtgröße des Spiels ≈ 0,8 MB (davon ≈ 730 KB three.js).

## Dateien

| Datei | Inhalt |
| --- | --- |
| `index.html` | Seite, HUD, Menüs, Import-Map |
| `src/main.js` | Spielablauf (Menü → Countdown → Rennen → Ziel), Runden-Logik, HUD, Minimap |
| `src/rng.js` | Mulberry32-PRNG, String-Hash, Datum (UTC) → Seed |
| `src/track.js` | Streckengenerator (Catmull-Rom), Prüfung auf Überschneidung & Mindestradius, Projektion aufs Band |
| `src/trackScene.js` | Fahrbahn, Curbs, Leitplanken, Start-/Zielbogen mit Ampel, Tribüne, Laternen |
| `src/environment.js` | Lichtstimmungen (Tag, Herbst, Sonnenuntergang, Nebel, Nacht), Himmel-Shader, Reflexionen, Bäume, Berge |
| `src/car.js` | Prozedurales Automodell (Klarlack-Material, Scheinwerfer-Spotlights) |
| `src/physics.js` | Arcade-Fahrphysik mit Drift + Abprallen an den Leitplanken |
| `src/effects.js` | Reifenspuren und Reifenrauch |
| `src/camera.js` | Verfolgerkamera (Damping, FOV nach Tempo), Motorhauben-Kamera, Orbit |
| `src/audio.js` | Motorsound, Quietschen, Aufprall, Countdown-Töne (Web Audio API) |
| `src/input.js` | Tastatur + Gamepad, kombiniert mit Touch |
| `src/touch.js` | Touch-Steuerung für Smartphones/Tablets |
| `src/leaderboard.js` | Bestenliste mit austauschbarem Adapter (localStorage / Supabase) |
| `src/config.js` | **Hier** wird die Online-Bestenliste aktiviert |

## Mobile Version

Auf Geräten mit Touchscreen erscheinen während der Fahrt Bedienelemente: links ◀ ▶ zum Lenken (der Finger
darf zwischen beiden gleiten), rechts GAS, BREMSE (gehalten = rückwärts) und DRIFT. In der Werkzeugleiste
oben gibt es zusätzlich ↺ (zurück auf die Strecke), ⏸ (Pause) und ⛶ (Vollbild, wo der Browser es erlaubt;
auf dem iPhone nicht). Im Menü lässt sich „Auto-Gas“ einschalten. Hoch- und Querformat funktionieren, im
Hochformat wird das Sichtfeld automatisch verbreitert.

Für eine flüssige Bildrate rendern Mobilgeräte mit höchstens 1,5-facher Pixeldichte, kleinerer
Schattenkarte und etwa halb so vielen Bäumen; bei dauerhaft < 50 FPS sinkt die Auflösung weiter.
Strecke und Lichtstimmung sind identisch zum Desktop – die Bestenliste bleibt also fair.

## Strecke & Fairness

- Seed = Hash von `biefel-daily-circuit:YYYY-MM-DD` (UTC) → Mulberry32. Gleiches Datum ⇒ gleiche Strecke,
  gleiche Lichtstimmung, gleiche Deko.
- Der Generator verwirft Layouts, deren Mittellinie enger als 30 m Radius wird (zu enge Kurven werden zuerst
  durch Glätten entschärft) oder bei denen sich zwei Streckenteile näher als 41 m kommen. Damit können sich
  weder die Fahrbahnen noch die Leitplanken überschneiden. Getestet für alle Tage eines Jahres: 1,1–1,65 km
  Länge, Generierung < 20 ms.
- Runden zählen nur, wenn zwei Kontrollpunkte (bei ⅓ und ⅔ der Strecke) in der richtigen Reihenfolge
  passiert wurden. Die Zeit wird auf den exakten Moment des Überfahrens der Linie interpoliert (Physik: 120 Hz).
- Übungsstrecken: Button „Übungsstrecke (Zufall)“ oder direkt `https://biefel.de/rennen/?seed=12345`.
  Übungszeiten landen nicht in der Bestenliste.

## Online-Bestenliste mit Supabase aktivieren

Ohne Konfiguration speichert das Spiel die Tageszeiten nur lokal im Browser (`localStorage`, Schlüssel
`dc-leaderboard:YYYY-MM-DD`). So wird daraus eine gemeinsame Bestenliste für alle Besucher:

1. Kostenloses Projekt auf <https://supabase.com> anlegen (Region am besten **Frankfurt / eu-central-1**).
2. Im **SQL Editor** dieses Skript ausführen:

```sql
-- Tabelle für die Tageszeiten
create table public.daily_circuit_times (
  id          bigint generated always as identity primary key,
  track_id    text        not null check (track_id ~ '^\d{4}-\d{2}-\d{2}$'),
  name        text        not null check (char_length(name) between 1 and 16),
  time_ms     integer     not null check (time_ms between 15000 and 3600000),
  best_lap_ms integer     not null check (best_lap_ms > 5000 and best_lap_ms <= time_ms),
  laps        smallint    not null default 1 check (laps = 1),  -- muss zu RACE_LAPS in config.js passen
  created_at  timestamptz not null default now()
);

create index daily_circuit_times_track_time
  on public.daily_circuit_times (track_id, time_ms);

-- Zugriff nur über Row Level Security
alter table public.daily_circuit_times enable row level security;
grant select, insert on public.daily_circuit_times to anon;

-- Jeder darf lesen
create policy "daily_circuit_read"
  on public.daily_circuit_times for select
  to anon
  using (true);

-- Eintragen nur für den heutigen Tag (UTC) – gestern ist als Puffer für Rennen über Mitternacht erlaubt
create policy "daily_circuit_insert_today"
  on public.daily_circuit_times for insert
  to anon
  with check (
    track_id in (
      to_char(now() at time zone 'utc', 'YYYY-MM-DD'),
      to_char((now() at time zone 'utc') - interval '1 day', 'YYYY-MM-DD')
    )
  );
-- Kein update/delete für anon: Einträge können nur im Supabase-Dashboard gelöscht werden.
```

3. Unter **Project Settings → API** die *Project URL* und den *anon public* (bzw. *publishable*) Key kopieren
   und in `rennen/src/config.js` eintragen:

```js
export const SUPABASE_URL = 'https://abcdefghijkl.supabase.co';
export const SUPABASE_ANON_KEY = 'eyJhbGciOi...';
```

4. Committen & pushen – fertig. Der Startbildschirm zeigt dann „Speicherort: Online (Supabase)“.
   Ist Supabase einmal nicht erreichbar, fällt das Spiel automatisch auf die lokale Liste zurück.

Hinweise:

- Der anon-Key ist für den Browser gedacht und darf öffentlich im Repo stehen; geschützt wird die Tabelle
  allein durch die Policies oben. Niemals den `service_role`-Key eintragen!
- Die Zeiten misst der Browser. Wer will, kann eine Fantasiezeit per Hand an die API schicken – die
  CHECK-Constraints filtern nur Unsinniges. Für ein Hobby-Projekt reicht das; auffällige Einträge lassen
  sich im Supabase-Table-Editor löschen.
- **Datenschutz:** Sobald Supabase aktiv ist, werden Nickname, Zeiten und (technisch bedingt) die IP-Adresse
  an Supabase übertragen. Dann in `datenschutz.html` einen Abschnitt zu Supabase (Auftragsverarbeitung,
  Serverstandort) ergänzen und die Rechtsgrundlage nennen.
- Ein anderes Backend (z. B. Firebase Firestore) braucht nur einen weiteren Adapter mit den Methoden
  `list(trackId, limit)` und `submit(trackId, entry)` in `src/leaderboard.js` – der Spiel-Code bleibt unverändert.

## Lokal testen

ES-Module funktionieren nicht über `file://`, daher einen beliebigen statischen Webserver im
**Repository-Hauptordner** starten (dort liegt auch `assets/vendor/three/`):

```bash
python3 -m http.server 8000
```

Dann <http://localhost:8000/rennen/> öffnen. Alternativen: `npx serve .` oder die VS-Code-Erweiterung
„Live Server“. Nützlich zum Testen:

- `http://localhost:8000/rennen/?seed=6` – Übungsstrecke Nr. 6 (Nacht), `?seed=3` Sonnenuntergang, `?seed=2` Nebel
- Browser-Konsole: `dailyCircuit.fastForward(400)` lässt einen Autopiloten das laufende Rennen im
  Zeitraffer zu Ende fahren (praktisch, um Zieleinlauf und Bestenliste zu prüfen).
- Lokale Bestenliste zurücksetzen: in den DevTools unter *Application → Local Storage* die Einträge
  `dc-leaderboard:*` löschen.
