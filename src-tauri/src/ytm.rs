use serde_json::{json, Value};

use crate::model::{LyricsResult, SearchSuggestions, Shelf, SponsorSegment, Track};

const WEB_REMIX_UA: &str = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36";
const WEB_REMIX_VER: &str = "1.20260707.12.00";

async fn ytm_post(
    http: &reqwest::Client,
    endpoint: &str,
    mut body: Value,
) -> anyhow::Result<Value> {
    if let Some(obj) = body.as_object_mut() {
        obj.insert(
            "context".to_owned(),
            json!({
                "client": {
                    "clientName": "WEB_REMIX",
                    "clientVersion": WEB_REMIX_VER,
                    "hl": "en",
                    "gl": "US"
                }
            }),
        );
    }

    let resp = http
        .post(format!(
            "https://music.youtube.com/youtubei/v1/{endpoint}?prettyPrint=false"
        ))
        .header("User-Agent", WEB_REMIX_UA)
        .header("Origin", "https://music.youtube.com")
        .header("Referer", "https://music.youtube.com/")
        .header("X-YouTube-Client-Name", "67")
        .header("X-YouTube-Client-Version", WEB_REMIX_VER)
        .timeout(std::time::Duration::from_secs(12))
        .json(&body)
        .send()
        .await?
        .error_for_status()?
        .json::<Value>()
        .await?;

    Ok(resp)
}

pub async fn search_songs(http: &reqwest::Client, query: &str) -> anyhow::Result<Vec<Track>> {
    // Filter params for Songs on YouTube Music
    let resp = ytm_post(
        http,
        "search",
        json!({
            "query": query,
            "params": "EgWKAQIIAWoQEAMQBBAJEAoQBRAREBAQFQ%3D%3D"
        }),
    )
    .await?;

    let mut tracks = Vec::new();
    if let Some(sections) = resp["contents"]["tabbedSearchResultsRenderer"]["tabs"][0]
        ["tabRenderer"]["content"]["sectionListRenderer"]["contents"]
        .as_array()
    {
        for section in sections {
            if let Some(items) = section["musicShelfRenderer"]["contents"].as_array() {
                for item in items {
                    if let Some(t) = parse_list_item(&item["musicResponsiveListItemRenderer"]) {
                        tracks.push(t);
                    }
                }
            }
        }
    }
    Ok(tracks)
}

pub async fn search_suggestions(
    http: &reqwest::Client,
    input: &str,
) -> anyhow::Result<SearchSuggestions> {
    let resp = ytm_post(
        http,
        "music/get_search_suggestions",
        json!({ "input": input }),
    )
    .await?;

    let mut suggestions = Vec::new();
    if let Some(items) = resp["contents"][0]["searchSuggestionsSectionRenderer"]["contents"].as_array() {
        for item in items {
            let text = runs_text(&item["searchSuggestionRenderer"]["suggestion"]);
            if !text.is_empty() {
                suggestions.push(text);
            }
        }
    }

    let mut hits = Vec::new();
    if let Some(items) = resp["contents"][1]["searchSuggestionsSectionRenderer"]["contents"].as_array() {
        for item in items {
            if let Some(t) = parse_list_item(&item["musicResponsiveListItemRenderer"]) {
                hits.push(t);
            }
        }
    }

    Ok(SearchSuggestions { suggestions, hits })
}

