//! Persistent device certificate and concurrent TLS-only acceptance.
use crate::LockExt;
use rustls::{
    pki_types::{pem::PemObject, CertificateDer, PrivateKeyDer},
    server::ParsedCertificate,
};
use sha2::{Digest, Sha256};
use std::{
    fs,
    io::Write,
    net::{IpAddr, SocketAddr},
    path::Path,
    pin::Pin,
    sync::Arc,
    task::{Context, Poll},
    time::Duration,
};
use tokio::io::{AsyncRead, AsyncWrite, ReadBuf};
use tokio::{
    net::{TcpListener, TcpStream},
    task::JoinSet,
};
use tokio_rustls::{server::TlsStream, TlsAcceptor};
type R<T> = Result<T, String>;
pub struct LanTls {
    pub cert_der: CertificateDer<'static>,
    pub config: Arc<rustls::ServerConfig>,
}
impl LanTls {
    pub fn load_or_generate(device_dir: &Path, settings: &crate::network::NetworkSettings) -> R<Self> {
        let key_path = device_dir.join("lan-key.pem");
        let cert_path = device_dir.join("lan-cert.pem");
        crate::plans::validate_chain(&key_path)?;
        crate::plans::validate_chain(&cert_path)?;
        // Serialize first creation across catalogs sharing a device directory.
        let lock_path = device_dir.join("lan-tls.lock");
        crate::plans::validate_chain(&lock_path)?;
        let lock = fs::OpenOptions::new()
            .create(true)
            .truncate(false)
            .read(true)
            .write(true)
            .open(lock_path)
            .map_err(|e| e.to_string())?;
        fs2::FileExt::lock_exclusive(&lock).map_err(|e| e.to_string())?;
        let key = read_existing(&key_path)?;
        let cert = read_existing(&cert_path)?;
        let (key,cert)=match (key,cert){
   (Some(key),Some(cert))=>(key,cert),
   (None,None)=>{
    let key=rcgen::KeyPair::generate_for(&rcgen::PKCS_ECDSA_P256_SHA256).map_err(|e|e.to_string())?;
    let cert=rcgen::CertificateParams::new(settings.certificate_names()).map_err(|e|e.to_string())?.self_signed(&key).map_err(|e|e.to_string())?;
    let key=key.serialize_pem().into_bytes();let cert=cert.pem().into_bytes();
    write_new(&key_path,&key,true)?;write_new(&cert_path,&cert,false)?;(key,cert)
   },
   _=>return Err("Incomplete LAN TLS identity: restore both lan-key.pem and lan-cert.pem; existing files will not be overwritten".into())
  };
        let (cert_der, config) = parse_identity(&key, &cert)?;
        Ok(Self { cert_der, config: Arc::new(config) })
    }
}
fn parse_identity(key_pem: &[u8], cert_pem: &[u8]) -> R<(CertificateDer<'static>, rustls::ServerConfig)> {
    let cert_der =
        CertificateDer::from_pem_slice(cert_pem).map_err(|e| format!("Invalid lan-cert.pem: {e}"))?;
    ParsedCertificate::try_from(&cert_der).map_err(|e| format!("Invalid lan-cert.pem: {e}"))?;
    let key = PrivateKeyDer::from_pem_slice(key_pem).map_err(|e| format!("Invalid lan-key.pem: {e}"))?;
    let config =
        rustls::ServerConfig::builder_with_provider(Arc::new(rustls::crypto::ring::default_provider()))
            .with_protocol_versions(&[&rustls::version::TLS13, &rustls::version::TLS12])
            .map_err(|e| e.to_string())?
            .with_no_client_auth()
            .with_single_cert(vec![cert_der.clone()], key)
            .map_err(|e| format!("Invalid LAN TLS identity: {e}"))?;
    Ok((cert_der, config))
}
pub fn validate_identity(key_pem: &[u8], cert_pem: &[u8]) -> R<[u8; 32]> {
    let (cert, _) = parse_identity(key_pem, cert_pem)?;
    Ok(spki_fingerprint(&cert))
}

