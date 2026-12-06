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
- **Alte Zettel vom Foto einlesen** (📷): Foto aufnehmen → Texterkennung → in einer Tabelle neben dem Foto
  prüfen und korrigieren → als Spiel speichern
  - KI-Erkennung mit Claude (liest Handschrift gut; eigener API-Schlüssel von console.anthropic.com,
    ein paar Cent pro Foto, Foto geht dafür an Anthropic) oder kostenlos offline mit Tesseract (für Handschrift schwach)
    oder ganz ohne Erkennung neben dem Foto abtippen
  - unsicher gelesene Ziffern gelb markiert, Abgleich mit der Summenzeile auf dem Zettel, laufende Summen
    werden erkannt und umgerechnet, Spalten automatisch Spielern zugeordnet (auch Spitznamen), neue Spieler anlegbar
  - Zeilen einfügen/löschen, UNO-Sieger setzen (sonst automatisch: wer 0 Punkte hat), mehrere Tabellen pro Foto
  - angefangener Import wird als Entwurf gemerkt; das Originalfoto bleibt beim Spiel (Verlauf → „Originalfoto ansehen“)
  - jedes Spiel lässt sich später unter „Als Tabelle bearbeiten“ komplett korrigieren
- **Tatsächlich eingezahlt**: nach dem Abschließen eines Spiels (und jederzeit in der Spielansicht) pro Person
  eintragen, was wirklich in die Kasse kam – Schnellknöpfe zum Aufrunden auf 10 ct / 50 ct / 1 €, jeder Betrag
  einzeln änderbar. Kasse, Kassenbuch und Statistik rechnen dann mit dem eingezahlten Geld; beim Foto-Import
  werden auf dem Zettel notierte Euro-Beträge mit übernommen
- **Kasse** (🐷): Kontostand = UNO-Spiele (eingezahlt) + Monatsbeiträge + Einzahlungen − Ausgaben
  - **Monatsbeitrag** einrichten (gemeinsam oder pro Person) und Monat für Monat abhaken, Erinnerung bei offenen Monaten
  - **Geld entnehmen** mit Betrag, Datum, Zweck und Notiz; sonstige Einzahlungen genauso
  - **Kassenbuch** mit allen Buchungen und Kontostand nach jeder Buchung, filterbar; Eintrag antippen zum Ändern/Löschen
- **Statistik** über alle Spiele (oder pro Jahr): Urlaubskasse, Ehrentitel, Einzahlungen je Spieler,
  Entwicklung pro Spiel / kumuliert, Durchschnitte, UNO-Quote, Siege, bestes/schlechtestes Spiel
- Läuft **offline**, Daten bleiben auf dem Handy; Backup als JSON exportieren/importieren

## Auf dem Pixel installieren
Die App braucht eine HTTPS-Adresse (z. B. GitHub Pages). Seite in Chrome öffnen →
Menü ⋮ → **„Zum Startbildschirm hinzufügen“ / „App installieren“**.

> Die Daten liegen im Browser-Speicher des Handys. Ab und zu unter *Spieler → Backup exportieren*
> sichern – besonders vor einem Handywechsel. Das Backup enthält Spiele, Spieler und Kassenbuch,
> aber nicht die Fotos eingelesener Zettel und nicht den API-Schlüssel.

## Entwicklung
Reine HTML/CSS/JS-Dateien, kein Build nötig (`app.js` Kern, `ocr.js` Foto-Import, `kasse.js` Kasse).
Das Anthropic-SDK (esm.sh) und Tesseract.js (jsDelivr) werden erst bei Bedarf aus dem Netz geladen. Lokal testen mit einem beliebigen statischen Server,
z. B. `npx http-server .` – bei Änderungen in `sw.js` die `VERSION` hochzählen, damit Handys das Update laden.
