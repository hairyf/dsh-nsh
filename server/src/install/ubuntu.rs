use anyhow::{Context, Result, ensure};
use flate2::read::GzDecoder;
use std::fs::{self, File};
use std::path::Path;

// Android denies link(2) even between files owned by this app. Both Ubuntu
// archives put the regular files before their hard-linked aliases in usr/bin.
pub(super) fn unpack(bytes: &[u8], stage: &Path) -> Result<()> {
    let root = stage.canonicalize()?;
    let mut tar = tar::Archive::new(GzDecoder::new(bytes));
    for entry in tar.entries()? {
        let mut entry = entry?;
        if !entry.header().entry_type().is_hard_link() {
            ensure!(entry.unpack_in(&root)?, "Invalid Ubuntu archive path");
            continue;
        }
        let link = entry.link_name()?.context("Missing Ubuntu link source")?;
        let source = root.join(link).canonicalize()?;
        let target = root.join(entry.path()?);
        let parent = target
            .parent()
            .context("Missing link parent")?
            .canonicalize()?;
        ensure!(
            parent.starts_with(&root) && source.starts_with(&root) && source.is_file(),
            "Invalid Ubuntu hard link"
        );
        let mut input = File::open(&source)?;
        let mut output = File::create_new(&target)?;
        std::io::copy(&mut input, &mut output)?;
        fs::set_permissions(target, input.metadata()?.permissions())?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use flate2::{Compression, write::GzEncoder};

    #[test]
    fn android_materializes_ubuntu_aliases_as_independent_files() -> Result<()> {
        let stage = tempfile::tempdir()?;
        let mut tar = tar::Builder::new(GzEncoder::new(Vec::new(), Compression::fast()));
        let mut header = tar::Header::new_gnu();
        header.set_mode(0o755);
        header.set_size(4);
        tar.append_data(&mut header, "usr/bin/perl", &b"perl"[..])?;
        header.set_entry_type(tar::EntryType::Link);
        header.set_size(0);
        tar.append_link(&mut header, "usr/bin/perl5.38.2", "usr/bin/perl")?;
        unpack(&tar.into_inner()?.finish()?, stage.path())?;
        fs::write(stage.path().join("usr/bin/perl"), "new")?;
        assert_eq!(fs::read(stage.path().join("usr/bin/perl5.38.2"))?, b"perl");
        Ok(())
    }
}
