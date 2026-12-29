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
import { RPC_TESTNET, conferirCorrente } from "./corrente.js";

/**
 * Uso:
 *   wave-verify <prova.json> [documento] [--corrente] [--offline] [--horizon <url>] [--rpc <url>]
 *
 * Sai com 0 quando confere, 1 quando não confere, 2 quando o uso está errado e
 * 3 quando a rede não respondeu, para dar para usar em script. A saída diz o
 * que foi conferido, e não só o veredito: quem audita precisa saber o que a
 * ferramenta checou e o que ela não checou.
 */

interface Opcoes {
  caminhoProva: string;
  caminhoDocumento?: string;
  offline: boolean;
  corrente: boolean;
  horizon?: string;
  rpc?: string;
}

function uso(): never {
  console.error(
    "uso: wave-verify <prova.json> [documento] [--corrente] [--offline] [--horizon <url>] [--rpc <url>]",
  );
  process.exit(2);
}

export function lerOpcoes(argv: string[]): Opcoes {
  const posicionais: string[] = [];
  let offline = false;
  let corrente = false;
  let horizon: string | undefined;
  let rpc: string | undefined;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--offline") offline = true;
    else if (arg === "--corrente") corrente = true;
    else if (arg === "--horizon") {
      horizon = argv[i + 1];
      i += 1;
    } else if (arg === "--rpc") {
      rpc = argv[i + 1];
      i += 1;
    } else posicionais.push(arg);
  }

  if (posicionais.length === 0) uso();
  if (corrente && offline) {
    console.error("--corrente lê os lotes na rede e não combina com --offline");
    process.exit(2);
  }
  return { caminhoProva: posicionais[0], caminhoDocumento: posicionais[1], offline, corrente, horizon, rpc };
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
  const rpc = opcoes.rpc ?? (prova.ancoragem.rede === "public" ? undefined : RPC_TESTNET);
  if (opcoes.corrente && legada) {
    console.error("--corrente não se aplica a âncora legada: ela não pertence a um lote");
    process.exit(2);
  }
  if (opcoes.corrente && !rpc) {
    console.error("na rede pública, --corrente precisa de --rpc <url>");
    process.exit(2);
  }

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

  if (opcoes.corrente) await principalDaCorrente(prova as ProvaExportada, rpc!, conta);

  console.log("\nCONFERE: o conteúdo é o que foi registrado e a âncora está na rede.");
}

/** Só volta quando a corrente está inteira. */
async function principalDaCorrente(prova: ProvaExportada, rpc: string, conta: string | null): Promise<void> {
  const contratoId = prova.ancoragem.contratoId;
  if (!contratoId) {
    console.error("\nNÃO CONFERE: a prova não declara o contrato, então não há corrente de lotes para seguir.");
    process.exit(1);
  }

  const corrente = await conferirCorrente(
    { condoId: prova.evento.condoId, contratoId, contaOperadora: conta, lote: prova.lote },
    rpc,
  );
  if (!corrente.ok && corrente.indisponivel) {
    console.error(`\nNÃO DÁ PARA CONFERIR A CORRENTE AGORA: ${corrente.motivo}`);
    console.error("O ato em si confere. Falta checar a corrente: tente de novo ou use --rpc com outro endereço.");
    process.exit(3);
  }
  if (!corrente.ok) {
    console.error(`\nNÃO CONFERE: a corrente de lotes não fecha: ${corrente.motivo}`);
    console.error("O ato desta prova, sozinho, confere.");
    process.exit(1);
  }

  const { lotes } = corrente;
  for (const l of lotes) console.log(`  lote ${l.numero}: ${l.quantidadeEventos} ato(s), raiz ${l.raizHex}`);
  console.log(
    lotes.length === 1
      ? "  ok: só há o lote 1 no contrato, sem raiz anterior"
      : `  ok: a corrente dos lotes 1 a ${lotes.length} está inteira, cada um com a raiz do anterior`,
  );
}

principal(process.argv.slice(2));
