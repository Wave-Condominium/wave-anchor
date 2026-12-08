//! Folha e árvore de Merkle no formato `wave-anchor/merkle/v1` (ADR 0006 do produto).
//!
//! - Folha: `SHA-256(0x00 || condo_id || 0x1f || seq || 0x1f || tipo || 0x1f || sal || 0x1f || conteudo_canonico)`,
//!   com `seq` em texto decimal e `sal` em 32 bytes crus.
//! - Nó interno: `SHA-256(0x01 || esquerdo || direito)`, filhos em bytes.
//! - Nó ímpar sobe de nível sem ser duplicado (evita o CVE-2012-2459).
//! - Conteúdo canônico: JSON com chaves ordenadas em todos os níveis, sem espaço, UTF-8.
//!
//! Tem de reproduzir exatamente `merkle.vectors.json`, que também é usado pela
//! implementação em TypeScript do produto e pelo verificador.

use serde_json::Value;
use sha2::{Digest, Sha256};

pub type Hash = [u8; 32];

pub const LEAF_PREFIX: u8 = 0x00;
pub const NODE_PREFIX: u8 = 0x01;
pub const FIELD_SEPARATOR: u8 = 0x1f;

/// Serializa `value` em JSON canônico, igual a `JSON.stringify` com chaves ordenadas.
///
/// As chaves são ordenadas por unidade de código UTF-16, como o `sort()` padrão do
/// JavaScript, para não divergir da implementação do produto em chaves fora do BMP.
pub fn canonical_json(value: &Value) -> String {
    let mut out = String::new();
    write_canonical(value, &mut out);
    out
}

fn write_canonical(value: &Value, out: &mut String) {
    match value {
        Value::Null | Value::Bool(_) | Value::String(_) => {
            out.push_str(&serde_json::to_string(value).expect("valor JSON serializável"))
        }
        Value::Number(n) => out.push_str(&js_number(n)),
        Value::Array(items) => {
            out.push('[');
            for (i, item) in items.iter().enumerate() {
                if i > 0 {
                    out.push(',');
                }
                write_canonical(item, out);
            }
            out.push(']');
        }
        Value::Object(map) => {
            let mut keys: Vec<&String> = map.keys().collect();
            keys.sort_by(|a, b| a.encode_utf16().cmp(b.encode_utf16()));
            out.push('{');
            for (i, key) in keys.into_iter().enumerate() {
                if i > 0 {
                    out.push(',');
                }
                out.push_str(&serde_json::to_string(key).expect("chave serializável"));
                out.push(':');
                write_canonical(&map[key], out);
            }
            out.push('}');
        }
    }
}

/// Formata um número como o JavaScript, nos casos que o produto usa: inteiros e
/// decimais. Um `f64` inteiro, como `5.0`, sai como `5`.
fn js_number(n: &serde_json::Number) -> String {
    if n.is_i64() || n.is_u64() {
        return n.to_string();
    }
    let f = n.as_f64().expect("número JSON finito");
    if f.fract() == 0.0 && f.abs() < 1e21 {
        format!("{}", f as i128)
    } else {
        n.to_string()
    }
}

/// Hash da folha de um evento.
pub fn leaf_hash(condo_id: &str, seq: u64, tipo: &str, sal: &Hash, conteudo: &Value) -> Hash {
    let mut h = Sha256::new();
    h.update([LEAF_PREFIX]);
    h.update(condo_id.as_bytes());
    h.update([FIELD_SEPARATOR]);
    h.update(seq.to_string().as_bytes());
    h.update([FIELD_SEPARATOR]);
    h.update(tipo.as_bytes());
    h.update([FIELD_SEPARATOR]);
    h.update(sal);
    h.update([FIELD_SEPARATOR]);
    h.update(canonical_json(conteudo).as_bytes());
    h.finalize().into()
}

/// Hash de um nó interno.
pub fn node_hash(left: &Hash, right: &Hash) -> Hash {
    let mut h = Sha256::new();
    h.update([NODE_PREFIX]);
    h.update(left);
    h.update(right);
    h.finalize().into()
}

