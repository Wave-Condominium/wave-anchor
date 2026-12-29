/**
 * Conferência da raiz contra a rede Stellar.
 *
 * Usa a API REST do Horizon, com `fetch`, e nenhuma dependência. Um
 * verificador que exige instalar meio ecossistema para rodar é um verificador
 * que ninguém roda, e a utilidade dele depende de qualquer pessoa conseguir
 * executá-lo.
 *
 * O que se confere aqui é o `memo_hash`: a raiz do lote está no memo de uma
 * transação assinada pela conta operadora da Wave. A invocação do contrato é
 * uma segunda transação (o protocolo não aceita memo junto de
 * `InvokeHostFunction`) e serve como evidência adicional.
 */

export const HORIZON_TESTNET = "https://horizon-testnet.stellar.org";
export const HORIZON_PUBLIC = "https://horizon.stellar.org";

export interface TransacaoStellar {
  hash: string;
  source_account: string;
  successful: boolean;
  memo_type: string;
  memo?: string;
  ledger: number;
  created_at: string;
}

/**
 * `indisponivel` separa "não deu para perguntar" de "a resposta contradiz a
 * prova". Sem ele, uma queda de rede vira acusação de adulteração.
 */
export interface FalhaNaRede {
  ok: false;
  motivo: string;
  indisponivel?: boolean;
}

export type ConsultaRede = { ok: true; transacao: TransacaoStellar } | FalhaNaRede;

type Buscador = typeof fetch;

export async function buscarTransacao(
  txHash: string,
  horizonUrl: string,
  buscar: Buscador = fetch,
): Promise<ConsultaRede> {
  let resposta: Response;
  try {
    resposta = await buscar(`${horizonUrl.replace(/\/$/, "")}/transactions/${txHash}`);
  } catch (erro) {
    return {
      ok: false,
      indisponivel: true,
      motivo: `não foi possível falar com a rede: ${(erro as Error).message}`,
    };
  }

  if (resposta.status === 404) {
    return {
      ok: false,
      motivo:
        "a transação da âncora não existe nesta rede. Se a testnet foi reiniciada, a raiz precisa ser reancorada.",
    };
  }
  if (!resposta.ok) {
    // 5xx e 429 são problema do servidor, não da prova. Um 400 é a rede
    // recusando o identificador que a prova declara.
    return {
      ok: false,
      indisponivel: resposta.status >= 500 || resposta.status === 429,
      motivo: `a rede respondeu ${resposta.status}`,
    };
  }

  try {
    return { ok: true, transacao: (await resposta.json()) as TransacaoStellar };
  } catch {
    return { ok: false, indisponivel: true, motivo: "a rede deu uma resposta que não dá para ler" };
  }
}

/** Memo de tipo hash vem em base64; a raiz é comparada em hexadecimal. */
export function memoComoHex(transacao: TransacaoStellar): string | null {
  if (transacao.memo_type !== "hash" || !transacao.memo) return null;
  return Buffer.from(transacao.memo, "base64").toString("hex");
}

export type ConferenciaNaRede = { ok: true; ledger: number; em: string } | FalhaNaRede;

/** Confere que a transação existe, teve sucesso e carrega a raiz no memo. */
export async function conferirRaizNaRede(
  txHash: string,
  raizHex: string,
  horizonUrl: string,
  buscar: Buscador = fetch,
  contaEsperada?: string | null,
): Promise<ConferenciaNaRede> {
  const consulta = await buscarTransacao(txHash, horizonUrl, buscar);
  if (!consulta.ok) return consulta;

  const tx = consulta.transacao;
  if (!tx.successful) {
    return { ok: false, motivo: "a transação da âncora existe mas falhou na rede." };
  }

  const memo = memoComoHex(tx);
  if (memo === null) {
    return { ok: false, motivo: "a transação da âncora não carrega memo do tipo hash." };
  }
  if (memo !== raizHex) {
    return {
      ok: false,
      motivo: `a raiz registrada na rede (${memo.slice(0, 16)}…) é diferente da raiz do lote (${raizHex.slice(0, 16)}…).`,
    };
  }

  // Quem assinou importa tanto quanto o que foi assinado: sem isto, a âncora
  // podia vir de qualquer conta e a prova ainda passaria.
  if (contaEsperada && tx.source_account !== contaEsperada) {
    return {
      ok: false,
      motivo: `a âncora foi assinada por ${tx.source_account}, e não pela conta declarada na prova (${contaEsperada}).`,
    };
  }

  return { ok: true, ledger: tx.ledger, em: tx.created_at };
}

/**
 * Confere a transação da invocação do contrato: que existe e teve sucesso. O
 * conteúdo da âncora no contrato repete o que o `memo_hash` já provou, então
 * aqui basta que a invocação tenha entrado no ledger.
 */
export async function conferirTransacaoDoContrato(
  txHash: string,
  horizonUrl: string,
  buscar: Buscador = fetch,
): Promise<ConferenciaNaRede> {
  const consulta = await buscarTransacao(txHash, horizonUrl, buscar);
  if (!consulta.ok) return consulta;
  if (!consulta.transacao.successful) {
    return { ok: false, motivo: "a invocação do contrato existe mas falhou na rede." };
  }
  return { ok: true, ledger: consulta.transacao.ledger, em: consulta.transacao.created_at };
}
