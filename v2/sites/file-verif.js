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
       maj           { objet, id, champ, valeur, avant? } un champ ; la valeur retenue, si elle est saisie, l'emporte ;
                                               avec « avant » (valeur de la cellule quand la proposition a été faite) : si la
                                               cellule a changé depuis, rien n'est écrit et le point demande une valeur retenue
       fusion        { objet: "site", garde, autres } sites en double : les autres désactivés (statut Fusionné, Remplacé
                                               par le site gardé), leurs noms ajoutés aux Autres noms du site gardé, ses
                                               coordonnées reprises s'il n'en a pas, références (signalements, liaisons,
                                               unités Atlas, sièges…) reportées sur le site gardé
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
  const esc = (texte) =>
    String(texte == null ? "" : texte).replace(
      /[&<>"']/g,
      (caractere) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[caractere],
    );
  const norm = (texte) =>
    String(texte ?? "")
      .normalize("NFD")
      .replace(/[̀-ͯ]/g, "")
      .toLowerCase();
  const cle = (texte) =>
    norm(texte)
      .replace(/[^a-z0-9]+/g, "_")
      .replace(/^_+|_+$/g, "");
  const refId = (valeur) =>
    typeof valeur === "number"
      ? valeur
      : valeur && typeof valeur === "object" && "rowId" in valeur
        ? valeur.rowId
        : Array.isArray(valeur) && valeur[0] === "R"
          ? valeur[2]
          : null;
  const formaterNombre = (nombre) => Number(nombre).toLocaleString("fr-FR");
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
    fusion: "sites fusionnés",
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

  let hoteActuel = null,
    file = null,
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
  const colsDe = (metaTable) => {
    const out = {},
      colonnes = Object.values(metaTable.colonnes);
    for (const [k, motif] of Object.entries(COLS)) {
      const colonne =
        colonnes.find((colonneTable) => motif.test(cle(colonneTable.colId))) ||
        colonnes.find((colonneTable) => motif.test(cle(colonneTable.label)));
      out[k] = colonne ? colonne.colId : null;
    }
    return out;
  };
  function trouverTable(meta) {
    const tablesCandidates = Object.keys(meta)
      .filter((identifiantTable) => !identifiantTable.startsWith("_grist"))
      .map((identifiantTable) => ({ t: identifiantTable, c: colsDe(meta[identifiantTable]) }))
      .filter((candidate) => candidate.c.vid && candidate.c.objetId && candidate.c.statut);
    return (
      tablesCandidates.sort(
        (candidateA, candidateB) => Number(/verif/i.test(candidateB.t)) - Number(/verif/i.test(candidateA.t)),
      )[0] || null
    );
  }
  const colCode = (donneesTable, motif) => {
    const colonnesCodes = Object.keys(donneesTable)
      .filter((k) => k !== "id" && Array.isArray(donneesTable[k]))
      .map((k) => [
        k,
        donneesTable[k].filter((valeur) => typeof valeur === "string" && motif.test(valeur.trim())).length,
      ])
      .filter((entree) => entree[1] > 0);
    return colonnesCodes.length ? colonnesCodes.sort((entreeA, entreeB) => entreeB[1] - entreeA[1])[0][0] : null;
  };
  async function index(ctx, meta) {
    const donneesEtab = await grist.docApi.fetchTable(ctx.tEtab),
      indexCodes = {
        etab: new Map(),
        codeEtab: new Map(),
        nomE: new Map(),
        acadE: new Map(),
        site: new Map(),
        codeSite: new Map(),
        sitesDoubles: new Set(),
      };
    const colonneCodeEtab = colCode(donneesEtab, /^ETAB-[A-Z]{0,2}\d+$/);
    if (colonneCodeEtab)
      donneesEtab.id.forEach((rid, i) => {
        const k = String(donneesEtab[colonneCodeEtab][i] ?? "").trim();
        if (k) {
          if (!indexCodes.etab.has(k)) indexCodes.etab.set(k, rid);
          indexCodes.codeEtab.set(rid, k);
        }
      });
    if (ctx.ce.nom && donneesEtab[ctx.ce.nom])
      donneesEtab.id.forEach((rid, i) => indexCodes.nomE.set(rid, String(donneesEtab[ctx.ce.nom][i] ?? "")));
    indexCodes.ratt = new Map();
    if (ctx.ce.ratt && donneesEtab[ctx.ce.ratt])
      donneesEtab.id.forEach((rid, i) => {
        const rattachement = refId(donneesEtab[ctx.ce.ratt][i]);
        if (rattachement) indexCodes.ratt.set(rid, rattachement);
      });
    const colonneAcademie = ctx.ce.academie;
    if (colonneAcademie && donneesEtab[colonneAcademie]) {
      let lib = (valeur) => (valeur == null ? "" : String(valeur));
      const cible = hoteActuel.S.cibleRef((meta[ctx.tEtab].colonnes[colonneAcademie] || {}).type);
      if (cible && meta[cible]) {
        const donneesAcademie = await grist.docApi.fetchTable(cible),
          colonneNom =
            Object.keys(donneesAcademie).find((k) => /^(nom|libelle|academie|intitule)/i.test(k)) ||
            Object.keys(donneesAcademie).find((k) => k !== "id");
        const libelleParId = new Map(
          donneesAcademie.id.map((identifiant, i) => [
            identifiant,
            String((donneesAcademie[colonneNom] || [])[i] ?? ""),
          ]),
        );
        lib = (valeur) => libelleParId.get(refId(valeur)) || "";
      }
      donneesEtab.id.forEach((rid, i) => indexCodes.acadE.set(rid, lib(donneesEtab[colonneAcademie][i])));
    }
    if (ctx.tSites && ctx.cols && ctx.cols.id) {
      const donneesSites = await grist.docApi.fetchTable(ctx.tSites);
      donneesSites.id.forEach((rid, i) => {
        const k = String((donneesSites[ctx.cols.id] || [])[i] ?? "").trim();
        if (k) {
          if (!indexCodes.site.has(k)) indexCodes.site.set(k, rid);
          else indexCodes.sitesDoubles.add(k); // identifiant porté par plusieurs lignes : la file ne peut pas choisir
          indexCodes.codeSite.set(rid, k);
        }
      });
    }
    return indexCodes;
  }
  async function charger() {
    const ctx = hoteActuel.ctx();
    if (!ctx) return;
    const meta = await hoteActuel.S.lireMeta(),
      tableVerif = trouverTable(meta);
    if (!tableVerif) {
      file = { absente: true };
      return;
    }
    const donnees = await grist.docApi.fetchTable(tableVerif.t),
      colonnes = tableVerif.c;
    const lireValeur = (k, i) => (colonnes[k] && donnees[colonnes[k]] ? donnees[colonnes[k]][i] : null),
      txt = (k, i) => {
        const valeur = lireValeur(k, i);
        return valeur == null ? "" : String(valeur).trim();
      };
    const lignes = donnees.id.map((rid, i) => {
      let action = null,
        erreur = null;
      const texteAction = txt("action", i);
      if (texteAction) {
        try {
          action = JSON.parse(texteAction);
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
        sensible: lireValeur("sensible", i),
        statut: txt("statut", i),
        decision: txt("decision", i),
        valeur: txt("valeur", i),
        commentaire: txt("commentaire", i),
        par: txt("par", i),
        date: lireValeur("date", i),
        action,
        erreur,
      };
    });
    const indexCodes = await index(ctx, meta),
      siteE = new Map(hoteActuel.sites().map((site) => [site.id, site.etab]));
    // personne morale du point : composante → établissement de rattachement, ligne retirée → celle qui la remplace,
    // site ou campus → établissement du (premier) site, sinon l'établissement cité dans la proposition ou la preuve
    const personneMorale = (etablissement) => {
      let courant = etablissement;
      const vus = new Set();
      while (courant != null && indexCodes.ratt.get(courant) && !vus.has(courant)) {
        vus.add(courant);
        courant = indexCodes.ratt.get(courant);
      }
      return courant;
    };
    const etabDuPoint = (ligne) => {
      const action = ligne.action || {};
      let etablissement =
        action.op === "composante" || action.op === "rattachement"
          ? indexCodes.etab.get(action.parent)
          : action.op === "retirer"
            ? indexCodes.etab.get(action.par)
            : null;
      if (etablissement == null && /^ETAB-/.test(ligne.objetId)) etablissement = indexCodes.etab.get(ligne.objetId);
      if (etablissement == null) {
        const codeSite =
          action.op === "campus"
            ? (action.sites || [])[0]
            : (/SITE-[A-Z]{0,2}\d+/.exec(ligne.objetId) ||
                /SITE-[A-Z]{0,2}\d+/.exec(`${ligne.proposition} ${ligne.preuve}`) ||
                [])[0];
        if (codeSite) etablissement = siteE.get(indexCodes.site.get(codeSite));
      }
      if (etablissement == null) {
        const codeEtab = (/ETAB-[A-Z]{0,2}\d+/.exec(`${ligne.proposition} ${ligne.preuve}`) || [])[0];
        if (codeEtab) etablissement = indexCodes.etab.get(codeEtab);
      }
      return etablissement == null ? null : etablissement;
    };
    lignes.forEach((ligne) => {
      const etablissementObjet = /^ETAB-/.test(ligne.objetId)
          ? indexCodes.etab.get(ligne.objetId)
          : /^SITE-/.test(ligne.objetId)
            ? siteE.get(indexCodes.site.get(ligne.objetId))
            : null,
        etablissementPoint = etabDuPoint(ligne);
      ligne.groupe = etablissementPoint == null ? null : personneMorale(etablissementPoint);
      ligne.acad =
        (etablissementObjet != null ? indexCodes.acadE.get(etablissementObjet) : "") ||
        (ligne.groupe != null ? indexCodes.acadE.get(ligne.groupe) : "") ||
        "";
    });
    const metaTable = meta[tableVerif.t],
      formule = (k) =>
        !!(
          colonnes[k] &&
          metaTable.colonnes[colonnes[k]] &&
          (metaTable.colonnes[colonnes[k]].isFormula || metaTable.colonnes[colonnes[k]].formula)
        );
    file = {
      table: tableVerif.t,
      cols: colonnes,
      meta,
      lignes,
      idx: indexCodes,
      statutEcrit: !!colonnes.statut && !formule("statut"),
    };
  }

  /* ---------- état, mode, filtres ---------- */
  const etatDe = (ligne) =>
    /^trait/.test(norm(ligne.statut)) ? "traites" : ligne.decision === "Reporter" ? "reportes" : "a_traiter";
  function modeDe(ligne) {
    const action = ligne.action;
    if (!action) return "main";
    if (action.op === "siege" && !action.site) return "saisie";
    if (action.op === "position" && (action.lat == null || action.lon == null)) return "saisie";
    if (action.op === "maj" && action.valeur == null && !ligne.valeur) return "saisie";
    if (action.op === "campus" && action.nomAPreciser && !ligne.valeur) return "saisie";
    return "auto";
  }
  const aTraiter = () =>
    file && file.lignes ? file.lignes.filter((ligne) => etatDe(ligne) === "a_traiter").length : 0;
  function filtrer() {
    const mots = norm(filtres.q).split(/\s+/).filter(Boolean);
    return file.lignes
      .filter(
        (ligne) =>
          (filtres.etat === "tous" || etatDe(ligne) === filtres.etat) &&
          (!filtres.priorite || ligne.priorite === filtres.priorite) &&
          (!filtres.famille || ligne.famille === filtres.famille) &&
          (!filtres.type || ligne.type === filtres.type) &&
          (!filtres.traitement || ligne.traitement === filtres.traitement) &&
          (!filtres.acad || ligne.acad === filtres.acad) &&
          (!filtres.mode || modeDe(ligne) === filtres.mode) &&
          (!mots.length ||
            mots.every((mot) =>
              norm(
                [
                  ligne.vid,
                  ligne.objetId,
                  ligne.libelle,
                  ligne.etab,
                  ligne.commune,
                  ligne.proposition,
                  ligne.preuve,
                ].join(" "),
              ).includes(mot),
            )),
      )
      .sort(
        (ligneA, ligneB) =>
          ligneA.priorite.localeCompare(ligneB.priorite, "fr") ||
          ligneA.famille.localeCompare(ligneB.famille, "fr") ||
          ligneA.type.localeCompare(ligneB.type, "fr") ||
          ligneA.rid - ligneB.rid,
      );
  }
  const options = (k, base) => {
    const effectifs = new Map();
    base.forEach((ligne) => {
      const valeur = ligne[k];
      if (valeur) effectifs.set(valeur, (effectifs.get(valeur) || 0) + 1);
    });
    return [...effectifs].sort((entreeA, entreeB) => entreeA[0].localeCompare(entreeB[0], "fr"));
  };

  /* ---------- affichage ---------- */
  // message dans la liste, et dans la vue « Établissements et sites » quand on y décide (bandeau)
  const dire = (texte, classe) => {
    const paragraphe = document.getElementById("fv-msg");
    if (paragraphe) {
      paragraphe.textContent = texte;
      paragraphe.className = `statut ${classe || ""}`;
    }
    if (!paragraphe || hoteActuel.zone.hidden) hoteActuel.dire(texte, classe);
  };
  function badge() {
    if (hoteActuel.badge)
      hoteActuel.badge.textContent = file && file.lignes ? (aTraiter() ? formaterNombre(aTraiter()) : "") : "";
  }
  function selectHtml(k, libelle, opts, tous) {
    return `<label>${esc(libelle)} <select data-fvf="${k}"><option value="">${esc(tous || "Tous")}</option>${opts.map(([valeur, effectif]) => `<option value="${esc(valeur)}"${filtres[k] === valeur ? " selected" : ""}>${esc(valeur)}${effectif != null ? ` (${formaterNombre(effectif)})` : ""}</option>`).join("")}</select></label>`;
  }
  function champValeur(ligne) {
    const action = ligne.action;
    if (action && action.op === "campus")
      return `<input type="text" data-fvl="valeur" value="${esc(ligne.valeur)}" placeholder="Nom du campus : ${esc(action.nom || "")}${action.nomAPreciser ? " (à préciser)" : " (proposé)"}" aria-label="Nom du campus retenu">`;
    if (action && action.op !== "maj") return ""; // l'action dit tout : pas de valeur à saisir
    if (!action)
      return `<input type="text" data-fvl="valeur" value="${esc(ligne.valeur)}" placeholder="Valeur retenue (si Modifier)" aria-label="Valeur retenue ${esc(ligne.vid)}">`;
    const colonne = colChamp(action.objet === "site" ? hoteActuel.ctx().tSites : hoteActuel.ctx().tEtab, action.champ),
      choixColonne = colonne && /^Choice/.test(colonne.type) ? choixDe(colonne) : null;
    const prop =
        action.valeur == null
          ? ""
          : typeof action.valeur === "boolean"
            ? action.valeur
              ? "oui"
              : "non"
            : String(action.valeur),
      val = ligne.valeur || (choixColonne ? prop : "");
    if (choixColonne && choixColonne.length)
      return `<select data-fvl="valeur" aria-label="${esc(action.champ)} retenu"><option value="">${esc(action.champ)} : choisir…</option>${[...new Set([...choixColonne, ...(val ? [val] : [])])].map((option) => `<option${option === val ? " selected" : ""}>${esc(option)}</option>`).join("")}</select>`;
    return `<input type="text" data-fvl="valeur" value="${esc(val)}" placeholder="${esc(action.champ)}${prop ? ` : ${esc(prop)} (proposé)` : " : à saisir"}" aria-label="${esc(action.champ)} retenu">`;
  }
  function boutons(ligne, dansBandeau) {
    const mode = modeDe(ligne),
      action = ligne.action,
      ouvrable =
        /^(ETAB|SITE)-/.test(ligne.objetId) ||
        /ETAB-[A-Z]{0,2}\d+/.test(ligne.proposition) ||
        !!(action && action.op === "campus" && (action.sites || []).length);
    const balises = [];
    if (!dansBandeau && (ouvrable || ligne.groupe != null))
      balises.push(`<button type="button" class="lien" data-fv="ouvrir">Ouvrir</button>`);
    if (mode === "auto" || (mode === "saisie" && (action.op === "maj" || action.op === "campus")))
      balises.push(
        `<button type="button" data-fv="accepter" title="Écrit dans le référentiel : ${esc(ligne.effet || OPS[action.op])}">Accepter et appliquer</button>`,
      );
    else if (mode === "saisie" && !dansBandeau)
      balises.push(
        `<button type="button" data-fv="ouvrir" title="Choisir sur la carte ou dans la liste des sites">Ouvrir pour appliquer</button>`,
      );
    else if (mode === "main")
      balises.push(
        `<button type="button" data-fv="fait" title="Enregistre seulement la décision : la modification se fait à la main">Fait à la main</button>`,
      );
    balises.push(
      `<button type="button" data-fv="refuser">Refuser</button>`,
      `<button type="button" data-fv="reporter">Reporter</button>`,
    );
    return balises.join("");
  }
  // outils du bandeau : choix du site du siège, placement sur la carte
  function extraBandeau(ligne) {
    const action = ligne.action,
      indexCodes = file.idx;
    if (!action || etatDe(ligne) === "traites") return "";
    if (action.op === "siege") {
      const etablissement = indexCodes.etab.get(action.id),
        sitesEtab = hoteActuel
          .sites()
          .filter((site) => site.etab === etablissement)
          .sort((siteA, siteB) => siteB.actif - siteA.actif || siteA.nom.localeCompare(siteB.nom, "fr"));
      const sug = action.suggestion ? indexCodes.site.get(action.suggestion) : null;
      return sitesEtab.length
        ? `<div class="outils"><label>Siège <select data-fvb="site">${sitesEtab.map((site) => `<option value="${site.id}"${site.id === sug ? " selected" : ""}>${esc(indexCodes.codeSite.get(site.id) || "")} – ${esc(site.nom)}${site.commune ? ` (${esc(site.commune)})` : ""}${site.actif ? "" : " [inactif]"}</option>`).join("")}</select></label>
        <button type="button" data-fvb="siege">Désigner comme siège et accepter</button></div>`
        : `<div class="aide">Aucun site rattaché à l'établissement : ajoutez le site de la direction (lieux IGN, OpenStreetMap, adresse ou clic sur la carte), puis rouvrez ce point.</div>`;
    }
    if (action.op === "position")
      return `<div class="outils"><button type="button" data-fvb="placer">${action.lat == null ? "Placer" : "Replacer"} d'un clic sur la carte et accepter</button>${action.lat != null ? `<span class="aide">ou acceptez les coordonnées proposées (${action.lat}, ${action.lon})</span>` : ""}</div>`;
    return "";
  }
  function itemHtml(ligne, dansBandeau) {
    const mode = modeDe(ligne),
      etat = etatDe(ligne),
      niveau = /^1/.test(ligne.priorite) ? "haute" : /^2/.test(ligne.priorite) ? "moyenne" : "basse";
    return `<li class="qa-item fv-item${etat === "traites" ? " traite" : ""}" data-rid="${ligne.rid}">
      <div class="fv-tete">${mode === "auto" && etat !== "traites" && !dansBandeau ? `<input type="checkbox" class="fv-coche" aria-label="Sélectionner ${esc(ligne.vid)}"${coches.has(ligne.rid) ? " checked" : ""}>` : ""}
        <span class="qa-g ${niveau}" title="${esc(ligne.priorite)}">${esc(ligne.priorite.split(/\s/)[0] || "?")}</span><strong>${esc(ligne.type)}</strong>
        <span class="meta">${esc(ligne.vid)} · ${esc(ligne.objetId)}${ligne.libelle ? ` – ${esc(ligne.libelle)}` : ""}${ligne.etab && ligne.etab !== ligne.libelle ? ` · ${esc(ligne.etab)}` : ""}${ligne.commune ? ` · ${esc(ligne.commune)}` : ""}${ligne.acad ? ` · ${esc(ligne.acad)}` : ""}</span>
        ${ligne.sensible ? `<span class="pastille warn">sensible</span>` : ""}${mode === "main" ? `<span class="pastille">à la main</span>` : mode === "saisie" ? `<span class="pastille reco">choix à faire</span>` : ""}</div>
      <div>${esc(ligne.proposition)}</div>
      <div class="meta">${ligne.effet ? `Effet : ${esc(ligne.effet)}` : ""}${ligne.preuve ? ` · ${esc(ligne.preuve)}` : ""}${ligne.source ? ` · ${esc(ligne.source)}` : ""}${ligne.erreur ? ` · <span class="qe-danger">${esc(ligne.erreur)}</span>` : ""}</div>
      ${dansBandeau ? extraBandeau(ligne) : ""}
      ${
        etat === "traites"
          ? `<div class="meta">Décision : <strong>${esc(ligne.decision || "—")}</strong>${ligne.valeur ? ` (${esc(ligne.valeur)})` : ""}${ligne.par ? ` · ${esc(ligne.par)}` : ""}${ligne.commentaire ? ` · ${esc(ligne.commentaire)}` : ""}</div>`
          : `<div class="outils fv-actions">${champValeur(ligne)}<input type="text" data-fvl="commentaire" value="${esc(ligne.commentaire)}" placeholder="Commentaire" aria-label="Commentaire ${esc(ligne.vid)}">${boutons(ligne, !!dansBandeau)}</div>`
      }
    </li>`;
  }
  function dessiner() {
    const zone = hoteActuel.zone;
    if (!zone) return;
    if (!file) {
      zone.innerHTML = `<p class="aide">Chargement de la file de vérification…</p>`;
      return;
    }
    if (file.erreur) {
      zone.innerHTML = `<p class="statut err">${esc(file.erreur)}</p>`;
      return;
    }
    if (file.absente) {
      zone.innerHTML = `<p class="aide">Aucune table de vérification dans ce document. Importez l'onglet « Import – vérifications » du classeur <em>File_de_verification.xlsx</em>
        dans une table « Verifications » (colonnes Vérif ID, Objet ID, Statut, Décision, Valeur retenue, Commentaire, Action…), puis rouvrez cet onglet.</p>`;
      badge();
      return;
    }
    const base = file.lignes.filter((ligne) => filtres.etat === "tous" || etatDe(ligne) === filtres.etat),
      lignesFiltrees = filtrer(),
      grouper = filtres.grouper === "1";
    const groupes = grouper ? grouperPoints(lignesFiltrees) : null,
      nbPages = Math.max(1, Math.ceil((grouper ? groupes.length : lignesFiltrees.length) / (grouper ? PAGE_G : PAGE)));
    page = Math.min(page, nbPages - 1);
    const gVue = grouper ? groupes.slice(page * PAGE_G, page * PAGE_G + PAGE_G) : null;
    const vue = grouper
        ? gVue.flatMap((groupe) => groupe.points)
        : lignesFiltrees.slice(page * PAGE, page * PAGE + PAGE),
      auto = vue.filter((ligne) => modeDe(ligne) === "auto" && etatDe(ligne) !== "traites");
    for (const identifiant of [...coches])
      if (!lignesFiltrees.some((ligne) => ligne.rid === identifiant)) coches.delete(identifiant);
    const nFiltre = lignesFiltrees.filter((ligne) => modeDe(ligne) === "auto" && etatDe(ligne) === "a_traiter").length;
    const parEtat = { a_traiter: 0, reportes: 0, traites: 0 };
    file.lignes.forEach((ligne) => parEtat[etatDe(ligne)]++);
    zone.innerHTML = `<p class="aide">Points de la table <strong>${esc(file.table)}</strong> : ${formaterNombre(parEtat.a_traiter)} à traiter, ${formaterNombre(parEtat.reportes)} reporté(s), ${formaterNombre(parEtat.traites)} traité(s).
        « Accepter et appliquer » écrit la proposition dans le référentiel ; « Ouvrir » montre l'établissement ou le site sur la carte.</p>
      <div class="sites-outils fv-filtres">
        <label>État <select data-fvf="etat">${[
          ["a_traiter", "À traiter"],
          ["reportes", "Reportés"],
          ["traites", "Traités"],
          ["tous", "Tous"],
        ]
          .map(
            ([valeur, libelle]) =>
              `<option value="${valeur}"${filtres.etat === valeur ? " selected" : ""}>${libelle}</option>`,
          )
          .join("")}</select></label>
        ${selectHtml("priorite", "Priorité", options("priorite", base), "Toutes")}
        ${selectHtml("famille", "Famille", options("famille", base), "Toutes")}
        ${selectHtml(
          "type",
          "Type",
          options(
            "type",
            base.filter((ligne) => !filtres.famille || ligne.famille === filtres.famille),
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
          .map(
            ([valeur, libelle]) =>
              `<option value="${valeur}"${filtres.mode === valeur ? " selected" : ""}>${libelle}</option>`,
          )
          .join("")}</select></label>
        <label>Texte <input type="search" data-fvf="q" value="${esc(filtres.q)}" placeholder="nom, identifiant, commune…"></label>
        <label>Présentation <select data-fvf="grouper"><option value="1"${grouper ? " selected" : ""}>Par établissement</option><option value=""${grouper ? "" : " selected"}>Point par point</option></select></label>
        <button type="button" class="lien" data-fv-global="raz">Effacer les filtres</button>
      </div>
      <p class="statut" id="fv-msg" role="status"></p>
      <div class="boutons fv-lot"><strong>${formaterNombre(lignesFiltrees.length)} point(s)${grouper ? `, ${formaterNombre(groupes.length)} établissement(s)` : ""}</strong>
        ${auto.length ? `<label><input type="checkbox" data-fv-global="tout"${auto.every((ligne) => coches.has(ligne.rid)) ? " checked" : ""}> cocher les ${auto.length} applicables de la page</label>` : ""}
        <button type="button" data-fv-global="lot"${coches.size ? "" : " disabled"}>Accepter la sélection (${coches.size})</button>
        ${nFiltre ? `<button type="button" data-fv-global="filtre" title="Tous les points applicables d'un clic qui répondent aux filtres, sur toutes les pages">Accepter les ${formaterNombre(nFiltre)} applicables du filtre</button>` : ""}
        <button type="button" class="lien" data-fv-global="recharger">Relire la table</button></div>
      ${!vue.length ? `<p class="vide">Aucun point pour ces filtres.</p>` : grouper ? `<ul class="qa-liste fv-liste">${gVue.map(groupeHtml).join("")}</ul>` : `<ul class="qa-liste fv-liste">${vue.map((ligne) => itemHtml(ligne, false)).join("")}</ul>`}
      ${nbPages > 1 ? `<div class="boutons"><button type="button" data-fv-page="-1"${page ? "" : " disabled"}>← Précédents</button> page ${page + 1} / ${nbPages} <button type="button" data-fv-page="1"${page < nbPages - 1 ? "" : " disabled"}>Suivants →</button></div>` : ""}`;
    lier(zone);
    badge();
  }
  function lier(zone) {
    zone.querySelectorAll("[data-fvf]").forEach((champ) =>
      champ.addEventListener(champ.tagName === "INPUT" ? "change" : "change", () => {
        filtres[champ.dataset.fvf] = champ.value;
        if (champ.dataset.fvf === "famille") filtres.type = "";
        page = 0;
        garderFiltres();
        dessiner();
      }),
    );
    zone.querySelectorAll("[data-fv-page]").forEach((bouton) =>
      bouton.addEventListener("click", () => {
        page += +bouton.dataset.fvPage;
        dessiner();
        zone.scrollIntoView({ block: "start" });
      }),
    );
    zone.querySelectorAll("[data-fv-global]").forEach((bouton) =>
      bouton.addEventListener(bouton.type === "checkbox" ? "change" : "click", async () => {
        const k = bouton.dataset.fvGlobal;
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
          zone.querySelectorAll(".fv-item").forEach((item) => {
            const caseACocher = item.querySelector(".fv-coche");
            if (caseACocher) {
              if (bouton.checked) coches.add(+item.dataset.rid);
              else coches.delete(+item.dataset.rid);
            }
          });
          dessiner();
        }
        if (k === "lot") await accepterLot();
        if (k === "filtre") await accepterFiltre();
      }),
    );
    zone.querySelectorAll("[data-fv-groupe]").forEach((bouton) =>
      bouton.addEventListener("click", async () => {
        const groupe = bouton.dataset.fvGroupe === "" ? null : +bouton.dataset.fvGroupe;
        if (bouton.dataset.act === "ouvrir") {
          if (groupe != null && hoteActuel.ouvrirEtab(groupe)) bandeauGroupe(groupe, null);
          else dire("Établissement introuvable dans le référentiel (ligne retirée ?).", "err");
        }
        if (bouton.dataset.act === "lot") await accepterGroupe(groupe, false);
      }),
    );
    zone.querySelectorAll(".fv-item").forEach((item) => {
      const ligne = file.lignes.find((entree) => entree.rid === +item.dataset.rid);
      if (!ligne) return;
      const caseACocher = item.querySelector(".fv-coche");
      if (caseACocher)
        caseACocher.addEventListener("change", () => {
          if (caseACocher.checked) coches.add(ligne.rid);
          else coches.delete(ligne.rid);
          const boutonLot = zone.querySelector("[data-fv-global=lot]");
          if (boutonLot) {
            boutonLot.disabled = !coches.size;
            boutonLot.textContent = `Accepter la sélection (${coches.size})`;
          }
        });
      lierItem(item, ligne, false);
    });
  }
  /* ---------- regroupement par établissement ---------- */
  const nomGroupe = (groupe) =>
    groupe == null
      ? "Sans établissement identifié"
      : `${file.idx.nomE.get(groupe) || `ligne ${groupe}`}${file.idx.codeEtab.get(groupe) ? ` (${file.idx.codeEtab.get(groupe)})` : ""}`;
  function grouperPoints(lignes) {
    const parGroupe = new Map();
    lignes.forEach((ligne) => {
      if (!parGroupe.has(ligne.groupe)) parGroupe.set(ligne.groupe, []);
      parGroupe.get(ligne.groupe).push(ligne);
    });
    return [...parGroupe]
      .map(([groupe, points]) => ({
        g: groupe,
        points,
        prio: points.map((ligne) => ligne.priorite).sort()[0] || "",
        nom: nomGroupe(groupe),
      }))
      .sort(
        (groupeA, groupeB) =>
          (groupeA.g == null) - (groupeB.g == null) ||
          groupeA.prio.localeCompare(groupeB.prio, "fr") ||
          groupeB.points.length - groupeA.points.length ||
          groupeA.nom.localeCompare(groupeB.nom, "fr"),
      );
  }
  const applicables = (points) => points.filter((ligne) => modeDe(ligne) === "auto" && etatDe(ligne) === "a_traiter");
  function groupeHtml(groupe) {
    const k = applicables(groupe.points).length;
    return `<li class="fv-groupe"><div class="fv-groupe-tete"><strong>${esc(groupe.nom)}</strong> <span class="meta">${formaterNombre(groupe.points.length)} point(s)${k ? ` · ${k} applicable(s) d'un clic` : ""}</span>
      ${groupe.g != null ? `<button type="button" class="lien" data-fv-groupe="${groupe.g}" data-act="ouvrir">Ouvrir l'établissement et ses points</button>` : ""}
      ${k > 1 ? `<button type="button" data-fv-groupe="${groupe.g == null ? "" : groupe.g}" data-act="lot">Accepter les ${k} applicables</button>` : ""}</div>
      <ul class="qa-liste">${groupe.points.map((ligne) => itemHtml(ligne, false)).join("")}</ul></li>`;
  }
  // tous les points à traiter d'un établissement, appliqués ensemble (aperçu avant écriture)
  async function accepterGroupe(groupe, dansBandeau) {
    const lignesApplicables = applicables(file.lignes.filter((ligne) => ligne.groupe === groupe));
    if (!lignesApplicables.length) return;
    const parOperation = new Map();
    lignesApplicables.forEach((ligne) =>
      parOperation.set(ligne.action.op, (parOperation.get(ligne.action.op) || 0) + 1),
    );
    if (
      !confirm(
        `${nomGroupe(groupe)} : accepter et appliquer ${formaterNombre(lignesApplicables.length)} point(s) (${[...parOperation].map(([operation, k]) => `${formaterNombre(k)} ${OPS[operation]}`).join(", ")}) ?`,
      )
    )
      return;
    await appliquer(lignesApplicables, {}, dansBandeau);
  }

  // champs et boutons d'un point (liste ou bandeau)
  function lierItem(racine, ligne, dansBandeau) {
    racine.querySelectorAll("[data-fvl]").forEach((champ) =>
      champ.addEventListener("change", async () => {
        const k = champ.dataset.fvl,
          valeur = champ.value.trim();
        if (valeur === ligne[k]) return;
        try {
          await ecrire([
            ["UpdateRecord", file.table, ligne.rid, { [file.cols[k] || (await colonneTexte(k))]: valeur }],
          ]);
          ligne[k] = valeur;
        } catch (err) {
          dire(`Non enregistré : ${err.message || err}`, "err");
        }
      }),
    );
    racine.querySelectorAll("[data-fv]").forEach((bouton) =>
      bouton.addEventListener("click", async () => {
        const k = bouton.dataset.fv,
          vals = {};
        racine.querySelectorAll("[data-fvl]").forEach((champ) => {
          vals[champ.dataset.fvl] = champ.value.trim();
        });
        Object.assign(ligne, vals);
        if (k === "ouvrir") {
          ouvrir(ligne);
          return;
        }
        if (k === "accepter") await appliquer([ligne], {}, dansBandeau);
        else await decider(ligne, k === "fait" ? "Accepter" : k === "refuser" ? "Refuser" : "Reporter", dansBandeau);
      }),
    );
  }

  /* ---------- écritures dans la table des vérifications ---------- */
  const ecrire = async (acts) => {
    for (let k = 0; k < acts.length; k += 400) await grist.docApi.applyUserActions(acts.slice(k, k + 400));
  };
  const decrire = (action) =>
    `${action[0]} ${action[1]}${typeof action[2] === "number" ? ` ligne ${action[2]}` : ""}${action[3] && typeof action[3] === "object" && !Array.isArray(action[3]) ? ` (${Object.keys(action[3]).join(", ")})` : ""}`;
  // écriture d'un point : d'un bloc, sinon action par action (mises à jour idempotentes) ; l'erreur nomme l'action refusée
  async function ecrireDetaille(acts) {
    try {
      await ecrire(acts);
    } catch (err) {
      if (acts.length < 2)
        throw new Error(`${err.message || err}${acts.length ? ` — action refusée : ${decrire(acts[0])}` : ""}`);
      for (const action of acts) {
        try {
          await grist.docApi.applyUserActions([action]);
        } catch (erreur) {
          throw new Error(`${erreur.message || erreur} — action refusée : ${decrire(action)}`);
        }
      }
    }
  }
  const choixDe = (colonne) => {
    try {
      return (JSON.parse(colonne.widgetOptions || "{}").choices || []).map(String);
    } catch (_) {
      return [];
    }
  };
  async function etendreChoix(table, colId, valeurs) {
    const colonne = (await hoteActuel.S.lireMeta())[table].colonnes[colId];
    if (!colonne || !/^Choice/.test(colonne.type)) return;
    const choixExistants = choixDe(colonne),
      manque = valeurs.filter((valeur) => valeur != null && valeur !== "" && !choixExistants.includes(String(valeur)));
    if (!manque.length) return;
    let optionsWidget = {};
    try {
      optionsWidget = JSON.parse(colonne.widgetOptions || "{}");
    } catch (_) {
      /* options illisibles */
    }
    optionsWidget.choices = [...choixExistants, ...manque.map(String)];
    await grist.docApi.applyUserActions([
      ["ModifyColumn", table, colId, { widgetOptions: JSON.stringify(optionsWidget) }],
    ]);
  }
  async function colonneTexte(k) {
    const def = {
      decision: ["Decision", "Décision"],
      valeur: ["Valeur_retenue", "Valeur retenue"],
      commentaire: ["Commentaire", "Commentaire"],
    }[k];
    await grist.docApi.applyUserActions([
      ["AddColumn", file.table, def[0], { type: "Text", isFormula: false, label: def[1], untieColIdFromLabel: true }],
    ]);
    file.meta = await hoteActuel.S.lireMeta();
    file.cols = colsDe(file.meta[file.table]);
    return file.cols[k];
  }
  // première décision : colonnes de décision, « Vérifié par » et date en formules de déclenchement sur la décision
  async function preparer() {
    if (file.pret) return;
    for (const k of ["decision", "valeur", "commentaire"]) if (!file.cols[k]) await colonneTexte(k);
    // Grist refuse recalcDeps dans AddColumn / ModifyColumn (« AssertionError ») : colonnes créées d'abord, puis formule de
    // déclenchement posée sur la métadonnée de la colonne (_grist_Tables_column), comme le fait Grist lui-même
    const table = file.table;
    try {
      let metaTable = file.meta[table];
      const colonneDate = file.cols.date && metaTable.colonnes[file.cols.date];
      const defs = [
        ["par", "Verifie_par", "Vérifié par", "Text", "user.Name", (colonne) => /^(Text|Any)/.test(colonne.type)],
        [
          "date",
          "Date",
          "Date",
          "Date",
          colonneDate && /^DateTime/.test(colonneDate.type) ? "NOW()" : "TODAY()",
          (colonne) => /^Date/.test(colonne.type),
        ],
      ];
      const ajouts = defs
        .filter(([k]) => !file.cols[k])
        .map(([, id, label, type]) => [
          "AddColumn",
          table,
          id,
          { type, isFormula: false, label, untieColIdFromLabel: true },
        ]);
      if (ajouts.length) {
        await grist.docApi.applyUserActions(ajouts);
        file.meta = await hoteActuel.S.lireMeta();
        file.cols = colsDe(file.meta[table]);
        metaTable = file.meta[table];
      }
      const dep = ["L", metaTable.colonnes[file.cols.decision].ref],
        maj = [];
      for (const [k, , , , formule, typeOk] of defs) {
        const colonne = file.cols[k] && metaTable.colonnes[file.cols[k]];
        if (colonne && !colonne.isFormula && !colonne.formula && typeOk(colonne))
          maj.push([
            "UpdateRecord",
            "_grist_Tables_column",
            colonne.ref,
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
    if (file.cols.decision)
      await etendreChoix(table, file.cols.decision, ["Accepter", "Refuser", "Modifier", "Reporter"]);
    if (file.statutEcrit) await etendreChoix(table, file.cols.statut, ["À traiter", "Traité"]);
    file.meta = await hoteActuel.S.lireMeta();
    file.cols = colsDe(file.meta[table]);
    const colonneDateFinale = file.cols.date && file.meta[table].colonnes[file.cols.date];
    file.dateEcrite = !!(colonneDateFinale && !colonneDateFinale.isFormula && !colonneDateFinale.formula); // colonne Date en texte : date écrite par le widget
    file.pret = true;
  }
  function champsDecision(ligne, decision) {
    const colonnes = file.cols,
      champs = { [colonnes.decision]: decision };
    if (file.statutEcrit)
      champs[colonnes.statut] =
        decision === "Reporter"
          ? etatDe(ligne) === "traites" || !ligne.statut
            ? "À traiter"
            : ligne.statut
          : "Traité";
    if (file.dateEcrite) champs[colonnes.date] = new Date().toISOString().slice(0, 10);
    if (ligne.valeur && colonnes.valeur && decision !== "Refuser" && decision !== "Reporter")
      champs[colonnes.valeur] = ligne.valeur;
    if (colonnes.commentaire) champs[colonnes.commentaire] = ligne.commentaire || "";
    return champs;
  }
  async function decider(ligne, decision, dansBandeau) {
    if (enCours) return;
    enCours = true;
    try {
      await preparer();
      if (decision === "Accepter" && ligne.valeur && ligne.action == null) decision = "Modifier";
      await ecrire([["UpdateRecord", file.table, ligne.rid, champsDecision(ligne, decision)]]);
      coches.delete(ligne.rid);
      await apresEcriture(
        `${ligne.vid} : ${decision === "Reporter" ? "reporté" : decision === "Refuser" ? "refusé" : "décision enregistrée"}.`,
        dansBandeau,
        "ok",
      );
    } catch (err) {
      dire(`Décision non enregistrée : ${err.message || err}`, "err");
    }
    enCours = false;
  }
  async function apresEcriture(msg, dansBandeau, classe) {
    await charger();
    if (dansBandeau) {
      // bandeau d'un établissement : point suivant (dans l'ordre affiché) tant qu'il lui reste des points à traiter
      const groupe = bandeauG ? bandeauG.groupe : null,
        ordre = bandeauG ? bandeauG.ordre : [],
        i = bandeauG ? ordre.indexOf(bandeauG.courant) : -1;
      const reste = (identifiant) => {
        const ligneRestante = file.lignes.find((ligne) => ligne.rid === identifiant);
        return !!ligneRestante && ligneRestante.groupe === groupe && etatDe(ligneRestante) === "a_traiter";
      };
      const suivant = [...ordre.slice(i + 1), ...ordre.slice(0, Math.max(i, 0))].find(reste);
      if (
        groupe != null &&
        (suivant != null || file.lignes.some((ligne) => ligne.groupe === groupe && etatDe(ligne) === "a_traiter"))
      )
        bandeauGroupe(groupe, suivant ?? null);
      else fermerBandeau();
    }
    dessiner();
    dire(msg, classe);
  }

  /* ---------- application au référentiel ---------- */
  function colChamp(table, champ) {
    const metaTable = file.meta[table];
    if (!metaTable) return null;
    const k = cle(champ);
    return (
      Object.values(metaTable.colonnes).find(
        (colonne) => !colonne.isFormula && (cle(colonne.colId) === k || cle(colonne.label) === k),
      ) || null
    );
  }
  const colRe = (table, motif, type) => {
    const metaTable = file.meta[table];
    return metaTable
      ? (
          Object.values(metaTable.colonnes).find(
            (colonne) => !colonne.isFormula && motif.test(colonne.colId) && (!type || colonne.type === type),
          ) || {}
        ).colId || null
      : null;
  };
  // colonnes nécessaires aux actions choisies, créées si besoin (État, Remplacé par, Siège, Niveau, rattachement, champ d'une mise à jour)
  async function assurerColonnes(lignes) {
    const ctx = hoteActuel.ctx(),
      tableEtab = ctx.tEtab,
      acts = [],
      ops = new Set(lignes.map((ligne) => ligne.action.op)),
      ajouterColonne = (table, id, label, type) =>
        acts.push(["AddColumn", table, id, { type, isFormula: false, label, untieColIdFromLabel: true }]);
    if (ops.has("retirer") && !ctx.ce.etat) ajouterColonne(tableEtab, "Etat", "État", "Text");
    if (ops.has("retirer") && !colRe(tableEtab, /^remplace_?par$/i, `Ref:${tableEtab}`))
      ajouterColonne(tableEtab, "Remplace_par", "Remplacé par", `Ref:${tableEtab}`);
    if ((ops.has("composante") || ops.has("rattachement")) && !ctx.ce.ratt)
      ajouterColonne(tableEtab, "Rattachement", "Établissement de rattachement", `Ref:${tableEtab}`);
    if (ops.has("composante") && !ctx.ce.niveau) ajouterColonne(tableEtab, "Niveau", "Niveau", "Choice");
    if (ops.has("siege") && ctx.tSites && !colRe(tableEtab, /^siege$/i, `Ref:${ctx.tSites}`))
      ajouterColonne(tableEtab, "Siege", "Siège", `Ref:${ctx.tSites}`);
    if (ops.has("campus")) {
      if (!ctx.tSites) throw new Error("référentiel des sites absent : un campus regroupe des sites");
      let nomTableCampus = tableCampus();
      if (!nomTableCampus) {
        nomTableCampus = file.meta.Campus ? "Campus_ESR" : "Campus";
        await grist.docApi.applyUserActions([
          [
            "AddTable",
            nomTableCampus,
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
        file.meta = await hoteActuel.S.lireMeta();
      }
      if (!colRe(ctx.tSites, /^campus$/i)) ajouterColonne(ctx.tSites, "Campus", "Campus", `Ref:${nomTableCampus}`);
    }
    for (const ligne of lignes) {
      const action = ligne.action;
      if (action.op !== "maj") continue;
      const table = action.objet === "site" ? ctx.tSites : tableEtab;
      if (
        table &&
        !colChamp(table, action.champ) &&
        !acts.some((acte) => acte[1] === table && cle(acte[3].label) === cle(action.champ))
      )
        ajouterColonne(
          table,
          cle(action.champ).replace(/^./, (caractere) => caractere.toUpperCase()),
          action.champ,
          typeof action.valeur === "boolean" ? "Bool" : "Text",
        );
    }
    if (acts.length) {
      await grist.docApi.applyUserActions(acts);
      await hoteActuel.relire();
      file.meta = await hoteActuel.S.lireMeta();
    }
  }
  // table des campus : une colonne Campus_ID (ou « Campus ID »)
  const tableCampus = () =>
    Object.keys(file.meta).find(
      (identifiantTable) =>
        !identifiantTable.startsWith("_grist") &&
        Object.values(file.meta[identifiantTable].colonnes).some((colonne) => /^campus_?id$/i.test(cle(colonne.colId))),
    ) || null;
  // campus : lignes créées avant les autres écritures (leur identifiant de ligne sert aux références des sites)
  async function preparerCampus(lignes, resoudreSite, erreurs) {
    const lignesCampus = lignes.filter((ligne) => ligne.action.op === "campus"),
      out = new Map();
    if (!lignesCampus.length) return out;
    const nomTableCampus = tableCampus(),
      metaTable = file.meta[nomTableCampus],
      col = (motif) =>
        (
          Object.values(metaTable.colonnes).find((colonne) => !colonne.isFormula && motif.test(cle(colonne.colId))) ||
          {}
        ).colId || null;
    const colonnesCampus = {
      id: col(/^campus_?id$/),
      nom: col(/^nom/),
      type: col(/^type$/),
      commune: col(/^commune$/),
      lat: col(/^lat/),
      lon: col(/^lon/),
      surface: col(/^surface/),
    };
    const donnees = await grist.docApi.fetchTable(nomTableCampus),
      parCode = new Map((donnees[colonnesCampus.id] || []).map((k, i) => [String(k ?? "").trim(), donnees.id[i]]));
    const nouveaux = [],
      maj = [];
    for (const ligne of lignesCampus) {
      const action = ligne.action;
      try {
        const nom = ligne.valeur || (action.nomAPreciser ? "" : action.nom);
        if (!nom) throw new Error("saisissez le nom du campus (valeur retenue)");
        const sitesL = (action.sites || []).map(resoudreSite);
        const champs = { [colonnesCampus.id]: action.id };
        if (colonnesCampus.nom) champs[colonnesCampus.nom] = nom;
        if (colonnesCampus.type && action.type) champs[colonnesCampus.type] = action.type;
        if (colonnesCampus.commune && action.commune) champs[colonnesCampus.commune] = action.commune;
        if (colonnesCampus.lat && action.lat != null) champs[colonnesCampus.lat] = action.lat;
        if (colonnesCampus.lon && action.lon != null) champs[colonnesCampus.lon] = action.lon;
        if (colonnesCampus.surface && action.surface != null) champs[colonnesCampus.surface] = action.surface;
        const ligneExistante = parCode.get(action.id);
        if (ligneExistante != null) maj.push(["UpdateRecord", nomTableCampus, ligneExistante, champs]);
        else nouveaux.push({ l: ligne, f: champs });
        out.set(ligne.rid, { code: action.id, ligne: ligneExistante, sites: sitesL });
      } catch (err) {
        erreurs.push({ l: ligne, msg: err.message || String(err) });
        ligne._erreur = true;
      }
    }
    if (nouveaux.length) {
      const resultat = await grist.docApi.applyUserActions(
        nouveaux.map((nouveau) => ["AddRecord", nomTableCampus, null, nouveau.f]),
      );
      nouveaux.forEach((nouveau, k) => {
        out.get(nouveau.l.rid).ligne = resultat && resultat.retValues ? resultat.retValues[k] : null;
      });
    }
    if (maj.length) await grist.docApi.applyUserActions(maj);
    return out;
  }
  const convertir = (colonne, valeur) => {
    if (!colonne) return valeur;
    if (colonne.type === "Bool")
      return typeof valeur === "boolean" ? valeur : !/^(non|faux|false|0|)$/i.test(String(valeur).trim());
    if (/^(Numeric|Int)$/.test(colonne.type)) {
      const nombre = parseFloat(String(valeur).replace(",", "."));
      return isNaN(nombre) ? valeur : nombre;
    }
    return typeof valeur === "boolean" ? (valeur ? "Oui" : "Non") : valeur;
  };
  // actions Grist pour une liste de points ; surcharge : { site, lat, lon } choisis dans le bandeau
  async function preparerActions(lignes, surcharge = {}) {
    const ctx = hoteActuel.ctx(),
      indexCodes = file.idx,
      colonnesEtab = ctx.ce,
      colonnesSites = ctx.cols || {},
      tableEtab = ctx.tEtab,
      tableSites = ctx.tSites;
    const resoudreEtab = (code) => {
      const identifiant = indexCodes.etab.get(code);
      if (identifiant == null) throw new Error(`${code} absent du référentiel des établissements`);
      return identifiant;
    };
    const resoudreSite = (code) => {
      const identifiant = indexCodes.site.get(code);
      if (identifiant == null) throw new Error(`${code} absent du référentiel des sites`);
      if (indexCodes.sitesDoubles && indexCodes.sitesDoubles.has(code))
        throw new Error(
          `${code} est porté par plusieurs lignes du référentiel des sites : corrigez d'abord l'identifiant`,
        );
      return identifiant;
    };
    // tables lues une fois par préparation (valeur actuelle d'une cellule, sites à fusionner)
    const tablesLues = new Map();
    const lireTable = async (table) => {
      if (!tablesLues.has(table)) tablesLues.set(table, await grist.docApi.fetchTable(table));
      return tablesLues.get(table);
    };
    const texteCellule = (valeur) => (valeur == null ? "" : String(valeur).trim());
    const champsE = new Map(),
      champsS = new Map(),
      vers = new Map(),
      versSites = new Map(),
      choix = [],
      acceptees = [],
      erreurs = [];
    let absents = 0;
    const maj = (modifs, rid, champs) => modifs.set(rid, Object.assign(modifs.get(rid) || {}, champs));
    const cRemp = colRe(tableEtab, /^remplace_?par$/i, `Ref:${tableEtab}`),
      cRempSite = tableSites ? colRe(tableSites, /^remplace_?par$/i, `Ref:${tableSites}`) : null,
      cSiege = tableSites ? colRe(tableEtab, /^siege$/i, `Ref:${tableSites}`) : null;
    const campus = await preparerCampus(lignes, resoudreSite, erreurs),
      cCampus = tableSites
        ? file.meta[tableSites] &&
          Object.values(file.meta[tableSites].colonnes).find(
            (colonne) => !colonne.isFormula && /^campus$/i.test(colonne.colId),
          )
        : null;
    for (const ligne of lignes) {
      const action = { ...ligne.action, ...surcharge };
      if (ligne._erreur) {
        delete ligne._erreur;
        continue;
      }
      try {
        if (action.op === "composante" || action.op === "rattachement") {
          const etablissement = resoudreEtab(action.id),
            parent = resoudreEtab(action.parent);
          if (etablissement === parent) throw new Error("rattachement à soi-même");
          const champs = { [colonnesEtab.ratt]: parent };
          if (action.op === "composante" && colonnesEtab.niveau) {
            champs[colonnesEtab.niveau] = "Composante interne";
            choix.push([tableEtab, colonnesEtab.niveau, "Composante interne"]);
          }
          maj(champsE, etablissement, champs);
        } else if (action.op === "retirer" && !indexCodes.etab.has(action.id)) {
          // ligne jamais importée dans ce référentiel (ajouts Atlas, Annuaire…) : rien à retirer ni à reporter,
          // pourvu que la ligne qui la remplace y soit
          resoudreEtab(action.par);
          absents++;
        } else if (action.op === "retirer") {
          const etablissement = resoudreEtab(action.id),
            remplacante = resoudreEtab(action.par);
          if (etablissement === remplacante) throw new Error("remplacée par elle-même");
          const nom = indexCodes.nomE.get(remplacante) || "",
            champs = {
              [colonnesEtab.etat]: `Retiré : ${action.resultat ? action.resultat + ", " : ""}remplacé par ${action.par}${nom ? ` (${nom})` : ""}`,
            };
          if (cRemp) champs[cRemp] = remplacante;
          maj(champsE, etablissement, champs);
          vers.set(etablissement, remplacante);
        } else if (action.op === "siege") {
          if (!cSiege) throw new Error("référentiel des sites absent");
          const site = typeof action.site === "number" ? action.site : action.site ? resoudreSite(action.site) : null;
          if (site == null) throw new Error("choisissez le site du siège");
          maj(champsE, resoudreEtab(action.id), { [cSiege]: site });
        } else if (action.op === "position") {
          const lat = +action.lat,
            lon = +action.lon;
          if (
            action.lat == null ||
            action.lon == null ||
            isNaN(lat) ||
            isNaN(lon) ||
            Math.abs(lat) > 90 ||
            Math.abs(lon) > 180
          )
            throw new Error("coordonnées à choisir sur la carte");
          if (action.objet === "site") {
            if (!colonnesSites.lat || !colonnesSites.lon)
              throw new Error("colonnes Latitude / Longitude absentes du référentiel des sites");
            maj(champsS, resoudreSite(action.id), {
              [colonnesSites.lat]: +lat.toFixed(6),
              [colonnesSites.lon]: +lon.toFixed(6),
              ...(colonnesSites.precision
                ? {
                    [colonnesSites.precision]:
                      surcharge.lat != null ? "Placé sur la carte" : "Coordonnées proposées (file de vérification)",
                  }
                : {}),
            });
          } else {
            if (!colonnesEtab.lat || !colonnesEtab.lon)
              throw new Error("colonnes Latitude / Longitude absentes du référentiel");
            maj(champsE, resoudreEtab(action.id), {
              [colonnesEtab.lat]: +lat.toFixed(6),
              [colonnesEtab.lon]: +lon.toFixed(6),
            });
          }
        } else if (action.op === "maj") {
          const table = action.objet === "site" ? tableSites : tableEtab,
            colonne = colChamp(table, action.champ);
          if (!colonne) throw new Error(`colonne « ${action.champ} » absente`);
          const valeur = ligne.valeur !== "" && ligne.valeur != null ? ligne.valeur : action.valeur;
          if (valeur == null || valeur === "") throw new Error(`choisissez la valeur de « ${action.champ} »`);
          const val = convertir(colonne, valeur),
            ligneCible = action.objet === "site" ? resoudreSite(action.id) : resoudreEtab(action.id);
          // proposition faite sur une valeur qui a changé depuis : on n'écrase pas, sauf valeur retenue saisie
          if ("avant" in action && !(ligne.valeur !== "" && ligne.valeur != null)) {
            const donnees = await lireTable(table),
              actuelle = texteCellule((donnees[colonne.colId] || [])[donnees.id.indexOf(ligneCible)]);
            if (actuelle !== texteCellule(action.avant) && actuelle !== texteCellule(val))
              throw new Error(
                `« ${action.champ} » a changé depuis la proposition (${actuelle ? `« ${actuelle} »` : "vide"} dans le référentiel, ${texteCellule(action.avant) ? `« ${texteCellule(action.avant)} »` : "vide"} alors) : saisissez la valeur retenue pour confirmer`,
              );
          }
          if (/^Choice/.test(colonne.type)) choix.push([table, colonne.colId, val]);
          maj(action.objet === "site" ? champsS : champsE, ligneCible, { [colonne.colId]: val });
        } else if (action.op === "uai") {
          const colonne = colChamp(tableEtab, "UAI") || colChamp(tableEtab, "Identifiant(s) UAI");
          if (!colonne) throw new Error("colonne UAI absente");
          const etablissement = resoudreEtab(action.id),
            donnees = await grist.docApi.fetchTable(tableEtab),
            act = String((donnees[colonne.colId] || [])[donnees.id.indexOf(etablissement)] ?? "").trim();
          const uaiActuels = act.split(/\s*[,;|]\s*/).filter(Boolean);
          if (!uaiActuels.includes(action.uai))
            maj(champsE, etablissement, {
              [colonne.colId]: [...uaiActuels, action.uai].join(act.includes(";") ? "; " : ", "),
            });
        } else if (action.op === "fusion") {
          if (action.objet !== "site" || !tableSites) throw new Error("fusion : seuls les sites se fusionnent ici");
          const garde = resoudreSite(action.garde),
            autres = [...new Set((action.autres || []).map(resoudreSite))].filter(
              (identifiant) => identifiant !== garde,
            );
          if (!autres.length) throw new Error("fusion : aucun autre site à fusionner");
          const donnees = await lireTable(tableSites),
            valeurDe = (colonne, identifiant) =>
              colonne && donnees[colonne] ? donnees[colonne][donnees.id.indexOf(identifiant)] : null,
            enAttente = (identifiant, colonne) => (champsS.get(identifiant) || {})[colonne];
          if (
            colonnesSites.actif &&
            valeurDe(colonnesSites.actif, garde) === false &&
            enAttente(garde, colonnesSites.actif) !== true
          )
            throw new Error(`${action.garde} est désactivé : réactivez-le ou gardez un autre site`);
          // noms des sites fusionnés : nom d'usage, autres noms, nom (s'il n'est pas un simple « Site de … »)
          const colNoms = colonnesSites.autres || colonnesSites.mots;
          if (colNoms) {
            const separateur = colonnesSites.autres ? " | " : ", ",
              decouper = (texte) =>
                texteCellule(texte)
                  .split(colonnesSites.autres ? /\s*\|\s*/ : /\s*,\s*/)
                  .filter(Boolean),
              colUsage = colChamp(tableSites, "Nom d'usage"),
              noms = decouper(enAttente(garde, colNoms) ?? valeurDe(colNoms, garde));
            const vus = new Set(noms.map(norm));
            for (const autre of autres)
              [
                colUsage ? valeurDe(colUsage.colId, autre) : null,
                ...decouper(valeurDe(colNoms, autre)),
                valeurDe(colonnesSites.nom, autre),
              ]
                .map(texteCellule)
                .filter((nom) => nom && !/^site\b/i.test(nom))
                .forEach((nom) => {
                  if (!vus.has(norm(nom))) {
                    vus.add(norm(nom));
                    noms.push(nom);
                  }
                });
            maj(champsS, garde, { [colNoms]: noms.join(separateur) });
          }
          // coordonnées reprises d'un site fusionné si le site gardé n'en a pas
          if (colonnesSites.lat && colonnesSites.lon && valeurDe(colonnesSites.lat, garde) == null) {
            const avecCoord = autres.find((autre) => valeurDe(colonnesSites.lat, autre) != null);
            if (avecCoord != null)
              maj(champsS, garde, {
                [colonnesSites.lat]: valeurDe(colonnesSites.lat, avecCoord),
                [colonnesSites.lon]: valeurDe(colonnesSites.lon, avecCoord),
              });
          }
          if (colonnesSites.statut) choix.push([tableSites, colonnesSites.statut, "Fusionné"]);
          for (const autre of autres) {
            maj(champsS, autre, {
              ...(colonnesSites.actif ? { [colonnesSites.actif]: false } : {}),
              ...(colonnesSites.statut ? { [colonnesSites.statut]: "Fusionné" } : {}),
              ...(cRempSite ? { [cRempSite]: garde } : {}),
            });
            versSites.set(autre, garde);
          }
        } else if (action.op === "confirmer") {
          resoudreEtab(action.id);
        } else if (action.op === "campus") {
          const campusPoint = campus.get(ligne.rid);
          if (!campusPoint || campusPoint.ligne == null) throw new Error("campus non créé");
          const valeur = /^Ref:/.test(cCampus.type) ? campusPoint.ligne : campusPoint.code;
          campusPoint.sites.forEach((identifiantSite) => maj(champsS, identifiantSite, { [cCampus.colId]: valeur }));
        }
        acceptees.push(ligne);
      } catch (err) {
        erreurs.push({ l: ligne, msg: err.message || String(err) });
      }
    }
    for (const [table, col, valeur] of choix) await etendreChoix(table, col, [valeur]);
    const acts = [
      ...[...champsE].map(([identifiant, champs]) => ["UpdateRecord", tableEtab, identifiant, champs]),
      ...[...champsS].map(([identifiant, champs]) => ["UpdateRecord", tableSites, identifiant, champs]),
    ];
    // références vers les lignes retirées : sites, signalements, composantes, Membre de… reportés sur la ligne qui les remplace
    let nRefs = 0;
    if (vers.size) {
      const refs = await window.References.chercher(file.meta, tableEtab, new Set(vers.keys()), {
        exclure: (table, colonne) => table === tableEtab && colonne === cRemp,
      });
      const actionsReport = window.References.actions(refs, vers);
      nRefs = actionsReport.length;
      // site dont la composante devient l'établissement lui-même : composante effacée
      if (tableSites && colonnesSites.comp) {
        const siteEtab = new Map(hoteActuel.sites().map((site) => [site.id, site.etab]));
        actionsReport
          .filter((action) => action[1] === tableSites && colonnesSites.etab in action[3])
          .forEach((action) => siteEtab.set(action[2], action[3][colonnesSites.etab]));
        actionsReport.forEach((action) => {
          if (
            action[1] === tableSites &&
            colonnesSites.comp in action[3] &&
            action[3][colonnesSites.comp] === siteEtab.get(action[2])
          )
            action[3][colonnesSites.comp] = 0;
        });
      }
      acts.push(...actionsReport);
    }
    // références vers les sites fusionnés : signalements, liaisons, unités Atlas, sièges, sites déjà fusionnés en eux…
    if (versSites.size) {
      // fusions en chaîne dans le même lot (A dans B, B dans C) : chacun vers le dernier site gardé
      const finale = (identifiant) => {
        const vus = new Set();
        while (versSites.has(identifiant) && !vus.has(identifiant)) {
          vus.add(identifiant);
          identifiant = versSites.get(identifiant);
        }
        return identifiant;
      };
      for (const cle of versSites.keys()) versSites.set(cle, finale(cle));
      const refs = await window.References.chercher(file.meta, tableSites, new Set(versSites.keys()));
      const actionsReport = window.References.actions(refs, versSites);
      nRefs += actionsReport.length;
      acts.push(...actionsReport);
    }
    return { acts, ok: acceptees, erreurs, nRefs, absents };
  }
  // un lot : modifications du référentiel et décisions d'un bloc ; refus de Grist (rien n'a été écrit) : point par point,
  // référentiel puis décision, une action à la fois si besoin, pour écrire ce qui passe et dire ce qui bloque
  async function appliquerLot(lignes, surcharge) {
    const preparation = await preparerActions(lignes, surcharge);
    const decision = (ligne) => {
      if (surcharge.site != null && file.cols.valeur)
        ligne.valeur = file.idx.codeSite.get(surcharge.site) || String(surcharge.site);
      if (surcharge.lat != null && file.cols.valeur)
        ligne.valeur = `${(+surcharge.lat).toFixed(6)}, ${(+surcharge.lon).toFixed(6)}`;
      const modif =
        (ligne.action.op === "maj" && ligne.valeur && String(ligne.valeur) !== String(ligne.action.valeur)) ||
        (ligne.action.op === "campus" && ligne.valeur && ligne.valeur !== ligne.action.nom);
      return ["UpdateRecord", file.table, ligne.rid, champsDecision(ligne, modif ? "Modifier" : "Accepter")];
    };
    let acceptees = preparation.ok,
      nRefs = preparation.nRefs;
    if (!preparation.ok.length) return { ok: [], erreurs: preparation.erreurs, nRefs: 0, absents: 0 };
    try {
      await ecrire([...preparation.acts, ...preparation.ok.map(decision)]);
    } catch (err) {
      acceptees = [];
      nRefs = 0;
      for (const ligne of preparation.ok) {
        try {
          const preparationUnitaire = await preparerActions([ligne], surcharge);
          if (!preparationUnitaire.ok.length) {
            preparation.erreurs.push(...preparationUnitaire.erreurs);
            continue;
          }
          await ecrireDetaille(preparationUnitaire.acts);
          await ecrire([decision(ligne)]);
          acceptees.push(ligne);
          nRefs += preparationUnitaire.nRefs;
        } catch (erreur) {
          preparation.erreurs.push({ l: ligne, msg: erreur.message || String(erreur) });
        }
      }
    }
    return { ok: acceptees, erreurs: preparation.erreurs, nRefs, absents: preparation.absents };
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
        if (nLots > 1)
          dire(`Acceptation en cours : lot ${k + 1} / ${nLots} (${formaterNombre(bilan.ok.length)} point(s) écrits)…`);
        const resultat = await appliquerLot(lignes.slice(k * TAILLE_LOT, (k + 1) * TAILLE_LOT), surcharge);
        bilan.ok.push(...resultat.ok);
        bilan.erreurs.push(...resultat.erreurs);
        bilan.nRefs += resultat.nRefs;
        bilan.absents += resultat.absents;
        resultat.ok.forEach((ligne) => coches.delete(ligne.rid));
      }
      if (!bilan.ok.length && bilan.erreurs.length) {
        dire(`Non appliqué : ${listeErreurs(bilan.erreurs)}.`, "err");
        enCours = false;
        return;
      }
      await hoteActuel.relire();
      await apresEcriture(
        `${formaterNombre(bilan.ok.length)} point(s) accepté(s) et appliqué(s)${bilan.nRefs ? `, ${formaterNombre(bilan.nRefs)} référence(s) reportée(s)` : ""}${bilan.absents ? ` (dont ${formaterNombre(bilan.absents)} ligne(s) à retirer absente(s) du référentiel : rien à écrire)` : ""}.` +
          (bilan.erreurs.length
            ? ` Non appliqués (${formaterNombre(bilan.erreurs.length)}) : ${listeErreurs(bilan.erreurs)}.`
            : ""),
        dansBandeau && bilan.ok.length > 0,
        bilan.erreurs.length ? "err" : "ok",
      );
    } catch (err) {
      dire(`Non appliqué (${etape}) : ${err.message || err}`, "err");
    }
    enCours = false;
  }
  const listeErreurs = (erreurs) =>
    erreurs
      .slice(0, 25)
      .map((erreur) => `${erreur.l.vid} – ${erreur.l.type} (${erreur.msg})`)
      .join(" ; ") + (erreurs.length > 25 ? ` ; et ${formaterNombre(erreurs.length - 25)} autre(s)` : "");
  // tous les points applicables d'un clic qui répondent aux filtres, toutes pages confondues
  async function accepterFiltre() {
    const lignesApplicables = filtrer().filter((ligne) => modeDe(ligne) === "auto" && etatDe(ligne) === "a_traiter");
    if (!lignesApplicables.length) return;
    const parOperation = new Map();
    lignesApplicables.forEach((ligne) =>
      parOperation.set(ligne.action.op, (parOperation.get(ligne.action.op) || 0) + 1),
    );
    const actifs = Object.entries(filtres)
      .filter(([k, valeur]) => valeur && !["etat", "grouper"].includes(k))
      .map(([k, valeur]) => `${k === "acad" ? "académie" : k === "q" ? "texte" : k} = ${valeur}`);
    if (
      !confirm(
        `Accepter et appliquer ${formaterNombre(lignesApplicables.length)} point(s), toutes pages confondues${actifs.length ? ` (filtres : ${actifs.join(", ")})` : " (aucun filtre : toute la file)"} :\n${[...parOperation].map(([operation, k]) => `- ${formaterNombre(k)} ${OPS[operation]}`).join("\n")}\n\nLes modifications sont écrites dans le référentiel, par lots de ${TAILLE_LOT} ; les références vers les lignes retirées sont reportées sur la ligne qui les remplace.`,
      )
    )
      return;
    await appliquer(lignesApplicables, {}, false);
  }
  async function accepterLot() {
    const lignesApplicables = file.lignes.filter(
      (ligne) => coches.has(ligne.rid) && modeDe(ligne) === "auto" && etatDe(ligne) !== "traites",
    );
    if (!lignesApplicables.length) return;
    const parOperation = new Map();
    lignesApplicables.forEach((ligne) =>
      parOperation.set(ligne.action.op, (parOperation.get(ligne.action.op) || 0) + 1),
    );
    const detail = [...parOperation].map(([operation, k]) => `${formaterNombre(k)} ${OPS[operation]}`).join(", ");
    if (
      !confirm(
        `Accepter et appliquer ${formaterNombre(lignesApplicables.length)} point(s) : ${detail} ?\n\nLes modifications sont écrites dans le référentiel ; les références vers les lignes retirées sont reportées sur la ligne qui les remplace.`,
      )
    )
      return;
    await appliquer(lignesApplicables, {}, false);
  }

  /* ---------- ouvrir un point dans la vue « Établissements et sites » ---------- */
  function ouvrir(ligne) {
    const indexCodes = file.idx,
      action = ligne.action || {};
    // l'établissement du point (tous ses sites sur la carte), puis la carte cadrée sur les objets du point
    let ouvert = ligne.groupe != null && hoteActuel.ouvrirEtab(ligne.groupe);
    const site = /^SITE-/.test(ligne.objetId)
      ? ligne.objetId
      : action.op === "campus"
        ? (action.sites || []).find((code) => indexCodes.site.has(code))
        : null; // campus : son premier site
    if (!ouvert) ouvert = !!site && indexCodes.site.has(site) && hoteActuel.ouvrirSite(indexCodes.site.get(site));
    // établissement du point ; ligne retirée (plus proposée) : celle qui la remplace, ou celle qu'indique la proposition
    if (!ouvert)
      for (const code of [
        ligne.objetId,
        action.par,
        action.parent,
        (/ETAB-[A-Z]{0,2}\d+/.exec(ligne.proposition) || [])[0],
      ]) {
        if (code && indexCodes.etab.has(code) && hoteActuel.ouvrirEtab(indexCodes.etab.get(code))) {
          ouvert = true;
          break;
        }
      }
    if (!ouvert) {
      dire(
        `${ligne.objetId} : introuvable dans le référentiel (autre référentiel, ou ligne pas encore importée).`,
        "err",
      );
      return;
    }
    bandeauGroupe(ligne.groupe, ligne.rid);
  }
  // objets d'un point à montrer sur la carte : sites cités (objet, proposition, preuve, action), position de l'établissement,
  // coordonnées proposées
  function cibles(ligne) {
    const indexCodes = file.idx,
      action = ligne.action || {},
      txt = `${ligne.objetId} ${ligne.proposition} ${ligne.preuve}`;
    const codes = new Set([
      ...(txt.match(/SITE-[A-Z]{0,2}\d+/g) || []),
      ...(action.sites || []),
      ...(action.suggestion ? [action.suggestion] : []),
      ...(typeof action.site === "string" ? [action.site] : []),
    ]);
    const sitesR = [...codes].map((code) => indexCodes.site.get(code)).filter((identifiant) => identifiant != null),
      etabs = new Set();
    const ids = [
      ...new Set(
        [...(txt.match(/ETAB-[A-Z]{0,2}\d+/g) || []), action.id, action.parent, action.par].filter(
          (code) => code && /^ETAB-/.test(code),
        ),
      ),
    ];
    if (action.op === "siege" || (action.op === "position" && action.objet !== "site") || !sitesR.length)
      ids.forEach((code) => {
        const etablissement = indexCodes.etab.get(code);
        if (etablissement != null) etabs.add(etablissement);
      });
    const points =
      action.op === "position" && action.lat != null && action.lon != null
        ? [{ lat: action.lat, lon: action.lon, libelle: "position proposée" }]
        : [];
    return { sites: sitesR, etabs: [...etabs], points, codes: [...codes].filter((code) => !indexCodes.site.has(code)) };
  }
  function montrer(ligne) {
    const objets = cibles(ligne),
      sansCoord = hoteActuel.focaliser ? hoteActuel.focaliser(objets) : [],
      message = document.getElementById("fv-carte-msg");
    if (!message) return;
    const nombre = objets.sites.length + objets.etabs.length + objets.points.length;
    message.textContent = !nombre
      ? "Rien à situer sur la carte pour ce point."
      : `Sur la carte, entouré en orange : ${nombre} objet(s)${objets.points.length ? " (pointillé : position proposée)" : ""}.` +
        (sansCoord.length ? ` Sans coordonnées : ${sansCoord.join(", ")}.` : "") +
        (objets.codes.length ? ` Absents du référentiel des sites : ${objets.codes.join(", ")}.` : "");
  }
  // bandeau de la vue « Établissements et sites » : un point à la fois (carte cadrée dessus), navigation dans les points
  // à traiter du même établissement, sommaire repliable
  const triPoints = (pointA, pointB) =>
    pointA.priorite.localeCompare(pointB.priorite, "fr") ||
    pointA.famille.localeCompare(pointB.famille, "fr") ||
    pointA.type.localeCompare(pointB.type, "fr") ||
    pointA.rid - pointB.rid;
  function bandeauGroupe(groupe, rid) {
    const zone = hoteActuel.bandeau();
    if (!zone) return;
    let points =
      groupe == null
        ? []
        : file.lignes.filter((ligne) => ligne.groupe === groupe && etatDe(ligne) === "a_traiter").sort(triPoints);
    const ouvert = rid != null ? file.lignes.find((ligne) => ligne.rid === rid) : null;
    if (ouvert && !points.includes(ouvert)) points = [ouvert, ...points];
    if (!points.length) {
      fermerBandeau();
      return;
    }
    const cur = ouvert || points[0],
      i = points.indexOf(cur),
      k = applicables(points).length,
      sommaire = !!(bandeauG && bandeauG.groupe === groupe && bandeauG.sommaire);
    bandeauG = { groupe: groupe, ordre: points.map((point) => point.rid), courant: cur.rid, sommaire };
    zone.innerHTML = `<div class="qa-bandeau fv-bandeau"><div><strong>${esc(groupe == null ? cur.objetId : nomGroupe(groupe))}</strong> — ${formaterNombre(points.filter((point) => etatDe(point) === "a_traiter").length)} point(s) à traiter</div>
      <div class="outils fv-nav"><button type="button" data-fvn="prec"${i ? "" : " disabled"}>◀ Précédent</button><span>point ${i + 1} / ${points.length}</span>
        <button type="button" data-fvn="suiv"${i < points.length - 1 ? "" : " disabled"}>Suivant ▶</button><button type="button" class="lien" data-fvn="carte">Recentrer la carte</button></div>
      <p class="aide" id="fv-carte-msg"></p>
      <p class="aide fv-clavier">Clavier : <kbd>A</kbd> accepter · <kbd>R</kbd> refuser · <kbd>P</kbd> reporter · <kbd>←</kbd> <kbd>→</kbd> point précédent / suivant · <kbd>C</kbd> recentrer la carte</p>
      <ul class="qa-liste">${itemHtml(cur, true)}</ul>
      <details class="fv-sommaire"${sommaire ? " open" : ""}><summary>Tous les points de l'établissement (${points.length})</summary><ol>${points.map((point) => `<li${point === cur ? ` class="courant"` : ""}><button type="button" class="lien" data-fv-aller="${point.rid}">${esc(point.priorite.split(/\s/)[0] || "?")} · ${esc(point.type)} – ${esc(point.objetId)}${point.libelle ? ` ${esc(point.libelle)}` : ""}</button></li>`).join("")}</ol></details>
      <div class="outils">${k > 1 ? `<button type="button" data-fvb="lot">Accepter les ${k} applicables d'un clic</button>` : ""}<button type="button" class="lien" data-fvb="retour">← Retour à la file de vérification</button></div></div>`;
    zone.querySelector("[data-fvb=retour]").addEventListener("click", fermerBandeau);
    const lot = zone.querySelector("[data-fvb=lot]");
    if (lot) lot.addEventListener("click", () => accepterGroupe(groupe, true));
    zone.querySelector(".fv-sommaire").addEventListener("toggle", (evenement) => {
      if (bandeauG) bandeauG.sommaire = evenement.target.open;
    });
    zone.querySelectorAll("[data-fvn]").forEach((bouton) =>
      bouton.addEventListener("click", () => {
        if (bouton.dataset.fvn === "carte") {
          montrer(cur);
          return;
        }
        const j = i + (bouton.dataset.fvn === "suiv" ? 1 : -1);
        if (points[j]) bandeauGroupe(groupe, points[j].rid);
      }),
    );
    zone
      .querySelectorAll("[data-fv-aller]")
      .forEach((bouton) => bouton.addEventListener("click", () => bandeauGroupe(groupe, +bouton.dataset.fvAller)));
    zone.querySelectorAll(".fv-bandeau > .qa-liste > .fv-item").forEach((item) => {
      const ligne = file.lignes.find((entree) => entree.rid === +item.dataset.rid);
      if (!ligne) return;
      lierItem(item, ligne, true);
      // siège : le site choisi dans la liste est entouré sur la carte, avec la position de l'établissement
      const sel = item.querySelector("select[data-fvb=site]");
      if (sel && hoteActuel.focaliser)
        sel.addEventListener("change", () => {
          const objets = cibles(ligne);
          hoteActuel.focaliser({ sites: [+sel.value], etabs: objets.etabs });
        });
      item.querySelectorAll("button[data-fvb]").forEach((bouton) =>
        bouton.addEventListener("click", async () => {
          const com = item.querySelector("[data-fvl=commentaire]");
          if (com) ligne.commentaire = com.value.trim();
          if (bouton.dataset.fvb === "siege")
            await appliquer([ligne], { site: +item.querySelector("[data-fvb=site]").value }, true);
          if (bouton.dataset.fvb === "placer") {
            hoteActuel.dire(`Cliquez sur la carte pour placer ${ligne.objetId}.`);
            hoteActuel.placer((position) => appliquer([ligne], { lat: position.lat, lon: position.lng }, true));
          }
        }),
      );
    });
    montrer(cur);
  }
  // raccourcis clavier du bandeau (hors champ de saisie) : A accepter (ou action principale), R refuser, P reporter,
  // ← → point précédent / suivant, C recentrer la carte
  function clavier(evenement) {
    if (
      !bandeauG ||
      !hoteActuel ||
      !hoteActuel.zone.hidden ||
      evenement.ctrlKey ||
      evenement.metaKey ||
      evenement.altKey ||
      enCours
    )
      return;
    const elementCible = evenement.target;
    if (elementCible && (/^(INPUT|SELECT|TEXTAREA)$/.test(elementCible.tagName) || elementCible.isContentEditable))
      return;
    const zone = hoteActuel.bandeau(),
      item = zone && zone.querySelector(".fv-bandeau > .qa-liste > .fv-item");
    if (!item) return;
    const k = evenement.key.length === 1 ? evenement.key.toLowerCase() : evenement.key;
    const cible = {
      a: "[data-fvb=siege], [data-fv=accepter], [data-fv=fait], [data-fvb=placer]",
      r: "[data-fv=refuser]",
      p: "[data-fv=reporter]",
    }[k];
    const nav = { ArrowRight: "[data-fvn=suiv]", ArrowLeft: "[data-fvn=prec]", c: "[data-fvn=carte]" }[k];
    const bouton = cible ? item.querySelector(cible) : nav ? zone.querySelector(nav) : null;
    if (bouton && !bouton.disabled) {
      evenement.preventDefault();
      bouton.click();
    }
  }
  function fermerBandeau() {
    const zone = hoteActuel.bandeau();
    if (zone) zone.innerHTML = "";
    bandeauG = null;
    if (hoteActuel.focaliser) hoteActuel.focaliser({});
    hoteActuel.versFile();
  }

  /* ---------- montage ---------- */
  async function recharger() {
    if (chargement) return chargement;
    chargement = (async () => {
      try {
        await charger();
      } catch (err) {
        file = { erreur: `File de vérification illisible : ${err.message || err}` };
      }
      chargement = null;
      dessiner();
    })();
    return chargement;
  }
  window.FileVerif = {
    monter(hote) {
      hoteActuel = hote;
      document.addEventListener("keydown", clavier);
      return recharger();
    },
    recharger,
    afficher() {
      if (!file) recharger();
      else dessiner();
    },
    nombre: aTraiter,
  };
})();
