//! What is in the folders somebody asked to have watched.
//!
//! The walk is cheap and the reading is not, so the answers are kept: a file
//! whose size and modification time have not changed is never read twice, and
//! looking everything over again costs about as much as listing the folders.
//! That is what lets it happen at every start rather than when asked.

use std::collections::{BTreeMap, BTreeSet, HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::Mutex;

use futures_util::StreamExt;
use serde::{Deserialize, Serialize};

use crate::files::{is_audio, is_video};
use crate::media::Media;
use crate::whereabouts::{volume, Looker, Where};
use crate::{store, tags};

/// Folders never worth walking into, whatever is in them.
const SKIPPED: &[&str] = &["$recycle.bin", "system volume information", "node_modules"];

/// Deep enough for any arrangement of music, and an end to any cycle.
const DEPTH: usize = 12;

/// Not a limit anybody should meet. It is here so that pointing Terso at a
/// whole drive is found out in a minute rather than an hour.
const LIMIT: usize = 100_000;

/// The smallest `.ts` that is a broadcast recording and not a source file.
const SMALLEST_TS: u64 = 1024 * 1024;

/// What a watched folder can hold.
const KINDS: &[&str] = &["films", "courses", "music"];

/// One track, as the library knows it.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Song {
    pub path: String,
    /// The file's own name, extension and all.
    pub file: String,
    /// The tag's title, or the file name with its extension taken off. Never
    /// empty: a row with nothing in it is a row nobody can click on purpose.
    pub title: String,
    pub artist: Option<String>,
    /// Who the *album* is by, which is not always who the track is by.
    pub album_artist: Option<String>,
    pub album: Option<String>,
    pub track: Option<u32>,
    pub disc: Option<u32>,
    pub year: Option<i32>,
    pub genre: Option<String>,
    pub duration: f64,
    /// Whether a sleeve is embedded in the file.
    pub art: bool,
    /// Last modified, in whole seconds since the epoch.
    pub modified: u64,
    /// When the file arrived on this disk. A copy keeps the date it was last
    /// changed, which for a film may be years ago, so that date cannot say.
    #[serde(default)]
    pub added: u64,
    pub size: u64,
}

/// One film, episode or clip.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Video {
    pub path: String,
    pub file: String,
    pub duration: f64,
    pub width: u32,
    pub height: u32,
    pub modified: u64,
    #[serde(default)]
    pub added: u64,
    pub size: u64,
}

/// A file the walk came across, and what the folder listing said about it.
#[derive(Clone, Debug)]
pub struct Found {
    pub path: PathBuf,
    pub modified: u64,
    pub added: u64,
    pub size: u64,
}

impl Found {
    fn new(path: PathBuf, meta: &std::fs::Metadata) -> Self {
        let seconds = |time: std::io::Result<std::time::SystemTime>| {
            time.ok()
                .and_then(|time| time.duration_since(std::time::UNIX_EPOCH).ok())
                .map(|since| since.as_secs())
        };
        let modified = seconds(meta.modified()).unwrap_or(0);
        Self {
            path,
            modified,
            added: seconds(meta.created()).unwrap_or(modified),
            size: meta.len(),
        }
    }

    pub fn at(path: &str) -> Option<Self> {
        let path = PathBuf::from(path);
        let meta = std::fs::metadata(&path).ok()?;
        Some(Self::new(path, &meta))
    }

    fn name(&self) -> String {
        crate::files::name_of(&self.path)
    }
}

impl Song {
    pub fn new(found: &Found, tags: tags::Tags) -> Self {
        let file = found.name();
        let title = tags.title.unwrap_or_else(|| {
            found
                .path
                .file_stem()
                .map_or_else(|| file.clone(), |stem| stem.to_string_lossy().into_owned())
        });
        Song {
            path: found.path.to_string_lossy().into_owned(),
            file,
            title,
            artist: tags.artist,
            album_artist: tags.album_artist,
            album: tags.album,
            track: tags.track,
            disc: tags.disc,
            year: tags.year,
            genre: tags.genre,
            duration: tags.duration,
            art: tags.art,
            modified: found.modified,
            added: found.added,
            size: found.size,
        }
    }
}

impl Video {
    fn new(found: &Found, probe: &serde_json::Value) -> Self {
        let picture = probe
            .get("streams")
            .and_then(|streams| streams.as_array())
            .and_then(|streams| {
                streams
                    .iter()
                    .find(|stream| stream.get("width").is_some_and(|width| width.is_u64()))
            });
        let side = |name: &str| {
            picture
                .and_then(|stream| stream.get(name))
                .and_then(|value| value.as_u64())
                .unwrap_or(0) as u32
        };
        Video {
            path: found.path.to_string_lossy().into_owned(),
            file: found.name(),
            duration: tags::seconds(probe),
            width: side("width"),
            height: side("height"),
            modified: found.modified,
            added: found.added,
            size: found.size,
        }
    }
}

