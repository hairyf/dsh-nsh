//! Noise_IK_25519_ChaChaPoly_SHA256 matching dsh-go's `noise_ik.dart` byte for byte.

use anyhow::{Result, bail, ensure};
use base64::{Engine, engine::general_purpose::URL_SAFE_NO_PAD};
use chacha20poly1305::{
    ChaCha20Poly1305, Key, Nonce,
    aead::{Aead, KeyInit, Payload},
};
use hmac::{Hmac, Mac};
use ring::rand::{SecureRandom, SystemRandom};
use sha2::{Digest, Sha256};
use x25519_dalek::{PublicKey, StaticSecret};

const PROTOCOL_NAME: &str = "Noise_IK_25519_ChaChaPoly_SHA256";
const DH_LEN: usize = 32;
const TAG_LEN: usize = 16;
pub const MAX_NOISE_MESSAGE_BYTES: usize = 65535;
const MAX_NONCE: u64 = 0x3fff_ffff_ffff_ffff;

type HmacSha256 = Hmac<Sha256>;

#[derive(Debug, Clone)]
pub struct X25519KeyPair {
    pub private_key: [u8; 32],
    pub public_key: [u8; 32],
}

impl X25519KeyPair {
    pub fn generate() -> Result<Self> {
        let rng = SystemRandom::new();
        let mut priv_bytes = [0u8; 32];
        rng.fill(&mut priv_bytes)
            .map_err(|_| anyhow::anyhow!("failed to generate random key"))?;
        Ok(Self::from_private_bytes(priv_bytes))
    }

    pub fn from_private_bytes(private_key: [u8; 32]) -> Self {
        let secret = StaticSecret::from(private_key);
        let public = PublicKey::from(&secret);
        Self {
            private_key,
            public_key: public.to_bytes(),
        }
    }

    pub fn public_key_b64(&self) -> String {
        URL_SAFE_NO_PAD.encode(self.public_key)
    }

    pub fn private_key_b64(&self) -> String {
        URL_SAFE_NO_PAD.encode(self.private_key)
    }
}

pub fn decode_key_32(b64: &str) -> Result<[u8; 32]> {
    let bytes = URL_SAFE_NO_PAD
        .decode(b64.as_bytes())
        .map_err(|_| anyhow::anyhow!("invalid base64url key"))?;
    let arr: [u8; 32] = bytes
        .try_into()
        .map_err(|_| anyhow::anyhow!("X25519 key must be 32 bytes"))?;
    Ok(arr)
}

fn dh(priv_bytes: &[u8; 32], pub_bytes: &[u8; 32]) -> Result<[u8; 32]> {
    let secret = StaticSecret::from(*priv_bytes);
    let peer = PublicKey::from(*pub_bytes);
    let shared = secret.diffie_hellman(&peer).to_bytes();
    ensure!(
        shared.iter().any(|&b| b != 0),
        "X25519 produced a low-order shared secret"
    );
    Ok(shared)
}

fn sha256(data: &[u8]) -> [u8; 32] {
    let digest = Sha256::digest(data);
    digest.into()
}

fn hmac_sha256(key: &[u8], data: &[u8]) -> [u8; 32] {
    let mut mac = <HmacSha256 as Mac>::new_from_slice(key).expect("HMAC accepts any key size");
    mac.update(data);
    mac.finalize().into_bytes().into()
}

fn hkdf2(chaining_key: &[u8; 32], ikm: &[u8]) -> ([u8; 32], [u8; 32]) {
    let temp = hmac_sha256(chaining_key, ikm);
    let out1 = hmac_sha256(&temp, &[0x01]);
    let mut in2 = [0u8; 33];
    in2[..32].copy_from_slice(&out1);
    in2[32] = 0x02;
    let out2 = hmac_sha256(&temp, &in2);
    (out1, out2)
}

fn noise_nonce(n: u64) -> [u8; 12] {
    let mut buf = [0u8; 12];
    buf[4..8].copy_from_slice(&(n as u32).to_le_bytes());
    buf[8..12].copy_from_slice(&((n >> 32) as u32).to_le_bytes());
    buf
}

#[derive(Clone)]
pub struct CipherState {
    key: Option<[u8; 32]>,
    nonce: u64,
}

impl CipherState {
    fn empty() -> Self {
        Self {
            key: None,
            nonce: 0,
        }
    }

    fn with_key(key: [u8; 32]) -> Self {
        Self {
            key: Some(key),
            nonce: 0,
        }
    }