pub async fn home_feed(http: &reqwest::Client) -> anyhow::Result<Vec<Shelf>> {
    let resp = ytm_post(
        http,
        "browse",
        json!({ "browseId": "FEmusic_home" }),
    )
    .await?;

    let mut shelves = Vec::new();
    let sections = resp["contents"]["singleColumnBrowseResultsRenderer"]["tabs"][0]
        ["tabRenderer"]["content"]["sectionListRenderer"]["contents"]
        .as_array();

    if let Some(sections) = sections {
        for section in sections {
            if let Some(carousel) = section
                .get("musicCarouselShelfRenderer")
                .or_else(|| section.get("musicImmersiveCarouselShelfRenderer"))
            {
                let title = runs_text(&carousel["header"]["musicCarouselShelfBasicHeaderRenderer"]["title"]);
                let mut tracks = Vec::new();
                if let Some(contents) = carousel["contents"].as_array() {
                    for item in contents {
                        if let Some(t) = parse_two_row_item(&item["musicTwoRowItemRenderer"])
                            .or_else(|| parse_list_item(&item["musicResponsiveListItemRenderer"]))
                        {
                            tracks.push(t);
                        }
                    }
                }
                if !tracks.is_empty() {
                    shelves.push(Shelf {
                        title: if title.is_empty() { "Recommended".to_owned() } else { title },
                        tracks,
                    });
                }
            }
        }
    }

    // Fallback if FEmusic_home returned no playable shelves on this IP/region
    if shelves.is_empty() {
        if let Ok(hits) = search_songs(http, "top hits 2025").await {
            if !hits.is_empty() {
                shelves.push(Shelf {
                    title: "Top Picks".to_owned(),
                    tracks: hits,
                });
            }
        }
        if let Ok(chill) = search_songs(http, "chill vibes music").await {
            if !chill.is_empty() {
                shelves.push(Shelf {
                    title: "Chill Vibes".to_owned(),
                    tracks: chill,
                });
            }
        }
    }

    Ok(shelves)
}

pub async fn get_radio(http: &reqwest::Client, video_id: &str) -> anyhow::Result<Vec<Track>> {
    let resp = ytm_post(
        http,
        "next",
        json!({
            "videoId": video_id,
            "playlistId": format!("RDAMVM{video_id}"),
            "isAudioOnly": true
        }),
    )
    .await?;

    let mut tracks = Vec::new();
    let contents = resp["contents"]["singleColumnMusicWatchNextResultsRenderer"]["tabbedRenderer"]
        ["watchNextTabbedResultsRenderer"]["tabs"][0]["tabRenderer"]["content"]
        ["musicQueueRenderer"]["content"]["playlistPanelRenderer"]["contents"]
        .as_array();

    if let Some(items) = contents {
        for item in items {
            let renderer = &item["playlistPanelVideoRenderer"];
            if renderer.is_null() {
                continue;
            }
            let Some(id) = renderer["videoId"].as_str() else { continue };
            let title = runs_text(&renderer["title"]);
            let artist = runs_text(&renderer["longBylineText"])
                .split(" • ")
                .next()
                .unwrap_or("Unknown Artist")
                .to_owned();
            let duration = runs_text(&renderer["lengthText"]);
            let thumb = last_thumb(&renderer["thumbnail"]["thumbnails"]);
            tracks.push(Track {
                id: id.to_owned(),
                title,
                artist,
                album: None,
                duration: if duration.is_empty() { None } else { Some(duration.clone()) },
                duration_secs: parse_duration_secs(&duration),
                thumb,
            });
        }
    }

    Ok(tracks)
}

pub async fn get_lyrics(
    http: &reqwest::Client,
    track: &Track,
) -> anyhow::Result<LyricsResult> {
    let resp = http
        .get("https://lrclib.net/api/get")
        .query(&[
            ("track_name", track.title.as_str()),
            ("artist_name", track.artist.as_str()),
        ])
        .timeout(std::time::Duration::from_secs(6))
        .send()
        .await?
        .error_for_status()?
        .json::<Value>()
        .await?;

    Ok(LyricsResult {
        synced: resp["syncedLyrics"].as_str().map(|s| s.to_owned()),
        plain: resp["plainLyrics"].as_str().map(|s| s.to_owned()),
    })
}

