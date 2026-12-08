extern crate std;

use super::*;
use soroban_sdk::{
    testutils::{
        Address as _, AuthorizedFunction, AuthorizedInvocation, Events as _, Ledger as _, MockAuth,
        MockAuthInvoke,
    },
    Event, IntoVal, Symbol,
};

struct Setup<'a> {
    env: Env,
    id: Address,
    client: AnchorRegistryClient<'a>,
    operator: Address,
}

fn setup() -> Setup<'static> {
    let env = Env::default();
    env.ledger().with_mut(|l| {
        l.sequence_number = 1_000;
        l.timestamp = 1_796_000_000;
    });
    let operator = Address::generate(&env);
    let id = env.register(AnchorRegistry, (&operator,));
    let client = AnchorRegistryClient::new(&env, &id);
    Setup {
        env,
        id,
        client,
        operator,
    }
}

fn root(env: &Env, byte: u8) -> BytesN<32> {
    BytesN::from_array(env, &[byte; 32])
}

fn s(env: &Env, v: &str) -> String {
    String::from_str(env, v)
}

/// Registro: o operador ancora, a autorização exigida é a dele e sai um único evento.
#[test]
fn registro_pelo_operador_grava_ancora_e_emite_evento() {
    let t = setup();
    let env = &t.env;
    env.mock_all_auths();

    let condo = s(env, "cond_001");
    let period = s(env, "2026-12");
    let r1 = root(env, 0xaa);

    let anchor = t.client.anchor_batch(&condo, &1, &r1, &None, &3, &period);

    assert_eq!(
        env.auths(),
        std::vec![(
            t.operator.clone(),
            AuthorizedInvocation {
                function: AuthorizedFunction::Contract((
                    t.id.clone(),
                    Symbol::new(env, "anchor_batch"),
                    (
                        condo.clone(),
                        1u64,
                        r1.clone(),
                        None::<BytesN<32>>,
                        3u32,
                        period.clone()
                    )
                        .into_val(env),
                )),
                sub_invocations: std::vec![],
            }
        )]
    );

    assert_eq!(
        anchor,
        Anchor {
            condo_id: condo.clone(),
            batch_number: 1,
            merkle_root: r1.clone(),
            prev_root: None,
            event_count: 3,
            period: period.clone(),
            ledger: 1_000,
            timestamp: 1_796_000_000,
        }
    );

    let expected_event = BatchAnchored {
        condo_id: condo,
        batch_number: 1,
        merkle_root: r1,
        prev_root: None,
        event_count: 3,
        period,
    };
    assert_eq!(
        env.events().all(),
        std::vec![expected_event.to_xdr(env, &t.id)]
    );
}

/// Consulta: por número e por raiz, incluindo a raiz anterior, para seguir a corrente.
#[test]
fn consulta_devolve_ancora_com_numero_e_raiz_anterior() {
    let t = setup();
    let env = &t.env;
    env.mock_all_auths();

    let condo = s(env, "cond_001");
    let period = s(env, "2026-12");
    let r1 = root(env, 0x01);
    let r2 = root(env, 0x02);

    t.client.anchor_batch(&condo, &1, &r1, &None, &5, &period);
    t.client
        .anchor_batch(&condo, &2, &r2, &Some(r1.clone()), &7, &period);

    let a2 = t.client.get_anchor(&condo, &2);
    assert_eq!(a2.batch_number, 2);
    assert_eq!(a2.merkle_root, r2);
    assert_eq!(a2.prev_root, Some(r1.clone()));
    assert_eq!(a2.event_count, 7);

    // A corrente pode ser seguida para trás.
    let a1 = t.client.get_anchor(&condo, &(a2.batch_number - 1));
    assert_eq!(Some(a1.merkle_root.clone()), a2.prev_root);
    assert_eq!(a1.prev_root, None);

    assert_eq!(t.client.get_anchor_by_root(&condo, &r2), a2);
    assert_eq!(t.client.operator(), t.operator);
}

#[test]
fn consulta_inexistente_falha_com_erro_explicito() {
    let t = setup();
    let env = &t.env;
    let condo = s(env, "cond_001");

    assert_eq!(
        t.client.try_get_anchor(&condo, &1),
        Err(Ok(Error::AnchorNotFound))
    );
    assert_eq!(
        t.client.try_get_anchor_by_root(&condo, &root(env, 9)),
        Err(Ok(Error::AnchorNotFound))
    );
}

/// Raiz repetida: a mesma raiz não entra duas vezes no mesmo condomínio, e a falha é explícita.
#[test]
fn raiz_repetida_e_rejeitada() {
    let t = setup();
    let env = &t.env;
    env.mock_all_auths();

    let condo = s(env, "cond_001");
    let period = s(env, "2026-12");
    let r1 = root(env, 0x01);

    t.client.anchor_batch(&condo, &1, &r1, &None, &1, &period);
    let res = t
        .client
        .try_anchor_batch(&condo, &2, &r1, &Some(r1.clone()), &1, &period);
    assert_eq!(res, Err(Ok(Error::RootAlreadyAnchored)));

    // Nada foi gravado para o lote 2.
    assert_eq!(
        t.client.try_get_anchor(&condo, &2),
        Err(Ok(Error::AnchorNotFound))
    );
    // A âncora original continua intacta.
    assert_eq!(t.client.get_anchor(&condo, &1).merkle_root, r1);
}

