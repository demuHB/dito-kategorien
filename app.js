/* DITO – neue Kategorien für Dito-Abende (Fan-Ergänzung)
 * Inoffizielle Fan-Ergänzung. Läuft komplett im Browser (z. B. auf GitHub Pages).
 *
 * Rollen:
 *  - Spielleiter: führt den Kategorien-Pool (dauerhaft im Browser gespeichert),
 *    verwaltet die Spieler und verteilt die Karten.
 *  - Mitspieler mit eigenem Handy: verbinden sich per Raumcode (WebRTC über PeerJS)
 *    und sehen ihre Karte nur auf dem eigenen Gerät.
 *  - Mitspieler ohne Handy: bekommen die Karte verdeckt auf dem Spielleiter-Handy.
 */
(function () {
  "use strict";

  // ---------- Grundlagen ----------
  const PEER_PREFIX = "gleich-gedacht-v1-";
  const CODE_ZEICHEN = "ABCDEFGHJKLMNPQRSTUVWXYZ";
  const PRO_PARTIE = 9; // 3 Runden × 3 Kategorien
  const SPEICHER = {
    verbraucht: "gg.verbraucht",
    einstellungen: "gg.einstellungen",
    spiel: "gg.spiel",
    testVerbraucht: "gg.testVerbraucht",
    gast: "gg.gast",
    geraet: "gg.geraet",
  };

  const KATS = (window.KATEGORIEN || []).slice();
  const KAT_TEXT = new Map(KATS.map((k) => [k.id, k.text]));
  const $app = document.getElementById("app");
  const $hinweis = document.getElementById("hinweis");

  function lade(key, ersatz, speicher = localStorage) {
    try {
      const v = speicher.getItem(key);
      return v ? JSON.parse(v) : ersatz;
    } catch (e) {
      return ersatz;
    }
  }
  function sichere(key, wert, speicher = localStorage) {
    try {
      speicher.setItem(key, JSON.stringify(wert));
    } catch (e) {
      zeigeHinweis("Speichern im Browser ist nicht möglich (privater Modus?).");
    }
  }
  function esc(s) {
    return String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  }
  function zufall(n) {
    const a = new Uint32Array(1);
    crypto.getRandomValues(a);
    return a[0] % n;
  }
  function neueId(len = 10) {
    let s = "";
    const z = "abcdefghijkmnpqrstuvwxyz23456789";
    for (let i = 0; i < len; i++) s += z[zufall(z.length)];
    return s;
  }
  function neuerCode() {
    let s = "";
    for (let i = 0; i < 4; i++) s += CODE_ZEICHEN[zufall(CODE_ZEICHEN.length)];
    return s;
  }
  function sauberName(n) {
    return String(n || "").replace(/\s+/g, " ").trim().slice(0, 24);
  }
  let hinweisTimer = null;
  function zeigeHinweis(text, ms = 2600) {
    $hinweis.textContent = text;
    $hinweis.hidden = false;
    clearTimeout(hinweisTimer);
    hinweisTimer = setTimeout(() => ($hinweis.hidden = true), ms);
  }
  // pro Browser-Tab eigene Kennung (übersteht Neuladen; mehrere Tabs = mehrere Testspieler)
  const geraetId = lade(SPEICHER.geraet, null, sessionStorage) || (() => {
    const g = neueId(12);
    sichere(SPEICHER.geraet, g, sessionStorage);
    return g;
  })();

  // ---------- Einstellungen & Pool ----------
  const einst = Object.assign({ test: false }, lade(SPEICHER.einstellungen, {}));
  function sichereEinst() { sichere(SPEICHER.einstellungen, einst); }

  // dauerhaft gespielte Kategorien: { id: { t: Zeitstempel, n: Name } }
  let verbraucht = lade(SPEICHER.verbraucht, {});
  // im Testmodus gewählte Kategorien (nur für diese Browser-Sitzung)
  let testVerbraucht = lade(SPEICHER.testVerbraucht, {}, sessionStorage);
  // zuletzt angezeigte, aber nicht gewählte Kategorien → möglichst nicht sofort wieder
  const zuletzt = [];

  function istVerbraucht(id) { return !!verbraucht[id] || (einst.test && !!testVerbraucht[id]); }
  function verfuegbar() { return KATS.filter((k) => !istVerbraucht(k.id)); }
  function anzahlEchtGespielt() { return KATS.filter((k) => verbraucht[k.id]).length; }

  function markiereGespielt(id, name) {
    const eintrag = { t: Date.now(), n: name };
    if (einst.test) {
      testVerbraucht[id] = eintrag;
      sichere(SPEICHER.testVerbraucht, testVerbraucht, sessionStorage);
    } else {
      verbraucht[id] = eintrag;
      sichere(SPEICHER.verbraucht, verbraucht);
    }
  }
  function zurueckholen(id) {
    delete verbraucht[id];
    sichere(SPEICHER.verbraucht, verbraucht);
  }
  function testZuruecksetzen() {
    testVerbraucht = {};
    sichere(SPEICHER.testVerbraucht, testVerbraucht, sessionStorage);
  }

  function zieheKarte(ausser = []) {
    const frei = verfuegbar().filter((k) => !ausser.includes(k.id));
    if (frei.length < 2) return null;
    // zuerst aus Kategorien ziehen, die gerade nicht erst angezeigt wurden
    const frisch = frei.filter((k) => !zuletzt.includes(k.id));
    const topf = frisch.length >= 2 ? frisch : frei;
    const i = zufall(topf.length);
    let j = zufall(topf.length - 1);
    if (j >= i) j++;
    return { a: topf[i].id, b: topf[j].id };
  }
  function merkeGezeigt(id) {
    if (!id) return;
    zuletzt.push(id);
    while (zuletzt.length > 120) zuletzt.shift();
  }

  // ---------- Zustand der Oberfläche ----------
  let ansicht = "start"; // start | einrichten | spiel | optionen | beitreten | gast
  let zurueckZu = "start";
  let ui = { aufgedeckt: false, markiert: null, suche: "", neuerName: "" };

  // ---------- Spielleiter ----------
  let spiel = lade(SPEICHER.spiel, null);
  let peer = null;
  let peerStatus = "aus"; // aus | verbinde | bereit | fehler
  const verbindungen = new Map(); // geraetId -> { conn, zuletzt }
  let wachHalten = null;

  function neuesSpiel() {
    const alt = lade(SPEICHER.spiel, null);
    spiel = {
      code: neuerCode(),
      spieler: (alt?.spieler || []).map((s) => ({ id: neueId(6), name: s.name, art: "leiter", geraet: null })),
      dran: -1,
      karte: null,
      phase: "lobby", // lobby | verdeckt | offen | gewaehlt
      gewaehlt: null,
      zaehler: 0,
      verlauf: [],
    };
    sichereSpiel();
  }
  function sichereSpiel() { if (spiel) sichere(SPEICHER.spiel, spiel); }
  function spielerVon(geraet) { return spiel?.spieler.find((s) => s.geraet === geraet) || null; }
  function istVerbunden(s) {
    if (!s || s.art !== "handy" || !s.geraet) return false;
    const v = verbindungen.get(s.geraet);
    return !!(v && v.conn && v.conn.open);
  }
  function dranSpieler() { return spiel && spiel.dran >= 0 ? spiel.spieler[spiel.dran] : null; }
  function naechsterIndex() {
    if (!spiel || !spiel.spieler.length) return -1;
    return (spiel.dran + 1) % spiel.spieler.length;
  }

  function starteNetz() {
    if (typeof Peer === "undefined") { peerStatus = "fehler"; return; }
    if (peer && !peer.destroyed) return;
    peerStatus = "verbinde";
    let versuche = 0;
    const versuch = () => {
      peer = new Peer(PEER_PREFIX + spiel.code, { debug: 0 });
      peer.on("open", () => { peerStatus = "bereit"; render(); });
      peer.on("connection", (conn) => nimmVerbindung(conn));
      peer.on("disconnected", () => {
        peerStatus = "verbinde"; render();
        setTimeout(() => { if (peer && !peer.destroyed) try { peer.reconnect(); } catch (e) {} }, 1500);
      });
      peer.on("error", (err) => {
        if (err.type === "unavailable-id" && versuche < 8) {
          // nach einem Neuladen ist der Code kurz noch belegt → erneut versuchen
          versuche++;
          try { peer.destroy(); } catch (e) {}
          setTimeout(versuch, 2500);
          return;
        }
        if (["network", "server-error", "socket-error", "socket-closed", "browser-incompatible"].includes(err.type)) {
          peerStatus = "fehler"; render();
        }
      });
    };
    versuch();
  }
  function stoppeNetz() {
    verbindungen.forEach((v) => { try { v.conn.close(); } catch (e) {} });
    verbindungen.clear();
    if (peer) { try { peer.destroy(); } catch (e) {} }
    peer = null;
    peerStatus = "aus";
  }

  function nimmVerbindung(conn) {
    conn.on("data", (d) => verarbeiteGastNachricht(conn, d));
    conn.on("close", () => {
      for (const [g, v] of verbindungen) if (v.conn === conn) verbindungen.delete(g);
      render();
    });
    conn.on("error", () => {});
  }

  function verarbeiteGastNachricht(conn, d) {
    if (!d || typeof d !== "object" || !spiel) return;
    const g = String(d.geraet || "").slice(0, 20);
    if (!g) return;
    const v = verbindungen.get(g);
    if (v) v.zuletzt = Date.now();

    if (d.typ === "hallo") {
      const name = sauberName(d.name);
      if (!name) return;
      const alt = verbindungen.get(g);
      if (alt && alt.conn !== conn) { try { alt.conn.close(); } catch (e) {} }
      verbindungen.set(g, { conn, zuletzt: Date.now() });

      let s = spielerVon(g);
      if (!s) {
        // gleichen Namen übernehmen, falls er nicht schon mit einem anderen Handy verbunden ist
        s = spiel.spieler.find((x) => x.name.toLowerCase() === name.toLowerCase() && !istVerbunden(x));
        if (s) {
          if (s.geraet && s.geraet !== g) verbindungen.delete(s.geraet);
          s.geraet = g;
        }
      }
      if (!s) {
        let n = name, i = 2;
        while (spiel.spieler.some((x) => x.name.toLowerCase() === n.toLowerCase())) n = `${name} ${i++}`;
        s = { id: neueId(6), name: n, art: "handy", geraet: g };
        spiel.spieler.push(s);
        zeigeHinweis(`${n} ist beigetreten 📱`);
      }
      s.art = "handy";
      sichereSpiel();
      sendeAlle();
      render();
      return;
    }

    const s = spielerVon(g);
    if (!s) return;
    if (d.typ === "wahl" && (d.seite === "a" || d.seite === "b")) {
      if (dranSpieler() === s && spiel.karte && spiel.phase !== "gewaehlt") waehle(d.seite);
    } else if (d.typ === "weiter") {
      if (dranSpieler() === s && spiel.phase === "gewaehlt") weiter();
    } else if (d.typ === "tschuess") {
      s.geraet = null;
      s.art = "leiter";
      verbindungen.delete(g);
      sichereSpiel();
      sendeAlle();
      render();
    }
  }

  function zustandFuer(s) {
    const dran = dranSpieler();
    const ichDran = dran && dran === s;
    const nIdx = naechsterIndex();
    return {
      typ: "zustand",
      test: einst.test,
      phase: spiel.phase === "lobby" ? "lobby" : "spiel",
      ichName: s.name,
      ichDran: !!ichDran,
      ichArt: s.art,
      dranName: dran ? dran.name : null,
      naechsterName: nIdx >= 0 ? spiel.spieler[nIdx].name : null,
      karte: ichDran && spiel.karte && spiel.phase !== "gewaehlt" && s.art === "handy"
        ? { a: KAT_TEXT.get(spiel.karte.a), b: KAT_TEXT.get(spiel.karte.b) } : null,
      gewaehlt: spiel.gewaehlt ? KAT_TEXT.get(spiel.gewaehlt) : null,
      zaehler: spiel.zaehler,
      leer: spiel.phase !== "lobby" && !spiel.karte && !spiel.gewaehlt,
      spieler: spiel.spieler.map((x) => ({ name: x.name, handy: x.art === "handy", dran: x === dran })),
    };
  }
  function sendeAlle() {
    if (!spiel) return;
    for (const s of spiel.spieler) {
      if (!s.geraet) continue;
      const v = verbindungen.get(s.geraet);
      if (v && v.conn.open) { try { v.conn.send(zustandFuer(s)); } catch (e) {} }
    }
  }
  // Lebenszeichen, damit Mitspieler merken, wenn die Verbindung weg ist
  setInterval(() => {
    if (!spiel || !peer) return;
    let geaendert = false;
    for (const [g, v] of verbindungen) {
      if (!v.conn.open || Date.now() - v.zuletzt > 20000) {
        try { v.conn.close(); } catch (e) {}
        verbindungen.delete(g);
        geaendert = true;
      } else {
        try { v.conn.send({ typ: "ping" }); } catch (e) {}
      }
    }
    if (geaendert) render();
  }, 5000);

  function setzeDran(i) {
    if (!spiel || i < 0 || i >= spiel.spieler.length) return;
    // nicht gewählte Karte geht komplett zurück in den Pool
    if (spiel.karte && spiel.phase !== "gewaehlt") { merkeGezeigt(spiel.karte.a); merkeGezeigt(spiel.karte.b); }
    spiel.dran = i;
    spiel.karte = zieheKarte();
    spiel.gewaehlt = null;
    spiel.phase = "verdeckt";
    ui.aufgedeckt = false;
    ui.markiert = null;
    sichereSpiel();
    sendeAlle();
    render();
  }
  function waehle(seite) {
    if (!spiel?.karte) return;
    const id = spiel.karte[seite];
    const andere = seite === "a" ? spiel.karte.b : spiel.karte.a;
    const s = dranSpieler();
    markiereGespielt(id, s ? s.name : "");
    merkeGezeigt(andere); // zurück in den Pool, aber nicht sofort wieder
    spiel.gewaehlt = id;
    spiel.karte = null;
    spiel.phase = "gewaehlt";
    spiel.zaehler = spiel.zaehler >= PRO_PARTIE ? 1 : spiel.zaehler + 1;
    spiel.verlauf.push({ id, n: s ? s.name : "", t: Date.now(), test: einst.test });
    if (spiel.verlauf.length > 50) spiel.verlauf.shift();
    ui.aufgedeckt = false;
    ui.markiert = null;
    sichereSpiel();
    sendeAlle();
    render();
  }
  function weiter() { setzeDran(naechsterIndex()); }

  async function bildschirmAn() {
    try {
      if ("wakeLock" in navigator && !wachHalten) {
        wachHalten = await navigator.wakeLock.request("screen");
        wachHalten.addEventListener("release", () => (wachHalten = null));
      }
    } catch (e) {}
  }
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible" && (ansicht === "spiel" || ansicht === "einrichten" || ansicht === "gast")) bildschirmAn();
  });

  // ---------- Mitspieler (Gast) ----------
  let gast = null; // { code, name }
  let gastPeer = null, gastConn = null;
  let gastStatus = "aus"; // aus | verbinde | verbunden | fehler | weg
  let gastZustand = null;
  let gastLetztes = 0;
  let gastWiederTimer = null;

  function gastVerbinden() {
    if (!gast) return;
    gastStatus = "verbinde";
    render();
    if (typeof Peer === "undefined") { gastStatus = "fehler"; render(); return; }
    const verbindeMitLeiter = () => {
      if (gastConn) { try { gastConn.close(); } catch (e) {} }
      gastConn = gastPeer.connect(PEER_PREFIX + gast.code, { reliable: true, serialization: "json" });
      const timeout = setTimeout(() => {
        if (gastStatus !== "verbunden") { gastStatus = "weg"; render(); planeWiederverbindung(); }
      }, 12000);
      gastConn.on("open", () => {
        clearTimeout(timeout);
        gastStatus = "verbunden";
        gastLetztes = Date.now();
        gastConn.send({ typ: "hallo", geraet: geraetId, name: gast.name });
        render();
      });
      gastConn.on("data", (d) => {
        gastLetztes = Date.now();
        if (!d || typeof d !== "object") return;
        if (d.typ === "ping") { try { gastConn.send({ typ: "pong", geraet: geraetId }); } catch (e) {} return; }
        if (d.typ === "zustand") {
          const vorher = gastZustand;
          gastZustand = d;
          // andere Karte als vorher → wieder verdecken
          const alt = vorher?.karte ? vorher.karte.a + "|" + vorher.karte.b : "";
          const neu = d.karte ? d.karte.a + "|" + d.karte.b : "";
          if (alt !== neu) { ui.aufgedeckt = false; ui.markiert = null; }
          if (d.ichDran && !vorher?.ichDran && navigator.vibrate) navigator.vibrate([120, 60, 120]);
          render();
        }
      });
      gastConn.on("close", () => { gastStatus = "weg"; render(); planeWiederverbindung(); });
      gastConn.on("error", () => {});
    };
    if (gastPeer && !gastPeer.destroyed && gastPeer.open) { verbindeMitLeiter(); return; }
    if (gastPeer) { try { gastPeer.destroy(); } catch (e) {} }
    gastPeer = new Peer(undefined, { debug: 0 });
    gastPeer.on("open", verbindeMitLeiter);
    gastPeer.on("error", (err) => {
      if (err.type === "peer-unavailable") { gastStatus = "weg"; render(); planeWiederverbindung(); return; }
      if (["network", "server-error", "socket-error", "browser-incompatible"].includes(err.type)) {
        gastStatus = "fehler"; render(); planeWiederverbindung();
      }
    });
  }
  function planeWiederverbindung() {
    clearTimeout(gastWiederTimer);
    if (!gast) return;
    gastWiederTimer = setTimeout(() => { if (gast && gastStatus !== "verbunden") gastVerbinden(); }, 4000);
  }
  setInterval(() => {
    if (gast && gastStatus === "verbunden" && Date.now() - gastLetztes > 20000) {
      gastStatus = "weg";
      try { gastConn.close(); } catch (e) {}
      render();
      planeWiederverbindung();
    }
  }, 5000);
  function gastSende(msg) {
    if (gastConn && gastConn.open) { try { gastConn.send(Object.assign({ geraet: geraetId }, msg)); return true; } catch (e) {} }
    zeigeHinweis("Keine Verbindung zum Spielleiter.");
    return false;
  }
  function gastBeenden() {
    if (gastConn?.open) { try { gastConn.send({ typ: "tschuess", geraet: geraetId }); } catch (e) {} }
    clearTimeout(gastWiederTimer);
    setTimeout(() => {
      try { gastConn?.close(); } catch (e) {}
      try { gastPeer?.destroy(); } catch (e) {}
      gastConn = null; gastPeer = null;
    }, 300);
    gast = null; gastZustand = null; gastStatus = "aus";
    sessionStorage.removeItem(SPEICHER.gast);
  }

  // ---------- Bausteine der Oberfläche ----------
  function titel(klein = false) {
    return `<header class="titel"${klein ? ' style="margin:6px 0 14px"' : ""}>
      <div class="blase dito"${klein ? ' style="font-size:1.6rem;padding:6px 18px 9px"' : ""}>DITO</div>
      ${klein ? "" : '<div class="unterzeile">Neue Kategorien für euren Spieleabend</div>'}
    </header>`;
  }
  function testband(aktiv = einst.test) {
    return aktiv ? `<div class="testband">🧪 Testmodus – gewählte Kategorien werden nicht dauerhaft gestrichen</div>` : "";
  }
  function karteHTML(a, b, opt = {}) {
    // opt: waehlbar, markiert ('a'|'b'), verdeckt
    const tag = opt.waehlbar ? "button" : "div";
    const attr = (s) => opt.waehlbar ? ` type="button" data-aktion="markiere" data-seite="${s}" aria-pressed="${opt.markiert === s}"` : "";
    const klasse = (s) => (opt.markiert === s ? " gewaehlt" : opt.markiert ? " abgeblendet" : "");
    return `<div class="karte${opt.verdeckt ? " verdeckt" : ""}" ${opt.verdeckt ? 'aria-label="verdeckte Karte"' : ""}>
      <${tag} class="haelfte oben${klasse("a")}"${attr("a")}>${opt.verdeckt ? "" : esc(a)}</${tag}>
      <div class="streifen"></div>
      <${tag} class="haelfte unten${klasse("b")}"${attr("b")}>${opt.verdeckt ? "" : esc(b)}</${tag}>
    </div>`;
  }
  function einzelKarteHTML(text, fuss) {
    return `<div class="karte einzeln">
      <div class="haelfte oben">${esc(text)}</div>
      <div class="streifen"></div>
      ${fuss ? `<div class="fuss">${esc(fuss)}</div>` : ""}
    </div>`;
  }
  function zaehlerText(z) {
    if (!z) return "";
    const runde = Math.ceil(z / 3);
    return `Runde ${runde} · Kategorie ${((z - 1) % 3) + 1} von 3`;
  }
  function netzChip() {
    const t = { bereit: ["an", "Mitspieler können beitreten"], verbinde: ["", "Verbinde …"], fehler: ["aus", "Offline – nur Weiterreichen"], aus: ["aus", "Offline"] }[peerStatus];
    return `<span class="chip" title="${t[1]}"><span class="punkt ${t[0]}"></span>${t[1]}</span>`;
  }
  function beitrittsLink() {
    const u = new URL(location.href);
    u.search = "";
    u.hash = "";
    u.searchParams.set("code", spiel.code);
    return u.toString();
  }
  function qrHTML(text) {
    if (typeof qrcode === "undefined") return "";
    try {
      const q = qrcode(0, "M");
      q.addData(text);
      q.make();
      return `<div class="qr">${q.createSvgTag({ cellSize: 4, margin: 0, scalable: true })}</div>`;
    } catch (e) { return ""; }
  }

  // ---------- Ansichten ----------
  function vStart() {
    const frei = verfuegbar().length;
    const laufend = spiel && spiel.phase && spiel.phase !== "lobby" && spiel.spieler.length;
    return `${titel()}
      ${testband()}
      <section class="box">
        <h2>Wer bist du heute?</h2>
        <p class="leise">Der <b>Spielleiter</b> öffnet das Spiel auf seinem Handy. Alle anderen treten mit dem Code bei – oder spielen ohne eigenes Handy über den Spielleiter mit.</p>
        ${laufend ? `<button class="gross k-tuerkis" data-aktion="fortsetzen">▶ Laufendes Spiel fortsetzen (${esc(spiel.code)})</button>` : ""}
        <button class="gross k-pink" data-aktion="neues-spiel">🎲 Neues Spiel als Spielleiter</button>
        <button class="gross k-lila" data-aktion="zu-beitreten">📱 Einem Spiel beitreten</button>
      </section>
      <section class="box">
        <label class="schalter">
          <input type="checkbox" data-aktion="test-schalter" ${einst.test ? "checked" : ""}>
          <span class="bahn"></span>
          <span><b>Testmodus</b><br><span class="leise">Zum Ausprobieren: Nichts wird dauerhaft aus dem Pool gestrichen.</span></span>
        </label>
      </section>
      <div class="reihe" style="justify-content:space-between">
        <span class="chip">🃏 ${frei} von ${KATS.length} Kategorien im Pool</span>
        <button class="k-weiss k-klein" data-aktion="zu-optionen">⚙️ Optionen</button>
      </div>
      <p class="fusszeile">Inoffizielle Fan-Ergänzung – nicht verbunden mit Game Factory oder Tabletoys Games.<br>„Dito!“ ist eine Marke der jeweiligen Rechteinhaber.</p>`;
  }

  function spielerListeHTML(bearbeitbar) {
    if (!spiel.spieler.length) return `<p class="leise">Noch niemand dabei. Trag unten Namen ein oder lass Mitspieler mit dem Code beitreten.</p>`;
    return `<ul class="spielerliste">${spiel.spieler.map((s, i) => {
      const dran = spiel.dran === i && spiel.phase !== "lobby";
      const verb = istVerbunden(s);
      const art = s.art === "handy"
        ? (verb ? "📱 eigenes Handy" : "📱⚠️ getrennt")
        : "🤝 am Spielleiter-Handy";
      return `<li class="${dran ? "dran" : ""}">
        <span class="name">${esc(s.name)}</span>
        <span class="art">${art}</span>
        ${bearbeitbar ? `
          ${s.art === "handy" ? `<button data-aktion="auf-leiter" data-i="${i}" title="Ab jetzt am Spielleiter-Handy">🤝</button>` : ""}
          <button data-aktion="hoch" data-i="${i}" title="nach oben" ${i === 0 ? "disabled" : ""}>▲</button>
          <button data-aktion="raus" data-i="${i}" title="entfernen">✕</button>` : ""}
      </li>`;
    }).join("")}</ul>`;
  }

  function vEinrichten() {
    const link = beitrittsLink();
    return `${titel(true)}
      ${testband()}
      <section class="box mitte">
        <h2>Raumcode</h2>
        <div class="grosszahl" data-test="code">${esc(spiel.code)}</div>
        ${qrHTML(link)}
        <p class="leise">Mitspieler mit eigenem Handy scannen den QR-Code oder öffnen die Seite und tippen „Einem Spiel beitreten“.</p>
        <div class="reihe" style="justify-content:center">${netzChip()}
          <button class="k-weiss k-klein" data-aktion="link-kopieren">🔗 Link kopieren</button>
          ${einst.test ? `<a class="knopf k-weiss k-klein" href="${esc(link)}" target="_blank" rel="noopener">🧪 Mitspieler-Ansicht öffnen</a>` : ""}
        </div>
      </section>
      <section class="box">
        <h2>Wer spielt mit?</h2>
        <p class="leise">Reihenfolge = Sitzreihenfolge am Tisch. Wer oben steht, beginnt.</p>
        ${spielerListeHTML(true)}
        <form class="reihe" style="margin-top:12px" data-form="name-hinzu">
          <input class="wachsen" type="text" name="name" maxlength="24" placeholder="Name (ohne eigenes Handy)" autocomplete="off" value="${esc(ui.neuerName)}" style="flex:1 1 160px">
          <button class="k-tuerkis" type="submit">+ Hinzufügen</button>
        </form>
        <p class="leise" style="margin-top:8px">Auch dich selbst eintragen, wenn du mitspielst.</p>
      </section>
      <button class="gross k-pink" data-aktion="los" ${spiel.spieler.length ? "" : "disabled"}>Los geht's! 🎉</button>
      <div class="reihe" style="justify-content:space-between">
        <button class="k-leise" data-aktion="zu-start">← Zurück</button>
        <button class="k-leise" data-aktion="zu-optionen">⚙️ Optionen</button>
      </div>`;
  }

  function vSpiel() {
    const s = dranSpieler();
    const nIdx = naechsterIndex();
    const naechster = nIdx >= 0 ? spiel.spieler[nIdx] : null;
    let mitte = "";

    if (!s) {
      mitte = `<section class="box mitte"><p>Tippe oben auf einen Namen, um festzulegen, wer dran ist.</p></section>`;
    } else if (spiel.phase === "gewaehlt") {
      const z = spiel.zaehler;
      mitte = `<p class="mitte status-gross"><span class="dran-name">${esc(s.name)}</span> hat gewählt:</p>
        ${einzelKarteHTML(KAT_TEXT.get(spiel.gewaehlt) || "?", zaehlerText(z))}
        ${z === PRO_PARTIE ? `<p class="mitte"><span class="sticker">Partie vorbei!</span><br><span class="leise">Das waren 9 Kategorien. Einfach weiterspielen startet eine neue Partie.</span></p>` : ""}
        <button class="gross k-pink" data-aktion="weiter">Weiter zu ${esc(naechster?.name || "")} ➜</button>`;
    } else if (!spiel.karte) {
      mitte = `<section class="box mitte"><h2>Keine Kategorien mehr übrig 😮</h2>
        <p>Alle Kategorien sind gespielt. In den Optionen kannst du welche zurückholen.</p>
        <button class="gross k-lila" data-aktion="zu-optionen">⚙️ Zu den Optionen</button></section>`;
    } else if (s.art === "handy" && istVerbunden(s)) {
      mitte = `<section class="box mitte">
        <p class="status-gross"><span class="dran-name">${esc(s.name)}</span> ist dran</p>
        <p><span class="lade"></span> wählt gerade auf dem eigenen Handy …</p>
        <button class="k-leise" data-aktion="hier-zeigen">Karte stattdessen hier zeigen</button>
      </section>`;
    } else if (s.art === "handy") {
      mitte = `<section class="box mitte">
        <p class="status-gross"><span class="dran-name">${esc(s.name)}</span> ist dran</p>
        <p>⚠️ Das Handy von ${esc(s.name)} ist gerade nicht verbunden.</p>
        <p class="leise">Es verbindet sich meist von selbst wieder. Oder du zeigst die Karte hier.</p>
        <button class="gross k-tuerkis" data-aktion="hier-zeigen">Karte hier zeigen</button>
      </section>`;
    } else if (!ui.aufgedeckt) {
      mitte = `<p class="mitte status-gross">Handy an <span class="dran-name">${esc(s.name)}</span> geben</p>
        ${karteHTML("", "", { verdeckt: true })}
        <p class="mitte leise">Nur ${esc(s.name)} schaut hin – die andere Kategorie bleibt geheim.</p>
        <button class="gross k-pink" data-aktion="aufdecken">Ich bin ${esc(s.name)} – aufdecken 👀</button>`;
    } else {
      mitte = `<p class="mitte status-gross">${esc(s.name)}, wähle eine Kategorie:</p>
        ${karteHTML(KAT_TEXT.get(spiel.karte.a), KAT_TEXT.get(spiel.karte.b), { waehlbar: true, markiert: ui.markiert })}
        <button class="gross k-lila" data-aktion="bestaetigen" ${ui.markiert ? "" : "disabled"}>${ui.markiert ? "Diese Kategorie nehmen ✓" : "Tippe eine Hälfte an"}</button>
        <button class="k-leise" data-aktion="verdecken" style="width:100%">Doch nicht – wieder verdecken</button>`;
    }

    return `${testband()}
      <div class="kopf">
        <span class="chip code">${esc(spiel.code)}</span>
        ${netzChip()}
        <button class="rechts k-weiss k-klein" data-aktion="zu-einrichten" title="Spieler & Code">👥</button>
        <button class="k-weiss k-klein" data-aktion="zu-optionen" title="Optionen">⚙️</button>
      </div>
      <div class="chips" style="margin-bottom:14px" aria-label="Wer ist dran?">
        ${spiel.spieler.map((x, i) => `<button class="${spiel.dran === i ? "dran" : ""}" data-aktion="setze-dran" data-i="${i}">${x.art === "handy" ? (istVerbunden(x) ? "📱 " : "⚠️ ") : ""}${esc(x.name)}</button>`).join("")}
      </div>
      ${mitte}
      ${spiel.verlauf.length ? `<details class="box"><summary><b>Bisher gewählt</b></summary>
        <ul class="liste">${spiel.verlauf.slice().reverse().slice(0, 12).map((v) => `<li><span>${esc(KAT_TEXT.get(v.id) || "?")}</span><small>${esc(v.n)}${v.test ? " · Test" : ""}</small></li>`).join("")}</ul>
      </details>` : ""}`;
  }

  function vOptionen() {
    const gespielt = KATS.filter((k) => verbraucht[k.id]).sort((a, b) => verbraucht[b.id].t - verbraucht[a.id].t);
    const test = KATS.filter((k) => testVerbraucht[k.id]);
    const q = ui.suche.trim().toLowerCase();
    const treffer = q.length >= 2 ? KATS.filter((k) => k.text.toLowerCase().includes(q)).slice(0, 40) : [];
    const datum = (t) => new Date(t).toLocaleDateString("de-DE", { day: "2-digit", month: "2-digit", year: "2-digit" });
    return `${titel(true)}
      ${testband()}
      <section class="box">
        <h2>Pool</h2>
        <div class="zahlen">
          <div><b data-test="gesamt">${KATS.length}</b>insgesamt</div>
          <div><b data-test="frei">${verfuegbar().length}</b>im Pool</div>
          <div><b data-test="gespielt">${gespielt.length}</b>gespielt</div>
        </div>
        <label class="schalter" style="margin-top:12px">
          <input type="checkbox" data-aktion="test-schalter" ${einst.test ? "checked" : ""}>
          <span class="bahn"></span>
          <span><b>Testmodus</b><br><span class="leise">Gewählte Kategorien werden nur vorübergehend ausgeblendet.</span></span>
        </label>
      </section>

      ${test.length || einst.test ? `<section class="box">
        <h3>Im Testmodus gewählt (${test.length})</h3>
        <p class="leise">Diese Kategorien sind nur bis zum Schließen des Browsers ausgeblendet.</p>
        ${test.length ? `<ul class="liste">${test.map((k) => `<li><span>${esc(k.text)}</span><small>${esc(testVerbraucht[k.id].n)}</small></li>`).join("")}</ul>
        <button class="k-tuerkis" style="margin-top:10px" data-aktion="test-reset">↺ Alle Test-Kategorien zurück in den Pool</button>` : ""}
      </section>` : ""}

      <section class="box">
        <h3>Gespielte Kategorien (${gespielt.length})</h3>
        ${gespielt.length ? `<ul class="liste">${gespielt.map((k) => `<li><span>${esc(k.text)}</span><small>${esc(verbraucht[k.id].n || "")} ${datum(verbraucht[k.id].t)}</small><button class="k-weiss k-klein" data-aktion="zurueck" data-id="${esc(k.id)}" title="zurück in den Pool">↺</button></li>`).join("")}</ul>
          <button class="k-lila" style="margin-top:10px" data-aktion="alle-zurueck">↺ Alle zurück in den Pool</button>`
        : `<p class="leise">Noch keine Kategorie dauerhaft gespielt.</p>`}
      </section>

      <section class="box">
        <h3>Kategorien durchsuchen</h3>
        <input type="search" data-eingabe="suche" placeholder="z. B. Tiere, Film, typisch …" value="${esc(ui.suche)}">
        <ul class="liste" data-test="treffer">${treffer.map((k) => `<li><span>${esc(k.text)}</span><small>${verbraucht[k.id] ? "gespielt" : testVerbraucht[k.id] ? "Test" : "im Pool"}</small></li>`).join("")}</ul>
        ${q.length >= 2 && !treffer.length ? `<p class="leise">Nichts gefunden.</p>` : ""}
      </section>

      <section class="box">
        <h3>Sicherung</h3>
        <p class="leise">Der Pool ist nur in diesem Browser gespeichert. Mit einer Sicherung kannst du ihn auf ein anderes Gerät mitnehmen.</p>
        <div class="reihe">
          <button class="k-weiss" data-aktion="export">⬇ Sicherung speichern</button>
          <label class="knopf k-weiss">⬆ Sicherung laden<input type="file" accept=".json,application/json" data-eingabe="import" hidden></label>
        </div>
      </section>

      <button class="gross k-pink" data-aktion="zurueck-von-optionen">← Zurück</button>`;
  }

  function vBeitreten() {
    const code = new URLSearchParams(location.search).get("code") || "";
    const g = lade(SPEICHER.gast, null, sessionStorage) || {};
    const name = g.name || lade("gg.meinName", "");
    return `${titel(true)}
      <form class="box" data-form="beitreten">
        <h2>Einem Spiel beitreten</h2>
        <label class="feld" for="code">Raumcode</label>
        <input id="code" class="code" type="text" name="code" maxlength="4" autocomplete="off" autocapitalize="characters" value="${esc(code.toUpperCase())}" placeholder="ABCD" required>
        <label class="feld" for="name" style="margin-top:14px">Dein Name</label>
        <input id="name" type="text" name="name" maxlength="24" autocomplete="nickname" value="${esc(name)}" placeholder="z. B. Anna" required>
        <button class="gross k-pink" type="submit" style="margin-top:16px">Beitreten 📱</button>
      </form>
      <button class="k-leise" data-aktion="zu-start">← Zurück</button>`;
  }

  function vGast() {
    const z = gastZustand;
    const stat = { verbinde: "Verbinde mit dem Spielleiter …", verbunden: "Verbunden", weg: "Verbindung unterbrochen – versuche es erneut …", fehler: "Keine Internetverbindung?", aus: "" }[gastStatus];
    let mitte = "";
    if (!z || gastStatus === "verbinde" && !z) {
      mitte = `<section class="box mitte"><p><span class="lade"></span> ${esc(stat)}</p>
        <p class="leise">Code: <b>${esc(gast.code)}</b>. Der Spielleiter muss das Spiel geöffnet haben.</p></section>`;
    } else if (z.phase === "lobby") {
      mitte = `<section class="box mitte"><p class="status-gross">Hallo ${esc(z.ichName)}! 👋</p>
        <p>Du bist dabei. Gleich geht's los.</p>
        <p class="leise">Mitspieler: ${z.spieler.map((s) => esc(s.name)).join(", ")}</p></section>`;
    } else if (z.ichDran && z.gewaehlt) {
      mitte = `<p class="mitte status-gross">Du hast gewählt:</p>
        ${einzelKarteHTML(z.gewaehlt, zaehlerText(z.zaehler))}
        <p class="mitte">Lies sie laut vor! 📣</p>
        ${z.naechsterName ? `<button class="gross k-pink" data-aktion="gast-weiter">Weiter zu ${esc(z.naechsterName)} ➜</button>` : ""}`;
    } else if (z.ichDran && z.karte) {
      if (!ui.aufgedeckt) {
        mitte = `<p class="mitte status-gross">Du bist dran! 🎉</p>
          ${karteHTML("", "", { verdeckt: true })}
          <button class="gross k-pink" data-aktion="aufdecken">Karte aufdecken 👀</button>
          <p class="mitte leise">Halte das Handy so, dass niemand mitliest.</p>`;
      } else {
        mitte = `<p class="mitte status-gross">Wähle eine Kategorie:</p>
          ${karteHTML(z.karte.a, z.karte.b, { waehlbar: true, markiert: ui.markiert })}
          <button class="gross k-lila" data-aktion="gast-bestaetigen" ${ui.markiert ? "" : "disabled"}>${ui.markiert ? "Diese Kategorie nehmen ✓" : "Tippe eine Hälfte an"}</button>`;
      }
    } else if (z.ichDran && z.leer) {
      mitte = `<section class="box mitte"><p>Keine Kategorien mehr übrig. Der Spielleiter kann in den Optionen welche zurückholen.</p></section>`;
    } else if (z.ichDran) {
      mitte = `<section class="box mitte"><p class="status-gross">Du bist dran!</p><p>Deine Karte wird gerade am Spielleiter-Handy gezeigt.</p></section>`;
    } else {
      mitte = `<section class="box mitte">
          <p class="status-gross">${z.dranName ? `<span class="dran-name">${esc(z.dranName)}</span> ist dran` : "Gleich geht's weiter"}</p>
          ${z.gewaehlt ? "" : `<p class="leise">${z.dranName ? "wählt gerade eine Kategorie …" : ""}</p>`}
        </section>
        ${z.gewaehlt ? einzelKarteHTML(z.gewaehlt, zaehlerText(z.zaehler)) : ""}`;
    }
    return `${testband(z?.test)}
      <div class="kopf">
        <span class="chip code">${esc(gast.code)}</span>
        <span class="chip"><span class="punkt ${gastStatus === "verbunden" ? "an" : gastStatus === "verbinde" ? "" : "aus"}"></span>${esc(stat)}</span>
        <span class="chip rechts">📱 ${esc(z?.ichName || gast.name)}</span>
      </div>
      ${mitte}
      <button class="k-leise" data-aktion="gast-verlassen" style="width:100%;margin-top:10px">Spiel verlassen</button>`;
  }

  // ---------- Rendern ----------
  function render() {
    const fokus = document.activeElement?.dataset?.eingabe;
    const pos = document.activeElement?.selectionStart;
    let html = "";
    switch (ansicht) {
      case "einrichten": html = vEinrichten(); break;
      case "spiel": html = vSpiel(); break;
      case "optionen": html = vOptionen(); break;
      case "beitreten": html = vBeitreten(); break;
      case "gast": html = gast ? vGast() : vBeitreten(); break;
      default: html = vStart();
    }
    // Namensfeld nicht überschreiben, während jemand tippt
    const nameFeld = $app.querySelector('[data-form="name-hinzu"] input');
    if (nameFeld) ui.neuerName = nameFeld.value;
    const hatteNameFokus = document.activeElement === nameFeld;
    $app.innerHTML = html;
    if (fokus) {
      const el = $app.querySelector(`[data-eingabe="${fokus}"]`);
      if (el) { el.focus(); try { el.setSelectionRange(pos, pos); } catch (e) {} }
    }
    if (hatteNameFokus) $app.querySelector('[data-form="name-hinzu"] input')?.focus();
  }
  function geheZu(v) {
    ansicht = v;
    ui.aufgedeckt = false;
    ui.markiert = null;
    render();
    window.scrollTo(0, 0);
  }

  // ---------- Ereignisse ----------
  $app.addEventListener("click", (e) => {
    const el = e.target.closest("[data-aktion]");
    if (!el || el.tagName === "INPUT") return;
    const a = el.dataset.aktion;
    const i = Number(el.dataset.i);
    switch (a) {
      case "neues-spiel":
        stoppeNetz();
        neuesSpiel();
        starteNetz();
        bildschirmAn();
        geheZu("einrichten");
        break;
      case "fortsetzen":
        starteNetz();
        bildschirmAn();
        geheZu("spiel");
        break;
      case "zu-beitreten": geheZu("beitreten"); break;
      case "zu-start": geheZu("start"); break;
      case "zu-einrichten": geheZu("einrichten"); break;
      case "zu-optionen": zurueckZu = ansicht; geheZu("optionen"); break;
      case "zurueck-von-optionen":
        // Karte neu ziehen, falls die aktuelle durch den Testmodus-Wechsel ungültig ist
        if (spiel?.karte && (istVerbraucht(spiel.karte.a) || istVerbraucht(spiel.karte.b))) { spiel.karte = zieheKarte(); sichereSpiel(); sendeAlle(); }
        if (spiel && spiel.phase !== "lobby" && !spiel.karte && spiel.phase !== "gewaehlt" && spiel.dran >= 0) { spiel.karte = zieheKarte(); sichereSpiel(); sendeAlle(); }
        geheZu(zurueckZu === "optionen" ? "start" : zurueckZu);
        break;
      case "link-kopieren":
        navigator.clipboard?.writeText(beitrittsLink()).then(() => zeigeHinweis("Link kopiert ✓"), () => zeigeHinweis(beitrittsLink(), 6000));
        break;
      case "hoch":
        if (i > 0) {
          const [s] = spiel.spieler.splice(i, 1);
          spiel.spieler.splice(i - 1, 0, s);
          if (spiel.dran === i) spiel.dran = i - 1; else if (spiel.dran === i - 1) spiel.dran = i;
          sichereSpiel(); sendeAlle(); render();
        }
        break;
      case "raus": {
        const s = spiel.spieler[i];
        if (!s || !confirm(`${s.name} aus dem Spiel entfernen?`)) return;
        if (s.geraet) { const v = verbindungen.get(s.geraet); try { v?.conn.close(); } catch (e2) {} verbindungen.delete(s.geraet); }
        const warDran = spiel.dran === i;
        spiel.spieler.splice(i, 1);
        if (spiel.dran > i) spiel.dran--;
        if (warDran) {
          if (spiel.karte) { merkeGezeigt(spiel.karte.a); merkeGezeigt(spiel.karte.b); }
          spiel.karte = null;
          spiel.dran = spiel.spieler.length ? spiel.dran % spiel.spieler.length : -1;
          if (spiel.phase !== "lobby" && spiel.dran >= 0) { setzeDran(spiel.dran); return; }
        }
        sichereSpiel(); sendeAlle(); render();
        break;
      }
      case "auf-leiter": {
        const s = spiel.spieler[i];
        if (!s) return;
        s.art = "leiter";
        if (s.geraet) { const v = verbindungen.get(s.geraet); try { v?.conn.send(Object.assign(zustandFuer(s), { ichArt: "leiter" })); } catch (e2) {} }
        sichereSpiel(); sendeAlle(); render();
        break;
      }
      case "los":
        if (!spiel.spieler.length) return;
        if (spiel.phase === "lobby") { spiel.phase = "verdeckt"; setzeDran(0); }
        geheZu("spiel");
        break;
      case "setze-dran":
        if (spiel.dran === i && spiel.phase !== "gewaehlt") return;
        setzeDran(i);
        break;
      case "aufdecken": ui.aufgedeckt = true; ui.markiert = null; render(); break;
      case "verdecken": ui.aufgedeckt = false; ui.markiert = null; render(); break;
      case "markiere": ui.markiert = el.dataset.seite; render(); break;
      case "bestaetigen": if (ui.markiert) waehle(ui.markiert); break;
      case "weiter": weiter(); break;
      case "hier-zeigen": {
        const s = dranSpieler();
        if (s) { s.art = "leiter"; ui.aufgedeckt = false; sichereSpiel(); sendeAlle(); render(); }
        break;
      }
      case "test-schalter": break;
      case "test-reset": testZuruecksetzen(); render(); zeigeHinweis("Test-Kategorien sind wieder im Pool ✓"); break;
      case "zurueck": zurueckholen(el.dataset.id); render(); zeigeHinweis("Zurück im Pool ✓"); break;
      case "alle-zurueck":
        if (confirm("Wirklich alle gespielten Kategorien zurück in den Pool holen?")) {
          verbraucht = {}; sichere(SPEICHER.verbraucht, verbraucht); render(); zeigeHinweis("Alle Kategorien sind wieder im Pool ✓");
        }
        break;
      case "export": {
        const daten = { app: "gleich-gedacht", version: 1, erstellt: new Date().toISOString(), verbraucht };
        const blob = new Blob([JSON.stringify(daten, null, 1)], { type: "application/json" });
        const a2 = document.createElement("a");
        a2.href = URL.createObjectURL(blob);
        a2.download = `gleich-gedacht-sicherung-${new Date().toISOString().slice(0, 10)}.json`;
        a2.click();
        setTimeout(() => URL.revokeObjectURL(a2.href), 2000);
        break;
      }
      // Gast
      case "gast-bestaetigen":
        if (ui.markiert && gastSende({ typ: "wahl", seite: ui.markiert })) { ui.aufgedeckt = false; ui.markiert = null; }
        break;
      case "gast-weiter": gastSende({ typ: "weiter" }); break;
      case "gast-verlassen":
        if (confirm("Spiel wirklich verlassen?")) { gastBeenden(); history.replaceState(null, "", location.pathname); geheZu("start"); }
        break;
    }
  });

  $app.addEventListener("change", (e) => {
    const el = e.target;
    if (el.dataset.aktion === "test-schalter") {
      einst.test = el.checked;
      sichereEinst();
      if (!einst.test) testZuruecksetzen();
      if (spiel) sendeAlle();
      render();
      zeigeHinweis(einst.test ? "Testmodus an 🧪" : "Testmodus aus – ab jetzt wird gespeichert");
    }
    if (el.dataset.eingabe === "import" && el.files?.[0]) {
      el.files[0].text().then((t) => {
        const d = JSON.parse(t);
        if (!d || d.app !== "gleich-gedacht" || typeof d.verbraucht !== "object") throw new Error();
        if (!confirm("Sicherung laden? Der aktuelle Stand wird dadurch ersetzt.")) return;
        verbraucht = d.verbraucht;
        sichere(SPEICHER.verbraucht, verbraucht);
        render();
        zeigeHinweis("Sicherung geladen ✓");
      }).catch(() => zeigeHinweis("Diese Datei ist keine gültige Sicherung."));
    }
  });

  $app.addEventListener("input", (e) => {
    if (e.target.dataset.eingabe === "suche") { ui.suche = e.target.value; render(); }
  });

  $app.addEventListener("submit", (e) => {
    e.preventDefault();
    const f = e.target;
    if (f.dataset.form === "name-hinzu") {
      const name = sauberName(f.name.value);
      if (!name) return;
      if (spiel.spieler.some((s) => s.name.toLowerCase() === name.toLowerCase())) { zeigeHinweis("Diesen Namen gibt es schon."); return; }
      spiel.spieler.push({ id: neueId(6), name, art: "leiter", geraet: null });
      ui.neuerName = "";
      sichereSpiel(); sendeAlle(); render();
      $app.querySelector('[data-form="name-hinzu"] input')?.focus();
    }
    if (f.dataset.form === "beitreten") {
      const code = String(f.code.value || "").toUpperCase().replace(/[^A-Z]/g, "").slice(0, 4);
      const name = sauberName(f.name.value);
      if (code.length !== 4) { zeigeHinweis("Der Code hat 4 Buchstaben."); return; }
      if (!name) { zeigeHinweis("Bitte gib deinen Namen ein."); return; }
      gast = { code, name };
      sichere(SPEICHER.gast, gast, sessionStorage);
      sichere("gg.meinName", name);
      gastZustand = null;
      gastVerbinden();
      bildschirmAn();
      geheZu("gast");
    }
  });

  // ---------- Start ----------
  (function init() {
    const code = new URLSearchParams(location.search).get("code");
    const g = lade(SPEICHER.gast, null, sessionStorage);
    if (g && g.code && g.name && (!code || code.toUpperCase() === g.code)) {
      gast = g;
      ansicht = "gast";
      gastVerbinden();
    } else if (code) {
      ansicht = "beitreten";
    }
    render();
  })();

  // für automatische Tests
  window.__gg = { get spiel() { return spiel; }, get verbraucht() { return verbraucht; }, get testVerbraucht() { return testVerbraucht; }, get peerStatus() { return peerStatus; }, get gastStatus() { return gastStatus; } };
})();
