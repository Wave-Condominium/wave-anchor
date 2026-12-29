import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { conferirCorrente } from "./corrente.js";
import { chaveDoLedger, escreverEntrada, escreverEndereco, lerEndereco, lerEntrada, type Valor } from "./xdr.js";

interface Vetor {
  contratoId: string;
  contaOperadora: string;
  condoId: string;
  lotes: { numero: number; raizHex: string; raizAnteriorHex: string | null }[];
  entradas: { key: string; xdr: string }[];
}

/** Resposta real do RPC da testnet, com os lotes 1 e 2 da homologação. */
const REAL = JSON.parse(
  readFileSync(fileURLToPath(new URL("../../../samples/corrente-testnet.json", import.meta.url)), "utf8"),
) as Vetor;

const CONTRATO = REAL.contratoId;
const OPERADORA = REAL.contaOperadora;
const CONDO = "condo_teste";
const raiz = (n: number) => n.toString(16).padStart(2, "0").repeat(32);

const simbolo = (valor: string): Valor => ({ tipo: "simbolo", valor });
const bytes = (hex: string | null): Valor =>
  hex === null ? { tipo: "vazio" } : { tipo: "bytes", valor: Buffer.from(hex, "hex") };

type Lote = { numero: number; raizHex: string; raizAnteriorHex: string | null };

/** Corrente inteira de `total` lotes. */
const inteira = (total: number): Lote[] =>
  Array.from({ length: total }, (_, i) => ({
    numero: i + 1,
    raizHex: raiz(i + 1),
    raizAnteriorHex: i === 0 ? null : raiz(i),
  }));

/** RPC de mentira: só devolve as entradas pedidas, como o de verdade. */
function rpcCom(entradas: Map<string, string>) {
  return async (_url: string, init?: RequestInit) => {
    const { keys } = JSON.parse(String(init?.body)).params as { keys: string[] };
    assert.ok(keys.length <= 200, "o RPC recusa mais de 200 chaves");
    const entries = keys.filter((k) => entradas.has(k)).map((k) => ({ key: k, xdr: entradas.get(k)! }));
    return Response.json({ jsonrpc: "2.0", id: 1, result: { entries, latestLedger: 1 } });
  };
}

function contratoCom(lotes: Lote[], operadora = OPERADORA) {
  const entradas = new Map<string, string>();
  const por = (chave: Valor, valor: Valor) =>
    entradas.set(chaveDoLedger(CONTRATO, chave), escreverEntrada(CONTRATO, chave, valor));

  por(
    { tipo: "chaveDaInstancia" },
    {
      tipo: "instancia",
      valor: [[{ tipo: "lista", valor: [simbolo("Operator")] }, { tipo: "endereco", valor: operadora }]],
    },
  );
  for (const l of lotes) {
    const numero: Valor = { tipo: "u64", valor: BigInt(l.numero) };
    por(
      { tipo: "lista", valor: [simbolo("Anchor"), { tipo: "texto", valor: CONDO }, numero] },
      {
        tipo: "mapa",
        valor: [
          [simbolo("batch_number"), numero],
          [simbolo("condo_id"), { tipo: "texto", valor: CONDO }],
          [simbolo("event_count"), { tipo: "u32", valor: 1 }],
          [simbolo("merkle_root"), bytes(l.raizHex)],
          [simbolo("prev_root"), bytes(l.raizAnteriorHex)],
        ],
      },
    );
  }
  return rpcCom(entradas);
}

const conferir = (lote: Lote, buscar: Parameters<typeof conferirCorrente>[2], contratoId = CONTRATO) =>
  conferirCorrente({ condoId: CONDO, contratoId, contaOperadora: OPERADORA, lote }, "http://rpc", buscar);

function motivoDaRecusa(r: Awaited<ReturnType<typeof conferirCorrente>>): string {
  assert.equal(r.ok, false);
  assert.equal(Boolean((r as { indisponivel?: boolean }).indisponivel), false, "recusa não é indisponibilidade");
  return (r as { motivo: string }).motivo;
}

test("lê a resposta real da testnet: chaves, lotes e raízes", async () => {
  const r = await conferirCorrente(
    { condoId: REAL.condoId, contratoId: CONTRATO, contaOperadora: OPERADORA, lote: REAL.lotes[1] },
    "http://rpc",
    rpcCom(new Map(REAL.entradas.map((e) => [e.key, e.xdr]))),
  );
  assert.ok(r.ok);
  assert.deepEqual(r.lotes.map(({ numero, raizHex, raizAnteriorHex }) => ({ numero, raizHex, raizAnteriorHex })), REAL.lotes);
});

test("o que o teste escreve em XDR é igual ao que a rede devolve", () => {
  for (const { xdr } of REAL.entradas) {
    const { contratoId, chave, valor } = lerEntrada(xdr);
    // O hash do Wasm não é usado e não é guardado, então a instância fica de fora.
    if (valor.tipo !== "instancia") assert.equal(escreverEntrada(contratoId, chave, valor), xdr);
  }
});

