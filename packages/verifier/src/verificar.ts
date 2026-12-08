import { createHash } from "node:crypto";
import { calcularFolha, raizPelaProva, type PassoDaProva } from "./merkle.js";

/**
 * Confere um ato de governança da Wave a partir da prova exportada, sem falar
 * com a Wave.
 *
 * Dois formatos são aceitos:
 *
 *  - `wave-anchor/prova/v1`: lote com árvore de Merkle.
 *  - `wave-anchor/legado/v1`: uma âncora por evento, como no Instaward 1. Não
 *    tem lote nem prova de inclusão: o próprio hash do documento está no memo.
 *
 * O legado existe porque o que já foi ancorado continua válido e não migra.
 * Um verificador que só entendesse o formato novo deixaria sem conferência
 * tudo o que o produto registrou antes.
 */

export interface ProvaExportada {
  formato: string;
  evento: {
    condoId: string;
    seq: number;
    tipo: string;
    salHex: string;
    conteudoCanonico: string;
    hashFolha: string;
    indiceNoLote: number;
  };
  prova: { caminho: PassoDaProva[] };
  lote: {
    numero: number;
    raizHex: string;
    raizAnteriorHex: string | null;
    quantidadeEventos: number;
    periodoInicio: string;
    periodoFim: string;
  };
  ancoragem: {
    rede: string;
    /**
     * Conta que deve ter assinado a âncora. Sem fixar nisto, qualquer pessoa
     * envia da própria conta uma transação com o memo que quiser e monta uma
     * prova que passaria: um ato forjado com cara de registro da Wave.
     */
    contaOperadora?: string | null;
    txHash: string | null;
    /** Transação da invocação do contrato. São duas, porque o protocolo não
     *  aceita memo junto de `InvokeHostFunction`. */
    contratoTxHash?: string | null;
    contratoId: string | null;
    ancoradoEm: string | null;
  };
}

/** Prova no formato legado: um hash por transação, sem lote. */
export interface ProvaLegada {
  formato: string;
  evento: { condoId: string; tipo: string; hashDocumento: string };
  ancoragem: { rede: string; contaOperadora?: string | null; txHash: string };
}

export type QualquerProva = ProvaExportada | ProvaLegada;

export function ehLegada(prova: QualquerProva): prova is ProvaLegada {
  return prova.formato === "wave-anchor/legado/v1" || !("lote" in prova);
}

export type Veredito =
  | { ok: true; conferido: string[] }
  | { ok: false; motivo: string; conferido: string[] };

/**
 * Confere uma âncora legada: o hash do documento é o que está no memo da
 * transação. Não há árvore, então não há prova de inclusão a conferir.
 */
export function verificarProvaLegada(prova: ProvaLegada, documento?: Buffer): Veredito {
  const conferido: string[] = [];

  if (documento) {
    const hash = createHash("sha256").update(documento).digest("hex");
    if (hash !== prova.evento.hashDocumento) {
      return {
        ok: false,
        motivo:
          "O documento apresentado não produz o hash registrado: ou não é este documento, ou ele mudou depois do registro.",
        conferido,
      };
    }
    conferido.push("o documento reproduz o hash registrado");
  }

  if (!/^[0-9a-f]{64}$/.test(prova.evento.hashDocumento)) {
    return { ok: false, motivo: "O hash registrado não é um SHA-256 em hexadecimal.", conferido };
  }

  return { ok: true, conferido };
}

/**
 * `documento` é opcional: quando dado, confere que o documento em mãos é o que
 * está no conteúdo canônico. Sem ele, a conferência vale para o conteúdo que
 * acompanha a prova.
 */
export function verificarProvaExportada(
  prova: ProvaExportada,
  documento?: Buffer,
): Veredito {
  const conferido: string[] = [];

  if (documento) {
    const hashDocumento = createHash("sha256").update(documento).digest("hex");
    if (!prova.evento.conteudoCanonico.includes(hashDocumento)) {
      return {
        ok: false,
        motivo:
          "O documento apresentado não aparece no conteúdo registrado: ou não é este documento, ou ele mudou depois do registro.",
        conferido,
      };
    }
    conferido.push("o documento confere com o hash dentro do conteúdo registrado");
  }

  let folha: string;
  try {
    folha = calcularFolha(prova.evento);
  } catch (erro) {
    return { ok: false, motivo: `Evento inválido: ${(erro as Error).message}`, conferido };
  }

  if (folha !== prova.evento.hashFolha) {
    return {
      ok: false,
      motivo:
        "O conteúdo não produz a folha registrada: o registro foi alterado depois de criado.",
      conferido,
    };
  }
  conferido.push("o conteúdo e o sal reproduzem a folha registrada");

  const raiz = raizPelaProva(folha, prova.prova.caminho);
  if (raiz !== prova.lote.raizHex) {
    return {
      ok: false,
      motivo: "A prova de inclusão não leva à raiz do lote: este evento não está neste lote.",
      conferido,
    };
  }
  conferido.push("a prova de inclusão leva à raiz do lote");

  return { ok: true, conferido };
}
