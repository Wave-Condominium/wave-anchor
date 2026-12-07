//! `anchor-registry`: registro on-chain das raízes de Merkle dos lotes de eventos de
//! governança do Wave Condominium. Decisões em `docs/adr/0001-contrato-anchor-registry.md`.
//!
//! O contrato grava, mas não valida, o número do lote e a raiz anterior (ADR 0005 do
//! produto): quem confere a corrente é o verificador, fora da rede.
#![no_std]

use soroban_sdk::{
    contract, contracterror, contractevent, contractimpl, contracttype, Address, BytesN, Env,
    String,
};

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum Error {
    /// Já existe âncora para `(condo_id, batch_number)`. Âncoras são imutáveis.
    BatchAlreadyAnchored = 1,
    /// Essa raiz já foi ancorada para o condomínio.
    RootAlreadyAnchored = 2,
    /// `event_count` igual a zero.
    EmptyBatch = 3,
    /// Nenhuma âncora corresponde à consulta.
    AnchorNotFound = 4,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Anchor {
    pub condo_id: String,
    pub batch_number: u64,
    pub merkle_root: BytesN<32>,
    /// Raiz do lote anterior do mesmo condomínio, como informada pelo backend.
    /// `None` no primeiro lote. Não é validada on-chain.
    pub prev_root: Option<BytesN<32>>,
    pub event_count: u32,
    /// Período coberto pelo lote, em formato definido pelo produto (ex.: `2026-12`).
    pub period: String,
    /// Ledger em que a âncora foi gravada.
    pub ledger: u32,
    /// Timestamp (segundos Unix) do ledger em que a âncora foi gravada.
    pub timestamp: u64,
}

#[contracttype]
#[derive(Clone)]
enum DataKey {
    Operator,
    Anchor(String, u64),
    Root(String, BytesN<32>),
}

/// Evento emitido uma vez por âncora.
#[contractevent(sparse = false)]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct BatchAnchored {
    #[topic]
    pub condo_id: String,
    #[topic]
    pub batch_number: u64,
    pub merkle_root: BytesN<32>,
    pub prev_root: Option<BytesN<32>>,
    pub event_count: u32,
    pub period: String,
}

#[contract]
pub struct AnchorRegistry;

#[contractimpl]
impl AnchorRegistry {
    /// Define, no deploy, o endereço operador da Wave, o único autorizado a ancorar.
    pub fn __constructor(env: Env, operator: Address) {
        env.storage().instance().set(&DataKey::Operator, &operator);
    }

    /// Ancora a raiz de um lote. Só o operador pode chamar.
    ///
    /// Não valida a ordem dos lotes nem `prev_root`. Rejeita, com erro explícito,
    /// lote ou raiz já ancorados e lote vazio.
    pub fn anchor_batch(
        env: Env,
        condo_id: String,
        batch_number: u64,
        merkle_root: BytesN<32>,
        prev_root: Option<BytesN<32>>,
        event_count: u32,
        period: String,
    ) -> Result<Anchor, Error> {
        Self::operator(env.clone()).require_auth();

        if event_count == 0 {
            return Err(Error::EmptyBatch);
        }

        let storage = env.storage().persistent();
        let anchor_key = DataKey::Anchor(condo_id.clone(), batch_number);
        let root_key = DataKey::Root(condo_id.clone(), merkle_root.clone());

        if storage.has(&anchor_key) {
            return Err(Error::BatchAlreadyAnchored);
        }
        if storage.has(&root_key) {
            return Err(Error::RootAlreadyAnchored);
        }

        let anchor = Anchor {
            condo_id: condo_id.clone(),
            batch_number,
            merkle_root: merkle_root.clone(),
            prev_root: prev_root.clone(),
            event_count,
            period: period.clone(),
            ledger: env.ledger().sequence(),
            timestamp: env.ledger().timestamp(),
        };

        let max_ttl = env.storage().max_ttl();
        storage.set(&anchor_key, &anchor);
        storage.extend_ttl(&anchor_key, max_ttl, max_ttl);
        storage.set(&root_key, &batch_number);
        storage.extend_ttl(&root_key, max_ttl, max_ttl);
        env.storage().instance().extend_ttl(max_ttl, max_ttl);

        BatchAnchored {
            condo_id,
            batch_number,
            merkle_root,
            prev_root,
            event_count,
            period,
        }
        .publish(&env);

        Ok(anchor)
    }

    /// Âncora de um lote, com número e raiz anterior, para o verificador seguir a corrente.
    pub fn get_anchor(env: Env, condo_id: String, batch_number: u64) -> Result<Anchor, Error> {
        env.storage()
            .persistent()
            .get(&DataKey::Anchor(condo_id, batch_number))
            .ok_or(Error::AnchorNotFound)
    }

    /// Âncora que contém uma raiz, para conferir uma prova de inclusão a partir da raiz.
    pub fn get_anchor_by_root(
        env: Env,
        condo_id: String,
        merkle_root: BytesN<32>,
    ) -> Result<Anchor, Error> {
        let batch_number: u64 = env
            .storage()
            .persistent()
            .get(&DataKey::Root(condo_id.clone(), merkle_root))
            .ok_or(Error::AnchorNotFound)?;
        Self::get_anchor(env, condo_id, batch_number)
    }

    /// Endereço operador definido no deploy.
    pub fn operator(env: Env) -> Address {
        env.storage()
            .instance()
            .get(&DataKey::Operator)
            .expect("operador definido no construtor")
    }
}

#[cfg(test)]
mod test;
