"use strict";

const API = "https://roldao.com.br/wp-json/wp/v2";
const ORIGEM = "https://roldao.com.br";

function oficial(valor, caminho) {
  let url;
  try {
    url = new URL(valor);
  } catch {
    throw new Error("Roldão: URL inválida");
  }
  if (
    url.origin !== ORIGEM ||
    url.username ||
    url.password ||
    !url.pathname.startsWith(caminho)
  )
    throw new Error(`Roldão: URL fora da origem permitida: ${valor}`);
  return url.href;
}

async function listar(endpoint, buscar) {
  const registros = [];
  const ids = new Set();
  let total, paginas;
  for (let pagina = 1; pagina === 1 || pagina <= paginas; pagina++) {
    const url = `${API}/${endpoint}${endpoint.includes("?") ? "&" : "?"}per_page=100&page=${pagina}`;
    let resposta;
    try {
      resposta = await buscar(url, {
        redirect: "error",
        signal: AbortSignal.timeout(30000),
      });
    } catch (erro) {
      throw new Error(`Roldão: falha ao consultar ${url}: ${erro.message}`, {
        cause: erro,
      });
    }
    if (!resposta.ok)
      throw new Error(`Roldão: HTTP ${resposta.status} em ${url}`);
    const totalAtual = resposta.headers.get("x-wp-total");
    const paginasAtual = resposta.headers.get("x-wp-totalpages");
    if (!/^\d+$/.test(totalAtual ?? "") || !/^\d+$/.test(paginasAtual ?? ""))
      throw new Error(`Roldão: paginação sem totais em ${url}`);
    const n = Number(totalAtual),
      p = Number(paginasAtual);
    if (
      !Number.isSafeInteger(n) ||
      !Number.isSafeInteger(p) ||
      p !== Math.ceil(n / 100) ||
      p > 1000
    )
      throw new Error(`Roldão: paginação inválida em ${url}`);
    if (pagina === 1) {
      total = n;
      paginas = p;
    } else if (total !== n || paginas !== p)
      throw new Error("Roldão: paginação mudou durante a coleta");
    let dados;
    try {
      dados = await resposta.json();
    } catch {
      throw new Error(`Roldão: JSON inválido em ${url}`);
    }
    if (
      !Array.isArray(dados) ||
      dados.length !== Math.min(100, total - registros.length)
    )
      throw new Error(`Roldão: página truncada em ${url}`);
    for (const dado of dados) {
      if (!Number.isSafeInteger(dado?.id) || dado.id <= 0 || ids.has(dado.id))
        throw new Error(`Roldão: identidade ausente ou duplicada em ${url}`);
      ids.add(dado.id);
      registros.push(dado);
    }
  }
  return registros;
}

const slug = (texto) =>
  texto
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");

/** Cards de /ofertas/: a única superfície da fonte que declara período e lojas de cada post. */
function lerCards(conteudo) {
  const partes = conteudo.split(
    /<div class="jet-listing-grid__item[^>]*\bdata-post-id="(\d+)"[^>]*>/,
  );
  const cards = [];
  for (let i = 1; i < partes.length; i += 2) {
    const corte = partes[i + 1].search(/class="periodo-oferta"/);
    if (corte < 0) continue; // outras grades da página (marcas, lojas)
    const lojas = [
      ...partes[i + 1]
        .slice(0, corte)
        .matchAll(/class="elementor-heading-title[^>]*>([^<]*)</g),
    ]
      .map((m) => m[1].replace(/\s+/g, " ").trim())
      .filter(Boolean)
      .join(" ");
    const periodo = /^class="periodo-oferta">([^<]*)/
      .exec(partes[i + 1].slice(corte))?.[1]
      .trim();
    cards.push({
      id: Number(partes[i]),
      periodo: periodo ?? "",
      lojas: lojas || null,
    });
  }
  if (!cards.length)
    throw new Error(
      "Roldão: página de ofertas sem cards reconhecíveis; revisar fonte",
    );
  return cards;
}

/** true/false para período legível ("21.12 a 24.12", sem ano na fonte); null quando ilegível. */
function periodoContem(periodo, hoje) {
  const m = /^(\d{2})\.(\d{2})(?: a (\d{2})\.(\d{2}))?$/.exec(periodo);
  if (!m) return null;
  const de = `${m[2]}-${m[1]}`;
  const ate = m[3] ? `${m[4]}-${m[3]}` : de;
  const dia = hoje.slice(5);
  return de <= ate ? de <= dia && dia <= ate : dia >= de || dia <= ate;
}

/** true = vale para a loja; false = lista outras lojas; null = texto desconhecido. */
function cardValeParaLoja(lojas, loja) {
  if (!lojas) return true; // sem restrição declarada: a revisão visual confere o rodapé
  const lista = /^Exclusivamente nas? lojas?:\s*(.+?)\.?$/i.exec(lojas)?.[1];
  if (!lista) return null;
  return lista.split(/,| e /).some((nome) => slug(nome) === loja);
}

async function escolherPelaPagina({ loja, hoje }, buscar, lacunas) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(hoje ?? ""))
    throw new Error("Roldão: hoje deve estar em YYYY-MM-DD");
  const url = `${ORIGEM}/ofertas/`;
  const resposta = await buscar(url, {
    redirect: "error",
    signal: AbortSignal.timeout(30000),
  });
  if (!resposta.ok) throw new Error(`Roldão: HTTP ${resposta.status} em ${url}`);
  const cards = lerCards(await resposta.text());
  const escolhidos = cards.filter((card) => {
    const vigente = periodoContem(card.periodo, hoje);
    const vale = cardValeParaLoja(card.lojas, loja);
    if (vigente === null)
      lacunas.push(`post ${card.id}: período ilegível no card: ${card.periodo}`);
    if (vale === null)
      lacunas.push(
        `post ${card.id}: abrangência desconhecida no card: ${card.lojas}`,
      );
    return vigente === true && vale === true;
  });
  return { cards, escolhidos: new Map(escolhidos.map((c) => [c.id, c])) };
}

