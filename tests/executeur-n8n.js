// Exécuteur de workflows n8n pour les essais : rejoue un relais (v2/secours/relais-n8n.json, v2/veille/relais-vigilance-n8n.json)
// comme n8n 1.x, sans installer n8n. Ordre d'exécution « v1 » : une branche entière après l'autre, sortie 0 d'abord.
// Nœuds pris en charge, avec les seuls réglages que les relais utilisent :
// - déclencheurs (webhook, scheduleTrigger, manualTrigger) : point de départ, éléments fournis par l'essai ;
// - code : une exécution pour tous les éléments ($input, $('Nœud'), Buffer) ;
// - httpRequest : identifiant « Header Auth » (en-tête ajouté), en-têtes, corps JSON, réponse complète, neverError,
//   onError « continueRegularOutput » (élément { error } au lieu d'un arrêt) ;
// - matrix (message, création : PUT /_matrix/client/r0/rooms/<salon>/send/m.room.message/<n°>, identifiant « Matrix API ») ;
// - if (version 1, conditions booléennes) ; compression (gzip) ; respondToWebhook (texte ou fichier).
// Les identifiants sont fournis par l'essai, par nom : « Header Auth » { name: "<en-tête>", value: "<valeur>" },
// « Matrix API » { homeserverUrl, accessToken }.
// Comportement comparé à un vrai n8n 1.123 : même réponse du relais du mode secours, mêmes appels du relais de veille.
const zlib = require("zlib");

const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;

// requête par défaut : fetch, corps lu en JSON si possible
async function requeteFetch(o) {
  const r = await fetch(o.url, { method: o.method, headers: o.headers, body: o.body, signal: AbortSignal.timeout(o.timeout || 300000) });
  const texte = await r.text();
  let body = texte;
  try { body = JSON.parse(texte); } catch (_) {}
  return { statusCode: r.status, statusMessage: r.statusText, headers: Object.fromEntries(r.headers), body };
}

