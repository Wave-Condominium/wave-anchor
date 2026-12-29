# wave-anchor

Camada de registros verificáveis da [Wave Condominium](https://github.com/Wave-Condominium)
na Stellar: contrato Soroban de âncoras, lotes por árvore de Merkle e verificador
público.

O Wave registra atos de governança condominial (atas, votações, comprovantes de
pagamento, ordens de serviço e propostas) de modo que qualquer pessoa possa conferir
depois que nada foi alterado.

Este repositório é aberto de propósito. A promessa do produto é que o morador, o
síndico, o auditor ou o juiz consigam conferir sozinhos, sem pedir nada à Wave. Essa
conferência só vale se o código que a faz puder ser lido e executado por quem duvida.
O aplicativo da Wave é privado e não está aqui.

> Escopo atual: **testnet**. Mainnet está fora do escopo deste ciclo.

## Estrutura

```
contracts/anchor-registry/   contrato Soroban (Rust, soroban-sdk 30)
packages/merkle/             vetores de teste compartilhados + implementação de referência em Rust
packages/verifier/           verificador em linha de comando (TypeScript)
samples/                     lote de exemplo e prova exportada, em JSON
docs/adr/                    decisões de arquitetura
deployments/                 contract ID e hash de deploy por rede (gerado pelo deploy)
evidence/                    saída de testes e logs de deploy
scripts/                     deploy
```

## Como funciona, em uma página

Cada ato de governança vira um **evento verificável** no banco da Wave, com um
conteúdo canônico e um hash reproduzível.

Os eventos pendentes de um condomínio são agrupados num **lote**, que fecha ao
primeiro de dois gatilhos: uma hora desde o evento mais antigo, ou 256 eventos. As
folhas do lote formam uma árvore de Merkle, e só a **raiz** vai para a rede.

A raiz é registrada em **duas transações**: uma invoca `anchor_batch` no contrato e
outra leva a raiz em `memo_hash`. São duas porque o protocolo exige `MEMO_NONE` em
transação que contém `InvokeHostFunction`.

Para cada evento, a Wave guarda a **prova de inclusão**: o caminho que liga a folha
daquele evento à raiz do lote. Com o documento, o conteúdo canônico, o sal e a prova,
o verificador recalcula tudo e confere a raiz na rede, sem falar com a Wave.

### O que nunca vai para a rede

Nenhum dado pessoal. A rede vê raiz, identificador do condomínio, contagem de eventos
e período. Quem votou o quê fica no banco da Wave; da votação, a folha leva o
resultado e o hash da lista de votos.

Cada evento tem um sal de 32 bytes que também fica só no banco. Sem ele, um voto de
duas opções seria adivinhável por força bruta a partir do hash, que é público e
permanente.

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
como vieram, e quem confere a corrente é o verificador. Ele rejeita, com erro
explícito, lote já ancorado (`1`), raiz já ancorada no condomínio (`2`) e lote vazio
(`3`). Uma consulta sem resultado devolve `AnchorNotFound` (`4`).

Os erros `1` e `2` significam "já está feito" para quem chama: eles aparecem quando a
invocação passou e o registro do lado do produto falhou, então a retentativa os trata
como sucesso.

`period` é um intervalo ISO 8601 em UTC, início e fim separados por barra:
`2026-12-04T14:02:11.000Z/2026-12-05T11:20:00.000Z`.

## Formato da folha e da árvore (`wave-anchor/merkle/v1`)

```
folha      = SHA-256(0x00 ‖ condo_id ‖ 0x1f ‖ seq ‖ 0x1f ‖ tipo ‖ 0x1f ‖ sal ‖ 0x1f ‖ conteudo_canonico)
nó interno = SHA-256(0x01 ‖ filho_esquerdo ‖ filho_direito)
```

Como cada campo entra:

- `condo_id`, `tipo` e `conteudo_canonico` em UTF-8.
- `seq` como **texto decimal** em UTF-8, não como inteiro binário.
- `sal` como os **32 bytes crus**, não em hexadecimal.
- No nó interno, os filhos em **bytes crus**, não em hexadecimal.

Quatro detalhes que não são decoração:

- **Prefixos distintos** para folha (`0x00`) e nó interno (`0x01`). Com o mesmo
  prefixo, um nó interno pode ser apresentado como folha e dá para forjar prova de
  inclusão de um evento que nunca existiu.
- **Separador `0x1f` entre campos**, para que `("ab","c")` e `("a","bc")` não
  produzam a mesma pré-imagem. Sem ele, `condo_id` "cond_0011" com `seq` 2 colidiria
  com "cond_001" e `seq` 12.
- **Nó ímpar sobe de nível sem ser duplicado.** Duplicar o último nó é o
  CVE-2012-2459 do Bitcoin, que permite duas árvores diferentes com a mesma raiz.
- **Conteúdo canônico** é JSON com chaves ordenadas em todos os níveis, sem espaço
  supérfluo, em UTF-8. A ordenação é por unidade de código UTF-16, que é o critério
  da comparação de string em JavaScript; só difere da ordem por bytes em chaves fora
  do BMP.

**Quem assinou a âncora faz parte da prova.** A prova exportada declara a conta
operadora esperada, e o verificador recusa uma âncora assinada por outra conta. Sem
isso, qualquer pessoa enviaria da própria conta uma transação com o memo certo e
montaria uma prova que passaria: um ato de governança forjado com aparência de
registro da Wave.

**Número fracionário não entra no conteúdo canônico.** Valem string, booleano, nulo,
inteiro, array e objeto. Igualar a formatação de número do JavaScript em outra
linguagem é frágil, por causa de expoente, zero negativo e arredondamento; valor
monetário vai como string (`"valor": "3420.00"`).

[`packages/merkle/merkle.vectors.json`](packages/merkle/merkle.vectors.json) é a
fonte da verdade: se esta descrição e os vetores divergirem, os vetores estão certos.
Toda implementação, em qualquer linguagem, tem de reproduzir esses valores.

## Verificador

[`packages/verifier/`](packages/verifier/) confere um ato a partir da prova exportada,
sem falar com a Wave.

```sh
cd packages/verifier && npm install && npm run build
npm run verificar-exemplo
```

Com `--corrente`, confere também se os lotes do condomínio formam uma corrente inteira no
contrato, e aponta lote faltando.

Sai com 0 quando confere, 1 quando não confere e 3 quando a rede não respondeu.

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

O endereço em `OPERATOR_ADDRESS` entra no construtor e **não pode ser trocado depois**:
tem de ser a conta operadora da Wave que vai receber os signatários da multisig.
Errar significa redeploy e contract ID novo.

## Reset da testnet

A testnet é reiniciada periodicamente, e quando isso acontece o contrato e as
transações somem. Nenhum registro é perdido, porque a prova completa fica no banco do
produto; o que se perde é a prova pública, que precisa ser refeita.

O procedimento está em [`docs/reset-testnet.md`](docs/reset-testnet.md).

## Evidências

[`evidence/README.md`](evidence/README.md) indexa o que o SOW exige por entregável e
onde cada item está, incluindo o que ainda falta e por quê.

## Licença

[Apache-2.0](LICENSE)
