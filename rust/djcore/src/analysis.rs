//! Track analysis: 3-band waveform, tempo + confidence + tempo curve, kick-accurate downbeat-aligned
//! beatgrid, musical key (Camelot) + confidence, energy, song structure, mix points, loudness (LUFS).

use crate::dsp::{percentile, Biquad, Fft};

const WF_RATE: f64 = 300.0; // waveform / envelope frames per second
const OFPS: f64 = 100.0; // onset frames per second (3 waveform frames)
const KFPS: f64 = 200.0; // kick-band envelope frames per second

pub struct Seg {
    pub s: f64,
    pub e: f64,
    pub t: &'static str,
}

pub struct TempoPoint {
    pub t: f64,
    pub bpm: f64,
    pub s: f64,
}

#[derive(Default)]
pub struct Analysis {
    pub low: Vec<u8>,
    pub mid: Vec<u8>,
    pub high: Vec<u8>,
    pub rms: Vec<u8>,
    pub rate: f64,
    pub loud: f64,
    pub bpm: f64,
    pub bpm_conf: f64,
    pub grid0: f64,
    pub tempo_curve: Vec<TempoPoint>,
    pub tempo_std: f64,
    pub key: String,
    pub camelot: String,
    pub key_conf: f64,
    pub key_alt: String,
    pub energy: i32,
    pub segs: Vec<Seg>,
    pub mix_in: f64,
    pub mix_out: f64,
    pub drop: Option<f64>,
    pub brk: Option<f64>,
    pub outro: Option<f64>,
    pub kick: f64,
    pub has_structure: bool,
    pub lufs: f64,
    pub lra: f64,
    pub bal: [f64; 3],
}

/// Per-frame band data collected in one streaming pass over the audio.
struct Bands {
    pk: [Vec<f32>; 3],  // peak |x| per frame: low, mid, high
    sq: [Vec<f64>; 4],  // sum of squares per frame: low, mid, high, full
    cnt: Vec<u32>,      // samples per frame
    dec: Vec<f32>,      // mono, low-passed, decimated by 2 (for key detection)
    tot: [f64; 3],      // total energy per band
    kick: Vec<f32>,     // peak |x| of the kick band (45–150 Hz) per 5 ms, for the tempo octave
}

fn split_bands(l: &[f32], r: &[f32], sr: f64) -> Bands {
    let n = l.len();
    let nf = ((n as f64) * WF_RATE / sr).floor() as usize;
    let mut b = Bands {
        pk: [vec![0.0; nf], vec![0.0; nf], vec![0.0; nf]],
        sq: [vec![0.0; nf], vec![0.0; nf], vec![0.0; nf], vec![0.0; nf]],
        cnt: vec![0; nf],
        dec: Vec::with_capacity(n / 2 + 1),
        tot: [0.0; 3],
        kick: vec![0.0; ((n as f64) * KFPS / sr) as usize + 1],
    };
    let q = 1.122; // slightly resonant, like the Web Audio default the thresholds were tuned with
    let (mut lp1, mut lp2) = (Biquad::lowpass(sr, 180.0, q), Biquad::lowpass(sr, 180.0, q));
    let (mut bh, mut bl) = (Biquad::highpass(sr, 250.0, q), Biquad::lowpass(sr, 2500.0, q));
    let (mut hp1, mut hp2) = (Biquad::highpass(sr, 2800.0, q), Biquad::highpass(sr, 2800.0, q));
    let qb = std::f64::consts::FRAC_1_SQRT_2;
    let (mut kh, mut kl) = (Biquad::highpass(sr, 45.0, qb), Biquad::lowpass(sr, 150.0, qb));
    let kk = KFPS / sr;
    let (mut aa1, mut aa2) = (Biquad::lowpass(sr, sr * 0.2, qb), Biquad::lowpass(sr, sr * 0.2, qb));
    let k = WF_RATE / sr;
    for i in 0..n {
        let m = (l[i] as f64 + r[i] as f64) * 0.5;
        let lo = lp2.run(lp1.run(m));
        let mi = bl.run(bh.run(m));
        let hi = hp2.run(hp1.run(m));
        let d = aa2.run(aa1.run(m));
        let kv = kl.run(kh.run(m)).abs() as f32;
        let ki = (i as f64 * kk) as usize;
        if ki < b.kick.len() && kv > b.kick[ki] {
            b.kick[ki] = kv;
        }
        if i & 1 == 0 {
            b.dec.push(d as f32);
        }
        b.tot[0] += lo * lo;
        b.tot[1] += mi * mi;
        b.tot[2] += hi * hi;
        let f = (i as f64 * k) as usize;
        if f >= nf {
            continue;
        }
        let (al, am, ah) = (lo.abs() as f32, mi.abs() as f32, hi.abs() as f32);
        if al > b.pk[0][f] {
            b.pk[0][f] = al;
        }
        if am > b.pk[1][f] {
            b.pk[1][f] = am;
        }
        if ah > b.pk[2][f] {
            b.pk[2][f] = ah;
        }
        b.sq[0][f] += lo * lo;
        b.sq[1][f] += mi * mi;
        b.sq[2][f] += hi * hi;
        b.sq[3][f] += m * m;
        b.cnt[f] += 1;
    }
    b
}

