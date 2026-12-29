/**
 * O mínimo de XDR para ler o estado do `anchor-registry` sem o SDK da Stellar:
 * o verificador não tem dependências, para que auditar a ferramenta seja ler
 * só este repositório. Tipo fora do que o contrato usa é erro, nunca palpite.
 */

const CONTRACT_DATA = 6;
const PERSISTENTE = 1;
const ALFABETO = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

/** A entrada é legível, mas usa algo que o `anchor-registry` não usa. */
export class TipoInesperado extends Error {}

export type Valor =
  | { tipo: "vazio" }
  | { tipo: "u32"; valor: number }
  | { tipo: "u64"; valor: bigint }
  | { tipo: "bytes"; valor: Buffer }
  | { tipo: "texto"; valor: string }
  | { tipo: "simbolo"; valor: string }
  | { tipo: "lista"; valor: Valor[] }
  | { tipo: "mapa"; valor: [Valor, Valor][] }
  | { tipo: "endereco"; valor: string }
  | { tipo: "chaveDaInstancia" }
  | { tipo: "instancia"; valor: [Valor, Valor][] };

function crc16(dados: Buffer): number {
  let crc = 0;
  for (const byte of dados) {
    crc ^= byte << 8;
    for (let i = 0; i < 8; i += 1) crc = crc & 0x8000 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
  }
  return crc;
}

/** Endereço público (`G...` conta, `C...` contrato) para os 32 bytes dele. */
export function lerEndereco(endereco: string): { contrato: boolean; bytes: Buffer } {
  const saida: number[] = [];
  let acumulado = 0;
  let bits = 0;
  for (const letra of endereco) {
    const n = ALFABETO.indexOf(letra);
    if (n < 0) throw new Error(`endereço inválido: ${endereco}`);
    acumulado = ((acumulado << 5) | n) & 0xffff;
    bits += 5;
    if (bits >= 8) {
      bits -= 8;
      saida.push((acumulado >> bits) & 0xff);
    }
  }
  const tudo = Buffer.from(saida);
  const versao = tudo[0];
  if (
    endereco.length !== 56 ||
    (versao !== 6 << 3 && versao !== 2 << 3) ||
    crc16(tudo.subarray(0, 33)) !== tudo.readUInt16LE(33)
  ) {
    throw new Error(`endereço inválido: ${endereco}`);
  }
  return { contrato: versao === 2 << 3, bytes: tudo.subarray(1, 33) };
}

export function escreverEndereco(contrato: boolean, bytes: Buffer): string {
  const corpo = Buffer.concat([Buffer.from([contrato ? 2 << 3 : 6 << 3]), bytes]);
  const soma = Buffer.alloc(2);
  soma.writeUInt16LE(crc16(corpo));
  let texto = "";
  let acumulado = 0;
  let bits = 0;
  for (const byte of Buffer.concat([corpo, soma])) {
    acumulado = ((acumulado << 8) | byte) & 0xffff;
    bits += 8;
    while (bits >= 5) {
      bits -= 5;
      texto += ALFABETO[(acumulado >> bits) & 31];
    }
  }
  return texto;
}

function u32(n: number): Buffer {
  const b = Buffer.alloc(4);
  b.writeUInt32BE(n);
  return b;
}

function opaco(dados: Buffer): Buffer {
  return Buffer.concat([u32(dados.length), dados, Buffer.alloc((4 - (dados.length % 4)) % 4)]);
}

function pares(itens: [Valor, Valor][]): Buffer {
  return Buffer.concat([u32(1), u32(itens.length), ...itens.flatMap(([c, v]) => [escreverValor(c), escreverValor(v)])]);
}

function enderecoXdr(endereco: string): Buffer {
  const { contrato, bytes } = lerEndereco(endereco);
  return contrato ? Buffer.concat([u32(1), bytes]) : Buffer.concat([u32(0), u32(0), bytes]);
}

