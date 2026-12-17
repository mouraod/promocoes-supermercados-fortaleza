"use strict";

// Hirota Food (São Paulo): tabloide de ofertas em hirotafood.com.br/ofertas-da-semana/.
//
// Modalidade do Chama (WordPress, um post por campanha, imagens em /wp-content/uploads/),
// com duas diferenças medidas em 30/11/2026:
//   1. a vigência está no h1 do post, em dois formatos — "de 18 a 30/11/2026" e
//      "nos dias 30/11 e 01/12/2026". O nome do arquivo não traz data;
//   2. a campanha longa publica um PDF com todas as páginas e o JPEG do post é só a
//      primeira. O PDF vence quando existe (quinzena 18–30/11: 6 páginas); sem PDF,
//      valem as imagens do post na ordem ("Dia da Limpeza": 1 imagem).
//
// O tabloide é da rede: a fonte não identifica loja. Todo encarte sai com
// revisao_loja_obrigatoria, e a loja de referência vem de cidades/sao-paulo-sp.json.
// Título sem os dois formatos de data vira vigencia null — nunca data inventada.

const FONTE = "https://hirotafood.com.br/ofertas-da-semana/";
const HOST = "hirotafood.com.br";
const UPLOADS = "/wp-content/uploads/";

const DE_ATE = /\bde\s+(\d{1,2})\s+a\s+(\d{1,2})\/(\d{1,2})\/(\d{4})/i;
const NOS_DIAS = /\bnos\s+dias\s+(\d{1,2})\/(\d{1,2})\s+e\s+(\d{1,2})\/(\d{1,2})\/(\d{4})/i;
const PDF = /href="(https:\/\/hirotafood\.com\.br\/wp-content\/uploads\/[^"]+\.pdf)"/i;
const IMG = /<img\b[^>]*\bsrc="(https:\/\/hirotafood\.com\.br\/wp-content\/uploads\/[^"]+\.(?:jpe?g|png|webp))"/gi;

function urlOficial(valor, prefixo = "") {
  let url;
  try {
    url = new URL(valor);
  } catch {
    throw new Error(`Hirota: URL inválida na fonte (${valor})`);
  }
  if (
    url.protocol !== "https:" ||
    url.hostname !== HOST ||
    url.username ||
    url.password ||
    !url.pathname.startsWith(prefixo)
  )
    throw new Error(`Hirota: URL fora da origem oficial (${valor})`);
  return url.href;
}

function entidades(texto) {
  return String(texto)
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#(?:0*39|x0*27);/gi, "'")
    .replace(/&nbsp;/g, " ")
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)));
}

function atributo(tag, nome) {
  return entidades(tag.match(new RegExp(`\\b${nome}\\s*=\\s*(["'])(.*?)\\1`, "i"))?.[2] ?? "");
}

function dataIso(ano, mes, dia) {
  const dois = (n) => String(n).padStart(2, "0");
  const valor = `${ano}-${dois(mes)}-${dois(dia)}`;
  const data = new Date(`${valor}T12:00:00Z`);
  if (!Number.isFinite(data.getTime()) || data.toISOString().slice(0, 10) !== valor)
    throw new Error(`Hirota: data inválida no título (${valor})`);
  return valor;
}

function periodo(de, ate) {
  if (de > ate) throw new Error("Hirota: período de validade invertido no título");
  return { de, ate };
}

function slugDe(texto) {
  return String(texto)
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
}

/** Vigência lida do título da campanha. Sem os dois formatos conhecidos, null. */
function vigenciaDoTitulo(titulo) {
  const texto = String(titulo ?? "");
  const dias = NOS_DIAS.exec(texto);
  if (dias) {
    const [, d1, m1, d2, m2, ano] = dias;
    const ate = dataIso(Number(m2) < Number(m1) ? Number(ano) + 1 : ano, m2, d2);
    return periodo(dataIso(ano, m1, d1), ate);
  }
  const faixa = DE_ATE.exec(texto);
  if (faixa) {
    const [, d1, d2, mes, ano] = faixa;
    const ate = dataIso(ano, mes, d2);
    let de = dataIso(ano, mes, d1);
    // "de 28 a 03/12" começa no mês anterior; "de 28 a 03/01" começa no ano anterior.
    if (de > ate) {
      const anterior = new Date(Date.UTC(Number(ano), Number(mes) - 2, 1));
      de = dataIso(anterior.getUTCFullYear(), anterior.getUTCMonth() + 1, d1);
    }
    return periodo(de, ate);
  }
  return null;
}

function tituloDaPagina(conteudo) {
  const m = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(conteudo);
  return m ? entidades(m[1]).replace(/\s+/g, " ").trim() : null;
}