fn waveform(b: &Bands, a: &mut Analysis) {
    let nf = b.cnt.len();
    let mut mx = 1e-6f32;
    for i in 0..nf {
        mx = mx.max(b.pk[0][i]).max(b.pk[1][i]).max(b.pk[2][i] * 1.6);
    }
    let sc = |v: f32| ((v / mx).powf(0.8) * 255.0).min(255.0) as u8;
    a.low = b.pk[0].iter().map(|&v| sc(v)).collect();
    a.mid = b.pk[1].iter().map(|&v| sc(v)).collect();
    a.high = b.pk[2].iter().map(|&v| sc(v * 1.6)).collect();
    let rms: Vec<f32> = (0..nf).map(|i| if b.cnt[i] > 0 { (b.sq[3][i] / b.cnt[i] as f64).sqrt() as f32 } else { 0.0 }).collect();
    let rmx = rms.iter().cloned().fold(1e-6f32, f32::max);
    a.rms = rms.iter().map(|&v| ((v / rmx).powf(0.8) * 255.0).min(255.0) as u8).collect();
    a.rate = WF_RATE;
    // loudness for auto gain: 80th percentile of 400 ms RMS windows (dBFS)
    let win = (WF_RATE * 0.4) as usize;
    let mut wins = Vec::new();
    let mut o = 0;
    while o + win <= nf {
        let (mut s, mut c) = (0.0f64, 0u64);
        for i in o..o + win {
            s += b.sq[3][i];
            c += b.cnt[i] as u64;
        }
        wins.push(if c > 0 { (s / c as f64).sqrt() as f32 } else { 0.0 });
        o += win;
    }
    a.loud = if wins.is_empty() { -14.0 } else { 20.0 * (percentile(&wins, 0.8).max(1e-5) as f64).log10() };
}

/* ---------------- tempo ---------------- */

fn onsets(b: &Bands) -> (Vec<f32>, Vec<f32>) {
    let nf = b.cnt.len();
    let n = nf / 3;
    let band = |k: usize| -> Vec<f32> {
        (0..n)
            .map(|j| {
                let (mut s, mut c) = (0.0f64, 0u32);
                for i in j * 3..j * 3 + 3 {
                    s += b.sq[k][i];
                    c += b.cnt[i];
                }
                if c > 0 { (s / c as f64).sqrt() as f32 } else { 0.0 }
            })
            .collect()
    };
    let (lo, mi, hi) = (band(0), band(1), band(2));
    // low-band onsets alone (kick drum) for the octave decision
    let mut klo = vec![0.0f32; n];
    for i in 1..n {
        klo[i] = (lo[i] - lo[i - 1]).max(0.0);
    }
    let mut f = vec![0.0f32; n];
    for i in 1..n {
        f[i] = (lo[i] - lo[i - 1]).max(0.0) + (mi[i] - mi[i - 1]).max(0.0) * 0.6 + (hi[i] - hi[i - 1]).max(0.0) * 0.4;
    }
    // remove the local mean (adaptive threshold)
    let w = 16usize;
    let mut out = vec![0.0f32; n];
    let mut acc = 0.0f32;
    for i in 0..n {
        acc += f[i];
        if i >= 2 * w {
            acc -= f[i - 2 * w];
        }
        if i >= w {
            let c = i - w;
            out[c] = (f[c] - acc / (2 * w) as f32 * 1.1).max(0.0);
        }
    }
    (out, klo)
}

/// Octave check from the kick drum itself: intervals between kick hits (45–150 Hz band, 5 ms peaks).
/// Returns the share of intervals that are ~half the candidate beat period and the share that are ~one
/// period. Fast four-on-the-floor music (schranz, hard techno at 150–170 BPM) has a kick on every beat;
/// a comb filter can still lock onto HALF the tempo when every other beat is accented, the kick spacing
/// does not lie.
fn kick_ioi_shares(kick: &[f32], bpm: f64) -> (f64, f64) {
    let n = kick.len();
    if n < 400 {
        return (0.0, 0.0);
    }
    let (a, b) = (n * 15 / 100, n * 85 / 100);
    let on: Vec<f32> = (a.max(1)..b).map(|i| (kick[i] - kick[i - 1]).max(0.0)).collect();
    let mut srt = on.clone();
    srt.sort_by(|x, y| x.partial_cmp(y).unwrap_or(std::cmp::Ordering::Equal));
    let thr = srt[((srt.len() as f64) * 0.99) as usize % srt.len()] * 0.3;
    let md = (KFPS * 60.0 / 220.0) as usize;
    let mut pk: Vec<usize> = Vec::new();
    for i in 1..on.len() - 1 {
        if on[i] >= thr && on[i] >= on[i - 1] && on[i] > on[i + 1] {
            match pk.last() {
                Some(&l) if i - l < md => {
                    if on[i] > on[l] {
                        *pk.last_mut().unwrap() = i;
                    }
                }
                _ => pk.push(i),
            }
        }
    }
    if pk.len() < 16 {
        return (0.0, 0.0);
    }
    let p = 60.0 / bpm;
    let (mut half, mut full) = (0usize, 0usize);
    for w in pk.windows(2) {
        let d = (w[1] - w[0]) as f64 / KFPS;
        if (d - p / 2.0).abs() < p * 0.06 {
            half += 1;
        }
        if (d - p).abs() < p * 0.06 {
            full += 1;
        }
    }
    let t = (pk.len() - 1) as f64;
    (half as f64 / t, full as f64 / t)
}

