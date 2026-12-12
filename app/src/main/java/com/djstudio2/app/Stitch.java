package com.djstudio2.app;

import android.opengl.GLES11Ext;
import android.opengl.GLES20;
import android.util.Log;

import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.nio.FloatBuffer;

/**
 * Közös varró/vetítő/színező shader: ugyanez rajzol az előnézetben és a renderelőben,
 * így a kész videó pontosan olyan, mint amit szerkesztés közben látsz.
 */
final class Stitch {

    static final int MODE_EQUIRECT = 0;
    static final int MODE_DUAL = 1;
    static final int MODE_SBS = 2;
    static final int MODE_FLAT = 3;

    /** Egy rajzolás paraméterei. */
    static final class Params {
        int mode = MODE_FLAT;
        int textureCount = 1;
        float videoAspect = 16f / 9f;
        final float[] rotCM = {1, 0, 0, 0, 1, 0, 0, 0, 1}; // oszlopfolytonos 3×3
        float fovDeg = 90;
        float planet = 0;          // 0 = normál perspektíva, 1 = „kis bolygó” (sztereografikus)
        boolean equirectOut = false; // 360°-os kimenet (2:1 panoráma)
        float lensFovDeg = 195, circleScale = 1, blendDeg = 3, frontRollDeg = 0, backRollDeg = 0;
        boolean swapLenses = false;
        boolean supersample = true;
        float seed = 0;
        EditState.Grade grade;
    }

    private static final float[] IDENT16 = {1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1};

    private final FloatBuffer quad;
    private int program, aPos;
    private int uT0, uT1, uM0, uM1, uRot, uTanHalf, uAspect, uMode, uCount, uVidAspect,
            uHalfFov, uLens, uCircle, uPix, uSS, uSeed, uPlanet, uOut, uG1, uG2, uG3, uGradeOn, uLog;

    Stitch() {
        float[] v = {-1, -1, 1, -1, -1, 1, 1, 1};
        quad = ByteBuffer.allocateDirect(v.length * 4).order(ByteOrder.nativeOrder()).asFloatBuffer();
        quad.put(v).position(0);
        build();
    }

    /** Ry(yaw)·Rx(pitch) → oszlopfolytonos mátrix. */
    static void yawPitch(float yawDeg, float pitchDeg, float[] outCM) {
        double y = Math.toRadians(yawDeg), p = Math.toRadians(pitchDeg);
        float c = (float) Math.cos(y), s = (float) Math.sin(y);
        float cp = (float) Math.cos(p), sp = (float) Math.sin(p);
        float[] rm = {c, s * sp, s * cp, 0, cp, -sp, -s, c * sp, c * cp};
        toColumnMajor(rm, outCM);
    }

    static void toColumnMajor(float[] rm, float[] outCM) {
        for (int r = 0; r < 3; r++) for (int k = 0; k < 3; k++) outCM[k * 3 + r] = rm[r * 3 + k];
    }

