import { createHash } from "node:crypto";
import { calcularFolha, raizPelaProva, type PassoDaProva } from "./merkle.js";

/**
 * Confere um ato de governança da Wave a partir da prova exportada, sem falar
 * com a Wave. Nesta etapa a conferência é offline: hash, folha e raiz. A
 * conferência da raiz na rede Stellar entra em seguida.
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
    txHash: string | null;
    contratoId: string | null;
    ancoradoEm: string | null;
  };
}

export type Veredito =
  | { ok: true; conferido: string[] }
  | { ok: false; motivo: string; conferido: string[] };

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