async function descobrirComEvidencia(
  args = {},
  { fetch: buscar = fetch } = {},
) {
  let posts;
  const encartes = [];
  let selecionados = new Set(args.ids_posts ?? []);
  // Posts informados pelo operador vencem; sem eles, vale o que a fonte declara para a loja.
  const automatica = selecionados.size === 0 && Boolean(args.loja);
  const origem_selecao = automatica ? "pagina_ofertas" : "operador";
  let pagina = { cards: [], escolhidos: new Map() };
  if ([...selecionados].some((id) => !Number.isSafeInteger(id) || id <= 0))
    throw new Error("Roldão: ids de post inválidos");
  const lacunas = [];
  const catalogo = [];
  const anexosVistos = new Set();
  const urlsVistas = new Set();
  try {
    if (automatica) {
      pagina = await escolherPelaPagina(args, buscar, lacunas);
      selecionados = new Set(pagina.escolhidos.keys());
    }
    posts = await listar("ofertas-da-semana", buscar);
    for (const post of posts) {
      const link = oficial(post.link, "/ofertas-da-semana/");
      const anexos = await listar(`media?parent=${post.id}`, buscar);
      if (!anexos.length) lacunas.push(`post ${post.id}: sem anexos`);
      let pdfs = 0;
      const doPost = [];
      const documentos = [];
      for (const anexo of anexos) {
        if (anexo.post !== post.id || anexosVistos.has(anexo.id))
          throw new Error(
            `Roldão: anexo ${anexo.id} com vínculo inválido ou duplicado`,
          );
        anexosVistos.add(anexo.id);
        const url = oficial(anexo.source_url, "/wp-content/uploads/");
        if (urlsVistas.has(url))
          throw new Error(`Roldão: URL de anexo duplicada: ${url}`);
        urlsVistas.add(url);
        if (anexo.mime_type !== "application/pdf") {
          if (/\.pdf$/i.test(new URL(url).pathname)) {
            documentos.push({
              id: anexo.id,
              url,
              mime_type: anexo.mime_type ?? null,
            });
            lacunas.push(
              `post ${post.id}: anexo ${anexo.id} com extensão PDF e MIME incompatível`,
            );
          }
          continue;
        }
        if (!/\.pdf$/i.test(new URL(url).pathname))
          throw new Error(`Roldão: PDF com URL inválida: ${url}`);
        pdfs++;
        documentos.push({ id: anexo.id, url });
        if (!selecionados.has(post.id)) continue;
        doPost.push({
          slug: `roldao-post-${post.id}-pdf-${anexo.id}`,
          pdf: { url, manter: true, identificar: true, redirect: "error" },
          meta: {
            titulo: post.title?.rendered ?? `Post ${post.id}`,
            campanha: `post-${post.id}`,
            origem: link,
            post_id: post.id,
            anexo_id: anexo.id,
            pdf_origem: url,
            vigencia: null,
            revisao_loja_obrigatoria: true,
            revisao_vigencia_obrigatoria: true,
            revisao_visual_obrigatoria: true,
            ...(automatica
              ? { selecao_fonte: pagina.escolhidos.get(post.id) }
              : {}),
          },
        });
      }
      // Mais de um PDF pode ser um por grupo de lojas: só o operador escolhe.
      if (!automatica || doPost.length === 1) encartes.push(...doPost);
      catalogo.push({
        id: post.id,
        titulo: post.title?.rendered ?? null,
        origem: link,
        pdfs: documentos,
      });
      if (!pdfs) lacunas.push(`post ${post.id}: PDF não encontrado`);
      if (pdfs > 1)
        lacunas.push(`post ${post.id}: ${pdfs} PDFs; vínculo exige revisão`);
    }
    for (const id of selecionados)
      if (!posts.some((post) => post.id === id))
        lacunas.push(`post ${id}: não encontrado na fonte`);
    return {
      encartes,
      evidenciaFonte: {
        posts: posts.length,
        anexos: anexosVistos.size,
        posts_selecionados: [...selecionados],
        origem_selecao,
        cards: pagina.cards,
        selecao_completa: false,
        descoberta_completa: lacunas.length === 0,
        lacunas,
        catalogo,
      },
    };
  } catch (erro) {
    erro.evidenciaFonte = {
      posts: posts?.length ?? null,
      anexos: anexosVistos.size,
      posts_selecionados: [...selecionados],
        origem_selecao,
        cards: pagina.cards,
      selecao_completa: false,
      descoberta_completa: false,
      lacunas: [...lacunas, erro.message],
      catalogo,
    };
    throw erro;
  }
}

module.exports = { descobrirComEvidencia };
