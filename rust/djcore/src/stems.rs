//! Stem analysis: STFT of mid & side, harmonic/percussive separation by median filtering,
//! centre-panned harmonic energy in the voice range = vocals, harmonic energy below ~160 Hz = bass.
//! Output: an energy-share map, 8 bands × 7 shares (mid: vocal, drums, bass, other; side: drums,
//! bass, other) per frame, as bytes. The realtime AudioWorklet applies it band by band.

use crate::dsp::{median_small, Fft};

pub const N: usize = 1024;
pub const HOP: usize = 256;
pub const STRIDE: usize = 56;
const XO: [f64; 7] = [90.0, 180.0, 350.0, 700.0, 1400.0, 2800.0, 5600.0];
const TW: usize = 9; // median window in time (frames)
const HALF: usize = 4;

pub fn frames(n: usize) -> usize {
    if n < N { 0 } else { (n - N) / HOP + 1 }
}

pub fn analyze(l: &[f32], r: &[f32], sr: f64) -> Vec<u8> {
    let n = l.len().min(r.len());
    let h = N / 2 + 1;
    let f_total = frames(n);
    let mut out = vec![0u8; f_total * STRIDE];
    if f_total == 0 {
        return out;
    }
    let win: Vec<f64> = (0..N).map(|i| 0.5 - 0.5 * (2.0 * std::f64::consts::PI * i as f64 / N as f64).cos()).collect();
    let fft = Fft::new(N);
    let mut band = vec![0usize; h];
    let (mut vw, mut bw) = (vec![0f32; h], vec![0f32; h]);
    for k in 0..h {
        let f = k as f64 * sr / N as f64;
        let mut b = 0;
        while b < 7 && f >= XO[b] {
            b += 1;
        }
        band[k] = b;
        // voice range / bass range weights
        vw[k] = (if f < 150.0 { 0.0 } else if f < 250.0 { (f - 150.0) / 100.0 } else if f < 4500.0 { 1.0 } else if f < 8000.0 { 1.0 - (f - 4500.0) / 3500.0 } else { 0.0 }) as f32;
        bw[k] = (if f < 140.0 { 1.0 } else if f < 220.0 { 1.0 - (f - 140.0) / 80.0 } else { 0.0 }) as f32;
    }
    let mut ring_m = vec![vec![0f32; h]; TW];
    let mut ring_s = vec![vec![0f32; h]; TW];
    let mut ring_x = vec![vec![0f32; h]; TW];
    let (mut re, mut im) = (vec![0f64; N], vec![0f64; N]);

    let mut spectrum = |fr: usize, slot: usize, rm: &mut Vec<Vec<f32>>, rs: &mut Vec<Vec<f32>>, rx: &mut Vec<Vec<f32>>| {
        if fr >= f_total {
            rm[slot].iter_mut().for_each(|v| *v = 0.0);
            rs[slot].iter_mut().for_each(|v| *v = 0.0);
            rx[slot].iter_mut().for_each(|v| *v = 0.0);
            return;
        }
        let o = fr * HOP;
        // z = mid + i·side: one complex FFT gives both real spectra
        for i in 0..N {
            let (a, b) = (l[o + i] as f64, r[o + i] as f64);
            re[i] = (a + b) * 0.5 * win[i];
            im[i] = (a - b) * 0.5 * win[i];
        }
        fft.run(&mut re, &mut im);
        for k in 0..h {
            let nk = (N - k) % N;
            let (zr, zi, cr, ci) = (re[k], im[k], re[nk], -im[nk]);
            let (mr, mi) = ((zr + cr) / 2.0, (zi + ci) / 2.0);
            let (sr2, si) = ((zi - ci) / 2.0, -(zr - cr) / 2.0);
            let m = (mr * mr + mi * mi).sqrt() as f32;
            let s = (sr2 * sr2 + si * si).sqrt() as f32;
            rm[slot][k] = m;
            rs[slot][k] = s;
            rx[slot][k] = m + s;
        }
    };

    for i in 0..=HALF {
        spectrum(i, (HALF + i) % TW, &mut ring_m, &mut ring_s, &mut ring_x);
    }
    let mut tmp = [0f32; 16];
    let mut acc = [0f64; STRIDE];
    for fr in 0..f_total {
        let c = (fr + HALF) % TW;
        acc.iter_mut().for_each(|v| *v = 0.0);
        for k in 0..h {
            for t in 0..TW {
                tmp[t] = ring_x[t][k];
            }
            let hm = median_small(&mut tmp, TW) as f64; // harmonic: stable over time
            let (lo, hi) = (k.saturating_sub(4), (k + 4).min(h - 1));
            let mut cnt = 0;
            for q in lo..=hi {
                tmp[cnt] = ring_x[c][q];
                cnt += 1;
            }
            let pm = median_small(&mut tmp, cnt) as f64; // percussive: broad over frequency
            let mp = pm * pm / (pm * pm + hm * hm + 1e-12);
            let mh = 1.0 - mp;
            let (mc, sc) = (ring_m[c][k] as f64, ring_s[c][k] as f64);
            let (em, es) = (mc * mc, sc * sc);
            let cen = if mc > 1e-9 { (1.0 - 1.3 * sc / mc).max(0.0) } else { 0.0 };
            let (v, b) = (vw[k] as f64, bw[k] as f64);
            let vm = mh * em * cen * v;
            let bm = mh * em * b * (1.0 - v);
            let dm = mp * em;
            let om = (em - vm - bm - dm).max(0.0);
            let bs = mh * es * b;
            let ds = mp * es;
            let os = (es - bs - ds).max(0.0);
            let o2 = band[k] * 7;
            acc[o2] += vm;
            acc[o2 + 1] += dm;
            acc[o2 + 2] += bm;
            acc[o2 + 3] += om;
            acc[o2 + 4] += ds;
            acc[o2 + 5] += bs;
            acc[o2 + 6] += os;
        }
        for b in 0..8 {
            let o3 = b * 7;
            let w = fr * STRIDE + o3;
            let tm = acc[o3] + acc[o3 + 1] + acc[o3 + 2] + acc[o3 + 3];
            let ts = acc[o3 + 4] + acc[o3 + 5] + acc[o3 + 6];
            if tm > 1e-12 {
                for j in 0..4 {
                    out[w + j] = (acc[o3 + j] / tm * 255.0).round() as u8;
                }
            } else {
                out[w + 3] = 255;
            }
            if ts > 1e-12 {
                for j in 0..3 {
                    out[w + 4 + j] = (acc[o3 + 4 + j] / ts * 255.0).round() as u8;
                }
            } else {
                out[w + 6] = 255;
            }
        }
        // advance: frame fr + HALF + 1 goes into the slot that leaves the window
        spectrum(fr + HALF + 1, (fr + HALF + 1 + HALF) % TW, &mut ring_m, &mut ring_s, &mut ring_x);
    }
    out
}
