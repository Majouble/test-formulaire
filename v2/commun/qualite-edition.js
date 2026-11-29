/* =====================================================================
   Socle v2 — « À vérifier » : modifier ou supprimer une saisie erronée
   ---------------------------------------------------------------------
   Commun à l'onglet « À vérifier » de l'administration et au widget « Référentiel des sites ».
   Pour un dossier en cause : ses saisies (première saisie, mises à jour), chacune modifiable sur place (toutes les colonnes
   de la table des réponses, sauf l'établissement — à changer par le rattachement —, le dossier, la date de saisie et les
   formules ; les réponses aux questions tableau restent en lecture : à corriger dans le formulaire) ou supprimable ;
   et la suppression du dossier entier. Chaque modification est enregistrée aussitôt (commun/fiche-etab.js) ; une
   suppression demande confirmation et emporte les lignes liées (sous-tables…) : QualiteMoteur.supprimer.
   API : QualiteEdition.html(esp, fiche) ; QualiteEdition.lier(racine, esp, fiche, { dire(texte, erreur), apres(message) }).
   ===================================================================== */
(function () {
  "use strict";
  const { esc } = Outils;
  const dateHeure = (horodatage) =>
    typeof horodatage === "number"
      ? Outils.dates.dateHeure(horodatage, { dateStyle: "short", timeStyle: "short" })
      : "date inconnue";
  const tri = (fiche) =>
    fiche.lignes
      .slice()
      .sort((saisieA, saisieB) => (saisieA.cree || 0) - (saisieB.cree || 0) || saisieA.id - saisieB.id);

  function html(esp, fiche) {
    const seulePremiere = (saisie) => saisie.id === fiche.id && fiche.lignes.length > 1;
    return `<div class="qe" data-dossier="${fiche.id}">
      <table class="qe-table"><thead><tr><th>Saisie</th><th>Qualification</th><th>Description</th><th></th></tr></thead><tbody>
      ${tri(fiche)
        .map(
          (
            saisie,
          ) => `<tr data-v="${saisie.id}"><td>${saisie.id === fiche.id ? "Première saisie" : "Mise à jour"} <span class="aide">n° ${saisie.id}</span><br><span class="aide">${esc(dateHeure(saisie.cree))}${saisie.auteur ? ` · ${esc(saisie.auteur)}` : ""}${saisie === fiche.derniere ? " · dernière version" : ""}</span></td>
        <td>${esc(saisie.qualif || "—")}</td><td>${esc((saisie.desc || "").slice(0, 120))}${(saisie.desc || "").length > 120 ? "…" : ""}</td>
        <td class="qe-actions"><button type="button" class="secondaire petit" data-qe="modifier" aria-expanded="false">Modifier</button>
          <button type="button" class="secondaire petit qe-danger" data-qe="supprimer"${seulePremiere(saisie) ? ` disabled title="La première saisie porte le numéro du dossier : supprimez une mise à jour, ou le dossier entier"` : ""}>Supprimer</button></td></tr>
        <tr class="qe-editeur" data-pour="${saisie.id}" hidden><td colspan="4"></td></tr>`,
        )
        .join("")}
      </tbody></table>
      <div class="qe-pied"><button type="button" class="secondaire petit qe-danger" data-qe="supprimer-dossier">Supprimer le dossier n° ${fiche.id}${fiche.lignes.length > 1 ? ` (${fiche.lignes.length} saisies)` : ""}</button>
        <span class="aide">Suppression définitive (récupérable seulement par l'historique du document Grist).</span></div></div>`;
  }

  function lier(racine, esp, fiche, opts = {}) {
    const dire = opts.dire || (() => {}),
      apres = opts.apres || (() => {});
    const colonnes = esp.colonnes,
      colonnesReponses = colonnes.rr || {},
      col = (identifiant) => colonnesReponses[identifiant] && colonnesReponses[identifiant].col,
      rep = esp.espace.reponses;
    const exclure = [col("Dossier"), col("Derniere_version"), colonnes.etab].filter(Boolean),
      cree = col("Cree_le");
    // date de saisie ; réponses aux questions tableau (JSON dans une ligne au moins de la colonne) : à corriger dans le formulaire
    const json = (valeur) => typeof valeur === "string" && /^\s*\[\s*\{/.test(valeur);
    const lectureSeule = (identifiantColonne, valeur, editeur) =>
      identifiantColonne === cree || json(valeur) || !!(editeur && (editeur.t[identifiantColonne] || []).some(json));
    const modifiees = new Set();
    const libelle = (saisie) =>
      `${saisie.id === fiche.id ? "la première saisie" : "la mise à jour"} n° ${saisie.id} du ${dateHeure(saisie.cree)}`;
    racine.querySelectorAll('[data-qe="modifier"]').forEach((bouton) =>
      bouton.addEventListener("click", async () => {
        const id = +bouton.closest("tr").dataset.v,
          ligneEditeur = racine.querySelector(`.qe-editeur[data-pour="${id}"]`),
          cell = ligneEditeur.firstElementChild;
        if (!ligneEditeur.hidden) {
          ligneEditeur.hidden = true;
          bouton.setAttribute("aria-expanded", "false");
          if (modifiees.has(id)) {
            modifiees.delete(id);
            apres(`Saisie n° ${id} modifiée.`);
          }
          return;
        }
        ligneEditeur.hidden = false;
        bouton.setAttribute("aria-expanded", "true");
        cell.innerHTML = `<p class="aide">Lecture de la saisie…</p>`;
        try {
          const editeur = await window.FicheEtab.charger(await Socle.lireMeta(), rep, {
            exclure,
            lectureSeule,
            ordre: "table",
            sansAjout: true,
          });
          const prefixe = `qe${id}-`;
          cell.innerHTML = `<p class="aide">Chaque champ est enregistré dès qu'il change. L'établissement se change par le rattachement du dossier (widget « Référentiel des sites », vue « À vérifier ») ; les tableaux (sites…), dans le formulaire.</p>
          ${window.FicheEtab.html(editeur, id, prefixe)}<div class="outils"><button type="button" class="primaire petit" data-qe="terminer">Terminer</button></div>`;
          window.FicheEtab.lier(cell, editeur, id, { prefixe: prefixe, dire, apresModif: () => modifiees.add(id) });
          cell.querySelector('[data-qe="terminer"]').addEventListener("click", () => bouton.click());
        } catch (erreur) {
          cell.innerHTML = `<p class="statut err">Saisie illisible : ${esc(erreur.message || erreur)}</p>`;
        }
      }),
    );
    const supprimer = async (versionId, question) => {
      if (!confirm(question)) return;
      try {
        const resultat = await window.QualiteMoteur.supprimer(esp, fiche, versionId);
        apres(
          `${resultat.entier ? `Dossier n° ${fiche.id} supprimé (${resultat.versions} saisie(s))` : `Saisie n° ${versionId} supprimée`}${resultat.liees.length ? `, avec ${resultat.liees.join(", ")}` : ""}.`,
        );
      } catch (erreur) {
        dire(`Suppression impossible : ${erreur.message || erreur}.`, true);
      }
    };
    racine.querySelectorAll('[data-qe="supprimer"]').forEach((bouton) =>
      bouton.addEventListener("click", () => {
        const saisie = fiche.lignes.find((candidate) => candidate.id === +bouton.closest("tr").dataset.v);
        if (!saisie) return;
        supprimer(
          saisie.id,
          fiche.lignes.length === 1
            ? `Supprimer le dossier n° ${fiche.id} (sa seule saisie, ${dateHeure(saisie.cree)}) ?\n\nLes lignes liées (sites, tableaux…) sont supprimées avec lui.`
            : `Supprimer ${libelle(saisie)} ?\n\nLe dossier garde ses autres saisies${saisie === fiche.derniere ? " ; la saisie précédente redevient la dernière version" : ""}. Les lignes liées à cette saisie (sites, tableaux…) sont supprimées avec elle.`,
        );
      }),
    );
    const boutonDossier = racine.querySelector('[data-qe="supprimer-dossier"]');
    if (boutonDossier)
      boutonDossier.addEventListener("click", () =>
        supprimer(
          null,
          `Supprimer tout le dossier n° ${fiche.id} (${fiche.lignes.length} saisie(s)) ?\n\nToutes ses saisies et les lignes liées (sites, tableaux…) sont supprimées. À réserver à une saisie erronée ou en double.`,
        ),
      );
  }
  window.QualiteEdition = { html, lier };
})();
