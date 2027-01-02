//! Telling what was deleted from what cannot be reached.
//!
//! Both fail to open, and they are opposites: a deleted film should leave the
//! library, and one on a drive in a drawer should be there when it is plugged
//! back in. Everything that decides to forget something asks here first.

use std::collections::HashMap;
use std::io::ErrorKind;
use std::path::{Component, Path, PathBuf};

use serde::Serialize;

#[derive(Serialize, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum Where {
    There,
    /// Its drive is here and says it has no such thing.
    Gone,
    /// Nobody can say: the drive is unplugged or the server is asleep.
    Away,
}

/// What came of reading the top of a drive.
#[derive(Clone, Copy, PartialEq)]
enum Root {
    Open,
    /// It is there and may not be listed, as the top of a share often is.
    Closed,
    Absent,
}

/// Looks for files and folders, asking after each drive once.
///
/// A share that is off takes seconds to say so, and a history can hold two
/// hundred files from it.
#[derive(Default)]
pub struct Looker {
    roots: HashMap<PathBuf, Root>,
}

impl Looker {
    pub fn find(&mut self, path: &Path) -> Where {
        let Some(root) = root_of(path) else {
            return Where::Away;
        };
        let root =
            *self
                .roots
                .entry(root)
                .or_insert_with_key(|root| match std::fs::read_dir(root) {
                    Ok(_) => Root::Open,
                    Err(err) if err.kind() == ErrorKind::PermissionDenied => Root::Closed,
                    Err(_) => Root::Absent,
                });
        if root == Root::Absent {
            return Where::Away;
        }
        match std::fs::metadata(path) {
            Ok(_) => Where::There,
            Err(err) if err.kind() == ErrorKind::NotFound && root == Root::Open => Where::Gone,
            Err(_) => Where::Away,
        }
    }
}

/// The top of the drive or the share a path is on.
pub fn root_of(path: &Path) -> Option<PathBuf> {
    let root: PathBuf = path
        .components()
        .take_while(|part| matches!(part, Component::Prefix(_) | Component::RootDir))
        .collect();
    (!root.as_os_str().is_empty()).then_some(root)
}

/// The number Windows gave the volume a path is on when it was formatted.
///
/// A drive letter is lent to whatever is plugged in. Without this, another
/// stick in the same port looks like the first one with everything deleted.
#[cfg(windows)]
pub fn volume(path: &Path) -> Option<u32> {
    use std::os::windows::ffi::OsStrExt;
    use windows_sys::Win32::Storage::FileSystem::GetVolumeInformationW;

    let root: Vec<u16> = root_of(path)?
        .as_os_str()
        .encode_wide()
        .chain([0])
        .collect();
    let mut serial = 0;
    // SAFETY: the name ends in a zero and outlives the call, and every buffer
    // not wanted is null with a length of none.
    let said = unsafe {
        GetVolumeInformationW(
            root.as_ptr(),
            std::ptr::null_mut(),
            0,
            &mut serial,
            std::ptr::null_mut(),
            std::ptr::null_mut(),
            std::ptr::null_mut(),
            0,
        )
    };
    (said != 0).then_some(serial)
}

#[cfg(not(windows))]
pub fn volume(_path: &Path) -> Option<u32> {
    None
}

#[cfg(test)]
pub mod tests {
    use super::*;
    use crate::store::tests::Scratch;

    /// The top of a drive that is not connected.
    pub fn unplugged() -> Option<String> {
        ('D'..='Z')
            .rev()
            .map(|letter| format!("{letter}:\\"))
            .find(|root| !Path::new(root).exists())
    }

    #[test]
    fn files_and_folders_are_there_until_they_are_deleted() {
        let scratch = Scratch::new();
        let folder = scratch.0.join("Films");
        let film = folder.join("a.mkv");
        std::fs::create_dir(&folder).unwrap();
        std::fs::write(&film, b"a").unwrap();
        let find = |path: &Path| Looker::default().find(path);
        assert_eq!(find(&folder), Where::There);
        assert_eq!(find(&film), Where::There);
        std::fs::remove_dir_all(&folder).unwrap();
        assert_eq!(find(&folder), Where::Gone);
        assert_eq!(find(&film), Where::Gone);
    }

    #[cfg(windows)]
    #[test]
    fn what_cannot_be_asked_about_is_away() {
        let mut looker = Looker::default();
        if let Some(root) = unplugged() {
            assert_eq!(
                looker.find(&Path::new(&root).join("Films").join("a.mkv")),
                Where::Away
            );
        }
        assert_eq!(
            looker.find(Path::new(r"\\no-such-server.invalid\films\a.mkv")),
            Where::Away
        );
        // A name that is no path at all has no drive to ask.
        assert_eq!(looker.find(Path::new("a.mkv")), Where::Away);
    }

    #[cfg(windows)]
    #[test]
    fn a_volume_has_the_same_number_wherever_it_is_asked_from() {
        let scratch = Scratch::new();
        assert!(volume(&scratch.0).is_some());
        assert_eq!(volume(&scratch.0), volume(&scratch.0.join("no such")));
    }
}
