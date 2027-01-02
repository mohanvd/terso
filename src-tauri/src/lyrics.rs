//! The words of a song, from the file, from beside it, or from LRCLIB.
//!
//! What a file holds and what sits next to it are read whenever they are asked
//! for. LRCLIB is asked only when somebody has said it may be, and what it
//! gives is kept, so a song found once has its words without a connection.

use std::path::{Path, PathBuf};
use std::sync::OnceLock;
use std::time::Duration;

use serde::{Deserialize, Serialize};

use crate::{pictures, tags};

const LRCLIB: &str = "https://lrclib.net/api/get";

/// Long enough for a slow line, short enough that somebody is still looking.
const PATIENCE: Duration = Duration::from_secs(15);

/// What this computer has for a song.
#[derive(Serialize)]
pub struct Here {
    /// Written in the file's own tags.
    inside: Option<String>,
    /// The `.lrc` file next to it. The page reads it, as it does subtitles,
    /// because the page is where old encodings are told apart.
    beside: Option<PathBuf>,
}

#[tauri::command(async)]
pub fn lyrics_here(path: String) -> Here {
    let path = Path::new(&path);
    Here {
        inside: tags::lyrics(path),
        beside: Some(path.with_extension("lrc")).filter(|file| file.is_file()),
    }
}

/// What LRCLIB has for a song: lines with their times where it has those.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct Found {
    text: String,
    /// It knows the song, and knows that nobody sings in it.
    instrumental: bool,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Answer {
    synced_lyrics: Option<String>,
    plain_lyrics: Option<String>,
    #[serde(default)]
    instrumental: bool,
}

pub struct Lyrics {
    /// Nowhere when the machine would not say where such things go.
    kept: Option<PathBuf>,
    /// Who is calling, which LRCLIB asks to be told.
    caller: String,
    client: OnceLock<Option<reqwest::Client>>,
}

impl Lyrics {
    pub fn new(kept: Option<PathBuf>, version: &str) -> Self {
        Self {
            kept,
            caller: format!("Tape/{version} (https://tape.mohanadtarek.com)"),
            client: OnceLock::new(),
        }
    }

    fn client(&self) -> Option<&reqwest::Client> {
        self.client
            .get_or_init(|| {
                // The same one the updater sets, whichever of them comes first.
                // It is on its way out of rustls, and what replaces it needs a
                // C compiler, so this goes when the updater's does.
                #[allow(deprecated)]
                let _ = rustls::crypto::ring::default_provider().install_default();
                reqwest::Client::builder()
                    .user_agent(&self.caller)
                    .timeout(PATIENCE)
                    .build()
                    .ok()
            })
            .as_ref()
    }

    /// What LRCLIB has under exactly these names, or nothing.
    ///
    /// The album is left out. It narrows the search to one release of the song,
    /// and a file that names another release would find nothing.
    async fn ask(&self, title: &str, artist: &str, seconds: u32) -> Result<Option<Answer>, String> {
        let unreachable = || "Couldn’t reach LRCLIB.".to_string();
        let address = reqwest::Url::parse_with_params(
            LRCLIB,
            [
                ("track_name", title),
                ("artist_name", artist),
                ("duration", &seconds.to_string()),
            ],
        )
        .map_err(|err| err.to_string())?;
        let reply = self
            .client()
            .ok_or_else(unreachable)?
            .get(address)
            .send()
            .await
            .map_err(|_| unreachable())?;
        match reply.status() {
            reqwest::StatusCode::NOT_FOUND => Ok(None),
            status if status.is_success() => {
                let body = reply.bytes().await.map_err(|_| unreachable())?;
                serde_json::from_slice(&body)
                    .map(Some)
                    .map_err(|_| "LRCLIB gave an answer Tape can’t read.".into())
            }
            status => Err(format!("LRCLIB answered {}.", status.as_u16())),
        }
    }

    async fn find(
        &self,
        title: &str,
        artist: &str,
        seconds: u32,
        online: bool,
    ) -> Result<Option<Found>, String> {
        let key = pictures::mark(&("lyrics", title, artist, seconds));
        let file = self.kept.as_ref().map(|dir| dir.join(key));
        let held = file
            .as_ref()
            .and_then(|file| std::fs::read(file).ok())
            .and_then(|bytes| serde_json::from_slice::<Found>(&bytes).ok());
        if held.is_some() || !online {
            return Ok(held);
        }

        let mut best: Option<Found> = None;
        for (title, artist) in spellings(title, artist) {
            let Some(answer) = self.ask(&title, &artist, seconds).await? else {
                continue;
            };
            let timed = written(answer.synced_lyrics);
            let done = timed.is_some() || answer.instrumental;
            if let Some(text) = timed.or_else(|| written(answer.plain_lyrics)) {
                best = Some(Found {
                    text,
                    instrumental: false,
                });
            } else if answer.instrumental {
                best = Some(Found {
                    text: String::new(),
                    instrumental: true,
                });
            }
            if done {
                break;
            }
        }

        if let (Some(file), Some(found)) = (&file, &best) {
            // Kept for next time. Not being able to is not worth a word.
            if let (Some(dir), Ok(bytes)) = (file.parent(), serde_json::to_vec(found)) {
                let _ = std::fs::create_dir_all(dir);
                let _ = std::fs::write(file, bytes);
            }
        }
        Ok(best)
    }
}

