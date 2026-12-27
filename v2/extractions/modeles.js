/* extractions/modeles.js — modèles d'extraction et téléchargement (2.64).
   - En-tête : nom de l'extraction en cours (modèle appliqué, ou « Nouvelle extraction »), mention « modifiée » quand
     les réglages s'en écartent, Enregistrer (met le modèle à jour) et Enregistrer sous… ; le menu liste les modèles du
     document, ceux de la page (avant la 2.64) et les dernières extractions de la personne.
   - Modèles du document : table Extractions_modeles (les agents actifs y écrivent) ; à défaut, clé « extractions » de
     Config (propriétaires) ; à défaut, options de la page. Les modèles d'avant la 2.64 rangés dans Config restent
     proposés.
   - Téléchargement : si les réglages sont ceux d'un modèle, le fichier part aussitôt et porte son nom. Sinon une
     fenêtre propose de nommer l'extraction (ou de mettre le modèle à jour) ; « Télécharger sans enregistrer » a le
     même poids, et les réglages restent dans « Mes dernières extractions » (ce navigateur, 5 au plus).
   Définit : chargerModeles, modeleCourant, refModeleCourant, majEtatModele.
   Utilise (extractions.js) : config, filtres, modelesPage, socleConfig, socleGeneral, meta, tri, reprendreConfig,
     normaliserFiltres, configParDefaut, filtresVides, chargerEtAfficher, afficherReglages, afficherFiltres,
     majResultat, sauvegarder, message, exporterExcel, exporterCSV, cleStockage, basculerMenu, jourISO, jourFr. */
"use strict";

const MAX_RECENTES = 5;
let modelesTable = [], // { source: "table", id, nom, config, filtres, auteur, usage, utilisations }
  modelesConfig = [], // { source: "config", nom, config, filtres } : modèles d'avant la 2.64 (propriétaires)
  courant = null, // { source, id, nom } du modèle appliqué ; null : réglages sans modèle
  modelesCharges = false,
  suppressionDemandee = false;

const tableModeles = () => (socleGeneral && socleGeneral.extractions_modeles) || "Extractions_modeles";
const tableModelesPresente = () =>
  !!(meta[tableModeles()] && meta[tableModeles()].Nom && meta[tableModeles()].Reglages);
const copie = (valeur) => JSON.parse(JSON.stringify(valeur));
const signatureDe = (cfg, flt) => JSON.stringify([reprendreConfig(cfg), normaliserFiltres(copie(flt || {}))]);

// ---------- Lecture ----------
async function chargerModeles(refCourante) {
  modelesTable = [];
  if (tableModelesPresente()) {
    try {
      const donnees = await Donnees.lire(tableModeles());
      donnees.id.forEach((id, i) => {
        let reglages = {};
        try {
          reglages = JSON.parse(donnees.Reglages[i] || "{}");
        } catch (_) {
          return; // réglages illisibles : modèle ignoré
        }
        if (!reglages.config || !String(donnees.Nom[i] || "").trim()) return;
        modelesTable.push({
          source: "table",
          id,
          nom: String(donnees.Nom[i]).trim(),
          config: reglages.config,
          filtres: reglages.filtres || {},
          auteur: donnees.Cree_par ? String(donnees.Cree_par[i] || "") : "",
          usage: donnees.Dernier_usage ? donnees.Dernier_usage[i] : null,
          utilisations: donnees.Utilisations ? Number(donnees.Utilisations[i]) || 0 : 0,
        });
      });
    } catch (erreur) {
      message(`Modèles d'extraction illisibles : ${(erreur && erreur.message) || erreur}`);
    }
  }
  const anciens = (socleConfig && socleConfig.valeurs.extractions && socleConfig.valeurs.extractions.modeles) || [];
  modelesConfig = anciens.map((modele) => ({ ...modele, source: "config" }));
  const trier = (liste) => liste.sort((modeleA, modeleB) => modeleA.nom.localeCompare(modeleB.nom, "fr"));
  trier(modelesTable);
  trier(modelesConfig);
  if (refCourante !== undefined) courant = trouverModele(refCourante) ? refCourante : null;
  else if (courant && !trouverModele(courant)) courant = null;
  modelesCharges = true;
  majEtatModele();
}
const modelesDuDocument = () => [...modelesTable, ...modelesConfig];
const pageEnModeles = () => modelesPage.map((modele) => ({ ...modele, source: "page" }));
function trouverModele(ref) {
  if (!ref) return null;
  if (ref.source === "table") return modelesTable.find((modele) => modele.id === ref.id) || null;
  const liste = ref.source === "config" ? modelesConfig : pageEnModeles();
  return liste.find((modele) => modele.nom === ref.nom) || null;
}
const modeleCourant = () => trouverModele(courant);
const refModeleCourant = () => courant;
function estModifiee() {
  const modele = modeleCourant();
  return !!modele && signatureDe(config, filtres) !== signatureDe(modele.config, modele.filtres);
}

