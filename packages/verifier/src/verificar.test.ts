import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { calcularFolha, calcularRaiz, combinarNos } from "./merkle.js";
import { verificarProvaExportada, type ProvaExportada } from "./verificar.js";

const RAIZ_REPO = new URL("../../../", import.meta.url);
const ler = (caminho: string) => JSON.parse(readFileSync(new URL(caminho, RAIZ_REPO), "utf8"));

const vetores = ler("packages/merkle/merkle.vectors.json") as {
  folhas: { nome: string; evento: Record<string, unknown>; folhaHex: string }[];
  arvores: { nome: string; folhas: string[]; raizHex: string }[];
};

function provaDeExemplo(): ProvaExportada {
  return ler("samples/prova-exemplo.json") as ProvaExportada;
}

test("reproduz as folhas dos vetores compartilhados", () => {
  for (const v of vetores.folhas) {
    const evento = v.evento as { conteudo: unknown } & Record<string, unknown>;
    const conteudoCanonico = JSON.stringify(ordenar(evento.conteudo));
    assert.equal(
      calcularFolha({
        condoId: evento.condoId as string,
        seq: evento.seq as number,
        tipo: evento.tipo as string,
        salHex: evento.salHex as string,
        conteudoCanonico,
      }),
      v.folhaHex,
      v.nome,
    );
  }
});

test("reproduz as raízes dos vetores compartilhados", () => {
  for (const v of vetores.arvores) {
    assert.equal(calcularRaiz(v.folhas), v.raizHex, v.nome);
  }
});

test("folha e nó interno não colidem", () => {
  const folha = vetores.folhas[0].folhaHex;
  assert.notEqual(combinarNos(folha, folha), folha);
});

test("confere o lote de exemplo, sem rede", () => {
  const veredito = verificarProvaExportada(provaDeExemplo());
  assert.equal(veredito.ok, true);
  assert.deepEqual(veredito.conferido, [
    "o conteúdo e o sal reproduzem a folha registrada",
    "a prova de inclusão leva à raiz do lote",
  ]);
});

test("recusa conteúdo adulterado", () => {
  const prova = provaDeExemplo();
  prova.evento.conteudoCanonico = prova.evento.conteudoCanonico.replace("3420.00", "9999.00");
  const veredito = verificarProvaExportada(prova);
  assert.equal(veredito.ok, false);
  assert.match((veredito as { motivo: string }).motivo, /alterado/);
});

test("recusa sal trocado", () => {
  const prova = provaDeExemplo();
  prova.evento.salHex = "ff".repeat(32);
  assert.equal(verificarProvaExportada(prova).ok, false);
});

test("recusa prova que não leva à raiz", () => {
  const prova = provaDeExemplo();
  prova.prova.caminho = prova.prova.caminho.map((p) => ({ ...p, hashHex: "ab".repeat(32) }));
  const veredito = verificarProvaExportada(prova);
  assert.equal(veredito.ok, false);
  assert.match((veredito as { motivo: string }).motivo, /não está neste lote/);
});

test("recusa raiz trocada no arquivo", () => {
  const prova = provaDeExemplo();
  prova.lote.raizHex = "cd".repeat(32);
  assert.equal(verificarProvaExportada(prova).ok, false);
});

test("confere o documento quando ele é apresentado", () => {
  const prova = provaDeExemplo();
  const documento = Buffer.from("conteúdo da nota fiscal", "utf8");
  const hash = createHash("sha256").update(documento).digest("hex");
  prova.evento.conteudoCanonico = prova.evento.conteudoCanonico.replace(
    /"comprovanteHash":"[0-9a-f]{64}"/,
    `"comprovanteHash":"${hash}"`,
  );
  prova.evento.hashFolha = calcularFolha(prova.evento);
  prova.lote.raizHex = recalcularRaiz(prova);

  const veredito = verificarProvaExportada(prova, documento);
  assert.equal(veredito.ok, true);
  assert.ok(veredito.conferido[0].includes("documento confere"));
});

test("recusa documento que não é o registrado", () => {
  const veredito = verificarProvaExportada(provaDeExemplo(), Buffer.from("outro arquivo"));
  assert.equal(veredito.ok, false);
  assert.match((veredito as { motivo: string }).motivo, /não aparece no conteúdo registrado/);
});

function recalcularRaiz(prova: ProvaExportada): string {
  let atual = prova.evento.hashFolha;
  for (const passo of prova.prova.caminho) {
    atual =
      passo.lado === "direita"
        ? combinarNos(atual, passo.hashHex)
        : combinarNos(passo.hashHex, atual);
  }
  return atual;
}

function ordenar(valor: unknown): unknown {
  if (Array.isArray(valor)) return valor.map(ordenar);
  if (valor !== null && typeof valor === "object") {
    return Object.fromEntries(
      Object.entries(valor as Record<string, unknown>)
        .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
        .map(([k, v]) => [k, ordenar(v)]),
    );
  }
  return valor;
}
