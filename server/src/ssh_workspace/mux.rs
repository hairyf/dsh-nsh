//! Channel 0 carries the existing editor/PTY agent. Additional channels
//! carry DSH's SSH exec requests, including its long-lived Node daemon.
//! Only the local native backend can open a channel. No frontend exec RPC.
use super::{AGENT, password};
use anyhow::{Context, Result, ensure};
use serde_json::json;
use std::{
    collections::HashMap,
    fs,
    path::{Path, PathBuf},
    sync::{Arc, Mutex},
    time::Duration,
};
#[cfg(windows)]
#[path = "../service/gateway_runtime/private_dir.rs"]
mod private_dir;
use tokio::{
    io::{AsyncRead, AsyncReadExt, AsyncWrite, AsyncWriteExt, DuplexStream},
    net::{TcpListener, TcpStream},
    sync::mpsc,
    task::JoinSet,
    time::timeout,
};

#[path = "preview.rs"]
mod preview;
const OPEN: u8 = 1;
const DATA: u8 = 2;
const EOF: u8 = 3;
const CANCEL: u8 = 4;
const STDERR: u8 = 5;
const EXIT: u8 = 6;
const LIMIT: usize = 1 << 20;
const LOCAL_WRITE_TIMEOUT: Duration = Duration::from_secs(5);
pub(super) const SCRIPT: &[u8] = include_bytes!("mux.py");

struct Frame {
    id: u32,
    op: u8,
    data: Vec<u8>,
}
type Tx = mpsc::Sender<Frame>;
type Routes = Arc<Mutex<HashMap<u32, Tx>>>;

pub(super) struct Mux {
    tx: Tx,
    routes: Routes,
    previews: preview::Previews,
    tasks: JoinSet<Result<()>>,
    relay: Arc<Mutex<Option<Relay>>>,
}

struct Relay {
    path: PathBuf,
    ticket: String,
    _stop: tokio::sync::oneshot::Sender<()>,
}

// Serialize descriptor replacement with the ownership check and unlink, even
// when two desktop windows use separate native processes for the same profile.
fn lock_descriptors(path: &Path) -> std::io::Result<fs::File> {
    let lock = fs::OpenOptions::new()
        .create(true)
        .truncate(false)
        .write(true)
        .open(path.with_file_name("mux.lock"))?;
    fs2::FileExt::lock_exclusive(&lock)?;
    Ok(lock)
}

fn publish_descriptor(path: &Path, data: &[u8]) -> Result<()> {
    let _lock = lock_descriptors(path)?;
    #[cfg(not(windows))]
    crate::store::write_atomic(path, data, true)?;
    #[cfg(windows)]
    {
        // Unix mode bits have no effect on Windows. Create the file with a
        // private ACL before renaming it on the same volume beside relay.cjs.
        let dir = path.with_file_name("mux-private");
        private_dir::private_dir(&dir)?;
        let tmp = dir.join(uuid::Uuid::new_v4().to_string());
        crate::store::write_atomic(&tmp, data, true)?;
        if let Err(err) = fs::rename(&tmp, path) {
            let _ = fs::remove_file(&tmp);
            return Err(err.into());
        }
    }
    Ok(())
}

impl Drop for Relay {
    fn drop(&mut self) {
        let Ok(_lock) = lock_descriptors(&self.path) else {
            return;
        };
        if let Ok(data) = fs::read(&self.path)
            && let Ok(info) = serde_json::from_slice::<serde_json::Value>(&data)
            && info["ticket"] == self.ticket
        {
            let _ = fs::remove_file(&self.path);
        }
    }
}

async fn write(mut input: impl AsyncWrite + Unpin, mut rx: mpsc::Receiver<Frame>) -> Result<()> {
    input.write_all(SCRIPT).await?;
    while let Some(Frame { id, op, data }) = rx.recv().await {
        input.write_u32(id).await?;
        input.write_u8(op).await?;
        input.write_u32(data.len() as u32).await?;
        input.write_all(&data).await?;
    }
    Ok(())
}