/// What a walk of one folder turned up.
#[derive(Default, Debug)]
struct Walk {
    songs: Vec<Found>,
    videos: Vec<Found>,
    /// Folders that would not open. What was known to be in them is still
    /// believed: a drive that is unplugged has not lost its music.
    shut: Vec<String>,
    /// Watched folders that were deleted or moved. What was in them went too.
    gone: Vec<String>,
}

impl Walk {
    fn len(&self) -> usize {
        self.songs.len() + self.videos.len()
    }

    /// Iterative, because a music folder is somebody's own and a cycle in one
    /// should not be a stack overflow in here. Links are not followed.
    ///
    /// `known` is the volume the folder was on when it last opened.
    fn look_in(&mut self, root: &Path, known: Option<u32>) {
        let mut pending = vec![(root.to_path_buf(), 0usize)];
        while let Some((folder, depth)) = pending.pop() {
            let name = || folder.to_string_lossy().into_owned();
            let Ok(entries) = std::fs::read_dir(&folder) else {
                if find(&mut Looker::default(), &folder, known) != Where::Gone {
                    self.shut.push(name());
                } else if depth == 0 {
                    self.gone.push(name());
                }
                continue;
            };
            for entry in entries {
                let Ok(entry) = entry else {
                    // Unplugged halfway down the list. The rest is not known.
                    self.shut.push(name());
                    break;
                };
                if self.len() >= LIMIT {
                    return;
                }
                let Ok(kind) = entry.file_type() else {
                    continue;
                };
                let name = entry.file_name().to_string_lossy().to_lowercase();
                // A leading dot is a name its owner has asked not to be shown,
                // and is also how a file being rewritten is marked.
                if name.starts_with('.') {
                    continue;
                }
                let path = entry.path();
                if kind.is_dir() {
                    if depth < DEPTH && !SKIPPED.contains(&name.as_str()) {
                        pending.push((path, depth + 1));
                    }
                } else if kind.is_file() {
                    let (audio, video) = (is_audio(&path), is_video(&path));
                    if !audio && !video {
                        continue;
                    }
                    // Already in the listing on Windows, so this costs nothing.
                    let Ok(meta) = entry.metadata() else {
                        continue;
                    };
                    if name.ends_with(".ts") && meta.len() < SMALLEST_TS {
                        continue;
                    }
                    let found = Found::new(path, &meta);
                    if audio {
                        self.songs.push(found);
                    } else {
                        self.videos.push(found);
                    }
                }
            }
        }
    }
}

/// The library as it stands.
#[derive(Serialize, Deserialize, Default, Clone)]
#[serde(rename_all = "camelCase", default)]
pub struct Index {
    /// Folders the user has asked to be watched.
    pub folders: Vec<String>,
    /// What a watched folder holds, where somebody has said. The page works
    /// out the rest from what is inside, so only answers are kept here.
    pub kinds: BTreeMap<String, String>,
    /// Which volume each watched folder was on when it last opened.
    pub volumes: Volumes,
    /// Files taken out by hand, by `key`. They are still on the disk, so
    /// without this the next scan would bring every one of them back.
    pub hidden: BTreeSet<String>,
    pub songs: Vec<Song>,
    pub videos: Vec<Video>,
}

pub type Volumes = BTreeMap<String, u32>;

/// What a scan did.
#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Report {
    pub songs: usize,
    pub videos: usize,
    /// False when everything was as it was, and there is nothing to redraw.
    pub changed: bool,
    /// Watched folders that could not be opened, on an unplugged drive say.
    pub missing: Vec<String>,
    /// Watched folders that are no longer on a disk that is.
    pub gone: Vec<String>,
}

/// What a walk learned besides the files.
#[derive(Default)]
struct Learned {
    missing: Vec<String>,
    gone: Vec<String>,
    volumes: Volumes,
    /// Hidden files that are not there to hide any more.
    unhidden: Vec<String>,
}

pub struct Library {
    index: Mutex<Index>,
    file: PathBuf,
    scanning: Mutex<bool>,
}

impl Library {
    /// Read the library from disk, or start an empty one.
    pub fn open(dir: &Path) -> Self {
        let file = dir.join("library.json");
        Self {
            index: Mutex::new(store::load(&file).unwrap_or_default()),
            file,
            scanning: Mutex::new(false),
        }
    }