// ---------- En-tête ----------
function majEtatModele() {
  if (!modelesCharges) return;
  const modele = modeleCourant(),
    modifiee = estModifiee();
  $("nomExtraction").textContent = modele ? modele.nom : "Nouvelle extraction";
  $("modifiee").hidden = !modifiee;
  $("btnEnregModele").disabled = !!modele && !modifiee;
  $("btnEnregModele").title = modele
    ? modifiee
      ? `Mettre à jour le modèle « ${modele.nom} » avec ces réglages`
      : "Réglages identiques au modèle"
    : "Enregistrer ces réglages comme modèle, pour les retrouver et les partager";
  if (!$("menuModeles").hidden) afficherMenuModeles();
}
const jourCourtDe = (secondes) => (secondes ? jourFr(jourISO(secondes, "DateTime")).slice(0, 5) : "");
function resumeModele(modele) {
  if (modele.source === "config") return "ancien modèle du document (modifiable par les propriétaires)";
  if (modele.source === "page") return "enregistré pour cette page seulement";
  const auteur = modele.auteur ? modele.auteur.split("@")[0] : "";
  const usage = modele.usage
    ? `servi le ${jourCourtDe(modele.usage)}${modele.utilisations > 1 ? ` (${modele.utilisations} fois)` : ""}`
    : "jamais servi";
  return [auteur, usage].filter(Boolean).join(" · ");
}
function afficherMenuModeles() {
  const menu = $("menuModeles"),
    entree = (modele, i, genre) =>
      `<button type="button" class="entree${courant && trouverModele(courant) === modele ? " courant" : ""}" data-${genre}="${i}"><b>${esc(modele.nom)}</b><small>${esc(genre === "recente" ? modele.quand : resumeModele(modele))}</small></button>`;
  const doc = modelesDuDocument(),
    page = pageEnModeles(),
    recentes = lireRecentes();
  const modele = modeleCourant(),
    supprimable = modele && modele.source !== "config";
  menu.innerHTML =
    `<div class="titre-menu">Modèles du document</div>` +
    (doc.length
      ? doc.map((m, i) => entree(m, i, "modele")).join("")
      : "<div class=\"vide\">Aucun modèle pour l'instant : « Enregistrer » garde vos réglages sous un nom, pour toute l'équipe.</div>") +
    (page.length
      ? `<div class="titre-menu">Modèles de cette page</div>${page.map((m, i) => entree(m, i, "page")).join("")}`
      : "") +
    `<div class="titre-menu">Mes dernières extractions</div>` +
    (recentes.length
      ? recentes.map((r, i) => entree(r, i, "recente")).join("")
      : '<div class="vide">Gardées d\'office à chaque téléchargement, dans ce navigateur.</div>') +
    `<div class="pied-menu"><button type="button" class="lien" data-action="vide">Nouvelle extraction vide</button>` +
    (supprimable
      ? `<button type="button" class="lien" data-action="supprimer">${suppressionDemandee ? `Confirmer la suppression de « ${esc(modele.nom)} »` : `Supprimer « ${esc(modele.nom)} »`}</button>`
      : "") +
    `</div>`;
}
function fermerMenuModeles() {
  suppressionDemandee = false;
  basculerMenu($("btnModeles"), $("menuModeles"), false);
}
$("btnModeles").addEventListener("click", () => {
  suppressionDemandee = false;
  if ($("menuModeles").hidden) afficherMenuModeles();
  basculerMenu($("btnModeles"), $("menuModeles"));
});
// clic hors du menu : fermé (chemin du clic, le menu pouvant s'être redessiné entre-temps)
document.addEventListener("click", (evenement) => {
  if (!dansMenu(evenement, "menu-modeles")) fermerMenuModeles();
});
document.addEventListener("keydown", (evenement) => {
  if (evenement.key === "Escape" && !$("menuModeles").hidden) {
    fermerMenuModeles();
    $("btnModeles").focus();
  }
});
$("menuModeles").addEventListener("click", async (evenement) => {
  const bouton = evenement.target.closest("button");
  if (!bouton) return;
  if (bouton.dataset.modele !== undefined) await appliquerModele(modelesDuDocument()[+bouton.dataset.modele]);
  else if (bouton.dataset.page !== undefined) await appliquerModele(pageEnModeles()[+bouton.dataset.page]);
  else if (bouton.dataset.recente !== undefined) await appliquerRecente(lireRecentes()[+bouton.dataset.recente]);
  else if (bouton.dataset.action === "vide") await nouvelleExtraction();
  else if (bouton.dataset.action === "supprimer") {
    if (!suppressionDemandee) {
      suppressionDemandee = true;
      afficherMenuModeles();
      $("menuModeles").querySelector('[data-action="supprimer"]').focus();
      return;
    }
    await supprimerModele(modeleCourant());
  }
  fermerMenuModeles();
});

