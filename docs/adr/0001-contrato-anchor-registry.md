# ADR 0001: contrato `anchor-registry`

- Status: proposto, aguardando revisão antes do deploy na testnet
- Data: 2026-12-07
- Relacionados: ADR 0005 (corrente de lotes sem validação on-chain) e ADR 0006
  (formato da folha e da árvore), ambos no repositório do produto

## Contexto

O Instaward 2 ancora lotes de eventos de governança condominial: o backend agrupa
eventos de um condomínio numa árvore de Merkle (formato do ADR 0006) e só a raiz vai
para a rede Stellar. Este contrato é o registro on-chain dessas raízes.

Restrições vindas do produto:

- Só a conta operadora da Wave assina. O usuário final não vê a blockchain.
- Nenhum dado pessoal vai para a rede: só identificador do condomínio, hashes e
  contagens.
- O ADR 0005 decidiu que o contrato **não valida a sequência** dos lotes. Número do
  lote e raiz anterior são dado, não regra; quem confere a corrente é o verificador,
  fora da rede. Validar on-chain serializaria a fila de ancoragem: um lote que
  falhasse travaria o seguinte.

## Decisão

### Interface

```
__constructor(operator: Address)
anchor_batch(condo_id: String, batch_number: u64, merkle_root: BytesN<32>,
             prev_root: Option<BytesN<32>>, event_count: u32, period: String) -> Anchor
get_anchor(condo_id: String, batch_number: u64) -> Result<Anchor, Error>
get_anchor_by_root(condo_id: String, merkle_root: BytesN<32>) -> Result<Anchor, Error>
operator() -> Address
```

`anchor_batch` recebe `batch_number` e `prev_root` explicitamente, além dos quatro
campos listados no pedido original. A alternativa seria o contrato numerar os lotes e
lembrar a última raiz de cada condomínio. Ela foi descartada porque:

1. Se o lote 5 falhar e o backend seguir com o 6, um contador on-chain gravaria o 6
   como "5". O número on-chain e o do banco do produto divergiriam, e a corrente que o
   verificador segue deixaria de bater com as provas emitidas.
2. Manter "último lote por condomínio" é justamente o estado que o ADR 0005 quer
   evitar.

Com os valores vindos do backend, o contrato só grava o que recebe, e a corrente
on-chain é a mesma do banco.

### Autorização

O endereço operador é passado no construtor, no deploy, e fica no storage de
instância. Ele não aparece no código. `anchor_batch` chama
`operator.require_auth()`. A multisig da semana 3 é configurada nos signatários e
limiares da própria conta operadora, então o contrato não muda por causa dela.

### O que o contrato rejeita

O contrato não valida ordem, lacunas nem a raiz anterior. Ele rejeita apenas o que
quebraria a imutabilidade ou a consulta:

| Erro | Código | Quando |
|---|---|---|
| `BatchAlreadyAnchored` | 1 | já existe âncora para `(condo_id, batch_number)`. Uma âncora nunca é sobrescrita. |
| `RootAlreadyAnchored` | 2 | a mesma raiz já foi ancorada para o condomínio. Evita dupla ancoragem num retry e mantém `get_anchor_by_root` sem ambiguidade. |
| `EmptyBatch` | 3 | `event_count == 0`. Um lote vazio não tem raiz válida. |
| `AnchorNotFound` | 4 | consulta sem resultado. |

Um retry de um lote que já entrou falha com erro explícito, nunca com sucesso
silencioso. O backend trata `BatchAlreadyAnchored` ou `RootAlreadyAnchored` lendo a
âncora com `get_anchor` e comparando a raiz.

Como as folhas incluem o `condo_id` (ADR 0006), raízes de condomínios diferentes não
colidem na prática. A unicidade da raiz é, portanto, por condomínio.

### Evento

Cada âncora emite um único evento `batch_anchored`:

- tópicos: `"batch_anchored"`, `condo_id`, `batch_number`
- dados (map): `merkle_root`, `prev_root`, `event_count`, `period`

Os tópicos permitem indexar por condomínio e por lote sem ler o storage.

### Armazenamento e TTL

- Instância: endereço operador.
- Persistente: `Anchor(condo_id, batch_number) -> Anchor` e
  `Root(condo_id, merkle_root) -> batch_number`.
- Toda escrita estende o TTL das entradas e da instância ao máximo da rede. Se uma
  entrada for arquivada, ela pode ser restaurada (`stellar contract restore`) sem
  perda. O evento e a transação continuam como registro independente.

A âncora guarda também o `ledger` e o `timestamp` do fechamento, para o verificador
mostrar quando o lote entrou na rede.

### Configuração

O contract ID resultante do deploy fica em `deployments/<rede>.json` e nas
variáveis de ambiente do backend, nunca no código. A chave da conta operadora fica
no SSM, por ambiente, e nunca entra neste repositório.

## Consequências

- A fila de ancoragem pode seguir mesmo com lotes falhos, conforme o ADR 0005.
- O verificador tem de conferir a corrente: número contíguo e `prev_root` igual à
  raiz do lote anterior. Uma lacuna é visível, mas o contrato não a impede.
- A assinatura de `anchor_batch` tem seis parâmetros em vez de quatro. O serviço de
  lotes precisa enviar `batch_number` e `prev_root`, que ele já tem no banco.
- Não há função de troca de operador. A rotação de chaves é feita na conta
  operadora (signatários e limiares). Trocar o endereço exigiria um novo deploy e
  um novo ADR.
