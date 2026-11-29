/* =====================================================================
   Socle v2 — fiche d'un établissement du référentiel, modifiable sur place
   ---------------------------------------------------------------------
   Utilisée par l'administration (onglet Référentiel) et par le widget « Référentiel des sites ».
   - toutes les colonnes du référentiel des établissements, sauf la clé et le lien d'accès (UUID, Lien) ;
     les principales d'abord (nom, sigle, type, rattachement, secteur, tutelle, effectif, localisation…),
     les autres repliées ; les formules en lecture seule ;
   - champ adapté au type de la colonne (nombre, date, liste de choix, case, référence vers une autre table) ;
   - chaque modification est enregistrée aussitôt (UpdateRecord) ;
   - « Ajouter une information au référentiel » crée une colonne (texte, nombre, liste de choix, case, date).
   Sert aussi à modifier une saisie (table des réponses, « À vérifier ») : options de charger { exclure: [colonnes],
   lectureSeule(colId, valeur, fiche) → vrai pour afficher sans modifier, ordre: "table" (ordre des colonnes, sans « Autres
   informations »), sansAjout: vrai (pas d'ajout de colonne) }.
   API : FicheEtab.charger(meta, table, options?) → fiche ; FicheEtab.html(fiche, idLigne, prefixe) ;
         FicheEtab.lier(racine, fiche, idLigne, { prefixe, dire(texte, erreur), apresAjout() }).
   ===================================================================== */
