//! DJ Studio core (Rust). Compiled to WebAssembly and run in a Web Worker inside the Android app.
//!
//! Plain C ABI, no bindgen: the host allocates input buffers with `dj_alloc`, copies the 22.05 kHz
//! stereo audio in, calls `dj_analyze` / `dj_stems`, and reads the results through the getters.

pub mod analysis;
pub mod dsp;
pub mod stems;

use std::cell::RefCell;

#[derive(Default)]
struct State {
    json: Vec<u8>,
    wf: [Vec<u8>; 4],
    masks: Vec<u8>,
}

thread_local! {
    static STATE: RefCell<State> = RefCell::new(State::default());
}

#[no_mangle]
pub extern "C" fn dj_version() -> u32 {
    207
}

/// Allocate `n` f32 samples; returns the pointer (free with `dj_free`).
#[no_mangle]
pub extern "C" fn dj_alloc(n: usize) -> *mut f32 {
    let mut v = Vec::<f32>::with_capacity(n.max(1));
    let p = v.as_mut_ptr();
    std::mem::forget(v);
    p
}

/// # Safety
/// `p` must come from `dj_alloc(n)` with the same `n`.
#[no_mangle]
pub unsafe extern "C" fn dj_free(p: *mut f32, n: usize) {
    if !p.is_null() {
        drop(Vec::from_raw_parts(p, 0, n.max(1)));
    }
}

/// Analyse a track. Returns 1 on success.
/// # Safety
/// `l` and `r` must each point to `n` valid f32 samples.
#[no_mangle]
pub unsafe extern "C" fn dj_analyze(l: *const f32, r: *const f32, n: usize, sr: f32) -> i32 {
    if l.is_null() || r.is_null() || n == 0 || sr <= 0.0 {
        return 0;
    }
    let (ls, rs) = (std::slice::from_raw_parts(l, n), std::slice::from_raw_parts(r, n));
    let a = analysis::analyze(ls, rs, sr as f64);
    let json = analysis::to_json(&a).into_bytes();
    STATE.with(|s| {
        let mut s = s.borrow_mut();
        s.json = json;
        s.wf = [a.low, a.mid, a.high, a.rms];
    });
    1
}

#[no_mangle]
pub extern "C" fn dj_json_ptr() -> *const u8 {
    STATE.with(|s| s.borrow().json.as_ptr())
}

#[no_mangle]
pub extern "C" fn dj_json_len() -> usize {
    STATE.with(|s| s.borrow().json.len())
}

/// Waveform arrays: 0 low, 1 mid, 2 high, 3 rms.
#[no_mangle]
pub extern "C" fn dj_wf_ptr(which: usize) -> *const u8 {
    STATE.with(|s| s.borrow().wf[which.min(3)].as_ptr())
}

#[no_mangle]
pub extern "C" fn dj_wf_len() -> usize {
    STATE.with(|s| s.borrow().wf[0].len())
}

/// Stem analysis. Returns the number of frames (56 bytes each, see `stems`).
/// # Safety
/// `l` and `r` must each point to `n` valid f32 samples.
#[no_mangle]
pub unsafe extern "C" fn dj_stems(l: *const f32, r: *const f32, n: usize, sr: f32) -> usize {
    if l.is_null() || r.is_null() || n == 0 || sr <= 0.0 {
        return 0;
    }
    let (ls, rs) = (std::slice::from_raw_parts(l, n), std::slice::from_raw_parts(r, n));
    let m = stems::analyze(ls, rs, sr as f64);
    let f = m.len() / stems::STRIDE;
    STATE.with(|s| s.borrow_mut().masks = m);
    f
}

#[no_mangle]
pub extern "C" fn dj_masks_ptr() -> *const u8 {
    STATE.with(|s| s.borrow().masks.as_ptr())
}

/// Release the result buffers (the host has copied them out).
#[no_mangle]
pub extern "C" fn dj_release() {
    STATE.with(|s| *s.borrow_mut() = State::default());
}

#[cfg(test)]
mod tests {
    use super::*;