fn comb_score(f: &[f32], period: f64, phase: f64) -> f64 {
    if f.len() < 2 {
        return 0.0;
    }
    let (mut s, mut n) = (0.0f64, 0u32);
    let mut t = phase;
    let lim = (f.len() - 1) as f64;
    while t < lim {
        let i = t as usize;
        let fr = t - i as f64;
        s += f[i] as f64 * (1.0 - fr) + f[i + 1] as f64 * fr;
        n += 1;
        t += period;
    }
    if n > 0 { s / n as f64 } else { 0.0 }
}

fn best_phase(f: &[f32], period: f64) -> (f64, f64) {
    let steps = (period * 2.0).ceil() as usize;
    let (mut best, mut bs) = (0.0, -1.0);
    for k in 0..steps {
        let ph = k as f64 * period / steps as f64;
        let s = comb_score(f, period, ph);
        if s > bs {
            bs = s;
            best = ph;
        }
    }
    (best, bs)
}

fn tempo(f: &[f32], kick: &[f32], a: &mut Analysis) {
    let fps = OFPS;
    let n = f.len();
    let (mut s0, mut s1) = ((n as f64 * 0.15) as usize, (n as f64 * 0.85) as usize);
    if ((s1 - s0) as f64) < fps * 20.0 {
        s0 = 0;
        s1 = n;
    }
    let seg = &f[s0..s1];
    let mut cands = Vec::new();
    let mut bpm = 70.0;
    while bpm <= 200.0 {
        cands.push((bpm, best_phase(seg, 60.0 * fps / bpm).1));
        bpm += 0.5;
    }
    let (mut best, mut bs) = (120.0, -1.0);
    for &(bpm, s) in &cands {
        let mut w = if (85.0..=182.0).contains(&bpm) { 1.0 } else { 0.75 }; // up to hard techno tempos
        if bpm > 165.0 {
            w *= 0.97;
        }
        if s * w > bs {
            bs = s * w;
            best = bpm;
        }
    }
    // refine ±0.6 BPM in 0.01 steps
    let (mut rb, mut rs) = (best, -1.0);
    for i in -60..=60 {
        let x = best + i as f64 * 0.01;
        let pr = best_phase(seg, 60.0 * fps / x).1;
        if pr > rs {
            rs = pr;
            rb = x;
        }
    }
    let mean = cands.iter().map(|c| c.1).sum::<f64>() / cands.len().max(1) as f64;
    a.bpm_conf = ((bs / (mean + 1e-9) - 1.15) / 1.4).clamp(0.0, 1.0);
    // half-tempo check: prefer the double tempo if it explains the onsets nearly as well
    if rb * 2.0 <= 200.0 {
        let sx = best_phase(seg, 60.0 * fps / rb).1;
        let s2 = best_phase(seg, 60.0 * fps / (rb * 2.0)).1;
        // …or if the kick sits on the half beats too (a comb at half tempo can win when every other beat is accented)
        let (sh, sf) = kick_ioi_shares(kick, rb);
        if std::env::var("DJ_DEBUG").is_ok() {
            eprintln!("octave: rb {:.2} comb {:.4} vs {:.4}, kick spacing P/2 {:.2} P {:.2}", rb, sx, s2, sh, sf);
        }
        if s2 >= sx * 0.88 || (sh >= 0.25 && sh >= 2.0 * sf) {
            rb *= 2.0;
        }
    }
    rb = if (rb - rb.round()).abs() < 0.06 { rb.round() } else { (rb * 100.0).round() / 100.0 };
    let period = 60.0 * fps / rb;
    let mut first = best_phase(f, period).0 / fps;
    while first - 60.0 / rb > -0.001 {
        first -= 60.0 / rb;
    }
    if first < 0.0 {
        first += 60.0 / rb;
    }
    // tempo curve: best local BPM (±2 %) in 16 s windows every 8 s
    let (wl, ws) = ((16.0 * fps) as usize, (8.0 * fps) as usize);
    let mut w0 = 0;
    while w0 + wl <= n {
        let sg = &f[w0..w0 + wl];
        let (mut bb, mut bsc) = (rb, -1.0);
        for xi in -14..=14 {
            let xb = rb * (1.0 + xi as f64 * 0.0014);
            let sc = best_phase(sg, 60.0 * fps / xb).1;
            if sc > bsc {
                bsc = sc;
                bb = xb;
            }
        }
        a.tempo_curve.push(TempoPoint { t: (w0 + wl / 2) as f64 / fps, bpm: (bb * 100.0).round() / 100.0, s: bsc });
        w0 += ws;
    }
    let live: Vec<f64> = a.tempo_curve.iter().filter(|c| c.s > 0.0).map(|c| c.bpm).collect();
    if !live.is_empty() {
        let m = live.iter().sum::<f64>() / live.len() as f64;
        a.tempo_std = (live.iter().map(|b| (b - m) * (b - m)).sum::<f64>() / live.len() as f64).sqrt();
    }
    a.bpm = rb;
    a.grid0 = first;
}

