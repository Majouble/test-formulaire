/* PRISME — tableau de bord, module 16/17 : Cartes animées : lecteur, curseur, vitesse, histogramme des dates, export MP4 et GIF.
   Publie sur tableauDeBord : animation, memoriserAnimation, libelleImage, legendeDate, animNote, lecteurHtml,
     appliquerImage, histoHtml, appliquerHisto, afficherImage, arreterLecture, basculerLecture, dessinerSvg,
     exporterAnimation, animEditor, animCache, etatAnim.
   Utilise (tableauDeBord.) : ADDITIVE, adresseDuScript, aggregate, animerEleves, classeCouleur, dateLabel,
     EMPTY, fileSafe, fmtNum, imageEleves, isDate, keysOf, lightVars, measureText, niceTicks, opt, plain, racine,
     shiftDay, showMsg, stamp, svgWrap, TIP_SEP, triggerDownload.
   tableauDeBord et l'ordre des modules : voir tableau-de-bord/tableau.js. */

TableauDeBord.modules["cartes-animees"] = function (tableauDeBord) {
  const { esc } = Outils;
  const { niceTicks, svgWrap } = tableauDeBord;
  // =============================================================================
  // Animation des cartes : une image par date des colonnes du bloc (lecture, curseur, vidéo MP4 et GIF)
  // Réglage du bloc : anim = { actif, jours: "sauter" | "dernier" | "vides", weekend, cumul: "" | "cumul", vitesse (ms par date) }.
  // Les images sont calculées au rendu (dans la table source du bloc) et gardées dans animCache ; la lecture ne fait
  // ensuite que changer les couleurs, les chiffres et les tailles déjà dessinés (transitions CSS), sans redessiner.
  // =============================================================================
  const ANIM_VITESSES = [
    [2000, "1 date toutes les 2 secondes"],
    [1000, "1 date par seconde"],
    [500, "2 dates par seconde"],
    [250, "4 dates par seconde"],
    [125, "8 dates par seconde"],
  ];
  const ANIM_JOURS = [
    ["sauter", "jours sans signalement : sautés"],
    ["dernier", "jours sans signalement : dernier état connu"],
    ["vides", "jours sans signalement : carte vide"],
  ];
  const JOURS_SEMAINE = ["dim.", "lun.", "mar.", "mer.", "jeu.", "ven.", "sam."];
  const animCache = new Map(); // clé du bloc -> { frames, etats, pos, grain, titre, mesure, type }
  const animEtat = new Map(); // clé du bloc -> { date affichée, minuteur de lecture, vitesse choisie par le lecteur }
  const cleAnim = (b, bi) => "a" + (b.id || bi);
  const etatAnim = (cle) => {
    let e = animEtat.get(cle);
    if (!e) animEtat.set(cle, (e = {}));
    return e;
  };

  // Dates de l'animation et valeur de chaque ligne du bloc à chaque date ; null si le bloc n'est pas animé
  function animation(b, d, bi) {
    const a = b.anim || {};
    if (!a.actif || !d.cc || !tableauDeBord.isDate(d.cc)) return null;
    const grain = d.cg || "jour",
      dates = d.colKeys.filter((k) => k !== tableauDeBord.EMPTY);
    if (!dates.length) return null;
    let cal = dates;
    if (grain === "jour" && a.jours && a.jours !== "sauter") {
      // calendrier complet : les jours sans signalement sont montrés
      cal = [];
      for (let j = dates[0]; j <= dates[dates.length - 1]; j = tableauDeBord.shiftDay(j, -1)) cal.push(j);
    }
    if (grain === "jour" && a.weekend)
      cal = cal.filter((j) => {
        const w = new Date(j + "T00:00:00Z").getUTCDay();
        return w !== 0 && w !== 6;
      });
    if (!cal.length) return null;
    const presentes = new Set(dates);
    let derniere = null;
    const frames = cal.map((j) => {
      if (presentes.has(j)) {
        derniere = j;
        return { date: j, cle: j, note: "" };
      }
      if (a.jours === "dernier" && derniere)
        return {
          date: j,
          cle: derniere,
          note: `pas de signalement : état du ${tableauDeBord.dateLabel(derniere, grain)}`,
        };
      return { date: j, cle: null, note: "pas de signalement" };
    });
    const nul = tableauDeBord.ADDITIVE.has(b.measure.agg || "count") ? 0 : NaN,
      valeurs = new Map();
    if (a.cumul !== "cumul")
      d.rowKeys.forEach((rk) =>
        valeurs.set(
          rk,
          frames.map((f) => (f.cle === null ? nul : d.val(rk, f.cle))),
        ),
      );
    else {
      // cumul : toutes les lignes jusqu'à la date (valeurs distinctes comptées une fois)
      const parLigne = new Map();
      d.rows.forEach((r) => {
        const ck = tableauDeBord.keysOf(d.cc, r[d.cc], d.cg)[0];
        if (ck === tableauDeBord.EMPTY) return;
        [...new Set(tableauDeBord.keysOf(d.rc, r[d.rc], d.rg))].forEach((rk) => {
          let l = parLigne.get(rk);
          if (!l) parLigne.set(rk, (l = []));
          l.push([ck, r]);
        });
      });
      d.rowKeys.forEach((rk) => {
        const l = (parLigne.get(rk) || []).sort((x, y) => (x[0] < y[0] ? -1 : x[0] > y[0] ? 1 : 0)),
          cumul = [];
        let j = 0;
        valeurs.set(
          rk,
          frames.map((f) => {
            while (j < l.length && l[j][0] <= f.date) cumul.push(l[j++][1]);
            return cumul.length ? tableauDeBord.aggregate(cumul, b.measure) : nul;
          }),
        );
      });
    }
    // total de chaque date, toutes lignes du bloc confondues (histogramme) : mesure recalculée sur les lignes de la date
    const parDate = new Map();
    d.rows.forEach((r) => {
      const ck = tableauDeBord.keysOf(d.cc, r[d.cc], d.cg)[0];
      if (ck === tableauDeBord.EMPTY) return;
      let l = parDate.get(ck);
      if (!l) parDate.set(ck, (l = []));
      l.push(r);
    });
    let totaux;
    if (a.cumul !== "cumul")
      totaux = frames.map((f) => (f.cle === null ? nul : tableauDeBord.aggregate(parDate.get(f.cle) || [], b.measure)));
    else {
      const ordre = [...parDate.keys()].sort(),
        cumul = [];
      let j = 0;
      totaux = frames.map((f) => {
        while (j < ordre.length && ordre[j] <= f.date) cumul.push(...parDate.get(ordre[j++]));
        return cumul.length ? tableauDeBord.aggregate(cumul, b.measure) : nul;
      });
    }
    const cle = cleAnim(b, bi),
      e = etatAnim(cle);
    let pos = frames.findIndex((f) => f.date === e.date);
    if (pos < 0) pos = frames.length - 1; // par défaut : la date la plus récente
    e.date = frames[pos].date;
    return {
      cle,
      frames,
      pos,
      grain,
      totaux,
      histo: a.histo !== false,
      cumul: a.cumul === "cumul",
      vitesse: Number(a.vitesse) || 500,
      val: (rk, p) => {
        const v = valeurs.get(rk);
        return v ? v[p] : nul;
      },
    };
  }
  function memoriserAnimation(A, b, etats) {
    animCache.set(A.cle, {
      ...A,
      etats,
      couleurHisto: tableauDeBord.classeCouleur(b, 3),
      titre: tableauDeBord.plain(b.title || tableauDeBord.measureText(b.measure)),
      mesure: tableauDeBord.plain(tableauDeBord.measureText(b.measure)) + (A.cumul ? " (cumul depuis le début)" : ""),
    });
  }
  function libelleImage(A, p) {
    const f = A.frames[p];
    return A.grain === "jour"
      ? `${JOURS_SEMAINE[new Date(f.date + "T00:00:00Z").getUTCDay()]} ${tableauDeBord.dateLabel(f.date, "jour")}`
      : tableauDeBord.dateLabel(f.date, A.grain);
  }
  const legendeDate = (A) =>
    `<span class="anim-jour"><i style="background:transparent"></i>${esc(`${A.grain === "jour" ? "Jour" : "Période"} : ${libelleImage(A, A.pos)}${A.frames[A.pos].note ? " (" + A.frames[A.pos].note + ")" : ""}`)}</span>`;
  const animNote = (A, b) =>
    `Animation : ${A.frames.length} date(s), du ${tableauDeBord.dateLabel(A.frames[0].date, A.grain)} au ${tableauDeBord.dateLabel(A.frames[A.frames.length - 1].date, A.grain)}${A.cumul ? ", valeurs cumulées" : ""} ; couleurs calculées sur toute la période. Dans Word : la date affichée.`;
  function lecteurHtml(A, bi) {
    const e = etatAnim(A.cle),
      enLecture = !!e.minuteur;
    return `<div class="anim-lecteur" data-anim="${esc(A.cle)}">
  <button class="anim-bouton" data-act="anim-lecture" data-b="${bi}" aria-label="${enLecture ? "Pause" : "Lecture"}" title="${enLecture ? "Pause" : "Lecture"}">${enLecture ? "❚❚" : "▶"}</button>
  <input type="range" class="anim-curseur" min="0" max="${A.frames.length - 1}" step="1" value="${A.pos}" aria-label="Date affichée">
  <span class="anim-date">${esc(libelleImage(A, A.pos))}</span>
  <select class="anim-vitesse" aria-label="Vitesse de lecture">${tableauDeBord.opt(
    ANIM_VITESSES.map(([v, l]) => [String(v), l]),
    String(e.vitesse || A.vitesse),
  )}</select>
  <span class="anim-sp"></span>
  <button class="ghost" data-act="anim-mp4" data-b="${bi}" title="Vidéo MP4 de toute la période, à insérer dans PowerPoint">Vidéo MP4</button>
  <button class="ghost" data-act="anim-gif" data-b="${bi}" title="Image animée GIF de toute la période, à insérer dans Word ou Tchap">GIF animé</button></div>`;
  }
  // Image p de l'animation appliquée à un dessin (celui de la page, ou une copie pour l'export)
  function appliquerImage(svg, A, p) {
    const E = A.etats[p];
    svg.querySelectorAll("[data-z]").forEach((el) => {
      const z = Number(el.dataset.z);
      el.style.fill = E.fill[z];
      el.setAttribute("data-tip", E.tip[z]);
      if (E.drill[z]) el.setAttribute("data-drill", E.drill[z]);
      else el.removeAttribute("data-drill");
      if (E.r) {
        el.setAttribute("r", E.r[z].toFixed(1));
        el.style.opacity = E.r[z] > 0 ? "" : "0";
      }
    });
    if (E.txt)
      svg.querySelectorAll("[data-zl]").forEach((el) => {
        const z = Number(el.dataset.zl);
        el.textContent = E.txt[z] ?? "";
        el.style.fill = E.ink[z];
      });
    if (E.hausse)
      svg
        .querySelectorAll("[data-zh]")
        .forEach((el) => el.setAttribute("opacity", E.hausse[Number(el.dataset.zh)] ? 1 : 0));
  }
  // ---- Histogramme des dates : une barre par date (total du bloc), la date affichée mise en avant ; un clic y amène la carte
  const HISTO = { h: 128, gauche: 40, droite: 8, haut: 18, bas: 96 };
  function histoHtml(A, b, W) {
    const n = A.frames.length,
      vals = A.totaux.map((v) => (isNaN(v) ? 0 : v)),
      max = Math.max(1, ...vals),
      coul = A.couleurHisto || tableauDeBord.classeCouleur(b, 3);
    const { h: H, gauche: G, droite: D, haut: Y0, bas: Y1 } = HISTO,
      larg = W - G - D,
      bande = larg / n,
      bw = Math.max(1, bande - (bande > 5 ? 2 : bande > 2 ? 1 : 0));
    let s = "";
    niceTicks(max, 3)
      .filter((t) => t > 0)
      .forEach((t) => {
        const y = Y1 - (t / max) * (Y1 - Y0);
        if (y >= Y0 - 1)
          s += `<line x1="${G}" x2="${W - D}" y1="${y.toFixed(1)}" y2="${y.toFixed(1)}" stroke="var(--grid)"></line><text x="${G - 6}" y="${(y + 4).toFixed(1)}" text-anchor="end" style="font-size:8pt">${tableauDeBord.fmtNum(t)}</text>`;
      });
    s += `<line x1="${G}" x2="${W - D}" y1="${Y1}" y2="${Y1}" stroke="var(--axis)"></line><text x="${G - 6}" y="${Y1 + 4}" text-anchor="end" style="font-size:8pt">0</text>`;
    A.frames.forEach((f, p) => {
      const x = G + p * bande,
        hb = (vals[p] / max) * (Y1 - Y0),
        tip = `${libelleImage(A, p)}${f.note ? " (" + f.note + ")" : ""}${tableauDeBord.TIP_SEP}${tableauDeBord.fmtNum(A.totaux[p])}`;
      const fond = p === A.pos ? "var(--ink)" : f.note ? "var(--axis)" : coul; // état de départ ; ensuite appliquerHisto
      s += `<rect data-hp="${p}" x="${(x + (bande - bw) / 2).toFixed(1)}" y="${(Y1 - hb).toFixed(1)}" width="${bw.toFixed(1)}" height="${Math.max(0, hb).toFixed(1)}" rx="${bw > 6 ? 2 : 0}" style="fill:${fond};opacity:${p > A.pos ? ".3" : "1"}" pointer-events="none"></rect>
    <rect data-anim-p="${p}" x="${x.toFixed(1)}" y="${Y0 - 6}" width="${bande.toFixed(1)}" height="${Y1 - Y0 + 6}" fill="transparent" style="cursor:pointer" data-tip="${esc(tip)}"></rect>`;
    });
    // repères de dates : début, fin et quelques dates régulières entre les deux
    const pas = Math.max(1, Math.ceil(n / Math.max(2, Math.floor(larg / 90))));
    for (let p = 0; p < n; p += pas)
      if (p === 0 || n - 1 - p >= pas / 2)
        s += `<text x="${(G + (p + 0.5) * bande).toFixed(1)}" y="${Y1 + 15}" text-anchor="middle" style="font-size:8pt">${esc(tableauDeBord.dateLabel(A.frames[p].date, A.grain).replace(/\/\d{4}$/, ""))}</text>`;
    if (n > 1)
      s += `<text x="${(G + (n - 0.5) * bande).toFixed(1)}" y="${Y1 + 15}" text-anchor="middle" style="font-size:8pt">${esc(tableauDeBord.dateLabel(A.frames[n - 1].date, A.grain).replace(/\/\d{4}$/, ""))}</text>`;
    const yv = Math.max(Y0 - 4, Y1 - (vals[A.pos] / max) * (Y1 - Y0) - 4);
    s += `<text class="val" data-hv x="${(G + (A.pos + 0.5) * bande).toFixed(1)}" y="${yv.toFixed(1)}" text-anchor="middle" style="font-size:8.5pt;font-weight:700;fill:var(--ink)">${esc(tableauDeBord.fmtNum(A.totaux[A.pos]))}</text>`;
    s += `<text x="${G}" y="11" style="font-size:8pt">${esc(A.histoTitre || (A.cumul ? "Total cumulé à chaque date" : "Total de chaque date"))}</text>`;
    const svg = svgWrap(W, H, s, "Histogramme des dates de l'animation");
    return `<div class="anim-histo" data-coul="${esc(coul)}">${svg}</div>`;
  }
  // barres passées pleines, date affichée foncée avec sa valeur, dates à venir pâles ; dates sans signalement en gris
  function appliquerHisto(svg, A, p) {
    const n = A.frames.length,
      vals = A.totaux.map((v) => (isNaN(v) ? 0 : v)),
      max = Math.max(1, ...vals);
    const { gauche: G, droite: D, haut: Y0, bas: Y1 } = HISTO,
      W = Number(svg.getAttribute("width")),
      bande = (W - G - D) / n;
    svg.querySelectorAll("[data-hp]").forEach((r) => {
      const q = Number(r.dataset.hp),
        base = A.frames[q].note ? "var(--axis)" : A.couleurHisto;
      r.style.fill = q === p ? "var(--ink)" : base;
      r.style.opacity = q > p ? ".3" : "1";
    });
    const t = svg.querySelector("[data-hv]");
    if (t) {
      t.textContent = tableauDeBord.fmtNum(A.totaux[p]);
      t.setAttribute("x", (G + (p + 0.5) * bande).toFixed(1));
      t.setAttribute("y", Math.max(Y0 - 4, Y1 - (vals[p] / max) * (Y1 - Y0) - 4).toFixed(1));
      t.style.fill = "var(--ink)";
    }
  }
  function afficherImage(cle, p) {
    const A = animCache.get(cle),
      zone = tableauDeBord.racine.querySelector(`[data-anim="${cle}"]`);
    if (!A || !zone) return false;
    const chart = zone.closest(".chart"),
      svg = chart && chart.querySelector("svg");
    if (!svg) return false;
    if (A.type === "eleves") tableauDeBord.animerEleves(chart, A, p);
    else appliquerImage(svg, A, p);
    chart
      .querySelectorAll(".anim-histo svg")
      .forEach((h) => appliquerHisto(h, h.parentNode.dataset.serie === "2" && A.histo2 ? A.histo2 : A, p));
    A.pos = p;
    etatAnim(cle).date = A.frames[p].date;
    zone.querySelector(".anim-curseur").value = p;
    zone.querySelector(".anim-date").textContent = libelleImage(A, p);
    const leg = chart.querySelector(".anim-jour");
    if (leg) leg.innerHTML = legendeDate(A).replace(/^<span[^>]*>|<\/span>$/g, "");
    return true;
  }
  function arreterLecture(cle) {
    const e = etatAnim(cle);
    clearInterval(e.minuteur);
    e.minuteur = null;
    const bt = tableauDeBord.racine.querySelector(`[data-anim="${cle}"] .anim-bouton`);
    if (bt) {
      bt.textContent = "▶";
      bt.title = "Lecture";
      bt.setAttribute("aria-label", "Lecture");
    }
  }
  function basculerLecture(cle) {
    const e = etatAnim(cle);
    if (e.minuteur) return arreterLecture(cle);
    const A = animCache.get(cle);
    if (!A) return;
    if (A.pos >= A.frames.length - 1) afficherImage(cle, 0); // à la fin : on repart du début
    e.minuteur = setInterval(() => {
      const B = animCache.get(cle); // données du dernier rendu (la page a pu se redessiner)
      if (!B || B.pos >= B.frames.length - 1 || !afficherImage(cle, B.pos + 1) || B.pos >= B.frames.length - 1)
        arreterLecture(cle);
    }, e.vitesse || A.vitesse);
    const bt = tableauDeBord.racine.querySelector(`[data-anim="${cle}"] .anim-bouton`);
    if (bt) {
      bt.textContent = "❚❚";
      bt.title = "Pause";
      bt.setAttribute("aria-label", "Pause");
    }
  }

  // ---- Export : une image par date (titre, date, carte, légende, frise du temps), puis MP4 ou GIF (commun/video.js)
  let videoPromesse = null;
  function chargerVideo() {
    if (window.Video) return Promise.resolve();
    return (videoPromesse =
      videoPromesse ||
      new Promise((ok, ko) => {
        const s = document.createElement("script");
        s.src = new URL(
          "../commun/video.js" + new URL(tableauDeBord.adresseDuScript, location.href).search,
          tableauDeBord.adresseDuScript,
        ).href; // même ?v=<version> que ce fichier
        s.onload = ok;
        s.onerror = () => {
          videoPromesse = null;
          ko(new Error(`module vidéo introuvable (${s.src})`));
        };
        document.head.appendChild(s);
      }));
  }
  function dessinerSvg(src, largeur, hauteur) {
    return new Promise((ok, ko) => {
      const img = new Image();
      img.onload = () => {
        const c = document.createElement("canvas");
        c.width = largeur;
        c.height = hauteur;
        c.getContext("2d").drawImage(img, 0, 0, largeur, hauteur);
        ok(c);
      };
      img.onerror = () => ko(new Error("image de la carte illisible"));
      img.src =
        "data:image/svg+xml;charset=utf-8," +
        encodeURIComponent(src.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F￾￿]/g, ""));
    });
  }
  // image p : dessin de la page copié, état de la date appliqué, en couleurs claires ; largeur et hauteur paires (MP4)
  async function imageAnimation(chart, A, p, largeurCible) {
    if (A.type === "eleves") return tableauDeBord.imageEleves(chart, A, p, largeurCible);
    const svg = chart.querySelector("svg"),
      copie = svg.cloneNode(true);
    appliquerImage(copie, A, p);
    const W0 = Number(svg.getAttribute("width")),
      H0 = Number(svg.getAttribute("height")),
      M = 16,
      W = W0 + 2 * M;
    let carte = copie.innerHTML
      .replace(/<title>[\s\S]*?<\/title>/g, "")
      .replace(/ data-(tip|drill|z|zl|zh)="[^"]*"/g, "");
    carte = tableauDeBord.lightVars(carte).replace(/<text(?![^>]*fill=)/g, '<text fill="#000000"');
    const f = A.frames[p],
      date = libelleImage(A, p);
    let y = 30,
      haut = `<text x="${M}" y="${y}" fill="#161616" style="font-size:17px;font-weight:700">${esc(A.titre)}</text>
  <text x="${W - M}" y="${y}" text-anchor="end" fill="#000091" style="font-size:20px;font-weight:700">${esc(date)}</text>
  <text x="${M}" y="${y + 19}" fill="#555555" style="font-size:12px">${esc(A.mesure)}</text>
  ${f.note ? `<text x="${W - M}" y="${y + 19}" text-anchor="end" fill="#555555" style="font-size:12px">${esc(f.note)}</text>` : ""}`;
    y += 32;
    // légende de la page (sans la ligne de la date, déjà en titre), redessinée sous la carte
    const items = [...chart.querySelectorAll(".legend span:not(.anim-jour)")].map((s) => ({
      i: s.querySelector("i"),
      t: s.textContent.trim(),
      hausse: s.classList.contains("anim-hausse"),
    }));
    let lx = M,
      ly = y + H0 + 22,
      leg = "";
    items.forEach((it) => {
      const w = 18 + it.t.length * 7.2,
        fond = it.i ? tableauDeBord.lightVars(it.i.style.background || "transparent") : "transparent",
        bord = it.hausse ? ` stroke="#d85a30" stroke-width="2"` : "";
      if (lx + w > W - M) {
        lx = M;
        ly += 18;
      }
      leg += `<rect x="${lx}" y="${ly - 9}" width="10" height="10" rx="2" fill="${fond}"${bord}/><text x="${lx + 15}" y="${ly}" fill="#333333">${esc(it.t)}</text>`;
      lx += w + 12;
    });
    // histogramme des dates (s'il est affiché) ou frise du temps : avancée de la date affichée sur la période
    const n = A.frames.length,
      part = n > 1 ? p / (n - 1) : 1,
      larg = W - 2 * M,
      histo = chart.querySelector(".anim-histo svg");
    if (histo) {
      const copieH = histo.cloneNode(true);
      appliquerHisto(copieH, A, p);
      let h = copieH.innerHTML
        .replace(/<title>[\s\S]*?<\/title>/g, "")
        .replace(/ data-(tip|hp|hv|anim-p)(="[^"]*")?/g, "");
      h = tableauDeBord.lightVars(h).replace(/<text(?![^>]*fill=)/g, '<text fill="#333333"');
      const yh = ly + 16,
        hh = Number(histo.getAttribute("height"));
      const H = yh + hh + 22,
        k = largeurCible / W,
        pair = (x) => 2 * Math.round((x * k) / 2);
      const src = `<svg xmlns="http://www.w3.org/2000/svg" width="${pair(W)}" height="${pair(H)}" viewBox="0 0 ${W} ${H}">
    <style>text{font-family:Marianne,Arial,Helvetica,sans-serif;font-size:12px}</style>
    <rect width="100%" height="100%" fill="#ffffff"/>${haut}<g transform="translate(${M},${y})">${carte}</g>${leg}<g transform="translate(${M},${yh})">${h}</g>
    <text x="${W / 2}" y="${H - 8}" text-anchor="middle" fill="#898781" style="font-size:11px">PRISME · tableau de bord · ${esc(tableauDeBord.stamp())}</text></svg>`;
      return dessinerSvg(src, pair(W), pair(H));
    }
    const fy = ly + 22;
    const frise = `<rect x="${M}" y="${fy}" width="${larg}" height="5" rx="2.5" fill="#e1e0d9"/><rect x="${M}" y="${fy}" width="${(larg * part).toFixed(1)}" height="5" rx="2.5" fill="#000091"/>
  <circle cx="${(M + larg * part).toFixed(1)}" cy="${fy + 2.5}" r="6" fill="#000091" stroke="#ffffff" stroke-width="2"/>
  <text x="${M}" y="${fy + 22}" fill="#555555" style="font-size:11px">${esc(tableauDeBord.dateLabel(A.frames[0].date, A.grain))}</text>
  <text x="${W - M}" y="${fy + 22}" text-anchor="end" fill="#555555" style="font-size:11px">${esc(tableauDeBord.dateLabel(A.frames[n - 1].date, A.grain))}</text>
  <text x="${W / 2}" y="${fy + 22}" text-anchor="middle" fill="#898781" style="font-size:11px">PRISME · tableau de bord · ${esc(tableauDeBord.stamp())}</text>`;
    const H = fy + 34,
      k = largeurCible / W,
      pair = (x) => 2 * Math.round((x * k) / 2);
    // dessin à la taille finale (et non agrandi après coup) : traits et chiffres nets
    const src = `<svg xmlns="http://www.w3.org/2000/svg" width="${pair(W)}" height="${pair(H)}" viewBox="0 0 ${W} ${H}">
  <style>text{font-family:Marianne,Arial,Helvetica,sans-serif;font-size:12px}</style>
  <rect width="100%" height="100%" fill="#ffffff"/>${haut}<g transform="translate(${M},${y})">${carte}</g>${leg}${frise}</svg>`;
    return dessinerSvg(src, pair(W), pair(H));
  }
  async function exporterAnimation(b, i, format, bouton) {
    const cle = cleAnim(b, i),
      A = animCache.get(cle),
      zone = tableauDeBord.racine.querySelector(`[data-anim="${cle}"]`),
      chart = zone && zone.closest(".chart");
    if (!A || !chart) {
      tableauDeBord.showMsg("warn", "Animation introuvable : rechargez le tableau de bord.");
      return;
    }
    arreterLecture(cle);
    const libelle = bouton.textContent,
      pos = A.pos,
      vitesse = etatAnim(cle).vitesse || A.vitesse;
    bouton.disabled = true;
    try {
      await chargerVideo();
      const images = [];
      // vidéo des élèves : images intermédiaires (cercles qui grossissent, compteur qui défile), 50 ms chacune
      const inter =
        format === "mp4" && A.type === "eleves" ? Math.max(0, Math.min(8, Math.floor((vitesse * 0.5) / 50))) : 0;
      for (let p = 0; p < A.frames.length; p++) {
        bouton.textContent = `Images ${p + 1}/${A.frames.length}`;
        for (let j = 1; p > 0 && j <= inter; j++) {
          const u = 1 - Math.pow(1 - j / (inter + 1), 3);
          images.push({ canvas: await imageAnimation(chart, A, p - 1 + u, 1920), duree: 50 });
        }
        const canvas = await imageAnimation(chart, A, p, format === "mp4" ? 1920 : 800); // MP4 : ramené à 1 280 px si l'encodeur refuse
        images.push({
          canvas,
          duree: vitesse - (p > 0 ? inter * 50 : 0) + (p === 0 ? 1000 : 0) + (p === A.frames.length - 1 ? 2500 : 0),
        }); // début et fin tenus plus longtemps
      }
      bouton.textContent = "Encodage…";
      const fichier = format === "mp4" ? await window.Video.mp4(images) : await window.Video.gif(images);
      tableauDeBord.triggerDownload(
        new Blob([fichier], { type: "application/octet-stream" }),
        `${tableauDeBord.fileSafe(A.titre || "carte")}.${format}`,
      );
      tableauDeBord.showMsg(
        "ok",
        format === "mp4"
          ? `Vidéo MP4 enregistrée : ${A.frames.length} dates, ${Math.round(images.reduce((s, x) => s + x.duree, 0) / 1000)} s (PowerPoint : Insertion › Vidéo › Cet appareil).`
          : `GIF animé enregistré : ${A.frames.length} dates, ${Math.round(fichier.size / 1024)} ko (Word : Insertion › Images ; il s'anime à l'écran, pas à l'impression).`,
      );
    } catch (e) {
      tableauDeBord.showMsg(
        "err",
        `${format === "mp4" ? "Vidéo MP4" : "GIF animé"} impossible : ${e && e.message ? e.message : e}`,
      );
    } finally {
      bouton.disabled = false;
      bouton.textContent = libelle;
      afficherImage(cle, Math.min(pos, A.frames.length - 1));
    }
  }
  // Réglages de l'animation (onglet Données de l'atelier, sous le type de graphique)
  function animEditor(b, i) {
    if (!(b.cols && b.cols.col && tableauDeBord.isDate(b.cols.col)))
      return `<span class="hint">Animation : mettez une date en « Colonnes » (par jour ou par semaine) pour animer la carte jour après jour.</span>`;
    const a = b.anim || {},
      parJour = (b.cols.grain || "jour") === "jour";
    return `<label title="Une image par date des colonnes : lecture, curseur, vidéo MP4 et GIF animé"><input type="checkbox" data-b="${i}" data-k="anim.actif" ${a.actif ? "checked" : ""}> Animer selon les dates</label>
  ${
    a.actif
      ? `${
          parJour
            ? `<select data-b="${i}" data-k="anim.jours" title="Jours où aucune ligne ne correspond (samedi, vacances…) : une carte vide ferait croire à une accalmie">${tableauDeBord.opt(ANIM_JOURS, a.jours || "sauter")}</select>
    <label><input type="checkbox" data-b="${i}" data-k="anim.weekend" ${a.weekend ? "checked" : ""}> Sans samedis ni dimanches</label>`
            : ""
        }
    <label title="Une barre par date (total du bloc) sous la carte, la date affichée mise en avant ; aussi dans la vidéo et le GIF"><input type="checkbox" data-b="${i}" data-k="anim.histo" ${a.histo !== false ? "checked" : ""}> Histogramme des dates</label>
    <select data-b="${i}" data-k="anim.cumul">${tableauDeBord.opt(
      [
        ["", "valeur de chaque date"],
        ["cumul", "cumul depuis le début"],
      ],
      a.cumul || "",
    )}</select>
    <select data-b="${i}" data-k="anim.vitesse" title="Vitesse proposée au lecteur, qui peut la changer">${tableauDeBord.opt(
      ANIM_VITESSES.map(([v, l]) => [String(v), l]),
      String(a.vitesse || 500),
    )}</select>
    <span class="hint">Couleurs calculées sur toute la période. Dans Word : la carte de la date affichée ; boutons « Vidéo MP4 » (PowerPoint) et « GIF animé » (Word, Tchap) au-dessus de la carte.</span>`
      : ""
  }`;
  }
  Object.assign(tableauDeBord, {
    animation,
    memoriserAnimation,
    libelleImage,
    legendeDate,
    animNote,
    lecteurHtml,
    appliquerImage,
    histoHtml,
    appliquerHisto,
    afficherImage,
    arreterLecture,
    basculerLecture,
    dessinerSvg,
    exporterAnimation,
    animEditor,
    animCache,
    etatAnim,
  });
};