    void draw(Params p, int tex0, int tex1, float[] m0, float[] m1, int viewW, int viewH) {
        GLES20.glUseProgram(program);
        GLES20.glActiveTexture(GLES20.GL_TEXTURE0);
        GLES20.glBindTexture(GLES11Ext.GL_TEXTURE_EXTERNAL_OES, tex0);
        GLES20.glUniform1i(uT0, 0);
        GLES20.glActiveTexture(GLES20.GL_TEXTURE1);
        GLES20.glBindTexture(GLES11Ext.GL_TEXTURE_EXTERNAL_OES, tex1);
        GLES20.glUniform1i(uT1, 1);
        GLES20.glUniformMatrix4fv(uM0, 1, false, m0 != null ? m0 : IDENT16, 0);
        GLES20.glUniformMatrix4fv(uM1, 1, false, m1 != null ? m1 : IDENT16, 0);

        GLES20.glUniformMatrix3fv(uRot, 1, false, p.rotCM, 0);
        GLES20.glUniform1f(uTanHalf, (float) Math.tan(Math.toRadians(Math.min(p.fovDeg, 175f)) / 2));
        GLES20.glUniform1f(uAspect, (float) viewW / viewH);
        GLES20.glUniform1f(uMode, p.mode);
        GLES20.glUniform1f(uCount, p.textureCount);
        GLES20.glUniform1f(uVidAspect, p.videoAspect);
        GLES20.glUniform1f(uHalfFov, (float) Math.toRadians(p.lensFovDeg) / 2f);
        GLES20.glUniform4f(uLens,
                (float) Math.toRadians(p.frontRollDeg),
                (float) Math.toRadians(p.backRollDeg),
                p.swapLenses ? 1f : 0f,
                (float) Math.toRadians(Math.max(0.01f, p.blendDeg)));
        GLES20.glUniform1f(uCircle, p.circleScale);
        GLES20.glUniform2f(uPix, 2f / viewW, 2f / viewH);
        GLES20.glUniform1f(uSS, p.supersample ? 1f : 0f);
        GLES20.glUniform1f(uSeed, p.seed);
        GLES20.glUniform1f(uPlanet, Math.max(0f, Math.min(1f, p.planet)));
        GLES20.glUniform1f(uOut, p.equirectOut ? 1f : 0f);

        EditState.Grade g = p.grade;
        boolean on = g != null && !g.isNeutral();
        GLES20.glUniform1f(uGradeOn, on ? 1f : 0f);
        if (on) {
            GLES20.glUniform4f(uG1, (float) Math.pow(2, g.exposure), 1f + g.contrast * 0.6f,
                    1f + g.saturation, 0f);
            GLES20.glUniform4f(uG2, 1f + 0.12f * g.temperature, 1f - 0.12f * g.temperature,
                    1f - 0.10f * g.tint, p.equirectOut ? 0f : g.vignette * 0.8f);
            GLES20.glUniform4f(uG3, g.shadows, g.highlights, 0f, 0f);
            GLES20.glUniform1f(uLog, g.logFix ? 1f : 0f);
        }

        GLES20.glEnableVertexAttribArray(aPos);
        GLES20.glVertexAttribPointer(aPos, 2, GLES20.GL_FLOAT, false, 0, quad);
        GLES20.glDrawArrays(GLES20.GL_TRIANGLE_STRIP, 0, 4);
    }

    static final String VS =
            "attribute vec2 aPos;\n" +
            "varying vec2 vPos;\n" +
            "void main(){ vPos = aPos; gl_Position = vec4(aPos, 0.0, 1.0); }\n";