/// Kick weight of a grid starting at `g0`: low-band energy in the first quarter of every beat.
/// (The kick is where the low end hits; off-beat hats and percussion do not count.)
fn beat_strength(a: &Analysis, g0: f64) -> f64 {
    let l = &a.low;
    let n = l.len() as i64;
    let b = 60.0 / a.bpm;
    let nb = ((n as f64 / a.rate - g0) / b).floor() as i64;
    let mut tot = 0.0;
    for k in 0..nb.max(0) {
        let t = g0 + k as f64 * b;
        let s0 = (t * a.rate).floor() as i64;
        let s1 = ((t + 0.25 * b) * a.rate).ceil() as i64;
        if s0 < 0 || s1 >= n {
            continue;
        }
        for j in s0 as usize..s1 as usize {
            tot += (l[j] as f64) * (l[j] as f64);
        }
    }
    tot
}

/// The comb filter can lock onto the off-beat (strong off-beat bass, e.g. bounce). Compare the onset
/// strength on the beat and half a beat later, and move the grid when the other one is clearly stronger.
fn fix_half_beat(a: &mut Analysis) {
    let b = 60.0 / a.bpm;
    let (on, off) = (beat_strength(a, a.grid0), beat_strength(a, a.grid0 + b / 2.0));
    if off > on * 1.3 {
        let mut g = a.grid0 + b / 2.0;
        while g - b > -0.001 {
            g -= b;
        }
        a.grid0 = g;
    }
}

/// Put the grid exactly on the kick transients: measure every beat's onset (steepest rise of the
/// full-band envelope) and shift the grid by the median offset.
fn refine_grid(a: &mut Analysis) {
    let (l, m, h) = (&a.low, &a.mid, &a.high);
    let n = l.len();
    let rate = a.rate;
    let b = 60.0 / a.bpm;
    let mut thr = 0u8;
    let mut i = 0;
    while i < n {
        thr = thr.max(l[i]);
        i += 7;
    }
    let thr = thr as f64 * 0.45;
    let nb = ((n as f64 / rate - a.grid0) / b).floor() as i64;
    let mut offs: Vec<f32> = Vec::new();
    for k in 0..nb.max(0) {
        let t = a.grid0 + k as f64 * b;
        let s0 = ((t - 0.3 * b) * rate).floor() as i64;
        let s1 = ((t + 0.3 * b) * rate).ceil() as i64;
        if s0 < 1 || s1 >= n as i64 - 1 {
            continue;
        }
        let (mut best, mut bi, mut mx) = (-1.0f64, -1i64, 0u8);
        for j in s0 as usize..s1 as usize {
            let dv = (l[j + 1] as f64 - l[j - 1] as f64) + 0.8 * (m[j + 1] as f64 - m[j - 1] as f64) + 0.8 * (h[j + 1] as f64 - h[j - 1] as f64);
            if dv > best {
                best = dv;
                bi = j as i64;
            }
            mx = mx.max(l[j]);
        }
        if bi >= 0 && mx as f64 >= thr && best > 6.0 {
            offs.push((bi as f64 / rate - t) as f32);
        }
    }
    if offs.len() < 16 {
        return;
    }
    offs.sort_by(|x, y| x.partial_cmp(y).unwrap_or(std::cmp::Ordering::Equal));
    let med = offs[offs.len() >> 1] as f64;
    let q1 = offs[offs.len() / 4] as f64;
    let q3 = offs[offs.len() * 3 / 4] as f64;
    if q3 - q1 > 0.03 || med.abs() > 0.3 * b {
        return; // the kicks disagree: keep the comb result
    }
    let mut g = a.grid0 + med;
    while g - b > -0.001 {
        g -= b;
    }
    if g < 0.0 {
        g += b;
    }
    a.grid0 = g;
}

/* ---------------- key ---------------- */

