/* =====================================================================
   PRISME — lecture des pièces jointes
   ---------------------------------------------------------------------
   Grist range les pièces jointes dans le document ; on les lit par son API (/attachments/<numéro>/download) avec le
   jeton du widget, puis on les affiche depuis la mémoire du navigateur (adresse blob:) : le jeton n'apparaît jamais
   dans la page. Grist ne sert une pièce qu'à qui peut lire une cellule qui la cite : chacun ne voit que les pièces des
   signalements de son périmètre.
   Sécurité : une pièce n'est affichée par le navigateur (onglet, visionneuse) que si son type ne peut pas exécuter de
   script (photos JPEG, PNG, GIF, WebP, AVIF, BMP ; PDF ; texte brut). Un SVG ou une page HTML ouverts depuis une adresse
   blob: s'exécuteraient avec l'origine du widget, donc avec les droits de l'agent qui les ouvre : ils sont téléchargés,
   jamais affichés, et refusés à l'envoi.
   Chargé par la saisie (composants/pieces-jointes.js) et par la galerie (pieces-jointes/), après commun/outils.js.

   Définit (window.PiecesJointes) :
     lecteur({ parametres })   lecteur de pièces ; parametres() → texte ajouté à l'adresse de téléchargement (« &Etab_=… »)
       .jeton()                jeton d'accès du widget (gardé une minute) : { token, baseUrl }
       .contenu(numero)        Promise<{ url (blob:), blob, type, nom, taille }>, gardée en mémoire
       .pret(numero)           contenu déjà lu, ou undefined
       .oublier(numero)        libère le contenu gardé
       .vignette(numero, cote) Promise<adresse blob: d'une vignette JPEG de « cote » px au plus> (photos)
       .ouvrir(numero, nom, presumeeAffichable)  onglet si le type est sûr, sinon téléchargement
       .telecharger(numero, nom)
     parametresDuLien(lien)    « &X_=… » repris de l'adresse d'un lien Grist (clés de lien), sauf aclAs…
     typeSur(type)             vrai si le navigateur peut afficher ce type sans exécuter de script
     estPhoto(nom, type)       photo à montrer en vignette (jamais un SVG)
     refusee(fichier)          motif de refus d'un fichier à l'envoi (SVG, HTML…), ou ""
     taille(octets)            « 12 Ko », « 1,4 Mo »
     numeros(valeurCellule)    numéros des pièces d'une cellule Pièces jointes (["L", 1, 2] ou [1, 2])
   Utilise : grist (API des widgets).
   ===================================================================== */
