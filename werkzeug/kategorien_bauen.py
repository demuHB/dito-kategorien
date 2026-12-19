#!/usr/bin/env python3
"""
Baut die Kategorienliste für das Spiel.

- liest alle Dateien in werkzeug/roh/*.txt (eine Kategorie pro Zeile, # = Kommentar)
- entfernt exakte und sehr ähnliche Dubletten
- entfernt alles, was einer Kategorie aus werkzeug/sperrliste.txt zu ähnlich ist
- schreibt kategorien.js (wird von der Webseite geladen)

Aufruf:   python3 werkzeug/kategorien_bauen.py            (baut kategorien.js)
          python3 werkzeug/kategorien_bauen.py --bericht  (zeigt zusätzlich, was entfernt wurde)
"""
import glob
import json
import os
import re
import sys
import unicodedata

HIER = os.path.dirname(os.path.abspath(__file__))
WURZEL = os.path.dirname(HIER)

# Füllwörter, die für die Ähnlichkeit keine Rolle spielen
FUELL = set("""
dinge ding etwas das die der den dem des ein eine einen einer eines man sind ist
mit im in am an auf aus zu zum zur von vom und oder als wie was wo
die, sich nicht immer oft sehr gerne bekannte berühmte typische typisch
kommen auftreten gibt hat haben macht machen denen es einem einer welche wenn
""".split())


def norm(text):
    t = text.lower()
    t = unicodedata.normalize("NFKD", t)
    t = "".join(c for c in t if not unicodedata.combining(c))
    t = re.sub(r"[^a-z0-9 ]+", " ", t)
    return " ".join(t.split())


def stamm(wort):
    for endung in ("ungen", "innen", "chen", "ern", "en", "er", "es", "e", "n", "s"):
        if len(wort) > len(endung) + 3 and wort.endswith(endung):
            return wort[: -len(endung)]
    return wort


def kern(text):
    woerter = [w for w in norm(text).split() if w not in FUELL]
    return frozenset(stamm(w) for w in woerter)


def aehnlich(a, b):
    ka, kb = kern(a), kern(b)
    if not ka or not kb:
        return norm(a) == norm(b)
    if ka == kb:
        return True
    gemeinsam = len(ka & kb)
    # sehr ähnlich: fast alle Kernwörter gleich
    return gemeinsam / max(len(ka), len(kb)) >= 0.75 and gemeinsam >= 2


def lies(pfad):
    with open(pfad, encoding="utf-8") as f:
        for zeile in f:
            z = zeile.strip()
            if z and not z.startswith("#"):
                yield z


def main():
    bericht = "--bericht" in sys.argv
    sperre = list(lies(os.path.join(HIER, "sperrliste.txt")))
    roh = []
    for pfad in sorted(glob.glob(os.path.join(HIER, "roh", "*.txt"))):
        roh.extend(lies(pfad))

    behalten, dublette, gesperrt = [], [], []
    for k in roh:
        treffer = next((s for s in sperre if aehnlich(k, s)), None)
        if treffer:
            gesperrt.append((k, treffer))
            continue
        gleich = next((b for b in behalten if aehnlich(k, b)), None)
        if gleich:
            dublette.append((k, gleich))
            continue
        behalten.append(k)

    # Feste IDs: aus dem Text abgeleitet, damit gespeicherte Spielstände
    # auch nach dem Ergänzen oder Entfernen von Kategorien gültig bleiben.
    eintraege = []
    gesehen = set()
    for k in behalten:
        kid = norm(k).replace(" ", "-")[:60]
        basis, n = kid, 2
        while kid in gesehen:
            kid, n = f"{basis}-{n}", n + 1
        gesehen.add(kid)
        eintraege.append({"id": kid, "text": k})

    ziel = os.path.join(WURZEL, "kategorien.js")
    with open(ziel, "w", encoding="utf-8") as f:
        f.write("// Automatisch erzeugt von werkzeug/kategorien_bauen.py – nicht von Hand bearbeiten.\n")
        f.write("// Neue Kategorien: in werkzeug/roh/*.txt eintragen und das Skript erneut starten.\n")
        f.write("window.KATEGORIEN = ")
        json.dump(eintraege, f, ensure_ascii=False, indent=0)
        f.write(";\n")

    print(f"Rohliste: {len(roh)}  |  entfernt (Original/Sperrliste): {len(gesperrt)}  |  "
          f"entfernt (Dubletten): {len(dublette)}  |  im Spiel: {len(behalten)}")
    if bericht:
        print("\n--- wegen Sperrliste entfernt ---")
        for k, s in gesperrt:
            print(f"  {k}   ≈   {s}")
        print("\n--- als Dublette entfernt ---")
        for k, s in dublette:
            print(f"  {k}   ≈   {s}")


if __name__ == "__main__":
    main()
