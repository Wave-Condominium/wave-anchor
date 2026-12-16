# Evidências do Instaward 2

Índice do que o SOW exige por entregável, e onde cada item está. O que ainda não
existe está marcado, com o motivo.

## E1. Contrato de registro de âncoras (testnet)

| Evidência | Onde |
|---|---|
| Repositório com `contracts/anchor-registry` | [este repositório](https://github.com/Wave-Condominium/wave-anchor) |
| Resultados dos testes | [`2026-12-07-testes-unitarios.txt`](2026-12-07-testes-unitarios.txt), 10 testes do contrato e 9 do `wave-merkle` |
| Contract ID na testnet | [`CATVKN6D…SFQY`](https://stellar.expert/explorer/testnet/contract/CATVKN6DWET3Y6SISY6HJLO3FJ2C74A7SZXPNREIEGGEGV7IGDWTSFQY), também em [`deployments/testnet.json`](../deployments/testnet.json) |
| Transação de deploy | [`102c6619…97ed`](https://stellar.expert/explorer/testnet/tx/102c66195b1d659799ca5582e799e30b1631a4e0b736069a7074f36cd6a597ed), ledger 6165908 |
| Transação de upload do WASM | [`385b6476…9359`](https://stellar.expert/explorer/testnet/tx/385b6476534f42fcb4c0ca73bb2334bc1eb202c68f4c38ef749b29d12f739359), ledger 6165907 |
| Log do deploy | [`2026-12-09-deploy-testnet.log`](2026-12-09-deploy-testnet.log) |
| Hashes das transações de invocação | pendente: exige a chave da conta operadora, hoje fora do ambiente do produto |

## E2. Ancoragem em lote por árvore de Merkle

| Evidência | Onde |
|---|---|
| Código do serviço de lotes | repositório privado do produto, `src/server/services/lotes.ts` |
| Lote de exemplo em JSON, com raiz e provas | [`../samples/lote-exemplo.json`](../samples/lote-exemplo.json) |
| Prova de um evento, exportada | [`../samples/prova-exemplo.json`](../samples/prova-exemplo.json) |
| Formato e vetores compartilhados | [`../packages/merkle/merkle.vectors.json`](../packages/merkle/merkle.vectors.json) |
| Raiz ancorada na rede, por `memo_hash` | [`2e531611…94e3`](https://stellar.expert/explorer/testnet/tx/2e531611c272cee18c816830efd8deb253673d076c43de5822285e44fbdf94e3), ledger 6143948 |
| Hashes da perna do contrato | pendente: exige a chave da conta operadora |
| Logs de retentativa | pendente da primeira falha real em homologação |

O lote de exemplo usa dados fictícios, de propósito: ele demonstra o formato sem
expor ato de governança de condomínio real.

## E3. Conta operadora multisig e verificador público (testnet)

| Evidência | Onde |
|---|---|
| Verificador, código | [`../packages/verifier`](../packages/verifier) |
| Verificador, demonstração | `npm run verificar-exemplo` e `npm run verificar-legado` |
| Conta operadora do contrato, no stellar.expert | [`GDM7W5QX…I7SW`](https://stellar.expert/explorer/testnet/account/GDM7W5QXBZM357577XWG6GCTHYNM5EZONEJ35RHCURF6LCWLOFBVI7SW) |
| Signatários e limiares da conta | multisig aplicada em 2026-12-15: limiares 1/1/4, três signatários de peso 2 e a chave do servidor com peso 1. Visível na aba Signers da conta no link acima |
| Hashes de transação na testnet | nas linhas de E1 e E2 acima |
| Vídeo demo | pendente |

## Como reproduzir as provas sem acesso à Wave

Este é o ponto do entregável 3, então vale explicitar o caminho completo:

```sh
cd packages/verifier && npm install && npm run build
npm run verificar-exemplo          # lote com árvore de Merkle
npm run verificar-legado           # âncora do Instaward 1
node dist/cli.js <prova.json> <documento>   # com um documento real
```

O verificador não usa credencial da Wave, não fala com os servidores da Wave e não
compartilha código com o produto. O que mantém as implementações de acordo são os
vetores em `packages/merkle/`.

## O que a multisig garante, e como conferir

A conta tem quatro signatários. A chave que o servidor usa tem peso 1, e os
limiares baixo e médio são 1: ela ancora lote e paga taxa sozinha, sem
aprovação humana, que é o que o produto exige para a ancoragem ser automática.

O limiar alto é 4, e cada uma das três pessoas tem peso 2. Mudar a conta, trocar
signatário ou mexer em limiar exige 4, ou seja, duas das três pessoas. A chave
do servidor sozinha não chega (1), nem com uma pessoa (3). Em outras palavras:
quem comprometer o servidor consegue ancorar dado falso, mas não consegue tomar
a conta nem silenciar os donos dela.

Perder uma das três chaves pessoais não trava nada, porque as outras duas ainda
somam 4.

Para conferir, abra a conta no link acima e veja a aba de signatários, ou
consulte direto o Horizon:

```sh
curl -s https://horizon-testnet.stellar.org/accounts/GDM7W5QXBZM357577XWG6GCTHYNM5EZONEJ35RHCURF6LCWLOFBVI7SW \
  | jq '{thresholds, signers}'
```

## Como conferir o contrato sem instalar nada do produto

A conta dona do contrato está gravada nele, no construtor, e qualquer pessoa
pode ler:

```sh
stellar contract invoke --network testnet \
  --id CATVKN6DWET3Y6SISY6HJLO3FJ2C74A7SZXPNREIEGGEGV7IGDWTSFQY \
  --source-account <qualquer conta de testnet> -- operator
```

A resposta é o endereço da conta operadora listada acima. É isso que impede
qualquer outra conta de gravar âncora: uma tentativa de outra origem entra no
ledger e falha, e a falha fica pública.

## Fora de escopo, por decisão do próprio SOW

Mainnet. Contrato, conta operadora e ancoragem ficam todos em testnet neste ciclo; a
ida para mainnet é o SCF Build Award, depois de revisão de segurança.
