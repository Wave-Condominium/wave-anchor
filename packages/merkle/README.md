# Vetores de Merkle

`merkle.vectors.json` é a fonte de verdade do formato da folha e da árvore. Três
implementações precisam reproduzir exatamente estes valores:

- o produto da Wave, em TypeScript, que monta os lotes;
- o contrato `anchor-registry`, em Rust, nos testes;
- o verificador em `packages/verifier/`.

Os dados são fictícios e existem só para fixar o formato.

## Estrutura

- `prefixos`: os bytes de domínio usados na folha, no nó interno e entre campos.
- `folhas`: cada entrada traz o evento de entrada e a folha esperada.
- `arvores`: cada entrada traz uma lista de folhas e a raiz esperada. Inclui os casos
  de uma folha (a raiz é a própria folha) e de três folhas, que exercita o nó ímpar.

## Como usar

Calcule a folha de cada evento de `folhas` e compare com `folhaHex`. Depois calcule a
raiz de cada lista de `arvores` e compare com `raizHex`. Se algum valor divergir, o
formato divergiu, e a verificação vai falhar na hora de conferir um documento real.

O formato está descrito no README da raiz deste repositório.