    /// The index, whatever happened to the last thread that held it. Every
    /// change to it is one assignment, so there is no half-made state to fear.
    fn held(&self) -> std::sync::MutexGuard<'_, Index> {
        self.index
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
    }

    pub fn snapshot(&self) -> Index {
        self.held().clone()
    }

    /// Add a folder to watch. False if it was covered by one already watched:
    /// watching both would file every track in it twice.
    pub fn watch(&self, folder: String) -> bool {
        let folder = folder.trim_end_matches(['\\', '/']).to_owned();
        // `D:` alone means wherever that drive was last, not the top of it.
        let folder = if folder.ends_with(':') {
            folder + "\\"
        } else {
            folder
        };
        let mut held = self.held();
        if held.folders.iter().any(|known| covers(known, &folder)) {
            return false;
        }
        // The reverse: a folder that contains one already watched replaces it.
        held.folders.retain(|known| !covers(&folder, known));
        held.kinds.retain(|known, _| !covers(&folder, known));
        held.volumes.retain(|known, _| !covers(&folder, known));
        held.folders.push(folder);
        held.folders.sort();
        self.write(&held);
        true
    }

    /// Stop watching a folder, and forget what was found under it.
    pub fn unwatch(&self, folder: &str) {
        let mut held = self.held();
        held.folders.retain(|known| known != folder);
        held.kinds.remove(folder);
        held.volumes.remove(folder);
        held.hidden.retain(|hidden| !covers(folder, hidden));
        held.songs.retain(|song| !covers(folder, &song.path));
        held.videos.retain(|video| !covers(folder, &video.path));
        self.write(&held);
    }

    /// Take files out, and keep them out. The files themselves are not touched.
    pub fn forget(&self, paths: &[String]) {
        let keys: HashSet<String> = paths.iter().map(|path| key(path)).collect();
        // One that was deleted has nothing left to keep out.
        let found = find_all(paths, &self.volumes());
        let gone: HashSet<String> = paths
            .iter()
            .zip(found)
            .filter(|(_, found)| *found == Where::Gone)
            .map(|(path, _)| key(path))
            .collect();
        let mut held = self.held();
        held.songs.retain(|song| !keys.contains(&key(&song.path)));
        held.videos
            .retain(|video| !keys.contains(&key(&video.path)));
        // One outside every watched folder is not going to be found again.
        let Index {
            folders, hidden, ..
        } = &mut *held;
        hidden.extend(
            keys.into_iter()
                .filter(|path| !gone.contains(path))
                .filter(|path| folders.iter().any(|folder| covers(folder, path))),
        );
        self.write(&held);
    }

    /// Stop keeping anything out.
    pub fn restore(&self) {
        let mut held = self.held();
        held.hidden.clear();
        self.write(&held);
    }

    pub fn volumes(&self) -> Volumes {
        self.held().volumes.clone()
    }

    /// Say what a watched folder holds.
    pub fn set_kind(&self, folder: &str, kind: &str) -> Result<(), String> {
        if !KINDS.contains(&kind) {
            return Err(format!("{kind} is not a kind of folder"));
        }
        let mut held = self.held();
        if !held.folders.iter().any(|known| known == folder) {
            return Err("that folder is not watched".into());
        }
        held.kinds.insert(folder.to_owned(), kind.to_owned());
        self.write(&held);
        Ok(())
    }

    /// Put freshly read records in place of the old, leaving the rest alone.
    ///
    /// Only for tracks under a watched folder. One edited from outside it
    /// would be added here and taken away again by the next scan.
    pub fn update(&self, songs: &[Song]) {
        if songs.is_empty() {
            return;
        }
        let mut held = self.held();
        let mut places: HashMap<String, usize> = held
            .songs
            .iter()
            .enumerate()
            .map(|(at, song)| (song.path.clone(), at))
            .collect();
        for song in songs {
            if let Some(&at) = places.get(&song.path) {
                let added = held.songs[at].added;
                held.songs[at] = Song {
                    added: first_added(added, song.added),
                    ..song.clone()
                };
            } else if held.folders.iter().any(|folder| covers(folder, &song.path))
                && !held.hidden.contains(&key(&song.path))
            {
                places.insert(song.path.clone(), held.songs.len());
                held.songs.push(song.clone());
            }
        }
        self.write(&held);
    }

    /// Whether a scan may start, and a guard that ends it.
    fn begin(&self) -> Option<Scanning<'_>> {
        let mut held = self.scanning.lock().ok()?;
        if *held {
            return None;
        }
        *held = true;
        Some(Scanning(self))
    }

    /// Look over every watched folder and read what is new in them.
    ///
    /// `progress` hears how many of the files that needed reading have been,
    /// and is not called at all when none did.
    pub async fn scan(
        &self,
        media: Option<&Media>,
        progress: impl Fn(usize, usize) + Sync,
    ) -> Result<Report, String> {
        let Some(_scanning) = self.begin() else {
            return Err("a scan is already running".into());
        };
        let before = self.snapshot();

        // Off the runtime, because a disk that has spun down can take seconds
        // to answer the first question.
        let folders = before.folders.clone();
        let known = before.volumes.clone();
        let (mut walk, volumes) = tauri::async_runtime::spawn_blocking(move || {
            let mut walk = Walk::default();
            let mut volumes = Volumes::new();
            for folder in &folders {
                let known = known.get(folder).copied();
                walk.look_in(Path::new(folder), known);
                let closed = walk.shut.contains(folder) || walk.gone.contains(folder);
                let now = if closed {
                    known
                } else {
                    volume(Path::new(folder))
                };
                volumes.extend(now.map(|now| (folder.clone(), now)));
            }
            (walk, volumes)
        })
        .await
        .map_err(|err| err.to_string())?;

        // What was taken out by hand is not read, however often it is found.
        let mut met = HashSet::new();
        if !before.hidden.is_empty() {
            let mut wanted = |found: &Found| {
                let key = key(&found.path.to_string_lossy());
                let hidden = before.hidden.contains(&key);
                if hidden {
                    met.insert(key);
                }
                !hidden
            };
            walk.songs.retain(&mut wanted);
            walk.videos.retain(&mut wanted);
        }
        let unhidden = before
            .hidden
            .iter()
            .filter(|path| !met.contains(*path))
            .filter(|path| {
                let mut closed = walk.shut.iter().chain(&walk.gone);
                !closed.any(|folder| covers(folder, path))
            })
            .cloned()
            .collect();

        let known_songs: HashMap<&str, &Song> =
            before.songs.iter().map(|s| (s.path.as_str(), s)).collect();
        let known_videos: HashMap<&str, &Video> =
            before.videos.iter().map(|v| (v.path.as_str(), v)).collect();

        let mut songs = Vec::with_capacity(walk.songs.len());
        let mut fresh_songs = Vec::new();
        for found in walk.songs {
            match known_songs.get(found.path.to_string_lossy().as_ref()) {
                Some(song) if song.size == found.size && song.modified == found.modified => songs
                    .push(Song {
                        added: first_added(song.added, found.added),
                        ..(*song).clone()
                    }),
                Some(song) => fresh_songs.push(Found {
                    added: first_added(song.added, found.added),
                    ..found
                }),
                None => fresh_songs.push(found),
            }
        }
        let mut videos = Vec::with_capacity(walk.videos.len());
        let mut fresh_videos = Vec::new();
        for found in walk.videos {
            match known_videos.get(found.path.to_string_lossy().as_ref()) {
                Some(video) if video.size == found.size && video.modified == found.modified => {
                    videos.push(Video {
                        added: first_added(video.added, found.added),
                        ..(*video).clone()
                    })
                }
                Some(video) => fresh_videos.push(Found {
                    added: first_added(video.added, found.added),
                    ..found
                }),
                None => fresh_videos.push(found),
            }
        }

        // What is behind a door that would not open is as it was.
        if !walk.shut.is_empty() {
            let shut = |path: &str| walk.shut.iter().any(|folder| covers(folder, path));
            songs.extend(before.songs.iter().filter(|s| shut(&s.path)).cloned());
            videos.extend(before.videos.iter().filter(|v| shut(&v.path)).cloned());
        }

        let total = fresh_songs.len() + fresh_videos.len();
        let done = AtomicUsize::new(0);
        if total > 0 {
            progress(0, total);
        }
        let step = || progress(done.fetch_add(1, Ordering::Relaxed) + 1, total);

        let (read, unread) = read_here(&fresh_songs, &step);
        songs.extend(read);

        if let Some(media) = media {
            // The formats this process cannot read, and every film: one
            // ffprobe each, a few at a time.
            let mut rest = futures_util::stream::iter(unread.into_iter().map(|found| async move {
                let probe = media.inspect(&found.path.to_string_lossy()).await.ok()?;
                Some(Song::new(&found, tags::from_probe(&probe)))
            }))
            .buffer_unordered(width());
            while let Some(song) = rest.next().await {
                songs.extend(song);
                step();
            }

            let mut films =
                futures_util::stream::iter(fresh_videos.into_iter().map(|found| async move {
                    let probe = media.inspect(&found.path.to_string_lossy()).await.ok()?;
                    Some(Video::new(&found, &probe))
                }))
                .buffer_unordered(width());
            while let Some(video) = films.next().await {
                videos.extend(video);
                step();
            }
        }

        let missing = before
            .folders
            .iter()
            .filter(|folder| walk.shut.contains(folder))
            .cloned()
            .collect();
        Ok(self.settle(
            songs,
            videos,
            Learned {
                missing,
                gone: walk.gone,
                volumes,
                unhidden,
            },
        ))
    }

    /// Keep what a scan found, allowing for what happened while it ran.
    fn settle(&self, mut songs: Vec<Song>, mut videos: Vec<Video>, learned: Learned) -> Report {
        let mut held = self.held();

        // A folder may have been let go since the scan began, or a file.
        let watched = |path: &str| {
            held.folders.iter().any(|folder| covers(folder, path))
                && !held.hidden.contains(&key(path))
        };
        songs.retain(|song| watched(&song.path));
        videos.retain(|video| watched(&video.path));

        // And a track may have been edited, which is newer than what was read.
        let edited: HashMap<&str, &Song> =
            held.songs.iter().map(|s| (s.path.as_str(), s)).collect();
        for song in &mut songs {
            if let Some(newer) = edited.get(song.path.as_str()) {
                if newer.modified > song.modified {
                    *song = (*newer).clone();
                }
            }
        }

        // One order, so that finding the same things is finding no change.
        songs.sort_unstable_by(|a, b| a.path.cmp(&b.path));
        songs.dedup_by(|a, b| a.path == b.path);
        videos.sort_unstable_by(|a, b| a.path.cmp(&b.path));
        videos.dedup_by(|a, b| a.path == b.path);

        let changed = held.songs != songs || held.videos != videos;
        let report = Report {
            songs: songs.len(),
            videos: videos.len(),
            changed,
            missing: learned.missing,
            gone: learned.gone,
        };
        let mut volumes = learned.volumes;
        volumes.retain(|folder, _| held.folders.contains(folder));
        let noted = held.volumes != volumes || !learned.unhidden.is_empty();
        if changed || noted {
            held.songs = songs;
            held.videos = videos;
            held.volumes = volumes;
            for path in &learned.unhidden {
                held.hidden.remove(path);
            }
            self.write(&held);
        }
        report
    }

    /// Best effort. This file is a copy of what is on the disk, and a library
    /// that cannot be saved is still a library until the window closes.
    fn write(&self, index: &Index) {
        if let Err(err) = store::save(&self.file, index) {
            eprintln!("Terso: {err}");
        }
    }
}

