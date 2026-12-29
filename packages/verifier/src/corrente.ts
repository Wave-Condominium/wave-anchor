import type { FalhaNaRede } from "./rede.js";
import { TipoInesperado, chaveDoLedger, lerEntrada, type Valor } from "./xdr.js";

/**
 * Confere a corrente de lotes de um condomínio, lida do estado do contrato.
 *
 * O contrato grava o número do lote e a raiz anterior, mas não os valida: quem
 * confere é esta ferramenta. Sem isto, a Wave poderia omitir um lote inteiro e
 * cada prova, sozinha, continuaria conferindo.
 */

export const RPC_TESTNET = "https://soroban-testnet.stellar.org";

/** Limite de chaves por chamada de `getLedgerEntries`. */
const POR_CHAMADA = 200;

export interface LoteNoContrato {
  numero: number;
  raizHex: string;
  raizAnteriorHex: string | null;
  quantidadeEventos: number;
}

export type ConferenciaDaCorrente = { ok: true; lotes: LoteNoContrato[] } | FalhaNaRede;

type Buscar = (url: string, init?: RequestInit) => Promise<Response>;

class RedeIndisponivel extends Error {}

const chaveDoLote = (condoId: string, numero: number): Valor => ({
  tipo: "lista",
  valor: [
    { tipo: "simbolo", valor: "Anchor" },
    { tipo: "texto", valor: condoId },
    { tipo: "u64", valor: BigInt(numero) },
  ],
});

async function lerDoContrato(chaves: string[], rpcUrl: string, buscar: Buscar): Promise<Valor[]> {
  let resposta: Response;
  try {
    resposta = await buscar(rpcUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "getLedgerEntries", params: { keys: chaves } }),
    });
  } catch (erro) {
    throw new RedeIndisponivel(`não foi possível falar com o RPC: ${(erro as Error).message}`);
  }
  if (!resposta.ok) throw new RedeIndisponivel(`o RPC respondeu ${resposta.status}`);

  try {
    const corpo = (await resposta.json()) as { result?: { entries?: { xdr: string }[] | null }; error?: unknown };
    if (corpo.error || !corpo.result) throw new Error("o RPC recusou a consulta");
    return (corpo.result.entries ?? []).map((e) => lerEntrada(e.xdr).valor);
  } catch (erro) {
    if (erro instanceof TipoInesperado) throw erro;
    throw new RedeIndisponivel(`a resposta do RPC não pôde ser lida: ${(erro as Error).message}`);
  }
}

function lerLote(valor: Valor, condoId: string): LoteNoContrato {
  const campos = new Map<string, Valor>();
  if (valor.tipo === "mapa") {
    for (const [c, v] of valor.valor) if (c.tipo === "simbolo") campos.set(c.valor, v);
  }
  const condo = campos.get("condo_id");
  const numero = campos.get("batch_number");
  const raiz = campos.get("merkle_root");
  const anterior = campos.get("prev_root");
  const eventos = campos.get("event_count");
  if (
    condo?.tipo !== "texto" ||
    condo.valor !== condoId ||
    numero?.tipo !== "u64" ||
    raiz?.tipo !== "bytes" ||
    (anterior?.tipo !== "bytes" && anterior?.tipo !== "vazio") ||
    eventos?.tipo !== "u32"
  ) {
    throw new RedeIndisponivel("o contrato devolveu um lote em formato desconhecido");
  }
  return {
    numero: Number(numero.valor),
    raizHex: raiz.valor.toString("hex"),
    raizAnteriorHex: anterior.tipo === "bytes" ? anterior.valor.toString("hex") : null,
    quantidadeEventos: eventos.valor,
  };
}

/** Operador gravado no deploy, ou null se o contrato não existe nesta rede. */
async function operadorDoContrato(contratoId: string, rpcUrl: string, buscar: Buscar): Promise<string | null> {
  const [instancia] = await lerDoContrato(
    [chaveDoLedger(contratoId, { tipo: "chaveDaInstancia" })],
    rpcUrl,
    buscar,
  );
  if (instancia?.tipo !== "instancia") return null;
  for (const [chave, valor] of instancia.valor) {
    if (chave.tipo !== "lista" || valor.tipo !== "endereco") continue;
    const nome = chave.valor[0];
    if (nome?.tipo === "simbolo" && nome.valor === "Operator") return valor.valor;
  }
  return null;
}