async fn read(mut out: impl AsyncRead + Unpin, routes: &Routes) -> Result<()> {
    loop {
        let id = out.read_u32().await?;
        let op = out.read_u8().await?;
        let length = out.read_u32().await? as usize;
        ensure!(
            length <= LIMIT && matches!(op, DATA | STDERR | EXIT) && (op != EXIT || length == 4),
            "ssh/invalid-frame"
        );
        let mut data = vec![0; length];
        out.read_exact(&mut data).await?;
        let target = routes.lock().unwrap().get(&id).cloned();
        if let Some(target) = target {
            let _ = target.send(Frame { id, op, data }).await;
        }
    }
}

async fn channel<S: AsyncRead + AsyncWrite + Unpin>(
    io: S,
    id: u32,
    command: Vec<u8>,
    tx: Tx,
    routes: Routes,
) -> Result<()> {
    let (reply, mut rx) = mpsc::channel(16);
    routes.lock().unwrap().insert(id, reply);
    let (mut from, mut to) = tokio::io::split(io);
    let result: Result<()> = async {
        tx.send(Frame {
            id,
            op: OPEN,
            data: command,
        })
        .await?;
        let mut buffer = vec![0u8; 64 * 1024];
        let mut eof = false;
        loop {
            tokio::select! {
                read=from.read(&mut buffer), if !eof =>{
                    let n=read?;
                    eof=n==0;
                    tx.send(Frame{id,op:if eof{EOF}else{DATA},data:buffer[..n].to_vec()}).await?;
                }
                frame=rx.recv()=>{
                    let frame=frame.context("ssh/disconnected")?;
                    if id==0 {
                        if frame.op==DATA {to.write_all(&frame.data).await?;}
                    } else {
                        // A local exec client may stop reading. Release its
                        // queue before it stalls the shared SSH reader.
                        timeout(LOCAL_WRITE_TIMEOUT, async {
                            to.write_u8(frame.op).await?;
                            to.write_u32(frame.data.len() as u32).await?;
                            to.write_all(&frame.data).await
                        }).await.context("ssh/relay-write-timeout")??;
                    }
                    if frame.op==EXIT {break}
                }
            }
        }
        Ok(())
    }
    .await;
    routes.lock().unwrap().remove(&id);
    drop(rx);
    if result.is_err() {
        let _ = tx
            .send(Frame {
                id,
                op: CANCEL,
                data: vec![],
            })
            .await;
    }
    result
}

async fn accept(
    mut stream: TcpStream,
    id: u32,
    token: Arc<String>,
    tx: Tx,
    routes: Routes,
) -> Result<()> {
    let command = timeout(Duration::from_secs(5), async {
        let mut supplied = [0u8; 64];
        stream.read_exact(&mut supplied).await?;
        ensure!(supplied == token.as_bytes(), "ssh/invalid-ticket");
        let size = stream.read_u32().await? as usize;
        ensure!(size > 0 && size <= LIMIT, "ssh/invalid-length");
        let mut command = vec![0; size];
        stream.read_exact(&mut command).await?;
        Ok::<_, anyhow::Error>(command)
    })
    .await??;
    stream.set_nodelay(true)?;
    channel(stream, id, command, tx, routes).await
}

impl Mux {
    pub(super) fn closed(&self) -> bool {
        self.tx.is_closed()
    }