/// When a file was added, given what was kept and what the disk says now.
///
/// Editing a tag writes the file afresh, and the disk then calls it new. Zero
/// is a record from before this was kept.
fn first_added(kept: u64, now: u64) -> u64 {
    if kept == 0 {
        now
    } else {
        kept.min(now)
    }
}

struct Scanning<'a>(&'a Library);

impl Drop for Scanning<'_> {
    fn drop(&mut self) {
        if let Ok(mut held) = self.0.scanning.lock() {
            *held = false;
        }
    }
}

/// How much to read at once. A core is left alone, because a scan should not
/// be why the film in the same window stutters.
fn width() -> usize {
    std::thread::available_parallelism().map_or(4, |count| count.get().saturating_sub(1).max(2))
}

/// Read tags in this process, on several threads.
///
/// Hands back what it read and what it could not.
fn read_here(found: &[Found], step: &(dyn Fn() + Sync)) -> (Vec<Song>, Vec<Found>) {
    let next = AtomicUsize::new(0);
    let results = Mutex::new((Vec::with_capacity(found.len()), Vec::new()));
    std::thread::scope(|scope| {
        for _ in 0..width().min(found.len()) {
            scope.spawn(|| {
                while let Some(file) = found.get(next.fetch_add(1, Ordering::Relaxed)) {
                    let tags = tags::read(&file.path);
                    let read = tags.is_some();
                    if let Ok(mut results) = results.lock() {
                        match tags {
                            Some(tags) => results.0.push(Song::new(file, tags)),
                            None => results.1.push(file.clone()),
                        }
                    }
                    if read {
                        step();
                    }
                }
            });
        }
    });
    results
        .into_inner()
        .unwrap_or_else(|poisoned| poisoned.into_inner())
}

