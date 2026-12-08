# wave-anchor

Camada de registros verificáveis da [Wave Condominium](https://www.wavecondominium.com.br)
na Stellar: contrato Soroban de âncoras, lotes por árvore de Merkle e verificador
público.

Este repositório é aberto de propósito. A promessa do produto é que qualquer pessoa
possa conferir, sem depender da Wave, que um ato de governança condominial não foi
alterado depois de registrado. Essa conferência só vale se o código que a faz puder
ser lido e executado por quem duvida.

O aplicativo da Wave é privado e não está aqui.

## O que tem aqui

| Pasta | O que é |
|---|---|
| `contracts/anchor-registry/` | Contrato Soroban, em Rust, que registra a âncora de cada lote |
| `packages/merkle/` | Formato da folha e da árvore, com os vetores de teste compartilhados |
| `packages/verifier/` | Verificador em linha de comando, TypeScript |
| `samples/` | Lote de exemplo, com dados fictícios |

## Como funciona, em uma página

Cada ato de governança (ata de assembleia, votação, comprovante de pagamento, ordem
de serviço, proposta) vira um **evento verificável** no banco da Wave, com um
conteúdo canônico e um hash reproduzível.

Os eventos pendentes de um condomínio são agrupados num **lote**, que fecha ao
primeiro de dois gatilhos: uma hora desde o evento mais antigo, ou 256 eventos. As
folhas do lote formam uma árvore de Merkle, e só a **raiz** vai para a rede.

A raiz é ancorada na Stellar como `memo_hash` de uma transação assinada pela conta
operadora da Wave, e registrada no contrato `anchor-registry`.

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

## Formato da folha e da árvore

```
folha       = SHA-256(0x00 || condo_id || 0x1f || seq || 0x1f || tipo || 0x1f || sal || 0x1f || conteudo_canonico)
nó interno  = SHA-256(0x01 || filho_esquerdo || filho_direito)
```

Como cada campo entra:

- `condo_id`, `tipo` e `conteudo_canonico` em UTF-8.
- `seq` como **texto decimal** em UTF-8, não como inteiro binário.
- `sal` como os **32 bytes crus**, não em hexadecimal.
- No nó interno, os filhos entram em **bytes crus**, não em hexadecimal.

Quatro detalhes que não são decoração:

- **Prefixos distintos** para folha (`0x00`) e nó interno (`0x01`). Com o mesmo
  prefixo, um nó interno pode ser apresentado como folha e dá para forjar prova de
  inclusão de um evento que nunca existiu.
- **Separador `0x1f` entre campos**, para que `("ab","c")` e `("a","bc")` não
  produzam a mesma pré-imagem.
- **Nó ímpar sobe de nível sem ser duplicado.** Duplicar o último nó é o
  CVE-2012-2459 do Bitcoin, que permite duas árvores diferentes com a mesma raiz.
- **Conteúdo canônico** é JSON com chaves ordenadas em todos os níveis, sem espaço
  supérfluo, em UTF-8. A ordenação é por unidade de código UTF-16, que é o critério
  da comparação de string em JavaScript; só difere da ordem por bytes em chaves fora
  do BMP.
- **Número fracionário não entra no conteúdo canônico.** Valem string, booleano,
  nulo, inteiro, array e objeto. Igualar a formatação de número do JavaScript em
  outra linguagem é frágil, por causa de expoente, zero negativo e arredondamento;
  valor monetário vai como string (`"valor": "3420.00"`).

Os valores de referência estão em `packages/merkle/merkle.vectors.json`. Eles são a
fonte de verdade: se esta descrição e os vetores divergirem, os vetores estão certos.
Qualquer implementação, em qualquer linguagem, tem que reproduzi-los. É assim que a versão em
Rust do contrato e a versão em TypeScript do produto concordam, sem compartilhar
código.

## Estado

Sprint de 30 dias, de 02/12 a 31/12 de 2026, financiado por um Stellar Instaward.
Tudo em testnet; mainnet é um passo posterior, fora deste escopo.

## Licença

Apache-2.0. Veja [LICENSE](LICENSE).