    pub(super) fn start(
        input: impl AsyncWrite + Send + Unpin + 'static,
        output: impl AsyncRead + Send + Unpin + 'static,
    ) -> (Self, DuplexStream) {
        let (tx, rx) = mpsc::channel(32);
        let mut tasks = JoinSet::new();
        let routes = Routes::default();
        let (agent, client) = tokio::io::duplex(64 * 1024);
        let relay = Arc::new(Mutex::new(None));
        let published = Arc::downgrade(&relay);
        let peers = routes.clone();
        tasks.spawn(async move {
            let result = tokio::select! {
                result = read(output, &peers) => result,
                result = write(input, rx) => result,
            };
            // Revoke the relay on transport loss even before the next UI poll.
            if let Some(relay) = published.upgrade() {
                relay.lock().unwrap().take();
            }
            peers.lock().unwrap().clear();
            result
        });
        tasks.spawn(channel(
            agent,
            0,
            AGENT.to_vec(),
            tx.clone(),
            routes.clone(),
        ));
        (
            Self {
                tx,
                routes,
                previews: preview::Previews::default(),
                tasks,
                relay,
            },
            client,
        )
    }

    // DSH can restart its daemon or request another exec at any time. Keep
    // the authenticated loopback route for this mux, never the SSH password.
    pub(super) async fn publish(
        &mut self,
        dir: &Path,
        alias: &str,
        destination: &str,
    ) -> Result<()> {
        let listener = TcpListener::bind(("127.0.0.1", 0)).await?;
        let mut relay = self.relay.lock().unwrap();
        ensure!(
            relay.is_none() && !self.tx.is_closed(),
            "ssh/relay-unavailable"
        );
        let port = listener.local_addr()?.port();
        let ticket = password::ticket();
        let path = dir.join(format!("{alias}.json"));
        publish_descriptor(
            &path,
            &serde_json::to_vec(&json!({
                "ticket":ticket, "port":port, "destination":destination
            }))?,
        )?;
        let (stop, mut stopped) = tokio::sync::oneshot::channel();
        let tx = self.tx.clone();
        let routes = self.routes.clone();
        let token = Arc::new(ticket.clone());
        self.tasks.spawn(async move {
            let mut clients = JoinSet::new();
            let mut id = 0u32;
            loop {
                tokio::select! {
                    biased;
                    _=&mut stopped=>return Ok(()),
                    _=clients.join_next(), if !clients.is_empty()=>{},
                    next=listener.accept(), if clients.len()<16=>{
                        let (socket,_)=next?;
                        id=id.checked_add(1).filter(|v| *v < preview::FIRST_ID).context("ssh/channel-limit")?;
                        clients.spawn(accept(socket,id,token.clone(),tx.clone(),routes.clone()));
                    }
                }
            }
        });
        *relay = Some(Relay {
            path,
            ticket,
            _stop: stop,
        });
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn stalled_exec_releases_the_reader_and_cancels_only_its_channel() -> Result<()> {
        timeout(LOCAL_WRITE_TIMEOUT + Duration::from_secs(3), async {
            let routes = Routes::default();
            let (tx, mut requests) = mpsc::channel(4);
            let (socket, _stalled_client) = tokio::io::duplex(1);
            let task = tokio::spawn(channel(socket, 1, vec![1], tx, routes.clone()));
            assert_eq!(requests.recv().await.unwrap().op, OPEN);
            let (editor, mut replies) = mpsc::channel(1);
            routes.lock().unwrap().insert(0, editor);
            let (mut peer, reader) = tokio::io::duplex(4096);
            // More than one full exec queue, then an editor reply.
            for id in [1; 20].into_iter().chain([0]) {
                peer.write_u32(id).await?;
                peer.write_u8(DATA).await?;
                peer.write_u32(1).await?;
                peer.write_u8(42).await?;
            }
            drop(peer);
            assert!(read(reader, &routes).await.is_err());
            assert_eq!(replies.recv().await.unwrap().data, [42]);
            assert_eq!(
                task.await?.unwrap_err().to_string(),
                "ssh/relay-write-timeout"
            );
            let cancel = requests.recv().await.unwrap();
            assert_eq!((cancel.id, cancel.op), (1, CANCEL));
            Ok(())
        })
        .await?
    }
}