// ---------- Appliquer ----------
async function appliquerReglages(cfg, flt) {
  const tableChange = cfg.tableId !== config.tableId;
  config = reprendreConfig(cfg);
  filtres = normaliserFiltres(copie(flt || {}));
  tri = { key: null, sens: -1 };
  if (tableChange) await chargerEtAfficher(false);
  else {
    afficherReglages();
    afficherFiltres();
    majResultat();
    sauvegarder();
  }
}
async function appliquerModele(modele) {
  if (!modele) return;
  courant = { source: modele.source, id: modele.id, nom: modele.nom };
  await appliquerReglages(modele.config, modele.filtres);
  message(`Modèle « ${modele.nom} » appliqué.`, "info");
}
async function appliquerRecente(recente) {
  if (!recente) return;
  courant = trouverModele(recente.modele) ? recente.modele : null;
  await appliquerReglages(recente.config, recente.filtres);
  message(`Extraction « ${recente.nom} » reprise.`, "info");
}
async function nouvelleExtraction() {
  courant = null;
  config = Object.assign(configParDefaut(), { tableId: config.tableId });
  filtres = filtresVides();
  tri = { key: null, sens: -1 };
  await chargerEtAfficher(true);
  message("Nouvelle extraction : réglages proposés d'office.", "info");
}