/**
 * Lê todos os lotes, inclusive os que vêm depois de um buraco. Para na primeira
 * página vazia, então um buraco de até 200 lotes não esconde o que vem depois.
 */
async function lerLotes(condoId: string, contratoId: string, rpcUrl: string, buscar: Buscar) {
  const lotes: LoteNoContrato[] = [];
  for (let inicio = 1; ; inicio += POR_CHAMADA) {
    const chaves = Array.from({ length: POR_CHAMADA }, (_, i) =>
      chaveDoLedger(contratoId, chaveDoLote(condoId, inicio + i)),
    );
    const pagina = await lerDoContrato(chaves, rpcUrl, buscar);
    if (pagina.length === 0) break;
    lotes.push(...pagina.map((v) => lerLote(v, condoId)));
  }
  return lotes.sort((a, b) => a.numero - b.numero);
}

/** Motivo da quebra, ou null se os lotes formam uma corrente inteira desde o 1. */
export function acharQuebra(lotes: LoteNoContrato[]): string | null {
  const porNumero = new Map(lotes.map((l) => [l.numero, l]));
  const ultimo = Math.max(0, ...porNumero.keys());

  const faltando: number[] = [];
  for (let n = 1; n <= ultimo; n += 1) if (!porNumero.has(n)) faltando.push(n);
  if (faltando.length > 0) {
    const quais = faltando.length === 1 ? `falta o lote ${faltando[0]}` : `faltam os lotes ${faltando.join(", ")}`;
    return `${quais}: não está no estado ativo do contrato, embora exista o lote ${ultimo}`;
  }

  for (let n = 1; n <= ultimo; n += 1) {
    const esperada = porNumero.get(n - 1)?.raizHex ?? null;
    const declarada = porNumero.get(n)!.raizAnteriorHex;
    if (declarada === esperada) continue;
    return n === 1
      ? `o lote 1 declara uma raiz anterior (${declarada}), e não deveria haver lote antes dele`
      : `o lote ${n} aponta para a raiz ${declarada ?? "nenhuma"}, e a raiz do lote ${n - 1} é ${esperada}`;
  }
  return null;
}

export async function conferirCorrente(
  prova: {
    condoId: string;
    contratoId: string;
    contaOperadora: string | null;
    lote: { numero: number; raizHex: string; raizAnteriorHex: string | null };
  },
  rpcUrl: string,
  buscar: Buscar = fetch,
): Promise<ConferenciaDaCorrente> {
  try {
    chaveDoLedger(prova.contratoId, { tipo: "chaveDaInstancia" });
  } catch {
    return { ok: false, motivo: `o contrato declarado na prova não é um endereço válido: ${prova.contratoId}` };
  }

  try {
    const operador = await operadorDoContrato(prova.contratoId, rpcUrl, buscar);
    if (!operador) {
      return {
        ok: false,
        motivo:
          "o contrato declarado na prova não existe nesta rede ou não é um anchor-registry. " +
          "Se a rede é a testnet, ela pode ter sido reiniciada.",
      };
    }
    // Sem isto, uma prova forjada apontaria para um contrato de outra pessoa.
    if (prova.contaOperadora && operador !== prova.contaOperadora) {
      return { ok: false, motivo: `o contrato pertence a ${operador}, e não à conta operadora declarada` };
    }

    const lotes = await lerLotes(prova.condoId, prova.contratoId, rpcUrl, buscar);
    const doContrato = lotes.find((l) => l.numero === prova.lote.numero);
    if (!doContrato) {
      return { ok: false, motivo: `o lote ${prova.lote.numero} da prova não está no estado ativo do contrato` };
    }
    if (
      doContrato.raizHex !== prova.lote.raizHex ||
      doContrato.raizAnteriorHex !== (prova.lote.raizAnteriorHex ?? null)
    ) {
      return { ok: false, motivo: `o lote ${prova.lote.numero} no contrato é diferente do lote da prova` };
    }

    const quebra = acharQuebra(lotes);
    return quebra ? { ok: false, motivo: quebra } : { ok: true, lotes };
  } catch (erro) {
    if (erro instanceof RedeIndisponivel) return { ok: false, indisponivel: true, motivo: erro.message };
    // A rede respondeu, e o que está lá não é o nosso contrato: é recusa.
    if (erro instanceof TipoInesperado) {
      return { ok: false, motivo: `o contrato declarado na prova não é um anchor-registry: ${erro.message}` };
    }
    throw erro;
  }
}