    pub fn encrypt_with_ad(&mut self, ad: &[u8], plaintext: &[u8]) -> Result<Vec<u8>> {
        let Some(key_bytes) = self.key else {
            return Ok(plaintext.to_vec());
        };
        ensure!(self.nonce < MAX_NONCE, "Noise nonce space exhausted");
        let cipher = ChaCha20Poly1305::new(Key::from_slice(&key_bytes));
        let nonce_bytes = noise_nonce(self.nonce);
        let out = cipher
            .encrypt(
                Nonce::from_slice(&nonce_bytes),
                Payload {
                    msg: plaintext,
                    aad: ad,
                },
            )
            .map_err(|_| anyhow::anyhow!("Noise encryption failed"))?;
        self.nonce += 1;
        Ok(out)
    }

    pub fn decrypt_with_ad(&mut self, ad: &[u8], ciphertext: &[u8]) -> Result<Vec<u8>> {
        let Some(key_bytes) = self.key else {
            return Ok(ciphertext.to_vec());
        };
        ensure!(ciphertext.len() >= TAG_LEN, "Noise ciphertext too short");
        ensure!(self.nonce < MAX_NONCE, "Noise nonce space exhausted");
        let cipher = ChaCha20Poly1305::new(Key::from_slice(&key_bytes));
        let nonce_bytes = noise_nonce(self.nonce);
        let out = cipher
            .decrypt(
                Nonce::from_slice(&nonce_bytes),
                Payload {
                    msg: ciphertext,
                    aad: ad,
                },
            )
            .map_err(|_| anyhow::anyhow!("Noise authentication failed"))?;
        self.nonce += 1;
        Ok(out)
    }

    pub fn encrypt(&mut self, plaintext: &[u8]) -> Result<Vec<u8>> {
        ensure!(
            plaintext.len() + TAG_LEN <= MAX_NOISE_MESSAGE_BYTES,
            "Noise transport plaintext too large"
        );
        self.encrypt_with_ad(&[], plaintext)
    }

    pub fn decrypt(&mut self, ciphertext: &[u8]) -> Result<Vec<u8>> {
        ensure!(
            ciphertext.len() <= MAX_NOISE_MESSAGE_BYTES,
            "Noise transport ciphertext too large"
        );
        self.decrypt_with_ad(&[], ciphertext)
    }
}

struct SymmetricState {
    ck: [u8; 32],
    h: [u8; 32],
    cipher: CipherState,
}

impl SymmetricState {
    fn new(protocol_name: &str) -> Self {
        let name = protocol_name.as_bytes();
        let h = if name.len() <= 32 {
            let mut buf = [0u8; 32];
            buf[..name.len()].copy_from_slice(name);
            buf
        } else {
            sha256(name)
        };
        Self {
            ck: h,
            h,
            cipher: CipherState::empty(),
        }
    }

    fn mix_key(&mut self, ikm: &[u8]) {
        let (ck, temp) = hkdf2(&self.ck, ikm);
        self.ck = ck;
        self.cipher = CipherState::with_key(temp);
    }

    fn mix_hash(&mut self, data: &[u8]) {
        let mut combined = Vec::with_capacity(32 + data.len());
        combined.extend_from_slice(&self.h);
        combined.extend_from_slice(data);
        self.h = sha256(&combined);
    }

    fn encrypt_and_hash(&mut self, plaintext: &[u8]) -> Result<Vec<u8>> {
        let ct = self.cipher.encrypt_with_ad(&self.h, plaintext)?;
        self.mix_hash(&ct);
        Ok(ct)
    }

    fn decrypt_and_hash(&mut self, ciphertext: &[u8]) -> Result<Vec<u8>> {
        let pt = self.cipher.decrypt_with_ad(&self.h, ciphertext)?;
        self.mix_hash(ciphertext);
        Ok(pt)
    }

    fn split(&self) -> (CipherState, CipherState) {
        let (k1, k2) = hkdf2(&self.ck, &[]);
        (CipherState::with_key(k1), CipherState::with_key(k2))
    }
}

pub struct NoiseTransport {
    pub send: CipherState,
    pub recv: CipherState,
}

pub struct NoiseIkInitiator {
    local: X25519KeyPair,
    remote_static: [u8; 32],
    ephemeral: Option<X25519KeyPair>,
    symmetric: SymmetricState,
}

impl NoiseIkInitiator {
    pub fn new(local: X25519KeyPair, remote_static: [u8; 32], prologue: &[u8]) -> Self {
        let mut symmetric = SymmetricState::new(PROTOCOL_NAME);
        symmetric.mix_hash(prologue);
        symmetric.mix_hash(&remote_static);
        Self {
            local,
            remote_static,
            ephemeral: None,
            symmetric,
        }
    }