const MAJ: [f64; 12] = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88];
const MIN: [f64; 12] = [6.33, 2.68, 3.52, 5.38, 2.60, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17];
const TMAJ: [f64; 12] = [5.0, 2.0, 3.5, 2.0, 4.5, 4.0, 2.0, 4.5, 2.0, 3.5, 1.5, 4.0];
const TMIN: [f64; 12] = [5.0, 2.0, 3.5, 4.5, 2.0, 4.0, 2.0, 4.5, 3.5, 2.0, 1.5, 4.0];
const NAMES: [&str; 12] = ["C", "C#", "D", "Eb", "E", "F", "F#", "G", "Ab", "A", "Bb", "B"];
const CAM_MAJ: [u8; 12] = [8, 3, 10, 5, 12, 7, 2, 9, 4, 11, 6, 1];
const CAM_MIN: [u8; 12] = [5, 12, 7, 2, 9, 4, 11, 6, 1, 8, 3, 10];

fn profile(x: &[f64; 12], y: &[f64; 12]) -> [f64; 12] {
    let (sx, sy): (f64, f64) = (x.iter().sum(), y.iter().sum());
    let mut o = [0.0; 12];
    for i in 0..12 {
        o[i] = x[i] / sx + y[i] / sy;
    }
    o
}

fn corr(x: &[f64; 12], y: &[f64; 12]) -> f64 {
    let (mx, my) = (x.iter().sum::<f64>() / 12.0, y.iter().sum::<f64>() / 12.0);
    let (mut s, mut sa, mut sb) = (0.0, 0.0, 0.0);
    for i in 0..12 {
        let (p, q) = (x[i] - mx, y[i] - my);
        s += p * q;
        sa += p * p;
        sb += q * q;
    }
    s / (sa * sb + 1e-12).sqrt()
}

fn key(d: &[f32], ksr: f64, a: &mut Analysis) {
    const N: usize = 8192;
    const FRAMES: usize = 260;
    a.key = "C".into();
    a.camelot = "8B".into();
    a.key_alt = "8B".into();
    if d.len() < N + 16 {
        return;
    }
    let mut s0 = (d.len() as f64 * 0.05) as usize;
    let mut s1 = d.len() as i64 - N as i64 - (d.len() as f64 * 0.05) as i64;
    if s1 <= s0 as i64 {
        s0 = 0;
        s1 = (d.len() - N).max(1) as i64;
    }
    let s1 = s1 as usize;
    let win: Vec<f64> = (0..N).map(|i| 0.5 - 0.5 * (2.0 * std::f64::consts::PI * i as f64 / (N - 1) as f64).cos()).collect();
    let half = N / 2;
    let mut bin_pc = vec![-1i8; half];
    let mut bin_w = vec![0.0f64; half];
    for i in 1..half {
        let fr = i as f64 * ksr / N as f64;
        if !(50.0..=3500.0).contains(&fr) {
            continue;
        }
        let midi = 69.0 + 12.0 * (fr / 440.0).log2();
        let nm = midi.round();
        if (midi - nm).abs() > 0.4 {
            continue;
        }
        bin_pc[i] = (((nm as i64 % 12) + 12) % 12) as i8;
        bin_w[i] = (1.0 - (midi - nm).abs() * 1.5) * if fr < 120.0 { 1.6 } else if fr < 600.0 { 1.3 } else if fr < 1600.0 { 1.0 } else { 0.6 };
    }
    let fft = Fft::new(N);
    let (mut re, mut im, mut mag) = (vec![0.0f64; N], vec![0.0f64; N], vec![0.0f64; half]);
    let mut chroma = [0.0f64; 12];
    for fi in 0..FRAMES {
        let o = s0 + ((s1 - s0) as f64 * fi as f64 / (FRAMES - 1) as f64) as usize;
        if o + N > d.len() {
            break;
        }
        for i in 0..N {
            re[i] = d[o + i] as f64 * win[i];
            im[i] = 0.0;
        }
        fft.run(&mut re, &mut im);
        for i in 1..half {
            mag[i] = (re[i] * re[i] + im[i] * im[i]).sqrt();
        }
        // spectral whitening + peak picking: tonal peaks count, broadband drums / noise do not
        let mut fc = [0.0f64; 12];
        let mut tot = 0.0;
        for i in 3..half - 3 {
            if bin_pc[i] < 0 {
                continue;
            }
            let m = mag[i];
            if m < mag[i - 1] || m < mag[i + 1] {
                continue;
            }
            let lo = i.saturating_sub(12).max(1);
            let hi = (i + 12).min(half - 1);
            let mut loc = 0.0;
            for q in lo..=hi {
                loc += mag[q];
            }
            loc /= 25.0;
            let w2 = m / (loc + 1e-9) - 1.4;
            if w2 <= 0.0 {
                continue;
            }
            let v = w2.min(8.0) * bin_w[i];
            fc[bin_pc[i] as usize] += v;
            tot += v;
        }
        if tot > 0.0 {
            for i in 0..12 {
                chroma[i] += fc[i] / tot;
            }
        }
    }
    let (pmaj, pmin) = (profile(&MAJ, &TMAJ), profile(&MIN, &TMIN));
    let mut res: Vec<(usize, bool, f64)> = Vec::with_capacity(24);
    for k in 0..12 {
        let mut rot = [0.0; 12];
        for i in 0..12 {
            rot[i] = chroma[(i + k) % 12];
        }
        res.push((k, false, corr(&rot, &pmaj)));
        res.push((k, true, corr(&rot, &pmin) * 1.02)); // electronic music leans minor
    }
    res.sort_by(|x, y| y.2.partial_cmp(&x.2).unwrap_or(std::cmp::Ordering::Equal));
    let cam = |x: &(usize, bool, f64)| format!("{}{}", if x.1 { CAM_MIN[x.0] } else { CAM_MAJ[x.0] }, if x.1 { "A" } else { "B" });
    let (b, s) = (res[0], res[1]);
    a.key = format!("{}{}", NAMES[b.0], if b.1 { "m" } else { "" });
    a.camelot = cam(&b);
    a.key_alt = cam(&s);
    a.key_conf = ((b.2 - s.2) * 6.0 + (b.2 - 0.5)).clamp(0.0, 1.0);
}