    static final String FS =
            "#extension GL_OES_EGL_image_external : require\n" +
            "precision highp float;\n" +
            "uniform samplerExternalOES uT0;\n" +
            "uniform samplerExternalOES uT1;\n" +
            "uniform mat4 uM0;\n" +
            "uniform mat4 uM1;\n" +
            "uniform mat3 uRot;\n" +
            "uniform float uTanHalf, uAspect, uMode, uCount, uVidAspect, uHalfFov, uCircle, uSS, uSeed;\n" +
            "uniform float uPlanet, uOut, uGradeOn, uLog;\n" +
            "uniform vec2 uPix;\n" +
            "uniform vec4 uLens;\n" +   // x: első forgatás, y: hátsó forgatás, z: csere, w: átmenet
            "uniform vec4 uG1, uG2, uG3;\n" + // színkorrekció
            "varying vec2 vPos;\n" +
            "const float PI = 3.14159265;\n" +
            "const vec3 LUM = vec3(0.2126, 0.7152, 0.0722);\n" +
            "vec4 tex0(vec2 uv){ return texture2D(uT0, (uM0 * vec4(uv, 0.0, 1.0)).xy); }\n" +
            "vec4 tex1(vec2 uv){ return texture2D(uT1, (uM1 * vec4(uv, 0.0, 1.0)).xy); }\n" +
            "vec2 rot2(vec2 p, float a){ float c = cos(a), s = sin(a); return vec2(c*p.x - s*p.y, s*p.x + c*p.y); }\n" +
            // Ekvidisztáns fisheye: a lencse a -Z felé néz, a képkör kitölti a négyzetet.
            "vec2 fishUV(vec3 d, float roll){\n" +
            "  float th = acos(clamp(-d.z, -1.0, 1.0));\n" +
            "  float l = length(d.xy);\n" +
            "  vec2 n = l > 1e-6 ? d.xy / l : vec2(0.0);\n" +
            "  vec2 p = n * (th / uHalfFov) * 0.5 * uCircle;\n" +
            "  return clamp(rot2(p, roll) + 0.5, 0.0005, 0.9995);\n" +
            "}\n" +
            "vec4 sphere(vec3 d){\n" +
            "  if (uMode < 0.5) {\n" +                           // ekvirektanguláris 360
            "    float lon = atan(d.x, -d.z);\n" +
            "    float lat = asin(clamp(d.y, -1.0, 1.0));\n" +
            "    return tex0(vec2(lon / (2.0 * PI) + 0.5, lat / PI + 0.5));\n" +
            "  }\n" +
            "  vec3 dB = vec3(-d.x, d.y, -d.z);\n" +              // hátsó lencse: 180°-kal elforgatva
            "  float thF = acos(clamp(-d.z, -1.0, 1.0));\n" +
            "  float w = smoothstep(PI * 0.5 - uLens.w, PI * 0.5 + uLens.w, thF);\n" +
            "  bool sw = uLens.z > 0.5;\n" +
            "  vec4 cF = vec4(0.0); vec4 cB = vec4(0.0);\n" +
            "  if (uMode < 1.5) {\n" +                           // két külön sáv (OSV)
            "    if (w < 1.0) { vec2 a = fishUV(d, uLens.x);  cF = sw ? tex1(a) : tex0(a); }\n" +
            "    if (w > 0.0) { vec2 b = fishUV(dB, uLens.y); cB = sw ? tex0(b) : tex1(b); }\n" +
            "  } else {\n" +                                     // egy képen egymás mellett
            "    float oF = sw ? 0.5 : 0.0;\n" +
            "    if (w < 1.0) { vec2 a = fishUV(d, uLens.x);  cF = tex0(vec2(a.x * 0.5 + oF, a.y)); }\n" +
            "    if (w > 0.0) { vec2 b = fishUV(dB, uLens.y); cB = tex0(vec2(b.x * 0.5 + 0.5 - oF, b.y)); }\n" +
            "  }\n" +
            "  return mix(cF, cB, w);\n" +
            "}\n" +
            // Vetítés: normál perspektíva és „kis bolygó” (sztereografikus) között folyamatosan
            // átúsztatható (uPlanet = a vetítési középpont távolsága), vagy teljes 360°-os kimenet.
            "vec3 dirAt(vec2 p){\n" +
            "  vec3 v;\n" +
            "  if (uOut > 0.5) {\n" +
            "    float lon = p.x * PI; float lat = p.y * PI * 0.5;\n" +
            "    v = vec3(cos(lat) * sin(lon), sin(lat), -cos(lat) * cos(lon));\n" +
            "  } else {\n" +
            "    v = vec3(p.x * uTanHalf * uAspect, p.y * uTanHalf, -1.0);\n" +
            "    if (uPlanet > 0.001) {\n" +
            "      float vv = dot(v, v); float k = uPlanet;\n" +
            "      float t = (k + sqrt(k * k + vv * (1.0 - k * k))) / vv;\n" +
            "      v = vec3(0.0, 0.0, k) + t * v;\n" +
            "    }\n" +
            "  }\n" +
            "  return normalize(uRot * v);\n" +
            "}\n" +
            "vec3 grade(vec3 c){\n" +
            "  if (uLog > 0.5) {\n" +                             // Log → normál (közelítés)
            "    c = clamp((c - 0.09) / 0.82, 0.0, 1.0);\n" +
            "    c = c * c * (3.0 - 2.0 * c) * 0.6 + c * 0.4;\n" +
            "    c = mix(vec3(dot(c, LUM)), c, 1.35);\n" +
            "  }\n" +
            "  c *= uG1.x;\n" +                                   // expozíció
            "  float l = clamp(dot(c, LUM), 0.0, 1.0);\n" +
            "  c += uG3.x * 0.5 * (1.0 - l) * (1.0 - l) * (1.0 - l);\n" + // árnyékok
            "  c += uG3.y * 0.5 * l * l * l;\n" +                  // csúcsfények
            "  c = (c - 0.45) * uG1.y + 0.45;\n" +                // kontraszt
            "  c = mix(vec3(dot(c, LUM)), c, uG1.z);\n" +         // telítettség
            "  c *= vec3(uG2.x, uG2.z, uG2.y);\n" +               // színhőmérséklet, árnyalat
            "  float r2 = dot(vPos, vPos) * 0.5;\n" +
            "  c *= 1.0 - uG2.w * r2 * r2;\n" +                   // vignetta
            "  return clamp(c, 0.0, 1.0);\n" +
            "}\n" +
            "void main(){\n" +
            "  vec4 c;\n" +
            "  if (uMode > 2.5 && uOut < 0.5) {\n" +             // lapos / nyers nézet
            "    vec2 q = vPos * 0.5;\n" +
            "    float A = uVidAspect * (uCount > 1.5 ? 2.0 : 1.0);\n" +
            "    if (uAspect > A) q.x *= uAspect / A; else q.y *= A / uAspect;\n" +
            "    q += 0.5;\n" +
            "    if (q.x < 0.0 || q.x > 1.0 || q.y < 0.0 || q.y > 1.0) { gl_FragColor = vec4(0.0, 0.0, 0.0, 1.0); return; }\n" +
            "    if (uCount > 1.5) c = q.x < 0.5 ? tex0(vec2(q.x * 2.0, q.y)) : tex1(vec2(q.x * 2.0 - 1.0, q.y));\n" +
            "    else c = tex0(q);\n" +
            "  } else if (uSS > 0.5) {\n" +                      // 4× forgatott rácsos élsimítás
            "    vec2 o1 = vec2( 0.125,  0.375) * uPix;\n" +
            "    vec2 o2 = vec2(-0.375,  0.125) * uPix;\n" +
            "    c = 0.25 * (sphere(dirAt(vPos + o1)) + sphere(dirAt(vPos - o1))\n" +
            "              + sphere(dirAt(vPos + o2)) + sphere(dirAt(vPos - o2)));\n" +
            "  } else {\n" +
            "    c = sphere(dirAt(vPos));\n" +
            "  }\n" +
            "  vec3 rgb = uGradeOn > 0.5 ? grade(c.rgb) : c.rgb;\n" +
            // finom zaj a sávosodás ellen (égbolt, D-Log felvételek színátmenetei)
            "  float n = fract(sin(dot(gl_FragCoord.xy + uSeed, vec2(12.9898, 78.233))) * 43758.5453);\n" +
            "  gl_FragColor = vec4(rgb + (n - 0.5) / 255.0, 1.0);\n" +
            "}\n";