pub async fn get_sponsorblock(
    http: &reqwest::Client,
    video_id: &str,
) -> anyhow::Result<Vec<SponsorSegment>> {
    let resp = http
        .get("https://sponsor.ajay.app/api/skipSegments")
        .query(&[
            ("videoID", video_id),
            ("categories", r#"["music_offtopic","sponsor","intro","outro"]"#),
        ])
        .timeout(std::time::Duration::from_secs(4))
        .send()
        .await?;

    if !resp.status().is_success() {
        return Ok(Vec::new());
    }

    let items = resp.json::<Vec<Value>>().await.unwrap_or_default();
    let segments = items
        .into_iter()
        .filter_map(|item| {
            let seg = item["segment"].as_array()?;
            let start = seg.first()?.as_f64()?;
            let end = seg.get(1)?.as_f64()?;
            let category = item["category"].as_str().unwrap_or("music_offtopic").to_owned();
            Some(SponsorSegment { start, end, category })
        })
        .collect();

    Ok(segments)
}

fn parse_list_item(r: &Value) -> Option<Track> {
    if r.is_null() {
        return None;
    }
    let video_id = r["playlistItemData"]["videoId"]
        .as_str()
        .or_else(|| r["overlay"]["musicItemThumbnailOverlayRenderer"]["content"]["musicPlayButtonRenderer"]["playNavigationEndpoint"]["watchEndpoint"]["videoId"].as_str())?
        .to_owned();

    let cols = r["flexColumns"].as_array()?;
    let title = cols
        .first()
        .map(|c| runs_text(&c["musicResponsiveListItemFlexColumnRenderer"]["text"]))
        .unwrap_or_default();
    if title.is_empty() {
        return None;
    }

    let meta = cols
        .get(1)
        .map(|c| runs_text(&c["musicResponsiveListItemFlexColumnRenderer"]["text"]))
        .unwrap_or_default();
    let parts: Vec<&str> = meta.split(" • ").collect();
    let artist = parts.first().copied().unwrap_or("Unknown Artist").to_owned();
    let duration = parts
        .iter()
        .rev()
        .find(|p| p.contains(':'))
        .map(|s| (*s).to_owned());
    let duration_secs = duration.as_deref().and_then(parse_duration_secs);
    let album = if parts.len() >= 3 {
        Some(parts[1].to_owned())
    } else {
        None
    };
    let thumb = last_thumb(&r["thumbnail"]["musicThumbnailRenderer"]["thumbnail"]["thumbnails"]);

    Some(Track {
        id: video_id,
        title,
        artist,
        album,
        duration,
        duration_secs,
        thumb,
    })
}

fn parse_two_row_item(r: &Value) -> Option<Track> {
    if r.is_null() {
        return None;
    }
    let video_id = r["navigationEndpoint"]["watchEndpoint"]["videoId"]
        .as_str()?
        .to_owned();
    let title = runs_text(&r["title"]);
    if title.is_empty() {
        return None;
    }
    let subtitle = runs_text(&r["subtitle"]);
    let artist = subtitle
        .split(" • ")
        .next()
        .unwrap_or("Unknown Artist")
        .to_owned();
    let thumb = last_thumb(&r["thumbnailRenderer"]["musicThumbnailRenderer"]["thumbnail"]["thumbnails"]);

    Some(Track {
        id: video_id,
        title,
        artist,
        album: None,
        duration: None,
        duration_secs: None,
        thumb,
    })
}

fn runs_text(v: &Value) -> String {
    v["runs"]
        .as_array()
        .map(|arr| {
            arr.iter()
                .filter_map(|r| r["text"].as_str())
                .collect::<String>()
        })
        .unwrap_or_default()
}

fn last_thumb(v: &Value) -> Option<String> {
    v.as_array()?
        .last()?
        .get("url")?
        .as_str()
        .map(|s| s.to_owned())
}

fn parse_duration_secs(s: &str) -> Option<u64> {
    let mut parts = s.trim().split(':').rev();
    let secs: u64 = parts.next()?.parse().ok()?;
    let mins: u64 = parts.next().unwrap_or("0").parse().ok()?;
    let hours: u64 = parts.next().unwrap_or("0").parse().ok()?;
    Some(hours * 3600 + mins * 60 + secs)
}
