/* =====================================================================
   Widget « Référentiel des sites » — onglet « File de vérification »
   ---------------------------------------------------------------------
   Traite la table des vérifications du référentiel (classeur File_de_verification.xlsx, onglet « Import – vérifications »,
   importé dans une table « Verifications ») : un point = un regard humain sur un établissement, un site, un campus…
   - table reconnue à ses colonnes (Vérif ID, Objet ID, Statut ; Décision, Valeur retenue, Commentaire, Action…) ;
   - filtres : priorité, famille, type, traitement suggéré, académie (lue sur l'établissement concerné), état
     (à traiter, reportés, traités), mode d'application, texte ; compteur des points à traiter sur l'onglet ;
   - « Ouvrir » : l'établissement ou le site dans la vue « Établissements et sites » (carte, fiche), avec un bandeau
     pour décider sans revenir à la liste ;
   - décisions : Accepter / Refuser / Modifier (valeur retenue saisie) / Reporter ; Statut « Traité » (sauf Reporter) écrit
     si la colonne n'est pas une formule ; « Vérifié par » (user.Name) et la date sont des formules de déclenchement
     sur la décision, posées par le widget à la première décision ;
   - colonne « Action » (JSON, fabriquée avec la file) : ce qui est appliqué au référentiel quand on accepte :
       composante    { id, parent }            Niveau = Composante interne, Établissement de rattachement = parent
       rattachement  { id, parent }            Établissement de rattachement
       retirer       { id, par, resultat }     État « Retiré : …, remplacé par … », Remplacé par, références reportées
                                               (signalements, sites, Membre de, composantes…) sur la ligne qui la remplace ;
                                               ligne absente du référentiel (jamais importée) : rien à écrire
       siege         { id, site?, suggestion } Siège (site choisi dans le bandeau si l'action n'en désigne pas)
       position      { objet, id, lat?, lon? } Latitude / Longitude (clic sur la carte si l'action n'en donne pas)
       maj           { objet, id, champ, valeur } un champ ; la valeur retenue, si elle est saisie, l'emporte
       uai           { id, uai }               UAI ajouté à la liste de l'établissement
       confirmer     { id }                    rien à écrire (le référentiel porte déjà la proposition)
       campus        { id, nom, nomAPreciser, type, commune, lat, lon, surface, sites }
                                               ligne de la table des campus (créée si besoin : Campus_ID, Nom, Type, Commune,
                                               Latitude, Longitude, Surface_ha) et colonne Campus des sites ; la valeur retenue
                                               est le nom du campus (obligatoire si le nom est « à préciser »)
     Sans action (création de composante, campus, nommage…) : « Fait à la main » enregistre seulement la décision.
   - « Accepter la sélection » : points applicables sans saisie, cochés sur la page, avec un aperçu avant écriture ;
     « Accepter les N applicables du filtre » : tous ceux qui répondent aux filtres, toutes pages confondues, écrits par
     lots de 150 avec l'avancement affiché.
   - regroupement par établissement (par défaut) : les points d'une même personne morale (ses composantes, ses sites,
     ses lignes retirées, ses campus) sont présentés ensemble ; « Ouvrir » affiche l'établissement et, dans le bandeau,
     ses points à traiter un par un (Précédent / Suivant, sommaire), la carte cadrée sur les objets du point (sites cités,
     position de l'établissement, coordonnées proposées en pointillé) ; après une décision, le point suivant s'affiche ;
     raccourcis : A accepter, R refuser, P reporter, ← → point précédent / suivant, C recentrer la carte.
   - refus de Grist sur une acceptation : reprise point par point (puis action par action), le message nomme le point et
     l'action refusée ; les autres points sont écrits.
   API : FileVerif.monter(hote) ; FileVerif.recharger() ; hote = { zone, badge, S, ctx(), sites(), relire(), ouvrirEtab(id),
         ouvrirSite(id), bandeau() → élément, placer(rappel), versFile(), dire(texte, classe), focaliser({ sites, etabs, points }) → [sans coordonnées] }.
   ===================================================================== */
