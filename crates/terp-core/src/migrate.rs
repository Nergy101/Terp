//! One-time move of the user's data from the old `~/.harbor` folder (the app was called Harbor)
//! to `~/.terp`. The old folder is copied, never modified or deleted, so a downgrade still works.
use anyhow::{Context, Result};
use std::path::Path;

/// File names that changed with the rename; everything else keeps its name.
const RENAMED: &[(&str, &str)] = &[("harbor.db", "terp.db")];

/// What happened, for logging.
#[derive(Debug, PartialEq, Eq)]
pub enum Migration {
    /// `~/.terp` already exists, so there is nothing to do.
    AlreadyMigrated,
    /// There was no `~/.harbor` to copy from (fresh install).
    NothingToMigrate,
    Copied,
}

/// Copy `<home>/.harbor` to `<home>/.terp` if the latter does not exist yet.
pub fn from_harbor(home: &Path) -> Result<Migration> {
    let old = home.join(".harbor");
    let new = home.join(".terp");
    if new.exists() {
        return Ok(Migration::AlreadyMigrated);
    }
    if !old.is_dir() {
        return Ok(Migration::NothingToMigrate);
    }
    std::fs::create_dir_all(&new).context("create ~/.terp")?;
    for entry in std::fs::read_dir(&old).context("read ~/.harbor")? {
        let entry = entry?;
        if !entry.file_type()?.is_file() {
            continue;
        }
        let name = entry.file_name().to_string_lossy().into_owned();
        let target = RENAMED
            .iter()
            .find(|(from, _)| *from == name)
            .map_or(name, |(_, to)| (*to).to_string());
        std::fs::copy(entry.path(), new.join(target))
            .with_context(|| format!("copy {}", entry.path().display()))?;
    }
    Ok(Migration::Copied)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_home(tag: &str) -> std::path::PathBuf {
        let dir = std::env::temp_dir().join(format!("terp-migrate-{tag}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn copies_config_and_renames_the_database() {
        let home = temp_home("copy");
        std::fs::create_dir_all(home.join(".harbor")).unwrap();
        std::fs::write(home.join(".harbor/config.toml"), "x = 1").unwrap();
        std::fs::write(home.join(".harbor/harbor.db"), "db").unwrap();

        assert_eq!(from_harbor(&home).unwrap(), Migration::Copied);

        assert_eq!(
            std::fs::read_to_string(home.join(".terp/config.toml")).unwrap(),
            "x = 1"
        );
        assert_eq!(
            std::fs::read_to_string(home.join(".terp/terp.db")).unwrap(),
            "db"
        );
        assert!(
            home.join(".harbor/harbor.db").exists(),
            "old folder is left alone"
        );
        let _ = std::fs::remove_dir_all(&home);
    }

    #[test]
    fn never_overwrites_an_existing_terp_folder() {
        let home = temp_home("exists");
        std::fs::create_dir_all(home.join(".harbor")).unwrap();
        std::fs::write(home.join(".harbor/config.toml"), "old").unwrap();
        std::fs::create_dir_all(home.join(".terp")).unwrap();
        std::fs::write(home.join(".terp/config.toml"), "new").unwrap();

        assert_eq!(from_harbor(&home).unwrap(), Migration::AlreadyMigrated);
        assert_eq!(
            std::fs::read_to_string(home.join(".terp/config.toml")).unwrap(),
            "new"
        );
        let _ = std::fs::remove_dir_all(&home);
    }

    #[test]
    fn fresh_install_has_nothing_to_migrate() {
        let home = temp_home("fresh");
        assert_eq!(from_harbor(&home).unwrap(), Migration::NothingToMigrate);
        assert!(!home.join(".terp").exists());
        let _ = std::fs::remove_dir_all(&home);
    }
}