/* ---------------- structure ---------------- */

/// Prefix sums over the waveform frames, for RMS over arbitrary time ranges.
struct Prefix {
    s: Vec<f64>,
    c: Vec<f64>,
}

impl Prefix {
    fn new(sq: &[f64], cnt: &[u32]) -> Self {
        let mut s = Vec::with_capacity(sq.len() + 1);
        let mut c = Vec::with_capacity(sq.len() + 1);
        let (mut a, mut b) = (0.0, 0.0);
        s.push(0.0);
        c.push(0.0);
        for i in 0..sq.len() {
            a += sq[i];
            b += cnt[i] as f64;
            s.push(a);
            c.push(b);
        }
        Prefix { s, c }
    }
    fn rms(&self, t0: f64, t1: f64) -> f32 {
        let n = self.s.len() - 1;
        let f0 = ((t0 * WF_RATE).floor().max(0.0) as usize).min(n);
        let f1 = ((t1 * WF_RATE).floor().max(0.0) as usize).min(n);
        if f1 <= f0 {
            return 0.0;
        }
        let c = self.c[f1] - self.c[f0];
        if c > 0.0 { ((self.s[f1] - self.s[f0]) / c).sqrt() as f32 } else { 0.0 }
    }
}

fn structure(b: &Bands, dur: f64, a: &mut Analysis) {
    let bl = 60.0 / a.bpm;
    let grid0 = a.grid0;
    let nb = ((dur - grid0) / bl).floor() as i64;
    if nb < 16 {
        return;
    }
    let nb = nb as usize;
    let p: Vec<Prefix> = (0..4).map(|k| Prefix::new(&b.sq[k], &b.cnt)).collect();
    let (mut bm, mut bh, mut bf, mut ko) = (vec![0f32; nb], vec![0f32; nb], vec![0f32; nb], vec![0f32; nb]);
    let mut blo = vec![0f32; nb];
    for i in 0..nb {
        let t = grid0 + i as f64 * bl;
        blo[i] = p[0].rms(t, t + bl);
        bm[i] = p[1].rms(t, t + bl);
        bh[i] = p[2].rms(t, t + bl);
        bf[i] = p[3].rms(t, t + bl);
        // kick strength: low energy right on the beat vs. the off-beat
        ko[i] = p[0].rms(t, t + bl * 0.25) - p[0].rms(t + bl * 0.5, t + bl * 0.75);
    }
    // downbeat: bar starts carry the biggest changes (new phrases, crashes, drops)
    let mut nov = vec![0f32; nb];
    for i in 1..nb {
        nov[i] = (blo[i] - blo[i - 1]).abs() / (blo[i - 1] + 1e-4) + (bm[i] - bm[i - 1]).abs() / (bm[i - 1] + 1e-4) + 0.7 * (bh[i] - bh[i - 1]).abs() / (bh[i - 1] + 1e-4);
    }
    let (mut best_o, mut best_s) = (0usize, -1.0f32);
    for off in 0..4 {
        let mut sc = 0.0;
        let mut i = off;
        while i < nb {
            sc += nov[i];
            if (i - off) % 32 == 0 {
                sc += nov[i] * 0.5;
            }
            if i + 1 < nb {
                sc += (ko[i] - ko[i + 1]).max(0.0) * 0.2;
            }
            i += 4;
        }
        if sc > best_s {
            best_s = sc;
            best_o = off;
        }
    }
    let bar = 4.0 * bl;
    let mut g0 = grid0 + best_o as f64 * bl;
    while g0 - bar > -0.001 {
        g0 -= bar;
    }
    // 8-bar phrases
    let k_th = (percentile(&ko, 0.75) * 0.35).max(1e-4);
    let f_p = percentile(&bf, 0.8) + 1e-6;
    let h_p = percentile(&bh, 0.8) + 1e-6;
    let mut first = ((g0 - grid0) / bl - 1e-6).ceil() as i64;
    if first < 0 {
        first += 4;
    }
    struct Ph {
        s: f64,
        e: f64,
        kick: f32,
        en: f32,
        hi: f32,
        t: &'static str,
    }
    let mut phr: Vec<Ph> = Vec::new();
    let mut p0 = first as usize;
    while p0 < nb {
        let p1 = (p0 + 32).min(nb);
        let (mut kk, mut ef, mut eh) = (0u32, 0f32, 0f32);
        for i in p0..p1 {
            if ko[i] > k_th {
                kk += 1;
            }
            ef += bf[i];
            eh += bh[i];
        }
        let n = (p1 - p0) as f32;
        phr.push(Ph { s: grid0 + p0 as f64 * bl, e: grid0 + p1 as f64 * bl, kick: kk as f32 / n, en: ef / n / f_p, hi: eh / n / h_p, t: "" });
        p0 += 32;
    }
    for ph in phr.iter_mut() {
        ph.t = if ph.kick < 0.35 { "break" } else if ph.en >= 0.82 { "drop" } else { "groove" };
    }
    let find = |phr: &Vec<Ph>, t: &str| -> (i64, i64) {
        let (mut f, mut l) = (-1i64, -1i64);
        for (j, ph) in phr.iter().enumerate() {
            if ph.t == t {
                if f < 0 {
                    f = j as i64;
                }
                l = j as i64;
            }
        }
        (f, l)
    };
    let (mut first_drop, mut last_drop) = find(&phr, "drop");
    if first_drop < 0 {
        let r = find(&phr, "groove");
        first_drop = r.0;
        last_drop = r.1;
    }
    let np = phr.len() as i64;
    let max_intro = (np / 3).max(1);
    for j in 0..np {
        let t = phr[j as usize].t;
        if first_drop >= 0 && j < first_drop && j < max_intro && t != "drop" {
            phr[j as usize].t = "intro";
        }
        if last_drop >= 0 && j > last_drop && j >= np - max_intro {
            phr[j as usize].t = "outro";
        }
    }
    for j in 1..phr.len() {
        if phr[j].t == "drop" && (phr[j - 1].t == "break" || phr[j - 1].t == "groove") && phr[j - 1].hi > 0.75 {
            phr[j - 1].t = "build";
        }
    }
    if !phr.is_empty() && g0 > 0.05 {
        phr[0].s = 0.0;
    }
    let mut segs: Vec<Seg> = Vec::new();
    for ph in &phr {
        match segs.last_mut() {
            Some(l) if l.t == ph.t => l.e = ph.e,
            _ => segs.push(Seg { s: ph.s, e: ph.e, t: ph.t }),
        }
    }
    if let Some(l) = segs.last_mut() {
        l.e = dur;
    }
    let outro = segs.last().filter(|s| s.t == "outro").map(|s| (s.s, s.e));
    a.drop = segs.iter().find(|s| s.t == "drop").map(|s| s.s);
    a.brk = segs.iter().find(|s| s.t == "break").map(|s| s.s);
    a.outro = outro.map(|o| o.0);
    a.mix_in = g0.max(0.0);
    a.mix_out = match outro {
        Some((s, e)) if e - s >= 16.0 * bl => s,
        _ => a.mix_in.max(dur - 48.0 * bl),
    };
    // energy 1-10: loudness, kick density, brightness, tempo
    let kd = ko.iter().filter(|&&v| v > k_th).count() as f64 / nb as f64;
    let hr = bh.iter().map(|&v| v as f64).sum::<f64>() / (bf.iter().map(|&v| v as f64).sum::<f64>() + 1e-9);
    let nl = ((a.loud + 22.0) / 16.0).clamp(0.0, 1.0);
    let nbp = ((a.bpm - 100.0) / 60.0).clamp(0.0, 1.0);
    let nh = (hr * 4.0).clamp(0.0, 1.0);
    a.energy = ((1.0 + 9.0 * (0.35 * nl + 0.25 * kd + 0.2 * nh + 0.2 * nbp)).round() as i32).clamp(1, 10);
    a.kick = kd;
    a.grid0 = g0;
    a.segs = segs;
    a.has_structure = true;
}

