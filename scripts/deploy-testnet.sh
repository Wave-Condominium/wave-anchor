#!/usr/bin/env bash
# Deploy do anchor-registry na testnet. Rodar SOMENTE depois da revisão do contrato.
#
# Variáveis obrigatórias (nada disso entra no repositório):
#   STELLAR_ACCOUNT    conta que paga e assina o deploy: identidade do `stellar keys`
#                      ou chave lida do SSM no momento do uso. Nunca gravar em arquivo.
#   OPERATOR_ADDRESS   endereço G... da conta operadora da Wave, gravado no construtor.
#
# Saída: deployments/testnet.json (contract ID, hash do WASM e hash da transação de
# deploy) e evidence/<data>-deploy-testnet.log. Os dois são evidência para a Stellar.
set -euo pipefail

: "${STELLAR_ACCOUNT:?defina STELLAR_ACCOUNT (identidade stellar keys ou chave vinda do SSM)}"
: "${OPERATOR_ADDRESS:?defina OPERATOR_ADDRESS (G... da conta operadora)}"

cd "$(dirname "$0")/.."
mkdir -p deployments evidence
NETWORK=testnet
WASM=target/wasm32v1-none/release/anchor_registry.wasm
DAY=$(date -u +%Y-%m-%d)
LOG="evidence/${DAY}-deploy-testnet.log"

if [[ -e deployments/${NETWORK}.json ]]; then
  echo "deployments/${NETWORK}.json já existe; apague-o conscientemente antes de um novo deploy." >&2
  exit 1
fi

cargo test --workspace
stellar contract build --package anchor-registry
WASM_SHA=$(shasum -a 256 "$WASM" | cut -d' ' -f1)

{
  echo "# deploy anchor-registry na ${NETWORK}"
  echo "# data: $(date -u +%Y-%m-%dT%H:%M:%SZ)"
  echo "# commit: $(git rev-parse HEAD)$(git diff --quiet || echo ' (com alterações locais!)')"
  echo "# wasm sha256: ${WASM_SHA}"
  echo "# operador: ${OPERATOR_ADDRESS}"
} > "$LOG"

set +e
OUT=$(stellar contract deploy \
  --network "$NETWORK" \
  --source-account "$STELLAR_ACCOUNT" \
  --wasm "$WASM" \
  --alias anchor-registry \
  -- --operator "$OPERATOR_ADDRESS" 2> >(tee -a "$LOG" >&2))
STATUS=$?
set -e
echo "$OUT" >> "$LOG"
if [[ $STATUS -ne 0 ]]; then
  echo "deploy falhou (status $STATUS); veja $LOG" >&2
  exit $STATUS
fi

CONTRACT_ID=$(echo "$OUT" | grep -Eo 'C[A-Z2-7]{55}' | tail -1)
TX_HASH=$(grep -Eio 'transaction(/| hash[^0-9a-f]*)[0-9a-f]{64}' "$LOG" | grep -Eo '[0-9a-f]{64}' | tail -1 || true)
[[ -n "$CONTRACT_ID" ]] || { echo "não encontrei o contract ID na saída; veja $LOG" >&2; exit 1; }
[[ -n "$TX_HASH" ]] || echo "AVISO: hash da transação não encontrado na saída; pegue no log ou no explorer e preencha deployments/${NETWORK}.json" >&2

cat > "deployments/${NETWORK}.json" <<JSON
{
  "network": "${NETWORK}",
  "contractId": "${CONTRACT_ID}",
  "deployTxHash": "${TX_HASH}",
  "wasmSha256": "${WASM_SHA}",
  "operator": "${OPERATOR_ADDRESS}",
  "commit": "$(git rev-parse HEAD)",
  "deployedAt": "$(date -u +%Y-%m-%dT%H:%M:%SZ)"
}
JSON

echo "contract ID: ${CONTRACT_ID}"
echo "tx de deploy: ${TX_HASH:-<não capturado>}"
echo "https://stellar.expert/explorer/testnet/contract/${CONTRACT_ID}"
