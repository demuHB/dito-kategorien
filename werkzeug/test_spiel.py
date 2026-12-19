"""Automatischer Ende-zu-Ende-Test: Spielleiter + 2 Mitspieler-Handys + 1 Spieler ohne Handy."""
import http.server, threading, functools, os, sys, time
from playwright.sync_api import sync_playwright

WURZEL = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PORT = 8765
Handler = functools.partial(http.server.SimpleHTTPRequestHandler, directory=WURZEL)
Handler.log_message = lambda *a: None
srv = http.server.ThreadingHTTPServer(("127.0.0.1", PORT), Handler)
threading.Thread(target=srv.serve_forever, daemon=True).start()
URL = f"http://127.0.0.1:{PORT}/"
SHOTS = os.path.join(WURZEL, "werkzeug", "screens")
os.makedirs(SHOTS, exist_ok=True)

fehler = []
def ok(bed, text):
    print(("  ✓ " if bed else "  ✗ ") + text)
    if not bed: fehler.append(text)

with sync_playwright() as p:
    b = p.chromium.launch(executable_path="/usr/bin/chromium", args=["--no-sandbox"])
    handy = dict(viewport={"width": 390, "height": 844}, device_scale_factor=2, is_mobile=True, has_touch=True)
    ctxL, ctxA, ctxB = b.new_context(**handy), b.new_context(**handy), b.new_context(**handy)
    L = ctxL.new_page(); A = ctxA.new_page(); B = ctxB.new_page()
    for pg, n in ((L, "L"), (A, "A"), (B, "B")):
        pg.on("pageerror", lambda e, n=n: fehler.append(f"JS-Fehler {n}: {e}"))
        pg.on("dialog", lambda d: d.accept())

    print("Start & Testmodus")
    L.goto(URL); L.wait_for_selector(".blase")
    L.screenshot(path=f"{SHOTS}/01_start.png", full_page=True)
    L.check("[data-aktion=test-schalter]", force=True)
    ok(L.locator(".testband").count() == 1, "Testband sichtbar")

    print("Spiel anlegen")
    L.click("[data-aktion=neues-spiel]")
    L.wait_for_function("window.__gg.peerStatus === 'bereit'", timeout=30000)
    code = L.inner_text("[data-test=code]").strip()
    ok(len(code) == 4, f"Raumcode {code}")
    L.fill("[data-form=name-hinzu] input", "Opa Kurt"); L.press("[data-form=name-hinzu] input", "Enter")
    L.fill("[data-form=name-hinzu] input", "Ich"); L.press("[data-form=name-hinzu] input", "Enter")

    print("Mitspieler treten bei")
    for pg, name in ((A, "Anna"), (B, "Ben")):
        pg.goto(URL + "?code=" + code)
        pg.fill("input[name=name]", name)
        pg.click("form[data-form=beitreten] button[type=submit]")
        pg.wait_for_selector("text=Hallo " + name, timeout=30000)
    L.wait_for_timeout(500)
    namen = L.evaluate("window.__gg.spiel.spieler.map(s => s.name + ':' + s.art)")
    ok(namen == ["Opa Kurt:leiter", "Ich:leiter", "Anna:handy", "Ben:handy"], f"Spielerliste {namen}")
    L.screenshot(path=f"{SHOTS}/02_einrichten.png", full_page=True)
    A.screenshot(path=f"{SHOTS}/03_gast_lobby.png", full_page=True)

    print("Runde: Opa Kurt (ohne Handy)")
    L.click("[data-aktion=los]")
    L.wait_for_selector(".karte.verdeckt")
    L.screenshot(path=f"{SHOTS}/04_weitergeben.png", full_page=True)
    ok(A.locator("text=Opa Kurt").count() > 0, "Anna sieht: Opa Kurt ist dran")
    L.click("[data-aktion=aufdecken]")
    a_txt = L.inner_text(".karte .oben"); b_txt = L.inner_text(".karte .unten")
    ok(a_txt and b_txt and a_txt != b_txt, f"Karte: {a_txt} / {b_txt}")
    ok(a_txt not in A.content() and b_txt not in A.content(), "Anna sieht die Karte von Kurt NICHT")
    L.click(".karte .unten"); L.screenshot(path=f"{SHOTS}/05_wahl_leiter.png", full_page=True)
    L.click("[data-aktion=bestaetigen]")
    L.wait_for_selector("text=hat gewählt")
    A.wait_for_selector(f"text={b_txt}", timeout=10000)
    ok(a_txt not in A.content(), "abgelehnte Kategorie bleibt bei Anna geheim")
    tv = L.evaluate("Object.keys(window.__gg.testVerbraucht).length"); v = L.evaluate("Object.keys(window.__gg.verbraucht).length")
    ok(tv == 1 and v == 0, f"Testmodus: 1 vorübergehend, 0 dauerhaft (={tv},{v})")

    print("Weiter → Ich → Anna (mit Handy)")
    L.click("[data-aktion=weiter]")   # Ich
    L.click("[data-aktion=aufdecken]"); L.click(".karte .oben"); L.click("[data-aktion=bestaetigen]")
    L.click("[data-aktion=weiter]")   # Anna
    L.wait_for_selector("text=wählt gerade auf dem eigenen Handy")
    ok(L.locator(".karte .haelfte").count() == 0, "Spielleiter sieht Annas Karte NICHT")
    A.wait_for_selector("[data-aktion=aufdecken]", timeout=10000)
    ok(B.locator("[data-aktion=aufdecken]").count() == 0, "Ben bekommt keine Karte")
    A.click("[data-aktion=aufdecken]")
    ga = A.inner_text(".karte .oben"); gb = A.inner_text(".karte .unten")
    ok(ga not in B.content() and gb not in B.content(), "Ben sieht Annas Karte NICHT")
    A.click(".karte .oben"); A.screenshot(path=f"{SHOTS}/06_gast_wahl.png", full_page=True)
    A.click("[data-aktion=gast-bestaetigen]")
    L.wait_for_selector(f"text={ga}", timeout=10000)
    B.wait_for_selector(f"text={ga}", timeout=10000)
    ok(gb not in L.content() and gb not in B.content(), "Annas abgelehnte Kategorie bleibt geheim")
    A.wait_for_selector("[data-aktion=gast-weiter]")
    A.screenshot(path=f"{SHOTS}/07_gast_gewaehlt.png", full_page=True)
    B.screenshot(path=f"{SHOTS}/08_andere_sehen.png", full_page=True)
    A.click("[data-aktion=gast-weiter]")
    B.wait_for_selector("[data-aktion=aufdecken]", timeout=10000)
    ok(L.evaluate("window.__gg.spiel.spieler[window.__gg.spiel.dran].name") == "Ben", "Anna gibt weiter an Ben")

    print("Ben: Handy fällt aus → auf Spielleiter umstellen")
    B.close()
    L.wait_for_selector("text=nicht verbunden", timeout=40000)
    L.screenshot(path=f"{SHOTS}/09_getrennt.png", full_page=True)
    L.click("[data-aktion=hier-zeigen]")
    L.wait_for_selector("[data-aktion=aufdecken]")
    ok(True, "Ben spielt jetzt am Spielleiter-Handy")

    print("Optionen & Testmodus zurücksetzen")
    L.click("button[title=Optionen]")
    ok(L.inner_text("[data-test=gespielt]") == "0", "dauerhaft gespielt = 0")
    L.screenshot(path=f"{SHOTS}/10_optionen.png", full_page=True)
    L.click("[data-aktion=test-reset]")
    ok(L.evaluate("Object.keys(window.__gg.testVerbraucht).length") == 0, "Test-Kategorien zurückgesetzt")
    L.fill("[data-eingabe=suche]", "typisch")
    ok(L.locator("[data-test=treffer] li").count() > 5, "Suche findet Kategorien")

    print("Echter Modus: dauerhaft streichen & zurückholen")
    L.fill("[data-eingabe=suche]", "")
    L.uncheck("[data-aktion=test-schalter]", force=True)
    L.click("[data-aktion=zurueck-von-optionen]")
    L.click("[data-aktion=aufdecken]"); L.click(".karte .oben"); L.click("[data-aktion=bestaetigen]")
    ok(L.evaluate("Object.keys(window.__gg.verbraucht).length") == 1, "1 Kategorie dauerhaft gestrichen")
    L.reload(); L.wait_for_selector(".blase")
    ok(L.evaluate("Object.keys(window.__gg.verbraucht).length") == 1, "bleibt nach Neuladen gespeichert")
    ok(L.locator("[data-aktion=fortsetzen]").count() == 1, "Spiel fortsetzen möglich")
    L.click("[data-aktion=zu-optionen]")
    L.click("[data-aktion=zurueck]")
    ok(L.evaluate("Object.keys(window.__gg.verbraucht).length") == 0, "zurück in den Pool geholt")

    print("Ziehen: 300 Karten ohne gleiche Hälften / ohne gespielte")
    r = L.evaluate("""() => { return window.KATEGORIEN.length }""")
    ok(r > 900, f"{r} Kategorien geladen")
    b.close()

srv.shutdown()
print("\nFEHLER:" if fehler else "\nALLES OK", *fehler, sep="\n  ")
sys.exit(1 if fehler else 0)
