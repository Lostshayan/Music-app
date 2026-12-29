use serde_json::{json, Value};

pub const VISIONOS_UA: &str = "Mozilla/5.0 (Macintosh; Intel Mac OS X 15_7_3) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Safari/605.1.15";
const IOS_PRODUCER_UA: &str = "com.google.ios.youtubeproducer/0.147.945 (iPhone16,2; U; CPU iOS 18_3_2 like Mac OS X;)";
const IOS_UA: &str = "com.google.ios.youtube/20.10.4 (iPhone16,2; U; CPU iOS 18_3_2 like Mac OS X;)";

struct Client {
    name: &'static str,
    id: &'static str,
    version: &'static str,
    ua: &'static str,
    model: &'static str,
    os: &'static str,
    os_version: &'static str,
}

const VISIONOS: Client = Client {
    name: "VISIONOS",
    id: "101",
    version: "1.02",
    ua: VISIONOS_UA,
    model: "RealityDevice17,1",
    os: "visionOS",
    os_version: "26.5.23O471",
};

const IOS_PRODUCER: Client = Client {
    name: "IOS_PRODUCER",
    id: "92",
    version: "0.147.945",
    ua: IOS_PRODUCER_UA,
    model: "iPhone16,2",
    os: "iPhone",
    os_version: "18.3.2.22D82",
};

const IOS: Client = Client {
    name: "IOS",
    id: "5",
    version: "20.10.4",
    ua: IOS_UA,
    model: "iPhone16,2",
    os: "iOS",
    os_version: "18.3.2.22D82",
};

#[derive(Clone, Debug)]
pub struct ResolvedStream {
    pub url: String,
    pub mime_type: String,
    pub content_length: Option<u64>,
    pub duration_secs: Option<f64>,
    pub user_agent: String,
}

pub async fn fetch_visitor_data(http: &reqwest::Client) -> String {
    let body = json!({
        "context": {
            "client": {
                "clientName": "WEB_REMIX",
                "clientVersion": "1.20260707.12.00",
                "hl": "en",
                "gl": "US"
            }
        }
    });
    if let Ok(resp) = http
        .post("https://music.youtube.com/youtubei/v1/visitor_id?prettyPrint=false")
        .header("User-Agent", VISIONOS_UA)
        .json(&body)
        .send()
        .await
    {
        if let Ok(v) = resp.json::<Value>().await {
            if let Some(vd) = v["responseContext"]["visitorData"].as_str() {
                return vd.to_owned();
            }
        }
    }
    String::new()
}

pub async fn resolve_audio(
    http: &reqwest::Client,
    video_id: &str,
    visitor_data: &str,
) -> anyhow::Result<ResolvedStream> {
    let mut last_err = anyhow::anyhow!("Stream unavailable");
    for client in [&IOS_PRODUCER, &IOS, &VISIONOS] {
        match player_with(http, video_id, visitor_data, client).await {
            Ok(resp) => match extract_audio(&resp, client.ua) {
                Ok(stream) => {
                    // Verify googlevideo URL is actually readable (catches 403 Forbidden before caching)
                    let probe = http
                        .get(&stream.url)
                        .header("User-Agent", &stream.user_agent)
                        .header("Range", "bytes=0-0")
                        .timeout(std::time::Duration::from_secs(5))
                        .send()
                        .await;
                    match probe {
                        Ok(r) if r.status().is_success() => return Ok(stream),
                        Ok(r) => {
                            last_err = anyhow::anyhow!("Stream returned HTTP {}", r.status());
                        }
                        Err(e) => {
                            last_err = e.into();
                        }
                    }
                }
                Err(err) => last_err = err,
            },
            Err(err) => last_err = err,
        }
    }
    Err(last_err)
}

async fn player_with(
    http: &reqwest::Client,
    video_id: &str,
    visitor_data: &str,
    client: &Client,
) -> anyhow::Result<Value> {
    let body = json!({
        "context": {
            "client": {
                "clientName": client.name,
                "clientVersion": client.version,
                "deviceMake": "Apple",
                "deviceModel": client.model,
                "userAgent": client.ua,
                "osName": client.os,
                "osVersion": client.os_version,
                "hl": "en",
                "gl": "US",
                "visitorData": visitor_data,
            }
        },
        "videoId": video_id,
        "contentCheckOk": true,
        "racyCheckOk": true,
    });

    let resp: Value = http
        .post("https://www.youtube.com/youtubei/v1/player?prettyPrint=false")
        .header("User-Agent", client.ua)
        .header("X-YouTube-Client-Name", client.id)
        .header("X-YouTube-Client-Version", client.version)
        .header("X-Goog-Visitor-Id", visitor_data)
        .header("Origin", "https://www.youtube.com")
        .timeout(std::time::Duration::from_secs(6))
        .json(&body)
        .send()
        .await?
        .error_for_status()?
        .json()
        .await?;

    let status = &resp["playabilityStatus"];
    if status["status"] != "OK" {
        let s = status["status"].as_str().unwrap_or("UNPLAYABLE");
        let r = status["reason"].as_str().unwrap_or("Stream unavailable");
        anyhow::bail!("{s}: {r}");
    }

    Ok(resp)
}

fn extract_audio(resp: &Value, ua: &str) -> anyhow::Result<ResolvedStream> {
    let formats = resp["streamingData"]["adaptiveFormats"]
        .as_array()
        .ok_or_else(|| anyhow::anyhow!("No adaptiveFormats in player response"))?;

    // Prefer AAC (itag 140 / 139) for universal WKWebView/WebView2 <audio> compatibility,
    // then fall back to Opus (itag 251 / 250 / 249).
    let preferred_itags = [140u64, 139, 251, 250, 249];
    let chosen = preferred_itags
        .iter()
        .find_map(|&itag| {
            formats
                .iter()
                .find(|f| f["itag"].as_u64() == Some(itag) && f["url"].as_str().is_some())
        })
        .or_else(|| {
            formats.iter().find(|f| {
                f["mimeType"]
                    .as_str()
                    .is_some_and(|m| m.starts_with("audio/"))
                    && f["url"].as_str().is_some()
            })
        })
        .ok_or_else(|| anyhow::anyhow!("No playable unciphered audio format found"))?;

    let url = chosen["url"]
        .as_str()
        .ok_or_else(|| anyhow::anyhow!("Missing stream URL"))?
        .to_owned();
    let mime_raw = chosen["mimeType"].as_str().unwrap_or("audio/mp4");
    let mime_type = mime_raw.split(';').next().unwrap_or("audio/mp4").to_owned();
    let content_length = chosen["contentLength"]
        .as_str()
        .and_then(|s| s.parse::<u64>().ok());
    let duration_secs = chosen["approxDurationMs"]
        .as_str()
        .and_then(|s| s.parse::<f64>().ok())
        .map(|ms| ms / 1000.0)
        .or_else(|| {
            resp["videoDetails"]["lengthSeconds"]
                .as_str()
                .and_then(|s| s.parse::<f64>().ok())
        });

    Ok(ResolvedStream {
        url,
        mime_type,
        content_length,
        duration_secs,
        user_agent: ua.to_owned(),
    })
}
