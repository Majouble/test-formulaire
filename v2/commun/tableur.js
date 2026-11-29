/* =====================================================================
   Lecture des fichiers de données dans le navigateur, sans script sur le poste (window.Tableur)
   ---------------------------------------------------------------------
   - lireClasseur(fichier) : classeur Excel (.xlsx = zip de XML, lu avec JSZip) → { noms, lire(nom), lireUne(noms) } ;
     lire(nom) rend { entetes, lignes } (une ligne = objet en-tête → valeur ; nombres, textes, booléens tels quels) ;
   - lireTexte(fichier) : fichier CSV ou texte tabulé (séparateur « ; », tabulation ou « , » deviné sur la ligne
     d'en-tête ; UTF-8, à défaut Windows-1252 comme les exports d'Excel) → même forme, une seule feuille ;
   - lireFichier(fichier) : l'un ou l'autre selon l'extension ;
   - jourDe(valeur) : jour civil « AAAA-MM-JJ » d'une date de tableur (numéro de série Excel, « JJ/MM/AAAA »,
     « AAAA-MM-JJ », avec ou sans heure), ou "" si illisible.
   ===================================================================== */
(function () {
  "use strict";
  const vide = (valeur) => valeur == null || (typeof valeur === "string" && !valeur.trim());

  /* ---------- Classeur Excel ---------- */
  let chargementZip = null;
  function chargerJSZip() {
    if (window.JSZip) return Promise.resolve(window.JSZip);
    if (!chargementZip)
      chargementZip = new Promise((res, rej) => {
        const balise = document.createElement("script");
        balise.src = "../vendor/jszip/jszip.min.js"; // copie locale (vendor/), comme les autres bibliothèques
        balise.onload = () => (window.JSZip ? res(window.JSZip) : rej(new Error("bibliothèque absente")));
        balise.onerror = () => {
          chargementZip = null;
          rej(new Error("impossible de charger la bibliothèque de lecture des classeurs (réseau bloqué ?)"));
        };
        document.head.appendChild(balise);
      });
    return chargementZip;
  }
  const colonneLettres = (reference) => {
    let numero = 0;
    for (const caractere of String(reference).replace(/\d+$/, ""))
      numero = numero * 26 + (caractere.charCodeAt(0) - 64);
    return numero - 1;
  };
  // Lignes brutes (tableaux) → { entetes, lignes } : la première ligne donne les en-têtes, les lignes vides sont écartées
  function enObjets(lignes) {
    const entetes = (lignes[0] || []).map((entete) => String(entete ?? "").trim());
    const objets = lignes
      .slice(1)
      .filter((ligne) => ligne.some((valeur) => !vide(valeur)))
      .map((ligne) =>
        Object.fromEntries(entetes.map((entete, i) => [entete, ligne[i] ?? null]).filter(([entete]) => entete)),
      );
    return { entetes: entetes.filter(Boolean), lignes: objets };
  }
  async function lireClasseur(fichier) {
    const JSZip = await chargerJSZip();
    let zip;
    try {
      zip = await JSZip.loadAsync(await fichier.arrayBuffer());
    } catch (_) {
      throw new Error("Ce fichier n'est pas un classeur Excel (.xlsx).");
    }
    const xml = async (chemin) => {
      const entree = zip.file(chemin.replace(/^\//, ""));
      return entree ? new DOMParser().parseFromString(await entree.async("string"), "application/xml") : null;
    };
    const xmlClasseur = await xml("xl/workbook.xml"),
      rels = await xml("xl/_rels/workbook.xml.rels");
    if (!xmlClasseur || !rels) throw new Error("Ce fichier n'est pas un classeur Excel (.xlsx).");
    const cibles = {};
    [...rels.getElementsByTagName("Relationship")].forEach((relation) => {
      cibles[relation.getAttribute("Id")] = relation.getAttribute("Target");
    });
    const partages = [],
      xmlChaines = await xml("xl/sharedStrings.xml");
    if (xmlChaines)
      [...xmlChaines.getElementsByTagName("si")].forEach((chaine) =>
        partages.push(
          [...chaine.childNodes]
            .filter((noeud) => noeud.nodeName === "t" || noeud.nodeName === "r")
            .map((noeud) =>
              noeud.nodeName === "t"
                ? noeud.textContent
                : [...noeud.getElementsByTagName("t")].map((balise) => balise.textContent).join(""),
            )
            .join(""),
        ),
      );
    const feuilles = {};
    [...xmlClasseur.getElementsByTagName("sheet")].forEach((feuille) => {
      const rid =
          feuille.getAttribute("r:id") || [...feuille.attributes].find((attribut) => /:id$/.test(attribut.name)).value,
        cible = cibles[rid] || "";
      feuilles[feuille.getAttribute("name")] = cible.startsWith("/")
        ? cible.slice(1)
        : `xl/${cible.replace(/^\.\//, "")}`;
    });
    const lues = {};
    async function lire(nom) {
      if (lues[nom]) return lues[nom];
      if (!feuilles[nom]) return null;
      const doc = await xml(feuilles[nom]);
      if (!doc) return null;
      const lignes = [];
      for (const row of doc.getElementsByTagName("row")) {
        const ligne = [];
        for (const cellule of row.getElementsByTagName("c")) {
          const type = cellule.getAttribute("t"),
            noeudValeur = cellule.getElementsByTagName("v")[0],
            brut = noeudValeur ? noeudValeur.textContent : null;
          let val = null;
          if (type === "s") val = brut == null ? null : partages[+brut];
          else if (type === "inlineStr")
            val = [...cellule.getElementsByTagName("t")].map((balise) => balise.textContent).join("");
          else if (type === "b") val = brut === "1";
          else if (type === "str" || type === "e") val = brut;
          else val = brut == null || brut === "" ? null : Number(brut);
          ligne[colonneLettres(cellule.getAttribute("r"))] = val;
        }
        lignes.push(ligne);
      }
      return (lues[nom] = enObjets(lignes));
    }
    const lireUne = async (noms) => {
      for (const nomFeuille of noms) {
        const contenu = await lire(nomFeuille);
        if (contenu) return { ...contenu, nom: nomFeuille };
      }
      return null;
    };
    return { noms: Object.keys(feuilles), lire, lireUne };
  }

  /* ---------- CSV et texte tabulé ---------- */
  // Découpe un texte délimité (guillemets doublés, retours à la ligne dans une cellule entre guillemets)
  function decouper(texte, sep) {
    const lignes = [];
    let ligneCourante = [],
      cell = "",
      guill = false;
    for (let i = 0; i < texte.length; i++) {
      const caractere = texte[i];
      if (guill) {
        if (caractere === '"') {
          if (texte[i + 1] === '"') {
            cell += '"';
            i++;
          } else guill = false;
        } else cell += caractere;
      } else if (caractere === '"' && cell === "") guill = true;
      else if (caractere === sep) {
        ligneCourante.push(cell);
        cell = "";
      } else if (caractere === "\n" || caractere === "\r") {
        if (caractere === "\r" && texte[i + 1] === "\n") i++;
        ligneCourante.push(cell);
        lignes.push(ligneCourante);
        ligneCourante = [];
        cell = "";
      } else cell += caractere;
    }
    if (cell !== "" || ligneCourante.length) {
      ligneCourante.push(cell);
      lignes.push(ligneCourante);
    }
    return lignes.map((ligne) => ligne.map((valeur) => valeur.trim()));
  }
  function lireDelimite(texte) {
    texte = String(texte || "").replace(/^\uFEFF/, "");
    const entete = texte.split(/\r?\n/, 1)[0] || "";
    const sep = ["\t", ";", ","]
      .map((candidat) => [candidat, entete.split(candidat).length])
      .sort((gauche, droite) => droite[1] - gauche[1])[0][0];
    return { ...enObjets(decouper(texte, sep)), separateur: sep };
  }
  async function lireTexte(fichier) {
    const brut = await fichier.arrayBuffer();
    let texte = new TextDecoder("utf-8").decode(brut);
    if (texte.includes("�")) texte = new TextDecoder("windows-1252").decode(brut); // export Excel « CSV (séparateur : point-virgule) »
    const contenu = lireDelimite(texte),
      nom = "Feuille 1";
    return {
      noms: [nom],
      lire: async (nomFeuille) => (nomFeuille === nom ? contenu : null),
      lireUne: async () => ({ ...contenu, nom }),
    };
  }
  const lireFichier = (fichier) => (/\.xlsx$/i.test(fichier.name || "") ? lireClasseur(fichier) : lireTexte(fichier));

  /* ---------- Dates ---------- */
  const deux = (nombre) => String(nombre).padStart(2, "0");
  function jourDe(valeur) {
    if (valeur == null || valeur === "") return "";
    if (typeof valeur === "number" && isFinite(valeur)) {
      if (valeur > 20000 && valeur < 80000) {
        // numéro de série Excel (jours depuis le 30/12/1899)
        const dateSerie = new Date(Math.round((Math.floor(valeur) - 25569) * 86400) * 1000);
        return `${dateSerie.getUTCFullYear()}-${deux(dateSerie.getUTCMonth() + 1)}-${deux(dateSerie.getUTCDate())}`;
      }
      return "";
    }
    const texte = String(valeur).trim();
    let correspondance = /^(\d{4})-(\d{1,2})-(\d{1,2})/.exec(texte),
      annee,
      mois,
      j;
    if (correspondance) [annee, mois, j] = [+correspondance[1], +correspondance[2], +correspondance[3]];
    else if ((correspondance = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2}|\d{4})\b/.exec(texte)))
      [j, mois, annee] = [
        +correspondance[1],
        +correspondance[2],
        correspondance[3].length === 2 ? 2000 + +correspondance[3] : +correspondance[3],
      ];
    else if (/^\d+(\.\d+)?$/.test(texte)) return jourDe(Number(texte));
    else return "";
    const date = new Date(Date.UTC(annee, mois - 1, j));
    if (date.getUTCFullYear() !== annee || date.getUTCMonth() !== mois - 1 || date.getUTCDate() !== j) return ""; // 31/02, 13e mois…
    return `${annee}-${deux(mois)}-${deux(j)}`;
  }

  window.Tableur = { lireClasseur, lireTexte, lireDelimite, lireFichier, jourDe };
})();
