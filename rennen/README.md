# Daily Circuit – tägliches 3D-Rennspiel

Erreichbar unter **https://biefel.de/rennen/**. Jeden Tag (UTC) entsteht aus dem Datum eine neue Strecke –
für alle Spieler weltweit identisch: eine Landschaft mit Hügeln, Tälern und einem Fluss, durch die eine Straße
von Start nach Ziel führt (kein Rundkurs). Wer will, verlässt die Straße – manchmal liegen Hügel, Deiche und
Uferkanten zufällig so, dass man mit Schwung über den Fluss springen und abkürzen kann. Tages-Bestenliste.

- Kein Build-Schritt, keine npm-Abhängigkeiten: reines ES-Modul-JavaScript, direkt von GitHub Pages ausgeliefert.
- three.js r187 liegt selbst gehostet unter `assets/vendor/three/` (per Import-Map eingebunden, kein CDN →
  keine IP-Übertragung an Dritte). Wer lieber ein CDN nutzt, ersetzt in `index.html` die Import-Map-Zeile.
- Alle Texturen, der Himmel, die Strecke, die Deko und das Auto entstehen zur Laufzeit im Code.
  Gesamtgröße des Spiels ≈ 0,8 MB (davon ≈ 730 KB three.js).

## Dateien

| Datei | Inhalt |
| --- | --- |
| `index.html` | Seite, HUD, Menüs, Import-Map |
| `src/main.js` | Spielablauf (Menü → Countdown → Rennen → Ziel), Ziellinie, Wasser-Reset, HUD, Minimap |
| `src/rng.js` | Mulberry32-PRNG, String-Hash, Datum (UTC) → Seed |
| `src/world.js` | Weltgenerator: Höhenfeld (Hügel/Täler), Fluss, Straßenführung mit Brücken, Auen, Deiche, Bäume/Felsen |
| `src/track.js` | Offene Catmull-Rom-Strecke mit Höhenprofil, Projektion aufs Band |
| `src/trackScene.js` | Fahrbahn, Curbs, Brücken mit Geländer, Start- und Zielbogen, Tribünen, Laternen |
| `src/environment.js` | Lichtstimmungen (Tag, Herbst, Sonnenuntergang, Nebel, Nacht), Himmel-Shader, Gelände, Wasser, Bäume, Felsen, Berge |
| `src/car.js` | Prozedurales Automodell (Klarlack-Material, Scheinwerfer-Spotlights) |
| `src/physics.js` | Arcade-Fahrphysik mit Drift, Hängen, Sprüngen/Landungen, Untergründen, Hindernissen, Brückengeländern |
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
Schattenkarte und gröberem Gelände-Mesh; bei dauerhaft < 50 FPS sinkt die Auflösung weiter.
Strecke, Hindernisse (Bäume, Felsen) und Physik sind identisch zum Desktop – die Bestenliste bleibt fair.

## Strecke & Fairness

- Seed = Hash von `biefel-daily-circuit:YYYY-MM-DD` (UTC) → Mulberry32. Gleiches Datum ⇒ gleiche Strecke,
  gleiche Lichtstimmung, gleiche Deko.
- Welt (1,8 × 1,8 km): Hügel aus Value-Noise, ein Fluss quer über die Karte mit Tal und unterschiedlich
  breiter, flacher Aue, dazu zufällige Hügel, Uferkuppen und Deichstücke. Die
  Straße läuft offen von einem Kartenrand zum anderen und quert den Fluss 1–3-mal über Brücken. Der Generator
  verwirft Layouts mit zu engen Kurven (< 30 m Radius), zu nahen Streckenteilen, Straßen längs am Ufer oder
  schrägen Flussquerungen. Das Höhenprofil der Straße ist geglättet (max. 7 % Steigung, Dämme vor Brücken),
  das Gelände wird darunter eingeebnet.
- Abkürzungen sind nicht eingeplant: Es gibt keine gebauten Schanzen. Ob irgendwo eine Uferkuppe oder ein
  Deich zufällig so liegt, dass man mit genug Tempo über den Fluss kommt und Zeit spart, entscheidet allein
  der Zufall (per Physik-Simulation gemessen: an etwa jedem vierten Tag). Zu kurz gesprungen → Wasser,
  Zurücksetzen an die letzte Straßenstelle (die Zeit läuft weiter). Gelingt es, zeigt das HUD „🚀 Abkürzung!“.
- Beim Auf- und Abfahren der Straße folgt das Auto der Geländeneigung; kleine Kanten lösen keinen Sprung
  mehr aus, nur echte Kuppen. Fast senkrechte Stufen wirken wie eine Wand.
- Abseits der Straße: Wiese bremst (≈ 110 km/h Spitze, weniger Grip), Bäume, Felsen, Laternen und Tribünen sind Hindernisse.
  Leitplanken gibt es nur noch als Geländer auf Brücken.
- Getestet für alle Tage eines Jahres: kein Fehlschlag, 1,6–2,5 km Strecke, bis 30 m Höhenunterschied,
  Generierung < 0,9 s.
- Die Zeit stoppt beim Überfahren der Ziellinie innerhalb des Zieltors, interpoliert auf den exakten Moment
  (Physik: 120 Hz).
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
  laps        smallint    not null default 1 check (laps = 1),  -- Altlast aus der Rundenkurs-Version, immer 1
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

- `http://localhost:8000/rennen/?seed=1` – Übungsstrecke Nr. 1: Nach etwa 1,35 km lässt sich eine Flussschleife
  per Sprung über das Ufer abkürzen (gut 3 s schneller).
- Browser-Konsole: `dailyCircuit.fastForward(400)` lässt einen Autopiloten das laufende Rennen im
  Zeitraffer zu Ende fahren (praktisch, um Zieleinlauf und Bestenliste zu prüfen).
- Lokale Bestenliste zurücksetzen: in den DevTools unter *Application → Local Storage* die Einträge
  `dc-lb2:*` löschen.
