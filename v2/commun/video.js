/* =====================================================================
   Socle v2 — fabrication de vidéos (MP4) et d'images animées (GIF) à partir d'images dessinées dans le navigateur
   Sans bibliothèque ni service extérieur : le MP4 est encodé par le navigateur (WebCodecs, H.264) puis rangé dans un
   fichier MP4 classique (non fragmenté, lisible par PowerPoint) ; le GIF est encodé ici (palette, compression LZW).

   Définit : window.Video = { mp4(images), gif(images), mp4Possible() }
     images : [{ canvas, duree }] — canvas : image de même taille pour toutes ; duree : durée d'affichage en millisecondes.
     mp4 et gif rendent une promesse de Blob ; mp4 échoue (message en français) si le navigateur ne sait pas encoder.
   Utilise : rien d'autre que le navigateur (VideoEncoder, VideoFrame, canvas).
   ===================================================================== */
(function () {
  "use strict";

  // ------------------------------------------------------------------ MP4
  // Profils H.264 essayés dans l'ordre : « baseline » d'abord (pas d'images B, donc ordre d'affichage = ordre de lecture),
  // niveau 5.1 (grandes images) puis 4.0 et 3.1
  const CODECS_H264 = [
    "avc1.42e033",
    "avc1.42e028",
    "avc1.42e01f",
    "avc1.4d0033",
    "avc1.640033",
    "avc1.4d0028",
    "avc1.640028",
  ];
  // Débit : l'encodeur partage le débit entre les images d'une seconde. Une carte animée n'en montre que quelques-unes par
  // seconde : le débit est calculé pour ce rythme réel (sinon chaque image est trop compressée : flou, traces de l'image
  // précédente). Environ 1,2 bit par pixel et par image, ce qui garde nets les aplats, les traits et les chiffres.
  const BITS_PAR_PIXEL = 1.2,
    DEBIT_MAX = 40e6;

  async function choisirCodec(largeur, hauteur, images = 30) {
    if (typeof VideoEncoder === "undefined" || typeof VideoFrame === "undefined") return null;
    const bitrate = Math.round(Math.min(DEBIT_MAX, largeur * hauteur * BITS_PAR_PIXEL * images));
    for (const codec of CODECS_H264) {
      const config = {
        codec,
        width: largeur,
        height: hauteur,
        bitrate,
        bitrateMode: "variable",
        framerate: images,
        avc: { format: "avc" },
      };
      try {
        if ((await VideoEncoder.isConfigSupported(config)).supported) return config;
      } catch (_) {
        /* codec suivant */
      }
    }
    return null;
  }
  // image réduite à une largeur donnée (encodeur qui refuse la grande taille)
  function reduire(canvas, largeur) {
    const k = largeur / canvas.width,
      reduite = document.createElement("canvas");
    reduite.width = largeur;
    reduite.height = 2 * Math.round((canvas.height * k) / 2);
    const ctx = reduite.getContext("2d");
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(canvas, 0, 0, reduite.width, reduite.height);
    return reduite;
  }
  async function mp4Possible() {
    return !!(await choisirCodec(640, 480));
  }

  async function mp4(images) {
    if (!images.length) throw new Error("aucune image à enregistrer");
    if (images[0].canvas.width % 2 || images[0].canvas.height % 2)
      throw new Error("la largeur et la hauteur doivent être paires");
    const parSeconde = Math.max(1, Math.min(30, Math.round(1000 / Math.min(...images.map((source) => source.duree))))); // rythme réel
    let config = await choisirCodec(images[0].canvas.width, images[0].canvas.height, parSeconde);
    if (!config && images[0].canvas.width > 1280) {
      // grande taille refusée : 1 280 px de large
      images = images.map((source) => ({ ...source, canvas: reduire(source.canvas, 1280) }));
      config = await choisirCodec(images[0].canvas.width, images[0].canvas.height, parSeconde);
    }
    if (!config) throw new Error("ce navigateur ne sait pas produire de vidéo MP4 : utilisez Edge ou Chrome à jour");
    const largeur = config.width,
      hauteur = config.height;
    const echantillons = [];
    let description = null,
      erreur = null;
    const encodeur = new VideoEncoder({
      output: (morceau, meta) => {
        if (meta && meta.decoderConfig && meta.decoderConfig.description && !description) {
          const descriptionBrute = meta.decoderConfig.description;
          description = new Uint8Array(
            descriptionBrute.buffer
              ? descriptionBrute.buffer.slice(
                  descriptionBrute.byteOffset,
                  descriptionBrute.byteOffset + descriptionBrute.byteLength,
                )
              : descriptionBrute,
          );
        }
        const donnees = new Uint8Array(morceau.byteLength);
        morceau.copyTo(donnees);
        echantillons.push({ donnees, cle: morceau.type === "key", debut: morceau.timestamp });
      },
      error: (erreurEncodeur) => {
        erreur = erreurEncodeur;
      },
    });
    encodeur.configure(config);
    let positionMs = 0; // en millisecondes
    images.forEach((source, i) => {
      const image = new VideoFrame(source.canvas, { timestamp: positionMs * 1000, duration: source.duree * 1000 }); // microsecondes
      encodeur.encode(image, { keyFrame: i % 10 === 0 });
      image.close();
      positionMs += source.duree;
    });
    await encodeur.flush();
    encodeur.close();
    if (erreur) throw erreur;
    if (!description) throw new Error("l'encodeur n'a pas fourni sa configuration (avcC)");
    if (echantillons.length !== images.length)
      throw new Error(`${echantillons.length} images encodées sur ${images.length}`);
    // durée de chaque échantillon : celle de l'image (pas d'images B : l'ordre de sortie est celui des images)
    echantillons.forEach((echantillon, i) => {
      echantillon.duree = images[i].duree;
    });
    return new Blob([ecrireMp4(echantillons, description, largeur, hauteur)], { type: "video/mp4" });
  }

  // Fichier MP4 : ftyp, moov (avant les données, pour une lecture immédiate), mdat. Échelle de temps : la milliseconde.
  function ecrireMp4(echantillons, avcC, largeur, hauteur) {
    const u32 = (nombre) => [(nombre >>> 24) & 255, (nombre >>> 16) & 255, (nombre >>> 8) & 255, nombre & 255];
    const u16 = (nombre) => [(nombre >>> 8) & 255, nombre & 255];
    const txt = (texte) => [...texte].map((caractere) => caractere.charCodeAt(0));
    const boite = (type, ...contenus) => {
      const corps = contenus.flatMap((contenu) => (contenu instanceof Uint8Array ? [...contenu] : contenu));
      return [...u32(8 + corps.length), ...txt(type), ...corps];
    };
    const pleine = (type, version, drapeaux, ...contenus) =>
      boite(type, [version, ...u32(drapeaux).slice(1)], ...contenus);
    const MATRICE = [0x10000, 0, 0, 0, 0x10000, 0, 0, 0, 0x40000000].flatMap(u32);
    const duree = echantillons.reduce((total, echantillon) => total + echantillon.duree, 0);
    const tailleDonnees = echantillons.reduce((total, echantillon) => total + echantillon.donnees.length, 0);

    const stts = []; // durées, regroupées quand elles se suivent
    echantillons.forEach((echantillon) => {
      const der = stts[stts.length - 1];
      if (der && der[1] === echantillon.duree) der[0]++;
      else stts.push([1, echantillon.duree]);
    });
    const cles = echantillons.map((echantillon, i) => (echantillon.cle ? i + 1 : 0)).filter(Boolean);

    const moov = (decalage) =>
      boite(
        "moov",
        pleine(
          "mvhd",
          0,
          0,
          u32(0),
          u32(0),
          u32(1000),
          u32(duree),
          u32(0x10000),
          u16(0x100),
          new Array(10).fill(0),
          MATRICE,
          new Array(24).fill(0),
          u32(2),
        ),
        boite(
          "trak",
          pleine(
            "tkhd",
            0,
            3,
            u32(0),
            u32(0),
            u32(1),
            u32(0),
            u32(duree),
            new Array(8).fill(0),
            u16(0),
            u16(0),
            u16(0),
            u16(0),
            MATRICE,
            u32(largeur * 65536),
            u32(hauteur * 65536),
          ),
          boite(
            "mdia",
            pleine("mdhd", 0, 0, u32(0), u32(0), u32(1000), u32(duree), u16(0x55c4), u16(0)),
            pleine("hdlr", 0, 0, u32(0), txt("vide"), new Array(12).fill(0), txt("VideoHandler"), [0]),
            boite(
              "minf",
              pleine("vmhd", 0, 1, u16(0), u16(0), u16(0), u16(0)),
              boite("dinf", pleine("dref", 0, 0, u32(1), pleine("url ", 0, 1))),
              boite(
                "stbl",
                pleine(
                  "stsd",
                  0,
                  0,
                  u32(1),
                  boite(
                    "avc1",
                    new Array(6).fill(0),
                    u16(1),
                    u16(0),
                    u16(0),
                    new Array(12).fill(0),
                    u16(largeur),
                    u16(hauteur),
                    u32(0x480000),
                    u32(0x480000),
                    u32(0),
                    u16(1),
                    new Array(32).fill(0),
                    u16(0x18),
                    u16(0xffff),
                    boite("avcC", avcC),
                  ),
                ),
                pleine(
                  "stts",
                  0,
                  0,
                  u32(stts.length),
                  stts.flatMap(([repetitions, dureeEchantillon]) => [...u32(repetitions), ...u32(dureeEchantillon)]),
                ),
                pleine("stss", 0, 0, u32(cles.length), cles.flatMap(u32)),
                pleine("stsc", 0, 0, u32(1), u32(1), u32(echantillons.length), u32(1)),
                pleine(
                  "stsz",
                  0,
                  0,
                  u32(0),
                  u32(echantillons.length),
                  echantillons.flatMap((echantillon) => u32(echantillon.donnees.length)),
                ),
                pleine("stco", 0, 0, u32(1), u32(decalage)),
              ),
            ),
          ),
        ),
      );
    const ftyp = boite("ftyp", txt("isom"), u32(0x200), txt("isom"), txt("iso2"), txt("avc1"), txt("mp41"));
    const tailleMoov = moov(0).length;
    const tete = new Uint8Array([
      ...ftyp,
      ...moov(ftyp.length + tailleMoov + 8),
      ...u32(8 + tailleDonnees),
      ...txt("mdat"),
    ]);
    const sortie = new Uint8Array(tete.length + tailleDonnees);
    sortie.set(tete, 0);
    let position = tete.length;
    echantillons.forEach((echantillon) => {
      sortie.set(echantillon.donnees, position);
      position += echantillon.donnees.length;
    });
    return sortie;
  }

  // ------------------------------------------------------------------ GIF
  // Palette commune à toutes les images : les couleurs les plus fréquentes (aplats des cartes, textes), complétées par
  // un cube de 4 × 4 × 4 couleurs pour les bords lissés ; chaque pixel prend la couleur la plus proche.
  function palette(pixelsParImage) {
    const compte = new Map();
    pixelsParImage.forEach((pixels) => {
      for (let i = 0; i < pixels.length; i += 4 * 3) {
        const couleur = (pixels[i] << 16) | (pixels[i + 1] << 8) | pixels[i + 2];
        compte.set(couleur, (compte.get(couleur) || 0) + 1);
      }
    });
    const frequentes = [...compte.entries()]
      .sort((entreeA, entreeB) => entreeB[1] - entreeA[1])
      .slice(0, 192)
      .map((entree) => entree[0]);
    const pal = [...frequentes];
    for (let rouge = 0; rouge < 4 && pal.length < 256; rouge++)
      for (let vert = 0; vert < 4 && pal.length < 256; vert++)
        for (let bleu = 0; bleu < 4 && pal.length < 256; bleu++) {
          const couleur = ((rouge * 85) << 16) | ((vert * 85) << 8) | (bleu * 85);
          if (!pal.includes(couleur)) pal.push(couleur);
        }
    while (pal.length < 256) pal.push(0);
    return pal;
  }
  function indexeur(pal) {
    const cache = new Map(),
      rouges = pal.map((couleur) => (couleur >> 16) & 255),
      verts = pal.map((couleur) => (couleur >> 8) & 255),
      bleus = pal.map((couleur) => couleur & 255);
    return (rouge, vert, bleu) => {
      const couleur = (rouge << 16) | (vert << 8) | bleu;
      let k = cache.get(couleur);
      if (k === undefined) {
        let meilleur = Infinity;
        k = 0;
        for (let j = 0; j < 256; j++) {
          const distance = (rouges[j] - rouge) ** 2 * 3 + (verts[j] - vert) ** 2 * 4 + (bleus[j] - bleu) ** 2 * 2;
          if (distance < meilleur) {
            meilleur = distance;
            k = j;
          }
        }
        cache.set(couleur, k);
      }
      return k;
    };
  }
  // Compression LZW du GIF (codes de 9 à 12 bits, taille minimale 8), écrite en sous-blocs de 255 octets
  function lzw(indices, sortie) {
    const MIN = 8,
      CLEAR = 256,
      FIN = 257;
    const table = new Int32Array(4096 * 256),
      marque = new Int32Array(4096 * 256);
    let generation = 1,
      suivant = FIN + 1,
      taille = MIN + 1,
      accu = 0,
      nbits = 0;
    const octets = [];
    const ecrire = (code) => {
      accu |= code << nbits;
      nbits += taille;
      while (nbits >= 8) {
        octets.push(accu & 255);
        accu >>>= 8;
        nbits -= 8;
      }
    };
    ecrire(CLEAR);
    let prefixe = indices[0];
    for (let i = 1; i < indices.length; i++) {
      const k = indices[i],
        cle = prefixe * 256 + k;
      if (marque[cle] === generation) {
        prefixe = table[cle];
        continue;
      }
      ecrire(prefixe);
      if (suivant < 4096) {
        table[cle] = suivant;
        marque[cle] = generation;
        if (suivant === 1 << taille && taille < 12) taille++; // le code suivant ne tient plus : un bit de plus
        suivant++;
      } else {
        ecrire(CLEAR);
        generation++;
        suivant = FIN + 1;
        taille = MIN + 1;
      }
      prefixe = k;
    }
    ecrire(prefixe);
    ecrire(FIN);
    if (nbits > 0) octets.push(accu & 255);
    sortie.push(MIN);
    for (let i = 0; i < octets.length; i += 255) {
      const longueur = Math.min(255, octets.length - i);
      sortie.push(longueur);
      for (let j = 0; j < longueur; j++) sortie.push(octets[i + j]);
    }
    sortie.push(0);
  }

  async function gif(images) {
    if (!images.length) throw new Error("aucune image à enregistrer");
    const largeur = images[0].canvas.width,
      hauteur = images[0].canvas.height;
    const pixels = images.map((source) => source.canvas.getContext("2d").getImageData(0, 0, largeur, hauteur).data);
    const pal = palette(pixels),
      indice = indexeur(pal);
    const sortie = [];
    const u16 = (nombre) => sortie.push(nombre & 255, (nombre >> 8) & 255);
    sortie.push(..."GIF89a".split("").map((caractere) => caractere.charCodeAt(0)));
    u16(largeur);
    u16(hauteur);
    sortie.push(0xf7, 0, 0); // palette globale de 256 couleurs
    pal.forEach((couleur) => sortie.push((couleur >> 16) & 255, (couleur >> 8) & 255, couleur & 255));
    sortie.push(0x21, 0xff, 11, ..."NETSCAPE2.0".split("").map((caractere) => caractere.charCodeAt(0)), 3, 1, 0, 0, 0); // boucle sans fin
    let avant = null;
    for (let numeroImage = 0; numeroImage < images.length; numeroImage++) {
      const pixelsImage = pixels[numeroImage],
        idx = new Uint8Array(largeur * hauteur);
      for (let i = 0, j = 0; i < idx.length; i++, j += 4)
        idx[i] = indice(pixelsImage[j], pixelsImage[j + 1], pixelsImage[j + 2]);
      // seul le rectangle qui change par rapport à l'image précédente est écrit
      let abscisseMin = 0,
        ordonneeMin = 0,
        abscisseMax = largeur - 1,
        ordonneeMax = hauteur - 1;
      if (avant) {
        abscisseMin = largeur;
        ordonneeMin = hauteur;
        abscisseMax = -1;
        ordonneeMax = -1;
        for (let ligne = 0; ligne < hauteur; ligne++)
          for (let colonne = 0; colonne < largeur; colonne++)
            if (idx[ligne * largeur + colonne] !== avant[ligne * largeur + colonne]) {
              if (colonne < abscisseMin) abscisseMin = colonne;
              if (colonne > abscisseMax) abscisseMax = colonne;
              if (ligne < ordonneeMin) ordonneeMin = ligne;
              if (ligne > ordonneeMax) ordonneeMax = ligne;
            }
        if (abscisseMax < 0) {
          abscisseMin = 0;
          ordonneeMin = 0;
          abscisseMax = 0;
          ordonneeMax = 0;
        } // image identique : un pixel suffit
      }
      const largeurPartie = abscisseMax - abscisseMin + 1,
        hauteurPartie = ordonneeMax - ordonneeMin + 1,
        partie = new Uint8Array(largeurPartie * hauteurPartie);
      for (let ligne = 0; ligne < hauteurPartie; ligne++)
        partie.set(
          idx.subarray(
            (ordonneeMin + ligne) * largeur + abscisseMin,
            (ordonneeMin + ligne) * largeur + abscisseMin + largeurPartie,
          ),
          ligne * largeurPartie,
        );
      const delai = Math.max(2, Math.round(images[numeroImage].duree / 10)); // centièmes de seconde
      sortie.push(0x21, 0xf9, 4, 0x04, delai & 255, delai >> 8, 0, 0); // image gardée sous la suivante
      sortie.push(0x2c);
      u16(abscisseMin);
      u16(ordonneeMin);
      u16(largeurPartie);
      u16(hauteurPartie);
      sortie.push(0);
      lzw(partie, sortie);
      avant = idx;
      if (numeroImage % 5 === 4) await new Promise((resoudre) => setTimeout(resoudre, 0)); // laisse la page respirer
    }
    sortie.push(0x3b);
    return new Blob([new Uint8Array(sortie)], { type: "image/gif" });
  }

  window.Video = { mp4, gif, mp4Possible };
})();
