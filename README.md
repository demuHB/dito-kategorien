# Gleich gedacht! – neue Kategorien für Dito-Abende

Inoffizielle Fan-Ergänzung zum Spiel *Dito!* (Spiel des Jahres 2026).
Rund 900 neue Kategorien, je zwei pro Karte. Wer dran ist, wählt eine aus.
Die gewählte Kategorie ist danach dauerhaft raus, die andere geht zurück in den Pool.

Nicht verbunden mit Game Factory oder Tabletoys Games.

## So wird gespielt

1. **Spielleiter** öffnet die Seite und tippt „Neues Spiel als Spielleiter“.
2. Spieler **ohne Handy**: Namen beim Spielleiter eintragen.
3. Spieler **mit Handy**: QR-Code scannen oder Seite öffnen → „Einem Spiel beitreten“ → Code + Name.
4. „Los geht's!“. Wer dran ist, sieht die Karte nur auf dem eigenen Handy,
   bzw. am Spielleiter-Handy verdeckt mit „Aufdecken“.
5. Hälfte antippen → „Diese Kategorie nehmen“ → laut vorlesen → „Weiter“.

Der Pool ist im Browser des **Spielleiters** gespeichert. Unter ⚙️ Optionen:
gespielte Kategorien einzeln oder alle zurückholen, Testmodus, suchen, Sicherung speichern/laden.

**Testmodus:** Gewählte Kategorien werden nur bis zum Schließen des Tabs ausgeblendet.
Zum Ausprobieren alleine: Im Testmodus „🧪 Mitspieler-Ansicht öffnen“ – jeder neue Tab ist ein eigener Mitspieler.

## Auf GitHub veröffentlichen (GitHub Pages)

1. Auf github.com ein neues **öffentliches** Repository anlegen, z. B. `gleich-gedacht`.
2. Alle Dateien aus diesem Ordner hochladen („Add file“ → „Upload files“; den Ordner `werkzeug` kann man mit hochladen, muss aber nicht).
3. Im Repository: **Settings → Pages → Branch: `main`, Ordner `/ (root)` → Save**.
4. Nach 1–2 Minuten ist die Seite unter `https://DEINNAME.github.io/gleich-gedacht/` erreichbar.

Die Verbindung zwischen den Handys läuft über den kostenlosen öffentlichen PeerJS-Vermittlungsdienst
(nur zum Herstellen der Verbindung). Der Spielleiter braucht Internet und muss die Seite offen haben.

## Kategorien ändern

- Kategorien stehen in `werkzeug/roh/*.txt` (eine pro Zeile).
- Original-Kategorien, die nicht vorkommen sollen: `werkzeug/sperrliste.txt`.
- Danach `python3 werkzeug/kategorien_bauen.py --bericht` → erzeugt `kategorien.js` neu.
- Gespielte Kategorien bleiben beim Ergänzen/Entfernen erhalten (feste IDs aus dem Text).