/// One file's record, read now.
pub async fn read_one(media: Option<&Media>, path: &str) -> Option<Song> {
    let found = Found::at(path)?;
    if let Some(tags) = tags::read(&found.path) {
        return Some(Song::new(&found, tags));
    }
    let probe = media?.inspect(path).await.ok()?;
    Some(Song::new(&found, tags::from_probe(&probe)))
}

/// Whether `folder` is `path` or contains it.
///
/// Without regard to case, because Windows paths are. The separator is part of
/// the question, so that `D:\Music` does not contain `D:\Music Videos`.
pub fn covers(folder: &str, path: &str) -> bool {
    let folder = key(folder);
    let folder = folder.trim_end_matches('\\');
    match key(path).strip_prefix(folder) {
        Some(rest) => rest.is_empty() || rest.starts_with('\\'),
        None => false,
    }
}

/// A path as Windows compares them. The page has the same rule, in `pathKey`.
fn key(path: &str) -> String {
    path.to_lowercase().replace('/', "\\")
}

/// Where something in a watched folder is, given the volume it was on.
///
/// Another stick under the same letter does not have the folder either, and
/// that says nothing about the one that does.
fn find(looker: &mut Looker, path: &Path, known: Option<u32>) -> Where {
    match looker.find(path) {
        Where::Gone if known.is_some() && volume(path) != known => Where::Away,
        found => found,
    }
}