    private void build() {
        int vs = compile(GLES20.GL_VERTEX_SHADER, VS);
        int fs = compile(GLES20.GL_FRAGMENT_SHADER, FS);
        program = GLES20.glCreateProgram();
        GLES20.glAttachShader(program, vs);
        GLES20.glAttachShader(program, fs);
        GLES20.glLinkProgram(program);
        int[] ok = new int[1];
        GLES20.glGetProgramiv(program, GLES20.GL_LINK_STATUS, ok, 0);
        if (ok[0] == 0) Log.e("Stitch", "link: " + GLES20.glGetProgramInfoLog(program));
        aPos = GLES20.glGetAttribLocation(program, "aPos");
        uT0 = loc("uT0"); uT1 = loc("uT1"); uM0 = loc("uM0"); uM1 = loc("uM1");
        uRot = loc("uRot"); uTanHalf = loc("uTanHalf"); uAspect = loc("uAspect");
        uMode = loc("uMode"); uCount = loc("uCount"); uVidAspect = loc("uVidAspect");
        uHalfFov = loc("uHalfFov"); uLens = loc("uLens"); uCircle = loc("uCircle");
        uPix = loc("uPix"); uSS = loc("uSS"); uSeed = loc("uSeed"); uPlanet = loc("uPlanet");
        uOut = loc("uOut"); uG1 = loc("uG1"); uG2 = loc("uG2"); uG3 = loc("uG3");
        uGradeOn = loc("uGradeOn"); uLog = loc("uLog");
    }

    private int loc(String n) {
        return GLES20.glGetUniformLocation(program, n);
    }

    private static int compile(int type, String src) {
        int s = GLES20.glCreateShader(type);
        GLES20.glShaderSource(s, src);
        GLES20.glCompileShader(s);
        int[] ok = new int[1];
        GLES20.glGetShaderiv(s, GLES20.GL_COMPILE_STATUS, ok, 0);
        if (ok[0] == 0) Log.e("Stitch", "shader: " + GLES20.glGetShaderInfoLog(s));
        return s;
    }
}