#[test]
fn mesma_raiz_em_condominios_diferentes_e_aceita() {
    let t = setup();
    let env = &t.env;
    env.mock_all_auths();
    let period = s(env, "2026-12");
    let r = root(env, 0x01);

    t.client
        .anchor_batch(&s(env, "cond_001"), &1, &r, &None, &1, &period);
    t.client
        .anchor_batch(&s(env, "cond_002"), &1, &r, &None, &1, &period);
}

#[test]
fn lote_ja_ancorado_nao_e_sobrescrito() {
    let t = setup();
    let env = &t.env;
    env.mock_all_auths();

    let condo = s(env, "cond_001");
    let period = s(env, "2026-12");
    let r1 = root(env, 0x01);

    t.client.anchor_batch(&condo, &1, &r1, &None, &1, &period);
    let res = t
        .client
        .try_anchor_batch(&condo, &1, &root(env, 0x02), &None, &1, &period);
    assert_eq!(res, Err(Ok(Error::BatchAlreadyAnchored)));
    assert_eq!(t.client.get_anchor(&condo, &1).merkle_root, r1);
}

/// ADR 0005: o contrato não valida sequência. Lote fora de ordem, com lacuna ou com
/// raiz anterior que não bate é gravado como veio; quem acusa é o verificador.
#[test]
fn lote_fora_de_ordem_e_aceito_sem_validar_corrente() {
    let t = setup();
    let env = &t.env;
    env.mock_all_auths();

    let condo = s(env, "cond_001");
    let period = s(env, "2026-12");

    // Lote 3 antes do 1 e do 2, com raiz anterior arbitrária.
    t.client.anchor_batch(
        &condo,
        &3,
        &root(env, 3),
        &Some(root(env, 0xee)),
        &1,
        &period,
    );
    // Lote 1 depois, sem raiz anterior.
    t.client
        .anchor_batch(&condo, &1, &root(env, 1), &None, &1, &period);

    assert_eq!(
        t.client.get_anchor(&condo, &3).prev_root,
        Some(root(env, 0xee))
    );
    assert_eq!(
        t.client.try_get_anchor(&condo, &2),
        Err(Ok(Error::AnchorNotFound))
    );
}

#[test]
fn lote_vazio_e_rejeitado() {
    let t = setup();
    let env = &t.env;
    env.mock_all_auths();

    let res = t.client.try_anchor_batch(
        &s(env, "cond_001"),
        &1,
        &root(env, 1),
        &None,
        &0,
        &s(env, "2026-12"),
    );
    assert_eq!(res, Err(Ok(Error::EmptyBatch)));
}

/// Chamador não autorizado: outro endereço assinando a chamada não ancora nada.
#[test]
fn chamador_nao_autorizado_e_rejeitado() {
    let t = setup();
    let env = &t.env;

    let intruso = Address::generate(env);
    let condo = s(env, "cond_001");
    let period = s(env, "2026-12");
    let r1 = root(env, 0x01);

    let res = t
        .client
        .mock_auths(&[MockAuth {
            address: &intruso,
            invoke: &MockAuthInvoke {
                contract: &t.id,
                fn_name: "anchor_batch",
                args: (
                    condo.clone(),
                    1u64,
                    r1.clone(),
                    None::<BytesN<32>>,
                    1u32,
                    period.clone(),
                )
                    .into_val(env),
                sub_invokes: &[],
            },
        }])
        .try_anchor_batch(&condo, &1, &r1, &None, &1, &period);
    assert!(
        res.is_err(),
        "chamada sem a assinatura do operador deveria falhar"
    );

    // Sem nenhuma autorização também falha.
    let res = t
        .client
        .try_anchor_batch(&condo, &1, &r1, &None, &1, &period);
    assert!(res.is_err(), "chamada sem autorização deveria falhar");

    assert_eq!(
        t.client.try_get_anchor(&condo, &1),
        Err(Ok(Error::AnchorNotFound))
    );
    assert!(env.events().all().events().is_empty());
}

#[test]
fn ancora_tem_ttl_estendido_ao_maximo() {
    use soroban_sdk::testutils::storage::Persistent as _;
    let t = setup();
    let env = &t.env;
    env.mock_all_auths();

    let condo = s(env, "cond_001");
    t.client
        .anchor_batch(&condo, &1, &root(env, 1), &None, &1, &s(env, "2026-12"));

    let max_ttl = env.as_contract(&t.id, || env.storage().max_ttl());
    let ttl = env.as_contract(&t.id, || {
        env.storage()
            .persistent()
            .get_ttl(&DataKey::Anchor(condo.clone(), 1))
    });
    assert_eq!(ttl, max_ttl);
}
