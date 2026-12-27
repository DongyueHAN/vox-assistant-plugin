mod session;
// Isolated 24 kHz s16le player. One producer, one CoreAudio consumer.
use cpal::traits::{DeviceTrait, HostTrait, StreamTrait};
use std::{
    io::{self, Read},
    sync::{
        atomic::{
            AtomicI16, AtomicUsize as Counter,
            Ordering::{Acquire, Relaxed, Release},
        },
        Arc,
    },
    thread::sleep,
    time::{Duration, Instant},
};
const CAP: usize = 24000 * 4;
const CHUNK: usize = 4800;
struct Pipe {
    data: Box<[AtomicI16]>,
    write: Counter,
    read: Counter,
    discard: Counter,
    first: Counter,
    missing: Counter,
    resumed: Counter,
    max_missing: Counter,
    last: Counter,
    expected_end: Counter,
    gaps: Counter,
    errors: Counter,
    level: Counter,
    calls: Counter,
    max_frames: Counter,
}
impl Pipe {
    fn new() -> Self {
        Self {
            data: (0..CAP).map(|_| AtomicI16::new(0)).collect(),
            write: 0.into(),
            read: 0.into(),
            discard: 0.into(),
            first: 0.into(),
            missing: 0.into(),
            resumed: 0.into(),
            max_missing: 0.into(),
            last: 0.into(),
            expected_end: 0.into(),
            gaps: 0.into(),
            errors: 0.into(),
            level: 0.into(),
            calls: 0.into(),
            max_frames: 0.into(),
        }
    }
    fn push(&self, samples: &[i16]) -> bool {
        let pos = self.write.load(Relaxed);
        if pos + samples.len() - self.read.load(Acquire) > CAP {
            return false;
        }
        for (i, v) in samples.iter().enumerate() {
            self.data[(pos + i) % CAP].store(*v, Relaxed);
        }
        self.write.store(pos + samples.len(), Release);
        true
    }
    fn stop(&self) {
        self.discard.store(self.write.load(Acquire), Release);
    }
    fn sample(&self, pos: usize) -> f32 {
        self.data[pos % CAP].load(Relaxed) as f32 / 32768.
    }
    // Output is 48 kHz. Interpolate within the current generation only.
    fn render(&self, out: &mut [f32], channels: usize, now: usize, mute: bool) {
        let start = self.read.load(Relaxed).max(self.discard.load(Acquire));
        let end = self.write.load(Acquire);
        let frames = out.len() / channels;
        self.calls.fetch_add(1, Relaxed);
        self.max_frames.fetch_max(frames, Relaxed);
        out.fill(0.);
        let count = (end - start).min(frames / 2);
        // Count callbacks missing scheduled samples, including partial underruns.
        if start + count < self.expected_end.load(Acquire) && count * 2 < frames {
            self.gaps.fetch_add(1, Relaxed);
        }
        if count > 0 {
            // Measure missing device frames only between two nonempty callbacks
            // of the same playback. Silence inside synthesized PCM is valid data.
            if self
                .first
                .compare_exchange(0, now, Relaxed, Relaxed)
                .is_ok()
            {
                self.resumed.store(0, Relaxed);
                self.max_missing.store(0, Relaxed);
            } else {
                let gap = self.missing.load(Relaxed);
                if gap > 0 {
                    self.resumed.fetch_add(1, Relaxed);
                    self.max_missing.fetch_max(gap, Relaxed);
                }
            }
            self.missing.store(frames - 2 * count, Relaxed);
            for i in 0..count {
                let x = self.sample(start + i);
                let y = self.sample((start + i + 1).min(end - 1));
                let block = &mut out[i * channels * 2..(i + 1) * channels * 2];
                block[..channels].fill(x);
                block[channels..].fill((x + y) * 0.5);
            }
            self.last.store(now + count * 1000000 / 24000, Release);
            let peak = out.iter().fold(0f32, |a, b| a.max(b.abs()));
            self.level.store((peak * 1000.) as usize, Relaxed);
            if mute {
                std::hint::black_box(&out);
                out.fill(0.)
            }
        }
        if count == 0 {
            self.missing.fetch_add(frames, Relaxed);
        }
        self.read.store(start + count, Release);
    }
}
fn us(clock: Instant) -> usize {
    clock.elapsed().as_micros() as usize + 1
}
fn main() -> Result<(), Box<dyn std::error::Error>> {
    let mode = std::env::args().nth(1).unwrap_or_default();
    let session = mode == "--session" || mode == "--session-silent";
    let probe = mode == "--probe" || mode == "--session-silent";
    if !session && !probe && mode != "--pcm" && mode != "--wire" {
        return Err(
            "use --probe (silent) or --pcm / --wire (audible stdin s16le 24 kHz mono)".into(),
        );
    }
    let device = cpal::default_host()
        .default_output_device()
        .ok_or("no output device")?;
    let supported = device.default_output_config()?;
    eprintln!("{supported:?}");
    if supported.sample_format() != cpal::SampleFormat::F32 || supported.sample_rate().0 != 48000 {
        return Err("prototype requires f32 48 kHz".into());
    }
    let cfg = supported.config();
    let channels = cfg.channels as usize;
    let q = Arc::new(Pipe::new());
    let sink = q.clone();
    let err = q.clone();
    let clock = Instant::now();
    let stream = device.build_output_stream(
        &cfg,
        move |out: &mut [f32], _| sink.render(out, channels, us(clock), probe),
        move |_| {
            err.errors.fetch_add(1, Relaxed);
        },
        None,
    )?;
    stream.play()?;
    let mut last_seen = (0, Instant::now());
    let mut wait = || -> io::Result<()> {
        if q.errors.load(Acquire) > 0 {
            return Err(io::Error::other("stream failure"));
        }
        let n = q.calls.load(Acquire);
        sleep(Duration::from_millis(3));
        if n != last_seen.0 {
            last_seen = (n, Instant::now());
        }
        if last_seen.1.elapsed() > Duration::from_secs(3) {
            return Err(io::Error::other("no callbacks"));
        }
        Ok(())
    };
    while q.calls.load(Acquire) < 5 {
        wait()?
    }
    if session {
        return Ok(session::run(q, clock)?);
    }
    if probe {
        let samples = [32; CHUNK];
        for i in 0..14 {
            q.first.store(0, Release);
            q.last.store(0, Release);
            let base = q.write.load(Acquire);
            let begin = us(clock);
            let mut sent = 0;
            let mut cut = None;

            q.gaps.store(0, Release);
            loop {
                while sent < 150 && q.push(&samples) {
                    sent += 1
                }
                if sent == 20 {
                    q.expected_end.store(base + 150 * CHUNK, Release);
                }
                let pos = q.read.load(Acquire) - base;
                if pos == 150 * CHUNK {
                    break;
                }
                if i < 10 && us(clock) - begin >= 400000 + i * 7000 {
                    cut = Some(us(clock));
                    q.expected_end.store(0, Release);
                    q.stop();
                    break;
                }
                if us(clock) - begin > 40000000 {
                    return Err("timeout".into());
                }
                wait()?;
            }
            sleep(Duration::from_millis(150));
            let first = q.first.load(Acquire);
            let end = q.last.load(Acquire);
            if first == 0 || q.read.load(Acquire) != q.write.load(Acquire) {
                return Err("incomplete render".into());
            }
            println!(
                "i={i} first_us={} tail_us={:?} span_us={} gaps={} max_frames={} errors={}",
                first.saturating_sub(begin),
                cut.map(|c| end.saturating_sub(c)),
                end - first,
                q.gaps.load(Acquire),
                q.max_frames.load(Acquire),
                q.errors.load(Acquire)
            );
        }
    } else {
        let mut input = io::stdin().lock();
        if mode == "--wire" {
            wire(&mut input, &q, &mut wait)?;
        } else {
            let mut buf = [0u8; CHUNK * 2];
            loop {
                let mut n = 0;
                while n < buf.len() {
                    let k = input.read(&mut buf[n..])?;
                    if k == 0 {
                        break;
                    }
                    n += k
                }
                if n == 0 {
                    break;
                }
                if n % 2 != 0 {
                    return Err("partial sample".into());
                }
                let samples: Vec<_> = buf[..n]
                    .chunks_exact(2)
                    .map(|b| i16::from_le_bytes([b[0], b[1]]))
                    .collect();
                while !q.push(&samples) {
                    wait()?
                }
            }
        }
        while q.read.load(Acquire) != q.write.load(Acquire) {
            wait()?
        }
        sleep(Duration::from_millis(150));
    }
    Ok(())
}