pub fn existing_fingerprints(device_dir: &Path) -> R<Option<(String, String)>> {
    let path = device_dir.join("lan-cert.pem");
    crate::plans::validate_chain(&path)?;
    let Some(bytes) = read_existing(&path)? else { return Ok(None) };
    let cert = CertificateDer::from_pem_slice(&bytes).map_err(|e| format!("Invalid lan-cert.pem: {e}"))?;
    ParsedCertificate::try_from(&cert).map_err(|e| format!("Invalid lan-cert.pem: {e}"))?;
    Ok(Some((format_spki_fingerprint(&spki_fingerprint(&cert)), certificate_fingerprint(&cert))))
}
fn read_existing(path: &Path) -> R<Option<Vec<u8>>> {
    if fs::symlink_metadata(path).is_ok_and(|m| m.file_type().is_symlink()) {
        return Err(format!("TLS identity must not be a symbolic link: {}", path.display()));
    }
    match fs::read(path) {
        Ok(v) => Ok(Some(v)),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(e) => Err(format!("Cannot read {}: {e}", path.display())),
    }
}
fn write_new(path: &Path, bytes: &[u8], private: bool) -> R<()> {
    let mut options = fs::OpenOptions::new();
    options.create_new(true).write(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        if private {
            options.mode(0o600);
        }
    }
    #[cfg(not(unix))]
    let _ = private;
    let mut file = options.open(path).map_err(|e| format!("Cannot create {}: {e}", path.display()))?;
    file.write_all(bytes)
        .and_then(|_| file.sync_all())
        .map_err(|e| format!("Cannot save {}: {e}", path.display()))
}
/// SHA-256 of the complete SPKI DER. Panics if cert_der is not a valid X.509 certificate.
/// Load untrusted certificates with ParsedCertificate::try_from before calling this helper.
pub fn spki_fingerprint(cert_der: &[u8]) -> [u8; 32] {
    let cert = CertificateDer::from(cert_der);
    let parsed = ParsedCertificate::try_from(&cert).expect("valid X.509 certificate");
    Sha256::digest(parsed.subject_public_key_info().as_ref()).into()
}
pub fn format_spki_fingerprint(fingerprint: &[u8; 32]) -> String {
    base32(fingerprint)
}
/// RFC 4648 base32 without padding.
pub(crate) fn base32(bytes: &[u8]) -> String {
    const ALPHABET: &[u8] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
    let mut out = String::with_capacity(bytes.len().div_ceil(5) * 8);
    let mut bits = 0;
    let mut buffer = 0u32;
    for byte in bytes {
        buffer = (buffer << 8) | u32::from(*byte);
        bits += 8;
        while bits >= 5 {
            bits -= 5;
            out.push(ALPHABET[((buffer >> bits) & 31) as usize] as char);
        }
    }
    if bits > 0 {
        out.push(ALPHABET[((buffer << (5 - bits)) & 31) as usize] as char);
    }
    out
}
pub fn certificate_fingerprint(cert_der: &[u8]) -> String {
    Sha256::digest(cert_der).iter().map(|b| format!("{b:02X}")).collect::<Vec<_>>().join(":")
}