// ---------- Enregistrer ----------
const reglagesActuels = () => ({ config: copie(config), filtres: copie(filtres) });
async function enregistrerNouveau(nom) {
  if (modelesDuDocument().some((modele) => modele.nom.toLowerCase() === nom.toLowerCase()))
    throw new Error(`Un modèle s'appelle déjà « ${nom} » : choisissez un autre nom, ou mettez-le à jour.`);
  const reglages = reglagesActuels();
  if (tableModelesPresente()) {
    const retour = await Donnees.ecrire([
      ["AddRecord", tableModeles(), null, { Nom: nom, Reglages: JSON.stringify(reglages), Utilisations: 0 }],
    ]);
    const id = retour && retour.retValues ? retour.retValues[0] : null;
    await chargerModeles(id ? { source: "table", id, nom } : null);
    if (!id) courant = modelesTable.find((modele) => modele.nom === nom) || null;
    if (courant) courant = { source: "table", id: courant.id, nom };
    majEtatModele();
    return "pour toute l'équipe";
  }
  // document sans la table des modèles (installation à compléter) : Config (propriétaires), à défaut la page
  if (window.Socle && socleConfig) {
    try {
      await ecrireModelesConfig([...modelesConfig.filter((modele) => modele.nom !== nom), { nom, ...reglages }]);
      await chargerModeles({ source: "config", nom });
      return "pour tout le document";
    } catch (_) {
      // pas propriétaire : modèle de la page
    }
  }
  modelesPage = [...modelesPage.filter((modele) => modele.nom !== nom), { nom, ...reglages }];
  courant = { source: "page", nom };
  majEtatModele();
  sauvegarder();
  return "pour cette page (la table des modèles manque : onglet Installation de l'administration)";
}
async function mettreAJour(modele) {
  const reglages = reglagesActuels();
  if (modele.source === "table")
    await Donnees.ecrire([["UpdateRecord", tableModeles(), modele.id, { Reglages: JSON.stringify(reglages) }]]);
  else if (modele.source === "config")
    await ecrireModelesConfig(
      modelesConfig.map((autre) => (autre.nom === modele.nom ? { nom: autre.nom, ...reglages } : autre)),
    );
  else modelesPage = modelesPage.map((autre) => (autre.nom === modele.nom ? { nom: autre.nom, ...reglages } : autre));
  await chargerModeles(courant);
  sauvegarder();
}
async function ecrireModelesConfig(liste) {
  const valeurs = (socleConfig && socleConfig.valeurs.extractions) || {};
  await window.Socle.ecrireConfig("extractions", {
    ...valeurs,
    modeles: liste.map(({ nom, config: cfg, filtres: flt }) => ({ nom, config: cfg, filtres: flt })),
  });
  socleConfig = await window.Socle.lireConfig();
}
async function supprimerModele(modele) {
  if (!modele) return;
  try {
    if (modele.source === "table") await Donnees.ecrire([["RemoveRecord", tableModeles(), modele.id]]);
    else modelesPage = modelesPage.filter((autre) => autre.nom !== modele.nom);
    courant = null;
    await chargerModeles(null);
    sauvegarder();
    message(`Modèle « ${modele.nom} » supprimé. Les réglages restent affichés.`, "info");
  } catch (erreur) {
    message(`Suppression impossible : ${refus(erreur)} Seul l'auteur d'un modèle, ou un propriétaire, le supprime.`);
  }
}
const refus = (erreur) => {
  const texte = (erreur && erreur.message) || String(erreur);
  return /access|ACL|permission|refus|blocked/i.test(texte)
    ? "les règles d'accès du document ne le permettent pas."
    : texte;
};
// noté à chaque téléchargement d'un modèle de la table (menu : « servi le … ») ; sans droit d'écriture, rien
async function noterUsage(modele) {
  if (!modele || modele.source !== "table") return;
  try {
    await Donnees.ecrire([
      [
        "UpdateRecord",
        tableModeles(),
        modele.id,
        { Dernier_usage: Math.floor(Date.now() / 1000), Utilisations: (modele.utilisations || 0) + 1 },
      ],
    ]);
    modele.usage = Math.floor(Date.now() / 1000);
    modele.utilisations = (modele.utilisations || 0) + 1;
  } catch (_) {
    // usage non noté : sans conséquence
  }
}

// ---------- Dernières extractions (ce navigateur) ----------
// « 27/12 à 21:20 » : moment d'une extraction, à l'heure de Paris
function momentCourt(ms) {
  const p = Outils.dates.parties(ms),
    deux = (n) => String(n).padStart(2, "0");
  return `${deux(p.jour)}/${deux(p.mois)} à ${deux(p.heures)}:${deux(p.minutes)}`;
}
const lireRecentes = () => Outils.stockage.lireJSON(cleStockage("prisme-extractions-recentes"), []) || [];
function ajouterRecente(nom) {
  const signature = signatureDe(config, filtres);
  const recentes = lireRecentes().filter((recente) => signatureDe(recente.config, recente.filtres) !== signature);
  recentes.unshift({
    nom,
    quand: `le ${momentCourt(Date.now())}`,
    modele: courant,
    ...reglagesActuels(),
  });
  Outils.stockage.ecrireJSON(cleStockage("prisme-extractions-recentes"), recentes.slice(0, MAX_RECENTES));
}

