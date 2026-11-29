/* =====================================================================
   Socle v2 — moteur du contrôle qualité des signalements (« À vérifier »)
   ---------------------------------------------------------------------
   Commun à l'onglet « À vérifier » de l'administration et au widget « Référentiel des sites » :
   analyse des tables des réponses (doublons, sections ou composantes choisies au lieu de l'établissement, établissement
   absent, sans coordonnées ou hors périmètre, qualification manquante, saisie d'essai), statuts (clé « qualite » de
   Config : vérifié / corrigé) et corrections (rattachement d'un dossier à un autre établissement).
   API : QualiteMoteur.analyser() → { espaces, le, config } ; TYPES ; GRAVITES ; statuts(config) ; marquer(liste, s, note) ;
         rattacher(etat, liste, versId?) ; fusionner(esp, ficheSource, ficheCible) ; supprimer(esp, fiche, versionId?) ;
         dateFr(iso) ; genreSection(...).
   ===================================================================== */
(function () {
  "use strict";
  const refId = (valeur) =>
    typeof valeur === "number"
      ? valeur
      : valeur && typeof valeur === "object" && "rowId" in valeur
        ? valeur.rowId
        : Array.isArray(valeur) && valeur[0] === "R"
          ? valeur[2]
          : null;
  const texte = (valeur) =>
    valeur == null
      ? ""
      : Array.isArray(valeur)
        ? (valeur[0] === "L" ? valeur.slice(1) : valeur).join(", ")
        : String(valeur);
  const MAJ = (chaine) =>
    String(chaine || "")
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .toUpperCase()
      .replace(/[^A-Z0-9]+/g, " ")
      .trim();
  let config = null;

  /* ---------- types d'anomalies : ordre d'affichage, gravité, explication ---------- */
  const TYPES = {
    section: {
      titre: "Section ou composante choisie au lieu de l'établissement",
      gravite: 3,
      aide: "SEGPA, SEP, SGT ou SES font partie d'un collège ou d'un lycée ; IUT, INSPÉ, écoles internes, sites et campus font partie d'une université ou d'un établissement (colonne Rattachement du référentiel) : le signalement doit porter sur l'établissement, sinon il est compté à part (et souvent deux fois).",
    },
    doublon: {
      titre: "Doublons probables",
      gravite: 3,
      aide: "Plusieurs dossiers pour le même établissement le même jour (une section compte pour son établissement) : les chiffres et la carte comptent l'établissement plusieurs fois. Si les faits sont bien distincts, marquez « vérifié ».",
    },
    dossier: {
      titre: "Dossier sur plusieurs établissements",
      gravite: 3,
      aide: "Une version du dossier porte sur un autre établissement que le dossier : elle n'est comptée nulle part correctement.",
    },
    sans_etab: {
      titre: "Établissement absent",
      gravite: 3,
      aide: "Signalement sans établissement : il n'apparaît ni dans les comptes par académie ni sur la carte.",
    },
    voisin: {
      titre: "Doublons possibles (jours voisins)",
      gravite: 2,
      aide: "Même établissement, à un jour d'écart, avec une description très proche : souvent la même affaire saisie deux fois.",
    },
    sans_coord: {
      titre: "Établissement sans coordonnées",
      gravite: 2,
      aide: "Sans latitude ni longitude, l'établissement manque sur la carte et dans l'atlas.",
    },
    hors_perimetre: {
      titre: "Établissement hors des académies couvertes",
      gravite: 2,
      aide: "Souvent un homonyme choisi dans une autre académie (« Collège Jean Moulin »…). Vérifiez la commune.",
    },
    sans_qualif: {
      titre: "Qualification manquante",
      gravite: 2,
      aide: "La dernière version n'a pas de qualification : elle échappe aux comptes et aux filtres.",
    },
    essai: {
      titre: "Saisie d'essai ou description vide",
      gravite: 1,
      aide: "Description vide, très courte ou de test (« test », « xxx »…).",
    },
  };
  const GRAVITES = { 3: ["haute", "Haute"], 2: ["moyenne", "Moyenne"], 1: ["basse", "Basse"] };

  /* ---------- sections d'établissement : règles communes au widget de saisie (socle) ---------- */
  const genreSection = (...parametres) => Socle.genreSection(...parametres);

  /* ---------- lecture et analyse d'un champ (table des réponses + référentiel) ---------- */
  async function texteRef(type, ids) {
    const cible = Socle.cibleRef(type);
    if (!cible) return null;
    try {
      const contenu = await Donnees.lire(cible),
        colonneTexte = Object.keys(contenu).find(
          (k) => k !== "id" && k !== "manualSort" && (contenu[k] || []).some((valeur) => typeof valeur === "string"),
        );
      const lib = new Map(contenu.id.map((id, i) => [id, colonneTexte ? contenu[colonneTexte][i] : String(id)]));
      return (valeur) => lib.get(refId(valeur)) || "";
    } catch (_) {
      return null;
    }
  }
  async function analyserEspace(espace, meta, general) {
    const tMeta = meta[espace.reponses];
    if (!tMeta) return null;
    const assoc = espace.reponses === general.reponses ? (config.valeurs.roles || {}).reponses || {} : {};
    const colonnesReponses = Socle.associerColonnes(
      "reponses",
      tMeta,
      { reponses: espace.reponses, referentiel: espace.referentiel },
      assoc,
      {},
    );
    const colonneDe = (role) => colonnesReponses[role] && colonnesReponses[role].col;
    const colEtab = colonneDe("Etablissement"),
      refTable = colEtab ? Socle.cibleRef(tMeta.colonnes[colEtab].type) : null;
    const contenu = await Donnees.lire(espace.reponses);
    const valeurDe = (col, i) => (col ? (contenu[col] || [])[i] : null);
    // référentiel : établissements cités, leurs sections et voisins
    let ref = null,
      colonnesRef = {};
    if (refTable && meta[refTable]) {
      const assocRef = espace.referentiel === general.referentiel ? (config.valeurs.roles || {}).referentiel || {} : {};
      const rolesRef = Socle.associerColonnes(
        "referentiel",
        meta[refTable],
        { reponses: espace.reponses, referentiel: refTable },
        assocRef,
        {},
      );
      ["Nom", "UAI", "Type", "Libelle_nature", "Commune", "Academie", "Latitude", "Longitude"].forEach((k) => {
        if (rolesRef[k] && rolesRef[k].col) colonnesRef[k] = rolesRef[k].col;
      });
      ref = await Donnees.lire(refTable);
      // référentiel ESR : composantes et sites rattachés à leur établissement (colonne Rattachement), niveau
      const colonneRattachement = Object.values(meta[refTable].colonnes).find(
        (colonne) => colonne.type === `Ref:${refTable}` && /rattach|parent/i.test(colonne.colId),
      );
      if (colonneRattachement) colonnesRef.Rattachement = colonneRattachement.colId;
      if (meta[refTable].colonnes.Niveau) colonnesRef.Niveau = "Niveau";
      const lireAca =
        colonnesRef.Academie && /^Ref:/.test(meta[refTable].colonnes[colonnesRef.Academie].type)
          ? await texteRef(meta[refTable].colonnes[colonnesRef.Academie].type)
          : null;
      ref.__aca = lireAca;
    }
    const idxRef = new Map(ref ? ref.id.map((id, i) => [id, i]) : []);
    const etabInfo = new Map();
    const info = (id) => {
      if (id == null) return null;
      if (etabInfo.has(id)) return etabInfo.get(id);
      const i = idxRef.get(id);
      let etablissement = null;
      if (i !== undefined) {
        const val = (k) => (colonnesRef[k] ? ref[colonnesRef[k]][i] : null);
        const lat = +val("Latitude"),
          lon = +val("Longitude");
        etablissement = {
          id,
          nom: texte(val("Nom")),
          uai: texte(val("UAI")).trim(),
          type: texte(val("Type")),
          nature: texte(val("Libelle_nature")),
          commune: texte(val("Commune")),
          aca: ref.__aca ? ref.__aca(val("Academie")) : texte(val("Academie")),
          lat: isFinite(lat) && lat ? lat : null,
          lon: isFinite(lon) && lon ? lon : null,
        };
        etablissement.section = genreSection(etablissement.nature, etablissement.type, etablissement.nom);
        etablissement.rattId = colonnesRef.Rattachement ? refId(ref[colonnesRef.Rattachement][i]) : null;
        if (etablissement.rattId && etablissement.rattId !== id && !etablissement.section)
          etablissement.section = texte(val("Niveau")) || "Composante";
      }
      etabInfo.set(id, etablissement);
      return etablissement;
    };
    // établissement de rattachement d'une section : candidats voisins (grille de 0,01°) ou de la même commune
    let grille = null;
    const parent = (etablissement) => {
      if (!etablissement || !etablissement.section || !ref) return null;
      if (etablissement.parent !== undefined) return etablissement.parent;
      if (etablissement.rattId) {
        // composante : établissement de rattachement (en remontant les composantes de composantes)
        const vus = new Set([etablissement.id]);
        let etabParent = info(etablissement.rattId);
        while (etabParent && etabParent.rattId && !vus.has(etabParent.rattId) && info(etabParent.rattId)) {
          vus.add(etabParent.id);
          etabParent = info(etabParent.rattId);
        }
        etablissement.parent = etabParent && etabParent.id !== etablissement.id ? etabParent : null;
        etablissement.parentDistance = null;
        return etablissement.parent;
      }
      if (!grille && colonnesRef.Latitude && colonnesRef.Longitude) {
        grille = new Map();
        ref.id.forEach((id, i) => {
          const lat = +ref[colonnesRef.Latitude][i],
            lon = +ref[colonnesRef.Longitude][i];
          if (!lat || !lon) return;
          const k = `${Math.floor(lat * 100)}|${Math.floor(lon * 100)}`;
          if (!grille.has(k)) grille.set(k, []);
          grille.get(k).push(id);
        });
      }
      const ids = [];
      if (etablissement.lat != null && grille) {
        const caseLat = Math.floor(etablissement.lat * 100),
          caseLon = Math.floor(etablissement.lon * 100);
        for (let decalageLat = -1; decalageLat <= 1; decalageLat++)
          for (let decalageLon = -1; decalageLon <= 1; decalageLon++)
            (grille.get(`${caseLat + decalageLat}|${caseLon + decalageLon}`) || []).forEach((id) => ids.push(id));
      } else if (colonnesRef.Commune)
        ref.id.forEach((id, i) => {
          if (MAJ(ref[colonnesRef.Commune][i]) === MAJ(etablissement.commune)) ids.push(id);
        });
      const rattachement = Socle.rattachementSection(etablissement, ids.map(info));
      etablissement.parent = rattachement ? rattachement.etab : null;
      etablissement.parentDistance = rattachement ? rattachement.distance : null;
      return etablissement.parent;
    };

    // dossiers : versions regroupées par dossier (Dossier, sinon la ligne elle-même)
    const typeFaits = colonneDe("Date_faits") ? tMeta.colonnes[colonneDe("Date_faits")].type : "";
    const jourDe = (secondes) => {
      if (typeof secondes !== "number") return "";
      return /^DateTime/.test(typeFaits) || !typeFaits
        ? Outils.dates.jour(secondes) // date-heure : jour à Paris
        : new Date(secondes * 1000).toISOString().slice(0, 10); // colonne Date : minuit UTC
    };
    const lignes = contenu.id.map((id, i) => ({
      id,
      i,
      etab: refId(valeurDe(colEtab, i)),
      dossier: refId(valeurDe(colonneDe("Dossier"), i)) || id,
      dv: valeurDe(colonneDe("Derniere_version"), i),
      qualif: texte(valeurDe(colonneDe("Qualification"), i)).trim(),
      desc: texte(valeurDe(colonneDe("Description"), i)).trim(),
      faits: valeurDe(colonneDe("Date_faits"), i),
      cree: valeurDe(colonneDe("Cree_le"), i),
      site: colonneDe("Site") ? MAJ(valeurDe(colonneDe("Site"), i)) : "",
      auteur: texte(valeurDe(colonneDe("Auteur"), i)),
    }));
    const dossiers = new Map();
    lignes.forEach((ligne) => {
      if (!dossiers.has(ligne.dossier)) dossiers.set(ligne.dossier, []);
      dossiers.get(ligne.dossier).push(ligne);
    });
    const fiches = [];
    for (const [id, lignesDossier] of dossiers) {
      lignesDossier.sort((ligneA, ligneB) => (ligneA.cree || 0) - (ligneB.cree || 0) || ligneA.id - ligneB.id);
      const initiale = lignesDossier.find((ligne) => ligne.id === id) || lignesDossier[0],
        derniere = lignesDossier.find((ligne) => ligne.dv === true) || lignesDossier[lignesDossier.length - 1];
      fiches.push({
        id,
        lignes: lignesDossier,
        initiale,
        derniere,
        etab: initiale.etab,
        jour: jourDe(derniere.faits || initiale.faits || derniere.cree),
        site: derniere.site || initiale.site,
      });
    }
    const anomalies = [],
      ajouter = (type, dossiersEnCause, titre, detail, extra = {}) => {
        const ids = [...new Set(dossiersEnCause.map((fiche) => fiche.id))].sort((idA, idB) => idA - idB);
        anomalies.push({
          type,
          gravite: extra.gravite || TYPES[type].gravite,
          espace: espace,
          cle: `${type}|${espace.reponses}|${ids.join(",")}`,
          fiches: dossiersEnCause,
          titre,
          detail,
          ...extra,
        });
      };
    const libEtab = (etablissement) =>
      etablissement
        ? `${etablissement.nom || "?"}${etablissement.uai ? ` (${etablissement.uai})` : ""}${etablissement.commune ? ` — ${etablissement.commune}` : ""}`
        : "établissement inconnu";
    const academies = new Set((general.academies || []).map((nomAcademie) => MAJ(nomAcademie)));
    for (const fiche of fiches) {
      const etablissement = info(fiche.etab);
      if (!colEtab) break;
      if (fiche.etab == null) {
        ajouter("sans_etab", [fiche], "Signalement sans établissement", "");
        continue;
      }
      // versions sur un autre établissement que le dossier
      const autres = fiche.lignes.filter((ligne) => ligne.etab != null && ligne.etab !== fiche.etab);
      if (autres.length)
        ajouter(
          "dossier",
          [fiche],
          `Dossier sur ${libEtab(etablissement)}`,
          `${autres.length} version(s) sur ${[...new Set(autres.map((ligne) => libEtab(info(ligne.etab))))].join(", ")}.`,
          {
            action: colonneDe("Dossier")
              ? {
                  genre: "separer",
                  lignes: autres.map((ligne) => ligne.id),
                  libelle:
                    autres.length > 1 ? `En faire ${autres.length} dossiers à part` : "En faire un dossier à part",
                }
              : null,
          },
        );
      if (etablissement && etablissement.section) {
        const etabParent = parent(etablissement);
        ajouter(
          "section",
          [fiche],
          `${etablissement.section} : ${libEtab(etablissement)}`,
          etabParent
            ? `Établissement de rattachement${etablissement.rattId ? "" : " probable"} : ${libEtab(etabParent)}${etablissement.parentDistance != null ? ` (à ${Math.round(etablissement.parentDistance)} m)` : ""}.`
            : "Aucun établissement de rattachement trouvé à proximité : à corriger à la main.",
          {
            action: etabParent
              ? { genre: "rattacher", vers: etabParent.id, libelle: `Rattacher à ${etabParent.nom || etabParent.uai}` }
              : null,
          },
        );
      }
      if (etablissement && (etablissement.lat == null || etablissement.lon == null))
        ajouter("sans_coord", [fiche], libEtab(etablissement), "Latitude ou longitude manquante dans le référentiel.");
      if (etablissement && academies.size && etablissement.aca && !academies.has(MAJ(etablissement.aca)))
        ajouter("hors_perimetre", [fiche], libEtab(etablissement), `Académie : ${etablissement.aca}.`);
      if (colonneDe("Qualification") && !fiche.derniere.qualif)
        ajouter("sans_qualif", [fiche], libEtab(etablissement), "Dernière version sans qualification.");
      if (colonneDe("Description")) {
        const description = fiche.derniere.desc;
        if (!description || description.length < 8 || /^(test|essai|xx+|aa+|azert|qsd|bla|toto)\b/i.test(description))
          ajouter(
            "essai",
            [fiche],
            libEtab(etablissement),
            description ? `Description : « ${description.slice(0, 60)} »` : "Description vide.",
          );
      }
    }
    // doublons : même établissement effectif (section → établissement), même jour, même site
    const effectif = (fiche) => {
      const etablissement = info(fiche.etab);
      const etabParent = etablissement && etablissement.section ? parent(etablissement) : null;
      return etabParent ? etabParent.id : fiche.etab;
    };
    const groupes = new Map();
    fiches
      .filter((fiche) => fiche.etab != null && fiche.jour)
      .forEach((fiche) => {
        const k = `${effectif(fiche)}|${fiche.jour}|${fiche.site}`;
        if (!groupes.has(k)) groupes.set(k, []);
        groupes.get(k).push(fiche);
      });
    for (const groupe of groupes.values()) {
      if (groupe.length < 2) continue;
      const avecSection = groupe.some((fiche) => (info(fiche.etab) || {}).section);
      ajouter(
        "doublon",
        groupe,
        `${groupe.length} dossiers pour ${libEtab(info(effectif(groupe[0])))} le ${dateFr(groupe[0].jour)}`,
        avecSection
          ? "Dont une section de l'établissement : l'établissement est compté deux fois."
          : "Même établissement, même jour.",
        {},
      );
    }
    // jours voisins : même établissement effectif, un jour d'écart, descriptions proches
    const parEtab = new Map();
    fiches
      .filter((fiche) => fiche.etab != null && fiche.jour)
      .forEach((fiche) => {
        const k = effectif(fiche);
        if (!parEtab.has(k)) parEtab.set(k, []);
        parEtab.get(k).push(fiche);
      });
    for (const fichesEtab of parEtab.values()) {
      if (fichesEtab.length < 2) continue;
      fichesEtab.sort((ficheA, ficheB) => ficheA.jour.localeCompare(ficheB.jour));
      for (let indexA = 0; indexA < fichesEtab.length; indexA++)
        for (let indexB = indexA + 1; indexB < fichesEtab.length; indexB++) {
          const ecart = (Date.parse(fichesEtab[indexB].jour) - Date.parse(fichesEtab[indexA].jour)) / 86400000;
          if (ecart > 1) break;
          if (ecart !== 1) continue;
          const sim = similarite(fichesEtab[indexA].derniere.desc, fichesEtab[indexB].derniere.desc);
          if (sim >= 0.6)
            ajouter(
              "voisin",
              [fichesEtab[indexA], fichesEtab[indexB]],
              `${libEtab(info(effectif(fichesEtab[indexA])))} : ${dateFr(fichesEtab[indexA].jour)} et ${dateFr(fichesEtab[indexB].jour)}`,
              `Descriptions semblables à ${Math.round(sim * 100)} %.`,
            );
        }
    }
    return {
      espace: espace,
      anomalies,
      nbDossiers: fiches.length,
      colonnes: { etab: colEtab, rr: colonnesReponses, tMeta, rc: colonnesRef, refTable },
      info,
      libEtab,
    };
  }
  function similarite(descriptionA, descriptionB) {
    const motsDe = (chaine) =>
      new Set(
        MAJ(chaine)
          .split(" ")
          .filter((mot) => mot.length > 2),
      );
    const motsA = motsDe(descriptionA),
      motsB = motsDe(descriptionB);
    if (!motsA.size || !motsB.size) return 0;
    const communs = [...motsA].filter((mot) => motsB.has(mot)).length;
    return communs / (motsA.size + motsB.size - communs);
  }
  const dateFr = (iso) =>
    iso ? Outils.dates.date(iso + "T12:00:00", { weekday: "short", day: "numeric", month: "short" }) : "date inconnue";

  async function analyser() {
    config = await Socle.lireConfig();
    if (!config) return { erreur: "La table Config est absente : lancez d'abord l'installation." };
    const general = Socle.general(config),
      meta = await Socle.lireMeta(),
      res = [];
    for (const espace of Socle.espaces(general)) {
      const resultat = await analyserEspace(espace, meta, general);
      if (resultat) res.push(resultat);
    }
    return { espaces: res, le: Date.now(), config };
  }

  /* ---------- statuts et corrections ---------- */
  const statuts = (cfg) => (((cfg || config) && (cfg || config).valeurs.qualite) || {}).statuts || {};
  // marque des anomalies vérifiées (s = "ok"), corrigées (s = "corrige") ou les rouvre (s = null) ; renvoie la Config relue
  async function marquer(liste, statut, note) {
    config = await Socle.lireConfig();
    const qualite = { ...(config.valeurs.qualite || {}) },
      tousStatuts = { ...(qualite.statuts || {}) };
    liste.forEach((anomalie) => {
      if (statut)
        tousStatuts[anomalie.cle] = { s: statut, le: Math.round(Date.now() / 1000), ...(note ? { note } : {}) };
      else delete tousStatuts[anomalie.cle];
    });
    await Socle.ecrireConfig("qualite", { ...qualite, statuts: tousStatuts });
    config = await Socle.lireConfig();
    return config;
  }
  /* Rattachement : toutes les versions des dossiers en cause passent sur l'établissement visé (celui de l'action proposée,
     ou versId) ; les colonnes recopiées du référentiel (non formules) suivent. Renvoie le nombre de lignes modifiées. */
  async function rattacher(etat, liste, versId) {
    const acts = [];
    for (const anomalie of liste) {
      const vers = versId || (anomalie.action && anomalie.action.genre === "rattacher" ? anomalie.action.vers : null);
      if (!vers) continue;
      const esp = etat.espaces.find(
          (candidat) => candidat.espace === anomalie.espace || candidat.espace.reponses === anomalie.espace.reponses,
        ),
        colonnes = esp.colonnes,
        etablissementCible = esp.info(vers) || {};
      const copies = {};
      for (const [role, cleRef] of [
        ["Nom", "nom"],
        ["UAI", "uai"],
        ["Type", "type"],
        ["Commune", "commune"],
      ]) {
        const col = colonnes.rr[role] && colonnes.rr[role].col,
          colonneMeta = col && colonnes.tMeta.colonnes[col];
        if (colonneMeta && !colonneMeta.isFormula && /^(Text|Choice)$/.test(colonneMeta.type) && col !== colonnes.etab)
          copies[col] = etablissementCible[cleRef];
      }
      anomalie.fiches.forEach((fiche) =>
        fiche.lignes
          .filter((ligne) => ligne.etab === fiche.etab || ligne.etab == null)
          .forEach((ligne) =>
            acts.push(["UpdateRecord", esp.espace.reponses, ligne.id, { [colonnes.etab]: vers, ...copies }]),
          ),
      );
    }
    if (acts.length) await Donnees.ecrire(acts);
    return acts.length;
  }
  /* Séparation : une version saisie sur un autre établissement que son dossier est en réalité un nouveau signalement
     de son propre établissement ; elle devient un dossier à part entière (colonne Dossier pointant sur elle-même, nature
     « Nouveau signalement »). Renvoie le nombre de lignes modifiées. */
  async function separer(etat, liste) {
    const acts = [];
    for (const anomalie of liste) {
      if (!anomalie.action || anomalie.action.genre !== "separer") continue;
      const esp = etat.espaces.find(
          (candidat) => candidat.espace === anomalie.espace || candidat.espace.reponses === anomalie.espace.reponses,
        ),
        colonnesReponses = esp.colonnes.rr || {},
        colDossier = colonnesReponses.Dossier && colonnesReponses.Dossier.col,
        colNature = colonnesReponses.Nature && colonnesReponses.Nature.col,
        mNature = colNature && esp.colonnes.tMeta.colonnes[colNature];
      if (!colDossier) continue;
      for (const id of anomalie.action.lignes)
        acts.push([
          "UpdateRecord",
          esp.espace.reponses,
          id,
          { [colDossier]: id, ...(mNature && !mNature.isFormula ? { [colNature]: Socle.NATURES[0] } : {}) },
        ]);
    }
    if (acts.length) await Donnees.ecrire(acts);
    return acts.length;
  }
  /* Suppression d'une saisie erronée : une version d'un dossier (versionId), ou le dossier entier (sans versionId, ou dossier
     d'une seule saisie). Les lignes des autres tables qui renvoient vers les saisies supprimées partent avec elles, en une
     seule action Grist : sous-tables des questions tableau (colonne Version pour une version ; Dossier aussi pour le dossier
     entier), visas, suivis… La première saisie porte le numéro du dossier : elle ne se supprime pas seule tant que d'autres
     versions la suivent. Renvoie { versions, liees: ["n ligne(s) de « table »", …] }. */
  async function supprimer(esp, fiche, versionId) {
    const rep = esp.espace.reponses,
      meta = await Socle.lireMeta();
    const entier = !versionId || fiche.lignes.length === 1;
    if (!entier && versionId === fiche.id)
      throw new Error(
        "la première saisie porte le numéro du dossier : supprimez une mise à jour, ou le dossier entier",
      );
    const ids = new Set(entier ? fiche.lignes.map((ligne) => ligne.id) : [versionId]),
      acts = [],
      liees = [];
    for (const [nomTable, metaTable] of Object.entries(meta)) {
      if (nomTable === rep || nomTable.startsWith("_grist")) continue;
      const refs = Object.values(metaTable.colonnes).filter(
        (colonne) => colonne.type === `Ref:${rep}` && !colonne.isFormula,
      );
      if (!refs.length) continue;
      const hist = refs.some((colonne) => colonne.colId === "Version");
      let data;
      try {
        data = await Donnees.lire(nomTable);
      } catch (_) {
        continue;
      }
      // une version seule : dans une sous-table historisée, ses lignes (Version) ; la colonne Dossier y désigne le dossier entier
      const del = data.id.filter((id, i) =>
        refs.some(
          (colonne) => ids.has(refId(data[colonne.colId][i])) && (entier || !hist || colonne.colId === "Version"),
        ),
      );
      if (del.length) {
        acts.push(["BulkRemoveRecord", nomTable, del]);
        liees.push(`${del.length} ligne(s) de « ${nomTable} »`);
      }
    }
    acts.push(["BulkRemoveRecord", rep, [...ids]]);
    await Donnees.ecrire(acts);
    return { versions: ids.size, liees, entier };
  }
  /* Rattachement d'un dossier à un autre (doublon, même affaire saisie deux fois : blocage le matin, occupation l'après-midi) :
     toutes les saisies du dossier « source » deviennent des versions du dossier « cible », qui garde son numéro. Les versions
     se rangent par date de saisie (la plus récente reste la dernière version) ; la nature est remise d'aplomb — « Nouveau
     signalement » pour la plus ancienne saisie, « Mise à jour » pour les autres —, pour que le dossier compte une fois ;
     l'établissement de la cible s'applique aux saisies de la source s'il diffère. Les lignes liées qui désignent le dossier
     (colonne Dossier des sous-tables : sites…) le suivent ; celles qui désignent une saisie précise (Version, visas…) restent
     sur leur saisie, qui appartient désormais à la cible. Une seule action Grist. Renvoie { versions, liees, natures }. */
  async function fusionner(esp, src, cib) {
    if (!src || !cib || src.id === cib.id) throw new Error("choisissez deux dossiers différents");
    const rep = esp.espace.reponses,
      colonnes = esp.colonnes,
      colonnesReponses = colonnes.rr || {},
      col = (role) => colonnesReponses[role] && colonnesReponses[role].col,
      meta = await Socle.lireMeta(),
      metaReponses = meta[rep];
    const colDos = col("Dossier");
    if (!colDos) throw new Error("colonne Dossier introuvable dans la table des réponses");
    const champs = new Map(),
      poser = (id, modifications) => champs.set(id, { ...(champs.get(id) || {}), ...modifications });
    src.lignes.forEach((ligne) => poser(ligne.id, { [colDos]: cib.id }));
    // établissement de la cible (et colonnes recopiées du référentiel), si la source porte sur un autre
    if (colonnes.etab && cib.etab != null && src.lignes.some((ligne) => ligne.etab !== cib.etab)) {
      const etablissementCible = esp.info(cib.etab) || {},
        copies = {};
      for (const [role, cle] of [
        ["Nom", "nom"],
        ["UAI", "uai"],
        ["Type", "type"],
        ["Commune", "commune"],
      ]) {
        const colonne = col(role),
          colonneMeta = colonne && metaReponses.colonnes[colonne];
        if (
          colonneMeta &&
          !colonneMeta.isFormula &&
          /^(Text|Choice)$/.test(colonneMeta.type) &&
          colonne !== colonnes.etab
        )
          copies[colonne] = etablissementCible[cle];
      }
      src.lignes.forEach((ligne) => poser(ligne.id, { [colonnes.etab]: cib.etab, ...copies }));
    }
    // nature : une seule saisie « Nouveau signalement » (la plus ancienne) ; valeurs hors de la liste du socle laissées telles quelles
    let natures = 0;
    const colNat = col("Nature");
    if (colNat && metaReponses.colonnes[colNat] && !metaReponses.colonnes[colNat].isFormula) {
      const contenu = await Donnees.lire(rep),
        idx = Donnees.positions(contenu);
      const toutes = [...src.lignes, ...cib.lignes].sort(
        (ligneA, ligneB) => (ligneA.cree || 0) - (ligneB.cree || 0) || ligneA.id - ligneB.id,
      );
      toutes.forEach((ligne, k) => {
        const valeur = texte((contenu[colNat] || [])[idx.get(ligne.id)]),
          voulu = Socle.NATURES[k ? 1 : 0];
        if (Socle.NATURES.includes(valeur) && valeur !== voulu) {
          poser(ligne.id, { [colNat]: voulu });
          natures++;
        }
      });
    }
    const acts = [...champs].map(([id, modifications]) => ["UpdateRecord", rep, id, modifications]),
      liees = [];
    // lignes liées qui désignent le dossier : colonne « Dossier » (ou équivalente) des autres tables
    for (const [nomTable, metaTable] of Object.entries(meta)) {
      if (nomTable === rep || nomTable.startsWith("_grist")) continue;
      const refs = Object.values(metaTable.colonnes).filter(
        (colonne) =>
          colonne.type === `Ref:${rep}` &&
          !colonne.isFormula &&
          colonne.colId !== "Version" &&
          /dossier/i.test(colonne.colId),
      );
      if (!refs.length) continue;
      let data;
      try {
        data = await Donnees.lire(nomTable);
      } catch (_) {
        continue;
      }
      let nombre = 0;
      data.id.forEach((id, i) => {
        const modifications = {};
        refs.forEach((colonne) => {
          if (refId(data[colonne.colId][i]) === src.id) modifications[colonne.colId] = cib.id;
        });
        if (Object.keys(modifications).length) {
          acts.push(["UpdateRecord", nomTable, id, modifications]);
          nombre++;
        }
      });
      if (nombre) liees.push(`${nombre} ligne(s) de « ${nomTable} »`);
    }
    await Donnees.ecrire(acts);
    return { versions: src.lignes.length, liees, natures };
  }
  window.QualiteMoteur = {
    analyser,
    TYPES,
    GRAVITES,
    statuts,
    marquer,
    rattacher,
    separer,
    fusionner,
    supprimer,
    dateFr,
    genreSection,
  };
})();