(function () {
  "use strict";
  const { esc } = Outils;
  const norm = (texte) =>
    String(texte ?? "")
      .normalize("NFD")
      .replace(/[̀-ͯ]/g, "")
      .toLowerCase();
  const refId = (valeur) =>
    typeof valeur === "number"
      ? valeur
      : valeur && typeof valeur === "object" && "rowId" in valeur
        ? valeur.rowId
        : Array.isArray(valeur) && valeur[0] === "R"
          ? valeur[2]
          : null;
  const cibleRef = (typeColonne) => (/^Ref(?:List)?:(.+)$/.exec(String(typeColonne || "")) || [])[1] || null;
  const PRIORITE = [
    /^(nom|etablissement)$/,
    /libelle_consolide/,
    /^sigle/,
    /^type|typologie/,
    /^niveau$/,
    /rattach/,
    /secteur|public_prive/,
    /tutelle|ministere/,
    /effectif|nombre.*etudiant|nb.*etudiant/,
    /^academie/,
    /^region/,
    /^departement/,
    /^commune/,
    /uai/,
    /^etat$/,
    /mots_cles/,
    /^mail|courriel/,
    /^site_web|url/,
    /^latitude/,
    /^longitude/,
  ];
  const cleTxt = (texte) =>
    norm(texte)
      .replace(/[^a-z0-9]+/g, "_")
      .replace(/^_+|_+$/g, "");
  const rang = (colonne) => {
    const k = PRIORITE.findIndex((motif) => motif.test(cleTxt(colonne.colId)) || motif.test(cleTxt(colonne.label)));
    return k < 0 ? 999 : k;
  };

  async function charger(meta, table, opts = {}) {
    const metaTable = meta[table];
    if (!metaTable) return null;
    const contenu = await Donnees.lire(table),
      exclure = new Set(opts.exclure || []);
    const cols = Object.values(metaTable.colonnes).filter(
      (colonne) =>
        !/^(manualSort|gristHelper)/.test(colonne.colId) &&
        !/^(uuid|lien|cle)$/i.test(colonne.colId) &&
        !exclure.has(colonne.colId),
    );
    const nomCol = (
      cols.find((colonne) => /^(nom|etablissement)$/i.test(colonne.colId) && /^Text/.test(colonne.type)) ||
      cols.find((colonne) => /^Text/.test(colonne.type)) ||
      {}
    ).colId;
    if (opts.ordre !== "table") cols.sort((colonneA, colonneB) => rang(colonneA) - rang(colonneB));
    // libellés des colonnes Référence (académie, établissement de rattachement…)
    const refs = {};
    for (const colonne of cols) {
      const cible = cibleRef(colonne.type);
      if (!cible || refs[cible]) continue;
      try {
        const contenuCible = cible === table ? contenu : await Donnees.lire(cible);
        const colonneNom =
          cible === table
            ? nomCol
            : Object.keys(contenuCible).find(
                (k) =>
                  /^(nom|libelle|intitule|etablissement)/i.test(k) &&
                  (contenuCible[k] || []).some((valeur) => typeof valeur === "string"),
              ) ||
              Object.keys(contenuCible).find(
                (k) => k !== "id" && (contenuCible[k] || []).some((valeur) => typeof valeur === "string"),
              );
        refs[cible] = contenuCible.id
          .map((id, i) => ({ id, lib: String(colonneNom ? (contenuCible[colonneNom][i] ?? "") : id) }))
          .sort((optionA, optionB) => optionA.lib.localeCompare(optionB.lib, "fr"));
      } catch (_) {
        refs[cible] = [];
      }
    }
    return {
      table,
      meta: metaTable,
      cols,
      t: contenu,
      nomCol,
      pos: Donnees.positions(contenu),
      principales: opts.ordre === "table" ? cols.length : cols.filter((colonne) => rang(colonne) < 999).length,
      refs,
      opts,
    };
  }
  const versDate = (secondes) =>
    typeof secondes === "number" ? new Date(secondes * 1000).toISOString().slice(0, 10) : "";
  function champ(fiche, colonne, i, prefixe) {
    const valeur = fiche.t[colonne.colId] ? fiche.t[colonne.colId][i] : null,
      typeBase = String(colonne.type).split(":")[0],
      id = `${prefixe}${colonne.colId}`;
    const lecture =
      colonne.isFormula ||
      !!(fiche.opts && fiche.opts.lectureSeule && fiche.opts.lectureSeule(colonne.colId, valeur, fiche));
    const lab = `<label for="${id}">${esc(colonne.label)}${colonne.isFormula ? ` <span class="aide">(formule)</span>` : lecture ? ` <span class="aide">(non modifiable ici)</span>` : ""}</label>`;
    let ctl;
    const montre = Array.isArray(valeur)
      ? valeur.slice(1).join(", ")
      : valeur == null
        ? "—"
        : typeof valeur === "number" && /^Date/.test(typeBase)
          ? typeBase === "Date"
            ? new Date(valeur * 1000).toLocaleString("fr-FR", { timeZone: "UTC", dateStyle: "short" }) // jour seul
            : Outils.dates.dateHeure(valeur, { dateStyle: "short", timeStyle: "short" })
          : typeof valeur === "object"
            ? JSON.stringify(valeur)
            : String(valeur);
    if (lecture)
      ctl = `<div class="aide fe-lecture" id="${id}">${esc(montre.length > 240 ? montre.slice(0, 240) + "…" : montre)}</div>`;
    else if (typeBase === "Bool")
      ctl = `<input type="checkbox" id="${id}" data-fe="${esc(colonne.colId)}"${valeur ? " checked" : ""}>`;
    else if (typeBase === "Int" || typeBase === "Numeric")
      ctl = `<input type="number" id="${id}" data-fe="${esc(colonne.colId)}" step="${typeBase === "Int" ? 1 : "any"}" value="${valeur ?? ""}">`;
    else if (typeBase === "Date")
      ctl = `<input type="date" id="${id}" data-fe="${esc(colonne.colId)}" value="${versDate(valeur)}">`;
    else if (typeBase === "DateTime")
      ctl = `<input type="datetime-local" id="${id}" data-fe="${esc(colonne.colId)}" value="${typeof valeur === "number" ? Outils.dates.valeurChamp(valeur, true) : ""}">`;
    else if (typeBase === "Choice") {
      let choix = [];
      try {
        choix = JSON.parse(colonne.widgetOptions || "{}").choices || [];
      } catch (_) {
        choix = [];
      }
      if (valeur && !choix.includes(valeur)) choix = [valeur, ...choix];
      ctl = `<select id="${id}" data-fe="${esc(colonne.colId)}"><option value="">—</option>${choix.map((valeurChoix) => `<option${valeurChoix === valeur ? " selected" : ""}>${esc(valeurChoix)}</option>`).join("")}</select>`;
    } else if (typeBase === "Ref") {
      const options = fiche.refs[cibleRef(colonne.type)] || [],
        identifiantRef = refId(valeur);
      ctl = `<select id="${id}" data-fe="${esc(colonne.colId)}"><option value="">—</option>${options.map((option) => `<option value="${option.id}"${option.id === identifiantRef ? " selected" : ""}>${esc(option.lib)}</option>`).join("")}</select>`;
    } else if (typeBase === "ChoiceList" || typeBase === "RefList")
      ctl = `<input type="text" id="${id}" data-fe="${esc(colonne.colId)}" data-liste="1" value="${esc(Array.isArray(valeur) ? valeur.slice(1).join(", ") : "")}" placeholder="valeurs séparées par des virgules"${typeBase === "RefList" ? " disabled" : ""}>`;
    else {
      const txt = valeur == null ? "" : String(valeur);
      ctl =
        txt.length > 90
          ? `<textarea id="${id}" data-fe="${esc(colonne.colId)}" rows="2">${esc(txt)}</textarea>`
          : `<input type="text" id="${id}" data-fe="${esc(colonne.colId)}" value="${esc(txt)}">`;
    }
    return `<div class="fe-champ">${lab}${ctl}</div>`;
  }
  function html(fiche, idLigne, prefixe = "fe-") {
    const i = fiche && fiche.pos.get(+idLigne);
    if (i === undefined) return "";
    if (fiche.opts && fiche.opts.sansAjout)
      return `<div class="fe-grille">${fiche.cols
        .slice(0, fiche.principales)
        .map((colonne) => champ(fiche, colonne, i, prefixe))
        .join("")}</div>`;
    return `<div class="fe-grille">${fiche.cols
      .slice(0, fiche.principales)
      .map((colonne) => champ(fiche, colonne, i, prefixe))
      .join("")}</div>
      ${
        fiche.cols.length > fiche.principales
          ? `<details class="fe-autres"><summary>Autres informations (${fiche.cols.length - fiche.principales})</summary><div class="fe-grille">${fiche.cols
              .slice(fiche.principales)
              .map((colonne) => champ(fiche, colonne, i, prefixe))
              .join("")}</div></details>`
          : ""
      }
      <details class="fe-autres"><summary>Ajouter une information au référentiel</summary>
        <div class="sites-outils fe-ajout-ligne"><label>Nom <input type="text" id="${prefixe}nouv" placeholder="ex. Tutelle, Effectif 2026"></label>
          <label>Type <select id="${prefixe}type"><option value="Text">Texte</option><option value="Int">Nombre entier</option><option value="Numeric">Nombre décimal</option><option value="Choice">Liste de choix</option><option value="Bool">Case à cocher</option><option value="Date">Date</option></select></label>
          <button type="button" class="secondaire" id="${prefixe}ajout">Ajouter la colonne</button></div>
        <p class="aide">La colonne est créée dans « ${esc(fiche.table)} » pour tous les établissements. Pour une liste de choix, les choix se règlent ensuite dans Grist (options de la colonne).</p></details>`;
  }
  function lier(racine, fiche, idLigne, opts = {}) {
    const prefixe = opts.prefixe || "fe-",
      dire = opts.dire || (() => {}),
      id = +idLigne,
      i = fiche && fiche.pos.get(id);
    if (i === undefined) return;
    racine.querySelectorAll("[data-fe]").forEach((controle) =>
      controle.addEventListener("change", async () => {
        const colonne = fiche.cols.find((candidate) => candidate.colId === controle.dataset.fe),
          typeBase = String(colonne.type).split(":")[0];
        let valeur;
        if (typeBase === "Bool") valeur = controle.checked;
        else if (typeBase === "Int" || typeBase === "Numeric")
          valeur =
            controle.value === ""
              ? null
              : typeBase === "Int"
                ? parseInt(controle.value, 10)
                : parseFloat(controle.value);
        else if (typeBase === "Date") valeur = controle.value ? Date.parse(controle.value + "T00:00:00Z") / 1000 : null;
        else if (typeBase === "DateTime")
          valeur = controle.value ? Outils.dates.depuisChamp(controle.value) / 1000 : null;
        else if (typeBase === "Ref") valeur = +controle.value || 0;
        else if (controle.dataset.liste) {
          const liste = controle.value
            .split(/\s*,\s*/)
            .map((morceau) => morceau.trim())
            .filter(Boolean);
          valeur = liste.length ? ["L", ...liste] : null;
        } else valeur = controle.value.trim() === "" ? null : controle.value;
        try {
          await Donnees.ecrire([["UpdateRecord", fiche.table, id, { [colonne.colId]: valeur }]]);
          if (!fiche.t[colonne.colId]) fiche.t[colonne.colId] = fiche.t.id.map(() => null);
          fiche.t[colonne.colId][i] = valeur;
          dire(`${colonne.label} enregistré.`);
          if (opts.apresModif) opts.apresModif(colonne.colId, valeur);
        } catch (erreur) {
          dire(`${colonne.label} non enregistré (${erreur.message || erreur}).`, true);
        }
      }),
    );
    const boutonAjout = racine.querySelector(`#${prefixe}ajout`);
    if (boutonAjout)
      boutonAjout.addEventListener("click", async () => {
        const champNom = racine.querySelector(`#${prefixe}nouv`),
          lib = champNom.value.trim(),
          type = racine.querySelector(`#${prefixe}type`).value;
        if (!lib) {
          champNom.focus();
          return;
        }
        let cid = cleTxt(lib).replace(/^(\d)/, "C_$1") || "Information";
        cid = cid.charAt(0).toUpperCase() + cid.slice(1);
        while (fiche.meta.colonnes[cid]) cid += "_2";
        boutonAjout.disabled = true;
        try {
          await Donnees.ecrire([
            ["AddColumn", fiche.table, cid, { type, isFormula: false, label: lib, untieColIdFromLabel: true }],
          ]);
          if (opts.apresAjout) await opts.apresAjout(cid, lib);
        } catch (erreur) {
          boutonAjout.disabled = false;
          dire(`Colonne non créée (${erreur.message || erreur}).`, true);
        }
      });
  }
  window.FicheEtab = { charger, html, lier };
})();
