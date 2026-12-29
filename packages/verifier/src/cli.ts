#!/usr/bin/env node
import { readFileSync } from "node:fs";
import {
  ehLegada,
  verificarProvaExportada,
  verificarProvaLegada,
  type ProvaExportada,
  type ProvaLegada,
  type QualquerProva,
} from "./verificar.js";
import {
  HORIZON_PUBLIC,
  HORIZON_TESTNET,
  conferirRaizNaRede,
  conferirTransacaoDoContrato,
} from "./rede.js";

/**
 * Uso:
 *   wave-verify <prova.json> [documento] [--offline] [--horizon <url>]
 *
 * Sai com 0 quando confere, 1 quando não confere, 2 quando o uso está errado e
 * 3 quando a rede não respondeu, para dar para usar em script. A saída diz o que foi conferido, e não só o veredito: quem audita
 * precisa saber o que a ferramenta checou e o que ela não checou.
 */

interface Opcoes {
  caminhoProva: string;
  caminhoDocumento?: string;
  offline: boolean;
  horizon?: string;
}

function uso(): never {
  console.error("uso: wave-verify <prova.json> [documento] [--offline] [--horizon <url>]");
  process.exit(2);
}

export function lerOpcoes(argv: string[]): Opcoes {
  const posicionais: string[] = [];
  let offline = false;
  let horizon: string | undefined;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--offline") offline = true;
    else if (arg === "--horizon") {
      horizon = argv[i + 1];
      i += 1;
    } else posicionais.push(arg);
  }

  if (posicionais.length === 0) uso();
  return { caminhoProva: posicionais[0], caminhoDocumento: posicionais[1], offline, horizon };
}

/** Horizon da rede declarada na prova, salvo quando o usuário manda outro. */
export function horizonDaProva(prova: QualquerProva, escolhido?: string): string {
  if (escolhido) return escolhido;
  return prova.ancoragem.rede === "public" ? HORIZON_PUBLIC : HORIZON_TESTNET;
}

async function principal(argv: string[]): Promise<void> {
  const opcoes = lerOpcoes(argv);

  let prova: QualquerProva;
  try {
    prova = JSON.parse(readFileSync(opcoes.caminhoProva, "utf8")) as QualquerProva;
  } catch (erro) {
    console.error(`não foi possível ler a prova: ${(erro as Error).message}`);
    process.exit(2);
  }

  const documento = opcoes.caminhoDocumento ? readFileSync(opcoes.caminhoDocumento) : undefined;
  const legada = ehLegada(prova);

  console.log(
    legada
      ? `âncora legada: condomínio ${prova.evento.condoId}, ${prova.evento.tipo}`
      : `condomínio ${(prova as ProvaExportada).evento.condoId}, evento ${(prova as ProvaExportada).evento.seq} (${prova.evento.tipo})`,
  );
  if (!legada) {
    const lote = (prova as ProvaExportada).lote;
    console.log(`lote ${lote.numero}, raiz ${lote.raizHex}`);
    if (lote.raizAnteriorHex) console.log(`raiz anterior ${lote.raizAnteriorHex}`);
  }

  const veredito = legada
    ? verificarProvaLegada(prova as ProvaLegada, documento)
    : verificarProvaExportada(prova as ProvaExportada, documento);

  for (const item of veredito.conferido) console.log(`  ok: ${item}`);

  if (!veredito.ok) {
    console.error(`\nNÃO CONFERE: ${veredito.motivo}`);
    process.exit(1);
  }

  const txHash = prova.ancoragem.txHash;
  if (!txHash) {
    console.log("\naguardando registro: o lote deste evento ainda não foi ancorado");
    console.log("\nCONFERE PARCIALMENTE: o conteúdo é o que foi registrado, mas ainda não há âncora na rede.");
    return;
  }

  if (opcoes.offline) {
    console.log(`\ntransação da âncora: ${txHash} (${prova.ancoragem.rede}), não conferida (--offline)`);
    console.log("\nCONFERE OFFLINE: o conteúdo bate com a prova. A âncora na rede não foi checada.");
    return;
  }

  const horizon = horizonDaProva(prova, opcoes.horizon);
  const esperado = legada ? (prova as ProvaLegada).evento.hashDocumento : (prova as ProvaExportada).lote.raizHex;
  const conta = prova.ancoragem.contaOperadora ?? null;
  if (!conta) {
    console.log(
      "  aviso: a prova não declara a conta operadora; a âncora será conferida sem fixar quem assinou",
    );
  }
  const naRede = await conferirRaizNaRede(txHash, esperado, horizon, fetch, conta);

  if (!naRede.ok && naRede.indisponivel) {
    console.error(`\nNÃO DÁ PARA CONFERIR AGORA: ${naRede.motivo}`);
    console.error(
      "O conteúdo bate com a prova. Falta checar a âncora: tente de novo ou use --horizon com outro endereço.",
    );
    process.exit(3);
  }
  if (!naRede.ok) {
    console.error(`\nNÃO CONFERE: ${naRede.motivo}`);
    process.exit(1);
  }
  console.log(`  ok: a âncora está na rede, no ledger ${naRede.ledger} (${naRede.em})`);
  if (conta) console.log(`  ok: assinada pela conta operadora declarada (${conta})`);

  const contratoTx = "contratoTxHash" in prova.ancoragem ? prova.ancoragem.contratoTxHash : null;
  if (contratoTx) {
    const contrato = await conferirTransacaoDoContrato(contratoTx, horizon);
    if (contrato.ok) {
      console.log(`  ok: a invocação do contrato entrou no ledger ${contrato.ledger}`);
    } else {
      // Não derruba o veredito: a raiz já está provada pelo memo_hash, e o
      // contrato é evidência adicional.
      console.log(`  aviso: não foi possível conferir a invocação do contrato (${contrato.motivo})`);
    }
  }

  console.log("\nCONFERE: o conteúdo é o que foi registrado e a âncora está na rede.");
}

principal(process.argv.slice(2));
