/* =====================================================================
   Administration v2 — onglet « Référentiel », carte « Effectifs » (2.42)
   ---------------------------------------------------------------------
   Effectif de chaque établissement, tiré de l'open data, écrit dans le référentiel (colonnes Effectif et Effectif_rentree) :
   - scolaire (champ EN) : jeux de la DEPP sur data.education.gouv.fr, un par type d'établissement (écoles, collèges,
     lycées généraux et technologiques, voie professionnelle), rapprochés par UAI ; un établissement présent dans
     plusieurs jeux (lycée polyvalent) reçoit la somme ;
   - supérieur (champ ESR) : effectifs d'étudiants inscrits par établissement (SIES, data.enseignementsup-recherche.gouv.fr),
     rapprochés par l'identifiant Paysage du référentiel (colonne Identifiant_Paysage du classeur ESR), à défaut l'UAI.
   Les noms des champs des jeux de données ne sont pas figés : le module lit leur description (API OpenDataSoft v2.1),
   propose la clé, l'effectif total et l'année, et chaque choix se corrige avant l'import ; la dernière année est retenue.
   Rien n'est effacé : un établissement absent des jeux garde sa valeur. Réglages gardés dans la clé « effectifs » de Config.
   Les tables de réponses peuvent recevoir une colonne Effectif ($Etablissement.Effectif) : tableau de bord, cartes, exports.
   ===================================================================== */