(function () {
  "use strict";
  const esc = (s) =>
    String(s == null ? "" : s).replace(
      /[&<>"']/g,
      (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c],
    );
  const norm = (s) =>
    String(s ?? "")
      .normalize("NFD")
      .replace(/[̀-ͯ]/g, "")
      .toLowerCase();
  const cle = (s) =>
    norm(s)
      .replace(/[^a-z0-9]+/g, "_")
      .replace(/^_+|_+$/g, "");
  const refId = (v) =>
    typeof v === "number"
      ? v
      : v && typeof v === "object" && "rowId" in v
        ? v.rowId
        : Array.isArray(v) && v[0] === "R"
          ? v[2]
          : null;
  const nf = (n) => Number(n).toLocaleString("fr-FR");
  const COLS = {
    vid: /^verif_?id$/,
    priorite: /^priorite$/,
    famille: /^famille$/,
    type: /^type$/,
    objet: /^objet$/,
    objetId: /^objet_?id$/,
    libelle: /^libelle$/,
    etab: /^etablissement$/,
    commune: /^commune$/,
    proposition: /^proposition$/,
    effet: /^effet/,
    preuve: /^preuve$/,
    source: /^source$/,
    traitement: /^traitement/,
    sensible: /^sensible$/,
    statut: /^statut$/,
    decision: /^decision$/,
    valeur: /^valeur_?retenue$/,
    commentaire: /^commentaire$/,
    par: /^verifie_?par$/,
    date: /^date$/,
    action: /^action$/,
  };
  const OPS = {
    composante: "composante interne",
    rattachement: "rattachement",
    retirer: "ligne retirée",
    siege: "siège",
    position: "position",
    maj: "champ mis à jour",
    uai: "UAI ajouté",
    confirmer: "confirmation",
    campus: "campus",
  };
  const PAGE = 40,
    PAGE_G = 15,
    CLE_FILTRES = "socle-v2-sites-fv";
  const FILTRES0 = {
    priorite: "",
    famille: "",
    type: "",
    traitement: "",
    acad: "",
    etat: "a_traiter",
    mode: "",
    q: "",
    grouper: "1",
  };

  let H = null,
    fv = null,
    page = 0,
    enCours = false,
    chargement = null,
    bandeauG = null;
  const coches = new Set();
  let filtres = (() => {
    try {
      return { ...FILTRES0, ...JSON.parse(localStorage.getItem(CLE_FILTRES) || "{}") };
    } catch (_) {
      return { ...FILTRES0 };
    }
  })();
  const garderFiltres = () => {
    try {
      localStorage.setItem(CLE_FILTRES, JSON.stringify(filtres));
    } catch (_) {
      /* stockage indisponible */
    }
  };

  /* ---------- lecture ---------- */
  const colsDe = (tm) => {
    const out = {},
      cs = Object.values(tm.colonnes);
    for (const [k, re] of Object.entries(COLS)) {
      const c = cs.find((x) => re.test(cle(x.colId))) || cs.find((x) => re.test(cle(x.label)));
      out[k] = c ? c.colId : null;
    }
    return out;
  };
  function trouverTable(meta) {
    const l = Object.keys(meta)
      .filter((t) => !t.startsWith("_grist"))
      .map((t) => ({ t, c: colsDe(meta[t]) }))
      .filter((x) => x.c.vid && x.c.objetId && x.c.statut);
    return l.sort((a, b) => Number(/verif/i.test(b.t)) - Number(/verif/i.test(a.t)))[0] || null;
  }
  const colCode = (t, re) => {
    const l = Object.keys(t)
      .filter((k) => k !== "id" && Array.isArray(t[k]))
      .map((k) => [k, t[k].filter((x) => typeof x === "string" && re.test(x.trim())).length])
      .filter((x) => x[1] > 0);
    return l.length ? l.sort((a, b) => b[1] - a[1])[0][0] : null;
  };
  async function index(ctx, meta) {
    const te = await grist.docApi.fetchTable(ctx.tEtab),
      I = {
        etab: new Map(),
        codeEtab: new Map(),
        nomE: new Map(),
        acadE: new Map(),
        site: new Map(),
        codeSite: new Map(),
      };
    const kE = colCode(te, /^ETAB-[A-Z]{0,2}\d+$/);
    if (kE)
      te.id.forEach((rid, i) => {
        const k = String(te[kE][i] ?? "").trim();
        if (k) {
          if (!I.etab.has(k)) I.etab.set(k, rid);
          I.codeEtab.set(rid, k);
        }
      });
    if (ctx.ce.nom && te[ctx.ce.nom]) te.id.forEach((rid, i) => I.nomE.set(rid, String(te[ctx.ce.nom][i] ?? "")));
    I.ratt = new Map();
    if (ctx.ce.ratt && te[ctx.ce.ratt])
      te.id.forEach((rid, i) => {
        const r = refId(te[ctx.ce.ratt][i]);
        if (r) I.ratt.set(rid, r);
      });
    const ca = ctx.ce.academie;
    if (ca && te[ca]) {
      let lib = (x) => (x == null ? "" : String(x));
      const cible = H.S.cibleRef((meta[ctx.tEtab].colonnes[ca] || {}).type);
      if (cible && meta[cible]) {
        const ta = await grist.docApi.fetchTable(cible),
          cn =
            Object.keys(ta).find((k) => /^(nom|libelle|academie|intitule)/i.test(k)) ||
            Object.keys(ta).find((k) => k !== "id");
        const m = new Map(ta.id.map((r, i) => [r, String((ta[cn] || [])[i] ?? "")]));
        lib = (x) => m.get(refId(x)) || "";
      }
      te.id.forEach((rid, i) => I.acadE.set(rid, lib(te[ca][i])));
    }
    if (ctx.tSites && ctx.cols && ctx.cols.id) {
      const ts = await grist.docApi.fetchTable(ctx.tSites);
      ts.id.forEach((rid, i) => {
        const k = String((ts[ctx.cols.id] || [])[i] ?? "").trim();
        if (k) {
          if (!I.site.has(k)) I.site.set(k, rid);
          I.codeSite.set(rid, k);
        }
      });
    }
    return I;
  }
  async function charger() {
    const ctx = H.ctx();
    if (!ctx) return;
    const meta = await H.S.lireMeta(),
      tv = trouverTable(meta);
    if (!tv) {
      fv = { absente: true };
      return;
    }
    const d = await grist.docApi.fetchTable(tv.t),
      c = tv.c;
    const v = (k, i) => (c[k] && d[c[k]] ? d[c[k]][i] : null),
      txt = (k, i) => {
        const x = v(k, i);
        return x == null ? "" : String(x).trim();
      };
    const lignes = d.id.map((rid, i) => {
      let action = null,
        erreur = null;
      const a = txt("action", i);
      if (a) {
        try {
          action = JSON.parse(a);
          if (!action || !OPS[action.op]) {
            action = null;
            erreur = "Action inconnue";
          }
        } catch (_) {
          erreur = "Action illisible";
        }
      }
      return {
        rid,
        vid: txt("vid", i),
        priorite: txt("priorite", i),
        famille: txt("famille", i),
        type: txt("type", i),
        objet: txt("objet", i),
        objetId: txt("objetId", i),
        libelle: txt("libelle", i),
        etab: txt("etab", i),
        commune: txt("commune", i),
        proposition: txt("proposition", i),
        effet: txt("effet", i),
        preuve: txt("preuve", i),
        source: txt("source", i),
        traitement: txt("traitement", i),
        sensible: v("sensible", i),
        statut: txt("statut", i),
        decision: txt("decision", i),
        valeur: txt("valeur", i),
        commentaire: txt("commentaire", i),
        par: txt("par", i),
        date: v("date", i),
        action,
        erreur,
      };
    });
    const I = await index(ctx, meta),
      siteE = new Map(H.sites().map((s) => [s.id, s.etab]));
    // personne morale du point : composante → établissement de rattachement, ligne retirée → celle qui la remplace,
    // site ou campus → établissement du (premier) site, sinon l'établissement cité dans la proposition ou la preuve
    const pm = (r) => {
      let p = r;
      const vus = new Set();
      while (p != null && I.ratt.get(p) && !vus.has(p)) {
        vus.add(p);
        p = I.ratt.get(p);
      }
      return p;
    };
    const etabDuPoint = (l) => {
      const a = l.action || {};
      let r =
        a.op === "composante" || a.op === "rattachement"
          ? I.etab.get(a.parent)
          : a.op === "retirer"
            ? I.etab.get(a.par)
            : null;
      if (r == null && /^ETAB-/.test(l.objetId)) r = I.etab.get(l.objetId);
      if (r == null) {
        const sc =
          a.op === "campus"
            ? (a.sites || [])[0]
            : (/SITE-[A-Z]{0,2}\d+/.exec(l.objetId) ||
                /SITE-[A-Z]{0,2}\d+/.exec(`${l.proposition} ${l.preuve}`) ||
                [])[0];
        if (sc) r = siteE.get(I.site.get(sc));
      }
      if (r == null) {
        const c = (/ETAB-[A-Z]{0,2}\d+/.exec(`${l.proposition} ${l.preuve}`) || [])[0];
        if (c) r = I.etab.get(c);
      }
      return r == null ? null : r;
    };
    lignes.forEach((l) => {
      const r = /^ETAB-/.test(l.objetId)
          ? I.etab.get(l.objetId)
          : /^SITE-/.test(l.objetId)
            ? siteE.get(I.site.get(l.objetId))
            : null,
        e = etabDuPoint(l);
      l.groupe = e == null ? null : pm(e);
      l.acad = (r != null ? I.acadE.get(r) : "") || (l.groupe != null ? I.acadE.get(l.groupe) : "") || "";
    });
    const tm = meta[tv.t],
      formule = (k) => !!(c[k] && tm.colonnes[c[k]] && (tm.colonnes[c[k]].isFormula || tm.colonnes[c[k]].formula));
    fv = { table: tv.t, cols: c, meta, lignes, idx: I, statutEcrit: !!c.statut && !formule("statut") };
  }

  /* ---------- état, mode, filtres ---------- */
  const etatDe = (l) =>
    /^trait/.test(norm(l.statut)) ? "traites" : l.decision === "Reporter" ? "reportes" : "a_traiter";
  function modeDe(l) {
    const a = l.action;
    if (!a) return "main";
    if (a.op === "siege" && !a.site) return "saisie";
    if (a.op === "position" && (a.lat == null || a.lon == null)) return "saisie";
    if (a.op === "maj" && a.valeur == null && !l.valeur) return "saisie";
    if (a.op === "campus" && a.nomAPreciser && !l.valeur) return "saisie";
    return "auto";
  }
  const aTraiter = () => (fv && fv.lignes ? fv.lignes.filter((l) => etatDe(l) === "a_traiter").length : 0);
  function filtrer() {
    const q = norm(filtres.q).split(/\s+/).filter(Boolean);
    return fv.lignes
      .filter(
        (l) =>
          (filtres.etat === "tous" || etatDe(l) === filtres.etat) &&
          (!filtres.priorite || l.priorite === filtres.priorite) &&
          (!filtres.famille || l.famille === filtres.famille) &&
          (!filtres.type || l.type === filtres.type) &&
          (!filtres.traitement || l.traitement === filtres.traitement) &&
          (!filtres.acad || l.acad === filtres.acad) &&
          (!filtres.mode || modeDe(l) === filtres.mode) &&
          (!q.length ||
            q.every((m) =>
              norm([l.vid, l.objetId, l.libelle, l.etab, l.commune, l.proposition, l.preuve].join(" ")).includes(m),
            )),
      )
      .sort(
        (a, b) =>
          a.priorite.localeCompare(b.priorite, "fr") ||
          a.famille.localeCompare(b.famille, "fr") ||
          a.type.localeCompare(b.type, "fr") ||
          a.rid - b.rid,
      );
  }
  const options = (k, base) => {
    const n = new Map();
    base.forEach((l) => {
      const v = l[k];
      if (v) n.set(v, (n.get(v) || 0) + 1);
    });
    return [...n].sort((a, b) => a[0].localeCompare(b[0], "fr"));
  };

  /* ---------- affichage ---------- */
  // message dans la liste, et dans la vue « Établissements et sites » quand on y décide (bandeau)
  const dire = (t, cl) => {
    const p = document.getElementById("fv-msg");
    if (p) {
      p.textContent = t;
      p.className = `statut ${cl || ""}`;
    }
    if (!p || H.zone.hidden) H.dire(t, cl);
  };
  function badge() {
    if (H.badge) H.badge.textContent = fv && fv.lignes ? (aTraiter() ? nf(aTraiter()) : "") : "";
  }
  function selectHtml(k, libelle, opts, tous) {
    return `<label>${esc(libelle)} <select data-fvf="${k}"><option value="">${esc(tous || "Tous")}</option>${opts.map(([v, n]) => `<option value="${esc(v)}"${filtres[k] === v ? " selected" : ""}>${esc(v)}${n != null ? ` (${nf(n)})` : ""}</option>`).join("")}</select></label>`;
  }
  function champValeur(l) {
    const a = l.action;
    if (a && a.op === "campus")
      return `<input type="text" data-fvl="valeur" value="${esc(l.valeur)}" placeholder="Nom du campus : ${esc(a.nom || "")}${a.nomAPreciser ? " (à préciser)" : " (proposé)"}" aria-label="Nom du campus retenu">`;
    if (a && a.op !== "maj") return ""; // l'action dit tout : pas de valeur à saisir
    if (!a)
      return `<input type="text" data-fvl="valeur" value="${esc(l.valeur)}" placeholder="Valeur retenue (si Modifier)" aria-label="Valeur retenue ${esc(l.vid)}">`;
    const c = colChamp(a.objet === "site" ? H.ctx().tSites : H.ctx().tEtab, a.champ),
      ch = c && /^Choice/.test(c.type) ? choixDe(c) : null;
    const prop = a.valeur == null ? "" : typeof a.valeur === "boolean" ? (a.valeur ? "oui" : "non") : String(a.valeur),
      val = l.valeur || (ch ? prop : "");
    if (ch && ch.length)
      return `<select data-fvl="valeur" aria-label="${esc(a.champ)} retenu"><option value="">${esc(a.champ)} : choisir…</option>${[...new Set([...ch, ...(val ? [val] : [])])].map((x) => `<option${x === val ? " selected" : ""}>${esc(x)}</option>`).join("")}</select>`;
    return `<input type="text" data-fvl="valeur" value="${esc(val)}" placeholder="${esc(a.champ)}${prop ? ` : ${esc(prop)} (proposé)` : " : à saisir"}" aria-label="${esc(a.champ)} retenu">`;
  }
  function boutons(l, dansBandeau) {
    const m = modeDe(l),
      a = l.action,
      ouvrable =
        /^(ETAB|SITE)-/.test(l.objetId) ||
        /ETAB-[A-Z]{0,2}\d+/.test(l.proposition) ||
        !!(a && a.op === "campus" && (a.sites || []).length);
    const b = [];
    if (!dansBandeau && (ouvrable || l.groupe != null))
      b.push(`<button type="button" class="lien" data-fv="ouvrir">Ouvrir</button>`);
    if (m === "auto" || (m === "saisie" && (a.op === "maj" || a.op === "campus")))
      b.push(
        `<button type="button" data-fv="accepter" title="Écrit dans le référentiel : ${esc(l.effet || OPS[a.op])}">Accepter et appliquer</button>`,
      );
    else if (m === "saisie" && !dansBandeau)
      b.push(
        `<button type="button" data-fv="ouvrir" title="Choisir sur la carte ou dans la liste des sites">Ouvrir pour appliquer</button>`,
      );
    else if (m === "main")
      b.push(
        `<button type="button" data-fv="fait" title="Enregistre seulement la décision : la modification se fait à la main">Fait à la main</button>`,
      );
    b.push(
      `<button type="button" data-fv="refuser">Refuser</button>`,
      `<button type="button" data-fv="reporter">Reporter</button>`,
    );
    return b.join("");
  }
  // outils du bandeau : choix du site du siège, placement sur la carte
  function extraBandeau(l) {
    const a = l.action,
      I = fv.idx;
    if (!a || etatDe(l) === "traites") return "";
    if (a.op === "siege") {
      const r = I.etab.get(a.id),
        ss = H.sites()
          .filter((s) => s.etab === r)
          .sort((x, y) => y.actif - x.actif || x.nom.localeCompare(y.nom, "fr"));
      const sug = a.suggestion ? I.site.get(a.suggestion) : null;
      return ss.length
        ? `<div class="outils"><label>Siège <select data-fvb="site">${ss.map((s) => `<option value="${s.id}"${s.id === sug ? " selected" : ""}>${esc(I.codeSite.get(s.id) || "")} – ${esc(s.nom)}${s.commune ? ` (${esc(s.commune)})` : ""}${s.actif ? "" : " [inactif]"}</option>`).join("")}</select></label>
        <button type="button" data-fvb="siege">Désigner comme siège et accepter</button></div>`
        : `<div class="aide">Aucun site rattaché à l'établissement : ajoutez le site de la direction (lieux IGN, OpenStreetMap, adresse ou clic sur la carte), puis rouvrez ce point.</div>`;
    }
    if (a.op === "position")
      return `<div class="outils"><button type="button" data-fvb="placer">${a.lat == null ? "Placer" : "Replacer"} d'un clic sur la carte et accepter</button>${a.lat != null ? `<span class="aide">ou acceptez les coordonnées proposées (${a.lat}, ${a.lon})</span>` : ""}</div>`;
    return "";
  }
  function itemHtml(l, dansBandeau) {
    const m = modeDe(l),
      et = etatDe(l),
      g = /^1/.test(l.priorite) ? "haute" : /^2/.test(l.priorite) ? "moyenne" : "basse";
    return `<li class="qa-item fv-item${et === "traites" ? " traite" : ""}" data-rid="${l.rid}">
      <div class="fv-tete">${m === "auto" && et !== "traites" && !dansBandeau ? `<input type="checkbox" class="fv-coche" aria-label="Sélectionner ${esc(l.vid)}"${coches.has(l.rid) ? " checked" : ""}>` : ""}
        <span class="qa-g ${g}" title="${esc(l.priorite)}">${esc(l.priorite.split(/\s/)[0] || "?")}</span><strong>${esc(l.type)}</strong>
        <span class="meta">${esc(l.vid)} · ${esc(l.objetId)}${l.libelle ? ` – ${esc(l.libelle)}` : ""}${l.etab && l.etab !== l.libelle ? ` · ${esc(l.etab)}` : ""}${l.commune ? ` · ${esc(l.commune)}` : ""}${l.acad ? ` · ${esc(l.acad)}` : ""}</span>
        ${l.sensible ? `<span class="pastille warn">sensible</span>` : ""}${m === "main" ? `<span class="pastille">à la main</span>` : m === "saisie" ? `<span class="pastille reco">choix à faire</span>` : ""}</div>
      <div>${esc(l.proposition)}</div>
      <div class="meta">${l.effet ? `Effet : ${esc(l.effet)}` : ""}${l.preuve ? ` · ${esc(l.preuve)}` : ""}${l.source ? ` · ${esc(l.source)}` : ""}${l.erreur ? ` · <span class="qe-danger">${esc(l.erreur)}</span>` : ""}</div>
      ${dansBandeau ? extraBandeau(l) : ""}
      ${
        et === "traites"
          ? `<div class="meta">Décision : <strong>${esc(l.decision || "—")}</strong>${l.valeur ? ` (${esc(l.valeur)})` : ""}${l.par ? ` · ${esc(l.par)}` : ""}${l.commentaire ? ` · ${esc(l.commentaire)}` : ""}</div>`
          : `<div class="outils fv-actions">${champValeur(l)}<input type="text" data-fvl="commentaire" value="${esc(l.commentaire)}" placeholder="Commentaire" aria-label="Commentaire ${esc(l.vid)}">${boutons(l, !!dansBandeau)}</div>`
      }
    </li>`;
  }
  function dessiner() {
    const z = H.zone;
    if (!z) return;
    if (!fv) {
      z.innerHTML = `<p class="aide">Chargement de la file de vérification…</p>`;
      return;
    }
    if (fv.erreur) {
      z.innerHTML = `<p class="statut err">${esc(fv.erreur)}</p>`;
      return;
    }
    if (fv.absente) {
      z.innerHTML = `<p class="aide">Aucune table de vérification dans ce document. Importez l'onglet « Import – vérifications » du classeur <em>File_de_verification.xlsx</em>
        dans une table « Verifications » (colonnes Vérif ID, Objet ID, Statut, Décision, Valeur retenue, Commentaire, Action…), puis rouvrez cet onglet.</p>`;
      badge();
      return;
    }
    const base = fv.lignes.filter((l) => filtres.etat === "tous" || etatDe(l) === filtres.etat),
      l = filtrer(),
      grouper = filtres.grouper === "1";
    const groupes = grouper ? grouperPoints(l) : null,
      nbPages = Math.max(1, Math.ceil((grouper ? groupes.length : l.length) / (grouper ? PAGE_G : PAGE)));
    page = Math.min(page, nbPages - 1);
    const gVue = grouper ? groupes.slice(page * PAGE_G, page * PAGE_G + PAGE_G) : null;
    const vue = grouper ? gVue.flatMap((g) => g.points) : l.slice(page * PAGE, page * PAGE + PAGE),
      auto = vue.filter((x) => modeDe(x) === "auto" && etatDe(x) !== "traites");
    for (const r of [...coches]) if (!l.some((x) => x.rid === r)) coches.delete(r);
    const nFiltre = l.filter((x) => modeDe(x) === "auto" && etatDe(x) === "a_traiter").length;
    const parEtat = { a_traiter: 0, reportes: 0, traites: 0 };
    fv.lignes.forEach((x) => parEtat[etatDe(x)]++);
    z.innerHTML = `<p class="aide">Points de la table <strong>${esc(fv.table)}</strong> : ${nf(parEtat.a_traiter)} à traiter, ${nf(parEtat.reportes)} reporté(s), ${nf(parEtat.traites)} traité(s).
        « Accepter et appliquer » écrit la proposition dans le référentiel ; « Ouvrir » montre l'établissement ou le site sur la carte.</p>
      <div class="sites-outils fv-filtres">
        <label>État <select data-fvf="etat">${[
          ["a_traiter", "À traiter"],
          ["reportes", "Reportés"],
          ["traites", "Traités"],
          ["tous", "Tous"],
        ]
          .map(([v, t]) => `<option value="${v}"${filtres.etat === v ? " selected" : ""}>${t}</option>`)
          .join("")}</select></label>
        ${selectHtml("priorite", "Priorité", options("priorite", base), "Toutes")}
        ${selectHtml("famille", "Famille", options("famille", base), "Toutes")}
        ${selectHtml(
          "type",
          "Type",
          options(
            "type",
            base.filter((x) => !filtres.famille || x.famille === filtres.famille),
          ),
        )}
        ${selectHtml("traitement", "Traitement suggéré", options("traitement", base))}
        ${selectHtml("acad", "Académie", options("acad", base), "Toutes")}
        <label>Application <select data-fvf="mode">${[
          ["", "Toutes"],
          ["auto", "Applicable d'un clic"],
          ["saisie", "Choix à faire"],
          ["main", "À la main"],
        ]
          .map(([v, t]) => `<option value="${v}"${filtres.mode === v ? " selected" : ""}>${t}</option>`)
          .join("")}</select></label>
        <label>Texte <input type="search" data-fvf="q" value="${esc(filtres.q)}" placeholder="nom, identifiant, commune…"></label>
        <label>Présentation <select data-fvf="grouper"><option value="1"${grouper ? " selected" : ""}>Par établissement</option><option value=""${grouper ? "" : " selected"}>Point par point</option></select></label>
        <button type="button" class="lien" data-fv-global="raz">Effacer les filtres</button>
      </div>
      <p class="statut" id="fv-msg" role="status"></p>
      <div class="boutons fv-lot"><strong>${nf(l.length)} point(s)${grouper ? `, ${nf(groupes.length)} établissement(s)` : ""}</strong>
        ${auto.length ? `<label><input type="checkbox" data-fv-global="tout"${auto.every((x) => coches.has(x.rid)) ? " checked" : ""}> cocher les ${auto.length} applicables de la page</label>` : ""}
        <button type="button" data-fv-global="lot"${coches.size ? "" : " disabled"}>Accepter la sélection (${coches.size})</button>
        ${nFiltre ? `<button type="button" data-fv-global="filtre" title="Tous les points applicables d'un clic qui répondent aux filtres, sur toutes les pages">Accepter les ${nf(nFiltre)} applicables du filtre</button>` : ""}
        <button type="button" class="lien" data-fv-global="recharger">Relire la table</button></div>
      ${!vue.length ? `<p class="vide">Aucun point pour ces filtres.</p>` : grouper ? `<ul class="qa-liste fv-liste">${gVue.map(groupeHtml).join("")}</ul>` : `<ul class="qa-liste fv-liste">${vue.map((x) => itemHtml(x, false)).join("")}</ul>`}
      ${nbPages > 1 ? `<div class="boutons"><button type="button" data-fv-page="-1"${page ? "" : " disabled"}>← Précédents</button> page ${page + 1} / ${nbPages} <button type="button" data-fv-page="1"${page < nbPages - 1 ? "" : " disabled"}>Suivants →</button></div>` : ""}`;
    lier(z);
    badge();
  }
  function lier(z) {
    z.querySelectorAll("[data-fvf]").forEach((e) =>
      e.addEventListener(e.tagName === "INPUT" ? "change" : "change", () => {
        filtres[e.dataset.fvf] = e.value;
        if (e.dataset.fvf === "famille") filtres.type = "";
        page = 0;
        garderFiltres();
        dessiner();
      }),
    );
    z.querySelectorAll("[data-fv-page]").forEach((b) =>
      b.addEventListener("click", () => {
        page += +b.dataset.fvPage;
        dessiner();
        z.scrollIntoView({ block: "start" });
      }),
    );
    z.querySelectorAll("[data-fv-global]").forEach((b) =>
      b.addEventListener(b.type === "checkbox" ? "change" : "click", async () => {
        const k = b.dataset.fvGlobal;
        if (k === "raz") {
          filtres = { ...FILTRES0 };
          garderFiltres();
          page = 0;
          dessiner();
        }
        if (k === "recharger") {
          await recharger();
        }
        if (k === "tout") {
          z.querySelectorAll(".fv-item").forEach((li) => {
            const c = li.querySelector(".fv-coche");
            if (c) {
              if (b.checked) coches.add(+li.dataset.rid);
              else coches.delete(+li.dataset.rid);
            }
          });
          dessiner();
        }
        if (k === "lot") await accepterLot();
        if (k === "filtre") await accepterFiltre();
      }),
    );
    z.querySelectorAll("[data-fv-groupe]").forEach((b) =>
      b.addEventListener("click", async () => {
        const g = b.dataset.fvGroupe === "" ? null : +b.dataset.fvGroupe;
        if (b.dataset.act === "ouvrir") {
          if (g != null && H.ouvrirEtab(g)) bandeauGroupe(g, null);
          else dire("Établissement introuvable dans le référentiel (ligne retirée ?).", "err");
        }
        if (b.dataset.act === "lot") await accepterGroupe(g, false);
      }),
    );
    z.querySelectorAll(".fv-item").forEach((li) => {
      const l = fv.lignes.find((x) => x.rid === +li.dataset.rid);
      if (!l) return;
      const c = li.querySelector(".fv-coche");
      if (c)
        c.addEventListener("change", () => {
          if (c.checked) coches.add(l.rid);
          else coches.delete(l.rid);
          const b = z.querySelector("[data-fv-global=lot]");
          if (b) {
            b.disabled = !coches.size;
            b.textContent = `Accepter la sélection (${coches.size})`;
          }
        });
      lierItem(li, l, false);
    });
  }
  /* ---------- regroupement par établissement ---------- */
  const nomGroupe = (g) =>
    g == null
      ? "Sans établissement identifié"
      : `${fv.idx.nomE.get(g) || `ligne ${g}`}${fv.idx.codeEtab.get(g) ? ` (${fv.idx.codeEtab.get(g)})` : ""}`;
  function grouperPoints(l) {
    const m = new Map();
    l.forEach((x) => {
      if (!m.has(x.groupe)) m.set(x.groupe, []);
      m.get(x.groupe).push(x);
    });
    return [...m]
      .map(([g, points]) => ({ g, points, prio: points.map((x) => x.priorite).sort()[0] || "", nom: nomGroupe(g) }))
      .sort(
        (a, b) =>
          (a.g == null) - (b.g == null) ||
          a.prio.localeCompare(b.prio, "fr") ||
          b.points.length - a.points.length ||
          a.nom.localeCompare(b.nom, "fr"),
      );
  }
  const applicables = (points) => points.filter((x) => modeDe(x) === "auto" && etatDe(x) === "a_traiter");
  function groupeHtml(G) {
    const k = applicables(G.points).length;
    return `<li class="fv-groupe"><div class="fv-groupe-tete"><strong>${esc(G.nom)}</strong> <span class="meta">${nf(G.points.length)} point(s)${k ? ` · ${k} applicable(s) d'un clic` : ""}</span>
      ${G.g != null ? `<button type="button" class="lien" data-fv-groupe="${G.g}" data-act="ouvrir">Ouvrir l'établissement et ses points</button>` : ""}
      ${k > 1 ? `<button type="button" data-fv-groupe="${G.g == null ? "" : G.g}" data-act="lot">Accepter les ${k} applicables</button>` : ""}</div>
      <ul class="qa-liste">${G.points.map((x) => itemHtml(x, false)).join("")}</ul></li>`;
  }
  // tous les points à traiter d'un établissement, appliqués ensemble (aperçu avant écriture)
  async function accepterGroupe(g, dansBandeau) {
    const l = applicables(fv.lignes.filter((x) => x.groupe === g));
    if (!l.length) return;
    const n = new Map();
    l.forEach((x) => n.set(x.action.op, (n.get(x.action.op) || 0) + 1));
    if (
      !confirm(
        `${nomGroupe(g)} : accepter et appliquer ${nf(l.length)} point(s) (${[...n].map(([op, k]) => `${nf(k)} ${OPS[op]}`).join(", ")}) ?`,
      )
    )
      return;
    await appliquer(l, {}, dansBandeau);
  }

  // champs et boutons d'un point (liste ou bandeau)
  function lierItem(racine, l, dansBandeau) {
    racine.querySelectorAll("[data-fvl]").forEach((e) =>
      e.addEventListener("change", async () => {
        const k = e.dataset.fvl,
          v = e.value.trim();
        if (v === l[k]) return;
        try {
          await ecrire([["UpdateRecord", fv.table, l.rid, { [fv.cols[k] || (await colonneTexte(k))]: v }]]);
          l[k] = v;
        } catch (err) {
          dire(`Non enregistré : ${err.message || err}`, "err");
        }
      }),
    );
    racine.querySelectorAll("[data-fv]").forEach((b) =>
      b.addEventListener("click", async () => {
        const k = b.dataset.fv,
          vals = {};
        racine.querySelectorAll("[data-fvl]").forEach((e) => {
          vals[e.dataset.fvl] = e.value.trim();
        });
        Object.assign(l, vals);
        if (k === "ouvrir") {
          ouvrir(l);
          return;
        }
        if (k === "accepter") await appliquer([l], {}, dansBandeau);
        else await decider(l, k === "fait" ? "Accepter" : k === "refuser" ? "Refuser" : "Reporter", dansBandeau);
      }),
    );
  }

  /* ---------- écritures dans la table des vérifications ---------- */
  const ecrire = async (acts) => {
    for (let k = 0; k < acts.length; k += 400) await grist.docApi.applyUserActions(acts.slice(k, k + 400));
  };
  const decrire = (a) =>
    `${a[0]} ${a[1]}${typeof a[2] === "number" ? ` ligne ${a[2]}` : ""}${a[3] && typeof a[3] === "object" && !Array.isArray(a[3]) ? ` (${Object.keys(a[3]).join(", ")})` : ""}`;
  // écriture d'un point : d'un bloc, sinon action par action (mises à jour idempotentes) ; l'erreur nomme l'action refusée
  async function ecrireDetaille(acts) {
    try {
      await ecrire(acts);
    } catch (err) {
      if (acts.length < 2)
        throw new Error(`${err.message || err}${acts.length ? ` — action refusée : ${decrire(acts[0])}` : ""}`);
      for (const a of acts) {
        try {
          await grist.docApi.applyUserActions([a]);
        } catch (e) {
          throw new Error(`${e.message || e} — action refusée : ${decrire(a)}`);
        }
      }
    }
  }
  const choixDe = (c) => {
    try {
      return (JSON.parse(c.widgetOptions || "{}").choices || []).map(String);
    } catch (_) {
      return [];
    }
  };
  async function etendreChoix(table, colId, valeurs) {
    const c = (await H.S.lireMeta())[table].colonnes[colId];
    if (!c || !/^Choice/.test(c.type)) return;
    const ch = choixDe(c),
      manque = valeurs.filter((v) => v != null && v !== "" && !ch.includes(String(v)));
    if (!manque.length) return;
    let wo = {};
    try {
      wo = JSON.parse(c.widgetOptions || "{}");
    } catch (_) {
      /* options illisibles */
    }
    wo.choices = [...ch, ...manque.map(String)];
    await grist.docApi.applyUserActions([["ModifyColumn", table, colId, { widgetOptions: JSON.stringify(wo) }]]);
  }
  async function colonneTexte(k) {
    const def = {
      decision: ["Decision", "Décision"],
      valeur: ["Valeur_retenue", "Valeur retenue"],
      commentaire: ["Commentaire", "Commentaire"],
    }[k];
    await grist.docApi.applyUserActions([
      ["AddColumn", fv.table, def[0], { type: "Text", isFormula: false, label: def[1], untieColIdFromLabel: true }],
    ]);
    fv.meta = await H.S.lireMeta();
    fv.cols = colsDe(fv.meta[fv.table]);
    return fv.cols[k];
  }
  // première décision : colonnes de décision, « Vérifié par » et date en formules de déclenchement sur la décision
  async function preparer() {
    if (fv.pret) return;
    for (const k of ["decision", "valeur", "commentaire"]) if (!fv.cols[k]) await colonneTexte(k);
    // Grist refuse recalcDeps dans AddColumn / ModifyColumn (« AssertionError ») : colonnes créées d'abord, puis formule de
    // déclenchement posée sur la métadonnée de la colonne (_grist_Tables_column), comme le fait Grist lui-même
    const t = fv.table;
    try {
      let tm = fv.meta[t];
      const cd = fv.cols.date && tm.colonnes[fv.cols.date];
      const defs = [
        ["par", "Verifie_par", "Vérifié par", "Text", "user.Name", (c) => /^(Text|Any)/.test(c.type)],
        [
          "date",
          "Date",
          "Date",
          "Date",
          cd && /^DateTime/.test(cd.type) ? "NOW()" : "TODAY()",
          (c) => /^Date/.test(c.type),
        ],
      ];
      const ajouts = defs
        .filter(([k]) => !fv.cols[k])
        .map(([, id, label, type]) => [
          "AddColumn",
          t,
          id,
          { type, isFormula: false, label, untieColIdFromLabel: true },
        ]);
      if (ajouts.length) {
        await grist.docApi.applyUserActions(ajouts);
        fv.meta = await H.S.lireMeta();
        fv.cols = colsDe(fv.meta[t]);
        tm = fv.meta[t];
      }
      const dep = ["L", tm.colonnes[fv.cols.decision].ref],
        maj = [];
      for (const [k, , , , formule, typeOk] of defs) {
        const c = fv.cols[k] && tm.colonnes[fv.cols[k]];
        if (c && !c.isFormula && !c.formula && typeOk(c))
          maj.push([
            "UpdateRecord",
            "_grist_Tables_column",
            c.ref,
            { formula: formule, recalcWhen: 0, recalcDeps: dep },
          ]);
      }
      if (maj.length) await grist.docApi.applyUserActions(maj);
    } catch (err) {
      // sans formules de déclenchement, les décisions s'enregistrent quand même (date écrite par le widget si possible)
      dire(
        `« Vérifié par » et « Date » non automatisés (${err.message || err}) : les décisions sont enregistrées sans eux.`,
        "err",
      );
    }
    if (fv.cols.decision) await etendreChoix(t, fv.cols.decision, ["Accepter", "Refuser", "Modifier", "Reporter"]);
    if (fv.statutEcrit) await etendreChoix(t, fv.cols.statut, ["À traiter", "Traité"]);
    fv.meta = await H.S.lireMeta();
    fv.cols = colsDe(fv.meta[t]);
    const c2 = fv.cols.date && fv.meta[t].colonnes[fv.cols.date];
    fv.dateEcrite = !!(c2 && !c2.isFormula && !c2.formula); // colonne Date en texte : date écrite par le widget
    fv.pret = true;
  }
  function champsDecision(l, decision) {
    const c = fv.cols,
      f = { [c.decision]: decision };
    if (fv.statutEcrit)
      f[c.statut] =
        decision === "Reporter" ? (etatDe(l) === "traites" || !l.statut ? "À traiter" : l.statut) : "Traité";
    if (fv.dateEcrite) f[c.date] = new Date().toISOString().slice(0, 10);
    if (l.valeur && c.valeur && decision !== "Refuser" && decision !== "Reporter") f[c.valeur] = l.valeur;
    if (c.commentaire) f[c.commentaire] = l.commentaire || "";
    return f;
  }
  async function decider(l, decision, dansBandeau) {
    if (enCours) return;
    enCours = true;
    try {
      await preparer();
      if (decision === "Accepter" && l.valeur && l.action == null) decision = "Modifier";
      await ecrire([["UpdateRecord", fv.table, l.rid, champsDecision(l, decision)]]);
      coches.delete(l.rid);
      await apresEcriture(
        `${l.vid} : ${decision === "Reporter" ? "reporté" : decision === "Refuser" ? "refusé" : "décision enregistrée"}.`,
        dansBandeau,
        "ok",
      );
    } catch (err) {
      dire(`Décision non enregistrée : ${err.message || err}`, "err");
    }
    enCours = false;
  }
  async function apresEcriture(msg, dansBandeau, cl) {
    await charger();
    if (dansBandeau) {
      // bandeau d'un établissement : point suivant (dans l'ordre affiché) tant qu'il lui reste des points à traiter
      const g = bandeauG ? bandeauG.groupe : null,
        ordre = bandeauG ? bandeauG.ordre : [],
        i = bandeauG ? ordre.indexOf(bandeauG.courant) : -1;
      const reste = (r) => {
        const x = fv.lignes.find((y) => y.rid === r);
        return !!x && x.groupe === g && etatDe(x) === "a_traiter";
      };
      const suivant = [...ordre.slice(i + 1), ...ordre.slice(0, Math.max(i, 0))].find(reste);
      if (g != null && (suivant != null || fv.lignes.some((x) => x.groupe === g && etatDe(x) === "a_traiter")))
        bandeauGroupe(g, suivant ?? null);
      else fermerBandeau();
    }
    dessiner();
    dire(msg, cl);
  }

  /* ---------- application au référentiel ---------- */
  function colChamp(table, champ) {
    const tm = fv.meta[table];
    if (!tm) return null;
    const k = cle(champ);
    return Object.values(tm.colonnes).find((c) => !c.isFormula && (cle(c.colId) === k || cle(c.label) === k)) || null;
  }
  const colRe = (table, re, type) => {
    const tm = fv.meta[table];
    return tm
      ? (Object.values(tm.colonnes).find((c) => !c.isFormula && re.test(c.colId) && (!type || c.type === type)) || {})
          .colId || null
      : null;
  };
  // colonnes nécessaires aux actions choisies, créées si besoin (État, Remplacé par, Siège, Niveau, rattachement, champ d'une mise à jour)
  async function assurerColonnes(lignes) {
    const ctx = H.ctx(),
      tE = ctx.tEtab,
      acts = [],
      ops = new Set(lignes.map((l) => l.action.op)),
      aj = (t, id, label, type) =>
        acts.push(["AddColumn", t, id, { type, isFormula: false, label, untieColIdFromLabel: true }]);
    if (ops.has("retirer") && !ctx.ce.etat) aj(tE, "Etat", "État", "Text");
    if (ops.has("retirer") && !colRe(tE, /^remplace_?par$/i, `Ref:${tE}`))
      aj(tE, "Remplace_par", "Remplacé par", `Ref:${tE}`);
    if ((ops.has("composante") || ops.has("rattachement")) && !ctx.ce.ratt)
      aj(tE, "Rattachement", "Établissement de rattachement", `Ref:${tE}`);
    if (ops.has("composante") && !ctx.ce.niveau) aj(tE, "Niveau", "Niveau", "Choice");
    if (ops.has("siege") && ctx.tSites && !colRe(tE, /^siege$/i, `Ref:${ctx.tSites}`))
      aj(tE, "Siege", "Siège", `Ref:${ctx.tSites}`);
    if (ops.has("campus")) {
      if (!ctx.tSites) throw new Error("référentiel des sites absent : un campus regroupe des sites");
      let tC = tableCampus();
      if (!tC) {
        tC = fv.meta.Campus ? "Campus_ESR" : "Campus";
        await grist.docApi.applyUserActions([
          [
            "AddTable",
            tC,
            [
              ["Campus_ID", "Text"],
              ["Nom", "Text"],
              ["Type", "Text"],
              ["Commune", "Text"],
              ["Latitude", "Numeric"],
              ["Longitude", "Numeric"],
              ["Surface_ha", "Numeric"],
            ].map(([id, type]) => ({ id, type, isFormula: false })),
          ],
        ]);
        fv.meta = await H.S.lireMeta();
      }
      if (!colRe(ctx.tSites, /^campus$/i)) aj(ctx.tSites, "Campus", "Campus", `Ref:${tC}`);
    }
    for (const l of lignes) {
      const a = l.action;
      if (a.op !== "maj") continue;
      const t = a.objet === "site" ? ctx.tSites : tE;
      if (t && !colChamp(t, a.champ) && !acts.some((x) => x[1] === t && cle(x[3].label) === cle(a.champ)))
        aj(
          t,
          cle(a.champ).replace(/^./, (x) => x.toUpperCase()),
          a.champ,
          typeof a.valeur === "boolean" ? "Bool" : "Text",
        );
    }
    if (acts.length) {
      await grist.docApi.applyUserActions(acts);
      await H.relire();
      fv.meta = await H.S.lireMeta();
    }
  }
  // table des campus : une colonne Campus_ID (ou « Campus ID »)
  const tableCampus = () =>
    Object.keys(fv.meta).find(
      (t) =>
        !t.startsWith("_grist") && Object.values(fv.meta[t].colonnes).some((c) => /^campus_?id$/i.test(cle(c.colId))),
    ) || null;
  // campus : lignes créées avant les autres écritures (leur identifiant de ligne sert aux références des sites)
  async function preparerCampus(lignes, rS, erreurs) {
    const lc = lignes.filter((l) => l.action.op === "campus"),
      out = new Map();
    if (!lc.length) return out;
    const tC = tableCampus(),
      tm = fv.meta[tC],
      col = (re) => (Object.values(tm.colonnes).find((c) => !c.isFormula && re.test(cle(c.colId))) || {}).colId || null;
    const cc = {
      id: col(/^campus_?id$/),
      nom: col(/^nom/),
      type: col(/^type$/),
      commune: col(/^commune$/),
      lat: col(/^lat/),
      lon: col(/^lon/),
      surface: col(/^surface/),
    };
    const d = await grist.docApi.fetchTable(tC),
      parCode = new Map((d[cc.id] || []).map((k, i) => [String(k ?? "").trim(), d.id[i]]));
    const nouveaux = [],
      maj = [];
    for (const l of lc) {
      const a = l.action;
      try {
        const nom = l.valeur || (a.nomAPreciser ? "" : a.nom);
        if (!nom) throw new Error("saisissez le nom du campus (valeur retenue)");
        const sitesL = (a.sites || []).map(rS);
        const f = { [cc.id]: a.id };
        if (cc.nom) f[cc.nom] = nom;
        if (cc.type && a.type) f[cc.type] = a.type;
        if (cc.commune && a.commune) f[cc.commune] = a.commune;
        if (cc.lat && a.lat != null) f[cc.lat] = a.lat;
        if (cc.lon && a.lon != null) f[cc.lon] = a.lon;
        if (cc.surface && a.surface != null) f[cc.surface] = a.surface;
        const r = parCode.get(a.id);
        if (r != null) maj.push(["UpdateRecord", tC, r, f]);
        else nouveaux.push({ l, f });
        out.set(l.rid, { code: a.id, ligne: r, sites: sitesL });
      } catch (err) {
        erreurs.push({ l, msg: err.message || String(err) });
        l._erreur = true;
      }
    }
    if (nouveaux.length) {
      const rv = await grist.docApi.applyUserActions(nouveaux.map((x) => ["AddRecord", tC, null, x.f]));
      nouveaux.forEach((x, k) => {
        out.get(x.l.rid).ligne = rv && rv.retValues ? rv.retValues[k] : null;
      });
    }
    if (maj.length) await grist.docApi.applyUserActions(maj);
    return out;
  }
  const convertir = (c, v) => {
    if (!c) return v;
    if (c.type === "Bool") return typeof v === "boolean" ? v : !/^(non|faux|false|0|)$/i.test(String(v).trim());
    if (/^(Numeric|Int)$/.test(c.type)) {
      const n = parseFloat(String(v).replace(",", "."));
      return isNaN(n) ? v : n;
    }
    return typeof v === "boolean" ? (v ? "Oui" : "Non") : v;
  };
  // actions Grist pour une liste de points ; surcharge : { site, lat, lon } choisis dans le bandeau
  async function preparerActions(lignes, surcharge = {}) {
    const ctx = H.ctx(),
      I = fv.idx,
      ce = ctx.ce,
      cs = ctx.cols || {},
      tE = ctx.tEtab,
      tS = ctx.tSites;
    const rE = (code) => {
      const r = I.etab.get(code);
      if (r == null) throw new Error(`${code} absent du référentiel des établissements`);
      return r;
    };
    const rS = (code) => {
      const r = I.site.get(code);
      if (r == null) throw new Error(`${code} absent du référentiel des sites`);
      return r;
    };
    const champsE = new Map(),
      champsS = new Map(),
      vers = new Map(),
      choix = [],
      ok = [],
      erreurs = [];
    let absents = 0;
    const maj = (m, rid, f) => m.set(rid, Object.assign(m.get(rid) || {}, f));
    const cRemp = colRe(tE, /^remplace_?par$/i, `Ref:${tE}`),
      cSiege = tS ? colRe(tE, /^siege$/i, `Ref:${tS}`) : null;
    const campus = await preparerCampus(lignes, rS, erreurs),
      cCampus = tS
        ? fv.meta[tS] && Object.values(fv.meta[tS].colonnes).find((c) => !c.isFormula && /^campus$/i.test(c.colId))
        : null;
    for (const l of lignes) {
      const a = { ...l.action, ...surcharge };
      if (l._erreur) {
        delete l._erreur;
        continue;
      }
      try {
        if (a.op === "composante" || a.op === "rattachement") {
          const r = rE(a.id),
            p = rE(a.parent);
          if (r === p) throw new Error("rattachement à soi-même");
          const f = { [ce.ratt]: p };
          if (a.op === "composante" && ce.niveau) {
            f[ce.niveau] = "Composante interne";
            choix.push([tE, ce.niveau, "Composante interne"]);
          }
          maj(champsE, r, f);
        } else if (a.op === "retirer" && !I.etab.has(a.id)) {
          // ligne jamais importée dans ce référentiel (ajouts Atlas, Annuaire…) : rien à retirer ni à reporter,
          // pourvu que la ligne qui la remplace y soit
          rE(a.par);
          absents++;
        } else if (a.op === "retirer") {
          const r = rE(a.id),
            p = rE(a.par);
          if (r === p) throw new Error("remplacée par elle-même");
          const nom = I.nomE.get(p) || "",
            f = {
              [ce.etat]: `Retiré : ${a.resultat ? a.resultat + ", " : ""}remplacé par ${a.par}${nom ? ` (${nom})` : ""}`,
            };
          if (cRemp) f[cRemp] = p;
          maj(champsE, r, f);
          vers.set(r, p);
        } else if (a.op === "siege") {
          if (!cSiege) throw new Error("référentiel des sites absent");
          const s = typeof a.site === "number" ? a.site : a.site ? rS(a.site) : null;
          if (s == null) throw new Error("choisissez le site du siège");
          maj(champsE, rE(a.id), { [cSiege]: s });
        } else if (a.op === "position") {
          const lat = +a.lat,
            lon = +a.lon;
          if (a.lat == null || a.lon == null || isNaN(lat) || isNaN(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180)
            throw new Error("coordonnées à choisir sur la carte");
          if (a.objet === "site") {
            if (!cs.lat || !cs.lon) throw new Error("colonnes Latitude / Longitude absentes du référentiel des sites");
            maj(champsS, rS(a.id), {
              [cs.lat]: +lat.toFixed(6),
              [cs.lon]: +lon.toFixed(6),
              ...(cs.precision
                ? {
                    [cs.precision]:
                      surcharge.lat != null ? "Placé sur la carte" : "Coordonnées proposées (file de vérification)",
                  }
                : {}),
            });
          } else {
            if (!ce.lat || !ce.lon) throw new Error("colonnes Latitude / Longitude absentes du référentiel");
            maj(champsE, rE(a.id), { [ce.lat]: +lat.toFixed(6), [ce.lon]: +lon.toFixed(6) });
          }
        } else if (a.op === "maj") {
          const t = a.objet === "site" ? tS : tE,
            c = colChamp(t, a.champ);
          if (!c) throw new Error(`colonne « ${a.champ} » absente`);
          const v = l.valeur !== "" && l.valeur != null ? l.valeur : a.valeur;
          if (v == null || v === "") throw new Error(`choisissez la valeur de « ${a.champ} »`);
          const val = convertir(c, v);
          if (/^Choice/.test(c.type)) choix.push([t, c.colId, val]);
          maj(a.objet === "site" ? champsS : champsE, a.objet === "site" ? rS(a.id) : rE(a.id), { [c.colId]: val });
        } else if (a.op === "uai") {
          const c = colChamp(tE, "UAI") || colChamp(tE, "Identifiant(s) UAI");
          if (!c) throw new Error("colonne UAI absente");
          const r = rE(a.id),
            d = await grist.docApi.fetchTable(tE),
            act = String((d[c.colId] || [])[d.id.indexOf(r)] ?? "").trim();
          const l2 = act.split(/\s*[,;|]\s*/).filter(Boolean);
          if (!l2.includes(a.uai)) maj(champsE, r, { [c.colId]: [...l2, a.uai].join(act.includes(";") ? "; " : ", ") });
        } else if (a.op === "confirmer") {
          rE(a.id);
        } else if (a.op === "campus") {
          const c = campus.get(l.rid);
          if (!c || c.ligne == null) throw new Error("campus non créé");
          const v = /^Ref:/.test(cCampus.type) ? c.ligne : c.code;
          c.sites.forEach((r) => maj(champsS, r, { [cCampus.colId]: v }));
        }
        ok.push(l);
      } catch (err) {
        erreurs.push({ l, msg: err.message || String(err) });
      }
    }
    for (const [t, col, v] of choix) await etendreChoix(t, col, [v]);
    const acts = [
      ...[...champsE].map(([r, f]) => ["UpdateRecord", tE, r, f]),
      ...[...champsS].map(([r, f]) => ["UpdateRecord", tS, r, f]),
    ];
    // références vers les lignes retirées : sites, signalements, composantes, Membre de… reportés sur la ligne qui les remplace
    let nRefs = 0;
    if (vers.size) {
      const refs = await window.References.chercher(fv.meta, tE, new Set(vers.keys()), {
        exclure: (t, c) => t === tE && c === cRemp,
      });
      const ra = window.References.actions(refs, vers);
      nRefs = ra.length;
      // site dont la composante devient l'établissement lui-même : composante effacée
      if (tS && cs.comp) {
        const siteEtab = new Map(H.sites().map((s) => [s.id, s.etab]));
        ra.filter((x) => x[1] === tS && cs.etab in x[3]).forEach((x) => siteEtab.set(x[2], x[3][cs.etab]));
        ra.forEach((x) => {
          if (x[1] === tS && cs.comp in x[3] && x[3][cs.comp] === siteEtab.get(x[2])) x[3][cs.comp] = 0;
        });
      }
      acts.push(...ra);
    }
    return { acts, ok, erreurs, nRefs, absents };
  }
  // un lot : modifications du référentiel et décisions d'un bloc ; refus de Grist (rien n'a été écrit) : point par point,
  // référentiel puis décision, une action à la fois si besoin, pour écrire ce qui passe et dire ce qui bloque
  async function appliquerLot(lignes, surcharge) {
    const p = await preparerActions(lignes, surcharge);
    const decision = (l) => {
      if (surcharge.site != null && fv.cols.valeur)
        l.valeur = fv.idx.codeSite.get(surcharge.site) || String(surcharge.site);
      if (surcharge.lat != null && fv.cols.valeur)
        l.valeur = `${(+surcharge.lat).toFixed(6)}, ${(+surcharge.lon).toFixed(6)}`;
      const modif =
        (l.action.op === "maj" && l.valeur && String(l.valeur) !== String(l.action.valeur)) ||
        (l.action.op === "campus" && l.valeur && l.valeur !== l.action.nom);
      return ["UpdateRecord", fv.table, l.rid, champsDecision(l, modif ? "Modifier" : "Accepter")];
    };
    let ok = p.ok,
      nRefs = p.nRefs;
    if (!p.ok.length) return { ok: [], erreurs: p.erreurs, nRefs: 0, absents: 0 };
    try {
      await ecrire([...p.acts, ...p.ok.map(decision)]);
    } catch (err) {
      ok = [];
      nRefs = 0;
      for (const l of p.ok) {
        try {
          const q = await preparerActions([l], surcharge);
          if (!q.ok.length) {
            p.erreurs.push(...q.erreurs);
            continue;
          }
          await ecrireDetaille(q.acts);
          await ecrire([decision(l)]);
          ok.push(l);
          nRefs += q.nRefs;
        } catch (e) {
          p.erreurs.push({ l, msg: e.message || String(e) });
        }
      }
    }
    return { ok, erreurs: p.erreurs, nRefs, absents: p.absents };
  }
  const TAILLE_LOT = 150;
  async function appliquer(lignes, surcharge, dansBandeau) {
    if (enCours) return;
    enCours = true;
    let etape = "préparation de la table des vérifications";
    try {
      await preparer();
      etape = "colonnes du référentiel";
      await assurerColonnes(lignes);
      etape = "écriture";
      // par lots de 150 points : une acceptation en masse avance lot par lot, chaque lot est écrit d'un bloc
      const bilan = { ok: [], erreurs: [], nRefs: 0, absents: 0 },
        nLots = Math.ceil(lignes.length / TAILLE_LOT);
      for (let k = 0; k < nLots; k++) {
        if (nLots > 1) dire(`Acceptation en cours : lot ${k + 1} / ${nLots} (${nf(bilan.ok.length)} point(s) écrits)…`);
        const r = await appliquerLot(lignes.slice(k * TAILLE_LOT, (k + 1) * TAILLE_LOT), surcharge);
        bilan.ok.push(...r.ok);
        bilan.erreurs.push(...r.erreurs);
        bilan.nRefs += r.nRefs;
        bilan.absents += r.absents;
        r.ok.forEach((l) => coches.delete(l.rid));
      }
      if (!bilan.ok.length && bilan.erreurs.length) {
        dire(`Non appliqué : ${listeErreurs(bilan.erreurs)}.`, "err");
        enCours = false;
        return;
      }
      await H.relire();
      await apresEcriture(
        `${nf(bilan.ok.length)} point(s) accepté(s) et appliqué(s)${bilan.nRefs ? `, ${nf(bilan.nRefs)} référence(s) reportée(s)` : ""}${bilan.absents ? ` (dont ${nf(bilan.absents)} ligne(s) à retirer absente(s) du référentiel : rien à écrire)` : ""}.` +
          (bilan.erreurs.length
            ? ` Non appliqués (${nf(bilan.erreurs.length)}) : ${listeErreurs(bilan.erreurs)}.`
            : ""),
        dansBandeau && bilan.ok.length > 0,
        bilan.erreurs.length ? "err" : "ok",
      );
    } catch (err) {
      dire(`Non appliqué (${etape}) : ${err.message || err}`, "err");
    }
    enCours = false;
  }
  const listeErreurs = (e) =>
    e
      .slice(0, 25)
      .map((x) => `${x.l.vid} – ${x.l.type} (${x.msg})`)
      .join(" ; ") + (e.length > 25 ? ` ; et ${nf(e.length - 25)} autre(s)` : "");
  // tous les points applicables d'un clic qui répondent aux filtres, toutes pages confondues
  async function accepterFiltre() {
    const l = filtrer().filter((x) => modeDe(x) === "auto" && etatDe(x) === "a_traiter");
    if (!l.length) return;
    const n = new Map();
    l.forEach((x) => n.set(x.action.op, (n.get(x.action.op) || 0) + 1));
    const actifs = Object.entries(filtres)
      .filter(([k, v]) => v && !["etat", "grouper"].includes(k))
      .map(([k, v]) => `${k === "acad" ? "académie" : k === "q" ? "texte" : k} = ${v}`);
    if (
      !confirm(
        `Accepter et appliquer ${nf(l.length)} point(s), toutes pages confondues${actifs.length ? ` (filtres : ${actifs.join(", ")})` : " (aucun filtre : toute la file)"} :\n${[...n].map(([op, k]) => `- ${nf(k)} ${OPS[op]}`).join("\n")}\n\nLes modifications sont écrites dans le référentiel, par lots de ${TAILLE_LOT} ; les références vers les lignes retirées sont reportées sur la ligne qui les remplace.`,
      )
    )
      return;
    await appliquer(l, {}, false);
  }
  async function accepterLot() {
    const l = fv.lignes.filter((x) => coches.has(x.rid) && modeDe(x) === "auto" && etatDe(x) !== "traites");
    if (!l.length) return;
    const n = new Map();
    l.forEach((x) => n.set(x.action.op, (n.get(x.action.op) || 0) + 1));
    const detail = [...n].map(([op, k]) => `${nf(k)} ${OPS[op]}`).join(", ");
    if (
      !confirm(
        `Accepter et appliquer ${nf(l.length)} point(s) : ${detail} ?\n\nLes modifications sont écrites dans le référentiel ; les références vers les lignes retirées sont reportées sur la ligne qui les remplace.`,
      )
    )
      return;
    await appliquer(l, {}, false);
  }

  /* ---------- ouvrir un point dans la vue « Établissements et sites » ---------- */
  function ouvrir(l) {
    const I = fv.idx,
      a = l.action || {};
    // l'établissement du point (tous ses sites sur la carte), puis la carte cadrée sur les objets du point
    let ok = l.groupe != null && H.ouvrirEtab(l.groupe);
    const site = /^SITE-/.test(l.objetId)
      ? l.objetId
      : a.op === "campus"
        ? (a.sites || []).find((x) => I.site.has(x))
        : null; // campus : son premier site
    if (!ok) ok = !!site && I.site.has(site) && H.ouvrirSite(I.site.get(site));
    // établissement du point ; ligne retirée (plus proposée) : celle qui la remplace, ou celle qu'indique la proposition
    if (!ok)
      for (const code of [l.objetId, a.par, a.parent, (/ETAB-[A-Z]{0,2}\d+/.exec(l.proposition) || [])[0]]) {
        if (code && I.etab.has(code) && H.ouvrirEtab(I.etab.get(code))) {
          ok = true;
          break;
        }
      }
    if (!ok) {
      dire(`${l.objetId} : introuvable dans le référentiel (autre référentiel, ou ligne pas encore importée).`, "err");
      return;
    }
    bandeauGroupe(l.groupe, l.rid);
  }
  // objets d'un point à montrer sur la carte : sites cités (objet, proposition, preuve, action), position de l'établissement,
  // coordonnées proposées
  function cibles(l) {
    const I = fv.idx,
      a = l.action || {},
      txt = `${l.objetId} ${l.proposition} ${l.preuve}`;
    const codes = new Set([
      ...(txt.match(/SITE-[A-Z]{0,2}\d+/g) || []),
      ...(a.sites || []),
      ...(a.suggestion ? [a.suggestion] : []),
      ...(typeof a.site === "string" ? [a.site] : []),
    ]);
    const sitesR = [...codes].map((c) => I.site.get(c)).filter((x) => x != null),
      etabs = new Set();
    const ids = [
      ...new Set(
        [...(txt.match(/ETAB-[A-Z]{0,2}\d+/g) || []), a.id, a.parent, a.par].filter((x) => x && /^ETAB-/.test(x)),
      ),
    ];
    if (a.op === "siege" || (a.op === "position" && a.objet !== "site") || !sitesR.length)
      ids.forEach((c) => {
        const r = I.etab.get(c);
        if (r != null) etabs.add(r);
      });
    const points =
      a.op === "position" && a.lat != null && a.lon != null
        ? [{ lat: a.lat, lon: a.lon, libelle: "position proposée" }]
        : [];
    return { sites: sitesR, etabs: [...etabs], points, codes: [...codes].filter((c) => !I.site.has(c)) };
  }
  function montrer(l) {
    const c = cibles(l),
      sansCoord = H.focaliser ? H.focaliser(c) : [],
      m = document.getElementById("fv-carte-msg");
    if (!m) return;
    const n = c.sites.length + c.etabs.length + c.points.length;
    m.textContent = !n
      ? "Rien à situer sur la carte pour ce point."
      : `Sur la carte, entouré en orange : ${n} objet(s)${c.points.length ? " (pointillé : position proposée)" : ""}.` +
        (sansCoord.length ? ` Sans coordonnées : ${sansCoord.join(", ")}.` : "") +
        (c.codes.length ? ` Absents du référentiel des sites : ${c.codes.join(", ")}.` : "");
  }
  // bandeau de la vue « Établissements et sites » : un point à la fois (carte cadrée dessus), navigation dans les points
  // à traiter du même établissement, sommaire repliable
  const triPoints = (a, b) =>
    a.priorite.localeCompare(b.priorite, "fr") ||
    a.famille.localeCompare(b.famille, "fr") ||
    a.type.localeCompare(b.type, "fr") ||
    a.rid - b.rid;
  function bandeauGroupe(g, rid) {
    const z = H.bandeau();
    if (!z) return;
    let points = g == null ? [] : fv.lignes.filter((x) => x.groupe === g && etatDe(x) === "a_traiter").sort(triPoints);
    const ouvert = rid != null ? fv.lignes.find((x) => x.rid === rid) : null;
    if (ouvert && !points.includes(ouvert)) points = [ouvert, ...points];
    if (!points.length) {
      fermerBandeau();
      return;
    }
    const cur = ouvert || points[0],
      i = points.indexOf(cur),
      k = applicables(points).length,
      sommaire = !!(bandeauG && bandeauG.groupe === g && bandeauG.sommaire);
    bandeauG = { groupe: g, ordre: points.map((x) => x.rid), courant: cur.rid, sommaire };
    z.innerHTML = `<div class="qa-bandeau fv-bandeau"><div><strong>${esc(g == null ? cur.objetId : nomGroupe(g))}</strong> — ${nf(points.filter((x) => etatDe(x) === "a_traiter").length)} point(s) à traiter</div>
      <div class="outils fv-nav"><button type="button" data-fvn="prec"${i ? "" : " disabled"}>◀ Précédent</button><span>point ${i + 1} / ${points.length}</span>
        <button type="button" data-fvn="suiv"${i < points.length - 1 ? "" : " disabled"}>Suivant ▶</button><button type="button" class="lien" data-fvn="carte">Recentrer la carte</button></div>
      <p class="aide" id="fv-carte-msg"></p>
      <p class="aide fv-clavier">Clavier : <kbd>A</kbd> accepter · <kbd>R</kbd> refuser · <kbd>P</kbd> reporter · <kbd>←</kbd> <kbd>→</kbd> point précédent / suivant · <kbd>C</kbd> recentrer la carte</p>
      <ul class="qa-liste">${itemHtml(cur, true)}</ul>
      <details class="fv-sommaire"${sommaire ? " open" : ""}><summary>Tous les points de l'établissement (${points.length})</summary><ol>${points.map((x) => `<li${x === cur ? ` class="courant"` : ""}><button type="button" class="lien" data-fv-aller="${x.rid}">${esc(x.priorite.split(/\s/)[0] || "?")} · ${esc(x.type)} – ${esc(x.objetId)}${x.libelle ? ` ${esc(x.libelle)}` : ""}</button></li>`).join("")}</ol></details>
      <div class="outils">${k > 1 ? `<button type="button" data-fvb="lot">Accepter les ${k} applicables d'un clic</button>` : ""}<button type="button" class="lien" data-fvb="retour">← Retour à la file de vérification</button></div></div>`;
    z.querySelector("[data-fvb=retour]").addEventListener("click", fermerBandeau);
    const lot = z.querySelector("[data-fvb=lot]");
    if (lot) lot.addEventListener("click", () => accepterGroupe(g, true));
    z.querySelector(".fv-sommaire").addEventListener("toggle", (ev) => {
      if (bandeauG) bandeauG.sommaire = ev.target.open;
    });
    z.querySelectorAll("[data-fvn]").forEach((b) =>
      b.addEventListener("click", () => {
        if (b.dataset.fvn === "carte") {
          montrer(cur);
          return;
        }
        const j = i + (b.dataset.fvn === "suiv" ? 1 : -1);
        if (points[j]) bandeauGroupe(g, points[j].rid);
      }),
    );
    z.querySelectorAll("[data-fv-aller]").forEach((b) =>
      b.addEventListener("click", () => bandeauGroupe(g, +b.dataset.fvAller)),
    );
    z.querySelectorAll(".fv-bandeau > .qa-liste > .fv-item").forEach((li) => {
      const l = fv.lignes.find((x) => x.rid === +li.dataset.rid);
      if (!l) return;
      lierItem(li, l, true);
      // siège : le site choisi dans la liste est entouré sur la carte, avec la position de l'établissement
      const sel = li.querySelector("select[data-fvb=site]");
      if (sel && H.focaliser)
        sel.addEventListener("change", () => {
          const c = cibles(l);
          H.focaliser({ sites: [+sel.value], etabs: c.etabs });
        });
      li.querySelectorAll("button[data-fvb]").forEach((b) =>
        b.addEventListener("click", async () => {
          const com = li.querySelector("[data-fvl=commentaire]");
          if (com) l.commentaire = com.value.trim();
          if (b.dataset.fvb === "siege")
            await appliquer([l], { site: +li.querySelector("[data-fvb=site]").value }, true);
          if (b.dataset.fvb === "placer") {
            H.dire(`Cliquez sur la carte pour placer ${l.objetId}.`);
            H.placer((q) => appliquer([l], { lat: q.lat, lon: q.lng }, true));
          }
        }),
      );
    });
    montrer(cur);
  }
  // raccourcis clavier du bandeau (hors champ de saisie) : A accepter (ou action principale), R refuser, P reporter,
  // ← → point précédent / suivant, C recentrer la carte
  function clavier(ev) {
    if (!bandeauG || !H || !H.zone.hidden || ev.ctrlKey || ev.metaKey || ev.altKey || enCours) return;
    const t = ev.target;
    if (t && (/^(INPUT|SELECT|TEXTAREA)$/.test(t.tagName) || t.isContentEditable)) return;
    const z = H.bandeau(),
      li = z && z.querySelector(".fv-bandeau > .qa-liste > .fv-item");
    if (!li) return;
    const k = ev.key.length === 1 ? ev.key.toLowerCase() : ev.key;
    const cible = {
      a: "[data-fvb=siege], [data-fv=accepter], [data-fv=fait], [data-fvb=placer]",
      r: "[data-fv=refuser]",
      p: "[data-fv=reporter]",
    }[k];
    const nav = { ArrowRight: "[data-fvn=suiv]", ArrowLeft: "[data-fvn=prec]", c: "[data-fvn=carte]" }[k];
    const b = cible ? li.querySelector(cible) : nav ? z.querySelector(nav) : null;
    if (b && !b.disabled) {
      ev.preventDefault();
      b.click();
    }
  }
  function fermerBandeau() {
    const z = H.bandeau();
    if (z) z.innerHTML = "";
    bandeauG = null;
    if (H.focaliser) H.focaliser({});
    H.versFile();
  }

  /* ---------- montage ---------- */
  async function recharger() {
    if (chargement) return chargement;
    chargement = (async () => {
      try {
        await charger();
      } catch (err) {
        fv = { erreur: `File de vérification illisible : ${err.message || err}` };
      }
      chargement = null;
      dessiner();
    })();
    return chargement;
  }
  window.FileVerif = {
    monter(hote) {
      H = hote;
      document.addEventListener("keydown", clavier);
      return recharger();
    },
    recharger,
    afficher() {
      if (!fv) recharger();
      else dessiner();
    },
    nombre: aTraiter,
  };
})();
