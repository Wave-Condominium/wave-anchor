import { createHash } from "node:crypto";

/**
 * Folha e árvore de Merkle do registro verificável da Wave.
 *
 * Esta é uma reimplementação deliberada: o produto tem a sua, em outro
 * repositório, e o contrato tem a dele em Rust. As três não compartilham
 * código de propósito, porque um verificador que reusasse o código de quem
 * produziu a prova não provaria nada. O que as mantém de acordo são os vetores
 * em `packages/merkle/merkle.vectors.json`.
 *
 * O formato e o motivo de cada detalhe estão no README da raiz.
 */

export const FOLHA_PREFIXO = 0x00;
export const NO_INTERNO_PREFIXO = 0x01;
const SEPARADOR = 0x1f;

export interface EventoVerificavel {
  condoId: string;
  seq: number;
  tipo: string;
  salHex: string;
  /** Conteúdo canônico, exatamente como foi guardado. */
  conteudoCanonico: string;
}

export interface PassoDaProva {
  hashHex: string;
  lado: "esquerda" | "direita";
}

export function calcularFolha(evento: EventoVerificavel): string {
  const sal = Buffer.from(evento.salHex, "hex");
  if (sal.length !== 32) {
    throw new Error(`Sal deve ter 32 bytes, recebeu ${sal.length}`);
  }
  const sep = Buffer.from([SEPARADOR]);
  return createHash("sha256")
    .update(
      Buffer.concat([
        Buffer.from([FOLHA_PREFIXO]),
        Buffer.from(evento.condoId, "utf8"),
        sep,
        Buffer.from(String(evento.seq), "utf8"),
        sep,
        Buffer.from(evento.tipo, "utf8"),
        sep,
        sal,
        sep,
        Buffer.from(evento.conteudoCanonico, "utf8"),
      ]),
    )
    .digest("hex");
}

export function combinarNos(esquerdaHex: string, direitaHex: string): string {
  return createHash("sha256")
    .update(
      Buffer.concat([
        Buffer.from([NO_INTERNO_PREFIXO]),
        Buffer.from(esquerdaHex, "hex"),
        Buffer.from(direitaHex, "hex"),
      ]),
    )
    .digest("hex");
}

export function calcularRaiz(folhas: string[]): string {
  if (folhas.length === 0) throw new Error("Lote vazio não tem raiz");
  let nivel = folhas;
  while (nivel.length > 1) {
    const proximo: string[] = [];
    for (let i = 0; i < nivel.length; i += 2) {
      // Nó sem par sobe sem duplicação (CVE-2012-2459).
      proximo.push(i + 1 < nivel.length ? combinarNos(nivel[i], nivel[i + 1]) : nivel[i]);
    }
    nivel = proximo;
  }
  return nivel[0];
}

export function raizPelaProva(folhaHex: string, caminho: PassoDaProva[]): string {
  let atual = folhaHex;
  for (const passo of caminho) {
    atual =
      passo.lado === "direita"
        ? combinarNos(atual, passo.hashHex)
        : combinarNos(passo.hashHex, atual);
  }
  return atual;
}