/* ---------------- loudness ---------------- */

/// Integrated loudness (LUFS, EBU R128 gating) and loudness range.
fn loudness(l: &[f32], r: &[f32], sr: f64, a: &mut Analysis) {
    let n = l.len();
    let step = (0.1 * sr) as usize; // 100 ms slices
    if step == 0 || n < step * 4 {
        a.lufs = -70.0;
        return;
    }
    let (mut sl, mut hl) = (Biquad::highshelf(sr, 1500.0, 4.0), Biquad::highpass(sr, 38.0, 0.5));
    let (mut sr_, mut hr) = (sl, hl);
    let ns = n / step;
    let mut sl_e = vec![0.0f64; ns];
    for s in 0..ns {
        let mut e = 0.0;
        for i in s * step..(s + 1) * step {
            let x = hl.run(sl.run(l[i] as f64));
            let y = hr.run(sr_.run(r[i] as f64));
            e += x * x + y * y;
        }
        sl_e[s] = e / step as f64;
    }
    let lufs = |e: f64| -0.691 + 10.0 * (e + 1e-12).log10();
    let blocks = |len: usize, hop: usize| -> Vec<f64> {
        let mut out = Vec::new();
        let mut o = 0;
        while o + len <= ns {
            out.push(sl_e[o..o + len].iter().sum::<f64>() / len as f64);
            o += hop;
        }
        out
    };
    let mo: Vec<f64> = blocks(4, 1).into_iter().filter(|&e| lufs(e) > -70.0).collect();
    let mut i_l = -70.0;
    if !mo.is_empty() {
        let m1 = mo.iter().sum::<f64>() / mo.len() as f64;
        let rel = lufs(m1) - 10.0;
        let g2: Vec<f64> = mo.iter().cloned().filter(|&e| lufs(e) > rel).collect();
        i_l = if g2.is_empty() { lufs(m1) } else { lufs(g2.iter().sum::<f64>() / g2.len() as f64) };
    }
    let mut st: Vec<f64> = blocks(30, 10).into_iter().map(lufs).filter(|&v| v > -70.0 && v > i_l - 20.0).collect();
    st.sort_by(|x, y| x.partial_cmp(y).unwrap_or(std::cmp::Ordering::Equal));
    a.lra = if st.len() > 4 { st[(st.len() as f64 * 0.95) as usize] - st[(st.len() as f64 * 0.1) as usize] } else { 0.0 };
    a.lufs = i_l;
}

