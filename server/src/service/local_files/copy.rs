use super::*;
use std::fs::File;

impl Directory {
    pub(super) fn import(&self, params: Value) -> Result<Value> {
        let directory = relative(&params, "directory")?;
        let target = self.child(directory)?;
        let paths = params["paths"].as_array().context(INVALID)?;
        ensure!(
            !paths.is_empty() && paths.iter().all(Value::is_string),
            INVALID
        );
        let mut copies = Vec::new();
        let mut failed = Vec::new();
        for path in paths {
            let path = path.as_str().unwrap();
            match local_path(path).and_then(|source| target.copy(&source)) {
                Ok(name) => copies.push(joined(directory, &name)),
                Err(err) => failed.push(json!({"path":path, "error":err.to_string()})),
            }
        }
        Ok(json!({"successCount":copies.len(), "copies":copies, "failedFiles":failed}))
    }

    pub(super) fn copy(&self, path: &Path) -> Result<String> {
        let name = valid_name(path.file_name().and_then(|s| s.to_str()).context(INVALID)?)?;
        let source = open_drop(path).context(INVALID)?;
        let folder = source.metadata()?.is_dir();
        if folder {
            ensure!(
                !self.path.canonicalize()?.starts_with(path.canonicalize()?),
                "files/self-copy"
            );
        }
        // Publish only complete copies. Even a concurrent drop of the same
        // item must not overwrite another import or expose partial contents.
        let staging = format!(".dsh-import-{}", uuid::Uuid::new_v4());
        let result = if folder {
            self.dir.create_dir(&staging)?;
            self.dir
                .open_dir(&staging)
                .map_err(anyhow::Error::from)
                .and_then(|target| copy_tree(Dir::from_std_file(source), &target, 0))
        } else {
            ensure!(source.metadata()?.is_file(), INVALID);
            let dest = self
                .dir
                .open_with(&staging, OpenOptions::new().write(true).create_new(true))?;
            copy_file(source, dest)
        };
        let published = result.and_then(|_| self.publish(&staging, name));
        if published.is_err() {
            if folder {
                self.dir.remove_dir_all(&staging)?;
            } else {
                self.dir.remove_file(&staging)?;
            }
        }
        published
    }

    fn publish(&self, staging: &str, name: &str) -> Result<String> {
        let stem = Path::new(name)
            .file_stem()
            .and_then(|s| s.to_str())
            .context(INVALID)?;
        let mut candidate = name.to_owned();
        for number in 1u64.. {
            match self.rename(staging, &candidate) {
                Ok(()) => return Ok(candidate),
                Err(err) if err.kind() == io::ErrorKind::AlreadyExists => {
                    candidate = format!("{stem} ({number}){}", &name[stem.len()..]);
                }
                Err(err) => return Err(err.into()),
            }
        }
        bail!("files/exists")
    }
}

fn copy_file(mut source: File, mut target: cap_std::fs::File) -> Result<()> {
    let expected = source.metadata()?.len();
    ensure!(
        io::copy(&mut source, &mut target)? == expected,
        "files/changed"
    );
    Ok(())
}

fn copy_tree(source: Dir, target: &Dir, depth: u32) -> Result<()> {
    ensure!(depth < 128, "files/too-deep");
    for entry in source.entries()? {
        let name = entry?.file_name();
        let info = source.symlink_metadata(&name)?;
        if link(&info) {
            continue;
        }
        if info.is_dir() {
            let folder = source.open_dir(&name)?;
            target.create_dir(&name)?;
            copy_tree(folder, &target.open_dir(&name)?, depth + 1)?;
        } else if info.is_file() {
            let file = source.open(&name)?.into_std();
            let dest = target.open_with(&name, OpenOptions::new().write(true).create_new(true))?;
            copy_file(file, dest)?;
        }
    }
    Ok(())
}
