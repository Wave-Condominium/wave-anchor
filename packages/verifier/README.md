# Verificador

Confere um ato de governança registrado pela Wave sem falar com a Wave.

## Por que ele existe

A promessa do produto é que o morador, o síndico, o auditor ou o juiz possam
conferir sozinhos que uma ata, uma votação ou um comprovante não mudou depois de
registrado. Se a única forma de conferir fosse pedir à Wave, a promessa seria apenas
confiança em uma empresa, que é o que o registro deveria substituir.

Por isso este código é aberto, roda fora da infraestrutura da Wave e não compartilha
implementação com quem produziu a prova. O que mantém as implementações de acordo são
os vetores em `packages/merkle/merkle.vectors.json`.

## Uso

```
npm install && npm run build
node dist/cli.js <prova.json> [documento]
```

Sai com 0 quando confere e 1 quando não confere.

Para experimentar com o lote de exemplo deste repositório:

```
npm run verificar-exemplo
```

## O que ele confere hoje

1. Se um documento for passado, que o hash dele aparece no conteúdo registrado.
2. Que o conteúdo canônico e o sal reproduzem a folha registrada.
3. Que a prova de inclusão leva à raiz do lote.

Essas três conferências são offline. A conferência da raiz contra a rede Stellar, e o
suporte ao formato legado de uma âncora por evento, entram na etapa seguinte.

## O que a prova precisa trazer

Veja `samples/prova-exemplo.json`. Em resumo: o evento (condomínio, sequência, tipo,
sal e conteúdo canônico), o caminho de Merkle, os dados do lote (número, raiz e raiz
anterior) e a referência da âncora.

O sal é o que impede adivinhar, por força bruta, o conteúdo de um ato de poucas
opções a partir do hash público. Ele sai do banco da Wave apenas junto com a prova,
para quem já pode ver o conteúdo.
