/* =====================================================================
   Administration v2 — onglet « Établissements », carte « Campagnes » (2.41)
   ---------------------------------------------------------------------
   Une campagne sollicite une sélection d'établissements (la sélection du publipostage) et suit leurs réponses :
   - mode « une » : une réponse attendue depuis le lancement ; mode « quotidienne » : une réponse attendue chaque jour ;
   - une réponse = un signalement enregistré (y compris « Rien à signaler », proposé en un clic aux établissements
     par la page des établissements) dans l'une des tables de réponses du référentiel ;
   - suivi par académie et par département, liste des non-répondants, fichier CSV de relance au format du publipostage
     (UAI ; Nom ; Commune ; Mail ; Lien ; Objet ; Message) pour une fusion Word / Outlook ou un flux n8n.
   Clé « campagnes » de Config (voir le socle) ; les établissements la lisent pour afficher la campagne qui les concerne.
   ===================================================================== */
(function () {
  "use strict";
  const repartition = window.Repartition;
  const { esc, $ } = Outils;
  const formaterNombre = (nombre) => Number(nombre || 0).toLocaleString("fr-FR");
  const pourcentage = (partie, total) => (total ? `${Math.round((100 * partie) / total)} %` : "—");
  const MAX_LISTE = 200;
  const RELANCE_DEFAUT = {
    objet: "Relance — {campagne} : {nom}",
    corps:
      "Bonjour,\n\nSauf erreur de notre part, nous n'avons pas encore reçu la réponse de {nom} ({uai}) à la sollicitation « {campagne} ».\n\nMerci de répondre dès que possible par votre espace de signalement, y compris s'il n'y a rien à signaler (bouton « Rien à signaler ») :\n\n{lien}\n\nCordialement,",
  };

  let config, general, meta, formulaires, groupes, racine;
  let projet = null; // campagne en préparation (sélection du publipostage)
  const jours = {}; // jour affiché par campagne quotidienne
  const parDepartement = {}; // détail par département (au lieu de l'académie)
  const cacheRef = new Map(); // référentiel lu : table -> { t, roles }
  let cacheReponses = null; // réponses : table -> Map(etabId -> [saisies])

  /* ---------- Lecture ---------- */
  async function charger() {
    config = await Socle.lireConfig();
    general = Socle.general(config);
    meta = await Socle.lireMeta();
    formulaires = await repartition.lireFormulairesPublies(general);
    groupes = repartition.groupesLiens(meta, config, general, formulaires);
    cacheRef.clear();
    cacheReponses = null;
  }
  async function referentiel(table) {
    if (cacheRef.has(table)) return cacheRef.get(table);
    const donneesTable = await Donnees.lire(table);
    const referentielLu = await repartition
      .lireReferentiel({ ...general, referentiel: table }, config)
      .catch(() => ({ roles: {} }));
    const roles = (referentielLu && referentielLu.roles) || {},
      colonneDuRole = (role, identifiantParDefaut) =>
        roles[role] || (donneesTable[identifiantParDefaut] ? identifiantParDefaut : null);
    const lecture = {
      t: donneesTable,
      cols: {
        nom: colonneDuRole("Nom", "Nom"),
        uai: colonneDuRole("UAI", "UAI"),
        commune: colonneDuRole("Commune", "Commune"),
        mail: colonneDuRole("Mail", "Mail"),
        aca: colonneDuRole("Academie", "Academie"),
        dep: colonneDuRole("Departement", "Departement"),
      },
    };
    cacheRef.set(table, lecture);
    return lecture;
  }
  // Saisies (date de saisie, à défaut date des faits) de chaque établissement, toutes tables de réponses du référentiel
  async function reponses(table) {
    cacheReponses = cacheReponses || new Map();
    if (cacheReponses.has(table)) return cacheReponses.get(table);
    const datesParEtablissement = new Map(),
      groupe = groupes.find((candidat) => candidat.table === table),
      lues = new Set();
    for (const formulaire of groupe ? groupe.formulaires : []) {
      if (lues.has(formulaire.table)) continue; // plusieurs formulaires sur une même table : lue une fois
      lues.add(formulaire.table);
      let donneesTable;
      try {
        donneesTable = await Donnees.lire(formulaire.table);
      } catch (_) {
        continue;
      }
      const assoc =
        formulaire.table === general.reponses
          ? (config && config.valeurs.roles && config.valeurs.roles.reponses) || {}
          : {};
      const colonnesAssociees = Socle.associerColonnes(
        "reponses",
        meta[formulaire.table],
        { reponses: formulaire.table, referentiel: table },
        assoc,
        {},
      );
      const cree = colonnesAssociees.Cree_le && colonnesAssociees.Cree_le.col,
        faits = colonnesAssociees.Date_faits && colonnesAssociees.Date_faits.col,
        colonneEtablissement = formulaire.colEtab;
      if (!colonneEtablissement || !donneesTable[colonneEtablissement]) continue;
      donneesTable.id.forEach((_, i) => {
        const etablissementId = donneesTable[colonneEtablissement][i],
          dateSaisie = (cree && donneesTable[cree][i]) || (faits && donneesTable[faits][i]);
        if (!etablissementId || dateSaisie == null || dateSaisie === "") return;
        if (!datesParEtablissement.has(etablissementId)) datesParEtablissement.set(etablissementId, []);
        datesParEtablissement.get(etablissementId).push(Number(dateSaisie));
      });
    }
    cacheReponses.set(table, datesParEtablissement);
    return datesParEtablissement;
  }
  const lisible = (valeur) =>
    valeur !== null && valeur !== undefined && valeur !== "" && !(Array.isArray(valeur) && valeur[0] === "C");

  // Établissements visés et état de réponse : { vises: [{ i, id, repondu, derniere }], ref }
  async function etat(campagne, jour) {
    const referentielLu = await referentiel(campagne.referentiel),
      reponsesLues = await reponses(campagne.referentiel),
      { t: donneesTable, cols: colonnes } = referentielLu;
    const besoin = [
      ...new Set(
        [...Object.keys(campagne.crit || {}), colonnes.nom, colonnes.uai, colonnes.commune, colonnes.mail].filter(
          Boolean,
        ),
      ),
    ];
    const vises = [];
    donneesTable.id.forEach((id, i) => {
      const ligne = {};
      besoin.forEach((k) => {
        ligne[k] = donneesTable[k] ? donneesTable[k][i] : null;
      });
      if (!Socle.campagneVise(campagne, ligne, colonnes)) return;
      const saisies = (reponsesLues.get(id) || []).filter((saisie) => Socle.reponseCompte(campagne, saisie, jour));
      vises.push({ i, id, repondu: saisies.length > 0, derniere: saisies.length ? Math.max(...saisies) : null });
    });
    return { vises, ref: referentielLu };
  }

  /* ---------- Rendu ---------- */
  const dateFr = (secondes) =>
    secondes
      ? Outils.dates.dateHeure(secondes, {
          day: "2-digit",
          month: "2-digit",
          year: "numeric",
          hour: "2-digit",
          minute: "2-digit",
        })
      : "";
  const jourFr = (j) => (j ? j.split("-").reverse().join("/") : "");
  const critTexte = (campagne) => {
    const morceaux = Object.entries(campagne.crit || {})
      .filter(([, valeurs]) => valeurs && valeurs.length)
      .map(([k, valeurs]) => `${(campagne.libelles && campagne.libelles[k]) || k} : ${valeurs.join(", ")}`);
    if (campagne.recherche) morceaux.push(`recherche « ${campagne.recherche} »`);
    if (campagne.avecMail) morceaux.push("avec une adresse");
    return morceaux.length ? morceaux.join(" · ") : "tous les établissements du référentiel";
  };
  function joursCampagne(campagne) {
    const out = [],
      fin = campagne.close && campagne.fin ? campagne.fin : Date.now() / 1000;
    for (let instant = campagne.debut || fin; instant <= fin + 1; instant += 86400) {
      const j = Socle.jourParis(instant);
      if (!out.includes(j)) out.push(j);
    }
    const auj = Socle.jourParis(fin);
    if (!out.includes(auj)) out.push(auj);
    return out.reverse();
  }

  async function dessiner() {
    if (!racine) return;
    if (!config) {
      racine.innerHTML = "";
      return;
    }
    const liste = Socle.campagnes(config);
    const blocs = [];
    for (const campagne of liste) {
      try {
        blocs.push(await carteCampagne(campagne));
      } catch (erreur) {
        blocs.push(
          `<div class="cp-campagne"><h3>${esc(campagne.nom)}</h3><p class="avert">Suivi impossible : ${esc(erreur.message || erreur)}</p></div>`,
        );
      }
    }
    racine.innerHTML = `<section class="carte" id="cp-carte"><h2>Campagnes</h2>
      <p class="aide">Sollicitez une sélection d'établissements et suivez leurs réponses : choisissez les établissements dans le publipostage ci-dessus, puis « Lancer une campagne sur cette sélection ».
        Les établissements visés voient la campagne sur leur page, avec un bouton « Rien à signaler » qui vaut réponse.</p>
      ${projet ? formulaireProjet() : ""}
      ${blocs.length ? blocs.join("") : projet ? "" : `<p class="vide">Aucune campagne pour l'instant.</p>`}
      <span class="statut" id="cp-statut" role="status"></span></section>`;
    lier();
  }

  function formulaireProjet() {
    const nouvelleCampagne = projet;
    return `<div class="cp-campagne" id="cp-projet"><h3>Nouvelle campagne</h3>
      <p class="aide"><strong>${formaterNombre(nouvelleCampagne.n)}</strong> établissement(s) de ${esc(nouvelleCampagne.referentiel)} : ${esc(critTexte(nouvelleCampagne))}.</p>
      <div class="grille">
        <label class="champ"><span>Nom de la campagne</span><input type="text" id="cp-nom" value="${esc(nouvelleCampagne.nom)}"></label>
        <label class="champ"><span>Réponse attendue</span><select id="cp-mode">${Object.entries(Socle.MODES_CAMPAGNE)
          .map(
            ([k, libelle]) =>
              `<option value="${k}"${k === nouvelleCampagne.mode ? " selected" : ""}>${esc(libelle)}</option>`,
          )
          .join("")}</select>
          <small>« Chaque jour » : le suivi repart de zéro chaque matin (un dossier par jour).</small></label>
        <label class="champ"><span>Fin (facultatif)</span><input type="date" id="cp-fin" value="${esc(nouvelleCampagne.fin || "")}"><small>Sans date : jusqu'à la clôture.</small></label>
      </div>
      <details><summary><strong>Message de relance</strong> <small>(repères : {nom}, {uai}, {commune}, {lien}, {campagne}, {situation})</small></summary>
        <label class="champ"><span>Objet</span><input type="text" id="cp-objet" value="${esc(nouvelleCampagne.message.objet)}"></label>
        <label class="champ"><span>Texte</span><textarea id="cp-corps" rows="8">${esc(nouvelleCampagne.message.corps)}</textarea></label></details>
      <div class="boutons"><button class="primaire" data-cp="lancer">Lancer la campagne</button><button class="secondaire" data-cp="annuler">Annuler</button></div></div>`;
  }

  async function carteCampagne(campagne) {
    const quot = campagne.mode === "quotidienne",
      joursSuivis = quot ? joursCampagne(campagne) : [],
      jour = quot
        ? jours[campagne.id] && joursSuivis.includes(jours[campagne.id])
          ? jours[campagne.id]
          : joursSuivis[0]
        : null;
    const { vises, ref: referentielLu } = await etat(campagne, jour),
      { t: donneesTable, cols: colonnes } = referentielLu;
    const nombreVises = vises.length,
      nombreRepondus = vises.filter((vise) => vise.repondu).length,
      sans = vises.filter((vise) => !vise.repondu);
    const avecLien = sans.filter((vise) => lisible((donneesTable[repartition.LIEN.lien] || [])[vise.i])).length;
    const enCours = Socle.campagneEnCours(campagne);
    // ventilation par académie ou par département
    const ventilerParDepartement = !!parDepartement[campagne.id] && colonnes.dep,
      colonneVentilation = ventilerParDepartement ? colonnes.dep : colonnes.aca,
      groupesV = new Map();
    vises.forEach((vise) => {
      const k = (colonneVentilation && donneesTable[colonneVentilation][vise.i]) || "(non renseigné)";
      const groupe = groupesV.get(k) || { n: 0, ok: 0 };
      groupe.n++;
      if (vise.repondu) groupe.ok++;
      groupesV.set(k, groupe);
    });
    const ligneG = ([
      k,
      groupe,
    ]) => `<tr><td>${esc(k)}</td><td class="va-n">${formaterNombre(groupe.n)}</td><td class="va-n">${formaterNombre(groupe.ok)}</td><td class="va-n">${formaterNombre(groupe.n - groupe.ok)}</td>
      <td style="min-width:120px"><div class="cp-barre" title="${pourcentage(groupe.ok, groupe.n)}"><span style="width:${groupe.n ? Math.round((100 * groupe.ok) / groupe.n) : 0}%"></span></div></td><td class="va-n">${pourcentage(groupe.ok, groupe.n)}</td></tr>`;
    const valeurCellule = (k, i) => (k && donneesTable[k] ? String(donneesTable[k][i] ?? "") : "");
    return `<div class="cp-campagne" data-id="${esc(campagne.id)}">
      <div class="cp-tete"><h3>${esc(campagne.nom)}</h3><span class="pastille ${enCours ? "ok" : ""}">${enCours ? "en cours" : campagne.close ? "close" : "terminée"}</span>
        <span class="pastille reco">${esc(Socle.MODES_CAMPAGNE[campagne.mode] || campagne.mode)}</span>
        <span class="aide">lancée le ${dateFr(campagne.debut)}${campagne.fin ? ` · fin le ${jourFr(Socle.jourParis(campagne.fin))}` : ""}</span></div>
      <p class="aide">${esc(campagne.referentiel)} : ${esc(critTexte(campagne))}.</p>
      ${quot ? `<label class="champ" style="max-width:260px"><span>Jour suivi</span><select data-jour="${esc(campagne.id)}">${joursSuivis.map((j) => `<option value="${j}"${j === jour ? " selected" : ""}>${jourFr(j)}${j === Socle.jourParis(Date.now() / 1000) ? " (aujourd'hui)" : ""}</option>`).join("")}</select></label>` : ""}
      <p><strong>${formaterNombre(nombreRepondus)}</strong> réponse(s) sur <strong>${formaterNombre(nombreVises)}</strong> établissement(s) visé(s) — ${pourcentage(nombreRepondus, nombreVises)}${quot ? ` le ${jourFr(jour)}` : ""}.</p>
      <div class="cp-barre" style="max-width:420px"><span style="width:${nombreVises ? Math.round((100 * nombreRepondus) / nombreVises) : 0}%"></span></div>
      <table class="va-table"><thead><tr><th>${ventilerParDepartement ? "Département" : "Académie"} <button type="button" class="lien-btn" data-dep="${esc(campagne.id)}">${ventilerParDepartement ? "par académie" : colonnes.dep ? "par département" : ""}</button></th>
        <th class="va-n">Visés</th><th class="va-n">Répondu</th><th class="va-n">Sans réponse</th><th></th><th class="va-n">Taux</th></tr></thead>
        <tbody>${[...groupesV.entries()]
          .sort((entreeA, entreeB) => entreeA[0].localeCompare(entreeB[0], "fr"))
          .map(ligneG)
          .join("")}</tbody></table>
      <details${sans.length && sans.length <= 30 ? " open" : ""}><summary><strong>Sans réponse (${formaterNombre(sans.length)})</strong></summary>
        ${
          sans.length
            ? `<table class="va-table"><thead><tr><th>Établissement</th><th>UAI</th><th>Commune</th><th>Adresse</th></tr></thead><tbody>
          ${sans
            .slice(0, MAX_LISTE)
            .map(
              (vise) =>
                `<tr><td>${esc(valeurCellule(colonnes.nom, vise.i))}</td><td>${esc(valeurCellule(colonnes.uai, vise.i))}</td><td>${esc(valeurCellule(colonnes.commune, vise.i))}</td><td>${valeurCellule(colonnes.mail, vise.i) ? esc(valeurCellule(colonnes.mail, vise.i)) : `<span class="pastille manque">sans adresse</span>`}</td></tr>`,
            )
            .join("")}</tbody></table>
          ${sans.length > MAX_LISTE ? `<p class="aide">${MAX_LISTE} premiers affichés ; le fichier de relance contient les ${formaterNombre(avecLien)} qui ont un lien.</p>` : ""}`
            : `<p class="vide">Tous les établissements visés ont répondu.</p>`
        }</details>
      <div class="boutons">
        <button class="primaire" data-cp="relance" data-id="${esc(campagne.id)}"${avecLien ? "" : " disabled"}>Fichier CSV de relance (${formaterNombre(avecLien)})</button>
        <button class="secondaire" data-cp="${campagne.close ? "rouvrir" : "clore"}" data-id="${esc(campagne.id)}">${campagne.close ? "Rouvrir" : "Clore la campagne"}</button>
        <button class="secondaire" data-cp="supprimer" data-id="${esc(campagne.id)}">Supprimer</button>
        ${sans.length - avecLien > 0 ? `<span class="aide">${formaterNombre(sans.length - avecLien)} sans lien (clé manquante) : ils ne sont pas dans le fichier.</span>` : ""}
      </div></div>`;
  }

  /* ---------- Écritures ---------- */
  const dire = (texte, erreur) => {
    const zone = $("cp-statut");
    if (zone) {
      zone.textContent = texte;
      zone.className = `statut${erreur ? " err" : " ok"}`;
    }
  };
  async function ecrire(liste) {
    await Socle.ecrireConfig("campagnes", { ...((config && config.valeurs.campagnes) || {}), liste });
    config = await Socle.lireConfig();
  }
  function preparer(selection) {
    const maintenant = new Date();
    projet = {
      ...selection,
      nom:
        selection.nom ||
        `Sollicitation du ${Outils.dates.date(maintenant)}${general.situation ? ` — ${general.situation}` : ""}`,
      mode: selection.mode || "une",
      fin: selection.fin || "",
      message: { ...RELANCE_DEFAUT },
    };
    dessiner().then(() => {
      const bloc = $("cp-projet");
      if (bloc) bloc.scrollIntoView({ block: "start", behavior: "smooth" });
      const champNom = $("cp-nom");
      if (champNom) champNom.focus({ preventScroll: true });
    });
  }
  async function lancer() {
    const nom = $("cp-nom").value.trim();
    if (!nom) {
      dire("Donnez un nom à la campagne.", true);
      return;
    }
    const fin = $("cp-fin").value ? Date.parse(`${$("cp-fin").value}T23:59:59`) / 1000 : null;
    const campagne = {
      id: `c${Date.now().toString(36)}`,
      nom,
      referentiel: projet.referentiel,
      crit: projet.crit,
      libelles: projet.libelles,
      recherche: projet.recherche,
      avecMail: projet.avecMail,
      mode: $("cp-mode").value,
      debut: Math.floor(Date.now() / 1000),
      fin,
      close: false,
      message: { objet: $("cp-objet").value, corps: $("cp-corps").value },
    };
    try {
      await ecrire([campagne, ...Socle.campagnes(config)]);
      projet = null;
      await dessiner();
      dire(`Campagne « ${nom} » lancée. Envoyez le message aux établissements depuis le publipostage.`);
    } catch (erreur) {
      dire(`Échec : ${erreur.message || erreur}`, true);
    }
  }
  async function modifier(id, transformation) {
    const liste = Socle.campagnes(config)
      .map((campagne) => (campagne.id === id ? transformation({ ...campagne }) : campagne))
      .filter(Boolean);
    try {
      await ecrire(liste);
      await dessiner();
    } catch (erreur) {
      dire(`Échec : ${erreur.message || erreur}`, true);
    }
  }
  async function relance(id) {
    const campagne = Socle.campagnes(config).find((candidate) => candidate.id === id);
    if (!campagne) return;
    const quot = campagne.mode === "quotidienne",
      jour = quot ? jours[campagne.id] || joursCampagne(campagne)[0] : null;
    const { vises, ref: referentielLu } = await etat(campagne, jour),
      { t: donneesTable, cols: colonnes } = referentielLu;
    const valeurCellule = (k, i) => (k && donneesTable[k] ? String(donneesTable[k][i] ?? "") : ""),
      lien = (i) =>
        lisible((donneesTable[repartition.LIEN.lien] || [])[i]) ? String(donneesTable[repartition.LIEN.lien][i]) : "";
    const remplir = (modele, i) =>
      String(modele || "").replace(/\{(nom|uai|commune|lien|situation|campagne)\}/g, (_, k) =>
        k === "lien"
          ? lien(i)
          : k === "situation"
            ? general.situation || ""
            : k === "campagne"
              ? campagne.nom
              : valeurCellule(colonnes[k], i),
      );
    const echapper = (valeur) => {
      const chaine = String(valeur ?? "");
      return /[";\n\r]/.test(chaine) ? `"${chaine.replace(/"/g, '""')}"` : chaine;
    };
    const message = campagne.message || RELANCE_DEFAUT,
      lignes = vises.filter((vise) => !vise.repondu && lien(vise.i));
    const texte =
      "﻿" +
      [
        ["UAI", "Nom", "Commune", "Mail", "Lien", "Objet", "Message"].join(";"),
        ...lignes.map((vise) =>
          [
            valeurCellule(colonnes.uai, vise.i),
            valeurCellule(colonnes.nom, vise.i),
            valeurCellule(colonnes.commune, vise.i),
            valeurCellule(colonnes.mail, vise.i),
            lien(vise.i),
            remplir(message.objet, vise.i),
            remplir(message.corps, vise.i),
          ]
            .map(echapper)
            .join(";"),
        ),
      ].join("\r\n") +
      "\r\n";
    const ancre = document.createElement("a");
    ancre.href = URL.createObjectURL(new Blob([texte], { type: "text/csv;charset=utf-8" }));
    ancre.download = `relance-${Socle.normaliser(campagne.nom).slice(0, 40)}-${quot ? jour : Socle.jourParis(Date.now() / 1000)}.csv`;
    document.body.appendChild(ancre);
    ancre.click();
    setTimeout(() => {
      URL.revokeObjectURL(ancre.href);
      ancre.remove();
    }, 1500);
    dire(`${formaterNombre(lignes.length)} établissement(s) dans le fichier de relance.`);
  }

  function lier() {
    racine.querySelectorAll("[data-cp]").forEach((bouton) =>
      bouton.addEventListener("click", () => {
        const action = bouton.dataset.cp,
          id = bouton.dataset.id;
        if (action === "lancer") lancer();
        else if (action === "annuler") {
          projet = null;
          dessiner();
        } else if (action === "relance")
          relance(id).catch((erreur) => dire(`Échec : ${erreur.message || erreur}`, true));
        else if (action === "clore")
          modifier(id, (campagne) => ({
            ...campagne,
            close: true,
            fin: campagne.fin && campagne.fin < Date.now() / 1000 ? campagne.fin : Math.floor(Date.now() / 1000),
          }));
        else if (action === "rouvrir") modifier(id, (campagne) => ({ ...campagne, close: false, fin: null }));
        else if (action === "supprimer") {
          if (confirm("Supprimer cette campagne ? Les signalements reçus ne sont pas touchés."))
            modifier(id, () => null);
        }
      }),
    );
    racine.querySelectorAll("[data-jour]").forEach((menu) =>
      menu.addEventListener("change", () => {
        jours[menu.dataset.jour] = menu.value;
        dessiner();
      }),
    );
    racine.querySelectorAll("[data-dep]").forEach((bouton) =>
      bouton.addEventListener("click", () => {
        parDepartement[bouton.dataset.dep] = !parDepartement[bouton.dataset.dep];
        dessiner();
      }),
    );
  }

  async function afficher() {
    racine = $("campagnes");
    if (!racine) return;
    try {
      await charger();
      await dessiner();
    } catch (erreur) {
      racine.innerHTML = `<section class="carte"><h2>Campagnes</h2><p class="avert">Lecture impossible : ${esc(erreur.message || erreur)}</p></section>`;
    }
  }
  // Depuis un autre onglet (Veille) : ouvre l'onglet Établissements et prépare la campagne sur la sélection donnée
  async function preparerDepuis(selection) {
    const boutonLiens = document.querySelector('nav button[data-onglet="liens"]');
    if (boutonLiens) boutonLiens.click();
    await afficher();
    preparer(selection);
  }
  window.OngletCampagnes = { afficher, preparer, preparerDepuis };
})();
