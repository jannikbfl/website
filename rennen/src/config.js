// Konfiguration der globalen Bestenliste.
//
// Leer lassen => Bestenliste nur lokal im Browser (localStorage).
// Ausfüllen   => Zeiten werden zusätzlich bei Supabase gespeichert und für alle Besucher angezeigt.
// Anleitung (Tabelle + Policies): siehe rennen/README.md
//
// Der "anon"-Key ist für den Browser gedacht und darf öffentlich sein – die Sicherheit kommt
// ausschließlich aus den Row-Level-Security-Policies der Tabelle.

export const SUPABASE_URL = '';        // z. B. 'https://abcdefghijkl.supabase.co'
export const SUPABASE_ANON_KEY = '';   // "anon public" bzw. "publishable" Key aus Project Settings → API
export const SUPABASE_TABLE = 'daily_circuit_times';

export const RACE_LAPS = 1; // Anzahl Runden pro Rennen (bei 1 entfallen Rundenanzeige und Bestrunde)
