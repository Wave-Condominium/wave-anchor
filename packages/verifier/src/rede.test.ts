import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import {
  HORIZON_PUBLIC,
  HORIZON_TESTNET,
  conferirRaizNaRede,
  conferirTransacaoDoContrato,
  memoComoHex,
  type TransacaoStellar,
} from "./rede.js";
import { ehLegada, verificarProvaLegada, type ProvaLegada } from "./verificar.js";

const RAIZ = "ab".repeat(32);
const OPERADORA = "GOPERADORADAWAVE";

function tx(over: Partial<TransacaoStellar> = {}): TransacaoStellar {
  return {
    hash: "tx_1",
    source_account: OPERADORA,
    successful: true,
    memo_type: "hash",
    memo: Buffer.from(RAIZ, "hex").toString("base64"),
    ledger: 1234,
    created_at: "2026-12-08T12:00:00Z",
    ...over,
  };
}

/** Horizon de mentira: devolve o que o teste mandar, sem rede. */
function horizonteFalso(resposta: { status: number; corpo?: unknown }) {
  return async () =>
    ({
      ok: resposta.status >= 200 && resposta.status < 300,
      status: resposta.status,
      json: async () => resposta.corpo,
    }) as unknown as Response;
}

test("memo de tipo hash vira hexadecimal", () => {
  assert.equal(memoComoHex(tx()), RAIZ);
  assert.equal(memoComoHex(tx({ memo_type: "text", memo: "oi" })), null);
  assert.equal(memoComoHex(tx({ memo: undefined })), null);
});

test("confere a raiz quando o memo bate", async () => {
  const r = await conferirRaizNaRede("tx_1", RAIZ, HORIZON_TESTNET, horizonteFalso({ status: 200, corpo: tx() }));
  assert.equal(r.ok, true);
  assert.equal((r as { ledger: number }).ledger, 1234);
});

test("transação ausente sugere reset da testnet", async () => {
  const r = await conferirRaizNaRede("tx_1", RAIZ, HORIZON_TESTNET, horizonteFalso({ status: 404 }));
  assert.equal(r.ok, false);
  assert.match((r as { motivo: string }).motivo, /reancorada/);
});

test("transação que falhou na rede não vale como âncora", async () => {
  const r = await conferirRaizNaRede(
    "tx_1",
    RAIZ,
    HORIZON_TESTNET,
    horizonteFalso({ status: 200, corpo: tx({ successful: false }) }),
  );
  assert.equal(r.ok, false);
  assert.match((r as { motivo: string }).motivo, /falhou/);
});

test("memo que não é hash é recusado", async () => {
  const r = await conferirRaizNaRede(
    "tx_1",
    RAIZ,
    HORIZON_TESTNET,
    horizonteFalso({ status: 200, corpo: tx({ memo_type: "text", memo: "oi" }) }),
  );
  assert.equal(r.ok, false);
  assert.match((r as { motivo: string }).motivo, /tipo hash/);
});

test("raiz diferente na rede é recusada, e o motivo mostra as duas", async () => {
  const outra = "cd".repeat(32);
  const r = await conferirRaizNaRede(
    "tx_1",
    outra,
    HORIZON_TESTNET,
    horizonteFalso({ status: 200, corpo: tx() }),
  );
  assert.equal(r.ok, false);
  assert.match((r as { motivo: string }).motivo, /diferente da raiz do lote/);
});

test("rede fora do ar não vira veredito de adulteração", async () => {
  const r = await conferirRaizNaRede("tx_1", RAIZ, HORIZON_TESTNET, async () => {
    throw new Error("ECONNREFUSED");
  });
  assert.equal(r.ok, false);
  assert.match((r as { motivo: string }).motivo, /falar com a rede/);
  assert.equal((r as { indisponivel?: boolean }).indisponivel, true);
});

test("só problema do servidor conta como rede indisponível", async () => {
  for (const [status, esperado] of [[500, true], [503, true], [429, true], [400, false], [404, false]] as const) {
    const r = await conferirRaizNaRede("tx_1", RAIZ, HORIZON_TESTNET, horizonteFalso({ status }));
    assert.equal(r.ok, false);
    assert.equal(Boolean((r as { indisponivel?: boolean }).indisponivel), esperado, `status ${status}`);
  }
});

test("resposta ilegível é rede indisponível, não erro solto", async () => {
  const r = await conferirRaizNaRede(
    "tx_1",
    RAIZ,
    HORIZON_TESTNET,
    async () => new Response("<html>manutenção</html>", { status: 200 }),
  );
  assert.equal((r as { indisponivel?: boolean }).indisponivel, true);
});

test("raiz diferente continua sendo recusa, não indisponibilidade", async () => {
  const r = await conferirRaizNaRede(
    "tx_1",
    "cd".repeat(32),
    HORIZON_TESTNET,
    horizonteFalso({ status: 200, corpo: tx() }),
  );
  assert.equal(Boolean((r as { indisponivel?: boolean }).indisponivel), false);
});

test("a invocação do contrato só precisa ter entrado no ledger", async () => {
  const ok = await conferirTransacaoDoContrato(
    "tx_c",
    HORIZON_TESTNET,
    horizonteFalso({ status: 200, corpo: tx({ memo_type: "none", memo: undefined }) }),
  );
  assert.equal(ok.ok, true);

  const falhou = await conferirTransacaoDoContrato(
    "tx_c",
    HORIZON_TESTNET,
    horizonteFalso({ status: 200, corpo: tx({ successful: false }) }),
  );
  assert.equal(falhou.ok, false);
});

test("âncora de outra conta é recusada quando a prova declara a operadora", async () => {
  // É o ataque que a conferência existe para impedir: qualquer pessoa envia
  // da própria conta uma transação com o memo certo e monta uma prova.
  const r = await conferirRaizNaRede(
    "tx_1",
    RAIZ,
    HORIZON_TESTNET,
    horizonteFalso({ status: 200, corpo: tx({ source_account: "GQUALQUERUM" }) }),
    OPERADORA,
  );
  assert.equal(r.ok, false);
  assert.match((r as { motivo: string }).motivo, /assinada por GQUALQUERUM/);
});

test("âncora da conta declarada é aceita", async () => {
  const r = await conferirRaizNaRede(
    "tx_1",
    RAIZ,
    HORIZON_TESTNET,
    horizonteFalso({ status: 200, corpo: tx() }),
    OPERADORA,
  );
  assert.equal(r.ok, true);
});

test("prova sem conta declarada ainda confere a raiz, sem fixar quem assinou", async () => {
  const r = await conferirRaizNaRede(
    "tx_1",
    RAIZ,
    HORIZON_TESTNET,
    horizonteFalso({ status: 200, corpo: tx({ source_account: "GQUALQUERUM" }) }),
    null,
  );
  assert.equal(r.ok, true);
});

test("Horizon público e de teste são endereços distintos", () => {
  assert.notEqual(HORIZON_TESTNET, HORIZON_PUBLIC);
});

test("formato legado é reconhecido e conferido pelo hash do documento", () => {
  const documento = Buffer.from("nota fiscal de dezembro", "utf8");
  const hash = createHash("sha256").update(documento).digest("hex");

  const prova: ProvaLegada = {
    formato: "wave-anchor/legado/v1",
    evento: { condoId: "cond_001", tipo: "COMPROVANTE", hashDocumento: hash },
    ancoragem: { rede: "testnet", txHash: "tx_legado" },
  };

  assert.equal(ehLegada(prova), true);
  assert.equal(verificarProvaLegada(prova, documento).ok, true);
  assert.equal(verificarProvaLegada(prova, Buffer.from("outro")).ok, false);
});
