# wave-anchor

Camada Stellar do registro verificável do [Wave Condominium](https://github.com/Wave-Condominium).

O Wave registra atos de governança condominial (atas, votações, comprovantes de
pagamento, ordens de serviço e propostas) de modo que qualquer pessoa possa conferir
depois que nada foi alterado. Os eventos de cada condomínio são agrupados em lotes. Cada
lote vira uma árvore de Merkle e só a raiz vai para a rede Stellar. Nenhum dado pessoal
vai para a rede, apenas hashes e raízes. Só a conta operadora da Wave assina.

> Escopo atual: **testnet**. Mainnet está fora do escopo deste ciclo.

## Estrutura

```
contracts/anchor-registry/   contrato Soroban (Rust, soroban-sdk 30)
packages/merkle/             vetores de teste compartilhados + implementação de referência em Rust
packages/verifier/           CLI de verificação em TypeScript (a seguir)
samples/                     lote de exemplo em JSON (a seguir)
docs/adr/                    decisões de arquitetura
deployments/                 contract ID e hash de deploy por rede (gerado pelo deploy)
evidence/                    saída de testes e logs de deploy
scripts/                     deploy
```

## Contrato `anchor-registry`

Detalhes e justificativas em [`docs/adr/0001-contrato-anchor-registry.md`](docs/adr/0001-contrato-anchor-registry.md).

| Função | Quem chama | O que faz |
|---|---|---|
| `__constructor(operator)` | deploy | grava o endereço operador |
| `anchor_batch(condo_id, batch_number, merkle_root, prev_root, event_count, period)` | só o operador (`require_auth`) | grava a âncora e emite o evento `batch_anchored` |
| `get_anchor(condo_id, batch_number)` | qualquer um | devolve a âncora, com número e raiz anterior |
| `get_anchor_by_root(condo_id, merkle_root)` | qualquer um | localiza a âncora a partir da raiz |
| `operator()` | qualquer um | endereço operador |

O contrato **não valida a sequência** dos lotes: número e raiz anterior são gravados
como vieram, e quem confere a corrente é o verificador (ADR 0005 do produto). Ele
rejeita, com erro explícito, lote já ancorado (`1`), raiz já ancorada no condomínio
(`2`) e lote vazio (`3`). Uma consulta sem resultado devolve `AnchorNotFound` (`4`).

## Formato da folha e da árvore (`wave-anchor/merkle/v1`)

- Folha: `SHA-256(0x00 ‖ condo_id ‖ 0x1f ‖ seq ‖ 0x1f ‖ tipo ‖ 0x1f ‖ sal ‖ 0x1f ‖ conteudo_canonico)`.
  O `seq` entra em texto decimal e o `sal` em 32 bytes crus, que nunca vão para a rede.
- Nó interno: `SHA-256(0x01 ‖ esquerdo ‖ direito)`, com os filhos em bytes.
- O nó ímpar sobe de nível sem ser duplicado, para evitar o CVE-2012-2459.
- Conteúdo canônico: JSON com chaves ordenadas em todos os níveis (por unidade UTF-16,
  como o `sort()` do JavaScript), sem espaço, UTF-8.

[`packages/merkle/merkle.vectors.json`](packages/merkle/merkle.vectors.json) é a fonte
da verdade. Toda implementação (o produto em TypeScript, o crate `wave-merkle` em Rust e
o verificador) tem de reproduzir esses valores.

## Desenvolvimento

Requisitos: Rust estável com o target `wasm32v1-none`, e o [Stellar CLI](https://developers.stellar.org/docs/tools/cli).

```sh
cargo test --workspace                          # contrato + vetores de Merkle
stellar contract build --package anchor-registry
```

## Deploy (testnet)

O deploy só acontece depois da revisão do contrato. A chave da conta operadora fica no
SSM, por ambiente, e nunca entra neste repositório.

```sh
STELLAR_ACCOUNT=<identidade ou chave vinda do SSM> \
OPERATOR_ADDRESS=G... \
./scripts/deploy-testnet.sh
```

O script roda os testes, compila e faz o deploy. Depois grava o contract ID, o hash
do WASM e o hash da transação em `deployments/testnet.json`, e o log em `evidence/`.
O backend lê o contract ID da configuração dele, nunca do código.

## Licença

[Apache-2.0](LICENSE)
