# Evidências do Instaward 2

Índice do que o SOW exige por entregável, e onde cada item está. O que ainda não
existe está marcado, com o motivo.

## E1. Contrato de registro de âncoras (testnet)

| Evidência | Onde |
|---|---|
| Repositório com `contracts/anchor-registry` | [este repositório](https://github.com/Wave-Condominium/wave-anchor) |
| Resultados dos testes | [`2026-12-07-testes-unitarios.txt`](2026-12-07-testes-unitarios.txt), 10 testes do contrato e 9 do `wave-merkle` |
| Contract ID na testnet | pendente do deploy; vai para `deployments/testnet.json` |
| Hashes das transações de invocação | pendente do deploy |

## E2. Ancoragem em lote por árvore de Merkle

| Evidência | Onde |
|---|---|
| Código do serviço de lotes | repositório privado do produto, `src/server/services/lotes.ts` |
| Lote de exemplo em JSON, com raiz e provas | [`../samples/lote-exemplo.json`](../samples/lote-exemplo.json) |
| Prova de um evento, exportada | [`../samples/prova-exemplo.json`](../samples/prova-exemplo.json) |
| Formato e vetores compartilhados | [`../packages/merkle/merkle.vectors.json`](../packages/merkle/merkle.vectors.json) |
| Hashes de transação | pendente do deploy |
| Logs de retentativa | pendente da primeira falha real em homologação |

O lote de exemplo usa dados fictícios, de propósito: ele demonstra o formato sem
expor ato de governança de condomínio real.

## E3. Conta operadora multisig e verificador público (testnet)

| Evidência | Onde |
|---|---|
| Verificador, código | [`../packages/verifier`](../packages/verifier) |
| Verificador, demonstração | `npm run verificar-exemplo` e `npm run verificar-legado` |
| Chave pública da conta operadora no stellar.expert, com signatários e limiar | pendente da configuração da multisig |
| Hashes de transação na testnet | pendente do deploy |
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

## Fora de escopo, por decisão do próprio SOW

Mainnet. Contrato, conta operadora e ancoragem ficam todos em testnet neste ciclo; a
ida para mainnet é o SCF Build Award, depois de revisão de segurança.
