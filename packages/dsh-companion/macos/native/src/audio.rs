use serde_json::Value;
use std::f64::consts::PI;

pub struct Profile {
    pub speed: f32,
    pub steps: i32,
    pub compact: bool,
    pub phrase: bool,
    gain: f64,
    soften: f64,
    taps: [f64; 97],
}
impl Profile {
    pub fn parse(s: &str) -> Option<Self> {
        let p: Value = serde_json::from_str(s).ok()?;
        // Refuse unsupported tone changes rather than silently changing the saved voice.
        for key in ["pitch", "bright", "body", "grain"] {
            if p.get(key).is_some() && p[key].as_f64() != Some(0.) {
                return None;
            }
        }
        let speed = p["speed"].as_f64()?;
        let gain = p["gain"].as_f64()?;
        let db = p["soften"].as_f64()?;
        let steps = p["steps"].as_i64()?;
        let compact = p["compact"].as_u64()?;
        let phrase = p["phrase"].as_u64()?;
        if !matches!(steps, 4 | 8 | 16)
            || compact > 1
            || phrase > 1
            || !(0.75..=1.35).contains(&speed)
            || !(0.5..=3.).contains(&gain)
            || !(0.0..=9.).contains(&db)
        {
            return None;
        }
        let mut taps = [0.; 97];
        for (i, t) in taps.iter_mut().enumerate() {
            let v = (i as f64 - 48.) * PI * 15000. / 24000.;
            *t = if i == 48 { 1. } else { v.sin() / v }
                * (0.5 - 0.5 * (2. * PI * i as f64 / 96.).cos());
        }
        let sum: f64 = taps.iter().sum();
        for t in &mut taps {
            *t /= sum;
        }
        Some(Self {
            speed: speed as f32,
            steps: steps as i32,
            compact: compact != 0,
            phrase: phrase != 0,
            gain,
            soften: 10f64.powf(-db / 20.),
            taps,
        })
    }
    pub fn pcm(&self, x: &[f32]) -> Option<Vec<u8>> {
        if x.is_empty() || x.iter().any(|v| !v.is_finite()) {
            return None;
        }
        let mut padded = vec![x[0]; 48];
        padded.extend_from_slice(x);
        padded.resize(x.len() + 96, x[x.len() - 1]);
        let mut bytes = Vec::with_capacity(x.len() * 2);
        let n = 120.min(x.len() / 2);
        for (i, window) in padded.windows(97).enumerate() {
            let low: f64 = window
                .iter()
                .zip(&self.taps)
                .map(|(&a, &b)| f64::from(a) * b)
                .sum();
            let mut y = (low + (f64::from(x[i]) - low) * self.soften) as f32;
            let edge = i.min(x.len() - 1 - i);
            if n > 1 && edge < n {
                y = (f64::from(y) * (PI * 0.5 * edge as f64 / (n - 1) as f64).sin().powi(2)) as f32;
            }
            let sample = ((y * self.gain as f32).clamp(-1., 1.) * 32767.).round_ties_even() as i16;
            bytes.extend(sample.to_le_bytes());
        }
        Some(bytes)
    }
}

pub fn compact(samples: &[f32]) -> Vec<f32> {
    let mut out = Vec::with_capacity(samples.len());
    let mut start = 0;
    let mut quiet = 0;
    for (i, block) in samples.as_chunks::<240>().0.iter().enumerate() {
        if block.iter().all(|v| v.abs() < 0.003) {
            quiet += 1;
            continue;
        }
        if quiet >= 32 && i > quiet {
            out.extend_from_slice(&samples[start..(i - quiet + 12) * 240]);
            start = (i - 12) * 240;
        }
        quiet = 0;
    }
    out.extend_from_slice(&samples[start..]);
    out
}
#[test]
fn pause() {
    let mut x = vec![1.; 60000];
    x[24000..36000].fill(0.);
    assert_eq!(compact(&x).len(), 53760);
}
#[test]
fn response() {
    let p =
        Profile::parse(r#"{"speed":0.95,"gain":1,"soften":6,"steps":8,"compact":1,"phrase":1}"#)
            .unwrap();
    for (hz, expected) in [(400., 0.), (4000., 0.), (10000., -6.)] {
        let x: Vec<f32> = (0..24000)
            .map(|i| ((2. * PI * hz * i as f64 / 24000.).sin() * 0.5) as f32)
            .collect();
        let y = p.pcm(&x).unwrap();
        assert_eq!(&y[..2], &[0, 0]);
        assert_eq!(&y[y.len() - 2..], &[0, 0]);
        let power: f64 = y[480..47520]
            .as_chunks::<2>()
            .0
            .iter()
            .map(|b| (f64::from(i16::from_le_bytes([b[0], b[1]])) / 32767.).powi(2))
            .sum();
        assert!((10. * (power / 23520. * 8.).log10() - expected).abs() < 0.05);
    }
}