(function () {
  "use strict";
  const { esc, $ } = Outils;
  const formaterNombre = (nombre) => Number(nombre || 0).toLocaleString("fr-FR");
  const COLONNES = { effectif: "Effectif", annee: "Effectif_rentree" };
  const TAILLE_LOT = 400;
  const SOURCES = {
    EN: {
      titre: "Effectifs d'élèves (DEPP, data.education.gouv.fr)",
      unite: "élèves",
      base: "https://data.education.gouv.fr/api/explore/v2.1/catalog/datasets/",
      jeux: [
        { id: "ecoles", nom: "Écoles", candidats: ["fr-en-ecoles-effectifs-nb_classes"] },
        { id: "colleges", nom: "Collèges", candidats: ["fr-en-college-effectifs-niveau-sexe-lv"] },
        {
          id: "lycees_gt",
          nom: "Lycées généraux et technologiques",
          candidats: ["fr-en-lycee_gt-effectifs-niveau-sexe-lv"],
        },
        {
          id: "lycees_pro",
          nom: "Voie professionnelle (lycées professionnels, BTS)",
          candidats: ["fr-en-lycee_pro-effectifs-niveau-sexe-mef", "fr-en-lycee_pro-effectifs-niveau-sexe-lv"],
        },
      ],
    },
    ESR: {
      titre: "Effectifs d'étudiants inscrits (SIES, data.enseignementsup-recherche.gouv.fr)",
      unite: "étudiants",
      base: "https://data.enseignementsup-recherche.gouv.fr/api/explore/v2.1/catalog/datasets/",
      jeux: [
        {
          id: "etablissements",
          nom: "Établissements publics sous tutelle du ministère (hors doubles inscriptions CPGE)",
          candidats: [
            "fr-esr-statistiques-sur-les-effectifs-d-etudiants-inscrits-par-etablissement-hcp",
            "fr-esr-statistiques-sur-les-effectifs-d-etudiants-inscrits-par-etablissement",
          ],
        },
      ],
    },
  };
  const NUMERIQUE = /^(int|double|decimal|number)$/i;

  let config, general, meta, racine;
  const etat = {}; // par champ : { espace, cleRef, jeux: [{ ...jeu, dataset, champs, cle, total, annee, aca, annees, erreur }], bilan }

  /* ---------- API open data ---------- */
  async function lireJson(url) {
    let reponse;
    try {
      reponse = await fetch(url);
    } catch (_) {
      throw new Error(`${new URL(url).host} est injoignable depuis votre navigateur (réseau, pare-feu ou proxy).`);
    }
    if (!reponse.ok) {
      let message = "";
      try {
        message = (await reponse.json()).message || "";
      } catch (_) {}
      throw new Error(`l'API a répondu ${reponse.status}${message ? ` : ${message}` : ""}`);
    }
    return reponse.json();
  }
  const guillemets = (valeur) => `"${String(valeur).replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
  const litteral = (champ, valeur) =>
    NUMERIQUE.test(champ.type || "") && /^-?\d+(\.\d+)?$/.test(String(valeur)) ? String(valeur) : guillemets(valeur);
  // Champ le plus probable : premier motif qui trouve un champ du bon genre
  const deviner = (champs, motifs, filtre = () => true) => {
    for (const motif of motifs) {
      const champTrouve = champs.find(
        (champJeu) => filtre(champJeu) && (motif.test(champJeu.name) || motif.test(Socle.normaliser(champJeu.label))),
      );
      if (champTrouve) return champTrouve.name;
    }
    return "";
  };
  function devinerChamps(j, sourceId, cleRef) {
    const estNumerique = (champJeu) => NUMERIQUE.test(champJeu.type || ""),
      estTexte = (champJeu) => !estNumerique(champJeu);
    j.cle =
      j.cle ||
      (sourceId === "ESR" && cleRef !== "UAI"
        ? deviner(j.champs, [/^etablissement_id_paysage$/, /id_paysage/, /paysage/], estTexte)
        : deviner(
            j.champs,
            [
              /^(numero_)?uai$/,
              /uai/,
              /^numero_(de_l_)?(ecole|college|lycee|etablissement)/,
              /rne/,
              /identifiant.*etab/,
            ],
            estTexte,
          ));
    j.total =
      j.total ||
      deviner(
        j.champs,
        [
          /^nombre_total_(d_)?eleves$/,
          /^nombre_(d_)?eleves_total$/,
          /^effectif_total$/,
          /^effectif$/,
          /total.*(eleve|etudiant|inscrit)/,
          /(eleve|etudiant|inscrit).*total/,
          /^nombre_(d_)?(eleves|etudiants|inscrits)$/,
          /^effectif/,
          /total/,
        ],
        estNumerique,
      );
    j.annee =
      j.annee ||
      deviner(j.champs, [/^rentree_scolaire$/, /^rentree$/, /^annee_universitaire$/, /rentree/, /^annee/], () => true);
    j.aca = deviner(j.champs, [/^academie$/, /^libelle_academie$/, /academie/], estTexte);
  }

  /* ---------- Contexte ---------- */
  async function charger() {
    meta = await Socle.lireMeta();
    config = await Socle.lireConfig(meta);
    general = Socle.general(config);
    for (const espace of Socle.espaces(general)) {
      if (
        !meta[espace.referentiel] ||
        (etat[espace.champ] && etat[espace.champ].espace.referentiel === espace.referentiel)
      ) {
        if (etat[espace.champ]) etat[espace.champ].espace = espace;
        continue;
      }
      const assoc =
        espace.referentiel === general.referentiel
          ? (config && config.valeurs.roles && config.valeurs.roles.referentiel) || {}
          : {};
      const roles = Socle.associerColonnes(
        "referentiel",
        meta[espace.referentiel],
        { reponses: espace.reponses, referentiel: espace.referentiel },
        assoc,
        {},
      );
      const colonnes = meta[espace.referentiel].colonnes,
        uai = roles.UAI && roles.UAI.col;
      const cleRef = espace.champ === "ESR" && colonnes.Identifiant_Paysage ? "Identifiant_Paysage" : uai || "";
      const enr = ((config && config.valeurs.effectifs) || {})[espace.champ] || {};
      etat[espace.champ] = {
        espace: espace,
        cleRef,
        roles,
        jeux: SOURCES[espace.champ].jeux.map((j) => ({ ...j, ...((enr.jeux || {})[j.id] || {}), champs: null })),
        bilan: null,
      };
    }
  }

  /* ---------- Étapes ---------- */
  async function chercher(codeChamp) {
    const etatChamp = etat[codeChamp],
      source = SOURCES[codeChamp];
    for (const j of etatChamp.jeux) {
      j.erreur = "";
      j.champs = null;
      for (const id of [...new Set([j.dataset, ...j.candidats].filter(Boolean))]) {
        try {
          const description = await lireJson(source.base + id);
          j.champs = (description.fields || (description.dataset && description.dataset.fields) || []).map(
            (champApi) => ({
              name: champApi.name,
              label: champApi.label || champApi.name,
              type: champApi.type || "",
            }),
          );
          if (j.champs.length) {
            if (j.dataset !== id) {
              j.cle = j.total = j.annee = "";
            }
            j.dataset = id;
            break;
          }
        } catch (erreur) {
          j.erreur = erreur.message || String(erreur);
        }
      }
      if (!j.champs) {
        j.erreur = j.erreur || "jeu de données introuvable";
        continue;
      }
      j.erreur = "";
      devinerChamps(j, codeChamp, etatChamp.cleRef);
      await lireAnnees(codeChamp, j);
    }
    etatChamp.bilan = null;
  }
  async function lireAnnees(codeChamp, j) {
    j.annees = [];
    if (!j.annee) return;
    try {
      const resultat = await lireJson(
        `${SOURCES[codeChamp].base}${j.dataset}/records?select=${encodeURIComponent(`${j.annee}, count(*) as n`)}&group_by=${encodeURIComponent(j.annee)}&limit=100`,
      );
      j.annees = (resultat.results || [])
        .map((ligne) => String(ligne[j.annee] ?? ""))
        .filter(Boolean)
        .sort()
        .reverse();
      if (!j.anneeChoisie || !j.annees.includes(j.anneeChoisie)) j.anneeChoisie = j.annees[0] || "";
    } catch (erreur) {
      j.erreur = `années illisibles : ${erreur.message || erreur}`;
    }
  }
  const champ = (j, nomChamp) =>
    (j.champs || []).find((champJeu) => champJeu.name === nomChamp) || { name: nomChamp, type: "" };
  async function comparer(codeChamp) {
    const etatChamp = etat[codeChamp],
      source = SOURCES[codeChamp],
      parCle = new Map(),
      lus = [];
    const academies = (general.academies || []).filter(Boolean);
    for (const j of etatChamp.jeux.filter((j) => j.champs && !j.ignore)) {
      if (!j.cle || !j.total || !j.annee) {
        lus.push({ j, n: 0, erreur: `${!j.cle ? "clé" : !j.total ? "effectif" : "année"} à choisir` });
        continue;
      }
      const where = [
        j.annee && j.anneeChoisie ? `${j.annee}=${litteral(champ(j, j.annee), j.anneeChoisie)}` : "",
        j.aca && academies.length
          ? `(${academies.map((academie) => `${j.aca}=${guillemets(academie)}`).join(" OR ")})`
          : "",
      ]
        .filter(Boolean)
        .join(" AND ");
      try {
        const lignes = await lireJson(
          `${source.base}${j.dataset}/exports/json?select=${encodeURIComponent([j.cle, j.total].join(","))}${where ? `&where=${encodeURIComponent(where)}` : ""}`,
        );
        let nombreLignes = 0;
        for (const ligne of lignes) {
          const k = String(ligne[j.cle] ?? "")
              .trim()
              .toUpperCase(),
            valeur = Number(ligne[j.total]);
          if (!k || !Number.isFinite(valeur)) continue;
          nombreLignes++;
          const cumul = parCle.get(k) || { total: 0, jeux: new Set() };
          cumul.total += valeur;
          cumul.jeux.add(j.nom);
          parCle.set(k, cumul);
        }
        lus.push({ j, n: nombreLignes });
      } catch (erreur) {
        lus.push({ j, n: 0, erreur: erreur.message || String(erreur) });
      }
    }
    // rapprochement avec le référentiel
    const donneesReferentiel = await Donnees.lire(etatChamp.espace.referentiel),
      cles = donneesReferentiel[etatChamp.cleRef] || [],
      colonnes = meta[etatChamp.espace.referentiel].colonnes;
    const avant = donneesReferentiel[COLONNES.effectif] || [],
      anneeTexte = [
        ...new Set(etatChamp.jeux.filter((j) => j.champs && !j.ignore && j.anneeChoisie).map((j) => j.anneeChoisie)),
      ].join(", ");
    const nom = etatChamp.roles.Nom && etatChamp.roles.Nom.col,
      type = etatChamp.roles.Type && etatChamp.roles.Type.col;
    const maj = [],
      sans = new Map();
    let trouves = 0;
    donneesReferentiel.id.forEach((id, i) => {
      const k = String(cles[i] ?? "")
          .trim()
          .toUpperCase(),
        cumul = k && parCle.get(k);
      if (!cumul) {
        const typeEtablissement = String((type && donneesReferentiel[type][i]) || "(sans type)");
        sans.set(typeEtablissement, (sans.get(typeEtablissement) || 0) + 1);
        return;
      }
      trouves++;
      const effectif = Math.round(cumul.total);
      if (avant[i] !== effectif || (donneesReferentiel[COLONNES.annee] || [])[i] !== anneeTexte)
        maj.push({
          id,
          v: effectif,
          nom: nom ? donneesReferentiel[nom][i] : `n° ${id}`,
          avant: avant[i],
          plusieurs: cumul.jeux.size > 1,
        });
    });
    etatChamp.bilan = {
      lus,
      trouves,
      total: donneesReferentiel.id.length,
      maj,
      sans: [...sans.entries()].sort((premier, second) => second[1] - premier[1]),
      anneeTexte,
      inconnues: [...parCle.keys()].filter(
        (k) =>
          !cles.some(
            (cleLigne) =>
              String(cleLigne ?? "")
                .trim()
                .toUpperCase() === k,
          ),
      ).length,
      colonnes: [COLONNES.effectif, COLONNES.annee].filter((identifiantColonne) => !colonnes[identifiantColonne]),
      somme: [...parCle.values()].reduce((sommeCourante, cumul) => sommeCourante + cumul.total, 0),
    };
  }
  async function ecrire(codeChamp) {
    const etatChamp = etat[codeChamp],
      comparaison = etatChamp.bilan,
      tableReferentiel = etatChamp.espace.referentiel;
    const aCreer = [];
    if (!meta[tableReferentiel].colonnes[COLONNES.effectif])
      aCreer.push([
        "AddColumn",
        tableReferentiel,
        COLONNES.effectif,
        { type: "Int", isFormula: false, label: "Effectif", untieColIdFromLabel: true },
      ]);
    if (!meta[tableReferentiel].colonnes[COLONNES.annee])
      aCreer.push([
        "AddColumn",
        tableReferentiel,
        COLONNES.annee,
        { type: "Text", isFormula: false, label: "Effectif (année)", untieColIdFromLabel: true },
      ]);
    if (aCreer.length) await Donnees.ecrire(aCreer);
    for (let k = 0; k < comparaison.maj.length; k += TAILLE_LOT) {
      const lot = comparaison.maj.slice(k, k + TAILLE_LOT);
      await Donnees.ecrire([
        [
          "BulkUpdateRecord",
          tableReferentiel,
          lot.map((miseAJour) => miseAJour.id),
          {
            [COLONNES.effectif]: lot.map((miseAJour) => miseAJour.v),
            [COLONNES.annee]: lot.map(() => comparaison.anneeTexte),
          },
        ],
      ]);
      dire(
        codeChamp,
        `Écriture… ${formaterNombre(Math.min(k + TAILLE_LOT, comparaison.maj.length))} / ${formaterNombre(comparaison.maj.length)}`,
      );
    }
    // réglages retenus (jeu de données et champs), repris à la prochaine mise à jour
    const reglages = (config && config.valeurs.effectifs) || {};
    await Socle.ecrireConfig("effectifs", {
      ...reglages,
      [codeChamp]: {
        jeux: Object.fromEntries(
          etatChamp.jeux.map((j) => [
            j.id,
            {
              dataset: j.dataset || "",
              cle: j.cle || "",
              total: j.total || "",
              annee: j.annee || "",
              ignore: !!j.ignore,
            },
          ]),
        ),
        maj: new Date().toISOString(),
        annee: comparaison.anneeTexte,
      },
    });
  }
  // Colonne Effectif recopiée dans les tables de réponses de ce référentiel (formule)
  const tablesSansColonne = (codeChamp) =>
    Socle.espaces(general)
      .filter(
        (espace) =>
          espace.referentiel === etat[codeChamp].espace.referentiel &&
          meta[espace.reponses] &&
          !meta[espace.reponses].colonnes[COLONNES.effectif] &&
          meta[espace.referentiel].colonnes[COLONNES.effectif],
      )
      .map((espace) => espace.reponses);
  async function colonneReponses(codeChamp) {
    const actions = [];
    for (const tableReponses of tablesSansColonne(codeChamp)) {
      const assoc =
        tableReponses === general.reponses
          ? (config && config.valeurs.roles && config.valeurs.roles.reponses) || {}
          : {};
      const roles = Socle.associerColonnes(
        "reponses",
        meta[tableReponses],
        { reponses: tableReponses, referentiel: etat[codeChamp].espace.referentiel },
        assoc,
        {},
      );
      const colonneEtablissement = roles.Etablissement && roles.Etablissement.col;
      if (!colonneEtablissement) continue;
      actions.push([
        "AddColumn",
        tableReponses,
        COLONNES.effectif,
        {
          type: "Int",
          isFormula: true,
          formula: `$${colonneEtablissement}.${COLONNES.effectif}`,
          label: "Effectif",
          untieColIdFromLabel: true,
        },
      ]);
    }
    if (actions.length) await Donnees.ecrire(actions);
    return actions.map((action) => action[1]);
  }

  /* ---------- Rendu ---------- */
  const dire = (codeChamp, texte, erreur) => {
    const zoneStatut = $(`ef-statut-${codeChamp}`);
    if (zoneStatut) {
      zoneStatut.textContent = texte;
      zoneStatut.className = `statut${erreur ? " err" : texte ? " ok" : ""}`;
    }
  };
  function dessiner() {
    const champs = Object.keys(etat).filter((codeChamp) =>
      Socle.espaces(general).some((espace) => espace.champ === codeChamp && meta[espace.referentiel]),
    );
    racine.innerHTML = `<h2>Effectifs des établissements</h2>
      <p class="aide">Nombre d'élèves ou d'étudiants de chaque établissement, tiré de l'open data du ministère et écrit dans le référentiel (colonnes ${COLONNES.effectif} et ${COLONNES.annee}).
        Utile pour dire combien d'élèves sont concernés par une fermeture : tableau de bord, point de situation, exports. Mise à jour une fois par an, après la publication des effectifs de rentrée.</p>
      ${champs.length ? champs.map(blocChamp).join("") : `<p class="vide">Aucun référentiel : lancez d'abord l'installation.</p>`}`;
    lier();
  }
  function blocChamp(codeChamp) {
    const etatChamp = etat[codeChamp],
      source = SOURCES[codeChamp],
      tableReferentiel = etatChamp.espace.referentiel,
      comparaison = etatChamp.bilan,
      colonnes = meta[tableReferentiel].colonnes;
    const dejaAnnee =
      ((config && config.valeurs.effectifs) || {})[codeChamp] && config.valeurs.effectifs[codeChamp].annee;
    const selecteurChamps = (j, cle, genre) =>
      `<select data-ef="${codeChamp}|${j.id}|${cle}"><option value="">—</option>${(j.champs || [])
        .filter((champJeu) => (genre === "num" ? NUMERIQUE.test(champJeu.type) : true))
        .map(
          (champJeu) =>
            `<option value="${esc(champJeu.name)}"${champJeu.name === j[cle] ? " selected" : ""}>${esc(champJeu.label)}${champJeu.label !== champJeu.name ? ` (${esc(champJeu.name)})` : ""}</option>`,
        )
        .join("")}</select>`;
    const jeux = etatChamp.jeux.some((j) => j.champs || j.erreur)
      ? `<table class="ef-table"><thead><tr><th></th><th>Jeu de données</th><th>Clé (${esc(etatChamp.cleRef)})</th><th>Effectif total</th><th>Année</th></tr></thead><tbody>
      ${etatChamp.jeux
        .map(
          (
            j,
          ) => `<tr><td><label class="ef-case"><input type="checkbox" data-ef-garder="${codeChamp}|${j.id}"${j.ignore ? "" : " checked"}${j.champs ? "" : " disabled"}> <strong>${esc(j.nom)}</strong></label></td>
        <td>${j.champs ? `<code>${esc(j.dataset)}</code>` : `<span class="pastille manque">${esc(j.erreur || "non lu")}</span>`}</td>
        <td>${j.champs ? selecteurChamps(j, "cle") : ""}</td><td>${j.champs ? selecteurChamps(j, "total", "num") : ""}</td>
        <td>${j.champs && j.annees && j.annees.length ? `<select data-ef-annee="${codeChamp}|${j.id}">${j.annees.map((annee) => `<option${annee === j.anneeChoisie ? " selected" : ""}>${esc(annee)}</option>`).join("")}</select>` : j.champs ? selecteurChamps(j, "annee") : ""}</td></tr>`,
        )
        .join("")}</tbody></table>`
      : "";
    const resumeLecture = comparaison
      ? comparaison.lus
          .map(
            (lecture) =>
              `${esc(lecture.j.nom)} : ${lecture.erreur ? `<span class="pastille manque">${esc(lecture.erreur)}</span>` : `${formaterNombre(lecture.n)} ligne(s)`}`,
          )
          .join(" · ")
      : "";
    const bilan = !comparaison
      ? ""
      : `<div class="groupe">Bilan avant écriture</div>
      <p>${resumeLecture}.</p>
      <p><strong>${formaterNombre(comparaison.trouves)}</strong> établissement(s) du référentiel sur ${formaterNombre(comparaison.total)} ont un effectif (${esc(comparaison.anneeTexte || "année ?")}) ; ${comparaison.maj.length ? `<strong>${formaterNombre(comparaison.maj.length)}</strong> à écrire.` : "le référentiel est déjà à jour."}
        ${comparaison.inconnues ? `${formaterNombre(comparaison.inconnues)} établissement(s) des jeux ne sont pas dans le référentiel (hors périmètre ou non importés).` : ""}</p>
      ${
        comparaison.sans.length
          ? `<p class="aide">Sans effectif : ${comparaison.sans
              .slice(0, 8)
              .map(([typeEtablissement, nombre]) => `${esc(typeEtablissement)} ${formaterNombre(nombre)}`)
              .join(
                ", ",
              )}${comparaison.sans.length > 8 ? "…" : ""}${codeChamp === "EN" ? " (établissements privés hors contrat, centres de formation, services… ne figurent pas dans ces jeux)" : " (établissements privés et hors tutelle du ministère ne figurent pas dans ce jeu)"}.</p>`
          : ""
      }
      ${
        comparaison.maj.length
          ? `<table class="ef-table"><thead><tr><th>Établissement</th><th class="va-n">Avant</th><th class="va-n">Effectif</th></tr></thead><tbody>
        ${[...comparaison.maj]
          .sort((premier, second) => second.v - premier.v)
          .slice(0, 8)
          .map(
            (miseAJour) =>
              `<tr><td>${esc(miseAJour.nom)}${miseAJour.plusieurs ? ' <span class="pastille reco">somme de plusieurs jeux</span>' : ""}</td><td class="va-n">${miseAJour.avant == null || miseAJour.avant === "" ? "—" : formaterNombre(miseAJour.avant)}</td><td class="va-n">${formaterNombre(miseAJour.v)}</td></tr>`,
          )
          .join("")}</tbody></table>
        <p class="aide">Les plus gros effectifs, pour contrôle. ${comparaison.colonnes.length ? `Colonnes créées dans ${esc(tableReferentiel)} : ${comparaison.colonnes.join(", ")}.` : ""}</p>`
          : ""
      }
      <div class="boutons"><button class="primaire" data-ef-act="ecrire" data-ch="${codeChamp}"${comparaison.maj.length ? "" : " disabled"}>3. Écrire ${formaterNombre(comparaison.maj.length)} effectif(s) dans ${esc(tableReferentiel)}</button></div>`;
    const reps = colonnes[COLONNES.effectif] ? tablesSansColonne(codeChamp) : [];
    return `<div class="ef-champ"><h3>${esc(etatChamp.espace.libelle)} — table ${esc(tableReferentiel)}</h3>
      <p class="aide">${esc(source.titre)}. Rapprochement par <code>${esc(etatChamp.cleRef || "?")}</code>${codeChamp === "EN" ? " ; un lycée polyvalent présent dans deux jeux reçoit la somme" : ""}.
        ${colonnes[COLONNES.effectif] ? `Dernière mise à jour : ${esc(dejaAnnee || "année inconnue")}.` : `Colonne ${COLONNES.effectif} pas encore créée.`}</p>
      ${!etatChamp.cleRef ? `<p class="avert">Aucune colonne ${codeChamp === "ESR" ? "Identifiant_Paysage (classeur ESR) ni " : ""}UAI dans ${esc(tableReferentiel)} : impossible de rapprocher les effectifs.</p>` : ""}
      ${jeux}
      <div class="boutons"><button class="${comparaison ? "secondaire" : "primaire"}" data-ef-act="chercher" data-ch="${codeChamp}"${etatChamp.cleRef ? "" : " disabled"}>1. Lire les jeux de données</button>
        ${etatChamp.jeux.some((j) => j.champs) ? `<button class="${comparaison ? "secondaire" : "primaire"}" data-ef-act="comparer" data-ch="${codeChamp}">2. Télécharger et comparer</button>` : ""}
        <span class="statut" id="ef-statut-${codeChamp}" role="status"></span></div>
      ${bilan}
      ${
        reps.length
          ? `<p class="aide">Pour les compter dans le tableau de bord (élèves concernés par une fermeture…), recopiez l'effectif dans ${reps.map(esc).join(", ")} :
        <button class="secondaire" data-ef-act="reponses" data-ch="${codeChamp}">Ajouter la colonne ${COLONNES.effectif} (formule $Etablissement.${COLONNES.effectif})</button></p>`
          : ""
      }
    </div>`;
  }
  function lier() {
    racine.querySelectorAll("[data-ef-act]").forEach((bouton) =>
      bouton.addEventListener("click", async () => {
        const codeChamp = bouton.dataset.ch,
          action = bouton.dataset.efAct;
        racine.querySelectorAll("button").forEach((boutonRacine) => {
          boutonRacine.disabled = true;
        });
        try {
          if (action === "chercher") {
            dire(codeChamp, "Lecture des jeux de données…");
            await chercher(codeChamp);
          } else if (action === "comparer") {
            dire(codeChamp, "Téléchargement des effectifs…");
            await comparer(codeChamp);
          } else if (action === "ecrire") {
            await ecrire(codeChamp);
            etat[codeChamp].bilan = null;
            await charger();
            dessiner();
            dire(codeChamp, "Effectifs écrits dans le référentiel.");
            return;
          } else if (action === "reponses") {
            const colonnesAjoutees = await colonneReponses(codeChamp);
            await charger();
            dessiner();
            dire(
              codeChamp,
              colonnesAjoutees.length
                ? `Colonne ${COLONNES.effectif} ajoutée à ${colonnesAjoutees.join(", ")}.`
                : "Rien à ajouter.",
            );
            return;
          }
          dessiner();
          dire(codeChamp, "");
        } catch (erreur) {
          dessiner();
          dire(codeChamp, `Échec : ${erreur.message || erreur}`, true);
        }
      }),
    );
    racine.querySelectorAll("[data-ef]").forEach((selecteur) =>
      selecteur.addEventListener("change", async () => {
        const [codeChamp, id, cle] = selecteur.dataset.ef.split("|"),
          j = etat[codeChamp].jeux.find((jeu) => jeu.id === id);
        j[cle] = selecteur.value;
        etat[codeChamp].bilan = null;
        if (cle === "annee") await lireAnnees(codeChamp, j);
        dessiner();
      }),
    );
    racine.querySelectorAll("[data-ef-annee]").forEach((selecteur) =>
      selecteur.addEventListener("change", () => {
        const [codeChamp, id] = selecteur.dataset.efAnnee.split("|");
        etat[codeChamp].jeux.find((jeu) => jeu.id === id).anneeChoisie = selecteur.value;
        etat[codeChamp].bilan = null;
        dessiner();
      }),
    );
    racine.querySelectorAll("[data-ef-garder]").forEach((caseACocher) =>
      caseACocher.addEventListener("change", () => {
        const [codeChamp, id] = caseACocher.dataset.efGarder.split("|");
        etat[codeChamp].jeux.find((jeu) => jeu.id === id).ignore = !caseACocher.checked;
        etat[codeChamp].bilan = null;
        dessiner();
      }),
    );
  }

  async function afficher() {
    racine = $("ref-effectifs");
    if (!racine) return;
    try {
      await charger();
      dessiner();
    } catch (erreur) {
      racine.innerHTML = `<h2>Effectifs des établissements</h2><p class="avert">Lecture impossible : ${esc(erreur.message || erreur)}</p>`;
    }
  }
  window.OngletEffectifs = { afficher };
})();