/// Raiz da árvore. `None` para lista vazia. Com uma folha, a raiz é a própria folha.
pub fn merkle_root(leaves: &[Hash]) -> Option<Hash> {
    if leaves.is_empty() {
        return None;
    }
    let mut level: Vec<Hash> = leaves.to_vec();
    while level.len() > 1 {
        level = level
            .chunks(2)
            .map(|pair| match pair {
                [l, r] => node_hash(l, r),
                // Nó ímpar sobe sem ser duplicado.
                [odd] => *odd,
                _ => unreachable!(),
            })
            .collect();
    }
    Some(level[0])
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    const VECTORS: &str = include_str!("../merkle.vectors.json");

    fn h(hex_str: &str) -> Hash {
        hex::decode(hex_str).unwrap().try_into().unwrap()
    }

    #[test]
    fn reproduz_folhas_dos_vetores() {
        let v: Value = serde_json::from_str(VECTORS).unwrap();
        assert_eq!(v["formato"], "wave-anchor/merkle/v1");
        let folhas = v["folhas"].as_array().unwrap();
        assert!(!folhas.is_empty());
        for f in folhas {
            let e = &f["evento"];
            let got = leaf_hash(
                e["condoId"].as_str().unwrap(),
                e["seq"].as_u64().unwrap(),
                e["tipo"].as_str().unwrap(),
                &h(e["salHex"].as_str().unwrap()),
                &e["conteudo"],
            );
            assert_eq!(
                hex::encode(got),
                f["folhaHex"].as_str().unwrap(),
                "{}",
                f["nome"]
            );
        }
    }

    #[test]
    fn reproduz_raizes_dos_vetores() {
        let v: Value = serde_json::from_str(VECTORS).unwrap();
        let arvores = v["arvores"].as_array().unwrap();
        assert!(!arvores.is_empty());
        for a in arvores {
            let leaves: Vec<Hash> = a["folhas"]
                .as_array()
                .unwrap()
                .iter()
                .map(|x| h(x.as_str().unwrap()))
                .collect();
            let root = merkle_root(&leaves).unwrap();
            assert_eq!(
                hex::encode(root),
                a["raizHex"].as_str().unwrap(),
                "{}",
                a["nome"]
            );
        }
    }

    #[test]
    fn caso_de_conferencia_rapida_do_prompt() {
        let folha = leaf_hash(
            "cond_001",
            1,
            "VOTACAO",
            &[0u8; 32],
            &json!({"quorum":"2/3","resultado":"aprovada","votosHash":"9f".repeat(32)}),
        );
        assert_eq!(
            hex::encode(folha),
            "bc956c231c951b913feb9c4022751460b3bd81648923f9d0b2d79d4bdf54dc9b"
        );
        let raiz = merkle_root(&[
            folha,
            h("6f85edee4b05961d88ccaf93452fc7d7f56ff683b0b0ca1e7bdd39107d9b8c9a"),
            h("7cf934e3b0fc26ca36d3523e86eaedd9a865a02994b7f73b701dd7e6e44edb35"),
        ])
        .unwrap();
        assert_eq!(
            hex::encode(raiz),
            "1d4946a40810cbd60724253bfa8f42c7b9843b74fd7e47cc2ea4b5ed9e1ae293"
        );
    }

    #[test]
    fn json_canonico_ordena_chaves_em_todos_os_niveis_sem_espaco() {
        let v = json!({"b": {"d": 1, "c": [ {"z": true, "a": null} ]}, "a": "ç"});
        assert_eq!(
            canonical_json(&v),
            r#"{"a":"ç","b":{"c":[{"a":null,"z":true}],"d":1}}"#
        );
    }

    #[test]
    fn numero_como_javascript() {
        assert_eq!(canonical_json(&json!(1234.56)), "1234.56");
        assert_eq!(canonical_json(&json!(5.0)), "5");
        assert_eq!(canonical_json(&json!(98000)), "98000");
    }

    #[test]
    fn separador_evita_colisao_entre_campos() {
        let sal = [0u8; 32];
        let c = json!({});
        assert_ne!(
            leaf_hash("ab", 1, "c", &sal, &c),
            leaf_hash("a", 1, "bc", &sal, &c)
        );
        assert_ne!(
            leaf_hash("cond_1", 11, "X", &sal, &c),
            leaf_hash("cond_11", 1, "X", &sal, &c)
        );
    }

    #[test]
    fn no_impar_nao_e_duplicado() {
        let a = [1u8; 32];
        let b = [2u8; 32];
        let c = [3u8; 32];
        // Duplicar o último nó (estilo Bitcoin) daria a mesma raiz para [a,b,c] e [a,b,c,c].
        assert_ne!(merkle_root(&[a, b, c]), merkle_root(&[a, b, c, c]));
        assert_eq!(
            merkle_root(&[a, b, c]).unwrap(),
            node_hash(&node_hash(&a, &b), &c)
        );
    }

    #[test]
    fn folha_e_no_interno_tem_dominios_distintos() {
        let a = [1u8; 32];
        let b = [2u8; 32];
        let mut raw = Sha256::new();
        raw.update(a);
        raw.update(b);
        let sem_prefixo: Hash = raw.finalize().into();
        assert_ne!(node_hash(&a, &b), sem_prefixo);
    }

    #[test]
    fn lista_vazia_nao_tem_raiz() {
        assert_eq!(merkle_root(&[]), None);
    }
}