const MAX_PENDING_HANDSHAKES: usize = 256;
const PENDING_PER_SOURCE: usize = 16;
const CONNECTIONS_PER_SOURCE: usize = 64;
const HANDSHAKE_TIMEOUT: Duration = Duration::from_secs(10);
/// Pending handshakes and live connections per source (an IPv6 source is its /64), so one host can't fill the
/// shared handshake slots or hold every connection; the others keep being accepted.
#[derive(Default)]
struct Sources(std::sync::Mutex<std::collections::HashMap<IpAddr, (usize, usize)>>);
fn source_key(ip: IpAddr) -> IpAddr {
    match ip {
        IpAddr::V6(v6) => match v6.to_ipv4_mapped() {
            Some(v4) => IpAddr::V4(v4),
            None => IpAddr::V6((u128::from(v6) & !((1u128 << 64) - 1)).into()),
        },
        v4 => v4,
    }
}
impl Sources {
    fn admit(self: &Arc<Self>, ip: IpAddr) -> Option<Slot> {
        let ip = source_key(ip);
        let mut map = self.0.lock_or_recover();
        let entry = map.entry(ip).or_default();
        if entry.0 >= PENDING_PER_SOURCE || entry.0 + entry.1 >= CONNECTIONS_PER_SOURCE {
            if *entry == (0, 0) {
                map.remove(&ip);
            }
            return None;
        }
        entry.0 += 1;
        Some(Slot { sources: self.clone(), ip, live: false })
    }
}
struct Slot {
    sources: Arc<Sources>,
    ip: IpAddr,
    live: bool,
}
impl Slot {
    fn connected(mut self) -> Self {
        if let Some(entry) = self.sources.0.lock_or_recover().get_mut(&self.ip) {
            entry.0 -= 1;
            entry.1 += 1;
        }
        self.live = true;
        self
    }
}
impl Drop for Slot {
    fn drop(&mut self) {
        let mut map = self.sources.0.lock_or_recover();
        if let Some(entry) = map.get_mut(&self.ip) {
            if self.live {
                entry.1 = entry.1.saturating_sub(1);
            } else {
                entry.0 = entry.0.saturating_sub(1);
            }
            if *entry == (0, 0) {
                map.remove(&self.ip);
            }
        }
    }
}
/// A served TLS connection; its source slot is released when the connection closes.
pub struct LanStream {
    inner: TlsStream<TcpStream>,
    _slot: Slot,
}
impl AsyncRead for LanStream {
    fn poll_read(
        mut self: Pin<&mut Self>,
        cx: &mut Context<'_>,
        buf: &mut ReadBuf<'_>,
    ) -> Poll<std::io::Result<()>> {
        Pin::new(&mut self.inner).poll_read(cx, buf)
    }
}
impl AsyncWrite for LanStream {
    fn poll_write(
        mut self: Pin<&mut Self>,
        cx: &mut Context<'_>,
        buf: &[u8],
    ) -> Poll<std::io::Result<usize>> {
        Pin::new(&mut self.inner).poll_write(cx, buf)
    }
    fn poll_write_vectored(
        mut self: Pin<&mut Self>,
        cx: &mut Context<'_>,
        bufs: &[std::io::IoSlice<'_>],
    ) -> Poll<std::io::Result<usize>> {
        Pin::new(&mut self.inner).poll_write_vectored(cx, bufs)
    }
    fn is_write_vectored(&self) -> bool {
        self.inner.is_write_vectored()
    }
    fn poll_flush(mut self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<std::io::Result<()>> {
        Pin::new(&mut self.inner).poll_flush(cx)
    }
    fn poll_shutdown(mut self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<std::io::Result<()>> {
        Pin::new(&mut self.inner).poll_shutdown(cx)
    }
}
/// Handshakes run in their own tasks so a silent client never blocks accept; a source over its cap is closed at once.
pub(crate) struct TlsListener {
    listener: TcpListener,
    acceptor: TlsAcceptor,
    pending: JoinSet<Option<(LanStream, SocketAddr)>>,
    sources: Arc<Sources>,
}
impl TlsListener {
    pub(crate) fn new(listener: TcpListener, config: Arc<rustls::ServerConfig>) -> Self {
        Self {
            listener,
            acceptor: TlsAcceptor::from(config),
            pending: JoinSet::new(),
            sources: Default::default(),
        }
    }
}
impl axum::serve::Listener for TlsListener {
    type Io = LanStream;
    type Addr = SocketAddr;
    async fn accept(&mut self) -> (Self::Io, Self::Addr) {
        loop {
            tokio::select! {
             result=self.pending.join_next(),if !self.pending.is_empty()=>{if let Some(Ok(Some(connection)))=result{return connection;}},
             result=self.listener.accept(),if self.pending.len()<MAX_PENDING_HANDSHAKES=>{match result{
              Ok((stream,peer))=>{let Some(slot)=self.sources.admit(peer.ip())else{drop(stream);continue;};let acceptor=self.acceptor.clone();self.pending.spawn(async move{match tokio::time::timeout(HANDSHAKE_TIMEOUT,acceptor.accept(stream)).await{Ok(Ok(tls))=>Some((LanStream{inner:tls,_slot:slot.connected()},peer)),_=>None}});},
              Err(_)=>tokio::time::sleep(Duration::from_millis(100)).await
             }}
            }
        }
    }
    fn local_addr(&self) -> std::io::Result<SocketAddr> {
        self.listener.local_addr()
    }
}
#[derive(Clone, Copy, Debug)]
pub(crate) struct PeerAddr(pub SocketAddr);
impl axum::extract::connect_info::Connected<axum::serve::IncomingStream<'_, TcpListener>> for PeerAddr {
    fn connect_info(stream: axum::serve::IncomingStream<'_, TcpListener>) -> Self {
        Self(*stream.remote_addr())
    }
}
impl axum::extract::connect_info::Connected<axum::serve::IncomingStream<'_, TlsListener>> for PeerAddr {
    fn connect_info(stream: axum::serve::IncomingStream<'_, TlsListener>) -> Self {
        Self(*stream.remote_addr())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn identity_is_persistent_private_and_never_repaired_silently() {
        let t = tempfile::tempdir().unwrap();
        let settings = crate::network::NetworkSettings::for_test("192.168.50.154".parse().unwrap(), 14830);
        let first = LanTls::load_or_generate(t.path(), &settings).unwrap();
        let key = fs::read(t.path().join("lan-key.pem")).unwrap();
        let cert = fs::read(t.path().join("lan-cert.pem")).unwrap();
        let fingerprint = spki_fingerprint(&first.cert_der);
        assert_eq!(validate_identity(&key, &cert).unwrap(), fingerprint);
        let parsed_key = rcgen::KeyPair::from_pem(std::str::from_utf8(&key).unwrap()).unwrap();
        assert_eq!(fingerprint, <[u8; 32]>::from(Sha256::digest(parsed_key.public_key_der())));
        assert_eq!(format_spki_fingerprint(&fingerprint).len(), 52);
        assert!(format_spki_fingerprint(&fingerprint)
            .bytes()
            .all(|b| b.is_ascii_uppercase() || (b'2'..=b'7').contains(&b)));
        assert_eq!(format_spki_fingerprint(&[0; 32]), "A".repeat(52));
        assert_eq!(format_spki_fingerprint(&[255; 32]), format!("{}Q", "7".repeat(51)));
        assert_eq!(certificate_fingerprint(&first.cert_der).len(), 95);
        assert_eq!(
            certificate_fingerprint(b"abc"),
            "BA:78:16:BF:8F:01:CF:EA:41:41:40:DE:5D:AE:22:23:B0:03:61:A3:96:17:7A:9C:B4:10:FF:61:F2:00:15:AD"
        );
        let second = LanTls::load_or_generate(t.path(), &settings).unwrap();
        assert_eq!(spki_fingerprint(&second.cert_der), fingerprint);
        assert_eq!(fs::read(t.path().join("lan-key.pem")).unwrap(), key);
        assert_eq!(fs::read(t.path().join("lan-cert.pem")).unwrap(), cert);
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            assert_eq!(
                fs::metadata(t.path().join("lan-key.pem")).unwrap().permissions().mode() & 0o777,
                0o600
            );
        }
        for file in ["lan-key.pem", "lan-cert.pem"] {
            fs::write(t.path().join(file), b"damaged").unwrap();
            assert!(LanTls::load_or_generate(t.path(), &settings).is_err());
            assert_eq!(fs::read(t.path().join(file)).unwrap(), b"damaged");
            fs::write(t.path().join("lan-key.pem"), &key).unwrap();
            fs::write(t.path().join("lan-cert.pem"), &cert).unwrap();
        }
        fs::remove_file(t.path().join("lan-key.pem")).unwrap();
        assert!(LanTls::load_or_generate(t.path(), &settings).is_err());
        assert!(!t.path().join("lan-key.pem").exists());
        assert_eq!(fs::read(t.path().join("lan-cert.pem")).unwrap(), cert);
    }
    #[test]
    fn mismatched_or_unreadable_identity_is_not_overwritten() {
        let a = tempfile::tempdir().unwrap();
        let b = tempfile::tempdir().unwrap();
        let settings = crate::network::NetworkSettings::for_test("192.168.1.1".parse().unwrap(), 14830);
        LanTls::load_or_generate(a.path(), &settings).unwrap();
        LanTls::load_or_generate(b.path(), &settings).unwrap();
        let wrong_key = fs::read(b.path().join("lan-key.pem")).unwrap();
        fs::write(a.path().join("lan-key.pem"), &wrong_key).unwrap();
        assert!(validate_identity(&wrong_key, &fs::read(a.path().join("lan-cert.pem")).unwrap()).is_err());
        assert!(LanTls::load_or_generate(a.path(), &settings).is_err());
        assert_eq!(fs::read(a.path().join("lan-key.pem")).unwrap(), wrong_key);
        fs::remove_file(a.path().join("lan-key.pem")).unwrap();
        fs::create_dir(a.path().join("lan-key.pem")).unwrap();
        assert!(LanTls::load_or_generate(a.path(), &settings).is_err());
        assert!(a.path().join("lan-key.pem").is_dir());
    }
    #[test]
    fn source_slots_cap_pending_handshakes_and_connections_per_host() {
        let sources = Arc::new(Sources::default());
        let host: IpAddr = "192.168.1.9".parse().unwrap();
        let pending: Vec<_> = (0..PENDING_PER_SOURCE).map(|_| sources.admit(host).unwrap()).collect();
        assert!(sources.admit(host).is_none());
        assert!(sources.admit("::ffff:192.168.1.9".parse().unwrap()).is_none());
        assert!(sources.admit("192.168.1.10".parse().unwrap()).is_some(), "other hosts are still accepted");
        let mut live: Vec<_> = pending.into_iter().map(Slot::connected).collect();
        while live.len() < CONNECTIONS_PER_SOURCE {
            live.push(sources.admit(host).unwrap().connected());
        }
        assert!(sources.admit(host).is_none());
        live.pop();
        assert!(sources.admit(host).is_some());
        drop(live);
        assert!(sources.0.lock().unwrap().is_empty());
        let a = sources.admit("2001:db8::1".parse().unwrap()).unwrap();
        assert_eq!(a.ip, source_key("2001:db8::ffff".parse().unwrap()));
    }
    #[tokio::test]
    async fn silent_clients_from_one_host_do_not_stop_the_listener() {
        use tokio::io::{AsyncReadExt, AsyncWriteExt};
        let t = tempfile::tempdir().unwrap();
        let settings = crate::network::NetworkSettings::for_test("127.0.0.1".parse().unwrap(), 14830);
        let tls = LanTls::load_or_generate(t.path(), &settings).unwrap();
        let tcp = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = tcp.local_addr().unwrap();
        let server = tokio::spawn(async move {
            axum::serve(
                TlsListener::new(tcp, tls.config),
                axum::Router::new().route("/api/health", axum::routing::get(|| async { "ok" })),
            )
            .await
            .unwrap()
        });
        let mut silent = Vec::new();
        for _ in 0..PENDING_PER_SOURCE {
            silent.push(TcpStream::connect(addr).await.unwrap());
        }
        let mut refused = TcpStream::connect(addr).await.unwrap();
        let mut byte = [0; 1];
        assert_eq!(
            tokio::time::timeout(Duration::from_secs(5), refused.read(&mut byte)).await.unwrap().unwrap_or(0),
            0,
            "over-cap source is closed at once"
        );
        let socket = tokio::net::TcpSocket::new_v4().unwrap();
        socket.bind("127.0.0.2:0".parse().unwrap()).unwrap();
        let stream = socket.connect(addr).await.unwrap();
        let config =
            rustls::ClientConfig::builder_with_provider(Arc::new(rustls::crypto::ring::default_provider()))
                .with_safe_default_protocol_versions()
                .unwrap()
                .dangerous()
                .with_custom_certificate_verifier(Arc::new(AcceptAny))
                .with_no_client_auth();
        let mut tls = tokio::time::timeout(
            Duration::from_secs(5),
            tokio_rustls::TlsConnector::from(Arc::new(config))
                .connect("nas.local".try_into().unwrap(), stream),
        )
        .await
        .unwrap()
        .unwrap();
        tls.write_all(b"GET /api/health HTTP/1.1\r\nHost: nas.local\r\nConnection: close\r\n\r\n")
            .await
            .unwrap();
        let mut response = Vec::new();
        tls.read_to_end(&mut response).await.ok();
        assert!(String::from_utf8_lossy(&response).ends_with("ok"));
        drop(silent);
        server.abort();
    }
    #[derive(Debug)]
    struct AcceptAny;
    impl rustls::client::danger::ServerCertVerifier for AcceptAny {
        fn verify_server_cert(
            &self,
            _: &CertificateDer<'_>,
            _: &[CertificateDer<'_>],
            _: &rustls::pki_types::ServerName<'_>,
            _: &[u8],
            _: rustls::pki_types::UnixTime,
        ) -> Result<rustls::client::danger::ServerCertVerified, rustls::Error> {
            Ok(rustls::client::danger::ServerCertVerified::assertion())
        }
        fn verify_tls12_signature(
            &self,
            _: &[u8],
            _: &CertificateDer<'_>,
            _: &rustls::DigitallySignedStruct,
        ) -> Result<rustls::client::danger::HandshakeSignatureValid, rustls::Error> {
            Ok(rustls::client::danger::HandshakeSignatureValid::assertion())
        }
        fn verify_tls13_signature(
            &self,
            _: &[u8],
            _: &CertificateDer<'_>,
            _: &rustls::DigitallySignedStruct,
        ) -> Result<rustls::client::danger::HandshakeSignatureValid, rustls::Error> {
            Ok(rustls::client::danger::HandshakeSignatureValid::assertion())
        }
        fn supported_verify_schemes(&self) -> Vec<rustls::SignatureScheme> {
            rustls::crypto::ring::default_provider().signature_verification_algorithms.supported_schemes()
        }
    }
    #[tokio::test]
    async fn tls12_and_tls13_verify_the_generated_certificate_without_sockets() {
        use tokio::io::{AsyncReadExt, AsyncWriteExt};
        let t = tempfile::tempdir().unwrap();
        let settings = crate::network::NetworkSettings::for_test("192.168.1.1".parse().unwrap(), 14830);
        let tls = LanTls::load_or_generate(t.path(), &settings).unwrap();
        for version in [&rustls::version::TLS12, &rustls::version::TLS13] {
            let mut roots = rustls::RootCertStore::empty();
            roots.add(tls.cert_der.clone()).unwrap();
            let config = rustls::ClientConfig::builder_with_provider(Arc::new(
                rustls::crypto::ring::default_provider(),
            ))
            .with_protocol_versions(&[version])
            .unwrap()
            .with_root_certificates(roots)
            .with_no_client_auth();
            let (client, server) = tokio::io::duplex(8192);
            let acceptor = TlsAcceptor::from(tls.config.clone());
            let server = tokio::spawn(async move {
                let mut stream = acceptor.accept(server).await.unwrap();
                let mut request = [0; 4];
                stream.read_exact(&mut request).await.unwrap();
                assert_eq!(&request, b"ping");
                stream.write_all(b"pong").await.unwrap();
                stream.shutdown().await.unwrap();
            });
            let connector = tokio_rustls::TlsConnector::from(Arc::new(config));
            let mut stream = connector.connect("nas.local".try_into().unwrap(), client).await.unwrap();
            assert_eq!(stream.get_ref().1.protocol_version(), Some(version.version));
            stream.write_all(b"ping").await.unwrap();
            let mut response = Vec::new();
            stream.read_to_end(&mut response).await.unwrap();
            assert_eq!(response, b"pong");
            server.await.unwrap();
        }
        let (mut client, server) = tokio::io::duplex(8192);
        client.write_all(b"GET /api/health HTTP/1.1\r\nHost: nas.local\r\n\r\n").await.unwrap();
        assert!(tokio::time::timeout(Duration::from_secs(1), TlsAcceptor::from(tls.config).accept(server))
            .await
            .unwrap()
            .is_err());
    }
}