function tituloDoPost(conteudo) {
  const m =
    /<h1[^>]*class="[^"]*page-title[^"]*"[^>]*>([\s\S]*?)<\/h1>/i.exec(conteudo) ??
    /<h1[^>]*>([\s\S]*?)<\/h1>/i.exec(conteudo);
  if (!m) return null;
  return entidades(m[1].replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ").trim();
}

/** Corpo do post: do entry-content até o fim do <article>, para não pegar o rodapé. */
function corpoDoPost(conteudo) {
  const inicio = conteudo.indexOf('class="entry-content"');
  if (inicio < 0) return null;
  const fim = conteudo.indexOf("</article>", inicio);
  return conteudo.slice(inicio, fim > inicio ? fim : undefined);
}

/** PDF quando a campanha tem PDF; senão as imagens do post, sem o sufixo de tamanho. */
function midiaDoPost(conteudo) {
  const corpo = corpoDoPost(conteudo);
  if (!corpo) throw new Error("Hirota: post sem entry-content; revisar layout da fonte");
  const pdf = PDF.exec(corpo)?.[1];
  if (pdf) return { pdf: { url: urlOficial(pdf, UPLOADS), manter: true } };
  const urls = [...corpo.matchAll(IMG)]
    .map(([, url]) => urlOficial(url, UPLOADS))
    .map((url) => url.replace(/-\d+x\d+(?=\.(?:jpe?g|png|webp)$)/i, ""));
  const paginas = [...new Set(urls)].map((url) => ({ url }));
  if (!paginas.length) throw new Error("Hirota: post sem PDF e sem imagem de página");
  return { paginas };
}

/** Posts da listagem: a grade do Visual Composer marca cada card com vc-zone-link. */
function postsDaListagem(lista) {
  const posts = new Map();
  for (const [tag] of String(lista).matchAll(/<a\b[^>]*>/gi)) {
    if (!/vc-zone-link/.test(tag)) continue;
    const href = atributo(tag, "href");
    if (!href) continue;
    const url = urlOficial(href, "/");
    if (!posts.has(url)) posts.set(url, atributo(tag, "title"));
  }
  return [...posts].map(([url, titulo]) => ({ url, titulo }));
}

async function html(url, buscar) {
  const resposta = await buscar(url, { signal: AbortSignal.timeout(30000), redirect: "error" });
  if (!resposta.ok)
    throw new Error(`Hirota: fonte indisponível (HTTP ${resposta.status}) em ${url}`);
  const tipo = resposta.headers?.get?.("content-type") ?? "";
  if (tipo && !/text\/html/i.test(tipo))
    throw new Error(`Hirota: fonte não retornou HTML (${url})`);
  return resposta.text();
}

/**
 * Descobre as campanhas publicadas. Não filtra por vigência: o coletor refiltra com a
 * data local e distingue "sem campanha" de falha. Devolve sempre a evidência da fonte.
 */
async function descobrirComEvidencia(args = {}, deps = {}) {
  const buscar = deps?.fetch ?? fetch;
  const fonte = urlOficial(args.url ?? FONTE, "/");
  if (new URL(fonte).pathname !== "/ofertas-da-semana/")
    throw new Error("Hirota: adaptador aponta para a página que não é a de ofertas");

  const lista = await html(fonte, buscar);
  const posts = postsDaListagem(lista);
  if (!posts.length)
    throw new Error("Hirota: página de ofertas sem posts; revisar layout da fonte");

  const encartes = [];
  const falhas = [];
  for (const post of posts) {
    try {
      const conteudo = await html(post.url, buscar);
      const titulo = tituloDoPost(conteudo) ?? (post.titulo || null);
      if (!titulo) throw new Error("post sem título");
      const vigencia = vigenciaDoTitulo(titulo);
      const midia = midiaDoPost(conteudo);
      encartes.push({
        slug: `hirota-${slugDe(new URL(post.url).pathname)}`,
        ...midia,
        meta: {
          titulo,
          campanha: titulo,
          vigencia,
          origem: post.url,
          validade_evidencia: vigencia
            ? { fonte: post.url, trecho: titulo, metodo: "html" }
            : null,
          revisao_loja_obrigatoria: true,
        },
      });
    } catch (erro) {
      falhas.push(`${post.url}: ${erro.message}`);
    }
  }

  if (!encartes.length)
    throw new Error(`Hirota: nenhuma campanha legível (${falhas.join("; ")})`);

  return {
    encartes,
    evidenciaFonte: {
      url: fonte,
      pagina_titulo: tituloDaPagina(lista),
      posts_lidos: posts.length,
      falhas,
    },
  };
}

async function descobrir(args = {}, deps = {}) {
  return (await descobrirComEvidencia(args, deps)).encartes;
}

module.exports = {
  FONTE,
  urlOficial,
  descobrir,
  descobrirComEvidencia,
  vigenciaDoTitulo,
  postsDaListagem,
  midiaDoPost,
  tituloDoPost,
};