(function () {
  "use strict";

  const TYPE_SUR = /^(image\/(jpeg|png|gif|webp|avif|bmp)|application\/pdf|text\/plain)\s*(;|$)/i;
  const typeSur = (type) => TYPE_SUR.test(String(type || ""));
  const EXT_PHOTO = /\.(jpe?g|png|gif|webp|avif|bmp|heic|heif)$/i;
  const estPhoto = (nom, type) =>
    type ? /^image\//i.test(type) && !/svg/i.test(type) : EXT_PHOTO.test(String(nom || ""));
  const REFUS = /\.(svgz?|html?|xhtml|xht|mht|mhtml|xml|js|mjs)$/i;
  function refusee(fichier) {
    const nom = String((fichier && fichier.name) || ""),
      type = String((fichier && fichier.type) || "");
    return REFUS.test(nom) || /svg|html|xml|javascript/i.test(type)
      ? "type de fichier refusé (SVG, HTML ou XML : ils peuvent contenir du code)"
      : "";
  }
  const taille = (octets) =>
    octets == null || octets === ""
      ? ""
      : octets < 1048576
        ? `${Math.max(1, Math.round(octets / 1024))} Ko`
        : `${(octets / 1048576).toLocaleString("fr-FR", { maximumFractionDigits: 1 })} Mo`;
  const numeros = (valeur) =>
    Array.isArray(valeur) ? valeur.slice(valeur[0] === "L" ? 1 : 0).filter((n) => typeof n === "number") : [];
  const parametresDuLien = (lien) =>
    [...String(lien || "").matchAll(/[?&]([A-Za-z][A-Za-z0-9_]*_)=([^&#\s"'<>]+)/g)]
      .filter((parametre) => !/^aclAs/i.test(parametre[1]))
      .map((parametre) => `&${parametre[1]}=${parametre[2]}`)
      .join("");

  function cliquerTelechargement(url, nom) {
    const lien = document.createElement("a");
    lien.href = url;
    lien.download = nom || "piece-jointe";
    lien.rel = "noopener";
    document.body.appendChild(lien);
    lien.click();
    lien.remove();
  }
  function fermer(fenetre) {
    try {
      if (fenetre) fenetre.close();
    } catch (_) {
      /* déjà fermée */
    }
  }

  function lecteur(options = {}) {
    const parametres = options.parametres || (() => "");
    let jetonGarde = null;
    const contenus = new Map(), // numéro → Promise<pièce>
      prets = new Map(), // numéro → pièce déjà lue
      vignettes = new Map(); // numéro → Promise<adresse>

    // Jamais en lecture seule : Grist traiterait un propriétaire comme simple lecteur, que les règles d'accès privent
    // des signalements (« Cannot access attachment »).
    async function jeton() {
      if (!grist.docApi.getAccessToken) throw new Error("pièces jointes indisponibles ici");
      if (jetonGarde && Date.now() - jetonGarde.le < 60000) return jetonGarde;
      const jetonAcces = await grist.docApi.getAccessToken({ readOnly: false });
      jetonGarde = { ...jetonAcces, le: Date.now() };
      return jetonAcces;
    }
    async function lire(numero) {
      const jetonAcces = await jeton(),
        complement = parametres();
      const reponse = await fetch(
        `${jetonAcces.baseUrl}/attachments/${numero}/download?auth=${encodeURIComponent(jetonAcces.token)}${complement}`,
      );
      if (!reponse.ok) {
        let detail = "";
        try {
          detail = (await reponse.json()).error || "";
        } catch (_) {
          /* corps illisible */
        }
        throw new Error(
          reponse.status === 403 ? "accès refusé par Grist" : `${reponse.status}${detail ? ` : ${detail}` : ""}`,
        );
      }
      const blob = await reponse.blob();
      // nom d'origine (en-tête de Grist) : utile quand _grist_Attachments est fermée (liens)
      let nom = "";
      try {
        const disposition = reponse.headers.get("content-disposition") || "";
        const trouve = /filename\*=UTF-8''([^;]+)/i.exec(disposition) || /filename="?([^";]+)"?/i.exec(disposition);
        nom = trouve ? decodeURIComponent(trouve[1]) : "";
      } catch (_) {
        nom = "";
      }
      const piece = { url: URL.createObjectURL(blob), blob, type: blob.type || "", nom, taille: blob.size };
      prets.set(numero, piece);
      return piece;
    }
    function contenu(numero) {
      if (!contenus.has(numero))
        contenus.set(
          numero,
          lire(numero).catch((erreur) => {
            contenus.delete(numero);
            throw erreur;
          }),
        );
      return contenus.get(numero);
    }
    function oublier(numero) {
      const piece = prets.get(numero);
      if (piece) URL.revokeObjectURL(piece.url);
      prets.delete(numero);
      contenus.delete(numero);
    }
    // vignette : photo réduite (sur le grand côté), pour ne pas garder en mémoire des centaines de photos entières
    function vignette(numero, cote = 320) {
      if (!vignettes.has(numero))
        vignettes.set(
          numero,
          (async () => {
            const piece = await contenu(numero);
            if (!/^image\//i.test(piece.type) || !typeSur(piece.type)) throw new Error("pas une photo affichable");
            const blob = piece.blob;
            try {
              const image = await createImageBitmap(blob, { imageOrientation: "from-image" }),
                rapport = Math.min(1, cote / Math.max(image.width, image.height));
              const canevas = document.createElement("canvas");
              canevas.width = Math.max(1, Math.round(image.width * rapport));
              canevas.height = Math.max(1, Math.round(image.height * rapport));
              canevas.getContext("2d").drawImage(image, 0, 0, canevas.width, canevas.height);
              const reduite = await new Promise((resoudre) => canevas.toBlob(resoudre, "image/jpeg", 0.8));
              if (!reduite) throw new Error("réduction impossible");
              return URL.createObjectURL(reduite);
            } catch (_) {
              return URL.createObjectURL(blob); // réduction impossible : la photo entière sert de vignette
            }
          })().catch((erreur) => {
            vignettes.delete(numero);
            throw erreur;
          }),
        );
      return vignettes.get(numero);
    }
    async function telecharger(numero, nom) {
      const piece = await contenu(numero);
      cliquerTelechargement(piece.url, nom || piece.nom || `piece-${numero}`);
    }
    // Ouvre dans un onglet un contenu sûr ; sinon le télécharge. L'onglet est ouvert tout de suite quand la pièce n'est
    // pas encore lue (sinon le navigateur le bloque après l'attente), puis refermé si le type se révèle non affichable.
    async function ouvrir(numero, nom, presumeeAffichable = true) {
      const deja = prets.get(numero);
      if (deja && typeSur(deja.type)) {
        const ouverte = window.open(deja.url, "_blank");
        if (ouverte) {
          try {
            ouverte.opener = null;
          } catch (_) {
            /* sans effet */
          }
          return;
        }
      }
      let fenetre = null;
      if (!deja && presumeeAffichable) {
        try {
          fenetre = window.open("", "_blank");
          if (fenetre) fenetre.opener = null;
        } catch (_) {
          fenetre = null;
        }
      }
      try {
        const piece = await contenu(numero);
        if (fenetre && typeSur(piece.type)) {
          fenetre.location.href = piece.url;
          return;
        }
        fermer(fenetre);
        cliquerTelechargement(piece.url, nom || piece.nom || `piece-${numero}`);
      } catch (erreur) {
        fermer(fenetre);
        throw erreur;
      }
    }
    return { jeton, contenu, pret: (numero) => prets.get(numero), oublier, vignette, ouvrir, telecharger };
  }

  window.PiecesJointes = { lecteur, parametresDuLien, typeSur, estPhoto, refusee, taille, numeros };
})();