// ---------- Noms ----------
const dateDuJour = () => Outils.dates.aujourdhui().split("-").reverse().join("-"); // 27-12-2026
/* nom de fichier : lettres sans accent, chiffres, espaces, « . _ - » (certains navigateurs refusent un nom accentué et
   enregistrent « download ») ; la date du jour ajoutée si le nom ne la porte pas */
function nomFichier(nom) {
  const avecDate = nom.includes(dateDuJour()) ? nom : `${nom} ${dateDuJour()}`;
  return avecDate
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^A-Za-z0-9 ._-]+/g, "-")
    .replace(/-{2,}/g, "-")
    .replace(/\s{2,}/g, " ")
    .trim()
    .slice(0, 120);
}
function nomPropose() {
  const morceaux = [];
  if (filtres.qualValeurs.length) morceaux.push(filtres.qualValeurs.slice(0, 3).join(", "));
  if (filtres.joursMin !== "") morceaux.push(`${filtres.joursMin} jour${filtres.joursMin > 1 ? "s" : ""} ou plus`);
  return `${morceaux.join(" - ") || "Extraction"} - ${dateDuJour()}`;
}

// ---------- Fenêtre : nommer, mettre à jour, télécharger ----------
/* mode : « libre » (réglages sans modèle), « modifie » (modèle modifié), « nouveau » (Enregistrer sous…) ;
   format : « xlsx » ou « csv » pour un téléchargement, absent pour un simple enregistrement */