/// The words of a song from LRCLIB. Without `online`, only if they were found
/// before.
#[tauri::command]
pub async fn lyrics_online(
    lyrics: tauri::State<'_, Lyrics>,
    title: String,
    artist: String,
    duration: f64,
    online: bool,
) -> Result<Option<Found>, String> {
    lyrics
        .find(
            title.trim(),
            artist.trim(),
            duration.round().max(0.0) as u32,
            online,
        )
        .await
}

fn written(text: Option<String>) -> Option<String> {
    text.filter(|text| !text.trim().is_empty())
}

/// The names to ask under: as the file has them, and then without the guests.
///
/// A file says "One Last Time (feat. Somebody)" by "A, Somebody" where LRCLIB may
/// have "One Last Time" by "A". How long the song runs has to match either way,
/// so the shorter name does not find another song.
fn spellings(title: &str, artist: &str) -> Vec<(String, String)> {
    let mut all = vec![(title.to_owned(), artist.to_owned())];
    let plain = (without_guests(title), first_of(artist));
    if !plain.0.is_empty() && !plain.1.is_empty() && plain != all[0] {
        all.push(plain);
    }
    all
}

fn without_guests(title: &str) -> String {
    const NOT_THE_NAME: &[&str] = &["feat", "ft.", "ft ", "with ", "remaster", "prod"];
    let lower = title.to_lowercase();
    // Lowercasing can move the letters along, and then the places do not agree.
    if lower.len() != title.len() {
        return title.to_owned();
    }
    [" (", " [", " - "]
        .iter()
        .flat_map(|opens| lower.match_indices(opens).map(|(at, _)| (at, opens.len())))
        .filter(|(at, opens)| {
            let inside = &lower[at + opens..];
            let digits = inside.trim_start_matches(|c: char| c.is_ascii_digit() || c == ' ');
            NOT_THE_NAME.iter().any(|word| digits.starts_with(word))
        })
        .map(|(at, _)| at)
        .min()
        .map_or(title, |at| &title[..at])
        .trim()
        .to_owned()
}

fn first_of(artists: &str) -> String {
    artists
        .split([',', ';', '/'])
        .next()
        .unwrap_or(artists)
        .trim()
        .to_owned()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::store::tests::Scratch;

    #[test]
    fn a_song_is_asked_for_again_without_its_guests() {
        let asked = |title: &str, artist: &str| spellings(title, artist);
        assert_eq!(
            asked("One Last Time (feat. Somebody)", "A, Somebody")[1],
            ("One Last Time".into(), "A".into())
        );
        assert_eq!(
            asked("Low Tide - 2011 Remaster", "Harbour Static")[1],
            ("Low Tide".into(), "Harbour Static".into())
        );
        assert_eq!(asked("Low Tide", "Harbour Static").len(), 1);
        // A name in brackets that is the song's own stays.
        assert_eq!(asked("Ropes (Without You)", "Harbour Static").len(), 1);
        assert_eq!(asked("بحر", "نور").len(), 1);
    }

    #[test]
    fn what_was_found_is_there_without_a_connection() {
        let scratch = Scratch::new();
        let lyrics = Lyrics::new(Some(scratch.0.clone()), "0");
        let found = Found {
            text: "[00:01.00]One".into(),
            instrumental: false,
        };
        let key = pictures::mark(&("lyrics", "Low Tide", "Harbour Static", 285u32));
        std::fs::write(scratch.0.join(key), serde_json::to_vec(&found).unwrap()).unwrap();

        let ask = |title: &'static str| {
            tauri::async_runtime::block_on(lyrics.find(title, "Harbour Static", 285, false))
        };
        assert_eq!(ask("Low Tide"), Ok(Some(found)));
        assert_eq!(ask("High Ground"), Ok(None));
    }

    #[test]
    fn the_file_beside_a_song_is_the_one_with_its_name() {
        let scratch = Scratch::new();
        let song = scratch.0.join("01 Low Tide.flac");
        assert!(lyrics_here(song.to_string_lossy().into_owned())
            .beside
            .is_none());
        std::fs::write(scratch.0.join("01 Low Tide.lrc"), "[00:01.00]One").unwrap();
        assert_eq!(
            lyrics_here(song.to_string_lossy().into_owned()).beside,
            Some(scratch.0.join("01 Low Tide.lrc"))
        );
    }
}
