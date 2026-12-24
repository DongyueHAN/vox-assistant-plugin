//! Isolated v1 proof: reviewed whole-response IDs only; no free-form alias text.
use serde_json::Value;
use std::{fs, path::Path};

const EXPERIMENT: &str = "--test-reviewed-english-v1";
const EXPERIMENT_LEN: u64 = 1_727_367;
const STOCK_LEN: u64 = 1_727_147;
const STOCK_SHA: [u8; 32] = [
    0xc9, 0x4b, 0x04, 0x9d, 0x97, 0x0e, 0x97, 0x1a, 0xcd, 0xc2, 0xa7, 0xe5, 0xe7, 0xb2, 0x3c, 0xa5,
    0x94, 0x22, 0x2a, 0x9d, 0x64, 0x0e, 0x41, 0x7c, 0x71, 0x1f, 0x2a, 0xd1, 0xe7, 0xbb, 0x7d, 0x46,
];

const EXPERIMENT_SHA: [u8; 32] = [
    0xa5, 0x8e, 0xab, 0xdc, 0x62, 0x6a, 0x5f, 0xca, 0x15, 0x3f, 0x70, 0xee, 0x0f, 0x17, 0xca, 0x8a,
    0x9a, 0xa9, 0xbf, 0x18, 0x36, 0xcb, 0x8f, 0xa4, 0xec, 0x20, 0xf1, 0x01, 0x6b, 0xa6, 0x64, 0xd7,
];
const RESERVED: [&str; 6] = [
    "xzproofmeetingvoice",
    "xzproofcoffeevoice",
    "xzproofhellovoice",
    "xzproofworldvoice",
    "xzproofwifivoice",
    "xzproofpdfvoice",
];

#[cfg(target_os = "macos")]
extern "C" {
    fn CC_SHA256(data: *const std::ffi::c_void, len: u32, digest: *mut u8) -> *mut u8;
}

#[cfg(target_os = "macos")]
fn exact_lexicon(lexicon: &Path, size: u64, expected_sha: &[u8; 32]) -> bool {
    if fs::metadata(lexicon).map(|s| s.len()).ok() != Some(size) {
        return false;
    }
    let Ok(bytes) = fs::read(lexicon) else {
        return false;
    };
    if bytes.len() as u64 != size {
        return false;
    }
    let mut digest = [0u8; 32];
    // Exact maximum checked above; CommonCrypto returns no variable-length output.
    let ok = unsafe {
        !CC_SHA256(
            bytes.as_ptr().cast(),
            bytes.len() as u32,
            digest.as_mut_ptr(),
        )
        .is_null()
    };
    ok && &digest == expected_sha
}
#[cfg(not(target_os = "macos"))]
fn exact_lexicon(_lexicon: &Path, _size: u64, _expected_sha: &[u8; 32]) -> bool {
    false
}

pub fn mode(arg: Option<&str>, lexicon: &Path, reference_text: &str) -> Option<bool> {
    // This scratch binary accepts only the stock or the exact experimental
    // lexicon. An unknown altered lexicon never falls into a stock mode.
    match arg {
        Some(EXPERIMENT)
            if !reserved(reference_text)
                && exact_lexicon(lexicon, EXPERIMENT_LEN, &EXPERIMENT_SHA) =>
        {
            Some(true)
        }
        None if exact_lexicon(lexicon, STOCK_LEN, &STOCK_SHA) => Some(false),
        _ => None,
    }
}

pub fn reserved(text: &str) -> bool {
    // A conservative collision firewall for the known ASCII aliases. Sherpa
    // v2.0.3 lookup performs NFC/simple lower; also fold full-width Latin
    // and drop separators so formatting cannot reconstitute a reserved key.
    let letters: String = text
        .chars()
        .filter_map(|c| match c {
            'a'..='z' | 'A'..='Z' => Some(c.to_ascii_lowercase()),
            'İ' | 'ı' => Some('i'),
            'K' => Some('k'),
            'ａ'..='ｚ' | 'Ａ'..='Ｚ' => {
                char::from_u32(c as u32 - 0xfee0).map(|v| v.to_ascii_lowercase())
            }
            _ => None,
        })
        .collect();
    RESERVED.iter().any(|key| letters.contains(key))
}

pub fn prepare(m: &Value, enabled: bool, turn: u64, piece: u64) -> Option<&'static str> {
    if !enabled || turn == 0 || piece == 0 || m["v"].as_u64() != Some(1) {
        return None;
    }
    let fields = m.as_object()?;
    const KEYS: [&str; 6] = ["t", "v", "turn", "piece", "plan", "text"];
    if fields.len() != KEYS.len() || !KEYS.iter().all(|k| fields.contains_key(*k)) {
        return None;
    }
    let raw = m["text"].as_str()?;
    if raw.chars().count() > 220 || reserved(raw) {
        return None;
    }
    let authored = match (m["plan"].as_str()?, raw) {
        ("en-meeting", "今天有个 meeting。") => "今天有个 xzproofmeetingvoice。",
        ("en-coffee", "我想喝杯 coffee。") => "我想喝杯 xzproofcoffeevoice。",
        ("en-greeting", "Hello world。") => "xzproofhellovoice xzproofworldvoice。",
        _ => return None,
    };
    if authored.chars().count() > 220 {
        return None;
    }
    Some(authored)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    fn request(v: Value, plan: &str, text: &str) -> Value {
        json!({"t":"say-plan","v":v,"turn":2,"piece":1,"plan":plan,"text":text})
    }
    #[test]
    fn exact_gate() {
        assert_eq!(
            prepare(
                &request(json!(1), "en-meeting", "今天有个 meeting。"),
                true,
                2,
                1
            ),
            Some("今天有个 xzproofmeetingvoice。")
        );
        for (v, plan, text, enabled) in [
            (json!(1), "en-meeting", "今天有个 meeting。", false),
            (json!(2), "en-meeting", "今天有个 meeting。", true),
            (json!("1"), "en-meeting", "今天有个 meeting。", true),
            (json!(1), "unknown", "今天有个 meeting。", true),
            (json!(1), "en-coffee", "今天有个 meeting。", true),
            (json!(1), "en-meeting", "今天有个 meeting。现在去。", true),
            (json!(1), "en-meeting", "文件名：今天有个 meeting。", true),
            (json!(1), "en-meeting", "今天有个 MEETING。", true),
            (
                json!(1),
                "en-meeting",
                "今天有个 xzproofmeetingvoice。",
                true,
            ),
            (json!(1), "en-greeting", "Hello world。 ", true),
        ] {
            assert!(prepare(&request(v, plan, text), enabled, 2, 1).is_none());
        }
        let mut req = request(json!(1), "en-meeting", "今天有个 meeting。");
        req["speech"] = json!("not-user-authored");
        assert!(prepare(&req, true, 2, 1).is_none());
    }
    #[test]
    fn collisions() {
        for k in [
            "XZproofMEETINGvoice",
            "xz proof me-et-ing voice",
            "ｘｚｐｒｏｏｆｍｅｅｔｉｎｇｖｏｉｃｅ",
            "xzproofpdfvoice",
        ] {
            assert!(reserved(k), "{k}");
        }
        assert!(!reserved("今天有个 meeting。"));
    }
}
