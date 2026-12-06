# 🃏 UNO Urlaubskasse

Kleine Handy-App (PWA) zum Mitschreiben von UNO-Punkten. Jeder Punkt kostet 1 Cent
(einstellbar), das Geld wandert in die Urlaubskasse.

## Funktionen
- **Spieler** mit Namen, Symbol und Farbe anlegen (archivieren statt löschen, wenn sie schon gespielt haben)
- **Spiel starten** (Standard: 30 Runden), Reihenfolge der Spieler = Eingabe-Reihenfolge
- **Runde eintragen**: Die App fragt Spieler für Spieler nach den Punkten (eigenes Tastenfeld,
  0 erlaubt, Schnelltasten +20/+50 zum Zusammenzählen, Knopf „UNO gemacht“ markiert den Rundensieger)
- Zwischenstand in Punkten **und Euro**, Rundentabelle (Runde antippen zum Korrigieren/Löschen), Verlaufsdiagramm
- Nach Runde 30 Siegerehrung mit Podest, danach landet das Spiel im **Verlauf**
- **Alte Spiele nachtragen**: nur Endstand (Punkte + Anzahl UNOs) oder Runde für Runde
- **Statistik** über alle Spiele (oder pro Jahr): Urlaubskasse, Ehrentitel, Einzahlungen je Spieler,
  Entwicklung pro Spiel / kumuliert, Durchschnitte, UNO-Quote, Siege, bestes/schlechtestes Spiel
- Läuft **offline**, Daten bleiben auf dem Handy; Backup als JSON exportieren/importieren

## Auf dem Pixel installieren
Die App braucht eine HTTPS-Adresse (z. B. GitHub Pages). Seite in Chrome öffnen →
Menü ⋮ → **„Zum Startbildschirm hinzufügen“ / „App installieren“**.

> Die Daten liegen im Browser-Speicher des Handys. Ab und zu unter *Spieler → Backup exportieren*
> sichern – besonders vor einem Handywechsel.

## Entwicklung
Reine HTML/CSS/JS-Dateien, kein Build nötig. Lokal testen mit einem beliebigen statischen Server,
z. B. `npx http-server .` – bei Änderungen in `sw.js` die `VERSION` hochzählen, damit Handys das Update laden.
