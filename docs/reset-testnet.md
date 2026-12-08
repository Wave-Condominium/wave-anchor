# Procedimento: reset da testnet

A testnet da Stellar é reiniciada periodicamente. Quando isso acontece, as contas, os
contratos e as transações somem. Este documento diz o que sobrevive, o que precisa ser
refeito e em que ordem.

Não é hipótese remota: a rede de teste é reiniciada pela própria Stellar, por
anúncio, e o Instaward 2 roda inteiro nela.

## O que sobrevive e o que não

| Item | Sobrevive ao reset? |
|---|---|
| Conteúdo canônico, sal, folha e prova de inclusão, no banco da Wave | sim |
| Raiz do lote, no banco | sim |
| Transação do `memo_hash` | **não** |
| Contrato implantado e âncoras dentro dele | **não** |
| Conta operadora e saldo | **não** |

A consequência prática é a que importa: **nenhum registro é perdido**. O que se perde
é a prova pública de que ele existia naquele momento. Por isso a prova completa fica
no banco e o verificador aceita conferir offline, apontando que a âncora precisa ser
refeita.

## Como o verificador se comporta

Depois do reset, rodar o verificador contra uma prova antiga devolve:

```
NÃO CONFERE: a transação da âncora não existe nesta rede.
Se a testnet foi reiniciada, a raiz precisa ser reancorada.
```

Isso é correto e desejado: a verificação não pode dizer "confere" quando a prova
pública sumiu. O conteúdo continua íntegro, e `--offline` demonstra isso.

## Procedimento

### 1. Confirmar que foi reset, e não outro problema

Antes de refazer qualquer coisa, elimine a hipótese de erro de configuração, que é
mais comum e tem conserto mais barato.

```sh
curl -s https://horizon-testnet.stellar.org/ | head -5
```

Se o Horizon responde mas a conta operadora não existe, foi reset.

### 2. Recriar e financiar a conta operadora

```sh
stellar keys generate wave-operadora --network testnet --fund
stellar keys address wave-operadora
```

Guarde a chave no SSM, por ambiente, nunca em arquivo. Reaplique a multisig conforme
o ADR 0008 do produto: backend com peso 1, três chaves de administração com peso 2,
mestra com peso 0, limiares 1/1/4.

### 3. Reimplantar o contrato

```sh
rm deployments/testnet.json
STELLAR_ACCOUNT=wave-operadora OPERATOR_ADDRESS=<G... da nova conta> ./scripts/deploy-testnet.sh
```

O contract ID será **diferente**. Atualize `WAVE_ANCHOR_CONTRACT_ID` na configuração
do produto, por ambiente.

### 4. Reancorar os lotes

Marque os lotes como pendentes de novo, para a fila refazer as duas pernas de
ancoragem. No banco do produto:

```sql
UPDATE "LoteAncoragem"
SET status = 'PENDENTE', "txHash" = NULL, "contratoTxHash" = NULL,
    "contratoId" = NULL, "stellarExplorerUrl" = NULL, "ancoradoEm" = NULL,
    tentativas = 0, "ultimoErro" = NULL
WHERE status = 'ANCORADO';
```

A raiz de cada lote **não muda**: ela é calculada a partir das folhas, que estão
intactas. Só as referências de rede são reescritas.

A fila horária reancora sozinha. Para não esperar, dispare a rota de cron uma vez.

### 5. Conferir

Rode o verificador contra uma prova exportada depois da reancoragem. Deve voltar a
dizer `CONFERE`, agora com um ledger novo.

## O que muda nas evidências

O contract ID e os hashes de transação entregues à Stellar deixam de resolver. Se o
reset acontecer depois da submissão, avise o capítulo embaixador com o pacote novo: o
código e os vetores são os mesmos, só as referências de rede mudaram.

## Um limite conhecido

Entradas de contrato na Soroban têm TTL. Uma âncora que nunca mais for tocada pode
ser arquivada mesmo sem reset, e aí precisa ser restaurada para voltar a ser
consultável. O contrato estende o TTL ao máximo a cada escrita, e o `memo_hash` não
tem TTL, então a prova pública continua existindo pelo caminho principal.
