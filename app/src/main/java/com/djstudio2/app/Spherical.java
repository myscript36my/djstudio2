package com.djstudio2.app;

import java.io.IOException;
import java.nio.ByteBuffer;
import java.nio.charset.StandardCharsets;
import java.nio.channels.FileChannel;

/**
 * 360°-os jelölés (Google Spherical Video V1, XMP „uuid” doboz) beírása egy kész MP4-be,
 * hogy a YouTube, a Facebook és a 360°-os lejátszók körbenézhetőként ismerjék fel.
 * Az adatrész (mdat) helye nem változik: a moov dobozt a helyén bővíti, vagy ha előtte áll,
 * a mögötte lévő „free” tartalék helyből vesz el.
 */
final class Spherical {

    private static final byte[] UUID = {
            (byte) 0xff, (byte) 0xcc, (byte) 0x82, 0x63, (byte) 0xf8, 0x55, 0x4a, (byte) 0x93,
            (byte) 0x88, 0x14, 0x58, 0x7a, 0x02, 0x52, 0x1f, (byte) 0xdd};

    static final String XML =
            "<?xml version=\"1.0\"?><rdf:SphericalVideo\n" +
            "xmlns:rdf=\"http://www.w3.org/1999/02/22-rdf-syntax-ns#\"\n" +
            "xmlns:GSpherical=\"http://ns.google.com/videos/1.0/spherical/\">" +
            "<GSpherical:Spherical>true</GSpherical:Spherical>" +
            "<GSpherical:Stitched>true</GSpherical:Stitched>" +
            "<GSpherical:StitchingSoftware>DJ Studio 2</GSpherical:StitchingSoftware>" +
            "<GSpherical:ProjectionType>equirectangular</GSpherical:ProjectionType>" +
            "</rdf:SphericalVideo>";

    private Spherical() { }

    /** @return true, ha sikerült beírni. */
    static boolean inject(FileChannel in, FileChannel out) throws IOException {
        long size = in.size();
        long moovPos = -1, moovSize = 0, pos = 0;
        long nextPos = -1;
        while (pos + 8 <= size) {
            ByteBuffer h = read(in, pos, 8);
            long bs = h.getInt() & 0xffffffffL;
            String type = type(h, 4);
            if (bs == 1) bs = read(in, pos + 8, 8).getLong();
            else if (bs == 0) bs = size - pos;
            if (bs < 8) return false;
            if (type.equals("moov")) {
                moovPos = pos;
                moovSize = bs;
                nextPos = pos + bs;
            }
            pos += bs;
        }
        if (moovPos < 0 || moovSize > 64L * 1024 * 1024) return false;

        ByteBuffer moov = read(in, moovPos, (int) moovSize);
        byte[] m = new byte[(int) moovSize];
        moov.get(m);

        // a videó „trak” megkeresése (hdlr = vide)
        int trakOff = -1, trakSize = 0;
        int p = 8;
        while (p + 8 <= m.length) {
            int bs = be32(m, p);
            if (bs < 8 || p + bs > m.length) return false;
            if (type(m, p + 4).equals("trak") && containsVideHandler(m, p, bs)) {
                trakOff = p;
                trakSize = bs;
                break;
            }
            p += bs;
        }
        if (trakOff < 0) return false;

        byte[] xml = XML.getBytes(StandardCharsets.UTF_8);
        int add = 8 + 16 + xml.length;
        byte[] nm = new byte[m.length + add];
        int insertAt = trakOff + trakSize;
        System.arraycopy(m, 0, nm, 0, insertAt);
        ByteBuffer box = ByteBuffer.wrap(nm, insertAt, add);
        box.putInt(add);
        box.put("uuid".getBytes(StandardCharsets.US_ASCII));
        box.put(UUID);
        box.put(xml);
        System.arraycopy(m, insertAt, nm, insertAt + add, m.length - insertAt);
        putBe32(nm, 0, nm.length);
        putBe32(nm, trakOff, trakSize + add);

        if (nextPos >= size) {
            // moov a fájl végén: egyszerűen hosszabb lesz
            write(out, moovPos, nm);
            return true;
        }
        // moov az adat előtt: csak akkor, ha utána „free” tartalék van, amiből elvehetünk
        ByteBuffer h = read(in, nextPos, 8);
        long fs = h.getInt() & 0xffffffffL;
        String ft = type(h, 4);
        if (!(ft.equals("free") || ft.equals("skip"))) return false;
        long remain = fs - add;
        if (remain != 0 && remain < 8) return false;
        if (remain < 0) return false;
        write(out, moovPos, nm);
        if (remain >= 8) {
            ByteBuffer fh = ByteBuffer.allocate(8);
            fh.putInt((int) remain);
            fh.put("free".getBytes(StandardCharsets.US_ASCII));
            write(out, moovPos + nm.length, fh.array());
        }
        return true;
    }

    private static boolean containsVideHandler(byte[] m, int off, int len) {
        for (int i = off + 8; i + 12 <= off + len; i++) {
            if (m[i] == 'h' && m[i + 1] == 'd' && m[i + 2] == 'l' && m[i + 3] == 'r') {
                // hdlr: version/flags(4) pre_defined(4) handler_type(4)
                int ht = i + 4 + 4 + 4;
                if (ht + 4 <= off + len && type(m, ht).equals("vide")) return true;
            }
        }
        return false;
    }

    private static ByteBuffer read(FileChannel ch, long pos, int len) throws IOException {
        ByteBuffer b = ByteBuffer.allocate(len);
        while (b.hasRemaining()) {
            int r = ch.read(b, pos + b.position());
            if (r < 0) throw new IOException("váratlan fájlvég");
        }
        b.flip();
        return b;
    }

    private static void write(FileChannel ch, long pos, byte[] data) throws IOException {
        ByteBuffer b = ByteBuffer.wrap(data);
        while (b.hasRemaining()) ch.write(b, pos + b.position());
    }

    private static String type(ByteBuffer b, int off) {
        return new String(new byte[]{b.get(off), b.get(off + 1), b.get(off + 2), b.get(off + 3)},
                StandardCharsets.US_ASCII);
    }

    private static String type(byte[] b, int off) {
        return new String(b, off, 4, StandardCharsets.US_ASCII);
    }

    private static int be32(byte[] b, int off) {
        return ((b[off] & 0xff) << 24) | ((b[off + 1] & 0xff) << 16) | ((b[off + 2] & 0xff) << 8) | (b[off + 3] & 0xff);
    }

    private static void putBe32(byte[] b, int off, int v) {
        b[off] = (byte) (v >>> 24);
        b[off + 1] = (byte) (v >>> 16);
        b[off + 2] = (byte) (v >>> 8);
        b[off + 3] = (byte) v;
    }
}
