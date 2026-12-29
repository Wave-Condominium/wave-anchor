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
node dist/cli.js <prova.json> [documento] [--corrente] [--offline] [--horizon <url>] [--rpc <url>]
```

Sai com 0 quando confere, 1 quando não confere, 2 quando o uso está errado e 3 quando a
rede não respondeu. Rede fora do ar não é adulteração, e por isso tem saída própria.

Para experimentar com o lote de exemplo deste repositório:

```
npm run verificar-exemplo
```

## O que ele confere

1. Se um documento for passado, que ele corresponde ao que foi registrado.
2. Que o conteúdo canônico e o sal reproduzem a folha registrada.
3. Que a prova de inclusão leva à raiz do lote.
4. Que a raiz está no `memo_hash` de uma transação bem-sucedida na rede.
5. Se houver, que a invocação do contrato entrou no ledger.

As três primeiras são offline e bastam para provar que o conteúdo não mudou. A quarta
é o que liga a prova à rede pública, e é ela que torna a conferência independente da
Wave.

A quinta é evidência adicional e nunca derruba o veredito: a raiz já está provada
pelo `memo_hash`, e o contrato repete essa informação de forma consultável.

### A corrente de lotes

Cada prova, sozinha, não mostra se a Wave deixou um lote inteiro de fora. Com
`--corrente`, o verificador lê todos os lotes do condomínio no contrato e confere que:

1. o contrato pertence à conta operadora declarada na prova;
2. o lote da prova é o mesmo que está no contrato;
3. os números vão do 1 ao último, e um lote faltando é apontado pelo número;
4. cada lote traz a raiz do anterior, e o primeiro não traz nenhuma.

O que isso não prova:

- que o último lote do contrato é o último que existiu, porque nada na rede aponta para
  um lote que ainda não foi ancorado;
- que nenhum ato ficou de fora de um lote;
- que não há lotes depois de um buraco de mais de 200 números seguidos, porque a leitura
  para ali;
- que o contrato e a conta declarados na prova são os da Wave: compare os dois com
  `deployments/testnet.json`, neste repositório.

A rede arquiva dados de contrato que ficam meses sem renovação. Um lote arquivado aparece
como fora do estado ativo do contrato, e a mensagem diz isso. A âncora dele continua
verificável pelo `memo_hash`.

### Dois formatos

- `wave-anchor/prova/v1`: lote com árvore de Merkle.
- `wave-anchor/legado/v1`: uma âncora por evento, como no Instaward 1, sem lote nem
  prova de inclusão. O hash do documento está direto no memo.

O legado é aceito porque o que já foi ancorado continua válido e não migra. Um
verificador que só entendesse o formato novo deixaria sem conferência tudo o que o
produto registrou antes.

### Opções

- `--offline`: pula a conferência na rede. Útil para auditar a prova sem acesso à
  internet, deixando claro na saída o que não foi checado.
- `--corrente`: confere também a corrente de lotes. Precisa de rede e não se aplica a
  âncora legada.
- `--rpc <url>`: aponta para outro RPC da Stellar, usado só por `--corrente`. Obrigatório
  na rede pública, para a qual não há endereço padrão.
- `--horizon <url>`: aponta para outro Horizon. Por padrão, o da rede declarada na
  prova.

## O que a prova precisa trazer

Veja `samples/prova-exemplo.json`. Em resumo: o evento (condomínio, sequência, tipo,
sal e conteúdo canônico), o caminho de Merkle, os dados do lote (número, raiz e raiz
anterior) e a referência da âncora.

O sal é o que impede adivinhar, por força bruta, o conteúdo de um ato de poucas
opções a partir do hash público. Ele sai do banco da Wave apenas junto com a prova,
para quem já pode ver o conteúdo.
