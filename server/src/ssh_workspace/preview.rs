//! One loopback listener per preview tab. Raw streams preserve HTTP upgrades.
use super::*;
use std::sync::atomic::{AtomicU32, Ordering};
use tokio::sync::oneshot;

const PREVIEW: u8 = 7;
pub(super) const FIRST_ID: u32 = 1 << 31;

#[derive(Default)]
pub(super) struct Previews {
    sequence: Arc<AtomicU32>,
    stops: HashMap<String, oneshot::Sender<()>>,
}

struct Route {
    id: u32,
    tx: Tx,
    routes: Routes,
}

impl Drop for Route {
    fn drop(&mut self) {
        if self.routes.lock().unwrap().remove(&self.id).is_some() {
            let frame = Frame {
                id: self.id,
                op: CANCEL,
                data: vec![],
            };
            if let Err(mpsc::error::TrySendError::Full(frame)) = self.tx.try_send(frame) {
                let tx = self.tx.clone();
                tokio::spawn(async move {
                    let _ = tx.send(frame).await;
                });
            }
        }
    }
}

async fn relay(mut socket: TcpStream, route: Route, port: u16, family: u8) -> Result<()> {
    socket.set_nodelay(true)?;
    let (reply, mut rx) = mpsc::channel(16);
    let id = route.id;
    route.routes.lock().unwrap().insert(id, reply);
    route
        .tx
        .send(Frame {
            id,
            op: PREVIEW,
            data: [port.to_be_bytes().as_slice(), &[family]].concat(),
        })
        .await?;
    let mut buffer = vec![0u8; 64 * 1024];
    let mut sent_eof = false;
    loop {
        tokio::select! {
            read=socket.read(&mut buffer), if !sent_eof => {
                let n = read?;
                sent_eof = n==0;
                route.tx.send(Frame{id,op:if sent_eof {EOF} else {DATA},data:buffer[..n].to_vec()}).await?;
            }
            frame=rx.recv()=>match frame {
                Some(f) if f.op==DATA => {
                    timeout(LOCAL_WRITE_TIMEOUT,socket.write_all(&f.data)).await??;
                }
                Some(f) if f.op==STDERR => {} // never render remote diagnostics as a page
                _ => {
                    route.routes.lock().unwrap().remove(&id);
                    break;
                }
            }
        }
    }
    Ok(())
}

impl Mux {
    pub(in crate::ssh_workspace) fn stop_preview(&mut self, id: &str) {
        self.previews.stops.remove(id);
    }

    pub(in crate::ssh_workspace) async fn preview(
        &mut self,
        port: u16,
        family: u8,
    ) -> Result<serde_json::Value> {
        ensure!(port > 0 && !self.closed(), "ssh/preview-unavailable");
        self.previews.stops.retain(|_, stop| !stop.is_closed());
        ensure!(self.previews.stops.len() < 8, "ssh/preview-limit");
        let listener = TcpListener::bind(("127.0.0.1", 0)).await?;
        let local = listener.local_addr()?.port();
        let key = uuid::Uuid::new_v4().to_string();
        let (stop, mut stopped) = oneshot::channel();
        let seq = self.previews.sequence.clone();
        let tx = self.tx.clone();
        let routes = self.routes.clone();
        while self.tasks.try_join_next().is_some() {}
        self.tasks.spawn(async move {
            let mut sockets = JoinSet::new();
            loop {
                tokio::select! {
                    biased;
                    _=&mut stopped=>return Ok(()),
                    _=tx.closed()=>return Ok(()),
                    _=sockets.join_next(), if !sockets.is_empty()=>{},
                    ready=listener.accept(), if sockets.len()<12=>{
                        let (socket, _) = ready?;
                        let n = seq.fetch_update(Ordering::Relaxed,Ordering::Relaxed,|n| (n<FIRST_ID).then_some(n+1))
                            .map_err(|_| anyhow::anyhow!("ssh/channel-limit"))?;
                        let route=Route {id:FIRST_ID+n,tx:tx.clone(),routes:routes.clone()};
                        sockets.spawn(relay(socket,route,port,family));
                    }
                }
            }
        });
        self.previews.stops.insert(key.clone(), stop);
        Ok(json!({"id":key, "localPort":local}))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[tokio::test]
    async fn ssh_preview_roundtrip_and_revoke() -> Result<()> {
        timeout(Duration::from_secs(5), async {
            let (link, mut peer) = tokio::io::duplex(256 * 1024);
            let (rx, tx) = tokio::io::split(link);
            let (mut mux, _editor) = Mux::start(tx, rx);
            peer.read_exact(&mut vec![0u8; SCRIPT.len()]).await?;
            assert_eq!(peer.read_u32().await?, 0);
            assert_eq!(peer.read_u8().await?, OPEN);
            let n = peer.read_u32().await?;
            peer.read_exact(&mut vec![0u8; n as usize]).await?;
            assert!(mux.preview(0, 0).await.is_err());
            let info = mux.preview(3000, 6).await?;
            let port = info["localPort"].as_u64().unwrap() as u16;
            let mut client = TcpStream::connect(("127.0.0.1", port)).await?;
            client.write_all(b"GET /").await?;
            let id = peer.read_u32().await?;
            assert!(id >= FIRST_ID);
            assert_eq!(peer.read_u8().await?, PREVIEW);
            assert_eq!(peer.read_u32().await?, 3);
            assert_eq!(peer.read_u16().await?, 3000);
            assert_eq!(peer.read_u8().await?, 6);
            assert_eq!(peer.read_u32().await?, id);
            assert_eq!(peer.read_u8().await?, DATA);
            assert_eq!(peer.read_u32().await?, 5);
            let mut data = [0u8; 5];
            peer.read_exact(&mut data).await?;
            assert_eq!(&data, b"GET /");
            peer.write_u32(id).await?;
            peer.write_u8(DATA).await?;
            peer.write_u32(5).await?;
            peer.write_all(b"hello").await?;
            client.read_exact(&mut data).await?;
            assert_eq!(&data, b"hello");
            mux.stop_preview(info["id"].as_str().unwrap());
            assert_eq!(client.read(&mut data).await?, 0);
            assert!(TcpStream::connect(("127.0.0.1", port)).await.is_err());
            Ok::<(), anyhow::Error>(())
        })
        .await?
    }
}