// Framed stdin: 16-bit big-endian packet length, then existing epoch-mode
// turn/playbackId header and PCM. A header-only packet cancels that playback.
fn wire(
    input: &mut impl Read,
    q: &Pipe,
    mut wait: impl FnMut() -> io::Result<()>,
) -> io::Result<()> {
    let mut buf = [0u8; 8 + 2 * CHUNK];
    let mut current = (0, 0);
    let mut cancelled = false;
    loop {
        let mut size = [0u8; 2];
        if input.read(&mut size[..1])? == 0 {
            return Ok(());
        }
        input.read_exact(&mut size[1..])?;
        let n = u16::from_be_bytes(size) as usize;
        if !(8..=buf.len()).contains(&n) || n % 2 != 0 {
            return Err(io::Error::new(io::ErrorKind::InvalidData, "frame length"));
        }
        input.read_exact(&mut buf[..n])?;
        let turn = u32::from_be_bytes(buf[..4].try_into().unwrap());
        let id = u32::from_be_bytes(buf[4..8].try_into().unwrap());
        if turn == 0 || id == 0 || turn < current.0 || id < current.1 {
            continue;
        }
        if id > current.1 {
            q.stop();
            current = (turn, id);
            cancelled = false;
        }
        if (turn, id) != current || cancelled {
            continue;
        }
        if n == 8 {
            q.stop();
            cancelled = true;
            continue;
        }
        let samples: Vec<_> = buf[8..n]
            .chunks_exact(2)
            .map(|b| i16::from_le_bytes([b[0], b[1]]))
            .collect();
        while !q.push(&samples) {
            wait()?
        }
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn counts_only_internal_holes() {
        let q = Pipe::new();
        let mut buf = [0.; 512];
        q.render(&mut buf, 1, 1, true);
        assert!(q.push(&[0; 200]));
        q.render(&mut buf, 1, 2, true);
        q.render(&mut buf, 1, 3, true);
        assert!(q.push(&[0; 256]));
        q.render(&mut buf, 1, 4, true);
        assert_eq!(q.resumed.load(Acquire), 1);
        assert_eq!(q.max_missing.load(Acquire), 624);
        q.first.store(0, Release);
        assert!(q.push(&[0; 256]));
        q.render(&mut buf, 1, 5, true);
        assert_eq!(q.resumed.load(Acquire), 0);
    }
    #[test]
    fn detects_missing_render_frames() {
        let q = Pipe::new();
        q.expected_end.store(4800, Release);
        assert!(q.push(&[32; 64]));
        q.render(&mut [0.; 512], 1, 1, true);
        assert_eq!(q.gaps.load(Acquire), 1);
    }
    #[test]
    fn accelerated_hour() {
        let q = Pipe::new();
        let mut out = [0.; 1024];
        let data = [32; CHUNK];
        for _ in 0..3600 * 48000 / 512 {
            if q.write.load(Acquire) - q.read.load(Acquire) < CHUNK {
                assert!(q.push(&data))
            }
            q.render(&mut out, 2, 1, false);
            assert!(out.iter().all(|&s| s == 32. / 32768.));
        }
        assert_eq!(q.read.load(Acquire), 3600 * 24000);
    }
    #[test]
    fn cancel_and_late_audio() {
        let q = Pipe::new();
        let mut bytes = vec![];
        for (id, value) in [
            (1u32, Some(128i16)),
            (1, None),
            (1, Some(256)),
            (2, Some(512)),
            (1, Some(1024)),
        ] {
            bytes.extend_from_slice(&(if value.is_some() { 10u16 } else { 8 }).to_be_bytes());
            bytes.extend_from_slice(&id.to_be_bytes());
            bytes.extend_from_slice(&id.to_be_bytes());
            if let Some(x) = value {
                bytes.extend_from_slice(&x.to_le_bytes())
            }
        }
        wire(&mut bytes.as_slice(), &q, || panic!()).unwrap();
        let mut out = [0.; 4];
        q.render(&mut out, 1, 1, false);
        assert_eq!(out, [512. / 32768., 512. / 32768., 0., 0.]);
    }
    #[test]
    fn full_queue_cannot_overwrite_and_mute_clears_output() {
        let q = Pipe::new();
        assert!(q.push(&vec![512; CAP]));
        assert!(!q.push(&[42]));
        let mut out = [1.; 512];
        q.render(&mut out, 1, 1, true);
        assert_eq!(out, [0.; 512]);
        assert!(q.push(&[42]));
    }
}