function executer(workflow, { depart, elements, identifiants = {}, requete = requeteFetch, journal }) {
  const noeuds = Object.fromEntries(workflow.nodes.map(n => [n.name, n]));
  const sorties = {};
  let reponse = null;
  const acces = nom => {
    if (!sorties[nom]) throw new Error(`nœud « ${nom} » pas encore exécuté`);
    const l = sorties[nom].flat();
    return { all: () => l, first: () => l[0], last: () => l[l.length - 1] };
  };
  // expression n8n « ={{ … }} » : valeur seule, ou texte avec des morceaux calculés
  const evaluer = (v, json) => {
    if (typeof v !== "string" || !v.startsWith("=")) return v;
    const t = v.slice(1), calcul = e => new Function("$json", "$", `return (${e});`)(json, acces);
    const seul = t.match(/^\{\{([\s\S]*)\}\}$/);
    if (seul && !seul[1].includes("}}")) return calcul(seul[1]);
    return t.replace(/\{\{([\s\S]*?)\}\}/g, (_, e) => String(calcul(e)));
  };
  const identifiant = (n, type = "httpHeaderAuth") => {
    const c = n.credentials && n.credentials[type];
    if (!c) return null;
    const v = identifiants[c.name];
    if (!v) throw new Error(`nœud « ${n.name} » : identifiant « ${c.name} » non fourni`);
    return v;
  };

  async function code(n, entree) {
    const $input = { all: () => entree, first: () => entree[0], last: () => entree[entree.length - 1] };
    const f = new AsyncFunction("$input", "$", "Buffer", n.parameters.jsCode);
    const r = await f.call({}, $input, acces, Buffer);
    if (!Array.isArray(r)) throw new Error(`nœud « ${n.name} » : le code doit renvoyer une liste d'éléments`);
    return [r.map(x => (x && x.json ? x : { json: x }))];
  }
  async function http(n, entree) {
    const p = n.parameters, o = p.options || {}, rep = (o.response && o.response.response) || {};
    const cred = p.authentication === "genericCredentialType" && p.genericAuthType === "httpHeaderAuth" ? identifiant(n) : null;
    const continuer = n.onError === "continueRegularOutput" || n.onError === "continueErrorOutput" || n.continueOnFail;
    const sortie = [];
    for (let i = 0; i < entree.length; i++) {
      const json = entree[i].json;
      const headers = {};
      if (p.sendHeaders) for (const h of (p.headerParameters && p.headerParameters.parameters) || []) headers[evaluer(h.name, json)] = evaluer(h.value, json);
      if (cred) headers[cred.name] = cred.value;
      let body;
      if (p.sendBody && p.specifyBody === "json") {
        const b = evaluer(p.jsonBody, json);
        body = typeof b === "string" ? b : JSON.stringify(b);
        headers["content-type"] = "application/json";
      }
      const demande = { url: evaluer(p.url, json), method: evaluer(p.method || "GET", json), headers, body, timeout: o.timeout, noeud: n.name };
      if (journal) journal.push(demande);
      let r;
      try {
        r = await requete(demande);
      } catch (e) {
        if (!continuer) throw new Error(`nœud « ${n.name} » : ${e.message}`);
        sortie.push({ json: { error: { message: e.message } }, pairedItem: { item: i } });
        continue;
      }
      if (!rep.neverError && (r.statusCode < 200 || r.statusCode >= 300)) {
        const message = `${r.statusCode} - ${typeof r.body === "string" ? r.body : JSON.stringify(r.body)}`;
        if (!continuer) throw new Error(`nœud « ${n.name} » : ${message}`);
        sortie.push({ json: { error: { message, httpCode: String(r.statusCode) } }, pairedItem: { item: i } });
        continue;
      }
      const j = rep.fullResponse ? { body: r.body, headers: r.headers, statusCode: r.statusCode, statusMessage: r.statusMessage } : r.body && typeof r.body === "object" ? r.body : { data: r.body };
      sortie.push({ json: j, pairedItem: { item: i } });
    }
    return [sortie];
  }
  // segment de chemin encodé comme n8n : « : », « @ », « $ », « & », « + », « , », « ; », « = » laissés tels quels
  const segment = v => encodeURIComponent(String(v)).replace(/%(3A|40|24|26|2B|2C|3B|3D)/gi, m => decodeURIComponent(m));
  // nœud Matrix : un message par élément, comme n8n (texte HTML et texte de repli)
  async function matrix(n, entree) {
    const p = n.parameters, cred = identifiant(n, "matrixApi"), sortie = [];
    if ((p.resource || "message") !== "message" || (p.operation || "create") !== "create") throw new Error(`nœud « ${n.name} » : seule la création de message est prise en charge`);
    for (let i = 0; i < entree.length; i++) {
      const json = entree[i].json, texte = evaluer(p.text, json);
      const corps = { msgtype: p.messageType || "m.text", body: texte };
      if (p.messageFormat === "org.matrix.custom.html") Object.assign(corps, { format: p.messageFormat, formatted_body: texte, body: evaluer(p.fallbackText || "", json) });
      const demande = { url: `${cred.homeserverUrl}/_matrix/client/r0/rooms/${segment(evaluer(p.roomId, json))}/send/m.room.message/${i + 1}`, method: "PUT",
        headers: { Authorization: `Bearer ${cred.accessToken}`, "content-type": "application/json" }, body: JSON.stringify(corps), noeud: n.name };
      if (journal) journal.push(demande);
      const r = await requete(demande);
      if (r.statusCode < 200 || r.statusCode >= 300) throw new Error(`nœud « ${n.name} » : ${r.statusCode} - ${JSON.stringify(r.body)}`);
      sortie.push({ json: r.body, pairedItem: { item: i } });
    }
    return [sortie];
  }
  function si(n, entree) {
    const vrai = [], faux = [];
    for (const x of entree) {
      const ok = ((n.parameters.conditions || {}).boolean || []).every(c => evaluer(c.value1, x.json) === evaluer(c.value2, x.json));
      (ok ? vrai : faux).push(x);
    }
    return [vrai, faux];
  }
  function compression(n, entree) {
    const p = n.parameters;
    return [entree.map(x => {
      const b = x.binary[p.binaryPropertyName];
      const z = zlib.gzipSync(Buffer.from(b.data, "base64"));
      return { json: x.json, binary: { [p.binaryPropertyOutput || p.binaryPropertyName]: { data: z.toString("base64"), mimeType: "application/gzip", fileName: `${b.fileName}.gz` } } };
    })];
  }
  function repondre(n, entree) {
    if (reponse) return [entree];   // n8n ne répond qu'une fois
    const p = n.parameters, o = p.options || {}, json = entree[0].json;
    const headers = {};
    for (const h of (o.responseHeaders && o.responseHeaders.entries) || []) headers[h.name] = evaluer(h.value, json);
    if (p.respondWith === "binary") reponse = { statut: 200, headers, corps: Buffer.from(entree[0].binary.data.data, "base64") };
    else reponse = { statut: Number(evaluer(o.responseCode, json)) || 200, headers, corps: Buffer.from(String(evaluer(p.responseBody, json))) };
    return [entree];
  }

  async function lancer(nom, entree) {
    const n = noeuds[nom];
    if (!n) throw new Error(`nœud inconnu : ${nom}`);
    if (n.disabled) return;
    let s;
    switch (n.type) {
      case "n8n-nodes-base.webhook": case "n8n-nodes-base.scheduleTrigger": case "n8n-nodes-base.manualTrigger": s = [entree]; break;
      case "n8n-nodes-base.code": s = await code(n, entree); break;
      case "n8n-nodes-base.httpRequest": s = await http(n, entree); break;
      case "n8n-nodes-base.matrix": s = await matrix(n, entree); break;
      case "n8n-nodes-base.if": s = si(n, entree); break;
      case "n8n-nodes-base.compression": s = compression(n, entree); break;
      case "n8n-nodes-base.respondToWebhook": s = repondre(n, entree); break;
      default: throw new Error(`type de nœud non pris en charge par l'essai : ${n.type}`);
    }
    sorties[nom] = s;
    const liens = ((workflow.connections[nom] || {}).main) || [];
    for (let k = 0; k < liens.length; k++) for (const c of liens[k] || []) if (s[k] && s[k].length) await lancer(c.node, s[k]);
  }

  return (async () => {
    await lancer(depart, elements);
    return { reponse, sorties: Object.fromEntries(Object.entries(sorties).map(([k, v]) => [k, v.map(l => l.map(x => x.json))])) };
  })();
}

module.exports = { executer, requeteFetch };