/// Where each of these is, in the order asked.
pub fn find_all(paths: &[String], volumes: &Volumes) -> Vec<Where> {
    let mut looker = Looker::default();
    paths
        .iter()
        .map(|path| {
            let known = volumes
                .iter()
                .find(|(folder, _)| covers(folder, path))
                .map(|(_, serial)| *serial);
            find(&mut looker, Path::new(path), known)
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::store::tests::Scratch;

    /// A second of silence that every reader agrees is a WAV file.
    fn wav() -> Vec<u8> {
        let samples = 8000u32;
        let mut out = Vec::new();
        out.extend(b"RIFF");
        out.extend((36 + samples).to_le_bytes());
        out.extend(b"WAVEfmt ");
        out.extend(16u32.to_le_bytes());
        out.extend(1u16.to_le_bytes());
        out.extend(1u16.to_le_bytes());
        out.extend(8000u32.to_le_bytes());
        out.extend(8000u32.to_le_bytes());
        out.extend(1u16.to_le_bytes());
        out.extend(8u16.to_le_bytes());
        out.extend(b"data");
        out.extend(samples.to_le_bytes());
        out.extend(std::iter::repeat_n(128u8, samples as usize));
        out
    }

    fn scan(library: &Library) -> Report {
        tauri::async_runtime::block_on(library.scan(None, |_, _| {})).unwrap()
    }

    fn watching(scratch: &Scratch) -> (Library, PathBuf) {
        let music = scratch.0.join("Music");
        std::fs::create_dir_all(music.join("Album")).unwrap();
        std::fs::write(music.join("Album").join("01 One.wav"), wav()).unwrap();
        std::fs::write(music.join("two.WAV"), wav()).unwrap();
        std::fs::write(music.join("cover.jpg"), b"").unwrap();
        std::fs::write(music.join("source.ts"), b"export {}").unwrap();
        let library = Library::open(&scratch.0);
        assert!(library.watch(music.to_string_lossy().into_owned()));
        (library, music)
    }

    #[test]
    fn a_scan_finds_music_and_says_when_nothing_changed() {
        let scratch = Scratch::new();
        let (library, music) = watching(&scratch);

        let first = scan(&library);
        assert_eq!((first.songs, first.videos, first.changed), (2, 0, true));
        let index = library.snapshot();
        assert!(index.songs.iter().any(|song| song.title == "01 One"));
        assert!(index.songs.iter().all(|song| song.duration > 0.9));

        assert!(!scan(&library).changed);

        std::fs::remove_file(music.join("two.WAV")).unwrap();
        let after = scan(&library);
        assert_eq!((after.songs, after.changed), (1, true));

        // And it is all still there when the program is next opened.
        assert_eq!(Library::open(&scratch.0).snapshot().songs.len(), 1);
    }

    /// Move everything the library knows to another path, as if it had been
    /// found there.
    fn relocate(library: &Library, from: &str, to: &str) {
        let mut held = library.held();
        let moved = |path: &str| path.replacen(from, to, 1);
        held.folders = held.folders.iter().map(|path| moved(path)).collect();
        held.volumes.clear();
        for song in &mut held.songs {
            song.path = moved(&song.path);
        }
    }

    /// The one that used to lose a library: the drive was unplugged, the scan
    /// found nothing on it, and nothing is what it remembered.
    #[test]
    fn an_unplugged_drive_has_not_lost_its_music() {
        let Some(root) = crate::whereabouts::tests::unplugged() else {
            return;
        };
        let scratch = Scratch::new();
        let (library, music) = watching(&scratch);
        scan(&library);
        let away = format!("{root}Music");
        relocate(&library, &music.to_string_lossy(), &away);

        let report = scan(&library);
        assert_eq!((report.songs, report.changed), (2, false));
        assert_eq!(
            (report.missing, report.gone),
            (vec![away.clone()], Vec::new())
        );

        // And what is on it can still be taken out by hand.
        let song = library.snapshot().songs[0].path.clone();
        library.forget(std::slice::from_ref(&song));
        assert_eq!(scan(&library).songs, 1);
        assert!(library.snapshot().hidden.contains(&key(&song)));
    }

    /// The other one: a deleted folder was taken for an unplugged drive, and
    /// everything in it stayed in the library for good.
    #[test]
    fn a_deleted_folder_takes_its_music_with_it() {
        let scratch = Scratch::new();
        let (library, music) = watching(&scratch);
        scan(&library);

        let elsewhere = scratch.0.join("Elsewhere");
        std::fs::rename(&music, &elsewhere).unwrap();
        let report = scan(&library);
        assert_eq!((report.songs, report.changed), (0, true));
        assert_eq!((report.missing.len(), report.gone.len()), (0, 1));
        // Still watched, until somebody says otherwise.
        assert_eq!(library.snapshot().folders.len(), 1);

        std::fs::rename(&elsewhere, &music).unwrap();
        let report = scan(&library);
        assert_eq!((report.songs, report.gone.len()), (2, 0));

        std::fs::remove_dir_all(music.join("Album")).unwrap();
        assert_eq!(scan(&library).songs, 1);
    }

    /// Another stick in the same port has the same letter and none of the music.
    #[cfg(windows)]
    #[test]
    fn another_drive_under_the_same_letter_is_not_a_deletion() {
        let scratch = Scratch::new();
        let (library, music) = watching(&scratch);
        scan(&library);
        let folder = music.to_string_lossy().into_owned();
        let song = library.snapshot().songs[0].path.clone();
        std::fs::remove_dir_all(&music).unwrap();

        *library.held().volumes.get_mut(&folder).unwrap() ^= 1;
        let report = scan(&library);
        assert_eq!((report.songs, report.missing.len()), (2, 1));
        let paths = [song];
        assert_eq!(find_all(&paths, &library.volumes()), [Where::Away]);

        *library.held().volumes.get_mut(&folder).unwrap() ^= 1;
        assert_eq!(find_all(&paths, &library.volumes()), [Where::Gone]);
        assert_eq!(scan(&library).songs, 0);
    }

    #[test]
    fn what_was_taken_out_stays_out_and_stays_on_the_disk() {
        let scratch = Scratch::new();
        let (library, music) = watching(&scratch);
        scan(&library);
        let file = music.join("two.WAV");
        // However the path happens to be written.
        library.forget(&[file.to_string_lossy().to_uppercase().replace('\\', "/")]);
        assert_eq!(library.snapshot().songs.len(), 1);
        assert!(file.is_file());
        assert!(!scan(&library).changed);

        // The same after the program is opened again.
        let library = Library::open(&scratch.0);
        assert_eq!(scan(&library).songs, 1);
        library.restore();
        assert_eq!(scan(&library).songs, 2);

        // One that is already gone is only forgotten.
        library.forget(&[music.join("never.flac").to_string_lossy().into_owned()]);
        assert!(library.snapshot().hidden.is_empty());

        // A file deleted after it was taken out may come back as a new one.
        library.forget(&[file.to_string_lossy().into_owned()]);
        std::fs::remove_file(&file).unwrap();
        scan(&library);
        assert!(library.snapshot().hidden.is_empty());
        std::fs::write(&file, wav()).unwrap();
        assert_eq!(scan(&library).songs, 2);
    }

    #[test]
    fn a_file_taken_out_during_a_scan_stays_out() {
        let scratch = Scratch::new();
        let (library, _) = watching(&scratch);
        scan(&library);
        let found = library.snapshot();
        library.forget(&[found.songs[0].path.clone()]);
        let report = library.settle(found.songs, found.videos, Learned::default());
        assert_eq!(report.songs, 1);
    }

    #[test]
    fn what_a_folder_holds_is_kept_until_it_is_let_go() {
        let scratch = Scratch::new();
        let library = Library::open(&scratch.0);
        library.watch("F:\\Grade 12".into());
        assert!(library.set_kind("F:\\Grade 12", "courses").is_ok());
        assert!(library.set_kind("F:\\Grade 12", "plays").is_err());
        assert!(library.set_kind("F:\\Elsewhere", "films").is_err());
        let kinds = Library::open(&scratch.0).snapshot().kinds;
        assert_eq!(kinds["F:\\Grade 12"], "courses");
        library.unwatch("F:\\Grade 12");
        assert!(library.snapshot().kinds.is_empty());
    }

    /// A library written by 0.10.2 has neither the kinds nor the dates.
    #[test]
    fn an_older_library_opens_and_learns_when_things_were_added() {
        let scratch = Scratch::new();
        let (library, _) = watching(&scratch);
        scan(&library);
        let mut old = serde_json::to_value(library.snapshot()).unwrap();
        old.as_object_mut().unwrap().remove("kinds");
        for song in old["songs"].as_array_mut().unwrap() {
            song.as_object_mut().unwrap().remove("added");
        }
        std::fs::write(scratch.0.join("library.json"), old.to_string()).unwrap();

        let library = Library::open(&scratch.0);
        assert_eq!(library.snapshot().songs.len(), 2);
        assert_eq!(library.snapshot().songs[0].added, 0);
        assert!(scan(&library).changed);
        assert!(library.snapshot().songs.iter().all(|song| song.added > 0));
        assert!(!scan(&library).changed);
    }

    #[test]
    fn a_file_written_again_is_not_added_again() {
        assert_eq!(first_added(0, 50), 50);
        assert_eq!(first_added(20, 50), 20);
    }

    #[test]
    fn a_folder_let_go_during_a_scan_stays_gone() {
        let scratch = Scratch::new();
        let (library, _) = watching(&scratch);
        scan(&library);
        let found = library.snapshot();
        library.unwatch(&found.folders[0]);
        let report = library.settle(found.songs, found.videos, Learned::default());
        assert_eq!(report.songs, 0);
    }

    #[test]
    fn an_edit_replaces_its_own_record_and_no_other() {
        let scratch = Scratch::new();
        let (library, _) = watching(&scratch);
        scan(&library);
        let mut song = library.snapshot().songs[0].clone();
        song.title = "Renamed".into();
        let mut stray = song.clone();
        stray.path = "Z:\\elsewhere.mp3".into();
        library.update(&[song.clone(), stray]);
        let after = library.snapshot().songs;
        assert_eq!(after.len(), 2);
        assert_eq!(after[0], song);
    }

    #[test]
    fn a_folder_inside_another_is_watched_once() {
        let scratch = Scratch::new();
        let library = Library::open(&scratch.0);
        assert!(library.watch("D:\\Music\\Rock\\".into()));
        assert!(!library.watch("d:\\music\\rock".into()));
        assert!(library.watch("D:\\Music".into()));
        assert!(!library.watch("D:\\Music\\Jazz".into()));
        assert!(library.watch("E:\\".into()));
        assert_eq!(library.snapshot().folders, ["D:\\Music", "E:\\"]);
    }

    /// Two folders whose names share a beginning are two folders.
    #[test]
    fn a_folder_covers_only_what_is_under_it() {
        assert!(covers("D:\\Music", "d:\\music\\album\\01.flac"));
        assert!(covers("D:\\Music", "D:/Music/album/01.flac"));
        assert!(covers("D:\\Music", "D:\\Music"));
        assert!(covers("E:\\", "E:\\01.flac"));
        assert!(!covers("D:\\Music", "D:\\Music Videos\\01.mp4"));
        assert!(!covers("D:\\Music\\Album", "D:\\Music"));
    }

    fn song(tags: tags::Tags) -> Song {
        let found = Found {
            path: PathBuf::from("D:\\Music\\04 Untitled.mp3"),
            modified: 0,
            added: 0,
            size: 0,
        };
        Song::new(&found, tags)
    }

    #[test]
    fn an_untagged_file_is_named_after_itself() {
        let song = song(tags::Tags::default());
        assert_eq!(song.title, "04 Untitled");
        assert_eq!(song.file, "04 Untitled.mp3");
        assert_eq!(song.artist, None);
    }

    /// Two readers of one library must agree, or a rescan changes what an album
    /// is called. Real files, because the disagreements are in the formats.
    #[test]
    #[ignore = "needs the bundled FFmpeg"]
    fn both_readers_say_the_same() {
        let tools = Path::new(env!("CARGO_MANIFEST_DIR")).join("ffmpeg");
        let scratch = Scratch::new();
        let media = tauri::async_runtime::block_on(Media::prepare(
            tools.clone(),
            Some(scratch.0.join("pictures")),
        ))
        .unwrap();
        let run = |args: &[&str]| {
            let done = std::process::Command::new(tools.join("ffmpeg.exe"))
                .args(["-hide_banner", "-loglevel", "error", "-y"])
                .args(args)
                .status()
                .unwrap();
            assert!(done.success(), "{args:?}");
        };
        let sleeve = scratch.0.join("sleeve.png");
        let sleeve = sleeve.to_string_lossy();
        run(&[
            "-f",
            "lavfi",
            "-i",
            "color=orange:s=900x900",
            "-frames:v",
            "1",
            &sleeve,
        ]);

        for (name, codec, art) in [
            ("a.mp3", "libmp3lame", true),
            ("b.flac", "flac", true),
            ("c.m4a", "aac", true),
            ("d.opus", "libopus", false),
            ("e.ogg", "libvorbis", false),
            ("f.wma", "wmav2", false),
            ("g.mka", "flac", false),
        ] {
            let file = scratch.0.join(name);
            let path = file.to_string_lossy();
            let mut args = vec!["-f", "lavfi", "-i", "sine=duration=3"];
            if art {
                args.extend(["-i", &sleeve, "-map", "0:a", "-map", "1:v", "-c:v", "mjpeg"]);
                args.extend(["-disposition:v", "attached_pic"]);
            }
            args.extend(["-c:a", codec, "-metadata", "title=أغنية الليل"]);
            args.extend([
                "-metadata",
                "artist=Björk",
                "-metadata",
                "album=First Light",
            ]);
            args.extend(["-metadata", "album_artist=Auva", "-metadata", "track=4/12"]);
            args.extend(["-metadata", "disc=2", "-metadata", "date=2024-03-01"]);
            args.extend(["-metadata", "genre=Pop", &path]);
            run(&args);

            let probe = tauri::async_runtime::block_on(media.inspect(&path)).unwrap();
            let asked = tags::from_probe(&probe);
            assert_eq!(asked.title.as_deref(), Some("أغنية الليل"), "{name}");
            assert_eq!(
                (asked.track, asked.disc, asked.year),
                (Some(4), Some(2), Some(2024))
            );
            assert_eq!(asked.art, art, "{name}");
            if let Some(mut here) = tags::read(&file) {
                assert!(
                    (here.duration - asked.duration).abs() < 0.15,
                    "{name}: {here:?}"
                );
                here.duration = asked.duration;
                assert_eq!(here, asked, "{name}");
            } else {
                assert!(["f.wma", "g.mka"].contains(&name), "{name} was not read");
            }

            let picture = tauri::async_runtime::block_on(media.artwork(&path, 200));
            assert_eq!(picture.is_ok(), art, "{name}: {picture:?}");
        }
        // Three files, one sleeve in all of them but encoded once each.
        assert!(
            std::fs::read_dir(scratch.0.join("pictures"))
                .unwrap()
                .count()
                >= 1
        );
    }
}