export function escreverValor(v: Valor): Buffer {
  switch (v.tipo) {
    case "vazio":
      return u32(1);
    case "u32":
      return Buffer.concat([u32(3), u32(v.valor)]);
    case "u64": {
      const b = Buffer.alloc(8);
      b.writeBigUInt64BE(v.valor);
      return Buffer.concat([u32(5), b]);
    }
    case "bytes":
      return Buffer.concat([u32(13), opaco(v.valor)]);
    case "texto":
      return Buffer.concat([u32(14), opaco(Buffer.from(v.valor, "utf8"))]);
    case "simbolo":
      return Buffer.concat([u32(15), opaco(Buffer.from(v.valor, "utf8"))]);
    case "lista":
      return Buffer.concat([u32(16), u32(1), u32(v.valor.length), ...v.valor.map(escreverValor)]);
    case "mapa":
      return Buffer.concat([u32(17), pares(v.valor)]);
    case "endereco":
      return Buffer.concat([u32(18), enderecoXdr(v.valor)]);
    case "instancia":
      return Buffer.concat([u32(19), u32(0), Buffer.alloc(32), pares(v.valor)]);
    case "chaveDaInstancia":
      return u32(20);
  }
}

class Leitor {
  private pos = 0;
  constructor(private readonly dados: Buffer) {}

  fixo(tamanho: number): Buffer {
    if (this.pos + tamanho > this.dados.length) throw new Error("XDR terminou antes da hora");
    const parte = this.dados.subarray(this.pos, this.pos + tamanho);
    this.pos += tamanho;
    return parte;
  }
  u32(): number {
    return this.fixo(4).readUInt32BE();
  }
  opaco(): Buffer {
    const tamanho = this.u32();
    const parte = this.fixo(tamanho);
    this.fixo((4 - (tamanho % 4)) % 4);
    return parte;
  }
  endereco(): string {
    const tipo = this.u32();
    if (tipo === 1) return escreverEndereco(true, this.fixo(32));
    if (tipo === 0 && this.u32() === 0) return escreverEndereco(false, this.fixo(32));
    throw new Error("tipo de endereço desconhecido");
  }
  itens<T>(ler: () => T): T[] {
    if (this.u32() === 0) return [];
    const total = this.u32();
    const lista: T[] = [];
    for (let i = 0; i < total; i += 1) lista.push(ler());
    return lista;
  }
  pares(): [Valor, Valor][] {
    return this.itens(() => [this.valor(), this.valor()]);
  }
  valor(): Valor {
    const tipo = this.u32();
    switch (tipo) {
      case 1:
        return { tipo: "vazio" };
      case 3:
        return { tipo: "u32", valor: this.u32() };
      case 5:
        return { tipo: "u64", valor: this.fixo(8).readBigUInt64BE() };
      case 13:
        return { tipo: "bytes", valor: this.opaco() };
      case 14:
        return { tipo: "texto", valor: this.opaco().toString("utf8") };
      case 15:
        return { tipo: "simbolo", valor: this.opaco().toString("utf8") };
      case 16:
        return { tipo: "lista", valor: this.itens(() => this.valor()) };
      case 17:
        return { tipo: "mapa", valor: this.pares() };
      case 18:
        return { tipo: "endereco", valor: this.endereco() };
      case 19:
        if (this.u32() !== 0) throw new TipoInesperado("o contrato não é um programa Wasm");
        this.fixo(32);
        return { tipo: "instancia", valor: this.pares() };
      case 20:
        return { tipo: "chaveDaInstancia" };
      default:
        throw new TipoInesperado(`tipo de valor não esperado: ${tipo}`);
    }
  }
}

/** `LedgerKey` de um dado persistente do contrato, em base64. */
export function chaveDoLedger(contratoId: string, chave: Valor): string {
  return Buffer.concat([u32(CONTRACT_DATA), enderecoXdr(contratoId), escreverValor(chave), u32(PERSISTENTE)]).toString(
    "base64",
  );
}

/** `LedgerEntryData` de um dado do contrato, em base64. */
export function escreverEntrada(contratoId: string, chave: Valor, valor: Valor): string {
  return Buffer.concat([
    u32(CONTRACT_DATA),
    u32(0),
    enderecoXdr(contratoId),
    escreverValor(chave),
    u32(PERSISTENTE),
    escreverValor(valor),
  ]).toString("base64");
}

export function lerEntrada(base64: string): { contratoId: string; chave: Valor; valor: Valor } {
  const leitor = new Leitor(Buffer.from(base64, "base64"));
  if (leitor.u32() !== CONTRACT_DATA || leitor.u32() !== 0) throw new Error("a entrada não é dado de contrato");
  const contratoId = leitor.endereco();
  const chave = leitor.valor();
  leitor.u32();
  return { contratoId, chave, valor: leitor.valor() };
}