    pub fn write_handshake(&mut self, payload: &[u8]) -> Result<Vec<u8>> {
        let ephemeral = X25519KeyPair::generate()?;
        let mut out = Vec::with_capacity(DH_LEN * 2 + TAG_LEN * 2 + payload.len());
        out.extend_from_slice(&ephemeral.public_key);
        self.symmetric.mix_hash(&ephemeral.public_key);

        // -> e, es, s, ss
        self.symmetric
            .mix_key(&dh(&ephemeral.private_key, &self.remote_static)?);
        let enc_s = self.symmetric.encrypt_and_hash(&self.local.public_key)?;
        out.extend_from_slice(&enc_s);
        self.symmetric
            .mix_key(&dh(&self.local.private_key, &self.remote_static)?);
        let enc_payload = self.symmetric.encrypt_and_hash(payload)?;
        out.extend_from_slice(&enc_payload);

        ensure!(
            out.len() <= MAX_NOISE_MESSAGE_BYTES,
            "Noise handshake message too large"
        );
        self.ephemeral = Some(ephemeral);
        Ok(out)
    }

    pub fn read_handshake(mut self, message: &[u8]) -> Result<(Vec<u8>, NoiseTransport)> {
        let Some(ephemeral) = self.ephemeral.take() else {
            bail!("Noise handshake write must precede read");
        };
        ensure!(
            message.len() <= MAX_NOISE_MESSAGE_BYTES && message.len() >= DH_LEN + TAG_LEN,
            "Noise responder message invalid size"
        );
        let re_pub: [u8; 32] = message[..DH_LEN].try_into().unwrap();
        self.symmetric.mix_hash(&re_pub);
        // <- e, ee, se
        self.symmetric.mix_key(&dh(&ephemeral.private_key, &re_pub)?);
        self.symmetric
            .mix_key(&dh(&self.local.private_key, &re_pub)?);
        let payload = self.symmetric.decrypt_and_hash(&message[DH_LEN..])?;
        let (c1, c2) = self.symmetric.split();
        Ok((payload, NoiseTransport { send: c1, recv: c2 }))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn initiator_responder_round_trip() {
        let init_static = X25519KeyPair::generate().unwrap();
        let resp_static = X25519KeyPair::generate().unwrap();
        let prologue = b"dsh-go-gateway/1";

        let mut init = NoiseIkInitiator::new(init_static.clone(), resp_static.public_key, prologue);
        let msg1 = init.write_handshake(br#"{"v":1,"name":"phone"}"#).unwrap();

        // Responder processes msg1
        let mut r_sym = SymmetricState::new(PROTOCOL_NAME);
        r_sym.mix_hash(prologue);
        r_sym.mix_hash(&resp_static.public_key);
        let ie: [u8; 32] = msg1[..32].try_into().unwrap();
        r_sym.mix_hash(&ie);
        r_sym.mix_key(&dh(&resp_static.private_key, &ie).unwrap());
        let sender = r_sym.decrypt_and_hash(&msg1[32..80]).unwrap();
        assert_eq!(sender.as_slice(), &init_static.public_key);
        let sender_arr: [u8; 32] = sender.try_into().unwrap();
        r_sym.mix_key(&dh(&resp_static.private_key, &sender_arr).unwrap());
        let p1 = r_sym.decrypt_and_hash(&msg1[80..]).unwrap();
        assert_eq!(p1, br#"{"v":1,"name":"phone"}"#);

        // Responder sends msg2
        let re = X25519KeyPair::generate().unwrap();
        let mut msg2 = Vec::new();
        msg2.extend_from_slice(&re.public_key);
        r_sym.mix_hash(&re.public_key);
        r_sym.mix_key(&dh(&re.private_key, &ie).unwrap());
        r_sym.mix_key(&dh(&re.private_key, &sender_arr).unwrap());
        msg2.extend_from_slice(&r_sym.encrypt_and_hash(br#"{"v":1,"token":"abc"}"#).unwrap());
        let (r_c1, r_c2) = r_sym.split();
        let mut resp_t = NoiseTransport {
            send: r_c2,
            recv: r_c1,
        };

        let (p2, mut init_t) = init.read_handshake(&msg2).unwrap();
        assert_eq!(p2, br#"{"v":1,"token":"abc"}"#);

        let ct1 = init_t.send.encrypt(b"hello host").unwrap();
        assert_eq!(resp_t.recv.decrypt(&ct1).unwrap(), b"hello host");
        let ct2 = resp_t.send.encrypt(b"hello phone").unwrap();
        assert_eq!(init_t.recv.decrypt(&ct2).unwrap(), b"hello phone");
    }
}
