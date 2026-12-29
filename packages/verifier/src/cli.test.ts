import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const CLI = fileURLToPath(new URL("./cli.js", import.meta.url));
const EXEMPLO = fileURLToPath(new URL("../../../samples/prova-exemplo.json", import.meta.url));

/** Porta 9 local: a conexão é recusada na hora, sem depender de internet. */
const REDE_FORA = ["--horizon", "http://127.0.0.1:9"];

function rodar(mudar: (prova: any) => void, args: string[]) {
  const pasta = mkdtempSync(join(tmpdir(), "wave-verify-"));
  try {
    const prova = JSON.parse(readFileSync(EXEMPLO, "utf8"));
    prova.ancoragem.txHash = "ab".repeat(32);
    mudar(prova);
    const caminho = join(pasta, "prova.json");
    writeFileSync(caminho, JSON.stringify(prova));
    const r = spawnSync(process.execPath, [CLI, caminho, ...args], { encoding: "utf8" });
    return { codigo: r.status, saida: r.stdout + r.stderr };
  } finally {
    rmSync(pasta, { recursive: true, force: true });
  }
}

test("rede fora do ar: não dá para conferir, e nunca 'não confere'", () => {
  const r = rodar(() => {}, REDE_FORA);
  assert.equal(r.codigo, 3);
  assert.match(r.saida, /NÃO DÁ PARA CONFERIR AGORA/);
  assert.doesNotMatch(r.saida, /NÃO CONFERE/);
});

test("conteúdo adulterado é recusado mesmo com a rede fora do ar", () => {
  const r = rodar((p) => {
    p.evento.conteudoCanonico = p.evento.conteudoCanonico.replace("{", '{"x":1,');
  }, REDE_FORA);
  assert.equal(r.codigo, 1);
  assert.match(r.saida, /NÃO CONFERE/);
});

test("--corrente não combina com --offline nem com âncora legada", () => {
  assert.equal(rodar(() => {}, ["--corrente", "--offline"]).codigo, 2);
  const legada = rodar((p) => {
    delete p.lote;
    p.formato = "wave-anchor/legado/v1";
  }, ["--corrente"]);
  assert.equal(legada.codigo, 2);
  assert.match(legada.saida, /legada/);
});

test("--corrente na rede pública exige --rpc", () => {
  const r = rodar((p) => {
    p.ancoragem.rede = "public";
  }, ["--corrente"]);
  assert.equal(r.codigo, 2);
  assert.match(r.saida, /--rpc/);
});