pub fn analyze(l: &[f32], r: &[f32], sr: f64) -> Analysis {
    let mut a = Analysis::default();
    let n = l.len().min(r.len());
    let (l, r) = (&l[..n], &r[..n]);
    let dur = n as f64 / sr;
    let b = split_bands(l, r, sr);
    waveform(&b, &mut a);
    let t = b.tot[0] + b.tot[1] + b.tot[2] + 1e-12;
    a.bal = [b.tot[0] / t, b.tot[1] / t, b.tot[2] / t];
    a.bpm = 120.0;
    a.energy = 5;
    let (f, _klo) = onsets(&b);
    if f.len() > 200 {
        tempo(&f, &b.kick, &mut a);
        fix_half_beat(&mut a);
        refine_grid(&mut a);
    }
    key(&b.dec, sr / 2.0, &mut a);
    structure(&b, dur, &mut a);
    loudness(l, r, sr, &mut a);
    a
}

/* ---------------- JSON ---------------- */

fn num(v: f64) -> String {
    if v.is_finite() { format!("{}", (v * 1e6).round() / 1e6) } else { "null".into() }
}

fn opt(v: Option<f64>) -> String {
    v.map(num).unwrap_or_else(|| "null".into())
}

pub fn to_json(a: &Analysis) -> String {
    let mut s = String::with_capacity(2048);
    s.push('{');
    s += &format!("\"bpm\":{},\"grid0\":{},\"bpmConf\":{},", num(a.bpm), num(a.grid0), num(a.bpm_conf));
    s += &format!("\"key\":\"{}\",\"camelot\":\"{}\",\"keyConf\":{},\"keyAlt\":\"{}\",", a.key, a.camelot, num(a.key_conf), a.key_alt);
    s += &format!("\"loud\":{},\"energy\":{},\"rate\":{},", num(a.loud), a.energy, num(a.rate));
    s += &format!("\"tempoStd\":{},\"tempoCurve\":[", num(a.tempo_std));
    for (i, c) in a.tempo_curve.iter().enumerate() {
        if i > 0 {
            s.push(',');
        }
        s += &format!("{{\"t\":{},\"bpm\":{},\"s\":{}}}", num(c.t), num(c.bpm), num(c.s));
    }
    s += &format!("],\"balance\":{{\"low\":{},\"mid\":{},\"high\":{}}},", num(a.bal[0]), num(a.bal[1]), num(a.bal[2]));
    s += &format!("\"lufs\":{},\"lra\":{}", num((a.lufs * 10.0).round() / 10.0), num((a.lra * 10.0).round() / 10.0));
    if a.has_structure {
        s += &format!(",\"mixIn\":{},\"mixOut\":{},\"drop\":{},\"brk\":{},\"outro\":{},\"kick\":{},\"segs\":[", num(a.mix_in), num(a.mix_out), opt(a.drop), opt(a.brk), opt(a.outro), num(a.kick));
        for (i, g) in a.segs.iter().enumerate() {
            if i > 0 {
                s.push(',');
            }
            s += &format!("{{\"s\":{},\"e\":{},\"t\":\"{}\"}}", num(g.s), num(g.e), g.t);
        }
        s.push(']');
    }
    s.push('}');
    s
}
