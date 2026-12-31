//! Android's application paths and the resolver configuration for the PRoot guest.
use anyhow::{Result, ensure};
use nsh::{
    jni::{
        self, JNIEnv,
        objects::{JByteArray, JObject, JString, JValue},
    },
    with_env,
};
use std::{
    fs,
    net::{IpAddr, Ipv4Addr, Ipv6Addr},
    path::{Path, PathBuf},
};

fn with_context<T>(
    read: impl FnOnce(&mut JNIEnv<'_>, &JObject<'_>) -> jni::errors::Result<T>,
) -> jni::errors::Result<T> {
    with_env(|env| {
        let raw = ndk_context::android_context().context();
        // SAFETY: NSH keeps this global reference for the process lifetime.
        // JObject is transparent over jobject. Borrow it without taking ownership.
        let context = unsafe { &*std::ptr::from_ref(&raw).cast::<JObject<'static>>() };
        read(env, context)
    })
}

fn application_path(field: &str) -> Result<PathBuf> {
    let path = with_context(|env, context| {
        let info = env
            .call_method(
                context,
                "getApplicationInfo",
                "()Landroid/content/pm/ApplicationInfo;",
                &[],
            )?
            .l()?;
        let value = JString::from(env.get_field(info, field, "Ljava/lang/String;")?.l()?);
        Ok(PathBuf::from(String::from(env.get_string(&value)?)))
    })?;
    ensure!(
        path.is_absolute(),
        "Invalid Android application path: {field}"
    );
    Ok(path)
}

pub(super) fn native_lib_dir() -> Result<PathBuf> {
    application_path("nativeLibraryDir")
}

pub(super) fn apk_path() -> Result<PathBuf> {
    application_path("sourceDir")
}

fn network_dns(env: &mut JNIEnv<'_>, context: &JObject<'_>) -> jni::errors::Result<Vec<IpAddr>> {
    let key = env.new_string("connectivity")?;
    let manager = env
        .call_method(
            context,
            "getSystemService",
            "(Ljava/lang/String;)Ljava/lang/Object;",
            &[JValue::Object(&key)],
        )?
        .l()?;
    let network = env
        .call_method(&manager, "getActiveNetwork", "()Landroid/net/Network;", &[])?
        .l()?;
    if network.is_null() {
        return Ok(Vec::new());
    }
    let link = env
        .call_method(
            manager,
            "getLinkProperties",
            "(Landroid/net/Network;)Landroid/net/LinkProperties;",
            &[JValue::Object(&network)],
        )?
        .l()?;
    if link.is_null() {
        return Ok(Vec::new());
    }
    let servers = env
        .call_method(link, "getDnsServers", "()Ljava/util/List;", &[])?
        .l()?;
    let list = env.get_list(&servers)?;
    let mut iter = list.iter(env)?;
    let mut result = Vec::new();
    while let Some(server) = iter.next(env)? {
        let server = env.auto_local(server);
        let address = env.call_method(&server, "getAddress", "()[B", &[])?.l()?;
        let bytes = env.auto_local(JByteArray::from(address));
        let bytes = env.convert_byte_array(&*bytes)?;
        let ip = match bytes.as_slice() {
            [a, b, c, d] => IpAddr::V4(Ipv4Addr::new(*a, *b, *c, *d)),
            raw => match <[u8; 16]>::try_from(raw) {
                Ok(value) => IpAddr::V6(Ipv6Addr::from(value)),
                Err(_) => continue,
            },
        };
        let link_local = match ip {
            IpAddr::V4(v4) => v4.is_link_local(),
            IpAddr::V6(v6) => v6.is_unicast_link_local(),
        };
        if !link_local && !result.contains(&ip) {
            result.push(ip);
        }
    }
    Ok(result)
}

pub(super) fn write_dns(rootfs: &Path) -> Result<()> {
    let etc = rootfs.join("etc");
    fs::create_dir_all(&etc)?;
    ensure!(
        etc.symlink_metadata()?.is_dir(),
        "Invalid guest /etc directory"
    );

    // Keep the first two distinct network servers, IPv4 first, then fill glibc's
    // three slots with GuestSetup's fallbacks, including when Android is offline.
    let mut servers = with_context(network_dns).unwrap_or_default();
    servers.sort_by_key(IpAddr::is_ipv6);
    servers.truncate(2);
    for fallback in [[223, 5, 5, 5], [119, 29, 29, 29], [8, 8, 8, 8]] {
        let ip = IpAddr::from(fallback);
        if !servers.contains(&ip) {
            servers.push(ip);
        }
        if servers.len() == 3 {
            break;
        }
    }
    let mut config = String::new();
    for server in servers {
        config.push_str(&format!("nameserver {server}\n"));
    }
    config.push_str("options timeout:2 attempts:2\n");
    // Replace Ubuntu's symlink to systemd-resolved itself, never its target.
    let resolver = etc.join("resolv.conf");
    if !resolver.symlink_metadata().is_ok_and(|m| m.is_file())
        || fs::read(&resolver).ok().as_deref() != Some(config.as_bytes())
    {
        crate::store::write_atomic(&resolver, config.as_bytes(), false)?;
    }
    let hosts = etc.join("hosts");
    if !hosts
        .symlink_metadata()
        .is_ok_and(|m| m.is_file() && m.len() > 0)
    {
        crate::store::write_atomic(
            &hosts,
            b"127.0.0.1 localhost\n::1 localhost ip6-localhost ip6-loopback\n",
            false,
        )?;
    }
    Ok(())
}