    /// 4-on-the-floor test track: kick on every beat, A-minor pad, 30 s.
    fn synth(bpm: f64, sr: f64, secs: f64, offset: f64) -> (Vec<f32>, Vec<f32>) {
        let n = (sr * secs) as usize;
        let bl = 60.0 / bpm;
        let mut l = vec![0f32; n];
        for i in 0..n {
            let t = i as f64 / sr - offset;
            if t < 0.0 {
                continue;
            }
            let bt = t % bl;
            let kick = if bt < 0.15 { (2.0 * std::f64::consts::PI * (50.0 + 80.0 * (-bt * 40.0).exp()) * bt).sin() * (-bt * 18.0).exp() * 0.8 } else { 0.0 };
            let click = if bt < 0.004 { 0.5 * (1.0 - bt / 0.004) * if i % 2 == 0 { 1.0 } else { -1.0 } } else { 0.0 };
            let mut pad = 0.0;
            for st in [0.0, 3.0, 7.0] {
                pad += (2.0 * std::f64::consts::PI * 220.0 * 2f64.powf(st / 12.0) * t).sin();
            }
            l[i] = (kick + click + pad * 0.06) as f32;
        }
        (l.clone(), l)
    }

    #[test]
    fn tempo_grid_key() {
        let (l, r) = synth(132.0, 22050.0, 40.0, 0.37);
        let a = analysis::analyze(&l, &r, 22050.0);
        assert!((a.bpm - 132.0).abs() < 0.05, "bpm {}", a.bpm);
        let bl = 60.0 / 132.0;
        let ph = ((a.grid0 - 0.37) / bl).rem_euclid(1.0);
        let err = ph.min(1.0 - ph) * bl;
        assert!(err < 0.008, "grid error {} s (grid0 {})", err, a.grid0);
        assert_eq!(a.camelot, "8A", "key {}", a.key);
        let j = analysis::to_json(&a);
        assert!(j.starts_with('{') && j.ends_with('}'));
        assert_eq!(a.low.len(), a.rms.len());
    }

    /// Schranz-like: 160 BPM, every other kick much louder plus an off-beat on the strong ones – a comb
    /// filter alone prefers 80 BPM here; the kick spacing must bring it back to 160.
    #[test]
    fn fast_accented_kicks_not_halved() {
        let (sr, bpm, secs) = (22050.0, 160.0, 40.0);
        let n = (sr * secs) as usize;
        let bl = 60.0 / bpm;
        let mut l = vec![0f32; n];
        for i in 0..n {
            let t = i as f64 / sr;
            let k = (t / bl).floor() as i64;
            let bt = t - k as f64 * bl;
            let acc = if k % 2 == 0 { 1.0 } else { 0.35 };
            let kick = if bt < 0.12 { (2.0 * std::f64::consts::PI * (48.0 + 90.0 * (-bt * 45.0).exp()) * bt).sin() * (-bt * 22.0).exp() * 0.8 * acc } else { 0.0 };
            let off = (t / (2.0 * bl)) % 1.0;
            let perc = if (off - 0.75).abs() < 0.01 { 0.4 * (((i * 7919) % 200) as f64 / 100.0 - 1.0) } else { 0.0 };
            l[i] = (kick + perc) as f32;
        }
        let a = analysis::analyze(&l, &l, sr);
        assert!((a.bpm - 160.0).abs() < 0.1, "bpm {}", a.bpm);
    }

    #[test]
    fn stems_shares_sum() {
        let (l, r) = synth(128.0, 22050.0, 6.0, 0.0);
        let m = stems::analyze(&l, &r, 22050.0);
        assert_eq!(m.len(), stems::frames(l.len()) * stems::STRIDE);
        for f in (0..m.len() / stems::STRIDE).step_by(37) {
            for b in 0..8 {
                let o = f * stems::STRIDE + b * 7;
                let sm: i32 = m[o..o + 4].iter().map(|&v| v as i32).sum();
                assert!((sm - 255).abs() <= 3, "mid shares sum {}", sm);
            }
        }
    }
}
