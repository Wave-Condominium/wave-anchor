#!/usr/bin/env node
import { readFileSync } from "node:fs";
import { verificarProvaExportada, type ProvaExportada } from "./verificar.js";

/**
 * Uso:
 *   wave-verify <prova.json> [documento]
 *
 * Sai com 0 quando confere e 1 quando não confere, para dar para usar em
 * script. A saída explica o que foi conferido, e não só o veredito: quem
 * precisa auditar tem que saber o que a ferramenta checou.
 */

function uso(): never {
  console.error("uso: wave-verify <prova.json> [documento]");
  process.exit(2);
}

function principal(argv: string[]): void {
  const [caminhoProva, caminhoDocumento] = argv;
  if (!caminhoProva) uso();

  let prova: ProvaExportada;
  try {
    prova = JSON.parse(readFileSync(caminhoProva, "utf8")) as ProvaExportada;
  } catch (erro) {
    console.error(`não foi possível ler a prova: ${(erro as Error).message}`);
    process.exit(2);
  }

  const documento = caminhoDocumento ? readFileSync(caminhoDocumento) : undefined;
  const veredito = verificarProvaExportada(prova, documento);

  console.log(`condomínio ${prova.evento.condoId}, evento ${prova.evento.seq} (${prova.evento.tipo})`);
  console.log(`lote ${prova.lote.numero}, raiz ${prova.lote.raizHex}`);
  if (prova.lote.raizAnteriorHex) {
    console.log(`raiz anterior ${prova.lote.raizAnteriorHex}`);
  }
  for (const item of veredito.conferido) console.log(`  ok: ${item}`);

  if (!veredito.ok) {
    console.error(`\nNÃO CONFERE: ${veredito.motivo}`);
    process.exit(1);
  }

  if (prova.ancoragem.txHash) {
    console.log(`\ntransação da âncora: ${prova.ancoragem.txHash} (${prova.ancoragem.rede})`);
    console.log("a conferência da raiz na rede entra na próxima etapa do verificador");
  } else {
    console.log("\naguardando registro: o lote deste evento ainda não foi ancorado");
  }

  console.log("\nCONFERE: o conteúdo é o que foi registrado neste lote.");
}

principal(process.argv.slice(2));