test("endereço com um caractere trocado é recusado", () => {
  for (const e of [CONTRATO, OPERADORA]) {
    const { contrato, bytes: corpo } = lerEndereco(e);
    assert.equal(escreverEndereco(contrato, corpo), e);
    assert.throws(() => lerEndereco(e.slice(0, 10) + (e[10] === "A" ? "B" : "A") + e.slice(11)));
  }
});

test("corrente inteira confere, inclusive com mais de uma página", async () => {
  const lotes = inteira(203);
  const r = await conferir(lotes[2], contratoCom(lotes));
  assert.ok(r.ok);
  assert.equal(r.lotes.length, 203);
});

test("lote faltando é apontado pelo número", async () => {
  const lotes = inteira(5);
  const um = await conferir(lotes[4], contratoCom(lotes.filter((l) => l.numero !== 3)));
  assert.match(motivoDaRecusa(um), /falta o lote 3:/);

  const dois = await conferir(lotes[4], contratoCom(lotes.filter((l) => l.numero !== 1 && l.numero !== 3)));
  assert.match(motivoDaRecusa(dois), /faltam os lotes 1, 3:/);
});

test("lote que não aponta para a raiz do anterior quebra a corrente", async () => {
  const trocada = inteira(4);
  trocada[2].raizAnteriorHex = raiz(99);
  assert.match(motivoDaRecusa(await conferir(trocada[0], contratoCom(trocada))), /o lote 3 aponta para a raiz 6363/);

  const semAnterior = inteira(2);
  semAnterior[1].raizAnteriorHex = null;
  assert.match(motivoDaRecusa(await conferir(semAnterior[0], contratoCom(semAnterior))), /aponta para a raiz nenhuma/);
});

test("lote 1 com raiz anterior denuncia lote omitido antes dele", async () => {
  const lotes = inteira(1);
  lotes[0].raizAnteriorHex = raiz(77);
  assert.match(motivoDaRecusa(await conferir(lotes[0], contratoCom(lotes))), /lote 1 declara uma raiz anterior/);
});

test("lote da prova ausente ou diferente do contrato é recusado", async () => {
  const lotes = inteira(2);
  const ausente = { numero: 3, raizHex: raiz(3), raizAnteriorHex: raiz(2) };
  assert.match(motivoDaRecusa(await conferir(ausente, contratoCom(lotes))), /lote 3 da prova não está/);
  const outro = { ...lotes[1], raizHex: raiz(50) };
  assert.match(motivoDaRecusa(await conferir(outro, contratoCom(lotes))), /diferente do lote da prova/);
});

test("contrato de outra conta, inexistente ou com endereço inválido é recusado", async () => {
  const lotes = inteira(1);
  const alheia = escreverEndereco(false, Buffer.alloc(32, 7));
  assert.match(motivoDaRecusa(await conferir(lotes[0], contratoCom(lotes, alheia))), /pertence a G/);
  assert.match(motivoDaRecusa(await conferir(lotes[0], rpcCom(new Map()))), /não existe nesta rede/);
  assert.match(motivoDaRecusa(await conferir(lotes[0], contratoCom(lotes), "CABC")), /endereço válido/);
});

test("contrato de outro tipo é recusa, não indisponibilidade", async () => {
  const chave: Valor = { tipo: "chaveDaInstancia" };
  // Instância de token nativo: executável de tipo 1, sem Wasm e sem dados.
  const token = Buffer.concat([
    Buffer.from(escreverEntrada(CONTRATO, chave, { tipo: "vazio" }), "base64").subarray(0, -4),
    Buffer.from([0, 0, 0, 19, 0, 0, 0, 1, 0, 0, 0, 0]),
  ]).toString("base64");
  const r = await conferir(inteira(1)[0], rpcCom(new Map([[chaveDoLedger(CONTRATO, chave), token]])));
  assert.match(motivoDaRecusa(r), /não é um anchor-registry/);
});

test("RPC fora do ar, com erro ou ilegível não vira corrente quebrada", async () => {
  const falhas: Parameters<typeof conferirCorrente>[2][] = [
    async () => {
      throw new Error("ECONNREFUSED");
    },
    async () => new Response("", { status: 503 }),
    async () => new Response("<html>"),
    async () => Response.json({ jsonrpc: "2.0", id: 1, error: { code: -32600 } }),
    async () => Response.json({ jsonrpc: "2.0", id: 1, result: { entries: [{ key: "", xdr: "AAAA" }] } }),
  ];
  for (const falha of falhas) {
    const r = await conferir(inteira(1)[0], falha);
    assert.equal(r.ok, false);
    assert.equal((r as { indisponivel?: boolean }).indisponivel, true);
  }
});
