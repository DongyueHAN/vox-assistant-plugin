mod audio;
mod numbers;
use audio::Profile;
use base64::{engine::general_purpose::STANDARD, Engine};
use serde_json::{json, Value};
use std::{
    ffi::{c_char, c_void, CString},
    io::{self, BufRead, Read, Write},
    path::Path,
    sync::{
        atomic::{AtomicU64, Ordering},
        mpsc,
    },
    thread,
};

#[repr(C)]
struct Wave {
    samples: *const f32,
    rate: i32,
    len: i32,
}
type Callback = extern "C" fn(*const f32, i32, f32, *mut c_void) -> i32;
extern "C" {
    fn xz_open(files: *const *const c_char) -> *const c_void;
    fn xz_say(
        engine: *const c_void,
        text: *const c_char,
        transcript: *const c_char,
        samples: *const f32,
        len: i32,
        speed: f32,
        steps: i32,
        phrase: i32,
        emit: Callback,
        ctx: *mut c_void,
    ) -> i32;
    fn SherpaOnnxDestroyOfflineTts(engine: *const c_void);
    fn SherpaOnnxOfflineTtsSampleRate(engine: *const c_void) -> i32;
    fn SherpaOnnxReadWave(file: *const c_char) -> *const Wave;
    fn SherpaOnnxFreeWave(wave: *const Wave);
}
struct Tts(*const c_void);
impl Drop for Tts {
    fn drop(&mut self) {
        unsafe { SherpaOnnxDestroyOfflineTts(self.0) }
    }
}
fn reference(path: &str) -> Option<Vec<f32>> {
    let name = CString::new(path).ok()?;
    // The SDK owns the samples until FreeWave. Copy once before releasing.
    unsafe {
        let ptr = SherpaOnnxReadWave(name.as_ptr());
        let w = ptr.as_ref()?;
        let result = if w.rate == 24000 && (24000..=360000).contains(&w.len) && !w.samples.is_null()
        {
            Some(std::slice::from_raw_parts(w.samples, w.len as usize).to_vec())
        } else {
            None
        };
        SherpaOnnxFreeWave(ptr);
        result
    }
}

static GENERATION: AtomicU64 = AtomicU64::new(0);
struct Job {
    turn: u64,
    piece: u64,
    text: String,
    generation: u64,
}
impl Job {
    fn cancelled(&self) -> bool {
        GENERATION.load(Ordering::Acquire) != self.generation
    }
}
fn send(v: Value) -> bool {
    let mut out = io::stdout().lock();
    writeln!(out, "{v}").and_then(|_| out.flush()).is_ok()
}
fn read_jobs(tx: mpsc::SyncSender<Job>) {
    let mut input = io::stdin().lock();
    let mut line = Vec::new();
    loop {
        line.clear();
        match input.by_ref().take(8193).read_until(b'\n', &mut line) {
            Ok(1..=8192) => {}
            _ => break,
        }
        let Ok(m) = serde_json::from_slice::<Value>(&line) else {
            continue;
        };
        match m["t"].as_str() {
            Some("cancel") => {
                GENERATION.fetch_add(1, Ordering::AcqRel);
            }
            Some("say") => {
                let (Some(turn), Some(piece), Some(text)) =
                    (m["turn"].as_u64(), m["piece"].as_u64(), m["text"].as_str())
                else {
                    continue;
                };
                let generation = GENERATION.fetch_add(1, Ordering::AcqRel) + 1;
                if tx
                    .send(Job {
                        turn,
                        piece,
                        text: text.trim().chars().take(220).collect(),
                        generation,
                    })
                    .is_err()
                {
                    break;
                }
            }
            _ => {}
        }
    }
}
struct Output<'a> {
    profile: &'a Profile,
    job: &'a Job,
    sent: bool,
    failed: bool,
}
extern "C" fn emit(ptr: *const f32, n: i32, _progress: f32, ctx: *mut c_void) -> i32 {
    // xz_say calls synchronously. Neither the input slice nor ctx escapes the call.
    let o = unsafe { &mut *ctx.cast::<Output>() };
    if o.job.cancelled() {
        return 0;
    }
    if n == 0 {
        return 1;
    } // solver progress poll
    if ptr.is_null() || n < 0 {
        o.failed = true;
        return 0;
    }
    let ok = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
        let x = unsafe { std::slice::from_raw_parts(ptr, n as usize) };
        let Some(pcm) = o.profile.pcm(x) else {
            return false;
        };
        for block in pcm.chunks(9600) {
            if o.job.cancelled() {
                return false;
            }
            let frame = json!({
                "t": "pcm", "turn": o.job.turn, "piece": o.job.piece,
                "pcm": STANDARD.encode(block)
            });
            if !send(frame) {
                return false;
            }
            o.sent = true;
        }
        true
    }))
    .unwrap_or(false);
    o.failed |= !ok;
    i32::from(ok)
}
fn run() -> Option<()> {
    let args: Vec<_> = std::env::args().skip(1).collect();
    let [dir, wav, transcript, profile] = args.as_slice() else {
        return None;
    };
    let p = Profile::parse(profile)?;
    let mut samples = reference(wav)?;
    if p.compact {
        samples = audio::compact(&samples)
    }
    let transcript = CString::new(transcript.as_str()).ok()?;
    let files = [
        "tokens.txt",
        "encoder.int8.onnx",
        "decoder.int8.onnx",
        "vocos_24khz.onnx",
        "lexicon.txt",
    ]
    .map(|f| Path::new(dir).join(f));
    if files.iter().any(|f| !f.is_file()) {
        return None;
    }
    let paths = files.map(|f| CString::new(f.to_string_lossy().as_bytes()).unwrap());
    let raw = paths.each_ref().map(|s| s.as_ptr());
    let ptr = unsafe { xz_open(raw.as_ptr()) };
    if ptr.is_null() {
        return None;
    }
    let engine = Tts(ptr);
    if unsafe { SherpaOnnxOfflineTtsSampleRate(ptr) } != 24000 {
        return None;
    }
    let (tx, rx) = mpsc::sync_channel(1);
    thread::spawn(move || read_jobs(tx));
    send(json!({"t":"ready"}));
    for job in rx {
        let mut out = Output {
            profile: &p,
            job: &job,
            sent: false,
            failed: false,
        };
        let mut ok = false;
        if !job.cancelled() && !job.text.is_empty() {
            if let Ok(text) = CString::new(numbers::speak(&job.text)) {
                ok = unsafe {
                    xz_say(
                        engine.0,
                        text.as_ptr(),
                        transcript.as_ptr(),
                        samples.as_ptr(),
                        samples.len() as i32,
                        p.speed,
                        p.steps,
                        p.phrase as i32,
                        emit,
                        (&mut out as *mut Output).cast(),
                    )
                } != 0;
            }
        }
        let aborted = job.cancelled();
        if !aborted && (!ok || !out.sent || out.failed) {
            send(json!({"t":"error","code":"tts-turn","turn":job.turn,"piece":job.piece}));
        } else {
            send(json!({"t":"done","turn":job.turn,"piece":job.piece,"aborted":aborted}));
        }
    }
    Some(())
}
fn main() {
    if run().is_none() {
        send(json!({"t":"error","code":"tts-engine"}));
        std::process::exit(1)
    }
}
