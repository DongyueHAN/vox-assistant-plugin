// A separate control socket never waits behind PCM. The callback only accesses
// atomics, while the two input threads serialize generation changes here.
use super::*;
use std::{os::fd::FromRawFd, os::unix::net::UnixStream, sync::Mutex, thread};

#[derive(Default)]
struct State {
    id: usize,
    cancelled: usize,
    base: usize,
    began: usize,
    emitted: usize,
}
pub fn run(q: Arc<Pipe>, clock: Instant) -> io::Result<()> {
    // Node supplies fd 3 as a dedicated duplex socket. Refuse direct invocations.
    if std::env::var("XIAOZI_CONTROL").as_deref() != Ok("fd3") {
        return Err(io::Error::other("no controller"));
    }
    let state = Arc::new(Mutex::new(State::default()));
    let control = unsafe { UnixStream::from_raw_fd(3) };
    // Publish readiness before the control thread can acknowledge an early cut.
    println!("ready");
    let cancel_q = q.clone();
    let cancel_state = state.clone();
    thread::spawn(move || {
        let mut ctl = control;
        let mut buf = [0; 4];
        while ctl.read_exact(&mut buf).is_ok() {
            let id = u32::from_be_bytes(buf) as usize;
            let mut s = cancel_state.lock().unwrap();
            s.cancelled = s.cancelled.max(id);
            if id >= s.id {
                cancel_q.stop();
            }
            drop(s);
            let start = us(clock);
            let target = cancel_q.discard.load(Acquire);
            while cancel_q.read.load(Acquire) < target && us(clock) - start < 100000 {
                sleep(Duration::from_micros(300));
            }
            println!(
                "cut {id} {} {}",
                us(clock) - start,
                usize::from(cancel_q.read.load(Acquire) >= target)
            );
        }
        std::process::exit(0)
    });
    let meter = q.clone();
    let shared = state.clone();
    thread::spawn(move || {
        let mut calls = 0;
        let mut tick = Instant::now();
        loop {
            sleep(Duration::from_millis(10));
            let n = meter.calls.load(Acquire);
            if calls != n {
                calls = n;
                tick = Instant::now();
            }
            if meter.errors.load(Acquire) > 0 || tick.elapsed() > Duration::from_secs(2) {
                std::process::exit(4)
            }
            let mut s = shared.lock().unwrap();
            if s.id <= s.cancelled {
                continue;
            }
            let now = us(clock);
            let read = meter.read.load(Acquire).saturating_sub(s.base);
            let written = meter.write.load(Acquire) - s.base;
            // Hold final credit until the last submitted callback has elapsed.
            if read == s.emitted
                || read == 0
                || (read == written && now < meter.last.load(Acquire) + 15000)
            {
                continue;
            }
            s.emitted = read;
            let msg = (
                s.id,
                read * 2,
                meter.level.load(Relaxed),
                meter.resumed.load(Acquire),
                meter.max_missing.load(Acquire) * 1000000 / 48000,
                meter.first.load(Acquire).saturating_sub(s.began),
            );
            drop(s);
            println!(
                "pos {} {} {} {} {} {}",
                msg.0, msg.1, msg.2, msg.3, msg.4, msg.5
            );
        }
    });
    let mut input = io::stdin().lock();
    let mut packet = [0; 8 + CHUNK * 2];
    let mut samples = [0i16; CHUNK];
    loop {
        let mut size = [0; 2];
        input.read_exact(&mut size)?;
        let n = u16::from_be_bytes(size) as usize;
        if !(10..=packet.len()).contains(&n) || n % 2 != 0 {
            return Err(io::Error::other("bad PCM"));
        }
        input.read_exact(&mut packet[..n])?;
        let id = u32::from_be_bytes(packet[4..8].try_into().unwrap()) as usize;
        let mut s = state.lock().unwrap();
        if id <= s.cancelled || id < s.id {
            continue;
        }
        if id > s.id {
            q.stop();
            *s = State {
                id,
                cancelled: s.cancelled,
                base: q.write.load(Acquire),
                began: us(clock),
                ..State::default()
            };
            q.first.store(0, Release);
        }
        for (dst, b) in samples.iter_mut().zip(packet[8..n].chunks_exact(2)) {
            *dst = i16::from_le_bytes([b[0], b[1]])
        }
        let deadline = Instant::now() + Duration::from_millis(150);
        while !q.push(&samples[..(n - 8) / 2]) {
            // Several immediate cuts can leave discarded frames waiting for
            // the next device boundary. Never hold the control lock while waiting.
            drop(s);
            if Instant::now() >= deadline {
                return Err(io::Error::other("credit overflow"));
            }
            sleep(Duration::from_millis(1));
            s = state.lock().unwrap();
            if id <= s.cancelled {
                break;
            }
        }
    }
}