function ouvrirFenetreModele(mode, format) {
  const modele = modeleCourant(),
    dialogue = $("dlgModele");
  const titre =
    mode === "modifie"
      ? "Vous avez modifié ce modèle"
      : mode === "nouveau"
        ? "Enregistrer sous…"
        : format
          ? "Nommer cette extraction ?"
          : "Enregistrer ces réglages";
  const intro =
    mode === "modifie"
      ? format
        ? "Que faire de ces changements avant de télécharger ?"
        : "Que faire de ces changements ?"
      : "En les nommant, vous et vos collègues retrouverez ces réglages dans le menu Extraction.";
  const nomInitial =
    mode === "nouveau" && modele
      ? `${modele.nom} (variante)`
      : mode === "modifie"
        ? `${modele.nom} (variante)`
        : nomPropose();
  dialogue.innerHTML = `<form method="dialog">
    <h2 id="dlgModeleTitre">${esc(titre)}</h2>
    <p>${esc(intro)}</p>
    ${
      mode === "modifie"
        ? `<div class="choix-enreg" role="radiogroup" aria-label="Que faire des changements">
      <label><input type="radio" name="choixEnreg" value="maj" checked /><span><b>Mettre à jour « ${esc(modele.nom)} »</b><small>${esc(resumeModele(modele))} · qui s'en sert aura ces réglages</small></span></label>
      <label><input type="radio" name="choixEnreg" value="nouveau" /><span><b>Enregistrer comme nouveau modèle</b><small>« ${esc(modele.nom)} » reste tel quel</small></span></label>
    </div>`
        : ""
    }
    <label class="champ-nom" id="zoneNomModele"${mode === "modifie" ? " hidden" : ""}>Nom de l'extraction
      <input type="text" id="nomModele" value="${esc(nomInitial)}" maxlength="120" />
      ${format ? `<small id="nomFichier"></small>` : ""}
    </label>
    ${mode === "modifie" && format ? `<small class="note" id="nomFichierMaj"></small>` : ""}
    <div class="bandeau alerte" id="erreurModele" hidden></div>
    <div class="actions">
      <button type="button" id="dlgSansEnreg">${format ? "Télécharger sans enregistrer" : "Annuler"}</button>
      <button type="button" class="principal" id="dlgEnreg"></button>
    </div>
    ${format ? '<p class="note">Sans enregistrement, ces réglages restent dans « Mes dernières extractions ».</p>' : ""}
  </form>`;
  const choix = () =>
    mode === "modifie" ? dialogue.querySelector('input[name="choixEnreg"]:checked').value : "nouveau";
  const nomSaisi = () => $("nomModele").value.trim();
  const majTextes = () => {
    const maj = choix() === "maj";
    $("zoneNomModele").hidden = maj;
    $("dlgEnreg").textContent = `${maj ? "Mettre à jour" : "Enregistrer"}${format ? " et télécharger" : ""}`;
    if (format) {
      const fichier = `${nomFichier(maj ? modele.nom : nomSaisi() || "Extraction")}.${format}`;
      if ($("nomFichier")) $("nomFichier").textContent = `Sert aussi de nom au fichier : ${fichier}`;
      if ($("nomFichierMaj")) $("nomFichierMaj").textContent = maj ? `Fichier : ${fichier}` : "";
    }
  };
  majTextes();
  dialogue.addEventListener("change", majTextes);
  $("nomModele").addEventListener("input", majTextes);
  const erreur = (texte) => {
    $("erreurModele").textContent = texte;
    $("erreurModele").hidden = !texte;
  };
  $("dlgSansEnreg").addEventListener("click", async () => {
    dialogue.close();
    if (format) await telechargerFichier(format, null);
  });
  $("dlgEnreg").addEventListener("click", async () => {
    const maj = choix() === "maj",
      nom = maj ? modele.nom : nomSaisi();
    if (!nom) {
      erreur("Donnez un nom à l'extraction.");
      $("nomModele").focus();
      return;
    }
    $("dlgEnreg").disabled = true;
    try {
      let texte;
      if (maj) {
        await mettreAJour(modele);
        texte = `Modèle « ${nom} » mis à jour.`;
      } else texte = `Modèle « ${nom} » enregistré ${await enregistrerNouveau(nom)}.`;
      dialogue.close();
      message(texte, "info");
      if (format) await telechargerFichier(format, modeleCourant());
    } catch (err) {
      erreur(`Enregistrement impossible : ${refus(err)}`);
      $("dlgEnreg").disabled = false;
    }
  });
  if (!dialogue.open) dialogue.showModal();
  (mode === "modifie" ? dialogue.querySelector('input[name="choixEnreg"]') : $("nomModele")).focus();
  if (mode !== "modifie") $("nomModele").select();
}

// ---------- Télécharger ----------
async function telechargerFichier(format, modele) {
  const nom = modele ? nomFichier(modele.nom) : null;
  if (format === "csv") exporterCSV(nom);
  else await exporterExcel(nom);
  ajouterRecente(modele ? modele.nom : `Extraction du ${momentCourt(Date.now())}`);
  await noterUsage(modele);
}
async function demanderTelechargement(format) {
  const modele = modeleCourant();
  if (modele && !estModifiee()) return telechargerFichier(format, modele);
  ouvrirFenetreModele(modele ? "modifie" : "libre", format);
}
$("btnExcel").addEventListener("click", () => demanderTelechargement("xlsx"));
$("btnCSV").addEventListener("click", () => demanderTelechargement("csv"));
$("btnEnregModele").addEventListener("click", async () => {
  const modele = modeleCourant();
  if (!modele) return ouvrirFenetreModele("libre");
  try {
    await mettreAJour(modele);
    message(`Modèle « ${modele.nom} » mis à jour.`, "info");
  } catch (erreur) {
    message(`Mise à jour impossible : ${refus(erreur)} « Enregistrer sous… » en fait un nouveau modèle.`);
  }
});
$("btnEnregSous").addEventListener("click", () => ouvrirFenetreModele("nouveau"));
