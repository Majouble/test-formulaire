/* =====================================================================
   Administration v2 — onglet « Référentiel » : import de l'annuaire de l'éducation nationale
   Source : jeu de données open data « fr-en-annuaire-education » (data.education.gouv.fr, API OpenDataSoft v2.1).
   Principe :
   - filtre sur les académies de la clé « general » de Config, puis sur les types d'établissements choisis ;
   - rapprochement par UAI : les lignes existantes sont mises à jour, les nouvelles ajoutées ;
   - rien n'est supprimé : les établissements saisis à la main et ceux sortis de l'annuaire sont conservés
     (des signalements peuvent y renvoyer).
   Réglages mémorisés dans la clé « annuaire_en » de Config.
   ===================================================================== */
(function () {
  "use strict";
  const { esc, $ } = Outils;
  const formaterNombre = (nombre) => Number(nombre || 0).toLocaleString("fr-FR");

  const API = "https://data.education.gouv.fr/api/explore/v2.1/catalog/datasets/fr-en-annuaire-education";
  const ORIGINE = "Annuaire EN";
  // Champ de l'annuaire → rôle du référentiel
  const CHAMPS_ROLES = {
    UAI: "identifiant_de_l_etablissement",
    Nom: "nom_etablissement",
    Type: "type_etablissement",
    Commune: "nom_commune",
    Academie: "libelle_academie",
    Departement: "libelle_departement",
    Mail: "mail",
  };
  // Rôles facultatifs du socle, remplis si le champ existe dans le jeu de données
  const CHAMPS_ROLES_OPTION = {
    Statut_public_prive: "statut_public_prive",
    Libelle_nature: "libelle_nature",
    Nom_circonscription: "nom_circonscription",
    Latitude: "latitude",
    Longitude: "longitude",
  };
  const CHAMP_ETAT = "etat"; // « OUVERT » / « FERME » … (si présent dans le jeu de données)
  const TAILLE_LOT = 400; // lignes par envoi à Grist
  const TYPES_GRIST = {
    text: "Text",
    int: "Int",
    double: "Numeric",
    date: "Date",
    datetime: "DateTime:Europe/Paris",
    boolean: "Bool",
  };

  let champsJeu = null; // [{ name, label, type }] du jeu de données
  let apercu = null; // { types: [{ type, n }], academies: [{ academie, n }] }
  let analyse = null; // résultat du rapprochement, avant import

  /* ---------- Accès à l'API open data ---------- */
  async function lireJson(url) {
    let reponse;
    try {
      reponse = await fetch(url);
    } catch (erreur) {
      throw new Error(
        "Le site data.education.gouv.fr est injoignable depuis votre navigateur (réseau, pare-feu ou proxy).",
      );
    }
    if (!reponse.ok) {
      let detail = "";
      try {
        detail = (await reponse.json()).message || "";
      } catch (_) {}
      throw new Error(`L'API open data a répondu ${reponse.status}${detail ? ` : ${detail}` : ""}`);
    }
    return reponse.json();
  }
  const guillemets = (valeur) => `"${String(valeur).replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
  function clauseWhere(academies, types, ouverts) {
    const conditions = [];
    if (academies.length)
      conditions.push(
        `(${academies.map((academie) => `${CHAMPS_ROLES.Academie}=${guillemets(academie)}`).join(" OR ")})`,
      );
    if (types && types.length)
      conditions.push(
        `(${types.map((typeEtablissement) => `${CHAMPS_ROLES.Type}=${guillemets(typeEtablissement)}`).join(" OR ")})`,
      );
    if (ouverts && champsJeu && champsJeu.some((champ) => champ.name === CHAMP_ETAT))
      conditions.push(`${CHAMP_ETAT}="OUVERT"`);
    return conditions.join(" AND ");
  }
  async function lireChampsJeu() {
    if (champsJeu) return champsJeu;
    const description = await lireJson(API);
    const fields = description.fields || (description.dataset && description.dataset.fields) || [];
    champsJeu = fields.map((champApi) => ({
      name: champApi.name,
      label: champApi.label || champApi.name,
      type: champApi.type,
    }));
    const manquants = Object.values(CHAMPS_ROLES).filter(
      (nomChamp) => !champsJeu.some((champ) => champ.name === nomChamp),
    );
    if (manquants.length) throw new Error(`Le jeu de données a changé : champs introuvables ${manquants.join(", ")}.`);
    return champsJeu;
  }
  async function compterPar(champ, where) {
    const url =
      `${API}/records?select=${encodeURIComponent(`${champ}, count(*) as n`)}&group_by=${encodeURIComponent(champ)}` +
      `&limit=100${where ? `&where=${encodeURIComponent(where)}` : ""}`;
    const resultat = await lireJson(url);
    return (resultat.results || [])
      .map((ligne) => ({ valeur: ligne[champ], n: ligne.n }))
      .sort((premier, second) => second.n - premier.n);
  }
  async function telecharger(where, champs) {
    const url = `${API}/exports/json?select=${encodeURIComponent(champs.join(","))}${where ? `&where=${encodeURIComponent(where)}` : ""}`;
    return lireJson(url);
  }

  /* ---------- Contexte Grist ---------- */
  async function contexte() {
    const meta = await Socle.lireMeta(),
      config = await Socle.lireConfig(meta);
    if (!config) throw new Error("La table Config n'existe pas : terminez d'abord l'installation.");
    // annuaire de l'éducation nationale : importé dans le référentiel du champ EN (premier ou second champ du document)
    const general = Socle.general(config),
      table = (Socle.espaces(general).find((espace) => espace.champ === "EN") || { referentiel: general.referentiel })
        .referentiel,
      tMeta = meta[table];
    if (!tMeta) throw new Error(`La table du référentiel « ${table} » n'existe pas : terminez d'abord l'installation.`);
    const roles = Socle.associerColonnes(
      "referentiel",
      tMeta,
      { reponses: general.reponses, referentiel: table },
      table === general.referentiel ? (config.valeurs.roles || {}).referentiel || {} : {},
      {},
    );
    const reglages = config.valeurs.annuaire_en || {};
    return { meta, config, g: general, table, tMeta, roles, reglages };
  }

  /* ---------- Écran ---------- */
  function statut(texte, type) {
    const zoneStatut = $("ref-statut");
    zoneStatut.textContent = texte || "";
    zoneStatut.className = `statut ${type || ""}`;
  }

  async function afficher() {
    statut("");
    let contexteActuel;
    try {
      contexteActuel = await contexte();
    } catch (erreur) {
      $("ref-contexte").innerHTML = `<p class="statut err">${esc(erreur.message)}</p>`;
      $("ref-etape1").hidden = true;
      return;
    }
    $("ref-etape1").hidden = false;
    const { table, roles, reglages } = contexteActuel;
    const manquants = ["UAI", "Nom", "Academie"].filter((role) => !(roles[role] && roles[role].col));
    $("ref-contexte").innerHTML = `
      <p>Table cible : <strong>${esc(table)}</strong>.</p>
      ${manquants.length ? `<p class="statut err">Rôles introuvables dans ${esc(table)} : ${manquants.join(", ")}. Corrigez-les dans l'onglet Installation.</p>` : ""}
      ${reglages.derniere_mise_a_jour ? `<p class="aide">Dernier import : ${esc(Outils.dates.dateHeure(reglages.derniere_mise_a_jour))}, ${formaterNombre(reglages.nb)} établissement(s) de l'annuaire.</p>` : ""}`;
    $("ref-ouverts").checked = reglages.ouverts_seulement !== false;
    dessinerAcademies(contexteActuel);
    $("btn-ref-apercu").disabled = !!manquants.length;
  }

  /* ---------- Académies couvertes (clé « general » de Config) ----------
     Liste lue dans l'annuaire (orthographe exacte, nombre d'établissements ouverts) ; cases cochées = académies du document. */
  let academiesAnnuaire = null,
    academiesChoisies = null;
  async function dessinerAcademies(contexteActuel) {
    const zoneAcademies = $("ref-academies-choix");
    if (academiesChoisies === null) academiesChoisies = new Set(contexteActuel.g.academies || []);
    if (!academiesAnnuaire) {
      zoneAcademies.innerHTML = `<p class="aide">Lecture de la liste des académies dans l'annuaire…</p>`;
      try {
        academiesAnnuaire = (await compterPar(CHAMPS_ROLES.Academie, ""))
          .filter((academie) => academie.valeur)
          .sort((premiere, seconde) =>
            Socle.normaliser(premiere.valeur).localeCompare(Socle.normaliser(seconde.valeur)),
          );
      } catch (erreur) {
        academiesAnnuaire = [];
      }
    }
    // académies enregistrées absentes de l'annuaire (orthographe) : affichées pour pouvoir les décocher
    const liste = [
      ...academiesAnnuaire.map((entree) => ({ v: entree.valeur, n: entree.n })),
      ...[...academiesChoisies]
        .filter((academieChoisie) => !academiesAnnuaire.some((entree) => entree.valeur === academieChoisie))
        .map((academieChoisie) => ({ v: academieChoisie, n: null })),
    ];
    const enregistrees = new Set(contexteActuel.g.academies || []),
      modifie = liste.some((entree) => academiesChoisies.has(entree.v) !== enregistrees.has(entree.v));
    zoneAcademies.innerHTML = `<div class="groupe">Académies couvertes par le document</div>
      <p class="aide" style="margin:0 0 6px">Elles limitent l'import, les cartes et les critères de répartition. Aucune cochée = toute la France (environ 65 000 établissements).</p>
      ${
        liste.length
          ? `<div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(190px,1fr));gap:2px 12px">${liste
              .map(
                (
                  entree,
                  i,
                ) => `<label class="etape" style="padding:2px 0;border:0"><input type="checkbox" data-aca="${i}"${academiesChoisies.has(entree.v) ? " checked" : ""}>
          <span>${esc(entree.v)}${entree.n != null ? ` <span class="pastille">${formaterNombre(entree.n)}</span>` : ` <span class="pastille manque">absente de l'annuaire</span>`}</span></label>`,
              )
              .join("")}</div>`
          : `<p class="statut err">Annuaire injoignable : liste des académies indisponible.</p>`
      }
      <div class="boutons"><button class="secondaire" id="ref-aca-enregistrer"${modifie ? "" : " disabled"}>Enregistrer les académies</button>
        <button class="lien-btn" id="ref-aca-aucune" type="button">Tout décocher</button><span class="statut" id="ref-aca-statut" role="status"></span></div>`;
    zoneAcademies.querySelectorAll("[data-aca]").forEach((caseACocher) =>
      caseACocher.addEventListener("change", () => {
        const nomAcademie = liste[+caseACocher.dataset.aca].v;
        if (caseACocher.checked) academiesChoisies.add(nomAcademie);
        else academiesChoisies.delete(nomAcademie);
        $("ref-aca-enregistrer").disabled = !liste.some(
          (entree) => academiesChoisies.has(entree.v) !== enregistrees.has(entree.v),
        );
      }),
    );
    $("ref-aca-aucune").addEventListener("click", () => {
      academiesChoisies.clear();
      dessinerAcademies(contexteActuel);
    });
    $("ref-aca-enregistrer").addEventListener("click", async () => {
      if (await enregistrerAcademies()) {
        const nouveauContexte = await contexte();
        dessinerAcademies(nouveauContexte);
      }
    });
  }
  // Enregistre les académies cochées si elles diffèrent de Config ; renvoie true si c'est fait (ou rien à faire)
  async function enregistrerAcademies() {
    if (academiesChoisies === null) return true;
    const contexteActuel = await contexte(),
      avant = contexteActuel.g.academies || [];
    const ordre = academiesAnnuaire ? academiesAnnuaire.map((academie) => academie.valeur) : [];
    const apres = [...academiesChoisies].sort(
      (premiere, seconde) => (ordre.indexOf(premiere) + 1 || 999) - (ordre.indexOf(seconde) + 1 || 999),
    );
    if (apres.length === avant.length && apres.every((academie) => avant.includes(academie))) return true;
    try {
      await Socle.ecrireConfig("general", {
        ...(contexteActuel.config.valeurs.general || Socle.DEFAUTS_GENERAL),
        academies: apres,
      });
      const zoneStatut = $("ref-aca-statut");
      if (zoneStatut) {
        zoneStatut.textContent = `Académies enregistrées (${apres.length || "toutes"}).`;
        zoneStatut.className = "statut ok";
      }
      return true;
    } catch (erreur) {
      statut(`Académies non enregistrées (${erreur.message || erreur}).`, "err");
      return false;
    }
  }

  // Étape 1 : aperçu des volumes par type et par académie, sans rien télécharger d'autre
  async function etapeApercu() {
    statut("Interrogation de l'annuaire…");
    $("btn-ref-apercu").disabled = true;
    try {
      if (!(await enregistrerAcademies())) {
        $("btn-ref-apercu").disabled = false;
        return;
      }
      const contexteActuel = await contexte();
      await lireChampsJeu();
      const where = clauseWhere(contexteActuel.g.academies, null, $("ref-ouverts").checked);
      const [types, academies] = await Promise.all([
        compterPar(CHAMPS_ROLES.Type, where),
        compterPar(CHAMPS_ROLES.Academie, where),
      ]);
      apercu = { types, academies };
      const absentes = contexteActuel.g.academies.filter(
        (academie) => !academies.some((entree) => Socle.normaliser(entree.valeur) === Socle.normaliser(academie)),
      );
      const deja = contexteActuel.reglages.types; // types retenus lors du dernier import
      $("ref-types").innerHTML = types
        .map(
          (typeEtablissement, i) => `<label class="etape" style="padding:4px 0"><input type="checkbox" data-type="${i}"
          ${!deja || deja.includes(typeEtablissement.valeur) ? "checked" : ""}><span>${esc(typeEtablissement.valeur || "(sans type)")} <span class="pastille">${formaterNombre(typeEtablissement.n)}</span></span></label>`,
        )
        .join("");
      const dejaChamps = new Set(contexteActuel.reglages.champs || []);
      const pris = new Set([...Object.values(CHAMPS_ROLES), ...Object.values(CHAMPS_ROLES_OPTION), CHAMP_ETAT]);
      $("ref-champs").innerHTML = champsJeu
        .filter((champ) => !pris.has(champ.name) && TYPES_GRIST[champ.type])
        .map(
          (champ) =>
            `<label class="etape" style="padding:2px 0"><input type="checkbox" data-champ="${esc(champ.name)}" ${dejaChamps.has(champ.name) ? "checked" : ""}>
          <span>${esc(champ.label)} <code>${esc(champ.name)}</code></span></label>`,
        )
        .join("");
      $("ref-colonnes").innerHTML = tableauColonnes(contexteActuel);
      $("ref-academies").innerHTML =
        academies
          .map((academie) => `<span class="pastille ok">${esc(academie.valeur)} : ${formaterNombre(academie.n)}</span>`)
          .join(" ") +
        (absentes.length
          ? `<p class="statut err">Aucun établissement pour : ${absentes.map(esc).join(", ")}. Décochez-les dans la liste des académies ci-dessus.</p>`
          : "");
      $("ref-etape2").hidden = false;
      $("ref-etape3").hidden = true;
      statut("");
    } catch (erreur) {
      statut(erreur.message, "err");
    }
    $("btn-ref-apercu").disabled = false;
  }

  // Colonnes remplies d'office : rôle du socle → colonne du référentiel ← champ de l'annuaire
  const LIBELLES_ROLES = {
    UAI: "UAI",
    Nom: "Nom",
    Type: "Type",
    Commune: "Commune",
    Academie: "Académie",
    Departement: "Département",
    Mail: "Courriel",
    Statut_public_prive: "Public / privé",
    Libelle_nature: "Nature (libellé)",
    Nom_circonscription: "Circonscription",
    Latitude: "Latitude",
    Longitude: "Longitude",
  };
  function tableauColonnes(contexteActuel) {
    const colonneDuRole = (role) => contexteActuel.roles[role] && contexteActuel.roles[role].col;
    const ligne = (role, champ, oblig) => {
      const champAnnuaire = champsJeu.find((champJeu) => champJeu.name === champ),
        colonne = colonneDuRole(role) || (contexteActuel.tMeta.colonnes[role] ? role : null);
      const etat = !champAnnuaire
        ? `<span class="pastille manque">absent de l'annuaire</span>`
        : colonne
          ? `<span class="pastille ok">colonne ${esc(colonne)}</span>`
          : oblig
            ? `<span class="pastille manque">rôle introuvable</span>`
            : `<span class="pastille">créée : ${esc(role)}</span>`;
      return `<tr><td>${esc(LIBELLES_ROLES[role] || role)}</td><td><code>${esc(champ)}</code>${champAnnuaire && champAnnuaire.label ? ` <span class="aide">${esc(champAnnuaire.label)}</span>` : ""}</td><td>${etat}</td></tr>`;
    };
    const colonneRegion = colonneDuRole("Region_academique"),
      colonneOrigine = colonneDuRole("Origine");
    return `<table class="eq-table"><thead><tr><th>Information</th><th>Champ de l'annuaire</th><th>Colonne du référentiel</th></tr></thead><tbody>
      ${Object.entries(CHAMPS_ROLES)
        .map(([role, champ]) => ligne(role, champ, true))
        .join("")}
      ${Object.entries(CHAMPS_ROLES_OPTION)
        .map(([role, champ]) => ligne(role, champ, false))
        .join("")}
      <tr><td>Région académique</td><td><span class="aide">déduite de l'académie</span></td><td>${colonneRegion ? `<span class="pastille ok">colonne ${esc(colonneRegion)}</span>` : `<span class="pastille">non remplie (pas de colonne)</span>`}</td></tr>
      <tr><td>Origine</td><td><span class="aide">« ${esc(ORIGINE)} »</span></td><td>${colonneOrigine ? `<span class="pastille ok">colonne ${esc(colonneOrigine)}</span>` : `<span class="pastille">non remplie (pas de colonne)</span>`}</td></tr>
      ${$("ref-ouverts").checked ? `<tr><td colspan="3" class="aide">Établissements fermés exclus (champ <code>${CHAMP_ETAT}</code>).</td></tr>` : ""}
    </tbody></table>`;
  }

  const typesCoches = () =>
    [...document.querySelectorAll("#ref-types input:checked")].map(
      (caseACocher) => apercu.types[+caseACocher.dataset.type].valeur,
    );
  const champsCoches = () =>
    [...document.querySelectorAll("#ref-champs input:checked")].map((caseACocher) => caseACocher.dataset.champ);
  const nomColonne = (champ) => champ.charAt(0).toUpperCase() + champ.slice(1); // statut_public_prive → Statut_public_prive

  // Valeur à écrire dans une colonne de référence : id de la ligne cible dont une colonne texte porte ce libellé
  async function resolveurRefs(contexteActuel) {
    const caches = {};
    return async (metaColonne, valeur) => {
      const cible = Socle.cibleRef(metaColonne.type);
      if (!cible) return valeur;
      if (!caches[cible]) {
        const tableCible = await Donnees.lire(cible),
          index = new Map();
        for (const [identifiantColonne, valeurs] of Object.entries(tableCible))
          if (identifiantColonne !== "id" && Array.isArray(valeurs))
            valeurs.forEach((cellule, i) => {
              if (typeof cellule === "string" && !index.has(Socle.normaliser(cellule)))
                index.set(Socle.normaliser(cellule), tableCible.id[i]);
            });
        caches[cible] = index;
      }
      return caches[cible].get(Socle.normaliser(valeur)) || null;
    };
  }

  // Étape 2 : téléchargement et rapprochement par UAI, sans rien écrire
  async function etapeAnalyse() {
    const types = typesCoches();
    if (!types.length) {
      statut("Cochez au moins un type d'établissement.", "err");
      return;
    }
    statut("Téléchargement de l'annuaire…");
    $("btn-ref-analyser").disabled = true;
    try {
      const contexteActuel = await contexte();
      const extras = champsCoches();
      const colonneDuRole = (role) => contexteActuel.roles[role] && contexteActuel.roles[role].col;
      // rôles facultatifs sans colonne (ex. Nom_circonscription) : colonne créée à l'import, au nom du rôle
      const optionsNeuves = Object.entries(CHAMPS_ROLES_OPTION).filter(
        ([role, champ]) =>
          !colonneDuRole(role) &&
          !contexteActuel.tMeta.colonnes[role] &&
          champsJeu.some((champJeu) => champJeu.name === champ),
      );
      optionsNeuves.forEach(([role]) => {
        contexteActuel.roles[role] = { col: role };
      });
      const options = Object.entries(CHAMPS_ROLES_OPTION).filter(
        ([role, champ]) => colonneDuRole(role) && champsJeu.some((champJeu) => champJeu.name === champ),
      );
      const champs = [...Object.values(CHAMPS_ROLES), ...options.map(([, champ]) => champ), ...extras];
      const lignes = await telecharger(
        clauseWhere(contexteActuel.g.academies, types, $("ref-ouverts").checked),
        champs,
      );
      statut(`${formaterNombre(lignes.length)} établissements téléchargés, comparaison avec ${contexteActuel.table}…`);

      // colonnes cibles : rôles résolus + colonnes supplémentaires (créées si besoin)
      const aCreer = [
        ...optionsNeuves.map(([role, champ]) => ({
          id: role,
          type: TYPES_GRIST[champsJeu.find((champJeu) => champJeu.name === champ).type] || "Text",
        })),
        ...extras
          .filter(
            (champExtra) =>
              !contexteActuel.tMeta.colonnes[nomColonne(champExtra)] &&
              !optionsNeuves.some(([role]) => role === nomColonne(champExtra)),
          )
          .map((champExtra) => ({
            id: nomColonne(champExtra),
            type: TYPES_GRIST[champsJeu.find((champJeu) => champJeu.name === champExtra).type] || "Text",
          })),
      ];
      const cibles = [
        ...Object.entries(CHAMPS_ROLES)
          .filter(([role]) => colonneDuRole(role))
          .map(([role, champ]) => ({ colonne: colonneDuRole(role), lire: (ligneAnnuaire) => ligneAnnuaire[champ] })),
        ...options.map(([role, champ]) => ({
          colonne: colonneDuRole(role),
          lire: (ligneAnnuaire) => ligneAnnuaire[champ],
        })),
        ...(colonneDuRole("Region_academique")
          ? [
              {
                colonne: colonneDuRole("Region_academique"),
                lire: (ligneAnnuaire) => Socle.regionDeAcademie(ligneAnnuaire[CHAMPS_ROLES.Academie]),
              },
            ]
          : []),
        ...extras.map((champExtra) => ({
          colonne: nomColonne(champExtra),
          lire: (ligneAnnuaire) => ligneAnnuaire[champExtra],
        })),
      ];
      const colonneOrigine = colonneDuRole("Origine");

      const existant = await Donnees.lire(contexteActuel.table);
      const colonneUai = colonneDuRole("UAI"),
        parUai = new Map();
      existant.id.forEach((id, i) => {
        const uaiExistant = String(existant[colonneUai][i] || "")
          .trim()
          .toUpperCase();
        if (uaiExistant && !parUai.has(uaiExistant)) parUai.set(uaiExistant, i);
      });
      const resolveur = await resolveurRefs(contexteActuel);
      const ajouts = [],
        majs = [],
        vus = new Set();
      let inchanges = 0,
        rattaches = 0,
        refsIntrouvables = 0;
      for (const ligneAnnuaire of lignes) {
        const uai = String(ligneAnnuaire[CHAMPS_ROLES.UAI] || "")
          .trim()
          .toUpperCase();
        if (!uai || vus.has(uai)) continue;
        vus.add(uai);
        const fields = {};
        for (const cible of cibles) {
          let valeur = cible.lire(ligneAnnuaire);
          if (valeur === undefined) valeur = null;
          const metaColonne = contexteActuel.tMeta.colonnes[cible.colonne];
          if (metaColonne && /^Ref:/.test(metaColonne.type) && valeur != null && valeur !== "") {
            const id = await resolveur(metaColonne, valeur);
            if (id == null) refsIntrouvables++;
            valeur = id;
          }
          fields[cible.colonne] = valeur;
        }
        if (colonneOrigine) fields[colonneOrigine] = ORIGINE;
        const i = parUai.get(uai);
        if (i === undefined) {
          ajouts.push(fields);
          continue;
        }
        const diff = {};
        for (const [k, valeur] of Object.entries(fields)) {
          const avant = existant[k] ? existant[k][i] : undefined;
          if (
            !(
              avant === valeur ||
              (avant == null && (valeur == null || valeur === "")) ||
              (typeof avant === "number" && typeof valeur === "number" && Math.abs(avant - valeur) < 1e-9)
            )
          )
            diff[k] = valeur;
        }
        if (colonneOrigine && existant[colonneOrigine] && existant[colonneOrigine][i] === "Manuel") rattaches++;
        if (Object.keys(diff).length) majs.push({ id: existant.id[i], fields: diff });
        else inchanges++;
      }
      // Lignes de l'annuaire, dans le périmètre, qui n'y figurent plus : conservées, seulement comptées
      const academiesDoc = new Set(contexteActuel.g.academies.map(Socle.normaliser)),
        colonneAcademie = colonneDuRole("Academie");
      let sorties = 0;
      if (colonneOrigine)
        existant.id.forEach((id, i) => {
          const uaiExistant = String(existant[colonneUai][i] || "")
            .trim()
            .toUpperCase();
          if (
            existant[colonneOrigine][i] === ORIGINE &&
            uaiExistant &&
            !vus.has(uaiExistant) &&
            (!academiesDoc.size ||
              typeof existant[colonneAcademie][i] !== "string" ||
              academiesDoc.has(Socle.normaliser(existant[colonneAcademie][i])))
          )
            sorties++;
        });
      analyse = {
        ctx: contexteActuel,
        types,
        extras,
        aCreer,
        ajouts,
        majs,
        inchanges,
        rattaches,
        sorties,
        refsIntrouvables,
        total: vus.size,
      };
      $("ref-bilan").innerHTML = `<table><tbody>
        <tr><td>Établissements téléchargés</td><td><strong>${formaterNombre(analyse.total)}</strong></td></tr>
        <tr><td>À ajouter</td><td><strong>${formaterNombre(ajouts.length)}</strong></td></tr>
        <tr><td>À mettre à jour</td><td><strong>${formaterNombre(majs.length)}</strong>${rattaches ? ` (dont ${formaterNombre(rattaches)} saisis à la main, rattachés à l'annuaire)` : ""}</td></tr>
        <tr><td>Inchangés</td><td>${formaterNombre(inchanges)}</td></tr>
        <tr><td>Sortis de l'annuaire ou d'un type non retenu</td><td>${formaterNombre(sorties)} <span class="aide">(conservés)</span></td></tr>
        ${aCreer.length ? `<tr><td>Colonnes créées</td><td>${aCreer.map((colonneACreer) => `<code>${esc(colonneACreer.id)}</code>`).join(" ")}</td></tr>` : ""}
        ${refsIntrouvables ? `<tr><td colspan="2" class="statut err">${formaterNombre(refsIntrouvables)} valeur(s) sans correspondance dans une colonne de référence : la cellule restera vide.</td></tr>` : ""}
      </tbody></table>`;
      $("ref-etape3").hidden = false;
      $("btn-ref-importer").disabled = !(ajouts.length || majs.length || aCreer.length);
      statut(
        ajouts.length || majs.length ? "" : "Le référentiel est déjà à jour.",
        ajouts.length || majs.length ? "" : "ok",
      );
    } catch (erreur) {
      statut(erreur.message, "err");
    }
    $("btn-ref-analyser").disabled = false;
  }

  // Étape 3 : écriture dans Grist, par lots
  async function etapeImport() {
    if (!analyse) return;
    const { ctx: contexteActuel, aCreer, ajouts, majs } = analyse;
    $("btn-ref-importer").disabled = true;
    try {
      if (aCreer.length)
        await Donnees.ecrire(
          aCreer.map((colonneACreer) => [
            "AddColumn",
            contexteActuel.table,
            colonneACreer.id,
            { type: colonneACreer.type, isFormula: false },
          ]),
        );
      const colonnes = [...new Set(ajouts.flatMap((ligneAjout) => Object.keys(ligneAjout)))];
      for (let i = 0; i < ajouts.length; i += TAILLE_LOT) {
        const lot = ajouts.slice(i, i + TAILLE_LOT);
        statut(
          `Ajout : ${formaterNombre(Math.min(i + TAILLE_LOT, ajouts.length))} / ${formaterNombre(ajouts.length)}…`,
        );
        await Donnees.ecrire([
          [
            "BulkAddRecord",
            contexteActuel.table,
            lot.map(() => null),
            Object.fromEntries(
              colonnes.map((identifiantColonne) => [
                identifiantColonne,
                lot.map((ligneAjout) =>
                  ligneAjout[identifiantColonne] === undefined ? null : ligneAjout[identifiantColonne],
                ),
              ]),
            ),
          ],
        ]);
      }
      for (let i = 0; i < majs.length; i += TAILLE_LOT) {
        const lot = majs.slice(i, i + TAILLE_LOT);
        statut(
          `Mise à jour : ${formaterNombre(Math.min(i + TAILLE_LOT, majs.length))} / ${formaterNombre(majs.length)}…`,
        );
        await Donnees.ecrire(
          lot.map((miseAJour) => ["UpdateRecord", contexteActuel.table, miseAJour.id, miseAJour.fields]),
        );
      }
      const config = await Socle.lireConfig();
      await Donnees.ecrire([
        Socle.actionConfig(config, "annuaire_en", {
          types: analyse.types,
          champs: analyse.extras,
          ouverts_seulement: $("ref-ouverts").checked,
          derniere_mise_a_jour: Date.now() / 1000,
          nb: analyse.total,
        }),
      ]);
      analyse = null;
      $("ref-etape3").hidden = true;
      await afficher();
      statut(
        `Import terminé : ${formaterNombre(ajouts.length)} ajout(s), ${formaterNombre(majs.length)} mise(s) à jour.`,
        "ok",
      );
    } catch (erreur) {
      statut(
        `Import interrompu : ${erreur.message || erreur}. Relancez l'analyse : les lignes déjà écrites seront reconnues.`,
        "err",
      );
    }
  }

  $("btn-ref-apercu").addEventListener("click", etapeApercu);
  $("btn-ref-analyser").addEventListener("click", etapeAnalyse);
  $("btn-ref-importer").addEventListener("click", etapeImport);
  $("ref-ouverts").addEventListener("change", () => {
    $("ref-etape2").hidden = true;
    $("ref-etape3").hidden = true;
  });
  document.addEventListener("change", (evenement) => {
    if (evenement.target.closest && evenement.target.closest("#ref-types, #ref-champs")) $("ref-etape3").hidden = true;
  });

  window.OngletReferentiel = { afficher };
})();
